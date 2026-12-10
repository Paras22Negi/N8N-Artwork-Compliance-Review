// n8n Code node: "Extract Insert Text (Spanish)"
// NODE: "Extract Insert Text (Spanish)"
// -----------------------------------------------------------------
// Builds the plain-text corpus of what the Insert actually prints, for the
// query 1-50 agent to compare against the reference PIL.
//
// WHY THIS WAS REWRITTEN (execution #####, the first live run of the AI path):
//
// The previous version pushed BOTH p.blocks and p.text_elements into the same
// list and then deduped with `new Set()`. A block holds a whole section as one
// long string; the text_elements hold that same content split into lines. Those
// are not identical strings, so the Set deduped nothing and every sentence on
// the leaflet was sent to the agent twice -- once inside its block, once as its
// own lines.
//
// The agent did exactly what it should with that input and reported four
// "formatting" defects across sections 3, 4, 6 and General:
//
//     "Multiple duplicated and fragmented blocks of section 1, 2, and 3
//      content appear after the main section 3"
//     "Frequency categories and adverse effect lists are separated and repeated"
//     "The composition list is fragmented and repeated"
//
// None of those are on the artwork. All four were this node.
//
// The fix is to send ONE representation. text_elements is the right one:
//   * blocks can swallow a neighbouring column on a dense multi-column leaflet,
//     which silently reorders the copy the agent proofreads;
//   * every other rule in this workflow measures and reports at line level, so
//     a finding the agent raises can be pointed at a line the report shows.
//
// Page boundaries are kept. 1-50 checks the SEQUENCE of the six sections, and a
// two-page leaflet concatenated without a marker leaves the agent guessing
// whether a heading it meets twice is a repeat or the start of page 2.

const raw = $input.first().json;
const rec = raw.reconstructed || {};

function findPair(pairs, canonical) {
  return (pairs || []).find((p) => p.canonical === canonical) || null;
}

const pageKeys = Object.keys(rec).filter((k) => rec[k] && rec[k].artwork);

const parts = [];
let insertPages = 0;
let lineCount = 0;

