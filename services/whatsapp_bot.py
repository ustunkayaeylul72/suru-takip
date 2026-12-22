"""WhatsApp Grup & Mesaj Botu: Türkçe Doğal Dil Ayrıştırıcısı ve Karşılıklı İletişim Motoru.

Kullanıcının WhatsApp grubuna (örn. 'Süt Takibi') yazdığı serbest metin mesajlarını
ayrıştırır; süt, doğum/buzağı, üreme/tohumlama, yem stok, sağlık/arınma ve
günlük/haftalık/aylık rapor işlemlerini doğrudan veritabanına işler. Eksik bilgi varsa
(örn. yeni doğan buzağının küpe/isim/cinsiyeti veya anne adı) oturumu açık tutar ve
WhatsApp üzerinden karşılıklı soru sorarak tamamlar.
"""

from __future__ import annotations

import json
import os
import re
from collections import Counter
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

from services.reminders import local_now
from models import (
    Animal,
    AppSetting,
    AutomatedTask,
    FeedInventory,
    HealthRecord,
    MilkRecord,
    ReproductionEvent,
    WhatsAppMessageLog,
    WhatsAppSession,
    db,
)
from services.farm_service import resolve_farm_id
from services.rules_engine import (
    calculate_feed_profitability_summary,
    check_inbreeding_risk,
    compute_withdrawal_end_date,
    is_pregnant,
    create_calf_and_task_chain,
    evaluate_milk_anomaly,
    get_all_active_withdrawals,
    handle_reproduction_event_side_effects,
    recalculate_animal_score,
    update_feed_days_left,
)

_TR_MAP = str.maketrans("çğıöşüÇĞİÖŞÜ", "cgiosuCGIOSU")


def _norm(text: str) -> str:
    return (text or "").translate(_TR_MAP).lower().strip()


def _find_animal_in_text(text: str, farm_id: int | None = None) -> Animal | None:
    """Metin içindeki küpe numarasını (tam veya son 4 hane) ya da hayvan adını bulur."""
    fid = resolve_farm_id(farm_id)
    raw = text or ""
    upper = raw.upper()
    farm_animals = Animal.query.filter_by(farm_id=fid).all()

    # 1. Tam küpe kalıbı (TR-35-001421 vb.)
    m = re.search(r"\bTR[- ]?\d{2}[- ]?\d{4,8}\b", upper)
    if m:
        digits = re.sub(r"[^0-9]", "", m.group(0))
        for a in farm_animals:
            if re.sub(r"[^0-9]", "", a.ear_tag).endswith(digits):
                return a

    # 2. Son 4 hane (örn. 1421)
    for num in re.findall(r"\b(\d{4,6})\b", raw):
        for a in farm_animals:
            if a.ear_tag.endswith(num):
                return a

    # 3. Hayvan adı eşleşmesi (Sarıkız / sarikiz vb.)
    norm_text = _norm(raw)
    animals = sorted(
        farm_animals,
        key=lambda x: len(x.name or ""),
        reverse=True,
    )
    for a in animals:
        if a.name and len(a.name.strip()) >= 2:
            if re.search(rf"\b{re.escape(_norm(a.name))}\b", norm_text):
                return a
    return None


def _extract_ear_tag(text: str) -> str | None:
    """Mesajda açıkça yazılmış yeni bir küpe kodu varsa döndürür."""
    m = re.search(r"\bTR[- ]?\d{2}[- ]?\d{4,8}\b", (text or "").upper())
    if m:
        return m.group(0).replace(" ", "-")
    m2 = re.search(r"(?:kupe|küpe)\s*[:#]?\s*([A-Z0-9-]{4,20})", text or "", re.I)
    if m2:
        return m2.group(1).strip().upper()
    return None


def _extract_bull_code(text: str) -> str | None:
    m = re.search(r"\b(BOGA[-_A-Z0-9]{2,24})\b", (text or "").upper())
    if m:
        return m.group(1)
    m2 = re.search(
        r"(?:boga|boğa|tohum)\s*(?:kodu|no)?\s*[:#]?\s*([A-Z0-9_-]{3,24})",
        text or "",
        re.I,
    )
    if m2:
        return m2.group(1).strip().upper()
    return None


def _generate_temp_calf_tag(mother: Animal, calf_name: str = "") -> str:
    """Yeni doğan buzağının küpesi henüz yoksa çiftlik içinde benzersiz geçici kod üretir."""
    mother_suffix = re.sub(r"[^0-9A-Z]", "", mother.ear_tag.upper())[-4:] or "000"
    clean_name = re.sub(r"[^A-Z0-9]", "", _norm(calf_name).upper())[:6]
    idx = 1
    while True:
        prefix = f"YAVRU-{mother_suffix}"
        candidate = f"{prefix}-{clean_name or idx}" if idx == 1 and clean_name else f"{prefix}-{idx}"
        if not Animal.query.filter_by(farm_id=mother.farm_id, ear_tag=candidate).first():
            return candidate
        idx += 1


_CALF_NAME_STOPWORDS = {
    "disi", "erkek", "buzagi", "yavru", "adi", "isim", "ismi", "olsun",
    "koy", "koyalim", "kupe", "yok", "henuz", "anne", "annesi", "dogum",
    "dogurdu", "yapti", "oldu", "geldi", "dun", "bugun", "yeni", "dogan",
    "icin", "ile", "ve", "bir", "tane", "duve", "tosun", "var", "ama",
    "takilmadi", "takilmali", "gecici", "verildi",
}


def _extract_calf_name_from_reply(text: str, mother: Animal) -> str:
    """Kullanıcının 'Dişi, Pamuk' gibi cevabından Türkçe ek/kelime hatası olmadan isim çıkarır."""
    cleaned = re.sub(r"\bTR[- ]?\d{2}[- ]?\d{4,8}\b", " ", text or "", flags=re.I)
    cleaned = re.sub(r"[,.;:!?\-/()]+", " ", cleaned)
    mother_name_norm = _norm(mother.name or "")
    mother_tag_norm = _norm(mother.ear_tag)

    kept: list[str] = []
    for tok in cleaned.split():
        n_tok = _norm(tok)
        if len(n_tok) < 2 or n_tok.isdigit():
            continue
        if n_tok in _CALF_NAME_STOPWORDS:
            continue
        if mother_name_norm and n_tok == mother_name_norm:
            continue
        if mother_tag_norm and n_tok in mother_tag_norm:
            continue
        kept.append(tok.strip())
    if kept:
        return " ".join(kept[:2]).title()
    return ""


