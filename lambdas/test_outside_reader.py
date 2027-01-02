"""Run with: python3 lambdas/test_outside_reader.py  (no AWS, no web: stand-ins)."""
import hashlib, importlib.util, json, os, sys, types
os.environ.update(TABLE="t", MODEL="m", ATI_KEY_SHA256=hashlib.sha256(b"first").hexdigest() + "," + hashlib.sha256(b"copy").hexdigest(), SEARCHES_PER_DAY="8")
counts, asked, replies, said = {}, [], {}, []
class Table:
    def update_item(self, Key, **k): counts[Key["k"]] = counts.get(Key["k"], 0) + 1; return {"Attributes": {"n": counts[Key["k"]]}}
class Client:
    def converse(self, **k):
        s = k["system"][0]["text"]; kind = "plan" if s in (m.PLAN, m.PLAN_PEOPLE) else "pick" if s in (m.PICK, m.PICK_PEOPLE) else "read"; said.append(s)
        return {"output": {"message": {"content": [{"text": replies[kind]}]}}}
sys.modules["boto3"] = types.SimpleNamespace(resource=lambda n: types.SimpleNamespace(Table=lambda t: Table()), client=lambda n: Client())
spec = importlib.util.spec_from_file_location("reader", os.path.join(os.path.dirname(os.path.abspath(__file__)), "harbour-outside-reader", "index.py")); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
def web_search(words): asked.append(words); return [{"url": "https://shop.be/a", "title": "A", "text": "x", "publishedAt": 1798675200}, {"url": "https://news.be/" + str(len(asked)), "title": "B", "text": "y"}]
m.web_search = web_search
ok = True
def t(what, passed):
    global ok; ok = ok and bool(passed); print(("ok   " if passed else "FAIL ") + what)
def no(f, *a):
    try: f(*a); return None
    except m.No as x: return str(x)
call = lambda q, **e: (lambda r: (r["statusCode"], json.loads(r["body"])))(m.handler({"body": json.dumps(q), **e}, None))

web = lambda key: {"requestContext": {}, "headers": {"X-Ati-Key": key} if key else {}}
t("no key gets nowhere", call({"action": "look"}, **web(None))[0] == 403)
t("a copy's key gets nowhere", call({"action": "look"}, **web("copy"))[0] == 403)
t("the first Harbour gets in", call({"action": "nothing"}, **web("first"))[0] == 400)
for bad in ("klant 1234 wil korting", "mail a" + "@b.be", "zie https://x.be", "", "x" * 301): t(f"these words do not go out: {bad[:24]!r}", call({"action": "look", "far": 2, "wanted": bad})[0] == 400)
t("nothing was searched for them", not asked)

for bad in ("http://shop.be/", "https://localhost/", "https://127.0.0.1/", "https://[::1]/", "https://169.254.169.254/latest", "https://a:b" + "@shop.be/", "https://shop.be:8443/", "https://x.internal/", "file:///etc/passwd", "https://2130706433/", ""): t(f"not opened: {bad}", no(m.open_address, bad))
real = m.socket.getaddrinfo
for number in ("127.0.0.1", "10.0.0.4", "169.254.169.254", "192.168.1.1", "100.64.0.1", "0.0.0.0"):
    m.socket.getaddrinfo = lambda *a, n=number: [(0, 0, 0, "", ("93.184.215.14", 443)), (0, 0, 0, "", (n, 443))]
    t(f"a name that leads to {number} is not opened", no(m.machine, "shop.be") == "address")
m.socket.getaddrinfo = real

class Conn:
    def __init__(self, host, number): self.host = host
    def request(self, how, path, headers): self.path = path
    def getresponse(self):
        s, h, b = site[(self.host, self.path)] if (self.host, self.path) in site else (404, {}, b"")
        b = [b]; return types.SimpleNamespace(status=s, getheader=lambda k: h.get(k), read=lambda n: b.pop() if b else b"")
    def close(self): pass
