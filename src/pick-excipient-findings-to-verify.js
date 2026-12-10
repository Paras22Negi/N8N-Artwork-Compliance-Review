// n8n Code node: "Pick Excipient Findings To Verify"
// Pick Excipient Findings To Verify
// Sits between "Apply Language Verdicts" and "Parse AI Audit". For every excipient-warning task (1-25, 1-29) whose
// first reviewer answered, it prepares ONE verification item: the original instructions the first reviewer followed
// (verbatim, so the verifier works to the same rules), the artwork text, the excipients of record and the answer with an
// id on every matched entry (<execution>:T<task>:E<excipient>:M<entry>). The replies are passed on untouched in
// `_replies` (first item only); "Apply Excipient Verdicts" applies the verifier's decisions by id.
const tasks = (() => { try { return $('Prepare AI Audit').all().map((i) => i.json); } catch (e) { return []; } })();
const replies = $input.all().map((i) => i.json);
const RULES = ['1-25', '1-29'];

function parseOut(j) {
  if (!j || j.error) return null;
  const raw = j.output || j.text || j.content || j.data || j;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try { return JSON.parse(String(raw).replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '')); } catch (e) { return null; }
}

const items = [];
replies.forEach((r, idx) => {
  const t = tasks[idx];
  if (!t || !RULES.includes(t.rule_id)) return;
  const a = parseOut(r);
  let findings = a && a.findings;
  if (typeof findings === 'string') { try { findings = JSON.parse(findings); } catch (e) { findings = null; } }
  if (!Array.isArray(findings) || !findings.length) return;
  const answer = findings.map((f, fi) => ({
    excipient: f && f.excipient,
    no_match_reason: f && f.no_match_reason,
    matched_entries: ((f && f.matched_entries) || []).map((m, mi) => ({
      id: $execution.id + ':T' + idx + ':E' + fi + ':M' + mi,
      source: m.source, section: m.section, name: m.name, required_wording: m.required_wording,
      warning_conveyed_on_artwork: m.warning_conveyed_on_artwork, artwork_quote: m.artwork_quote,
      insert_conveyed_on_artwork: m.insert_conveyed_on_artwork, insert_quote: m.insert_quote,
      superseded_by: m.superseded_by, why: m.why,
    })),
  }));
  if (!answer.some((f) => f.matched_entries.length)) return;
  items.push({
    idx, rule_id: t.rule_id, component: t.component_type,
    payload: {
      idx, rule_id: t.rule_id, component: t.component_type,
      original_instructions: t.question,
      reference_notes: t.reference && t.reference.note,
      artwork: t.artwork,
      excipients_of_record: t.record && t.record.qqf_excipients,
      reviewer_answer: { findings: answer },
    },
  });
});

if (!items.length) return [{ json: { has_work: false, _replies: replies } }];
return items.map((x, n) => ({ json: { has_work: true, idx: x.idx, payload: x.payload, ...(n === 0 ? { _replies: replies } : {}) } }));

