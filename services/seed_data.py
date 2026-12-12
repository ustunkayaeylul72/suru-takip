"""Başlangıç örnek verileri (seed data) üreteci.

En az 8-10 farklı statüde hayvan, aktif süt arınma kilidi, yaklaşan kuruya
çıkarma görevi, bugüne ait yapılacaklar ve 10 günlük tank sütü verisi oluşturur.
"""

from __future__ import annotations

from datetime import date, timedelta

from models import (
    Animal,
    AppSetting,
    AutomatedTask,
    FeedInventory,
    HealthRecord,
    MilkRecord,
    ReproductionEvent,
    db,
)
from services.rules_engine import (
    compute_withdrawal_end_date,
    handle_reproduction_event_side_effects,
    recalculate_all_scores,
    update_feed_days_left,
)


def seed_database_if_empty(force: bool = False, farm_id: int | None = None) -> bool:
    """Hedef çiftlik boşsa gerçekçi küçük-orta ölçekli süt işletmesi verisi ekler."""
    from services.farm_service import get_or_create_demo_farm

    target_farm_id = farm_id if farm_id is not None else get_or_create_demo_farm().id
    if not force and Animal.query.filter_by(farm_id=target_farm_id).first() is not None:
        return False

    today = date.today()

    # 1. İşletme Ayarı (Süt litre fiyatı)
    if not AppSetting.query.filter_by(farm_id=target_farm_id, key="milk_price_per_liter").first():
        db.session.add(AppSetting(farm_id=target_farm_id, key="milk_price_per_liter", value="17.50"))

    # 2. 10 Adet Farklı Durumlarda Hayvan
    animals_spec = [
        {
            "ear_tag": "TR-35-001421",
            "name": "Sarıkız",
            "breed": "Holstein",
            "gender": "Dişi",
            "birth_date": today - timedelta(days=1460),  # ~4 yaş
            "status": "Sağmal",
            "mother_ear_tag": "TR-35-000810",
            "father_ear_tag": "BOGA-HOL-901",
        },
        {
            "ear_tag": "TR-35-001422",
            "name": "Karagöz",
            "breed": "Holstein",
            "gender": "Dişi",
            "birth_date": today - timedelta(days=1280),
            "status": "Sağmal",
            "mother_ear_tag": "TR-35-000815",
            "father_ear_tag": "BOGA-HOL-902",
        },
        {
            "ear_tag": "TR-35-001423",
            "name": "Papatya",
            "breed": "Simental",
            "gender": "Dişi",
            "birth_date": today - timedelta(days=1600),
            "status": "Sağmal",
            "mother_ear_tag": "TR-35-000790",
            "father_ear_tag": "BOGA-SIM-401",
        },
        {
            "ear_tag": "TR-35-001424",
            "name": "Benekli",
            "breed": "Holstein",
            "gender": "Dişi",
            "birth_date": today - timedelta(days=1100),
            "status": "Sağmal",
            "mother_ear_tag": "TR-35-001421",
            "father_ear_tag": "BOGA-HOL-901",
        },
        {
            "ear_tag": "TR-35-001425",
            "name": "Nazlı",
            "breed": "Montofon",
            "gender": "Dişi",
            "birth_date": today - timedelta(days=1520),
            "status": "Kuru",
            "mother_ear_tag": "TR-35-000701",
            "father_ear_tag": "BOGA-MON-210",
        },
        {
            "ear_tag": "TR-35-001426",
            "name": "Kınalı",
            "breed": "Simental",
            "gender": "Dişi",
            "birth_date": today - timedelta(days=760),
            "status": "Gebe",
            "mother_ear_tag": "TR-35-001423",
            "father_ear_tag": "BOGA-SIM-405",
        },
        {
            "ear_tag": "TR-35-001427",
            "name": "Fındık",
            "breed": "Holstein",
            "gender": "Dişi",
            "birth_date": today - timedelta(days=510),
            "status": "Düve",
            "mother_ear_tag": "TR-35-001422",
            "father_ear_tag": "BOGA-HOL-902",
        },
        {
            "ear_tag": "TR-35-001428",
            "name": "Sütçü",
            "breed": "Holstein",
            "gender": "Dişi",
            "birth_date": today - timedelta(days=1340),
            "status": "Sağmal",
            "mother_ear_tag": "TR-35-000830",
            "father_ear_tag": "BOGA-HOL-904",
        },
        {
            "ear_tag": "TR-35-001429",
            "name": "Boncuk",
            "breed": "Simental",
            "gender": "Dişi",
            "birth_date": today - timedelta(days=15),
            "status": "Buzağı",
            "mother_ear_tag": "TR-35-001423",
            "father_ear_tag": "BOGA-SIM-405",
        },
        {
            "ear_tag": "TR-35-001430",
            "name": "Paşa",
            "breed": "Simental",
            "gender": "Erkek",
            "birth_date": today - timedelta(days=420),
            "status": "Besi",
            "mother_ear_tag": "TR-35-000845",
            "father_ear_tag": "BOGA-SIM-401",
        },
    ]

    animal_map: dict[str, Animal] = {}
    for spec in animals_spec:
        animal = Animal(
            **spec,
            farm_id=target_farm_id,
            qr_code_data=f"SURUTAKIP:ANIMAL:{spec['ear_tag']}",
            score_status="Yeşil",
        )
        db.session.add(animal)
        animal_map[spec["ear_tag"]] = animal
    db.session.flush()

    # 3. Üreme Olayları ve Otomatik Görev Zincirleri
    # Sarıkız: 221 gün önce tohumlandı -> 2 gün sonra Kuruya Çıkarma görevi!
    sarikiz = animal_map["TR-35-001421"]
    e1 = ReproductionEvent(
        animal_id=sarikiz.id,
        event_type="Tohumlama",
        event_date=today - timedelta(days=221),
        bull_code="BOGA-HOL-908",
        insemination_count=1,
        result="Gebe",
        notes="1. tohumlamada tuttu.",
    )
    db.session.add(e1)
    db.session.flush()
    handle_reproduction_event_side_effects(sarikiz, e1)
    # 21. gün ve 50. gün geçmiş görevlerini tamamlandı yap
    AutomatedTask.query.filter(
        AutomatedTask.animal_id == sarikiz.id,
        AutomatedTask.due_date < today,
    ).update({"is_completed": True}, synchronize_session=False)
    db.session.add(
        ReproductionEvent(
            animal_id=sarikiz.id,
            event_type="Gebelik Muayenesi",
            event_date=today - timedelta(days=171),
            result="Gebe",
            notes="Ultrason ile gebelik doğrulandı.",
        )
    )

    # Karagöz: 21 gün önce tohumlandı -> Bugün "21. Gün Kızgınlık Kontrolü" görevi var!
    karagoz = animal_map["TR-35-001422"]
    e2 = ReproductionEvent(
        animal_id=karagoz.id,
        event_type="Tohumlama",
        event_date=today - timedelta(days=21),
        bull_code="BOGA-HOL-911",
        insemination_count=2,
        result="Beklemede",
        notes="2. tohumlama denemesi.",
    )
    db.session.add(e2)
    db.session.flush()
    handle_reproduction_event_side_effects(karagoz, e2)

    # Sütçü: 3 başarısız tohumlama -> Kırmızı karne puanı örneği
    sutcu = animal_map["TR-35-001428"]
    for idx, days_ago in enumerate((130, 105, 80), start=1):
        ev = ReproductionEvent(
            animal_id=sutcu.id,
            event_type="Tohumlama",
            event_date=today - timedelta(days=days_ago),
            bull_code="BOGA-HOL-909",
            insemination_count=idx,
            result="Boş",
            notes=f"{idx}. tohumlama boş çıktı.",
        )
        db.session.add(ev)

    # Nazlı: Kuru inek, 268 gün önce tohumlandı -> Bugün "Doğum Bölmesi Hazırlığı"!
    nazli = animal_map["TR-35-001425"]
    e3 = ReproductionEvent(
        animal_id=nazli.id,
        event_type="Tohumlama",
        event_date=today - timedelta(days=268),
        bull_code="BOGA-MON-215",
        insemination_count=1,
        result="Gebe",
        notes="Sağlıklı gebelik.",
    )
    db.session.add(e3)
    db.session.flush()
    handle_reproduction_event_side_effects(nazli, e3)
    AutomatedTask.query.filter(
        AutomatedTask.animal_id == nazli.id,
        AutomatedTask.due_date < today,
    ).update({"is_completed": True}, synchronize_session=False)
    nazli.status = "Kuru"

    # Kınalı: Gebe düve (2. tohumlamada gebe -> Sarı karne puanı örneği)
    kinali = animal_map["TR-35-001426"]
    e4 = ReproductionEvent(
        animal_id=kinali.id,
        event_type="Tohumlama",
        event_date=today - timedelta(days=110),
        bull_code="BOGA-SIM-409",
        insemination_count=2,
        result="Gebe",
        notes="2. tohumlamada gebe kaldı.",
    )
    db.session.add(e4)
    db.session.flush()
    handle_reproduction_event_side_effects(kinali, e4)
    AutomatedTask.query.filter(
        AutomatedTask.animal_id == kinali.id,
        AutomatedTask.due_date < today,
    ).update({"is_completed": True}, synchronize_session=False)

    # Boncuk (15 günlük buzağı): Bugün Boynuz Köreltme görevi!
    boncuk = animal_map["TR-35-001429"]
    for t_type, offset, done in (
        ("Kolostrum İlk 2 Saat", 0, True),
        ("Boynuz Köreltme", 15, False),
        ("Sütten Kesme", 65, False),
        ("İlk Tohumlama Hedefi", 435, False),
    ):
        db.session.add(
            AutomatedTask(
                animal_id=boncuk.id,
                task_type=t_type,
                due_date=boncuk.birth_date + timedelta(days=offset),
                is_completed=done,
            )
        )

    # 4. Sağlık Kayıtları ve Aktif Süt Arınma Kilidi
    # Karagöz: 2 gün önce 5 gün arınmalı antibiyotik -> 3 gün daha süt tanka dökülmemeli!
    t_date_active = today - timedelta(days=2)
    db.session.add(
        HealthRecord(
            animal_id=karagoz.id,
            record_type="Tedavi/İlaç",
            treatment_name="Mastijet Fort (Meme İçi Antibiyotik)",
            treatment_date=t_date_active,
            withdrawal_days=5,
            withdrawal_end_date=compute_withdrawal_end_date(t_date_active, 5),
            notes="Sol ön meme lobunda hafif sertlik için 3 tüp uygulandı.",
        )
    )

    # Sütçü: Son 90 günde 2 tekrarlayan ayak/mastitis tedavisi (geçmiş arınma)
    for d_ago, tr_name in ((45, "Subklinik Mastitis Tedavisi"), (18, "Ayak / Tırnak Bakımı ve Bandaj")):
        td = today - timedelta(days=d_ago)
        db.session.add(
            HealthRecord(
                animal_id=sutcu.id,
                record_type="Tedavi/İlaç",
                treatment_name=tr_name,
                treatment_date=td,
                withdrawal_days=4,
                withdrawal_end_date=compute_withdrawal_end_date(td, 4),
                notes="Tekrarlayan kontrol kaydı.",
            )
        )

    # Sürü genel şap aşısı örneği (geçmiş)
    db.session.add(
        HealthRecord(
            animal_id=sarikiz.id,
            record_type="Aşı",
            treatment_name="Şap Aşısı (Sonbahar)",
            treatment_date=today - timedelta(days=40),
            withdrawal_days=0,
            withdrawal_end_date=None,
            notes="Rutin sürü aşılama.",
        )
    )

    # 5. Günlük Süt Kayıtları (10 günlük tank sütü + son gün %9 düşüş örneği)
    # 5 sağmal hayvan: Sarıkız, Karagöz, Papatya, Benekli, Sütçü
    milking_count = 5
    tank_history = [
        (9, 64.0, 58.0),  # 122 L
        (8, 65.5, 59.5),  # 125 L
        (7, 65.0, 59.0),  # 124 L
        (6, 66.0, 60.0),  # 126 L
        (5, 64.5, 58.5),  # 123 L
        (4, 65.0, 59.0),  # 124 L
        (3, 66.0, 60.0),  # 126 L
        (2, 65.5, 59.5),  # 125 L
        (1, 58.0, 53.0),  # 111 L (~%10.6 düşüş -> Sessiz Kayıp uyarısı tetikler)
    ]
    for days_ago, morning, evening in tank_history:
        total = round(morning + evening, 2)
        db.session.add(
            MilkRecord(
                farm_id=target_farm_id,
                record_date=today - timedelta(days=days_ago),
                record_scope="Sürü Tank Toplamı",
                animal_id=None,
                morning_liters=morning,
                evening_liters=evening,
                total_liters=total,
                active_milking_count=milking_count,
                avg_per_animal=round(total / milking_count, 2),
            )
        )

    # Bireysel süt verim örnekleri (Benekli sürü ort. 24.5 L iken ~19 L -> Sarı karne!)
    for days_ago in (3, 2, 1):
        db.session.add(
            MilkRecord(
                farm_id=target_farm_id,
                record_date=today - timedelta(days=days_ago),
                record_scope="Bireysel",
                animal_id=sarikiz.id,
                morning_liters=15.0,
                evening_liters=13.5,
                total_liters=28.5,
                active_milking_count=1,
                avg_per_animal=28.5,
            )
        )
        db.session.add(
            MilkRecord(
                farm_id=target_farm_id,
                record_date=today - timedelta(days=days_ago),
                record_scope="Bireysel",
                animal_id=animal_map["TR-35-001424"].id,
                morning_liters=10.0,
                evening_liters=9.0,
                total_liters=19.0,
                active_milking_count=1,
                avg_per_animal=19.0,
            )
        )

    # 6. Yem Stokları (biri <= 5 gün uyarısı verecek şekilde)
    feeds = [
        FeedInventory(
            farm_id=target_farm_id,
            feed_name="Süt Yemi (21 HP)",
            current_stock_kg=1150.0,
            daily_consumption_kg=62.0,
            unit_price_per_kg=12.80,
        ),
        FeedInventory(
            farm_id=target_farm_id,
            feed_name="Mısır Silajı",
            current_stock_kg=3400.0,
            daily_consumption_kg=210.0,
            unit_price_per_kg=2.60,
        ),
        FeedInventory(
            farm_id=target_farm_id,
            feed_name="Kuru Yonca Otu",
            current_stock_kg=220.0,
            daily_consumption_kg=55.0,  # 4.0 gün kaldı -> Sipariş uyarısı!
            unit_price_per_kg=7.20,
        ),
        FeedInventory(
            farm_id=target_farm_id,
            feed_name="Arpa Ezmesi",
            current_stock_kg=450.0,
            daily_consumption_kg=28.0,
            unit_price_per_kg=9.50,
        ),
    ]
    for f in feeds:
        update_feed_days_left(f)
        db.session.add(f)

    db.session.flush()
    recalculate_all_scores(ref_date=today, farm_id=target_farm_id)
    db.session.commit()
    return True
