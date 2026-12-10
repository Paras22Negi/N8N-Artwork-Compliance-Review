// n8n Code node: "Header Compliance (spec-driven)"
// Header Compliance Check -- SPEC-DRIVEN.
//
// Reports each page against the webhook art_queries that touch the tabular
// header: 1-8, 1-13, 1-14, 1-19, 1-43, 1-48. Each result carries the query's
// own text, what was found in the artwork, the verdict, and every individual
// constraint that failed (a query can fail on several at once -- 1-13 has 7).
//
// Every THRESHOLD is read from the live query text, never held here, so
// correcting a query takes effect with no change to this node.

// No copies of the query text live here either. Each result quotes the text
// that was actually delivered in body.art_queries for THAT rule and component,
// so the report can never show one wording while the check applied another.
let LIVE_QUERY_TEXT = {};

// ── Live spec parsing ──────────────────────────────────────────────────────
// A threshold that cannot be parsed yields spec_unavailable and the constraint
// is SKIPPED, never replaced by a default: a stale default would make a query
// edit look applied while the old value was still in force.
//
// Written as PLAIN regex literals, never template strings. Inside a template
// literal a backslash-s or backslash-d is consumed as a string escape, so
// `row\s*count` silently becomes "rowscount" -- every threshold then reads as
// unparseable while the source still looks correct. This bit once already.
const SPEC_PATTERNS = {
  row_count:     /row\s*count\s*(?:≠|!=|<>|is\s+not|not|must\s+be)\s*(\d+)/i,
  column_count:  /column\s*count\s*(?:≠|!=|<>|is\s+not|not|must\s+be)\s*(\d+)/i,
  header_size:   /header\s*size\s*(?:≠|!=|<>|is\s+not|not)?\s*([\d.]+)\s*mm\s*[×x*]\s*([\d.]+)\s*mm/i,
  border_pt:     /border\s*\/?\s*stroke\s*weight\s*(?:≠|!=|<>|is\s+not|not|must\s+be)\s*([\d.]+)\s*pt/i,
  font_name:     /font\s*(?:≠|!=|<>|is\s+not|not|must\s+be)\s*([A-Za-z][A-Za-z0-9 -]*)/i,
  font_size_pt:  /font\s*size\s*(?:≠|!=|<>|is\s+not|not|must\s+be)\s*([\d.]+)\s*pt/i,
  cell_font_pt:  /any\s+cell[^.]*?not\s+([\d.]+)\s*pt/i,
  centre_tol_mm: /horizontal\s+center\s+offset\s+exceeds\s*±?\s*([\d.]+)\s*mm/i,
};

function parseSpec(queryText) {
  const text = (queryText || '').replace(/\s+/g, ' ');
  const spec = {};
  for (const [key, re] of Object.entries(SPEC_PATTERNS)) {
    const m = text.match(re);
    if (!m) continue;
    if (key === 'header_size') {
      spec.header_width_mm = parseFloat(m[1]);
      spec.header_height_mm = parseFloat(m[2]);
    } else if (key === 'font_name') {
      spec.font_name = m[1].trim();
    } else {
      spec[key] = parseFloat(m[1]);
    }
  }
  // Row count corrected 6 -> 7 (2026-09-15), per the artwork owner's own
  // reference (a redesigned tabular header adding a row, shown across Mono
  // Carton / Foil / Insert in "header new.pdf"). Query 1-13's live text still
  // reads "row count ≠ 6" as of execution ##### -- the Zoho query record has
  // not been updated to match -- so this corrects the STALE parsed value the
  // same way PANTONE_HEX corrects a stale Black C reading, rather than waiting
  // on a query edit that has not landed yet. Remove this once 1-13's own text
  // says 7.
  if (spec.row_count === 6) spec.row_count = 7;
  return spec;
}

// Query rows name components in their own vocabulary; the header names them in
// its. Map ours onto theirs so the right rules are selected per page.
const COMPONENT_ALIASES = {
  '[[PLACEHOLDER: SOP wording]]': ['[[PLACEHOLDER: SOP wording]]'], 'inner carton': ['inner carton'],
  'mono carton': ['mono carton', '[[PLACEHOLDER: SOP wording]]'],
  '[[PLACEHOLDER: SOP wording]]': ['label'], 'label': ['label'],
  'foil': ['foil'], 'alst foil': ['foil'], 'tube': ['tube'], 'sachet': ['sachet'],
  'insert': ['insert page1', 'insert page 2', 'insert'],
};

function liveQueriesFor(allQueries, componentType) {
  const key = (componentType || '').toLowerCase().trim();
  let aliases = COMPONENT_ALIASES[key];
  if (!aliases) {
    aliases = Object.entries(COMPONENT_ALIASES)
      .filter(([k]) => key.includes(k)).flatMap(([, v]) => v);
  }
  const byRule = new Map();
  if (!aliases.length) return byRule;
  for (const q of (allQueries || [])) {
    const comp = String(q.component || '').toLowerCase().trim();
    if (!aliases.some(a => comp === a || comp.startsWith(a))) continue;
    if (!byRule.has(q.s_no)) byRule.set(q.s_no, q);
  }
  return byRule;
}

function norm(text) {
  return (text || '').toLowerCase().replace(/\s*±\s*/g, '±').replace(/\s*%/g, '%').replace(/\s+/g, ' ').trim();
}

// Say EXACTLY what differs, in words a reviewer can act on without hunting.
//
// "Differs in case+spacing/hyphenation" told someone that something was wrong
// somewhere in a 33-character string -- which is barely better than not saying
// anything. The point of the report is that a reader with no prior knowledge
// can see the defect and go fix it, so the difference is described down to the
// characters:
//
//   artwork "LORATADINE ExamplePharma 10 mg Tablets"
//   record  "Loratadine ExamplePharma 10mg Tablets"
//   ->  'artwork has "LORATADINE" where the reference has "Loratadine"'
//       'artwork has an extra space between "10" and "mg"'
//
// Word-level alignment, because that is the unit a human reads. Runs of
// whitespace are collapsed first: a line break inside a header cell is an
// extraction artefact, not artwork content.
function describeDifference(found, expected) {
  const wsFold = t => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
  const A = wsFold(found), B = wsFold(expected);
  if (A === B) return [];

  // Hyphens are treated as word separators for ALIGNMENT only, so
  // "Alu-PVC Blister" and "Alu PVC Blister" line up word for word instead of
  // sliding out of step and reporting three bogus differences. The original
  // spelling is kept for what gets printed.
  const split = t => t.replace(/[-\u2010-\u2015]/g, ' $& ').replace(/\s+/g, ' ').trim().split(' ');
  const aw = split(A), bw = split(B);
  const isSep = w => /^[-\u2010-\u2015]$/.test(w);

  // Where two same-length values differ, say WHICH characters -- a 13-digit
  // barcode reported as one long string against another is unreadable, but
  // "digits 11-13 read 096 where the reference has 069" is actionable.
  const charDetail = (a, b) => {
    if (a.length !== b.length || a.length < 4) return null;
    const at = [];
    for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) at.push(k);
    if (!at.length || at.length > Math.ceil(a.length / 2)) return null;
    const from = at[0] + 1, to = at[at.length - 1] + 1;
    const span = from === to ? 'character ' + from : 'characters ' + from + '-' + to;
    return span + ': artwork has ' + JSON.stringify(a.slice(at[0], at[at.length - 1] + 1))
         + ' where the reference has ' + JSON.stringify(b.slice(at[0], at[at.length - 1] + 1));
  };

  const notes = [];
  let i = 0, j = 0, guard = 0;
  while ((i < aw.length || j < bw.length) && guard++ < 400) {
    const a = aw[i], b = bw[j];
    if (a === undefined) {
      const rest = bw.slice(j).filter(w => !isSep(w)).join(' ');
      if (rest) notes.push('the artwork is missing ' + JSON.stringify(rest));
      break;
    }
    if (b === undefined) {
      const rest = aw.slice(i).filter(w => !isSep(w)).join(' ');
      if (rest) notes.push('the artwork has extra text ' + JSON.stringify(rest));
      break;
    }
    if (a === b) { i++; j++; continue; }
    // A separator present on one side only is pure hyphenation.
    if (isSep(a) && !isSep(b)) {
      notes.push('artwork has a hyphen between ' + JSON.stringify(aw[i - 1] || '')
                 + ' and ' + JSON.stringify(aw[i + 1] || '') + ' that the record does not');
      i++; continue;
    }
    if (isSep(b) && !isSep(a)) {
      notes.push('artwork is missing the hyphen between ' + JSON.stringify(bw[j - 1] || '')
                 + ' and ' + JSON.stringify(bw[j + 1] || ''));
      j++; continue;
    }
    if (a.toLowerCase() === b.toLowerCase()) {
      notes.push('artwork has ' + JSON.stringify(a) + ' where the reference has ' + JSON.stringify(b));
      i++; j++; continue;
    }

    // Try joining a RUN of artwork words to make one record word -- an extra
    // space, or several. "± 2 GSM" against "±2GSM" needs three.
    let joined = null;
    for (let n = 2; n <= 4 && i + n <= aw.length; n++) {
      const run = aw.slice(i, i + n);
      if (run.join('').toLowerCase() !== b.toLowerCase()) continue;
      joined = { n, run };
      break;
    }
    if (joined) {
      const parts = joined.run.filter(w => !isSep(w));
      notes.push('artwork has extra space' + (joined.n > 2 ? 's' : '') + ' inside '
                 + JSON.stringify(b) + ' -- written as ' + JSON.stringify(joined.run.join(' ')));
      if (parts.join('') !== b && parts.join('').toLowerCase() === b.toLowerCase())
        notes.push('and its capitalisation differs there');
      i += joined.n; j++; continue;
    }
    // Try the reverse: one artwork word covering a run of record words.
    let covered = null;
    for (let n = 2; n <= 4 && j + n <= bw.length; n++) {
      const run = bw.slice(j, j + n);
      if (a.toLowerCase() !== run.join('').toLowerCase()) continue;
      covered = { n, run };
      break;
    }
    if (covered) {
      notes.push('artwork is missing the space' + (covered.n > 2 ? 's' : '') + ' inside '
                 + JSON.stringify(covered.run.join(' ')) + ' -- written as ' + JSON.stringify(a));
      i++; j += covered.n; continue;
    }

    const detail = charDetail(a, b);
    notes.push(detail
      ? JSON.stringify(a) + ' differs from the record at ' + detail
      : 'artwork has ' + JSON.stringify(a) + ' where the reference has ' + JSON.stringify(b));
    i++; j++;
  }
  return notes;
}

