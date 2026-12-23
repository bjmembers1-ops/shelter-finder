"""Unit tests for the care-first rule.

Run from the project folder:
    python -m unittest discover -s recommender
"""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from audit_shelter_rules import EXPECTED, audit  # noqa: E402
from shelter_rules import (  # noqa: E402
    DAILY_CARE,
    OBSERVATION_PLAN,
    SUITABLE_HOUSING,
    Answer,
    CareType,
    Decision,
    Shelter,
    Status,
    assess,
    explain_ko,
    recommend_care_first,
    recommend_distance_first,
)

Y, N, U = Answer.YES, Answer.NO, Answer.UNKNOWN


def shelter(name, km, housing=U, daily=U, observation=U, authorised=True):
    return Shelter(name, km, {SUITABLE_HOUSING: housing, DAILY_CARE: daily, OBSERVATION_PLAN: observation}, authorised)


class AssessTests(unittest.TestCase):
    def test_all_yes_is_confirmed(self):
        self.assertIs(assess(shelter("A", 1, Y, Y), CareType.ORDINARY).status, Status.CONFIRMED)

    def test_any_no_excludes_even_with_unknowns(self):
        result = assess(shelter("A", 1, N, U), CareType.ORDINARY)
        self.assertIs(result.status, Status.EXCLUDED)
        self.assertEqual(result.no_items, (SUITABLE_HOUSING,))

    def test_unknown_without_no_needs_info(self):
        result = assess(shelter("A", 1, Y, U), CareType.ORDINARY)
        self.assertIs(result.status, Status.NEEDS_INFO)
        self.assertEqual(result.unknown_items, (DAILY_CARE,))

    def test_missing_answer_counts_as_unknown(self):
        self.assertIs(assess(Shelter("A", 1, {SUITABLE_HOUSING: Y}), CareType.ORDINARY).status, Status.NEEDS_INFO)

    def test_observation_only_required_for_extra_care(self):
        s = shelter("A", 1, Y, Y, N)
        self.assertIs(assess(s, CareType.ORDINARY).status, Status.CONFIRMED)
        self.assertIs(assess(s, CareType.EXTRA_OBSERVATION).status, Status.EXCLUDED)


class RecommendTests(unittest.TestCase):
    def test_picks_nearest_confirmed(self):
        rec = recommend_care_first([shelter("Far", 8, Y, Y), shelter("Near", 4, Y, Y)], CareType.ORDINARY)
        self.assertIs(rec.decision, Decision.SELECT)
        self.assertEqual(rec.selected.name, "Near")

    def test_skips_nearer_unconfirmed(self):
        rec = recommend_care_first([shelter("Near", 4, Y, U), shelter("Far", 8, Y, Y)], CareType.ORDINARY)
        self.assertEqual(rec.selected.name, "Far")

    def test_holds_and_lists_unknowns_when_nothing_confirmed(self):
        rec = recommend_care_first([shelter("Near", 4, Y, U), shelter("Far", 8, N, Y)], CareType.ORDINARY)
        self.assertIs(rec.decision, Decision.REQUEST_INFO)
        self.assertEqual([(a.shelter.name, a.unknown_items) for a in rec.needing_info()], [("Near", (DAILY_CARE,))])

    def test_search_elsewhere_when_all_excluded(self):
        rec = recommend_care_first([shelter("Near", 4, N, Y), shelter("Far", 8, Y, N)], CareType.ORDINARY)
        self.assertIs(rec.decision, Decision.SEARCH_ELSEWHERE)
        self.assertEqual(len(rec.excluded()), 2)

    def test_unauthorised_shelters_are_never_selected(self):
        rec = recommend_care_first([shelter("Near", 1, Y, Y, authorised=False), shelter("Far", 9, Y, Y)], CareType.ORDINARY)
        self.assertEqual(rec.selected.name, "Far")
        self.assertEqual([s.name for s in rec.not_authorised], ["Near"])

    def test_distance_first_ignores_care(self):
        self.assertEqual(recommend_distance_first([shelter("Far", 8, Y, Y), shelter("Near", 4, N, N)]).name, "Near")

    def test_korean_explanation_names_missing_items(self):
        rec = recommend_care_first([shelter("Near", 4, Y, U)], CareType.ORDINARY)
        self.assertIn("일상 돌봄", explain_ko(rec))


class PaperCountTests(unittest.TestCase):
    def test_counts_match_the_paper(self):
        for care_type, expected in EXPECTED.items():
            with self.subTest(care_type=care_type.value):
                self.assertEqual(audit(care_type)["summary"], expected)


if __name__ == "__main__":
    unittest.main()