def get_whatsapp_settings(farm_id: int | None = None) -> dict:
    """Çiftliğe ait bot grup ve otomatik rapor ayarlarını döndürür."""
    fid = resolve_farm_id(farm_id)
    defaults = {
        "wa_group_name": "Süt Takibi",
        "wa_report_frequency": "Haftalık",
        "wa_phone_number": os.environ.get("WA_DEFAULT_PHONE", ""),
        "wa_verify_token": os.environ.get("WA_VERIFY_TOKEN", "suru-takip-wp-token"),
        "wa_auto_report_enabled": "true",
        "tg_chat_id": "",
    }
    rows = AppSetting.query.filter(
        AppSetting.farm_id == fid,
        AppSetting.key.in_(list(defaults.keys())),
    ).all()
    for row in rows:
        defaults[row.key] = row.value
    if not defaults["tg_chat_id"] and fid == 1:
        defaults["tg_chat_id"] = os.environ.get("TELEGRAM_CHAT_ID", "")
    return {
        "group_name": defaults["wa_group_name"],
        "report_frequency": defaults["wa_report_frequency"],
        "phone_number": defaults["wa_phone_number"],
        "verify_token": defaults["wa_verify_token"],
        "auto_report_enabled": defaults["wa_auto_report_enabled"] == "true",
        "telegram_chat_id": defaults["tg_chat_id"],
    }


def save_whatsapp_settings(payload: dict, farm_id: int | None = None) -> dict:
    """Çiftliğe ait bot grup ve otomatik rapor ayarlarını kaydeder."""
    fid = resolve_farm_id(farm_id)
    mapping = {
        "group_name": "wa_group_name",
        "report_frequency": "wa_report_frequency",
        "phone_number": "wa_phone_number",
        "verify_token": "wa_verify_token",
        "telegram_chat_id": "tg_chat_id",
    }
    for req_key, db_key in mapping.items():
        if req_key in payload and payload[req_key] is not None:
            val = str(payload[req_key]).strip()
            row = AppSetting.query.filter_by(farm_id=fid, key=db_key).first()
            if not row:
                db.session.add(AppSetting(farm_id=fid, key=db_key, value=val))
            else:
                row.value = val
    if "auto_report_enabled" in payload:
        val = "true" if payload["auto_report_enabled"] else "false"
        row = AppSetting.query.filter_by(farm_id=fid, key="wa_auto_report_enabled").first()
        if not row:
            db.session.add(AppSetting(farm_id=fid, key="wa_auto_report_enabled", value=val))
        else:
            row.value = val
    db.session.commit()
    return get_whatsapp_settings(farm_id=fid)


def remember_telegram_chat_id(chat_id: str, farm_id: int | None = None) -> None:
    """Kullanıcı henüz manuel Chat ID girmediyse çiftliğin aktif sohbet ID'sini kaydeder."""
    fid = resolve_farm_id(farm_id)
    clean = str(chat_id or "").strip()
    if not clean:
        return
    row = AppSetting.query.filter_by(farm_id=fid, key="tg_chat_id").first()
    if not row:
        db.session.add(AppSetting(farm_id=fid, key="tg_chat_id", value=clean))
        db.session.commit()
    elif not (row.value or "").strip():
        row.value = clean
        db.session.commit()


REPORT_NAMES = {"daily": "Günlük", "weekly": "Haftalık", "monthly": "Aylık"}


def _quantity(value):
    return f"{value:.2f}".rstrip("0").rstrip(".").replace(".", ",")


def build_whatsapp_report(period: str = "weekly", farm_id: int | None = None) -> str:
    """Bugün dahil son 1, 7 veya 30 günün sütü ve bugünün işleri."""
    fid = resolve_farm_id(farm_id)
    today = local_now().date()
    days, title = {
        "daily": (1, "BUGÜNÜN SÜRÜ RAPORU"),
        "weekly": (7, "HAFTALIK SÜRÜ RAPORU"),
        "monthly": (30, "AYLIK SÜRÜ RAPORU"),
    }.get(period, (7, "HAFTALIK SÜRÜ RAPORU"))
    start = today - timedelta(days=days - 1)
    animals = Animal.query.filter_by(farm_id=fid).order_by(Animal.ear_tag).all()
    counts = Counter(animal.group_on(today) for animal in animals)
    pregnant = [a.name or a.ear_tag for a in animals if is_pregnant(a)]
    dates = today.strftime("%d.%m.%Y")
    if days > 1:
        dates = f"{start:%d.%m.%Y} – {dates} (son {days} gün)"
    lines = [
        f"📊 *{title}*", dates, "",
        f"🐄 *Süründe toplam {len(animals)} hayvan var.*",
    ]
    labels = {
        "Sağmal": "sağmal inek", "Kuru": "kuru inek",
        "Dana": "dana", "Düve": "düve",
        "Buzağı": "buzağı", "Tosun": "tosun",
    }
    for status in [*labels, *sorted(counts.keys() - labels.keys())]:
        if counts[status]:
            lines.append(f"• {counts[status]} {labels.get(status, status.lower())}")
    fattening = [a.name or a.ear_tag for a in animals if a.status == "Besi"]
    if fattening:
        lines.append(f"🌾 Bu hayvanlardan {len(fattening)} tanesi beside: " + ", ".join(fattening[:10]))
    if pregnant:
        names = ", ".join(pregnant[:10])
        if len(pregnant) > 10:
            names += f" ve {len(pregnant) - 10} hayvan daha"
        lines.append(f"🤰 *Bu hayvanlardan {len(pregnant)} tanesi gebe:* {names}.")
    else:
        lines.append("Gebe görünen hayvan yok.")
    lines.append("")
    # Aynı günün tank toplamı tekrar girildiyse son kaydı kullan.
    records = MilkRecord.query.filter(
        MilkRecord.farm_id == fid,
        MilkRecord.record_scope == "Sürü Tank Toplamı",
        MilkRecord.record_date.between(start, today),
    ).order_by(MilkRecord.id.asc())
    by_day = {r.record_date: r for r in records}
    current = by_day.get(today)
    if days > 1:
        if by_day:
            total = sum(r.total_liters for r in by_day.values())
            lines.extend([
                f"🥛 Son {days} günde {len(by_day)} günlük süt kaydı var.",
                f"Toplam {_quantity(total)} litre süt kaydedildi.",
                f"Kayıtlı günlerde ortalama {_quantity(total / len(by_day))} litre.",
            ])
            if all(r.active_milking_count for r in by_day.values()):
                count = sum(r.active_milking_count for r in by_day.values())
                lines.append(f"Bu günlerde inek başına günlük ortalama {_quantity(total / count)} litre.")
        else:
            lines.append(f"🥛 Son {days} günde süt kaydı yok.")

    prof = calculate_feed_profitability_summary(farm_id=fid)
    cost = Decimal(str(prof["daily_feed_cost_tl"]))
    if current is None:
        lines.append("🥛 Bugün süt kaydı yok. Süt geliri hesaplanamadı.")
    else:
        lines.append(f"🥛 Bugün toplam *{_quantity(current.total_liters)} litre* süt kaydedildi.")
        morning, evening = current.morning_liters, current.evening_liters
        if morning > 0 and evening > 0 and round(morning + evening, 2) == round(current.total_liters, 2):
            lines.append(f"Sabah {_quantity(morning)} litre, akşam {_quantity(evening)} litre.")
        if current.active_milking_count:
            lines.append(f"Sağmal inek başına {_quantity(current.total_liters / current.active_milking_count)} litre.")
    lines.append(f"🌾 Bugünkü tahmini yem gideri: {_quantity(cost)} TL.")
    if current is not None:
        price = Decimal(str(prof["milk_price_per_liter"]))
        if price > 0:
            revenue = (Decimal(str(current.total_liters)) * price).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            lines.append(f"💰 Bugünkü tahmini süt geliri: {_quantity(revenue)} TL.")
            diff = revenue - cost
            if diff > 0:
                lines.append(f"Yem giderini çıkarınca {_quantity(diff)} TL kalıyor.")
            elif diff < 0:
                lines.append(f"Yem gideri süt gelirinden {_quantity(-diff)} TL fazla.")
            else:
                lines.append("Süt geliri yem giderini tam karşılıyor.")
            lines.append("Diğer masraflar bu hesaba dahil değil.")
        else:
            lines.append("Litre fiyatı eksik. Süt geliri hesaplanamadı.")

    for w in get_all_active_withdrawals(ref_date=today, farm_id=fid):
        lines.append(f"🚫 {w['ear_tag']}: Sütü tanka katmayın. Bekleme süresi: {w['remaining_days']} gün.")
    for feed in prof["low_stock_feeds"]:
        left = feed["estimated_days_left"]
        if feed.get("bag_kg"):
            bags = feed["current_stock_kg"] / feed["bag_kg"]
            lines.append(f"{feed['feed_name']} yaklaşık {_quantity(bags)} çuval kaldı ({_quantity(feed['current_stock_kg'])} kg).")
        if left == 0:
            lines.append(f"🌾 {feed['feed_name']}: Stok sıfıra yakın. Kontrol edin.")
        elif left is not None:
            lines.append(f"🌾 {feed['feed_name']}: Bu hızla yaklaşık {_quantity(left)} gün yeter.")

    tasks = AutomatedTask.query.join(Animal).filter(
        Animal.farm_id == fid, AutomatedTask.is_completed.is_(False),
    ).order_by(AutomatedTask.due_date, AutomatedTask.id)
    due = AutomatedTask.due_date
    for label, condition in (
        ("Geciken işler", due < today),
        ("Bugün yapılacaklar", due == today),
        ("Önümüzdeki 3 gün", due.between(today + timedelta(days=1), today + timedelta(days=3))),
    ):
        group = tasks.filter(condition)
        selected = group.limit(5).all()
        if selected:
            lines.extend(["", f"⏰ *{label}*"])
            for task in selected:
                lines.append(f"• {task.due_date:%d.%m.%Y} · {task.animal.ear_tag}: {task.task_type}")
            if len(selected) == 5:
                extra = group.count() - 5
                if extra:
                    lines.append(f"{extra} iş daha var. Uygulamadan bakabilirsiniz.")
    return "\n".join(lines)


