"""Uygulama yapılandırma ayarları.

Geliştirme ortamında varsayılan olarak SQLite kullanır; üretimde
`DATABASE_URL` ortam değişkeni ile PostgreSQL bağlantısına sorunsuz geçiş yapar.
"""

import os
import re
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

BASE_DIR = Path(__file__).resolve().parent


def _resolve_database_uri(raw_env: str | None = None) -> str:
    """Veritabanı URI'sini çözümler (SQLite veya Neon/bulut PostgreSQL uyumlu)."""
    raw = (raw_env if raw_env is not None else os.environ.get("DATABASE_URL", "")).strip()
    if raw:
        # Kullanıcı yanlışlıkla "psql 'postgresql://...'" veya "DATABASE_URL=..." yapıştırdıysa ayıkla
        m = re.search(r"(postgres(?:ql)?://[^\s'\"`]+)", raw, flags=re.I)
        url = m.group(1) if m else raw.strip('"').strip("'").strip("`")
        if url.lower().startswith("postgres://"):
            url = "postgresql://" + url[len("postgres://") :]

        # psycopg2-binary (libpq) Neon'un channel_binding parametresini desteklemez; sslmode korunarak temizlenir
        if url.lower().startswith("postgresql"):
            parts = urlsplit(url)
            filtered_qs = [
                (k, v)
                for k, v in parse_qsl(parts.query, keep_blank_values=True)
                if k.lower() != "channel_binding"
            ]
            url = urlunsplit(
                (parts.scheme, parts.netloc, parts.path, urlencode(filtered_qs), parts.fragment)
            )
        return url

    db_path = BASE_DIR / "instance" / "suru_takibi.db"
    db_path.parent.mkdir(parents=True, exist_ok=True)
    return f"sqlite:///{db_path.as_posix()}"


class Config:
    """Temel Flask ve iş kuralı yapılandırması."""

    SECRET_KEY = os.environ.get("SECRET_KEY", "suru-takibi-mvp-gizli-anahtar-2026")
    SQLALCHEMY_DATABASE_URI = _resolve_database_uri()
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    MAX_CONTENT_LENGTH = 8 * 1024 * 1024  # 8 MB maksimum yükleme sınırı

    UPLOAD_FOLDER = str(BASE_DIR / "static" / "uploads")

    # Biyolojik gün ve anomali eşik sabitleri (varsayılan karar destek parametreleri)
    ESTRUS_CHECK_DAYS = 21
    PREGNANCY_CHECK_DAYS = 50
    DRY_OFF_DAYS_FROM_INSEMINATION = 223  # 283 - 60 gün
    CALVING_PEN_PREP_DAYS_FROM_INSEMINATION = 268  # 283 - 15 gün
    EXPECTED_GESTATION_DAYS = 283

    CALF_COLOSTRUM_DAYS = 0
    CALF_DEHORNING_DAYS = 15
    CALF_WEANING_DAYS = 65
    CALF_FIRST_INSEMINATION_DAYS = 435  # ~14.5 ay

    MILK_DROP_ANOMALY_THRESHOLD_PCT = 8.0  # Son 7 günlük ortalamadan %8+ düşüş
    INDIVIDUAL_LOW_YIELD_THRESHOLD_PCT = 15.0  # Sürü ortalamasının %15 altı -> Sarı karne
    FEED_LOW_STOCK_DAYS_THRESHOLD = 5.0  # 5 gün ve altı yem uyarısı
    DEFAULT_MILK_PRICE_PER_LITER = 17.50  # TL/Litre (kullanıcı arayüzünden değiştirilebilir)