// Compare a header cell against its reference. A value that is not identical
// is a DISCREPANCY and fails -- deciding that a difference is "only cosmetic"
// is the reviewer's call, not this node's.
//
// This deliberately does NOT use norm() for the equality test. norm()
// lowercases, which made case differences invisible: "loratadine ExamplePharma"
// would have passed against "Loratadine ExamplePharma". On pharmaceutical artwork
// case is compliance-relevant, so it is compared and reported like anything
// else. Whitespace RUNS are still collapsed, because a line break inside a
// header cell is an extraction artefact.
function compareCellValue(found, expected) {
  const ws = t => String(t == null ? '' : t)
    .replace(/\s*\u00b1\s*/g, '\u00b1').replace(/\s*%/g, '%')
    .replace(/\s+/g, ' ').trim();
  const a = ws(found), b = ws(expected);
  if (a === b) return { equal: true, difference_kind: null, difference: null, differences: [] };

  const fold = t => t
    .replace(/[-\u2010-\u2015]/g, ' ')
    .replace(/(\d)\s+(?=[a-zA-Z%])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  // Tightest classification first. Testing the loose case+spacing condition
  // before the strict spacing-only one mislabels a pure spacing difference as
  // involving case, sending a reviewer after a capital that is not there.
  let kind;
  if (fold(a) === fold(b))                                  kind = 'spacing/hyphenation';
  else if (a.toLowerCase() === b.toLowerCase())             kind = 'case';
  else if (fold(a.toLowerCase()) === fold(b.toLowerCase())) kind = 'case+spacing/hyphenation';
  else                                                      kind = 'value';

  const differences = describeDifference(found, expected);
  return {
    equal: false,
    difference_kind: kind,
    differences,
    // The sentence a reader sees: the precise findings, not the category name.
    difference: differences.length
      ? differences.join('; ') + '.'
      : 'artwork ' + JSON.stringify(String(found).trim())
        + ' does not match the record ' + JSON.stringify(String(expected).trim()) + '.',
  };
}

function findPair(pairs, canonical) {
  return (pairs || []).find(p => p.canonical === canonical) || null;
}

function allSpansOf(headerReconstructed) {
  const out = [];
  for (const p of headerReconstructed.pairs || []) {
    for (const side of ['label', 'value']) {
      if (p[side]) for (const s of p[side].spans) out.push({ ...s, canonical: p.canonical, side });
    }
  }
  return out;
}

function makeResult(rule_id, found, failed, extra) {
  return { rule_id, query_text: LIVE_QUERY_TEXT[rule_id] || null, found, verdict: failed.length ? 'fail' : 'pass', failed_constraints: failed, ...(extra || {}) };
}

// ── 1-8: every header cell must be the query's stated size ─────────────────
function check1_8(hr, spec) {
  const spans = allSpansOf(hr);
  const target = spec && spec.cell_font_pt;

  // Every cell, with its measured size -- the query asks for "the font size of
  // every cell", so every cell is reported whether it passes or not.
  const found = {
    required_font_size_pt: typeof target === 'number' ? target : null,
    cells_examined: spans.length,
    cells: spans.map(sp => ({
      cell: sp.canonical + ' (' + sp.side + ')',
      text: sp.text,
      font_size_pt: sp.font_size_pt,
      matches_required: typeof target === 'number'
        ? Math.abs(sp.font_size_pt - target) <= 0.05 : null,
    })),
  };

  if (typeof target !== 'number') {
    return makeResult('1-8', found, [], {
      verdict: 'spec_unavailable',
      note: 'No cell font size could be read from the query text, so the sizes above are reported '
          + 'without being graded rather than checked against a stale default.',
    });
  }

  // ONE CONSTRAINT PER CELL. Previously this rule emitted only the failures,
  // so the report fell back to a single synthetic row ("all constraints of this
  // rule were satisfied") with the whole found blob flattened into it -- the
  // required value showed as a dash and the measured sizes were invisible.
  // A rule that says "extract the font size of every cell" has to show every
  // cell's size next to the size that was required.
  const r = constraintRecorder();
  for (const sp of spans) {
    r.check(sp.canonical + ' (' + sp.side + '): font size',
            target + ' pt',
            sp.font_size_pt == null ? null : sp.font_size_pt + ' pt',
            sp.font_size_pt != null && Math.abs(sp.font_size_pt - target) <= 0.05);
  }
  const out = withConstraints('1-8', found, r, { spec_used: { font_size_pt: target } });
  out.note = (out.note ? out.note + ' ' : '')
    + spans.length + ' header cell(s) examined; every one is listed above with its measured size.';
  return out;
}

// ── 1-13: composite header structure spec ──────────────────────────────────
// Tolerances absorb drawing/measurement noise ONLY. Every threshold itself
// comes from the query text -- nothing here decides what the spec is.
const SIZE_TOL_MM = 1.0;
const STROKE_TOL_PT = 0.05;

// A rule with several constraints must report ALL of them, not only the ones
// that failed. 1-13 checks seven properties; showing two failures and hiding
// the five that passed left a reviewer unable to tell whether the others were
// checked, skipped, or simply not implemented -- so a "fail" looked like a
// two-property rule instead of five-of-seven correct.
//
// Every constraint is recorded with its own verdict. failed_constraints stays
// as it was so nothing downstream breaks; `constraints` is the full picture.
function constraintRecorder() {
  const all = [];
  const failed = [];
  return {
    all,
    failed,
    // spec === undefined means the threshold was not readable in the query, so
    // the constraint is SKIPPED and says so, rather than passing by omission.
    check(name, spec, measured, ok) {
      if (spec === undefined || spec === null || spec === '') {
        all.push({ constraint: name, spec: null, measured,
                   verdict: 'spec_unavailable',
                   note: 'No threshold for this property was readable in the query text.' });
        return;
      }
      const entry = { constraint: name, spec, measured, verdict: ok ? 'pass' : 'fail' };
      all.push(entry);
      if (!ok) failed.push({ constraint: name, spec, found: measured });
    },
    // Measured, reported, but deliberately NOT graded: the requirement is real
    // and the number is known, yet neither the query nor the SOP states a
    // tolerance. Inventing one is how 19 of 23 logo margins came to "fail" by a
    // uniform ~1 mm. The reviewer is being asked to look, not told it is wrong.
    review(name, why, measured) {
      all.push({ constraint: name, spec: null, measured,
                 verdict: 'needs_review', note: why });
    },
    // Expected value KNOWN, artwork value ABSENT. Distinct from skip(), which
    // is for "could not be measured": here the reference is in hand and it is
    // the artwork that has nothing to show. Reporting it through check() with an
    // undefined spec blanked the Required column and printed "no threshold was
    // readable in the query text", which described neither the reference nor
    // the problem.
    missing(name, spec, why, measuredLabel) {
      all.push({ constraint: name, spec,
                 measured: measuredLabel || 'not found on the artwork',
                 verdict: 'not_checked', note: why });
    },
    // Could not be measured at all, and says why. Never silently absent.
    skip(name, why) {
      all.push({ constraint: name, spec: null, measured: null,
                 verdict: 'not_checked', note: why });
    },
  };
}

// Shared shape for a multi-constraint result, so 1-13/1-14/1-43/1-48 all
// report their passed constraints the same way and the report can render one
// table for any of them.
function withConstraints(id, found, r, extra) {
  const skipped = r.all.filter(c => c.verdict === 'spec_unavailable').map(c => c.constraint);
  const base = makeResult(id, found, r.failed, extra);
  base.constraints = r.all;

  // Every verdict counted, so the numbers always add up to `of`. The old
  // summary tallied only pass / fail / spec_unavailable, which meant a
  // needs_review or not_checked constraint vanished from the count while the
  // rule still read as a clean pass -- work reported as done that was not.
  const tally = {};
  for (const c of r.all) tally[c.verdict] = (tally[c.verdict] || 0) + 1;
  base.constraint_summary = {
    passed: tally.pass || 0,
    failed: r.failed.length,
    needs_review: tally.needs_review || 0,
    not_checked: (tally.not_checked || 0) + skipped.length,
    of: r.all.length,
  };

  // A rule holding an ungraded constraint must not read as a clean pass. It is
  // not a defect either -- see constraintRecorder.review().
  if (base.verdict === 'pass' && (tally.needs_review || tally.not_checked)) {
    base.verdict = 'needs_review';
    const names = r.all.filter(c => c.verdict === 'needs_review' || c.verdict === 'not_checked')
      .map(c => c.constraint);
    base.note = (base.note ? base.note + ' ' : '')
      + 'Everything measurable here passed, but ' + names.length + ' constraint(s) could not be graded: '
      + names.join('; ') + '.';
  }

  if (skipped.length) base.spec_unavailable = skipped;
  return base;
}

// Names WHERE each off-spec border is, so the reviewer does not have to hunt for "the 0.57 one".
// Rect-drawn header: one weight per cell outline (all four sides), so the answer is the cell, its
// row/column, and what sits above / below / left / right of it. Line-drawn header: each ruled line
// is named by the cell edges it forms (e.g. "bottom edge of X / top edge of Y").
// Returns [] when the extractor did not send per-cell / per-line strokes (older extractor).
function describeOffSpecBorders(hr, specPt) {
  const out = [];
  const bad = w => typeof w === 'number' && Math.abs(w - specPt) > STROKE_TOL_PT;
  const cells = hr.cells_mm || [];
  const near = (a, b, t) => Math.abs(a - b) <= (t == null ? 0.6 : t);
  const r1 = v => Math.round(v * 10) / 10;
  // name of the header cell: the label/value pair whose drawn cell is this one
  const nameOf = c => {
    for (const p of hr.pairs || []) {
      for (const side of ['label', 'value']) {
        const b = p[side] && p[side].cell_bbox_mm;
        if (b && near(b[0], c[0]) && near(b[1], c[1]) && near(b[2], c[2]) && near(b[3], c[3]))
          return (p[side].text ? '"' + String(p[side].text).replace(/\s+/g, ' ').slice(0, 40) + '"' : p.canonical) + ' (' + p.canonical + ' ' + side + ')';
      }
    }
    return 'an empty cell';
  };
  const dedupe = vals => {
    const s = vals.slice().sort((a, b) => a - b), o = [];
    for (const v of s) if (!o.length || v - o[o.length - 1] > 1.5) o.push(v);
    return o;
  };
  const xEdges = dedupe(cells.flatMap(c => [c[0], c[2]]));
  const yEdges = dedupe(cells.flatMap(c => [c[1], c[3]]));
  const idx = (edges, v) => { let b = 0; edges.forEach((e, i) => { if (Math.abs(e - v) < Math.abs(edges[b] - v)) b = i; }); return b; };
  const span = (edges, a, b) => { const i = idx(edges, a) + 1, j = idx(edges, b); return j > i ? i + '–' + j : String(i); };
  const where = c => 'row ' + span(yEdges, c[1], c[3]) + ', column ' + span(xEdges, c[0], c[2])
    + ' (x ' + r1(c[0]) + '–' + r1(c[2]) + ' mm, y ' + r1(c[1]) + '–' + r1(c[3]) + ' mm from the page top-left)';
  const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0) > 1;
  const nbr = (c, dir) => {
    const hit = cells.find(o => o !== c && (
      dir === 'above' ? near(o[3], c[1]) && overlap(o[0], o[2], c[0], c[2])
      : dir === 'below' ? near(o[1], c[3]) && overlap(o[0], o[2], c[0], c[2])
      : dir === 'left' ? near(o[2], c[0]) && overlap(o[1], o[3], c[1], c[3])
      : near(o[0], c[2]) && overlap(o[1], o[3], c[1], c[3])));
    return hit ? nameOf(hit) : 'the table edge';
  };

  if (Array.isArray(hr.cell_strokes_pt) && hr.cell_strokes_pt.length === cells.length) {
    cells.forEach((c, i) => {
      const w = hr.cell_strokes_pt[i];
      if (!bad(w)) return;
      out.push(w + ' pt outline (all four sides, drawn as one rectangle) on ' + nameOf(c) + ' at ' + where(c)
        + '; above: ' + nbr(c, 'above') + '; below: ' + nbr(c, 'below') + '; left: ' + nbr(c, 'left') + '; right: ' + nbr(c, 'right'));
    });
  } else if (Array.isArray(hr.line_strokes)) {
    for (const l of hr.line_strokes) {
      if (!bad(l.stroke_pt) || !Array.isArray(l.bbox_mm)) continue;
      const b = l.bbox_mm, edges = [];
      if (l.orientation === 'h') {
        const y = (b[1] + b[3]) / 2;
        for (const c of cells) {
          if (near(c[3], y) && overlap(c[0], c[2], b[0], b[2])) edges.push('bottom edge of ' + nameOf(c));
          if (near(c[1], y) && overlap(c[0], c[2], b[0], b[2])) edges.push('top edge of ' + nameOf(c));
        }
        out.push(l.stroke_pt + ' pt horizontal rule at y ' + r1(y) + ' mm, x ' + r1(b[0]) + '–' + r1(b[2]) + ' mm: ' + (edges.join(' / ') || 'not matched to a cell'));
      } else {
        const x = (b[0] + b[2]) / 2;
        for (const c of cells) {
          if (near(c[2], x) && overlap(c[1], c[3], b[1], b[3])) edges.push('right edge of ' + nameOf(c));
          if (near(c[0], x) && overlap(c[1], c[3], b[1], b[3])) edges.push('left edge of ' + nameOf(c));
        }
        out.push(l.stroke_pt + ' pt vertical rule at x ' + r1(x) + ' mm, y ' + r1(b[1]) + '–' + r1(b[3]) + ' mm: ' + (edges.join(' / ') || 'not matched to a cell'));
      }
    }
  }
  return out;
}

function check1_13(hr, spec) {
  const spans = allSpansOf(hr);
  const fontsUsed = [...new Set(spans.map(s => s.font_name))];
  const sizesUsed = [...new Set(spans.map(s => s.font_size_pt))];
  const strokes = hr.border_stroke_pt || [];
  spec = spec || {};

  const numeric = v => typeof v === 'number' && isFinite(v);
  const r = constraintRecorder();
  const sz = v => (numeric(v) ? v : undefined);

  r.check('row count', sz(spec.row_count), hr.row_count,
          hr.row_count === spec.row_count);
  r.check('column count', sz(spec.column_count), hr.column_count,
          hr.column_count === spec.column_count);
  r.check('header width mm', sz(spec.header_width_mm), hr.table_width_mm,
          hr.table_width_mm != null && Math.abs(hr.table_width_mm - spec.header_width_mm) <= SIZE_TOL_MM);
  r.check('header height mm', sz(spec.header_height_mm), hr.table_height_mm,
          hr.table_height_mm != null && Math.abs(hr.table_height_mm - spec.header_height_mm) <= SIZE_TOL_MM);
  const strokesOk = strokes.length > 0 && strokes.every(v => Math.abs(v - spec.border_pt) <= STROKE_TOL_PT);
  let offSpecBorders = [];
  if (!strokesOk && numeric(spec.border_pt)) {
    try { offSpecBorders = describeOffSpecBorders(hr, spec.border_pt); } catch (e) { offSpecBorders = []; }
  }
  // The measured value keeps the plain weight list; the exact locations follow it so the row reads
  // "0.57, 1 -- 0.57 pt outline ... on <cell> at row r, column c ...".
  r.check('border/stroke weight pt', sz(spec.border_pt),
          offSpecBorders.length ? strokes.join(', ') + ' -- off-spec: ' + offSpecBorders.join(' || ') : strokes,
          strokesOk);
  r.check('font', spec.font_name || undefined, fontsUsed,
          fontsUsed.length > 0 && fontsUsed.every(f => f === spec.font_name));
  // Named per offending cell, not just the bare list of distinct sizes --
  // confirmed 2026-10-27 the user had to cross-reference 1-8's own, separate
  // per-cell result to find out WHICH cell carried an off-spec size; 1-13 is
  // the composite structure check (one row per property, not per cell, as
  // the query itself asks), but there is no reason the row can't still name
  // the outlier when there is one. Majority (on-spec) sizes stay a plain
  // count so a 29-cell header does not list 29 identical cell names.
  const sizeGroups = {};
  for (const sp of spans) (sizeGroups[sp.font_size_pt] = sizeGroups[sp.font_size_pt] || []).push(sp.canonical + ' (' + sp.side + ')');
  const sizesMeasured = Object.keys(sizeGroups).map(k => {
    const cells = sizeGroups[k];
    const onSpec = numeric(spec.font_size_pt) && Math.abs(Number(k) - spec.font_size_pt) <= STROKE_TOL_PT;
    return k + ' pt (' + (onSpec ? cells.length + ' cell' + (cells.length === 1 ? '' : 's') : cells.join(', ')) + ')';
  }).join(', ');
  r.check('font size pt', sz(spec.font_size_pt), sizesUsed.length ? sizesMeasured : sizesUsed,
          sizesUsed.length > 0 && sizesUsed.every(v => Math.abs(v - spec.font_size_pt) <= STROKE_TOL_PT));

  const found = {
    row_count: hr.row_count,
    column_count: hr.column_count,
    header_size_mm: hr.table_width_mm != null ? `${hr.table_width_mm} x ${hr.table_height_mm}` : null,
    header_size_source: hr.table_bbox_source,
    border_stroke_pt: strokes,
    ...(offSpecBorders.length ? { off_spec_borders: offSpecBorders } : {}),
    fonts_used: fontsUsed,
    font_sizes_used: sizesUsed,
  };
  const out = withConstraints('1-13', found, r);
  out.spec_used = spec;
  return out;
}

// ── 1-14: header position (top edge, horizontal centering) ────────────────
const round2 = v => (v == null ? null : Math.round(v * 100) / 100);

const TOP_EDGE_TOL_MM = 5;      // rule gives no explicit tolerance for "at the top edge"; assumed
const CENTER_TOL_MM = 0.5;      // explicit in the rule text
const LOOSE_CENTER_TOL_MM = 10; // page-center proxy only -- see note below

