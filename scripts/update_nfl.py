import datetime as dt
import csv
import gzip
import io
import json
import os
import re
import urllib.parse
import urllib.error
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

import nfl_model


OUT = Path("data/nfl.json")
OUT.parent.mkdir(parents=True, exist_ok=True)
ESPN_SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard"
ESPN_STANDINGS = "https://site.api.espn.com/apis/v2/sports/football/nfl/standings"
ODDS = "https://api.the-odds-api.com/v4/sports/americanfootball_nfl/odds/"
NFLVERSE_GAMES = "https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv"
NFLVERSE_DEPTH_CHARTS = (
    "https://github.com/nflverse/nflverse-data/releases/download/depth_charts/depth_charts_{season}.csv"
)
# Offensive starters on the depth chart: QB1, RB1, TE1 and the top three WRs.
STARTER_DEPTH = {"QB": 1, "RB": 1, "TE": 1, "WR": 3}


def load_depth_chart_starters(season):
    """Return {gsis_id: depth_rank} for the latest published depth chart, or None."""
    url = NFLVERSE_DEPTH_CHARTS.format(season=season)
    request = urllib.request.Request(url, headers={"User-Agent": "RalloPicks/1.0"})
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            latest_dt, latest_rows = "", []
            for row in csv.DictReader(io.TextIOWrapper(response, encoding="utf-8")):
                stamp = row.get("dt") or ""
                if stamp > latest_dt:
                    latest_dt, latest_rows = stamp, []
                if stamp == latest_dt and row.get("pos_abb") in STARTER_DEPTH:
                    latest_rows.append(row)
    except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, csv.Error) as error:
        print(f"Depth chart unavailable: {error}")
        return None, None
    starters, order = {}, {}
    for row in latest_rows:
        rank = int(number(row.get("pos_rank"), 99))
        player_id = row.get("gsis_id")
        if player_id and rank <= STARTER_DEPTH[row["pos_abb"]] + 2:
            order.setdefault((row.get("team"), row["pos_abb"]), []).append((rank, player_id))
        if player_id and rank <= STARTER_DEPTH[row["pos_abb"]]:
            starters[player_id] = min(rank, starters.get(player_id, 99))
    order = {k: [pid for _, pid in sorted(set(v))] for k, v in order.items()}
    return (starters or None), latest_dt, order


ESPN_INJURIES = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/injuries"
RULED_OUT = re.compile(r"\b(out|doubtful|injured reserve|suspension|inactive)\b", re.I)


def load_espn_injuries():
    """{normalized name: status} from ESPN's live injury list. On game day this
    includes inactives (listed Out about 90 minutes before kickoff)."""
    try:
        out = {}
        for team in get_json(ESPN_INJURIES).get("injuries", []):
            for item in team.get("injuries", []):
                name = (item.get("athlete") or {}).get("displayName")
                if name:
                    out[normalized(name)] = {"status": str(item.get("status") or (item.get("type") or {}).get("description") or ""),
                                             "date": str(item.get("date") or "")}
        return out
    except (urllib.error.URLError, TimeoutError, ValueError) as error:
        print(f"ESPN injuries unavailable: {error}")
        return None




def get_json(url, params=None):
    if params:
        url = f"{url}?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
                      "(KHTML, like Gecko) Chrome/140.0 Safari/537.36",
        "Accept": "application/json,text/plain,*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "Referer": "https://www.espn.com/",
    })
    with urllib.request.urlopen(request, timeout=40) as response:
        return json.load(response)


def number(value, default=0.0):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def normalized(value):
    return re.sub(r"[^a-z0-9]", "", str(value or "").lower())


def name_key(value):
    """Name for matching sportsbook players to the roster: PrizePicks and
    Underdog often add Jr./Sr./III that the roster leaves off (or the reverse)."""
    return normalized(re.sub(r"\s+(jr|sr|ii|iii|iv|v)\.?$", "", str(value or "").strip(), flags=re.I))


def stat_map(entry):
    return {item.get("name"): item for item in entry.get("stats", [])}


def stat_value(stats, name, default=0.0):
    return number((stats.get(name) or {}).get("value"), default)


now = dt.datetime.now(dt.timezone.utc)
season = now.year if now.month >= 3 else now.year - 1
NFLVERSE_ROSTER = f"https://github.com/nflverse/nflverse-data/releases/download/rosters/roster_{season}.csv"

TEAM_INFO = {
    "ARI": ("Arizona Cardinals", "NFC"), "ATL": ("Atlanta Falcons", "NFC"),
    "BAL": ("Baltimore Ravens", "AFC"), "BUF": ("Buffalo Bills", "AFC"),
    "CAR": ("Carolina Panthers", "NFC"), "CHI": ("Chicago Bears", "NFC"),
    "CIN": ("Cincinnati Bengals", "AFC"), "CLE": ("Cleveland Browns", "AFC"),
    "DAL": ("Dallas Cowboys", "NFC"), "DEN": ("Denver Broncos", "AFC"),
    "DET": ("Detroit Lions", "NFC"), "GB": ("Green Bay Packers", "NFC"),
    "HOU": ("Houston Texans", "AFC"), "IND": ("Indianapolis Colts", "AFC"),
    "JAX": ("Jacksonville Jaguars", "AFC"), "KC": ("Kansas City Chiefs", "AFC"),
    "LA": ("Los Angeles Rams", "NFC"), "LAC": ("Los Angeles Chargers", "AFC"),
    "LV": ("Las Vegas Raiders", "AFC"), "MIA": ("Miami Dolphins", "AFC"),
    "MIN": ("Minnesota Vikings", "NFC"), "NE": ("New England Patriots", "AFC"),
    "NO": ("New Orleans Saints", "NFC"), "NYG": ("New York Giants", "NFC"),
    "NYJ": ("New York Jets", "AFC"), "PHI": ("Philadelphia Eagles", "NFC"),
    "PIT": ("Pittsburgh Steelers", "AFC"), "SEA": ("Seattle Seahawks", "NFC"),
    "SF": ("San Francisco 49ers", "NFC"), "TB": ("Tampa Bay Buccaneers", "NFC"),
    "TEN": ("Tennessee Titans", "AFC"), "WAS": ("Washington Commanders", "NFC"),
}

