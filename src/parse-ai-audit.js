// n8n Code node: "Parse AI Audit"
// NODE: Parse AI Audit
// VERSION: CARTON-1-25-PARSING-FIX-V1.1-20261126 (adds code-side numeric thresholds for insert 1-25)
//
// Input: AI Node: Artwork Audit
// Report consumer: Build Compliance Report (HTML)1
//
// CHANGE:
// Carton rule 1-25 now:
// - Accepts a real findings array or a JSON-encoded findings array.
// - Validates one finding per supplied QQF excipient.
// - Rejects blank, incomplete or malformed responses as needs_review.
// - Accepts only reference entries supplied from SOP 3.4.1.
// - Preserves existing insert handling and other rule handlers.
//
// No automatic retry is introduced by this parser.
// Tasks and replies remain paired by their existing index.

const tasks = (() => {
  try {
    return $('Prepare AI Audit').all().map(i => i.json);
  } catch (e) {
    return [];
  }
})();

const replies = $input.all();

const SRC = {
  sop: (section, note) => ({
    source: 'SOP ' + section,
    source_kind: 'sop',
    ...(note ? { source_note: note } : {}),
  }),

  record: field => ({
    source: 'Art Creation record field "' + field + '"',
    source_kind: 'record',
  }),

  query: ruleId => ({
    source: 'query ' + ruleId + ' text',
    source_kind: 'query',
  }),

  ai: why => ({
    source: 'AI-assisted reading of the artwork against the SOP',
    source_kind: 'record',
    source_note: why,
  }),

  none: why => ({
    source: null,
    source_kind: 'none',
    source_note: why,
  }),
};

function parseReply(item) {
  if (!item || !item.json) return null;

  const j = item.json;

  if (j.error) {
    return {
      error: String(j.error.message || j.error),
    };
  }

  // Existing behavior retained for non-carton handlers.
  const raw = j.output || j.text || j.content || j.data || j;

  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw;
  }

  try {
    return JSON.parse(
      String(raw)
        .replace(/^\s*```(?:json)?/i, '')
        .replace(/```\s*$/, '')
    );
  } catch (e) {
    return {
      parse_error: String(raw).slice(0, 300),
    };
  }
}

const yes = v =>
  v === true || String(v).toLowerCase() === 'true';

const no = v =>
  v === false || String(v).toLowerCase() === 'false';

const known = v => yes(v) || no(v);

function tri(v) {
  return yes(v) ? true : no(v) ? false : null;
}

function squashed(v) {
  const t = String(v == null ? '' : v)
    .replace(/\s+/g, ' ')
    .trim();

  return t || null;
}

// ---------------------------------------------------------------------------
// RULE 1-23
// Existing logic retained.
// ---------------------------------------------------------------------------

// The agent is told to answer with the Spanish SOP entry, but if it gives the English one
// ("For IV Use") show the Spanish equivalent: the artwork is Spanish, and an English
// expected value next to a Spanish found value reads as a language mismatch.
function spanishRoute(task, v) {
  const s = squashed(v);
  if (!s) return null;
  const hit = ((task.reference && task.reference.sop_route_table) || []).find(
    r => String(r.en || '').toLowerCase() === s.toLowerCase()
  );
  return hit ? hit.es : s;
}