function check1_14(hr) {
  // The PAGE is the reference, not the artboard. SOP 2.1 says "the header must
  // be positioned in the upper center of the artboard/page", and the numbers
  // settle which of the two it means: measured against the page centre the
  // offset across four executions is -0.05, -0.05, -0.07, -0.07, -0.07, 0.00,
  // 0.00, -0.07, -0.07 mm -- a header centred to within a twentieth of a
  // millimetre. Measured against the artboard the same headers read -7.23,
  // +7.22, +7.89, +7.11, -4.97, +3.22, +4.46 mm, i.e. scattered nonsense.
  // Wrong basis, not thirteen defects.
  //
  // The residual -3.54 mm on page 1 of two artworks survives the change, and
  // that one IS real: its header spans 11.46..191.46 where every other page
  // sits at 14.93..194.93.
  const bb = hr.table_bbox_mm;
  const pageW = hr.page_width_mm;
  const bounds = hr.artboard_bounds_mm;

  const found = {
    // Always reported, threshold or not: a reviewer needs the raw geometry to
    // check the arithmetic, not just a verdict.
    page_width_mm: pageW == null ? null : pageW,
    page_centre_x_mm: pageW == null ? null : round2(pageW / 2),
    header_bbox_mm: bb || null,
    header_centre_x_mm: bb ? round2((bb[0] + bb[2]) / 2) : null,
    header_left_from_page_left_mm: bb ? round2(bb[0]) : null,
    header_right_from_page_left_mm: bb ? round2(bb[2]) : null,
    header_width_mm: bb ? round2(bb[2] - bb[0]) : null,
    top_offset_from_page_top_mm: hr.top_from_page_top_mm == null ? null : round2(hr.top_from_page_top_mm),
  };

  if (bb == null || pageW == null) {
    return {
      rule_id: '1-14', query_text: LIVE_QUERY_TEXT['1-14'] || null,
      verdict: 'no_reference_data', failed_constraints: [], found,
      note: 'The header bounding box or the page width was not extracted for this page, so the centre '
          + 'offset cannot be computed.',
    };
  }

  const headerCentre = (bb[0] + bb[2]) / 2;
  const pageCentre = pageW / 2;
  const centreOffset = headerCentre - pageCentre;
  found.horizontal_centre_offset_from_page_centre_mm = round2(centreOffset);
  found.measured_against = 'the centre of the page (page width ' + round2(pageW) + ' mm, centre at '
    + round2(pageCentre) + ' mm), per SOP 2.1 "upper center of the artboard/page"';

  // Kept as secondary information only. It is NOT graded -- it was the old
  // basis and it is recorded so the change is auditable from the report.
  if (bounds) {
    const ac = (bounds[0] + bounds[2]) / 2;
    found.artboard_bounds_mm = bounds;
    found.offset_from_artboard_centre_mm = round2(headerCentre - ac);
    found.artboard_note = 'Reported for reference only; the verdict is measured against the page centre.';
  }

  const r = constraintRecorder();
  r.check('the header centre sits on the page centre',
          '±' + CENTER_TOL_MM + ' mm', round2(centreOffset),
          Math.abs(centreOffset) <= CENTER_TOL_MM);

  // How far the header sits below the top of the PAGE. Same basis as the
  // centring above, and the same one the extractor reports.
  //
  // This used to be reported without a verdict, because "at the top edge"
  // carries no number. The query is being given one -- 7.5 mm, +/-0.5 mm -- so
  // it is graded now. The number is read from the LIVE query text first and the
  // constant below is only the fallback until that wording lands, so when the
  // query is updated the check follows it without a code change.
  //
  // EXPECT A LOT OF FAILURES, and read them as one question rather than many:
  // across the 38-page corpus this distance ranges from 1.50 to 25.85 mm over
  // 36 distinct values, with 4 pages inside 7.5 +/-0.5. That is not a house
  // standard that happens to differ from the query -- 1-8's 11 pt and 1-13's
  // header sizes are uniform, which is what a house standard looks like. A
  // continuous scatter means the header has been placed wherever it suited each
  // artwork, so either the rule is new or it has never been enforced.
  const TOP_FROM_PAGE_MM_DEFAULT = 7.5;
  const TOP_TOL_MM_DEFAULT = 0.5;
  const qText = String(LIVE_QUERY_TEXT['1-14'] || '');
  const qDist = qText.match(/([\d.]+)\s*mm\s*(?:\+\/-|±|from the top|below the top)/i)
             || qText.match(/(?:top(?:\s+edge)?)[^.]{0,40}?([\d.]+)\s*mm/i);
  const qTol = qText.match(/[±]\s*([\d.]+)\s*mm/) || qText.match(/\+\/-\s*([\d.]+)\s*mm/);
  // The query states a RANGE ("in the range of 7–8 mm from the top edge"): the header passes when it
  // sits inside that range, widened by the +/-0.5 mm tolerance. (It used to read only the "8 mm" end and
  // grade 8 +/- 0.5, which rejected 7.0-7.5.)
  const qRange = qText.match(/([\d.]+)\s*[–—-]\s*([\d.]+)\s*mm/);
  const rangeLo = qRange ? Math.min(parseFloat(qRange[1]), parseFloat(qRange[2])) : null;
  const rangeHi = qRange ? Math.max(parseFloat(qRange[1]), parseFloat(qRange[2])) : null;
  const wantTop = qRange ? rangeHi : (qDist ? parseFloat(qDist[1]) : TOP_FROM_PAGE_MM_DEFAULT);
  const wantTol = qTol ? parseFloat(qTol[1]) : TOP_TOL_MM_DEFAULT;
  const topSource = qDist
    ? 'query 1-14 text'
    : 'confirmed 2026-09-05, pending the query wording being updated to state it';

  const topMm = hr.top_from_page_top_mm;
  found.header_top_from_page_top_mm = topMm == null ? null : round2(topMm);
  found.header_top_required_mm = wantTop;
  found.header_top_tolerance_mm = wantTol;
  found.header_top_source = topSource;
  if (topMm == null) {
    r.skip('the header sits ' + wantTop + ' mm below the top of the page',
           'no top distance was extracted for this page');
  } else {
    const lo = rangeLo != null ? rangeLo : wantTop, hi = rangeHi != null ? rangeHi : wantTop;
    const outBy = topMm > hi + wantTol ? topMm - (hi + wantTol) : topMm < lo - wantTol ? (lo - wantTol) - topMm : 0;
    found.header_top_range_mm = rangeLo != null ? [rangeLo, rangeHi] : null;
    found.header_top_difference_mm = round2(topMm > hi ? topMm - hi : topMm < lo ? topMm - lo : 0);
    const label = rangeLo != null ? lo + '–' + hi + ' mm' : wantTop + ' mm';
    r.check('the header sits ' + label + ' below the top of the page',
            label + ' ±' + wantTol + ' mm (' + topSource + ')',
            round2(topMm) + ' mm below the top of the page'
              + (outBy === 0
                  ? ''
                  : ', which is ' + round2(topMm > hi ? topMm - hi : lo - topMm) + ' mm too '
                    + (topMm > hi ? 'far down' : 'high') + ' (allowed up to ' + round2(hi + wantTol) + ' mm, from ' + round2(lo - wantTol) + ' mm)'),
            outBy === 0);
  }

  return withConstraints('1-14', found, r);
}

// ── 1-19: header text must be English ──────────────────────────────────────
// n8n Code nodes can't require() external npm packages (sandboxed), and
// there's no English dictionary available in this environment -- but the
// header table's vocabulary is narrow and mostly already known (field
// names, the hardcoded SOP values, units, numbers), so a curated allowlist
// covers it without needing a general dictionary. Verified against every
// real field value seen on Outer Carton and Foil (all clean) and against
// real Spanish text ("Composición", "Fabricado en la India" -- both
// correctly flagged), so it's not just accepting everything.
const ENGLISH_HEADER_VOCAB = new Set([
  // field labels
  'product', 'name', 'ac', 'reference', 'version', 'code', 'component', 'type', 'style',
  'size', 'barcode', 'pantone', 'no', 'substrate', 'printing', 'overlay', 'repeat', 'zone',
  'dia', 'tube', 'side', 'flat', 'artwork', 'market', 'colour', 'color',
  // component type values (from the webhook query's own component list)
  'outer', 'inner', 'mono', 'carton', 'foil', 'label', 'sticker', 'insert', 'sachet', 'page',
  // known SOP-hardcoded values seen so far
  'open', 'top', 'bottom', 'paste', 'black', 'blue', 'red', 'process', 'uv', 'varnish',
  'xl', 'pac', 'ply', 'brown', 'paper', 'alu', 'pvc', 'blister',
  // connective/common words that can legitimately appear in these phrases
  'and', 'of', 'for', 'in', 'on', 'a', 'with',
  // units/abbreviations, incl. single-letter Pantone suffixes (C=Coated, U=Uncoated)
  'mm', 'pt', 'gsm', 'kg', 'ml', 'w', 'lxwxh', 'lxw', 'c', 'u',
]);

function isNumericToken(tok) {
  return /^[\d.,±%x×\-]+$/i.test(tok) || /^\d+[a-z]{1,4}$/i.test(tok); // plain numbers, 72x20x32, ±10%, 350gsm
}

function englishCheckText(text) {
  const words = (text || '').toLowerCase().replace(/[().,#:]/g, ' ').split(/\s+/).filter(Boolean);
  return words.filter(w => !ENGLISH_HEADER_VOCAB.has(w) && !isNumericToken(w));
}

function check1_19(hr) {
  // DELIBERATELY INCONCLUSIVE. This rule asks whether every word in the header
  // is English, which needs a dictionary. An n8n Code node cannot require() one
  // and none exists in this environment, so the previous implementation matched
  // against a hand-curated allowlist of header vocabulary and returned "pass".
  // That reads as "checked and correct" when what actually happened is "checked
  // against a list of words we already knew about" -- a genuinely new English
  // term would have been flagged, and a non-English word built from familiar
  // characters would have slipped through.
  //
  // Reported as no_reference_data and handed to the language agent
  // (AI_AGENT_LANGUAGE.md), which is the right tool: a wrong flag there costs
  // one human glance, whereas a false "pass" here hides a real defect.
  //
  // The header text is still fully reported, so a reviewer can read it now.
  const cells = [];
  for (const p of hr.pairs || []) {
    for (const side of ['label', 'value']) {
      const group = p[side];
      if (!group || !String(group.text || '').trim()) continue;
      cells.push({ cell: p.canonical + ' (' + side + ')', text: group.text });
    }
  }
  return {
    rule_id: '1-19', query_text: LIVE_QUERY_TEXT['1-19'] || null,
    verdict: 'no_reference_data',
    failed_constraints: [],
    found: { cells_examined: cells.length, cells },
    note: 'Not checked here. Deciding whether a word is English needs a dictionary, which is not available '
        + 'to an n8n Code node, and grading against a hand-written word list would report "pass" for '
        + 'something never actually verified. This rule is answered by the language agent instead; every '
        + 'header cell is listed above so it can be read in the meantime.',
  };
}

// ── 1-43: AC reference + version format, on-pack consistency, webhook match ─
// Version is NOT in the webhook (confirmed earlier: only ever present on the
// artwork itself), so its VALUE can't be checked against an approved
// number -- but format validity and consistency ARE checkable using fields
// Extract PDF Metadata already computes (ac_reference_computed):
//   header_combined -- only set when the AC number AND version both resolve
//                       to the required AC<number>V.<version> shape, so its
//                       presence IS the format-validity check
//   consistent      -- does the on-pack rotated instance match the header-
//                       derived value (null if no on-pack instance found on
//                       this page, e.g. Foil -- not itself a failure)
// Cross-page consistency (does the SAME value appear on every component) is
// appended by the caller (checkAllQueries), which can see all pages.
function check1_43(hr, webhook) {
  const pair = findPair(hr.pairs, 'ac_reference');
  const headerNumber = pair && pair.value ? pair.value.text : null;
  const expectedNumber = webhook && webhook.ac_reference != null ? String(webhook.ac_reference).trim() : null;
  const ac = hr.ac_reference_computed || {};
  const r = constraintRecorder();

  r.check('present in the header', 'a value is required', headerNumber,
          !!(pair && headerNumber));
  r.check('format AC<number>V.<version>', 'AC<number>V.<version>',
          ac.header_combined || { ac_number: ac.ac_number, version: ac.version },
          !!ac.header_combined);
  // The AC reference is printed TWICE on a compliant artwork: once in the
  // tabular header, and once on the pack itself rotated 90 degrees (rule 1-11).
  // This constraint compares the two. When no rotated instance is found there
  // is nothing to compare against -- which is not a pass, and not "no threshold
  // in the query" either. It used to route through check() with an undefined
  // spec, which reports spec_unavailable with the generic note "No threshold
  // for this property was readable in the query text" -- a wrong explanation
  // that sent a reader looking at the query for a number that was never the
  // problem. skip() states the actual reason.
  if (ac.on_pack_instance == null) {
    // The expectation is known -- whatever the header says is what the pack
    // should repeat -- so it is stated. What is absent is the artwork side.
    r.missing('the AC reference printed on the pack matches the header',
              ac.header_combined || headerNumber,
              'The header reads ' + JSON.stringify(ac.header_combined || headerNumber)
              + ', so a rotated copy on the pack should read the same. None was found on '
              + 'this component, so there is nothing to compare -- this is not a mismatch. '
              + 'Whether a rotated copy is REQUIRED here is rule 1-11, not this one.',
              'no rotated copy found on the pack');
  } else {
    // The header is the reference and the copy printed on the pack is what is found. These
    // were swapped, so a stale AC reference on the pack (AC0000 on AC0000's carton) read as
    // "required AC0000, found AC0000" and nobody could see what was wrong.
    const pos = ac.on_pack_position || {};
    r.check('the AC reference printed on the pack matches the header',
            ac.header_combined,
            ac.on_pack_instance + (pos.edge ? ' (printed rotated on the ' + pos.edge + ' edge)' : ''),
            ac.consistent !== false);
  }
  // The comparison against the approved record is one constraint whose spec is
  // simply unavailable when the webhook carries no AC reference.
  r.check('matches the approved Art Creation record',
          expectedNumber == null ? undefined : expectedNumber,
          headerNumber,
          headerNumber != null && expectedNumber != null && norm(headerNumber) === norm(expectedNumber));

  return withConstraints('1-43', {
    header_ac_reference_number: headerNumber,
    approved_ac_reference_number: expectedNumber,
    full_combined_value: ac.header_combined,
    on_pack_instance: ac.on_pack_instance,
    within_page_consistent: ac.consistent,
  }, r);
}

// ── 1-48: barcode vs webhook ────────────────────────────────────────────────
function check1_48(hr, webhook) {
  const pair = findPair(hr.pairs, 'barcode');
  const foundVal = pair && pair.value ? pair.value.text : null;
  const expected = webhook && webhook.d_code != null ? String(webhook.d_code).trim() : null;
  if (!pair) {
    return makeResult('1-48', { header_barcode: null, approved_barcode: expected }, [], {
      verdict: 'not_applicable', note: 'This component type has no Barcode field in its own SOP table.',
    });
  }
  // Reverted 2026-09-17 per the team: a Foil/Insert's "NA" barcode cell is
  // checked against the Art Creation record like any other value again, not
  // treated as automatically not_applicable.
  const r = constraintRecorder();
  r.check('present in the header', 'a value is required', foundVal, !!foundVal);
  r.check('matches the Art Creation record',
          expected == null ? undefined : expected, foundVal,
          foundVal != null && expected != null && norm(foundVal) === norm(expected));
  return withConstraints('1-48', { header_barcode: foundVal, approved_barcode: expected }, r, {
    note: 'Only header cell vs. Art Creation record compared here; the barcode graphic printed elsewhere '
        + 'on the artwork is not checked (out of scope for a header-only extraction).',
  });
}

// ── Per-cell verification (separate from the queries above) ────────────────
// These fields are NOT covered by any of the actual webhook art_queries
// (verified by reading all 68 individually) -- they come from the separate
// SOP document ("Standard Legends and Texts" 2.1.1-2.1.6), which is the
// authority wherever the queries are silent. Reported as its own section per
// page, alongside query_results, since it answers a different question: not
// "does this satisfy query N" but "does every individual header cell match
// what it's supposed to."
// ── Provenance of every SOP-sourced value ─────────────────────────────────
//
// `confirmed: true` means the string below was found VERBATIM in the SOP
// document text. Anything else is NOT asserted as a standard: the cell reports
// no_reference and shows both readings, because grading artwork against a
// value that was itself transcribed FROM artwork validates nothing -- it
// passes no matter what the artwork says, which is why these cells never once
// surfaced a finding.
//
// This is the rule the user set: where we do not know the standard, we can
// only trust the data we are receiving, and we say so rather than inventing a
// reference.
// ── Substrate, parsed into fields rather than compared as one string ────────
//
// The cell always has the same three parts:
//     [material]  [grammage] GSM  [tolerance]
// but the two sides write them differently. The SOP has "BOARD-GRADE-X
// GSM 350 \u00b110%"; every artwork has "BOARD-GRADE-X 350GSM (\u00b110%)".
// Compared as strings that is a failure on all twelve cartons, reported as a
// word-order diff that tells a reviewer nothing about whether the SUBSTRATE is
// right -- and it is: same material, same 350 gsm, same \u00b110%.
//
// Parsed into fields, each part gets its own verdict: the material matches, the
// grammage matches, the tolerance matches, and the FORMATTING difference is
// reported separately as what it is.
//
// Tolerance units matter and are not interchangeable: an insert is
// "58 GSM \u00b1 2 GSM" -- two GSM absolute, not two percent.
function parseSubstrate(text) {
  const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (!t) return null;

  // grammage: a number touching "GSM" on either side.
  const g = t.match(/(?:GSM\s*([\d.]+)|([\d.]+)\s*GSM)/i);
  const gsm = g ? parseFloat(g[1] || g[2]) : null;

  // tolerance: \u00b1 followed by a number and either % or GSM.
  const tol = t.match(/[\u00b1+]\s*-?\s*([\d.]+)\s*(%|GSM)?/i);
  const tolValue = tol ? parseFloat(tol[1]) : null;
  const tolUnit = tol ? (tol[2] ? tol[2].toUpperCase().replace('GSM', 'GSM') : '%') : null;
  const tolBracketed = tol ? /\([^)]*[\u00b1+][^)]*\)/.test(t) : null;

  // material: whatever is left once the grammage and tolerance are removed.
  let material = t;
  if (g) material = material.replace(g[0], ' ');
  if (tol) material = material.replace(tol[0], ' ');
  material = material.replace(/[()]/g, ' ').replace(/\sGSM\s/gi, ' ')
    .replace(/\s+/g, ' ').trim();

  return {
    raw: t,
    material: material || null,
    gsm,
    tolerance_value: tolValue,
    tolerance_unit: tolUnit,
    tolerance_bracketed: tolBracketed,
  };
}

