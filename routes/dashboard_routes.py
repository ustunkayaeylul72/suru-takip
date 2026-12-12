"""Ana ekran özeti, kritik uyarı bandı ve işletme ayarları API rotaları."""

from datetime import date, timedelta

from flask import Blueprint, jsonify, render_template, request

from models import Animal, AppSetting, AutomatedTask, MilkRecord, db
from services.farm_service import resolve_request_farm
from services.rules_engine import (
    calculate_feed_profitability_summary,
    count_pregnant_animals,
    evaluate_milk_anomaly,
    get_all_active_withdrawals,
)

dashboard_bp = Blueprint("dashboard", __name__)


@dashboard_bp.route("/")
def index():
    """Ana PWA tek sayfa uygulamasını sunar."""
    return render_template("index.html")


@dashboard_bp.route("/api/dashboard", methods=["GET"])
def get_dashboard_summary():
    """5 saniyelik günün özeti: üst kartlar, kritik uyarılar ve bugünün görevleri."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404

    today = date.today()
    total_animals = Animal.query.filter_by(farm_id=farm.id).count()
    active_milking = Animal.query.filter_by(farm_id=farm.id, status="Sağmal").count()
    pregnant_count = count_pregnant_animals(farm_id=farm.id)

    today_tank = (
        MilkRecord.query.filter_by(
            farm_id=farm.id, record_scope="Sürü Tank Toplamı", record_date=today
        )
        .order_by(MilkRecord.id.desc())
        .first()
    )
    latest_tank = today_tank or (
        MilkRecord.query.filter_by(farm_id=farm.id, record_scope="Sürü Tank Toplamı")
        .order_by(MilkRecord.record_date.desc(), MilkRecord.id.desc())
        .first()
    )

    today_avg_milk = (
        round(latest_tank.avg_per_animal, 2) if latest_tank else 0.0
    )

    # Kritik uyarılar bandı
    active_withdrawals = get_all_active_withdrawals(ref_date=today, farm_id=farm.id)
    milk_anomaly = evaluate_milk_anomaly(ref_date=today, farm_id=farm.id)
    feed_summary = calculate_feed_profitability_summary(farm_id=farm.id)

    # Bugün ve gecikmiş + önümüzdeki 3 günlük yaklaşan görevler
    upcoming_cutoff = today + timedelta(days=3)
    tasks_due = (
        AutomatedTask.query.join(Animal)
        .filter(
            Animal.farm_id == farm.id,
            AutomatedTask.is_completed.is_(False),
            AutomatedTask.due_date <= upcoming_cutoff,
        )
        .order_by(AutomatedTask.due_date.asc(), AutomatedTask.id.asc())
        .all()
    )

    tasks_payload = []
    for task in tasks_due:
        item = task.to_dict()
        delta = (task.due_date - today).days
        item["days_offset"] = delta
        item["urgency"] = (
            "overdue" if delta < 0 else ("today" if delta == 0 else "upcoming")
        )
        tasks_payload.append(item)

    return jsonify(
        {
            "today": today.isoformat(),
            "summary_cards": {
                "total_animals": total_animals,
                "active_milking": active_milking,
                "pregnant_count": pregnant_count,
                "today_avg_milk_liters": today_avg_milk,
                "latest_milk_date": (
                    latest_tank.record_date.isoformat() if latest_tank else None
                ),
                "is_today_milk_entered": today_tank is not None,
            },
            "critical_alerts": {
                "active_withdrawals": active_withdrawals,
                "milk_anomaly": milk_anomaly,
                "low_stock_feeds": feed_summary["low_stock_feeds"],
            },
            "tasks_due": tasks_payload,
            "feed_profitability": feed_summary,
        }
    )


@dashboard_bp.route("/api/settings/milk-price", methods=["PUT"])
def update_milk_price():
    """Süt litre satış fiyatını günceller."""
    payload = request.get_json(silent=True) or {}
    try:
        price = float(payload.get("milk_price_per_liter"))
    except (TypeError, ValueError):
        return jsonify({"error": "Geçerli bir süt litre fiyatı giriniz."}), 400
    if price < 0:
        return jsonify({"error": "Süt fiyatı negatif olamaz."}), 400

    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404

    setting = AppSetting.query.filter_by(farm_id=farm.id, key="milk_price_per_liter").first()
    if not setting:
        setting = AppSetting(farm_id=farm.id, key="milk_price_per_liter", value=f"{price:.2f}")
        db.session.add(setting)
    else:
        setting.value = f"{price:.2f}"
    db.session.commit()
    return jsonify({"milk_price_per_liter": round(price, 2)})
