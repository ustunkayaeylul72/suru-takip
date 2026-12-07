"""Yem stok, maliyet takibi (feed_inventory) ve uygulama ayarları modeli."""

from datetime import datetime, timezone
from models import db


class FeedInventory(db.Model):
    """İşletmedeki yem kalemlerinin stok, tüketim ve birim fiyat takibi."""

    __tablename__ = "feed_inventory"

    id = db.Column(db.Integer, primary_key=True)
    feed_name = db.Column(db.String(80), nullable=False, unique=True)
    current_stock_kg = db.Column(db.Float, nullable=False, default=0.0)
    daily_consumption_kg = db.Column(db.Float, nullable=False, default=0.0)
    unit_price_per_kg = db.Column(db.Float, nullable=False, default=0.0)
    estimated_days_left = db.Column(db.Float, nullable=False, default=0.0)
    updated_at = db.Column(
        db.DateTime,
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )

    def to_dict(self) -> dict:
        """Yem stok kaydını günlük maliyetle birlikte sözlüğe dönüştürür."""
        daily_cost = round(
            (self.daily_consumption_kg or 0.0) * (self.unit_price_per_kg or 0.0), 2
        )
        return {
            "id": self.id,
            "feed_name": self.feed_name,
            "current_stock_kg": round(self.current_stock_kg or 0.0, 2),
            "daily_consumption_kg": round(self.daily_consumption_kg or 0.0, 2),
            "unit_price_per_kg": round(self.unit_price_per_kg or 0.0, 2),
            "estimated_days_left": round(self.estimated_days_left or 0.0, 1),
            "daily_cost_tl": daily_cost,
            "is_low_stock": (self.estimated_days_left or 0.0) <= 5.0
            and (self.daily_consumption_kg or 0.0) > 0,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class AppSetting(db.Model):
    """Süt litre fiyatı gibi basit işletme ayarları."""

    __tablename__ = "app_settings"

    key = db.Column(db.String(64), primary_key=True)
    value = db.Column(db.String(255), nullable=False)
