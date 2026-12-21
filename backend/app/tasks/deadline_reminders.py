"""Periodic Celery task for sending 1-hour task deadline notifications and emails."""

from app.celery_app import celery_app
from app.services.notification_service import run_deadline_reminder_check


@celery_app.task(name="notifications.send_deadline_reminders")
def send_deadline_reminders() -> dict:
    reminded = run_deadline_reminder_check()
    return {"reminded": reminded}
