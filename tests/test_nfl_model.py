import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import nfl_model as m  # noqa: E402


def log(week, rec_yards, receptions=5, snap=80, opp="AAA"):
    return {"week": week, "opponent": opp, "rec_yards": rec_yards, "receptions": receptions, "targets": 7,
            "rush_yards": 0, "rush_attempts": 0, "pass_attempts": 0, "snap_pct": snap}


def player(vals, snaps=None):
    snaps = snaps or [80] * len(vals)
    return {"recent": [log(i + 1, v, snap=s) for i, (v, s) in enumerate(zip(vals, snaps))],
            "previous_season": {"game_log": []}, "teammates_out": []}


CTX = {"pos": "WR", "opp": "BBB", "home": True, "odds": None, "weather": None, "dvp": {}, "league": {}}


def test_projection_leans_toward_form_and_is_humble():
    p = player([90, 95, 100, 85, 110, 92, 88, 97])
    r = m.project(p, "Receiving Yards", 60.5, CTX)
    assert r["lean"] == "over" and r["proj"] > 60.5
    assert r["conf"] <= 0.70
    r = m.project(p, "Receiving Yards", 140.5, CTX)
    assert r["lean"] == "under"


def test_cameo_games_are_ignored():
    # Two real games at ~80 plus three 10%-snap cameos at ~5
    p = player([80, 5, 4, 82, 6], snaps=[85, 10, 12, 80, 9])
    r = m.project(p, "Receiving Yards", 70.5, CTX)
    assert r["proj"] > 70   # cameos would have pulled the average to ~35


def test_not_enough_role_games_gives_no_lean():
    assert m.project(player([50], snaps=[90]), "Receiving Yards", 40.5, CTX) is None


def test_matchup_and_wind():
    p = player([70] * 8)
    soft = {"BBB": {"games": 10, "WR": {"rec_yards": {"pg": 200, "rank": 32}}}}
    ctx = {**CTX, "dvp": soft, "league": {"WR": {"rec_yards": 150}}}
    assert m.project(p, "Receiving Yards", 70.5, ctx)["proj"] > m.project(p, "Receiving Yards", 70.5, CTX)["proj"]
    windy = {**CTX, "weather": {"roof": "open", "wind": 25, "temp": 50, "precip": 0}}
    r = m.project(p, "Receiving Yards", 70.5, windy)
    assert r["proj"] < 70 and any("wind" in x for x in r["reasons"])
    dome = {**CTX, "weather": {"roof": "dome"}}
    assert m.weather_factor(dome["weather"], ("rec_yards",)) == (1.0, None)


def test_neutral_site_and_wind_parse():
    assert m.stadium_for({"home": {"abbr": "KC"}, "venue": "GEHA Field at Arrowhead Stadium"})[3] == "open"
    assert m.stadium_for({"home": {"abbr": "KC"}, "venue": "Allianz Arena"}) is None
    assert m.stadium_for({"home": {"abbr": "SF"}, "venue": "Levi's Stadium"}) is not None
    assert m.parse_wind("10 to 15 mph") == 15 and m.parse_wind("7 mph") == 7


def test_history_freezes_at_kickoff_and_grades():
    h = {"props": {}}
    base = {"key": "k", "game_start": "2026-12-06T18:00:00+00:00", "week": "2026-W13", "stat": "Receptions",
            "book": "PrizePicks", "lean": "over", "conf": 0.6}
    m.record_props(h, [{**base, "line": 4.5}], "2026-12-06T13:00:00+00:00")
    m.record_props(h, [{**base, "line": 5.5}], "2026-12-06T19:00:00+00:00")   # after kickoff: ignored
    assert h["props"]["k"]["line"] == 4.5
    m.settle_props(h, lambda e: 6, "2026-12-07T10:00:00+00:00")
    assert h["props"]["k"]["result"] == "win"
    s = m.summarize_props(h)
    assert s["all"]["wins"] == 1 and s["plays"]["wins"] == 1 and s["last"]["label"] == "2026-W13"
    h2 = {"props": {"d": {**base, "line": 4.5}}}
    m.settle_props(h2, lambda e: "dnp", "2026-12-08T10:00:00+00:00")
    assert h2["props"]["d"]["result"] == "void"


def test_live_odds_ignored_and_td_projection():
    assert m.implied_team_total({"total": 71.5, "home_spread": 10.5}, True) == (None, None)
    assert m.implied_team_total({"total": 44.5, "home_spread": -3.5}, True)[0] == 24.0
    usage = {"T": {w: {"carries": 25.0, "targets": 32.0, "tds": 3.0} for w in range(1, 9)}}
    rb = {"team": "T", "recent": [{"week": w, "team": "T", "rush_attempts": 18, "targets": 4, "rush_tds": 1 if w % 2 else 0,
                                    "rec_tds": 0, "snap_pct": 70} for w in range(1, 9)]}
    wr3 = {"team": "T", "recent": [{"week": w, "team": "T", "rush_attempts": 0, "targets": 3, "rush_tds": 0,
                                     "rec_tds": 0, "snap_pct": 60} for w in range(1, 9)]}
    ctx = {"pos": "RB", "opp": "X", "home": True, "odds": None, "dvp": {}, "league": {}}
    hi = m.td_projection(rb, usage, ctx)["prob"]
    lo = m.td_projection(wr3, usage, {**ctx, "pos": "WR"})["prob"]
    assert 0.35 < hi <= 0.70 and lo < 0.15 and m.fair_odds(0.5) == -100


