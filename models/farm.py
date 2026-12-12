"""Çoklu çiftlik (müşteri izolasyonu) ve Telegram sohbet eşleme modelleri."""

from datetime import datetime, timezone
from models import db


class Farm(db.Model):
    """Her müşterinin (çiftliğin) birbirinden izole sürü alanı."""

    __tablename__ = "farms"

    id = db.Column(db.Integer, primary_key=True)
    code = db.Column(db.String(32), unique=True, nullable=False, index=True)
    name = db.Column(db.String(120), nullable=False, default="Çiftliğim")
    is_demo = db.Column(db.Boolean, nullable=False, default=False)
    created_at = db.Column(
        db.DateTime, nullable=False, default=lambda: datetime.now(timezone.utc)
    )

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "code": self.code,
            "name": self.name,
            "is_demo": self.is_demo,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


class FarmTelegramBinding(db.Model):
    """Telegram kullanıcı/grup chat_id'si ile çiftlik eşleştirmesi."""

    __tablename__ = "farm_telegram_bindings"

    id = db.Column(db.Integer, primary_key=True)
    chat_id = db.Column(db.String(64), unique=True, nullable=False, index=True)
    farm_id = db.Column(
        db.Integer,
        db.ForeignKey("farms.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    chat_title = db.Column(db.String(120), nullable=True)
    created_at = db.Column(
        db.DateTime, nullable=False, default=lambda: datetime.now(timezone.utc)
    )

    farm = db.relationship("Farm")