def _save_log(farm_id: int, sender_key: str, group_name: str, direction: str, text: str, intent: str = "", summary: str = "") -> None:
    db.session.add(
        WhatsAppMessageLog(
            farm_id=farm_id,
            sender_key=sender_key,
            group_name=group_name,
            direction=direction,
            message_text=text,
            parsed_intent=intent,
            action_summary=summary,
        )
    )


def _clear_session(session: WhatsAppSession) -> None:
    session.pending_intent = None
    session.missing_field = None
    session.pending_payload_json = None


def _get_or_create_session(farm_id: int, sender_key: str, group_name: str) -> WhatsAppSession:
    session = WhatsAppSession.query.filter_by(farm_id=farm_id, sender_key=sender_key).first()
    if not session:
        session = WhatsAppSession(farm_id=farm_id, sender_key=sender_key, group_name=group_name)
        db.session.add(session)
        db.session.flush()
    else:
        session.group_name = group_name
    return session


def process_whatsapp_message(
    message_text: str,
    sender_key: str = "group_default",
    group_name: str = "Süt Takibi",
    farm_id: int | None = None,
) -> dict:
    """Gelen mesajı ayrıştırır, ilgili çiftliğin veritabanını günceller ve yanıt üretir."""
    fid = resolve_farm_id(farm_id)
    raw = (message_text or "").strip()
    if not raw:
        return {"reply": "Boş mesaj alındı. Örn: 'Sabah 65 akşam 60 litre süt' yazabilirsiniz.", "intent": "empty", "data_changed": False}

    norm = _norm(raw)
    # Telegram /komut@BotAdi formatını temizle (örn. /rapor@SuruBot -> rapor)
    if norm.startswith("/"):
        norm = re.sub(r"^/([a-z0-9_]+)(?:@[a-z0-9_]+)?", r"\1", norm).strip()
    session = _get_or_create_session(fid, sender_key, group_name)
    _save_log(fid, sender_key, group_name, "incoming", raw)

    # İptal komutu
    if norm in ("iptal", "vazgec", "sifirla", "kapat"):
        _clear_session(session)
        reply = "Bekleyen işlem iptal edildi. Yeni bir kayıt veya rapor isteği yazabilirsiniz."
        _save_log(fid, sender_key, group_name, "outgoing", reply, "cancelled")
        db.session.commit()
        return {"reply": reply, "intent": "cancelled", "data_changed": False}

    # 1. Bekleyen çok turlu oturum varsa öncelikle onu tamamla
    if session.pending_intent:
        res = _continue_pending_session(session, raw, norm)
        _save_log(fid, sender_key, group_name, "outgoing", res["reply"], res["intent"], res.get("action_summary", ""))
        db.session.commit()
        return res

    # 2. Yeni mesaj niyetini algıla
    res = _dispatch_new_message(session, raw, norm)
    _save_log(fid, sender_key, group_name, "outgoing", res["reply"], res["intent"], res.get("action_summary", ""))
    db.session.commit()
    return res


