// n8n Code node: "Split PIL Sections"
// NODE: "Split PIL Sections"
// Place between "Merge1" and "Loop Over Items (PIL Compare)"
// -----------------------------------------------------------------
// Query 1-50 used to send the WHOLE PIL and WHOLE Insert (all six numbered
// sections at once) to "AI Node: Compare PIL vs Insert" in a single API
// call. Per the team (2026-09-25): split each into its own per-section
// item instead, so the loop this session already built around that node
// (Loop Over Items (PIL Compare) -> AI Node -> Wait 30s -> back to the
// loop) makes ONE separate, paced API call per section rather than one
// call covering all six -- smaller, more focused prompts, and the same
// DeepSeek rate-limit pacing this session added around that node's retry
// loop now applies per section too, not just per whole-document call.
//
// Splitting technique is the SAME marker search "Format PIL Comparison
// Result" already used to slice out a section's reference text for
// display (pilText.indexOf(marker + ' ')) -- just applied BEFORE the AI
// call now, to both documents, instead of after it to only the PIL.
//
// Section 6's slice runs to the end of each document, so the trailing
// manufacturer/version block -- and anything else with no heading of its
// own -- falls inside section 6's own chunk. There is no separate
// "General" item; per the team, the last section not under anything is
// covered by the 6th section.

const item = $input.first().json;
const pilText = item.pil_text || '';
const insertText = item.insert_text || '';

const SECTION_MARKERS = ['1.', '2.', '3.', '4.', '5.', '6.'];

// Search strictly forward from the previous match, the same way the
// existing per-section slicing already does, so a stray "N." earlier in
// the document (e.g. inside a dosage list) cannot be mistaken for a later
// section's own heading.
function sectionStarts(text) {
  const starts = [];
  let searchFrom = 0;
  for (const marker of SECTION_MARKERS) {
    const idx = text.indexOf(marker + ' ', searchFrom);
    starts.push(idx);
    if (idx !== -1) searchFrom = idx + marker.length;
  }
  return starts;
}

// The first non-missing start at or after `fromIndex` -- not just the very
// next marker -- so one missing marker in the middle of the sequence does
// not swallow every section after it into the previous one.
function nextValidStart(starts, fromIndex, fallbackLen) {
  for (let j = fromIndex; j < starts.length; j++) {
    if (starts[j] !== -1) return starts[j];
  }
  return fallbackLen;
}

function sectionLabel(text, start) {
  if (start === -1) return null;
  const rest = text.slice(start);
  const nl = rest.indexOf('\n');
  return (nl === -1 ? rest : rest.slice(0, nl)).trim().slice(0, 60);
}

const pilStarts = sectionStarts(pilText);
const insertStarts = sectionStarts(insertText);

const out = [];
for (let i = 0; i < SECTION_MARKERS.length; i++) {
  const pilStart = pilStarts[i];
  const insertStart = insertStarts[i];
  const pilEnd = nextValidStart(pilStarts, i + 1, pilText.length);
  const insertEnd = nextValidStart(insertStarts, i + 1, insertText.length);

  const pilChunk = pilStart !== -1 ? pilText.slice(pilStart, pilEnd).trim() : '';
  const insertChunk = insertStart !== -1 ? insertText.slice(insertStart, insertEnd).trim() : '';
  const unresolved = pilStart === -1 || insertStart === -1;

  out.push({
    json: {
      section_number: i + 1,
      section_label: sectionLabel(pilText, pilStart) || ('Section ' + (i + 1)),
      pil_section_text: pilChunk,
      insert_section_text: insertChunk,
      section_unresolved: unresolved,
      section_unresolved_note: unresolved
        ? 'Marker "' + SECTION_MARKERS[i] + ' " was not found in the '
          + (pilStart === -1 && insertStart === -1
              ? 'PIL or the Insert'
              : pilStart === -1
                ? 'PIL'
                : 'Insert')
          + ' text -- this section could not be reliably located and needs a human look.'
        : null,
      query_1_50_text: item.query_1_50_text || null,
      query_1_50_component: item.query_1_50_component || null,
      pil_language: item.pil_language || null,
      pil_language_label: item.pil_language_label || 'unknown',
      pil_same_language_as_insert: item.pil_same_language_as_insert,
      ...(item.pil_language_warning ? { pil_language_warning: item.pil_language_warning } : {}),
      total_sections: SECTION_MARKERS.length,
      // The FULL PIL and FULL Insert, attached to every chunk as context
      // only -- per the team (2026-09-26). The actual audit stays scoped to
      // pil_section_text/insert_section_text above; these two exist so the
      // agent can resolve something that spans a section boundary (a term
      // defined earlier, a continuation) without expanding what it is asked
      // to grade. Same untouched pil_text/insert_text this node already
      // received, just carried through unmodified to every one of the six
      // items instead of being read only once here.
      pil_full_reference: pilText,
      insert_full_reference: insertText,
    },
  });
}

return out;

