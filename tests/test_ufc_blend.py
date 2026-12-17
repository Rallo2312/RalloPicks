import sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
import update_ufc as u


def test_blend_stays_near_market():
    p = u.blend(0.70, 0.40)
    assert 0.6 < p < 0.70           # research pulls the favorite down but doesn't flip it


def test_blend_flips_on_big_edge():
    assert u.blend(0.45, 0.80) > 0.5  # a close fight with a strong research edge picks the dog


def test_blend_no_market():
    assert u.blend(None, 0.62) == 0.62
