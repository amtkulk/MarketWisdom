"""API for the Paper Trading page (/api/paper/*). Signed-in users only; admin endpoints for
fresh-start requests. Real orders are never placed anywhere."""
import sys

from flask import Blueprint, jsonify, request

import angel
import paper
import paper_orders as porders

paper_bp = Blueprint("paper", __name__)


def _user():
    mod = sys.modules.get("app") or sys.modules.get("__main__")
    try:
        return mod.current_user() if hasattr(mod, "current_user") else None
    except Exception:
        return None


def _need_user():
    u = _user()
    if not u or not u.get("email"):
        return None, (jsonify({"error": "Please sign in to use Paper Trading."}), 401)
    return u, None


def _need_member():
    """Signed in AND approved for Paper Trading (admins always are)."""
    u, err = _need_user()
    if err:
        return None, err
    st = paper.access_status(u["email"], bool(u.get("is_admin")))
    if st not in ("admin", "approved"):
        return None, (jsonify({"error": "Paper Trading is by approval. Request access on the Paper Trading page.",
                               "access": st}), 403)
    return u, None


def _need_admin():
    u, err = _need_user()
    if err:
        return None, err
    if not u.get("is_admin"):
        return None, (jsonify({"error": "Admin access required."}), 403)
    return u, None


def _wrap(fn):
    try:
        return jsonify(fn())
    except paper.PaperError as e:
        return jsonify({"error": str(e)}), 400
    except angel.AngelError as e:
        return jsonify({"error": str(e), "data_unavailable": True}), 503
    except Exception as e:
        print(f"[Paper] {request.path}: {e}")
        return jsonify({"error": "Something went wrong: %s" % str(e)[:120]}), 500


def _seg(v):
    v = (v or "EQ").upper()
    return v if v in paper.SEGS else "EQ"


def _dseg(v):
    """F&O or commodities (the contract-based segments)."""
    v = (v or "FO").upper()
    return v if v in paper.DERIV else "FO"


@paper_bp.before_app_request
def _bg():
    paper.ensure_background()
    porders.ensure_started()


@paper_bp.route("/api/paper/status")
def p_status():
    st = angel.status()
    u = _user()
    out = {"live": st["configured"], "market_open": paper.market_open(), "capital": paper.CAPITAL,
           "mcx_open": paper.market_open(seg="MCX"), "mcx_close": paper.mcx_close(paper.now_ist().date()).strftime("%-I:%M %p")}
    if u and u.get("is_admin"):
        out["admin"] = st
    return jsonify(out)


@paper_bp.route("/api/paper/account")
def p_account():
    u, err = _need_member()
    if err:
        return err
    return _wrap(lambda: paper.summary(u["email"], _seg(request.args.get("seg")), u.get("name", "")))


@paper_bp.route("/api/paper/quote")
def p_quote():
    u, err = _need_member()
    if err:
        return err
    sym = (request.args.get("symbol") or "").upper().strip()

    def go():
        q = paper.eq_quotes([sym]).get(sym)
        if not q:
            raise paper.PaperError("No price for %s. Use the NSE symbol, e.g. HINDZINC." % sym)
        return dict(q, symbol=sym)
    return _wrap(go)


@paper_bp.route("/api/paper/search")
def p_search():
    u, err = _need_member()
    if err:
        return err
    q, seg = request.args.get("q", ""), _seg(request.args.get("seg"))

    def go():
        if seg == "EQ":
            return {"items": angel.search_equity(q) if angel.configured() else []}
        und = [x for x in angel.underlyings(paper.EXCH.get(seg, "NFO")) if x.startswith((q or "").upper())]
        return {"items": und[:15]}
    return _wrap(go)


@paper_bp.route("/api/paper/underlyings")
def p_underlyings():
    u, err = _need_member()
    if err:
        return err
    seg = _dseg(request.args.get("seg"))
    return _wrap(lambda: {"items": angel.underlyings(paper.EXCH[seg]),
                          "indices": [i for i in angel.INDEX_NAMES] if seg == "FO" else []})


@paper_bp.route("/api/paper/chain")
def p_chain():
    u, err = _need_member()
    if err:
        return err
    a = request.args
    seg = _dseg(a.get("seg"))
    return _wrap(lambda: paper.chain(a.get("und", "NIFTY" if seg == "FO" else "CRUDEOIL"), a.get("expiry"),
                                     min(25, max(4, int(a.get("n", 12)))), seg))


