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
import urllib.request

_sent = {}          # de-duplication: text hash -> time


def configured(kind="admin"):
    tok = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat = os.environ.get("TELEGRAM_ADMIN_CHAT_ID" if kind == "admin" else "TELEGRAM_CHANNEL_ID", "").strip()
    return bool(tok and chat)


def _send(chat, text, silent=False):
    tok = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    if not tok or not chat:
        return False
    h = hash((chat, text))
    if time.time() - _sent.get(h, 0) < 600:          # same message twice within 10 min: skip
        return True
    body = json.dumps({"chat_id": chat, "text": text[:4000], "parse_mode": "HTML", "disable_web_page_preview": True,
                       "disable_notification": silent}).encode()
    req = urllib.request.Request("https://api.telegram.org/bot%s/sendMessage" % tok, data=body,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            ok = json.loads(r.read().decode()).get("ok")
        _sent[h] = time.time()
        try:
            import jobs
            jobs.beat("telegram", True, "sent")
        except Exception:
            pass
        return bool(ok)
    except Exception as e:
        print(f"[Telegram] send failed: {e}")
        return False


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
