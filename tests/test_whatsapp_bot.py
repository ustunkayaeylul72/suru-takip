"""WhatsApp Grup Botu, Çok Turlu Eksik Bilgi Tamamlama ve Raporlama Testleri."""

import tempfile
import unittest
from datetime import date, timedelta
from unittest.mock import patch

from app import create_app
from models import Animal, AutomatedTask, FeedInventory, HealthRecord, MilkRecord, WhatsAppMessageLog, db
from services.seed_data import seed_database_if_empty
from services.whatsapp_bot import save_whatsapp_settings
from services.whatsapp_scheduler import run_scheduled_whatsapp_report_job


class WhatsAppBotTestCase(unittest.TestCase):
    """WhatsApp doğal dil ayrıştırma, eksik bilgi diyaloğu ve webhook testleri."""

    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.app = create_app(
            {
                "TESTING": True,
                "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
                "UPLOAD_FOLDER": self.temp_dir.name,
            }
        )
        self.client = self.app.test_client()
        with self.app.app_context():
            db.create_all()
            seed_database_if_empty()

    def tearDown(self):
        with self.app.app_context():
            db.session.remove()
            db.drop_all()
        self.temp_dir.cleanup()

    def test_herd_status_counts_and_pregnancy_are_separate(self):
        for period in ("daily", "weekly", "monthly"):
            text = self.client.get("/api/whatsapp/report?period=" + period).get_json()["report_text"]
            herd, pregnancy = text.split("🤰", 1)
            self.assertIn("toplam 10 hayvan", herd)
            rows = [line for line in herd.splitlines() if line.startswith("•")]
            self.assertEqual(sum(int(line.split()[1]) for line in rows), 10)
            self.assertEqual(rows, [
                "• 5 sağmal inek", "• 1 kuru inek", "• 2 düve", "• 1 buzağı", "• 1 tosun",
            ])
            self.assertIn("2 tanesi gebe:* Sarıkız, Kınalı", pregnancy)

    def test_dated_whatsapp_entry(self):
        response = self.client.post("/api/whatsapp/message", json={
            "message": "Yeni hayvan ekle TR-35-999999 Çiçek dişi 01.02.2020"})
        with self.app.app_context():
            a = Animal.query.filter_by(ear_tag="TR-35-999999").first()
            self.assertIsNotNone(a, response.get_json())
            self.assertEqual(a.birth_date, date(2020, 2, 1))
            self.assertTrue(a.matches_group("Düve"))

    def webhook(self, text):
        body = {"entry": [{"changes": [{"value": {"messages": [
            {"from": "905551112233", "text": {"body": text}}
        ]}}]}]}
        with patch("routes.whatsapp_routes._send_via_meta_cloud_api"):
            result = self.client.post("/api/whatsapp/webhook", json=body)
        return result.get_json()["replies"][0]["reply"]

    def setup_phone(self):
        with self.app.app_context():
            save_whatsapp_settings({"phone_number": "905551112233"})
            db.session.commit()

    @patch("services.whatsapp_scheduler.send_whatsapp_cloud_message", return_value=True)
    def test_custom_reminder_schedule_and_no_duplicates(self, send):
        from services.reminders import tick, local_now
        self.setup_phone()
        self.assertIn("10:00", self.webhook("Merhaba"))
        self.assertIn("11:00", self.webhook("Sabah 10 değil 11"))
        now = local_now().replace(minute=0, second=0)
        with self.app.app_context():
            self.assertFalse(MilkRecord.query.filter_by(record_date=now.date()).first())
            tick(now.replace(hour=10))
            send.assert_not_called()
            tick(now.replace(hour=11))
            tick(now.replace(hour=11, minute=1))
            send.assert_called_once()
        self.webhook("Sabah 65 litre")
        with self.app.app_context():
            tick(now.replace(hour=20))
            self.assertIn("65 litre", send.call_args.args[1])
        self.webhook("Akşam 55 litre")
        with self.app.app_context():
            tick(now.replace(hour=21))
            self.assertEqual(send.call_count, 2)
            self.assertEqual(MilkRecord.query.filter_by(record_date=now.date()).one().total_liters, 120)

    @patch("services.whatsapp_scheduler.send_whatsapp_cloud_message", return_value=True)
    def test_no_consent_and_opt_out(self, send):
        from services.reminders import tick, local_now
        self.setup_phone()
        self.webhook("Merhaba")
        now = local_now().replace(minute=0, second=0)
        with self.app.app_context():
            tick(now.replace(hour=10))
            send.assert_not_called()
        self.assertIn("açık", self.webhook("Evet"))
        self.assertIn("arasında", self.webhook("Sabah 28 olsun"))
        with self.app.app_context():
            tick(now.replace(hour=21))
            send.assert_called_once()
        self.webhook("Hatırlatmaları kapat")
        with self.app.app_context():
            tick(now.replace(hour=20))
            send.assert_called_once()

    @patch("services.whatsapp_scheduler.send_whatsapp_cloud_message", return_value=True)
    def test_total_suppresses_reminders_and_template_required(self, send):
        from services.reminders import tick, local_now
        self.setup_phone()
        self.webhook("Merhaba")
        self.webhook("Evet")
        self.webhook("125 litre süt")
        now = local_now().replace(minute=0, second=0)
        with self.app.app_context(), patch.dict("os.environ", {"WA_REMINDER_TEMPLATE": ""}):
            for hour in (10, 20, 21):
                tick(now.replace(hour=hour))
            tick(now.replace(hour=10) + timedelta(days=2))
            send.assert_not_called()
            with patch.dict("os.environ", {"WA_REMINDER_TEMPLATE": "test_reminder"}):
                tick(now.replace(hour=20) + timedelta(days=2))
                self.assertEqual(send.call_args.kwargs["template"], "test_reminder")

    def test_readable_welcome(self):
        self.setup_phone()
        welcome = self.webhook("Merhaba")
        self.assertIn("*Örnek mesajlar*", welcome)
        self.assertIn("\n\n🌾", welcome)
        self.assertIn("\n\n⏰", welcome)
        self.assertIn("10:00\n• Akşam  20:00\n• Son kontrol  21:00", welcome)
        self.assertNotIn("tohumlandı", welcome)
        self.assertEqual(self.webhook("Merhaba"), welcome)
        self.assertIn("tohumlandı", self.webhook("Örnekler"))
        self.webhook("Evet")
        self.assertNotIn("hatırlatayım mı", self.webhook("Merhaba"))

    def test_task_alerts(self):
        from services.reminders import local_now, alerts_text
        self.setup_phone()
        self.webhook("Merhaba")
        self.webhook("Evet")
        self.assertIn("açık", self.webhook("Uyarıları aç"))
        day = local_now().date() + timedelta(days=1)
        for _ in range(2):
            self.webhook(f"Aşı planla Sarıkız {day:%d.%m.%Y}")
        with self.app.app_context():
            self.assertEqual(alerts_text(1, local_now().date()).count("Sarıkız · Aşı"), 1)

    def test_besi_has_separate_age_group(self):
        with self.app.app_context():
            a = Animal.query.filter_by(name="Paşa").one()
            self.assertTrue(a.matches_group("Besi"))
            self.assertTrue(a.matches_group("Tosun"))
            a.birth_date = date.today() - timedelta(days=245)
            self.assertTrue(a.matches_group("Dana"))
            self.assertTrue(a.matches_group("Besi"))

    def test_bag_units(self):
        def send(message):
            return self.client.post("/api/whatsapp/message", json={"message": message}).get_json()

        def stock():
            return next(f for f in self.client.get("/api/feeds").get_json()["feeds"]
                        if f["feed_name"].startswith("Süt Yemi"))

        before = stock()
        send("Süt yemi 2 çuval geldi")
        self.assertEqual(stock()["current_stock_kg"], before["current_stock_kg"])
        send("Süt yemi 2 çuval geldi, çuvalı 50 kg")
        self.assertEqual(stock()["current_stock_kg"], before["current_stock_kg"] + 100)
        send("Süt yemi 3 çuval geldi toplam 150 kg")
        self.assertEqual(stock()["current_stock_kg"], before["current_stock_kg"] + 100)
        send("Süt yemi günlük 0,5 çuval")
        self.assertEqual(stock()["daily_consumption_kg"], 25)
        send("Süt yemi 3 çuval kaldı")
        self.assertEqual(stock()["current_stock_kg"], 150)
        self.assertEqual(stock()["estimated_days_left"], 6)
        url = "/api/feeds/" + str(before["id"])
        self.assertEqual(self.client.put(url, json={"bag_kg": -1}).status_code, 400)
        self.assertEqual(self.client.put(url, json={"bag_kg": 25}).status_code, 200)
        send("Süt yemi 1 çuval geldi")
        self.assertEqual(stock()["current_stock_kg"], 175)

    def test_automatic_groups(self):
        a = Animal(birth_date=date(2024, 8, 31), gender="Dişi", status="Buzağı")
        for day, expected in [
            (date(2025, 2, 27), "Buzağı"), (date(2025, 2, 28), "Dana"),
            (date(2025, 8, 30), "Dana"), (date(2025, 8, 31), "Düve"),
            (date(2027, 1, 1), "Düve"),
        ]:
            self.assertEqual(a.group_on(day), expected)
        a.gender = "Erkek"
        self.assertEqual(a.group_on(date(2025, 8, 31)), "Tosun")

    def test_pregnant_heifer(self):
        with self.app.app_context():
            a = Animal.query.filter_by(name="Kınalı").one()
            self.assertTrue(a.matches_group("Düve"))
            self.assertTrue(a.matches_group("Gebe"))
            from models import ReproductionEvent
            a.reproduction_events.insert(0, ReproductionEvent(event_type="Doğum", event_date=date.today()))
            self.assertFalse(a.matches_group("Düve"))
            self.assertFalse(a.matches_group("Gebe"))

    def test_daily_report_in_plain_turkish(self):
        self.client.post("/api/whatsapp/message", json={"message": "Sabah 65 akşam 60 litre süt"})
        for message in ("Bugünkü rapor", "Günlük rapor", "Bugünün süt raporu"):
            result = self.client.post("/api/whatsapp/message", json={"message": message}).get_json()
            self.assertEqual(result["intent"], "report_daily")
            self.assertFalse(result["data_changed"])
            self.assertIn("Sabah 65 litre, akşam 60 litre", result["reply"])
            self.assertIn("125 litre", result["reply"])
            self.assertIn("Sağmal inek başına 25 litre", result["reply"])

    def test_total_only_has_no_invented_milking_times(self):
        with self.app.app_context():
            MilkRecord.query.delete()
            db.session.add(MilkRecord(record_date=date.today(), total_liters=125,
                                      farm_id=Animal.query.first().farm_id))
            db.session.commit()
        text = self.client.get("/api/whatsapp/report?period=daily").get_json()["report_text"]
        self.assertIn("125 litre", text)
        self.assertNotIn("Sabah 0", text)

    def test_report_dates_and_missing_milk(self):
        with self.app.app_context():
            MilkRecord.query.delete()
            fid = Animal.query.first().farm_id
            for age, liters in [(30, 500), (29, 100), (7, 50), (6, 20), (1, 30), (-1, 800)]:
                db.session.add(MilkRecord(record_date=date.today() - timedelta(days=age),
                                          total_liters=liters, farm_id=fid))
            db.session.commit()
        for period, total in [("weekly", 50), ("monthly", 200), ("daily", None)]:
            text = self.client.get("/api/whatsapp/report?period=" + period).get_json()["report_text"]
            self.assertIn("Bugün süt kaydı yok", text)
            self.assertNotIn("tahmini süt geliri", text)
            if total:
                self.assertIn(f"Toplam {total} litre", text)
            if period == "weekly":
                self.assertIn("ortalama 25 litre", text)

    def test_overdue_tasks_do_not_hide_today_or_tomorrow(self):
        with self.app.app_context():
            AutomatedTask.query.delete()
            animal_id = Animal.query.first().id
            for n in range(-7, 5):
                db.session.add(AutomatedTask(animal_id=animal_id, task_type=f"İş {n}",
                                             due_date=date.today() + timedelta(days=n)))
            db.session.commit()
        text = self.client.get("/api/whatsapp/report?period=daily").get_json()["report_text"]
        self.assertIn("2 iş daha var", text)
        self.assertLess(text.index("Geciken işler"), text.index("İş -7"))
        self.assertLess(text.index("Bugün yapılacaklar"), text.index("İş 0"))
        self.assertLess(text.index("Önümüzdeki 3 gün"), text.index("İş 1"))
        self.assertNotIn("İş 4", text)

    @patch("services.whatsapp_bot.calculate_feed_profitability_summary")
    def test_milk_income_and_feed_cost(self, summary):
        summary.return_value = {"daily_feed_cost_tl": 2002.25, "milk_price_per_liter": 15.54,
                                "low_stock_feeds": [{"feed_name": "Yonca", "estimated_days_left": 4.0}]}
        self.client.post("/api/whatsapp/message", json={"message": "Sabah 65 akşam 60 litre süt"})
        text = self.client.get("/api/whatsapp/report?period=daily").get_json()["report_text"]
        self.assertIn("1942,5 TL", text)
        self.assertIn("59,75 TL fazla", text)
        self.assertIn("4 gün yeter", text)

    def test_milk_message_populates_milk_records(self):
        """WhatsApp mesajından günlük sabah/akşam tank sütü kaydı tabloya işlenmeli."""
        res = self.client.post(
            "/api/whatsapp/message",
            json={"message": "Sabah 68 akşam 62 litre süt"},
        )
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(data["intent"], "milk_tank")
        self.assertTrue(data["data_changed"])

        with self.app.app_context():
            rec = MilkRecord.query.filter_by(
                record_date=date.today(), record_scope="Sürü Tank Toplamı"
            ).first()
            self.assertIsNotNone(rec)
            self.assertEqual(rec.morning_liters, 68.0)
            self.assertEqual(rec.evening_liters, 62.0)
            self.assertEqual(rec.total_liters, 130.0)

    def test_multiturn_calving_missing_ear_tag_and_name(self):
        """Küpesi olmayan yeni doğan buzağıda sistem isim/cinsiyet sorup geçici kodla kaydetmeli."""
        # 1. Tur: Sadece anne adı verilmiş -> sistem yavru adı + cinsiyet ister
        r1 = self.client.post(
            "/api/whatsapp/message",
            json={"message": "Sarıkız doğum yaptı", "sender": "farmer1"},
        )
        self.assertEqual(r1.status_code, 200)
        d1 = r1.get_json()
        self.assertTrue(d1["awaiting_reply"])
        self.assertEqual(d1["intent"], "calving_calf")

        # 2. Tur: Kullanıcı küpesi yok, isim ve cinsiyet yazıyor
        r2 = self.client.post(
            "/api/whatsapp/message",
            json={"message": "Dişi, Pamuk", "sender": "farmer1"},
        )
        self.assertEqual(r2.status_code, 200)
        d2 = r2.get_json()
        self.assertEqual(d2["intent"], "calving_completed")
        self.assertTrue(d2["data_changed"])

        with self.app.app_context():
            calf = Animal.query.filter_by(name="Pamuk", status="Buzağı").first()
            self.assertIsNotNone(calf)
            self.assertEqual(calf.mother_ear_tag, "TR-35-001421")
            self.assertTrue(calf.ear_tag.startswith("YAVRU-"))
            tasks = AutomatedTask.query.filter_by(animal_id=calf.id).all()
            self.assertEqual(len(tasks), 4)

    def test_insemination_inbreeding_shield_and_confirm_via_whatsapp(self):
        """WhatsApp üzerinden akrabalı tohumlamada uyarı vermeli, ONAY ile kaydetmeli."""
        # Fındık (baba: BOGA-HOL-902)
        r1 = self.client.post(
            "/api/whatsapp/message",
            json={"message": "Fındık tohumlandı BOGA-HOL-902", "sender": "farmer2"},
        )
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.get_json()["intent"], "insemination_confirm")
        self.assertTrue(r1.get_json()["awaiting_reply"])

        r2 = self.client.post(
            "/api/whatsapp/message",
            json={"message": "ONAY", "sender": "farmer2"},
        )
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.get_json()["intent"], "reproduction_insemination")
        self.assertTrue(r2.get_json()["data_changed"])

    def test_feed_health_and_weekly_monthly_reports(self):
        """Yem stok, sağlık arınma ve haftalık/aylık rapor üretimi ile webhook doğrulaması."""
        # Yem
        rf = self.client.post(
            "/api/whatsapp/message", json={"message": "Yonca 500 kg geldi"}
        )
        self.assertTrue(rf.get_json()["data_changed"])
        with self.app.app_context():
            yonca = FeedInventory.query.filter(FeedInventory.feed_name.ilike("%Yonca%")).first()
            self.assertEqual(yonca.current_stock_kg, 720.0)

        # Sağlık arınma
        rh = self.client.post(
            "/api/whatsapp/message", json={"message": "Papatya mastitis 5 gün arınma"}
        )
        self.assertTrue(rh.get_json()["data_changed"])
        with self.app.app_context():
            papatya = Animal.query.filter_by(name="Papatya").first()
            hr = HealthRecord.query.filter_by(animal_id=papatya.id).first()
            self.assertEqual(hr.withdrawal_days, 5)

        # Raporlar
        rw = self.client.get("/api/whatsapp/report?period=weekly")
        self.assertEqual(rw.status_code, 200)
        self.assertIn("HAFTALIK SÜRÜ RAPORU", rw.get_json()["report_text"])

        rm = self.client.post("/api/whatsapp/send-report", json={"period": "monthly"})
        self.assertEqual(rm.status_code, 200)
        self.assertIn("AYLIK SÜRÜ RAPORU", rm.get_json()["report_text"])

        # Meta Webhook GET challenge
        wh = self.client.get(
            "/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=suru-takip-wp-token&hub.challenge=12345"
        )
        self.assertEqual(wh.status_code, 200)
        self.assertEqual(wh.get_data(as_text=True), "12345")

    @patch("services.whatsapp_scheduler.send_whatsapp_cloud_message", return_value=True)
    def test_scheduled_weekly_and_monthly_report_job(self, mock_send):
        """Pazar günü haftalık, ayın 1'inde aylık otomatik rapor zamanlayıcısı çalışmalı."""
        with self.app.app_context():
            save_whatsapp_settings(
                {
                    "report_frequency": "Haftalık",
                    "phone_number": "905551112233",
                    "auto_report_enabled": True,
                }
            )
            # Çarşamba (2026-12-09) -> haftalık rapor günü değil
            res_wed = run_scheduled_whatsapp_report_job(ref_date=date(2026, 12, 9))
            self.assertFalse(res_wed["sent"])

            # Pazar (2026-12-13) -> haftalık rapor gönderilmeli
            res_sun = run_scheduled_whatsapp_report_job(ref_date=date(2026, 12, 13))
            self.assertTrue(res_sun["sent"])
            self.assertEqual(res_sun["period"], "weekly")
            mock_send.assert_called_once()

            # Aylık ayar + ayın 1'i (2026-12-01)
            save_whatsapp_settings({"report_frequency": "Aylık"})
            res_mon = run_scheduled_whatsapp_report_job(ref_date=date(2026, 12, 1))
            self.assertTrue(res_mon["sent"])
            self.assertEqual(res_mon["period"], "monthly")
            self.assertGreaterEqual(WhatsAppMessageLog.query.count(), 2)

    def test_separate_morning_and_evening_milk_messages_merge(self):
        """Aynı gün ayrı mesajlarla yazılan sabah ve akşam sütleri birbirini ezmemeli, toplanmalı."""
        r1 = self.client.post("/api/whatsapp/message", json={"message": "Sabah 60 litre süt"})
        self.assertEqual(r1.status_code, 200)
        r2 = self.client.post("/api/whatsapp/message", json={"message": "Akşam 55 litre süt"})
        self.assertEqual(r2.status_code, 200)

        with self.app.app_context():
            rec = MilkRecord.query.filter_by(
                record_date=date.today(), record_scope="Sürü Tank Toplamı"
            ).first()
            self.assertIsNotNone(rec)
            self.assertEqual(rec.morning_liters, 60.0)
            self.assertEqual(rec.evening_liters, 55.0)
            self.assertEqual(rec.total_liters, 115.0)

    @patch("routes.whatsapp_routes.send_telegram_message", return_value=True)
    def test_telegram_webhook_group_and_multiturn_flow(self, mock_tg_send):
        """Telegram grup webhook'u /start, süt girişi ve çok turlu buzağı kaydını işlemeli."""
        # 1. /start komutu
        r_start = self.client.post(
            "/api/telegram/webhook",
            json={
                "update_id": 1001,
                "message": {
                    "message_id": 1,
                    "from": {"id": 42, "is_bot": False, "first_name": "Eylül"},
                    "chat": {"id": -100999888, "type": "supergroup", "title": "Süt Takibi"},
                    "text": "/start@SuruTakipBot",
                },
            },
        )
        self.assertEqual(r_start.status_code, 200)
        self.assertEqual(r_start.get_json()["intent"], "start")
        mock_tg_send.assert_called()

        # Grubu örnek/seeded DEMO çiftliğine bağla
        r_bind = self.client.post(
            "/api/telegram/webhook",
            json={
                "update_id": 10015,
                "message": {
                    "message_id": 15,
                    "from": {"id": 42, "is_bot": False, "first_name": "Eylül"},
                    "chat": {"id": -100999888, "type": "supergroup", "title": "Süt Takibi"},
                    "text": "BAGLAN DEMO",
                },
            },
        )
        self.assertEqual(r_bind.status_code, 200)
        self.assertEqual(r_bind.get_json()["intent"], "farm_linked")

        # 2. Eksik bilgili doğum -> soru sorulmalı
        r_birth = self.client.post(
            "/api/telegram/webhook",
            json={
                "update_id": 1002,
                "message": {
                    "message_id": 2,
                    "from": {"id": 42, "is_bot": False, "first_name": "Eylül"},
                    "chat": {"id": -100999888, "type": "supergroup", "title": "Süt Takibi"},
                    "text": "Sarıkız doğum yaptı",
                },
            },
        )
        self.assertEqual(r_birth.status_code, 200)
        self.assertEqual(r_birth.get_json()["intent"], "calving_calf")

        # 3. Yanıt -> buzağı kaydedilmeli ve chat_id otomatik hatırlanmalı
        r_reply = self.client.post(
            "/api/telegram/webhook",
            json={
                "update_id": 1003,
                "message": {
                    "message_id": 3,
                    "from": {"id": 42, "is_bot": False, "first_name": "Eylül"},
                    "chat": {"id": -100999888, "type": "supergroup", "title": "Süt Takibi"},
                    "text": "Dişi, Boncuk",
                },
            },
        )
        self.assertEqual(r_reply.status_code, 200)
        self.assertEqual(r_reply.get_json()["intent"], "calving_completed")
        self.assertTrue(r_reply.get_json()["data_changed"])

        st = self.client.get("/api/telegram/status")
        self.assertEqual(st.status_code, 200)
        self.assertEqual(st.get_json()["chat_id"], "-100999888")

        with self.app.app_context():
            calf = Animal.query.filter_by(name="Boncuk", status="Buzağı").first()
            self.assertIsNotNone(calf)

        # Web geçmişi Telegram mesajlarını da kapsamalı
        hist = self.client.get("/api/whatsapp/history")
        self.assertEqual(hist.status_code, 200)
        self.assertGreaterEqual(len(hist.get_json()["messages"]), 4)


if __name__ == "__main__":
    unittest.main()
