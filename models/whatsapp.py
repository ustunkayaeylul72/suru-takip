"""WhatsApp grup oturumu (eksik bilgi tamamlama) ve mesaj geçmişi modelleri."""

from datetime import datetime, timezone
from models import db


class WhatsAppSession(db.Model):
    """Çok turlu WhatsApp konuşmalarında eksik bilgi bekleyen aktif oturum durumu."""

    __tablename__ = "whatsapp_sessions"
    __table_args__ = (
        db.UniqueConstraint("farm_id", "sender_key", name="uq_wa_session_farm_sender"),
    )

    id = db.Column(db.Integer, primary_key=True)
    farm_id = db.Column(
        db.Integer,
        db.ForeignKey("farms.id", ondelete="CASCADE"),
        nullable=False,
        default=1,
        index=True,
    )
    sender_key = db.Column(db.String(120), nullable=False, index=True)
    group_name = db.Column(db.String(120), nullable=False, default="Süt Takibi")
    pending_intent = db.Column(db.String(40), nullable=True)
    missing_field = db.Column(db.String(64), nullable=True)
    pending_payload_json = db.Column(db.Text, nullable=True)
    updated_at = db.Column(
        db.DateTime,
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )


class WhatsAppMessageLog(db.Model):
    """WhatsApp grubundan gelen ve sistemin gönderdiği tüm mesajların kaydı."""

    __tablename__ = "whatsapp_message_logs"

    id = db.Column(db.Integer, primary_key=True)
    farm_id = db.Column(
        db.Integer,
        db.ForeignKey("farms.id", ondelete="CASCADE"),
        nullable=False,
        default=1,
        index=True,
    )
    sender_key = db.Column(db.String(120), nullable=False, index=True)
    group_name = db.Column(db.String(120), nullable=False, default="Süt Takibi")
    direction = db.Column(db.String(16), nullable=False)  # incoming | outgoing
    message_text = db.Column(db.Text, nullable=False)
    parsed_intent = db.Column(db.String(40), nullable=True)
    action_summary = db.Column(db.String(255), nullable=True)
    created_at = db.Column(
        db.DateTime, nullable=False, default=lambda: datetime.now(timezone.utc)
    )

    def to_dict(self) -> dict:
        """Mesaj kaydını JSON sözlüğüne dönüştürür."""
        return {
            "id": self.id,
            "sender_key": self.sender_key,
            "group_name": self.group_name,
            "direction": self.direction,
            "message_text": self.message_text,
            "parsed_intent": self.parsed_intent or "",
            "action_summary": self.action_summary or "",
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
