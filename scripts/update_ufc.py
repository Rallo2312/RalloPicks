"""Build data/ufc.json: the next UFC card with a stats-based winner model.

The model never looks at the odds. It scores each matchup from career stats
(UFCStats.com), physical edges and recent form, turns that into a win
probability, and only then compares it with the betting market. Fights where
the model likes the underdog more than the odds do are flagged as value
underdogs.

Sources (public, no key unless noted):
- UFCStats.com: upcoming card, fighter career stats, fight history, results.
- The Odds API (ODDS_API_KEY, optional) or ESPN's scoreboard: moneylines.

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
UFCSTATS = "http://ufcstats.com"
ESPN_SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard"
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


# ---------------------------------------------------------------- UFCStats parsing
def parse_upcoming(page):
    """[(event_url, name, date, location)] from the upcoming events page."""
    events = []
    for row in re.findall(r"<tr[^>]*b-statistics__table-row[^>]*>(.*?)</tr>", page, re.S):
        link = re.search(r'href="(http[^"]+/event-details/[^"]+)"[^>]*>(.*?)</a>', row, re.S)
        date = re.search(r'b-statistics__date[^>]*>(.*?)</span>', row, re.S)
        if not link or not date:
            continue
        cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)
        events.append((link.group(1).strip(), text(link.group(2)), parse_date(text(date.group(1))),
                       text(cells[-1]) if len(cells) > 1 else ""))
    return events


def parse_event(page):
    """Fights on an event page, in card order (main event first)."""
    fights = []
    for row in re.findall(r"<tr[^>]*b-fight-details__table-row[^>]*js-fight-details-click[^>]*>(.*?)</tr>", page, re.S):
        fighters = re.findall(r'href="(http[^"]+/fighter-details/([^"]+))"[^>]*>(.*?)</a>', row, re.S)
        if len(fighters) < 2:
            continue
        cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)
        weight = ""
        for cell in cells:
            t = text(cell)
            if re.search(r"weight|catch", t, re.I):
                weight = t
                break
        results = re.findall(r'b-flag__text">\s*([a-z]+)\s*<', row)
        fights.append({
            "red": {"id": fighters[0][1].strip(), "url": fighters[0][0].strip(), "name": text(fighters[0][2])},
            "blue": {"id": fighters[1][1].strip(), "url": fighters[1][0].strip(), "name": text(fighters[1][2])},
            "weight_class": weight,
            "title": "belt.png" in row,
            "result": results[0] if results else None,   # "win" on the first fighter when completed
            "method": next((text(c) for c in cells[7:8]), "") if len(cells) > 7 else "",
        })
    return fights


def parse_fighter(page):
    info = {}
    for label, value in re.findall(r'b-list__box-item-title[^>]*>\s*([^<]+?)\s*</i>(.*?)</li>', page, re.S):
        info[label.strip().rstrip(":").lower()] = text(value)
    record = re.search(r"b-content__title-record[^>]*>\s*Record:\s*([\d]+)-([\d]+)-([\d]+)", page)
    nickname = re.search(r'b-content__Nickname[^>]*>(.*?)</p>', page, re.S)
    dob = parse_date(info.get("dob"))
    history = []
    for row in re.findall(r"<tr[^>]*b-fight-details__table-row__hover[^>]*>(.*?)</tr>", page, re.S):
        result = re.search(r'b-flag__text">\s*([a-z]+)\s*<', row)
        cells = re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)
        if not result or len(cells) < 9 or result.group(1) == "next":
            continue
        names = [text(n) for n in re.findall(r"<a[^>]*>(.*?)</a>", cells[1], re.S)]
        date = re.search(r"([A-Z][a-z]{2}\.? \d{1,2}, \d{4})", text(cells[6]))
        method_lines = [text(p) for p in re.findall(r"<p[^>]*>(.*?)</p>", cells[7], re.S)]
        history.append({
            "result": result.group(1),                       # win / loss / draw / nc
            "opponent": names[1] if len(names) > 1 else "",
            "event": text(re.findall(r"<a[^>]*>(.*?)</a>", cells[6], re.S)[0]) if re.search(r"<a", cells[6]) else "",
            "date": parse_date(date.group(1)).isoformat() if date and parse_date(date.group(1)) else None,
            "method": method_lines[0] if method_lines else "",
            "method_detail": method_lines[1] if len(method_lines) > 1 else "",
            "round": int(num(text(cells[8])) or 0),
        })
    return {
        "nickname": text(nickname.group(1)) if nickname else "",
        "record": {"w": int(record.group(1)), "l": int(record.group(2)), "d": int(record.group(3))} if record else None,
        "height": inches(info.get("height")),
        "reach": inches(info.get("reach")),
        "stance": info.get("stance") or "",
        "dob": dob.isoformat() if dob else None,
        "slpm": num(info.get("slpm")), "str_acc": pct(info.get("str. acc.")),
        "sapm": num(info.get("sapm")), "str_def": pct(info.get("str. def")),
        "td_avg": num(info.get("td avg.")), "td_acc": pct(info.get("td acc.")),
        "td_def": pct(info.get("td def.")), "sub_avg": num(info.get("sub. avg.")),
        "history": history,
    }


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
    return sum(1 for f in history[:n] if f["result"] == "loss" and "KO" in f["method"].upper())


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
            f"Out-lands opponents by {da:+.1f} strikes a minute (opponent {db:+.1f})",
            f"Out-lands opponents by {db:+.1f} strikes a minute (opponent {da:+.1f})")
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
    add("form", fa - fb, 0.45, f"Won {wa} of last {na}", f"Won {wb} of last {nb}")
    ka, kb = ko_losses(a["history"]), ko_losses(b["history"])
    if ka or kb:
        add("durability", (kb - ka) / 2, 0.35,
            f"Opponent lost {kb} of last 4 by KO/TKO" if kb else "No recent KO losses",
            f"Opponent lost {ka} of last 4 by KO/TKO" if ka else "No recent KO losses")
    ea, eb = len(a["history"]), len(b["history"])
    add("experience", (math.log1p(ea) - math.log1p(eb)) / 2, 0.25,
        f"More experience: {ea} UFC-tracked fights vs {eb}", f"More experience: {eb} UFC-tracked fights vs {ea}")
    if five_rounds and ok(a["slpm"], b["slpm"]):
        # Five rounds reward volume and cardio.
        add("cardio", (a["slpm"] - b["slpm"]) / 3, 0.2,
            "Higher output for a five-round fight", "Higher output for a five-round fight")
    return out


def model(a, b, day, five_rounds):
    fs = factors(a, b, day, five_rounds)
    z = sum(f["score"] for f in fs)
    # Thin records (debuts) make stats noisy: pull toward 50/50.
    sample = min(len(a["history"]), len(b["history"]))
    z *= min(1.0, 0.45 + 0.11 * sample)
    p = 1 / (1 + math.exp(-z))
    return min(0.85, max(0.15, p)), fs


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


def odds_from_espn():
    prices, extras = {}, {}
    try:
        board = fetch(ESPN_SCOREBOARD, as_json=True)
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        return prices, extras, f"error {type(error).__name__}"
    for event in board.get("events", []):
        for comp in event.get("competitions", []):
            competitors = comp.get("competitors", [])
            for c in competitors:
                ath = c.get("athlete") or {}
                key = normalized(ath.get("displayName") or ath.get("fullName"))
                if key:
                    extras[key] = {"espn_id": ath.get("id") or c.get("id"),
                                   "flag": (ath.get("flag") or {}).get("href"),
                                   "headshot": (ath.get("headshot") or {}).get("href")}
            for odds in comp.get("odds") or []:
                for side, label in (("homeTeamOdds", 0), ("awayTeamOdds", 1)):
                    line = (odds.get(side) or {}).get("moneyLine")
                    if line is not None and label < len(competitors):
                        ath = competitors[label].get("athlete") or {}
                        prices.setdefault(normalized(ath.get("displayName")), {})[odds.get("provider", {}).get("name", "ESPN")] = line
    return prices, extras, f"{len(prices)} fighters priced, {len(extras)} fighters found"


def best_line(prices, name):
    """Consensus (median) moneyline across books for a fighter."""
    book_prices = prices.get(normalized(name)) or {}
    values = sorted(float(v) for v in book_prices.values() if v is not None)
    if not values:
        return None, 0
    return values[len(values) // 2], len(values)


# ---------------------------------------------------------------- main
def main():
    now = dt.datetime.now(dt.timezone.utc)
    today = now.date()
    previous = json.loads(OUT.read_text()) if OUT.exists() else {}
    history = json.loads(HISTORY.read_text()) if HISTORY.exists() else {"events": []}

    upcoming_page = fetch(f"{UFCSTATS}/statistics/events/upcoming")
    upcoming = parse_upcoming(upcoming_page)
    if not upcoming:   # show what the page looked like, to fix the parser
        print(f"Upcoming page: {len(upcoming_page)} chars")
        rows = re.findall(r"<tr[^>]*>.*?</tr>", upcoming_page, re.S)
        print(f"{len(rows)} table rows; first rows:")
        for row in rows[:3]:
            print(re.sub(r"\s+", " ", row)[:700])
        if not rows:
            print(re.sub(r"\s+", " ", upcoming_page)[:1500])
    upcoming = sorted((e for e in upcoming if e[2] and e[2] >= today - dt.timedelta(days=1)), key=lambda e: e[2])
    print(f"Upcoming events: {[(e[1], str(e[2])) for e in upcoming[:3]]}")
    if not upcoming:
        raise SystemExit("No upcoming UFC event found")
    event_url, event_name, event_date, location = upcoming[0]
    fights = parse_event(fetch(event_url))
    print(f"{event_name} ({event_date}): {len(fights)} fights")

    prices, odds_status = odds_from_api()
    espn_prices, extras, espn_status = odds_from_espn()
    if not prices:
        prices = espn_prices
        odds_source = "ESPN" if espn_prices else None
    else:
        odds_source = "The Odds API"
    print(f"Odds API: {odds_status} | ESPN: {espn_status}")

    fighters = {}
    def fighter(entry):
        if entry["id"] not in fighters:
            stats = parse_fighter(fetch(entry["url"]))
            fighters[entry["id"]] = {**entry, **stats, **extras.get(normalized(entry["name"]), {})}
            time.sleep(0.3)
        return fighters[entry["id"]]

    out_fights = []
    for order, fight in enumerate(fights):
        red, blue = fighter(fight["red"]), fighter(fight["blue"])
        five = order == 0 or fight["title"]
        p_red, fs = model(red, blue, event_date, five)
        line_red, books_red = best_line(prices, red["name"])
        line_blue, books_blue = best_line(prices, blue["name"])
        ir, ib = implied(line_red), implied(line_blue)
        market_red = ir / (ir + ib) if ir and ib else None      # vig removed
        pick = "red" if p_red >= 0.5 else "blue"
        p_pick = p_red if pick == "red" else 1 - p_red
        market_pick = None if market_red is None else (market_red if pick == "red" else 1 - market_red)
        underdog = None if market_red is None else ("red" if market_red < 0.5 else "blue")
        edge = None if market_pick is None else p_pick - market_pick
        # Reasons for the pick (largest factors in its favour) and the main risk.
        sign = 1 if pick == "red" else -1
        ranked = sorted(fs, key=lambda f: -sign * f["score"])
        reasons = [f["why_red" if pick == "red" else "why_blue"] for f in ranked if sign * f["score"] > 0.04][:3]
        risk = next((f["why_blue" if pick == "red" else "why_red"] for f in reversed(ranked) if sign * f["score"] < -0.04), None)
        tag = None
        if market_pick is not None:
            if pick == underdog and edge >= 0.04:
                tag = "value_underdog"
            elif pick != underdog and edge >= 0.04:
                tag = "value_favorite"
            elif edge <= -0.12:
                tag = "fade_risk"     # model's pick but the market is much more confident in the other side
        out_fights.append({
            "order": order + 1, "segment": "Main card" if order < 5 else "Prelims",
            "weight_class": fight["weight_class"], "title": fight["title"], "five_rounds": five,
            "red": public_fighter(red, line_red, books_red, p_red, None if market_red is None else market_red),
            "blue": public_fighter(blue, line_blue, books_blue, 1 - p_red, None if market_red is None else 1 - market_red),
            "pick": pick, "confidence": round(p_pick, 3), "edge": None if edge is None else round(edge, 3),
            "underdog": underdog, "tag": tag, "reasons": reasons, "risk": risk,
            "factors": [{k: f[k] for k in ("key", "value", "weight", "score")} for f in fs],
            "result": None,
        })

    # ---- track record: store this card's picks, settle finished events
    ev = next((e for e in history["events"] if e["url"] == event_url), None)
    if ev is None:
        ev = {"url": event_url, "name": event_name, "date": event_date.isoformat(), "fights": []}
        history["events"].append(ev)
    if not any(f.get("result") for f in ev["fights"]):       # picks freeze once results exist
        ev["fights"] = [{"red": f["red"]["name"], "blue": f["blue"]["name"], "pick": f["red"]["name"] if f["pick"] == "red" else f["blue"]["name"],
                         "confidence": f["confidence"], "edge": f["edge"], "tag": f["tag"],
                         "market_pick": None if f["red"]["market_prob"] is None else (f["red"]["name"] if f["red"]["market_prob"] >= 0.5 else f["blue"]["name"]),
                         "winner": None} for f in out_fights]
    for past in history["events"]:
        if dt.date.fromisoformat(past["date"]) >= today or all(f.get("winner") for f in past["fights"]):
            continue
        try:
            results = parse_event(fetch(past["url"]))
        except (urllib.error.URLError, TimeoutError) as error:
            print(f"Results unavailable for {past['name']}: {error}")
            continue
        winners = {}
        for r in results:
            if r["result"] == "win":
                winners[normalized(r["red"]["name"])] = winners[normalized(r["blue"]["name"])] = r["red"]["name"]
            elif r["result"] in ("draw", "nc"):
                winners[normalized(r["red"]["name"])] = winners[normalized(r["blue"]["name"])] = r["result"]
        for f in past["fights"]:
            f["winner"] = winners.get(normalized(f["red"])) or winners.get(normalized(f["blue"])) or f.get("winner")
    history["events"] = sorted(history["events"], key=lambda e: e["date"])[-40:]

    record = summarize(history)
    OUT.write_text(json.dumps({
        "updated_at": now.isoformat(), "event": {"name": event_name, "date": event_date.isoformat(), "location": location, "url": event_url},
        "next_events": [{"name": e[1], "date": e[2].isoformat(), "location": e[3]} for e in upcoming[1:4]],
        "odds_source": odds_source, "fights": out_fights, "record": record,
        "recent_results": [e for e in reversed(history["events"]) if any(f.get("winner") for f in e["fights"])][:3],
    }, indent=1), encoding="utf-8")
    HISTORY.write_text(json.dumps(history, indent=1), encoding="utf-8")
    print(f"Wrote {OUT}: {len(out_fights)} fights, {sum(1 for f in out_fights if f['tag'] == 'value_underdog')} value underdogs, record {record}")


def public_fighter(f, line, books, model_prob, market_prob):
    return {
        "id": f["id"], "name": f["name"], "nickname": f.get("nickname"), "record": f.get("record"),
        "height": f.get("height"), "reach": f.get("reach"), "stance": f.get("stance"), "dob": f.get("dob"),
        "slpm": f.get("slpm"), "str_acc": f.get("str_acc"), "sapm": f.get("sapm"), "str_def": f.get("str_def"),
        "td_avg": f.get("td_avg"), "td_acc": f.get("td_acc"), "td_def": f.get("td_def"), "sub_avg": f.get("sub_avg"),
        "streak": streak(f.get("history", [])), "last5": f.get("history", [])[:5],
        "headshot": f.get("headshot"), "flag": f.get("flag"),
        "odds": line, "books": books, "model_prob": round(model_prob, 3),
        "market_prob": None if market_prob is None else round(market_prob, 3),
    }


def summarize(history):
    settled = [f for e in history["events"] for f in e["fights"] if f.get("winner") and f["winner"] not in ("draw", "nc")]
    def rec(items):
        wins = sum(1 for f in items if f["pick"] == f["winner"])
        return {"wins": wins, "losses": len(items) - wins}
    priced = [f for f in settled if f.get("market_pick")]
    return {
        "all": rec(settled),
        "value_underdogs": rec([f for f in settled if f.get("tag") == "value_underdog"]),
        "market_favorites": rec([{**f, "pick": f["market_pick"]} for f in priced]),
        "strong": rec([f for f in settled if (f.get("confidence") or 0) >= 0.65]),
    }


if __name__ == "__main__":
    main()
