"""Hayvan (animals) veritabanı modeli."""

from calendar import monthrange
from datetime import date, datetime, timezone
from models import db

ANIMAL_STATUSES = ("Otomatik", "Dana", "Sağmal", "Kuru", "Gebe", "Düve", "Buzağı", "Besi")
ANIMAL_GENDERS = ("Dişi", "Erkek")
SCORE_STATUSES = ("Yeşil", "Sarı", "Kırmızı")


class Animal(db.Model):
    """İşletmedeki her büyükbaş hayvanın temel kimlik ve profil kaydı."""

    __tablename__ = "animals"
    __table_args__ = (
        db.UniqueConstraint("farm_id", "ear_tag", name="uq_animal_farm_ear_tag"),
    )

    id = db.Column(db.Integer, primary_key=True)
    farm_id = db.Column(
        db.Integer,
        db.ForeignKey("farms.id", ondelete="CASCADE"),
        nullable=False,
        default=1,
        index=True,
    )
    ear_tag = db.Column(db.String(64), nullable=False, index=True)
    name = db.Column(db.String(80), nullable=True)
    breed = db.Column(db.String(60), nullable=False, default="Holstein")
    gender = db.Column(db.String(16), nullable=False, default="Dişi")
    birth_date = db.Column(db.Date, nullable=False)
    status = db.Column(db.String(24), nullable=False, default="Sağmal", index=True)
    mother_ear_tag = db.Column(db.String(64), nullable=True)
    father_ear_tag = db.Column(db.String(64), nullable=True)
    head_photo_path = db.Column(db.String(255), nullable=True)
    side_photo_path = db.Column(db.String(255), nullable=True)
    qr_code_data = db.Column(db.String(255), nullable=False)
    score_status = db.Column(db.String(16), nullable=False, default="Yeşil")
    created_at = db.Column(
        db.DateTime, nullable=False, default=lambda: datetime.now(timezone.utc)
    )

    reproduction_events = db.relationship(
        "ReproductionEvent",
        back_populates="animal",
        cascade="all, delete-orphan",
        order_by="ReproductionEvent.event_date.desc(), ReproductionEvent.id.desc()",
    )
    automated_tasks = db.relationship(
        "AutomatedTask",
        back_populates="animal",
        cascade="all, delete-orphan",
        order_by="AutomatedTask.due_date.asc(), AutomatedTask.id.asc()",
    )
    milk_records = db.relationship(
        "MilkRecord",
        back_populates="animal",
        cascade="all, delete-orphan",
        order_by="MilkRecord.record_date.desc()",
    )
    health_records = db.relationship(
        "HealthRecord",
        back_populates="animal",
        cascade="all, delete-orphan",
        order_by="HealthRecord.treatment_date.desc(), HealthRecord.id.desc()",
    )

    @property
    def age_months(self) -> int:
        """Doğum tarihine göre hayvanın yaklaşık ay cinsinden yaşını döndürür."""
        return self.months_on(date.today())

    def months_on(self, today):
        months = (today.year - self.birth_date.year) * 12 + (
            today.month - self.birth_date.month
        )
        if today.day < min(self.birth_date.day, monthrange(today.year, today.month)[1]):
            months -= 1
        return max(0, months)

    def group_on(self, today):
        """Kayıtlı işletme durumunu koruyarak sürüde tek gruba yerleştir."""
        if self.status in ("Sağmal", "Kuru"):
            return self.status
        if self.gender == "Dişi" and any(
            e.event_type == "Doğum" and e.event_date <= today
            for e in self.reproduction_events
        ):
            return "İnek"
        months = self.months_on(today)
        if months < 6:
            return "Buzağı"
        if months < 12:
            return "Dana"
        return "Düve" if self.gender == "Dişi" else "Tosun"

    @property
    def pregnant(self):
        for event in self.reproduction_events:
            if event.event_date > date.today():
                continue
            if event.event_type == "Doğum":
                return False
            if event.event_type == "Gebelik Muayenesi" and event.result in ("Gebe", "Boş"):
                return event.result == "Gebe"
        return self.status == "Gebe"

    def matches_group(self, group):
        if group == "Besi":
            return self.status == "Besi"
        return self.pregnant if group == "Gebe" else self.group_on(date.today()) == group

    @property
    def age_label(self) -> str:
        """Okunabilir yaş etiketi (1 ay altı için 'X günlük', üstü için ay/yıl)."""
        months = self.age_months
        if months == 0:
            days = max(0, (date.today() - self.birth_date).days)
            return f"{days} günlük"
        years, rem_months = divmod(months, 12)
        if years == 0:
            return f"{rem_months} aylık"
        if rem_months == 0:
            return f"{years} yaş"
        return f"{years} yaş {rem_months} ay"

    def to_dict(self, include_relations: bool = False) -> dict:
        """Modeli API yanıtı için sözlüğe dönüştürür."""
        data = {
            "id": self.id,
            "ear_tag": self.ear_tag,
            "name": self.name or "",
            "breed": self.breed,
            "gender": self.gender,
            "birth_date": self.birth_date.isoformat() if self.birth_date else None,
            "age_months": self.age_months,
            "age_label": self.age_label,
            "status": self.status,
            "herd_group": self.group_on(date.today()),
            "pregnant": self.pregnant,
            "mother_ear_tag": self.mother_ear_tag or "",
            "father_ear_tag": self.father_ear_tag or "",
            "head_photo_path": self.head_photo_path or "",
            "side_photo_path": self.side_photo_path or "",
            "qr_code_data": self.qr_code_data,
            "score_status": self.score_status,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }
        if include_relations:
            data["reproduction_events"] = [
                e.to_dict() for e in self.reproduction_events
            ]
            data["automated_tasks"] = [t.to_dict() for t in self.automated_tasks]
            data["health_records"] = [h.to_dict() for h in self.health_records]
            data["milk_records"] = [m.to_dict() for m in self.milk_records]
        return data
