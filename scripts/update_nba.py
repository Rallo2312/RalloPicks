"""Build data/nba.json for the NBA Projections table and Player Lab.

Sources (all public, no key):
- ESPN scoreboard + box scores: game logs and who started each game.
- ESPN injury report: players ruled out or doubtful.
- PrizePicks NBA projections: today's standard lines.

Box scores are cached in data/nba-boxscores.json so each run only fetches
games it has not seen before.
"""
import datetime as dt
import json
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

OUT = Path("data/nba.json")
CACHE = Path("data/nba-boxscores.json")
ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba"
PRIZEPICKS = "https://partner-api.prizepicks.com/projections"
PRIZEPICKS_NBA = 7
EASTERN = ZoneInfo("America/New_York")
SEASON_START = dt.date(2026, 10, 20)   # 2026-27 regular season
MAX_LOGS = 30                          # most recent games kept per player
RULED_OUT = re.compile(r"\b(out|doubtful|suspended)\b", re.I)

STAT_LABELS = {"MIN": "min", "PTS": "pts", "REB": "reb", "AST": "ast", "STL": "stl", "BLK": "blk", "TO": "tov", "3PT": "fg3m", "OREB": "oreb"}
# Attempts come from "made-attempted" cells: "8-15" -> 15.
ATTEMPT_LABELS = {"FG": "fga", "3PT": "fg3a", "FT": "fta"}
LOG_KEYS = list(STAT_LABELS.values()) + list(ATTEMPT_LABELS.values())
CACHE_VERSION = 2                      # bump to refetch every box score
PROP_ALIASES = {
    "points": "Points", "rebounds": "Rebounds", "assists": "Assists",
    "ptsrebsasts": "Pts+Rebs+Asts", "pointsreboundsassists": "Pts+Rebs+Asts", "pra": "Pts+Rebs+Asts",
    "ptsrebs": "Pts+Rebs", "pointsrebounds": "Pts+Rebs",
    "ptsasts": "Pts+Asts", "pointsassists": "Pts+Asts",
    "rebsasts": "Rebs+Asts", "reboundsassists": "Rebs+Asts",
    "3ptmade": "3-PT Made", "3pointersmade": "3-PT Made", "threepointersmade": "3-PT Made", "3ptm": "3-PT Made",
    "blockedshots": "Blocks", "blocks": "Blocks", "steals": "Steals",
    "blksstls": "Blks+Stls", "blocksandsteals": "Blks+Stls", "stealsblocks": "Blks+Stls", "blockssteals": "Blks+Stls",
    "fantasypoints": "Fantasy Score", "3pointers": "3-PT Made",
    "turnovers": "Turnovers", "fantasyscore": "Fantasy Score",
}


def get_json(url, params=None, timeout=30):
    if params:
        url = f"{url}?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
        "Accept": "application/json,text/plain,*/*",
    })
    for attempt in range(3):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.load(response)
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt == 2:
                raise
            print(f"Retrying {url}: {error}")
            time.sleep(2 * (attempt + 1))


def normalized(value):
    text = unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode().lower()
    text = re.sub(r"\b(jr|sr|ii|iii|iv)\b", "", text)
    return re.sub(r"[^a-z0-9]", "", text)


def stat_number(label, raw):
    raw = str(raw or "").strip()
    if label == "3PT":           # "3-7" -> 3 made
        raw = raw.split("-")[0]
    try:
        return float(raw)
    except ValueError:
        return 0.0


def eastern_date(iso):
    return dt.datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(EASTERN).date()


def scoreboard(day):
    return get_json(f"{ESPN}/scoreboard", {"dates": day.strftime("%Y%m%d"), "limit": 50}).get("events", [])


def game_teams(event):
    comps = (event.get("competitions") or [{}])[0].get("competitors", [])
    out = {}
    for c in comps:
        team = c.get("team", {})
        out[c.get("homeAway")] = {"id": str(team.get("id")), "abbr": team.get("abbreviation"), "name": team.get("displayName")}
    return out


