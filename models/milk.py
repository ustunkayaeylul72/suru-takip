"""Günlük süt kayıtları (milk_records) modeli."""

from models import db

MILK_RECORD_SCOPES = ("Sürü Tank Toplamı", "Bireysel")


class MilkRecord(db.Model):
    """Sürü tankı toplamı veya bireysel hayvan süt verimi kayıtları."""

    __tablename__ = "milk_records"

    id = db.Column(db.Integer, primary_key=True)
    farm_id = db.Column(
        db.Integer,
        db.ForeignKey("farms.id", ondelete="CASCADE"),
        nullable=False,
        default=1,
        index=True,
    )
    record_date = db.Column(db.Date, nullable=False, index=True)
    record_scope = db.Column(
        db.String(32), nullable=False, default="Sürü Tank Toplamı", index=True
    )
    animal_id = db.Column(
        db.Integer,
        db.ForeignKey("animals.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    morning_liters = db.Column(db.Float, nullable=False, default=0.0)
    evening_liters = db.Column(db.Float, nullable=False, default=0.0)
    total_liters = db.Column(db.Float, nullable=False, default=0.0)
    active_milking_count = db.Column(db.Integer, nullable=True)
    avg_per_animal = db.Column(db.Float, nullable=False, default=0.0)

    animal = db.relationship("Animal", back_populates="milk_records")

    def to_dict(self) -> dict:
        """Süt kaydını JSON uyumlu sözlüğe dönüştürür."""
        return {
            "id": self.id,
            "record_date": self.record_date.isoformat() if self.record_date else None,
            "record_scope": self.record_scope,
            "animal_id": self.animal_id,
            "animal_ear_tag": self.animal.ear_tag if self.animal else None,
            "morning_liters": round(self.morning_liters or 0.0, 2),
            "evening_liters": round(self.evening_liters or 0.0, 2),
            "total_liters": round(self.total_liters or 0.0, 2),
            "active_milking_count": self.active_milking_count,
            "avg_per_animal": round(self.avg_per_animal or 0.0, 2),
        }
