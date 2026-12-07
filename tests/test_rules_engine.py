"""Akıllı Sürü Takip ve Karar Destek Sistemi - Otomatik İş Kuralları ve API Testleri."""

import io
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

from PIL import Image

from app import create_app
from models import Animal, AutomatedTask, MilkRecord, db
from services.qr_service import generate_qr_svg
from services.seed_data import seed_database_if_empty


class RulesEngineAndAPITestCase(unittest.TestCase):
    """7 zorunlu karar destek kuralı ve REST API uç noktaları için test paketi."""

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

    def tearDown(self):
        with self.app.app_context():
            db.session.remove()
            db.drop_all()
        self.temp_dir.cleanup()

    def _create_cow(self, ear_tag="TR-01-1001", father=None, mother=None, status="Sağmal"):
        res = self.client.post(
            "/api/animals",
            json={
                "ear_tag": ear_tag,
                "name": "Testİnek",
                "breed": "Holstein",
                "gender": "Dişi",
                "birth_date": "2022-01-10",
                "status": status,
                "mother_ear_tag": mother,
                "father_ear_tag": father,
            },
        )
        self.assertEqual(res.status_code, 201)
        return res.get_json()

    def test_1_insemination_creates_5_step_task_chain(self):
        """Kural 1: Tek tohumlamadan 5 aşamalı otomatik görev zinciri oluşmalı."""
        cow = self._create_cow("TR-01-2001")
        t0 = date(2026, 5, 1)
        res = self.client.post(
            "/api/reproduction",
            json={
                "animal_id": cow["id"],
                "event_type": "Tohumlama",
                "event_date": t0.isoformat(),
                "bull_code": "BOGA-777",
            },
        )
        self.assertEqual(res.status_code, 201)
        tasks = res.get_json()["created_tasks"]
        self.assertEqual(len(tasks), 5)

        expected = {
            "21. Gün Kızgınlık Kontrolü": (t0 + timedelta(days=21)).isoformat(),
            "Gebelik Muayenesi": (t0 + timedelta(days=50)).isoformat(),
            "Kuruya Çıkarma": (t0 + timedelta(days=223)).isoformat(),
            "Doğum Bölmesi Hazırlığı": (t0 + timedelta(days=268)).isoformat(),
            "Tahmini Doğum": (t0 + timedelta(days=283)).isoformat(),
        }
        actual = {t["task_type"]: t["due_date"] for t in tasks}
        self.assertEqual(actual, expected)

    def test_2_calving_updates_mother_and_creates_calf_chain(self):
        """Kural 2: Doğumda anne Sağmal olur, tek tuşla buzağı ve 4 görevi açılır."""
        cow = self._create_cow("TR-01-3001", status="Kuru")
        bdate = date(2026, 6, 10)
        res = self.client.post(
            "/api/reproduction",
            json={
                "animal_id": cow["id"],
                "event_type": "Doğum",
                "event_date": bdate.isoformat(),
                "bull_code": "BOGA-888",
                "calf": {
                    "ear_tag": "TR-01-3002",
                    "name": "Minik",
                    "gender": "Dişi",
                },
            },
        )
        self.assertEqual(res.status_code, 201)
        data = res.get_json()
        self.assertEqual(data["animal"]["status"], "Sağmal")
        self.assertEqual(data["created_calf"]["status"], "Buzağı")
        self.assertEqual(data["created_calf"]["mother_ear_tag"], "TR-01-3001")

        # 1 ayı doldurmamış buzağı yaş etiketi "X günlük" olmalı
        res_young = self.client.post(
            "/api/animals",
            json={
                "ear_tag": "TR-01-3003",
                "name": "YeniBuzağı",
                "breed": "Simental",
                "gender": "Dişi",
                "birth_date": (date.today() - timedelta(days=12)).isoformat(),
                "status": "Buzağı",
            },
        )
        self.assertEqual(res_young.status_code, 201)
        self.assertEqual(res_young.get_json()["age_label"], "12 günlük")

        calf_tasks = {t["task_type"]: t["due_date"] for t in data["created_tasks"]}
        self.assertEqual(
            calf_tasks,
            {
                "Kolostrum İlk 2 Saat": bdate.isoformat(),
                "Boynuz Köreltme": (bdate + timedelta(days=15)).isoformat(),
                "Sütten Kesme": (bdate + timedelta(days=65)).isoformat(),
                "İlk Tohumlama Hedefi": (bdate + timedelta(days=435)).isoformat(),
            },
        )

    def test_3_inbreeding_shield_blocks_until_confirmed(self):
        """Kural 3: Baba veya anne tarafından dede ile tohumlama uyarısı verilmelidir."""
        mother = self._create_cow("TR-01-4000", father="BOGA-DEDE")
        daughter = self._create_cow(
            "TR-01-4001", mother=mother["ear_tag"], father="BOGA-BABA"
        )

        # Baba ile tohumlama -> 409 uyarısı
        res_father = self.client.post(
            "/api/reproduction",
            json={
                "animal_id": daughter["id"],
                "event_type": "Tohumlama",
                "event_date": date.today().isoformat(),
                "bull_code": "BOGA-BABA",
            },
        )
        self.assertEqual(res_father.status_code, 409)
        self.assertTrue(res_father.get_json()["requires_confirmation"])

        # Anne tarafından dede ile canlı kontrol -> uyarı
        res_gs = self.client.post(
            "/api/reproduction/check-inbreeding",
            json={"animal_id": daughter["id"], "bull_code": "BOGA-DEDE"},
        )
        self.assertEqual(res_gs.status_code, 200)
        self.assertTrue(res_gs.get_json()["has_warning"])

        # Kullanıcı onaylarsa kaydedilebilmeli
        res_confirm = self.client.post(
            "/api/reproduction",
            json={
                "animal_id": daughter["id"],
                "event_type": "Tohumlama",
                "event_date": date.today().isoformat(),
                "bull_code": "BOGA-BABA",
                "confirm_inbreeding": True,
            },
        )
        self.assertEqual(res_confirm.status_code, 201)

    def test_4_withdrawal_lock_activates_and_appears_on_dashboard(self):
        """Kural 4: Arınma süresi içindeki ilaç süt tankı kilidi uyarısını açmalıdır."""
        cow = self._create_cow("TR-01-5001")
        res = self.client.post(
            "/api/health",
            json={
                "animal_id": cow["id"],
                "record_type": "Tedavi/İlaç",
                "treatment_name": "Antibiyotik X",
                "treatment_date": date.today().isoformat(),
                "withdrawal_days": 5,
            },
        )
        self.assertEqual(res.status_code, 201)
        rec = res.get_json()["record"]
        self.assertTrue(rec["is_withdrawal_active"])
        self.assertEqual(
            rec["withdrawal_end_date"],
            (date.today() + timedelta(days=5)).isoformat(),
        )

        dash = self.client.get("/api/dashboard").get_json()
        locks = dash["critical_alerts"]["active_withdrawals"]
        self.assertEqual(len(locks), 1)
        self.assertIn("ana tanka dökülmemelidir", locks[0]["warning_text"])

    def test_5_milk_anomaly_silent_loss_trigger(self):
        """Kural 5: Tank sütü 7 günlük ortalamadan %8+ düşerse anomali uyarısı verilmeli."""
        self._create_cow("TR-01-6001", status="Sağmal")
        self._create_cow("TR-01-6002", status="Sağmal")
        today = date.today()
        for days_ago in range(7, 0, -1):
            self.client.post(
                "/api/milk",
                json={
                    "record_date": (today - timedelta(days=days_ago)).isoformat(),
                    "record_scope": "Sürü Tank Toplamı",
                    "morning_liters": 25.0,
                    "evening_liters": 25.0,
                },
            )
        # Bugün 50 L yerine 44 L (%12 düşüş)
        res = self.client.post(
            "/api/milk",
            json={
                "record_date": today.isoformat(),
                "record_scope": "Sürü Tank Toplamı",
                "morning_liters": 22.0,
                "evening_liters": 22.0,
            },
        )
        self.assertEqual(res.status_code, 201)
        payload = res.get_json()
        self.assertEqual(payload["record"]["active_milking_count"], 2)
        self.assertEqual(payload["record"]["avg_per_animal"], 22.0)
        self.assertTrue(payload["anomaly"]["has_anomaly"])
        self.assertGreaterEqual(payload["anomaly"]["drop_pct"], 8.0)

    def test_6_score_status_green_yellow_red(self):
        """Kural 6: Karne puanı 2. tohumlamada Sarı, 3 başarısız veya 2 mastitis -> Kırmızı."""
        cow = self._create_cow("TR-01-7001")
        self.assertEqual(cow["score_status"], "Yeşil")

        # 2. tohumlama -> Sarı
        for idx in (1, 2):
            self.client.post(
                "/api/reproduction",
                json={
                    "animal_id": cow["id"],
                    "event_type": "Tohumlama",
                    "event_date": (date.today() - timedelta(days=30 - idx * 5)).isoformat(),
                    "bull_code": "BOGA-X",
                    "result": "Boş" if idx == 1 else "Gebe",
                },
            )
        prof = self.client.get(f"/api/animals/{cow['id']}").get_json()
        self.assertEqual(prof["score_status"], "Sarı")

        # Son 90 günde 2 mastitis tedavisi -> Kırmızı
        for d in (10, 2):
            self.client.post(
                "/api/health",
                json={
                    "animal_id": cow["id"],
                    "record_type": "Tedavi/İlaç",
                    "treatment_name": "Mastitis Tedavisi",
                    "treatment_date": (date.today() - timedelta(days=d)).isoformat(),
                    "withdrawal_days": 3,
                },
            )
        prof2 = self.client.get(f"/api/animals/{cow['id']}").get_json()
        self.assertEqual(prof2["score_status"], "Kırmızı")

    def test_7_feed_days_left_and_profitability(self):
        """Kural 7: Yem stok bitiş uyarısı (<=5 gün) ve brüt marj hesabı."""
        self.client.post(
            "/api/feeds",
            json={
                "feed_name": "Yonca",
                "current_stock_kg": 120.0,
                "daily_consumption_kg": 30.0,
                "unit_price_per_kg": 7.0,
            },
        )
        res = self.client.get("/api/feeds")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(data["feeds"][0]["estimated_days_left"], 4.0)
        self.assertTrue(data["feeds"][0]["is_low_stock"])
        self.assertEqual(data["profitability"]["daily_feed_cost_tl"], 210.0)

    def test_bulk_health_qr_svg_and_seed_data(self):
        """Toplu sağlık işlemi, çevrimdışı QR SVG üretimi, görsel yükleme ve seed verisi."""
        with self.app.app_context():
            self.assertTrue(seed_database_if_empty())
            self.assertEqual(Animal.query.count(), 10)
            self.assertGreaterEqual(MilkRecord.query.count(), 9)
            self.assertGreaterEqual(AutomatedTask.query.count(), 5)

        # Toplu aşı
        bulk_res = self.client.post(
            "/api/health/bulk",
            json={
                "target_status": "Sağmal",
                "record_type": "Aşı",
                "treatment_name": "Şap Aşısı",
                "treatment_date": date.today().isoformat(),
                "withdrawal_days": 0,
            },
        )
        self.assertEqual(bulk_res.status_code, 201)
        self.assertEqual(bulk_res.get_json()["created_count"], 5)

        # QR SVG & Veteriner raporu & Görsel sıkıştırma
        qr_res = self.client.get("/api/animals/1/qr.svg")
        self.assertEqual(qr_res.status_code, 200)
        self.assertIn("<svg", qr_res.get_data(as_text=True))

        vet_res = self.client.get("/animals/1/vet-report")
        self.assertEqual(vet_res.status_code, 200)
        self.assertIn("Veteriner", vet_res.get_data(as_text=True))

        # Büyük fotoğraf gönderildiğinde <=800x800 WebP küçültme doğrulaması
        img_buf = io.BytesIO()
        Image.new("RGB", (1600, 1200), color=(30, 120, 90)).save(img_buf, format="PNG")
        img_buf.seek(0)
        photo_res = self.client.post(
            "/api/animals/1/photos",
            data={"head_photo": (img_buf, "test_cow.png")},
            content_type="multipart/form-data",
        )
        self.assertEqual(photo_res.status_code, 200)
        rel_path = photo_res.get_json()["head_photo_path"]
        self.assertTrue(rel_path.endswith(".webp"))
        saved_file = Path(self.temp_dir.name) / Path(rel_path).name
        with Image.open(saved_file) as saved_img:
            self.assertLessEqual(saved_img.width, 800)
            self.assertLessEqual(saved_img.height, 800)

        # Saf Python QR üretici kontrolü
        svg = generate_qr_svg("SURUTAKIP:ANIMAL:TR-35-001421")
        self.assertIn("<rect", svg)


if __name__ == "__main__":
    unittest.main()
