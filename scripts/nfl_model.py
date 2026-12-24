"""NFL prop research: defense vs position, stadium weather, Rallo projections,
and a graded history of every lean so the site can show how accurate it is.

Pure functions where possible so tests can feed them small fixtures.
"""
import json
import math
import urllib.request

# ---------------------------------------------------------------------------
# Stat fields
# ---------------------------------------------------------------------------
# Prop market -> game-log field(s). Fantasy Score is left out: PrizePicks and
# Underdog score it differently from the nflverse PPR number we have.
MARKETS = {
    "Pass Yards": ("pass_yards",), "Pass TDs": ("pass_tds",), "Pass Attempts": ("pass_attempts",),
    "Rush Yards": ("rush_yards",), "Rush TDs": ("rush_tds",), "Rush Attempts": ("rush_attempts",),
    "Receiving Yards": ("rec_yards",), "Receptions": ("receptions",), "Receiving TDs": ("rec_tds",),
    "Rush + Rec Yards": ("rush_yards", "rec_yards"),
}
COUNT_MARKETS = {"Pass TDs", "Rush TDs", "Receiving TDs"}          # Poisson
PASSING = {"pass_yards", "pass_attempts", "pass_tds", "rec_yards", "receptions", "rec_tds"}
RUSHING = {"rush_yards", "rush_attempts", "rush_tds"}

# nflverse weekly columns used for defense vs position
DVP_FIELDS = {
    "pass_yards": "passing_yards", "pass_tds": "passing_tds", "pass_attempts": "attempts",
    "rush_yards": "rushing_yards", "rush_tds": "rushing_tds", "rush_attempts": "carries",
    "rec_yards": "receiving_yards", "receptions": "receptions", "rec_tds": "receiving_tds",
}
POSITIONS = ("QB", "RB", "WR", "TE")
LEAGUE_TEAM_POINTS = 22.5


