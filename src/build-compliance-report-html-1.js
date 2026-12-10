// n8n Code node: "Build Compliance Report (HTML)1"
// VERSION: REPORT-NEEDS-REVIEW-COUNTER-V1.0-20261005
// Artwork Compliance Report -- joins the two compliance nodes into one HTML
// document plus a machine-readable summary.
//
// Inputs, both keyed by page:
//   Header Compliance (spec-driven)   -> { pageN: { query_results[], ... } }
//   Component Compliance (all pages)  -> { "pageN - Label": { component_results[], ... } }
// They are joined on page_number, which both carry.
//
// Verdicts are NOT collapsed into pass/fail. Four states are reported and each
// means something different to a reviewer:
//   fail               a real defect measured on the artwork
//   pass               checked and correct
//   not_applicable     the rule does not address this component
//   no_reference_data  we could not check -- the input is missing, and the
//                      report says exactly what is missing
// Rolling the last two into "pass" would report work as done that was not.

function readNode(name) {
  try {
    const j = $(name).first().json;
    return j && typeof j === "object" ? j : {};
  } catch (e) {
    return {};
  }
}

// Every item a node emitted, not just the first. The 1-50 formatter emits one
// item PER PIL SECTION, so .first() would keep section 1 and silently drop the
// rest. Returns [] for a node that did not run on this execution -- the PIL
// branch is skipped entirely when no Spanish PIL is attached.
function readNodeAll(name) {
  try {
    return ($(name).all() || []).map((i) => i && i.json).filter(Boolean);
  } catch (e) {
    return [];
  }
}

// Header cells whose reference value lives in the webhook.
const WEBHOOK_CELL_FIELDS = {
  product_name: "product_name",
  ac_reference: "ac_reference",
  product_code: "product_code",
  barcode: "d_code",
};

// Fallback: identify each source from the SHAPE of what arrives on the input,
// so the node still works if a source is renamed or wired differently. A
// header page carries query_results; a component page carries
// component_results. Nothing else in the workflow looks like either.
function classifyInputs() {
  const header = {},
    component = {};
  try {
    for (const item of $input.all()) {
      for (const [k, v] of Object.entries(item.json || {})) {
        if (!v || typeof v !== "object") continue;
        if (Array.isArray(v.query_results)) header[k] = v;
        else if (Array.isArray(v.component_results)) component[k] = v;
      }
    }
  } catch (e) {
    /* no input to read */
  }
  return { header, component };
}

let headerOut = readNode("Header Compliance (spec-driven)");
let componentOut = readNode("Component Compliance (all pages)");
if (!Object.keys(headerOut).length || !Object.keys(componentOut).length) {
  const fb = classifyInputs();
  if (!Object.keys(headerOut).length) headerOut = fb.header;
  if (!Object.keys(componentOut).length) componentOut = fb.component;
}
const webhook = readNode("Artwork Webhook V2").body || {};
// Automated review: the Artwork_Creation workflow triggers the review itself and sends automated_run = true; the report says so at the top.
const automatedRun = webhook.automated_run === true || String(webhook.automated_run).toLowerCase() === "true";

// ── join both nodes on page number ─────────────────────────────────────────
const pages = new Map();
function slot(pageNumber) {
  const n = Number(pageNumber) || 0;
  if (!pages.has(n))
    pages.set(n, {
      page_number: n,
      page_name: null,
      component_type: null,
      results: [],
      cells: [],
      coverage: {},
    });
  return pages.get(n);
}
for (const entry of Object.values(headerOut)) {
  if (!entry || typeof entry !== "object" || !entry.page_number) continue;
  const p = slot(entry.page_number);
  p.page_name = p.page_name || entry.page_name;
  p.component_type = p.component_type || entry.component_type;
  for (const r of entry.query_results || [])
    p.results.push({ ...r, area: "Header" });
  // The header node ALSO verifies every cell of the table individually --
  // a separate layer from the queries, and the report dropped it entirely.
  for (const c of entry.cell_verifications || []) p.cells.push(c);
  if (entry.rules_matched != null)
    p.coverage.header_rules_matched = entry.rules_matched;
}
for (const entry of Object.values(componentOut)) {
  if (!entry || typeof entry !== "object" || !entry.page_number) continue;
  const p = slot(entry.page_number);
  p.page_name = entry.page_name || p.page_name;
  p.component_type = entry.component_type || p.component_type;
  for (const r of entry.component_results || [])
    p.results.push({ ...r, area: "Component" });
  // A component whose copy could not be read at all. The component node returns
  // no results for it, only a note -- and that note was going nowhere, so the
  // page rendered as a blank section and read like "nothing to say about this
  // component" when the truth is "none of this component was audited".
  if (entry.unreadable_body) {
    p.unreadable = {
      reason: entry.unreadable_reason || "outlined",
      note: entry.note || "",
      evidence: entry.unreadable_evidence || {},
    };
  }
  // SOP layout results ride along on the same entry.
  if (entry.face_results) p.layout = entry.face_results;
  // Orientation/rotation findings ride along the same way -- informational,
  // not folded into pass/fail counts or totals.
  if (entry.orientation_check) p.orientation = entry.orientation_check;
    if (p.layout && p.layout.face_index) p.faceIndex = p.layout.face_index;
  if (entry.rules_applied != null)
    p.coverage.component_rules_applied = entry.rules_applied;
  if (entry.rules_not_yet_implemented != null)
    p.coverage.component_rules_not_implemented =
      entry.rules_not_yet_implemented;
}
// ── AI-assisted rules ─────────────────────────────────────────────────────
// Read by name from "Parse AI Audit", the same way the 1-50 sections are, so
// the branch needs no wiring into this node. Every verdict on these rows was
// decided in that node from facts the agent supplied -- the agent never sets a
// verdict itself -- so they render exactly like any other rule.
const aiRows = readNodeAll("Parse AI Audit").filter(
  (j) => j && j.ai_audit && j.rule_id,
);
for (const r of aiRows) {
  // Attach to the page it was measured on. page_number is the join key every
  // other source uses here.
  const p =
    pages.get(Number(r.page_number) || 0) ||
    [...pages.values()].find((x) => x.page_name === r.page_key);
  if (!p) continue;
  // An AI-assisted rule REPLACES the code-only version of the same rule on that
  // page. Skipping instead -- which is what this did at first -- meant the AI
  // rows never appeared at all: the component node has already emitted its own
  // 1-23 by the time these are read, so the new result was dropped every time
  // and the report showed the old three rows as though nothing had changed.
  //
  // Replacement, not addition, because the AI version is a superset: it reads
  // the same route, adds the SOP 3.3 table membership test, and adds the two
  // judgements the code cannot make. Keeping both would print the same rule
  // twice with different wording.
  // Two ways an AI result can meet a code result for the same rule.
  //
  // REPLACE is the default: the AI version is a superset (1-23 reads the same
  // route AND judges it; 1-25 since 2026-09-11 matches the excipient AND
  // judges whether its warning is conveyed), so keeping both would print one
  // rule twice.
  //
  // APPEND exists for a rule where the code result is graded and the agent is
  // only a second opinion that should widen the findings, never narrow them --
  // no rule currently uses it, but a miss by the agent must never be able to
  // erase a real code-side failure, so the mechanism stays available.
  const at = p.results.findIndex((x) => String(x.rule_id) === String(r.rule_id));
  if (r.report_mode === "append" && at >= 0) {
    const base = p.results[at];
    p.results[at] = {
      ...base,
      evidence: [...(base.evidence || []), ...(r.evidence || [])],
      ai_assisted_addendum: true,
    };
    continue;
  }
  const row = {
    ...r,
    area: "Component",
    superseded_note:
      at >= 0
        ? "This rule is now AI-assisted. It replaces the measurement-only version, "
          + "which could read the route and the dosage form but could not judge whether "
          + "they suit each other."
        : undefined,
  };
  if (at >= 0) p.results[at] = row;
  else p.results.push(row);
}

// ── query 1-50: the whole Insert against the reference PIL ────────────────
// Read by name from the formatter on the PIL branch, then attached to the
// Insert page here. This repeats what "Merge Into Report" does for the other
// renderer; doing it in this node means no wiring has to change.
const pil150 = readNodeAll("Format PIL Comparison Result").filter((j) =>
  String(j.rule_id || "").startsWith("1-50"),
);
// When no Spanish PIL is attached, "IF PIL Available" stops the whole branch
// (it gates on body.pil_spanish_data_available), so no 1-50 result is produced
// at all. Reporting nothing would leave the reader unable to tell "this insert
// matches the PIL" from "nobody compared them" -- so the absence is stated.
// The reverse case: a Spanish PIL WAS available, so the branch should have
// produced sections, and none arrived. Reading a node by name only works once
// that node has executed, and n8n v1 orders parallel branches by their vertical
// position on the canvas -- the PIL branch currently sits above the compliance
// branch, so it finishes first. If anyone ever drags it below, this node would
// read nothing and 1-50 would disappear from the report without a word. Saying
// so turns a silent regression into a visible one.
const anyPilAvailable =
  webhook.pil_spanish_data_available === true || webhook.pil_data_available === true;
if (pil150.length === 0 && anyPilAvailable) {
  const insertPagesLate = [...pages.values()].filter(
    (p) =>
      /insert/i.test(String(p.page_name || "")) ||
      /insert/i.test(String(p.component_type || "")),
  );
  if (insertPagesLate.length) {
    insertPagesLate[insertPagesLate.length - 1].results.push({
      rule_id: "1-50",
      area: "Component",
      verdict: "no_reference_data",
      failed_constraints: [],
      note:
        "Not checked, and it should have been. The Art Creation record reports a "
        + "Patient Information Leaflet is available, so the insert-vs-PIL comparison "
        + "was expected to run, but no result reached this report. The usual cause is ordering: this "
        + "node reads \"Format PIL Comparison Result\" by name, which only returns "
        + "data once that node has executed, and n8n runs parallel branches in canvas "
        + "order (top first). Check that the PIL branch still sits ABOVE the "
        + "compliance branch, and that the AI step did not error.",
    });
  }
}
if (!pil150.length && !anyPilAvailable) {
  const insertPagesNone = [...pages.values()].filter(
    (p) =>
      /insert/i.test(String(p.page_name || "")) ||
      /insert/i.test(String(p.component_type || "")),
  );
  if (insertPagesNone.length) {
    insertPagesNone[insertPagesNone.length - 1].results.push({
      rule_id: "1-50",
      area: "Component",
      verdict: "no_reference_data",
      failed_constraints: [],
      note:
        "Not checked. No Patient Information Leaflet is attached to this product "
        + "in either language (the Art Creation record reports "
        + "pil_spanish_data_available = "
        + JSON.stringify(webhook.pil_spanish_data_available === undefined
            ? "not set" : webhook.pil_spanish_data_available)
        + " and pil_data_available = "
        + JSON.stringify(webhook.pil_data_available === undefined
            ? "not set" : webhook.pil_data_available)
        + "), so there is no reference document to compare the insert against and "
        + "the comparison was never run.",
    });
  }
}
if (pil150.length) {
  // 1-50 audits the insert as a WHOLE, so it belongs on one page rather than
  // being split across them, and it reads best after both pages have been
  // listed -- so the LAST insert page.
  //
  // Matched on page_name, not component_type. component_type is "Insert" for
  // every insert page, so an exact test for "Insert Page 2" can never match and
  // silently lands everything on page 1; the page NAME is what distinguishes
  // them. Taking the last insert page also holds for a one-page or three-page
  // insert, where a hardcoded "Page 2" does not.
  const isInsert = (p) =>
    /insert/i.test(String(p.page_name || "")) ||
    /insert/i.test(String(p.component_type || ""));
  const insertPages = [...pages.values()].filter(isInsert);
  const insertPage = insertPages.length
    ? insertPages[insertPages.length - 1]
    : null;
  // A pre-merged source already carries these rows. Injecting again would
  // duplicate every section, so each rule id is added at most once.
  const target = insertPage || slot(0);
  if (!insertPage) {
    target.page_name = "Query 1-50 (no Insert page found to attach to)";
    target.component_type = target.component_type || null;
  }
  const already = new Set(target.results.map((r) => String(r.rule_id)));
  for (const r of pil150) {
    if (already.has(String(r.rule_id))) continue;
    already.add(String(r.rule_id));
    target.results.push({
      ...r,
      area: "Component",
      // Listed on this page, but measured over the whole insert.
      note:
        (r.note ? r.note + " " : "") +
        "This check covers the insert as a whole" +
        (insertPages.length > 1
          ? " (all " + insertPages.length + " insert pages), and is listed here on the last of them."
          : "."),
    });
  }
}

