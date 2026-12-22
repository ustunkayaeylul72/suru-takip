"""Yem stok, maliyet takibi (feed_inventory) ve uygulama ayarları modeli."""

from datetime import datetime, timezone
from models import db


class FeedInventory(db.Model):
    """İşletmedeki yem kalemlerinin stok, tüketim ve birim fiyat takibi."""

    __tablename__ = "feed_inventory"
    __table_args__ = (
        db.UniqueConstraint("farm_id", "feed_name", name="uq_feed_farm_name"),
    )

    id = db.Column(db.Integer, primary_key=True)
    farm_id = db.Column(
        db.Integer,
        db.ForeignKey("farms.id", ondelete="CASCADE"),
        nullable=False,
        default=1,
        index=True,
    )
    feed_name = db.Column(db.String(80), nullable=False)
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

    package = db.relationship("FeedPackage", uselist=False, lazy="joined",
                              cascade="all, delete-orphan")

    @property
    def bag_kg(self):
        return self.package.weight if self.package else None

    @bag_kg.setter
    def bag_kg(self, weight):
        if not self.package:
            self.package = FeedPackage()
        self.package.weight = weight

    def to_dict(self) -> dict:
        """Yem stok kaydını günlük maliyetle birlikte sözlüğe dönüştürür."""
        daily_cost = round(
            (self.daily_consumption_kg or 0.0) * (self.unit_price_per_kg or 0.0), 2
        )
        return {
            "id": self.id,
            "feed_name": self.feed_name,
            "bag_kg": self.bag_kg,
            "current_stock_kg": round(self.current_stock_kg or 0.0, 2),
            "daily_consumption_kg": round(self.daily_consumption_kg or 0.0, 2),
            "unit_price_per_kg": round(self.unit_price_per_kg or 0.0, 2),
            "estimated_days_left": round(self.estimated_days_left or 0.0, 1),
            "daily_cost_tl": daily_cost,
            "is_low_stock": (self.estimated_days_left or 0.0) <= 5.0
            and (self.daily_consumption_kg or 0.0) > 0,
            "updated_at": self.updated_at.isoformat() if self.updated_at else None,
        }


class FeedPackage(db.Model):
    __tablename__ = "feed_packages"
    feed_id = db.Column(db.Integer, db.ForeignKey("feed_inventory.id", ondelete="CASCADE"), primary_key=True)
    weight = db.Column(db.Float, nullable=False)


class AppSetting(db.Model):
    """Süt litre fiyatı ve bot ayarları gibi çiftlik bazlı işletme ayarları."""

    __tablename__ = "app_settings"
    __table_args__ = (
        db.UniqueConstraint("farm_id", "key", name="uq_setting_farm_key"),
    )

    id = db.Column(db.Integer, primary_key=True)
    farm_id = db.Column(
        db.Integer,
        db.ForeignKey("farms.id", ondelete="CASCADE"),
        nullable=False,
        default=1,
        index=True,
    )
    key = db.Column(db.String(64), nullable=False, index=True)
    value = db.Column(db.String(255), nullable=False)
