"""Sportsbook player-prop odds (The Odds API), shared by the NFL and NBA updaters.

For every prop we pull the over/under prices from the big US books, take the
vig out of each book, move the fair probability from the book's line to the
PrizePicks / Underdog line, and keep the median across books. Sportsbook prop
prices are sharp, so they're a second opinion the Rallo model can't give
itself.

Credits: each event costs (markets fetched) credits. The fetch is cached in
data/book-props-<sport>.json and refreshed less often when the key's
remaining credits run low, so the other odds jobs (MLB, NFL games, UFC) keep
working.
"""
import datetime as dt
import json
import math
import os
import re
import urllib.parse
import urllib.request
from pathlib import Path

BASE = "https://api.the-odds-api.com/v4/sports"
BOOKS = "draftkings,fanduel,betmgm,williamhill_us,espnbet,betrivers"

# Odds API market key -> the site's market name. Ordered by how useful they are:
# when credits run low only the first few are fetched.
MARKETS = {
    "nba": {
        "player_points": "Points", "player_points_rebounds_assists": "Pts+Rebs+Asts", "player_rebounds": "Rebounds",
        "player_assists": "Assists", "player_points_rebounds": "Pts+Rebs", "player_points_assists": "Pts+Asts",
        "player_rebounds_assists": "Rebs+Asts", "player_threes": "3-PT Made",
    },
    "nfl": {
        "player_reception_yds": "Receiving Yards", "player_receptions": "Receptions", "player_rush_yds": "Rush Yards",
        "player_pass_yds": "Pass Yards", "player_pass_attempts": "Pass Attempts", "player_rush_reception_yds": "Rush + Rec Yards",
        "player_pass_tds": "Pass TDs",
    },
}
SPORT_KEY = {"nba": "basketball_nba", "nfl": "americanfootball_nfl"}

# Spread of outcomes around the book's line, used to move a probability from the
# book's line to a different PrizePicks line: (share of the line, floor).
SPREAD = {
    "Points": (0.25, 3.0), "Pts+Rebs+Asts": (0.2, 4.0), "Pts+Rebs": (0.22, 3.5), "Pts+Asts": (0.22, 3.5), "Rebs+Asts": (0.3, 2.5),
    "Receiving Yards": (0.5, 12.0), "Rush Yards": (0.45, 12.0), "Pass Yards": (0.22, 35.0), "Pass Attempts": (0.17, 4.0),
    "Rush + Rec Yards": (0.4, 15.0),
}
COUNT = {"Rebounds", "Assists", "3-PT Made", "Receptions", "Pass TDs"}

AGREE = 0.54        # books give our side at least this: "Books agree"
DISAGREE = 0.46     # books give our side less than this: not a play
BOOK_WEIGHT = 0.6   # share of the books in the blended probability (log-odds)


def norm_name(name):
    s = re.sub(r"[^a-z ]", "", str(name or "").lower().replace("-", " "))
    return "".join(w for w in s.split() if w not in {"jr", "sr", "ii", "iii", "iv", "v"})


def american_to_prob(price):
    price = float(price)
    return 100 / (price + 100) if price > 0 else -price / (-price + 100)


def _phi(x):
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def _inv_phi(p):
    lo, hi = -6.0, 6.0
    for _ in range(60):
        mid = (lo + hi) / 2
        lo, hi = (mid, hi) if _phi(mid) < p else (lo, mid)
    return (lo + hi) / 2


def _poisson_over(line, lam):
    k, term, cdf = 0, math.exp(-lam), 0.0
    while k <= math.floor(line):
        cdf += term
        k += 1
        term *= lam / k
    return 1 - cdf


def shift(p_over, book_line, line, market):
    """Fair P(over) at `line`, given the fair P(over) at the book's line. None if too far apart."""
    if abs(book_line - line) < 1e-9:
        return p_over
    p_over = min(max(p_over, 0.02), 0.98)
    if market in COUNT or book_line <= 6:
        if abs(book_line - line) > 1.0:
            return None
        lo, hi = 0.01, 60.0
        for _ in range(60):
            mid = (lo + hi) / 2
            lo, hi = (mid, hi) if _poisson_over(book_line, mid) < p_over else (lo, mid)
        return _poisson_over(line, (lo + hi) / 2)
    k, floor = SPREAD.get(market, (0.3, 3.0))
    if abs(book_line - line) > max(0.15 * book_line, 2.0):
        return None
    sd = max(k * book_line, floor)
    mean = book_line + sd * _inv_phi(p_over)
    return 1 - _phi((line - mean) / sd)


