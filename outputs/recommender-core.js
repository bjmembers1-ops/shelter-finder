/* Care-first placement rule, browser version.
 * Mirrors recommender/shelter_rules.py; the Python audit checks the same counts.
 * Runs in the browser with no server, so it also works on GitHub Pages. */
(() => {
  "use strict";

  const Answer = Object.freeze({ YES: "yes", NO: "no", UNKNOWN: "unknown" });
  const CareType = Object.freeze({ ORDINARY: "ordinary", EXTRA: "extra_observation" });
  const Status = Object.freeze({ CONFIRMED: "confirmed", NEEDS_INFO: "needs_info", EXCLUDED: "excluded" });
  const Decision = Object.freeze({ SELECT: "select", REQUEST_INFO: "request_info", SEARCH_ELSEWHERE: "search_elsewhere" });

  const REQUIREMENTS = Object.freeze({
    [CareType.ORDINARY]: Object.freeze(["suitable_housing", "daily_care"]),
    [CareType.EXTRA]: Object.freeze(["suitable_housing", "daily_care", "observation_plan"])
  });

  const LABELS = Object.freeze({
    suitable_housing: "Suitable housing",
    daily_care: "Daily care",
    observation_plan: "Extra observation plan"
  });

  const answerOf = (shelter, requirement) => {
    const value = shelter.answers?.[requirement];
    return value === Answer.YES || value === Answer.NO ? value : Answer.UNKNOWN;
  };

  function assess(shelter, careType) {
    const required = REQUIREMENTS[careType];
    const noItems = required.filter((r) => answerOf(shelter, r) === Answer.NO);
    const unknownItems = required.filter((r) => answerOf(shelter, r) === Answer.UNKNOWN);
    const status = noItems.length ? Status.EXCLUDED : unknownItems.length ? Status.NEEDS_INFO : Status.CONFIRMED;
    return { shelter, status, noItems, unknownItems };
  }

  const byDistance = (a, b) => (a.distanceKm - b.distanceKm) || String(a.name).localeCompare(String(b.name));

  function recommendCareFirst(shelters, careType) {
    const authorised = shelters.filter((s) => s.authorised !== false).sort(byDistance);
    const notAuthorised = shelters.filter((s) => s.authorised === false);
    const assessments = authorised.map((s) => assess(s, careType));
    const confirmed = assessments.find((a) => a.status === Status.CONFIRMED);
    let decision = Decision.SEARCH_ELSEWHERE;
    if (confirmed) decision = Decision.SELECT;
    else if (assessments.some((a) => a.status === Status.NEEDS_INFO)) decision = Decision.REQUEST_INFO;
    return { decision, selected: confirmed ? confirmed.shelter : null, assessments, notAuthorised };
  }

  function recommendDistanceFirst(shelters) {
    return shelters.filter((s) => s.authorised !== false).sort(byDistance)[0] || null;
  }

  function distanceKm(from, to) {
    const rad = (deg) => (deg * Math.PI) / 180;
    const dLat = rad(to.lat - from.lat);
    const dLng = rad(to.lng - from.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  /* Exhaustive check with two imaginary shelters at 4 km and 8 km. */
  const EXPECTED = Object.freeze({
    [CareType.ORDINARY]: {
      situations: 81,
      distanceFirst: { allYes: 9, needsInfo: 27, hasNo: 45 },
      careFirst: { near: 9, far: 8, requestInfo: 39, bothExcluded: 25 },
      downgrade: { tests: 34, switched: 2, requestInfo: 32, distinctFinal: 30 }
    },
    [CareType.EXTRA]: {
      situations: 729,
      distanceFirst: { allYes: 27, needsInfo: 189, hasNo: 513 },
      careFirst: { near: 27, far: 26, requestInfo: 315, bothExcluded: 361 },
      downgrade: { tests: 159, switched: 3, requestInfo: 156, distinctFinal: 150 }
    }
  });

  function combos(required) {
    const values = [Answer.YES, Answer.NO, Answer.UNKNOWN];
    return required.reduce((acc, r) => acc.flatMap((c) => values.map((v) => ({ ...c, [r]: v }))), [{}]);
  }

  const code = (answers, required) => required.map((r) => answers[r][0].toUpperCase()).join("");

  function audit(careType) {
    const required = REQUIREMENTS[careType];
    const all = combos(required);
    const out = {
      situations: 0,
      distanceFirst: { allYes: 0, needsInfo: 0, hasNo: 0 },
      careFirst: { near: 0, far: 0, requestInfo: 0, bothExcluded: 0 },
      downgrade: { tests: 0, switched: 0, requestInfo: 0, distinctFinal: 0 }
    };
    const finals = new Set();
    for (const aAnswers of all) {
      for (const bAnswers of all) {
        const a = { name: "A", distanceKm: 4, answers: aAnswers };
        const b = { name: "B", distanceKm: 8, answers: bAnswers };
        out.situations += 1;
        const nearestStatus = assess(recommendDistanceFirst([a, b]), careType).status;
        out.distanceFirst[{ confirmed: "allYes", needs_info: "needsInfo", excluded: "hasNo" }[nearestStatus]] += 1;
        const rec = recommendCareFirst([a, b], careType);
        if (rec.decision === Decision.SELECT) out.careFirst[rec.selected.name === "A" ? "near" : "far"] += 1;
        else out.careFirst[rec.decision === Decision.REQUEST_INFO ? "requestInfo" : "bothExcluded"] += 1;
        if (rec.decision !== Decision.SELECT) continue;
        for (const r of required) {
          if (rec.selected.answers[r] !== Answer.YES) continue;
          const changed = { ...rec.selected, answers: { ...rec.selected.answers, [r]: Answer.UNKNOWN } };
          const pair = rec.selected.name === "A" ? [changed, b] : [a, changed];
          const after = recommendCareFirst(pair, careType);
          out.downgrade.tests += 1;
          if (after.decision === Decision.SELECT && after.selected.name !== rec.selected.name) out.downgrade.switched += 1;
          else if (after.decision === Decision.REQUEST_INFO) out.downgrade.requestInfo += 1;
          finals.add(code(pair[0].answers, required) + "|" + code(pair[1].answers, required));
        }
      }
    }
    out.downgrade.distinctFinal = finals.size;
    return out;
  }

  window.ShelterRecommender = Object.freeze({
    Answer, CareType, Status, Decision, REQUIREMENTS, LABELS, EXPECTED,
    assess, recommendCareFirst, recommendDistanceFirst, distanceKm, audit
  });
})();