def _continue_pending_session(session: WhatsAppSession, raw: str, norm: str) -> dict:
    payload = json.loads(session.pending_payload_json or "{}")
    intent = session.pending_intent

    if intent == "milk_amount":
        return _handle_milk_message(session, raw, norm, payload)

    if intent == "calving_mother":
        mother = _find_animal_in_text(raw, farm_id=session.farm_id)
        if not mother:
            return {
                "reply": "Bu isimde veya küpede bir anne hayvan bulamadım. Lütfen annenin adını (örn. Sarıkız) ya da küpesinin son 4 hanesini (örn. 1421) yazın.",
                "intent": "calving_mother",
                "awaiting_reply": True,
                "data_changed": False,
            }
        payload["mother_id"] = mother.id
        return _finalize_or_ask_calf(session, mother, raw, norm, payload)

    if intent == "calving_calf":
        mother = db.session.get(Animal, payload.get("mother_id"))
        if not mother or mother.farm_id != session.farm_id:
            _clear_session(session)
            return {"reply": "Anne kaydı bulunamadı, lütfen baştan yazın.", "intent": "error", "data_changed": False}
        return _finalize_or_ask_calf(session, mother, raw, norm, payload)

    if intent == "insemination_bull":
        animal = db.session.get(Animal, payload.get("animal_id"))
        if not animal or animal.farm_id != session.farm_id:
            _clear_session(session)
            return {"reply": "Hayvan bulunamadı.", "intent": "error", "data_changed": False}
        bull = _extract_bull_code(raw) or re.sub(r"[^A-Z0-9_-]", "", raw.strip().upper())[:20]
        if not bull:
            return {
                "reply": f"{animal.ear_tag} için kullanılan boğa/tohum kodunu yazın (Örn: BOGA-HOL-950).",
                "intent": "insemination_bull",
                "awaiting_reply": True,
                "data_changed": False,
            }
        return _save_insemination(session, animal, bull, payload.get("event_date"), confirm_inbreeding=False)

    if intent == "insemination_confirm":
        animal = db.session.get(Animal, payload.get("animal_id"))
        if not animal or animal.farm_id != session.farm_id:
            _clear_session(session)
            return {"reply": "Hayvan bulunamadı.", "intent": "error", "data_changed": False}
        if norm in ("onay", "evet", "kaydet", "tamam"):
            return _save_insemination(session, animal, payload["bull_code"], payload.get("event_date"), confirm_inbreeding=True)
        # Farklı boğa kodu gönderilmişse onunla dene
        new_bull = _extract_bull_code(raw) or re.sub(r"[^A-Z0-9_-]", "", raw.strip().upper())[:20]
        return _save_insemination(session, animal, new_bull, payload.get("event_date"), confirm_inbreeding=False)

    if intent == "feed_select":
        return _handle_feed_message(session, raw, norm, payload)

    if intent == "add_animal_details":
        return _handle_add_animal_message(session, raw, norm, payload)

    _clear_session(session)
    return {"reply": "Oturum sıfırlandı. Mesajınızı yeniden yazabilirsiniz.", "intent": "reset", "data_changed": False}


def _dispatch_new_message(session: WhatsAppSession, raw: str, norm: str) -> dict:
    # Rapor isteği
    explicit_report = re.search(r"\b(rapor|ozet)", norm)
    general_summary = re.search(r"\b(durum ne|haftalik|aylik)\b", norm)
    record_topic = re.search(r"\b(dogum|dogurdu|tohum|sut|yonca|silaj|yem)", norm)
    if explicit_report or (general_summary and not record_topic):
        period = "weekly"
        if "aylik" in norm:
            period = "monthly"
        elif "haftalik" not in norm and re.search(r"\b(bugun\w*|gunluk|bu gun\w*)\b", norm):
            period = "daily"
        report = build_whatsapp_report(period, farm_id=session.farm_id)
        return {
            "reply": report,
            "intent": f"report_{period}",
            "action_summary": f"{REPORT_NAMES[period]} rapor oluşturuldu",
            "data_changed": False,
        }

    if "cuval" in norm:
        return _handle_feed_message(session, raw, norm)

    # Yeni hayvan kartı ekleme (sıfırdan başlayan çiftlikler için)
    if any(
        k in norm
        for k in (
            "inek ekle",
            "hayvan ekle",
            "yeni inek",
            "yeni hayvan",
            "dana ekle", "yeni dana",
            "duve ekle",
            "yeni duve",
            "besi ekle",
            "buzagi ekle",
        )
    ):
        return _handle_add_animal_message(session, raw, norm)

    # Doğum & Buzağı
    if any(k in norm for k in ("dogum", "dogurdu", "buzagi oldu", "yavru dog")):
        return _handle_calving_message(session, raw, norm)

    # Üreme (Tohumlama / Gebelik / Kuruya Çıkarma / Kızgınlık)
    if any(k in norm for k in ("tohum", "gebe", "bos cikti", "kizginlik", "kuruya")):
        return _handle_reproduction_message(session, raw, norm)

    # Sağlık / İlaç / Aşı / Arınma
    if any(k in norm for k in ("asi", "tedavi", "ilac", "mastitis", "mastit", "arinma", "antibiyotik", "muayene")):
        return _handle_health_message(session, raw, norm)

    # Yem Stok
    if any(k in norm for k in ("yem", "yonca", "silaj", "arpa", "saman", "stok")):
        return _handle_feed_message(session, raw, norm)

    # Süt Kaydı
    if any(k in norm for k in ("sut", "tank", "litre", "sabah", "aksam")):
        return _handle_milk_message(session, raw, norm)

    examples = (
        "🥛 Sabah 68 akşam 62 litre süt\n\n"
        "🌾 Süt yemi 3 çuval geldi, çuvalı 50 kg\n\n"
        "📊 Haftalık rapor"
    )
    if norm in ("ornek", "ornekler", "yardim", "komutlar"):
        examples += (
            "\n\n🐄 Yeni inek Boncuk TR-35-009876 Holstein"
            "\n\n🐮 Sarıkız doğum yaptı"
            "\n\n📅 Fındık tohumlandı BOGA-HOL-950"
            "\n\n🩺 Karagöz mastitis tedavisi 5 gün arınma"
            "\n\n📋 Günlük rapor veya aylık rapor"
        )
    else:
        examples += "\n\nDiğer örnekler için *Örnekler* yaz."
    return {
        "reply": (
            "👋 *Sürü Takip Asistanı*\n\n"
            "*Örnek mesajlar*\n"
            "İsimler ve miktarlar örnektir. Kendi bilgilerini yazarak gönderebilirsin.\n\n"
            + examples
        ),
        "intent": "help",
        "data_changed": False,
    }


