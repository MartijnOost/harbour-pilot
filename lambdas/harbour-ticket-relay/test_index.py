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
        counts[k] = counts.get(k, 0) + (ExpressionAttributeValues or {}).get(":o", 1)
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
    if "api.github.com" in req.full_url:
        if mode == "gh-refused": raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {}, io.BytesIO(b"{}"))
        if "/pulls?" in req.full_url:
            return Reply(b"[]" if mode == "no-pr" else json.dumps([{"html_url": "https://github.com/MartijnOost/harbour-shop/pull/3"}]).encode())
        r = Reply(b""); r.status = 204; return r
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

# An address in a ticket is a link a person can click.
call({**part, "theme": "req-h000006", "description": "A draft pull request: https://github.com/MartijnOost/harbour-pilot/pull/81.\nSee (https://ati.example/ati/ref/H-49F41B) and http://not.secure/x\nNo address here."})
doc = json.loads(sent[-1].data.decode())["fields"]["description"]["content"]
t("an https address becomes a link, and the full stop stays outside it", doc[0]["content"] == [{"type": "text", "text": "A draft pull request: "}, {"type": "text", "text": "https://github.com/MartijnOost/harbour-pilot/pull/81", "marks": [{"type": "link", "attrs": {"href": "https://github.com/MartijnOost/harbour-pilot/pull/81"}}]}, {"type": "text", "text": "."}])
t("a bracket around an address stays outside it, and only https is linked", [n.get("marks", [{}])[0].get("attrs", {}).get("href") for n in doc[1]["content"]] == [None, "https://ati.example/ati/ref/H-49F41B", None] and doc[1]["content"][2]["text"] == ") and http://not.secure/x")
t("a line without an address is plain text", doc[2]["content"] == [{"type": "text", "text": "No address here."}])

# The server can start the job that opens the draft pull requests.
m.E.pop("GITHUB_TOKEN", None)  # a key that happens to be set where the tests run is not this function's
for name in ("GITHUB_REPO", "GITHUB_WORKFLOW", "SHOP_REPO"): m.E.pop(name, None)  # nor is a setting of the same name: GitHub sets GITHUB_WORKFLOW where its jobs run
n = len(sent)
t("without a GitHub key: not connected, nothing sent", call({"action": "open-pull-requests"}) == (503, {"error": "not connected"}) and len(sent) == n)
m.E["GITHUB_TOKEN"] = "gh-secret"
r = call({"action": "open-pull-requests"}); req = sent[-1]
t("with the key the job is started, on main, in the one repository", r == (200, {"started": True}) and req.full_url == "https://api.github.com/repos/MartijnOost/harbour-pilot/actions/workflows/developer-agent.yml/dispatches" and req.get_method() == "POST" and json.loads(req.data.decode()) == {"ref": "main"} and req.get_header("Authorization") == "Bearer gh-secret")
t("no ticket is written for it", len(sent) == n + 1)
mode = "gh-refused"; t("GitHub says no: an error, and the key is not in the answer", call({"action": "open-pull-requests"}) == (502, {"error": "github"})); mode = "ok"
t("only the server gets in", call({"action": "open-pull-requests"}, key="guess") == (403, {"error": "key"}))
m.E["STARTS_PER_DAY"] = "0"; n = len(sent); t("a day has a limit", call({"action": "open-pull-requests"}) == (429, {"error": "limit"}) and len(sent) == n); del m.E["STARTS_PER_DAY"]

# The server asks for the address of a draft pull request in the private harbour-shop.
m.E.pop("GITHUB_TOKEN", None)
t("find a pull request without a GitHub key: not connected", call({"action": "find-pull-request", "branch": "agent-fix/req-h49f41b"}) == (503, {"error": "not connected"}))
m.E["GITHUB_TOKEN"] = "gh-secret"
r = call({"action": "find-pull-request", "branch": "agent-fix/req-h49f41b"}); req = sent[-1]
t("the address of the draft, from harbour-shop", r == (200, {"url": "https://github.com/MartijnOost/harbour-shop/pull/3"}) and req.full_url == "https://api.github.com/repos/MartijnOost/harbour-shop/pulls?state=all&head=MartijnOost:agent-fix/req-h49f41b" and req.get_method() == "GET")
mode = "no-pr"; t("no pull request yet: no address", call({"action": "find-pull-request", "branch": "agent-fix/req-h49f41b"}) == (200, {"url": None})); mode = "ok"
for bad in ["main", "agent-fix/../x", "agent-fix/A", None, 7, "agent-fix/x&state=open"]:
    t("branch %r: bad request" % (bad,), call({"action": "find-pull-request", "branch": bad}) == (400, {"error": "bad request"}))
