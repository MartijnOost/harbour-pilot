"""Ticket relay for the Harbour playground.

When a visitor's agent asks for something the product cannot do, the Harbour server writes a
feasibility note and sends it here. This function puts it on the team's Jira board as a ticket and
answers with the ticket's key.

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


def issue(ticket):
    """Check what came in and shape it for Jira. Raises ValueError when it is not a ticket."""
    summary = " ".join(str(ticket["summary"]).split())[:200]
    description = str(ticket["description"])[:6000]
    labels = [l for l in (ticket.get("labels") or []) if isinstance(l, str) and LABEL.match(l)][:5]
    if not summary or not description.strip():
        raise ValueError("empty")
    return {"fields": {"project": {"key": E.get("JIRA_PROJECT", "KAN")},
                       "issuetype": {"name": E.get("JIRA_ISSUE_TYPE", "Task")},
                       "summary": summary, "description": document(description), "labels": labels}}


def create(payload):
    """Write the ticket. Returns (status, json)."""
    auth = base64.b64encode(("%s:%s" % (E["JIRA_EMAIL"], E["JIRA_TOKEN"])).encode()).decode()
    req = urllib.request.Request(
        E.get("JIRA_SITE", "https://transformaitive.atlassian.net").rstrip("/") + "/rest/api/3/issue",
        data=json.dumps(payload).encode(), method="POST",
        headers={"content-type": "application/json", "accept": "application/json", "authorization": "Basic " + auth})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, json.loads(r.read().decode() or "{}")
    except urllib.error.HTTPError as x:
        try:
            return x.code, json.loads(x.read().decode() or "{}")
        except Exception:
            return x.code, {}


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
        payload = issue(json.loads(b))
    except Exception:
        return out(400, {"error": "bad request"})
    if not (E.get("JIRA_TOKEN", "").strip() and E.get("JIRA_EMAIL", "").strip()):
        return out(503, {"error": "not connected"})
    if bump("ticket#" + time.strftime("%Y-%m-%d"), 172800) > int(E.get("PER_DAY", "20")):
        return out(429, {"error": "limit"})
    try:
        status, j = create(payload)
    except Exception as x:
        print("jira unreachable:", repr(x)[:200])
        return out(502, {"error": "board"})
    if status not in (200, 201) or not j.get("key"):
        # What Jira said goes to the log, never back to the caller: it can name fields and accounts.
        print("jira said:", status, json.dumps(j)[:400])
        return out(502, {"error": "board"})
    return out(200, {"key": str(j["key"])[:20]})

# This last line only pads the file. The function is uploaded as plain text, and a zip file
# survives that only when its length and checksum happen to be plain characters too.
# upload: aa
