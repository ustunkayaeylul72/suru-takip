"""WhatsApp Grup Botu, Meta Cloud API Webhook ve Haftalık/Aylık Rapor Rotaları."""

import os
from urllib.parse import quote

import requests as http_requests
from flask import Blueprint, jsonify, request

from models import WhatsAppMessageLog, WhatsAppSession, db
from services.whatsapp_bot import (
    build_whatsapp_report,
    get_whatsapp_settings,
    process_whatsapp_message,
    save_whatsapp_settings,
)

whatsapp_bp = Blueprint("whatsapp", __name__)


def _send_via_meta_cloud_api(to_phone: str, message_text: str) -> bool:
    """Ortam değişkenlerinde Meta Cloud API anahtarları tanımlıysa gerçek WhatsApp yanıtı yollar."""
    token = os.environ.get("WA_ACCESS_TOKEN", "").strip()
    phone_id = os.environ.get("WA_PHONE_NUMBER_ID", "").strip()
    if not token or not phone_id or not to_phone:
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
                "to": to_phone,
                "type": "text",
                "text": {"body": message_text[:4000]},
            },
            timeout=6,
        )
        return resp.ok
    except Exception:
        return False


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


@whatsapp_bp.route("/api/whatsapp/history", methods=["GET"])
def get_whatsapp_history():
    """WhatsApp grup mesaj geçmişini ve aktif eksik-bilgi oturumunu döndürür."""
    sender = (request.args.get("sender") or "group_default").strip()
    logs = (
        WhatsAppMessageLog.query.filter_by(sender_key=sender)
        .order_by(WhatsAppMessageLog.id.asc())
        .limit(80)
        .all()
    )
    session = WhatsAppSession.query.filter_by(sender_key=sender).first()
    return jsonify(
        {
            "messages": [m.to_dict() for m in logs],
            "pending_intent": session.pending_intent if session else None,
            "missing_field": session.missing_field if session else None,
        }
    )


@whatsapp_bp.route("/api/whatsapp/history", methods=["DELETE"])
def clear_whatsapp_history():
    """Sohbet geçmişini ve bekleyen oturumu temizler."""
    sender = (request.args.get("sender") or "group_default").strip()
    WhatsAppMessageLog.query.filter_by(sender_key=sender).delete()
    WhatsAppSession.query.filter_by(sender_key=sender).delete()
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
    sent_remote = _send_via_meta_cloud_api(settings["phone_number"], text)
    phone = "".join(ch for ch in settings["phone_number"] if ch.isdigit())
    wa_link = f"https://wa.me/{phone}?text={quote(text)}" if phone else f"https://wa.me/?text={quote(text)}"
    return jsonify({"report_text": text, "sent_remote": sent_remote, "wa_link": wa_link})