request = urllib.request.Request(NFLVERSE_GAMES, headers={"User-Agent": "RalloPicks/1.0"})
with urllib.request.urlopen(request, timeout=60) as response:
    schedule_rows = list(csv.DictReader(io.TextIOWrapper(response, encoding="utf-8")))
season_rows = [row for row in schedule_rows
               if row.get("season") == str(season) and row.get("game_type") == "REG"]

EASTERN = ZoneInfo("America/New_York")

def game_event_time(row):
    day, clock = row.get("gameday"), row.get("gametime") or "12:00"
    try:
        local = dt.datetime.combine(dt.date.fromisoformat(day), dt.time.fromisoformat(clock))
        return local.replace(tzinfo=EASTERN).astimezone(dt.timezone.utc)
    except (TypeError, ValueError):
        return None

teams = []
for abbr, (name, conference) in TEAM_INFO.items():
    team_games = [row for row in season_rows
                  if row.get("away_team") == abbr or row.get("home_team") == abbr]
    completed = [row for row in team_games
                 if row.get("away_score") not in (None, "") and row.get("home_score") not in (None, "")]
    wins = losses = ties = 0
    points_for = points_against = 0.0
    for row in completed:
        home = row.get("home_team") == abbr
        scored = number(row.get("home_score") if home else row.get("away_score"))
        allowed = number(row.get("away_score") if home else row.get("home_score"))
        points_for += scored
        points_against += allowed
        if scored > allowed:
            wins += 1
        elif scored < allowed:
            losses += 1
        else:
            ties += 1
    games_played = len(completed)
    teams.append({
        "id": abbr, "name": name, "abbr": abbr, "logo": None,
        "conference": conference, "wins": wins, "losses": losses, "ties": ties,
        "games_played": games_played, "points_for": points_for,
        "points_against": points_against, "point_diff": points_for - points_against,
        "win_pct": (wins + ties * .5) / games_played if games_played else 0,
        "offense_rank": None, "defense_rank": None, "differential_rank": None,
    })


def apply_rank(key, rank_key, reverse=False):
    eligible = [team for team in teams if team["games_played"] > 0]
    eligible.sort(key=lambda team: team[key] / team["games_played"], reverse=reverse)
    for index, team in enumerate(eligible, 1):
        team[rank_key] = index


apply_rank("points_for", "offense_rank", reverse=True)
apply_rank("points_against", "defense_rank", reverse=False)
apply_rank("point_diff", "differential_rank", reverse=True)

window_start = now - dt.timedelta(hours=12)
window_end = now + dt.timedelta(days=10)
games = []
for row in season_rows:
    event_time = game_event_time(row)
    if event_time is None:
        continue
    if not window_start <= event_time <= window_end:
        continue
    def side(home_away):
        abbr = row.get(f"{home_away}_team")
        name = TEAM_INFO.get(abbr, (abbr, "NFL"))[0]
        return {
            "id": abbr, "name": name, "abbr": abbr, "logo": None,
            "score": row.get(f"{home_away}_score"),
        }

    games.append({
        "id": row.get("game_id"), "week": int(number(row.get("week"))), "date": event_time.isoformat(),
        "name": f"{side('away')['name']} at {side('home')['name']}",
        "short_name": f"{row.get('away_team')} @ {row.get('home_team')}",
        "status": "Final" if row.get("home_score") not in (None, "") else "Scheduled",
        "venue": row.get("stadium"),
        "home": side("home"),
        "away": side("away"),
        "odds": {
            "book": "nflverse consensus", "home_moneyline": number(row.get("home_moneyline"), None),
            "away_moneyline": number(row.get("away_moneyline"), None),
            "home_spread": -number(row.get("spread_line"), 0),
            "spread_price": number(row.get("home_spread_odds"), None),
            "total": number(row.get("total_line"), None),
            "over_price": number(row.get("over_odds"), None),
        },
    })

odds_key = os.environ.get("ODDS_API_KEY")
odds_rows = []
if odds_key:
    odds_rows = get_json(ODDS, {
        "apiKey": odds_key,
        "regions": "us",
        "markets": "h2h,spreads,totals",
        "oddsFormat": "american",
        "dateFormat": "iso",
    })


def market_outcome(markets, key, name):
    market = next((item for item in markets if item.get("key") == key), {})
    return next((item for item in market.get("outcomes", []) if normalized(item.get("name")) == normalized(name)), {})


for game in games:
    match = next((row for row in odds_rows
                  if normalized(row.get("home_team")) == normalized(game["home"]["name"])
                  and normalized(row.get("away_team")) == normalized(game["away"]["name"])), None)
    if not match or not match.get("bookmakers"):
        continue
    book = match["bookmakers"][0]
    markets = book.get("markets", [])
    home_ml = market_outcome(markets, "h2h", match.get("home_team"))
    away_ml = market_outcome(markets, "h2h", match.get("away_team"))
    home_spread = market_outcome(markets, "spreads", match.get("home_team"))
    total = market_outcome(markets, "totals", "Over")
    game["odds"] = {
        "book": book.get("title") or book.get("key"),
        "home_moneyline": home_ml.get("price"),
        "away_moneyline": away_ml.get("price"),
        "home_spread": home_spread.get("point"),
        "spread_price": home_spread.get("price"),
        "total": total.get("point"),
        "over_price": total.get("price"),
    }

# Who wins: walk every finished game in order (ratings only see the past),
# then card this week's games from the odds plus that research.
power = nfl_model.PowerRatings()
win_preds, season_preds = [], []
for row in sorted(schedule_rows, key=lambda r: (r.get("gameday") or "", r.get("gametime") or "", r.get("game_id") or "")):
    if row.get("result") in (None, "") or not row.get("home_team"):
        continue
    pred = power.predict(row)
    if row.get("game_type") == "REG" and int(number(row.get("season"))) >= 2012:
        mk = nfl_model.market_home_prob(row.get("home_moneyline"), row.get("away_moneyline"))
        entry = {"season": row.get("season"), "result": number(row.get("result")), "market": mk, "research": pred["prob"],
                 "home_ml": number(row.get("home_moneyline"), None), "away_ml": number(row.get("away_moneyline"), None)}
        if mk is not None:
            (season_preds if row.get("season") == str(season) else win_preds).append(entry)
    power.update(row, pred)
