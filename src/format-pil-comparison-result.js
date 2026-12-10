// n8n Code node: "Format PIL Comparison Result"
// NODE: "Format PIL Comparison Result"
// Place right after "Loop Over Items (PIL Compare)"'s "done" output
// -----------------------------------------------------------------
// Revised 2026-09-25 (b). OUTPUT STRUCTURE UNCHANGED:
//   json = { rule_id, section_label, query_text, reference_language, compared_by,
//            [reference_warning], pil_reference_text, insert_reference_text,
//            verdict, failed_constraints[{constraint, category, required,
//            reference_source, found}], note,
//            evidence[{constraint, verdict, expected{value, source, source_kind},
//            found{value}}] }
//   verdict: 'pass' | 'fail' | 'needs_review' | 'spec_unavailable'
//   evidence verdict: 'pass' | 'fail' | 'needs_review' | 'not_checked' | 'spec_unavailable'
//
// Changes vs the handover version (no keys added/removed/renamed):
//  1. QUOTE CHECK: every "found" is searched in the Insert text and every Pass 1
//     "expected" in the PIL text (after layout normalisation). A quote that is not
//     there gets " [QUOTE NOT FOUND IN INSERT/PIL -- verify manually]" appended to
//     its constraint. Severity/verdict are NOT changed (a misquoted critical must
//     never be downgraded).
//  2. Rows whose expected and found quotes are identical (rewrite-mode rows that do
//     not show the change) get " [QUOTES IDENTICAL -- difference not shown, check
//     full text]" appended.
//  3. Sections that never came back from the loop (retry limit / stopped branch)
//     now get a 'spec_unavailable' row instead of silently disappearing.
//  4. Unknown severity values ("high", "moderate", ...) are treated as 'major'
//     instead of silently becoming needs_review.
//  5. JSON fallback: if the model wraps the JSON in prose, the outermost {...} is
//     parsed.
//  6. Language check accepts 'es', 'ES', 'es-ES', 'es-419', ...
//  7. The AI's own issue_counts are cross-checked; a mismatch is reported in `note`.
//  8. If one section's reference PIL names a different product (INN) than the
//     other sections (e.g. Indapamida PIL Section 5 = pregabalina), a warning is
//     added to `note`.
//  9. section_label = full first line of the PIL section (the splitter's 60-char
//     label was being used by the deployed node). Swap the order in
//     baseFieldsFor() if a downstream node needs the short label.

const SPLITTER_NODE = 'Split PIL Sections'; // must match the node name exactly
const SEVERITIES = ['critical', 'major', 'minor', 'verify', 'info'];

const items = $input.all();

let splitItems = [];
try { splitItems = $(SPLITTER_NODE).all().map((i) => i.json || {}); } catch (e) { splitItems = []; }

function findSource(sectionNum, idx) {
  if (sectionNum != null) {
    const hit = splitItems.find((s) => Number(s.section_number) === Number(sectionNum));
    if (hit) return hit;
  }
  return splitItems[idx] || {};
}

// ---------------------------------------------------------------- parsing
function extractJson(s) {
  const cleaned = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  try { return JSON.parse(cleaned); } catch (e1) {
    const a = cleaned.indexOf('{');
    const b = cleaned.lastIndexOf('}');
    if (a !== -1 && b > a) return JSON.parse(cleaned.slice(a, b + 1)); // may throw
    throw e1;
  }
}

function parseOutput(j) {
  const raw = j.output !== undefined ? j.output : (j.text !== undefined ? j.text : j.content);
  if (raw === undefined || raw === null) return { error: 'AI node returned no output field' };
  if (typeof raw === 'object') return { data: raw };
  const s = String(raw).trim();
  if (!s) return { error: 'AI node returned an EMPTY response (likely token limit, timeout or provider error) -- section NOT checked, re-run it' };
  try {
    const d = extractJson(s);
    if (!d || typeof d !== 'object' || Array.isArray(d)) return { error: 'AI response JSON is not an object' };
    return { data: d };
  } catch (e) {
    return { error: 'AI response could not be parsed as JSON: ' + e.message };
  }
}