def num(v, default=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def market_value(game, market):
    return sum(num(game.get(f)) for f in MARKETS[market])


# ---------------------------------------------------------------------------
# Defense vs position
# ---------------------------------------------------------------------------
def defense_vs_position(weekly_rows):
    """Per defense, what each position group produces against it per game.

    Returns {"teams": {DEF: {POS: {field: {"pg": x, "rank": r}}, "games": n}},
             "league": {POS: {field: avg_pg}}}
    Rank 1 = allows the least (toughest), 32 = allows the most (easiest).
    """
    totals = {}   # def -> pos -> field -> total
    weeks = {}    # def -> set(week)
    for row in weekly_rows:
        if row.get("season_type") not in {"REG", "Regular", None, ""}:
            continue
        team, week = row.get("opponent_team"), row.get("week")
        pos = row.get("position_group") or row.get("position")
        if not team or not week or pos not in POSITIONS:
            continue
        weeks.setdefault(team, set()).add(week)
        bucket = totals.setdefault(team, {}).setdefault(pos, {})
        for field, col in DVP_FIELDS.items():
            bucket[field] = bucket.get(field, 0.0) + num(row.get(col))

    teams = {}
    for team, by_pos in totals.items():
        n = len(weeks[team]) or 1
        teams[team] = {"games": n}
        for pos in POSITIONS:
            teams[team][pos] = {f: {"pg": round(by_pos.get(pos, {}).get(f, 0.0) / n, 1)} for f in DVP_FIELDS}

    league = {}
    for pos in POSITIONS:
        league[pos] = {}
        for f in DVP_FIELDS:
            vals = [t[pos][f]["pg"] for t in teams.values()]
            league[pos][f] = round(sum(vals) / len(vals), 1) if vals else 0.0
            for i, (_, t) in enumerate(sorted(teams.items(), key=lambda kv: kv[1][pos][f]["pg"]), 1):
                t[pos][f]["rank"] = i
    return {"teams": teams, "league": league}


# ---------------------------------------------------------------------------
# Weather (National Weather Service, US government, free)
# ---------------------------------------------------------------------------
# roof: open | dome | retractable. Retractable roofs are usually closed in bad
# weather, so they get no weather adjustment.
STADIUMS = {
    "ARI": ("State Farm Stadium", 33.5276, -112.2626, "retractable"),
    "ATL": ("Mercedes-Benz Stadium", 33.7554, -84.4008, "retractable"),
    "BAL": ("M&T Bank Stadium", 39.2780, -76.6227, "open"),
    "BUF": ("Highmark Stadium", 42.7738, -78.7870, "open"),
    "CAR": ("Bank of America Stadium", 35.2258, -80.8528, "open"),
    "CHI": ("Soldier Field", 41.8623, -87.6167, "open"),
    "CIN": ("Paycor Stadium", 39.0955, -84.5161, "open"),
    "CLE": ("Huntington Bank Field", 41.5061, -81.6995, "open"),
    "DAL": ("AT&T Stadium", 32.7473, -97.0945, "retractable"),
    "DEN": ("Empower Field at Mile High", 39.7439, -105.0201, "open"),
    "DET": ("Ford Field", 42.3400, -83.0456, "dome"),
    "GB": ("Lambeau Field", 44.5013, -88.0622, "open"),
    "HOU": ("NRG Stadium", 29.6847, -95.4107, "retractable"),
    "IND": ("Lucas Oil Stadium", 39.7601, -86.1639, "retractable"),
    "JAX": ("EverBank Stadium", 30.3239, -81.6373, "open"),
    "KC": ("GEHA Field at Arrowhead Stadium", 39.0489, -94.4839, "open"),
    "LV": ("Allegiant Stadium", 36.0909, -115.1833, "dome"),
    "LA": ("SoFi Stadium", 33.9535, -118.3392, "dome"),
    "LAR": ("SoFi Stadium", 33.9535, -118.3392, "dome"),
    "LAC": ("SoFi Stadium", 33.9535, -118.3392, "dome"),
    "MIA": ("Hard Rock Stadium", 25.9580, -80.2389, "open"),
    "MIN": ("U.S. Bank Stadium", 44.9737, -93.2581, "dome"),
    "NE": ("Gillette Stadium", 42.0909, -71.2643, "open"),
    "NO": ("Caesars Superdome", 29.9511, -90.0812, "dome"),
    "NYG": ("MetLife Stadium", 40.8135, -74.0745, "open"),
    "NYJ": ("MetLife Stadium", 40.8135, -74.0745, "open"),
    "PHI": ("Lincoln Financial Field", 39.9008, -75.1675, "open"),
    "PIT": ("Acrisure Stadium", 40.4468, -80.0158, "open"),
    "SF": ("Levi's Stadium", 37.4030, -121.9700, "open"),
    "SEA": ("Lumen Field", 47.5952, -122.3316, "open"),
    "TB": ("Raymond James Stadium", 27.9759, -82.5033, "open"),
    "TEN": ("Nissan Stadium", 36.1665, -86.7713, "open"),
    "WAS": ("Northwest Stadium", 38.9077, -76.8645, "open"),
}
UA = {"User-Agent": "RalloPicks/1.0 (+https://rallopicks.com)", "Accept": "application/geo+json"}


def _get(url, timeout=20):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def stadium_for(game):
    """(name, lat, lon, roof) or None for neutral / unknown sites."""
    home = (game.get("home") or {}).get("abbr")
    info = STADIUMS.get(home)
    if not info:
        return None
    venue = (game.get("venue") or "").lower()
    if venue and not any(w in venue for w in info[0].lower().replace("'", " ").split() if len(w) > 3 and w != "stadium" and w != "field"):
        return None   # international / neutral-site game
    return info


def parse_wind(text):
    """'10 to 15 mph' -> 15.0 (worst case), '8 mph' -> 8.0."""
    nums = [num(t) for t in (text or "").replace("mph", "").replace("to", " ").split() if t.replace(".", "").isdigit()]
    return max(nums) if nums else None


def forecast_at(periods, kickoff_iso):
    """Average the hourly periods covering the first 3 hours after kickoff."""
    import datetime as dt
    start = dt.datetime.fromisoformat(kickoff_iso.replace("Z", "+00:00"))
    end = start + dt.timedelta(hours=3)
    rows = []
    for p in periods:
        t = dt.datetime.fromisoformat(p["startTime"])
        if start - dt.timedelta(minutes=59) <= t < end:
            rows.append(p)
    if not rows:
        return None
    winds = [parse_wind(p.get("windSpeed")) for p in rows]
    winds = [w for w in winds if w is not None]
    pops = [num((p.get("probabilityOfPrecipitation") or {}).get("value")) for p in rows]
    temps = [num(p.get("temperature")) for p in rows]
    text = rows[0].get("shortForecast") or ""
    return {
        "temp": round(sum(temps) / len(temps)),
        "wind": round(max(winds)) if winds else 0,
        "precip": round(max(pops)) if pops else 0,
        "text": text,
        "snow": "snow" in text.lower(),
    }


def fetch_weather(games, now):
    """{game_id: weather} for this week's outdoor games within NWS's 7-day range."""
    import datetime as dt
    out, cache = {}, {}
    for g in games:
        if g.get("status") == "Final" or not g.get("date"):
            continue
        kickoff = dt.datetime.fromisoformat(g["date"].replace("Z", "+00:00"))
        if kickoff < now - dt.timedelta(hours=4) or kickoff > now + dt.timedelta(days=6):
            continue
        st = stadium_for(g)
        if not st:
            out[g["id"]] = {"roof": "neutral"}
            continue
        name, lat, lon, roof = st
        if roof != "open":
            out[g["id"]] = {"roof": roof, "stadium": name}
            continue
        try:
            key = (lat, lon)
            if key not in cache:
                point = _get(f"https://api.weather.gov/points/{lat:.4f},{lon:.4f}")
                cache[key] = _get(point["properties"]["forecastHourly"])["properties"]["periods"]
            w = forecast_at(cache[key], g["date"])
        except Exception as exc:  # weather is a bonus: never fail the run
            print(f"Weather unavailable for {g.get('short_name')}: {type(exc).__name__}")
            w = None
        if w:
            out[g["id"]] = {"roof": "open", "stadium": name, **w}
    return out


def weather_factor(weather, fields):
    """Multiplier for a stat given game weather, plus a short reason."""
    if not weather or weather.get("roof") != "open":
        return 1.0, None
    wind, temp, precip, snow = weather.get("wind", 0), weather.get("temp", 60), weather.get("precip", 0), weather.get("snow")
    passing = any(f in PASSING for f in fields)
    rushing = any(f in RUSHING for f in fields)
    f, why = 1.0, []
    if wind >= 15:
        if passing:
            f *= max(0.85, 1 - 0.012 * (wind - 12))
        if rushing and not passing:
            f *= 1.02
        why.append(f"{wind} mph wind")
    if precip >= 60 and passing:
        f *= 0.95 if snow else 0.97
        why.append(("snow" if snow else "rain") + f" {precip}%")
    if temp <= 25 and passing:
        f *= 0.97
        why.append(f"{temp}°F")
    return f, (", ".join(why) or None)


# ---------------------------------------------------------------------------
# Projection
# ---------------------------------------------------------------------------
def _avg(xs):
    return sum(xs) / len(xs) if xs else None


def _sd(xs):
    if len(xs) < 3:
        return None
    m = _avg(xs)
    return math.sqrt(sum((x - m) ** 2 for x in xs) / (len(xs) - 1))


def implied_team_total(odds, home):
    """Points the market expects this team to score, from total and spread."""
    if not odds or odds.get("total") is None or odds.get("home_spread") is None:
        return None, None
    # Live in-game lines (e.g. a 71.5 total in the 3rd quarter) aren't pregame
    # expectations: ignore anything outside a normal NFL range.
    if not 30 <= num(odds["total"]) <= 62 or abs(num(odds["home_spread"])) > 20:
        return None, None
    spread = num(odds["home_spread"]) * (1 if home else -1)   # negative = favorite
    return (num(odds["total"]) - spread) / 2, spread


def norm_over(line, mean, sd):
    if sd <= 0:
        return 1.0 if mean > line else 0.0
    return 0.5 * (1 - math.erf((line - mean) / (sd * math.sqrt(2))))


def poisson_over(line, mean):
    k = math.floor(line)            # P(X > line) = 1 - P(X <= floor(line))
    mean = max(mean, 0.01)
    cdf = sum(math.exp(-mean) * mean ** i / math.factorial(i) for i in range(k + 1))
    return 1 - cdf


def role_game(game, pos):
    """True when the player had a real role that week (not a garbage-time cameo)."""
    snap = game.get("snap_pct")
    if snap not in (None, "", 0):
        return num(snap) >= (50 if pos == "QB" else 35)
    if pos == "QB":
        return num(game.get("pass_attempts")) >= 12
    if pos == "RB":
        return num(game.get("rush_attempts")) + num(game.get("targets")) >= 6
    return True


def project(player, market, line, ctx):
    """Rallo projection for one prop.

    ctx: {"pos", "opp", "home", "odds", "weather", "dvp", "league"}
    Returns {"proj", "prob" (P over), "lean", "edge", "reasons": [...]} or None.
    """
    if market not in MARKETS:
        return None
    fields = MARKETS[market]
    pos = ctx.get("pos")
    logs = sorted(player.get("recent") or [], key=lambda g: g["week"], reverse=True)
    logs = [g for g in logs if role_game(g, pos)]
    prev_logs = [g for g in (player.get("previous_season") or {}).get("game_log") or [] if role_game(g, pos)]
    vals = [market_value(g, market) for g in logs]
    prev = [market_value(g, market) for g in prev_logs]
    sample = len(vals) + 0.5 * len(prev)
    if len(vals) < 2 and len(prev) < 4:
        return None   # not enough games in this role to say anything
    reasons = []

    # 1) Baseline: recent form, season, last season (when this season is thin)
    l5, season = _avg(vals[:5]), _avg(vals)
    last = _avg(prev) if len(prev) >= 4 else None
    parts = []
    # Weights tuned on 44k player-games, 2022-25 (walk-forward, lowest error)
    if l5 is not None:
        parts.append((l5, 0.25))
    if season is not None:
        parts.append((season, 0.30))
    if last is not None:
        parts.append((last, 0.20 if len(vals) >= 6 else 0.4))
    base = sum(v * w for v, w in parts) / sum(w for _, w in parts)
    if l5 is not None and season and abs(l5 - season) / max(season, 1) >= 0.2 and len(vals) >= 6:
        reasons.append(("Trending up" if l5 > season else "Trending down") + f": {l5:.1f} last 5 vs {season:.1f} season")

    # 2) Teammate out: blend toward games without them
    for t in player.get("teammates_out") or []:
        if t.get("status") != "Out":
            continue
        out_weeks = set(t.get("weeks") or [])
        without = [market_value(g, market) for g in logs if g["week"] in out_weeks]
        if len(without) >= 2 and season:
            w = min(0.5, len(without) / 6)
            new = base * (1 - w) + _avg(without) * w
            if abs(new - base) / max(base, 1) >= 0.05:
                reasons.append(f"Without {t['name']}: {_avg(without):.1f} in {len(without)} games")
            base = new

    proj = base

    # 3) Matchup: what this defense allows to the position, shrunk by sample
    dvp_team = (ctx.get("dvp") or {}).get(ctx.get("opp")) or {}
    league = (ctx.get("league") or {}).get(ctx.get("pos")) or {}
    allowed = sum((dvp_team.get(ctx.get("pos")) or {}).get(f, {}).get("pg", 0) for f in fields)
    lg = sum(league.get(f, 0) for f in fields)
    if dvp_team and lg > 0:
        raw = allowed / lg
        weight = min(1.0, dvp_team.get("games", 0) / 10) * 0.3   # 0.3 beat 0.6 on 2022-25
        mf = max(0.85, min(1.15, 1 + (raw - 1) * weight))
        proj *= mf
        rank = (dvp_team.get(ctx["pos"]) or {}).get(fields[0], {}).get("rank")
        if rank and (rank <= 8 or rank >= 25):
            label = "Tough" if rank <= 8 else "Soft"
            reasons.append(f"{label} matchup: {ctx['opp']} allows {allowed:.1f} to {ctx['pos']}s (rank {rank}/32)")

    # 4) Game environment: implied team total and spread
    team_pts, spread = implied_team_total(ctx.get("odds"), ctx.get("home"))
    if team_pts:
        tf = (team_pts / LEAGUE_TEAM_POINTS) ** (0.8 if market in COUNT_MARKETS else 0.35)
        if any(f in RUSHING for f in fields) and not any(f in PASSING for f in fields):
            tf *= 1 - spread * 0.004          # favorites run more
        elif any(f in PASSING for f in fields):
            tf *= 1 + spread * 0.003          # underdogs throw more
        tf = max(0.88, min(1.12, tf))
        proj *= tf
        if team_pts >= 26 or team_pts <= 18:
            reasons.append(f"Team expected to score {team_pts:.1f} (O/U {num(ctx['odds']['total']):g})")

    # 5) Weather
    wf, why = weather_factor(ctx.get("weather"), fields)
    if why:
        proj *= wf
        reasons.append("Weather: " + why)

    # Thin samples lean on the posted line (the market knows the role too)
    proj = line + (proj - line) * sample / (sample + 4)
    proj = apply_bias(proj, market, ctx, reasons)
    rest = ctx.get("rest")
    if rest:
        proj *= REST_FACTOR[rest]
        reasons.insert(0, REST_TEXT[rest])

    # Probability of the over
    if market in COUNT_MARKETS:
        p = poisson_over(line, proj)
    else:
        sd = _sd(vals[:12])
        floor = max(proj * (0.25 if "attempts" in fields[0] else 0.3 if market == "Receptions" else 0.5), 1.0)
        sd = max(sd or 0, floor)
        p = norm_over(line, proj, sd)
    p = 0.5 + (p - 0.5) * 0.6                 # stay humble: prop lines are sharp
    p = max(0.30, min(0.70, p))
    lean = "over" if p >= 0.5 else "under"
    res = mark_play({
        "proj": round(proj, 1), "prob": round(p, 3), "lean": lean,
        "conf": round(max(p, 1 - p), 3), "edge": round(proj - line, 1), "reasons": reasons[:4],
    }, line, market, ctx)
    season_vals = [market_value(g, market) for g in player.get("recent") or [] if g.get("week") is not None]
    res = apply_patterns(res, features(season_vals, market, line), market, ctx)
    if rest == "likely":      # final-week rest spot: 93% of starters went under (2015-25)
        res.update({"lean": "under", "play": True, "strong": True, "rest_lock": True, "conf": max(res["conf"], 0.75), "prob": min(res["prob"], 0.25),
                    "reasons": [REST_TEXT[rest]] + [r for r in res["reasons"] if r != REST_TEXT[rest]][:3]})
    return res


# ---------------------------------------------------------------------------
# Prop history: freeze at kickoff, grade from box scores
# ---------------------------------------------------------------------------
PLAY_CONF = 0.58     # old rule (before Dec 2026): the lean is at least 58% likely
PLAY_EDGE = 0.15     # a "Rallo play": projection at least 15% away from the line...
PLAY_SIDE = 0.50     # ...on a side (stat + over/under) that hasn't been losing this season
BIAS_SHRINK = 50     # graded props it takes before a stat's bias correction counts half
SIDE_SHRINK = 15


def calibration(history):
    """Learn from graded props: how far off each stat's projection runs, and how
    often the over hits for each stat. Both are shrunk toward zero / 50%."""
    diffs, overs = {}, {}
    for e in history.get("props", {}).values():
        a = e.get("actual")
        if e.get("kind") == "td" or e.get("result") not in ("win", "loss") or not isinstance(a, (int, float)):
            continue
        diffs.setdefault(e["stat"], []).append(a - e.get("raw", e["proj"]))
        overs.setdefault(e["stat"], []).append(a > e["line"])
    bias = {s: round(sum(d) / (len(d) + BIAS_SHRINK), 2) for s, d in diffs.items()}
    side = {}
    for s, o in overs.items():
        over = (sum(o) + SIDE_SHRINK / 2) / (len(o) + SIDE_SHRINK)
        side[s] = {"over": round(over, 3), "under": round(1 - over, 3), "n": len(o)}
    return {"bias": bias, "side": side}


def apply_bias(proj, market, ctx, reasons):
    b = ((ctx.get("calib") or {}).get("bias") or {}).get(market, 0)
    if abs(b) >= 0.05 * max(abs(proj), 1) / 2:
        reasons.append(f"Adjusted {b:+g} for how this stat has run vs Rallo this season")
    return max(proj + b, 0)


def mark_play(res, line, market, ctx):
    """A play needs a real gap to the line and a side that has held up."""
    side = (((ctx.get("calib") or {}).get("side") or {}).get(market) or {}).get(res["lean"], 0.5)
    # tiny yardage lines (a QB's 4.5 rush yards) swing on one scramble: judge them against 25 yards
    gap = abs(res["proj"] - line) / max(line, 25 if "Yards" in market else 1)
    agrees = (res["proj"] > line) == (res["lean"] == "over")
    res["play"] = bool(gap >= PLAY_EDGE and side >= PLAY_SIDE and agrees and res["conf"] >= 0.53)
    res["side_rate"] = side
    res["raw"] = round(res["proj"] - ((ctx.get("calib") or {}).get("bias") or {}).get(market, 0), 1)
    return res


def is_play(e):
    return e["play"] if "play" in e else e.get("conf", 0) >= PLAY_CONF


def record_props(history, props, now_iso):
    """props: [{key, game_start, ...}]; keep updating until kickoff, then freeze."""
    book = history.setdefault("props", {})
    for p in props:
        old = book.get(p["key"])
        if old and (old.get("result") or old["game_start"] <= now_iso):
            continue
        book[p["key"]] = {**(old or {}), **p}
    return history


def settle_props(history, actual_for, now_iso):
    """actual_for(entry) -> number, None (no data yet) or 'dnp'."""
    for e in history.get("props", {}).values():
        if e.get("result") or e["game_start"] > now_iso:
            continue
        a = actual_for(e)
        if a is None:
            continue
        if a == "dnp":
            e["result"] = "void"
            continue
        e["actual"] = a
        if a == e["line"]:
            e["result"] = "push"
        else:
            e["result"] = "win" if (a > e["line"]) == (e["lean"] == "over") else "loss"
    return history


def _wl(entries):
    w = sum(1 for e in entries if e.get("result") == "win")
    l = sum(1 for e in entries if e.get("result") == "loss")
    return {"wins": w, "losses": l, "pct": round(w / (w + l) * 100, 1) if w + l else None}


def summarize_props(history, group_key="week"):
    graded = [e for e in history.get("props", {}).values() if e.get("result") in ("win", "loss") and e.get("kind") != "td"]
    plays = [e for e in graded if is_play(e)]
    new_plays = [e for e in graded if "play" in e and e["play"]]
    groups = sorted({e.get(group_key) for e in graded if e.get(group_key) is not None})
    out = {
        "all": _wl(graded), "plays": _wl(plays),
        "over": _wl([e for e in graded if e["lean"] == "over"]),
        "under": _wl([e for e in graded if e["lean"] == "under"]),
        "by_stat": {s: _wl([e for e in graded if e["stat"] == s]) for s in sorted({e["stat"] for e in graded})},
        "by_book": {b: _wl([e for e in graded if e["book"] == b]) for b in sorted({e["book"] for e in graded})},
        "by_conf": {
            "50-55": _wl([e for e in graded if e.get("conf", 0) < 0.55]),
            "55-60": _wl([e for e in graded if 0.55 <= e.get("conf", 0) < 0.60]),
            "60+": _wl([e for e in graded if e.get("conf", 0) >= 0.60]),
        },
        "play_conf": PLAY_CONF,
        "plays_new": _wl(new_plays),
        "strong": _wl([e for e in graded if e.get("strong")]),
        "books_agree": _wl([e for e in graded if (e.get("bk") or 0) >= 0.54]),
        "books_disagree": _wl([e for e in graded if e.get("bk") is not None and e["bk"] < 0.46]),
        "moving_ours": _wl([e for e in graded if e.get("mv") == 1]),
        "moving_against": _wl([e for e in graded if e.get("mv") == -1]),
    }
    if groups:
        last = groups[-1]
        out["last"] = {"label": last, **_wl([e for e in graded if e.get(group_key) == last]),
                       "plays": _wl([e for e in plays if e.get(group_key) == last])}
    return out


# ---------------------------------------------------------------------------
# Anytime TD
# ---------------------------------------------------------------------------
TDS_PER_POINT = 0.11          # ~2.5 offensive TDs on a 22.5-point team


def team_usage(weekly_rows):
    """Per team and week: carries, targets and rushing + receiving TDs."""
    out = {}
    for row in weekly_rows:
        if row.get("season_type") not in {"REG", "Regular", None, ""}:
            continue
        team, week = row.get("team"), row.get("week")
        if not team or not week:
            continue
        w = out.setdefault(team, {}).setdefault(int(num(week)), {"carries": 0.0, "targets": 0.0, "tds": 0.0})
        w["carries"] += num(row.get("carries"))
        w["targets"] += num(row.get("targets"))
        w["tds"] += num(row.get("rushing_tds")) + num(row.get("receiving_tds"))
    return out


def fair_odds(p):
    p = min(max(p, 0.01), 0.99)
    return round(-100 * p / (1 - p)) if p >= 0.5 else round(100 * (1 - p) / p)


def td_projection(player, usage, ctx):
    """Chance the player scores a rushing or receiving TD in the next game.

    expected TDs = team TDs (from implied points) x player's share x matchup.
    Share blends his share of team touches (recent games weighted) with his
    share of team TDs, shrunk toward the touch share.
    """
    pos, team = ctx.get("pos"), player.get("team")
    logs = [g for g in sorted(player.get("recent") or [], key=lambda g: g["week"], reverse=True)
            if g.get("team", team) == team and role_game(g, pos)]
    weeks = usage.get(team) or {}
    logs = [g for g in logs if g["week"] in weeks]
    if len(logs) < 2:
        return None
    qb = pos == "QB"
    tgt_w = 0.0 if qb else 0.75      # a target is worth a bit less than a carry near the goal line

    def opp_share(games):
        mine = sum(num(g.get("rush_attempts")) + tgt_w * num(g.get("targets")) for g in games)
        team_tot = sum(weeks[g["week"]]["carries"] + tgt_w * weeks[g["week"]]["targets"] for g in games)
        return mine / team_tot if team_tot else 0.0

    share_opp = 0.6 * opp_share(logs[:5]) + 0.4 * opp_share(logs)
    my_tds = sum(num(g.get("rush_tds")) + (0 if qb else num(g.get("rec_tds"))) for g in logs)
    team_tds = sum(weeks[g["week"]]["tds"] for g in logs)
    td_share = (my_tds + 3 * share_opp) / (team_tds + 3)
    share = 0.5 * share_opp + 0.5 * td_share
    if qb:
        share *= 0.8          # QB carries include kneels and scrambles

    team_pts, _ = implied_team_total(ctx.get("odds"), ctx.get("home"))
    team_pts = team_pts or LEAGUE_TEAM_POINTS
    lam = team_pts * TDS_PER_POINT * share
    reasons = []

    dvp_team = (ctx.get("dvp") or {}).get(ctx.get("opp")) or {}
    league = (ctx.get("league") or {}).get(pos) or {}
    fields = ("rush_tds",) if qb else ("rush_tds", "rec_tds")
    allowed = sum((dvp_team.get(pos) or {}).get(f, {}).get("pg", 0) for f in fields)
    lg = sum(league.get(f, 0) for f in fields)
    if dvp_team and lg > 0:
        weight = min(1.0, dvp_team.get("games", 0) / 10) * 0.5
        mf = max(0.8, min(1.25, 1 + (allowed / lg - 1) * weight))
        lam *= mf
        if mf >= 1.1 or mf <= 0.9:
            reasons.append(f"{'Soft' if mf > 1 else 'Tough'} TD matchup: {ctx['opp']} allows {allowed:.2f} {pos} TDs a game (avg {lg:.2f})")

    wf, why = weather_factor(ctx.get("weather"), ("rec_tds",) if not qb else ("rush_tds",))
    if why and not qb:
        lam *= 0.5 + 0.5 * wf      # weather mostly hits the passing half
    if team_pts >= 26:
        reasons.append(f"Team expected to score {team_pts:.1f}")
    reasons.insert(0, f"{share_opp * 100:.0f}% of team {'carries' if qb else 'touches'} · {my_tds:g} TDs in {len(logs)} games")

    p = 1 - math.exp(-lam)
    p = 0.25 + (p - 0.25) * 0.85     # backtest (weeks 5-12): extremes ran a little hot
    p = min(p, 0.70)                  # no anytime TD is a lock; books top out near -230
    return {"prob": round(p, 3), "fair": fair_odds(p), "exp": round(lam, 2), "share": round(share_opp, 3), "reasons": reasons[:3]}


def td_calibration(history):
    """How often players scored, grouped by the chance Rallo gave them."""
    graded = [e for e in history.get("props", {}).values() if e.get("kind") == "td" and e.get("result") in ("win", "loss")]
    out = []
    for lo, hi, label in ((0, .2, "Under 20%"), (.2, .35, "20-35%"), (.35, .5, "35-50%"), (.5, 1.01, "50%+")):
        b = [e for e in graded if lo <= e["prob"] < hi]
        if b:
            out.append({"label": label, "n": len(b), "said": round(sum(e["prob"] for e in b) / len(b) * 100, 1),
                        "scored": round(sum(1 for e in b if e["result"] == "win") / len(b) * 100, 1)})
    return out


# ---------------------------------------------------------------------------
# Game-day starters
# ---------------------------------------------------------------------------
def pick_starters(order, ruled_out, depth):
    """order: {(team, pos): [ids by depth rank]}. Skip players ruled out; the next
    man up starts. Returns {id: {"rank": n, "for": [ids he replaces]}}."""
    chosen = {}
    for (team, pos), ids in order.items():
        need = depth.get(pos, 0)
        skipped = [pid for pid in ids[:need] if pid in ruled_out]
        healthy = [pid for pid in ids if pid not in ruled_out][:need]
        for rank, pid in enumerate(healthy, 1):
            chosen[pid] = {"rank": rank, "for": skipped if pid not in ids[:need] else []}
    return chosen


# ---------------------------------------------------------------------------
# Patterns on watch: candidate edges that only become 🔒 strong plays once they
# have held up over enough weeks (NFL tracking started in week 13 of 2026).
# ---------------------------------------------------------------------------
def features(values, market, line):
    """How this season's games compare with the line. values: this season, any order."""
    if len(values) < 3:
        return None
    den = max(line, 25 if "Yards" in market else 1)
    return {"ssn": round((sum(values) / len(values) - line) / den, 3),
            "hr": round(sum(v > line for v in values) / len(values), 3), "n": len(values)}


PATTERNS = [
    {"id": "rec_over_avg", "side": "over", "markets": {"Receptions"}, "test": lambda f: f["ssn"] >= 0.10,
     "label": "Receptions over when his season average is 10%+ above the line"},
    {"id": "recyds_over_hr", "side": "over", "markets": {"Receiving Yards"}, "test": lambda f: f["hr"] >= 0.5,
     "label": "Receiving yards over when he has cleared the line in half his games"},
    {"id": "under_avg", "side": "under", "markets": None, "test": lambda f: f["ssn"] <= -0.10,
     "label": "Under when his season average is 10%+ below the line"},
    {"id": "rush_under_avg", "side": "under", "markets": {"Rush Yards"}, "test": lambda f: f["ssn"] < 0,
     "label": "Rush yards under when his season average is below the line"},
]
PATTERN_MIN = {"props": 120, "weeks": 5, "pct": 58.0, "half": 55.0}


def pattern_hits(feat, market):
    return [p for p in PATTERNS if feat and (p["markets"] is None or market in p["markets"]) and p["test"](feat)]


def pattern_record(history, group_key="week"):
    """Record of each pattern's side (not Rallo's lean) on every graded prop."""
    out = []
    graded = [e for e in history.get("props", {}).values()
              if e.get("kind") != "td" and e.get("feat") and e.get("result") in ("win", "loss")
              and isinstance(e.get("actual"), (int, float)) and e["actual"] != e["line"]]
    for p in PATTERNS:
        hits = [e for e in graded if p in pattern_hits(e["feat"], e["stat"])]
        won = lambda e: (e["actual"] > e["line"]) == (p["side"] == "over")
        groups = sorted({e.get(group_key) for e in hits})
        half = groups[: len(groups) // 2], groups[len(groups) // 2:]
        rate = lambda es: round(100 * sum(map(won, es)) / len(es), 1) if es else None
        first = rate([e for e in hits if e.get(group_key) in half[0]])
        second = rate([e for e in hits if e.get(group_key) in half[1]])
        w = sum(map(won, hits))
        pct = rate(hits)
        active = bool(len(hits) >= PATTERN_MIN["props"] and len(groups) >= PATTERN_MIN["weeks"] and pct >= PATTERN_MIN["pct"]
                      and first is not None and second is not None and min(first, second) >= PATTERN_MIN["half"])
        out.append({"id": p["id"], "label": p["label"], "side": p["side"], "wins": w, "losses": len(hits) - w, "pct": pct,
                    "groups": len(groups), "first": first, "second": second, "active": active})
    return out


def apply_patterns(res, feat, market, ctx):
    active = set(ctx.get("active_patterns") or [])
    res["feat"] = feat
    for p in pattern_hits(feat, market):
        if p["id"] in active:
            res.update({"lean": p["side"], "play": True, "strong": True, "conf": round(max(res["conf"], 0.60), 3)})
            res["prob"] = round(res["conf"] if p["side"] == "over" else 1 - res["conf"], 3)
            res["reasons"] = ["Proven pattern: " + p["label"]] + res["reasons"][:3]
            break
    return res


# ---------- Late-season rest ----------
# 2015-25 final week: when the odds rated a team 25+ pts below its power rating,
# its starters produced 24% of their normal output (93% under, 64% sat).
# 10-25 pts below: ~55-60% of normal. Week before the final: only 25+ pts matters (64%).
REST_FACTOR = {"likely": 0.4, "risk": 0.75}
REST_TEXT = {"likely": "🛑 Likely resting starters: the odds rate this team far below its results in the last week",
             "risk": "⚠ Rest risk: the odds rate this team below its results late in the season"}


def rest_level(week, last_week, gap):
    """gap = research win % minus market win % for this team."""
    if gap is None:
        return None
    if week == last_week:
        return "likely" if gap >= 0.25 else "risk" if gap >= 0.10 else None
    if week == last_week - 1 and gap >= 0.25:
        return "risk"
    return None


# ---------- Who wins: market win % + team research ----------
# 14-season backtest (2012-2025, 3,856 games): the de-vigged moneyline beat a
# point-margin power rating (logloss 0.609 vs 0.651) and any blend of the two.
# So the win % starts from the odds; research explains the game and flags upsets.
WIN_K, WIN_HFA, WIN_CARRY, WIN_QB, WIN_SCALE = 0.20, 1.5, 0.67, 4.0, 0.145
UPSET_GAP = 0.10


def _ml_prob(x):
    x = num(x, None)
    if x is None or x == 0:
        return None
    return 100 / (x + 100) if x > 0 else -x / (-x + 100)


def market_home_prob(home_ml, away_ml):
    ih, ia = _ml_prob(home_ml), _ml_prob(away_ml)
    return None if not ih or not ia else ih / (ih + ia)


def _logit(p):
    p = min(max(p, 0.01), 0.99)
    return math.log(p / (1 - p))


class PowerRatings:
    """Walk-forward point-margin ratings with home field, rest and QB-change terms."""

    def __init__(self):
        self.rating, self.qb, self.qb_n, self.margins, self.season, self.active = {}, {}, {}, {}, None, set()

    def _qb_pen(self, team, qb):
        return WIN_QB if qb and self.qb.get(team) and qb != self.qb[team] and self.qb_n.get(team, 0) >= 3 else 0.0

    def predict(self, row):
        h, a = row["home_team"], row["away_team"]
        season = row.get("season")
        if season != self.season:   # new season: regress toward average
            self.rating = {t: v * WIN_CARRY for t, v in self.rating.items()}
            self.margins, self.active = {}, set()
            self.season = season
        self.active.update((h, a))
        hfa = WIN_HFA if row.get("location", "Home") == "Home" else 0.0
        rest = (num(row.get("home_rest"), 7) - num(row.get("away_rest"), 7)) * 0.15
        qb_h, qb_a = self._qb_pen(h, row.get("home_qb_id")), self._qb_pen(a, row.get("away_qb_id"))
        margin = self.rating.get(h, 0) - self.rating.get(a, 0) + hfa + rest - qb_h + qb_a
        return {"margin": margin, "prob": 1 / (1 + math.exp(-WIN_SCALE * margin)), "hfa": hfa, "rest": rest,
                "qb_home": qb_h, "qb_away": qb_a}

    def update(self, row, pred):
        h, a = row["home_team"], row["away_team"]
        res = num(row.get("result"))
        mov = max(-21, min(21, res - pred["margin"]))
        self.rating[h] = self.rating.get(h, 0) + WIN_K * mov
        self.rating[a] = self.rating.get(a, 0) - WIN_K * mov
        self.margins.setdefault(h, []).append(res)
        self.margins.setdefault(a, []).append(-res)
        for t, q in ((h, row.get("home_qb_id")), (a, row.get("away_qb_id"))):
            if q and q == self.qb.get(t):
                self.qb_n[t] = self.qb_n.get(t, 0) + 1
            elif q:
                self.qb[t], self.qb_n[t] = q, 1


def win_pct(market_home, week):
    """Win % from the odds, with the two small edges that held in both halves of the backtest."""
    if market_home is None:
        return None
    fav_home = market_home >= 0.5
    z = _logit(market_home if fav_home else 1 - market_home)
    if not fav_home:
        z += 0.03            # road favorites beat their price by ~1.2%
    if week >= 15:
        z += 0.04            # late-season favorites beat their price by ~1.5%
    p = 1 / (1 + math.exp(-z))
    return p if fav_home else 1 - p


def winner_card(row, pred, ratings, market_home, week, names):
    """One game's who-wins card: pick, win %, research % and the reasons behind it."""
    h, a = row["home_team"], row["away_team"]
    p_home = win_pct(market_home, week)
    research = pred["prob"]
    if p_home is None:
        p_home = research
    pick = h if p_home >= 0.5 else a
    p_pick = p_home if pick == h else 1 - p_home
    r_pick = research if pick == h else 1 - research
    m_pick = None if market_home is None else (market_home if pick == h else 1 - market_home)
    dog = a if pick == h else h
    order = sorted(ratings.active or ratings.rating, key=lambda t: -ratings.rating.get(t, 0))
    rank = {t: i + 1 for i, t in enumerate(order)}
    reasons, risks = [], []
    def add(side_team, text):
        (reasons if side_team == pick else risks).append(text)
    if rank.get(h) and rank.get(a):
        better = h if ratings.rating.get(h, 0) > ratings.rating.get(a, 0) else a
        gap = abs(ratings.rating.get(h, 0) - ratings.rating.get(a, 0))
        if gap >= 1.0:
            add(better, f"{names.get(better, better)} is the stronger team by results: #{rank[better]} vs #{rank[a if better == h else h]} in Rallo power ratings")
    for t in (h, a):
        last3 = ratings.margins.get(t, [])[-3:]
        if len(last3) == 3:
            d = sum(last3) / 3
            if d >= 7:
                add(t, f"{names.get(t, t)} is hot: +{d:.0f} points per game over the last 3")
            elif d <= -7:
                add(h if t == a else a, f"{names.get(t, t)} is cold: {d:.0f} points per game over the last 3")
    if pred["qb_home"]:
        add(a, f"{names.get(h, h)} has a different QB starting ({row.get('home_qb_name') or 'backup'})")
    if pred["qb_away"]:
        add(h, f"{names.get(a, a)} has a different QB starting ({row.get('away_qb_name') or 'backup'})")
    if abs(pred["rest"]) >= 0.45:
        t = h if pred["rest"] > 0 else a
        add(t, f"{names.get(t, t)} has {abs(num(row.get('home_rest'), 7) - num(row.get('away_rest'), 7)):.0f} more days of rest")
    if pred["hfa"]:
        add(h, f"{names.get(h, h)} at home")
    tag = None
    if m_pick is not None:
        gap = r_pick - m_pick
        if gap <= -UPSET_GAP:
            tag = "upset_watch"
        elif gap >= 0.05:
            tag = "research_agrees"
        if p_pick >= 0.75 and gap > -0.05:
            tag = tag or "safe"
    return {
        "pick": pick, "dog": dog, "prob": round(p_pick, 3), "home_prob": round(p_home, 3),
        "research": round(r_pick, 3), "market": None if m_pick is None else round(m_pick, 3),
        "fair": fair_odds(p_pick), "tag": tag, "reasons": reasons[:3], "risks": risks[:2],
    }


def winner_backtest(predictions):
    """Record of the pick (favorite) and of upset-watch dogs, from walk-forward predictions."""
    def pay(o):
        return o / 100 if o > 0 else 100 / -o
    picks = {"wins": 0, "losses": 0}
    upset = {"wins": 0, "losses": 0, "profit": 0.0}
    for p in predictions:
        if p["result"] == 0 or p["market"] is None:
            continue
        home_won = p["result"] > 0
        fav_home = p["market"] >= 0.5
        picks["wins" if fav_home == home_won else "losses"] += 1
        r_fav = p["research"] if fav_home else 1 - p["research"]
        m_fav = p["market"] if fav_home else 1 - p["market"]
        if r_fav - m_fav <= -UPSET_GAP:
            dog_won = fav_home != home_won
            odds = p["away_ml"] if fav_home else p["home_ml"]
            upset["wins" if dog_won else "losses"] += 1
            upset["profit"] += pay(odds) if dog_won else -1
    n = upset["wins"] + upset["losses"]
    upset["roi"] = round(upset.pop("profit") / n, 3) if n else None
    return {"picks": picks, "upset_watch": upset}


# ---------- First TD scorer ----------
# Backtest 2024-26 (775 games): team-scores-first from the implied team totals,
# player share from his last 6 team games: red-zone touches (inside the 10)
# + TDs + 0.2 x all carries/targets, compressed by ^0.8. Calibration held
# from 1% to 20% (said 10.9% -> scored 11.2%; said 20% -> 23%).
FTD_GAMES, FTD_W_OPP, FTD_POW, FTD_ALPHA, FTD_OTHER, FTD_K = 6, 0.2, 0.8, 1.0, 0.04, 0.08


def ftd_tables(pbp_rows):
    """From play-by-play: each team's games in order as {pid: [carries, targets, rz, tds]},
    player names, and each game's first TD scorer."""
    games, order = {}, []
    for r in pbp_rows:
        if r.get("season_type") not in ("REG", "POST"):
            continue
        gid = r.get("game_id")
        if gid not in games:
            games[gid] = {"home": r.get("home_team"), "away": r.get("away_team"), "date": r.get("game_date"), "plays": []}
            order.append(gid)
        games[gid]["plays"].append(r)
    team_games, names, first = {}, {}, {}
    for gid in sorted(order, key=lambda g: (games[g]["date"] or "", g)):
        g = games[gid]
        stats = {}
        for r in sorted(g["plays"], key=lambda r: num(r.get("order_sequence") or r.get("play_id"))):
            if r.get("two_point_attempt") == "1":
                continue
            if r.get("touchdown") == "1" and r.get("td_player_id") and gid not in first:
                first[gid] = {"pid": r["td_player_id"], "name": r.get("td_player_name"), "team": r.get("td_team")}
            rz = num(r.get("yardline_100"), 99) <= 10
            for idx, col, ncol in ((0, "rusher_player_id", "rusher_player_name"), (1, "receiver_player_id", "receiver_player_name")):
                pid = r.get(col)
                if pid and r.get("qb_kneel") != "1":
                    s = stats.setdefault(pid, [r.get("posteam"), [0, 0, 0, 0]])
                    s[1][idx] += 1
                    s[1][2] += rz
                    names[pid] = r.get(ncol) or names.get(pid)
            td = r.get("td_player_id")
            if r.get("touchdown") == "1" and td in stats and r.get("return_touchdown") != "1":
                stats[td][1][3] += 1
        for t in (g["home"], g["away"]):
            team_games.setdefault(t, []).append({pid: s for pid, (team, s) in stats.items() if team == t})
    return team_games, names, first, {gid: {"home": g["home"], "away": g["away"], "date": g["date"]} for gid, g in games.items()}


def ftd_team_prob(odds, home):
    """Chance this team scores the game's first TD, from the implied team totals."""
    total, spread = num((odds or {}).get("total"), 44.0), -num((odds or {}).get("home_spread"), 0.0)
    th, ta = (total + spread) / 2, (total - spread) / 2
    p_home = 1 / (1 + math.exp(-FTD_K * (th - ta)))
    return p_home if home else 1 - p_home


def ftd_shares(team_hist, allowed):
    """Each player's share of his team's first-TD chances, renormalized over the players still available."""
    agg = {}
    for gm in team_hist[-FTD_GAMES:]:
        for pid, s in gm.items():
            agg[pid] = agg.get(pid, 0.0) + s[2] + s[3] + FTD_W_OPP * (s[0] + s[1])
    agg = {pid: v ** FTD_POW for pid, v in agg.items() if v > 0 and pid in allowed}
    tot = sum(agg.values()) + FTD_ALPHA
    return {pid: v / tot for pid, v in agg.items()}, agg


def first_td(game, team_games, allowed_by_team, names, limit=8):
    """First TD card for one game: team chances and the top players on each side."""
    out = {"teams": {}, "players": []}
    for side, home in (("home", True), ("away", False)):
        team = game[side]["abbr"]
        pt = ftd_team_prob(game.get("odds"), home)
        shares, raw = ftd_shares(team_games.get(team, []), allowed_by_team.get(team, set()))
        out["teams"][team] = round(pt, 3)
        recent = team_games.get(team, [])[-FTD_GAMES:]
        for pid, sh in shares.items():
            p = pt * (1 - FTD_OTHER) * sh
            rz = sum(g.get(pid, [0, 0, 0, 0])[2] for g in recent)
            tds = sum(g.get(pid, [0, 0, 0, 0])[3] for g in recent)
            out["players"].append({"id": pid, "name": names.get(pid, pid), "team": team, "prob": round(p, 4),
                                   "fair": fair_odds(p), "rz": rz, "tds": tds, "games": len(recent)})
    out["players"].sort(key=lambda x: -x["prob"])
    out["players"] = [p for p in out["players"] if p["prob"] >= 0.01][:limit * 2]
    return out


FTD_BUCKETS = [(0.0, 0.04, "Under 4%"), (0.04, 0.08, "4-8%"), (0.08, 0.12, "8-12%"), (0.12, 1.0, "12%+")]


def ftd_calibration(history):
    """How Rallo first-TD % has held up, by bucket, over graded games."""
    rows = []
    for g in history.get("games", {}).values():
        if not g.get("actual"):
            continue
        for pid, p in g["players"].items():
            rows.append((p, pid == g["actual"]))
    out = []
    for lo, hi, label in FTD_BUCKETS:
        b = [(p, y) for p, y in rows if lo <= p < hi]
        if len(b) >= 20:
            out.append({"label": label, "said": round(100 * sum(p for p, _ in b) / len(b), 1),
                        "scored": round(100 * sum(y for _, y in b) / len(b), 1), "n": len(b)})
    top = [g for g in history.get("games", {}).values() if g.get("actual") and g["players"]]
    hits = sum(1 for g in top if max(g["players"], key=g["players"].get) == g["actual"])
    return {"buckets": out, "top_pick": {"wins": hits, "losses": len(top) - hits}}