for (const key of pageKeys) {
  const artwork = rec[key].artwork;
  const header = rec[key].header;
  const ctPair = header && findPair(header.pairs, 'component_type');
  const componentType =
    ctPair && ctPair.value ? String(ctPair.value.text || '') : '';

  if (!componentType.toLowerCase().startsWith('insert')) continue;

  const lines = [];
  for (const c of artwork.components || []) {
    for (const p of c.panels || []) {
      // text_elements ONLY. Adding p.blocks as well is what duplicated the
      // whole leaflet -- see the note at the top of this file.
      //
      // A ligature the font renders as its own glyph (the CID main.py decodes
      // as "ti") lands in its OWN separate text_element, splitting a plain
      // word across two or more spans -- "psicó" / "tico", "sen" / "tido".
      // Sending each one as its own line is not a formatting quirk the agent
      // can shrug off: 1-50's own prompt tells it to flag "a plausible word
      // split... even though it may originate from extraction", so a page
      // with several such splits reads as a wall of broken words and gets
      // reported as content missing/cut off -- confirmed 2026-09-17 against
      // the real PDF, where every word main.py appeared to "lose" was
      // actually present, just split into same-line fragments.
      //
      // The array is NOT reliably sorted by (y, x) once a line contains a
      // ligature split: the CID glyph lands in its own font run, and that run
      // came out of PyMuPDF as a separate block interleaved with other lines
      // (confirmed against a real panel -- "Frecuencia..." at y=200.78 was
      // followed by two DIFFERENT lines at y=202.93/205.08 before "timarse a "
      // (y=200.78, x=77.26), the actual continuation, showed up). Sorting by
      // (y, x) here before grouping, rather than trusting array order, is
      // required -- each fragment already carries whatever whitespace was
      // actually printed at its own edges, so no separator is added here that
      // was not already there.
      const LINE_Y_TOL_MM = 0.3;
      // The rotated AC reference printed in the right margin ("AC0000", 90 / 270 degrees) is not leaflet text. It can sit at the same
      // height as a line of the leaflet and was spliced into it ("Fabricado en la India por: AC0000 ExamplePharma ..."), so the hard-coded
      // address of 1-50 failed although the address is printed correctly (AC0000).
      const isMarginAcRef = (e) => {
        const rot = (((Number(e.rotation_deg) || 0) % 360) + 360) % 360;
        return rot !== 0 && rot !== 180 && /^\s*AC\s?\d{3,5}\s*V\.?\s?\d+\s*$/i.test(String(e.text || ''));
      };
      const els = (p.text_elements || [])
        .filter((e) => e.bbox_mm && String(e.text || '').trim() && !isMarginAcRef(e))
        .slice()
        .sort((a, b) => {
          const dy = a.bbox_mm[1] - b.bbox_mm[1];
          if (Math.abs(dy) > LINE_Y_TOL_MM) return dy;
          return a.bbox_mm[0] - b.bbox_mm[0];
        });
      let line = '';
      let lineY = null;
      const flush = () => {
        const t = line.trim();
        if (t) lines.push(t);
        line = '';
      };
      for (const e of els) {
        const y0 = e.bbox_mm[1];
        if (lineY !== null && Math.abs(y0 - lineY) > LINE_Y_TOL_MM) flush();
        const piece = String(e.text || '');
        // A sentence-ending mark immediately followed by the start of a new
        // sentence, with NO space in either fragment, is never a genuine
        // ligature split -- a ligature never splits AT a punctuation mark, it
        // splits mid-word. It is a real inter-word space that PyMuPDF drew as
        // its own near-zero-width run, which never reaches this loop at all:
        // the `.filter(...text...trim())` above discards it as an "empty"
        // element before the join ever sees it. Confirmed 2026-09-21,
        // execution #####: "...causan infecciones." and "Los antibióticos..."
        // are two touching spans on one line (x1 140.41 -> x0 140.41) with no
        // space in either fragment, concatenating to "infecciones.Los" -- and
        // 1-50 flagged the artwork for a spacing defect the artwork does not
        // have.
        if (
          line &&
          !/\s$/.test(line) &&
          !/^\s/.test(piece) &&
          /[.!?:]$/.test(line) &&
          /^[A-ZÁÉÍÓÚÑ0-9]/.test(piece)
        )
          line += ' ';
        line += piece;
        lineY = y0;
      }
      flush();
    }
  }
  if (!lines.length) continue;

  insertPages += 1;
  lineCount += lines.length;
  parts.push(
    '--- Insert page ' + insertPages + ' (page ' + (artwork.page_number || '?') + ') ---\n'
    + lines.join('\n'),
  );
}

// A temperature's degree sign renders as the same small raised circle
// whether typed as U+00B0 DEGREE SIGN, U+00BA MASCULINE ORDINAL INDICATOR or
// U+##### SUPERSCRIPT ZERO. Normalised here too, symmetrically with the same
// fix in "Pick Spanish PIL" -- confirmed 2026-09-22, per the team: the
// artwork itself reliably uses the correct sign (whatever Calibri actually
// draws for it), so this side rarely needs it, but a reference PIL typed or
// copy-pasted from elsewhere is where the odd character turns up. Scoped to
// "digit, then the char, then C" ONLY -- U+00BA is also the genuine Spanish
// ordinal marker ("2º día"), and rewriting every occurrence would corrupt
// real ordinal numbers.
const normalizeDegreeSign = (s) =>
  String(s || '').replace(/(\d)[°º⁰](C\b)/g, '$1°$2');

return [{
  json: {
    insert_text: normalizeDegreeSign(parts.join('\n\n')),
    insert_line_count: lineCount,
    insert_pages: insertPages,
    // Stated so a reader of the run can see which representation was used, and
    // so a future change back to blocks is visible rather than silent.
    insert_text_source: 'text_elements (line level), one section per insert page',
  },
}];