const pageList = [...pages.values()].sort(
  (a, b) => a.page_number - b.page_number,
);

// ── how much of this artwork could actually be read ───────────────────────
// A file can arrive with every word converted to curves, or placed as a
// picture. Either way there is no text to extract, so the rules cannot run --
// and the danger is that the report then LOOKS clean. Metformin ##### arrived
// with 3 of its 4 components unreadable and still printed a defect count, one
// drawn entirely from the single component that had been exported properly.
// Say it at the top, before any number that might be read as reassurance.
const unreadablePages = pageList.filter((p) => p.unreadable);
const componentPages = pageList.filter((p) => p.component_type);
const mostlyUnreadable =
  unreadablePages.length > 0 &&
  unreadablePages.length >= Math.max(1, componentPages.length) / 2;
// Built lazily: esc() is declared further down, so this cannot run yet.
const unreadableBanner = () => !unreadablePages.length
  ? ""
  : `<div class="unread">
  <div class="uh">${
    unreadablePages.length >= componentPages.length && componentPages.length
      ? "This artwork could not be audited"
      : unreadablePages.length +
        " of " +
        componentPages.length +
        " components could not be audited"
  }</div>
  <p>${
    unreadablePages.every((p) => p.unreadable.reason === "rasterised")
      ? "The copy on these components is a <b>picture</b>, not text."
      : unreadablePages.some((p) => p.unreadable.reason === "rasterised")
        ? "The copy on these components is either a <b>picture</b> or <b>text converted to outlines</b>."
        : "The copy on these components has been <b>converted to outlines</b> &mdash; every letter is a vector shape rather than a character."
  } Selecting all the text in the PDF will not select it, and nothing can be extracted from it: no words, no font, no point size, no position. The checks below were therefore <b>not run</b> on ${
    unreadablePages.length === 1 ? "this component" : "these components"
  }.</p>
  <p><b>Read the numbers on this report with that in mind.</b> A low defect count here does not mean the artwork is clean &mdash; it means most of it was never looked at. ${
    componentPages.length > unreadablePages.length
      ? "Only the readable component" +
        (componentPages.length - unreadablePages.length === 1 ? "" : "s") +
        " contributed to the totals."
      : "No compliance conclusion can be drawn from this file at all."
  }</p>
  <p>What to do: ask for a re-export <b>with live text</b> (in Illustrator or CorelDRAW, export without &ldquo;convert text to curves/outlines&rdquo;, and place copy as text rather than as a linked image), then run the audit again. OCR is not a substitute &mdash; it can guess the words but never the point size or the position, and most of these rules measure exactly those.</p>
  <div class="uev">Affected: ${unreadablePages
    .map(
      (p) =>
        esc("page " + p.page_number + " " + (p.page_name || p.component_type || "")) +
        " (" +
        (p.unreadable.reason === "rasterised" ? "image" : "outlined") +
        (p.unreadable.evidence && p.unreadable.evidence.path_count
          ? ", " + p.unreadable.evidence.path_count + " vector paths"
          : "") +
        (p.unreadable.evidence && p.unreadable.evidence.image_count
          ? ", " + p.unreadable.evidence.image_count + " images"
          : "") +
        ", 0 readable characters)",
    )
    .join("; ")}</div>
</div>`;

// Rule id -> { reason, pages[] }. The same rule is typically not applicable on
// many pages for the same reason, so it is listed once with the pages beside it.
const notApplicable = new Map();
const notChecked = new Map();
function collect(map, r, pageLabel) {
  const key = String(r.rule_id);
  if (!map.has(key))
    map.set(key, {
      rule_id: key,
      reason: r.note || null,
      query_text: r.query_text || null,
      pages: [],
    });
  const e = map.get(key);
  if (!e.reason && r.note) e.reason = r.note;
  if (!e.pages.includes(pageLabel)) e.pages.push(pageLabel);
}

// ── SOP layout, face by face ───────────────────────────────────────────────
// The component node resolves each panel of the dieline to the face the SOP
// names, measures it, and lists every element under the face it is printed on.
// This renders that: the face and its size, the regions inside it, what was
// measured and against what, then the elements with their roles.
// Panel legend. Every rule in this report addresses a face by its ROW.COLUMN
// number, and a reader who does not already know that convention cannot use
// any of it. The notation text comes from the compliance node rather than
// being written here, so the explanation cannot drift from the numbering it
// describes.
//
// Static by design: this renders to PDF, so nothing here is expandable or
// interactive -- every panel is listed, always.
function faceIndexSection(fi) {
  if (!fi || !fi.panels || !fi.panels.length) return "";
  const grid =
    fi.grid_rows && fi.grid_cols
      ? '<div class="where">This component is laid out as ' +
        fi.grid_rows +
        " row" + (fi.grid_rows === 1 ? "" : "s") +
        " by " + fi.grid_cols +
        " column" + (fi.grid_cols === 1 ? "" : "s") + ".</div>"
      : "";
  const rows = fi.panels
    .map((p) => {
      const size = p.size_mm
        ? esc(p.size_mm.width + " \u00d7 " + p.size_mm.height + " mm")
        : '<span class="muted">not measured</span>';
      return (
        "<tr>" +
        '<td class="nowrap"><b>' + esc(p.panel || "?") + "</b></td>" +
        '<td class="nowrap">' +
        (p.row != null ? "row " + esc(p.row) : "") +
        (p.col != null ? ", column " + esc(p.col) : "") +
        "</td>" +
        "<td>" + esc(p.sop_face || "not classified") + "</td>" +
        '<td class="nowrap">' + size + "</td>" +
        "<td>" +
        (p.identified_by
          ? '<span class="muted">' + esc(String(p.identified_by)) + "</span>"
          : "") +
        "</td>" +
        "</tr>"
      );
    })
    .join("");
  // No prose explanation here. The Position column below states "row N,
  // column M" outright, which is self-describing, and the narrative
  // explanation is being left to the AI agent rather than hand-written.
  return (
    grid +
    '<table class="ev"><thead><tr><th>Panel</th><th>Position</th><th>SOP face</th><th>Size</th><th>Identified by</th></tr></thead><tbody>' +
    rows +
    "</tbody></table>"
  );
}