rows_by_id = {row.get("game_id"): row for row in season_rows}
team_names = {abbr: name for abbr, (name, _) in TEAM_INFO.items()}
for game in games:
    row = rows_by_id.get(game["id"])
    if not row or game["status"] == "Final":
        continue
    odds = game.get("odds") or {}
    mk = nfl_model.market_home_prob(odds.get("home_moneyline"), odds.get("away_moneyline"))
    pred = power.predict(row)
    game["winner"] = nfl_model.winner_card(row, pred, power, mk, game["week"], team_names)
    if mk is not None:
        last_week = max(int(number(r.get("week"))) for r in season_rows)
        rest = {row["home_team"]: nfl_model.rest_level(game["week"], last_week, pred["prob"] - mk),
                row["away_team"]: nfl_model.rest_level(game["week"], last_week, mk - pred["prob"])}
        game["rest"] = {t: lvl for t, lvl in rest.items() if lvl}
win_record = {"history": nfl_model.winner_backtest(win_preds), "season": nfl_model.winner_backtest(season_preds),
              "since": min((p["season"] for p in win_preds), default=None)}
print(f"Who wins: {sum(1 for g in games if g.get('winner'))} games carded; record {win_record}")

games.sort(key=lambda game: game.get("date") or "")

# Keep the full remaining regular-season schedule separate from the near-term
# matchup board so long-range TD research can use each week's actual opponent.
remaining_by_week = {}
for row in season_rows:
    event_time = game_event_time(row)
    if event_time is None or event_time < now:
        continue
    week = int(number(row.get("week")))
    if week < 1:
        continue
    def scheduled_side(home_away):
        abbr = row.get(f"{home_away}_team")
        name = TEAM_INFO.get(abbr, (abbr, "NFL"))[0]
        return {"id": abbr, "name": name, "abbr": abbr, "logo": None}
    remaining_by_week.setdefault(week, []).append({
        "id": row.get("game_id"), "date": event_time.isoformat(), "week": week,
        "short_name": f"{row.get('away_team')} @ {row.get('home_team')}",
        "home": scheduled_side("home"), "away": scheduled_side("away"),
    })
remaining_weeks = [
    {"week": week, "games": sorted(rows, key=lambda game: game["date"])}
    for week, rows in sorted(remaining_by_week.items())
]

teams.sort(key=lambda team: (-team["win_pct"], -team["point_diff"], team["name"] or ""))

roster_request = urllib.request.Request(NFLVERSE_ROSTER, headers={"User-Agent": "RalloPicks/1.0"})
with urllib.request.urlopen(roster_request, timeout=60) as response:
    roster_rows = list(csv.DictReader(io.TextIOWrapper(response, encoding="utf-8")))
latest_roster = {}
any_name = {r.get("gsis_id"): r.get("full_name") or r.get("football_name") for r in roster_rows if r.get("gsis_id")}
for row in roster_rows:
    if row.get("position") not in {"QB", "RB", "WR", "TE"}:
        continue
    player_id = row.get("gsis_id") or row.get("espn_id") or normalized(row.get("full_name"))
    if not player_id or not row.get("team"):
        continue
    current = latest_roster.get(player_id)
    if current and int(number(current.get("week"))) > int(number(row.get("week"))):
        continue
    latest_roster[player_id] = row
# Keep players whose latest roster status is active. INA = a game-day inactive
# for that week's game, still on the roster: he can play this week (current
# injuries come from ESPN below). RES / CUT / DEV etc. can't.
# Practice-squad and reserve players can be elevated or activated after the
# roster file was published: keep them aside and only show them if a book posts a line.
reserve_roster = {pid: row for pid, row in latest_roster.items() if row.get("status") in {"DEV", "RES"}}
latest_roster = {pid: row for pid, row in latest_roster.items() if row.get("status") in {"ACT", "INA"}}

players = []
for player_id, row in list(latest_roster.items()) + list(reserve_roster.items()):
    players.append({
        "id": player_id,
        "name": row.get("full_name") or row.get("football_name"),
        "team": row.get("team"),
        "position": row.get("position"),
        "jersey": row.get("jersey_number"),
        "status": row.get("status"),
        "headshot": row.get("headshot_url"),
        "college": row.get("college"),
        "experience": int(number(row.get("years_exp"))),
        "season": {"games": 0, "pass_yards": 0, "pass_tds": 0,
                   "rush_yards": 0, "rush_tds": 0, "receptions": 0,
                   "targets": 0, "rec_yards": 0, "rec_tds": 0},
        "recent": [],
        "lines": {"PrizePicks": {}, "Underdog": {}},
    })

weekly_stats_url = (
    f"https://github.com/nflverse/nflverse-data/releases/download/stats_player/"
    f"stats_player_week_{season}.csv"
)
try:
    stats_request = urllib.request.Request(weekly_stats_url, headers={"User-Agent": "RalloPicks/1.0"})
    with urllib.request.urlopen(stats_request, timeout=60) as response:
        weekly_rows = list(csv.DictReader(io.TextIOWrapper(response, encoding="utf-8")))
except (urllib.error.HTTPError, urllib.error.URLError):
    weekly_rows = []

depth_starters, depth_updated, depth_order = load_depth_chart_starters(season)
depth_status = {"status": "unavailable", "updated_at": depth_updated, "starters": 0}
# Game-day inactives: ESPN marks players Out ~90 minutes before kickoff; the
# next man on the depth chart takes the starter's spot (and his softer lines).
espn_raw = load_espn_injuries()
# ESPN keeps last game's "Out" tag until the new week's reports (Wednesday for a
# Sunday game). An Out/Doubtful only counts once it's dated after the team's last
# game; IR / suspensions always count.
last_played = {}
for row in season_rows:
    when = game_event_time(row)
    if when and row.get("home_score") not in (None, "") and when < now:
        for side in ("home_team", "away_team"):
            if row.get(side) and when > last_played.get(row[side], dt.datetime.min.replace(tzinfo=dt.timezone.utc)):
                last_played[row[side]] = when


def current_status(entry, team):
    if not entry:
        return ""
    status = entry["status"]
    if re.search(r"reserve|suspen", status, re.I):
        return status
    try:
        posted = dt.datetime.fromisoformat(entry["date"].replace("Z", "+00:00"))
    except ValueError:
        return ""
    last = last_played.get(team)
    return status if last is None or posted > last + dt.timedelta(hours=6) else ""


