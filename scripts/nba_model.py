"""NBA prop research: rest / back-to-backs and Rallo projections.

Projection = per-minute production x expected minutes, adjusted for the
opponent's defense, game pace / total, rest and injured teammates. Prop history
(record / settle / summarize) is shared with the NFL model.
"""
import datetime as dt
import math

from nfl_model import norm_over, poisson_over, record_props, settle_props, summarize_props, PLAY_CONF, calibration, apply_bias, mark_play, is_play  # noqa: F401

MARKETS = {
    "Points": ("pts",), "Rebounds": ("reb",), "Assists": ("ast",), "3-PT Made": ("fg3m",),
    "Steals": ("stl",), "Blocks": ("blk",), "Turnovers": ("tov",), "Blks+Stls": ("blk", "stl"),
    "Pts+Rebs+Asts": ("pts", "reb", "ast"), "Pts+Rebs": ("pts", "reb"), "Pts+Asts": ("pts", "ast"), "Rebs+Asts": ("reb", "ast"),
}
COUNT_MARKETS = {"3-PT Made", "Steals", "Blocks", "Turnovers", "Blks+Stls"}   # Poisson
DEF_KEYS = ("pts", "reb", "ast", "fg3m")
LEAGUE_TOTAL = 228.0


def num(v, default=0.0):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def value(log, market):
    return sum(num(log.get(f)) for f in MARKETS[market])


# ---------------------------------------------------------------------------
# Rest
# ---------------------------------------------------------------------------
def team_rest(team_dates, today):
    """{team: days since last game} (0 = back-to-back). team_dates: {team: {iso dates}}."""
    out = {}
    for team, dates in team_dates.items():
        before = [d for d in dates if d < today.isoformat()]
        if before:
            out[team] = (today - dt.date.fromisoformat(max(before))).days - 1
    return out


def rest_label(days):
    if days is None:
        return None
    if days <= 0:
        return "B2B"
    if days >= 3:
        return f"{days} days rest"
    return f"{days} day{'s' if days != 1 else ''} rest"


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


def spread_size(details):
    """'TOR -1.5' -> 1.5; 'EVEN' / None -> None."""
    if details is None:
        return None
    try:
        return abs(float(str(details).split()[-1]))
    except ValueError:
        return None