// A substrate given as a MATERIAL NAME rather than a board weight.
//
// Cartons, labels, foils and inserts all state a grammage, so parseSubstrate
// splits them into material / grammage / tolerance. A tube states neither a
// grammage nor a tolerance -- just what it is made of -- so it is checked
// against the closed list of materials the SOP names for that component.
//
// Matching is by prefix in either direction, because the artwork abbreviates:
// "Lami" is the leading fragment of "[[PLACEHOLDER: SOP wording]]". A bare prefix is only
// accepted from MIN_MATERIAL_PREFIX characters up, so a stray letter cannot
// satisfy the check.
const MIN_MATERIAL_PREFIX = 3;

function substrateVocabularyCheck(artworkText, vocabulary, sopSection, r) {
  const fold = v => String(v == null ? '' : v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const a = fold(artworkText);
  if (!a) return false;
  const src = { ...SRC.sop(sopSection) };

  // The entry the artwork is naming, if any.
  let hit = null;
  for (const v of vocabulary) {
    const f = fold(v);
    const head = f.split(' ')[0];
    if (a === f || (a.length >= MIN_MATERIAL_PREFIX
        && (f.startsWith(a) || head.startsWith(a) || a.startsWith(head)))) { hit = v; break; }
  }

  r.check('tube substrate names one of the materials the SOP lists for a tube',
          { value: vocabulary.join(' or '), ...src },
          { value: artworkText,
            measured_against: 'the closed list in SOP ' + sopSection
              + ', matched on the leading word so the short form on the artwork is recognised' },
          hit != null);

  // Named the right material but not in the words the SOP uses -- reported and
  // not graded, exactly as the grammage substrates report their formatting.
  // review() takes (name, why, measured) and records without adding to `failed`;
  // constraintRecorder has no add(), which is what threw here the first time.
  if (hit && fold(hit) !== a) {
    r.review('tube substrate is written the way the SOP writes it',
             'SOP ' + sopSection + ' writes ' + JSON.stringify(hit)
             + '. This is a wording difference; the line above shows that the MATERIAL itself is right.',
             artworkText);
  }
  return true;
}

// Same substance, different typing? Compare the parsed fields.
function substrateFieldChecks(artworkText, sopText, sopSection, r) {
  const a = parseSubstrate(artworkText);
  const b = parseSubstrate(sopText);
  if (!a || !b) return false;
  const src = { ...SRC.sop(sopSection) };
  const norm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  r.check('substrate material',
          { value: b.material || '(none stated)', ...src },
          { value: a.material || '(none stated)',
            measured_against: 'the material named in the cell, with the grammage and tolerance removed' },
          norm(a.material) === norm(b.material));

  if (b.gsm != null || a.gsm != null) {
    r.check('substrate grammage',
            { value: b.gsm != null ? b.gsm + ' GSM' : '(none stated)', ...src },
            { value: a.gsm != null ? a.gsm + ' GSM' : '(none stated)',
              measured_against: 'the number touching "GSM" in the cell, whichever side it is written on' },
            a.gsm === b.gsm);
  }

  if (b.tolerance_value != null || a.tolerance_value != null) {
    const sameTol = a.tolerance_value === b.tolerance_value && a.tolerance_unit === b.tolerance_unit;
    r.check('substrate tolerance',
            { value: b.tolerance_value != null ? '\u00b1' + b.tolerance_value + (b.tolerance_unit || '') : '(none stated)', ...src },
            { value: a.tolerance_value != null ? '\u00b1' + a.tolerance_value + (a.tolerance_unit || '') : '(none stated)',
              measured_against: a.gsm != null && a.tolerance_unit === '%'
                ? 'a tolerance on ' + a.gsm + ' GSM, i.e. '
                  + (a.gsm * (1 - a.tolerance_value / 100)).toFixed(1) + '..'
                  + (a.gsm * (1 + a.tolerance_value / 100)).toFixed(1) + ' GSM'
                : (a.gsm != null && a.tolerance_unit === 'GSM'
                    ? 'a tolerance on ' + a.gsm + ' GSM, i.e. ' + (a.gsm - a.tolerance_value)
                      + '..' + (a.gsm + a.tolerance_value) + ' GSM'
                    : 'the tolerance written in the cell') },
            sameTol);
  }

  // Formatting is reported, never graded: the SOP writes "GSM 350" and the
  // artwork "350GSM", which is a typing difference and not a different board.
  if (a.raw !== b.raw) {
    // Reported, never graded -- constraintRecorder.review() records the value
    // without adding to `failed`, so a board that IS correct does not fail on
    // how it was typed. The fields above carry the substantive verdict.
    r.review('substrate is written the same way as the SOP writes it',
             'The SOP writes ' + JSON.stringify(b.raw) + '. This is a formatting difference; the '
             + 'material, grammage and tolerance above show whether the substrate itself agrees.',
             a.raw);
  }
  return true;
}

// ── SOP section 2.1: the static header values, per component ───────────────
//
// Transcribed VERBATIM from "Standard Legends and Texts-SOP and Operation-Art
// Creation-V.2", section 2.1. These are the standard: SOP 2.1 says "The header
// must mirror the exact format and sequence of information provided in the
// reference templates" and "Only the variable (empty) fields within the header
// are to be completed" -- so a filled cell in the SOP template is fixed, not a
// suggestion.
//
// This replaces the previous behaviour of grading Substrate and Pantone No.
// against what the corpus happens to do ("9 of 12 Outer Cartons"). An observed
// convention describes the artworks; it cannot judge them. Confirmed with the
// user 2026-09-02: whatever the SOP writes is what applies.
//
// Line numbers are into the extracted SOP text, so a future reader can check
// the transcription rather than trust it.
const SOP_CELL_VALUES = /* [[PLACEHOLDER: artwork header cell values per component from the company SOP (substrate, overlay, Pantone). Production table has 8 entries; shape kept, values removed.]] */ {
  // 2.1.1 Inner and Outer Carton  (lines 230-256)
  'outer_carton': {
    sop: "[[PLACEHOLDER]]",
    substrate: "[[PLACEHOLDER]]",
    printing_overlay: "[[PLACEHOLDER]]",
    pantone_no: ["[[PLACEHOLDER]]"],
  },
  // ... 7 more entries in production
};

// The SOP's ENTIRE Pantone vocabulary. Checked against all 28 "Pantone"
// mentions in the document: these two strings are the only colour values it
// ever names, plus 2.6.1 "Strictly Black color only ([[PLACEHOLDER: SOP wording]]) is
// permitted" for inserts.
//
// PANTONE 185 C is NOT among them. The artworks use it (the red on "VENTA BAJO
// PRESCRIPCION MEDICA"), which is why it was previously treated as an observed
// convention. Per the user: the header's Pantone scope is bounded by the SOP,
// so a colour outside this set is out of scope and reported as such.
// The SOP prints "[[PLACEHOLDER: SOP wording]]". "PRO." is the document's own
// abbreviation of PROCESS, not part of the colour's name, so quoting it back as
// the standard made the report look wrong to anyone who knows the colour. The
// full name is the reference; the abbreviation is recorded as what the SOP
// happens to print, and shown alongside so the two can be reconciled.
const SOP_PANTONE_VOCABULARY = ['[[PLACEHOLDER: SOP wording]]', 'PANTONE PROCESS BLUE C'];
const SOP_PANTONE_AS_WRITTEN = {
  'PANTONE PROCESS BLUE C': '[[PLACEHOLDER: SOP wording]]',
};

// Colours the SOP does not name but which are accepted anyway.
//
// Kept SEPARATE from the vocabulary above on purpose. Adding 185 C there would
// make every row claim "the SOP names this colour", and someone checking the
// SOP would find no mention of it -- the report would be asserting something
// the document does not say. Here the cell still passes, and the row states
// plainly that the authority is a decision and the SOP is behind.
const PANTONE_ACCEPTED_OUTSIDE_SOP = {
  'PANTONE 185 C': 'Not named anywhere in the SOP. Confirmed 2026-09-04 as correct for '
    + 'the red used on these artworks, so it is accepted here. The SOP has not been '
    + 'updated to list it.',
};

// The hex each Pantone actually prints as, measured across production
// executions rather than taken from a Pantone book -- the SOP gives colour
// NAMES and never a hex, and a printed ink is never the book value anyway.
//
// One canonical hex is fixed per name (2026-09-11), re-verified against 6 live
// executions spanning 2026-09-05 to 2026-09-10 (#####, #####, #####, #####,
// #####, ##### -- 19+ header cells):
//     [[PLACEHOLDER: SOP wording]]          #302a24   every sighting
//     PANTONE PROCESS BLUE C   #168ccc   every sighting
//     PANTONE 185 C            #ea0629   5 of 6 sightings; one page read
//                                        #e3122f (distance 12, same ink)
//
// An earlier local corpus had recorded #312a24 / #008ccc / #ea0029 / #e3142f
// as additional variants; none of those appeared in this production sample,
// so they are dropped rather than kept as a second accepted value per name --
// each name now has exactly one canonical hex. A per-channel tolerance still
// absorbs rendering noise (the #e3122f page above, and any future drift of a
// similar size): PANTONE_HEX_TOL_CHANNEL spans it with room to spare; anything
// further off is a different ink, not a rendering difference.
//
// [[PLACEHOLDER: SOP wording]] corrected to #332B24 (2026-09-12), per the artwork owner's
// own colour-picker reading of the Pantone book value (R51 G43 B36 -- 0x33,
// 0x2B, 0x24). The earlier #000000 (2026-09-11) was a placeholder standing in
// for "pure black" pending the real book value; this replaces it, not adds to
// it -- each name still gets exactly one accepted hex. #332B24 is close to
// (within tolerance of) the #302a24 this node measured across the production
// corpus before, so artwork already printing that ink now passes again.
const PANTONE_HEX_TOL_CHANNEL = 25;
const PANTONE_HEX = {
  '[[PLACEHOLDER: SOP wording]]': ['#332B24'],
  'PANTONE PROCESS BLUE C': ['#168ccc'],
  'PANTONE 185 C': ['#ea0629'],
};

function hexChannels(h) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h || ''));
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Nearest accepted hex for this Pantone, and how far off it is on its worst
// channel. Returns null when the name has no measured reference.
function pantoneHexMatch(name, hex) {
  const key = pantoneKey(name);
  let list = null;
  for (const [n, hs] of Object.entries(PANTONE_HEX))
    if (pantoneKey(n) === key) { list = hs; break; }
  if (!list) return null;
  const got = hexChannels(hex);
  if (!got) return null;
  let best = null;
  for (const ref of list) {
    const r = hexChannels(ref);
    if (!r) continue;
    const d = Math.max(Math.abs(r[0] - got[0]), Math.abs(r[1] - got[1]), Math.abs(r[2] - got[2]));
    if (!best || d < best.distance) best = { ref, distance: d };
  }
  if (!best) return null;
  return { ...best, accepted: list, within: best.distance <= PANTONE_HEX_TOL_CHANNEL };
}

function acceptedOutsideSop(name) {
  const key = pantoneKey(name);
  for (const [n, why] of Object.entries(PANTONE_ACCEPTED_OUTSIDE_SOP))
    if (pantoneKey(n) === key) return { name: n, why };
  return null;
}

// Where each SOP colour sits in RGB, for matching a declared Pantone against
// the ink actually used on the page. Deliberately matched by HUE FAMILY, not by
// exact hex: [[PLACEHOLDER: SOP wording]] is #2D2926 while this artwork prints #373334, and
// Process Blue C is #0085CA against the artwork's #3373A8. Exact comparison
// would fail every page for no reason.
const PANTONE_INK = {
  '[[PLACEHOLDER: SOP wording]]':          { family: 'black' },
  'PANTONE PROCESS BLUE C':   { family: 'blue' },
  'PANTONE 185 C':            { family: 'red' },
};

// The colour word inside a Pantone name, for names the SOP does not list.
// This reads the name -- it does not decide what the colour ought to be. Its
// only job is to notice that a cell saying "Process Pink" is printing a blue
// patch, which is worth a look whatever the SOP says about the name.
const COLOUR_WORDS = [
  [/\bBLACK\b/i, 'black'],
  [/\bBLUE\b|\bCYAN\b/i, 'blue'],
  [/\bPINK\b|\bMAGENTA\b/i, 'magenta'],
  [/\bRED\b/i, 'red'],
  [/\bGREEN\b/i, 'green'],
  [/\bYELLOW\b/i, 'yellow'],
  [/\bORANGE\b/i, 'orange'],
];

// The ink family a declared name implies: the SOP's own mapping first, then the
// colour word in the name. Returns null when the name says nothing about hue
// (e.g. "PANTONE 185 C" is a number), because guessing would be worse than
// reporting that no reference exists.
function familyForName(name) {
  const key = pantoneKey(name);
  // PANTONE_INK also holds 185 C, which the SOP does NOT name -- it is here
  // because the artworks print it. Crediting its hue to "the SOP colour list"
  // would put SOP authority behind a colour the SOP never mentions, so the
  // source is only claimed as the SOP for names the SOP actually lists.
  const inSop = SOP_PANTONE_VOCABULARY.some(v => pantoneKey(v) === key);
  for (const [n, meta] of Object.entries(PANTONE_INK))
    if (pantoneKey(n) === key)
      return {
        family: meta.family,
        from: inSop ? 'the SOP colour list' : 'the published Pantone colour',
      };
  for (const [re, fam] of COLOUR_WORDS)
    if (re.test(String(name || ''))) return { family: fam, from: 'the colour word in the name' };
  return null;
}