name_of = {pid: row.get("full_name") or row.get("football_name") for pid, row in latest_roster.items()}
espn_injuries = None if espn_raw is None else {
    normalized(name): s for pid, name in name_of.items()
    if (s := current_status(espn_raw.get(normalized(name)), latest_roster[pid].get("team")))}
ruled_out = {pid for pid, name in name_of.items()
             if espn_injuries and RULED_OUT.search(espn_injuries.get(normalized(name), ""))}
if espn_raw:
    stale = sum(1 for e in espn_raw.values() if RULED_OUT.search(e["status"])) - len(ruled_out)
    print(f"ESPN injuries: {len(espn_raw)} listed, {len(ruled_out)} skill players ruled out now, "
          f"~{max(stale, 0)} older or other-position tags ignored; sample date {next(iter(espn_raw.values()))['date']!r}")
    for pid in sorted(ruled_out & set(depth_starters or {})):
        e = espn_raw.get(normalized(name_of[pid])) or {}
        print(f"  ruled out starter: {name_of[pid]} ({latest_roster[pid].get('team')}) {e.get('status')} posted {e.get('date')} "
              f"last game {last_played.get(latest_roster[pid].get('team'))}")
# depth-chart names no longer on the roster (IR, released) can't start either
missing = {pid for ids in (depth_order or {}).values() for pid in ids if pid not in latest_roster and pid in any_name}
if depth_starters:
    chosen = nfl_model.pick_starters(depth_order, ruled_out | missing, STARTER_DEPTH) if espn_injuries is not None else {pid: {"rank": r, "for": []} for pid, r in depth_starters.items()}
    # Keep everyone who isn't ruled out: backups with a PrizePicks/Underdog line
    # stay on the board (players with no line and no starting job drop out after
    # the lines are matched).
    players = [player for player in players if player["id"] not in ruled_out]
    for player in players:
        if player["id"] not in chosen:
            player["starter"] = False
            continue
        player["starter"] = True
        player["depth_rank"] = chosen[player["id"]]["rank"]
        if chosen[player["id"]]["for"]:
            player["promoted_for"] = [any_name.get(pid) or "the starter" for pid in chosen[player["id"]]["for"]]
        if espn_injuries and espn_injuries.get(normalized(player["name"])):
            player["injury"] = espn_injuries[normalized(player["name"])]
    depth_status = {"status": "available", "updated_at": depth_updated, "starters": sum(1 for p in players if p["starter"]),
                    "ruled_out": len(ruled_out & set(depth_starters)), "inactives_feed": espn_injuries is not None}
print(f"Depth chart: {depth_status}")

players_by_id = {player["id"]: player for player in players}
for row in weekly_rows:
    if row.get("season_type") not in {"REG", "Regular", None, ""}:
        continue
    player = players_by_id.get(row.get("player_id"))
    if not player:
        continue
    game = {
        "week": int(number(row.get("week"))), "opponent": row.get("opponent_team"),
        "pass_yards": number(row.get("passing_yards")), "pass_tds": number(row.get("passing_tds")),
        "pass_attempts": number(row.get("attempts", row.get("passing_attempts"))),
        "rush_yards": number(row.get("rushing_yards")), "rush_tds": number(row.get("rushing_tds")),
        "rush_attempts": number(row.get("carries", row.get("rushing_attempts"))),
        "receptions": number(row.get("receptions")), "targets": number(row.get("targets")),
        "rec_yards": number(row.get("receiving_yards")), "rec_tds": number(row.get("receiving_tds")),
        "fantasy": number(row.get("fantasy_points_ppr")),
        "target_share": round(number(row.get("target_share")) * 100, 1),
        "team": row.get("team"),
    }
    player["recent"].append(game)

for player in players:
    player["recent"].sort(key=lambda game: game["week"], reverse=True)
    season_stats = player["season"]
    season_stats["games"] = len(player["recent"])
    for game in player["recent"]:
        for key in ("pass_yards", "pass_tds", "rush_yards", "rush_tds",
                    "receptions", "targets", "rec_yards", "rec_tds"):
            season_stats[key] += game[key]

# ---------- Usage: snap share and carry share ----------
# Carry share = player's carries / team carries that week. Snap share comes from
# nflverse snap counts (matched by name + team + week).
team_week = {}
for row in weekly_rows:
    if row.get("season_type") not in {"REG", "Regular", None, ""}:
        continue
    key = (row.get("team"), int(number(row.get("week"))))
    tw = team_week.setdefault(key, {"carries": 0.0, "plays": 0.0})
    tw["carries"] += number(row.get("carries"))
    tw["plays"] += number(row.get("attempts")) + number(row.get("carries"))
for player in players:
    for game in player["recent"]:
        tw = team_week.get((game.get("team"), game["week"]))
        game["carry_share"] = round(game["rush_attempts"] / tw["carries"] * 100, 1) if tw and tw["carries"] else 0.0

snap_counts_url = f"https://github.com/nflverse/nflverse-data/releases/download/snap_counts/snap_counts_{season}.csv"
try:
    snap_request = urllib.request.Request(snap_counts_url, headers={"User-Agent": "RalloPicks/1.0"})
    with urllib.request.urlopen(snap_request, timeout=60) as response:
        snap_rows = list(csv.DictReader(io.TextIOWrapper(response, encoding="utf-8")))
except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
    snap_rows = []
snaps = {}
for row in snap_rows:
    if row.get("game_type") not in {"REG", None, ""}:
        continue
    pct = number(row.get("offense_pct"))
    snaps[(normalized(row.get("player")), row.get("team"), int(number(row.get("week"))))] = round(pct * 100 if pct <= 1 else pct)
snap_matches = 0
for player in players:
    for game in player["recent"]:
        pct = snaps.get((normalized(player["name"]), game.get("team"), game["week"]))
        if pct is not None:
            game["snap_pct"] = pct
            snap_matches += 1
print(f"Snap counts: {len(snap_rows)} rows, {snap_matches} player-games matched")

# ---------- Pace: offensive plays per game (pass attempts + carries) ----------
# pace_rank 1 = most plays per game.
team_plays = {}
for (team, week), tw in team_week.items():
    team_plays.setdefault(team, []).append(tw["plays"])
for team in teams:
    plays = team_plays.get(team["abbr"]) or []
    team["plays_pg"] = round(sum(plays) / len(plays), 1) if plays else None