def parse_box(event, summary):
    """One compact row per player who played."""
    teams = game_teams(event)
    by_id = {t["id"]: (side, t) for side, t in teams.items()}
    rows = []
    for side_block in summary.get("boxscore", {}).get("players", []):
        team_id = str(side_block.get("team", {}).get("id"))
        side, team = by_id.get(team_id, (None, {}))
        if not side:
            continue
        opp = teams["away" if side == "home" else "home"]
        for group in side_block.get("statistics", []):
            labels = group.get("labels") or group.get("names") or []
            for a in group.get("athletes", []):
                stats = a.get("stats") or []
                if a.get("didNotPlay") or not stats:
                    continue
                ath = a.get("athlete", {})
                row = {
                    "pid": str(ath.get("id")), "name": ath.get("displayName"),
                    "pos": (ath.get("position") or {}).get("abbreviation"),
                    "headshot": (ath.get("headshot") or {}).get("href"),
                    "team": team.get("abbr"), "o": opp.get("abbr"), "h": side == "home",
                    "s": bool(a.get("starter")),
                }
                for label, key in STAT_LABELS.items():
                    if label in labels and labels.index(label) < len(stats):
                        row[key] = stat_number(label, stats[labels.index(label)])
                for label, key in ATTEMPT_LABELS.items():
                    if label in labels and labels.index(label) < len(stats):
                        row[key] = stat_number("ATT", str(stats[labels.index(label)]).split("-")[-1])
                if row.get("min", 0) > 0:
                    rows.append(row)
    return rows


FIRST_VERSION = 2   # bump to re-read every game's opening plays


def parse_first(event, summary, rows):
    """Opening tip and first field goal from ESPN play-by-play.
    {"tip": {"jumpers": [pid, pid], "team": abbr that won it}, "fg": {"pid", "team"}, "pts": {...}}"""
    teams = game_teams(event)
    abbr_of = {t["id"]: t.get("abbr") for t in teams.values()}
    team_of_pid = {r["pid"]: r["team"] for r in rows}
    team_of_name = {normalized(r["name"]): r["team"] for r in rows}
    out = {"v": FIRST_VERSION}
    for play in summary.get("plays") or []:
        kind = ((play.get("type") or {}).get("text") or "").lower()
        ids = [str((x.get("athlete") or {}).get("id")) for x in play.get("participants") or [] if (x.get("athlete") or {}).get("id")]
        if "tip" not in out and kind.replace(" ", "") == "jumpball":
            text = play.get("text") or ""
            m = re.search(r"\(([^)]+?) gains possession\)", text)
            winner = team_of_name.get(normalized(m.group(1))) if m else None
            out["tip"] = {"jumpers": ids[:2], "team": winner}
        if play.get("scoringPlay"):
            team = abbr_of.get(str((play.get("team") or {}).get("id"))) or (team_of_pid.get(ids[0]) if ids else None)
            hit = {"pid": ids[0] if ids else None, "team": team}
            out.setdefault("pts", hit)
            if (play.get("scoreValue") or 0) >= 2 or "free throw" not in kind:
                out["fg"] = hit
                break
    return out


now = dt.datetime.now(dt.timezone.utc)
today = now.astimezone(EASTERN).date()
cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}
if cache.get("version") != CACHE_VERSION:      # new fields: fetch every box score again
    cache = {"version": CACHE_VERSION, "games": {}, "dates_done": []}
dates_done = set(cache.get("dates_done", []))

# 1) Completed games -> box score cache (only new dates/games).
day, fetched = SEASON_START, 0
while day < today:
    key = day.isoformat()
    if key not in dates_done:
        try:
            events = scoreboard(day)
            all_final = True
            for event in events:
                status = event.get("status", {}).get("type", {})
                if not status.get("completed"):
                    all_final = False
                    continue
                if event["id"] in cache["games"]:
                    continue
                summary = get_json(f"{ESPN}/summary", {"event": event["id"]})
                rows = parse_box(event, summary)
                cache["games"][event["id"]] = {"date": key, "rows": rows, "first": parse_first(event, summary, rows)}
                fetched += 1
                time.sleep(0.15)
            if all_final:
                dates_done.add(key)
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            print(f"Skipping {key}: {error}")
    day += dt.timedelta(days=1)
# Backfill tip / first basket for games cached before we tracked them (a batch per run).
missing = sorted((gid for gid, g in cache["games"].items() if (g.get("first") or {}).get("v") != FIRST_VERSION), key=lambda gid: cache["games"][gid]["date"], reverse=True)
filled = 0
for gid in missing[:250]:
    try:
        summary = get_json(f"{ESPN}/summary", {"event": gid})
        event = {"competitions": (summary.get("header") or {}).get("competitions") or []}
        cache["games"][gid]["first"] = parse_first(event, summary, cache["games"][gid]["rows"])
        filled += 1
        if filled == 1:
            print("First-basket probe:", gid, cache["games"][gid]["first"],
                  [(p.get("type", {}).get("text"), p.get("text"), p.get("scoringPlay"), p.get("scoreValue")) for p in (summary.get("plays") or [])[:4]])
        time.sleep(0.15)
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        print(f"First-basket backfill {gid}: {error}")
        break