@paper_bp.route("/api/paper/order", methods=["POST"])
def p_order():
    u, err = _need_member()
    if err:
        return err
    b = request.get_json(silent=True) or {}
    seg = _seg(b.get("seg"))

    def go():
        name = u.get("name", "")
        sl, tgt = b.get("sl"), b.get("target")
        legs = b.get("legs") or []
        one = legs[0] if seg != "EQ" and len(legs) == 1 else None
        if (sl or tgt) and seg != "EQ" and not one:
            raise paper.PaperError("A stop-loss/target on a multi-leg order: place the order, then use 'P&L exit' on the strategy.")
        if (b.get("type") or "").upper() == "LIMIT":
            if seg == "EQ":
                o = porders.place_limit(u["email"], seg, b.get("price"), name, symbol=b.get("symbol"), side=b.get("side"),
                                        qty=b.get("qty"), product=b.get("product"), sl=sl, target=tgt)
            else:
                if not one:
                    raise paper.PaperError("Limit orders are for a single contract. For a multi-leg strategy use a market order.")
                o = porders.place_limit(u["email"], seg, b.get("price"), name, token=one.get("token"), side=one.get("side"),
                                        lots=one.get("lots"), sl=sl, target=tgt)
            return {"pending": o, "account": paper.summary(u["email"], seg, name)}
        warn = None
        if seg == "EQ":
            side = (b.get("side") or "").upper()
            sym = (b.get("symbol") or "").upper().strip()
            if sl or tgt:
                q = paper.eq_quotes([sym]).get(sym) or {}
                sl, tgt = porders.check_levels(side, q.get("ltp"), sl, tgt)
            o, _ = paper.place_equity(u["email"], sym, side, b.get("qty"), b.get("product"), name)
            warn = porders.attach_after_market(u["email"], seg, "%s|%s" % (sym, (b.get("product") or "CNC").upper()), side, sl, tgt, name)
        else:
            if one and (sl or tgt):
                q = paper.fo_quotes([str(one.get("token"))], seg).get(str(one.get("token"))) or {}
                sl, tgt = porders.check_levels((one.get("side") or "").upper(), q.get("ltp"), sl, tgt)
            o, _ = paper.place_fo(u["email"], legs, b.get("strategy"), name, seg=seg)
            if one and (sl or tgt):
                warn = porders.attach_after_market(u["email"], seg, str(one.get("token")), (one.get("side") or "").upper(), sl, tgt, name)
        return {"order": o, "warning": warn, "account": paper.summary(u["email"], seg, name)}
    return _wrap(go)


@paper_bp.route("/api/paper/exits", methods=["POST"])
def p_exits():
    """Stop-loss / target for one open position. Empty both to remove them."""
    u, err = _need_member()
    if err:
        return err
    b = request.get_json(silent=True) or {}
    seg = _seg(b.get("seg"))

    def go():
        made = porders.set_exits(u["email"], seg, b.get("key"), b.get("sl"), b.get("target"), b.get("qty"), u.get("name", ""))
        return {"pending": made, "account": paper.summary(u["email"], seg, u.get("name", ""))}
    return _wrap(go)


@paper_bp.route("/api/paper/group-exit", methods=["POST"])
def p_group_exit():
    """Exit a whole strategy at a P&L: −₹sl_loss or +₹target_profit."""
    u, err = _need_member()
    if err:
        return err
    b = request.get_json(silent=True) or {}
    seg = _dseg(b.get("seg"))

    def go():
        made = porders.set_group_exit(u["email"], seg, b.get("group"), b.get("sl_loss"), b.get("target_profit"), u.get("name", ""))
        return {"pending": made, "account": paper.summary(u["email"], seg, u.get("name", ""))}
    return _wrap(go)


@paper_bp.route("/api/paper/pending/cancel", methods=["POST"])
def p_pending_cancel():
    u, err = _need_member()
    if err:
        return err
    b = request.get_json(silent=True) or {}
    seg = _seg(b.get("seg"))

    def go():
        porders.cancel(u["email"], seg, b.get("id"), u.get("name", ""))
        return {"account": paper.summary(u["email"], seg, u.get("name", ""))}
    return _wrap(go)


