"""Üreme ve doğum kayıtları (reproduction_events) modeli."""

from models import db

REPRODUCTION_EVENT_TYPES = (
    "Tohumlama",
    "Gebelik Muayenesi",
    "Kuruya Çıkarma",
    "Doğum",
    "Kızgınlık",
)
REPRODUCTION_RESULTS = ("Gebe", "Boş", "Beklemede")


class ReproductionEvent(db.Model):
    """Hayvan bazlı tohumlama, gebelik muayenesi, kuruya çıkarma, doğum ve kızgınlık olayları."""

    __tablename__ = "reproduction_events"

    id = db.Column(db.Integer, primary_key=True)
    animal_id = db.Column(
        db.Integer,
        db.ForeignKey("animals.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    event_type = db.Column(db.String(32), nullable=False, index=True)
    event_date = db.Column(db.Date, nullable=False, index=True)
    bull_code = db.Column(db.String(64), nullable=True)
    insemination_count = db.Column(db.Integer, nullable=False, default=1)
    result = db.Column(db.String(24), nullable=False, default="Beklemede")
    notes = db.Column(db.Text, nullable=True)

    animal = db.relationship("Animal", back_populates="reproduction_events")
    generated_tasks = db.relationship(
        "AutomatedTask",
        back_populates="source_event",
        cascade="all, delete-orphan",
    )

    def to_dict(self) -> dict:
        """Üreme kaydını JSON uyumlu sözlüğe çevirir."""
        return {
            "id": self.id,
            "animal_id": self.animal_id,
            "event_type": self.event_type,
            "event_date": self.event_date.isoformat() if self.event_date else None,
            "bull_code": self.bull_code or "",
            "insemination_count": self.insemination_count,
            "result": self.result,
            "notes": self.notes or "",
        }