print(f"First basket: backfilled {filled}, {len(missing) - filled} games still to fill")
cache["dates_done"] = sorted(dates_done)
print(f"Box scores: fetched {fetched} new, {len(cache['games'])} cached")

# 2) Player game logs from the cache, newest first.
players = {}
for game_id, game in cache["games"].items():
    for r in game["rows"]:
        p = players.setdefault(r["pid"], {"id": r["pid"], "name": r["name"], "pos": r.get("pos"), "headshot": r.get("headshot"), "logs": []})
        p["logs"].append({"d": game["date"], "g": game_id, "team": r["team"], "o": r["o"], "h": r["h"], "s": r["s"],
                          **{k: r.get(k, 0) for k in LOG_KEYS}})
for p in players.values():
    p["logs"].sort(key=lambda g: g["d"], reverse=True)
    latest = p["logs"][0]
    p["team"] = latest["team"]           # current team = team in most recent game
    p["last_game"] = latest["d"]
    p["logs"] = p["logs"][:MAX_LOGS]

# 3) Injury report.
injuries = {}
try:
    for team in get_json(f"{ESPN}/injuries").get("injuries", []):
        for item in team.get("injuries", []):
            ath = item.get("athlete", {})
            name = ath.get("displayName")
            if name:
                injuries[normalized(name)] = str(item.get("status") or item.get("type", {}).get("description") or "")
    injury_status = "available"
except (urllib.error.URLError, TimeoutError, ValueError) as error:
    injury_status = "unavailable"
    print(f"Injuries unavailable: {error}")

# 4) Today's games and starters.
#    Tipped-off games: starters from the live box score (confirmed).
#    Not started: who started the team's last game, minus out/doubtful (projected).
games = []
try:
    todays = scoreboard(today)
except (urllib.error.URLError, TimeoutError, ValueError):
    todays = []
team_last_game = {}
for game_id, game in cache["games"].items():
    for r in game["rows"]:
        if game["date"] >= team_last_game.get(r["team"], ("", None))[0]:
            team_last_game[r["team"]] = (game["date"], game_id)

starters = {}   # player id -> {"confirmed": bool}
for event in todays:
    state = event.get("status", {}).get("type", {}).get("state", "pre")
    teams = game_teams(event)
    odds = ((event.get("competitions") or [{}])[0].get("odds") or [{}])[0]
    games.append({"id": event["id"], "date": event.get("date"), "state": state,
                  "home": teams.get("home"), "away": teams.get("away"),
                  "short_name": event.get("shortName"),
                  "total": odds.get("overUnder"), "spread": odds.get("details")})
    if state != "pre":
        try:
            for r in parse_box(event, get_json(f"{ESPN}/summary", {"event": event["id"]})):
                if r["s"]:
                    starters[r["pid"]] = {"confirmed": True}
                    players.setdefault(r["pid"], {"id": r["pid"], "name": r["name"], "pos": r.get("pos"), "headshot": r.get("headshot"), "logs": [], "team": r["team"]})
            continue
        except (urllib.error.URLError, TimeoutError, ValueError):
            pass
    for side in ("home", "away"):
        abbr = (teams.get(side) or {}).get("abbr")
        last = team_last_game.get(abbr)
        if not last:
            continue
        for r in cache["games"][last[1]]["rows"]:
            if r["team"] == abbr and r["s"] and players.get(r["pid"], {}).get("team") == abbr \
                    and not RULED_OUT.search(injuries.get(normalized(r["name"]), "")):
                starters[r["pid"]] = {"confirmed": False}