def _handle_add_animal_message(
    session: WhatsAppSession, raw: str, norm: str, payload: dict | None = None
) -> dict:
    """Doğrudan mesajla yeni hayvan (inek/düve/besi/buzağı) kartı açar."""
    dob = None
    match = re.search(r"\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b", raw)
    if match:
        try:
            dob = date(*map(int, reversed(match.groups())))
            if dob > date.today():
                raise ValueError
        except ValueError:
            return {"reply": "Doğum tarihini kontrol et. Örnek: 15.03.2025",
                    "intent": "invalid_birth_date", "data_changed": False}
        raw = raw[:match.start()] + " " + raw[match.end():]
    ear_tag = _extract_ear_tag(raw)
    if not ear_tag:
        m_digits = re.search(r"\b(\d{4,8})\b", raw)
        if m_digits:
            ear_tag = f"TR-{m_digits.group(1)}"

    breed = "Holstein"
    for b_kw, b_val in (
        ("simental", "Simental"),
        ("simmental", "Simental"),
        ("montofon", "Montofon"),
        ("jersey", "Jersey"),
        ("yerli", "Yerli Kara"),
        ("holstein", "Holstein"),
    ):
        if b_kw in norm:
            breed = b_val
            break

    status = "Otomatik" if dob else "Sağmal"
    for s_kw, s_val in (
        ("gebe", "Gebe"),
        ("duve", "Düve"),
        ("dana", "Dana"),
        ("kuru", "Kuru"),
        ("buzagi", "Buzağı"),
        ("besi", "Besi"),
        ("sagmal", "Sağmal"),
    ):
        if s_kw in norm:
            status = s_val
            break

    gender = "Erkek" if ("erkek" in norm or "tosun" in norm or "boga" in norm) else "Dişi"

    skip_words = {
        "dana", "dogum", "tarihi", "dogumlu", "yeni", "inek", "hayvan", "ekle", "duve", "buzagi", "besi", "sagmal", "gebe", "kuru",
        "holstein", "simental", "simmental", "montofon", "jersey", "yerli", "kara",
        "disi", "erkek", "tosun", "boga", "kupe", "adi", "isim", "ismi", "irk", "irki",
    }
    cleaned = re.sub(r"\bTR[- ]?\d{2}[- ]?\d{4,8}\b", " ", raw, flags=re.I)
    cleaned = re.sub(r"[,.;:!?\-/()]+", " ", cleaned)
    name_tokens = [
        tok.strip()
        for tok in cleaned.split()
        if len(_norm(tok)) >= 2 and not _norm(tok).isdigit() and _norm(tok) not in skip_words
    ]
    animal_name = " ".join(name_tokens[:2]).title() if name_tokens else ""

    if not ear_tag and not animal_name:
        session.pending_intent = "add_animal_details"
        session.missing_field = "ear_tag_and_name"
        session.pending_payload_json = json.dumps({})
        return {
            "reply": (
                "🐄 Yeni hayvanın küpe numarasını ve adını yazın.\n"
                "_(Örn: `TR-35-001421 Sarıkız Holstein Sağmal` veya `Pamuk 1425 Simental`)_"
            ),
            "intent": "add_animal_details",
            "awaiting_reply": True,
            "data_changed": False,
        }

    _clear_session(session)
    if not ear_tag:
        clean_code = re.sub(r"[^A-Z0-9]", "", _norm(animal_name).upper())[:6] or "HAYVAN"
        idx = 1
        while True:
            cand = f"KOD-{clean_code}-{idx}"
            if not Animal.query.filter_by(farm_id=session.farm_id, ear_tag=cand).first():
                ear_tag = cand
                break
            idx += 1

    if Animal.query.filter_by(farm_id=session.farm_id, ear_tag=ear_tag).first():
        return {
            "reply": f"⚠️ `{ear_tag}` küpe numarası bu çiftlikte zaten kayıtlı.",
            "intent": "add_animal_duplicate",
            "data_changed": False,
        }

    age_days = {"Buzağı": 45, "Dana": 270, "Düve": 500}.get(status, 1200)
    animal = Animal(
        farm_id=session.farm_id,
        ear_tag=ear_tag,
        name=animal_name or None,
        breed=breed,
        gender=gender,
        birth_date=dob or date.today() - timedelta(days=age_days),
        status=status,
        qr_code_data=f"SURUTAKIP:ANIMAL:{ear_tag}",
        score_status="Yeşil",
    )
    db.session.add(animal)
    db.session.flush()
    return {
        "reply": (
            f"✅ *Yeni Hayvan Eklendi!*\n"
            f"• Küpe: `{animal.ear_tag}` · Ad: *{animal.name or '-'}*\n"
            f"• Irk/Statü: {animal.breed} · {animal.group_on(date.today())} ({animal.gender})"
            f"\n• Doğum tarihi: {animal.birth_date:%d.%m.%Y}"
            + ("" if dob else " (tahmini, karttan düzeltebilirsin)")
        ),
        "intent": "animal_added",
        "action_summary": f"Yeni hayvan: {animal.ear_tag} ({animal.name or '-'})",
        "data_changed": True,
    }


def _handle_milk_message(session: WhatsAppSession, raw: str, norm: str, payload: dict | None = None) -> dict:
    today = local_now().date()
    fid = session.farm_id
    animal = _find_animal_in_text(raw, farm_id=fid)

    morning_m = re.search(r"sabah\s*[:=]?\s*(\d+(?:[.,]\d+)?)", norm)
    evening_m = re.search(r"aksam\s*[:=]?\s*(\d+(?:[.,]\d+)?)", norm)

    morning = float(morning_m.group(1).replace(",", ".")) if morning_m else 0.0
    evening = float(evening_m.group(1).replace(",", ".")) if evening_m else 0.0
    total = 0.0

    if morning_m or evening_m:
        total = round(morning + evening, 2)
    else:
        # Hayvan küpe numarasını sayı olarak yakalamamak için hayvan adını/küpesini çıkarıp tek litreyi bul
        cleaned = raw
        if animal:
            cleaned = re.sub(re.escape(animal.ear_tag), " ", cleaned, flags=re.I)
            last4 = animal.ear_tag[-4:]
            cleaned = re.sub(rf"\b{re.escape(last4)}\b", " ", cleaned)
        nums = [float(n.replace(",", ".")) for n in re.findall(r"\b(\d+(?:[.,]\d+)?)\b", cleaned)]
        if nums:
            total = round(nums[0], 2)

    if total <= 0:
        session.pending_intent = "milk_amount"
        session.missing_field = "liters"
        session.pending_payload_json = json.dumps({"animal_id": animal.id if animal else None})
        return {
            "reply": "Bugünkü süt miktarını litre olarak yazar mısınız? (Örn: `Sabah 66 akşam 60` veya `126 litre`)",
            "intent": "milk_amount",
            "awaiting_reply": True,
            "data_changed": False,
        }

    _clear_session(session)
    target_animal_id = animal.id if animal else (payload or {}).get("animal_id")
    if target_animal_id:
        target_animal = db.session.get(Animal, target_animal_id)
        rec = MilkRecord(
            farm_id=fid,
            record_date=today,
            record_scope="Bireysel",
            animal_id=target_animal.id,
            morning_liters=morning,
            evening_liters=evening,
            total_liters=total,
            active_milking_count=1,
            avg_per_animal=total,
        )
        db.session.add(rec)
        db.session.flush()
        recalculate_animal_score(target_animal)
        return {
            "reply": f"✅ *{target_animal.ear_tag} ({target_animal.name or '-'})* için {total:.1f} L bireysel süt kaydı tabloya eklendi.",
            "intent": "milk_individual",
            "action_summary": f"{target_animal.ear_tag}: {total:.1f} L bireysel süt",
            "data_changed": True,
        }

    active_count = Animal.query.filter_by(farm_id=fid, status="Sağmal").count()
    existing = MilkRecord.query.filter_by(
        farm_id=fid, record_date=today, record_scope="Sürü Tank Toplamı"
    ).first()
    if existing:
        # Sabah ve akşam gün içinde ayrı mesajlarda gönderildiyse önceki sağımı koru
        if morning_m and not evening_m:
            evening = existing.evening_liters or 0.0
            total = round(morning + evening, 2)
        elif evening_m and not morning_m:
            morning = existing.morning_liters or 0.0
            total = round(morning + evening, 2)
        avg_cow = round(total / active_count, 2) if active_count > 0 else 0.0
        existing.morning_liters = morning
        existing.evening_liters = evening
        existing.total_liters = total
        existing.active_milking_count = active_count
        existing.avg_per_animal = avg_cow
    else:
        avg_cow = round(total / active_count, 2) if active_count > 0 else 0.0
        db.session.add(
            MilkRecord(
                farm_id=fid,
                record_date=today,
                record_scope="Sürü Tank Toplamı",
                animal_id=None,
                morning_liters=morning,
                evening_liters=evening,
                total_liters=total,
                active_milking_count=active_count,
                avg_per_animal=avg_cow,
            )
        )
    db.session.flush()
    anomaly = evaluate_milk_anomaly(ref_date=today, farm_id=fid)
    warn_line = f"\n⚠️ *DİKKAT:* {anomaly['message']}" if anomaly else ""
    return {
        "reply": (
            f"✅ *Günlük Tank Sütü Kaydedildi ({today.isoformat()}):*\n"
            f"• Toplam: *{total:.1f} L* (Sabah {morning:.1f} L / Akşam {evening:.1f} L)\n"
            f"• Aktif Sağmal: {active_count} inek → Hayvan başı *{avg_cow:.2f} L*{warn_line}"
        ),
        "intent": "milk_tank",
        "action_summary": f"Tank sütü: {total:.1f} L ({avg_cow:.2f} L/inek)",
        "data_changed": True,
    }


