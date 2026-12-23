"""Care-first shelter recommendation rule for Shelter Finder.

The rule answers one question: which shelter should a stray dog go to?

1. Only shelters with the authority to take this dog are considered.
2. Each required care item is answered Yes, No or Unknown by a person who
   can commit space and care for the dog's arrival time and stay.
3. A shelter with any No is excluded for this request. A shelter with every
   item Yes is a confirmed candidate. Otherwise it needs more information.
4. The nearest confirmed candidate is selected. With no confirmed candidate,
   the rule asks for the missing answers instead of guessing. If every
   shelter is excluded, the search moves on to other shelters.

A plain distance-first rule is included for comparison: it always picks the
nearest authorised shelter, whatever the care answers say.

Standard library only (Python 3.10 or newer).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Iterable, Mapping


class Answer(str, Enum):
    YES = "yes"
    NO = "no"
    UNKNOWN = "unknown"


class CareType(str, Enum):
    ORDINARY = "ordinary"
    EXTRA_OBSERVATION = "extra_observation"


class Status(str, Enum):
    CONFIRMED = "confirmed"
    NEEDS_INFO = "needs_info"
    EXCLUDED = "excluded"


class Decision(str, Enum):
    SELECT = "select"
    REQUEST_INFO = "request_info"
    SEARCH_ELSEWHERE = "search_elsewhere"


SUITABLE_HOUSING = "suitable_housing"
DAILY_CARE = "daily_care"
OBSERVATION_PLAN = "observation_plan"

REQUIREMENTS: dict[CareType, tuple[str, ...]] = {
    CareType.ORDINARY: (SUITABLE_HOUSING, DAILY_CARE),
    CareType.EXTRA_OBSERVATION: (SUITABLE_HOUSING, DAILY_CARE, OBSERVATION_PLAN),
}

REQUIREMENT_LABELS_KO: dict[str, str] = {
    SUITABLE_HOUSING: "적합한 보호 공간",
    DAILY_CARE: "일상 돌봄",
    OBSERVATION_PLAN: "요청 시 추가 관찰",
}


@dataclass(frozen=True)
class Shelter:
    """One shelter as seen by a single placement request."""

    name: str
    distance_km: float
    answers: Mapping[str, Answer] = field(default_factory=dict)
    authorised: bool = True

    def answer(self, requirement: str) -> Answer:
        """A missing answer counts as Unknown, never as Yes or No."""
        return self.answers.get(requirement, Answer.UNKNOWN)


@dataclass(frozen=True)
class Assessment:
    shelter: Shelter
    status: Status
    unknown_items: tuple[str, ...]
    no_items: tuple[str, ...]


@dataclass(frozen=True)
class Recommendation:
    decision: Decision
    selected: Shelter | None
    assessments: tuple[Assessment, ...]
    not_authorised: tuple[Shelter, ...] = ()

    def needing_info(self) -> tuple[Assessment, ...]:
        return tuple(a for a in self.assessments if a.status is Status.NEEDS_INFO)

    def excluded(self) -> tuple[Assessment, ...]:
        return tuple(a for a in self.assessments if a.status is Status.EXCLUDED)


def assess(shelter: Shelter, care_type: CareType) -> Assessment:
    required = REQUIREMENTS[care_type]
    no_items = tuple(r for r in required if shelter.answer(r) is Answer.NO)
    unknown_items = tuple(r for r in required if shelter.answer(r) is Answer.UNKNOWN)
    if no_items:
        status = Status.EXCLUDED
    elif unknown_items:
        status = Status.NEEDS_INFO
    else:
        status = Status.CONFIRMED
    return Assessment(shelter, status, unknown_items, no_items)


def _by_distance(shelter: Shelter) -> tuple[float, str]:
    return (shelter.distance_km, shelter.name)


def recommend_care_first(shelters: Iterable[Shelter], care_type: CareType) -> Recommendation:
    """Apply the care-first rule (check care first, then compare distance)."""
    shelters = list(shelters)
    authorised = sorted((s for s in shelters if s.authorised), key=_by_distance)
    not_authorised = tuple(s for s in shelters if not s.authorised)
    assessments = tuple(assess(s, care_type) for s in authorised)

    confirmed = [a.shelter for a in assessments if a.status is Status.CONFIRMED]
    if confirmed:
        return Recommendation(Decision.SELECT, confirmed[0], assessments, not_authorised)
    if any(a.status is Status.NEEDS_INFO for a in assessments):
        return Recommendation(Decision.REQUEST_INFO, None, assessments, not_authorised)
    return Recommendation(Decision.SEARCH_ELSEWHERE, None, assessments, not_authorised)


def recommend_distance_first(shelters: Iterable[Shelter]) -> Shelter | None:
    """Comparison rule: the nearest authorised shelter, ignoring care answers."""
    authorised = sorted((s for s in shelters if s.authorised), key=_by_distance)
    return authorised[0] if authorised else None


def explain_ko(recommendation: Recommendation) -> str:
    """A short Korean explanation of a recommendation, for display."""
    label = lambda items: ", ".join(REQUIREMENT_LABELS_KO.get(i, i) for i in items)
    if recommendation.decision is Decision.SELECT:
        s = recommendation.selected
        return f"{s.name}({s.distance_km:g} km)를 선택합니다. 필요한 돌봄 항목에 모두 '예'라고 답한 보호소 중 가장 가깝습니다."
    if recommendation.decision is Decision.REQUEST_INFO:
        lines = ["확인된 보호소가 없어 선택을 보류합니다. 다음 항목의 답변이 필요합니다."]
        for a in recommendation.needing_info():
            lines.append(f"- {a.shelter.name}: {label(a.unknown_items)}")
        return "\n".join(lines)
    lines = ["모든 보호소가 제외되었습니다. 이 개를 맡을 수 있는 다른 보호소를 찾아야 합니다."]
    for a in recommendation.excluded():
        lines.append(f"- {a.shelter.name}: '아니요' 항목 {label(a.no_items)}")
    return "\n".join(lines)
