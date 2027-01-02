"""GitHub Issues API for the staff portal Kanban.

Routes (Cognito JWT at API Gateway):
  GET   /issues
  GET   /assignees
  POST  /issues
  GET   /issues/{number}
  POST  /issues/{number}/comments
  PATCH /issues/{number}
  GET   /schedule/instructors
  PATCH /schedule/instructors/{date}

The GitHub token is read from Secrets Manager. Reads of the public repository
fall back to unauthenticated GitHub requests when the secret is missing or is
still the placeholder. Writes require a real token.
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import traceback
import urllib.error
import urllib.request
from datetime import date as date_cls
from typing import Any

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import instructor_schedule  # cohort instructor schedule (#74)

REPO = os.environ.get("GITHUB_REPOSITORY", "codeplatoon-devops/aico-transformation")
SECRET_ID = os.environ.get("GITHUB_TOKEN_SECRET_ID", "aico-transformation/github-token")
PLACEHOLDERS = {"", "PLACEHOLDER", "placeholder", "changeme", "TODO"}
CACHE_TTL_SECONDS = 30
GITHUB_API = "https://api.github.com"

STATUSES = ("Triage", "To Do", "In Progress", "Review", "Done")
STATUS_LABELS = {
    "Triage": "status:triage",
    "To Do": "status:to-do",
    "In Progress": "status:in-progress",
    "Review": "status:review",
    "Done": "status:done",
}
STATUS_BY_LABEL = {
    "status:triage": "Triage",
    "status:to-do": "To Do",
    "status:todo": "To Do",
    "status:in-progress": "In Progress",
    "status:review": "Review",
    "status:done": "Done",
}
TYPE_LABELS = {
    "Epic": "type:epic",
    "Story": "type:story",
    "Bug": "type:bug",
    "Chore": "type:chore",
    "Task": "type:task",
}
TYPE_BY_LABEL = {v: k for k, v in TYPE_LABELS.items()}
PRIORITY_BY_LABEL = {
    "priority:high": "High",
    "priority:medium": "Medium",
    "priority:low": "Low",
}
STATUS_COLORS = {
    "status:triage": "d4c5f9",
    "status:to-do": "c5def5",
    "status:in-progress": "fbca04",
    "status:review": "f9d0c4",
    "status:done": "0e8a16",
}

_cache: dict[str, Any] = {"expires": 0.0, "etag": None, "issues": None, "authenticated": False}
_token_cache: dict[str, Any] = {"expires": 0.0, "token": None}


class GitHubError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def _allowed_origins() -> list[str]:
    raw = os.environ.get("ALLOWED_CORS_ORIGINS", "")
    return [s.strip() for s in raw.split(",") if s.strip()]


def _origin(event: Any) -> str | None:
    if not isinstance(event, dict):
        return None
    headers = event.get("headers")
    if not isinstance(headers, dict):
        return None
    for key, value in headers.items():
        if isinstance(key, str) and key.lower() == "origin" and isinstance(value, str):
            return value
    return None


def _cors_headers(origin_header: str | None) -> dict[str, str]:
    allowed = _allowed_origins()
    origin = (origin_header or "").strip()
    allow_origin = origin if origin in allowed else (allowed[0] if allowed else "http://localhost:5173")
    return {
        "Access-Control-Allow-Origin": allow_origin,
        "Access-Control-Allow-Headers": "Authorization,Content-Type",
        "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
        "Vary": "Origin",
    }


def _json(status: int, body: object, origin: str | None, extra_headers: dict[str, str] | None = None) -> dict:
    headers = {"Content-Type": "application/json", **_cors_headers(origin)}
    if extra_headers:
        headers.update(extra_headers)
    return {"statusCode": status, "headers": headers, "body": json.dumps(body)}


def _method(event: dict) -> str:
    return ((event.get("requestContext") or {}).get("http") or {}).get("method") or event.get("httpMethod") or "GET"


def _path(event: dict) -> str:
    return event.get("rawPath") or event.get("path") or "/"


def _claims(event: dict) -> dict:
    return ((event.get("requestContext") or {}).get("authorizer") or {}).get("jwt", {}).get("claims") or {}


def _parse_body(event: dict) -> dict:
    raw = event.get("body") or ""
    if event.get("isBase64Encoded") and raw:
        import base64

        raw = base64.b64decode(raw, validate=True).decode("utf-8")
    if not isinstance(raw, str):
        raise ValueError("Invalid request body.")
    if len(raw.encode("utf-8")) > 20000:
        raise OverflowError("Request body too large.")
    if not raw.strip():
        return {}
    parsed = json.loads(raw)
    if not isinstance(parsed, dict):
        raise ValueError("Request body must be a JSON object.")
    return parsed


def _secret_token() -> str | None:
    now = time.time()
    if _token_cache["expires"] > now:
        return _token_cache["token"]
    token = None
    try:
        import boto3

        client = boto3.client("secretsmanager")
        value = client.get_secret_value(SecretId=SECRET_ID).get("SecretString") or ""
        value = value.strip()
        if value.startswith("{"):
            try:
                parsed = json.loads(value)
                value = str(parsed.get("token") or parsed.get("GITHUB_TOKEN") or "").strip()
            except json.JSONDecodeError:
                pass
        if value not in PLACEHOLDERS:
            token = value
    except Exception as err:
        print("github-issues secret read failed", type(err).__name__)
        token = None
    _token_cache["token"] = token
    _token_cache["expires"] = now + 60
    return token


def _github(method: str, path: str, token: str | None, body: object | None = None, etag: str | None = None) -> tuple[int, Any, dict[str, str]]:
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(GITHUB_API + path, data=data, method=method)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    req.add_header("User-Agent", "aico-transformation-portal")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    if etag:
        req.add_header("If-None-Match", etag)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=15) as res:
            raw = res.read().decode("utf-8")
            headers = {k.lower(): v for k, v in res.headers.items()}
            parsed = json.loads(raw) if raw else None
            return res.status, parsed, headers
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        headers = {k.lower(): v for k, v in err.headers.items()} if err.headers else {}
        if err.code == 304:
            return 304, None, headers
        try:
            parsed = json.loads(raw) if raw else None
        except json.JSONDecodeError:
            parsed = None
        message = "GitHub request failed."
        if isinstance(parsed, dict) and isinstance(parsed.get("message"), str):
            message = parsed["message"]
        raise GitHubError(err.code, message) from err
    except urllib.error.URLError as err:
        raise GitHubError(502, "Could not reach GitHub.") from err


def _label_names(issue: dict) -> list[str]:
    names = []
    for label in issue.get("labels") or []:
        if isinstance(label, str):
            names.append(label)
        elif isinstance(label, dict) and isinstance(label.get("name"), str):
            names.append(label["name"])
    return names


def _status_from_labels(labels: list[str]) -> str:
    found = [STATUS_BY_LABEL[name] for name in labels if name in STATUS_BY_LABEL]
    if not found:
        return "Triage"
    for status in reversed(STATUSES):
        if status in found:
            return status
    return found[0]


def _type_from_labels(labels: list[str]) -> str:
    for name in labels:
        if name in TYPE_BY_LABEL:
            return TYPE_BY_LABEL[name]
    if "bug" in labels:
        return "Bug"
    return "Story"


def _priority_from_labels(labels: list[str]) -> str:
    for name in labels:
        if name in PRIORITY_BY_LABEL:
            return PRIORITY_BY_LABEL[name]
    return "Medium"


def _initials(name: str) -> str:
    parts = [p for p in re.split(r"[\s._-]+", name) if p]
    if not parts:
        return "UA"
    if len(parts) == 1:
        return parts[0][:2].upper()
    return (parts[0][0] + parts[-1][0]).upper()


def map_issue(issue: dict) -> dict:
    labels = _label_names(issue)
    assignees = []
    for person in issue.get("assignees") or []:
        if isinstance(person, dict) and isinstance(person.get("login"), str):
            assignees.append(person["login"])
    if not assignees and isinstance(issue.get("assignee"), dict) and isinstance(issue["assignee"].get("login"), str):
        assignees.append(issue["assignee"]["login"])
    assignee = assignees[0] if assignees else ""
    number = issue.get("number")
    return {
        "number": number,
        "title": issue.get("title") or "",
        "body": issue.get("body") or "",
        "state": issue.get("state") or "open",
        "labels": labels,
        "type": _type_from_labels(labels),
        "status": _status_from_labels(labels),
        "priority": _priority_from_labels(labels),
        "assignee": assignee,
        "assignees": assignees,
        "assigneeInitials": _initials(assignee) if assignee else "UA",
        "dueDate": "",
        "url": issue.get("html_url") or f"https://github.com/{REPO}/issues/{number}",
    }


def _next_link(link_header: str | None) -> str | None:
    if not link_header:
        return None
    for part in link_header.split(","):
        if 'rel="next"' in part:
            match = re.search(r"<([^>]+)>", part)
            if match:
                url = match.group(1)
                if url.startswith(GITHUB_API):
                    return url[len(GITHUB_API) :]
    return None


def list_collaborators(token: str | None) -> list[dict[str, str]]:
    """Repository collaborators who can be assigned. Empty when the token cannot list them."""
    if not token:
        return []
    try:
        status, payload, _headers = _github(
            "GET",
            f"/repos/{REPO}/collaborators?per_page=100&affiliation=all",
            token,
        )
    except GitHubError as err:
        if err.status in (401, 403, 404):
            return []
        raise
    if status != 200 or not isinstance(payload, list):
        return []
    people: list[dict[str, str]] = []
    for person in payload:
        if not isinstance(person, dict):
            continue
        login = person.get("login")
        if isinstance(login, str) and login:
            people.append({"login": login})
    return people


def list_issues(token: str | None) -> list[dict]:
    issues: list[dict] = []
    path = f"/repos/{REPO}/issues?state=open&per_page=100"
    etag = _cache.get("etag") if token == _cache.get("token") else None
    first = True
    while path:
        status, payload, headers = _github("GET", path, token, etag=etag if first else None)
        if first and status == 304 and isinstance(_cache.get("issues"), list):
            _cache["expires"] = time.time() + CACHE_TTL_SECONDS
            return _cache["issues"]
        if not isinstance(payload, list):
            raise GitHubError(502, "GitHub returned an unexpected issue list.")
        for item in payload:
            if isinstance(item, dict) and "pull_request" not in item:
                issues.append(map_issue(item))
        if first:
            _cache["etag"] = headers.get("etag")
            _cache["token"] = token
        first = False
        path = _next_link(headers.get("link"))
    issues.sort(key=lambda row: row.get("number") or 0)
    issues = _apply_project_fields(token, issues)
    _cache["issues"] = issues
    _cache["authenticated"] = bool(token)
    _cache["expires"] = time.time() + CACHE_TTL_SECONDS
    return issues


_LOGIN = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$")


def _parse_assignee(value: object) -> str:
    if value is None or value == "":
        return ""
    if not isinstance(value, str) or not _LOGIN.fullmatch(value):
        raise GitHubError(400, "assignee must be a GitHub username or empty.")
    return value


def _parse_due(value: object) -> str:
    if value is None or value == "":
        return ""
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise GitHubError(400, "dueDate must be YYYY-MM-DD or empty.")
    try:
        date_cls.fromisoformat(value)
    except ValueError as err:
        raise GitHubError(400, "dueDate must be YYYY-MM-DD or empty.") from err
    return value


def _index_fields(nodes: list) -> dict:
    fields: dict[str, dict] = {}
    for node in nodes or []:
        if not isinstance(node, dict):
            continue
        name = node.get("name")
        field_id = node.get("id")
        if not isinstance(name, str) or not isinstance(field_id, str):
            continue
        options = node.get("options")
        if name in ("Status", "Priority") and isinstance(options, list):
            fields[name] = {
                "id": field_id,
                "options": {
                    opt["name"]: opt["id"]
                    for opt in options
                    if isinstance(opt, dict) and opt.get("name") and opt.get("id")
                },
            }
        elif name == "Due" and node.get("dataType") == "DATE":
            fields[name] = {"id": field_id, "dataType": "DATE"}
    return fields


def _item_values(node: dict) -> dict:
    row = {"itemId": node.get("id"), "priority": None, "status": None, "due": None}
    for fv in ((node.get("fieldValues") or {}).get("nodes")) or []:
        if not isinstance(fv, dict):
            continue
        field = (fv.get("field") or {}).get("name")
        name = fv.get("name")
        if field == "Priority" and name in ("High", "Medium", "Low"):
            row["priority"] = name
        elif field == "Status" and name in STATUS_LABELS:
            row["status"] = name
        elif field == "Due" and isinstance(fv.get("date"), str) and fv["date"]:
            row["due"] = fv["date"][:10]
    return row


PROJECT_OWNER = os.environ.get("GITHUB_PROJECT_OWNER", "codeplatoon-devops")
PROJECT_NUMBER = int(os.environ.get("GITHUB_PROJECT_NUMBER", "12"))
_project_meta: dict[str, Any] = {"expires": 0.0, "data": None}


def _graphql(token: str, query: str, variables: dict | None = None) -> dict:
    payload = json.dumps({"query": query, "variables": variables or {}}).encode("utf-8")
    req = urllib.request.Request("https://api.github.com/graphql", data=payload, method="POST")
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("Authorization", "Bearer " + token)
    req.add_header("Content-Type", "application/json")
    req.add_header("User-Agent", "aico-transformation-portal")
    try:
        with urllib.request.urlopen(req, timeout=15) as res:
            parsed = json.loads(res.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as err:
        raise GitHubError(err.code, "GitHub GraphQL request failed.") from err
    except urllib.error.URLError as err:
        raise GitHubError(502, "Could not reach GitHub.") from err
    if not isinstance(parsed, dict):
        raise GitHubError(502, "GitHub GraphQL returned an unexpected response.")
    if parsed.get("errors"):
        message = "GitHub GraphQL returned an error."
        first = parsed["errors"][0] if isinstance(parsed["errors"], list) and parsed["errors"] else None
        if isinstance(first, dict) and isinstance(first.get("message"), str):
            message = first["message"]
        raise GitHubError(403 if "not accessible" in message.lower() else 502, message)
    data = parsed.get("data")
    if not isinstance(data, dict):
        raise GitHubError(502, "GitHub GraphQL returned no data.")
    return data


def _project_fields(token: str) -> dict | None:
    now = time.time()
    if _project_meta["data"] is not None and _project_meta["expires"] > now:
        return _project_meta["data"]
    data = _graphql(
        token,
        """
        query($owner: String!, $number: Int!) {
          organization(login: $owner) {
            projectV2(number: $number) {
              id
              fields(first: 30) {
                nodes {
                  ... on ProjectV2SingleSelectField { id name options { id name } }
                  ... on ProjectV2Field { id name dataType }
                }
              }
            }
          }
        }
        """,
        {"owner": PROJECT_OWNER, "number": PROJECT_NUMBER},
    )
    project = ((data.get("organization") or {}).get("projectV2")) or {}
    if not project.get("id"):
        return None
    fields = _index_fields(((project.get("fields") or {}).get("nodes")) or [])
    meta = {"id": project["id"], "fields": fields}
    _project_meta["data"] = meta
    _project_meta["expires"] = now + 300
    return meta


def _project_items(token: str) -> dict[int, dict]:
    meta = _project_fields(token)
    if not meta:
        return {}
    items: dict[int, dict] = {}
    cursor = None
    while True:
        data = _graphql(
            token,
            """
            query($owner: String!, $number: Int!, $cursor: String) {
              organization(login: $owner) {
                projectV2(number: $number) {
                  items(first: 100, after: $cursor) {
                    pageInfo { hasNextPage endCursor }
                    nodes {
                      id
                      content { ... on Issue { number } }
                      fieldValues(first: 20) {
                        nodes {
                          ... on ProjectV2ItemFieldSingleSelectValue {
                            name
                            field { ... on ProjectV2SingleSelectField { name } }
                          }
                          ... on ProjectV2ItemFieldDateValue {
                            date
                            field { ... on ProjectV2Field { name } }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
            """,
            {"owner": PROJECT_OWNER, "number": PROJECT_NUMBER, "cursor": cursor},
        )
        page = (((data.get("organization") or {}).get("projectV2") or {}).get("items")) or {}
        for node in page.get("nodes") or []:
            if not isinstance(node, dict):
                continue
            content = node.get("content") or {}
            number = content.get("number")
            if not isinstance(number, int):
                continue
            items[number] = _item_values(node)
        info = page.get("pageInfo") or {}
        if not info.get("hasNextPage"):
            break
        cursor = info.get("endCursor")
    return items


def _apply_project_fields(token: str | None, issues: list[dict]) -> list[dict]:
    if not token:
        return issues
    try:
        items = _project_items(token)
    except Exception as err:
        print("github-issues project read failed", type(err).__name__)
        return issues
    for issue in issues:
        row = items.get(issue.get("number"))
        if not row:
            continue
        if row.get("priority"):
            issue["priority"] = row["priority"]
        # Status labels remain the source of truth for Kanban columns.
        if row.get("status"):
            issue["projectStatus"] = row["status"]
        if row.get("due"):
            issue["dueDate"] = row["due"]
    return issues


def _set_project_select(token: str, item_id: str, field_name: str, option_name: str) -> None:
    meta = _project_fields(token)
    if not meta:
        return
    field = (meta.get("fields") or {}).get(field_name) or {}
    option_id = (field.get("options") or {}).get(option_name)
    if not field.get("id") or not option_id:
        return
    _graphql(
        token,
        """
        mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
          updateProjectV2ItemFieldValue(input: {
            projectId: $project
            itemId: $item
            fieldId: $field
            value: { singleSelectOptionId: $option }
          }) { projectV2Item { id } }
        }
        """,
        {"project": meta["id"], "item": item_id, "field": field["id"], "option": option_id},
    )


def _set_project_date(token: str, item_id: str, date_value: str | None) -> None:
    meta = _project_fields(token)
    if not meta:
        return
    field = (meta.get("fields") or {}).get("Due") or {}
    field_id = field.get("id")
    if not field_id:
        return
    if not date_value:
        _graphql(
            token,
            """
            mutation($project: ID!, $item: ID!, $field: ID!) {
              clearProjectV2ItemFieldValue(input: {
                projectId: $project
                itemId: $item
                fieldId: $field
              }) { projectV2Item { id } }
            }
            """,
            {"project": meta["id"], "item": item_id, "field": field_id},
        )
        return
    _graphql(
        token,
        """
        mutation($project: ID!, $item: ID!, $field: ID!, $date: Date!) {
          updateProjectV2ItemFieldValue(input: {
            projectId: $project
            itemId: $item
            fieldId: $field
            value: { date: $date }
          }) { projectV2Item { id } }
        }
        """,
        {"project": meta["id"], "item": item_id, "field": field_id, "date": date_value},
    )


def _sync_project_item(
    token: str,
    issue: dict,
    status: str | None,
    priority: str | None,
    add_if_missing: bool,
    due: str | None = None,
) -> None:
    try:
        meta = _project_fields(token)
        if not meta:
            return
        number = issue.get("number")
        items = _project_items(token)
        row = items.get(number) if isinstance(number, int) else None
        item_id = row.get("itemId") if row else None
        if not item_id and add_if_missing:
            content_id = issue.get("node_id")
            if not isinstance(content_id, str) or not content_id:
                return
            data = _graphql(
                token,
                """
                mutation($project: ID!, $content: ID!) {
                  addProjectV2ItemById(input: { projectId: $project, contentId: $content }) {
                    item { id }
                  }
                }
                """,
                {"project": meta["id"], "content": content_id},
            )
            item_id = (((data.get("addProjectV2ItemById") or {}).get("item")) or {}).get("id")
        if not item_id:
            return
        if status:
            _set_project_select(token, item_id, "Status", status)
        if priority:
            _set_project_select(token, item_id, "Priority", priority)
        if due is not None:
            _set_project_date(token, item_id, due or None)
    except Exception as err:
        print("github-issues project sync failed", type(err).__name__)


def _ensure_label(token: str, name: str) -> None:
    try:
        _github("GET", f"/repos/{REPO}/labels/{urllib.request.quote(name)}", token)
        return
    except GitHubError as err:
        if err.status != 404:
            raise
    try:
        _github(
            "POST",
            f"/repos/{REPO}/labels",
            token,
            {"name": name, "color": STATUS_COLORS.get(name, "ededed"), "description": "Portal Kanban status"},
        )
    except GitHubError as err:
        if err.status != 422:
            raise


def _invalidate() -> None:
    _cache["expires"] = 0.0
    _cache["issues"] = None
    _cache["etag"] = None


def _parse_labels(value: object) -> list[str]:
    if not isinstance(value, list):
        raise GitHubError(400, "labels must be a list of strings.")
    if len(value) > 20:
        raise GitHubError(400, "At most 20 labels are allowed.")
    out: list[str] = []
    seen: set[str] = set()
    for item in value:
        if not isinstance(item, str):
            raise GitHubError(400, "Each label must be a string.")
        cleaned = item.strip()
        if not cleaned:
            continue
        if len(cleaned) > 50 or any(ord(ch) < 32 for ch in cleaned):
            raise GitHubError(400, "Each label must be 1-50 printable characters.")
        if cleaned in STATUS_BY_LABEL or cleaned in TYPE_BY_LABEL:
            continue
        key = cleaned.lower()
        if key not in seen:
            seen.add(key)
            out.append(cleaned)
    return out


def create_issue(token: str, body: dict) -> dict:
    title = body.get("title")
    text = body.get("body", "")
    kind = body.get("type", "Story")
    if not isinstance(title, str) or not title.strip():
        raise GitHubError(400, "title is required.")
    if len(title.strip()) > 500:
        raise GitHubError(400, "title exceeds 500 characters.")
    if text is None:
        text = ""
    if not isinstance(text, str):
        raise GitHubError(400, "body must be a string.")
    if len(text) > 8000:
        raise GitHubError(400, "body exceeds 8000 characters.")
    if kind not in TYPE_LABELS:
        raise GitHubError(400, "type must be Epic, Story, Bug, Chore, or Task.")
    status = body.get("status", "Triage")
    if status not in STATUS_LABELS:
        raise GitHubError(400, "status must be Triage, To Do, In Progress, Review, or Done.")
    priority = body.get("priority", "Medium")
    if priority not in ("High", "Medium", "Low"):
        raise GitHubError(400, "priority must be High, Medium, or Low.")
    assignee = _parse_assignee(body.get("assignee")) if "assignee" in body else ""
    due = _parse_due(body.get("dueDate")) if "dueDate" in body else None
    extra_labels = _parse_labels(body.get("labels")) if "labels" in body else []
    labels = [TYPE_LABELS[kind], STATUS_LABELS[status], *extra_labels]
    _ensure_label(token, STATUS_LABELS[status])
    payload: dict[str, Any] = {"title": title.strip(), "body": text, "labels": labels}
    if assignee:
        payload["assignees"] = [assignee]
    _, created, _ = _github("POST", f"/repos/{REPO}/issues", token, payload)
    if not isinstance(created, dict):
        raise GitHubError(502, "GitHub did not return the created issue.")
    _sync_project_item(token, created, status, priority, True, due)
    mapped = map_issue(created)
    mapped["priority"] = priority
    if due:
        mapped["dueDate"] = due
    _invalidate()
    return mapped


def update_issue(token: str, number: int, body: dict) -> dict:
    if "status" in body and body.get("status") not in STATUS_LABELS:
        raise GitHubError(400, "status must be Triage, To Do, In Progress, Review, or Done.")
    if "type" in body and body.get("type") not in TYPE_LABELS:
        raise GitHubError(400, "type must be Epic, Story, Bug, Chore, or Task.")
    if "assignee" in body:
        _parse_assignee(body.get("assignee"))
    due = _parse_due(body.get("dueDate")) if "dueDate" in body else None
    priority = None
    if "priority" in body:
        priority = body.get("priority")
        if priority not in ("High", "Medium", "Low"):
            raise GitHubError(400, "priority must be High, Medium, or Low.")
    custom_labels = _parse_labels(body.get("labels")) if "labels" in body else None
    state = None
    if "state" in body:
        state = body.get("state")
        if state not in ("open", "closed"):
            raise GitHubError(400, "state must be open or closed.")
    _, current, _ = _github("GET", f"/repos/{REPO}/issues/{number}", token)
    if not isinstance(current, dict) or "pull_request" in current:
        raise GitHubError(404, "Issue not found.")
    labels = _label_names(current)
    patch: dict[str, Any] = {}
    if "title" in body:
        title = body.get("title")
        if not isinstance(title, str) or not title.strip():
            raise GitHubError(400, "title must be a non-empty string.")
        if len(title.strip()) > 500:
            raise GitHubError(400, "title exceeds 500 characters.")
        patch["title"] = title.strip()
    if "body" in body:
        text = body.get("body")
        if not isinstance(text, str):
            raise GitHubError(400, "body must be a string.")
        if len(text) > 8000:
            raise GitHubError(400, "body exceeds 8000 characters.")
        patch["body"] = text
    if "status" in body:
        status = body.get("status")
        if status not in STATUS_LABELS:
            raise GitHubError(400, "status must be Triage, To Do, In Progress, Review, or Done.")
        wanted = STATUS_LABELS[status]
        _ensure_label(token, wanted)
        kept = [name for name in labels if name not in STATUS_BY_LABEL]
        kept.append(wanted)
        patch["labels"] = kept
    if "type" in body:
        kind = body.get("type")
        if kind not in TYPE_LABELS:
            raise GitHubError(400, "type must be Epic, Story, Bug, Chore, or Task.")
        base = patch.get("labels", labels)
        kept = [name for name in base if name not in TYPE_BY_LABEL]
        kept.append(TYPE_LABELS[kind])
        patch["labels"] = kept
    if custom_labels is not None:
        base = patch.get("labels", labels)
        managed = [name for name in base if name in STATUS_BY_LABEL or name in TYPE_BY_LABEL]
        patch["labels"] = [*managed, *custom_labels]
    if "assignee" in body:
        assignee = _parse_assignee(body.get("assignee"))
        patch["assignees"] = [assignee] if assignee else []
    if state is not None:
        patch["state"] = state
    if not patch and due is None and priority is None:
        raise GitHubError(400, "Provide status, title, body, type, assignee, priority, dueDate, labels, or state.")
    if patch:
        _, updated, _ = _github("PATCH", f"/repos/{REPO}/issues/{number}", token, patch)
        if not isinstance(updated, dict):
            raise GitHubError(502, "GitHub did not return the updated issue.")
    else:
        updated = current
    if "status" in body or due is not None or priority is not None:
        _sync_project_item(
            token,
            updated,
            body.get("status") if "status" in body else None,
            priority,
            True,
            due,
        )
    mapped = map_issue(updated)
    try:
        row = _project_items(token).get(number)
        if row and row.get("priority"):
            mapped["priority"] = row["priority"]
        if row and row.get("due") and due is None:
            mapped["dueDate"] = row["due"]
    except Exception as err:
        print("github-issues project priority read failed", type(err).__name__)
    if due is not None:
        mapped["dueDate"] = due
    if priority is not None:
        mapped["priority"] = priority
    _invalidate()
    return mapped



DETAIL_COMMENTS = 5
DETAIL_LINKS = 12
_ISSUE_REF = re.compile(r"(?<![\w/])#(\d+)\b")
_ISSUE_URL_REF = re.compile(r"github\.com/" + re.escape(REPO) + r"/issues/(\d+)", re.IGNORECASE)


def _comment_view(comment: dict) -> dict:
    user = comment.get("user") if isinstance(comment.get("user"), dict) else {}
    return {
        "id": comment.get("id"),
        "author": user.get("login") or "ghost",
        "body": comment.get("body") or "",
        "createdAt": comment.get("created_at") or "",
        "updatedAt": comment.get("updated_at") or "",
        "url": comment.get("html_url") or "",
    }


def _linked_view(node: dict, relation: str) -> dict:
    return {
        "number": node.get("number"),
        "title": node.get("title") or "",
        "state": (node.get("state") or "").lower(),
        "url": node.get("url") or "",
        "relation": relation,
    }


def _issue_links(token: str | None, number: int, texts: list[str]) -> list[dict]:
    """Parent, sub-issues, tracked issues, and #N references. Best effort: failures return what was found."""
    links: list[dict] = []
    seen = {number}

    def add(node: object, relation: str) -> None:
        if not isinstance(node, dict) or not isinstance(node.get("number"), int):
            return
        if node["number"] in seen:
            return
        seen.add(node["number"])
        links.append(_linked_view(node, relation))

    owner, _, name = REPO.partition("/")
    if token:
        try:
            data = _graphql(
                token,
                """
                query($owner: String!, $name: String!, $number: Int!) {
                  repository(owner: $owner, name: $name) {
                    issue(number: $number) {
                      parent { number title state url }
                      subIssues(first: 20) { nodes { number title state url } }
                      trackedIssues(first: 20) { nodes { number title state url } }
                      trackedInIssues(first: 20) { nodes { number title state url } }
                    }
                  }
                }
                """,
                {"owner": owner, "name": name, "number": number},
            )
            issue = ((data.get("repository") or {}).get("issue")) or {}
            add(issue.get("parent"), "parent")
            for node in ((issue.get("subIssues") or {}).get("nodes")) or []:
                add(node, "sub-issue")
            for node in ((issue.get("trackedIssues") or {}).get("nodes")) or []:
                add(node, "tracked")
            for node in ((issue.get("trackedInIssues") or {}).get("nodes")) or []:
                add(node, "tracked in")
        except Exception as err:
            print("github-issues detail links failed", type(err).__name__)

    refs: list[int] = []
    for text in texts:
        for pattern in (_ISSUE_REF, _ISSUE_URL_REF):
            for match in pattern.finditer(text or ""):
                ref = int(match.group(1))
                if ref not in refs:
                    refs.append(ref)
    for ref in refs:
        if len(links) >= DETAIL_LINKS:
            break
        if ref in seen:
            continue
        try:
            _, payload, _ = _github("GET", f"/repos/{REPO}/issues/{ref}", token)
        except GitHubError:
            continue
        if isinstance(payload, dict) and "pull_request" not in payload:
            add(payload | {"url": payload.get("html_url") or ""}, "referenced")
    return links[:DETAIL_LINKS]


def get_issue_detail(token: str | None, number: int) -> dict:
    _, issue, _ = _github("GET", f"/repos/{REPO}/issues/{number}", token)
    if not isinstance(issue, dict) or "pull_request" in issue:
        raise GitHubError(404, "Issue not found.")
    mapped = map_issue(issue)
    mapped = _apply_project_fields(token, [mapped])[0]
    user = issue.get("user") if isinstance(issue.get("user"), dict) else {}
    mapped["author"] = user.get("login") or ""
    mapped["createdAt"] = issue.get("created_at") or ""
    mapped["updatedAt"] = issue.get("updated_at") or ""
    mapped["closedAt"] = issue.get("closed_at") or ""
    mapped["commentCount"] = issue.get("comments") if isinstance(issue.get("comments"), int) else 0
    milestone = issue.get("milestone")
    mapped["milestone"] = milestone.get("title") if isinstance(milestone, dict) else ""

    comments: list[dict] = []
    count = mapped["commentCount"]
    if count:
        last_page = max(1, -(-count // 100))
        try:
            _, payload, _ = _github(
                "GET", f"/repos/{REPO}/issues/{number}/comments?per_page=100&page={last_page}", token
            )
            if isinstance(payload, list):
                comments = [_comment_view(c) for c in payload if isinstance(c, dict)]
        except GitHubError as err:
            print("github-issues detail comments failed", err.status)
    comments.sort(key=lambda c: c.get("createdAt") or "", reverse=True)
    mapped["comments"] = comments[:DETAIL_COMMENTS]
    texts = [mapped.get("body") or ""] + [c.get("body") or "" for c in comments]
    mapped["linked"] = _issue_links(token, number, texts)
    return mapped



def add_issue_comment(token: str, number: int, body: dict) -> dict:
    text = body.get("body")
    if not isinstance(text, str) or not text.strip():
        raise GitHubError(400, "body is required.")
    if len(text) > 8000:
        raise GitHubError(400, "body exceeds 8000 characters.")
    _, issue, _ = _github("GET", f"/repos/{REPO}/issues/{number}", token)
    if not isinstance(issue, dict) or "pull_request" in issue:
        raise GitHubError(404, "Issue not found.")
    _, created, _ = _github("POST", f"/repos/{REPO}/issues/{number}/comments", token, {"body": text})
    if not isinstance(created, dict):
        raise GitHubError(502, "GitHub did not return the created comment.")
    _invalidate()
    return _comment_view(created)


def _comment_path(path: str) -> int | None:
    match = re.fullmatch(r"/issues/(\d+)/comments", path.rstrip("/") or "/")
    if not match:
        return None
    return int(match.group(1))


def _issue_number(path: str) -> int | None:
    match = re.fullmatch(r"/issues/(\d+)", path.rstrip("/") or "/")
    if not match:
        return None
    return int(match.group(1))


def handler(event, context):
    origin = _origin(event)
    try:
        if not isinstance(event, dict):
            return _json(400, {"error": "Invalid request event."}, origin)
        method = _method(event)
        if method == "OPTIONS":
            return {"statusCode": 204, "headers": _cors_headers(origin), "body": ""}
        claims = _claims(event)
        if not claims.get("sub"):
            return _json(401, {"error": "Unauthorized — staff sign-in required."}, origin)

        path = _path(event).rstrip("/") or "/"
        path_only = path
        schedule_edit = re.fullmatch(r"/schedule/instructors/([^/]+)", path_only)
        if schedule_edit:
            if method != "PATCH":
                return _json(405, {"error": "Method not allowed."}, origin)
            actor = str(claims.get("email") or "").strip()
            if not actor:
                return _json(403, {"error": "A signed-in staff email is required to edit the schedule."}, origin)
            try:
                body = _parse_body(event)
            except OverflowError:
                return _json(413, {"error": "Request body too large."}, origin)
            except (ValueError, UnicodeError):
                return _json(400, {"error": "Invalid JSON body."}, origin)
            status, result = instructor_schedule.update_session(
                schedule_edit.group(1), body, actor, event.get("queryStringParameters")
            )
            return _json(status, result, origin)
        if method == "GET" and path_only == "/schedule/instructors":
            status, body = instructor_schedule.instructors_response(event.get("queryStringParameters"))
            return _json(status, body, origin)

        token = _secret_token()

        if method == "GET" and path == "/assignees":
            return _json(200, {"assignees": list_collaborators(token)}, origin)

        if method == "GET" and path == "/issues":
            now = time.time()
            if isinstance(_cache.get("issues"), list) and _cache.get("expires", 0) > now and _cache.get("token") == token:
                issues = _cache["issues"]
            else:
                issues = list_issues(token)
            return _json(
                200,
                {
                    "issues": issues,
                    "repository": REPO,
                    "authenticated": bool(token),
                    "writesEnabled": bool(token),
                },
                origin,
            )

        if method == "POST" and path == "/issues":
            if not token:
                return _json(503, {"error": "GitHub writes need a token in Secrets Manager (aico-transformation/github-token)."}, origin)
            try:
                body = _parse_body(event)
            except OverflowError:
                return _json(413, {"error": "Request body too large."}, origin)
            except (ValueError, json.JSONDecodeError):
                return _json(400, {"error": "Invalid JSON body."}, origin)
            return _json(201, {"issue": create_issue(token, body)}, origin)

        comment_number = _comment_path(path)
        if method == "POST" and comment_number is not None:
            if not token:
                return _json(503, {"error": "GitHub writes need a token in Secrets Manager (aico-transformation/github-token)."}, origin)
            try:
                body = _parse_body(event)
            except OverflowError:
                return _json(413, {"error": "Request body too large."}, origin)
            except (ValueError, json.JSONDecodeError):
                return _json(400, {"error": "Invalid JSON body."}, origin)
            return _json(201, {"comment": add_issue_comment(token, comment_number, body)}, origin)

        number = _issue_number(path)
        if method == "GET" and number is not None:
            return _json(200, {"issue": get_issue_detail(token, number)}, origin)

        number = _issue_number(path)
        if method == "PATCH" and number is not None:
            if not token:
                return _json(503, {"error": "GitHub writes need a token in Secrets Manager (aico-transformation/github-token)."}, origin)
            try:
                body = _parse_body(event)
            except OverflowError:
                return _json(413, {"error": "Request body too large."}, origin)
            except (ValueError, json.JSONDecodeError):
                return _json(400, {"error": "Invalid JSON body."}, origin)
            return _json(200, {"issue": update_issue(token, number, body)}, origin)

        if method not in ("GET", "POST", "PATCH"):
            return _json(405, {"error": "Method not allowed."}, origin)
        return _json(404, {"error": "Not found."}, origin)
    except GitHubError as err:
        status = err.status if err.status in (400, 401, 403, 404, 409, 422) else 502
        if err.status == 403 and "rate limit" in err.message.lower():
            status = 429
        message = err.message
        if status == 502:
            message = "GitHub could not complete the request."
        return _json(status, {"error": message}, origin)
    except Exception:
        traceback.print_exc()
        return _json(500, {"error": "The issues service could not complete the request."}, origin)
