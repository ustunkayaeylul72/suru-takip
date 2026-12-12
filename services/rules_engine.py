"""Akıllı Sürü Takip ve Karar Destek Motoru (rules_engine.py).

Bu modül pasif veri girişi yerine biyolojik takvim hesaplamalarını, akrabalı
yetiştirme kontrolünü, süt arınma kilitlerini, sessiz süt kaybı anomalilerini,
otomatik hayvan karne puanlamasını ve yem kârlılık/stok uyarılarını yönetir.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from flask import current_app
from sqlalchemy import func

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

from services.farm_service import resolve_farm_id

# Kural 6'da tekrarlayan mastitis / ayak tedavisi tespiti için anahtar kelimeler
CHRONIC_ISSUE_KEYWORDS = (
    "mastitis",
    "mastit",
    "meme",
    "ayak",
    "tırnak",
    "tirnak",
    "topal",
    "laminitis",
)


def _cfg(name: str, default: Any) -> Any:
    """Flask app config varsa oradan, yoksa varsayılandan eşik okur."""
    try:
        return current_app.config.get(name, default)
    except RuntimeError:
        return default


# ---------------------------------------------------------------------------
# 1. TEK TOHUMLAMA TARİHİNDEN 5 AŞAMALI OTOMATİK ZİNCİR
# ---------------------------------------------------------------------------
def create_insemination_task_chain(
    animal: Animal, event: ReproductionEvent
) -> list[AutomatedTask]:
    """Tohumlama tarihinden (T_0) itibaren 5 biyolojik görev oluşturur.

    Biyolojik gün kuralları (süt sığırı ort. gebelik süresi = 283 gün):
      - T_0 + 21 gün  : İlk östrus (kızgınlık) geri dönüş kontrolü
      - T_0 + 50 gün  : Rektal/ultrason gebelik muayenesi (45-60 gün penceresi)
      - T_0 + 223 gün : Kuruya çıkarma (tahmini doğuma 60 gün kala = 283 - 60)
      - T_0 + 268 gün : Doğum bölmesi temizliği ve özel bakım (doğuma 15 gün kala)
      - T_0 + 283 gün : Tahmini doğum tarihi uyarısı
    """
    t0 = event.event_date

    # Önceki başarısız/beklemede kalmış açık tohumlama zinciri görevlerini kapat
    stale_task_types = (
        "21. Gün Kızgınlık Kontrolü",
        "Gebelik Muayenesi",
        "Kuruya Çıkarma",
        "Doğum Bölmesi Hazırlığı",
        "Tahmini Doğum",
    )
    AutomatedTask.query.filter(
        AutomatedTask.animal_id == animal.id,
        AutomatedTask.is_completed.is_(False),
        AutomatedTask.task_type.in_(stale_task_types),
    ).delete(synchronize_session=False)

    schedule = [
        ("21. Gün Kızgınlık Kontrolü", _cfg("ESTRUS_CHECK_DAYS", 21)),
        ("Gebelik Muayenesi", _cfg("PREGNANCY_CHECK_DAYS", 50)),
        ("Kuruya Çıkarma", _cfg("DRY_OFF_DAYS_FROM_INSEMINATION", 223)),
        ("Doğum Bölmesi Hazırlığı", _cfg("CALVING_PEN_PREP_DAYS_FROM_INSEMINATION", 268)),
        ("Tahmini Doğum", _cfg("EXPECTED_GESTATION_DAYS", 283)),
    ]

    created: list[AutomatedTask] = []
    for task_type, offset_days in schedule:
        task = AutomatedTask(
            animal_id=animal.id,
            task_type=task_type,
            due_date=t0 + timedelta(days=offset_days),
            is_completed=False,
            source_event_id=event.id,
        )
        db.session.add(task)
        created.append(task)
    return created


def handle_reproduction_event_side_effects(
    animal: Animal, event: ReproductionEvent
) -> list[AutomatedTask]:
    """Üreme olayının türüne göre durum güncelleme ve görev zincirini tetikler."""
    created_tasks: list[AutomatedTask] = []

    if event.event_type == "Tohumlama":
        created_tasks = create_insemination_task_chain(animal, event)

    elif event.event_type == "Gebelik Muayenesi":
        # Bekleyen Gebelik Muayenesi görevini tamamlandı işaretle
        AutomatedTask.query.filter(
            AutomatedTask.animal_id == animal.id,
            AutomatedTask.is_completed.is_(False),
            AutomatedTask.task_type.in_(
                ("21. Gün Kızgınlık Kontrolü", "Gebelik Muayenesi")
            ),
        ).update({"is_completed": True}, synchronize_session=False)

        if event.result == "Gebe":
            # Düve gebe kaldığında statüsü Gebe olur; Sağmal kuruya çıkana dek Sağmal kalır
            if animal.status == "Düve":
                animal.status = "Gebe"
        elif event.result == "Boş":
            # Boş çıkan hayvanda ileri doğuma dönük açık görevleri temizle
            AutomatedTask.query.filter(
                AutomatedTask.animal_id == animal.id,
                AutomatedTask.is_completed.is_(False),
                AutomatedTask.task_type.in_(
                    ("Kuruya Çıkarma", "Doğum Bölmesi Hazırlığı", "Tahmini Doğum")
                ),
            ).delete(synchronize_session=False)

    elif event.event_type == "Kuruya Çıkarma":
        animal.status = "Kuru"
        AutomatedTask.query.filter(
            AutomatedTask.animal_id == animal.id,
            AutomatedTask.is_completed.is_(False),
            AutomatedTask.task_type == "Kuruya Çıkarma",
        ).update({"is_completed": True}, synchronize_session=False)

    elif event.event_type == "Kızgınlık":
        # Kızgınlık görüldüyse önceki bekleyen 21. gün kontrolünü kapat
        AutomatedTask.query.filter(
            AutomatedTask.animal_id == animal.id,
            AutomatedTask.is_completed.is_(False),
            AutomatedTask.task_type == "21. Gün Kızgınlık Kontrolü",
        ).update({"is_completed": True}, synchronize_session=False)

    elif event.event_type == "Doğum":
        # Kural 2: Doğumda anne hayvanın durumu otomatik Sağmal olur
        animal.status = "Sağmal"
        AutomatedTask.query.filter(
            AutomatedTask.animal_id == animal.id,
            AutomatedTask.is_completed.is_(False),
            AutomatedTask.task_type.in_(
                ("Kuruya Çıkarma", "Doğum Bölmesi Hazırlığı", "Tahmini Doğum")
            ),
        ).update({"is_completed": True}, synchronize_session=False)

    return created_tasks


# ---------------------------------------------------------------------------
# 2. DOĞUM VE BUZAĞI TAKİP ZİNCİRİ
# ---------------------------------------------------------------------------
def create_calf_and_task_chain(
    mother: Animal,
    birth_date: date,
    calf_ear_tag: str,
    calf_name: str = "",
    calf_gender: str = "Dişi",
    calf_breed: str | None = None,
    father_ear_tag: str | None = None,
    source_event: ReproductionEvent | None = None,
) -> tuple[Animal, list[AutomatedTask]]:
    """Doğum sonrası yeni buzağı kartı ve 4 aşamalı buzağı görev zinciri oluşturur.

    Biyolojik gün kuralları:
      - D_0 + 0 gün   : Kolostrum İlk 2 Saat (pasif bağışıklık için kritik)
      - D_0 + 15 gün  : Boynuz Köreltme (erken dönem daha az stres)
      - D_0 + 65 gün  : Sütten Kesme (rumen gelişimi sonrası)
      - D_0 + 435 gün : İlk Tohumlama Hedefi (~14.5 ay, dişi buzağılar için)
    """
    resolved_father = father_ear_tag
    if not resolved_father:
        # Annenin son tohumlama kaydındaki boğa/tohum kodunu miras al
        last_insem = (
            ReproductionEvent.query.filter_by(
                animal_id=mother.id, event_type="Tohumlama"
            )
            .order_by(ReproductionEvent.event_date.desc(), ReproductionEvent.id.desc())
            .first()
        )
        if last_insem and last_insem.bull_code:
            resolved_father = last_insem.bull_code

    clean_tag = calf_ear_tag.strip().upper()
    calf = Animal(
        farm_id=mother.farm_id,
        ear_tag=clean_tag,
        name=calf_name.strip() or None,
        breed=calf_breed or mother.breed,
        gender=calf_gender if calf_gender in ("Dişi", "Erkek") else "Dişi",
        birth_date=birth_date,
        status="Buzağı",
        mother_ear_tag=mother.ear_tag,
        father_ear_tag=resolved_father,
        qr_code_data=f"SURUTAKIP:ANIMAL:{clean_tag}",
        score_status="Yeşil",
    )
    db.session.add(calf)
    db.session.flush()

    calf_schedule = [
        ("Kolostrum İlk 2 Saat", _cfg("CALF_COLOSTRUM_DAYS", 0)),
        ("Boynuz Köreltme", _cfg("CALF_DEHORNING_DAYS", 15)),
        ("Sütten Kesme", _cfg("CALF_WEANING_DAYS", 65)),
    ]
    if calf.gender == "Dişi":
        calf_schedule.append(
            ("İlk Tohumlama Hedefi", _cfg("CALF_FIRST_INSEMINATION_DAYS", 435))
        )

    tasks: list[AutomatedTask] = []
    for task_type, offset_days in calf_schedule:
        t = AutomatedTask(
            animal_id=calf.id,
            task_type=task_type,
            due_date=birth_date + timedelta(days=offset_days),
            is_completed=False,
            source_event_id=source_event.id if source_event else None,
        )
        db.session.add(t)
        tasks.append(t)

    return calf, tasks


# ---------------------------------------------------------------------------
# 3. AKRABALI YETİŞTİRME (SOY KÜTÜĞÜ) KALKANI
# ---------------------------------------------------------------------------
def _norm_code(value: str | None) -> str:
    return (value or "").strip().upper()


def check_inbreeding_risk(animal: Animal, bull_code: str | None) -> dict:
    """Seçilen boğa/tohum kodunu hayvanın soy kütüğü ile karşılaştırır.

    Kontrol edilen yakın kan bağları:
      1. Doğrudan baba eşleşmesi (hayvanın babası ile tohumlama - %50 kan bağı)
      2. Anne tarafından dede eşleşmesi (annenin babası ile tohumlama - %25 kan bağı)
      3. Aynı baba / üvey kardeş kesişimi veya küpe kodu çakışması
    """
    bull = _norm_code(bull_code)
    if not bull:
        return {"has_warning": False, "risk_level": "Yok", "reasons": []}

    reasons: list[str] = []
    father = _norm_code(animal.father_ear_tag)
    mother_tag = _norm_code(animal.mother_ear_tag)

    if father and bull == father:
        reasons.append(
            f"Seçilen boğa/tohum kodu ({bull}), hayvanın babası ({father}) ile birebir eşleşiyor (Baba-Kız akrabalığı)."
        )

    if mother_tag and bull == mother_tag:
        reasons.append(
            f"Girilen kod ({bull}), hayvanın anne küpe numarası ({mother_tag}) ile aynı!"
        )

    if mother_tag:
        mother = Animal.query.filter(
            Animal.farm_id == animal.farm_id,
            func.upper(Animal.ear_tag) == mother_tag,
        ).first()
        if mother:
            maternal_grandsire = _norm_code(mother.father_ear_tag)
            if maternal_grandsire and bull == maternal_grandsire:
                reasons.append(
                    f"Seçilen boğa kodu ({bull}), hayvanın anne tarafından dedesi ({maternal_grandsire}) ile eşleşiyor (Yakın kan bağı)."
                )

    if father:
        # Baba üzerinden aynı boğaya ait başka bir ebeveyn bağı olup olmadığını kontrol et
        sire_record = Animal.query.filter(
            Animal.farm_id == animal.farm_id,
            func.upper(Animal.ear_tag) == father,
        ).first()
        if sire_record and _norm_code(sire_record.father_ear_tag) == bull:
            reasons.append(
                f"Seçilen boğa kodu ({bull}), hayvanın baba tarafından dedesi ile aynı."
            )

    if reasons:
        return {
            "has_warning": True,
            "risk_level": "Yüksek",
            "reasons": reasons,
            "message": "AKRABALI YETİŞTİRME UYARISI: " + " ".join(reasons),
        }
    return {"has_warning": False, "risk_level": "Yok", "reasons": []}


# ---------------------------------------------------------------------------
# 4. SÜT TANKI ARINMA SÜRESİ KİLİDİ
# ---------------------------------------------------------------------------
def compute_withdrawal_end_date(
    treatment_date: date, withdrawal_days: int
) -> date | None:
    """Tedavi tarihine arınma gününü ekleyerek tank kilidi bitiş tarihini hesaplar."""
    if not withdrawal_days or withdrawal_days <= 0:
        return None
    return treatment_date + timedelta(days=int(withdrawal_days))


def get_animal_active_withdrawal(
    animal_id: int, ref_date: date | None = None
) -> dict | None:
    """Hayvanın bugün itibarıyla aktif bir süt/et arınma kilidi varsa özet döndürür."""
    today = ref_date or date.today()
    records = (
        HealthRecord.query.filter(
            HealthRecord.animal_id == animal_id,
            HealthRecord.withdrawal_days > 0,
            HealthRecord.withdrawal_end_date.isnot(None),
            HealthRecord.withdrawal_end_date >= today,
        )
        .order_by(HealthRecord.withdrawal_end_date.desc())
        .all()
    )
    if not records:
        return None

    # En uzun arınma süresine sahip aktif kaydı esas al
    active = records[0]
    remaining = active.remaining_withdrawal_days(today)
    return {
        "record_id": active.id,
        "treatment_name": active.treatment_name,
        "treatment_date": active.treatment_date.isoformat(),
        "withdrawal_end_date": active.withdrawal_end_date.isoformat(),
        "remaining_days": remaining,
        "warning_text": (
            f"DİKKAT: Bu hayvanın sütü {remaining} gün daha ana tanka dökülmemelidir!"
        ),
    }


def get_all_active_withdrawals(ref_date: date | None = None, farm_id: int | None = None) -> list[dict]:
    """İşletmedeki tüm aktif arınma kilidi bulunan hayvanların listesini döndürür."""
    today = ref_date or date.today()
    fid = resolve_farm_id(farm_id)
    records = (
        HealthRecord.query.join(Animal)
        .filter(
            Animal.farm_id == fid,
            HealthRecord.withdrawal_days > 0,
            HealthRecord.withdrawal_end_date.isnot(None),
            HealthRecord.withdrawal_end_date >= today,
        )
        .order_by(HealthRecord.withdrawal_end_date.desc())
        .all()
    )
    by_animal: dict[int, dict] = {}
    for rec in records:
        if rec.animal_id in by_animal:
            continue
        remaining = rec.remaining_withdrawal_days(today)
        by_animal[rec.animal_id] = {
            "animal_id": rec.animal_id,
            "ear_tag": rec.animal.ear_tag,
            "animal_name": rec.animal.name or "",
            "treatment_name": rec.treatment_name,
            "withdrawal_end_date": rec.withdrawal_end_date.isoformat(),
            "remaining_days": remaining,
            "warning_text": (
                f"DİKKAT: {rec.animal.ear_tag} küpeli hayvanın sütü {remaining} gün daha ana tanka dökülmemelidir!"
            ),
        }
    return list(by_animal.values())


# ---------------------------------------------------------------------------
# 5. GÜNLÜK TANK SÜTÜ VE "SESSİZ KAYIP" ANOMALİ UYARISI
# ---------------------------------------------------------------------------
def evaluate_milk_anomaly(ref_date: date | None = None, farm_id: int | None = None) -> dict | None:
    """Son tank sütü kaydını önceki 7 günlük hareketli ortalamayla karşılaştırır.

    Eşik: Son kayıt, önceki 7 günlük hareketli ortalamanın %8 veya daha fazla
    altına düşmüşse sessiz verim kaybı uyarısı üretir.
    """
    threshold_pct = float(_cfg("MILK_DROP_ANOMALY_THRESHOLD_PCT", 8.0))
    fid = resolve_farm_id(farm_id)
    query = MilkRecord.query.filter_by(farm_id=fid, record_scope="Sürü Tank Toplamı")
    if ref_date is not None:
        query = query.filter(MilkRecord.record_date <= ref_date)

    records = (
        query.order_by(MilkRecord.record_date.desc(), MilkRecord.id.desc())
        .limit(8)
        .all()
    )
    if len(records) < 2:
        return None

    latest = records[0]
    baseline = records[1:8]  # Önceki en fazla 7 kayıt

    avg_7d_total = sum(r.total_liters for r in baseline) / len(baseline)
    avg_7d_per_animal = sum(r.avg_per_animal for r in baseline) / len(baseline)

    if avg_7d_total <= 0:
        return None

    total_drop_pct = ((avg_7d_total - latest.total_liters) / avg_7d_total) * 100.0
    per_animal_drop_pct = (
        ((avg_7d_per_animal - latest.avg_per_animal) / avg_7d_per_animal) * 100.0
        if avg_7d_per_animal > 0
        else 0.0
    )

    max_drop = max(total_drop_pct, per_animal_drop_pct)
    if max_drop >= threshold_pct:
        return {
            "has_anomaly": True,
            "latest_date": latest.record_date.isoformat(),
            "latest_total_liters": round(latest.total_liters, 2),
            "avg_7d_total_liters": round(avg_7d_total, 2),
            "latest_avg_per_animal": round(latest.avg_per_animal, 2),
            "avg_7d_per_animal": round(avg_7d_per_animal, 2),
            "drop_pct": round(max_drop, 1),
            "message": (
                "Dün toplam sütünüz son 7 günlük ortalamanın altında kaldı "
                f"(%{round(max_drop, 1)} düşüş: {round(latest.total_liters, 1)} L / "
                f"7g ort. {round(avg_7d_total, 1)} L); gizli mastitis, su kesintisi, "
                "ısı stresi veya yem kaynaklı bir sorun olabilir."
            ),
        }
    return None


# ---------------------------------------------------------------------------
# 6. HIZLI KARNE PUANI (YEŞİL / SARI / KIRMIZI)
# ---------------------------------------------------------------------------
def _get_herd_avg_milk_per_animal(farm_id: int | None = None) -> float:
    """Sürü tankı son 7 günlük ortalama hayvan başı süt verimini döndürür."""
    fid = resolve_farm_id(farm_id)
    latest_tank = (
        MilkRecord.query.filter_by(farm_id=fid, record_scope="Sürü Tank Toplamı")
        .order_by(MilkRecord.record_date.desc())
        .limit(7)
        .all()
    )
    if not latest_tank:
        return 0.0
    valid = [r.avg_per_animal for r in latest_tank if (r.avg_per_animal or 0) > 0]
    return sum(valid) / len(valid) if valid else 0.0


def recalculate_animal_score(animal: Animal, ref_date: date | None = None) -> str:
    """Hayvanın üreme, sağlık ve verim geçmişine göre karne puanını hesaplar.

    Kurallar:
      - Kırmızı (İnceleme Gerekli):
          * Son laktasyonda >= 3 başarısız tohumlama (veya 3+ deneme) VEYA
          * Son 90 günde >= 2 tekrarlayan mastitis/ayak tedavisi kaydı.
      - Sarı (İzlenmeli):
          * 2. tohumlamada gebe kaldıysa (veya güncel döngüde 2. tohumlamadaysa) VEYA
          * Bireysel ortalama süt verimi sürü ortalamasının %15 veya daha altındaysa.
      - Yeşil (Verimli):
          * Düzenli döl tutan ve sağlık/verim sorunu olmayan hayvanlar.
    """
    today = ref_date or date.today()
    ninety_days_ago = today - timedelta(days=90)

    # Son doğum tarihini bul (son laktasyon başlangıcı)
    last_calving = (
        ReproductionEvent.query.filter_by(animal_id=animal.id, event_type="Doğum")
        .order_by(ReproductionEvent.event_date.desc(), ReproductionEvent.id.desc())
        .first()
    )
    cycle_start = last_calving.event_date if last_calving else date(1900, 1, 1)

    insem_query = ReproductionEvent.query.filter(
        ReproductionEvent.animal_id == animal.id,
        ReproductionEvent.event_type == "Tohumlama",
        ReproductionEvent.event_date >= cycle_start,
    ).order_by(ReproductionEvent.event_date.desc(), ReproductionEvent.id.desc())
    cycle_insems = insem_query.all()

    failed_insem_count = sum(1 for e in cycle_insems if e.result == "Boş")
    max_insem_num = max((e.insemination_count or 1 for e in cycle_insems), default=0)

    # Son 90 gündeki mastitis / ayak tedavi sayısı
    recent_health = HealthRecord.query.filter(
        HealthRecord.animal_id == animal.id,
        HealthRecord.treatment_date >= ninety_days_ago,
        HealthRecord.treatment_date <= today,
    ).all()
    chronic_issue_count = 0
    for h in recent_health:
        haystack = f"{h.treatment_name or ''} {h.notes or ''}".lower()
        if any(kw in haystack for kw in CHRONIC_ISSUE_KEYWORDS):
            chronic_issue_count += 1

    # KIRMIZI kontrolü
    if failed_insem_count >= 3 or max_insem_num >= 3 or chronic_issue_count >= 2:
        animal.score_status = "Kırmızı"
        return "Kırmızı"

    # SARI kontrolü: 2. tohumlama veya %15 düşük bireysel verim
    preg_check = (
        ReproductionEvent.query.filter(
            ReproductionEvent.animal_id == animal.id,
            ReproductionEvent.event_date >= cycle_start,
            ReproductionEvent.result == "Gebe",
        )
        .order_by(ReproductionEvent.event_date.desc())
        .first()
    )
    second_try_pregnant = bool(preg_check and max_insem_num == 2)
    currently_second_try = max_insem_num == 2

    low_individual_yield = False
    herd_avg = _get_herd_avg_milk_per_animal(farm_id=animal.farm_id)
    if herd_avg > 0 and animal.status == "Sağmal":
        indiv_records = (
            MilkRecord.query.filter_by(
                animal_id=animal.id, record_scope="Bireysel"
            )
            .order_by(MilkRecord.record_date.desc())
            .limit(7)
            .all()
        )
        if indiv_records:
            indiv_avg = sum(r.total_liters for r in indiv_records) / len(indiv_records)
            threshold_pct = float(_cfg("INDIVIDUAL_LOW_YIELD_THRESHOLD_PCT", 15.0))
            if indiv_avg <= herd_avg * (1.0 - threshold_pct / 100.0):
                low_individual_yield = True

    if second_try_pregnant or currently_second_try or low_individual_yield:
        animal.score_status = "Sarı"
        return "Sarı"

    animal.score_status = "Yeşil"
    return "Yeşil"


def recalculate_all_scores(ref_date: date | None = None, farm_id: int | None = None) -> None:
    """Çiftlikteki tüm hayvanların karne puanını günceller."""
    fid = resolve_farm_id(farm_id)
    for animal in Animal.query.filter_by(farm_id=fid).all():
        recalculate_animal_score(animal, ref_date=ref_date)


# ---------------------------------------------------------------------------
# 7. YEM STOK BİTİŞ VE KÂRLILIK HESABI
# ---------------------------------------------------------------------------
def update_feed_days_left(feed: FeedInventory) -> float:
    """Yem stok kaleminin tahmini kalan gününü günceller."""
    if (feed.daily_consumption_kg or 0) <= 0:
        feed.estimated_days_left = 999.0
    else:
        feed.estimated_days_left = round(
            max(0.0, feed.current_stock_kg) / feed.daily_consumption_kg, 1
        )
    return feed.estimated_days_left


def get_milk_price_per_liter(farm_id: int | None = None) -> float:
    """Kayıtlı süt litre fiyatını döndürür."""
    fid = resolve_farm_id(farm_id)
    setting = AppSetting.query.filter_by(farm_id=fid, key="milk_price_per_liter").first()
    if setting:
        try:
            return float(setting.value)
        except ValueError:
            pass
    return float(_cfg("DEFAULT_MILK_PRICE_PER_LITER", 17.50))


def calculate_feed_profitability_summary(farm_id: int | None = None) -> dict:
    """Günlük toplam yem maliyeti ile günlük süt gelirini karşılaştırır."""
    fid = resolve_farm_id(farm_id)
    feeds = FeedInventory.query.filter_by(farm_id=fid).order_by(FeedInventory.estimated_days_left.asc()).all()
    threshold = float(_cfg("FEED_LOW_STOCK_DAYS_THRESHOLD", 5.0))

    daily_feed_cost = sum(
        (f.daily_consumption_kg or 0.0) * (f.unit_price_per_kg or 0.0) for f in feeds
    )
    low_stock_feeds = [
        f.to_dict()
        for f in feeds
        if (f.daily_consumption_kg or 0) > 0 and (f.estimated_days_left or 0) <= threshold
    ]

    latest_tank = (
        MilkRecord.query.filter_by(farm_id=fid, record_scope="Sürü Tank Toplamı")
        .order_by(MilkRecord.record_date.desc(), MilkRecord.id.desc())
        .first()
    )
    milk_price = get_milk_price_per_liter(farm_id=fid)
    latest_liters = latest_tank.total_liters if latest_tank else 0.0
    daily_milk_revenue = latest_liters * milk_price
    gross_margin = daily_milk_revenue - daily_feed_cost
    margin_pct = (
        (gross_margin / daily_milk_revenue) * 100.0 if daily_milk_revenue > 0 else 0.0
    )

    return {
        "milk_price_per_liter": round(milk_price, 2),
        "latest_tank_liters": round(latest_liters, 2),
        "latest_tank_date": (
            latest_tank.record_date.isoformat() if latest_tank else None
        ),
        "daily_milk_revenue_tl": round(daily_milk_revenue, 2),
        "daily_feed_cost_tl": round(daily_feed_cost, 2),
        "daily_gross_margin_tl": round(gross_margin, 2),
        "gross_margin_pct": round(margin_pct, 1),
        "low_stock_feeds": low_stock_feeds,
    }


def count_pregnant_animals(farm_id: int | None = None) -> int:
    """Statüsü 'Gebe' olan veya aktif gebeliği doğrulanmış hayvan sayısını döndürür."""
    fid = resolve_farm_id(farm_id)
    animals = Animal.query.filter_by(farm_id=fid).all()
    pregnant_count = 0
    for animal in animals:
        if animal.status == "Gebe":
            pregnant_count += 1
            continue
        if animal.status in ("Sağmal", "Kuru"):
            # Son doğum sonrası Gebe sonucu varsa gebe sayılır
            last_calving = next(
                (e for e in animal.reproduction_events if e.event_type == "Doğum"),
                None,
            )
            cutoff = last_calving.event_date if last_calving else date(1900, 1, 1)
            confirmed_preg = any(
                e.event_type == "Gebelik Muayenesi"
                and e.result == "Gebe"
                and e.event_date >= cutoff
                for e in animal.reproduction_events
            )
            if confirmed_preg:
                pregnant_count += 1
    return pregnant_count