function severityOf(issue) {
  const sev = String(issue.severity || '').trim().toLowerCase();
  if (SEVERITIES.includes(sev)) return sev;
  const m = String(issue.constraint || '').match(/^\s*\[(CRITICAL|MAJOR|MINOR|VERIFY|INFO)\]/i);
  if (m) return m[1].toLowerCase();
  return 'major'; // missing or unknown severity = treat as a real defect
}

// ---------------------------------------------------------------- quote check
function normQuoteGlyphs(t) {
  return t.replace(/[“”„«»″]/g, '"').replace(/[‘’‚′]/g, "'");
}

// Same layout normalisation the prompt applies (section 3 a-f), used on both the
// source texts and the quotes, so only real wording differences can fail the check.
function normText(t) {
  let s = String(t == null ? '' : t);
  s = s.replace(/-{2,}\s*Insert page[^\n]*?-{2,}/gi, ' ');                  // page markers
  s = s.replace(/\[IMAGE:[^\]]*\]/gi, ' ');                                 // image placeholders
  s = s.replace(/([A-Za-zÀ-ÿ])-[ \t]*\r?\n[ \t]*([a-zà-ÿ])/g, '$1$2'); // hyphenation
  s = s.replace(/(^|\n)[ \t]*(?:[•▪●◦·*–]|-(?=\s))[ \t]*/g, '$1'); // list markers
  s = normQuoteGlyphs(s);
  return s.replace(/\s+/g, ' ').trim();
}

const NOT_PRESENT = /^not present in the (insert|pil)\.?$/i;

function quoteChunks(q) {
  const s = String(q == null ? '' : q).trim();
  if (!s || NOT_PRESENT.test(s) || /^\[Translation reference\]/i.test(s)) return [];
  return s
    .split(/\s*\|\s*Locations:\s*/i)          // systematic: "<form> | Locations: a ; b"
    .flatMap((p) => p.split(/\s+;\s+/))
    .flatMap((p) => p.split(/\.\.\.|…/))   // "..." shortening
    .map((p) => normText(p.replace(/\s*\(2nd\)\s*$/i, '')))
    .map((p) => p.replace(/^[\s,;:.]+/, '').trim())
    .filter((p) => p.length >= 4);
}

function quoteMissing(q, normSource) {
  if (!normSource) return false; // no source text -> cannot check
  return quoteChunks(q).some((c) => !normSource.includes(c));
}

// ---------------------------------------------------------------- product check
function innOf(name) {
  const w = String(name || '').toLowerCase()
    .replace(/[^a-zà-ÿ\s]/g, ' ').split(/\s+/).filter(Boolean);
  const i = w.indexOf('ExamplePharma');
  return i > 0 ? w[i - 1] : (w[0] || null);
}

// ---------------------------------------------------------------- shared fields
function languageInfo(src, j, parsed) {
  const pilLang = src.pil_language ?? j.pil_language;
  const pilLangLabel = src.pil_language_label ?? j.pil_language_label ?? (parsed && parsed.reference_language);
  const crossLanguage = pilLang != null && !String(pilLang).trim().toLowerCase().startsWith('es');
  const languageNote = crossLanguage
    ? ' This product has no Spanish Patient Information Leaflet, so the Insert was '
      + 'compared against the ' + (pilLangLabel || 'reference') + ' one. Across languages only MEANING '
      + 'is compared -- wording and heading text differences are expected and are not '
      + 'reported as defects, so this check is weaker than a same-language comparison.'
    : '';
  return { pilLangLabel, crossLanguage, languageNote };
}

