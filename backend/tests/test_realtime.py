import os
from datetime import date, timedelta
from unittest import skipUnless
from unittest.mock import patch

from sqlalchemy.orm import sessionmaker
from starlette.websockets import WebSocketDisconnect

from app.models.project_member import ProjectMember
from app.services.realtime import commit_events, inbox_event
from test_tasks import TaskApiFixture, _auth_headers


class RealtimeTests(TaskApiFixture):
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
