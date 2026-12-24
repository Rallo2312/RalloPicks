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
