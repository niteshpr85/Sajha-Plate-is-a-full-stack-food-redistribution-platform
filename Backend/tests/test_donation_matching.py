import unittest

from services.donation_matching import MATCH_WEIGHTS, rank_ngo_for_offer


class DonationMatchingTests(unittest.TestCase):
    def setUp(self):
        self.now_ms = 1_800_000_000_000
        self.offer = {
            "category": "Cooked meal",
            "quantity": 8,
            "unit": "kg",
            "servings": 40,
            "lat": 26.85,
            "lng": 81.0,
            "pickup_deadline_ms": self.now_ms + 4 * 60 * 60 * 1000,
        }

    def test_ranks_distance_category_servings_and_pickup_workload(self):
        matching_need = {
            "category": "Cooked meal",
            "min_quantity": 30,
            "max_quantity": 50,
            "unit": "servings",
        }
        close_ngo = {"lat": 26.85, "lng": 81.0}
        distant_ngo = {"lat": 28.6, "lng": 77.2}
        incompatible_ngo = {"lat": 26.85, "lng": 81.0}

        close_match = rank_ngo_for_offer(
            self.offer, close_ngo, [matching_need], self.now_ms, active_pickup_count=0
        )
        distant_match = rank_ngo_for_offer(
            self.offer, distant_ngo, [matching_need], self.now_ms, active_pickup_count=1
        )
        incompatible_match = rank_ngo_for_offer(
            self.offer,
            incompatible_ngo,
            [{**matching_need, "category": "Fresh produce"}],
            self.now_ms,
            active_pickup_count=2,
        )

        self.assertGreater(close_match["score"], distant_match["score"])
        self.assertGreater(distant_match["score"], incompatible_match["score"])
        self.assertEqual(close_match["distanceKm"], 0)
        self.assertEqual(close_match["availableServings"], 40)
        self.assertEqual(close_match["requiredServings"], 30)
        self.assertEqual(close_match["requiredServingsMax"], 50)
        self.assertEqual(close_match["factorScores"]["pickup_availability"], 100)
        self.assertEqual(distant_match["factorScores"]["pickup_availability"], 70)
        self.assertEqual(incompatible_match["factorScores"]["category"], 0)
        self.assertEqual(incompatible_match["factorScores"]["demand"], 0)

    def test_quantity_shortfall_and_missing_information_are_not_perfect_matches(self):
        shortfall = rank_ngo_for_offer(
            {**self.offer, "servings": 10},
            {"lat": 26.85, "lng": 81.0},
            [{
                "category": "Cooked meal",
                "min_quantity": 40,
                "max_quantity": 60,
                "unit": "servings",
            }],
            self.now_ms,
        )
        missing = rank_ngo_for_offer(
            {**self.offer, "lat": None, "lng": None, "pickup_deadline_ms": None},
            {"lat": None, "lng": None},
            [],
            self.now_ms,
            active_pickup_count=None,
        )

        self.assertEqual(shortfall["factorScores"]["demand"], 19)
        self.assertLess(shortfall["score"], 100)
        self.assertEqual(missing["distanceKm"], None)
        self.assertEqual(missing["factorScores"]["distance"], 0)
        self.assertEqual(missing["factorScores"]["urgency"], 0)
        self.assertEqual(missing["factorScores"]["pickup_availability"], 0)
        self.assertLess(missing["factorScores"]["category"], 100)
        self.assertLess(missing["score"], 25)

    def test_weights_can_be_overridden_and_defaults_match_documented_shares(self):
        close = rank_ngo_for_offer(
            self.offer,
            {"lat": 26.85, "lng": 81.0},
            [],
            self.now_ms,
            weights={"distance": 1, "category": 0, "demand": 0, "pickup_availability": 0, "urgency": 0},
        )
        distant = rank_ngo_for_offer(
            self.offer,
            {"lat": 28.6, "lng": 77.2},
            [],
            self.now_ms,
            weights={"distance": 1, "category": 0, "demand": 0, "pickup_availability": 0, "urgency": 0},
        )

        self.assertEqual(sum(MATCH_WEIGHTS.values()), 1)
        self.assertEqual(close["score"], 100)
        self.assertEqual(distant["score"], 0)


if __name__ == "__main__":
    unittest.main()
