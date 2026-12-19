"""Run with: python3 lambdas/harbour-ticket-relay/test_index.py  (no AWS, no Jira: both are stand-ins)."""
import hashlib, json, os, sys, types, io, urllib.error
KEY = "server-key"
os.environ.update({"ATI_KEY_SHA256": hashlib.sha256(KEY.encode()).hexdigest(), "TABLE": "t", "JIRA_EMAIL": "", "JIRA_TOKEN": "", "JIRA_PROJECT": "TRA",
                   "JIRA_PROJECTS": json.dumps({"promotions-pricing": "PP", "catalogue": "CAT", "orders": "ORD", "accounts": "ACC", "bad": "not a key"})})
counts, issues = {}, {}
class Table:
    def update_item(self, Key, UpdateExpression="", ExpressionAttributeValues=None, **kw):
        k = Key["k"]
        if UpdateExpression == "SET t=:t":
            return {"Attributes": {"k": k, **({"n": counts[k], "issue": issues[k]} if k in issues else {})}}
        if UpdateExpression.startswith("SET n"):
            counts[k] = ExpressionAttributeValues[":n"]; issues[k] = ExpressionAttributeValues[":i"]; return {}
        counts[k] = counts.get(k, 0) + 1
        return {"Attributes": {"n": counts[k]}}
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
    if mode == "gone" and req.full_url.endswith("/comment"): raise urllib.error.HTTPError(req.full_url, 404, "Gone", {}, io.BytesIO(b"{}"))
    if req.get_method() == "PUT": r = Reply(b""); r.status = 204; return r
    if req.full_url.endswith("/issueLink"):
        if mode == "no-link": raise urllib.error.HTTPError(req.full_url, 404, "No link type", {}, io.BytesIO(b'{"errorMessages":["No issue link type with name Relates found."]}'))
        return Reply(b"")
    if req.full_url.endswith("/comment"): return Reply(b'{"id":"1"}')
    project = json.loads(req.data.decode())["fields"]["project"]["key"]
    return Reply(json.dumps({"id": "10007", "key": project + "-7"}).encode())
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
t("a ticket is written and its key comes back", call() == (200, {"key": "TRA-7", "times": 1}))
req = sent[-1]; body = json.loads(req.data.decode()); f = body["fields"]
t("to the right board, as a task", req.full_url == "https://transformaitive.atlassian.net/rest/api/3/issue" and req.get_method() == "POST" and f["project"] == {"key": "TRA"} and f["issuetype"] == {"name": "Task"})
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

# Each product has its own project.
m.E["PER_DAY"] = "1000"
for product, key in [("promotions-pricing", "PP"), ("catalogue", "CAT"), ("orders", "ORD"), ("accounts", "ACC")]:
    t("a ticket for %s goes to %s" % (product, key), call({**ticket, "product": product}) == (200, {"key": key + "-7", "times": 1}))
for product in ["none", "unknown", "bad", 7, None, {"x": 1}]:
    t("product %r: the project for what has no product" % (product,), call({**ticket, "product": product})[1].get("key") == "TRA-7")
m.E["JIRA_PROJECTS"] = "{{"; t("a broken table sends everything to the one project", call({**ticket, "product": "catalogue"})[1].get("key") == "TRA-7")
m.E["JIRA_PROJECTS"] = json.dumps({"catalogue": "CAT"})

# One ticket per theme.
themed = {"summary": "Asked for: Catalogue and stock has no agent yet", "description": "Request: How much stock of strawberries is there?", "labels": ["playground"], "product": "catalogue", "theme": "no-agent"}
n = len(sent); r = call(themed)
t("the first request for a theme opens its ticket", r == (200, {"key": "CAT-7", "times": 1}) and len(sent) == n + 1 and json.loads(sent[-1].data.decode())["fields"]["summary"] == themed["summary"])
t("and the ticket is remembered for the theme", issues == {"theme#CAT#no-agent": "CAT-7"})
n = len(sent); r = call({**themed, "description": "Request: Is the mango in stock?"})
t("the second one is a comment on that ticket, not a new ticket", r == (200, {"key": "CAT-7", "times": 2}) and len(sent) == n + 2 and sent[n].full_url.endswith("/rest/api/3/issue/CAT-7/comment") and sent[n].get_method() == "POST")
t("the comment carries the request", json.loads(sent[n].data.decode())["body"]["content"][0]["content"][0]["text"] == "Request: Is the mango in stock?")
t("and the title counts it", sent[n + 1].get_method() == "PUT" and sent[n + 1].full_url.endswith("/rest/api/3/issue/CAT-7") and json.loads(sent[n + 1].data.decode()) == {"fields": {"summary": themed["summary"] + " (asked 2 times)"}})
t("the same theme for another project has its own ticket", call({**themed, "product": "none"}) == (200, {"key": "TRA-7", "times": 1}) and issues["theme#TRA#no-agent"] == "TRA-7")
mode = "gone"; n = len(sent); r = call(themed)
t("a ticket that is gone from the board is opened again, with the count", r == (200, {"key": "CAT-7", "times": 3}) and sent[-1].get_method() == "POST" and json.loads(sent[-1].data.decode())["fields"]["summary"].endswith("(asked 3 times)"))
mode = "refused"; t("Jira refuses the comment: board error", call(themed) == (502, {"error": "board"}))
t("and the refused attempt is not counted", counts["theme#CAT#no-agent"] == 3)
mode = "ok"
t("so the next one counts on from what reached the board", call(themed) == (200, {"key": "CAT-7", "times": 4}))
fresh = {**themed, "theme": "fix-a", "summary": "Finding: A"}
mode = "refused"; call(fresh); call(fresh); mode = "ok"
t("refused first attempts are not counted: the first ticket that reaches the board is number one", call(fresh) == (200, {"key": "CAT-7", "times": 1}) and json.loads(sent[-1].data.decode())["fields"]["summary"] == "Finding: A")
n = len(sent); r = call({**fresh, "count": False, "description": "A new draft."})
t("a ticket that is not counted: a comment, and its title stays", r == (200, {"key": "CAT-7", "times": 2}) and len(sent) == n + 1 and sent[-1].full_url.endswith("/comment"))
for bad in ["Bad Theme", "", 7, "x" * 40]:
    n = len(sent); t("theme %r: bad request, nothing sent" % (bad,), call({**themed, "theme": bad}) == (400, {"error": "bad request"}) and len(sent) == n)
