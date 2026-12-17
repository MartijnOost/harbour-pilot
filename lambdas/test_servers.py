"""Run with: python3 lambdas/test_servers.py  (no AWS, no TypeSafe, no model: all three are stand-ins).

Checks that the two relays recognise the first Harbour and its copies, each by its own key,
that nobody else gets in, and that a copy counts against a total of its own.
"""
import hashlib, importlib.util, io, json, os, sys, time, types, urllib.request

FIRST, COPY = "key-of-the-first-harbour", "key-of-a-guest-copy"
fp = lambda k: hashlib.sha256(k.encode()).hexdigest()
counts = {}
class Table:
    def update_item(self, Key, **kw):
        counts[Key["k"]] = counts.get(Key["k"], 0) + 1
        return {"Attributes": {"n": counts[Key["k"]]}}
class Bedrock:
    def converse(self, **kw): return {"output": {"message": {"content": [{"text": "ok"}]}}, "usage": {}}
sys.modules["boto3"] = types.SimpleNamespace(resource=lambda n: types.SimpleNamespace(Table=lambda t: Table()), client=lambda n: Bedrock())
class Reply(io.BytesIO):
    def __enter__(self): return self
    def __exit__(self, *a): return False
urllib.request.urlopen = lambda req, timeout=None: Reply(b'{"answers":{}}')

def load(name, env):
    os.environ.clear(); os.environ.update(env)
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), os.path.join(os.path.dirname(os.path.abspath(__file__)), name, "index.py"))
    m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m

ok = True
def t(what, passed):
    global ok; ok = ok and passed; print(("ok   " if passed else "FAIL ") + what)
day = time.strftime("%Y-%m-%d")

# ---- the relay to TypeSafe
base = {"TABLE": "t", "TYPESAFE_API_KEY": "x", "PER_IP_HOUR": "2", "PER_DAY": "3", "MODEL": "m", "URL": "https://example.invalid"}
ask = lambda m, headers: m.handler({"headers": headers, "body": json.dumps({"state": "s", "questions": {"q": {"type": "noul"}}}), "requestContext": {"http": {"sourceIp": "1.2.3.4"}}}, None)["statusCode"]

m = load("evalution-jev-relay", {**base, "ATI_KEY_SHA256": fp(FIRST)})
counts.clear()
t("TypeSafe relay, one fingerprint: the first Harbour gets in", ask(m, {"x-ati-key": FIRST}) == 200)
t("TypeSafe relay, one fingerprint: it counts on the day's total it always used", counts == {"day#" + day: 1})
t("TypeSafe relay: another key does not get in", ask(m, {"x-ati-key": COPY}) == 403)
t("TypeSafe relay: no key and no known page does not get in", ask(m, {}) == 403)
t("TypeSafe relay: a known page still gets in, with the hourly limit", ask(m, {"origin": "https://transformaitive.com"}) == 200 and any(k.startswith("ip#") for k in counts))

m = load("evalution-jev-relay", {**base, "ATI_KEY_SHA256": fp(FIRST) + ", " + fp(COPY)})
counts.clear()
t("TypeSafe relay, two fingerprints: both get in", ask(m, {"x-ati-key": FIRST}) == 200 and ask(m, {"x-ati-key": COPY}) == 200)
t("TypeSafe relay: a copy counts on a total of its own", counts == {"day#" + day: 1, "day#" + day + "#" + fp(COPY)[:8]: 1})
for _ in range(2): ask(m, {"x-ati-key": COPY})
t("TypeSafe relay: a copy over its total is stopped", ask(m, {"x-ati-key": COPY}) == 429)
t("TypeSafe relay: and the first Harbour still gets in", ask(m, {"x-ati-key": FIRST}) == 200)
t("TypeSafe relay: a stranger's key still does not get in", ask(m, {"x-ati-key": "someone-else"}) == 403)

m = load("evalution-jev-relay", {**base, "ATI_KEY_SHA256": ""})
t("TypeSafe relay, no fingerprint set: no key gets in", ask(m, {"x-ati-key": FIRST}) == 403 and ask(m, {"x-ati-key": ""}) == 403)

# ---- the relay to the model
base = {"TABLE": "t", "PER_DAY": "2", "PER_DAY_TALK": "2", "MODEL": "m", "LABEL": "l"}
ask = lambda m, key, tier=None: m.handler({"headers": {"x-ati-key": key} if key is not None else {}, "body": json.dumps({"system": "s", "user": "u", **({"tier": tier} if tier else {})})}, None)["statusCode"]

m = load("harbour-agent-relay", {**base, "ATI_KEY_SHA256": fp(FIRST)})
counts.clear()
t("model relay, one fingerprint: the first Harbour gets in", ask(m, FIRST) == 200 and ask(m, FIRST, "talk") == 200)
t("model relay, one fingerprint: it counts on the two totals it always used", counts == {"agday#" + day: 1, "agtalk#" + day: 1})
t("model relay: another key, an empty key and no key do not get in", ask(m, COPY) == 403 and ask(m, "") == 403 and ask(m, None) == 403)

m = load("harbour-agent-relay", {**base, "ATI_KEY_SHA256": fp(FIRST) + "," + fp(COPY)})
counts.clear()
t("model relay, two fingerprints: both get in", ask(m, FIRST) == 200 and ask(m, COPY) == 200 and ask(m, COPY, "talk") == 200)
t("model relay: a copy counts on totals of its own", counts == {"agday#" + day: 1, "agday#" + day + "#" + fp(COPY)[:8]: 1, "agtalk#" + day + "#" + fp(COPY)[:8]: 1})
ask(m, COPY)
t("model relay: a copy over its total is stopped", ask(m, COPY) == 429)
t("model relay: and the first Harbour still gets in", ask(m, FIRST) == 200)

m = load("harbour-agent-relay", {**base, "ATI_KEY_SHA256": ""})
t("model relay, no fingerprint set: no key gets in", ask(m, FIRST) == 403)

print("all hold" if ok else "SOMETHING FAILED"); sys.exit(0 if ok else 1)