# Moving tickets, and the check "Ticket validated" on a draft pull request in harbour-shop.
m.E["JIRA_PROJECTS"] = json.dumps({"catalogue": "CAT", "shop": "SHOP"})
board = {"posted": {}, "status": "In Progress", "pr": {"title": "SHOP-9: Show the aisles", "state": "open", "merged_at": None, "merge_commit_sha": None, "head": {"sha": "abc123"}, "html_url": "https://github.com/MartijnOost/harbour-shop/pull/4"}}
calls = []
def ok200(body): r = Reply(body); r.status = 200; return r
def fake(req, timeout=None):
    calls.append((req.get_method(), req.full_url, json.loads(req.data.decode()) if req.data else None))
    u = req.full_url
    if u.endswith("?fields=status"): return ok200(json.dumps({"fields": {"status": {"name": board["status"]}}}).encode())
    if u.endswith("/transitions") and req.get_method() == "GET":
        return ok200(json.dumps({"transitions": [{"id": "2", "to": {"name": "In Review"}}, {"id": "3", "to": {"name": "Validated"}}, {"id": "41", "to": {"name": "Done"}}, {"id": "31", "to": {"name": "In Progress"}}]}).encode())
    if u.endswith("/transitions"): board["status"] = {"2": "In Review", "3": "Validated", "41": "Done", "31": "In Progress"}[json.loads(req.data.decode())["transition"]["id"]]; r = Reply(b""); r.status = 204; return r
    if "/pulls?state=open" in u: return ok200(json.dumps(board.get("open", [])).encode())
    if "/pulls?" in u: return ok200(json.dumps([board["pr"]] if board["pr"] else []).encode())
    if "/commits/" in u and "/statuses?" in u: return ok200(json.dumps(board["posted"].get(u.split("/commits/")[1].split("/")[0], [])).encode())
    if "/statuses/" in u: board["posted"].setdefault(u.rsplit("/", 1)[1], []).insert(0, json.loads(req.data.decode())); return Reply(b"{}")
    raise AssertionError(u)