def consensus(entry, line, market):
    """entry: {"books": {book: [point, over_price, under_price]}} -> {"p": P(over) at line, "n": books} or None."""
    probs = []
    for point, over, under in (entry or {}).get("books", {}).values():
        po, pu = american_to_prob(over), american_to_prob(under)
        p = shift(po / (po + pu), float(point), float(line), market)
        if p is not None:
            probs.append(p)
    if not probs:
        return None
    probs.sort()
    mid = len(probs) // 2
    med = probs[mid] if len(probs) % 2 else (probs[mid - 1] + probs[mid]) / 2
    return {"p": round(med, 3), "n": len(probs)}


def apply_books(res, cons):
    """Blend the books into a Rallo result and tag agreement. Keeps Rallo's lean."""
    if not res or not cons:
        return res
    ours = cons["p"] if res["lean"] == "over" else 1 - cons["p"]
    lo = lambda p: math.log(min(max(p, 0.01), 0.99) / (1 - min(max(p, 0.01), 0.99)))
    blend = 1 / (1 + math.exp(-((1 - BOOK_WEIGHT) * lo(res["prob"]) + BOOK_WEIGHT * lo(cons["p"]))))
    res["books"] = {"p": cons["p"], "ours": round(ours, 3), "n": cons["n"],
                    "agree": ours >= AGREE, "disagree": ours < DISAGREE}
    res["prob_model"] = res["prob"]
    res["prob"] = round(blend, 3)
    res["conf"] = round(max(blend, 1 - blend), 3)
    if res["books"]["agree"]:
        res["reasons"] = [f"📈 Books agree: sportsbooks give the {res['lean']} {ours:.0%}"] + (res.get("reasons") or [])[:3]
    elif res["books"]["disagree"] and not res.get("rest_lock"):
        res["play"] = False
        res["strong"] = False
        res["reasons"] = [f"Books disagree: sportsbooks give the {res['lean']} only {ours:.0%}"] + (res.get("reasons") or [])[:3]
    return res


def tag_move(res, points):
    """points: [[iso, line], ...] for this prop. Marks whether the line moved toward Rallo's side."""
    if not res or not points or len(points) < 2:
        return res
    moved = float(points[-1][1]) - float(points[0][1])
    if moved:
        ours = (moved < 0) == (res["lean"] == "under")
        res["move"] = {"from": points[0][1], "to": points[-1][1], "ours": ours}
        if ours:
            res["reasons"] = (res.get("reasons") or [])[:3] + [f"Line moving our way: {points[0][1]:g} → {points[-1][1]:g}"]
    return res


def lookup(cache, name, market):
    return (cache.get("props") or {}).get(f"{norm_name(name)}|{market}")


# ---------- fetching ----------
def _get(url, params):
    req = urllib.request.Request(f"{url}?{urllib.parse.urlencode(params)}", headers={"User-Agent": "RalloPicks/1.0"})
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.load(r), r.headers.get("x-requests-remaining")


def plan(remaining, sport):
    """(hours between refreshes, number of markets) for the credits left."""
    n = len(MARKETS[sport])
    if remaining is None:
        return 6, 3
    remaining = float(remaining)
    if remaining > 15000:
        return 2, n
    if remaining > 5000:
        return 4, n
    if remaining > 1500:
        return 8, min(n, 4)
    if remaining > 600:
        return 24, 2
    return None, 0


# ---------- SportsGameOdds (primary: higher free limits) ----------
SGO_URL = "https://api.sportsgameodds.com/v2/events"
SGO_LEAGUE = {"nba": "NBA", "nfl": "NFL"}
SGO_STATS = {
    "nba": {"points": "Points", "rebounds": "Rebounds", "assists": "Assists", "threePointersMade": "3-PT Made",
            "points+rebounds+assists": "Pts+Rebs+Asts", "points+rebounds": "Pts+Rebs", "points+assists": "Pts+Asts",
            "rebounds+assists": "Rebs+Asts", "blocks": "Blocks", "steals": "Steals", "blocks+steals": "Blks+Stls", "turnovers": "Turnovers"},
    "nfl": {"receiving_yards": "Receiving Yards", "receiving_receptions": "Receptions", "rushing_yards": "Rush Yards",
            "passing_yards": "Pass Yards", "passing_attempts": "Pass Attempts", "passing_touchdowns": "Pass TDs",
            "rushing+receiving_yards": "Rush + Rec Yards", "receiving_targets": "Targets", "rushing_attempts": "Rush Attempts"},
}
SGO_HOURS = {"nba": 3, "nfl": 6}


