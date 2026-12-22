"""Hayvan CRUD, fotoğraf yükleme, QR kod SVG ve veteriner raporu rotaları."""

from datetime import date

from flask import Blueprint, Response, jsonify, render_template, request
from sqlalchemy import or_

from models import Animal, MilkRecord, db
from services.farm_service import resolve_request_farm
from services.media_service import parse_iso_date, save_optimized_image
from services.qr_service import generate_qr_svg
from services.rules_engine import (
    _get_herd_avg_milk_per_animal,
    get_animal_active_withdrawal,
    recalculate_animal_score,
)

animal_bp = Blueprint("animals", __name__)


@animal_bp.route("/api/animals", methods=["GET"])
def list_animals():
    """Hayvanları arama (son 4 hane dahil küpe no veya ad), statü ve karneye göre filtreler."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404

    q = (request.args.get("q") or "").strip()
    status = (request.args.get("status") or "").strip()
    score = (request.args.get("score") or "").strip()

    query = Animal.query.filter_by(farm_id=farm.id)
    if q:
        like_term = f"%{q}%"
        query = query.filter(
            or_(
                Animal.ear_tag.ilike(like_term),
                Animal.name.ilike(like_term),
                Animal.breed.ilike(like_term),
            )
        )
    if score:
        query = query.filter(Animal.score_status == score)

    animals = query.order_by(Animal.ear_tag.asc()).all()
    result = []
    for a in animals:
        if status and not a.matches_group(status):
            continue
        item = a.to_dict()
        item["active_withdrawal"] = get_animal_active_withdrawal(a.id)
        result.append(item)
    return jsonify(result)


@animal_bp.route("/api/animals", methods=["POST"])
def create_animal():
    """Yeni hayvan kartı oluşturur (JSON veya multipart/form-data destekler)."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404

    data = request.form.to_dict() if request.form else (request.get_json(silent=True) or {})
    ear_tag = (data.get("ear_tag") or "").strip().upper()
    if not ear_tag:
        return jsonify({"error": "Küpe numarası (ear_tag) zorunludur."}), 400

    if Animal.query.filter_by(farm_id=farm.id, ear_tag=ear_tag).first():
        return jsonify({"error": f"{ear_tag} küpe numarası zaten kayıtlı."}), 409

    birth_date = parse_iso_date(data.get("birth_date"), default=date.today())
    animal = Animal(
        farm_id=farm.id,
        ear_tag=ear_tag,
        name=(data.get("name") or "").strip() or None,
        breed=(data.get("breed") or "Holstein").strip(),
        gender=(data.get("gender") or "Dişi").strip(),
        birth_date=birth_date,
        status=(data.get("status") or "Otomatik").strip(),
        mother_ear_tag=(data.get("mother_ear_tag") or "").strip().upper() or None,
        father_ear_tag=(data.get("father_ear_tag") or "").strip().upper() or None,
        qr_code_data=f"SURUTAKIP:ANIMAL:{ear_tag}",
        score_status="Yeşil",
    )

    if "head_photo" in request.files and request.files["head_photo"].filename:
        animal.head_photo_path = save_optimized_image(
            request.files["head_photo"], prefix=f"head_{ear_tag}"
        )
    if "side_photo" in request.files and request.files["side_photo"].filename:
        animal.side_photo_path = save_optimized_image(
            request.files["side_photo"], prefix=f"side_{ear_tag}"
        )

    db.session.add(animal)
    db.session.commit()
    return jsonify(animal.to_dict(include_relations=True)), 201


@animal_bp.route("/api/animals/<int:animal_id>", methods=["GET"])
def get_animal(animal_id: int):
    """Bireysel hayvan kartı ve tüm ilişkili kayıtları döndürür."""
    farm = resolve_request_farm()
    animal = db.session.get(Animal, animal_id)
    if not animal or (farm and animal.farm_id != farm.id):
        return jsonify({"error": "Hayvan bulunamadı."}), 404

    payload = animal.to_dict(include_relations=True)
    payload["active_withdrawal"] = get_animal_active_withdrawal(animal.id)
    payload["herd_avg_milk"] = round(_get_herd_avg_milk_per_animal(farm_id=animal.farm_id), 2)
    return jsonify(payload)


