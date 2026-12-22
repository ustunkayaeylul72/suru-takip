"""Haftalık ve aylık otomatik WhatsApp sürü raporu zamanlayıcısı (APScheduler)."""

from __future__ import annotations

import html
import os
import re
from datetime import date

import requests as http_requests
from apscheduler.schedulers.background import BackgroundScheduler
from flask import Flask

from models import Farm, FarmTelegramBinding, WhatsAppMessageLog, db
from services.reminders import tick
from services.farm_service import get_or_create_demo_farm
from services.whatsapp_bot import build_whatsapp_report, get_whatsapp_settings

_scheduler: BackgroundScheduler | None = None


def format_telegram_html(text: str) -> str:
    """WhatsApp *kalın* ve `kod` biçimlendirmesini güvenli Telegram HTML'ine dönüştürür."""
    escaped = html.escape(text or "", quote=False)
    escaped = re.sub(r"`([^`\n]+)`", r"<code>\1</code>", escaped)
    escaped = re.sub(r"\*([^*\n]+)\*", r"<b>\1</b>", escaped)
    return escaped


def send_telegram_message(chat_id: str | int, message_text: str) -> bool:
    """Telegram Bot API üzerinden belirtilen sohbete veya gruba mesaj gönderir."""
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    clean_chat = str(chat_id or "").strip()
    if not token or not clean_chat:
        return False

    api_url = f"https://api.telegram.org/bot{token}/sendMessage"
    html_text = format_telegram_html(message_text)[:4000]
    try:
        resp = http_requests.post(
            api_url,
            json={"chat_id": clean_chat, "text": html_text, "parse_mode": "HTML"},
            timeout=8,
        )
        if resp.status_code == 400:
            # HTML ayrıştırma hatası olursa düz metin olarak tekrar dene
            resp = http_requests.post(
                api_url,
                json={"chat_id": clean_chat, "text": (message_text or "")[:4000]},
                timeout=8,
            )
        if not resp.ok:
            print(f"[TG_SEND_ERROR] chat_id={clean_chat} status={resp.status_code} body={resp.text}", flush=True)
        else:
            print(f"[TG_SEND_OK] chat_id={clean_chat}", flush=True)
        return resp.ok
    except Exception as exc:
        print(f"[TG_SEND_EXCEPTION] {exc}", flush=True)
        return False


def register_telegram_webhook(webhook_url: str, secret_token: str = "") -> dict:
    """Telegram Bot API setWebhook çağrısı yaparak botu Render sunucusuna bağlar."""
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    if not token:
        return {"ok": False, "description": "TELEGRAM_BOT_TOKEN ortam değişkeni tanımlı değil."}
    payload: dict[str, str] = {"url": webhook_url}
    if secret_token:
        payload["secret_token"] = secret_token
    try:
        resp = http_requests.post(
            f"https://api.telegram.org/bot{token}/setWebhook",
            json=payload,
            timeout=10,
        )
        data = resp.json()
        print(f"[TG_SET_WEBHOOK] url={webhook_url} ok={data.get('ok')}", flush=True)
        return data
    except Exception as exc:
        return {"ok": False, "description": str(exc)}


def send_whatsapp_cloud_message(to_phone: str, message_text: str, template=None) -> bool:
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
                **({"type": "template", "template": {
                    "name": template, "language": {"code": "tr"},
                    "components": [{"type": "body", "parameters": [
                        {"type": "text", "text": " ".join(message_text.split())[:900]}
                    ]}]
                }} if template else {"type": "text", "text": {"body": message_text[:4000]}}),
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


def _run_report_for_farm(farm: Farm, today: date) -> dict:
    settings = get_whatsapp_settings(farm_id=farm.id)
    if not settings.get("auto_report_enabled"):
        return {"sent": False, "reason": "disabled", "farm_code": farm.code}

    freq = settings.get("report_frequency", "Haftalık")
    if freq == "Kapalı":
        return {"sent": False, "reason": "frequency_off", "farm_code": farm.code}

    should_send_weekly = freq == "Haftalık" and today.weekday() == 6  # Pazar
    should_send_monthly = freq == "Aylık" and today.day == 1
    if not (should_send_weekly or should_send_monthly):
        return {"sent": False, "reason": "not_due_today", "farm_code": farm.code}

    period = "monthly" if should_send_monthly else "weekly"
    report_text = build_whatsapp_report(period, farm_id=farm.id)
    target_phone = settings.get("phone_number", "")
    wa_ok = send_whatsapp_cloud_message(target_phone, report_text)

    # Çiftliğe bağlı tüm Telegram sohbetlerine (ve varsa ayardaki chat_id'ye) gönder
    chat_ids: list[str] = []
    for b in FarmTelegramBinding.query.filter_by(farm_id=farm.id).all():
        if b.chat_id and b.chat_id not in chat_ids:
            chat_ids.append(b.chat_id)
    cfg_tg = (settings.get("telegram_chat_id") or "").strip()
    if cfg_tg and cfg_tg not in chat_ids:
        chat_ids.append(cfg_tg)

    tg_ok = False
    for cid in chat_ids:
        if send_telegram_message(cid, report_text):
            tg_ok = True

    remote_ok = wa_ok or tg_ok
    first_cid = chat_ids[0] if chat_ids else ""
    db.session.add(
        WhatsAppMessageLog(
            farm_id=farm.id,
            sender_key=(f"tg:{first_cid}" if first_cid else target_phone) or "group_default",
            group_name=settings.get("group_name", "Süt Takibi"),
            direction="outgoing",
            message_text=report_text,
            parsed_intent=f"auto_report_{period}",
            action_summary=f"Otomatik {'aylık' if period == 'monthly' else 'haftalık'} rapor",
        )
    )
    db.session.commit()
    return {
        "sent": True,
        "period": period,
        "remote_ok": remote_ok,
        "wa_ok": wa_ok,
        "tg_ok": tg_ok,
        "farm_code": farm.code,
    }


def run_scheduled_whatsapp_report_job(ref_date: date | None = None, farm_id: int | None = None) -> dict:
    """Seçilen sıklığa (Haftalık: Pazar, Aylık: Ayın 1'i) göre her çiftliğe kendi raporunu gönderir."""
    today = ref_date or date.today()
    if farm_id is not None:
        farm = db.session.get(Farm, farm_id)
        if not farm:
            return {"sent": False, "reason": "farm_not_found"}
        return _run_report_for_farm(farm, today)

    farms = Farm.query.all()
    if not farms:
        farms = [get_or_create_demo_farm()]

    results = [_run_report_for_farm(f, today) for f in farms]
    sent_results = [r for r in results if r.get("sent")]
    if len(results) == 1:
        return results[0]
    first = sent_results[0] if sent_results else results[0]
    return {
        "sent": bool(sent_results),
        "period": first.get("period"),
        "remote_ok": any(r.get("remote_ok") for r in sent_results),
        "sent_farms": len(sent_results),
        "total_farms": len(results),
    }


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
    def _reminders():
        with app.app_context():
            tick()

    scheduler.add_job(_reminders, trigger="cron", minute="*", second=0,
                      coalesce=True, max_instances=1, misfire_grace_time=55, id="wa_reminders")
    scheduler.start()
    _scheduler = scheduler