# 5) PrizePicks lines.
feed = {"status": "unavailable", "projection_count": 0, "line_count": 0}
by_name = {normalized(p["name"]): p for p in players.values()}
try:
    pp = get_json(PRIZEPICKS, {"league_id": PRIZEPICKS_NBA, "per_page": 1000, "single_stat": "true"})
    feed["status"] = "available"
    pp_players = {i.get("id"): i.get("attributes", {}) for i in pp.get("included", []) if i.get("type") in ("new_player", "player")}
    for proj in pp.get("data", []):
        attrs = proj.get("attributes", {})
        if attrs.get("status") not in (None, "", "pre_game") or attrs.get("odds_type") not in (None, "", "standard"):
            continue
        ref = (proj.get("relationships", {}).get("new_player", {}) or {}).get("data") or {}
        who = pp_players.get(ref.get("id"), {})
        player = by_name.get(normalized(who.get("display_name") or who.get("name")))
        stat = PROP_ALIASES.get(normalized(attrs.get("stat_display_name") or attrs.get("stat_type")))
        if player and stat and attrs.get("line_score") is not None:
            player.setdefault("lines", {})[stat] = float(attrs["line_score"])
    feed["projection_count"] = len(pp.get("data", []))
    feed["line_count"] = sum(len(p.get("lines", {})) for p in players.values())
except (urllib.error.URLError, TimeoutError, ValueError) as error:
    feed["error"] = type(error).__name__
print(f"PrizePicks NBA: {feed}")

# 5a) Underdog lines (same market names as PrizePicks). Stored in p["ud_lines"].
from underdog import fetch_lines as fetch_underdog_lines

ud_feed, ud_rows = fetch_underdog_lines("NBA")
for name, display, line in ud_rows:
    player = by_name.get(normalized(name))
    stat = PROP_ALIASES.get(normalized(display))
    if player and stat:
        player.setdefault("ud_lines", {})[stat] = line
ud_feed["matched_lines"] = sum(len(p.get("ud_lines", {})) for p in players.values())
print(f"Underdog NBA: {ud_feed}")

# 5b) Team defense: what each team allows per game, from the box score cache.
#     Rank 1 = fewest allowed (toughest matchup), last = most allowed.
DEF_STATS = ("pts", "reb", "ast", "fg3m")
allowed = {}
for game in cache["games"].values():
    per_team = {}
    for r in game["rows"]:
        tot = per_team.setdefault(r["o"], {k: 0.0 for k in DEF_STATS})   # r["o"] is the defending team
        for k in DEF_STATS:
            tot[k] += r.get(k, 0) or 0
    for team, tot in per_team.items():
        if team:
            allowed.setdefault(team, []).append(tot)
defense = {}
for team, games_allowed in allowed.items():
    defense[team] = {"games": len(games_allowed),
                     **{k: {"pg": round(sum(g[k] for g in games_allowed) / len(games_allowed), 1)} for k in DEF_STATS}}
for k in DEF_STATS:
    for i, team in enumerate(sorted(defense, key=lambda t: defense[t][k]["pg"]), 1):
        defense[team][k]["rank"] = i

# 5c) Pace: possessions per game = FGA + 0.44*FTA - OREB + TOV, summed per team.
#     pace_rank 1 = fastest.
poss = {}
for game in cache["games"].values():
    per_team = {}
    for r in game["rows"]:
        per_team[r["team"]] = per_team.get(r["team"], 0) + r.get("fga", 0) + .44 * r.get("fta", 0) - r.get("oreb", 0) + r.get("tov", 0)
    for team, value in per_team.items():
        poss.setdefault(team, []).append(value)
for team, values in poss.items():
    if team in defense:
        defense[team]["pace"] = round(sum(values) / len(values), 1)
for i, team in enumerate(sorted((t for t in defense if defense[t].get("pace")), key=lambda t: -defense[t]["pace"]), 1):
    defense[team]["pace_rank"] = i

# 5d) Injury boost: key teammates (24+ minutes a game) who are out or doubtful
#     today, and the team's games they missed while on the team.
team_games = {}
appear = {}     # pid -> {team: {game ids}}
minutes = {}
for game_id, game in cache["games"].items():
    for r in game["rows"]:
        team_games.setdefault(r["team"], {})[game_id] = game["date"]
        appear.setdefault(r["pid"], {}).setdefault(r["team"], set()).add(game_id)
        minutes.setdefault((r["pid"], r["team"]), []).append(r.get("min", 0))
teammates_out = {}
for p in players.values():
    status = injuries.get(normalized(p["name"]), "")
    team = p.get("team")
    if not RULED_OUT.search(status) or not team:
        continue
    mins = minutes.get((p["id"], team), [])
    if not mins or sum(mins) / len(mins) < 24:
        continue
    played = appear.get(p["id"], {}).get(team, set())
    first = min(team_games[team][g] for g in played)
    missed = sorted((g for g, d in team_games.get(team, {}).items() if d > first and g not in played),
                    key=lambda g: team_games[team][g])
    if missed:
        teammates_out.setdefault(team, []).append({"id": p["id"], "name": p["name"], "status": status, "games": missed})
