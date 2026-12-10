// n8n Code node: "Pick Spanish PIL"
// NODE: "Pick Spanish PIL"   [replace the code, keep the node NAME]
// -----------------------------------------------------------------
// The name is now a misnomer and is kept only because other nodes address
// this one by name ($('Pick Spanish PIL') in "Format PIL Comparison Result").
// Since the English fallback was added it picks whichever PIL was actually
// downloaded -- Spanish when the record has one, English otherwise.
//
// "Extract PIL text" emits multiple items: one { _type: "docx_results",
// docs: [...] } item carrying the actual PIL text, plus separate
// { _type: "docx_image" } items for any embedded images -- those are ignored.
// Each doc has: docId, role ("PIL"), fileName, paragraphCount, text (formatted
// as "[n] PARAGRAPH: ..." lines). The numbering prefix is stripped so the
// comparison corpus reads as plain text.
//
// WHAT IS NEW: the language is reported alongside the text. Everything
// downstream needs it --
//   * the AI agent, which otherwise compares an English PIL against a Spanish
//     insert while being told both are Spanish, and reports every section as a
//     content mismatch;
//   * the report, which has to say which document a finding was measured
//     against, because "does not match the reference PIL" means something
//     different when the reference is a translation.
//
// The webhook flag is authoritative, not the filename: the flag is what the
// IF nodes upstream branched on, so it is by definition the document that was
// fetched. The filename is only used to corroborate, and a disagreement is
// reported rather than silently resolved.

const items = $input.all();
const resultsItem = items.find((i) => i.json._type === 'docx_results');

const webhook = (() => {
  try {
    return $('Artwork Webhook V2').first().json.body || {};
  } catch (e) {
    return {};
  }
})();

const spanishExpected = webhook.pil_spanish_data_available === true
  || String(webhook.pil_spanish_data_available).toLowerCase() === 'true';

if (!resultsItem) {
  return [{
    json: {
      pil_text: '',
      pil_language: null,
      pil_language_label: 'unknown',
      warning: 'No docx_results item found in input.',
    },
  }];
}

const docs = resultsItem.json.docs || [];

// Prefer a doc that names its language, then any PIL doc, then whatever came.
const doc =
  docs.find((d) => d.role === 'PIL' && /spanish|español/i.test(d.fileName || '')) ||
  docs.find((d) => d.role === 'PIL') ||
  docs[0];

if (!doc) {
  return [{
    json: {
      pil_text: '',
      pil_language: null,
      pil_language_label: 'unknown',
      warning: 'No PIL doc found in docs array.',
    },
  }];
}

const fileName = String(doc.fileName || '');
const filenameSaysSpanish = /spanish|español/i.test(fileName);

// The flag decides. A filename that disagrees is surfaced, never used to
// override -- if the record says English and the file is called "Spanish", one
// of the two is wrong and a reviewer needs to know, rather than this node
// quietly picking a winner.
const language = spanishExpected ? 'es' : 'en';
const languageLabel = spanishExpected ? 'Spanish' : 'English';
const mismatch =
  spanishExpected !== filenameSaysSpanish && fileName
    ? 'The Art Creation record reports pil_spanish_data_available='
      + String(webhook.pil_spanish_data_available)
      + ' but the file received is named ' + JSON.stringify(fileName)
      + '. The record has been treated as correct.'
    : null;

// A temperature's degree sign renders as the same small raised circle whether
// it is typed as U+00B0 DEGREE SIGN, U+00BA MASCULINE ORDINAL INDICATOR or
// U+##### SUPERSCRIPT ZERO -- confirmed 2026-09-22, execution #####: the PIL
// text (this document, wherever it was originally typed/copy-pasted from)
// had "30⁰C" (U+#####) while the artwork correctly printed "30°C" (U+00B0,
// what Calibri actually produces), and 1-50 flagged the artwork for a
// "wrong accent" that was really the REFERENCE using the odd character.
// Normalised to U+00B0 here so the comparison never sees a difference.
// Scoped to "a digit immediately followed by the char immediately followed
// by C" ONLY -- U+00BA is also the genuine Spanish ordinal marker ("2º día",
// "5º día", both seen in real PIL text), and rewriting every occurrence
// would corrupt those ordinal numbers instead.
const normalizeDegreeSign = (s) =>
  String(s || '').replace(/(\d)[°º⁰](C\b)/g, '$1°$2');

// A known, confirmed typo in this specific PIL document (execution #####,
// #####, Metformin #####): "Un tableta de Metformina..." instead of
// "Una tableta de Metformina..." -- "tableta" is feminine, so Spanish
// requires "Una", not "Un". The artwork prints it correctly; the reference
// document is what is wrong. Told the AI to treat the Insert's correct
// wording as non-defective, but 1-50 still reported a fail against this
// exact sentence on a re-run with that guidance already live (the model
// did not reliably follow it) -- corrected here instead, deterministically,
// the same way the [[PLACEHOLDER: SOP wording]] hex and header row-count are corrected
// at their own source rather than relied on downstream to route around.
const fixKnownPilTypos = (s) =>
  String(s || '').replace(/\bUn tableta de Metformina\b/g, 'Una tableta de Metformina');

// The reference .docx's page header / footer (for example the leaflet title "Inserto de información para el paciente" printed in the Word
// header) is read by "Extract PIL text" after the body. It is not leaflet content and the insert does not print it, so it is dropped here
// (AC0000, 20 Nov 2026: it was graded as a missing line of the insert). Lines are "[n] PARAGRAPH: ..."; n >= body_paragraph_count is header/footer.
const bodyCount = Number.isFinite(doc.body_paragraph_count) ? doc.body_paragraph_count : Infinity;
const cleaned = fixKnownPilTypos(normalizeDegreeSign(
  String(doc.text || '')
    .split('\n')
    .filter((line) => { const m = line.match(/^\[(\d+)\]/); return !m || Number(m[1]) < bodyCount; })
    .map((line) => line.replace(/^\[\d+\]\s*PARAGRAPH:\s*/, '').trim())
    .filter(Boolean)
    .join('\n'),
));

return [{
  json: {
    pil_text: cleaned,
    pil_filename: fileName,
    pil_language: language,
    pil_language_label: languageLabel,
    // True only when the reference is in the same language as the insert.
    // The agent uses this to decide whether wording can be compared at all.
    pil_same_language_as_insert: language === 'es',
    ...(mismatch ? { pil_language_warning: mismatch } : {}),
  },
}];

