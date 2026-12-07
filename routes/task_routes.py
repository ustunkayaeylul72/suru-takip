"""Otomatik görevler listeleme ve tek dokunuşla tamamlama rotaları."""

from datetime import date, timedelta

from flask import Blueprint, jsonify, request

from models import AutomatedTask, db

task_bp = Blueprint("tasks", __name__)


@task_bp.route("/api/tasks", methods=["GET"])
def list_tasks():
    """Görevleri durum ve gün filtresine göre döndürür."""
    status_filter = (request.args.get("status") or "pending").strip()
    days_ahead = request.args.get("days_ahead", type=int)

    query = AutomatedTask.query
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
    task = db.session.get(AutomatedTask, task_id)
    if not task:
        return jsonify({"error": "Görev bulunamadı."}), 404

    data = request.get_json(silent=True) or {}
    if "is_completed" in data:
        task.is_completed = bool(data["is_completed"])
    else:
        task.is_completed = not task.is_completed

    db.session.commit()
    return jsonify(task.to_dict())