function faceSection(layout) {
  if (!layout || !layout.faces || !Object.keys(layout.faces).length) {
    if (!layout) return "";
    return (
      '<div class="blurb">' +
      esc(layout.note || "No SOP layout audit for this component.") +
      "</div>"
    );
  }
  const V = {
    pass: "pass",
    fail: "fail",
    needs_review: "needs_review",
    not_applicable: "not_applicable",
    not_checked: "not_applicable",
    no_reference_data: "no_reference_data",
  };

  const evRows = (evidence) =>
    (evidence || [])
      .map((e) => {
        const exp = e.expected || {},
          fnd = e.found || {};
        const src = exp.source
          ? '<span class="src ' +
            (exp.source_kind || "none") +
            '">' +
            esc(
              {
                sop: "SOP",
                record: "record",
                query: "query",
                artwork: "artwork",
              }[exp.source_kind] || "?",
            ) +
            "</span> " +
            esc(exp.source) +
            (exp.source_note
              ? '<div class="srcn">' + esc(exp.source_note) + "</div>"
              : "")
          : '<span class="muted">no reference stated</span>';
        // "Measured against" is the point of the whole schema: a number means
        // nothing without the thing it was compared to.
        // The plain sentence leads. It says what was measured, from where, and
        // what is wrong, without the reader having to hold a coordinate system
        // in their head.
        const plain = fnd.explanation
          ? '<div class="plain">' + esc(String(fnd.explanation)) + "</div>"
          : "";
        const against = fnd.measured_against
          ? '<div class="where">measured against ' +
            esc(String(fnd.measured_against)) +
            "</div>"
          : "";
        const extra = fnd.note
          ? '<div class="srcn">' + esc(String(fnd.note)) + "</div>"
          : "";
        return `<tr class="${e.verdict}">
      <td>${esc(e.constraint)}</td>
      <td><span class="badge ${V[e.verdict] || "not_applicable"}">${esc(e.badge || String(e.verdict).replace(/_/g, " "))}</span></td>
      <td>${exp.value == null ? '<span class="muted">\u2014</span>' : renderValue(exp.value, 1)}</td>
      <td>${src}</td>
      <td>${fnd.value == null ? '<span class="muted">\u2014</span>' : renderValue(fnd.value, 1)}${plain}${against}${extra}</td>
    </tr>${lineRows(fnd)}`;
      })
      .join("");

// One row per measured line, under the check that measured it.
//
// A containment verdict on its own is not actionable: it says a line is outside
// a box without saying where the line is, where it is allowed to be, or how far
// it has to move. All three are already in the evidence; this puts them on the
// page.
function lineRows(fnd) {
  const lines = fnd && Array.isArray(fnd.lines) ? fnd.lines : [];
  if (!lines.length) return "";
  const rng = (r) =>
    r && r.from != null ? esc(r.from + "\u2013" + r.to + " mm") : "\u2014";
  return lines
    .map((l) => {
      const c = l.centre_mm || {};
      const sp = l.span_mm || {};
      const al = l.allowed_centre_mm || {};
      // The sentence a reviewer acts on, then the raw page coordinates in
      // small print for locating it in the PDF.
      const said = l.plain
        ? '<div class="plain">' + esc(String(l.plain)) + "</div>"
        : "";
      const where =
        '<div class="where">on the page: occupies x ' + rng(sp.x) + ", y " +
        rng(sp.y) + " &nbsp;\u00b7&nbsp; centre x " + esc(String(c.x)) +
        " mm, y " + esc(String(c.y)) + " mm</div>";
      return `<tr class="${l.inside ? "pass" : "fail"} sub">
      <td class="subfield">\u21b3 ${esc(String(l.text || "").trim())}</td>
      <td><span class="badge ${l.inside ? "pass" : "fail"}">${l.inside ? "inside" : "outside"}</span></td>
      <td>centre x ${rng(al.x)}<br>centre y ${rng(al.y)}</td>
      <td class="muted">\u2014</td>
      <td>${said}${where}</td>
    </tr>`;
    })
    .join("");
}

  // No cap. An earlier slice(0, 60) silently dropped 277 of the 480 elements on
  // one artwork -- 168 of them from a single insert page -- while the table
  // above it still read as a complete inventory. A truncated list that does not
  // say it is truncated is worse than a long one.
  const elRows = (els) =>
    (els || [])
      .map(
        (e) => `<tr>
      <td class="rid">${e.order != null ? e.order : ""}</td>
      <td>${e.sop_element ? esc(e.sop_element) : '<span class="muted">not labelled</span>'}</td>
      <td>${esc(String(e.text || "").slice(0, 90))}</td>
      <td class="nowrap">${e.size_mm ? esc(e.size_mm.width) + "&nbsp;\u00d7 " + esc(e.size_mm.height + "\u00a0mm") : ""}</td>
      <td class="nowrap">${
        e.font
          ? esc(
              (e.font.size_pt != null ? e.font.size_pt + "pt" : "") +
                (e.font.bold ? " bold" : "") +
                (e.font.colour ? " " + e.font.colour : ""),
            )
          : ""
      }</td>
      <td class="nowrap">${e.rotation_deg ? esc(e.rotation_deg + "\u00b0") : ""}</td>
      <td>${e.in_region ? esc(e.in_region) : ""}</td>
    </tr>`,
      )
      .join("");

  const faceBlock = (name, f) => {
    const checks = (f.checks || []).flatMap((g) => g.evidence || []);
    const tracks = f.tracks || [];
    const nEls =
      (f.element_count || 0) +
      tracks.reduce((n, t) => n + (t.element_count || 0), 0);
    return `<h4>${esc(name)}
        <span class="pill ${f.verdict === "fail" ? "FAIL" : f.verdict === "pass" ? "PASS" : ""}">${esc(String(f.verdict).replace(/_/g, " "))}</span>
        <span class="cnt">${f.size_mm ? esc(f.size_mm.width + " \u00d7 " + f.size_mm.height + " mm") : ""}${nEls ? " \u00b7 " + nEls + " element" + (nEls === 1 ? "" : "s") : ""}</span></h4>
      ${f.identified_by ? '<div class="blurb">Identified by ' + esc(f.identified_by) + "</div>" : ""}
      ${
        f.regions && Object.keys(f.regions).length
          ? '<div class="cov">' +
            Object.entries(f.regions)
              .map(
                ([rn, rg]) =>
                  esc(rn.replace(/_/g, " ")) +
                  " " +
                  esc(
                    rg.size_mm
                      ? rg.size_mm.width + "\u00d7" + rg.size_mm.height + "mm"
                      : "",
                  ) +
                  (rg.share_pct != null ? " (" + rg.share_pct + "%)" : ""),
              )
              .join(" &nbsp;\u00b7&nbsp; ") +
            "</div>"
          : ""
      }
      ${checks.length ? '<table class="ev"><tr><th>Constraint</th><th></th><th>Required</th><th>Reference source</th><th>Found on artwork</th></tr>' + evRows(checks) + "</table>" : ""}
      ${tracks
        .map(
          (t) =>
            `<div class="cov">Track ${t.track} at ${t.rotation_deg}\u00b0 \u2014 ${esc(
              t.size_mm
                ? t.size_mm.width + "\u00d7" + t.size_mm.height + "mm"
                : "",
            )}, ${t.element_count} elements${
              t.inclusions_missing && t.inclusions_missing.length
                ? ", missing: " + esc(t.inclusions_missing.join(", "))
                : ""
            }</div>` +
            (t.elements && t.elements.length
              ? '<table class="els"><tr><th>#</th><th>SOP element</th><th>Text</th><th>Size</th><th>Font</th><th>Rot</th><th>Region</th></tr>' +
                elRows(t.elements) +
                "</table>"
              : ""),
        )
        .join("")}
      ${
        f.elements && f.elements.length
          ? '<table class="els"><tr><th>#</th><th>SOP element</th><th>Text</th><th>Size</th><th>Font</th><th>Rot</th><th>Region</th></tr>' +
            elRows(f.elements) +
            "</table>"
          : ""
      }`;
  };

  const head = [
    layout.sop_section ? "SOP " + layout.sop_section : null,
    layout.sop_layout || null,
    layout.declared_size_mm
      ? "declared " +
        (typeof layout.declared_size_mm === "string"
          ? layout.declared_size_mm
          : // The header's own wording is the clearest thing to show; the parsed
            // L/W/H are only a fallback when it could not be read verbatim.
            layout.declared_size_mm.source_text ||
            Object.entries(layout.declared_size_mm)
              .filter(([k, v]) => v != null && k !== "source_text")
              .map(([k, v]) => k + " " + v + " mm")
              .join(" × "))
      : null,
  ]
    .filter(Boolean)
    .map(esc)
    .join(" &nbsp;\u00b7&nbsp; ");

  // Panel numbering explained once per component, not once per face -- a
  // reviewer needs the row.column convention stated a single time to read
  // every "[r.c]" tag that follows it, not repeated under each panel.
  const numberingNote =
    '<div class="blurb">Panels are numbered row.column against the SOP dieline grid' +
    " -- e.g. panel <b>2.1</b> sits in row 2, column 1 of the layout.</div>";

  return (
    (head ? '<div class="cov">' + head + "</div>" : "") +
    numberingNote +
    (layout.inventory_only
      ? '<div class="blurb">' + esc(layout.note || "") + "</div>"
      : "") +
    Object.entries(layout.faces)
      .map(([n, f]) => faceBlock(n, f))
      .join("")
  );
}

// ── counts ─────────────────────────────────────────────────────────────────
// needs_review is its own verdict, not a pass and not a defect: the check ran,
// found something, and could not settle it -- an excipient warning whose
// wording differs from the reference, a colour the SOP gives no tolerance for.
// Folding it into pass would report unfinished work as done.
const VERDICTS = [
  "fail",
  "needs_review",
  "pass",
  "not_applicable",
  "no_reference_data",
  "spec_unavailable",
];
const zero = () => ({
  fail: 0,
  needs_review: 0,
  pass: 0,
  not_applicable: 0,
  no_reference_data: 0,
  spec_unavailable: 0,
});
const totals = zero();
let totalDefects = 0;
for (const p of pageList) {
  p.counts = zero();
  p.defects = 0;
  for (const r of p.results) {
    const v = VERDICTS.includes(r.verdict) ? r.verdict : "not_applicable";
    p.counts[v]++;
    totals[v]++;
    if (v === "fail") {
      const n = (r.failed_constraints || []).length || 1;
      p.defects += n;
      totalDefects += n;
    }
  }
  // Four header cells are sourced from the webhook but arrive with
  // expected=null and status=no_reference, so they were never actually
  // compared -- and the barcode cell differed from the webhook d_code by a
  // digit transposition that nothing in the pipeline reported. The webhook
  // values are right here, so the comparison is completed rather than left
  // unchecked. Fixing it upstream in the header node would be better; this
  // closes the hole without touching a node that is already deployed.
  //
  // status === 'not_applicable' is excluded from that hole: a Foil or Insert
  // declares its own Barcode field "NA" on purpose (confirmed by the team --
  // neither component ever carries a real barcode), and the header node
  // already recognised that and left expected=null deliberately, not because
  // nothing compared it. Filling it in here from the webhook's real barcode
  // re-introduced the exact false failure that fix was for: "NA" against a
  // 13-digit number always reads as a mismatch. Confirmed 2026-09-16 against
  // a real execution where this turned a correct not_applicable cell back
  // into a fail.
  for (const c of p.cells) {
    if (c.status === "not_applicable") continue;
    if (c.expected != null && c.expected !== "") continue;
    if (String(c.source || "") !== "webhook") continue;
    const field = WEBHOOK_CELL_FIELDS[c.canonical];
    const ref = field ? webhook[field] : undefined;
    // Placeholder strings ("number") come through for fields the CRM did not
    // fill; they are not a reference to compare against.
    if (ref == null || ref === "" || String(ref).toLowerCase() === "number")
      continue;
    c.expected = String(ref);
    c.source = "webhook." + field;
    const found = String(c.found == null ? "" : c.found);
    // Whitespace RUNS only -- a line break inside a cell is an extraction
    // artefact. Case and single spaces are NOT folded: this used to downgrade
    // a mismatch to "present" with the note "matches apart from case or
    // spacing", which hid real discrepancies behind a passing-looking status.
    // Whether a difference is cosmetic is the reviewer's call.
    const wsOnly = (x) => String(x).replace(/\s+/g, " ").trim();
    c.status = wsOnly(found) === wsOnly(c.expected) ? "pass" : "mismatch";
  }

  // Cell statuses use their own words. Map them onto the same four verdicts so
  // a mismatched cell counts as a defect rather than sitting in a side table
  // nobody totals.
  // SOP layout results, produced per page by the component node. Rendered as
  // its own section because it answers a different question from the queries:
  // not "does this satisfy art_query N" but "is this component laid out the way
  // the SOP draws it".
  if (!p.layout) p.layout = null;
  p.layoutCounts = {
    pass: 0,
    fail: 0,
    needs_review: 0,
    not_applicable: 0,
    no_reference_data: 0,
    not_checked: 0,
    other: 0,
  };
  if (p.layout && p.layout.faces) {
    for (const face of Object.values(p.layout.faces)) {
      for (const grp of face.checks || []) {
        for (const e of grp.evidence || []) {
          const v = e.verdict;
          if (p.layoutCounts[v] == null) p.layoutCounts.other++;
          else p.layoutCounts[v]++;
        }
      }
      for (const tk of face.tracks || []) {
        // Track-level checks live on the face; nothing extra to count here.
      }
    }
  }

  p.cellCounts = { pass: 0, present: 0, no_reference: 0, fail: 0,
                   needs_review: 0, not_checked: 0, not_applicable: 0 };
  for (const c of p.cells) {
    const st = String(c.status || "");
    // Everything unrecognised used to fold into "no reference", which quietly
    // relabelled needs_review and not_checked cells as missing references.
    const v = /fail|mismatch|differ/i.test(st)
      ? "fail"
      : st === "pass"
        ? "pass"
        : st === "present"
          ? "present"
          : st === "needs_review"
            ? "needs_review"
            : st === "not_checked"
              ? "not_checked"
              : st === "not_applicable"
                ? "not_applicable"
                : "no_reference";
    c._verdict = v;
    p.cellCounts[v]++;
    if (v === "fail") {
      p.defects++;
      totalDefects++;
    }
  }
  totals.fail += p.cellCounts.fail;
  // Every failed face-to-face layout check counts too: it is a failure on the
  // artwork, so it belongs in "rules failed", the defect total and the Creator
  // Error Count (fail_count), which all read these numbers. (Owner: "count every
  // fail in it", 2026-11-17.)
  totals.fail += p.layoutCounts.fail;
  p.defects += p.layoutCounts.fail;
  totalDefects += p.layoutCounts.fail;
  totals.pass += p.cellCounts.pass;
  totals.needs_review += p.cellCounts.needs_review;
  totals.no_reference_data += p.cellCounts.no_reference;
  p.status =
    p.counts.fail || p.cellCounts.fail || p.layoutCounts.fail
      ? "FAIL"
      : p.counts.needs_review || p.cellCounts.needs_review || p.layoutCounts.needs_review
        ? "REVIEW"
        : p.counts.pass || p.cellCounts.pass || p.layoutCounts.pass
          ? "PASS"
          : "NOT CHECKED";
  // Header findings first, then component -- the two compliance nodes read as
  // two sections of the page, which is how a reviewer looks at the artwork:
  // the table at the top, then everything below it. Within each section the
  // worst verdicts come first so a failure is never buried under passes.
  // ASCENDING RULE NUMBER, nothing else. This used to rank failures first so a
  // fail was never buried under passes, which made sense when passes were a
  // single "all constraints satisfied" line. Now that every rule lists every
  // item it checked, a reviewer works through the report by rule number and
  // needs 1-8 before 1-13; severity ordering made the sequence unpredictable.
  const order = (a, b) => {
    // Splitting on "-" broke on the 1-50 rows, whose ids read
    // "1-50 (Seccion 3)": Number("50 (Seccion 3)") is NaN, the ||0 guard made
    // it 0, and every one of them sorted as 1-0 -- above 1-1, at the top of the
    // section. Match the two leading numbers instead, and use the section
    // number as a third key so the sections run 1..6 with General last.
    const g = (x) => {
      const id = String(x.rule_id || "");
      const m = /^(\d+)\s*-\s*(\d+)/.exec(id);
      const sec = /General/i.test(id)
        ? 999
        : (/\((?:Secci[oó]n|Section)\s*(\d+)\)/i.exec(id) || [])[1];
      return [
        m ? Number(m[1]) : 9999,
        m ? Number(m[2]) : 9999,
        sec ? Number(sec) : 0,
      ];
    };
    const [a1, a2, a3] = g(a),
      [b1, b2, b3] = g(b);
    return a1 - b1 || a2 - b2 || a3 - b3;
  };
  // "which ones are the cell checks and which are the query checks" was not
  // answerable from the old headings, so each section now says what it is.
  // Only rules that were actually AUDITED appear on the page. A rule that does
  // not address this component, or that could not be checked, says nothing
  // about the artwork -- repeating it on every page buried the real findings
  // under hundreds of rows. Both kinds are collected into appendices at the end,
  // deduplicated by rule, so nothing is hidden, just moved out of the way.
  // needs_review and not_checked belong on the page too. They used to match
  // neither this filter nor the appendix collector below, so 1-14 disappeared
  // from the report entirely the moment it gained an ungraded constraint --
  // the exact opposite of "nothing is hidden".
  const audited = (r) =>
    r.verdict === "pass" ||
    r.verdict === "fail" ||
    r.verdict === "needs_review" ||
    r.verdict === "not_checked";
  p.sections = [
    {
      title: "Header table — query rules",
      blurb:
        "Compliance queries that address the header table. Thresholds are read from the live query text shown under each finding.",
      rows: p.results
        .filter((r) => r.area === "Header" && audited(r))
        .sort(order),
    },
    {
      title: "Component — query rules",
      blurb: "Compliance queries that address the artwork below the header.",
      rows: p.results
        .filter((r) => r.area === "Component" && audited(r))
        .sort(order),
    },
  ].filter((sec) => sec.rows.length);
  p.results.sort(order);
  const label = "p" + p.page_number + (p.page_name ? " " + p.page_name : "");
  for (const r of p.results) {
    if (r.verdict === "not_applicable") collect(notApplicable, r, label);
    else if (
      r.verdict === "no_reference_data" ||
      r.verdict === "spec_unavailable"
    )
      collect(notChecked, r, label);
    else if (!audited(r)) {
      // Belt and braces: an unrecognised verdict lands in "not checked" rather
      // than disappearing. If a new verdict is ever added upstream, it shows up
      // as an unexplained appendix row instead of silently going missing.
      collect(notChecked, r, label);
    }
  }
}

