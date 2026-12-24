import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
import book_props as bp


def test_devig_same_line():
    c = bp.consensus({"books": {"dk": [24.5, -130, 110], "fd": [24.5, -125, 105]}}, 24.5, "Points")
    assert c["n"] == 2 and 0.53 < c["p"] < 0.55


def test_shift_moves_toward_lower_line():
    p = bp.shift(0.5, 24.5, 22.5, "Points")
    assert p > 0.6
    assert bp.shift(0.5, 24.5, 14.5, "Points") is None      # too far apart
    assert bp.shift(0.5, 4.5, 3.5, "Receptions") > 0.6       # Poisson for counts


def test_apply_books_agree_and_disagree():
    res = {"prob": 0.45, "lean": "under", "conf": 0.55, "play": True, "reasons": []}
    out = bp.apply_books(dict(res), {"p": 0.40, "n": 4})
    assert out["books"]["agree"] and out["play"] and out["prob"] < 0.45
    out = bp.apply_books(dict(res, reasons=[]), {"p": 0.60, "n": 4})
    assert out["books"]["disagree"] and not out["play"]
    locked = bp.apply_books(dict(res, rest_lock=True, reasons=[]), {"p": 0.60, "n": 4})
    assert locked["play"]


def test_move_tag_and_names():
    res = bp.tag_move({"lean": "under", "reasons": []}, [["t1", 24.5], ["t2", 23.5]])
    assert res["move"]["ours"]
    assert bp.norm_name("Michael Pittman Jr.") == bp.norm_name("michael pittman")


def test_plan_saves_credits():
    assert bp.plan(100, "nba") == (None, 0)
    assert bp.plan(20000, "nfl")[1] == len(bp.MARKETS["nfl"])


def test_parse_sgo_pairs_books_and_skips_dfs():
    import datetime as dt
    now = dt.datetime(2026, 12, 24, 18, tzinfo=dt.timezone.utc)
    ev = {"status": {"startsAt": "2026-12-25T00:00:00Z"}, "players": {"JALEN_BRUNSON_1_NBA": {"name": "Jalen Brunson"}},
          "odds": {
              "points-JALEN_BRUNSON_1_NBA-game-ou-over": {"periodID": "game", "betTypeID": "ou", "sideID": "over", "statID": "points",
                  "statEntityID": "JALEN_BRUNSON_1_NBA", "fairOdds": "-110", "fairOverUnder": "27.5",
                  "byBookmaker": {"draftkings": {"odds": "-120", "overUnder": "27.5"}, "prizepicks": {"odds": "-137", "overUnder": "27.5"}}},
              "points-JALEN_BRUNSON_1_NBA-game-ou-under": {"periodID": "game", "betTypeID": "ou", "sideID": "under", "statID": "points",
                  "statEntityID": "JALEN_BRUNSON_1_NBA", "fairOdds": "110",
                  "byBookmaker": {"draftkings": {"odds": "100", "overUnder": "27.5"}, "prizepicks": {"odds": "-137", "overUnder": "27.5"}}},
          }}
    props, unmapped = bp.parse_sgo([ev], "nba", now, dt.timedelta(hours=30))
    e = props[bp.norm_name("Jalen Brunson") + "|Points"]
    assert list(e["books"]) == ["draftkings"] and not unmapped
    assert bp.consensus(e, 27.5, "Points")["p"] > 0.5
