// n8n Code node: "Code Audit: PIL vs Insert (test)"
// NODE: "Code Audit: PIL vs Insert (Spanish only, test)"
// Place as a SECOND branch off "Split PIL Sections", alongside the existing
// "Loop Over Items (PIL Compare)" -> AI Node path. Does not touch that path,
// its output shape, or Format PIL Comparison Result -- this is a standalone,
// parallel, DETERMINISTIC comparison for the team to eyeball against the AI's
// own result while deciding whether it is worth relying on. Test only, per
// the team (2026-09-26): "we need to see if we can make a audit using code
// node for the insert... if the PIL received is in spanish then we will do
// the comparison using code node (we can ignore punctuations and formating
// etc)... we will have that as a test for now."
//
// WHY SPANISH-ONLY: a code diff can only compare WORDING, never MEANING --
// when the reference PIL is English (cross-language products), the AI path's
// whole reason for existing is judging whether a re-worded Spanish sentence
// still carries the same facts, which is exactly what this node cannot do.
// Gated on the same pil_same_language_as_insert flag "Split PIL Sections"
// already attaches to every item (set upstream from the same PIL-language
// detection the AI path's own CROSS-LANGUAGE rule reads) so both paths agree
// on when a same-language, wording-level comparison is even valid.
//
// TWO-LEVEL DIFF, NOT A SINGLE FLAT WORD DIFF -- revised 2026-09-26 after the
// first version's real test run (Metronidazol #####, section 6): a single
// global word-level LCS across the whole section reads the PIL's six
// near-identical bottle-presentation lines against the Insert's two
// differently-worded ones as one continuous stream of tokens, with no notion
// that "this whole line has no counterpart" -- it matched stray words like
// "ml" across entirely unrelated lines and produced a wall of unreadable
// fragment-level findings instead of "6 lines missing, 2 lines added".
//
// The team's own instinct -- split by paragraph, like Split PIL Sections
// already splits by numbered section -- does not survive contact with a real
// Insert: confirmed on the SAME execution that the Insert's raw line breaks
// are an artifact of the print frame's fixed width, not real paragraph
// breaks (line count 34 vs the PIL's 32 for a section where the underlying
// content maps 1:1 in places and 6-to-2 in others; a single PIL bullet's
// continuation text starts a brand new raw line in the Insert purely because
// the artwork's text frame wrapped there). Splitting on "\n" would slice the
// Insert apart at the wrong points for THIS product and there is no reason to
// expect a different product's Insert to wrap any more predictably.
//
// Fix: split into SENTENCES instead of paragraphs -- a boundary detected from
// the TEXT ITSELF (a sentence/clause-ending mark followed by a capital
// letter or digit), not from either document's own line-wrapping, so it does
// not matter whether a product's PIL happens to use bullets, a table-like
// list of "Label: sentence" excipient entries, or plain prose paragraphs.
// Diff sentences against sentences first (same LCS technique, one level up):
// this correctly recognises "these six PIL sentences have no counterpart,
// these two Insert sentences have no counterpter" as ONE clean structural
// difference. Only for a SMALL, roughly 1:1 modified region (at most 2
// sentences replaced by at most 2 sentences -- e.g. one sentence losing a
// single word) does it drill down to the original word-level diff, which is
// exactly where a fragment-level finding ("USP" missing) is actually useful
// instead of noise.
//
// WHAT "ignore punctuation and formatting" MEANS HERE: reuses the EXACT
// layout normalisation "Format PIL Comparison Result" already applies before
// its own quote-verification step (page markers, image placeholders,
// hyphenation across a line break, list markers, whitespace) -- see
// normLayout below, copied from that node's normText so the two stay
// comparable -- and additionally strips punctuation marks for the token/
// sentence comparison itself. Case and accents are NOT ignored: a
// capitalization or accent difference is exactly the kind of thing a plain
// diff can catch reliably without needing a model's judgement.
//
// LIMITATIONS, on purpose, for a first test: no severity tiers, no company
// rules (R1/R2), no systematic-repeat collapsing, no Pass 2 proofreading --
// this is a plain "does the wording match after layout/punctuation is
// ignored" pass, meant to be compared against the AI path's own result, not
// to replace it yet. Large-scale REORDERING of several near-identical
// sentences (rather than an outright rewrite) can still show as delete+add
// instead of "just moved" -- sentence-level LCS only reconstructs the
// longest common IN-ORDER subsequence, same tradeoff any line-based diff
// tool (e.g. `diff -u`) makes.
//
// KNOWN EDGE CASE, confirmed 2026-09-26 on the same execution: a stray,
// unpunctuated, lowercase heading fragment with no sentence-ending mark
// before OR after it (e.g. a PIL line that reads just "envase" on its own)
// has nothing for splitSentences' boundary regex to anchor on, so it fuses
// onto whichever neighbour it sits next to instead of staying separate. If
// the Insert's own equivalent heading is capitalized differently (e.g.
// "Envase"), that capitalization difference is real -- confirmed the SAME
// difference is what the AI path reports as its own capitalization_mismatch
// finding -- but here it can cascade into one genuine sentence being reported
// as BOTH missing and added rather than as its own precise finding. Left as
// a known, explainable cosmetic gap rather than widening the split heuristic
// to also fire without punctuation, which risks new false splits elsewhere
// (e.g. inside a genuine all-caps abbreviation like "USP").

