"""Ticket relay for the Harbour playground.

When a visitor's agent asks for something the product cannot do, the Harbour server writes a
feasibility note and sends it here. This function puts it on the team's Jira board as a ticket and
answers with the ticket's key.

Each product has its own Jira project. A ticket says which product it is for, and JIRA_PROJECTS (a
JSON object from product to project key) says where that goes. What names no product, or a product
without a project, goes to JIRA_PROJECT.

A project can have its own kind of ticket (JIRA_ISSUE_TYPES): what goes to the project for new
products is opened as an Epic, the rest as a Task.

A ticket can carry a theme. Then there is one ticket per theme: the first request opens it, and each
later one adds a comment and raises the count in its title. That keeps a board readable when many
visitors ask for the same thing. Only what reached the board is counted: an attempt Jira refused is
not. A ticket with "count": false (a draft by the developer agent) keeps its title.

An https address in a ticket's text becomes a link a person can click.

The server can also ask to start the job on GitHub that opens the developer agent's draft pull requests
({"action": "open-pull-requests"}), so that a draft follows its ticket at once. That needs GITHUB_TOKEN in
the settings: a key that may start workflows in the one repository. Without it the answer is "not connected"
and the job runs on its own schedule.

A new ticket can name tickets it belongs with ("relates"): one request that two teams each have a part
in is one ticket on each team's board. The two are then linked on the board, so each team sees the other
half. The answer says which links were made ("linked").

Only the Harbour server gets in, recognised by the fingerprint of a key that only that server holds.
The Jira key lives in this function's settings (JIRA_TOKEN) and nowhere else. Without it the function
answers "not connected" and writes nothing. A daily limit keeps the board from being flooded.
"""
import base64
import calendar
import hashlib
import hmac
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request

import boto3

E = os.environ
ATI = E.get("ATI_KEY_SHA256", "").strip()
LABEL = re.compile(r"^[a-z0-9][a-z0-9-]{0,29}$")
PROJECT = re.compile(r"^[A-Z][A-Z0-9]{1,9}$")
ISSUE = re.compile(r"^[A-Z][A-Z0-9]{1,9}-[0-9]{1,9}$")
TYPE = re.compile(r"^[A-Za-z][A-Za-z -]{1,29}$")
_table = None


def out(code, body):
    return {"statusCode": code, "headers": {"content-type": "application/json"}, "body": json.dumps(body)}


def bump(key, ttl, by=1):
    """Add to today's count (one by default) and return it."""
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(E["TABLE"])
    r = _table.update_item(Key={"k": key}, UpdateExpression="ADD n :o SET t=:t",
                           ExpressionAttributeValues={":o": by, ":t": int(time.time()) + ttl},
                           ReturnValues="UPDATED_NEW")
    return int(r["Attributes"]["n"])


URL = re.compile(r"https://[^\s<>\"']+")


def linked(line):
    """One line as text a person can click: each https address in it becomes a link. A full stop or a
    bracket that closes the sentence stays outside the link."""
    parts, at = [], 0
    for m in URL.finditer(line):
        url = m.group(0).rstrip(".,;:!?)")
        if len(url) < 12:
            continue
        if m.start() > at:
            parts.append({"type": "text", "text": line[at:m.start()]})
        parts.append({"type": "text", "text": url, "marks": [{"type": "link", "attrs": {"href": url}}]})
        at = m.start() + len(url)
    if at < len(line):
        parts.append({"type": "text", "text": line[at:]})
    return parts


def document(text):
    """Plain lines as a Jira document: one paragraph per line, empty lines left out."""
    lines = [l.strip() for l in text.split("\n") if l.strip()]
    return {"type": "doc", "version": 1,
            "content": [{"type": "paragraph", "content": linked(l)} for l in lines]}


