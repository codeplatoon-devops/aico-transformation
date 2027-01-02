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
import threading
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
SHEETS_WRITE_SCOPE = "https://www.googleapis.com/auth/spreadsheets"
INSTRUCTOR_COL = 6  # G
NOTES_COL = 7  # H
MAX_NOTES = 1000
DEFAULT_TOKEN_URI = "https://oauth2.googleapis.com/token"
SERVICE_ACCOUNT_EMAIL = "aico-sheets-reader@busbuddy-507301.iam.gserviceaccount.com"
SHEETS_SECRET_ID = os.environ.get("SHEETS_READER_SECRET_ID", "aico-transformation/google-sheets-reader")
CACHE_TTL_SECONDS = 60
MAX_WINDOW_DAYS = 400

# Foxtrot session times, America/Denver, 24h.
SESSION_TIMES = {
    0: ("16:30", "20:30"),  # Monday
    1: ("16:30", "20:30"),  # Tuesday
    5: ("07:00", "16:00"),  # Saturday
}

_cache: dict[str, Any] = {}
_token_cache: dict[str, Any] = {}
_write_token_cache: dict[str, Any] = {}
_write_lock = threading.Lock()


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


def _sign_jwt(creds: dict, write: bool = False) -> str:
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    now = int(time.time())
    header = {"alg": "RS256", "typ": "JWT"}
    if creds.get("private_key_id"):
        header["kid"] = creds["private_key_id"]
    claims = {
        "iss": creds["client_email"],
        "scope": SHEETS_WRITE_SCOPE if write else SHEETS_SCOPE,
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


def _access_token(creds: dict, write: bool = False) -> str:
    now = time.time()
    cache = _write_token_cache if write else _token_cache
    if cache.get("token") and cache.get("expires", 0) > now + 60:
        return cache["token"]
    body = urllib.parse.urlencode(
        {"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion": _sign_jwt(creds, write=True) if write else _sign_jwt(creds)}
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
    cache["token"] = token
    cache["expires"] = now + int(payload.get("expires_in", 3600))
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
    if not returned or not _range_is_tab(returned):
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

    def raw(row: list[str], key: str) -> str:
        j = cols.get(key)
        return row[j] if j is not None and j < len(row) else ""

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
                "notes": raw(row, "notes"),
                "instructorValue": raw(row, "instructor"),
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


def _allowed_instructors(rows: list[list[str]]) -> list[str]:
    """Instructor values already used below the header on this tab, plus '-' for unassigned."""
    start, cols = find_columns(rows)
    j = cols["instructor"]
    names: set[str] = set()
    for row in rows[start:]:
        day = parse_date(row[cols["date"]]) if cols["date"] < len(row) else None
        if day is None or j >= len(row):
            continue
        value = row[j].strip()
        if value in ("", "-", "--") or value.upper() == "TBD":
            continue
        names.add(value)
    return sorted(names, key=str.casefold) + ["-"]


def _invalidate() -> None:
    _cache.pop("sessions", None)
    _cache.pop("sessions_expires", None)
    _cache.pop("instructors", None)


def _all_sessions(refresh: bool = False) -> tuple[list[dict], str]:
    now = time.time()
    if not refresh and isinstance(_cache.get("sessions"), list) and _cache.get("sessions_expires", 0) > now:
        return _cache["sessions"], _cache.get("email", SERVICE_ACCOUNT_EMAIL)
    creds = _load_credentials()
    email = str(creds.get("client_email") or SERVICE_ACCOUNT_EMAIL)
    rows = fetch_tab(_access_token(creds), email)
    sessions = map_sessions(rows)
    _cache["instructors"] = _allowed_instructors(rows)
    _cache["sessions"] = sessions
    _cache["sessions_expires"] = now + CACHE_TTL_SECONDS
    _cache["email"] = email
    return sessions, email


def instructors_response(params: dict | None) -> tuple[int, dict]:
    params = params or {}
    try:
        start, end = _parse_window(params)
        sessions, email = _all_sessions(refresh=params.get("refresh") == "1")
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
        "instructors": list(_cache.get("instructors", ["-"])),
        "timezone": "America/Denver",
        "source": "sheet",
        "shareWith": email,
    }


def _audit(actor: str, day: str, result: str, old: dict | None = None, new: dict | None = None, row: int | None = None) -> None:
    print(json.dumps({
        "event": "instructor_schedule_write",
        "actor": actor,
        "date": day,
        "result": result,
        "range": ("'" + TAB_NAME + "'!G" + str(row) + ":H" + str(row)) if row else None,
        "old": old,
        "new": new,
    }, ensure_ascii=True))


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _write_cells(token: str, row: int, instructor: str | None, notes: str | None) -> None:
    """Write only G:H of one server-determined row on the instructor tab.

    None means the field is unchanged. Leave that cell untouched so existing
    formulas and rich text survive an edit to the other field.
    """
    if type(row) is not int or row < 1 or row > 1000:
        raise ScheduleError(400, "bad_row", "That schedule row cannot be edited.")
    n = str(row)
    if instructor is not None and notes is not None:
        cells, values = "G" + n + ":H" + n, [instructor, notes]
    elif instructor is not None:
        cells, values = "G" + n + ":G" + n, [instructor]
    elif notes is not None:
        cells, values = "H" + n + ":H" + n, [notes]
    else:
        raise ScheduleError(400, "bad_request", "No schedule change was provided.")
    target = "'" + TAB_NAME + "'!" + cells
    query = urllib.parse.urlencode({
        "valueInputOption": "RAW",
        "includeValuesInResponse": "false",
        "fields": "updatedRange,updatedRows,updatedCells",
    })
    url = (
        "https://sheets.googleapis.com/v4/spreadsheets/"
        + SPREADSHEET_ID
        + "/values/"
        + urllib.parse.quote(target, safe="")
        + "?"
        + query
    )
    data = json.dumps({
        "range": target,
        "majorDimension": "ROWS",
        "values": [values],
    }).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        method="PUT",
    )
    try:
        with urllib.request.build_opener(_NoRedirect()).open(req, timeout=10) as res:
            payload = json.loads(res.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        if err.code in (401, 403):
            if err.code == 401:
                _write_token_cache.clear()
            raise ScheduleError(403, "write_forbidden", "The portal could not save to the sheet. The service account needs Editor access to the spreadsheet.")
        raise ScheduleError(502, "write_failed", "Google Sheets did not confirm the change. Refresh the calendar to check the current values.")
    except Exception:
        raise ScheduleError(502, "write_failed", "Google Sheets did not confirm the change. Refresh the calendar to check the current values.")
    # Google returns a single-cell range such as H63:H63 in shortened form (H63).
    accepted = {target}
    if (instructor is None) != (notes is None):
        col = "H" if instructor is None else "G"
        accepted.add("'" + TAB_NAME + "'!" + col + n)
    if payload.get("updatedRange") not in accepted:
        raise ScheduleError(502, "unexpected_write", "Google Sheets returned an unexpected result. Refresh the calendar to check the current values.")


def _validate_patch(day_text: str, body: dict) -> tuple[date, str, str, dict]:
    try:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day_text):
            raise ValueError()
        day = date.fromisoformat(day_text)
    except ValueError:
        raise ScheduleError(400, "bad_date", "The date must look like 2027-01-04.")
    if not isinstance(body, dict) or set(body) != {"instructor", "notes", "expected"}:
        raise ScheduleError(400, "bad_body", "Only instructor, notes, and the expected current values can be sent.")
    expected = body["expected"]
    if not isinstance(expected, dict) or set(expected) != {"instructor", "notes"}:
        raise ScheduleError(400, "bad_body", "The expected current instructor and notes are required.")
    values = [body["instructor"], body["notes"], expected["instructor"], expected["notes"]]
    if not all(isinstance(v, str) for v in values):
        raise ScheduleError(400, "bad_body", "Instructor and notes must be text.")
    notes = body["notes"]
    if len(notes) > MAX_NOTES:
        raise ScheduleError(400, "bad_notes", "Notes can be at most " + str(MAX_NOTES) + " characters.")
    if any((ord(c) < 32 and c not in ("\n", "\t")) or ord(c) == 127 for c in notes):
        raise ScheduleError(400, "bad_notes", "Notes contain unsupported characters.")
    return day, body["instructor"], notes, expected


