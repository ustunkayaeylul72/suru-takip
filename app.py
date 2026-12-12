"""Akıllı Sürü Takip ve Karar Destek Sistemi - Flask Ana Uygulaması."""

from pathlib import Path

from flask import Flask, send_from_directory
from flask_cors import CORS

from config import Config
from models import db
from routes import register_blueprints
from services.farm_service import ensure_multi_farm_schema
from services.seed_data import seed_database_if_empty
from services.whatsapp_scheduler import init_whatsapp_scheduler


def create_app(config_object: type[Config] | dict | None = None) -> Flask:
    """Flask uygulama fabrikası (test ve üretim uyumlu)."""
    app = Flask(__name__, static_folder="static", template_folder="templates")
    app.config.from_object(Config)

    if isinstance(config_object, dict):
        app.config.update(config_object)
    elif config_object is not None:
        app.config.from_object(config_object)

    if str(app.config.get("SQLALCHEMY_DATABASE_URI", "")).startswith("postgresql"):
        # Neon / bulut PostgreSQL uyku sonrası kopan bağlantıları otomatik yenile
        opts = dict(app.config.get("SQLALCHEMY_ENGINE_OPTIONS") or {})
        opts.setdefault("pool_pre_ping", True)
        opts.setdefault("pool_recycle", 250)
        app.config["SQLALCHEMY_ENGINE_OPTIONS"] = opts

    Path(app.config["UPLOAD_FOLDER"]).mkdir(parents=True, exist_ok=True)

    CORS(app)
    db.init_app(app)
    register_blueprints(app)

    @app.route("/sw.js")
    def service_worker():
        """PWA Service Worker'ı kök kapsamda (/) sunar."""
        return send_from_directory(
            app.static_folder, "sw.js", mimetype="application/javascript"
        )

    @app.route("/manifest.json")
    def pwa_manifest():
        """PWA manifest dosyasını sunar."""
        return send_from_directory(
            app.static_folder, "manifest.json", mimetype="application/manifest+json"
        )

    with app.app_context():
        db.create_all()
        ensure_multi_farm_schema()
        if not app.config.get("TESTING", False):
            seed_database_if_empty()
            init_whatsapp_scheduler(app)

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
