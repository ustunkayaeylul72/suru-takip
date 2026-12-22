"""Sağlık, aşı, süt arınma kilidi ve toplu işlem modu rotaları."""

from datetime import date

from flask import Blueprint, jsonify, request

from models import Animal, HealthRecord, db
from services.farm_service import resolve_request_farm
from services.media_service import parse_iso_date, save_optimized_image
from services.rules_engine import (
    compute_withdrawal_end_date,
    get_all_active_withdrawals,
    recalculate_animal_score,
)

health_bp = Blueprint("health", __name__)


@health_bp.route("/api/health", methods=["GET"])
def list_health_records():
    """Sağlık kayıtlarını veya aktif arınma kilidindeki hayvanları döndürür."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404

    if request.args.get("active_withdrawals") == "true":
        return jsonify(get_all_active_withdrawals(farm_id=farm.id))

    animal_id = request.args.get("animal_id", type=int)
    query = HealthRecord.query.join(Animal).filter(Animal.farm_id == farm.id)
    if animal_id:
        query = query.filter(HealthRecord.animal_id == animal_id)
    records = query.order_by(
        HealthRecord.treatment_date.desc(), HealthRecord.id.desc()
    ).all()
    return jsonify([r.to_dict() for r in records])


@health_bp.route("/api/health", methods=["POST"])
def create_health_record():
    """Bireysel sağlık/aşı/tedavi kaydı ekler ve arınma bitiş tarihini hesaplar."""
    farm = resolve_request_farm()
    data = request.form.to_dict() if request.form else (request.get_json(silent=True) or {})
    animal_id = data.get("animal_id")
    animal = db.session.get(Animal, int(animal_id)) if animal_id else None
    if not animal or (farm and animal.farm_id != farm.id):
        return jsonify({"error": "Hayvan bulunamadı."}), 404

    treatment_name = (data.get("treatment_name") or "").strip()
    if not treatment_name:
        return jsonify({"error": "İlaç / işlem adı zorunludur."}), 400

    treatment_date = parse_iso_date(data.get("treatment_date"), default=date.today())
    withdrawal_days = int(data.get("withdrawal_days") or 0)
    withdrawal_end = compute_withdrawal_end_date(treatment_date, withdrawal_days)

    lesion_path = None
    if "lesion_photo" in request.files and request.files["lesion_photo"].filename:
        lesion_path = save_optimized_image(
            request.files["lesion_photo"],
            prefix=f"lesion_{animal.ear_tag}",
            stamp_date=treatment_date.isoformat(),
        )

    record = HealthRecord(
        animal_id=animal.id,
        record_type=(data.get("record_type") or "Tedavi/İlaç").strip(),
        treatment_name=treatment_name,
        treatment_date=treatment_date,
        withdrawal_days=max(0, withdrawal_days),
        withdrawal_end_date=withdrawal_end,
        lesion_photo_path=lesion_path,
        notes=(data.get("notes") or "").strip() or None,
    )
    db.session.add(record)
    db.session.flush()
    recalculate_animal_score(animal)
    db.session.commit()

    return (
        jsonify(
            {
                "record": record.to_dict(),
                "animal_score": animal.score_status,
            }
        ),
        201,
    )


@health_bp.route("/api/health/bulk", methods=["POST"])
def bulk_create_health_records():
    """Toplu İşlem Modu: Statüye veya seçili küpelere tek seferde aşı/tedavi uygular."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404

    data = request.get_json(silent=True) or {}
    treatment_name = (data.get("treatment_name") or "").strip()
    if not treatment_name:
        return jsonify({"error": "İlaç / aşı adı zorunludur."}), 400

    target_status = (data.get("target_status") or "").strip()
    animal_ids = data.get("animal_ids") or []
    if animal_ids:
        animals = Animal.query.filter(Animal.farm_id == farm.id, Animal.id.in_(animal_ids)).all()
    elif target_status and target_status != "Tümü":
        animals = [a for a in Animal.query.filter_by(farm_id=farm.id) if a.matches_group(target_status)]
    else:
        animals = Animal.query.filter_by(farm_id=farm.id).all()

    if not animals:
        return jsonify({"error": "Seçilen kritere uygun hayvan bulunamadı."}), 400

    record_type = (data.get("record_type") or "Aşı").strip()
    treatment_date = parse_iso_date(data.get("treatment_date"), default=date.today())
    withdrawal_days = max(0, int(data.get("withdrawal_days") or 0))
    withdrawal_end = compute_withdrawal_end_date(treatment_date, withdrawal_days)
    notes = (data.get("notes") or "").strip() or None

    created = []
    for animal in animals:
        rec = HealthRecord(
            animal_id=animal.id,
            record_type=record_type,
            treatment_name=treatment_name,
            treatment_date=treatment_date,
            withdrawal_days=withdrawal_days,
            withdrawal_end_date=withdrawal_end,
            notes=notes,
        )
        db.session.add(rec)
        created.append(rec)

    db.session.flush()
    for animal in animals:
        recalculate_animal_score(animal)
    db.session.commit()

    return (
        jsonify(
            {
                "created_count": len(created),
                "animals_affected": [a.ear_tag for a in animals],
                "withdrawal_end_date": (
                    withdrawal_end.isoformat() if withdrawal_end else None
                ),
            }
        ),
        201,
    )


@health_bp.route("/api/health/<int:record_id>", methods=["DELETE"])
def delete_health_record(record_id: int):
    """Sağlık kaydını siler ve hayvan karne puanını günceller."""
    farm = resolve_request_farm()
    rec = db.session.get(HealthRecord, record_id)
    if not rec or (farm and rec.animal and rec.animal.farm_id != farm.id):
        return jsonify({"error": "Sağlık kaydı bulunamadı."}), 404
    animal = rec.animal
    db.session.delete(rec)
    db.session.flush()
    if animal:
        recalculate_animal_score(animal)
    db.session.commit()
    return jsonify({"deleted": True, "id": record_id})
