"""Çoklu çiftlik yönetimi, örnek sürü yükleme ve çiftlik kodu API rotaları."""

from flask import Blueprint, jsonify, request

from models import (
    Animal,
    AppSetting,
    FeedInventory,
    MilkRecord,
    WhatsAppMessageLog,
    WhatsAppSession,
    db,
)
from services.farm_service import (
    DEMO_FARM_CODE,
    create_farm,
    get_or_create_demo_farm,
    resolve_request_farm,
)
from services.seed_data import seed_database_if_empty

farm_bp = Blueprint("farms", __name__)


@farm_bp.route("/api/farms", methods=["POST"])
def api_create_farm():
    """Yeni müşteri için tamamen boş, izole bir çiftlik ve benzersiz kod oluşturur."""
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    load_sample = bool(data.get("load_sample", False))

    farm = create_farm(name=name, is_demo=False)
    if load_sample:
        seed_database_if_empty(force=True, farm_id=farm.id)
    return jsonify(farm.to_dict()), 201


@farm_bp.route("/api/farms/current", methods=["GET"])
def api_current_farm():
    """İstekteki (veya varsayılan DEMO) çiftlik bilgisini ve hayvan sayısını döndürür."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    animal_count = Animal.query.filter_by(farm_id=farm.id).count()
    payload = farm.to_dict()
    payload["animal_count"] = animal_count
    payload["demo_code"] = DEMO_FARM_CODE
    return jsonify(payload)


@farm_bp.route("/api/farms/lookup/<code>", methods=["GET"])
def api_lookup_farm(code: str):
    """Girilen çiftlik kodunun geçerli olup olmadığını kontrol eder."""
    from models import Farm

    clean = (code or "").strip().upper()
    farm = Farm.query.filter_by(code=clean).first()
    if not farm:
        return jsonify({"error": f"'{clean}' kodlu çiftlik bulunamadı."}), 404
    payload = farm.to_dict()
    payload["animal_count"] = Animal.query.filter_by(farm_id=farm.id).count()
    return jsonify(payload)


@farm_bp.route("/api/farms/load-demo", methods=["POST"])
def api_load_demo_into_current_farm():
    """Kullanıcının öğrenmek istemesi halinde mevcut boş çiftliğine örnek hayvanlar yükler."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    existing_count = Animal.query.filter_by(farm_id=farm.id).count()
    if existing_count > 0:
        return jsonify({"error": "Sürünüzde zaten hayvan var; örnek veri yalnızca boş çiftliğe yüklenir."}), 400
    seed_database_if_empty(force=True, farm_id=farm.id)
    return jsonify({"loaded": True, "animal_count": Animal.query.filter_by(farm_id=farm.id).count()})


@farm_bp.route("/api/farms/reset", methods=["POST"])
def api_reset_current_farm():
    """Mevcut müşteri çiftliğindeki örnek/deneme verilerini temizleyip sıfırdan boş başlatır."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    if farm.code == DEMO_FARM_CODE:
        return jsonify({"error": "Ortak Demo çiftliği sıfırlanamaz; kendi çiftlik kodunuzu açın."}), 400

    Animal.query.filter_by(farm_id=farm.id).delete()
    MilkRecord.query.filter_by(farm_id=farm.id).delete()
    FeedInventory.query.filter_by(farm_id=farm.id).delete()
    AppSetting.query.filter_by(farm_id=farm.id).delete()
    WhatsAppSession.query.filter_by(farm_id=farm.id).delete()
    WhatsAppMessageLog.query.filter_by(farm_id=farm.id).delete()
    db.session.commit()
    return jsonify({"reset": True, "farm": farm.to_dict()})