@animal_bp.route("/api/animals/by-qr/<path:code>", methods=["GET"])
def get_animal_by_qr(code: str):
    """QR kodu veya küpe numarası ile hayvanı çözümler."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    raw = code.strip()
    tag = raw.split("SURUTAKIP:ANIMAL:")[-1].strip().upper()
    animal = (
        Animal.query.filter(
            Animal.farm_id == farm.id,
            or_(Animal.qr_code_data == raw, Animal.ear_tag == tag),
        ).first()
    )
    if not animal:
        # Son 4 hane eşleşmesi varsa ilkini döndür
        animal = Animal.query.filter(
            Animal.farm_id == farm.id,
            Animal.ear_tag.ilike(f"%{tag}"),
        ).first()
    if not animal:
        return jsonify({"error": "QR koduna ait hayvan bulunamadı."}), 404
    return jsonify(animal.to_dict(include_relations=True))


@animal_bp.route("/api/animals/<int:animal_id>", methods=["PUT"])
def update_animal(animal_id: int):
    """Hayvan kimlik bilgilerini günceller."""
    farm = resolve_request_farm()
    animal = db.session.get(Animal, animal_id)
    if not animal or (farm and animal.farm_id != farm.id):
        return jsonify({"error": "Hayvan bulunamadı."}), 404

    data = request.get_json(silent=True) or {}
    if "ear_tag" in data and data["ear_tag"].strip():
        new_tag = data["ear_tag"].strip().upper()
        conflict = Animal.query.filter(
            Animal.farm_id == animal.farm_id,
            Animal.ear_tag == new_tag,
            Animal.id != animal.id,
        ).first()
        if conflict:
            return jsonify({"error": f"{new_tag} küpe numarası başka hayvanda kullanılıyor."}), 409
        animal.ear_tag = new_tag
        animal.qr_code_data = f"SURUTAKIP:ANIMAL:{new_tag}"

    for field in ("name", "breed", "gender", "status"):
        if field in data:
            val = (data[field] or "").strip()
            setattr(animal, field, val or None if field == "name" else val)

    if "birth_date" in data and data["birth_date"]:
        animal.birth_date = parse_iso_date(data["birth_date"], default=animal.birth_date)
    if "mother_ear_tag" in data:
        animal.mother_ear_tag = (data["mother_ear_tag"] or "").strip().upper() or None
    if "father_ear_tag" in data:
        animal.father_ear_tag = (data["father_ear_tag"] or "").strip().upper() or None

    recalculate_animal_score(animal)
    db.session.commit()
    return jsonify(animal.to_dict(include_relations=True))


@animal_bp.route("/api/animals/<int:animal_id>/photos", methods=["POST"])
def upload_animal_photos(animal_id: int):
    """Hayvanın baş/alın veya yan profil leke fotoğrafını yükler."""
    farm = resolve_request_farm()
    animal = db.session.get(Animal, animal_id)
    if not animal or (farm and animal.farm_id != farm.id):
        return jsonify({"error": "Hayvan bulunamadı."}), 404

    updated = False
    if "head_photo" in request.files and request.files["head_photo"].filename:
        animal.head_photo_path = save_optimized_image(
            request.files["head_photo"], prefix=f"head_{animal.ear_tag}"
        )
        updated = True
    if "side_photo" in request.files and request.files["side_photo"].filename:
        animal.side_photo_path = save_optimized_image(
            request.files["side_photo"], prefix=f"side_{animal.ear_tag}"
        )
        updated = True

    if not updated:
        return jsonify({"error": "En az bir fotoğraf dosyası seçiniz."}), 400

    db.session.commit()
    return jsonify(animal.to_dict())


@animal_bp.route("/api/animals/<int:animal_id>", methods=["DELETE"])
def delete_animal(animal_id: int):
    """Hayvan kaydını siler."""
    farm = resolve_request_farm()
    animal = db.session.get(Animal, animal_id)
    if not animal or (farm and animal.farm_id != farm.id):
        return jsonify({"error": "Hayvan bulunamadı."}), 404
    db.session.delete(animal)
    db.session.commit()
    return jsonify({"deleted": True, "id": animal_id})


@animal_bp.route("/api/animals/<int:animal_id>/qr.svg", methods=["GET"])
def get_animal_qr_svg(animal_id: int):
    """Hayvana özel çevrimdışı üretilmiş vektörel QR kod SVG döndürür."""
    farm = resolve_request_farm()
    animal = db.session.get(Animal, animal_id)
    if not animal or (farm and animal.farm_id != farm.id):
        return jsonify({"error": "Hayvan bulunamadı."}), 404
    svg = generate_qr_svg(animal.qr_code_data, module_px=6, quiet_zone=2)
    return Response(svg, mimetype="image/svg+xml")


@animal_bp.route("/animals/<int:animal_id>/vet-report", methods=["GET"])
def veterinarian_report(animal_id: int):
    """Yazdırılabilir / PDF yapılabilir 'Veterinerle Paylaş' özet sayfası."""
    farm = resolve_request_farm()
    animal = db.session.get(Animal, animal_id)
    if not animal or (farm and animal.farm_id != farm.id):
        return "Hayvan bulunamadı.", 404

    active_withdrawal = get_animal_active_withdrawal(animal.id)
    qr_svg = generate_qr_svg(animal.qr_code_data, module_px=4, quiet_zone=2)
    indiv_milk = (
        MilkRecord.query.filter_by(animal_id=animal.id, record_scope="Bireysel")
        .order_by(MilkRecord.record_date.desc())
        .limit(10)
        .all()
    )
    return render_template(
        "vet_report.html",
        animal=animal,
        active_withdrawal=active_withdrawal,
        qr_svg=qr_svg,
        indiv_milk=indiv_milk,
        today=date.today(),
    )
