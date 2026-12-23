"""Exhaustive audit of the care-first rule against the distance-first rule.

Two imaginary shelters, A at 4 km and B at 8 km, are both assumed to have the
authority to take the dog. Every combination of Yes / No / Unknown answers is
tried once: 9 x 9 = 81 situations for ordinary care and 27 x 27 = 729 for
care that needs an extra observation plan.

A second test starts from each situation where the care-first rule selected a
shelter, changes one Yes at the selected shelter to Unknown, and applies the
rule again.

The counts describe imaginary situations. They say nothing about how often a
situation happens at a real shelter.

Usage:
    python recommender/audit_shelter_rules.py [--out reports/recommender]
"""

from __future__ import annotations

import argparse
import csv
import itertools
import json
import platform
import sys
from collections import Counter
from dataclasses import replace
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from shelter_rules import (  # noqa: E402
    REQUIREMENTS,
    Answer,
    CareType,
    Decision,
    Shelter,
    Status,
    assess,
    recommend_care_first,
    recommend_distance_first,
)

NEAR_KM = 4.0
FAR_KM = 8.0
ANSWERS = (Answer.YES, Answer.NO, Answer.UNKNOWN)

# Counts reported in the paper, used by --check and by the unit tests.
EXPECTED = {
    CareType.ORDINARY: {
        "situations": 81,
        "distance_first": {"all_yes": 9, "needs_info": 27, "has_no": 45},
        "care_first": {"near": 9, "far": 8, "request_info": 39, "both_excluded": 25},
        "far_only": {"near_excluded": 5, "near_needs_info": 3},
        "downgrade": {"tests": 34, "switched": 2, "request_info": 32, "distinct_final": 30},
    },
    CareType.EXTRA_OBSERVATION: {
        "situations": 729,
        "distance_first": {"all_yes": 27, "needs_info": 189, "has_no": 513},
        "care_first": {"near": 27, "far": 26, "request_info": 315, "both_excluded": 361},
        "far_only": {"near_excluded": 19, "near_needs_info": 7},
        "downgrade": {"tests": 159, "switched": 3, "request_info": 156, "distinct_final": 150},
    },
}


def code(answers: dict[str, Answer], care_type: CareType) -> str:
    """Compact answer code such as 'YU' or 'YNY', in requirement order."""
    return "".join(answers[r].value[0].upper() for r in REQUIREMENTS[care_type])


def shelter_pairs(care_type: CareType):
    required = REQUIREMENTS[care_type]
    combos = [dict(zip(required, values)) for values in itertools.product(ANSWERS, repeat=len(required))]
    for a_answers, b_answers in itertools.product(combos, combos):
        yield Shelter("A", NEAR_KM, a_answers), Shelter("B", FAR_KM, b_answers)


def outcome(recommendation) -> str:
    if recommendation.decision is Decision.SELECT:
        return recommendation.selected.name
    return recommendation.decision.value


