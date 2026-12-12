"""WhatsApp Grup Botu, Meta Cloud API Webhook ve Haftalık/Aylık Rapor Rotaları."""

import os
from urllib.parse import quote

from flask import Blueprint, jsonify, request

from models import WhatsAppMessageLog, WhatsAppSession, db
from services.whatsapp_bot import (
    build_whatsapp_report,
    get_whatsapp_settings,
    process_whatsapp_message,
    remember_telegram_chat_id,
    save_whatsapp_settings,
)
from services.whatsapp_scheduler import (
    register_telegram_webhook,
    send_telegram_message,
    send_whatsapp_cloud_message,
)

whatsapp_bp = Blueprint("whatsapp", __name__)


def _send_via_meta_cloud_api(to_phone: str, message_text: str) -> bool:
    """Ortam değişkenlerinde Meta Cloud API anahtarları tanımlıysa gerçek WhatsApp yanıtı yollar."""
    return send_whatsapp_cloud_message(to_phone, message_text)


@whatsapp_bp.route("/api/whatsapp/webhook", methods=["GET"])
def verify_whatsapp_webhook():
    """Meta WhatsApp Cloud API Webhook doğrulama uç noktası."""
    mode = request.args.get("hub.mode")
    token = request.args.get("hub.verify_token")
    challenge = request.args.get("hub.challenge", "")
    settings = get_whatsapp_settings()
    if mode == "subscribe" and token == settings["verify_token"]:
        return challenge, 200
    return jsonify({"error": "Geçersiz doğrulama anahtarı."}), 403


@whatsapp_bp.route("/api/whatsapp/webhook", methods=["POST"])
def receive_whatsapp_webhook():
    """Meta Cloud API veya üçüncü parti WhatsApp köprüsünden gelen mesajı işler."""
    body = request.get_json(silent=True) or {}
    settings = get_whatsapp_settings()

    # 1. Meta Cloud API standart payload ayrıştırma
    entries = body.get("entry")
    if isinstance(entries, list):
        replies = []
        for entry in entries:
            for change in entry.get("changes", []):
                value = change.get("value", {})
                for st in value.get("statuses", []):
                    if st.get("status") == "failed":
                        print(
                            f"[WA_DELIVERY_FAILED] recipient={st.get('recipient_id')} errors={st.get('errors')}",
                            flush=True,
                        )
                for msg in value.get("messages", []):
                    sender = msg.get("from", "wa_user")
                    text = (msg.get("text") or {}).get("body", "")
                    if text:
                        res = process_whatsapp_message(
                            text,
                            sender_key=sender,
                            group_name=settings["group_name"],
                        )
                        _send_via_meta_cloud_api(sender, res["reply"])
                        replies.append(res)
        return jsonify({"status": "ok", "processed": len(replies), "replies": replies}), 200

    # 2. Basit JSON köprü payload'ı ({ sender, group_name, message })
    text = (body.get("message") or body.get("text") or "").strip()
    sender = (body.get("sender") or "group_default").strip()
    group_name = (body.get("group_name") or settings["group_name"]).strip()
    res = process_whatsapp_message(text, sender_key=sender, group_name=group_name)
    return jsonify(res), 200


@whatsapp_bp.route("/api/whatsapp/message", methods=["POST"])
def send_simulated_group_message():
    """Uygulama içi WhatsApp grubu sohbetinden gelen mesajı işler."""
    data = request.get_json(silent=True) or {}
    text = (data.get("message") or "").strip()
    settings = get_whatsapp_settings()
    sender = (data.get("sender") or "group_default").strip()
    group_name = (data.get("group_name") or settings["group_name"]).strip()
    res = process_whatsapp_message(text, sender_key=sender, group_name=group_name)
    return jsonify(res), 200


