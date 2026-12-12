"""Otomatik görevler listeleme ve tek dokunuşla tamamlama rotaları."""

from datetime import date, timedelta

from flask import Blueprint, jsonify, request

from models import Animal, AutomatedTask, db
from services.farm_service import resolve_request_farm

task_bp = Blueprint("tasks", __name__)


@task_bp.route("/api/tasks", methods=["GET"])
def list_tasks():
    """Görevleri durum ve gün filtresine göre döndürür."""
    farm = resolve_request_farm()
    if not farm:
        return jsonify({"error": "Geçersiz çiftlik kodu."}), 404

    status_filter = (request.args.get("status") or "pending").strip()
    days_ahead = request.args.get("days_ahead", type=int)

    query = AutomatedTask.query.join(Animal).filter(Animal.farm_id == farm.id)
    if status_filter == "pending":
        query = query.filter(AutomatedTask.is_completed.is_(False))
    elif status_filter == "completed":
        query = query.filter(AutomatedTask.is_completed.is_(True))

    if days_ahead is not None:
        cutoff = date.today() + timedelta(days=days_ahead)
        query = query.filter(AutomatedTask.due_date <= cutoff)

    tasks = query.order_by(AutomatedTask.due_date.asc(), AutomatedTask.id.asc()).all()
    return jsonify([t.to_dict() for t in tasks])


@task_bp.route("/api/tasks/<int:task_id>/toggle", methods=["PATCH"])
def toggle_task(task_id: int):
    """Görevi tek dokunuşla tamamlandı / bekliyor durumuna geçirir."""
    farm = resolve_request_farm()
    task = db.session.get(AutomatedTask, task_id)
    if not task or (farm and task.animal and task.animal.farm_id != farm.id):
        return jsonify({"error": "Görev bulunamadı."}), 404

    data = request.get_json(silent=True) or {}
    if "is_completed" in data:
        task.is_completed = bool(data["is_completed"])
    else:
        task.is_completed = not task.is_completed

    db.session.commit()
    return jsonify(task.to_dict())
