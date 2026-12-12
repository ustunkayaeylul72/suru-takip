"""Veritabanı modelleri ve SQLAlchemy örneği."""

from flask_sqlalchemy import SQLAlchemy

db = SQLAlchemy()

from models.farm import Farm, FarmTelegramBinding  # noqa: E402
from models.animal import Animal  # noqa: E402
from models.reproduction import ReproductionEvent  # noqa: E402
from models.task import AutomatedTask  # noqa: E402
from models.milk import MilkRecord  # noqa: E402
from models.health import HealthRecord  # noqa: E402
from models.feed import FeedInventory, AppSetting  # noqa: E402
from models.whatsapp import WhatsAppSession, WhatsAppMessageLog  # noqa: E402

__all__ = [
    "db",
    "Farm",
    "FarmTelegramBinding",
    "Animal",
    "ReproductionEvent",
    "AutomatedTask",
    "MilkRecord",
    "HealthRecord",
    "FeedInventory",
    "AppSetting",
    "WhatsAppSession",
    "WhatsAppMessageLog",
]
