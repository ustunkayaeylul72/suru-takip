"""Otomatik görev ve hatırlatıcı zinciri (automated_tasks) modeli."""

from models import db

TASK_TYPES = (
    "21. Gün Kızgınlık Kontrolü",
    "Gebelik Muayenesi",
    "Kuruya Çıkarma",
    "Doğum Bölmesi Hazırlığı",
    "Tahmini Doğum",
    "Kolostrum İlk 2 Saat",
    "Boynuz Köreltme",
    "Sütten Kesme",
    "İlk Tohumlama Hedefi",
)


class AutomatedTask(db.Model):
    """Tohumlama ve doğum olaylarından otomatik üretilen biyolojik görevler."""

    __tablename__ = "automated_tasks"

    id = db.Column(db.Integer, primary_key=True)
    animal_id = db.Column(
        db.Integer,
        db.ForeignKey("animals.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    task_type = db.Column(db.String(64), nullable=False)
    due_date = db.Column(db.Date, nullable=False, index=True)
    is_completed = db.Column(db.Boolean, nullable=False, default=False, index=True)
    source_event_id = db.Column(
        db.Integer,
        db.ForeignKey("reproduction_events.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )

    animal = db.relationship("Animal", back_populates="automated_tasks")
    source_event = db.relationship(
        "ReproductionEvent", back_populates="generated_tasks"
    )

    def to_dict(self) -> dict:
        """Görev kaydını hayvan bilgisiyle birlikte sözlüğe dönüştürür."""
        return {
            "id": self.id,
            "animal_id": self.animal_id,
            "animal_ear_tag": self.animal.ear_tag if self.animal else "",
            "animal_name": (self.animal.name or "") if self.animal else "",
            "animal_status": self.animal.status if self.animal else "",
            "task_type": self.task_type,
            "due_date": self.due_date.isoformat() if self.due_date else None,
            "is_completed": self.is_completed,
            "source_event_id": self.source_event_id,
        }
