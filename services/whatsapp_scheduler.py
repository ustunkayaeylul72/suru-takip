"""Haftalık ve aylık otomatik WhatsApp sürü raporu zamanlayıcısı (APScheduler)."""

from __future__ import annotations

import os
from datetime import date

import requests as http_requests
from apscheduler.schedulers.background import BackgroundScheduler
from flask import Flask

from models import WhatsAppMessageLog, db
from services.whatsapp_bot import build_whatsapp_report, get_whatsapp_settings

_scheduler: BackgroundScheduler | None = None


def send_whatsapp_cloud_message(to_phone: str, message_text: str) -> bool:
    """Meta WhatsApp Cloud API üzerinden belirtilen telefona mesaj gönderir."""
    token = os.environ.get("WA_ACCESS_TOKEN", "").strip()
    phone_id = os.environ.get("WA_PHONE_NUMBER_ID", "").strip()
    clean_phone = "".join(ch for ch in (to_phone or "") if ch.isdigit())
    if not token or not phone_id or not clean_phone:
        return False
    try:
        resp = http_requests.post(
            f"https://graph.facebook.com/v19.0/{phone_id}/messages",
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
            json={
                "messaging_product": "whatsapp",
                "to": clean_phone,
                "type": "text",
                "text": {"body": message_text[:4000]},
            },
            timeout=8,
        )
        if not resp.ok:
            print(f"[WA_SEND_ERROR] to={clean_phone} status={resp.status_code} body={resp.text}", flush=True)
        else:
            print(f"[WA_SEND_OK] to={clean_phone}", flush=True)
        return resp.ok
    except Exception as exc:
        print(f"[WA_SEND_EXCEPTION] {exc}", flush=True)
        return False


def run_scheduled_whatsapp_report_job(ref_date: date | None = None) -> dict:
    """Seçilen sıklığa (Haftalık: Pazar, Aylık: Ayın 1'i) göre rapor gönderir."""
    today = ref_date or date.today()
    settings = get_whatsapp_settings()
    if not settings.get("auto_report_enabled"):
        return {"sent": False, "reason": "disabled"}

    freq = settings.get("report_frequency", "Haftalık")
    if freq == "Kapalı":
        return {"sent": False, "reason": "frequency_off"}

    should_send_weekly = freq == "Haftalık" and today.weekday() == 6  # Pazar
    should_send_monthly = freq == "Aylık" and today.day == 1
    if not (should_send_weekly or should_send_monthly):
        return {"sent": False, "reason": "not_due_today"}

    period = "monthly" if should_send_monthly else "weekly"
    report_text = build_whatsapp_report(period)
    target_phone = settings.get("phone_number", "")
    remote_ok = send_whatsapp_cloud_message(target_phone, report_text)

    db.session.add(
        WhatsAppMessageLog(
            sender_key=target_phone or "group_default",
            group_name=settings.get("group_name", "Süt Takibi"),
            direction="outgoing",
            message_text=report_text,
            parsed_intent=f"auto_report_{period}",
            action_summary=f"Otomatik {'aylık' if period == 'monthly' else 'haftalık'} rapor",
        )
    )
    db.session.commit()
    return {"sent": True, "period": period, "remote_ok": remote_ok}


def init_whatsapp_scheduler(app: Flask) -> None:
    """Flask uygulaması için günlük saat 20:00'de kontrol yapan zamanlayıcıyı başlatır."""
    global _scheduler
    if _scheduler is not None:
        return
    scheduler = BackgroundScheduler(daemon=True)

    def _job():
        with app.app_context():
            run_scheduled_whatsapp_report_job()

    scheduler.add_job(_job, trigger="cron", hour=20, minute=0, id="wa_auto_report")
    scheduler.start()
    _scheduler = scheduler