def update_session(day_text: str, body: dict, actor: str, params: dict | None = None) -> tuple[int, dict]:
    old = None
    new = None
    row_number = None
    try:
        if params:
            raise ScheduleError(400, "bad_request", "This route does not accept query parameters.")
        day, instructor, notes, expected = _validate_patch(day_text, body)
        with _write_lock:
            creds = _load_credentials()
            email = str(creds.get("client_email") or SERVICE_ACCOUNT_EMAIL)
            token = _access_token(creds, write=True)
            # Never use the cache for a write: determine the row from a fresh read.
            rows = fetch_tab(token, email)
            first, cols = find_columns(rows)
            if cols.get("date") != 4 or cols.get("instructor") != INSTRUCTOR_COL or cols.get("notes") != NOTES_COL:
                raise ScheduleError(409, "layout_changed", "The instructor schedule columns have changed, so nothing was saved.")
            matches = [
                i for i in range(first, len(rows))
                if len(rows[i]) > 4 and parse_date(rows[i][4]) == day
            ]
            if not matches:
                raise ScheduleError(404, "not_found", "There is no row for that date on the instructor schedule.")
            if len(matches) != 1:
                raise ScheduleError(409, "duplicate_date", "The instructor schedule has more than one row for that date, so nothing was saved.")
            i = matches[0]
            if i >= 1000:
                raise ScheduleError(400, "bad_row", "That schedule row cannot be edited.")
            row = rows[i]
            current = {
                "instructor": row[INSTRUCTOR_COL] if len(row) > INSTRUCTOR_COL else "",
                "notes": row[NOTES_COL] if len(row) > NOTES_COL else "",
            }
            row_number = i + 1
            old = current
            if current != expected:
                _invalidate()
                _audit(actor, day.isoformat(), "conflict", current, None, row_number)
                return 409, {
                    "error": "This session changed in the sheet since you opened it. Nothing was saved. Review the current values and try again.",
                    "code": "conflict",
                    "current": current,
                }
            if "class" in cols:
                flag = row[cols["class"]] if len(row) > cols["class"] else ""
                if not _truthy(flag):
                    raise ScheduleError(400, "not_class", "That date is not a class day.")
            if re.search(r"\bno class\b", current["notes"], re.I):
                raise ScheduleError(400, "not_class", "That date is marked as no class.")
            if instructor != current["instructor"] and instructor not in _allowed_instructors(rows):
                raise ScheduleError(400, "bad_instructor", "Choose an instructor from the list.")
            new = {"instructor": instructor, "notes": notes}
            if new == current:
                return 200, {"saved": False, "date": day.isoformat(), "current": current}
            try:
                _write_cells(
                    token,
                    row_number,
                    instructor if instructor != current["instructor"] else None,
                    notes if notes != current["notes"] else None,
                )
            finally:
                _invalidate()
            _audit(actor, day.isoformat(), "saved", old, new, row_number)
            return 200, {"saved": True, "date": day.isoformat(), "current": new}
    except ScheduleError as err:
        payload: dict[str, Any] = {"error": err.message, "code": err.code}
        if err.code == "sheet_not_shared":
            payload["shareWith"] = SERVICE_ACCOUNT_EMAIL
        _audit(actor, day_text if re.fullmatch(r"\d{4}-\d{2}-\d{2}", day_text or "") else "", err.code, old, new, row_number)
        return err.status, payload


def reset_caches() -> None:
    _cache.clear()
    _token_cache.clear()
    _write_token_cache.clear()