// Hue family of an ink, from its hex. Greys and near-blacks collapse to
// "black" because a printed black is never a pure #000000.
function inkFamily(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const rr = (n >> 16) & 255, gg = (n >> 8) & 255, bb = n & 255;
  const max = Math.max(rr, gg, bb), min = Math.min(rr, gg, bb);
  const light = max / 255;
  const sat = max === 0 ? 0 : (max - min) / max;
  if (light <= 0.35 || sat <= 0.18) return light <= 0.7 ? 'black' : 'white';
  let hue;
  const d = max - min;
  if (max === rr) hue = 60 * (((gg - bb) / d) % 6);
  else if (max === gg) hue = 60 * ((bb - rr) / d + 2);
  else hue = 60 * ((rr - gg) / d + 4);
  if (hue < 0) hue += 360;
  if (hue >= 330 || hue < 20) return 'red';
  if (hue >= 20 && hue < 45) return 'orange';
  if (hue >= 45 && hue < 70) return 'yellow';
  if (hue >= 70 && hue < 170) return 'green';
  if (hue >= 170 && hue < 260) return 'blue';
  return 'magenta';
}

// Compare a header Pantone string to the SOP's, ignoring only case and the
// spacing/punctuation of the abbreviation -- "[[PLACEHOLDER: SOP wording]]" and
// "[[PLACEHOLDER: SOP wording]]" are the same colour written two ways, and that
// difference is reported separately as a wording issue rather than treated as
// a different ink.
function pantoneKey(v) {
  return String(v || '').toUpperCase()
    .replace(/PROCESS/g, 'PRO')
    .replace(/[^A-Z0-9]/g, '');
}

const SOP_PROVENANCE = {
  'outer_carton.printing_overlay': { confirmed: true },
  'sticker_label.substrate':       { confirmed: true },
  'foil.substrate':                { confirmed: true },
  'insert.substrate':              { confirmed: true },

  // Confirmed with the user 2026-09-02: the SOP's text is the standard, so the
  // "GSM 350" / "350 GSM" difference is a real discrepancy rather than an
  // unresolvable one. It will flag on every carton in the corpus -- that is the
  // point, and it is reported as a wording difference with both strings shown
  // so a reader can see it is word order and not a different substrate.
  'outer_carton.substrate': { confirmed: true },
  'mono_carton.substrate':  { confirmed: false,
    why: 'Mono Carton does not appear anywhere in SOP section 2.1, so there is no SOP value for its cells.' },

  // The SOP names only [[PLACEHOLDER: SOP wording]] and [[PLACEHOLDER: SOP wording]], both in
  // capitals and with "PRO." abbreviated, while every artwork spells them in
  // Title Case. [[PLACEHOLDER: SOP wording]] is not in the SOP AT ALL -- it was taken from
  // artwork, so requiring it was a rule with no source.
  // Confirmed with the user 2026-09-02: the header's Pantone scope is bounded
  // by the SOP. Every declared colour must be one the SOP names, and every ink
  // actually used on the page must be declared -- see checkPantoneScope().
  'pantone_no': { confirmed: true },
};

// -- Observed convention, where the SOP does not settle it -------------------
//
// Where a value is NOT confirmed in the SOP text, the reference is what the
// artworks themselves consistently do -- with the support count stated, so it
// is never mistaken for a standard. This is not self-validation: the reference
// is the MAJORITY across the whole corpus, so an artwork that departs from
// established practice still fails. On the 13-artwork corpus (2026-08) it is
// exactly the two split fields below that this catches.
//
// A convention is weaker evidence than the SOP and the report says so. If the
// SOP rows are ever confirmed, move the value into SOP_PROVENANCE and it
// becomes a hard standard instead.
const OBSERVED_CONVENTION = {
  'outer_carton.substrate': {
    value: '[[PLACEHOLDER: SOP wording]]',
    support: '9 of 12 Outer Cartons',
    dissent: '3 of 12 write "BOARD-GRADE-X 350 GSM (±10%)" with a space before GSM',
  },
  'mono_carton.substrate':   { value: '[[PLACEHOLDER: SOP wording]]', support: '1 of 1 Mono Carton' },
  'sticker_label.substrate': { value: '75 GSM ± 10%',   support: '6 of 6 [[PLACEHOLDER: SOP wording]]s' },
  'alst_foil.substrate':     { value: '120 GSM ± 10 %', support: '1 of 1 ALST Foil' },
  'tube.substrate':          { value: 'Lami',            support: '1 of 1 Tube' },

  'outer_carton.pantone_no': {
    value: ['[[PLACEHOLDER: SOP wording]]', '[[PLACEHOLDER: SOP wording]]', '[[PLACEHOLDER: SOP wording]]'],
    support: '11 of 12 Outer Cartons',
    dissent: '1 of 12 prints only [[PLACEHOLDER: SOP wording]] + [[PLACEHOLDER: SOP wording]]',
  },
  'mono_carton.pantone_no':   { value: ['[[PLACEHOLDER: SOP wording]]', '[[PLACEHOLDER: SOP wording]]', '[[PLACEHOLDER: SOP wording]]'], support: '1 of 1 Mono Carton' },
  'sticker_label.pantone_no': { value: ['[[PLACEHOLDER: SOP wording]]', '[[PLACEHOLDER: SOP wording]]', '[[PLACEHOLDER: SOP wording]]'], support: '6 of 6 [[PLACEHOLDER: SOP wording]]s' },
  'tube.pantone_no':          { value: ['[[PLACEHOLDER: SOP wording]]', '[[PLACEHOLDER: SOP wording]]', '[[PLACEHOLDER: SOP wording]]'], support: '1 of 1 Tube' },
  'foil.pantone_no':          { value: ['[[PLACEHOLDER: SOP wording]]'], support: '5 of 5 Foils' },
  'alst_foil.pantone_no':     { value: ['[[PLACEHOLDER: SOP wording]]'], support: '1 of 1 ALST Foil' },
  'insert.pantone_no':        { value: ['[[PLACEHOLDER: SOP wording]]'], support: '14 of 14 Inserts' },
};

function conventionFor(specName, field) {
  return OBSERVED_CONVENTION[specName + '.' + field] || null;
}

function sopProvenance(specName, field) {
  return SOP_PROVENANCE[specName + '.' + field] || SOP_PROVENANCE[field] || { confirmed: false,
    why: 'No SOP row was located for this field on this component type.' };
}

const COMPONENT_SPECS = /* [[PLACEHOLDER: per-component print specification from the company SOP (substrate, overlay, Pantone, styles). Production table has 7 entries; shape kept, values removed.]] */ {
  outer_carton: {
    match: ["[[PLACEHOLDER]]"],
    substrate: "[[PLACEHOLDER]]",
    printing_overlay: "[[PLACEHOLDER]]",
    // Confirmed against TWO real reference artworks with different Style
    // values (AC0000 "[[PLACEHOLDER]]", AC0000 "[[PLACEHOLDER]]")
    // -- both print all 3 colors, so this is universal regardless of style.
    pantone_no: ["[[PLACEHOLDER]]", "[[PLACEHOLDER]]", "[[PLACEHOLDER]]"],
    style_allowed: ["[[PLACEHOLDER]]", "[[PLACEHOLDER]]", "[[PLACEHOLDER]]"],
  },
  // ... 6 more entries in production
};

// Which webhook-sourced fields actually appear in each component type's own
// SOP "Fields:" list -- e.g. Foil/Insert/Tube never carry a Barcode field.
const APPLICABLE_WEBHOOK_FIELDS = {
  outer_carton: ['product_name', 'ac_reference', 'product_code', 'barcode'],
  mono_carton: ['product_name', 'ac_reference', 'product_code', 'barcode'],
  sticker_label: ['product_name', 'ac_reference', 'product_code', 'barcode'],
  foil: ['product_name', 'ac_reference', 'product_code'],
  insert: ['product_name', 'ac_reference', 'product_code'],
  tube: ['product_name', 'ac_reference', 'product_code'],
};

// 'presentation' added 2026-09-17: the header's own "Presentation" cell
// (Commercial / Hospital Use) was falling through to "structural only, no
// reference exists" on every component -- the webhook carries the same value
// in its own top-level `presentation` field, so there was a reference to
// check it against all along.
const WEBHOOK_FIELD_MAP = { product_name: 'product_name', ac_reference: 'ac_reference', product_code: 'product_code', barcode: 'd_code', presentation: 'presentation' };

function specFor(componentTypeText) {
  const key = norm(componentTypeText);
  // Longest alias wins, so "alst foil" resolves to alst_foil and not to foil.
  let best = null;
  for (const [name, spec] of Object.entries(COMPONENT_SPECS)) {
    for (const alias of spec.match) {
      if (key !== alias && !key.includes(alias)) continue;
      if (!best || alias.length > best.alias.length) best = { name, spec, alias };
    }
  }
  if (best) return { name: best.name, spec: best.spec };
  for (const [name, spec] of Object.entries(COMPONENT_SPECS)) {
    if (spec.match.some(alias => key === alias || key.includes(alias))) return { name, spec };
  }
  return { name: null, spec: null };
}

function findAllPairs(pairs, canonical) {
  return (pairs || []).filter(p => p.canonical === canonical);
}