for i, team in enumerate(sorted((t for t in teams if t.get("plays_pg")), key=lambda t: -t["plays_pg"]), 1):
    team["pace_rank"] = i

# ---------- Injury boost: games each starter played without an injured teammate ----------
# A teammate counts when he is listed Out or Doubtful on this week's injury report,
# had a real role this season (QB 15+ attempts, or 4+ targets, or 8+ carries a game),
# and missed weeks his team played after he first appeared for them.
injuries_url = f"https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_{season}.csv"
try:
    injury_request = urllib.request.Request(injuries_url, headers={"User-Agent": "RalloPicks/1.0"})
    with urllib.request.urlopen(injury_request, timeout=60) as response:
        injury_rows = list(csv.DictReader(io.TextIOWrapper(response, encoding="utf-8")))
except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError):
    injury_rows = []
latest_injury_week = max((int(number(r.get("week"))) for r in injury_rows if r.get("season_type") in {"REG", None, ""}), default=0)
injured_now = {
    r.get("gsis_id"): {"name": r.get("full_name"), "team": r.get("team"), "pos": r.get("position"), "status": r.get("report_status")}
    for r in injury_rows
    if int(number(r.get("week"))) == latest_injury_week and r.get("report_status") in {"Out", "Doubtful"}
    and r.get("position") in {"QB", "RB", "WR", "TE"}
}
for pid in ruled_out:
    row = latest_roster.get(pid) or {}
    if pid not in injured_now and row.get("position") in {"QB", "RB", "WR", "TE"}:
        injured_now[pid] = {"name": name_of.get(pid), "team": row.get("team"), "pos": row.get("position"),
                            "status": espn_injuries.get(normalized(name_of.get(pid)), "Out")}
played_weeks = {}   # gsis id -> {team: {week: row}}
for row in weekly_rows:
    if row.get("season_type") not in {"REG", "Regular", None, ""}:
        continue
    played_weeks.setdefault(row.get("player_id"), {}).setdefault(row.get("team"), {})[int(number(row.get("week")))] = row
team_weeks_played = {}
for (team, week) in team_week:
    team_weeks_played.setdefault(team, set()).add(week)

def had_role(rows):
    n = len(rows) or 1
    att = sum(number(r.get("attempts")) for r in rows) / n
    tgt = sum(number(r.get("targets")) for r in rows) / n
    car = sum(number(r.get("carries")) for r in rows) / n
    return att >= 15 or tgt >= 4 or car >= 8

teammates_out = {}   # team -> [{id, name, pos, status, weeks}]
for gsis, info in injured_now.items():
    team_rows = played_weeks.get(gsis, {}).get(info["team"], {})
    if not team_rows or not had_role(list(team_rows.values())):
        continue
    first = min(team_rows)
    missed = sorted(w for w in team_weeks_played.get(info["team"], set()) if w > first and w not in team_rows)
    if missed:
        teammates_out.setdefault(info["team"], []).append(
            {"id": gsis, "name": info["name"], "pos": info["pos"], "status": info["status"], "weeks": missed})
for player in players:
    player["teammates_out"] = [t for t in teammates_out.get(player["team"], []) if t["id"] != player["id"]]
print(f"Injury report week {latest_injury_week}: {sum(len(v) for v in teammates_out.values())} key players out with missed games")

# Yards each defense allows per game, from this season's weekly player stats.
# Rank 1 = fewest yards allowed (toughest), 32 = most allowed (easiest).
def build_yards_allowed(rows):
    allowed = {}
    for row in rows:
        if row.get("season_type") not in {"REG", "Regular", None, ""}:
            continue
        team, week = row.get("opponent_team"), row.get("week")
        if not team or not week:
            continue
        game = allowed.setdefault(team, {}).setdefault(week, [0.0, 0.0])
        game[0] += number(row.get("passing_yards"))
        game[1] += number(row.get("rushing_yards"))
    return {team: (sum(g[0] for g in weeks.values()) / len(weeks), sum(g[1] for g in weeks.values()) / len(weeks))
            for team, weeks in allowed.items() if weeks}


def apply_yards_allowed(team_rows, allowed):
    for team in team_rows:
        pass_pg, rush_pg = allowed.get(team["abbr"], (None, None))
        team["pass_yds_allowed_pg"] = round(pass_pg, 1) if pass_pg is not None else None
        team["rush_yds_allowed_pg"] = round(rush_pg, 1) if rush_pg is not None else None
    for key, rank_key in (("pass_yds_allowed_pg", "pass_def_rank"), ("rush_yds_allowed_pg", "rush_def_rank")):
        ranked = sorted((t for t in team_rows if t.get(key) is not None), key=lambda t: t[key])
        for i, team in enumerate(ranked, 1):
            team[rank_key] = i


apply_yards_allowed(teams, build_yards_allowed(weekly_rows))

# Add previous-season game logs as a stabilizing research baseline.
# Current-season role, matchup, and lines remain the primary signals in the UI/model.
previous_season = season - 1
previous_weekly_stats_url = (
    f"https://github.com/nflverse/nflverse-data/releases/download/stats_player/"
    f"stats_player_week_{previous_season}.csv"
)
try:
    previous_request = urllib.request.Request(
        previous_weekly_stats_url, headers={"User-Agent": "RalloPicks/1.0"}
    )
    with urllib.request.urlopen(previous_request, timeout=60) as response:
        previous_rows = list(csv.DictReader(io.TextIOWrapper(response, encoding="utf-8")))
except (urllib.error.HTTPError, urllib.error.URLError):
    previous_rows = []

for player in players:
    player["previous_season"] = {
        "season": previous_season, "games": 0, "pass_yards": 0, "pass_tds": 0,
        "rush_yards": 0, "rush_tds": 0, "receptions": 0, "targets": 0,
        "rec_yards": 0, "rec_tds": 0, "recent": [], "game_log": [],
    }

