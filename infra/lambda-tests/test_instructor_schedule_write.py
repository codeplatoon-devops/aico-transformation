import copy
import io
import json
import re
import unittest
import urllib.parse
from contextlib import redirect_stdout
from unittest import mock

import test_instructor_schedule as base

sched = base.sched
handler = base.handler

ROWS = [
    ["", "", "", "", "", "", "Cohort", "Cohort Start Date"],
    ["", "", "", "", "", "", "Foxtrot", "11/16/2026"],
    ["", "DIVIDER", "CLASS?", "WEEK", "DATE", "WEEK DAY"],
    ["", "", "", "", "", "", "INSTRUCTOR", "NOTES"],
    ["", "", "TRUE", "W8", "1/4/2027", "Mon", "JONATHAN", ""],
    ["", "", "TRUE", "", "1/5/2027", "Tue", "ERRICK"],
    ["", "", "FALSE", "", "1/6/2027", "Wed", "-", "--"],
    ["", "", "TRUE", "", "1/7/2027", "Thu", "KIM", "Lab"],
    ["", "", "TRUE", "", "1/9/2027", "Sat", "JULIUS", ""],
]


class WriteTests(unittest.TestCase):
    def setUp(self):
        sched.reset_caches()
        self.rows = copy.deepcopy(ROWS)
        self.calls = []
        self.scopes = []
        creds = {"client_email": sched.SERVICE_ACCOUNT_EMAIL, "private_key": "x"}

        def token(_creds, write=False):
            self.scopes.append("write" if write else "read")
            return "write-token" if write else "read-token"

        patches = [
            mock.patch.object(sched, "_load_credentials", return_value=creds),
            mock.patch.object(sched, "_access_token", side_effect=token),
            mock.patch("urllib.request.urlopen", side_effect=self.open),
        ]
        opener = mock.Mock()
        opener.open.side_effect = self.open
        patches.append(mock.patch("urllib.request.build_opener", return_value=opener))
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def open(self, req, timeout=0):
        self.calls.append(req)
        if req.get_method() == "GET":
            self.assertEqual(req.full_url, sched.sheets_url())
            return base.FakeResponse(json.dumps({"range": sched.TAB_RANGE, "values": self.rows}).encode())
        self.assertEqual(req.get_method(), "PUT")
        body = json.loads(req.data.decode())
        m = re.fullmatch(r"'Fox-Instructor Schedule'!([GH])(\d+):([GH])(\d+)", body["range"])
        self.assertIsNotNone(m)
        self.assertEqual(m.group(2), m.group(4))
        row = self.rows[int(m.group(2)) - 1]
        while len(row) < 8:
            row.append("")
        a = 6 if m.group(1) == "G" else 7
        b = 6 if m.group(3) == "G" else 7
        self.assertLessEqual(a, b)
        row[a:b + 1] = body["values"][0]
        updated = body["range"]
        if m.group(1) == m.group(3):
            updated = updated.split(":")[0]
        return base.FakeResponse(json.dumps({"updatedRange": updated}).encode())

    def patch(self, day="2027-01-05", body=None, auth=True, query=None):
        if body is None:
            body = {
                "instructor": "KIM",
                "notes": "=1+1",
                "expected": {"instructor": "ERRICK", "notes": ""},
            }
        ev = {
            "rawPath": "/schedule/instructors/" + day,
            "headers": {"origin": "https://preview.example.com"},
            "requestContext": {
                "http": {"method": "PATCH", "path": "/schedule/instructors/" + day},
                **({"authorizer": {"jwt": {"claims": {"sub": "staff", "email": "staff@example.com"}}}} if auth else {}),
            },
            "body": json.dumps(body),
            "queryStringParameters": query,
        }
        out = io.StringIO()
        with redirect_stdout(out):
            res = handler.handler(ev, None)
        self.logs = out.getvalue()
        return res["statusCode"], json.loads(res["body"])

    def writes(self):
        return [c for c in self.calls if c.get_method() == "PUT"]

    def test_writes_only_matching_instructor_and_notes_cells(self):
        sched.instructors_response(None)
        self.calls.clear()
        # A row inserted after caching must be accounted for by a fresh read.
        self.rows.insert(4, ["", "", "", "", "", "", "", ""])
        status, body = self.patch()
        self.assertEqual(status, 200, body)
        self.assertEqual([c.get_method() for c in self.calls], ["GET", "PUT"])
        write = self.writes()[0]
        self.assertEqual(write.get_header("Authorization"), "Bearer write-token")
        parsed = urllib.parse.urlparse(write.full_url)
        self.assertIn("/1RsQuUrxXpb2hLyRYbxqIZeMDBcGyuMWs5RkBPDsAVGg/values/", parsed.path)
        self.assertEqual(urllib.parse.unquote(parsed.path.split("/values/")[1]), "'Fox-Instructor Schedule'!G7:H7")
        self.assertEqual(urllib.parse.parse_qs(parsed.query)["valueInputOption"], ["RAW"])
        self.assertEqual(self.rows[6][6:8], ["KIM", "=1+1"])
        self.assertNotIn("sessions", sched._cache)
        log = json.loads(self.logs.strip())
        self.assertEqual(log["actor"], "staff@example.com")
        self.assertEqual(log["date"], "2027-01-05")
        self.assertEqual(log["old"], {"instructor": "ERRICK", "notes": ""})
        self.assertEqual(log["new"], {"instructor": "KIM", "notes": "=1+1"})

    def test_single_field_edits_leave_other_cell_untouched(self):
        # Many instructor cells contain formulas; editing notes must not rewrite them.
        status, _ = self.patch(body={
            "instructor": "ERRICK", "notes": "New note",
            "expected": {"instructor": "ERRICK", "notes": ""},
        })
        self.assertEqual(status, 200)
        write = self.writes()[-1]
        self.assertEqual(json.loads(write.data)["range"], "'Fox-Instructor Schedule'!H6:H6")
        self.assertEqual(json.loads(write.data)["values"], [["New note"]])
        status, _ = self.patch(body={
            "instructor": "KIM", "notes": "New note",
            "expected": {"instructor": "ERRICK", "notes": "New note"},
        })
        self.assertEqual(status, 200)
        write = self.writes()[-1]
        self.assertEqual(json.loads(write.data)["range"], "'Fox-Instructor Schedule'!G6:G6")
        self.assertEqual(json.loads(write.data)["values"], [["KIM"]])

    def test_conflict_returns_current_values_without_writing(self):
        self.rows[5] = ["", "", "TRUE", "", "1/5/2027", "Tue", "JULIUS", "Changed"]
        status, body = self.patch()
        self.assertEqual(status, 409)
        self.assertEqual(body["current"], {"instructor": "JULIUS", "notes": "Changed"})
        self.assertEqual(self.writes(), [])

    def test_rejects_other_targets_and_fields(self):
        good = {"instructor": "KIM", "notes": "", "expected": {"instructor": "ERRICK", "notes": ""}}
        for extra in ({"range": "Grades!A1"}, {"row": 2}, {"date": "2027-01-04"}, {"sheet": "Attendance"}):
            status, _ = self.patch(body={**good, **extra})
            self.assertEqual(status, 400)
        self.assertEqual(self.patch(query={"range": "Grades!A1"})[0], 400)
        self.assertEqual(self.patch(day="2027-02-30")[0], 400)
        self.assertEqual(self.patch(day="2027-01-01")[0], 404)
        self.assertEqual(self.patch(body={**good, "instructor": "Foxtrot"})[0], 400)
        self.assertEqual(
            self.patch(day="2027-01-06", body={**good, "expected": {"instructor": "-", "notes": "--"}})[0],
            400,
        )
        self.rows.append(list(self.rows[5]))
        self.assertEqual(self.patch()[0], 409)
        self.rows.pop()
        self.rows[3][6] = "SOMETHING"
        self.assertNotEqual(self.patch()[0], 200)
        self.assertEqual(self.writes(), [])
        with self.assertRaises(sched.ScheduleError):
            sched._write_cells("t", 1001, "KIM", "")

    def test_requires_authentication(self):
        status, _ = self.patch(auth=False)
        self.assertEqual(status, 401)
        self.assertEqual(self.calls, [])

    def test_read_returns_edit_data_and_refresh_bypasses_cache(self):
        status, body = sched.instructors_response(None)
        self.assertEqual(status, 200)
        self.assertEqual(body["instructors"], ["ERRICK", "JONATHAN", "JULIUS", "KIM", "-"])
        self.assertEqual(body["sessions"][2]["notes"], "Lab")
        self.assertEqual(self.scopes, ["read"])
        self.rows[7][7] = "Updated in sheet"
        _, cached = sched.instructors_response(None)
        self.assertEqual(cached["sessions"][2]["notes"], "Lab")
        _, fresh = sched.instructors_response({"refresh": "1"})
        self.assertEqual(fresh["sessions"][2]["notes"], "Updated in sheet")
        self.assertEqual(sched.CACHE_TTL_SECONDS, 60)


class TokenScopeTests(unittest.TestCase):
    def test_separate_read_and_write_tokens(self):
        sched.reset_caches()
        seen = []

        def sign(_creds, write=False):
            seen.append(write)
            return "w" if write else "r"

        def open_(req, timeout=0):
            assertion = urllib.parse.parse_qs(req.data.decode())["assertion"][0]
            return base.FakeResponse(json.dumps({"access_token": "token-" + assertion, "expires_in": 3600}).encode())

        with mock.patch.object(sched, "_sign_jwt", side_effect=sign), mock.patch("urllib.request.urlopen", side_effect=open_):
            self.assertEqual(sched._access_token({}), "token-r")
            self.assertEqual(sched._access_token({}, write=True), "token-w")
            self.assertEqual(sched._access_token({}), "token-r")
        self.assertEqual(seen, [False, True])
        sched.reset_caches()