def audit(care_type: CareType) -> dict:
    situations, downgrades = [], []
    distance_first, care_first, far_only = Counter(), Counter(), Counter()
    down = Counter()
    distinct_final = set()

    for index, (a, b) in enumerate(shelter_pairs(care_type), start=1):
        nearest = recommend_distance_first([a, b])
        nearest_status = assess(nearest, care_type).status
        distance_first[{Status.CONFIRMED: "all_yes", Status.NEEDS_INFO: "needs_info", Status.EXCLUDED: "has_no"}[nearest_status]] += 1

        rec = recommend_care_first([a, b], care_type)
        a_status = assess(a, care_type).status
        if rec.decision is Decision.SELECT and rec.selected.name == "A":
            care_first["near"] += 1
        elif rec.decision is Decision.SELECT:
            care_first["far"] += 1
            far_only["near_excluded" if a_status is Status.EXCLUDED else "near_needs_info"] += 1
        elif rec.decision is Decision.REQUEST_INFO:
            care_first["request_info"] += 1
        else:
            care_first["both_excluded"] += 1

        extra_km = FAR_KM - NEAR_KM if rec.selected is not None and rec.selected.name == "B" else 0.0
        situations.append({
            "situation": index,
            "a_answers": code(a.answers, care_type),
            "b_answers": code(b.answers, care_type),
            "distance_first_choice": nearest.name,
            "distance_first_status": nearest_status.value,
            "care_first_outcome": outcome(rec),
            "extra_km": extra_km,
        })

        if rec.decision is not Decision.SELECT:
            continue
        for requirement in REQUIREMENTS[care_type]:
            chosen = rec.selected
            if chosen.answer(requirement) is not Answer.YES:
                continue
            changed = replace(chosen, answers={**chosen.answers, requirement: Answer.UNKNOWN})
            new_a, new_b = (changed, b) if chosen.name == "A" else (a, changed)
            after = recommend_care_first([new_a, new_b], care_type)
            down["tests"] += 1
            if after.decision is Decision.SELECT and after.selected.name != chosen.name:
                down["switched"] += 1
            elif after.decision is Decision.REQUEST_INFO:
                down["request_info"] += 1
            final_pair = (code(new_a.answers, care_type), code(new_b.answers, care_type))
            distinct_final.add(final_pair)
            downgrades.append({
                "situation": index,
                "selected_before": chosen.name,
                "changed_requirement": requirement,
                "a_answers_after": final_pair[0],
                "b_answers_after": final_pair[1],
                "outcome_after": outcome(after),
            })

    down["distinct_final"] = len(distinct_final)
    summary = {
        "situations": len(situations),
        "distance_first": {k: distance_first[k] for k in ("all_yes", "needs_info", "has_no")},
        "care_first": {k: care_first[k] for k in ("near", "far", "request_info", "both_excluded")},
        "far_only": {k: far_only[k] for k in ("near_excluded", "near_needs_info")},
        "downgrade": {k: down[k] for k in ("tests", "switched", "request_info", "distinct_final")},
    }
    return {"summary": summary, "situations": situations, "downgrades": downgrades}


def write_csv(path: Path, rows: list[dict]) -> None:
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "reports" / "recommender"),
                        help="folder for the CSV and JSON results")
    parser.add_argument("--check", action="store_true", help="exit with an error if any count differs from the paper")
    args = parser.parse_args(argv)

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    results = {"python": platform.python_version(), "near_km": NEAR_KM, "far_km": FAR_KM, "care_types": {}}
    mismatches = []

    for care_type in CareType:
        result = audit(care_type)
        write_csv(out / f"{care_type.value}_situations.csv", result["situations"])
        write_csv(out / f"{care_type.value}_downgrades.csv", result["downgrades"])
        results["care_types"][care_type.value] = result["summary"]
        if result["summary"] != EXPECTED[care_type]:
            mismatches.append(care_type.value)

        s = result["summary"]
        print(f"[{care_type.value}] {s['situations']} situations")
        print(f"  distance-first nearest shelter: all yes {s['distance_first']['all_yes']}, "
              f"needs info {s['distance_first']['needs_info']}, has a No {s['distance_first']['has_no']}")
        print(f"  care-first: near {s['care_first']['near']}, far {s['care_first']['far']}, "
              f"request info {s['care_first']['request_info']}, both excluded {s['care_first']['both_excluded']}")
        print(f"  one Yes -> Unknown: {s['downgrade']['tests']} tests, {s['downgrade']['switched']} switched, "
              f"{s['downgrade']['request_info']} request info, {s['downgrade']['distinct_final']} distinct final answers")

    results["matches_paper"] = not mismatches
    (out / "summary.json").write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Results written to {out}")
    print("All counts match the paper." if not mismatches else f"Counts differ from the paper: {', '.join(mismatches)}")
    return 1 if (args.check and mismatches) else 0


if __name__ == "__main__":
    raise SystemExit(main())