def _handle_calving_message(session: WhatsAppSession, raw: str, norm: str) -> dict:
    mother = _find_animal_in_text(raw, farm_id=session.farm_id)
    if not mother:
        session.pending_intent = "calving_mother"
        session.missing_field = "mother"
        session.pending_payload_json = json.dumps({"event_date": date.today().isoformat()})
        return {
            "reply": "🐄 Doğum kaydı için annenin adını veya küpe numarasını (son 4 hane olabilir) yazar mısınız?",
            "intent": "calving_mother",
            "awaiting_reply": True,
            "data_changed": False,
        }

    payload = {"mother_id": mother.id, "event_date": date.today().isoformat()}
    return _finalize_or_ask_calf(session, mother, raw, norm, payload)


def _finalize_or_ask_calf(
    session: WhatsAppSession, mother: Animal, raw: str, norm: str, payload: dict
) -> dict:
    gender = payload.get("gender")
    if "erkek" in norm or "tosun" in norm:
        gender = "Erkek"
    elif "disi" in norm or "duve" in norm:
        gender = "Dişi"

    ear_tag = payload.get("calf_ear_tag")
    if not ear_tag:
        extracted = _extract_ear_tag(raw)
        if extracted and extracted.upper() != mother.ear_tag.upper():
            ear_tag = extracted

    calf_name = payload.get("calf_name") or _extract_calf_name_from_reply(raw, mother)

    # Kullanıcı "küpe yok" dese bile isim verdiyse geçici küpe ile hemen kaydet!
    has_identity = bool(ear_tag or calf_name)
    if not has_identity or not gender:
        payload["gender"] = gender
        payload["calf_ear_tag"] = ear_tag
        payload["calf_name"] = calf_name
        session.pending_intent = "calving_calf"
        session.missing_field = "calf_identity"
        session.pending_payload_json = json.dumps(payload)

        if not has_identity and not gender:
            prompt = (
                f"🐄 *{mother.ear_tag} ({mother.name or '-'})* doğum yaptı!\n"
                "Yeni doğan buzağının henüz küpe numarası yoksa lütfen yavruya bir **isim** ve **cinsiyetini (Dişi/Erkek)** yazın.\n"
                "_(Örn: `Dişi, Pamuk` veya küpesi varsa `Erkek TR-35-001499`)_"
            )
        elif not has_identity:
            prompt = (
                f"🐄 *{mother.ear_tag}* için cinsiyet *{gender}* alındı.\n"
                "Buzağının küpe numarası yoksa lütfen yavruya bir **isim** koyun (Örn: `Pamuk` veya `Yıldız`)."
            )
        else:
            prompt = (
                f"🐄 *{mother.ear_tag}* buzağısı ({calf_name or ear_tag}) için cinsiyet nedir? (`Dişi` veya `Erkek`)"
            )
        return {
            "reply": prompt,
            "intent": "calving_calf",
            "awaiting_reply": True,
            "data_changed": False,
        }

    # Eksikler tamamlandı -> Anne Sağmal + Doğum Olayı + Buzağı Kartı + 4 Görev Zinciri
    _clear_session(session)
    b_date = date.fromisoformat(payload.get("event_date") or date.today().isoformat())
    final_tag = ear_tag or _generate_temp_calf_tag(mother, calf_name)
    if Animal.query.filter_by(farm_id=mother.farm_id, ear_tag=final_tag).first():
        final_tag = _generate_temp_calf_tag(mother, calf_name)

    calving_event = ReproductionEvent(
        animal_id=mother.id,
        event_type="Doğum",
        event_date=b_date,
        result="Gebe",
        notes=f"WhatsApp ({session.group_name}) üzerinden kaydedildi.",
    )
    db.session.add(calving_event)
    db.session.flush()
    handle_reproduction_event_side_effects(mother, calving_event)
    calf, calf_tasks = create_calf_and_task_chain(
        mother=mother,
        birth_date=b_date,
        calf_ear_tag=final_tag,
        calf_name=calf_name,
        calf_gender=gender,
        source_event=calving_event,
    )
    recalculate_animal_score(mother)

    note_temp = " (geçici kod)" if not ear_tag else ""
    return {
        "reply": (
            f"🎉 *Doğum ve Buzağı Kaydı Tamamlandı!*\n"
            f"• Anne: *{mother.ear_tag} ({mother.name or '-'})* → Statü: `Sağmal`\n"
            f"• Buzağı: *{calf.name or calf.ear_tag}* · No: `{calf.ear_tag}`{note_temp} · {calf.gender}\n"
            f"• Otomatik {len(calf_tasks)} görev eklendi (⏰ İlk 2 Saat Kolostrum, +15g Boynuz, +65g Sütten Kesme)."
        ),
        "intent": "calving_completed",
        "action_summary": f"{mother.ear_tag} doğum → {calf.ear_tag}",
        "data_changed": True,
    }