def test_calibration_and_play_rule():
    props = {}
    for i in range(40):   # receiving yards ran 8 over projection; overs hit 30/40
        props[f"r{i}"] = {"stat": "Receiving Yards", "proj": 40, "line": 45, "actual": 48 if i < 30 else 30,
                          "result": "win", "lean": "over", "conf": 0.6}
    cal = m.calibration({"props": props})
    assert cal["bias"]["Receiving Yards"] > 0 and cal["side"]["Receiving Yards"]["over"] > 0.6
    ctx = {"calib": cal}
    over = m.mark_play({"proj": 60, "prob": 0.62, "lean": "over", "conf": 0.62}, 50, "Receiving Yards", ctx)
    under = m.mark_play({"proj": 40, "prob": 0.38, "lean": "under", "conf": 0.62}, 50, "Receiving Yards", ctx)
    close = m.mark_play({"proj": 52, "prob": 0.55, "lean": "over", "conf": 0.55}, 50, "Receiving Yards", ctx)
    assert over["play"] and not under["play"] and not close["play"]
    assert m.is_play({"conf": 0.6}) and not m.is_play({"conf": 0.6, "play": False})


def test_pick_starters_promotes_next_man_up():
    order = {("DET", "RB"): ["gibbs", "montgomery", "rb3"], ("DET", "WR"): ["w1", "w2", "w3", "w4", "w5"]}
    got = m.pick_starters(order, {"gibbs", "w2"}, {"RB": 1, "WR": 3})
    assert got["montgomery"] == {"rank": 1, "for": ["gibbs"]} and "gibbs" not in got
    assert set(got) == {"montgomery", "w1", "w3", "w4"} and got["w4"]["for"] == ["w2"] and got["w1"]["for"] == []


def test_pattern_needs_enough_weeks():
    props = {}
    for w in range(13, 15):
        for i in range(80):
            props[f"{w}-{i}"] = {"stat": "Receptions", "line": 3.5, "actual": 5 if i < 60 else 2, "result": "win",
                                 "week": f"2026-W{w}", "feat": {"ssn": 0.3, "hr": 0.8, "n": 8}, "proj": 4, "lean": "over"}
    rec = {p["id"]: p for p in m.pattern_record({"props": props})}["rec_over_avg"]
    assert rec["wins"] == 120 and rec["pct"] == 75.0 and not rec["active"]       # only 2 weeks
    for w in range(15, 18):
        for i in range(10):
            props[f"{w}-{i}"] = {"stat": "Receptions", "line": 3.5, "actual": 5, "result": "win",
                                 "week": f"2026-W{w}", "feat": {"ssn": 0.3, "hr": 0.8, "n": 8}, "proj": 4, "lean": "over"}
    rec = {p["id"]: p for p in m.pattern_record({"props": props})}["rec_over_avg"]
    assert rec["active"]
    res = m.apply_patterns({"proj": 3, "prob": 0.45, "lean": "under", "conf": 0.55, "play": False, "reasons": []},
                           {"ssn": 0.2, "hr": 0.7, "n": 9}, "Receptions", {"active_patterns": ["rec_over_avg"]})
    assert res["strong"] and res["lean"] == "over" and res["conf"] == 0.6


def test_who_wins_starts_from_odds_and_flags_upsets():
    import nfl_model as m
    P = m.PowerRatings()
    base = {"season": "2026", "game_type": "REG", "location": "Home", "home_rest": "7", "away_rest": "7"}
    for i in range(6):   # AAA keeps crushing everyone
        row = {**base, "home_team": "AAA", "away_team": f"T{i}", "result": "20", "gameday": f"2026-10-0{i+1}"}
        P.update(row, P.predict(row))
    game = {**base, "home_team": "BBB", "away_team": "AAA", "home_moneyline": "-150", "away_moneyline": "130"}
    mk = m.market_home_prob("-150", "130")
    card = m.winner_card(game, P.predict(game), P, mk, 10, {})
    assert card["pick"] == "BBB" and abs(card["prob"] - mk) < 0.02   # odds decide the pick
    assert card["tag"] == "upset_watch" and card["research"] < 0.5   # research flags the dog
    assert any("AAA" in r for r in card["risks"])


def test_winner_backtest_counts():
    import nfl_model as m
    preds = [{"result": 7, "market": 0.7, "research": 0.4, "home_ml": -230, "away_ml": 190},
             {"result": -3, "market": 0.6, "research": 0.65, "home_ml": -150, "away_ml": 130}]
    r = m.winner_backtest(preds)
    assert r["picks"] == {"wins": 1, "losses": 1}
    assert r["upset_watch"]["wins"] == 0 and r["upset_watch"]["losses"] == 1


def test_rest_level():
    import nfl_model as m
    assert m.rest_level(18, 18, 0.30) == "likely"
    assert m.rest_level(18, 18, 0.12) == "risk"
    assert m.rest_level(18, 18, 0.02) is None
    assert m.rest_level(17, 18, 0.30) == "risk"
    assert m.rest_level(17, 18, 0.15) is None
    assert m.rest_level(10, 18, 0.40) is None


def test_first_td_card_sums_and_excludes_out_players():
    import nfl_model as m
    hist = {"AAA": [{"p1": [15, 2, 4, 1], "p2": [1, 8, 2, 1], "out": [10, 0, 5, 2]}] * 6,
            "BBB": [{"q1": [12, 3, 3, 1]}] * 6}
    game = {"home": {"abbr": "AAA"}, "away": {"abbr": "BBB"}, "odds": {"total": 47, "home_spread": -7}}
    card = m.first_td(game, hist, {"AAA": {"p1", "p2"}, "BBB": {"q1"}}, {})
    ids = [p["id"] for p in card["players"]]
    assert "out" not in ids and ids[0] in ("p1", "q1")
    assert card["teams"]["AAA"] > 0.5                       # favorite scores first more often
    assert sum(p["prob"] for p in card["players"]) < 1.0