function baseFieldsFor(src, j, parsed, sectionNum) {
  const { pilLangLabel, crossLanguage } = languageInfo(src, j, parsed);
  const pilText = src.pil_section_text ?? j.pil_section_text ?? null;
  const insertText = src.insert_section_text ?? j.insert_section_text ?? null;
  const fullHeading = String(pilText ?? '').split('\n')[0].trim();
  const warning = src.pil_language_warning ?? j.pil_language_warning;
  return {
    rule_id: `1-50 (Sección ${sectionNum})`,
    section_label: fullHeading || src.section_label || j.section_label || null,
    query_text: src.query_1_50_text ?? j.query_1_50_text ?? null,
    reference_language: pilLangLabel || 'unknown',
    compared_by: crossLanguage ? 'meaning' : 'wording',
    ...(warning ? { reference_warning: warning } : {}),
    pil_reference_text: pilText,
    insert_reference_text: insertText,
  };
}

// ---------------------------------------------------------------- pre-pass
// Empty/broken responses (no usable section_number) are mapped to a splitter
// section NOT claimed by any valid response -- robust to retry re-ordering.
const parsedAll = items.map((item) => parseOutput(item.json || {}));
const validNum = (p) => p.data && p.data.section_number != null
  && splitItems.some((s) => Number(s.section_number) === Number(p.data.section_number));
const claimed = new Set(parsedAll.filter(validNum).map((p) => Number(p.data.section_number)));
const unclaimed = splitItems.filter((s) => !claimed.has(Number(s.section_number)));
let unclaimedPtr = 0;

// Majority INN across sections (from the AI's product_name_check).
const innBySection = {};
parsedAll.forEach((p) => {
  const pnc = p.data && p.data.product_name_check;
  if (pnc && pnc.expected_name && p.data.section_number != null) {
    const inn = innOf(pnc.expected_name);
    if (inn) innBySection[Number(p.data.section_number)] = inn;
  }
});
const innTally = {};
Object.values(innBySection).forEach((inn) => { innTally[inn] = (innTally[inn] || 0) + 1; });
const innRanked = Object.entries(innTally).sort((a, b) => b[1] - a[1]);
const majorityInn = (Object.keys(innBySection).length >= 3 && innRanked.length && innRanked[0][1] >= 2)
  ? innRanked[0][0] : null;

