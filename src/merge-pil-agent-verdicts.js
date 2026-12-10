// n8n Code node: "Merge PIL Agent Verdicts"
// Merge PIL Agent Verdicts -- three reviewers (same prompt, same section text, different
// models) each produced a Query 1-50 answer for this section. This node merges them into
// ONE answer in the same JSON shape agent 1 alone used to return, so "Format PIL
// Comparison Result" and everything after it work unchanged, and records who said what
// in agent_review so the report can show it as a table.
//
// Policy: UNION. An issue any agent reports is kept (the point of three agents is to catch
// what one misses); the votes show how many agreed. The most severe severity reported wins.
// An agent that failed, returned nothing, or returned unreadable JSON is shown as such and
// never counted as "found nothing".
const AGENTS = [
  { id: 'agent1', label: 'Agent 1', model: 'deepseek-v4.1-flash' },
  { id: 'agent2', label: 'Agent 2', model: 'deepseek-v4-flash' },
  { id: 'agent3', label: 'Agent 3', model: 'qwen3.7-flash' },
];
const SEV = ['info', 'verify', 'minor', 'major', 'critical'];
const base = $('Carry Agent 2 Result').first().json;
const cur = $input.first().json;
const rawOf = (j) => { const r = j.output ?? j.text ?? j.content ?? j.data ?? ''; return typeof r === 'string' ? r : JSON.stringify(r); };
const raws = [base.a1_output, base.a2_failed ? '' : base.a2_output, rawOf(cur)];

function parse(raw) {
  const s = String(raw || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  if (!s) return { status: 'no answer' };
  let d = null;
  try { d = JSON.parse(s); } catch (e) {
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a !== -1 && b > a) { try { d = JSON.parse(s.slice(a, b + 1)); } catch (e2) { d = null; } }
  }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return { status: 'unreadable reply' };
  const all = [...(d.content_structure_issues || []), ...(d.grammar_formatting_issues || [])];
  if (all.some((i) => /Review incomplete/i.test(String((i && i.constraint) || '')))) return { status: 'incomplete' };
  return { status: 'ok', data: d };
}
const parsed = raws.map(parse);
const ok = parsed.map((p) => p.status === 'ok');

const norm = (t) => String(t == null ? '' : t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const keyOf = (i) => { const f = norm(i.found); return f && !/^not present/.test(f) ? f : norm(i.expected) || f; };
const sevOf = (i) => { const s = String(i.severity || '').toLowerCase(); return SEV.includes(s) ? s : 'major'; };
function same(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length >= 8 && l.includes(s)) return true;
  const ta = new Set(a.split(' ')), tb = new Set(b.split(' '));
  let inter = 0; ta.forEach((w) => { if (tb.has(w)) inter++; });
  return inter / (ta.size + tb.size - inter) >= 0.6;
}
const bad = (t) => String(t || '').indexOf('�') !== -1;

const merged = [];
parsed.forEach((p, ai) => {
  if (!ok[ai]) return;
  const tagged = [
    ...(p.data.content_structure_issues || []).map((i) => ({ i, pass: 1 })),
    ...(p.data.grammar_formatting_issues || []).map((i) => ({ i, pass: 2 })),
  ].filter((x) => x.i && typeof x.i === 'object');
  tagged.forEach(({ i, pass }) => {
    const k = keyOf(i);
    const hit = merged.find((m) => same(m.key, k));
    const mine = { constraint: i.constraint, severity: sevOf(i), expected: i.expected, found: i.found };
    if (!hit) { merged.push({ key: k, pass, issue: { ...i }, votes: AGENTS.map((_, n) => (ok[n] ? n === ai : null)), by: { [AGENTS[ai].id]: mine } }); return; }
    hit.votes[ai] = true;
    hit.by[AGENTS[ai].id] = mine;
    if (SEV.indexOf(sevOf(i)) > SEV.indexOf(sevOf(hit.issue))) {
      hit.issue.severity = sevOf(i);
      hit.issue.constraint = String(hit.issue.constraint || '').replace(/^\s*\[[A-Za-z]+\]/, '[' + sevOf(i).toUpperCase() + ']');
    }
    // prefer a clean quote over a garbled one
    if (bad(hit.issue.found) && !bad(i.found)) { hit.issue.found = i.found; hit.issue.expected = i.expected; }
  });
});

const firstOk = ok.indexOf(true);
const agentRows = AGENTS.map((a, n) => ({
  id: a.id, label: a.label, model: a.model, status: parsed[n].status,
  notes: ok[n] ? String(parsed[n].data.section_notes || '').slice(0, 600) : '',
  verdict: ok[n]
    ? ([...(parsed[n].data.content_structure_issues || []), ...(parsed[n].data.grammar_formatting_issues || [])]
        .some((i) => i && sevOf(i) !== 'info') ? 'FAIL' : 'PASS')
    : null,
}));

if (firstOk === -1) {
  // Nobody gave a usable answer: pass the raw text on so the formatter reports the
  // section as NOT checked, exactly as it did with one agent.
  const raw = raws.find((r) => String(r || '').trim()) || '';
  return [{ json: { output: raw, _mojibake_detected: false, agents_ok: 0 } }];
}

const b = parsed[firstOk].data;
// Stable id per merged issue, so the verifier's decisions are applied to exactly the right item.
const secNo = b.section_number != null ? b.section_number : 0;
const cnt = { 1: 0, 2: 0 };
merged.forEach((m) => { cnt[m.pass] += 1; m.id = $execution.id + ':S' + secNo + ':P' + m.pass + ':' + cnt[m.pass]; m.issue.id = m.id; });
const cs = merged.filter((m) => m.pass === 1).map((m) => m.issue);
const gf = merged.filter((m) => m.pass === 2).map((m) => m.issue);
const counts = { critical: 0, major: 0, minor: 0, verify: 0, info: 0 };
[...cs, ...gf].forEach((i) => { counts[sevOf(i)]++; });
const defects = [...cs, ...gf].filter((i) => sevOf(i) !== 'info');
const nOk = ok.filter(Boolean).length;
const out = {
  ...b,
  verdict: defects.length ? 'FAIL' : 'PASS',
  content_status: cs.some((i) => sevOf(i) !== 'info') ? 'mismatch' : 'match',
  structure_status: parsed.some((p, n) => ok[n] && p.data.structure_status === 'mismatch') ? 'mismatch' : 'match',
  issue_counts: counts,
  content_structure_issues: cs,
  grammar_formatting_issues: gf,
  section_notes: String(b.section_notes || '') + ' (Merged from ' + nOk + ' of 3 reviewers.)',
  agent_review: {
    agents: agentRows,
    issues: merged
      .filter((m) => sevOf(m.issue) !== 'info')
      .map((m) => ({
        id: m.id, constraint: m.issue.constraint, severity: sevOf(m.issue), category: m.issue.category,
        found: m.issue.found, expected: m.issue.expected,
        votes: { agent1: m.votes[0], agent2: m.votes[1], agent3: m.votes[2] },
        voted: m.votes.filter((v) => v === true).length, of: nOk, by: m.by,
      })),
  },
};
return [{ json: { output: JSON.stringify(out), _mojibake_detected: false, agents_ok: nOk } }];