print(f"Teammates out with missed games: {sum(len(v) for v in teammates_out.values())}")

# 6) Output: players with a game in the last 21 days, plus today's starters.
cutoff = (today - dt.timedelta(days=21)).isoformat()
out_players = []
for p in players.values():
    start = starters.get(p["id"])
    if not start and p.get("last_game", "") < cutoff:
        continue
    p["starter_today"] = bool(start)
    p["starter_confirmed"] = bool(start and start["confirmed"])
    p["injury"] = injuries.get(normalized(p["name"])) or None
    p.setdefault("lines", {})
    p.setdefault("ud_lines", {})
    out_players.append(p)
for p in out_players:
    p["teammates_out"] = [t for t in teammates_out.get(p.get("team"), []) if t["id"] != p["id"]]

# 6b) Rest days, Rallo projections and the graded prop history.
import nba_model

team_dates = {team: set(dates.values()) for team, dates in team_games.items()}
rest = nba_model.team_rest(team_dates, today)
league_def = {k: round(sum(d[k]["pg"] for d in defense.values()) / len(defense), 1) for k in DEF_STATS} if defense else {}
paces = [d["pace"] for d in defense.values() if d.get("pace")]
league_pace = sum(paces) / len(paces) if paces else None
game_for = {}
for g in games:
    for side, other in (("home", "away"), ("away", "home")):
        abbr = (g.get(side) or {}).get("abbr")
        if abbr:
            game_for[abbr] = (g, (g.get(other) or {}).get("abbr"))
for team, (g, opp) in game_for.items():
    g.setdefault("rest", {})[team] = rest.get(team)

# Line movement for today's slate (history resets each morning, Eastern).
from line_history import update_line_history

previous_output = json.loads(OUT.read_text()) if OUT.exists() else {}
day_start = dt.datetime.combine(today, dt.time(4), EASTERN)
update_line_history(
    out_players, previous_output.get("players", []), now,
    current=lambda p: {**{f"PrizePicks|{m}": v for m, v in p["lines"].items()}, **{f"Underdog|{m}": v for m, v in p["ud_lines"].items()}},
    keep=now - day_start,
)

import book_props
book_odds = book_props.refresh("nba", Path("data/book-props-nba.json"), now, dt.timedelta(hours=30))

history_path = Path("data/nba-prop-history.json")
prop_history = json.loads(history_path.read_text()) if history_path.exists() else {"props": {}}
calib = nba_model.calibration(prop_history)
snapshot = []
for p in out_players:
    found = game_for.get(p.get("team"))
    # Starters, plus bench players with a posted line who aren't ruled out.
    has_line = bool(p.get("lines") or p.get("ud_lines"))
    if not found or not (p.get("starter_today") or (has_line and not RULED_OUT.search(p.get("injury") or ""))):
        continue
    g, opp = found
    if g.get("state") == "post":
        continue
    ctx = {"opp": opp, "defense": defense, "league_def": league_def, "total": g.get("total"),
           "pace": ((defense.get(p["team"]) or {}).get("pace"), (defense.get(opp) or {}).get("pace")), "league_pace": league_pace,
           "rest": rest.get(p["team"]), "opp_rest": rest.get(opp), "spread": g.get("spread"), "calib": calib}
    p["rallo"] = {}
    for book, lines in (("PrizePicks", p.get("lines") or {}), ("Underdog", p.get("ud_lines") or {})):
        for market, line in lines.items():
            res = nba_model.project(p, market, float(line), ctx)
            if not res:
                continue
            res = book_props.apply_books(res, book_props.consensus(book_props.lookup(book_odds, p["name"], market), float(line), market))
            res = book_props.tag_move(res, (p.get("line_moves") or {}).get(f"{book}|{market}"))
            p["rallo"][f"{book}|{market}"] = res
            snapshot.append({
                "key": f"{today.isoformat()}|{p['id']}|{market}|{book}", "day": today.isoformat(), "g": g["id"],
                "game_start": dt.datetime.fromisoformat(g["date"].replace("Z", "+00:00")).isoformat(),
                "id": p["id"], "name": p["name"], "team": p["team"], "opp": opp, "stat": market, "book": book,
                "line": float(line), "proj": res["proj"], "prob": res["prob"], "lean": res["lean"], "conf": res["conf"], "play": res["play"], "raw": res["raw"], "strong": bool(res.get("strong")),
                "bk": (res.get("books") or {}).get("ours"), "mv": (1 if res["move"]["ours"] else -1) if res.get("move") else 0,
            })