def _history_sender_keys(explicit_sender: str) -> list[str]:
    if explicit_sender:
        return [explicit_sender]
    keys = ["group_default"]
    settings = get_whatsapp_settings()
    tg_id = (settings.get("telegram_chat_id") or os.environ.get("TELEGRAM_CHAT_ID", "")).strip()
    if tg_id:
        keys.append(f"tg:{tg_id}")
    return keys


@whatsapp_bp.route("/api/whatsapp/history", methods=["GET"])
def get_whatsapp_history():
    """WhatsApp/Telegram grup mesaj geçmişini ve aktif eksik-bilgi oturumunu döndürür."""
    explicit_sender = (request.args.get("sender") or "").strip()
    keys = _history_sender_keys(explicit_sender)
    logs = (
        WhatsAppMessageLog.query.filter(WhatsAppMessageLog.sender_key.in_(keys))
        .order_by(WhatsAppMessageLog.id.asc())
        .limit(80)
        .all()
    )
    sessions = WhatsAppSession.query.filter(WhatsAppSession.sender_key.in_(keys)).all()
    active_session = next((s for s in sessions if s.pending_intent), None)
    return jsonify(
        {
            "messages": [m.to_dict() for m in logs],
            "pending_intent": active_session.pending_intent if active_session else None,
            "missing_field": active_session.missing_field if active_session else None,
        }
    )


@whatsapp_bp.route("/api/whatsapp/history", methods=["DELETE"])
def clear_whatsapp_history():
    """Sohbet geçmişini ve bekleyen oturumu temizler."""
    explicit_sender = (request.args.get("sender") or "").strip()
    keys = _history_sender_keys(explicit_sender)
    WhatsAppMessageLog.query.filter(WhatsAppMessageLog.sender_key.in_(keys)).delete(synchronize_session=False)
    WhatsAppSession.query.filter(WhatsAppSession.sender_key.in_(keys)).delete(synchronize_session=False)
    db.session.commit()
    return jsonify({"cleared": True})


@whatsapp_bp.route("/api/whatsapp/config", methods=["GET", "PUT"])
def whatsapp_config():
    """WhatsApp grup adını ve haftalık/aylık rapor ayarlarını yönetir."""
    if request.method == "GET":
        return jsonify(get_whatsapp_settings())
    data = request.get_json(silent=True) or {}
    return jsonify(save_whatsapp_settings(data))


@whatsapp_bp.route("/api/whatsapp/report", methods=["GET"])
def get_whatsapp_report():
    """Haftalık veya aylık WhatsApp rapor metni ve paylaşım linki üretir."""
    period = (request.args.get("period") or "weekly").strip()
    text = build_whatsapp_report(period)
    settings = get_whatsapp_settings()
    phone = "".join(ch for ch in settings["phone_number"] if ch.isdigit())
    wa_link = f"https://wa.me/{phone}?text={quote(text)}" if phone else f"https://wa.me/?text={quote(text)}"
    return jsonify({"period": period, "report_text": text, "wa_link": wa_link})


@whatsapp_bp.route("/api/whatsapp/send-report", methods=["POST"])
def post_whatsapp_report():
    """Raporu gruba gönderir (loglar) ve Cloud API tanımlıysa telefona yollar."""
    data = request.get_json(silent=True) or {}
    period = (data.get("period") or "weekly").strip()
    sender = (data.get("sender") or "group_default").strip()
    settings = get_whatsapp_settings()
    text = build_whatsapp_report(period)
    db.session.add(
        WhatsAppMessageLog(
            sender_key=sender,
            group_name=settings["group_name"],
            direction="outgoing",
            message_text=text,
            parsed_intent=f"scheduled_report_{period}",
            action_summary=f"{'Aylık' if period == 'monthly' else 'Haftalık'} rapor gönderildi",
        )
    )
    db.session.commit()
    sent_wa = _send_via_meta_cloud_api(settings["phone_number"], text)
    tg_chat_id = settings.get("telegram_chat_id") or os.environ.get("TELEGRAM_CHAT_ID", "")
    sent_tg = send_telegram_message(tg_chat_id, text)
    sent_remote = sent_wa or sent_tg
    phone = "".join(ch for ch in settings["phone_number"] if ch.isdigit())
    wa_link = f"https://wa.me/{phone}?text={quote(text)}" if phone else f"https://wa.me/?text={quote(text)}"
    return jsonify(
        {
            "report_text": text,
            "sent_remote": sent_remote,
            "sent_telegram": sent_tg,
            "wa_link": wa_link,
        }
    )


