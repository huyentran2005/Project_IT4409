import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from app.services.auth_service import AuthError, refresh_session


class RefreshRotationTests(unittest.TestCase):
    def test_duplicate_refresh_does_not_revoke_other_sessions(self):
        db = MagicMock()
        query = db.query.return_value.filter.return_value
        query.with_for_update.return_value.first.return_value = SimpleNamespace(
            revoked_at=datetime.now(timezone.utc),
        )
        with self.assertRaises(AuthError) as error:
            refresh_session(db, refresh_token='spent', client_ip=None, user_agent=None)
        self.assertEqual(error.exception.code, 'invalid_token')
        query.with_for_update.assert_called_once_with()
        self.assertEqual(db.query.call_count, 1)
        db.commit.assert_not_called()

    def test_active_session_rotates_under_lock(self):
        db = MagicMock()
        user = SimpleNamespace(deleted_at=None, is_active=True)
        session = SimpleNamespace(revoked_at=None, user=user,
                                  expires_at=datetime.now(timezone.utc) + timedelta(days=1))
        db.query.return_value.filter.return_value.with_for_update.return_value.first.return_value = session
        with patch('app.services.auth_service._issue_tokens', return_value=('access', 'refresh')) as issue:
            result = refresh_session(db, refresh_token='current', client_ip=None, user_agent=None)
        self.assertEqual(result, ('access', 'refresh', user))
        self.assertIsNotNone(session.revoked_at)
        issue.assert_called_once_with(db, user, None, None)
        db.commit.assert_called_once()
