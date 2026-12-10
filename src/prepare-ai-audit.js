// n8n Code node: "Prepare AI Audit"
// NODE: "Prepare AI Audit"
// Input:  "Extract PDF Metadata"   (place directly after it, ABOVE the
//         compliance branch on the canvas so it runs first -- n8n v1 queues
//         parallel branches by vertical position, and "Parse AI Audit" is read
//         by name from the report node.)
// Output: one item per AI task -> "AI Node: Artwork Audit"
// -----------------------------------------------------------------
// Packages the queries that need a JUDGEMENT rather than a measurement, one
// item per (rule, page), with everything the agent needs to answer in the item
// itself: the live query text, the reference table, and the values read off the
// artwork.
//
// WHY A REGISTRY. Every AI-assisted rule needs the same four things -- pick the
// pages it applies to, pull the artwork values, attach the reference data, ask
// a question. Writing that once per rule is how the workflow ended up with
// "Prepare Language Audit" and "Prepare Insert Audit" as separate nodes that
// drifted apart. AI_RULES below is a list; adding 1-18, 1-19 or the annex
// matching is a new entry, not a new node.
//
// WHAT THE AGENT IS AND IS NOT ASKED. It is asked for FACTS it can determine
// from language -- is this route in the table, does this dosage form imply this
// route, do the product name and dosage form describe the same thing. It is
// never asked for a verdict. "Parse AI Audit" turns those facts into pass /
// fail / needs_review, so the mapping lives in code and can be read, changed
// and argued with.

const meta = $input.first().json;
const rec = meta.reconstructed || {};

function webhookBody() {
  try {
    return $('Artwork Webhook V2').first().json.body || {};
  } catch (e) {
    return {};
  }
}
const webhook = webhookBody();
const queries = Array.isArray(webhook.art_queries) ? webhook.art_queries : [];

const squash = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim();

function findPair(pairs, canonical) {
  return (pairs || []).find((p) => p.canonical === canonical) || null;
}

// Live query text, so the agent is shown the rule as it is written today rather
// than a copy that can go stale.
function queryFor(ruleId, componentType) {
  const ct = String(componentType || '').toLowerCase();
  const rows = queries.filter((q) => String(q.s_no) === ruleId);
  if (!rows.length) return null;
  const exact = rows.find((q) =>
    ct.startsWith(String(q.component || '').toLowerCase().slice(0, 6)),
  );
  return (exact || rows[0]).Query || null;
}

// The webhook carries EVERY dosage-form variant's rows, not just the current
// product's -- Component_Compliance_node.js's has() filters these by
// dosage_form (formGate); queryFor() above does not, it only matches by
// component. A dosage-form-specific AI rule (6-4: Oral Suspension only) must
// gate on this itself, or it fires for every product that happens to share a
// component name with an unrelated dosage form's row -- found 2026-09-12,
// 6-4 firing on an Oral-Tablet fixture because a "6-4" row exists for
// Oral Suspension elsewhere in the same webhook payload.
const normDosageForm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function ruleAppliesToThisDosageForm(ruleId) {
  const rows = queries.filter((q) => String(q.s_no) === ruleId && q.dosage_form);
  if (!rows.length) return true; // no dosage-form scoping on this rule at all
  const productForm = normDosageForm(webhook.dosage_form);
  // An EMPTY productForm must never be treated as a match: "anything".includes("")
  // is always true in JS, so a blank webhook.dosage_form silently made every
  // dosage-scoped rule apply to every product regardless of the query's own
  // scoping. Confirmed 2026-09-22, execution #####: 6-4 ("Oral Suspension"
  // only) fired -- and FAILED -- on Itraconazole CAPSULES, purely because
  // this record's dosage_form field is blank. The deterministic side
  // (Component_Compliance_node.js's own check5_4/check6_4) already reports
  // not_applicable for exactly this case; this AI task must not override
  // that correct verdict with a wrong one built on a task that should never
  // have been created. No confirmed dosage form means this cannot be
  // confirmed to match, so the rule does not apply.
  if (!productForm) return false;
  return rows.some((q) => {
    const f = normDosageForm(q.dosage_form);
    return f && (productForm.includes(f) || f.includes(productForm));
  });
}

// What each line IS, not just what it says.
//
// The language rules were being handed bare {panel, text} and judging every
// line as if it were translatable copy. It is not: an artwork carries addresses,
// company names, registration numbers, batch codes, an AC reference, colour
// names and dimensions, and every one of those is a proper noun or an
// identifier that is SUPPOSED to look foreign. Run ##### reported "India" and
// "LLP" as English words in Spanish copy; both are in the manufacturer address.
//
// Labelling the line is the fix -- the agent can then see that a span is an
// address rather than inferring it from the words, and the parser can hold it
// to that. These matchers are deliberately the same shape as the ones the
// compliance node uses for the same blocks.
const SPAN_KINDS = [
  { kind: 'manufacturer_address', translatable: false,
    re: /fabricado\s+en|manufactured\s+by|ExamplePharma\s+pharmaceutical|ExamplePharma\s+llp|;\s*para\s*:/i },
  { kind: 'registration_number', translatable: false,
    re: /registro\s+sanitario|(guatemala|honduras|el\s+salvador|nicaragua|rep\.?\s*dom|panam[aá]|costa\s+rica|bolivia|venezuela)\s*:/i },
  { kind: 'batch_coding', translatable: false,
    re: /^\s*(c[oó]digo|lote\s*no|fecha\s*fab|vence|exp\.?\s*date|mfg\.?\s*date)\s*:?/i },
  { kind: 'ac_reference', translatable: false, re: /AC\s*\d+\s*V\.?\s*\d+/i },
  { kind: 'barcode_digits', translatable: false, re: /^\s*\d{8,14}\s*$/ },
  { kind: 'colour_declaration', translatable: false, re: /^\s*(colou?r|colorante)\s*:/i },
  { kind: 'dimension', translatable: false, re: /^\s*[\d.]+\s*(x|×)\s*[\d.]+/i },
  { kind: 'trade_name', translatable: false, re: /ExamplePharma/i },
];

function kindOf(text) {
  for (const k of SPAN_KINDS) if (k.re.test(text)) return k;
  return { kind: 'body_copy', translatable: true };
}

// Every text line printed on a page, with its panel and what kind of block it
// belongs to, so a finding can point at somewhere on the artwork AND the agent
// knows whether that somewhere is translatable copy at all.
//
// One entry per LEGEND, grouped by vertical gap, not one entry per PANEL and
// not one per raw text_element.
//
// Per-text_element was the original bug: a bordered legend box like
// "Almacenamiento: Conservar en un lugar seco / a una temperatura menor a
// 30°C." is one statement wrapped over two lines (or split label/value on
// one line), which main.py extracts as separate text_elements sharing one
// grid panel -- sending them as separate array entries left 1-52 comparing
// only a fragment against the full English sentence (execution #####).
//
// Merging the WHOLE PANEL fixed that but broke a different, more common
// case just as badly: confirmed 2026-09-22 against execution ##### (a real
// Outer Carton) that ONE grid panel can hold SIX separate, unrelated
// legends stacked in one bordered frame -- Composición, Vía de
// administración, Almacenamiento, Producto medicinal, Para información
// adicional, and [[PLACEHOLDER: SOP wording]] all share panel "3.1".
// Merging the entire panel mashed all six into one blob and 1-52 compared
// it against the wrong English section entirely.
//
// The real boundary is the vertical GAP between lines, not the panel
// coordinate: measured on that same panel, wrapped lines of ONE legend sit
// ~2.1-2.4mm apart, while the gap to the NEXT legend's first line is
// ~4.6-5.7mm -- a clean, wide margin between the two cases. A label and its
// value split onto the same line (e.g. "[[PLACEHOLDER: SOP wording]]" + "Oral.")
// have a ~0mm gap and merge under the same rule. main.py already emits a
// panel's text_elements in reading order, so one pass tracking the previous
// element's y0 is enough: small or negative gap -> continue this legend;
// a gap past the threshold -> flush and start the next one.
const LEGEND_GAP_MM = 3.5;

// Known legend-OPENING phrases, mirroring the enumerated set
// Component_Compliance_node.js's own FOIL_MATCHERS already uses for this
// exact purpose (copied rather than shared -- Code nodes do not share module
// scope). A match is treated as the start of a NEW legend regardless of the
// geometric gap to the previous line: gap alone is not a safe signal across
// different artworks. This function's own header comment already documents
// one reference document (#####) where a WITHIN-legend wrap gap measured
// 2.1-2.4mm; confirmed 2026-09-29 on a real execution (Metronidazol #####,
// [[PLACEHOLDER: SOP wording]]) that a small, densely-set component can have its overall
// line spacing -- both within AND between legends -- compressed well under
// that, so no single fixed mm value can be right for both documents. Do NOT
// add a bare value-continuation phrase here (e.g. a fragment of the
// Almacenamiento legend's own body like "conservar en"): this list must
// only contain LABELS, or a label gets wrongly split from its own value.
const LEGEND_OPENERS_RE =
  /^\s*(v[ií]a de administraci[oó]n|composici[oó]n|almacenamiento|c[oó]digo|registro sanitario|fabricado en|aspartam[oe]|para informaci[oó]n adicional|venta bajo|producto medicinal|ag[ií]tese antes)\s*:?/i;

// Each COUNTRY in a registration-number list is its own line/legend (one row
// per country, e.g. "Guatemala: PF-xxx"), unlike the batch-coding box's own
// "Código"/"Lote No."/"Fecha Fab"/"Vence", which stays ONE legend together --
// so this is a SEPARATE pattern from LEGEND_OPENERS_RE, not folded into it.
// Same enumerated country list SPAN_KINDS' own registration_number entry
// already uses. Confirmed 2026-09-30 on a real execution (Metronidazol
// #####, [[PLACEHOLDER: SOP wording]]): a country name can sit as little as ~7.8mm from
// the PRECEDING (unrelated) column's own last line -- narrower than any
// column gap threshold this file has tried so far -- so relying on the
// gap check alone to catch this boundary is fragile; matching the country
// name itself is not.
const REGISTRATION_OPENERS_RE =
  /^\s*(guatemala|honduras|el\s*salvador|nicaragua|rep\.?\s*dom|panam[aá]|costa\s*rica|bolivia|venezuela)\s*:?/i;