def _save_insemination(
    session: WhatsAppSession,
    animal: Animal,
    bull_code: str,
    event_date_str: str | None,
    confirm_inbreeding: bool = False,
) -> dict:
    ev_date = date.fromisoformat(event_date_str) if event_date_str else date.today()
    if not confirm_inbreeding:
        warn = check_inbreeding_risk(animal, bull_code)
        if warn["has_warning"]:
            session.pending_intent = "insemination_confirm"
            session.missing_field = "confirm_inbreeding"
            session.pending_payload_json = json.dumps(
                {"animal_id": animal.id, "bull_code": bull_code, "event_date": ev_date.isoformat()}
            )
            return {
                "reply": (
                    f"⚠️ *{warn['message']}*\n"
                    "Yine de kaydetmek için `ONAY` yazın veya farklı bir boğa kodu gönderin."
                ),
                "intent": "insemination_confirm",
                "awaiting_reply": True,
                "data_changed": False,
            }

    _clear_session(session)
    last_calving = (
        ReproductionEvent.query.filter_by(animal_id=animal.id, event_type="Doğum")
        .order_by(ReproductionEvent.event_date.desc())
        .first()
    )
    cutoff = last_calving.event_date if last_calving else date(1900, 1, 1)
    prev_cnt = ReproductionEvent.query.filter(
        ReproductionEvent.animal_id == animal.id,
        ReproductionEvent.event_type == "Tohumlama",
        ReproductionEvent.event_date >= cutoff,
    ).count()

    ev = ReproductionEvent(
        animal_id=animal.id,
        event_type="Tohumlama",
        event_date=ev_date,
        bull_code=bull_code,
        insemination_count=prev_cnt + 1,
        result="Beklemede",
        notes=f"WhatsApp ({session.group_name}) üzerinden kaydedildi.",
    )
    db.session.add(ev)
    db.session.flush()
    tasks = handle_reproduction_event_side_effects(animal, ev)
    recalculate_animal_score(animal)
    return {
        "reply": (
            f"✅ *Tohumlama Kaydedildi:* {animal.ear_tag} ({animal.name or '-'})\n"
            f"• Boğa: `{bull_code}` ({ev.insemination_count}. tohumlama)\n"
            f"• {len(tasks)} aşamalı biyolojik takvim oluşturuldu (+21g Kızgınlık, +50g Muayene, +223g Kuruya Çıkarma, +283g Doğum)."
        ),
        "intent": "reproduction_insemination",
        "action_summary": f"{animal.ear_tag} tohumlama ({bull_code})",
        "data_changed": True,
    }


def _handle_reproduction_message(session: WhatsAppSession, raw: str, norm: str) -> dict:
    animal = _find_animal_in_text(raw, farm_id=session.farm_id)
    if not animal:
        return {
            "reply": "Üreme kaydı için hayvanın adını veya küpe son 4 hanesini de yazın (Örn: `Fındık tohumlandı BOGA-HOL-950`).",
            "intent": "reproduction_missing_animal",
            "data_changed": False,
        }

    today = date.today()
    if "tohum" in norm:
        bull = _extract_bull_code(raw)
        if not bull:
            session.pending_intent = "insemination_bull"
            session.missing_field = "bull_code"
            session.pending_payload_json = json.dumps(
                {"animal_id": animal.id, "event_date": today.isoformat()}
            )
            return {
                "reply": f"💉 *{animal.ear_tag} ({animal.name or '-'})* için hangi boğa/tohum kodu kullanıldı? (Örn: `BOGA-HOL-950`)",
                "intent": "insemination_bull",
                "awaiting_reply": True,
                "data_changed": False,
            }
        return _save_insemination(session, animal, bull, today.isoformat(), confirm_inbreeding=False)

    if "kuruya" in norm:
        ev = ReproductionEvent(animal_id=animal.id, event_type="Kuruya Çıkarma", event_date=today, result="Gebe", notes="WhatsApp kaydı.")
        db.session.add(ev)
        db.session.flush()
        handle_reproduction_event_side_effects(animal, ev)
        return {
            "reply": f"✅ *{animal.ear_tag} ({animal.name or '-'})* kuruya çıkarıldı (`Kuru` statüsü).",
            "intent": "reproduction_dryoff",
            "action_summary": f"{animal.ear_tag} → Kuru",
            "data_changed": True,
        }

    if "gebe" in norm or "bos" in norm:
        res_val = "Boş" if "bos" in norm else "Gebe"
        ev = ReproductionEvent(animal_id=animal.id, event_type="Gebelik Muayenesi", event_date=today, result=res_val, notes="WhatsApp kaydı.")
        db.session.add(ev)
        db.session.flush()
        handle_reproduction_event_side_effects(animal, ev)
        recalculate_animal_score(animal)
        return {
            "reply": f"✅ *{animal.ear_tag}* gebelik muayenesi sonucu `{res_val}` olarak işlendi.",
            "intent": "reproduction_pregnancy",
            "action_summary": f"{animal.ear_tag} muayene: {res_val}",
            "data_changed": True,
        }

    ev = ReproductionEvent(animal_id=animal.id, event_type="Kızgınlık", event_date=today, result="Beklemede", notes="WhatsApp kaydı.")
    db.session.add(ev)
    db.session.flush()
    handle_reproduction_event_side_effects(animal, ev)
    return {
        "reply": f"✅ *{animal.ear_tag}* için kızgınlık gözlemi kaydedildi.",
        "intent": "reproduction_estrus",
        "action_summary": f"{animal.ear_tag} kızgınlık",
        "data_changed": True,
    }


def _handle_health_message(session: WhatsAppSession, raw: str, norm: str) -> dict:
    animal = _find_animal_in_text(raw, farm_id=session.farm_id)
    if not animal:
        return {
            "reply": "Sağlık kaydı için hayvan adı veya küpe no belirtin (Örn: `Karagöz mastitis tedavisi 5 gün arınma`).",
            "intent": "health_missing_animal",
            "data_changed": False,
        }

    w_match = re.search(r"(\d+)\s*gun\s*(?:arinma|sut|yasak|bekle)?", norm)
    if not w_match:
        w_match = re.search(r"arinma\s*[:=]?\s*(\d+)", norm)
    w_days = int(w_match.group(1)) if w_match else 0

    rec_type = "Aşı" if "asi" in norm else ("Muayene" if "muayene" in norm else "Tedavi/İlaç")
    today = date.today()
    w_end = compute_withdrawal_end_date(today, w_days)

    rec = HealthRecord(
        animal_id=animal.id,
        record_type=rec_type,
        treatment_name=raw[:110],
        treatment_date=today,
        withdrawal_days=w_days,
        withdrawal_end_date=w_end,
        notes="WhatsApp üzerinden eklendi.",
    )
    db.session.add(rec)
    db.session.flush()
    recalculate_animal_score(animal)

    warn = f"\n🚫 *SÜT ARINMA KİLİDİ:* {animal.ear_tag} sütü {w_days} gün ({w_end.isoformat()} dahil) ana tanka dökülmemelidir!" if w_days > 0 else ""
    return {
        "reply": f"✅ *{animal.ear_tag} ({animal.name or '-'})* sağlık kaydı ({rec_type}) eklendi.{warn}",
        "intent": "health_record",
        "action_summary": f"{animal.ear_tag} {rec_type} (arınma {w_days}g)",
        "data_changed": True,
    }


