"""Run with: python3 lambdas/harbour-ticket-relay/test_index.py  (no AWS, no Jira: both are stand-ins)."""
import hashlib, json, os, sys, types, io, urllib.error
KEY = "server-key"
os.environ.update({"ATI_KEY_SHA256": hashlib.sha256(KEY.encode()).hexdigest(), "TABLE": "t", "JIRA_EMAIL": "", "JIRA_TOKEN": ""})
counts = {}
class Table:
    def update_item(self, Key, **kw):
        counts[Key["k"]] = counts.get(Key["k"], 0) + 1
        return {"Attributes": {"n": counts[Key["k"]]}}
sys.modules["boto3"] = types.SimpleNamespace(resource=lambda n: types.SimpleNamespace(Table=lambda t: Table()))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import index as m

sent = []
class Reply(io.BytesIO):
    status = 201
    def __enter__(self): return self
    def __exit__(self, *a): return False
def jira(req, timeout=None):
    sent.append(req)
    if mode == "down": raise OSError("no route")
    if mode == "refused": raise urllib.error.HTTPError(req.full_url, 400, "Bad", {}, io.BytesIO(b'{"errors":{"issuetype":"valid issue type is required"}}'))
    if mode == "odd": return Reply(b"{}")
    return Reply(b'{"id":"10007","key":"KAN-7"}')
m.urllib.request.urlopen = jira
mode = "ok"

ok = []
def t(name, cond): ok.append(bool(cond)); print("PASS" if cond else "FAIL", name)
ticket = {"summary": "Visitor request: buy two,\n get one free", "description": "Asked through a visitor's agent.\nReference: ab12cd34\n\nRequest: Buy two, get one free.", "labels": ["playground", "way-code", "Bad Label", 7, "x" * 40]}
def call(body=ticket, key=KEY, raw=None):
    r = m.handler({"headers": {"X-ATI-Key": key} if key else {}, "body": raw if raw is not None else json.dumps(body)}, None)
    return r["statusCode"], json.loads(r["body"])

t("no key: refused", call(key=None) == (403, {"error": "key"}))
t("wrong key: refused", call(key="guess") == (403, {"error": "key"}))
t("not JSON: bad request", call(raw="{{") == (400, {"error": "bad request"}))
t("no summary: bad request", call({"description": "x"}) == (400, {"error": "bad request"}))
t("empty description: bad request", call({"summary": "x", "description": "  "}) == (400, {"error": "bad request"}))
t("too large", call(raw="x" * 12001) == (413, {"error": "too large"}))
t("no Jira key in the settings: not connected, nothing sent, nothing counted", call() == (503, {"error": "not connected"}) and not sent and not counts)
m.E["JIRA_EMAIL"], m.E["JIRA_TOKEN"] = "demo@transformaitive.com", "secret-token"
t("a ticket is written and its key comes back", call() == (200, {"key": "KAN-7"}))
req = sent[-1]; body = json.loads(req.data.decode()); f = body["fields"]
t("to the right board, as a task", req.full_url == "https://transformaitive.atlassian.net/rest/api/3/issue" and req.get_method() == "POST" and f["project"] == {"key": "KAN"} and f["issuetype"] == {"name": "Task"})
t("summary on one line", f["summary"] == "Visitor request: buy two, get one free")
t("description as paragraphs, empty lines left out", [p["content"][0]["text"] for p in f["description"]["content"]] == ["Asked through a visitor's agent.", "Reference: ab12cd34", "Request: Buy two, get one free."])
t("only well-formed labels go along", f["labels"] == ["playground", "way-code"])
import base64
t("signed in as the demo account", base64.b64decode(req.get_header("Authorization").split()[1]).decode() == "demo@transformaitive.com:secret-token")
mode = "refused"; r = call()
t("Jira says no: board error, and what Jira said stays in the log", r == (502, {"error": "board"}))
mode = "down"; t("Jira unreachable: board error", call() == (502, {"error": "board"}))
mode = "odd"; t("an answer without a key is not a ticket", call() == (502, {"error": "board"}))
mode = "ok"; m.E["PER_DAY"] = str(list(counts.values())[0])
n = len(sent); t("over the daily limit: nothing is written", call() == (429, {"error": "limit"}) and len(sent) == n)
t("long text is cut, not refused", m.issue({"summary": "s" * 500, "description": "d" * 9000})["fields"]["summary"] == "s" * 200)
print(sum(ok), "of", len(ok))