// ---------------------------------------------------------------- rows
const rows = items.map((item, idx) => {
  const j = item.json || {};
  const parsedRes = parsedAll[idx];
  const parsed = parsedRes.data || null;
  const src = validNum(parsedRes)
    ? findSource(parsed.section_number, idx)
    : (unclaimed[unclaimedPtr++] || splitItems[idx] || {});
  const sectionNum = src.section_number ?? (idx + 1);
  const { crossLanguage, languageNote } = languageInfo(src, j, parsed);
  const baseFields = baseFieldsFor(src, j, parsed, sectionNum);
  const pilText = baseFields.pil_reference_text;
  const insertText = baseFields.insert_reference_text;

  // Splitter could not locate this section -> a person must review.
  if (src.section_unresolved || j.section_unresolved) {
    const note = src.section_unresolved_note || j.section_unresolved_note;
    return {
      ...baseFields,
      section_number: sectionNum,
      verdict: 'needs_review',
      failed_constraints: [],
      evidence: [{
        constraint: 'this section could be located in both the PIL and the Insert',
        verdict: 'needs_review',
        expected: { value: pilText, source: 'Reference PIL text', source_kind: 'record' },
        found: { value: insertText || (note || 'section boundary not found') },
      }],
      note: 'AI-assisted check per query 1-50 -- ' + (note || 'this section could not be located') + languageNote,
    };
  }

  // The AI itself said it could not review (e.g. it received an empty prompt).
  const incomplete = parsed && [...(parsed.content_structure_issues || []), ...(parsed.grammar_formatting_issues || [])]
    .some((i) => /Review incomplete/i.test(String((i && i.constraint) || '')));
  if (incomplete) {
    parsedRes.error = 'AI could not complete the review (' + (parsed.pass2_summary || parsed.section_notes || 'no reason given')
      + ') -- section NOT checked, re-run it';
  }

  // Empty / unparseable / incomplete response -> never a PASS.
  if (!parsed || incomplete) {
    return {
      ...baseFields,
      section_number: sectionNum,
      verdict: 'spec_unavailable',
      failed_constraints: [],
      note: parsedRes.error + '.' + languageNote,
    };
  }

  const normPil = normText(pilText);
  const normIns = normText(insertText);
  let quotesChecked = 0;
  let quotesMissing = 0;

  const tag = (arr, pass) => (Array.isArray(arr) ? arr : [])
    .filter((i) => i && typeof i === 'object')
    .map((i) => ({ ...i, _pass: pass, _sev: severityOf(i) }));
  const allIssues = [...tag(parsed.content_structure_issues, 1), ...tag(parsed.grammar_formatting_issues, 2)];

  const flagsFor = (i) => {
    const flags = [];
    if (quoteChunks(i.found).length) {
      quotesChecked += 1;
      if (quoteMissing(i.found, normIns)) { quotesMissing += 1; flags.push('[QUOTE NOT FOUND IN INSERT -- verify manually]'); }
    }
    // A company rule (R1/R2, e.g. INN in ALL CAPS) asks for text the PIL does not contain, so its "expected"
    // quote is by design not found in the PIL; do not flag that as a missing quote.
    const companyRule = /company rule[ ]*R[0-9]/i.test(String(i.constraint || '')) || i.category === 'record_data_mismatch';
    if (i._pass === 1 && !crossLanguage && !companyRule && quoteChunks(i.expected).length) {
      quotesChecked += 1;
      if (quoteMissing(i.expected, normPil)) { quotesMissing += 1; flags.push('[QUOTE NOT FOUND IN PIL -- verify manually]'); }
    }
    if (i._pass === 1 && !['content_added', 'content_missing'].includes(i.category)
        && i.expected && i.found && normText(i.expected) === normText(i.found)) {
      flags.push('[QUOTES IDENTICAL -- difference not shown, check full text]');
    }
    return flags;
  };

  const toFailed = (i) => {
    const base = i.constraint || (i._pass === 1
      ? 'content and structure for this section must fully match the reference PIL'
      : 'text in this section must be free of grammar/punctuation/spacing/formatting errors');
    const flags = flagsFor(i);
    return {
      constraint: flags.length ? base + ' ' + flags.join(' ') : base,
      category: i.category,
      required: i.expected,
      reference_source: i._pass === 1 ? 'Reference PIL text' : 'Spanish grammar/orthography',
      found: i.found,
    };
  };

  const defects = allIssues.filter((i) => i._sev !== 'info');
  const infos = allIssues.filter((i) => i._sev === 'info');
  const failed = defects.map(toFailed);
  const infoRows = infos.map(toFailed);

  // Safety net: status says mismatch but the AI listed no real issue at all.
  if (!defects.length && (parsed.content_status === 'mismatch' || parsed.structure_status === 'mismatch')) {
    failed.push({
      constraint: '[VERIFY] Status marked mismatch but no specific issue was listed -- reviewer must check this section',
      category: parsed.structure_status === 'mismatch' ? 'structure_mismatch' : 'content_different',
      required: null,
      reference_source: 'Reference PIL text',
      found: parsed.section_notes || 'Marked as a mismatch by the audit pass.',
    });
    defects.push({ _sev: 'verify' });
  }

  const count = (s) => allIssues.filter((i) => i._sev === s).length;
  const counts = { critical: count('critical'), major: count('major'), minor: count('minor'), verify: count('verify'), info: count('info') };
  const hardFail = defects.some((i) => ['critical', 'major', 'minor'].includes(i._sev));
  const verdict = hardFail ? 'fail' : (defects.length ? 'needs_review' : 'pass');

  const countsText = ` Issues: ${counts.critical} critical, ${counts.major} major, ${counts.minor} minor, ${counts.verify} verify, ${counts.info} info.`;

  const ai = parsed.issue_counts;
  let countCheckText = '';
  if (ai && typeof ai === 'object') {
    const off = SEVERITIES.filter((s) => Number(ai[s] ?? 0) !== counts[s]);
    if (off.length) {
      countCheckText = ' Count check: the AI reported ' + SEVERITIES.map((s) => `${Number(ai[s] ?? 0)} ${s}`).join(', ')
        + ' but listed the numbers above -- the issue list may be incomplete; review this section.';
    }
  }

  const quoteText = quotesMissing
    ? ` Quote check: ${quotesMissing} of ${quotesChecked} quotes were not found in the source text -- those rows are marked [QUOTE NOT FOUND].`
    : '';

  const myInn = innBySection[Number(parsed.section_number)];
  const productText = (majorityInn && myInn && myInn !== majorityInn)
    ? ` WARNING: the reference PIL text of this section names '${myInn}' while the other sections name '${majorityInn}' -- check the PIL / section splitter before acting on this result.`
    : '';

  const pass2 = parsed.pass2_summary ? ` Pass 2: ${parsed.pass2_summary}` : '';
  const pnc = parsed.product_name_check;
  const pncText = pnc && pnc.occurrences_in_pil != null
    ? ` Product name: ${pnc.occurrences_matching_in_insert}/${pnc.occurrences_in_pil} occurrences match.` : '';

  return {
    ...baseFields,
    section_number: sectionNum,
    verdict,
    failed_constraints: failed,
    _infos: infoRows,
    _defectSev: defects.map((i) => i._sev),
    // Who said what, when three reviewers were merged (see 'Merge PIL Agent Verdicts').
    ...(parsed.agent_review ? { agent_review: parsed.agent_review } : {}),
    note: 'AI-assisted check per query 1-50: this section\'s content/structure match against the '
      + 'reference PIL, plus independent proofreading of the Insert text for this section.'
      + countsText + pncText + pass2 + countCheckText + quoteText + productText + languageNote,
  };
});

