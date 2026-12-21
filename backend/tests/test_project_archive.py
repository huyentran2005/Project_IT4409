import hashlib
import uuid
from datetime import date, datetime, timedelta, timezone
from unittest.mock import patch

from app.models.project_invitation import ProjectInvitation
from app.models.project_member import ProjectMember
from app.models.project_role import Permission
from test_tasks import TaskApiFixture, _auth_headers


class ProjectArchiveTests(TaskApiFixture):
    def setUp(self):
        super().setUp()
        self.project = self.seeded["project"]
        self.url = f"/api/projects/{self.project.id}"
        self.headers = {key: _auth_headers(user) for key, user in self.seeded.items() if key != "project"}
        publisher = patch("app.services.realtime.publisher")
        self.publisher = publisher.start()
        self.addCleanup(publisher.stop)

    def archive(self, value, user="owner", expected=200):
        response = self.client.patch(self.url + "/archive", json={"isArchived": value}, headers=self.headers[user])
        self.assertEqual(response.status_code, expected, response.text)

    def test_owner_only_and_visible_after_closing(self):
        member = self.db.get(ProjectMember, (self.project.id, self.seeded["member"].id))
        member.role.permissions.append(Permission(code="project.manage", name="Manage project"))
        self.db.commit()
        for closed in (True, False):
            for user in ("member", "viewer", "outsider"):
                self.archive(closed, user, 403)
                self.assertNotEqual(self.project.is_archived, closed)
            self.archive(closed)
            self.archive(closed)  # retries must not toggle
            self.db.refresh(self.project)
            self.assertEqual(self.project.is_archived, closed)
            self.assertIsNone(self.project.deleted_at)
            for user in ("member", "owner"):
                headers = self.headers[user]
                summary, = self.client.get("/api/projects", headers=headers).json()
                board = self.client.get(self.url + "/board", headers=headers).json()
                for item in (summary, board["project"]):
                    self.assertEqual(item["isArchived"], closed)
                    self.assertEqual(item["isOwner"], user == "owner")
        publish = self.publisher.pipeline.return_value.__enter__.return_value.publish
        self.assertEqual(publish.call_count, 6)
        self.assertEqual(
            {call.args[0] for call in publish.call_args_list},
            {f"taskflow:inbox:{self.seeded[user].id}" for user in ("owner", "member", "viewer")},
        )

    def test_deleted_project_cannot_be_reopened(self):
        self.project.deleted_at = datetime.now(timezone.utc)
        self.project.is_archived = True
        self.db.commit()
        self.archive(False, expected=404)
        self.assertTrue(self.project.is_archived)
        self.assertEqual(self.client.get("/api/projects", headers=self.headers["owner"]).json(), [])

    def test_task_comment_and_timesheet_writes_resume_only_after_reopening(self):
        headers = self.headers["member"]
        data = {"title": "Task", "description": "Description",
                "startDate": date.today().isoformat(), "endDate": date.today().isoformat()}
        task = self.client.post(self.url + "/tasks", headers=headers, json=data).json()
        url = "/api/tasks/" + task["id"]
        comment = {"body": "Test"}
        hours = {"date": date.today().isoformat(), "hours": 1, "note": "Test"}
        ids = {}
        for resource, body in (("comments", comment), ("timesheets", hours)):
            ids[resource] = self.client.post(url + "/" + resource, headers=headers, json=body).json()["id"]
        self.archive(True)
        for user in ("owner", "member"):
            for method, path, body in (
                ("post", self.url + "/tasks", data), ("patch", url, {"priority": "high"}),
                ("delete", url, None), ("post", url + "/comments", comment),
                ("post", url + "/timesheets", hours), ("delete", "/api/comments/" + ids["comments"], None),
                ("delete", "/api/timesheets/" + ids["timesheets"], None),
            ):
                response = self.client.request(method, path, json=body, headers=self.headers[user])
                self.assertEqual(response.status_code, 400, (path, response.text))
                self.assertIn("đã đóng", response.json()["detail"])
        self.archive(False)
        for resource, entry_id in ids.items():
            self.assertEqual(self.client.delete(f"/api/{resource}/{entry_id}", headers=headers).status_code, 204)
        self.assertEqual(self.client.patch(url, json={"priority": "high"}, headers=headers).status_code, 200)

    def test_project_writes_and_pending_invitation_blocked(self):
        ProjectInvitation.__table__.create(self.engine)
        member = self.seeded["member"]
        self.db.add(ProjectInvitation(
            project_id=self.project.id, invited_by=self.project.owner_id, email=self.seeded["outsider"].email,
            role_id=self.db.get(ProjectMember, (self.project.id, member.id)).role_id,
            token_hash=hashlib.sha256(b"pending").hexdigest(),
            expires_at=datetime.now(timezone.utc) + timedelta(days=1),
        ))
        self.db.commit()
        self.archive(True)
        self.assertEqual(self.client.get("/api/invitations/pending/account-status").status_code, 409)
        self.assertEqual(self.client.get("/api/invitations/pending", headers=self.headers["outsider"]).status_code, 409)
        for path in ("accept", "reject"):
            response = self.client.post("/api/invitations/pending/" + path, headers=self.headers["outsider"])
            self.assertEqual(response.status_code, 409, response.text)
        for method, path in (
            ("delete", f"/meetings/{uuid.uuid4()}"), ("delete", f"/documents/{uuid.uuid4()}"),
            ("post", "/invitations"), ("delete", f"/members/{member.id}"),
            ("put", "/role-permissions"), ("post", "/chatbot/tools"), ("delete", "/chatbot/history"),
        ):
            response = self.client.request(method, self.url + path, headers=self.headers["owner"])
            self.assertEqual(response.status_code, 409, (path, response.text))
            self.assertIn("đã đóng", response.json()["detail"])
        self.assertEqual(self.db.query(ProjectInvitation).count(), 1)
