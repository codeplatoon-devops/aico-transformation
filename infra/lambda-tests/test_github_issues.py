import json
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
os.environ["ALLOWED_CORS_ORIGINS"] = "https://preview.example.com,http://localhost:5173"

import importlib.util

_spec = importlib.util.spec_from_file_location(
    "github_issues_handler",
    ROOT / "infra/lambda/github-issues/handler.py",
)
handler = importlib.util.module_from_spec(_spec)
assert _spec.loader is not None
_spec.loader.exec_module(handler)

ORIGIN = "https://preview.example.com"


def event(method, path, body=None, auth=True):
    ev = {
        "version": "2.0",
        "rawPath": path,
        "headers": {"origin": ORIGIN, "content-type": "application/json"},
        "requestContext": {"http": {"method": method, "path": path}},
        "isBase64Encoded": False,
    }
    if auth:
        ev["requestContext"]["authorizer"] = {"jwt": {"claims": {"sub": "staff-1"}}}
    if body is not None:
        ev["body"] = json.dumps(body)
    return ev


ISSUE = {
    "number": 9,
    "title": "Connect Kanban",
    "body": "Map issues to the board.",
    "state": "open",
    "labels": [{"name": "type:story"}, {"name": "status:review"}],
    "assignees": [{"login": "Bigessfour"}],
    "html_url": "https://github.com/codeplatoon-devops/aico-transformation/issues/9",
}


