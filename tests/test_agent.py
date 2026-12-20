"""Ask MarketWisdom: tool loop with a fake Gemini, limits (3/day users, admins more), access (admins only), refunds, routes."""
import sys, os, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.makedirs("/home/claude/mwtest/runs/agent", exist_ok=True)
os.chdir("/home/claude/mwtest/runs/agent")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1", GEMINI_API_KEY="k")
for name in ("yfinance", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
try:
    from google.genai import types as gt                     # the real SDK types (installed in CI from requirements)
except Exception:
    print("google-genai not installed — skipping agent test"); raise SystemExit(0)
import database; database.init_db()
import fake_eod
fake_eod.install(end=dt.date(2026, 12, 18))
import agent as AG

# ── tools work on our data ──
r = AG.run_tool("get_stock", {"symbol": "stk05"})
assert "data" in r and '"symbol": "STK05"' in r["data"] and "rsi14" in r["data"], r
assert "error" in AG.run_tool("get_stock", {"symbol": "NOPE"})["data"] or "No price history" in AG.run_tool("get_stock", {"symbol": "NOPE"})["data"]
assert "unknown tool" in AG.run_tool("hack", {})["error"]
assert AG.run_tool("get_stock", {"symbol": "STK01", "evil": "x"}).get("data")       # unknown args dropped
big = AG._trim({"series": [1] * 100, "x": list(range(100)), "s": "a" * 1000})
assert "series" not in big and len(big["x"]) == 12 and len(big["s"]) < 310

# ── fake Gemini: first asks for two tools, then answers using what it got ──
calls = []
class FakeResp:
    def __init__(self, fcs=None, text=None):
        self.function_calls = fcs; self.text = text
        self.candidates = [types.SimpleNamespace(content=gt.Content(role="model", parts=[gt.Part.from_function_call(name=f.name, args=f.args) for f in (fcs or [])] or [gt.Part.from_text(text=text or "")]))]
def fake_generate(client, model, contents, config):
    calls.append((model, len(contents), bool(config.tools)))
    assert all(c.role in ("user", "model") for c in contents), [c.role for c in contents]     # the only roles Gemini accepts
    tool_msgs = [c for c in contents if c.role == "user" and c.parts and getattr(c.parts[0], "function_response", None)]
    if not tool_msgs:
        return FakeResp(fcs=[types.SimpleNamespace(name="get_stock", args={"symbol": "STK05"}), types.SimpleNamespace(name="get_market_mood", args={})])
    got = tool_msgs[-1].parts[0].function_response.response
    assert "data" in got and "STK05" in got["data"]
    return FakeResp(text="**STK05** last closed at the price shown. Not investment advice.")
AG._generate = fake_generate
AG._client = lambda: object()
out = AG.answer("How is STK05 doing?")
assert out["answer"].startswith("**STK05**") and [s["tool"] for s in out["steps"]] == ["get_stock", "get_market_mood"], out
assert calls[0][0] == "gemini-2.5-flash" and calls[0][2] is True

# a model that keeps calling tools is stopped after MAX_STEPS and asked to answer
loops = []
def loopy(client, model, contents, config):
    loops.append(1)
    if config.tools:
        return FakeResp(fcs=[types.SimpleNamespace(name="get_market_mood", args={})])
    return FakeResp(text="final")
AG._generate = loopy
assert AG.answer("x")["answer"] == "final" and len(loops) == AG.MAX_STEPS + 1

# first model fails → the second model answers
def flaky(client, model, contents, config):
    if model == AG.MODELS[0]:
        raise RuntimeError("503 overloaded")
    return FakeResp(text="from backup")
AG._generate = flaky
assert AG.answer("x")["model"] == AG.MODELS[1]

# ── access + limits ──
AG._generate = fake_generate
user, admin = {"email": "u@x.com", "is_admin": False}, {"email": "a@x.com", "is_admin": True}
assert AG.ask(user, "hello there")[0] == 403                      # hidden from users for now
code, o = AG.ask(admin, "How is STK05 doing?")
assert code == 200 and o["answer"] and o["remaining"] == AG.ADMIN_LIMIT - 1 and o["limit"] == AG.ADMIN_LIMIT
AG.OPEN_TO_ALL = True                                             # later, when opened to everyone
for i in range(3):
    code, o = AG.ask(user, "How is STK05 doing?")
    assert code == 200 and o["remaining"] == 2 - i, o
code, o = AG.ask(user, "one more?")
assert code == 429 and "3 questions" in o["error"] and o["remaining"] == 0
# a failed answer isn't counted
AG._generate = lambda *a: (_ for _ in ()).throw(RuntimeError("down"))
u2 = {"email": "v@x.com", "is_admin": False}
code, o = AG.ask(u2, "anything?")
assert code == 200 and "wasn't counted" in o["error"] and o["remaining"] == 3, o
assert AG.ask(u2, "x")[0] == 400 and AG.ask(u2, "y" * 700)[0] == 400
AG.OPEN_TO_ALL = False
log, _ = database.get_screener_results("agent_log")
assert len(log) == 5 and log[0]["tools"] == ["get_stock", "get_market_mood"] and "error" in log[-1]
os.environ["GEMINI_API_KEY"] = ""
assert "isn't set up" in AG.ask(admin, "hi there")[1]["error"]
os.environ["GEMINI_API_KEY"] = "k"

# ── routes ──
import app as A
c = A.app.test_client()
A.current_user = lambda: user; A._session_user = A.current_user
assert c.get("/api/agent/status").status_code == 403 and c.post("/api/agent/ask", json={"question": "hi there"}).status_code == 403
assert c.get("/api/agent/log").status_code == 403
A.current_user = lambda: admin; A._session_user = A.current_user
AG._generate = fake_generate
st = c.get("/api/agent/status").get_json()
assert st["allowed"] and st["configured"] and st["remaining"] == AG.ADMIN_LIMIT - 1 and len(st["suggestions"]) >= 4
j = c.post("/api/agent/ask", json={"question": "How is STK05 doing?", "history": [{"q": "hi", "a": "hello"}]}).get_json()
assert j["answer"] and j["steps"]
assert c.get("/api/agent/log").get_json()["log"][0]["q"] == "How is STK05 doing?"
print("agent OK")
