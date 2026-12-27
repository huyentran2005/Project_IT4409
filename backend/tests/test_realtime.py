import json
import os
from datetime import date, timedelta
from unittest import skipUnless
from unittest.mock import patch

from sqlalchemy.orm import sessionmaker
from starlette.websockets import WebSocketDisconnect

from app.models.project_member import ProjectMember
from app.models.project_content import ProjectDocument
from app.models.project_role import Permission
from app.services.realtime import commit_events, inbox_event
from app.tasks.document_processing import process_project_document
from test_tasks import TaskApiFixture, _auth_headers


class RealtimeTests(TaskApiFixture):
    def test_role_change_and_removal_publish_current_access(self):
        project_id = self.seeded["project"].id
        owner_id = self.seeded["owner"].id
        member_id = self.seeded["member"].id
        owner_membership = self.db.get(ProjectMember, (project_id, owner_id))
        owner_membership.role.permissions.append(Permission(code="member.manage", name="Manage members"))
        self.db.commit()
        board_url = f"/api/projects/{project_id}/board"
        member_url = f"/api/projects/{project_id}/members/{member_id}"
        owner = _auth_headers(self.seeded["owner"])
        member = _auth_headers(self.seeded["member"])
        with patch("app.services.realtime.publisher") as publisher:
            self.assertTrue(self.client.get(board_url, headers=member).json()["project"]["canManageTasks"])
            before, = self.client.get("/api/projects", headers=member).json()
            self.assertTrue(before["canManageTasks"])
            self.assertEqual(before["timezone"], self.seeded["project"].timezone)
            changed = self.client.patch(member_url + "/role", json={"roleCode": "viewer"}, headers=owner)
            self.assertEqual(changed.status_code, 204, changed.text)
            self.assertFalse(self.client.get(board_url, headers=member).json()["project"]["canManageTasks"])
            after, = self.client.get("/api/projects", headers=member).json()
            self.assertFalse(after["canManageTasks"])
            removed = self.client.delete(member_url, headers=owner)
            self.assertEqual(removed.status_code, 204, removed.text)
            self.assertEqual(self.client.get(board_url, headers=member).status_code, 403)

        publish = publisher.pipeline.return_value.__enter__.return_value.publish
        events = [(call.args[0], json.loads(call.args[1])) for call in publish.call_args_list]
        project_event = (f"taskflow:project:{project_id}", {"type": "members.changed", "projectId": str(project_id)})
        self.assertEqual(events, [
            project_event,
            (f"taskflow:inbox:{member_id}", {"type": "project.access.changed", "projectId": str(project_id)}),
            project_event,
            (f"taskflow:inbox:{member_id}", {"type": "project.access.revoked", "projectId": str(project_id)}),
        ])

    def test_document_worker_publishes_after_each_status_commit(self):
        ProjectDocument.__table__.create(self.engine)
        project_id = self.seeded["project"].id
        owner_id = self.seeded["owner"].id
        document = ProjectDocument(
            project_id=project_id, uploaded_by=owner_id, updated_by=owner_id,
            name="notes.doc", object_key="notes.doc", mime_type="application/msword",
            size_bytes=1, processing_status="queued",
        )
        self.db.add(document)
        self.db.commit()
        document_id = document.id
        session_factory = sessionmaker(bind=self.engine)
        observed = []

        def inspect_event(channel, data):
            with session_factory() as db:
                observed.append((channel, json.loads(data), db.get(ProjectDocument, document_id).processing_status))

        with (
            patch("app.tasks.document_processing.SessionLocal", session_factory),
            patch("app.tasks.document_processing.storage.open_stream", return_value=iter([b"x"])),
            patch("app.tasks.document_processing.shutil.which", return_value=None),
            patch("app.services.realtime.publisher") as publisher,
        ):
            publisher.pipeline.return_value.__enter__.return_value.publish.side_effect = inspect_event
            self.assertEqual(process_project_document.run(str(document_id))["status"], "unsupported")

        event = {"type": "documents.changed", "projectId": str(project_id)}
        self.assertEqual(observed, [(f"taskflow:project:{project_id}", event, status)
                                    for status in ("processing", "unsupported")])

    def test_rejects_invalid_token(self):
        with self.client.websocket_connect("/api/ws") as socket:
            socket.send_json({"token": "invalid"})
            with self.assertRaises(WebSocketDisconnect) as closed:
                socket.receive_json()
            self.assertEqual(closed.exception.code, 4401)

    @skipUnless(os.getenv("TEST_REALTIME_REDIS") == "1", "requires the Compose Redis service")
    def test_two_members_and_outsider(self):
        # HTTP and WS share only this fixture's records. Redis channels include random UUIDs.
        project = str(self.seeded["project"].id)
        owner = _auth_headers(self.seeded["owner"])
        member = _auth_headers(self.seeded["member"])
        outsider = _auth_headers(self.seeded["outsider"])

        def subscribe(socket, headers):
            socket.send_json({"token": headers["Authorization"].split()[1], "projectId": project})
            self.assertEqual(socket.receive_json(), {"type": "ready"})

        with (
            patch("app.api.realtime.SessionLocal", sessionmaker(bind=self.engine)),
            self.client.websocket_connect("/api/ws") as member_socket,
            self.client.websocket_connect("/api/ws") as outsider_socket,
        ):
            subscribe(member_socket, member)
            subscribe(outsider_socket, outsider)
            today = date.today()
            response = self.client.post(f"/api/projects/{project}/tasks", headers=owner, json={
                "title": "Realtime", "description": "Shared task",
                "startDate": today.isoformat(), "endDate": (today + timedelta(days=2)).isoformat(),
                "assigneeIds": [str(self.seeded["member"].id)],
            })
            self.assertEqual(response.status_code, 201, response.text)
            task = response.json()["id"]
            url = f"/api/tasks/{task}"
            board = {"type": "board.changed", "projectId": project, "taskId": task}
            inbox = {"type": "notifications.changed"}
            self.assertEqual(member_socket.receive_json(), board)
            self.assertEqual(member_socket.receive_json(), inbox)
            for suffix, changes in [("", {"title": "Changed"}), ("/move", {"status": "in-progress"})]:
                response = self.client.patch(url + suffix, headers=member, json=changes)
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(member_socket.receive_json(), board)
            response = self.client.post(url + "/comments", headers=member, json={"body": "Test comment"})
            self.assertEqual(response.status_code, 201, response.text)
            comment = response.json()
            self.assertEqual(member_socket.receive_json(), {
                **board, "type": "comment.added", "comment": comment,
            })
            self.assertEqual(self.client.delete("/api/comments/" + comment["id"], headers=member).status_code, 204)
            self.assertEqual(member_socket.receive_json(), {
                **board, "type": "comment.deleted", "commentId": comment["id"],
            })
            self.assertEqual(self.client.delete(url, headers=owner).status_code, 204)
            self.assertEqual(member_socket.receive_json(), board)
            self.assertEqual(member_socket.receive_json(), inbox)
            # An inbox message acts as a barrier after all prior Redis publications.
            self.assertEqual(self.client.patch("/api/notifications/read-all", headers=outsider).status_code, 204)
            self.assertEqual(outsider_socket.receive_json(), inbox)

            self.db.query(ProjectMember).filter_by(user_id=self.seeded["member"].id).delete()
            self.db.commit()
            commit_events(self.db, (f"taskflow:project:{project}", board), inbox_event(self.seeded["member"].id))
            self.assertEqual(member_socket.receive_json(), inbox)