// ── html ───────────────────────────────────────────────────────────────────
const esc = (s) =>
  String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// Values are arbitrary nested objects. Render the informative ones as compact
// key: value lines rather than raw JSON, which is unreadable in a PDF.
function renderValue(v, depth) {
  if (v == null) return '<span class="muted">none</span>';
  if (typeof v !== "object") return esc(v);
  if (Array.isArray(v)) {
    if (!v.length) return '<span class="muted">none</span>';
    if (v.every((x) => typeof x !== "object")) return esc(v.join(", "));
    // Colour rows arrive as { text, swatch } and joined straight to
    // "[object Object]". Show the text, with the swatch as a chip.
    if (
      v.every((x) => x && typeof x === "object" && typeof x.text === "string")
    )
      return v
        .map(
          (x) =>
            (x.swatch
              ? '<span class="sw" style="background:' +
                esc(x.swatch) +
                '"></span>'
              : "") + esc(x.text),
        )
        .join('<span class="sep"> · </span>');
    if (depth > 1) return '<span class="muted">' + v.length + " items</span>";
    return (
      '<ul class="sub">' +
      v
        .slice(0, 12)
        .map((x) => "<li>" + renderValue(x, depth + 1) + "</li>")
        .join("") +
      (v.length > 12
        ? '<li class="muted">+ ' + (v.length - 12) + " more</li>"
        : "") +
      "</ul>"
    );
  }
  const parts = [];
  for (const [k, val] of Object.entries(v)) {
    if (val == null || val === "" || (Array.isArray(val) && !val.length))
      continue;
    parts.push(
      '<span class="k">' +
        esc(k.replace(/_/g, " ")) +
        ":</span> " +
        renderValue(val, depth + 1),
    );
  }
  return parts.length
    ? parts.join('<span class="sep"> · </span>')
    : '<span class="muted">none</span>';
}

function ruleRow(r, componentType) {
  const v = VERDICTS.includes(r.verdict) ? r.verdict : "not_applicable";
  const detail = [];
  const usedIssues = new Set();
  let gridHtml = "";
  if (v === "fail") {
    // Every failing constraint is listed. A "+18 more" tail hid the majority of
    // the findings on the header rules, which is where the reviewer most needs
    // to see the full list -- this report is the deliverable, not a preview.
    for (const c of r.failed_constraints || []) {
      const { constraint, ...rest } = c;
      detail.push(
        '<div class="fc"><b>' +
          esc(constraint) +
          "</b>" +
          (Object.keys(rest).length
            ? '<div class="fcv">' + renderValue(rest, 0) + "</div>"
            : "") +
          "</div>",
      );
    }
  }
  // Which document this row was measured against. When a product has no Spanish
  // PIL the insert is compared with the ENGLISH one, and the comparison then
  // tests MEANING rather than wording -- a genuinely weaker check. A reader who
  // is not told that will read a clean 1-50 as stronger evidence than it is.
  if (r.reference_language && String(r.compared_by || "") === "meaning")
    detail.push(
      '<div class="xlang"><b>Compared against the ' +
        esc(String(r.reference_language)) +
        " PIL, by meaning rather than wording.</b> This product has no Spanish " +
        "Patient Information Leaflet. Wording and heading differences are expected " +
        "across languages and are not reported, so this check is weaker than a " +
        "same-language comparison." +
        "</div>",
    );
  if (r.reference_warning)
    detail.push('<div class="fc"><b>' + esc(String(r.reference_warning)) + "</b></div>");
  // The full original wording of the PIL section this row audited. Without it
  // a reader sees "content does not match the reference PIL" and has no way to
  // know what the reference actually said.
  if (r.pil_reference_text)
    detail.push(
      '<div class="pilref"><span class="pilreflab">Reference PIL \u2014 full section text</span>' +
        esc(r.pil_reference_text) +
        "</div>",
    );
  if (r.note) detail.push('<div class="note">' + esc(r.note) + "</div>");
  // `found` is what was MEASURED, and it is shown on a failure too. Previously
  // it appeared only when the rule passed, so a failing rule showed the broken
  // constraint and nothing else -- none of the values that were correct, and no
  // way to see what the rule actually looked at.
  if (r.found && Object.keys(r.found).length)
    detail.push(
      '<div class="found"><span class="flab">measured</span>' +
        renderValue(r.found, 0) +
        "</div>",
    );
  // Uniform evidence table: for every constraint, what was required, where that
  // requirement came from, what the artwork says, and where on the component it
  // is. Rendered for every rule that carries evidence, so a pass is as
  // explained as a fail -- previously a rule could cite "SOP 3.1.1" and show
  // neither the required wording nor what was printed.
  if (Array.isArray(r.evidence) && r.evidence.length) {
    const KIND = {
      sop: "SOP",
      record: "record",
      query: "query",
      artwork: "artwork",
      none: "—",
    };
    // Failures and review items first: with a cap, a failing row sitting at
    // position 188 of 191 was cut off, leaving a FAIL rule whose table showed
    // only passes. Stable, so the original order is kept within each group.
    // Three-reviewer verdicts shown on the issue's own row (not in a separate table).
    const AGR = r.agent_review && Array.isArray(r.agent_review.agents) ? r.agent_review : null;
    const chipsFor = (constraint, srcHtml) => {
      if (!AGR) return "";
      const c = String(constraint || "");
      const idx = (AGR.issues || []).findIndex(
        (it, k) => !usedIssues.has(k) && it.constraint && (c === it.constraint || c.indexOf(it.constraint) === 0),
      );
      if (idx < 0) return "";
      usedIssues.add(idx);
      const it = AGR.issues[idx];
      const chips = AGR.agents
        .map((a) => {
          const nm = esc(a.label.replace("Agent ", "A")) + " ";
          if (a.status !== "ok") return '<span class="badge no_reference_data">' + nm + "no answer</span>";
          return it.votes && it.votes[a.id] === true
            ? '<span class="badge fail">' + nm + "flagged</span>"
            : '<span class="badge pass">' + nm + "not flagged</span>";
        })
        .join(" ");
      // One block per reviewer, side by side: its own verdict on this issue and its own wording.
      const cell = (a) => {
        const head = "<b>" + esc(a.label) + "</b> <span class='srcn'>" + esc(a.model) + "</span><br>";
        if (a.status !== "ok") return head + '<span class="badge no_reference_data">no answer</span>';
        const flagged = it.votes && it.votes[a.id] === true;
        const bb = it.by && it.by[a.id];
        if (!flagged) return head + '<span class="badge pass">not flagged</span>';
        return (
          head + '<span class="badge fail">flagged' + (bb && bb.severity ? " " + esc(String(bb.severity).toUpperCase()) : "") + "</span>" +
          (bb && bb.expected ? '<div style="font-size:12.5px;color:#111;margin-top:4px"><b>Required:</b> ' + esc(String(bb.expected).slice(0, 400)) + "</div>" : "") +
          (srcHtml ? '<div style="font-size:12px;color:#333;margin-top:2px"><b>Reference source:</b> ' + srcHtml + "</div>" : "") +
          (bb && bb.found ? '<div style="font-size:12.5px;color:#111;margin-top:2px"><b>Found on artwork:</b> ' + esc(String(bb.found).slice(0, 400)) + "</div>" : "")
        );
      };
      gridHtml =
        '<tr><td colspan="5" style="background:#fafafa"><table style="width:100%;table-layout:fixed;border-collapse:collapse"><tr>' +
        AGR.agents.map((a) => '<td style="vertical-align:top;padding:6px;border:1px solid #e3e3e3">' + cell(a) + "</td>").join("") +
        "</tr></table></td></tr>";
      return '<div class="srcn" style="margin-top:4px">' + esc(it.voted + " of " + it.of) + " reviewers agreed</div>";
    };
    const evRank = (e) => (e.verdict === "fail" ? 0 : e.verdict === "needs_review" ? 1 : 2);
    const rows = r.evidence
      .map((e, i) => [e, i])
      .sort((a, b) => evRank(a[0]) - evRank(b[0]) || a[1] - b[1])
      .map((x) => x[0])
      .slice(0, 40)
      .map((e) => {
        const exp = e.expected || {};
        const fnd = e.found || {};
        const src = exp.source
          ? '<span class="src ' +
            (exp.source_kind || "none") +
            '">' +
            esc(KIND[exp.source_kind] || "?") +
            "</span> " +
            esc(exp.source) +
            (exp.source_note
              ? '<div class="srcn">' + esc(exp.source_note) + "</div>"
              : "")
          : '<span class="muted">no reference' +
            (exp.source_note ? " — " + esc(exp.source_note) : "") +
            "</span>";
        const where = fnd.face
          ? '<div class="where">' +
            esc(fnd.face) +
            (fnd.rotation_deg ? " · rotated " + fnd.rotation_deg + "°" : "") +
            "</div>"
          : fnd.panel
            ? '<div class="where">panel ' + esc(String(fnd.panel)) + "</div>"
            : "";
        gridHtml = "";
        return `<tr class="${e.verdict}">
        <td>${esc(e.constraint)}${chipsFor(e.constraint, src)}</td>
        <td><span class="badge ${e.verdict}">${esc(e.badge || String(e.verdict).replace(/_/g, " "))}</span></td>
        <td>${exp.value === undefined || exp.value === null ? '<span class="muted">—</span>' : renderValue(exp.value, 1)}</td>
        <td>${src}</td>
        <td>${fnd.value === undefined || fnd.value === null ? '<span class="muted">—</span>' : renderValue(fnd.value, 1)}${where}</td>
      </tr>${gridHtml}`;
      })
      .join("");
    detail.push(
      '<table class="ev"><tr><th>Constraint</th><th></th><th>Required</th>' +
        "<th>Reference source</th><th>Found on artwork</th></tr>" +
        rows +
        "</table>",
    );
    if (r.evidence.length > 40)
      detail.push(
        '<div class="cov">' +
          (r.evidence.length - 40) +
          " further constraints of the same kind not listed</div>",
      );
    if (r.evidence_source && r.evidence_source !== "native")
      detail.push(
        '<div class="cov">Evidence derived from what this rule recorded; the reference source may be less specific than a natively-reported rule.</div>',
      );
  }

  if (r.constraint_summary)
    detail.push(
      '<div class="cov">' +
        esc(
          r.constraint_summary.passed +
            " of " +
            r.constraint_summary.of +
            " properties correct" +
            (r.constraint_summary.not_checked
              ? ", " + r.constraint_summary.not_checked + " not checked"
              : ""),
        ) +
        "</div>",
    );
  // Three-reviewer table (insert vs PIL, rule 1-50): what each agent concluded for this
  // section and which of them flagged each issue. Only present when the section was
  // reviewed by the merged agents.
  if (r.agent_review && Array.isArray(r.agent_review.agents) && r.agent_review.agents.length) {
    const AG = r.agent_review.agents;
    const head = AG.map(
      (a) =>
        "<th>" + esc(a.label) + '<div class="srcn">' + esc(a.model) + "</div></th>",
    ).join("");
    const verdictCell = (a) =>
      a.status !== "ok"
        ? '<td><span class="badge no_reference_data">' + esc(a.status) + "</span></td>"
        : a.verdict === "FAIL"
          ? '<td><span class="badge fail">FAIL</span></td>'
          : '<td><span class="badge pass">PASS</span></td>';
    const voteCell = (a, v) =>
      a.status !== "ok"
        ? '<td><span class="muted">no answer</span></td>'
        : v === true
          ? '<td><span class="badge fail">flagged</span></td>'
          : '<td><span class="badge pass">not flagged</span></td>';
    const lead = AG.map(
      (a) =>
        esc(a.label) + " (" + esc(a.model) + "): " +
        (a.status !== "ok" ? "no answer" : '<b>' + esc(a.verdict) + "</b>"),
    ).join(" &nbsp;|&nbsp; ");
    detail.push(
      '<div class="cov"><b>Section verdict by reviewer</b> — ' + lead +
        AG.filter((a) => a.notes).map((a) => '<details><summary>' + esc(a.label) + " notes</summary>" + esc(a.notes) + "</details>").join("") +
        "</div>",
    );
    const missed = (r.agent_review.issues || []).filter((it, k) => !usedIssues.has(k));
    if (missed.length)
      detail.push(
        '<div class="flab" style="margin-top:8px">Issues raised by reviewers, not shown above</div>' +
          '<table class="ev"><tr><th>Issue</th>' + head + "<th>Agreed</th></tr>" +
          missed.slice(0, 60).map((it) =>
            "<tr><td>" + esc(it.constraint || "") +
            (it.found ? '<div class="srcn">found: ' + esc(String(it.found).slice(0, 140)) + "</div>" : "") +
            "</td>" + AG.map((a) => voteCell(a, it.votes && it.votes[a.id])).join("") +
            "<td>" + esc(it.voted + " of " + it.of) + "</td></tr>").join("") + "</table>",
      );
  }
  // Vertical side tag under the finding: which component this rule ran
  // against, and whether it checked the header table or the artwork body.
  const areaLabel =
    r.area === "Header"
      ? "Header"
      : r.area === "Component"
        ? "Artwork"
        : r.area;
  const sidetag =
    componentType || areaLabel
      ? '<div class="sidetag">' +
        esc([componentType, areaLabel].filter(Boolean).join(" \u00b7 ")) +
        "</div>"
      : "";
  return (
    '<tr class="' +
    v +
    '">' +
    '<td class="rid">' +
    esc(r.rule_id) +
    sidetag +
    "</td>" +
    '<td><span class="badge ' +
    v +
    '">' +
    esc(v.replace(/_/g, " ")) +
    "</span></td>" +
    // Query shown first, then the finding -- question before answer, so a
    // reader sees what was asked before they see the verdict.
    '<td class="detail">' +
    (r.query_text
      ? '<div class="q"><span class="qlab">Query ' +
        esc(r.rule_id) +
        "</span>" +
        esc(r.query_text) +
        "</div>"
      : "") +
    (detail.join("") || '<span class="muted">no findings</span>') +
    "</td></tr>"
  );
}

