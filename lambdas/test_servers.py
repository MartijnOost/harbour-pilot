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
sent = []
stop = "end_turn"
class Bedrock:
    def converse(self, **kw):
        sent.append(kw)
        return {"output": {"message": {"content": [{"reasoningContent": {}}, {"text": "ok"}]}}, "usage": {"inputTokens": 5}, "stopReason": stop}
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
base = {"TABLE": "t", "TYPESAFE_API_KEY": "x", "PER_IP_HOUR": "2", "PER_DAY": "3", "PER_DAY_SITE": "1", "MODEL": "m", "URL": "https://example.invalid"}
ask = lambda m, headers: m.handler({"headers": headers, "body": json.dumps({"state": "s", "questions": {"q": {"type": "noul"}}}), "requestContext": {"http": {"sourceIp": "1.2.3.4"}}}, None)["statusCode"]

m = load("evalution-jev-relay", {**base, "ATI_KEY_SHA256": fp(FIRST)})
counts.clear()
t("TypeSafe relay, one fingerprint: the first Harbour gets in", ask(m, {"x-ati-key": FIRST}) == 200)
t("TypeSafe relay, one fingerprint: it counts on the day's total it always used", counts == {"day#" + day: 1})
t("TypeSafe relay: another key does not get in", ask(m, {"x-ati-key": COPY}) == 403)
t("TypeSafe relay: no key and no known page does not get in", ask(m, {}) == 403)
t("TypeSafe relay: a known page still gets in, with the hourly limit", ask(m, {"origin": "https://transformaitive.com"}) == 200 and any(k.startswith("ip#") for k in counts))
t("TypeSafe relay: the sites count on a total of their own", counts["day#" + day] == 1 and counts["day#" + day + "#site"] == 1)
t("TypeSafe relay: the sites' total used up stops the sites", ask(m, {"origin": "https://transformaitive.com"}) == 429)
t("TypeSafe relay: and the first Harbour still gets in", ask(m, {"x-ati-key": FIRST}) == 200)
t("TypeSafe relay: the first Harbour has what the sites leave of the day, and no more", ask(m, {"x-ati-key": FIRST}) == 429)
m = load("evalution-jev-relay", {k: v for k, v in {**base, "PER_DAY": "5000", "ATI_KEY_SHA256": fp(FIRST)}.items() if k != "PER_DAY_SITE"})
counts.clear(); counts.update({"day#" + day + "#site": 999, "day#" + day: 3999})
t("TypeSafe relay, as it is set: 1000 a day for the sites, 4000 for the first Harbour", [ask(m, h) for h in ({"origin": "https://transformaitive.com"}, {"x-ati-key": FIRST}) for _ in range(2)] == [200, 429, 200, 429])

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

m = load("harbour-agent-relay", {**base, "PER_DAY_TALK": "1", "PER_DAY_TALK_COPY": "3", "ATI_KEY_SHA256": fp(FIRST) + "," + fp(COPY)})
counts.clear()
t("model relay: a copy has its own limit for the larger model", [ask(m, COPY, "talk") for _ in range(4)] == [200, 200, 200, 429])
t("model relay: and the first Harbour keeps the limit it had", [ask(m, FIRST, "talk") for _ in range(2)] == [200, 429])

m = load("harbour-agent-relay", {**base, "ATI_KEY_SHA256": ""})
t("model relay, no fingerprint set: no key gets in", ask(m, FIRST) == 403)

# ---- the relay to the model: thinking time, the part that stays the same, and what was cut
m = load("harbour-agent-relay", {**base, "PER_DAY": "99", "ATI_KEY_SHA256": fp(FIRST)})
def full(**body):
    printed, keep = io.StringIO(), sys.stdout
    sys.stdout = printed
    try: r = m.handler({"headers": {"x-ati-key": FIRST}, "body": json.dumps({"system": "s", "user": "u", **body})}, None)
    finally: sys.stdout = keep
    return r["statusCode"], json.loads(r["body"]), sent[-1], json.loads(printed.getvalue())

code, answer, call, line = full()
t("model relay: a request of before still goes as it went", code == 200 and call["messages"] == [{"role": "user", "content": [{"text": "u"}]}] and "additionalModelRequestFields" not in call)
t("model relay: it says why the answer ended, and that nothing was cut", answer["stop"] == "end_turn" and answer["cut"] is False and answer["input_cut"] is False)
_, _, call, _ = full(effort="low")
t("model relay: the thinking time is passed on", call["additionalModelRequestFields"] == {"output_config": {"effort": "low"}})
_, _, call, _ = full(effort="endless")
t("model relay: a thinking time that does not exist is left out", "additionalModelRequestFields" not in call)
_, _, call, _ = full(fixed="the contract", user="round 2")
t("model relay: the part that stays the same goes first and is kept", call["messages"][0]["content"] == [{"text": "the contract"}, {"cachePoint": {"type": "default"}}, {"text": "round 2"}])
_, answer, call, line = full(fixed="f" * 15000, user="u" * 9000, agent="Explorer!")
t("model relay: input that is too long is cut at 20,000 together, and the answer and the log say so", answer["input_cut"] is True and len(call["messages"][0]["content"][2]["text"]) == 5000 and line["chars_given"] == 24000 and line["chars_sent"] == 20000 and line["call"] == "explorer")
_, answer, _, line = full(user="u" * 100, given=300)
t("model relay: what the caller had cut before sending counts as cut too", answer["input_cut"] is True and line["chars_given"] == 300)
_, answer, _, line = full(system="s" * 9000)
t("model relay: instructions that are too long are noticed", answer["input_cut"] is True and line["system_cut"] is True)
m = load("harbour-agent-relay", {**base, "PER_DAY": "99", "PER_DAY_TALK": "99", "MODEL_TALK": "large", "LABEL_TALK": "L", "ATI_KEY_SHA256": fp(FIRST)})
counts.clear()
_, answer, call, line = full(tier="talk")
t("model relay: a conversation goes to the larger model", call["modelId"] == "large" and answer["model"] == "L")
_, answer, call, line = full(tier="talk", size="small")
t("model relay: a conversation can go to the smaller model, and still counts as a conversation", call["modelId"] == "m" and answer["model"] == "l" and line["model"] == "l" and counts == {"agtalk#" + day: 2})
_, _, call, _ = full(size="large")
t("model relay: a size alone does not open the larger model", call["modelId"] == "m")
stop = "max_tokens"
_, answer, _, line = full(user="a secret question")
t("model relay: an answer that was cut off is called that", answer["cut"] is True and line["stop"] == "max_tokens")
t("model relay: the log holds no word of what was asked or answered", "secret" not in json.dumps(line) and '"ok"' not in json.dumps(line))

print("all hold" if ok else "SOMETHING FAILED"); sys.exit(0 if ok else 1)
