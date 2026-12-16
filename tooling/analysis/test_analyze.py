"""Unit tests for the WP9 statistics helpers (synthetic data only).

    python -m unittest test_analyze.py
"""

import math
import unittest

import numpy as np

import analyze as a


class Helpers(unittest.TestCase):
    def test_hodges_lehmann_is_median_of_walsh_averages(self):
        d = np.array([1.0, 2.0, 4.0])
        # Walsh averages: 1, 1.5, 2.5, 2, 3, 4 -> median 2.25
        self.assertAlmostEqual(a.walsh_median(d), 2.25)

    def test_holm_is_monotone_and_keeps_none(self):
        self.assertEqual(a.holm([0.01, None, 0.04, 0.03]), [0.03, None, 0.06, 0.06])

    def test_wilson_matches_known_value(self):
        lo, hi = a.wilson(8, 10)
        self.assertAlmostEqual(lo, 0.4902, places=4)
        self.assertAlmostEqual(hi, 0.9433, places=4)

    def test_kendall_w_perfect_agreement_is_one(self):
        m = np.array([[1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4]], dtype=float)
        self.assertAlmostEqual(a.kendall_w(m), 1.0)

    def test_rank_biserial_all_negative_is_minus_one(self):
        self.assertEqual(a.rank_biserial(np.array([-1.0, -2.0, 0.0, -3.0])), -1.0)

    def test_paired_test_log_ratio_and_reproducible_ci(self):
        b = {f"M{i:02d}": 100.0 * (i + 1) for i in range(10)}
        x = {k: v * 2.0 for k, v in b.items()}
        t1 = a.paired_test(x, b, log_scale=True)
        t2 = a.paired_test(x, b, log_scale=True)
        self.assertEqual(t1["status"], "PASS")
        self.assertAlmostEqual(t1["ratio"], 2.0)
        self.assertEqual(t1["ci95"], t2["ci95"])
        self.assertEqual(t1["referenceWins"], 10)

    def test_paired_test_drops_unpaired_models(self):
        t = a.paired_test({"M01": 1.0, "M02": 3.0, "M03": 5.0}, {"M01": 2.0, "M03": 1.0, "M04": 9.0}, log_scale=False)
        self.assertEqual(t["nPairs"], 2)
        self.assertEqual(t["unpairedModels"], ["M02", "M04"])

    def test_paired_test_needs_two_pairs(self):
        t = a.paired_test({"M01": 1.0}, {"M01": 2.0}, log_scale=False)
        self.assertEqual(t["status"], "NOT_RUN")


if __name__ == "__main__":
    unittest.main()