// The batch-coding box's own labels. LEGEND_OPENERS_RE catches "Código:"
// STARTING a new legend, but nothing previously caught the boundary going
// the OTHER way -- the box's last label ending and ordinary body text (a
// trade name, a dosage line) starting right after it -- or a box that opens
// with "Lote No." directly, with no "Código:" line at all (every Foil this
// query now scopes to per the 2026-09-29 revert, see
// checkFoilStereoPrintSequence's own header comment). Confirmed 2026-09-30 on
// a real execution (Pregabalin #####, Foil, the same one the
// LEGEND_COLUMN_GAP_MM fix above was found on): "Lote No.:" and "Vence:" sat
// close enough in both X and Y to the trade name printed just past them on
// the same track that neither the gap nor the column check fired, merging
// "Lote No.: Vence: PREGABALINA ExamplePharma" into one line and making the trade
// name read as part of the batch-coding legend's own text downstream (1-52
// quoted it as if it were part of the comparison, not just adjacent to it).
// Matching the labels themselves, on EITHER side of the transition, catches
// the boundary regardless of geometry -- the same reasoning
// REGISTRATION_OPENERS_RE already uses for a boundary a fixed gap threshold
// could not reliably catch.
const COUNTRY_LABEL_ONLY_RE =
  /^\s*(guatemala|honduras|el\s*salvador|nicaragua|rep\.?\s*dom\.?|panam[aá]|costa\s*rica|bolivia|venezuela)\s*$/i;
const BATCH_CODE_LABEL_RE = /^\s*(c[oó]digo|lote\s*no|fecha\s*fab|vence)\s*:?/i;

// Sort each panel's own elements into true reading order before grouping --
// confirmed 2026-09-29 on the same real execution: main.py's own
// text_elements ARRAY ORDER is not reliable reading order for this panel.
// "Oral." (the route's own VALUE, sitting on the identical line as its
// "[[PLACEHOLDER: SOP wording]]" label, x0=79.05 vs the label's own x1=79.06,
// y0 within 0.01mm of the label's) was extracted at array index 20, while
// its own label sits at index 6 and the NEXT legend ("Almacenamiento:") at
// index 7 -- 13 unrelated elements later, sitting between an unrelated
// footer code and a different legend entirely. Root cause traced into
// main.py itself: its body-span sort keys on (zone, ROUND(left_x / 40pt),
// y, x) -- a 40pt (~14mm) column bucket -- and "Oral."'s left edge (79.05mm)
// rounds to a DIFFERENT bucket than its own label's (65.65mm), despite
// sitting on the same printed line, because the label is wide enough that
// its short value crosses a bucket boundary. Deliberately NOT changed
// there: that sort is the shared foundation for every position-based
// check across the whole extraction (grid/table assignment, alignment,
// centering), not just body-text reading order, so a change wide enough to
// fix this would need corpus-wide regression testing to rule out
// disturbing some other check that depends on its current bucketing for an
// unrelated reason. linesOf's OWN pass processes elements strictly in
// array order, so by the time it reached "Almacenamiento:" it had not yet
// seen "Oral." at all -- the route's own legend line was already flushed
// (or, given the small gap, merged straight into the next legend) missing
// its own value, and "Oral." itself ended up attached to whatever legend
// chronologically preceded or followed it in the array, nowhere near its
// own label. Sorting by position first (readingOrder, the exact comparator
// Component_Compliance_node.js already uses and relies on for this same
// reason) fixes this at its root for this consumer, independent of the
// gap-threshold fix above, without touching main.py's own extraction or
// column/reading-order assignment at all.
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
    along = by - ay;
  } else if (rot === 270) {
    down = ax - bx;
    along = ay - by;
  } else {
    down = ay - by;
    along = ax - bx;
  }
  return Math.abs(down) > 0.4 ? down : along;
}

function linesOf(artwork) {
  const out = [];
  for (const c of artwork.components || [])
    for (const p of c.panels || []) {
      let combined = '';
      let lastY = null;
      const flush = () => {
        const t = squash(combined);
        combined = '';
        if (!t) return;
        const k = kindOf(t);
        out.push({
          panel: p.grid_row + '.' + p.grid_col,
          text: t,
          kind: k.kind,
          translatable: k.translatable,
        });
      };
      const sorted = (p.text_elements || [])
        .filter((e) => e.bbox_mm)
        .slice()
        .sort(readingOrder);
      // X-range of the single MOST RECENTLY ADDED element (not the whole
      // buffer's accumulated range) -- a large jump away from it is a third
      // signal, alongside the Y-gap and LEGEND_OPENERS_RE checks, that the
      // next element belongs to a DIFFERENT legend, independent of whatever
      // readingOrder's global sort did. Needed because that sort's own
      // "same row" tolerance is only 0.4mm (see readingOrder itself), while
      // two side-by-side columns sharing one panel (e.g. a left
      // "Composición" box and a right batch-coding box, both panel "1.1")
      // do not line up row for row -- each column's own line height shifts
      // its Y by several mm per line, so the columns' lines interleave in
      // the sorted array well before a 0.4mm tie ever applies, and the OLD
      // Y-gap-only check had no way to tell "next in the sorted array" from
      // "next in this same column". Confirmed 2026-09-30 on a real
      // execution (Pregabalin #####, Foil): this merged "Código:" (right
      // column) directly onto "Cada cápsula contiene: ..." (the LEFT
      // column's own "Composición:" body, several mm away in X but only
      // ~2.5mm away in Y) into one false legend, while "Composición:"
      // itself was left an orphaned, empty-looking label.
      //
      // Deliberately the LAST element, not a min/max over the whole buffer:
      // a buffer that keeps accumulating its own widest extent can grow
      // wide enough to start overlapping the NEXT column too, silently
      // defeating this check for a legend that has already merged a few
      // wrapped lines -- confirmed on the same execution's "Almacenamiento"
      // legend, whose own wrapped continuation line still bled into an
      // unrelated registration-number column under a whole-buffer version
      // of this check.
      //
      // 8mm, matching TRACK_GAP_MM's own convention elsewhere in this
      // codebase for the identical "same element or a different one
      // entirely" distinction. Confirmed 2026-09-30 on the same Metronidazol
      // execution: that legend's own wrapped continuation line sits only
      // 11.21mm from the next column's first line -- a first attempt at
      // 12mm missed this gap by less than a millimetre and still merged the
      // two; every genuine within-legend gap measured across every real
      // execution seen this session is 0mm or negative (the lines overlap
      // or touch), so 8mm has a wide safety margin on that side while still
      // sitting comfortably under every real cross-column gap found so far
      // (11.21mm here, 17.83mm for Composición/Código on the same panel).
      const LEGEND_COLUMN_GAP_MM = 8;
      let lastX0 = null,
        lastX1 = null,
        lastText = '',
        firstX0 = null,
        lastWasBatchLabel = false;
      // The tighter column rule is for labels/stickers/cartons. An insert is running text with hanging
      // indents, where a wrapped line legitimately starts a few mm from the paragraph's first line.
      const strictColumns = !/insert/i.test(String(artwork.page_name || '') + ' ' + String(c.component_type || c.type || ''));
      for (const e of sorted) {
        const t = squash(e.text);
        if (!t) continue;
        const y0 = e.bbox_mm ? e.bbox_mm[1] : null;
        const [ex0, ex1] = e.bbox_mm ? [e.bbox_mm[0], e.bbox_mm[2]] : [null, null];
        const isBatchLabel = BATCH_CODE_LABEL_RE.test(t);
        const newLegendByGap =
          lastY != null && y0 != null && Math.abs(y0 - lastY) > LEGEND_GAP_MM;
        const newLegendByContent =
          combined && (LEGEND_OPENERS_RE.test(t) || REGISTRATION_OPENERS_RE.test(t));
        // Side-by-side columns: more than 8 mm apart is always a different column. A gap of 3-8 mm is a
        // different column too, EXCEPT where a label and its value are legitimately tab-spaced (a value
        // that starts with a colon, or follows a label ending in a colon / a bare country name).
        // The 8 mm limit alone let a sticker's excipient line (left column, ~4.6-6 mm from the
        // registration column) interleave with the registration lines and read as one text.
        const colGapMm =
          lastX0 != null && ex0 != null
            ? Math.max(0, Math.max(lastX0, ex0) - Math.min(lastX1, ex1))
            : 0;
        const tabSpacedValue =
          /^\s*:/.test(t) || /:\s*$/.test(lastText) || COUNTRY_LABEL_ONLY_RE.test(lastText);
        const newLegendByColumn =
          combined &&
          lastX0 != null &&
          ex0 != null &&
          (colGapMm > LEGEND_COLUMN_GAP_MM ||
            (strictColumns && colGapMm > 3 && !tabSpacedValue && firstX0 != null && Math.abs(ex0 - firstX0) > 2));
        // Crossing the batch-code block's own boundary either way -- entering
        // it (body text -> "Lote No.") or leaving it (a label -> a trade name
        // or other body text) -- regardless of gap or column, since neither
        // reliably fires when the block sits hard up against what follows it.
        const newLegendByBatchBoundary =
          combined && isBatchLabel !== lastWasBatchLabel;
        if (
          newLegendByGap ||
          newLegendByContent ||
          newLegendByColumn ||
          newLegendByBatchBoundary
        )
          flush();
        if (!combined) firstX0 = ex0;
        combined += (combined ? ' ' : '') + t;
        if (y0 != null) lastY = y0;
        if (ex0 != null) {
          lastX0 = ex0;
          lastX1 = ex1;
        }
        lastWasBatchLabel = isBatchLabel;
        lastText = t;
      }
      flush();
    }
  return out;
}

// The Spanish trade-name block of a sticker/label often runs straight into the pack line ("... Solución
// inyectable" + "1 Ampolla"), and the text builder joins them into ONE line that is classified as the trade
// name (translatable:false) -- so the language check skipped the pack line and a typo in it ("1 Ampoulla")
// went unseen (AC0000). Everything left of such a line once the product name itself is removed is ordinary
// Spanish text and must be checked: it is returned as extra translatable spans.
function tradeNameRemainders(lines, spanishName) {
  const words = String(spanishName || '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return [];
  const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'i');
  const out = [];
  for (const l of lines || []) {
    if (l.kind !== 'trade_name' || l.translatable) continue;
    const rest = squash(String(l.text || '').replace(re, ' '));
    if (/[A-Za-zÀ-ÿ]{2,}/.test(rest) && rest !== squash(l.text)) out.push({ panel: l.panel, text: rest, kind: 'body_copy', translatable: true });
  }
  return out;
}

