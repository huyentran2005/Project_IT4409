import json
import uuid
from datetime import datetime, timezone
from unittest.mock import patch

from fastapi import HTTPException
from sqlalchemy import event

from agent.taskflow_tools import ToolInvocation, run_tool
from app.api.project_content import ProjectAccess, cancel_meeting, router
from app.models.notification import Notification
from app.models.project_content import Meeting, MeetingAttendee
from app.models.task import ActivityLog
from test_tasks import TaskApiFixture, _auth_headers


class MeetingTests(TaskApiFixture):
    def setUp(self):
        super().setUp()
        # Raw SQL permission queries use PostgreSQL UUID parameters. SQLite
        # stores SQLAlchemy UUIDs as hex strings; adapt only this test engine.
        @event.listens_for(self.engine, "before_cursor_execute", retval=True)
        def adapt_uuids(conn, cursor, statement, parameters, context, executemany):
            return statement, tuple(v.hex if isinstance(v, uuid.UUID) else v for v in parameters)

        Meeting.__table__.create(self.engine)
        MeetingAttendee.__table__.create(self.engine)
        self.owner = self.seeded["owner"]
        self.project = self.seeded["project"]
        self.access = ProjectAccess(self.project.id, self.owner, self.project.timezone)
        self.headers = _auth_headers(self.owner)
        self.meeting = Meeting(
            project_id=self.project.id, created_by=self.owner.id, title="Planning",
            description="Original description", location="Room A",
            starts_at=datetime(2026, 12, 12, 9, tzinfo=timezone.utc),
            ends_at=datetime(2026, 12, 12, 10, tzinfo=timezone.utc),
            meeting_url="https://meet.example.com/planning",
        )
        self.db.add(self.meeting)
        self.db.flush()
        self.db.add_all(MeetingAttendee(meeting_id=self.meeting.id, user_id=user.id)
                        for user in (self.owner, self.seeded["member"]))
        self.db.commit()
        self.url = f"/api/projects/{self.project.id}/meetings/{self.meeting.id}"
        publisher = patch("app.services.realtime.publisher")
        self.publisher = publisher.start()
        self.addCleanup(publisher.stop)

    def meeting_logs(self):
        return self.db.query(ActivityLog).filter(ActivityLog.entity_id == self.meeting.id).all()

    def assert_cancelled_once(self):
        self.db.expire_all()
        self.assertIsNotNone(self.meeting.cancelled_at)
        self.assertEqual(len(self.meeting_logs()), 1)
        notifications = self.db.query(Notification).filter(Notification.type == "meeting_cancelled").all()
        self.assertEqual(len(notifications), 1)
        self.assertEqual(notifications[0].user_id, self.seeded["member"].id)
        self.assertEqual(notifications[0].payload["meetingId"], str(self.meeting.id))
        self.assertEqual(notifications[0].payload["meetingDate"], "2026-12-12")

    def test_api_cancel_and_retry_notify_only_once(self):
        routes = [r for r in router.routes if getattr(r, "path", "") ==
                  "/projects/{project_id}/meetings/{meeting_id}" and "DELETE" in r.methods]
        self.assertEqual(len(routes), 1)
        for _ in range(2):
            response = self.client.delete(self.url, headers=self.headers)
            self.assertEqual(response.status_code, 204, response.text)
        self.assert_cancelled_once()
        response = self.client.get("/api/notifications", headers=_auth_headers(self.seeded["member"]))
        self.assertEqual(response.status_code, 200, response.text)
        item, = response.json()["items"]
        self.assertEqual(item["meetingId"], str(self.meeting.id))
        self.assertEqual(item["meetingDate"], "2026-12-12")
        publish = self.publisher.pipeline.return_value.__enter__.return_value.publish
        channel = f"taskflow:project:{self.project.id}"
        self.assertEqual([json.loads(call.args[1]) for call in publish.call_args_list if call.args[0] == channel], [
            {"type": "meetings.changed", "projectId": str(self.project.id)},
        ])

    def test_chatbot_cancel_uses_same_notifications_and_api_retry_is_safe(self):
        reply = run_tool(self.db, self.access, ToolInvocation(
            command="/delete-meeting", answers={"target": str(self.meeting.id)}, confirmed=True,
        ), None)
        self.assertEqual(reply.changed, "meeting")
        response = self.client.delete(self.url, headers=self.headers)
        self.assertEqual(response.status_code, 204, response.text)
        self.assert_cancelled_once()

    def test_cancel_enforces_permission_and_project_scope(self):
        response = self.client.delete(self.url, headers=_auth_headers(self.seeded["viewer"]))
        self.assertEqual(response.status_code, 403, response.text)
        with self.assertRaises(HTTPException) as error:
            cancel_meeting(self.meeting.id, ProjectAccess(uuid.uuid4(), self.owner, "UTC"), self.db)
        self.assertEqual(error.exception.status_code, 404)
        self.db.rollback()
        self.assertIsNone(self.meeting.cancelled_at)
        self.assertEqual(self.meeting_logs(), [])

    def test_patch_rejects_null_required_fields_without_mutation(self):
        for field in ("title", "date", "startTime", "endTime", "location", "meetingUrl"):
            with self.subTest(field=field):
                response = self.client.patch(self.url, headers=self.headers, json={field: None})
                self.assertEqual(response.status_code, 422, response.text)
                self.assertIn(field, str(response.json()["detail"]))
        self.db.expire_all()
        self.assertEqual(self.meeting.title, "Planning")
        self.assertEqual(self.meeting_logs(), [])

    def test_room_address_can_be_created_and_updated(self):
        response = self.client.post(f"/api/projects/{self.project.id}/meetings", headers=self.headers, json={
            "title": "Demo", "date": "2026-12-13", "startTime": "09:00", "endTime": "10:00",
            "location": "Phòng họp", "meetingUrl": " Tầng 3, tòa nhà A ",
        })
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["meetingUrl"], "Tầng 3, tòa nhà A")
        url = response.request.url.path + "/" + response.json()["id"]
        response = self.client.patch(url, headers=self.headers, json={"meetingUrl": "Tầng 4"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["meetingUrl"], "Tầng 4")
        response = self.client.patch(url, headers=self.headers, json={"location": "Google Meet"})
        self.assertEqual(response.status_code, 422, response.text)
        response = self.client.patch(url, headers=self.headers, json={
            "location": "Google Meet", "meetingUrl": "https://meet.example.com/demo",
        })
        self.assertEqual(response.status_code, 200, response.text)

    def test_patch_omitted_and_null_description_preserve_values_empty_clears(self):
        response = self.client.patch(self.url, headers=self.headers, json={"description": None})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["description"], "Original description")
        self.assertEqual(self.meeting_logs(), [])
        response = self.client.patch(self.url, headers=self.headers, json={"title": "Updated"})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["description"], "Original description")
        response = self.client.patch(self.url, headers=self.headers, json={"description": ""})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["description"], "")
        self.db.expire_all()
        self.assertIsNone(self.meeting.description)

    def test_partial_time_update_checks_existing_other_time(self):
        response = self.client.patch(self.url, headers=self.headers, json={"description": None})
        self.assertEqual(response.status_code, 200, response.text)
        current = response.json()
        for payload in ({"endTime": current["startTime"]}, {"startTime": current["endTime"]}):
            response = self.client.patch(self.url, headers=self.headers, json=payload)
            self.assertEqual(response.status_code, 422, response.text)
        self.assertEqual(self.meeting_logs(), [])

    def test_metadata_edits_preserve_meeting_instants_and_seconds(self):
        self.meeting.starts_at = datetime(2026, 12, 12, 9, 0, 37, tzinfo=timezone.utc)
        self.meeting.ends_at = datetime(2026, 12, 12, 10, 0, 49, tzinfo=timezone.utc)
        self.db.commit()
        for payload in ({"title": "Updated"}, {"description": "Changed"}, {"description": ""}):
            with self.subTest(payload=payload):
                response = self.client.patch(self.url, headers=self.headers, json=payload)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()["startTime"], "16:00")
                self.assertEqual(response.json()["endTime"], "17:00")
                self.db.refresh(self.meeting)
                self.assertEqual(self.meeting.starts_at.replace(tzinfo=timezone.utc),
                                 datetime(2026, 12, 12, 9, 0, 37, tzinfo=timezone.utc))
                self.assertEqual(self.meeting.ends_at.replace(tzinfo=timezone.utc),
                                 datetime(2026, 12, 12, 10, 0, 49, tzinfo=timezone.utc))

    def test_repeated_schedule_edits_keep_project_timezone(self):
        for payload, expected_start, expected_end in (
            ({"startTime": "16:15"}, "16:15", "17:00"),
            ({"endTime": "17:30"}, "16:15", "17:30"),
            ({"date": "2026-12-13"}, "16:15", "17:30"),
        ):
            with self.subTest(payload=payload):
                response = self.client.patch(self.url, headers=self.headers, json=payload)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()["startTime"], expected_start)
                self.assertEqual(response.json()["endTime"], expected_end)
        self.db.refresh(self.meeting)
        self.assertEqual(self.meeting.starts_at.replace(tzinfo=timezone.utc),
                         datetime(2026, 12, 13, 9, 15, tzinfo=timezone.utc))
        self.assertEqual(self.meeting.ends_at.replace(tzinfo=timezone.utc),
                         datetime(2026, 12, 13, 10, 30, tzinfo=timezone.utc))

    def test_create_meeting_returns_project_time_after_database_reload(self):
        response = self.client.post(f"/api/projects/{self.project.id}/meetings", headers=self.headers, json={
            "title": "Evening", "date": "2026-12-13", "startTime": "01:00", "endTime": "02:00",
            "location": "Room B", "meetingUrl": "https://meet.example.com/evening",
        })
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["date"], "2026-12-13")
        self.assertEqual(response.json()["startTime"], "01:00")
        self.assertEqual(response.json()["endTime"], "02:00")
        created = self.db.get(Meeting, uuid.UUID(response.json()["id"]))
        self.assertEqual(created.starts_at.replace(tzinfo=timezone.utc),
                         datetime(2026, 12, 12, 18, tzinfo=timezone.utc))