def project(player, market, line, ctx):
    """ctx: {"opp", "defense", "league_def", "pace": (team, opp), "league_pace",
             "total", "rest": days, "opp_rest": days}"""
    if market not in MARKETS:
        return None
    logs = sorted(player.get("logs") or [], key=lambda g: g.get("d", ""), reverse=True)
    mins_all = sorted(num(g.get("min")) for g in logs if num(g.get("min")) > 0)
    if not mins_all:
        return None
    median_min = mins_all[len(mins_all) // 2]
    role = [g for g in logs if num(g.get("min")) >= max(12, 0.6 * median_min)]
    if len(role) < 3:
        return None
    reasons = []

    # 1) Per-minute rate (last 10 weighted with the season) x expected minutes
    def rate(games):
        m = sum(num(g.get("min")) for g in games)
        return sum(value(g, market) for g in games) / m if m else None
    r10, rall = rate(role[:10]), rate(role)
    per_min = 0.6 * r10 + 0.4 * rall
    exp_min = 0.6 * _avg([num(g.get("min")) for g in role[:5]]) + 0.4 * _avg([num(g.get("min")) for g in role[:15]])
    vals = [value(g, market) for g in role]
    l10, season = _avg(vals[:10]), _avg(vals)
    if season and len(vals) >= 8 and abs(l10 - season) / max(season, 1) >= 0.15:
        reasons.append(("Trending up" if l10 > season else "Trending down") + f": {l10:.1f} last 10 vs {season:.1f} season")

    # 2) Teammates out: minutes and usage go up; blend toward games without them
    proj = per_min * exp_min
    for t in player.get("teammates_out") or []:
        missed = set(t.get("games") or [])
        without = [value(g, market) for g in role if g.get("g") in missed]
        if len(without) >= 2:
            w = min(0.5, len(without) / 6)
            new = proj * (1 - w) + _avg(without) * w
            if abs(new - proj) / max(proj, 1) >= 0.05:
                reasons.append(f"Without {t['name']}: {_avg(without):.1f} in {len(without)} games")
            proj = new

    # 3) Opponent defense, per component, weighted by how much each makes up
    d = (ctx.get("defense") or {}).get(ctx.get("opp")) or {}
    lg = ctx.get("league_def") or {}
    comps = [k for k in MARKETS[market] if k in DEF_KEYS]
    if d and comps:
        parts = []
        for k in comps:
            if d.get(k) and lg.get(k):
                share = (_avg([num(g.get(k)) for g in role[:15]]) or 0) + 0.01
                parts.append((d[k]["pg"] / lg[k], share, d[k].get("rank"), k))
        if parts:
            raw = sum(x * s for x, s, _, _ in parts) / sum(s for _, s, _, _ in parts)
            weight = min(1.0, d.get("games", 0) / 15) * 0.5
            mf = max(0.9, min(1.1, 1 + (raw - 1) * weight))
            proj *= mf
            main = max(parts, key=lambda x: x[1])
            if main[2] and (main[2] <= 6 or main[2] >= 25):
                label = "Tough" if main[2] <= 6 else "Soft"
                reasons.append(f"{label} matchup: {ctx['opp']} allows {d[main[3]]['pg']} {main[3].replace('fg3m', '3PM')} (rank {main[2]}/30)")

    # 4) Game environment: posted total, else both teams' pace
    total = ctx.get("total")
    if total:
        ef = max(0.94, min(1.06, (num(total) / LEAGUE_TOTAL) ** 0.6))
        proj *= ef
        if num(total) >= 236 or num(total) <= 218:
            reasons.append(f"Game total {num(total):g} ({'high' if num(total) >= 236 else 'low'})")
    else:
        pace, lp = ctx.get("pace") or (None, None), ctx.get("league_pace")
        if pace[0] and pace[1] and lp:
            ef = max(0.95, min(1.05, ((pace[0] + pace[1]) / 2) / lp))
            proj *= ef

    # 5) Rest: legs on a back-to-back, fresh legs after 3+ days
    rest = ctx.get("rest")
    if rest is not None and rest <= 0:
        proj *= 0.965
        reasons.append("Back-to-back: second night")
    elif rest is not None and rest >= 3:
        proj *= 1.01
    # 6) Blowout risk: big spreads mean starters sit more of the 4th quarter
    spread = spread_size(ctx.get("spread"))
    if spread and spread >= 10:
        bf = 0.95 if spread >= 13 else 0.97
        proj *= bf
        exp_min *= bf
        reasons.append(f"Blowout risk: {spread:g}-point spread, fewer 4th-quarter minutes")
    opp_rest = ctx.get("opp_rest")
    if opp_rest is not None and opp_rest <= 0 and (rest is None or rest > 0):
        proj *= 1.015
        reasons.append(f"{ctx['opp']} on a back-to-back")

    # Thin samples lean on the posted line
    sample = len(role)
    proj = line + (proj - line) * sample / (sample + 4)
    proj = apply_bias(proj, market, ctx, reasons)

    if market in COUNT_MARKETS:
        p = poisson_over(line, proj)
    else:
        sd = max(_sd(vals[:20]) or 0, proj * 0.22, 1.0)
        p = norm_over(line, proj, sd)
    p = 0.5 + (p - 0.5) * 0.6
    p = max(0.30, min(0.70, p))
    res = mark_play({"proj": round(proj, 1), "prob": round(p, 3), "lean": "over" if p >= 0.5 else "under",
                     "conf": round(max(p, 1 - p), 3), "edge": round(proj - line, 1), "min": round(exp_min, 1),
                     "reasons": reasons[:4]}, line, market, ctx)
    return strong_under(res, logs, market, line)


# Steals, threes and blocks: when the season average sits 10%+ under the line,
# the under hit 61-67% in every quarter of the 2026-27 season so far (356 props).
# The lines are low (0.5-2.5), so one good night inflates them.
STRONG_MARKETS = {"3-PT Made", "Steals", "Blocks", "Blks+Stls"}
STRONG_GAP = 0.90
STRONG_HIT = 0.62


def strong_under(res, logs, market, line):
    if market not in STRONG_MARKETS:
        return res
    played = [value(g, market) for g in logs if num(g.get("min")) >= 10]
    if len(played) < 8:
        return res
    avg = sum(played) / len(played)
    if avg > STRONG_GAP * line:
        return res
    res.update({"lean": "under", "prob": round(min(res["prob"], 1 - STRONG_HIT), 3), "conf": round(max(res["conf"], STRONG_HIT), 3),
                "play": True, "strong": True})
    res["reasons"] = [f"Season average {avg:.2f} vs line {line:g}: unders like this hit about 64% this season"] + res["reasons"][:3]
    return res


# ---------------------------------------------------------------------------
# First basket (first made field goal of the game)
# Backtest, 335 games this season: every first field goal was by a starter; the
# tip winner's team scored first 60.5% of the time; within a team, shot volume
# helps only a little (sqrt of FGA beat equal shares; full FGA or past first
# baskets did worse). Said 7.6/10.0/11.8/14.0% -> scored 8.8/9.0/11.6/14.1%.
# ---------------------------------------------------------------------------
def _fair(p):
    return round(-100 * p / (1 - p)) if p >= 0.5 else round(100 * (1 - p) / p)


def first_basket_inputs(cache_games):
    """Jump-ball records per player and how often the tip winner scores first."""
    jumps, jumper_count, tip = {}, {}, [0, 0]
    for g in cache_games.values():
        f = g.get("first") or {}
        t = f.get("tip") or {}
        if not t.get("team") or len(t.get("jumpers") or []) != 2:
            continue
        team_of = {r["pid"]: r["team"] for r in g["rows"]}
        for pid in t["jumpers"]:
            team = team_of.get(pid)
            if team:
                w, j = jumps.get(pid, (0, 0))
                jumps[pid] = (w + (team == t["team"]), j + 1)
                jumper_count.setdefault(team, {})[pid] = jumper_count.get(team, {}).get(pid, 0) + 1
        if (f.get("fg") or {}).get("team"):
            tip[1] += 1
            tip[0] += f["fg"]["team"] == t["team"]
    return {"jumps": jumps, "jumper_count": jumper_count, "q": (tip[0] + 30) / (tip[1] + 50)}


def first_basket(home, away, starters, inputs, names):
    """starters: {team: [player dicts with id, logs]}. Returns a game card or None."""
    if any(len(starters.get(t) or []) < 5 for t in (home, away)):
        return None
    jumps, q = inputs["jumps"], inputs["q"]
    jumper, rate = {}, {}
    for t in (home, away):
        counts = inputs["jumper_count"].get(t, {})
        pid = max((p["id"] for p in starters[t][:5]), key=lambda x: (counts.get(x, 0), jumps.get(x, (0, 0))[1]))
        w, j = jumps.get(pid, (0, 0))
        jumper[t], rate[t] = pid, (w + 3) / (j + 6)
    out = {"teams": {}, "players": []}
    for t, o in ((home, away), (away, home)):
        p_tip = rate[t] / (rate[t] + rate[o])
        p_team = p_tip * q + (1 - p_tip) * (1 - q)
        w, j = jumps.get(jumper[t], (0, 0))
        out["teams"][t] = {"tip": round(p_tip, 3), "first": round(p_team, 3), "jumper": names.get(jumper[t]),
                           "jumper_record": f"{w}-{j - w}"}
        weights = {}
        for p in starters[t][:5]:
            fga = [num(g.get("fga")) for g in (p.get("logs") or [])[:10]]
            weights[p["id"]] = ((sum(fga) / len(fga)) if fga else 8.0) ** 0.5
        total = sum(weights.values())
        for p in starters[t][:5]:
            prob = p_team * weights[p["id"]] / total
            out["players"].append({"id": p["id"], "name": p.get("name"), "team": t, "prob": round(prob, 4), "fair": _fair(prob),
                                   "fga": round(weights[p["id"]] ** 2, 1)})
    out["players"].sort(key=lambda x: -x["prob"])
    return out


FB_BUCKETS = (("Under 9%", 0, 0.09), ("9-11%", 0.09, 0.11), ("11-13%", 0.11, 0.13), ("13%+", 0.13, 1))


def first_basket_calibration(history):
    out = []
    graded = [e for e in history.get("picks", {}).values() if e.get("result") in ("hit", "miss")]
    for label, lo, hi in FB_BUCKETS:
        b = [e for e in graded if lo <= e["prob"] < hi]
        if b:
            out.append({"label": label, "n": len(b), "said": round(100 * sum(e["prob"] for e in b) / len(b), 1),
                        "scored": round(100 * sum(e["result"] == "hit" for e in b) / len(b), 1)})
    return out
