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

A new ticket can name tickets it belongs with ("relates"): one request that two teams each have a part
in is one ticket on each team's board. The two are then linked on the board, so each team sees the other
half. The answer says which links were made ("linked").

Only the Harbour server gets in, recognised by the fingerprint of a key that only that server holds.
The Jira key lives in this function's settings (JIRA_TOKEN) and nowhere else. Without it the function
answers "not connected" and writes nothing. A daily limit keeps the board from being flooded.
"""
import base64
import hashlib
import hmac
import json
import os
import re
import time
import urllib.error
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


def bump(key, ttl):
    """Add one to today's count and return it."""
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(E["TABLE"])
    r = _table.update_item(Key={"k": key}, UpdateExpression="ADD n :o SET t=:t",
                           ExpressionAttributeValues={":o": 1, ":t": int(time.time()) + ttl},
                           ReturnValues="UPDATED_NEW")
    return int(r["Attributes"]["n"])


def document(text):
    """Plain lines as a Jira document: one paragraph per line, empty lines left out."""
    lines = [l.strip() for l in text.split("\n") if l.strip()]
    return {"type": "doc", "version": 1,
            "content": [{"type": "paragraph", "content": [{"type": "text", "text": l}]} for l in lines]}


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
        data=json.dumps(payload).encode(), method=method,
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
# upload: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxaat
