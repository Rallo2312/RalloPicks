"""Build data/ufc.json: the next UFC card with a stats-based winner model.

The model never looks at the odds. It scores each matchup from career stats
(ESPN), physical edges and recent form, turns that into a win
probability, and only then compares it with the betting market. Fights where
the model likes the underdog more than the odds do are flagged as value
underdogs.

Sources (public, no key unless noted):
- ESPN MMA APIs: the card, fighter bios and records, career striking and
  takedown rates, and each recent fight (result, length, both fighters'
  stats) for strikes absorbed, defense and form.
- The Odds API (ODDS_API_KEY, optional) or ESPN/DraftKings: moneylines.

data/ufc-history.json keeps every pick the model made and, once an event is
over, who won, so the site can show the model's real track record.
"""
import datetime as dt
import html
import json
import math
import os
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

OUT = Path("data/ufc.json")
HISTORY = Path("data/ufc-history.json")
ODDS_API = "https://api.the-odds-api.com/v4/sports/mma_mixed_martial_arts/odds/"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
    "Accept": "text/html,application/json;q=0.9,*/*;q=0.8",
}


# ---------------------------------------------------------------- fetching
def fetch(url, params=None, as_json=False, timeout=30):
    if params:
        url = f"{url}?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers=HEADERS)
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                body = response.read().decode("utf-8", "replace")
                return json.loads(body) if as_json else body
        except (urllib.error.URLError, TimeoutError) as error:
            if isinstance(error, urllib.error.HTTPError) and error.code in (401, 403, 404, 422):
                raise
            if attempt == 2:
                raise
            print(f"Retrying {url}: {error}")
            time.sleep(2 * (attempt + 1))


def text(fragment):
    """HTML fragment -> clean single-spaced text."""
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", fragment or ""))).strip()


def normalized(name):
    value = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z]", "", value)


def pct(value):
    match = re.search(r"([\d.]+)\s*%", value or "")
    return float(match.group(1)) / 100 if match else None


def num(value):
    match = re.search(r"-?[\d.]+", value or "")
    return float(match.group(0)) if match else None


def parse_date(value):
    value = (value or "").replace(".", "").strip()
    for fmt in ("%B %d, %Y", "%b %d, %Y"):
        try:
            return dt.datetime.strptime(value, fmt).date()
        except ValueError:
            pass
    return None


def inches(value):
    """5' 11" -> 71 ; 74" -> 74"""
    feet = re.search(r"(\d+)'\s*(\d+)?", value or "")
    if feet:
        return int(feet.group(1)) * 12 + int(feet.group(2) or 0)
    return num(value)


# ---------------------------------------------------------------- ESPN
SITE = "https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard"
CORE = "https://sports.core.api.espn.com/v2/sports/mma"
WEB = "https://site.web.api.espn.com/apis/common/v3/sports/mma/athletes/"
RECENT = 5                      # fights used for recent form and defense numbers
_cache = {}


def core(url):
    """GET an ESPN JSON url (core $refs come back as http)."""
    url = url.replace("http://", "https://")
    if url not in _cache:
        try:
            _cache[url] = fetch(url, as_json=True)
        except (urllib.error.URLError, TimeoutError, ValueError):
            _cache[url] = {}
    return _cache[url]


def stat_map(obj):
    out = {}
    for cat in ((obj.get("splits") or {}).get("categories") or []):
        for st in cat.get("stats", []):
            out[st.get("name")] = st.get("value")
    return out


def card_events(today):
    board = fetch(SITE, {"dates": f"{today - dt.timedelta(days=10):%Y%m%d}-{today + dt.timedelta(days=60):%Y%m%d}"}, as_json=True)
    events = []
    for ev in board.get("events", []):
        comps = ev.get("competitions", [])
        if not comps:
            continue
        done = all((c.get("status") or {}).get("type", {}).get("completed") for c in comps)
        venue = (ev.get("venues") or [{}])[0]
        addr = venue.get("address") or {}
        events.append({"id": ev["id"], "name": ev.get("name"), "date": ev.get("date"), "done": done, "comps": comps,
                       "location": ", ".join(x for x in (venue.get("fullName"), addr.get("city"), addr.get("country")) if x)})
    return events


def card_fights(event):
    """Fights in card order: main event first. Main card = the latest start time."""
    comps = event["comps"]
    latest = max(c.get("date") or "" for c in comps)
    rounds = lambda c: ((c.get("format") or {}).get("regulation") or {}).get("periods") or 3
    ordered = sorted(comps, key=lambda c: (c.get("date") or "", rounds(c), comps.index(c)), reverse=True)
    fights = []
    for c in ordered:
        sides = sorted(c.get("competitors", []), key=lambda x: x.get("order") or 9)
        if len(sides) < 2:
            continue
        fights.append({
            "id": c.get("id"), "weight_class": (c.get("type") or {}).get("abbreviation") or "",
            "five_rounds": rounds(c) >= 5, "main_card": (c.get("date") or "") == latest,
            "state": ((c.get("status") or {}).get("type") or {}).get("state"),
            "sides": [{"id": str(x.get("id")), "name": (x.get("athlete") or {}).get("displayName"),
                       "flag": ((x.get("athlete") or {}).get("flag") or {}).get("href"),
                       "record_summary": next((r.get("summary") for r in x.get("records") or [] if r.get("type") == "total"), None),
                       "winner": x.get("winner")} for x in sides],
        })
    return fights


def fight_minutes(status):
    period, clock = status.get("period") or 0, status.get("clock") or 0
    return (period - 1) * 5 + clock / 60 if period else None


def past_fight(entry, athlete_id):
    """One finished fight from the eventlog: result, method, minutes and both sides' stats."""
    comp = core(entry["competition"]["$ref"])
    if not comp:
        return None
    status = core(comp["status"]["$ref"]) if isinstance(comp.get("status"), dict) and comp["status"].get("$ref") else comp.get("status") or {}
    if not ((status.get("type") or {}).get("completed")):
        return None
    me = next((c for c in comp.get("competitors", []) if str(c.get("id")) == athlete_id), None)
    opp = next((c for c in comp.get("competitors", []) if str(c.get("id")) != athlete_id), None)
    if not me or not opp:
        return None
    def stats(c):
        ref = (c.get("statistics") or {}).get("$ref")
        return stat_map(core(ref)) if ref else {}
    opp_ath = core(opp["athlete"]["$ref"]) if (opp.get("athlete") or {}).get("$ref") else {}
    result_info = status.get("result") or {}
    method = result_info.get("displayName") or result_info.get("name") or result_info.get("shortDisplayName") or ""
    winner = "win" if me.get("winner") else "loss" if opp.get("winner") else "draw"
    return {
        "result": winner, "opponent": opp_ath.get("displayName") or "", "date": (comp.get("date") or "")[:10],
        "method": method, "round": status.get("period") or 0, "minutes": fight_minutes(status),
        "wc": (comp.get("type") or {}).get("text") or "",
        "cards": judge_cards(me, opp) if "ecision" in method else [],
        "me": stats(me), "opp": stats(opp),
    }


def judge_cards(me, opp):
    """Each judge's score for a decision, from this fighter's side: ["29-28", "28-29", "29-28"]."""
    def by_judge(c):
        ref = (c.get("linescores") or {}).get("$ref")
        items = (core(ref).get("items") or []) if ref else (c.get("linescores") or {}).get("items") or []
        out = {}
        for item in items:
            for j in item.get("linescores") or []:
                key = ((j.get("official") or {}).get("$ref") or "").split("/officials/")[-1].split("?")[0] or str(j.get("order"))
                out[key] = (j.get("order") or 0, j.get("value"))
        return out
    mine, theirs = by_judge(me), by_judge(opp)
    cards = []
    for key, (order, v) in sorted(mine.items(), key=lambda kv: kv[1][0]):
        o = theirs.get(key, (0, None))[1]
        if v is not None and o is not None:
            cards.append(f"{int(v)}-{int(o)}")
    return cards


def athlete(entry):
    aid = entry["id"]
    bio = (core(WEB + aid).get("athlete")) or {}
    career = stat_map(core(f"{CORE}/athletes/{aid}/statistics"))
    records = (core(f"{CORE}/athletes/{aid}/records").get("items") or [{}])[0]
    rec = {s.get("name"): s.get("value") for s in records.get("stats", [])}
    log = core(f"{CORE}/athletes/{aid}/eventlog")
    played = [i for i in ((log.get("events") or {}).get("items") or []) if i.get("played")]
    history = []
    for item in played:
        if len(history) >= RECENT:
            break
        fight = past_fight(item, aid)
        if fight:
            history.append(fight)
    history.sort(key=lambda f: f["date"], reverse=True)

    # Rates over recent fights that have stats (absorbed strikes and defense need the opponent's numbers).
    with_stats = [f for f in history if f["minutes"] and f["me"]]
    mins = sum(f["minutes"] for f in with_stats)
    def total(side, *names):
        return sum(next((f[side].get(n) for n in names if f[side].get(n) is not None), 0) or 0 for f in with_stats)
    sl, sa = total("me", "sigStrikesLanded"), total("me", "sigStrikesAttempted")
    osl, osa = total("opp", "sigStrikesLanded"), total("opp", "sigStrikesAttempted")
    tdl, tda = total("me", "takedownsLanded", "takeDownsLanded"), total("me", "takedownsAttempted", "takeDownsAttempted")
    otdl, otda = total("opp", "takedownsLanded", "takeDownsLanded"), total("opp", "takedownsAttempted", "takeDownsAttempted")
    kd = total("me", "knockDowns")
    p100 = lambda v: v / 100 if v is not None else None
    height = inches(bio.get("displayHeight"))
    dob = None
    if bio.get("displayDOB"):
        try:
            dob = dt.datetime.strptime(bio["displayDOB"], "%m/%d/%Y").date().isoformat()
        except ValueError:
            pass
    return {
        **entry,
        "nickname": bio.get("nickname") or "",
        "headshot": (bio.get("headshot") or {}).get("href"),
        "record": {"w": int(rec.get("wins") or 0), "l": int(rec.get("losses") or 0), "d": int(rec.get("draws") or 0)} if rec else None,
        "ko_losses": int(rec.get("tkoLosses") or 0), "sub_losses": int(rec.get("submissionLosses") or 0),
        "ko_wins": int(rec.get("tkos") or 0), "sub_wins": int(rec.get("submissions") or 0),
        "height": height, "reach": inches(bio.get("displayReach")), "stance": (bio.get("stance") or {}).get("text") or "",
        "dob": dob, "weight_class": (bio.get("weightClass") or {}).get("text"),
        # Career rates from ESPN; absorbed / defense from the recent fights above.
        "slpm": career.get("strikeLPM") if career.get("strikeLPM") is not None else (sl / mins if mins else None),
        "str_acc": p100(career.get("strikeAccuracy")) if career.get("strikeAccuracy") is not None else (sl / sa if sa else None),
        "sapm": osl / mins if mins else None,
        "str_def": 1 - osl / osa if osa else None,
        "td_avg": career.get("takedownAvg") if career.get("takedownAvg") is not None else (tdl / mins * 15 if mins else None),
        "td_acc": p100(career.get("takedownAccuracy")) if career.get("takedownAccuracy") is not None else (tdl / tda if tda else None),
        "td_def": 1 - otdl / otda if otda >= 2 else None,
        "sub_avg": career.get("submissionAvg"),
        "kd_per_fight": kd / len(with_stats) if with_stats else None,
        "recent_minutes": round(mins, 1),
        "history": [{k: f.get(k) for k in ("result", "opponent", "date", "method", "round", "wc", "cards")} for f in history],
    }