def _sgo_name(event, pid):
    info = (event.get("players") or {}).get(pid) or {}
    name = info.get("name") or " ".join(x for x in (info.get("firstName"), info.get("lastName")) if x)
    if name:
        return name
    parts = str(pid).split("_")
    return " ".join(parts[:-2] if len(parts) > 2 else parts).title()


def parse_sgo(events, sport, now, horizon):
    """SportsGameOdds events -> ({key: {"name", "books": {book: [line, over, under]}}}, unmapped statIDs)."""
    props, unmapped = {}, {}
    for ev in events:
        try:
            start = dt.datetime.fromisoformat(str((ev.get("status") or {}).get("startsAt")).replace("Z", "+00:00"))
        except ValueError:
            continue
        if not now - dt.timedelta(minutes=10) <= start <= now + horizon:
            continue
        odds = ev.get("odds") or {}
        for oid, over in odds.items():
            if over.get("periodID") != "game" or over.get("betTypeID") != "ou" or over.get("sideID") != "over":
                continue
            pid = over.get("statEntityID") or over.get("playerID")
            if pid in (None, "all", "home", "away"):
                continue
            market = SGO_STATS[sport].get(over.get("statID"))
            if not market:
                unmapped[over.get("statID")] = unmapped.get(over.get("statID"), 0) + 1
                continue
            under = odds.get(oid[: -len("over")] + "under") if oid.endswith("over") else None
            if not under:
                continue
            books = {}
            ob, ub = over.get("byBookmaker") or {}, under.get("byBookmaker") or {}
            for bk, o in ob.items():
                u = ub.get(bk)
                if not o or not u or not o.get("available", True) or not u.get("available", True):
                    continue
                try:
                    lo, lu = float(o.get("overUnder")), float(u.get("overUnder"))
                    po, pu = int(float(o["odds"])), int(float(u["odds"]))
                except (KeyError, TypeError, ValueError):
                    continue
                if lo == lu and bk not in ("prizepicks", "underdog", "sleeper", "dabble", "betr"):
                    books[bk] = [lo, po, pu]
            if not books:
                try:
                    books["consensus"] = [float(over.get("fairOverUnder") or over.get("bookOverUnder")),
                                          int(float(over["fairOdds"])), int(float(under["fairOdds"]))]
                except (KeyError, TypeError, ValueError):
                    continue
            e = props.setdefault(f"{norm_name(_sgo_name(ev, pid))}|{market}", {"name": _sgo_name(ev, pid), "books": {}})
            e["books"].update(books)
    return props, unmapped


def refresh_sgo(sport, cache, now, horizon, log=print):
    key = os.environ.get("SPORTSGAMEODDS_API_KEY")
    if not key:
        return cache
    last = cache.get("sgo_fetched_at")
    if last and now - dt.datetime.fromisoformat(last) < dt.timedelta(hours=SGO_HOURS[sport]):
        return cache
    events, cursor = [], None
    try:
        for _ in range(4):
            params = {"leagueID": SGO_LEAGUE[sport], "oddsAvailable": "true", "limit": 50}
            if cursor:
                params["cursor"] = cursor
            req = urllib.request.Request(f"{SGO_URL}?{urllib.parse.urlencode(params)}", headers={"x-api-key": key, "User-Agent": "RalloPicks/1.0"})
            with urllib.request.urlopen(req, timeout=45) as r:
                page = json.load(r)
            events += page.get("data") or []
            cursor = page.get("nextCursor")
            if not cursor:
                break
    except Exception as e:  # noqa: BLE001
        log("Book props (SportsGameOdds) warning:", e)
        return cache
    props, unmapped = parse_sgo(events, sport, now, horizon)
    log(f"Book props (SportsGameOdds): {len(props)} player props from {len(events)} events"
        + (f"; unmapped stats {sorted(unmapped, key=unmapped.get, reverse=True)[:12]}" if unmapped else ""))
    if props:
        cache = {**cache, "sgo_fetched_at": now.isoformat(), "sgo_props": props}
    return cache


