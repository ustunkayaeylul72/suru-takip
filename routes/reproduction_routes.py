"""Üreme olayları, akrabalı yetiştirme kalkanı ve tek tuşla buzağı oluşturma rotaları."""

from datetime import date

from flask import Blueprint, jsonify, request

from models import Animal, ReproductionEvent, db
from services.farm_service import resolve_request_farm
from services.media_service import parse_iso_date
from services.rules_engine import (
    check_inbreeding_risk,
    create_calf_and_task_chain,
    handle_reproduction_event_side_effects,
    recalculate_animal_score,
)

reproduction_bp = Blueprint("reproduction", __name__)


@reproduction_bp.route("/api/reproduction/check-inbreeding", methods=["POST"])
def api_check_inbreeding():
    """Seçilen boğa/tohum kodu için canlı akrabalık kontrolü yapar."""
    farm = resolve_request_farm()
    data = request.get_json(silent=True) or {}
    animal_id = data.get("animal_id")
    bull_code = data.get("bull_code", "")
    animal = db.session.get(Animal, animal_id) if animal_id else None
    if not animal or (farm and animal.farm_id != farm.id):
        return jsonify({"error": "Hayvan bulunamadı."}), 404
    return jsonify(check_inbreeding_risk(animal, bull_code))


@reproduction_bp.route("/api/reproduction", methods=["POST"])
def create_reproduction_event():
    """Üreme kaydı ekler ve otomatik biyolojik görev zincirini tetikler."""
    farm = resolve_request_farm()
    data = request.get_json(silent=True) or {}
    animal_id = data.get("animal_id")
    event_type = (data.get("event_type") or "").strip()
    event_date = parse_iso_date(data.get("event_date"), default=date.today())

    animal = db.session.get(Animal, animal_id) if animal_id else None
    if not animal or (farm and animal.farm_id != farm.id):
        return jsonify({"error": "Hayvan bulunamadı."}), 404
    if not event_type:
        return jsonify({"error": "Olay türü zorunludur."}), 400

    bull_code = (data.get("bull_code") or "").strip().upper() or None
    confirm_inbreeding = bool(data.get("confirm_inbreeding", False))

    # Kural 3: Tohumlama sırasında akrabalı yetiştirme kontrolü
    if event_type == "Tohumlama" and bull_code and not confirm_inbreeding:
        inbreeding = check_inbreeding_risk(animal, bull_code)
        if inbreeding["has_warning"]:
            return (
                jsonify(
                    {
                        "inbreeding_warning": inbreeding,
                        "requires_confirmation": True,
                    }
                ),
                409,
            )

    # Tohumlama sayısını otomatik hesapla (son doğum sonrası mevcut deneme + 1)
    insemination_count = data.get("insemination_count")
    if insemination_count is None:
        if event_type == "Tohumlama":
            last_calving = (
                ReproductionEvent.query.filter_by(
                    animal_id=animal.id, event_type="Doğum"
                )
                .order_by(ReproductionEvent.event_date.desc())
                .first()
            )
            cutoff = last_calving.event_date if last_calving else date(1900, 1, 1)
            prev_count = ReproductionEvent.query.filter(
                ReproductionEvent.animal_id == animal.id,
                ReproductionEvent.event_type == "Tohumlama",
                ReproductionEvent.event_date >= cutoff,
            ).count()
            insemination_count = prev_count + 1
        else:
            insemination_count = 1
    else:
        insemination_count = int(insemination_count)

    result_val = (data.get("result") or "Beklemede").strip()
    if event_type == "Doğum":
        result_val = "Gebe" if result_val == "Beklemede" else result_val

    event = ReproductionEvent(
        animal_id=animal.id,
        event_type=event_type,
        event_date=event_date,
        bull_code=bull_code,
        insemination_count=insemination_count,
        result=result_val,
        notes=(data.get("notes") or "").strip() or None,
    )
    db.session.add(event)
    db.session.flush()

    created_tasks = handle_reproduction_event_side_effects(animal, event)

    # Doğum kaydı ile birlikte tek tuşla buzağı açılması istenirse
    created_calf = None
    calf_data = data.get("calf")
    if event_type == "Doğum" and isinstance(calf_data, dict) and calf_data.get("ear_tag"):
        calf_tag = calf_data["ear_tag"].strip().upper()
        if Animal.query.filter_by(farm_id=animal.farm_id, ear_tag=calf_tag).first():
            db.session.rollback()
            return jsonify({"error": f"Buzağı küpe numarası ({calf_tag}) zaten kayıtlı."}), 409
        calf_obj, calf_tasks = create_calf_and_task_chain(
            mother=animal,
            birth_date=event_date,
            calf_ear_tag=calf_tag,
            calf_name=calf_data.get("name", ""),
            calf_gender=calf_data.get("gender", "Dişi"),
            calf_breed=calf_data.get("breed") or animal.breed,
            father_ear_tag=bull_code,
            source_event=event,
        )
        created_tasks.extend(calf_tasks)
        created_calf = calf_obj.to_dict()

    recalculate_animal_score(animal)
    db.session.commit()

    return (
        jsonify(
            {
                "event": event.to_dict(),
                "animal": animal.to_dict(),
                "created_tasks": [t.to_dict() for t in created_tasks],
                "created_calf": created_calf,
            }
        ),
        201,
    )


@reproduction_bp.route("/api/reproduction/calving-calf", methods=["POST"])
def create_calf_from_mother():
    """Doğum sonrası tek tuşla buzağı kartı ve 4 aşamalı buzağı görev zinciri açar."""
    farm = resolve_request_farm()
    data = request.get_json(silent=True) or {}
    mother_id = data.get("mother_id")
    mother = db.session.get(Animal, mother_id) if mother_id else None
    if not mother or (farm and mother.farm_id != farm.id):
        return jsonify({"error": "Anne hayvan bulunamadı."}), 404

    calf_tag = (data.get("ear_tag") or "").strip().upper()
    if not calf_tag:
        return jsonify({"error": "Buzağı küpe numarası zorunludur."}), 400
    if Animal.query.filter_by(farm_id=mother.farm_id, ear_tag=calf_tag).first():
        return jsonify({"error": f"{calf_tag} küpe numarası zaten kayıtlı."}), 409

    birth_date = parse_iso_date(data.get("birth_date"), default=date.today())
    calf, tasks = create_calf_and_task_chain(
        mother=mother,
        birth_date=birth_date,
        calf_ear_tag=calf_tag,
        calf_name=data.get("name", ""),
        calf_gender=data.get("gender", "Dişi"),
        calf_breed=data.get("breed") or mother.breed,
        father_ear_tag=(data.get("father_ear_tag") or "").strip().upper() or None,
    )
    db.session.commit()
    return (
        jsonify(
            {
                "calf": calf.to_dict(include_relations=True),
                "created_tasks": [t.to_dict() for t in tasks],
            }
        ),
        201,
    )


@reproduction_bp.route("/api/reproduction/<int:event_id>", methods=["DELETE"])
def delete_reproduction_event(event_id: int):
    """Üreme kaydını siler ve hayvan puanını günceller."""
    farm = resolve_request_farm()
    event = db.session.get(ReproductionEvent, event_id)
    if not event or (farm and event.animal and event.animal.farm_id != farm.id):
        return jsonify({"error": "Üreme kaydı bulunamadı."}), 404
    animal = event.animal
    db.session.delete(event)
    db.session.flush()
    if animal:
        recalculate_animal_score(animal)
    db.session.commit()
    return jsonify({"deleted": True, "id": event_id})