def _public_https_root() -> str:
    """Render proxy arkasında dahi HTTPS tabanlı dış kök URL'yi döndürür."""
    base = request.url_root.rstrip("/")
    proto = request.headers.get("X-Forwarded-Proto", "")
    if proto == "https" or ".onrender.com" in base:
        base = base.replace("http://", "https://", 1)
    return base


@whatsapp_bp.route("/api/telegram/status", methods=["GET"])
def telegram_status():
    """Telegram bot yapılandırma durumunu (gizli anahtarı sızdırmadan) döndürür."""
    settings = get_whatsapp_settings()
    token_set = bool(os.environ.get("TELEGRAM_BOT_TOKEN", "").strip())
    webhook_url = f"{_public_https_root()}/api/telegram/webhook"
    return jsonify(
        {
            "token_configured": token_set,
            "chat_id": settings.get("telegram_chat_id", ""),
            "webhook_url": webhook_url,
        }
    )


@whatsapp_bp.route("/api/telegram/set-webhook", methods=["POST"])
def telegram_set_webhook():
    """Telegram Bot API'sine Render webhook adresini tek tıkla kaydeder."""
    data = request.get_json(silent=True) or {}
    webhook_url = (data.get("webhook_url") or f"{_public_https_root()}/api/telegram/webhook").strip()
    secret = os.environ.get("TELEGRAM_WEBHOOK_SECRET", "").strip()
    result = register_telegram_webhook(webhook_url, secret_token=secret)
    status_code = 200 if result.get("ok") else 400
    return jsonify({"webhook_url": webhook_url, "telegram": result}), status_code


@whatsapp_bp.route("/api/telegram/webhook", methods=["POST"])
def receive_telegram_webhook():
    """Telegram Bot API Update webhook'unu işler (birebir sohbet ve grup destekli)."""
    expected_secret = os.environ.get("TELEGRAM_WEBHOOK_SECRET", "").strip()
    if expected_secret:
        got_secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token", "")
        if got_secret != expected_secret:
            return jsonify({"error": "Geçersiz Telegram secret token."}), 403

    body = request.get_json(silent=True) or {}
    msg = body.get("message") or body.get("edited_message")
    if not isinstance(msg, dict):
        return jsonify({"ok": True, "ignored": "no_message"}), 200

    if (msg.get("from") or {}).get("is_bot"):
        return jsonify({"ok": True, "ignored": "bot_message"}), 200

    text = (msg.get("text") or "").strip()
    if not text:
        return jsonify({"ok": True, "ignored": "empty_text"}), 200

    chat = msg.get("chat") or {}
    chat_id = chat.get("id")
    if chat_id is None:
        return jsonify({"ok": True, "ignored": "missing_chat_id"}), 200

    settings = get_whatsapp_settings()
    group_name = (chat.get("title") or settings["group_name"] or "Süt Takibi").strip()
    remember_telegram_chat_id(str(chat_id))

    res = process_whatsapp_message(
        text,
        sender_key=f"tg:{chat_id}",
        group_name=group_name,
    )
    sent = send_telegram_message(chat_id, res["reply"])
    return (
        jsonify(
            {
                "ok": True,
                "processed": True,
                "telegram_sent": sent,
                "intent": res.get("intent"),
                "data_changed": res.get("data_changed", False),
            }
        ),
        200,
    )
