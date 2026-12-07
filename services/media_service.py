"""Görsel yükleme, sunucu tarafı boyut/sıkıştırma koruması ve tarih damgası yardımcıları."""

from __future__ import annotations

import uuid
from datetime import date, datetime
from pathlib import Path

from flask import current_app
from PIL import Image, ImageDraw, ImageOps


def save_optimized_image(
    file_storage,
    prefix: str = "img",
    stamp_date: str | None = None,
) -> str:
    """Yüklenen görseli maksimum 800x800 px olarak WebP/JPEG biçiminde kaydeder.

    Ön yüzde zaten küçültme yapılır; bu fonksiyon ek sunucu güvenliği ve
    lezyon fotoğraflarına tarih damgası eklenmesi için çalışır.
    """
    upload_dir = Path(current_app.config["UPLOAD_FOLDER"])
    upload_dir.mkdir(parents=True, exist_ok=True)

    image = Image.open(file_storage.stream)
    image = ImageOps.exif_transpose(image)
    if image.mode not in ("RGB", "RGBA"):
        image = image.convert("RGB")
    elif image.mode == "RGBA":
        bg = Image.new("RGB", image.size, (255, 255, 255))
        bg.paste(image, mask=image.split()[3])
        image = bg

    image.thumbnail((800, 800), Image.Resampling.LANCZOS)

    if stamp_date:
        draw = ImageDraw.Draw(image)
        label = f"TARIH: {stamp_date}"
        w, h = image.size
        box_w = min(w - 16, len(label) * 9 + 20)
        draw.rectangle(
            [(10, h - 38), (10 + box_w, h - 10)],
            fill=(17, 24, 39),
        )
        draw.text((18, h - 30), label, fill=(255, 255, 255))

    filename = f"{prefix}_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:8]}.webp"
    out_path = upload_dir / filename
    image.save(out_path, format="WEBP", quality=82, method=4)
    return f"/static/uploads/{filename}"


def parse_iso_date(value: str | None, default: date | None = None) -> date | None:
    """YYYY-AA-GG formatındaki metni `date` nesnesine çevirir."""
    if not value:
        return default
    return date.fromisoformat(value.strip()[:10])