function checkAllCells(hr, webhook, inks) {
  const pairs = hr.pairs || [];
  const componentTypePair = findPair(pairs, 'component_type');
  const componentTypeText = componentTypePair && componentTypePair.value ? componentTypePair.value.text : null;
  const { name: specName, spec } = specFor(componentTypeText);
  const applicableFields = spec ? (APPLICABLE_WEBHOOK_FIELDS[specName] || []) : [];
  const foundCanonicals = new Set(pairs.map(p => p.canonical));

  const results = [];

  for (const pair of pairs) {
    const canonical = pair.canonical;
    if (canonical === 'pantone_no') continue; // handled as one grouped entry below
    const labelText = pair.label ? pair.label.text : null;
    const valueText = pair.value ? pair.value.text : null;
    const base = { row: pair.row, col_pair: pair.col_pair, canonical, label: labelText, value: valueText };

    if (canonical === 'component_type') {
      // A recognised component type the SOP has no row for is a gap in the
      // SOP, not a defect in the artwork. It is reported as such so the
      // reviewer knows the SOP-sourced cells below could not be checked.
      results.push({ ...base, source: 'self',
        expected: spec ? specName : Object.keys(COMPONENT_SPECS).join(' | '),
        found: valueText,
        status: spec ? 'pass' : (valueText ? 'no_reference' : 'missing'),
        ...(spec ? {} : { note: 'This component type has no row in the SOP "Standard Legends and Texts" '
          + 'tables, so its Substrate / Printing Overlay / Style / Pantone No. have no reference value. '
          + 'Everything sourced from the Art Creation record is still checked.' }) });
      continue;
    }

    if (WEBHOOK_FIELD_MAP[canonical]) {
      // The list is only used below, to catch a field that is EXPECTED but
      // ABSENT. A cell the artwork actually prints is always compared against
      // the record -- a Mono Carton is not in the SOP at all, and treating its
      // Product Name / AC Reference / Product Code / Barcode as "not
      // applicable" silently dropped four real checks for a whole component
      // type.
      const webhookKey = WEBHOOK_FIELD_MAP[canonical];
      const expected = webhook && webhook[webhookKey] != null ? String(webhook[webhookKey]).trim() : null;
      let status, cmp = null;
      if (!valueText) status = 'missing';
      else if (expected == null) status = 'no_reference';
      else { cmp = compareCellValue(valueText, expected); status = cmp.equal ? 'pass' : 'fail'; }
      results.push({ ...base, source: 'webhook', expected, found: valueText, status,
                     ...(cmp && cmp.difference ? { note: cmp.difference } : {}),
                     ...(cmp && cmp.differences && cmp.differences.length ? { differences: cmp.differences } : {}),
                     ...(cmp && cmp.difference_kind ? { difference_kind: cmp.difference_kind } : {}) });
      continue;
    }

    if (canonical === 'substrate' || canonical === 'printing_overlay') {
      // The SOP's own value wins over everything else. COMPONENT_SPECS holds
      // what the artworks print, which is fine for describing the corpus but
      // cannot judge it -- comparing an Outer Carton's substrate against
      // "[[PLACEHOLDER: SOP wording]]" passed every carton by definition,
      // because that string was taken FROM the cartons. The SOP writes
      // "BOARD-GRADE-X GSM 350 ±10%", and per the user (2026-09-02) that
      // is the standard.
      const sopRow = SOP_CELL_VALUES[specName] || null;
      const sopValue = sopRow ? sopRow[canonical] : null;

      // Material-named substrates (tube) before the grammage path: the SOP
      // states the material list in a different section from the header table.
      if (canonical === 'substrate' && valueText && sopRow
          && Array.isArray(sopRow.substrate_vocabulary)) {
        const rec = constraintRecorder();
        const vsop = sopRow.substrate_vocabulary_sop || sopRow.sop;
        if (substrateVocabularyCheck(valueText, sopRow.substrate_vocabulary, vsop, rec)) {
          const tally = {};
          for (const c of rec.all) tally[c.verdict] = (tally[c.verdict] || 0) + 1;
          results.push({ ...base, source: 'sop', sop_section: vsop,
            expected: sopRow.substrate_vocabulary, found: valueText,
            status: rec.failed.length ? 'fail' : 'pass',
            fields: rec.all,
            reference_note: 'SOP ' + sopRow.sop + ' leaves the Substrate cell blank for '
              + specName + ', so the reference is the material list in SOP ' + vsop + ': '
              + sopRow.substrate_vocabulary.join(' or ') + '. Compared: '
              + (tally.pass || 0) + ' of ' + rec.all.length + ' matched.' });
          continue;
        }
      }

      if (sopValue != null && typeof sopValue === 'string') {
        // Substrate is compared FIELD BY FIELD -- material, grammage and
        // tolerance each get their own verdict -- because the SOP and the
        // artwork type the same board differently ("GSM 350" vs "350GSM").
        if (canonical === 'substrate' && valueText) {
          const rec = constraintRecorder();
          if (substrateFieldChecks(valueText, sopValue, sopRow.sop, rec)) {
            const tally = {};
            for (const c of rec.all) tally[c.verdict] = (tally[c.verdict] || 0) + 1;
            results.push({ ...base, source: 'sop', sop_section: sopRow.sop,
              expected: sopValue, found: valueText,
              status: rec.failed.length ? 'fail' : 'pass',
              fields: rec.all,
              parsed_artwork: parseSubstrate(valueText),
              parsed_sop: parseSubstrate(sopValue),
              reference_note: 'SOP ' + sopRow.sop + ' states this value for ' + specName
                + '. Compared field by field: ' + (tally.pass || 0) + ' of ' + rec.all.length
                + ' matched.' + (sopRow.scope_note ? ' ' + sopRow.scope_note : '') });
            continue;
          }
        }
        const cmp = valueText ? compareCellValue(valueText, sopValue) : null;
        const status = !valueText ? 'missing' : (cmp.equal ? 'pass' : 'fail');
        results.push({ ...base, source: 'sop', sop_section: sopRow.sop,
          expected: sopValue, found: valueText, status,
          ...(cmp && cmp.difference_kind
            ? { difference_kind: cmp.difference_kind, note: cmp.difference }
            : {}),
          reference_note: 'SOP ' + sopRow.sop + ' states this value for ' + specName + '.'
            + (sopRow.scope_note ? ' ' + sopRow.scope_note : '') });
        continue;
      }
      if (!spec) {
        results.push({ ...base, source: 'hardcoded', expected: null, found: valueText, status: 'no_reference', note: 'Component type not recognized -- no spec to compare against.' });
      } else if (spec[canonical] != null && !sopProvenance(specName, canonical).confirmed) {
        const pv = sopProvenance(specName, canonical);
        const cv = conventionFor(specName, canonical);
        if (cv) {
          const cmp = valueText ? compareCellValue(valueText, cv.value) : null;
          const status = !valueText ? 'missing' : (cmp.equal ? 'pass' : 'fail');
          results.push({ ...base, source: 'artwork_convention', expected: cv.value, found: valueText, status,
            convention_support: cv.support,
            ...(cmp && cmp.difference_kind ? { difference_kind: cmp.difference_kind } : {}),
            note: 'Not confirmed in the SOP, so the reference is what the artworks consistently do: '
                + cv.support + '.' + (cv.dissent ? ' ' + cv.dissent + '.' : '')
                + (pv.sop_text ? ' The SOP text reads ' + JSON.stringify(pv.sop_text)
                   + ', which is why this is a convention and not a standard.' : '') });
        } else {
          results.push({ ...base, source: 'sop_unconfirmed', expected: null, found: valueText,
            status: 'no_reference',
            sop_reading: pv.sop_text || null,
            note: pv.why + ' SOP text reads: ' + JSON.stringify(pv.sop_text || '(not located)')
                + '. Artwork reads: ' + JSON.stringify(valueText) + '.' });
        }
      } else if (spec[canonical] == null) {
        // Two different situations were collapsed into not_applicable here, and
        // only one of them is really "does not apply".
        //
        // If the ARTWORK carries a value and the SOP states none, the check
        // applies perfectly well -- a Tube prints "Lami" in a Substrate cell
        // that SOP 2.1.6 leaves blank. There is nothing to compare it to, which
        // is no_reference_data. Calling that not_applicable reads as "nothing to
        // see here" and quietly retires a cell nobody is checking.
        //
        // Only when neither side has a value is the cell genuinely not
        // applicable.
        results.push({ ...base, source: 'hardcoded', expected: null, found: valueText,
          status: valueText ? 'no_reference' : 'not_applicable',
          note: valueText
            ? 'The artwork states ' + JSON.stringify(valueText) + ' here, but the SOP '
              + 'leaves this cell blank for ' + specName + ', so there is no reference '
              + 'value to compare it against. The value is reported, not graded.'
            : `Not a fixed-value field for ${specName}, and the artwork leaves it blank.` });
      } else {
        const cmp = valueText ? compareCellValue(valueText, spec[canonical]) : null;
        const status = !valueText ? 'missing' : (cmp.equal ? 'pass' : 'fail');
        results.push({ ...base, source: 'hardcoded', expected: spec[canonical], found: valueText, status,
          ...(cmp && cmp.difference_kind ? { difference_kind: cmp.difference_kind, note: cmp.difference } : {}) });
      }
      continue;
    }

    if (canonical === 'style') {
      // Style names a construction/pack FORMAT ("Alu PVC Blister", "Side Open
      // Side Open"), not a proper noun -- so a pure case or hyphenation
      // difference is not a different format, only a different way of
      // typesetting the same one. Confirmed 2026-09-16 against a real
      // execution where the Art Creation record's pack_type read "ALU PVC
      // Blister" and the artwork printed "Alu PVC Blister" -- same format,
      // failed anyway because compareCellValue() (shared with fields where
      // case DOES matter, like Product Name) never treats a classified
      // difference as equal. Only a 'value' difference is graded as a real
      // mismatch here.
      const styleEqual = (cmp) => cmp.equal || cmp.difference_kind !== 'value';
      if (spec && spec.style_from_webhook) {
        const key = spec.style_from_webhook;
        const expected = webhook && webhook[key] != null && String(webhook[key]).trim() !== ''
          ? String(webhook[key]).trim() : null;
        let status, cmp = null;
        if (!valueText) status = 'missing';
        else if (expected == null) status = 'no_reference';
        else { cmp = compareCellValue(valueText, expected); status = styleEqual(cmp) ? 'pass' : 'fail'; }
        results.push({ ...base, source: 'webhook', expected, found: valueText, status,
          ...(cmp && cmp.difference_kind ? { difference_kind: cmp.difference_kind } : {}),
          note: (cmp && !cmp.equal && cmp.difference_kind === 'value' ? cmp.difference + ' ' : '')
              + 'Compared against the Art Creation record field ' + key + '.',
        });
        continue;
      }
      if (spec && spec.style_allowed) {
        // Compare against each allowed value and keep the closest, so a
        // near-miss is reported against the value it nearly matched rather
        // than against a bare list. "Top Open Botttom Paste" reads as a typo
        // of "[[PLACEHOLDER: SOP wording]]", which a list alone never showed.
        let best = null;
        for (const v of spec.style_allowed) {
          const c = compareCellValue(valueText, v);
          if (styleEqual(c)) { best = { v, c }; break; }
          if (!best || (c.difference_kind !== 'value' && best.c.difference_kind === 'value')) best = { v, c };
        }
        const status = !valueText ? 'missing' : (best && styleEqual(best.c) ? 'pass' : 'fail');
        results.push({ ...base, source: 'hardcoded_enum', expected: spec.style_allowed, found: valueText, status,
          ...(best && !styleEqual(best.c)
            ? { closest_allowed: best.v, difference_kind: best.c.difference_kind,
                note: 'Closest allowed value is "' + best.v + '".' }
            : {}) });
      } else {
        results.push({ ...base, source: 'hardcoded_enum', expected: null, found: valueText, status: 'no_reference', note: `No confirmed valid Style list for ${specName || 'this component type'} yet.` });
      }
      continue;
    }

    // SHELF LIFE (2026-09-17, per the team): this cell -- Insert row 6 only,
    // per main.py's own comment -- fell through to "structural only, no
    // reference exists" on every execution (confirmed against exec #####:
    // cell read "30 month", verdict not_applicable). Two independent
    // references exist on the Art Creation record and neither was ever
    // checked: shelf_life_months is the CRM's own value, and
    // generic_shelf_life_months is GPMI's (confirmed by the team 2026-09-17 --
    // NOT a "generic reference product" field despite the name). The Insert's
    // own PRINTED shelf-life text ("Vida útil: 36 meses") is the fourth leg
    // and is cross-checked separately in Component Compliance, where the
    // Insert body text is actually in scope (this file only ever sees the
    // header table, never the artwork body -- see the `item[key] =
    // reconstructedByPage[key].header` unwrap at the bottom of this file).
    if (canonical === 'shelf_life') {
      // Tolerant of "30 month" / "36 months" / "36 meses" -- the wording is
      // not the point, same as Style's case-insensitivity: only the NUMBER is
      // graded, matching how Pantone accepts a colour name it does not police
      // the spelling of.
      const monthsFrom = (text) => {
        const m = String(text || '').match(/([\d.]+)\s*(?:months?|meses?)\b/i);
        return m ? parseFloat(m[1]) : null;
      };
      const found = monthsFrom(valueText);
      const crm = webhook && webhook.shelf_life_months != null && webhook.shelf_life_months !== ''
        ? Number(webhook.shelf_life_months) : null;
      const gpmi = webhook && webhook.generic_shelf_life_months != null && webhook.generic_shelf_life_months !== ''
        ? Number(webhook.generic_shelf_life_months) : null;
      const refs = [];
      if (crm != null && !Number.isNaN(crm)) refs.push({ against: 'CRM (shelf_life_months)', value: crm });
      if (gpmi != null && !Number.isNaN(gpmi)) refs.push({ against: 'GPMI (generic_shelf_life_months)', value: gpmi });

      if (!valueText) {
        results.push({ ...base, source: refs.length ? 'webhook' : 'structural_only',
          expected: refs.length ? refs.map(r => r.value).join(' / ') : null, found: null, status: 'missing' });
        continue;
      }
      if (!refs.length) {
        results.push({ ...base, source: 'structural_only', expected: null, found: valueText, status: 'present',
          note: 'Neither shelf_life_months (CRM) nor generic_shelf_life_months (GPMI) is set on this '
              + 'record, so only presence can be reported.' });
        continue;
      }
      const mismatched = refs.filter(r => r.value !== found);
      const status = found == null ? 'needs_review' : (mismatched.length ? 'fail' : 'pass');
      results.push({ ...base, source: 'webhook',
        expected: refs.map(r => r.against + ' = ' + r.value + ' month(s)').join('; '),
        found: valueText, status,
        checks: refs.map(r => ({ against: r.against, value: r.value, equal: found != null && r.value === found })),
        ...(found == null
          ? { note: 'Could not read a number of months from the header cell (' + JSON.stringify(valueText) + ').' }
          : mismatched.length
            ? { note: 'Header cell reads ' + found + ' month(s); ' + mismatched.map(r => r.against + ' says ' + r.value).join(', ') + '.' }
            : {}) });
      continue;
    }

    // VERSION has a reference after all: the artwork prints it inside its own
    // AC reference ("AC0000"), so the header cell can be cross-checked
    // against the pack. It is NOT the webhook's slt_version -- that field is
    // the version of the Standard Legends and Texts DOCUMENT (constant "2" on
    // every execution measured, while header versions ran 2, 3 and 5), so
    // comparing the two would fail almost every artwork for no reason.
    if (canonical === 'version') {
      // TWO references, and both are checked when both exist:
      //   record   body.version -- added to the payload 2026-09-04. This is the
      //            approved version, so it is the authority.
      //   artwork  the version inside the AC reference the pack prints
      //            ("AC0000"). An internal cross-check: if the header cell
      //            and the AC reference disagree, someone bumped one and not
      //            the other.
      // NOT body.slt_version -- that is the Standard Legends DOCUMENT version,
      // constant "2" on every execution measured while header versions ran
      // 2, 3 and 5. Comparing against it would fail almost every artwork.
      const recVersion = webhook && webhook.version != null && String(webhook.version).trim() !== ''
        ? String(webhook.version).trim() : null;
      const combined = (hr.ac_reference_computed || {}).header_combined
        || (hr.ac_reference_computed || {}).on_pack_instance || null;
      const m = combined ? String(combined).match(/V\.?\s*(\d+)/i) : null;
      const onPack = m ? m[1] : null;

      if (!valueText) {
        results.push({ ...base, source: recVersion ? 'webhook' : 'artwork',
          expected: recVersion || onPack, found: null, status: 'missing' });
        continue;
      }
      if (recVersion) {
        const cmp = compareCellValue(String(valueText).trim(), recVersion);
        results.push({ ...base, source: 'webhook',
          expected: recVersion, found: valueText,
          status: cmp.equal ? 'pass' : 'fail',
          reference_note: 'Art Creation record field "version"'
            + (onPack ? '; the pack also prints ' + combined : ''),
          ...(onPack && onPack !== String(valueText).trim()
            ? { on_pack_version: onPack,
                note: 'The header cell and the AC reference printed on the artwork disagree: cell says "'
                  + String(valueText).trim() + '", the pack prints ' + combined + '.' }
            : {}),
          ...(!cmp.equal ? { difference_kind: cmp.difference_kind, note: cmp.difference } : {}) });
        continue;
      }
      if (onPack) {
        const cmp = compareCellValue(String(valueText).trim(), onPack);
        results.push({ ...base, source: 'artwork',
          expected: onPack, found: valueText,
          status: cmp.equal ? 'pass' : 'fail',
          reference_note: 'The version printed inside the AC reference on this artwork (' + combined
            + '). The Art Creation record carried no "version" field on this run.',
          ...(!cmp.equal ? { difference_kind: cmp.difference_kind, note: cmp.difference } : {}) });
        continue;
      }
      results.push({ ...base, source: 'none', expected: null, found: valueText,
        status: 'no_reference',
        note: 'Neither the Art Creation record nor an AC reference on the artwork supplied a version to '
            + 'check this cell against.' });
      continue;
    }

    // dimension, repeat, printing_zone, dia_of_tube, etc. -- no external
    // reference exists (not in webhook, not SOP-hardcoded) -- structural
    // presence check only.
    results.push({ ...base, source: 'structural_only', expected: null, found: valueText, status: valueText ? 'present' : 'missing' });
  }

  // Pantone No. -- TWO separate questions, per the user 2026-09-02:
  //
  //   scope    every colour declared in the header must be one the SOP names.
  //            The SOP's whole vocabulary is [[PLACEHOLDER: SOP wording]] and PANTONE PRO.
  //            BLUE C (all 28 "Pantone" mentions checked). Anything else is
  //            out of scope -- notably PANTONE 185 C, which the artworks print
  //            for "VENTA BAJO PRESCRIPCION MEDICA" but the SOP never mentions.
  //
  //   coverage every ink actually used on the page must be declared. A red
  //            printed but not declared is the case that matters: the swatch
  //            only appears when the artwork carries that colour, so a missing
  //            declaration is a real defect rather than a formatting choice.
  //
  // Both are reported for every row, passing or failing, with the SOP section
  // cited -- this used to grade against "11 of 12 Outer Cartons", which
  // describes the corpus but cannot judge it.
  const pantonePairs = findAllPairs(pairs, 'pantone_no');
  if (pantonePairs.length) {
    const sopRow = SOP_CELL_VALUES[specName] || null;
    const sopSection = sopRow ? sopRow.sop : '2.1';
    const vocabKeys = SOP_PANTONE_VOCABULARY.map(pantoneKey);
    const declared = pantonePairs
      .map(p => (p.value ? p.value.text : null))
      .filter(t => t && String(t).trim());

    // ---- ONE ROW PER PANTONE CELL, and every check inside its own row ----
    //
    // The header carries one "Pantone No." cell per colour -- SOP 2.1.1 lays out
    // three of them, filling the first with [[PLACEHOLDER: SOP wording]] and leaving the
    // other two blank. The report used to add two further rows for checks that
    // are about the component rather than any one cell; they carried no row or
    // column, so they pointed at nothing on the artwork and read as two extra
    // Pantone cells that do not exist. Those checks are now stated inside the
    // cells, against the evidence they were always derived from.
    //
    // Three checks per cell, which are the three things a cell asserts:
    //   the NAME, the COLOUR printed beside it, and that colour's HEX.
    const inkList = Array.isArray(inks) ? inks : [];
    const usedInks = inkList.filter(i => i.family && i.family !== 'white');
    const declaredFamilies = new Set();
    for (const d of declared) {
      const f = familyForName(d);
      if (f) declaredFamilies.add(f.family);
    }
    const undeclared = usedInks.filter(i => !declaredFamilies.has(i.family));
    const sopWanted = sopRow && sopRow.pantone_no ? sopRow.pantone_no : null;
    const missingFromSop = sopWanted
      ? sopWanted.filter(v => declared.map(pantoneKey).indexOf(pantoneKey(v)) < 0)
      : [];

    pantonePairs.forEach((p, idx) => {
      const text = p.value ? p.value.text : null;
      const hex = p.value && p.value.swatch ? p.value.swatch.fill_color_hex : null;
      const printedFamily = hex ? inkFamily(hex) : null;
      const inScope = text ? vocabKeys.indexOf(pantoneKey(text)) >= 0 : null;
      const src = { source: 'SOP ' + sopSection, source_kind: 'sop' };
      const fields = [];

      // 1. the name
      const asWritten = SOP_PANTONE_VOCABULARY
        .filter(v => SOP_PANTONE_AS_WRITTEN[v])
        .map(v => SOP_PANTONE_AS_WRITTEN[v] + ' = ' + v);
      const accepted = text && !inScope ? acceptedOutsideSop(text) : null;
      fields.push({
        constraint: 'the name is a colour permitted on this artwork',
        spec: accepted
          ? { value: accepted.name, source: 'accepted outside the SOP', source_kind: 'record' }
          : { value: SOP_PANTONE_VOCABULARY.join(' or '), ...src },
        measured: {
          value: text || '(this cell carries no colour name)',
          measured_against: accepted
            ? 'a colour accepted for these artworks even though the SOP does not list it'
            : 'the only colour names anywhere in the SOP'
              + (asWritten.length ? ', where the SOP writes ' + asWritten.join(' and ') : ''),
        },
        verdict: !text ? 'fail' : inScope || accepted ? 'pass' : 'fail',
        ...(accepted
          ? { note: accepted.why }
          : text && !inScope
            ? { note: 'The SOP names only ' + SOP_PANTONE_VOCABULARY.join(' and ')
                      + ' across the whole document, so this colour has no SOP authority.' }
            : {}),
      });

      // 2. the colour printed beside the name
      const want = text ? familyForName(text) : null;
      if (!hex) {
        fields.push({
          constraint: 'the colour printed beside the name matches it',
          spec: { value: null, source: null, source_kind: 'none' },
          measured: { value: 'no colour patch found in this cell' },
          verdict: 'no_reference_data',
          note: 'The cell prints no colour patch, so there is nothing to compare the name against.',
        });
      } else if (!want) {
        fields.push({
          constraint: 'the colour printed beside the name matches it',
          spec: { value: null, source: null, source_kind: 'none' },
          measured: {
            value: printedFamily,
            measured_against: 'the hue of the colour patch, ' + hex,
          },
          verdict: 'no_reference_data',
          note: 'The name ' + JSON.stringify(text || '') + ' does not say what hue it should be '
              + 'and the SOP does not list it, so the printed colour is reported and not graded.',
        });
      } else {
        const agrees = want.family === printedFamily;
        fields.push({
          constraint: 'the colour printed beside the name matches it',
          spec: {
            value: want.family,
            ...(want.from === 'the SOP colour list'
              ? src
              : want.from === 'the published Pantone colour'
                ? { source: 'the published Pantone colour, not the SOP', source_kind: 'none' }
                : { source: 'the colour word in the name in this cell', source_kind: 'artwork' }),
          },
          measured: {
            value: printedFamily,
            measured_against: 'the hue of the colour patch, ' + hex
                            + ', against ' + want.from,
          },
          // Always graded, whatever the name is. This compares the cell against
          // ITSELF -- a cell that names one colour and prints another is
          // inconsistent no matter what any standard says, and exactly one of
          // the two has to be wrong. Grading it as needs_review because the
          // name happened to be outside the SOP understated a real defect:
          // r8c2 declares "Process Pink" over a blue patch, and it is the NAME
          // that is wrong (confirmed 2026-09-04).
          verdict: agrees ? 'pass' : 'fail',
          ...(agrees
            ? {}
            : { note: 'The cell says ' + JSON.stringify(text) + ' but the patch beside it is '
                    + printedFamily + ' (' + hex + '). One of the two is wrong: either the '
                    + 'name is being corrected to match the ink, or the ink is being '
                    + 'corrected to match the name.' }),
        });
      }

      // 3. the hex of that colour, against what this Pantone actually prints as
      const hexM = text && hex ? pantoneHexMatch(text, hex) : null;
      if (!hexM) {
        fields.push({
          constraint: 'hex of the colour patch',
          spec: { value: null, source: null, source_kind: 'none' },
          measured: {
            value: hex || '(no colour patch)',
            measured_against: hex
              ? 'read from the fill of the patch printed in this cell'
              : 'this cell prints no patch',
          },
          verdict: 'present',
          note: hex
            ? 'Reported, not graded: no measured hex is on record for '
              + JSON.stringify(text || '') + ', so there is nothing to compare it against.'
            : 'This cell prints no colour patch.',
        });
      } else {
        fields.push({
          constraint: 'the colour patch prints the hex this Pantone prints as',
          spec: {
            value: hexM.accepted.join(' or '),
            source: 'measured across the artwork corpus, not the SOP',
            source_kind: 'record',
          },
          measured: {
            value: hex,
            measured_against:
              'the nearest accepted value ' + hexM.ref + ', which it differs from by '
              + hexM.distance + ' on its worst channel; up to '
              + PANTONE_HEX_TOL_CHANNEL + ' is treated as the same ink',
            nearest_reference_hex: hexM.ref,
            channel_distance: hexM.distance,
          },
          verdict: hexM.within ? 'pass' : 'fail',
          ...(hexM.within
            ? {}
            : { note: 'Further from every accepted value than a rendering difference '
                    + 'accounts for, so this is a different ink rather than the same one '
                    + 'printed differently.' }),
        });
      }

      // ---- the component-wide facts, stated on the last cell ----
      if (idx === pantonePairs.length - 1) {
        if (sopWanted) {
          fields.push({
            constraint: 'across all ' + pantonePairs.length
                      + ' Pantone cells: every colour the SOP names for this component is declared',
            spec: { value: sopWanted.join(', '), ...src },
            measured: {
              value: declared.length ? declared.join(', ') : '(nothing declared)',
              measured_against: 'the names in all ' + pantonePairs.length + ' Pantone cells together',
            },
            verdict: missingFromSop.length ? 'fail' : 'pass',
            ...(missingFromSop.length
              ? { note: 'Not declared anywhere in the header: ' + missingFromSop.join(', ') + '.' }
              : {}),
          });
        }
        if (usedInks.length) {
          fields.push({
            constraint: 'across all ' + pantonePairs.length
                      + ' Pantone cells: every ink printed on the page is declared',
            spec: { value: 'one of these cells for each ink family used',
                    source: 'the inks actually printed on the page', source_kind: 'artwork' },
            measured: {
              value: undeclared.length
                ? 'printed but not declared: '
                  + undeclared.map(i => i.family + ' ' + i.hex + ' (' + i.spans + ' span(s))').join(', ')
                : 'all ' + usedInks.length + ' ink families used are declared',
              measured_against: 'every ink family found on the page ('
                + usedInks.map(i => i.family).join(', ') + ') against the families these cells name ('
                + ([...declaredFamilies].join(', ') || 'none') + ')',
            },
            verdict: undeclared.length ? 'fail' : 'pass',
            ...(undeclared.length
              ? { note: 'A colour patch only appears when the artwork carries that colour, so an ink '
                      + 'with no declaration is a gap in the header rather than a styling choice.' }
              : {}),
          });
        }
      }

      const failed = fields.filter(f => f.verdict === 'fail').length;
      results.push({
        row: p.row, col_pair: p.col_pair,
        canonical: 'pantone_no',
        label: p.key ? p.key.text : 'Pantone No.',
        value: text,
        constraint: 'this Pantone cell: name, colour and hex',
        source: 'sop',
        sop_section: sopSection,
        expected: SOP_PANTONE_VOCABULARY,
        found: { name: text, hex, ink_family: printedFamily },
        fields,
        status: failed ? 'fail' : 'pass',
        reference_note: 'SOP ' + sopSection + ' names the colours permitted for this component. '
          + 'Checked ' + fields.length + ' things in this cell: '
          + (fields.length - failed) + ' matched.',
      });
    });
  }

  // ── Expected-but-entirely-absent fields ──────────────────────────────────
  // Everything above only reports on fields that HAD a pair to inspect. A
  // field the spec requires but that never got extracted at all (genuine
  // artwork defect, or an extraction miss) would otherwise never appear in
  // this list -- not as a fail, not as anything. That's not "no problem",
  // that's a silent gap: an expected field that's truly missing IS a
  // compliance failure and must show up as one.
  if (!componentTypePair) {
    results.push({
      canonical: 'component_type', source: 'self', expected: Object.keys(COMPONENT_SPECS).join(' | '), found: null, status: 'missing',
      note: 'No Component Type field was found in the reconstructed header at all.',
    });
  }
  if (spec) {
    for (const field of applicableFields) {
      if (foundCanonicals.has(field)) continue;
      const webhookKey = WEBHOOK_FIELD_MAP[field];
      const expected = webhook && webhook[webhookKey] != null ? String(webhook[webhookKey]).trim() : null;
      results.push({
        canonical: field, source: 'webhook', expected, found: null, status: 'missing',
        note: `Expected on ${specName}'s own SOP table but no ${field} cell was found in the reconstructed header at all.`,
      });
    }
    if (spec.substrate != null && sopProvenance(specName, 'substrate').confirmed && !foundCanonicals.has('substrate')) {
      results.push({ canonical: 'substrate', source: 'hardcoded', expected: spec.substrate, found: null, status: 'missing', note: `Expected on ${specName}'s own SOP table but no Substrate cell was found at all.` });
    }
    if (spec.printing_overlay != null && !foundCanonicals.has('printing_overlay')) {
      results.push({ canonical: 'printing_overlay', source: 'hardcoded', expected: spec.printing_overlay, found: null, status: 'missing', note: `Expected on ${specName}'s own SOP table but no Printing Overlay cell was found at all.` });
    }
    if (spec.style_from_webhook && !foundCanonicals.has('style')) {
      const key = spec.style_from_webhook;
      results.push({ canonical: 'style', source: 'webhook',
        expected: webhook && webhook[key] != null ? String(webhook[key]).trim() : null,
        found: null, status: 'missing',
        note: `Expected on ${specName}'s own SOP table but no Style cell was found at all.` });
    }
    if (spec.style_allowed && !foundCanonicals.has('style')) {
      results.push({ canonical: 'style', source: 'hardcoded_enum', expected: spec.style_allowed, found: null, status: 'missing', note: `Expected on ${specName}'s own SOP table but no Style cell was found at all.` });
    }
  }

  return results;
}

