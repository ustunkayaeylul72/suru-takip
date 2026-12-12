"""Çoklu çiftlik (tenant) çözümleme, kod üretimi ve şema geçiş yardımcıları."""

from __future__ import annotations

import random
import string

from flask import has_request_context, request
from sqlalchemy import inspect, text

from models import Farm, FarmTelegramBinding, db

DEMO_FARM_CODE = "DEMO"


def get_or_create_demo_farm() -> Farm:
    """Varsayılan örnek/demo çiftlik kaydını döndürür (yoksa oluşturur)."""
    farm = Farm.query.filter_by(code=DEMO_FARM_CODE).first()
    if not farm:
        farm = Farm(
            code=DEMO_FARM_CODE,
            name="Örnek Çiftlik (Demo)",
            is_demo=True,
        )
        db.session.add(farm)
        db.session.commit()
    return farm


def generate_unique_farm_code() -> str:
    """Kullanıcının kolayca okuyup paylaşabileceği benzersiz CIFTLIK-XXXX kodu üretir."""
    for _ in range(30):
        digits = "".join(random.choices(string.digits, k=4))
        candidate = f"CIFTLIK-{digits}"
        if not Farm.query.filter_by(code=candidate).first():
            return candidate
    suffix = "".join(random.choices(string.ascii_uppercase + string.digits, k=6))
    return f"CIFTLIK-{suffix}"


def create_farm(name: str = "", is_demo: bool = False) -> Farm:
    """Tamamen izole yeni bir boş çiftlik oluşturur."""
    code = generate_unique_farm_code()
    clean_name = (name or "").strip() or f"Çiftlik ({code})"
    farm = Farm(code=code, name=clean_name, is_demo=is_demo)
    db.session.add(farm)
    db.session.commit()
    return farm


def get_explicit_farm_code() -> str:
    """İstek başlığı veya sorgu parametresindeki açık çiftlik kodunu okur."""
    if not has_request_context():
        return ""
    header_code = (request.headers.get("X-Farm-Code") or "").strip().upper()
    if header_code:
        return header_code
    query_code = (request.args.get("farm") or request.args.get("farm_code") or "").strip().upper()
    if query_code:
        return query_code
    return ""


def resolve_request_farm() -> Farm | None:
    """Mevcut HTTP isteğine ait çiftliği döndürür; açık kod geçersizse None döner."""
    code = get_explicit_farm_code()
    if code:
        return Farm.query.filter_by(code=code).first()
    return get_or_create_demo_farm()


def resolve_farm_id(farm_id: int | None = None) -> int:
    """Servis katmanı fonksiyonları için geçerli farm_id çözümler."""
    if farm_id is not None:
        return int(farm_id)
    if has_request_context():
        farm = resolve_request_farm()
        if farm is not None:
            return farm.id
    return get_or_create_demo_farm().id


def get_or_create_farm_for_telegram_chat(chat_id: str, chat_title: str = "") -> tuple[Farm, bool]:
    """Telegram sohbeti için bağlı çiftliği bulur; yoksa yeni BOŞ çiftlik açıp bağlar."""
    clean_chat = str(chat_id).strip()
    binding = FarmTelegramBinding.query.filter_by(chat_id=clean_chat).first()
    if binding and binding.farm:
        if chat_title and binding.chat_title != chat_title:
            binding.chat_title = chat_title[:120]
            db.session.commit()
        return binding.farm, False

    farm = create_farm(name=chat_title or "")
    binding = FarmTelegramBinding(
        chat_id=clean_chat,
        farm_id=farm.id,
        chat_title=(chat_title or "")[:120] or None,
    )
    db.session.add(binding)
    db.session.commit()
    return farm, True


def bind_telegram_chat_to_farm(chat_id: str, farm: Farm, chat_title: str = "") -> FarmTelegramBinding:
    """Mevcut bir Telegram sohbetini/grubunu belirtilen çiftliğe bağlar."""
    clean_chat = str(chat_id).strip()
    binding = FarmTelegramBinding.query.filter_by(chat_id=clean_chat).first()
    if binding:
        binding.farm_id = farm.id
        if chat_title:
            binding.chat_title = chat_title[:120]
    else:
        binding = FarmTelegramBinding(
            chat_id=clean_chat,
            farm_id=farm.id,
            chat_title=(chat_title or "")[:120] or None,
        )
        db.session.add(binding)
    db.session.commit()
    return binding


def ensure_multi_farm_schema() -> None:
    """Mevcut tek kiracılı SQLite/PostgreSQL tablolarını güvenli biçimde farm_id ile yükseltir."""
    demo_farm = get_or_create_demo_farm()
    inspector = inspect(db.engine)
    existing_tables = set(inspector.get_table_names())

    # 1. Basit farm_id kolonu eklenecek tablolar
    for table_name in ("animals", "milk_records", "feed_inventory", "whatsapp_sessions", "whatsapp_message_logs"):
        if table_name not in existing_tables:
            continue
        cols = {c["name"] for c in inspector.get_columns(table_name)}
        if "farm_id" not in cols:
            db.session.execute(
                text(f"ALTER TABLE {table_name} ADD COLUMN farm_id INTEGER NOT NULL DEFAULT {demo_farm.id}")
            )
            db.session.commit()

    # 2. app_settings tablosu PK'si key -> id + farm_id'ye taşındıysa yükselt
    if "app_settings" in existing_tables:
        cols = {c["name"] for c in inspector.get_columns("app_settings")}
        if "farm_id" not in cols:
            old_rows = db.session.execute(text("SELECT key, value FROM app_settings")).fetchall()
            db.session.execute(text("DROP TABLE app_settings"))
            db.session.commit()
            db.create_all()
            for key_val, val in old_rows:
                db.session.execute(
                    text("INSERT INTO app_settings (farm_id, key, value) VALUES (:fid, :k, :v)"),
                    {"fid": demo_farm.id, "k": key_val, "v": val},
                )
            db.session.commit()