// Sections from the splitter that no AI result reached -> never silently dropped.
unclaimed.slice(unclaimedPtr).forEach((src) => {
  const sectionNum = src.section_number ?? (rows.length + 1);
  const { languageNote } = languageInfo(src, {}, null);
  rows.push({
    ...baseFieldsFor(src, {}, null, sectionNum),
    section_number: sectionNum,
    verdict: 'spec_unavailable',
    failed_constraints: [],
    note: 'No AI result reached the formatter for this section (retry limit reached or branch stopped) -- section NOT checked, re-run it.' + languageNote,
  });
});

// -- Hard-coded manufacturer address (owner ruling 2026-11-04) ---------------
// The Insert and the PIL both end with the same fixed address, on three lines:
//   Fabricado en la India por:
//   ExamplePharma Ltd.
//   India; Para: ExampleDistributor, India
// An English document translates only the first line ("Manufactured in India by:").
// This is compared as text with line breaks squashed to single spaces; it does not
// depend on the AI. Graded on the LAST section only, where the address sits.
const ADDRESS_ES = '[[PLACEHOLDER: SOP wording]]';
const ADDRESS_EN = '[[PLACEHOLDER: SOP wording]]';
const squashWs = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function addressState(text) {
  const t = squashWs(text);
  if (!t) return { state: 'absent', printed: null };
  if (t.includes(ADDRESS_ES) || t.includes(ADDRESS_EN)) return { state: 'exact', printed: null };
  const m = t.match(/(fabricado\s+en|manufactured\s+in|ExamplePharma\s+pharmaceuticals)/i);
  if (!m) return { state: 'absent', printed: null };
  // Everything from the first address anchor to the end, so a near-miss is shown whole.
  return { state: 'different', printed: t.slice(m.index) };
}