m.urllib.request.urlopen = fake
mv = lambda key, to: call({"action": "move-ticket", "key": key, "to": to})
t("a ticket moves to In Review", mv("SHOP-9", "In Review") == (200, {"moved": True, "status": "In Review"}) and board["status"] == "In Review" and calls[-1][2] == {"transition": {"id": "2"}})
n = len(calls); t("already there: nothing is moved", mv("SHOP-9", "In Review") == (200, {"moved": True, "status": "In Review"}) and len(calls) == n + 1)
t("the relay never moves a ticket to Validated", mv("SHOP-9", "Validated") == (400, {"error": "bad request"}) and board["status"] == "In Review")
t("a board the relay does not write to: refused", mv("HR-1", "Done") == (400, {"error": "bad request"}))
t("not a ticket's key: refused", mv("SHOP-9/../x", "Done") == (400, {"error": "bad request"}))
rv = lambda key="SHOP-9", branch="agent-fix/req-h1": call({"action": "review", "branch": branch, "key": key})
r = rv(); st = [c for c in calls if "/statuses/" in c[1]][-1]
t("in review: the check waits", r[1]["check"] == "pending" and r[1]["open"] and not r[1]["merged"] and st[1].endswith("/repos/MartijnOost/harbour-shop/statuses/abc123") and st[2]["context"] == "Ticket validated" and st[2]["description"] == "SHOP-9 is In Review" and st[2]["target_url"].endswith("/browse/SHOP-9"))
board["status"] = "Validated"; r = rv(); st = [c for c in calls if "/statuses/" in c[1]][-1]
t("validated: the check passes", r[1]["check"] == "success" and st[2]["state"] == "success")
n = len([c for c in calls if "/statuses/" in c[1]]); r = rv(); r2 = rv()
t("the same answer is not written again: GitHub keeps at most 1,000 for one commit", r[1]["check"] == "success" and r2[1]["check"] == "success" and len([c for c in calls if "/statuses/" in c[1]]) == n)
n = len([c for c in calls if "/statuses/" in c[1]]); r = rv(key="SHOP-10")
t("a pull request that does not name its ticket fails, and no check is set", r[1]["check"] == "failure" and len([c for c in calls if "/statuses/" in c[1]]) == n)
board["pr"] = dict(board["pr"], state="closed", merged_at="2026-12-20T10:00:00Z", merge_commit_sha="def456"); n = len([c for c in calls if "/statuses/" in c[1]]); r = rv()
t("merged: said so, with its commit, and no check is set any more", r[1]["merged"] and r[1]["merged_sha"] == "def456" and not r[1]["open"] and len([c for c in calls if "/statuses/" in c[1]]) == n)
board["pr"] = None; t("no pull request yet", rv() == (200, {"found": False}))
# A person's pull request in harbour-shop gets the same check, from the ticket its title starts with.
others = lambda: call({"action": "review-others"})
posts = lambda: [c for c in calls if "/statuses/" in c[1]]
board["status"] = "In Review"
board["open"] = [
    {"number": 7, "title": "SHOP-17: the agent's own draft", "head": {"ref": "agent-fix/req-h6f7767", "sha": "aaa111"}},
    {"number": 8, "title": "SHOP-18: Catalogue and stock may change the details", "head": {"ref": "catalogue-product-details", "sha": "bbb222"}},
    {"number": 9, "title": "Fix a typo", "head": {"ref": "typo", "sha": "ccc333"}},
    {"number": 10, "title": "HR-4: a board the relay does not know", "head": {"ref": "hr", "sha": "ddd444"}},
]
n = len(posts()); r = others()
t("a person's pull request waits while its ticket is in review; the agent's own draft is left to its request", r[0] == 200 and [c["number"] for c in r[1]["checked"]] == [8, 9, 10] and r[1]["checked"][0] == {"number": 8, "key": "SHOP-18", "status": "In Review", "check": "pending"} and board["posted"]["bbb222"][0]["description"] == "SHOP-18 is In Review" and board["posted"]["bbb222"][0]["target_url"].endswith("/browse/SHOP-18") and "aaa111" not in board["posted"])
t("a title without a ticket, or with one of an unknown board, is told so and waits", all(c["key"] is None and c["check"] == "pending" for c in r[1]["checked"][1:]) and board["posted"]["ccc333"][0]["description"].startswith("The title must start with its ticket") and "target_url" not in board["posted"]["ccc333"][0] and len(posts()) == n + 3)
n = len(posts()); others(); t("looking again writes nothing", len(posts()) == n)
board["status"] = "Validated"; n = len(posts()); r = others()
t("validated by a person: the check passes, and only that is written", r[1]["checked"][0]["check"] == "success" and board["posted"]["bbb222"][0]["state"] == "success" and len(posts()) == n + 1)
board["open"] = [{"number": 20 + i, "title": "SHOP-%d: x" % (20 + i), "head": {"ref": "b%d" % i, "sha": "%04x" % (4096 + i)}} for i in range(14)]
t("at most ten in one look", len(others()[1]["checked"]) == 10)
board["open"] = [{"number": 8, "title": "SHOP-18: x", "head": {"ref": "x", "sha": "../../x"}}]; n = len(calls); r = others()
t("a commit name that is not one: no check is set", r[1]["checked"][0]["check"] is None and not any("/x" in c[1] and "statuses" in c[1] for c in calls[n:]))
board["open"] = []; board["status"] = "Validated"
t("a branch that is not the agent's: refused", rv(branch="main") == (400, {"error": "bad request"}))
m.E.pop("GITHUB_TOKEN", None); t("without a GitHub key: not connected", rv() == (503, {"error": "not connected"}) and others() == (503, {"error": "not connected"}))
# What people wrote on a ticket: the agent reads the answers to its question.
m.E["GITHUB_TOKEN"] = "gh-secret"; m._me = None
adf = lambda t: {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": t}]}]}
thread = [
    {"author": {"accountId": "agent", "displayName": "Harbour developer agent"}, "created": "2026-12-20T21:00:00.000+0100", "body": adf("Developer agent: which images?")},
    {"author": {"accountId": "p1", "displayName": "Anna"}, "created": "2026-12-20T20:59:00.000+0100", "body": adf("before the question")},
    {"author": {"accountId": "p1", "displayName": "Anna"}, "created": "2026-12-20T21:30:00.000+0100", "body": adf("Marketing sends them. Use option 2.")},
    {"author": {"accountId": "p2", "displayName": "Bo"}, "created": "2026-12-20T22:00:00.000+0100", "body": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Agreed"}, {"type": "hardBreak"}, {"type": "text", "text": "by Friday"}]}]}},
]
def fake2(req, timeout=None):
    calls.append((req.get_method(), req.full_url, None))
    if req.full_url.endswith("/myself"): return ok200(b'{"accountId": "agent"}')
    if "/comment?" in req.full_url: return ok200(json.dumps({"comments": thread}).encode())
    if req.full_url.endswith("?fields=status"): return ok200(b'{"fields": {"status": {"name": "Backlog"}}}')
    raise AssertionError(req.full_url)
m.urllib.request.urlopen = fake2
cm = lambda key="CAT-6", since="2026-12-20T20:00:00Z": call({"action": "comments", "key": key, "since": since})
r = cm()
t("people's comments after the question, not the agent's own, in plain text, in UTC, with the ticket's status", r[0] == 200 and r[1]["status"] == "Backlog" and [c["text"] for c in r[1]["comments"]] == ["Marketing sends them. Use option 2.", "Agreed\nby Friday"] and r[1]["comments"][0] == {"at": "2026-12-20T20:30:00Z", "who": "Anna", "text": "Marketing sends them. Use option 2."})
t("only what came after the time asked for", [c["text"] for c in cm(since="2026-12-20T20:45:00Z")[1]["comments"]] == ["Agreed\nby Friday"])
t("a board the relay does not write to: refused", cm(key="HR-1")[0] == 400)
t("a time that is not a time: refused", cm(since="yesterday")[0] == 400)
# The server's warnings and errors go to this function's own log.
import io as _io, contextlib
buf = _io.StringIO()
with contextlib.redirect_stdout(buf):
    r = call({"action": "log", "lines": ["Change request H-1: the answer on CAT-7 could not be read (timeout).", "line\nwith\x1b[31m control", 7, ""]})
t("lines are written to the log, cleaned, and counted", r == (200, {"kept": 2}) and "server: Change request H-1: the answer on CAT-7 could not be read (timeout)." in buf.getvalue() and "server: line with [31m control" in buf.getvalue())
t("no lines: bad request", call({"action": "log", "lines": []})[0] == 400 and call({"action": "log", "lines": "x"})[0] == 400)
m.E["LOG_LINES_PER_DAY"] = "3"
with contextlib.redirect_stdout(_io.StringIO()):
    t("over the day's lines: refused", call({"action": "log", "lines": ["a", "b"]}) == (429, {"error": "limit"}))
# One ticket blocks another.
def fake3(req, timeout=None):
    calls.append((req.get_method(), req.full_url, json.loads(req.data.decode()) if req.data else None))
    r = Reply(b"{}"); r.status = 201; return r
m.urllib.request.urlopen = fake3
r = call({"action": "block", "blocker": "CAT-8", "blocked": "SHOP-12"})
t("CAT-8 blocks SHOP-12", r == (200, {"linked": True}) and calls[-1][1].endswith("/rest/api/3/issueLink") and calls[-1][2] == {"type": {"name": "Blocks"}, "inwardIssue": {"key": "CAT-8"}, "outwardIssue": {"key": "SHOP-12"}})
t("a ticket cannot block itself, nor one on a board the relay does not write to", call({"action": "block", "blocker": "CAT-8", "blocked": "CAT-8"})[0] == 400 and call({"action": "block", "blocker": "HR-1", "blocked": "SHOP-12"})[0] == 400)
# ---- A rule's ticket follows the rules desk ----
rule = {"status": "In Review", "labels": ["rule"]}
def fake4(req, timeout=None):
    calls.append((req.get_method(), req.full_url, json.loads(req.data.decode()) if req.data else None))
    u = req.full_url
    if u.endswith("?fields=status,labels"):
        if "CAT-404" in u: raise urllib.error.HTTPError(u, 404, "Gone", {}, io.BytesIO(b"{}"))
        return ok200(json.dumps({"fields": {"status": {"name": rule["status"]}, "labels": rule["labels"]}}).encode())
    if u.endswith("/transitions") and req.get_method() == "GET":
        return ok200(json.dumps({"transitions": [{"id": "2", "to": {"name": "In Review"}}, {"id": "3", "to": {"name": "Validated"}}]}).encode())
    if u.endswith("/transitions"): rule["status"] = {"2": "In Review", "3": "Validated"}[json.loads(req.data.decode())["transition"]["id"]]; r = Reply(b""); r.status = 204; return r
    raise AssertionError(u)
m.urllib.request.urlopen = fake4
rt = lambda key, confirmed: call({"action": "rule-ticket", "key": key, "confirmed": confirmed})
t("a rule not confirmed at the desk stays where it is", rt("CAT-20", False) == (200, {"status": "In Review", "moved": False}))
t("confirmed at the desk: the rule's ticket goes to Validated", rt("CAT-20", True) == (200, {"status": "Validated", "moved": True, "was": "In Review"}) and rule["status"] == "Validated")
n = len(calls); t("already there: nothing is moved again", rt("CAT-20", True) == (200, {"status": "Validated", "moved": False}) and len(calls) == n + 1)
t("put on Validated by hand without the desk: it goes back to In Review", rt("CAT-20", False) == (200, {"status": "In Review", "moved": True, "was": "Validated"}) and rule["status"] == "In Review")
rule["labels"] = ["playground"]
t("a ticket that is not a rule's is never set to Validated this way", rt("CAT-20", True) == (400, {"error": "not a rule's ticket"}) and rule["status"] == "In Review")
t("the ordinary move still never sets Validated", call({"action": "move-ticket", "key": "CAT-20", "to": "Validated"}) == (400, {"error": "bad request"}))
t("a ticket that is not there, a board the relay does not write to, a yes that is not a yes: refused", rt("CAT-404", True)[0] == 404 and rt("HR-1", True)[0] == 400 and rt("CAT-20", "yes")[0] == 400)
print(sum(ok), "of", len(ok))
