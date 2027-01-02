import importlib.util
import io
import json
import os
import sys
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
LAMBDA_DIR = ROOT / "infra/lambda/github-issues"
sys.path.insert(0, str(LAMBDA_DIR))
os.environ["ALLOWED_CORS_ORIGINS"] = "https://preview.example.com,http://localhost:5173"

import instructor_schedule as sched  # noqa: E402

_spec = importlib.util.spec_from_file_location("github_issues_handler_sched", LAMBDA_DIR / "handler.py")
handler = importlib.util.module_from_spec(_spec)
assert _spec.loader is not None
_spec.loader.exec_module(handler)

ROWS = [
    ["", "", "", "", "", "", "", ""],
    ["", "", "", "Foxtrot start", "11/16/2026"],
    ["", "DIVIDER", "CLASS?", "WEEK", "DATE", "WEEK\nDAY"],
    ["", "", "", "", "", "", "INSTRUCTOR", "NOTES"],
    ["", "", "TRUE", "W1", "11/16/2026", "Mon", "JONATHAN", ""],
    ["", "", "TRUE", "", "11/17/2026", "Tue", "KIM", ""],
    ["", "", "FALSE", "", "11/18/2026", "Wed", "-", ""],
    ["", "", "TRUE", "", "11/21/2026", "Sat", "ERRICK", ""],
    ["", "", "TRUE", "", "11/25/2026", "Wed", "JULIUS", ""],
    ["", "", "TRUE", "", "11/26/2026", "Thu", "-", "No class"],
    ["", "", "TRUE", "", "1/2/2027", "Sat", "-", ""],
]


class FakeResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class ScheduleTests(unittest.TestCase):
    def setUp(self):
        sched.reset_caches()

    def test_only_fixed_tab_range_is_requested(self):
        seen = []

        def fake_urlopen(req, timeout=0):
            seen.append(req.full_url)
            return FakeResponse(json.dumps({"range": "'Fox-Instructor Schedule'!A1:H1000", "values": ROWS}).encode())

        with mock.patch.object(sched, "_all_sessions", wraps=sched._all_sessions):
            with mock.patch.object(sched, "_load_credentials", return_value={"client_email": sched.SERVICE_ACCOUNT_EMAIL, "private_key": "x"}):
                with mock.patch.object(sched, "_access_token", return_value="tok"):
                    with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
                        status, body = sched.instructors_response(
                            {"from": "2026-11-01", "to": "2027-02-01", "range": "'Attendance'!A1:Z999", "sheet": "Grades", "tab": "Grades"}
                        )
        self.assertEqual(status, 200)
        self.assertEqual(len(seen), 1)
        self.assertEqual(
            seen[0],
            "https://sheets.googleapis.com/v4/spreadsheets/1RsQuUrxXpb2hLyRYbxqIZeMDBcGyuMWs5RkBPDsAVGg/values/"
            "%27Fox-Instructor%20Schedule%27%21A1%3AH1000?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE",
        )
        self.assertNotIn("Attendance", seen[0])
        self.assertNotIn("Grades", seen[0])

    def test_mapping(self):
        sessions = sched.map_sessions(ROWS)
        self.assertEqual(
            [(s["date"], s["instructor"], s["start"], s["end"], s["allDay"]) for s in sessions],
            [
                ("2026-11-16", "Jonathan", "16:30", "20:30", False),
                ("2026-11-17", "Kim", "16:30", "20:30", False),
                ("2026-11-21", "Errick", "07:00", "16:00", False),
                ("2026-11-25", "Julius", None, None, True),
                ("2027-01-02", None, "07:00", "16:00", False),
            ],
        )

    def test_window_filter(self):
        with mock.patch.object(sched, "_all_sessions", return_value=(sched.map_sessions(ROWS), sched.SERVICE_ACCOUNT_EMAIL)):
            status, body = sched.instructors_response({"from": "2026-11-17", "to": "2026-11-25"})
        self.assertEqual(status, 200)
        self.assertEqual([s["date"] for s in body["sessions"]], ["2026-11-17", "2026-11-21", "2026-11-25"])

    def test_bad_window(self):
        status, body = sched.instructors_response({"from": "nope"})
        self.assertEqual(status, 400)
        status, body = sched.instructors_response({"from": "2027-02-01", "to": "2027-01-01"})
        self.assertEqual(status, 400)

    def test_not_shared_message_names_service_account(self):
        def fake_urlopen(req, timeout=0):
            raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {}, io.BytesIO(b"{}"))

        with mock.patch.object(sched, "_load_credentials", return_value={"client_email": sched.SERVICE_ACCOUNT_EMAIL, "private_key": "x"}):
            with mock.patch.object(sched, "_access_token", return_value="tok"):
                with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
                    status, body = sched.instructors_response(None)
        self.assertEqual(status, 403)
        self.assertEqual(body["code"], "sheet_not_shared")
        self.assertIn("aico-sheets-reader@busbuddy-507301.iam.gserviceaccount.com", body["error"])
        self.assertEqual(body["shareWith"], sched.SERVICE_ACCOUNT_EMAIL)

    def test_rejects_other_tab_in_response(self):
        def fake_urlopen(req, timeout=0):
            return FakeResponse(json.dumps({"range": "Grades!A1:H10", "values": ROWS}).encode())

        with mock.patch.object(sched, "_load_credentials", return_value={"client_email": sched.SERVICE_ACCOUNT_EMAIL, "private_key": "x"}):
            with mock.patch.object(sched, "_access_token", return_value="tok"):
                with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
                    status, body = sched.instructors_response(None)
        self.assertEqual(status, 502)
        self.assertNotIn("sessions", body)

    def test_cache_avoids_second_read(self):
        calls = []

        def fake_urlopen(req, timeout=0):
            calls.append(req.full_url)
            return FakeResponse(json.dumps({"range": "'Fox-Instructor Schedule'!A1:H5", "values": ROWS}).encode())

        with mock.patch.object(sched, "_load_credentials", return_value={"client_email": sched.SERVICE_ACCOUNT_EMAIL, "private_key": "x"}):
            with mock.patch.object(sched, "_access_token", return_value="tok"):
                with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
                    sched.instructors_response(None)
                    sched.instructors_response({"from": "2026-11-01"})
        self.assertEqual(len(calls), 1)

    def test_route_requires_sign_in(self):
        ev = {
            "rawPath": "/schedule/instructors",
            "headers": {"origin": "https://preview.example.com"},
            "requestContext": {"http": {"method": "GET", "path": "/schedule/instructors"}},
        }
        res = handler.handler(ev, None)
        self.assertEqual(res["statusCode"], 401)

    def test_route_returns_schedule(self):
        ev = {
            "rawPath": "/schedule/instructors",
            "headers": {"origin": "https://preview.example.com"},
            "requestContext": {
                "http": {"method": "GET", "path": "/schedule/instructors"},
                "authorizer": {"jwt": {"claims": {"sub": "staff"}}},
            },
            "queryStringParameters": {"from": "2026-11-16", "to": "2026-11-16"},
        }
        with mock.patch.object(handler.instructor_schedule, "_all_sessions", return_value=(sched.map_sessions(ROWS), sched.SERVICE_ACCOUNT_EMAIL)):
            res = handler.handler(ev, None)
        self.assertEqual(res["statusCode"], 200)
        body = json.loads(res["body"])
        self.assertEqual(body["sessions"][0]["instructor"], "Jonathan")


if __name__ == "__main__":
    unittest.main()