def espn_odds(event_id, comp_id):
    """DraftKings (or first provider) moneyline: current and opening, keyed by athlete id."""
    data = core(f"{CORE}/leagues/ufc/events/{event_id}/competitions/{comp_id}/odds")
    out = {}
    for item in data.get("items") or []:
        for side in ("homeAthleteOdds", "awayAthleteOdds"):
            o = item.get(side) or {}
            ref = (o.get("athlete") or {}).get("$ref") or ""
            aid = re.search(r"/athletes/(\d+)", ref)
            if not aid:
                continue
            opening = ((o.get("open") or {}).get("moneyLine") or {}).get("american")
            vm = (o.get("current") or {}).get("victoryMethod") or {}
            methods = {key: num((vm.get(src) or {}).get("american")) for key, src in (("KO", "koTkoDq"), ("SUB", "submission"), ("DEC", "points"))}
            out[aid.group(1)] = {"line": o.get("moneyLine"), "open": num(opening) if opening else None,
                                 "methods": {k: v for k, v in methods.items() if v is not None},
                                 "book": (item.get("provider") or {}).get("name")}
        if out:
            break
    return out


# ---------------------------------------------------------------- model
# Each factor returns (value for red minus blue, weight, explanation template).
# Weights are set by hand from what matters most in MMA matchups (striking
# differential and takedown threat first, then form, physicals and age), and
# the model's track record on the site keeps it honest.
def age_on(dob, day):
    if not dob:
        return None
    born = dt.date.fromisoformat(dob)
    return (day - born).days / 365.25


def form(history, n=5):
    """Recency-weighted results of the last n fights: win +1, loss -1."""
    score, weight_sum = 0.0, 0.0
    for i, fight in enumerate(history[:n]):
        w = 1 / (1 + 0.35 * i)
        score += w * (1 if fight["result"] == "win" else -1 if fight["result"] == "loss" else 0)
        weight_sum += w
    return score / weight_sum if weight_sum else 0.0


def ko_losses(history, n=4):
    return sum(1 for f in history[:n] if f["result"] == "loss" and "KO" in (f.get("method") or "").upper())


def streak(history):
    if not history:
        return 0
    first = history[0]["result"]
    if first not in ("win", "loss"):
        return 0
    count = 0
    for fight in history:
        if fight["result"] != first:
            break
        count += 1
    return count if first == "win" else -count


def factors(a, b, day, five_rounds):
    """Signed factors for fighter a over fighter b."""
    out = []

    def add(key, value, weight, why_a, why_b):
        if value is None:
            return
        out.append({"key": key, "value": round(value, 3), "weight": weight, "score": value * weight,
                    "why_red": why_a, "why_blue": why_b})

    def ok(*values):
        return all(v is not None for v in values)

    if ok(a["slpm"], a["sapm"], b["slpm"], b["sapm"]):
        da, db = a["slpm"] - a["sapm"], b["slpm"] - b["sapm"]
        add("striking", da - db, 0.42,
            f"Strike differential {da:+.1f} a minute vs opponent's {db:+.1f}",
            f"Strike differential {db:+.1f} a minute vs opponent's {da:+.1f}")
    if ok(a["str_acc"], b["str_def"], b["str_acc"], a["str_def"]):
        # How often each lands against this specific defense.
        land_a = a["str_acc"] * (1 - b["str_def"])
        land_b = b["str_acc"] * (1 - a["str_def"])
        add("accuracy", (land_a - land_b) * 10, 0.35,
            f"Lands {a['str_acc']:.0%} of strikes into a {b['str_def']:.0%} defense",
            f"Lands {b['str_acc']:.0%} of strikes into a {a['str_def']:.0%} defense")
    if ok(a["td_avg"], a["td_acc"], b["td_def"], b["td_avg"], b["td_acc"], a["td_def"]):
        threat_a = a["td_avg"] * a["td_acc"] * (1 - b["td_def"])
        threat_b = b["td_avg"] * b["td_acc"] * (1 - a["td_def"])
        add("wrestling", threat_a - threat_b, 1.1,
            f"{a['td_avg']:.1f} takedowns per 15 min at {a['td_acc']:.0%} vs a {b['td_def']:.0%} takedown defense",
            f"{b['td_avg']:.1f} takedowns per 15 min at {b['td_acc']:.0%} vs a {a['td_def']:.0%} takedown defense")
    if ok(a["sub_avg"], b["sub_avg"]):
        add("submissions", (a["sub_avg"] - b["sub_avg"]) / 2, 0.35,
            f"Submission threat: {a['sub_avg']:.1f} attempts per 15 min",
            f"Submission threat: {b['sub_avg']:.1f} attempts per 15 min")
    if ok(a["reach"], b["reach"]) and abs(a["reach"] - b["reach"]) >= 1:
        diff = a["reach"] - b["reach"]
        add("reach", diff / 3, 0.12, f"{abs(diff):.0f}-inch reach advantage", f"{abs(diff):.0f}-inch reach advantage")
    age_a, age_b = age_on(a["dob"], day), age_on(b["dob"], day)
    if ok(age_a, age_b):
        # Age matters most past 32.
        decline = lambda age: max(0.0, age - 32)
        diff = decline(age_b) - decline(age_a) + (age_b - age_a) * 0.05
        if abs(age_a - age_b) >= 2 or max(age_a, age_b) > 33:
            add("age", diff / 4, 0.35,
                f"Age edge: {age_a:.0f} vs {age_b:.0f}", f"Age edge: {age_b:.0f} vs {age_a:.0f}")
    fa, fb = form(a["history"]), form(b["history"])
    wa = sum(1 for f in a["history"][:5] if f["result"] == "win")
    wb = sum(1 for f in b["history"][:5] if f["result"] == "win")
    na, nb = min(5, len(a["history"])), min(5, len(b["history"]))
    add("form", fa - fb, 0.45, f"Better recent form: won {wa} of last {na} (opponent {wb} of {nb})",
        f"Better recent form: won {wb} of last {nb} (opponent {wa} of {na})")
    def fights(f):
        r = f.get("record") or {}
        return (r.get("w") or 0) + (r.get("l") or 0) + (r.get("d") or 0)
    ta, tb = fights(a), fights(b)
    if ta and tb:
        ra, rb = a.get("ko_losses", 0) / ta, b.get("ko_losses", 0) / tb
        if abs(ra - rb) >= 0.05:
            add("durability", (rb - ra) * 3, 0.35,
                f"Durability: opponent has {b.get('ko_losses', 0)} KO/TKO losses in {tb} fights (vs {a.get('ko_losses', 0)} in {ta})",
                f"Durability: opponent has {a.get('ko_losses', 0)} KO/TKO losses in {ta} fights (vs {b.get('ko_losses', 0)} in {tb})")
        add("experience", (math.log1p(ta) - math.log1p(tb)) / 2, 0.25,
            f"More experience: {ta} pro fights vs {tb}", f"More experience: {tb} pro fights vs {ta}")
    if five_rounds and ok(a["slpm"], b["slpm"]):
        # Five rounds reward volume and cardio.
        add("cardio", (a["slpm"] - b["slpm"]) / 3, 0.2,
            "Higher output for a five-round fight", "Higher output for a five-round fight")
    return out


# UFC-wide averages. A fighter's rates are blended toward these until there is
# enough cage time to trust them (SHRINK_MIN minutes counts as half the weight),
# so one 40-second knockout can't read as "32 strikes a minute, 100% defense".
LEAGUE = {"slpm": 3.5, "sapm": 3.5, "str_acc": 0.46, "str_def": 0.55,
          "td_avg": 1.4, "td_acc": 0.38, "td_def": 0.64, "sub_avg": 0.5}
SHRINK_MIN = 20
THIN_MINUTES = 10        # under this much recent UFC fight time, no value call
FACTOR_CAP = 0.6          # no single factor can swing the score by more than this
PROB_RANGE = (0.2, 0.8)   # MMA is volatile: never claim more than 80%


def shrunk(f):
    mins = f.get("recent_minutes") or 0
    w = mins / (mins + SHRINK_MIN)
    out = dict(f)
    for key, avg in LEAGUE.items():
        out[key] = avg if f.get(key) is None else w * f[key] + (1 - w) * avg
    return out


def model(a, b, day, five_rounds):
    fs = factors(shrunk(a), shrunk(b), day, five_rounds)
    for f in fs:
        f["score"] = max(-FACTOR_CAP, min(FACTOR_CAP, f["score"]))
    z = 0.8 * sum(f["score"] for f in fs)
    # Thin records (debuts) make even shrunk stats noisy: pull toward 50/50.
    sample = min(len(a["history"]), len(b["history"]))
    z *= min(1.0, 0.5 + 0.1 * sample)
    p = 1 / (1 + math.exp(-z))
    return min(PROB_RANGE[1], max(PROB_RANGE[0], p)), fs


# ---------------------------------------------------------------- method of victory
# UFC base rates for how fights end, by weight class (KO/TKO, submission, decision).
METHOD_BASE = {
    "heavyweight": (0.47, 0.17, 0.36), "light heavyweight": (0.42, 0.17, 0.41), "middleweight": (0.35, 0.19, 0.46),
    "welterweight": (0.30, 0.19, 0.51), "lightweight": (0.27, 0.21, 0.52), "featherweight": (0.25, 0.18, 0.57),
    "bantamweight": (0.22, 0.17, 0.61), "flyweight": (0.18, 0.19, 0.63),
    "women's bantamweight": (0.20, 0.20, 0.60), "women's flyweight": (0.12, 0.17, 0.71), "women's strawweight": (0.10, 0.18, 0.72),
}
METHODS = ("KO", "SUB", "DEC")
METHOD_PRIOR = 4          # fights of weight-class average blended into each fighter's own history


def method_key(text_value):
    t = (text_value or "").lower()
    return "KO" if "ko" in t else "SUB" if "sub" in t else "DEC" if any(w in t for w in ("dec", "unanim", "split", "major", "point")) else None


def method_base(weight_class):
    wc = (weight_class or "").lower()
    key = max((k for k in METHOD_BASE if k in wc), key=len, default=None)
    return METHOD_BASE.get(key, (0.28, 0.19, 0.53))


def method_split(winner, loser, base):
    """P(KO, SUB, DEC | winner wins): how the winner wins + how the loser loses, each blended with the base rate."""
    rw, rl = winner.get("record") or {}, loser.get("record") or {}
    wins, losses = rw.get("w") or 0, rl.get("l") or 0
    w_counts = (winner.get("ko_wins") or 0, winner.get("sub_wins") or 0)
    l_counts = (loser.get("ko_losses") or 0, loser.get("sub_losses") or 0)
    w_counts += (max(0, wins - sum(w_counts)),)
    l_counts += (max(0, losses - sum(l_counts)),)
    win_rate = [(c + base[i] * METHOD_PRIOR) / (wins + METHOD_PRIOR) for i, c in enumerate(w_counts)]
    loss_rate = [(c + base[i] * METHOD_PRIOR) / (losses + METHOD_PRIOR) for i, c in enumerate(l_counts)]
    mix = [(a + b) / 2 for a, b in zip(win_rate, loss_rate)]
    total = sum(mix)
    return [m / total for m in mix]


def method_block(red, blue, p_red, weight_class, lines, thin):
    base = method_base(weight_class)
    outcomes = []
    for side, f, opp, p_win in (("red", red, blue, p_red), ("blue", blue, red, 1 - p_red)):
        split = method_split(f, opp, base)
        prices = (lines.get(f["id"]) or {}).get("methods") or {}
        for m, share in zip(METHODS, split):
            outcomes.append({"side": side, "method": m, "prob": round(p_win * share, 3), "odds": prices.get(m)})
    # Market: implied chance of each of the six outcomes, vig removed.
    imps = [implied(o["odds"]) for o in outcomes]
    if all(i is not None for i in imps):
        total = sum(imps)
        for o, i in zip(outcomes, imps):
            o["market"] = round(i / total, 3)
    pick = max(outcomes, key=lambda o: o["prob"])
    value = None
    if not thin:
        priced = [o for o in outcomes if o.get("market") is not None]
        best = max(priced, key=lambda o: o["prob"] - o["market"], default=None)
        if best and best["prob"] - best["market"] >= 0.04:
            value = {k: best[k] for k in ("side", "method", "prob", "market", "odds")}
            value["name"] = (red if best["side"] == "red" else blue)["name"]
    distance = sum(o["prob"] for o in outcomes if o["method"] == "DEC")
    return {
        "methods": outcomes,
        "method_pick": {"side": pick["side"], "method": pick["method"], "prob": pick["prob"], "name": (red if pick["side"] == "red" else blue)["name"]},
        "method_value": value,
        "distance": round(distance, 3),
    }


RESEARCH_WEIGHT = 0.3   # pure stats went 7/14, favorites 9/14: research nudges the market, it doesn't replace it


def blend(market, research, weight=RESEARCH_WEIGHT):
    """Win probability from the de-vigged market moved toward the research model in log-odds."""
    if market is None:
        return research
    lo = lambda p: math.log(min(max(p, 0.02), 0.98) / (1 - min(max(p, 0.02), 0.98)))
    z = lo(market) + weight * (lo(research) - lo(market))
    return 1 / (1 + math.exp(-z))


def implied(american):
    if american is None:
        return None
    american = float(american)
    return 100 / (american + 100) if american > 0 else -american / (-american + 100)


# ---------------------------------------------------------------- odds
def odds_from_api():
    key = os.environ.get("ODDS_API_KEY")
    if not key:
        return {}, "no key"
    try:
        rows = fetch(ODDS_API, {"apiKey": key, "regions": "us", "markets": "h2h", "oddsFormat": "american"}, as_json=True)
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        return {}, f"error {type(error).__name__}"
    prices = {}
    for event in rows or []:
        for book in event.get("bookmakers", []):
            for market in book.get("markets", []):
                if market.get("key") != "h2h":
                    continue
                for outcome in market.get("outcomes", []):
                    name = normalized(outcome.get("name"))
                    prices.setdefault(name, {})[book.get("title")] = outcome.get("price")
    return prices, f"{len(prices)} fighters priced"


