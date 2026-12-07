"""Sağlık, aşı ve ilaç arınma süresi (health_records) modeli."""

from datetime import date
from models import db

HEALTH_RECORD_TYPES = ("Aşı", "Tedavi/İlaç", "Muayene")


class HealthRecord(db.Model):
    """Hayvan sağlık, aşı, tedavi ve süt/et arınma kilidi kayıtları."""

    __tablename__ = "health_records"

    id = db.Column(db.Integer, primary_key=True)
    animal_id = db.Column(
        db.Integer,
        db.ForeignKey("animals.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    record_type = db.Column(db.String(32), nullable=False, default="Tedavi/İlaç")
    treatment_name = db.Column(db.String(120), nullable=False)
    treatment_date = db.Column(db.Date, nullable=False, index=True)
    withdrawal_days = db.Column(db.Integer, nullable=False, default=0)
    withdrawal_end_date = db.Column(db.Date, nullable=True, index=True)
    lesion_photo_path = db.Column(db.String(255), nullable=True)
    notes = db.Column(db.Text, nullable=True)

    animal = db.relationship("Animal", back_populates="health_records")

    def is_withdrawal_active(self, ref_date: date | None = None) -> bool:
        """Belirtilen tarihte arınma süresi kilidinin aktif olup olmadığını döndürür."""
        if not self.withdrawal_end_date or (self.withdrawal_days or 0) <= 0:
            return False
        today = ref_date or date.today()
        return today <= self.withdrawal_end_date

    def remaining_withdrawal_days(self, ref_date: date | None = None) -> int:
        """Arınma bitişine kalan gün sayısı (kilit aktif değilse 0)."""
        if not self.is_withdrawal_active(ref_date):
            return 0
        today = ref_date or date.today()
        # Bugünün tarihi bitiş tarihine eşitse son gün (1 gün dahil sayılır veya 0 fark)
        delta = (self.withdrawal_end_date - today).days
        return max(1, delta + 1)

    def to_dict(self, ref_date: date | None = None) -> dict:
        """Sağlık kaydını arınma kilidi durumuyla birlikte sözlüğe çevirir."""
        active = self.is_withdrawal_active(ref_date)
        remaining = self.remaining_withdrawal_days(ref_date)
        return {
            "id": self.id,
            "animal_id": self.animal_id,
            "animal_ear_tag": self.animal.ear_tag if self.animal else "",
            "animal_name": (self.animal.name or "") if self.animal else "",
            "record_type": self.record_type,
            "treatment_name": self.treatment_name,
            "treatment_date": (
                self.treatment_date.isoformat() if self.treatment_date else None
            ),
            "withdrawal_days": self.withdrawal_days,
            "withdrawal_end_date": (
                self.withdrawal_end_date.isoformat()
                if self.withdrawal_end_date
                else None
            ),
            "is_withdrawal_active": active,
            "remaining_withdrawal_days": remaining,
            "lesion_photo_path": self.lesion_photo_path or "",
            "notes": self.notes or "",
        }