function checkOnePage(hr, webhook, specs, inks) {
  if (!hr || !hr.pairs || !hr.pairs.length) {
    return { page_number: hr && hr.page_number, page_name: hr && hr.page_name, query_results: [], cell_verifications: [], overall_status: 'inconclusive' };
  }
  const query_results = [check1_8(hr, specs['1-8']), check1_13(hr, specs['1-13']), check1_14(hr), check1_19(hr), check1_43(hr, webhook), check1_48(hr, webhook)];
  const cell_verifications = checkAllCells(hr, webhook, inks);
  return { page_number: hr.page_number, page_name: hr.page_name, query_results, cell_verifications };
}

function checkAllQueries(item, webhook, allQueries, inksByPage) {
  const pageKeys = Object.keys(item).filter(k => /^page\d+$/.test(k));
  // FIX 2026-11-23 (AC ##### foil): the extractor sometimes reports the header bbox of ONE cell
  // (45 x 12 mm) with source 'drawn_border' while cells_mm spans the whole 180 x 48 mm table
  // (row_heights_mm even ends negative). Rebuild the bbox from the cells union when they disagree.
  for (const k of pageKeys) {
    const hr0 = item[k];
    if (!hr0 || !Array.isArray(hr0.cells_mm) || hr0.cells_mm.length < 4 || !Array.isArray(hr0.table_bbox_mm)) continue;
    const cs = hr0.cells_mm.filter(c => Array.isArray(c) && c.length === 4 && c.every(Number.isFinite));
    if (cs.length < 4) continue;
    const u = [Math.min(...cs.map(c => c[0])), Math.min(...cs.map(c => c[1])), Math.max(...cs.map(c => c[2])), Math.max(...cs.map(c => c[3]))];
    const bb = hr0.table_bbox_mm;
    const r2 = v => Math.round(v * 100) / 100;
    if ((u[2] - u[0]) - (bb[2] - bb[0]) > 5 || (u[3] - u[1]) - (bb[3] - bb[1]) > 5) {
      hr0.table_bbox_mm_original = bb.slice();
      hr0.table_bbox_mm = [r2(Math.round(u[0])), r2(u[1]), r2(Math.round(u[2])), r2(u[3])];
      hr0.table_width_mm = r2(hr0.table_bbox_mm[2] - hr0.table_bbox_mm[0]);
      hr0.table_height_mm = r2(hr0.table_bbox_mm[3] - hr0.table_bbox_mm[1]);
      hr0.left_from_page_left_mm = hr0.table_bbox_mm[0];
      hr0.right_from_page_left_mm = hr0.table_bbox_mm[2];
      hr0.top_from_page_top_mm = hr0.table_bbox_mm[1];
      hr0.bottom_from_page_top_mm = hr0.table_bbox_mm[3];
      hr0.table_bbox_source = 'cells_union (extractor bbox rejected)';
    }
  }
  const pageResults = pageKeys.map(key => {
    const hr = item[key];
    // Resolve this page's OWN rules from the live query set, by its component
    // type -- a Foil is not graded against a carton's row count.
    const ctPair = hr && findPair(hr.pairs, 'component_type');
    const componentType = ctPair && ctPair.value ? ctPair.value.text : null;
    const byRule = liveQueriesFor(allQueries, componentType);
    const specs = {};
    LIVE_QUERY_TEXT = {};
    for (const [ruleId, q] of byRule.entries()) {
      specs[ruleId] = parseSpec(q.Query);
      LIVE_QUERY_TEXT[ruleId] = q.Query;
    }
    const res = checkOnePage(hr, webhook, specs, (inksByPage || {})[key]);
    res.component_type = componentType;
    res.rules_matched = byRule.size;
    if (!byRule.size) res.spec_note =
      `No query rows matched component type ${JSON.stringify(componentType)}; thresholds could not be resolved.`;
    return res;
  });

  // 1-13's "no repeat component name across pages" constraint -- cross-page,
  // Insert exempted. Injected into every page's own 1-13 result so each
  // page's compliance record is still self-contained.
  const seen = new Map(); // normalized component_type text -> [page_name...]
  for (const key of pageKeys) {
    const hr = item[key];
    if (!hr || !hr.pairs) continue;
    if ((hr.page_name || '').toLowerCase().includes('insert')) continue;
    const ctPair = findPair(hr.pairs, 'component_type');
    const text = ctPair && ctPair.value ? norm(ctPair.value.text) : null;
    if (!text) continue;
    if (!seen.has(text)) seen.set(text, []);
    seen.get(text).push(hr.page_name);
  }
  const repeated = [...seen.entries()].filter(([, pages]) => pages.length > 1);
  if (repeated.length) {
    for (const pr of pageResults) {
      const q13 = pr.query_results && pr.query_results.find(q => q.rule_id === '1-13');
      if (!q13) continue;
      for (const [text, pages] of repeated) {
        q13.failed_constraints.push({
          constraint: 'component name must not repeat across pages (Insert exempted)',
          found: `"${text}" appears on: ${pages.join(', ')}`,
        });
        q13.verdict = 'fail';
      }
    }
  }

  // 1-43's "or from any other component" -- the SAME full AC reference +
  // version value must appear on every page/component that has one.
  const combinedValues = new Map(); // page_name -> header_combined
  for (const key of pageKeys) {
    const hr = item[key];
    const ac = hr && hr.ac_reference_computed;
    if (ac && ac.header_combined) combinedValues.set(hr.page_name, ac.header_combined);
  }
  const distinctCombined = new Set(combinedValues.values());
  if (distinctCombined.size > 1) {
    for (const pr of pageResults) {
      const q43 = pr.query_results && pr.query_results.find(q => q.rule_id === '1-43');
      if (!q43) continue;
      const allFound = [...combinedValues.entries()].map(([p, v]) => `${p}: ${v}`).join(' | ');
      q43.failed_constraints.push({
        constraint: 'AC reference + version must be identical across all components',
        found: allFound,
      });
      // The failing property must also be a visible row. Without it the page that is
      // itself correct (the carton, AC0000) showed "4 of 4 properties correct" and a rule
      // verdict of fail, with nothing to say what failed. Name the component(s) that
      // differ from the majority value (the Insert printing AC0000, a leftover).
      const tally = new Map();
      for (const v of combinedValues.values()) tally.set(v, (tally.get(v) || 0) + 1);
      const majority = [...tally.entries()].sort((x, y) => y[1] - x[1])[0][0];
      const odd = [...combinedValues.entries()].filter(([, v]) => v !== majority)
        .map(([pn, v]) => `${pn} prints ${v}`).join('; ');
      if (Array.isArray(q43.constraints)) {
        q43.constraints.push({
          constraint: 'AC reference + version identical across all components',
          spec: majority,
          measured: odd || allFound,
          verdict: 'fail',
        });
        if (q43.constraint_summary) {
          q43.constraint_summary.failed = (q43.constraint_summary.failed || 0) + 1;
          q43.constraint_summary.of = (q43.constraint_summary.of || 0) + 1;
        }
      }
      q43.verdict = 'fail';
    }
  }

  for (const pr of pageResults) {
    // Nothing checked is NOT a pass. A technical-drawing page has no tabular
    // header and matches no rules, so reporting "pass" would quietly assert it
    // had been reviewed and found compliant.
    if (!pr.query_results.length && !(pr.cell_verifications || []).length) {
      pr.overall_status = 'not_applicable';
      continue;
    }
    // A header printed as outlines has no text layer: the extractor read its words by OCR (header.from_outlined_ocr), so some values
    // are misread or absent and no font size exists. A failure that rests on those readings is not a defect of the artwork: it is
    // reported as needs_review (look at the header), never as fail (AC0000 carton, 23 Nov 2026).
    const ocrHeader = !!(item['page' + pr.page_number] && item['page' + pr.page_number].from_outlined_ocr);
    if (ocrHeader) {
      const why = 'The header of this page is printed as outlines; its words were read by OCR, so values can be misread or missing and no font size exists. Check the header by eye.';
      for (const q of pr.query_results) if (q.verdict === 'fail') { q.verdict = 'needs_review'; q.ocr_header_note = why; }
      for (const cv of (pr.cell_verifications || [])) if (cv.status === 'fail' || cv.status === 'missing') { cv.status = 'needs_review'; cv.ocr_header_note = why; }
    }
    const queryFail = pr.query_results.some(q => q.verdict === 'fail');
    // 'missing' counts as a failure here too -- an expected-but-absent field
    // is a real compliance problem, not a neutral/skippable state.
    const cellFail = (pr.cell_verifications || []).some(c => c.status === 'fail' || c.status === 'missing');
    pr.overall_status = (queryFail || cellFail) ? 'fail' : 'pass';
  }
  return pageResults;
}