t("a ticket without a theme is never counted as one", not any(k.startswith("theme#") and "None" in k for k in counts))

# A project can have its own kind of ticket.
kind = lambda product: (call({**ticket, "product": product}), json.loads(sent[-1].data.decode())["fields"]["issuetype"]["name"])[1]
m.E["JIRA_PROJECTS"] = json.dumps({"promotions-pricing": "PP", "catalogue": "CAT"})
t("without the setting every ticket is a Task", kind("none") == "Task" and kind("catalogue") == "Task")
m.E["JIRA_ISSUE_TYPES"] = json.dumps({"TRA": "Epic"})
t("what goes to the project for new products is an Epic", kind("none") == "Epic" and kind("unknown") == "Epic")
t("a product's own project still gets a Task", kind("catalogue") == "Task" and kind("promotions-pricing") == "Task")
m.E["JIRA_ISSUE_TYPES"] = json.dumps({"TRA": "<b>", "CAT": 7}); t("a type that is not a plain name is not used", kind("none") == "Task" and kind("catalogue") == "Task")
m.E["JIRA_ISSUE_TYPES"] = "{{"; t("a broken table of types: every ticket is a Task", kind("none") == "Task")
m.E["JIRA_ISSUE_TYPES"] = json.dumps({"TRA": "Epic"})
n = len(sent); r = call({"summary": "Recommendation: x", "description": "y", "labels": ["playground"], "product": "none", "theme": "rec-one"})
t("an Epic with a theme is opened once and counted after that", r[1].get("key") == "TRA-7" and json.loads(sent[-1].data.decode())["fields"]["issuetype"]["name"] == "Epic")

# One request, two teams: the second ticket is linked to the first.
m.E["JIRA_PROJECTS"] = json.dumps({"catalogue": "CAT", "shop": "SHOP"})
part = {"summary": "Change request: group the products by aisle", "description": "Why this is with Shop front: the page keeps what it read.", "labels": ["change-request"], "product": "shop", "theme": "req-h7k3q9", "count": False}
n = len(sent); r = call({**part, "relates": ["CAT-7"]})
t("a ticket that names the other half is written and linked to it", r == (200, {"key": "SHOP-7", "times": 1, "linked": ["CAT-7"]}) and len(sent) == n + 2)
t("the link is made on the board, between the two tickets", sent[-1].full_url.endswith("/rest/api/3/issueLink") and json.loads(sent[-1].data.decode()) == {"type": {"name": "Relates"}, "inwardIssue": {"key": "SHOP-7"}, "outwardIssue": {"key": "CAT-7"}})
n = len(sent); r = call({**part, "relates": ["CAT-7"], "description": "The data part is done."})
t("what follows on the same request is a comment, and links nothing again", r == (200, {"key": "SHOP-7", "times": 2}) and len(sent) == n + 1 and sent[-1].full_url.endswith("/issue/SHOP-7/comment"))
mode = "no-link"; r = call({**part, "theme": "req-h000001", "relates": ["CAT-7"]}); mode = "ok"
t("a link the board refuses does not cost the ticket", r == (200, {"key": "SHOP-7", "times": 1, "linked": []}))
t("a ticket is not linked to itself, and a key is linked once", call({**part, "theme": "req-h000002", "relates": ["SHOP-7", "CAT-7", "CAT-7"]}) == (200, {"key": "SHOP-7", "times": 1, "linked": ["CAT-7"]}))
t("without the other half's key the answer is as before", call({**part, "theme": "req-h000003"}) == (200, {"key": "SHOP-7", "times": 1}))
for bad in ["CAT-7", ["cat-7"], ["CAT-7; DROP"], [7], ["https://example.com/CAT-7"]]:
    n = len(sent); t("relates %r: bad request, nothing sent" % (bad,), call({**part, "theme": "req-h000004", "relates": bad}) == (400, {"error": "bad request"}) and len(sent) == n)
m.E["JIRA_LINK_TYPE"] = "Blocks"; call({**part, "theme": "req-h000005", "relates": ["CAT-7"]})
t("the kind of link is a setting", json.loads(sent[-1].data.decode())["type"] == {"name": "Blocks"})
del m.E["JIRA_LINK_TYPE"]
print(sum(ok), "of", len(ok))