nba_model.record_props(prop_history, snapshot, now.isoformat())


def nba_actual(entry):
    game = cache["games"].get(entry.get("g"))
    if not game:
        return None
    row = next((r for r in game["rows"] if r["pid"] == entry["id"]), None)
    if row is None:
        return "dnp"
    return round(nba_model.value(row, entry["stat"]), 1)


nba_model.settle_props(prop_history, nba_actual, now.isoformat())
season_start_iso = SEASON_START.isoformat()
prop_history["props"] = {k: v for k, v in prop_history["props"].items() if v.get("day", "") >= season_start_iso}
history_path.write_text(json.dumps(prop_history, indent=1), encoding="utf-8")
prop_record = nba_model.summarize_props(prop_history, group_key="day")
last_day = (prop_record.get("last") or {}).get("label")
recent_plays = sorted((e for e in prop_history["props"].values()
                       if e.get("day") == last_day and e.get("result") in ("win", "loss", "push") and nba_model.is_play(e)),
                      key=lambda e: -e["conf"])[:40]
print(f"Rallo NBA props: {len(snapshot)} leans; record {prop_record['all']} plays {prop_record['plays']}; rest {rest}")

# 6c) First basket: tip-off odds + shot volume for today's projected starters.
fb_inputs = nba_model.first_basket_inputs(cache["games"])
fb_names = {p["id"]: p["name"] for p in out_players}
fb_path = Path("data/nba-fb-history.json")
fb_history = json.loads(fb_path.read_text()) if fb_path.exists() else {"picks": {}}
first_basket = []
for g in games:
    home, away = (g.get("home") or {}).get("abbr"), (g.get("away") or {}).get("abbr")
    if g.get("state") != "pre" or not home or not away:
        continue
    starters_by_team = {t: [p for p in out_players if p.get("team") == t and p.get("starter_today")] for t in (home, away)}
    card = nba_model.first_basket(home, away, starters_by_team, fb_inputs, fb_names)
    if not card:
        continue
    first_basket.append({"id": g["id"], "date": g.get("date"), "label": f"{away} @ {home}", "home": home, "away": away, **card})
    for pl in card["players"]:
        key = f"{today.isoformat()}|{g['id']}|{pl['id']}"
        old = fb_history["picks"].get(key)
        if old and old.get("game_start", "") <= now.isoformat():
            continue          # frozen at tip-off
        fb_history["picks"][key] = {"g": g["id"], "pid": pl["id"], "name": pl["name"], "team": pl["team"], "prob": pl["prob"],
                                    "game_start": g.get("date") or "", "day": today.isoformat()}
for e in fb_history["picks"].values():
    if e.get("result"):
        continue
    fg = ((cache["games"].get(e["g"]) or {}).get("first") or {}).get("fg") or {}
    if fg.get("pid"):
        e["result"] = "hit" if fg["pid"] == e["pid"] else "miss"
fb_history["picks"] = {k: v for k, v in fb_history["picks"].items() if v.get("day", "") >= SEASON_START.isoformat()}
fb_path.write_text(json.dumps(fb_history, indent=1), encoding="utf-8")
fb_calibration = nba_model.first_basket_calibration(fb_history)
print(f"First basket: {len(first_basket)} games, tip-winner-scores-first {fb_inputs['q']:.3f}, calibration {fb_calibration}")

out_players.sort(key=lambda p: (not p["starter_today"], p.get("team") or "", p["name"] or ""))

OUT.write_text(json.dumps({
    "updated_at": now.isoformat(), "date": today.isoformat(), "season": "2026-27",
    "first_basket": {"games": first_basket, "calibration": fb_calibration, "tip_scores_first": round(fb_inputs["q"], 3)},
    "games": games, "defense": defense, "teams_ranked": len(defense), "prizepicks_feed": feed, "underdog_feed": ud_feed, "injury_feed": injury_status,
    "starters": len(starters), "league_def": league_def, "prop_record": prop_record,
    "recent_plays": [{k: e.get(k) for k in ("name", "team", "opp", "stat", "book", "line", "lean", "conf", "proj", "actual", "result")} for e in recent_plays],
    "players": out_players,
}, separators=(",", ":")), encoding="utf-8")
CACHE.write_text(json.dumps(cache, separators=(",", ":")), encoding="utf-8")
print(f"Wrote {OUT}: {len(games)} games today, {len(starters)} starters, {len(out_players)} players")