// ── Uniform evidence schema, for the header node ───────────────────────────
//
// The component node emits every check in one shape; this brings the header
// node into the same dialect so the report speaks one language and a reader can
// tell an SOP requirement from a record cross-check at a glance.
//
// It is a CONVERSION, not a rewrite. Each check keeps producing what it always
// did -- `constraints[]` on the composite rules, `cell_verifications` with their
// own status words -- and this maps that onto:
//
//   { constraint, verdict,
//     expected: { value, source, source_kind }, found: { value, ... } }
//
// The old fields stay untouched, so nothing downstream breaks.
const SRC = {
  sop:     (section, note) => ({ source: 'SOP ' + section, source_kind: 'sop',
                                 ...(note ? { source_note: note } : {}) }),
  webhook: (field)  => ({ source: 'Art Creation record field "' + field + '"', source_kind: 'record' }),
  query:   (ruleId) => ({ source: 'query ' + ruleId + ' text', source_kind: 'query' }),
  artwork: (what)   => ({ source: 'the artwork itself (' + what + ')', source_kind: 'artwork' }),
  none:    (why)    => ({ source: null, source_kind: 'none', source_note: why }),
};

// Which reference each composite constraint is measured against. Everything in
// 1-8/1-13/1-14 is a threshold parsed from the live query text -- that is the
// whole point of the spec-driven node -- while 1-43 and 1-48 cross-check the
// header against the Art Creation record.
const HEADER_CONSTRAINT_SOURCE = {
  '1-8':  () => SRC.query('1-8'),
  '1-13': () => SRC.query('1-13'),
  '1-14': () => SRC.query('1-14'),
  '1-43': (name) => /approved Art Creation record/i.test(name) ? SRC.webhook('ac_reference')
        : /on-pack/i.test(name) ? SRC.artwork('the rotated AC reference printed on the pack')
        : SRC.query('1-43'),
  '1-48': (name) => /Art Creation record/i.test(name) ? SRC.webhook('d_code') : SRC.query('1-48'),
};

// Cell sources, in the node's own vocabulary, mapped onto the closed set.
function cellSource(cell) {
  const src = String(cell.source || '');
  if (src.startsWith('webhook')) {
    const field = WEBHOOK_FIELD_MAP[cell.canonical] || cell.canonical;
    return SRC.webhook(field);
  }
  if (src === 'artwork_convention')
    return { ...SRC.artwork('what the artworks consistently do'),
             source_note: cell.convention_support
               ? 'Not confirmed in the SOP. Observed on ' + cell.convention_support + '.'
               : 'Not confirmed in the SOP; taken from consistent practice.' };
  if (src === 'sop_unconfirmed')
    return SRC.none('The SOP text could not be confirmed for this field'
                    + (cell.sop_reading ? '; it reads ' + JSON.stringify(cell.sop_reading) : '') + '.');
  if (src === 'hardcoded' || src === 'hardcoded_enum')
    return SRC.sop('"Standard Legends and Texts" 2.1.x');
  // A plain 'sop' had no branch, so every Pantone cell -- which is exactly the
  // set of cells that DOES carry an SOP section -- reported "reference source
  // not recorded" while holding the section in sop_section all along.
  if (src === 'sop')
    return SRC.sop(cell.sop_section || '2.1');
  if (src === 'artwork')
    return SRC.artwork('the inks actually printed on the page');
  if (src === 'self')
    return SRC.artwork('the Component Type cell itself');
  if (src === 'structural_only')
    return SRC.none('No reference exists for this field in the SOP or the Art Creation record; '
                  + 'only its presence can be reported.');
  return SRC.none('reference source not recorded');
}

// Cell status words -> the shared verdict vocabulary.
const CELL_VERDICT = {
  pass: 'pass', fail: 'fail', mismatch: 'fail', missing: 'fail',
  present: 'not_applicable', no_reference: 'no_reference_data',
  not_applicable: 'not_applicable',
};

function headerEvidence(page) {
  for (const r of page.query_results || []) {
    if (Array.isArray(r.evidence) && r.evidence.length) continue;
    const pick = HEADER_CONSTRAINT_SOURCE[r.rule_id] || (() => SRC.query(r.rule_id));
    const ev = [];

    for (const c of r.constraints || []) {
      const exp = c.spec == null
        ? SRC.none('No threshold for this property was readable in the query text.')
        : { value: c.spec, ...pick(c.constraint) };
      ev.push({
        constraint: c.constraint,
        verdict: c.verdict,
        expected: exp,
        found: { value: c.measured,
                 measured_against: c.spec == null ? null
                   : 'the header table as reconstructed from the artwork' },
      });
    }

    // Rules with no constraints array still get one entry, so every rule in the
    // report has the same shape rather than some having none.
    if (!ev.length) {
      const fc = r.failed_constraints || [];
      if (fc.length) {
        for (const f of fc) ev.push({
          constraint: f.constraint || 'constraint not named',
          verdict: 'fail',
          expected: f.spec !== undefined || f.required !== undefined
            ? { value: f.spec !== undefined ? f.spec : f.required, ...pick(f.constraint || '') }
            : pick(f.constraint || ''),
          found: { value: f.found, ...(f.cell ? { cell: f.cell } : {}) },
        });
      } else {
        ev.push({
          constraint: r.note || 'all constraints of this rule were satisfied',
          verdict: r.verdict,
          expected: pick(''),
          found: r.found !== undefined && r.found !== null ? { value: r.found } : null,
        });
      }
    }
    r.evidence = ev;
    r.evidence_summary = ev.reduce((a, e) => (a[e.verdict] = (a[e.verdict] || 0) + 1, a), { of: ev.length });
    r.evidence_source = 'native';
  }

  // Cells: the same shape, so a header cell and a component check read alike.
  for (const c of page.cell_verifications || []) {
    if (c.evidence) continue;
    const verdict = CELL_VERDICT[String(c.status)] || 'not_applicable';
    const source = cellSource(c);
    c.evidence = [{
      constraint: (c.label || c.canonical) + ' must match its reference',
      verdict,
      expected: c.expected == null || c.expected === ''
        ? source
        : { value: c.expected, ...source },
      found: {
        value: c.found == null ? c.value : c.found,
        cell: 'r' + c.row + ' c' + c.col_pair,
        measured_against: c.expected == null || c.expected === ''
          ? null
          : (source.source || 'its reference'),
        ...(c.differences ? { differences: c.differences } : {}),
        ...(c.difference_kind ? { difference_kind: c.difference_kind } : {}),
      },
    }];
    // The structured source, alongside the flat one the report already reads.
    c.source_kind = source.source_kind;
    c.source_label = source.source;
    if (source.source_note) c.source_note = source.source_note;
  }
  return page;
}

// Extract PDF Metadata returns the header reconstruction in a top-level
// `reconstructed` object, separate from each page's raw extraction (so the
// artwork-level reconstruction can sit beside it). Unwrap that into the flat
// { page1: <header reconstruction>, ... } shape checkAllQueries expects.
const raw = $input.first().json;
const webhookBody = $('Artwork Webhook V2').first().json.body || {};
const reconstructedByPage = raw.reconstructed || {};
const item = {};
for (const key of Object.keys(reconstructedByPage)) {
  if (reconstructedByPage[key] && reconstructedByPage[key].header) {
    item[key] = reconstructedByPage[key].header;
  }
}
// A dimension callout ("148.00 mm", drawn by the reviewer's markup, Arial 12 in blue) that
// sits against the header table is picked up by the extractor as part of the nearest cell's
// text (execution #####, Insert: the Barcode cell read "0000000224253 148.00 mm" and its
// font family "Arial"). The extractor already lists every callout label for the page, so a
// span in a header VALUE whose whole text is one of those labels is markup, not content, and
// is removed here before any cell is graded. Only exact label matches are dropped.
// Labels are taken from EVERY page, not only the header's own: in ##### the 148.00 mm
// callout is listed under the Insert's first page while the stray copy sat in the second
// page's header.
const calloutLabels = new Set();
for (const k of Object.keys(reconstructedByPage))
  for (const c of ((reconstructedByPage[k] || {}).artwork || {}).dimension_callouts || [])
    if (c && c.label) calloutLabels.add(String(c.label).trim());
for (const key of Object.keys(item)) {
  const hdr = item[key];
  const labels = calloutLabels;
  if (!labels.size || !hdr || !Array.isArray(hdr.pairs)) continue;
  for (const pr of hdr.pairs) {
    const v = pr && pr.value;
    if (!v || !Array.isArray(v.spans)) continue;
    const keep = v.spans.filter(sp => !labels.has(String(sp.text || '').trim()));
    if (keep.length === v.spans.length || !keep.length) continue;
    const dropped = new Set(v.spans.filter(sp => !keep.includes(sp)).map(sp => String(sp.text).trim()));
    v.spans = keep;
    v.lines = (v.lines || []).filter(l => !dropped.has(String(l).trim()));
    v.text = keep.map(sp => sp.text).join(' ').replace(/\s+/g, ' ').trim();
    const fonts = new Set(keep.map(sp => [sp.font_name, sp.font_size_pt, sp.is_bold, sp.color_hex].join('|')));
    v.mixed_formatting = fonts.size > 1;
    if (!v.mixed_formatting) {
      v.font_name = keep[0].font_name; v.font_size_pt = keep[0].font_size_pt;
      v.is_bold = keep[0].is_bold; v.color_hex = keep[0].color_hex;
    }
    v.callout_spans_removed = [...dropped];
  }
}
// art_queries arrives in the same webhook body the field values come from.
// The ink histogram lives on the RAW page, not on the header reconstruction,
// so it is collected here and passed alongside. Needed to answer "is every
// colour printed on this page actually declared in the header".
const inksByPage = {};
for (const key of Object.keys(raw)) {
  if (!/^page\d+$/.test(key)) continue;
  const profile = (raw[key] && raw[key].color_profile) || {};
  const hist = profile.histogram || [];
  // The histogram deliberately counts EVERY colour on the page, dimension
  // callouts included (main.py's own comment: "otherwise a correctly-detected
  // colour looks unused here"). But "is every colour printed on this page
  // declared in the header" means printed CONTENT, and a callout colour is
  // markup for a reviewer, not something that ends up on the packaging --
  // confirmed 2026-09-16 against a real execution where #3373a8 turned out to
  // be six dimension-marker labels ("75.00 mm", "31.50 mm", ...) and nothing
  // else, yet was reported as an undeclared second ink on the Foil/Insert
  // header every single time. unknown_colors is main.py's own list of colours
  // NOT already recognised as callout colours, so restricting to that list is
  // exactly the exclusion the ink-declaration check needs.
  const unknown = new Set((profile.unknown_colors || []).map(c => String(c).toLowerCase()));
  inksByPage[key] = hist
    .filter(h => unknown.has(String(h.color_hex || '').toLowerCase()))
    .map(h => ({ hex: h.color_hex, spans: h.spans, family: inkFamily(h.color_hex) }))
    .filter(h => h.family);
}
const results = checkAllQueries(item, webhookBody, webhookBody.art_queries || [], inksByPage);
const output = {};
// Every page leaves this node in the shared evidence shape.
for (const r of results) { output['page' + r.page_number] = headerEvidence(r); }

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

for (const __pg of Object.values(output)) {
  if (!__pg || typeof __pg !== 'object') continue;
  for (const __q of __pg.query_results || []) ensureFailureVisible(__q);
}
return [{ json: output }];
