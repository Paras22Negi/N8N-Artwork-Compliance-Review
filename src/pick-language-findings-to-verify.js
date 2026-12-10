// n8n Code node: "Pick Language Findings To Verify"
// Pick Language Findings To Verify
// Sits between the audit loop and Parse AI Audit. Collects every 1-18 / 1-19
// finding the audit model produced so ONE second model can check them. This
// node changes nothing: it passes the original replies along untouched.
// 2026-11-23: 1-52 findings are verified too (since 2026-12-09 the Spanish text is judged on its own, no English). The
// same artwork gave a false "omission" on one run ("10 Capsules For Oral Use"
// while the carton prints "10 Cápsulas / Para uso oral") and different findings
// on the next. Each 1-52 finding goes to the verifier with the FULL Spanish
// text of that component and a code-side check of whether its quotes
// are really printed there, so a finding that is not on the artwork is withdrawn.
const tasks = (() => { try { return $('Prepare AI Audit').all().map(i => i.json); } catch (e) { return []; } })();
const replies = $input.all();

function parseOut(item) {
  const j = item && item.json; if (!j || j.error) return null;
  const raw = j.output || j.text || j.content || j.data || j;
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try { return JSON.parse(String(raw).replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/, '')); } catch (e) { return null; }
}
function contexts(obj, word) {
  const w = String(word || '').toLowerCase(); const out = [];
  (function walk(v) {
    if (out.length >= 2 || v == null) return;
    if (typeof v === 'string') { if (w && v.toLowerCase().includes(w)) out.push(v.slice(0, 300)); }
    else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === 'object') Object.values(v).forEach(walk);
  })(obj);
  return out;
}
// Accent-, case-, punctuation- and line-break-insensitive text for quote checks.
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9%]+/g, ' ').replace(/\s+/g, ' ').trim();
const joinLines = (lines) => (Array.isArray(lines) ? lines : []).map(l => (l && l.text) || '').join(' ');
const quoteFound = (quote, hay) => { const q = fold(quote); return !q ? null : fold(hay).includes(q); };
const isNo = (v) => v === false || /^(false|no)$/i.test(String(v == null ? '' : v).trim());

const toVerify = [];
replies.forEach((r, idx) => {
  const t = tasks[idx];
  if (!t) return;
  const a = parseOut(r);
  if (!a || !Array.isArray(a.findings) || !a.findings.length) return;

  if (t.rule_id === '1-52') {
    // Spanish text only: the English artwork is not used any more (owner, 2026-12-09).
    const es = joinLines(t.artwork && t.artwork.spanish_text);
    const findings = a.findings
      .map((f, n) => ({ n, f }))
      // only the findings Parse AI Audit would fail; set-aside ones are already passes
      .filter(x => x.f && !isNo(x.f.changes_meaning))
      .map(x => ({
        n: x.n,
        issue: x.f.issue || null,
        spanish_panel: x.f.spanish_panel || null,
        spanish_text: x.f.spanish_text || '',
        first_model_said: x.f.why || null,
        spanish_quote_found_on_artwork: quoteFound(x.f.spanish_text, es),
      }));
    if (findings.length) toVerify.push({
      idx, rule_id: '1-52', component: t.component_type, findings,
      spanish_full_text: es.slice(0, 12000),
    });
    return;
  }

  if (t.rule_id !== '1-18' && t.rule_id !== '1-19') return;
  const findings = a.findings
    .map((f, n) => ({ n, f }))
    .filter(x => x.f && x.f.text)
    .filter(x => t.rule_id === '1-19' || x.f.is_spanish_word === false)
    .map(x => ({
      n: x.n,
      word: x.f.text,
      panel: x.f.panel || null,
      first_model_said: x.f.why || x.f.reason || null,
      suggested_replacement: x.f.spanish_equivalent || x.f.english_equivalent || null,
      appears_in: contexts(t.artwork, x.f.text),
    }));
  if (findings.length) toVerify.push({ idx, rule_id: t.rule_id, component: t.component_type, findings });
});

return [{ json: { to_verify: toVerify, has_work: toVerify.length > 0, _replies: replies.map(r => r.json) } }];