players_by_name_history = {normalized(player["name"]): player for player in players if player.get("name")}
for row in previous_rows:
    if row.get("season_type") not in {"REG", None, ""}:
        continue
    # nflverse weekly stats use GSIS player_id. Prefer that stable ID, but fall
    # back to the display name so historical data still attaches if the current
    # roster source emitted a different identifier for the same player.
    player = players_by_id.get(row.get("player_id"))
    if not player:
        historical_name = (
            row.get("player_display_name") or row.get("player_name") or row.get("name")
        )
        player = players_by_name_history.get(normalized(historical_name))
    if not player:
        continue
    game = {
        "week": int(number(row.get("week"))), "opponent": row.get("opponent_team"),
        "pass_yards": number(row.get("passing_yards")), "pass_tds": number(row.get("passing_tds")),
        "pass_attempts": number(row.get("attempts", row.get("passing_attempts"))),
        "rush_yards": number(row.get("rushing_yards")), "rush_tds": number(row.get("rushing_tds")),
        "rush_attempts": number(row.get("carries", row.get("rushing_attempts"))),
        "receptions": number(row.get("receptions")), "targets": number(row.get("targets")),
        "rec_yards": number(row.get("receiving_yards")), "rec_tds": number(row.get("receiving_tds")),
    }
    hist = player["previous_season"]
    hist["recent"].append(game)
    hist["game_log"].append(game)
    for key in ("pass_yards", "pass_tds", "rush_yards", "rush_tds",
                "receptions", "targets", "rec_yards", "rec_tds"):
        hist[key] += game[key]

for player in players:
    hist = player["previous_season"]
    hist["recent"].sort(key=lambda game: game["week"], reverse=True)
    hist["game_log"].sort(key=lambda game: game["week"], reverse=True)
    hist["games"] = len(hist["game_log"])

history_matches = sum(1 for player in players if player["previous_season"]["games"] > 0)
print(f"Matched {history_matches}/{len(players)} active players to {previous_season} history")
if previous_rows and history_matches == 0:
    raise RuntimeError(
        f"Loaded {len(previous_rows)} rows for {previous_season} but matched zero active players"
    )

def canonical_prop_name(value):
    key = normalized(value)
    aliases = {
        "passyards": "Pass Yards", "passingyards": "Pass Yards",
        "passyds": "Pass Yards", "passingyds": "Pass Yards",
        "passtd": "Pass TDs", "passtds": "Pass TDs",
        "passingtd": "Pass TDs", "passingtds": "Pass TDs",
        "rushyards": "Rush Yards", "rushingyards": "Rush Yards",
        "rushyds": "Rush Yards", "rushingyds": "Rush Yards",
        "recyards": "Receiving Yards", "receivingyards": "Receiving Yards",
        "receivingyds": "Receiving Yards", "recyds": "Receiving Yards",
        "receptions": "Receptions", "catches": "Receptions",
        "targets": "Targets",
        "rushrecyards": "Rush + Rec Yards", "rushingreceivingyards": "Rush + Rec Yards",
        "fantasyscore": "Fantasy Score", "fantasypoints": "Fantasy Score",
        "rushingtds": "Rush TDs", "rushtds": "Rush TDs",
        "rushingattempts": "Rush Attempts", "passattempts": "Pass Attempts", "passingattempts": "Pass Attempts",
        "receivingtds": "Receiving TDs", "rectds": "Receiving TDs",
    }
    return aliases.get(key)

feed_status = {"status": "unavailable", "updated_at": now.isoformat(), "projection_count": 0, "matched_players": 0, "line_count": 0}
try:
    prizepicks = get_json(
        "https://partner-api.prizepicks.com/projections",
        {"league_id": 9, "per_page": 250},
    )
    feed_status["status"] = "available"
except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, ValueError) as exc:
    prizepicks = {"data": [], "included": []}
    feed_status["error"] = type(exc).__name__

pp_players = {
    item.get("id"): item.get("attributes", {})
    for item in prizepicks.get("included", [])
    if item.get("type") == "new_player"
}
# Starters win a name clash (two players with the same name).
players_by_name = {}
for player in sorted(players, key=lambda p: bool(p.get("starter"))):
    players_by_name[name_key(player["name"])] = player
matched_players = set()
unmatched_pp = {}
for projection in prizepicks.get("data", []):
    attrs = projection.get("attributes", {})
    if attrs.get("status") not in (None, "", "pre_game"):
        continue
    if attrs.get("odds_type") not in (None, "", "standard"):
        continue
    player_ref = projection.get("relationships", {}).get("new_player", {}).get("data") or {}
    pp_player = pp_players.get(player_ref.get("id"), {})
    player = players_by_name.get(name_key(pp_player.get("display_name") or pp_player.get("name")))
    stat_name = canonical_prop_name(attrs.get("stat_display_name") or attrs.get("stat_type"))
    line = attrs.get("line_score")
    if player and stat_name and line is not None:
        player["lines"]["PrizePicks"][stat_name] = number(line)
        matched_players.add(player["id"])
    elif not player and line is not None:
        unmatched_pp[pp_player.get("display_name") or pp_player.get("name")] = pp_player.get("position")
feed_status["projection_count"] = len(prizepicks.get("data", []))
feed_status["matched_players"] = len(matched_players)
print(f"PrizePicks NFL players not on the board: {len(unmatched_pp)} {sorted(unmatched_pp.items(), key=str)[:80]}")
feed_status["line_count"] = sum(len(player["lines"].get("PrizePicks", {})) for player in players)
print(
    "PrizePicks NFL feed: "
    f"status={feed_status['status']} projections={feed_status['projection_count']} "
    f"matched_players={feed_status['matched_players']} exact_lines={feed_status['line_count']}"
)
# Underdog lines, matched the same way. Underdog fantasy points use different
# scoring from PrizePicks (half-PPR), so that market is skipped.
from underdog import fetch_lines as fetch_underdog_lines

underdog_feed, underdog_rows = fetch_underdog_lines("NFL")
for name, display, line in underdog_rows:
    player = players_by_name.get(name_key(name))
    stat_name = canonical_prop_name(display)
    if player and stat_name and stat_name != "Fantasy Score":
        player["lines"].setdefault("Underdog", {})[stat_name] = line
underdog_feed["matched_lines"] = sum(len(player["lines"].get("Underdog", {})) for player in players)
print(f"Underdog NFL feed: {underdog_feed}")
if depth_starters:
    players = [p for p in players if p.get("starter") or any(p["lines"].get(b) for b in p["lines"])]
    print(f"Board: {sum(1 for p in players if p.get('starter'))} starters + "
          f"{sum(1 for p in players if not p.get('starter'))} backups with a line")
# ---------- Line movement ----------
# Each run appends a line when it changes, so the first entry is the opening line
# seen by the site. History older than 7 days is dropped (lines are weekly).
from line_history import update_line_history

