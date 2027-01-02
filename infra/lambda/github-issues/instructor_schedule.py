"""Cohort instructor schedule from one fixed Google Sheets tab.

Reads ONLY the tab "Fox-Instructor Schedule" of the spreadsheet
"AI CO E&W - Schedules & Grades". Other tabs hold student attendance and
grades, so the spreadsheet id and the tab range are constants here. Nothing
from the request can change which range is read.
"""
from __future__ import annotations

import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from typing import Any

# Vendored at bundle time by CDK (cryptography, for RS256 signing).
_VENDOR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "vendor")
if os.path.isdir(_VENDOR) and _VENDOR not in sys.path:
    sys.path.insert(0, _VENDOR)

SPREADSHEET_ID = "1RsQuUrxXpb2hLyRYbxqIZeMDBcGyuMWs5RkBPDsAVGg"
TAB_NAME = "Fox-Instructor Schedule"
# Fixed range: columns A-H of the instructor tab only (through NOTES).
TAB_RANGE = "'" + TAB_NAME + "'!A1:H1000"
SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly"
DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token"
SERVICE_ACCOUNT_EMAIL = "aico-sheets-reader@busbuddy-507301.iam.gserviceaccount.com"
SHEETS_SECRET_ID = os.environ.get("SHEETS_READER_SECRET_ID", "aico-transformation/google-sheets-reader")
CACHE_TTL_SECONDS = 300
MAX_WINDOW_DAYS = 400

# Foxtrot session times, America/Denver, 24h.
SESSION_TIMES = {
    0: ("16:30", "20:30"),  # Monday
    1: ("16:30", "20:30"),  # Tuesday
    5: ("07:00", "16:00"),  # Saturday
}

_cache: dict[str, Any] = {}
_token_cache: dict[str, Any] = {}


class ScheduleError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def not_shared_message(email: str) -> str:
    return (
        "The cohort schedule sheet is not shared with the portal yet. "
        "Share \"AI CO E&W - Schedules & Grades\" with " + email + " as a Viewer."
    )


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _load_credentials() -> dict:
    import boto3

    now = time.time()
    if _cache.get("creds") and _cache.get("creds_expires", 0) > now:
        return _cache["creds"]
    try:
        raw = boto3.client("secretsmanager").get_secret_value(SecretId=SHEETS_SECRET_ID).get("SecretString") or ""
        creds = json.loads(raw)
    except Exception:
        raise ScheduleError(503, "not_configured", "The schedule reader credential is not available.")
    if not isinstance(creds, dict) or not creds.get("client_email") or "PRIVATE KEY" not in str(creds.get("private_key", "")):
        raise ScheduleError(503, "not_configured", "The schedule reader credential is not configured yet.")
    _cache["creds"] = creds
    _cache["creds_expires"] = now + 300
    return creds


def _sign_jwt(creds: dict) -> str:
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    now = int(time.time())
    header = {"alg": "RS256", "typ": "JWT"}
    if creds.get("private_key_id"):
        header["kid"] = creds["private_key_id"]
    claims = {
        "iss": creds["client_email"],
        "scope": SHEETS_SCOPE,
        "aud": DEFAULT_TOKEN_URI,
        "iat": now,
        "exp": now + 3600,
    }
    signing_input = (
        _b64url(json.dumps(header, separators=(",", ":")).encode())
        + "."
        + _b64url(json.dumps(claims, separators=(",", ":")).encode())
    )
    key = serialization.load_pem_private_key(str(creds["private_key"]).encode(), password=None)
    signature = key.sign(signing_input.encode("ascii"), padding.PKCS1v15(), hashes.SHA256())
    return signing_input + "." + _b64url(signature)