// Face/panel layout failures, one row per failing constraint on a face. These
// live inline under "Component layout -- face by face" on each page, but
// unlike query rules they never reached the quick-reference list at the end
// of the report -- a defect measured on a specific panel (a line outside its
// box, a missing inclusion) was only visible by reading every page. This is
// the face-layout equivalent of ruleRow() above, self-contained (only esc()
// and renderValue(), both already module-level) rather than reused from
// faceSection()'s own nested evRows()/lineRows(), so this addition cannot
// disturb the per-page rendering those already produce correctly.
function layoutFailRow(pageLabel, faceLabel, e) {
  const exp = e.expected || {},
    fnd = e.found || {};
  const src = exp.source
    ? '<span class="src ' +
      (exp.source_kind || "none") +
      '">' +
      esc(
        { sop: "SOP", record: "record", query: "query", artwork: "artwork" }[
          exp.source_kind
        ] || "?",
      ) +
      "</span> " +
      esc(exp.source) +
      (exp.source_note
        ? '<div class="srcn">' + esc(exp.source_note) + "</div>"
        : "")
    : '<span class="muted">no reference stated</span>';
  const plain = fnd.explanation
    ? '<div class="plain">' + esc(String(fnd.explanation)) + "</div>"
    : "";
  const against = fnd.measured_against
    ? '<div class="where">measured against ' +
      esc(String(fnd.measured_against)) +
      "</div>"
    : "";
  const extra = fnd.note
    ? '<div class="srcn">' + esc(String(fnd.note)) + "</div>"
    : "";
  const rng = (r) =>
    r && r.from != null ? esc(r.from + "–" + r.to + " mm") : "—";
  const lines =
    fnd && Array.isArray(fnd.lines) ? fnd.lines.filter((l) => !l.inside) : [];
  const lineRows = lines
    .map((l) => {
      const al = l.allowed_centre_mm || {};
      const said = l.plain
        ? '<div class="plain">' + esc(String(l.plain)) + "</div>"
        : "";
      return `<tr class="fail sub">
      <td class="subfield">↳ ${esc(String(l.text || "").trim())}</td>
      <td><span class="badge fail">outside</span></td>
      <td>centre x ${rng(al.x)}<br>centre y ${rng(al.y)}</td>
      <td class="muted">—</td>
      <td>${said}</td>
    </tr>`;
    })
    .join("");
  return `<tr class="fail">
    <td><div class="where" style="margin:0 0 3px">${esc(pageLabel + " · " + faceLabel)}</div>${esc(e.constraint)}</td>
    <td><span class="badge fail">fail</span></td>
    <td>${exp.value == null ? '<span class="muted">—</span>' : renderValue(exp.value, 1)}</td>
    <td>${src}</td>
    <td>${fnd.value == null ? '<span class="muted">—</span>' : renderValue(fnd.value, 1)}${plain}${against}${extra}</td>
  </tr>${lineRows}`;
}

// Every cell of the header table, with what it was checked against. "source"
// is the important column: a cell verified against the webhook is a real
// cross-check, one marked structural_only was merely read back.
// A cell value may be a plain string, a list of strings, or a list of colour
// rows ({ text, swatch }). String coercion turned the last of those into
// "[object Object],[object Object]" in the printed report.
function cellValue(v) {
  if (v == null || v === "") return '<span class="muted">—</span>';
  return renderValue(v, 0);
}

function cellTable(cells) {
  const CELL_LABEL = {
    pass: "pass",
    present: "present",
    no_reference: "no reference",
    fail: "fail",
    needs_review: "needs review",
    not_checked: "not checked",
    not_applicable: "not applicable",
  };
  const CELL_CLASS = {
    pass: "pass",
    present: "not_applicable",
    no_reference: "no_reference_data",
    fail: "fail",
    needs_review: "needs_review",
    not_checked: "no_reference_data",
    not_applicable: "not_applicable",
  };
  return `<table>
  <tr><th>Cell</th><th>Field</th><th>Status</th><th>Checked against</th><th>Found</th><th>Expected</th></tr>
  ${cells
    .map((c) => {
      const v = c._verdict || "no_reference";
      const pos =
        c.row != null && c.col_pair != null
          ? "r" + c.row + " c" + c.col_pair
          : "";
      return `<tr class="${v}">
      <td class="rid">${esc(pos)}</td>
      <td>${esc(c.label || c.canonical || "")}</td>
      <td><span class="badge ${CELL_CLASS[v]}">${esc(CELL_LABEL[v])}</span></td>
      <td class="area">${
        c.source_kind
          ? '<span class="src ' +
            esc(c.source_kind) +
            '">' +
            esc(
              {
                sop: "SOP",
                record: "record",
                query: "query",
                artwork: "artwork",
              }[c.source_kind] || "—",
            ) +
            "</span> " +
            esc(String(c.source_label || c.source || "").replace(/_/g, " ")) +
            (c.source_note
              ? '<div class="srcn">' + esc(c.source_note) + "</div>"
              : "")
          : esc(String(c.source || "").replace(/_/g, " "))
      }</td>
      <td>${cellValue(c.found)}</td>
      <td>${cellValue(c.expected)}${
        Array.isArray(c.differences) && c.differences.length
          ? '<ul class="diffs">' +
            c.differences.map((d) => "<li>" + esc(d) + "</li>").join("") +
            "</ul>"
          : c.note
            ? '<div class="note">' + esc(c.note) + "</div>"
            : ""
      }${
        Array.isArray(c.differences) &&
        c.differences.length &&
        c.convention_support
          ? '<div class="note">Reference is the artwork convention: ' +
            esc(c.convention_support) +
            "</div>"
          : ""
      }${
        c.reference_note
          ? '<div class="note">' + esc(String(c.reference_note)) + "</div>"
          : ""
      }</td>
    </tr>${fieldRows(c)}`;
    })
    .join("")}
</table>`;
}