// The excipient-warning reference data, copied verbatim from
// Component_Compliance_node.js (SOP_EXCIPIENT_WARNINGS, EU_EXCIPIENTS) so the
// agent matches against the real tables rather than its own recollection of
// what they contain. Both tables must be updated together if either changes --
// same convention as SOP_ROUTES above.
//
// SOP_EXCIPIENT_WARNINGS: the SOP's own tables, in the local (Central American)
// wording actually used on these artworks -- s section (3.4.1 = carton AND
// insert, 3.4.2 = insert only), sc scope, n name, a aliases, w acceptable
// wordings.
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

// EU_EXCIPIENTS: the European Commission excipient-labelling annex, Spanish
// column (111 rows covering 53 substances, several split by route/threshold --
// e.g. Lactosa has one wording below 5 g and a different one at/above it).
// Broader than the SOP tables, so both are given to the agent; the SOP wins
// where the two would conflict, since it is written for these markets.
// en/er/ew (English name/route/wording) are unused for a Spanish artwork today
// but kept so this table needs no rework when English artwork support is added.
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


// Every text value printed in the tabular header, with its label. 1-19 judges
// this surface and ONLY this surface; 1-18 judges everything except it.
function headerTextOf(entry) {
  const out = [];
  const pairs = (entry.header && entry.header.pairs) || [];
  for (const p of pairs) {
    const label = p.key && p.key.text ? squash(p.key.text) : null;
    const value = p.value && p.value.text ? squash(p.value.text) : null;
    if (label) out.push({ kind: 'label', text: label, canonical: p.canonical || null });
    if (value) out.push({ kind: 'value', text: value, canonical: p.canonical || null });
  }
  return out;
}

// The excipients a QQ formula lists, read the same way the compliance node
// reads them: the section heading decides, the Function column is the fallback.
function qqfExcipients() {
  let text = '';
  for (const nodeName of ['Extract QQF Spanish Text', 'Extract QQF Text']) {
    try {
      const j = $(nodeName).first().json;
      const docs = Array.isArray(j.docs) ? j.docs : [];
      const joined = docs.map((d) => String((d && d.text) || '')).join('\n');
      if (joined.trim().length > 20) { text = joined; break; }
    } catch (e) { /* node did not run */ }
  }
  if (!text) return null;
  const rows = [];
  let section = null;
  // Per-unit quantity column of the main QQ table (added 2026-11-26): read from the table's own header row
  // ("N.º = Ingredientes | Especificación | Cantidad etiquetada (mg) / Comprimido | Cantidad/Comprimido (mg) | Función"),
  // so "Parse AI Audit" can test numeric SOP 3.4.2 thresholds (e.g. lactose 5 g/dose) in code instead of asking the AI.
  let qtyIdx = -1, qtyMult = 1, qtyHeader = null;
  // The QQ has a SECOND kind of table: the composition of a premix / coating mixture named in the main table ("Opadry 02B22429
  // Amarillo", "Opadry 03B28796 blanco"). Its components are excipients of the product too (AC0000: Tartrazina; etoricoxib:
  // [[PLACEHOLDER: SOP wording]], talc, titanium dioxide), so for the excipient warnings BOTH tables count (owner, 2026-11-19).
  let premix = null, lastParagraph = null, premixN = 0;
  const NOT_COMPONENT = /^(?:contenido|humedad|nacl|naso4|particularidades|datos|departamento|nombre|firma|producto|referencia|ingredientes?|peso promedio|total)\b/i;
  for (const line of text.split(/\n+/)) {
    const para = line.match(/PARAGRAPH:\s*(.+)$/);
    if (para) lastParagraph = squash(para[1]);
    const qhdr = line.match(/TABLE_ROW:\s*N\.?\s*[º°o]\.?\s*=\s*(.+)$/i);
    if (qhdr) {
      const hc = qhdr[1].split('|').map((x) => x.trim());
      const qi = hc.findIndex((x) => /cantidad|quantity|qty/i.test(x) && !/etiquetad|label/i.test(x));
      if (qi >= 0) {
        qtyIdx = qi;
        qtyHeader = hc[qi];
        const um = hc[qi].match(/\((mg|g|mcg|µg|ug)\)/i);
        const u = um ? um[1].toLowerCase() : 'mg';
        qtyMult = u === 'g' ? 1000 : (u === 'mcg' || u === 'µg' || u === 'ug') ? 0.001 : 1;
      }
      continue;
    }
    const head = line.match(/TABLE_HEADER:\s*(.+)$/);
    if (head) {
      const h = head[1].toLowerCase().replace(/\[×\d+\]\s*$/, '').trim();
      const mix = h.match(/^composici[oó]n\s+del?\s+(.+?):?$/i);
      if (/ingrediente\s+activo|active\s+ingredient/.test(h)) { section = 'active'; premix = null; }
      else if (/excipiente|excipient/.test(h)) { section = 'excipient'; premix = null; }
      else if (mix) { section = 'premix'; premix = squash(head[1].replace(/\[×\d+\]\s*$/, '').replace(/^composici[oó]n\s+del?\s+/i, '')); }
      else if (/^ingredientes?:?$/.test(h) && lastParagraph) { section = 'premix'; premix = lastParagraph; }
      continue;
    }
    if (section === 'premix' && premix) {
      const pm = line.match(/TABLE_ROW:\s*(.+?)\s=\s(.+)$/);
      if (pm && !/^\d+\.?$/.test(pm[1].trim())) {
        let nm = squash(pm[1]);
        const pure = nm.match(/^contenido de colorante puro\s*\(([^)]*)\)/i);
        if (pure) nm = squash(pure[1].split(/[,;]/)[0].replace(/\bE[\s-]?\d{3}[a-z]?\b/gi, ' ').replace(/\bC\.?\s?I\..*$/i, ' '));
        else if (NOT_COMPONENT.test(nm)) continue;
        nm = nm.replace(/\b(BP|USP|Ph\.?\s?Eur\.?|IP|EP|JP)\b/gi, '').replace(/[@*]+/g, '').replace(/\s+/g, ' ').trim();
        if (nm && nm.length > 2) rows.push({ row: 'premix ' + (++premixN), name: nm, function: 'component of the premix ' + premix, section: 'excipient', from_premix: premix });
        continue;
      }
    }
    const m = line.match(/TABLE_ROW:\s*(\d+)\.\s*=\s*(.+)$/);
    if (!m) continue;
    const cells = m[2].split('|').map((c) => c.trim());
    const name = squash(cells[0]).replace(/\b(BP|USP|Ph\.?\s?Eur\.?|IP|EP|JP)\b/gi, '')
      .replace(/[@*]+/g, '').replace(/\s+/g, ' ').trim();
    if (!name || /^peso promedio|^average weight/i.test(name)) continue;
    const last = cells[cells.length - 1] || '';
    const isNum = /^[\s\d.,%\u2245=<>+-]*$/.test(last);
    // Quantity per unit (mg) from the header-located column; fallback = the cell just before the Function column.
    // c.s.p. / "-" / blank -> null (no mass to test).
    const qCell = qtyIdx >= 0 ? cells[qtyIdx] : (cells.length >= 3 ? cells[cells.length - 2] : null);
    const qm = qCell != null ? String(qCell).match(/^\s*(\d+(?:[.,]\d+)?)\s*$/) : null;
    const qtyMg = qm ? Number(qm[1].replace(',', '.')) * qtyMult : null;
    const funcText = isNum ? null : last || null;
    rows.push({
      row: Number(m[1]), name, function: funcText, section,
      qty_mg_per_unit: qtyMg,
      qty_basis: qtyMg != null ? (qtyHeader || 'cell before the Function column') : null,
      is_mixture: /opadry|instacoat|aquarius|sepifilm|premix|mezcla|recubrimiento|coating/i.test(name + ' ' + (funcText || '')),
    });
  }
  // A premix component carries the mass of the premix it belongs to (upper bound for any component of it).
  const keyOf = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  for (const r of rows) {
    if (!r.from_premix) continue;
    const pk = keyOf(r.from_premix);
    const host = rows.find((x) => !x.from_premix && x.qty_mg_per_unit != null
      && (keyOf(x.name) === pk || keyOf(x.name).includes(pk) || pk.includes(keyOf(x.name))));
    if (host) r.premix_mg_per_unit = host.qty_mg_per_unit;
  }
  return rows.filter((x) => x.section !== 'active');
}

// The Patient Information Leaflet reference document (the query's own term is
// "Pack Insert" -- 5-5), read the same way "Format PIL Comparison Result"
// reads it for 1-50: from "Pick Spanish PIL", whichever language was actually
// fetched (the webhook flag decides, not the filename). That branch only runs
// when the record has a PIL attached at all -- "IF PIL(Spanish/English)
// Available" gates it upstream -- so this returns null rather than throwing
// when there is none.
function pilReferenceText() {
  try {
    const j = $('Pick Spanish PIL').first().json;
    if (!j || !j.pil_text) return null;
    return {
      text: j.pil_text,
      language: j.pil_language || null,
      languageLabel: j.pil_language_label || 'unknown',
      sameLanguageAsArtwork: j.pil_same_language_as_insert !== false,
    };
  } catch (e) {
    return null;
  }
}

// The English artwork PDF is no longer downloaded or read (owner decision, 2026-12-09): the
// "Download English Artwork PDF" and "Extract English PDF Metadata" nodes were removed from the
// workflow, and rule 1-52 now judges the Spanish text on its own (see its entry below).

// ── SOP 3.3, verbatim ──────────────────────────────────────────────────────
// The only routes the SOP recognises. Twelve rows, English and Spanish, copied
// from the table at lines 1358-1392 of the SOP. A route printed on artwork that
// is not one of these is outside the SOP whatever else is true of it, and that
// part is decided here rather than by the agent -- it is a list membership
// test, not a judgement.
const SOP_ROUTES = [
  { en: 'For Oral Use', es: 'Para uso oral' },
  { en: 'For IM Use', es: 'Para uso I.M.' },
  { en: 'For IV Use', es: 'Para uso I.V.' },
  { en: 'For IM/IV Use', es: 'Para uso I.M./I.V.' },
  { en: 'For Topical Use', es: 'Para uso tópico' },
  { en: 'For Ophthalmic Use', es: 'Para uso oftálmico' },
  { en: 'For Otic Use', es: 'Para uso ótico' },
  { en: 'For Nasal Use', es: 'Para uso nasal' },
  { en: 'For Inhalation Use', es: 'Para uso por inhalación' },
  { en: 'For Transdermal Use', es: 'Para uso transdérmico' },
  { en: 'For Vaginal Use', es: 'Para uso vaginal' },
  { en: 'For Rectal Use', es: 'Para uso rectal' },
];