function addressRows(result) {
  const ins = addressState(result.insert_reference_text);
  const pil = addressState(result.pil_reference_text);
  const SRC = { source: 'SOP 2.6.3 (hard-coded address)', source_kind: 'sop' };
  const exp = { value: ADDRESS_ES + '  [English: "Manufactured in India by:" as the first line]', ...SRC };
  const row = (label, st, failVerdict) => ({
    constraint: 'the manufacturer address in the ' + label + ' is exactly the fixed address',
    verdict: st.state === 'exact' ? 'pass' : st.state === 'different' ? failVerdict : 'needs_review',
    expected: exp,
    found: {
      value: st.state === 'exact' ? ADDRESS_ES
        : st.state === 'different' ? st.printed
        : 'no address found in the extracted text of this section',
      ...(st.state === 'absent' ? { note: 'The address is graded on the artwork page by rule 1-26; this row only reads the text of the last section.' } : {}),
    },
  });
  // The Insert is the artwork under review, so a wrong address fails. The PIL is the
  // reference document: a wrong address there is reported for a person to look at,
  // not counted as an artwork failure.
  return [row('Insert', ins, 'fail'), row('reference PIL', pil, 'needs_review')];
}

function addAddress(result, addrRows) {
  const evidence = (result.evidence || []).concat(addrRows);
  const insertFail = addrRows[0].verdict === 'fail';
  return {
    ...result,
    evidence,
    verdict: insertFail && result.verdict === 'pass' ? 'fail' : result.verdict,
    failed_constraints: insertFail
      ? (result.failed_constraints || []).concat([{ constraint: addrRows[0].constraint, required: ADDRESS_ES, reference_source: 'SOP 2.6.3', found: addrRows[0].found.value }])
      : result.failed_constraints,
  };
}

function synthesiseEvidence(result) {
  const { _infos = [], _defectSev = [], ...clean } = result;
  if (clean.evidence) return clean;

  const failed = clean.failed_constraints || [];
  const pilRef = { value: clean.pil_reference_text, source: 'Reference PIL text', source_kind: 'record' };
  const insertFound = { value: clean.insert_reference_text };

  const infoRows = _infos.map((f) => ({
    constraint: f.constraint,
    verdict: 'pass',
    expected: { value: f.required, source: f.reference_source, source_kind: f.reference_source === 'Reference PIL text' ? 'record' : 'query' },
    found: { value: f.found },
  }));

  if (!failed.length) {
    return {
      ...clean,
      evidence: [{
        constraint: clean.verdict === 'spec_unavailable'
          ? 'this section\'s AI response could not be parsed or was empty -- NOT checked'
          : 'all constraints of this section were satisfied',
        verdict: clean.verdict === 'spec_unavailable' ? 'spec_unavailable' : 'pass',
        expected: pilRef,
        found: insertFound,
      }, ...infoRows],
    };
  }

  const contextRow = { constraint: "this section's full text, as compared (reference only: the specific issues are the rows below)", verdict: 'not_checked', badge: 'for reference', expected: pilRef, found: insertFound };
  const issueRows = failed.map((f, k) => ({
    constraint: f.constraint,
    verdict: _defectSev[k] === 'verify' ? 'needs_review' : 'fail',
    expected: { value: f.required, source: f.reference_source, source_kind: f.reference_source === 'Reference PIL text' ? 'record' : 'query' },
    found: { value: f.found },
  }));
  return { ...clean, evidence: [contextRow, ...issueRows, ...infoRows] };
}

const lastSection = Math.max(0, ...rows.map((r) => r.section_number || 0));

return rows
  .sort((a, b) => (a.section_number || 0) - (b.section_number || 0))
  .map((r) => {
    const base = synthesiseEvidence(r);
    // Hard-coded address check, last section only (where the address sits).
    const withAddr = r.section_number === lastSection ? addAddress(base, addressRows(r)) : base;
    const { section_number, ...rest } = withAddr;
    return { json: rest };
  });