m.Pinned, m.machine = Conn, lambda h: "93.184.215.14"
SENTENCE = "Klanten van de winkel kunnen hun spaarpunten ruilen voor “korting” op hun aankoop."
doc = f"<html lang='nl-BE'><title>Punten</title><script>alert('nee')</script><nav>menu</nav><p>{SENTENCE.replace('winkel', '<b>winkel</b>')}</p>{'<p>Nog wat tekst over de winkel.</p>' * 9}</html>".encode()
H = {"Content-Type": "text/html; charset=utf-8"}
site = {("shop.be", "/a"): (200, H, doc), ("news.be", "/robots.txt"): (200, H, b"User-agent: *\nDisallow: /"), ("news.be", "/1"): (200, H, doc), ("jump.be", "/"): (302, {"Location": "https://127.0.0.1/"}, b""), ("sick.be", "/robots.txt"): (500, {}, b""), ("sick.be", "/"): (200, H, doc), ("pdf.be", "/"): (200, {"Content-Type": "application/pdf"}, b"%PDF")}
p = m.page("https://shop.be/a")
t("a page: its words, title and language, without scripts and menus", SENTENCE in p["text"] and p["title"] == "Punten" and p["lang"] == "nl" and "alert" not in p["text"] and "menu" not in p["text"])
t("a redirect to a machine of our own is not followed", no(m.page, "https://jump.be/") == "address")
t("robots.txt says no", no(m.page, "https://news.be/1") == "robots")
t("robots.txt that is broken counts as no", no(m.page, "https://sick.be/") == "robots")
t("a file that is no page is left out", no(m.page, "https://pdf.be/") == "no page of text")

replies.update(plan='{"nl": ["punten ruilen voor korting", "wet 2027"], "en": ["loyalty points for a discount", 7], "sources": [0, 9, true]}', pick='{"pages": [0, 0, 44, "1"]}', read=json.dumps({"fits": True, "says": "A shop lets customers trade points for a discount.", "sentence": SENTENCE.replace("“", '"').replace("”", '"')}))
code, r = call({"action": "look", "far": 2, "wanted": "customers trade their points for a discount", "sources": [{"name": "News", "url": "https://news.be/1", "about": "news"}, {"name": "own", "url": "https://127.0.0.1/", "about": "x"}]})
t("a look searches in Dutch and in English, and drops words with a number", code == 200 and asked == ["punten ruilen voor korting", "loyalty points for a discount"])
f = r["findings"]
t("one finding, with its sentence, address, language and day", len(f) == 1 and f[0]["url"] == "https://shop.be/a" and f[0]["language"] == "nl" and "spaarpunten" in f[0]["sentence"] and f[0]["read"] and f[0]["published"] == "2026-12-31")
t("a written date is read too, and no date stays empty", m.day("2026-12-04T08:46:20Z") == "2026-12-04" and m.day(None) is None)
t("the source that says no in robots.txt is left out, and that is said", "robots" in r["left_out"])
for what, a in {"a sentence that is not on the page": {"sentence": "Deze zin staat helemaal niet op de pagina, echt niet."}, "a number that is not in the sentence": {"says": "Customers get 50 points for free here."}, "a web address in what it says": {"says": "Go to https://bad.be for the discount."}}.items():
    keep = replies["read"]; replies["read"] = json.dumps({**json.loads(keep), **a})
    t(f"no finding with {what}", m.many(lambda u: m.finding("w", u, None), ["https://shop.be/a"])[0][0] is None); replies["read"] = keep
keep = replies["pick"]; replies["pick"] = ""; t("an answer that was cut off is a failure, never 'nothing found'", call({"action": "look", "far": 2, "wanted": "customers trade points"})[0] == 502); replies["pick"] = keep
said.clear(); before = list(asked); hold = m.web_search; m.web_search = lambda w: [{"url": "https://shop.be/a", "title": "A", "text": "x"}]
code, r = call({"action": "look", "far": 2, "wanted": "people who cook for a guest", "about": "people"}); m.web_search = hold
t("asked about people, it uses the questions about people, and the same checks", code == 200 and len(r["findings"]) == 1 and set(said) == {m.PLAN_PEOPLE, m.PICK_PEOPLE, m.READ_PEOPLE})
t("about anything else is refused", call({"action": "look", "far": 2, "wanted": "people who cook for a guest", "about": "me"})[0] == 400)
n = len(asked); counts.pop(next(k for k in counts if "searches" in k)); [m.take("searches", 99) for _ in asked]; replies["plan"] = replies["plan"].replace("wet 2027", "wet korting")
call({"action": "look", "far": 1, "wanted": "customers trade points"}); t("one step out: the listed sources only, no search", len(asked) == n)
for _ in range(4): call({"action": "look", "far": 2, "wanted": "customers trade points"})
t("the day's searches stop at the limit", len(asked) == 8)
t("again: the sentence still stands there", call({"action": "again", "url": "https://shop.be/a", "quote": SENTENCE})[1] == {"holds": True})
t("again: it does not", call({"action": "again", "url": "https://shop.be/a", "quote": "Deze zin staat er niet meer op, helaas."})[1]["holds"] is False)
print("all ok" if ok else "NOT ok"); sys.exit(not ok)