const deaccent = (v) =>
  String(v || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

// The route as printed. Read here, not by the agent: an extracted string is a
// measurement, and measurements are this node's job.
// "para uso [^.\n]{0,30}" used to accept ANY words after "para uso", which
// matched body prose mentioning the phrase in an unrelated sentence -- a real
// execution (#####) reported the route as "para uso futuro", lifted whole
// from "...su organismo la almacena para uso futuro" (how insulin is stored
// by the body, nothing to do with route of administration). The word after
// "para uso" now has to be one of SOP 3.3's own route words, the same
// bounded vocabulary query 1-23 checks membership against, so a route
// statement can only match an actual route.
const ROUTE_WORD =
  '(?:oral|t[oó]pico|oft[aá]lmico|[oó]tico|nasal|por\\s+inhalaci[oó]n|transd[eé]rmico|vaginal|rectal|i\\.?\\s*m\\.?(?:\\s*\\/\\s*i\\.?\\s*v\\.?)?|i\\.?\\s*v\\.?)';

// After "[[PLACEHOLDER: SOP wording]]", try the bounded SOP vocabulary (ROUTE_WORD)
// FIRST, before the generic capped capture. ROUTE_WORD already models the
// internal periods of abbreviations like "I.M." / "I.V." / "I.M./I.V." as
// literal, optional dots, so it matches them whole; the old version went
// straight to "[^.\n]{0,40}", a character class that EXCLUDES periods, and
// that class stops dead at the very first "." it meets -- which for
// "I.M./I.V." is one character in ("I" then ".long"), not 40. Root-caused
// 2026-10-01 against execution ##### (Ceftriaxona 1g, [[PLACEHOLDER: SOP wording]], panel
// 1.1): "[[PLACEHOLDER: SOP wording]] I.M./I.V." was being reported as "Vía de
// administración: I". The "para uso ..." alternative never had this bug --
// it already matched ROUTE_WORD directly with no trailing generic capture --
// which is exactly why the SAME artwork's Outer Carton occurrence ("Para uso
// I.M./I.V.", above the blue portion) came through intact while the Sticker
// Label's Composition-box line ("[[PLACEHOLDER: SOP wording]] ...") did not. The
// generic capture is kept as a fallback ONLY for route wording that is not
// one of the twelve SOP 3.3 words at all, so an out-of-table phrase is still
// surfaced (as a candidate that then correctly fails table membership)
// instead of silently vanishing.
const ROUTE_RE = new RegExp(
  '(v[ií]a de administraci[oó]n\\s*:?\\s*(?:' + ROUTE_WORD + '|[^.\\n]{0,40})|para\\s+uso\\s+' + ROUTE_WORD + '|for [a-z/]+ use)',
  'gi',
);

// Every occurrence on the page, not just the first. Per the artwork owner
// (2026-10-01, execution #####): a route of administration can legitimately
// print TWICE on the same artwork -- once inside the Composition box, as a
// labelled line ("[[PLACEHOLDER: SOP wording]] I.M./I.V."), and again, unlabelled,
// as plain product copy near the trade name/strength, above the blue portion
// ("1 Vial / Para uso I.M./I.V."). The old single-match version (one
// "for...return" loop, first hit wins) could only ever report whichever of
// the two came first in reading order and never looked for a second one on
// the same page -- confirmed separately on Metronidazol #####, which prints
// the route both ways on one [[PLACEHOLDER: SOP wording]].
function routesOnArtwork(lines) {
  const out = [];
  for (const l of lines) {
    ROUTE_RE.lastIndex = 0;
    let m;
    while ((m = ROUTE_RE.exec(l.text))) {
      out.push({ text: squash(m[0]), panel: l.panel, line: l.text });
      if (m.index === ROUTE_RE.lastIndex) ROUTE_RE.lastIndex++; // guard: no zero-width infinite loop
    }
  }
  // Dedupe identical (panel, core word) pairs -- the same physical line
  // should not be counted twice just because two alternatives in ROUTE_RE
  // both happened to match it.
  const seen = new Set();
  return out.filter((o) => {
    const key = o.panel + '|' + deaccent(o.text).replace(/\s+/g, ' ');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function routeOnArtwork(lines) {
  return routesOnArtwork(lines)[0] || null;
}

// The bare route WORD, independent of which printed convention wraps it --
// "[[PLACEHOLDER: SOP wording]] Oral.", "Para uso oral" and "For Oral Use" must
// all resolve to the same key. Confirmed 2026-09-29 on a real execution
// (Metronidazol #####, [[PLACEHOLDER: SOP wording]]): this same artwork prints the route
// BOTH ways ("[[PLACEHOLDER: SOP wording]] Oral." near the top of the panel,
// "Para uso oral" separately further down) -- routeOnArtwork correctly
// extracts the first one it finds, in the "[[PLACEHOLDER: SOP wording]]" form,
// but the OLD routeInSopTable only ever recognised the SOP's own "para uso
// X" phrasing as a literal substring, so a correctly-extracted "Vía de
// administración: Oral" still failed SOP-table membership -- a real,
// present, valid route reported as "none of the twelve SOP 3.3 entries
// matched". Reducing BOTH sides to the same bare word before comparing
// fixes this regardless of which of the three conventions the artwork used.
function coreRouteWord(text) {
  const m = String(text || '').match(new RegExp(ROUTE_WORD, 'i'));
  if (!m) return null;
  return deaccent(m[0]).replace(/[^a-z0-9/]/g, '');
}

function routeInSopTable(route) {
  if (!route) return null;
  const key = coreRouteWord(route);
  if (!key) return null;
  for (const row of SOP_ROUTES) {
    const rowKey = coreRouteWord(row.es) || coreRouteWord(row.en);
    if (rowKey && rowKey === key) return row;
  }
  return null;
}

// Shared builder for the excipient-warning family -- 1-25 (every excipient
// that carries a mandatory warning) and 1-29 (preservatives specifically).
// Same reference tables, same question, same answer shape; only which
// excipients get sent differs. See the comment on the 1-25 entry below for
// why this whole chain -- substance match AND content check -- is one AI
// call rather than a deterministic matcher with an AI patch on top.
// insertLines, when given (1-29 only, per the artwork owner: "AI can also
// verify ... to check in the insert for those warnings"), adds a second
// surface to search and asks the agent to report on it too -- carton and
// insert are graded as separate facts in Parse AI Audit, never merged into
// one, so a warning present in only one of the two is still visible as such.
function buildExcipientWarningTask(page, rows, scopeNote, insertLines) {
  if (!rows || !rows.length) return null;
  const hasInsert = Array.isArray(insertLines) && insertLines.length > 0;
  // SOP 3.4.1 ("For Carton and insert") applies wherever this task runs; SOP
  // 3.4.2 ("Only for insert") is a second, larger set that only applies when
  // THIS page itself is the Insert -- not merely because insertLines (a
  // sibling surface to also search, 1-29 only) is present. Confirmed 2026-09-17,
  // per the team: 1-25 previously sent only "sc":"CI" rows even when it later
  // started running on the Insert, silently dropping every 3.4.2 excipient.
  const isInsertPage = /insert/i.test(String(page.component_type || ''));
  // SOP 3.4.2 (insert only) was rewritten: it now reproduces the EU excipient table (route, threshold,
  // "Information for the Package Leaflet" wording, internal comments). The 40 older "I" rows kept in
  // SOP_EXCIPIENT_WARNINGS no longer appear in the SOP (checked against the SOP text of 2026-11-12: none
  // of their wordings exist there) and demanded wording the SOP no longer asks for, e.g. "Este
  // medicamento contiene sodio. Debe tenerse en cuenta ..." and "Este medicamento contiene sulfitos ...",
  // failing correct inserts. Only the 3.4.1 rows ("CI") are the SOP's own list now; the insert is graded
  // against eu_excipients, which IS the current SOP 3.4.2.
  const scopedSopWarnings = SOP_EXCIPIENT_WARNINGS.filter((x) => x.sc === 'CI');
  return {
    question:
      'For each excipient below (from the Qualitative and Quantitative formula), decide '
      + 'whether it is the same substance as an entry in the reference tables -- match on '
      + 'SUBSTANCE, not spelling: a table names a substance generically ("Lactosa") while '
      + 'the formula names the grade used ("Lactosa anhidra"), and spellings differ '
      + '("Laurilsulfato de sodio" vs "Lauril sulfato de sodio"). A compound or mixture '
      + 'ingredient counts as a match if ANY of its named components appears in a reference '
      + 'entry. Match on substance identity, never on a shared generic category word alone: '
      + 'a reference entry\'s own wording can name the SPECIFIC members of its category, and '
      + 'an excipient outside that specific list is not a match even if it shares the '
      + 'category word -- worked example: the Gluten entry\'s wording names "almidón de '
      + 'trigo, avena, cebada, centeno o triticale" (wheat, oat, barley, rye, triticale '
      + 'starch) as the gluten sources; "Almidón de maíz" (corn starch) is NOT one of '
      + 'these -- maize is naturally gluten-free -- so it is not a match for Gluten merely '
      + 'because both are "almidón" (starch). Read each candidate entry\'s own wording for '
      + 'this kind of qualifier before deciding a match. For every entry you match, take the '
      + 'required wording it carries and search '
      + 'the artwork text below (body_text) for that CONTENT -- the artwork may phrase it in different '
      + 'words, so judge whether the MEANING is conveyed, not exact wording (every figure and every '
      + 'negation of the reference must still be conveyed, subject to the INSERT FIGURE RULE where it applies) '
      + '-- and quote the closest matching text you find, or say plainly that nothing in the artwork '
      + 'conveys it. Return exactly ONE finding per excipient of record.qqf_excipients, in that order, and '
      + 'put every matched entry under the excipient it matches by substance -- never under a different excipient.'
      + (isInsertPage
        ? ' SOP 3.4.2 IS PRIMARY ON THE INSERT (owner ruling, 2026-11-23): SOP 3.4.1 and SOP 3.4.2 are both reference tables and an '
          + 'excipient can have entries in both, or several entries in one. When an excipient has an entry in SOP 3.4.1 AND an entry in '
          + 'SOP 3.4.2 that address the same subject but CONFLICT (different wording, age, duration or figure, or one is a general '
          + 'statement and the other a specific prohibition), grade ONLY the SOP 3.4.2 entry (source "eu") against the insert, and for '
          + 'the SOP 3.4.1 entry set "superseded_by" to the name of the SOP 3.4.2 entry and say in "why" that SOP 3.4.2 is primary on the '
          + 'insert (do not fail the insert for not stating the SOP 3.4.1 wording). If the excipient has no SOP 3.4.2 entry, grade the '
          + 'SOP 3.4.1 entry as usual. When two or more SOP 3.4.2 entries address the SAME warning but differ in wording, age, duration or '
          + 'figure, the insert is compliant if it conveys ANY ONE of them (grade that one, mark the others "superseded_by"). The INSERT '
          + 'FIGURE RULE below still decides whether the conveyed entry is met when figures differ. Entries that state DIFFERENT facts '
          + '(for example pregnancy, liver or kidney disease, children under 3 years) are separate warnings and each one is still graded '
          + 'on its own. The excipients of record include the components of premix / '
          + 'coating-mixture sub-tables of the QQ (marked from_premix): their warnings count like any other excipient.'
        : ' CONFLICTING WORDING: when one excipient matches more than one entry and their '
          + 'required wordings DIFFER in substance (a different age, duration, dose or population), do NOT grade '
          + 'each entry separately. Choose the ONE entry that covers the other (when the two wordings differ only '
          + 'by a figure -- weeks, months, years, mg -- the LOWER figure is the safer one, per the owner), grade the '
          + 'artwork against that entry only, still list the covered entry in matched_entries with its '
          + '"superseded_by" set to the name of the safer entry and the conflict explained in "why"; leave '
          + '"superseded_by" out for every entry that is graded. If neither wording covers the other, grade both '
          + 'and say so in "why".')
      + ' REFERENCE COLUMNS: only the wording column(s) of a reference entry ("w") are a warning. '
      + 'Any "Internal Comments" / "Comentarios" text of the SOP tables is internal reference '
      + 'only -- never printed, never a requirement -- so never grade, quote or fail the artwork '
      + 'on it.'
      + (isInsertPage
        ? ' INSERT FIGURE RULE (owner ruling, insert only): when the insert states the same '
          + 'warning as the reference entry but with a LOWER figure (a smaller number of '
          + 'weeks, months, years, mg, etc.) than the reference states, the insert is COMPLIANT '
          + 'under the SOP -- for example the SOP says 6 weeks and the insert says 4 weeks: pass. '
          + 'A HIGHER figure than the reference is not covered and still fails, and every other '
          + 'part of the wording must still convey the same warning. '
          + 'This covers ages and durations as well as quantities. Worked example for benzyl alcohol: SOP 3.4.1 says '
          + '"menores de seis (6) meses" and a SOP 3.4.2 entry says "hasta 4 semanas de edad". An insert that says '
          + '"hasta 4 semanas de edad" carries the lower figure of the same newborn prohibition, so it is COMPLIANT on '
          + 'BOTH entries (conveyed = true for each); never fail the 3.4.1 entry for "not stating the 6-month age '
          + 'restriction", and do not treat "recien nacido (hasta 4 semanas)" and "ninos menores de 6 meses" as '
          + 'different populations. Say in "why" when this rule is what made the insert pass.'
          + ' PLACEHOLDERS (the team, 2026-11-18: the benzyl-alcohol "x mg" row was reported again as a false failure): '
          + 'x, y, Z and <...> in a reference wording stand for values of the product (an amount per dose, a percentage). '
          + 'The insert conveys such an entry when it states the same facts in words -- for example "Este medicamento contiene '
          + 'alcohol bencilico en cada vial. El alcohol bencilico puede causar reacciones alergicas" conveys "Este medicamento '
          + 'contiene x mg de alcohol bencilico en cada dosis ... puede provocar reacciones alergicas". A missing numeric '
          + 'amount, or a missing "equivalent to x mg/kg" clause, is NOT a reason to fail (conveyed = true).'
          + ' PER-KG / PER-DAY THRESHOLDS (owner, 2026-11-19: etoricoxib inserts failed propylene-glycol entries): an entry whose '
          + 'threshold "t" is expressed per kg of body weight and/or per day (for example "1 mg/kg/dia", "50 mg/kg/dia") applies only when '
          + 'the product reaches it. The record carries no amount per dose and no body weight, so you CANNOT know whether it applies. '
          + 'For such an entry that the artwork does not carry, return warning_conveyed_on_artwork null (never false) and say in "why" '
          + 'that the threshold depends on the amount and must be checked by a person; if the artwork does carry the warning, true. '
          + 'Entries with a threshold of "Cero"/"Zero" or a fixed amount per dose are decided as before.'
        : ' Carton: every figure and every negation of the reference must be conveyed as it is (no lower-figure '
          + 'allowance applies to a carton); other wording may differ if the meaning is the same.')
      + (hasInsert
        ? ' Separately, do the same search in the insert text given below, and report that '
          + 'as its own fact -- a warning can be present on one and missing from the other.'
        : ''),
    artwork: {
      component: page.component_type,
      body_text: page.lines.map((l) => ({ panel: l.panel, text: l.text })),
      ...(hasInsert
        ? { insert_body_text: insertLines.map((l) => ({ panel: l.panel, text: l.text })) }
        : {}),
    },
    record: {
      qqf_excipients: rows.map((r) => ({
        row: r.row, name: r.name, function: r.function,
        ...(r.from_premix ? { from_premix: r.from_premix } : {}),
        ...(r.qty_mg_per_unit != null ? { qty_mg_per_unit: r.qty_mg_per_unit, qty_basis: r.qty_basis } : {}),
        ...(r.premix_mg_per_unit != null ? { premix_mg_per_unit: r.premix_mg_per_unit } : {}),
        ...(r.is_mixture ? { is_mixture: true } : {}),
      })),
    },
    reference: {
      note:
        scopeNote + ' '
        + (isInsertPage
          ? 'This component is the Insert. SOP 3.4.1 ("sop_excipient_warnings") applies to carton and insert alike. '
            + 'SOP 3.4.2 (insert only) is the list "eu_excipients" below: the SOP now reproduces that table, so '
            + 'cite its entries as "SOP 3.4.2" (source "eu"). In it "r" is the route and "t" the threshold, which '
            + 'decide whether an entry applies to THIS product (a threshold starting "Menos de"/"Less than" applies '
            + 'when the product contains LESS than that amount per dose, otherwise the entry for the higher '
            + 'threshold applies; "Cero"/"Zero" means always; an entry whose route does not match the product\'s route is not '
            + 'applicable), and "w" is the ONLY wording printed in the insert ("Information for the Package '
            + 'Leaflet"). The SOP\'s Internal Comments column is never a warning and is not given to you.'
          : 'SOP_EXCIPIENT_WARNINGS is the local (Central American) wording actually used on these artworks. '
            + 'Only "sc":"CI" rows are included -- this component is a carton, and "sc":"I" '
            + 'rows (SOP 3.4.2) apply to the insert only. The EU annex table is EMPTY here '
            + 'for the same reason (2026-09-22, per the team): the SOP\'s own 3.4.1 list is '
            + 'the complete, closed list of what a carton must warn about -- confirmed '
            + 'against a real artwork (Metformin 2746/12892) where the EU annex\'s '
            + 'parahydroxybenzoate entry was wrongly required on the Outer Carton when SOP '
            + '3.4.2 already scopes that exact substance to the Insert only. A carton is '
            + 'never held to an EU-only entry the SOP does not also list for carton.')
        + '',
      sop_excipient_warnings: scopedSopWarnings,
      // Insert-only (2026-09-22, per the team) -- see the note above. A
      // carton is graded against SOP 3.4.1 alone; only the Insert also gets
      // the broader EU annex.
      eu_excipients: isInsertPage
        ? EU_EXCIPIENTS.map((x) => ({ n: x.n, a: x.a, r: x.r, t: x.t, w: x.w }))
        : [],
    },
    answer_shape: {
      findings:
        '[{ "excipient": "the formula name, verbatim from qqf_excipients", '
        + '"matched_entries": [{ "source": "sop | eu", '
        + '"section": "this entry\'s s field if source is sop, else its n field", '
        + '"name": "the matched entry\'s name (its n field)", '
        + '"required_wording": "the w this entry carries", '
        + '"warning_conveyed_on_artwork": true | false, '
        + '"artwork_quote": "the closest text found on the carton, or empty if none", '
        + (hasInsert
          ? '"insert_conveyed_on_artwork": true | false, '
            + '"insert_quote": "the closest text found in the insert, or empty if none", '
          : '')
        + '"superseded_by": "ONLY when a conflicting entry is covered by a safer one: that safer entry name", '
        + '"why": "one sentence" }], '
        + '"no_match_reason": "one sentence, ONLY when matched_entries is empty" }]',
    },
  };
}

// ── the rules that go to the agent ─────────────────────────────────────────
const AI_RULES = [
  {
    rule_id: '1-18',
    applies: () => true,
    build(page) {
      // Body text only. The header is a different surface with the opposite
      // expectation, and mixing them is how a rule ends up reporting the
      // header's English labels as defects in Spanish body copy.
      const spans = page.lines.slice(0, 400).concat(tradeNameRemainders(page.lines, webhook.spanish));
      if (!spans.length) return null;
      return {
        question:
          'This artwork is Spanish and ONLY Spanish words are allowed. Which words in the BODY text below are NOT '
          + 'valid Spanish -- English-only words, and also misspelled or hybrid words (for example "Ampoulla", a mix '
          + 'of the Spanish "ampolla" and the English "ampoule"; or "gonorrohea" for "gonorrea") -- and are not a proper noun, '
          + 'brand, product name, pharmacopoeia abbreviation, unit or code? '
          + 'You must work through this in TWO passes and show both -- you are NOT '
          + 'allowed to skip straight to a final findings list. PASS 1: draft every '
          + 'word that looks English-only, judged on the word alone. PASS 2: for '
          + 'EACH one, re-read the FULL sentence it came from (not the word in '
          + 'isolation) and check whether it is actually part of a personal name, '
          + 'brand, product name, or medical eponym (a diagnostic term built from a '
          + 'surname, e.g. "sindrome de X", "enfermedad de Y") -- something that is '
          + 'never translated in any language. A word can fail PASS 1 (it is not '
          + 'Spanish vocabulary) and still not be a finding, because PASS 2 shows it '
          + 'is a name, not a translation gap. Only a word that fails BOTH passes '
          + 'belongs in your final findings.',
        artwork: { body_spans: spans, span_count: spans.length },
        // CONTEXT ONLY -- never a surface to audit. Passed so the product name
        // is recognised and NOT flagged; the agent once audited this field
        // itself and returned "Film", "Coated" and "Tablets" as defects on a
        // page that contains none of them.
        do_not_audit_this_context: {
          product_name_for_recognition_only: webhook.product_name || null,
        },
        reference: {
          note:
            'A word is a finding ONLY when it is not a Spanish word at all. This is a '
            + 'LANGUAGE check, not a house-style or terminology check. '
            + 'If the word IS Spanish, it is not a finding -- even if a different '
            + 'Spanish word would be more idiomatic, more formal, or more usual in a '
            + 'pharmaceutical leaflet. Preferring one Spanish word over another is not '
            + 'what this rule asks. '
            + 'Worked example: "Tabletas" is Spanish. Do NOT report it merely because '
            + '"comprimidos" is the more standard term -- that is a terminology opinion '
            + 'and it is out of scope here. By contrast "gonorrohea" is not a Spanish '
            + 'word (the Spanish is "gonorrea"), so it IS a finding; so is "Ampoulla" in the sticker line '
            + '"1 Ampoulla" (the Spanish is "Ampolla": "1 Ampolla" / "5 Ampollas"). '
            + 'A word that LOOKS like an English cognate is not automatically a finding: '
            + '"flatulencia" is Spanish (it means "flatulence"), confirmed 2026-09-16 after '
            + 'it was wrongly reported as English-only on a real artwork -- judge whether the '
            + 'word is valid Spanish, not whether it resembles an English word. '
            + '"Diarrea" (Spanish) and "Diarrhea" (English) are BOTH accepted here, per the '
            + 'team (2026-09-22): this house\'s artwork has used either spelling and neither '
            + 'is to be reported as a finding, regardless of which one appears. '
            + '"Eq." (short for "Equivalente a", used constantly in composition lines like '
            + '"Eq. a Azitromicina anhidra 500 mg") is an accepted Spanish pharmaceutical '
            + 'abbreviation, per the team (2026-09-25) -- its English equivalent ("Eq.", '
            + 'short for "Equivalent to") is spelled and abbreviated the exact same way, so '
            + 'it never changes under translation. Confirmed on a real execution where it '
            + 'was wrongly reported as English-only. Never a finding. '
            + '"Aspartame" is an accepted term here too, per the team (2026-09-25) -- do not '
            + 'report it as English-only (the Spanish spelling "Aspartamo" is not required); '
            + 'confirmed on a real execution where "Aspartame" was wrongly reported as '
            + 'English-only in a [[PLACEHOLDER: SOP wording]]\'s own warning line ("Aspartame: Contiene '
            + 'fenilalanina..."). Never a finding. '
            + 'EVERY SPAN CARRIES A "kind" AND A "translatable" FLAG. Judge ONLY spans '
            + 'with translatable:true. A span marked translatable:false is an address, a '
            + 'registration number, a batch code, an AC reference, a barcode, a colour '
            + 'name, a dimension or the trade name -- identifiers and proper nouns that '
            + 'are SUPPOSED to look foreign. "India" and "LLP" in a manufacturer address '
            + 'are not language defects and must not be reported. '
            + 'Never a finding: product names, company names, INN drug names, units '
            + '(mg, ml), pharmacopoeia codes (BP, USP), registration numbers. '
            + 'Worked example of PASS 2 catching what PASS 1 alone misses: on a real '
            + 'execution (2026-09-24), the word "Johnson" was drafted in PASS 1 -- it is '
            + 'genuinely not Spanish vocabulary -- and reported with is_spanish_word:false. '
            + 'PASS 2 was skipped, even though the very sentence it came from read '
            + '"...sindrome de Stevens Johnson, necrolisis epidermica toxica..." -- plainly '
            + 'a medical eponym, the same class as "enfermedad de Parkinson" or "sindrome '
            + 'de Down". Had PASS 2 been done, "Johnson" would have been dropped there. '
            + 'This is why PASS 2 is mandatory and re-reads the FULL sentence, not the '
            + 'word alone -- a word failing PASS 1 is only a CANDIDATE, and PASS 2 is what '
            + 'decides whether it is really a translation gap or actually a name. '
            + 'Report ONLY words that appear verbatim in the spans given to you above. '
            + 'Anything under do_not_audit_this_context is background for recognising '
            + 'the product -- it is NOT artwork text and must never be quoted as a '
            + 'finding. A reported word that is not in the spans will be discarded.',
        },
        answer_shape: {
          pass_1_candidates: '[{ "text": "the exact word", "panel": "the panel it came '
                  + 'from", "why_not_spanish": "one sentence -- judged on the word alone" '
                  + '}] -- the words PASS 1 drafts, before PASS 2 has looked at any of '
                  + 'them. Each distinct word appears AT MOST ONCE -- never repeat a word, '
                  + 'even if it is printed many times. A word that exists in Spanish (even if '
                  + 'it looks like English, e.g. "tabletas", "recubiertas") is not a candidate. '
                  + 'Names, INN drug names and brands are not candidates either. HARD LIMIT: at '
                  + 'most 25 entries; if you reach 25, stop drafting and move on to PASS 2. An '
                  + 'empty list is the normal answer for a clean text.',
          pass_2_review: '[{ "text": "the same word", "full_sentence": "the complete '
                  + 'sentence it appears in, quoted from the span", "is_name_or_eponym": '
                  + 'true | false, "verdict": "keep" | "drop" }] -- ONE entry for EVERY '
                  + 'candidate in pass_1_candidates, in the same order, no exceptions. '
                  + 'is_name_or_eponym is true when the full sentence shows the word is '
                  + 'part of a personal name, brand, product name, or medical eponym; '
                  + 'when it is true, verdict MUST be "drop". A candidate with no matching '
                  + 'pass_2_review entry is treated as verdict "drop".',
          findings: '[{ "text": "the exact word", "panel": "the panel it came from", '
                  + '"is_spanish_word": false, '
                  + '"spanish_equivalent": "what it should read", "why": "one sentence" }] '
                  + '-- ONLY the words whose pass_2_review verdict was "keep". A word '
                  + 'here without a "keep" verdict in pass_2_review will be discarded.',
          checked_span_count: 'integer -- how many spans you actually read',
          note_on_is_spanish_word:
            'Set is_spanish_word to false ONLY if the word does not exist in Spanish. '
            + 'A finding where it is true or missing will be discarded, because this '
            + 'rule is about language and not about word choice.',
        },
      };
    },
  },
  {
    rule_id: '1-19',
    applies: (page) => page.header_text && page.header_text.length > 0,
    build(page) {
      return {
        question:
          'The tabular header on this artwork is expected to be in ENGLISH. Which of '
          + 'the header values below are NOT English?',
        artwork: { header_text: page.header_text, span_count: page.header_text.length },
        do_not_audit_this_context: {
          product_name_for_recognition_only: webhook.product_name || null,
        },
        reference: {
          note:
            'Only the header table is in scope -- the body of this artwork is Spanish '
            + 'by design and is not being judged here. Proper nouns, product names, '
            + 'component names, Pantone colour names, substrate names, dimensions and '
            + 'codes are NOT findings.',
        },
        answer_shape: {
          findings: '[{ "text": "the exact value", "english_equivalent": "what it should '
                  + 'read", "why": "one sentence" }]',
          checked_span_count: 'integer',
        },
      };
    },
  },
  {
    rule_id: '1-25',
    // Carton AND Insert (2026-09-17, per the team). SOP 3.4.1 governs both;
    // 3.4.2 adds a second, insert-only excipient set -- buildExcipientWarningTask
    // now sends the right one of "CI" vs "CI"+"I" per page.component_type. The
    // live query set still only routes s_no 1-25 to Carton/Sachet/Tube
    // (confirmed against execution #####), never to Insert, so this `applies`
    // predicate -- not the webhook's own query list -- is what puts this task
    // on Insert pages at all.
    //
    // Rewritten 2026-09-11 to a single call that does the whole chain --
    // match the excipient to a reference entry, then judge whether the
    // artwork conveys that entry's warning -- instead of a deterministic
    // name-matcher with an AI second opinion bolted on afterwards. The old
    // split made a wrong result hard to diagnose (was the regex wrong, the
    // alias list, or the AI's addendum?) and was still fragile exactly where
    // it mattered: excipient names are inconsistent enough (compound
    // ingredients, different grades, Spanish spelling variants) that
    // substring matching alone was never going to be reliable, so it makes
    // more sense for a single reasoning pass to do the matching AND the
    // "does the artwork say this, in whatever words" judgement together,
    // with the artwork text given to it directly rather than the answer of
    // a prior deterministic search.
    //
    // The agent still is not asked for a verdict -- see rows_1_25 in Parse
    // AI Audit. It reports which reference entry matches and whether the
    // required content appears; pass/fail is decided from those two facts
    // in code, same as every other AI-assisted rule here.
    applies: (page) => /carton|insert/i.test(String(page.component_type || '')),
    build(page, pages) {
      const rows = qqfExcipients();
      // A two-page Insert prints its composition/excipient section on only
      // ONE of the two pages -- confirmed 2026-09-18 against execution #####,
      // where the paraben warning sentence is on Insert Page 2 only. Grading
      // each Insert page against its own lines alone reported Insert Page 1 as
      // missing a warning that the SAME physical leaflet does carry, one page
      // over -- the exact two-page-component problem SIBLING_SPANS already
      // solves in Component Compliance; pagesByType() generalises that for
      // this AI branch, so the sibling Insert page's lines are merged in
      // before the agent searches, same reasoning as sibling text elsewhere.
      const isInsertPage = /insert/i.test(String(page.component_type || ''));
      const searchPage = isInsertPage
        ? {
            ...page,
            lines: page.lines.concat(
              pagesByType(pages, /insert/i)
                .filter((p) => p.page_key !== page.page_key)
                .flatMap((p) => p.lines),
            ),
          }
        : page;
      return buildExcipientWarningTask(searchPage, rows,
        'This check covers every excipient that carries a mandatory warning. (1-29, the '
        + 'preservative-specific version of this same question, was retired 2026-09-12 -- '
        + 'per the team, that check is no longer required.)');
    },
  },
  // 1-29 (preservative-specific version of the above) retired 2026-09-12, per
  // the team: no longer required, always not_applicable now (see
  // Component_Compliance_node.js). Removed from here too so no AI call is
  // spent on a rule that always reports the same fixed answer.
  {
    rule_id: '5-5',
    // Confirmed 2026-09-11 against a live execution (#####): 5-5 is a real,
    // numbered query, not the placeholder this was built against a day
    // earlier. It is NOT a carton-vs-insert cross-check -- re-read carefully,
    // the query compares EACH component (Outer/Mono/Inner Carton, Insert Page
    // 2 -- confirmed by the four rows the live webhook carries for this id)
    // independently against "the provided Pack Insert", which is the
    // reference PIL document (the same one 1-50 uses), not the artwork's own
    // printed Insert. The first version of this rule compared the carton
    // against the artwork's insert page instead, which is a different
    // question with a different reference -- rebuilt to match the query.
    applies: (page) =>
      /[[PLACEHOLDER: SOP wording]]|mono carton|inner carton|insert page 2/i.test(String(page.component_type || ''))
      && /polvo\s+(est[eé]ril\s+)?para\s+(inyecci[oó]n|reconstituci[oó]n|suspensi[oó]n)|dry\s+powder|powder\s+for\s+(injection|suspension|reconstitution)/i
        .test(String(webhook.dosage_form || '')),
    build(page) {
      const pil = pilReferenceText();
      if (!pil) return null; // "IF PIL Available" gated this branch off -- nothing to compare against.
      return {
        question:
          'This component is from a dry-powder-for-injection/infusion product. Does it contain '
          + 'COMPLETE reconstitution instructions -- diluent name(s), diluent concentration/'
          + 'strength, exact diluent quantity/volume, and any required further dilution or final '
          + 'volume -- and are they FULLY CONSISTENT with the Pack Insert (PIL) reference text '
          + 'given below? Compare strictly against the PIL; do not use outside knowledge of what '
          + 'reconstitution normally involves. List any specific detail that is missing or that '
          + 'differs from the PIL.'
          + (pil.sameLanguageAsArtwork
            ? ''
            + ' Note: the PIL reference is in ' + pil.languageLabel + ', a different language '
              + 'from this Spanish artwork, so compare by MEANING, not wording.'
            : ''),
        artwork: {
          component: page.component_type,
          body_text: page.lines.map((l) => ({ panel: l.panel, text: l.text })),
        },
        reference: {
          pil_text: pil.text,
          pil_language: pil.languageLabel,
        },
        answer_shape: {
          reconstitution_instructions_present: 'true | false',
          complete: 'true | false | null -- null if not present at all',
          consistent_with_pil: 'true | false | null -- null if not present, or PIL lacks enough detail to compare',
          differences: '[ "one short phrase per specific detail missing or inconsistent" ]',
          quote: 'the closest matching text on this component, or empty',
          why: 'one or two sentences',
        },
      };
    },
  },
  {
    rule_id: '1-52',
    // 2026-12-09 (owner): the English artwork is NOT used any more. The query now reads
    // "Is the Spanish text on the artwork complete, clear, and technically accurate on its
    // own ...", so this task sends the Spanish text of the component and nothing to compare
    // it with. Every non-insert component carries the query (the webhook has one row each
    // for Outer/Mono/Inner Carton, Foil, Label, Tube, Sachet -- no Insert row, per the
    // artwork owner: "insert does not have this query").
    //
    // The header table is NOT part of this text: it is English by design (rule 1-19) and
    // page.lines holds the body only, the same list rule 1-18 reads. Outlined (OCR) lines
    // are added so a statement printed as drawn letters still counts as printed.
    //
    // A CONTENT check only. Spacing, font, capitalisation and layout are graded by other
    // queries, and plain English words / misspellings by 1-18, so none of them is reported
    // here.
    applies: (page) => !/insert/i.test(String(page.component_type || '')),
    build(page) {
      const spanishText = page.lines.concat(page.outlined_lines || []).map((l) => ({ panel: l.panel, text: l.text }));
      if (!spanishText.length) return null;
      // Not every foil prints a third batch-coding line (Fecha Fab.), so its absence is not a gap.
      const isFoil = /foil/i.test(String(page.component_type || ''));
      return {
        question:
          'Judge the Spanish text below ON ITS OWN. There is no English text to compare it with, and none '
          + 'may be assumed or reconstructed. Is the Spanish text complete, clear and technically accurate -- '
          + 'covering the intended use, dosage or application instructions, warnings, storage conditions, '
          + 'composition details and other mandatory information that THIS component actually prints -- with '
          + 'no missing content, ambiguity, contradiction or error? Read it section by section and identify '
          + 'any omission, ambiguity, contradiction or error. '
          + 'WHAT COUNTS AS AN OMISSION: only content that is visibly incomplete on this artwork -- a sentence '
          + 'that stops half-way, a heading or label with nothing under it (for example "Lote No.:" or '
          + '"Conservar:" with no value), a quantity with no unit, a list that announces items and prints none. '
          + 'Do NOT report that a kind of information is absent merely because this component does not print '
          + 'it: a foil, label or sachet carries far less than a carton, and what each component must carry is '
          + 'graded by other queries. '
          + 'OUT OF SCOPE, graded elsewhere -- do not report: English-only words and plain misspellings (rule '
          + '1-18; mention one only if it makes the meaning unclear or wrong); spacing, font, capitalisation and '
          + 'layout; the header table, which is English by design and is not part of this text. '
          + 'Judge meaning as a Spanish-reading pharmacist would. Report a finding only when you can point to '
          + 'the exact Spanish text that is unclear, contradictory, inaccurate or incomplete; when unsure, do '
          + 'not report it. '
          + 'APPROVED FORMS, never findings: "Rep. Dom." is the SOP abbreviation for the Dominican Republic; '
          + '"Lote No.:", "Fecha Fab:" (an abbreviation of "Fecha de Fabricación") and "Vence:" are the standard '
          + 'batch-coding labels; "Excipientes c.s.p." (cantidad suficiente para) is the standard form. '
          + 'DOSAGE FORM NAMES: the SOP (1.4.2 Dosage Form Reference List and the composition legend table) fixes '
          + 'the Spanish name of each dosage form, so use it and do not report it as an error: '
          + 'Film Coated Tablets = "Tabletas recubiertas" (so "Cada tableta recubierta contiene:" is correct and complete), '
          + 'Uncoated Tablets = "Tabletas", Enteric Coated Tablets = "Tabletas recubiertas entéricas", '
          + 'Chewable Tablets = "Tabletas masticables", Hard Gelatin Capsules = "Cápsulas" ("Cada cápsula '
          + 'contiene:"), Soft Gelatin Capsule = "Cápsulas de gelatina blanda". '
          + 'LETTERING THAT IS NOT LIVE TEXT: entries whose panel is "drawn as shapes/picture (OCR)" are lettering '
          + 'printed as drawn shapes or a picture and read by OCR; the OCR can misread letters and drop accents, '
          + 'so never report a spelling or wording problem from such an entry. '
          + 'READING THE EXTRACTED TEXT: the text comes from a PDF read line by line. On a panel with two or '
          + 'more columns side by side, one extracted line can join the END of a line from one column to the '
          + 'START of a line from the next column, so a "line" can contain words of two unrelated statements '
          + '(for example a registration line such as "Honduras : HN-M-0000-0000" followed by an excipient '
          + 'name, or "[[PLACEHOLDER: SOP wording]]." followed by "obligatoria: [[PLACEHOLDER: SOP wording]],"). Such a joined '
          + 'fragment is an extraction artefact, NOT something the artwork says. Before you report any '
          + 'finding, reconstruct each statement as a reader would read it, one column at a time. Never report '
          + 'an ambiguity, contradiction or error that exists only because words from two different statements '
          + 'sit next to each other in one extracted line.'
          + (isFoil
            ? ' THIS COMPONENT IS A FOIL: its batch-coding / stereo print box is NOT required to include a '
              + 'Fecha Fab. line -- not every foil prints one. Do not report its absence.'
            : ''),
        artwork: {
          component: page.component_type,
          spanish_text: spanishText,
        },
        answer_shape: {
          findings:
            '[{ "spanish_panel": "the Spanish panel this was found on", '
            + '"issue": "omission | ambiguity | contradiction | error", '
            + '"spanish_text": "the exact Spanish text in question", '
            + '"changes_meaning": "true | false -- true ONLY if a Spanish reader could be unable to understand, '
            + 'or understand something wrong (dose, route, warning, storage, composition, quantity, a cut-off or '
            + 'empty statement). false if it is only wording, an approved form listed above, or something out of '
            + 'scope; do not list those at all", '
            + '"why": "one sentence naming the specific problem" }]',
          complete_and_accurate: 'true | false -- true ONLY if findings is empty',
        },
      };
    },
  },
  {
    rule_id: '6-4',
    // Rewritten 2026-09-12, per the artwork owner: the query itself still
    // asks for character-for-character matching against the fixed SOP
    // template, but that is too strict for real compliant artwork -- same
    // reasoning as the 1-25/1-29 rewrite. AI judges whether the SOP's fixed
    // reconstitution/diluent legend CONTENT is conveyed, not whether it is
    // typed identically. 5-4 (same underlying deterministic function,
    // different dosage form) is untouched -- only 6-4 moves.
    //
    // Gated on dosage form explicitly (ruleAppliesToThisDosageForm) -- unlike
    // 1-18/1-19/1-23, which really are universal, 6-4 is Oral Suspension
    // only, and queryFor() alone does not filter by dosage form (see that
    // function's note).
    // Disabled 2026-09-29: 6-4 is now graded natively in Component Compliance
    // (reconstitution information on the packs of powders for oral
    // suspension/solution -- see checkReconstitutionContent). This AI task's
    // result REPLACED the native one in the report and enforced the old
    // injectable "Forma de preparación / ...para inyección" wording.
    applies: () => false,
    build(page) {
      return {
        question:
          'This component should carry two things. (a) A reconstitution-reference statement: '
          + 'does the artwork convey the instruction to see the attached insert for the method '
          + 'of preparation? The SOP\'s fixed wording is given as reference below, but judge '
          + 'whether the artwork says the SAME thing -- accents, spacing and minor rewording '
          + 'are not defects. (b) A diluent-reference statement following the template given '
          + 'below: judge whether the artwork states a quantity, the substance/molecule name, '
          + 'a volume, a diluent name and a percentage, in that structure -- not whether it '
          + 'matches the template text character for character.',
        artwork: {
          component: page.component_type,
          body_text: page.lines.map((l) => ({ panel: l.panel, text: l.text })),
        },
        reference: {
          reconstitution_reference: '[[PLACEHOLDER: SOP wording]]',
          diluent_template:
            'Debe disolverse "x" g de "molecule" en "volume" ml de "diluent name" para '
            + 'inyección al "y" %.',
        },
        answer_shape: {
          reconstitution_reference_present: 'true | false',
          reconstitution_quote: 'the closest matching text on this component, or empty',
          diluent_template_followed: 'true | false',
          diluent_quote: 'the closest matching text on this component, or empty',
          why: 'one or two sentences',
        },
      };
    },
  },
  {
    rule_id: '1-23',
    // Every component that carries a route statement.
    applies: () => true,
    build(page) {
      const routes = routesOnArtwork(page.lines);
      const route = routes[0];
      if (!route) return null;
      const inTable = routeInSopTable(route.text);
      // Any OTHER distinct occurrence on this same page/component -- e.g. the
      // Composition box's labelled "[[PLACEHOLDER: SOP wording]] ..." line AND a
      // separate, unlabelled "Para uso ..." phrase near the trade name/
      // strength, above the blue portion (confirmed both can appear on one
      // [[PLACEHOLDER: SOP wording]], 2026-10-01). Added here so the facts for BOTH are
      // available to whatever consumes this task's output; the primary
      // route_as_printed/route_panel/full_line fields above are left exactly
      // as they were (first occurrence only) so any existing reader of this
      // output keeps working unchanged. A reader that does not yet know about
      // additional_routes_on_artwork will simply keep grading the one it
      // already graded -- it will NOT automatically start grading the second
      // occurrence from this change alone; that requires updating that
      // reader to also walk this array, which is outside this file (see
      // repo-wide note on "Parse AI Audit" elsewhere).
      const additional = routes.slice(1).map((r) => ({
        route_as_printed: r.text,
        route_panel: r.panel,
        full_line: r.line,
        route_found_in_sop_table: (routeInSopTable(r.text) || {}).es || null,
      }));
      return {
        question:
          'Is the route of administration printed on this artwork consistent with the '
          + 'product it is for? Decide it in this order, and answer each part '
          + 'separately.'
          + (additional.length
            ? ' This artwork prints the route of administration more than once -- answer '
              + 'for route_as_printed below, then separately for EACH entry in '
              + 'additional_routes_on_artwork, in the same order, one answer per entry.'
            : ''),
        artwork: {
          route_as_printed: route.text,
          route_panel: route.panel,
          full_line: route.line,
          additional_routes_on_artwork: additional,
        },
        record: {
          product_name: webhook.product_name || null,
          dosage_form: webhook.dosage_form || null,
          generic_name: webhook.generic_name || null,
          strength: webhook.strength || null,
        },
        reference: {
          sop_route_table: SOP_ROUTES,
          route_found_in_sop_table: inTable ? inTable.es : null,
          note:
            'Membership of the SOP 3.3 table has already been decided by code and is '
            + 'given above (also precomputed, per entry, inside '
            + 'additional_routes_on_artwork) -- do not re-decide it. Judge the parts that '
            + 'need knowledge: whether the product name and the dosage form describe the '
            + 'same product, and whether that dosage form is normally given by this route '
            + '-- for route_as_printed, and again for each additional occurrence, if any.',
        },
        // What the agent must fill in. Booleans, not verdicts.
        answer_shape: {
          product_matches_dosage_form: 'true | false | unknown',
          product_matches_dosage_form_reason: 'one sentence',
          dosage_form_implies_route: 'true | false | unknown -- TRUE when the printed route is one this dosage form is normally given by. A dosage form that can be given by several routes (an injection can be IV, IM or SC) is still TRUE when the printed route is one of them; answer FALSE only when the printed route is NOT a normal route for this dosage form at all',
          dosage_form_implies_route_reason: 'one sentence',
          expected_route_for_this_dosage_form: 'the SPANISH entry (the "es" value, exactly as in sop_route_table, e.g. "Para uso I.V.") you would expect for this dosage form; the printed artwork is Spanish, never answer with the English "en" text; or null',
          contradiction: 'true | false',
          contradiction_reason: 'one sentence, empty when false',
          additional_route_answers: additional.length
            ? '[{ "route_as_printed": "copied from the matching entry in '
              + 'additional_routes_on_artwork", "product_matches_dosage_form": true | false | '
              + 'unknown, "dosage_form_implies_route": true | false | unknown, '
              + '"contradiction": true | false, "contradiction_reason": "one sentence, empty '
              + 'when false" }] -- one entry per item in additional_routes_on_artwork, same '
              + 'order, same questions as above'
            : '[] -- this component has only one route occurrence, so nothing goes here',
        },
      };
    },
  },
];

// ── build the page list ────────────────────────────────────────────────────
// Built in its own pass, separately from the tasks, so a rule that needs a
// SIBLING component (query 7's carton-vs-insert check, 1-29's carton-vs-
// insert cross-check) can look one up by component type instead of only ever
// seeing the one page it was handed. auditInsert() in the compliance node
// solved the same problem for its own two-page insert with SIBLING_SPANS;
// this generalises it to any pair of components, for the AI branch.
const pages = [];
const unreadable = [];
for (const key of Object.keys(rec)) {
  const entry = rec[key];
  if (!entry || !entry.artwork) continue;
  const header = entry.header;
  const ctPair = header && findPair(header.pairs, 'component_type');
  const componentType = ctPair && ctPair.value ? squash(ctPair.value.text) : null;
  const page = {
    page_key: key,
    page_number: entry.artwork.page_number || null,
    component_type: componentType,
    lines: linesOf(entry.artwork),
    // Lettering drawn as shapes or a picture (not live text), read by OCR in the extractor: kept SEPARATE from `lines` so the
    // language checks never see OCR misreadings; only the translation comparison (1-52) gets it, to tell "printed, but not as
    // text" from "missing" (AC0000: VENTA BAJO PRESCRIPCION MEDICA drawn as shapes, reported as an omission).
    outlined_lines: ((meta[key] && meta[key].outlined_text_regions) || [])
      .filter((r) => r && r.ocr_text && /[A-Za-z]{3}/.test(String(r.ocr_text)))
      .map((r) => ({ panel: 'drawn as shapes/picture (OCR)', text: squash(r.ocr_text), kind: 'outlined_text', translatable: false })),
    header_text: headerTextOf(entry),
  };
  // A component whose header table is live text but whose body is not: the
  // copy was converted to outlines or placed as a picture, so there are zero
  // text elements below the header. There is literally nothing for the agent
  // to read, and sending it an empty span list is worse than useless -- it
  // costs a call and invites the model to invent findings from the product
  // name, which is exactly the hallucination we spent four rounds closing.
  // The component node already reports these pages as REJECTED / not_checked.
  if (componentType && !page.lines.length) {
    unreadable.push(componentType + ' (page ' + page.page_number + ')');
    continue;
  }
  pages.push(page);
}

// All pages whose component type matches, e.g. pagesByType(pages, /insert/i)
// for every Insert page (a two-page insert is two pages, both returned).
function pagesByType(allPages, re) {
  return allPages.filter((p) => re.test(String(p.component_type || '')));
}

// ── build the task list ────────────────────────────────────────────────────
const tasks = [];
for (const page of pages) {
  for (const rule of AI_RULES) {
    if (!rule.applies(page, pages)) continue;
    const built = rule.build(page, pages);
    if (!built) continue;
    // A rule with no live query yet (rule.rule_id starting with a letter, not
    // a digit) is audited ahead of the webhook carrying its number -- see the
    // note on query 7 below. Every numbered rule still requires one, so an id
    // typo or a query the webhook does not carry silently drops the task
    // rather than sending the agent a task with no query to show it.
    const pendingId = !/^\d/.test(rule.rule_id);
    const query_text = pendingId ? null : queryFor(rule.rule_id, page.component_type);
    if (!pendingId && !query_text) continue; // no live query targets this component
    tasks.push({
      json: {
        task_index: tasks.length,
        rule_id: rule.rule_id,
        page_key: page.page_key,
        page_number: page.page_number,
        component_type: page.component_type,
        query_text,
        ...built,
      },
    });
  }
}

// Always emit ONE item, never zero. An empty output makes the agent node skip,
// "Parse AI Audit" then never runs, and the report cannot tell "nothing to
// audit" from "the branch broke" -- the same silent-gap problem the 1-50 rows
// had. It also starves the merge that triggers the report, so the run would
// produce no PDF at all, which is the opposite of what an unreadable artwork
// needs.
//
// The item carries nothing to judge and says so in the first line, so the
// agent replies with an empty findings list instead of auditing anything. That
// is one trivial call rather than one call per unreadable component -- for
// Furosemide ##### (four components, all outlined) it is 1 instead of ~8.
if (!tasks.length)
  return [{
    json: {
      task_index: 0,
      rule_id: null,
      no_tasks: true,
      nothing_to_audit: true,
      unreadable_components: unreadable,
      instruction_to_agent:
        'DO NOTHING. There is no artwork text in this item. Reply with exactly '
        + '{"findings": [], "checked_span_count": 0} and no other output.',
      answer_shape: { findings: [], checked_span_count: 0 },
      reason: unreadable.length
        ? 'Nothing on this artwork could be read, so there was nothing to send for '
          + 'review. The copy on ' + unreadable.join(', ') + ' is not text -- it has '
          + 'been converted to outlines or placed as an image -- so no words, fonts or '
          + 'sizes exist to extract. The AI review was skipped deliberately rather than '
          + 'run against empty input, which would only invite invented findings. See the '
          + 'components themselves, which are reported as REJECTED FOR REVIEW.'
        : 'No AI-assisted rule applied to any page of this artwork: either no live query '
          + 'targets these components, or the values those rules read (e.g. a route of '
          + 'administration statement) are not printed on any of them.',
    },
  }];

// ============================ SOP OVERRIDES 2026-10-05 ============================
// REPLACES the original last line of this node:  return tasks;
//   (a) "Rep.Dom." -> "Rep. Dom." (approved SOP form, one space)
//   (c) accent rule appended to every question (brand/trade name excluded)
const __sopTasks = (function applySopPromptOverrides2026_10_05(list) {
  const ACCENT_RULE =
    "\n\nACCENT RULE (approved 2026-10-05): accent-only differences (for example " +
    "\"Composicion\" vs \"Composición\", \"Codigo\" vs \"Código\", \"carton\" vs \"cartón\") " +
    "are NOT defects and must not be reported -- EXCEPT in the brand name and the trade " +
    "name (e.g. \"ALBENDAZOL ExamplePharma 400 mg Tabletas masticables\"), where accents must " +
    "match exactly.";

  function fixRepDom(v) {
    if (typeof v === "string") return v.replace(/Rep\.Dom\./g, "Rep. Dom.");
    if (Array.isArray(v)) return v.map(fixRepDom);
    if (v && typeof v === "object") {
      const o = {};
      for (const [k, x] of Object.entries(v)) o[k] = k === "artwork" ? x : fixRepDom(x);
      return o;
    }
    return v;
  }

  return list.map((it) => {
    const j = fixRepDom(JSON.parse(JSON.stringify(it.json || {})));
    if (typeof j.question === "string" && j.question.indexOf("ACCENT RULE (approved 2026-10-05)") < 0)
      j.question += ACCENT_RULE;
    return { json: j, pairedItem: it.pairedItem };
  });
})(tasks);

return __sopTasks;