// ---------------------------------------------------------------- layout norm
// Identical to Format PIL Comparison Result's normText, copied rather than
// shared (Code nodes do not share module scope) so a Word -> CDR layout
// change is never mistaken for a real difference here either.
function normLayout(t) {
  let s = String(t == null ? '' : t);
  s = s.replace(/-{2,}\s*Insert page[^\n]*?-{2,}/gi, ' '); // page markers
  s = s.replace(/\[IMAGE:[^\]]*\]/gi, ' '); // image placeholders
  s = s.replace(/([A-Za-zÀ-ÿ])-[ \t]*\r?\n[ \t]*([a-zà-ÿ])/g, '$1$2'); // hyphenation
  s = s.replace(/(^|\n)[ \t]*(?:[•▪●◦·*–]|-(?=\s))[ \t]*/g, '$1'); // list markers
  s = s.replace(/[""„«»″]/g, '"').replace(/['''‚′]/g, "'"); // quote glyphs
  return s.replace(/\s+/g, ' ').trim();
}

// Punctuation stripped to a space (never deleted outright, so "word.Next"
// does not become "wordNext" and hide a real missing-space defect); left
// with plain words plus digits, units and internal hyphens intact (a
// trailing/leading hyphen from a stripped list marker is already gone by the
// time this runs, so what remains is a range like "5-10" or a real
// hyphenated word, not a leftover bullet).
function stripPunct(t) {
  return t
    .replace(/[.,;:!¡?¿"'"'«»()\[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(t) {
  const s = stripPunct(t);
  return s ? s.split(' ') : [];
}

// A boundary detected from the text itself: a sentence/clause-ending mark
// followed by whitespace and a capital letter (incl. accented Spanish
// capitals and inverted ¿/¡) or a digit -- deliberately NOT the document's
// own line breaks (see the file header comment on why those are unreliable
// on the Insert side). Splits a "Label: sentence." excipient-list entry into
// its own unit exactly the same way it splits a plain prose paragraph, since
// both end their unit the same way ordinary punctuation does.
function splitSentences(text) {
  const s = String(text || '').trim();
  if (!s) return [];
  return s
    .split(/(?<=[.:;!?])\s+(?=[A-ZÁÉÍÓÚÑÜ¿¡0-9])/)
    .map((p) => p.trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------- LCS diff
// Standard DP longest-common-subsequence, walked back into equal/insert/
// delete runs. Generic over any array of comparable strings -- used once for
// SENTENCES (the structural pass) and again, only inside a small modified
// region, for WORDS (the fragment-level pass). O(n*m) time and space, fine
// at the sizes either pass ever runs at (a section's own sentence count, or
// a couple of sentences' own word count -- never a whole document at once).
function diffIndexed(a, b) {
  const n = a.length,
    m = b.length;
  const dp = new Array(n + 1);
  for (let i = 0; i <= n; i++) dp[i] = new Uint32Array(m + 1);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0,
    j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ op: 'equal', ai: i, bi: j });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ op: 'delete', ai: i });
      i++;
    } else {
      ops.push({ op: 'insert', bi: j });
      j++;
    }
  }
  while (i < n) ops.push({ op: 'delete', ai: i++ });
  while (j < m) ops.push({ op: 'insert', bi: j++ });
  return ops;
}

// Contiguous non-equal runs, each carrying the ORIGINAL (a-side, b-side)
// indices it covers, plus the equal ops immediately bordering it for context.
function groupRuns(ops) {
  const runs = [];
  let i = 0;
  while (i < ops.length) {
    if (ops[i].op === 'equal') {
      i++;
      continue;
    }
    const start = i;
    const aIdx = [],
      bIdx = [];
    while (i < ops.length && ops[i].op !== 'equal') {
      if (ops[i].op === 'delete') aIdx.push(ops[i].ai);
      else bIdx.push(ops[i].bi);
      i++;
    }
    runs.push({ start, end: i, aIdx, bIdx });
  }
  return runs;
}

// Word-level diff + adjacent-run merge, used only inside a small modified
// region (see REFINE_MAX). Returns {category, expected, found} findings.
function wordLevelFindings(pilText, insertText) {
  const a = tokenize(pilText);
  const b = tokenize(insertText);
  const ops = diffIndexed(a, b);
  const findings = [];
  let k = 0;
  while (k < ops.length) {
    if (ops[k].op === 'equal') {
      k++;
      continue;
    }
    const dels = [],
      inss = [];
    while (k < ops.length && ops[k].op !== 'equal') {
      if (ops[k].op === 'delete') dels.push(a[ops[k].ai]);
      else inss.push(b[ops[k].bi]);
      k++;
    }
    findings.push({
      category: dels.length && inss.length ? 'content_different' : dels.length ? 'content_missing' : 'content_added',
      expected: dels.length ? dels.join(' ') : 'Not present in the PIL',
      found: inss.length ? inss.join(' ') : 'Not present in the Insert',
    });
  }
  return findings;
}

// A modified region gets word-level treatment only when it is a small,
// roughly 1:1 reword -- at most 2 sentences replaced by at most 2 sentences.
// Anything bigger (a genuinely restructured block, e.g. six pack-
// presentation lines rewritten as two) is a STRUCTURAL difference, not a
// wording tweak, and reporting each side's whole sentences is more useful
// (and far more readable) than forcing a word-level alignment across content
// that was never meant to correspond phrase-for-phrase.
const REFINE_MAX_SENTENCES = 2;

function contextOf(sentences, idx, before) {
  const i = before ? idx - 1 : idx + 1;
  const s = sentences[i];
  if (!s) return '';
  const words = s.split(' ');
  return before ? words.slice(-6).join(' ') : words.slice(0, 6).join(' ');
}

// ---------------------------------------------------------------- per item
function auditSection(item) {
  const j = item.json || {};
  const base = {
    section_number: j.section_number,
    section_label: j.section_label || null,
    total_sections: j.total_sections || null,
  };

  if (j.section_unresolved) {
    return {
      ...base,
      verdict: 'needs_review',
      findings: [],
      note:
        j.section_unresolved_note ||
        'This section could not be reliably located in both documents.',
    };
  }

  if (!j.pil_same_language_as_insert) {
    return {
      ...base,
      verdict: 'not_applicable',
      findings: [],
      note:
        'The reference PIL for this product is not Spanish (' +
        (j.pil_language_label || 'unknown language') +
        '). A code diff only compares WORDING, so it cannot judge whether a ' +
        'differently-worded translation still carries the same meaning -- ' +
        'this comparison is scoped to same-language (Spanish PIL) products only.',
    };
  }

  const pilFlat = normLayout(j.pil_section_text || '');
  const insertFlat = normLayout(j.insert_section_text || '');
  const pilSentences = splitSentences(pilFlat);
  const insertSentences = splitSentences(insertFlat);
  const pilKeys = pilSentences.map(stripPunct);
  const insertKeys = insertSentences.map(stripPunct);

  const sentOps = diffIndexed(pilKeys, insertKeys);
  const runs = groupRuns(sentOps);

  const findings = [];
  for (const run of runs) {
    const dels = run.aIdx.map((i) => pilSentences[i]);
    const inss = run.bIdx.map((i) => insertSentences[i]);
    const ctxBefore = run.aIdx.length
      ? contextOf(pilSentences, run.aIdx[0], true)
      : run.bIdx.length
        ? contextOf(insertSentences, run.bIdx[0], true)
        : '';
    const ctxAfter = run.aIdx.length
      ? contextOf(pilSentences, run.aIdx[run.aIdx.length - 1], false)
      : run.bIdx.length
        ? contextOf(insertSentences, run.bIdx[run.bIdx.length - 1], false)
        : '';

    if (dels.length && inss.length && dels.length <= REFINE_MAX_SENTENCES && inss.length <= REFINE_MAX_SENTENCES) {
      // Small, likely-1:1 reword -- drill down to the word level so a single
      // dropped/changed word ("USP") is the finding, not the whole sentence.
      for (const f of wordLevelFindings(dels.join(' '), inss.join(' '))) {
        findings.push({ ...f, context_before: ctxBefore, context_after: ctxAfter });
      }
    } else {
      // A genuine structural difference -- report each side's own sentences
      // whole, exactly as the document actually has them, rather than
      // forcing a word-level match across content that does not correspond
      // phrase-for-phrase.
      for (const s of dels)
        findings.push({
          category: 'content_missing',
          expected: s,
          found: 'Not present in the Insert',
          context_before: ctxBefore,
          context_after: ctxAfter,
        });
      for (const s of inss)
        findings.push({
          category: 'content_added',
          expected: 'Not present in the PIL',
          found: s,
          context_before: ctxBefore,
          context_after: ctxAfter,
        });
    }
  }

  return {
    ...base,
    verdict: findings.length ? 'fail' : 'pass',
    findings,
    pil_compare_text: j.pil_section_text || '',
    insert_compare_text: j.insert_section_text || '',
    note:
      'Code-only test comparison (2026-09-26, sentence+word two-level diff): ' +
      'sentences aligned first (a boundary detected from punctuation, not ' +
      'either document\'s own line breaks), word-level diff only within a ' +
      'small ~1:1 reworded region; a larger restructured block is reported ' +
      'as whole sentences missing/added instead of forcing a word match ' +
      'across unrelated content. Case and accents are still compared; no ' +
      'severity tiers or company-rule exceptions applied yet -- compare ' +
      'against the AI path\'s own result for this section before trusting ' +
      'this alone.',
  };
}

const items = $input.all();
return items
  .map((item) => ({ json: auditSection(item) }))
  .sort((a, b) => (a.json.section_number || 0) - (b.json.section_number || 0));

