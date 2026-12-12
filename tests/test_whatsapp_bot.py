"""WhatsApp Grup Botu, Çok Turlu Eksik Bilgi Tamamlama ve Raporlama Testleri."""

import tempfile
import unittest
from datetime import date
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
