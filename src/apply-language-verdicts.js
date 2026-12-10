// n8n Code node: "Apply Language Verdicts"
// Apply Language Verdicts
// Takes the second model's verdicts and removes any 1-18 / 1-19 / 1-52 finding it
// rejected, then hands the replies to Parse AI Audit in the same shape and
// order as before. If the verifier failed or said nothing, the original
// findings are kept: verification may only REMOVE a false finding, never
// invent one and never let a broken verifier hide a real one.
const pick = $('Pick Language Findings To Verify').first().json;
const replies = pick._replies || [];

function parseAny(item) {
  const j = item && item.json; if (!j || j.error) return null;
  const raw = j.output || j.text || j.content || j.data || j;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  const s = String(raw).replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(s); } catch (e) {
    const x = s.indexOf('{'), y = s.lastIndexOf('}');
    if (x !== -1 && y > x) { try { return JSON.parse(s.slice(x, y + 1)); } catch (e2) { return null; } }
    return null;
  }
}
const v = pick.has_work ? parseAny($input.first()) : null;
const verdicts = v && Array.isArray(v.verdicts) ? v.verdicts : [];

const reject = new Map(); // idx -> Map(n -> reason)
for (const d of verdicts) {
  if (!d || String(d.verdict).toLowerCase() !== 'rejected') continue;
  const i = Number(d.idx), n = Number(d.n);
  if (!Number.isInteger(i) || !Number.isInteger(n)) continue;
  if (!reject.has(i)) reject.set(i, new Map());
  reject.get(i).set(n, String(d.reason || '').slice(0, 300));
}

return replies.map((r, idx) => {
  const rej = reject.get(idx);
  if (!rej) return { json: r };
  const a = parseAny({ json: r }); if (!a || !Array.isArray(a.findings)) return { json: r };
  const kept = [], removed = [];
  a.findings.forEach((f, n) => (rej.has(n)
    ? removed.push({ text: f && (f.text || f.spanish_text), issue: f && f.issue, panel: f && (f.panel || f.spanish_panel), verifier_reason: rej.get(n) })
    : kept.push(f)));
  return { json: { ...r, output: JSON.stringify({ ...a, findings: kept, verifier_rejected: removed }) } };
});