// One row per field a cell was broken into, shown in full underneath it.
//
// Substrate is the case this exists for: "BOARD-GRADE-X 350GSM (\u00b110%)"
// against the SOP's "BOARD-GRADE-X GSM 350 \u00b110%" is a pass on the
// material, a pass on the grammage, a pass on the tolerance and a formatting
// difference that is reported without being graded. One combined verdict hides
// all four, and hides which of them an ALST Foil actually fails on.
function fieldRows(c) {
  const fields = Array.isArray(c.fields) ? c.fields : [];
  if (!fields.length) return "";
  const CLS = {
    pass: "pass",
    fail: "fail",
    needs_review: "needs_review",
    not_checked: "no_reference_data",
    spec_unavailable: "no_reference_data",
    no_reference_data: "no_reference_data",
  };
  return fields
    .map((f) => {
      const spec = f.spec || null;
      // review() stores the measured value bare; check() stores an object.
      const meas =
        f.measured && typeof f.measured === "object" ? f.measured : null;
      const measValue = meas ? meas.value : f.measured;
      const against = meas && meas.measured_against
        ? '<div class="where">measured against ' +
          esc(String(meas.measured_against)) +
          "</div>"
        : "";
      const why = f.note ? '<div class="srcn">' + esc(String(f.note)) + "</div>" : "";
      const src = spec && spec.source
        ? '<span class="src ' +
          esc(spec.source_kind || "none") +
          '">' +
          esc(
            { sop: "SOP", record: "record", query: "query", artwork: "artwork" }[
              spec.source_kind
            ] || "\u2014",
          ) +
          "</span> " +
          esc(String(spec.source))
        : '<span class="muted">\u2014</span>';
      return `<tr class="${f.verdict} sub">
      <td class="rid"></td>
      <td class="subfield">\u21b3 ${esc(String(f.constraint || "").replace(/^substrate /, ""))}</td>
      <td><span class="badge ${CLS[f.verdict] || "not_applicable"}">${esc(
        String(f.verdict).replace(/_/g, " "),
      )}</span></td>
      <td class="area">${src}</td>
      <td>${measValue == null ? '<span class="muted">\u2014</span>' : esc(String(measValue))}${against}</td>
      <td>${spec && spec.value != null ? esc(String(spec.value)) : '<span class="muted">\u2014</span>'}${why}</td>
    </tr>`;
    })
    .join("");
}

// Orientation/rotation findings -- purely informational (no pass/fail),
// same spirit as the "PASS/INFO" Universal rules already in the catalog.
// A rotated element is often correct by design (stereo-print zones, side
// text, a repeat panel printed upside down for foil/label reels), so this
// lists the facts -- angle, panel, text -- for the reviewer to judge.
function orientationSection(oc) {
  if (!oc || !oc.rotated_elements || !oc.rotated_elements.length) {
    return (
      '<p class="muted">' +
      esc((oc && oc.note) || "No rotated text elements found on this component.") +
      "</p>"
    );
  }
  const summary = (oc.rotation_summary || [])
    .map((s) => s.count + " at " + esc(s.orientation))
    .join(" &nbsp;\u00b7&nbsp; ");
  const rows = oc.rotated_elements
    .map(
      (r) => `<tr>
    <td class="rid">${esc(r.panel)}</td>
    <td>${esc(r.text)}</td>
    <td>${esc(r.orientation)}</td>
  </tr>`,
    )
    .join("");
  return (
    (summary ? '<div class="cov">' + summary + "</div>" : "") +
    '<table><tr><th>Panel</th><th>Text</th><th>Orientation</th></tr>' +
    rows +
    "</table>"
  );
}

// The appendices. Rules are listed once each with the pages they affected, so
// a rule that is not applicable on thirty pages is one row, not thirty.
function appendixTable(map, emptyText) {
  const rows = [...map.values()].sort((a, b) => {
    const g = (x) => String(x.rule_id).split("-").map(Number);
    const [a1, a2] = g(a),
      [b1, b2] = g(b);
    return a1 - b1 || a2 - b2;
  });
  if (!rows.length) return '<p class="muted">' + esc(emptyText) + "</p>";
  return `<table>
  <tr><th>Rule</th><th>Pages</th><th>Reason</th></tr>
  ${rows
    .map(
      (x) => `<tr>
    <td class="rid">${esc(x.rule_id)}</td>
    <td class="area">${esc(x.pages.join(", "))}</td>
    <td>${x.reason ? esc(x.reason) : '<span class="muted">no reason recorded</span>'}
      ${x.query_text ? '<div class="q"><span class="qlab">Query ' + esc(x.rule_id) + "</span>" + esc(x.query_text) + "</div>" : ""}</td>
  </tr>`,
    )
    .join("")}
</table>`;
}

const product = esc(
  webhook.product_name || webhook.generic_name || webhook.spanish || "Artwork",
);
const acRef = esc(webhook.ac_reference || webhook.product_code || "");
const country = esc(webhook.country || webhook.crm_country || "");
const overall = pageList.some(p => p.status === "FAIL")
  ? "FAIL"
  : pageList.some(p => p.status === "REVIEW")
    ? "REVIEW"
    : totals.pass
      ? "PASS"
      : "NOT CHECKED";

// A "quick reference" section at the very bottom of the report, listing every
// FAIL with its full query text and finding, so production staff can jump
// straight there instead of reading every page. Additive only -- nothing
// above this point changes -- and reuses ruleRow() so a failure reads
// identically here and on its own page. p.page_name (e.g. "Insert Page 2") is
// passed as the label rather than p.component_type, which is the same for
// every insert page and would not tell the two apart here.
const failureRows = [];
for (const p of pageList)
  for (const r of p.results)
    if (r.verdict === "fail")
      failureRows.push(ruleRow(r, p.page_name || p.component_type || ""));
const failureSummary = failureRows.length
  ? `<table>
  <tr><th>Rule</th><th>Verdict</th><th>Finding</th></tr>
  ${failureRows.join("")}
</table>`
  : '<p class="muted">No failures on this artwork.</p>';

// Same idea, for face/panel layout failures -- these are measured per face
// (SOP layout: is this panel positioned/sized/aligned the way the SOP draws
// it), a different question from the query rules above, so they get their
// own quick-reference table rather than being merged into the one above.
const layoutFailureRows = [];
for (const p of pageList) {
  if (!p.layout || !p.layout.faces) continue;
  const pageLabel = "p" + p.page_number + (p.page_name ? " " + p.page_name : "");
  for (const [faceName, f] of Object.entries(p.layout.faces)) {
    const checks = (f.checks || []).flatMap((g) => g.evidence || []);
    for (const e of checks) {
      if (e.verdict !== "fail") continue;
      layoutFailureRows.push(layoutFailRow(pageLabel, faceName, e));
    }
  }
}
const layoutFailureSummary = layoutFailureRows.length
  ? `<table class="ev">
  <tr><th>Page &middot; Face / Constraint</th><th></th><th>Required</th><th>Reference source</th><th>Found on artwork</th></tr>
  ${layoutFailureRows.join("")}
</table>`
  : '<p class="muted">No face-to-face layout failures on this artwork.</p>';

// The render server is not in India, so the wall-clock "now" is converted to
// IST explicitly (Asia/Kolkata) rather than trusted as the server's own zone.
// Intl resolves this from the timezone database, not the host's local
// setting, so it is correct regardless of where this Code node runs.
const generatedAt = new Date();
const generatedAtIST = generatedAt.toLocaleString("en-GB", {
  timeZone: "Asia/Kolkata",
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
}).replace(",", "") + " IST";

// Reference-PIL availability, stated at the top of the report. Without this the
// only trace of a missing PIL was one "not checked" row buried on the insert
// page, so a report with no insert-vs-PIL comparison looked like a clean run.
const pilNoticeHtml = (() => {
  const esAvail = webhook.pil_spanish_data_available === true;
  const enAvail = webhook.pil_data_available === true;
  if (esAvail) return "";
  const box = (head, body) =>
    '<div class="unread" style="background:#fff6e5;border-color:#e8cf9a;border-left-color:#c27a00;color:#5c3b00">' +
    '<div class="uh">' + head + "</div>" + body + "</div>";
  if (!enAvail) {
    return box(
      "No Patient Information Leaflet (PIL) available for this product",
      "<p>No PIL is attached to this product, in Spanish or English, so <b>the insert was NOT compared " +
        "with a reference PIL</b> (query 1-50 and every other PIL-based check were not run). " +
        "This report says nothing about whether the insert wording is correct. Attach the PIL and re-run " +
        "if that comparison is needed.</p>",
    );
  }
  return box(
    "Spanish PIL not available — English PIL used as the reference",
    "<p>No Spanish PIL is attached to this product. The insert was compared with the " +
      "<b>English PIL by meaning, not wording</b>, so wording-level differences cannot be confirmed.</p>",
  );
})();