function rows_1_23(task, a) {
  const rows = [];

  const inTable =
    task.reference &&
    task.reference.route_found_in_sop_table;

  rows.push({
    constraint:
      'the printed route of administration is one the SOP lists',

    verdict: inTable ? 'pass' : 'fail',

    expected: {
      value: (task.reference.sop_route_table || [])
        .map(r => r.es)
        .join(' | '),

      ...SRC.sop(
        '3.3',
        'the twelve routes in the Route of administration table'
      ),
    },

    found: {
      value: task.artwork.route_as_printed,
      panel: task.artwork.route_panel,

      measured_against: inTable
        ? 'matched the SOP 3.3 entry ' + JSON.stringify(inTable)
        : 'none of the twelve SOP 3.3 entries matched this text',
    },
  });

  if (!a || a.error || a.parse_error) {
    rows.push({
      constraint:
        'the route suits the product and its dosage form',

      verdict: 'needs_review',

      expected: {
        value: null,
        ...SRC.none(
          'The AI step did not return a usable answer.'
        ),
      },

      found: {
        value: a && a.error
          ? 'agent error: ' + a.error
          : 'agent reply could not be parsed',

        measured_against:
          'nothing was assessed, so this is raised for a person to judge',
      },
    });

    return rows;
  }

  rows.push({
    constraint:
      'the product name and the dosage form on the record describe the same product',

    verdict: yes(a.product_matches_dosage_form)
      ? 'pass'
      : no(a.product_matches_dosage_form)
        ? 'fail'
        : 'needs_review',

    expected: {
      value: 'the dosage form the product name implies',
      ...SRC.record('dosage_form'),
    },

    found: {
      value:
        'product ' +
        JSON.stringify(task.record.product_name || '') +
        ' vs dosage form ' +
        JSON.stringify(task.record.dosage_form || ''),

      measured_against:
        squashed(a.product_matches_dosage_form_reason) ||
        'no reason given by the agent',
    },
  });

  rows.push({
    constraint:
      'the dosage form is normally given by the route printed on the artwork',

    verdict: yes(a.dosage_form_implies_route)
      ? 'pass'
      : no(a.dosage_form_implies_route)
        ? 'fail'
        : 'needs_review',

    expected: {
      value:
        spanishRoute(task, a.expected_route_for_this_dosage_form) ||
        'a route consistent with this dosage form',

      ...SRC.ai(
        'which routes a dosage form is given by is clinical knowledge, not a measurement'
      ),
    },

    found: {
      value: task.artwork.route_as_printed,
      panel: task.artwork.route_panel,

      measured_against:
        squashed(a.dosage_form_implies_route_reason) ||
        'no reason given by the agent',
    },
  });

  if (known(a.contradiction)) {
    rows.push({
      constraint:
        'the route and dosage form are not a pharmacologically invalid pair',

      verdict: yes(a.contradiction) ? 'fail' : 'pass',

      expected: {
        value:
          'no contradiction between the route and the dosage form',

        ...SRC.query('1-23'),
      },

      found: {
        value: yes(a.contradiction)
          ? 'contradiction found'
          : 'no contradiction',

        panel: task.artwork.route_panel,

        measured_against:
          squashed(a.contradiction_reason) ||
          'the route printed on the artwork against the dosage form on the record',
      },
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// RULES 1-18 / 1-19
// Existing logic retained.
// ---------------------------------------------------------------------------

function rows_language(task, a, opts) {
  const src = {
    source: 'query ' + task.rule_id + ' text',
    source_kind: 'query',
  };

  if (!a || a.error || a.parse_error) {
    return [{
      constraint: opts.summary,
      verdict: 'needs_review',

      expected: {
        value: null,
        ...SRC.none(
          'The AI step did not return a usable answer.'
        ),
      },

      found: {
        value: a && a.error
          ? 'agent error: ' + a.error
          : 'agent reply could not be parsed',

        measured_against:
          'nothing was assessed, so this is raised for a person to judge',
      },
    }];
  }

  let findings = Array.isArray(a.findings)
    ? a.findings
    : [];

  const fold = v =>
    String(v == null ? '' : v)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();

  const allSpans =
    (task.artwork || {}).body_spans ||
    (task.artwork || {}).header_text ||
    [];

  const isCopy = x => x && x.translatable !== false;

  const bodyText = fold(
    allSpans
      .filter(isCopy)
      .map(x => x.text)
      .join('  ')
  );

  const addressText = fold(
    allSpans
      .filter(x => !isCopy(x))
      .map(x => x.text)
      .join('  ')
  );

  const hasWord = (hay, needle) => {
    if (!hay || !needle) return false;

    let i = hay.indexOf(needle);

    while (i !== -1) {
      const before = i === 0 ? '' : hay[i - 1];
      const after = hay[i + needle.length] || '';
      const isWord = ch => !!ch && /[a-z0-9]/.test(ch);

      if (!isWord(before) && !isWord(after)) {
        return true;
      }

      i = hay.indexOf(needle, i + 1);
    }

    return false;
  };

  let droppedNotOnArtwork = 0;
  let droppedAddressOnly = 0;

  if (allSpans.length) {
    const kept = [];

    for (const f of findings) {
      const t = fold((f && f.text) || '').trim();

      if (!t) {
        droppedNotOnArtwork += 1;
        continue;
      }

      if (hasWord(bodyText, t)) {
        kept.push(f);
        continue;
      }

      if (hasWord(addressText, t)) {
        droppedAddressOnly += 1;
        continue;
      }

      droppedNotOnArtwork += 1;
    }

    findings = kept;
  }

  let droppedNotForeign = 0;

  if (opts.require_not_native) {
    const before = findings.length;

    // A finding must be a word that is NOT Spanish. The model sometimes sets
    // is_spanish_word:false and then contradicts itself in the same record
    // (execution #####: "recubiertas" -> spanish_equivalent "recubiertas",
    // "USO" -> "uso", "Tabletas" -> "the standard term is comprimidos").
    // Those are valid Spanish or a terminology preference, which this rule is
    // not about, so they are dropped here rather than trusted.
    const plain = x => String(x == null ? '' : x)
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    findings = findings.filter(f => {
      if (!f || f.is_spanish_word !== false) return false;
      const eq = plain(f.spanish_equivalent);
      if (eq && eq === plain(f.text)) return false;
      if (/(standard|preferred|usual|more (common|formal|idiomatic))[^.]*term/i
            .test(String(f.why || ''))) return false;
      return true;
    });

    droppedNotForeign = before - findings.length;
  }

  const seen = new Map();

  for (const f of findings) {
    const k = String(f.text || '')
      .trim()
      .toLowerCase();

    if (!seen.has(k)) {
      seen.set(k, {
        ...f,
        occurrences: 1,
        panels: f.panel ? [f.panel] : [],
      });
    } else {
      const e = seen.get(k);
      e.occurrences += 1;

      if (f.panel && !e.panels.includes(f.panel)) {
        e.panels.push(f.panel);
      }
    }
  }

  findings = [...seen.values()];

  const rows = [{
    reasoning: null,
    constraint: opts.summary,
    verdict: findings.length ? 'fail' : 'pass',

    expected: {
      value: opts.expected,
      ...src,
    },

    found: {
      value: findings.length
        ? findings.length +
          ' found: ' +
          findings
            .map(f => JSON.stringify(f.text))
            .join(', ')
            .slice(0, 140)
        : 'none found',

      measured_against:
        (
          a.checked_span_count != null
            ? a.checked_span_count
            : (task.artwork.span_count || 0)
        ) +
        ' ' +
        opts.surface +
        ' read on this component' +

        (
          droppedNotOnArtwork
            ? '. ' +
              droppedNotOnArtwork +
              ' reported word(s) were discarded because they ' +
              'do not appear as whole words anywhere on this component -- ' +
              'they were not read off the artwork, so they cannot be defects on it'
            : ''
        ) +

        (
          droppedAddressOnly
            ? '. ' +
              droppedAddressOnly +
              ' further word(s) were discarded because they appear only ' +
              'in blocks that are not translatable copy -- the manufacturer ' +
              'address, a registration number, a batch code, an AC reference, ' +
              'a barcode, a colour name, a dimension or the trade name'
            : ''
        ) +

        (
          droppedNotForeign
            ? '. ' +
              droppedNotForeign +
              ' further word(s) were reported but discarded: the agent ' +
              'did not assert they were non-Spanish, which makes them ' +
              'a word-choice opinion rather than a language error'
            : ''
        ),
    },
  }];

  const pass2 = new Map(
    (Array.isArray(a.pass_2_review) ? a.pass_2_review : [])
      .filter(x => x && x.text)
      .map(x => [fold(x.text).trim(), x])
  );

  for (const f of findings) {
    const p2 = pass2.get(fold(f.text).trim());
    const why = squashed(f.why);
    const sentence = p2 && squashed(p2.full_sentence);
    rows.push({
      // ONE extra field: why the agent flagged this (shown above the table).
      reasoning:
        (why || 'the agent gave no reason') +
        (sentence ? ' Read in its sentence: "' + sentence.slice(0, 200) + '"' : ''),
      constraint:
        opts.each +
        ' ' +
        JSON.stringify(String(f.text || '').slice(0, 60)) +

        (
          f.occurrences > 1
            ? ' (' + f.occurrences + ' occurrences)'
            : ''
        ),

      verdict: 'fail',

      expected: {
        value:
          f.spanish_equivalent ||
          f.english_equivalent ||
          opts.expected,

        ...src,
      },

      found: {
        value: String(f.text || ''),

        ...(f.panel ? { panel: f.panel } : {}),

        ...(
          f.panels && f.panels.length > 1
            ? { panels: f.panels }
            : {}
        ),

        measured_against:
          squashed(f.why) ||
          'no reason given by the agent',
      },
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// NUMERIC THRESHOLDS (SOP 3.4.2 entries such as Lactosa / Galactosa / Glucosa "5 g",
// Xilitol / Maltitol "10 g") -- decided in code from the QQ quantity, never by the AI.
// Added 2026-11-26 (owner-approved):
//   per-dose amount = QQ mg per unit x UNITS_PER_DOSE
//   - a mixture / premix (e.g. Opadry) counts as its WHOLE mass (upper bound, so no
//     component percentage is needed)
//   - below the threshold            -> the entry does not apply (not_applicable)
//   - at or above the threshold      -> the "x g" wording is required (null = fail)
//   - quantity missing in the QQ     -> fail, reason says "quantity missing"
// Only plain mass thresholds ("5 g", "10 g", "250 mg") are handled here; every other
// threshold form (per kg/day, mmol, "Cero", "Menos de ...") is left to the existing flow.
// ---------------------------------------------------------------------------

const UNITS_PER_DOSE = 20;

const normTxt = s =>
  String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();

function thresholdFor(task, m) {
  const eu = (task.reference && task.reference.eu_excipients) || [];
  const w = normTxt(m.required_wording);
  if (!w) return null;
  const nm = normTxt(m.name || m.section);
  const ref =
    eu.find(e => normTxt(e.w) === w && normTxt(e.n) === nm) ||
    eu.find(e => normTxt(e.w) === w) ||
    (w.length >= 30
      ? eu.find(e => normTxt(e.n) === nm && normTxt(e.w).startsWith(w.slice(0, 30)))
      : null);
  if (!ref) return null;
  const t = /^\s*(\d+(?:[.,]\d+)?)\s*(g|mg)\s*$/i.exec(String(ref.t || ''));
  if (!t) return null;
  const v = Number(t[1].replace(',', '.'));
  return { text: String(ref.t).trim(), mg: t[2].toLowerCase() === 'g' ? v * 1000 : v };
}

function qtyFor(task, excipient) {
  const key = normTxt(excipient);
  const list = (task.record && task.record.qqf_excipients) || [];
  const row = list.find(x => x && normTxt(x.name) === key);
  if (!row) return { qty: null, why: 'the excipient is not among the QQ rows sent' };
  if (typeof row.qty_mg_per_unit === 'number') {
    return {
      qty: row.qty_mg_per_unit,
      upper: !!row.is_mixture,
      basis: row.qty_basis || 'QQ quantity per unit',
    };
  }
  if (typeof row.premix_mg_per_unit === 'number') {
    return {
      qty: row.premix_mg_per_unit,
      upper: true,
      basis: 'mass of the premix "' + (row.from_premix || '') + '"',
    };
  }
  return { qty: null, why: 'the QQ row has no mg-per-unit value (c.s.p. or blank)' };
}

const mgText = n => (Math.round(n * 100) / 100) + ' mg';

// ---------------------------------------------------------------------------
// EXISTING EXCIPIENT HANDLER
// Preserved for inserts and other non-carton components.
// ---------------------------------------------------------------------------

function rows_excipient_warning_match(task, a) {
  if (!a || a.error || a.parse_error) {
    return [{
      constraint:
        'the excipient-warning check for this component',

      verdict: 'needs_review',

      expected: {
        value: null,
        ...SRC.none(
          'The AI step did not return a usable answer.'
        ),
      },

      found: {
        value: a && a.error
          ? 'agent error: ' + a.error
          : 'reply could not be parsed',
      },
    }];
  }

  const findings = Array.isArray(a.findings)
    ? a.findings
    : [];

  if (!findings.length) {
    return [{
      constraint:
        'the excipient-warning check for this component',

      verdict: 'needs_review',

      expected: {
        value: null,
        ...SRC.none(
          'The agent returned no findings for any excipient.'
        ),
      },

      found: {
        value:
          '0 findings for ' +
          (task.record.qqf_excipients || []).length +
          ' excipient(s) sent',

        measured_against:
          'the QQ formula excipients this task supplied',
      },
    }];
  }

  const rows = [];

  for (const f of findings) {
    const excipient = String(f.excipient || '').trim();

    const matches = Array.isArray(f.matched_entries)
      ? f.matched_entries
      : [];

    if (!matches.length) {
      rows.push({
        constraint:
          '"' + excipient + '" carries a mandatory warning',

        verdict: 'not_applicable',

        expected: {
          value: null,
          ...SRC.none(
            'No SOP 3.4 or EU annex entry matches this excipient, ' +
            'so no warning is required for it.'
          ),
        },

        found: {
          value: 'no matching reference entry',

          measured_against:
            squashed(f.no_match_reason) ||
            'no reason given by the agent',
        },
      });

      continue;
    }

    rows.push({
      constraint:
        '"' + excipient + '" carries a mandatory warning',

      verdict: 'present',

      expected: {
        value: null,
        ...SRC.none(
          'Informational -- which reference entry or entries ' +
          'this excipient matched; the wording each one requires ' +
          'and whether the artwork conveys it are graded below.'
        ),
      },

      found: {
        value: matches
          .map(m =>
            (
              m.source === 'sop'
                ? 'SOP ' + (m.section || '3.4')
                : 'SOP 3.4.2'
            ) +
            ' – ' +
            (m.name || 'unnamed entry')
          )
          .join('; '),

        measured_against:
          'matched against SOP_EXCIPIENT_WARNINGS and EU_EXCIPIENTS by substance',
      },
    });

    for (const m of matches) {
      const src = m.source === 'sop'
        ? SRC.sop(
            squashed(m.section) || 'local wording',
            'local wording actually used on these artworks'
          )
        : {
            source:
              'SOP 3.4.2 (' +
              (m.name || m.section || '') +
              ')',

            source_kind: 'sop',
          };

      // Conflicting wording for one excipient (e.g. SOP 3.4.1 says six months and
      // SOP 3.4.2 or the EU annex says a different age): the agent grades the
      // SAFER entry, the one that covers the other, and marks the covered entry
      // superseded_by. A covered entry is shown but not graded, so one
      // underlying defect is not counted twice and a compliant artwork is not
      // failed for the weaker wording.
      const supersededBy = squashed(m.superseded_by);
      if (supersededBy) {
        rows.push({
          constraint:
            'the warning for "' + excipient + '" (' + (m.name || 'unnamed entry') +
            ') is conveyed on this component',
          verdict: 'not_applicable',
          expected: { value: m.required_wording || null, ...src },
          found: {
            value: null,
            measured_against:
              'Conflicting wording: this entry is covered by the safer entry "' +
              supersededBy + '", which is the one graded. ' +
              (squashed(m.why) || ''),
          },
        });
        continue;
      }

      // ---- numeric threshold entries are decided here, in code -----------------
      const thr = thresholdFor(task, m);
      if (thr) {
        const q = qtyFor(task, excipient);
        const conv = tri(m.warning_conveyed_on_artwork);
        const label =
          'the warning for "' + excipient + '" (' + (m.name || 'unnamed entry') +
          ') is conveyed on this component';

        if (q.qty == null) {
          rows.push({
            constraint: label,
            verdict: conv === true ? 'pass' : 'fail',
            expected: { value: m.required_wording || null, ...src },
            found: {
              value: m.artwork_quote ? '"' + m.artwork_quote + '"' : 'not found on this component',
              measured_against:
                'quantity missing: ' + q.why + ', so the ' + thr.text +
                ' threshold of this entry cannot be tested' +
                (conv === true ? '; the wording is present on the artwork.' : '; failed per rule (unknown = fail).'),
            },
          });
          continue;
        }

        const perDose = q.qty * UNITS_PER_DOSE;
        const calc =
          '"' + excipient + '": ' + mgText(q.qty) + ' per unit x ' + UNITS_PER_DOSE +
          ' units = ' + mgText(perDose) + ' per dose' +
          (q.upper ? ' (upper bound: the whole mixture counted as the substance)' : '') +
          ' [' + q.basis + ']';

        if (perDose < thr.mg) {
          rows.push({
            constraint: label,
            verdict: 'not_applicable',
            expected: { value: m.required_wording || null, ...src },
            found: {
              value: null,
              measured_against:
                calc + ' is below the ' + thr.text + ' threshold of this entry, so it does not apply.',
            },
          });
          continue;
        }

        rows.push({
          constraint: label,
          verdict: conv === true ? 'pass' : 'fail',
          expected: { value: m.required_wording || null, ...src },
          found: {
            value: m.artwork_quote ? '"' + m.artwork_quote + '"' : 'not found on this component',
            measured_against:
              calc + ' reaches the ' + thr.text + ' threshold, so the "x g" wording is required' +
              (conv === true ? ' and it is present.' : ' and it is missing.'),
          },
        });
        continue;
      }

      const conveyed = tri(m.warning_conveyed_on_artwork);

      rows.push({
        constraint:
          'the warning for "' +
          excipient +
          '" (' +
          (m.name || 'unnamed entry') +
          ') is conveyed on this component',

        verdict: conveyed === null
          ? 'needs_review'
          : conveyed
            ? 'pass'
            : 'fail',

        expected: {
          value: m.required_wording || null,
          ...src,
        },

        found: {
          value: m.artwork_quote
            ? '"' + m.artwork_quote + '"'
            : 'not found on this component',

          measured_against:
            squashed(m.why) ||
            'no reason given by the agent',
        },
      });

      if (m.insert_conveyed_on_artwork !== undefined) {
        const insertConveyed =
          tri(m.insert_conveyed_on_artwork);

        rows.push({
          constraint:
            'the warning for "' +
            excipient +
            '" (' +
            (m.name || 'unnamed entry') +
            ') is also conveyed on the insert',

          verdict: insertConveyed === null
            ? 'needs_review'
            : insertConveyed
              ? 'pass'
              : 'fail',

          expected: {
            value: m.required_wording || null,
            ...src,
          },

          found: {
            value: m.insert_quote
              ? '"' + m.insert_quote + '"'
              : 'not found on the insert',

            measured_against:
              squashed(m.why) ||
              'no reason given by the agent',
          },
        });
      }
    }
  }

  return rows;
}

// ---------------------------------------------------------------------------
// NEW: CARTON-ONLY RULE 1-25 VALIDATION
// ---------------------------------------------------------------------------

function cartonReview(reason) {
  return [{
    constraint:
      'the carton excipient-warning response is complete and usable',

    verdict: 'needs_review',

    expected: {
      value:
        'one valid result per supplied QQF excipient, ' +
        'using only the supplied SOP 3.4.1 references',

      ...SRC.query('1-25'),
    },

    found: {
      value: reason,
      measured_against:
        'AI response format, QQF excipient coverage and carton reference scope',
    },
  }];
}

function cartonKey(v) {
  // Labels must match the supplied formula names.
  // Only case and whitespace are normalized here.
  return String(v == null ? '' : v)
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function decodeCartonFindings(value) {
  let result = value;

  // Handle JSON strings, including a second encoding layer.
  for (let i = 0; i < 2 && typeof result === 'string'; i++) {
    const text = result
      .trim()
      .replace(/^\s*```(?:json)?/i, '')
      .replace(/```\s*$/, '')
      .trim();

    if (!text) {
      throw new Error('The findings field is blank.');
    }

    result = JSON.parse(text);
  }

  if (!Array.isArray(result)) {
    throw new Error(
      'The findings field must contain an array.'
    );
  }

  return result;
}

function rows_carton_excipient_warning_match(task, a) {
  const record = task.record || {};
  const reference = task.reference || {};

  const supplied = record.qqf_excipients;

  if (!Array.isArray(supplied) || !supplied.length) {
    return cartonReview(
      'No QQF excipient list was supplied for this carton task.'
    );
  }

  if (
    !a ||
    typeof a !== 'object' ||
    Array.isArray(a) ||
    a.error ||
    a.parse_error
  ) {
    return cartonReview(
      a && a.error
        ? 'AI processing error: ' + a.error
        : 'The AI response is missing or could not be parsed.'
    );
  }

  if (!Object.prototype.hasOwnProperty.call(a, 'findings')) {
    return cartonReview(
      'The AI response contains no findings field.'
    );
  }

  let findings;

  try {
    findings = decodeCartonFindings(a.findings);
  } catch (e) {
    return cartonReview(
      'Invalid findings format: ' + e.message
    );
  }

  // The QQF lists the active ingredient too (function "Activo"). It is not an
  // excipient and carries no excipient warning, so the agent is not required to
  // return a finding for it -- on ##### the carton came back 9 of 10 with
  // only the active (Aciclovir) missing and the whole rule fell to
  // needs_review. If the agent does return one it is simply ignored.
  const isActiveRow = x =>
    x && typeof x === 'object' && /^activ/i.test(String(x.function || '').trim());
  const activeKeys = new Set(
    supplied.filter(isActiveRow).map(x => cartonKey(String(x.name || '').trim()))
  );
  const excipientRows = supplied.filter(x => !isActiveRow(x));

  const expectedNames = (excipientRows.length ? excipientRows : supplied).map(x =>
    String(
      typeof x === 'string'
        ? x
        : (x && x.name) || ''
    ).trim()
  );

  if (expectedNames.some(name => !name)) {
    return cartonReview(
      'A supplied QQF excipient has no name.'
    );
  }

  const expectedKeys = expectedNames.map(cartonKey);

  if (new Set(expectedKeys).size !== expectedKeys.length) {
    return cartonReview(
      'The supplied QQF list contains duplicate excipient names; ' +
      'name-based coverage cannot be verified unambiguously.'
    );
  }

  const allowed = reference.sop_excipient_warnings;

  if (!Array.isArray(allowed)) {
    return cartonReview(
      'The carton SOP warning reference list was not supplied.'
    );
  }

  const allowedCartonEntries = allowed.filter(entry =>
    entry &&
    String(entry.s || '').trim() === '3.4.1'
  );

  if (allowedCartonEntries.length !== allowed.length) {
    return cartonReview(
      'The carton reference list contains entries outside SOP 3.4.1.'
    );
  }

  const expectedSet = new Set(expectedKeys);
  const returned = new Map();

  for (const f of findings) {
    if (!f || typeof f !== 'object' || Array.isArray(f)) {
      return cartonReview(
        'A findings entry is not a valid object.'
      );
    }

    const name = String(f.excipient || '').trim();
    const key = cartonKey(name);

    if (name && activeKeys.has(key) && !expectedSet.has(key)) continue;

    if (!name || !expectedSet.has(key)) {
      return cartonReview(
        'The AI returned an unknown excipient label: ' +
        JSON.stringify(name) +
        '. Labels must match the supplied QQF names.'
      );
    }

    if (returned.has(key)) {
      return cartonReview(
        'The AI returned more than one result for "' +
        name +
        '".'
      );
    }

    if (!Array.isArray(f.matched_entries)) {
      return cartonReview(
        'The matched_entries field for "' +
        name +
        '" must be an array.'
      );
    }

    if (
      !f.matched_entries.length &&
      !squashed(f.no_match_reason)
    ) {
      return cartonReview(
        'The AI returned no matching warning for "' +
        name +
        '" but supplied no explanation.'
      );
    }

    for (const m of f.matched_entries) {
      if (!m || typeof m !== 'object' || Array.isArray(m)) {
        return cartonReview(
          'An invalid warning-match object was returned for "' +
          name +
          '".'
        );
      }

      if (
        String(m.source || '').trim().toLowerCase() !== 'sop' ||
        String(m.section || '').trim() !== '3.4.1'
      ) {
        return cartonReview(
          'The warning match for "' +
          name +
          '" is outside the permitted carton SOP 3.4.1 scope.'
        );
      }

      const matchedReference = allowedCartonEntries.find(entry =>
        cartonKey(entry.n) === cartonKey(m.name)
      );

      if (!matchedReference) {
        return cartonReview(
          'The AI cited a warning entry that was not supplied ' +
          'in the carton reference list for "' +
          name +
          '": ' +
          JSON.stringify(m.name || '')
        );
      }

      if (
        squashed(m.required_wording) !==
        squashed(matchedReference.w)
      ) {
        return cartonReview(
          'The required wording returned for "' +
          name +
          '" does not match the supplied SOP 3.4.1 reference.'
        );
      }

      const answer = m.warning_conveyed_on_artwork;

      if (
        !known(answer) &&
        String(answer || '').trim().toLowerCase() !== 'unknown'
      ) {
        return cartonReview(
          'The warning-presence answer for "' +
          name +
          '" must be true, false or unknown.'
        );
      }

      if (!squashed(m.why)) {
        return cartonReview(
          'The warning match for "' +
          name +
          '" has no explanation.'
        );
      }

      if (
        yes(answer) &&
        !squashed(m.artwork_quote)
      ) {
        return cartonReview(
          'The AI says the warning for "' +
          name +
          '" is present but supplied no artwork quotation.'
        );
      }
    }

    returned.set(key, f);
  }

  const missing = expectedNames.filter(
    name => !returned.has(cartonKey(name))
  );

  if (missing.length) {
    return cartonReview(
      'The AI returned results for ' +
      returned.size +
      ' of ' +
      expectedNames.length +
      ' supplied excipients. Missing: ' +
      missing.join('; ')
    );
  }

  // Restore the supplied QQF order.
  const normalizedFindings = expectedNames.map(name => ({
    ...returned.get(cartonKey(name)),
    excipient: name,

    matched_entries:
      returned.get(cartonKey(name)).matched_entries.map(m => ({
        ...m,
        source: 'sop',
        section: '3.4.1',
      })),
  }));

  const rows = rows_excipient_warning_match(
    task,
    {
      ...a,
      findings: normalizedFindings,
    }
  );

  // Carton-specific evidence: no EU annex applies.
  for (const row of rows) {
    if (
      row.verdict === 'not_applicable' &&
      row.expected
    ) {
      row.expected.source_note =
        'No supplied SOP 3.4.1 carton warning entry matches ' +
        'this excipient. EU-annex requirements are not applied ' +
        'to this carton check.';
    }

    if (
      row.verdict === 'present' &&
      row.found
    ) {
      row.found.measured_against =
        'matched by substance against the supplied SOP 3.4.1 ' +
        'carton warning references only';
    }
  }

  return rows;
}

function rows_1_25(task, a) {
  const component = String(task.component_type || '');

  // Existing insert handling is preserved.
  if (/insert/i.test(component)) {
    return rows_excipient_warning_match(task, a);
  }

  if (/carton/i.test(component)) {
    return rows_carton_excipient_warning_match(task, a);
  }

  return rows_excipient_warning_match(task, a);
}

// ---------------------------------------------------------------------------
// RULE 5-5
// Existing logic retained.
// ---------------------------------------------------------------------------

function rows_5_5(task, a) {
  if (!a || a.error || a.parse_error) {
    return [{
      constraint:
        'reconstitution instructions on this component, against the Pack Insert (PIL)',

      verdict: 'needs_review',

      expected: {
        value: null,
        ...SRC.none(
          'The AI step did not return a usable answer.'
        ),
      },

      found: {
        value: a && a.error
          ? 'agent error: ' + a.error
          : 'reply could not be parsed',
      },
    }];
  }

  const pilRef = {
    source: 'Pack Insert (PIL) reference document',
    source_kind: 'record',
  };

  const reasonSrc = {
    measured_against:
      squashed(a.why) ||
      'no reason given by the agent',
  };

  const quote = a.quote
    ? '"' + a.quote + '"'
    : 'not found on this component';

  const diffs = Array.isArray(a.differences)
    ? a.differences.filter(Boolean)
    : [];

  const present = tri(a.reconstitution_instructions_present);

  const rows = [{
    constraint:
      'reconstitution instructions are present on this component',

    verdict: present === null
      ? 'needs_review'
      : present
        ? 'pass'
        : 'fail',

    expected: {
      value: 'present',
      ...pilRef,
    },

    found: {
      value: quote,
      ...reasonSrc,
    },
  }];

  if (present) {
    const complete = tri(a.complete);

    rows.push({
      constraint:
        'the instructions are complete -- diluent name, concentration, ' +
        'quantity, and any further dilution or final volume all stated',

      verdict: complete === null
        ? 'needs_review'
        : complete
          ? 'pass'
          : 'fail',

      expected: {
        value: 'all required details stated',
        ...pilRef,
      },

      found: {
        value: complete === false && diffs.length
          ? 'missing: ' + diffs.join('; ')
          : quote,

        ...reasonSrc,
      },
    });

    const consistent = tri(a.consistent_with_pil);

    rows.push({
      constraint:
        'the instructions are consistent with the Pack Insert (PIL)',

      verdict: consistent === null
        ? 'needs_review'
        : consistent
          ? 'pass'
          : 'fail',

      expected: {
        value: 'no difference from the PIL',
        ...pilRef,
      },

      found: {
        value: consistent === false && diffs.length
          ? 'differs: ' + diffs.join('; ')
          : quote,

        ...reasonSrc,
      },
    });
  }

  return rows;
}

// ---------------------------------------------------------------------------
// RULE 1-52
// Spanish text only, judged on its own (English artwork not used since 2026-12-09).
// ---------------------------------------------------------------------------

function rows_1_52(task, a) {
  // 2026-12-09 (owner): the English artwork is no longer used. The query asks whether the
  // Spanish text is complete, clear and technically accurate ON ITS OWN, so every row here
  // is about the Spanish text only.
  const CONSTRAINT = 'the Spanish text is complete, clear and technically accurate on its own';
  const EXPECTED = 'complete, clear and technically accurate on its own';

  if (!a || a.error || a.parse_error) {
    return [{
      constraint: CONSTRAINT,

      verdict: 'needs_review',

      expected: {
        value: null,
        ...SRC.none(
          'The AI step did not return a usable answer.'
        ),
      },

      found: {
        value: a && a.error
          ? 'agent error: ' + a.error
          : 'reply could not be parsed',
      },
    }];
  }

  const findings = Array.isArray(a.findings)
    ? a.findings
    : [];

  if (!findings.length) {
    return [{
      constraint: CONSTRAINT,

      verdict: 'pass',

      expected: {
        value: EXPECTED,
        ...SRC.query('1-52'),
      },

      found: {
        value: 'no problems reported',

        measured_against:
          'the Spanish text of this component, read on its own (the header table is not part of it)',
      },
    }];
  }

  // The agent is asked to say, per finding, whether the problem really affects
  // understanding (changes_meaning). It can still list wording it was told to
  // ignore -- a finding the agent itself called harmless used to fail the rule.
  // Verdict stays in code: a finding is set aside only when the agent says it
  // does not change the meaning, or its own reason says it is not a defect.
  // Set-aside findings are still shown as rows.
  const NOT_A_DEFECT_WHY =
    /\bnot (a|an) (gap|omission|ambiguity|contradiction|defect|error|difference|problem)\b|\bis not (a|an) (gap|omission|ambiguity|contradiction|defect|error|problem)\b|\b(correct|standard|approved|acceptable) (spanish )?(translation|abbreviation|form|wording)\b|\bdoes not (materially )?(change|alter) the meaning\b|\bno (material )?(difference|change) in meaning\b/i;

  const setAside = [];
  const real = [];
  for (const f of findings) {
    const flagged = f.changes_meaning;
    let why = null;
    if (no(flagged)) why = 'the agent states this does not affect the meaning';
    else if (NOT_A_DEFECT_WHY.test(String(f.why || ''))) why = 'the agent own reason says this is not a defect';
    (why ? setAside : real).push({ f, why });
  }

  const asideRows = setAside.map(({ f, why }) => ({
    constraint:
      String(f.issue || 'content problem').replace(/_/g, ' ') +
      ' -- Spanish panel ' + JSON.stringify(String(f.spanish_panel || '?')) +
      ' (set aside: ' + why + ')',
    verdict: 'pass',
    expected: { value: EXPECTED, ...SRC.query('1-52') },
    found: {
      value: f.spanish_text || '',
      panel: f.spanish_panel || undefined,
      measured_against: squashed(f.why) || 'no reason given by the agent',
    },
  }));

  if (!real.length) {
    return [{
      constraint: CONSTRAINT,
      verdict: 'pass',
      expected: { value: EXPECTED, ...SRC.query('1-52') },
      found: {
        value: 'no material problems (' + setAside.length + ' reported wording point(s) set aside as not affecting the meaning)',
        measured_against: 'the Spanish text of this component, read on its own',
      },
    }, ...asideRows];
  }

  return [...real.map(({ f }) => ({
    constraint:
      String(f.issue || 'content problem')
        .replace(/_/g, ' ') +
      ' -- Spanish panel ' +
      JSON.stringify(String(f.spanish_panel || '?')),

    verdict: 'fail',

    expected: {
      value: EXPECTED,

      ...SRC.query('1-52'),
    },

    found: {
      value: f.spanish_text || '',
      panel: f.spanish_panel || undefined,

      measured_against:
        squashed(f.why) ||
        'no reason given by the agent',
    },
  })), ...asideRows];
}

// ---------------------------------------------------------------------------
// RULE 6-4
// Existing logic retained.
// ---------------------------------------------------------------------------

function rows_6_4(task, a) {
  if (!a || a.error || a.parse_error) {
    return [{
      constraint:
        'the reconstitution-reference and diluent-reference statements are conveyed',

      verdict: 'needs_review',

      expected: {
        value: null,
        ...SRC.none(
          'The AI step did not return a usable answer.'
        ),
      },

      found: {
        value: a && a.error
          ? 'agent error: ' + a.error
          : 'reply could not be parsed',
      },
    }];
  }

  const p1 = tri(a.reconstitution_reference_present);
  const p2 = tri(a.diluent_template_followed);

  const reasonSrc = {
    measured_against:
      squashed(a.why) ||
      'no reason given by the agent',
  };

  return [
    {
      constraint:
        'the reconstitution-reference statement is conveyed',

      verdict: p1 === null
        ? 'needs_review'
        : p1
          ? 'pass'
          : 'fail',

      expected: {
        value: '[[PLACEHOLDER: SOP wording]]',
        ...SRC.query('6-4'),
      },

      found: {
        value: a.reconstitution_quote
          ? '"' + a.reconstitution_quote + '"'
          : 'not found on this component',

        ...reasonSrc,
      },
    },

    {
      constraint:
        'the diluent-reference statement follows the required template',

      verdict: p2 === null
        ? 'needs_review'
        : p2
          ? 'pass'
          : 'fail',

      expected: {
        value:
          'quantity + substance name + volume + diluent name + percentage',

        ...SRC.query('6-4'),
      },

      found: {
        value: a.diluent_quote
          ? '"' + a.diluent_quote + '"'
          : 'not found on this component',

        ...reasonSrc,
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// HANDLER REGISTRY
// ---------------------------------------------------------------------------

const HANDLERS = {
  '1-23': rows_1_23,

  '1-18': (t, a) => rows_language(t, a, {
    summary:
      'the body text of this Spanish artwork contains no English-only words',

    expected:
      'Spanish throughout, apart from names, units and codes',

    each: 'not a Spanish word:',
    surface: 'body spans',
    require_not_native: true,
  }),

  '1-19': (t, a) => rows_language(t, a, {
    summary: 'the tabular header is in English',

    expected:
      'English throughout, apart from names, colours and codes',

    each: 'non-English value in the header:',
    surface: 'header values',
  }),

  '1-25': rows_1_25,

  '5-5': rows_5_5,
  '6-4': rows_6_4,
  '1-52': rows_1_52,
};

const APPEND_RULES = new Set();

// ---------------------------------------------------------------------------
// BUILD ONE RESULT PER TASK
// ---------------------------------------------------------------------------

const out = [];

for (let i = 0; i < tasks.length; i++) {
  const task = tasks[i];

  if (!task || task.no_tasks) {
    out.push({
      json: {
        rule_id: null,
        ai_audit: true,
        verdict: 'not_applicable',

        note: task
          ? task.reason
          : 'No AI tasks were prepared for this artwork.',
      },
    });

    continue;
  }

  const handler = HANDLERS[task.rule_id];
  const answer = parseReply(replies[i]);

  const rows = handler
    ? handler(task, answer)
    : [{
        constraint:
          'AI-assisted check for rule ' + task.rule_id,

        verdict: 'needs_review',

        expected: {
          value: null,
          ...SRC.none(
            'No parser is registered for this rule id.'
          ),
        },

        found: {
          value: String(JSON.stringify(answer)).slice(0, 300),
        },
      }];

  const failed = rows.filter(
    r => r.verdict === 'fail'
  );

  out.push({
    json: {
      rule_id: task.rule_id,
      ai_audit: true,
      page_key: task.page_key,
      page_number: task.page_number,
      component_type: task.component_type,
      query_text: task.query_text,

      report_mode: APPEND_RULES.has(task.rule_id)
        ? 'append'
        : 'replace',

      verdict: failed.length
        ? 'fail'
        : rows.some(r => r.verdict === 'needs_review')
          ? 'needs_review'
          : 'pass',

      failed_constraints: failed.map(r => ({
        constraint: r.constraint,

        required: r.expected
          ? r.expected.value
          : null,

        reference_source: r.expected
          ? r.expected.source
          : null,

        found: r.found
          ? r.found.value
          : null,

        // why this failed, in words -- printed above the evidence table
        ...(() => {
          const why = 'reasoning' in r
            ? r.reasoning
            : (r.found && r.found.measured_against) || null;
          return why ? { reasoning: String(why) } : {};
        })(),
      })),

      evidence: rows,

      note:
        'AI-assisted. The agent supplied the facts marked as its own source; ' +
        'every verdict on this rule was decided in "Parse AI Audit" ' +
        'from those facts, not by the agent.',
    },
  });
}

return out;