def best_line(prices, name):
    """Consensus (median) moneyline across books for a fighter."""
    book_prices = prices.get(normalized(name)) or {}
    values = sorted(float(v) for v in book_prices.values() if v is not None)
    if not values:
        return None, 0
    return values[len(values) // 2], len(values)


# ---------------------------------------------------------------- main
def main():
    from concurrent.futures import ThreadPoolExecutor

    now = dt.datetime.now(dt.timezone.utc)
    today = now.date()
    history = json.loads(HISTORY.read_text()) if HISTORY.exists() else {"events": []}

    events = card_events(today)
    print(f"Events: {[(e['name'], e['date'][:10], 'done' if e['done'] else 'upcoming') for e in events]}")
    # Settle results for any finished event we made picks for.
    for e in events:
        if e["done"]:
            settle(history, e)
    upcoming = [e for e in events if not e["done"]]
    if not upcoming:
        # Off week (or holiday break): grade what finished, keep the record, show no card.
        record = summarize(history)
        HISTORY.write_text(json.dumps(history, indent=1), encoding="utf-8")
        OUT.write_text(json.dumps({
            "updated_at": now.isoformat(), "event": None, "next_events": [], "odds_source": None, "fights": [],
            "record": record, "results": {},
            "recent_results": [e for e in reversed(history["events"]) if any(f.get("winner") for f in e["fights"])][:3],
        }, indent=1), encoding="utf-8")
        print(f"No upcoming UFC card in the next 60 days; record {record}")
        return
    event = upcoming[0]
    fights = card_fights(event)
    print(f"{event['name']} ({event['date'][:10]}): {len(fights)} fights")

    prices, odds_status = odds_from_api()
    print(f"Odds API: {odds_status}")

    entries = {side["id"]: side for f in fights for side in f["sides"]}
    with ThreadPoolExecutor(max_workers=8) as pool:
        fighters = dict(zip(entries, pool.map(athlete, entries.values())))
        espn_lines = dict(zip([f["id"] for f in fights], pool.map(lambda f: espn_odds(event["id"], f["id"]), fights)))
    sample = next(iter(fighters.values()))
    print(f"Fetched {len(fighters)} fighters ({len(_cache)} requests). Sample: {sample['name']} slpm={sample['slpm']} sapm={sample['sapm']} "
          f"str_def={sample['str_def']} td_def={sample['td_def']} history={sample['history'][:2]}")

    out_fights, sources = [], set()
    event_day = dt.date.fromisoformat(event["date"][:10])
    # When each fight first showed up on this card (for late-change flags).
    seen = history.setdefault("seen", {}).setdefault(event["id"], {"first": now.isoformat(), "fights": {}})
    for fight in fights:
        seen["fights"].setdefault(fight["id"], now.isoformat())
    for fight in fights:
        for side in fight["sides"]:
            fighters[side["id"]]["notes"] = fighter_notes(fighters[side["id"]], fight["weight_class"], event_day)
    for order, fight in enumerate(fights, 1):
        red, blue = fighters[fight["sides"][0]["id"]], fighters[fight["sides"][1]["id"]]
        p_red, fs = model(red, blue, event_day, fight["five_rounds"])
        lines = espn_lines.get(fight["id"]) or {}
        line_red, books_red = best_line(prices, red["name"])
        line_blue, books_blue = best_line(prices, blue["name"])
        if line_red is not None and line_blue is not None:
            sources.add("The Odds API")
        else:
            line_red, line_blue = (lines.get(red["id"]) or {}).get("line"), (lines.get(blue["id"]) or {}).get("line")
            books_red = books_blue = 1 if line_red is not None else 0
            if line_red is not None:
                sources.add((lines.get(red["id"]) or {}).get("book") or "ESPN")
        ir, ib = implied(line_red), implied(line_blue)
        market_red = ir / (ir + ib) if ir and ib else None      # vig removed
        research_red = p_red
        p_red = blend(market_red, research_red)       # final win %: market + research, not research alone
        pick = "red" if p_red >= 0.5 else "blue"
        p_pick = p_red if pick == "red" else 1 - p_red
        research_pick = research_red if pick == "red" else 1 - research_red
        market_pick = None if market_red is None else (market_red if pick == "red" else 1 - market_red)
        underdog = None if market_red is None else ("red" if market_red < 0.5 else "blue")
        edge = None if market_pick is None else research_pick - market_pick
        sign = 1 if pick == "red" else -1
        ranked = sorted(fs, key=lambda f: -sign * f["score"])
        reasons = [f["why_red" if pick == "red" else "why_blue"] for f in ranked if sign * f["score"] > 0.04][:3]
        risk = next((f["why_blue" if pick == "red" else "why_red"] for f in reversed(ranked) if sign * f["score"] < -0.04), None)
        tag = None
        thin = min(red.get("recent_minutes") or 0, blue.get("recent_minutes") or 0) < THIN_MINUTES
        if thin:
            tag = "limited_data"     # the model can't judge a fighter it has barely seen: no value call
        elif market_pick is not None:
            if pick == underdog:
                tag = "value_underdog"      # research was strong enough to flip the market favorite
            elif edge >= 0.05:
                tag = "value_favorite"
            elif edge <= -0.10:
                tag = "fade_risk"           # research likes the underdog more than the price says
        opens = {k: (lines.get(fighters[s["id"]]["id"]) or {}).get("open") for k, s in zip(("red", "blue"), fight["sides"])}
        out_fights.append({
            "order": order, "comp": fight["id"], "segment": "Main card" if fight["main_card"] else "Prelims",
            "weight_class": fight["weight_class"],  "five_rounds": fight["five_rounds"],
            "red": public_fighter(red, line_red, books_red, p_red, market_red, opens["red"], research_red),
            "blue": public_fighter(blue, line_blue, books_blue, 1 - p_red, None if market_red is None else 1 - market_red, opens["blue"], 1 - research_red),
            "pick": pick, "confidence": round(p_pick, 3), "research": round(research_pick, 3),
            "market": None if market_pick is None else round(market_pick, 3), "edge": None if edge is None else round(edge, 3),
            "underdog": underdog, "tag": tag, "reasons": reasons, "risk": risk, "notes": fight_notes(fight, seen, event_day),
            "factors": [{k: f[k] for k in ("key", "value", "weight", "score")} for f in fs],
            **method_block(red, blue, p_red, fight["weight_class"], lines, thin),
        })

    # Store this card's picks; they freeze once the first fight starts.
    ev = next((e for e in history["events"] if e["id"] == event["id"]), None)
    if ev is None:
        ev = {"id": event["id"], "name": event["name"], "date": event["date"][:10], "fights": []}
        history["events"].append(ev)
    started = any(f["state"] != "pre" for f in fights)
    if not started or not ev["fights"]:
        ev["fights"] = [{"comp": fight["id"], "red": f["red"]["name"], "blue": f["blue"]["name"],
                         "pick": f[f["pick"]]["name"], "confidence": f["confidence"], "edge": f["edge"], "tag": f["tag"],
                         "research_pick": f["red"]["name"] if (f["red"]["research_prob"] or 0) >= 0.5 else f["blue"]["name"], "v": 2,
                         "market_pick": None if f["red"]["market_prob"] is None else (f["red"]["name"] if f["red"]["market_prob"] >= 0.5 else f["blue"]["name"]),
                         "method_pick": f["method_pick"], "method_value": f.get("method_value"),
                         "winner": None, "method": None} for fight, f in zip(fights, out_fights)]
    settle(history, event)       # settles fights already finished on a card in progress
    history["events"] = sorted(history["events"], key=lambda e: e["date"])[-40:]
    keep = {e["id"] for e in history["events"]} | {e["id"] for e in upcoming}
    history["seen"] = {k: v for k, v in history.get("seen", {}).items() if k in keep}
    record = summarize(history)
    OUT.write_text(json.dumps({
        "updated_at": now.isoformat(),
        "event": {"id": event["id"], "name": event["name"], "date": event["date"], "location": event["location"]},
        "next_events": [{"name": e["name"], "date": e["date"][:10], "location": e["location"]} for e in upcoming[1:4]],
        "odds_source": " + ".join(sorted(sources)) or None, "fights": out_fights, "record": record,
        "results": {f["comp"]: f["winner"] for f in ev["fights"] if f.get("winner")},
        "recent_results": [e for e in reversed(history["events"]) if e["id"] != event["id"] and any(f.get("winner") for f in e["fights"])][:3],
    }, indent=1), encoding="utf-8")
    HISTORY.write_text(json.dumps(history, indent=1), encoding="utf-8")
    print(f"Wrote {OUT}: {len(out_fights)} fights, {sum(1 for f in out_fights if f['tag'] == 'value_underdog')} value underdogs, "
          f"odds: {' + '.join(sorted(sources)) or 'none'}, record {record}")


def settle(history, event):
    """Fill in winners for a card from ESPN's scoreboard competitors."""
    ev = next((e for e in history["events"] if e["id"] == event["id"]), None)
    if not ev:
        return
    winners = {}
    for c in event["comps"]:
        if not ((c.get("status") or {}).get("type") or {}).get("completed"):
            continue
        names = [(x.get("athlete") or {}).get("displayName") for x in c.get("competitors", [])]
        win = next(((x.get("athlete") or {}).get("displayName") for x in c.get("competitors", []) if x.get("winner")), None)
        winners[c.get("id")] = win or "draw"
        for n in names:
            winners[normalized(n)] = win or "draw"
    for f in ev["fights"]:
        f["winner"] = winners.get(f.get("comp")) or winners.get(normalized(f["red"])) or f.get("winner")
        if f.get("winner") and not f.get("method") and f.get("comp"):
            status = core(f"{CORE}/leagues/ufc/events/{event['id']}/competitions/{f['comp']}/status")
            result = status.get("result") or {}
            f["method"] = method_key(result.get("displayName") or result.get("name") or "")


# ---------------------------------------------------------------- late changes and notes
DIVISIONS = ["Strawweight", "Flyweight", "Bantamweight", "Featherweight", "Lightweight", "Welterweight",
             "Middleweight", "Light Heavyweight", "Heavyweight"]


def division_index(wc):
    wc = (wc or "").replace("Women's ", "").replace("Womens ", "").strip()
    return DIVISIONS.index(wc) if wc in DIVISIONS else None


def fighter_notes(f, fight_wc, event_day):
    """Short flags for things the stats don't show: layoff, turnaround, division move, close decisions."""
    notes, hist = [], f.get("history") or []
    last = next((h for h in hist if h.get("date")), None)
    if last:
        days = (event_day - dt.date.fromisoformat(last["date"])).days
        if days >= 365:
            notes.append({"kind": "layoff", "text": f"{round(days / 30.4)}-month layoff"})
        elif 0 < days <= 49:
            notes.append({"kind": "turnaround", "text": f"Quick turnaround: fought {round(days / 7)} weeks ago"})
        now_i, then_i = division_index(fight_wc), division_index(last.get("wc"))
        if now_i is not None and then_i is not None and now_i != then_i:
            notes.append({"kind": "division", "text": ("Moving up" if now_i > then_i else "Moving down") + f" from {last['wc']}"})
    splits = [h for h in hist if "split" in (h.get("method") or "").lower()]
    if splits:
        won = sum(1 for h in splits if h["result"] == "win")
        notes.append({"kind": "close", "text": f"Split decisions in last 5: won {won}, lost {len(splits) - won}"})
    return notes


def fight_notes(fight, seen, event_day):
    """Catchweight bouts and fights added to the card late (after we first saw the card)."""
    notes = []
    if "catch" in (fight.get("weight_class") or "").lower():
        notes.append({"kind": "catchweight", "text": "Catchweight bout (often a missed weight or short-notice change)"})
    first_card, first_fight = seen.get("first"), (seen.get("fights") or {}).get(fight["id"])
    if first_card and first_fight and first_fight[:10] > first_card[:10]:
        days_out = (event_day - dt.date.fromisoformat(first_fight[:10])).days
        if days_out <= 21:
            notes.append({"kind": "late", "text": f"Late change: added {days_out} days before the card"})
    return notes


def public_fighter(f, line, books, model_prob, market_prob, opening=None, research_prob=None):
    return {
        "id": f["id"], "name": f["name"], "nickname": f.get("nickname"), "record": f.get("record"),
        "height": f.get("height"), "reach": f.get("reach"), "stance": f.get("stance"), "dob": f.get("dob"),
        "flag": f.get("flag"), "headshot": f.get("headshot"),
        "slpm": rnd(f.get("slpm"), 2), "str_acc": rnd(f.get("str_acc"), 3), "sapm": rnd(f.get("sapm"), 2), "str_def": rnd(f.get("str_def"), 3),
        "td_avg": rnd(f.get("td_avg"), 2), "td_acc": rnd(f.get("td_acc"), 3), "td_def": rnd(f.get("td_def"), 3), "sub_avg": rnd(f.get("sub_avg"), 2),
        "ko_wins": f.get("ko_wins"), "sub_wins": f.get("sub_wins"), "ko_losses": f.get("ko_losses"), "sub_losses": f.get("sub_losses"),
        "streak": streak(f.get("history", [])), "last5": f.get("history", [])[:5], "notes": f.get("notes") or [],
        "sample_minutes": f.get("recent_minutes"),
        "odds": line, "odds_open": opening, "books": books, "model_prob": round(model_prob, 3),
        "research_prob": None if research_prob is None else round(research_prob, 3),
        "market_prob": None if market_prob is None else round(market_prob, 3),
    }


def rnd(v, d):
    return None if v is None else round(v, d)


def summarize(history):
    settled = [f for e in history["events"] for f in e["fights"] if f.get("winner") and f["winner"] not in ("draw", "nc")]
    def rec(items):
        wins = sum(1 for f in items if f["pick"] == f["winner"])
        return {"wins": wins, "losses": len(items) - wins}
    priced = [f for f in settled if f.get("market_pick")]
    v2 = [f for f in settled if f.get("v") == 2]
    return {
        "all": rec(settled),
        "blended": rec(v2),
        "research_only": rec([{**f, "pick": f["research_pick"]} for f in v2 if f.get("research_pick")]),
        "value_underdogs": rec([f for f in settled if f.get("tag") == "value_underdog"]),
        "market_favorites": rec([{**f, "pick": f["market_pick"]} for f in priced]),
        "strong": rec([f for f in settled if (f.get("confidence") or 0) >= 0.65]),
        "methods": method_rec([f for f in settled if f.get("method_pick") and f.get("method")]),
        "method_values": method_rec([{**f, "method_pick": f["method_value"]} for f in settled if f.get("method_value") and f.get("method")]),
    }


def method_rec(items):
    wins = sum(1 for f in items if f["method_pick"]["name"] == f["winner"] and f["method_pick"]["method"] == f["method"])
    return {"wins": wins, "losses": len(items) - wins}


if __name__ == "__main__":
    main()