const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Artwork Compliance Report — ${product}</title>
<style>
 *{box-sizing:border-box}
 body{font:13px/1.5 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1a1a1a;margin:0;padding:28px 32px;background:#fff}
 h1{font-size:20px;margin:0 0 2px}
 h2{font-size:15px;margin:26px 0 8px;padding-bottom:5px;border-bottom:2px solid #e3e6ea}
 h3{font-size:12px;margin:14px 0 5px;color:#444;text-transform:uppercase;letter-spacing:.5px}
 .cov{font-size:11px;color:#777;margin:-2px 0 8px}
 .blurb{font-size:11px;color:#777;margin:0 0 6px;font-style:italic}
 .sw{display:inline-block;width:9px;height:9px;border-radius:2px;border:1px solid #bbb;margin-right:4px;vertical-align:middle}
 .qlab{display:inline-block;font-weight:700;color:#4a5568;margin-right:6px}
 h3 .cnt{font-weight:400;text-transform:none;letter-spacing:0;color:#888;margin-left:8px;font-size:11px}
 .sub1{color:#666;font-size:12px;margin-bottom:2px}
 .sub2{color:#999;font-size:11px;margin-bottom:18px}
 .hero{display:flex;align-items:center;gap:14px;margin:0 0 18px}
 .legend{border:1px solid #e3e6ea;border-radius:6px;padding:10px 14px;margin:0 0 18px;background:#fafbfc;font-size:11.5px;color:#444}
.sidetag{writing-mode:vertical-rl;transform:rotate(180deg);display:block;font-size:9px;letter-spacing:1px;text-transform:uppercase;color:#aaa;margin-top:10px}
 .legend h3{margin:0 0 6px;font-size:11px;color:#555}
 .legend dl{margin:0;display:grid;grid-template-columns:max-content 1fr;column-gap:10px;row-gap:4px}
 .legend dt{font-weight:700;white-space:nowrap}
 .legend dd{margin:0;color:#555}
 .verdict{font-size:15px;font-weight:700;padding:7px 16px;border-radius:5px;letter-spacing:.4px}
 .verdict.FAIL{background:#fdecea;color:#a11}
 .verdict.PASS{background:#e8f5ea;color:#176c2c}
 .verdict.REVIEW{background:#fdf0e3;color:#8a4b00}
 .verdict.NOT{background:#f3f4f6;color:#555}
 .tiles{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:6px}
 .tile{border:1px solid #e3e6ea;border-radius:6px;padding:9px 14px;min-width:104px}
 a.tilelink{color:inherit;text-decoration:none;display:block;cursor:pointer}
 a.tilelink:hover .tile{border-color:#c3c8ce}
 .tile .n{font-size:19px;font-weight:700;line-height:1.1}
 .tile .l{font-size:11px;color:#666;text-transform:uppercase;letter-spacing:.4px}
 .tile.fail .n{color:#c0392b}.tile.pass .n{color:#176c2c}.tile.nodata .n{color:#b26a00}
 table{border-collapse:collapse;width:100%;margin-bottom:6px}
 th,td{border:1px solid #e3e6ea;padding:6px 9px;text-align:left;vertical-align:top}
 th{background:#f7f8fa;font-size:11px;text-transform:uppercase;letter-spacing:.4px;color:#555}
 td.rid{font-weight:700;white-space:nowrap;width:52px}
 td.area{width:80px;color:#666;font-size:11px}
 tr.fail{background:#fffafa}
 .badge{display:inline-block;padding:2px 8px;border-radius:10px;font-size:11px;font-weight:600;white-space:normal;word-break:break-word;max-width:100%}
 .badge.fail{background:#fdecea;color:#a11}
 .badge.pass{background:#e8f5ea;color:#176c2c}
 .badge.not_applicable{background:#f3f4f6;color:#666}
 .badge.no_reference_data{background:#fff4e0;color:#8a5a00}
 .badge.spec_unavailable{background:#eef1ff;color:#3b45a8}
 .fc{margin-bottom:5px}
 .fcv,.found{color:#444;font-size:12px;margin-top:1px}
 .flab{display:inline-block;font-size:10px;text-transform:uppercase;letter-spacing:.4px;color:#8a8f96;margin-right:6px}
 .note{color:#8a5a00;font-size:12px}
 .k{color:#666}
 .sep{color:#c3c8ce}
 .muted{color:#9aa0a6}
 ul.sub{margin:2px 0 2px 15px;padding:0}
 ul.sub li{margin:1px 0}
 details{margin-top:4px}
 summary{cursor:pointer;color:#5566aa;font-size:11px}
 table.els{margin:3px 0 8px;width:100%;table-layout:fixed}
 table.els th,table.els td{padding:2px 6px;font-size:10.5px;vertical-align:top;word-wrap:break-word;overflow-wrap:anywhere}
 table.els th:nth-child(1){width:26px} table.els th:nth-child(2){width:19%}
 table.els th:nth-child(4){width:13%} table.els th:nth-child(5){width:14%}
 table.els th:nth-child(6){width:44px} table.els th:nth-child(7){width:10%}
 /* nowrap is honoured, but never inside a fixed-layout table cell: there the
    column cannot grow, so the text leaves the cell instead of wrapping and
    prints on top of the next column's border. */
 .nowrap{white-space:nowrap}
 table.els .nowrap,table.ev .nowrap{white-space:normal}
 h4{margin:12px 0 3px;font-size:13px}
 .badge.needs_review{background:#fdf0e3;color:#8a4b00}
 tr.needs_review td{background:#fffaf3}
 .pill.REVIEW{background:#fdf0e3;color:#8a4b00}
 table.ev{margin:4px 0 3px;width:100%;table-layout:fixed}
 table.ev th,table.ev td{padding:3px 7px;font-size:11px;vertical-align:top;word-wrap:break-word;overflow-wrap:anywhere}
 table.ev th:nth-child(2){width:92px} table.ev th:nth-child(1){width:23%}
 table.ev tr.fail td{background:#fdecea}
 table.ev tr.pass td:first-child{color:#176c2c}
 table.ev tr.not_applicable td,table.ev tr.no_reference_data td{color:#6b7075}
 .src{display:inline-block;font-size:9px;text-transform:uppercase;letter-spacing:.4px;padding:1px 4px;border-radius:3px;margin-right:4px;background:#e8eaed;color:#3c4043}
 .src.sop{background:#e6f0ff;color:#12447e} .src.record{background:#e7f6ec;color:#176c2c}
 .src.query{background:#fdf0e3;color:#8a4b00} .src.artwork{background:#f3e8fd;color:#5b2a86}
 .srcn{color:#6b7075;font-size:10px;margin-top:1px}
 .where{color:#6b7075;font-size:10px;margin-top:2px}
 ul.diffs{margin:3px 0 0;padding-left:15px;color:#8a2f22}
 ul.diffs li{font-size:11.5px;margin:1px 0}
 table.inner{margin:3px 0 2px;width:auto;min-width:60%}
 table.inner th,table.inner td{padding:3px 7px;font-size:11.5px}
 table.inner tr.pass td:first-child{color:#176c2c}
 table.inner tr.fail td{background:#fdecea}
 .q{color:#555;font-size:10.5px;margin-top:6px;padding:6px 8px;background:#f7f8fa;border-left:3px solid #d7dbe0;border-radius:3px}
 .pagehead{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap}
 .pill{font-size:11px;padding:2px 9px;border-radius:10px;background:#f3f4f6;color:#555}
 .pill.FAIL{background:#fdecea;color:#a11}
 .pill.PASS{background:#e8f5ea;color:#176c2c}
 footer{margin-top:26px;padding-top:10px;border-top:1px solid #e3e6ea;color:#888;font-size:11px}
 @media print{body{padding:0}h2,h3,.blurb{page-break-after:avoid}tr{page-break-inside:avoid}}
tr.sub td{background:#fbfbfd;font-size:11px}td.subfield{padding-left:18px;color:#444}tr.sub td.rid{border-right:0}
.plain{margin:3px 0 2px;color:#1a1a1a;line-height:1.45}
.pilref{color:#3a3550;font-size:11px;margin-top:6px;padding:8px 10px;background:#f4f2fb;border-left:3px solid #cdc5ec;border-radius:3px;white-space:pre-wrap}.pilreflab{display:block;font-size:9.5px;text-transform:uppercase;letter-spacing:.5px;color:#6b6690;margin-bottom:3px}
.xlang{margin:4px 0;padding:6px 9px;background:#fdf0e3;border-left:3px solid #e0b070;border-radius:3px;color:#6b4a12;font-size:11px}
.unread{margin:10px 0 16px;padding:12px 14px;background:#fdecea;border:1px solid #e8b4ac;border-left:5px solid #a11;border-radius:4px;color:#6b1710}
.unread .uh{font-weight:700;font-size:13px;letter-spacing:.3px;text-transform:uppercase;margin-bottom:5px}
.unread p{margin:4px 0;font-size:12px;line-height:1.5}
.unread .uev{color:#8a4038;font-size:11px;margin-top:6px}
.unread ol{margin:6px 0 0;padding-left:20px;font-size:12px;line-height:1.5}
.auto{margin:8px 0 12px;padding:9px 12px;background:#eaf3fb;border:1px solid #b8d4ec;border-left:5px solid #2a6db0;border-radius:4px;color:#17406b;font-size:12px;line-height:1.45}
.auto b{letter-spacing:.3px;text-transform:uppercase}
</style></head><body>

<h1>Artwork Compliance Report</h1>
<div class="sub1">${product}${acRef ? " &nbsp;·&nbsp; " + acRef : ""}${country ? " &nbsp;·&nbsp; " + country : ""} &nbsp;·&nbsp; Spanish artwork</div>
<div class="sub2">Report generated ${esc(generatedAtIST)}</div>${automatedRun ? '<div class="auto"><b>Automated review</b> &nbsp;&mdash;&nbsp; this review was triggered automatically when the artwork was created (Artwork Creation workflow). It was not requested manually.</div>' : ""}
${unreadableBanner()}
${pilNoticeHtml}
<div class="legend">
  <h3>What these numbers mean</h3>
  <dl>
    <dt>FAIL / REVIEW / PASS</dt><dd>Confirmed failures take precedence. With no failures, unresolved Needs Review checks make the overall status REVIEW. PASS means no failure or Needs Review result was reported; missing-reference checks remain separately identified.</dd>
    <dt>Needs review</dt><dd>Checks with an unresolved result. These are counted separately from confirmed failures and defects. Layout review counts are shown in their own section.</dd>
    <dt>Rules failed</dt><dd>How many individual checks (queries) came back non-compliant. Each check is counted once here, no matter how many things it found wrong inside it.</dd>
    <dt>Defects</dt><dd>The total number of individual mismatches found inside the failed checks above. One failed rule can contain many defects &mdash; e.g. a single font-size rule checked across 20 header cells that are all wrong counts as 1 rule failed, but 20 defects.</dd>
    <dt>Passed</dt><dd>Checks that ran and found the artwork compliant.</dd>
    <dt>Not checked</dt><dd>Checks that could not be run because a piece of reference data was missing (e.g. a linked document was not available in this run). This is a data gap, not a defect on the artwork.</dd>
    <dt>Positions in mm</dt><dd>Each measurement is explained in a sentence that says what it was measured from &mdash; normally the <b>top-left corner of the component itself</b> (the carton panel, the foil strip), because that is what you can check against the artwork in your hand. Underneath, in grey, the same thing is given as a position <b>on the page</b>: <b>x</b> rightward from the page&rsquo;s left edge, <b>y</b> <b>downward</b> from its top edge. A larger y is <b>further down</b> the page, <em>not</em> a distance up from the bottom.</dd>
    <dt>N/A</dt><dd>Checks that do not apply to this component or product type at all (e.g. a barcode-field check on a component that has no barcode field). Reported for completeness, not a defect.</dd>
  </dl>
</div>
<div class="hero">
  <div class="verdict ${overall === "NOT CHECKED" ? "NOT" : overall}">${overall}</div>
  <div class="tiles">
    <a class="tilelink" href="#failed-queries"><div class="tile fail"><div class="n">${totals.fail}</div><div class="l">rules failed</div></div></a>
    <a class="tilelink" href="#failed-queries"><div class="tile"><div class="n">${totalDefects}</div><div class="l">defects</div></div></a>
    <div class="tile pass"><div class="n">${totals.pass}</div><div class="l">passed</div></div>
    <div class="tile"><div class="n">${totals.needs_review}</div><div class="l">needs review</div></div>
    <div class="tile nodata"><div class="n">${totals.no_reference_data + totals.spec_unavailable}</div><div class="l">not checked</div></div>
    <div class="tile"><div class="n">${totals.not_applicable}</div><div class="l">n/a</div></div>
  </div>
  ${layoutFailureRows.length ? `<div class="cov">Plus <a href="#layout-failures">${layoutFailureRows.length} face-to-face layout failure${layoutFailureRows.length === 1 ? "" : "s"}</a> below (already included in the rules failed and defects tiles above).</div>` : ""}
</div>

<h2>Pages</h2>
<table>
  <tr><th>Page</th><th>Component</th><th>Status</th><th>Failed</th><th>Defects</th><th>Passed</th><th>Needs review</th><th>Not checked</th><th>N/A</th></tr>
  ${pageList
    .map(
      (p) => `<tr class="${p.counts.fail ? "fail" : ""}">
    <td class="rid">${p.page_number}</td>
    <td>${esc(p.page_name || p.component_type || "")}</td>
    <td><span class="pill ${p.status === "NOT CHECKED" ? "" : p.status}">${p.status}</span></td>
    <td>${p.counts.fail}</td><td>${p.defects}</td><td>${p.counts.pass}</td>
    <td>${p.counts.needs_review + p.cellCounts.needs_review}</td>
    <td>${p.counts.no_reference_data + p.counts.spec_unavailable}</td><td>${p.counts.not_applicable}</td></tr>`,
    )
    .join("")}
</table>

${pageList
  .map(
    (p) => `
<h2><span class="pagehead">Page ${p.page_number} — ${esc(p.page_name || p.component_type || "")}
  <span class="pill ${p.status === "NOT CHECKED" ? "" : p.status}">${p.status}</span></span></h2>
${
  p.unreadable
    ? `<div class="unread"><div class="uh">Not audited &mdash; ${
        p.unreadable.reason === "rasterised"
          ? "the copy is an image"
          : "the copy is outlined"
      }</div><p>${esc(p.unreadable.note)}</p></div>`
    : ""
}
${
  Object.keys(p.coverage).length
    ? `<div class="cov">${[
        p.coverage.header_rules_matched != null
          ? p.coverage.header_rules_matched + " queries matched this component"
          : null,
        p.coverage.component_rules_applied != null
          ? p.coverage.component_rules_applied + " component rules evaluated"
          : null,
        p.coverage.component_rules_not_implemented
          ? p.coverage.component_rules_not_implemented + " not yet implemented"
          : null,
      ]
        .filter(Boolean)
        .map(esc)
        .join(" &nbsp;·&nbsp; ")}</div>`
    : ""
}
${p.cells.length ? `<h3>Header table — cell by cell<span class="cnt">${p.cells.length} cells${p.cellCounts.fail ? " · " + p.cellCounts.fail + " failed" : ""}${p.cellCounts.no_reference ? " · " + p.cellCounts.no_reference + " with no reference" : ""}</span></h3><div class="blurb">Every cell of the header table read back and compared against its reference. This is not a query check — it verifies the table contents themselves.</div>${cellTable(p.cells)}` : ""}
${
  p.faceIndex
    ? `<h3>Panel index<span class="cnt">${p.faceIndex.panels.length} panel${p.faceIndex.panels.length === 1 ? "" : "s"}</span></h3>
${faceIndexSection(p.faceIndex)}`
    : ""
}
${
  p.layout
    ? `<h3>Component layout \u2014 face by face<span class="cnt">${
        p.layout.face_count || 0
      } face${(p.layout.face_count || 0) === 1 ? "" : "s"}${
        p.layoutCounts.fail ? " \u00b7 " + p.layoutCounts.fail + " failed" : ""
      }${
        p.layoutCounts.needs_review
          ? " \u00b7 " + p.layoutCounts.needs_review + " need review"
          : ""
      }</span></h3>
<div class="blurb">Each panel of the dieline resolved to the face the SOP names, then measured against it. Every element is listed under the face it is printed on.</div>
${faceSection(p.layout)}`
    : ""
}
${
  p.orientation
    ? `<h3>Orientation findings<span class="cnt">${p.orientation.rotated_elements_found || 0} rotated element${(p.orientation.rotated_elements_found || 0) === 1 ? "" : "s"}</span></h3>
<div class="blurb">Text elements whose print orientation is not upright. Often correct by design (stereo-print zones, side text, a repeat panel printed upside down for foil/label reels) -- not a pass/fail check, review against the artwork.</div>
${orientationSection(p.orientation)}`
    : ""
}
${
  p.counts.not_applicable ||
  p.counts.no_reference_data ||
  p.counts.spec_unavailable
    ? `<div class="cov">${
        p.counts.fail + p.counts.pass
      } rule${p.counts.fail + p.counts.pass === 1 ? "" : "s"} audited on this page &nbsp;·&nbsp; ${
        p.counts.no_reference_data + p.counts.spec_unavailable
      } not checked &nbsp;·&nbsp; ${
        p.counts.not_applicable
      } not applicable &nbsp;—&nbsp; both listed in the appendices</div>`
    : ""
}
${
  p.sections.length
    ? p.sections
        .map(
          (
            sec,
          ) => `<h3>${sec.title}<span class="cnt">${sec.rows.length} rule${sec.rows.length === 1 ? "" : "s"}${sec.rows.filter((r) => r.verdict === "fail").length ? " · " + sec.rows.filter((r) => r.verdict === "fail").length + " failed" : ""}</span></h3>
<div class="blurb">${esc(sec.blurb)}</div>
<table>
  <tr><th>Rule</th><th>Verdict</th><th>Finding</th></tr>
  ${sec.rows.map((r) => ruleRow(r, p.component_type)).join("")}
</table>`,
        )
        .join("")
    : '<p class="muted">No rules were evaluated for this page.</p>'
}`,
  )
  .join("")}

<h2>Appendix A — not checked</h2>
<div class="blurb">Rules that could not be evaluated because a reference input is missing. These are gaps on our side, not statements about the artwork.</div>
${appendixTable(notChecked, "Every applicable rule was evaluated.")}

<h2>Appendix B — not applicable to this artwork</h2>
<div class="blurb">Rules that do not address these components — a different dosage form, or a legend the SOP scopes elsewhere. Listed once each with the pages they were skipped on.</div>
${appendixTable(notApplicable, "Every rule matched to these components applied to them.")}

<h2 id="failed-queries">Failed queries — quick reference<span class="cnt">${failureRows.length} failed</span></h2>
<div class="blurb">Every FAIL on this artwork, gathered in one place with its full query text and finding, so a reviewer does not have to read the whole report to see what needs fixing. Nothing above this section is affected by it -- each row is identical to its full entry earlier in the report.</div>
${failureSummary}

<h2 id="layout-failures">Face-to-face layout failures — quick reference<span class="cnt">${layoutFailureRows.length} failed</span></h2>
<div class="blurb">Every FAIL from the "Component layout — face by face" section on every page, gathered here the same way the query failures are above. These check whether a panel/face is positioned, sized, or aligned the way the SOP draws it -- a different question from the query rules, so they are listed separately rather than merged into the table above.</div>
${layoutFailureSummary}

<footer>
  Verdicts: <b>fail</b> = defect measured on the artwork &nbsp;·&nbsp;
  <b>pass</b> = checked and correct &nbsp;·&nbsp;
  <b>n/a</b> = rule does not address this component &nbsp;·&nbsp;
  <b>no reference data</b> = could not be checked, reason given in the finding.
  Thresholds are read from the live query text at run time.
</footer>
</body></html>`;

// ── audit digest (for the nightly audit sessions) ───────────────────────────
// One short line per failing / needs_review result, built from the SAME merged
// page results the report prints (AI rows already replace the raw code rows, the
// 1-50 sections are included). An audit session reads this ~5 KB text instead of
// downloading the 2 MB execution. It must never affect the report: any error
// here is caught and only shows up inside the digest text.
let auditDigest = "";
try {
  const cutD = (s, n) => {
    s = s == null ? "" : typeof s === "string" ? s : JSON.stringify(s);
    s = s.replace(/\s+/g, " ");
    return s.length > n ? s.slice(0, n) + "…" : s;
  };
  const badD = (r) => r && (r.verdict === "fail" || r.verdict === "needs_review");
  const dl = [];
  const lineD = (page, r, kind) => {
    const fc = (r.failed_constraints || [])[0];
    const ev = (r.evidence || []).find((e) => e.verdict === "fail") || (r.evidence || []).find((e) => e.verdict === "needs_review"); // FIX 2026-11-23: label the first FAIL, not the first non-pass
    const n = (r.failed_constraints || []).length || (r.evidence || []).filter((e) => e.verdict === "fail").length;
    const src = ev && ev.expected ? ev.expected.source_kind : "";
    const c = fc ? fc.constraint : ev ? ev.constraint : "";
    const req = fc ? fc.required : ev && ev.expected ? ev.expected.value : "";
    const fnd = fc ? fc.found : ev && ev.found ? ev.found.value : "";
    dl.push([page, kind, r.rule_id, r.verdict, "n=" + n, src, cutD(c, 90), "REQ:" + cutD(req, 110), "FOUND:" + cutD(fnd, 110), r.note ? "NOTE:" + cutD(r.note, 90) : ""].join(" | "));
  };
  for (const p of pageList) {
    const pname = p.page_name || "page" + p.page_number;
    dl.push("## " + pname + "  status=" + p.status);
    for (const r of p.results) if (badD(r)) lineD(pname, r, r.area === "Header" ? "H" : r.ai_audit ? "AI" : "C");
    if (p.layout && p.layout.faces)
      for (const [fn, fc2] of Object.entries(p.layout.faces))
        for (const ck of fc2.checks || []) if (badD(ck)) lineD(pname + "/" + fn, ck, "FACE");
    const cellFails = (p.cells || []).filter((c) => c._verdict === "fail").length;
    if (cellFails) dl.push("  header cell fails: " + cellFails);
  }
  auditDigest = dl.join("\n").slice(0, 14000);
} catch (e) {
  auditDigest = "digest failed: " + String((e && e.message) || e).slice(0, 200);
}
let auditDigestMeta = {};
try {
  auditDigestMeta = {
    execution_id: String($execution.id),
    pdf_id: String(webhook.art_pdf_download_url || "").slice(-12),
    expires_at: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
  };
} catch (e) {
  auditDigestMeta = { execution_id: "", pdf_id: "", expires_at: new Date(Date.now() + 48 * 3600 * 1000).toISOString() };
}

return [
  {
    json: {
      overall_status: overall,
      totals,
      // Query 13: a flat field for the Zoho Creator Error Count. It MUST equal
      // the "rules failed" tile at the top of the report (totals.fail), because
      // that is the number reviewers read. It used to be failureRows.length
      // (query rules only), which left out header-table cell failures and made
      // the Creator field read lower than the report (e.g. 32 vs 42).
      fail_count: totals.fail,
      // Nightly audit: see "audit digest" above. Saved to the rtca_audit_digest data table.
      audit_digest: auditDigest,
      audit_digest_meta: auditDigestMeta,
      total_defects: totalDefects,
      pages: pageList.map((p) => ({
        page_number: p.page_number,
        page_name: p.page_name,
        component_type: p.component_type,
        status: p.status,
        counts: p.counts,
        defects: p.defects,
        layout_counts: p.layoutCounts,
        layout_sop_section: p.layout ? p.layout.sop_section : null,
        orientation: p.orientation || null,
        cell_counts: p.cellCounts,
        failed_cells: p.cells
          .filter((c) => c._verdict === "fail")
          .map((c) => ({
            field: c.label || c.canonical,
            found: c.found,
            expected: c.expected,
          })),
        cells_without_reference: p.cells
          .filter((c) => c._verdict === "no_reference")
          .map((c) => c.label || c.canonical),
        coverage: p.coverage,
        failed_rules: p.results
          .filter((r) => r.verdict === "fail")
          .map((r) => r.rule_id),
        not_checked_rules: p.results
          .filter(
            (r) =>
              r.verdict === "no_reference_data" ||
              r.verdict === "spec_unavailable",
          )
          .map((r) => ({ rule_id: r.rule_id, reason: r.note || null })),
      })),
      product: webhook.product_name || webhook.generic_name || null,
      ac_reference: webhook.ac_reference || null,
      html,
      // Same string under the key the existing renderer already reads. "ART:
      // report creation(Render)" is wired to
      //   {{ $('Format_html2').item.json.formatted_report }}
      // so pointing it at this node is a node-name change and nothing else.
      formatted_report: html,
    },
  },
];