def start_pull_requests():
    """Start the job on GitHub that opens the developer agent's draft pull requests, so a draft follows its
    ticket at once. Needs GITHUB_TOKEN, a key that may start workflows in the one repository and nothing else."""
    token = E.get("GITHUB_TOKEN", "").strip()
    if not token:
        return out(503, {"error": "not connected"})
    repo = E.get("GITHUB_REPO", "MartijnOost/harbour-pilot")
    workflow = E.get("GITHUB_WORKFLOW", "developer-agent.yml")
    req = urllib.request.Request(
        "https://api.github.com/repos/%s/actions/workflows/%s/dispatches" % (repo, workflow),
        data=json.dumps({"ref": "main"}).encode(), method="POST",
        headers={"content-type": "application/json", "accept": "application/vnd.github+json",
                 "authorization": "Bearer " + token, "user-agent": "harbour-ticket-relay"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return out(200, {"started": r.status in (200, 204)})
    except urllib.error.HTTPError as x:
        print("github said:", x.code)
        return out(502, {"error": "github"})
    except Exception as x:
        print("github unreachable:", repr(x)[:200])
        return out(502, {"error": "github"})


def project(product):
    """The Jira project for a product. Unknown products, and no product at all, go to JIRA_PROJECT."""
    try:
        table = json.loads(E.get("JIRA_PROJECTS", "") or "{}")
    except ValueError:
        table = {}
    key = table.get(product) if isinstance(table, dict) and isinstance(product, str) else None
    return key if isinstance(key, str) and PROJECT.match(key) else E.get("JIRA_PROJECT", "TRA")


def issue_type(key):
    """The kind of ticket a project gets. JIRA_ISSUE_TYPES (a JSON object from project key to type) can
    give a project its own; every other project gets JIRA_ISSUE_TYPE."""
    try:
        table = json.loads(E.get("JIRA_ISSUE_TYPES", "") or "{}")
    except ValueError:
        table = {}
    kind = table.get(key) if isinstance(table, dict) else None
    return kind if isinstance(kind, str) and TYPE.match(kind) else E.get("JIRA_ISSUE_TYPE", "Task")


def issue(ticket):
    """Check what came in and shape it for Jira. Raises ValueError when it is not a ticket."""
    summary = " ".join(str(ticket["summary"]).split())[:200]
    description = str(ticket["description"])[:6000]
    labels = [l for l in (ticket.get("labels") or []) if isinstance(l, str) and LABEL.match(l)][:5]
    if not summary or not description.strip():
        raise ValueError("empty")
    key = project(ticket.get("product"))
    return {"fields": {"project": {"key": key},
                       "issuetype": {"name": issue_type(key)},
                       "summary": summary, "description": document(description), "labels": labels}}


def counted(summary, times):
    return summary if times < 2 else ("%s (asked %d times)" % (summary[:170], times))


def seen(key):
    """What a theme has so far. Returns (the count this request would make, the ticket it already has or None).
    Nothing is counted here: count() does that once the board took the request."""
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(E["TABLE"])
    # Read with UpdateItem, the one call this function's role allows on the table: it only refreshes the expiry.
    a = _table.update_item(Key={"k": key}, UpdateExpression="SET t=:t",
                           ExpressionAttributeValues={":t": int(time.time()) + 34560000},
                           ReturnValues="ALL_NEW").get("Attributes") or {}
    held = a.get("issue")
    if not (isinstance(held, str) and ISSUE.match(held)):
        return 1, None
    return int(a.get("n", 0)) + 1, held


def count(key, times, ticket_key):
    """The board took it: keep the count and the ticket for the theme."""
    _table.update_item(Key={"k": key}, UpdateExpression="SET n=:n, issue=:i, t=:t",
                       ExpressionAttributeValues={":n": times, ":i": ticket_key, ":t": int(time.time()) + 34560000})


def create(payload):
    """Write the ticket. Returns (status, json)."""
    return jira("POST", "/rest/api/3/issue", payload)


def jira(method, path, payload):
    """One call to Jira. Returns (status, json)."""
    auth = base64.b64encode(("%s:%s" % (E["JIRA_EMAIL"], E["JIRA_TOKEN"])).encode()).decode()
    req = urllib.request.Request(
        E.get("JIRA_SITE", "https://transformaitive.atlassian.net").rstrip("/") + path,
        data=None if payload is None else json.dumps(payload).encode(), method=method,
        headers={"content-type": "application/json", "accept": "application/json", "authorization": "Basic " + auth})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as x:
        try:
            return x.code, json.loads(x.read().decode() or "{}")
        except Exception:
            return x.code, {}


def related(ticket):
    """The tickets a new ticket belongs with: at most three keys, each shaped like a ticket's key."""
    keys = ticket.get("relates") or []
    if not isinstance(keys, list):
        raise ValueError("relates")
    out_ = []
    for k in keys[:3]:
        if not (isinstance(k, str) and ISSUE.match(k)):
            raise ValueError("relates")
        if k not in out_:
            out_.append(k)
    return out_


def link(key, others):
    """Link a new ticket to the tickets it belongs with. Returns the keys that were linked. A link that
    the board refuses is not worth the ticket: it is logged and left out."""
    kind = E.get("JIRA_LINK_TYPE", "Relates")
    made = []
    for other in others:
        if other == key:
            continue
        try:
            status, j = jira("POST", "/rest/api/3/issueLink",
                             {"type": {"name": kind}, "inwardIssue": {"key": key}, "outwardIssue": {"key": other}})
        except Exception as x:
            print("link not made:", repr(x)[:200])
            continue
        if status in (200, 201):
            made.append(other)
        else:
            print("jira said (link):", status, json.dumps(j)[:400])
    return made


BRANCH = re.compile(r"^agent-fix/[a-z0-9-]{1,60}$")


def find_pull_request(branch):
    """The address of the developer agent's pull request for a branch in harbour-shop, or none yet. The repository
    is private, so this needs GITHUB_TOKEN with read access to its pull requests."""
    token = E.get("GITHUB_TOKEN", "").strip()
    if not token:
        return out(503, {"error": "not connected"})
    if not isinstance(branch, str) or not BRANCH.match(branch):
        return out(400, {"error": "bad request"})
    repo = E.get("SHOP_REPO", "MartijnOost/harbour-shop")
    owner = repo.split("/")[0]
    req = urllib.request.Request(
        "https://api.github.com/repos/%s/pulls?state=all&head=%s:%s" % (repo, owner, urllib.parse.quote(branch, safe="/")),
        headers={"accept": "application/vnd.github+json", "authorization": "Bearer " + token, "user-agent": "harbour-ticket-relay"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            pulls = json.loads(r.read().decode() or "[]")
    except urllib.error.HTTPError as x:
        print("github said:", x.code)
        return out(502, {"error": "github"})
    except Exception as x:
        print("github unreachable:", repr(x)[:200])
        return out(502, {"error": "github"})
    url = pulls[0].get("html_url") if isinstance(pulls, list) and pulls and isinstance(pulls[0], dict) else None
    if not (isinstance(url, str) and re.match(r"^https://github\.com/[\w.-]+/[\w.-]+/pull/\d+$", url)):
        url = None
    return out(200, {"url": url})


# The statuses the relay may move a ticket to. Validated is never one of them: that is a person's move.
MOVES = ("In Review", "In Progress", "Done")
BROWSE = "https://transformaitive.atlassian.net/browse/"


def boards():
    """The Jira projects the relay writes to: those of JIRA_PROJECTS and JIRA_PROJECT."""
    try:
        table = json.loads(E.get("JIRA_PROJECTS", "") or "{}")
    except ValueError:
        table = {}
    keys = {v for v in table.values() if isinstance(v, str) and PROJECT.match(v)} if isinstance(table, dict) else set()
    keys.add(E.get("JIRA_PROJECT", "TRA"))
    return keys


def status_of(key):
    """The name of a ticket's status, or None."""
    code, j = jira("GET", "/rest/api/3/issue/%s?fields=status" % key, None)
    name = ((j.get("fields") or {}).get("status") or {}).get("name") if code == 200 else None
    return name if isinstance(name, str) else None


def move_ticket(key, to):
    """Moves a ticket to In Review, In Progress or Done. A ticket already there is left as it is."""
    if not (isinstance(key, str) and ISSUE.match(key) and key.split("-")[0] in boards() and to in MOVES):
        return out(400, {"error": "bad request"})
    if bump("move#" + time.strftime("%Y-%m-%d"), 172800) > int(E.get("MOVES_PER_DAY", "100")):
        return out(429, {"error": "limit"})
    try:
        now = status_of(key)
        if now == to:
            return out(200, {"moved": True, "status": to})
        code, j = jira("GET", "/rest/api/3/issue/%s/transitions" % key, None)
        ids = [t.get("id") for t in (j.get("transitions") or []) if isinstance(t, dict) and (t.get("to") or {}).get("name") == to] if code == 200 else []
        if not ids:
            print("no way to", to, "from", now, "for", key, code)
            return out(200, {"moved": False, "status": now})
        code, j = jira("POST", "/rest/api/3/issue/%s/transitions" % key, {"transition": {"id": str(ids[0])}})
    except Exception as x:
        print("jira unreachable:", repr(x)[:200])
        return out(502, {"error": "board"})
    if code not in (200, 204):
        print("jira said (move):", code, json.dumps(j)[:400])
        return out(502, {"error": "board"})
    return out(200, {"moved": True, "status": to})


def plain_text(node, depth=0):
    """The words of a Jira comment (Atlassian document format), as plain text."""
    if depth > 30:
        return ""
    if isinstance(node, dict):
        if node.get("type") == "text":
            return str(node.get("text") or "")
        if node.get("type") == "hardBreak":
            return "\n"
        inner = "".join(plain_text(c, depth + 1) for c in (node.get("content") or []))
        return inner + ("\n" if node.get("type") in ("paragraph", "heading", "listItem") else "")
    if isinstance(node, list):
        return "".join(plain_text(c, depth + 1) for c in node)
    return ""


_me = None


def read_comments(key, since):
    """What people wrote on a ticket after a time: at most 10, newest last. Comments the relay wrote itself
    (the agent's own) are left out: the relay signs in to Jira with its own account."""
    global _me
    if not (isinstance(key, str) and ISSUE.match(key) and key.split("-")[0] in boards()):
        return out(400, {"error": "bad request"})
    if not (isinstance(since, str) and re.match(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:?\d\d)$", since)):
        return out(400, {"error": "bad request"})
    try:
        if _me is None:
            code, j = jira("GET", "/rest/api/3/myself", None)
            if code != 200 or not j.get("accountId"):
                return out(502, {"error": "board"})
            _me = j["accountId"]
        code, j = jira("GET", "/rest/api/3/issue/%s/comment?orderBy=created&maxResults=100" % key, None)
    except Exception as x:
        print("jira unreachable:", repr(x)[:200])
        return out(502, {"error": "board"})
    if code != 200:
        print("jira said (comments):", code)
        return out(502, {"error": "board"})
    def when(c):
        try:
            return calendar.timegm(time.strptime(str(c.get("created", ""))[:19], "%Y-%m-%dT%H:%M:%S")) + offset(str(c.get("created", "")))
        except Exception:
            return 0
    edge = when({"created": since.replace("Z", "+0000")})
    said = []
    for c in j.get("comments") or []:
        if not isinstance(c, dict) or ((c.get("author") or {}).get("accountId") == _me):
            continue
        if when(c) <= edge:
            continue
        text = plain_text(c.get("body")).strip()[:2000]
        if text:
            stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(when(c)))
            said.append({"at": stamp, "who": str((c.get("author") or {}).get("displayName") or "")[:60], "text": text})
    # The ticket's status too: the agent stops asking on a ticket that is done.
    try:
        status = status_of(key)
    except Exception:
        status = None
    return out(200, {"comments": said[-10:], "status": status})


def offset(stamp):
    """Seconds to take off a local time written with a UTC offset such as +0100 or +01:00."""
    m = re.search(r"([+-])(\d\d):?(\d\d)$", stamp)
    if not m:
        return 0
    s = (int(m.group(2)) * 3600 + int(m.group(3)) * 60)
    return -s if m.group(1) == "+" else s


def block_link(blocker, blocked):
    """Marks on the boards that one ticket blocks another (Jira's link type "Blocks"). When a link is created, Jira
    gives the link's outward words ("blocks") to the inwardIssue: checked on the board with CAT-10 and SHOP-14."""
    ok = lambda k: isinstance(k, str) and ISSUE.match(k) and k.split("-")[0] in boards()
    if not (ok(blocker) and ok(blocked) and blocker != blocked):
        return out(400, {"error": "bad request"})
    try:
        code, j = jira("POST", "/rest/api/3/issueLink", {"type": {"name": E.get("JIRA_BLOCK_TYPE", "Blocks")}, "inwardIssue": {"key": blocker}, "outwardIssue": {"key": blocked}})
    except Exception as x:
        print("jira unreachable:", repr(x)[:200])
        return out(502, {"error": "board"})
    if code not in (200, 201):
        print("jira said (link):", code, json.dumps(j)[:300])
        return out(502, {"error": "board"})
    return out(200, {"linked": True})


def keep_log(lines):
    """The Harbour server's warnings and errors, written to this function's own log (CloudWatch), where they can be
    read without a way into the server. At most 50 lines a call and LOG_LINES_PER_DAY (2000) a day."""
    if not isinstance(lines, list) or not lines:
        return out(400, {"error": "bad request"})
    lines = [re.sub(r"[\x00-\x1f\x7f]+", " ", str(x))[:300] for x in lines[:50] if isinstance(x, str) and x.strip()]
    if bump("log#" + time.strftime("%Y-%m-%d"), 172800, len(lines)) > int(E.get("LOG_LINES_PER_DAY", "2000")):
        return out(429, {"error": "limit"})
    for x in lines:
        print("server:", x)
    return out(200, {"kept": len(lines)})


def github(method, path, payload=None):
    """One call to GitHub with GITHUB_TOKEN. Returns (status, json)."""
    req = urllib.request.Request("https://api.github.com" + path, method=method,
                                 data=None if payload is None else json.dumps(payload).encode(),
                                 headers={"content-type": "application/json", "accept": "application/vnd.github+json",
                                          "authorization": "Bearer " + E.get("GITHUB_TOKEN", "").strip(), "user-agent": "harbour-ticket-relay"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as x:
        return x.code, {}


CHECK = "Ticket validated"


def set_check(repo, sha, state, said, url=None):
    """Sets the check "Ticket validated" on a commit, unless it says exactly this already. GitHub keeps at most
    1,000 statuses for one commit and one check, so the same answer is not written again on every look.
    Returns the state that stands, or None when GitHub did not take it."""
    if not re.match(r"^[0-9a-f]{4,64}$", sha or ""):
        return None
    said = said[:140]
    code, seen = github("GET", "/repos/%s/commits/%s/statuses?per_page=100" % (repo, sha))
    if code == 200 and isinstance(seen, list):
        # The newest comes first.
        last = next((x for x in seen if isinstance(x, dict) and x.get("context") == CHECK), None)
        if last and last.get("state") == state and last.get("description") == said:
            return state
    payload = {"state": state, "context": CHECK, "description": said}
    if url:
        payload["target_url"] = url
    code, _ = github("POST", "/repos/%s/statuses/%s" % (repo, sha), payload)
    if code not in (200, 201):
        print("github said (status):", code)
        return None
    return state


TITLE_KEY = re.compile(r"^([A-Z][A-Z0-9]{1,9}-[0-9]{1,9})\b")


def review_others():
    """Pull requests in harbour-shop that are not the developer agent's own drafts: each open one gets the check
    "Ticket validated" from the ticket its title starts with, the way the agent's drafts do. One whose title names
    no ticket of a board the relay knows is told so, and waits. At most 10 a call."""
    if not E.get("GITHUB_TOKEN", "").strip():
        return out(503, {"error": "not connected"})
    repo = E.get("SHOP_REPO", "MartijnOost/harbour-shop")
    try:
        code, pulls = github("GET", "/repos/%s/pulls?state=open&per_page=50" % repo)
        if code != 200 or not isinstance(pulls, list):
            print("github said:", code)
            return out(502, {"error": "github"})
        seen = []
        for pr in pulls:
            head = pr.get("head") if isinstance(pr, dict) else None
            if not isinstance(head, dict) or BRANCH.match(str(head.get("ref") or "")):
                continue  # the agent's own drafts are checked with their request
            if len(seen) >= 10:
                break
            found = TITLE_KEY.match(str(pr.get("title") or ""))
            key = found.group(1) if found and found.group(1).split("-")[0] in boards() else None
            if key:
                status = status_of(key)
                state = "success" if status in ("Validated", "Done") else "pending"
                said = ("%s is %s" % (key, status)) if status else ("%s could not be read" % key)
            else:
                status, state, said = None, "pending", "The title must start with its ticket, such as SHOP-12"
            check = set_check(repo, str(head.get("sha") or ""), state, said, BROWSE + key if key else None)
            seen.append({"number": pr.get("number"), "key": key, "status": status, "check": check})
    except Exception as x:
        print("review not checked:", repr(x)[:200])
        return out(502, {"error": "review"})
    return out(200, {"checked": seen})


def review_check(branch, key):
    """For the draft pull request of a branch in harbour-shop: sets its check "Ticket validated" from the status of
    its ticket, and says whether the pull request is open, merged or closed. The pull request must name the ticket."""
    if not E.get("GITHUB_TOKEN", "").strip():
        return out(503, {"error": "not connected"})
    if not (isinstance(branch, str) and BRANCH.match(branch) and isinstance(key, str) and ISSUE.match(key) and key.split("-")[0] in boards()):
        return out(400, {"error": "bad request"})
    repo = E.get("SHOP_REPO", "MartijnOost/harbour-shop")
    try:
        code, pulls = github("GET", "/repos/%s/pulls?state=all&head=%s:%s" % (repo, repo.split("/")[0], urllib.parse.quote(branch, safe="/")))
        if code != 200:
            print("github said:", code)
            return out(502, {"error": "github"})
        pr = pulls[0] if isinstance(pulls, list) and pulls and isinstance(pulls[0], dict) else None
        if not pr:
            return out(200, {"found": False})
        title = str(pr.get("title") or "")
        merged = bool(pr.get("merged_at"))
        answer = {"found": True, "url": pr.get("html_url"), "open": pr.get("state") == "open", "merged": merged,
                  "merged_sha": pr.get("merge_commit_sha") if merged else None}
        if not re.match(r"^%s\b" % re.escape(key), title):
            return out(200, dict(answer, check="failure", status=None))
        status = status_of(key)
        answer["status"] = status
        if answer["open"]:
            state = "success" if status in ("Validated", "Done") else "pending"
            said = ("%s is %s" % (key, status)) if status else ("%s could not be read" % key)
            answer["check"] = set_check(repo, str((pr.get("head") or {}).get("sha") or ""), state, said, BROWSE + key)
    except Exception as x:
        print("review not checked:", repr(x)[:200])
        return out(502, {"error": "review"})
    return out(200, answer)


RULE = "rule"


def rule_ticket(key, confirmed):
    """A rule's ticket follows the rules desk, never the other way round. Only a ticket with the label "rule" is
    touched. Confirmed at the desk: the ticket goes to Validated, the one case in which the relay sets that status.
    Not confirmed at the desk and put on Validated or Done by hand: it goes back to In Review."""
    if not (isinstance(key, str) and ISSUE.match(key) and key.split("-")[0] in boards() and isinstance(confirmed, bool)):
        return out(400, {"error": "bad request"})
    if bump("move#" + time.strftime("%Y-%m-%d"), 172800) > int(E.get("MOVES_PER_DAY", "100")):
        return out(429, {"error": "limit"})
    try:
        code, j = jira("GET", "/rest/api/3/issue/%s?fields=status,labels" % key, None)
        f = j.get("fields") or {} if code == 200 else {}
        now = (f.get("status") or {}).get("name")
        if code != 200 or not isinstance(now, str):
            return out(404 if code == 404 else 502, {"error": "no such ticket" if code == 404 else "board"})
        if RULE not in (f.get("labels") or []):
            return out(400, {"error": "not a rule's ticket"})
        to = None
        if confirmed and now not in ("Validated", "Done"):
            to = "Validated"
        if not confirmed and now in ("Validated", "Done"):
            to = "In Review"
        if not to:
            return out(200, {"status": now, "moved": False})
        code, j = jira("GET", "/rest/api/3/issue/%s/transitions" % key, None)
        ids = [t.get("id") for t in (j.get("transitions") or []) if isinstance(t, dict) and (t.get("to") or {}).get("name") == to] if code == 200 else []
        if not ids:
            print("no way to", to, "from", now, "for", key, code)
            return out(200, {"status": now, "moved": False})
        code, j = jira("POST", "/rest/api/3/issue/%s/transitions" % key, {"transition": {"id": str(ids[0])}})
    except Exception as x:
        print("jira unreachable:", repr(x)[:200])
        return out(502, {"error": "board"})
    if code not in (200, 204):
        print("jira said (rule):", code, json.dumps(j)[:400])
        return out(502, {"error": "board"})
    return out(200, {"status": to, "moved": True, "was": now})


def handler(e, ctx):
    h = {k.lower(): v for k, v in (e.get("headers") or {}).items()}
    k = h.get("x-ati-key", "")
    if not (ATI and k and hmac.compare_digest(hashlib.sha256(k.encode()).hexdigest(), ATI)):
        return out(403, {"error": "key"})
    b = e.get("body") or ""
    if e.get("isBase64Encoded"):
        b = base64.b64decode(b).decode("utf-8", "replace")
    if len(b) > 12000:
        return out(413, {"error": "too large"})
    try:
        ticket = json.loads(b)
        if isinstance(ticket, dict) and ticket.get("action") == "open-pull-requests":
            if bump("start#" + time.strftime("%Y-%m-%d"), 172800) > int(E.get("STARTS_PER_DAY", "60")):
                return out(429, {"error": "limit"})
            return start_pull_requests()
        if isinstance(ticket, dict) and ticket.get("action") == "find-pull-request":
            return find_pull_request(ticket.get("branch"))
        if isinstance(ticket, dict) and ticket.get("action") == "move-ticket":
            if not (E.get("JIRA_TOKEN", "").strip() and E.get("JIRA_EMAIL", "").strip()):
                return out(503, {"error": "not connected"})
            return move_ticket(ticket.get("key"), ticket.get("to"))
        if isinstance(ticket, dict) and ticket.get("action") == "rule-ticket":
            if not (E.get("JIRA_TOKEN", "").strip() and E.get("JIRA_EMAIL", "").strip()):
                return out(503, {"error": "not connected"})
            return rule_ticket(ticket.get("key"), ticket.get("confirmed"))
        if isinstance(ticket, dict) and ticket.get("action") == "block":
            if not (E.get("JIRA_TOKEN", "").strip() and E.get("JIRA_EMAIL", "").strip()):
                return out(503, {"error": "not connected"})
            return block_link(ticket.get("blocker"), ticket.get("blocked"))
        if isinstance(ticket, dict) and ticket.get("action") == "log":
            return keep_log(ticket.get("lines"))
        if isinstance(ticket, dict) and ticket.get("action") == "comments":
            if not (E.get("JIRA_TOKEN", "").strip() and E.get("JIRA_EMAIL", "").strip()):
                return out(503, {"error": "not connected"})
            return read_comments(ticket.get("key"), ticket.get("since"))
        if isinstance(ticket, dict) and ticket.get("action") == "review-others":
            if not (E.get("JIRA_TOKEN", "").strip() and E.get("JIRA_EMAIL", "").strip()):
                return out(503, {"error": "not connected"})
            return review_others()
        if isinstance(ticket, dict) and ticket.get("action") == "review":
            if not (E.get("JIRA_TOKEN", "").strip() and E.get("JIRA_EMAIL", "").strip()):
                return out(503, {"error": "not connected"})
            return review_check(ticket.get("branch"), ticket.get("key"))
        payload = issue(ticket)
        theme = ticket.get("theme")
        relates = related(ticket)
        counts = ticket.get("count", True) is not False
        if theme is not None and not (isinstance(theme, str) and LABEL.match(theme)):
            raise ValueError("theme")
    except Exception:
        return out(400, {"error": "bad request"})
    if not (E.get("JIRA_TOKEN", "").strip() and E.get("JIRA_EMAIL", "").strip()):
        return out(503, {"error": "not connected"})
    if bump("ticket#" + time.strftime("%Y-%m-%d"), 172800) > int(E.get("PER_DAY", "20")):
        return out(429, {"error": "limit"})
    times, held, mark = 1, None, None
    f = payload["fields"]
    try:
        if theme:
            mark = "theme#%s#%s" % (f["project"]["key"], theme)
            times, held = seen(mark)
            if counts:
                f["summary"] = counted(f["summary"], times)
        if held:
            # The theme has its ticket: this request becomes a comment, and the title counts it.
            status, j = jira("POST", "/rest/api/3/issue/%s/comment" % held, {"body": f["description"]})
            if status in (200, 201):
                try:
                    count(mark, times, held)
                except Exception as x:
                    print("count not kept:", repr(x)[:200])
                if counts:
                    s2, j2 = jira("PUT", "/rest/api/3/issue/%s" % held, {"fields": {"summary": f["summary"]}})
                    if s2 not in (200, 204):
                        print("jira said (title):", s2, json.dumps(j2)[:400])
                return out(200, {"key": held, "times": times})
            if status != 404:
                print("jira said (comment):", status, json.dumps(j)[:400])
                return out(502, {"error": "board"})
            # The ticket is gone from the board: open a new one for the theme.
        status, j = create(payload)
    except Exception as x:
        print("jira unreachable:", repr(x)[:200])
        return out(502, {"error": "board"})
    if status not in (200, 201) or not j.get("key"):
        # What Jira said goes to the log, never back to the caller: it can name fields and accounts.
        print("jira said:", status, json.dumps(j)[:400])
        return out(502, {"error": "board"})
    key = str(j["key"])[:20]
    if mark and ISSUE.match(key):
        try:
            count(mark, times, key)
        except Exception as x:
            print("theme not remembered:", repr(x)[:200])
    if relates and ISSUE.match(key):
        return out(200, {"key": key, "times": times, "linked": link(key, relates)})
    return out(200, {"key": key, "times": times})

# This last line only pads the file. The function is uploaded as plain text, and a zip file
# survives that only when its length and checksum happen to be plain characters too.
# upload: abx
