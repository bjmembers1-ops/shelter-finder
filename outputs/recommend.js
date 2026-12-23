/* Placement helper page. All logic runs in the browser (GitHub Pages friendly). */
(() => {
  "use strict";
  const R = window.ShelterRecommender;
  const backend = window.ShelterBackend;
  const $ = (id) => document.getElementById(id);

  const state = { careType: R.CareType.ORDINARY, origin: null, candidates: [], directory: [] };
  let nextKey = 1;

  const STATUS_TEXT = {
    confirmed: "Confirmed",
    needs_info: "Needs answers",
    excluded: "Excluded"
  };

  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (value === true) node.setAttribute(key, "");
      else if (value !== false && value != null) node.setAttribute(key, value);
    }
    for (const child of [].concat(children)) if (child != null) node.append(child);
    return node;
  }

  const round1 = (n) => Math.round(n * 10) / 10;
  const labelList = (items) => items.map((i) => R.LABELS[i] || i).join(", ");

  function computedDistance(candidate) {
    if (!state.origin || !candidate.coords) return null;
    return round1(R.distanceKm(state.origin, candidate.coords));
  }

  function effectiveDistance(candidate) {
    if (candidate.distanceKm != null && !candidate.autoDistance) return candidate.distanceKm;
    const auto = computedDistance(candidate);
    return auto != null ? auto : candidate.distanceKm;
  }

  function addCandidate(fields) {
    state.candidates.push({
      key: nextKey++,
      name: fields.name || "",
      distanceKm: fields.distanceKm ?? null,
      autoDistance: fields.distanceKm == null,
      coords: fields.coords || null,
      authorised: true,
      answers: { ...(fields.answers || {}) },
      fromDirectory: Boolean(fields.fromDirectory)
    });
    render();
  }

  /* ---------- Candidate cards ---------- */
  function answerSelect(candidate, requirement) {
    const select = el("select", {
      "aria-label": `${R.LABELS[requirement]} for ${candidate.name || "this shelter"}`,
      onchange: (event) => { candidate.answers[requirement] = event.target.value; render(); }
    }, [
      el("option", { value: "unknown", text: "Unknown" }),
      el("option", { value: "yes", text: "Yes" }),
      el("option", { value: "no", text: "No" })
    ]);
    select.value = candidate.answers[requirement] || "unknown";
    return el("label", { class: "field" }, [R.LABELS[requirement], select]);
  }

  function renderCandidates(assessByKey) {
    const list = $("candidates");
    list.replaceChildren();
    if (!state.candidates.length) {
      list.append(el("p", { class: "empty", text: "No candidate shelters yet." }));
      return;
    }
    for (const candidate of state.candidates) {
      const assessment = assessByKey.get(candidate.key);
      const badge = !candidate.authorised
        ? el("span", { class: "badge off", text: "Not authorised" })
        : effectiveDistance(candidate) == null
          ? el("span", { class: "badge off", text: "Needs distance" })
          : el("span", { class: `badge ${assessment.status}`, text: STATUS_TEXT[assessment.status] });

      const nameInput = el("input", {
        type: "text", value: candidate.name, placeholder: "Shelter name", "aria-label": "Shelter name",
        oninput: (event) => { candidate.name = event.target.value; renderResult(); }
      });
      const auto = computedDistance(candidate);
      const distanceInput = el("input", {
        type: "number", min: "0", step: "0.1", inputmode: "decimal", "aria-label": "Distance in km",
        value: effectiveDistance(candidate) ?? "",
        oninput: (event) => {
          const value = event.target.value === "" ? null : Number(event.target.value);
          candidate.distanceKm = Number.isFinite(value) && value >= 0 ? value : null;
          candidate.autoDistance = candidate.distanceKm == null;
          renderResult();
        },
        onchange: () => render()
      });
      const authorised = el("input", {
        type: "checkbox", checked: candidate.authorised,
        onchange: (event) => { candidate.authorised = event.target.checked; render(); }
      });

      list.append(el("article", { class: "card" }, [
        el("div", { class: "card-head" }, [nameInput, badge,
          el("button", { type: "button", class: "link", text: "Remove",
            onclick: () => { state.candidates = state.candidates.filter((c) => c !== candidate); render(); } })]),
        el("div", { class: "meta-row" }, [
          el("label", { class: "field" }, ["Distance (km)", distanceInput]),
          el("label", { class: "check" }, [authorised, "Has authority to take this dog"])
        ]),
        auto != null && candidate.autoDistance
          ? el("p", { class: "small-note", text: "Distance calculated from the found location and this shelter's map coordinates." })
          : null,
        el("div", { class: "answers" }, R.REQUIREMENTS[state.careType].map((r) => answerSelect(candidate, r)))
      ]));
    }
  }

  /* ---------- Recommendation ---------- */
  function readyShelters() {
    return state.candidates
      .filter((c) => effectiveDistance(c) != null)
      .map((c) => ({
        key: c.key,
        name: c.name.trim() || `Shelter ${c.key}`,
        distanceKm: effectiveDistance(c),
        authorised: c.authorised,
        answers: c.answers
      }));
  }

  function renderResult() {
    const box = $("result");
    const shelters = readyShelters();
    const missingDistance = state.candidates.filter((c) => effectiveDistance(c) == null);
    box.replaceChildren();

    if (!shelters.some((s) => s.authorised)) {
      box.className = "result idle";
      box.textContent = state.candidates.length
        ? "Give at least one authorised candidate a distance to see a recommendation."
        : "Add at least one candidate shelter with a distance.";
      return new Map();
    }

    const rec = R.recommendCareFirst(shelters, state.careType);
    const assessByKey = new Map(rec.assessments.map((a) => [a.shelter.key, a]));
    box.className = `result ${rec.decision}`;

    if (rec.decision === R.Decision.SELECT) {
      box.append(
        el("h3", { text: `Recommended: ${rec.selected.name} (${rec.selected.distanceKm} km)` }),
        el("p", { text: "Every required care item was answered Yes, and this is the nearest shelter where that is true." })
      );
    } else if (rec.decision === R.Decision.REQUEST_INFO) {
      box.append(
        el("h3", { text: "Hold the placement and ask for answers" }),
        el("p", { text: "No shelter has answered Yes to every required item yet. Ask these shelters before choosing:" }),
        el("ul", {}, rec.assessments.filter((a) => a.status === R.Status.NEEDS_INFO)
          .map((a) => el("li", { text: `${a.shelter.name} (${a.shelter.distanceKm} km): ${labelList(a.unknownItems)}` })))
      );
    } else {
      box.append(
        el("h3", { text: "Every candidate is excluded" }),
        el("p", { text: "Each shelter answered No to at least one required item. Look for another shelter with the authority to take this dog." }),
        el("ul", {}, rec.assessments.map((a) => el("li", { text: `${a.shelter.name}: No for ${labelList(a.noItems)}` })))
      );
    }

    const nearest = R.recommendDistanceFirst(shelters);
    if (nearest) {
      const nearestAssessment = R.assess(nearest, state.careType);
      let text;
      if (rec.selected && nearest.key === rec.selected.key) {
        text = `A distance-only rule would pick the same shelter.`;
      } else if (nearestAssessment.status === R.Status.EXCLUDED) {
        text = `A distance-only rule would pick ${nearest.name} (${nearest.distanceKm} km), which answered No for ${labelList(nearestAssessment.noItems)}.`;
      } else if (nearestAssessment.status === R.Status.NEEDS_INFO) {
        text = `A distance-only rule would pick ${nearest.name} (${nearest.distanceKm} km) without answers for ${labelList(nearestAssessment.unknownItems)}.`;
      } else {
        text = `A distance-only rule would pick ${nearest.name} (${nearest.distanceKm} km).`;
      }
      if (rec.selected && nearest.key !== rec.selected.key) {
        text += ` Choosing ${rec.selected.name} adds ${round1(rec.selected.distanceKm - nearest.distanceKm)} km.`;
      }
      box.append(el("p", { class: "compare", text }));
    }
    if (missingDistance.length) {
      box.append(el("p", { class: "small-note", text: `Not included until a distance is entered: ${missingDistance.map((c) => c.name || `Shelter ${c.key}`).join(", ")}.` }));
    }
    if (rec.notAuthorised.length) {
      box.append(el("p", { class: "small-note", text: `Not considered (no authority to take this dog): ${rec.notAuthorised.map((s) => s.name).join(", ")}.` }));
    }
    return assessByKey;
  }

  function render() {
    const assessByKey = renderResult();
    const fallback = new Map(state.candidates.map((c) => [c.key, R.assess({ ...c, distanceKm: 0 }, state.careType)]));
    renderCandidates(new Map([...fallback, ...assessByKey]));
  }

  /* ---------- Inputs ---------- */
  document.querySelectorAll('input[name="care-type"]').forEach((input) => {
    input.addEventListener("change", () => { state.careType = input.value; render(); });
  });

  function readOrigin() {
    const lat = Number($("origin-lat").value);
    const lng = Number($("origin-lng").value);
    const valid = $("origin-lat").value !== "" && $("origin-lng").value !== "" &&
      Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    state.origin = valid ? { lat, lng } : null;
    render();
  }
  $("origin-lat").addEventListener("input", readOrigin);
  $("origin-lng").addEventListener("input", readOrigin);

  $("add-manual").addEventListener("click", () => addCandidate({}));
  $("load-example").addEventListener("click", () => {
    state.candidates = [];
    addCandidate({ name: "Example shelter A", distanceKm: 4, answers: { suitable_housing: "yes", daily_care: "unknown" } });
    addCandidate({ name: "Example shelter B", distanceKm: 8, answers: { suitable_housing: "yes", daily_care: "yes" } });
  });
  $("add-directory").addEventListener("click", () => {
    const shelter = state.directory.find((s) => String(s.id) === $("directory-select").value);
    if (shelter) addCandidate({ name: shelter.name, coords: shelter.coords, fromDirectory: true });
  });

  async function loadDirectory() {
    const select = $("directory-select");
    const status = $("directory-status");
    try {
      if (!backend || backend.mode === "unconfigured") throw new Error("No shelter database is configured.");
      const rows = await backend.listShelters();
      state.directory = rows.map((row) => ({
        id: row.id,
        name: row.name,
        region: row.region,
        coords: row.latitude != null && row.longitude != null ? { lat: Number(row.latitude), lng: Number(row.longitude) } : null
      })).sort((a, b) => a.name.localeCompare(b.name));
      select.replaceChildren(el("option", { value: "", text: state.directory.length ? "Choose a shelter" : "No shelters in the directory yet" }),
        ...state.directory.map((s) => el("option", { value: s.id, text: s.region ? `${s.name} (${s.region === "seoul" ? "Seoul" : "Jeju"})` : s.name })));
      select.disabled = !state.directory.length;
      $("add-directory").disabled = !state.directory.length;
      status.textContent = `${state.directory.length} published shelter${state.directory.length === 1 ? "" : "s"} loaded from the directory.`;
    } catch (error) {
      select.replaceChildren(el("option", { value: "", text: "Directory unavailable" }));
      status.textContent = `The directory could not be loaded (${error.message}). You can still add shelters by hand.`;
    }
  }

  /* ---------- Rule check ---------- */
  $("run-check").addEventListener("click", () => {
    const output = $("check-output");
    output.replaceChildren();
    const groups = [
      ["distanceFirst", "Distance-only rule: nearest shelter", { allYes: "All Yes", needsInfo: "Needs answers", hasNo: "Has a No" }],
      ["careFirst", "Care-first rule", { near: "Near shelter chosen", far: "Far shelter chosen", requestInfo: "Hold and ask", bothExcluded: "Both excluded" }],
      ["downgrade", "One Yes changed to Unknown", { tests: "Tests", switched: "Switched shelter", requestInfo: "Hold and ask", distinctFinal: "Distinct final answers" }]
    ];
    let allMatch = true;
    for (const careType of [R.CareType.ORDINARY, R.CareType.EXTRA]) {
      const got = R.audit(careType);
      const want = R.EXPECTED[careType];
      const rows = [];
      const push = (label, a, b) => {
        const ok = a === b;
        allMatch = allMatch && ok;
        rows.push(el("tr", {}, [el("td", { text: label }), el("td", { class: "num", text: String(a) }),
          el("td", { class: "num", text: String(b) }), el("td", { class: ok ? "ok" : "bad", text: ok ? "match" : "differs" })]));
      };
      push("Situations", got.situations, want.situations);
      for (const [key, title, labels] of groups) {
        for (const [field, label] of Object.entries(labels)) push(`${title}: ${label}`, got[key][field], want[key][field]);
      }
      output.append(
        el("h3", { text: careType === R.CareType.ORDINARY ? "Ordinary care (81 cases)" : "With extra observation (729 cases)" }),
        el("table", {}, [
          el("thead", {}, el("tr", {}, [el("th", { text: "Count" }), el("th", { text: "This page" }), el("th", { text: "Study" }), el("th", { text: "" })])),
          el("tbody", {}, rows)
        ])
      );
    }
    output.append(el("p", { class: `check-summary ${allMatch ? "ok" : "bad"}`, text: allMatch ? "All counts match the study." : "Some counts differ from the study." }));
  });

  render();
  loadDirectory();
})();
