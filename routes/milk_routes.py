"""Günlük tank sütü ve bireysel süt verimi rotaları."""

from datetime import date, timedelta

from flask import Blueprint, jsonify, request

from models import Animal, MilkRecord, db
from services.farm_service import resolve_request_farm
from services.media_service import parse_iso_date
from services.rules_engine import evaluate_milk_anomaly, recalculate_animal_score

milk_bp = Blueprint("milk", __name__)


@milk_bp.route("/api/milk", methods=["GET"])
def list_milk_records():
    """Süt kayıtlarını ve 14 günlük tank verisi + anomali durumunu döndürür."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404

    scope = (request.args.get("scope") or "").strip()
    animal_id = request.args.get("animal_id", type=int)
    days = request.args.get("days", default=14, type=int)

    query = MilkRecord.query.filter_by(farm_id=farm.id)
    if scope:
        query = query.filter_by(record_scope=scope)
    if animal_id:
        query = query.filter_by(animal_id=animal_id)
    if days and days > 0:
        cutoff = date.today() - timedelta(days=days)
        query = query.filter(MilkRecord.record_date >= cutoff)

    records = query.order_by(MilkRecord.record_date.asc(), MilkRecord.id.asc()).all()
    anomaly = evaluate_milk_anomaly(farm_id=farm.id)
    return jsonify(
        {
            "records": [r.to_dict() for r in records],
            "anomaly": anomaly,
        }
    )


@milk_bp.route("/api/milk", methods=["POST"])
def create_milk_record():
    """Günlük tank sütü veya bireysel ölçüm kaydeder."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404

    data = request.get_json(silent=True) or {}
    record_date = parse_iso_date(data.get("record_date"), default=date.today())
    record_scope = (data.get("record_scope") or "Sürü Tank Toplamı").strip()
    animal_id = data.get("animal_id")

    morning = float(data.get("morning_liters") or 0.0)
    evening = float(data.get("evening_liters") or 0.0)
    provided_total = data.get("total_liters")
    total = (
        float(provided_total)
        if provided_total not in (None, "")
        else round(morning + evening, 2)
    )

    if total < 0 or morning < 0 or evening < 0:
        return jsonify({"error": "Süt miktarları negatif olamaz."}), 400

    if record_scope == "Bireysel":
        indiv_animal = db.session.get(Animal, animal_id) if animal_id else None
        if not indiv_animal or indiv_animal.farm_id != farm.id:
            return jsonify({"error": "Bireysel kayıt için geçerli hayvan seçiniz."}), 400
        active_count = 1
        avg_per_animal = round(total, 2)
    else:
        # Aktif Sağmal statüsündeki hayvan sayısına bölerek hayvan başı ortalamayı kaydet
        active_count = data.get("active_milking_count")
        if active_count is None or active_count == "":
            active_count = Animal.query.filter_by(farm_id=farm.id, status="Sağmal").count()
        else:
            active_count = int(active_count)
        avg_per_animal = (
            round(total / active_count, 2) if active_count > 0 else 0.0
        )

    # Aynı gün ve kapsam için mükerrer tank kaydı yerine güncelleme veya ekleme
    existing = None
    if record_scope == "Sürü Tank Toplamı":
        existing = MilkRecord.query.filter_by(
            farm_id=farm.id, record_date=record_date, record_scope="Sürü Tank Toplamı"
        ).first()

    if existing:
        existing.morning_liters = morning
        existing.evening_liters = evening
        existing.total_liters = total
        existing.active_milking_count = active_count
        existing.avg_per_animal = avg_per_animal
        record = existing
    else:
        record = MilkRecord(
            farm_id=farm.id,
            record_date=record_date,
            record_scope=record_scope,
            animal_id=animal_id if record_scope == "Bireysel" else None,
            morning_liters=morning,
            evening_liters=evening,
            total_liters=total,
            active_milking_count=active_count,
            avg_per_animal=avg_per_animal,
        )
        db.session.add(record)

    db.session.flush()
    if record_scope == "Bireysel" and animal_id:
        animal = db.session.get(Animal, animal_id)
        if animal:
            recalculate_animal_score(animal)

    db.session.commit()
    anomaly = evaluate_milk_anomaly(farm_id=farm.id)
    return (
        jsonify(
            {
                "record": record.to_dict(),
                "anomaly": anomaly,
            }
        ),
        201,
    )


@milk_bp.route("/api/milk/<int:record_id>", methods=["DELETE"])
def delete_milk_record(record_id: int):
    """Süt kaydını siler."""
    farm = resolve_request_farm()
    rec = db.session.get(MilkRecord, record_id)
    if not rec or (farm and rec.farm_id != farm.id):
        return jsonify({"error": "Süt kaydı bulunamadı."}), 404
    db.session.delete(rec)
    db.session.commit()
    return jsonify({"deleted": True, "id": record_id})
