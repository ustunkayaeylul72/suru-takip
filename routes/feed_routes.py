"""Yem stok ve günlük kârlılık takibi API rotaları."""

from math import isfinite
from flask import Blueprint, jsonify, request

from models import FeedInventory, db
from services.farm_service import resolve_request_farm
from services.rules_engine import (
    calculate_feed_profitability_summary,
    update_feed_days_left,
)

feed_bp = Blueprint("feeds", __name__)


def set_package(feed, data):
    if data.get("bag_kg") not in (None, ""):
        try:
            weight = float(data["bag_kg"])
            if not isfinite(weight) or weight <= 0:
                return False
        except (TypeError, ValueError):
            return False
        feed.bag_kg = weight
    return True


@feed_bp.route("/api/feeds", methods=["GET"])
def list_feeds():
    """Yem stok kalemlerini ve günlük maliyet/gelir özetini döndürür."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    feeds = FeedInventory.query.filter_by(farm_id=farm.id).order_by(FeedInventory.estimated_days_left.asc()).all()
    return jsonify(
        {
            "feeds": [f.to_dict() for f in feeds],
            "profitability": calculate_feed_profitability_summary(farm_id=farm.id),
        }
    )


@feed_bp.route("/api/feeds", methods=["POST"])
def create_or_upsert_feed():
    """Yeni yem kalemi ekler veya mevcut yem stokunu günceller."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404
    data = request.get_json(silent=True) or {}
    feed_name = (data.get("feed_name") or "").strip()
    if not feed_name:
        return jsonify({"error": "Yem adı zorunludur."}), 400

    stock = float(data.get("current_stock_kg") or 0.0)
    daily = float(data.get("daily_consumption_kg") or 0.0)
    price = float(data.get("unit_price_per_kg") or 0.0)
    if stock < 0 or daily < 0 or price < 0:
        return jsonify({"error": "Stok, tüketim ve fiyat negatif olamaz."}), 400

    feed = FeedInventory.query.filter_by(farm_id=farm.id, feed_name=feed_name).first()
    if not feed:
        feed = FeedInventory(
            farm_id=farm.id,
            feed_name=feed_name,
            current_stock_kg=stock,
            daily_consumption_kg=daily,
            unit_price_per_kg=price,
        )
        db.session.add(feed)
        status_code = 201
    else:
        feed.current_stock_kg = stock
        feed.daily_consumption_kg = daily
        feed.unit_price_per_kg = price
        status_code = 200

    if not set_package(feed, data):
        return jsonify({"error": "Bir çuvalın kilosu sıfırdan büyük olmalı."}), 400
    update_feed_days_left(feed)
    db.session.commit()
    return (
        jsonify(
            {
                "feed": feed.to_dict(),
                "profitability": calculate_feed_profitability_summary(farm_id=farm.id),
            }
        ),
        status_code,
    )


@feed_bp.route("/api/feeds/<int:feed_id>", methods=["PUT"])
def update_feed(feed_id: int):
    """Yem stok, tüketim veya birim fiyat bilgisini günceller."""
    farm = resolve_request_farm()
    feed = db.session.get(FeedInventory, feed_id)
    if not feed or (farm and feed.farm_id != farm.id):
        return jsonify({"error": "Yem kalemi bulunamadı."}), 404

    data = request.get_json(silent=True) or {}
    for field in ("current_stock_kg", "daily_consumption_kg", "unit_price_per_kg"):
        if field in data and data[field] not in (None, ""):
            val = float(data[field])
            if val < 0:
                return jsonify({"error": "Sayısal değerler negatif olamaz."}), 400
            setattr(feed, field, val)
    if "feed_name" in data and data["feed_name"].strip():
        feed.feed_name = data["feed_name"].strip()

    if not set_package(feed, data):
        return jsonify({"error": "Bir çuvalın kilosu sıfırdan büyük olmalı."}), 400
    update_feed_days_left(feed)
    db.session.commit()
    return jsonify(
        {
            "feed": feed.to_dict(),
            "profitability": calculate_feed_profitability_summary(farm_id=feed.farm_id),
        }
    )


@feed_bp.route("/api/feeds/<int:feed_id>", methods=["DELETE"])
def delete_feed(feed_id: int):
    """Yem kalemini siler."""
    farm = resolve_request_farm()
    feed = db.session.get(FeedInventory, feed_id)
    if not feed or (farm and feed.farm_id != farm.id):
        return jsonify({"error": "Yem kalemi bulunamadı."}), 404
    db.session.delete(feed)
    db.session.commit()
    return jsonify({"deleted": True, "id": feed_id})
