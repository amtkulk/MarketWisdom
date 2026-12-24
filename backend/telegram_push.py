"""Send messages through a Telegram bot.

Set in Azure (App Service → Environment variables), never in code:
  TELEGRAM_BOT_TOKEN       the bot's token from @BotFather
  TELEGRAM_ADMIN_CHAT_ID   your own chat id (job failures, private alerts)
  TELEGRAM_CHANNEL_ID      the channel to post Stock of the Day / IPO updates to, e.g. @yourchannel
                           (the bot must be an admin of the channel)
Without them nothing is sent and nothing fails.
"""
import json
import os
import threading
import time
import urllib.error
import urllib.request

_sent = {}          # de-duplication: text hash -> time


def configured(kind="admin"):
    tok = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat = os.environ.get("TELEGRAM_ADMIN_CHAT_ID" if kind == "admin" else "TELEGRAM_CHANNEL_ID", "").strip()
    return bool(tok and chat)


LIMIT = 3900        # Telegram allows 4,096 characters a message
last_error = {"text": None, "at": None}


def _parts(text, limit=LIMIT):
    """Split a long message at line breaks (never inside an HTML tag)."""
    if len(text) <= limit:
        return [text]
    out, cur = [], ""
    for line in text.split("\n"):
        while len(line) > limit:                    # one enormous line: cut it plain
            out.append(cur) if cur else None
            cur = ""
            out.append(_plain(line[:limit]))
            line = line[limit:]
        if len(cur) + len(line) + 1 > limit:
            out.append(cur)
            cur = line
        else:
            cur = cur + "\n" + line if cur else line
    if cur:
        out.append(cur)
    return [p for p in out if p.strip()]


def _plain(t):
    import html
    import re
    return html.unescape(re.sub(r"<[^>]+>", "", t))


def _post_one(tok, chat, text, silent, html_mode=True):
    """(ok, error text) for one sendMessage call."""
    body = {"chat_id": chat, "text": text, "disable_web_page_preview": True, "disable_notification": silent}
    if html_mode:
        body["parse_mode"] = "HTML"
    req = urllib.request.Request("https://api.telegram.org/bot%s/sendMessage" % tok, data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            d = json.loads(r.read().decode())
        return bool(d.get("ok")), (None if d.get("ok") else str(d.get("description"))[:200])
    except urllib.error.HTTPError as e:
        try:
            desc = json.loads(e.read().decode()).get("description")
        except Exception:
            desc = None
        return False, "HTTP %s: %s" % (e.code, desc or e.reason)
    except Exception as e:
        return False, str(e)[:200]


def _send(chat, text, silent=False):
    tok = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    if not tok or not chat:
        return False
    h = hash((chat, text))
    if time.time() - _sent.get(h, 0) < 600:          # same message twice within 10 min: skip
        return True
    ok_all = True
    for part in _parts(text):
        ok, err = _post_one(tok, chat, part, silent)
        if not ok and err and ("parse" in err.lower() or "entit" in err.lower()):
            ok, err2 = _post_one(tok, chat, _plain(part), silent, html_mode=False)   # formatting problem: send plain
            err = err if not ok else None
        if not ok:
            ok_all = False
            last_error.update(text=err, at=time.strftime("%H:%M:%S"))
            print(f"[Telegram] send failed: {err}")
            break
    if ok_all:
        _sent[h] = time.time()
    try:
        import jobs
        jobs.beat("telegram", ok_all, "sent" if ok_all else "failed: %s" % last_error["text"])
    except Exception:
        pass
    return ok_all


def admin(text):
    """Private message to the admin (runs in the background)."""
    chat = os.environ.get("TELEGRAM_ADMIN_CHAT_ID", "").strip()
    if chat:
        threading.Thread(target=_send, args=(chat, text), daemon=True).start()


def channel(text, silent=False):
    chat = os.environ.get("TELEGRAM_CHANNEL_ID", "").strip()
    if not chat:
        return False
    return _send(chat, text, silent)


def esc(t):
    return str(t if t is not None else "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
