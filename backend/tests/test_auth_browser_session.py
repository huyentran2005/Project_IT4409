"""Regression tests for issue #11. Run: python -m unittest discover -s tests -p test_auth_browser_session.py"""
import unittest
import uuid
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api import auth, account
from app.core.config import settings
from app.core.security import hash_token
from app.db.session import get_db
from app.api.deps import get_current_user
from app.models.user import User


class BrowserSessionTests(unittest.TestCase):
    def setUp(self):
        self.app = FastAPI()
        self.app.include_router(auth.router, prefix="/api")
        self.app.include_router(account.router, prefix="/api")
        self.db = MagicMock()
        self.app.dependency_overrides[get_db] = lambda: self.db
        self.user = User(id=uuid.uuid4(), email="test@example.com", full_name="Test User",
                         avatar_color="#5B5CE2", is_active=True)
        self.app.dependency_overrides[get_current_user] = lambda: self.user
        self.client = TestClient(self.app)
        self.origin = settings.FRONTEND_URL.rstrip("/")
        self.tokens = ("access-secret", "refresh-secret", self.user)

    def test_provider_callbacks_redirect_without_credentials(self):
        for provider in ("google", "github"):
            with self.subTest(provider=provider), \
                 patch.object(auth, f"exchange_{provider}_code", AsyncMock(return_value={"access_token": "provider-secret"})), \
                 patch.object(auth, f"get_{provider}_user_info", AsyncMock(return_value={})), \
                 patch.object(auth, f"handle_{provider}_login", return_value=self.tokens):
                self.client.cookies.set("oauth_state", "expected-state")
                response = self.client.get(f"/api/auth/sso/{provider}/callback?code=code&state=expected-state", follow_redirects=False)
                self.assertEqual(response.status_code, 302)
                self.assertEqual(response.headers["location"], f"{settings.FRONTEND_URL}/auth/callback")
                self.assertNotIn("secret", response.headers["location"])
                cookie = response.headers.get_list("set-cookie")[0]
                self.assertIn("taskflow_refresh=refresh-secret", cookie)
                self.assertIn("HttpOnly", cookie)
                self.assertIn("SameSite=lax", cookie)
                self.assertIn("Path=/api/auth", cookie)
                self.assertEqual(response.headers["cache-control"], "no-store")
                self.assertEqual(response.headers["referrer-policy"], "no-referrer")

    def test_missing_or_invalid_state_never_reaches_provider(self):
        for provider in ("google", "github"):
            for saved, returned in ((None, "value"), ("value", None), (None, None), ("one", "two")):
                with self.subTest(provider=provider, saved=saved, returned=returned), \
                     patch.object(auth, f"exchange_{provider}_code", AsyncMock()) as exchange:
                    self.client.cookies.clear()
                    if saved:
                        self.client.cookies.set("oauth_state", saved)
                    params = {"code": "code"}
                    if returned:
                        params["state"] = returned
                    response = self.client.get(f"/api/auth/sso/{provider}/callback", params=params, follow_redirects=False)
                    self.assertIn("error=invalid_state", response.headers["location"])
                    exchange.assert_not_called()

    def test_internal_error_is_not_redirected(self):
        self.client.cookies.set("oauth_state", "state")
        with patch.object(auth, "exchange_google_code", AsyncMock(side_effect=RuntimeError("sensitive-token"))):
            response = self.client.get("/api/auth/sso/google/callback?code=code&state=state", follow_redirects=False)
        self.assertTrue(response.headers["location"].endswith("?error=sso_failed"))
        self.assertNotIn("sensitive-token", response.headers["location"])

    def test_login_and_register_only_return_access_token(self):
        for route, handler, body in (
            ("login", "login_with_password", {"email": "test@example.com", "password": "password"}),
            ("register", "register_with_password", {"name": "Test", "email": "test@example.com", "phone": "0123456789", "password": "password"}),
        ):
            with self.subTest(route=route), patch.object(auth, handler, return_value=self.tokens):
                response = self.client.post(f"/api/auth/{route}", json=body, headers={"Origin": self.origin})
                self.assertIn(response.status_code, (200, 201))
                self.assertEqual(response.json()["accessToken"], "access-secret")
                self.assertNotIn("refreshToken", response.json())
                self.assertNotIn("refresh-secret", response.text)
                self.assertIn("HttpOnly", response.headers["set-cookie"])

    def test_refresh_reads_cookie_and_rotates_it(self):
        self.client.cookies.set("taskflow_refresh", "old-refresh", path="/api/auth")
        with patch.object(auth, "refresh_session", return_value=self.tokens) as refresh:
            response = self.client.post("/api/auth/refresh", headers={"Origin": self.origin})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(refresh.call_args.kwargs["refresh_token"], "old-refresh")
        self.assertNotIn("refreshToken", response.json())
        self.assertIn("taskflow_refresh=refresh-secret", response.headers["set-cookie"])

    def test_refresh_requires_cookie_even_if_body_has_token(self):
        with patch.object(auth, "refresh_session") as refresh:
            response = self.client.post("/api/auth/refresh", json={"refreshToken": "body-secret"}, headers={"Origin": self.origin})
        self.assertEqual(response.status_code, 401)
        refresh.assert_not_called()

    def test_session_mutations_reject_missing_and_foreign_origin(self):
        for route in ("login", "register", "refresh", "logout", "change-password"):
            for origin in (None, "https://attacker.example"):
                with self.subTest(route=route, origin=origin):
                    response = self.client.post(f"/api/auth/{route}", json={}, headers={"Origin": origin} if origin else {})
                    self.assertEqual(response.status_code, 403)

    def test_logout_revokes_cookie_session_and_expires_cookie(self):
        self.client.cookies.set("taskflow_refresh", "old-refresh", path="/api/auth")
        with patch.object(auth, "revoke_session") as revoke:
            response = self.client.post("/api/auth/logout", headers={"Origin": self.origin})
        self.assertEqual(response.status_code, 200)
        revoke.assert_called_once_with(self.db, "old-refresh")
        self.assertIn("Max-Age=0", response.headers["set-cookie"])
        self.assertIn("Path=/api/auth", response.headers["set-cookie"])

    def test_secure_cookie_on_https(self):
        with patch.object(settings, "AUTH_COOKIE_SECURE", None), \
             patch.object(settings, "FRONTEND_URL", "https://app.example.com"), \
             patch.object(auth, "login_with_password", return_value=self.tokens):
            response = self.client.post("/api/auth/login", json={"email": "test@example.com", "password": "password"}, headers={"Origin": "https://app.example.com"})
        self.assertIn("Secure", response.headers["set-cookie"])

    def test_change_password_preserves_cookie_session(self):
        self.client.cookies.set("taskflow_refresh", "current-session", path="/api/auth")
        response = self.client.post("/api/auth/change-password", json={"newPassword": "new-password"}, headers={"Origin": self.origin})
        self.assertEqual(response.status_code, 200)
        query = self.db.query.return_value.filter.return_value
        condition = query.filter.call_args.args[0]
        self.assertEqual(condition.right.value, hash_token("current-session"))
        self.db.commit.assert_called_once()


if __name__ == "__main__":
    unittest.main()
