"""Angel session: a rate-limit / firewall 403 must not trigger a fresh login; a real expired token must (at most every 5 min)."""
import sys, os, types
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.environ.update(MW_NO_POLLERS="1", ANGEL_API_KEY="k", ANGEL_CLIENT_CODE="c", ANGEL_PIN="1", ANGEL_TOTP_SECRET="JBSWY3DPEHPK3PXP")
import angel
A = angel
assert not A._auth_failed({"_http": 403, "message": "Access denied because of exceeding access rate"})
assert not A._auth_failed({"_http": 403, "message": "non-JSON reply (HTTP 403)"})
assert not A._auth_failed({"_http": 400, "message": "Invalid symboltoken"})
assert A._auth_failed({"_http": 200, "message": "Invalid Token", "errorcode": "AG8001"})
assert A._auth_failed({"_http": 401, "message": "Unauthorized"})
logins, posts = [], []
def fake_post(path, body, jwt=None, timeout=12):
    if path == A.LOGIN:
        logins.append(1); return {"status": True, "data": {"jwtToken": "J%d" % len(logins)}, "_http": 200}
    posts.append(jwt)
    return SCRIPT.pop(0)
A._post = fake_post
SCRIPT = [{"status": False, "message": "Access denied because of exceeding access rate", "_http": 403}]
try:
    A._call("/x", {}); raise SystemExit("should raise")
except A.AngelError as e:
    assert "limiting" in str(e), e
assert len(logins) == 1                                  # the first login only, no forced re-login
SCRIPT = [{"status": False, "message": "non-JSON reply (HTTP 403)", "_http": 403}]
try: A._call("/x", {})
except A.AngelError as e: assert "limiting" in str(e)
assert len(logins) == 1
SCRIPT = [{"status": False, "errorcode": "AG8001", "message": "Invalid Token", "_http": 200}, {"status": True, "data": {"ok": 1}, "_http": 200}]
assert A._call("/x", {}) == {"ok": 1} and len(logins) == 2 and posts[-1] == "J2"
SCRIPT = [{"status": False, "errorcode": "AG8001", "message": "Invalid Token", "_http": 200}]
try: A._call("/x", {})
except A.AngelError: pass
assert len(logins) == 2                                  # within 5 minutes: no second forced login
print("angel auth OK")