def _bag_message(session, feeds, norm):
    """Belirsiz komutla stok değiştirme."""
    from math import isfinite
    _clear_session(session)

    def help_reply(text):
        return {"reply": text, "intent": "feed_help", "data_changed": False}

    matches = [f for f in feeds if _norm(f.feed_name).split(" (")[0] in norm]
    if not matches:
        matches = [f for f in feeds if any(
            w in norm.split() for w in _norm(f.feed_name).split()
            if w.isalpha() and len(w) >= 3 and w not in ("kuru", "yemi", "otu", "sut")
        )]
    if len(matches) != 1:
        return help_reply("Yem adını tam yaz. Yeni bir yemse önce Yem Stoku ekranından ekle.")
    feed = matches[0]
    number = r"(?<![\w.,+-])(\d+(?:[.,]\d+)?)\s*"
    counts = re.findall(number + r"cuval\b", norm)
    weights = re.findall(number + r"(?:kg|kilo)", norm)
    if not counts and "kac cuval" in norm and feed.bag_kg:
        return {"reply": f"{feed.feed_name} yaklaşık {_quantity(feed.current_stock_kg/feed.bag_kg)} çuval kaldı ({_quantity(feed.current_stock_kg)} kg).",
                "intent": "feed_status", "data_changed": False}
    example = "Örnek: Süt yemi 3 çuval geldi, çuvalı 50 kg."
    if len(counts) != 1 or len(weights) > 1 or (("kg" in norm or "kilo" in norm) and not weights):
        return help_reply(example)
    if weights and not re.search(r"(?:cuvali|tanesi|her cuval|bir cuval)\s*[:=]?\s*\d|(?:kg|kilo)['’ ]*lik\b", norm):
        return help_reply("Toplam kiloyu değil, tek çuvalın kilosunu belirt. " + example)
    weight = float(weights[0].replace(",", ".")) if weights else feed.bag_kg
    if not weight or not isfinite(weight):
        return help_reply("Bir çuval kaç kilo? Mesajı kilosuyla birlikte tekrar yaz. " + example)
    count = float(counts[0].replace(",", "."))
    amount = weight * count
    if not isfinite(amount):
        return help_reply(example)
    daily = "gunluk" in norm or "tuketim" in norm or "gunde" in norm
    add = any(k in norm for k in ("geldi", "ekle", "alindi", "aldim"))
    remaining = "kaldi" in norm or "kalan" in norm
    if sum((daily, add, remaining)) != 1:
        return help_reply("Geldi, kaldı veya günlük tüketim diye belirt. " + example)
    feed.bag_kg = weight
    if daily:
        feed.daily_consumption_kg = amount
        action = "Günlük tüketim"
    elif add:
        feed.current_stock_kg += amount
        action = "Eklenen"
    else:
        feed.current_stock_kg = amount
        action = "Kalan"
    update_feed_days_left(feed)
    summary = f"{feed.feed_name} · {action} {_quantity(count)} çuval × {_quantity(weight)} kg = {_quantity(amount)} kg."
    return {"reply": f"✅ {summary}\nStok yaklaşık {_quantity(feed.current_stock_kg / weight)} çuval ({_quantity(feed.current_stock_kg)} kg).",
            "intent": "feed_updated", "action_summary": summary, "data_changed": True}


def _handle_feed_message(session: WhatsAppSession, raw: str, norm: str, payload: dict | None = None) -> dict:
    fid = session.farm_id
    feeds = FeedInventory.query.filter_by(farm_id=fid).all()
    matched_feed = None
    if "cuval" in norm:
        return _bag_message(session, feeds, norm)
    for f in feeds:
        f_norm = _norm(f.feed_name)
        words = [w for w in f_norm.split() if len(w) >= 3 and w not in ("kuru", "yemi", "otu")]
        if any(w in norm for w in words) or f_norm in norm:
            matched_feed = f
            break

    kg_match = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:kg|kilo|ton)?", norm)
    amount = float(kg_match.group(1).replace(",", ".")) if kg_match else (payload or {}).get("amount")
    if kg_match and "ton" in norm:
        amount *= 1000.0

    # Boş çiftlikte ilk kez yem giriliyorsa bilinen yem adını otomatik oluştur
    if not matched_feed and amount:
        auto_feed_map = (
            ("yonca", "Kuru Yonca Otu"),
            ("silaj", "Mısır Silajı"),
            ("sut yemi", "Süt Yemi"),
            ("yem", "Süt Yemi"),
            ("arpa", "Arpa Ezmesi"),
            ("saman", "Buğday Samanı"),
        )
        for kw, canonical in auto_feed_map:
            if kw in norm:
                matched_feed = FeedInventory(
                    farm_id=fid,
                    feed_name=canonical,
                    current_stock_kg=0.0,
                    daily_consumption_kg=25.0,
                    unit_price_per_kg=8.0,
                )
                db.session.add(matched_feed)
                db.session.flush()
                break

    if not matched_feed:
        if amount and feeds:
            session.pending_intent = "feed_select"
            session.missing_field = "feed_name"
            session.pending_payload_json = json.dumps({"amount": amount, "raw_op": norm})
            names = ", ".join(f.feed_name for f in feeds)
            return {
                "reply": f"🌾 {amount:.0f} kg hangi yem için işlensin? ({names})",
                "intent": "feed_select",
                "awaiting_reply": True,
                "data_changed": False,
            }
        return {
            "reply": "🌾 Yem işlemi için yem adı ve miktarı yazın (Örn: `Yonca 500 kg geldi` veya `Süt yemi 3 çuval geldi, çuvalı 50 kg`).",
            "intent": "feed_help",
            "data_changed": False,
        }

    _clear_session(session)
    if not amount or amount <= 0:
        return {
            "reply": f"🌾 *{matched_feed.feed_name}* mevcut stoğu: *{matched_feed.current_stock_kg:.0f} kg* (~{matched_feed.estimated_days_left:.1f} gün). Güncellemek için `Yonca 500 kg geldi` yazabilirsiniz.",
            "intent": "feed_status",
            "data_changed": False,
        }

    op_text = (payload or {}).get("raw_op", norm)
    if "gunluk" in op_text or "tuketim" in op_text:
        matched_feed.daily_consumption_kg = amount
        action = f"günlük tüketim {amount:.0f} kg"
    elif any(k in op_text for k in ("geldi", "ekle", "alindi", "+")):
        matched_feed.current_stock_kg += amount
        action = f"+{amount:.0f} kg eklendi"
    else:
        matched_feed.current_stock_kg = amount
        action = f"stok {amount:.0f} kg olarak güncellendi"

    days_left = update_feed_days_left(matched_feed)
    warn = f"\n⚠️ Stok {days_left:.1f} gün kaldı — sipariş zamanı!" if days_left <= 5 else ""
    return {
        "reply": (
            f"✅ *{matched_feed.feed_name}* ({action}):\n"
            f"• Güncel Stok: *{matched_feed.current_stock_kg:.0f} kg* (~{days_left:.1f} gün yeter){warn}"
        ),
        "intent": "feed_updated",
        "action_summary": f"{matched_feed.feed_name}: {matched_feed.current_stock_kg:.0f} kg",
        "data_changed": True,
    }