@paper_bp.route("/api/paper/close", methods=["POST"])
def p_close():
    u, err = _need_member()
    if err:
        return err
    b = request.get_json(silent=True) or {}
    seg = _seg(b.get("seg"))

    def go():
        if seg == "EQ":
            acc = paper.load(u["email"], "EQ")
            p = acc["positions"].get(b.get("key"))
            if not p:
                raise paper.PaperError("Position not found.")
            paper.place_equity(u["email"], p["symbol"], "SELL" if p["qty"] > 0 else "BUY", abs(p["qty"]), p["product"], u.get("name", ""))
        else:
            paper.close_fo(u["email"], keys=b.get("keys"), strategy=b.get("strategy"), name=u.get("name", ""), seg=seg)
        return {"account": paper.summary(u["email"], seg, u.get("name", ""))}
    return _wrap(go)


@paper_bp.route("/api/paper/convert", methods=["POST"])
def p_convert():
    u, err = _need_member()
    if err:
        return err
    b = request.get_json(silent=True) or {}

    def go():
        o, _ = paper.convert_equity(u["email"], b.get("symbol"), b.get("qty"), b.get("to", "CNC"), u.get("name", ""))
        return {"order": o, "account": paper.summary(u["email"], "EQ", u.get("name", ""))}
    return _wrap(go)


@paper_bp.route("/api/paper/strategies")
def p_strategies():
    return jsonify({"items": paper.strategy_list()})


@paper_bp.route("/api/paper/strategy", methods=["POST"])
def p_strategy():
    u, err = _need_member()
    if err:
        return err
    b = request.get_json(silent=True) or {}
    seg = _dseg(b.get("seg"))

    def go():
        legs = b.get("legs")
        if not legs:
            legs = paper.build(b.get("und", "NIFTY"), b.get("expiry"), b.get("template"), b.get("lots", 1),
                               b.get("gap", 2), b.get("width", 2), seg=seg)
        pv = paper.preview(legs, b.get("und"), seg=seg)
        pv["template"] = b.get("template")
        pv["name"] = paper.TEMPLATES.get(b.get("template"), "Custom basket")
        return pv
    return _wrap(go)


@paper_bp.route("/api/paper/refill", methods=["POST"])
def p_refill():
    u, err = _need_member()
    if err:
        return err
    seg = _seg((request.get_json(silent=True) or {}).get("seg"))
    return _wrap(lambda: {"request": paper.request_refill(u["email"], seg, u.get("name", ""))})


@paper_bp.route("/api/paper/admin/requests")
def p_admin_requests():
    u, err = _need_admin()
    if err:
        return err
    items = list(reversed(paper.requests_list()))
    access = paper.access_list() if paper.APPROVAL_REQUIRED else []
    pend = sum(1 for r in items if r["status"] == "pending") + sum(1 for r in access if r["status"] == "pending")
    return jsonify({"items": items, "access": access, "access_required": paper.APPROVAL_REQUIRED,
                    "pending": pend, "data": angel.status()})


@paper_bp.route("/api/paper/admin/users")
def p_admin_users():
    u, err = _need_admin()
    if err:
        return err
    return _wrap(paper.users_overview)


@paper_bp.route("/api/paper/admin/decide", methods=["POST"])
def p_admin_decide():
    u, err = _need_admin()
    if err:
        return err
    b = request.get_json(silent=True) or {}
    return _wrap(lambda: {"request": paper.decide(b.get("id"), bool(b.get("approve")), u["email"])})


# ── access by approval ────────────────────────────────────────────────────

@paper_bp.route("/api/paper/access")
def p_access():
    u, err = _need_user()
    if err:
        return err
    return jsonify(paper.access_info(u["email"], bool(u.get("is_admin"))))


@paper_bp.route("/api/paper/access/request", methods=["POST"])
def p_access_request():
    u, err = _need_user()
    if err:
        return err
    note = (request.get_json(silent=True) or {}).get("note", "")
    return _wrap(lambda: {"request": paper.request_access(u["email"], u.get("name", ""), note)})


@paper_bp.route("/api/paper/admin/access", methods=["POST"])
def p_admin_access():
    u, err = _need_admin()
    if err:
        return err
    b = request.get_json(silent=True) or {}
    return _wrap(lambda: {"user": paper.set_access(b.get("email"), b.get("action"), u["email"])})
