// n8n Code node: "Component Compliance (all pages)"
// =====================================================================================
// PROTECTED BEHAVIOURS -- read before editing this node.
// The tracker is the n8n Data Table rtca_audit_guard (id Eq4VmEyP9bYXJJJi). It lists every
// improvement already made (guard ids G-01...), with an importance and how to verify it.
// In this file the VERY_IMPORTANT ones are: the SOP-wrapper META lookup (3 node names),
// check1_12 judged against the PDF page centre, the 3.4.2 carton excipient declaration in
// reviewedFix1_44, and the ampoule label (SOP 2.4.2) not requiring 1-17 / 1-35.
// Do not undo them; add a guard row for every new fix.
// =====================================================================================
// VERSION: NONINSERT-COMPONENT-QA-V1.5.1-20261125
// V1.5.1 (2026-11-25): 1-44 joins a parenthesised QQ declaration the artwork wraps onto a second line (AC0000/#####);
// foil: an inverted track whose centring band swallowed the next repeat is cut to track 1's band width (AC0000 track 4);
// carton: a sliver-sized blue rectangle is no longer taken for the blue portion, and an AC reference on an unmapped tuck flap
// is reported as needs_review instead of "not found" (AC0000).
// V1.5: inserts evaluated again by the SOP block; flap selection (square and
// tuck/glue flaps, wrong-location review); 1-20 pack size never taken from a
// concentration denominator and not required on flaps (owner rule 2026-10-06);
// 1-21 full concentration; 1-22 "Eq. a" detection; 1-44 hard-gelatin capsule
// colour exception (SOP 1.3.2); new SOP 1.3.6 composition vs trade-name
// strength (SOP note added after 1.3.5); trade-name strength pattern accepts
// % p/v, w/v, p/p, w/w.
// V1.4.1 review fixes: premix colourant names, SOP 3.4.1 legends in reading
// order, Face 4 label/colon pairing, sachet basis from the parsed QQ basis,
// dead CONFIG switches removed. Insert pages remain outside the SOP block.
// Full replacement: reviewed Spanish QQ comparison and non-insert SOP corrections.
// Fixes: stereo-box centring boundaries; strict foil colon alignment;
// live-query occurrence counts; unresolved artboard checks remain Needs Review.
// Full replacement code. Insert evaluation is preserved.
// Full replacement. Insert evaluation retains prior behaviour.
// Component Compliance -- the artwork BELOW the header, all pages in one pass.
//
// Sibling to the header node: that one grades reconstructed.pageN.header, this
// one grades reconstructed.pageN.artwork. Results are reported per page so the
// two can be joined into a single report later.
//
// Thresholds come from the live query text in body.art_queries, never held
// here. An unreadable threshold yields spec_unavailable and the constraint is
// SKIPPED rather than defaulted.
//
// SPANISH FILE ONLY. Anything a query scopes to the English artwork file is
// reported as deferred, never silently passed.
//
// SCOPE: every live art_query rule id is dispatched here except 1-8, 1-13,
// 1-14, 1-19, 1-43, 1-48 (Header Compliance), 1-50 (PIL compare) and the
// AI-judged 1-52 / 5-5. Each page reports rules_not_yet_implemented so any
// new query row without a handler stays visible.

let LIVE_QUERY_TEXT = {};
// The raw extraction of the page being graded (carries "zones", which the reconstructed artwork does not).
let CURRENT_PAGE_RAW = null;

// Each query row states the dosage form it is written for ("Inhalation-Aerosol",
// "Topical-Creams", ...). That field is the authority on whether a rule applies
// to this product -- far better than inferring it from the rule number, which is
// what let section 8's regex match "Topical-Creams" on `t[oo]pic` and fail three
// aerosol warnings ("No perforar", "No exponer al calor o al fuego") against a
// cream that could never carry them.
let LIVE_QUERY_FORM = {};
let KNOWN_QUERY_FORMS = new Set();

const normForm = (v) =>
  String(v || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// PLAIN regex literals only -- inside a template literal a backslash-s is eaten
// as a string escape and the pattern silently stops matching.
const SPEC_PATTERNS = {
  font_family: /font\s+other\s+than\s+([A-Za-z][A-Za-z0-9 -]*)/i,
  min_font_pt: /font\s*size\s*<\s*([\d.]+)\s*pt/i,
  exact_font_pt: /not\s+exactly\s+([\d.]+)\s*pt/i,
};

function parseSpec(queryText) {
  const text = (queryText || "").replace(/\s+/g, " ");
  const spec = {};
  for (const [key, re] of Object.entries(SPEC_PATTERNS)) {
    const m = text.match(re);
    if (m) spec[key] = key === "font_family" ? m[1].trim() : parseFloat(m[1]);
  }
  return spec;
}

const COMPONENT_ALIASES = {
  "[[PLACEHOLDER: SOP wording]]": ["[[PLACEHOLDER: SOP wording]]"],
  "inner carton": ["inner carton"],
  "mono carton": ["mono carton", "[[PLACEHOLDER: SOP wording]]"],
  "[[PLACEHOLDER: SOP wording]]": ["label"],
  label: ["label"],
  foil: ["foil"],
  "alst foil": ["foil"],
  tube: ["tube"],
  sachet: ["sachet"],
  // Insert is resolved per PAGE, not by this table -- see insertAliasFor().
  insert: ["insert page1", "insert"],
};

// The query set treats the two insert pages as different components: "Insert
// Page 2" carries 1-11 (AC reference position) and 1-26 on top of Page1's 50
// rules. Mapping every insert page to both alias sets gave page 1 of the insert
// two rules that do not belong to it. Inserts are numbered in document order.
//
// The test is "is this the LAST page of the insert", not "is this page 1".
// Nothing is unique to Page1 -- its 50 rules are a strict subset of Page 2's 52
// -- so the two labels really mean "an insert page" and "the insert's last
// page". Asking the wrong question cost a one-page insert both of its
// last-page rules: it is page 1, so it took the Page1 set, and 1-11 (AC
// reference on the right edge, 90 CCW) never ran, even though a single page is
// unambiguously the last one and has to carry that reference somewhere.
//
// `total` is the number of insert pages on this artwork. Passing 0 or omitting
// it keeps the old page-1-only behaviour, so a caller that does not know the
// total cannot silently start applying last-page rules everywhere.
function insertAliasFor(ordinal, total) {
  const isLast = total ? ordinal >= total : ordinal > 1;
  return isLast ? ["insert page 2", "insert"] : ["insert page1", "insert"];
}

function liveQueriesFor(allQueries, componentType, insertOrdinal, insertTotal) {
  // Every dosage form the query set knows about. Used to decide whether the
  // record's dosage_form can be compared against a rule's at all -- see
  // formGate(): an unrecognised value must not silently switch every rule off.
  for (const q of allQueries || [])
    if (q && q.dosage_form) KNOWN_QUERY_FORMS.add(normForm(q.dosage_form));
  const key = (componentType || "").toLowerCase().trim();
  let aliases = key.startsWith("insert")
    ? insertAliasFor(insertOrdinal, insertTotal)
    : COMPONENT_ALIASES[key];
  if (!aliases) {
    aliases = Object.entries(COMPONENT_ALIASES)
      .filter(([k]) => key.includes(k))
      .flatMap(([, v]) => v);
  }
  const byRule = new Map();
  if (!aliases.length) return byRule;
  for (const q of allQueries || []) {
    const comp = String(q.component || "")
      .toLowerCase()
      .trim();
    // A blank component is not "matches nothing" -- 1-51 ships as a single
    // row with no component field at all (unlike 1-34/1-52, which repeat one
    // row per component), meaning it is meant to apply to every page. Without
    // this, the alias check below rejected it on every page and the rule
    // could never fire (found 2026-09-12: has("1-51") was false everywhere).
    if (!(comp === "" || aliases.some((a) => comp === a || comp.startsWith(a))))
      continue;
    if (!byRule.has(q.s_no)) byRule.set(q.s_no, q);
  }
  return byRule;
}

// ── Uniform evidence schema ────────────────────────────────────────────────
//
// Every check answers the same four questions in the same shape, so a reviewer
// never has to guess what a rule actually compared:
//
//   constraint  what was required, as a sentence
//   verdict     pass | fail | not_applicable | spec_unavailable | no_reference_data
//   expected    { value, source, source_kind }  -- WHAT it should be, and WHERE
//               that reference came from: an SOP section, a webhook field, the
//               query text itself, or the artwork's own declaration
//   found       { value, page, panel, face, rotation_deg, bbox_mm }  -- what
//               the artwork says and WHERE on the component it is
//
// Before this, a rule could cite "SOP 3.1.1" in prose and show neither the
// required wording nor what was actually printed, so a pass and a fail looked
// equally unexplained.
//
// source_kind is a closed set, because "where did this reference come from" is
// the question that decides whether a mismatch is an artwork defect (record /
// SOP) or a spec problem (query / none).
const SRC = {
  sop: (section, note) => ({
    source: "SOP " + section,
    source_kind: "sop",
    ...(note ? { source_note: note } : {}),
  }),
  webhook: (field) => ({
    source: 'Art Creation record field "' + field + '"',
    source_kind: "record",
  }),
  query: (ruleId) => ({
    source: "query " + ruleId + " text",
    source_kind: "query",
  }),
  artwork: (what) => ({
    source: "the artwork itself (" + what + ")",
    source_kind: "artwork",
  }),
  qqf: (what) => ({
    source: "QQF document (" + what + ")",
    source_kind: "record",
  }),
  // The EU excipient-labelling annex is a normative reference, like the SOP:
  // a mismatch against it is an artwork defect, not a gap in our inputs.
  eu: (what) => ({
    source: "EU excipient-labelling annex (" + what + ")",
    source_kind: "sop",
  }),
  pil: (what) => ({
    source: "PIL document (" + what + ")",
    source_kind: "record",
  }),
  none: (why) => ({ source: null, source_kind: "none", source_note: why }),
};

// Panel geometry for the page being graded, keyed by the same "row.col" string
// the elements carry. Populated once per page so `place()` can turn a bare
// panel id into a locator a human can find on the sheet.
let PANEL_INDEX = {};

function buildPanelIndex(artwork) {
  const idx = {};
  const areas = [];
  for (const comp of (artwork && artwork.components) || []) {
    for (const p of comp.panels || []) {
      const key = p.grid_row + "." + p.grid_col;
      const area = (p.width_mm || 0) * (p.height_mm || 0);
      areas.push(area);
      idx[key] = {
        panel: key,
        grid_row: p.grid_row,
        grid_col: p.grid_col,
        width_mm: p.width_mm,
        height_mm: p.height_mm,
        area,
        span_count: p.text_span_count || 0,
        offset_in_component_mm: (p.position && p.position.component) || null,
      };
    }
  }
  // The largest panels are the printable faces; the narrow ones are flaps and
  // gussets. This is a size statement, not a claim about which face is "front"
  // -- nothing in the extract says that, so it is not asserted.
  const max = Math.max(0, ...areas);
  for (const v of Object.values(idx)) {
    v.kind =
      max > 0 && v.area >= max * 0.6
        ? "main face"
        : v.width_mm != null &&
            v.height_mm != null &&
            Math.min(v.width_mm, v.height_mm) <= 10
          ? "flap/gusset"
          : "secondary face";
    v.face =
      "panel " +
      v.panel +
      (v.width_mm != null
        ? " · " + v.width_mm + "×" + v.height_mm + "mm"
        : "") +
      " · " +
      v.kind;
  }
  PANEL_INDEX = idx;
  return idx;
}

// Where on the component something is. Accepts an element/span (with .panel and
// .bbox_mm), or a bare panel id string.
function place(x, value) {
  if (x == null) return value === undefined ? null : { value };
  const panelId =
    typeof x === "string" ? x : x.panel != null ? String(x.panel) : null;
  const meta = panelId != null ? PANEL_INDEX[panelId] : null;
  const out = {};
  if (value !== undefined) out.value = value;
  else if (typeof x !== "string" && x.text !== undefined) out.value = x.text;
  if (panelId != null) out.panel = panelId;
  if (meta) {
    out.face = meta.face;
    out.panel_size_mm = meta.width_mm + "×" + meta.height_mm;
  }
  if (typeof x !== "string") {
    if (x.rotation_deg != null) out.rotation_deg = x.rotation_deg;
    if (x.bbox_mm) out.bbox_mm = x.bbox_mm;
    if (x.font_size_pt != null) out.font_size_pt = x.font_size_pt;
    if (x.font_name) out.font_name = x.font_name;
  }
  return Object.keys(out).length ? out : null;
}

// Records one evidence entry per constraint, pass or fail, and keeps the legacy
// failed_constraints list in step so nothing downstream breaks.
function evidenceRecorder() {
  const evidence = [],
    failed = [];
  return {
    evidence,
    failed,
    // expected: { value, ...SRC.x() } or null when no reference exists
    add(constraint, expected, found, verdict) {
      const e = {
        constraint,
        verdict,
        expected: expected || null,
        found: found || null,
      };
      evidence.push(e);
      if (verdict === "fail")
        failed.push({
          constraint,
          required: expected ? expected.value : undefined,
          found: found ? found.value : undefined,
          ...(found && found.panel
            ? { panel: found.panel, face: found.face }
            : {}),
        });
      return e;
    },
    // The common case: a boolean check with both sides known.
    check(constraint, expected, found, ok) {
      return this.add(
        constraint,
        expected,
        found,
        expected == null ||
          expected.value === undefined ||
          expected.value === null
          ? "no_reference_data"
          : ok
            ? "pass"
            : "fail",
      );
    },
    verdict() {
      if (this.failed.length) return "fail";
      if (!evidence.length) return "not_applicable";
      if (evidence.every((e) => e.verdict === "no_reference_data"))
        return "no_reference_data";
      // A rule holding a constraint that could not be settled must not read as
      // a clean pass. It is not a defect either -- the reviewer is being asked
      // to look, not told something is wrong.
      if (evidence.some((e) => e.verdict === "needs_review"))
        return "needs_review";
      return "pass";
    },
    summary() {
      const c = {};
      for (const e of evidence) c[e.verdict] = (c[e.verdict] || 0) + 1;
      return { ...c, of: evidence.length };
    },
  };
}

// Any rule that has not been converted to emit evidence natively still gets the
// same shape, derived from what it did record. Flagged so the report can say
// the locator/reference may be incomplete rather than implying it was verified
// at this level of detail.
function synthesiseEvidence(result) {
  if (Array.isArray(result.evidence) && result.evidence.length) return result;

  // Most rules already recorded everything needed for the uniform shape, just
  // in their own field names: the threshold they parsed out of the query
  // (`spec_used`), a prose citation (`reference`), and per-failure values under
  // whichever key that rule chose. Deriving from those lifts every rule at
  // once, instead of the shape being real for the few converted by hand.
  const refText = result.reference || result.scope_note || null;
  const sopSection =
    refText && String(refText).match(/SOP\s*([0-9]+(?:\.[0-9]+)*)/i);
  const sourceOf = (hasValue) => {
    if (sopSection) return SRC.sop(sopSection[1]);
    if (result.spec_used != null) return SRC.query(result.rule_id);
    if (hasValue) return SRC.query(result.rule_id);
    return SRC.none(
      result.note || "no reference value is defined for this constraint",
    );
  };
  // The value a rule calls "expected" -- every key any rule actually uses.
  const pickExpected = (f) => {
    for (const k of [
      "required",
      "expected",
      "approved",
      "spec",
      "approved_forms",
      "required_warning",
      "must_be",
    ])
      if (f && f[k] !== undefined) return f[k];
    if (result.spec_used != null) {
      const v = result.spec_used;
      if (v && typeof v === "object") {
        const ks = Object.keys(v);
        if (ks.length === 1) return v[ks[0]];
      }
      return v;
    }
    return undefined;
  };
  const pickFound = (f) => {
    for (const k of [
      "found",
      "artwork",
      "artwork_text",
      "text",
      "measured",
      "value",
    ])
      if (f && f[k] !== undefined) return f[k];
    return undefined;
  };

  const failed = result.failed_constraints || [];
  const ev = [];
  for (const f of failed) {
    const exp = pickExpected(f);
    ev.push({
      constraint: f.constraint || "constraint not named",
      verdict: "fail",
      expected:
        exp !== undefined ? { value: exp, ...sourceOf(true) } : sourceOf(false),
      found: place(f.panel != null ? f.panel : null, pickFound(f)),
    });
  }

  // A rule that passed still has to show what it checked against, or a pass is
  // as unexplained as a bare fail was.
  if (!ev.length) {
    const exp = pickExpected(null);
    ev.push({
      constraint: result.note || "all constraints of this rule were satisfied",
      verdict: result.verdict || "pass",
      expected:
        exp !== undefined ? { value: exp, ...sourceOf(true) } : sourceOf(false),
      found:
        result.found !== undefined && result.found !== null
          ? { value: result.found }
          : null,
    });
  }
  return { ...result, evidence: ev, evidence_source: "derived" };
}

function makeResult(rule_id, found, failed, extra) {
  return {
    rule_id,
    query_text: LIVE_QUERY_TEXT[rule_id] || null,
    found,
    verdict: failed.length ? "fail" : "pass",
    failed_constraints: failed,
    ...(extra || {}),
  };
}

// A rule built from an evidenceRecorder returns through here, so its verdict,
// its failed_constraints and its evidence can never disagree with each other.
function evResult(rule_id, r, found, extra) {
  return {
    rule_id,
    query_text: LIVE_QUERY_TEXT[rule_id] || null,
    ...(found !== undefined ? { found } : {}),
    verdict: r.verdict(),
    failed_constraints: r.failed,
    evidence: r.evidence,
    evidence_summary: r.summary(),
    evidence_source: "native",
    ...(extra || {}),
  };
}

function skipResult(rule_id, why) {
  return {
    rule_id,
    query_text: LIVE_QUERY_TEXT[rule_id] || null,
    verdict: "spec_unavailable",
    failed_constraints: [],
    note: why,
  };
}

// Every text element on the component, flattened with its address. Annotations
// are NOT here: the extractor files dimension callouts separately, which is
// exactly the "exclude annotation layers" these rules ask for.
// ── Where a finding is, in one place ───────────────────────────────────────
//
// Every rule that reports an element should say the same three things about
// it: which panel, which SOP face that panel is, and -- crucially -- whether
// the text is rotated.
//
// Rotation matters for more than description. The same wording is often set
// twice on a component, once flat and once turned 90 degrees up the side
// flap, and without the angle the two read as one duplicated check. Stating
// it makes each instance identifiably distinct.
//
// Populated at the top of checkPage() from the SOP face model, because the
// element records themselves carry no face -- only grid_row/grid_col.
let PANEL_FACE = {};
let PANEL_FACE_INFERRED = false;
// Barcodes the extractor decoded on the page being checked (set at the top of checkPage); the label check counts them.
let PAGE_DECODED_BARCODES = [];

function faceOfPanel(panel) {
  return PANEL_FACE[panel] || null;
}

// 0 is "not rotated" and is left unsaid; anything else is named, because that
// is the case a reader needs to be told about.
function rotationNote(deg) {
  const d = (((Number(deg) || 0) % 360) + 360) % 360;
  if (!d) return null;
  return "rotated " + d + " degrees";
}

// The location half of an evidence row, uniform across every rule.
function whereOf(e, extra) {
  const panel = e && e.panel != null ? String(e.panel) : null;
  const rot = rotationNote(e && e.rotation_deg);
  return {
    panel,
    face: panel ? faceOfPanel(panel) : null,
    ...(rot ? { rotation: rot } : {}),
    ...(extra || {}),
  };
}

// A human label for an instance: "panel 2.1 (Face 1 (Main Panel)), rotated 90 degrees".
function whereLabel(e) {
  const panel = e && e.panel != null ? String(e.panel) : null;
  const face = panel ? faceOfPanel(panel) : null;
  const rot = rotationNote(e && e.rotation_deg);
  const bits = [];
  if (panel) bits.push("panel " + panel);
  if (face) bits.push(face);
  if (rot) bits.push(rot);
  return bits.length ? bits.join(", ") : "location not resolved";
}

function elementsOf(artwork) {
  const out = [];
  for (const c of artwork.components || []) {
    for (const p of c.panels || []) {
      for (const e of p.text_elements || []) {
        // A span can hold nothing but a control character -- confirmed
        // 2026-10-01 on a real execution (CLOPIDOGREL Insert Page 2): a
        // single U+0001 span, invisible, carrying a stray KozMinPro font
        // reference that then failed 1-1's font-family check. Not a real
        // character, so checking its font/size/casing/anything else is
        // meaningless noise, not a compliance question. Filtered here, the
        // single shared source every per-element check reads from, rather
        // than patched into each check separately.
        if (!/[^\s\x00-\x1F\x7F]/.test(String(e.text || ""))) continue;
        out.push({ ...e, panel: `${p.grid_row}.${p.grid_col}` });
      }
    }
  }
  return out;
}

// 1-1 and 1-2 say "every text element on this component INCLUDING HEADERS", so
// those two -- and only those two -- also take the header cells. The other rules
// are about content below the header and must not see it.
function headerSpansOf(header) {
  const out = [];
  for (const pair of (header && header.pairs) || []) {
    for (const side of ["label", "value"]) {
      const cell = pair[side];
      if (!cell) continue;
      for (const sp of cell.spans || []) {
        // A span drawn entirely outside the cell is not the cell's text -- e.g. a
        // blue dimension callout ("148.00 mm", Arial 12) sitting just below the
        // barcode cell, which the extractor folded into that cell and which then
        // failed 1-1 on font. Only applies where the cell is a drawn cell.
        const cb = cell.cell_bbox, sb = sp.bbox;
        if (cell.cell_source === "drawn_cell" && Array.isArray(cb) && Array.isArray(sb) &&
            (sb[1] >= cb[3] - 0.5 || sb[3] <= cb[1] + 0.5 || sb[0] >= cb[2] - 0.5 || sb[2] <= cb[0] + 0.5)) continue;
        out.push({
          ...sp,
          panel: `header:${pair.canonical}.${side}`,
          font_size_pt_raw:
            sp.font_size_pt_raw != null ? sp.font_size_pt_raw : sp.font_size_pt,
        });
      }
    }
  }
  return out;
}

function blocksOf(artwork) {
  const out = [];
  for (const c of artwork.components || []) {
    for (const p of c.panels || []) {
      for (const b of p.blocks || [])
        out.push({ ...b, panel: `${p.grid_row}.${p.grid_col}` });
    }
  }
  return out;
}

const inBox = (e, box) =>
  box &&
  e.bbox_mm &&
  e.bbox_mm[0] >= box[0] - 0.5 &&
  e.bbox_mm[2] <= box[2] + 0.5 &&
  e.bbox_mm[1] >= box[1] - 0.5 &&
  e.bbox_mm[3] <= box[3] + 0.5;

// -- 1-1: every text element must be the query's font ------------------------
function check1_1(els, spec) {
  const want = spec.font_family;
  if (!want)
    return skipResult("1-1", "No font family readable in the query text.");
  if (!els.length)
    return skipResult("1-1", "No text elements on this component to check.");

  // EVERY element, not only the offending ones. This rule used to emit just
  // the failures, so a correct component produced a single "all constraints
  // satisfied" line and a reviewer could not tell whether 400 elements had
  // been checked or none had.
  const r = evidenceRecorder();
  const src = SRC.query("1-1");
  for (const e of els) {
    r.check(
      '"' +
        squash(e.text).slice(0, 40) +
        '" (panel ' +
        e.panel +
        ") - font family",
      { value: want, ...src },
      {
        value: e.font_name || "not reported",
        panel: e.panel,
        face: e.sop_face || null,
        measured_against: "the font recorded for this text element",
      },
      !e.font_name || e.font_name === want,
    );
  }
  return evResult(
    "1-1",
    r,
    {
      required_font_family: want,
      elements_examined: els.length,
      fonts_used: [...new Set(els.map((e) => e.font_name).filter(Boolean))],
    },
    { spec_used: { font_family: want } },
  );
}

// -- 1-2: minimum font size --------------------------------------------------
// A minimum-size rule must not fail a size that is 0.001-0.003 pt under the
// limit. The exact size now comes from the PDF's own text matrix, and a CorelDraw
// object scaled to 99.94% reads 2.999 / 4.999 / 4.997 pt for text set at 3 / 5 pt
// (executions #####, #####, #####). 0.01 pt clears that noise; a real
// shortfall such as 2.95 pt (AC0000 label) still fails.
const MIN_SIZE_TOL_PT = 0.01;

function check1_2(els, spec) {
  const min = spec.min_font_pt;
  if (typeof min !== "number")
    return skipResult(
      "1-2",
      "No minimum font size readable in the query text.",
    );
  if (!els.length)
    return skipResult("1-2", "No text elements on this component to check.");

  // font_size_pt_raw, NOT font_size_pt: the public size is snapped for display,
  // so a real 2.77pt element reads as 3.0 and would pass a 3pt minimum.
  const r = evidenceRecorder();
  const src = SRC.query("1-2");
  for (const e of els) {
    const raw = e.font_size_pt_raw;
    if (typeof raw !== "number") {
      r.add(
        '"' +
          squash(e.text).slice(0, 40) +
          '" (panel ' +
          e.panel +
          ") - font size",
        { value: "at least " + min + " pt", ...src },
        {
          value: "no unsnapped size recorded for this element",
          panel: e.panel,
        },
        "not_checked",
      );
      continue;
    }
    r.check(
      '"' +
        squash(e.text).slice(0, 40) +
        '" (panel ' +
        e.panel +
        ") - font size",
      { value: "at least " + min + " pt", ...src },
      {
        value: raw + " pt",
        panel: e.panel,
        face: e.sop_face || null,
        measured_against:
          "the unsnapped size (font_size_pt_raw); the displayed size rounds to " +
          (e.font_size_pt == null ? "n/a" : e.font_size_pt + " pt"),
      },
      raw + MIN_SIZE_TOL_PT >= min,
    );
  }
  const raws = els
    .map((e) => e.font_size_pt_raw)
    .filter((v) => typeof v === "number");
  return evResult(
    "1-2",
    r,
    {
      minimum_required_pt: min,
      elements_examined: els.length,
      smallest_pt: raws.length ? Math.min(...raws) : null,
      sizes_used_pt: [...new Set(raws)].sort((a, b) => a - b),
    },
    {
      spec_used: { min_font_pt: min },
      measured_from: "font_size_pt_raw (unsnapped)",
    },
  );
}

// -- 1-3: insert body text at an exact size ----------------------------------
function check1_3(els, blocks, spec, componentType) {
  // The query text is the only source for this threshold. It used to say 8 pt
  // for every component while inserts are actually set at 5 pt, so an insert
  // exception was hardcoded here on 2026-09-03. The query set was corrected on
  // 2026-09-04 -- the Insert rows now read "not exactly 5 pt" -- so the
  // exception is gone and the number comes from the query again, as it should.
  const want = spec.exact_font_pt;
  const src = SRC.query("1-3");

  if (typeof want !== "number")
    return skipResult("1-3", "No exact font size readable in the query text.");
  const boxed = blocks.filter((b) => b.boxed).map((b) => b.box_mm);
  const body = els.filter((e) => !boxed.some((box) => inBox(e, box)));
  if (!body.length)
    return skipResult(
      "1-3",
      "No body text on this component once boxed tables are excluded.",
    );

  const r = evidenceRecorder();
  // A footnote / reference marker ("(1)", "*", "1") printed at about half body
  // size is superscript or subscript style. The SOP gives no instruction for it
  // yet, so it is reported (which marker, super or sub, and what it is attached
  // to) but never counted as a defect -- see the 2026-11-02 owner ruling.
  const MARKER = /^\s*(?:\(\s*\d{1,2}\s*\)|\d{1,2}\s*\)?|[*†‡§]+)\s*$/;
  const isMarker = (e) =>
    typeof e.font_size_pt_raw === "number" &&
    MARKER.test(String(e.text || "")) &&
    e.font_size_pt_raw < want * 0.75 &&
    e.bbox_mm;
  const attachedTo = (m) => {
    let best = null;
    let bestD = 4;
    for (const o of body) {
      if (o === m || isMarker(o) || !o.bbox_mm || o.panel !== m.panel) continue;
      if ((o.font_size_pt_raw || 0) <= m.font_size_pt_raw) continue;
      const dx = Math.max(0, Math.max(o.bbox_mm[0], m.bbox_mm[0]) - Math.min(o.bbox_mm[2], m.bbox_mm[2]));
      const dy = Math.max(0, Math.max(o.bbox_mm[1], m.bbox_mm[1]) - Math.min(o.bbox_mm[3], m.bbox_mm[3]));
      const d = Math.hypot(dx, dy);
      if (d < bestD) { bestD = d; best = o; }
    }
    return best;
  };
  for (const e of body) {
    const raw = e.font_size_pt_raw;
    if (isMarker(e)) {
      const host = attachedTo(e);
      const mid = (b) => (b[1] + b[3]) / 2;
      const style = host ? (mid(e.bbox_mm) < mid(host.bbox_mm) ? "superscript" : "subscript") : "marker";
      r.add(
        '"' + squash(e.text).slice(0, 40) + '" (panel ' + e.panel + ") - footnote marker size",
        { value: "no SOP instruction yet for footnote / superscript markers", ...src },
        {
          value: raw + " pt " + style + ", attached to " + (host ? '"' + squash(host.text).slice(-60) + '"' : "no neighbouring text found"),
          panel: e.panel,
          face: e.sop_face || null,
          measured_against: "reported only; not counted as a defect until the owner gives an instruction",
        },
        "needs_review",
      );
      continue;
    }
    if (typeof raw !== "number") {
      r.add(
        '"' +
          squash(e.text).slice(0, 40) +
          '" (panel ' +
          e.panel +
          ") - font size",
        { value: want + " pt", ...src },
        {
          value: "no unsnapped size recorded for this element",
          panel: e.panel,
        },
        "not_checked",
      );
      continue;
    }
    r.check(
      '"' +
        squash(e.text).slice(0, 40) +
        '" (panel ' +
        e.panel +
        ") - font size",
      { value: "exactly " + want + " pt", ...src },
      {
        value: raw + " pt",
        panel: e.panel,
        face: e.sop_face || null,
        measured_against: "the unsnapped size (font_size_pt_raw)",
      },
      Math.abs(raw - want) <= 0.05,
    );
  }
  return evResult(
    "1-3",
    r,
    {
      required_pt: want,
      body_elements_examined: body.length,
      excluded_in_tables: els.length - body.length,
      sizes_used_pt: [
        ...new Set(
          body
            .map((e) => e.font_size_pt_raw)
            .filter((v) => typeof v === "number"),
        ),
      ].sort((a, b) => a - b),
    },
    { spec_used: { exact_font_pt: want } },
  );
}

// -- 1-5 / 1-6: the trade-name block's internal typography -------------------
//
// SOP 1.4.1 builds the trade name as [API] [ExamplePharma] [Strength] [Dosage Form].
// Three things make "just read the trade_name legend" wrong, all seen in the
// real artwork:
//
//   1. "ExamplePharma" also appears as the MANUFACTURER. The salt always PRECEDES
//      the holder, so a span where ExamplePharma starts the text is rejected.
//   2. The trade name is quoted again inside insert body copy at body size.
//      Those are mentions, so only the largest instance is graded.
//   3. The salt can run over two lines, which is two spans.
//
// So the split is by ORDER, not by formatting: everything up to and including
// the ExamplePharma span is Salt+holder, and the same-size run after it is
// Claim + Pharmaceutical Form. Splitting on bold instead would be circular --
// 1-5 asks whether the salt is bold, so bold cannot be how the salt is found.
//
// Side and back flaps are set upside down or sideways, so page coordinates
// alone give the wrong reading order: a 180-degree flap sorted by ascending y
// comes out backwards, which put the Claim BEFORE the salt and made 1-5 grade
// "10 g/15 ml" as the salt name on four cartons.
// along's a/b pairing for rot 90/270 was swapped relative to what same-line
// word order actually needs -- confirmed 2026-10-27 on a real execution
// (Deflazacort #####, Outer Carton panels 2.2 rotated 270 and 4.2
// rotated 90): "6 mg" and "Tabletas" sit on the same claim/form line (same
// down-axis position, so along decides their order), and the old formula
// put "Tabletas" before "6 mg" on BOTH rotations -- the tie-break in
// nearestInDirection (see its own comment) consistently picked the wrong
// one first, truncating/reordering the trade name for 1-15/1-20 on every
// sideways-rotated panel. down's own a/b pairing for these two rotations
// was already correct (confirmed separately: the anchor-to-claim-line
// transition picks the right line on both), so only along needed swapping.
function readingOrder(a, b) {
  const rot = (((a.rotation_deg || 0) % 360) + 360) % 360;
  const [ax, ay] = [
    (a.bbox_mm[0] + a.bbox_mm[2]) / 2,
    (a.bbox_mm[1] + a.bbox_mm[3]) / 2,
  ];
  const [bx, by] = [
    (b.bbox_mm[0] + b.bbox_mm[2]) / 2,
    (b.bbox_mm[1] + b.bbox_mm[3]) / 2,
  ];
  let down, along;
  if (rot === 180) {
    down = by - ay;
    along = bx - ax;
  } else if (rot === 90) {
    down = bx - ax;
    along = ay - by;
  } // lines stack right to left
  else if (rot === 270) {
    down = ax - bx;
    along = by - ay;
  } // lines stack left to right
  else {
    down = ay - by;
    along = ax - bx;
  }
  return Math.abs(down) > 0.4 ? down : along;
}

const SALT_BEFORE_ExamplePharma =
  /^(.+?)\s+ExamplePharma(?![A-Za-z])(?!\s+(?:Pharmaceuticals|LLP|Labs|Laboratories))/i;
const ExamplePharma_LEADS = /^ExamplePharma(?![A-Za-z])/i;
const ExamplePharma_ENTITY = /^ExamplePharma\s+(Pharmaceuticals|LLP|Labs|Laboratories)/i;
// A salt name is a NAME: a few words. This bound separates the trade name from
// a sentence that merely mentions it. It is a structural property, not a
// formatting one, so it does not pre-judge anything 1-5 goes on to check.
const saltIsPlausible = (t) => t.length <= 60 && t.split(/\s+/).length <= 5;

// Adjacent = same line or the line directly above. Without this the walk-back
// would swallow any same-size text higher up the panel as part of the salt.
function adjacent(a, b, sizePt) {
  // Rotation-aware, matching readingOrder's own down/along split: upright
  // text (rot 0/180) stacks lines along Y and stays at the same X (column);
  // sideways text (rot 90/270) stacks lines along X and stays at the same Y.
  // First fix (2026-09-29) only ever checked X, which is wrong for a
  // sideways flap -- a real execution (CLOPIDOGREL #####, panels rotated 90
  // and 270) has its holder and claim/form line overlapping mostly in Y, not
  // X, and the X-only overlap check below wrongly rejected them.
  const rot = (((a.rotation_deg || 0) % 360) + 360) % 360;
  const sideways = rot === 90 || rot === 270;
  const lh = (sizePt || 6) * 0.3528 * 1.6;
  const downGap = sideways
    ? Math.max(0, Math.max(a.bbox_mm[0], b.bbox_mm[0]) - Math.min(a.bbox_mm[2], b.bbox_mm[2]))
    : Math.max(0, Math.max(a.bbox_mm[1], b.bbox_mm[1]) - Math.min(a.bbox_mm[3], b.bbox_mm[3]));
  if (downGap > lh) return false;

  const [aLo, aHi] = sideways ? [a.bbox_mm[1], a.bbox_mm[3]] : [a.bbox_mm[0], a.bbox_mm[2]];
  const [bLo, bHi] = sideways ? [b.bbox_mm[1], b.bbox_mm[3]] : [b.bbox_mm[0], b.bbox_mm[2]];
  const alongGap = Math.max(0, Math.max(aLo, bLo) - Math.min(aHi, bHi));
  if (alongGap > lh * 3) return false;

  // Beyond the basic gap check, require genuine OVERLAP along that same
  // axis, not just closeness -- once several occurrences can share one
  // panel (a foil printed several-up), a tight column spacing can put the
  // NEXT column's own span within the gap tolerance above even though it
  // belongs to a different occurrence entirely. A holder and its own
  // claim/form line occupy substantially the SAME territory along this axis
  // (confirmed against every real execution seen this session -- 56-100% of
  // the narrower span's width); a different column's span does not,
  // regardless of how tight the print is. Confirmed 2026-09-29 via synthetic
  // testing (not yet seen on a real execution): at ~20mm column spacing, a
  // 2.5mm gap to the adjacent column's own holder passed the gap check above
  // and got pulled in as this occurrence's own claim/form.
  // The overlap requirement above only makes sense for a genuine DOWN
  // relationship -- b on the NEXT line, where a real continuation shares
  // roughly the same column width and a different column's line (close in
  // the down-axis by coincidence) does not. Two spans on the SAME line
  // (downGap ~ 0) are never expected to overlap on the along axis at all --
  // that is what makes them separate words -- so the requirement does not
  // apply there; the along-gap check above already guards that case.
  // Confirmed 2026-09-30 on a real execution (Albendazol foil, execution
  // #####): "400 mg Tabletas mas" and its own continuation "ticables",
  // split onto two spans by a kerning break mid-word, sit on the same line
  // with zero X overlap by definition -- the overlap check was rejecting
  // this correct, adjacent continuation outright, leaving the claim/form
  // text uncaptured and graded as ordinary body copy (failing 1-7's X/2
  // size rule, since it is actually set at the trade name's own size).
  const SAME_LINE_MM = 0.4;
  if (downGap <= SAME_LINE_MM) return true;

  const overlap = Math.min(aHi, bHi) - Math.max(aLo, bLo);
  const narrower = Math.min(aHi - aLo, bHi - bLo);
  return overlap >= narrower * 0.3;
}

// Nearest still-unused candidate that is adjacent() to `cursor`, on the
// requested side of it in reading order, and shares its font size -- used
// instead of raw array adjacency (list[i±1]) wherever several repeat
// occurrences can share one panel (e.g. a foil printed several-up, or a
// grid of the same block). A global reading-order sort clusters every
// occurrence's own row of spans together before moving to the next row (see
// readingOrder's own down/along split), so "the next/previous item in the
// array" is very often a DIFFERENT occurrence's own span at the same row,
// not this one's continuation. Confirmed 2026-09-29 on a real execution
// (Albendazol #####, a 10-up foil, 2 rows x 5 columns): the OLD array-index
// walk broke immediately for every occurrence whose array-neighbour landed
// on it happened to be the next column's own holder or salt span, reporting
// the trade name as "ALBENDAZOL ExamplePharma" alone (no claim/form) for 4 of the
// 10 occurrences -- a false 1-15/1-16 mismatch against the CRM's full "...
// 400 mg tabletas masticables" value. readingOrder(cursor, candidate) -- with
// the CURSOR always as the first argument -- decides which side a candidate
// is on, and doubles as the distance tiebreak so the genuinely nearest
// qualifying span wins regardless of where the sort happened to place it.
// Font size is matched within a small tolerance, not exactly -- confirmed
// 2026-10-24 on a real execution (Ceftriaxona #####, Outer Carton panel
// 4.2): the trade name anchor is set at 16pt, and its own claim/form text
// is split across two spans at TWO DIFFERENT sizes ("1 g" at 16pt, "Polvo
// para solucion inyectable" at 18pt, apparently a deliberate emphasis on
// the dosage form). An exact match found "1 g" but then had nothing to
// continue to at 18pt, and on a busier neighbouring panel (4.4) the same
// two pieces plus a misaligned geometry meant NEITHER candidate satisfied
// both the size match and the adjacency check at once, so the walk found
// nothing at all -- reporting a correctly-printed trade name as missing
// its Strength and Dosage Form (1-33), and truncating it for 1-15/1-20.
// 2pt is the exact gap seen here; body copy on the same panel sits at 8pt,
// nowhere near this tolerance, so it is not at risk of being pulled in.
// A candidate that is only a short leading fragment of a wrapped line (e.g.
// "1 g " immediately followed on the same line by "Polvo para solucion
// inyectable") can sit entirely to one side of the cursor's own x-range,
// failing adjacent()'s overlap-with-cursor guard even though the LINE as a
// whole clearly overlaps it -- confirmed 2026-10-24 on the same Ceftriaxona
// ##### execution, panel 4.2: "1 g " (x 91.17-99.24mm) does not overlap the
// trade name anchor (x 105.67-163.74mm) at all, while its own line-mate
// "Polvo para solucion inyectable" (x 99.23-176.97mm, zero y-gap from "1 g ")
// does. Merging same-line fragments into one bbox before the overlap check
// lets the walk recognise the line as adjacent without weakening the guard
// itself (still compares the genuine printed line's full extent, not an
// arbitrarily widened box) -- the column-grab case the guard exists for
// (09-29 comment above) involves separate COLUMNS, not fragments of one line,
// so merging only true same-line neighbours does not reopen it.
function lineUnionBBox(list, seed) {
  const rot = (((seed.rotation_deg || 0) % 360) + 360) % 360;
  const sideways = rot === 90 || rot === 270;
  const [aLo, aHi, pLo, pHi] = sideways ? [1, 3, 0, 2] : [0, 2, 1, 3];
  // Same-line spans are chained outward only while each hop is within one em
  // of the growing box. Without this bound a several-up foil (three identical
  // cells side by side, execution #####) merged every cell's line into one
  // box 190 mm wide, so each cell's "300 mg Capsulas" looked adjacent to every
  // OTHER cell's trade name and one instance swallowed all three.
  const em = (seed.font_size_pt || 6) * 0.3528;
  let box = seed.bbox_mm.slice();
  const taken = new Set([seed]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of list) {
      if (taken.has(e) || !e.bbox_mm || (e.rotation_deg || 0) !== (seed.rotation_deg || 0)) continue;
      const gap = Math.max(0, Math.max(seed.bbox_mm[pLo], e.bbox_mm[pLo]) - Math.min(seed.bbox_mm[pHi], e.bbox_mm[pHi]));
      if (gap > 0.4) continue;
      const along = Math.max(0, Math.max(box[aLo], e.bbox_mm[aLo]) - Math.min(box[aHi], e.bbox_mm[aHi]));
      if (along > em) continue;
      box = [
        Math.min(box[0], e.bbox_mm[0]),
        Math.min(box[1], e.bbox_mm[1]),
        Math.max(box[2], e.bbox_mm[2]),
        Math.max(box[3], e.bbox_mm[3]),
      ];
      taken.add(e);
      grew = true;
    }
  }
  return box;
}

// The printed line the cursor sits on: same-rotation spans on the same line,
// chained outward while each hop is no wider than one em. Confirmed 2026-10-29
// (Amlodipine #####, execution #####): the name is centred as three spans
// "AMLODIPINA BESILATO ExamplePharma" and "10 mg Tabletas" is centred beneath it, so
// it overlaps only 1.9 mm of the last word ("ExamplePharma", 26.6 mm) that the walk
// used as cursor and was rejected as body copy (1-7, 1-15, 1-33). The em bound
// keeps a neighbouring column of a several-up foil out of the chain.
// Printed-glyph box of a span: the span box minus any leading/trailing space
// (main.py emits ink_bbox_mm only when it differs). Centring must use this --
// #####'s name spans " ExamplePharma " carry 1.4 mm of trailing space, which read as
// a 0.7 mm centring offset on a name centred to 0.02 mm.
const inkOf = (e) => e.ink_bbox_mm || e.bbox_mm;

function lineRunBBox(list, seed, sizePt) {
  const rot = (((seed.rotation_deg || 0) % 360) + 360) % 360;
  const sideways = rot === 90 || rot === 270;
  const [pLo, pHi, aLo, aHi] = sideways ? [0, 2, 1, 3] : [1, 3, 0, 2];
  const em = (sizePt || 6) * 0.3528;
  let box = seed.bbox_mm.slice();
  const taken = new Set([seed]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of list) {
      if (taken.has(e) || !e.bbox_mm || (e.rotation_deg || 0) !== (seed.rotation_deg || 0)) continue;
      if (Math.abs((e.font_size_pt || 0) - sizePt) > FONT_SIZE_TOLERANCE_PT) continue;
      const perp = Math.max(0, Math.max(box[pLo], e.bbox_mm[pLo]) - Math.min(box[pHi], e.bbox_mm[pHi]));
      const along = Math.max(0, Math.max(box[aLo], e.bbox_mm[aLo]) - Math.min(box[aHi], e.bbox_mm[aHi]));
      if (perp > 0.4 || along > em) continue;
      box = [
        Math.min(box[0], e.bbox_mm[0]),
        Math.min(box[1], e.bbox_mm[1]),
        Math.max(box[2], e.bbox_mm[2]),
        Math.max(box[3], e.bbox_mm[3]),
      ];
      taken.add(e);
      grew = true;
    }
  }
  return box;
}

const FONT_SIZE_TOLERANCE_PT = 2;
// Tie-break among several qualifying candidates by their OWN reading-order
// relative to each other, not by raw Euclidean distance to the cursor --
// confirmed 2026-10-24 on the same Ceftriaxona ##### execution noted above.
// When the next line is split into two spans ("1 g Polvo para" then
// "solucion inyectable"), BOTH sit far enough below the cursor that down
// dominates readingOrder for each of them individually, so both pass the
// forward/adjacent filters -- but raw distance-to-cursor then picked
// whichever span's CENTER happened to sit closer to the cursor's own
// center, which is not the same thing as which one is read first. On
// panel 2.1 (rotated 180, so reading runs right-to-left) that picked
// "solucion inyectable" (the second half of the line) before "1 g Polvo
// para" (the first half), and the walk could never go back for the
// skipped span once past it -- truncating the printed trade name
// (failing 1-15/1-20) and losing its Strength/Form entirely (1-33).
// Comparing candidates against EACH OTHER with readingOrder picks the one
// that is genuinely first in sequence (forward) or last (backward),
// matching how the line is actually read regardless of which one's
// bounding-box center happens to be geometrically nearer.
//
// floorPt (optional): a candidate set at or below it is NOT part of the name.
// The 2 pt size tolerance above was sized for 16/18 pt display type; on a label
// whose name is 3.5 pt and whose body copy is 3 pt it let the whole body through
// (0.5 pt apart), so the "trade name" swallowed 22 spans -- composition,
// registration numbers, address -- and 1-15 / SOP 1.4 graded that blob (execution
// #####, AC0000 sticker). Callers pass the page's body size when the name is
// larger than it.
function nearestInDirection(list, used, cursor, sizePt, forward, floorPt) {
  let best = null;
  const wholeLine = forward ? { ...cursor, bbox_mm: lineRunBBox(list, cursor, sizePt) } : null;
  for (const cand of list) {
    if (used.has(cand)) continue;
    if (Math.abs((cand.font_size_pt || 0) - sizePt) > FONT_SIZE_TOLERANCE_PT) continue;
    if (floorPt != null && (cand.font_size_pt || 0) <= floorPt) continue;
    if (!adjacent(cursor, cand, sizePt)) {
      const extended = { ...cand, bbox_mm: lineUnionBBox(list, cand) };
      const ok =
        adjacent(cursor, extended, sizePt) ||
        (wholeLine && (adjacent(wholeLine, cand, sizePt) || adjacent(wholeLine, extended, sizePt)));
      if (!ok) continue;
    }
    const rel = readingOrder(cursor, cand);
    if (forward ? rel >= 0 : rel <= 0) continue;
    if (!best) {
      best = cand;
      continue;
    }
    const order = readingOrder(cand, best);
    if (forward ? order < 0 : order > 0) best = cand;
  }
  return best;
}

// Returns the salt-name spans preceding the anchor at `i`, oldest first, so
// the caller can prepend them to the anchor -- NOT a start index into
// `list`, since the true preceding spans are not guaranteed to be
// array-contiguous with the anchor (see nearestInDirection's own comment).
function runStart(list, i, floorPt) {
  const anchorEl = list[i];
  const used = new Set([anchorEl]);
  let cursor = anchorEl;
  const found = [];
  while (true) {
    const cand = nearestInDirection(list, used, cursor, anchorEl.font_size_pt, false, floorPt);
    if (!cand) break;
    const t = String(cand.text || "").trim();
    if (ExamplePharma_LEADS.test(t) || SALT_BEFORE_ExamplePharma.test(t)) break;
    found.unshift(cand);
    used.add(cand);
    cursor = cand;
  }
  return found;
}

// Every return carries the same keys. The two early returns below used to omit
// saltHolderGroups / claimFormGroups, so a carton with no readable trade-name
// anchor threw "Cannot read properties of undefined (reading 'length')" in
// checkBrandNameCentering and took the whole node down (found 2026-10-29 when
// AC0000's carton header was first read correctly and the page, previously
// skipped as an unknown component, reached the checks).
function tradeNameParts(els, bodySize) {
  // Deliberately NOT filtered to legend === 'trade_name'. A block carries one
  // primary legend, and on the ALST Foil the trade name shares a block with the
  // manufacturer address and loses it. The anchor test below is structural, so
  // the legend adds nothing but misses.
  const byPanel = new Map();
  for (const e of els) {
    if (!e.bbox_mm) continue;
    if (!byPanel.has(e.panel)) byPanel.set(e.panel, []);
    byPanel.get(e.panel).push(e);
  }
  for (const list of byPanel.values()) list.sort(readingOrder);

  const anchors = [];
  for (const [panel, list] of byPanel.entries()) {
    list.forEach((e, i) => {
      const text = String(e.text || "").trim();
      // Form A -- salt and holder share one span: "CEFTRIAXONA ExamplePharma".
      const m = text.match(SALT_BEFORE_ExamplePharma);
      if (m && saltIsPlausible(m[1].trim())) {
        // prefix: null signals "not yet resolved" -- Form A's salt is
        // embedded in this SAME span, but an earlier, separate line (e.g.
        // "METFORMINA" above "CLORHIDRATO ExamplePharma") can still belong to the
        // same occurrence, so the caller below still runs runStart on it.
        anchors.push({ panel, list, prefix: null, i, salt: m[1].trim(), el: e });
        return;
      }
      // Form B -- separate spans: "LACTULOSA" then "ExamplePharma".
      if (ExamplePharma_LEADS.test(text) && !ExamplePharma_ENTITY.test(text)) {
        const prefix = runStart(list, i, (e.font_size_pt || 0) > bodySize ? bodySize : null);
        if (!prefix.length) return;
        const salt = prefix
          .map((x) => String(x.text || "").trim())
          .join(" ")
          .trim();
        if (salt && saltIsPlausible(salt))
          anchors.push({ panel, list, prefix, i, salt, el: e });
      }
    });
  }
  if (!anchors.length)
    return {
      saltHolder: [],
      saltHolderGroups: [],
      claimForm: [],
      claimFormGroups: [],
      anchors: [],
      reason: "none_found",
    };

  // The trade name is DISPLAY type -- set larger than body copy. Without this
  // gate an insert whose body prose is legend-tagged trade_name yields a
  // hundred "mentions", every one non-bold, failing the page for formatting
  // that was never the trade-name element's.
  const topSize = Math.max(...anchors.map((a) => a.el.font_size_pt || 0));
  const display = anchors.filter(
    (a) => (a.el.font_size_pt || 0) === topSize && topSize > bodySize,
  );
  if (!display.length)
    return {
      saltHolder: [],
      saltHolderGroups: [],
      claimForm: [],
      claimFormGroups: [],
      anchors: [],
      reason: "no_display_instance",
    };

  const saltHolder = [];
  // One entry per OCCURRENCE, not per span: "METFORMINA" on one line and
  // "CLORHIDRATO ExamplePharma" on the line below are two spans belonging to the
  // same single trade-name occurrence once runStart's adjacency walk joins
  // them. check1_16 used to read saltHolder flat, so this one occurrence on a
  // Blister Tray split into two "instances" with two different "spellings" --
  // confirmed 2026-09-16 against a real execution where that reported the
  // correctly-printed name as four disagreeing instances instead of two
  // agreeing ones. Grouped here, once, so every caller that wants "the whole
  // name as printed, per occurrence" doesn't re-derive the same walk.
  const saltHolderGroups = [];
  const claimForm = [];
  // Parallel to saltHolderGroups: group i's own claim/form spans, kept
  // separate per ANCHOR (not flattened) so a caller comparing one whole
  // printed OCCURRENCE (name + claim/form together, e.g. 1-15 against the
  // CRM's combined string) can pair group i with its own claim/form spans
  // instead of every occurrence's spans running together. A foil that
  // repeats the same design block several times down one panel prints this
  // same anchor pattern several times at the identical panel and rotation;
  // without this pairing, every repeat's spans were indistinguishable from
  // one another once flattened.
  const claimFormGroups = [];
  for (const a of display) {
    const prefix = a.prefix || runStart(a.list, a.i, (a.el.font_size_pt || 0) > bodySize ? bodySize : null);
    const anchorEl = a.list[a.i];
    const group = [...prefix, anchorEl];
    for (const s of group) saltHolder.push(s);
    saltHolderGroups.push(group);
    // Claim and Pharmaceutical Form: the same-size run that follows the
    // holder, found by nearest-neighbour search rather than by walking the
    // array forward from the anchor's own index -- see nearestInDirection's
    // comment. Taking only ONE span dropped the form where the artwork sets
    // it on its own line ("10 g/15 ml" / "Jarabe"), and 1-6 grades both, so
    // the walk continues line by line from whichever span it just found.
    const claimGroup = [];
    const used = new Set(group);
    let cursor = anchorEl;
    while (true) {
      const nx = nearestInDirection(a.list, used, cursor, a.el.font_size_pt, true, (a.el.font_size_pt || 0) > bodySize ? bodySize : null);
      if (!nx) break;
      if (/ExamplePharma/i.test(String(nx.text || ""))) break;
      claimForm.push(nx);
      claimGroup.push(nx);
      used.add(nx);
      cursor = nx;
    }
    claimFormGroups.push(claimGroup);
  }
  // A duplicate-stroke artefact -- the same glyph run extracted twice at an
  // identical bbox, confirmed 2026-09-30 on a real execution (Albendazol
  // foil, execution #####) -- means the walk above can claim ONE instance of
  // a claim/form span while its literal twin, never visited (nothing anchors
  // a second walk to it), is left uncaptured and graded as ordinary body
  // copy, failing 1-7's X/2 size rule on text that is actually set at the
  // trade name's own size. A true duplicate is defined purely by matching
  // text, rotation and bbox -- these always belong together, so claiming one
  // claims both.
  const claimedSoFar = new Set([...saltHolder, ...claimForm]);
  for (const e of els) {
    if (claimedSoFar.has(e) || !e.bbox_mm) continue;
    const isTwin = [...claimedSoFar].some(
      (c) =>
        c.text === e.text &&
        c.rotation_deg === e.rotation_deg &&
        c.bbox_mm &&
        c.bbox_mm.every((v, i) => Math.abs(v - e.bbox_mm[i]) < 0.01),
    );
    if (isTwin) {
      claimForm.push(e);
      claimedSoFar.add(e);
    }
  }
  return {
    saltHolder,
    saltHolderGroups,
    claimForm,
    claimFormGroups,
    anchors: display.map((a) => ({
      panel: a.panel,
      salt: a.salt,
      font_size_pt: a.el.font_size_pt,
    })),
  };
}

function modalSize(els) {
  const tally = new Map();
  for (const e of els) {
    if (typeof e.font_size_pt !== "number") continue;
    tally.set(e.font_size_pt, (tally.get(e.font_size_pt) || 0) + 1);
  }
  let best = 0,
    n = -1;
  for (const [sz, c] of tally.entries())
    if (c > n || (c === n && sz < best)) {
      best = sz;
      n = c;
    }
  return best;
}

function check1_5(els, bodySize) {
  const { saltHolder, anchors, reason } = tradeNameParts(els, bodySize);
  // Absence is NOT one of this query's FAIL conditions -- it lists only wrong
  // size, bold OFF and non-caps. Reporting "no trade name" as a failure would
  // invent a rule.
  if (!saltHolder.length)
    return {
      rule_id: "1-5",
      query_text: LIVE_QUERY_TEXT["1-5"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note:
        reason === "no_display_instance"
          ? "The trade name appears only at body size on this page (mentions inside body copy), so there is no trade-name element here to grade."
          : "No trade name located on this component.",
    };

  // ONE ROW PER ELEMENT PER PROPERTY. The query names three things -- bold,
  // ALL CAPS and size consistency -- so all three are reported for every
  // element, passing or not. Emitting only the failures made the report fall
  // back to a single "all constraints satisfied" row with no measured values
  // in it, which is indistinguishable from a rule that never ran.
  const r = evidenceRecorder();
  const q = SRC.query("1-5");

  for (const e of saltHolder) {
    const text = String(e.text || "").trim();
    const label = '"' + text.slice(0, 40) + '"';
    const where = { panel: e.panel, face: e.sop_face || null };

    r.check(
      label + " - bold",
      { value: "bold ON", ...q },
      {
        value:
          e.is_bold === true
            ? "bold ON"
            : e.is_bold === false
              ? "bold OFF"
              : "not reported",
        ...where,
        measured_against: "the font weight recorded for this span",
      },
      e.is_bold !== false,
    );

    r.check(
      label + " - font size",
      {
        value: 'the same size as every other Salt Name / "ExamplePharma" span',
        ...q,
      },
      {
        value: e.font_size_pt == null ? null : e.font_size_pt + " pt",
        ...where,
        measured_against: "the font size recorded for this span",
      },
      true,
    );
  }

  for (const a of anchors) {
    const letters = a.salt.replace(/[^A-Za-z\u00c0-\u00ff]/g, "");
    r.check(
      'Salt Name "' + a.salt.slice(0, 40) + '" - capitalisation',
      { value: "ALL CAPS", ...q },
      {
        value: a.salt,
        panel: a.panel,
        measured_against:
          "the letters of the Salt Name, ignoring digits and punctuation",
      },
      !letters || letters === letters.toUpperCase(),
    );
  }

  const sizes = [
    ...new Set(saltHolder.map((e) => e.font_size_pt).filter((v) => v != null)),
  ];
  r.check(
    'Salt Name and "ExamplePharma" are set at one single size',
    { value: "one size for all of them", ...q },
    {
      value:
        sizes.length === 1 ? sizes[0] + " pt" : sizes.join(" pt, ") + " pt",
      measured_against:
        sizes.length +
        " distinct size(s) across " +
        saltHolder.length +
        " span(s)",
    },
    sizes.length <= 1,
  );

  return evResult("1-5", r, {
    trade_names: anchors,
    spans_examined: saltHolder.length,
    spans: saltHolder.map((e) => ({
      panel: e.panel,
      text: String(e.text || "").slice(0, 44),
      font_size_pt: e.font_size_pt,
      is_bold: e.is_bold,
      font_name: e.font_name,
    })),
    sizes_used_pt: sizes,
  });
}

function check1_6(els, spec, bodySize) {
  const { claimForm, reason } = tradeNameParts(els, bodySize);
  if (!claimForm.length)
    return {
      rule_id: "1-6",
      query_text: LIVE_QUERY_TEXT["1-6"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: reason
        ? "No trade-name element on this page to take Claim and Pharmaceutical Form from."
        : "Trade name located, but nothing follows it to read as Claim / Pharmaceutical Form.",
    };
  const want = spec.font_family || "Calibri";
  const fontSource = spec.font_family
    ? SRC.query("1-6")
    : SRC.none(
        'The query names no font family for this rule; "Calibri" is the family every artwork in the corpus uses.',
      );

  // Same principle as 1-5: every element, every property the query names.
  const r = evidenceRecorder();
  const q = SRC.query("1-6");

  for (const e of claimForm) {
    const label =
      '"' +
      String(e.text || "")
        .trim()
        .slice(0, 40) +
      '"';
    const where = { panel: e.panel, face: e.sop_face || null };

    r.check(
      label + " - bold",
      { value: "not bold", ...q },
      {
        value:
          e.is_bold === true
            ? "bold ON"
            : e.is_bold === false
              ? "bold OFF"
              : "not reported",
        ...where,
        measured_against: "the font weight recorded for this span",
      },
      e.is_bold !== true,
    );

    r.check(
      label + " - font family",
      { value: want, ...fontSource },
      {
        value: e.font_name || "not reported",
        ...where,
        measured_against: "the font recorded for this span",
      },
      !e.font_name || e.font_name === want,
    );

    r.check(
      label + " - font size",
      {
        value: "the same size as every other Claim / Pharmaceutical Form span",
        ...q,
      },
      {
        value: e.font_size_pt == null ? null : e.font_size_pt + " pt",
        ...where,
        measured_against: "the font size recorded for this span",
      },
      true,
    );
  }

  const sizes = [
    ...new Set(claimForm.map((e) => e.font_size_pt).filter((v) => v != null)),
  ];
  r.check(
    "Claim and Pharmaceutical Form are set at one single size",
    { value: "one size for all of them", ...q },
    {
      value:
        sizes.length === 1 ? sizes[0] + " pt" : sizes.join(" pt, ") + " pt",
      measured_against:
        sizes.length +
        " distinct size(s) across " +
        claimForm.length +
        " span(s)",
    },
    sizes.length <= 1,
  );

  return evResult("1-6", r, {
    elements_examined: claimForm.length,
    claim_elements: claimForm.map((e) => ({
      panel: e.panel,
      text: String(e.text || "").slice(0, 44),
      font_size_pt: e.font_size_pt,
      is_bold: e.is_bold,
      font_name: e.font_name,
    })),
    required_font_family: want,
    sizes_used_pt: sizes,
  });
}

function check1_7(els, blocks) {
  // "Exclude trade name block" means the WHOLE block -- salt, holder, Claim and
  // Pharmaceutical Form. Excluding only the salt half left the claim span to be
  // graded as body copy, failing X/2 on every carton face carrying the name.
  const rawSize = (e) => NONINSERT_QA_SCOPE
    ? (Number.isFinite(e.font_size_pt_raw) ? e.font_size_pt_raw : null)
    : e.font_size_pt;
  const tn = tradeNameParts(els, modalSize(els));
  if (!tn.saltHolder.length)
    return skipResult(
      "1-7",
      "No trade-name element on this page, so X (Salt Name size) is undefined.",
    );
  const block = new Set([...tn.saltHolder, ...tn.claimForm]);
  const X = Math.max(
    ...tn.saltHolder
      .map((e) => rawSize(e))
      .filter((v) => typeof v === "number"),
  );
  if (!Number.isFinite(X)) return {
    rule_id: "1-7", verdict: "needs_review", failed_constraints: [],
    note: "Raw Salt Name font size unavailable; rounded font sizes cannot establish X/2 compliance."
  };
  const expected = X / 2;
  const boxed = blocks.filter((b) => b.boxed).map((b) => b.box_mm);
  // "Pasting Side" is a production/dieline guide label, not body copy -- it
  // is normally outlined vector and never reaches the extract at all (see
  // classifyFaces's own comment on the pasting flap), but confirmed
  // 2026-10-27 on a real execution (Deflazacort #####) it can be real,
  // extractable text instead, split "Pas" / "ting Side" by a kerning break
  // into two separate spans -- neither span's OWN text contains the full
  // phrase, so matching element-by-element misses it. Matched instead by
  // joining every element's text PER PANEL and testing the combined result,
  // the same way classifyFaces reads a whole panel's content as one string.
  const panelText = new Map();
  for (const e of els)
    panelText.set(e.panel, (panelText.get(e.panel) || "") + String(e.text || ""));
  const pastingPanels = new Set(
    [...panelText].filter(([, t]) => /^pastingside$/i.test(t.replace(/\s+/g, ""))).map(([p]) => p),
  );
  const body = els.filter(
    (e) => !block.has(e) && !boxed.some((box) => inBox(e, box)) && !pastingPanels.has(e.panel),
  );

  // X is DERIVED, so where it came from is stated on every row. Reporting only
  // aggregate counts ("body elements: 21, body sizes used: 5") told a reviewer
  // nothing about WHICH element was measured against WHAT -- the query asks for
  // "element identifier, font size, expected value", i.e. per element.
  const xSpan = tn.saltHolder.find((e) => rawSize(e) === X);
  const xSource = SRC.artwork(
    "the Salt Name on this component, set at " +
      X +
      " pt" +
      (xSpan
        ? " (panel " +
          xSpan.panel +
          ', "' +
          String(xSpan.text || "")
            .trim()
            .slice(0, 30) +
          '")'
        : ""),
  );

  const r = evidenceRecorder();
  for (const e of body) {
    if (typeof rawSize(e) !== "number") {
      r.add(
        '"' +
          String(e.text || "")
            .trim()
            .slice(0, 40) +
          '" - font size',
        { value: expected + " pt", ...xSource },
        { value: "no font size recorded for this span", panel: e.panel },
        NONINSERT_QA_SCOPE ? "needs_review" : "not_checked",
      );
      continue;
    }
    r.check(
      '"' +
        String(e.text || "")
          .trim()
          .slice(0, 40) +
        '" - font size',
      { value: expected + " pt  (X/2, X = " + X + " pt)", ...xSource },
      {
        value: rawSize(e) + " pt",
        panel: e.panel,
        face: e.sop_face || null,
        measured_against:
          "half the Salt Name size, i.e. " + X + " / 2 = " + expected + " pt",
      },
      Math.abs(rawSize(e) - expected) <= 0.05,
    );
  }

  if (!r.evidence.length)
    return skipResult(
      "1-7",
      "No body content on this component once the trade-name block and boxed tables are excluded.",
    );

  return evResult("1-7", r, {
    salt_name_size_X_pt: X,
    expected_body_size_pt: expected,
    x_taken_from: xSpan
      ? {
          panel: xSpan.panel,
          text: String(xSpan.text || "")
            .trim()
            .slice(0, 44),
        }
      : null,
    body_elements_examined: body.length,
    excluded_trade_name_block: block.size,
    excluded_in_tables: els.length - body.length - block.size,
    body_sizes_used_pt: [
      ...new Set(body.map((e) => rawSize(e)).filter((v) => v != null)),
    ].sort((m, n) => m - n),
  });
}

// -- 1-45 / 1-46 / 1-47: labelled blocks -- sequence, colons, alignment ------
//
// Blocks are found by their label text, not by legend: the extractor tags this
// region batch_coding on one file and lumps the registration lines under the
// same tag on another. The labels the query names ARE the definition.

// The queries say "strict vertical alignment" and give no number. This is a
// measurement allowance, NOT a spec value -- the artwork aligns these columns
// with padding spaces, whose widths do not divide evenly, so identical
// coordinates are unachievable by construction.
const COLON_ALIGN_TOL_MM = 0.5;

// "Codigo" with an accent vs the query's without, "Rep. Dom." vs "Rep.Dom." --
// compare on letters only, ignoring accents, case, spacing and punctuation.
function normLabel(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[.\s]+/g, "")
    .trim();
}

function parseExpectedSequence(queryText) {
  const t = String(queryText || "").replace(/\s+/g, " ");
  const bracket = t.match(/\[([^\]]+?)(?:\s*[—–-]\s|\])/);
  if (bracket)
    return bracket[1]
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);
  const list = t.match(
    /exactly\s+matches:\s*(.+?)(?:,?\s*each\s+followed|\s+followed\s+by\s+a\s+colon)/i,
  );
  if (list)
    return list[1]
      .split(",")
      .map((s) => s.trim().replace(/\.$/, ""))
      .filter(Boolean);
  return null;
}

function blockLines(els, matcher) {
  const byPanel = new Map();
  for (const e of els) {
    if (!e.bbox_mm || !matcher(String(e.text || "").trim())) continue;
    if (!byPanel.has(e.panel)) byPanel.set(e.panel, []);
    byPanel.get(e.panel).push(e);
  }
  if (!byPanel.size) return null;
  // A carton repeats the block on more than one face; grade the fullest one.
  let best = null;
  for (const [panel, list] of byPanel.entries())
    if (!best || list.length > best.list.length) best = { panel, list };
  best.list.sort(readingOrder);
  return best;
}

// The label's own colon is the FIRST in the span -- a populated line reads
// "Honduras  : HN-M-0000-0000" and any later colon belongs to the value.
//
// Some artworks draw the colon as its OWN text element instead, offset into a
// column well to the right of the label so a whole block of labels can line
// their colons up (the same alignment SOP 1.1.8/2.5 asks for, just built with
// a separate span rather than padding spaces inside one). Confirmed
// 2026-09-16 against a real execution (#####) where "Código", "Fecha Fab" and
// "Vence" each print their colon as a standalone ":" span sharing the exact
// y-range of the label, at a common x -- while "Lote No." on the SAME
// artwork merges its colon into the label's own span. Reading only the
// label's own span reported three of the four labels as missing a colon they
// print in plain sight, immediately to the right.
function colonOf(e, els) {
  const cs = (e.alignment && e.alignment.colons) || [];
  if (cs.length) return cs[0];
  if (!els || !e.bbox_mm) return null;
  const [ex0, ey0, , ey1] = e.bbox_mm;
  const midY = (ey0 + ey1) / 2;
  let best = null;
  for (const other of els) {
    if (other === e || !other.bbox_mm) continue;
    const ot = String(other.text || "").trim();
    // Either a standalone colon glyph, or a colon fused onto the FRONT of
    // the value span itself. Confirmed 2026-09-25, execution #####
    // (Azithromycin #####): "Guatemala " (label, no colon) sits beside
    // ": PF-00000" (colon and the registration number printed as ONE span)
    // -- neither the label's own text nor a bare ":" matched it, so this
    // label read as having no colon at all despite one being right there.
    if (ot !== ":" && !/^:/.test(ot)) continue;
    const [ox0, oy0, , oy1] = other.bbox_mm;
    // Compared against the label's own START, not its end: a trailing space
    // in the label's text ("Fecha Fab ") widens its own bbox past where the
    // colon visually starts, so requiring the colon to begin at or after the
    // label's END rejected a colon that plainly belongs to it.
    if (ox0 <= ex0) continue;
    if (midY < oy0 - 0.5 || midY > oy1 + 0.5) continue; // same baseline only
    if (!best || ox0 < best.bbox_mm[0]) best = other;
  }
  return best;
}

function checkColonBlock(ruleId, expected, matcher, els) {
  if (!expected || !expected.length)
    return skipResult(
      ruleId,
      "The expected label sequence could not be read from the query text.",
    );
  const found = blockLines(els, matcher);
  if (!found)
    return {
      rule_id: ruleId,
      query_text: LIVE_QUERY_TEXT[ruleId] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No block matching any of the expected labels was found on this component.",
    };

  const failed = [];
  const lines = found.list.map((e) => {
    const text = String(e.text || "").trim();
    const c = colonOf(e, els);
    return {
      text: text.slice(0, 48),
      label: text.split(":")[0].trim(),
      has_colon: !!c,
      rotation_deg: (((e.rotation_deg || 0) % 360) + 360) % 360,
      colon_x_mm: c ? +c.bbox_mm[0].toFixed(2) : null,
      colon_y_mm: c ? +c.bbox_mm[1].toFixed(2) : null,
    };
  });

  const gotSeq = lines.map((l) => normLabel(l.label));
  const wantSeq = expected.map(normLabel);
  if (
    gotSeq.length !== wantSeq.length ||
    gotSeq.some((g, i) => g !== wantSeq[i])
  ) {
    failed.push({
      constraint: "label sequence must match the query exactly, in order",
      expected,
      found: lines.map((l) => l.label),
      missing: expected.filter((w) => !gotSeq.includes(normLabel(w))),
      unexpected: lines
        .map((l) => l.label)
        .filter((g) => !wantSeq.includes(normLabel(g))),
    });
  }

  for (const l of lines)
    if (!l.has_colon)
      failed.push({
        constraint: "every label must be followed by a colon",
        found: l.label,
      });

  // Alignment is measured PER ORIENTATION, along that orientation's own axis.
  //
  // On a Foil the batch block is split: "Codigo:" is set horizontally while
  // "Lote No. / Fecha Fab / Vence" sit rotated inside the stereo-print box.
  // Those three are aligned to 0.07mm -- along y, because that is the direction
  // their baselines run. Their x values span 2.58mm, which is only the
  // direction the lines stack. Comparing x across the whole block called a
  // perfectly aligned box badly misaligned AND compared it against text in a
  // different orientation, which shares no axis with it at all.
  //
  //   rot 0 / 180  -> baselines horizontal, lines stack vertically: compare X.
  //   rot 90 / 270 -> baselines vertical, lines stack horizontally: compare Y.
  const axisFor = (rot) => (rot === 90 || rot === 270 ? "y" : "x");
  const coordOf = (l) =>
    axisFor(l.rotation_deg) === "x" ? l.colon_x_mm : l.colon_y_mm;

  const byRotation = new Map();
  for (const l of lines) {
    if (l.colon_x_mm == null) continue;
    if (!byRotation.has(l.rotation_deg)) byRotation.set(l.rotation_deg, []);
    byRotation.get(l.rotation_deg).push(l);
  }

  const groups = [];
  for (const [rot, group] of [...byRotation.entries()].sort(
    (a, b) => a[0] - b[0],
  )) {
    const axis = axisFor(rot);
    const vals = group.map(coordOf);
    // Median, not mean: it does not drift toward one stray colon, so the
    // offsets stay readable as "this one is out", not "everything is out".
    const sorted = [...vals].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    const reference = +(
      sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
    ).toFixed(3);
    const spread = +(sorted[sorted.length - 1] - sorted[0]).toFixed(3);
    for (const l of group) {
      l.align_axis = axis;
      l.align_coord_mm = coordOf(l);
      l.offset_mm = +(coordOf(l) - reference).toFixed(3);
    }
    groups.push({
      rotation_deg: rot,
      compared_along: axis,
      colons_compared: group.length,
      reference_mm: reference,
      max_spread_mm: spread,
      // The two extremes. The per-colon rows name whichever colon sits at one
      // of these when the group is out of tolerance, so a reviewer knows which
      // one to move rather than only that the group is wrong.
      min_mm: sorted[0],
      max_mm: sorted[sorted.length - 1],
      // One colon on its own has nothing to line up against, so no verdict.
      aligned: group.length > 1 ? spread <= COLON_ALIGN_TOL_MM : null,
      positions: group.map((l) => ({
        label: l.label,
        [axis + "_mm"]: coordOf(l),
        offset_mm: l.offset_mm,
      })),
    });
  }

  const judged = groups.filter((g) => g.aligned !== null);
  const aligned = judged.length ? judged.every((g) => g.aligned) : null;
  for (const g of groups) {
    if (g.aligned !== false) continue;
    failed.push({
      constraint:
        "colons set at " +
        g.rotation_deg +
        " degrees must line up with each other",
      compared_along: g.compared_along,
      max_spread_mm: g.max_spread_mm,
      tolerance_mm: COLON_ALIGN_TOL_MM,
      reference_mm: g.reference_mm,
      positions: g.positions,
    });
  }

  // Three kinds of row, one per thing actually inspected: the sequence as a
  // whole, then EVERY label's colon, then EVERY colon's alignment offset.
  // Previously only the failures were emitted, so a correct block produced a
  // single "all constraints satisfied" line and a reader could not tell which
  // labels had been looked at at all.
  const r = evidenceRecorder();
  const q = SRC.query(ruleId);

  r.check(
    "the labels appear in the order the query lists them",
    { value: expected.join(" / "), ...q },
    {
      value: lines.map((l) => l.label).join(" / "),
      panel: found.panel,
      measured_against: lines.length + " label line(s) found in this block",
    },
    !(
      gotSeq.length !== wantSeq.length ||
      gotSeq.some((g, i) => g !== wantSeq[i])
    ),
  );

  for (const l of lines) {
    r.check(
      '"' + l.label + '" is followed by a colon',
      { value: "a colon directly after the label", ...q },
      {
        value: l.has_colon ? "colon present" : "no colon found",
        panel: found.panel,
        measured_against: 'the line as printed: "' + l.text + '"',
      },
      l.has_colon,
    );
  }

  for (const g of groups) {
    for (const p of g.positions) {
      if (g.aligned === null) {
        r.add(
          '"' + p.label + '" - colon alignment',
          {
            value: null,
            ...SRC.none(
              "Only one colon is set at " +
                g.rotation_deg +
                " degrees on this component, so there is nothing for it to line up against.",
            ),
          },
          {
            value:
              p[g.compared_along + "_mm"] + " mm along " + g.compared_along,
            panel: found.panel,
          },
          "not_checked",
        );
        continue;
      }
      // Grading each colon against the tolerance INDIVIDUALLY would be laxer
      // than the rule -- four colons at -0.32, +0.20, -0.02, +0.02 are each
      // inside 0.5 mm while spanning 0.52 mm between the outermost two, which
      // is the thing "strict vertical alignment" is about. So the group row
      // below remains the graded verdict.
      //
      // But leaving every colon "not checked" told a reviewer that the group
      // was misaligned and nothing about WHICH colon to move. A colon is now
      // marked as the offender when it sits at one of the two extremes that
      // define the spread, and only when that spread is out of tolerance --
      // moving one of those two is what closes the gap.
      const axis = g.compared_along + "_mm";
      const atMin = p[axis] === g.min_mm;
      const atMax = p[axis] === g.max_mm;
      const culprit = g.aligned === false && (atMin || atMax);
      r.check(
        '"' + p.label + '" - colon position',
        { value: "in line with the other colons at this orientation", ...q },
        {
          value:
            p[axis] + " mm along " + g.compared_along + " (" +
            (p.offset_mm >= 0 ? "+" : "") + p.offset_mm + " mm from the group reference)",
          panel: found.panel,
          measured_against:
            "the median colon position of the " +
            g.colons_compared +
            " colon(s) set at " +
            g.rotation_deg +
            " degrees (" +
            g.reference_mm +
            " mm along " +
            g.compared_along +
            ")",
          ...(culprit
            ? {
                note:
                  "This colon is the " +
                  (atMin ? "lowest" : "highest") +
                  " of the group at " + p[axis] + " mm. It and the " +
                  (atMin ? "highest" : "lowest") + " one (" +
                  (atMin ? g.max_mm : g.min_mm) +
                  " mm) are the pair that span " + g.max_spread_mm +
                  " mm. Moving either of the two by " +
                  (+(g.max_spread_mm - COLON_ALIGN_TOL_MM).toFixed(2)) +
                  " mm brings the group inside " + COLON_ALIGN_TOL_MM + " mm.",
              }
            : {}),
        },
        !culprit,
      );
    }
    // min/max are what the per-colon rows above point at, so they are computed
    // once here rather than re-derived per row.
    // The graded test: how far apart the outermost two colons are.
    if (g.aligned !== null) {
      r.check(
        "the " +
          g.colons_compared +
          " colons set at " +
          g.rotation_deg +
          " degrees line up with each other",
        {
          value: "all within " + COLON_ALIGN_TOL_MM + " mm of each other",
          ...q,
        },
        {
          value: g.max_spread_mm + " mm between the outermost two",
          panel: found.panel,
          measured_against:
            "colon positions along " +
            g.compared_along +
            ": " +
            g.positions
              .map(
                (p2) => p2.label + " " + p2[g.compared_along + "_mm"] + " mm",
              )
              .join(", "),
        },
        g.aligned,
      );
    }
  }

  return evResult(
    ruleId,
    r,
    {
      panel: found.panel,
      lines,
      colon_alignment: {
        aligned,
        tolerance_mm: COLON_ALIGN_TOL_MM,
        orientation_groups: groups,
      },
      expected_sequence: expected,
    },
    {
      tolerance_note:
        'The query states "strict vertical alignment" without a number. ' +
        COLON_ALIGN_TOL_MM +
        "mm is a measurement allowance, not a spec value; " +
        "every colon position and its offset is listed so the verdict can be re-judged. " +
        "Colons are compared only against others in the same orientation.",
    },
  );
}

// The batch-coding labels are NOT held here. 1-45 states the sequence it
// wants -- [Codigo/Lote No./Fecha Fab./Vence] -- and that parsed sequence is
// also the definition of which lines belong to the block. A separate
// hardcoded regex would drift out of step with the query the moment either
// changed, and would silently keep matching the old labels.
function check1_45(els) {
  const expected = parseExpectedSequence(LIVE_QUERY_TEXT["1-45"]);
  if (!expected || !expected.length)
    return skipResult(
      "1-45",
      "The expected label sequence could not be read from the query text.",
    );
  const wanted = new Set(expected.map(normLabel));
  return checkColonBlock(
    "1-45",
    expected,
    (t) => wanted.has(normLabel(t.split(":")[0])),
    els,
  );
}

// -- 1-54, Foil only: "Lote No." / "Vence" at the STEREO PRINT box,
// once per repeated pattern INSTANCE down the strip ------------------------
// Registered by the team as s_no 1-54 (2026-09-30), after this check was
// already written and proven against real executions -- see RID below.
// Originally added per the team (2026-09-24): "Inspect
// ONLY the batch-coding block at the 'STEREO PRINT' location on the foil;
// ignore all other artwork text. Verify the labels appear top-to-bottom
// exactly as Lote No. followed by Vence, with each label followed by a colon
// (spaces before the colon permitted). Verify that the two colons are in
// strict vertical alignment (same horizontal position). FAIL if either
// label/colon is missing, the sequence is incorrect, the colons are not
// vertically aligned, or the block cannot be clearly verified."
//
// Widened 2026-09-26 to also grade "Fecha Fab.", then REVERTED 2026-09-29 per
// the team: confirmed on a real execution (product #####, Metronidazol) that
// a foil's stereo print box does not always print "Fecha Fab." at all --
// that artwork's own box is genuinely just Lote No. / Vence, two lines, and
// the widened check reported a correctly-printed two-line box as FAIL for
// missing a third line the artwork was never meant to carry. Back to
// grading only Lote No. and Vence; "Fecha Fab." (when present) is ignored
// like every other artwork element this query does not name, not treated as
// a required or a prohibited element either way.
//
// 1-45 already grades a batch-coding sequence, but it never fires on Foil --
// its own art_queries rows only ever name Outer/Mono/Inner Carton, Label and
// Sachet -- and its expected sequence is 4 labels (Codigo/Lote No./Fecha
// Fab./Vence), which does not match what a Foil actually prints. Confirmed
// 2026-09-24 against a real execution (#####, Amlodipine #####): that
// artwork's own stereo print box printed THREE lines -- Lote No. / Fecha
// Fab. / Vence -- which is why "Fecha Fab." was tried as a required label at
// all; the 2026-09-29 finding above shows a THIRD line is not universal
// across foils, so it is back to being scoped out rather than required.
//
// A two-track foil prints this whole block twice, once per track, often
// mirrored (confirmed on the same execution: one track rotated 270 degrees
// reading in ascending X, the other rotated 90 reading in descending X --
// see readingOrder's own per-rotation cases, which already handle both).
// SEPARATELY, one track can itself print the whole design several times down
// its own length -- a "repeat" (the artwork's own declared header field,
// e.g. 92 mm) -- and each repeat is its own genuine instance with its own
// stereo print box, not a duplicate of the same one. Confirmed 2026-09-26 on
// a real execution (product #####, Indapamida): a single-track foil printed
// its design 4 times down a 190 mm panel, and every instance's stereo print
// box was being merged into one another (see splitTracks's own comment on
// its stray-fold heuristic, fixed alongside this). Each instance -- whether
// it comes from a second mirrored track or from the same track repeating
// down its length -- is graded independently, the same way auditFoil grades
// its own per-track content.
//
// colonOf/readingOrder/splitTracks/normLabel/COLON_ALIGN_TOL_MM are the exact
// helpers 1-45/46/47 already use and already calibrated against a Foil's
// rotated stereo-print text (see checkColonBlock's own comment on axisFor) --
// reused here rather than re-derived, so a future fix to colon detection or
// alignment tolerance does not have to be made twice.
function checkFoilStereoPrintSequence(els, componentType) {
  // Registered by the team as s_no 1-54 after this function was already
  // written and proven (see the long header comment above) -- the rule_id
  // changed to match, query_text now reads the live query the same way
  // every other numbered rule does, but the check itself is unchanged.
  const RID = "1-54";
  if (!/foil/i.test(String(componentType || "")))
    return {
      rule_id: RID,
      query_text: LIVE_QUERY_TEXT[RID] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "This check applies only to the Foil component.",
    };

  const EXPECTED = ["Lote No.", "Vence"];
  const wanted = new Set(EXPECTED.map(normLabel));
  const isMatch = (e) =>
    e.bbox_mm && wanted.has(normLabel(String(e.text || "").split(":")[0]));

  // Cluster the matched labels DIRECTLY by their own mutual gap, rather than
  // via splitTracks's main/stray fold. That fold decides where a small
  // cluster belongs by finding the nearest large ">3 element" cluster -- built
  // for a genuine two-track mirrored foil, where each track's own body copy
  // IS that large cluster. It breaks down when the same design REPEATS DOWN
  // one track: every repeat's own body copy runs together into ONE giant,
  // continuous, ungappable cluster (no internal gap ever exceeds
  // TRACK_GAP_MM, since one repeat's last line sits close behind the next
  // repeat's first line), so there is only ever ONE "main" for every stray to
  // fold into regardless of which repeat it actually sits beside. Confirmed
  // 2026-09-26 on a real execution (Indapamida #####, a 4-up foil): all 4
  // repeats' stereo-print boxes folded into that one giant cluster, merging 4
  // separate instances' batch-code text into a single false "instance". The
  // matched labels themselves have no such problem -- WITHIN one instance
  // they sit almost exactly on top of each other on this axis (gap ~0),
  // and BETWEEN instances the gap is the full repeat spacing (tens of mm) --
  // so clustering them straight from clusterByGap already gives one cluster
  // per genuine instance, no folding needed.
  const allEls = (els || []).filter((e) => e.bbox_mm);
  const matched = allEls.filter(isMatch);
  // Broader than `wanted` -- excludes the WHOLE stereo-print box's own text
  // (not just the labels currently graded) from the "others" pool used to
  // find each instance's baseline orientation below. Confirmed 2026-09-29 on
  // a real execution (Indapamida #####): reverting EXPECTED to just Lote
  // No./Vence (see this function's own header comment) made "Fecha Fab." --
  // printed at the SAME rotation as the stereo box, immediately next to Lote
  // No./Vence -- look like ordinary body copy to nearestRotation below,
  // which then picked it as "the nearest surrounding content" instead of the
  // instance's true body text, reporting a false baseline and a false
  // rotation-check FAIL.
  const STEREO_BOX_TEXT_RE = /^\s*(c[oó]digo|lote\s*no|fecha\s*fab|vence)\s*:?/i;
  const others = allEls.filter(
    (e) => !isMatch(e) && !STEREO_BOX_TEXT_RE.test(String(e.text || "")),
  );
  // This instance's baseline orientation: the rotation of whichever OTHER
  // (non-label) element sits physically nearest this cluster -- not a modal
  // rotation over some pre-grouped set, since there is no such grouping here
  // any more; the nearest element is simply this same repeat's own body copy.
  const nearestRotation = (cluster) => {
    if (!others.length) return null;
    const cx =
      cluster.reduce((n, e) => n + (e.bbox_mm[0] + e.bbox_mm[2]) / 2, 0) /
      cluster.length;
    const cy =
      cluster.reduce((n, e) => n + (e.bbox_mm[1] + e.bbox_mm[3]) / 2, 0) /
      cluster.length;
    let best = null,
      bestD = Infinity;
    for (const o of others) {
      const ox = (o.bbox_mm[0] + o.bbox_mm[2]) / 2;
      const oy = (o.bbox_mm[1] + o.bbox_mm[3]) / 2;
      const d = Math.abs(ox - cx) + Math.abs(oy - cy);
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    return best ? (((best.rotation_deg || 0) % 360) + 360) % 360 : null;
  };
  const tracks = cluster2D(matched).map((tk) => ({
    rot: tk.rot,
    els: tk.els,
    baseline_rot: nearestRotation(tk.els),
  }));
  if (!tracks.length)
    return {
      rule_id: RID,
      query_text: LIVE_QUERY_TEXT[RID] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note:
        'No "Lote No." / "Vence" batch-coding text was found in a stereo print box on this component.',
    };

  // Row.column position, matching the convention already used for carton
  // panels ("2.1" = row 2, column 1) -- per the team, a flat "instance N of
  // M" count plus a bare rotation angle does not say WHERE an instance sits,
  // so a rotated instance and an upright one on the same physical spot read
  // as unrelated. Row groups by TRACK (every repeat down one track shares
  // one rotation -- see this function's header comment on mirrored tracks);
  // column is the repeat's position along that track's own length. Both are
  // ordered spatially -- row along the cross-axis, column along the repeat
  // axis -- not by rotation value, so row 1 is whichever track actually sits
  // first on the page, matching how carton panels are numbered by position.
  const sideways = (() => {
    const r0 = (((tracks[0].els[0].rotation_deg || 0) % 360) + 360) % 360;
    return r0 === 90 || r0 === 270;
  })();
  const centreOf = (tk) => ({
    cx:
      tk.els.reduce((n, e) => n + (e.bbox_mm[0] + e.bbox_mm[2]) / 2, 0) /
      tk.els.length,
    cy:
      tk.els.reduce((n, e) => n + (e.bbox_mm[1] + e.bbox_mm[3]) / 2, 0) /
      tk.els.length,
  });
  const rowAxis = sideways ? "cx" : "cy";
  const colAxis = sideways ? "cy" : "cx";
  const byRowRot = new Map();
  for (const tk of tracks) {
    const rot = (((tk.els[0].rotation_deg || 0) % 360) + 360) % 360;
    if (!byRowRot.has(rot)) byRowRot.set(rot, []);
    byRowRot.get(rot).push({ tk, ...centreOf(tk) });
  }
  const rows = [...byRowRot.values()]
    .map((ws) => ({
      ws,
      pos: ws.reduce((n, w) => n + w[rowAxis], 0) / ws.length,
    }))
    .sort((a, b) => a.pos - b.pos);
  const rowColOf = new Map();
  rows.forEach((row, ri) => {
    row.ws.sort((a, b) => a[colAxis] - b[colAxis]);
    row.ws.forEach((w, ci) => rowColOf.set(w.tk, ri + 1 + "." + (ci + 1)));
  });

  const r = evidenceRecorder();
  const q = SRC.query(RID);

  tracks.forEach((tk, ti) => {
    // tk.rot IS reliable here (unlike splitTracks's own folded tracks): this
    // function clusters the matched labels directly with no fold step, so
    // every element in tk.els shares the one rotation clusterByGap grouped
    // them under. Read straight off the first element rather than tk.rot
    // purely so this still works if that ever changes.
    const rot = (((tk.els[0].rotation_deg || 0) % 360) + 360) % 360;
    const tag =
      tracks.length > 1
        ? " -- position " + rowColOf.get(tk) + " (" + rot + "°)"
        : "";
    const lines = tk.els
      .slice()
      .sort(readingOrder)
      .map((e) => {
        const text = String(e.text || "").trim();
        const c = colonOf(e, els);
        return {
          text: text.slice(0, 48),
          label: text.split(":")[0].trim(),
          panel: e.panel,
          has_colon: !!c,
          colon_x_mm: c ? Number(c.bbox_mm[0]) : null,
          colon_y_mm: c ? Number(c.bbox_mm[1]) : null,
        };
      });

    const gotSeq = lines.map((l) => normLabel(l.label));
    const wantSeq = EXPECTED.map(normLabel);
    const seqOk =
      gotSeq.length === wantSeq.length &&
      gotSeq.every((g, i) => g === wantSeq[i]);
    r.check(
      "the labels appear top-to-bottom as " + EXPECTED.join(", ") + tag,
      { value: EXPECTED.join(" / "), ...q },
      {
        value: lines.map((l) => l.label).join(" / ") || "no labels found",
        panel: lines[0] && lines[0].panel,
        measured_against:
          "the stereo print box text on this instance, ignoring every other artwork element",
      },
      seqOk,
    );

    for (const l of lines)
      r.check(
        '"' + l.label + '" is followed by a colon' + tag,
        { value: "a colon directly after the label", ...q },
        {
          value: l.has_colon ? "colon present" : "no colon found",
          panel: l.panel,
          measured_against: 'the line as printed: "' + l.text + '"',
        },
        l.has_colon,
      );

    // Same per-rotation axis rule checkColonBlock uses: baselines vertical at
    // 90/270 (lines stack left-right), so the colons line up along y; upright
    // text would line up along x.
    const axis = rot === 90 || rot === 270 ? "y" : "x";
    const coordOf = (l) => (axis === "x" ? l.colon_x_mm : l.colon_y_mm);
    const withColon = lines.filter((l) => coordOf(l) != null);
    // Tolerance is COLON_ALIGN_TOL_MM, the same constant this function's own
    // header comment already promises to reuse -- confirmed 2026-10-27 this
    // branch instead hardcoded <= 1e-9 (effectively exact equality), which a
    // real execution (Deflazacort #####, Foil) failed on a genuine, correctly
    // printed artwork: "Lote No." and "Vence" are two SEPARATE text runs, and
    // their own colon glyphs' extracted bboxes differ by 0.04mm even though
    // both are printed on the identical baseline -- ordinary per-glyph font
    // metric precision, not a visible or real print misalignment (0.04mm is
    // roughly one dot at typical print resolution, far below what 1-45's own
    // colon-alignment check already treats as "aligned" for this exact kind
    // of measurement).
    if (withColon.length > 1) {
      const vals = withColon.map(coordOf);
      const spread = +(Math.max(...vals) - Math.min(...vals)).toFixed(3);
      r.check(
        "the colons are in strict vertical alignment" + tag,
        {
          value: "within " + COLON_ALIGN_TOL_MM + " mm of each other",
          ...q,
        },
        {
          value: spread + " mm apart",
          measured_against:
            "colon positions along " +
            axis +
            ": " +
            withColon.map((l) => l.label + " " + coordOf(l) + " mm").join(", "),
        },
        Math.max(...vals) - Math.min(...vals) <= COLON_ALIGN_TOL_MM,
      );
    } else if (withColon.length === 1) {
      r.add(
        "the colons are in strict vertical alignment" + tag,
        {
          value: null,
          ...SRC.none(
            "Only one label on this instance has a colon, so there is nothing to line it up against.",
          ),
        },
        { value: withColon[0].label + " only" },
        "not_checked",
      );
    }

    // The stereo print box is set at a fixed rotation relative to THIS
    // instance's own surrounding content, not at a fixed absolute rotation --
    // per the team (2026-09-26): "each stereo print is 270 degrees of the
    // baseline of that particular instance of foil, whatever degree the
    // instance itself is at." tk.baseline_rot is the modal rotation of this
    // same spatial cluster's OTHER (non-label) text, i.e. this instance's own
    // orientation before the stereo print box's own rotation is applied.
    if (tk.baseline_rot != null) {
      const wantRot = (tk.baseline_rot + 270) % 360;
      r.check(
        "the stereo print box is rotated 270° from this instance's own baseline orientation" +
          tag,
        {
          value:
            "baseline " + tk.baseline_rot + "° + 270° = " + wantRot + "°",
          ...q,
        },
        {
          value: rot + "°",
          measured_against:
            "this instance's own surrounding content is set at " +
            tk.baseline_rot +
            "°",
        },
        rot === wantRot,
      );
    } else {
      r.add(
        "the stereo print box is rotated 270° from this instance's own baseline orientation" +
          tag,
        {
          value: null,
          ...SRC.none(
            "This instance's own baseline orientation could not be determined -- no other text was found in the same spatial cluster as this stereo print box.",
          ),
        },
        { value: rot + "°" },
        "not_checked",
      );
    }
  });

  return evResult(
    RID,
    r,
    { instances: tracks.length },
    {
      note:
        "Registered as s_no 1-54. Added per the team (2026-09-24), widened 2026-09-26 to include " +
        '"Fecha Fab.", reverted 2026-09-29 (not every foil prints a third line). Foil-only, mirrors ' +
        "1-45's sequence/colon/alignment logic scoped to \"Lote No.\" and \"Vence\" (\"ignore all other " +
        'artwork text", including "Fecha Fab." when present); each repeated pattern instance down the ' +
        "strip is graded separately, and each instance's stereo print box is checked for a 270° " +
        "rotation relative to that instance's own baseline orientation.",
    },
  );
}

function checkRegistration(ruleId, els) {
  const expected = parseExpectedSequence(LIVE_QUERY_TEXT[ruleId]);
  if (!expected)
    return skipResult(
      ruleId,
      "The expected country sequence could not be read from the query text.",
    );
  const wantSet = new Set(expected.map(normLabel));
  const res = checkColonBlock(
    ruleId,
    expected,
    (t) => wantSet.has(normLabel(t.split(":")[0])),
    els,
  );
  if (res.verdict === "not_applicable" || res.verdict === "spec_unavailable")
    return res;

  const heading = els.find((e) =>
    /^registro\s+sanitario/i.test(String(e.text || "").trim()),
  );
  res.found.heading_found = heading ? String(heading.text).trim() : null;
  if (!heading) {
    res.failed_constraints.push({
      constraint: 'the "[[PLACEHOLDER: SOP wording]]" heading must be present',
      found: null,
    });
  } else if (heading.panel !== res.found.panel) {
    res.failed_constraints.push({
      constraint:
        'the country list must sit on the same face as the "[[PLACEHOLDER: SOP wording]]" heading',
      found: { heading_panel: heading.panel, countries_panel: res.found.panel },
    });
  }
  // checkColonBlock built the evidence; the two extra constraints added here
  // have to appear there too, or the row count and the verdict disagree.
  res.evidence = res.evidence || [];
  res.evidence.push({
    constraint: 'the "[[PLACEHOLDER: SOP wording]]" heading is present',
    verdict: heading ? "pass" : "fail",
    expected: { value: "[[PLACEHOLDER: SOP wording]]", ...SRC.query(ruleId) },
    found: {
      value: heading
        ? String(heading.text).trim()
        : "not found on this component",
      panel: heading ? heading.panel : null,
      measured_against: "the text elements of this component",
    },
  });
  if (heading) {
    res.evidence.push({
      constraint:
        'the country list sits on the same face as the "[[PLACEHOLDER: SOP wording]]" heading',
      verdict: heading.panel === res.found.panel ? "pass" : "fail",
      expected: {
        value: "the same panel as the heading",
        ...SRC.query(ruleId),
      },
      found: {
        value:
          "heading on panel " +
          heading.panel +
          ", country list on panel " +
          res.found.panel,
        panel: res.found.panel,
        measured_against: "the panel each was found on",
      },
    });
  }
  res.evidence_summary = res.evidence.reduce(
    (a, e) => ((a[e.verdict] = (a[e.verdict] || 0) + 1), a),
    { of: res.evidence.length },
  );
  res.verdict = res.failed_constraints.length ? "fail" : "pass";
  return res;
}

const check1_46 = (els) => checkRegistration("1-46", els);
const check1_47 = (els) => checkRegistration("1-47", els);

// ===========================================================================
// Batch 2 -- string, format and geometry rules.
//
// SPANISH FILE ONLY. Many queries name both files ("In the English artwork
// file, search for X. In the Spanish artwork file, search for Y"). Only the
// Spanish clause is graded; anything scoped to the English file is reported as
// deferred rather than silently passed, because a string that is missing here
// would otherwise look checked when it was not.
// ===========================================================================

// Which file a clause belongs to. Queries are written as prose, so the file
// scope is carried by the sentence a quoted string sits in.
function clauseScope(sentence) {
  if (/english\s+(artwork\s+)?file/i.test(sentence)) return "english";
  if (/spanish\s+(artwork\s+)?file/i.test(sentence)) return "spanish";
  return "both";
}

// Quoted literals, each tagged with the file its sentence scopes it to.
function quotedLiterals(queryText) {
  const out = [];
  // Parenthesised clauses are annotations ABOUT the required string, not more
  // required strings: '(case-sensitive, including accent on "Despues", comma
  // after "administrado")' yielded three "required" strings instead of one and
  // failed the page twice over for words already inside the sentence.
  const text = String(queryText || "")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ");
  for (const sentence of text.split(/(?<=\.)\s+(?=[A-Z])/)) {
    const scope = clauseScope(sentence);
    const re = /[“”«]([^“”«»]{3,})[“”»]|"([^"]{3,})"/g;
    let m;
    while ((m = re.exec(sentence))) {
      const lit = (m[1] || m[2] || "").trim();
      if (!lit || /^(YES|NO|N\/A|PASS|FAIL)$/i.test(lit)) continue;
      out.push({ literal: lit, scope });
    }
  }
  return out;
}

// Two surfaces, and the choice between them is not cosmetic:
//
//   blockTexts -- spans JOINED WITH SPACES. Needed for long literals, which
//     span several spans. Must NEVER be used for spacing rules: the joining
//     space is not in the artwork, so "contiene:" always looks like it has a
//     space after it and the check silently passes on an artefact.
//   elTexts    -- raw span text, whitespace exactly as authored. This is the
//     surface for every colon/slash/trailing-space rule.
// -- column detection from the artwork's own layout --------------------------
//
// A PDF text block is a geometric rectangle, and it happily swallows the
// column next to it. On the ##### vial label one block is 41mm wide and holds
// BOTH the left track (composition, storage) and the right track (registration
// numbers, manufacturer address). Joined in y-then-x order the two interleave,
// so the address read back as
//
//   "Fabricado en la India por: ExamplePharma Ltd.
//    Conservar en un lugar seco a una temperatura menor a 30C.
//    India; Para: ExampleDistributor, India"
//
// -- a storage sentence spliced into the middle of the address. 1-26 compared
// that against the required address and reported a mismatch, when the artwork
// is in fact correct. The same splice is why "[[PLACEHOLDER: SOP wording]]" carries
// legend `trade_name`: the extractor assigns one legend per block, and half
// this block's content belongs to the other column.
//
// Clustering by left-edge GAP does not separate them either. The gap here is
// 1.79mm (left track ends at x=99.02, right starts at x=100.83), so the old
// COLUMN_GAP_MM = 8 never fired -- and a fixed millimetre threshold is the
// wrong kind of rule anyway, because it has to be retuned for every layout.
//
// The reliable signal is in the artwork: if two lines share a baseline band
// but do not overlap horizontally, then a column boundary exists between
// them. Each such pair contributes the gap it proves, the gaps are
// INTERSECTED (the cut has to sit in a gap every coexisting pair agrees on),
// and the surviving interval's midpoint is the cut. Nothing is hardcoded --
// a one-column panel yields no coexisting pairs, so no cuts, so one column.
const MIN_COLUMN_GUTTER_MM = 0.8;
function detectColumnCuts(items) {
  // `across` is the axis columns separate along, `down` the axis lines stack
  // along -- already swapped for rotated text by the caller.
  const gaps = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i],
        b = items[j];
      // Same baseline band? Line boxes of coexisting lines overlap in `down`.
      const overlap = Math.min(a.d1, b.d1) - Math.max(a.d0, b.d0);
      if (overlap <= 0) continue;
      const [l, r] =
        a.a1 <= b.a0 ? [a, b] : b.a1 <= a.a0 ? [b, a] : [null, null];
      if (!l) continue; // horizontally overlapping: same column
      // Two spans of ONE printed line abut with no gap at all ("Alcohol
      // bencilico:" ends at 82.0 mm, " Contiene alcohol " starts at 82.0 mm).
      // That is not a column gutter, and treating it as one cut the benzyl
      // alcohol warning in two (execution #####, 1-24). A real gutter is wider
      // than a word space.
      if (r.a0 - l.a1 < MIN_COLUMN_GUTTER_MM) continue;
      gaps.push([l.a1, r.a0]);
    }
  }
  if (!gaps.length) return [];
  // Intersect the proven gaps into disjoint groups, then cut at each midpoint.
  gaps.sort((x, y) => x[0] - y[0]);
  const cuts = [];
  let lo = gaps[0][0],
    hi = gaps[0][1];
  for (const [g0, g1] of gaps.slice(1)) {
    if (g0 < hi && g1 > lo) {
      lo = Math.max(lo, g0);
      hi = Math.min(hi, g1);
    } // intersect
    else {
      cuts.push((lo + hi) / 2);
      lo = g0;
      hi = g1;
    }
  }
  cuts.push((lo + hi) / 2);
  return cuts.sort((a, b) => a - b);
}

// Within one column, a large vertical gap is a PARAGRAPH break, and the blocks
// either side of it are unrelated pieces of copy.
//
// On the ##### [[PLACEHOLDER: SOP wording]] the registration numbers and the manufacturer
// address share a single column -- both left-aligned at x=150.2 -- so there is
// no column boundary to find and `col 1 of 1` is geometrically correct. What
// separates them is a 20mm gap after "Costa Rica :" against a line pitch of
// 2.4mm. Without paragraph detection the address read back as
//
//   "Codigo : Lote No. : ... [[PLACEHOLDER: SOP wording]] Guatemala: PF-00000 Honduras :
//    ... Costa Rica : Fabricado en la India por: ExamplePharma Ltd.
//    India; Para: ExampleDistributor, India"
//
// -- so query 1-26 PASSED, but only because the required address happened to be
// a substring of that blob. The check was passing for the wrong reason and the
// report showed a garbled value: exactly the "compared against the registered
// country side too" the user spotted.
//
// The threshold is derived from the artwork, not fixed in mm: the median gap
// between consecutive lines IS the line pitch for this block of copy, so any
// gap of more than about 2.2x that is a deliberate separation. A single-
// paragraph column has no such gap and stays one block.
function splitParagraphs(sorted) {
  if (sorted.length < 2) return [sorted];
  const gaps = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1].item,
      cur = sorted[i].item;
    gaps.push(Math.max(0, cur.d0 - prev.d1));
  }
  const positive = gaps.filter((g) => g > 0).sort((a, b) => a - b);
  // No measurable pitch (every line touching) means nothing to split on.
  if (!positive.length) return [sorted];
  const median = positive[Math.floor(positive.length / 2)];
  // A median of ~0 gives no usable scale; fall back to line height.
  const heights = sorted
    .map((p) => Math.abs(p.item.d1 - p.item.d0))
    .filter((h) => h > 0)
    .sort((a, b) => a - b);
  const scale =
    median > 0.05
      ? median
      : heights.length
        ? heights[Math.floor(heights.length / 2)]
        : 0;
  if (!scale) return [sorted];
  const limit = scale * 2.2;
  const out = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    if (gaps[i - 1] > limit) out.push([]);
    out[out.length - 1].push(sorted[i]);
  }
  return out;
}

function textCorpus(blocks, els) {
  const blockTexts = blocks.map((b) => ({
    panel: b.panel,
    text: String(b.text || ""),
  }));
  const elTexts = els.map((e) => ({
    panel: e.panel,
    text: String(e.text || ""),
  }));
  const whole = blockTexts.map((b) => b.text).join("\n");

  // A standard legend is one sentence but often several spans, and those spans
  // can land in DIFFERENT blocks -- "Almacenamiento:" in one, "Conservar en un
  // lugar seco..." in the next. Neither raw surface reassembles it: per-block
  // text splits it, and a naive span concatenation joins in panel-iteration
  // order, which is not reading order.
  //
  // Spans are grouped by panel, ROTATION and COLUMN before sorting.
  //
  // Rotation: a two-track foil prints the same text twice, one track at 0
  // degrees and one at 180, and readingOrder takes its axis from the FIRST
  // argument's rotation -- so comparing a 0 span against a 180 span is
  // inconsistent and Array.sort returns an arbitrary order.
  //
  // Column: an ALST foil repeats the block in four side-by-side tracks all at
  // 0 degrees, and a vial label puts two different tracks side by side. Sorted
  // by reading order alone they interleave, because two spans sharing a line
  // sort left-to-right regardless of which track they belong to.
  const byGroup = new Map();
  for (const e of els) {
    if (!e.bbox_mm) continue;
    const rot = (((e.rotation_deg || 0) % 360) + 360) % 360;
    const [x0, y0, x1, y1] = e.bbox_mm;
    // For rotated text the tracks separate along y and lines stack along x.
    const sideways = rot === 90 || rot === 270;
    const item = {
      e,
      a0: sideways ? y0 : x0,
      a1: sideways ? y1 : x1, // across: column axis
      d0: sideways ? x0 : y0,
      d1: sideways ? x1 : y1, // down: line-stacking axis
    };
    const key = e.panel + "@" + rot;
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(item);
  }

  const readingParts = [];
  const columnBlocks = [];
  for (const [key, group] of byGroup) {
    const [panel, rotStr] = key.split("@");
    const cuts = detectColumnCuts(group);
    // A line is assigned by its midpoint, so a full-width heading that crosses
    // a cut lands in one column rather than being dropped; it is flagged so a
    // rule can treat it as panel-wide instead of column-local.
    const columns = new Map();
    for (const item of group) {
      const mid = (item.a0 + item.a1) / 2;
      let ci = 0;
      while (ci < cuts.length && mid > cuts[ci]) ci++;
      const spansCut = cuts.some((c) => item.a0 < c && item.a1 > c);
      if (!columns.has(ci)) columns.set(ci, []);
      columns.get(ci).push({ item, spansCut });
    }
    for (const ci of [...columns.keys()].sort((a, b) => a - b)) {
      const col = columns.get(ci);
      col.sort((p, q) => readingOrder(p.item.e, q.item.e));
      for (const p of col) readingParts.push(String(p.item.e.text || ""));
      // One entry per PARAGRAPH, so a rule comparing a multi-line literal sees
      // that literal alone and not the neighbouring copy above or below it.
      const paras = splitParagraphs(col);
      paras.forEach((para, pi) => {
        const texts = para.map((p) => String(p.item.e.text || ""));
        columnBlocks.push({
          panel,
          rotation_deg: Number(rotStr),
          column: ci + 1,
          of_columns: cuts.length + 1,
          paragraph: pi + 1,
          of_paragraphs: paras.length,
          text: texts.join(" ").replace(/\s+/g, " ").trim(),
          spans_columns: para.some((p) => p.spansCut),
          line_count: para.length,
        });
      });
    }
  }
  const reading = readingParts.join(" ").replace(/\s+/g, " ").trim();
  // `columnBlocks` is the surface for rules that compare a multi-line literal
  // (an address, a legend, a label sequence) -- one column, in reading order,
  // with no neighbouring track spliced through it.
  return { blockTexts, elTexts, whole, reading, columnBlocks };
}

// Collapse runs of whitespace only. Case and accents are preserved: every one
// of these rules says "case-sensitive" or "including accents", so normalising
// them away would make the check pass on text it should reject.
const squash = (s) =>
  String(s || "")
    .replace(/\s+/g, " ")
    .trim();

// One place that knows how to escape a literal for use inside a RegExp. This
// character class was repeated inline at five call sites and got mangled on
// nearly every edit, silently turning a valid pattern into a syntax error.
function reEscape(s) {
  return String(s == null ? "" : s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findLiteral(corpus, literal) {
  const needle = squash(literal);
  for (const b of corpus.blockTexts)
    if (squash(b.text).includes(needle)) return { found: true, panel: b.panel };
  if (squash(corpus.whole).includes(needle))
    return { found: true, panel: null };
  return { found: false, panel: null };
}

// -- fixed texts that are printed but NOT as live text ------------------------
// Lettering converted to outlines, or a picture of lettering, leaves the text layer empty, so a mandatory legend printed that
// way looks "missing" to every text check (AC0000: "VENTA BAJO PRESCRIPCION MEDICA" in red = two compound filled paths). The
// extractor now reads such regions with OCR (`outlined_text_regions`). Wherever the text is fixed by the SOP (SOP_LEGENDS and the
// other fixed strings below), a legend that is absent as live text but readable in those regions is reported as a failure:
// "printed, but drawn as shapes/a picture, not as text". A legend found nowhere is left to the checks that already report it.
const OUTLINED_FIXED_EXTRA = [
  "Excipientes de declaración obligatoria",
  "Excipients with declaration",
  "[[PLACEHOLDER: SOP wording]]",
];
function lettersKey(t) {
  return deaccent(String(t || "")).toLowerCase().replace(/[^a-z0-9]+/g, "");
}
function trigrams(k) {
  const out = new Set();
  for (let i = 0; i + 3 <= k.length; i++) out.add(k.slice(i, i + 3));
  return out;
}
function checkFixedTextOutlined(corpus) {
  const regions = (CURRENT_PAGE_RAW && Array.isArray(CURRENT_PAGE_RAW.outlined_text_regions)
    ? CURRENT_PAGE_RAW.outlined_text_regions
    : []
  ).filter((r) => r && r.ocr_text && lettersKey(r.ocr_text).length >= 3);
  if (!regions.length) return null;
  const ocrKey = lettersKey(regions.map((r) => r.ocr_text).join(" "));
  const ocrGrams = trigrams(ocrKey);
  const fixed = [];
  for (const [name, v] of Object.entries(SOP_LEGENDS)) {
    if (v.es) fixed.push({ name, text: v.es });
    if (v.en) fixed.push({ name: name + " (English)", text: v.en });
  }
  for (const t of OUTLINED_FIXED_EXTRA) fixed.push({ name: t, text: t });
  const failed = [];
  for (const f of fixed) {
    const key = lettersKey(f.text);
    if (key.length < 12) continue;
    if (findLiteral(corpus, f.text).found) continue; // already live text
    const g = trigrams(key);
    let hit = 0;
    for (const x of g) if (ocrGrams.has(x)) hit++;
    const coverage = g.size ? hit / g.size : 0;
    if (coverage < 0.8) continue;
    const reg = regions.filter((r) => trigrams(lettersKey(r.ocr_text)).size && [...trigrams(key)].some((x) => trigrams(lettersKey(r.ocr_text)).has(x)));
    failed.push({
      constraint: "the fixed text \"" + f.text + "\" must be printed as text, not drawn as shapes or a picture",
      required: f.text,
      found:
        "printed, but not as text: it is drawn as " +
        [...new Set(reg.map((r) => (r.source === "image" ? "a picture" : "shapes (outlined lettering)")))].join(" / ") +
        "; OCR read \"" + reg.map((r) => squash(r.ocr_text)).join(" ").slice(0, 160) + "\" (match " + Math.round(coverage * 100) + " %)",
    });
  }
  if (!failed.length) return null;
  return {
    rule_id: "SOP fixed text drawn as outlines or a picture",
    query_text: null,
    verdict: "fail",
    failed_constraints: failed,
    note: "A fixed text that the SOP prescribes is present on the artwork only as drawn shapes or a picture (no text layer); it was read by OCR.",
  };
}

// -- required-string rules: 5-2, 5-3, 7-3, 8-1, 8-2, 8-3, 8-4 ---------------
function checkRequiredStrings(ruleId, corpus) {
  const lits = quotedLiterals(LIVE_QUERY_TEXT[ruleId]);
  if (!lits.length)
    return skipResult(
      ruleId,
      "No quoted string could be read from the query text.",
    );
  const failed = [];
  const checked = [];
  const deferred = [];
  for (const { literal, scope } of lits) {
    if (scope === "english") {
      deferred.push(literal);
      continue;
    }
    const hit = findLiteral(corpus, literal);
    checked.push({ required: literal, found: hit.found, panel: hit.panel });
    if (!hit.found)
      failed.push({
        constraint: "this exact string must appear on the component",
        required: literal,
        found: null,
      });
  }
  if (!checked.length)
    return {
      rule_id: ruleId,
      query_text: LIVE_QUERY_TEXT[ruleId] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "Every string this rule requires is scoped to the English artwork file, which is no longer used for the review.",
      deferred_to_english_file: deferred,
    };
  return makeResult(
    ruleId,
    { strings_checked: checked },
    failed,
    deferred.length ? { deferred_to_english_file: deferred } : undefined,
  );
}

// -- 6-2 / 7-2: a prohibited phrase and a required one, per file ------------
function checkProhibitedAndRequired(ruleId, corpus) {
  const text = squash(LIVE_QUERY_TEXT[ruleId]);
  if (!text) return skipResult(ruleId, "Query text unavailable.");
  const prohibited = [];
  const required = [];
  for (const clause of text.split(/FAIL if /i).slice(1)) {
    const missing = /\bis missing\b/i.test(clause);
    const re = /[“”«]([^“”«»]{3,})[“”»]|"([^"]{3,})"/g;
    let m;
    while ((m = re.exec(clause))) {
      const lit = (m[1] || m[2] || "").trim();
      if (!lit) continue;
      (missing ? required : prohibited).push({
        literal: lit,
        scope: clauseScope(clause),
      });
    }
  }
  if (!prohibited.length && !required.length)
    return skipResult(
      ruleId,
      "Neither a prohibited nor a required string could be read from the query text.",
    );

  const failed = [];
  const found = { prohibited_checked: [], required_checked: [] };
  const deferred = [];
  // Owner exception 2026-11-27 (7-2, cream / ointment / gel): the excipient line of a cream is printed "En una base de crema ... c.s.p."
  // (the record composition says "In a cream base q.s."). That line takes the place of "Excipientes c.s.p.": it is not a prohibited phrase and
  // it satisfies the c.s.p. requirement. The c.s.p. itself is still required - a "base de crema" line WITHOUT c.s.p. is graded as before.
  const creamBaseCsp = ruleId === "7-2"
    ? (squash(corpus.elTexts.map((b) => b.text).join(" ")).match(/en una base de crema\s*,?\s*c\.?\s*s\.?\s*p\.?/i) || [null])[0]
    : null;
  if (creamBaseCsp) found.cream_base_excipient_line = { present: true, text: creamBaseCsp, note: "accepted in place of \"Excipientes c.s.p.\" (owner 2026-11-27)" };
  for (const { literal } of prohibited) {
    // A prohibited phrase is checked regardless of file scope: finding an
    // English-only phrase in the Spanish file is a finding either way.
    const hit = findLiteral(corpus, literal);
    found.prohibited_checked.push({
      phrase: literal,
      present: hit.found,
      panel: hit.panel,
      ...(creamBaseCsp && /en una base de crema/i.test(literal) ? { accepted_as: "the cream's excipient c.s.p. line (owner exception 2026-11-27)" } : {}),
    });
    if (hit.found && !(creamBaseCsp && /en una base de crema/i.test(literal)))
      failed.push({
        constraint: "this phrase must not appear",
        phrase: literal,
        panel: hit.panel,
      });
  }
  for (const { literal, scope } of required) {
    if (scope === "english") {
      deferred.push(literal);
      continue;
    }
    const hit = findLiteral(corpus, literal);
    const viaCreamBase = !hit.found && creamBaseCsp && /excipientes\s*c\.?\s*s\.?\s*p/i.test(literal);
    found.required_checked.push({
      phrase: literal,
      present: hit.found,
      panel: hit.panel,
      ...(viaCreamBase ? { satisfied_by: creamBaseCsp, note: "the cream's excipient line stands in place of the phrase (owner exception 2026-11-27)" } : {}),
    });
    if (!hit.found && !viaCreamBase)
      failed.push({
        constraint: "this phrase must be present",
        phrase: literal,
        found: null,
      });
  }
  return makeResult(
    ruleId,
    found,
    failed,
    deferred.length ? { deferred_to_english_file: deferred } : undefined,
  );
}

// -- 1-31: "contiene:" colon spacing ----------------------------------------
function check1_31(corpus) {
  const occurrences = [];
  const re = /(\s?)(contiene|contains)(\s*):(\s?)/gi;
  for (const b of corpus.elTexts) {
    let m;
    const t = b.text;
    re.lastIndex = 0;
    while ((m = re.exec(t))) {
      const spaceBefore = m[3].length > 0;
      // m[4] is the character slot after the colon. Empty means the next
      // character is not a space -- unless we ran off the end of the span,
      // where a line break stands in for the space.
      const spaceAfter =
        m[4] === " " || (m[4] === "" && t[m.index + m[0].length] === undefined);
      occurrences.push({
        panel: b.panel,
        word: m[2],
        context: squash(t).slice(0, 60),
        space_before_colon: spaceBefore,
        space_after_colon: spaceAfter,
      });
    }
  }
  if (!occurrences.length)
    return {
      rule_id: "1-31",
      query_text: LIVE_QUERY_TEXT["1-31"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: 'No "contiene:" / "contains:" occurrence on this component.',
    };

  // Two rows per occurrence -- before and after the colon -- so each side is
  // visible whether it passed or failed.
  const r = evidenceRecorder();
  const q = SRC.query("1-31");
  occurrences.forEach((o, i) => {
    const who =
      '"' +
      o.word +
      ':" on panel ' +
      o.panel +
      " (occurrence " +
      (i + 1) +
      " of " +
      occurrences.length +
      ")";
    r.check(
      who + " - space before the colon",
      { value: "no space", ...q },
      {
        value: o.space_before_colon
          ? "a space precedes the colon"
          : "no space before the colon",
        panel: o.panel,
        measured_against:
          'the characters around the colon in "' + o.context + '"',
      },
      !o.space_before_colon,
    );
    r.check(
      who + " - space after the colon",
      { value: "one space", ...q },
      {
        value: o.space_after_colon
          ? "a space (or a line break) follows the colon"
          : "no space after the colon",
        panel: o.panel,
        measured_against:
          'the characters around the colon in "' + o.context + '"',
      },
      o.space_after_colon,
    );
  });

  return evResult("1-31", r, {
    occurrence_count: occurrences.length,
    occurrences,
  });
}

// -- 1-38: every "Equivalent" instance must be exactly "Eq." ----------------
function check1_38(corpus) {
  const hits = [];
  const re = /\b(Equivalent\w*|Eq\.?|Equiv\.?)/g;
  for (const b of corpus.blockTexts) {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(b.text)))
      hits.push({
        panel: b.panel,
        text: m[1],
        context: squash(b.text).slice(Math.max(0, m.index - 12), m.index + 34),
      });
  }
  if (!hits.length)
    return {
      rule_id: "1-38",
      query_text: LIVE_QUERY_TEXT["1-38"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No equivalence wording on this component.",
    };
  const r = evidenceRecorder();
  hits.forEach((h, i) => {
    r.check(
      "equivalence wording, instance " +
        (i + 1) +
        " of " +
        hits.length +
        " (panel " +
        h.panel +
        ")",
      { value: "Eq.", ...SRC.query("1-38") },
      {
        value: h.text,
        panel: h.panel,
        measured_against: 'the text around it: "' + h.context + '"',
      },
      h.text === "Eq.",
    );
  });
  return evResult("1-38", r, { instance_count: hits.length, instances: hits });
}

// -- 1-39: quantity-sufficient abbreviation --------------------------------
function check1_39(corpus) {
  const hits = [];
  const re = /\b(c\s*\.?\s*s\s*\.?\s*p\s*\.?|q\s*\.?\s*s\s*\.?)(?![a-z])/gi;
  for (const b of corpus.blockTexts) {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(b.text))) {
      const raw = m[1];
      hits.push({
        panel: b.panel,
        found: raw,
        form: /^c/i.test(raw) ? "spanish" : "english",
        context: squash(b.text).slice(Math.max(0, m.index - 14), m.index + 24),
      });
    }
  }
  if (!hits.length)
    return {
      rule_id: "1-39",
      query_text: LIVE_QUERY_TEXT["1-39"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No quantity-sufficient abbreviation on this component.",
    };
  const r = evidenceRecorder();
  hits.forEach((h, i) => {
    const want = h.form === "spanish" ? "c.s.p." : "q.s.";
    r.check(
      "quantity-sufficient abbreviation, instance " +
        (i + 1) +
        " of " +
        hits.length +
        " (panel " +
        h.panel +
        ", " +
        h.form +
        " form)",
      { value: want + "  (lowercase, with periods)", ...SRC.query("1-39") },
      {
        value: h.found,
        panel: h.panel,
        measured_against: 'the text around it: "' + h.context + '"',
      },
      h.found === want,
    );
  });
  return evResult("1-39", r, { instance_count: hits.length, instances: hits });
}

// -- 1-40: "Excipiente " with a trailing space is prohibited ----------------
// The trailing space matters, so this works on the RAW span text -- squashing
// whitespace first would erase the very thing being looked for.
function check1_40(els) {
  // Every span carrying the word is examined, and every one is reported --
  // this rule used to show only the offending occurrences, so a clean
  // component produced an empty result indistinguishable from "never ran".
  const examined = [];
  for (const e of els) {
    const t = String(e.text || "");
    for (const word of ["Excipiente", "Excipient"]) {
      const re = new RegExp("\\b" + word + "(\\s?)", "g");
      let m;
      while ((m = re.exec(t))) {
        examined.push({
          panel: e.panel,
          word,
          trailing_space: m[1] === " ",
          context: squash(
            t.slice(Math.max(0, m.index - 6), m.index + word.length + 14),
          ),
        });
      }
    }
  }
  if (!examined.length)
    return {
      rule_id: "1-40",
      query_text: LIVE_QUERY_TEXT["1-40"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: 'The word "Excipiente" / "Excipient" does not appear on this component.',
    };
  const r = evidenceRecorder();
  examined.forEach((x, i) => {
    r.check(
      '"' +
        x.word +
        '", instance ' +
        (i + 1) +
        " of " +
        examined.length +
        " (panel " +
        x.panel +
        ")",
      { value: "no trailing space after the word", ...SRC.query("1-40") },
      {
        value: x.trailing_space
          ? "a trailing space follows the word"
          : "no trailing space",
        panel: x.panel,
        measured_against: 'the text around it: "' + x.context + '"',
      },
      !x.trailing_space,
    );
  });
  return evResult("1-40", r, {
    occurrence_count: examined.length,
    occurrences: examined,
  });
}

// -- 1-41: colour declaration must read exactly "Color: Name" ---------------
// Title Case exactly as 1-32 words it: "first letter uppercase, rest lowercase
// per word". No exemption for Spanish connectives -- the query does not offer
// one, and inventing it here would quietly pass artwork the rule fails.
//
// Returns the offending words too, so a failure can say WHICH word is wrong and
// whether it is a connective, rather than only that the name is not Title Case.
const SPANISH_CONNECTIVES = new Set([
  "de", "del", "la", "las", "el", "los", "y", "e", "en", "con", "para", "por",
]);

function titleCaseReport(name) {
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  const bad = [];
  const exempt = [];
  words.forEach((w, i) => {
    // A token with no letters (E 171, USP, a number) cannot be miscapitalised.
    if (!/[A-Za-z\u00c0-\u024f]/.test(w)) return;
    if (/^[A-Z\u00c0-\u00dd][^A-Z\u00c0-\u00dd]*$/.test(w)) return;
    // A colour code that opens with a digit and has no lowercase letter (4R, 2G,
    // 5RS) is a code, not a word: "Ponceau 4R" is Title Case. AC0000 failed
    // 1-32 on it because "4" is not an uppercase first letter.
    if (/^[0-9]/.test(w) && !/[a-zß-ÿ]/.test(w)) return;
    const connective = i > 0 && SPANISH_CONNECTIVES.has(w.toLowerCase());
    // A Spanish connective inside the name is NOT graded: the SOP states a
    // capitalisation rule for SALT names (1.3.1) and none for colour names, and
    // 1.3.2 gives colours only a format. Listed anyway so the exemption is
    // visible on the row rather than buried here.
    if (connective) exempt.push(w);
    else bad.push({ word: w, connective: false });
  });
  const exemptNote = exempt.length
    ? " Not counted: " + exempt.map((w) => JSON.stringify(w)).join(", ")
      + " -- Spanish connective(s), which the SOP does not require to be capitalised "
      + "(1.3.1 states that rule for SALT names; 1.3.2 gives colours only a format)."
    : "";
  return {
    ok: bad.length === 0,
    bad,
    exempt,
    note: bad.length
      ? "Lowercase: " + bad.map((b) => JSON.stringify(b.word)).join(", ") + "." + exemptNote
      : exemptNote.trim() || null,
  };
}

// "Color:", "Colour:" and the Spanish "Colorante:". The last was missing, so a
// component whose declaration reads "Colorante: Dioxido de titanio" was treated
// as having no colour declaration and neither 1-32 nor 1-41 ran on it.
// NONINSERT-QA-V1.0-20261005: keep insert behaviour unchanged.
let NONINSERT_QA_SCOPE = false;
const COLOUR_DECL_WORD = "(Colou?r|Colorante)";
function qaColourWord() {
  return NONINSERT_QA_SCOPE ? "(Colou?r(?:es|s|antes?)?)" : COLOUR_DECL_WORD;
}

// SOP 1.3.2: "Capsule Exception: For hard gelatin capsules, do not list colors
// after the excipients line." So on a capsule product a colour declaration is
// wrong however well it is formatted, and its ABSENCE is correct.
const HARD_CAPSULE_RE = /capsule|c[a\u00e1]psula/i;

function check1_41(corpus, webhook) {
  const decls = [];
  const failed = [];
  // SOP 1.3.2: "If multiple colors are used, separate them with the word
  // 'and'". Nothing tested this, so a declaration listing colours with commas
  // passed as long as the first name was capitalised.
  const JOINER = /\s+(?:and|y)\s+/i;
  // Span text: the declaration sits on one line. Reading joined block text ran
  // the colour name on into the next line -- "Color: Dioxido de Titanio"
  // became "... Fabricado en la India" and failed Title Case for no reason.
  const re = new RegExp(
    "(" + qaColourWord() + ")(\\s*):(\\s*)([^\\n,.;]{1,40})",
    "gi",
  );
  for (const b of corpus.elTexts) {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(b.text))) {
      // The extra capture group from COLOUR_DECL_WORD shifts the indices.
      const word = m[1];
      const beforeColon = m[3];
      const afterColon = m[4];
      const name = m[5];
      const nameTrim = name.trim();
      // The query text also asks for a Title Case name, but 1-32 already
      // grades every colour name's capitalisation on this component (2026-09-
      // 11, per the artwork owner: checking it twice here as well duplicated
      // 1-32's finding). This rule now grades format only: the "Color" word,
      // and the colon spacing.
      const ok =
        (NONINSERT_QA_SCOPE ? /^(?:Colou?r(?:es|s)?|Colorantes?)$/ : /^Colou?r$|^Colorante$/).test(word) &&
        word[0] === word[0].toUpperCase() &&
        beforeColon === "" &&
        afterColon === " ";
      // How many colours this declaration lists, and how they are joined.
      const byJoiner = nameTrim.split(JOINER).map((x) => x.trim()).filter(Boolean);
      const byComma = nameTrim.split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean);
      const multiple = byJoiner.length > 1 || byComma.length > 1;
      const joinedCorrectly = byComma.length === 1;
      if (multiple && !joinedCorrectly)
        failed.push({
          constraint: 'multiple colours must be separated with the word "and", not a comma',
          panel: b.panel,
          required: 'e.g. "Color: Erythrosine and Titanium Dioxide"',
          reference_source: "SOP 1.3.2",
          found: nameTrim,
        });
      decls.push({
        panel: b.panel,
        colours_listed: byJoiner.length,
        joined_with_and: multiple ? joinedCorrectly : null,
        text: word + beforeColon + ":" + afterColon + nameTrim,
        word,
        before_colon: beforeColon,
        after_colon: afterColon,
        name: nameTrim,
        format_valid: ok,
      });
      if (!((NONINSERT_QA_SCOPE ? /^(?:Colou?r(?:es|s)?|Colorantes?)$/ : /^Colou?r$|^Colorante$/).test(word) && word[0] === word[0].toUpperCase()))
        failed.push({
          constraint: 'must start with a capitalised "Color" (or "Colorante")',
          panel: b.panel,
          found: word,
        });
      if (beforeColon !== "")
        failed.push({
          constraint: "no space is allowed before the colon",
          panel: b.panel,
          found: word + beforeColon + ":",
        });
      if (afterColon !== " ")
        failed.push({
          constraint: "exactly one space is required after the colon",
          panel: b.panel,
          found: JSON.stringify(afterColon),
        });
    }
  }
  // SOP 1.3.2 capsule exception, decided before anything else: on a hard
  // gelatin capsule NO colour may be listed, so a perfectly formatted
  // declaration is still wrong for being there -- and its absence is right,
  // rather than "not applicable".
  const isCapsule = HARD_CAPSULE_RE.test(
    String((webhook && (webhook.dosage_form || webhook.pack_type)) || ""),
  );
  if (isCapsule) {
    const rc = evidenceRecorder();
    rc.check(
      "no colour is listed after the excipients line",
      {
        value: "no colour declaration at all",
        ...SRC.sop("1.3.2", 'the Capsule Exception: "For hard gelatin capsules, do not list '
                          + 'colors after the excipients line"'),
      },
      {
        value: decls.length
          ? decls.length + " colour declaration(s) found: "
            + decls.map((d) => d.text).join("; ").slice(0, 120)
          : "none listed",
        measured_against:
          'the dosage form on the Art Creation record, '
          + JSON.stringify(String((webhook && webhook.dosage_form) || "")) 
          + ", which is a hard gelatin capsule",
        ...(decls.length ? { panel: decls[0].panel } : {}),
      },
      decls.length === 0,
    );
    return evResult("1-41", rc, { capsule_exception: true, declaration_count: decls.length }, {
      reference: "SOP 1.3.2 Capsule Exception. The format rules below do not apply, because "
               + "on a capsule the correct artwork carries no colour declaration to format.",
    });
  }

  if (!decls.length)
    return {
      rule_id: "1-41",
      query_text: LIVE_QUERY_TEXT["1-41"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No colour declaration on this component, and this product is not a hard "
          + "gelatin capsule, so the query returns N/A as it specifies.",
    };

  // Four rows per declaration -- one for each thing the rule asks about -- so
  // the three that are correct are visible alongside the one that is not.
  const r = evidenceRecorder();
  const src = SRC.query("1-41");
  decls.forEach((d, i) => {
    const who =
      "colour declaration " +
      (i + 1) +
      " of " +
      decls.length +
      " (panel " +
      d.panel +
      ")";
    r.check(
      who + ' - the word "Color"',
      { value: "Color, with a capital C", ...src },
      {
        value: d.word,
        panel: d.panel,
        measured_against: 'as printed: "' + d.text + '"',
      },
      d.word === "Color",
    );
    r.check(
      who + " - space before the colon",
      { value: "no space", ...src },
      {
        value:
          d.before_colon === ""
            ? "no space"
            : JSON.stringify(d.before_colon) + " before the colon",
        panel: d.panel,
        measured_against: 'as printed: "' + d.text + '"',
      },
      d.before_colon === "",
    );
    r.check(
      who + " - space after the colon",
      { value: "exactly one space", ...src },
      {
        value:
          d.after_colon === " "
            ? "one space"
            : JSON.stringify(d.after_colon) + " after the colon",
        panel: d.panel,
        measured_against: 'as printed: "' + d.text + '"',
      },
      d.after_colon === " ",
    );
  });
  return evResult(
    "1-41",
    r,
    { declaration_count: decls.length, declarations: decls },
    {
      note: "Colour-name capitalisation is graded by 1-32, not here, so as not to report the "
          + "same finding twice.",
    },
  );
}

// -- 6-3: no space either side of the slash in a concentration --------------
function check6_3(corpus) {
  const hits = [];
  const failed = [];
  const re =
    /(\d[\d.,]*)\s*(mg|g|mcg|µg|ml|l|iu|%)(\s*)\/(\s*)(\d[\d.,]*)\s*(mg|g|mcg|µg|ml|l|iu|%)/gi;
  for (const b of corpus.elTexts) {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(b.text))) {
      const spaceBefore = m[3].length > 0,
        spaceAfter = m[4].length > 0;
      hits.push({
        panel: b.panel,
        expression: squash(m[0]),
        space_before_slash: spaceBefore,
        space_after_slash: spaceAfter,
      });
      if (spaceBefore)
        failed.push({
          constraint: "no space before the slash",
          panel: b.panel,
          found: squash(m[0]),
        });
      if (spaceAfter)
        failed.push({
          constraint: "no space after the slash",
          panel: b.panel,
          found: squash(m[0]),
        });
    }
  }
  if (!hits.length)
    return {
      rule_id: "6-3",
      query_text: LIVE_QUERY_TEXT["6-3"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No volume-based concentration expression on this component.",
    };
  return makeResult("6-3", { expressions: hits }, failed);
}

// -- 2-1 / 3-1: intro composition sentence, casing and colon spacing --------
function checkIntroSentence(ruleId, corpus) {
  // Case-INSENSITIVE on purpose. Constraint (a) is 'the first word starts with
  // uppercase', which can only be graded if a lowercase first word still
  // matches. The sentence is then identified by its VERB (below), so that
  // capitalisation is graded rather than assumed.
  const re = /\b(Cada|Each)\b([^:]{0,60}?)(\s*):(\s?)/gi;
  const found = [];
  const failed = [];
  for (const b of corpus.elTexts) {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(b.text))) {
      const [, first, middle, beforeColon, afterColon] = m;
      // An insert's adverse-reaction bands end in a colon too -- '...pueden
      // afectar hasta 1 de cada 100 personas):' -- and the old anchored
      // /Cada|Each/ excluded them only by accident. Require the verb.
      if (!/\b(contiene|contienen|contains|contain)\b/i.test(middle)) continue;
      const words = middle.trim().split(/\s+/).filter(Boolean);
      const badCase = words.filter(
        (w) => /^[A-ZÀ-Ý]/.test(w) && !/^\d/.test(w),
      );
      const firstOk = /^[A-ZÀ-Ý]/.test(first);
      const endsSpan = m.index + m[0].length >= b.text.length;
      const sentence = squash(first + middle + beforeColon + ":" + afterColon);
      found.push({
        panel: b.panel,
        sentence,
        first_word: first,
        first_word_capitalised: firstOk,
        casing_correct: badCase.length === 0,
        space_before_colon: beforeColon.length > 0,
        // A colon that ends the span is followed by a line break, not a missing
        // space. Requiring a literal space there failed every correctly-set
        // "Cada ... contiene:" in the corpus.
        space_after_colon: afterColon === " " || endsSpan,
      });
      if (!firstOk)
        failed.push({
          constraint: "the first word must start with an uppercase letter",
          panel: b.panel,
          sentence,
          required: "Cada / Each",
          found: first,
        });
      if (badCase.length)
        failed.push({
          constraint: "every word after the first must be lowercase",
          panel: b.panel,
          sentence,
          found: badCase,
        });
      if (beforeColon.length)
        failed.push({
          constraint: "no space is allowed before the colon",
          panel: b.panel,
          sentence,
        });
      if (afterColon !== " " && !endsSpan)
        failed.push({
          constraint: "a space is required after the colon",
          panel: b.panel,
          sentence,
        });
    }
  }
  if (!found.length)
    return {
      rule_id: ruleId,
      query_text: LIVE_QUERY_TEXT[ruleId] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: 'No "Cada ... contiene:" / "Each ... contains:" sentence on this component.',
    };
  return makeResult(ruleId, { sentences: found }, failed);
}

// -- 1-9: body text colour must sit in the approved black range -------------
function check1_9(els) {
  const spec = String(LIVE_QUERY_TEXT["1-9"] || "");
  const m = spec.match(
    /#([0-9A-Fa-f]{6})\s*[-\u2013\u2014]\s*#?([0-9A-Fa-f]{6})/,
  );
  if (!m)
    return skipResult(
      "1-9",
      "No approved colour range readable in the query text.",
    );
  // Compare PER CHANNEL. Treating the hex as one integer is wrong: #001AFF
  // compares below #1A1A1A as a number and would pass, despite a fully
  // saturated blue channel. A colour range is a box in RGB, not an interval.
  const chan = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const loC = chan(m[1]),
    hiC = chan(m[2]);
  const range = "#" + m[1] + " - #" + m[2];

  const r = evidenceRecorder();
  const src = SRC.query("1-9");
  const used = new Map();
  let examined = 0;
  for (const e of els) {
    const hex = String(e.color_hex || "").trim();
    if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) continue;
    examined++;
    used.set(hex, (used.get(hex) || 0) + 1);
    const c = chan(hex.slice(1));
    const outside = c.map((v, i) => v < loC[i] || v > hiC[i]);
    const names = ["red", "green", "blue"];
    r.check(
      '"' + squash(e.text).slice(0, 36) + '" (panel ' + e.panel + ") - colour",
      { value: "within " + range, ...src },
      {
        value: hex,
        panel: e.panel,
        face: e.sop_face || null,
        measured_against: outside.some(Boolean)
          ? "channel(s) outside the range: " +
            outside
              .map((o, i) => (o ? names[i] + " " + c[i] : null))
              .filter(Boolean)
              .join(", ") +
            " (allowed " +
            names.map((n, i) => n + " " + loC[i] + "-" + hiC[i]).join(", ") +
            ")"
          : "all three channels inside " +
            names.map((n, i) => n + " " + loC[i] + "-" + hiC[i]).join(", "),
      },
      !outside.some(Boolean),
    );
  }
  if (!examined)
    return skipResult(
      "1-9",
      "No element on this component carries a readable colour value.",
    );

  return evResult(
    "1-9",
    r,
    {
      approved_range: range,
      elements_examined: examined,
      colours_used: [...used.entries()].map(([hex, n]) => ({
        hex,
        elements: n,
      })),
    },
    { spec_used: { range } },
  );
}

// -- 1-10: artboard width ---------------------------------------------------
//
// Measured from primary_component_bbox_mm, NOT artboard_bounds_mm. The latter
// is derived from every dieline path on the page and includes trim and
// registration marks -- it reads 165.5mm on every insert, which is neither of
// the two lines the SOP defines. SOP 2.6.2 gives the insert an OUTER line (the
// physical cut, 148 x 210mm) and an INNER safety line (138 x 200mm), and the
// component bbox lands on exactly 148.00mm across all 14 insert pages in the
// corpus. That is the cut line this rule means.
//
// Height is deliberately not checked: 2.6.2's exception clause fixes the width
// at 148mm and explicitly allows the length to grow to fit the content, which
// is why the corpus shows 210 / 250 / 280 / 300mm.
function check1_10(artwork) {
  const spec = String(LIVE_QUERY_TEXT["1-10"] || "");
  const m = spec.match(/exactly\s+([\d.]+)\s*mm/i);
  if (!m)
    return skipResult(
      "1-10",
      "No required artboard width readable in the query text.",
    );
  const want = parseFloat(m[1]);
  const box = artwork.primary_component_bbox_mm;
  if (!box)
    return {
      rule_id: "1-10",
      query_text: LIVE_QUERY_TEXT["1-10"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "The component boundary was not resolved for this page, so its width cannot be measured.",
    };
  const width = +(box[2] - box[0]).toFixed(2);
  const height = +(box[3] - box[1]).toFixed(2);

  const r = evidenceRecorder();
  r.check(
    "the artboard width is exactly " + want + " mm",
    { value: want + " mm", ...SRC.query("1-10") },
    {
      value: width + " mm",
      measured_against:
        "the cut line (primary_component_bbox_mm), spanning " +
        box[0].toFixed(2) +
        ".." +
        box[2].toFixed(2) +
        " mm across the page",
    },
    Math.abs(width - want) <= 0.5,
  );
  // Height is measured and shown but not graded: SOP 2.6.2 fixes the width and
  // lets the length vary, so there is no number to grade it against.
  // Informational, NOT a downgrade: SOP 2.6.2 fixes the width and expressly
  // allows the length to vary, so there is no requirement here to review
  // against. Marked not_checked so it is shown without dragging a correct
  // artboard into needs_review.
  r.add(
    "the artboard height",
    {
      value: null,
      ...SRC.none(
        "SOP 2.6.2 fixes the width and expressly allows the length to vary, so no height is specified. Reported for information.",
      ),
    },
    {
      value: height + " mm",
      measured_against:
        "the cut line, spanning " +
        box[1].toFixed(2) +
        ".." +
        box[3].toFixed(2) +
        " mm down the page",
    },
    "not_checked",
  );

  return evResult(
    "1-10",
    r,
    {
      width_mm: width,
      height_mm: height,
      required_width_mm: want,
      component_bbox_mm: box,
      measured_from: "primary_component_bbox_mm (cut line)",
    },
    {
      spec_used: { width_mm: want },
      note:
        "The rule allows a documented approved exception; none is available to this node, so a " +
        "mismatch is reported rather than excused.",
    },
  );
}

// -- 1-12: artwork vs artboard horizontal centring --------------------------
function check1_12(artwork) {
  const spec = String(LIVE_QUERY_TEXT["1-12"] || "");
  const m = spec.match(/exceeds\s*±?\s*([\d.]+)\s*mm/i);
  if (!m)
    return skipResult(
      "1-12",
      "No centring tolerance readable in the query text.",
    );
  const tol = parseFloat(m[1]);
  const art = artwork.primary_component_bbox_mm,
    board = artwork.artboard_bounds_mm;
  if (!art || !board)
    return {
      rule_id: "1-12",
      query_text: LIVE_QUERY_TEXT["1-12"] || null,
      verdict: NONINSERT_QA_SCOPE ? "needs_review" : "not_applicable",
      failed_constraints: [],
      note: "Artwork or artboard bounds were not resolved for this page.",
      evidence: NONINSERT_QA_SCOPE ? [{ constraint: "horizontal centring against verified artboard bounds",
        verdict: "needs_review", expected: { value: "verified artwork and artboard bounds", ...SRC.query("1-12") },
        found: { value: "required bounds unavailable" } }] : undefined,
    };
  // Owner ruling (2026-11-16, from the query): the PASTING SIDE (glue tab) is NOT part of the artwork
  // when centring. On a side-pasting carton it is a narrow dieline zone at one end of the layout,
  // set apart from the main panels by a gap (AC0000: tab 16.2-27.2 mm, panels from 32.1 mm; AC0000:
  // tab 8.5-19.1 mm, panels from 24.0 mm; both gaps 4.9 mm). The component box also takes in the
  // sliver between tab and panels, so with a tab found the extent is the main panels only.
  // Zones that touch their neighbour (AC0000's 7.8 mm end strips) are not tabs.
  let artX0 = art[0], artX1 = art[2], tabNote = null;
  const zs = ((CURRENT_PAGE_RAW && Array.isArray(CURRENT_PAGE_RAW.zones)) ? CURRENT_PAGE_RAW.zones : [])
    .map((z) => z && z.bbox_mm)
    .filter((zb) => Array.isArray(zb) && zb.length >= 4 && zb[3] > art[1] && zb[1] < art[3])
    .sort((p, q) => p[0] - q[0]);
  if (zs.length >= 2) {
    const TAB_MAX_W = 15, TAB_MIN_GAP = 2;
    const first = zs[0], second = zs[1], last = zs[zs.length - 1], prev = zs[zs.length - 2];
    // The pasting side is the 10-11 mm zone at one end. On AC0000 a narrow (8 mm) glue sliver touches it, so there is no gap
    // between them: the sliver is left out with it (a lone 8 mm end strip next to a wide panel, AC0000, is not a tab).
    const TAB_MIN_W = 9.5, SLIVER_MAX_W = 9;
    const lead = first[2] - first[0] >= TAB_MIN_W && first[2] - first[0] <= TAB_MAX_W && zs.length >= 3 && second[2] - second[0] <= SLIVER_MAX_W && second[0] - first[2] < TAB_MIN_GAP;
    const trail = last[2] - last[0] >= TAB_MIN_W && last[2] - last[0] <= TAB_MAX_W && zs.length >= 3 && prev[2] - prev[0] <= SLIVER_MAX_W && last[0] - prev[2] < TAB_MIN_GAP;
    if (lead) {
      artX0 = Math.min(...zs.slice(2).map((z) => z[0]));
      artX1 = Math.max(...zs.slice(2).map((z) => z[2]));
      tabNote = "pasting side " + first[0].toFixed(1) + "-" + second[2].toFixed(1) + " mm left out (tab and glue sliver)";
    } else if (trail) {
      artX0 = Math.min(...zs.slice(0, -2).map((z) => z[0]));
      artX1 = Math.max(...zs.slice(0, -2).map((z) => z[2]));
      tabNote = "pasting side " + prev[0].toFixed(1) + "-" + last[2].toFixed(1) + " mm left out (glue sliver and tab)";
    } else if (first[2] - first[0] <= TAB_MAX_W && second[0] - first[2] >= TAB_MIN_GAP) {
      artX0 = Math.min(...zs.slice(1).map((z) => z[0]));
      artX1 = Math.max(...zs.slice(1).map((z) => z[2]));
      tabNote = "pasting side " + first[0].toFixed(1) + "-" + first[2].toFixed(1) + " mm left out";
    } else if (last[2] - last[0] <= TAB_MAX_W && last[0] - prev[2] >= TAB_MIN_GAP) {
      artX0 = Math.min(...zs.slice(0, -1).map((z) => z[0]));
      artX1 = Math.max(...zs.slice(0, -1).map((z) => z[2]));
      tabNote = "pasting side " + last[0].toFixed(1) + "-" + last[2].toFixed(1) + " mm left out";
    }
  }
  const artCx = (artX0 + artX1) / 2;
  const boardCx = (board[0] + board[2]) / 2;
  const offset = +(artCx - boardCx).toFixed(3);
  // The dieline-derived box is NOT the artboard: across 40 stored pages its
  // centre sat 4-28 mm from the page centre, while the page centre agreed with
  // the header's own centre (SOP 2.1: header in the upper centre of the
  // artboard) to within 0.1-0.3 mm on almost every artwork. So the artboard is
  // the PDF page, and the page centre is the reference whenever it is known.
  // The dieline-derived figure is kept in the output for comparison.
  const pageW = artwork.page_width_mm;
  if (typeof pageW === "number" && pageW > 0 && NONINSERT_QA_SCOPE) {
    const pageCx = pageW / 2;
    const pageOffset = +(artCx - pageCx).toFixed(3);
    // A foil's component box read +3.5..+6 mm right of the page centre on every
    // stored artwork, which looks like the box including something that is not
    // artwork, so a foil is reported but not judged until that is explained.
    const judged = !/foil/i.test(String(artwork.page_name || ""));
    const ok = Math.abs(pageOffset) <= tol;
    const r = evidenceRecorder();
    r.add(
      "artwork horizontal centre against the artboard (PDF page) centre",
      { value: "offset within ±" + tol + " mm", ...SRC.query("1-12") },
      {
        value: pageOffset + " mm",
        measured_against: "centre of the PDF page (" + pageW + " mm wide)",
        ...(tabNote ? { note: "measured on the main panels, " + artX0.toFixed(2) + " to " + artX1.toFixed(2) + " mm (" + tabNote + ", per the query)" } : {}),
      },
      judged ? (ok ? "pass" : "fail") : "needs_review",
    );
    return evResult(
      "1-12",
      r,
      {
        artwork_centre_x_mm: +artCx.toFixed(3),
        artboard_centre_x_mm: +pageCx.toFixed(3),
        horizontal_offset_mm: pageOffset,
        tolerance_mm: tol,
        boundary_source: "pdf_page",
        exceeds_tolerance: !ok,
        dieline_centre_x_mm: +boardCx.toFixed(3),
        dieline_offset_mm: offset,
      },
      judged ? {} : { note: "Foil component box sits right of centre on every stored artwork; reported, not judged." },
    );
  }
  return {
    rule_id: "1-12",
    query_text: LIVE_QUERY_TEXT["1-12"] || null,
    verdict: NONINSERT_QA_SCOPE ? "needs_review" : "not_applicable",
    failed_constraints: [],
    found: {
      artwork_centre_x_mm: +artCx.toFixed(3),
      artboard_centre_x_mm: +boardCx.toFixed(3),
      horizontal_offset_mm: offset,
      tolerance_mm: tol,
      boundary_source: artwork.boundary_source,
      exceeds_tolerance: Math.abs(offset) > tol,
    },
    note: "Page width unknown; artboard reference derived from dieline paths and not confirmed. See 1-10.",
  };
}

// -- 1-36: the prescription statement must be centred -----------------------
function check1_36(artwork) {
  // Built from the SOP legend table rather than a second copy of the wording,
  // so correcting SOP_LEGENDS corrects this too. Both the prescription and the
  // OTC form are accepted -- SOP 3.1.1 lists them as alternatives and both are
  // centre-aligned.
  const PRESCRIPTION = new RegExp(
    [SOP_LEGENDS.prescription.es, SOP_LEGENDS.otc.es]
      .map((x) => reEscape(x))
      .join("|"),
    "i",
  );
  const CENTRE_TOL_MM = 1.0;
  const found = [];
  const failed = [];
  for (const c of artwork.components || []) {
    for (const p of c.panels || []) {
      for (const e of p.text_elements || []) {
        if (!PRESCRIPTION.test(String(e.text || "")) || !e.bbox_mm) continue;
        const rot = (((e.rotation_deg || 0) % 360) + 360) % 360;
        // Across-axis: horizontal text centres on x; text rotated 90/270 runs
        // vertically and centres on y.
        const axis = rot === 90 || rot === 270 ? "y" : "x";
        const i = axis === "x" ? 0 : 1;
        // Centre against the drawn box the statement sits in, falling back to
        // the panel. On a carton the prescription line sits in the last row of
        // the composition table, nowhere near the middle of the face:
        // measuring against the whole panel reported it 16.7mm off centre when
        // it is centred exactly where it belongs.
        const host = (p.blocks || [])
          .filter(
            (bl) =>
              bl.boxed &&
              bl.box_mm &&
              e.bbox_mm[0] >= bl.box_mm[0] - 0.5 &&
              e.bbox_mm[2] <= bl.box_mm[2] + 0.5 &&
              e.bbox_mm[1] >= bl.box_mm[1] - 0.5 &&
              e.bbox_mm[3] <= bl.box_mm[3] + 0.5,
          )
          .sort(
            (x, y) => x.box_mm[2] - x.box_mm[0] - (y.box_mm[2] - y.box_mm[0]),
          )[0];
        const ref = host ? host.box_mm : p.bbox_mm;
        // Centre of the PRINTED glyphs, not the span box: a trailing or leading
        // space widens the box and reads as an off-centre statement (the same
        // artefact that put the flap text 0.7 mm off on AC0000). Falls back to
        // the span box when the extractor did not supply ink_bbox_mm.
        const inkBox = inkOf(e);
        const elCentre = (inkBox[i] + inkBox[i + 2]) / 2;
        const refCentre = (ref[i] + ref[i + 2]) / 2;
        const offset = +(elCentre - refCentre).toFixed(3);
        const centred = Math.abs(offset) <= CENTRE_TOL_MM;
        found.push({
          panel: `${p.grid_row}.${p.grid_col}`,
          rotation_deg: rot,
          centred_along: axis,
          centred_within: host ? "enclosing box" : "panel",
          text: String(e.text || "").slice(0, 40),
          offset_from_centre_mm: offset,
          centred,
        });
        if (!centred)
          failed.push({
            constraint: "the prescription statement must be centre-aligned",
            panel: `${p.grid_row}.${p.grid_col}`,
            centred_along: axis,
            centred_within: host ? "enclosing box" : "panel",
            offset_mm: offset,
            tolerance_mm: CENTRE_TOL_MM,
          });
      }
    }
  }
  if (!found.length)
    return {
      rule_id: "1-36",
      query_text: LIVE_QUERY_TEXT["1-36"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No prescription statement on this component.",
    };

  // One row per statement instance, each naming the box it was centred within
  // and the axis it was measured along -- both of which change the number.
  const r = evidenceRecorder();
  found.forEach((f, i) => {
    r.check(
      "prescription statement, instance " +
        (i + 1) +
        " of " +
        found.length +
        " (panel " +
        f.panel +
        ") - centre alignment",
      {
        value: "centred, within " + CENTRE_TOL_MM + " mm",
        ...SRC.query("1-36"),
      },
      {
        value: f.offset_from_centre_mm + " mm from centre",
        panel: f.panel,
        measured_against:
          "the centre of the " +
          f.centred_within +
          " it sits in, along the " +
          f.centred_along +
          " axis (text rotated " +
          f.rotation_deg +
          " degrees)",
      },
      f.centred,
    );
  });

  return evResult(
    "1-36",
    r,
    { statement_count: found.length, statements: found },
    {
      tolerance_note:
        'The query gives no numeric tolerance for "center-aligned"; ' +
        CENTRE_TOL_MM +
        "mm is a measurement allowance and every offset is reported above.",
    },
  );
}

// -- 1-55 / 1-56 / 1-57: brand name (trade name) centering -------------------
// All three ask the same underlying question -- is the trade name centred,
// BOTH axes, within its own intended design area, ignoring named technical
// zones (barcode, batch-coding, stereo print, seal, tear notch, margins) --
// just for a different component and a different exclusion list in the
// query's own wording (1-55: Outer/Mono/Inner Carton + Foil; 1-56: Foil
// only, explicitly excludes stereo printing; 1-57: Sachet only, excludes
// seal/tear notch/barcode). Which component(s) each one actually runs on is
// left entirely to has()/specs, same as every other rule here -- nothing
// below hardcodes a component name.
//
// None of the three states a numeric tolerance for "centered", the same gap
// 1-36 already has for "center-aligned" -- reusing that function's own
// precedent (a measurement allowance, not a spec value, with every offset
// reported regardless of verdict) rather than inventing a different number
// for a structurally identical situation.
//
// "Intended brand-name area" is measured the same way 1-36 measures the
// prescription statement's own area: the smallest drawn box that fully
// encloses this OCCURRENCE's own trade-name span (one box per occurrence, so
// a Foil's repeated design gets its own reference per repeat, not one shared
// panel-wide box), falling back to the whole panel if no such box exists.
// This keeps barcode/batch-coding/stereo-print/seal areas out of the
// reference as long as the artwork draws the brand name in its own box
// separate from those -- the same limitation 1-36 already accepts for the
// prescription statement, not a new one introduced here.
//
// Scope: centring only. "Tilted"/"cropped" are not measured -- rotation and
// clipping are separate signals this function does not attempt to derive
// from a bounding box alone, and reporting them as PASS without measuring
// them would be worse than not claiming them. "Inconsistent across repeated
// appearances" is not computed as its own separate verdict either: each
// occurrence is reported on its own row, the same way 1-36 reports every
// instance, so a reviewer sees directly whether some occurrences pass and
// others fail -- which IS the inconsistency the query asks about.
const BRAND_NAME_CENTRE_TOL_MM = 1.0;

function checkBrandNameCentering(ruleId, artwork, els, bodySize) {
  const panelInfo = new Map();
  for (const c of artwork.components || [])
    for (const p of c.panels || [])
      panelInfo.set(`${p.grid_row}.${p.grid_col}`, {
        blocks: p.blocks || [],
        bbox_mm: p.bbox_mm,
      });
  // A Foil's own repeats all share ONE panel key (every instance reads
  // "panel 1.1" -- see checkFoilStereoPrintSequence's own header comment on
  // this), so falling back to the WHOLE panel's bbox for a repeating design
  // would centre one repeat against a box spanning all of them, many times
  // too large to mean anything. cluster2D (already used for exactly this
  // "which physical repeat does this element belong to" question) gives each
  // occurrence its own local neighbourhood instead -- a real fallback for a
  // repeating layout, not just the least-wrong option available.
  const panelEls = new Map();
  for (const e of els) {
    if (!e.bbox_mm) continue;
    if (!panelEls.has(e.panel)) panelEls.set(e.panel, []);
    panelEls.get(e.panel).push(e);
  }
  const panelClusters = new Map();
  for (const [panelKey, list] of panelEls.entries())
    panelClusters.set(panelKey, cluster2D(list));

  const { saltHolderGroups, anchors, reason } = tradeNameParts(els, bodySize);
  if (!saltHolderGroups.length)
    return {
      rule_id: ruleId,
      query_text: LIVE_QUERY_TEXT[ruleId] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note:
        reason === "no_display_instance"
          ? "A trade-name-shaped span exists on this component but none of it is set larger than body copy, so there is no brand-name instance to centre."
          : "No brand name (trade name) found on this component.",
    };

  const r = evidenceRecorder();
  const q = SRC.query(ruleId);
  if (NONINSERT_QA_SCOPE && ["1-55", "1-56"].includes(ruleId)) {
    return {
      rule_id: ruleId, query_text: LIVE_QUERY_TEXT[ruleId] || null,
      verdict: "needs_review", failed_constraints: [],
      found: { instance_count: saltHolderGroups.length, reference_area_verified: false },
      evidence: [{ constraint: "brand alignment within its intended design area",
        verdict: "needs_review", expected: { value: "verified design boundaries excluding technical areas", ...q },
        found: { value: "intended design boundaries are not established",
          measured_against: "Text clusters and unclassified enclosing boxes are not accepted as design boundaries." } }],
      note: "Alignment is unresolved. No PASS or FAIL is inferred from text-cluster geometry. Tilt and cropping are also unverified."
    };
  }

  saltHolderGroups.forEach((group, i) => {
    const panelKey = group[0].panel;
    const info = panelInfo.get(panelKey);
    const gx0 = Math.min(...group.map((e) => e.bbox_mm[0]));
    const gy0 = Math.min(...group.map((e) => e.bbox_mm[1]));
    const gx1 = Math.max(...group.map((e) => e.bbox_mm[2]));
    const gy1 = Math.max(...group.map((e) => e.bbox_mm[3]));

    // Smallest drawn box that fully contains this occurrence's own span --
    // same containment/tie-break rule 1-36 uses for the prescription
    // statement, reused here rather than re-derived.
    const host = ((info && info.blocks) || [])
      .filter(
        (bl) =>
          bl.boxed &&
          bl.box_mm &&
          gx0 >= bl.box_mm[0] - 0.5 &&
          gx1 <= bl.box_mm[2] + 0.5 &&
          gy0 >= bl.box_mm[1] - 0.5 &&
          gy1 <= bl.box_mm[3] + 0.5,
      )
      .sort(
        (x, y) => x.box_mm[2] - x.box_mm[0] - (y.box_mm[2] - y.box_mm[0]),
      )[0];
    // No drawn box -- fall back to this occurrence's own local cluster
    // (its physical repeat/neighbourhood), not the whole panel, which on a
    // Foil spans every repeat at once. Found by reference: cluster2D groups
    // the SAME element objects tradeNameParts read, so the cluster
    // containing any element of this group IS this occurrence's own
    // neighbourhood.
    let refBox = host ? host.box_mm : null;
    let refKind = "enclosing box";
    if (!refBox) {
      const clusters = panelClusters.get(panelKey) || [];
      const cl = clusters.find((c) => c.els.some((e) => group.includes(e)));
      if (cl && cl.els.length) {
        refBox = [
          Math.min(...cl.els.map((e) => e.bbox_mm[0])),
          Math.min(...cl.els.map((e) => e.bbox_mm[1])),
          Math.max(...cl.els.map((e) => e.bbox_mm[2])),
          Math.max(...cl.els.map((e) => e.bbox_mm[3])),
        ];
        refKind = "local cluster";
      }
    }
    if (!refBox) {
      refBox = info && info.bbox_mm;
      refKind = "panel";
    }
    const ref = refBox;
    const label =
      (anchors[i] && anchors[i].salt) ||
      group.map((e) => String(e.text || "").trim()).join(" ");
    const tag =
      saltHolderGroups.length > 1
        ? " -- instance " + (i + 1) + " of " + saltHolderGroups.length
        : "";

    if (!ref) {
      r.add(
        "the brand name is centred within its intended area" + tag,
        { value: "centred, ±" + BRAND_NAME_CENTRE_TOL_MM + " mm", ...q },
        {
          value: "reference area not found",
          panel: panelKey,
          text: label,
          note: "No enclosing box or panel geometry was available to measure this occurrence against.",
        },
        "not_checked",
      );
      return;
    }

    const elCx =
        (Math.min(...group.map((e) => inkOf(e)[0])) + Math.max(...group.map((e) => inkOf(e)[2]))) / 2,
      elCy =
        (Math.min(...group.map((e) => inkOf(e)[1])) + Math.max(...group.map((e) => inkOf(e)[3]))) / 2;
    const refCx = (ref[0] + ref[2]) / 2,
      refCy = (ref[1] + ref[3]) / 2;
    const offX = +(elCx - refCx).toFixed(3);
    const offY = +(elCy - refCy).toFixed(3);
    // Checked along ONE axis only -- the trade name's own reading direction
    // (x for upright 0/180, y for a sideways 90/270 occurrence), the same
    // rotation-aware axis convention auditFoil already uses for Foil's own
    // "centre-aligned excluding the stereo print space" check. Per the
    // team: centring is read along the trade name's own baseline, not both
    // page axes. Confirmed 2026-10-01 against every real execution checked
    // this session -- the along-axis offset was consistently near zero
    // (correctly centred) while the PERPENDICULAR axis produced large,
    // spurious offsets purely because the local-cluster fallback's own
    // extent on that axis is wherever nearby body text happens to end, not
    // a real "intended brand-name area" boundary on that axis at all.
    const rot = (((group[0].rotation_deg || 0) % 360) + 360) % 360;
    const sideways = rot === 90 || rot === 270;
    const off = sideways ? offY : offX;
    const axisLabel = sideways ? "y" : "x";
    const centred = Math.abs(off) <= BRAND_NAME_CENTRE_TOL_MM;
    r.check(
      "the brand name is centred within its intended area" + tag,
      {
        value:
          "centred along " + axisLabel + ", ±" + BRAND_NAME_CENTRE_TOL_MM + " mm",
        ...q,
      },
      {
        value: (off >= 0 ? "+" : "") + off + " mm from centre",
        panel: panelKey,
        text: label.slice(0, 60),
        measured_against:
          "the centre of the " +
          (refKind === "enclosing box"
            ? "smallest enclosing box"
            : refKind === "local cluster"
              ? "local cluster of nearby text (this occurrence's own repeat/neighbourhood)"
              : "panel") +
          " this occurrence sits in, along " + axisLabel +
          " (the trade name's own reading direction, rotation " + rot + "°)",
        explanation:
          "The brand name's own span centres at " + axisLabel + " " +
          (sideways ? elCy : elCx).toFixed(2) +
          " mm. The " + refKind + " centres at " + axisLabel + " " +
          (sideways ? refCy : refCx).toFixed(2) + " mm -- " +
          (centred
            ? "within " + BRAND_NAME_CENTRE_TOL_MM + " mm."
            : MM(Math.abs(off)) + " mm off."),
      },
      centred,
    );
  });

  return evResult(
    ruleId,
    r,
    { instance_count: saltHolderGroups.length },
    {
      tolerance_note:
        'The query gives no numeric tolerance for "centered"; ' +
        BRAND_NAME_CENTRE_TOL_MM +
        "mm is a measurement allowance and every offset is reported above. " +
        "Tilt and cropping are not measured by this check.",
    },
  );
}

// -- 1-53: header-declared dimensions vs the artwork's own dimension lines --
//
// main.py already resolves every printed dimension callout to the drawn
// extension-line geometry it brackets AND names what it measures ("component
// 1 full width", "panel 2.1 height", "declared repeat") -- see
// _resolve_dimension_callouts. That is the "Artwork Border Dimensions" half of
// this query for free; measured_mm there is the geometric distance actually
// drawn, not the printed label, so it is what a declared header figure should
// be checked against. Only outline-based measures ("component N full
// width/height", "panel R.C width/height") count here -- a Foil's "declared
// printing zone"/"declared repeat" callouts measure a region INSIDE the
// component, not its outer footprint, and would falsely satisfy or contradict
// a carton's declared L/W/H if mixed in.
const OUTLINE_MEASURE_RE = /^(component \d+ full (width|height)|panel [\d.]+ (width|height))$/i;
const DIM_1_53_TOL_MM = 0.5; // matches main.py's DIMENSION_TOLERANCE_MM / DIM_MATCH_TOL_MM

function check1_53(artwork, header, componentType, rawPage) {
  const dimPair = ((header && header.pairs) || []).find(
    (p) => p.canonical === "dimension",
  );
  const declaredRaw =
    dimPair && dimPair.value ? String(dimPair.value.text || "").trim() : "";
  if (!declaredRaw)
    return {
      rule_id: "1-53",
      query_text: LIVE_QUERY_TEXT["1-53"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No dimension declared in the header for this component.",
    };
  const declaredNums = (declaredRaw.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (!declaredNums.length)
    return skipResult(
      "1-53",
      "The header's dimension cell (" +
        JSON.stringify(declaredRaw) +
        ") carries no readable number.",
    );

  const outline = (artwork.dimension_callouts || []).filter(
    (c) => c.measured_mm != null && OUTLINE_MEASURE_RE.test(String(c.measures || "")),
  );

  // Greedy nearest-value match, each artwork measurement used at most once --
  // a declared L/W/H is checked against whichever drawn outline dimension is
  // closest to it, same approach main.py's own _match_rect takes for the
  // page-level version of this cross-check.
  const used = new Set();
  const rows = [];
  const r = evidenceRecorder();
  for (const want of declaredNums) {
    let best = null;
    let bestIdx = -1;
    outline.forEach((c, i) => {
      if (used.has(i)) return;
      const delta = Math.abs(c.measured_mm - want);
      if (best === null || delta < best.delta) {
        best = { ...c, delta };
        bestIdx = i;
      }
    });
    if (best) used.add(bestIdx);
    // An insert is drawn as one bordered rectangle with no per-panel outline
    // dimension lines, so the callout match above finds nothing (or only a
    // callout whose own extension lines bracket something else). The extractor
    // measures that drawn border itself (page dimension_check.measured_pairs);
    // use it when the callouts do not match, and say so.
    let border = null;
    if (!best || best.delta > DIM_1_53_TOL_MM) {
      const dc = (rawPage && rawPage.dimension_check) || {};
      for (const pr of dc.measured_pairs || []) {
        for (const v of pr.measured_mm || []) {
          const d = Math.abs(v - want);
          if (d <= DIM_1_53_TOL_MM && (!border || d < border.delta)) border = { value: v, delta: d };
        }
      }
    }
    // The component's own drawn boundary (dieline) is the artwork's outline. A foil with
    // no outline callout for its length (AC0000 foil: header "Size (W)" 214 mm, the only
    // callout was the 48 mm height) was reported as "found 48 mm" although the dieline is
    // 214 mm wide. Fall back to each component's measured width/height.
    if (!border && (!best || best.delta > DIM_1_53_TOL_MM)) {
      (artwork.components || []).forEach((cmp, ci) => {
        for (const [v, what] of [[cmp.width_mm, "width"], [cmp.height_mm, "height"]]) {
          if (typeof v !== "number") continue;
          const d = Math.abs(v - want);
          if (d <= DIM_1_53_TOL_MM && (!border || d < border.delta))
            border = { value: v, delta: d, measures: "component " + (ci + 1) + " drawn boundary " + what + " (dieline)" };
        }
      });
    }
    if (border) best = { measured_mm: border.value, measures: border.measures || "the drawn border of the artwork", label_bbox_mm: null, delta: border.delta, _border: true };
    rows.push({
      header_mm: want,
      artwork_mm: best ? best.measured_mm : null,
      measures: best ? best.measures : null,
      difference_mm: best ? +best.delta.toFixed(2) : null,
    });
    r.check(
      "header dimension " +
        want +
        " mm is matched, within " +
        DIM_1_53_TOL_MM +
        " mm, on the artwork's own border/outline",
      { value: want + " mm", ...SRC.query("1-53") },
      best
        ? {
            value: best.measured_mm + " mm",
            measured_against:
              best.measures +
              (best._border ? "" : " (dimension line at " + best.label_bbox_mm + ")"),
          }
        : {
            value: null,
            measured_against:
              "no component/panel outline dimension line found to match",
          },
      !!best && best.delta <= DIM_1_53_TOL_MM,
    );
  }

  return evResult(
    "1-53",
    r,
    {
      component: componentType || null,
      header_dimensions_mm: declaredRaw,
      artwork_border_dimensions_mm: rows
        .map((row) => (row.artwork_mm != null ? row.artwork_mm : "?"))
        .join(" x "),
      rows,
    },
    {
      note:
        "Artwork Border Dimensions are the geometric distance measured between " +
        "the drawn extension lines each dimension callout brackets, not the " +
        "printed label text (main.py's dimension_callouts).",
    },
  );
}

// ===========================================================================
// Batch 3 -- reference comparisons, structure and remaining format rules.
//
// Where a rule needs data this workflow does not deliver, it returns
// verdict 'no_reference_data' and names exactly what is missing. It never
// passes for lack of evidence and never fails the artwork for a gap on our
// side -- both would be lies about what was checked.
// ===========================================================================

function noData(ruleId, whatIsMissing) {
  return {
    rule_id: ruleId,
    query_text: LIVE_QUERY_TEXT[ruleId] || null,
    verdict: "no_reference_data",
    failed_constraints: [],
    note: "No data found from webhook: " + whatIsMissing,
  };
}

// Upstream node output, if that node ran in this execution. QQF and PIL text
// are produced by separate branches that may be skipped for a given product.
function upstreamJson(nodeName) {
  try {
    const item = $(nodeName).first();
    return (item && item.json) || null;
  } catch (e) {
    return null;
  }
}

// The QQF/PIL extractors emit { _type:'docx_results', docs:[{role,fileName,text}] }
// and `docs` may arrive as a JSON string. Reading a top-level text key found
// nothing and made every QQF rule report no_reference_data.
function pickText(obj) {
  if (!obj) return null;
  let docs = obj.docs;
  if (typeof docs === "string") {
    try {
      docs = JSON.parse(docs);
    } catch (e) {
      docs = null;
    }
  }
  if (Array.isArray(docs)) {
    const joined = docs
      .map((d) => String((d && d.text) || ""))
      .join("\n")
      .trim();
    if (joined.length > 20) return joined;
  }
  for (const k of ["text", "content", "data", "extracted_text"]) {
    if (typeof obj[k] === "string" && obj[k].trim().length > 20) return obj[k];
  }
  return null;
}

// Pull ONE document out of a docx_results payload by matching its role or
// filename. The extractor can carry several docs in one output, so the Spanish
// QQF may arrive either from its own node or as a second doc alongside the
// English one -- this reads both wirings so the check does not depend on which
// way the workflow ends up being built.
// Read a record field from EITHER shape of the webhook body. The newer Zoho
// lookups (hospital_use, qqf_spanish_*, pil_spanish_*) arrive nested under
// body.additional_data while the older fields sit at the top level, and which
// one a given execution uses depends on when the flow was last updated.
// Reading only the top level made a flag that was plainly present in the
// payload read as absent, which silently downgraded the rule to
// no_reference_data.
function recordField(webhook, name) {
  if (!webhook) return undefined;
  if (webhook[name] !== undefined && webhook[name] !== null)
    return webhook[name];
  const ad = webhook.additional_data;
  if (
    ad &&
    typeof ad === "object" &&
    ad[name] !== undefined &&
    ad[name] !== null
  )
    return ad[name];
  return undefined;
}

function pickTextMatching(obj, re) {
  if (!obj) return null;
  let docs = obj.docs;
  if (typeof docs === "string") {
    try {
      docs = JSON.parse(docs);
    } catch (e) {
      docs = null;
    }
  }
  if (!Array.isArray(docs)) return null;
  for (const d of docs) {
    if (!d) continue;
    const label = String(d.role || "") + " " + String(d.fileName || "");
    if (re.test(label) && String(d.text || "").trim().length > 20)
      return String(d.text);
  }
  return null;
}

const ES_DOC = /spanish|espanol|español|_es\b|-es\b/i;

// The QQF is written in ENGLISH while the artwork under review is SPANISH, so
// ingredient names never matched and 1-22 / 1-25 / 1-44 could only ever report
// the two lists for a human to reconcile. The Art Creation record now carries
// qqf_spanish_download_url, so prefer the Spanish QQF when the workflow
// supplies it and fall back to the English one when it does not.
//
// Returns { text, language } so a check can say WHICH document it compared
// against -- a name mismatch means something completely different depending on
// whether the two sides were even in the same language.
// Why is there no usable text from a document-extraction node?
//
// "not available to this node" covers two situations that need opposite
// responses: nothing was attached, or something was attached and came out
// empty. Distinguishing them is the difference between "attach the formula"
// and "the docx extractor is failing on this file".
function docAbsenceReason(nodeNames, label) {
  const seen = [];
  for (const n of [].concat(nodeNames)) {
    const obj = upstreamJson(n);
    if (!obj) continue;
    let docs = obj.docs;
    if (typeof docs === "string") {
      try {
        docs = JSON.parse(docs);
      } catch (e) {
        docs = null;
      }
    }
    if (!Array.isArray(docs)) continue;
    for (const d of docs) {
      seen.push({
        node: n,
        file: String((d && d.fileName) || "(unnamed)"),
        role: (d && d.role) || null,
        paragraphs: d && d.paragraphCount != null ? d.paragraphCount : null,
        chars: String((d && d.text) || "").trim().length,
      });
    }
  }
  if (!seen.length)
    return (
      "no " + label + " document reached this node at all, so there is nothing to read."
    );
  const empty = seen.filter((d) => d.chars === 0);
  if (empty.length === seen.length)
    return (
      "the " + label + " document was supplied but holds no readable text: " +
      empty
        .map(
          (d) =>
            JSON.stringify(d.file) +
            " returned " +
            (d.paragraphs === null ? "no" : d.paragraphs) +
            " paragraphs and 0 characters",
        )
        .join("; ") +
      ". The file was received, so this is not a missing attachment -- either the " +
      "document itself is blank or it did not extract. Which of the two is a " +
      "question for whoever owns the document."
    );
  return (
    "the " + label + " documents that arrived carry too little text to read (" +
    seen
      .map((d) => JSON.stringify(d.file) + ": " + d.chars + " characters")
      .join("; ") +
    ")."
  );
}

function qqfSource() {
  const dedicated = pickText(upstreamJson("Extract QQF Spanish Text"));
  if (dedicated)
    return {
      text: dedicated,
      language: "es",
      origin: "Extract QQF Spanish Text",
    };
  const inline = pickTextMatching(upstreamJson("Extract QQF Text"), ES_DOC);
  if (inline)
    return {
      text: inline,
      language: "es",
      origin: "Extract QQF Text (Spanish document)",
    };
  const english = QQF_TEXT();
  if (english)
    return { text: english, language: "en", origin: "Extract QQF Text" };
  return { text: null, language: null, origin: null };
}

function pilSource() {
  const dedicated = pickText(upstreamJson("Extract PIL Spanish Text"));
  if (dedicated)
    return {
      text: dedicated,
      language: "es",
      origin: "Extract PIL Spanish Text",
    };
  const inline = pickTextMatching(upstreamJson("Extract PIL text"), ES_DOC);
  if (inline)
    return {
      text: inline,
      language: "es",
      origin: "Extract PIL text (Spanish document)",
    };
  const english = PIL_TEXT();
  if (english)
    return { text: english, language: "en", origin: "Extract PIL text" };
  return { text: null, language: null, origin: null };
}

const QQF_TEXT = () => pickText(upstreamJson("Extract QQF Text"));
const PIL_TEXT = () => pickText(upstreamJson("Extract PIL text"));

// Title Case allowing Spanish connectors, shared by 1-32 and 1-37.
const TC_CONNECTORS = new Set([
  "de",
  "del",
  "la",
  "las",
  "el",
  "los",
  "y",
  "e",
  "en",
  "con",
  "a",
]);
function isTitleCase(phrase) {
  const words = String(phrase || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return false;
  return words.every(
    (w, i) =>
      (i > 0 && TC_CONNECTORS.has(w.toLowerCase())) ||
      /^[0-9]+$/.test(w) ||
      /^[A-ZÀ-Ý][a-zà-ÿ0-9]*$/.test(w),
  );
}

// -- 1-15: trade name must match the CRM value character-for-character ------
function check1_15(els, bodySize, webhook) {
  const crm = String(webhook.spanish || "").trim();
  if (!crm)
    return noData("1-15", "the CRM trade name (body.spanish) is empty.");
  const { saltHolder, saltHolderGroups, claimFormGroups } = tradeNameParts(els, bodySize);
  if (!saltHolder.length)
    return {
      rule_id: "1-15",
      query_text: LIVE_QUERY_TEXT["1-15"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No trade-name element on this page to compare against the CRM value.",
    };

  // EVERY instance is compared, not just the first. A carton prints the trade
  // name on several faces and each is a separate claim: one face can carry a
  // typo the others do not, and grading only the first would pass the artwork.
  // Instances are ANCHORS (one genuine printed occurrence, as tradeNameParts
  // already identified it via its text-run walk), NOT re-grouped by panel and
  // rotation. A foil that repeats the same design block several times down
  // one panel prints several genuine occurrences at the IDENTICAL panel and
  // rotation; grouping by panel+rotation merged every repeat's spans into one
  // giant concatenated "found" value instead of grading each repeat on its
  // own. Confirmed 2026-09-26 on a real execution (product #####): a 4-up
  // foil reported "instance 1 of 1" with all four repeats' text run together.
  const instances = saltHolderGroups.map((group, i) => {
    const spans = [...group, ...(claimFormGroups[i] || [])];
    const anchor = group[group.length - 1];
    const rot = (((anchor.rotation_deg || 0) % 360) + 360) % 360;
    const value = spans
      .map((e) => String(e.text || "").trim())
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    return {
      panel: anchor.panel,
      face: faceOfPanel(anchor.panel),
      rotation_deg: rot,
      where: whereLabel({ panel: anchor.panel, rotation_deg: rot }),
      artwork_value: value,
      spans: spans.map((e) => squash(e.text)),
      match: value === crm,
    };
  });

  const r = evidenceRecorder();
  const src = SRC.webhook("spanish");
  instances.forEach((inst, i) => {
    r.check(
      "trade name instance " +
        (i + 1) +
        " of " +
        instances.length +
        " (" +
        inst.where +
        ") matches the CRM value exactly, character for character",
      { value: crm, ...src },
      {
        value: inst.artwork_value,
        ...whereOf(inst),
        measured_against:
          "the " +
          inst.spans.length +
          " span(s) on this face, joined in reading order",
      },
      inst.match,
    );
  });

  return evResult("1-15", r, {
    crm_value: crm,
    instance_count: instances.length,
    instances,
    instances_matching: instances.filter((x) => x.match).length,
  });
}

// -- 1-16: every instance of the product name must agree ---------------------
function check1_16(els, bodySize) {
  const { saltHolder, saltHolderGroups } = tradeNameParts(els, bodySize);
  if (!saltHolder.length)
    return {
      rule_id: "1-16",
      query_text: LIVE_QUERY_TEXT["1-16"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No trade-name element on this page.",
    };
  // One occurrence, one instance -- joining every span in the group into the
  // name as printed, rather than grading each span on its own. A name split
  // across two lines ("METFORMINA" / "CLORHIDRATO ExamplePharma") is one
  // occurrence with one spelling, not two occurrences that disagree.
  const groups =
    saltHolderGroups && saltHolderGroups.length ? saltHolderGroups : saltHolder.map((e) => [e]);
  const inst = groups.map((group) => {
    const anchor = group[group.length - 1];
    const rot = (((anchor.rotation_deg || 0) % 360) + 360) % 360;
    return {
      panel: anchor.panel,
      face: faceOfPanel(anchor.panel),
      rotation_deg: rot,
      where: whereLabel({ panel: anchor.panel, rotation_deg: rot }),
      text: squash(group.map((e) => String(e.text || "")).join(" ")),
      font_size_pt: anchor.font_size_pt,
      is_bold: anchor.is_bold,
    };
  });
  const texts = [...new Set(inst.map((i) => i.text))];
  const sizes = [...new Set(inst.map((i) => i.font_size_pt))];
  const bolds = [...new Set(inst.map((i) => i.is_bold))];

  // The rule is about AGREEMENT between instances, so each instance names the
  // face it is on and its rotation -- the same wording flat on one panel and
  // turned 90 degrees on another is two instances that must still agree.
  const r = evidenceRecorder();
  const q = SRC.query("1-16");
  const ref = SRC.artwork(
    "the other instance(s) of the product name on this component",
  );
  const first = inst[0];
  inst.forEach((i2, n) => {
    const who =
      "instance " + (n + 1) + " of " + inst.length + " (" + i2.where + ")";
    r.check(
      who + " - spelling agrees with the other instances",
      { value: first.text, ...(n === 0 ? q : ref) },
      {
        value: i2.text,
        ...whereOf(i2),
        measured_against:
          inst.length === 1
            ? "nothing -- this is the only instance on the component"
            : texts.length +
              " distinct spelling(s) across " +
              inst.length +
              " instances",
      },
      texts.length <= 1,
    );
    r.check(
      who + " - font size agrees with the other instances",
      {
        value: first.font_size_pt == null ? null : first.font_size_pt + " pt",
        ...(n === 0 ? q : ref),
      },
      {
        value:
          i2.font_size_pt == null ? "not reported" : i2.font_size_pt + " pt",
        ...whereOf(i2),
        measured_against:
          sizes.length +
          " distinct size(s) across " +
          inst.length +
          " instances",
      },
      sizes.length <= 1,
    );
    r.check(
      who + " - bold status agrees with the other instances",
      {
        value:
          first.is_bold === true
            ? "bold ON"
            : first.is_bold === false
              ? "bold OFF"
              : "not reported",
        ...(n === 0 ? q : ref),
      },
      {
        value:
          i2.is_bold === true
            ? "bold ON"
            : i2.is_bold === false
              ? "bold OFF"
              : "not reported",
        ...whereOf(i2),
        measured_against:
          bolds.length +
          " distinct bold state(s) across " +
          inst.length +
          " instances",
      },
      bolds.length <= 1,
    );
  });

  return evResult(
    "1-16",
    r,
    {
      instance_count: inst.length,
      instances: inst,
      distinct_spellings: texts,
      distinct_sizes_pt: sizes,
      distinct_bold_states: bolds,
    },
    {
      scope_note:
        "Within the Spanish file only. The English artwork is no longer used for the review, " +
        "so there is no cross-file comparison.",
    },
  );
}

// -- 1-20: trade name / strength / pack size / route / claim -- every -------
//    occurrence of the trade name must anchor a complete, consistent set ----
//
// Rewritten 2026-09-12 to the amended query: the OLD 1-20 failed a string for
// repeating (see the note above what is now check1_44's territory for
// content matching). The NEW query is the opposite shape -- these five
// things ARE expected to repeat, once per occurrence of the trade name, and
// the rule is that all five occur the SAME number of times and stay grouped
// together as a complete set each time.
//
// Grouped by PANEL, deterministically -- not by AI. tradeNameParts() already
// finds every trade-name occurrence reliably (built for 1-3/1-6, reused
// as-is), and each occurrence anchors one "set": the panel it sits on is
// searched for the other four elements. "Claim" is the pharmaceutical-form/
// claim run immediately following the trade name (claimForm) -- the same
// text 1-6 already grades under that name, not a separate extraction.
// "g" (bare grams) added 2026-10-01: a dry-powder-injection's claim line
// prints its strength as "1 g Polvo para uso parenteral", not "1000 mg" --
// confirmed against a real execution (Ceftriaxona #####, execution #####)
// where this read "strength found 0 of 3" against a trade name occurring 3
// times, because the old unit list (mg/mg per mL/mcg/%) has no alternative
// that matches a bare "g". Listed after "mg" so "500 mg" still matches the
// longer, more specific alternative first.
// (?![a-z\d]) not \b after the unit: \b never matches after '%' followed by a space, so "0.05 % Crema" had no strength and the first "1 g" won
const STRENGTH_1_20_RE = /\b[\d.,]+\s*(mg\/m[lL]|mg|mcg|g|%)(?![a-z\d])/i;
const PACK_SIZE_1_20_RE =
  /\b\d[\d.,]*\s*(ml|mL|tabletas?|c[\u00e1a]psulas?|comprimidos?|sobres?|unidades?|viales?)\b/i;
// "para uso" enum extended 2026-09-13: an injectable's route prints as an
// abbreviation ("Para uso I.M./I.V.") rather than one of the named forms --
// confirmed against a real execution (Ranitidine 25 mg/ml solution for
// injection) where the un-extended pattern matched neither alternative and
// every occurrence was wrongly reported as missing a route.
//
// The i.m./i.v. alternative itself hard-required "I.M." to appear FIRST,
// with "/I.V." only optional as a SUFFIX to it -- so a route printed as
// bare "I.V." alone (no "I.M." at all) had no alternative in this pattern
// that could ever match it. Confirmed 2026-10-23 against a real execution
// (Omeprazole #####, both Outer Carton and [[PLACEHOLDER: SOP wording]]): the artwork
// prints "Para uso I.V." and "V\u00eda de administraci\u00f3n: I.V." on both panels,
// and 1-20 reported "route found 0 of 2" even though the text is plainly
// there. The sibling route-word list already used by 1-23 and
// Prepare_AI_Audit's own ROUTE_WORD was already fixed for exactly this --
// it splits i.m./i.v. into two separate alternatives (an i.m.-led one with
// an optional "/i.v." suffix, OR bare i.v. alone) -- but that fix was never
// propagated to this copy. Matched here now.
const ROUTE_1_20_RE =
  /v[i\u00ed]a\s+de\s+administraci[o\u00f3]n\s*:?\s*[^.\n]{0,30}|para\s+uso\s+(oral|t[o\u00f3]pic[oa]|parenteral|externo|oft[a\u00e1]lmic[oa]|nasal|i\.?\s*m\.?(?:\s*\/\s*i\.?\s*v\.?)?|i\.?\s*v\.?|intramuscular|intravenos[oa]|subcut[a\u00e1]ne[oa]|rectal|vaginal|sublingual)[^.\n]{0,15}/i;

function check1_20(els, bodySize, layout) {
  const tn = tradeNameParts(els, bodySize);
  if (!tn.anchors.length)
    return skipResult(
      "1-20",
      "No occurrence of the trade name could be located on this component (" +
        (tn.reason || "none_found") +
        "), so there is nothing to anchor a set to.",
    );

  // Pack size and route only ever print on a main-panel face -- the one with
  // the SOP 2.3.x 70% white / 30% blue split. Flaps (pasting tabs, tuck/glue
  // tabs, top/bottom closures) are structural folds, not content faces, and
  // never carry that text. Confirmed 2026-09-13 against a real execution
  // (Ranitidine [[PLACEHOLDER: SOP wording]]): every flap-panel trade-name occurrence
  // correctly lacked pack_size/route while every blue-portion panel had one --
  // so requiring those two fields on every occurrence (the old behaviour)
  // penalised the artwork for the flaps' natural absence of that content.
  // Walked from `layout` the same way check1_34/check1_51 re-surface existing
  // evidence, rather than re-measuring the blue split here.
  const bluePanels = new Set();
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (Array.isArray(node.evidence))
      for (const e of node.evidence) {
        const c = String(e.constraint || "");
        if (/main panel is split.*blue/i.test(c) && e.found && e.found.panel != null) {
          const bluePct = /^\d+(\.\d+)?%$/.test(String(e.found.value || ""))
            ? parseFloat(e.found.value)
            : null;
          if (bluePct != null) bluePanels.add(e.found.panel);
        }
      }
    for (const k of Object.keys(node)) walk(node[k]);
  };
  walk(layout);

  const byPanel = new Map();
  for (const e of els) {
    if (!byPanel.has(e.panel)) byPanel.set(e.panel, []);
    byPanel.get(e.panel).push(e);
  }
  const claimByPanel = new Map();
  for (const c of tn.claimForm) {
    const t = squash(c.text);
    if (!t) continue;
    if (!claimByPanel.has(c.panel)) claimByPanel.set(c.panel, []);
    claimByPanel.get(c.panel).push(t);
  }

  const sets = tn.anchors.map((a) => {
    const joined = (byPanel.get(a.panel) || [])
      .map((e) => squash(e.text))
      .join(" \n ");
    // The strength is the one in the trade-name claim ("0.05 % Crema tópica"), not the first number in the panel: on a tube or carton the
    // composition basis "Cada 1 g contiene" comes first and was read as the strength (AC0000).
    const claimText = (claimByPanel.get(a.panel) || []).join(" ") + " " + (tn.saltHolder || []).filter((e) => e.panel === a.panel).map((e) => squash(e.text)).join(" ");
    const strengthM = claimText.match(STRENGTH_1_20_RE) || joined.match(STRENGTH_1_20_RE);
    // A concentration ("125 mg/5 ml") is not a pack size: remove it first,
    // otherwise its denominator is read as the pack size.
    let packM = joined.replace(/\d+(?:[.,]\d+)?\s*(?:mg|g|mcg|\u00b5g|ui|%)\s*(?:[pw]\s*\/\s*[vpw]\s*)?\/\s*[\d.,]*\s*(?:ml|g)\b/gi, " ").match(PACK_SIZE_1_20_RE);
    // A cream / ointment / gel states its net content in grams on a line of its own ("20 g"): a bare "<n> g" element is the pack size.
    if (!packM) {
      const gLine = (byPanel.get(a.panel) || []).map((e) => squash(e.text)).find((t) => /^\d[\d.,]*\s*g$/i.test(t));
      if (gLine) packM = [gLine];
    }
    const routeM = joined.match(ROUTE_1_20_RE);
    let claim = (claimByPanel.get(a.panel) || []).join(" ").trim();
    // When strength and dosage form share the "ExamplePharma" span ("ExamplePharma 10 mg Tabletas"),
    // there is no separate claim span; the claim is the text after "ExamplePharma" (same cause as
    // 1-33, AC0000 execution #####).
    if (!claim) {
      const holder = (tn.saltHolder || [])
        .filter((e) => e.panel === a.panel)
        .map((e) => squash(e.text))
        .join(" ");
      const hm = holder.match(/ExamplePharma\s+(.+)$/i);
      if (hm) claim = squash(hm[1]);
    }
    return {
      panel: a.panel,
      trade_name: a.salt,
      strength: strengthM ? squash(strengthM[0]) : null,
      pack_size: packM ? squash(packM[0]) : null,
      route: routeM ? squash(routeM[0]) : null,
      claim: claim || null,
    };
  });

  // trade_name/strength/claim must accompany EVERY occurrence of the trade
  // name, wherever it sits. pack_size/route are only expected on occurrences
  // that sit on a confirmed blue-portion (main) panel -- on a component with
  // only one blue-portion face, that is a denominator of one, not the total
  // occurrence count.
  const ALWAYS_REQUIRED = ["trade_name", "strength", "claim"];
  const BLUE_PORTION_ONLY = ["pack_size", "route"];
  const total = sets.length;
  // Owner rule 2026-10-06: pack size and route are not required on carton
  // flaps; they are expected on the blue-portion (main panel) occurrences.
  //
  // The fallback used to be "every occurrence" when no blue-portion panel
  // was found at all -- which silently put flaps back in scope the moment
  // blue-portion detection came up empty, exactly contradicting the rule
  // above. Confirmed 2026-10-23 against a real execution (Vancomycin
  // #####, Outer Carton): this component's blue-portion detection found
  // zero panels, and all three of its trade-name occurrences sit on flaps
  // (tuck/glue tabs) -- the fallback wrongly required pack_size/route on
  // all three, failing a component that correctly has neither on any flap.
  // Flaps are now excluded from the fallback too, using the same
  // faceOfPanel() SOP-face lookup every other rule already relies on for
  // this, independent of whether blue-portion detection succeeded.
  const nonFlapSets = sets.filter((s) => !/^flap/i.test(String(faceOfPanel(s.panel) || "")));
  const blueSets = bluePanels.size ? sets.filter((s) => bluePanels.has(s.panel)) : nonFlapSets;
  const blueTotal = blueSets.length;
  const r = evidenceRecorder();
  const src = SRC.query("1-20");

  for (const f of ALWAYS_REQUIRED) {
    const present = sets.filter((s) => s[f]);
    r.check(
      '"' + f.replace(/_/g, " ") + '" occurs the same number of times as the trade name',
      { value: total + " (once per trade name occurrence)", ...src },
      {
        value: present.length + " of " + total,
        measured_against:
          total + " trade name occurrence(s) found, on panel(s) " +
          [...new Set(sets.map((s) => s.panel))].join(", "),
      },
      present.length === total,
    );
  }

  for (const f of BLUE_PORTION_ONLY) {
    const present = blueSets.filter((s) => s[f]);
    r.check(
      '"' + f.replace(/_/g, " ") + (NONINSERT_QA_SCOPE
        ? '" occurs with every trade-name occurrence, as required by the live query'
        : '" occurs on every blue-portion (main panel) occurrence of the trade name'),
      { value: blueTotal + (NONINSERT_QA_SCOPE ? " (once per trade-name occurrence)" : " (once per blue-portion trade name occurrence)"), ...src },
      {
        value: present.length + " of " + blueTotal,
        measured_against:
          blueTotal + (NONINSERT_QA_SCOPE ? " trade-name occurrence(s) found, on panel(s) " : " blue-portion trade name occurrence(s) found, on panel(s) ") +
          [...new Set(blueSets.map((s) => s.panel))].join(", ") +
          (NONINSERT_QA_SCOPE || bluePanels.size
            ? ""
            : " (no blue-portion evidence available for this component -- every occurrence counted)"),
      },
      present.length === blueTotal,
    );
  }

  // Consistency: every occurrence that DOES have a value for a field should
  // agree with every other occurrence -- folded on whitespace and case only,
  // so "75 mg" and "75  mg" are the same value but "75 mg" and "150 mg" are not.
  for (const f of [...ALWAYS_REQUIRED, ...BLUE_PORTION_ONLY]) {
    const present = sets.filter((s) => s[f]);
    if (!present.length) continue; // the count check above already reports total absence
    const distinct = [...new Set(present.map((s) => squash(s[f]).toLowerCase()))];
    r.check(
      '"' + f.replace(/_/g, " ") + '" is the same in every occurrence',
      { value: "one consistent value across all occurrences", ...src },
      {
        value:
          distinct.length === 1
            ? JSON.stringify(present[0][f])
            : distinct.length + " different values: " +
              present.map((s) => JSON.stringify(s[f]) + " (panel " + s.panel + ")").join(", "),
      },
      distinct.length === 1,
    );
  }

  return evResult(
    "1-20",
    r,
    { occurrences: sets, blue_portion_panels: [...bluePanels] },
    { reference: "the trade name's own occurrences on this component, per tradeNameParts()" },
  );
}

// -- 1-21: strength values must agree with the approved reference ------------
function check1_21(els, webhook) {
  // The strength is stated in SEVERAL record fields, and "spanish" is not
  // always the one that carries it. Per the user (2026-09-02) the product name
  // usually does, so every field that could state it is read and the first that
  // yields a number wins -- with the field it came from reported, so the
  // reference is auditable rather than implicit.
  const SOURCES = [
    "spanish",
    "product_name",
    "generic_name",
    "generic",
    "composition",
  ];
  // (?![a-z\d]) not \b: a word boundary after '%' needs a word character next, so "0,05 % Crema" / "0.05% Topical" never matched, the
  // search fell through to the composition basis "Each 1g contains" and a 0.05 % cream got '1 g' as its approved strength (AC0000).
  const STRENGTH_ONE = /([\d.,]+)\s*(mg|g|mcg|\u00b5g|ml|iu|%)(?![a-z\d])/i;
  let refVal = null,
    refField = null,
    refText = null;
  for (const f of SOURCES) {
    const t = String((webhook && webhook[f]) || "");
    const m = t.match(STRENGTH_ONE);
    if (m) {
      refVal = m[1] + " " + m[2].toLowerCase();
      refField = f;
      refText = t;
      break;
    }
  }

  // (?![a-z]) not \b: a word boundary AFTER '%' requires a word character
  // next, so '0.1% +' never matched and a 1% cream reported no percentage
  // strengths at all.
  const STRENGTH = /([\d.,]+)\s*(mg|g|mcg|\u00b5g|ml|iu|%)(?![a-z\d])/gi;

  // ONE ENTRY PER OCCURRENCE, not per distinct value. Grouping "500 mg" into a
  // single row with panels [2.1, 2.2, 3.1, 4.2, 4.3] hides which face carries
  // which, and a grouped location is not something a reviewer can act on.
  // Occurrences are keyed by panel AND rotation, so the same value set flat and
  // set turned up a side flap stays two distinct entries rather than reading as
  // one duplicated check.
  const occurrences = [];
  for (const e of els) {
    let m;
    STRENGTH.lastIndex = 0;
    const t = String(e.text || "");
    while ((m = STRENGTH.exec(t))) {
      const rot = (((e.rotation_deg || 0) % 360) + 360) % 360;
      occurrences.push({
        value: (m[1] + " " + m[2].toLowerCase()).replace(/\s+/g, " "),
        panel: e.panel,
        face: faceOfPanel(e.panel),
        rotation_deg: rot,
        where: whereLabel({ panel: e.panel, rotation_deg: rot }),
        context: squash(t).slice(0, 60),
      });
    }
  }
  // Kept as a summary ALONGSIDE the per-occurrence list, never instead of it.
  const byValue = new Map();
  for (const o of occurrences) {
    if (!byValue.has(o.value)) byValue.set(o.value, []);
    byValue.get(o.value).push(o.panel);
  }
  const list = [...byValue.entries()].map(([value, panels]) => ({
    value,
    panels: [...new Set(panels)],
  }));

  if (!occurrences.length)
    return {
      rule_id: "1-21",
      query_text: LIVE_QUERY_TEXT["1-21"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      found: { reference_strength: refVal, reference_field: refField },
      note: "No numeric strength expression appears anywhere on this component.",
    };

  const r = evidenceRecorder();
  if (!refVal) {
    // Every value still listed, just not graded -- the query wants them
    // returned regardless of whether a reference exists.
    occurrences.forEach((o, i) =>
      r.add(
        'numeric value "' +
          o.value +
          '", occurrence ' +
          (i + 1) +
          " of " +
          occurrences.length +
          " (" +
          o.where +
          ")",
        {
          value: null,
          ...SRC.none(
            "No approved reference strength could be read from any Art Creation record field (" +
              SOURCES.join(", ") +
              ").",
          ),
        },
        {
          value: o.value,
          ...whereOf(o),
          measured_against: 'printed in: "' + o.context + '"',
        },
        "no_reference_data",
      ),
    );
    return evResult(
      "1-21",
      r,
      {
        reference_strength: null,
        reference_searched_in: SOURCES,
        occurrence_count: occurrences.length,
        occurrences,
        strengths_on_artwork: list,
      },
      {
        note: "No approved reference strength was readable, so the values found are listed without being graded.",
      },
    );
  }

  const src = SRC.webhook(refField);
  // "0,05 %" (record, Spanish) and "0.05 %" (artwork) state the same strength: 1-21 compares the NUMBER and the unit; the decimal sign
  // itself is 1-15's business (character-for-character trade-name check).
  const sameStrength = (a, b) => String(a).replace(/,/g, ".") === String(b).replace(/,/g, ".");
  const unitOf = (v) => String(v).split(/\s+/)[1] || "";
  const refUnit = unitOf(refVal);

  // Every value is shown, but only values in the SAME UNIT as the approved
  // strength are graded against it. A 1% cream prints "20 g" and "1 g" as pack
  // sizes; comparing those to "1 %" failed 26 of 38 pages for carrying a
  // correct pack size. A number in a different unit is not a competing
  // statement of the strength, so it is reported and left ungraded.
  for (const x of occurrences) {
    // Only the APPROVED value is graded. "FAIL if any value differs" assumes
    // every number-and-unit on the pack is a statement of the strength, and
    // they are not: ##### states a strength of "1 g" and pack sizes of "2 g"
    // and "4 g" in the same unit, so unit alone cannot separate them and
    // nothing else in the extract distinguishes a strength from a quantity.
    // Grading the difference failed correct artwork; grading only presence is
    // the part that is actually decidable. Every other value is listed.
    const comparable = sameStrength(x.value, refVal);
    if (!comparable) {
      r.add(
        'numeric value "' + x.value + '" (' + x.where + ")",
        {
          value: null,
          ...SRC.none(
            "Not graded: a pack size, fill volume or container quantity is " +
              "written the same way as a strength, and nothing in the extract tells them apart. " +
              "Reported so a reviewer can see every value the component states, and where.",
          ),
        },
        {
          value: x.value,
          ...whereOf(x),
          measured_against: 'printed in: "' + x.context + '"',
        },
        "not_checked",
      );
      continue;
    }
    r.check(
      'the approved strength "' + x.value + '" printed at ' + x.where,
      { value: refVal, ...src },
      {
        value: x.value,
        ...whereOf(x),
        measured_against:
          'the approved strength read from record field "' +
          refField +
          '" ("' +
          squash(refText).slice(0, 60) +
          '"); printed in: "' +
          x.context +
          '"',
      },
      sameStrength(x.value, refVal),
    );
  }
  // And one row for the approved value being present at all.
  r.check(
    "the approved strength appears somewhere on this component",
    { value: refVal, ...src },
    {
      value: list.some((x) => sameStrength(x.value, refVal))
        ? refVal
        : "not found among " + list.length + " value(s)",
      measured_against: list.map((x) => x.value).join(", "),
    },
    list.some((x) => sameStrength(x.value, refVal)),
  );

  return evResult("1-21", r, {
    reference_strength: refVal,
    reference_field: refField,
    reference_searched_in: SOURCES,
    occurrence_count: occurrences.length,
    occurrences,
    strengths_on_artwork: list,
  });
}

// -- 1-22: equivalence-statement arithmetic ---------------------------------
//
// This is NOT the composition comparison. The rule asks a self-contained
// question: where the artwork says "X mg of salt equivalent to Y mg of base",
// does the arithmetic hold -- "If no equivalence statement exists, return N/A".
// Routing it through checkAgainstQQF made it return a composition diff
// identical to 1-25's, so one finding was reported twice and the arithmetic the
// rule actually asks about was never checked at all.
function check1_22(corpus) {
  const EQUIV =
    /([\d.,]+)\s*(mg|g|mcg|\u00b5g|iu)\b([^.;\n]{0,60}?)\b(?:equivalente[s]?\s+a|eq\.?\s*to|equivalent\s+to)\b[^.;\n]{0,60}?([\d.,]+)\s*(mg|g|mcg|\u00b5g|iu)\b/i;
  const statements = [];
  for (const b of corpus.blockTexts) {
    const m = String(b.text).match(EQUIV);
    if (m) {
      // The usual order is "<salt> mg equivalente a <base> mg". When the words
      // between the first amount and "equivalente a" say "base" ("1 mg de
      // noradrenalina (L-norepinefrina) base equivalente a 2 mg"), the FIRST
      // amount is the base and the second the salt: the statement is correct and
      // must not be failed for "base heavier than salt" (AC0000).
      const firstIsBase = /\bbase\b/i.test(m[3]);
      const first = { v: m[1].replace(",", "."), u: m[2].toLowerCase() };
      const second = { v: m[4].replace(",", "."), u: m[5].toLowerCase() };
      const [saltQ, baseQ] = firstIsBase ? [second, first] : [first, second];
      statements.push({
        panel: b.panel,
        text: squash(m[0]),
        salt: saltQ.v,
        salt_unit: saltQ.u,
        base: baseQ.v,
        base_unit: baseQ.u,
        ...(firstIsBase ? { first_amount_is_base: true } : {}),
      });
    }
  }
  if (!statements.length)
    return {
      rule_id: "1-22",
      query_text: LIVE_QUERY_TEXT["1-22"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      found: { equivalence_statements: [] },
      note:
        'This component carries no equivalence statement ("... equivalente a ..."), and the rule says to ' +
        "return N/A when none exists.",
    };

  const failed = [];
  for (const st of statements) {
    // The base can never exceed the salt it is derived from: the salt is the
    // heavier molecule. That is the one arithmetic claim checkable without the
    // conversion factor, which the artwork does not print.
    const salt = parseFloat(st.salt),
      base = parseFloat(st.base);
    if (st.salt_unit === st.base_unit && base > salt)
      failed.push({
        constraint:
          "the base weight cannot exceed the salt weight it is derived from",
        panel: st.panel,
        found: st.text,
        salt: st.salt + " " + st.salt_unit,
        base: st.base + " " + st.base_unit,
      });
  }
  return makeResult("1-22", { equivalence_statements: statements }, failed, {
    note:
      "The conversion factor is not printed on the artwork, so the full salt-to-base arithmetic cannot be " +
      "recomputed here; what is checked is that the stated base weight does not exceed the stated salt " +
      "weight. The statements are listed above for review.",
  });
}

// -- 1-44: composition against the QQ formula document (full ingredient,
//    quantity/unit and sequence match -- 1-25 only checks excipient WARNING
//    wording via checkWarningChain, a different question; this is the only
//    place the actual ingredient-by-ingredient content comparison lives) ----
function checkAgainstQQF(ruleId, corpus) {
  // Prefer the SPANISH QQF. Comparing a Spanish artwork against the English
  // QQF made every ingredient name look like a mismatch, so the rule could only
  // print both lists for a human. The record now carries
  // qqf_spanish_download_url, so when the workflow feeds that document in, the
  // two sides are finally in the same language and the names can be compared.
  const qqfSrc = qqfSource();
  const qqf = qqfSrc.text;
  if (!qqf)
    return noData(
      ruleId,
      "the Qualitative and Quantitative formula text is not available to this node " +
        '(no output from "Extract QQF Text" or "Extract QQF Spanish Text" in this run).',
    );
  // Ingredient lines: "Name .... 10 mg". Pharmacopoeial refs are excluded per
  // the rule, so BP/USP/Ph.Eur tokens are stripped before comparing names.
  const stripPh = (s) =>
    s
      .replace(/\b(BP|USP|Ph\.?\s?Eur\.?|IP|EP|JP)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
  // The QQF is a TABLE, emitted one row per line as
  //   "[6] TABLE_ROW: 1. = Loratadine@ | USP | 10.00 | 10.00 | Active"
  // i.e. N. = Ingredient | Spec | Label Claim | Qty | Function. Reading it as
  // free text ("Name 10 mg") matched nothing at all.
  // The QQF is a TABLE, emitted one row per line as
  //   "[6] TABLE_ROW: 1. = Loratadine@ | USP | 10.00 | 10.00 | Active"
  // N. = Ingredient | Spec | Label Claim | Qty | Function.
  // The QQF is a TABLE, emitted one row per line as
  //   "[6] TABLE_ROW: 1. = Loratadine@ | USP | 10.00 | 10.00 | Active"
  // N. = Ingredient | Spec | Label Claim | Qty | Function.
  const parseQqfRows = (text) => {
    const out = [];
    for (const line of String(text).split(/\n+/)) {
      const m = line.match(
        /TABLE_ROW:\s*\d+\.\s*=\s*([^|]+)\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)/,
      );
      if (!m) continue;
      const name = stripPh(m[1]).replace(/[@*]+/g, "").trim();
      if (!name || /^average weight/i.test(name)) continue;
      // "Cantidad etiquetada" (label claim) is not always a bare number -- it
      // is routinely printed WITH its own unit ("1.0 g"), which the old
      // /^[\d.]+$/ test rejected outright, silently dropping the quantity
      // comparison for exactly the rows (like Ceftriaxona's "1.0 g") that
      // the rule most needs to check. The leading-number(+unit) read below
      // captures both so quantity AND unit can be compared, not just dropped.
      const claim = m[3].trim().replace(",", ".");
      const claimM = claim.match(/^([\d.]+)\s*(mg|g|mcg|µg|ml|iu|%)?/i);
      out.push({
        name: name.toLowerCase(),
        display_name: name,
        label_claim: claimM ? claimM[1] : null,
        label_claim_unit: claimM && claimM[2] ? claimM[2].toLowerCase() : null,
        qty: m[4].trim() || null,
        function: (m[5] || "").trim() || null,
      });
    }
    return out;
  };
  const docIng = parseQqfRows(qqf);
  if (!docIng.length)
    return noData(
      ruleId,
      "no ingredient rows could be parsed out of the QQF text.",
    );

  const artworkAllText = corpus.blockTexts
    .map((b) => b.text)
    .join(" ")
    .toLowerCase();
  const matched = docIng.filter((d) => artworkAllText.includes(d.name));

  // The QQF is written in ENGLISH and this is the SPANISH artwork -- "Loratadine"
  // against "Loratadina", "Anhydrous Lactose" against "Lactosa Anhidra". Name
  // matching across languages cannot work, and asserting a failure for every
  // unmatched row would report a dozen defects that are only a translation gap.
  //
  // Spanish cartons also summarise excipients as "Excipientes c.s.p." rather
  // than listing them, so "every master excipient must appear" may not even be
  // the right expectation for this market. Both lists are reported side by side
  // for review instead of a verdict this data cannot support.
  const qqfLooksEnglish =
    /\b(Excipients|Ingredients|Active ingredient|Water|Starch)\b/i.test(qqf);
  const artworkLooksSpanish =
    /\b(contiene|excipientes|tableta|comprimido)\b/i.test(artworkAllText);
  if (
    qqfLooksEnglish &&
    artworkLooksSpanish &&
    matched.length < docIng.length / 2
  ) {
    return {
      rule_id: ruleId,
      query_text: LIVE_QUERY_TEXT[ruleId] || null,
      verdict: "no_reference_data",
      failed_constraints: [],
      found: {
        qqf_ingredients: docIng.map((d) => ({
          name: d.display_name,
          label_claim: d.label_claim,
          function: d.function,
        })),
        matched_on_artwork: matched.map((d) => d.display_name),
        matched_count: matched.length,
        of: docIng.length,
        qqf_source: qqfSrc.origin,
        qqf_language: qqfSrc.language,
      },
      note:
        "No reliable comparison: the QQ formula supplied to this run is in English (" +
        qqfSrc.origin +
        ") and this artwork is in Spanish, so ingredient names cannot be matched by text (" +
        matched.length +
        " of " +
        docIng.length +
        " matched). Both lists are above for manual review. " +
        "The Art Creation record does carry a Spanish QQ formula (qqf_spanish_download_url) -- feeding that " +
        'document into a node named "Extract QQF Spanish Text" makes this rule comparable automatically.',
    };
  }

  const parseArtwork = (text) => {
    const out = [];
    for (const line of String(text).split(/[\n;]+/)) {
      // A SINGLE space, not \s{2,} -- a printed carton composition statement
      // is run-on prose ("... Eq. a Ceftriaxona 1000 mg Vía de..."), not a
      // column-formatted table, so the name-to-quantity gap is one space, not
      // a multi-space column separator. The old 2+-space requirement matched
      // nothing on a real artwork (confirmed 2026-10-01, Ceftriaxona
      // #####/execution ##### and the Clopidogrel ##### fixture -- both
      // single-spaced), silently skipping every quantity/unit comparison this
      // rule's content check now depends on. \s+ still matches a wider,
      // table-style gap just as before, so this only adds matches, it never
      // removes one.
      const m = line.match(
        /([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9 ,.'()\-]{2,60}?)\s+([\d.,]+)\s*(mg|g|mcg|ml|iu|%)\b/i,
      );
      if (m)
        out.push({
          name: stripPh(m[1]).trim().toLowerCase(),
          qty: m[2].replace(",", "."),
          unit: m[3].toLowerCase(),
        });
    }
    return out;
  };
  const artIng = parseArtwork(corpus.blockTexts.map((b) => b.text).join("\n"));
  const failed = [];

  // NOT every QQF row has to be printed. 1-25 is explicit about which ones do:
  // "FAIL is any excipient requires specific labelling instruction is present
  // in the document but missing on the artworks" -- excipients that carry a
  // labelling instruction, not all of them. Spanish cartons summarise the rest
  // as "Excipientes c.s.p." by design, so demanding every row failed a
  // clobetasol cream for not printing chlorocresol and white soft paraffin --
  // five "defects" on an artwork that is correct.
  //
  // The QQF's own `function` column says which row is the active, and the EU
  // annex already embedded in this node says which excipients need declaring.
  // Between them the rule can be applied as written.
  const isActive = (d) => NONINSERT_QA_SCOPE
    ? /^(?:activo|active|ingrediente activo|active ingredient)$/i.test(String(d.function || "").replace(/\[×\d+\]/g, "").trim())
    : /activ/i.test(String(d.function || ""));
  // Local, not the module-level norm() -- that one is scoped to another check.
  // Accents folded because the QQF and the annex spell the same excipient
  // differently ("Parafina liquida" / "Parafina líquida").
  const foldName = (v) =>
    String(v || "")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const euAliases = [];
  for (const row of EU_EXCIPIENTS)
    for (const a of row.a || []) euAliases.push(foldName(a));
  const needsDeclaring = (d) => {
    const n = foldName(d.display_name);
    return euAliases.some((a) => a && (n.indexOf(a) >= 0 || a.indexOf(n) >= 0));
  };
  // "Excipientes c.s.p." / "excipientes csp" -- the summary that stands in for
  // the undeclared excipients.
  const hasExcipientSummary =
    /excipientes?\s*(c\.?\s*s\.?\s*p\.?|q\.?\s*s\.?)/i.test(artworkAllText);

  const notPrinted = [];
  for (const d of docIng) {
    const present = artworkAllText.includes(d.name);
    if (!present) {
      const mustAppear = isActive(d) || needsDeclaring(d);
      if (!mustAppear) {
        notPrinted.push(d);
        continue;
      }
      failed.push({
        constraint: isActive(d)
          ? "the active ingredient in the QQ formula must appear on the artwork"
          : "an excipient that requires a specific labelling instruction must appear on the artwork",
        ingredient: d.display_name,
        function: d.function,
        why: isActive(d)
          ? "listed as the active in the QQ formula"
          : "named in the EU excipient-labelling annex",
      });
      continue;
    }
    if (!d.label_claim) continue;
    const hit = artIng.find((a) => a.name === d.name);
    if (!hit) continue;
    // Deliberately NOT mass-unit-converted ("1 g" == "1000 mg" is true as a
    // quantity but the query asks to grade UNITS too, and the two sides
    // disagreeing on which unit to print is itself a real labelling defect --
    // confirmed with the user 2026-10-01: "if the qq says 1g and artwork says
    // 1000mg then its wrong, fail." A prior version of this check converted
    // both sides to mg before comparing specifically to let that case pass;
    // that was wrong and is reverted here to a strict same-number, same-unit
    // compare (case-insensitive on the unit only).
    const mismatch =
      parseFloat(String(hit.qty).replace(",", ".")) !==
        parseFloat(String(d.label_claim).replace(",", ".")) ||
      (d.label_claim_unit &&
        hit.unit &&
        String(d.label_claim_unit).toLowerCase() !== String(hit.unit).toLowerCase());
    if (mismatch)
      failed.push({
        constraint: "ingredient quantity (and unit) must match the QQ formula",
        ingredient: d.display_name,
        document: d.label_claim + (d.label_claim_unit ? " " + d.label_claim_unit : ""),
        artwork: hit.qty + " " + hit.unit,
      });
  }

  // Sequence: the query also asks whether ingredients are printed in the same
  // order the QQ formula lists them. Judged over the ingredients that
  // actually matched on the artwork -- an ingredient missing entirely is
  // already reported above as a presence defect, not a sequence one.
  const matchedPositions = matched
    .map((d) => ({ name: d.display_name, pos: artworkAllText.indexOf(d.name) }))
    .filter((x) => x.pos >= 0);
  let sequenceOk = null;
  if (matchedPositions.length >= 2) {
    sequenceOk = matchedPositions.every(
      (x, i) => i === 0 || x.pos >= matchedPositions[i - 1].pos,
    );
    if (!sequenceOk)
      failed.push({
        constraint:
          "ingredients must appear on the artwork in the same sequence as the QQ formula",
        document: matchedPositions.map((x) => x.name).join(" -> "),
        artwork: [...matchedPositions]
          .sort((a, b) => a.pos - b.pos)
          .map((x) => x.name)
          .join(" -> "),
      });
  }

  return makeResult(
    ruleId,
    {
      qqf_ingredients: docIng.map((d) => ({
        name: d.display_name,
        label_claim: d.label_claim,
        label_claim_unit: d.label_claim_unit,
        function: d.function,
      })),
      artwork_ingredients: artIng,
      matched_count: matched.length,
      of: docIng.length,
      qqf_source: qqfSrc.origin,
      qqf_language: qqfSrc.language,
      excipients_not_printed: notPrinted.map((d) => d.display_name),
      excipient_summary_on_artwork: hasExcipientSummary,
      sequence_checked: matchedPositions.length >= 2,
      sequence_matches: sequenceOk,
    },
    failed,
    {
      note:
        "Compared against " +
        qqfSrc.origin +
        " (" +
        (qqfSrc.language === "es" ? "Spanish" : "English") +
        "). " +
        (notPrinted.length
          ? notPrinted.length +
            " excipient(s) in the QQ formula are not printed individually (" +
            notPrinted.map((d) => d.display_name).join(", ") +
            ")" +
            (hasExcipientSummary
              ? ', which is expected -- the artwork summarises them as "Excipientes c.s.p." and none of them ' +
                "carries an EU labelling instruction. Not reported as defects."
              : '. The artwork carries no "Excipientes c.s.p." summary either, so this is worth a look, ' +
                "though the rule only requires actives and excipients with a labelling instruction.")
          : "Every ingredient in the QQ formula appears on the artwork."),
    },
  );
}

// -- 1-23: route of administration and dosage form ---------------------------
function check1_23(corpus, webhook) {
  // Joined with a NEWLINE, not a space -- the match's own [^.\n]{0,N} only
  // stops at a period or a newline, and a legitimate block routinely ends
  // with neither (e.g. a trade-name/dosage block's last line reads "...Para
  // uso oral" with no trailing punctuation at all, since it is not a full
  // sentence). Joining with a space let the match run straight past that
  // block's own end into whatever the NEXT block on the page happened to
  // be. Confirmed 2026-09-25 on a real execution (Metronidazol #####,
  // [[PLACEHOLDER: SOP wording]]): this matched "Para uso oral Composici..." bleeding into
  // the composition block that just happened to sit next on the page, and
  // on the same artwork's Outer Carton page a similar bleed pulled
  // "Almacenamiento: Conservar..." in after "Via de administracion: Oral."
  // A newline is a hard stop the character class already respects, so this
  // needs no other change to the pattern itself.
  //
  // "Via de administracion: " used to go straight to "[^.\n]{0,30}", a
  // character class that EXCLUDES periods -- fine for "...: Oral." (stops
  // cleanly before the sentence period) but wrong for an abbreviation like
  // "I.M./I.V." that carries periods OF ITS OWN: the class stops at the
  // very first one, one character in, giving "Via de administracion: I"
  // instead of the whole abbreviation. Root-caused 2026-10-01 against
  // execution ##### (Ceftriaxona 1g, [[PLACEHOLDER: SOP wording]]) -- the same bug fixed
  // the same day in Prepare_AI_Audit_node.js's routeOnArtwork, which this
  // regex had drifted out of sync with (that file's ROUTE_WORD already
  // modelled i.m./i.v. forms; this one never did). ROUTE_WORD_1_23 below is
  // tried FIRST, right after the label, so a recognised abbreviation is
  // captured whole; the old capped, period-excluding class is kept only as
  // a fallback for route wording that is not one of the twelve SOP 3.3
  // words. The "para uso" alternative is also widened to the same word
  // list -- it previously had no i.m./i.v./otico/inhalacion/transdermico/
  // vaginal/rectal forms, so an injectable's "Para uso I.M./I.V." could be
  // missed here entirely, before the truncation bug was even reached.
  const ROUTE_WORD_1_23 =
    "(?:oral|t[oó]pico|oft[aá]lmico|[oó]tico|nasal|por\\s+inhalaci[oó]n|transd[eé]rmico|vaginal|rectal|parenteral|externo|i\\.?\\s*m\\.?(?:\\s*\\/\\s*i\\.?\\s*v\\.?)?|i\\.?\\s*v\\.?)";
  const routeM = corpus.blockTexts
    .map((b) => squash(b.text))
    .join("\n")
    .match(
      new RegExp(
        "(v[ií]a de administraci[oó]n\\s*:?\\s*(?:" +
          ROUTE_WORD_1_23 +
          "|[^.\\n]{0,30})|para uso (?:" +
          ROUTE_WORD_1_23 +
          ")[^.\\n]{0,10})",
        "i",
      ),
    );
  const route = routeM ? squash(routeM[0]) : null;
  const form = String(webhook.dosage_form || "").trim() || null;
  if (!route)
    return {
      rule_id: "1-23",
      query_text: LIVE_QUERY_TEXT["1-23"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No route-of-administration statement found on this component.",
    };
  const oralRoute = /oral/i.test(route),
    parenteralForm = /inject|parenteral|vial|ampoule/i.test(form || "");
  const topicalRoute = /t[oó]pic|extern/i.test(route),
    oralForm = /tablet|capsul|tableta|c[aá]psula|syrup|jarabe/i.test(
      form || "",
    );

  // Both values are shown as their own rows, then the compatibility test that
  // uses them. "Pharmacologically invalid" is a clinical judgement no
  // measurement can make, so only a flat contradiction is graded.
  const r = evidenceRecorder();
  r.add(
    "the route of administration printed on the artwork",
    {
      value: null,
      ...SRC.none(
        "The route is read from the artwork; there is no separate approved value to compare it against.",
      ),
    },
    {
      value: route,
      measured_against: "the joined block text of this component",
    },
    "not_checked",
  );
  r.add(
    "the dosage form on the Art Creation record",
    { value: null, ...SRC.webhook("dosage_form") },
    {
      value: form || "not supplied",
      measured_against: "the record field, reported for comparison",
    },
    form ? "not_checked" : "no_reference_data",
  );
  r.check(
    "the route and the dosage form are not contradictory",
    {
      value:
        "no contradiction between an oral route and a parenteral form, or a topical route and an oral form",
      ...SRC.query("1-23"),
    },
    {
      value:
        'route "' +
        route +
        '" with dosage form "' +
        (form || "not supplied") +
        '"',
      measured_against: "the two values above",
    },
    !((oralRoute && parenteralForm) || (topicalRoute && oralForm)),
  );

  return evResult(
    "1-23",
    r,
    { route_on_artwork: route, dosage_form_from_webhook: form },
    {
      note:
        "Pharmacological validity is a clinical judgement; only a direct route/form contradiction is " +
        "graded here. Both values are reported above for review.",
    },
  );
}

// An Insert is ONE component printed across two pages, so a component-level
// element that is absent from this page is not a defect if it appears on
// another page of the same component. #####'s manufacturer address is on
// insert page 4 and nothing but the leaflet body is on page 3 -- graded per
// page that read as a missing address on every insert first page.
//
// Populated by the page loop before grading; empty for single-page components.
let SIBLING_PAGES = [];
let SIBLING_SPANS = [];
let IS_LAST_PAGE_OF_COMPONENT = true;

function presentOnSibling(re) {
  return SIBLING_PAGES.find((sp) => re.test(sp.text)) || null;
}

// Whole ARTWORK, every component type, joined -- distinct from SIBLING_PAGES
// above, which only covers pages of the SAME component (other Insert pages).
// The prescription statement (item 7) legitimately lives on only ONE
// component type -- confirmed against a real execution, printed on the Outer
// Carton only, absent from Foil/Insert -- so "the statement must be present
// somewhere" is graded once across every page, while "must NOT be present"
// is still graded per page (an OTC product printing it anywhere is wrong,
// wherever that is). Populated by the page loop before grading.
let ARTWORK_HAS_PRESCRIPTION_STATEMENT = false;

// -- 1-26: manufacturer address, character-for-character ---------------------
function check1_26(corpus, els) {
  // HARD-CODED (owner ruling 2026-11-04): the manufacturer address is fixed text,
  // printed on three lines on the insert --
  //   Fabricado en la India por:
  //   ExamplePharma Ltd.
  //   India; Para: ExampleDistributor, India
  // It no longer depends on the query wording. Line breaks and column wraps are
  // squashed to single spaces before comparing. An English artwork translates
  // only the first line ("Manufactured in India by:"); either form passes.
  const required = squash(SOP_LEGENDS.manufacturer.es);
  const requiredAlt = squash(SOP_LEGENDS.manufacturer.en);
  // Read the address out of the column it is printed in. The PDF block that
  // contains it is 41mm wide and also holds the NEXT column, so the block text
  // splices a storage sentence through the middle of the address.
  const cols = (corpus.columnBlocks || []).filter((c) =>
    /fabricado en la india|ExamplePharma pharmaceuticals/i.test(c.text),
  );
  // No length cap -- a reviewer checking a mismatch needs the FULL printed
  // text, not a clipped guess. A cap here once truncated the very address
  // being compared (see printedAddress's own comment).
  const onArtwork = cols.map((c) => ({
    panel: c.panel,
    column: c.column + " of " + c.of_columns,
    paragraph: c.paragraph + " of " + c.of_paragraphs,
    rotation_deg: c.rotation_deg,
    text: squash(c.text),
  }));
  const hit = {
    found: cols.some((c) =>
      [required, requiredAlt].some((rq) =>
        foldDegree(squash(c.text)).includes(foldDegree(rq)),
      ),
    ),
  };
  if (!hit.found) {
    const f = findLiteral(corpus, required);
    const fAlt = findLiteral(corpus, requiredAlt);
    if (f.found || fAlt.found) hit.found = true;
  }
  // A page whose text layer is printed twice on top of itself (AC0000's re-uploaded insert) makes the two copies of
  // the three address lines interleave in the block text, so the address "reads wrong" although it is printed
  // correctly. That defect is reported once, by the duplicated-text rule; here the address is looked up among the
  // elements with exact duplicates removed.
  if (!hit.found && Array.isArray(els) && els.length) {
    const seen = new Set();
    const uniq = new Set();
    for (const e of els) {
      const t = squash(e.text);
      const k = t + "|" + (e.bbox_mm || []).map((v) => Math.round(v * 5) / 5).join(",") + "|" + (Number(e.rotation_deg) || 0);
      if (seen.has(k)) continue;
      seen.add(k);
      uniq.add(t);
    }
    const lines = ["Fabricado en la India por:", "ExamplePharma Ltd.", "India; Para: ExampleDistributor, India"];
    if (lines.every((l) => uniq.has(l)) && uniq.size < els.length) hit.found = true;
  }
  if (!hit.found && !cols.length) {
    // Loose, same as the `cols` detection above -- this only decides WHICH
    // page the address administratively belongs to, not whether it is
    // correct. A strict "Fabricado en la India por" here missed a real case
    // (execution #####): the sibling page's actual wording drops "la"
    // ("Fabricado en India por"), a genuine artwork defect that IS caught
    // and failed where the address actually lives -- but the strict regex
    // then also could not recognise that THIS page's blank is legitimate,
    // so Insert Page 1 additionally failed for a defect that belongs
    // entirely to Insert Page 2 and was already reported there once.
    const sib = presentOnSibling(/fabricado en (la )?india|ExamplePharma pharmaceuticals/i);
    if (sib)
      return {
        rule_id: "1-26",
        query_text: LIVE_QUERY_TEXT["1-26"] || null,
        verdict: "not_applicable",
        failed_constraints: [],
        found: { required_address: required, printed_on: sib.label },
        note:
          "This page carries no manufacturer address, but it is one page of a " +
          "multi-page component and the address is printed on " +
          sib.label +
          ", where it is graded.",
      };
  }
  // The match, then every column the address text was read out of -- the block
  // that holds it is 41 mm wide and also carries the next column, so showing
  // which paragraph of which column was searched is what makes a miss
  // diagnosable rather than just reported.
  // When it does not match, show what IS printed instead of just saying so --
  // "not found on this component" reads as "there is nothing here to look
  // at", when a near-miss (or the genuine defect itself, e.g. "Fabricado en
  // India" missing "la") is sitting right there in `onArtwork`. Confirmed
  // 2026-09-24, execution ##### (Amlodipina Besilato #####): the report's
  // headline row said "not found on this component" while the very next
  // evidence row showed the real printed text ending "...Fabricado en
  // India" -- correct as a secondary row, but the primary finding hid the
  // one fact a reviewer needs first. Sliced from the "Fabricado" anchor so a
  // 41 mm-wide column block that also carries the next column's storage
  // sentence (see this function's own comment above) does not dump that
  // whole splice into the headline value.
  // Anchored in the FULL column text, sliced from "Fabricado" onward but with
  // NO end cap -- a length cap here once truncated the very address being
  // compared. Confirmed 2026-09-24 (execution #####, Metformin #####):
  // a 220-char cap on the block, then a 160-char cap from the anchor, both in
  // turn cut the headline value to "...India, Para: Rhy" while the real
  // printed text continues "...ExampleDistributor, India" just past each boundary.
  // There is no scope for truncation in a character-for-character match --
  // the reviewer needs every character that was actually compared.
  const printedAddress = () => {
    for (const c of cols) {
      const full = squash(c.text);
      const idx = full.search(/fabricado/i);
      if (idx !== -1) return full.slice(idx);
    }
    return onArtwork.length ? onArtwork[0].text : null;
  };
  const r = evidenceRecorder();
  r.check(
    "the manufacturer address appears exactly as the SOP fixes it",
    { value: required, ...SRC.sop("2.6.3", "fixed manufacturer address (hard-coded, owner ruling 2026-11-04); English artwork translates only the first line") },
    {
      value: hit.found
        ? required
        : printedAddress() || "not found on this component",
      panel: onArtwork.length ? onArtwork[0].panel : null,
      measured_against: onArtwork.length
        ? onArtwork.length + " column block(s) carrying manufacturer text"
        : "the whole component, searched in reading order",
    },
    hit.found,
  );
  onArtwork.forEach((c, i) => {
    r.add(
      "address text, source " +
        (i + 1) +
        " of " +
        onArtwork.length +
        " (panel " +
        c.panel +
        ", column " +
        c.column +
        ", paragraph " +
        c.paragraph +
        ")",
      { value: null, ...SRC.artwork("the column this address is printed in") },
      {
        value: c.text,
        panel: c.panel,
        measured_against: "rotation " + c.rotation_deg + " degrees",
      },
      "not_checked",
    );
  });

  return evResult("1-26", r, {
    required_address: required,
    address_on_artwork: onArtwork,
    match: hit.found,
  });
}

// -- 1-27: registration numbers against the regulatory report ----------------
// -- 1-49: Dominican Republic registration, foil only ------------------------
//
// Added to the query set 2026-09-04, replacing 1-27 on the Foil (1-20, 1-27 and
// 1-29 were all removed from Foil at the same time). Same bidirectional
// comparison as 1-27, scoped to one country by the query's own closing line:
// "True only for registration in Dominican Republic."
const DOMINICAN =
  /^(Rep\.?\s*Dom\.?|Rep[uú]blica\s+Dominicana|Dominican\s+Republic)/i;
const check1_49 = (els, webhook) =>
  check1_27(els, webhook, { rule_id: "1-49", only_country: DOMINICAN });

function check1_27(els, webhook, opts) {
  // Shared by 1-27 and 1-49. They ask the SAME question -- bidirectional
  // artwork-vs-regulatory-report matching -- but over different scopes:
  //   1-27  every country, on carton / label / tube / sachet
  //   1-49  Dominican Republic ONLY, on foil ("True only for registration in
  //         Dominican Republic")
  // Duplicating the comparison would mean fixing every future bug twice.
  const RID = (opts && opts.rule_id) || "1-27";
  const ONLY = opts && opts.only_country ? opts.only_country : null;
  const inScope = (name) => !ONLY || ONLY.test(String(name || ""));

  // The artwork always abbreviates this one country as "Rep. Dom.", while the
  // regulatory report (webhook.drc_registrations[].drc_country) always spells
  // it out as "Dominican Republic" -- confirmed 2026-09-16 against a real
  // execution where both sides printed the SAME number (RM0000-0000) for the
  // same country and 1-49 still failed both directions, because normLabel()
  // only strips punctuation/case and "repdom" != "dominicanrepublic". Every
  // other country is spelled the same way on both sides, so this alias is
  // scoped to the one country actually known to differ rather than a general
  // fuzzy match that could paper over a genuinely different country name.
  const countryKey = (name) => {
    const s = String(name || "").trim();
    if (/^rep\.?\s*dom\.?$/i.test(s) || /^rep[uú]blica\s+dominicana$/i.test(s))
      return "dominicanrepublic";
    return normLabel(s);
  };

  const report = Array.isArray(webhook.drc_registrations)
    ? webhook.drc_registrations
    : [];
  // Country -> number as printed on the artwork.
  const COUNTRY =
    /^(Guatemala|Honduras|El Salvador|Nicaragua|Rep\.?\s?Dom\.?|Panama|Panam[áa]|Costa Rica|Bolivia|Venezuela)\s*:?\s*(.*)$/i;
  // Some countries print their colon-and-number as a SEPARATE span on the
  // same line -- "Honduras " with no colon, then ": HN-M-0000-0000 " right
  // beside it -- the same layout already fixed for query 1-45/1-46's colon
  // detection (colonOf), but this bidirectional check reads each element's
  // own text in isolation and never looks beside it. Confirmed 2026-09-16
  // against a real execution where Honduras's own number was printed in
  // plain sight, on the same line, one span over, and was reported as "not
  // printed on this component" because that text never reached this element.
  // Max horizontal gap (mm) between a label span and its value span to be
  // considered "right beside it" rather than "elsewhere on a busy panel" --
  // confirmed 2026-09-23, execution ##### (Amlodipine #####): the genuinely
  // adjacent gaps measured ~0.12mm, while the unrelated-copy false match this
  // guard originally protected against was on a different part of the panel.
  const SAME_LINE_MAX_GAP_MM = 3;
  const sameLineValueOf = (e) => {
    if (!e.bbox_mm) return null;
    // The "line" the value must sit on follows the label's own rotation: for text at 0 or 180
    // degrees it is a horizontal line (same y band, gap measured along x); for 90 or 270 it is a
    // vertical line (same x band, gap measured along y). Nothing above/below (or left/right) of
    // that single line is considered.
    const rot = (((Number(e.rotation_deg) || 0) % 360) + 360) % 360;
    const vertical = (rot > 45 && rot < 135) || (rot > 225 && rot < 315);
    const ALONG = (b) => (vertical ? [b[1], b[3]] : [b[0], b[2]]);
    const CROSS = (b) => (vertical ? [b[0], b[2]] : [b[1], b[3]]);
    const [ea0, ea1] = ALONG(e.bbox_mm);
    const [ec0, ec1] = CROSS(e.bbox_mm);
    const midY = (ec0 + ec1) / 2;
    // Reading order: a value follows its label, to the right of upright (0) text and to the left of
    // upside-down (180) text. For 90/270 the extractor's sign convention is not pinned down, so
    // no side is preferred there. A value on the reading-order side beats a nearer one on the other
    // side (a storage sentence in the next column to the left of an upright label).
    const wantAfter = !vertical && (rot <= 45 || rot >= 315);
    const wantBefore = !vertical && rot > 135 && rot < 225;
    let best = null;
    let bestGap = Infinity;
    let bestProper = false;
    for (const other of els) {
      if (other === e || !other.bbox_mm || other.panel !== e.panel) continue;
      // A span that is ONLY a colon is punctuation, never the value. When the colon is its
      // own span ("El Salvador " + ":  " + "F000000000000", AC0000 execution #####) it
      // overlaps the label (gap 0) and used to win over the number (gap 0.57 mm), so a
      // printed number read as left blank. Skip it and take the number beside it.
      if (/^\s*:?\s*$/.test(String(other.text || ""))) continue;
      const [oa0, oa1] = ALONG(other.bbox_mm);
      const [oc0, oc1] = CROSS(other.bbox_mm);
      if (midY < oc0 - 0.5 || midY > oc1 + 0.5) continue;
      // The value must be centred on THIS label's line. On a small label the
      // lines are about one box-height apart (1.03 mm pitch, 1.06 mm boxes), so
      // the label on the next line passed the band above, overlapped the label in
      // x (gap 0) and was picked over the real ": PF-00000" -- every country read
      // blank (execution #####, AC0000 sticker).
      const dy = Math.abs(midY - (oc0 + oc1) / 2);
      if (dy > Math.max(0.3, 0.4 * Math.min(ec1 - ec0, oc1 - oc0))) continue;
      // A repeating foil strip prints the same legend both right-side-up and
      // mirrored/inverted, which flips the label/value reading order -- so
      // this looks both right (ox0 >= ex1) and left (ex0 >= ox1) of the
      // label, not only rightward, and keeps whichever gap is smallest.
      //
      // A slight x-overlap between the two spans is still "touching", not
      // "elsewhere" -- confirmed 2026-09-25, execution ##### (Azithromycin
      // #####): "Guatemala " (label, own x1 114.47) and ": PF-00000" (colon
      // + value combined in one span, own x0 114.08) overlap by 0.39mm, most
      // likely kerning/rendering on the label's trailing space, and this
      // used to `continue` past them as neither clearly left nor right,
      // reporting a genuinely-printed number as "left blank". Guatemala and
      // El Salvador failed this way on the same artwork while Honduras (a
      // combined single span) and Nicaragua (genuinely blank) both resolved
      // correctly -- the failure was specific to this split-with-overlap
      // layout. An overlap is treated as touching (gap 0), not rejected.
      let gap;
      if (oa0 >= ea1) gap = oa0 - ea1;
      else if (ea0 >= oa1) gap = ea0 - oa1;
      else gap = 0;
      const proper = (wantAfter && oa0 >= ea1 - 0.5) || (wantBefore && oa1 <= ea0 + 0.5) || (!wantAfter && !wantBefore);
      if ((proper && !bestProper) || (proper === bestProper && gap < bestGap)) {
        best = other;
        bestGap = gap;
        bestProper = proper;
      }
    }
    // A value span that STARTS with a colon belongs to a label on its line even
    // when the gap is wider: where the colons are tab-aligned the gap is the
    // difference in label width. AC0000's carton prints "Rep. Dom. " (ends
    // 158.7 mm) with ": RM0000-0000" at 161.7 mm -- exactly 3.0 mm -- and
    // "Honduras " at 158.2 (3.5 mm), so the number was reported as left blank
    // (execution #####). Colon-led spans may sit up to 8 mm away.
    const limit = best && /^\s*:/.test(String(best.text || "")) ? 8 : SAME_LINE_MAX_GAP_MM;
    return bestGap <= limit ? best : null;
  };
  const artwork = [];
  for (const e of els) {
    const m = String(e.text || "")
      .trim()
      .match(COUNTRY);
    if (m && inScope(m[1])) {
      let number = (m[2] || "").trim() || null;
      // Search beside the label whenever its own text captured no number --
      // both "Honduras " with no colon at all (Form B, split across spans)
      // and "Rep. Dom.:" whose own colon has nothing after it in that same
      // span because the value is a separate adjacent span (confirmed
      // 2026-09-23, execution #####, Amlodipine ##### ALBL Foil: the artwork
      // prints "Rep. Dom.:RM0000-0000" as two touching spans and this used
      // to be reported as blank because the label's own text already had a
      // colon). sameLineValueOf's own tight max-gap check is what still
      // permits a genuinely blank country -- e.g. "Panama :" with nothing
      // printed beside it -- to keep resolving to blank rather than picking
      // up unrelated nearby copy on a busy panel. That guard was still not
      // tight enough: confirmed 2026-10-23 against a real execution
      // (Piperacillin + Tazobactam #####, [[PLACEHOLDER: SOP wording]]) where "Panama     :"
      // sits only ~2mm from an unrelated wrapped sentence fragment ("para
      // solucion inyectable", a continuation of the dosage-form claim text
      // on the line beside it, not a registration value at all) -- within
      // gap, within y-band, genuinely nothing to do with Panama, and it was
      // reported as Panama's own printed number. Every real registration
      // number in this data (PF-00000, HN-M-0000-0000, RM0000-0000, ...)
      // contains at least one digit; ordinary prose never does, so that is
      // now required of a same-line candidate before it is accepted as a
      // number -- it still resolves to blank, not to whatever nearby text
      // happens to fit the gap, when nothing digit-bearing is actually there.
      if (!number) {
        const nearby = sameLineValueOf(e);
        let nt = nearby
          ? String(nearby.text || "").trim().replace(/^:\s*/, "").trim()
          : "";
        // A registration number can be split across text runs right after a hyphen: AC0000's
        // carton prints "Rep. Dom. : " + "RM0000-" + "0000", three runs on one line, and only
        // "RM0000-" was read, so the number was reported as not matching RM0000-0000. While the
        // value so far ends in a hyphen, continue with the run that follows it on the same line.
        {
          let cur = nearby;
          const used = new Set([e, nearby]);
          for (let hop = 0; cur && /[-–]$/.test(nt) && hop < 3; hop++) {
            const nx = sameLineValueOf(cur);
            if (!nx || used.has(nx)) break;
            used.add(nx);
            const t2 = String(nx.text || "").trim();
            if (!t2 || /^:/.test(t2)) break;
            nt = (nt + t2).replace(/\s+/g, "");
            cur = nx;
          }
        }
        // A registration number is a code, not a sentence (PF-00000, HN-M-0000-0000, RM0000-0000,
        // F000000000000). Prose that merely contains a digit is not one: AC0000's carton prints
        // "Rep. Dom. :" with nothing after it, and the storage sentence "...seco a menos de 30°C.
        // Protéjase de la luz." sits just to its left, so it was read as Rep. Dom.'s number and the
        // blank (allowed for an unregistered country) was failed. At most two tokens, each made of
        // letters/digits/. / -, with at least one digit.
        const toks = nt ? nt.split(/\s+/) : [];
        const looksLikeCode =
          toks.length > 0 &&
          toks.length <= 2 &&
          toks.every((t) => /^[A-Za-z0-9][A-Za-z0-9.\/\-]*$/.test(t));
        number = nt && /\d/.test(nt) && looksLikeCode ? nt : null;
      }
      artwork.push({
        country: m[1].trim(),
        number,
        panel: e.panel,
      });
    }
  }
  if (!artwork.length)
    return {
      rule_id: RID,
      query_text: LIVE_QUERY_TEXT[RID] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: ONLY
        ? "No Dominican Republic registration line on this component, so there is nothing to compare."
        : "No registration block on this component.",
    };
  const reportPairs = [];
  for (const r of report)
    for (const rec of r.registration_records || [])
      if (inScope(r.drc_country))
        reportPairs.push({
          country: r.drc_country,
          number: String(rec.registration_number || rec.name || "").trim(),
        });

  const failed = [];
  // Nothing printed anywhere -- no claim was made, so there is none to verify.
  const noNumbersPrinted = artwork.every((a) => !a.number);
  // artwork -> report, only where the artwork actually prints a number. The
  // query says blank entries are permitted for countries not yet registered.
  const withNumbers = artwork.filter((a) => a.number);
  if (reportPairs.length) {
    for (const a of withNumbers)
      if (
        !reportPairs.some(
          (r) =>
            countryKey(r.country) === countryKey(a.country) &&
            r.number === a.number,
        )
      )
        failed.push({
          constraint:
            "artwork registration number must exist in the regulatory report",
          direction: "artwork->report",
          country: a.country,
          artwork_number: a.number,
        });
    for (const r of reportPairs)
      if (
        !artwork.some(
          (a) =>
            countryKey(a.country) === countryKey(r.country) &&
            a.number === r.number,
        )
      )
        failed.push({
          constraint: "regulatory report entry must appear on the artwork",
          direction: "report->artwork",
          country: r.country,
          report_number: r.number,
        });
  }
  // A row per country printed on the artwork, and a row per entry in the
  // regulatory report -- both directions, every entry, so a reader can see the
  // whole comparison rather than only the mismatches.
  const r = evidenceRecorder();
  const recSrc = SRC.webhook("drc_registrations");
  for (const a of artwork) {
    if (!a.number) {
      // The query permits a blank entry for a country not yet registered.
      r.add(
        a.country + " - registration number printed on the artwork",
        { value: null, ...SRC.query(RID) },
        {
          value: "left blank",
          panel: a.panel,
          measured_against:
            "the query permits a blank entry for a country that is not yet registered",
        },
        "not_checked",
      );
      continue;
    }
    if (!reportPairs.length) {
      r.add(
        a.country + " - registration number printed on the artwork",
        {
          value: null,
          ...SRC.none(
            "The regulatory report carries no approved number for this country in this run.",
          ),
        },
        { value: a.number, panel: a.panel },
        "no_reference_data",
      );
      continue;
    }
    const hit = reportPairs.find(
      (p) =>
        countryKey(p.country) === countryKey(a.country) && p.number === a.number,
    );
    r.check(
      a.country +
        " - the printed registration number exists in the regulatory report",
      {
        value:
          reportPairs
            .filter((p) => countryKey(p.country) === countryKey(a.country))
            .map((p) => p.number)
            .join(" / ") || "no entry for this country",
        ...recSrc,
      },
      {
        value: a.number,
        panel: a.panel,
        measured_against:
          "the " + reportPairs.length + " approved entry/entries in the report",
      },
      !!hit,
    );
  }
  for (const p of reportPairs) {
    const onArt = artwork.some(
      (a) =>
        countryKey(a.country) === countryKey(p.country) && a.number === p.number,
    );
    r.check(
      p.country + " - the approved registration number appears on the artwork",
      { value: p.number, ...recSrc },
      {
        value: onArt ? p.number : "not printed on this component",
        measured_against:
          "the " +
          artwork.length +
          " country entry/entries printed on the artwork",
      },
      onArt,
    );
  }

  return {
    rule_id: RID,
    query_text: LIVE_QUERY_TEXT[RID] || null,
    verdict: reportPairs.length
      ? failed.length
        ? "fail"
        : "pass"
      : noNumbersPrinted
        ? "pass"
        : "no_reference_data",
    evidence: r.evidence,
    evidence_summary: r.summary(),
    evidence_source: "native",
    ...(reportPairs.length ? {} : { no_number_to_verify: noNumbersPrinted }),
    failed_constraints: failed,
    found: {
      artwork_pairs: artwork,
      report_countries: report.map((r) => r.drc_country),
      report_pairs: reportPairs,
      artwork_entries_left_blank: artwork
        .filter((a) => !a.number)
        .map((a) => a.country),
    },
    ...(reportPairs.length || noNumbersPrinted
      ? {}
      : {
          note:
            "No data found from webhook: drc_registrations lists " +
            report.length +
            " countries but every one has registration_found=false and no registration_records, " +
            "so there are no approved numbers to compare against. Country coverage is reported above.",
        }),
    ...(!reportPairs.length && noNumbersPrinted
      ? {
          note:
            "The regulatory report carries no approved registration number for this product, " +
            "and the artwork prints none either -- all " +
            artwork.length +
            " country entries are left blank. Nothing is claimed, so nothing is unverified.",
        }
      : {}),
  };
}

// -- 1-28 / 1-30: gated on a CRM flag that the webhook does not carry --------
function checkCrmGated(ruleId, whichFlag) {
  return noData(
    ruleId,
    "the webhook carries no " +
      whichFlag +
      " flag, so this rule cannot be gated on or off.",
  );
}

// -- 1-30: dilution terms, gated on a CRM flag that does not exist ------------
//
// The rule only bites "If CRM indicates API is diluted", and no such field is
// sent. Searching for the terms anyway would be worse than not checking: the
// query FAILS on their presence, so a product that legitimately says "diluido"
// would be flagged as a defect on no authority at all.
//
// Held as INCONCLUSIVE by decision, not left as an unnoticed gap -- the terms
// found are still listed so a reviewer can settle it by eye in one glance.
function check1_30(corpus) {
  const TERMS =
    /\b(diluted|diluido|diluida|diluci[oó]n|dilution|triturated|triturado)\b|\b1\s*:\s*\d+\b/gi;
  const hits = [];
  for (const b of corpus.blockTexts) {
    let m;
    TERMS.lastIndex = 0;
    const t = String(b.text || "");
    while ((m = TERMS.exec(t)))
      hits.push({ panel: b.panel, term: squash(m[0]) });
  }
  return {
    rule_id: "1-30",
    query_text: LIVE_QUERY_TEXT["1-30"] || null,
    verdict: "no_reference_data",
    failed_constraints: [],
    found: { dilution_terms_found: hits, api_diluted_flag: null },
    note:
      "INCONCLUSIVE by decision. This rule applies only when the CRM marks the API as diluted, and the record " +
      "carries no such flag, so it is neither passed nor failed. " +
      (hits.length
        ? "For reference, " +
          hits.length +
          " dilution-related term(s) appear on this component: " +
          hits.map((h) => '"' + h.term + '" on panel ' + h.panel).join("; ") +
          ". These are NOT reported as defects."
        : "No dilution-related terms appear on this component, so the question is moot either way."),
  };
}

// -- 1-33: the trade name block must have all four elements ------------------
function check1_33(els, bodySize, singleInstance = false) {
  const parts = tradeNameParts(els, bodySize);
  const { saltHolder, claimForm, anchors } = parts;
  if (NONINSERT_QA_SCOPE && !singleInstance && anchors.length) {
    const instances = anchors.map((anchor, i) => {
      const group = [...(parts.saltHolderGroups[i] || []), ...(parts.claimFormGroups[i] || [])];
      const result = check1_33(group, bodySize, true);
      return { instance: i + 1, panel: anchor.panel, result };
    });
    const recorder = evidenceRecorder();
    for (const item of instances) {
      for (const e of item.result.evidence || []) {
        recorder.add("instance " + item.instance + " (panel " + item.panel + ") - " + e.constraint,
          e.expected, e.found, e.verdict);
      }
    }
    const first = instances[0].result.found || {};
    return evResult("1-33", recorder, {
      ...first, instance_count: instances.length,
      instances: instances.map(item => ({ instance: item.instance, panel: item.panel,
        verdict: item.result.verdict, ...(item.result.found || {}) }))
    });
  }
  if (!anchors.length)
    return {
      rule_id: "1-33",
      query_text: LIVE_QUERY_TEXT["1-33"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No trade-name element on this page.",
    };
  const salt = anchors[0].salt;
  const brand = /ExamplePharma/i.test(saltHolder.map((e) => e.text).join(" "))
    ? "ExamplePharma"
    : null;
  // Strength and dosage form normally follow the "ExamplePharma" span, but a label may print
  // them on the SAME line ("ExamplePharma 10 mg Tabletas" is one span), leaving claimForm
  // empty. Then the tail is whatever follows the word "ExamplePharma" inside the salt/holder
  // text (AC0000, execution #####).
  let tail = claimForm.map((e) => squash(e.text)).join(" ");
  if (!tail) {
    const holderText = saltHolder.map((e) => squash(e.text)).join(" ");
    const m = holderText.match(/ExamplePharma\s+(.+)$/i);
    if (m) tail = squash(m[1]);
  }
  const strengthM = tail.match(
    /([\d.,]+\s*(?:mg|g|mcg|\u00b5g|ml|iu|%)(?:\s*\/\s*[\d.,]+\s*(?:mg|g|ml))?)/i,
  );
  const strength = strengthM ? strengthM[1] : null;
  const form = strength
    ? squash(tail.replace(strength, "")) || null
    : tail || null;

  // One row per required element, so the report shows all four and which of
  // them was found -- not just a list of the missing ones.
  const ELEMENTS = [
    ["API / Salt Name", salt, "the largest trade-name span on this component"],
    ["Brand Name", brand, 'the word "ExamplePharma" within the trade-name block'],
    [
      "Strength",
      strength,
      "a number-and-unit expression in the text following the trade name",
    ],
    [
      "Dosage Form",
      form,
      "the remaining text following the trade name once the strength is removed",
    ],
  ];
  const r = evidenceRecorder();
  const panel = anchors[0].panel;
  for (const [label, value, how] of ELEMENTS) {
    r.check(
      "the trade name block contains its " + label,
      { value: "present", ...SRC.query("1-33") },
      {
        value: value == null ? "not found" : value,
        panel,
        measured_against: how,
      },
      !!value,
    );
  }

  const elements = {
    api_salt_name: salt || null,
    brand_name: brand,
    strength,
    dosage_form: form,
  };
  return evResult("1-33", r, {
    elements,
    found_count: Object.values(elements).filter(Boolean).length,
    of: 4,
    trade_name_panel: panel,
    trade_name_text: squash(
      [...saltHolder, ...claimForm]
        .filter((e) => e.panel === panel)
        .map((e) => e.text)
        .join(" "),
    ),
  });
}

// -- 1-34 / 1-35: compare against a reference string not supplied anywhere ---
function checkAgainstSopString(ruleId, what) {
  const lits = quotedLiterals(LIVE_QUERY_TEXT[ruleId]);
  if (!lits.length)
    return noData(
      ruleId,
      "the " +
        what +
        " is neither quoted in the query nor delivered by the webhook, " +
        "and the SOP document is not available to this node.",
    );
  return null; // a literal WAS supplied -- caller falls through to the string check
}

// -- 1-37: the Salt Name in the composition must be Title Case ---------------
function check1_37(corpus) {
  // The composition lists the salt on its own line before the quantity.
  const found = [];
  for (const b of corpus.elTexts) {
    const m = String(b.text).match(
      /^\s*([A-Za-z\u00c0-\u00ff][A-Za-z\u00c0-\u00ff ]{3,50}?)\s{2,}[\d.,]+\s*(mg|g|mcg|\u00b5g|ml|iu|%)\s*$/,
    );
    if (!m) continue;
    const name = squash(m[1]);
    found.push({
      panel: b.panel,
      salt_name: name,
      title_case: isTitleCase(name),
      line: squash(b.text).slice(0, 60),
    });
  }
  if (!found.length)
    return {
      rule_id: "1-37",
      query_text: LIVE_QUERY_TEXT["1-37"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No salt-name line with a quantity found in the composition.",
    };

  const r = evidenceRecorder();
  for (const f of found) {
    const offenders = f.salt_name
      .split(/\s+/)
      .filter(
        (w) =>
          !TC_CONNECTORS.has(w.toLowerCase()) &&
          !/^[A-Z\u00c0-\u00dd][a-z\u00e0-\u00ff0-9]*$/.test(w),
      );
    r.check(
      '"' + f.salt_name + '" (panel ' + f.panel + ") - capitalisation",
      { value: "Title Case on every word", ...SRC.query("1-37") },
      {
        value: f.salt_name,
        panel: f.panel,
        measured_against: f.title_case
          ? "every word begins with a capital (Spanish connectives excepted)"
          : "word(s) not in Title Case: " + offenders.join(", "),
      },
      f.title_case,
    );
  }
  return evResult("1-37", r, {
    salt_name_count: found.length,
    salt_names: found,
  });
}

// -- 1-42: conjunction joining multiple colours ------------------------------
function check1_42(corpus) {
  const colourHeading = NONINSERT_QA_SCOPE ? /Colou?r(?:es|s|antes?)?\s*:/i : /Colou?r\s*:/i;
  const decl = corpus.elTexts.filter((b) => colourHeading.test(b.text));
  if (!decl.length)
    return {
      rule_id: "1-42",
      query_text: LIVE_QUERY_TEXT["1-42"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No colour declaration on this component.",
    };
  const failed = [];
  const found = [];
  for (const b of decl) {
    const after = String(b.text).split(colourHeading)[1] || "";
    const hasComma = /,/.test(after);
    const conj = (after.match(/\b(y|and|e)\b/i) || [null])[0];
    const multiple = hasComma || !!conj;
    found.push({
      panel: b.panel,
      declaration: squash(b.text).slice(0, 70),
      multiple_colours: multiple,
      comma_present: hasComma,
      conjunction: conj,
    });
    if (!multiple) continue;
    // Spanish file: the joining word must be "y".
    if (conj && conj.toLowerCase() !== "y")
      failed.push({
        constraint: 'the Spanish conjunction must be "y"',
        panel: b.panel,
        found: conj,
      });
  }
  if (!found.some((f) => f.multiple_colours))
    return {
      rule_id: "1-42",
      query_text: LIVE_QUERY_TEXT["1-42"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "Only one colour is declared, so no conjunction applies.",
    };
  return makeResult("1-42", { declarations: found }, failed);
}

// -- 1-11: AC reference position and rotation --------------------------------
function check1_11(artwork) {
  const AC = /\bAC\s*\d+\s*V\.?\s*\d+/i;
  const board = artwork.artboard_bounds_mm;
  const hits = [];
  for (const c of artwork.components || [])
    for (const p of c.panels || [])
      for (const e of p.text_elements || [])
        if (AC.test(String(e.text || "")) && e.bbox_mm)
          hits.push({
            panel: `${p.grid_row}.${p.grid_col}`,
            text: squash(e.text),
            rotation_deg: (((e.rotation_deg || 0) % 360) + 360) % 360,
            x_mm: +e.bbox_mm[0].toFixed(2),
            y_mm: +e.bbox_mm[1].toFixed(2),
          });
  if (!hits.length)
    return {
      rule_id: "1-11",
      query_text: LIVE_QUERY_TEXT["1-11"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No AC reference text element on this component.",
    };

  // One row per AC reference instance, for each thing the rule asks about.
  const r = evidenceRecorder();
  const rightThird = board ? board[0] + (board[2] - board[0]) * 0.66 : null;
  for (const h of hits) {
    // Accepts 90 OR 270: the same "90 degrees counter-clockwise" requirement
    // on the Insert (SOP 2.6.3, auditInsert's own AC-reference rotation check)
    // already accepts both, because this extraction's rotation_deg sign is
    // not reliable enough to tell 90 CCW from 90 CW apart across every
    // producer of these PDFs -- confirmed 2026-09-16 against a real execution
    // where a correctly-rotated AC reference read 270 and failed against the
    // single value 90 alone. Grading only "sideways or not" and not the sign
    // matches the one other place in this file that checks this exact thing.
    r.check(
      '"' + h.text + '" (panel ' + h.panel + ") - rotation",
      {
        value: "90 degrees counter-clockwise (bottom-to-top)",
        ...SRC.query("1-11"),
      },
      {
        value: h.rotation_deg + " degrees",
        panel: h.panel,
        measured_against: "the rotation recorded for this text element",
      },
      h.rotation_deg === 90 || h.rotation_deg === 270,
    );

    if (rightThird == null) {
      r.add(
        '"' +
          h.text +
          '" (panel ' +
          h.panel +
          ") - placement on the right edge",
        {
          value: null,
          ...SRC.none(
            "Artboard bounds were not resolved for this page, so there is no right edge to measure from.",
          ),
        },
        { value: "x = " + h.x_mm + " mm from the page left", panel: h.panel },
        "not_checked",
      );
    } else {
      h.on_right_side_of_artboard = h.x_mm >= rightThird;
      // Reported, not graded: the artboard reference is derived from dieline
      // paths and is unconfirmed (same reason as 1-10).
      r.add(
        '"' +
          h.text +
          '" (panel ' +
          h.panel +
          ") - placement on the right edge",
        {
          value: "in the right third of the artboard",
          ...SRC.artwork("the dieline paths that define the artboard"),
        },
        {
          value:
            "x = " +
            h.x_mm +
            " mm, " +
            (h.on_right_side_of_artboard ? "inside" : "outside") +
            " the right third (which begins at " +
            rightThird.toFixed(2) +
            " mm)",
          panel: h.panel,
          measured_against:
            "the artboard spanning " +
            board[0].toFixed(2) +
            ".." +
            board[2].toFixed(2) +
            " mm",
        },
        "needs_review",
      );
    }
  }

  return evResult(
    "1-11",
    r,
    {
      instances: hits,
      instance_count: hits.length,
      artboard_bounds_mm: board || null,
    },
    {
      note:
        "Rotation is graded. Right-edge placement is reported for review only: the artboard " +
        "reference comes from dieline paths and is unconfirmed (see 1-10).",
    },
  );
}

// -- 1-18: English words in the Spanish file ---------------------------------
function check1_18() {
  return noData(
    "1-18",
    "detecting English-only words needs a Spanish dictionary, which this node does not have. " +
      "A word list or a language-detection step would have to be supplied.",
  );
}

// -- 4-2: an explicit container-volume statement must exist ------------------
function check4_2(corpus) {
  const hits = [];
  const failed = [];
  const re = /\b([\d.,]+)\s*(ml|ML|mL|Ml)\b/g;
  for (const b of corpus.elTexts) {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(b.text)))
      hits.push({ panel: b.panel, text: squash(m[0]), unit_casing: m[2] });
  }
  // A leaflet is printed on several pages (Insert Page 1 / Page 2) but states the container volume once ("Cada ampolla de 2 ml"):
  // the other pages of the same component count, otherwise Page 1 fails while Page 2 prints it (AC0000).
  let onSibling = null;
  if (!hits.length) {
    const sibRe = /\b([\d.,]+)\s*(ml)\b/i;
    const sib = (SIBLING_PAGES || []).find((s) => sibRe.test(String((s && s.text) || "")));
    if (sib) onSibling = { page: sib.label, text: squash(String(sib.text).match(sibRe)[0]) };
  }
  if (!hits.length && !onSibling)
    failed.push({
      constraint:
        'a container volume statement in the form "<number> ml" must be present',
      found: null,
    });
  for (const h of hits)
    if (h.unit_casing !== "ml")
      failed.push({
        constraint: 'the unit must be lowercase "ml"',
        panel: h.panel,
        found: h.unit_casing,
      });
  return makeResult("4-2", { volume_statements: hits, ...(onSibling ? { found_on_other_page_of_this_component: onSibling } : {}) }, failed);
}

// -- 4-1 / 5-1 / 6-1 / 7-1: the composition sentence must open exactly -------
// Each names its own required opening. 5-1 and 7-1 quote a fixed string; 4-1
// and 6-1 derive the volume from the container or the strength denominator.
function checkCompositionOpening(ruleId, corpus) {
  const lits = quotedLiterals(LIVE_QUERY_TEXT[ruleId])
    // A quoted string containing [placeholders] is a TEMPLATE, not a fixed
    // opening: "Cada [stated volume] contiene:" can never match literally.
    .filter(
      (l) => /^(Cada|Each)\b/i.test(l.literal) && !/[\[\]]/.test(l.literal),
    );
  const sentences = [];
  for (const b of corpus.elTexts) {
    const m = String(b.text).match(/\b(Cada|Each)\b[^:]{0,60}:/);
    if (m) sentences.push({ panel: b.panel, text: squash(m[0]) });
  }
  if (!sentences.length)
    return {
      rule_id: ruleId,
      query_text: LIVE_QUERY_TEXT[ruleId] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No composition opening sentence on this component.",
    };

  if (lits.length) {
    const required = lits[0].literal;
    const ok = sentences.some(
      (s) => s.text === required || s.text.startsWith(required),
    );
    return makeResult(
      ruleId,
      { required_opening: required, sentences_found: sentences },
      ok
        ? []
        : [
            {
              constraint: "the composition must open exactly with this text",
              required,
              found: sentences.map((s) => s.text),
            },
          ],
    );
  }

  // Derived-volume form: check the shape and report the derived value.
  const volumes = [];
  for (const b of corpus.elTexts) {
    const m = String(b.text).match(
      /([\d.,]+)\s*(?:mg|g|mcg)\s*\/\s*([\d.,]+)\s*ml\b/i,
    );
    if (m) volumes.push(m[2]);
  }
  const expectedVol = volumes.length ? volumes[0] : null;
  const failed = [];
  for (const s of sentences) {
    if (/\bML\b|\bmL\b|\bMl\b/.test(s.text))
      failed.push({
        constraint: 'the unit must be lowercase "ml"',
        panel: s.panel,
        found: s.text,
      });
    if (/\s+:/.test(s.text))
      failed.push({
        constraint: "no space is allowed before the colon",
        panel: s.panel,
        found: s.text,
      });
    if (expectedVol && /\bml\b/i.test(s.text) && !s.text.includes(expectedVol))
      failed.push({
        constraint: "the stated volume must match the strength denominator",
        panel: s.panel,
        expected_volume: expectedVol,
        found: s.text,
      });
  }
  return makeResult(
    ruleId,
    { sentences_found: sentences, derived_volume: expectedVol },
    failed,
  );
}

// A product needs reconstituting only when its OWN trade/generic name says
// so -- "Powder for Oral Suspension", "Powder for Oral Solution", "___ for
// Oral Suspension", or the Spanish "Polvo para..." equivalent. Query 6-4
// names this test itself; shared with the AI task's own gate in Prepare AI
// Audit (ruleAppliesToThisDosageForm) so both sides agree on the same fact.
const RECONSTITUTION_NAME_RE = /\bpowder\s+for\b|\bpolvo\s+para\b/i;
function productNeedsReconstitution(webhook) {
  const fields = [
    webhook && webhook.product_name,
    webhook && webhook.generic_name,
    webhook && webhook.generic,
    webhook && webhook.spanish,
  ];
  return fields.some((v) => RECONSTITUTION_NAME_RE.test(String(v || "")));
}

// -- 5-4 / 6-4 independence from Zoho's own art_queries row ------------------
//
// Confirmed on a real execution (#####, CEFTRIAXONE ExamplePharma 1g, a
// dry-powder injection): the webhook's art_queries carried a full "1-x" row
// set but not ONE "2-x".."8-x" row -- Zoho's query-fetch step only attaches
// the dosage-form-specific sections when the record's raw dosage_form string
// matches its own master-list bucket names exactly, and this record's
// dosage_form was the generic "Injection-Small Volume Parentral(1ml-99ml)",
// not "Dry Powder Injection". has("5-4")/has("6-4") require a literal webhook
// row (see hasRaw), so with no row at all neither rule produced ANY result --
// not even not_applicable -- even though checkReconstitution itself is intact
// and unchanged. Per the 2026-10-01 spec ("Independent of Zoho rows: the rule
// runs even if Zoho sends no 5-4/6-4 row for that component"), this is fixed
// the same way 1-54/1-25 already handle a missing row: an unconditional
// dispatch fallback below, gated on the product/component classification
// instead of on the webhook row's mere presence.
//
// Section 1/2 of that spec: dosage_form is checked first; when it is a
// generic bucket that says nothing about powder/reconstitution, the
// product's own name is used instead (this is exactly how AC ##### Ceftriaxone
// -- and this execution's Ceftriaxone -- must be caught: "Injection-Small
// Volume Parentral(1ml-99ml)" names no powder, but the product name itself,
// "...Powder for Solution for Injection", does). Granules, sachets and
// inhalers are always out of scope, even when the name or dosage form would
// otherwise match. When both an injection and an oral reading are possible,
// the product counts as an injection (section 2.4).
const RECON_ALWAYS_EXCLUDE_RE = /granul|sachet|\bsobre\b|inhal/i;
const INJECTION_FORM_RE =
  /dry\s*powder\s*inject|lyophili[sz]|powder\s+for\s+concentrate|powder\s+for\s+infusion|powder\s+for\s+suspension\s+for\s+inject/i;
const INJECTION_NAME_RE =
  /powder\s+for\s+(solution|suspension)\s+for\s+inject|polvo\s+para\s+(soluci[oó]n|suspensi[oó]n)\s+(para\s+)?(uso\s+parenteral|inyecci[oó]n)/i;
const ORAL_POWDER_FORM_RE = /dry\s*syrup|powder\s+for\s+oral/i;
const ORAL_POWDER_NAME_RE =
  /powder\s+for\s+oral\s+(solution|suspension)|polvo\s+para\s+suspensi[oó]n\s+oral|polvo\s+para\s+soluci[oó]n\s+oral/i;
function reconstitutionProductKind(webhook) {
  const w = webhook || {};
  const form = String(w.dosage_form || "");
  const name = [w.product_name, w.generic_name, w.generic, w.spanish]
    .filter(Boolean)
    .join(" ");
  if (RECON_ALWAYS_EXCLUDE_RE.test(form + " " + name)) return null;
  // Both could match (section 2.4): an injection reading always wins.
  if (INJECTION_FORM_RE.test(form) || INJECTION_NAME_RE.test(name))
    return "injection";
  if (ORAL_POWDER_FORM_RE.test(form) || ORAL_POWDER_NAME_RE.test(name))
    return "oral";
  return null;
}
// Section 3: checked on the vial/bottle label and the Outer/Mono/Inner
// Carton; never on the Insert or the Foil.
function reconComponentInScope(componentType) {
  const c = String(componentType || "").toLowerCase();
  if (/insert|foil/.test(c)) return false;
  return /label|carton/.test(c);
}
// Hardcoded fallback for 5-4/6-4's own query wording, confirmed verbatim
// against a real Zoho art_queries row (suggest/fixtures/webhook_92443.json,
// s_no 5-4/6-4, aq_reference 5/6) -- needed because checkReconstitution reads
// its required text/template FROM LIVE_QUERY_TEXT[ruleId], and when Zoho
// sends no row at all there is nothing there to read.
const RECON_FALLBACK_QUERY = {
  "5-4":
    'Extract every reconstitution sentence from this component in the Spanish artwork file. Each must follow the template "Debe disolverse "x" g de "molecule" en ["volume" ml de] "diluent name" ["d" %] [o "diluent name" "d" %] para (inyección | infusión) al "y" %." Compare each character-for-character including accents, spaces and punctuation. Return: artwork file, sentence, route, required template, match status. FAIL if a route listed in the Pack Insert has no sentence, or if any sentence does not conform to the template.',
  "6-4":
    'For Dry Powder for Reconstitution, Extract two elements from this component: (a) the reconstitution-reference text, which should read exactly "[[PLACEHOLDER: SOP wording]]"; (b) the diluent-reference text, which should follow the template "Debe disolverse "x" g de "molecule" en "volume" ml de "diluent name" para inyección al "y" %." Compare each character-for-character including accents, spaces, and punctuation. Return: artwork file, element, artwork text, required text/template, match status. FAIL if either text is missing, or if the reconstitution-reference text does not match exactly, or if the diluent-reference text does not conform to the required template structure.',
};

// -- 5-2: discard-remainder legend -- INSERT FIRST, then the carton -----------
// 2026-11-25 (AC0000): the sentence is NOT unconditional. RTCA 11.01.02:04 §6.2.2 (m)
// requires it on the carton only when the approved Insert instructs the user to use the
// reconstituted product immediately / discard the unused portion. One fixed wording is
// used on BOTH the Insert and the carton:
//   "[[PLACEHOLDER: SOP wording]]"
//   - Insert has no such instruction ........................ PASS (nothing required)
//   - Insert has it AND the carton carries the fixed wording ... PASS
//   - Insert has it but the carton lacks the fixed wording ...... NEEDS REVIEW (warning)
//   - Insert has it but not in the fixed wording ................ NEEDS REVIEW (fix the Insert)
// The Insert pages are never a target of this rule (the Insert is the source).
const DISCARD_LEGEND_CORE =
  "Después de reconstituido y administrado, descartar inmediatamente el sobrante";
const DISCARD_INSTRUCTION_RE =
  /(?:desech|descart)\w*[^.]{0,80}?(?:porci[oó]n|sobrante|restante)|(?:porci[oó]n|sobrante|restante)[^.]{0,80}?(?:desech|descart)|(?:utiliz|us)\w*\s+inmediatamente\s+despu[eé]s\s+de\s+(?:la\s+)?reconstituci[oó]n/i;
function check5_2(ruleId, corpus, componentType) {
  const ev = evidenceRecorder();
  if (/insert|prospecto|leaflet/i.test(String(componentType || "")))
    return evResult(ruleId, ev, {
      applies: false,
      reason: "The Insert is the source of this instruction, not a target of it.",
    });
  const pil = pilSource();
  if (!pil || !pil.text)
    return noData(
      ruleId,
      "the Pack Insert (PIL) text is not available, so it cannot be known whether a discard-remainder statement is required.",
    );
  const pilTxt = squash(pil.text);
  const exactInPil = pilTxt.includes(DISCARD_LEGEND_CORE);
  const instr = pilTxt.match(DISCARD_INSTRUCTION_RE);
  const expected = { value: DISCARD_LEGEND_CORE + ".", ...SRC.query(ruleId) };
  if (!exactInPil && !instr) {
    ev.add(
      "no discard-remainder statement is required on the carton (the PIL gives no such instruction)",
      expected,
      { value: "no discard / use-immediately instruction found in the PIL" },
      "pass",
    );
    return evResult(ruleId, ev, { pil_instruction: false });
  }
  ev.add(
    "the PIL states the discard-remainder instruction in the fixed wording",
    expected,
    {
      value: exactInPil
        ? DISCARD_LEGEND_CORE + "."
        : "PIL wording: \"" + squash(instr[0]).slice(0, 200) + "\" -- update the PIL to the fixed wording",
    },
    exactInPil ? "pass" : "needs_review",
  );
  const hit = findLiteral(corpus, DISCARD_LEGEND_CORE);
  ev.add(
    "the component carries the fixed discard-remainder wording (the PIL requires the instruction)",
    expected,
    hit.found
      ? { value: DISCARD_LEGEND_CORE + ".", panel: hit.panel }
      : { value: "not found on this component" },
    hit.found ? "pass" : "needs_review",
  );
  return evResult(ruleId, ev, { pil_instruction: true, pil_wording_is_fixed: exactInPil });
}

// -- 5-4 / 6-4: reconstitution reference plus diluent template ---------------
// 2026-11-25 (AC0000): the template is now ONE uniform sentence for both routes:
//   Debe disolverse "x" g de "molecule" en ["volume" ml de] "diluent name" ["d" %]
//   [o "diluent name" "d" %] para (inyección | infusión) al "y" %.
//   * [..]  optional part (volume only when the PIL states one; strength only for NaCl / dextrose)
//   * a second diluent may follow with "o"  (NaCl 0,9 % o dextrosa 5 % on ONE line)
//   * "y" is one number or a range  ("5"  /  "0,1 a 2")
//   * inyección <-> no diluent strength ; infusión <-> diluent strength present
// For 5-4 every route the PIL lists (IV bolus / IV infusion) needs its own conforming
// sentence. Without a readable PIL, one conforming sentence is enough (previous behaviour).
// 6-4 (oral powders) keeps its old single-sentence behaviour.
function compileReconTemplate(template) {
  const NUM = "\\d+(?:[.,]\\d+)?";
  const RANGE = NUM + "(?:\\s+a\\s+" + NUM + ")?";
  const WORDS = "[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ ]*?";
  const OPEN = "⟦(⟧", CLOSE = "⟦)⟧";
  let alts = null;
  let s = String(template);
  s = s.replace(/"\s*(?:x|volume|d)\s*"/gi, "⟦N⟧");
  s = s.replace(/"\s*y\s*"/gi, "⟦Y⟧");
  s = s.replace(/"\s*(?:molecule|diluent name)\s*"/gi, "⟦W⟧");
  s = s.replace(/\(\s*([^()|]+?)\s*\|\s*([^()|]+?)\s*\)/, (m, a, b) => {
    alts = [a.trim(), b.trim()];
    return "⟦R⟧";
  });
  s = s.replace(/\s*\[\s*/g, OPEN).replace(/\s*\]/g, CLOSE);
  let src = "";
  for (const p of s.split(/(⟦[^⟧]*⟧)/)) {
    if (!p) continue;
    if (p === "⟦N⟧") src += NUM;
    else if (p === "⟦Y⟧") src += RANGE;
    else if (p === "⟦W⟧") src += WORDS;
    else if (p === "⟦R⟧") src += "(" + alts.map(reEscape).join("|") + ")";
    else if (p === OPEN) src += "(?:\\s+";
    else if (p === CLOSE) src += ")?";
    else src += reEscape(p).replace(/\s+/g, "\\s+");
  }
  return { re: new RegExp(src, "gi"), hasAlt: !!alts };
}

function checkReconstitution(ruleId, corpus) {
  const q = squash(LIVE_QUERY_TEXT[ruleId]);
  if (!q) return noData(ruleId, "query text unavailable.");

  const fixedM = q.match(/should read exactly\s+"([^"]+)"/i);
  const tplM = q.match(/(?:should|must)\s+follow\s+the\s+template\s+"(.+?)"\s+Compare/i);
  if (!fixedM && !tplM)
    return noData(
      ruleId,
      "neither the reconstitution text nor the diluent template could be read from the query.",
    );

  const readingText = squash(corpus.reading || "");
  const blockText = corpus.blockTexts.map((b) => squash(b.text)).join(" ");
  const haystack = readingText + " " + blockText;

  const checked = [];
  // ONE recorder -> verdict, failed_constraints and evidence can never disagree, so the
  // report no longer shows a second, value-less FAIL row for the same finding.
  const ev = evidenceRecorder();

  if (fixedM) {
    const required = fixedM[1].trim();
    const found = haystack.includes(squash(required));
    checked.push({ element: "reconstitution reference", required, found });
    ev.check(
      "the reconstitution reference reads exactly as required",
      { value: required, ...SRC.query(ruleId) },
      { value: found ? required : "not found on this component" },
      found,
    );
  }

  if (tplM) {
    const template = tplM[1].trim();
    const templateShown = template
      .replace(/"\s*(?:x|y|volume|d)\s*"/gi, "<number>")
      .replace(/"\s*(?:molecule|diluent name)\s*"/gi, "<name>");
    const expected = { value: templateShown, ...SRC.query(ruleId) };
    const measuredAgainst =
      "searched the whole component in reading order; numbers are digits, names are words, " +
      "everything else must match as written";
    let compiled = null;
    try {
      compiled = compileReconTemplate(template);
    } catch (e) {
      return noData(ruleId, "the diluent template could not be compiled: " + e.message);
    }
    const accentless = (t) =>
      String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
    const sentences = [];
    for (const m of haystack.matchAll(compiled.re)) {
      const text = squash(m[0]);
      const route = compiled.hasAlt ? accentless(m[1]) : "single";
      const hasStrength = /\d+(?:[.,]\d+)?\s*%\s+(?:o\s|para\s)/i.test(text);
      // inyección <-> water (no strength); infusión <-> a diluent with a strength
      const paired = !compiled.hasAlt || (route === "infusion") === hasStrength;
      sentences.push({ index: m.index, text, route, paired });
    }
    const good = sentences.filter((x) => x.paired);

    // Routes the PIL lists (5-4 with the two-route template only)
    let routes = null;
    if (ruleId === "5-4" && compiled.hasAlt) {
      let pilTxt = "";
      try { const p = pilSource(); pilTxt = p && p.text ? String(p.text) : ""; } catch (e) { pilTxt = ""; }
      const needBolus = /\bbolo\b|\bbolus\b|inyecci[oó]n\s+intravenos/i.test(pilTxt);
      const needInf = /infusi[oó]n\s+intravenos|intravenous\s+infusion|perfusi[oó]n\b|soluciones?\s+para\s+infusi/i.test(pilTxt);
      if (needBolus || needInf)
        routes = [needBolus && "inyeccion", needInf && "infusion"].filter(Boolean);
    }

    if (routes) {
      for (const r of routes) {
        const hit = good.find((x) => x.route === r);
        checked.push({ element: "diluent reference (" + r + ")", template: templateShown, conforms: !!hit });
        ev.check(
          "a conforming " + (r === "infusion" ? "infusión" : "inyección") + " reconstitution sentence is present",
          expected,
          {
            value: hit ? hit.text : "no sentence on this component matches the template for this route",
            measured_against: measuredAgainst,
          },
          !!hit,
        );
      }
    } else {
      const hit = good[0];
      checked.push({ element: "diluent reference", template: templateShown, conforms: !!hit });
      ev.check(
        "the diluent reference follows the required template",
        expected,
        {
          value: hit ? hit.text : "no sentence on this component matches the template",
          measured_against: measuredAgainst,
        },
        !!hit,
      );
    }

    // Any "Debe disolverse ..." sentence that is NOT a conforming one is itself a defect.
    const goodAt = new Set(good.map((x) => x.index));
    const badByKey = new Map();
    for (const m of haystack.matchAll(/Debe\s+disolverse\b/gi)) {
      if (goodAt.has(m.index)) continue;
      const key = squash(haystack.slice(m.index, m.index + 60));
      if (!badByKey.has(key)) badByKey.set(key, squash(haystack.slice(m.index, m.index + 180)));
    }
    const bad = [...badByKey.values()];
    // the reading text and the block text both feed the haystack, so one sentence can appear twice
    for (const b of bad.slice(0, 3)) {
      checked.push({ element: "reconstitution sentence", template: templateShown, conforms: false });
      ev.add(
        "a 'Debe disolverse' sentence on this component does not follow the template",
        expected,
        { value: b, measured_against: measuredAgainst },
        "fail",
      );
    }
  }

  return evResult(ruleId, ev, { elements_checked: checked });
}

// -- 2-2: bilayer phrasing must not be used ----------------------------------
function check2_2(corpus, webhook) {
  const desc =
    String(webhook.dosage_form || "") +
    " " +
    String(webhook.generic_name || "");
  if (!/bilayer|bicapa|bi-layer/i.test(desc))
    return {
      rule_id: "2-2",
      query_text: LIVE_QUERY_TEXT["2-2"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "Not a bilayer tablet according to the webhook dosage form, so this rule does not apply.",
    };
  const BAD = /(tableta\s+bicapa|bilayered?\s+tablet|bi-layered?\s+tablet)/i;
  const failed = [];
  const found = [];
  for (const b of corpus.elTexts) {
    const m = String(b.text).match(BAD);
    if (!m) continue;
    found.push({ panel: b.panel, text: squash(m[0]) });
    failed.push({
      constraint: "the simple form must be used, not bilayer-specific phrasing",
      panel: b.panel,
      found: squash(m[0]),
    });
  }
  return makeResult("2-2", { prohibited_variants_found: found }, failed);
}

// -- 3-2: no colour names after the excipients line --------------------------
function check3_2(corpus, webhook) {
  const desc =
    String(webhook.dosage_form || "") +
    " " +
    String(webhook.generic_name || "");
  if (!/capsul|cápsula|capsula/i.test(desc))
    return {
      rule_id: "3-2",
      query_text: LIVE_QUERY_TEXT["3-2"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "Not a hard gelatin capsule according to the webhook dosage form, so this rule does not apply.",
    };
  const COLOUR =
    /(Di[oó]xido de Titanio|Titanium Dioxide|Sunset Yellow|Amarillo|Tartrazina|Tartrazine|Brilliant Blue|[OÓ]xido de Hierro|Iron Oxide|Colou?r\s*:)/gi;
  const failed = [];
  const after = [];
  for (const b of corpus.blockTexts) {
    const idx = b.text.search(
      /Excipientes?\s*c\.?s\.?p\.?|Excipients?\s*q\.?s\.?/i,
    );
    if (idx === -1) continue;
    // SOP 1.3.2 puts the "Excipientes de declaración obligatoria" list directly under the composition; the colours named in that list
    // (Tartrazina, Amarillo ocaso ...) are the mandatory declaration, not a colour listed after the excipients line, so they are not read here.
    const declIdx = b.text.slice(idx).search(/Excipientes?\s+de\s+declaraci[oó]n|Excipients?\s+with\s+declaration/i);
    const tail = declIdx === -1 ? b.text.slice(idx) : b.text.slice(idx, idx + declIdx);
    let m;
    COLOUR.lastIndex = 0;
    while ((m = COLOUR.exec(tail))) {
      after.push({ panel: b.panel, colour: squash(m[0]) });
      failed.push({
        constraint: "no colour name may appear after the excipients line",
        panel: b.panel,
        found: squash(m[0]),
      });
    }
  }
  return makeResult("3-2", { colours_after_excipients_line: after }, failed);
}

// -- dosage-form gate for the section families -------------------------------
//
// Sections 2..8 are dosage-form specific. Their own text says so: 2-2 opens
// "If this product is a bilayer tablet", 3-2 "If this product is a hard gelatin
// capsule", 6-4 "For Dry Powder for Reconstitution", 5-1 requires the sentence
// "Cada vial contiene:". But the query set assigns them by COMPONENT (Outer
// Carton, Label, Insert...), not by dosage form, so a tablet carton is asked
// for the vial sentence, the cream-base phrase and the aerosol warnings.
//
// Ungated, that produced ~21 guaranteed failures per artwork -- every one of
// them a rule aimed at a different product type. They are reported as
// not_applicable with the dosage form named, so the decision stays visible and
// is trivial to reverse if a section really is meant to apply everywhere.
const SECTION_FORMS = {
  2: { label: "tablets", re: /tablet|tableta|comprimid/i },
  3: { label: "hard gelatin capsules", re: /capsul|cápsula|capsula/i },
  4: {
    label: "liquids with a container volume",
    re: /ampoule|ampolla|inject|inyect|solution|solución|liquid|líquid|drop|gotas/i,
  },
  5: {
    label: "vials / powder for reconstitution",
    re: /vial|powder|polvo|reconstitu|parenteral|inject|inyect/i,
  },
  6: {
    label: "oral liquids and suspensions",
    re: /syrup|jarabe|suspension|suspensión|oral liquid|solución oral|elixir/i,
  },
  // \bgel\b, not gel: "Hard GELatin Capsules" contains it as a substring and
  // pulled a capsule into the cream/gel/ointment section, firing 7-1, 7-2 and
  // 7-3 against a product they do not address. Gelatin is explicitly excluded.
  7: {
    label: "creams, gels and ointments",
    re: /\bcream\b|\bcrema\b|ointment|ung[uü]ento|\bgel\b(?!atin)|\btube\b|\btubo\b|top[ií]c/i,
  },
  // Aerosols ONLY. Every 8-x query row is dosage_form "Inhalation-Aerosol";
  // "external|externo|topic" also matched "Topical-Creams" and failed three
  // aerosol-can warnings against every cream in the corpus.
  8: { label: "aerosols", re: /aerosol|spray|inhalation|inhalaci[oó]n/i },
};

function formGate(ruleId, webhook) {
  const queryForm = LIVE_QUERY_FORM[ruleId];
  if (!queryForm) return null; // universal rule -- always applies
  const productForm = webhook && webhook.dosage_form;
  if (!productForm) return null; // nothing to compare -- run it

  const want = normForm(queryForm);
  const have = normForm(productForm);
  if (!want || !have) return null;

  // If the record's dosage form is not one the query set uses, the two
  // vocabularies do not line up and a mismatch would prove nothing. Defer to
  // the regex gate rather than switching every form-specific rule off.
  if (!KNOWN_QUERY_FORMS.has(have)) return null;

  if (want === have) return null;
  // "Oral-Oral Suspension" vs "Oral Suspension": one side naming the route and
  // the other not is the same form, not a different one.
  if (want.indexOf(have) >= 0 || have.indexOf(want) >= 0) return null;

  return {
    rule_id: ruleId,
    query_text: LIVE_QUERY_TEXT[ruleId] || null,
    verdict: "not_applicable",
    failed_constraints: [],
    note:
      'This rule is written for "' +
      queryForm +
      '" products, and the Art Creation record describes this ' +
      'product as "' +
      productForm +
      '". Reported as not applicable rather than failed against a rule for ' +
      "a different dosage form.",
  };
}

function sectionGate(ruleId, webhook) {
  const section = String(ruleId).split("-")[0];
  const cfg = SECTION_FORMS[section];
  if (!cfg) return null; // section 1 applies to everything
  const form = [
    webhook.dosage_form,
    webhook.generic_name,
    webhook.pack_type,
    webhook.spanish,
  ]
    .filter(Boolean)
    .join(" ");
  if (!form) return null; // nothing to gate on -- run the rule
  if (cfg.re.test(form)) return null; // this product IS that form
  return {
    rule_id: ruleId,
    query_text: LIVE_QUERY_TEXT[ruleId] || null,
    verdict: "not_applicable",
    failed_constraints: [],
    note:
      "Section " +
      section +
      " rules target " +
      cfg.label +
      ', and the webhook describes this product as "' +
      String(webhook.dosage_form || "").trim() +
      '". Reported as not applicable rather than failed against a rule written for a different product type.',
  };
}

// -- route of administration must match the approved SOP wording ------------
//
// SOP "Standard Legends and Texts", Section 3.3. The twelve approved forms are
// reproduced here because no live query names this check and the SOP document
// is not piped into this node. The same table is hardcoded in the Content
// Review Agent prompt for exactly this reason -- both must be updated
// together if the SOP changes.
//
// Spanish only: this workflow grades the Spanish artwork. The English column is
// kept alongside so the pair stays readable and so the English file can reuse
// it unchanged when it is wired in.
//
// NOT rule 1-34. This was written under that id before the real 1-34 query
// text was available; the query set's actual 1-34 is the ExamplePharma logo's
// 15:3.5 proportion (see check1_34 below), confirmed 2026-09-11 against a
// live execution. This check has no numbered query of its own -- it runs
// unconditionally (not gated by has()) under the placeholder id
// "route_wording_sop_3_3" so the finding is not lost, pending the team
// assigning it a real query number.
const APPROVED_ROUTES = [
  { en: "For Oral Use", es: "Para uso oral" },
  { en: "For IM Use", es: "Para uso I.M." },
  { en: "For IV Use", es: "Para uso I.V." },
  { en: "For IM/IV Use", es: "Para uso I.M./I.V." },
  { en: "For Topical Use", es: "Para uso tópico" },
  { en: "For Ophthalmic Use", es: "Para uso oftálmico" },
  { en: "For Otic Use", es: "Para uso ótico" },
  { en: "For Nasal Use", es: "Para uso nasal" },
  { en: "For Inhalation Use", es: "Para uso por inhalación" },
  { en: "For Transdermal Use", es: "Para uso transdérmico" },
  { en: "For Vaginal Use", es: "Para uso vaginal" },
  { en: "For Rectal Use", es: "Para uso rectal" },
];

// Accent-and-case-insensitive key, used ONLY to find the closest approved row
// for the evidence line. The verdict itself is character-for-character, because
// the rule says "including case and accents" -- "topico" must fail against
// "tópico", and folding accents before comparing would hide exactly that.
const routeKey = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z./]/g, "");

function checkRouteWordingSOP33(corpus) {
  // The route sits on its own line ("Para uso oral") or after a label
  // ("[[PLACEHOLDER: SOP wording]] Oral."). Both forms are collected.
  const candidates = [];
  for (const b of corpus.elTexts) {
    const t = squash(b.text);
    if (!t) continue;
    const bare = t.match(/^(Para\s+uso[^.,;]{0,30})[.,;]?$/i);
    // The tail of the dosage-form phrase in the trade name -- "OMEPRAZOL
    // ExamplePharma 40 mg Polvo" / "para uso parenteral" -- is not the route legend.
    // On a small label the phrase wraps onto its own line, so it reads as a bare
    // "para uso ..." line and was graded against the twelve SOP routes (execution
    // #####, AC0000: "para uso parenteral" vs "Para uso por inhalación"). The
    // SOP legend is capitalised ("Para uso I.V."); a lower-case line that
    // directly follows a dosage-form noun is the continuation of the name.
    if (
      bare &&
      /^para/.test(bare[1]) &&
      new RegExp(
        "(polvo|liofilizad[oa]|soluci[oó]n|suspensi[oó]n|emulsi[oó]n|inyectable|tabletas?|c[aá]psulas?)\\s{0,8}" +
          bare[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"),
        "i",
      ).test(corpus.whole)
    )
      continue;
    if (bare) {
      candidates.push({
        panel: b.panel,
        text: bare[1].trim(),
        form: "standalone",
      });
      continue;
    }
    const labelled = t.match(
      /V[ií]a\s+de\s+administraci[oó]n\s*:\s*([^.,;]{1,30})/i,
    );
    if (labelled && squash(labelled[1]))
      candidates.push({
        panel: b.panel,
        text: squash(labelled[1]),
        form: "labelled",
      });
  }
  if (!candidates.length)
    return {
      rule_id: "route_wording_sop_3_3",
      query_text: null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "No route-of-administration statement on this component.",
    };

  const failed = [];
  const checked = [];
  const r = evidenceRecorder();
  for (const c of candidates) {
    const exact = APPROVED_ROUTES.find((x) => x.es === c.text);
    // A "[[PLACEHOLDER: SOP wording]] Oral." line states the route as a bare word,
    // not in the "Para uso ..." legend form. That is a different element and
    // the SOP table does not govern its wording, so it is reported, not failed.
    if (c.form === "labelled" && !/^para\s+uso/i.test(c.text)) {
      checked.push({
        panel: c.panel,
        artwork_text: c.text,
        form: c.form,
        matched_approved: null,
        note: 'Stated after "[[PLACEHOLDER: SOP wording]]", not as a "Para uso ..." legend; the SOP table governs the legend form.',
      });
      r.add(
        'stated after "[[PLACEHOLDER: SOP wording]]", which SOP 3.3 does not govern',
        {
          value: undefined,
          ...SRC.sop(
            "3.3",
            'table governs the "Para uso ..." legend form only',
          ),
        },
        place(c.panel, c.text),
        "not_applicable",
      );
      continue;
    }
    // Exact key match first; failing that, the row sharing the longest prefix,
    // so "Para uso tópica" is reported against "Para uso tópico" rather than
    // against a bare list of twelve.
    let near = APPROVED_ROUTES.find((x) => routeKey(x.es) === routeKey(c.text));
    if (!near) {
      const k = routeKey(c.text);
      let best = 0;
      for (const cand of APPROVED_ROUTES) {
        const rk = routeKey(cand.es);
        let n = 0;
        while (n < k.length && n < rk.length && k[n] === rk[n]) n++;
        if (n > best && n >= 8) {
          best = n;
          near = cand;
        }
      }
    }
    checked.push({
      panel: c.panel,
      artwork_text: c.text,
      form: c.form,
      matched_approved: exact ? exact.es : null,
      closest_approved: exact ? null : near ? near.es : null,
    });
    if (exact) {
      r.add(
        "route text must match the approved SOP wording character-for-character",
        { value: exact.es, ...SRC.sop("3.3") },
        place(c.panel, c.text),
        "pass",
      );
      continue;
    }
    if (near) {
      r.add(
        "route text must match the approved SOP wording character-for-character",
        {
          value: near.es,
          ...SRC.sop("3.3", "closest of the 12 approved routes"),
        },
        place(c.panel, c.text),
        "fail",
      );
      failed.push({
        constraint:
          "route text must match the approved SOP wording character-for-character",
        panel: c.panel,
        artwork: c.text,
        approved: near.es,
      });
    } else {
      r.add(
        "route must be one of the 12 approved forms",
        { value: APPROVED_ROUTES.map((x) => x.es), ...SRC.sop("3.3") },
        place(c.panel, c.text),
        "fail",
      );
      failed.push({
        constraint: "route is not one of the twelve approved forms",
        panel: c.panel,
        artwork: c.text,
        approved_forms: APPROVED_ROUTES.map((r2) => r2.es),
      });
    }
  }
  const out = makeResult(
    "route_wording_sop_3_3",
    {
      routes_found: checked,
      approved_source: "SOP Standard Legends and Texts, Section 3.3",
    },
    failed,
  );
  out.evidence = r.evidence;
  out.evidence_summary = r.summary();
  out.evidence_source = "native";
  return out;
}

// -- 1-34: the ExamplePharma logo keeps its 15:3.5 proportion, universally -------
//
// Confirmed against a live execution (2026-09-11): 1-34 is Universal -- every
// component type, every occurrence of the logo, proportion only ("ignore
// differences in the absolute logo size; validate proportion only").
//
// The per-component layout auditors already locate and measure the logo as
// part of their own SOP checks -- SOP 1.1.8 states the 15:3.5 ratio outright,
// so auditCarton's main-panel audit, auditFoil and auditLabel each already
// grade it locally, one occurrence per panel. Rather than a second geometry
// path that could disagree with the first about which box IS the logo, this
// walks the SAME evidence those auditors already produced (passed in as
// `layout`, the auditComponentLayout() output for this page) and re-surfaces
// every "is the logo's ratio correct" finding under 1-34's own query text.
//
// Component types with no logo-locating auditor yet (Tube, Sachet, Insert)
// have nothing to re-surface, so this reports no_reference_data for them
// rather than inventing a detection heuristic that risks measuring the wrong
// box and grading it with false confidence.
function check1_34(corpus, layout) {
  const rows = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (Array.isArray(node.evidence))
      for (const e of node.evidence) {
        const c = String(e.constraint || "");
        if (/logo/i.test(c) && /(ratio|proportion)/i.test(c)) rows.push(e);
      }
    for (const k of Object.keys(node)) walk(node[k]);
  };
  walk(layout);

  if (!rows.length)
    return {
      rule_id: "1-34",
      query_text: LIVE_QUERY_TEXT["1-34"] || null,
      verdict: "no_reference_data",
      failed_constraints: [],
      note:
        "No occurrence of the ExamplePharma logo could be located and measured on this component " +
        "by the existing layout auditors, so there is nothing to compare against the required " +
        "15:3.5 proportion. Logo-locating logic currently exists for carton main panels, foil " +
        "and label components; not yet for this component type.",
    };

  const r = evidenceRecorder();
  rows.forEach((e, i) => {
    const where = e.found && (e.found.face || (e.found.panel != null ? "panel " + e.found.panel : null));
    r.add(
      "logo occurrence " +
        (i + 1) +
        " keeps its 15:3.5 (≈4.286:1) proportion" +
        (where ? " (" + where + ")" : ""),
      e.expected,
      e.found,
      e.verdict,
    );
  });

  return evResult(
    "1-34",
    r,
    { occurrences_checked: rows.length },
    {
      reference: 'SOP 1.1.8 ("Logo Ratio: 15 x 3.5")',
      note:
        "Absolute logo size is out of scope for this query -- only the width:height " +
        "proportion is graded, per the query text.",
    },
  );
}

// -- 1-51: mandatory sections present, correctly positioned, in SOP order ----
//
// Confirmed 2026-09-12 against a live execution: Universal, no single
// component (the webhook row carries no component/dosage_form of its own).
// "Starting from Composition and continuing through all subsequent required
// sections... PASS only if all mandatory sections are present, correctly
// positioned, and arranged in the required order" is exactly the structural
// check the per-component layout auditors already do -- carton Face 2's cell
// order against SOP 2.3.x, the label's column 1 order against SOP 2.4.1, the
// insert's six numbered sections against SOP 2.6 -- so this re-surfaces that
// evidence under 1-51's own banner, the same reuse pattern as check1_34
// (walking `layout`) rather than a second geometry/structure path that could
// disagree with the first about what "in order" means.
//
// Two of the three were fail-only before this rule needed them (see the
// comments at the carton Face 2 and label column 1 order checks) -- fixed to
// always emit pass/fail, otherwise a compliant page looked identical to one
// nothing had checked.
function check1_51(corpus, layout) {
  const rows = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (Array.isArray(node.evidence))
      for (const e of node.evidence) {
        const c = String(e.constraint || "");
        if (/\b(order|sequence)\b/i.test(c) || /numbered section/i.test(c)) rows.push(e);
      }
    for (const k of Object.keys(node)) walk(node[k]);
  };
  walk(layout);

  if (!rows.length)
    return {
      rule_id: "1-51",
      query_text: LIVE_QUERY_TEXT["1-51"] || null,
      verdict: "no_reference_data",
      failed_constraints: [],
      note:
        "No section-order structure could be located for this component by the existing " +
        "layout auditors, so there is nothing to compare against a required sequence. " +
        "Section-order checks currently exist for carton Face 2, the label's column 1 and the " +
        "insert's six numbered sections; not yet for this component type.",
    };

  const r = evidenceRecorder();
  rows.forEach((e) => r.add(e.constraint, e.expected, e.found, e.verdict));

  return evResult(
    "1-51",
    r,
    { constraints_checked: rows.length },
    {
      reference: "SOP 2.3.x (carton Face 2), 2.4.1 (label), 2.6 (insert)",
      note:
        "Re-surfaces the section-order evidence each component's own layout auditor already " +
        "produces; it does not re-measure the artwork.",
    },
  );
}

// -- spacing between template-text blocks (Address, Route, Composition, ------
//    Warning, ...) -- not a numbered query yet -----------------------------
//
// Item 10 from the artwork owner's list, 2026-09-12: "Enforce spacing between
// Template Text - address, Route, composition, warning etc." No query text
// exists for this yet, so per the artwork owner: build the audit now, assign
// it a real rule_id once the query is added to the webhook -- same
// placeholder pattern as checkRouteWordingSOP33.
//
// The Face 2 / label-column cell auditors already measure each labelled
// block's top_mm and height_mm and identify which SOP element it is, so the
// GAP between one block and the next is already there to be read; this does
// not re-measure the artwork, only computes the difference. What is
// deliberately NOT done: asserting a pass/fail tolerance. No query or SOP
// clause naming a required gap has been seen yet, so every gap is reported
// as a plain measurement (verdict "present") for a reviewer to read, not
// graded -- inventing a threshold here would repeat the mistake the logo
// margin check already learned from (a made-up tolerance failed 19 of 23
// main panels by a consistent ~1 mm, which was the SOP citing the wrong
// basis, not 19 defective artworks).
// -- Shelf life: Insert-printed value vs CRM/GPMI (4th leg of the R6C1 cross-
// check) -- Header Compliance's own "shelf_life" cell branch cross-checks the
// header's Shelf life cell against CRM (shelf_life_months) and GPMI
// (generic_shelf_life_months), but that file only ever sees the header table,
// never the artwork body (see its own comment on the `item[key] =
// reconstructedByPage[key].header` unwrap). What the Insert actually PRINTS
// ("Vida útil: 36 meses") is the fourth leg, and belongs here instead, where
// the body text is in scope.
//
// Not a numbered query yet -- see checkRouteWordingSOP33's own comment above.
// Runs unconditionally, same reasoning: the finding should not be lost while
// this awaits a real query id.
function checkShelfLifeInsertCrossCheck(corpus, componentType, webhookBody) {
  if (!String(componentType || "").toLowerCase().startsWith("insert"))
    return {
      rule_id: "shelf_life_insert_cross_check",
      query_text: null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "This statement is printed on the Insert; not checked on other component types.",
    };
  // Tolerant of "Vida útil"/"Shelf life", singular/plural month(s)/mes(es) --
  // only the NUMBER is graded, same reasoning as the header cell's own check.
  const m = String(corpus.whole || "").match(
    /(?:vida\s*[uú]til|shelf\s*life)\s*:?\s*([\d.]+)\s*(?:months?|meses?)\b/i,
  );
  if (!m)
    return {
      rule_id: "shelf_life_insert_cross_check",
      query_text: null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: 'No "Vida útil"/"Shelf life" statement found in the Insert body text.',
    };
  const printed = parseFloat(m[1]);
  const numOrNull = (v) => (v != null && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : null);
  const refs = [];
  const crm = numOrNull(webhookBody && webhookBody.shelf_life_months);
  const gpmi = numOrNull(webhookBody && webhookBody.generic_shelf_life_months);
  if (crm != null) refs.push({ label: "CRM", field: "shelf_life_months", value: crm });
  if (gpmi != null) refs.push({ label: "GPMI", field: "generic_shelf_life_months", value: gpmi });

  if (!refs.length)
    return {
      rule_id: "shelf_life_insert_cross_check",
      query_text: null,
      verdict: "no_reference_data",
      failed_constraints: [],
      found: { printed_months: printed, printed_text: m[0].trim() },
      note: "Neither shelf_life_months (CRM) nor generic_shelf_life_months (GPMI) is set on this record.",
    };

  const r = evidenceRecorder();
  for (const ref of refs) {
    r.check(
      "the Insert's printed shelf life (" + printed + " month(s)) matches " + ref.label,
      { value: ref.value + " month(s)", ...SRC.webhook(ref.field) },
      { value: printed + " month(s)", measured_against: 'the Insert body text, "' + m[0].trim() + '"' },
      printed === ref.value,
    );
  }
  return evResult("shelf_life_insert_cross_check", r, {
    printed_months: printed,
    printed_text: m[0].trim(),
  });
}

// -- Prescription warning vs product category (item 7, 2026-09-17) ---------
//
// Not a numbered query yet -- see checkRouteWordingSOP33's own comment above.
// Runs unconditionally, same reasoning. Query 1-36 only grades the ALIGNMENT
// of the prescription statement IF one is present on the component ("If no
// prescription statement exists, return N/A") -- it never asks whether one
// SHOULD be there. Per the team (2026-09-17): the Art Creation record's
// product_category field decides that -- "X" means the product is
// prescription-only and the statement MUST be printed; any other value means
// it is sold over the counter and the statement MUST NOT be printed.
// product_category confirmed present on the webhook (execution #####).
function checkPrescriptionCategoryGate(corpus, webhookBody) {
  const category = webhookBody && webhookBody.product_category != null
    ? String(webhookBody.product_category).trim() : "";
  if (!category)
    return {
      rule_id: "prescription_warning_category_gate",
      query_text: null,
      verdict: "no_reference_data",
      failed_constraints: [],
      note: "No product_category is set on this Art Creation record, so whether the "
          + "prescription warning is required cannot be decided.",
    };
  const requiresWarning = category.toUpperCase() === "X";
  const PRESCRIPTION_RE = new RegExp(reEscape(SOP_LEGENDS.prescription.es), "i");
  const presentHere = PRESCRIPTION_RE.test(String(corpus.whole || ""))
    || (corpus.elTexts || []).some((e) => PRESCRIPTION_RE.test(String(e.text || "")));

  const r = evidenceRecorder();
  if (requiresWarning) {
    // Graded once across the WHOLE artwork, not per component -- the
    // statement legitimately lives on only one component type (the Outer
    // Carton in every real execution measured), so requiring it on every
    // page would fail the Foil/Insert of an artwork that is already correct.
    r.check(
      'the prescription statement ("' + SOP_LEGENDS.prescription.es
        + '") must be printed somewhere on the artwork, because product_category is "X"',
      { value: "present on at least one component", ...SRC.webhook("product_category") },
      { value: ARTWORK_HAS_PRESCRIPTION_STATEMENT ? "present" : "absent, on every component" },
      ARTWORK_HAS_PRESCRIPTION_STATEMENT,
    );
  } else {
    // The other direction IS graded per component: an OTC product printing
    // this statement anywhere is wrong wherever that turns out to be.
    r.check(
      'the prescription statement ("' + SOP_LEGENDS.prescription.es
        + '") must NOT be printed on this component, because product_category is "'
        + category + '" (not "X")',
      { value: "absent", ...SRC.webhook("product_category") },
      { value: presentHere ? "present" : "absent" },
      !presentHere,
    );
  }
  return evResult("prescription_warning_category_gate", r, {
    product_category: category,
    requires_warning: requiresWarning,
    statement_present_on_this_component: presentHere,
    statement_present_anywhere_on_artwork: ARTWORK_HAS_PRESCRIPTION_STATEMENT,
  });
}

// -- "Comprimido" banned house-wide (2026-09-22, per the team) --------------
//
// Not a numbered query yet -- see checkRouteWordingSOP33's own comment above.
// Runs unconditionally, same reasoning. This is deliberately NOT part of
// 1-18: "Comprimido(s)" is perfectly valid Spanish for "tablet(s)", and
// 1-18's own prompt already says choosing "Tabletas" over "comprimidos" is a
// terminology opinion out of scope for a LANGUAGE check. This is that
// terminology choice made mandatory instead -- house style, not a language
// defect -- so it is its own rule: whatever the dosage form, this house's
// artwork must say "Tableta(s)", never "Comprimido(s)", on any component.
function checkComprimidoBanned(corpus) {
  const RE = /\bcomprimid[oa]s?\b/i;
  const hits = (corpus.elTexts || []).filter((e) => RE.test(String(e.text || "")));

  const r = evidenceRecorder();
  r.check(
    'the word "Comprimido"/"Comprimidos" must never appear on this component; this house always says "Tableta(s)"',
    {
      value: 'never "Comprimido(s)"',
      ...SRC.none(
        "House style, per the team (2026-09-22): this dosage-form word is standardised to "
        + '"Tableta(s)" on every artwork; "Comprimido(s)" is never used, even though it is '
        + "valid Spanish.",
      ),
    },
    {
      value: hits.length ? hits.map((h) => h.text).join(" | ") : "not found on this component",
      panel: hits.length ? hits[0].panel : null,
    },
    !hits.length,
  );
  return evResult("comprimido_banned", r, { occurrences: hits.length });
}

// -- Insert must label which presentation is Commercial vs Hospital --------
// RETIRED 2026-09-22, per the team, the same day it was added: confirmed
// against a real artwork (Metformin #####, read directly from the
// supplied PDF) that the Insert's Section 6 genuinely never states
// "Comercial"/"Hospitalario" -- it only lists the blister configurations
// under a bare "Presentación" heading -- while the header table's own
// "Presentation" cell already states "Commercial" correctly. Per the team,
// that header cell (already cross-checked against the webhook by Header
// Compliance) is the ONLY place this is checked; the Insert body is not
// required to restate it. No longer called -- see the retirement stub at
// the call site -- kept here only in case this is ever reinstated.
//
// Not a numbered query yet -- see checkRouteWordingSOP33's own comment above.
// Runs unconditionally, same reasoning. Confirmed against a real execution
// (#####, Azithromycin): the Insert's own Section 6 lists TWO pack
// configurations ("Blíster ALU-PVC (3x1)", "Blíster ALU-PVC (10x10)") but
// never states which is sold Commercial and which is Hospital-only, even
// though the Art Creation record has a definite answer (webhook
// `presentation` = "Commercial" for that execution). A reader of the Insert
// alone cannot tell which configuration applies. Other products DO label
// this correctly ("Presentación Comercial: ...", "Presentación
// Hospitalario: ..." -- confirmed on a separate real execution/fixture), so
// this checks for THAT label matching whichever presentation the record
// declares -- not that both labels exist, only that the one the record
// declares is actually named.
//
// Reference is this page's OWN header "Presentation" cell (2026-09-22, per
// the team), not the webhook directly -- the header cell already carries the
// record's value (cross-checked against the webhook by its own canonical
// "presentation" cell check in Header Compliance), so this stays an
// artwork-internal check: does the Insert's body text agree with what this
// component's own header says, rather than re-deriving the answer from the
// webhook a second, independent way.
function checkPresentationLabelVsWebhook(corpus, componentType, header) {
  if (!/insert/i.test(String(componentType || "")))
    return {
      rule_id: "presentation_label_vs_webhook",
      query_text: null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "This label is printed on the Insert; not checked on other component types.",
    };

  const presPair = header && (header.pairs || []).find((p) => p.canonical === "presentation");
  const presentation = presPair && presPair.value ? String(presPair.value.text || "").trim() : "";
  if (!presentation)
    return {
      rule_id: "presentation_label_vs_webhook",
      query_text: null,
      verdict: "no_reference_data",
      failed_constraints: [],
      note: "This page's own header has no Presentation cell to read, so there is nothing to check the label against.",
    };

  const wantEs = /hospital/i.test(presentation)
    ? "Hospitalario"
    : /commercial|comercial/i.test(presentation)
      ? "Comercial"
      : null;
  if (!wantEs)
    return {
      rule_id: "presentation_label_vs_webhook",
      query_text: null,
      verdict: "needs_review",
      failed_constraints: [],
      note: 'The Art Creation record\'s presentation field reads "' + presentation
          + '", neither a Commercial nor a Hospital value this check recognises.',
    };

  const RE = new RegExp("presentaci[oó]n\\s+" + wantEs, "i");
  const found = RE.test(String(corpus.whole || ""))
    || (corpus.elTexts || []).some((e) => RE.test(String(e.text || "")));

  // Same two-page-component problem 1-26 and 1-25 already solve for this
  // Insert: this label sits in Section 6, which lives on only ONE of the two
  // pages, so the OTHER page carries no label at all and is not a defect --
  // it is graded on the page that carries it, see presentOnSibling's own
  // comment above.
  if (!found) {
    const sib = presentOnSibling(RE);
    if (sib)
      return {
        rule_id: "presentation_label_vs_webhook",
        query_text: null,
        verdict: "not_applicable",
        failed_constraints: [],
        found: { presentation, required_label: "Presentación " + wantEs, printed_on: sib.label },
        note:
          "This page carries no presentation label, but it is one page of a multi-page " +
          "component and the label is printed on " + sib.label + ", where it is graded.",
      };
  }

  const r = evidenceRecorder();
  r.check(
    'the Insert states "Presentación ' + wantEs
      + ':", matching this component\'s own header "Presentation" cell ("' + presentation + '")',
    { value: "Presentación " + wantEs, ...SRC.artwork("this page's own header 'Presentation' cell") },
    {
      value: found
        ? "present"
        : "not found -- the Insert lists pack configurations without stating which is " + wantEs,
    },
    found,
  );
  return evResult("presentation_label_vs_webhook", r, {
    presentation,
    required_label: "Presentación " + wantEs,
    found,
  });
}

function checkTemplateTextSpacing(corpus, layout) {
  const cellArrays = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (Array.isArray(node.cells) && node.cells.length > 1) cellArrays.push(node.cells);
    for (const k of Object.keys(node)) walk(node[k]);
  };
  walk(layout);

  if (!cellArrays.length)
    return {
      rule_id: "template_text_spacing_pending",
      query_text: null,
      verdict: "no_reference_data",
      failed_constraints: [],
      note:
        "No labelled cell stack (carton Face 2, label column 1) was found for this component, " +
        "so there is nothing to measure spacing between.",
    };

  const r = evidenceRecorder();
  for (const cells of cellArrays) {
    // Cells that carry no text (a blank spacer row) have no ink to measure
    // from/to, so they are skipped rather than measured against the table
    // grid -- see the note on text_top_mm/text_bottom_mm in panelCells().
    const sorted = cells
      .filter((c) => c.text_top_mm != null && c.text_bottom_mm != null)
      .slice()
      .sort((a, b) => a.text_top_mm - b.text_top_mm);
    for (let i = 0; i + 1 < sorted.length; i++) {
      const a = sorted[i],
        b = sorted[i + 1];
      const gap = b.text_top_mm - a.text_bottom_mm;
      const label = (c) => c.sop_element || "cell " + c.cell + ' ("' + String(c.text || "").slice(0, 30) + '")';
      r.add(
        "gap between " + label(a) + " and " + label(b),
        { value: null, ...SRC.none(
          "No query or SOP clause naming a required gap has been supplied yet; reported for " +
          "review, not graded.") },
        {
          value: Math.round(gap * 100) / 100 + " mm",
          measured_against: "the bottom of the first block's text to the top of the next block's text",
        },
        "present",
      );
    }
  }

  return evResult(
    "template_text_spacing_pending",
    r,
    { gaps_measured: r.evidence.length },
  );
}

// -- SOP 3.1.1 / 3.1.2 Common Standard Legends -------------------------------
//
// The approved Spanish wording for the standard legends, transcribed from the
// SOP's own table. Several queries name a reference text without quoting it
// ("compare against the corresponding required safety statement string",
// "It should be : <English sentence>") and the SOP document is not piped into
// this node -- so these rules were returning no_reference_data on every page
// when the wording was sitting in the SOP all along.
//
// Same arrangement as APPROVED_ROUTES: the table lives here and in the Content
// Review Agent prompt, and both must be updated together if the SOP changes.
const SOP_LEGENDS = /* [[PLACEHOLDER: approved legend wording (manufacturer address, storage, ...) from the company SOP. Production table has 11 entries; shape kept, values removed.]] */ {
  manufacturer: {
    label: "[[PLACEHOLDER]]",
    es: "[[PLACEHOLDER]]",
    en: "[[PLACEHOLDER]]",
  },
  // ... 10 more entries in production
};

// The degree sign is written U+00B0 above but the artwork uses the MASCULINE
// ORDINAL U+00BA and the superscript zero U+##### interchangeably -- all three
// render as a small raised circle and no reviewer distinguishes them. They are
// folded before comparing so the check does not fail on an invisible
// difference, while every other character stays case- and accent-sensitive.
function foldDegree(s) {
  return String(s || "").replace(/[°º⁰ᵒ]/g, "°");
}

// The legends in SOP 3.1.1 / 3.1.2 are scoped by the SOP's own headings:
// 3.1.1 is "Common Legends for SECONDARY PACKING" (cartons, labels) and 3.1.2
// is "Primary Packing (TUBE/SACHET)". Neither mentions the insert, and no SOP
// section asks an insert for the carton storage legend -- an insert carries a
// narrative "5. Conservacion" section instead. The query set assigns these
// rules to Insert Page1/Page 2 anyway, which failed all 14 insert pages for a
// legend the SOP never required of them.
//
// Insert-specific requirements live in 2.6 (black only, 148x210, front/back
// layout) and 3.4.2 ("Only for insert" excipient information) -- different
// content entirely.
function legendScopeApplies(componentType) {
  const k = String(componentType || "").toLowerCase();
  if (k.startsWith("insert")) return false;
  return true;
}

function outOfLegendScope(ruleId, componentType) {
  return {
    rule_id: ruleId,
    query_text: LIVE_QUERY_TEXT[ruleId] || null,
    verdict: "not_applicable",
    failed_constraints: [],
    note:
      "SOP 3.1.1 scopes these legends to secondary packing and 3.1.2 to tube/sachet; " +
      "neither covers the insert, and no SOP section asks an insert for this legend. " +
      "Reported as not applicable rather than failed against a requirement that does not address it.",
  };
}

// -- 1-17: storage instruction, character-for-character ----------------------
//
// The QUERY and the SOP disagree about the label, and the query wins.
//
//   Query 1-17 : It should be : "Store in a dry place at a temperature below 30C"
//   SOP 3.1.1  : "Almacenamiento: Conservar en un lugar seco a una temperatura
//                 menor a 30C."
//
// The query's required string carries NO "Storage:" prefix, so the SENTENCE is
// what must match; the label is not part of what the authoritative source asks
// for. Requiring it failed all five foils, every one of which prints the
// sentence correctly. The label is still reported, because its absence is worth
// seeing even though it is not a failure.
function check1_17(corpus, componentType) {
  if (!legendScopeApplies(componentType))
    return outOfLegendScope("1-17", componentType);
  const full = SOP_LEGENDS.storage.es;
  const labelMatch = full.match(/^Almacenamiento:\s*/i);
  const label = labelMatch ? labelMatch[0].trim() : "Almacenamiento:";
  const sentence = full.replace(/^Almacenamiento:\s*/i, "");
  const readingText = foldDegree(squash(corpus.reading || ""));

  const onArtwork = [];
  for (const b of corpus.blockTexts)
    if (/almacenamiento|conservar/i.test(b.text)) {
      const full = squash(b.text);
      // Isolate just the storage SENTENCE for display -- the block this
      // text lives in often runs straight on into an unrelated sentence
      // (e.g. a reconstitution note), and showing the WHOLE block as
      // "found" beside a bare-sentence "required" value reads as if two
      // unrelated strings are being compared, even though the check
      // itself only ever looks for the required sentence as a substring.
      // Confirmed confusing 2026-10-23 (execution #####, Vancomycin
      // #####): the report showed "required: ...menor a 30°C." beside
      // "found: Almacenamiento: ...menora 30°C. Después de reconstituido
      // y administrado, descartar inmediatamente el sobrante." -- the
      // trailing sentence has nothing to do with storage and obscured
      // which part of the found text actually failed to match. Cutting at
      // the first period after the label keeps exactly the one sentence
      // SOP 3.1.1 states ("...30°C." itself ends in that same period), so
      // this drops only what comes after it.
      const labelIdx = full.search(/almacenamiento\s*:?/i);
      let display = full;
      if (labelIdx !== -1) {
        const rest = full.slice(labelIdx);
        const periodIdx = rest.indexOf(".");
        display = periodIdx !== -1 ? rest.slice(0, periodIdx + 1) : rest;
        // The legend is now two sentences ("...30°C. Protéjase de la luz."), so
        // carry on to the end of the light sentence when it follows.
        const tail = periodIdx !== -1 ? rest.slice(periodIdx + 1) : "";
        const lm = tail.match(/^\s*prot[eé]jase[^.]*\.?/i);
        if (lm) display = rest.slice(0, periodIdx + 1) + lm[0];
      }
      onArtwork.push({
        panel: b.panel,
        full,
        text: display.slice(0, 170),
      });
    }

  const has = (t) => {
    const target = foldDegree(squash(t));
    return (
      readingText.includes(target) ||
      onArtwork.some((x) => foldDegree(x.full).includes(target))
    );
  };
  const sentenceOk = has(sentence);
  // Whether the "Almacenamiento:" LABEL is present is its own, separate
  // question from whether the sentence after it matches -- checking has(full)
  // (the label AND the exact sentence together) made a correct label read as
  // absent whenever the sentence itself had so much as a stray space, because
  // the combined string could no longer match. Confirmed 2026-09-13 against a
  // real execution where the report showed "(label absent)" directly beside a
  // found value that visibly begins with "Almacenamiento:".
  const labelled = has(label);

  const r = evidenceRecorder();
  // The sentence itself: required wording from the query, Spanish wording from
  // SOP 3.1.1. Both sides and the panel it sits on are reported either way.
  const where = onArtwork.length
    ? place(onArtwork[0].panel, onArtwork.map((x) => x.text).join(" | "))
    : { value: null, note: "no storage text found on this component" };
  r.check(
    "the storage sentence must match character-for-character",
    {
      value: sentence,
      ...SRC.sop("3.1.1", "required sentence also stated in query 1-17"),
    },
    where,
    sentenceOk,
  );
  // The label is an SOP inclusion the query does not demand, so it is recorded
  // as its own constraint with its own verdict rather than folded into the one
  // above -- that way "sentence right, label missing" is legible as exactly that.
  r.add(
    'SOP 3.1.1 also prefixes the sentence with "Almacenamiento:"',
    { value: "Almacenamiento:", ...SRC.sop("3.1.1") },
    place(
      onArtwork.length ? onArtwork[0].panel : null,
      labelled ? "Almacenamiento:" : "(label absent)",
    ),
    labelled ? "pass" : "not_applicable",
  );
  for (const x of onArtwork) delete x.full;
  return evResult(
    "1-17",
    r,
    {
      required_sentence: sentence,
      sentence_matches: sentenceOk,
      label_present: labelled,
      artwork_storage_text: onArtwork,
    },
    {
      reference:
        "Query 1-17 for the required sentence; SOP 3.1.1 for the Spanish wording.",
      note: labelled
        ? 'The "Almacenamiento:" label is present, as SOP 3.1.1 words it.'
        : 'The "Almacenamiento:" label is absent. SOP 3.1.1 includes it, but query 1-17 requires only ' +
          "the sentence, so this is reported and not failed.",
    },
  );
}

// -- 1-35: required safety statements ----------------------------------------
// The query says "compare each against the corresponding required safety
// statement string" without listing them. These are the SOP's safety legends
// that apply to every secondary pack.
function check1_35(corpus, componentType) {
  if (!legendScopeApplies(componentType))
    return outOfLegendScope("1-35", componentType);
  // A Foil is not secondary packing, and SOP 3.1.2 names only Tube/Sachet as
  // primary packing. The Foil has its OWN inclusion list in SOP 2.5: trade
  // name, route, composition, STORAGE, code, registration, logo, address and
  // the lot/mfg/exp box. Keep-out-of-reach and the insert reference are not on
  // it -- so 1-17 rightly applies to a foil (storage IS listed) while these
  // two statements do not.
  if (/foil/i.test(String(componentType || "")))
    return {
      rule_id: "1-35",
      query_text: LIVE_QUERY_TEXT["1-35"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note:
        "SOP 2.5 lists what a foil must carry, and neither the keep-out-of-reach statement nor the " +
        "insert reference is on that list. Storage is, which is why 1-17 still applies here.",
    };
  const readingText = foldDegree(squash(corpus.reading || ""));
  const present = (key) => {
    const target = foldDegree(squash(SOP_LEGENDS[key].es));
    if (readingText.includes(target)) return "reading order";
    for (const b of corpus.blockTexts)
      if (foldDegree(squash(b.text)).includes(target)) return b.panel;
    return null;
  };

  const failed = [];
  const checked = [];

  // Always required.
  const reach = present("keep_out_of_reach");
  // Say WHAT differs when the sentence is printed but not exactly as the SOP
  // words it. Execution ##### (AC0000 label): "Producto medicinal, manténgase
  // fuera del alcance de los niños" with no closing full stop was reported as
  // "not found on this component", which sent the reviewer hunting for a
  // statement that was there. Still a fail (the rule is character-for-character,
  // punctuation included) -- only the finding now states the real difference.
  let reachPrinted = null;
  if (!reach) {
    const lax = (x) =>
      foldDegree(squash(x)).toLowerCase().replace(/[.,;:¡!¿?]/g, "").replace(/\s+/g, " ");
    const want = lax(SOP_LEGENDS.keep_out_of_reach.es);
    const hay = lax(corpus.reading || "");
    const at = hay.indexOf(want);
    if (at >= 0) {
      const raw = foldDegree(squash(corpus.reading || ""));
      const m = raw.match(/Producto\s+medicinal[\s\S]{0,90}?ni[ñn]os\.?/i);
      reachPrinted = m ? squash(m[0]) : want;
    }
  }
  checked.push({
    legend: SOP_LEGENDS.keep_out_of_reach.label,
    required: SOP_LEGENDS.keep_out_of_reach.es,
    found: !!reach,
    panel: reach,
  });
  if (!reach)
    failed.push({
      constraint:
        "required safety statement must appear exactly as worded in the SOP",
      legend: SOP_LEGENDS.keep_out_of_reach.label,
      required: SOP_LEGENDS.keep_out_of_reach.es,
      found: reachPrinted
        ? "printed as \"" + reachPrinted + "\" -- wording matches but punctuation differs"
        : null,
    });

  // The insert reference is EITHER/OR, not both. SOP 3.1.1 gives the general
  // form "Para informacion adicional: Ver inserto adjunto." and then, marked
  // "Only for Dry Injection and Dry Suspension", the alternative "Forma de
  // preparacion: Ver inserto adjunto.". Demanding both failed every injection
  // product in the corpus for carrying the correct one of the two.
  const addl = present("additional_info");
  const prep = present("preparation");
  checked.push({
    legend: "Insert reference (either form)",
    accepted: [SOP_LEGENDS.additional_info.es, SOP_LEGENDS.preparation.es],
    found: addl
      ? SOP_LEGENDS.additional_info.es
      : prep
        ? SOP_LEGENDS.preparation.es
        : null,
    panel: addl || prep || null,
    form: addl ? "general" : prep ? "dry injection / dry suspension" : null,
  });
  if (!addl && !prep)
    failed.push({
      constraint:
        "an insert reference must be present in one of its two approved forms",
      accepted: [SOP_LEGENDS.additional_info.es, SOP_LEGENDS.preparation.es],
      found: null,
    });

  // checked[] already holds every statement this rule looks for, present or
  // not. Emitted as rows so the report shows what was searched for and where
  // it was found -- not just what was missing.
  const r = evidenceRecorder();
  const sop = SRC.sop("3.1.1", "Common Standard Legends, Spanish column");
  r.check(
    "the keep-out-of-reach statement is present, worded as the SOP words it",
    { value: SOP_LEGENDS.keep_out_of_reach.es, ...sop },
    {
      value: reach
        ? SOP_LEGENDS.keep_out_of_reach.es
        : reachPrinted
          ? "printed as \"" + reachPrinted + "\" -- wording matches, punctuation (final full stop) differs"
          : "not found on this component",
      panel:
        typeof reach === "string" && reach !== "reading order" ? reach : null,
      measured_against: reach
        ? "found in " + reach
        : "searched the whole component in reading order",
    },
    !!reach,
  );
  r.check(
    "an insert reference is present, in one of its two approved forms",
    {
      value:
        SOP_LEGENDS.additional_info.es +
        "   OR   " +
        SOP_LEGENDS.preparation.es,
      ...sop,
    },
    {
      value: addl
        ? SOP_LEGENDS.additional_info.es
        : prep
          ? SOP_LEGENDS.preparation.es
          : "neither form found",
      panel:
        typeof (addl || prep) === "string" && (addl || prep) !== "reading order"
          ? addl || prep
          : null,
      measured_against: addl
        ? "the general form, found in " + addl
        : prep
          ? "the dry injection / dry suspension form, found in " + prep
          : "searched the whole component for both approved forms",
    },
    !!(addl || prep),
  );

  return evResult(
    "1-35",
    r,
    { statements_checked: checked },
    { reference: "SOP 3.1.1 Common Standard Legends (Spanish column)" },
  );
}

// -- 1-28: hospital-use statement --------------------------------------------
// The query gates on a CRM flag the webhook does not carry. Rather than skip
// the rule entirely, the artwork is inspected: if it carries the hospital-use
// legend, its wording is verified. Whether the product SHOULD be hospital-use
// still cannot be judged without the flag, and the result says so.
function check1_28(corpus, webhook) {
  const leg = SOP_LEGENDS.hospital_use;
  const target = foldDegree(squash(leg.es));
  const hits = [];
  for (const b of corpus.blockTexts) {
    const full = squash(b.text);
    const t = foldDegree(full);
    if (!/hospital/i.test(t)) continue;
    // Window centred on the match, not a flat slice(0, 90) -- confirmed
    // 2026-10-24 on a real execution (Piperacillin + Tazobactam #####,
    // Outer Carton): the trade name/claim text preceding "[[PLACEHOLDER: SOP wording]]"
    // ("PIPERACILINA + TAZOBACTAM ExamplePharma 4 g + 0.5 g Polvo para solucion
    // inyectable ") alone runs to ~80 characters, so slice(0, 90) cut the
    // text off mid-word through "HOSPITALARIO" and dropped the closing
    // quote entirely. fix1_28's quote-enclosure check (the SOP OVERRIDES
    // block, further down this file) reads this same truncated "text" field
    // and could not even match the literal phrase "[[PLACEHOLDER: SOP wording]]" in it,
    // let alone the quotes around it -- reporting a correctly-quoted
    // statement as having no quotes at all ("(none)[[PLACEHOLDER: SOP wording]](none)").
    // Centring the window on the match keeps the same 90-character budget
    // (so shorter products, where hIdx < 40, see identical output to
    // before) while guaranteeing the phrase and its surrounding quote
    // characters are always inside it regardless of how long the preceding
    // text is.
    const hIdx = full.search(/hospital/i);
    const windowStart = Math.max(0, hIdx - 40);
    hits.push({
      panel: b.panel,
      text: full.slice(windowStart, windowStart + 90),
      exact: t.includes(target),
    });
  }

  // The record's own "presentation" field (and product_use_type, which
  // mirrors it) is the PRIMARY source -- the same field Header Compliance's
  // own "Presentation" cell check already treats as authoritative. The
  // separate additional_data.hospital_use / hospital_use_status pair comes
  // from a CRM junction lookup (additional_data.hospital_use_records_found
  // says how many matching records it found) and is used only as a
  // fallback, because it can default to false/"Commercial" even when the
  // product genuinely IS hospital-use and the junction table simply has no
  // row for it yet. Confirmed 2026-09-24 (execution #####, Metformin
  // #####): presentation="Hospital Use" and product_use_type="Hospital
  // Use" agreed with each other while additional_data said
  // hospital_use:false / hospital_use_status:"Commercial", with
  // hospital_use_records_found:0 -- and hospital_use_records_found is ALSO 0
  // on a different, correctly-Commercial execution (#####), so it is not
  // itself a reliable signal that additional_data should be distrusted; the
  // record's own presentation/product_use_type fields are simply the more
  // direct, more consistently populated source, and win when the two
  // disagree.
  const parseHospitalFlag = (v) =>
    /hospital/i.test(String(v || ""))
      ? true
      : /commercial|comercial/i.test(String(v || ""))
        ? false
        : null;
  const presentationRaw = recordField(webhook, "presentation");
  const productUseTypeRaw = recordField(webhook, "product_use_type");
  const presentationFlag = parseHospitalFlag(presentationRaw);
  const productUseFlag = parseHospitalFlag(productUseTypeRaw);

  // Read as a tri-state -- true / false / absent -- because "false" and "the
  // field was never sent" mean different things and only one of them is a
  // real answer.
  const raw = recordField(webhook, "hospital_use");
  const additionalDataFlag =
    raw === true || raw === "true" || raw === 1 || raw === "1"
      ? true
      : raw === false || raw === "false" || raw === 0 || raw === "0"
        ? false
        : null;
  const additionalDataStatusRaw = recordField(webhook, "hospital_use_status");

  const primaryFlag = presentationFlag !== null ? presentationFlag : productUseFlag;
  const flag = primaryFlag !== null ? primaryFlag : additionalDataFlag;
  const status =
    primaryFlag !== null
      ? String(presentationFlag !== null ? presentationRaw : productUseTypeRaw)
      : additionalDataStatusRaw
        ? String(additionalDataStatusRaw)
        : null;
  // A real, upstream data disagreement -- surfaced, not silently resolved.
  const disagreesWithAdditionalData =
    primaryFlag !== null && additionalDataFlag !== null && additionalDataFlag !== primaryFlag;
  const srcNote =
    (primaryFlag !== null
      ? 'Art Creation record field "' + (presentationFlag !== null ? "presentation" : "product_use_type") + '"'
      : 'Art Creation record field "hospital_use"') +
    (status ? ' ("' + status + '")' : "") +
    (disagreesWithAdditionalData
      ? ' -- disagrees with additional_data.hospital_use_status ("' +
        additionalDataStatusRaw +
        '"); the record\'s own presentation/product_use_type field is treated as authoritative'
      : "");

  // Flag absent. Per the user (2026-10-01): a missing presentation/hospital_use
  // field is itself a data-pipeline failure worth failing loudly on, not a
  // silent no_reference_data that can read as a clean pass once the wording
  // (when present) happens to check out. This applies in BOTH directions --
  // there is no reference to confirm the pack is correctly Commercial OR
  // correctly hospital-use, so neither can be waved through.
  if (flag === null) {
    if (!hits.length)
      return {
        rule_id: "1-28",
        query_text: LIVE_QUERY_TEXT["1-28"] || null,
        verdict: "fail",
        failed_constraints: [
          {
            constraint:
              "whether this product is entitled to carry a hospital-use statement",
            required: "a presentation/hospital_use value from the Art Creation record",
            found: "not supplied",
          },
        ],
        found: {
          hospital_use_statement_on_artwork: false,
          hospital_use_flag: null,
        },
        note:
          "The record carries no presentation/product_use_type/hospital_use field, so whether this product " +
          "should be Commercial or hospital-use cannot be confirmed either way. Treated as a fail rather than " +
          "a silent no_reference_data, since missing source data is itself a defect to surface.",
      };
    const rw = evidenceRecorder();
    const sopSrc = SRC.sop("3.1.1", "Common Standard Legends, Spanish column");
    hits.forEach((h, i) => {
      rw.check(
        "hospital-use statement, instance " +
          (i + 1) +
          " of " +
          hits.length +
          " (panel " +
          h.panel +
          ") - wording",
        { value: leg.es, ...sopSrc },
        {
          value: h.text,
          panel: h.panel,
          measured_against:
            "the SOP wording, compared ignoring only degree-sign form",
        },
        h.exact,
      );
    });
    rw.add(
      "whether this product is entitled to carry a hospital-use statement",
      {
        value: null,
        ...SRC.none(
          "The Art Creation record carries no hospital_use flag in this run.",
        ),
      },
      {
        value: "cannot be determined",
        measured_against: 'record field "hospital_use" was not supplied',
      },
      "fail",
    );
    return evResult(
      "1-28",
      rw,
      {
        hospital_use_flag: null,
        hospital_use_statement_on_artwork: true,
        instances: hits,
      },
      {
        reference: "SOP 3.1.1 Common Standard Legends (Spanish column)",
        note:
          "The record carries no presentation/hospital_use field, so entitlement cannot be confirmed -- failed " +
          "on missing source data, even though the WORDING of the statement that IS present is verified below.",
      },
    );
  }

  // The query's own text says "if CRM flag is FALSE, return N/A", but a
  // Commercial pack carrying the hospital-use statement anyway is a real,
  // gradeable defect -- the two are mutually exclusive, not merely
  // unrelated. Per the team (2026-09-24): both directions of this rule must
  // actually be checked, not just the hospital-use-required direction --
  // Commercial products must NOT carry "[[PLACEHOLDER: SOP wording]]", the same way a
  // hospital-use product must carry it. Confirmed against a real execution
  // (#####, Amlodipine #####): hospital_use=false, status="Commercial", and
  // the artwork correctly has no hospital-use statement -- this is now
  // graded PASS instead of silently returning N/A.
  if (flag === false) {
    const rf = evidenceRecorder();
    rf.check(
      "a Commercial product must not carry the hospital-use statement",
      { value: "not present", ...SRC.webhook("hospital_use") },
      {
        value: hits.length
          ? "present on " + hits.length + " panel(s): " + hits.map((h) => h.panel).join(", ")
          : "not present",
        measured_against:
          'every text block on the component, searched for "hospital"; the record ' +
          "marks this product as Commercial (" + srcNote + ")",
      },
      hits.length === 0,
    );
    hits.forEach((h, i) => {
      rf.add(
        "hospital-use statement, instance " + (i + 1) + " of " + hits.length + " (panel " + h.panel + ")",
        {
          value: null,
          ...SRC.none(
            "The record marks this product as Commercial, so no hospital-use statement should be present at all.",
          ),
        },
        { value: h.text, panel: h.panel },
        "fail",
      );
    });
    return evResult(
      "1-28",
      rf,
      {
        hospital_use_flag: false,
        hospital_use_status: status,
        hospital_use_statement_on_artwork: hits.length > 0,
        instances: hits,
      },
      {
        reference: "SOP 3.1.1 Common Standard Legends (Spanish column)",
        note: hits.length
          ? "The record marks this product as NOT hospital-use" +
            (status ? " (" + status + ")" : "") +
            ", but the artwork carries a hospital-use statement anyway -- this contradicts the record and " +
            "is a genuine defect: " +
            hits.map((h) => '"' + h.text + '" on panel ' + h.panel).join("; ")
          : "The record marks this product as NOT hospital-use" +
            (status ? " (" + status + ")" : "") +
            ", and the artwork correctly carries no hospital-use statement.",
      },
    );
  }

  // Flag is TRUE: the statement is required, and required verbatim.
  if (!hits.length) {
    const rm = evidenceRecorder();
    rm.check(
      "a hospital-use product carries the hospital-use statement",
      {
        value: leg.es,
        ...SRC.sop("3.1.1", "Common Standard Legends, Spanish column"),
      },
      {
        value: "not found anywhere on this component",
        measured_against:
          'every text block on the component, searched for "hospital"; the record ' +
          "marks this product as hospital-use (" +
          srcNote +
          ")",
      },
      false,
    );
    return evResult(
      "1-28",
      rm,
      {
        hospital_use_flag: true,
        hospital_use_status: status,
        hospital_use_statement_on_artwork: false,
      },
      {
        reference: "SOP 3.1.1 Common Standard Legends (Spanish column)",
        note: "The record marks this product as hospital-use, so the statement is mandatory and it is absent.",
      },
    );
  }

  const rt = evidenceRecorder();
  const sopRef = SRC.sop("3.1.1", "Common Standard Legends, Spanish column");
  rt.check(
    "a hospital-use product carries the hospital-use statement",
    { value: leg.es, ...sopRef },
    {
      value:
        "present on " +
        hits.length +
        " panel(s): " +
        hits.map((h) => h.panel).join(", "),
      measured_against:
        "the record marks this product as hospital-use (" + srcNote + ")",
    },
    true,
  );
  hits.forEach((h, i) => {
    rt.check(
      "hospital-use statement, instance " +
        (i + 1) +
        " of " +
        hits.length +
        " (panel " +
        h.panel +
        ") - wording",
      { value: leg.es, ...sopRef },
      {
        value: h.text,
        panel: h.panel,
        measured_against:
          "the SOP wording, compared ignoring only degree-sign form",
      },
      h.exact,
    );
  });
  return evResult(
    "1-28",
    rt,
    {
      hospital_use_flag: true,
      hospital_use_status: status,
      hospital_use_statement_on_artwork: true,
      instances: hits,
    },
    {
      reference: "SOP 3.1.1 Common Standard Legends (Spanish column)",
      note:
        "The record marks this product as hospital-use, so both presence and wording are graded. Reference: " +
        srcNote +
        ".",
    },
  );
}

// -- lists taken from the query text, not held here ---------------------------
//
// Several rules name their own subject matter, and hardcoding those names meant
// a query edit silently had no effect and a new ingredient was silently
// ignored. They are parsed out of the live text instead, the same way every
// numeric threshold already is.
//
//   1-24  "Check for presence of: Tartrazine, Sodium (any compound), Alcohol..."
//   1-29  "any ingredient classified as a preservative (e.g., Benzalkonium
//          Chloride, Methylparaben, Propylparaben, Thimerosal, Chlorobutanol)"
//   3-2   "any color names (e.g., Titanium Dioxide, Sunset Yellow, ...)"
//
// A parenthesised "e.g." list is explicitly open-ended, so it is treated as a
// seed rather than a closed set, and the result says which list was used.
function namedList(queryText, introRe) {
  const t = squash(queryText);
  const m = t.match(introRe);
  if (!m || !m[1]) return [];
  return (
    m[1]
      // A separator, not nothing: "Alcohol (Ethanol/Benzyl Alcohol)" collapsed to
      // "Alcohol Ethanol" when the bracket simply vanished.
      .replace(/\((?:e\.?g\.?,?\s*)?/gi, ", ")
      .replace(/\)/g, ", ")
      .split(/,|\bor\b|\band\b|\/|;/)
      .map((x) =>
        squash(x).replace(/^(?:e\.?g\.?|any compound|any source)\.?$/i, ""),
      )
      .map((x) => x.replace(/\bany compound\b|\bany source\b/gi, "").trim())
      .filter((x) => x.length > 2 && /[A-Za-zÀ-ÿ]/.test(x))
  );
}

// -- Excipient warnings: the SOP's own tables --------------------------------
//
// SOP 3.4.1 (8 rows) applies to CARTON AND INSERT; SOP 3.4.2 (40 rows) to the
// INSERT ONLY. Scope matters as much as wording -- applying 3.4.2 to a carton
// fails every carton for missing a warning the SOP never asked it to carry,
// which is exactly what happened when this rule was driven from the European
// Commission annex instead.
//
// The annex was the wrong authority: these packs are for Guatemala, Honduras,
// El Salvador, Nicaragua, the Dominican Republic, Panama and Costa Rica, and
// the SOP carries the wording actually used there. The annex wanted
//   "Este medicamento contiene x mg de sodio (componente principal de la sal de
//    mesa/para cocinar) en cada <unidad de dosis>"
// while the artwork reads
//   "CEFOTAXIMA ExamplePharma 1 g Polvo para uso parenteral contiene 48 mg (2 mmol)
//    de sodio"
// -- the same statement in the local convention. Requiring the EU string
// produced 12 failures against compliant artwork.
//
// Fields: s section  sc scope (CI = carton+insert, I = insert only)
//         n name  a aliases  w acceptable wordings
const SOP_EXCIPIENT_WARNINGS = /* [[PLACEHOLDER: excipient warning wordings from the company SOP (section, scope, name, aliases, wordings). Production table has 49 entries; shape kept, values removed.]] */ [
  {
    s: "[[PLACEHOLDER]]",
    sc: "[[PLACEHOLDER]]",
    n: "[[PLACEHOLDER]]",
    a: ["[[PLACEHOLDER]]"],
    w: ["[[PLACEHOLDER]]"],
  },
  // ... 48 more entries in production
];

// -- EU excipients annex, Spanish column (111 rows) ---------------------------
//
// The European Commission guideline "Excipients in the labelling and package
// leaflet of medicinal products for human use", ES sheet. This is the
// government-approved list of WHICH excipients require a warning and WHAT that
// warning has to convey, and it is broader than the SOP's own tables (111 rows
// vs 48), so both are consulted.
//
// What it is NOT is a source of required wording for these markets. Its text is
// European:
//   annex   "Este medicamento contiene x mg de sodio (componente principal de
//            la sal de mesa/para cocinar) en cada <unidad de dosis>"
//   artwork "CEFOTAXIMA ExamplePharma 1 g Polvo para uso parenteral contiene 48 mg
//            (2 mmol) de sodio"
// Both say the same thing. Requiring the annex string verbatim failed
// compliant artwork 12 times, so presence is judged on CONTENT (see
// conceptTerms below) and the wording of both sources is shown for reference.
//
// Parsing note if this is regenerated: the route sits in the "Actualizado a"
// column on 54 of the 111 rows, so read by header name with a fallback.
// ENGLISH side added 2026-09-05 from the same Commission workbook (sheets "EN"
// and "ES", which are aligned row for row). Each entry now carries:
//     n / a / r / t / w   Spanish name, aliases, route, threshold, warning
//     en / er / ew        English name, route, warning
// so a check can compare against the language the artwork is actually in.
//
// 108 of the 111 entries were matched and all 108 had an English warning. The
// three that were not are damage from the original generation, not gaps in the
// sheet: "3 mg/kg/dia", "35 mg/kg/dia" and "Topica" are a threshold and a route
// that were captured as excipient NAMES. They are left as they were.
const EU_EXCIPIENTS = [
  {
    n: "Aprotinina",
    en: "Aprotinin",
    er: "Topical",
    ew: "May cause hypersensitivity or severe allergic reactions.",
    a: ["Aprotinina"],
    r: "Tópica",
    t: "Cero",
    w: "Puede producir hipersensibilidad o provocar reacciones de tipo alérgico graves.",
  },
  {
    n: "Aceite de Arachis (aceite de cacahuete)",
    en: "Arachis oil (peanut oil)",
    er: "All",
    ew: "<Medicinal product> contains arachis oil (peanut oil). If you are allergic to peanut or soya, do not use this medicinal product.",
    a: ["Aceite de Arachis (aceite de cacahuete)", "Aceite de Arachis"],
    r: "Todas las vias de administración",
    t: "Cero",
    w: "<Medicamento> contiene aceite de Arachis (aceite de cacahuete). No utilizar este medicamento en caso de alergia al cacahuete o a la soja.",
  },
  {
    n: "Aspartamo (E 951)",
    en: "Aspartame (E 951)",
    er: "Oral",
    ew: "This medicine contains x mg aspartame in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nAspartame is a source of phenylalanine. It may be harmful if you have phenylketonuria (PKU), a rare genetic disorder in which phenylalanine builds up because the body cannot remove it properly.",
    a: ["Aspartamo (E 951)", "E 951", "Aspartamo"],
    r: "Oral",
    t: "Cero",
    w: "Este medicamento contiene x mg de aspartamo en cada <unidad de dosis><unidad de volumen> <equivalente a x mg/<peso><volumen>>.\r \r El aspartamo contiene una fuente de fenilalanina que puede ser perjudicial en caso de padecer fenilcetonuria (FCN), una enfermedad genética rara en la que la fenilalanina se acumula debido a que el organismo no es capaz de eliminarla correctamente.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] / / ej.: / Tartrazina (E 102) / Amarillo anaranjado S (E 110) / Azorubina, carmoisina (E 122) / Amaranto (E 123) / Ponceau 4R, rojo Cochinilla A (E 124) / Negro Brillante BN, negro PN (E 151)",
    en: "Azo colouring agents\n\ne.g.:\nTartrazine (E 102)\nSunset yellow FCF (E 110)\nAzorubine, carmoisine (E 122)\nAmaranth (E 123)\nPonceau 4R, cochineal Red A (E 124)\nBrilliant black BN, black PN (E 151)",
    er: "Oral",
    ew: "May cause allergic reactions.",
    a: [
      "[[PLACEHOLDER: SOP wording]]",
      "Tartrazina (E 102)",
      "E 102",
      "Tartrazina",
      "Amarillo anaranjado S (E 110)",
      "E 110",
      "Amarillo anaranjado S",
      "Azorubina",
      "carmoisina (E 122)",
      "E 122",
      "carmoisina",
      "Amaranto (E 123)",
      "E 123",
      "Amaranto",
      "Ponceau 4R",
      "rojo Cochinilla A (E 124)",
      "E 124",
      "rojo Cochinilla A",
      "Negro Brillante BN",
      "negro PN (E 151)",
      "E 151",
      "negro PN",
    ],
    r: "Oral",
    t: "Cero",
    w: "Puede provocar reacciones de tipo alérgico.",
  },
  {
    n: "Bálsamo de Perú",
    en: "Balsam of Peru",
    er: "Topical",
    ew: "May cause skin reactions.",
    a: ["Bálsamo de Perú"],
    r: "Tópica",
    t: "Cero",
    w: "Puede provocar reacciones en la piel.",
  },
  {
    n: "Cloruro de benzalconio",
    en: "Benzalkonium chloride",
    er: "All",
    ew: "This medicine contains x mg benzalkonium chloride in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Cloruro de benzalconio"],
    r: "Todas las vias de administración",
    t: "Cero",
    w: "Este medicamento contiene x mg de cloruro de benzalconio en cada <unidad de dosis><unidad de volumen> <equivalente a x mg/<peso><volumen>.",
  },
  {
    n: "Cloruro de benzalconio",
    en: "Benzalkonium chloride",
    er: "All",
    ew: "This medicine contains x mg benzalkonium chloride in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Cloruro de benzalconio"],
    r: "Oftálmica",
    t: "Cero",
    w: "El cloruro de benzalconio se puede absorber por las lentes de contacto blandas y puede alterar el color de las lentes de contacto. Retirar las lentes de contacto antes de usar este medicamento y. esperar 15 minutos antes de volver a colocarlas. \r \r El cloruro de benzalconio puede causar irritación ocular, especialmente si padece de ojo seco u otras enfermedades de la córnea (capa transparente de la zona frontal del ojo). Consulte a su médico si siente una sensación extraña, escozor o dolor en el ojo después de usar este medicamento.",
  },
  {
    n: "Cloruro de benzalconio",
    en: "Benzalkonium chloride",
    er: "All",
    ew: "This medicine contains x mg benzalkonium chloride in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Cloruro de benzalconio"],
    r: "Nasal",
    t: "Cero",
    w: "El cloruro de benzalconio puede causar irritación o inflamación dentro de la nariz, especialmente cuando se usa durante un tratamiento a largo plazo.",
  },
  {
    n: "Cloruro de benzalconio",
    en: "Benzalkonium chloride",
    er: "All",
    ew: "This medicine contains x mg benzalkonium chloride in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Cloruro de benzalconio"],
    r: "Inhalatoria",
    t: "Cero",
    w: "El cloruro de benzalconio puede provocar sibilancias y dificultades respiratorias (broncoespasmo), especialmente en pacientes con asma.",
  },
  {
    n: "Cloruro de benzalconio",
    en: "Benzalkonium chloride",
    er: "All",
    ew: "This medicine contains x mg benzalkonium chloride in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Cloruro de benzalconio"],
    r: "Tópica",
    t: "Cero",
    w: "El cloruro de benzalconio puede provocar irritación en la piel.\r \r No aplicar este medicamento en el pecho durante la lactancia ya que podría pasar al bebé.",
  },
  {
    n: "Cloruro de benzalconio",
    en: "Benzalkonium chloride",
    er: "All",
    ew: "This medicine contains x mg benzalkonium chloride in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Cloruro de benzalconio"],
    r: "Bucal, rectal y vaginal",
    t: "Cero",
    w: "El cloruro de benzalconio puede provocar irritación local.",
  },
  {
    n: "Acido benzoico (E 210) y benzoatos: / / ej.: / Benzoato de Sodio (E 211) / Benzoato de Potasio (E 212)",
    en: "Benzoic acid (E 210) and benzoates\n\ne.g.:\nSodium benzoate (E 211)\nPotassium benzoate (E 212)",
    er: "All",
    ew: "This medicine contains x mg <benzoic acid/benzoate salt> in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "Acido benzoico (E 210) y benzoatos",
      "E 210",
      "Acido benzoico y benzoatos",
      "Benzoato de Sodio (E 211)",
      "E 211",
      "Benzoato de Sodio",
      "Benzoato de Potasio (E 212)",
      "E 212",
      "Benzoato de Potasio",
    ],
    r: "Todas las vias de administración",
    t: "Cero",
    w: "Este medicamento contiene x mg de <ácido benzoico/ sal de ácido benzoico> en cada <unidad de dosis><unidad de volumen> <equivalente a x mg/<peso><volumen>>.",
  },
  {
    n: "Acido benzoico (E 210) y benzoatos: / / ej.: / Benzoato de Sodio (E 211) / Benzoato de Potasio (E 212)",
    en: "Benzoic acid (E 210) and benzoates\n\ne.g.:\nSodium benzoate (E 211)\nPotassium benzoate (E 212)",
    er: "All",
    ew: "This medicine contains x mg <benzoic acid/benzoate salt> in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "Acido benzoico (E 210) y benzoatos",
      "E 210",
      "Acido benzoico y benzoatos",
      "Benzoato de Sodio (E 211)",
      "E 211",
      "Benzoato de Sodio",
      "Benzoato de Potasio (E 212)",
      "E 212",
      "Benzoato de Potasio",
    ],
    r: "Oral, parenteral",
    t: "Cero",
    w: "El <ácido benzoico/ sal de ácido benzoico> puede aumentar el riesgo de ictericia (coloración amarillenta de la piel y los ojos) en los recién nacidos (hasta de 4 semanas de edad).",
  },
  {
    n: "Acido benzoico (E 210) y benzoatos: / / ej.: / Benzoato de Sodio (E 211) / Benzoato de Potasio (E 212)",
    en: "Benzoic acid (E 210) and benzoates\n\ne.g.:\nSodium benzoate (E 211)\nPotassium benzoate (E 212)",
    er: "All",
    ew: "This medicine contains x mg <benzoic acid/benzoate salt> in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "Acido benzoico (E 210) y benzoatos",
      "E 210",
      "Acido benzoico y benzoatos",
      "Benzoato de Sodio (E 211)",
      "E 211",
      "Benzoato de Sodio",
      "Benzoato de Potasio (E 212)",
      "E 212",
      "Benzoato de Potasio",
    ],
    r: "Tópica",
    t: "Cero",
    w: "El <ácido benzoico/ sal de ácido benzoico> puede provocar irritación local.",
  },
  {
    n: "Acido benzoico (E 210) y benzoatos: / / ej.: / Benzoato de Sodio (E 211) / Benzoato de Potasio (E 212)",
    en: "Benzoic acid (E 210) and benzoates\n\ne.g.:\nSodium benzoate (E 211)\nPotassium benzoate (E 212)",
    er: "All",
    ew: "This medicine contains x mg <benzoic acid/benzoate salt> in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "Acido benzoico (E 210) y benzoatos",
      "E 210",
      "Acido benzoico y benzoatos",
      "Benzoato de Sodio (E 211)",
      "E 211",
      "Benzoato de Sodio",
      "Benzoato de Potasio (E 212)",
      "E 212",
      "Benzoato de Potasio",
    ],
    r: "Tópica",
    t: "Cero",
    w: "El <ácido benzoico/sal de ácido benzoico> puede aumentar el riesgo de ictericia (coloración amarillenta de la piel y los ojos) en los recién nacidos (hasta de 4 semanas de edad).",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Benzyl alcohol",
    er: "All",
    ew: "This medicine contains x mg benzyl alcohol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nBenzyl alcohol may cause allergic reactions.",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Todas las vias de administración",
    t: "Cero",
    w: "Este medicamento contiene x mg de alcohol bencílico en cada <unidad de dosis><unidad de volumen> <equivalente a x mg/<peso><volumen>>.\r \r El alcohol bencílico puede provocar reacciones alérgicas.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Benzyl alcohol",
    er: "All",
    ew: "This medicine contains x mg benzyl alcohol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nBenzyl alcohol may cause allergic reactions.",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Oral, parenteral",
    t: "Cero",
    w: 'El alcohol bencílico se ha relacionado con el riesgo de efectos adversos graves que incluyen problemas respiratorios ("síndrome de jadeo") en niños. \r \r No administre este medicamento a su recién nacido (hasta de 4 semanas de edad) a menos que se lo haya recomendado su médico.',
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Benzyl alcohol",
    er: "All",
    ew: "This medicine contains x mg benzyl alcohol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nBenzyl alcohol may cause allergic reactions.",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Oral, parenteral",
    t: "Cero",
    w: "Este producto no se debe utilizar durante más de una semana en niños menores de 3 años de edad a menos que se lo indique su médico o farmacéutico.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Benzyl alcohol",
    er: "All",
    ew: "This medicine contains x mg benzyl alcohol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nBenzyl alcohol may cause allergic reactions.",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Oral, parenteral",
    t: "Cero",
    w: "Consulte a su médico o farmacéutico si está embarazada o en periodo de lactancia. Esto es debido a que se pueden acumular grandes cantidades de alcohol bencílico en su organismo y provocar efectos adversos (acidosis metabólica).",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Benzyl alcohol",
    er: "All",
    ew: "This medicine contains x mg benzyl alcohol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nBenzyl alcohol may cause allergic reactions.",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Oral, parenteral",
    t: "Cero",
    w: "Consulte a su médico o farmacéutico si tiene enfermedades de hígado o riñón. Esto es debido a que se pueden acumular en el organismo grandes cantidades de alcohol bencílico y provocar efectos adversos (acidosis metabólica).",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Benzyl alcohol",
    er: "All",
    ew: "This medicine contains x mg benzyl alcohol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nBenzyl alcohol may cause allergic reactions.",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Tópica",
    t: "Cero",
    w: "El alcohol bencílico puede provocar irritación local moderada.",
  },
  {
    n: "Aceite de bergamota que contiene bergapteno",
    en: "Bergamot oil (containing\nbergapten)",
    er: "Topical",
    ew: "May increase sensitivity to UV light (natural and artificial sunlight).",
    a: ["Aceite de bergamota que contiene bergapteno"],
    r: "Tópica",
    t: "Cero",
    w: "Puede aumentar la sensibilidad a la luz UV (luz diurna natural o artificial).",
  },
  {
    n: "Ácido bórico (y boratos)",
    en: "Boric acid (and borates)",
    er: "All",
    ew: "This medicine should not be given to a child younger than 2 years without medical advice, as it contains boron and may impair fertility in the future.",
    a: ["Ácido bórico (y boratos)", "Ácido bórico"],
    r: "Todas las vias de administración",
    t: "1 mg B/día*",
    w: "Este medicamento no se debe administrar a niños menores de 2 años de edad sin consultar antes con su médico, ya que contiene boro y puede afectar a la fertilidad en el futuro.",
  },
  {
    n: "Ácido bórico (y boratos)",
    en: "Boric acid (and borates)",
    er: "All",
    ew: "This medicine should not be given to a child younger than 2 years without medical advice, as it contains boron and may impair fertility in the future.",
    a: ["Ácido bórico (y boratos)", "Ácido bórico"],
    r: "Todas las vias de administración",
    t: "3 mg B/día*",
    w: "Este medicamento no se debe administrar a niños menores de 12 años de edad sin consultar antes con su médico, ya que contiene boro y puede afectar a la fertilidad en el futuro.",
  },
  {
    n: "Ácido bórico (y boratos)",
    en: "Boric acid (and borates)",
    er: "All",
    ew: "This medicine should not be given to a child younger than 2 years without medical advice, as it contains boron and may impair fertility in the future.",
    a: ["Ácido bórico (y boratos)", "Ácido bórico"],
    r: "Todas las vias de administración",
    t: "7 mg B/día*",
    w: "Este medicamento no se debe administrar a niños menores de 18 años de edad sin consultar antes con su médico, ya que contiene boro y puede afectar a la fertilidad en el futuro.\r \r Si está embarazada, consulte con su médico antes de tomar este medicamento, ya que por su contenido en boro puede resultar perjudicial para su bebé.",
  },
  {
    n: "Bronopol",
    en: "Bronopol",
    er: "Topical",
    ew: "May cause local skin reactions (e.g. contact dermatitis).",
    a: ["Bronopol"],
    r: "Tópica",
    t: "Cero",
    w: "Puede provocar reacciones locales en la piel (ej. dermatitis de contacto).",
  },
  {
    n: "Butil hidroxianisol (E 320)",
    en: "Butylated hydroxyanisole (E 320)",
    er: "Topical",
    ew: "May cause local skin reactions (e.g. contact dermatitis), or irritation to the eyes and mucous membranes.",
    a: ["Butil hidroxianisol (E 320)", "E 320", "Butil hidroxianisol"],
    r: "Tópica",
    t: "Cero",
    w: "Puede provocar reacciones locales en la piel (como dermatitis de contacto) o irritación de los ojos y membranas mucosas.",
  },
  {
    n: "Butil hidroxitolueno (E 321)",
    en: "Butylated hydroxytoluene (E 321)",
    er: "Topical",
    ew: "May cause local skin reactions (e.g. contact dermatitis), or irritation to the eyes and mucous membranes.",
    a: ["Butil hidroxitolueno (E 321)", "E 321", "Butil hidroxitolueno"],
    r: "Tópica",
    t: "Cero",
    w: "Puede provocar reacciones locales en la piel (como dermatitis de contacto) o irritación de los ojos y membranas mucosas.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] incluyendo alcohol cetílico",
    en: "Cetostearyl alcohol including Cetyl alcohol",
    er: "Topical",
    ew: "May cause local skin reactions (e.g. contact dermatitis).",
    a: ["[[PLACEHOLDER: SOP wording]] incluyendo alcohol cetílico"],
    r: "Tópica",
    t: "Cero",
    w: "Puede provocar reacciones locales en la piel (como dermatitis de contacto).",
  },
  {
    n: "Chlorocresol",
    en: "Chlorocresol",
    er: "Topical, parenteral",
    ew: "May cause allergic reactions.",
    a: ["Chlorocresol"],
    r: "Tópica, parenteral",
    t: "Cero",
    w: "Puede provocar reacciones alérgicas.",
  },
  {
    n: "Ciclodextrinas / / ej.: / Alfadex / Betadex (E 459) / γ-ciclodextrina / Sulfobutileter-β-ciclodextrina (SBE-β-CD) / Hidroxipropil betadex / Metilada aleatoriamente-β-ciclodextrina (RM-β-CD)",
    en: "Cyclodextrins\n\ne.g.:\nAlfadex\nBetadex (E 459)\nγ-cyclodextrin\nSulfobutyl-ether-β-cyclodextrin (SBE-β-CD)\nHydroxypropyl betadex\nRandomly methylated β-cyclodextrin (RM-β-CD)",
    er: "All",
    ew: "This medicine contains x mg cyclodextrin(s) in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nDo not use in children less than 2 years old unless recommended by your doctor.",
    a: [
      "Ciclodextrinas",
      "Alfadex",
      "Betadex (E 459)",
      "E 459",
      "Betadex",
      "γ-ciclodextrina",
      "Sulfobutileter-β-ciclodextrina (SBE-β-CD)",
      "Sulfobutileter-β-ciclodextrina",
      "Hidroxipropil betadex",
      "Metilada aleatoriamente-β-ciclodextrina (RM-β-CD)",
      "Metilada aleatoriamente-β-ciclodextrina",
    ],
    r: "Todas las vias de administración",
    t: "20 mg/kg/día",
    w: "Este medicamento contiene x mg de ciclodextrina(s) en cada <unidad de dosis><unidad de volumen> <equivalente a x mg/<peso><volumen>>.\r \r No utilizar en niños menores de 2 años de edad a menos que lo haya recomendado su médico.",
  },
  {
    n: "Ciclodextrinas / / ej.: / Alfadex / Betadex (E 459) / γ-ciclodextrina / Sulfobutileter-β-ciclodextrina (SBE-β-CD) / Hidroxipropil betadex / Metilada aleatoriamente-β-ciclodextrina (RM-β-CD)",
    en: "Cyclodextrins\n\ne.g.:\nAlfadex\nBetadex (E 459)\nγ-cyclodextrin\nSulfobutyl-ether-β-cyclodextrin (SBE-β-CD)\nHydroxypropyl betadex\nRandomly methylated β-cyclodextrin (RM-β-CD)",
    er: "All",
    ew: "This medicine contains x mg cyclodextrin(s) in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nDo not use in children less than 2 years old unless recommended by your doctor.",
    a: [
      "Ciclodextrinas",
      "Alfadex",
      "Betadex (E 459)",
      "E 459",
      "Betadex",
      "γ-ciclodextrina",
      "Sulfobutileter-β-ciclodextrina (SBE-β-CD)",
      "Sulfobutileter-β-ciclodextrina",
      "Hidroxipropil betadex",
      "Metilada aleatoriamente-β-ciclodextrina (RM-β-CD)",
      "Metilada aleatoriamente-β-ciclodextrina",
    ],
    r: "Oral",
    t: "200 mg/kg/día",
    w: "Las ciclodextrinas pueden provocar problemas digestivos como la diarrea.",
  },
  {
    n: "Ciclodextrinas / / ej.: / Alfadex / Betadex (E 459) / γ-ciclodextrina / Sulfobutileter-β-ciclodextrina (SBE-β-CD) / Hidroxipropil betadex / Metilada aleatoriamente-β-ciclodextrina (RM-β-CD)",
    en: "Cyclodextrins\n\ne.g.:\nAlfadex\nBetadex (E 459)\nγ-cyclodextrin\nSulfobutyl-ether-β-cyclodextrin (SBE-β-CD)\nHydroxypropyl betadex\nRandomly methylated β-cyclodextrin (RM-β-CD)",
    er: "All",
    ew: "This medicine contains x mg cyclodextrin(s) in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nDo not use in children less than 2 years old unless recommended by your doctor.",
    a: [
      "Ciclodextrinas",
      "Alfadex",
      "Betadex (E 459)",
      "E 459",
      "Betadex",
      "γ-ciclodextrina",
      "Sulfobutileter-β-ciclodextrina (SBE-β-CD)",
      "Sulfobutileter-β-ciclodextrina",
      "Hidroxipropil betadex",
      "Metilada aleatoriamente-β-ciclodextrina (RM-β-CD)",
      "Metilada aleatoriamente-β-ciclodextrina",
    ],
    r: "Parenteral",
    t: "200 mg/kg/día y utilizado durante > 2 semanas",
    w: "Si padece una insuficiencia renal, consulte con su médico antes de tomar este medicamento.",
  },
  {
    n: "Dextranos / / e.j. / dextrano 1 inyectable, / dextrano 40 inyectable, / dextrano 60 inyectable, / dextrano 70 inyectable",
    en: "Dextrans\n\ne.g.\ndextran 1 for injection,\ndextran 40 for injection,\ndextran 60 for injection,\ndextran 70 for injection",
    er: "Parenteral and inhalation",
    ew: "This medicine contains x mg of dextran(s) <type> in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nDextrans may cause sudden, severe allergic reactions with symptoms including breathing difficulty, swelling, light-headedness, fast heartbeat, sweating and loss of consciousness. Seek medical attention immediately if you experience any of these symptoms.",
    a: [
      "Dextranos",
      "e.j",
      "dextrano 1 inyectable",
      "dextrano 40 inyectable",
      "dextrano 60 inyectable",
      "dextrano 70 inyectable",
    ],
    r: "Parenteral Inhalatoria",
    t: "Cero",
    w: "Este medicamento contiene x mg de dextrano(s) <tipo> en cada <unidad de dosis><unidad de volumen> <equivalente a x mg/<peso><volumen>>.\r \r Los dextranos pueden causar reacciones alérgicas repentinas y graves, con síntomas como dificultad para respirar, hinchazón, mareo, ritmo cardíaco acelerado, sudoración y pérdida del conocimiento. Busque atención médica de inmediato si experimenta alguno de estos síntomas.",
  },
  {
    n: "Dimetilsulfóxido",
    en: "Dimethyl sulphoxide",
    er: "Topical",
    ew: "May be irritant to the skin.",
    a: ["Dimetilsulfóxido"],
    r: "Tópica",
    t: "Cero",
    w: "Puede provocar irritación de la piel.",
  },
  {
    n: "Etanol",
    en: "Ethanol",
    er: "Oral / Parenteral / Inhalation",
    ew: "This medicine contains x mg of alcohol (ethanol) in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>><(y% w/<w><v>)>. The amount in <dose><volume> of this medicine is equivalent to less than A ml beer or B ml wine. \n\nThe small amount of alcohol in this medicine will not have any noticeable effects.",
    a: ["Etanol"],
    r: "Oral Parenteral Inhalatoria",
    t: "Cero",
    w: "Este medicamento contiene x mg de alcohol (etanol) en cada <unidad de dosis><unidad de volumen><que equivale a x mg/<peso><volumen>><(y% p/<p> <v>)>. La cantidad en <dosis> <volumen> de este medicamento es equivalente a menos de A ml de cerveza o B ml de vino.\r \r La pequeña cantidad de alcohol que contiene este medicamento no produce ningún efecto perceptible.",
  },
  {
    n: "Etanol",
    en: "Ethanol",
    er: "Oral / Parenteral / Inhalation",
    ew: "This medicine contains x mg of alcohol (ethanol) in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>><(y% w/<w><v>)>. The amount in <dose><volume> of this medicine is equivalent to less than A ml beer or B ml wine. \n\nThe small amount of alcohol in this medicine will not have any noticeable effects.",
    a: ["Etanol"],
    r: "Oral Parenteral Inhalatoria",
    t: "15 mg/kg por dosis",
    w: "Este medicamento contiene x mg de alcohol (etanol) en cada <unidad de dosis><unidad de volumen><que equivale a x mg/<peso> <volumen>><(y% p/<p><v>)>. La cantidad en <dosis><volumen> de este medicamento es equivalente a menos de A ml de cerveza o B ml de vino.\r \r Es poco probable que la cantidad de alcohol que contiene este medicamento tenga algún efecto perceptible en adultos o adolescentes. Podría tener algunos efectos en niños pequeños, como por ejemplo somnolencia.\r \r La cantidad de alcohol contenida en este medicamento puede alterar el efecto de otros medicamentos. Consulte con su médico o farmacéutico si está tomando otros medicamentos.\r \r Si está embarazada o en periodo de lactancia, consulte con su médico o farmacéutico antes de tomar este medicamento.\r \r Si tiene adicción al alcohol, consulte con su médico o farmacéutico antes de tomar este medicamento.",
  },
  {
    n: "Etanol",
    en: "Ethanol",
    er: "Oral / Parenteral / Inhalation",
    ew: "This medicine contains x mg of alcohol (ethanol) in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>><(y% w/<w><v>)>. The amount in <dose><volume> of this medicine is equivalent to less than A ml beer or B ml wine. \n\nThe small amount of alcohol in this medicine will not have any noticeable effects.",
    a: ["Etanol"],
    r: "Oral Parenteral Inhalatoria",
    t: "75 mg/kg por dosis",
    w: "Este medicamento contiene x mg de alcohol (etanol) en cada <unidad de dosis><unidad de volumen><que equivale a x mg/<peso><volumen>><(y% p/<p><v>) >. La cantidad en <dosis> <volumen> de este medicamento es equivalente a menos de A ml de cerveza o B ml de vino.\r \r El alcohol que contiene este medicamento puede afectar a los niños. Los efectos que pueden aparecer son cambios en el comportamiento y somnolencia. También puede afectar a su capacidad para concentrarse y realizar actividades físicas.\r \r La cantidad de alcohol contenida en este medicamento puede afectar a su capacidad para conducir y utilizar máquinas debido a que puede alterar su criterio y capacidad de reacción.\r \r Si sufre epilepsia o problemas de hígado, consulte a su médico o farmacéutico antes de tomar este medicamento.\r \r La cantidad de alcohol contenida en este medicamento puede alterar el efecto de otros medicamentos. Consulte a su médico o farmacéutico si está tomando otros medicamentos.\r \r Si está embarazada o en periodo de lactancia, consulte con su médico o farmacéutico antes de tomar este medicamento.\r \r Si tiene adicción al alcohol, consulte con su médico o farmacéutico antes de tomar este medicamento.",
  },
  {
    n: "Etanol",
    en: "Ethanol",
    er: "Oral / Parenteral / Inhalation",
    ew: "This medicine contains x mg of alcohol (ethanol) in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>><(y% w/<w><v>)>. The amount in <dose><volume> of this medicine is equivalent to less than A ml beer or B ml wine. \n\nThe small amount of alcohol in this medicine will not have any noticeable effects.",
    a: ["Etanol"],
    r: "Tópica",
    t: "Cero",
    w: "Este medicamento contiene x mg de alcohol (etanol) en cada <unidad de dosis><unidad de volumen><que equivale a x mg/<peso> <volumen>><(y% p/<p><v>).\r \r Puede causar sensación de ardor en piel lesionada.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Formaldehyde",
    er: "Topical",
    ew: "May cause local skin reactions (e.g. contact dermatitis).",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Tópica",
    t: "Cero",
    w: "Puede provocar reacciones locales en la piel (como dermatitis de contacto).",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Formaldehyde",
    er: "Topical",
    ew: "May cause local skin reactions (e.g. contact dermatitis).",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Oral",
    t: "Cero",
    w: "Puede provocar molestias de estómago y diarrea.",
  },
  {
    n: "Fragancias que contienen alérgenos* / / (Ver apéndice)",
    en: "Fragrances containing allergens*\n\n(See appendix)",
    er: "Topical",
    ew: "This medicine contains fragrance with <allergen(s)>*.\n\n<Allergen(s)>* may cause allergic reactions.",
    a: ["Fragancias que contienen alérgenos*", "(Ver apéndice)"],
    r: "Tópica",
    t: "Cero",
    w: "Este medicamento contiene fragancias con <alérgeno(s)>*.\r \r <Alérgeno(s)>* puede provocar reacciones alérgicas.",
  },
  {
    n: "Fructosa",
    en: "Fructose",
    er: "Oral, parenteral",
    ew: "This medicine contains x mg fructose in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Fructosa"],
    r: "Oral, parenteral",
    t: "Cero",
    w: "Este medicamento contiene x mg de fructosa en cada <unidad de dosis><unidad de volumen> <equivalente a x mg/<peso><volumen>>.",
  },
  {
    n: "Fructosa",
    en: "Fructose",
    er: "Oral, parenteral",
    ew: "This medicine contains x mg fructose in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Fructosa"],
    r: "Oral",
    t: "Cero",
    w: "[Si el medicamento está en contacto con los dientes (ej. líquidos orales, pastillas para chupar y comprimidos masticables) y se va a utilizar a largo plazo:]\r La fructosa puede dañar los dientes.",
  },
  {
    n: "Fructosa",
    en: "Fructose",
    er: "Oral, parenteral",
    ew: "This medicine contains x mg fructose in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Fructosa"],
    r: "Intravenosa (IV)",
    t: "Cero",
    w: "Si usted (o su hijo) padecen intolerancia hereditaria a la fructosa (IHF), una enfermedad genética rara, no deben recibir este medicamento. Los pacientes con IHF no pueden descomponer la fructosa de este medicamento, lo que puede provocar efectos adversos graves.\r \r Consulte con su médico antes de recibir este medicamento si usted (o su hijo) padecen IHF o no pueden tomar alimentos o bebidas dulces porque les produce mareos, vómitos o efectos desagradables como hinchazón, calambres en el estómago o diarrea.",
  },
  {
    n: "Fructosa",
    en: "Fructose",
    er: "Oral, parenteral",
    ew: "This medicine contains x mg fructose in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Fructosa"],
    r: "Oral, parenteral (no vía IV)",
    t: "5 mg/kg/día",
    w: "Si su médico le ha indicado que usted (o su hijo) padecen una intolerancia a ciertos azúcares, o se les ha diagnosticado intolerancia hereditaria a la fructosa (IHF), una enfermedad genética rara, en la que el paciente no puede descomponer la fructosa, consulte usted (o su hijo) con su médico antes de tomar este medicamento.",
  },
  {
    n: "Galactosa",
    en: "Galactose",
    er: "Oral, parenteral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["Galactosa"],
    r: "Oral, parenteral",
    t: "Cero",
    w: "Si su médico la ha indicado que padece una intolerancia a ciertos azúcares, consulte con él antes de tomar este medicamento.",
  },
  {
    n: "Galactosa",
    en: "Galactose",
    er: "Oral, parenteral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["Galactosa"],
    r: "Oral, parenteral",
    t: "5 g",
    w: "Contiene x g de galactosa por dosis, lo que debe ser tenido en cuenta en pacientes con diabetes mellitus.",
  },
  {
    n: "Glucosa",
    en: "Glucose",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["Glucosa"],
    r: "Oral",
    t: "Cero",
    w: "Si su médico le ha indicado que padece una intolerancia a ciertos azúcares, consulte con él antes de tomar este medicamento.",
  },
  {
    n: "Glucosa",
    en: "Glucose",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["Glucosa"],
    r: "Oral, parenteral",
    t: "5 g",
    w: "Contiene x g de glucosa por dosis, lo que debe ser tenido en cuenta en pacientes con diabetes mellitus.",
  },
  {
    n: "Glucosa",
    en: "Glucose",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["Glucosa"],
    r: "Líquidos orales, pastillas y comprimidos masticables",
    t: "Cero",
    w: "Puede perjudicar los dientes.",
  },
  {
    n: "Glicerol (E 422)",
    en: "Glycerol (E 422)",
    er: "Oral",
    ew: "May cause headache, stomach upset and diarrhea.",
    a: ["Glicerol (E 422)", "E 422", "Glicerol"],
    r: "Oral",
    t: "10 g por dosis",
    w: "Puede provocar dolor de cabeza, molestias de estómago y diarrea.",
  },
  {
    n: "Glicerol (E 422)",
    en: "Glycerol (E 422)",
    er: "Oral",
    ew: "May cause headache, stomach upset and diarrhea.",
    a: ["Glicerol (E 422)", "E 422", "Glicerol"],
    r: "Rectal",
    t: "1 g",
    w: "Puede tener un ligero efecto laxante.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Heparin (as an excipient)",
    er: "Parenteral",
    ew: "May cause allergic reactions and reduced blood cell counts which may affect the blood clotting system. Patients with a history of heparin-induced allergic reactions should avoid the use of heparin-containing medicines.",
    a: ["[[PLACEHOLDER: SOP wording]]", "Heparina"],
    r: "Parenteral",
    t: "Cero",
    w: "[[PLACEHOLDER: SOP wording]] [[PLACEHOLDER: SOP wording]]",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Invert sugar",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Oral",
    t: "Cero",
    w: "Si su médico la ha indicado que padece una intolerancia a ciertos azúcares, consulte con él antes de tomar este medicamento.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Invert sugar",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Oral",
    t: "5 g",
    w: "Contiene x g de una mezcla de fructosa y glucosa por dosis, lo que debe ser tenido en cuenta en pacientes con diabetes mellitus.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Invert sugar",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Líquidos orales, pastillas y comprimidos masticables",
    t: "Cero",
    w: "Puede perjudicar los dientes.",
  },
  {
    n: "Lactitol (E 966)",
    en: "Lactitol (E 966)",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars contact your doctor before taking this medicinal product.",
    a: ["Lactitol (E 966)", "E 966", "Lactitol"],
    r: "Oral",
    t: "Cero",
    w: "Si su médico la ha indicado que padece una intolerancia a ciertos azúcares, consulte con él antes de tomar este medicamento.",
  },
  {
    n: "Lactitol (E 966)",
    en: "Lactitol (E 966)",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars contact your doctor before taking this medicinal product.",
    a: ["Lactitol (E 966)", "E 966", "Lactitol"],
    r: "Oral",
    t: "10 g",
    w: "Puede tener un ligero efecto laxante.\r \r Valor calórico: 2,1 kcal/g de lactitol.",
  },
  {
    n: "Lactosa",
    en: "Lactose",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["Lactosa"],
    r: "Oral",
    t: "Cero",
    w: "Si su médico la ha indicado que padece una intolerancia a ciertos azúcares, consulte con él antes de tomar este medicamento.",
  },
  {
    n: "Lactosa",
    en: "Lactose",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["Lactosa"],
    r: "Oral",
    t: "5 g",
    w: "Contiene x g de lactosa (x/2 g de glucosa y x/2 g de galactosa) por dosis, lo que debe tenerse en cuenta en pacientes con diabetes mellitus.",
  },
  {
    n: "Látex / Goma natural de látex",
    en: "Latex\nNatural Rubber (latex)",
    er: "All",
    ew: "The container of this medicinal product contains latex rubber. May cause severe allergic reactions.",
    a: ["Látex", "Goma natural de látex"],
    r: "Todas las vias de administración",
    t: "Cero",
    w: "El envase de este medicamento contiene goma de látex. Puede provocar reacciones alérgicas graves.",
  },
  {
    n: "Aceite de castor polioxilado / Aceite de castor polioxil hidrogenado",
    en: "Macrogolglycerol ricinoleate (castor oil polyoxyl) \nMacrogolglycerol hydroxystearate (castor oil polyoxyl hydrogenated)",
    er: "Parenteral",
    ew: "May cause severe allergic reactions.",
    a: [
      "Aceite de castor polioxilado",
      "Aceite de castor polioxil hidrogenado",
    ],
    r: "Parenteral",
    t: "Cero",
    w: "Puede provocar reacciones alérgicas graves.",
  },
  {
    n: "Aceite de castor polioxilado / Aceite de castor polioxil hidrogenado",
    en: "Macrogolglycerol ricinoleate (castor oil polyoxyl) \nMacrogolglycerol hydroxystearate (castor oil polyoxyl hydrogenated)",
    er: "Parenteral",
    ew: "May cause severe allergic reactions.",
    a: [
      "Aceite de castor polioxilado",
      "Aceite de castor polioxil hidrogenado",
    ],
    r: "Oral",
    t: "Cero",
    w: "Puede provocar molestias de estómago y diarrea.",
  },
  {
    n: "Aceite de castor polioxilado / Aceite de castor polioxil hidrogenado",
    en: "Macrogolglycerol ricinoleate (castor oil polyoxyl) \nMacrogolglycerol hydroxystearate (castor oil polyoxyl hydrogenated)",
    er: "Parenteral",
    ew: "May cause severe allergic reactions.",
    a: [
      "Aceite de castor polioxilado",
      "Aceite de castor polioxil hidrogenado",
    ],
    r: "Tópica",
    t: "Cero",
    w: "Puede causar reacciones en la piel.",
  },
  {
    n: "Maltitol (E 965) / Isomaltosa (E 953) (isomaltitol) / Maltitol líquido (jarabe de glucosa hidrogenado)",
    en: "Maltitol (E 965) \nIsomalt (E 953) (isomaltitol)\nMaltitol liquid (hydrogenated glucose syrup)",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: [
      "Maltitol (E 965)",
      "E 965",
      "Maltitol",
      "Isomaltosa (E 953) (isomaltitol)",
      "E 953",
      "Isomaltosa",
      "Maltitol líquido (jarabe de glucosa hidrogenado)",
      "Maltitol líquido",
    ],
    r: "Oral",
    t: "Cero",
    w: "Si su médico le ha indicado que padece una intolerancia a ciertos azúcares, consulte con él antes de tomar este medicamento.",
  },
  {
    n: "Maltitol (E 965) / Isomaltosa (E 953) (isomaltitol) / Maltitol líquido (jarabe de glucosa hidrogenado)",
    en: "Maltitol (E 965) \nIsomalt (E 953) (isomaltitol)\nMaltitol liquid (hydrogenated glucose syrup)",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: [
      "Maltitol (E 965)",
      "E 965",
      "Maltitol",
      "Isomaltosa (E 953) (isomaltitol)",
      "E 953",
      "Isomaltosa",
      "Maltitol líquido (jarabe de glucosa hidrogenado)",
      "Maltitol líquido",
    ],
    r: "Oral",
    t: "10 g",
    w: "Puede tener un ligero efecto laxante.\r \r Valor calórico: 2,3 kcal/g de <maltitol><isomaltosa>.",
  },
  {
    n: "Manitol (E 421)",
    en: "Mannitol (E 421)",
    er: "Oral",
    ew: "May have a mild laxative effect.",
    a: ["Manitol (E 421)", "E 421", "Manitol"],
    r: "Oral",
    t: "10 g",
    w: "Puede tener un ligero efecto laxante.",
  },
  {
    n: "Compuestos mercuriales orgánicos / / ej.: / Tiomersal / Nitrato/acetato/borato de fenilmercurio",
    en: "Organic mercury compounds \n\ne.g.:\nThiomersal\nPhenylmercuric nitrate/acetate/borate",
    er: "Ocular",
    ew: "May cause allergic reactions.",
    a: [
      "Compuestos mercuriales orgánicos",
      "Tiomersal",
      "Nitrato",
      "acetato",
      "borato de fenilmercurio",
    ],
    r: "Ocular",
    t: "Cero",
    w: "Puede provocar reacciones alérgicas.",
  },
  {
    n: "Compuestos mercuriales orgánicos / / ej.: / Tiomersal / Nitrato/acetato/borato de fenilmercurio",
    en: "Organic mercury compounds \n\ne.g.:\nThiomersal\nPhenylmercuric nitrate/acetate/borate",
    er: "Ocular",
    ew: "May cause allergic reactions.",
    a: [
      "Compuestos mercuriales orgánicos",
      "Tiomersal",
      "Nitrato",
      "acetato",
      "borato de fenilmercurio",
    ],
    r: "Tópica",
    t: "Cero",
    w: "Puede provocar reacciones locales en la piel (como dermatitis de contacto) y coloración.",
  },
  {
    n: "Compuestos mercuriales orgánicos / / ej.: / Tiomersal / Nitrato/acetato/borato de fenilmercurio",
    en: "Organic mercury compounds \n\ne.g.:\nThiomersal\nPhenylmercuric nitrate/acetate/borate",
    er: "Ocular",
    ew: "May cause allergic reactions.",
    a: [
      "Compuestos mercuriales orgánicos",
      "Tiomersal",
      "Nitrato",
      "acetato",
      "borato de fenilmercurio",
    ],
    r: "Parenteral",
    t: "Cero",
    w: "Este medicamento contiene (tiomersal) como conservante, por lo que es posible que Ud. o su hijo experimenten una reacción alérgica. Informe a su médico si Ud. /su hijo> tiene alguna alergia conocida.",
  },
  {
    n: "Compuestos mercuriales orgánicos / / ej.: / Tiomersal / Nitrato/acetato/borato de fenilmercurio",
    en: "Organic mercury compounds \n\ne.g.:\nThiomersal\nPhenylmercuric nitrate/acetate/borate",
    er: "Ocular",
    ew: "May cause allergic reactions.",
    a: [
      "Compuestos mercuriales orgánicos",
      "Tiomersal",
      "Nitrato",
      "acetato",
      "borato de fenilmercurio",
    ],
    r: "Parenteral",
    t: "Cero",
    w: "Informe a su médico si Ud. / su hijo ha padecido algún problema de salud después de la administración de una vacuna.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] y sus ésteres / / ej.: / p-hidroxibenzoato de etilo (E 214) / p-hidroxibenzoato sódico de etilo (E 215) / p-hidroxibenzoato de propilo / p-hidroxibenzoato sódico de propilo / p-hidroxibenzoato de metilo (E 218) / p-hidroxibenzoato sódico de metilo (E 219)",
    en: "Parahydroxybenzoates and their esters\n\ne.g.:\nEthyl p-hydroxybenzoate (E 214)\nSodium ethyl p-hydroxybenzoate (E 215)\nPropyl p-hydroxybenzoate\nSodium propyl p-hydroxybenzoate\nMethyl p-hydroxybenzoate (E 218)\nSodium methyl p-hydroxybenzoate (E 219)",
    er: "Oral / Ocular / Topical",
    ew: "May cause allergic reactions (possibly delayed).",
    a: [
      "[[PLACEHOLDER: SOP wording]] y sus ésteres",
      "p-hidroxibenzoato de etilo (E 214)",
      "E 214",
      "p-hidroxibenzoato de etilo",
      "p-hidroxibenzoato sódico de etilo (E 215)",
      "E 215",
      "p-hidroxibenzoato sódico de etilo",
      "p-hidroxibenzoato de propilo",
      "p-hidroxibenzoato sódico de propilo",
      "p-hidroxibenzoato de metilo (E 218)",
      "E 218",
      "p-hidroxibenzoato de metilo",
      "p-hidroxibenzoato sódico de metilo (E 219)",
      "E 219",
      "p-hidroxibenzoato sódico de metilo",
    ],
    r: "Oral Ocular Tópica",
    t: "Cero",
    w: "Puede provocar reacciones alérgicas (posiblemente retardadas).",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] y sus ésteres / / ej.: / p-hidroxibenzoato de etilo (E 214) / p-hidroxibenzoato sódico de etilo (E 215) / p-hidroxibenzoato de propilo / p-hidroxibenzoato sódico de propilo / p-hidroxibenzoato de metilo (E 218) / p-hidroxibenzoato sódico de metilo (E 219)",
    en: "Parahydroxybenzoates and their esters\n\ne.g.:\nEthyl p-hydroxybenzoate (E 214)\nSodium ethyl p-hydroxybenzoate (E 215)\nPropyl p-hydroxybenzoate\nSodium propyl p-hydroxybenzoate\nMethyl p-hydroxybenzoate (E 218)\nSodium methyl p-hydroxybenzoate (E 219)",
    er: "Oral / Ocular / Topical",
    ew: "May cause allergic reactions (possibly delayed).",
    a: [
      "[[PLACEHOLDER: SOP wording]] y sus ésteres",
      "p-hidroxibenzoato de etilo (E 214)",
      "E 214",
      "p-hidroxibenzoato de etilo",
      "p-hidroxibenzoato sódico de etilo (E 215)",
      "E 215",
      "p-hidroxibenzoato sódico de etilo",
      "p-hidroxibenzoato de propilo",
      "p-hidroxibenzoato sódico de propilo",
      "p-hidroxibenzoato de metilo (E 218)",
      "E 218",
      "p-hidroxibenzoato de metilo",
      "p-hidroxibenzoato sódico de metilo (E 219)",
      "E 219",
      "p-hidroxibenzoato sódico de metilo",
    ],
    r: "Parenteral Inhalatoria",
    t: "Cero",
    w: "Puede provocar reacciones alérgicas (posiblemente retardadas) y, excepcionalmente broncoespasmo.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Phenylalanine",
    er: "All",
    ew: "This medicine contains x mg phenylalanine in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nPhenylalanine may be harmful if you have phenylketonuria (PKU), a rare genetic disorder in which phenylalanine builds up because the body cannot remove it properly.",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Todas las vias de administración",
    t: "Cero",
    w: "Este medicamento contiene x mg de fenilalanina en cada <unidad de dosis><unidad de volumen> <equivalente a x mg/<peso><volumen>>.\r \r La fenilalanina puede ser perjudicial en caso de padecer fenilcetonuria (FCN), una enfermedad genética rara en la que la fenilalanina se acumula debido a que el organismo no es capaz de eliminarla correctamente.",
  },
  {
    n: "Tampon fosfato",
    en: "Phosphate buffers",
    er: "Ocular",
    ew: "This medicine contains x mg phosphates in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nIf you suffer from severe damage to the clear layer at the front of the eye (the cornea), phosphates may cause in very rare cases cloudy patches on the cornea due to calcium build-up during treatment.",
    a: ["Tampon fosfato"],
    r: "Oftálmica",
    t: "Cero",
    w: "Este medicamento contiene x mg de fosfatos en cada <unidad de dosis><unidad de volumen> <equivalente a x mg/<peso><volumen>>.\r \r Si sufre de daño grave en la capa trasparente de la parte frontal del ojo (córnea) el tratamiento con fosfatos, en casos muy raros, puede provocar parches nublados en la córnea debido al calcio.",
  },
  {
    n: "Polisorbatos / / e.j.: / PS 20 (E 432) / PS 80 (E 433) / PS 40 (E 434) / PS 60 (E 435) / PS 65 (E 436) / PS 85",
    en: "Polysorbates\ne.g.: \nPS 20 (E 432) PS 80 (E 433)\nPS 40 (E 434)\nPS 60 (E 435) PS 65 (E 436) \nPS 85",
    er: "Parenteral",
    ew: "This medicine contains x mg of polysorbate <type> in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.  Polysorbates may cause allergic reactions. Tell your doctor if <you have><your child has> any known allergies.",
    a: [
      "Polisorbatos",
      "e.j",
      "PS 20 (E 432)",
      "E 432",
      "PS 20",
      "PS 80 (E 433)",
      "E 433",
      "PS 80",
      "PS 40 (E 434)",
      "E 434",
      "PS 40",
      "PS 60 (E 435)",
      "E 435",
      "PS 60",
      "PS 65 (E 436)",
      "E 436",
      "PS 65",
      "PS 85",
    ],
    r: "Parenteral",
    t: "Cero",
    w: "Este medicamento contiene x mg de polisorbato <tipo> en cada <unidad de dosis><unidad de volumen> <equivalente a x mg/<peso><volumen>>.\r \r Los polisorbatos pueden causar reacciones alérgicas. Informe a su médico si <tiene><su hijo tiene> cualquier alergia conocida.",
  },
  {
    n: "3 mg/kg/día / / (Cantidad total de todos los polisorbatos en el medicamento)",
    a: [
      "3 mg",
      "día",
      "(Cantidad total de todos los polisorbatos en el medicamento)",
    ],
    r: "",
    t: "",
    w: "Los polisorbatos pueden tener un efecto en el corazón y en la circulación sanguínea (p. ej. latidos cardíacos irregulares o anormales, o tensión arterial baja).",
  },
  {
    n: "35 mg/kg/día / / (Cantidad total de todos los polisorbatos en el medicamento)",
    a: [
      "35 mg",
      "día",
      "(Cantidad total de todos los polisorbatos en el medicamento)",
    ],
    r: "",
    t: "",
    w: "Los polisorbatos pueden tener un efecto en el hígado.\r \r Pregunte a su médico o farmacéutico si sufre alguna enfermedad hepática.",
  },
  {
    n: "Tópica",
    a: ["Tópica"],
    r: "",
    t: "Cero",
    w: "Los polisorbatos pueden causar reacciones alérgicas.",
  },
  {
    n: "Potasio",
    en: "Potassium",
    er: "Parenteral",
    ew: "This medicine contains potassium, less than 1 mmol (39 mg) per <dose>, i.e. essentially ‘potassium-free’.",
    a: ["Potasio"],
    r: "Parenteral",
    t: "Menos de 1 mmol por dosis",
    w: "Este medicamento contiene potasio, menos de 1 mmol (39 mg/) por <dosis>; esto es, esencialmente “exento de potasio”.",
  },
  {
    n: "Potasio",
    en: "Potassium",
    er: "Parenteral",
    ew: "This medicine contains potassium, less than 1 mmol (39 mg) per <dose>, i.e. essentially ‘potassium-free’.",
    a: ["Potasio"],
    r: "Oral, parenteral",
    t: "1 mmol por dosis",
    w: "Este medicamento contiene x mmol (ó y mg) de potasio por <dosis>, lo que debe tenerse en cuenta en pacientes con insuficiencia renal o en pacientes con dietas pobres en potasio.",
  },
  {
    n: "Potasio",
    en: "Potassium",
    er: "Parenteral",
    ew: "This medicine contains potassium, less than 1 mmol (39 mg) per <dose>, i.e. essentially ‘potassium-free’.",
    a: ["Potasio"],
    r: "Intravenosa (IV)",
    t: "30 mmol/l",
    w: "Puede producir dolor en el lugar de la inyección.",
  },
  {
    n: "Prolina",
    en: "Proline",
    er: "All routes of administration",
    ew: "This medicine contains x mg of proline in each <dosage unit>/<unit volume> <which is equivalent to x mg/<weight><volume>>. Proline may be harmful for patients with hyperprolinaemia, a rare genetic disorder in which proline builds up in the body. If you (or your child) have hyperprolinaemia, do not use this medicine unless your doctor has recommended it.",
    a: ["Prolina"],
    r: "Todas las vías de administración",
    t: "Cero",
    w: "Este medicamento contiene x mg de prolina en cada <unidad de dosis>/<unidad de volumen> <equivalente a x mg/<peso><volumen>>. \r La prolina puede ser perjudicial en pacientes con hiperprolinemia, una enfermedad genética rara en la que la prolina se acumula en el organismo. \r Si usted (o su hijo) padece hiperprolinemia, no utilice este medicamento a menos que su médico se lo recomiende.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
    en: "Propylene glycol (E 1520) and esters of propylene glycol",
    er: "All",
    ew: "This medicine contains x mg propylene glycol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
      "[[PLACEHOLDER: SOP wording]] y ésteres de propilenglicol",
    ],
    r: "Todas las vias de administración",
    t: "1 mg/kg/día",
    w: "Este medicamento contiene x mg de propilenglicol en cada <unidad de dosis><unidad de volumen> <equivalente a x mg/<peso><volumen>>.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
    en: "Propylene glycol (E 1520) and esters of propylene glycol",
    er: "All",
    ew: "This medicine contains x mg propylene glycol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
      "[[PLACEHOLDER: SOP wording]] y ésteres de propilenglicol",
    ],
    r: "Oral, parenteral",
    t: "1 mg/kg/día",
    w: "Si el bebé tiene menos de 4 semanas de edad, consulte a su médico o farmacéutico, en particular si al bebé se le han administrado otros medicamentos que contengan propilenglicol o alcohol.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
    en: "Propylene glycol (E 1520) and esters of propylene glycol",
    er: "All",
    ew: "This medicine contains x mg propylene glycol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
      "[[PLACEHOLDER: SOP wording]] y ésteres de propilenglicol",
    ],
    r: "Oral, parenteral",
    t: "50 mg/kg/día",
    w: "Si el niño tiene menos de 5 años de edad, consulte a su médico o farmacéutico, en particular si se le han administrado otros medicamentos que contengan propilenglicol o alcohol.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
    en: "Propylene glycol (E 1520) and esters of propylene glycol",
    er: "All",
    ew: "This medicine contains x mg propylene glycol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
      "[[PLACEHOLDER: SOP wording]] y ésteres de propilenglicol",
    ],
    r: "Oral, parenteral",
    t: "50 mg/kg/día",
    w: "Si está embarazada o en período de lactancia, no tome este medicamento a menos que esté recomendado por su médico. Su médico puede realizarle revisiones adicionales, mientras esté tomando este medicamento.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
    en: "Propylene glycol (E 1520) and esters of propylene glycol",
    er: "All",
    ew: "This medicine contains x mg propylene glycol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
      "[[PLACEHOLDER: SOP wording]] y ésteres de propilenglicol",
    ],
    r: "Oral, parenteral",
    t: "50 mg/kg/día",
    w: "Si padece insuficiencia hepática o renal, no tome este medicamento a menos que esté recomendado por su médico. Su médico puede realizarle revisiones adicionales mientras esté tomando este medicamento.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
    en: "Propylene glycol (E 1520) and esters of propylene glycol",
    er: "All",
    ew: "This medicine contains x mg propylene glycol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
      "[[PLACEHOLDER: SOP wording]] y ésteres de propilenglicol",
    ],
    r: "Oral, parenteral",
    t: "500 mg/kg/día",
    w: "El propilenglicol en este medicamento puede producir efectos parecidos a los que se producen al beber alcohol e incrementar la probabilidadde estos efectos adversos.\r \r No usar este medicamento en niños menores de 5 años.\r \r Utilice este medicamento sólo si se lo ha recomendado su médico. Su médico puede realizarle revisiones adicionales mientras esté tomando este medicamento.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
    en: "Propylene glycol (E 1520) and esters of propylene glycol",
    er: "All",
    ew: "This medicine contains x mg propylene glycol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
      "[[PLACEHOLDER: SOP wording]] y ésteres de propilenglicol",
    ],
    r: "Tópica",
    t: "50 mg/kg/día",
    w: "El propilen glicol puede provocar irritación en la piel.\r \r No utilizar este medicamento en bebes menores de 4 semanas con heridas abiertas o grandes áreas de piel dañada (como quemaduras) sin consultar antes con su médico o farmacéutico.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
    en: "Propylene glycol (E 1520) and esters of propylene glycol",
    er: "All",
    ew: "This medicine contains x mg propylene glycol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: [
      "[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol",
      "[[PLACEHOLDER: SOP wording]] y ésteres de propilenglicol",
    ],
    r: "Tópica",
    t: "500 mg/kg/día",
    w: "El propilenglicol puede provocar irritación en la piel.\r \r Este medicamento contiene propilenglicol, no utilizar en heridas abiertas o grandes áreas de piel dañada (como quemaduras) sin consultar antes con su médico o farmacéutico.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Sesame oil",
    er: "All",
    ew: "May rarely cause severe allergic reactions.",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Todas las vias de administración",
    t: "Cero",
    w: "Raramente puede producir reacciones alérgicas graves.",
  },
  {
    n: "Sodio",
    en: "Sodium",
    er: "Oral, parenteral",
    ew: "This medicine contains less than 1 mmol sodium (23 mg) per <dosage unit><unit volume>, that is to say essentially ‘sodium-free’.",
    a: ["Sodio"],
    r: "Oral, parenteral",
    t: "Menos de 1 mmol (23 mg) por dosis",
    w: "Este medicamento contiene menos de 1 mmol de sodio (23 mg) por <unidad de dosis><unidad de volumen>; esto es, esencialmente “exento de sodio”.",
  },
  {
    n: "Sodio",
    en: "Sodium",
    er: "Oral, parenteral",
    ew: "This medicine contains less than 1 mmol sodium (23 mg) per <dosage unit><unit volume>, that is to say essentially ‘sodium-free’.",
    a: ["Sodio"],
    r: "Oral, parenteral",
    t: "1 mmol (23 mg) por dosis",
    w: "Este medicamento contiene x mg de sodio (componente principal de la sal de mesa/para cocinar) en cada <unidad de dosis><unidad de volumen>. Esto equivale al y% de la ingesta diaria máxima de sodio recomendada para un adulto.",
  },
  {
    n: "Sodio",
    en: "Sodium",
    er: "Oral, parenteral",
    ew: "This medicine contains less than 1 mmol sodium (23 mg) per <dosage unit><unit volume>, that is to say essentially ‘sodium-free’.",
    a: ["Sodio"],
    r: "Oral, parenteral",
    t: "17 mmol (391 mg) en la dosis máxima diaria",
    w: "Consulte con su médico o farmacéutico si necesita <Z> o más <unidad de dosis> diaria por un período prolongado especialmente si le han recomendado una dieta baja en sal (sodio).",
  },
  {
    n: "Laurilsulfato de sodio",
    en: "Sodium laurilsulfate",
    er: "Cutaneous",
    ew: "This medicine contains x mg sodium laurilsulfate in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.\n\nSodium laurilsulfate may cause local skin reactions (such as stinging or burning sensation) or increase skin reactions caused by other products when applied on the same area.",
    a: ["Laurilsulfato de sodio"],
    r: "Tópica",
    t: "Cero",
    w: "Este medicamento contiene x mg de lauril sulfato de sodio en cada <unidad de dosis><unidad de volumen> <equivalente a x/mg/<peso><volumen>>.\r \r El laurilsulfato de sodio puede provocar reacciones cutáneas locales (como picazón o sensación de ardor) o aumentar las reacciones cutáneas provocadas por otros medicamentos cuando se aplican en la misma zona.",
  },
  {
    n: "Acido sórbico (E 200) y sus sales",
    en: "Sorbic acid (E 200) and salts",
    er: "Topical",
    ew: "May cause local skin reactions, (e.g. contact dermatitis).",
    a: [
      "Acido sórbico (E 200) y sus sales",
      "E 200",
      "Acido sórbico y sus sales",
    ],
    r: "Tópica",
    t: "Cero",
    w: "Puede provocar reacciones locales en la piel (como dermatitis de contacto).",
  },
  {
    n: "Sorbitol (E 420)",
    en: "Sorbitol (E 420)",
    er: "Oral, parenteral",
    ew: "This medicine contains x mg sorbitol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Sorbitol (E 420)", "E 420", "Sorbitol"],
    r: "Oral, parenteral",
    t: "Cero",
    w: "Este medicamento contiene x mg de sorbitol en cada <unidad de dosis><unidad de volumen> <equivalente a x/mg/<peso><volumen>>.",
  },
  {
    n: "Sorbitol (E 420)",
    en: "Sorbitol (E 420)",
    er: "Oral, parenteral",
    ew: "This medicine contains x mg sorbitol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Sorbitol (E 420)", "E 420", "Sorbitol"],
    r: "Intravenosa (IV)",
    t: "Cero",
    w: "El sorbitol es una fuente de fructosa. Si usted (o su hijo) padecen intolerancia hereditaria a la fructosa (IHF), una enfermedad genética rara, no deben recibir este medicamento. Los pacientes con IHF no pueden descomponer la fructosa, lo que puede provocar efectos adversos graves.\r \r Consulte con su médico antes de recibir este medicamento si usted (o su hijo) padecen IHF o no pueden tomar alimentos o bebidas dulces porque les produce mareos, vómitos o efectos desagradables como hinchazón, calambres en el estómago o diarrea.",
  },
  {
    n: "Sorbitol (E 420)",
    en: "Sorbitol (E 420)",
    er: "Oral, parenteral",
    ew: "This medicine contains x mg sorbitol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Sorbitol (E 420)", "E 420", "Sorbitol"],
    r: "Oral, parenteral (no vía IV)",
    t: "5 mg/kg/día",
    w: "El sorbitol es una fuente de fructosa. Si su médico le ha indicado que usted (o su hijo) padecen una intolerancia a ciertos azúcares, o se les ha diagnosticado intolerancia hereditaria a la fructosa (IHF), una enfermedad genética rara, en la que el paciente no puede descomponer la fructosa, consulte usted (o su hijo) con su médico antes de tomar este medicamento.",
  },
  {
    n: "Sorbitol (E 420)",
    en: "Sorbitol (E 420)",
    er: "Oral, parenteral",
    ew: "This medicine contains x mg sorbitol in each <dosage unit><unit volume> <which is equivalent to x mg/<weight><volume>>.",
    a: ["Sorbitol (E 420)", "E 420", "Sorbitol"],
    r: "Oral",
    t: "140 mg/kg/día",
    w: "El sorbitol puede provocar malestar gastrointestinal y un ligero efecto laxante.",
  },
  {
    n: "Aceite de soja / Aceite de soja hidrogenado",
    en: "Soya oil \nHydrogenated soya oil",
    er: "All",
    ew: "<Medicinal product> contains soya oil. If you are allergic to peanut or soya, do not use this medicinal product.",
    a: ["Aceite de soja", "Aceite de soja hidrogenado"],
    r: "Todas las vias de administración",
    t: "Cero",
    w: "<Medicamento> contiene aceite de soja. No utilizar este medicamento en caso de alergia al cacahuete o a la soja.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]]",
    en: "Stearyl alcohol",
    er: "Topical",
    ew: "May cause local skin reactions (e.g. contact dermatitis).",
    a: ["[[PLACEHOLDER: SOP wording]]"],
    r: "Tópica",
    t: "Cero",
    w: "Puede provocar reacciones locales en la piel (ej. dermatitis de contacto).",
  },
  {
    n: "Sacarosa",
    en: "Sucrose",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["Sacarosa"],
    r: "Oral",
    t: "Cero",
    w: "Si su médico le ha indicado que padece una intolerancia a ciertos azúcares, consulte con él antes de tomar este medicamento.",
  },
  {
    n: "Sacarosa",
    en: "Sucrose",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["Sacarosa"],
    r: "Oral",
    t: "5 g",
    w: "Contiene x g de sacarosa por dosis, lo que debe ser tenido en cuenta en pacientes con diabetes mellitus.",
  },
  {
    n: "Sacarosa",
    en: "Sucrose",
    er: "Oral",
    ew: "If you have been told by your doctor that you have an intolerance to some sugars, contact your doctor before taking this medicinal product.",
    a: ["Sacarosa"],
    r: "Líquidos orales, pastillas para chupar y com-primidos masti-cables",
    t: "Cero",
    w: "Puede perjudicar los dientes.",
  },
  {
    n: "Sulfitos, incluyendo [[PLACEHOLDER: SOP wording]]s / / ej.: / Dióxido de Azufre (E 220) / Sulfito de Sodio (E 221) / Bisulfito de sodio (E 222) / Metabisulfito de Sodio (E 223) / Metabisulfito de Potasio (E 224) / Bisulfito de Potasio (E 228)",
    en: "Sulphites including metabisulphites\n\ne.g.:\nSulphur dioxide (E 220) \nSodium sulphite (E 221) \nSodium bisulphite (E 222)\nSodium metabisulphite (E 223) \nPotassium metabisulphite (E 224)\nPotassium bisulphite (E 228)",
    er: "Oral / Parenteral / Inhalation",
    ew: "May rarely cause severe hypersensitivity reactions and bronchospasm.",
    a: [
      "Sulfitos",
      "incluyendo [[PLACEHOLDER: SOP wording]]s",
      "Dióxido de Azufre (E 220)",
      "E 220",
      "Dióxido de Azufre",
      "Sulfito de Sodio (E 221)",
      "E 221",
      "Sulfito de Sodio",
      "Bisulfito de sodio (E 222)",
      "E 222",
      "Bisulfito de sodio",
      "Metabisulfito de Sodio (E 223)",
      "E 223",
      "Metabisulfito de Sodio",
      "Metabisulfito de Potasio (E 224)",
      "E 224",
      "Metabisulfito de Potasio",
      "Bisulfito de Potasio (E 228)",
      "E 228",
      "Bisulfito de Potasio",
    ],
    r: "Oral Parenteral Inhalatoria",
    t: "Cero",
    w: "Raramente puede provocar reacciones de hipersensibilidad graves y broncoespasmo.",
  },
  {
    n: "[[PLACEHOLDER: SOP wording]] (que contiene gluten)",
    en: "Wheat starch (containing gluten)",
    er: "Oral",
    ew: "This medicine contains only very low levels of gluten (from wheat starch)<. It is regarded as ‘gluten-free’*> and is very unlikely to cause problems if you have coeliac disease.\n\nOne <dosage unit> contains no more than x micrograms of gluten. \n\nIf you have wheat allergy (different from coeliac disease) you should not take this medicine.\n\n[* The statement ’gluten-free’ applies only if the gluten content in the medicinal product is less than 20 ppm.]",
    a: ["[[PLACEHOLDER: SOP wording]] (que contiene gluten)", "[[PLACEHOLDER: SOP wording]]"],
    r: "Oral",
    t: "Cero",
    w: "Este medicamento contiene niveles muy bajos de gluten (procedente de almidón de trigo)<. Se considera “sin gluten”*> y es muy poco probable que le cause problemas si padece la enfermedad celíaca.\r \r Una <unidad de dosis> no contiene más de x microgramos de gluten.\r \r Si usted padece alergia al trigo (distinta de la enfermedad celíaca) no debe tomar este medicamento.\r \r \r [* La declaración “sin gluten” se aplica sólo si el contenido de gluten en el medicamento es de menos de 20 ppm.]",
  },
  {
    n: "Grasa de lana (lanolina)",
    en: "Wool fat (lanolin)",
    er: "Topical",
    ew: "May cause local skin reactions (e.g. contact dermatitis).",
    a: ["Grasa de lana (lanolina)", "Grasa de lana"],
    r: "Tópica",
    t: "Cero",
    w: "Puede provocar reacciones locales en la piel (como dermatitis de contacto).",
  },
  {
    n: "Xilitol (E 967)",
    en: "Xylitol (E 967)",
    er: "Oral",
    ew: "May have a laxative effect.\n\nCalorific value 2.4 kcal/g xylitol.",
    a: ["Xilitol (E 967)", "E 967", "Xilitol"],
    r: "Oral",
    t: "10 g",
    w: "Puede tener un ligero efecto laxante.\r \r Valor calórico: 2,4 kcal/g de xilitol.",
  },
];

// A wording is a whole sentence from the SOP, but artwork wraps and hyphenates,
// so it is matched on its longest distinctive run rather than end to end. A run
// must either name the excipient or be long enough that it cannot be generic
// boilerplate -- "Este medicamento contiene" appears on every pack and matching
// it reported warnings as present when nothing specific was there.
function warningFragments(wording, aliasWords) {
  const words = (aliasWords || []).map((w) => w.toLowerCase());
  return String(wording || "")
    .split(/<[^>]*>|\bx\s*mg\b|\bX\b|\u2026|\.{3}|_{2,}/)
    .map((f) => squash(f).replace(/^[\s,;:.()\/"-]+|[\s,;:(\/"-]+$/g, ""))
    .filter((f) => {
      if (f.length < 20) return false;
      const low = f.toLowerCase();
      if (words.some((w) => w.length > 4 && low.includes(w))) return true;
      return f.length >= 45;
    })
    .sort((a, b) => b.length - a.length);
}

// Is the warning PRESENT, regardless of how it is worded?
//
// The user's point, and it is the right one: a warning that says the same thing
// in different words is still the warning. So presence is judged on the
// clinically distinctive terms a warning cannot be expressed without --
// "fenilalanina", "fenilcetonuricos", "ictericia", "dermatitis",
// "broncoespasmo", "celiacos" -- rather than on the sentence as a string.
//
// Common words are excluded, so "Este medicamento contiene" on its own can
// never satisfy anything: those are the words every warning shares and they
// carry no information about WHICH warning is present.
const WARNING_STOPWORDS = new Set([
  "medicamento",
  "medicamentos",
  "este",
  "esta",
  "contiene",
  "contienen",
  "puede",
  "pueden",
  "debe",
  "deben",
  "para",
  "como",
  "cada",
  "unidad",
  "dosis",
  "volumen",
  "administrar",
  "administra",
  "utilizar",
  "utilizarse",
  "usarse",
  "producir",
  "provocar",
  "aumentar",
  "incluir",
  "incluira",
  "tomarse",
  "tenerse",
  "cuenta",
  "tratamiento",
  "pacientes",
  "paciente",
  "personas",
  "ninos",
  "nino",
  "adultos",
  "menores",
  "mayor",
  "menor",
  "anos",
  "meses",
  "caso",
  "casos",
  "siguiente",
  "cantidad",
  "riesgo",
  "reacciones",
  "reaccion",
  "local",
  "locales",
  "grave",
  "graves",
  "ligeramente",
  "cuando",
  "sobre",
  "entre",
  "otros",
  "otras",
  "desde",
  "hasta",
  "segun",
  "equivalente",
  "aproximadamente",
  "recomendada",
  "diaria",
  "consecutivos",
  "medica",
  "medico",
  "atencion",
  "precaucion",
  "contraindicado",
  "leyenda",
  "igual",
  "similar",
  "siguientes",
  "decir",
  "alguna",
  "fuente",
  "derivados",
  "trazas",
  "exceda",
  "incluye",
  "considerar",
  "combinada",
  "todas",
  "fuentes",
  "depende",
  "capacidad",
  "producto",
  "quimico",
  "probabilidad",
  "desarrollar",
  "reciben",
  "altas",
  "bajo",
  "peso",
  "nacer",
  "desconoce",
  "minima",
  "toxica",
  "administrada",
  "administrado",
]);

// A concept term only counts as part of THIS excipient's warning if it sits
// near the excipient itself. Searching the whole component for the term matched
// "si es alergico al acido ascorbico" -- body copy from a different section --
// and reported a sodium warning as present on artwork that has none.
//
// The window is a sentence-ish neighbourhood either side of the mention, which
// is where a warning about a substance is actually printed.
const WARNING_WINDOW_CHARS = 220;

function conceptNearMention(hay, aliasKey, concepts) {
  let from = 0;
  while (true) {
    const at = hay.indexOf(aliasKey, from);
    if (at < 0) return null;
    const lo = Math.max(0, at - WARNING_WINDOW_CHARS);
    const hi = Math.min(
      hay.length,
      at + aliasKey.length + WARNING_WINDOW_CHARS,
    );
    const window = hay.slice(lo, hi);
    const hit = concepts.find((c) => window.includes(c));
    if (hit) return { term: hit, window: window, at };
    from = at + aliasKey.length;
  }
}

function conceptTerms(wording) {
  const seen = new Set();
  for (const raw of String(wording || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z]+/)) {
    if (raw.length < 7 || WARNING_STOPWORDS.has(raw)) continue;
    seen.add(raw);
  }
  return [...seen];
}

// Which SOP rows govern THIS component.
function sopWarningsFor(componentType) {
  // SOP 3.4.2 (insert only) now reproduces the EU excipient table, handled through EU_EXCIPIENTS
  // (route, threshold, "Information for the Package Leaflet" wording). The older "I" rows kept in
  // SOP_EXCIPIENT_WARNINGS are no longer in the SOP (none of their wordings exist in the SOP text of
  // 2026-11-12), so only the 3.4.1 rows ("CI") are the SOP's own list.
  return SOP_EXCIPIENT_WARNINGS.filter((r) => r.sc === "CI");
}

// Every reference for one excipient, from both sources, merged by alias. The EU
// annex says a warning is REQUIRED; the SOP gives the local wording where it
// has a row. An annex row with no SOP counterpart still requires a warning.
function referencesFor(stems, componentType) {
  const hit = (row) => {
    const names = deaccent(row.a.join(" | "));
    return stems.some((st) => names.includes(deaccent(st).slice(0, 5)));
  };
  const out = [];
  const seen = new Set();
  const push = (rec) => {
    const key = rec.src + "|" + rec.name;
    if (seen.has(key)) return; // one entry per source row
    seen.add(key);
    out.push(rec);
  };
  for (const row of sopWarningsFor(componentType).filter(hit))
    push({
      src: "sop",
      section: "SOP " + row.s,
      name: row.n,
      aliases: row.a,
      wordings: row.w,
      scope: row.sc === "I" ? "insert only" : "carton and insert",
    });
  // Insert-only (2026-09-22, per the team) -- same reasoning as
  // strictWarningRefs above: the SOP's own 3.4.1 list is the complete,
  // closed set of what a CARTON must warn about, so the broader EU annex is
  // not consulted for a component that is not the Insert.
  if (/insert/i.test(String(componentType || "")))
    for (const row of EU_EXCIPIENTS.filter(hit))
      push({
        src: "eu",
        section: "SOP 3.4.2",
        name: row.n,
        aliases: row.a,
        wordings: [row.w],
        route: row.r,
        threshold: row.t,
      });
  return out;
}

const deaccent = (t) =>
  String(t == null ? "" : t)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

// The shared namedList() strips parentheses, which other rules want but this
// one cannot afford: "Alcohol (Ethanol/Benzyl Alcohol)" arrived as the bare word
// "Alcohol", and a term that is only a category word matched every alcohol row
// in the SOP -- pulling in Alcohol cetoestearilico and Alcohol estearilico,
// which the query never named.
//
// Splitting on top-level commas only keeps each term with its qualifier.
function flaggedExcipientTerms(queryText) {
  const m = squash(queryText || "").match(/presence of:\s*([^.]+)\./i);
  if (!m || !m[1]) return [];
  const terms = [];
  let depth = 0,
    cur = "";
  for (const ch of m[1]) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      terms.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  terms.push(cur);
  return terms
    .map((t) => squash(t))
    .filter((t) => t.length > 2 && /[A-Za-z\u00c0-\u00ff]/.test(t));
}

// -- 1-24: flagged excipients must carry their mandatory warning ------------
//
// WHICH excipients to flag: the query text.
// WHETHER a warning is required: the EU annex (government-approved) and SOP
//   3.4.1 / 3.4.2, merged -- the annex is broader, the SOP is scoped to
//   component type and carries the local wording.
// WHETHER it is present: judged on CONTENT, not on matching either source's
//   sentence, because a warning worded differently is still the warning.
function check1_24(corpus, componentType) {
  const wanted = flaggedExcipientTerms(LIVE_QUERY_TEXT["1-24"]);
  if (!wanted.length)
    return skipResult(
      "1-24",
      "No excipient list could be read from the query text.",
    );

  const scopeNote = /insert/i.test(String(componentType || ""))
    ? "SOP 3.4.1 and 3.4.2 both apply to an insert; the EU annex applies throughout."
    : "Only SOP 3.4.1 applies to this component (3.4.2 is insert-only); the EU annex applies throughout.";

  const hay = deaccent(
    foldDegree(
      squash(corpus.reading || "") +
        " " +
        (corpus.columnBlocks || []).map((c) => squash(c.text)).join(" "),
    ),
  );

  const r = evidenceRecorder();
  const flagged = [];

  for (const term of wanted) {
    // A parenthetical can go either way, and assuming it always narrows drops
    // half the list:
    //   "Alcohol (Ethanol/Benzyl Alcohol)"  NARROWS  -> etanol, bencilico
    //   "Sodium (any compound)"             WIDENS   -> sodio
    // The qualifier is preferred when it names something specific, else the
    // head word. Taking the head word regardless matched every alcohol row in
    // the SOP, including ones the query never named.
    const EN_ES = {
      ethanol: "etanol",
      sodium: "sodio",
      benzyl: "bencilico",
      tartrazine: "tartrazina",
    };
    const GENERIC = new Set([
      "alcohol",
      "compound",
      "compounds",
      "source",
      "sources",
      "colour",
      "color",
      "colours",
      "colors",
      "salt",
      "salts",
      "any",
      "other",
      "others",
    ]);
    const specificStems = (text) => [
      ...new Set(
        squash(text || "")
          .toLowerCase()
          .split(/[^a-z\u00e0-\u00ff]+/)
          .filter((w) => w.length >= 4 && !GENERIC.has(w))
          .map((w) => EN_ES[w] || w),
      ),
    ];
    const parenMatch = squash(term).match(/\(([^)]*)\)/);
    const innerStems = specificStems(parenMatch ? parenMatch[1] : "");
    const stems = innerStems.length
      ? innerStems
      : specificStems(squash(term).replace(/\s*\([^)]*\)/g, ""));
    if (!stems.length) {
      r.add(
        'the query flags "' +
          term +
          '" but names no specific compound, ' +
          "so no reference row can be tied to it",
        null,
        { value: "the term is only a category word" },
        "no_reference_data",
      );
      continue;
    }

    const refs = referencesFor(stems, componentType);
    // Group by excipient so the SOP row and the annex row for the same
    // substance produce ONE requirement, not two.
    const groups = new Map();
    for (const ref of refs) {
      // The reference's OWN name has to be on the artwork. A bare stem match
      // attributed #####'s "Alcohol cetoestearilico" to the benzyl-alcohol
      // rows and failed three components for a warning about a substance the
      // product does not contain.
      const alias = ref.aliases.find((a) => hay.includes(deaccent(a)));
      if (!alias) continue;
      const key = deaccent(alias);
      if (!groups.has(key)) groups.set(key, { alias, refs: [] });
      groups.get(key).refs.push(ref);
    }

    for (const { alias, refs: group } of groups.values()) {
      // Every acceptable wording from either source, and the distinctive
      // concepts across all of them.
      const wordings = group.flatMap((g) =>
        g.wordings.map((w) => ({ src: g.src, section: g.section, text: w })),
      );
      const concepts = [
        ...new Set(wordings.flatMap((w) => conceptTerms(w.text))),
      ].filter((c) => !deaccent(alias).includes(c));
      const present = concepts.filter((c) => hay.includes(c));

      // A warning counts as present when the excipient is named AND at least
      // one clinically distinctive concept from its required warning appears.
      // Is a required wording present VERBATIM near the mention? That is the
      // only thing this node can settle on its own.
      let verdict,
        foundText = null,
        how = null;
      const exact = (() => {
        for (const w of wordings) {
          for (const frag of warningFragments(w.text, [alias])) {
            const at = hay.indexOf(deaccent(frag));
            if (at >= 0) return { frag, src: w.section };
          }
        }
        return null;
      })();
      const near = concepts.length
        ? conceptNearMention(hay, deaccent(alias), concepts)
        : null;
      // Whatever the artwork actually prints around the excipient, so the
      // required wording and the real wording sit side by side in the report.
      const neighbourhood = (() => {
        const key = deaccent(alias);
        const at = hay.indexOf(key);
        if (at < 0) return null;
        return squash(
          hay.slice(
            Math.max(0, at - 150),
            Math.min(hay.length, at + key.length + 150),
          ),
        );
      })();
      // WHERE the excipient is printed. SOP 2.3.x gives "Warning" its own
      // position on the pack -- alongside the route of administration, above
      // the blue portion, with the pediatric warning in the bottom blue band --
      // so presence anywhere in the text is NOT the rule. Until the per-face
      // model exists, the location is reported and not judged.
      const site = (corpus.columnBlocks || [])
        .filter((c) => deaccent(c.text).includes(deaccent(alias)))
        .map((c) => ({
          panel: c.panel,
          face: (PANEL_INDEX[c.panel] || {}).face || null,
          column: c.column + " of " + c.of_columns,
          paragraph: c.paragraph + " of " + c.of_paragraphs,
        }));

      if (exact) {
        verdict = "pass";
        how = "the required wording appears on the component";
        foundText = exact.frag;
      } else if (
        /insert/i.test(String(componentType || "")) &&
        /bencil/.test(deaccent(alias)) &&
        (() => {
          // Owner ruling (insert only): a LOWER age figure for the same newborn prohibition is compliant. The SOP legend says
          // "menores de seis (6) meses"; an insert that says "No lo administre a su bebé recién nacido (hasta 4 semanas de edad)"
          // carries the same prohibition with a lower figure. Accepted for up to 6 months (26 weeks).
          const m = hay.match(
            /no\s+(?:lo\s+)?administr\w*[^.]{0,120}?(?:recien\s+nacido|bebe)[^.]{0,60}?(?:hasta\s+(?:de\s+)?|menor\w*\s+de\s+)(\d+)\s*(semanas|meses)/,
          );
          return !!m && (m[2] === "semanas" ? Number(m[1]) <= 26 : Number(m[1]) <= 6);
        })()
      ) {
        verdict = "pass";
        how =
          "the insert states the newborn prohibition with a lower age figure than the SOP legend (owner ruling: lower figure is compliant on an insert)";
        foundText = "newborn prohibition with a lower age figure";
      } else if (near) {
        verdict = "pass";
        how =
          "a statement carrying the required information appears next to the excipient";
        const m = near.window.match(
          new RegExp("[^.]{0,110}" + reEscape(near.term) + "[^.]{0,70}"),
        );
        foundText = squash(m ? m[0] : near.window);
      } else {
        // An insert is ONE component across two pages, so the other page counts.
        const sib = concepts.length
          ? presentOnSibling(new RegExp(reEscape(concepts[0]), "i"))
          : null;
        if (sib) {
          verdict = "pass";
          how =
            "the warning is printed on " +
            sib.label +
            " of this same component";
          foundText = "printed on " + sib.label;
        } else if (!concepts.length) {
          verdict = "no_reference_data";
        } else {
          // NOT reported as a failure. Deciding whether a differently-worded
          // statement conveys a required warning is a semantic judgement, and
          // a string test gets it wrong in both directions: matching common
          // words passed artwork with no warning at all, while requiring the
          // reference sentence failed artwork whose warning is a quantity
          // declaration ("contiene 48 mg (2 mmol) de sodio") rather than the
          // clinical sentence the reference uses.
          //
          // So the excipient, the required wording from both sources, and what
          // the artwork actually prints beside it are all reported, and a human
          // (or a review step) decides. Guessing either way would be worse than
          // saying plainly that this one needs a look.
          verdict = "needs_review";
          how =
            "the excipient is present and a warning is required, but no required wording " +
            "was found verbatim -- compare the artwork text against the reference";
          foundText = neighbourhood;
        }
      }

      const sop = group.find((g) => g.src === "sop");
      const anx = group.find((g) => g.src === "eu");
      flagged.push({
        query_term: term,
        found_as: alias,
        required_by: group.map((g) => g.section).join(" + "),
        sop_wording: sop ? sop.wordings : null,
        eu_annex_wording: anx ? anx.wordings[0] : null,
        eu_route: anx ? anx.route : null,
        eu_threshold: anx ? anx.threshold : null,
        warning_present:
          verdict === "pass" ? true : verdict === "needs_review" ? null : false,
        basis: how,
        artwork_text_near_excipient: neighbourhood,
        printed_at: site,
        location_not_verified:
          "SOP 2.3.x designates a position for the Warning element; " +
          "this rule checks the component text only, not that position.",
        concepts_required: concepts.slice(0, 8),
        concepts_found_near_the_excipient: near ? [near.term] : [],
        concepts_found_anywhere_on_component: present.slice(0, 8),
        artwork_text: foundText,
      });

      r.add(
        '"' +
          alias +
          '" is on this component, so its mandatory warning must appear' +
          " (any wording conveying it is accepted)",
        {
          value: sop ? sop.wordings : anx ? anx.wordings[0] : null,
          ...(sop
            ? SRC.sop(
                sop.section +
                  ' \u2014 row "' +
                  sop.name +
                  '"' +
                  (anx ? ", also required by the EU annex" : ""),
                sop.scope,
              )
            : SRC.sop(
                '\u2014 EU excipients annex (ES), row "' + anx.name + '"',
                "government-approved list; the SOP has no row for it",
              )),
        },
        {
          value:
            foundText || "no warning for this excipient found on the component",
          basis: how,
          artwork_text_near_the_excipient: neighbourhood,
          printed_at: site,
          distinctive_terms_required: concepts.slice(0, 6),
        },
        verdict,
      );
    }
  }

  if (!flagged.length) {
    r.add(
      "none of the excipients this query flags are present on this component",
      { value: wanted, ...SRC.query("1-24") },
      {
        value:
          "searched the full component text for " +
          wanted.length +
          " flagged excipient(s)",
      },
      "not_applicable",
    );
    return {
      rule_id: "1-24",
      query_text: LIVE_QUERY_TEXT["1-24"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      evidence: r.evidence,
      evidence_summary: r.summary(),
      evidence_source: "native",
      found: { excipients_the_query_flags: wanted },
      note:
        "None of the excipients this query flags appear on this component. " +
        scopeNote,
    };
  }

  return evResult(
    "1-24",
    r,
    { excipients_the_query_flags: wanted, flagged_and_found: flagged },
    {
      reference:
        "Excipient list from the query text. A warning is required where SOP 3.4.1/3.4.2 or the " +
        "European Commission excipients annex (ES) has a row; presence is judged on content, so " +
        "any wording that conveys the warning is accepted.",
      scope_note: scopeNote,
    },
  );
}

// -- 1-29: preservatives present -- factual list, no fail condition ----------
// Accent- and case-insensitive text, for matching an excipient name written
// "p-hidroxibenzoato" against artwork that writes "p-hidroxibenzoato" with or
// without the accent. Local because deaccent() is scoped inside 1-24.
function deaccentish(v) {
  return String(v || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

// ── QQF ingredient rows, shared ────────────────────────────────────────────
// The QQF is a TABLE, emitted one row per line as
//   "[6] TABLE_ROW: 1. = Loratadine@ | USP | 10.00 | 10.00 | Active"
//   N. = Ingredient | Spec | Label Claim | Qty | Function
// The Function column is what makes 1-29 possible: it names the role of every
// ingredient ("Antimicrobial preservative", "Diluent", "Active"), so the
// preservatives can be read off the real formulation instead of guessed from
// the five compounds the query happens to list as an "e.g.".
function parseQqfIngredients(text) {
  const stripPh = (v) =>
    String(v)
      .replace(/\b(BP|USP|Ph\.?\s?Eur\.?|IP|EP|JP)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
  const out = [];
  // The QQ formula prints its rows under section headings. Tracking them is
  // more reliable than any column, because a heading cannot shift.
  let section = null;
  for (const line of String(text || "").split(/\n+/)) {
    const head = line.match(/TABLE_HEADER:\s*(.+)$/);
    if (head) {
      const h = head[1].toLowerCase();
      if (/ingrediente\s+activo|active\s+ingredient/.test(h)) section = "active";
      else if (/excipiente|excipient/.test(h)) section = "excipient";
      continue;
    }
    const m = line.match(/TABLE_ROW:\s*(\d+)\.\s*=\s*(.+)$/);
    if (!m) continue;
    const cells = m[2].split("|").map((c) => c.trim());
    const name = stripPh(cells[0] || "").replace(/[@*]+/g, "").trim();
    if (!name || /^average weight|^peso promedio/i.test(name)) continue;

    // Read the function from the END of the row, not from a fixed index. The
    // active row on some products carries an extra "Eq. a ..." cell, which
    // pushed the 6th cell onto the quantity and made the ACTIVE ingredient look
    // like an excipient.
    const last = cells.length ? cells[cells.length - 1] : "";
    const looksNumeric = (v) => /^[\s\d.,%\u2245=<>+-]*$/.test(String(v || ""));
    const fn = looksNumeric(last) ? null : last || null;
    const qty = cells.length > 1 ? cells[cells.length - 2] : null;

    out.push({
      row: Number(m[1]),
      display_name: name,
      name: name.toLowerCase(),
      spec: (cells[1] || "").trim() || null,
      label_claim: (cells[2] || "").trim() || null,
      qty: (qty || "").trim() || null,
      function: fn,
      // Where the row sat in the document. Used ahead of the function column,
      // which is free text and occasionally blank.
      section,
    });
  }
  return out;
}

// The QQF is written in ENGLISH; the EU annex and SOP 3.4 are in SPANISH. A
// stem match across the two languages finds nothing -- "Hydroxybenzoate" and
// "hidroxibenzoato" share no usable prefix, so the parabens in every QQF went
// unmatched against the annex row that governs them.
//
// Only excipients that actually carry a warning need bridging, so this list is
// short and each entry is checkable against the annex by name.
const EXCIPIENT_EN_ES = [
  {
    en: /methyl\s*(p-)?hydroxybenzo|methylparaben|methyl\s*paraben/i,
    es: ["hidroxibenzoato de metilo", "parahidroxibenzoatos"],
  },
  {
    en: /propyl\s*(p-)?hydroxybenzo|propylparaben|propyl\s*paraben/i,
    es: ["hidroxibenzoato de propilo", "parahidroxibenzoatos"],
  },
  {
    en: /ethyl\s*(p-)?hydroxybenzo|ethylparaben/i,
    es: ["hidroxibenzoato de etilo", "parahidroxibenzoatos"],
  },
  {
    en: /butyl\s*(p-)?hydroxybenzo|butylparaben/i,
    es: ["parahidroxibenzoatos"],
  },
  { en: /benzyl\s*alcohol/i, es: ["alcohol bencilico"] },
  {
    en: /cetostearyl\s*alcohol|cetyl\s*alcohol/i,
    es: ["alcohol cetoestearilico"],
  },
  { en: /propylene\s*glycol/i, es: ["propilenglicol"] },
  { en: /chlorocresol/i, es: ["clorocresol"] },
  { en: /bronopol/i, es: ["bronopol"] },
  { en: /chlorobutanol/i, es: ["clorobutanol"] },
  { en: /benzalkonium/i, es: ["cloruro de benzalconio", "benzalconio"] },
  { en: /thiomersal|thimerosal/i, es: ["tiomersal", "timerosal"] },
  { en: /tartrazine/i, es: ["tartrazina"] },
  { en: /aspartame/i, es: ["aspartame", "fenilalanina"] },
  { en: /lactose/i, es: ["lactosa"] },
  { en: /sucrose/i, es: ["sacarosa"] },
  { en: /sorbitol/i, es: ["sorbitol"] },
  { en: /\bethanol\b|ethyl\s*alcohol/i, es: ["etanol"] },
  { en: /sodium\b/i, es: ["sodio"] },
  { en: /(wheat|oat|barley|rye)\s*starch/i, es: ["gluten", "almidon"] },
  { en: /soya|soybean/i, es: ["soja"] },
  { en: /arachis|peanut/i, es: ["aceite de arachis", "cacahuete"] },
  { en: /sesame/i, es: ["sesamo"] },
  { en: /sulfite|sulphite|metabisulf/i, es: ["sulfito", "[[PLACEHOLDER: SOP wording]]"] },
];

function spanishNamesFor(englishName) {
  const out = [];
  for (const row of EXCIPIENT_EN_ES)
    if (row.en.test(englishName)) out.push(...row.es);
  return [...new Set(out)];
}

// Warning rows whose alias list contains one of the bridged names IN FULL.
// Optionally narrowed to the annex rows whose route covers this product: the
// annex carries two paraben rows, one for oral/ocular/topical and one for
// parenteral/inhalation, with different wordings. Citing both on an oral
// tablet asks for a bronchospasm warning that does not apply to it.
function strictWarningRefs(esNames, englishName, componentType, route) {
  if (!esNames.length) return [];
  // Matching has to work in BOTH directions, and the one that was missing is
  // the one that matters most.
  //
  // The annex lists the generic substance -- "Lactosa", "Laurilsulfato de
  // sodio" -- while a QQ formula names the grade actually used: "Lactosa
  // anhidra", "Lauril sulfato de sodio". Testing only "does the annex alias
  // contain the QQF name" finds neither, so on the first real Azithromycin run
  // 1-25 PASSED a carton whose formula contains lactose and sodium
  // laurilsulfate, both of which carry a mandatory warning. A false pass on a
  // safety warning is the worst failure this report can produce.
  //
  // So an annex alias also matches when it appears INSIDE the QQF name. Two
  // guards keep that from over-matching: the alias must be at least
  // MIN_ANNEX_ALIAS long, so short words like "sodio" cannot drag in unrelated
  // rows, and it must land on a word boundary. Spaces are ignored on a second
  // pass, because "Laurilsulfato" and "Lauril sulfato" are the same substance
  // written two ways.
  const MIN_ANNEX_ALIAS = 5;
  const squeeze = (v) => String(v || "").replace(/\s+/g, "");
  const want = esNames.map((n) => foldDegree(n).toLowerCase());
  const wantSqueezed = want.map(squeeze);
  const hit = (row) => {
    const aliases = (row.a || []).map((x) => foldDegree(x).toLowerCase());
    const joined = aliases.join(" | ");
    // direction 1: the annex alias string contains the name we are looking for
    if (want.some((w) => w && joined.includes(w))) return true;
    // direction 2: an annex alias appears inside the QQF name
    return aliases.some((al) => {
      if (!al || al.length < MIN_ANNEX_ALIAS) return false;
      // Whole-word containment, scanned rather than built into a RegExp: these
      // aliases are arbitrary text with brackets and E-numbers in them, and
      // compiling them as a pattern is one stray character away from breaking.
      const isWordChar = (ch) => !!ch && /[a-z0-9]/.test(ch);
      const containsWord = (hay) => {
        let i = hay.indexOf(al);
        while (i !== -1) {
          const before = i === 0 ? "" : hay[i - 1];
          const after = hay[i + al.length] || "";
          if (!isWordChar(before) && !isWordChar(after)) return true;
          i = hay.indexOf(al, i + 1);
        }
        return false;
      };
      if (want.some((w) => containsWord(w))) return true;
      // The squeeze pass exists ONLY to absorb a spacing variant of the SAME
      // multi-word alias ("Laurilsulfato" vs "Lauril sulfato") -- it has no
      // word-boundary check at all, so it must never run on a single-word
      // alias, which has no spacing to vary in the first place. Without this
      // guard, "benzoato" (an alias of the UNRELATED "[[PLACEHOLDER: SOP wording]] y
      // benzoato" row) matched as a bare substring of "hidroxibenzoato" inside
      // "Metilhidroxibenzoato de sodio" -- a paraben, not benzoic acid -- and
      // fabricated a mandatory warning for a substance the artwork was never
      // required to carry it for (confirmed 2026-09-17 against execution
      // #####, where this false match produced 5 phantom FAILs on the Insert
      // once 1-25 started checking it).
      if (!al.includes(" ")) return false;
      // startsWith, not includes: every legitimate case this pass exists for
      // (Lactosa/Lactosa anhidra, Laurilsulfato de sodio/Lauril sulfato de
      // sodio) has the alias as the FRONT of the QQF name, a generic name
      // followed by a grade/qualifier. `includes` also matched a squeezed
      // alias glued onto the END of an unrelated, longer compound stem --
      // "Benzoato de Sodio" (E211, sodium benzoate) matched inside "Metil-
      // hidroxibenzoato de sodio" (a paraben) purely because one substance's
      // name happens to be the other's textual tail. Confirmed 2026-09-17
      // against execution 97236.
      const alSq = squeeze(al);
      return alSq.length >= MIN_ANNEX_ALIAS && wantSqueezed.some((w) => w.startsWith(alSq));
    });
  };
  const out = [];
  for (const row of sopWarningsFor(componentType).filter(hit))
    out.push({
      src: "sop",
      section: "SOP " + row.s,
      name: row.n,
      aliases: row.a,
      wordings: row.w,
      scope: row.sc === "I" ? "insert only" : "carton and insert",
    });

  // Insert-only (2026-09-22, per the team): the SOP's own 3.4.1 list is the
  // complete, closed set of what a CARTON must warn about -- confirmed
  // against a real artwork (Metformin #####) where the EU annex's
  // parahydroxybenzoate entry was wrongly required on the Outer Carton when
  // SOP 3.4.2 already scopes that exact substance to the Insert only. A
  // carton is never held to an EU-only entry the SOP does not also list for
  // carton, so the EU annex is not consulted at all here unless this
  // component IS the Insert.
  const euHits = /insert/i.test(String(componentType || "")) ? EU_EXCIPIENTS.filter(hit) : [];
  // Route narrowing, but never down to nothing: if no row matches the route,
  // every matching row is reported rather than silently dropping the warning.
  const byRoute = route ? euHits.filter((r) => routeCovers(r.r, route)) : [];
  for (const row of byRoute.length ? byRoute : euHits)
    out.push({
      src: "eu",
      section: "SOP 3.4.2",
      name: row.n,
      aliases: row.a,
      wordings: [row.w],
      route: row.r,
      threshold: row.t,
      route_narrowed: byRoute.length > 0,
    });
  return out;
}

// The annex writes routes in Spanish prose ("Todas las vias de administración",
// "Oral Ocular Tópica", "Parenteral Inhalatoria").
function routeCovers(annexRoute, productRoute) {
  const a = foldDegree(String(annexRoute || "")).toLowerCase();
  if (!a || /todas las vias/.test(a)) return true;
  const p = foldDegree(String(productRoute || "")).toLowerCase();
  if (!p) return true;
  const fam = /oral|tablet|capsul|comprimid/.test(p)
    ? "oral"
    : /topic|crema|ungu|cutane/.test(p)
      ? "topica"
      : /inject|inyect|parenteral|vial|ampoll/.test(p)
        ? "parenteral"
        : /inhal|aerosol|spray/.test(p)
          ? "inhalatoria"
          : /oftalmic|ocular/.test(p)
            ? "ocular"
            : null;
  return fam ? a.includes(fam) : true;
}

// Carton only for 1-29 (retired, kept only in case it is reinstated) -- 1-25
// now ALSO runs on the Insert (2026-09-17, per the team): SOP 3.4.1 ("For
// Carton and insert") applies to both, and 3.4.2 ("Only for insert") adds a
// second, larger set of excipients that only the Insert has to carry a
// warning for. sopWarningsFor() already does that CI-vs-CI+I filtering
// correctly per component -- this gate was the only thing stopping it from
// ever being asked to, on the theory (see the superseded comment this
// replaced) that "the query set now scopes both to the carton". The live
// query set still only routes s_no 1-25 to Carton/Sachet/Tube (confirmed
// against execution #####'s own art_queries -- Insert has no 1-25 row at
// all), so the call site pushes this for Insert unconditionally, the same
// way checkRouteWordingSOP33/checkTemplateTextSpacing run ahead of a real id.
const WARNING_CARTON_RE = /carton/i;
const WARNING_APPLICABLE_RE = /carton|insert/i;

function checkWarningChain(corpus, componentType, webhook, layout, opts) {
  const RID = (opts && opts.rule_id) || RID;
  // "preservative" selects on the QQ formula's Function column; "annex" selects
  // every excipient that turns out to be listed in SOP 3.4 or the EU annex.
  const KIND = (opts && opts.kind) || "preservative";
  // Preservative (1-29, retired) stays carton-only; the annex/SOP 3.4 version
  // (1-25) now also applies to the Insert.
  const applicableRe = KIND === "annex" ? WARNING_APPLICABLE_RE : WARNING_CARTON_RE;

  if (!applicableRe.test(String(componentType || "")))
    return {
      rule_id: RID,
      query_text: LIVE_QUERY_TEXT[RID] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note:
        (KIND === "annex"
          ? "This rule applies to the carton and the insert only. "
          : "This rule applies to the carton only (inner, outer or mono). ")
        + (componentType || "This component")
        + " is neither, so the mandatory warnings are not required to appear here.",
    };

  // Rewritten 2026-09-03 to work from the QQ formula rather than the query's
  // own "e.g." list. The query names five preservatives as examples; the QQF
  // names the ones this product actually contains, together with a Function
  // column that says which they are. Working from the example list could only
  // ever find those five.
  //
  // The chain the report has to show, step by step:
  //   QQF ingredient -> is it a preservative (Function column)?
  //                  -> does it match the EU excipient annex / SOP 3.4?
  //                  -> if so, is the required warning on this component?
  //
  // SOP 3.4 is what decides WHERE: 3.4.1 "For Carton and insert", 3.4.2 "Only
  // for insert". referencesFor() already applies that scoping per component.
  const qqf = qqfSource();
  if (!qqf.text)
    return noData(
      RID,
      docAbsenceReason(
        ["Extract QQF Spanish Text", "Extract QQF Text"],
        "Qualitative and Quantitative formula",
      ) + " Without the excipient list there is nothing to match against the warning annex.",
    );

  const rows = parseQqfIngredients(qqf.text);
  if (!rows.length)
    return noData(
      RID,
      "no ingredient rows could be parsed out of the QQ formula text (" +
        qqf.origin +
        ").",
    );

  const hay = foldDegree(
    squash(corpus.reading || "") +
      " " +
      (corpus.columnBlocks || []).map((c) => squash(c.text)).join(" ") +
      " " +
      corpus.blockTexts.map((b) => squash(b.text)).join(" "),
  ).toLowerCase();

  // Route decides WHICH annex wording applies -- taken from the artwork's own
  // route-of-administration statement, falling back to the dosage form.
  const routeText =
    (corpus.blockTexts
      .map((b) => squash(b.text))
      .join(" ")
      .match(/v[i\u00ed]a de administraci[o\u00f3]n\s*:?\s*([^.\n]{0,24})/i) ||
      [])[1] || "";
  const routeOfProduct =
    squash(routeText) || String((webhook && webhook.dosage_form) || "");

  const isPreservative = (f) =>
    /preservativ|conservante/i.test(String(f || ""));
  // An active ingredient is never an excipient, so it is out of scope for the
  // annex selection whatever else it is.
  // The section heading the row sat under decides this when it is known; the
  // Function column is only the fallback. Reading the column alone classified
  // Azithromycin's active ingredient as an excipient.
  const isActive = (x) =>
    x.section === "active" ||
    (x.section !== "excipient" && /^\s*(activo|active|api)\b/i.test(String(x.function || "")));
  const selects = (x) =>
    KIND === "preservative" ? isPreservative(x.function) : !isActive(x);
  const slot = warningSlotOf(layout);

  const r = evidenceRecorder();
  const qqfSrcTag = SRC.qqf(
    qqf.origin + ", " + (qqf.language === "es" ? "Spanish" : "English"),
  );

  for (const ing of rows) {
    const pres = selects(ing);
    // Step 1 -- every QQF row is listed, with the Function column that decides
    // whether it is a preservative. Shown for all of them so a reader can see
    // what was considered, not only what matched.
    r.add(
      "QQ formula row " + ing.row + ': "' + ing.display_name + '"',
      {
        value: "classified by the QQ formula's own Function column",
        ...qqfSrcTag,
      },
      {
        value:
          (ing.function || "no function stated") +
          (KIND === "preservative"
            ? pres
              ? "  -- treated as a PRESERVATIVE"
              : "  -- not a preservative"
            : pres
              ? "  -- an excipient, checked against the warning annex"
              : "  -- an active ingredient, not an excipient"),
        measured_against: "the Function column of " + qqf.origin,
      },
      "not_checked",
    );
    if (!pres) continue;

    // Step 2 -- name on the artwork?
    const esNames = spanishNamesFor(ing.display_name);
    const namesToFind = [ing.name, ...esNames];
    const printedAs = namesToFind.find((n) =>
      hay.includes(foldDegree(n).toLowerCase()),
    );
    // For 1-29 a preservative IS expected to be declared, so this is graded.
    // For 1-25 it is not: a carton lists the actives and then "Excipientes
    // c.s.p.", never the individual excipients, so requiring each one by name
    // failed all thirteen on the first real run. The rule is about the WARNING,
    // so the name is reported as context and left ungraded.
    if (KIND !== "preservative") {
      r.add(
        '"' + ing.display_name + '" is named on this component',
        { value: null, ...SRC.none(
          "Not required. SOP 1.3 has a carton print the actives and then "
          + "\"Excipientes c.s.p.\", so an excipient is not expected by name. "
          + "Shown because the annex warning below often quotes it.") },
        {
          value: printedAs ? 'found as "' + printedAs + '"' : "not named on this component",
          measured_against: "searched for " + namesToFind.map((n) => '"' + n + '"').join(", "),
        },
        "not_checked",
      );
    } else
    r.check(
      '"' + ing.display_name + '" is named on this component',
      {
        value: "the preservative is declared in the composition",
        ...qqfSrcTag,
      },
      {
        value: printedAs
          ? 'found as "' + printedAs + '"'
          : "not found on this component",
        measured_against:
          "searched for " +
          namesToFind.map((n) => '"' + n + '"').join(", ") +
          (esNames.length
            ? " (English QQF name plus its Spanish annex spellings)"
            : ""),
      },
      !!printedAs,
    );

    // Step 3 -- does it appear in the warning annex / SOP 3.4?
    // STRICT matching, not referencesFor(). That helper matches on a 5-character
    // prefix, which is right for 1-24's broad query terms but disastrous here:
    // "hidroxibenzoato" starts with "hidro", so a paraben pulled in Butil
    // hidroxianisol (E 320), Butil hidroxitolueno (E 321), Ciclodextrinas,
    // Aceite de castor, Maltitol and Aceite de soja -- seven annex rows for one
    // ingredient, six of them nothing to do with it.
    //
    // Here the bridged Spanish name must appear IN FULL in the row's aliases.
    // The QQ formula for these products is ALREADY Spanish, so its own name is
    // the primary search term. spanishNamesFor() only bridges six substances
    // (soya, arachis, sesame, sulfite, ...) from English, and passing only its
    // output meant strictWarningRefs returned [] on the very first line for
    // every other ingredient -- so "no warning row matches this ingredient" was
    // the answer for lactose, sodium laurilsulfate and everything else in the
    // annex. 1-25 passed a carton whose formula contains two substances that
    // carry a mandatory warning.
    const searchNames = [...new Set([ing.display_name, ...esNames].filter(Boolean))];
    const refs = strictWarningRefs(
      searchNames,
      ing.name,
      componentType,
      routeOfProduct,
    );
    if (!refs.length) {
      r.add(
        '"' + ing.display_name + '" carries a mandatory warning',
        {
          value: null,
          ...SRC.none(
            "This preservative appears in neither SOP 3.4 nor the EU excipient annex, so no warning is required for it.",
          ),
        },
        {
          value: "no warning row matches this ingredient",
          // `stems` belongs to 1-24 and does not exist in this scope. Reaching
          // this line threw ReferenceError and took the WHOLE component node
          // down with it -- every rule on every page of the run, not just 1-29
          // (execution ##### returned nothing for exactly this reason). The
          // names actually searched here are the Spanish annex spellings.
          measured_against:
            "searched SOP 3.4 and the EU annex for " +
            searchNames.map((n) => '"' + n + '"').join(", ") +
            " -- an annex entry matches when its name appears in the formula's "
            + "name or the other way round, so the annex's generic \"Lactosa\" "
            + "still matches a formula's \"Lactosa anhidra\"",
        },
        "not_checked",
      );
      continue;
    }

    // Step 4 -- the warning itself, one row per reference that governs it.
    for (const ref of refs) {
      const wordings = (ref.wordings || []).filter(Boolean);
      const hit = wordings.find((w) =>
        hay.includes(foldDegree(squash(w)).toLowerCase().slice(0, 40)),
      );
      r.check(
        "the " +
          ref.section +
          ' warning for "' +
          ing.display_name +
          '" is printed on this component',
        {
          value: wordings[0] || "(no wording recorded)",
          ...(ref.src === "sop"
            ? SRC.sop(ref.section.replace(/^SOP\s*/, ""))
            : SRC.eu(ref.name)),
        },
        {
          value: hit ? "present" : "not found on this component",
          measured_against:
            "SOP 3.4.1 applies to carton and insert, 3.4.2 to the insert only; this is a " +
            String(componentType || "component") +
            (ref.scope ? ". Reference scope: " + ref.scope : ""),
        },
        !!hit,
      );

      // ...and in the place SOP 2.3.1 puts it.
      if (hit) {
        const place = warningPlacement(slot, hit);
        if (!place || !slot) {
          r.add(
            "that warning sits where SOP 2.3.1 puts it, below Storage and above the Pediatric Warning",
            { value: null, ...SRC.none(
              "The face carrying the Composition block could not be resolved on this "
              + "component, so there is nothing to measure the warning's position against.") },
            { value: "position not determined" },
            "not_checked",
          );
        } else if (!place.found) {
          r.add(
            "that warning sits where SOP 2.3.1 puts it, below Storage and above the Pediatric Warning",
            { value: "on the Composition face, between Storage and the Pediatric Warning",
              ...SRC.sop("2.3.1") },
            { value: "the wording was found in the component text but not on the "
                   + slot.face + " face, so its position could not be measured",
              measured_against: "the elements of the " + slot.face + " face" },
            "not_checked",
          );
        } else if (place.in_slot === null) {
          r.add(
            "that warning sits where SOP 2.3.1 puts it, below Storage and above the Pediatric Warning",
            { value: "between Storage and the Pediatric Warning", ...SRC.sop("2.3.1") },
            { value: "printed at y " + place.y_mm + " mm on " + slot.face
                   + ", but this face carries " + slot.anchors
                   + " -- one of the two anchors is missing, so the position cannot be judged",
              measured_against: "the Face 2 order in SOP 2.3.1: Composition, Route of "
                              + "administration, Storage, Warning, Pediatric Warning" },
            "not_checked",
          );
        } else {
          r.check(
            "that warning sits where SOP 2.3.1 puts it, below Storage and above the Pediatric Warning",
            { value: "between " + slot.after_mm + " mm (Storage) and "
                   + slot.before_mm + " mm (Pediatric Warning) on " + slot.face,
              ...SRC.sop("2.3.1") },
            {
              value:
                "printed at y " + place.y_mm + " mm on " + slot.face +
                (place.in_slot
                  ? " -- inside the warning slot"
                  : place.ok_after === false
                    ? " -- ABOVE Storage, so it is out of the warning slot"
                    : " -- BELOW the Pediatric Warning, so it is out of the warning slot"),
              panel: slot.panel,
              measured_against:
                "the Face 2 order in SOP 2.3.1 -- Composition, Route of administration, "
                + "Storage, Warning, Pediatric Warning -- with Storage at "
                + slot.after_mm + " mm and the Pediatric Warning at " + slot.before_mm
                + " mm, both measured down the page from its top edge",
              warning_text: place.text,
            },
            place.in_slot,
          );
        }
      }
    }
  }

  // `qqf_ingredients` / `in_scope_rows` / `warning_summary` used to be handed
  // to evResult as a plain `found` object here, which the report renders as a
  // raw bullet dump ("MEASURED ... in scope rows ... warning summary ...")
  // directly above the evidence table built from the SAME loop via r.add/
  // r.check just above. Every fact in that dump -- row, function, named on
  // artwork, warning required, warning present -- is already a row in the
  // table below, with its source citation and verdict besides, so the two
  // views said the same thing twice. Merged into one view (2026-09-11, per
  // the artwork owner and their manager): only the QQF document identity
  // stays in `found`, since that is not repeated anywhere in the table.
  const out = evResult(
    RID,
    r,
    {
      qqf_source: qqf.origin,
      qqf_language: qqf.language,
    },
    {
      reference:
        "QQ formula Function column; SOP 3.4 Mandatory Warning Hierarchy; EU excipient annex",
    },
  );

  // The query is explicit: "PASS/INFO -- no fail condition; output is a factual
  // list". So a missing warning is surfaced for review here and NOT failed --
  // 1-24 is the rule that grades excipient warnings.
  //
  // Read from the LIVE query text rather than hardcoded: 1-29 is being rewritten
  // to check that the warnings are present, which is a fail condition. When the
  // new wording lands this downgrade stops applying on its own.
  const infoOnly = /no\s+fail\s+condition|PASS\s*\/\s*INFO/i.test(
    String(LIVE_QUERY_TEXT[RID] || ""),
  );
  if (infoOnly && out.verdict === "fail") {
    out.verdict = "needs_review";
    out.note =
      'This query states no fail condition ("PASS/INFO ... output is a factual list"), so the gaps ' +
      "above are raised for review rather than as defects. Rule 1-24 is the one that grades " +
      "excipient warnings.";
  }
  return out;
}

// -- 1-32: colour names in the composition must be Title Case ----------------
// No colour vocabulary is needed: SOP 1.3.2 requires the composition to declare
// them as "Color: Name" (and "Color: A and B" for several), so the declaration
// itself names them. A hardcoded list of colour words would both miss new
// colours and mis-handle translated ones.
function check1_32(corpus) {
  const found = [];
  const failed = [];
  for (const b of corpus.elTexts) {
    const m = String(b.text).match(
      new RegExp(qaColourWord() + "\\s*:\\s*([^\\n;.]{1,80})", "i"),
    );
    if (!m) continue;
    for (const raw of m[2].split(/,|\by\b|\band\b/i)) {
      const name = squash(raw);
      if (!name) continue;
      // U+FFFD means the extractor could not decode a glyph -- almost always a
      // ligature ("Ti" in "Dioxido de Titanio"). The artwork is correct; our
      // reading of it is not, so this cannot be judged character-for-character.
      // Failing it would report an artwork defect on corrupted evidence.
      if (name.indexOf("�") !== -1) {
        found.push({
          panel: b.panel,
          colour: name,
          title_case: null,
          unreadable:
            "A glyph could not be decoded (U+FFFD), most likely a ligature. Not judged.",
        });
        continue;
      }
      const tc = titleCaseReport(name);
      const ok = tc.ok;
      found.push({
        panel: b.panel,
        colour: name,
        title_case: ok,
        ...(tc.bad.length ? { lowercase_words: tc.bad, capitalisation_note: tc.note } : {}),
      });
      if (!ok)
        failed.push({
          constraint: "colour names must be in Title Case"
            + (tc.note ? " -- " + tc.note : ""),
          panel: b.panel,
          found: name,
        });
    }
  }
  if (!found.length)
    return {
      rule_id: "1-32",
      query_text: LIVE_QUERY_TEXT["1-32"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: 'No "Color:" declaration on this component, so there are no declared colour names to check.',
    };

  // One row per declared colour name, including the ones that could not be
  // judged because a glyph failed to decode -- those are reported as
  // not_checked rather than quietly dropped.
  const r = evidenceRecorder();
  const src = SRC.query("1-32");
  for (const c of found) {
    if (c.title_case === null) {
      r.add(
        'colour name "' +
          c.colour +
          '" (panel ' +
          c.panel +
          ") - capitalisation",
        { value: "Title Case", ...src },
        { value: c.colour, panel: c.panel, measured_against: c.unreadable },
        "not_checked",
      );
      continue;
    }
    r.check(
      'colour name "' + c.colour + '" (panel ' + c.panel + ") - capitalisation",
      { value: "Title Case", ...src },
      {
        value: c.colour,
        panel: c.panel,
        measured_against:
          "every word of the name, as the query words it: first letter uppercase, "
          + "rest lowercase PER WORD. Spanish connectives are NOT exempt here, "
          + "because the query offers no exemption"
          + (c.capitalisation_note ? ". " + c.capitalisation_note : ""),
      },
      c.title_case,
    );
  }
  return evResult(
    "1-32",
    r,
    { colour_name_count: found.length, colour_names: found },
    {
      reference:
        'Colour names taken from the artwork’s own "Color:" declaration (SOP 1.3.2).',
    },
  );
}

// -- main --------------------------------------------------------------------
const RULES_HANDLED = [
  "1-1",
  "1-2",
  "1-3",
  "1-5",
  "1-6",
  "1-7",
  "1-9",
  "1-10",
  "1-11",
  "1-12",
  "1-15",
  "1-16",
  "1-17",
  "1-18",
  "1-20",
  "1-21",
  "1-22",
  "1-23",
  "1-24",
  "1-25",
  "1-26",
  "1-27",
  "1-28",
  "1-29",
  "1-30",
  "1-31",
  "1-32",
  "1-33",
  "1-34",
  "1-35",
  "1-36",
  "1-37",
  "1-38",
  "1-39",
  "1-40",
  "1-41",
  "1-42",
  "1-44",
  "1-45",
  "1-46",
  "1-47",
  "1-53",
  "1-54",
  "1-55",
  "1-56",
  "1-57",
  "2-1",
  "2-2",
  "3-1",
  "3-2",
  "4-1",
  "4-2",
  "5-1",
  "5-2",
  "5-3",
  "5-4",
  "6-1",
  "6-2",
  "6-3",
  "6-4",
  "7-1",
  "7-2",
  "7-3",
  "8-1",
  "8-2",
  "8-3",
  "8-4",
  "1-49",
  "1-51",
];
// Rules whose whole job is "this quoted string must be present".
const REQUIRED_STRING_RULES = ["5-3", "7-3", "8-1", "8-2", "8-3", "8-4"]; // 5-2 -> check5_2 (Insert first, then carton)
// Rules pairing a prohibited phrase with a required one.
const PROHIBIT_REQUIRE_RULES = ["6-2", "7-2"];
// Rules checking the introductory composition sentence.
const INTRO_SENTENCE_RULES = ["2-1", "3-1"];

// ═══════════════════════════════════════════════════════════════════════════
// SOP LAYOUT COMPLIANCE
//
// The query rules above answer "does this satisfy art_query N". What follows
// answers a different question: "is this component laid out the way the SOP
// says", face by face. Both live in this node because they share the panel
// index, the face classification and the SOP warning table -- and because
// query 1-24 cannot be settled without the face model.
//
// Dispatched by the header's Component Type, one auditor per type.
// ═══════════════════════════════════════════════════════════════════════════

// ── SOP face model for cartons (SOP 2.3.1 / 2.3.2 / 2.3.4) ─────────────────
//
// The SOP names four faces and a flap, and says what belongs on each:
//
//   Face 1 & Face 3  Main Panels. 70% White (top) + 30% Blue (bottom).
//                    White: Trade Name -> "HOSPITAL USE" -> Unit of dosage form
//                           -> Route of administration (1 mm above the blue).
//                    Blue:  Container Volume (bottom left), ExamplePharma logo
//                           (length NMT 30% of the portion width).
//   Face 2           Composition, Route of administration, Storage, Warning,
//                    Pediatric Warning, Method of preparation, Prescription Note.
//   Face 4           Manufacturing Details (Code/Lot/Mfg/Exp), [[PLACEHOLDER: SOP wording]]
//                    (7 countries), Barcode, ExamplePharma logo, Address.
//   Flap             Trade Name and AC Reference + Version, centre-aligned from
//                    all sides. Both-side-open carton: right flap 90 deg CCW,
//                    left flap 90 deg CW. Top-open-bottom-paste: 180 deg.
//
// Nothing here is hardcoded per product. The header's own "Size in mm (LxWxH)"
// gives L, W and H, so a panel is classified by which pair of those its
// dimensions match:
//
//   L x H  -> a Main Panel (Face 1 or Face 3)
//   L x W  -> Face 2 or Face 4
//   W x H  -> an end flap
//   narrow -> a glue tab
//
// Face 2 and Face 4 are the same size, so they are told apart by CONTENT, which
// the SOP itself distinguishes: Face 2 opens with the Composition, Face 4
// carries the manufacturing details, the registration numbers and the barcode.
//
// The pasting flap is the one panel with a fill colour (#929497 grey on #####)
// and no text at all -- the user identified it by exactly that, and it is the
// only filled panel on the sheet.
const FACE_TOL_MM = 1.5;

// "Has a fill and no text" is not enough to identify the pasting flap. On the
// ##### cream carton the 30% BLUE PORTION is also a filled, textless rectangle
// -- 37.5 x 106 mm of #008ccc spanning the full height at the right -- and it
// was being reported as a pasting flap. The two are told apart by colour:
//
//   grey  (r, g and b within ~18 of each other)  -> pasting / glue flap
//   blue  (blue channel clearly dominant)        -> the SOP's 30% blue portion
//
// The artwork does label the flap "Pasting Side", but that text is outlined
// vector and is not in the extract at all, so colour is the only signal
// available -- which is exactly how the user identified it by eye.
function fillKind(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255,
    g = (n >> 8) & 255,
    b = n & 255;
  const spread = Math.max(r, g, b) - Math.min(r, g, b);
  if (spread <= 18) return { kind: "grey", rgb: [r, g, b] };
  if (b > r + 25 && b > g + 10) return { kind: "blue", rgb: [r, g, b] };
  return { kind: "other", rgb: [r, g, b] };
}

// Which SOP layout governs this carton. Four variants exist and applying the
// wrong one mislabels whole faces:
//
//   2.3.1  width over 30 mm      Face 1 and Face 3 both main; Face 2 and
//                                Face 4 are separate panels.
//   2.3.2  width under 30 mm     Face 1 only is main; Face 2 and Face 4 share
//                                ONE panel split Left|Right; Face 3 carries
//                                just the Trade Name.
//   2.3.3  over 30 mm but the details will not fit on Face 2 -- laid out as
//                                2.3.2 with the Trade Name rotated 90 CW.
//   2.3.4  Cream/Gel/Ointment    Face 1 and 3 are 70% white LEFT and 30% blue
//                                RIGHT -- the split is horizontal, not vertical.
function cartonLayoutVariant(size, componentType, webhook) {
  const form = [
    webhook && webhook.dosage_form,
    webhook && webhook.generic_name,
    webhook && webhook.spanish,
  ]
    .filter(Boolean)
    .join(" ");
  if (/cream|crema|gel\b|ointment|ung[uu\u00fc]ento|t[o\u00f3]pic/i.test(form))
    return {
      section: "2.3.4",
      label: "Carton of Cream/Gel/Ointment",
      bandEdge: "right",
    };
  if (size && size.W != null && size.W < 30)
    return {
      section: "2.3.2",
      label: "Carton width under 30 mm",
      bandEdge: "bottom",
      combinedFace24: true,
    };
  return {
    section: "2.3.1",
    label: "Carton width over 30 mm",
    bandEdge: "bottom",
  };
}

function parseSizeLWH(header) {
  const pair =
    (header && (header.pairs || []).find((p) => p.canonical === "dimension")) ||
    null;
  const text = pair && pair.value ? String(pair.value.text) : "";
  const nums = (text.match(/[\d.]+/g) || []).map(Number).filter((n) => n > 0);
  if (nums.length < 2) return null;
  // "72x35x48" is L x W x H. A two-number cell (a label or foil) has no depth.
  const [L, W, H] = nums.length >= 3 ? nums : [nums[0], null, nums[1]];
  return { L, W, H, source_text: text.trim() };
}

function classifyFaces(artwork, header, componentType, webhook) {
  const size = parseSizeLWH(header);
  const variant = cartonLayoutVariant(size, componentType, webhook);
  const panels = [];
  for (const comp of (artwork && artwork.components) || []) {
    for (const p of comp.panels || []) {
      panels.push(p);
    }
  }
  if (!panels.length)
    return { size, variant, faces: {}, note: "no panels on this page" };

  const near = (a, b) =>
    a != null && b != null && Math.abs(a - b) <= FACE_TOL_MM;
  const matchPair = (p, x, y) =>
    (near(p.width_mm, x) && near(p.height_mm, y)) ||
    (near(p.width_mm, y) && near(p.height_mm, x));

  const areaOf = (p) => (p.width_mm || 0) * (p.height_mm || 0);
  const maxArea = Math.max(...panels.map(areaOf));

  const out = {};
  const recs = [];
  for (const p of panels) {
    const key = p.grid_row + "." + p.grid_col;
    const text = (p.text_elements || [])
      .map((t) => String(t.text || ""))
      .join(" ");
    recs.push({
      panel: key,
      width_mm: p.width_mm,
      height_mm: p.height_mm,
      spans: p.text_span_count || 0,
      fill: p.fill_color_hex || null,
      rotations: [
        ...new Set((p.text_elements || []).map((t) => t.rotation_deg || 0)),
      ],
      inner_boxes_mm: p.inner_boxes_mm || [],
      first_text: (text.match(/\S.{0,40}/) || [""])[0],
      _text: text,
    });
  }

  // The full-width band across the bottom of a panel IS the SOP's 30% blue
  // portion, and it is the single most reliable marker on the sheet -- it
  // identified the main panels on both ##### (30.0%) and ##### (30.0%) without
  // reference to any stated dimension.
  const bandOf = (rec) => {
    // A cream carton splits left/right, everything else top/bottom, so on a
    // cream the band runs the full HEIGHT rather than the full width. Looking
    // only for a full-width band finds nothing there and the main panels go
    // unnamed.
    const vertical = variant.bandEdge === "right";
    const span = vertical ? rec.height_mm || 0 : rec.width_mm || 0;
    const across = vertical ? rec.width_mm || 0 : rec.height_mm || 0;
    if (!span || !across) return null;
    const band = rec.inner_boxes_mm
      .map((b) => ({ w: b[2] - b[0], h: b[3] - b[1] }))
      .map((x) =>
        vertical ? { full: x.h, thick: x.w } : { full: x.w, thick: x.h },
      )
      .filter((x) => x.full >= span - FACE_TOL_MM)
      .sort((a, b) => b.thick - a.thick)[0];
    if (!band) return null;
    const pct = (100 * band.thick) / across;
    return pct > 8 && pct < 55
      ? {
          mm: Number(band.thick.toFixed(2)),
          pct: Number(pct.toFixed(1)),
          edge: variant.bandEdge,
        }
      : null;
  };

  // CONTENT decides Face 2 and Face 4, because that is how the SOP itself
  // distinguishes them -- and because geometry does not: on ##### the
  // composition and the manufacturing details sit on 72x52 side panels while
  // the header states W=70, so an "L x W" test misses them by 2mm and files
  // both as flaps.
  const FACE2_RE =
    /composici[oó]n|almacenamiento|conservar\s+en|advertencia|mant[eé]ngase|alcance de los ni/i;
  const FACE4_RE =
    /fabricado en|registro sanitario|c[oó]digo\s*:|lote\s*no|fecha\s*fab/i;
  // A flap carries only the trade name and/or the AC reference, nothing else.
  const ACREF_RE = /\bAC\s?\d{3,}\s?V\.?\d/i;

  for (const rec of recs) {
    const key = rec.panel;
    const t = rec._text;

    const fk = fillKind(rec.fill);
    // FIX 2026-11-25 (AC0000, [[PLACEHOLDER: SOP wording]]): a filled blue rectangle is the SOP's 30% blue portion only when it
    // is carton-sized. Here a 3.09 x 18.39 mm blue patch left of the pasting flap was taken for it, so "Unit of dosage form
    // / Container Volume in the blue portion" and the route-to-blue gap were graded on a 3 mm sliver (3 false fails).
    // A real blue portion runs the full length of a main panel, never less than half the carton's smallest dimension.
    const __minDim = size ? Math.min(...[size.L, size.W, size.H].filter((n) => n > 0)) : null;
    const __sliverBlue = fk && fk.kind === "blue" && __minDim != null &&
      Math.max(rec.width_mm || 0, rec.height_mm || 0) < 0.5 * __minDim;
    if (fk && rec.spans === 0 && !__sliverBlue) {
      if (fk.kind === "blue") {
        // Not a panel at all -- this is the 30% blue portion of the main
        // panels, drawn as one rectangle that crosses panel boundaries.
        rec.sop_face = "Blue portion (30% of the Main Panels)";
        rec.identified_by =
          "a filled blue rectangle (" +
          rec.fill +
          ") carrying no text; " +
          "SOP " +
          variant.section +
          " places the blue portion on the " +
          (variant.bandEdge === "right" ? "right" : "bottom");
        rec.is_blue_portion = true;
        out[key] = rec;
        continue;
      }
      if (fk.kind === "grey") {
        rec.sop_face = "Flap (pasting/glue)";
        rec.identified_by =
          "a grey filled panel (" +
          rec.fill +
          ") carrying no text" +
          ' -- the artwork labels this "Pasting Side", but that text is outlined vector' +
          " and is not in the extract";
        out[key] = rec;
        continue;
      }
    }

    // "Pasting Side" as REAL, extractable text (not the usual outlined-vector
    // case the grey/zero-span branch above handles) -- confirmed 2026-10-27,
    // execution ##### (Deflazacort #####): this product's "Pasting Side"
    // label is live text, split "Pas" / "ting Side" across two spans by a
    // kerning break, so rec.spans was 2 (not 0) and fell through every check
    // below into the generic "narrow panel -> Flap (tuck/glue tab)" branch.
    // That panel then had no OTHER content for labelElement's "largest type"
    // rule to work with (both spans are one size), so its own Flap fallback
    // ("a flap carries only the Trade Name") mislabelled "Pasting Side" AS
    // the Trade Name -- SOP 2.3 Flaps then graded ITS placement as if it
    // were the real trade name (a meaningless offset) and 1-7 graded its
    // font size against the body-copy X/2 rule. Matching on content, not
    // just on the usual "no text at all" signal, catches this regardless of
    // how the mid-word split falls. isFlapFace already excludes any
    // "pasting" sop_face from grading, same as the outlined-vector case.
    if (/pastingside/i.test(t.replace(/\s+/g, ""))) {
      rec.sop_face = "Flap (pasting/glue)";
      rec.identified_by =
        'carries only the "Pasting Side" guide label, not real content';
      out[key] = rec;
      continue;
    }

    const band = bandOf(rec);
    if (band) {
      rec.blue_portion_mm = band.mm;
      rec.blue_portion_pct = band.pct;
      rec.white_portion_pct = Number((100 - band.pct).toFixed(1));
      rec.blue_portion_edge = band.edge;
      rec.sop_face = "Main Panel";
      rec.identified_by =
        "a band spanning the panel across " +
        band.pct +
        "% of it, on the " +
        band.edge +
        " (SOP " +
        variant.section +
        ": 70% white / 30% blue)";
      out[key] = rec;
      continue;
    }

    if (FACE4_RE.test(t) && !FACE2_RE.test(t)) {
      rec.sop_face = "Face 4";
      rec.identified_by =
        "carries the manufacturing details / registration numbers";
      out[key] = rec;
      continue;
    }
    if (FACE2_RE.test(t) && !FACE4_RE.test(t)) {
      rec.sop_face = "Face 2";
      rec.identified_by = "carries the composition / storage / warnings";
      out[key] = rec;
      continue;
    }
    if (FACE2_RE.test(t) && FACE4_RE.test(t)) {
      // On a narrow carton this is CORRECT, not a defect: SOP 2.3.2 puts Face 2
      // and Face 4 on ONE panel, split Left | Right.
      rec.sop_face = variant.combinedFace24
        ? "Face 2 + Face 4 (combined, split Left | Right)"
        : "Face 2 and Face 4 content on one panel";
      rec.identified_by = variant.combinedFace24
        ? "carries both faces, as SOP 2.3.2 specifies for a carton under 30 mm wide"
        : "carries markers for both faces, which SOP " +
          variant.section +
          " keeps separate";
      out[key] = rec;
      continue;
    }
    // SOP 2.3.2 gives Face 3 nothing but the Trade Name -- but the SOP gives
    // the FLAP the Trade Name too, so content alone cannot separate them: on
    // ##### four panels carry only the trade name and all four were being
    // called Face 3. Face 3 is a full panel, so it must be main-panel sized
    // (L x H); anything smaller carrying the same copy is a flap.
    if (
      variant.combinedFace24 &&
      rec.spans > 0 &&
      !ACREF_RE.test(t) &&
      size &&
      size.W != null &&
      matchPair(rec, size.L, size.H)
    ) {
      rec.sop_face = "Face 3 (Trade Name only)";
      rec.identified_by =
        "a full L x H panel carrying only the trade name, as SOP 2.3.2 specifies for Face 3";
      out[key] = rec;
      continue;
    }
    if (Math.min(rec.width_mm || 0, rec.height_mm || 0) <= 10) {
      rec.sop_face = "Flap (tuck/glue tab)";
      rec.identified_by =
        "narrow panel (" + Math.min(rec.width_mm, rec.height_mm) + "mm)";
      out[key] = rec;
      continue;
    }
    if (
      ACREF_RE.test(t) ||
      rec.rotations.some((r) => r === 90 || r === 270 || r === 180)
    ) {
      rec.sop_face = "Flap";
      rec.identified_by =
        "rotated copy limited to the trade name / AC reference" +
        (size && size.W != null && matchPair(rec, size.W, size.H)
          ? ", dimensions match W x H"
          : "");
      out[key] = rec;
      continue;
    }
    if (size && size.W != null && matchPair(rec, size.L, size.H)) {
      rec.sop_face = "Main Panel";
      rec.identified_by = "dimensions match L x H, but no 30% band was found";
      out[key] = rec;
      continue;
    }
    // An L x W panel is a top/bottom closure. SOP 2.3.1 puts Face 2 and Face 4
    // there on a wide carton; 2.3.2 names no Face for it, so it is reported as
    // a closure flap rather than left unclassified.
    if (size && size.W != null && matchPair(rec, size.L, size.W)) {
      rec.sop_face = "Flap (top/bottom closure)";
      rec.identified_by =
        "dimensions match L x W and no face marker text is present; SOP " +
        variant.section +
        " names no Face here";
      out[key] = rec;
      continue;
    }
    rec.sop_face = "unclassified";
    rec.identified_by =
      "no blue band, no face marker text, and dimensions match no L/W/H pair";
    out[key] = rec;
  }

  // Where the blue portion is a separate rectangle rather than an inner box of
  // a main panel, relate it back to the main panel it belongs to, so the 70/30
  // split can still be reported.
  const blueRecs = Object.values(out).filter((x) => x.is_blue_portion);
  const mainRecs = Object.values(out).filter(
    (x) => x.sop_face === "Main Panel",
  );
  if (blueRecs.length && mainRecs.length) {
    const blue = blueRecs.sort(
      (a, b) => b.width_mm * b.height_mm - a.width_mm * a.height_mm,
    )[0];
    for (const m of mainRecs) {
      const across = variant.bandEdge === "right" ? m.width_mm : m.height_mm;
      const thick =
        variant.bandEdge === "right" ? blue.width_mm : blue.height_mm;
      if (!across || !thick) continue;
      m.blue_portion_mm = Number(thick.toFixed(2));
      m.blue_portion_pct = Number(((100 * thick) / across).toFixed(1));
      m.white_portion_pct = Number((100 - (100 * thick) / across).toFixed(1));
      m.blue_portion_edge = variant.bandEdge;
      m.blue_portion_note =
        "measured from the separate blue rectangle at panel " +
        blue.panel +
        ", which spans more than one panel";
    }
  }

  // Face 1 and Face 3 carry the same SOP spec and the artwork does not say
  // which is which, so they are numbered in reading order rather than guessed.
  const mainKeys = Object.keys(out)
    .filter((k) => out[k].sop_face === "Main Panel")
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  mainKeys.forEach((k, i) => {
    // Under 2.3.2 only Face 1 is a main panel; under 2.3.1 and 2.3.4 both
    // Face 1 and Face 3 are, and they share one spec, so they are numbered in
    // reading order rather than guessed at.
    out[k].sop_face =
      variant.combinedFace24 && i > 0
        ? "Main Panel (SOP 2.3.2 names only Face 1 as main -- a second is unexpected)"
        : "Face " + (i === 0 ? 1 : i === 1 ? 3 : i + 1) + " (Main Panel)";
    if (mainKeys.length === 2 && !variant.combinedFace24)
      out[k].face_number_note =
        "Face 1 and Face 3 carry the same SOP spec; numbered in reading order.";
  });

  for (const rec of Object.values(out)) {
    delete rec._text;
  }
  return { size, variant, faces: out };
}

// ── Face 2, cell by cell (SOP 2.3.1 / 2.3.2 / 2.3.4) ───────────────────────
//
// Face 2 is not free-positioned copy: it is a stack of boxed cells, one per SOP
// element, and the extractor already records them as the panel's inner boxes.
// On ##### there are exactly 7 boxes and exactly 7 SOP elements, and they
// correspond one to one:
//
//   1 Composicion: ...                            -> Composition
//   2 Via de administracion: Oral.                -> Route of administration
//   3 Almacenamiento: Conservar en un lugar seco   -> Storage
//   4 Producto medicinal, mantengase fuera ...     -> Pediatric Warning
//   5 Aspartame: Contiene fenilalanina, ...        -> Warning
//   6 Para informacion adicional: Ver inserto      -> For additional info
//   7 VENTA BAJO PRESCRIPCION MEDICA               -> Prescription Note
//
// This is what makes warning placement checkable at all. SOP 2.3.x gives
// "Warning" its own position, and that position is a cell on Face 2 -- so
// asking "is the warning text somewhere on the component" was the wrong
// question, and query 1-24 could not be settled without this.
//
// Face 4 is NOT cell-structured the same way: on ##### its 3 inner boxes hold
// the barcode and the logo, and every piece of copy sits outside them. So this
// audit is Face 2 only, and Face 4 needs its own, position-based.
// Order corrected 2026-09-12 per the SOP team: warning precedes pediatric
// warning (the code had them swapped), and dose_legend sits right after
// pediatric_warning, before additional_info and prescription_note. The array
// ORDER is the SOP order these elements are checked against (sopOrder in
// auditFace2 below reads straight off this array) -- confirmed correct as:
// composition > route > storage > warning > pediatric_warning > dose_legend
// > additional_info > prescription_note.
const FACE2_ELEMENTS = [
  {
    key: "composition",
    sop: "Composition",
    re: /composici[oó]n\s*:?\s/i,
    required: true,
  },
  {
    key: "route",
    sop: "Route of administration",
    re: /v[ií]a\s+de\s+administraci[oó]n\s*:|^para\s+uso\b/i,
    required: true,
  },
  {
    key: "storage",
    sop: "Storage",
    re: /almacenamiento\s*:|conservar\s+en\s+un\s+lugar/i,
    required: true,
  },
  {
    key: "warning",
    sop: "Warning (specific mandatory warnings)",
    re: null,
    required: false,
    note: "matched against the SOP 3.4.1 / 3.4.2 warning table rather than a fixed phrase",
  },
  {
    key: "pediatric_warning",
    sop: "Pediatric Warning",
    re: /fuera\s+del\s+alcance\s+de\s+los\s+ni[nñ]os/i,
    required: true,
  },
  {
    key: "dose_legend",
    sop: "Dose specific legend",
    re: /ag[ií]tese\s+antes\s+de\s+usar|dis[uú]elvase|ag[ií]tese\s+bien/i,
    required: false,
    note: "SOP 3.2.x dose-specific legends",
  },
  {
    key: "additional_info",
    sop: "For additional info / Method of preparation",
    re: /para\s+informaci[oó]n\s+adicional|ver\s+inserto|m[eé]todo\s+de\s+preparaci/i,
    required: false,
  },
  {
    key: "prescription_note",
    sop: "Prescription Note",
    re: /venta\s+bajo\s+prescripci[oó]n|venta\s+libre|sin\s+receta/i,
    required: false,
  },
  {
    key: "container_volume",
    sop: "Container Volume",
    re: /^\s*\d+(\.\d+)?\s*(ml|mL|g|mg)\s*$/,
    required: false,
  },
];

// Cells of a panel, each with the text whose centre falls inside it.
function panelCells(panel) {
  const boxes = (panel.inner_boxes_mm || []).map((b, i) => ({
    index: i,
    bbox_mm: b,
    width_mm: Number((b[2] - b[0]).toFixed(2)),
    height_mm: Number((b[3] - b[1]).toFixed(2)),
    texts: [],
  }));
  const outside = [];
  // Boxes nest: ##### draws an outer frame (31.6x49.6) around four inner cells.
  // Taking the FIRST box that contains a span put every line in the frame and
  // left all four cells empty, which read as three missing SOP elements on an
  // artwork that has them all. A span belongs to the SMALLEST box containing
  // it, and a box that contains other boxes is a frame, not a cell.
  const area = (x) =>
    (x.bbox_mm[2] - x.bbox_mm[0]) * (x.bbox_mm[3] - x.bbox_mm[1]);
  const contains = (o, i) =>
    o !== i &&
    o.bbox_mm[0] <= i.bbox_mm[0] + 0.3 &&
    o.bbox_mm[2] >= i.bbox_mm[2] - 0.3 &&
    o.bbox_mm[1] <= i.bbox_mm[1] + 0.3 &&
    o.bbox_mm[3] >= i.bbox_mm[3] - 0.3;
  for (const b of boxes) b.is_frame = boxes.some((other) => contains(b, other));

  for (const t of panel.text_elements || []) {
    const bb = t.bbox_mm;
    if (!bb) continue;
    const cx = (bb[0] + bb[2]) / 2,
      cy = (bb[1] + bb[3]) / 2;
    const holders = boxes.filter(
      (x) =>
        cx >= x.bbox_mm[0] - 0.5 &&
        cx <= x.bbox_mm[2] + 0.5 &&
        cy >= x.bbox_mm[1] - 0.5 &&
        cy <= x.bbox_mm[3] + 0.5,
    );
    const hit = holders.sort((a, b2) => area(a) - area(b2))[0];
    if (hit) hit.texts.push(t);
    else outside.push(t);
  }
  // Reading order down the face. Rotated faces are handled by the caller.
  boxes.sort((a, b) => a.bbox_mm[1] - b.bbox_mm[1]);
  // A frame that ended up holding text of its own keeps it; an empty frame is
  // dropped so it is not reported as an unrecognised cell.
  const frames = boxes.filter((b) => b.is_frame && !b.texts.length);
  return {
    boxes: boxes.filter((b) => !(b.is_frame && !b.texts.length)),
    outside,
    frames,
  };
}

// `warningRows` are the SOP 3.4.1/3.4.2 rows in scope for this component, so a
// cell can be recognised as the Warning cell by carrying one of them.
function auditFace2(panel, warningRows) {
  const { boxes, outside } = panelCells(panel);
  const de = (t) =>
    String(t == null ? "" : t)
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase();

  const cells = boxes.map((b, i) => {
    // Sort the spans inside the cell into reading order before joining. Joining
    // in extraction order produced "PRESCRIPCION MEDICA VENTA BAJO" on ##### and
    // "Para informacion adicional: inserto adjunto. Ver" on ##### -- corrupted
    // evidence that reads as an artwork defect when the artwork is correct.
    const sorted = b.texts.slice().sort((p1, p2) => {
      const a1 = p1.bbox_mm || [0, 0, 0, 0],
        a2 = p2.bbox_mm || [0, 0, 0, 0];
      const dy = (a1[1] + a1[3]) / 2 - (a2[1] + a2[3]) / 2;
      // Same line if the baselines are within half a line height.
      const lh = Math.max(a1[3] - a1[1], a2[3] - a2[1], 0.1);
      return Math.abs(dy) > lh * 0.5 ? dy : a1[0] - a2[0];
    });
    const text = sorted
      .map((t) => String(t.text || ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    // The cell's own box is the ruled table grid -- cells share a border with
    // their neighbours, so the gap between cell BOXES is always 0 by
    // construction and says nothing about print spacing. text_top_mm /
    // text_bottom_mm are the actual ink extent, for anything (like item 10,
    // "spacing between template text") that means the gap between one
    // block's TEXT and the next, not the table grid.
    const textTop = sorted.length ? Math.min(...sorted.map((t) => (t.bbox_mm || [0, 0, 0, 0])[1])) : null;
    const textBottom = sorted.length ? Math.max(...sorted.map((t) => (t.bbox_mm || [0, 0, 0, 0])[3])) : null;
    const cell = {
      cell: i + 1,
      width_mm: b.width_mm,
      height_mm: b.height_mm,
      top_mm: Number(b.bbox_mm[1].toFixed(2)),
      text_top_mm: textTop == null ? null : Number(textTop.toFixed(2)),
      text_bottom_mm: textBottom == null ? null : Number(textBottom.toFixed(2)),
      text: text,
      sop_element: null,
      matched_by: null,
    };
    for (const el of FACE2_ELEMENTS) {
      if (!el.re) continue;
      if (el.re.test(text)) {
        cell.sop_element = el.sop;
        cell.element_key = el.key;
        cell.matched_by = "its own label text";
        break;
      }
    }
    // A cell carrying an SOP warning is the Warning cell. Recognised by the
    // warning table, not by a phrase, because the wording differs per excipient.
    if (!cell.sop_element) {
      const row = (warningRows || []).find(
        (r) =>
          (r.w || []).some((w) => {
            const stem = de(w).slice(0, 40);
            return stem.length > 12 && de(text).includes(stem);
          }) || (r.a || []).some((a) => de(text).startsWith(de(a))),
      );
      if (row) {
        cell.sop_element = "Warning (specific mandatory warnings)";
        cell.element_key = "warning";
        cell.matched_by =
          "carries the SOP " + row.s + ' warning for "' + row.n + '"';
        cell.warning_excipient = row.n;
        cell.warning_verbatim = (row.w || []).some((w) =>
          de(text).includes(de(w)),
        );
      }
    }
    if (!cell.sop_element) {
      cell.sop_element = "unrecognised";
      cell.matched_by = null;
    }
    return cell;
  });

  const found = new Set(cells.map((c) => c.element_key).filter(Boolean));
  const missing = FACE2_ELEMENTS.filter(
    (el) => el.required && !found.has(el.key),
  ).map((el) => el.sop);

  // The SOP lists the elements in an order. Whether that order is normative is
  // not stated, so a difference is REPORTED and not failed -- on ##### the
  // Pediatric Warning precedes the Warning while the SOP lists the reverse.
  const sopOrder = FACE2_ELEMENTS.map((el) => el.key);
  const seen = cells.map((c) => c.element_key).filter(Boolean);
  const expected = sopOrder.filter((k) => seen.includes(k));
  const orderMatches = JSON.stringify(seen) === JSON.stringify(expected);

  return {
    panel: panel.grid_row + "." + panel.grid_col,
    cell_count: cells.length,
    cells,
    elements_present: [...found],
    required_elements_missing: missing,
    order_as_drawn: seen,
    order_per_sop: expected,
    order_matches_sop: orderMatches,
    order_note: orderMatches
      ? null
      : "The cells appear in a different order from the SOP listing. The SOP does not state " +
        "that its order is mandatory, so this is reported and not failed.",
    text_outside_any_cell: outside
      .map((t) => String(t.text || "").trim())
      .filter(Boolean),
  };
}

// ── Face 1 / Face 3 compliance (SOP 2.3.1 Main Panels) ─────────────────────
//
// This is the COMPLIANCE pass, not the arrangement pass. classifyFaces() says
// which panel is a main panel; this measures whether what is printed on it
// obeys the SOP:
//
//   Colour split       70% White (top) and 30% Blue (bottom)
//   Trade Name         centre-aligned within the white portion
//   "HOSPITAL USE"     one space below the Trade Name (if applicable)
//   Unit of dosage     centre-aligned, one line above the Route
//   Route of admin.    centre-aligned, 1 mm above the blue portion
//   Container Volume   bottom left within the blue section (reconstitution only)
//   ExamplePharma logo      length NMT 30% of the portion width; bottom and right
//                      margins equal and synced with the logo
//
// Every threshold here is quoted from the SOP, and each check reports what was
// required, where that requirement comes from, and what was measured -- the
// same evidence shape the query rules use.
const MAIN_TOL = {
  split_pct: 2.0, // the drawn 70/30 split, in percentage points
  centre_mm: 0.5, // centre-alignment, matching the header's own tolerance
  gap_mm: 0.5, // the stated 1 mm gap above the blue portion
  margin_mm: 0.5, // "bottom and right margins must be equal"
};

// A text bbox is the font's EM BOX, not its ink. On ##### "Para uso oral" at
// 4pt has a bbox 1.41 mm tall and 4pt = 1.4112 mm, so the bbox bottom is the
// DESCENDER line -- roughly a quarter of the em below the baseline.
//
// That matters because SOP 2.3.1 measures "1 mm above the blue portion" from
// the baseline, which is where a designer sets type. Measuring to the descender
// line reported 0.22-0.64 mm on every carton and failed 10 of 21 -- a uniform
// shortfall of about a quarter of the type size, which is the descender itself.
//
// Calibri's descender is 250/1000 of the em, and every carton here is Calibri.
// The ratio is per font, with 0.25 as the fallback, and the check reports which
// was used so a wrong assumption is visible rather than buried.
const DESCENDER_RATIO = {
  calibri: 0.25,
  arial: 0.212,
  helvetica: 0.207,
  "times new roman": 0.216,
  verdana: 0.21,
};
const MM_PER_PT = 25.4 / 72;

function baselineOf(item) {
  const bb = item.bbox || item.bbox_mm;
  if (!bb) return null;
  const size = item.size != null ? item.size : item.font_size_pt;
  if (!size) return { y: bb[3], basis: "bbox bottom (no font size available)" };
  const font = String(item.font || item.font_name || "").toLowerCase();
  const key = Object.keys(DESCENDER_RATIO).find((f) => font.includes(f));
  const ratio = key ? DESCENDER_RATIO[key] : 0.25;
  const em = size * MM_PER_PT;
  return {
    y: bb[3] - ratio * em,
    basis:
      "baseline, " +
      (key ? key : "default") +
      " descender " +
      ratio +
      " of a " +
      size +
      "pt em (" +
      (ratio * em).toFixed(2) +
      " mm above the bbox bottom)",
  };
}

// Text elements of a panel with their geometry, in reading order down the face.
function panelText(panel) {
  return (panel.text_elements || [])
    .filter((t) => t.bbox_mm)
    .map((t) => ({
      text: String(t.text || "").trim(),
      bbox: t.bbox_mm,
      // printed-glyph box (no leading/trailing space). Centring must use it:
      // AC0000's trade name span "... ExamplePharma " carries 1.3 mm of trailing
      // space, which read as +0.66 mm off centre on a name centred to 0.03 mm.
      ink: inkOf(t),
      cx: (inkOf(t)[0] + inkOf(t)[2]) / 2,
      cy: (t.bbox_mm[1] + t.bbox_mm[3]) / 2,
      size: t.font_size_pt,
      font: t.font_name,
      rot: t.rotation_deg || 0,
    }))
    .sort((a, b) =>
      Math.abs(a.cy - b.cy) > 0.6 ? a.cy - b.cy : a.bbox[0] - b.bbox[0],
    );
}

function auditMainPanel(panel, faceRec, ctx) {
  const r = ctx.recorder();
  const SOP = ctx.sopSection || "2.3.1";
  const bbox = panel.bbox_mm;
  if (!bbox) return null;
  const [px0, py0, px1, py1] = bbox;
  const panelW = px1 - px0,
    panelH = py1 - py0;
  const items = panelText(panel);

  // ── the 70/30 split ──────────────────────────────────────────────────────
  const bluePct = faceRec.blue_portion_pct;
  const edge = faceRec.blue_portion_edge || "bottom";
  r.check(
    "the main panel is split 70% white / 30% " +
      (edge === "right" ? "blue (right)" : "blue (bottom)"),
    { value: "30% blue", ...ctx.SRC.sop(SOP) },
    {
      value:
        bluePct == null ? "no blue portion found on this panel" : bluePct + "%",
      panel: faceRec.panel,
      face: faceRec.sop_face,
      blue_portion_mm: faceRec.blue_portion_mm,
    },
    bluePct != null && Math.abs(bluePct - 30) <= MAIN_TOL.split_pct,
  );

  // Where the blue portion starts, which the SOP measures the Route against.
  const blueStart =
    bluePct != null && faceRec.blue_portion_mm != null
      ? edge === "right"
        ? px1 - faceRec.blue_portion_mm
        : py1 - faceRec.blue_portion_mm
      : null;
  const whiteBox =
    blueStart == null
      ? null
      : edge === "right"
        ? [px0, py0, blueStart, py1]
        : [px0, py0, px1, blueStart];

  // ── [[PLACEHOLDER: SOP wording]] 1 mm above the blue portion ────────────────
  const route = items.find(
    (t) =>
      /^para\s+uso\b/i.test(t.text) ||
      /v[ií]a\s+de\s+administraci/i.test(t.text),
  );
  if (route && blueStart != null && edge === "bottom") {
    const base = baselineOf(route);
    const gap = blueStart - (base ? base.y : route.bbox[3]);
    r.check(
      "the route of administration sits 1 mm above the blue portion",
      {
        value:
          "1 mm (the SOP states the distance; the ±" +
          MAIN_TOL.gap_mm +
          " mm drawing tolerance is ours, not the SOP\u2019s)",
        ...ctx.SRC.sop(SOP),
      },
      {
        value: gap.toFixed(2) + " mm",
        text: route.text,
        measured_from: base ? base.basis : "bbox bottom",
        gap_to_bbox_bottom_mm: Number((blueStart - route.bbox[3]).toFixed(2)),
        panel: faceRec.panel,
        face: faceRec.sop_face,
      },
      Math.abs(gap - 1) <= MAIN_TOL.gap_mm,
    );
  } else if (!route) {
    r.add(
      "the route of administration must appear on the main panel",
      { value: 'a "Para uso ..." legend', ...ctx.SRC.sop(SOP) },
      { value: "not found on this panel", panel: faceRec.panel },
      "fail",
    );
  }

  // ── centre-alignment within the white portion ───────────────────────────
  // The SOP says "centre-aligned within the white portion", so the reference is
  // the white area, NOT the whole panel -- measuring against the panel centre
  // is wrong wherever the blue portion is off to one side.
  const centreRef = whiteBox
    ? (whiteBox[0] + whiteBox[2]) / 2
    : (px0 + px1) / 2;

  const centred = (label, item, required) => {
    if (!item) {
      if (required)
        r.add(
          label + " must appear on the main panel",
          { value: "present and centre-aligned", ...ctx.SRC.sop(SOP) },
          { value: "not found on this panel", panel: faceRec.panel },
          "fail",
        );
      return;
    }
    const off = item.cx - centreRef;
    // The SOP says "centre-aligned WITHIN THE WHITE PORTION", so the yardstick
    // is that region, not the panel -- and the report names it with its actual
    // coordinates so a reader can check the measurement rather than trust it.
    const ref = whiteBox
      ? "the 70% white portion of this face, spanning " +
        whiteBox[0].toFixed(2) +
        ".." +
        whiteBox[2].toFixed(2) +
        " mm, centre " +
        centreRef.toFixed(2) +
        " mm"
      : "the whole face, centre " +
        centreRef.toFixed(2) +
        " mm (no blue portion was found, so the white portion could not be isolated)";
    r.check(
      label + " is centre-aligned within the white portion",
      { value: "centred, ±" + MAIN_TOL.centre_mm + " mm", ...ctx.SRC.sop(SOP) },
      {
        value:
          (off >= 0 ? "+" : "") +
          off.toFixed(2) +
          " mm from the white-portion centre",
        text: item.text,
        panel: faceRec.panel,
        face: faceRec.sop_face,
        measured_against: ref,
      },
      Math.abs(off) <= MAIN_TOL.centre_mm + 0.05, // 0.05 mm measurement slack (owner 2026-11-23)
    );
  };

  // The trade name is the largest type on the panel, which is how it is
  // identified everywhere else in this workflow -- legend and boldness both
  // fail on real artwork.
  const biggest = items
    .filter((t) => t.size)
    .sort((a, b) => b.size - a.size)[0];
  const tradeName =
    biggest &&
    items.filter((t) => Math.abs((t.size || 0) - biggest.size) < 0.2);
  if (tradeName && tradeName.length) {
    const x0 = Math.min(...tradeName.map((t) => t.ink[0]));
    const x1 = Math.max(...tradeName.map((t) => t.ink[2]));
    centred(
      "the trade name",
      { cx: (x0 + x1) / 2, text: tradeName.map((t) => t.text).join(" ") },
      true,
    );
  } else {
    centred("the trade name", null, true);
  }

  const hospital = items.find((t) =>
    /uso\s+hospitalario|hospital\s+use/i.test(t.text),
  );
  if (hospital) centred('the "HOSPITAL USE" legend', hospital, false);

  if (route && edge === "bottom")
    centred("the route of administration", route, false);

  // ── ExamplePharma logo: NMT 30% of the blue portion width, equal margins ─────
  //
  // The logo is NOT "the largest inner box in the blue portion". The wordmark
  // is outlined vector art, so the extractor emits one rectangle per GLYPH --
  // seven of them on the Azithromycin carton, each about 2.5 x 3 mm. Taking the
  // largest single box measured one LETTER and reported the logo as
  // "0.763 : 1 (2.55 x 3.34 mm)", i.e. taller than wide, which no logo at
  // 15 : 3.5 can be.
  //
  // Adjacent boxes are clustered and the union measured instead. Those seven
  // union to 20.51 x 4.51 mm.
  //
  // Selection is deliberately INDEPENDENT of the ratio being checked: the
  // cluster is chosen by area and by being wider than tall, never by which one
  // best matches 15 : 3.5. Choosing on the ratio and then grading the ratio
  // would pass by construction.
  const LOGO_GLYPH_GAP_MM = 3;
  const LOGO_MARGIN_DEV_TOL_MM = 0.4; // developer tolerance, NOT in the SOP (owner 2026-11-19)
  const inner = (panel.inner_boxes_mm || []).map((b) => ({
    b,
    w: b[2] - b[0],
    h: b[3] - b[1],
  }));
  const logoParts =
    blueStart == null
      ? []
      : inner
          .filter((x) =>
            edge === "bottom"
              ? x.b[1] >= blueStart - 0.5
              : x.b[0] >= blueStart - 0.5,
          )
          // The portion's own frame is not a candidate.
          .filter((x) => x.w < panelW - 1);

  // Cluster left to right: boxes that overlap vertically and sit within a
  // glyph's gap of each other are pieces of one mark.
  const sortedParts = logoParts.slice().sort((a, b) => a.b[0] - b.b[0]);
  const clusters = [];
  for (const x of sortedParts) {
    const cur = clusters[clusters.length - 1];
    const overlapsY =
      cur && Math.min(cur.b[3], x.b[3]) - Math.max(cur.b[1], x.b[1]) > 0;
    if (cur && overlapsY && x.b[0] - cur.b[2] <= LOGO_GLYPH_GAP_MM) {
      cur.b = [
        Math.min(cur.b[0], x.b[0]),
        Math.min(cur.b[1], x.b[1]),
        Math.max(cur.b[2], x.b[2]),
        Math.max(cur.b[3], x.b[3]),
      ];
      cur.parts += 1;
    } else {
      clusters.push({ b: x.b.slice(), parts: 1 });
    }
  }
  const logo = clusters
    .map((c) => ({
      b: c.b,
      w: c.b[2] - c.b[0],
      h: c.b[3] - c.b[1],
      parts: c.parts,
    }))
    // A logo is wider than it is tall. This excludes a lone glyph without
    // assuming anything about the exact proportions being graded below.
    .filter((c) => c.w > c.h)
    .sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (logo) {
    const portionW = edge === "bottom" ? panelW : faceRec.blue_portion_mm;
    const pct = (100 * logo.w) / portionW;
    r.check(
      "the ExamplePharma logo is no wider than 30% of the blue portion",
      { value: "NMT 30% of the portion width", ...ctx.SRC.sop(SOP) },
      {
        value:
          pct.toFixed(1) +
          "% (" +
          logo.w.toFixed(2) +
          " mm of " +
          portionW.toFixed(2) +
          " mm)",
        panel: faceRec.panel,
        face: faceRec.sop_face,
      },
      +pct.toFixed(1) <= 30, // owner 2026-11-20: no tolerance, the logo must be 30% or less
    );

    // SOP 1.1.8 states the logo's proportions -- a hard number, and it also
    // confirms the box being measured really is the logo: 17.00 x 3.96 mm on
    // ##### is 4.29:1 against the SOP's 15:3.5 = 4.286:1.
    const ratio = logo.h > 0 ? logo.w / logo.h : null;
    const wantRatio = 15 / 3.5;
    r.check(
      "the logo keeps its 15 : 3.5 proportions",
      {
        value: "15 : 3.5 (" + wantRatio.toFixed(3) + " : 1)",
        ...ctx.SRC.sop("1.1.8"),
      },
      {
        value:
          ratio == null
            ? "logo height not measurable"
            : ratio.toFixed(3) +
              " : 1  (" +
              logo.w.toFixed(2) +
              " x " +
              logo.h.toFixed(2) +
              " mm)",
        panel: faceRec.panel,
        face: faceRec.sop_face,
      },
      ratio != null && Math.abs(ratio - wantRatio) <= 0.15,
    );

    // The SOP requires the bottom and right margins to be equal but states NO
    // TOLERANCE for it, anywhere. Asserting pass/fail here would be inventing
    // a threshold the SOP does not set -- and it showed: with a made-up
    // ±0.5 mm, 19 of 23 main panels 'failed' by a consistent ~1 mm, which is the
    // signature of a wrong basis rather than 19 defective artworks.
    //
    // The measurement is reported for a reviewer to judge, and the report says
    // plainly that the tolerance is missing from the source. Supply one and
    // this becomes a real pass/fail immediately.
    const rightMargin = px1 - logo.b[2];
    const bottomMargin = py1 - logo.b[3];
    const marginDelta = Math.abs(rightMargin - bottomMargin);
    r.add(
      "the logo bottom and right margins are equal",
      { value: "equal (the SOP states no tolerance; the developer tolerance is " + LOGO_MARGIN_DEV_TOL_MM + " mm)", ...ctx.SRC.sop(SOP) },
      {
        value:
          "right " +
          rightMargin.toFixed(2) +
          " mm, bottom " +
          bottomMargin.toFixed(2) +
          " mm  (differ by " +
          marginDelta.toFixed(2) +
          " mm)" +
          (marginDelta > 0.05 && marginDelta <= LOGO_MARGIN_DEV_TOL_MM
            ? " -- PASSED ON THE DEVELOPER TOLERANCE of " + LOGO_MARGIN_DEV_TOL_MM + " mm (not in the SOP)"
            : ""),
        panel: faceRec.panel,
        face: faceRec.sop_face,
        note: "The SOP states no tolerance: the margins must be equal. Developer tolerance (owner, 2026-11-19): a difference of up to " + LOGO_MARGIN_DEV_TOL_MM + " mm passes and is marked as passed on the developer tolerance; a larger difference fails.",
      },
      marginDelta <= LOGO_MARGIN_DEV_TOL_MM ? "pass" : "fail",
    );
  } else {
    r.add(
      "the ExamplePharma logo must sit within the blue portion",
      { value: "present in the blue portion", ...ctx.SRC.sop(SOP) },
      {
        value:
          blueStart == null
            ? "no blue portion found, so the logo could not be located"
            : "no logo-sized box found inside the blue portion",
        panel: faceRec.panel,
      },
      blueStart == null ? "no_reference_data" : "fail",
    );
  }

  return {
    panel: faceRec.panel,
    sop_face: faceRec.sop_face,
    sop_section: SOP,
    evidence: r.evidence,
    evidence_summary: r.summary(),
    verdict: r.verdict(),
  };
}

// ── Structured per-face output ──────────────────────────────────────────────
//
// One nested object per face, so every element is under the face it is printed
// on and nothing floats loose:
//
//   face
//     sop_face, panel, grid, size_mm, bbox_mm
//     position_mm      distances to the page / artboard / component edges
//     regions          white_portion and blue_portion, each with its own box
//     elements[]       every piece of copy, labelled with its SOP element,
//                      its own size, its distance to each edge OF THE FACE,
//                      and which region it sits in
//     checks[]         the evidence for this face
//
// Distances are given from every reference the extractor supplies, because the
// SOP measures different rules against different things -- "centred within the
// white portion" is relative to a region, "1 mm above the blue portion" to a
// region edge, "bottom and right margins" to the face edges.
const MM = (n) => (n == null ? null : Number(n.toFixed(2)));

// What each element on a carton face is, per SOP 2.3.1. Order matters: the
// first match wins, so the specific patterns come before the loose ones.
// The composition block is not one element. Every carton and foil in the corpus
// writes it the same way:
//
//   Composicion:                     heading
//   Cada 1g contiene:                basis -- what the quantities are per
//   Valerato de betametasona         active ingredient, salt form
//   Eq. a Betametasona     1 mg      equivalence -- base name and strength
//   Excipientes            c.s.p.    excipients, quantum satis
//
// The distinction matters downstream: 1-21 reads the strength, 1-22 checks the
// salt-to-base arithmetic, 1-25 compares the whole composition against the QQF
// and 1-44 the excipients against the master formula. Labelling every line
// "Composition" throws all four away.
//
// Loratadina is the ACTIVE ingredient, not an excipient -- the excipients are
// the separate "Excipientes c.s.p." line.
const COMPOSITION_PARTS = [
  { sop: "Composition (excipients)", re: /^\s*excipientes?\b/i },
  {
    sop: "Composition (active ingredient equivalence)",
    re: /^\s*eq\.?\s*a\b|equivalente\s+a\b/i,
  },
  { sop: "Composition (basis)", re: /^\s*cada\b[^:]*contiene\s*:?\s*$/i },
  { sop: "Composition (heading)", re: /^\s*composici[o\u00f3]n\s*:?\s*$/i },
  { sop: "Composition (colour declaration)", re: /^\s*colou?r\s*:/i },
];

// Has this line got a quantity on it? That is what separates an active stated
// with its strength ("Loratadina 10 mg") from a salt name whose strength is on
// the following equivalence line ("Sulfato de gentamicina").
const HAS_QUANTITY = /\d+(?:[.,]\d+)?\s*(?:mg|g|ml|mcg|ug|iu|ui|%)\b/i;

function compositionPart(text) {
  for (const p of COMPOSITION_PARTS) if (p.re.test(text)) return p.sop;
  const t = String(text || "").trim();
  if (!t) return null;
  return HAS_QUANTITY.test(t)
    ? "Composition (active ingredient and strength)"
    : "Composition (active ingredient)";
}

// Label the registration COUNTRY lines structurally.
//
// SOP 2.3.x prints "[[PLACEHOLDER: SOP wording]]" as a heading with one line per market
// beneath it, in the same column. Which markets appear varies per product, so
// matching country NAMES means maintaining that list forever -- and it was not
// maintained: Bolivia and Venezuela came through as "not labelled" on Face 4
// while their seven neighbours were labelled correctly.
//
// The SHAPE is the reliable part: a short "Something :" line, in the heading's
// own column, below it, until the run is broken by something that is not one.
const REGISTRATION_LINE =
  /^[A-Za-z\u00c0-\u00ff][A-Za-z\u00c0-\u00ff.\s]{2,26}:\s*\S*\s*$/;

function labelRegistrationRun(elements) {
  const head = elements.findIndex((e) =>
    /registro\s+sanitario/i.test(String(e.text || "")),
  );
  if (head < 0) return elements;
  const col = elements[head].column;
  for (let i = head + 1; i < elements.length; i++) {
    const e = elements[i];
    if (e.column !== col) continue; // a different column entirely
    if (!REGISTRATION_LINE.test(String(e.text || "").trim())) break; // run ended
    if (!e.sop_element || e.sop_element === "unrecognised") {
      e.sop_element = "[[PLACEHOLDER: SOP wording]]";
      e.matched_by =
        'structure: a "Country :" line in the [[PLACEHOLDER: SOP wording]] column';
    }
  }
  return elements;
}

// ── Column grouping for a face's elements ──────────────────────────────────
//
// Ordering elements by y-then-x reads two SIDE-BY-SIDE blocks as one
// interleaved list. On Face 4 of a carton the address sits at x=82.6 and the
// registration list at x=132.7, and pure y ordering produced
//   12 Address "Fabricado en la India por:"
//   13 Registration "Costa Rica :"
//   14 Address "ExamplePharma Ltd."
//   15 Registration "Bolivia :"
// -- the manufacturer address cut in half by country names. A reviewer reading
// that cannot tell the two blocks apart, and the colon-alignment rules cannot
// group them either.
//
// Columns are found from the x-starts: a gap wider than COLUMN_GAP_MM between
// consecutive x-starts, where the two groups also overlap vertically, is a real
// column boundary rather than an indent.
const COLUMN_GAP_MM = 12;

function columnsOf(items) {
  const withX = items
    .filter((t) => t.bbox_mm)
    .slice()
    .sort((a, b) => a.bbox_mm[0] - b.bbox_mm[0]);
  if (withX.length < 2) return new Map(items.map((t) => [t, 0]));

  // Cut where consecutive x-starts jump by more than the gap.
  const cuts = [];
  for (let i = 1; i < withX.length; i++) {
    const gap = withX[i].bbox_mm[0] - withX[i - 1].bbox_mm[0];
    if (gap >= COLUMN_GAP_MM)
      cuts.push((withX[i].bbox_mm[0] + withX[i - 1].bbox_mm[0]) / 2);
  }
  const assign = new Map();
  for (const t of items) {
    let col = 0;
    for (const c of cuts) if (t.bbox_mm && t.bbox_mm[0] >= c) col++;
    assign.set(t, col);
  }
  // Only honour the split when the columns actually COEXIST vertically. Two
  // stacked blocks separated horizontally by chance are one reading order, not
  // two columns.
  const spans = new Map();
  for (const [t, c] of assign.entries()) {
    if (!t.bbox_mm) continue;
    const cur = spans.get(c) || [Infinity, -Infinity];
    spans.set(c, [
      Math.min(cur[0], t.bbox_mm[1]),
      Math.max(cur[1], t.bbox_mm[3]),
    ]);
  }
  const keys = [...spans.keys()].sort((a, b) => a - b);
  let overlaps = false;
  for (let i = 1; i < keys.length; i++) {
    const [aTop, aBot] = spans.get(keys[i - 1]);
    const [bTop, bBot] = spans.get(keys[i]);
    if (Math.min(aBot, bBot) - Math.max(aTop, bTop) > 1) {
      overlaps = true;
      break;
    }
  }
  if (!overlaps) return new Map(items.map((t) => [t, 0]));
  return assign;
}

const CARTON_ELEMENT_MATCHERS = [
  {
    sop: "Prescription Note",
    re: /venta\s+bajo\s+prescripci|venta\s+libre|sin\s+receta/i,
  },
  { sop: '"HOSPITAL USE"', re: /uso\s+hospitalario|hospital\s+use/i },
  {
    sop: "Route of administration",
    re: /^\s*para\s+uso\b|v[ií]a\s+de\s+administraci/i,
  },
  { sop: "Composition", re: /composici[oó]n/i },
  { sop: "Storage", re: /almacenamiento|conservar\s+en\s+un\s+lugar/i },
  {
    sop: "Pediatric Warning",
    re: /fuera\s+del\s+alcance\s+de\s+los\s+ni[nñ]os/i,
  },
  {
    sop: "Manufacturing Details",
    re: /c[oó]digo\s*:|lote\s*no|fecha\s*fab|vence\s*:/i,
  },
  // The heading only. The country lines beneath it are labelled STRUCTURALLY
  // by registrationRun() below -- a hardcoded country list silently dropped
  // Bolivia and Venezuela, which then showed as "not labelled" on Face 4, and
  // would drop the next new market too.
  // Two signals, deliberately. labelRegistrationRun() handles this
  // structurally on carton faces -- a \"Country :\" run in the heading's own
  // column -- which is what finally caught Bolivia and Venezuela. But Tube
  // and [[PLACEHOLDER: SOP wording]] faces are built by a different path that never runs
  // that pass, and narrowing this matcher to the heading alone silently
  // unlabelled 42 country lines on those components. So the name list stays
  // as the fallback: structure first where it runs, names everywhere else.
  {
    sop: "[[PLACEHOLDER: SOP wording]]",
    re: /registro\s+sanitario|guatemala|honduras|el\s+salvador|nicaragua|rep\.?\s*dom|panama|costa\s+rica|bolivia|venezuela/i,
  },
  {
    sop: "Address",
    re: /fabricado\s+en|ExamplePharma\s+pharmaceuticals|ExamplePharma\s+llp/i,
  },
  { sop: "AC Reference and Version", re: /\bAC\s?\d{3,}\s?V\.?\d/i },
  {
    sop: "Method of preparation",
    re: /forma\s+de\s+preparaci|para\s+informaci[oó]n\s+adicional|ver\s+inserto/i,
  },
  {
    sop: "Dose specific legend",
    re: /ag[ií]tese|dis[uú]elvase|solo\s+para\s+uso\s+externo|mantenga\s+el\s+tubo/i,
  },
  // The pack count ("100 Tabletas de desintegracion oral"), NOT the strength
  // ("10 mg Tabletas"). A number followed by a mass or volume unit is the
  // strength and belongs to the trade-name block, so it is excluded.
  {
    sop: "Unit of dosage form",
    re: /^\s*\d+\s*(?!(?:mg|g|ml|mcg|ug|iu|%)\b)(tabletas?|c[aá]psulas?|sobres?|viales?|ampollas?|comprimidos?|grageas?)\b/i,
  },
  { sop: "Container Volume", re: /^\s*\d+(\.\d+)?\s*(ml|mL|g|mg)\s*$/ },
];

// The SOP element a piece of copy is, per SOP 2.3.1.
//
// The named patterns are tried FIRST and "largest type on the face" is only a
// fallback. Running the size heuristic first labelled every element on Face 4
// as the trade name: that face sets all fifteen lines at one size, so "largest"
// matched all of them, and Codigo / Guatemala / the address all came back as
// the trade name.
//
// The fallback also requires actual size variation on the face. Where every
// line is the same size, "largest" carries no information at all.
function labelElement(text, opts) {
  for (const m of CARTON_ELEMENT_MATCHERS)
    if (m.re.test(text)) {
      // Break the composition down rather than returning one label for all of it.
      return m.sop === "Composition" ? compositionPart(text) : m.sop;
    }
  // The SOP names ONE element, "Trade Name/Translated Name", and the artwork
  // sets it across however many lines it needs -- two on a carton
  // ("LORATADINA ExamplePharma" / "10 mg Tabletas"), four on the ##### label
  // ("LACTULOSA" / "ExamplePharma" / "10 g/15 ml" / "Jarabe").
  //
  // Every line carries the same element name. Giving the second line a
  // different label split one SOP element into two on the carton while the
  // label and foil kept it whole, so the same thing was reported three
  // different ways. The line structure is not lost: it is recorded as
  // block_line / block_lines on the element, which is data rather than a
  // second element name.
  if (opts && opts.isLargest && opts.hasSizeVariation)
    return "Trade Name/Translated Name";
  return null;
}

// Distances from a box to the four edges of an enclosing box.
function edgeDistances(inner, outer) {
  if (!inner || !outer) return null;
  return {
    left: MM(inner[0] - outer[0]),
    top: MM(inner[1] - outer[1]),
    right: MM(outer[2] - inner[2]),
    bottom: MM(outer[3] - inner[3]),
  };
}

function buildFaceJson(panel, faceRec, variant, checks, ctx, componentType) {
  const bbox = panel.bbox_mm;
  const [fx0, fy0, fx1, fy1] = bbox || [0, 0, 0, 0];
  const pos = panel.position || {};

  // ── regions ──────────────────────────────────────────────────────────────
  const regions = {};
  if (faceRec.blue_portion_mm != null) {
    const edge = faceRec.blue_portion_edge || "bottom";
    const t = faceRec.blue_portion_mm;
    const blue =
      edge === "right" ? [fx1 - t, fy0, fx1, fy1] : [fx0, fy1 - t, fx1, fy1];
    const white =
      edge === "right" ? [fx0, fy0, fx1 - t, fy1] : [fx0, fy0, fx1, fy1 - t];
    regions.blue_portion = {
      share_pct: faceRec.blue_portion_pct,
      edge,
      size_mm: { width: MM(blue[2] - blue[0]), height: MM(blue[3] - blue[1]) },
      bbox_mm: blue.map(MM),
      sop: "SOP " + variant.section + ": 30% blue portion",
    };
    regions.white_portion = {
      share_pct: faceRec.white_portion_pct,
      size_mm: {
        width: MM(white[2] - white[0]),
        height: MM(white[3] - white[1]),
      },
      bbox_mm: white.map(MM),
      sop: "SOP " + variant.section + ": 70% white portion",
    };
  }
  // Where a face is a stack of boxed cells, the SOP element belongs to the CELL,
  // not to each span inside it. Matching span by span left every continuation
  // line unlabelled -- "Cada tableta de desintegracion oral contiene:",
  // "Loratadina", "Excipientes" are all the Composition cell, and
  // "Contiene fenilalanina..." is the Warning cell.
  //
  // A cell is labelled from its joined text, then every span inside inherits it.
  const cellBoxes = (panel.inner_boxes_mm || []).map((b) => ({
    bbox: b,
    texts: [],
  }));
  const areaOf = (b) => (b[2] - b[0]) * (b[3] - b[1]);
  const holds = (b, bb) => {
    const cx = (bb[0] + bb[2]) / 2,
      cy = (bb[1] + bb[3]) / 2;
    return (
      cx >= b[0] - 0.5 &&
      cx <= b[2] + 0.5 &&
      cy >= b[1] - 0.5 &&
      cy <= b[3] + 0.5
    );
  };
  for (const t of panel.text_elements || []) {
    if (!t.bbox_mm) continue;
    // Smallest containing box, so an outer frame does not swallow the cells.
    const hit = cellBoxes
      .filter((c) => holds(c.bbox, t.bbox_mm))
      .sort((a, b) => areaOf(a.bbox) - areaOf(b.bbox))[0];
    if (hit) hit.texts.push(String(t.text || ""));
  }
  const cellLabel = new Map();
  for (const c of cellBoxes) {
    if (!c.texts.length) continue;
    const joined = c.texts.join(" ").replace(/\s+/g, " ").trim();
    let label = null;
    for (const m of CARTON_ELEMENT_MATCHERS)
      if (m.re.test(joined)) {
        label = m.sop;
        break;
      }
    // A cell carrying an SOP warning is the Warning cell; its wording differs
    // per excipient so it is recognised from the warning table, not a phrase.
    if (!label && typeof sopWarningsFor === "function") {
      const de = (x) =>
        String(x)
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase();
      const rows = sopWarningsFor(componentType || "");
      const hit = rows.find((r) =>
        (r.a || []).some((a) => de(joined).startsWith(de(a))),
      );
      if (hit) label = "Warning (specific mandatory warnings)";
    }
    if (label)
      for (const t of panel.text_elements || [])
        if (t.bbox_mm && holds(c.bbox, t.bbox_mm))
          cellLabel.set(
            t,
            label === "Composition"
              ? compositionPart(String(t.text || ""))
              : label,
          );
  }

  const regionOf = (bb) => {
    for (const [name, reg] of Object.entries(regions)) {
      const cx = (bb[0] + bb[2]) / 2,
        cy = (bb[1] + bb[3]) / 2;
      if (
        cx >= reg.bbox_mm[0] &&
        cx <= reg.bbox_mm[2] &&
        cy >= reg.bbox_mm[1] &&
        cy <= reg.bbox_mm[3]
      )
        return name;
    }
    return null;
  };

  // ── elements ─────────────────────────────────────────────────────────────
  const raw = (panel.text_elements || []).filter((t) => t.bbox_mm);
  const sizes = raw.map((t) => t.font_size_pt || 0).filter((n) => n > 0);
  const maxSize = Math.max(0, ...sizes);
  const minSize = sizes.length ? Math.min(...sizes) : 0;
  const hasSizeVariation = maxSize - minSize > 0.2;
  let largestSeen = 0;
  // Column first, then y within the column -- so a block that sits beside
  // another block is read as a block, not spliced into it. Where the face has
  // only one column this is identical to the old y-then-x order.
  const colOf = columnsOf(raw);
  const elements = raw
    .slice()
    .sort((a, b) => {
      const ca = colOf.get(a) || 0,
        cb = colOf.get(b) || 0;
      if (ca !== cb) return ca - cb;
      const ay = (a.bbox_mm[1] + a.bbox_mm[3]) / 2,
        by = (b.bbox_mm[1] + b.bbox_mm[3]) / 2;
      return Math.abs(ay - by) > 0.6 ? ay - by : a.bbox_mm[0] - b.bbox_mm[0];
    })
    .map((t, i) => {
      const bb = t.bbox_mm;
      const isLargest =
        maxSize > 0 && Math.abs((t.font_size_pt || 0) - maxSize) < 0.2;
      if (isLargest) largestSeen++;
      const blockLines = raw.filter(
        (x) => maxSize > 0 && Math.abs((x.font_size_pt || 0) - maxSize) < 0.2,
      ).length;
      const region = regionOf(bb);
      const ref = region ? regions[region].bbox_mm : bbox;
      const base =
        ctx && ctx.baselineOf
          ? ctx.baselineOf({
              bbox: bb,
              size: t.font_size_pt,
              font: t.font_name,
            })
          : null;
      return {
        order: i + 1,
        column: colOf.get(t) || 0,
        // Cell label first, then the span matchers, then the flap rule.
        ...(isLargest && hasSizeVariation && !cellLabel.get(t)
          ? { block_line: largestSeen, block_lines: blockLines }
          : {}),
        sop_element:
          cellLabel.get(t) ||
          labelElement(String(t.text || ""), {
            isLargest,
            hasSizeVariation,
            largestIndex: largestSeen - 1,
          }) ||
          // SOP 2.3.1 gives the Flap the Trade Name and the AC Reference and
          // nothing else. A flap sets every line at one size, so there is no
          // size variation for the "largest type" rule to work with.
          (/Flap/.test(faceRec.sop_face || "")
            ? "Trade Name/Translated Name"
            : null),
        text: String(t.text || "").trim(),
        size_mm: { width: MM(bb[2] - bb[0]), height: MM(bb[3] - bb[1]) },
        bbox_mm: bb.map(MM),
        ...(t.ink_bbox_mm ? { ink_bbox_mm: t.ink_bbox_mm.map(MM) } : {}),
        // The bbox is the font's em box; the baseline is what the SOP measures
        // distances from, so it is carried explicitly.
        baseline_y_mm: base ? MM(base.y) : null,
        font: {
          name: t.font_name || null,
          size_pt: t.font_size_pt,
          size_pt_raw: t.font_size_pt_raw,
          bold: !!t.is_bold,
          italic: !!t.is_italic,
          colour: t.color_hex || null,
        },
        rotation_deg: t.rotation_deg || 0,
        in_region: region,
        position_mm: {
          from_face: edgeDistances(bb, bbox),
          ...(region ? { ["from_" + region]: edgeDistances(bb, ref) } : {}),
          centre_offset_x_mm: MM((bb[0] + bb[2]) / 2 - (ref[0] + ref[2]) / 2),
          centre_offset_y_mm: MM((bb[1] + bb[3]) / 2 - (ref[1] + ref[3]) / 2),
          centre_measured_against: region || "the whole face",
        },
      };
    });
  labelRegistrationRun(elements);

  // ── boxes drawn on the face that are not text ───────────────────────────
  const graphics = (panel.inner_boxes_mm || []).map((b, i) => ({
    index: i + 1,
    size_mm: { width: MM(b[2] - b[0]), height: MM(b[3] - b[1]) },
    bbox_mm: b.map(MM),
    in_region: regionOf(b),
    position_mm: { from_face: edgeDistances(b, bbox) },
    // Named where it can be named from geometry alone; the caller's checks say
    // more (the logo is the box inside the blue portion, the barcode the pair
    // of boxes on Face 4).
    likely:
      b[2] - b[0] >= fx1 - fx0 - 1.5
        ? "full-width band (colour portion)"
        : null,
  }));

  return {
    sop_face: faceRec.sop_face,
    panel: faceRec.panel,
    grid: { row: panel.grid_row, col: panel.grid_col },
    identified_by: faceRec.identified_by || null,
    size_mm: { width: MM(panel.width_mm), height: MM(panel.height_mm) },
    bbox_mm: bbox ? bbox.map(MM) : null,
    fill_colour: panel.fill_color_hex || null,
    stroke_width_pt:
      panel.stroke_width_pt != null ? panel.stroke_width_pt : null,
    position_mm: {
      from_page: pos.page || null,
      from_artboard: pos.artboard || null,
      from_component: pos.component || null,
    },
    regions,
    element_count: elements.length,
    elements,
    graphics,
    checks: checks || [],
    // A face whose only check says "not checked" must not read as a pass.
    verdict:
      !checks || !checks.length
        ? "not_checked"
        : checks.some((c) => c.verdict === "fail")
          ? "fail"
          : checks.some((c) => c.verdict === "needs_review")
            ? "needs_review"
            : checks.some((c) => c.verdict === "pass")
              ? "pass"
              : "not_checked",
  };
}

// ── SOP layout compliance, dispatched by component type ────────────────────
//
// One auditor per component type, selected from the header's own Component Type
// cell. Every component has a different SOP section and a different set of
// faces, so a single shared routine ends up guessing: the same code that reads
// a carton's 70/30 split has no meaning on a foil, and "alst foil" silently
// inherited plain Foil's substrate until the two were separated.
//
// This sits ALONGSIDE the query rules in the same node, the way the header node
// carries query_results and cell_verifications together:
//
//   component_results  the 62 art_queries that address this component
//   face_results       the SOP 2.3.x / 2.4.x / 2.5 / 2.6 layout checks
//
// They share this node because they share data. Query 1-24 cannot be settled
// without the face model -- SOP 2.3.x gives "Warning" a designated cell on
// Face 2, so "is the warning text present" is a face question, not a text
// question. Splitting them across nodes would mean recomputing the panel index
// and the face classification, or merging them back together downstream.
const COMPONENT_AUDITORS = [
  { match: /[[PLACEHOLDER: SOP wording]]|inner carton/i, sop: "2.3", fn: "auditCarton" },
  { match: /mono carton/i, sop: "2.3", fn: "auditCarton" },
  // ALST Foil is a distinct component type, not a plain Foil in a bigger sheet.
  // ##### prints it on a 195 x 150 mm sheet with six stereo print boxes and the
  // trade name repeated eighteen times, and the standard 2.5 track model puts
  // the trade name 13-15 mm off centre on every detected track -- the same
  // systematic, same-magnitude offset that has meant "wrong reference" every
  // other time in this workflow, not a real defect. It needs its own layout
  // basis before anything is asserted about it.
  {
    match: /alst foil/i,
    sop: "2.5",
    fn: null,
    note: "ALST Foil uses a multi-track sheet layout that SOP 2.5 does not describe directly.",
  },
  { match: /foil/i, sop: "2.5", fn: "auditFoil" },
  { match: /[[PLACEHOLDER: SOP wording]]|label/i, sop: "2.4", fn: "auditLabel" },
  { match: /insert/i, sop: "2.6", fn: "auditInsert" },
  { match: /tube/i, sop: "2.1.6", fn: null },
  { match: /sachet/i, sop: null, fn: null },
];

function pickAuditor(componentType) {
  const key = String(componentType || "")
    .toLowerCase()
    .trim();
  if (!key) return null;
  // Longest match wins, so "alst foil" does not resolve to the "foil" auditor.
  let best = null;
  for (const a of COMPONENT_AUDITORS) {
    const m = key.match(a.match);
    if (!m) continue;
    if (!best || m[0].length > best.len) best = { ...a, len: m[0].length };
  }
  return best;
}

// ── Outer / Mono / Inner Carton (SOP 2.3.1-2.3.4) ──────────────────────────
function auditCarton(artwork, header, componentType, webhook, ctx) {
  const cls = classifyFaces(artwork, header, componentType, webhook);
  const byKey = {};
  for (const comp of (artwork && artwork.components) || [])
    for (const p of comp.panels || []) byKey[p.grid_row + "." + p.grid_col] = p;

  const faceCtx = {
    recorder: evidenceRecorder,
    SRC,
    sopSection: cls.variant.section,
    baselineOf: baselineOf,
  };
  const checksByPanel = {};

  // Face 1 / Face 3 -- measurable geometry.
  //
  // Matched on "Face N (Main Panel)", NOT on the substring "Main Panel":
  // the blue rectangle is labelled "Blue portion (30% of the Main Panels)",
  // which contains that substring, so a loose test ran the main-panel audit on
  // the blue rectangle itself and reported the trade name and the route as
  // missing from it.
  for (const [key, rec] of Object.entries(cls.faces)) {
    if (!/^Face \d+ \(Main Panel\)$/.test(rec.sop_face) || !byKey[key])
      continue;
    const a = auditMainPanel(byKey[key], rec, faceCtx);
    if (a)
      (checksByPanel[key] = checksByPanel[key] || []).push({
        area: "SOP " + cls.variant.section + " main panel layout",
        verdict: a.verdict,
        evidence_summary: a.evidence_summary,
        evidence: a.evidence,
      });
  }

  // Face 2 -- the cell stack.
  const warningRows =
    typeof sopWarningsFor === "function" ? sopWarningsFor(componentType) : [];
  for (const [key, rec] of Object.entries(cls.faces)) {
    if (!/^Face 2/.test(rec.sop_face) || !byKey[key]) continue;

    // SOP 2.3.4 heads its own column "Face 2 (Without box compartments)", so a
    // cream/gel/ointment carton draws no cells there and its content is placed
    // by position in a Left | Right split. Walking cells finds none and reports
    // every required element as missing -- four false failures on 12146. That
    // layout needs its own auditor; until it exists, say so.
    if (cls.variant.section === "2.3.4") {
      const r0 = evidenceRecorder();
      r0.add(
        "Face 2 of a Cream/Gel/Ointment carton is laid out without box compartments",
        {
          value:
            "SOP 2.3.4 Left | Right split: Composition, Route, Storage, Warning, " +
            "Pediatric Warning on the left; Dose specific legends, For additional info, " +
            "Prescription Note on the right",
          ...SRC.sop(
            "2.3.4",
            'the section heads this column "Face 2 (Without box compartments)"',
          ),
        },
        {
          value:
            (byKey[key].text_span_count || 0) +
            " text elements, " +
            (byKey[key].inner_boxes_mm || []).length +
            " drawn boxes",
          panel: key,
        },
        "not_checked",
      );
      (checksByPanel[key] = checksByPanel[key] || []).push({
        area: "SOP 2.3.4 Face 2 (no box compartments)",
        verdict: "not_checked",
        evidence_summary: r0.summary(),
        evidence: r0.evidence,
      });
      continue;
    }

    const a = auditFace2(byKey[key], warningRows);
    const r = evidenceRecorder();
    for (const el of a.required_elements_missing)
      r.add(
        "SOP " + cls.variant.section + ' requires "' + el + '" on Face 2',
        { value: el, ...SRC.sop(cls.variant.section) },
        { value: "no cell on Face 2 carries it", panel: a.panel },
        "fail",
      );
    for (const c of a.cells) {
      if (c.sop_element === "unrecognised") {
        r.add(
          "every cell on Face 2 should correspond to an SOP element",
          {
            value: "one of the SOP " + cls.variant.section + " Face 2 elements",
            ...SRC.sop(cls.variant.section),
          },
          {
            value: c.text ? c.text.slice(0, 120) : "(empty cell)",
            panel: a.panel,
            cell: c.cell,
            size_mm: c.width_mm + " x " + c.height_mm,
          },
          c.text ? "needs_review" : "not_applicable",
        );
        continue;
      }
      r.add(
        "Face 2 cell " + c.cell + ' carries "' + c.sop_element + '"',
        { value: c.sop_element, ...SRC.sop(cls.variant.section) },
        {
          value: c.text.slice(0, 150),
          panel: a.panel,
          cell: c.cell,
          matched_by: c.matched_by,
          ...(c.warning_excipient
            ? {
                warning_excipient: c.warning_excipient,
                wording_verbatim: c.warning_verbatim,
              }
            : {}),
        },
        "pass",
      );
    }
    // Always emitted, not just on failure -- query 1-51 re-surfaces this
    // evidence under its own banner (2026-09-12), and a check that only ever
    // appears when it fails cannot be told apart from one that was never run.
    r.check(
      "the Face 2 cells follow the order the SOP lists them in",
      { value: a.order_per_sop.join(" > "), ...SRC.sop(cls.variant.section) },
      {
        value: a.order_as_drawn.join(" > "),
        panel: a.panel,
        note: "The SOP order is taken as the standard; no document contradicts it.",
      },
      a.order_matches_sop,
    );
    (checksByPanel[key] = checksByPanel[key] || []).push({
      area: "SOP " + cls.variant.section + " Face 2 cells",
      cell_count: a.cell_count,
      cells: a.cells,
      verdict: r.verdict(),
      evidence_summary: r.summary(),
      evidence: r.evidence,
    });
  }

  // Every panel gets a nested entry, keyed by its SOP face name so the shape
  // reads as the artwork does. A panel with no checks yet still carries its
  // dimensions, position and labelled elements -- that is the point of the
  // structure: nothing about a face lives outside the face.
  const faces = {};
  for (const [key, rec] of Object.entries(cls.faces)) {
    const panel = byKey[key];
    if (!panel) continue;
    const entry = buildFaceJson(
      panel,
      rec,
      cls.variant,
      checksByPanel[key] || [],
      faceCtx,
      componentType,
    );
    // Several flaps share a name, so the key carries the panel address too.
    const label = /^Face \d/.test(rec.sop_face)
      ? rec.sop_face
      : rec.sop_face + " [" + key + "]";
    faces[label] = entry;
  }

  const all = Object.values(faces);
  const verdicts = all.map((f) => f.verdict);
  return {
    component_type: componentType,
    sop_section: cls.variant.section,
    sop_layout: cls.variant.label,
    declared_size_mm: cls.size
      ? {
          L: cls.size.L,
          W: cls.size.W,
          H: cls.size.H,
          source_text: cls.size.source_text,
        }
      : null,
    face_count: all.length,
    faces,
    face_index: buildFaceIndex(faces),
    unnamed_panels: all
      .filter((f) => f.sop_face === "unclassified")
      .map((f) => ({
        panel: f.panel,
        size_mm: f.size_mm,
        element_count: f.element_count,
      })),
    overall_status: verdicts.includes("fail")
      ? "fail"
      : verdicts.includes("needs_review")
        ? "needs_review"
        : verdicts.some((v) => v === "pass")
          ? "pass"
          : "not_applicable",
  };
}

// ── Panel notation and the face index ──────────────────────────────────────
//
// Panels are addressed as ROW.COLUMN -- "2.1" is row 2, column 1 -- counted
// from the top-left of the component as it is drawn on the page, not from the
// page itself. Every check that names a panel uses this, so the convention is
// defined HERE, once, and the report renders what this returns rather than
// restating it. If the numbering ever changes, it changes in one place.
//
// buildFaceIndex() turns the faces object into a flat, ordered list. The faces
// object is keyed by display label ("Flap (pasting/glue) [1.1]", "Face 2"),
// which is fine for lookup but awkward to render as a legend: the keys are not
// in grid order and only some of them carry the panel number. The index is
// sorted by row then column, so a reader can follow it against the artwork.
const PANEL_NOTATION = {
  format: "row.column",
  explanation:
    'Panel numbers are written as ROW.COLUMN. In "2.1" the 2 is the row and the 1 is the ' +
    "column within that row. Rows are counted from the top of the component downwards and " +
    "columns from its left edge rightwards, as the component is drawn on the page -- so 1.1 " +
    "is the top-left panel. A carton drawn as a flat dieline therefore reads like a grid, " +
    "and every face below is identified by its position in it.",
  examples: [
    { panel: "1.1", means: "row 1, column 1 -- the top-left panel" },
    {
      panel: "2.1",
      means: "row 2, column 1 -- the leftmost panel of the second row",
    },
    {
      panel: "2.3",
      means: "row 2, column 3 -- the third panel across in the second row",
    },
  ],
};

function buildFaceIndex(faces) {
  const list = Object.entries(faces || {}).map(([label, f]) => ({
    label,
    panel: f.panel || null,
    row: f.grid ? f.grid.row : null,
    col: f.grid ? f.grid.col : null,
    sop_face: f.sop_face || null,
    size_mm: f.size_mm || null,
    element_count: f.element_count == null ? null : f.element_count,
    verdict: f.verdict || null,
    identified_by: f.identified_by || null,
  }));
  list.sort(
    (a, b) =>
      a.row - b.row ||
      a.col - b.col ||
      String(a.panel || "").localeCompare(String(b.panel || "")),
  );
  const rows = list.map((x) => x.row).filter((v) => typeof v === "number");
  const cols = list.map((x) => x.col).filter((v) => typeof v === "number");
  return {
    notation: PANEL_NOTATION,
    grid_rows: rows.length ? Math.max(...rows) : null,
    grid_cols: cols.length ? Math.max(...cols) : null,
    panels: list,
  };
}

// Every measurement in this node is millimetres in PAGE space, and the report
// has to say so or the numbers cannot be read. PyMuPDF puts the origin at the
// page's TOP-LEFT corner with y increasing DOWNWARD, so "y = 136.24 mm" means
// 136.24 mm below the top edge -- on a 297 mm page that is 160.76 mm up from
// the bottom, which is the opposite of what a reader assuming "down from the
// bottom" would conclude.
const COORD_DATUM =
  "millimetres from the page's top-left corner \u2014 x rightward from the left " +
  "edge, y downward from the top edge (a larger y is FURTHER DOWN the page, " +
  "not up from the bottom)";

// ── Foil (SOP 2.5) ──────────────────────────────────────────────────────────
//
// The SOP names nine inclusions and four dimensional rules, and every one of
// the dimensional rules verified exactly against #####:
//
//   Printing Area   strip minus 5 mm each side      70 - 10 = 60 mm   declared 60
//   Repeat          2/3 of strip height             2/3 x 30 = 20 mm  declared 20
//   Stereo print    12 mm length                    box measures 12.00 mm
//   Space between two tracks  10 mm                 (two-track foils only)
//
// "Right Align" in the SOP's inclusion table means BLOCK PLACEMENT, not text
// justification. Two reasons: the SOP applies it to the Logo, which is an image
// with no text to justify; and no foil in the corpus is right-justified -- all
// six left-align those spans within 0.03 mm while their right edges differ by
// up to 10 mm. Confirmed by the user: the logo and address sit to the right of
// all other copy, with the stereo print further right still.
//
// The centring rules say "excluding stereo print space", and that qualifier
// decides the whole thing: measured against the full printing area the trade
// name reads ~6 mm off centre on every foil; measured against the printing area
// MINUS the stereo print box it reads 0.16 mm. Same class of error as centring
// a carton's trade name on the panel instead of the white portion.
const FOIL_TOL = {
  centre_mm: 0.5, // matches the header's own centring tolerance
  size_mm: 0.5, // drawing tolerance on a stated dimension
  stereo_mm: 0.5,
};

const FOIL_INCLUSIONS = [
  { key: "trade_name", sop: "Trade Name", align: "centre-excl-stereo" },
  { key: "route", sop: "Route of Administration", align: "centre-excl-stereo" },
  { key: "composition", sop: "Composition", align: "left" },
  { key: "storage", sop: "Storage", align: "left" },
  { key: "code", sop: "Code", align: "right-block" },
  {
    key: "registration",
    sop: "[[PLACEHOLDER: SOP wording]] Dominican Republic",
    align: "right-block",
  },
  { key: "logo", sop: "Logo", align: "right-block" },
  { key: "address", sop: "Address", align: "right-block" },
  {
    key: "stereo",
    sop: "Lot No. / Mfg. Date / Exp. Date",
    align: "stereo-box",
  },
];

const FOIL_MATCHERS = {
  route: /^\s*para\s+uso\b|v[ií]a\s+de\s+administraci/i,
  composition:
    /composici[oó]n|excipientes|cada\s+(tableta|c[aá]psula|vial|\d)/i,
  // SOP 3.1.1's own sentence is "Conservar en lugar seco a menos de 30°C" (no "un"); the
  // matcher required "un lugar" and missed it (AC0000 foil, execution #####), although 1-17
  // had already found and passed that very sentence. "un" is optional and the other usual
  // openings are accepted.
  storage: /almacenamiento|conserv(?:ar|e)\s+(?:en\s+(?:un\s+)?lugar|a\s+(?:una\s+)?temperatura|por\s+debajo)/i,
  code: /^\s*c[oó]digo\s*:/i,
  registration:
    /registro\s+sanitario|rep\.?\s*dom|guatemala|honduras|el\s+salvador|nicaragua|panama|costa\s+rica/i,
  address: /fabricado\s+en|ExamplePharma\s+pharmaceuticals|ExamplePharma\s+llp/i,
  stereo: /lote\s*no|fecha\s*fab|vence/i,
};

// SOP 2.5 says a foil is drawn in one or two tracks, and the corpus has both:
// ##### prints the whole block twice on one 155 x 60 sheet, the second at 180
// degrees, and #####'s ALST foil repeats it several times across a 195 x 150
// sheet. The DIMENSIONAL rules apply to the sheet -- ##### declares 155 mm and
// 145 = 155 - 10 holds -- but every CONTENT rule is per track.
//
// Measuring centring across the whole sheet put the trade name 44.74 mm off on
// ##### and 53.68 mm off on #####: half a sheet, which is the signature of
// measuring against the wrong thing rather than of a defect.
//
// Tracks are separated by rotation first, because a two-track foil inverts the
// second one, then by horizontal gap within a rotation, because ALST repeats at
// one rotation. The SOP's own "Space between two track = 10 mm" sets the gap.
const TRACK_GAP_MM = 8;

// Pure gap-based clustering, single axis only, no main/stray folding --
// grouped by rotation first, then by the gap along whichever axis that
// rotation repeats on (x for upright copy, y for copy turned on its side).
// Correct for splitTracks' own purpose (counting print LANES, each of which
// runs the strip's full length, so there is nothing to separate on the
// other axis); NOT safe on its own for separating several side-by-side
// repeats of the same rotation (see cluster2D below, used by
// checkFoilStereoPrintSequence for exactly that reason). splitTracks layers
// the main/stray fold on top of this for its own, different purpose
// (counting print LANES, not repeats within one lane).
function clusterByGap(elements) {
  const byRot = new Map();
  for (const t of elements) {
    const rot = (((t.rotation_deg || 0) % 360) + 360) % 360;
    if (!byRot.has(rot)) byRot.set(rot, []);
    byRot.get(rot).push(t);
  }
  const tracks = [];
  for (const [rot, group] of byRot) {
    // Cluster along the axis the tracks repeat on: x for upright copy, y for
    // copy turned on its side.
    const sideways = rot === 90 || rot === 270;
    const lo = (t) => (sideways ? t.bbox_mm[1] : t.bbox_mm[0]);
    const hi = (t) => (sideways ? t.bbox_mm[3] : t.bbox_mm[2]);
    const sorted = group.slice().sort((a, b) => lo(a) - lo(b));
    let cur = [sorted[0]],
      edge = hi(sorted[0]);
    for (const t of sorted.slice(1)) {
      if (lo(t) - edge > TRACK_GAP_MM) {
        tracks.push({ rot, els: cur });
        cur = [];
      }
      cur.push(t);
      edge = Math.max(edge, hi(t));
    }
    if (cur.length) tracks.push({ rot, els: cur });
  }
  return tracks;
}

// 2D connected-components clustering: two elements belong to the same
// instance only if they are close on BOTH the axis a design repeats on
// (what clusterByGap alone checks) AND the perpendicular axis (which
// column/row that repeat sits in). clusterByGap's single-axis check is
// right for splitTracks' own purpose (counting print LANES, which run the
// full length of the strip, so there is only ever one to find per
// rotation); it breaks down for a foil with several SIDE-BY-SIDE columns
// of the SAME rotation, each also repeating down its own length. Confirmed
// 2026-09-30 on a real execution (Albendazol #####): 3 columns x 2 rows of
// rot=270 stereo-print boxes (x~57, ~138, ~218mm) got merged column to
// column because they share a Y-band -- clusterByGap's own Y-only gap
// check has no way to see they are 80mm apart in X. Used only by
// checkFoilStereoPrintSequence; splitTracks keeps calling clusterByGap
// directly, unchanged, since a genuine two-track foil's own tracks DO
// legitimately need to be found by a single-axis check alone (they run the
// strip's full length, so there is nothing to check on the other axis).
function cluster2D(elements) {
  const byRot = new Map();
  for (const t of elements) {
    const rot = (((t.rotation_deg || 0) % 360) + 360) % 360;
    if (!byRot.has(rot)) byRot.set(rot, []);
    byRot.get(rot).push(t);
  }
  const gap = (loA, hiA, loB, hiB) =>
    Math.max(0, Math.max(loA, loB) - Math.min(hiA, hiB));
  const clusters = [];
  for (const [rot, group] of byRot) {
    const sideways = rot === 90 || rot === 270;
    const repLo = (t) => (sideways ? t.bbox_mm[1] : t.bbox_mm[0]);
    const repHi = (t) => (sideways ? t.bbox_mm[3] : t.bbox_mm[2]);
    const colLo = (t) => (sideways ? t.bbox_mm[0] : t.bbox_mm[1]);
    const colHi = (t) => (sideways ? t.bbox_mm[2] : t.bbox_mm[3]);
    const remaining = group.slice();
    while (remaining.length) {
      const cluster = [remaining.shift()];
      let grew = true;
      while (grew) {
        grew = false;
        for (let i = remaining.length - 1; i >= 0; i--) {
          const cand = remaining[i];
          const near = cluster.some(
            (m) =>
              gap(repLo(m), repHi(m), repLo(cand), repHi(cand)) <= TRACK_GAP_MM &&
              gap(colLo(m), colHi(m), colLo(cand), colHi(cand)) <= TRACK_GAP_MM,
          );
          if (near) {
            cluster.push(cand);
            remaining.splice(i, 1);
            grew = true;
          }
        }
      }
      clusters.push({ rot, els: cluster });
    }
  }
  return clusters.sort(
    (a, b) =>
      Math.min(...a.els.map((t) => t.bbox_mm[0])) -
      Math.min(...b.els.map((t) => t.bbox_mm[0])),
  );
}

function splitTracks(elements) {
  const tracks = clusterByGap(elements);
  // Rotated stereo-print copy forms its own cluster; fold it into the track it
  // physically sits in rather than reporting it as a track of its own.
  //
  // "Stray" was originally element-count only (<=3), which is what a small
  // stereo-print box usually is. Confirmed 2026-09-30 on a real execution
  // (Albendazol foil, execution #####) that this is not universal: this
  // foil's 5 real tracks (22 x 49 mm, upright/180 degrees) ALSO carry
  // batch-coding text printed SIDEWAYS along the strip's own edge, in bands
  // up to 163 mm long but only ~4 mm thick, with 4-6 elements each --
  // over the count-only threshold, so the old rule never folded them and
  // reported them as 4 extra "tracks" of their own (9 instead of 5), which
  // then fed the wrong region into the logo-box search below (see that
  // code's own comment). A thin band rotated away from the main tracks'
  // own shared orientation is the same signal a genuine stray always has,
  // regardless of how many characters happen to be printed on it -- so a
  // cluster is ALSO a stray if its rotation differs from the modal rotation
  // (weighted by element count, so a few small rotated clusters cannot
  // outvote the real tracks) AND it is thin in its own shorter dimension.
  // A real content track is never this thin in both directions, so this
  // cannot reclassify one.
  const rotOf = (t) =>
    (((t.els[0].rotation_deg || 0) % 360) + 360) % 360;
  const rotTally = new Map();
  for (const t of tracks)
    rotTally.set(rotOf(t), (rotTally.get(rotOf(t)) || 0) + t.els.length);
  let modalRot = null,
    modalWeight = -1;
  for (const [rot, weight] of rotTally.entries())
    if (weight > modalWeight) {
      modalRot = rot;
      modalWeight = weight;
    }
  const THIN_BAND_MM = 8;
  const isThinBand = (t) => {
    const w =
      Math.max(...t.els.map((e) => e.bbox_mm[2])) -
      Math.min(...t.els.map((e) => e.bbox_mm[0]));
    const h =
      Math.max(...t.els.map((e) => e.bbox_mm[3])) -
      Math.min(...t.els.map((e) => e.bbox_mm[1]));
    return Math.min(w, h) <= THIN_BAND_MM;
  };
  // FIX 2026-11-23 (AC #####): thin-band test is a knife edge (8.05 mm vs 8 mm). A cluster made only of
  // batch-coding text (Código / Lote No. / Fecha Fab. / Vence) is the stereo print, never a content track.
  const STEREO_TEXT_RE = /^\s*(c[oó]digo|lote\s*no|fecha\s*fab|vence)\b/i;
  const isStereoText = (t) => t.els.length > 0 && t.els.every((e) => STEREO_TEXT_RE.test(String(e.text || "")));
  const isStray = (t) =>
    t.els.length <= 3 || isStereoText(t) || (rotOf(t) !== modalRot && isThinBand(t));
  const main = tracks.filter((t) => !isStray(t));
  const strays = tracks.filter((t) => isStray(t));
  // A genuine small stereo-print label sits INSIDE or barely past its own
  // track's natural width, so folding it in has never meaningfully changed
  // that track's own x-range. Confirmed 2026-09-30 on the same real
  // execution the rotation-aware stray rule above was found on: this foil's
  // thin rotated band runs 163 mm long -- most of the whole strip, not one
  // repeat -- and folding it whole into its nearest track ballooned that
  // track's own tx0/tx1 far past its real 22 mm width, which then fed a
  // corrupted range into every per-track measurement that reads tx0/tx1
  // (the logo search box, the printing-area centring band). A fold that
  // would expand the host's own width by more than this is refused; the
  // stray is left as its own group instead (reported as an extra track --
  // visible and reviewable -- rather than silently distorting a real one).
  const FOLD_EXPAND_LIMIT_MM = 15;
  for (const s of strays) {
    const sx =
      s.els.reduce((n, t) => n + (t.bbox_mm[0] + t.bbox_mm[2]) / 2, 0) /
      s.els.length;
    const sy =
      s.els.reduce((n, t) => n + (t.bbox_mm[1] + t.bbox_mm[3]) / 2, 0) /
      s.els.length;
    const sx0 = Math.min(...s.els.map((t) => t.bbox_mm[0]));
    const sx1 = Math.max(...s.els.map((t) => t.bbox_mm[2]));
    const sy0 = Math.min(...s.els.map((t) => t.bbox_mm[1]));
    const sy1 = Math.max(...s.els.map((t) => t.bbox_mm[3]));
    let best = null;
    for (const m of main) {
      const x0 = Math.min(...m.els.map((t) => t.bbox_mm[0]));
      const x1 = Math.max(...m.els.map((t) => t.bbox_mm[2]));
      const y0 = Math.min(...m.els.map((t) => t.bbox_mm[1]));
      const y1 = Math.max(...m.els.map((t) => t.bbox_mm[3]));
      const dx = sx < x0 ? x0 - sx : sx > x1 ? sx - x1 : 0;
      const dy = sy < y0 ? y0 - sy : sy > y1 ? sy - y1 : 0;
      // Both axes' gap distance, summed, not X alone. A genuine two-track
      // mirrored foil has its two main clusters differ in X while both span
      // the stray's full Y range (dy ~ 0 for either candidate), so X alone
      // still decides there, unchanged from before. But a design that
      // REPEATS DOWN one track prints several main clusters that all share
      // nearly the same X range and differ only in Y -- X alone could not
      // tell those apart and always folded every repeat's stray into the
      // same (or an arbitrary) one. Confirmed 2026-09-26 on a real execution
      // (Indapamida #####, a 4-up foil): all 4 repeats' stereo-print boxes
      // folded into ONE repeat's main cluster, merging 4 separate instances'
      // batch-code text into a single false "instance".
      const d = dx + dy;
      if (!best || d < best.d) best = { m, d, x0, x1, y0, y1 };
    }
    const expandedW = best
      ? Math.max(best.x1, sx1) - Math.min(best.x0, sx0) - (best.x1 - best.x0)
      : 0;
    const expandedH = best
      ? Math.max(best.y1, sy1) - Math.min(best.y0, sy0) - (best.y1 - best.y0)
      : 0;
    if (best && Math.max(expandedW, expandedH) <= FOLD_EXPAND_LIMIT_MM)
      best.m.els.push(...s.els);
    else {
      // Kept separate rather than folded (see FOLD_EXPAND_LIMIT_MM above),
      // but this is still not a genuine second repeat -- just a rotated
      // band that did not fit inside any real track. Flagged so the caller
      // can report it without running a full repeat's worth of content
      // checks against it and failing all of them for content that was
      // never meant to be there.
      s.foreign = true;
      main.push(s);
    }
  }
  return (main.length ? main : tracks).sort(
    (a, b) =>
      Math.min(...a.els.map((t) => t.bbox_mm[0])) -
      Math.min(...b.els.map((t) => t.bbox_mm[0])),
  );
}

function auditFoil(artwork, header, componentType, webhook) {
  const comps = (artwork && artwork.components) || [];
  if (!comps.length) return null;

  const declared = (canonical) => {
    const p = (header && (header.pairs || [])).find(
      (x) => x.canonical === canonical,
    );
    const t = p && p.value ? String(p.value.text) : "";
    const m = t.match(/[\d.]+/);
    return { text: t.trim() || null, value: m ? Number(m[0]) : null };
  };
  const sizeW = declared("dimension");
  const repeat = declared("repeat");
  const zone = declared("printing_zone");

  // The printed track is the component carrying the copy; a second component
  // with cavities and no text is the blister tray, which SOP 2.5 does not
  // govern -- it is reported, not graded.
  const tracks = [],
    trays = [];
  for (const c of comps)
    for (const p of c.panels || [])
      ((p.text_span_count || 0) > 0 ? tracks : trays).push(p);
  if (!tracks.length) return null;

  const r = evidenceRecorder();
  const faces = {};

  // ── dimensional rules, checked against BOTH the header and the drawing ────
  const strip = tracks[0];
  const [sx0, sy0, sx1, sy1] = strip.bbox_mm;
  const stripW = sx1 - sx0,
    stripH = sy1 - sy0;

  r.check(
    "the strip width matches the header",
    {
      value: sizeW.value == null ? null : sizeW.value + " mm",
      ...SRC.webhook('header "Size (W)"'),
    },
    { value: MM(stripW) + " mm (as drawn)" },
    sizeW.value != null && Math.abs(stripW - sizeW.value) <= FOIL_TOL.size_mm,
  );

  const wantZone = stripW - 10;
  r.check(
    "the printing area is the strip less 5 mm on each side",
    {
      value: MM(wantZone) + " mm",
      ...SRC.sop("2.5", "remove 5 mm from both sides of the strip size"),
    },
    {
      value:
        zone.value == null
          ? "no Printing Zone in the header"
          : zone.value + " mm (declared)",
      strip_width_mm: MM(stripW),
    },
    zone.value != null && Math.abs(zone.value - wantZone) <= FOIL_TOL.size_mm,
  );

  const wantRepeat = (stripH * 2) / 3;
  r.check(
    "the repeat is two thirds of the strip height",
    { value: MM(wantRepeat) + " mm", ...SRC.sop("2.5", "2/3 of strip height") },
    {
      value:
        repeat.value == null
          ? "no Repeat in the header"
          : repeat.value + " mm (declared)",
      strip_height_mm: MM(stripH),
    },
    repeat.value != null &&
      Math.abs(repeat.value - wantRepeat) <= FOIL_TOL.size_mm,
  );

  // ── the stereo print box ─────────────────────────────────────────────────
  const boxes = (strip.inner_boxes_mm || []).map((b) => ({
    b,
    w: b[2] - b[0],
    h: b[3] - b[1],
  }));
  const stereoBox = boxes
    .filter((x) => Math.abs(x.w - 12) <= 2)
    .sort((a, b) => Math.abs(a.w - 12) - Math.abs(b.w - 12))[0];
  r.check(
    "the stereo print box is 12 mm long",
    { value: "12 mm", ...SRC.sop("2.5") },
    {
      value: stereoBox
        ? MM(stereoBox.w) + " x " + MM(stereoBox.h) + " mm"
        : "no dotted stereo print box found on the strip",
    },
    !!stereoBox && Math.abs(stereoBox.w - 12) <= FOIL_TOL.stereo_mm,
  );

  // ── content rules, PER TRACK ─────────────────────────────────────────────
  const printL = sx0 + 5,
    printR = sx1 - 5;
  const allEls = (strip.text_elements || []).filter((t) => t.bbox_mm);
  const trackGroups = splitTracks(allEls);
  // Whole strip, not just this track's own els -- a real track's
  // found.stereo can be empty not because the artwork is missing the
  // stereo print block, but because THIS foil prints it as a physically
  // separate rotated band, decoupled from the main content tracks
  // (splitTracks correctly keeps it separate as a foreign group -- see
  // that function's own comment -- but a real track never sees it in its
  // own els either way). Confirmed 2026-10-01 on a real execution
  // (Albendazol #####, the 9-track foil): used below to tell a genuine
  // missing stereo block apart from one this function simply cannot see
  // from inside a single track's own content, which 1-54
  // (checkFoilStereoPrintSequence) already validates independently of
  // track grouping.
  const stripHasStereo = allEls.some((e) =>
    FOIL_MATCHERS.stereo.test(String(e.text || "")),
  );
  // The baseline for every positional rule below (which side composition
  // sits on, which rotation the stereo box is printed at) is THIS
  // INSTANCE'S OWN trade name -- per the team: read it upright and
  // composition sits bottom-left of it, code/registration/address and the
  // logo sit bottom-right, the stereo print box sits further right, rotated
  // off that same orientation. Not "whichever body text happens to sit
  // nearest" (what this used before) -- the trade name is already reliably
  // found by tradeNameParts (the same detector 1-5/1-15/1-6/1-7 already
  // rely on), so it is reused here rather than a second, weaker detector.
  const tnGroups = tradeNameParts(allEls, modalSize(allEls)).saltHolderGroups.map(
    (g) => ({
      els: g,
      rot: (((g[0].rotation_deg || 0) % 360) + 360) % 360,
      cx: g.reduce((n, e) => n + (e.bbox_mm[0] + e.bbox_mm[2]) / 2, 0) / g.length,
      cy: g.reduce((n, e) => n + (e.bbox_mm[1] + e.bbox_mm[3]) / 2, 0) / g.length,
    }),
  );
  // Nearest WITHIN a given pool of candidates, not always the whole strip --
  // confirmed 2026-09-30 on a real execution (Albendazol #####, a clean
  // 2-track foil with no bundled repeats): searching the whole strip picked
  // the OTHER track's own trade name because it happened to sit closer in
  // raw distance, which is exactly backwards for a track that already has
  // its own trade name right there. The caller passes this track's own
  // trade name(s) first when it has any, and only falls back to the whole
  // strip for the rarer case (a track that bundles more than one physical
  // repeat, where a stereo occurrence's true trade name can sit in what
  // splitTracks put in a DIFFERENT track's own els -- see checkFoilStereoPrintSequence's own header comment on that fold).
  const nearestTradeName = (cx, cy, pool) => {
    const list = pool && pool.length ? pool : tnGroups;
    if (!list.length) return null;
    let best = null,
      bestD = Infinity;
    for (const g of list) {
      const d = Math.abs(g.cx - cx) + Math.abs(g.cy - cy);
      if (d < bestD) {
        bestD = d;
        best = g;
      }
    }
    return best;
  };
  // A stereo print box is 12 mm across AND runs most of the strip's height --
  // the artwork draws it 12 x 30 mm on a 31.55 mm strip. Testing the width on
  // its own admitted a 10.24 x 2.39 mm sliver as a stereo box (execution
  // #####). The height floor is taken from the strip rather than fixed, so it
  // holds for any strip size.
  const STEREO_MIN_HEIGHT_FRACTION = 0.5;
  // Some foils draw the stereo/batch-coding box as ONE tall rectangle;
  // others split it into two vertically-stacked halves with a small gap
  // between them -- confirmed 2026-09-30 on a real execution (Albendazol
  // foil, execution #####): two 10 x 21.5 mm boxes per track, each
  // individually well under half the strip height on its own, but together
  // spanning almost all of it. Neither half alone passed the height floor,
  // so `sb` was never found for any track on this foil and every trade-name
  // centring check silently fell back to the FULL track width instead of
  // trimming at the stereo print box's own edge -- per the team, centring
  // must start from where the stereo print box begins. Grouping candidate
  // boxes that share an x-position and using the group's own union bbox
  // lets either shape satisfy the same height floor, with one consistent
  // box either way for every downstream use of a stereo box's edges.
  const STEREO_X_GROUP_TOL_MM = 1;
  const stereoWidthMatch = boxes.filter((x) => Math.abs(x.w - 12) <= 2);
  const stereoGroups = [];
  for (const b of stereoWidthMatch) {
    const g = stereoGroups.find(
      (g) => Math.abs(g[0].b[0] - b.b[0]) <= STEREO_X_GROUP_TOL_MM,
    );
    if (g) g.push(b);
    else stereoGroups.push([b]);
  }
  const stereoBoxes = stereoGroups
    .map((g) => {
      const bb = [
        Math.min(...g.map((x) => x.b[0])),
        Math.min(...g.map((x) => x.b[1])),
        Math.max(...g.map((x) => x.b[2])),
        Math.max(...g.map((x) => x.b[3])),
      ];
      return { b: bb, w: bb[2] - bb[0], h: bb[3] - bb[1] };
    })
    .filter((x) => x.h >= stripH * STEREO_MIN_HEIGHT_FRACTION)
    .sort((a, b) => a.b[0] - b.b[0]);

  // A foreign group (see splitTracks's own FOLD_EXPAND_LIMIT_MM comment) is
  // real geometry that genuinely could not be folded into any track without
  // distorting it -- but it is not a second repeat either, so it is listed
  // for visibility without counting against the "how many repeats" verdict,
  // the same distinction the per-track loop below makes for content checks.
  const realTrackCount = trackGroups.filter((t) => !t.foreign).length;
  // FIX 2026-11-25 (AC0000, Etoricoxib foil): tracks were numbered by position in
  // trackGroups, which also holds the rotated "foreign" bands (the stereo-box
  // legends). On a 4-track foil those bands took numbers 2 and 3, so the real
  // tracks read 1, 4, 5, 6 and a non-existent "track 5" appeared. Real tracks are
  // now numbered 1..n among themselves; foreign bands are labelled separately.
  const trackNoOf = new Map();
  const bandNoOf = new Map();
  {
    let rn = 0,
      bn = 0;
    trackGroups.forEach((t, i) => {
      if (t.foreign) bandNoOf.set(i, ++bn);
      else trackNoOf.set(i, ++rn);
    });
  }
  const trackNameOf = (i) =>
    trackGroups[i] && trackGroups[i].foreign
      ? "rotated band " + bandNoOf.get(i)
      : "track " + trackNoOf.get(i);
  r.add(
    "the foil is drawn in " +
      realTrackCount +
      " track" +
      (realTrackCount === 1 ? "" : "s"),
    {
      value: "one or two tracks",
      ...SRC.sop("2.5", "artwork of foil can be created in two types"),
    },
    {
      value: trackGroups
        .map(
          (t, i) =>
            trackNameOf(i) +
            " at " +
            t.rot +
            "\u00b0, " +
            t.els.length +
            " elements, x " +
            MM(Math.min(...t.els.map((e) => e.bbox_mm[0]))) +
            ".." +
            MM(Math.max(...t.els.map((e) => e.bbox_mm[2]))) +
            (t.foreign
              ? " (not a repeat -- a rotated band kept separate, see note)"
              : ""),
        )
        .join("; "),
    },
    realTrackCount <= 2 ? "pass" : "needs_review",
  );

  const trackReports = [];
  // The first real track's own centring band, so identical repeats can reuse it (see below).
  let firstTrackBand = null;
  trackGroups.forEach((tk, ti) => {
    if (tk.foreign) {
      const fx0 = Math.min(...tk.els.map((t) => t.bbox_mm[0]));
      const fx1 = Math.max(...tk.els.map((t) => t.bbox_mm[2]));
      const fy0 = Math.min(...tk.els.map((t) => t.bbox_mm[1]));
      const fy1 = Math.max(...tk.els.map((t) => t.bbox_mm[3]));
      trackReports.push({
        track: "band " + bandNoOf.get(ti),
        rotation_deg: tk.rot,
        span_mm: { x0: MM(fx0), x1: MM(fx1) },
        size_mm: { width: MM(fx1 - fx0), height: MM(fy1 - fy0) },
        bbox_mm: [fx0, fy0, fx1, fy1].map(MM),
        element_count: tk.els.length,
        note:
          "Not treated as a repeat -- a thin rotated band (" +
          tk.els.length +
          " element" + (tk.els.length === 1 ? "" : "s") +
          ") that did not fit inside any real track without distorting it. " +
          "Listed for visibility only; none of the per-track content checks " +
          "(Trade Name, Route, Composition, Storage, Code, Registration, " +
          "Address, logo) were run against it.",
      });
      return;
    }
    const label =
      "track " +
      trackNoOf.get(ti) +
      (trackGroups.length > 1 ? " (" + tk.rot + "\u00b0)" : "");
    const tx0 = Math.min(...tk.els.map((t) => t.bbox_mm[0]));
    const tx1 = Math.max(...tk.els.map((t) => t.bbox_mm[2]));
    // "excluding stereo print space": for an inverted track the stereo box sits
    // at the other end, so the usable side depends on the rotation.
    const inverted = tk.rot === 180;
    // The stereo box belonging to THIS track is the one at the end the track
    // reads towards -- the right end for upright copy, the left end for an
    // inverted track. That is the same fact used just below to decide which
    // side of the band to trim, so the two can never disagree.
    //
    // OVERLAP decides candidacy, not containment: the box extends past the
    // rotated copy inside it (#####'s box runs to 126.52 while its last element
    // ends at 122.24), so a containment test finds no box, the centring falls
    // back to the whole printing area, and every foil reads ~5.8 mm off centre.
    //
    // But overlap alone does not decide WHICH: taking the first overlapping box
    // from a left-to-right list handed track 1 a box belonging to neither track
    // (execution #####), failing its containment check by ~27 mm and shifting
    // its centre reference by 16 mm.
    const overlapping = stereoBoxes.filter(
      (x) => x.b[2] >= tx0 - 2 && x.b[0] <= tx1 + 2,
    );
    let sb = overlapping.reduce(
      (best, x) =>
        !best ? x : (inverted ? x.b[0] < best.b[0] : x.b[2] > best.b[2]) ? x : best,
      null,
    );
    let lo = ti === 0 ? printL : tx0;
    let hi = ti === trackGroups.length - 1 ? printR : tx1;
    if (NONINSERT_QA_SCOPE && (tk.rot === 0 || tk.rot === 180)) {
      const ty0 = Math.min(...tk.els.map(t => t.bbox_mm[1]));
      const ty1 = Math.max(...tk.els.map(t => t.bbox_mm[3]));
      const otherRanges = trackGroups.filter(t => t !== tk && !t.foreign).map(t => ({
        x0: Math.min(...t.els.map(e => e.bbox_mm[0])),
        x1: Math.max(...t.els.map(e => e.bbox_mm[2])),
        y0: Math.min(...t.els.map(e => e.bbox_mm[1])),
        y1: Math.max(...t.els.map(e => e.bbox_mm[3]))
      })).filter(t => t.y1 >= ty0 && t.y0 <= ty1);
      const mid = (tx0 + tx1) / 2;
      const boxesOnRow = stereoBoxes.filter(b => b.b[3] >= ty0 && b.b[1] <= ty1
        && b.b[0] >= printL && b.b[2] <= printR);
      const candidates = boxesOnRow.filter(b => {
        if (inverted ? b.b[2] > mid : b.b[0] < mid) return false;
        const gapL = Math.min(inverted ? b.b[2] : tx1, inverted ? tx0 : b.b[0]);
        const gapR = Math.max(inverted ? b.b[2] : tx1, inverted ? tx0 : b.b[0]);
        return !otherRanges.some(t => t.x1 > gapL && t.x0 < gapR);
      }).sort((a,b) => inverted ? b.b[2] - a.b[2] : a.b[0] - b.b[0]);
      sb = candidates[0] || null;
      // The opposite edge comes from a physical stereo box or the printing-area edge.
      // Text extents never define the design area for centring.
      const opposite = boxesOnRow.filter(b => inverted ? b.b[0] >= tx1 : b.b[2] <= tx0)
        .filter(b => !otherRanges.some(t => inverted
          ? t.x0 >= tx1 && t.x1 <= b.b[0]
          : t.x0 >= b.b[2] && t.x1 <= tx0))
        .sort((a,b) => inverted ? a.b[0] - b.b[0] : b.b[2] - a.b[2])[0];
      // FIX 2026-11-23 (owner): the trade name is centred on the whole repeat INCLUDING its stereo print box,
      // so the band runs to the FAR edge of this copy's stereo box (previously it stopped at the box's near edge).
      lo = inverted ? (sb ? sb.b[0] : printL) : (opposite ? opposite.b[2] : printL);
      hi = inverted ? (opposite ? opposite.b[0] : printR) : (sb ? sb.b[2] : printR);
      if (otherRanges.some(t => t.x0 < tx0 && t.x1 > lo) && !inverted && !opposite) sb = null;
      if (otherRanges.some(t => t.x1 > tx1 && t.x0 < hi) && inverted && !opposite) sb = null;
    }
    let uL = lo,
      uR = hi;
    // (2026-11-23, owner) the stereo print box is INCLUDED in the centring band, so the band is no longer trimmed at it.
    // A repeated track is the SAME design printed again, so its centring band sits at the same
    // place relative to the track as the first track's does. Track 1 is bounded by the printing
    // area on its left (57 mm of content minus the stereo-print space = 47 mm), but a repeat's
    // left bound was the previous track's stereo box, so the repeat's band stayed 57 mm wide and
    // its centre sat ~5 mm too far left: AC0000's three identical trade names (centres 50.63,
    // 119.64, 188.63 at a 69 mm pitch) read +0.63 / +5.64 / +5.63 mm. Shift track 1's band by the
    // repeat's own offset instead, when the repeat is the same rotation and the same width.
    if (NONINSERT_QA_SCOPE && !inverted && (tk.rot === 0 || tk.rot === 180)) {
      if (!firstTrackBand) {
        firstTrackBand = { uL, uR, tx0, tx1, rot: tk.rot, sbR: sb ? sb.b[2] : null };
      } else if (sb && firstTrackBand.sbR != null && firstTrackBand.rot === tk.rot) {
        // FIX 2026-11-23 (AC #####, +5.5 mm on tracks 3 and 4): a repeat is the same design printed again, so its band is
        // track 1's band moved by the distance between the two stereo boxes' far edges -- independent of how wide the
        // text on each track happens to be (the width test below failed and the band fell back to the whole gap).
        const shift = sb.b[2] - firstTrackBand.sbR;
        const sL = firstTrackBand.uL + shift, sR = firstTrackBand.uR + shift;
        if (sR - sL > 0 && sL >= lo - 0.01 && sR <= hi + 0.01) { uL = sL; uR = sR; }
      } else if (firstTrackBand.rot === tk.rot && Math.abs((tx1 - tx0) - (firstTrackBand.tx1 - firstTrackBand.tx0)) <= 0.5) {
        const shift = tx0 - firstTrackBand.tx0;
        const sL = firstTrackBand.uL + shift, sR = firstTrackBand.uR + shift;
        if (sR - sL > 0 && sL >= lo - 0.01 && sR <= hi + 0.01) { uL = sL; uR = sR; }
      }
    }
    // FIX 2026-11-25 (AC0000 foil, track 4 (180deg), Trade Name read -22.08 mm): for an inverted track the band's far edge
    // came from the next repeat's stereo box, and that box was accepted because track 5's text overlaps it by 0.6 mm
    // (x1 164.37 vs box 163.78), which defeats the "no other track in between" test. The band then ran 74.48-163.78 mm
    // (89.3 mm = two repeats). A repeat is the same design printed again, so when an inverted track's band is clearly
    // wider than track 1's band, cut it to track 1's width, measured from the far edge of this copy's stereo box.
    if (NONINSERT_QA_SCOPE && inverted && sb && firstTrackBand && firstTrackBand.rot === 0) {
      const refW = firstTrackBand.uR - firstTrackBand.uL;
      if (uR - uL > refW + 5) {
        const sL = sb.b[0], sR = sb.b[0] + refW;
        if (sR > sL && sL >= lo - 0.01 && sR <= hi + 0.01) { uL = sL; uR = sR; }
      }
    }
    const centreRef = (uL + uR) / 2;

    const sizes = tk.els.map((t) => t.font_size_pt || 0).filter((n) => n > 0);
    const maxSize = Math.max(0, ...sizes);
    const found = {};
    const keyOf = new Map();
    for (const t of tk.els) {
      const txt = String(t.text || "");
      let key = null;
      for (const [k, re] of Object.entries(FOIL_MATCHERS))
        if (re.test(txt)) {
          key = k;
          break;
        }
      if (!key && Math.abs((t.font_size_pt || 0) - maxSize) < 0.2)
        key = "trade_name";
      if (!key) continue;
      keyOf.set(t, key);
      (found[key] = found[key] || []).push(t);
    }
    // A block's continuation lines carry no marker of their own -- "Loratadina"
    // sits inside the Composition block and matches nothing. A line that shares
    // a labelled block's left edge and falls inside its vertical run belongs to
    // that block, the same rule that labels a carton cell's inner lines.
    const edge = (t) => (inverted ? t.bbox_mm[2] : t.bbox_mm[0]);
    for (const t of tk.els) {
      if (keyOf.has(t)) continue;
      let best = null;
      for (const [k, list] of Object.entries(found)) {
        if (k === "trade_name" || k === "stereo") continue;
        const y0 = Math.min(...list.map((x) => x.bbox_mm[1]));
        const y1 = Math.max(...list.map((x) => x.bbox_mm[3]));
        const near = list.some((x) => Math.abs(edge(x) - edge(t)) <= 0.4);
        if (!near) continue;
        const cy = (t.bbox_mm[1] + t.bbox_mm[3]) / 2;
        // Within the block's run, or within one line of it.
        const lh = t.bbox_mm[3] - t.bbox_mm[1];
        if (cy < y0 - lh * 1.5 || cy > y1 + lh * 1.5) continue;
        const d = Math.min(Math.abs(cy - y0), Math.abs(cy - y1));
        if (!best || d < best.d) best = { k, d };
      }
      if (best) {
        keyOf.set(t, best.k);
        found[best.k].push(t);
      }
    }
    const spanOf = (list) =>
      list && list.length
        ? {
            x0: Math.min(...list.map((t) => t.bbox_mm[0])),
            x1: Math.max(...list.map((t) => t.bbox_mm[2])),
            y0: Math.min(...list.map((t) => t.bbox_mm[1])),
            y1: Math.max(...list.map((t) => t.bbox_mm[3])),
            texts: list.map((t) => String(t.text || "").trim()),
          }
        : null;

    // The axis a "centre" is measured along follows the track's own rotation,
    // the same rule alignment uses everywhere else in this file: upright copy
    // (0/180) centres across the strip WIDTH, so the offset is on x; copy turned
    // on its side (90/270) would centre along the strip, so it would be on y.
    //
    // Only the x case has a band the SOP actually states. "Printing Area =
    // strip minus 5 mm each side" is a rule about the WIDTH -- nothing states a
    // band along the strip. A sideways track is therefore reported as not
    // checked, with the reason, rather than measured against the wrong axis and
    // reported as a defect.
    const sideways = tk.rot === 90 || tk.rot === 270;
    // This track's own trade name occurrence(s) -- hoisted here (used below
    // by the composition/code block-position check and further down by the
    // stereo-rotation baseline check) since a merged track can legitimately
    // bundle more than one physical repeat's worth of trade name.
    const ownTn = tnGroups.filter((g) =>
      g.els.some((e) => tk.els.includes(e)),
    );
    const axisNote =
      "track rotation " +
      tk.rot +
      "\u00b0, so the centring axis is " +
      (sideways ? "y, along the strip" : "x, across the strip width");

    // Route of Administration centres on the TRADE NAME's own measured centre
    // on this track, not on the abstract printing-area midpoint trade_name
    // itself is graded against. Per the team (2026-09-16, Priyanshu): "route of
    // admin wala trade name ke center align hoga" -- the two share a centre
    // line, whatever that line actually is on this artwork, rather than both
    // being independently checked against a computed target. Confirmed against
    // a real execution where the area's own midpoint (32.75 mm) and the trade
    // name's actual centre disagreed by under a millimetre, and grading route
    // against the area anyway is what failed it.
    const tnSpanForRef = spanOf(found.trade_name);
    const tnCentre = tnSpanForRef ? (tnSpanForRef.x0 + tnSpanForRef.x1) / 2 : null;

    for (const key of ["trade_name", "route"]) {
      const sp = spanOf(found[key]);
      const inc = FOIL_INCLUSIONS.find((i) => i.key === key);
      const usingTradeNameRef = key === "route" && tnCentre != null;
      const ref = usingTradeNameRef ? tnCentre : centreRef;
      const cname =
        inc.sop +
        " is centre-aligned " +
        (usingTradeNameRef ? "on the Trade Name" : "including the stereo print space") +
        " on " +
        label;
      if (!sp) {
        r.add(
          inc.sop + " must appear on " + label,
          { value: "present and centre-aligned", ...SRC.sop("2.5") },
          { value: "not found on " + label, track: label },
          "fail",
        );
        continue;
      }
      if (sideways) {
        r.add(
          cname,
          { value: "centred, \u00b1" + FOIL_TOL.centre_mm + " mm", ...SRC.sop("2.5") },
          {
            value: "not measured",
            track: label,
            axis: axisNote,
            why:
              "SOP 2.5 states the Printing Area only across the strip WIDTH " +
              "(strip minus 5 mm each side). It gives no band along the strip, " +
              "so there is nothing to centre this track against without " +
              "inventing one.",
          },
          "not_checked",
        );
        continue;
      }
      if (NONINSERT_QA_SCOPE && !usingTradeNameRef && (uR <= uL)) {
        r.add(cname, { value: "verified printing-area boundaries excluding this copy's stereo box", ...SRC.sop("2.5") },
          { value: "reference area unresolved", track: label,
            measured_against: "physical printing-area and stereo-box edges; text extents are not design boundaries" },
          "needs_review");
        continue;
      }
      const spCentre = (sp.x0 + sp.x1) / 2;
      const off = spCentre - ref;
      // Two foil designs exist (owner 2026-11-27: the 2026-11-23 "include the stereo box" ruling was for the repeated-track foils of the
      // AC0000 type; the SOP 2.5 text says "excluding stereo print space" and the other foils, AC0000 / AC0000 / AC0000 / AC0000, are
      // centred that way). The two centres are one stereo-box width apart, so a name that is centred (+-0.5 mm) on EITHER passes; the
      // evidence names which one matched. altRef = the same band without this copy's stereo box.
      let altRef = null;
      if (!usingTradeNameRef && sb) {
        const bw = sb.b[2] - sb.b[0];
        if (!inverted && Math.abs(sb.b[2] - uR) < 1) altRef = (uL + (uR - bw)) / 2;
        else if (inverted && Math.abs(sb.b[0] - uL) < 1) altRef = (uL + bw + uR) / 2;
      }
      const offAlt = altRef != null ? spCentre - altRef : null;
      r.check(
        cname,
        {
          value: usingTradeNameRef
            ? "centred on the Trade Name, \u00b1" + FOIL_TOL.centre_mm + " mm"
            : "centred, \u00b1" + FOIL_TOL.centre_mm + " mm",
          ...SRC.sop("2.5"),
        },
        {
          value: (off >= 0 ? "+" : "") + MM(off) + " mm from centre",
          text: sp.texts.join(" | ").slice(0, 60),
          track: label,
          axis: axisNote,
          // From where to where -- the band, its midpoint, and the span measured.
          band_mm: { from: MM(uL), to: MM(uR), width: MM(uR - uL) },
          centre_reference_mm: MM(ref),
          centre_reference_kind: usingTradeNameRef
            ? "the Trade Name's own measured centre on this track"
            : "the printing area of this repeat, including the stereo print space",
          element_span_mm: { from: MM(sp.x0), to: MM(sp.x1), centre: MM(spCentre) },
          offset_mm: MM(off),
          ...(altRef != null
            ? {
                alternate_reference_mm: MM(altRef),
                alternate_offset_mm: MM(offAlt),
                alternate_kind: "the same band WITHOUT this copy's stereo print box (SOP 2.5 wording: excluding stereo print space); the name passes when it is centred on either reference",
              }
            : {}),
          direction:
            Math.abs(off) < 0.005
              ? "on centre"
              : off > 0
                ? "right of centre"
                : "left of centre",
          stereo_print_included: sb
            ? {
                trimmed_side: inverted ? "left" : "right",
                box_mm: { from: MM(sb.b[0]), to: MM(sb.b[2]) },
                why:
                  "this track reads " +
                  (inverted
                    ? "right to left (180\u00b0), so its stereo print box is at the LEFT end"
                    : "left to right (0\u00b0), so its stereo print box is at the RIGHT end") +
                  ", and the band INCLUDES that box (owner ruling 2026-11-23): it runs to the box's far edge",
              }
            : "no stereo print box overlaps this track, so the band is the full printing area",
          explanation: usingTradeNameRef
            ? "The Trade Name is centred at " + MM(tnCentre - sx0) + " mm on this track. The " +
              inc.sop + " is centred at " + MM(spCentre - sx0) + " mm, which is " +
              (Math.abs(off) < 0.005
                ? "exactly on the Trade Name's centre."
                : MM(Math.abs(off)) + " mm to the " +
                  (off > 0 ? "right" : "left") +
                  " of it" +
                  (inverted ? " (this track prints upside down)" : "") +
                  ". Anything over " + FOIL_TOL.centre_mm + " mm counts as off centre.")
            : "Measuring across the foil strip from its left edge: the area this " +
              "copy has to be centred in runs from " + MM(uL - sx0) + " mm to " +
              MM(uR - sx0) + " mm" +
              (sb
                ? " (it stops at the stereo print box rather than at the end of the strip)"
                : "") +
              ", so its centre is " + MM((uL + uR) / 2 - sx0) + " mm. The " +
              inc.sop + " is centred at " + MM(spCentre - sx0) + " mm, which is " +
              (Math.abs(off) < 0.005
                ? "exactly on centre."
                : MM(Math.abs(off)) + " mm to the " +
                  (off > 0 ? "right" : "left") +
                  (inverted ? " of the page (this track prints upside down)" : "") +
                  ". Anything over " + FOIL_TOL.centre_mm + " mm counts as off centre."),
          measured_in: COORD_DATUM,
          band_inset_from_strip_mm: { left: MM(uL - sx0), right: MM(sx1 - uR) },
          measured_against: usingTradeNameRef
            ? "the Trade Name's own measured centre on this track"
            : "the centre of that area",
        },
        Math.abs(off) <= FOIL_TOL.centre_mm + 0.05 || (offAlt != null && Math.abs(offAlt) <= FOIL_TOL.centre_mm + 0.05), // 0.05 mm measurement slack (owner 2026-11-23)
      );
    }

    const comp = spanOf(found.composition),
      stor = spanOf(found.storage);
    if (comp && stor) {
      // "Left edge" is a page-space concept that only means X for an upright
      // track. A sideways track's own reading direction runs along X (the
      // same fact the centring band above uses to put ITS axis on y), so the
      // edge two blocks share sits on y instead -- confirmed 2026-09-30 on a
      // real execution (CLOPIDOGREL foil, execution #####): Composition and
      // Storage shared y1 (both ~130.52 mm) on a 270 degree track and y0
      // (both ~89.65 mm) on a 90 degree track, while their x-ranges barely
      // related to each other at all. On an inverted (180 degree) upright
      // track the reading-order left edge is the larger x, unchanged from
      // before; the sideways equivalent flips the same way between 90 and
      // 270.
      const cEdge = sideways
        ? tk.rot === 270
          ? comp.y1
          : comp.y0
        : inverted
          ? comp.x1
          : comp.x0;
      const sEdge = sideways
        ? tk.rot === 270
          ? stor.y1
          : stor.y0
        : inverted
          ? stor.x1
          : stor.x0;
      // The yardstick is the Composition block's own left edge on this track --
      // the SOP asks the two to share one, and does not say where it should be.
      r.check(
        "Composition and Storage share one left edge on " + label,
        {
          value: "the same left edge, ±0.3 mm",
          ...SRC.sop(
            "2.5",
            'both are "Sync with carton (Left align)"; the SOP asks them to ' +
              "share an edge but does not say at what position",
          ),
        },
        {
          value:
            "Composition " +
            MM(cEdge) +
            " mm, Storage " +
            MM(sEdge) +
            " mm" +
            (sideways
              ? " (measured along y, this track reads sideways)"
              : inverted
                ? " (measured from the right, this track is inverted)"
                : "") +
            "  (" +
            MM(Math.abs(cEdge - sEdge)) +
            " mm apart)",
          track: label,
          measured_against:
            "the Composition block's own left edge on this track, at " +
            MM(cEdge) +
            " mm",
        },
        Math.abs(cEdge - sEdge) <= 0.3,
      );
    }

    // "Sits to the right" is a page-space concept that only means X for an
    // upright layout with exactly ONE occurrence's worth of each block in
    // scope -- and a merged track can bundle several physical repeats
    // (splitTracks does not separate them), mixing multiple repeats' own
    // composition and code/registration/address text into one span each
    // until their ranges stop meaning anything. Confirmed 2026-10-01 on a
    // real execution (CLOPIDOGREL foil #####) by rendering the actual
    // artwork: both blocks' raw ranges overlapped almost completely once
    // more than one repeat's text was lumped together.
    //
    // The real relationship is rotation-independent: relative to THIS
    // OCCURRENCE's own trade name, projected into its own reading frame
    // (along = the trade name's reading direction, down = the next-line
    // direction), code/registration/address sits further ALONG than
    // composition/storage -- confirmed by projecting every real occurrence
    // on this execution into that frame: composition consistently landed at
    // the same relative position (along ≈ -8.9 mm) and code/registration/
    // address at another (along ≈ +4.9 mm), regardless of the track's
    // absolute rotation or which physical repeat it was.
    const alongDownVec = (rot) =>
      rot === 90
        ? { a: [0, 1], d: [1, 0] }
        : rot === 180
          ? { a: [-1, 0], d: [0, -1] }
          : rot === 270
            ? { a: [0, -1], d: [-1, 0] }
            : { a: [1, 0], d: [0, 1] };
    const projectOnto = (cx, cy, origin) => {
      const { a, d } = alongDownVec(origin.rot);
      const dx = cx - origin.cx,
        dy = cy - origin.cy;
      return { along: dx * a[0] + dy * a[1], down: dx * d[0] + dy * d[1] };
    };
    const byOccurrence = (list) => {
      const m = new Map();
      for (const e of list) {
        if (!e.bbox_mm) continue;
        const cx = (e.bbox_mm[0] + e.bbox_mm[2]) / 2,
          cy = (e.bbox_mm[1] + e.bbox_mm[3]) / 2;
        const near = nearestTradeName(cx, cy, ownTn);
        if (!near) continue;
        if (!m.has(near)) m.set(near, []);
        m.get(near).push({ cx, cy });
      }
      return m;
    };
    const leftByOcc = byOccurrence([
      ...(found.composition || []),
      ...(found.storage || []),
    ]);
    const rightByOcc = byOccurrence(
      ["code", "registration", "address"].flatMap((k) => found[k] || []),
    );
    const occurrences = ownTn.length ? ownTn : [{ rot: tk.rot, cx: null, cy: null }];
    occurrences.forEach((occ, oi) => {
      const leftG = leftByOcc.get(occ);
      const rightG = rightByOcc.get(occ);
      if (!leftG || !rightG) return;
      const avgAlong = (list) =>
        list.reduce((n, p) => n + projectOnto(p.cx, p.cy, occ).along, 0) /
        list.length;
      const leftAlong = avgAlong(leftG);
      const rightAlong = avgAlong(rightG);
      const occTag =
        occurrences.length > 1 ? label + " -- occurrence " + (oi + 1) + " of " + occurrences.length : label;
      r.check(
        "the Code / Registration / Address block sits further along the trade name's reading direction than the composition and storage block on " +
          occTag,
        {
          value:
            "further along than composition/storage, relative to this occurrence's own trade name",
          ...SRC.sop(
            "2.5",
            '"Right Align" is block placement, not text justification',
          ),
        },
        {
          value:
            "composition/storage " +
            MM(leftAlong) +
            " mm, code/registration/address " +
            MM(rightAlong) +
            " mm along the trade name's own reading direction",
          track: label,
          measured_against:
            "this occurrence's own trade name, projected into its own reading direction",
        },
        rightAlong > leftAlong,
      );
    });

    const st = found.stereo || [];
    if (st.length) {
      // Per the team (2026-09-26, the same clarification
      // checkFoilStereoPrintSequence already applies): "each stereo print is
      // 270 degrees of the baseline of that particular instance of foil,
      // whatever degree the instance itself is at" -- not a fixed absolute
      // 90/270. This check used the absolute version, confirmed wrong
      // 2026-09-30 on a real execution (CLOPIDOGREL foil #####): a track
      // rotated 270 degrees legitimately carries stereo text at 180 degrees
      // (270 + 270 = 180), which the old "must be 90 or 270" test failed
      // outright. Grouped by rotation, not required to share one value --
      // splitTracks can bundle more than one physical repeat into what it
      // calls one track (unlike cluster2D, which checkFoilStereoPrintSequence
      // uses for exactly this reason), so stereo text from two different
      // baselines can legitimately sit in the same `st`.
      const rots = [...new Set(st.map((t) => t.rotation_deg || 0))];
      // ownTn (this track's own trade name occurrence(s)) is hoisted above,
      // next to `sideways` -- reused here unchanged.
      // Rotated 90 degrees from baseline, in EITHER direction -- not a fixed
      // +270 only. Confirmed 2026-10-01 across every real foil checked so
      // far (Albendazol #####, CLOPIDOGREL #####): a mirrored
      // repeat rotates its stereo box the OPPOSITE way from its sibling
      // (+90 instead of +270), and both are equally valid -- (stereo -
      // baseline) mod 180 is 90 either way, since +90 and +270 (= -90) are
      // 180 degrees apart. The earlier fixed "+270 only" version happened
      // to match every track seen before #####, where it was confirmed
      // wrong: two rows whose baselines were 90 and 270 degrees both
      // actually rotated +90 (to 180 and 0 degrees), not +270.
      const perRot = rots.map((rot) => {
        const group = st.filter((t) => (t.rotation_deg || 0) === rot);
        const cx =
          group.reduce((n, e) => n + (e.bbox_mm[0] + e.bbox_mm[2]) / 2, 0) /
          group.length;
        const cy =
          group.reduce((n, e) => n + (e.bbox_mm[1] + e.bbox_mm[3]) / 2, 0) /
          group.length;
        const nearest = nearestTradeName(cx, cy, ownTn);
        const baseline = nearest ? nearest.rot : null;
        const diff = baseline == null ? null : (((rot - baseline) % 360) + 360) % 360;
        const ok = diff != null && diff % 180 === 90;
        return { rot, baseline, diff, ok };
      });
      r.check(
        "Lot No. / Mfg. Date / Exp. Date are rotated 90\u00b0 from this track's own baseline orientation on " +
          label,
        { value: "baseline \u00b1 90\u00b0", ...SRC.sop("2.5") },
        {
          value: perRot
            .map((p) =>
              p.baseline == null
                ? "found " + p.rot + "\u00b0, baseline not found"
                : "found " +
                  p.rot +
                  "\u00b0, baseline " +
                  p.baseline +
                  "\u00b0, " +
                  p.diff +
                  "\u00b0 from it",
            )
            .join("; "),
          track: label,
          text: st.map((t) => String(t.text || "").trim()).join(" | "),
        },
        perRot.every((p) => p.ok),
      );
      if (sb) {
        // "all inside" / "at least one falls outside" named no line, no
        // direction and no distance, so a failure could not be acted on. Each
        // line now carries its own centre point and, when it escapes, which
        // edge it crosses and by how much.
        // The permitted range IS the box, widened by the tolerance. Stating it
        // explicitly means the number a line has to reach is on the page next
        // to the number it currently is, instead of the reader deriving it.
        const TOL = FOIL_TOL.stereo_mm;
        const allowX = [sb.b[0] - TOL, sb.b[2] + TOL];
        const allowY = [sb.b[1] - TOL, sb.b[3] + TOL];
        const placed = st.map((t) => {
          const cx = (t.bbox_mm[0] + t.bbox_mm[2]) / 2,
            cy = (t.bbox_mm[1] + t.bbox_mm[3]) / 2;
          // Signed miss on each axis: negative is short of the low edge,
          // positive is past the high edge, zero is within the range.
          const mx =
            cx < allowX[0] ? cx - allowX[0] : cx > allowX[1] ? cx - allowX[1] : 0;
          const my =
            cy < allowY[0] ? cy - allowY[0] : cy > allowY[1] ? cy - allowY[1] : 0;
          const out = mx !== 0 || my !== 0;
          const axis = Math.abs(mx) >= Math.abs(my) ? "x" : "y";
          const miss = axis === "x" ? mx : my;
          return {
            text: String(t.text || "").trim(),
            // Where the line actually is, in page space.
            span_mm: {
              x: { from: MM(t.bbox_mm[0]), to: MM(t.bbox_mm[2]) },
              y: { from: MM(t.bbox_mm[1]), to: MM(t.bbox_mm[3]) },
            },
            // The same position as insets from the strip's own edges, which is
            // what can be checked against the printed artwork by hand.
            from_strip_edge_mm: {
              left: MM(t.bbox_mm[0] - sx0),
              top: MM(t.bbox_mm[1] - sy0),
            },
            centre_mm: { x: MM(cx), y: MM(cy) },
            // Where it is allowed to be.
            allowed_centre_mm: {
              x: { from: MM(allowX[0]), to: MM(allowX[1]) },
              y: { from: MM(allowY[0]), to: MM(allowY[1]) },
            },
            inside: !out,
            ...(out
              ? {
                  outside_by_mm: MM(Math.abs(miss)),
                  escapes:
                    axis === "x"
                      ? miss < 0
                        ? "past the left edge of the box"
                        : "past the right edge of the box"
                      : miss < 0
                        ? "above the top edge of the box"
                        : "below the bottom edge of the box",
                  // Exactly what has to change, in the reviewer's terms.
                  plain:
                    String(t.text || "").trim() +
                    " is " +
                    MM(Math.abs(miss)) +
                    " mm outside the box, " +
                    (axis === "x"
                      ? miss < 0
                        ? "off its left-hand end"
                        : "off its right-hand end"
                      : miss < 0
                        ? "above its top"
                        : "below its bottom") +
                    ". Move it " +
                    MM(Math.abs(miss)) +
                    " mm " +
                    (axis === "x"
                      ? miss < 0
                        ? "right"
                        : "left"
                      : miss < 0
                        ? "down"
                        : "up") +
                    " and it is inside.",
                  needs_to_move:
                    "move " +
                    MM(Math.abs(miss)) +
                    " mm " +
                    (axis === "x"
                      ? miss < 0
                        ? "right"
                        : "left"
                      : miss < 0
                        ? "down"
                        : "up") +
                    " to bring its centre " +
                    (axis === "x" ? "x" : "y") +
                    " of " +
                    MM(axis === "x" ? cx : cy) +
                    " mm into " +
                    MM(axis === "x" ? allowX[0] : allowY[0]) +
                    "-" +
                    MM(axis === "x" ? allowX[1] : allowY[1]) +
                    " mm",
                }
              : {
                  inside_by_mm: MM(
                    Math.min(
                      cx - allowX[0],
                      allowX[1] - cx,
                      cy - allowY[0],
                      allowY[1] - cy,
                    ),
                  ),
                  plain:
                    String(t.text || "").trim() +
                    " is inside the box, with " +
                    MM(
                      Math.min(
                        cx - allowX[0],
                        allowX[1] - cx,
                        cy - allowY[0],
                        allowY[1] - cy,
                      ),
                    ) +
                    " mm to spare at its tightest edge.",
                }),
          };
        });
        const outside = placed.filter((p) => !p.inside);
        r.check(
          "Lot No. / Mfg. Date / Exp. Date sit inside the stereo print box on " +
            label,
          {
            value: "every line inside the box, \u00b1" + FOIL_TOL.stereo_mm + " mm",
            ...SRC.sop("2.5"),
          },
          {
            value: outside.length
              ? outside.length +
                " of " +
                placed.length +
                " lines fall outside (" +
                outside.map((p) => p.text + " " + p.escapes).join("; ") +
                ")"
              : "all " + placed.length + " lines inside",
            track: label,
            explanation:
              "Measuring from the foil strip's own top-left corner: the stereo " +
              "print box starts " + MM(sb.b[0] - sx0) + " mm across and " +
              MM(sb.b[1] - sy0) + " mm down, and is " +
              MM(sb.b[2] - sb.b[0]) + " mm wide by " +
              MM(sb.b[3] - sb.b[1]) + " mm tall. Every line of Lot No. / Mfg. " +
              "Date / Exp. Date has to print inside it, with " + TOL +
              " mm of leeway. " +
              (outside.length
                ? outside.length + " of " + placed.length + " do not."
                : "All " + placed.length + " do."),
            measured_in: COORD_DATUM,
            stereo_print_box_mm: {
              from: { x: MM(sb.b[0]), y: MM(sb.b[1]) },
              to: { x: MM(sb.b[2]), y: MM(sb.b[3]) },
              size: MM(sb.b[2] - sb.b[0]) + " x " + MM(sb.b[3] - sb.b[1]) + " mm",
              // Where the box sits on the strip, rather than on the page.
              inset_from_strip_mm: {
                left: MM(sb.b[0] - sx0),
                right: MM(sx1 - sb.b[2]),
                top: MM(sb.b[1] - sy0),
                bottom: MM(sy1 - sb.b[3]),
              },
            },
            lines: placed,
            measured_against: "the stereo print box, taking each line's centre point",
          },
          outside.length === 0,
        );
      }
    } else if (stripHasStereo) {
      // This foil genuinely has a stereo print block -- it is just printed
      // as a physically separate band from this track's own content, which
      // this per-track check structurally cannot see. Reporting "not
      // found" here would be a false fail on real artwork; 1-54 already
      // validates that band's sequence, colon alignment, and rotation
      // independently of which track (or none) it got grouped with.
      r.add(
        "Lot No. / Mfg. Date / Exp. Date must appear in the stereo print box on " +
          label,
        {
          value: "present, 90\u00b0 counter-clockwise, in a dotted box",
          ...SRC.sop("2.5"),
        },
        {
          value:
            "present on this foil, but printed as a physically separate band from " +
            label +
            "'s own content rather than grouped with it -- see query 1-54, which " +
            "validates its sequence, colon alignment, and rotation independently " +
            "of track grouping",
          track: label,
        },
        "not_applicable",
      );
    } else {
      r.add(
        "Lot No. / Mfg. Date / Exp. Date must appear in the stereo print box on " +
          label,
        {
          value: "present, 90\u00b0 counter-clockwise, in a dotted box",
          ...SRC.sop("2.5"),
        },
        { value: "not found on " + label, track: label },
        "fail",
      );
    }

    for (const inc of FOIL_INCLUSIONS) {
      if (["logo", "trade_name", "route", "stereo"].includes(inc.key)) continue;
      if (found[inc.key] && found[inc.key].length) continue;
      r.add(
        'SOP 2.5 lists "' + inc.sop + '" as a foil inclusion, on ' + label,
        { value: "present on the track", ...SRC.sop("2.5") },
        { value: "not found on " + label, track: label },
        "fail",
      );
    }

    const ordered = tk.els.slice().sort((a, b) => {
      const ay = (a.bbox_mm[1] + a.bbox_mm[3]) / 2,
        by = (b.bbox_mm[1] + b.bbox_mm[3]) / 2;
      return Math.abs(ay - by) > 0.6 ? ay - by : a.bbox_mm[0] - b.bbox_mm[0];
    });
    const trackBox = [
      tx0,
      Math.min(...tk.els.map((t) => t.bbox_mm[1])),
      tx1,
      Math.max(...tk.els.map((t) => t.bbox_mm[3])),
    ];
    trackReports.push({
      track: trackNoOf.get(ti),
      rotation_deg: tk.rot,
      span_mm: { x0: MM(tx0), x1: MM(tx1) },
      size_mm: { width: MM(tx1 - tx0), height: MM(trackBox[3] - trackBox[1]) },
      bbox_mm: trackBox.map(MM),
      centre_reference_mm: MM(centreRef),
      centre_measured_against: sb
        ? "this track, up to its stereo print box"
        : "this track",
      regions: {
        ...(sb
          ? {
              stereo_print: {
                size_mm: { width: MM(sb.w), height: MM(sb.h) },
                bbox_mm: sb.b.map(MM),
                sop: "SOP 2.5: 12 mm length",
              },
            }
          : {}),
        copy_area: {
          bbox_mm: [uL, trackBox[1], uR, trackBox[3]].map(MM),
          size_mm: {
            width: MM(uR - uL),
            height: MM(trackBox[3] - trackBox[1]),
          },
          sop: "SOP 2.5: the centring reference, excluding the stereo print space",
        },
      },
      inclusions_found: FOIL_INCLUSIONS.filter(
        (i) => found[i.key] && found[i.key].length,
      ).map((i) => i.sop),
      inclusions_missing: FOIL_INCLUSIONS.filter(
        (i) => i.key !== "logo" && !(found[i.key] && found[i.key].length),
      ).map((i) => i.sop),
      element_count: ordered.length,
      elements: ordered.map((t, i) => {
        const bb = t.bbox_mm;
        const k = keyOf.get(t) || null;
        const inc = k ? FOIL_INCLUSIONS.find((x) => x.key === k) : null;
        const sopName =
          inc && inc.key === "composition"
            ? compositionPart(String(t.text || ""))
            : inc
              ? inc.sop
              : null;
        // Which line of the trade-name block this is, so a multi-line name is
        // one element with its structure recorded rather than several elements.
        const tnAll = found.trade_name || [];
        const tnIdx = k === "trade_name" ? tnAll.indexOf(t) + 1 : 0;
        const base = baselineOf({
          bbox: bb,
          size: t.font_size_pt,
          font: t.font_name,
        });
        const inStereo =
          sb &&
          (bb[0] + bb[2]) / 2 >= sb.b[0] - 0.5 &&
          (bb[0] + bb[2]) / 2 <= sb.b[2] + 0.5;
        return {
          order: i + 1,
          sop_element: sopName,
          ...(tnIdx ? { block_line: tnIdx, block_lines: tnAll.length } : {}),
          alignment_rule: inc ? inc.align : null,
          text: String(t.text || "").trim(),
          size_mm: { width: MM(bb[2] - bb[0]), height: MM(bb[3] - bb[1]) },
          bbox_mm: bb.map(MM),
          ...(t.ink_bbox_mm ? { ink_bbox_mm: t.ink_bbox_mm.map(MM) } : {}),
          baseline_y_mm: base ? MM(base.y) : null,
          font: {
            name: t.font_name || null,
            size_pt: t.font_size_pt,
            size_pt_raw: t.font_size_pt_raw,
            bold: !!t.is_bold,
            italic: !!t.is_italic,
            colour: t.color_hex || null,
          },
          rotation_deg: t.rotation_deg || 0,
          in_region: inStereo ? "stereo_print" : "copy_area",
          position_mm: {
            from_track: edgeDistances(bb, trackBox),
            from_strip: edgeDistances(bb, strip.bbox_mm),
            centre_offset_x_mm: MM((bb[0] + bb[2]) / 2 - centreRef),
            centre_measured_against: sb
              ? "this track, up to its stereo print box"
              : "this track",
          },
        };
      }),
    });

    // ── logo / manufacturer-address alignment, PER TRACK ──────────────────
    // Previously computed once for the whole strip after this loop, picking a
    // single arbitrary logo (whichever inner box sorted first by area) and
    // pairing it with whatever address block sat nearest by x -- so a
    // two-track foil, which draws this pair TWICE, only ever had one of its
    // two tracks checked at all. Worse, for the track that happened to be
    // picked when it was the INVERTED one, comparing raw right-edge-to-
    // right-edge is the wrong comparison: after a 180-degree rotation, the
    // edge SOP 2.5/1.1.8's "right aligned" means is the SMALLER x coordinate,
    // not the larger one, the same left/right swap `inverted` already makes
    // for the stereo-print band above. Confirmed 2026-09-16 against a real
    // execution where this produced a spurious 12.11 mm mismatch on the track
    // this used to happen to pick, while the OTHER track (now checked for the
    // first time) lines up within 0.12 mm.
    const trackBoxes = boxes.filter(
      (x) => x.b[2] >= tx0 - 2 && x.b[0] <= tx1 + 2,
    );
    // Picked by PROPORTION, not size -- "largest box under 12 mm width" is
    // what this used to be, and it coincidentally worked as long as the
    // only narrow box near the logo actually was the logo. Confirmed
    // 2026-09-30 on a real execution (Albendazol foil, execution #####):
    // this artwork draws a second, larger box per track at 10 x 21.5 mm (a
    // half of the stereo-print box's own outline, per its position right
    // beside the stereo print copy), and by AREA that beats the real logo
    // mark at 4.97 x 1.16 mm -- confirmed against the artwork's own CDR
    // measurement, which reports the same 4.97 x 1.16 mm. The SOP states
    // the logo's ratio outright (15:3.5, "Logo Ratio"), so matching the
    // candidate whose OWN width:height ratio is closest to that is both a
    // more principled test than area and, on this artwork, the only one
    // that finds the actual logo: the stereo-box half's ratio is 0.465,
    // nowhere near 4.286, while the real logo's is 4.284.
    // A drawn box's own w/h (x-extent, y-extent) are page-space, not the
    // logo's own reading-direction width/height -- for a track rotated 90
    // or 270 degrees the whole design, box included, is turned on its side,
    // so the box's page-space width IS the logo's height and vice versa.
    // Confirmed 2026-09-30 on a real execution (CLOPIDOGREL foil, execution
    // #####): a sideways track's logo box measured page-space 1.4 x 6.01
    // mm, ratio 0.233 -- the RECIPROCAL of 4.293, meaning the right box was
    // already being found, just reported and compared with its two
    // dimensions swapped. Ratio-matching and reporting both need the same
    // sideways correction `inverted`/every other per-track measurement in
    // this function already applies. `sideways` itself is already computed
    // above for this same track.
    const ownRatio = (x) => (sideways ? x.h / x.w : x.w / x.h);
    const LOGO_WANT_RATIO = 15 / 3.5;
    // One logo candidate PER OCCURRENCE, not one for the whole (possibly
    // multi-repeat) track -- confirmed 2026-10-01 on a real execution
    // (CLOPIDOGREL foil #####): a track bundling 3 repeats only ever
    // checked ONE of their three logos, and paired that one logo against
    // ALL THREE repeats' address text lumped into one span (addrX0/addrX1
    // spanning all of them), which read as a spurious 47 mm gap on
    // whichever repeat's logo was not the one picked.
    //
    // Logo and address are matched DIRECTLY to each other, not
    // independently to the nearest trade name -- confirmed 2026-10-01 on
    // the same execution: a logo box can sit closer, in raw distance, to a
    // DIFFERENT occurrence's trade name than to its own paired address
    // block, which (when logo and address were each matched to "nearest
    // trade name" independently) paired a logo with the wrong occurrence's
    // address text. Address elements are grouped into per-repeat clusters
    // first (cluster2D, the same 2D proximity grouping already used
    // elsewhere in this file for exactly this problem), each logo is
    // matched to its own nearest cluster, and the nearest trade name is
    // used only to LABEL which occurrence a pair belongs to -- not to
    // decide the pairing itself.
    const addressClusters = cluster2D(found.address || []).map((c) => ({
      els: c.els,
      cx: c.els.reduce((n, e) => n + (e.bbox_mm[0] + e.bbox_mm[2]) / 2, 0) / c.els.length,
      cy: c.els.reduce((n, e) => n + (e.bbox_mm[1] + e.bbox_mm[3]) / 2, 0) / c.els.length,
    }));
    // Assigned by GLOBAL nearest-pair-first matching, not by iterating logo
    // candidates in ratio-closeness order and letting each grab whichever
    // cluster is nearest-and-unclaimed -- confirmed 2026-10-01 on the same
    // CLOPIDOGREL ##### execution via direct coordinate dump: a strip with 5
    // logo candidates (all within 0.006 of the target ratio, so their sort
    // order is essentially arbitrary float noise) has 5 true pairs each
    // ~0.09 mm apart. Ratio-order processing let one logo reach its turn
    // first and claim a cluster 6.2 mm away, when that cluster's TRUE
    // nearest logo (0.09 mm away) was still waiting later in the sorted
    // list -- starving the true pair and forcing it to fall back to a
    // cluster 23.8 mm away, which read as a spurious gap. Sorting every
    // (candidate, cluster) pair by distance first and assigning greedily
    // means the real 0.09 mm pairs are always claimed before any candidate
    // is forced into a distant fallback.
    const candidates = trackBoxes
      .filter((x) => x !== sb && x.w < 12 && x.h > 0)
      .map((box) => ({ box, diff: Math.abs(ownRatio(box) - LOGO_WANT_RATIO) }))
      .filter((c) => c.diff < 1);
    const allPairs = [];
    for (const cand of candidates) {
      const bcx = (cand.box.b[0] + cand.box.b[2]) / 2,
        bcy = (cand.box.b[1] + cand.box.b[3]) / 2;
      for (const cluster of addressClusters) {
        allPairs.push({
          cand,
          cluster,
          bcx,
          bcy,
          d: Math.abs(cluster.cx - bcx) + Math.abs(cluster.cy - bcy),
        });
      }
    }
    allPairs.sort((a, b) => a.d - b.d);
    const usedClusters = new Set();
    const usedCandidates = new Set();
    const assigned = new Map();
    for (const p of allPairs) {
      if (usedCandidates.has(p.cand) || usedClusters.has(p.cluster)) continue;
      usedCandidates.add(p.cand);
      usedClusters.add(p.cluster);
      assigned.set(p.cand, {
        box: p.cand.box,
        cluster: p.cluster,
        occ: nearestTradeName(p.bcx, p.bcy, ownTn),
      });
    }
    const logoPairs = candidates
      .map((cand) => {
        if (assigned.has(cand)) return assigned.get(cand);
        const bcx = (cand.box.b[0] + cand.box.b[2]) / 2,
          bcy = (cand.box.b[1] + cand.box.b[3]) / 2;
        return { box: cand.box, cluster: null, occ: nearestTradeName(bcx, bcy, ownTn) };
      })
      .sort((a, b) => {
        const ax = (a.box.b[0] + a.box.b[2]) / 2, ay = (a.box.b[1] + a.box.b[3]) / 2;
        const bx = (b.box.b[0] + b.box.b[2]) / 2, by = (b.box.b[1] + b.box.b[3]) / 2;
        return ax - bx || ay - by;
      });
    logoPairs.forEach((pair, oi) => {
      const logoBox = pair.box;
      const occTag =
        logoPairs.length > 1
          ? label + " -- occurrence " + (oi + 1) + " of " + logoPairs.length
          : label;
      {
      // SOP 1.1.8 states the logo's proportions outright -- "Logo Ratio: 15 x 3.5"
      // -- which makes the LENGTH checkable without knowing where the logo is
      // supposed to sit: at the height it is drawn, its length follows from the
      // ratio. A logo short or long for its height has been stretched, which SOP
      // 1.1.4 also forbids ("without stretch and without distortion").
      //
      // Compared in millimetres rather than as a bare ratio, and against the
      // drawing tolerance already used for every other stated dimension here, so
      // no new allowance is invented. On the corpus the three logos measure
      // 4.281, 4.286 and 4.130 against the SOP's 4.286 -- two exact, one 0.23 mm
      // short for its height.
      const rawW = logoBox.b[2] - logoBox.b[0];
      const rawH = logoBox.b[3] - logoBox.b[1];
      const logoW = sideways ? rawH : rawW;
      const logoH = sideways ? rawW : rawH;
      const wantRatio = 15 / 3.5;
      const wantLen = logoH * wantRatio;
      const ratioOk = Math.abs(logoW - wantLen) <= FOIL_TOL.size_mm;
      r.check(
        "the logo is drawn to the ratio the SOP states on " + occTag,
        {
          value: "15 : 3.5 (length " + wantRatio.toFixed(3) + " x height)",
          ...SRC.sop("1.1.8", 'the SOP states "Logo Ratio: 15 x 3.5"'),
        },
        {
          value:
            MM(logoW) + " x " + MM(logoH) + " mm, a ratio of " +
            (logoH ? (logoW / logoH).toFixed(3) : "n/a"),
          track: label,
          measured_against:
            "the length the ratio gives for this logo's own height: " + MM(logoH) +
            " mm x " + wantRatio.toFixed(3) + " = " + MM(wantLen) +
            " mm, against the " + MM(logoW) + " mm actually drawn, allowing " +
            FOIL_TOL.size_mm + " mm",
          logo_bbox_mm: logoBox.b.map(MM),
          expected_length_mm: MM(wantLen),
          actual_length_mm: MM(logoW),
          difference_mm: MM(logoW - wantLen),
          ...(ratioOk
            ? {}
            : { note:
                "A length that does not follow the height means the logo has been scaled "
                + "unevenly. SOP 1.1.4 requires artwork set without stretch and without "
                + "distortion." }),
        },
        ratioOk,
      );

      // This logo's own paired address cluster (see the pairing above) --
      // not every address-matching element in tk.els, which can hold more
      // than one physical repeat's worth.
      const addrEls = (pair.cluster && pair.cluster.els) || [];
      // Still measured along X even for a sideways track -- NOT y. Confirmed
      // 2026-10-01 on a real execution (CLOPIDOGREL foil #####) by checking
      // every edge combination directly: for a 270 degree track, the logo's
      // OWN right edge (x1) sits 0.09 mm from the address block's left edge
      // (x0) -- consistently, on all 3 repeats -- not a shared same-side
      // edge the way Composition/Storage share one, but the two blocks'
      // facing edges touching end to end. A 90 degree track mirrors this
      // (logo's left edge against the address block's right edge).
      const addrX0 = addrEls.length
        ? Math.min(...addrEls.map((t) => t.bbox_mm[0]))
        : null;
      const addrX1 = addrEls.length
        ? Math.max(...addrEls.map((t) => t.bbox_mm[2]))
        : null;
      const side = sideways
        ? tk.rot === 270
          ? "facing"
          : "facing"
        : inverted
          ? "right"
          : "left";

      if (addrX0 == null) {
        r.add(
          "the logo is " + side + "-aligned with the manufacturer address on " + occTag,
          { value: "the two " + side + " edges line up", ...SRC.sop("2.5") },
          { value: "no manufacturer address block found on " + occTag, track: label },
          "no_reference_data",
        );
      } else {
        // LEFT edges for an upright track, RIGHT for an inverted one.
        // Confirmed 2026-09-16 (Priyanshu) against a real two-track upright
        // execution where the two tracks are mirror images of each other:
        // on the upright track the logo's LEFT edge sits 0.13 mm from the
        // address block's left edge (67.54 vs 67.41 mm) while the RIGHT
        // edges are 12.16 mm apart; on the inverted track it is the
        // reverse. A sideways track is not a simple same-side extension of
        // that rule (see the comment above) -- it is the two blocks'
        // facing edges, which side depends on which way the track reads.
        const logoEdge = sideways
          ? tk.rot === 270
            ? logoBox.b[2]
            : logoBox.b[0]
          : inverted
            ? logoBox.b[2]
            : logoBox.b[0];
        const addrEdge = sideways
          ? tk.rot === 270
            ? addrX0
            : addrX1
          : inverted
            ? addrX1
            : addrX0;
        const delta = logoEdge - addrEdge;
        r.check(
          "the logo is " + side + "-aligned with the manufacturer address on " + occTag,
          {
            value:
              "the two " + side + " edges line up, \u00b1" + FOIL_TOL.centre_mm + " mm",
            ...SRC.sop("2.5", "the same rule appears in SOP 1.1.8"),
          },
          {
            value:
              (Math.abs(delta) < 0.005 ? "level" : MM(Math.abs(delta)) + " mm apart") +
              " (logo edge " + MM(logoEdge) +
              " mm, address edge " + MM(addrEdge) + " mm)",
            track: label,
            measured_against:
              "the logo's own edge at " + MM(logoEdge) +
              " mm against the matching edge of the address block at " + MM(addrEdge) +
              " mm; the address block spans " + MM(addrX0) + "-" + MM(addrX1) +
              " mm and reads " +
              JSON.stringify(addrEls.map((t) => squash(t.text)).join(" / ").slice(0, 90)),
            logo_bbox_mm: logoBox.b.map(MM),
            address_span_mm: { from: MM(addrX0), to: MM(addrX1) },
            offset_mm: MM(delta),
            direction:
              Math.abs(delta) < 0.005
                ? "level"
                : delta > 0
                  ? "the logo ends further along than the address"
                  : "the logo ends short of the address",
          },
          Math.abs(delta) <= FOIL_TOL.centre_mm,
        );
      }

      // The second half genuinely cannot be measured, but it can at least say
      // what it compared and what is missing.
      const addrLine = (addrEls.length ? addrEls : tk.els).find((t) =>
        /fabricado\s+en\s+la/i.test(String(t.text || "")),
      );
      const logoRefEdge = inverted ? logoBox.b[2] : logoBox.b[0];
      r.add(
        'the logo ends directly above the first "la" of the manufacturer address on ' + occTag,
        {
          value:
            'the logo\'s ' + side + ' edge sits over "la" in "Fabricado en la India por:"',
          ...SRC.sop("2.5", "the same rule appears in SOP 1.1.8"),
        },
        {
          value:
            "logo " + side + " edge " + MM(logoRefEdge) + " mm" +
            (addrLine
              ? "; the line containing \"la\" runs " + MM(addrLine.bbox_mm[0]) +
                "-" + MM(addrLine.bbox_mm[2]) + " mm"
              : "; the line containing \"la\" was not found"),
          track: label,
          ...(addrLine
            ? {
                measured_against:
                  "the logo's " + side + " edge at " + MM(logoRefEdge) +
                  " mm against the line " + JSON.stringify(squash(addrLine.text)) +
                  ", which spans " + MM(addrLine.bbox_mm[0]) + "-" + MM(addrLine.bbox_mm[2]) +
                  " mm. Where inside that span the word \"la\" begins is the missing number.",
                line_span_mm: { from: MM(addrLine.bbox_mm[0]), to: MM(addrLine.bbox_mm[2]) },
                logo_edge_mm: MM(logoRefEdge),
              }
            : {}),
          note:
            "Not graded. The extractor emits per-character geometry for colons only, so the x " +
            'position of the word "la" inside that line is unknown. Estimating it from the ' +
            "character count is unsafe on a proportional typeface -- the same estimate would be " +
            "off by a different amount on every product -- so no verdict is asserted. Both edges " +
            "that WOULD be compared are stated above so the check can be made by eye.",
        },
        "no_reference_data",
      );
      }
    });
  });

  const els = allEls;
  const maxSize = Math.max(0, ...els.map((t) => t.font_size_pt || 0));
  const centreRef = (printL + printR) / 2;

  // ── the printed track, as structured JSON ────────────────────────────────
  faces["Printed track"] = {
    sop_face: "Printed track (SOP 2.5)",
    panel: strip.grid_row + "." + strip.grid_col,
    size_mm: { width: MM(stripW), height: MM(stripH) },
    bbox_mm: strip.bbox_mm.map(MM),
    regions: {
      printing_area: {
        size_mm: { width: MM(printR - printL), height: MM(stripH) },
        bbox_mm: [printL, sy0, printR, sy1].map(MM),
        sop: "SOP 2.5: strip less 5 mm each side",
      },
      ...(stereoBox
        ? {
            stereo_print: {
              size_mm: { width: MM(stereoBox.w), height: MM(stereoBox.h) },
              bbox_mm: stereoBox.b.map(MM),
              sop: "SOP 2.5: 12 mm length",
            },
          }
        : {}),
    },
    track_count: realTrackCount,
    // Elements live under the track they are printed on, not in a flat list:
    // on a two-track foil the same copy appears twice with different geometry
    // and a different centring reference.
    tracks: trackReports,
    element_count: els.length,
    _unused_elements: (() => [])().length ? [] : undefined,
    elements_note:
      "see tracks[].elements -- each is measured against its own track",
    elements: [].map((t) => {
      const bb = t.bbox_mm;
      let key = null;
      for (const [k, re] of Object.entries(FOIL_MATCHERS))
        if (re.test(String(t.text || ""))) {
          key = k;
          break;
        }
      if (!key && Math.abs((t.font_size_pt || 0) - maxSize) < 0.2)
        key = "trade_name";
      const inc = FOIL_INCLUSIONS.find((i) => i.key === key);
      return {
        sop_element: inc ? inc.sop : null,
        alignment_rule: inc ? inc.align : null,
        text: String(t.text || "").trim(),
        size_mm: { width: MM(bb[2] - bb[0]), height: MM(bb[3] - bb[1]) },
        bbox_mm: bb.map(MM),
        ...(t.ink_bbox_mm ? { ink_bbox_mm: t.ink_bbox_mm.map(MM) } : {}),
        font: {
          name: t.font_name || null,
          size_pt: t.font_size_pt,
          bold: !!t.is_bold,
        },
        rotation_deg: t.rotation_deg || 0,
        position_mm: {
          from_strip: edgeDistances(bb, strip.bbox_mm),
          centre_offset_x_mm: MM((bb[0] + bb[2]) / 2 - centreRef),
        },
      };
    }),
    checks: [
      {
        area: "SOP 2.5 foil layout",
        verdict: r.verdict(),
        evidence_summary: r.summary(),
        evidence: r.evidence,
      },
    ],
    verdict: r.verdict(),
  };

  // ── the blister tray, reported but not graded ────────────────────────────
  if (trays.length) {
    const tray = trays[0];
    const cav = (tray.inner_boxes_mm || []).map((b) => ({
      w: b[2] - b[0],
      h: b[3] - b[1],
      b,
    }));
    const rows = [
      ...new Set(cav.map((c) => Math.round(c.b[1] * 10) / 10)),
    ].sort((a, b) => a - b);
    const cols = [
      ...new Set(cav.map((c) => Math.round(c.b[0] * 10) / 10)),
    ].sort((a, b) => a - b);
    faces["Blister tray"] = {
      sop_face: "Blister tray (not governed by SOP 2.5)",
      panel: tray.grid_row + "." + tray.grid_col,
      size_mm: { width: MM(tray.width_mm), height: MM(tray.height_mm) },
      bbox_mm: tray.bbox_mm.map(MM),
      cavity_count: cav.length,
      cavity_size_mm: cav.length
        ? { width: MM(cav[0].w), height: MM(cav[0].h) }
        : null,
      cavity_grid: { rows: rows.length, columns: cols.length },
      cavity_pitch_mm: cols.length > 1 ? MM(cols[1] - cols[0]) : null,
      element_count: 0,
      elements: [],
      checks: [],
      verdict: "not_checked",
      note: "SOP 2.5 governs the printed foil only; the tray is reported for reference.",
    };
  }

  const all = Object.values(faces);
  return {
    component_type: componentType,
    sop_section: "2.5",
    sop_layout: "Foil",
    declared_size_mm: {
      width: sizeW.value,
      repeat: repeat.value,
      printing_zone: zone.value,
      source_text: sizeW.text,
    },
    track_count: tracks.length,
    face_count: all.length,
    faces,
    face_index: buildFaceIndex(faces),
    overall_status: r.verdict(),
  };
}

// Every part of every component is listed, whether or not an auditor exists for
// it yet. A component type with no auditor used to emit a one-line note and
// nothing else, so its panels and copy were invisible -- and a part nobody can
// see is a part nobody will remember to write a rule for.
//
// This emits the same nested shape the audited components use (panel, size,
// position, elements with their own geometry), minus the SOP labels and the
// checks. It asserts nothing; it just makes sure nothing is unaccounted for.
function inventoryComponent(artwork, header, componentType, sopSection, why) {
  const faces = {};
  let panelNo = 0,
    elementTotal = 0;
  for (const comp of (artwork && artwork.components) || []) {
    for (const p of comp.panels || []) {
      panelNo++;
      const bbox = p.bbox_mm || null;
      const els = (p.text_elements || [])
        .filter((t) => t.bbox_mm)
        .sort((a, b) => {
          const ay = (a.bbox_mm[1] + a.bbox_mm[3]) / 2,
            by = (b.bbox_mm[1] + b.bbox_mm[3]) / 2;
          return Math.abs(ay - by) > 0.6
            ? ay - by
            : a.bbox_mm[0] - b.bbox_mm[0];
        });
      elementTotal += els.length;
      const key =
        "Panel " +
        p.grid_row +
        "." +
        p.grid_col +
        (panelNo > 1 || p.grid_row + "." + p.grid_col === "1.1"
          ? " [" + panelNo + "]"
          : "");
      faces[key] = {
        sop_face: "not yet classified",
        panel: p.grid_row + "." + p.grid_col,
        grid: { row: p.grid_row, col: p.grid_col },
        size_mm: { width: MM(p.width_mm), height: MM(p.height_mm) },
        bbox_mm: bbox ? bbox.map(MM) : null,
        fill_colour: p.fill_color_hex || null,
        stroke_width_pt: p.stroke_width_pt != null ? p.stroke_width_pt : null,
        position_mm: {
          from_page: (p.position && p.position.page) || null,
          from_artboard: (p.position && p.position.artboard) || null,
          from_component: (p.position && p.position.component) || null,
        },
        rotations_present: [...new Set(els.map((t) => t.rotation_deg || 0))],
        graphics: (p.inner_boxes_mm || []).map((b, i) => ({
          index: i + 1,
          size_mm: { width: MM(b[2] - b[0]), height: MM(b[3] - b[1]) },
          bbox_mm: b.map(MM),
          position_mm: { from_panel: bbox ? edgeDistances(b, bbox) : null },
        })),
        element_count: els.length,
        elements: els.map((t, i) => {
          const bb = t.bbox_mm;
          const base = baselineOf({
            bbox: bb,
            size: t.font_size_pt,
            font: t.font_name,
          });
          return {
            order: i + 1,
            sop_element: null,
            text: String(t.text || "").trim(),
            size_mm: { width: MM(bb[2] - bb[0]), height: MM(bb[3] - bb[1]) },
            bbox_mm: bb.map(MM),
            ...(t.ink_bbox_mm ? { ink_bbox_mm: t.ink_bbox_mm.map(MM) } : {}),
            baseline_y_mm: base ? MM(base.y) : null,
            font: {
              name: t.font_name || null,
              size_pt: t.font_size_pt,
              size_pt_raw: t.font_size_pt_raw,
              bold: !!t.is_bold,
              italic: !!t.is_italic,
              colour: t.color_hex || null,
            },
            rotation_deg: t.rotation_deg || 0,
            position_mm: { from_panel: bbox ? edgeDistances(bb, bbox) : null },
          };
        }),
        checks: [],
        verdict: "not_checked",
      };
    }
  }
  return {
    component_type: componentType || null,
    sop_section: sopSection || null,
    face_count: Object.keys(faces).length,
    element_count: elementTotal,
    faces,
    overall_status: "not_checked",
    note: why,
    inventory_only: true,
  };
}

// ── Insert sections (SOP 2.6.3, and the PIL's own structure) ────────────────
//
// A patient information leaflet is six numbered sections and the corpus is
// consistent about it: eight products, eight leaflets, the same six in the same
// order every time. Sections 4, 5 and 6 are word-identical across every
// product; 1, 2 and 3 name the product and take "tomar" for something you
// swallow and "usar" for a cream or an injection.
//
// Two things vary in the ARTWORK and neither is a content difference, so the
// finder has to survive both or it breaks on the next product:
//
//   * the number and the heading may be ONE span ("1. Que es ...") or TWO
//     ("1." then "Que es ..."). ##### sets them apart and a single-span pattern
//     found zero sections on a leaflet that has all six.
//   * a strength like "0.1% + 0.1% + 2%" looks like a numbered heading to a
//     loose pattern. ##### reported a spurious seventh section from it.
//
// Matching on the KNOWN HEADING WORDING rather than on the number alone avoids
// both, and it degrades honestly: an unnumbered or reworded heading is reported
// as "heading text found, number not found" instead of vanishing.
const INSERT_SECTIONS = [
  {
    n: 1,
    key: "what_is",
    re: /qu[eé]\s+es\b.*\bpara\s+qu[eé]\s+se\s+utiliza/i,
    sop: "1. What is <product> and what is it used for",
  },
  {
    n: 2,
    key: "before_use",
    re: /qu[eé]\s+(?:necesita|debe)\s+saber\s+antes\s+de/i,
    sop: "2. What you need to know before you start taking/using <product>",
  },
  {
    n: 3,
    key: "how_to_use",
    re: /^c[oó]mo\s+(tomar|usar|utilizar|administrar)\b/i,
    sop: "3. How to take/use <product>",
  },
  {
    n: 4,
    key: "adverse",
    re: /^posibles\s+(?:efectos\s+adversos|reacciones\s+adversas)/i,
    sop: "4. Possible adverse effects",
  },
  {
    n: 5,
    key: "storage",
    re: /^(?:conservaci[oó]n|almacenamiento)\s+de\b/i,
    sop: "5. Storage of <product>",
  },
  {
    n: 6,
    key: "contents",
    // The "Contenido del envase e" prefix is now OPTIONAL. Confirmed
    // 2026-09-16 against a real execution where this heading printed as just
    // "6. Información adicional." -- the strict full-title pattern didn't
    // match anything, so the span was silently dropped and section 6 read as
    // entirely missing (5 of 6 found) rather than present with a shorter
    // title. Both forms share "información adicional", which is what this
    // now requires; a reviewer can still see the exact printed wording in
    // the report's heading text either way.
    re: /^(contenido\s+del\s+envase\s+[ye]\s+)?informaci[oó]n\s+adicional/i,
    sop: "6. Contents of the package and additional information",
  },
];

// A bare section number, as its own span.
const BARE_NUMBER = /^\s*([1-9])\s*[.)]\s*$/;
// A number and heading together in one span.
const NUMBER_AND_TEXT = /^\s*([1-9])\s*[.)]\s+(\S.*)$/;

function findInsertSections(spans) {
  const out = [];
  for (let i = 0; i < spans.length; i++) {
    const raw = String(spans[i].text || "")
      .replace(/\s+/g, " ")
      .trim();
    if (!raw) continue;

    let number = null,
      heading = raw,
      numberSpan = null;
    const together = raw.match(NUMBER_AND_TEXT);
    const bare = raw.match(BARE_NUMBER);
    if (together) {
      number = Number(together[1]);
      heading = together[2];
    } else if (bare) {
      // The heading is the next span carrying text.
      let j = i + 1;
      while (j < spans.length && !String(spans[j].text || "").trim()) j++;
      if (j >= spans.length) continue;
      number = Number(bare[1]);
      numberSpan = spans[i];
      heading = String(spans[j].text || "")
        .replace(/\s+/g, " ")
        .trim();
      i = j;
    }

    // A section-1 heading wraps: "1. ¿Qué es <product>" and "y para qué se
    // utiliza?" are two lines, so the span carries only the first half and the
    // full-title pattern cannot match (AC0000: "1 missing" on a leaflet that
    // has it). A NUMBERED "1." heading that opens with "¿Qué es" is section 1.
    const def =
      INSERT_SECTIONS.find((s) => s.re.test(heading)) ||
      (number === 1 && /^¿?\s*qu[eé]\s+es\b/i.test(heading)
        ? INSERT_SECTIONS[0]
        : null);
    if (!def) continue;
    out.push({
      section: def.n,
      key: def.key,
      sop: def.sop,
      number_found: number,
      number_matches_sop_order: number === def.n,
      number_and_heading_split: !!numberSpan,
      heading: heading.slice(0, 120),
      span: spans[i],
      number_span: numberSpan,
    });
  }
  // A heading can repeat (a running header, or the same words in body copy);
  // the first occurrence in reading order is the section itself.
  const seen = new Set();
  return out.filter((s) => (seen.has(s.key) ? false : (seen.add(s.key), true)));
}

// ── Insert (SOP 2.6) ────────────────────────────────────────────────────────
//
// An insert is ONE component printed across one or two pages, so it is audited
// as a whole: the sections run across the page break, and the address the SOP
// puts "at the end of the insert" is at the end of the LAST page.
//
// SOP 2.6.1  Strictly black only ([[PLACEHOLDER: SOP wording]]). No other colours or shades.
// SOP 2.6.2  Max A5, 148 x 210 mm. Exception: width stays 148, length may grow.
//            Inner line = outer less 5 mm each side (138 x 200). No content may
//            bleed into that 5 mm margin.
// SOP 2.6.3  Front: trade name in sync with the carton, centre-aligned;
//            Composition bold, content unbold.
//            Back: AC reference and version on the right, 90 deg counter-
//            clockwise; address always at the end.
//
// The width is 148 mm on all eight leaflets in the corpus and the height varies
// (210, 250, 280, 300) -- the exception clause in normal use, not a defect.
const INSERT_TOL = {
  size_mm: 1.0,
  margin_mm: 0.4, // developer tolerance on the 5 mm inner line, NOT in the SOP (owner 2026-11-20: 0.4 mm is right)
  centre_mm: 0.5,
};
const INSERT_WIDTH_MM = 148;
const INSERT_STD_HEIGHT_MM = 210;
const INSERT_MARGIN_MM = 5;

// SOP 2.6.1: "Strictly Black color only ([[PLACEHOLDER: SOP wording]]). No other colors or
// shades are allowed." Read literally that fails every leaflet in the corpus:
// six different near-blacks are in use and only ONE span out of 1815 is
// actually Black C.
//
//   colour     rgb            lightest channel   distance from Black C   spans
//   #312b25    (49,43,37)     49                  5                        1
//   #231f20    (35,31,32)     35                 15                      662
//   #333333    (51,51,51)     51                 17                      425
//   #1f1f1f    (31,31,31)     31                 19                        1
//   #1a1a18    (26,26,24)     26                 28                      222
//   #000a0a    ( 0,10,10)     10                 61                      504
//
// Neither axis separates them: by distance #333333 (a 20% grey) beats #1a1a18
// and #000a0a, which nobody would question; by lightness the boundary falls in
// a two-unit gap between #312b25 and #333333. Any threshold here would be
// invented, so none is asserted -- the colours are measured and reported and a
// reviewer decides. Supply a tolerance and this becomes a hard pass/fail.
//
// Centre corrected to #332B24 (2026-09-15), the same official [[PLACEHOLDER: SOP wording]]
// colour-picker reading (R51 G43 B36) already used for the header's own
// Pantone No. swatch match -- content and header were being graded against two
// different "black", and the artwork owner named #332B24 as the one hex ANY
// black-colour check should use. The distance-8 boundary above was checked
// against this new centre against the same six near-blacks from the real
// corpus and none crossed it either way, so this is a recentring, not a
// loosening.
const BLACK_C_RGB = [51, 43, 36];

function describeBlack(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255,
    g = (n >> 8) & 255,
    b = n & 255;
  const d = Math.round(
    Math.sqrt(
      (r - BLACK_C_RGB[0]) ** 2 +
        (g - BLACK_C_RGB[1]) ** 2 +
        (b - BLACK_C_RGB[2]) ** 2,
    ),
  );
  return {
    rgb: [r, g, b],
    max_channel: Math.max(r, g, b),
    distance_from_black_c: d,
    is_black_c: d <= 8,
  };
}
function isBlackish(hex) {
  const k = describeBlack(hex);
  return k
    ? { ok: k.is_black_c, rgb: k.rgb, max_channel: k.max_channel }
    : null;
}

function auditInsert(
  artwork,
  header,
  componentType,
  webhook,
  siblingPages,
  isLastInsertPage,
) {
  const panels = [];
  for (const c of (artwork && artwork.components) || [])
    for (const p of c.panels || []) panels.push(p);
  if (!panels.length) return null;
  // An insert page can carry a second, tiny object above the leaflet (a printer's mark /
  // colour swatch, about 20 x 3 mm on AC0000). It is not the insert. Auditing it as one
  // failed "148 mm wide", "no larger than A5" and "matches the header" and, because it
  // also has grid position 1.1, replaced the real insert's result. Only panels that are a
  // real part of the page (at least 20% of the largest panel) are audited.
  {
    const areaOf = (q) => (q.width_mm || 0) * (q.height_mm || 0);
    const maxArea = Math.max(...panels.map(areaOf));
    for (let k = panels.length - 1; k >= 0; k--) if (areaOf(panels[k]) < 0.2 * maxArea) panels.splice(k, 1);
  }

  const declared = (() => {
    const p = (header && (header.pairs || [])).find(
      (x) => x.canonical === "dimension",
    );
    const t = p && p.value ? String(p.value.text) : "";
    const nums = (t.match(/[\d.]+/g) || []).map(Number);
    return { text: t.trim() || null, w: nums[0] ?? null, h: nums[1] ?? null };
  })();

  const r = evidenceRecorder();
  const faces = {};

  for (const panel of panels) {
    const bbox = panel.bbox_mm;
    if (!bbox) continue;
    const [px0, py0, px1, py1] = bbox;
    const W = px1 - px0,
      H = py1 - py0;
    const els = (panel.text_elements || []).filter((t) => t.bbox_mm);

    // ── 2.6.2 size ────────────────────────────────────────────────────────
    r.check(
      "the insert is 148 mm wide",
      {
        value: INSERT_WIDTH_MM + " mm",
        ...SRC.sop(
          "2.6.2",
          "the width is fixed even under the exception clause",
        ),
      },
      { value: MM(W) + " mm (as drawn)", declared: declared.text },
      Math.abs(W - INSERT_WIDTH_MM) <= INSERT_TOL.size_mm,
    );

    const overA5 = H > INSERT_STD_HEIGHT_MM + INSERT_TOL.size_mm;
    r.add(
      "the insert is no larger than A5, or uses the exception clause",
      {
        value:
          "148 x 210 mm, or 148 mm wide with the length increased as needed",
        ...SRC.sop("2.6.2"),
      },
      {
        value:
          MM(W) +
          " x " +
          MM(H) +
          " mm" +
          (overA5
            ? "  (longer than A5; the exception clause allows this while the width stays 148 mm)"
            : "  (within A5)"),
      },
      Math.abs(W - INSERT_WIDTH_MM) <= INSERT_TOL.size_mm ? "pass" : "fail",
    );

    if (declared.w != null)
      r.check(
        "the drawn size matches the header",
        { value: declared.text, ...SRC.webhook('header "Size in mm"') },
        { value: MM(W) + " x " + MM(H) + " mm" },
        Math.abs(W - declared.w) <= INSERT_TOL.size_mm &&
          (declared.h == null ||
            Math.abs(H - declared.h) <= INSERT_TOL.size_mm),
      );

    // ── 2.6.2 inner line: nothing inside the 5 mm margin ──────────────────
    const inner = [
      px0 + INSERT_MARGIN_MM,
      py0 + INSERT_MARGIN_MM,
      px1 - INSERT_MARGIN_MM,
      py1 - INSERT_MARGIN_MM,
    ];
    // "No content should bleed into the margin" is about the INK, and a text
    // bbox is the font's em box -- wider than the glyphs by their side bearings
    // and taller by the descender. Measured on the em box, 13 of 14 insert
    // pages "bled" by a uniform 0.38-0.45 mm, which is the bearing, not the
    // artwork. The extractor supplies the visible extent; use it where present.
    // When the extractor gave no visible box (a span with no alignment record),
    // the em box still carries the descender below the baseline. A line with no
    // descending letter does not reach it: AC0000 "síntomas." (5 pt Calibri) was
    // reported 0.42 mm into the bottom margin while its baseline is inside it.
    const hasDescender = (s) => /[gjpqyQ,;()\[\]{}|\/]/.test(String(s || ""));
    const inkBox = (t) => {
      if (t.alignment && t.alignment.visible_bbox_mm)
        return t.alignment.visible_bbox_mm;
      if (!t.ink_bbox_mm && !(t.rotation_deg || 0) && !hasDescender(t.text)) {
        const base = baselineOf(t);
        if (base && t.bbox_mm)
          return [t.bbox_mm[0], t.bbox_mm[1], t.bbox_mm[2], base.y];
      }
      return t.ink_bbox_mm || t.bbox_mm;
    };
    // SOP 2.6.3 puts the AC reference ON the right edge, rotated 90 degrees, so
    // 2.6.2's content-placement rule is not the rule that governs it -- the two
    // sections would otherwise contradict each other. It sits 0.39-0.56 mm into
    // the margin on all eight leaflets, which is the SOP's own intent, not a
    // defect. Its exact position is reported below under its own rule.
    const isAcRef = (t) => /\bAC\s?\d{3,}\s?V\.?\d/i.test(String(t.text || ""));
    const slackFor = () => INSERT_TOL.margin_mm;
    const bleeding = els
      .filter((t) => !isAcRef(t))
      .filter((t) => {
        const b = inkBox(t);
        const sl = slackFor(t);
        return (
          b[0] < inner[0] - sl ||
          b[1] < inner[1] - sl ||
          b[2] > inner[2] + sl ||
          b[3] > inner[3] + sl
        );
      });
    r.check(
      "no content bleeds into the 5 mm margin",
      {
        value:
          "all content inside " +
          MM(inner[2] - inner[0]) +
          " x " +
          MM(inner[3] - inner[1]) +
          " mm",
        ...SRC.sop("2.6.2", "inner line = outer size less 5 mm each side"),
      },
      {
        value: bleeding.length
          ? bleeding.length + " element(s) cross the inner line"
          : "all " +
            els.filter((t) => !isAcRef(t)).length +
            " content elements inside the inner line" +
            (els.some(isAcRef)
              ? " (the AC reference is excluded: SOP 2.6.3 places it on the edge)"
              : ""),
        // Every offending line, named, with the side it crosses and by how much. Each
        // is measured on the INK extent (the same box the verdict uses) and the text
        // frame is given beside it, so a reader can see the crossing is real: the
        // element's ink edge is past the inner line by more than the 0.4 mm developer tolerance.
        explanation: bleeding.length
          ? bleeding
              .map((t) => {
                const b = inkBox(t);
                const sides = [];
                if (b[0] < inner[0] - slackFor(t))
                  sides.push("left by " + MM(inner[0] - b[0]) + " mm");
                if (b[1] < inner[1] - slackFor(t))
                  sides.push("top by " + MM(inner[1] - b[1]) + " mm");
                if (b[2] > inner[2] + slackFor(t))
                  sides.push("right by " + MM(b[2] - inner[2]) + " mm");
                if (b[3] > inner[3] + slackFor(t))
                  sides.push("bottom by " + MM(b[3] - inner[3]) + " mm");
                const fr = t.bbox_mm;
                return (
                  "The line “" +
                  String(t.text || "").replace(/\s+/g, " ").trim().slice(0, 400) +
                  "” (written here in full, as it is printed on the artwork) is outside the inner line: " +
                  sides.join(", ") +
                  " (ink x " + MM(b[0]) + "–" + MM(b[2]) +
                  ", y " + MM(b[1]) + "–" + MM(b[3]) +
                  " mm on the page; text frame x " + MM(fr[0]) + "–" + MM(fr[2]) +
                  ", y " + MM(fr[1]) + "–" + MM(fr[3]) +
                  " mm; allowed x " + MM(inner[0]) + "–" + MM(inner[2]) +
                  ", y " + MM(inner[1]) + "–" + MM(inner[3]) + " mm)"
                );
              })
              .join(" • ")
          : undefined,
        worst: bleeding.length
          ? bleeding.slice(0, 3).map((t) => ({
              text: String(t.text || "")
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 400),
              over_mm: MM(
                Math.max(
                  inner[0] - inkBox(t)[0],
                  inner[1] - inkBox(t)[1],
                  inkBox(t)[2] - inner[2],
                  inkBox(t)[3] - inner[3],
                ),
              ),
            }))
          : undefined,
      },
      bleeding.length === 0,
    );

    // ── text printed twice, on top of itself ─────────────────────────────
    // AC0000's re-uploaded insert carries every text object twice at the same position (123 exact
    // duplicate spans on page 4). It is invisible on screen, but it doubles the ink, is read twice by
    // every text check (the address appeared twice in 1-26) and is a production defect. An element counts
    // as a duplicate when the same text sits at the same place (0.2 mm), same rotation and size. Across the
    // 19 stored runs of 14 other artworks there are none, so a page is flagged from 5 duplicates and 15 %.
    {
      const seen = new Set();
      const dups = [];
      for (const t of els) {
        const txt = String(t.text || "").replace(/\s+/g, " ").trim();
        if (txt.length < 2) continue;
        const key = txt + "|" + t.bbox_mm.map((v) => Math.round(v * 5) / 5).join(",") + "|" + (Number(t.rotation_deg) || 0) + "|" + (t.font_size_pt_raw != null ? t.font_size_pt_raw : t.font_size_pt);
        if (seen.has(key)) dups.push(txt); else seen.add(key);
      }
      const doubled = dups.length >= 5 && dups.length >= 0.15 * els.length;
      r.check(
        "no text is printed twice on top of itself",
        { value: "every text object printed once", ...SRC.sop("2.6", "production quality: no duplicated text layer") },
        {
          value: dups.length
            ? dups.length + " of " + els.length + " text elements are exact copies of another element at the same position" +
              (doubled ? " (the text layer is duplicated)" : " (too few to call it a duplicated layer)")
            : "none",
          examples: dups.slice(0, 3).map((x) => x.slice(0, 60)),
        },
        !doubled,
      );
    }

    // ── a full stop (or ! ? ; :) directly followed by a capital letter, no space ───────────────────
    // "...60 mg al día.Si tiene un problema hepático" (AC0000, #####, ##### insert): printed without the space (0.00 mm gap in
    // the PDF), flagged by the AI proofreading only as "needs review" because it cannot tell an extraction artefact from the
    // artwork. Across the 22 stored runs this pattern occurs only there, so it is checked here as fixed code.
    {
      const re = /[a-záéíóúñü]{2,}[.!?;:][A-ZÁÉÍÓÚÑ¿¡]/g;
      const hits = [];
      for (const t of els) {
        const txt = String(t.text || "").replace(/\s+/g, " ");
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(txt))) hits.push("..." + txt.slice(Math.max(0, m.index - 14), m.index + m[0].length + 14) + "...");
      }
      r.check(
        "no space is missing after a full stop or colon",
        { value: "a space after every sentence-ending punctuation mark", ...SRC.sop("2.6", "typography: a missing space after punctuation is a text error") },
        { value: hits.length ? hits.length + " place(s): " + hits.slice(0, 3).join(" | ") : "none" },
        hits.length === 0,
      );
    }

    // ── 2.6.1 black only ─────────────────────────────────────────────────
    const colours = {};
    for (const t of els) {
      const c = t.color_hex;
      if (!c) continue;
      colours[c] = (colours[c] || 0) + 1;
    }
    const palette = Object.entries(colours)
      .map(([c, n]) => ({ colour: c, spans: n, ...(describeBlack(c) || {}) }))
      .sort((a, b) => b.spans - a.spans);
    const exact = palette.filter((p) => p.is_black_c);
    r.add(
      "every element is black ([[PLACEHOLDER: SOP wording]]), no other colour or shade",
      {
        value: "[[PLACEHOLDER: SOP wording]] only, which renders near #332B24",
        ...SRC.sop("2.6.1", "no other colors or shades are allowed"),
      },
      {
        value:
          palette.length +
          " distinct colour(s): " +
          palette
            .map(
              (p) =>
                p.colour +
                " x" +
                p.spans +
                " (" +
                p.distance_from_black_c +
                " from Black C)",
            )
            .join(", "),
        palette,
        exactly_black_c: exact.length,
        note:
          "Every colour here is a near-black; none is a hue. No pass/fail is asserted " +
          "because the SOP states no tolerance, and read literally it would fail every " +
          "leaflet in the corpus. Set a maximum distance from Black C, or a maximum " +
          "lightness, and this becomes a hard check.",
      },
      palette.length === exact.length ? "pass" : "needs_review",
    );

    // ── 2.6.3 AC reference, right side, 90 deg counter-clockwise ─────────
    const ac = els.find((t) =>
      /\bAC\s?\d{3,}\s?V\.?\d/i.test(String(t.text || "")),
    );
    if (ac) {
      const rot = ac.rotation_deg || 0;
      const fromRight = px1 - ac.bbox_mm[2];
      r.check(
        "the AC reference is rotated 90° counter-clockwise",
        { value: "90° counter-clockwise", ...SRC.sop("2.6.3") },
        { value: rot + "°", text: String(ac.text || "").trim() },
        rot === 90 || rot === 270,
      );
      r.check(
        "the AC reference is on the right side of the insert",
        { value: "the right side", ...SRC.sop("2.6.3") },
        {
          value:
            MM(fromRight) +
            " mm from the right edge, " +
            MM(ac.bbox_mm[0] - px0) +
            " mm from the left",
        },
        ac.bbox_mm[0] - px0 > W / 2,
      );

      // Where it starts vertically. The SOP does not state this, but every
      // leaflet in the corpus does the same thing, so it is an OBSERVED
      // CONVENTION with its support count carried into the report rather than
      // an invented rule.
      //
      // The AC reference is set at 270 degrees, so it reads bottom-to-top and
      // its BOTTOM edge is where it begins. On all eight leaflets that edge
      // lines up with the last line of body copy, within 0.2-0.6 mm.
      // Excludes elements with no printable character at all -- the outlined
      // "ExamplePharma" logo mark is picked up by the extractor as its own text
      // element with a single control-character "text" (U+0001), sitting just
      // below the real last line of copy. Confirmed 2026-09-16 against a real
      // execution where that glyph's bbox (not the address's own last line)
      // was the tallest thing in `body`, reporting the AC reference 2.85 mm
      // off a line it was actually within 0.55 mm of.
      const body = els.filter(
        (t) =>
          t !== ac &&
          (t.rotation_deg || 0) === 0 &&
          /[\p{L}\p{N}]/u.test(String(t.text || "")),
      );
      if (body.length) {
        // Its outer edge sits on the text block's right margin. Seven of the
        // eight inserts land within 0.2 mm and three are exact; the eighth is a
        // short continuation page with no full-width text to align to, so the
        // check is skipped there rather than failed.
        const bodyRight = Math.max(...body.map((t) => t.bbox_mm[2]));
        const blockIsFullWidth = bodyRight >= px1 - INSERT_MARGIN_MM - 2;
        if (blockIsFullWidth) {
          const dx = ac.bbox_mm[2] - bodyRight;
          r.check(
            "the AC reference outer edge sits on the text block right margin",
            {
              value:
                "level with the right edge of the insert body text, ±" + AC_REF_TOL_MM + " mm",
              ...SRC.artwork(
                "this insert's own body text — the right edge of the text block, " +
                  "the vertical line every full-width line of copy ends on",
              ),
              source_note:
                "The SOP does not state this. It is how the artwork is consistently " +
                "drawn: 7 of the 7 inserts that have a full-width text block do it, " +
                "three of them exactly.",
            },
            {
              value:
                "AC reference ends at " +
                MM(ac.bbox_mm[2]) +
                " mm, the text block at " +
                MM(bodyRight) +
                " mm  (" +
                (dx >= 0 ? "+" : "") +
                MM(dx) +
                " mm)",
              measured_against:
                "the right edge of this insert's own body text, at " +
                MM(bodyRight) +
                " mm",
            },
            Math.abs(dx) <= AC_REF_TOL_MM,
          );
        } else {
          r.add(
            "the AC reference outer edge sits on the text block right margin",
            {
              value: "level with the right edge of the insert body text",
              ...SRC.artwork(
                "this insert's own body text — the right edge of the text block",
              ),
            },
            {
              value:
                "this page has no full-width text block (the copy ends at " +
                MM(bodyRight) +
                " mm, the inner line at " +
                MM(px1 - INSERT_MARGIN_MM) +
                " mm), so there is no margin to align to",
            },
            "not_applicable",
          );
        }
        const textEnds = Math.max(...body.map((t) => t.bbox_mm[3]));
        const startEdge = rot === 270 ? ac.bbox_mm[3] : ac.bbox_mm[1];
        const gap = startEdge - textEnds;
        r.check(
          "the AC reference starts level with the end of the body text",
          {
            value: "level with the last line of copy, ±1 mm",
            ...SRC.artwork(
              "this insert's own body text — the baseline of the last line of copy",
            ),
            source_note:
              "The SOP does not state this. It is how the artwork is consistently " +
              "drawn: 8 of 8 inserts in the corpus, all within 0.6 mm.",
          },
          {
            value:
              "starts at " +
              MM(startEdge) +
              " mm, the text ends at " +
              MM(textEnds) +
              " mm  (" +
              (gap >= 0 ? "+" : "") +
              MM(gap) +
              " mm)",
            rotation_deg: rot,
            measured_against:
              "the last line of this insert's own body text, ending at " +
              MM(textEnds) +
              " mm",
            note: "At 270° the reference reads bottom-to-top, so its lower edge is its start.",
          },
          Math.abs(gap) <= 1.0,
        );
      }
    }

    // ── 2.6.3 Composition bold, content unbold ───────────────────────────
    const compHead = els.find((t) =>
      /^\s*composici[oó]n\b/i.test(String(t.text || "")),
    );
    if (compHead)
      r.check(
        "the Composition heading is bold",
        {
          value: "bold",
          ...SRC.sop("2.6.3", "Composition (Bold) / Content (unbold)"),
        },
        {
          value: compHead.is_bold ? "bold" : "not bold",
          text: String(compHead.text || "")
            .trim()
            .slice(0, 50),
        },
        !!compHead.is_bold,
      );

    faces["Insert page " + (panel.grid_row + "." + panel.grid_col)] = {
      sop_face: "Insert (SOP 2.6)",
      panel: panel.grid_row + "." + panel.grid_col,
      size_mm: { width: MM(W), height: MM(H) },
      bbox_mm: bbox.map(MM),
      regions: {
        outer_line: {
          size_mm: { width: MM(W), height: MM(H) },
          bbox_mm: bbox.map(MM),
          sop: "SOP 2.6.2: the physical cut size",
        },
        inner_line: {
          size_mm: {
            width: MM(inner[2] - inner[0]),
            height: MM(inner[3] - inner[1]),
          },
          bbox_mm: inner.map(MM),
          sop: "SOP 2.6.2: 5 mm safety margin; no content may bleed into it",
        },
      },
      colours_used: colours,
      element_count: els.length,
      elements: [], // filled below, once the sections are known
      checks: [],
      verdict: "not_checked",
      _els: els,
      _bbox: bbox,
      _inner: inner,
    };
  }

  // ── structure: six sections, in order, across the whole insert ──────────
  // Page order matters: the whole-insert checks run on the LAST page, so the
  // earlier pages' spans lead. Appending them after this page's produced the
  // reading order "5, 6, 1, 2, 3, 4" and failed the section-order check on
  // leaflets whose sections are perfectly in order.
  const allSpans = [];
  const pageOfSpan = new Map();
  let pageIdx = 0;
  for (const sp of siblingPages || []) {
    for (const e of sp) pageOfSpan.set(e, pageIdx);
    allSpans.push(...sp);
    pageIdx++;
  }
  for (const key of Object.keys(faces)) {
    for (const e of faces[key]._els) pageOfSpan.set(e, pageIdx);
    allSpans.push(...faces[key]._els);
    pageIdx++;
  }
  const sections = findInsertSections(allSpans);
  // The extractor lists a page's text in block order, which is not the order
  // the eye reads: AC0000 listed "4. Posibles efectos adversos" (y 240 mm)
  // before "1." (y 77 mm) and "6." before "5." on page 2, and the order check
  // failed on a leaflet that is printed 1..6 top to bottom. Within each page
  // the headings are put in top-to-bottom order; page order is kept.
  const yOf = (s) => {
    const e = s.number_span || s.span;
    return e && e.bbox_mm ? e.bbox_mm[1] : 0;
  };
  const xOf = (s) => {
    const e = s.number_span || s.span;
    return e && e.bbox_mm ? e.bbox_mm[0] : 0;
  };
  sections.sort(
    (a, b) =>
      (pageOfSpan.get(a.span) || 0) - (pageOfSpan.get(b.span) || 0) ||
      yOf(a) - yOf(b) ||
      xOf(a) - xOf(b),
  );
  const nums = sections.map((s) => s.section);

  // An insert is ONE component across up to two pages, and the six sections run
  // across the break -- page 1 carries 1-3 and page 2 carries 4-6 on half these
  // products. Grading the structure per page reported "2 of 6 sections" on a
  // leaflet that has all six. The whole-component checks therefore run only
  // when this page can see the whole insert; otherwise they are deferred to the
  // page that can, and said to be deferred rather than failed.
  // True only on the page that can see the whole component. A first page has a
  // sibling too, so testing for one made both pages think they had the lot --
  // and page 1 then failed the address check for copy that is on page 2.
  const wholeInsertVisible = isLastInsertPage !== false;
  if (!wholeInsertVisible) {
    r.add(
      "the leaflet structure is graded across the whole insert",
      { value: "six numbered sections, in order", ...SRC.sop("2.6") },
      {
        value:
          "this page carries sections " +
          (nums.join(", ") || "none") +
          "; the insert continues on another page, where the structure is graded",
      },
      "not_applicable",
    );
  } else
    r.check(
      "the leaflet has all six numbered sections",
      {
        value: INSERT_SECTIONS.map((s) => s.n).join(", "),
        ...SRC.sop(
          "2.6",
          "the patient information leaflet structure, consistent across every product in the corpus",
        ),
      },
      {
        value: sections.length + " found: " + nums.join(", "),
        headings: sections.map(
          (s) => s.section + ". " + s.heading.slice(0, 54),
        ),
      },
      sections.length === 6 && INSERT_SECTIONS.every((x) => nums.includes(x.n)),
    );

  if (!wholeInsertVisible) {
    r.add(
      "the sections appear in order",
      { value: "1, 2, 3, 4, 5, 6", ...SRC.sop("2.6") },
      {
        value:
          "graded on the last page of this insert, where all six are visible",
      },
      "not_applicable",
    );
  } else {
    r.check(
      "the sections appear in order",
      { value: "1, 2, 3, 4, 5, 6", ...SRC.sop("2.6") },
      { value: nums.join(", ") },
      nums.every((n, i) => i === 0 || n > nums[i - 1]),
    );
  }

  const misnumbered = sections.filter(
    (s) => s.number_found != null && !s.number_matches_sop_order,
  );
  if (misnumbered.length)
    r.add(
      "each section carries its own number",
      { value: "the heading number matches its position", ...SRC.sop("2.6") },
      {
        value: misnumbered
          .map((s) => 'printed "' + s.number_found + '" for ' + s.sop)
          .join("; "),
      },
      "fail",
    );

  // ── 2.6.3 the address is at the end of the insert ───────────────────────
  const last = Object.values(faces)[Object.values(faces).length - 1];
  if (last && !wholeInsertVisible) {
    r.add(
      "the address is at the end of the insert",
      { value: "at the end", ...SRC.sop("2.6.3") },
      {
        value:
          "the insert continues on another page; the address is graded there",
      },
      "not_applicable",
    );
  } else if (last) {
    const addrs = last._els.filter((t) =>
      /fabricado\s+en|ExamplePharma\s+pharmaceuticals|ExamplePharma\s+llp/i.test(
        String(t.text || ""),
      ),
    );
    if (addrs.length) {
      const lowest = Math.max(...addrs.map((t) => t.bbox_mm[3]));
      const below = last._els.filter((t) => t.bbox_mm[1] > lowest + 1);
      r.check(
        "the address is at the end of the insert",
        {
          value: "at the end",
          ...SRC.sop("2.6.3", "always add address at end of the insert"),
        },
        {
          value: below.length
            ? below.length + " element(s) appear after the address"
            : "nothing follows the address",
          after: below.slice(0, 3).map((t) =>
            String(t.text || "")
              .trim()
              .slice(0, 40),
          ),
        },
        below.length === 0,
      );
    } else {
      r.add(
        "the address must appear at the end of the insert",
        { value: "Fabricado en la India por: ...", ...SRC.sop("2.6.3") },
        {
          value:
            "no manufacturer address found on the last page of this insert",
        },
        "fail",
      );
    }
  }

  // ── nest the elements, labelled by the section they fall in ─────────────
  const secByKey = new Map(sections.map((s) => [s.span, s]));
  for (const key of Object.keys(faces)) {
    const face = faces[key];
    const ordered = face._els.slice().sort((a, b) => {
      const ay = (a.bbox_mm[1] + a.bbox_mm[3]) / 2,
        by = (b.bbox_mm[1] + b.bbox_mm[3]) / 2;
      return Math.abs(ay - by) > 0.6 ? ay - by : a.bbox_mm[0] - b.bbox_mm[0];
    });
    let current = null;
    face.elements = ordered.map((t, i) => {
      const bb = t.bbox_mm;
      const hit = secByKey.get(t);
      if (hit) current = hit;
      const base = baselineOf({
        bbox: bb,
        size: t.font_size_pt,
        font: t.font_name,
      });
      const black = isBlackish(t.color_hex);
      return {
        order: i + 1,
        sop_element: hit
          ? "Section heading"
          : current
            ? "Section body"
            : "Preamble",
        section: current ? current.section : null,
        section_sop: current ? current.sop : null,
        text: String(t.text || "").trim(),
        size_mm: { width: MM(bb[2] - bb[0]), height: MM(bb[3] - bb[1]) },
        bbox_mm: bb.map(MM),
        ...(t.ink_bbox_mm ? { ink_bbox_mm: t.ink_bbox_mm.map(MM) } : {}),
        baseline_y_mm: base ? MM(base.y) : null,
        font: {
          name: t.font_name || null,
          size_pt: t.font_size_pt,
          bold: !!t.is_bold,
          italic: !!t.is_italic,
          colour: t.color_hex || null,
          colour_is_black: black ? black.ok : null,
        },
        rotation_deg: t.rotation_deg || 0,
        in_region: (() => {
          const ib = (t.alignment && t.alignment.visible_bbox_mm) || bb;
          return ib[0] >= face._inner[0] - INSERT_TOL.margin_mm &&
            ib[1] >= face._inner[1] - INSERT_TOL.margin_mm &&
            ib[2] <= face._inner[2] + INSERT_TOL.margin_mm &&
            ib[3] <= face._inner[3] + INSERT_TOL.margin_mm
            ? "inner_line"
            : "bleeds into margin";
        })(),
        position_mm: { from_insert: edgeDistances(bb, face._bbox) },
      };
    });
    face.checks = [
      {
        area: "SOP 2.6 insert layout",
        verdict: r.verdict(),
        evidence_summary: r.summary(),
        evidence: r.evidence,
      },
    ];
    face.verdict = r.verdict();
    delete face._els;
    delete face._bbox;
    delete face._inner;
  }

  return {
    component_type: componentType,
    sop_section: "2.6",
    sop_layout: "Insert",
    declared_size_mm: declared.text,
    sections_found: sections.map((s) => ({
      section: s.section,
      sop: s.sop,
      heading: s.heading,
      number_printed: s.number_found,
      number_and_heading_split: s.number_and_heading_split,
    })),
    face_count: Object.keys(faces).length,
    faces,
    face_index: buildFaceIndex(faces),
    overall_status: r.verdict(),
  };
}

// ── Label (SOP 2.4) ─────────────────────────────────────────────────────────
//
// Three variants, and they are structurally distinguishable, so the right one
// is chosen from the drawing rather than assumed:
//
//   2.4.1  HDPE/PET Bottle and Vial   THREE columns of 33.33% each. Columns 1
//                                     and 3 are white; the 70/30 white-blue
//                                     split applies to COLUMN 2 ONLY.
//   2.4.2  Ampoule                    two columns of ~50%; the 70/30 split
//                                     applies to the WHOLE label.
//   2.4.3  Infusion                   as 2.4.2, but "Container Volume" sits
//                                     below the trade name where the ampoule
//                                     has "NOS Unit".
//
// So a blue band spanning the middle third is 2.4.1, and one spanning the full
// width is 2.4.2 or 2.4.3. All six labels in the corpus are 2.4.1 and the
// geometry is exact on every one: the band runs 33%..67% horizontally and
// 70%..100% vertically, holding across a 6x size range from 70x30 to 180x75 mm.
// No ampoule or infusion artwork exists to test the other two against, so they
// are reported as not checked rather than guessed at.
// Owner ruling 2026-11-02: AC reference alignment checks use 1.5 mm; 0.5 mm failed
// artworks whose AC reference is drawn consistently but not to the 0.1 mm.
const AC_REF_TOL_MM = 1.5;

const LABEL_TOL = {
  column_pct: 3.0, // the 33.33% column split, in percentage points
  split_pct: 3.0, // the 70/30 white-blue split within column 2
  centre_mm: 0.5,
  gap_mm: 0.5,
};

const LABEL_COL1 = [
  { key: "composition", re: /composici[oó]n/i, required: true },
  {
    key: "route",
    re: /v[ií]a\s+de\s+administraci|^\s*para\s+uso\b/i,
    required: true,
  },
  {
    key: "storage",
    re: /almacenamiento|conservar\s+en\s+un\s+lugar/i,
    required: true,
  },
  {
    key: "pediatric_warning",
    re: /fuera\s+del\s+alcance\s+de\s+los\s+ni[nñ]os/i,
    required: true,
  },
  {
    key: "additional_info",
    re: /para\s+informaci[oó]n\s+adicional|ver\s+inserto|forma\s+de\s+preparaci/i,
  },
  { key: "prescription_note", re: /venta\s+bajo\s+prescripci|venta\s+libre/i },
  { key: "ac_reference", re: /\bAC\s?\d{3,}\s?V\.?\d/i },
];
const LABEL_COL3 = [
  {
    key: "manufacturing",
    re: /c[oó]digo\s*:|lote\s*no|fecha\s*fab|vence\s*:/i,
    required: true,
  },
  {
    key: "registration",
    re: /registro\s+sanitario|guatemala|honduras|el\s+salvador|nicaragua|rep\.?\s*dom|panama|costa\s+rica/i,
    required: true,
  },
  {
    key: "address",
    re: /fabricado\s+en|ExamplePharma\s+pharmaceuticals|ExamplePharma\s+llp/i,
    required: true,
  },
];

function auditLabel(artwork, header, componentType, webhook) {
  const panels = [];
  for (const c of (artwork && artwork.components) || [])
    for (const p of c.panels || []) if (p.bbox_mm) panels.push(p);
  if (!panels.length) return null;
  const panel = panels.sort(
    (a, b) => (b.text_span_count || 0) - (a.text_span_count || 0),
  )[0];

  const [px0, py0, px1, py1] = panel.bbox_mm;
  const W = px1 - px0,
    H = py1 - py0;
  const els = (panel.text_elements || []).filter((t) => t.bbox_mm);

  // A barcode is dozens of hairline rectangles; they are not structure.
  const boxes = (panel.inner_boxes_mm || []).filter((b) => b[2] - b[0] > 2);
  const bars = (panel.inner_boxes_mm || []).length - boxes.length;

  // The blue portion is the widest full-height-of-its-region band low on the
  // label. Its horizontal span decides the variant.
  const band = boxes
    .map((b) => ({
      b,
      w: b[2] - b[0],
      h: b[3] - b[1],
      x0pct: (100 * (b[0] - px0)) / W,
      x1pct: (100 * (b[2] - px0)) / W,
      y0pct: (100 * (b[1] - py0)) / H,
      y1pct: (100 * (b[3] - py0)) / H,
    }))
    .filter((x) => x.y1pct > 95 && x.y0pct > 50) // sits on the bottom edge
    .sort((a, b) => b.w * b.h - a.w * a.h)[0];

  const midThird =
    band &&
    Math.abs(band.x0pct - 33.33) <= 8 &&
    Math.abs(band.x1pct - 66.67) <= 8;
  const fullWidth = band && band.x0pct < 8 && band.x1pct > 92;
  const variant = midThird
    ? {
        section: "2.4.1",
        label: "Label of HDPE/PET Bottle and Vial",
        columns: 3,
      }
    : fullWidth
      ? {
          section: "2.4.2 or 2.4.3",
          label: "Label of Ampoule or Infusion",
          columns: 2,
        }
      : { section: null, label: "unrecognised label layout", columns: null };

  const r = evidenceRecorder();

  if (variant.columns !== 3) {
    r.add(
      "the label layout matches one of the SOP 2.4 variants",
      {
        value: "SOP 2.4.1 three columns, or 2.4.2 / 2.4.3 two columns",
        ...SRC.sop("2.4"),
      },
      {
        value: band
          ? "a bottom band spanning " +
            band.x0pct.toFixed(0) +
            "%.." +
            band.x1pct.toFixed(0) +
            "% of the width" +
            (fullWidth ? " \\u2014 this is the 2.4.2 / 2.4.3 shape" : "")
          : "no bottom colour band was found",
        note: fullWidth
          ? "A full-width band is an Ampoule (2.4.2) or Infusion (2.4.3) label. Neither exists in " +
            "the reference corpus, so no auditor has been written for them and nothing is asserted."
          : "The band does not match either the three-column or the two-column shape.",
      },
      "not_checked",
    );
    return {
      component_type: componentType,
      sop_section: variant.section,
      sop_layout: variant.label,
      face_count: 0,
      faces: {},
      overall_status: "not_checked",
      note: "SOP 2.4 governs this label, but only the three-column 2.4.1 layout has an auditor.",
    };
  }

  // ── 2.4.1: three columns of 33.33% ───────────────────────────────────────
  const cuts = [px0 + W / 3, px0 + (2 * W) / 3];
  const colBoxOf = (n) => [
    n === 1 ? px0 : cuts[n - 2],
    py0,
    n === 3 ? px1 : cuts[n - 1],
    py1,
  ];
  const colOf = (bb) => {
    const cx = (bb[0] + bb[2]) / 2;
    return cx < cuts[0] ? 1 : cx < cuts[1] ? 2 : 3;
  };

  r.check(
    "the blue portion occupies the middle third of the label",
    {
      value: "column 2, 33.33%..66.67% of the width",
      ...SRC.sop(
        "2.4.1",
        "the label is divided into three portions of 33.33%; only column 2 carries the blue",
      ),
    },
    {
      value:
        band.x0pct.toFixed(1) +
        "%.." +
        band.x1pct.toFixed(1) +
        "% (" +
        MM(band.w) +
        " mm of " +
        MM(W) +
        " mm)",
      measured_against: "the full label width, " + MM(W) + " mm",
    },
    Math.abs(band.x0pct - 33.33) <= LABEL_TOL.column_pct &&
      Math.abs(band.x1pct - 66.67) <= LABEL_TOL.column_pct,
  );

  const bluePct = band.y1pct - band.y0pct;
  r.check(
    "column 2 is 70% white above and 30% blue below",
    { value: "30% blue", ...SRC.sop("2.4.1") },
    {
      value:
        bluePct.toFixed(1) + "% (" + MM(band.h) + " mm of " + MM(H) + " mm)",
      measured_against: "the full label height, " + MM(H) + " mm",
    },
    Math.abs(bluePct - 30) <= LABEL_TOL.split_pct,
  );

  // ── column 2: trade name, unit, route ───────────────────────────────────
  const col2 = els.filter((t) => colOf(t.bbox_mm) === 2);
  const whiteBottom = band.b[1];
  // The trade name is centred on the column the label is drawn with: the blue portion's own span (the check above accepts
  // it at 31.8%..66.5%), not the theoretical third, which can sit a millimetre away from where the column is drawn.
  const c2centre = band && band.b ? (band.b[0] + band.b[2]) / 2 : (cuts[0] + cuts[1]) / 2;
  const sizes = col2.map((t) => t.font_size_pt || 0).filter((n) => n > 0);
  const maxSize = Math.max(0, ...sizes);
  const tradeName = col2.filter(
    (t) => Math.abs((t.font_size_pt || 0) - maxSize) < 0.2,
  );

  if (tradeName.length) {
    const x0 = Math.min(...tradeName.map((t) => t.bbox_mm[0]));
    const x1 = Math.max(...tradeName.map((t) => t.bbox_mm[2]));
    const off = (x0 + x1) / 2 - c2centre;
    r.check(
      "the trade name is centre-aligned in column 2",
      {
        value: "centred, \\u00b1" + LABEL_TOL.centre_mm + " mm",
        ...SRC.sop("2.4.1"),
      },
      {
        value: (off >= 0 ? "+" : "") + MM(off) + " mm from centre",
        text: tradeName
          .map((t) => String(t.text || "").trim())
          .join(" | ")
          .slice(0, 60),
        measured_against:
          "column 2, spanning " +
          MM(cuts[0]) +
          ".." +
          MM(cuts[1]) +
          " mm, centre " +
          MM(c2centre) +
          " mm",
      },
      Math.abs(off) <= LABEL_TOL.centre_mm,
    );

    // "horizontally aligned with the Composition (Col 1) and Batch Coding (Col 3)"
    const comp = els.filter(
      (t) =>
        colOf(t.bbox_mm) === 1 && /composici[oó]n/i.test(String(t.text || "")),
    )[0];
    const batch = els.filter(
      (t) =>
        colOf(t.bbox_mm) === 3 && /c[oó]digo\s*:/i.test(String(t.text || "")),
    )[0];
    const tnY = Math.min(...tradeName.map((t) => t.bbox_mm[1]));
    if (comp || batch) {
      const refs = [
        comp && { n: "the Composition in column 1", y: comp.bbox_mm[1] },
        batch && { n: "the Batch Coding in column 3", y: batch.bbox_mm[1] },
      ].filter(Boolean);
      const worst = refs
        .map((x) => Math.abs(tnY - x.y))
        .sort((a, b) => b - a)[0];
      // SOP 2.4.1: "Center-aligned and it must be horizontally aligned with the
      // Composition (Col 1) and Batch Coding (Col 3)."
      //
      // That sentence makes two claims, and they do not have the same answer,
      // so they are checked separately rather than as one vague rule.
      //
      // 1. Columns 1 and 3 start level with each other. TRUE, and precisely so:
      //    0.05-0.12 mm apart on five of the six labels. Worth checking.
      //
      // 2. The trade name is level with them. FALSE on all six. It sits BELOW
      //    both by an amount that scales with its own type size -- 2.1 mm where
      //    it is 7pt, 8.6 mm where it is 16pt -- because it is display type set
      //    at twice the body size. Four readings were tested against the
      //    corpus (top edges, baselines, block centres, and the trade-name
      //    centre against the column tops) and the block-centre reading was
      //    worse than the top-edge one, not better.
      //
      //    So either the phrase means something other than "level with", or
      //    every label departs from it in the same proportional way. Reported
      //    with the measurements rather than failed on a reading I cannot
      //    confirm.
      // Column 1's Composition sits inside a drawn cell with padding, while
      // column 3's Batch Coding is free-positioned copy. Comparing the two
      // TEXT tops measures the cell padding, not the alignment: 1.11 mm apart
      // on #####, where the cell border and the column 3 copy are 0.07 mm
      // apart. What the designers lined up is the drawn cell against the copy,
      // so that is what is measured.
      const col1Frame = boxes
        .filter((b) => (b[0] + b[2]) / 2 < cuts[0])
        .sort((a, b) => b[3] - b[1] - (a[3] - a[1]))[0];
      const colTops = [];
      if (col1Frame)
        colTops.push({
          n: "the Composition cell in column 1",
          y: col1Frame[1],
        });
      else if (comp)
        colTops.push({ n: "the Composition in column 1", y: comp.bbox_mm[1] });
      if (batch)
        colTops.push({
          n: "the Batch Coding in column 3",
          y: batch.bbox_mm[1],
        });

      if (colTops.length === 2) {
        const apart = Math.abs(colTops[0].y - colTops[1].y);
        r.check(
          "columns 1 and 3 start level with each other",
          {
            value: "the same top edge, \u00b10.5 mm",
            ...SRC.sop(
              "2.4.1",
              "the trade name must be horizontally aligned with both, " +
                "which requires the two of them to be level to begin with",
            ),
          },
          {
            value:
              colTops[0].n +
              " at " +
              MM(colTops[0].y) +
              " mm, " +
              colTops[1].n +
              " at " +
              MM(colTops[1].y) +
              " mm  (" +
              MM(apart) +
              " mm apart)",
            measured_against: "each other",
          },
          apart <= 0.5,
        );
      }

      const tnBase = baselineOf({
        bbox: tradeName[0].bbox_mm,
        size: tradeName[0].font_size_pt,
        font: tradeName[0].font_name,
      });
      r.add(
        "the trade name is level with the Composition and the Batch Coding",
        { value: "level with column 1 and column 3", ...SRC.sop("2.4.1") },
        {
          value:
            "trade name top " +
            MM(tnY) +
            " mm" +
            (tnBase ? ", baseline " + MM(tnBase.y) + " mm" : "") +
            " (" +
            tradeName[0].font_size_pt +
            "pt); " +
            refs.map((x) => x.n + " top " + MM(x.y) + " mm").join("; ") +
            "  (sits " +
            MM(worst) +
            " mm lower)",
          measured_against: refs.map((x) => x.n).join(" and "),
          note:
            "The trade name sits below both on all six labels, by an amount that scales " +
            "with its type size. Top edges, baselines and block centres were all tested; " +
            "none aligns. Reported for a decision rather than failed.",
        },
        worst <= 1.0 ? "pass" : "needs_review",
      );
    }
  } else {
    r.add(
      "the trade name must appear in column 2",
      { value: "present and centre-aligned", ...SRC.sop("2.4.1") },
      { value: "no text found in column 2" },
      "fail",
    );
  }

  const route = col2.find((t) =>
    /^\s*para\s+uso\b|v[ií]a\s+de\s+administraci/i.test(String(t.text || "")),
  );
  if (route) {
    const base = baselineOf({
      bbox: route.bbox_mm,
      size: route.font_size_pt,
      font: route.font_name,
    });
    const gap = whiteBottom - (base ? base.y : route.bbox_mm[3]);
    r.check(
      "the route of administration sits 1 mm above the blue portion",
      {
        value:
          "1 mm (the SOP states the distance; the \\u00b1" +
          LABEL_TOL.gap_mm +
          " mm drawing tolerance is ours)",
        ...SRC.sop("2.4.1"),
      },
      {
        value: MM(gap) + " mm",
        text: String(route.text || "").trim(),
        measured_against:
          "the top edge of the blue portion, at " + MM(whiteBottom) + " mm",
        note: "Measured from the text baseline, not the em box.",
      },
      Math.abs(gap - 1) <= LABEL_TOL.gap_mm,
    );
  }

  // ── the logo in the blue portion ────────────────────────────────────────
  const logo = boxes
    .map((b) => ({ b, w: b[2] - b[0], h: b[3] - b[1] }))
    .filter(
      (x) =>
        x.b !== band.b &&
        x.b[1] >= band.b[1] - 0.5 &&
        x.b[2] <= band.b[2] + 0.5 &&
        x.b[0] >= band.b[0] - 0.5,
    )
    .sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (logo) {
    const pct = (100 * logo.w) / band.w;
    r.check(
      "the ExamplePharma logo is no wider than 30% of the blue portion",
      { value: "NMT 30% of the portion width", ...SRC.sop("2.4.1") },
      {
        value:
          pct.toFixed(1) + "% (" + MM(logo.w) + " mm of " + MM(band.w) + " mm)",
        measured_against:
          "the blue portion of column 2, " + MM(band.w) + " mm wide",
      },
      +pct.toFixed(1) <= 30, // owner 2026-11-20: no tolerance, the logo must be 30% or less
    );
    const ratio = logo.h > 0 ? logo.w / logo.h : null;
    r.check(
      "the logo keeps its 15 : 3.5 proportions",
      { value: "15 : 3.5 (4.286 : 1)", ...SRC.sop("1.1.8") },
      {
        value:
          ratio == null
            ? "not measurable"
            : ratio.toFixed(3) +
              " : 1  (" +
              MM(logo.w) +
              " \\u00d7 " +
              MM(logo.h) +
              " mm)",
      },
      ratio != null && Math.abs(ratio - 15 / 3.5) <= 0.15,
    );
  }

  // ── column 1: a cell stack, audited cell by cell ────────────────────────
  //
  // Column 1 is drawn the same way as a carton's Face 2 -- an outer frame with
  // horizontal rules inside it -- so the same machinery reads it. On ##### that
  // is a 48 x 65.3 mm frame plus five rules, which bound seven cells: the top
  // and bottom cells are delimited by the frame edge and the nearest rule, so
  // they have no box of their own and a naive box count misses them.
  //
  // Auditing it as a stack rather than by regex over the whole column means
  // each cell is named, ordered and checked individually, exactly as the carton
  // is. Whole-column matching could not tell "the composition is present" from
  // "the composition is present in the right cell, in the right order".
  const col1Box = colBoxOf(1);
  const col1Boxes = boxes.filter((b) => (b[0] + b[2]) / 2 < cuts[0]);
  const col1Els = els.filter((t) => colOf(t.bbox_mm) === 1);
  const warningRows =
    typeof sopWarningsFor === "function" ? sopWarningsFor(componentType) : [];
  let col1Audit = null;
  if (col1Els.length) {
    // A pseudo-panel, so auditFace2 can walk it: it understands nested frames
    // and sorts each cell's spans into reading order.
    col1Audit = auditFace2(
      {
        grid_row: panel.grid_row,
        grid_col: panel.grid_col,
        bbox_mm: col1Box,
        inner_boxes_mm: col1Boxes,
        text_elements: col1Els,
      },
      warningRows,
    );

    for (const el of col1Audit.required_elements_missing)
      r.add(
        'SOP 2.4.1 requires "' + el + '" in column 1',
        { value: el, ...SRC.sop("2.4.1") },
        {
          value: "no cell in column 1 carries it",
          measured_against: "column 1",
        },
        "fail",
      );

    for (const c of col1Audit.cells) {
      if (c.sop_element === "unrecognised") {
        r.add(
          "every cell in column 1 should correspond to an SOP element",
          {
            value: "one of the SOP 2.4.1 column 1 elements",
            ...SRC.sop("2.4.1"),
          },
          {
            value: c.text ? c.text.slice(0, 110) : "(empty cell)",
            cell: c.cell,
            size_mm: c.width_mm + " x " + c.height_mm,
            measured_against: "column 1, cell " + c.cell,
          },
          c.text ? "needs_review" : "not_applicable",
        );
        continue;
      }
      r.add(
        "column 1 cell " + c.cell + ' carries "' + c.sop_element + '"',
        { value: c.sop_element, ...SRC.sop("2.4.1") },
        {
          value: c.text.slice(0, 130),
          cell: c.cell,
          matched_by: c.matched_by,
          size_mm: c.width_mm + " x " + c.height_mm,
          measured_against: "column 1, cell " + c.cell,
        },
        "pass",
      );
    }
    // Always emitted, not just on failure -- see the note at the equivalent
    // carton Face 2 check.
    r.check(
      "the column 1 cells follow the order the SOP lists them in",
      { value: col1Audit.order_per_sop.join(" > "), ...SRC.sop("2.4.1") },
      {
        value: col1Audit.order_as_drawn.join(" > "),
        measured_against: "column 1",
      },
      col1Audit.order_matches_sop,
    );

    // The AC reference sits below the cell stack, between it and the label edge.
    const acEl = col1Els.find((t) =>
      /\bAC\s?\d{3,}\s?V\.?\d/i.test(String(t.text || "")),
    );
    if (acEl) {
      const stackBottom = col1Boxes.length
        ? Math.max(...col1Boxes.map((b) => b[3]))
        : null;
      const cx = (acEl.bbox_mm[0] + acEl.bbox_mm[2]) / 2;
      const c1centre = (col1Box[0] + col1Box[2]) / 2;
      r.check(
        "the AC reference is centre-aligned in column 1",
        {
          value: "centred, \u00b1" + AC_REF_TOL_MM + " mm",
          ...SRC.sop(
            "2.4.1",
            "AC Reference and Version Number must be center-aligned of column 1",
          ),
        },
        {
          value: MM(cx - c1centre) + " mm from centre",
          text: String(acEl.text || "").trim(),
          measured_against:
            "column 1, spanning " +
            MM(col1Box[0]) +
            ".." +
            MM(col1Box[2]) +
            " mm, centre " +
            MM(c1centre) +
            " mm",
        },
        Math.abs(cx - c1centre) <= AC_REF_TOL_MM,
      );
      if (stackBottom != null)
        r.add(
          "the AC reference sits below the column 1 cell stack",
          {
            value: "below the cells, in the gap before the label edge",
            ...SRC.artwork(
              "the column 1 cell stack, which ends at " +
                MM(stackBottom) +
                " mm",
            ),
            source_note:
              "The SOP places it in column 1 but does not say where; every label in " +
              "the corpus puts it in the gap below the cells.",
          },
          {
            value:
              "AC reference top at " +
              MM(acEl.bbox_mm[1]) +
              " mm, the cell stack ends at " +
              MM(stackBottom) +
              " mm",
            measured_against: "the bottom of the column 1 cell stack",
          },
          acEl.bbox_mm[1] >= stackBottom - 0.5 ? "pass" : "needs_review",
        );
    } else {
      r.add(
        "column 1 must carry the AC reference and version number",
        { value: "present, centre-aligned in column 1", ...SRC.sop("2.4.1") },
        { value: "not found in column 1" },
        "fail",
      );
    }
  }

  // ── column 3: manufacturing, registration, barcode, logo, address ───────
  const col3Els = els.filter((t) => colOf(t.bbox_mm) === 3);
  const t3 = col3Els.map((t) => String(t.text || "")).join(" ");
  for (const spec of LABEL_COL3) {
    const hits = col3Els.filter((t) => spec.re.test(String(t.text || "")));
    r.add(
      "column 3 " +
        (hits.length ? "carries" : "must carry") +
        ' "' +
        spec.key.replace(/_/g, " ") +
        '"',
      { value: "present in column 3", ...SRC.sop("2.4.1") },
      {
        value: hits.length
          ? hits.length +
            " line(s), first at " +
            MM(hits[0].bbox_mm[1]) +
            " mm: " +
            JSON.stringify(
              String(hits[0].text || "")
                .trim()
                .slice(0, 44),
            )
          : "not found in column 3",
        measured_against:
          "column 3, spanning " + MM(cuts[1]) + ".." + MM(px1) + " mm",
      },
      hits.length ? "pass" : spec.required ? "fail" : "not_applicable",
    );
  }

  // SOP 2.4.1 lists these in order down column 3.
  const c3order = [
    "manufacturing",
    "registration",
    "barcode",
    "logo",
    "address",
  ];
  const c3seen = [];
  for (const spec of LABEL_COL3) {
    const hits = col3Els.filter((t) => spec.re.test(String(t.text || "")));
    if (hits.length)
      c3seen.push({
        key: spec.key,
        y: Math.min(...hits.map((t) => t.bbox_mm[1])),
      });
  }
  if (c3seen.length > 1) {
    const drawn = c3seen
      .slice()
      .sort((a, b) => a.y - b.y)
      .map((x) => x.key);
    const want = c3order.filter((k) => drawn.includes(k));
    r.check(
      "the column 3 elements run in the order the SOP lists them",
      { value: want.join(" > "), ...SRC.sop("2.4.1") },
      {
        value: drawn.join(" > "),
        measured_against: "the vertical position of each element in column 3",
      },
      JSON.stringify(drawn) === JSON.stringify(want),
    );
  }

  // ── the barcode: no rectangular dotted box ──────────────────────────────
  // A small EAN-13 has hairline bars the box filter above does not count, but the extractor decodes it: a decoded
  // barcode whose centre lies in column 3 is the barcode.
  const decodedInCol3 = PAGE_DECODED_BARCODES.filter((bc) => {
    const bb = bc && bc.bbox_mm;
    if (!bb) return false;
    const cx = (bb[0] + bb[2]) / 2,
      cy = (bb[1] + bb[3]) / 2;
    return cx >= cuts[1] - 1 && cx <= px1 + 1 && cy >= py0 - 1 && cy <= py1 + 1;
  });
  r.add(
    "the barcode is present in column 3",
    { value: "present, without a rectangular dotted box", ...SRC.sop("2.4.1") },
    {
      value: decodedInCol3.length
        ? "a decoded " + (decodedInCol3[0].symbology || "barcode") + " " + (decodedInCol3[0].value || "") + " in column 3"
        : bars
          ? bars + " barcode bars drawn"
          : "no barcode bars found",
      measured_against: "the hairline rectangles that make up the bar pattern",
      note:
        "Whether a dotted box surrounds it is not distinguishable from the extract, " +
        "which records rectangles without their stroke style.",
    },
    bars > 10 || decodedInCol3.length ? "pass" : "fail",
  );

  // ── the structured face ─────────────────────────────────────────────────
  const faces = {};
  for (const n of [1, 2, 3]) {
    const cb = colBoxOf(n);
    const mine = els
      .filter((t) => colOf(t.bbox_mm) === n)
      .sort((a, b) => {
        const ay = (a.bbox_mm[1] + a.bbox_mm[3]) / 2,
          by = (b.bbox_mm[1] + b.bbox_mm[3]) / 2;
        return Math.abs(ay - by) > 0.6 ? ay - by : a.bbox_mm[0] - b.bbox_mm[0];
      });
    faces["Column " + n] = {
      sop_face: "Column " + n + " (SOP 2.4.1, 33.33% of the label)",
      panel: panel.grid_row + "." + panel.grid_col,
      size_mm: { width: MM(cb[2] - cb[0]), height: MM(cb[3] - cb[1]) },
      bbox_mm: cb.map(MM),
      share_pct: Number(((100 * (cb[2] - cb[0])) / W).toFixed(1)),
      regions:
        n === 2
          ? {
              blue_portion: {
                share_pct: Number(bluePct.toFixed(1)),
                size_mm: { width: MM(band.w), height: MM(band.h) },
                bbox_mm: band.b.map(MM),
                sop: "SOP 2.4.1: 30% blue portion",
              },
              white_portion: {
                share_pct: Number((100 - bluePct).toFixed(1)),
                bbox_mm: [cb[0], cb[1], cb[2], band.b[1]].map(MM),
                sop: "SOP 2.4.1: 70% white portion",
              },
            }
          : {
              white_background: {
                bbox_mm: cb.map(MM),
                sop: "SOP 2.4.1: only white background",
              },
            },
      element_count: mine.length,
      elements: mine.map((t, i) => {
        const bb = t.bbox_mm;
        const base = baselineOf({
          bbox: bb,
          size: t.font_size_pt,
          font: t.font_name,
        });
        return {
          order: i + 1,
          sop_element: labelElement(String(t.text || ""), {
            isLargest:
              n === 2 && Math.abs((t.font_size_pt || 0) - maxSize) < 0.2,
            hasSizeVariation: true,
            largestIndex: 0,
          }),
          ...(n === 2 && Math.abs((t.font_size_pt || 0) - maxSize) < 0.2
            ? {
                block_line: tradeName.indexOf(t) + 1,
                block_lines: tradeName.length,
              }
            : {}),
          text: String(t.text || "").trim(),
          size_mm: { width: MM(bb[2] - bb[0]), height: MM(bb[3] - bb[1]) },
          bbox_mm: bb.map(MM),
          ...(t.ink_bbox_mm ? { ink_bbox_mm: t.ink_bbox_mm.map(MM) } : {}),
          baseline_y_mm: base ? MM(base.y) : null,
          font: {
            name: t.font_name || null,
            size_pt: t.font_size_pt,
            bold: !!t.is_bold,
            italic: !!t.is_italic,
            colour: t.color_hex || null,
          },
          rotation_deg: t.rotation_deg || 0,
          in_region:
            n === 2 && bb[1] >= band.b[1] - 0.5
              ? "blue_portion"
              : n === 2
                ? "white_portion"
                : "white_background",
          position_mm: {
            from_column: edgeDistances(bb, cb),
            from_label: edgeDistances(bb, panel.bbox_mm),
          },
        };
      }),
      // The evidence is one set for the whole label; it is attached to column 2
      // so it is not repeated three times, and the other columns record that.
      checks:
        n === 2
          ? [
              {
                area: "SOP 2.4.1 label layout",
                verdict: r.verdict(),
                evidence_summary: r.summary(),
                evidence: r.evidence,
              },
            ]
          : [],
      cells: n === 1 && col1Audit ? col1Audit.cells : undefined,
      verdict: r.verdict(),
      verdict_note:
        n === 2
          ? undefined
          : "Checks for every column are listed together under Column 2.",
    };
  }

  return {
    component_type: componentType,
    sop_section: "2.4.1",
    sop_layout: "Label of HDPE/PET Bottle and Vial",
    declared_size_mm: (() => {
      const p = (header && (header.pairs || [])).find(
        (x) => x.canonical === "dimension",
      );
      return p && p.value ? String(p.value.text) : null;
    })(),
    label_size_mm: { width: MM(W), height: MM(H) },
    column_count: 3,
    barcode_bars: bars,
    face_count: 3,
    faces,
    face_index: buildFaceIndex(faces),
    overall_status: r.verdict(),
  };
}

// Entry point. Returns null where no auditor exists yet, so the caller can say
// so rather than reporting a component as compliant by omission.
function auditComponentLayout(artwork, header, componentType, webhook) {
  const pick = pickAuditor(componentType);
  if (!pick) {
    const inv = inventoryComponent(
      artwork,
      header,
      componentType,
      null,
      "No component type was readable from the header, so no SOP layout applies. " +
        "The panels and elements are listed so the page is still accounted for.",
    );
    inv.overall_status = "no_reference_data";
    return inv;
  }
  if (!pick.fn)
    return inventoryComponent(
      artwork,
      header,
      componentType,
      pick.sop,
      "SOP " +
        (pick.sop || "(no section)") +
        " governs this component type, but its layout " +
        "auditor is not built yet. Every panel and element is listed below so nothing is " +
        "unaccounted for; none of it is graded. The query rules still apply." +
        (pick.note ? " " + pick.note : ""),
    );
  if (pick.fn === "auditCarton")
    return auditCarton(artwork, header, componentType, webhook);
  if (pick.fn === "auditLabel") {
    const out = auditLabel(artwork, header, componentType, webhook);
    if (out) return out;
    return {
      component_type: componentType,
      sop_section: "2.4",
      checks: [],
      overall_status: "no_reference_data",
      note: "No label panel was found on this page.",
    };
  }
  if (pick.fn === "auditInsert") {
    // An insert is one component across up to two pages, so the other page's
    // spans are passed in -- a section or the address can sit on either.
    const out = auditInsert(
      artwork,
      header,
      componentType,
      webhook,
      SIBLING_SPANS,
      IS_LAST_PAGE_OF_COMPONENT,
    );
    if (out) return out;
    return {
      component_type: componentType,
      sop_section: "2.6",
      checks: [],
      overall_status: "no_reference_data",
      note: "No insert panel was found on this page.",
    };
  }
  if (pick.fn === "auditFoil") {
    const out = auditFoil(artwork, header, componentType, webhook);
    if (out) return out;
    return {
      component_type: componentType,
      sop_section: "2.5",
      checks: [],
      overall_status: "no_reference_data",
      note: "No printed foil track was found on this page.",
    };
  }
  return null;
}

function checkPage(
  artwork,
  header,
  specs,
  webhookBody,
  componentType,
  OUTLINED_PAGE,
  rawPage,
) {
  PANEL_FACE_INFERRED = false;
  PAGE_DECODED_BARCODES = rawPage && Array.isArray(rawPage.barcodes) ? rawPage.barcodes : [];
  buildPanelIndex(artwork);
  const els = elementsOf(artwork);
  const blocks = blocksOf(artwork);
  if (!els.length) {
    if (OUTLINED_PAGE)
      return {
        component_results: [],
        overall_status: "not_checked",
        unreadable_body: true,
        unreadable_reason: "outlined",
        unreadable_evidence: {
          image_count: ((rawPage || {}).images || []).length,
          path_count: ((rawPage || {}).paths || []).length,
        },
        note:
          "REJECTED FOR REVIEW - this page has no text layer. Every character has been converted to " +
          "outlines, so the page carries zero fonts and nothing can be read from it. This IS a component " +
          "and its rules DO apply; none of them could be checked. " +
          "Artwork must be supplied with live text, not as outlines or images. OCR is not a substitute: " +
          "it can guess at the words but not at where they sit, and every rule here is about position and " +
          "size - which face a statement is on, how far it is from the blue band, what point size it is set " +
          "in. Font size in particular can never be recovered, because the font data does not exist in an " +
          "outlined file. Ask for a re-export with live text.",
      };
    // A component whose HEADER is live text but whose BODY is not.
    //
    // The branch above catches a page with no fonts at all. This one catches the
    // commoner and more dangerous case: the header table is exported as text, so
    // the page looks readable and is classified as a component, while every word
    // BELOW it has been converted to curves. Metformin ##### arrived this way on
    // three of its four components -- Outer Carton, Insert 1 and Insert 2 had
    // 190, 731 and 543 vector paths and zero readable characters.
    //
    // Reporting that as "not applicable" was actively misleading: it reads as
    // "these rules do not apply to this component", when the truth is that they
    // all apply and not one of them could be run. On that artwork it made 3 of 4
    // components silently vanish from the report while the summary still said
    // FAIL with a defect count -- a count drawn entirely from the one component
    // that happened to be exported properly.
    // WHY is it unreadable? The answer decides what to ask the supplier for.
    // 2026-11-25 (AC0000, page 5 = "10 ml Vial" supplier drawing): a page with NO header
    // table and no component type is a reference drawing, not a component whose body
    // failed to export. Reporting it as "unreadable" raised the "could not be audited /
    // a low defect count does not mean clean" banner on a perfectly good artwork.
    const hasHeaderTable =
      header && Array.isArray(header.pairs) && header.pairs.length > 0;
    if (!componentType && !hasHeaderTable)
      return {
        component_results: [],
        overall_status: "not_applicable",
        reference_only: true,
        note:
          "Reference page (no header table, no readable component text): a supplier drawing or " +
          "similar. No component rules apply, and it is not counted as an unreadable component.",
      };
    const rp = rawPage || {};
    const pathCount = (rp.paths || []).length;
    const imageCount = (rp.images || []).length;
    const rasterised = imageCount > 0 && pathCount < imageCount * 10;
    const evidence =
      pathCount || imageCount
        ? " (" + (imageCount ? imageCount + " image(s)" : "")
          + (imageCount && pathCount ? " and " : "")
          + (pathCount ? pathCount + " vector path(s)" : "")
          + ", zero readable characters below the header)"
        : "";
    return {
      component_results: [],
      overall_status: "not_checked",
      unreadable_body: true,
      unreadable_reason: rasterised ? "rasterised" : "outlined",
      unreadable_evidence: { image_count: imageCount, path_count: pathCount },
      note:
        "REJECTED FOR REVIEW - the body of this component carries no readable text"
        + evidence
        + ". Its header table is live text, which is why the page still reads as a "
        + "component, but nothing below the header can be extracted. "
        + (rasterised
            ? "The copy has been placed as an IMAGE. A picture of an artwork cannot be "
              + "audited: there is no text, no font and no size to measure. Ask for the "
              + "original vector artwork with live text."
            : "The copy has been CONVERTED TO OUTLINES -- every letter is a vector shape "
              + "rather than a character. Ask for a re-export with live text (in Illustrator "
              + "or CorelDRAW, export without 'convert text to curves/outlines').")
        + " This IS a component and its rules DO apply; NONE of them could be checked, so "
        + "treat this as UNCHECKED, not compliant. Font size in particular can never be "
        + "recovered, because the font data does not exist in the file. OCR is not a "
        + "substitute either: it can guess the words but never the point size or the "
        + "position, and most of these rules measure exactly those.",
    };
  }
  // The SOP face model runs BEFORE the rules, not after, so every rule can say
  // which face a finding is on. Element records carry only grid_row/grid_col;
  // the face names live in the layout audit.
  let layout = null;
  try {
    layout = auditComponentLayout(artwork, header, componentType, webhookBody);
  } catch (e) {
    layout = {
      component_type: componentType || null,
      checks: [],
      overall_status: "no_reference_data",
      note: "The SOP layout audit could not run: " + e.message,
    };
  }
  PANEL_FACE = {};
  for (const f of Object.values((layout && layout.faces) || {}))
    if (f && f.panel && f.sop_face) PANEL_FACE[String(f.panel)] = f.sop_face;
  // Fallback when the header names a label but the page is a multi-panel carton
  // dieline (AC0000 page 1: "[[PLACEHOLDER: SOP wording]]" header on a 510 x 173 mm, 9-panel
  // carton). No face model runs for a label, so no panel is known to be a flap
  // and the flap exemption (1-20 pack size / route) never applied. A genuine
  // sticker is ONE panel; five or more panels is a carton. The carton face model
  // is run only to NAME the panels -- the component type, the layout result and
  // the header check are left as the header declared them, so the mislabel is
  // still reported as the artwork defect it is.
  if (
    !Object.keys(PANEL_FACE).length &&
    /sticker|label/i.test(String(componentType || "")) &&
    Object.keys(PANEL_INDEX || {}).length >= 5
  ) {
    try {
      const alt = auditComponentLayout(artwork, header, "Outer Carton", webhookBody);
      let n = 0;
      for (const f of Object.values((alt && alt.faces) || {}))
        if (f && f.panel && f.sop_face) {
          PANEL_FACE[String(f.panel)] = f.sop_face;
          n++;
        }
      if (n) PANEL_FACE_INFERRED = true;
    } catch (e) {
      /* keep the empty map: behaviour is unchanged when inference fails */
    }
  }

  const results = [];
  const hasRaw = (id) => Object.prototype.hasOwnProperty.call(specs, id);
  // A gated rule still produces a result -- it just says why it does not apply.
  const gated = new Map();
  const has = (id) => {
    if (!hasRaw(id)) return false;
    // The row's own dosage_form first; the rule-number regex only as fallback.
    const g = formGate(id, webhookBody) || sectionGate(id, webhookBody);
    if (g) {
      gated.set(id, g);
      return false;
    }
    return true;
  };
  const withHeader = els.concat(headerSpansOf(header)); // 'including headers'
  if (has("1-1")) results.push(check1_1(withHeader, specs["1-1"]));
  if (has("1-2")) results.push(check1_2(withHeader, specs["1-2"]));
  if (has("1-3"))
    results.push(check1_3(els, blocks, specs["1-3"], componentType));
  const bodySize = modalSize(els);
  if (has("1-5")) results.push(check1_5(els, bodySize));
  if (has("1-6")) results.push(check1_6(els, specs["1-6"], bodySize));
  if (has("1-7")) results.push(check1_7(els, blocks));
  if (has("1-45")) results.push(check1_45(els));
  if (has("1-46")) results.push(check1_46(els));
  if (has("1-47")) results.push(check1_47(els));

  const corpus = textCorpus(blocks, els);
  for (const id of REQUIRED_STRING_RULES)
    if (has(id)) results.push(checkRequiredStrings(id, corpus));
  if (has("5-2")) results.push(check5_2("5-2", corpus, componentType));
  for (const id of PROHIBIT_REQUIRE_RULES)
    if (has(id)) results.push(checkProhibitedAndRequired(id, corpus));
  for (const id of INTRO_SENTENCE_RULES)
    if (has(id)) results.push(checkIntroSentence(id, corpus));
  if (has("1-9")) results.push(check1_9(els));
  if (has("1-10")) results.push(check1_10(artwork));
  if (has("1-12")) results.push(check1_12(artwork));
  if (has("1-31")) results.push(check1_31(corpus));
  if (has("1-36")) results.push(check1_36(artwork));
  if (has("1-55"))
    results.push(checkBrandNameCentering("1-55", artwork, els, bodySize));
  if (has("1-56"))
    results.push(checkBrandNameCentering("1-56", artwork, els, bodySize));
  if (has("1-57"))
    results.push(checkBrandNameCentering("1-57", artwork, els, bodySize));
  if (has("1-53")) results.push(check1_53(artwork, header, componentType, rawPage));
  if (has("1-38")) results.push(check1_38(corpus));
  if (has("1-39")) results.push(check1_39(corpus));
  if (has("1-40")) results.push(check1_40(els));
  if (has("1-41")) results.push(check1_41(corpus, webhookBody));
  if (has("6-3")) results.push(check6_3(corpus));

  // Batch 3 -- reference comparisons and the remaining format rules.
  if (has("1-11")) results.push(check1_11(artwork));
  if (has("1-15")) results.push(check1_15(els, bodySize, webhookBody));
  if (has("1-16")) results.push(check1_16(els, bodySize));
  if (has("1-17")) results.push(check1_17(corpus, componentType));
  if (has("1-18")) results.push(check1_18());
  if (has("1-20")) results.push(check1_20(els, bodySize, layout));
  if (has("1-21")) results.push(check1_21(els, webhookBody));
  if (has("1-22")) results.push(check1_22(corpus));
  if (has("1-23")) results.push(check1_23(corpus, webhookBody));
  if (has("1-24")) {
    // Query 1-25 (AI) grades the same excipient warnings from the QQ with the owner rulings; running this fixed-code copy beside it
    // only produced contradicting "needs review" rows (owner, 2026-11-19). It stays as the check when there is no QQ for 1-25.
    if (webhookBody && webhookBody.qqf_data_available === true)
      results.push({
        rule_id: "1-24",
        query_text: LIVE_QUERY_TEXT["1-24"] || null,
        verdict: "not_applicable",
        failed_constraints: [],
        note: "Graded by query 1-25 (AI check from the QQ), which covers the same excipient warnings.",
      });
    else results.push(check1_24(corpus, componentType));
  }
  // 1-25 asks the warning question for EVERY excipient that carries one, not
  // just preservatives, and only on the carton. Since 2026-09-11 this
  // deterministic version is a FALLBACK ONLY: "Prepare AI Audit" / "Parse AI
  // Audit" run the graded version now (excipient naming has too many variants
  // -- compounds, grades, spelling -- for a matcher here to be trusted alone),
  // and its result REPLACES this one on any page where that branch produced
  // one. This still runs so the report shows something rather than nothing if
  // that branch errors.
  if (has("1-25"))
    results.push(
      checkWarningChain(corpus, componentType, webhookBody, layout, {
        rule_id: "1-25",
        kind: "annex",
      }),
    );
  // The live query set only ever routes s_no 1-25 to Carton/Sachet/Tube --
  // confirmed against execution #####'s own art_queries, Insert carries no
  // 1-25 row at all -- so has("1-25") is always false there. Per the team
  // (2026-09-17), SOP 3.4.2 ("Only for insert") means this check belongs on
  // the Insert too, so it is pushed unconditionally here rather than waiting
  // for the query data to be corrected, the same reasoning as the row-count
  // 6->7 and [[PLACEHOLDER: SOP wording]] hex corrections elsewhere in this file.
  else if (/insert/i.test(String(componentType || "")))
    results.push(
      checkWarningChain(corpus, componentType, webhookBody, layout, {
        rule_id: "1-25",
        kind: "annex",
      }),
    );
  if (has("1-26")) results.push(check1_26(corpus, els));
  if (has("1-27")) results.push(check1_27(els, webhookBody));
  if (has("1-49")) results.push(check1_49(els, webhookBody));
  if (has("1-28")) results.push(check1_28(corpus, webhookBody));
  // Retired 2026-09-12, per the team: the preservative-warning check is no
  // longer wanted. Always not_applicable now, not run at all -- removed from
  // Prepare AI Audit / Parse AI Audit too, so no AI call is spent on it
  // either. checkWarningChain (kind: "preservative") stays in the file,
  // unused, in case this is ever reinstated.
  if (has("1-29"))
    results.push({
      rule_id: "1-29",
      query_text: LIVE_QUERY_TEXT["1-29"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note: "Retired per the team (2026-09-12): the preservative-warning check is no longer required.",
    });
  if (has("1-30")) results.push(check1_30(corpus));
  if (has("1-32")) results.push(check1_32(corpus));
  if (has("1-33")) results.push(check1_33(els, bodySize));
  if (has("1-34")) results.push(check1_34(corpus, layout));
  if (has("1-51")) results.push(check1_51(corpus, layout));
  // Not a numbered query yet -- see checkRouteWordingSOP33's own comment.
  // Runs unconditionally so the finding is not lost while it awaits a real id.
  results.push(checkRouteWordingSOP33(corpus));
  // Item 10, not a numbered query yet -- see checkTemplateTextSpacing's own
  // comment. Runs unconditionally, same reasoning.
  results.push(checkTemplateTextSpacing(corpus, layout));
  results.push(checkShelfLifeInsertCrossCheck(corpus, componentType, webhookBody));
  results.push(checkPrescriptionCategoryGate(corpus, webhookBody));
  results.push(checkComprimidoBanned(corpus));
  // Registered as s_no 1-54 (2026-09-30) -- prefer the gated path so
  // query_text/evidence sourcing tie to the live "1-54" row like every other
  // numbered rule. Same fallback reasoning has("1-25") uses just below: some
  // webhook payloads (generated before 1-54 was added to the master query
  // list) will not carry a "1-54" row for Foil at all, so this still runs
  // unconditionally on Foil either way rather than letting a merely-missing
  // specs row silently drop a check that used to always run.
  if (has("1-54")) results.push(checkFoilStereoPrintSequence(els, componentType));
  else if (/foil/i.test(String(componentType || "")))
    results.push(checkFoilStereoPrintSequence(els, componentType));
  // Retired 2026-09-22, per the team: the Insert body is not required to
  // restate which pack configuration is Commercial vs Hospital -- the
  // header's own "Presentation" cell (already cross-checked against the
  // webhook by Header Compliance's canonical "presentation" cell check) is
  // the only place this is checked. checkPresentationLabelVsWebhook stays in
  // the file, unused, in case this is ever reinstated.
  results.push({
    rule_id: "presentation_label_vs_webhook",
    query_text: null,
    verdict: "not_applicable",
    failed_constraints: [],
    note: "Retired per the team (2026-09-22): only the header's own Presentation cell is checked against the record; the Insert body is not required to restate it.",
  });
  if (has("1-35")) results.push(check1_35(corpus, componentType));
  if (has("1-37")) results.push(check1_37(corpus));
  if (has("1-42")) results.push(check1_42(corpus));
  // 1-44 no longer compares excipients against the master formula -- that is
  // 1-25's job and was being reported twice. It now asks the simpler question
  // the replacement query asks: is the Composition block there at all.
  if (has("1-44")) results.push(check1_44(corpus, componentType, layout));
  if (has("2-2")) results.push(check2_2(corpus, webhookBody));
  if (has("3-2")) results.push(check3_2(corpus, webhookBody));
  if (has("4-2")) results.push(check4_2(corpus));
  for (const id of ["4-1", "5-1", "6-1", "7-1"])
    if (has(id)) results.push(checkCompositionOpening(id, corpus));
  if (has("5-4")) results.push(checkReconstitution("5-4", corpus));
  // Zoho's own art_queries row for 5-4 is frequently just missing (confirmed
  // execution #####, a Ceftriaxone dry-powder injection whose dosage_form
  // was the generic "Injection-Small Volume Parentral(1ml-99ml)" bucket, not
  // "Dry Powder Injection" -- Zoho's query-fetch step sent a full "1-x" row
  // set and not one "2-x".."8-x" row). has("5-4") is false whenever that row
  // is absent, no matter what the product is, and the rule silently produced
  // NOTHING -- not even not_applicable. Run unconditionally off the product/
  // component classification instead, the same fallback pattern 1-54/1-25
  // already use for exactly this failure mode (see reconstitutionProductKind/
  // reconComponentInScope above).
  else if (
    !gated.has("5-4") &&
    reconComponentInScope(componentType) &&
    reconstitutionProductKind(webhookBody) === "injection"
  ) {
    LIVE_QUERY_TEXT["5-4"] =
      LIVE_QUERY_TEXT["5-4"] || RECON_FALLBACK_QUERY["5-4"];
    results.push(checkReconstitution("5-4", corpus));
  }
  // 6-4's OWN query text draws a line the dosage-form tag alone cannot:
  // its webhook row is scoped to "Oral-Oral Suspension", which covers both
  // a ready-to-use liquid AND a powder that must be reconstituted into one
  // -- and the query says the deciding factor is the product's own trade
  // name ("...as indicated by the trade name containing wording such as
  // 'Powder for Oral Suspension'...") with an explicit "N/A if the product
  // is a ready-to-use oral solution or suspension." Confirmed 2026-09-25,
  // execution ##### (Metronidazole Oral Suspension BP 125mg/5ml, product
  // #####): has("6-4") was true purely from the dosage-form tag, and the
  // AI-assisted branch (Prepare AI Audit) then unconditionally demanded a
  // reconstitution reference and diluent template neither this nor any
  // ready-to-use suspension is meant to carry -- wrongly FAILING it. Graded
  // here, deterministically, before either branch runs, the same way
  // ruleAppliesToThisDosageForm already gates the AI task on this exact
  // fact (see that function's own comment in Prepare AI Audit).
  if (has("6-4")) {
    if (productNeedsReconstitution(webhookBody)) {
      results.push(checkReconstitution("6-4", corpus));
    } else {
      results.push({
        rule_id: "6-4",
        query_text: LIVE_QUERY_TEXT["6-4"] || null,
        verdict: "not_applicable",
        failed_constraints: [],
        found: {
          product_name: webhookBody.product_name || null,
          generic_name: webhookBody.generic_name || null,
        },
        note:
          'The product\'s own trade/generic name carries no "Powder for..." (or Spanish ' +
          '"Polvo para...") wording, so per the query\'s own text this is a ready-to-use ' +
          "oral solution/suspension that does not require reconstitution -- N/A.",
      });
    }
  }
  // Same Zoho-row-missing fallback as 5-4 just above. reconstitutionProductKind
  // already requires "powder for oral ..." / "polvo para ... oral" wording, so
  // this never fires for a ready-to-use oral liquid -- the exact product this
  // rule must NOT fail (see the ##### Metronidazole note above).
  else if (
    !gated.has("6-4") &&
    reconComponentInScope(componentType) &&
    reconstitutionProductKind(webhookBody) === "oral"
  ) {
    LIVE_QUERY_TEXT["6-4"] =
      LIVE_QUERY_TEXT["6-4"] || RECON_FALLBACK_QUERY["6-4"];
    results.push(checkReconstitution("6-4", corpus));
  }
  for (const id of Object.keys(specs))
    if (gated.has(id)) results.push(gated.get(id));
  results.sort((a, b) => {
    const g = (x) => String(x.rule_id).split("-").map(Number);
    const [a1, a2] = g(a),
      [b1, b2] = g(b);
    return a1 - b1 || a2 - b2;
  });
  {
    const outlinedFixed = checkFixedTextOutlined(corpus);
    if (outlinedFixed) results.push(outlinedFixed);
  }
  const fail = results.some((r) => r.verdict === "fail");

  // SOP layout, face by face. Reported separately from the query results
  // because it answers a different question, exactly as the header node keeps
  // cell_verifications separate from query_results.
  const layoutFailed = layout && layout.overall_status === "fail";

  // Every result leaves this node in the uniform evidence shape, whether the
  // rule builds it natively or it is derived from what the rule recorded.
  return {
    component_results: results.map(synthesiseEvidence),
    face_results: layout,
    overall_status: fail || layoutFailed ? "fail" : "pass",
  };
}

// Where a mandatory warning belongs on a carton, per SOP 2.3.1.
//
// The Face 2 column of that table runs, in order:
//   Composition -> Route of administration -> Storage -> Warning
//     -> Pediatric Warning -> For additional info
// so the warning sits on the face that carries the Composition, below Storage
// and above the Pediatric Warning. Both anchors are read off the face model; if
// either is missing the placement is reported WITHOUT a verdict, because a
// warning cannot be judged out of place against an anchor that was never found.
function warningSlotOf(layout) {
  const faces = (layout && layout.faces) || {};
  for (const [faceName, f] of Object.entries(faces)) {
    const els = f.elements || [];
    const has = (re) => els.filter((e) => re.test(String(e.sop_element || "")));
    const comp = has(/^Composition/i);
    if (!comp.length) continue;
    const storage = has(/^Storage/i);
    const paed = has(/^Pediatric Warning/i);
    const yOf = (e) => (e.bbox_mm ? (e.bbox_mm[1] + e.bbox_mm[3]) / 2 : null);
    const after = storage.length
      ? Math.max(...storage.map(yOf).filter((v) => v != null))
      : null;
    const before = paed.length
      ? Math.min(...paed.map(yOf).filter((v) => v != null))
      : null;
    return {
      face: faceName,
      panel: f.panel || null,
      after_mm: after == null ? null : +after.toFixed(2),
      before_mm: before == null ? null : +before.toFixed(2),
      anchors:
        (storage.length ? "Storage" : "(no Storage line)") +
        " and " +
        (paed.length ? "the Pediatric Warning" : "(no Pediatric Warning line)"),
      elements: els,
    };
  }
  return null;
}

// Find the printed warning on the artwork and say where it sits relative to
// that slot.
function warningPlacement(slot, wording) {
  if (!slot) return null;
  const want = foldDegree(squash(wording || "")).toLowerCase().slice(0, 28);
  if (!want) return null;
  const hit = (slot.elements || []).find((e) =>
    foldDegree(squash(e.text || "")).toLowerCase().includes(want),
  );
  if (!hit || !hit.bbox_mm) return { slot, found: false };
  const y = +((hit.bbox_mm[1] + hit.bbox_mm[3]) / 2).toFixed(2);
  const okAfter = slot.after_mm == null ? null : y > slot.after_mm;
  const okBefore = slot.before_mm == null ? null : y < slot.before_mm;
  return {
    slot,
    found: true,
    y_mm: y,
    text: squash(hit.text || "").slice(0, 80),
    in_slot: okAfter == null || okBefore == null ? null : okAfter && okBefore,
    ok_after: okAfter,
    ok_before: okBefore,
  };
}

// ── 1-44: the Composition block must be present on this component ──────────
//
// Which components must carry one comes from the SOP's own layout tables, not
// from a guess: a "Composition" element is listed for cartons (2.3.1-2.3.4),
// labels (2.4.1-2.4.3) and foil (2.5), and for nothing else. An insert has no
// layout section listing it, so failing an insert for not having one would be
// inventing a requirement.
const COMPOSITION_REQUIRED_BY_SOP = [
  { re: /carton/i, sop: "2.3.1-2.3.4", what: "a carton" },
  { re: /label/i, sop: "2.4.1-2.4.3", what: "a label" },
  { re: /foil/i, sop: "2.5", what: "a foil" },
];

// The block is recognised by the heading the SOP prescribes and by the two
// lines that always follow it. Any one of them is enough to say the block is
// present -- this is the FIRST checkpoint only ("does it exist at all"),
// followed below by the full ingredient-by-ingredient comparison against the
// QQ formula the query itself asks for (names, quantities, units, sequence).
// Previously this rule stopped at presence and its own comment claimed 1-25
// covered the content comparison -- it does not: 1-25 (checkWarningChain)
// only checks excipient WARNING wording, a different question, so the content
// comparison this query asks for was never actually run by anything. Fixed
// 2026-10-01 per a real execution (Ceftriaxona #####) where the QQF
// text WAS available in this run and still was not compared.
const COMPOSITION_MARKERS = [
  { re: /composici[o\u00f3]n\s*:/i, what: 'the heading "Composición:"' },
  { re: /cada\s+(tableta|c[a\u00e1]psula|vial|comprimido|gramo|ml|\d)/i,
    what: 'the basis line ("Cada ... contiene")' },
  { re: /excipientes/i, what: 'the excipients line' },
];

function check1_44(corpus, componentType, layout) {
  const rule = COMPOSITION_REQUIRED_BY_SOP.find((x) => x.re.test(String(componentType || "")));
  if (!rule)
    return {
      rule_id: "1-44",
      query_text: LIVE_QUERY_TEXT["1-44"] || null,
      verdict: "not_applicable",
      failed_constraints: [],
      note:
        "The SOP lists a Composition element only for cartons (2.3.1-2.3.4), labels "
        + "(2.4.1-2.4.3) and foil (2.5). " + (componentType || "This component")
        + " has no layout section that asks for one, so its absence is not a defect.",
    };

  const r = evidenceRecorder();
  const src = SRC.sop(rule.sop, "the layout table for " + rule.what + " lists a Composition element");

  // Where it was found, so the row points at somewhere on the artwork. Full,
  // untruncated block text is kept (not just the first 90 chars) so it can
  // double as the "Artwork Composition" side of the comparison below.
  const hits = [];
  for (const b of corpus.blockTexts || []) {
    const t = squash(b.text || "");
    for (const m of COMPOSITION_MARKERS)
      if (m.re.test(t)) { hits.push({ marker: m.what, panel: b.panel || null, text: t.slice(0, 90), fullText: t }); break; }
  }
  // The face model knows the panel; fall back to a whole-component text search
  // so a component whose blocks are shaped differently still gets an answer.
  const readingHit = COMPOSITION_MARKERS.filter((m) => m.re.test(squash(corpus.reading || "")));

  const present = hits.length > 0 || readingHit.length > 0;
  const where = hits.length
    ? hits.map((h) => h.marker + (h.panel ? " on panel " + h.panel : "")).join("; ")
    : readingHit.map((m) => m.what).join("; ");

  r.check(
    "a Composition block is present on this component",
    { value: "present", ...src },
    {
      value: present ? "found -- " + where : "no Composition block found on this component",
      ...(hits.length ? { panel: hits[0].panel } : {}),
      measured_against:
        "the whole component's text, searched for any of: "
        + COMPOSITION_MARKERS.map((m) => m.what).join(", "),
      ...(present && hits.length ? { first_line: hits[0].text } : {}),
    },
    present,
  );

  const found = {
    component_type: componentType,
    composition_present: present,
    markers_found: hits.length ? hits.map(({ fullText, ...h }) => h) : readingHit.map((m) => ({ marker: m.what })),
  };
  const extra = {};

  // Full content comparison -- only meaningful once a Composition block has
  // actually been located; with nothing found there is no "Artwork
  // Composition" side to compare against the QQ formula.
  if (present) {
    const qqfCmp = checkAgainstQQF("1-44", corpus);
    found.qq_composition_text = (qqfCmp.found && qqfCmp.found.qqf_ingredients) || null;
    found.artwork_composition_text = hits.length ? hits[0].fullText : squash(corpus.reading || "").slice(0, 400);

    if (qqfCmp.verdict === "no_reference_data") {
      // No QQF text, no parseable rows, or a language mismatch that makes
      // name-matching unsafe -- reported as a gap, not a pass or a fail, and
      // whatever lists ARE available are still shown for manual review.
      r.add(
        "the printed composition matches the QQ formula (ingredients, quantities, units, sequence)",
        { value: "full match required", ...SRC.qqf("ingredient-by-ingredient, per the query") },
        { value: qqfCmp.note || "comparison could not be made", ...(qqfCmp.found || {}) },
        "no_reference_data",
      );
      extra.qqf_comparison_note = qqfCmp.note;
    } else {
      found.differences = qqfCmp.failed_constraints;
      found.matched_ingredient_count = qqfCmp.found.matched_count;
      found.of_ingredients = qqfCmp.found.of;
      found.sequence_checked = qqfCmp.found.sequence_checked;
      found.sequence_matches = qqfCmp.found.sequence_matches;
      found.qqf_source = qqfCmp.found.qqf_source;
      found.qqf_language = qqfCmp.found.qqf_language;

      if (!qqfCmp.failed_constraints.length) {
        r.add(
          "the printed composition matches the QQ formula (ingredients, quantities, units, sequence)",
          { value: "full match required", ...SRC.qqf(qqfCmp.found.qqf_source + ", ingredient-by-ingredient") },
          {
            value:
              qqfCmp.found.matched_count + " of " + qqfCmp.found.of + " QQF ingredients matched on the artwork, " +
              "no quantity/unit/sequence differences found",
            measured_against: "the full ingredient list printed on this component",
          },
          "pass",
        );
      }
      // Every difference checkAgainstQQF found becomes its own evidence row,
      // instead of one bundled pass/fail with the detail hidden in `found`.
      for (const f of qqfCmp.failed_constraints) {
        r.add(
          f.constraint,
          { value: f.document !== undefined ? f.document : f.why || null, ...SRC.qqf(qqfCmp.found.qqf_source) },
          { value: f.artwork !== undefined ? f.artwork : f.ingredient || null, measured_against: f.ingredient || null },
          "fail",
        );
      }
    }

    // What this deterministic pass CANNOT grade: the query also asks about
    // capitalization, line breaks, indentation, spacing, punctuation and
    // overall text formatting. None of that survives into `corpus` -- text is
    // already squashed/whitespace-collapsed well before this point (see
    // textCorpus/squash), so there is no line-break or indentation signal
    // left here to compare even in principle. Flagged explicitly rather than
    // silently passing on dimensions that were never actually checked; an
    // AI-assisted pass against the raw QQF/artwork documents (the same
    // pattern already used for 1-25's excipient-naming variants) is the
    // realistic way to grade those, not a regex here.
    extra.formatting_dimensions_not_checked =
      "capitalization, line breaks, indentation, spacing and punctuation are not graded by this deterministic " +
      "check -- the extracted text corpus this node reads from has already had whitespace/line structure " +
      "collapsed upstream, so no signal survives to compare. These need an AI-assisted pass against the raw " +
      "QQF and artwork documents, the same way 1-25's excipient-naming variants are handled.";
  }

  return evResult(
    "1-44",
    r,
    found,
    {
      reference:
        "SOP " + rule.sop + " -- the layout table for " + rule.what
        + " lists a Composition element. Content (names/quantities/units/sequence) is compared against the QQ "
        + "formula below; see formatting_dimensions_not_checked for what this pass cannot grade.",
      ...extra,
    },
  );
}

// ── Orientation findings (informational, never graded) ─────────────────────
//
// Which text on the component is not upright, and by how much. A rotated
// element is often correct by design -- the stereo-print zone on a foil reads
// 90 degrees, side text and repeat panels are deliberately turned -- so this
// reports the facts and takes no view. Rules that DO grade rotation (1-11 on
// the insert's AC reference, the foil track checks) do so on their own terms.
function orientationLabel(deg) {
  switch (deg) {
    case 0:
      return "upright (0\u00b0)";
    case 90:
      return "rotated 90\u00b0 (reads bottom-to-top)";
    case 180:
      return "upside down (180\u00b0)";
    case 270:
      return "rotated 270\u00b0 / -90\u00b0 (reads top-to-bottom)";
    default:
      return "rotated " + deg + "\u00b0";
  }
}

function rotatedElementsOf(artwork) {
  const out = [];
  const fold = (t) => String(t || "").replace(/\s+/g, " ").trim();
  for (const c of artwork.components || []) {
    for (const p of c.panels || []) {
      const panelId = p.grid_row + "." + p.grid_col;
      for (const e of p.text_elements || []) {
        const deg = (((Number(e.rotation_deg || 0) % 360) + 360) % 360);
        if (deg === 0) continue;
        out.push({
          panel: panelId,
          text: fold(e.text),
          rotation_deg: deg,
          orientation: orientationLabel(deg),
          bbox_mm: e.bbox_mm || null,
        });
      }
      // A block is usually the same copy as its elements with different line
      // breaks, so it is only added when it is not already listed. Comparing
      // folded text, not raw: an exact test let the same rotated line through
      // twice whenever the two copies broke lines differently.
      for (const b of p.blocks || []) {
        const deg = (((Number(b.rotation_deg || 0) % 360) + 360) % 360);
        if (deg === 0) continue;
        const text = fold(b.text);
        if (
          out.some(
            (o) => o.panel === panelId && o.text === text && o.rotation_deg === deg,
          )
        )
          continue;
        out.push({
          panel: panelId,
          text,
          rotation_deg: deg,
          orientation: orientationLabel(deg),
          bbox_mm: b.bbox_mm || null,
        });
      }
    }
  }
  return out;
}

function orientationCheckOf(artwork) {
  const rotated = rotatedElementsOf(artwork);
  const byAngle = {};
  for (const r of rotated) (byAngle[r.rotation_deg] = byAngle[r.rotation_deg] || []).push(r);
  const rotation_summary = Object.keys(byAngle)
    .map(Number)
    .sort((a, b) => a - b)
    .map((deg) => ({
      rotation_deg: deg,
      orientation: orientationLabel(deg),
      count: byAngle[deg].length,
      // Which panels, so the count can be placed on the artwork without
      // reading every row of the table below it.
      panels: [...new Set(byAngle[deg].map((r) => r.panel))].sort(),
    }));
  return {
    rotated_elements_found: rotated.length,
    rotation_summary,
    rotated_elements: rotated,
    note: rotated.length
      ? "Informational -- a rotated element is often correct by design (stereo-print zones, "
        + "side text, a repeated panel printed upside down for foil/label reels). Review the "
        + "angle and text against the artwork to confirm it is intentional."
      : "No rotated text elements found on this component.",
  };
}

// Every string on a page, for sibling-page presence tests only -- never for
// grading, because it has no reading order or geometry.
function allTextOf(node, out) {
  out = out || [];
  if (Array.isArray(node)) {
    for (const v of node) allTextOf(v, out);
    return out;
  }
  if (node && typeof node === "object") {
    if (typeof node.text === "string") out.push(node.text);
    for (const k of Object.keys(node)) allTextOf(node[k], out);
  }
  return out;
}
const allTextJoined = (a) => allTextOf(a).join(" ").replace(/\s+/g, " ");

const raw = $input.first().json;
const webhookBody = $("Artwork Webhook V2").first().json.body || {};
const allQueries = webhookBody.art_queries || [];
const rec = raw.reconstructed || {};
const output = {};

// Resolve every page's identity FIRST, so inserts can be numbered in document
// order before any of them is graded.
const pageKeys = Object.keys(rec)
  .filter((k) => rec[k] && rec[k].artwork)
  .sort(
    (a, b) =>
      (rec[a].artwork.page_number || 0) - (rec[b].artwork.page_number || 0),
  );
const identity = {};
let insertSeen = 0;
for (const key of pageKeys) {
  const header = rec[key].header;
  const ctPair =
    header &&
    (header.pairs || []).find((p) => p.canonical === "component_type");
  const componentType = ctPair && ctPair.value ? ctPair.value.text : null;
  const isInsert = String(componentType || "")
    .toLowerCase()
    .startsWith("insert");
  const ordinal = isInsert ? ++insertSeen : 0;
  // Two very different reasons a page can have no header table, and collapsing
  // them hid three unchecked components. "technical_drawing" means no rule
  // applies. "outlined_text" means every rule applies and NONE could be read,
  // because the artwork was saved with its text converted to curves -- zero
  // fonts on the page, so there is nothing to extract (exec #####, pages 1-3:
  // a Mono Carton, a Tube and an Insert, all reported as drawings).
  const outlined =
    (rec[key].artwork || {}).page_kind === "outlined_text" ||
    rec[key].page_kind === "outlined_text";
  identity[key] = {
    componentType,
    insertOrdinal: ordinal,
    outlined,
    label: componentType
      ? isInsert
        ? `Insert Page ${ordinal}`
        : componentType
      : outlined
        ? "UNREADABLE - text converted to outlines"
        : "Technical Drawing (no header table)",
  };
}

const PRESCRIPTION_STATEMENT_RE = new RegExp(reEscape(SOP_LEGENDS.prescription.es), "i");
ARTWORK_HAS_PRESCRIPTION_STATEMENT = pageKeys.some((k) =>
  PRESCRIPTION_STATEMENT_RE.test(allTextJoined(rec[k].artwork)),
);

for (const key of pageKeys) {
  const artwork = rec[key].artwork;
  CURRENT_PAGE_RAW = raw[key] || null;
  const header = rec[key].header;
  const { componentType, insertOrdinal, label } = identity[key];
  NONINSERT_QA_SCOPE = !/insert/i.test(String(componentType || label || ""));

  // insertSeen has finished counting by now -- the identity pass above ran over
  // every page before this loop starts -- so it is the total insert page count.
  const byRule = liveQueriesFor(
    allQueries,
    componentType,
    insertOrdinal,
    insertSeen,
  );
  const specs = {};
  LIVE_QUERY_TEXT = {};
  LIVE_QUERY_FORM = {};
  for (const [ruleId, q] of byRule.entries()) {
    if (!RULES_HANDLED.includes(ruleId)) continue;
    specs[ruleId] = parseSpec(q.Query);
    LIVE_QUERY_TEXT[ruleId] = q.Query;
    LIVE_QUERY_FORM[ruleId] = q.dosage_form || null;
  }

  const siblings = pageKeys.filter(
    (k) =>
      k !== key &&
      identity[k].componentType &&
      identity[k].componentType === componentType,
  );
  SIBLING_PAGES = siblings.map((k) => ({
    label: identity[k].label,
    text: allTextJoined(rec[k].artwork),
  }));
  // The insert auditor needs the other page's actual spans, not joined text:
  // the six sections and the closing address run across the page break.
  SIBLING_SPANS = siblings
    .map((k) => {
      const out = [];
      for (const c of (rec[k].artwork && rec[k].artwork.components) || [])
        for (const p of c.panels || [])
          for (const t of p.text_elements || []) if (t.bbox_mm) out.push(t);
      return out;
    })
    .filter((a) => a.length);
  // Whole-component checks run on the LAST page of a multi-page component, so
  // they see everything once rather than partially on each page.
  IS_LAST_PAGE_OF_COMPONENT = siblings.every(
    (k) => (rec[k].artwork.page_number || 0) < (artwork.page_number || 0),
  );

  const page = checkPage(
    artwork,
    header,
    specs,
    webhookBody,
    componentType,
    identity[key].outlined,
    // The RAW page, same key as the reconstructed one. It carries the images
    // and paths that say WHY a component has no readable text; the
    // reconstructed object carries neither.
    raw[key] || {},
  );
  page.page_number = artwork.page_number;
  page.page_name = label;
  page.component_type = componentType;
  if (insertOrdinal)
    page.queries_taken_from =
      insertAliasFor(insertOrdinal, insertSeen)[0] +
      " (page " + insertOrdinal + " of " + insertSeen +
      (insertOrdinal >= insertSeen ? ", the last insert page" : "") + ")";
  page.orientation_check = orientationCheckOf(artwork);
  page.rules_applied = Object.keys(specs).length;
  page.rules_not_yet_implemented = [...byRule.keys()].filter(
    (id) => !RULES_HANDLED.includes(id),
  ).length;
  output["page" + artwork.page_number + " - " + label] = page;
}

// ============================ SOP OVERRIDES 2026-10-05 ============================
// REPLACES the original last line of this node:  return [{ json: output }];
// // -----------------------------------------------------------------------------
// Receives the full output of "Component Compliance (core)" and applies the
// rules approved on 2026-10-05. Every other rule passes through untouched.
//
//   1-28  "[[PLACEHOLDER: SOP wording]]" must be in curly quotes: “[[PLACEHOLDER: SOP wording]]”
//   1-44  composition compared WORD FOR WORD with the QQF "Composición" block
//         (basis sentence, actives, excipients c.s.p., colour line, order, extras);
//         QQF "comprimido(s)" = banned word -> FAIL; artwork must say tableta(s);
//         colourants checked against the QQF formula incl. premix sub-compositions;
//         colour declaration word must equal the Spanish QQF word
//   1-44  excipient declaration judged against SOP 3.4.1 (carton only),
//         NOT the EU excipient annex
//   1-45  batch block labels exact: Código / Lote No. / Fecha Fab. / Vence
//   1-46  Dominican Republic label exact: "Rep. Dom."   (carton)
//   1-49  Dominican Republic label exact: "Rep. Dom."   (foil)
//
// Accent policy: accent-only differences are ignored in every comparison made
// here. Brand name / trade name rules (1-5, 1-6, 1-15, 1-16, 1-33) are not
// touched by this node and stay accent-sensitive.
// =============================================================================

const __sopFinal = (function applySopOverrides2026_10_05(coreOutput) {
  const OVERRIDE_TAG = "SOP override 2026-10-05";

  function safeFirst(name) {
    try {
      const j = $(name).first().json;
      return j && typeof j === "object" ? j : {};
    } catch (e) {
      return {};
    }
  }
  function safeAll(name) {
    try {
      return ($(name).all() || []).map((i) => i && i.json).filter(Boolean);
    } catch (e) {
      return [];
    }
  }

  const foldAcc = (s) =>
    String(s == null ? "" : s)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .normalize("NFC");
  const squash = (s) =>
    String(s == null ? "" : s)
      .replace(/\s+/g, " ")
      .trim();
  const normText = (s) => squash(foldAcc(s).toLowerCase().replace(/[:;]/g, " "));

  // ---------------------------------------------------------------- inputs -----
  const out = JSON.parse(JSON.stringify(coreOutput || {}));
  // The extraction node is "Extract PDF Metadata (Catalyst)" (or "(Hostinger)"):
  // nothing in this workflow is named plain "Extract PDF Metadata" any more, so
  // this lookup returned {} on every execution and 1-44's composition search,
  // the 1-28 quotation check and the reading-block logic all ran on an EMPTY
  // page -- 1-44 reported "no composition block" on every artwork (AC0000,
  // #####, #####, ...). Take the first of these that holds page data.
  const meta = (() => {
    for (const name of [
      "Extract PDF Metadata (Catalyst)",
      "Extract PDF Metadata (Hostinger)",
      "Extract PDF Metadata",
    ]) {
      const j = safeFirst(name);
      if (j && Object.keys(j).some((k) => /^page\d+$/.test(k))) return j;
    }
    return {};
  })();

  function qqfText() {
    for (const name of [
      "Extract QQF Text (Spanish document)",
      "Extract QQF Spanish Text",
      "Extract QQF Text",
    ]) {
      for (const it of safeAll(name)) {
        for (const d of it.docs || []) if (d && d.text) return String(d.text);
        if (typeof it.text === "string" && it.text) return it.text;
      }
    }
    return "";
  }
  const QQF = qqfText();

  // ------------------------------------------------------------- helpers -------
  const SRC = {
    sop: (sec, note) => ({ source: "SOP " + sec, source_kind: "sop", source_note: note || null }),
    qqf: (note) => ({ source: "QQF document (" + note + ")", source_kind: "record" }),
    rule: (note) => ({ source: "approved rule 2026-10-05 (" + note + ")", source_kind: "sop" }),
  };

  function addRow(r, constraint, verdict, expected, found) {
    r.evidence = r.evidence || [];
    r.failed_constraints = r.failed_constraints || [];
    r.evidence.push({ constraint, verdict, expected, found });
    if (verdict === "fail")
      r.failed_constraints.push({
        constraint,
        required: expected && expected.value != null ? expected.value : null,
        found: found && found.value != null ? found.value : null,
        ...(found && found.panel ? { panel: found.panel } : {}),
      });
  }

  let qaNonInsertOverride = false;
  function finalize(r) {
    const ev = r.evidence || [];
    r.evidence_summary = ev.reduce(
      (a, e) => ((a[e.verdict] = (a[e.verdict] || 0) + 1), a),
      { of: ev.length },
    );
    if ((r.failed_constraints || []).length) r.verdict = "fail";
    else if (qaNonInsertOverride) {
      const statuses = ev.map(e => e.verdict);
      r.verdict = statuses.includes("needs_review") ? "needs_review"
        : statuses.includes("no_reference_data") ? "no_reference_data"
        : statuses.includes("spec_unavailable") ? "spec_unavailable"
        : statuses.includes("not_checked") ? "needs_review"
        : statuses.includes("pass") ? "pass" : "not_applicable";
    } else if (r.verdict === "fail") r.verdict = "pass";
    r.override = OVERRIDE_TAG;
  }

  function pageElements(pageKey) {
    const p = meta[pageKey];
    return (p && p.sections && Array.isArray(p.sections.body) ? p.sections.body : [])
      .map((e) => ({ text: squash(e.text), zone: e.zone || null }))
      .filter((e) => e.text);
  }

  // -------------------------------------------------------------- 1-28 ---------
  // Straight quotes, not curly -- confirmed by the user 2026-10-23: the
  // artwork's own printed quotation marks are the straight ASCII form
  // (U+0022 both sides), and that is what SOP 3.1.1's wording actually
  // calls for. This had been requiring curly opening/closing quotes
  // (U+201C/U+201D), which failed every real artwork that correctly uses
  // straight quotes -- confirmed on execution ##### (Vancomycin #####):
  // both instances print "[[PLACEHOLDER: SOP wording]]" with straight quotes and were
  // wrongly failed.
  function fix1_28(r) {
    const inst = (r.found && r.found.instances) || [];
    if (!inst.length) { if (qaNonInsertOverride) r.override = OVERRIDE_TAG; return; }
    inst.forEach((h, i) => {
      const t = String(h.text || "");
      const m = t.match(/(\S)?\s*USO\s+HOSPITALARIO\s*(\S)?/i);
      const before = m && m[1] ? m[1] : "";
      const after = m && m[2] ? m[2] : "";
      const ok = before === '"' && after === '"';
      addRow(
        r,
        "hospital-use statement, instance " + (i + 1) + " of " + inst.length +
          " (panel " + h.panel + ") - enclosed in straight quotation marks",
        ok ? "pass" : "fail",
        { value: '"[[PLACEHOLDER: SOP wording]]"', ...SRC.rule("straight opening and closing quotes") },
        {
          value: (before || "(none)") + "[[PLACEHOLDER: SOP wording]]" + (after || "(none)"),
          panel: h.panel,
          measured_against:
            "the characters immediately before and after the statement; curly, mixed or missing quotes fail",
        },
      );
    });
    finalize(r);
  }

  // -------------------------------------------------------------- 1-45 ---------
  const BATCH_LABELS = ["Código", "Lote No.", "Fecha Fab.", "Vence"];
  function fix1_45(r) {
    const lines = (r.found && r.found.lines) || [];
    if (!lines.length) return;
    lines.forEach((l, i) => {
      const want = BATCH_LABELS[i];
      if (!want) return;
      const got = String(l.label != null ? l.label : String(l.text || "").split(":")[0]).trim();
      const ok = foldAcc(got) === foldAcc(want);
      addRow(
        r,
        'batch label ' + (i + 1) + ' of ' + BATCH_LABELS.length + ' - exact text "' + want + '"',
        ok ? "pass" : "fail",
        { value: want, ...SRC.rule("batch block labels, exact; accents ignored") },
        {
          value: got,
          panel: r.found.panel || null,
          measured_against:
            "the label text before its colon; periods and spacing must match exactly, trailing spaces before the colon are allowed",
        },
      );
    });
    finalize(r);
  }

  // -------------------------------------------------------- 1-46 / 1-49 --------
  const DR_LABEL = "Rep. Dom.";
  const isDR = (s) => /^rep\W*dom\W*$/i.test(squash(foldAcc(s)));
  function fix1_46(r) {
    const lines = (r.found && r.found.lines) || [];
    const hit = lines.find((l) => isDR(String(l.label || "")));
    if (!hit) return;
    const got = String(hit.label).trim();
    addRow(
      r,
      'Dominican Republic label - exact text "' + DR_LABEL + '"',
      foldAcc(got) === DR_LABEL ? "pass" : "fail",
      { value: DR_LABEL, ...SRC.rule("one space between \"Rep.\" and \"Dom.\"") },
      { value: got, panel: r.found.panel || null, measured_against: "the country label before its colon" },
    );
    finalize(r);
  }
  function fix1_49(r, pageKey) {
    const els = pageElements(pageKey);
    const hits = els.filter((e) => /^\s*rep\W*dom/i.test(foldAcc(e.text)));
    if (!hits.length) return;
    hits.forEach((e, i) => {
      const got = e.text.split(":")[0].trim();
      addRow(
        r,
        'Dominican Republic label, instance ' + (i + 1) + ' of ' + hits.length + ' - exact text "' + DR_LABEL + '"',
        foldAcc(got) === DR_LABEL ? "pass" : "fail",
        { value: DR_LABEL, ...SRC.rule("one space between \"Rep.\" and \"Dom.\"") },
        { value: got, measured_against: "the country label before its colon" },
      );
    });
    finalize(r);
  }

  // -------------------------------------------------------------- 1-44 ---------
  const EU_CONSTRAINT = "an excipient that requires a specific labelling instruction must appear on the artwork";
  const PHARMACOPOEIA = /\b(BP|USP|Ph\.?\s?Eur\.?|IP|EP|JP)\b/gi;
  const tabletWord = (s) => s.replace(/\bcomprimidos\b/g, "tabletas").replace(/\bcomprimido\b/g, "tableta");
  // Grammatical gender follows the noun ("comprimido recubierto" = "tableta recubierta"),
  // so the -o/-a ending is not compared -- only the word stem and plural.
  const genderless = (w) => w.replace(/(o|a)(s?)$/, "$2");
  // Colour declaration word: Color / Colour / Colors / Colores / Colorante / Colorantes
  const COLOUR_WORD = /^\s*colou?r(?:e?s|antes?)?\s*:/i;
  const isColourLine = (s) => COLOUR_WORD.test(foldAcc(s));
  const isExcipLine = (s) => /excipientes?[\s.…]*c\.?\s*s\.?\s*p\.?/i.test(foldAcc(s));
  // Owner ruling 2026-11-26 (rule 1-44): the composition follows the QQ exactly, so a QQ base line such as
  // "En una base de crema c.s.p." is the excipient line itself and is NOT replaced by "Excipientes c.s.p.".
  const isBaseExcipLine = (s) => isExcipLine(s) || /^\s*en\s+(?:una\s+)?base\b.*\bc\.?\s*s\.?\s*p\.?/i.test(foldAcc(s));
  const isBasisLine = (s) => /\bcada\b.*\bcontiene\b/i.test(foldAcc(s));

  function qqfCompositionBlock() {
    if (qaNonInsertOverride) return reviewedQQBlock();
    // "[3] PARAGRAPH: Cada comprimido masticable sin recubrimiento contiene | Albendazol BP 400 mg | Excipientes c.s.p. | Colorante: Amarillo ocaso"
    const line = QQF.split(/\n/).find((l) => /\|/.test(l) && isBasisLine(l));
    if (!line) return null;
    const parts = line.replace(qaNonInsertOverride ? /^\s*(?:\[\d+\]\s*)?(?:PARAGRAPH|TABLE_HEADER|TABLE_ROW):\s*/i : /^.*?PARAGRAPH:\s*/i, "").split("|").map(squash).filter(Boolean);
    const blk = { raw: parts, basis: null, actives: [], excipients: null, colour: null };
    for (const p of parts) {
      if (!blk.basis && isBasisLine(p)) blk.basis = p;
      else if (isExcipLine(p)) blk.excipients = p;
      else if (isColourLine(p)) blk.colour = p;
      else blk.actives.push(p);
    }
    return blk;
  }
  function splitActive(s) {
    const t = squash(stripLeaders(s).replace(PHARMACOPOEIA, ""));
    const m = t.match(/^(.*?)\s+([\d]+(?:[.,]\d+)?)\s*([A-Za-zµ%/]+)\s*$/);
    return m ? { name: m[1], qty: m[2], unit: m[3] } : { name: t, qty: null, unit: null };
  }
  const colourName = (s) => normText(foldAcc(String(s)).replace(COLOUR_WORD, "").replace(PHARMACOPOEIA, ""));

  function artworkCompositionWindow(pageKey) {
    const els = pageElements(pageKey);
    const start = els.findIndex((e) => isBasisLine(e.text));
    if (start < 0) return null;
    let end = -1;
    for (let i = start + 1; i < els.length && i <= start + 12; i++)
      if (isColourLine(els[i].text)) { end = i; break; }
    if (end < 0) {
      for (let i = start + 1; i < els.length && i <= start + 12; i++)
        if (isExcipLine(els[i].text)) end = i;
    }
    if (end < 0) end = Math.min(els.length - 1, start + 3);
    return els.slice(start, end + 1).map((e) => e.text);
  }

  // SOP 3.4.1 -- legends for CARTON and INSERT only (never the foil).
  const SOP_341 = [
    { n: "Tartrazina", a: ["tartrazina", "tartrazine"], w: "[[PLACEHOLDER: SOP wording]]" },
    { n: "[[PLACEHOLDER: SOP wording]]", a: ["alcohol bencilico", "benzyl alcohol"], w: "[[PLACEHOLDER: SOP wording]]" },
    { n: "[[PLACEHOLDER: SOP wording]]", a: ["tetraciclina", "tetracycline"], w: "[[PLACEHOLDER: SOP wording]]" },
    { n: "[[PLACEHOLDER: SOP wording]]", a: ["acido acetil salicilico", "acido acetilsalicilico", "acetylsalicylic"], w: "[[PLACEHOLDER: SOP wording]]" },
    { n: "[[PLACEHOLDER: SOP wording]]", a: ["acetaminofen", "paracetamol"], w: "[[PLACEHOLDER: SOP wording]]" },
    { n: "Aspartame", a: ["aspartame", "aspartamo"], w: "[[PLACEHOLDER: SOP wording]]" },
    { n: "Opio, loperamida o [[PLACEHOLDER: SOP wording]]", a: ["opio", "loperamida", "[[PLACEHOLDER: SOP wording]]"], w: "[[PLACEHOLDER: SOP wording]]" },
    { n: "Gluten", a: ["gluten", "trigo", "avena", "cebada", "centeno", "triticale"], w: "Precaución contiene gluten" },
  ];
  // The legend is often split across several text elements, and the extractor
  // does not always return them in reading order, so presence is judged on the
  // legend's WORDS (every word of 3+ letters must appear on the component),
  // not on one contiguous string. Accents ignored.
  const wordsOf = (s) => normText(s).replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length >= 3);
  function legendPresent(legend, componentText) {
    const have = new Set(wordsOf(componentText));
    const need = wordsOf(legend);
    const missing = need.filter((w) => !have.has(w));
    return { ok: missing.length === 0, missing };
  }


  // ---- word-for-word helpers (approved 2026-10-05) ----
  // Dot leaders ("Acido Ursodesoxicolico ............300 mg") are the row-fill
  // dots that carry the eye from an ingredient to its amount: layout, not
  // wording, so they are dropped before any comparison (owner ruling
  // 2026-11-02). A lone full stop (an abbreviation) is untouched: 2+ only.
  const stripLeaders = (x) => String(x).replace(/\s*(?:\.{2,}|…+)\s*/g, " ");
  const stripPh = (x) => squash(stripLeaders(x).replace(PHARMACOPOEIA, " ").replace(/(?:^|\s)[\/.\s]+(?=\s|$)/g, " "));
  const tokens = (x) => normText(x).replace(/[:]/g, " ").split(/\s+/).filter(Boolean);
  // Basis sentence: QQF "comprimido(s)" is read as "tableta(s)" (plural kept), and
  // the ONE word right after it may differ only in its -o/-a gender ending.
  function compareBasis(qqf, art) {
    const qt = tokens(qqf), at = tokens(art);
    const adj = new Set();
    const qn = qt.map((w, i) => {
      if (w === "comprimido") { adj.add(i + 1); return "tableta"; }
      if (w === "comprimidos") { adj.add(i + 1); return "tabletas"; }
      return w;
    });
    // The word after "tableta(s)" is gender-insensitive on BOTH sides. It used to be
    // applied to the artwork side only unless the QQF said "comprimido", so a QQF that
    // already read "Cada tableta recubierta contiene:" failed against identical artwork
    // text (recubierta vs the artwork's genderless recubiert). Fixed 2026-11-13.
    qn.forEach((w, i) => { if (w === "tableta" || w === "tabletas") adj.add(i + 1); });
    const key = (w, i, isQ) => (isQ && adj.has(i)) || (!isQ && adjArt.has(i)) ? genderless(w) : w;
    const adjArt = new Set();
    at.forEach((w, i) => { if (w === "tableta" || w === "tabletas") adjArt.add(i + 1); });
    const qk = qn.map((w, i) => key(w, i, true)), ak = at.map((w, i) => key(w, i, false));
    // LCS for a readable missing/extra report
    const L = Array.from({ length: qk.length + 1 }, () => new Array(ak.length + 1).fill(0));
    for (let i = qk.length - 1; i >= 0; i--)
      for (let j = ak.length - 1; j >= 0; j--)
        L[i][j] = qk[i] === ak[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const missing = [], extra = [];
    let i = 0, j = 0;
    while (i < qk.length && j < ak.length) {
      if (qk[i] === ak[j]) { i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) missing.push(qn[i++]);
      else extra.push(at[j++]);
    }
    while (i < qk.length) missing.push(qn[i++]);
    while (j < ak.length) extra.push(at[j++]);
    return { ok: qk.join(" ") === ak.join(" "), missing, extra };
  }
  const colourWord = (x) => { const m = foldAcc(String(x || "")).match(/^\s*(colou?r(?:e?s|antes?)?)\s*:/i); return m ? m[1] : null; };
  // SOP 1.3.1 (owner, 2026-11-19): the label is "Color" for ONE colour component and "Colores" for several, whatever the QQ says
  // ("Colorante", "Colorantes", "Color" ...): the QQ's own word is not used.
  const sopColourWord = (nColours) => (nColours > 1 ? "Colores" : "Color");
  const sameWord = (x, y) => foldAcc(String(x || "")).toLowerCase() === foldAcc(String(y || "")).toLowerCase();
  // "Color" is accepted as valid Spanish even when the QQF itself says
  // "Colorante" -- approved explicitly by the team (the team lead, 2026-10-27, AC
  // #####): asked directly "the QQF word is actually Colorante and there is
  // no exception that says Color must be used" / "should I add a rule that
  // in Composition it should always say Color?", the manager's answer was
  // "Color is also spanish. it is ok to use this." This is NOT a blanket
  // "ignore the QQF" -- it only accepts the genuine Spanish forms Color
  // (singular) / Colores (plural) as interchangeable with Colorante/
  // Colorantes specifically. "Colour"/"Colours" (the British English
  // spelling, with a u) are deliberately NOT included here -- confirmed
  // 2026-10-27 the user caught this: Spanish has no "u" in this word and
  // pluralises with "-es", not "-s", so those are English forms, and this
  // file's own pre-existing wording elsewhere already states "English forms
  // always fail". Any other mismatch between the artwork and the QQF's own
  // word still fails as before.
  const colorColoranteEquivalent = (found, required) => {
    const f = foldAcc(String(found || "")).toLowerCase();
    const req = foldAcc(String(required || "")).toLowerCase();
    if (f === req) return true;
    const isColorFamily = (w) => /^color(es)?$/.test(w);
    const isColoranteFamily = (w) => /^colorantes?$/.test(w);
    return (isColorFamily(f) && isColoranteFamily(req)) || (isColoranteFamily(f) && isColorFamily(req));
  };
  // "Lago de eritrosina y dióxido de titanio BP" -> ["Lago de eritrosina", "dióxido de titanio"]
  function colourList(line) {
    const body = squash(String(line || "").replace(/^\s*[^:]*:/, ""));
    return stripPh(body).split(/\s*(?:,|;|\/|\s+y\s+|\s+e\s+|\s+and\s+)\s*/i).map(squash).filter(Boolean);
  }
  const colourKey = (x) => tokens(stripPh(x)).join(" ");
  // C1 -- every colourant in the QQF: direct colour rows of the ingredient table,
  // and colour rows inside any premix / ready-mix / colour sub-composition table.
  function qqfTableColourants() {
    const lines = QQF.split(/\n/);
    const out = [], seen = new Set();
    const SIGN = /^(particularidades|detalles|departamento|nombre|firma|producto|materia prima|ingredientes)\b/i;
    const COLOUR_NAME = /\b(lago|laca|oxido de hierro|dioxido de titanio|eritrosina|tartrazina|amarillo|rojo|azul|verde|negro|carmin|ponceau|indigo|quinoleina|caramelo|curcumina|riboflavina|clorofila|betacaroteno|sunset|allura|brilliant)\b/i;
    let section = null;
    const push = (name, from) => {
      let clean = squash(stripPh(String(name)
        .replace(/\([^)]*\)/g, " ")
        .replace(/^\s*contenido de colorante puro\s*/i, "")
        .replace(/^\s*colorantes?\s*/i, "")
        .replace(/[@*]+/g, " ")));
      // "Contenido de colorante puro (Tartrazina E-102, C.I. N.º #####)": the colourant's name is INSIDE the parentheses
      // (Opadry 02B22429 Amarillo, AC0000); dropping them left an empty name and the colourant was lost.
      if (!clean) {
        const inner = (String(name).match(/\(([^)]*)\)/) || [])[1] || "";
        clean = squash(stripPh(inner.split(/[,;]/)[0].replace(/E[\s-]?\d{3}[a-z]?/gi, " ").replace(/C\.?\s?I\..*$/i, " ")));
      }
      const norm = colourKey(clean);
      if (!norm || seen.has(norm)) return;
      seen.add(norm);
      out.push({ name: clean, norm, from: from || null });
    };
    for (const raw of lines) {
      const l = raw.replace(/^\[\d+\]\s*/, "");
      const h = l.match(/^TABLE_HEADER:\s*(.*)$/i);
      if (h) {
        const t = h[1].replace(/\[×\d+\]\s*$/, "").trim();   // "Composición de Opadry 02B22429 Amarillo[×2]"
        const m = t.match(/^\((.*)\)\s*(?:\||$)/) || t.match(/^composici[oó]n del?\s+(.+?):?\s*$/i);
        section = m ? squash(m[1]) : (/ingrediente activo|excipientes/i.test(t) ? "main" : section);
        continue;
      }
      if (/^PARAGRAPH:/i.test(l)) {
        const m = l.match(/^PARAGRAPH:\s*composici[oó]n del?\s+(.+?):\s*$/i);
        if (m) section = squash(m[1]);
        continue;
      }
      const r = l.match(/^TABLE_ROW:\s*(.*)$/i);
      if (!r) continue;
      const row = r[1];
      const [left, right = ""] = row.split(/\s=\s/);
      const cells = right.split("|").map(squash);
      let name = squash(String(left).replace(/^\d+\.\s*/, ""));
      if (!right) continue;
      if (/^\d+\.\s*$/.test(String(left).trim())) name = cells.shift() || "";   // "4. = Colorante Amarillo ocaso | IHS | ..."
      if (!name || SIGN.test(foldAcc(name)) || /^blank$/i.test(name)) continue;
      const all = foldAcc(name + " | " + cells.join(" | "));
      const isColour =
        /\bagente colorante\b|\bcolorante\b/i.test(all) ||
        /\bE\s?1\d\d[a-z]?\b/i.test(all) ||
        cells.some((c) => /^\d{5}$/.test(c)) ||
        (section && section !== "main" && COLOUR_NAME.test(foldAcc(name)));
      if (!isColour) continue;
      if (/\bNaCl\b|humedad|NaSO4/i.test(name)) continue;
      push(name, section && section !== "main" ? section : null);
    }
    return out;
  }

  // The other QQ tables are part of the formula too (owner 2026-11-20, "count both the tables"): the capsule-shell composition
  // (Gelatina, Metilparabeno sodico, Propilparabeno sodico, Lauril sulfato sodico, Agua purificada) and the coating-mixture / premix
  // compositions (Opadry ...). Their non-colourant components are excipients of the product, so a SOP 3.4.2 excipient that sits only in
  // one of them (the parabens of the capsule shell) must be declared, and its declaration is not an "extra name".
  function qqfSubTableComponents() {
    const out = [], seen = new Set();
    const SKIP = /^(ingredientes?|%|color|colorantes?|n\.?\s?[º°o]|tapa|cuerpo|color de la tapa|color del cuerpo|particul|particularidades|nombre|firma|producto|departamento|detalles)\b/i;
    // FIX 2026-11-23 (AC #####): the capsule-shell block can run through intermediate headers
    // ("Código de color", "COMPOSICIÓN", "COLOR UTILIZADO") and paragraphs (Tapa/Cuerpo, RD-188, TAMAÑO).
    // The old state machine switched OFF at the first of them, so the shell rows (Gelatina, Metilparabeno,
    // Propilparabeno ...) were never read. Once ON it now stays on until an explicit end marker.
    const END = /^(limitaciones|abreviaturas|particulares|particularidades|nota|notas)\b/i;
    const isMarker = (s) => /^\[[\u2191\u2190\u2193]/.test(String(s || "").trim());
    let on = false;
    for (const raw of QQF.split(/\n/)) {
      const l = raw.replace(/^\[\d+\]\s*/, "");
      const head = l.match(/^(?:TABLE_HEADER|PARAGRAPH):\s*(.*)$/i);
      if (head) {
        const t = head[1].replace(/\[×\d+\]/g, "").trim();
        const ft = foldAcc(t);
        if (/^composici[oó]n\s+d[eo]/i.test(ft) && !/^composici[oó]n\s+cualitativa/i.test(ft)) on = true;
        else if (on && END.test(ft)) on = false;
        else if (!on && /^TABLE_HEADER:/i.test(l)) on = false;
        continue;
      }
      if (!on) continue;
      const r = l.match(/^TABLE_ROW:\s*(.*)$/i);
      if (!r) continue;
      const parts = r[1].replace(/\[×\d+\]/g, "").split(/\s=\s/);
      let left = parts[0];
      const cells = (parts[1] || "").split("|").map((c) => squash(c));
      // Merged-cell rows: "Contenido de las cápsulas vacías = Gelatina | c.s.p." and
      // "[↑Contenido ...] = [↑...] | [↑...] | Agua purificada | 14-15%": the ingredient is the first
      // non-marker, non-numeric cell on the right.
      if (isMarker(left) || /^contenido\s+de\b/i.test(foldAcc(squash(left)))) {
        const c = cells.find((x) => x && !isMarker(x) && !/^[\d\s.,%\-–]+$/.test(x) && !/^c\.?s\.?p\b/i.test(foldAcc(x)));
        left = c || "";
      }
      const name = squash(stripPh(String(left).replace(/^\d+\.\s*/, "")).replace(/\(\s*[\/.\s]*\)/g, " "));
      if (!name || name.length < 4 || isMarker(name) || SKIP.test(foldAcc(name)) || /^[\d\s.,%]+$/.test(name) || /:\s/.test(name)) continue;
      const key = foldAcc(name).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, role: "excipiente", from_subtable: true });
    }
    return out;
  }

  // V1.4: authoritative non-insert composition comparison. Original insert
  // logic remains below and is not routed through this comparator.
  const reviewedQQSource = qqfSource();
  const reviewedQQ = reviewedQQSource.language === "es" ? String(reviewedQQSource.text || "") : "";
  const cleanQQ = s => squash(String(s || "").replace(/\[×\d+\]/g, "").replace(/[@*#]+/g, ""));
  // 150.0 and 150 are the same amount (owner ruling 2026-11-02): trailing
  // zeros of a decimal are dropped, so "150.0 mg" reads as "150 mg".
  const sameNumber = t => t.replace(/(\d+)[.,](\d*?)0*(?!\d)/g, (m, a, b) => (b ? a + "." + b : a));
  const strictCompositionKey = s => sameNumber(normText(stripPh(s)))
    .replace(/(\d)\s*(mg|mcg|µg|ug|ml|g|ui|iu)\b/g, "$1 $2")
    .replace(/excipientes?\s+c\.?\s*s\.?\s*p\.?/g, "excipientes c.s.p.")
    .replace(/[\s:]+$/g, "");
  const identityKey = s => normText(stripPh(cleanQQ(s))).replace(/\([^)]*\)/g, " ")
    .replace(/\b(?:eq\.?\s+a|equivalente\s+a|equivalentes\s+a|como|pellets\s+de)\b/g, " ")
    .replace(/\d+(?:[.,]\d+)?\s*(?:mg|g|mcg|µg|ug|ml|ui|iu|%)\b/g, " ")
    .replace(/[^a-z ]/g, " ").replace(/\bde\b/g, " ").split(/\s+/).filter(Boolean).sort().join(" ");
  const reviewedColourIdentity = s => normText(stripPh(cleanQQ(s)))
    .replace(/\([^)]*\)/g, " ").replace(/^(?:colorantes?|color|colores)\s*:?\s*/, "")
    .replace(/\b(?:lago|laca|de|supra)\b/g, " ").replace(/\s+/g, " ").trim();

  function splitCompositionParts(text) {
    return String(text || "").replace(/\s+(?=(?:Color|Colores|Colorante|Colorantes|Colour|Colors)\s*:)/gi, "|")
      .split(/\|/).map(cleanQQ).filter(Boolean);
  }
  function reviewedQQBlock() {
    const candidates = [];
    for (const line of reviewedQQ.split(/\n/)) {
      if (!/\b(?:PARAGRAPH|TABLE_HEADER)\s*:/i.test(line)) continue;
      const content = line.replace(/^\s*(?:\[\d+\]\s*)?(?:PARAGRAPH|TABLE_HEADER):\s*/i, "");
      if (!/^\s*Cada\b.*\bcontiene\b/i.test(foldAcc(content))) continue;
      const parts = splitCompositionParts(content);
      if (parts.length < 2) continue;
      const q = { raw: parts, basis: parts[0], actives: [], excipients: null, colour: null };
      const bm = parts[0].match(/^(.*?\bcontiene\s*:?)\s*(.*)$/i);
      if (bm) { q.basis = squash(bm[1]); if (bm[2]) parts.splice(1, 0, cleanQQ(bm[2])); }
      for (const part of parts.slice(1)) {
        if (isBaseExcipLine(part)) q.excipients = part;
        else if (isColourLine(part)) q.colour = part;
        else q.actives.push(part);
      }
      candidates.push(q);
    }
    const unique = [...new Map(candidates.map(q => [JSON.stringify(q.raw), q])).values()];
    return unique.length === 1 ? unique[0] : null;
  }
  function reviewedFormula() {
    const ingredients = [], colours = [], seen = new Set();
    let section = "main";
    const addColour = (name, from) => {
      const cleaned = cleanQQ(stripPh(name)).replace(/\([^)]*\)/g, " ")
        .replace(/^(?:colorantes?|color)\s+/i, "").trim();
      const norm = reviewedColourIdentity(cleaned);
      if (!norm || /^\d+$/.test(norm) || /contenido|humedad|nacl|naso4/i.test(norm) || seen.has(norm)) return;
      seen.add(norm); colours.push({name: squash(cleaned), norm, from});
    };
    for (const raw of reviewedQQ.split(/\n/)) {
      const line = raw.replace(/^\s*\[\d+\]\s*/, "");
      if (/^(?:PARAGRAPH|TABLE_HEADER):\s*(?:composici[oó]n\s+(?:de|del)|\()/i.test(line)) section = cleanQQ(line.replace(/^[^:]*:\s*/, ""));
      if (/^TABLE_HEADER:\s*(?:ingrediente activo|excipientes)/i.test(line)) section = "main";
      if (!/^TABLE_ROW:/i.test(line)) continue;
      const content = cleanQQ(line.replace(/^TABLE_ROW:\s*/, ""));
      const numbered = content.match(/^\d+\.?\s*=\s*(.*)$/);
      if (numbered) {
        const cells = numbered[1].split("|").map(cleanQQ);
        const name = cells[0];
        const role = cells.find(c => /^(?:activo|active|ingrediente activo|active ingredient|conservante(?: antimicrobiano)?|preservative(?: antimicrobial)?|antimicrobial preservative|agente colorante|colorante|colourant|colorant)\s*$/i.test(foldAcc(c))) || "";
        if (name && !/^blank$/i.test(name)) ingredients.push({name, role, section, cells});
        if (/^(?:agente colorante|colorante|colourant|colorant)$/i.test(role)) addColour(name, section);
        continue;
      }
      // Unnumbered premix/capsule colour tables: only a named pigment adjacent
      // to its CI/E number is an ingredient. Analytical specifications are not.
      // EXCEPT "Contenido de colorante puro (Tartrazina E-102, C.I. N.º #####) = 85 Mín.": that row names the pigment of a coating
      // mixture (Opadry 02B22429 Amarillo, AC0000); skipping it as a specification lost the colourant.
      const pure = content.match(/^contenido de colorante puro\s*\(([^)]*)\)/i);
      if (pure) {
        const nm = squash(pure[1].split(/[,;]/)[0].replace(/\bE[\s-]?\d{3}[a-z]?\b/gi, " ").replace(/\bC\.?\s?I\..*$/i, " "));
        if (nm) addColour(nm, section);
        continue;
      }
      if (/^(?:contenido|humedad|nacl|naso4|particularidades|departamento|nombre|firma)\b/i.test(foldAcc(content))) continue;
      const cells = content.split(/\||\s=\s/).map(cleanQQ);
      for (let i = 0; i < cells.length; i++) {
        if (!/\bE\s?1\d\d\b|\bC\.?\s*I\.?\b.*\d{5}/i.test(cells[i])) continue;
        const embedded = cells[i].replace(/\([^)]*\)/g, " ").trim();
        // The pigment name is the nearest cell to the LEFT that carries words:
        // "Dióxido de titanio USP/BP/Ph.Eur. = 9.50 | E171 | ..." -> the cell
        // before E171 is the quantity "9.50", the name is cells[0].
        let name = /[a-záéíóúñ]{3}/i.test(embedded) && !/^(?:E\s?\d|C\.?\s*I)/i.test(embedded) ? embedded : null;
        for (let k = i - 1; !name && k >= 0; k--) if (/[a-záéíóúñ]{3}/i.test(cells[k])) name = cells[k];
        if (name && !/^[\d.,%\s]+$/.test(name)) { addColour(name, section); break; }
      }
    }
    return {ingredients, colours};
  }
  function reviewedFrame(e) {
    const b = e.bbox_mm;
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) return null;
    const rot = ((Number(e.rotation_deg || 0) % 360) + 360) % 360;
    if (rot === 180) return [-b[2], -b[3], -b[0], -b[1]];
    if (rot === 90) return [-b[3], -b[2], -b[1], -b[0]];
    if (rot === 270) return [b[1], b[0], b[3], b[2]];
    return b;
  }
  // FIX 2026-11-25 (1-44): a QQ declaration printed in parentheses may wrap onto the next line of the
  // artwork ("(Como una mezcla estéril de Meropenem" / "trihidrato y carbonato de sodio)"). The QQ holds it
  // as ONE line, so the wrapped halves never matched it and the next declaration was matched in its place
  // (AC0000, AC0000, AC0000: 4 false fails). Join lines until the parentheses balance.
  function joinWrappedParenLines(lines) {
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      let cur = lines[i];
      const bal = (t) => (String(t).match(/\(/g) || []).length - (String(t).match(/\)/g) || []).length;
      if (/^\s*\(/.test(cur)) {
        let j = i;
        while (bal(cur) > 0 && j + 1 < lines.length && !/^\s*\(/.test(lines[j + 1])) {
          j++;
          cur = squash(cur + " " + lines[j]);
        }
        if (bal(cur) === 0) i = j; else cur = lines[i];
      }
      out.push(cur);
    }
    return out;
  }
  function reviewedArtworkWindows(pageKey) {
    const p = meta[pageKey];
    const elements = ((p && p.sections && p.sections.body) || []).filter(e => e && squash(e.text));
    const starts = elements.filter(e => /(?:^|\bcomposici[oó]n\s*:\s*)cada\b.*\bcontiene\b/i.test(foldAcc(squash(e.text))));
    return starts.map(start => {
      const b = reviewedFrame(start), rot = ((Number(start.rotation_deg || 0) % 360) + 360) % 360;
      let uncertain = !b || ![0,180].includes(rot);
      let chosen = [start];
      if (b) {
        const cand = elements.filter(e => e !== start && Number(e.rotation_deg || 0) === Number(start.rotation_deg || 0))
          .map(e => ({e, b: reviewedFrame(e)})).filter(o => o.b && o.b[1] >= b[1] - 0.3
            && Math.abs(o.b[0] - b[0]) < 5 && o.b[1] - b[1] < 38)
          .sort((a,c) => a.b[1]-c.b[1] || a.b[0]-c.b[0]);
        let bottom = b[3];
        let colourSeen = false, declStarted = false, colourWrapOpen = false;
        // a colour sentence that wraps ("Colores: Lago de Eritrosina y Dióxido de" / "Titanio") ends on a dangling connector: the next line continues it
        const dangling = (s) => /(?:\bde|\bdel|\by|\be|,)\s*$/i.test(squash(s));
        for (const o of cand) {
          if (o.b[1] - bottom > 3.5 || chosen.length >= 16) break;
          const t = normText(o.e.text);
          // After the colour line the composition ends, EXCEPT for the declaration heading that SOP 1.3.2 puts right below it
          // ("Color: Tartrazina" / "Excipientes de declaración obligatoria: ..."): chain that heading (and its wrapped lines)
          // in, otherwise the heading read as "printed elsewhere on the pack" (AC0000).
          if (colourSeen && !declStarted) {
            if (/^(?:excipientes?\s+de\s+declaraci|excipients?\s+with\s+decl)/.test(foldAcc(t))) declStarted = true;
            else if (!colourWrapOpen) break;
          }
          // The address block follows the composition on a label ("Fabricado en la India
          // por: / ExamplePharma Ltd. / ... / AC0000"). It is not composition;
          // chaining it in produced a bogus "unreferenced declaration" failure (AC0000).
          if (/^(?:via de|almacenamiento|conservar|producto medicinal|mantengase|registro|codigo|lote|fecha|vence|composicion|fabricado|ExamplePharma|india|para:|ac[0-9]+v)\b/.test(t) || isBasisLine(t)) break;
          chosen.push(o.e); bottom = Math.max(bottom, o.b[3]);
          if (isColourLine(o.e.text)) { colourSeen = true; colourWrapOpen = dangling(o.e.text); continue; }
          if (colourSeen && !declStarted) colourWrapOpen = dangling(o.e.text);
        }
      }
      const lines = chosen.flatMap(e => {
        const eb = reviewedFrame(e);
        const trailing = eb ? elements.filter(x => x !== e && !chosen.includes(x)
          && Number(x.rotation_deg || 0) === Number(e.rotation_deg || 0)
          && /^(?:\d+(?:[.,]\d+)?\s*(?:mg|g|mcg|µg|ug|ml|ui|iu|%)|c\.?\s*s\.?\s*p\.?)\s*$/i.test(squash(x.text)))
          .map(x=>({x,b:reviewedFrame(x)})).filter(o=>o.b && Math.abs(o.b[1]-eb[1])<0.6
            && o.b[0]>=eb[2]-0.2 && o.b[0]-eb[2]<25).sort((a,c)=>a.b[0]-c.b[0]) : [];
        const full = [e.text,...trailing.map(o=>o.x.text)].join(" ");
        return splitCompositionParts(full.replace(/^\s*composici[oó]n\s*:\s*/i, ""));
      });
      const m = lines[0].match(/^(.*?\bcontiene\s*:?)\s*(.*)$/i);
      if (m) { lines[0] = squash(m[1]); if (m[2]) lines.splice(1,0,squash(m[2])); }
      return {lines: joinWrappedParenLines(lines), elements: chosen, uncertain, panel: start.zone || null, rotation:rot};
    });
  }
  // Reading-order text blocks: elements on one line (same rotation, same
  // baseline band, horizontal gap < 8 mm) are joined into a segment; segments
  // are chained downwards when the next one starts at the same left edge
  // (±3 mm) within 3.5 mm. Each chain is one legend/paragraph as printed.
  function reviewedReadingBlocks(pageKey, maxGap = 8) {
    const p = meta[pageKey];
    const els = ((p && p.sections && p.sections.body) || [])
      .filter(e => e && squash(e.text) && reviewedFrame(e))
      .map(e => ({t: squash(e.text), rot: ((Number(e.rotation_deg || 0) % 360) + 360) % 360, b: reviewedFrame(e)}));
    const blocks = [];
    for (const rot of [...new Set(els.map(e => e.rot))]) {
      const g = els.filter(e => e.rot === rot).sort((a, c) => a.b[1] - c.b[1] || a.b[0] - c.b[0]);
      const segs = [];
      for (const e of g) {
        const s = segs.find(x => Math.abs(x.y0 - e.b[1]) < 0.6 && e.b[0] >= x.x1 - 0.5 && e.b[0] - x.x1 < maxGap);
        if (s) { s.parts.push(e); s.x1 = Math.max(s.x1, e.b[2]); s.y1 = Math.max(s.y1, e.b[3]); }
        else segs.push({x0: e.b[0], x1: e.b[2], y0: e.b[1], y1: e.b[3], parts: [e]});
      }
      segs.sort((a, c) => a.y0 - c.y0 || a.x0 - c.x0);
      const used = new Set();
      for (let i = 0; i < segs.length; i++) {
        if (used.has(i)) continue;
        const chain = [segs[i]]; used.add(i);
        for (let j = i + 1; j < segs.length; j++) {
          if (used.has(j)) continue;
          const last = chain[chain.length - 1];
          if (Math.abs(segs[j].x0 - chain[0].x0) < 3 && segs[j].y0 - last.y1 < 3.5 && segs[j].y0 >= last.y0) { chain.push(segs[j]); used.add(j); }
        }
        blocks.push(chain.map(s => s.parts.sort((a, c) => a.b[0] - c.b[0]).map(x => x.t).join(" ")).join(" "));
      }
    }
    return blocks;
  }
  function reviewedFix1_44(r, pageKey, componentType) {
    // Clear legacy findings so an obsolete matcher cannot defeat an exception.
    r.evidence = []; r.failed_constraints = [];
    r.verdict = "needs_review"; r.comparison_revision = "V1.4-20261006";
    delete r.qqf_comparison_note; delete r.formatting_dimensions_not_checked;
    const q = reviewedQQBlock(), formula = reviewedFormula(), wins = reviewedArtworkWindows(pageKey);
    r.found = {component_type:componentType, composition_present:wins.length > 0,
      qqf_source:reviewedQQSource.origin, qqf_language:reviewedQQSource.language,
      qq_composition_text:formula.ingredients, artwork_composition_text:wins.map(w=>w.lines.join(" / ")).join(" || "),
      composition_block_comparison:{qqf_block:q && q.raw, qqf_basis:q && q.basis, artwork_blocks:wins.map(w=>w.lines), qqf_formula_colourants:formula.colours}};
    const put = (constraint, verdict, expected, found, panel) => addRow(r,constraint,verdict,
      {value:expected,...SRC.qqf("Spanish composition; approved SOP exceptions applied before comparison")},
      {value:found,...(panel ? {panel} : {})});
    // WH is only defined further down (different scope); reading it here threw "WH is not defined" whenever the QQ was missing.
    const WHQ = ((safeFirst("Artwork Webhook V2") || {}).body) || {};
    put("Spanish QQ reference is available", reviewedQQ ? "pass" : "fail", "Spanish QQ required",
      reviewedQQ ? reviewedQQSource.origin : "FAIL — no reference: Spanish QQ did not reach this node" + (WHQ && String(WHQ.qqf_data_available) !== "True" ? " (the webhook carried no QQ: qqf_data_available=" + WHQ.qqf_data_available + ", qqf_download_url empty=" + !WHQ.qqf_download_url + " - the CRM has no QQ record linked to this product)" : ""));
    if (!reviewedQQ) { r.note = "FAIL — no reference. Upload the Spanish QQ and rerun."; finalize(r); return; }
    if (!q || !q.basis || !q.actives.length) {
      put("Spanish QQ composition can be parsed unambiguously", "needs_review", "one complete basis and ingredient declaration", "composition missing, incomplete or ambiguous");
      r.note = "Needs Review — the Spanish QQ reached the node, but its composition could not be parsed safely.";
      finalize(r); return;
    }
    const required = COMPOSITION_REQUIRED_BY_SOP.some(x => x.re.test(String(componentType)));
    if (!wins.length) {
      const els = pageElements(pageKey);
      const hasMarker = els.some(e => /composici[oó]n|excipientes|contiene/i.test(e.text));
      put("artwork composition can be identified", required && els.length && !hasMarker ? "fail" : "needs_review",
        q.basis, "no usable composition block; content and formatting were not evaluated");
      finalize(r); return;
    }
    const preservativeIngredients = formula.ingredients.filter(x => /^(?:conservante(?: antimicrobiano)?|preservative(?: antimicrobial)?|antimicrobial preservative)$/i.test(foldAcc(x.role)));
    const preservatives = preservativeIngredients.map(x=>identityKey(x.name));
    const isPreservativeDeclaration = text => preservatives.includes(identityKey(text));
    const wantedActives = q.actives.filter(a=>!isPreservativeDeclaration(a));
    put('QQ composition avoids "comprimido(s)"', /\bcomprimidos?\b/i.test(foldAcc(q.raw.join(" "))) ? "fail" : "pass",
      '"tableta(s)"; QQ correction required if "comprimido(s)" appears', q.raw.join(" / "));
    if (q.base_replacement) put("approved base declaration replacement", "pass", "Excipientes c.s.p.", q.base_replacement + " → Excipientes c.s.p.");
    const qColours = q.colour ? colourList(q.colour) : [];
    // SOP 1.3.2 Capsule Exception: colours of a HARD gelatin capsule shell are
    // not listed after the excipients line. Shell colourants are therefore not
    // expected in the QQ declaration or on the artwork (their SOP 3.4.1
    // warnings, e.g. Tartrazina, are still required and checked below).
    const hardCapsule = /c[aá]psulas?\b/i.test(foldAcc(q.basis)) && !/blanda|soft/i.test(foldAcc(q.basis));
    const shellColours = hardCapsule ? formula.colours.filter(c=>/c[aá]psula/i.test(foldAcc(c.from || ""))) : [];
    const expectedColours = formula.colours.filter(c=>!shellColours.includes(c));
    if (shellColours.length)
      put("hard gelatin capsule shell colours are not listed (SOP 1.3.2 capsule exception)", qColours.some(n=>shellColours.some(c=>reviewedColourIdentity(n)===c.norm)) ? "fail" : "pass",
        "no capsule-shell colour in the composition", (q.colour || "no QQ colour declaration") + " | shell colours: " + shellColours.map(c=>c.name).join(", "));
    // Owner ruling 2026-11-12: SOP 1.3.2 only fixes the FORMAT of a colour line ("Color: Name", "and",
    // capital letter). It does not require a formula colourant to be declared; a colour must appear only
    // where an SOP list requires it (3.4 warning list, checked separately). So a formula colourant missing
    // from the QQ text is no longer a failure. A colour the QQ DOES declare is still checked against the formula.
    if (qColours.length) {
      // A colour named in the QQ declaration may sit INSIDE another formula row instead of having its own colourant row:
      // "Dióxido de titanio" is part of a white coating mixture ("Opadry 03B28796 Blanco") and is only listed in its sub-composition,
      // or not at all. Such a colour is confirmed by the formula, not an extra name (AC0000: Óxido rojo de hierro y dióxido de titanio).
      const whiteMix = formula.ingredients.some(x => /opadry|recubrimiento|film coat/i.test(foldAcc(x.name)) && /blanc[oa]|white/i.test(foldAcc(x.name)));
      const inWhiteMix = n => whiteMix && /^dioxido titanio/.test(reviewedColourIdentity(n));
      const extra = qColours.filter(n=>!expectedColours.some(c=>reviewedColourIdentity(n)===c.norm) && !shellColours.some(c=>reviewedColourIdentity(n)===c.norm) && !inWhiteMix(n));
      put("colours declared in the QQ composition are in the formula", extra.length ? "fail" : "pass",
        expectedColours.map(c=>c.name).join(", ") || "no formula colourant",
        q.colour + (extra.length ? " | formula identity unconfirmed: " + extra.join(", ") : ""));
    }
    wins.forEach((w, wi) => {
      const tag = " — block " + (wi+1) + " of " + wins.length;
      if (w.uncertain || w.lines.length < 2) {
        put("composition reading order is reliable"+tag, "needs_review", "reliable geometry and reading order", "rotation or bounding boxes require manual verification", w.panel);
        return;
      }
      const basis = w.lines[0], cmp = compareBasis(q.basis,basis);
      put("composition basis matches the exact Spanish QQ text"+tag, cmp.ok ? "pass" : "fail", q.basis, basis, w.panel);
      // The table role is matched as a whole value: Tensioactivo is not Activo.
      // The "Excipientes de declaración obligatoria: - <names>" block (SOP 1.3.2) closes the
      // composition and is judged by its own rows below; it is not an unreferenced
      // composition line. On a sticker it may wrap onto a second line, so everything from
      // the heading to the end of the window belongs to it.
      const declAt = w.lines.findIndex((l) => /excipientes?\s+de\s+declaraci|excipients?\s+with\s+decl/.test(normText(foldAcc(l))));
      const compLines = declAt > 0 ? w.lines.slice(0, declAt) : w.lines;
      const actual = compLines.slice(1).filter(s=>!isBaseExcipLine(s) && !isColourLine(s));
      const used = new Set(); const positions = [];
      for (const a of wantedActives) {
        const want = strictCompositionKey(a);
        let idx = actual.findIndex((x,i)=>!used.has(i) && strictCompositionKey(x)===want);
        const direct = idx >= 0;
        const qa = splitActive(a), key = identityKey(qa.name);
        if (idx < 0) {
          const ids = actual.map((x,i)=>({x,i})).filter(o=>!used.has(o.i) && identityKey(splitActive(o.x).name)===key);
          // Prefer the API amount over its pellet/carrier name.
          const amount = a.match(/\d+(?:[.,]\d+)?\s*(?:mg|g|mcg|µg|ug|ml|ui|iu)\b/i);
          const candidate = ids.find(o=>amount && strictCompositionKey(o.x).includes(strictCompositionKey(amount[0]))) || ids[0];
          if (candidate) idx = candidate.i;
        }
        const matched = idx >= 0 ? actual[idx] : "not found";
        if (idx >= 0) {used.add(idx); positions.push(w.lines.indexOf(actual[idx]));}
        // An API in an equivalent declaration establishes presence, but never
        // overrides a separate failure for the exact printed wording.
        put('ingredient identity "'+qa.name+'"'+tag, idx >= 0 ? "pass" : "fail", qa.name, matched,w.panel);
        put('composition wording "'+qa.name+'"'+tag, direct ? "pass" : "fail", stripPh(a),matched,w.panel);
      }
      // A carrier/pellet declaration is supported only by an explicit QQ row
      // or footnote. No chemical equivalence is inferred from fuzzy name scores.
      for (let i=0;i<actual.length;i++) {
        if (used.has(i)) continue;
        const key = identityKey(actual[i]);
        const sourceRow = formula.ingredients.find(x=>/^(?:activo|active|ingrediente activo|active ingredient)$/i.test(foldAcc(x.role)) && identityKey(x.name)===key);
        if (sourceRow && /pellets/i.test(actual[i]) && /pellets/i.test(sourceRow.name)) {
          const qtyName = wantedActives.find(a=>identityKey(a)===key);
          if (!qtyName) continue;
          const qqSupport = reviewedQQ.split(/\n/).some(l=> /PARAGRAPH:/i.test(l) && normText(l).includes(normText(splitActive(qtyName).name)) && /pellets|equival|contienen/i.test(l));
          if (qqSupport) {used.add(i);put("QQ supports the carrier/API identity"+tag,"pass",sourceRow.name,actual[i],w.panel);}
        }
      }
      const excip = w.lines.find(isBaseExcipLine);
      if (q.excipients) put("excipients declaration matches after approved exceptions"+tag,
        excip && strictCompositionKey(excip)===strictCompositionKey(q.excipients) ? "pass" : "fail",q.excipients,excip || "not found",w.panel);
      // The colour sentence can wrap onto the next line ("Colores: Lago de Eritrosina y Dióxido de" / "Titanio", AC0000 foil): while the text
      // so far ends on a dangling "de" / "del" / "y" / "e" / comma, the next line is its continuation (at most two more lines).
      const colourAt = w.lines.findIndex(isColourLine);
      const colourCont = new Set();
      let colour = colourAt >= 0 ? w.lines[colourAt] : undefined;
      for (let k = colourAt + 1; colour && k < w.lines.length && k <= colourAt + 2 && /(?:\bde|\bdel|\by|\be|,)\s*$/i.test(colour.trim()); k++) {
        colour = colour.trim() + " " + String(w.lines[k]).trim();
        colourCont.add(w.lines[k]);
      }
      const ac = colour ? colourList(colour) : [];
      if (shellColours.length && ac.some(n=>shellColours.some(c=>reviewedColourIdentity(n)===c.norm)))
        put("artwork does not list capsule-shell colours (SOP 1.3.2)"+tag, "fail", "no capsule-shell colour after the excipients line", colour, w.panel);
      if (qColours.length || ac.length) {
        const qw=colourWord(q.colour), aw=colourWord(colour);
        const reqWord = sopColourWord(qColours.length || colourList(q.colour).length || 1);
        put("colour declaration word follows the SOP (Color for one colour, Colores for several; the QQ word is not used)"+tag, aw && sameWord(aw, reqWord) ? "pass" : "fail",reqWord + (qw ? " (the QQ says \"" + qw + "\", which is not used)" : ""),aw || "not found",w.panel);
        put("colour names and order match Spanish QQ"+tag, qColours.map(colourKey).join("|")===ac.map(colourKey).join("|") ? "pass" : "fail",qColours.join(" / "),ac.join(" / ") || "not found",w.panel);
      }
      const extras = actual.filter((x,i)=>!used.has(i) && !isPreservativeDeclaration(x) && !colourCont.has(x));
      put("no unreferenced composition declaration"+tag,extras.length ? "fail" : "pass", "QQ declarations plus supported carrier identity",extras.join(" / ") || "none",w.panel);
      const ph = w.lines.filter(x=> {PHARMACOPOEIA.lastIndex=0;return PHARMACOPOEIA.test(x);});
      put("no pharmacopoeia printed in composition"+tag,ph.length ? "fail" : "pass","omit BP / USP / Ph. Eur. / IP / EP / JP",ph.join(" / ") || "none",w.panel);
      const printedPres = actual.filter(isPreservativeDeclaration);
      put("no formula-role preservative printed"+tag,printedPres.length ? "fail" : "pass", "omit ingredients explicitly classified as preservatives in QQ; active salts remain active",printedPres.join(" / ") || "none",w.panel);
      const salt = [];
      w.lines.forEach((line,i)=> {
        const at = foldAcc(line).search(/\b(?:eq\.?|equivalente)\b/i);
        const quantityEnd = /\d+(?:[.,]\d+)?\s*(?:mg|g|mcg|µg|ug)\s*$/i;
        if (at>0 && quantityEnd.test(line.slice(0,at))) salt.push(line);
        if (at===0 && i>1 && quantityEnd.test(w.lines[i-1])) salt.push(w.lines[i-1]+" / "+line);
      });
      put("salt weight omitted when an equivalent API weight is stated"+tag,salt.length ? "fail" : "pass", "salt name without weight; equivalent API weight only",salt.join(" / ") || "none",w.panel);
      const sequence=[0,...positions,...(excip ? [w.lines.indexOf(excip)] : []),...(colour ? [colourAt] : [])];
      put("composition elements follow QQ order"+tag,sequence.every((x,i)=>i===0 || x>sequence[i-1]) ? "pass" : "fail",q.raw.join(" / "),w.lines.join(" / "),w.panel);
      // These QQ inputs contain text only, with layout collapsed upstream.
      // Keep a review verdict for the query's remaining mandatory dimensions.
      put("required composition formatting verified"+tag,"needs_review",
        "QQ line breaks, indentation, spacing and punctuation",
        "text content compared; original QQ layout unavailable to verify all formatting",w.panel);
    });
    if (/carton/i.test(String(componentType))) {
      const names = [...formula.ingredients, ...formula.colours].map(x=>normText(x.name));
      // Two readings: the usual one (items up to 8 mm apart on one line are one segment) and a tight one
      // (2.5 mm). A legend printed beside another column (AC0000: the wrapped alcohol legend sits 4 mm
      // from the 'Bolivia :' / 'Venezuela :' lines of the registration block) is read into the wrong
      // sentence by the wide reading; the tight one keeps it whole. Either reading may confirm it.
      const blocks = [...reviewedReadingBlocks(pageKey), ...reviewedReadingBlocks(pageKey, 2.5)];
      for (const legend of SOP_341) {
        const hasWord = (nm, a) => new RegExp("(^|[^a-z0-9])" + normText(a).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^a-z0-9]|$)").test(nm);
        if (!names.some(name=>legend.a.some(a=>hasWord(name, a)))) continue;
        const canonical = s=>normText(s).replace(/[^a-z0-9]+/g," ").trim();
        const need = canonical(legend.w);
        // Coherent adjacent lines, keeping every negation and numeric age.
        let present = false;
        // Matched inside reading-order blocks built from geometry, because the
        // extractor's element order is not reading order (a wrapped legend's
        // second line can come back before its first).
        for (const b of blocks) if ((" "+canonical(b)+" ").includes(" "+need+" ")) { present = true; break; }
        put("SOP 3.4.1 complete legend for "+legend.n,present ? "pass" : "fail",legend.w,present ? "complete ordered legend present" : "required complete legend not found; negations and ages retained");
      }

      // SOP 1.3.2 "Excipients with declaration" (owner ruling 2026-11-02, any carton):
      // when the QQ formula contains an excipient from the SOP 3.4 warning list, the
      // Spanish carton must print the heading "Excipientes de declaración obligatoria:"
      // just below the composition, followed by the NAMES of those excipients only.
      const nonActive = formula.ingredients.filter((x) => !/^(?:activo|active|ingrediente activo|active ingredient)$/i.test(foldAcc(x.role || "")));
      const declNames = [...nonActive, ...formula.colours, ...qqfSubTableComponents()];
      const declRequired = [];
      // SOP 3.4: "Excipients requiring mandatory warnings, as specified in section 3.4.2,
      // must be listed in the composition on the secondary packaging, including the carton
      // and label" (the warning TEXT is insert-only; the carton lists the NAME). The list is
      // the SOP's own 3.4.2 table (Nombre column, 56 groups), read from the SOP document
      // (V.2, 2026-11-02) -- not the 41-entry list used for the insert legends. Each row
      // carries its route and whether its threshold is "Zero". Sodium and potassium are left
      // out: their rows are all dose thresholds and "sodio" would match every sodium salt.
      const DECL_TABLE = [{"n":"Aprotinina","p":["aprotinina"],"rows":[{"r":"topical","z":true}]},{"n":"Aceite de Arachis (aceite de cacahuete)","p":["aceite de arachis","cacahuete","cacahuate"],"rows":[{"r":"all","z":true}]},{"n":"Aspartamo (E 951)","p":["aspartamo"],"rows":[{"r":"oral","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["tartrazina","amarillo anaranjado","amarillo ocaso","azorrubina","carmoisina","amaranto","ponceau","cochinilla","negro brillante","colorantes azoicos"],"rows":[{"r":"oral","z":true}]},{"n":"Bálsamo de Perú","p":["balsamo de peru"],"rows":[{"r":"topical","z":true}]},{"n":"Cloruro de benzalconio","p":["benzalconio"],"rows":[{"r":"all","z":true},{"r":"ocular","z":true},{"r":"nasal","z":true},{"r":"inhalation","z":true},{"r":"cutaneous","z":true},{"r":"oromucosal rectal and vaginal","z":true}]},{"n":"Acido benzoico","p":["acido benzoico","benzoato"],"rows":[{"r":"all","z":true},{"r":"oral parenteral","z":true},{"r":"topical","z":true},{"r":"topical","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["alcohol bencilico"],"rows":[{"r":"all","z":true},{"r":"oral parenteral","z":true},{"r":"oral parenteral","z":true},{"r":"oral parenteral","z":true},{"r":"oral parenteral","z":true},{"r":"topical","z":true}]},{"n":"Aceite de bergamota que contiene bergapteno","p":["bergamota","bergapteno"],"rows":[{"r":"topical","z":true}]},{"n":"Ácido bórico (y boratos)","p":["acido borico","borato"],"rows":[{"r":"all","z":false},{"r":"all","z":false},{"r":"all","z":false}]},{"n":"Bronopol","p":["bronopol"],"rows":[{"r":"topical","z":true}]},{"n":"Butil hidroxianisol (E 320)","p":["butil hidroxianisol","butilhidroxianisol"],"rows":[{"r":"topical","z":true}]},{"n":"Butil hidroxitolueno (E 321)","p":["butil hidroxitolueno","butilhidroxitolueno"],"rows":[{"r":"topical","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]] incluyendo alcohol cetílico","p":["cetoestearilico","alcohol cetilico"],"rows":[{"r":"topical","z":true}]},{"n":"Chlorocresol","p":["clorocresol","chlorocresol"],"rows":[{"r":"topical parenteral","z":true}]},{"n":"Ciclodextrinas","p":["ciclodextrina","alfadex","betadex"],"rows":[{"r":"all","z":false},{"r":"oral","z":false},{"r":"parenteral","z":false}]},{"n":"Dextranos","p":["dextrano"],"rows":[{"r":"parenteral and inhalation","z":true}]},{"n":"Dimetilsulfóxido","p":["dimetilsulfoxido"],"rows":[{"r":"topical","z":true}]},{"n":"Etanol","p":["etanol","alcohol etilico"],"rows":[{"r":"oralparenteralinhalation","z":true},{"r":"oralparenteralinhalation","z":false},{"r":"oralparenteralinhalation","z":false},{"r":"cutaneous","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["formaldehido"],"rows":[{"r":"topical","z":true},{"r":"oral","z":true}]},{"n":"Fragancias que contienen alérgenos*(Ver apéndice)","p":["fragancia"],"rows":[{"r":"topical","z":true}]},{"n":"Fructosa","p":["fructosa"],"rows":[{"r":"oral parenteral","z":true},{"r":"oral","z":true},{"r":"intravenous iv","z":true},{"r":"oral parenteral other than iv","z":false}]},{"n":"Galactosa","p":["galactosa"],"rows":[{"r":"oral parenteral","z":true},{"r":"oral parenteral","z":false}]},{"n":"Glucosa","p":["glucosa"],"rows":[{"r":"oral","z":true},{"r":"oral parenteral","z":false},{"r":"oral liquids lozenges and chewable tablets","z":true}]},{"n":"Glicerol (E 422)","p":["glicerol","glicerina"],"rows":[{"r":"oral","z":false},{"r":"rectal","z":false}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["heparina"],"rows":[{"r":"parenteral","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["azucar invertido"],"rows":[{"r":"oral","z":true},{"r":"oral","z":false},{"r":"oral liquids lozenges and chewable tablets","z":true}]},{"n":"Lactitol (E 966)","p":["lactitol"],"rows":[{"r":"oral","z":true},{"r":"oral","z":false}]},{"n":"Lactosa","p":["lactosa"],"rows":[{"r":"oral","z":true},{"r":"oral","z":false}]},{"n":"LátexGoma natural de látex","p":["latex"],"rows":[{"r":"all","z":true}]},{"n":"Aceite de castor","p":["polioxil","ricinoleato de macrogolglicerol","cremophor"],"rows":[{"r":"parenteral","z":true},{"r":"oral","z":true},{"r":"topical","z":true}]},{"n":"Maltitol","p":["maltitol","isomalt"],"rows":[{"r":"oral","z":true},{"r":"oral","z":false}]},{"n":"Manitol (E 421)","p":["manitol","mannitol"],"rows":[{"r":"oral","z":false}]},{"n":"Compuestos mercuriales","p":["tiomersal","fenilmercurio","mercuri"],"rows":[{"r":"ocular","z":true},{"r":"topical","z":true},{"r":"parenteral","z":true},{"r":"parenteral","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["hidroxibenzoato","parabeno","paraben"],"rows":[{"r":"oraloculartopical","z":true},{"r":"parenteral inhalation","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["fenilalanina"],"rows":[{"r":"all","z":true}]},{"n":"Tampon fosfato","p":["tampon fosfato"],"rows":[{"r":"ocular","z":true}]},{"n":"Polisorbatos","p":["polisorbato"],"rows":[{"r":"parenteral","z":true},{"r":"","z":false},{"r":"","z":false},{"r":"topical","z":true}]},{"n":"Prolina","p":["prolina"],"rows":[{"r":"all routes of administration","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol","p":["propilenglicol","propilen glicol"],"rows":[{"r":"all","z":false},{"r":"oral parenteral","z":false},{"r":"oral parenteral","z":false},{"r":"oral parenteral","z":false},{"r":"oral parenteral","z":false},{"r":"oral parenteral","z":false},{"r":"cutaneous","z":false},{"r":"cutaneous","z":false}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["aceite de sesamo"],"rows":[{"r":"all","z":true}]},{"n":"Laurilsulfato de sodio","p":["laurilsulfato"],"rows":[{"r":"cutaneous","z":true}]},{"n":"Acido sórbico (E 200) y sus sales","p":["acido sorbico","sorbato"],"rows":[{"r":"topical","z":true}]},{"n":"Sorbitol (E 420)","p":["sorbitol"],"rows":[{"r":"oral parenteral","z":true},{"r":"intravenous iv","z":true},{"r":"oral parenteral other than iv","z":false},{"r":"oral","z":false}]},{"n":"Aceite de sojaAceite de soja hidrogenado","p":["aceite de soja"],"rows":[{"r":"all","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["alcohol estearilico"],"rows":[{"r":"topical","z":true}]},{"n":"Sacarosa","p":["sacarosa"],"rows":[{"r":"oral","z":true},{"r":"oral","z":false},{"r":"oral liquids lozenges and chewable tablets","z":true}]},{"n":"Sulfitos","p":["sulfito","bisulfito","[[PLACEHOLDER: SOP wording]]","dioxido de azufre"],"rows":[{"r":"oralparenteralinhalation","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]] (que contiene gluten)","p":["almidon de trigo"],"rows":[{"r":"oral","z":true}]},{"n":"Grasa de lana (lanolina)","p":["lanolina","grasa de lana"],"rows":[{"r":"topical","z":true}]},{"n":"Xilitol (E 967)","p":["xilitol"],"rows":[{"r":"oral","z":false}]},{"n":"Ácido salicílico","p":["acido salicilico"],"rows":[{"r":"topical","z":false}]},{"n":"Chlorobutanol","p":["clorobutanol","chlorobutanol"],"rows":[{"r":"","z":false}]},{"n":"Paraformaldehído","p":["paraformaldehido"],"rows":[{"r":"topical","z":false}]},{"n":"Polioles","p":["poliol"],"rows":[{"r":"oral","z":false}]},{"n":"Urea","p":["urea"],"rows":[{"r":"topical intravenous","z":false}]}];
      const dfText = foldAcc(String(((safeFirst("Artwork Webhook V2").body) || {}).dosage_form || "")).toLowerCase();
      const prodRoutes = [];
      if (/inject|parenteral|infus|inyect/.test(dfText)) prodRoutes.push("parenteral", "intravenous");
      if (/tablet|capsul|oral|suspens|syrup|jarabe|elixir|sachet|granul|powder for oral/.test(dfText) && !/inject|parenteral/.test(dfText)) prodRoutes.push("oral");
      if (/cream|crema|ointment|unguent|gel|lotion|locion|topical|cutaneous|paste|foam|shampoo/.test(dfText)) prodRoutes.push("topical", "cutaneous");
      if (/ophthalm|oftalm|eye|ocular/.test(dfText)) prodRoutes.push("ocular");
      if (/nasal/.test(dfText)) prodRoutes.push("nasal");
      if (/inhal|aerosol/.test(dfText)) prodRoutes.push("inhalation");
      if (/rectal|supposit/.test(dfText)) prodRoutes.push("rectal");
      const rowApplies = (rt) => /\ball\b/.test(rt) || !prodRoutes.length || prodRoutes.some((r) => rt.includes(r));
      for (const g of DECL_TABLE) {
        const hit = declNames.find((x) => g.p.some((pt) => normText(x.name).includes(pt)));
        if (!hit || declRequired.some((d) => normText(d.qq) === normText(hit.name))) continue;
        const applicable = g.rows.filter((r) => rowApplies(r.r));
        if (!applicable.length) continue;
        declRequired.push({ g, qq: hit.name, thresholdDep: !applicable.some((r) => r.z) });
      }
      const DECL_SRC = SRC.sop("1.3.2", "Excipients with declaration: mandatory when an SOP 3.4 warning-list excipient is in the QQ formula; Spanish pack text 'Excipientes de declaración obligatoria:' just below the composition");
      const putDecl = (c, v, e, f) => addRow(r, c, v, { value: e, ...DECL_SRC }, { value: f });
      if (!declRequired.length) {
        putDecl("excipients with declaration", "pass", "no SOP 3.4 warning-list excipient in the QQ formula, so no declaration is required", "none required");
      } else {
        const headRe = /excipientes?\s+de\s+declaracion\s+obligatoria/; // normText turns the colon into a space
        const decBlocks = reviewedReadingBlocks(pageKey);
        const headBlock = decBlocks.find((b) => headRe.test(normText(b)));
        putDecl('heading "Excipientes de declaración obligatoria:" is printed', headBlock ? "pass" : "fail",
          "Excipientes de declaración obligatoria:", headBlock ? "heading present" : "heading not found on this component");
        const afterHead = headBlock ? normText(headBlock).split(headRe).slice(1).join(" ") : "";
        for (const d of declRequired) {
          const listed = !!headBlock && [normText(d.qq), ...d.g.p].some((a) => a && afterHead.includes(a));
          putDecl('declared excipient "' + d.g.n + '" (QQF: ' + d.qq + ") is listed under the heading",
            listed ? "pass" : d.thresholdDep ? "needs_review" : "fail",
            d.g.n, listed ? "listed" : (headBlock ? "not listed under the heading" : "no heading, so not listed") +
              (d.thresholdDep ? " (SOP 3.4.2 applies this one only above a dose threshold; amounts not evaluated)" : ""));
        }
        if (headBlock) {
          const tail = afterHead.replace(/\s+/g, " ");
          const hasQuantity = /\d+(?:[.,]\d+)?\s*(?:mg|g|mcg|ml|%)\b/.test(tail.slice(0, 200));
          putDecl("declaration lists names only (no quantities)", hasQuantity ? "fail" : "pass", "names only", hasQuantity ? "a quantity follows the heading" : "names only");
        }
      }
      // Only excipients that are in the QQ AND on the SOP 3.4.2 list may be shown under the
      // heading (owner, 2026-11-03). Anything else printed there is an extra name. The names are
      // read from the composition window, from the heading to the end of the window; a name is
      // accepted when it is a required excipient's QQ name or its SOP group name (loose naming is
      // right, because it is the same product's excipient).
      const heading = /excipientes?\s+de\s+declaraci|excipients?\s+with\s+decl/;
      const declWin = wins.find((w) => w.lines.some((l) => heading.test(normText(foldAcc(l)))));
      if (declWin) {
        const at = declWin.lines.findIndex((l) => heading.test(normText(foldAcc(l))));
        const printed = declWin.lines.slice(at).join(" ")
          .replace(/excipientes?\s+de\s+declaraci[oó]n\s+obligatoria\s*:?/i, " ")
          .replace(/excipients?\s+with\s+decl\w*\s*:?/i, " ");
        const names = printed.split(/[,;•\n]|\s[-–—]\s|^\s*[-–—]|\sy\s|\.(?=\s|$)/)
          .map((x) => squash(x).replace(/^[-–—\s]+|[-–—\s]+$/g, ""))
          .filter((x) => normText(x).length >= 4);
        const accepted = declRequired.flatMap((d) => [normText(d.qq), ...d.g.p]);
        const extras = names.filter((nm) => {
          const t = normText(nm);
          return !accepted.some((a) => a && (t.includes(a) || a.includes(t)));
        });
        putDecl("no excipient is listed that is not both in the QQ and on the SOP 3.4.2 list", extras.length ? "fail" : "pass",
          "only excipients present in the QQ and on the SOP 3.4.2 list",
          extras.length ? "extra name(s) under the heading: " + extras.join(" / ") : "no extra names");
        // SOP 1.3.2 example: the declaration comes straight after the "Excipients q.s." line (and the
        // colour line when there is one), as the last lines of the composition block.
        const exIdx = declWin.lines.findIndex(isExcipLine);
        const coIdx = declWin.lines.findIndex(isColourLine);
        const baIdx = declWin.lines.findIndex(isBasisLine);
        const follows = baIdx >= 0 && baIdx < at && (exIdx < 0 || exIdx < at) && (coIdx < 0 || coIdx < at);
        putDecl("the declaration sits right after the composition", follows ? "pass" : "fail",
          "directly after the Excipientes c.s.p. / colour line, as the last lines of the composition block (SOP 1.3.2)",
          follows ? "the heading follows the composition lines" : "the heading is printed before the excipients / colour line");
      } else if (pageElements(pageKey).some((e) => heading.test(normText(foldAcc(e.text))))) {
        putDecl("the declaration sits right after the composition", "fail",
          "directly after the Excipientes c.s.p. / colour line, as the last lines of the composition block (SOP 1.3.2)",
          "the heading is printed elsewhere on the pack, not in the composition block");
      }
    }
    r.note = "Exact Spanish QQ basis for every dosage form; ingredient identity and strict wording graded separately. Approved omissions and base replacement precede comparison. Every identified artwork block is assessed. Unverifiable required formatting remains Needs Review.";
    finalize(r);
  }

  function fix1_44(r, pageKey, componentType) {
    if (qaNonInsertOverride) return reviewedFix1_44(r, pageKey, componentType);
    // (6) drop the EU-annex rows -- the EU list is not the authority for carton/foil.
    r.evidence = (r.evidence || []).filter((e) => e.constraint !== EU_CONSTRAINT);
    r.failed_constraints = (r.failed_constraints || []).filter((f) => f.constraint !== EU_CONSTRAINT);
    if (r.found) {
      if (Array.isArray(r.found.differences))
        r.found.differences = r.found.differences.filter((d) => d.constraint !== EU_CONSTRAINT);
    }

    const isCarton = /carton/i.test(String(componentType || ""));
    const ingredients = ((r.found && r.found.qq_composition_text) || []).map((d) => String(d.name || ""));

    // (6) SOP 3.4.1 legends -- carton only.
    if (isCarton) {
      const cartonText = normText(pageElements(pageKey).map((e) => e.text).join(" "));
      const matched = [];
      for (const row of SOP_341) {
        const ing = ingredients.find((nm) => row.a.some((a) => normText(nm).includes(a)));
        if (ing) matched.push({ row, ing });
      }
      if (!matched.length) {
        addRow(
          r,
          "SOP 3.4.1 legend required for an excipient in the QQ formula",
          "pass",
          { value: "a legend for every SOP 3.4.1 substance present", ...SRC.sop("3.4.1", "For Carton and insert") },
          { value: "no SOP 3.4.1 substance in the QQ formula, so no legend is required", measured_against: ingredients.join(", ") },
        );
      } else {
        for (const { row, ing } of matched) {
          const lp = legendPresent(row.w, cartonText);
          addRow(
            r,
            'SOP 3.4.1 legend for "' + row.n + '" (QQF: ' + ing + ")",
            lp.ok ? "pass" : "fail",
            { value: row.w, ...SRC.sop("3.4.1", "For Carton and insert") },
            { value: lp.ok ? "legend present" : "legend incomplete -- missing words: " + lp.missing.join(", "),
              measured_against: "every word of the legend searched across all text on this component (split lines allowed), accents ignored" },
          );
        }
      }
    } else {
      addRow(
        r,
        "SOP 3.4.1 excipient legends",
        "not_applicable",
        { value: "SOP 3.4.1 applies to carton and insert only", ...SRC.sop("3.4.1", "For Carton and insert") },
        { value: "not applicable to " + (componentType || "this component"), measured_against: "SOP 3.4.1 scope" },
      );
    }

    // (B/C) full composition block vs the QQF "Composición" block -- word for word.
    const q = qqfCompositionBlock();
    const win = artworkCompositionWindow(pageKey);
    if (qaNonInsertOverride && (!q || !q.basis || !q.actives || !q.actives.length || !win)) {
      const verdict = !QQF.trim() ? "no_reference_data" : "needs_review";
      addRow(r, "usable QQF and artwork composition are required before comparison", verdict,
        { value: "QQF basis sentence and active ingredient lines plus artwork composition", ...SRC.qqf("required reference") },
        { value: !QQF.trim() ? "QQF text did not reach the node" : "composition extraction is incomplete or unusable" });
      r.note = "Composition comparison not completed; PASS is not supported by the available reference data.";
      finalize(r);
      return;
    }
    const qsrc = SRC.qqf("Composición block, word for word; accents and capitals ignored");
    if (!q || !win) {
      addRow(r, "the printed composition block matches the QQF Composición block", "no_reference_data",
        { value: q ? q.raw.join(" / ") : "QQF Composición block not found", ...qsrc },
        { value: win ? win.join(" / ") : "composition block not found on this component", measured_against: "word-for-word comparison" });
      finalize(r);
      return;
    }
    const used = new Set();
    const pos = {};

    // (B3) the QQF itself must not use the banned word "comprimido(s)".
    const qqfBanned = q.raw.filter((p) => /\bcomprimidos?\b/i.test(foldAcc(p)));
    addRow(r, 'QQF composition does not use the banned word "comprimido(s)" (house style: "tableta(s)")',
      qqfBanned.length ? "fail" : "pass",
      { value: 'no "comprimido(s)" in the QQF composition', ...SRC.rule("comprimido banned; QQF must be corrected") },
      { value: qqfBanned.length ? qqfBanned.join(" / ") + "  -- the QQF document must be corrected" : "none",
        measured_against: "the QQF Composición block" });

    // (B1/B2/B4) basis sentence, word for word.
    const bi = win.findIndex((t) => isBasisLine(t));
    if (bi >= 0) used.add(bi);
    pos.basis = bi;
    const artBasis = bi >= 0 ? win[bi] : "";
    addRow(r, 'artwork composition uses "tableta" / "tabletas"',
      /\btabletas?\b/i.test(foldAcc(artBasis)) ? "pass" : "fail",
      { value: 'Cada tableta(s) ... contiene:', ...SRC.rule("house style") },
      { value: artBasis || "basis sentence not found", measured_against: "the artwork basis sentence" });
    const cmp = compareBasis(q.basis || "", artBasis);
    addRow(r, "composition basis sentence matches the QQF word for word",
      cmp.ok ? "pass" : "fail",
      { value: q.basis, ...qsrc },
      { value: (artBasis || "not found") +
          (cmp.missing.length ? '  | missing: "' + cmp.missing.join(" ") + '"' : "") +
          (cmp.extra.length ? '  | extra: "' + cmp.extra.join(" ") + '"' : ""),
        measured_against: 'QQF "comprimido(s)" read as "tableta(s)"; the adjective after it may agree in gender' });

    // (B1) actives, word for word (pharmacopoeia reference not required).
    pos.actives = [];
    for (const a of q.actives) {
      const qa = splitActive(a);
      const ai = win.findIndex((t, i) => !used.has(i) && normText(t).startsWith(normText(qa.name)));
      if (ai >= 0) used.add(ai);
      pos.actives.push(ai);
      const want = tokens(stripPh(a));
      const got = ai >= 0 ? tokens(stripPh(win[ai])) : [];
      addRow(r, 'active "' + qa.name + '" matches the QQF word for word (name, strength, unit)',
        ai >= 0 && want.join(" ") === got.join(" ") ? "pass" : "fail",
        { value: squash(stripPh(a)), ...qsrc },
        { value: ai >= 0 ? squash(win[ai]) : "not found in the composition block",
          measured_against: "pharmacopoeia reference (BP/USP...) not required on the artwork" });
    }

    // (B1) excipients c.s.p.
    const ei = win.findIndex((t, i) => !used.has(i) && isExcipLine(t));
    if (ei >= 0) used.add(ei);
    pos.excip = ei;
    if (q.excipients)
      addRow(r, '"' + q.excipients + '" printed as in the QQF',
        ei >= 0 && tokens(win[ei]).join(" ") === tokens(q.excipients).join(" ") ? "pass" : "fail",
        { value: q.excipients, ...qsrc }, { value: ei >= 0 ? squash(win[ei]) : "not found", measured_against: "word for word" });

    // (C) colourants.
    const ci = win.findIndex((t, i) => !used.has(i) && isColourLine(t));
    if (ci >= 0) used.add(ci);
    pos.colour = ci;
    const tbl = qqfTableColourants();               // C1: table + premix sub-compositions
    const qList = q.colour ? colourList(q.colour) : [];
    const aList = ci >= 0 ? colourList(win[ci]) : [];
    const csrc = SRC.qqf("ingredient table and premix / ready-mix sub-compositions");

    // C2 -- the QQF composition line must name the colours its own formula contains.
    if (tbl.length || qList.length) {
      const tblN = tbl.map((c) => c.norm), qN = qList.map(colourKey);
      const notInLine = tbl.filter((c) => !qN.includes(c.norm)).map((c) => c.name + (c.from ? " (in " + c.from + ")" : ""));
      const notInTable = qList.filter((c) => !tblN.includes(colourKey(c)));
      addRow(r, "QQF composition line lists the same colourants as the QQF formula (including premixes)",
        notInLine.length || notInTable.length ? "fail" : "pass",
        { value: tbl.map((c) => c.name).join(", ") || "no colourant in the formula", ...csrc },
        { value: (q.colour || "no colour line in the QQF composition") +
            (notInLine.length ? "  | not named in the line: " + notInLine.join(", ") : "") +
            (notInTable.length ? "  | not in the formula: " + notInTable.join(", ") : "") +
            (notInLine.length || notInTable.length ? "  -- QQF document inconsistency" : ""),
          measured_against: "QQF Composición line vs QQF ingredient table and sub-composition tables" });
    }

    if (qList.length || aList.length) {
      // C4 -- declaration word as in the Spanish QQF, with Color/Colorante
      // accepted as interchangeable (see colorColoranteEquivalent's own
      // comment -- approved by the team, 2026-10-27, AC #####).
      const qWord = colourWord(q.colour), aWord = colourWord(ci >= 0 ? win[ci] : "");
      addRow(r, "colour declaration word matches the QQF exactly",
        qWord && aWord && colorColoranteEquivalent(aWord, qWord) ? "pass" : "fail",
        { value: (qWord || "(none in QQF)") + ":", ...qsrc },
        { value: aWord ? aWord + ":" : "no colour declaration on the artwork",
          measured_against: "Color / Colores / Colorante / Colorantes must be the same word as the Spanish QQF (Color and Colorante accepted as interchangeable); English forms always fail" });
      // C3 -- same colourants, word for word, same order.
      const n = Math.max(qList.length, aList.length);
      for (let i = 0; i < n; i++) {
        const w = qList[i], g = aList[i];
        addRow(r, "colourant " + (i + 1) + " of " + qList.length + " matches the QQF word for word and in order",
          w && g && colourKey(w) === colourKey(g) ? "pass" : "fail",
          { value: w || "(not in the QQF)", ...qsrc },
          { value: g || "(not printed on the artwork)", measured_against: "word for word, QQF order; accents and capitals ignored" });
      }
    } else {
      addRow(r, "colourants", "pass",
        { value: "no colourant in the QQF composition", ...qsrc },
        { value: "no colour declaration on the artwork", measured_against: "QQF composition and artwork" });
    }

    // order and extras.
    const seq = [pos.basis, ...pos.actives, pos.excip, pos.colour].filter((x) => x != null && x >= 0);
    const ordered = seq.every((x, i) => i === 0 || x > seq[i - 1]);
    addRow(r, "composition elements appear in the QQF order", ordered ? "pass" : "fail",
      { value: q.raw.join(" / "), ...qsrc }, { value: win.join(" / "), measured_against: "position of each matched element" });
    const extras = win.filter((t, i) => !used.has(i));
    addRow(r, "no composition line printed that is not in the QQF block", extras.length ? "fail" : "pass",
      { value: "only the QQF Composición elements", ...qsrc },
      { value: extras.length ? extras.join(" / ") : "none", measured_against: "lines between the basis sentence and the colour declaration" });

    r.found = r.found || {};
    r.found.composition_block_comparison = { qqf_block: q.raw, artwork_block: win, qqf_formula_colourants: tbl };
    r.reference = (r.reference ? r.reference + " " : "") +
      "Excipient declaration judged against SOP 3.4.1 (carton and insert only), not the EU annex. Composition compared word for word with the QQF Composición block; colourants checked against the QQF formula including premix sub-compositions.";
    finalize(r);
  }


  // --------------------------------------------------------------- apply -------
  for (const [key, entry] of Object.entries(out)) {
    if (!entry || !Array.isArray(entry.component_results)) continue;
    if (entry.unreadable_body || !entry.component_results.length) continue;
    const pageKey = String(key).split(" ")[0]; // "page1 - Outer Carton" -> "page1"
    const ctype = entry.component_type || entry.page_name || key;
    qaNonInsertOverride = !/insert/i.test(String(ctype));
    // SOP 2.4.2 (Label of Ampoule) lists only: trade name, unit, route, composition,
    // manufacturing details, registration no., address, AC reference, the container
    // volume and the logos. It has NO storage statement, warning, pediatric warning,
    // additional-information line or prescription note -- those belong to the bottle /
    // vial label (2.4.1) and the infusion label (2.4.3). A full-width blue band on a
    // label that is not a large-volume / infusion product is the ampoule shape.
    const frAmp = entry.face_results;
    const isAmpouleLabel = /label|sticker/i.test(String(ctype)) && frAmp
      && /2\.4\.2/.test(String(frAmp.sop_section || ""))
      && !/large volume|infusi/i.test(String(((safeFirst("Artwork Webhook V2").body) || {}).dosage_form || "") + " " + String(((safeFirst("Artwork Webhook V2").body) || {}).product_name || ""));
    const AMPOULE_NOT_REQUIRED = { "1-17": "storage statement", "1-35": "keep-out-of-reach / safety statement" };
    for (const r of entry.component_results) {
      try {
        if (isAmpouleLabel && AMPOULE_NOT_REQUIRED[r.rule_id]) {
          (r.evidence || []).forEach((e) => { e.verdict = "not_applicable"; });
          r.failed_constraints = [];
          r.verdict = "not_applicable";
          r.note = "SOP 2.4.2 (Label of Ampoule) does not list a " + AMPOULE_NOT_REQUIRED[r.rule_id] +
            " for this label; it belongs to the bottle / vial (2.4.1) and infusion (2.4.3) labels, so it is not required here.";
          continue;
        }
        if (qaNonInsertOverride && r.rule_id === "1-41" && r.found && Array.isArray(r.found.declarations)) {
          const qq = qqfCompositionBlock();
          const required = qq && sopColourWord(colourList(qq.colour).length || 1);
          const rows = r.evidence || [];
          for (const e of rows.filter(e => / - the word "Color"$/.test(e.constraint))) {
            e.expected = { value: required || "colour word unavailable", ...SRC.sop("1.3.1", "Color for one colour, Colores for several; the QQ word is not used") };
            e.verdict = !required ? "no_reference_data"
              : sameWord(e.found && e.found.value, required) ? "pass" : "fail";
          }
          r.failed_constraints = rows.filter(e => e.verdict === "fail").map(e => ({
            constraint: e.constraint, required: e.expected && e.expected.value,
            found: e.found && e.found.value, panel: e.found && e.found.panel
          }));
          finalize(r);
        } else if (r.rule_id === "1-28") fix1_28(r);
        else if (r.rule_id === "1-44") fix1_44(r, pageKey, ctype);
        else if (r.rule_id === "1-45") fix1_45(r);
        else if (r.rule_id === "1-46") fix1_46(r);
        else if (r.rule_id === "1-49") fix1_49(r, pageKey);
      } catch (e) {
        r.override_error = String((e && e.message) || e);
        if (qaNonInsertOverride) {
          addRow(r, "compliance override completed successfully", "needs_review",
            { value: "successful rule evaluation", ...SRC.rule("override execution") },
            { value: r.override_error });
          r.note = "Rule override failed; the previous verdict cannot establish compliance.";
          finalize(r);
        }
      }
    }
    if (qaNonInsertOverride) {
      const statuses = entry.component_results.map(x => x.verdict);
      if (entry.face_results && entry.face_results.overall_status)
        statuses.push(entry.face_results.overall_status);
      entry.overall_status = statuses.includes("fail") ? "fail"
        : statuses.some(x => ["needs_review", "not_checked", "no_reference_data", "spec_unavailable"].includes(x))
          ? "needs_review" : "pass";
      if (/carton/i.test(String(ctype))) {
        for (const r of entry.component_results.filter(x => ["1-24", "1-25"].includes(x.rule_id))) {
          const clean = value => typeof value === "string"
            ? value.replace(/Only SOP 3\.4\.1 applies to this component \(3\.4\.2 is insert-only\); the EU annex applies throughout\./g,
                "Carton warning requirements are assessed against SOP 3.4.1 only.") : value;
          r.note = clean(r.note);
          for (const e of r.evidence || []) {
            if (e.expected) e.expected.source_note = clean(e.expected.source_note);
          }
        }
      }
    } else {
      const anyFail = entry.component_results.some((x) => x.verdict === "fail");
      if (anyFail) entry.overall_status = "fail";
      else if (entry.overall_status === "fail") entry.overall_status = "pass";
    }
  }

  return out;
})(output);

// ======================= SOP ALIGNMENT 2026-10-06 =======================
// Runs AFTER the 2026-10-05 overrides, on their output. Every change below is
// traced to a clause of "Standard Legends and Texts-SOP and Operation-Art
// Creation-V.2". Results added here carry  override: "SOP alignment 2026-10-06".
//
// Re-graded existing rules
//   1-3   insert body text: SOP 1.1.3 sets a MINIMUM of 5 pt, not "exactly 5 pt"
//   1-17  "Almacenamiento:" label required on secondary packing, tube, sachet
//         (SOP 3.1.1 / 3.1.2); foil exempt (SOP 2.5 / 3.2.2 print no label)
//   1-22  printed salt weight beside an "Eq." statement = FAIL (SOP 1.3.3)
//   1-24  not applicable to the foil (SOP 3.4.1 scope: carton and insert)
//   1-35  "Forma de preparación" accepted only for dry injection / dry
//         suspension (SOP 3.1.1)
//   1-44  pharmacopoeia reference printed in the composition = FAIL; a
//         preservative printed = FAIL; a preservative in the QQF block is NOT
//         required on the artwork; salt weight with "Eq." = FAIL (SOP 1.3.3)
//   1-54  stereo print box must also carry "Fecha Fab" (SOP 2.5 / 3.2.2)
//   6-1   on a Sachet the opening is "Cada 1g contiene:" (SOP 3.2.3)
//
// New SOP checks (no art_query row exists for them yet)
//   SOP 1.3.1  "Composición:" heading present and capitalised
//   SOP 1.3.4  claims and "c.s.p." right-aligned on one vertical line
//   SOP 1.4    trade name construction (ExamplePharma case, " + ", spacing,
//              pharmacopoeia, strength format, dosage form sentence case and
//              SOP 1.4.2 list)
//   SOP 3.2    dose-specific legends absent from the query set (Peso total,
//              Solo para uso externo, Agítese antes de usar, Uso pediátrico,
//              Volumen de envase, Reconstitución, Cada 1g contiene, tube
//              legends, "base" phrase prohibition)
//   SOP 2.3    carton Face 4 content/order, flap centring and rotation,
//              main-panel element sequence, container volume position
//   SOP 2.6    insert line spacing 1.2, composition content unbold, trade name
//              centred on the insert
//
// Deliberately NOT changed (owner decisions / SOP must be amended first):
//   "Fecha Fab." with period (1-45), curly-quote "[[PLACEHOLDER: SOP wording]]" (1-28),
//   QQF colour word (1-41/1-44), 9-country [[PLACEHOLDER: SOP wording]] (1-46),
//   DR-only label block (1-47), comma in colour lists (1-42), hospital use
//   gated on the CRM flag, 2.3.3 / 2.4.2 / 2.4.3 layouts, underline and text
//   stretch (need extractor fields), SOP 3.4.2 thresholds (need posology).
// ==========================================================================

const __sopAligned = (function applySopAlignment2026_10_06(input) {
  const TAG = "SOP alignment 2026-10-06";

  // Switches. true = SOP text is applied. Set false to fall back to the
  // previous behaviour for that item without touching anything else.
  const CONFIG = {
    INSERT_FONT_IS_MINIMUM: true,          // 1-3
    FULL_CONCENTRATION_1_21: true,         // 1-21
    EQUIVALENCE_1_22: true,                // 1-22
    COMPOSITION_MATCHES_TRADE_NAME: true,  // SOP 1.3.6 (note after 1.3.5)
    STORAGE_LABEL_REQUIRED: true,          // 1-17
    SALT_WEIGHT_WITH_EQ_FAILS: true,       // 1-22 / 1-44
    FOIL_EXEMPT_FROM_1_24: true,           // 1-24
    PREPARATION_ONLY_FOR_RECON: true,      // 1-35
    FOIL_STEREO_REQUIRES_FECHA_FAB: false,  // 1-54
    SACHET_OPENING_PER_3_2_3: true,        // 6-1
    NEW_SOP_CHECKS: true,                  // all "SOP x.y" results
  };

  const out = JSON.parse(JSON.stringify(input || {}));

  // Same lookup as the core part of this node: the extraction node is called
  // "Extract PDF Metadata (Catalyst)" (or "(Hostinger)"); there is no plain
  // "Extract PDF Metadata" any more. With the old name META was {} and every
  // rule here that reads page text through pageEls() -- SOP 3.2 legends first of
  // all -- reported its text "not found on this component" (execution #####:
  // "Agítese antes de usar" was printed and failed). Found by the 2026-11-01
  // audit session.
  let META = {};
  for (const name of [
    "Extract PDF Metadata (Catalyst)",
    "Extract PDF Metadata (Hostinger)",
    "Extract PDF Metadata",
  ]) {
    try {
      const j = $(name).first().json;
      if (j && typeof j === "object" && Object.keys(j).some((k) => /^page[0-9]+$/.test(k))) {
        META = j;
        break;
      }
    } catch (e) {
      /* node absent in this run -- try the next name */
    }
  }
  const WH = (typeof webhookBody !== "undefined" && webhookBody) || {};

  // ------------------------------------------------------------ helpers ----
  const fold = (s) =>
    String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC");
  const sq = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  const low = (s) => sq(fold(s)).toLowerCase();
  const r2 = (n) => (n == null || isNaN(n) ? null : Math.round(n * 100) / 100);
  const SRC = (sec, note) => ({ source: "SOP " + sec, source_kind: "sop", source_note: note || null });

  function row(r, constraint, verdict, expected, found) {
    r.evidence = r.evidence || [];
    r.failed_constraints = r.failed_constraints || [];
    r.evidence.push({ constraint, verdict, expected, found });
    if (verdict === "fail")
      r.failed_constraints.push({
        constraint,
        required: expected && expected.value != null ? expected.value : null,
        found: found && found.value != null ? found.value : null,
        ...(found && found.panel ? { panel: found.panel } : {}),
      });
  }
  function regrade(r) {
    const ev = r.evidence || [];
    r.evidence_summary = ev.reduce((a, e) => ((a[e.verdict] = (a[e.verdict] || 0) + 1), a), { of: ev.length });
    const st = ev.map((e) => e.verdict);
    if ((r.failed_constraints || []).length || st.includes("fail")) r.verdict = "fail";
    else if (st.includes("needs_review") || st.includes("not_checked")) r.verdict = "needs_review";
    else if (st.includes("no_reference_data")) r.verdict = "no_reference_data";
    else if (st.includes("spec_unavailable")) r.verdict = "spec_unavailable";
    else if (st.includes("pass")) r.verdict = "pass";
    else r.verdict = "not_applicable";
    r.sop_alignment = TAG;
  }
  function newResult(id, sopText, sopSection) {
    return {
      rule_id: id,
      query_text: "SOP " + sopSection + ": " + sopText,
      sop_reference: "SOP " + sopSection,
      verdict: "not_applicable",
      failed_constraints: [],
      evidence: [],
      override: TAG,
    };
  }

  function pageEls(pageKey) {
    const p = META[pageKey];
    const b = p && p.sections && Array.isArray(p.sections.body) ? p.sections.body : [];
    return b
      .filter((e) => e && sq(e.text))
      .map((e) => ({
        text: sq(e.text),
        raw: String(e.text || ""),
        bold: !!e.is_bold,
        pt: e.font_size_pt_raw != null ? e.font_size_pt_raw : e.font_size_pt,
        rot: (((e.rotation_deg || 0) % 360) + 360) % 360,
        bb: Array.isArray(e.bbox_mm) ? e.bbox_mm : null,
        // printed-glyph box (no leading/trailing space); main.py emits it only when it differs from bbox_mm
        ink: Array.isArray(e.ink_bbox_mm) ? e.ink_bbox_mm : null,
      }));
  }
  const pageText = (els) => low(els.map((e) => e.text).join(" "));
  const has = (els, re) => re.test(pageText(els));
  function headerValue(pageKey, canonical) {
    try {
      const pairs = META.reconstructed[pageKey].header.pairs || [];
      const p = pairs.find((x) => x.canonical === canonical);
      return p && p.value ? sq(p.value.text) : null;
    } catch (e) {
      return null;
    }
  }

  // ------------------------------------------------- product classification
  const formText = low(
    [WH.dosage_form, WH.generic_name, WH.generic, WH.product_name, WH.spanish, WH.pack_type].filter(Boolean).join(" | "),
  );
  const reconKind = typeof reconstitutionProductKind === "function" ? reconstitutionProductKind(WH) : null;
  const needsRecon =
    (typeof productNeedsReconstitution === "function" && productNeedsReconstitution(WH)) || !!reconKind;
  const F = {
    cream: /\bcream|\bcrema\b|creams/.test(formText),
    gel: /\bgel\b/.test(formText),
    ointment: /ointment|unguento/.test(formText),
    aerosol: /aerosol/.test(formText),
    sachet: /sachet|\bsobres?\b/.test(formText),
    emulsion: /emulsi/.test(formText),
    lotion: /lotion|locion/.test(formText),
    syrup: /syrup|jarabe/.test(formText) && !/dry\s*syrup/.test(formText),
    elixir: /elixir/.test(formText),
    oralSolution: /oral solution|solucion oral|oral-solution/.test(formText),
    oralSusp: /oral suspension|suspension oral|oral-oral suspension|dry\s*syrup|powder for oral/.test(formText),
    dryInj: reconKind === "injection" || /dry powder injection/.test(formText),
    injSolution:
      /injection|inyectable|parenteral|infusion/.test(formText) &&
      !(reconKind === "injection" || /dry powder injection/.test(formText)),
  };
  F.topical = F.cream || F.gel || F.ointment;
  F.oralLiquid = F.syrup || F.elixir || F.oralSolution || F.oralSusp || F.emulsion;
  const formLabel =
    Object.entries(F).filter(([, v]) => v).map(([k]) => k).join(", ") || "unclassified dosage form; source metadata requires review";
  const ruleRowsExist = (id) =>
    Array.isArray(WH.art_queries) && WH.art_queries.some((q) => String(q.s_no) === id);

  const isCarton = (c) => /carton/i.test(c);
  const isFoil = (c) => /foil/i.test(c);
  const isInsert = (c) => /insert/i.test(c);
  const isLabel = (c) => /label/i.test(c);
  const isTube = (c) => /tube/i.test(c);
  const isSachet = (c) => /sachet/i.test(c);
  const isSecondaryOrPrimaryLegendScope = (c) => isCarton(c) || isLabel(c) || isTube(c) || isSachet(c);

  // ------------------------------------------- composition window per page
  const BASIS_RE = /\b(cada|each)\b.*\b(contiene|contains)\b/i;
  const EXCIP_RE = /excipientes?\s+c\.?\s*s\.?\s*p\.?|excipients?\s+q\.?\s*s\.?/i;
  const COLOUR_RE = /^\s*colou?r(?:e?s|antes?)?\s*:/i;
  // Bounding box in the text's own reading frame: u runs along the line, v runs
  // down the lines. 0 and 180 are exact; for 90/270 the extractor's rotation
  // sign is not reliable, so u is only used for distances, never for "right".
  function rf(e) {
    const [x0, y0, x1, y1] = e.bb;
    if (e.rot === 180) return [-x1, -y1, -x0, -y0];
    if (e.rot === 90) return [-y1, -x1, -y0, -x0];
    if (e.rot === 270) return [y0, x0, y1, x1];
    return [x0, y0, x1, y1];
  }
  // Same frame as rf() but from the printed glyphs, so a trailing space in the span ("Eq. a Clindamicina 300 mg ") does not
  // move the right edge (AC0000: 0.45 mm reported, 0.19 mm real).
  function rfInk(e) {
    const [x0, y0, x1, y1] = e.ink || e.bb;
    if (e.rot === 180) return [-x1, -y1, -x0, -y0];
    if (e.rot === 90) return [-y1, -x1, -y0, -x0];
    if (e.rot === 270) return [y0, x0, y1, x1];
    return [x0, y0, x1, y1];
  }
  function compositionWindows(els) {
    const wins = [];
    els.forEach((e, i) => {
      if (!BASIS_RE.test(fold(e.text)) || !e.bb) return;
      const b0 = rf(e);
      const w = [e];
      const cand = els
        .filter((x, j) => j !== i && x.bb && x.rot === e.rot)
        .map((x) => ({ x, f: rf(x) }))
        .filter((o) => o.f[1] > b0[1] + 0.3 && Math.abs(o.f[0] - b0[0]) < 4)
        .sort((a, c) => a.f[1] - c.f[1]);
      let lastV = b0[3];
      for (const o of cand) {
        if (w.length >= 9 || o.f[1] - lastV > 3.5) break;
        w.push(o.x);
        lastV = o.f[3];
        if (COLOUR_RE.test(fold(o.x.text))) break;
      }
      // The amount of a line can be a span of its own, set further right than the column test above allows ("Eq. a Clindamicina" at
      // x 187.2 and "300 mg" at x 210.5, AC0000): a pure quantity / c.s.p. span on the same baseline, to the right of a member, belongs to it.
      const TRAIL_QTY_RE = /^\s*(?:[\d.,]+\s*(?:mg|g|mcg|\u00b5g|ug|ml|ui|iu|%)|c\.?\s*s\.?\s*p\.?)\s*$/i;
      const extra = [];
      for (const m of w) {
        const mf = rf(m);
        for (const x of els) {
          if (w.includes(x) || extra.some((q) => q.x === x) || !x.bb || x.rot !== m.rot || !TRAIL_QTY_RE.test(x.text)) continue;
          const xf = rf(x);
          if (Math.abs(xf[1] - mf[1]) < 0.6 && xf[0] >= mf[2] - 0.3 && xf[0] - mf[2] < 25) extra.push({ x, after: m });
        }
      }
      for (const q of extra) w.splice(w.indexOf(q.after) + 1, 0, q.x);
      wins.push(w);
    });
    return wins;
  }
  const PHARMA_RE = /(^|[\s(])(BP|USP|Ph\.?\s?Eur\.?|IP|EP|JP|NF)(?=$|[\s).,;])/;
  const QTY_END_RE = /\d+(?:[.,]\d+)?\s*(mg|g|mcg|µg|ug|ml|ui|iu|%|mmol|meq)\.?\s*$/i;
  const EQ_RE = /\b(eq\.|eq\b|equivalente|equivalent)/i;

  // ---- strength / concentration parsing (SOP 1.3.6, 1-21, 1-22) --------
  // "125 mg/5 ml", "2 mg/ml", "150 mg/ ml", "50% p/v", "1% w/w", "500 mg"
  const STRENGTH_TOKEN_RE = /\d+(?:[.,]\d+)?\s*(?:mg|g|mcg|µg|ui|iu|%)(?:\s*[pw]\s*\/\s*[vpw]\b)?(?:\s*\/\s*\d*(?:[.,]\d+)?\s*(?:ml|g)\b)?/gi;
  const num = (x) => parseFloat(String(x).replace(",", "."));
  function parseStrength(tok) {
    const m = /(\d+(?:[.,]\d+)?)\s*(mg|g|mcg|µg|ui|iu|%)(?:\s*([pw])\s*\/\s*([vpw]))?(?:\s*\/\s*(\d*(?:[.,]\d+)?)\s*(ml|g))?/i.exec(String(tok));
    if (!m) return null;
    const unit = m[2].toLowerCase().replace("µg", "mcg").replace("iu", "ui");
    const kind = m[3] ? (m[4].toLowerCase() === "v" ? "v" : "w") : null;
    let den = m[6] ? { qty: m[5] ? num(m[5]) : 1, unit: m[6].toLowerCase() } : null;
    if (unit === "%") den = { qty: 100, unit: kind === "w" ? "g" : kind === "v" ? "ml" : null };
    return { text: sq(m[0]), qty: num(m[1]), unit, kind, den };
  }
  const toMg = (q, u) => (u === "g" ? q * 1000 : u === "mcg" ? q / 1000 : u === "%" ? q * 1000 : q);
  const sameAmount = (a, b) => a && b && (a.unit === "ui" || b.unit === "ui" ? a.unit === b.unit && Math.abs(a.qty - b.qty) < 1e-6 : Math.abs(toMg(a.qty, a.unit) - toMg(b.qty, b.unit)) < 1e-6);
  function referenceStrengths() {
    const src = [WH.spanish, WH.product_name, WH.generic_name].filter(Boolean).map(String);
    for (const s of src) {
      const toks = (s.match(STRENGTH_TOKEN_RE) || []).map(parseStrength).filter(Boolean);
      if (toks.length) return { source: s, toks };
    }
    return { source: null, toks: [] };
  }
  const REF = referenceStrengths();
  const BASIS_QTY_RE = /\b(?:cada|each)\s+(\d+(?:[.,]\d+)?)?\s*(ml|g)\b/i;

  function saltWeightFindings(lines) {
    const hits = [];
    lines.forEach((t, i) => {
      const f = fold(t);
      const eqAt = f.search(EQ_RE);
      if (eqAt > 0 && QTY_END_RE.test(f.slice(0, eqAt).trim())) hits.push(t);
      else if (eqAt === 0 && i > 0 && QTY_END_RE.test(fold(lines[i - 1])) && !BASIS_RE.test(fold(lines[i - 1])))
        hits.push(lines[i - 1] + " / " + t);
    });
    return hits;
  }

  // ======================================================== per page ======
  for (const [key, entry] of Object.entries(out)) {
    if (!entry || !Array.isArray(entry.component_results)) continue;
    const pageKey = String(key).split(" ")[0];
    const ctype = String(entry.component_type || entry.page_name || key);
    if (entry.unreadable_body || !entry.component_results.length) continue;
    const els = pageEls(pageKey);
    const results = entry.component_results;
    const byId = (id) => results.find((x) => String(x.rule_id) === id);
    const wins = compositionWindows(els);
    // A line whose amount is a span of its own ("Eq. a Clindamicina   " + "300 mg ", AC0000) is ONE line of the composition: join a pure
    // quantity / c.s.p. span to the span before it when both sit on the same baseline, otherwise the amount "is not found".
    const QTY_ONLY_RE = /^\s*(?:[\d.,]+\s*(?:mg|g|mcg|\u00b5g|ug|ml|ui|iu|%)|c\.?\s*s\.?\s*p\.?)\s*$/i;
    const winLines = wins.map((w) => {
      const out = [];
      let prev = null;
      for (const e of w) {
        if (prev && e.bb && prev.bb && e.rot === prev.rot && (e.rot === 0 || e.rot === 180) && QTY_ONLY_RE.test(e.text)
          && Math.abs(rf(e)[1] - rf(prev)[1]) < 0.6 && rf(e)[0] >= rf(prev)[2] - 0.3 && rf(e)[0] - rf(prev)[2] < 25) {
          out[out.length - 1] = out[out.length - 1] + " " + e.text;
        } else out.push(e.text);
        prev = e;
      }
      return out;
    });

    try {
      const r15 = byId("1-15");
      const tnInstEarly = r15 && r15.found && Array.isArray(r15.found.instances) ? r15.found.instances : [];

      // ---------------------------------------------------------- 1-3 ----
      const r13 = byId("1-3");
      if (CONFIG.INSERT_FONT_IS_MINIMUM && r13 && Array.isArray(r13.evidence)) {
        const min = (r13.found && r13.found.required_pt) || 5;
        for (const e of r13.evidence) {
          if (!/font size$/.test(String(e.constraint || ""))) continue;
          const v = parseFloat(String(e.found && e.found.value));
          if (isNaN(v)) continue;
          e.expected = { value: "at least " + min + " pt", ...SRC("1.1.3", "Inserts (PIL): 5 pt minimum") };
          e.verdict = v + MIN_SIZE_TOL_PT >= min ? "pass" : "fail";
        }
        r13.failed_constraints = r13.evidence
          .filter((e) => e.verdict === "fail")
          .map((e) => ({ constraint: e.constraint, required: e.expected && e.expected.value, found: e.found && e.found.value, panel: e.found && e.found.panel }));
        r13.note = "Graded as a minimum per SOP 1.1.3. Query 1-3 says \"exactly 5 pt\"; update the query text.";
        regrade(r13);
      }

      // --------------------------------------------------------- 1-17 ----
      const r17 = byId("1-17");
      if (CONFIG.STORAGE_LABEL_REQUIRED && r17 && Array.isArray(r17.evidence) && isSecondaryOrPrimaryLegendScope(ctype)) {
        const e = r17.evidence.find((x) => /prefixes the sentence with "Almacenamiento:"/.test(String(x.constraint)));
        const present = r17.found && r17.found.label_present;
        if (e && !present && r17.found && r17.found.sentence_matches) {
          e.verdict = "fail";
          e.expected = { value: "[[PLACEHOLDER: SOP wording]]", ...SRC(isTube(ctype) || isSachet(ctype) ? "3.1.2" : "3.1.1") };
          r17.failed_constraints = r17.failed_constraints || [];
          r17.failed_constraints.push({ constraint: e.constraint, required: "Almacenamiento:", found: "(label absent)" });
          r17.note = 'The "Almacenamiento:" label is part of the SOP legend for this component and is missing.';
          regrade(r17);
        }
      }

      // --------------------------------------------------------- 1-24 ----
      const r24 = byId("1-24");
      if (CONFIG.FOIL_EXEMPT_FROM_1_24 && r24 && isFoil(ctype)) {
        r24.evidence = [];
        r24.failed_constraints = [];
        row(r24, "SOP 3.4.1 excipient warnings", "not_applicable",
          { value: "SOP 3.4.1 applies to carton and insert only", ...SRC("3.4.1", "For Carton and insert") },
          { value: "not applicable to the foil" });
        r24.note = "SOP 3.4.1 scopes excipient warnings to carton and insert; the foil carries none. Remove Foil from query 1-24.";
        regrade(r24);
      } else if (r24 && typeof r24.note === "string") {
        r24.note = r24.note.replace(
          /Only SOP 3\.4\.1 applies to this component \(3\.4\.2 is insert-only\); the EU annex applies throughout\./g,
          "Only SOP 3.4.1 applies to this component; the EU annex / SOP 3.4.2 is used for the insert only.",
        );
      }

      // --------------------------------------------------------- 1-35 ----
      const r35 = byId("1-35");
      if (CONFIG.PREPARATION_ONLY_FOR_RECON && r35 && r35.found && Array.isArray(r35.found.statements_checked)) {
        const ref = r35.found.statements_checked.find((s) => /insert reference/i.test(String(s.legend)));
        if (ref && ref.form === "dry injection / dry suspension" && !needsRecon) {
          row(r35, "insert reference wording suits the product", "fail",
            { value: "[[PLACEHOLDER: SOP wording]]", ...SRC("3.1.1", '"Forma de preparación" only for Dry Injection and Dry Suspension') },
            { value: "[[PLACEHOLDER: SOP wording]] (product does not require reconstitution)", panel: ref.panel || null });
          regrade(r35);
        }
      }

      // ---------------------------------------------------- 1-22 / 1-44 --
      const r22 = byId("1-22");
      const salt = winLines.flatMap(saltWeightFindings);
      if (CONFIG.SALT_WEIGHT_WITH_EQ_FAILS && r22 && r22.found && Array.isArray(r22.found.equivalence_statements) && r22.found.equivalence_statements.length) {
        row(r22, "only the equivalent API weight is printed (no salt weight)", salt.length ? "fail" : winLines.length ? "pass" : "needs_review",
          { value: "Eq. a [API] x mg -- salt name without weight", ...SRC("1.3.3", "Equivalent Weight rule") },
          { value: salt.length ? salt.join(" | ") : winLines.length ? "no salt weight printed" : "composition could not be delimited" });
        regrade(r22);
      }

      // 1-22 -- an "Eq. a" line with NO salt weight is the SOP 1.3.3 form and
      // must be evaluated, not reported as "no equivalence statement".
      if (CONFIG.EQUIVALENCE_1_22 && r22 && !isInsert(ctype)) {
        const eqLines = winLines.flat().filter((t) => EQ_RE.test(fold(t)));
        if (eqLines.length && !(r22.found && Array.isArray(r22.found.equivalence_statements) && r22.found.equivalence_statements.length)) {
          r22.evidence = [];
          r22.failed_constraints = [];
          r22.found = { ...(r22.found || {}), equivalence_lines: eqLines };
          row(r22, "only the equivalent API weight is printed (no salt weight)", salt.length ? "fail" : "pass",
            { value: "salt name without weight; Eq. a [API] x mg", ...SRC("1.3.3", "Equivalent Weight rule") },
            { value: salt.length ? salt.join(" | ") : "no salt weight printed" });
          const qqb = (byId("1-44") && byId("1-44").found && byId("1-44").found.composition_block_comparison && byId("1-44").found.composition_block_comparison.qqf_block) || [];
          const qqEq = qqb.filter((t) => EQ_RE.test(fold(t)));
          const qqAmounts = qqb.flatMap((t) => (t.match(STRENGTH_TOKEN_RE) || []).map(parseStrength)).filter(Boolean);
          for (const t of eqLines) {
            const a = (t.match(STRENGTH_TOKEN_RE) || []).map(parseStrength).filter(Boolean).pop();
            const refHit = a && REF.toks.some((x) => sameAmount(x, a));
            row(r22, 'equivalent amount in "' + t + '" equals the trade-name strength', a ? (REF.toks.length ? (refHit ? "pass" : "fail") : "no_reference_data") : "fail",
              { value: REF.toks.map((x) => x.text).join(" + ") || "trade-name strength unavailable", ...SRC("1.3.6", "label claim in the Trade Name reflected in the Composition") },
              { value: a ? a.text : "no amount on the equivalence line" });
            const qqHit = a && (qqEq.length ? qqEq : qqb).some((x) => (x.match(STRENGTH_TOKEN_RE) || []).map(parseStrength).some((y) => sameAmount(y, a)));
            row(r22, 'equivalent amount in "' + t + '" equals the QQ', a && qqb.length ? (qqHit ? "pass" : "fail") : "no_reference_data",
              { value: (qqEq.join(" / ") || qqAmounts.map((x) => x.text).join(", ")) || "QQ composition unavailable", source: "QQF document (Spanish composition)", source_kind: "record" },
              { value: a ? a.text : "no amount on the equivalence line" });
          }
          r22.note = "SOP 1.3.3 prints the salt without its weight, so the salt-to-base arithmetic cannot be computed from the artwork; the equivalent amount is checked against the trade-name strength and the QQ instead.";
          regrade(r22);
        }
      }

      // 1-21 -- full concentration (number, unit AND denominator).
      const r21 = byId("1-21");
      if (CONFIG.FULL_CONCENTRATION_1_21 && r21 && REF.toks.some((x) => x.den)) {
        const refConc = REF.toks.filter((x) => x.den);
        const prevVerdict = r21.verdict;
        const seen = new Set();
        for (const e of els) {
          for (const tok of e.text.match(STRENGTH_TOKEN_RE) || []) {
            const p = parseStrength(tok);
            // Only expressions of the approved amount are graded here (a changed
            // amount is already caught by 1-21 itself); other concentrations in
            // the text -- "600 mg/ml de sacarosa", "4%" -- are not the strength.
            if (!p || !p.den || !refConc.some((x) => sameAmount(x, p)) || seen.has(p.text + "|" + e.text)) continue;
            seen.add(p.text + "|" + e.text);
            const ok = refConc.some((x) => sameAmount(x, p) && x.den.unit === p.den.unit && Math.abs(x.den.qty - p.den.qty) < 1e-6);
            row(r21, 'concentration "' + p.text + '" equals the approved concentration', ok ? "pass" : "fail",
              { value: refConc.map((x) => x.text).join(" + "), source: REF.source, source_kind: "record", source_note: "number, unit and denominator compared" },
              { value: p.text + "  (in: " + e.text + ")" });
          }
        }
        // Keep 1-21's own informational rows out of the roll-up: only a failed
        // denominator changes its verdict.
        if ((r21.failed_constraints || []).length) { r21.verdict = "fail"; r21.sop_alignment = TAG; }
        else r21.verdict = prevVerdict;
      }

      // Rule 1-44 is fully evaluated by reviewedFix1_44 above (pharmacopoeia,
      // preservatives and salt weight included; no CONFIG switch applies).

      // --------------------------------------------------------- 1-54 ----
      const r54 = byId("1-54");
      if (CONFIG.FOIL_STEREO_REQUIRES_FECHA_FAB && r54 && isFoil(ctype)) {
        const lote = els.filter((e) => /^\s*lote\s*no/i.test(fold(e.text))).length;
        const fecha = els.filter((e) => /^\s*fecha\s*fab/i.test(fold(e.text))).length;
        row(r54, "stereo print box carries Lote No. / Fecha Fab / Vence", lote && fecha >= lote ? "pass" : "fail",
          { value: "Lote No. : / Fecha fab : / Vence :", ...SRC("2.5 / 3.2.2", "Lot No. / Mfg. Date / Exp. Date in the stereo print box") },
          { value: "Lote No. x" + lote + ", Fecha Fab x" + fecha });
        r54.note = (r54.note ? r54.note + " " : "") + "SOP 2.5 and 3.2.2 require Fecha Fab in the stereo box; query 1-54 omits it -- update the query.";
        regrade(r54);
      }

      // ---------------------------------------------------------- 6-1 ----
      const r61 = byId("6-1");
      if (CONFIG.SACHET_OPENING_PER_3_2_3 && r61 && isSachet(ctype)) {
        const r44 = byId("1-44");
        const q = r44 && r44.found && r44.found.composition_block_comparison;
        const basis = q && (q.qqf_basis || (q.qqf_block && q.qqf_block[0]));
        const hit = els.find(e => BASIS_RE.test(fold(e.text)));
        r61.evidence = []; r61.failed_constraints = [];
        row(r61, "sachet composition basis matches Spanish QQ", !basis ? "needs_review" : !hit ? "fail" : low(hit.text).replace(/(\d)\s*(g|ml)/g,"$1 $2") === low(basis).replace(/(\d)\s*(g|ml)/g,"$1 $2") ? "pass" : "fail",
          {value:basis || "Spanish QQ basis unavailable", source:"Spanish QQ", source_kind:"record"},
          {value:hit ? hit.text : "basis not found"});
        r61.note = "Basis is taken from the Spanish QQ rather than a hardcoded dosage form or quantity.";
        regrade(r61);
      }

      if (!CONFIG.NEW_SOP_CHECKS) continue;

      // ================================================ new SOP checks ===
      const add = (r) => results.push(r);

      // SOP 1.3.1 -- composition heading
      if (!isInsert(ctype) && wins.length) {
        const r = newResult("SOP 1.3.1 Composition heading", 'Capitalize the first letter of the heading (e.g., "Composition") -- Spanish "Composición:"', "1.3.1");
        const heads = els.filter((e) => /^\s*composici[oó]n\s*:/i.test(e.text));
        wins.forEach((w, i) => {
          const b = rf(w[0]);
          const h = /^\s*composici[oó]n\s*:/i.test(w[0].text) ? w[0] : heads.find((x) => {
            if (!x.bb || x.rot !== w[0].rot) return false;
            const f = rf(x);
            return Math.abs(f[0] - b[0]) < 4 && b[1] - f[3] < 3 && b[1] - f[1] > 0.3;
          });
          row(r, "composition block " + (i + 1) + " of " + wins.length + ' opens with the heading "Composición:"',
            h ? (/^\s*C/.test(h.text) ? "pass" : "fail") : "fail",
            { value: "Composición:", ...SRC("1.3.1 / 3.2") },
            { value: h ? h.text : "no heading above \"" + w[0].text + "\"" });
        });
        regrade(r);
        add(r);
      }

      // SOP 1.3.4 -- claims and q.s. right-aligned
      if (!isInsert(ctype) && wins.length) {
        const r = newResult("SOP 1.3.4 Claim alignment", 'The claims (e.g., 10 mg, 500 mg) and the "q.s." must be perfectly right-aligned in a straight vertical line.', "1.3.4");
        wins.forEach((w, i) => {
          const rot = w[0].rot;
          const claim = w.filter((e) => e.bb && (QTY_END_RE.test(fold(e.text)) || EXCIP_RE.test(fold(e.text))) && !BASIS_RE.test(fold(e.text)));
          if (claim.length < 2) {
            row(r, "composition block " + (i + 1) + " -- claim alignment", "needs_review",
              { value: "two or more claim lines", ...SRC("1.3.4") }, { value: "fewer than two claim lines" });
            return;
          }
          if (rot !== 0 && rot !== 180) {
            row(r, "composition block " + (i + 1) + " -- claim alignment", "needs_review",
              { value: "right edges equal (±0.3 mm)", ...SRC("1.3.4") },
              { value: "composition set at " + rot + "°; the extractor's rotation sign cannot tell the right edge from the left" });
            return;
          }
          const xs = claim.map((e) => rfInk(e)[2]);
          const spread = Math.max(...xs) - Math.min(...xs);
          row(r, "composition block " + (i + 1) + " -- claims and c.s.p. end on one vertical line", spread <= 0.3 + 0.01 ? "pass" : "fail",
            { value: "right edges equal (±0.3 mm)", ...SRC("1.3.4", "Vertical Consistency") },
            { value: "spread " + r2(spread) + " mm across: " + claim.map((e) => '"' + e.text + '"').join(", ") });
        });
        regrade(r);
        add(r);
      }

      // SOP 1.3.6 -- composition reflects the trade-name strength (note added
      // after SOP 1.3.5): same amount and unit; the opening volume equals the
      // strength denominator ("/ml" = 1 ml); % w/v (p/v) = per 100 ml and
      // % w/w (p/p) = per 100 g.
      if (CONFIG.COMPOSITION_MATCHES_TRADE_NAME && !isInsert(ctype) && wins.length) {
        const tnV = tnInstEarly.length ? String(tnInstEarly[0].artwork_value || (tnInstEarly[0].spans || []).join(" ")) : "";
        let refT = (tnV.match(STRENGTH_TOKEN_RE) || []).map(parseStrength).filter(Boolean);
        let refSrc = "trade name printed on this component";
        if (!refT.length) { refT = REF.toks; refSrc = REF.source ? "approved trade name: " + REF.source : null; }
        const r = newResult("SOP 1.3.6 Composition vs trade-name strength",
          "The label claim/strength and unit stated in the Trade Name shall be consistently reflected in the Composition; % w/v as amount per 100 ml, % w/w as amount per 100 g", "1.3.6");
        if (!refT.length) {
          row(r, "trade-name strength available", "no_reference_data", { value: "strength in the trade name", ...SRC("1.3.6") }, { value: "no strength found in the printed or approved trade name" });
        } else {
          wins.forEach((w, i) => {
            const tag = " -- composition block " + (i + 1) + " of " + wins.length;
            const lines = w.map((e) => e.text);
            const basisM = BASIS_QTY_RE.exec(fold(lines[0]));
            const amounts = lines.slice(1).filter((t) => !EXCIP_RE.test(fold(t)) && !COLOUR_RE.test(fold(t)))
              .flatMap((t) => (t.match(STRENGTH_TOKEN_RE) || []).map(parseStrength)).filter(Boolean);
            for (const x of refT) {
              // amount
              let ok;
              if (x.unit === "%") {
                const pct = amounts.find((a) => a.unit === "%" && Math.abs(a.qty - x.qty) < 1e-6);
                // Owner ruling 2026-11-26: the composition follows the QQ basis; the % in the trade name is
                // reflected when amount / basis x 100 equals the % (0.5 mg per 1 g = 0.05 %; 0.05 g per 100 g = 0.05 %).
                const bq = basisM ? (basisM[1] ? num(basisM[1]) : 1) : null;
                const bu = basisM ? basisM[2].toLowerCase() : null;
                const perBasis = bq != null && amounts.some((a) => a.unit !== "%"
                  && Math.abs(toMg(a.qty, a.unit) / (bq * 10) - x.qty) < 1e-6)
                  && (x.den && x.den.unit ? bu === x.den.unit : (bu === "g" || bu === "ml"));
                ok = !!(pct || perBasis);
                row(r, 'strength "' + x.text + '" reflected in the composition' + tag, ok ? "pass" : "fail",
                  { value: x.text + " -> " + "amount / basis x 100 = " + x.qty + " % (e.g. Cada 100 " + (x.den.unit || "g/ml") + " contiene: " + x.qty + " g, or Cada 1 " + (x.den.unit || "g/ml") + " contiene: " + (x.qty * 10) + " mg), or the % itself", ...SRC("1.3.6", refSrc) },
                  { value: lines.join(" / ") });
                if (!x.den.unit) r.note = "The trade-name % does not say w/v (p/v) or w/w (p/p); any basis was accepted when amount / basis x 100 equals the %.";
                continue;
              }
              ok = amounts.some((a) => sameAmount(a, x));
              row(r, 'amount "' + x.qty + " " + x.unit + '" of "' + x.text + '" appears in the composition' + tag, ok ? "pass" : "fail",
                { value: x.qty + " " + x.unit, ...SRC("1.3.6", refSrc) }, { value: amounts.map((a) => a.text).join(", ") || "no amount found" });
              if (x.den) {
                const bq = basisM ? (basisM[1] ? num(basisM[1]) : 1) : null;
                const bu = basisM ? basisM[2].toLowerCase() : null;
                const okB = bq != null && bu === x.den.unit && Math.abs(bq - x.den.qty) < 1e-6;
                row(r, "composition opening volume equals the strength denominator" + tag, okB ? "pass" : "fail",
                  { value: "Cada " + x.den.qty + " " + x.den.unit + " contiene:", ...SRC("1.3.6", "e.g. 75 mg/3 ml -> Each 3 ml contains; 2 mg/ml -> Each 1 ml contains") },
                  { value: lines[0] });
              }
            }
          });
        }
        regrade(r);
        add(r);
      }

      // SOP 1.4 -- trade name construction
      const tnInst = tnInstEarly;
      if (tnInst.length) {
        const r = newResult("SOP 1.4 Trade name construction", "[API Name] [ExamplePharma] [Strength] [Dosage Form]; four sections, single spaces; no pharmacopoeia; ' + ' between APIs; strength '500 mg', '100 mg/5 ml'; dosage form Sentence Case, plural, per SOP 1.4.2 list", "1.4.1 / 1.4.2");
        const ES_LIST = ["tabletas", "tabletas recubiertas", "tabletas recubiertas entericas", "tabletas masticables", "tabletas de liberacion prolongada", "tabletas de liberacion retardada", "tabletas bicapa", "capsulas", "capsulas de gelatina blanda", "solucion oral", "suspension oral", "polvo para suspension oral", "jarabe", "elixir", "elixire", "emulsion", "locion", "crema", "unguento", "gel", "solucion inyectable", "polvo para solucion inyectable", "polvo para uso parenteral", "solucion oftalmica", "jeringas precargadas", "gotas oticas", "parches transdermicos", "supositorios", "ovulos", "aerosoles", "tabletas sublinguales"];
        tnInst.forEach((inst, i) => {
          const v = String(inst.artwork_value || (inst.spans || []).join(" "));
          const where = { panel: inst.panel || null };
          const tag = " -- instance " + (i + 1) + " (" + (inst.where || inst.panel || "") + ")";
          row(r, '"ExamplePharma" written exactly' + tag, /\bExamplePharma\b/.test(v) ? "pass" : "fail",
            { value: "ExamplePharma", ...SRC("1.4.1", "Holder of Registration, Sentence Case") }, { value: v, ...where });
          row(r, "no pharmacopoeia reference in the trade name" + tag, PHARMA_RE.test(v) ? "fail" : "pass",
            { value: "no BP / USP / Ph. Eur.", ...SRC("1.4.2", "Pharmacopoeia Prohibition") }, { value: v, ...where });
          const spans = (inst.spans || [v]).map(String);
          const dbl = spans.some((s) => / {2,}/.test(s.trim()));
          row(r, "exactly one space between words" + tag, dbl ? "fail" : "pass",
            { value: "single spaces", ...SRC("1.4.2", "Spacing") }, { value: spans.join(" | "), ...where });
          if (/\+/.test(v))
            row(r, "multiple APIs / strengths separated by \" + \"" + tag, /\S\+|\+\S/.test(v) || / {2,}\+|\+ {2,}/.test(v) ? "fail" : "pass",
              { value: "single space either side of +", ...SRC("1.4.1 / 1.4.2", "Multiple Ingredients") }, { value: v, ...where });
          const strength = v.match(STRENGTH_TOKEN_RE) || [];
          for (const s of strength) {
            const core = s.replace(/\s*[pw]\s*\/\s*[vpw]\b/i, "");
            const bad = /\d(mg|g|mcg|µg|ml|ui)\b/i.test(core.replace(/\/.*$/, "")) || /\s\/|\/\s/.test(core);
            row(r, 'strength "' + s + '" formatted per the SOP' + tag, bad ? "fail" : "pass",
              { value: "space between number and unit; no space around \"/\"", ...SRC("1.4.1 / 1.4.2", "Strength / Slant Rule") }, { value: s, ...where });
          }
          const last = strength.length ? v.slice(v.lastIndexOf(strength[strength.length - 1]) + strength[strength.length - 1].length) : "";
          const df = sq(last);
          if (df) {
            const words = df.split(" ");
            const sentence = /^[A-ZÁÉÍÓÚÑ]/.test(words[0]) && words.slice(1).every((w) => w === w.toLowerCase());
            row(r, 'dosage form "' + df + '" in Sentence Case' + tag, sentence ? "pass" : "fail",
              { value: "first letter capital, remaining words lowercase", ...SRC("1.4.1", "Dosage Form: Sentence Case") }, { value: df, ...where });
            const inList = ES_LIST.includes(low(df));
            row(r, 'dosage form "' + df + '" is in the SOP 1.4.2 reference list' + tag, inList ? "pass" : "needs_review",
              { value: "SOP 1.4.2 Spanish dosage form list", ...SRC("1.4.2", "Dosage Form Reference List") },
              { value: df, ...where, note: inList ? null : "not in the SOP list (the list itself is incomplete and has spelling errors) -- review" });
          }
        });
        regrade(r);
        add(r);
      }

      // SOP 3.2 -- dose-specific legends missing from the query set
      if (isSecondaryOrPrimaryLegendScope(ctype)) {
        const r = newResult("SOP 3.2 Dose-specific legends", "Legends required for this dosage form by SOP 3.2.1-3.2.7 that no art_query checks", "3.2");
        const need = [];
        const L = (sec, text, re, scope) => need.push({ sec, text, re, scope: scope || (() => true) });
        if (F.topical) {
          L("3.2.1", "Peso total", /peso total/);
          L("3.2.1", "Solo para uso externo", /solo para uso externo/);
          if (!F.cream) L("3.2.1", "Mantenga el tubo bien cerrado después de su uso.", /mantenga el tubo bien cerrado despues de su uso/);

          L("3.2.1", "Código:", /codigo\s*:/, isTube);
          const sl = WH.shelf_life_months || WH.generic_shelf_life_months;
          L("3.2.1", "Vencimiento " + (sl || "x") + " meses a partir de la fecha de fabricación.",
            new RegExp("vencimiento\\s*\"?\\s*" + (sl ? sl : "\\d+") + "\\s*\"?\\s*meses a partir de la fecha de fabricacion"), isTube);
          L("3.2.1", "El número de lote y la fecha de fabricación se encuentran en el engarce del tubo.",
            /el numero de lote y la fecha de fabricacion se encuentran en el engarce del tubo/, isTube);
        }
        if (F.sachet && (F.oralSusp || /powder|polvo|granul/.test(formText))) {

          L("3.2.3", "Reconstitución", /reconstitucion/);
          L("3.2.3", "Peso total", /peso total/);
        }
        // Sachet powders are governed by 3.2.3 only; the 3.2.6 liquid legends apply
        // to the bottled forms.
        if ((F.oralSusp || F.emulsion) && !F.sachet) L("3.2.6", "Agítese antes de usar", /agitese antes de usar/);
        if (F.oralLiquid && !F.sachet) L("3.2.6", "Uso pediátrico", /uso pediatrico/);
        if ((F.oralLiquid || F.lotion || F.injSolution || F.dryInj || F.aerosol) && !F.sachet)
          L(F.dryInj ? "3.2.5" : F.aerosol ? "3.2.7" : "3.2.4 / 3.2.6", "Volumen de envase () ml", /volumen de envase\s*:?\s*\(?\s*\d+(?:[.,]\d+)?\s*\)?\s*ml/);
        const scoped = need.filter((n) => n.scope(ctype));
        if (!scoped.length) {
          row(r, "dose-specific legends", "not_applicable",
            { value: "SOP 3.2 legends for " + formLabel, ...SRC("3.2") }, { value: "no legend outside the query set applies to this component" });
        } else {
          const t = pageText(els);
          // The container volume printed on its own in the blue section ("4 ml",
          // SOP 2.4: bottom left of the blue portion) is the volume this legend asks
          // for; the owner's artworks carry it that way (ruling 2026-11-02).
          const standaloneVolume = ((META[pageKey] && META[pageKey].sections && META[pageKey].sections.body) || [])
            .map((e) => squash(e.text)).find((x) => /^\d+(?:[.,]\d+)?\s*ml$/i.test(x)) || null;
          // "Peso total" is the pack size: the net content printed on its own ("20 g", main face) is that legend (owner 2026-11-27); it is not
          // asked for again on face 2 / in the composition template.
          const standaloneWeight = ((META[pageKey] && META[pageKey].sections && META[pageKey].sections.body) || [])
            .map((e) => squash(e.text)).find((x) => /^\d+(?:[.,]\d+)?\s*g$/i.test(x)) || null;
          for (const n of scoped) {
            const isVol = n.text === "Volumen de envase () ml";
            const isWeight = n.text === "Peso total";
            const ok = n.re.test(t) || (isVol && !!standaloneVolume) || (isWeight && !!standaloneWeight);
            row(r, '"' + n.text + '" printed', ok ? "pass" : "fail",
              { value: n.text, ...SRC(n.sec, "dosage form: " + formLabel) },
              { value: n.re.test(t) ? "present" : isWeight && standaloneWeight ? 'pack size "' + standaloneWeight + '" printed on its own (this is the "Peso total", owner 2026-11-27)' : isVol && standaloneVolume ? 'container volume "' + standaloneVolume + '" printed on its own (SOP 2.4: bottom left of the blue portion; position not verified)' : "not found on this component", measured_against: "all text on the component; accents and capitals ignored" });
          }
        }
        // SOP 1.3.3 base phrase, for forms the query set does not cover
        const coveredByQuery = (F.oralSusp && ruleRowsExist("6-2")) || (F.cream && ruleRowsExist("7-2"));
        if ((F.oralLiquid || F.lotion || F.gel || F.ointment) && !coveredByQuery && wins.length) {
          const t = pageText(els);
          const bad = /en una base de (sabor|crema|unguento|gel)|in a (flavou?r|cream|ointment|gel) base/.test(t);
          row(r, '"in a ... base" replaced by "Excipientes c.s.p."', bad ? "fail" : /excipientes\s+c\.?\s*s\.?\s*p/.test(t) ? "pass" : "fail",
            { value: "Excipientes c.s.p.", ...SRC("1.3.3", "The Base Replacement Rule") },
            { value: bad ? "base phrase printed" : /excipientes\s+c\.?\s*s\.?\s*p/.test(t) ? "Excipientes c.s.p. present" : "Excipientes c.s.p. not found" });
        }
        if (r.evidence.length) {
          regrade(r);
          add(r);
        }
      }

      // SOP 2.3 -- carton faces: Face 4, flaps, main-panel sequence
      const fr = entry.face_results;
      if (isCarton(ctype) && fr && fr.faces && fr.sop_section && fr.sop_section !== "2.3.4") {
        const faces = Object.values(fr.faces);
        const style = low(headerValue(pageKey, "style") || "");

        // Face 4
        const f4s = faces.filter((f) => /Face 4/.test(String(f.sop_face || "")));
        if (f4s.length) {
          const r = newResult("SOP 2.3 Face 4 content", "Face 4: Manufacturing Details (Código/Lote No./Fecha Fab/Vence), [[PLACEHOLDER: SOP wording]], Barcode (no dotted box), ExamplePharma logo, Address", fr.sop_section);
          for (const f4 of f4s) {
            const el = f4.elements || [];
            const mfg = el.filter((e) => /^\s*(codigo|lote\s*no|fecha\s*fab|vence)/i.test(fold(e.text)));
            const reg = el.filter((e) => /registro sanitario|^\s*(guatemala|honduras|el salvador|nicaragua|rep\W*dom|panam|costa rica|bolivia|venezuela)/i.test(fold(e.text)));
            const adr = el.filter((e) => e.sop_element === "Address" || /fabricado en|ExamplePharma pharmaceuticals|para: ExamplePharma/i.test(fold(e.text)));
            const bars = (f4.graphics || []).filter((g) => g.size_mm && g.size_mm.width < 1 && g.size_mm.height > 3);
            // A small EAN-13 has bars only ~3.2 mm tall, so the 3 mm bar filter above misses it even
            // though the extractor decoded it. Count a decoded barcode whose centre lies inside this
            // face as the barcode (AC0000, #####, #####: 29-30 % magnification symbols).
            const decodedHere = ((META[pageKey] && META[pageKey].barcodes) || []).filter((bc) => {
              const fb = f4.bbox_mm, bb = bc && bc.bbox_mm;
              if (!fb || !bb) return false;
              const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
              return cx >= fb[0] - 1 && cx <= fb[2] + 1 && cy >= fb[1] - 1 && cy <= fb[3] + 1;
            });
            const p = { panel: f4.panel || null };
            // Label and colon are often separate elements and the extractor lists
            // the colons last, so the colon is found geometrically: same line
            // (top edges within 0.6 mm), to the right, within 25 mm.
            const requiredMfg = [["Código", /^\s*codigo\b/i], ["Lote No.", /^\s*lote\s*no\b/i], ["Fecha Fab.", /^\s*fecha\s*fab\b/i], ["Vence", /^\s*vence\b/i]];
            for (const [label, re] of requiredMfg) {
              const lab = el.find(e => re.test(fold(e.text)));
              const colon = lab && (/:/.test(lab.text) || el.some(c => c !== lab && /^\s*:/.test(c.text)
                && Math.abs(c.bbox_mm[1] - lab.bbox_mm[1]) < 0.6 && c.bbox_mm[0] >= lab.bbox_mm[0] && c.bbox_mm[0] - lab.bbox_mm[2] < 25));
              row(r, "Manufacturing label " + label + " on " + f4.sop_face, lab && colon ? "pass" : "fail", {value:label + ":", ...SRC(fr.sop_section)},
                {value: !lab ? "label not found" : colon ? (/:/.test(lab.text) ? lab.text.trim() : lab.text.trim() + " :") : lab.text.trim() + " (no colon on the same line)", ...p});
            }
            row(r, "[[PLACEHOLDER: SOP wording]] block on " + f4.sop_face, reg.length ? "pass" : "fail", { value: "[[PLACEHOLDER: SOP wording]] + countries", ...SRC(fr.sop_section) }, { value: reg.length ? reg.length + " lines" : "not found", ...p });
            if (mfg.length && reg.length) {
              const mfgBottom = Math.max(...mfg.map((e) => e.bbox_mm[3]));
              const regTop = Math.min(...reg.map((e) => e.bbox_mm[1]));
              row(r, "[[PLACEHOLDER: SOP wording]] sits below the Manufacturing Details", regTop >= mfgBottom - 0.2 ? "pass" : "fail",
                { value: "Manufacturing Details, then [[PLACEHOLDER: SOP wording]]", ...SRC(fr.sop_section, "Face 4 order") }, { value: "manufacturing ends " + r2(mfgBottom) + " mm, registration starts " + r2(regTop) + " mm", ...p });
            }
            row(r, "Barcode on " + f4.sop_face, bars.length >= 15 || decodedHere.length ? "pass" : "needs_review", { value: "barcode present", ...SRC(fr.sop_section) }, { value: decodedHere.length ? decodedHere.map((bc) => (bc.symbology || "barcode") + " " + (bc.value || "") + " decoded (" + (bc.bar_count || "?") + " bars, " + r2(bc.width_mm) + " x " + r2(bc.height_mm) + " mm)").join("; ") : bars.length >= 15 ? bars.length + " bars detected" : "no bar pattern detected in the extract", ...p });
            row(r, "Address on " + f4.sop_face, adr.length ? "pass" : "fail", { value: "Fabricado en la India por: ...", ...SRC(fr.sop_section) }, { value: adr.map((e) => e.text).join(" / ") || "not found", ...p });
          }
          row(r, "Logo position and barcode dotted-box formatting verified", "needs_review", {value:"required logo position and barcode box style", ...SRC(fr.sop_section)}, {value:"logo element / dash-pattern metadata unavailable"});
          r.note = "Logo position and the barcode's dotted-box rule require review because their metadata is unavailable.";
          regrade(r);
          add(r);
        }

        // Flaps
        // Which panels are the flaps the SOP means: on a side-open carton the end
        // flaps are the W x H panels (taller than wide); on a top-open carton the
        // flaps are the L x W panels (wider than tall). The W x H panels of a
        // top-open carton are side faces the SOP table does not describe.
        const sideOpen = /side\s*open/.test(style);
        const topOpen = /top\s*open/.test(style);
        const isSopFlap = (f) => {
          const s = f.size_mm || {};
          if (sideOpen) return s.height >= s.width - 0.5;
          if (topOpen) return s.width >= s.height - 0.5;   // square top flaps (46 x 46) count
          return true;
        };
        // Every flap type except the pasting/glue strip ("Flap", "Flap (tuck/glue
        // tab)", "Flap (tuck)") can carry the trade name / AC reference.
        const isFlapFace = (f) => /^flap\b/i.test(String(f.sop_face || "")) && !/pasting/i.test(String(f.sop_face || ""));
        const flaps = faces.filter((f) => isFlapFace(f) && (f.elements || []).length && isSopFlap(f));
        const offFlap = (re) => faces.filter((f) => !flaps.includes(f) && !/Main Panel|Face [1-4]/.test(String(f.sop_face || ""))
          && (f.elements || []).some((e) => re(e))).map((f) => f.panel + " (" + f.sop_face + ")");
        if (flaps.length) {
          const r = newResult("SOP 2.3 Flaps", "Flap: Trade Name and AC Reference + Version centre-aligned from all sides; both-side-open carton 90° (right CCW, left CW); top-open-bottom-paste 180°", fr.sop_section);
          const wantRot = /side\s*open/.test(style) ? [90, 270] : /top\s*open.*bottom\s*paste/.test(style) ? [180] : null;
          let tnSeen = false, acSeen = false;
          for (const f of flaps) {
            const groups = [
              ["Trade Name", (f.elements || []).filter((e) => /Trade Name/.test(String(e.sop_element)))],
              ["AC Reference and Version", (f.elements || []).filter((e) => /AC Reference/.test(String(e.sop_element)) || /\bAC\s?\d{3,}\s?V\.?\d/i.test(e.text))],
            ];
            for (const [label, g] of groups) {
              if (!g.length) continue;
              if (label === "Trade Name") tnSeen = true; else acSeen = true;
              const u = [Math.min(...g.map((e) => inkOf(e)[0])), Math.min(...g.map((e) => inkOf(e)[1])), Math.max(...g.map((e) => inkOf(e)[2])), Math.max(...g.map((e) => inkOf(e)[3]))];
              const fb = f.bbox_mm;
              const dx = (u[0] + u[2]) / 2 - (fb[0] + fb[2]) / 2;
              const dy = (u[1] + u[3]) / 2 - (fb[1] + fb[3]) / 2;
              const p = { panel: f.panel || null };
              // Along the line: ±0.5 mm, the tolerance the main-panel centring
              // already uses. Across the lines: ±1.0 mm, because a text box
              // carries descender space below the baseline and is never
              // symmetric about the glyphs (measured ~0.8 mm on #####).
              const rot0 = (((g[0].rotation_deg || 0) % 360) + 360) % 360;
              const along = rot0 === 90 || rot0 === 270 ? dy : dx;
              const across = rot0 === 90 || rot0 === 270 ? dx : dy;
              // AC reference: 1.5 mm both ways (owner ruling 2026-11-02; Thursday's
              // ##### read 0.76 mm and ##### read 1.46 mm along the line).
              const tolAlong = label === "Trade Name" ? 0.5 : AC_REF_TOL_MM;
              const tolAcross = label === "Trade Name" ? 1.0 : AC_REF_TOL_MM;
              row(r, label + " centre-aligned on flap " + f.panel, Math.abs(along) <= tolAlong && Math.abs(across) <= tolAcross ? "pass" : "fail",
                { value: "centred: ±" + tolAlong + " mm along the line, ±" + tolAcross + " mm across the lines", ...SRC(fr.sop_section, "Flap: center-aligned from all sides") },
                { value: "offset along the line " + r2(along) + " mm, across " + r2(across) + " mm", ...p });
              const rots = [...new Set(g.map((e) => (((e.rotation_deg || 0) % 360) + 360) % 360))];
              row(r, label + " rotation on flap " + f.panel, wantRot ? (rots.every((x) => wantRot.includes(x)) ? "pass" : "fail") : "needs_review",
                { value: wantRot ? wantRot.join(" or ") + "° (style: " + (style || "unknown") + ")" : "SOP gives no rotation for style \"" + (style || "unknown") + "\"", ...SRC(fr.sop_section, "Flap") },
                { value: rots.join(", ") + "°", ...p, note: "rotation sign from the extractor is not reliable, so 90 and 270 are both accepted for a side-open carton" });
            }
          }
          // Missing content and content in the wrong place are reported differently.
          const tnElsewhere = tnSeen ? [] : offFlap((e) => /Trade Name/.test(String(e.sop_element)));
          const acElsewhere = acSeen ? [] : offFlap((e) => /AC Reference/.test(String(e.sop_element)) || /\bAC\s?\d{3,}\s?V\.?\d/i.test(e.text));
          row(r, "Trade Name printed on a flap", tnSeen ? "pass" : tnElsewhere.length ? "needs_review" : "fail", { value: "Trade Name on the flap", ...SRC(fr.sop_section) },
            { value: tnSeen ? "present" : tnElsewhere.length ? "printed on " + tnElsewhere.join(", ") + " -- not a flap per the carton style; confirm placement" : "not found on any panel outside the main faces" });
          // FIX 2026-11-25 (AC0000, [[PLACEHOLDER: SOP wording]]): the panel map has no panel for the top tuck flap, so an AC reference
          // printed there ("AC0000", 180 deg, centred above the flap) lay outside every face and read "not found on any panel".
          // Look at the page's own text: an AC reference that lies outside every mapped face is reported as present in an unmapped
          // (tuck-flap) region and left for review -- its centring cannot be graded because the flap's box is not in the extract.
          const acUnmapped = (acSeen || acElsewhere.length) ? [] :
            (((META[pageKey] && META[pageKey].sections && META[pageKey].sections.body) || []).filter((e) => e && Array.isArray(e.bbox_mm)
              && /\bAC\s?\d{3,}\s?V\.?\d/i.test(String(e.text || ""))
              && !faces.some((f) => Array.isArray(f.bbox_mm) && e.bbox_mm[0] >= f.bbox_mm[0] - 0.5 && e.bbox_mm[2] <= f.bbox_mm[2] + 0.5
                && e.bbox_mm[1] >= f.bbox_mm[1] - 0.5 && e.bbox_mm[3] <= f.bbox_mm[3] + 0.5)));
          row(r, "AC Reference and Version printed on a flap", acSeen ? "pass" : (acElsewhere.length || acUnmapped.length) ? "needs_review" : "fail", { value: "AC Reference and Version on the flap", ...SRC(fr.sop_section) },
            { value: acSeen ? "present" : acElsewhere.length ? "printed on " + acElsewhere.join(", ") + " -- not a flap per the carton style; confirm placement"
              : acUnmapped.length ? "\"" + String(acUnmapped[0].text).trim() + "\" at x " + acUnmapped[0].bbox_mm[0] + "-" + acUnmapped[0].bbox_mm[2] + " mm, y " + acUnmapped[0].bbox_mm[1] + "-" + acUnmapped[0].bbox_mm[3]
                + " mm, " + (acUnmapped[0].rotation_deg || 0) + "\u00b0, outside every mapped panel (a tuck flap the panel map does not draw); presence confirmed, position not graded -- check on the artwork"
              : "not found on any panel outside the main faces" });
          regrade(r);
          add(r);
        }

        // Main-panel sequence
        const mains = faces.filter((f) => /Main Panel/.test(String(f.sop_face || "")));
        if (mains.length) {
          const r = newResult("SOP 2.3 Main panel sequence", "Trade Name -> \"HOSPITAL USE\" (if applicable) -> Unit of dosage form -> Route of administration; Container Volume bottom left in the blue portion (reconstitution products)", fr.sop_section);
          // A bare quote-mark element sitting between two elements does not
          // count as "something in between" -- confirmed 2026-10-27 on a real
          // execution (Deflazacort #####, Outer Carton panels 2.1 and 4.3):
          // "[[PLACEHOLDER: SOP wording]]" is correctly wrapped in straight quotes per
          // 1-28's own requirement, and that opening quote is its own
          // separate text element (sop_element null) sitting right after the
          // trade name's last line, so the old iHU === iTN + 1 check failed a
          // correctly-sequenced carton purely because 1-28's own mandatory
          // punctuation was in the array between them.
          const onlyPunctuationBetween = (el, from, to) => {
            for (let i = from + 1; i < to; i++)
              if (!/^["'‘’“”]+$/.test(String(el[i].text || "").trim())) return false;
            return true;
          };
          for (const f of mains) {
            const el = (f.elements || []).slice().sort((a, b) => a.bbox_mm[1] - b.bbox_mm[1]);
            const idx = (re) => el.findIndex((e) => re.test(String(e.sop_element || "")) || re.test(e.text));
            const iTN = el.map((e) => /Trade Name/.test(String(e.sop_element))).lastIndexOf(true);
            const iHU = el.findIndex((e) => /uso\s+hospitalario|hospital\s+use/i.test(e.text));
            let iUnit = idx(/Unit of dosage form/);
            if (iUnit < 0) iUnit = el.findIndex(e => !/Trade Name/.test(String(e.sop_element || ""))
              && /^\s*\d+\s+[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(e.text)
              && !/^\s*\d+\s*(?:mg|g|mcg|µg|ml|ui|iu)\b/i.test(e.text));
            if (iUnit < 0 && (F.oralLiquid || F.injSolution)) iUnit = idx(/Container Volume/);
            const iRoute = idx(/Route of administration/);
            const p = { panel: f.panel || null };
            row(r, "Unit of dosage form printed on " + f.sop_face, iUnit >= 0 ? "pass" : "fail", { value: "dosage-unit count or applicable container volume", ...SRC(fr.sop_section) }, { value: iUnit >= 0 ? el[iUnit].text : "not found", ...p });
            if (iUnit >= 0 && iRoute >= 0)
              row(r, "Unit of dosage form sits directly above the Route on " + f.sop_face, iRoute === iUnit + 1 ? "pass" : "fail",
                { value: "Unit of dosage form, then Route of administration", ...SRC(fr.sop_section) },
                { value: el.map((e) => e.text).join(" -> "), ...p, gap_mm: r2(el[iRoute].bbox_mm[1] - el[iUnit].bbox_mm[3]) });
            if (iHU >= 0 && iTN >= 0)
              row(r, '"HOSPITAL USE" directly below the Trade Name on ' + f.sop_face,
                iHU > iTN && onlyPunctuationBetween(el, iTN, iHU) ? "pass" : "fail",
                { value: "Trade Name, then \"[[PLACEHOLDER: SOP wording]]\"", ...SRC(fr.sop_section) }, { value: el.map((e) => e.text).join(" -> "), ...p });
            if (needsRecon) {
              const blue = f.regions && f.regions.blue_portion && f.regions.blue_portion.bbox_mm;
              const cv = el.find((e) => /Container Volume/.test(String(e.sop_element)) || /^\s*\d+(?:[.,]\d+)?\s*ml\s*$/i.test(e.text));
              const ok = cv && blue && cv.bbox_mm[1] >= blue[1] - 0.2 && (cv.bbox_mm[0] + cv.bbox_mm[2]) / 2 < (blue[0] + blue[2]) / 2;
              row(r, "Container Volume bottom left in the blue portion on " + f.sop_face, cv ? (blue ? (ok ? "pass" : "fail") : "needs_review") : "fail",
                { value: "bottom left, blue portion", ...SRC(fr.sop_section, "reconstitution products") }, { value: cv ? cv.text + " at " + cv.bbox_mm.map(r2).join(", ") : "not found", ...p });
            }
          }
          regrade(r);
          add(r);
        }
      }

      // SOP 2.6 -- insert
      if (isInsert(ctype)) {
        // line spacing 1.2
        const body = els.filter((e) => e.bb && e.rot === 0 && e.pt);
        const pitches = [];
        for (let i = 1; i < body.length; i++) {
          const a = body[i - 1], b = body[i];
          if (Math.abs(a.bb[0] - b.bb[0]) > 3 || Math.abs(a.pt - b.pt) > 0.1) continue;
          const d = b.bb[1] - a.bb[1];
          if (d > 0.5 && d < 4) pitches.push({ d, pt: b.pt });
        }
        if (pitches.length >= 5) {
          const ratios = pitches.map((x) => x.d / (x.pt * 0.352778)).sort((a, b) => a - b);
          const med = ratios[Math.floor(ratios.length / 2)];
          const r = newResult("SOP 1.1.7 Insert line spacing", "Inserts (PIL): line spacing must be set to 1.2 (Normal)", "1.1.7");
          row(r, "median line spacing on this insert page", med >= 1.1 && med <= 1.35 ? "pass" : "fail",
            { value: "1.2 × font size (accepted 1.10-1.35)", ...SRC("1.1.7") },
            { value: r2(med) + " × font size, from " + ratios.length + " consecutive line pairs" });
          regrade(r);
          add(r);
        }
        // composition content unbold
        const hi = els.findIndex((e) => e.bold && /^\s*composici[oó]n\b/i.test(e.text));
        if (hi >= 0) {
          const r = newResult("SOP 2.6.3 Insert composition style", "Composition (Bold) / Content (unbold)", "2.6.3");
          const head = els[hi];
          const content = [];
          for (let j = hi + 1; j < els.length && content.length < 10; j++) {
            const e = els[j];
            if (!e.bb || !head.bb) break;
            const cont = /^\s*[•\-–]/.test(e.text) || BASIS_RE.test(fold(e.text)) || EXCIP_RE.test(fold(e.text)) || e.bb[0] > head.bb[0] + 1;
            if (!cont || e.bb[1] - (content.length ? content[content.length - 1].bb[3] : head.bb[3]) > 3) break;
            content.push(e);
          }
          const boldLines = content.filter((e) => e.bold);
          row(r, "composition content lines are not bold", content.length ? (boldLines.length ? "fail" : "pass") : "needs_review",
            { value: "content unbold", ...SRC("2.6.3") },
            { value: content.length ? (boldLines.length ? "bold: " + boldLines.map((e) => e.text).join(" | ") : content.length + " content lines, none bold") : "content lines could not be delimited under \"" + head.text + "\"" });
          regrade(r);
          add(r);
        }
        // trade name centred (first insert page only)
        const fi = entry.face_results && entry.face_results.faces ? Object.values(entry.face_results.faces)[0] : null;
        const outer = fi && fi.regions && fi.regions.outer_line ? fi.regions.outer_line.bbox_mm : fi ? fi.bbox_mm : null;
        const tn = fi ? (fi.elements || []).filter((e) => e.order <= 3 && /Preamble|Trade Name/i.test(String(e.sop_element)) && e.rotation_deg === 0) : [];
        // Only a short heading-style trade name ("METFORMINA ExamplePharma" / "500 mg
        // Tabletas") counts -- not a body sentence that mentions the product.
        const headingLike = (e) => sq(e.text).split(" ").length <= 6 && !/[.;:]\s*\S/.test(sq(e.text));
        const tnBlock = tn.filter((e) => headingLike(e) && (/^[A-ZÁÉÍÓÚÑ0-9+\- ]{3,}\s+ExamplePharma\b/.test(sq(e.text)) || (tn[0] && /ExamplePharma/i.test(tn[0].text) && Math.abs(e.bbox_mm[1] - tn[0].bbox_mm[3]) < 1) || (tn[0] && e !== tn[0] && headingLike(tn[0]) && /^[A-ZÁÉÍÓÚÑ0-9+\- ]{3,}\s+ExamplePharma\b/.test(sq(tn[0].text)) && Math.abs(e.bbox_mm[1] - tn[0].bbox_mm[1]) < 1)));
        // The centred title can be followed one line below by the same trade name set LEFT-aligned in the body ("¿Qué es CIPRAFLOXACINO
        // ExamplePharma...?" / "CIPRAFLOXACINO ExamplePharma 500 mg ..."): that line sits on the body's left margin and is not part of the title
        // block, but it passed the same heading test and dragged the block centre 23 mm to the left (AC0000 / AC0000). Drop the lines that
        // start on the body margin when at least one line of the block does not; a title that is itself on the margin stays and fails.
        const bodyLeftCounts = {};
        els.filter((e) => e.bb && e.rot === 0).forEach((e) => { const k = Math.round(e.bb[0] * 2) / 2; bodyLeftCounts[k] = (bodyLeftCounts[k] || 0) + 1; });
        const bodyLeft = Number((Object.entries(bodyLeftCounts).sort((a, b) => b[1] - a[1])[0] || [null])[0]);
        const onMargin = (e) => Number.isFinite(bodyLeft) && Math.abs(e.bbox_mm[0] - bodyLeft) <= 0.75;
        const titleLines = tnBlock.filter((e) => !onMargin(e));
        if (titleLines.length && titleLines.length < tnBlock.length) tnBlock.splice(0, tnBlock.length, ...titleLines);
        if (outer && tnBlock.length && /ExamplePharma/i.test(tnBlock.map((e) => e.text).join(" "))) {
          const r = newResult("SOP 2.6.3 Insert trade name position", "Trade name/Translated name in sync with the carton (Center Align)", "2.6.3");
          // The title can be one line in TWO spans ("SERTRALINA CLORHIDRATO ExamplePharma" + "50 mg Tabletas
          // recubiertas"), so the block is every span on the title line, measured on the printed glyphs (the
          // second span carries trailing spaces). AC0000 read only the first span: -9.98 mm for a title
          // that is centred to 0.0 mm.
          const inkX = (e) => e.ink_bbox_mm || e.bbox_mm;
          const cx = (Math.min(...tnBlock.map((e) => inkX(e)[0])) + Math.max(...tnBlock.map((e) => inkX(e)[2]))) / 2;
          const dx = cx - (outer[0] + outer[2]) / 2;
          row(r, "trade name centred across the insert width", Math.abs(dx) <= 0.5 ? "pass" : "fail",
            { value: "centred ±0.5 mm", ...SRC("2.6.3") }, { value: "offset " + r2(dx) + " mm (" + tnBlock.map((e) => e.text).join(" ") + ")" });
          regrade(r);
          add(r);
        }
      }
      // SOP 2.1.6 -- tube: the header states "Size (L x W)" and "Dia of tube", and the drawing carries the same two dimensions as callouts.
      // The flat tube is as wide as the tube is round, so width = pi x diameter (19 mm -> 59.69, 22 mm -> 69.12 on AC0000).
      // Derived from geometry, not worded in the SOP, so a mismatch is needs_review for a person, never a fail.
      if (isTube(ctype)) {
        const sizeTxt = headerValue(pageKey, "dimension"), diaTxt = headerValue(pageKey, "dia_of_tube");
        const nums = (t) => (String(t || "").match(/\d+(?:[.,]\d+)?/g) || []).map((x) => parseFloat(x.replace(",", ".")));
        const sz = nums(sizeTxt), dia = nums(diaTxt)[0];
        const dc = (META[pageKey] && META[pageKey].dimension_check) || {};
        const callouts = Array.isArray(dc.callouts_mm) ? dc.callouts_mm : [];
        if (sz.length >= 2 && Number.isFinite(dia)) {
          const r = newResult("SOP 2.1.6 Tube size", "Tube header: Size in mm (L x W) and Dia of tube must agree with each other and with the drawing", "2.1.6");
          const W = Math.min(sz[0], sz[1]), L = Math.max(sz[0], sz[1]);
          const circ = Math.PI * dia;
          row(r, "flat width equals the tube circumference (pi x diameter)", Math.abs(W - circ) <= 1.0 ? "pass" : "needs_review",
            { value: "pi x " + dia + " mm = " + r2(circ) + " mm (+-1 mm)", ...SRC("2.1.6", "derived from geometry: a flat tube is as wide as it is round") },
            { value: "width " + W + " mm in the header (" + sizeTxt + "; Dia " + diaTxt + ")" });
          if (callouts.length) {
            const hit = (v) => callouts.some((k) => Math.abs(k - v) <= 0.5);
            row(r, "the header size matches the dimension callouts drawn on the tube", hit(W) && hit(L) ? "pass" : "needs_review",
              { value: "header " + L + " x " + W + " mm", ...SRC("2.1.6") },
              { value: "callouts on the drawing: " + callouts.join(", ") + " mm" });
          }
          regrade(r);
          add(r);
        }
      }
    } catch (err) {
      results.push({
        rule_id: "SOP alignment",
        verdict: "needs_review",
        failed_constraints: [],
        evidence: [{ constraint: "SOP alignment step completed", verdict: "needs_review", expected: { value: "no error" }, found: { value: String((err && err.message) || err) } }],
        note: "The SOP alignment step failed on this page; earlier verdicts are unchanged.",
        override: TAG,
      });
    }

    // page status -- same policy as the 2026-10-05 block: non-insert pages are
    // re-derived from every verdict; insert pages only gain or lose "fail".
    const st = results.map((x) => x.verdict);
    if (!isInsert(ctype)) {
      if (entry.face_results && entry.face_results.overall_status) st.push(entry.face_results.overall_status);
      entry.overall_status = st.includes("fail")
        ? "fail"
        : st.some((x) => ["needs_review", "not_checked", "no_reference_data", "spec_unavailable"].includes(x))
          ? "needs_review"
          : "pass";
    } else if (st.includes("fail")) entry.overall_status = "fail";
    else if (entry.overall_status === "fail") entry.overall_status = "pass";
  }
  return out;
})(__sopFinal);


// RULE (owner, 2026-11-03): if anything fails a check, the report must SHOW what failed.
// A rule whose verdict is fail must carry at least one evidence row with verdict fail for every
// failed constraint it lists, and a plain-language row when nothing else says why. Without this
// a rule could read "fail" above four green rows (AC0000 1-43), and nobody could tell what was wrong.
function ensureFailureVisible(r) {
  if (!r || r.verdict !== 'fail') return;
  if (!Array.isArray(r.evidence)) r.evidence = [];
  const failRows = () => r.evidence.filter((e) => e && e.verdict === 'fail');
  for (const fc of r.failed_constraints || []) {
    if (!fc) continue;
    const text = fc.constraint || fc.rule || 'failed check';
    if (failRows().some((e) => e.constraint === text)) continue;
    const req = fc.required !== undefined ? fc.required : fc.spec;
    r.evidence.push({
      constraint: text,
      verdict: 'fail',
      expected: { value: req === undefined ? null : req, source: 'rule', source_kind: 'query' },
      found: { value: fc.found === undefined ? null : fc.found, ...(fc.panel ? { panel: fc.panel } : {}) },
    });
  }
  if (!failRows().length) {
    r.evidence.push({
      constraint: 'this rule failed',
      verdict: 'fail',
      expected: { value: null, source: 'rule', source_kind: 'query' },
      found: { value: r.note || 'the check failed but recorded no detail; open the raw result of this rule' },
    });
  }
  const tally = { of: r.evidence.length };
  for (const e of r.evidence) tally[e.verdict] = (tally[e.verdict] || 0) + 1;
  r.evidence_summary = tally;
}

for (const __pg of Object.values(__sopAligned || {})) {
  if (!__pg || typeof __pg !== 'object') continue;
  for (const __r of __pg.component_results || []) ensureFailureVisible(__r);
  const __fr = __pg.face_results;
  if (__fr && __fr.faces) for (const __f of Object.values(__fr.faces)) for (const __c of (__f && __f.checks) || []) ensureFailureVisible(__c);
}
return [{ json: __sopAligned }];
