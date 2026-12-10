// n8n Code node: "Apply PIL Verifier Verdicts"
// Apply PIL Verifier Verdicts -- applies the verifier's decision, per issue id, to the merged
// answer of "Merge PIL Agent Verdicts" and hands on the SAME shape ({ output, agents_ok }).
// This code never judges the content of a finding; it only applies decisions by id:
//   confirm  -> kept as is
//   fix      -> the verifier's corrected fields replace the issue's (id kept)
//   withdraw -> removed from the defect list, but recorded with its reason (never silent)
//   added    -> new issues the verifier found, labelled as found by the verifier
// If the verifier failed, answered for another section, or returned unreadable JSON, the merged
// answer is passed on unchanged and the section says the verification did not run.
const merged = $('Merge PIL Agent Verdicts').first().json;
const prep = $('Prepare PIL Verification').first().json;
if (!prep.has_work) return [{ json: merged }];
let out;
try { out = JSON.parse(String(merged.output || '')); } catch (e) { return [{ json: merged }]; }

const cur = $input.first().json;
const SEV = ['info', 'verify', 'minor', 'major', 'critical'];
const sevOf = (i) => { const s = String(i.severity || '').toLowerCase(); return SEV.includes(s) ? s : 'major'; };
function parseAny(j) {
  if (!j || j.error) return null;
  const raw = j.output ?? j.text ?? j.content ?? j.data ?? '';
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  const s = String(raw).replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(s); } catch (e) {
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a !== -1 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch (e2) { return null; } }
  }
  return null;
}
const v = parseAny(cur);
const secOk = v && Number(v.section_number) === Number(prep.payload.section_number);
const withStatus = (t) => ({ ...merged, output: JSON.stringify({ ...out, agent_review: { ...(out.agent_review || {}), verifier: { status: t } } }) });
if (!v || !secOk || !Array.isArray(v.verdicts)) {
  return [{ json: withStatus(!v ? 'unavailable' : (!secOk ? 'answer for another section ignored' : 'unreadable')) }];
}

const dec = new Map();
v.verdicts.forEach((d) => { if (d && d.id != null) dec.set(String(d.id), d); });
const withdrawn = [], fixed = [], confirmed = [];
const FIELDS = ['category', 'severity', 'constraint', 'expected', 'found', 'also_in_pil'];
const apply = (arr) => (arr || []).flatMap((i) => {
  const d = dec.get(String(i.id));
  if (!d) return [i];
  const k = String(d.decision || '').toLowerCase();
  if (k === 'withdraw') { withdrawn.push({ id: i.id, constraint: i.constraint, reason: String(d.reason || '').slice(0, 400) }); return []; }
  if (k === 'fix' && d.corrected && typeof d.corrected === 'object') {
    const c = d.corrected;
    fixed.push({ id: i.id, reason: String(d.reason || '').slice(0, 400) });
    const patch = {};
    FIELDS.forEach((f) => { if (c[f] != null) patch[f] = c[f]; });
    return [{ ...i, ...patch }];
  }
  if (k === 'confirm') confirmed.push(i.id);
  return [i];
});
const cs = apply(out.content_structure_issues);
const gf = apply(out.grammar_formatting_issues);

// Items the verifier found that the reviewers missed. Each must name both quotes.
const firstId = (prep.payload.issues[0] && prep.payload.issues[0].id) ? String(prep.payload.issues[0].id) : '';
const idBase = firstId ? firstId.split(':').slice(0, 2).join(':') : 'S' + prep.payload.section_number;
const added = [];
(Array.isArray(v.added) ? v.added : []).forEach((a, n) => {
  if (!a || typeof a !== 'object' || !a.expected || !a.found || !a.constraint) return;
  const pass = Number(a.pass) === 2 ? 2 : 1;
  const sev = SEV.includes(String(a.severity).toLowerCase()) ? String(a.severity).toLowerCase() : 'minor';
  const id = idBase + ':P' + pass + ':V' + (n + 1);
  const it = {
    id, category: a.category || 'content_different', severity: sev,
    constraint: '[' + sev.toUpperCase() + ']' + (pass === 2 ? '[P2][PIL: NO]' : '') + ' [FOUND BY VERIFIER] ' + String(a.constraint).replace(/^\s*\[[A-Za-z]+\]/, ''),
    expected: a.expected, found: a.found, also_in_pil: false,
  };
  (pass === 2 ? gf : cs).push(it);
  added.push({ id, reason: String(a.reason || '').slice(0, 300) });
});

const counts = { critical: 0, major: 0, minor: 0, verify: 0, info: 0 };
[...cs, ...gf].forEach((i) => { counts[sevOf(i)]++; });
const defects = [...cs, ...gf].filter((i) => sevOf(i) !== 'info');
const byId = new Map([...cs, ...gf].map((i) => [String(i.id), i]));
const agents = (out.agent_review && out.agent_review.agents) || [];
const nOk = agents.filter((a) => a.status === 'ok').length;
const refreshed = ((out.agent_review && out.agent_review.issues) || [])
  .filter((a) => byId.has(String(a.id)))
  .map((a) => { const i = byId.get(String(a.id)); return { ...a, constraint: i.constraint, severity: sevOf(i), category: i.category, found: i.found, expected: i.expected }; })
  .filter((a) => a.severity !== 'info');
added.forEach((x) => {
  const i = byId.get(x.id);
  if (i && sevOf(i) !== 'info') {
    refreshed.push({ id: i.id, constraint: i.constraint, severity: sevOf(i), category: i.category, found: i.found, expected: i.expected,
      votes: {}, voted: 0, of: nOk, by: { verifier: { constraint: i.constraint, severity: sevOf(i), expected: i.expected, found: i.found } } });
  }
});

const brief = (t) => String(t || '').replace(/\s+/g, ' ').slice(0, 160);
const vnote = ' Verifier (second pass over every verdict): confirmed ' + confirmed.length + ', corrected ' + fixed.length
  + ', withdrew ' + withdrawn.length + ', added ' + added.length + '.'
  + withdrawn.map((w) => ' WITHDRAWN ' + w.id + ' (' + brief(w.constraint) + '): ' + w.reason).join('')
  + fixed.map((f) => ' CORRECTED ' + f.id + ': ' + f.reason).join('')
  + added.map((a) => ' ADDED ' + a.id + ': ' + a.reason).join('');

const res = {
  ...out,
  verdict: defects.length ? 'FAIL' : 'PASS',
  content_status: cs.some((i) => sevOf(i) !== 'info') ? 'mismatch' : 'match',
  issue_counts: counts,
  content_structure_issues: cs,
  grammar_formatting_issues: gf,
  section_notes: String(out.section_notes || '') + vnote,
  agent_review: {
    ...(out.agent_review || {}),
    issues: refreshed,
    verifier: { status: 'ok', checked: String(v.section_check || '').slice(0, 400), confirmed, fixed, withdrawn, added },
  },
};
return [{ json: { ...merged, output: JSON.stringify(res) } }];