class GitHubIssuesTests(unittest.TestCase):
    def setUp(self):
        handler._cache.update({"expires": 0.0, "etag": None, "issues": None, "authenticated": False, "token": None})
        handler._token_cache.update({"expires": 0.0, "token": None})

    def test_assignees_lists_collaborators_and_hides_forbidden(self):
        people = [{"login": "Bigessfour"}, {"login": "troy"}]

        def fake_github(method, path, token, body=None, etag=None):
            if path.startswith("/repos/") and "/collaborators" in path:
                return 200, people, {}
            raise AssertionError(path)

        with mock.patch.object(handler, "_secret_token", return_value="gh-token"), mock.patch.object(
            handler, "_github", side_effect=fake_github
        ):
            res = handler.handler(event("GET", "/assignees"), None)
        self.assertEqual(res["statusCode"], 200)
        self.assertEqual(json.loads(res["body"])["assignees"], [{"login": "Bigessfour"}, {"login": "troy"}])

        def forbidden(method, path, token, body=None, etag=None):
            raise handler.GitHubError(403, "Resource not accessible by integration")

        with mock.patch.object(handler, "_secret_token", return_value="gh-token"), mock.patch.object(
            handler, "_github", side_effect=forbidden
        ):
            hidden = handler.handler(event("GET", "/assignees"), None)
        self.assertEqual(json.loads(hidden["body"])["assignees"], [])

    def test_mapping_uses_status_and_type_labels(self):
        mapped = handler.map_issue(ISSUE)
        self.assertEqual(mapped["status"], "Review")
        self.assertEqual(mapped["type"], "Story")
        self.assertEqual(mapped["assignee"], "Bigessfour")
        self.assertEqual(mapped["dueDate"], "")
        self.assertEqual(mapped["number"], 9)
        unlabeled = handler.map_issue({**ISSUE, "labels": [{"name": "type:task"}]})
        self.assertEqual(unlabeled["status"], "Triage")
        self.assertEqual(unlabeled["type"], "Task")

    def test_unauthenticated_request_is_rejected_with_cors(self):
        res = handler.handler(event("GET", "/issues", auth=False), None)
        self.assertEqual(res["statusCode"], 401)
        self.assertEqual(res["headers"]["Access-Control-Allow-Origin"], ORIGIN)
        self.assertIn("error", json.loads(res["body"]))

    def test_list_falls_back_to_public_reads_and_skips_pull_requests(self):
        calls = []

        def fake_github(method, path, token, body=None, etag=None):
            calls.append((method, path, token, etag))
            return 200, [ISSUE, {**ISSUE, "number": 99, "pull_request": {}}], {}

        with mock.patch.object(handler, "_secret_token", return_value=None), mock.patch.object(handler, "_github", side_effect=fake_github):
            res = handler.handler(event("GET", "/issues"), None)
        payload = json.loads(res["body"])
        self.assertEqual(res["statusCode"], 200)
        self.assertEqual(res["headers"]["Access-Control-Allow-Origin"], ORIGIN)
        self.assertEqual([row["number"] for row in payload["issues"]], [9])
        self.assertFalse(payload["writesEnabled"])
        self.assertIsNone(calls[0][2])

    def test_list_uses_cache(self):
        calls = []

        def fake_github(method, path, token, body=None, etag=None):
            calls.append(path)
            return 200, [ISSUE], {"etag": 'W/"abc"'}

        with mock.patch.object(handler, "_secret_token", return_value=None), mock.patch.object(handler, "_github", side_effect=fake_github):
            handler.handler(event("GET", "/issues"), None)
            handler.handler(event("GET", "/issues"), None)
        self.assertEqual(len(calls), 1)

    def test_writes_without_token_return_503_with_cors(self):
        with mock.patch.object(handler, "_secret_token", return_value=None):
            created = handler.handler(event("POST", "/issues", {"title": "New", "body": "Body", "type": "Bug"}), None)
            patched = handler.handler(event("PATCH", "/issues/9", {"status": "Done"}), None)
        for res in (created, patched):
            self.assertEqual(res["statusCode"], 503)
            self.assertEqual(res["headers"]["Access-Control-Allow-Origin"], ORIGIN)
            self.assertIn("token", json.loads(res["body"])["error"])

    def test_create_issue_applies_type_and_triage_labels(self):
        posted = {}

        def fake_github(method, path, token, body=None, etag=None):
            if method == "GET" and "/labels/" in path:
                return 200, {"name": "status:triage"}, {}
            if method == "POST" and path.endswith("/issues"):
                posted.update(body)
                return 201, {**ISSUE, "number": 31, "title": body["title"], "labels": [{"name": n} for n in body["labels"]]}, {}
            raise AssertionError((method, path))

        with mock.patch.object(handler, "_secret_token", return_value="token"), mock.patch.object(handler, "_github", side_effect=fake_github):
            res = handler.handler(event("POST", "/issues", {"title": "Draft checklist", "body": "Notes", "type": "Task"}), None)
        self.assertEqual(res["statusCode"], 201)
        self.assertEqual(posted["labels"], ["type:task", "status:triage"])
        self.assertEqual(json.loads(res["body"])["issue"]["status"], "Triage")

    def test_patch_replaces_status_label_and_keeps_other_labels(self):
        patched = {}

        def fake_github(method, path, token, body=None, etag=None):
            if method == "GET" and path.endswith("/issues/9"):
                return 200, ISSUE, {}
            if method == "GET" and "/labels/" in path:
                return 200, {"name": "status:done"}, {}
            if method == "PATCH":
                patched.update(body)
                return 200, {**ISSUE, "labels": [{"name": n} for n in body["labels"]]}, {}
            raise AssertionError((method, path))

        with mock.patch.object(handler, "_secret_token", return_value="token"), mock.patch.object(handler, "_github", side_effect=fake_github):
            res = handler.handler(event("PATCH", "/issues/9", {"status": "Done"}), None)
        self.assertEqual(res["statusCode"], 200)
        self.assertEqual(patched["labels"], ["type:story", "status:done"])
        self.assertEqual(json.loads(res["body"])["issue"]["status"], "Done")

    def test_invalid_status_is_400(self):
        with mock.patch.object(handler, "_secret_token", return_value="token"):
            res = handler.handler(event("PATCH", "/issues/9", {"status": "Later"}), None)
        self.assertEqual(res["statusCode"], 400)
        self.assertEqual(res["headers"]["Access-Control-Allow-Origin"], ORIGIN)

    def test_create_sends_assignee_and_due_date(self):
        posted = {}
        synced = {}

        def fake_github(method, path, token, body=None, etag=None):
            if method == "GET" and "/labels/" in path:
                return 200, {"name": "status:triage"}, {}
            if method == "POST" and path.endswith("/issues"):
                posted.update(body)
                return 201, {**ISSUE, "number": 32, "title": body["title"], "assignees": [{"login": "Bigessfour"}], "labels": [{"name": n} for n in body["labels"]]}, {}
            raise AssertionError((method, path))

        def fake_sync(token, issue, status, priority, add, due=None):
            synced.update(status=status, due=due, number=issue.get("number"))

        with mock.patch.object(handler, "_secret_token", return_value="token"), mock.patch.object(
            handler, "_github", side_effect=fake_github
        ), mock.patch.object(handler, "_sync_project_item", side_effect=fake_sync):
            res = handler.handler(
                event("POST", "/issues", {"title": "With owner", "body": "", "type": "Task", "assignee": "Bigessfour", "dueDate": "2026-04-01"}),
                None,
            )
        self.assertEqual(res["statusCode"], 201)
        self.assertEqual(posted["assignees"], ["Bigessfour"])
        self.assertEqual(synced["due"], "2026-04-01")
        issue = json.loads(res["body"])["issue"]
        self.assertEqual(issue["assignee"], "Bigessfour")
        self.assertEqual(issue["dueDate"], "2026-04-01")

    def test_patch_can_set_assignee_and_clear_due_without_other_fields(self):
        patched = {}
        synced = {}

        def fake_github(method, path, token, body=None, etag=None):
            if method == "GET" and path.endswith("/issues/9"):
                return 200, ISSUE, {}
            if method == "PATCH":
                patched.update(body)
                return 200, {**ISSUE, "assignees": []}, {}
            raise AssertionError((method, path))

        def fake_sync(token, issue, status, priority, add, due=None):
            synced.update(due=due, status=status)

        with mock.patch.object(handler, "_secret_token", return_value="token"), mock.patch.object(
            handler, "_github", side_effect=fake_github
        ), mock.patch.object(handler, "_sync_project_item", side_effect=fake_sync):
            res = handler.handler(event("PATCH", "/issues/9", {"assignee": "", "dueDate": ""}), None)
        self.assertEqual(res["statusCode"], 200)
        self.assertEqual(patched["assignees"], [])
        self.assertEqual(synced["due"], "")
        self.assertEqual(json.loads(res["body"])["issue"]["dueDate"], "")

    def test_invalid_assignee_and_due_date_are_400(self):
        with mock.patch.object(handler, "_secret_token", return_value="token"):
            assignee = handler.handler(event("PATCH", "/issues/9", {"assignee": "not a user"}), None)
            due = handler.handler(event("PATCH", "/issues/9", {"dueDate": "04/01/2026"}), None)
        self.assertEqual(assignee["statusCode"], 400)
        self.assertEqual(due["statusCode"], 400)

    def test_project_due_overrides_empty_issue_date(self):
        issues = [handler.map_issue(ISSUE)]
        with mock.patch.object(
            handler,
            "_project_items",
            return_value={9: {"itemId": "I", "priority": "High", "status": "Review", "due": "2026-05-02"}},
        ):
            out = handler._apply_project_fields("token", issues)
        self.assertEqual(out[0]["dueDate"], "2026-05-02")
        self.assertEqual(out[0]["priority"], "High")
        self.assertEqual(out[0]["projectStatus"], "Review")

    def test_index_fields_keeps_due_date_field(self):
        fields = handler._index_fields(
            [
                {"id": "S", "name": "Status", "options": [{"id": "o1", "name": "Triage"}]},
                {"id": "D", "name": "Due", "dataType": "DATE"},
                {"id": "T", "name": "Source", "dataType": "TEXT"},
            ]
        )
        self.assertEqual(fields["Due"]["id"], "D")
        self.assertNotIn("Source", fields)
        row = handler._item_values(
            {
                "id": "ITEM",
                "fieldValues": {
                    "nodes": [
                        {"name": "High", "field": {"name": "Priority"}},
                        {"date": "2026-06-15T00:00:00Z", "field": {"name": "Due"}},
                    ]
                },
            }
        )
        self.assertEqual(row["priority"], "High")
        self.assertEqual(row["due"], "2026-06-15")


    def test_get_issue_detail_returns_comments_and_references(self):
        issue = dict(ISSUE, body="Depends on #8 and #8.", comments=2, user={"login": "steve"}, created_at="2026-12-01T00:00:00Z")

        def fake(method, path, token, body=None, etag=None):
            if path == "/repos/codeplatoon-devops/aico-transformation/issues/9":
                return 200, issue, {}
            if path.startswith("/repos/codeplatoon-devops/aico-transformation/issues/9/comments"):
                return 200, [
                    {"id": 1, "user": {"login": "a"}, "body": "older", "created_at": "2026-12-02T00:00:00Z", "html_url": "u1"},
                    {"id": 2, "user": {"login": "b"}, "body": "newer", "created_at": "2026-12-03T00:00:00Z", "html_url": "u2"},
                ], {}
            if path == "/repos/codeplatoon-devops/aico-transformation/issues/8":
                return 200, {"number": 8, "title": "Epic", "state": "open", "html_url": "u8"}, {}
            raise AssertionError(path)

        with mock.patch.object(handler, "_secret_token", return_value=None),              mock.patch.object(handler, "_github", side_effect=fake):
            res = handler.handler(event("GET", "/issues/9"), None)
        self.assertEqual(res["statusCode"], 200)
        detail = json.loads(res["body"])["issue"]
        self.assertEqual([c["body"] for c in detail["comments"]], ["newer", "older"])
        self.assertEqual(detail["commentCount"], 2)
        self.assertEqual(detail["author"], "steve")
        self.assertEqual([(l["number"], l["relation"]) for l in detail["linked"]], [(8, "referenced")])

    def test_patch_priority_syncs_project_field(self):
        with mock.patch.object(handler, "_secret_token", return_value="token"),              mock.patch.object(handler, "_github", return_value=(200, dict(ISSUE), {})),              mock.patch.object(handler, "_sync_project_item") as sync,              mock.patch.object(handler, "_project_items", return_value={}):
            res = handler.handler(event("PATCH", "/issues/9", {"priority": "High"}), None)
            bad = handler.handler(event("PATCH", "/issues/9", {"priority": "Urgent"}), None)
        self.assertEqual(res["statusCode"], 200)
        self.assertEqual(json.loads(res["body"])["issue"]["priority"], "High")
        self.assertEqual(sync.call_args.args[3], "High")
        self.assertEqual(bad["statusCode"], 400)




    def test_create_supports_priority_and_custom_labels(self):
        posted = {}
        synced = {}

        def fake_github(method, path, token, body=None, etag=None):
            if method == "GET" and "/labels/" in path:
                return 200, {}, {}
            if method == "POST" and path.endswith("/issues"):
                posted.update(body)
                return 201, {**ISSUE, "labels": [{"name": n} for n in body["labels"]]}, {}
            raise AssertionError((method, path))

        def fake_sync(token, issue, status, priority, add, due=None):
            synced.update(priority=priority, due=due)

        with mock.patch.object(handler, "_secret_token", return_value="token"), mock.patch.object(
            handler, "_github", side_effect=fake_github
        ), mock.patch.object(handler, "_sync_project_item", side_effect=fake_sync):
            res = handler.handler(
                event(
                    "POST",
                    "/issues",
                    {"title": "Labeled", "type": "Task", "priority": "High", "labels": ["scheduler", "ux", "status:done"]},
                ),
                None,
            )
        self.assertEqual(res["statusCode"], 201)
        self.assertEqual(posted["labels"], ["type:task", "status:triage", "scheduler", "ux"])
        self.assertEqual(synced["priority"], "High")
        self.assertEqual(json.loads(res["body"])["issue"]["priority"], "High")

    def test_patch_updates_custom_labels_and_closes_issue(self):
        patched = {}

        def fake_github(method, path, token, body=None, etag=None):
            if method == "GET" and path.endswith("/issues/9"):
                return 200, {**ISSUE, "labels": [{"name": "status:to-do"}, {"name": "type:story"}, {"name": "old-tag"}]}, {}
            if method == "PATCH":
                patched.update(body)
                return 200, {**ISSUE, "state": body.get("state", "open"), "labels": [{"name": n} for n in body.get("labels", [])]}, {}
            raise AssertionError((method, path))

        with mock.patch.object(handler, "_secret_token", return_value="token"), mock.patch.object(
            handler, "_github", side_effect=fake_github
        ), mock.patch.object(handler, "_project_items", return_value={}):
            res = handler.handler(
                event("PATCH", "/issues/9", {"labels": ["calendar", "ux"], "state": "closed"}),
                None,
            )
        self.assertEqual(res["statusCode"], 200)
        self.assertEqual(patched["labels"], ["status:to-do", "type:story", "calendar", "ux"])
        self.assertEqual(patched["state"], "closed")
        self.assertEqual(json.loads(res["body"])["issue"]["state"], "closed")

    def test_invalid_state_and_labels_are_400(self):
        with mock.patch.object(handler, "_secret_token", return_value="token"):
            bad_state = handler.handler(event("PATCH", "/issues/9", {"state": "deleted"}), None)
            bad_labels = handler.handler(event("PATCH", "/issues/9", {"labels": "not-a-list"}), None)
            bad_prio = handler.handler(event("POST", "/issues", {"title": "Bad", "priority": "Urgent"}), None)
        self.assertEqual(bad_state["statusCode"], 400)
        self.assertEqual(bad_labels["statusCode"], 400)
        self.assertEqual(bad_prio["statusCode"], 400)


if __name__ == "__main__":
    unittest.main()