def merged(cache):
    """Both sources, per prop: SportsGameOdds books plus Odds API books."""
    out = {k: {"name": v["name"], "books": dict(v["books"])} for k, v in (cache.get("sgo_props") or {}).items()}
    for k, v in (cache.get("props_oddsapi") or {}).items():
        out.setdefault(k, {"name": v["name"], "books": {}})["books"].update(v["books"])
    return out


def refresh(sport, path, now, horizon, key=None, log=print):
    """Load the cache, refresh each source when due, return {"props": merged}."""
    path = Path(path)
    cache = json.loads(path.read_text()) if path.exists() else {}
    if "props" in cache and "props_oddsapi" not in cache:
        cache["props_oddsapi"] = cache.pop("props")
    cache = refresh_sgo(sport, cache, now, horizon, log)
    cache = refresh_oddsapi(sport, cache, now, horizon, key, log)
    path.write_text(json.dumps(cache, separators=(",", ":")), encoding="utf-8")
    cache = {**cache, "props": merged(cache)}
    log(f"Book props: {len(cache['props'])} props with sportsbook odds")
    return cache


def refresh_oddsapi(sport, cache, now, horizon, key=None, log=print):
    """Load the cache and refresh it when due. horizon: timedelta of upcoming games to cover."""
    key = key or os.environ.get("ODDS_API_KEY")
    if not key:
        log("Book props (Odds API): no key, skipped")
        return cache
    last = cache.get("fetched_at")
    hours, _ = plan(cache.get("remaining"), sport)
    if hours and last and now - dt.datetime.fromisoformat(last) < dt.timedelta(hours=hours):
        log(f"Book props (Odds API): cache from {last} is fresh (refresh every {hours}h)")
        return cache
    try:   # the events list is free and reports the credits left
        events, remaining = _get(f"{BASE}/{SPORT_KEY[sport]}/events", {"apiKey": key})
    except Exception as e:  # noqa: BLE001
        log("Book props (Odds API) warning:", e)
        return cache
    cache = {**cache, "remaining": float(remaining) if remaining is not None else cache.get("remaining")}
    hours, n_markets = plan(cache["remaining"], sport)
    if hours is None:
        log(f"Book props (Odds API): only {remaining} credits left, skipped to save them for game odds")
        return cache
    markets = list(MARKETS[sport])[:n_markets]
    props, used = {}, 0
    for ev in events:
        try:
            start = dt.datetime.fromisoformat(ev["commence_time"].replace("Z", "+00:00"))
        except (KeyError, ValueError):
            continue
        if not now - dt.timedelta(minutes=10) <= start <= now + horizon:
            continue
        try:
            data, remaining = _get(f"{BASE}/{SPORT_KEY[sport]}/events/{ev['id']}/odds",
                                   {"apiKey": key, "bookmakers": BOOKS, "markets": ",".join(markets), "oddsFormat": "american"})
        except Exception as e:  # noqa: BLE001
            log("Book props event warning:", ev.get("id"), e)
            continue
        used += 1
        for book in data.get("bookmakers") or []:
            for m in book.get("markets") or []:
                market = MARKETS[sport].get(m.get("key"))
                if not market:
                    continue
                sides = {}
                for o in m.get("outcomes") or []:
                    if o.get("point") is None or o.get("price") is None or not o.get("description"):
                        continue
                    sides.setdefault((o["description"], float(o["point"])), {})[o.get("name")] = o["price"]
                # main line per player: the one whose over and under are closest to even
                best = {}
                for (name, point), s in sides.items():
                    if "Over" not in s or "Under" not in s:
                        continue
                    gap = abs(american_to_prob(s["Over"]) - american_to_prob(s["Under"]))
                    if name not in best or gap < best[name][0]:
                        best[name] = (gap, [point, s["Over"], s["Under"]])
                for name, (_, row) in best.items():
                    e = props.setdefault(f"{norm_name(name)}|{market}", {"name": name, "books": {}})
                    e["books"][book["key"]] = row
    cache = {**cache, "fetched_at": now.isoformat(), "remaining": float(remaining) if remaining is not None else None,
             "events": used, "markets": markets, "props_oddsapi": props}
    log(f"Book props (Odds API): {len(props)} player props from {used} games, markets {markets}, {remaining} credits left")
    return cache
