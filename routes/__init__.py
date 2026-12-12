"""REST API ve sayfa yönlendirme blueprint kayıtları."""

from flask import Flask


def register_blueprints(app: Flask) -> None:
    """Tüm modüler route blueprint'lerini Flask uygulamasına kaydeder."""
    from routes.animal_routes import animal_bp
    from routes.dashboard_routes import dashboard_bp
    from routes.farm_routes import farm_bp
    from routes.feed_routes import feed_bp
    from routes.health_routes import health_bp
    from routes.milk_routes import milk_bp
    from routes.reproduction_routes import reproduction_bp
    from routes.task_routes import task_bp
    from routes.whatsapp_routes import whatsapp_bp

    app.register_blueprint(dashboard_bp)
    app.register_blueprint(farm_bp)
    app.register_blueprint(animal_bp)
    app.register_blueprint(reproduction_bp)
    app.register_blueprint(task_bp)
    app.register_blueprint(milk_bp)
    app.register_blueprint(health_bp)
    app.register_blueprint(feed_bp)
    app.register_blueprint(whatsapp_bp)