previous_output = json.loads(OUT.read_text()) if OUT.exists() else {}
update_line_history(
    players, previous_output.get("players", []), now,
    current=lambda p: {f"{book}|{market}": line for book, lines in p["lines"].items() for market, line in lines.items()},
    keep=dt.timedelta(days=7),
)

# ---------- Rallo projections, weather, defense vs position, accuracy ----------

dvp = nfl_model.defense_vs_position(weekly_rows)
for team in teams:
    team["dvp"] = {pos: vals for pos, vals in (dvp["teams"].get(team["abbr"]) or {}).items() if pos != "games"}
print(f"Defense vs position: {len(dvp['teams'])} defenses")

weather = nfl_model.fetch_weather(games, now)
for game in games:
    if game.get("id") in weather:
        game["weather"] = weather[game["id"]]
print(f"Weather: {sum(1 for w in weather.values() if w.get('roof') == 'open')} outdoor forecasts, "
      f"{sum(1 for w in weather.values() if w.get('roof') in ('dome', 'retractable'))} indoor")

next_game = {}
for game in games:
    if game.get("status") == "Final":
        continue
    for side, other in (("home", "away"), ("away", "home")):
        abbr = (game.get(side) or {}).get("abbr")
        if abbr and abbr not in next_game:
            next_game[abbr] = (game, side == "home", (game.get(other) or {}).get("abbr"))

usage = nfl_model.team_usage(weekly_rows)
now_iso = now.isoformat()
history_path = Path("data/nfl-prop-history.json")
prop_history = json.loads(history_path.read_text()) if history_path.exists() else {"props": {}}
calib = nfl_model.calibration(prop_history)
# Backfill pattern features (season games before that week vs the line) for
# props recorded before the pattern tracker existed.
games_by_pid = {}
for row in weekly_rows:
    if row.get("season_type") in {"REG", "Regular", None, ""}:
        games_by_pid.setdefault(row.get("player_id"), []).append(
            (int(number(row.get("week"))), {f: number(row.get(c)) for f, c in nfl_model.DVP_FIELDS.items()}))
for e in prop_history["props"].values():
    if e.get("kind") != "td" and "feat" not in e and e.get("stat") in nfl_model.MARKETS:
        vals = [nfl_model.market_value(g, e["stat"]) for w, g in games_by_pid.get(e["id"], []) if w < e["week_no"]]
        e["feat"] = nfl_model.features(vals, e["stat"], e["line"])
patterns = nfl_model.pattern_record(prop_history)
active_patterns = [p["id"] for p in patterns if p["active"]]
print("Patterns:", [(p["id"], p["wins"], p["losses"], p["groups"], p["active"]) for p in patterns])
import book_props
book_odds = book_props.refresh("nfl", Path("data/book-props-nfl.json"), now, dt.timedelta(days=6))
snapshot = []
for player in players:
    found = next_game.get(player["team"])
    if not found:
        continue
    game, home, opp = found
    ctx = {"pos": player["position"], "opp": opp, "home": home, "odds": game.get("odds"),
           "weather": game.get("weather"), "dvp": dvp["teams"], "league": dvp["league"], "calib": calib,
           "active_patterns": active_patterns, "rest": (game.get("rest") or {}).get(player["team"])}
    player["rallo"] = {}
    player["td"] = nfl_model.td_projection(player, usage, ctx)
    if player["td"] and ctx["rest"]:
        prob = player["td"]["prob"] * nfl_model.REST_FACTOR[ctx["rest"]]
        player["td"].update({"prob": round(prob, 3), "fair": nfl_model.fair_odds(prob),
                             "reasons": [nfl_model.REST_TEXT[ctx["rest"]]] + (player["td"].get("reasons") or [])[:3]})
    if ctx["rest"]:
        player["rest"] = ctx["rest"]
    if player["td"] and game.get("date"):
        snapshot.append({
            "key": f"{season}-W{game['week']}|{player['id']}|Anytime TD|Rallo", "kind": "td",
            "week": f"{season}-W{int(game['week']):02d}", "week_no": int(game["week"]),
            "game_start": dt.datetime.fromisoformat(game["date"].replace("Z", "+00:00")).isoformat(),
            "id": player["id"], "name": player["name"], "team": player["team"], "opp": opp,
            "stat": "Anytime TD", "book": "Rallo", "line": 0.5, "lean": "over",
            "prob": player["td"]["prob"], "conf": player["td"]["prob"],
        })
    for book, lines in player["lines"].items():
        for market, line in lines.items():
            res = nfl_model.project(player, market, number(line), ctx)
            if not res:
                continue
            res = book_props.apply_books(res, book_props.consensus(book_props.lookup(book_odds, player["name"], market), number(line), market))
            res = book_props.tag_move(res, (player.get("line_moves") or {}).get(f"{book}|{market}"))
            player["rallo"][f"{book}|{market}"] = res
            if game.get("date"):
                snapshot.append({
                    "key": f"{season}-W{game['week']}|{player['id']}|{market}|{book}",
                    "week": f"{season}-W{int(game['week']):02d}", "week_no": int(game["week"]),
                    "game_start": dt.datetime.fromisoformat(game["date"].replace("Z", "+00:00")).isoformat(),
                    "id": player["id"], "name": player["name"], "team": player["team"], "opp": opp,
                    "stat": market, "book": book, "line": number(line),
                    "proj": res["proj"], "prob": res["prob"], "lean": res["lean"], "conf": res["conf"], "play": res["play"], "raw": res["raw"],
                    "feat": res.get("feat"), "strong": bool(res.get("strong")),
                    "bk": (res.get("books") or {}).get("ours"), "mv": (1 if res["move"]["ours"] else -1) if res.get("move") else 0,
                })
nfl_model.record_props(prop_history, snapshot, now_iso)
_bk = [r for pl in players for k, r in (pl.get("rallo") or {}).items() if k.startswith("PrizePicks")]
print(f"Books: {sum(1 for r in _bk if r.get('books'))}/{len(_bk)} PrizePicks props matched, "
      f"{sum(1 for r in _bk if (r.get('books') or {}).get('agree'))} agree, {sum(1 for r in _bk if (r.get('books') or {}).get('disagree'))} disagree, "
      f"{sum(1 for r in _bk if r.get('play'))} plays, {sum(1 for r in _bk if r.get('move'))} line moves")

