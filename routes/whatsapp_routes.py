"""WhatsApp Grup Botu, Meta Cloud API Webhook ve Haftalık/Aylık Rapor Rotaları."""

import os
import time
from services.reminders import handle_contact
from services.whatsapp_bot import _norm
import re
from urllib.parse import quote

from flask import Blueprint, jsonify, request

from models import (
    Animal,
    AppSetting,
    Farm,
    FarmTelegramBinding,
    FeedInventory,
    MilkRecord,
    WhatsAppMessageLog,
    WhatsAppSession,
    db,
)
from services.farm_service import (
    DEMO_FARM_CODE,
    bind_telegram_chat_to_farm,
    get_or_create_farm_for_telegram_chat,
    resolve_request_farm,
)
from services.seed_data import seed_database_if_empty
from services.whatsapp_bot import (
    REPORT_NAMES,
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
    farm = resolve_request_farm()
    settings = get_whatsapp_settings(farm_id=farm.id if farm else None)
    if mode == "subscribe" and token == settings["verify_token"]:
        return challenge, 200
    return jsonify({"error": "Geçersiz doğrulama anahtarı."}), 403


@whatsapp_bp.route("/api/whatsapp/webhook", methods=["POST"])
def receive_whatsapp_webhook():
    """Meta Cloud API veya üçüncü parti WhatsApp köprüsünden gelen mesajı işler."""
    body = request.get_json(silent=True) or {}
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    settings = get_whatsapp_settings(farm_id=farm.id)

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
                        def process():
                            return process_whatsapp_message(text, sender_key=sender,
                                group_name=settings["group_name"], farm_id=farm.id)

                        target = re.sub(r"\D", "", settings["phone_number"])
                        if target and sender == target:
                            now = int(time.time())
                            stamp = str(msg.get("timestamp", ""))
                            contact = min(int(stamp), now) if stamp.isdigit() else now
                            res = handle_contact(farm.id, sender, _norm(text), contact, process)
                        elif "hatirlat" in _norm(text) or _norm(text).startswith(("asi planla", "uyarilari ")) or re.search(r"(sabah|aksam).*\b(degil|olsun)", _norm(text)):
                            res = {"reply": "Önce çiftliğin WhatsApp ayarlarında alıcı numaranı ülke koduyla kaydet."}
                        else:
                            res = process()
                        _send_via_meta_cloud_api(sender, res["reply"])
                        replies.append(res)
        return jsonify({"status": "ok", "processed": len(replies), "replies": replies}), 200

    # 2. Basit JSON köprü payload'ı ({ sender, group_name, message })
    text = (body.get("message") or body.get("text") or "").strip()
    sender = (body.get("sender") or "group_default").strip()
    group_name = (body.get("group_name") or settings["group_name"]).strip()
    res = process_whatsapp_message(text, sender_key=sender, group_name=group_name, farm_id=farm.id)
    return jsonify(res), 200


@whatsapp_bp.route("/api/whatsapp/message", methods=["POST"])
def send_simulated_group_message():
    """Uygulama içi bot sohbetinden gelen mesajı işler."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    data = request.get_json(silent=True) or {}
    text = (data.get("message") or "").strip()
    settings = get_whatsapp_settings(farm_id=farm.id)
    sender = (data.get("sender") or "group_default").strip()
    group_name = (data.get("group_name") or settings["group_name"]).strip()
    res = process_whatsapp_message(text, sender_key=sender, group_name=group_name, farm_id=farm.id)
    return jsonify(res), 200


def _history_sender_keys(explicit_sender: str, farm_id: int) -> list[str]:
    if explicit_sender:
        return [explicit_sender]
    keys = ["group_default"]
    for b in FarmTelegramBinding.query.filter_by(farm_id=farm_id).all():
        if b.chat_id:
            keys.append(f"tg:{b.chat_id}")
    settings = get_whatsapp_settings(farm_id=farm_id)
    tg_id = (settings.get("telegram_chat_id") or "").strip()
    if tg_id and f"tg:{tg_id}" not in keys:
        keys.append(f"tg:{tg_id}")
    return keys


@whatsapp_bp.route("/api/whatsapp/history", methods=["GET"])
def get_whatsapp_history():
    """Çiftliğe ait bot mesaj geçmişini ve aktif eksik-bilgi oturumunu döndürür."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    explicit_sender = (request.args.get("sender") or "").strip()
    keys = _history_sender_keys(explicit_sender, farm.id)
    logs = (
        WhatsAppMessageLog.query.filter(
            WhatsAppMessageLog.farm_id == farm.id,
            WhatsAppMessageLog.sender_key.in_(keys),
        )
        .order_by(WhatsAppMessageLog.id.asc())
        .limit(80)
        .all()
    )
    sessions = WhatsAppSession.query.filter(
        WhatsAppSession.farm_id == farm.id,
        WhatsAppSession.sender_key.in_(keys),
    ).all()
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
    """Çiftliğin sohbet geçmişini ve bekleyen oturumu temizler."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    explicit_sender = (request.args.get("sender") or "").strip()
    keys = _history_sender_keys(explicit_sender, farm.id)
    WhatsAppMessageLog.query.filter(
        WhatsAppMessageLog.farm_id == farm.id,
        WhatsAppMessageLog.sender_key.in_(keys),
    ).delete(synchronize_session=False)
    WhatsAppSession.query.filter(
        WhatsAppSession.farm_id == farm.id,
        WhatsAppSession.sender_key.in_(keys),
    ).delete(synchronize_session=False)
    db.session.commit()
    return jsonify({"cleared": True})


@whatsapp_bp.route("/api/whatsapp/config", methods=["GET", "PUT"])
def whatsapp_config():
    """Çiftliğin grup adını ve haftalık/aylık rapor ayarlarını yönetir."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    if request.method == "GET":
        return jsonify(get_whatsapp_settings(farm_id=farm.id))
    data = request.get_json(silent=True) or {}
    return jsonify(save_whatsapp_settings(data, farm_id=farm.id))


@whatsapp_bp.route("/api/whatsapp/report", methods=["GET"])
def get_whatsapp_report():
    """Günlük, haftalık veya aylık çiftlik rapor metni ve paylaşım linki üretir."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    period = (request.args.get("period") or "weekly").strip()
    text = build_whatsapp_report(period, farm_id=farm.id)
    settings = get_whatsapp_settings(farm_id=farm.id)
    phone = "".join(ch for ch in settings["phone_number"] if ch.isdigit())
    wa_link = f"https://wa.me/{phone}?text={quote(text)}" if phone else f"https://wa.me/?text={quote(text)}"
    return jsonify({"period": period, "report_text": text, "wa_link": wa_link})


@whatsapp_bp.route("/api/whatsapp/send-report", methods=["POST"])
def post_whatsapp_report():
    """Raporu çiftlik sohbetine gönderir (loglar) ve Telegram/Cloud API tanımlıysa yollar."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    data = request.get_json(silent=True) or {}
    period = (data.get("period") or "weekly").strip()
    sender = (data.get("sender") or "group_default").strip()
    settings = get_whatsapp_settings(farm_id=farm.id)
    text = build_whatsapp_report(period, farm_id=farm.id)
    db.session.add(
        WhatsAppMessageLog(
            farm_id=farm.id,
            sender_key=sender,
            group_name=settings["group_name"],
            direction="outgoing",
            message_text=text,
            parsed_intent=f"scheduled_report_{period}",
            action_summary=f"{REPORT_NAMES.get(period, REPORT_NAMES['weekly'])} rapor gönderildi",
        )
    )
    db.session.commit()
    sent_wa = _send_via_meta_cloud_api(settings["phone_number"], text)

    chat_ids: list[str] = []
    for b in FarmTelegramBinding.query.filter_by(farm_id=farm.id).all():
        if b.chat_id and b.chat_id not in chat_ids:
            chat_ids.append(b.chat_id)
    cfg_tg = (settings.get("telegram_chat_id") or "").strip()
    if cfg_tg and cfg_tg not in chat_ids:
        chat_ids.append(cfg_tg)

    sent_tg = any(send_telegram_message(cid, text) for cid in chat_ids)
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
    """Telegram bot yapılandırma durumunu döndürür."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    settings = get_whatsapp_settings(farm_id=farm.id)
    token_set = bool(os.environ.get("TELEGRAM_BOT_TOKEN", "").strip())
    webhook_url = f"{_public_https_root()}/api/telegram/webhook"
    return jsonify(
        {
            "token_configured": token_set,
            "chat_id": settings.get("telegram_chat_id", ""),
            "webhook_url": webhook_url,
            "farm_code": farm.code,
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


def _telegram_welcome_text(farm: Farm, base_url: str) -> str:
    panel_url = f"{base_url}/?farm={farm.code}"
    animal_count = Animal.query.filter_by(farm_id=farm.id).count()
    return (
        f"🐄 *Akıllı Sürü Takip Asistanı*\n"
        f"• Çiftlik Kodunuz: `{farm.code}` ({animal_count} hayvan)\n"
        f"• Web Paneliniz: {panel_url}\n\n"
        f"*Başlamak için doğrudan buraya yazabilirsiniz:*\n"
        f"• Hayvan Ekle: `Yeni inek Sarıkız TR-35-001421 Holstein`\n"
        f"• Günlük Süt: `Sabah 60 akşam 55 litre süt`\n"
        f"• Doğum: `Sarıkız doğum yaptı` *(eksikleri sorarım)*\n"
        f"• Yem: `Yonca 500 kg geldi`\n"
        f"• Sağlık: `Sarıkız mastitis 5 gün arınma`\n"
        f"• Rapor: `Haftalık rapor` · Örnek sürü yüklemek için: `/ornek`\n"
        f"• Başka telefonu/grubu aynı çiftliğe bağlamak için: `BAGLAN {farm.code}`"
    )


@whatsapp_bp.route("/api/telegram/webhook", methods=["POST"])
def receive_telegram_webhook():
    """Telegram Bot API Update webhook'unu çoklu çiftlik (müşteri) izolasyonuyla işler."""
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

    chat_title = (chat.get("title") or "").strip()
    base_url = _public_https_root()
    clean_cmd = re.sub(r"^/([a-z0-9_]+)(?:@[a-z0-9_]+)?", r"/\1", text.strip(), flags=re.I)

    # 1. Mevcut bir çiftliğe bağlanma komutu: BAGLAN CIFTLIK-1234 veya /baglan DEMO
    m_link = re.match(r"^(?:/?baglan|bağlan)\s+([A-Za-z0-9_-]+)$", clean_cmd, flags=re.I)
    if m_link:
        target_code = m_link.group(1).strip().upper()
        target_farm = Farm.query.filter_by(code=target_code).first()
        if not target_farm:
            reply = f"❌ `{target_code}` kodlu bir çiftlik bulunamadı. Kodu kontrol edip tekrar deneyin."
            send_telegram_message(chat_id, reply)
            return jsonify({"ok": True, "intent": "farm_link_not_found"}), 200

        bind_telegram_chat_to_farm(str(chat_id), target_farm, chat_title)
        remember_telegram_chat_id(str(chat_id), farm_id=target_farm.id)
        WhatsAppSession.query.filter_by(farm_id=target_farm.id, sender_key=f"tg:{chat_id}").delete()
        db.session.commit()
        reply = (
            f"✅ *Bu sohbet `{target_farm.code}` çiftliğine bağlandı!*\n"
            f"• Web Paneliniz: {base_url}/?farm={target_farm.code}\n"
            f"Artık buradan yazdığınız tüm kayıtlar bu çiftliğe işlenecektir."
        )
        send_telegram_message(chat_id, reply)
        return jsonify({"ok": True, "intent": "farm_linked", "farm_code": target_farm.code}), 200

    # 2. Sohbete özel çiftliği bul veya yeni BOŞ çiftlik aç
    farm, is_new_farm = get_or_create_farm_for_telegram_chat(str(chat_id), chat_title)
    settings = get_whatsapp_settings(farm_id=farm.id)
    group_name = chat_title or settings["group_name"] or farm.name
    remember_telegram_chat_id(str(chat_id), farm_id=farm.id)

    # 3. /start komutu -> Çiftlik kodu ve özel panel linki
    if re.match(r"^/start\b", clean_cmd, flags=re.I):
        reply = _telegram_welcome_text(farm, base_url)
        send_telegram_message(chat_id, reply)
        return jsonify({"ok": True, "intent": "start", "farm_code": farm.code, "is_new_farm": is_new_farm}), 200

    # 4. /ornek -> Öğrenmek isteyen boş çiftliğe örnek hayvanları yükle
    if re.match(r"^/(?:ornek|örnek|demo)\b", clean_cmd, flags=re.I):
        if Animal.query.filter_by(farm_id=farm.id).count() > 0:
            reply = (
                f"ℹ️ Çiftliğinizde (`{farm.code}`) zaten kayıtlı hayvanlar var.\n"
                f"Sıfırlayıp temiz başlamak isterseniz `/sifirla_ciftlik` yazabilirsiniz."
            )
            send_telegram_message(chat_id, reply)
            return jsonify({"ok": True, "intent": "sample_already_has_data"}), 200
        seed_database_if_empty(force=True, farm_id=farm.id)
        cnt = Animal.query.filter_by(farm_id=farm.id).count()
        reply = (
            f"🎓 *Öğrenme Modu: {cnt} örnek hayvan yüklendi!*\n"
            f"• Web Paneli: {base_url}/?farm={farm.code}\n"
            f"Denemeyi bitirip kendi gerçek sürünüze temiz başlamak istediğinizde `/sifirla_ciftlik` yazabilirsiniz."
        )
        send_telegram_message(chat_id, reply)
        return jsonify({"ok": True, "intent": "sample_loaded", "farm_code": farm.code}), 200

    # 5. /sifirla_ciftlik -> Öğrenme verilerini temizleyip gerçek sürüyü boş başlatma
    if re.match(r"^/sifirla_ciftlik\b", clean_cmd, flags=re.I):
        if farm.code == DEMO_FARM_CODE:
            send_telegram_message(chat_id, "⚠️ Ortak DEMO çiftliği sıfırlanamaz.")
            return jsonify({"ok": True, "intent": "reset_blocked_demo"}), 200
        Animal.query.filter_by(farm_id=farm.id).delete()
        MilkRecord.query.filter_by(farm_id=farm.id).delete()
        FeedInventory.query.filter_by(farm_id=farm.id).delete()
        AppSetting.query.filter_by(farm_id=farm.id).delete()
        WhatsAppSession.query.filter_by(farm_id=farm.id).delete()
        WhatsAppMessageLog.query.filter_by(farm_id=farm.id).delete()
        db.session.commit()
        remember_telegram_chat_id(str(chat_id), farm_id=farm.id)
        send_telegram_message(
            chat_id,
            f"🧹 *`{farm.code}` çiftliği sıfırlandı!* Artık `Yeni inek ...` yazarak kendi sürünüzü ekleyebilirsiniz.",
        )
        return jsonify({"ok": True, "intent": "farm_reset", "farm_code": farm.code}), 200

    # 6. Standart doğal dil asistanını çiftliğe özel çalıştır
    res = process_whatsapp_message(
        text,
        sender_key=f"tg:{chat_id}",
        group_name=group_name,
        farm_id=farm.id,
    )
    reply_text = res["reply"]
    if is_new_farm:
        reply_text = (
            f"🆕 *Size özel çiftlik açıldı:* `{farm.code}`\n"
            f"🔗 Web Paneli: {base_url}/?farm={farm.code}\n\n"
            + reply_text
        )

    sent = send_telegram_message(chat_id, reply_text)
    return (
        jsonify(
            {
                "ok": True,
                "processed": True,
                "telegram_sent": sent,
                "farm_code": farm.code,
                "intent": res.get("intent"),
                "data_changed": res.get("data_changed", False),
            }
        ),
        200,
    )