def _access_token(creds: dict) -> str:
    now = time.time()
    if _token_cache.get("token") and _token_cache.get("expires", 0) > now + 60:
        return _token_cache["token"]
    body = urllib.parse.urlencode(
        {"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": _sign_jwt(creds)}
    ).encode()
    req = urllib.request.Request(
        DEFAULT_TOKEN_URI, data=body, headers={"Content-Type": "application/x-www-form-urlencoded"}, method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as res:
            payload = json.loads(res.read().decode("utf-8"))
    except Exception:
        raise ScheduleError(502, "auth_failed", "The schedule reader could not sign in to Google.")
    token = payload.get("access_token")
    if not token:
        raise ScheduleError(502, "auth_failed", "The schedule reader could not sign in to Google.")
    _token_cache["token"] = token
    _token_cache["expires"] = now + int(payload.get("expires_in", 3600))
    return token


def sheets_url() -> str:
    """The only Sheets URL this service ever calls."""
    return (
        "https://sheets.googleapis.com/v4/spreadsheets/"
        + SPREADSHEET_ID
        + "/values/"
        + urllib.parse.quote(TAB_RANGE, safe="")
        + "?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE"
    )


def fetch_tab(token: str, email: str) -> list[list[str]]:
    req = urllib.request.Request(sheets_url(), headers={"Authorization": "Bearer " + token})
    try:
        with urllib.request.urlopen(req, timeout=10) as res:
            payload = json.loads(res.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        if err.code in (401, 403):
            raise ScheduleError(403, "sheet_not_shared", not_shared_message(email))
        if err.code == 404:
            raise ScheduleError(502, "sheet_missing", "The instructor schedule tab could not be found.")
        raise ScheduleError(502, "sheets_error", "Google Sheets could not be read right now.")
    except Exception:
        raise ScheduleError(502, "sheets_error", "Google Sheets could not be read right now.")
    # Defense in depth: refuse a response that names any other tab.
    returned = str(payload.get("range", ""))
    if returned and not _range_is_tab(returned):
        raise ScheduleError(502, "unexpected_range", "Google Sheets returned an unexpected range.")
    values = payload.get("values") or []
    return [[str(c) for c in row] for row in values if isinstance(row, list)]


def _range_is_tab(a1: str) -> bool:
    tab = a1.rsplit("!", 1)[0].strip()
    if tab.startswith("'") and tab.endswith("'"):
        tab = tab[1:-1].replace("''", "'")
    return tab == TAB_NAME


def _norm(text: str) -> str:
    return re.sub(r"[^a-z]", "", text.lower())


def find_columns(rows: list[list[str]]) -> tuple[int, dict[str, int]]:
    """Locate the header. Returns (first data row index, column indexes)."""
    for i, row in enumerate(rows[:20]):
        cols = {_norm(c): j for j, c in enumerate(row) if c.strip()}
        if "date" in cols and "weekday" in cols:
            found = {"date": cols["date"], "weekday": cols["weekday"]}
            if "class" in cols:
                found["class"] = cols["class"]
            if "week" in cols:
                found["week"] = cols["week"]
            # INSTRUCTOR sits on the header row or one of the next two rows.
            last_header = i
            for k in range(i, min(i + 3, len(rows))):
                for j, c in enumerate(rows[k]):
                    n = _norm(c)
                    if n == "instructor" and "instructor" not in found:
                        found["instructor"] = j
                        last_header = k
                    if n == "notes" and "notes" not in found:
                        found["notes"] = j
                        last_header = max(last_header, k)
            if "instructor" not in found:
                break
            return last_header + 1, found
    raise ScheduleError(502, "layout", "The instructor schedule layout was not recognized.")


_DATE_FORMATS = ("%m/%d/%Y", "%m/%d/%y", "%Y-%m-%d")


def parse_date(text: str) -> date | None:
    text = text.strip()
    for fmt in _DATE_FORMATS:
        try:
            return datetime.strptime(text, fmt).date()
        except ValueError:
            continue
    return None


def _truthy(text: str) -> bool:
    return text.strip().upper() in ("TRUE", "YES", "Y", "1")


def display_name(raw: str) -> str:
    name = " ".join(raw.split())
    if name.isupper() or name.islower():
        name = name.title()
    return name


def map_sessions(rows: list[list[str]]) -> list[dict]:
    start, cols = find_columns(rows)
    sessions: list[dict] = []

    def cell(row: list[str], key: str) -> str:
        j = cols.get(key)
        return row[j].strip() if j is not None and j < len(row) else ""

    for row in rows[start:]:
        day = parse_date(cell(row, "date"))
        if day is None:
            continue
        if "class" in cols and not _truthy(cell(row, "class")):
            continue
        notes = cell(row, "notes")
        if re.search(r"\bno class\b", notes, re.I):
            continue
        instructor_raw = cell(row, "instructor")
        instructor = "" if instructor_raw in ("", "-", "--", "TBD", "tbd") else display_name(instructor_raw)
        times = SESSION_TIMES.get(day.weekday())
        sessions.append(
            {
                "date": day.isoformat(),
                "weekday": day.strftime("%a"),
                "instructor": instructor or None,
                "week": cell(row, "week") or None,
                "start": times[0] if times else None,
                "end": times[1] if times else None,
                "allDay": times is None,
            }
        )
    sessions.sort(key=lambda s: s["date"])
    return sessions


def _parse_window(params: dict) -> tuple[date | None, date | None]:
    def one(name: str) -> date | None:
        raw = (params.get(name) or "").strip()
        if not raw:
            return None
        try:
            return date.fromisoformat(raw)
        except ValueError:
            raise ScheduleError(400, "bad_range", name + " must be a date like 2027-01-04.")

    start, end = one("from"), one("to")
    if start and end:
        if end < start:
            raise ScheduleError(400, "bad_range", "to must not be before from.")
        if (end - start).days > MAX_WINDOW_DAYS:
            raise ScheduleError(400, "bad_range", "The date range can be at most " + str(MAX_WINDOW_DAYS) + " days.")
    return start, end


def _all_sessions() -> tuple[list[dict], str]:
    now = time.time()
    if isinstance(_cache.get("sessions"), list) and _cache.get("sessions_expires", 0) > now:
        return _cache["sessions"], _cache.get("email", SERVICE_ACCOUNT_EMAIL)
    creds = _load_credentials()
    email = str(creds.get("client_email") or SERVICE_ACCOUNT_EMAIL)
    rows = fetch_tab(_access_token(creds), email)
    sessions = map_sessions(rows)
    _cache["sessions"] = sessions
    _cache["sessions_expires"] = now + CACHE_TTL_SECONDS
    _cache["email"] = email
    return sessions, email


def instructors_response(params: dict | None) -> tuple[int, dict]:
    params = params or {}
    try:
        start, end = _parse_window(params)
        sessions, email = _all_sessions()
    except ScheduleError as err:
        body: dict[str, Any] = {"error": err.message, "code": err.code}
        if err.code == "sheet_not_shared":
            body["shareWith"] = _cache.get("email", SERVICE_ACCOUNT_EMAIL)
        return err.status, body
    picked = [
        s
        for s in sessions
        if (start is None or s["date"] >= start.isoformat()) and (end is None or s["date"] <= end.isoformat())
    ]
    return 200, {
        "sessions": picked,
        "timezone": "America/Denver",
        "source": "sheet",
        "shareWith": email,
    }


def reset_caches() -> None:
    _cache.clear()
    _token_cache.clear()
