"""Çiftlik ve WhatsApp numarası bazında, onaylı günlük hatırlatmalar."""
import logging
import os
import re
from datetime import datetime, timedelta, timezone

from sqlalchemy.exc import IntegrityError
from models import Animal, AutomatedTask, FeedInventory, MilkRecord, db

TR = timezone(timedelta(hours=3))
SLOTS = ("sabah", "aksam", "son")
LABELS = ("Sabah", "Akşam", "Son kontrol")


def local_now():
    return datetime.now(TR)


class Reminder(db.Model):
    __tablename__ = "wa_reminders"
    id = db.Column(db.Integer, primary_key=True)
    farm_id = db.Column(db.Integer, db.ForeignKey("farms.id", ondelete="CASCADE"), nullable=False)
    phone = db.Column(db.String(20), nullable=False)
    __table_args__ = (db.UniqueConstraint("farm_id", "phone"),)
    times = db.Column(db.String(20), default="10:00,20:00,21:00", nullable=False)
    state = db.Column(db.String(12), default="new", nullable=False)
    alerts = db.Column(db.Boolean, default=False, nullable=False)
    last_contact = db.Column(db.BigInteger, nullable=False)


class Delivery(db.Model):
    __tablename__ = "wa_reminder_delivery"
    reminder_id = db.Column(db.Integer, db.ForeignKey("wa_reminders.id", ondelete="CASCADE"), primary_key=True)
    day = db.Column(db.Date, primary_key=True)
    slot = db.Column(db.String(10), primary_key=True)
    result = db.Column(db.String(20), nullable=False)


def schedule(row):
    return "\n".join(f"• {label}  {t}" for label, t in zip(LABELS, row.times.split(",")))


def prompt(row):
    return ("⏰ *Süt hatırlatmaları*\n\n"
            "Süt kaydı eksikse bu saatlerde hatırlatayım mı? (Türkiye saati)\n\n"
            + schedule(row) + "\n\n"
            "Son kontrolü yalnızca o gün hiç süt girmediysen yaparım.\n\n"
            "Uygunsa *Evet*, istemiyorsan *Hayır* yaz.\n\n"
            "Saati değiştirmek için örneğin “Sabah 11 olsun” yazabilirsin.")


def configure(row, norm):
    text = norm.strip(" .!?")
    command = "hatirlat" in text
    if text in ("hatirlatmalari kapat", "hatirlatma istemiyorum", "hatirlatmalari iptal et", "hatirlatma istemem", "hatirlatma iptal", "hatirlatma kapat", "dur", "stop", "hatirlatmalari durdur") or (
        row.state == "asking" and text in ("hayir", "istemiyorum", "iptal", "kapat")
    ):
        row.state, row.alerts = "off", False
        return "Hatırlatmalar kapalı. Tekrar ayarlamak için “Hatırlatma saatleri” yaz."
    if text in ("uyarilari ac", "uyarilari kapat"):
        if row.state != "on":
            return "Önce “Hatırlatma saatleri” yazıp saatleri onayla."
        row.alerts = text.endswith(" ac")
        return "Sabah görev ve yem uyarıları " + ("açık." if row.alerts else "kapalı.")
    yes = row.state == "asking" and text in ("evet", "uygun", "tamam", "olur", "onayliyorum")
    change = bool(re.search(r"\b(degil|olsun|saat|yap|degistir)\b", text))
    clock_only = re.fullmatch(r"(?:sabah|aksam|son(?: kontrol)?)\s+\d{1,2}(?:[:.]\d\d)?", text)
    if not command and re.search(r"\b(litre|lt|sut|sagim)\b", text):
        return None
    if row.state == "new" and not command and change and re.search(r"\b(sabah|aksam|son)\b", text):
        row.state = "asking"
        return prompt(row)
    if row.state == "off" and not command and change and re.search(r"\b(sabah|aksam|son)\b", text):
        return "Hatırlatmalar kapalı. Açmak için “Hatırlatma saatleri” yaz."
    if not yes and not command and not (change and re.search(r"\b(sabah|aksam|son)\b", text)) and not (
        row.state == "asking" and clock_only and int(re.search(r"\d+", text)[0]) < 24
    ):
        return None
    times = row.times.split(",")
    if not yes:
        if not re.search(r"\d", text):
            if row.state != "on":
                row.state = "asking"
            return prompt(row) if row.state != "on" else schedule(row) + "\n\nDeğişiklik için “Sabah 11 olsun”, kapatmak için “Hatırlatmaları kapat” yaz."
        parts = re.split(r"\b(sabah|aksam|son)\b", text)
        if len(parts) < 3:
            return "Hangi saat değişsin? Örnek: Sabah 11 olsun."
        for slot, part in zip(parts[1::2], parts[2::2]):
            target = part.split("degil")[-1]
            found = re.findall(r"\d+", target)
            if not found or len(found) > 2 or (len(found) == 2 and not re.search(r"\d[:.]\d{2}\b", target)):
                return "Saati 11:00 gibi yaz."
            h, m = int(found[0]), int(found[1]) if len(found) == 2 else 0
            if h > 23 or m > 59:
                return "Saat 00:00 ile 23:59 arasında olmalı."
            times[SLOTS.index(slot)] = f"{h:02}:{m:02}"
        if not times[0] < times[1] < times[2]:
            return "Sabah, akşam ve son kontrol sırasıyla ilerlemeli. Örnek: Sabah 11, akşam 20, son 21."
    row.times, row.state = ",".join(times), "on"
    return ("✅ *Süt hatırlatmaları açık*\n\n" + schedule(row) +
            "\n\nDoğum, aşı, kızgınlık ve azalan yem için *Uyarıları aç* yaz.\n\n"
            "Tümünü kapatmak için *Hatırlatmaları kapat* yaz.")