stat_rows = {}
for row in weekly_rows:
    if row.get("season_type") in {"REG", "Regular", None, ""}:
        stat_rows[(row.get("player_id"), int(number(row.get("week"))))] = row


def prop_actual(entry):
    row = stat_rows.get((entry["id"], entry["week_no"]))
    if row is None:
        # The team has box-score rows for that week but this player doesn't: did not play
        if (entry["team"], entry["week_no"]) in team_week and entry["game_start"] < (now - dt.timedelta(days=2)).isoformat():
            return "dnp"
        return None
    game = {field: number(row.get(col)) for field, col in nfl_model.DVP_FIELDS.items()}
    if entry["stat"] == "Anytime TD":
        return game["rush_tds"] + game["rec_tds"]
    return round(nfl_model.market_value(game, entry["stat"]), 1)


nfl_model.settle_props(prop_history, prop_actual, now_iso)
# keep this season only
prop_history["props"] = {k: v for k, v in prop_history["props"].items() if k.startswith(f"{season}-")}
history_path.write_text(json.dumps(prop_history, indent=1), encoding="utf-8")
prop_record = nfl_model.summarize_props(prop_history)
prop_record["patterns"] = nfl_model.pattern_record(prop_history)
last_label = (prop_record.get("last") or {}).get("label")
recent_plays = sorted(
    (e for e in prop_history["props"].values()
     if e.get("week") == last_label and e.get("kind") != "td" and e.get("result") in ("win", "loss", "push") and nfl_model.is_play(e)),
    key=lambda e: -e["conf"])[:40]
print(f"Rallo props: {len(snapshot)} leans this run; record {prop_record['all']} plays {prop_record['plays']}")

position_order = {"QB": 0, "RB": 1, "WR": 2, "TE": 3}
players.sort(key=lambda player: (position_order[player["position"]], player["team"], player["name"] or ""))

# First TD scorer: player shares from play-by-play (red-zone touches, TDs, volume
# over the team's last 6 games), team chance from the odds. Frozen at kickoff, graded from pbp.
PBP_KEEP = ("game_id", "season_type", "home_team", "away_team", "game_date", "order_sequence", "play_id", "posteam",
            "two_point_attempt", "touchdown", "td_player_id", "td_player_name", "td_team", "return_touchdown",
            "yardline_100", "rusher_player_id", "rusher_player_name", "receiver_player_id", "receiver_player_name", "qb_kneel")


def load_pbp(year):
    url = f"https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_{year}.csv.gz"
    req = urllib.request.Request(url, headers={"User-Agent": "RalloPicks/1.0"})
    with urllib.request.urlopen(req, timeout=120) as response:
        data = response.read()
    with gzip.open(io.BytesIO(data), "rt", encoding="utf-8", newline="") as fh:
        return [{k: r.get(k) for k in PBP_KEEP} for r in csv.DictReader(fh)]


ftd_path = Path("data/nfl-ftd-history.json")
ftd_history = json.loads(ftd_path.read_text()) if ftd_path.exists() else {"games": {}}
first_td_block = {"games": [], "calibration": nfl_model.ftd_calibration(ftd_history)}
try:
    pbp_rows = load_pbp(season)
    if not pbp_rows or max(int(number(r.get("game_date", "")[5:7] or 0)) for r in pbp_rows[-50:]) in (9, 10):
        pbp_rows = load_pbp(season - 1) + pbp_rows     # early season: lean on last year too
    team_games, pbp_names, first_scorers, _ = nfl_model.ftd_tables(pbp_rows)
    allowed_by_team = {}
    for pid, row in latest_roster.items():
        if pid not in ruled_out:
            allowed_by_team.setdefault(row.get("team"), set()).add(pid)
    full_names = {pid: row.get("full_name") or row.get("football_name") for pid, row in latest_roster.items()}
    for gid, g in ftd_history["games"].items():     # grade finished games
        if not g.get("actual") and gid in first_scorers:
            g["actual"] = first_scorers[gid]["pid"]
            g["actual_name"] = full_names.get(g["actual"]) or first_scorers[gid]["name"]
    for game in games:
        if game["status"] == "Final" or not game.get("date"):
            continue
        card = nfl_model.first_td(game, team_games, allowed_by_team, pbp_names)
        for p in card["players"]:
            p["name"] = full_names.get(p["id"]) or p["name"]
        card.update({"id": game["id"], "short_name": game["short_name"], "date": game["date"],
                     "home": game["home"]["abbr"], "away": game["away"]["abbr"]})
        first_td_block["games"].append(card)
        started = dt.datetime.fromisoformat(game["date"].replace("Z", "+00:00")) <= now
        if not started:
            ftd_history["games"][game["id"]] = {"date": game["date"][:10], "players": {p["id"]: p["prob"] for p in card["players"]},
                                                 "names": {p["id"]: p["name"] for p in card["players"]}}
    cutoff = (now - dt.timedelta(days=400)).date().isoformat()
    ftd_history["games"] = {k: v for k, v in ftd_history["games"].items() if v.get("date", "") >= cutoff}
    ftd_path.write_text(json.dumps(ftd_history), encoding="utf-8")
    first_td_block["calibration"] = nfl_model.ftd_calibration(ftd_history)
    print(f"First TD: {len(first_td_block['games'])} games carded, {len(pbp_rows)} plays, calibration {first_td_block['calibration']}")
except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
    print(f"First TD skipped: {exc}")

OUT.write_text(json.dumps({
    "updated_at": now.isoformat(),
    "season": season,
    "first_td": first_td_block,
    "games": games,
    "remaining_weeks": remaining_weeks,
    "prizepicks_feed": feed_status,
    "underdog_feed": underdog_feed,
    "depth_chart": depth_status,
    "prop_record": prop_record,
    "td_calibration": nfl_model.td_calibration(prop_history),
    "win_record": win_record,
    "recent_plays": [{k: e.get(k) for k in ("name", "team", "opp", "stat", "book", "line", "lean", "conf", "proj", "actual", "result")}
                     for e in recent_plays],
    "dvp_league": dvp["league"],
    "teams": teams,
    "players": players,
}, indent=2), encoding="utf-8")
print(f"Wrote {OUT} with {len(games)} games, {len(teams)} teams, and {len(players)} players")
