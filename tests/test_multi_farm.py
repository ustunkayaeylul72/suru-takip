"""Çoklu Çiftlik (Müşteri İzolasyonu), Boş Başlangıç, Örnek Yükleme ve Telegram Bağlama Testleri."""

import tempfile
import unittest
from datetime import date
from unittest.mock import patch

from app import create_app
from models import Animal, Farm, db
from services.seed_data import seed_database_if_empty
from services.whatsapp_bot import save_whatsapp_settings
from services.whatsapp_scheduler import run_scheduled_whatsapp_report_job


class MultiFarmIsolationTestCase(unittest.TestCase):
    """Farklı müşterilerin verilerinin birbirinden tamamen izole çalıştığını doğrular."""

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

    def test_new_farm_starts_empty_and_isolates_animals(self):
        """Yeni müşteri çiftliği boş başlamalı ve aynı küpe no farklı çiftliklerde çakışmamalı."""
        r_a = self.client.post("/api/farms", json={"name": "Çiftlik A"})
        r_b = self.client.post("/api/farms", json={"name": "Çiftlik B"})
        self.assertEqual(r_a.status_code, 201)
        self.assertEqual(r_b.status_code, 201)
        code_a = r_a.get_json()["code"]
        code_b = r_b.get_json()["code"]
        self.assertNotEqual(code_a, code_b)

        # Çiftlik A tamamen boş olmalı
        dash_a = self.client.get("/api/dashboard", headers={"X-Farm-Code": code_a})
        self.assertEqual(dash_a.status_code, 200)
        self.assertEqual(dash_a.get_json()["summary_cards"]["total_animals"], 0)

        # İki çiftlik de aynı küpe numarasını (TR-35-001421) kendi alanına ekleyebilmeli
        c_a = self.client.post(
            "/api/animals",
            headers={"X-Farm-Code": code_a},
            json={"ear_tag": "TR-35-001421", "name": "Sarıkız A", "breed": "Holstein", "status": "Sağmal"},
        )
        c_b = self.client.post(
            "/api/animals",
            headers={"X-Farm-Code": code_b},
            json={"ear_tag": "TR-35-001421", "name": "Kara B", "breed": "Simental", "status": "Sağmal"},
        )
        self.assertEqual(c_a.status_code, 201)
        self.assertEqual(c_b.status_code, 201)
        id_a = c_a.get_json()["id"]

        # Çiftlik A listesi yalnızca Sarıkız A'yı görmeli
        list_a = self.client.get("/api/animals", headers={"X-Farm-Code": code_a}).get_json()
        self.assertEqual(len(list_a), 1)
        self.assertEqual(list_a[0]["name"], "Sarıkız A")

        # Çiftlik B, Çiftlik A'nın hayvan kartına erişememeli
        cross = self.client.get(f"/api/animals/{id_a}", headers={"X-Farm-Code": code_b})
        self.assertEqual(cross.status_code, 404)

    @patch("routes.whatsapp_routes.send_telegram_message", return_value=True)
    def test_telegram_new_customer_onboarding_add_animal_demo_and_link(self, mock_tg):
        """Yeni Telegram kullanıcısı otomatik boş çiftlik açmalı, hayvan ekleyebilmeli, grup bağlayabilmeli."""
        # 1. Yeni müşteri Telegram'dan /start atar -> otomatik yeni boş çiftlik
        r1 = self.client.post(
            "/api/telegram/webhook",
            json={
                "message": {
                    "from": {"id": 5001, "is_bot": False},
                    "chat": {"id": 5001, "type": "private"},
                    "text": "/start",
                }
            },
        )
        self.assertEqual(r1.status_code, 200)
        d1 = r1.get_json()
        self.assertTrue(d1["is_new_farm"])
        farm_code = d1["farm_code"]

        # Boş olmalı
        dash = self.client.get(f"/api/dashboard?farm={farm_code}").get_json()
        self.assertEqual(dash["summary_cards"]["total_animals"], 0)

        # 2. Müşteri kendi ineğini Telegram'dan ekler
        r2 = self.client.post(
            "/api/telegram/webhook",
            json={
                "message": {
                    "from": {"id": 5001, "is_bot": False},
                    "chat": {"id": 5001, "type": "private"},
                    "text": "Yeni inek Pamuk TR-35-005555 Simental",
                }
            },
        )
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.get_json()["intent"], "animal_added")

        animals = self.client.get(f"/api/animals?farm={farm_code}").get_json()
        self.assertEqual(len(animals), 1)
        self.assertEqual(animals[0]["ear_tag"], "TR-35-005555")
        self.assertEqual(animals[0]["name"], "Pamuk")

        # 3. Başka bir Telegram grubu BAGLAN <kod> ile aynı çiftliğe bağlanır
        r_link = self.client.post(
            "/api/telegram/webhook",
            json={
                "message": {
                    "from": {"id": 5002, "is_bot": False},
                    "chat": {"id": -100777111, "type": "supergroup", "title": "Ahır Ekibi"},
                    "text": f"BAGLAN {farm_code}",
                }
            },
        )
        self.assertEqual(r_link.status_code, 200)
        self.assertEqual(r_link.get_json()["farm_code"], farm_code)

        # Gruptan süt girilince aynı çiftliğe işlenir
        r_milk = self.client.post(
            "/api/telegram/webhook",
            json={
                "message": {
                    "from": {"id": 5002, "is_bot": False},
                    "chat": {"id": -100777111, "type": "supergroup", "title": "Ahır Ekibi"},
                    "text": "Sabah 22 akşam 18 litre süt",
                }
            },
        )
        self.assertEqual(r_milk.status_code, 200)
        self.assertTrue(r_milk.get_json()["data_changed"])

        milk_res = self.client.get(f"/api/milk?farm={farm_code}").get_json()
        self.assertEqual(len(milk_res["records"]), 1)
        self.assertEqual(milk_res["records"][0]["total_liters"], 40.0)

        # 4. Öğrenme modu: üçüncü bir boş kullanıcı /ornek ile demo verisi yükleyip /sifirla_ciftlik yapabilmeli
        self.client.post(
            "/api/telegram/webhook",
            json={
                "message": {
                    "from": {"id": 6001, "is_bot": False},
                    "chat": {"id": 6001, "type": "private"},
                    "text": "/ornek",
                }
            },
        )
        with self.app.app_context():
            f3 = Farm.query.filter(Farm.code != "DEMO", Farm.code != farm_code).first()
            self.assertIsNotNone(f3)
            self.assertEqual(Animal.query.filter_by(farm_id=f3.id).count(), 10)

        self.client.post(
            "/api/telegram/webhook",
            json={
                "message": {
                    "from": {"id": 6001, "is_bot": False},
                    "chat": {"id": 6001, "type": "private"},
                    "text": "/sifirla_ciftlik",
                }
            },
        )
        with self.app.app_context():
            self.assertEqual(Animal.query.filter_by(farm_id=f3.id).count(), 0)

    @patch("services.whatsapp_scheduler.send_telegram_message", return_value=True)
    def test_scheduled_reports_route_per_farm(self, mock_tg_send):
        """Haftalık rapor zamanlayıcısı her çiftliğin kendi Telegram sohbetine kendi raporunu atmalı."""
        r_a = self.client.post("/api/farms", json={"name": "İzole Çiftlik"})
        code_a = r_a.get_json()["code"]
        with self.app.app_context():
            farm_a = Farm.query.filter_by(code=code_a).first()
            save_whatsapp_settings(
                {"report_frequency": "Haftalık", "telegram_chat_id": "999001", "auto_report_enabled": True},
                farm_id=farm_a.id,
            )
            res = run_scheduled_whatsapp_report_job(ref_date=date(2026, 12, 13))
            self.assertTrue(res["sent"])
            self.assertTrue(res["remote_ok"])
            mock_tg_send.assert_called()
            sent_chat_ids = [c.args[0] for c in mock_tg_send.call_args_list]
            self.assertIn("999001", sent_chat_ids)

    def test_neon_database_url_sanitization(self):
        """Neon psql sarmalayıcısı ve channel_binding parametresi otomatik temizlenmeli."""
        from config import _resolve_database_uri

        u1 = _resolve_database_uri(
            "psql 'postgresql://neondb_owner:secret@ep-cool.eu-central-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require'"
        )
        self.assertEqual(
            u1,
            "postgresql://neondb_owner:secret@ep-cool.eu-central-1.aws.neon.tech/neondb?sslmode=require",
        )
        u2 = _resolve_database_uri("postgres://u:p@host:5432/db?channel_binding=require&sslmode=require")
        self.assertEqual(u2, "postgresql://u:p@host:5432/db?sslmode=require")


if __name__ == "__main__":
    unittest.main()