def schedule_vaccine(farm_id, norm):
    from services.whatsapp_bot import _find_animal_in_text
    match = re.fullmatch(r"asi planla\s+(.+?)\s+(\d{1,2}\.\d{1,2}\.\d{4})", norm)
    animal = _find_animal_in_text(match[1], farm_id) if match else None
    try:
        day = datetime.strptime(match[2], "%d.%m.%Y").date() if match else None
    except ValueError:
        day = None
    if not animal or not day or day < local_now().date():
        return {"reply": "Hayvan adını veya küpesini ve geçerli tarihi yaz. Örnek: Aşı planla Sarıkız GG.AA.YYYY"}
    task = AutomatedTask.query.filter_by(animal_id=animal.id, task_type="Aşı", due_date=day).first()
    if not task:
        db.session.add(AutomatedTask(animal_id=animal.id, task_type="Aşı", due_date=day))
    db.session.commit()
    return {"reply": f"{animal.name or animal.ear_tag} için {day:%d.%m.%Y} aşı görevi kayıtlı. "
                     "Sabah bildirimleri için “Uyarıları aç” yaz."}


def handle_contact(farm_id, phone, norm, timestamp, process):
    row = Reminder.query.filter_by(farm_id=farm_id, phone=phone).first()
    if row is None:
        row = Reminder(farm_id=farm_id, phone=phone, last_contact=timestamp)
        db.session.add(row)
        db.session.flush()
    row.last_contact = max(timestamp, row.last_contact)
    if norm.startswith("asi planla"):
        return schedule_vaccine(farm_id, norm)
    answer = configure(row, norm)
    if answer:
        db.session.commit()
        return {"intent": "reminder_settings", "reply": answer, "data_changed": True}
    result = process()
    if row.state == "asking" and result.get("awaiting_reply"):
        row.state = "new"
    if (row.state == "new" or (row.state == "asking" and norm in ("merhaba", "selam"))) and not result.get("awaiting_reply"):
        row.state = "asking"
        result["reply"] += "\n\n" + prompt(row)
    db.session.commit()
    return result


def milk_text(farm_id, day, slot):
    if not Animal.query.filter_by(farm_id=farm_id, status="Sağmal").first():
        return ""
    record = MilkRecord.query.filter_by(farm_id=farm_id, record_date=day,
                                        record_scope="Sürü Tank Toplamı").first()
    morning = record.morning_liters if record else 0
    evening = record.evening_liters if record else 0
    if record and not morning and not evening and record.total_liters:
        return ""
    if slot == "sabah" and not morning:
        return "☀️ Sabah kaç litre süt çıktı? Örneğin “Sabah 65 litre” yaz."
    if slot == "aksam" and not evening:
        return (f"Sabah {morning:g} litre kaydettin. " if morning else "") + "Akşam kaç litre çıktı? “Akşam 60 litre” gibi yaz."
    if slot == "aksam" and not morning:
        return "Akşam sütü kayıtlı. Sabah kaç litre çıktı? “Sabah 65 litre” gibi yaz."
    if slot == "son" and not morning and not evening:
        return "Bugün süt kaydı yok. Sabah ve akşam kaç litre çıktı? “Sabah 65 akşam 60” gibi yaz."
    return ""


def alerts_text(farm_id, day):
    tasks = AutomatedTask.query.join(Animal).filter(
        Animal.farm_id == farm_id, AutomatedTask.is_completed.is_(False),
        AutomatedTask.due_date.between(day, day + timedelta(days=1))
    ).order_by(AutomatedTask.due_date).all()
    lines = [f"{t.due_date:%d.%m} · {t.animal.name or t.animal.ear_tag} · {t.task_type}" for t in tasks]
    for f in FeedInventory.query.filter_by(farm_id=farm_id):
        if f.daily_consumption_kg > 0 and f.current_stock_kg <= 5 * f.daily_consumption_kg:
            lines.append(f"{f.feed_name} yaklaşık {f.current_stock_kg / f.daily_consumption_kg:.1f} gün yeter.")
    return "\n".join(lines)


def tick(now=None):
    from services.whatsapp_scheduler import send_whatsapp_cloud_message
    from services.whatsapp_bot import get_whatsapp_settings
    now = now or local_now()
    for row in Reminder.query.filter_by(state="on").all():
        configured = re.sub(r"\D", "", get_whatsapp_settings(row.farm_id)["phone_number"])
        if configured != row.phone:
            continue
        for slot, clock in zip(SLOTS, row.times.split(",")):
            hour, minute = map(int, clock.split(":"))
            due = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
            if not timedelta() <= now - due < timedelta(minutes=5):
                continue
            key = (row.id, now.date(), slot)
            if db.session.get(Delivery, key):
                continue
            text = milk_text(row.farm_id, now.date(), slot)
            if slot == "sabah" and row.alerts:
                text = "\n".join(filter(None, [text, alerts_text(row.farm_id, now.date())]))
            delivery = Delivery(reminder_id=row.id, day=now.date(), slot=slot, result="claimed" if text else "skipped")
            db.session.add(delivery)
            try:
                db.session.commit()
            except IntegrityError:
                db.session.rollback()
                continue
            if not text:
                continue
            template = None
            if now.timestamp() - row.last_contact >= 86400:
                template = os.getenv("WA_REMINDER_TEMPLATE")
                if not template:
                    delivery.result = "needs_template"
                    logging.warning("WA_REMINDER_TEMPLATE missing for reminder %s", row.id)
                    db.session.commit()
                    continue
            ok = send_whatsapp_cloud_message(row.phone, text, template=template)
            delivery.result = "accepted" if ok else "failed"
            db.session.commit()
