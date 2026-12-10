// n8n Code node: "Apply Excipient Verdicts"
// Apply Excipient Verdicts -- applies the verifier's decision, per entry id, to the first reviewer's answer for each
// excipient-warning task, and hands every reply on to "Parse AI Audit" in the same shape and order as before.
// This code never judges a warning itself. Decisions by id:
//   confirm  -> unchanged
//   fix      -> the verifier's corrected fields replace the entry's (conveyed flags, quotes, superseded_by), or the entry
//               is moved under the excipient it really belongs to (corrected.excipient)
//   withdraw -> the entry is removed, but its id and the reason are kept in the answer's "verifier" block (never silent)
// If the verifier failed, answered for another task, or returned unreadable JSON, the original reply is kept.
const first = $('Pick Excipient Findings To Verify').first().json;
const replies = first._replies || [];
if (!first.has_work) return replies.map((r) => ({ json: r }));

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
const pickItems = $('Pick Excipient Findings To Verify').all().map((i) => i.json);
// The primary verifier's reply, or -- when it returned nothing -- the fallback verifier's (see "Mark Empty Excipient Verifier Replies").
const marks = (() => { try { return $('Mark Empty Excipient Verifier Replies').all().map((i) => i.json); } catch (e) { return []; } })();
const outs = $input.all().map((i, n) => (marks[n] && !marks[n]._empty ? parseAny({ output: marks[n]._primary }) : parseAny(i.json)));
const byIdx = new Map();
pickItems.forEach((p, n) => {
  const v = outs[n];
  if (v && Number(v.idx) === Number(p.idx) && Array.isArray(v.verdicts)) byIdx.set(Number(p.idx), v);
});

const FIELDS = ['warning_conveyed_on_artwork', 'insert_conveyed_on_artwork', 'artwork_quote', 'insert_quote', 'superseded_by'];
const result = replies.map((r, idx) => {
  const v = byIdx.get(idx);
  if (!v) return r;
  const a = parseAny(r);
  let findings = a && a.findings;
  if (typeof findings === 'string') { try { findings = JSON.parse(findings); } catch (e) { findings = null; } }
  if (!Array.isArray(findings)) return r;
  const dec = new Map();
  v.verdicts.forEach((d) => { if (d && d.id != null) dec.set(String(d.id), d); });
  const confirmed = [], fixed = [], withdrawn = [], moved = [];
  const pending = []; // entries to move: { entry, to }
  // ids use the same scheme as "Pick Excipient Findings To Verify": <execution>:T<task>:E<excipient>:M<entry>
  const out = findings.map((f, fi) => ({
    ...f,
    matched_entries: (f.matched_entries || []).flatMap((m, mi) => {
      const id = $execution.id + ':T' + idx + ':E' + fi + ':M' + mi;
      const d = dec.get(id);
      if (!d) return [m];
      const k = String(d.decision || '').toLowerCase();
      if (k === 'withdraw') { withdrawn.push({ id, name: m.name, reason: String(d.reason || '').slice(0, 300) }); return []; }
      if (k === 'fix' && d.corrected && typeof d.corrected === 'object') {
        const c = d.corrected; const nm = { ...m };
        FIELDS.forEach((fld) => { if (c[fld] !== undefined) { if (c[fld] === null || c[fld] === '') delete nm[fld]; else nm[fld] = c[fld]; } });
        nm.why = String(m.why || '') + ' [Verifier: ' + String(d.reason || '').slice(0, 250) + ']';
        fixed.push({ id, name: m.name, reason: String(d.reason || '').slice(0, 300) });
        if (c.excipient && String(c.excipient).trim() !== String(f.excipient || '').trim()) { pending.push({ entry: nm, to: String(c.excipient).trim() }); moved.push({ id, to: String(c.excipient).trim() }); return []; }
        return [nm];
      }
      if (k === 'confirm') confirmed.push(id);
      return [m];
    }),
  }));
  pending.forEach(({ entry, to }) => {
    let f = out.find((x) => String(x.excipient || '').trim().toLowerCase() === to.toLowerCase());
    if (!f) { f = { excipient: to, matched_entries: [] }; out.push(f); }
    f.matched_entries.push(entry);
  });
  const res = { ...a, findings: out, verifier: { status: 'ok', confirmed: confirmed.length, fixed, withdrawn, moved } };
  return { ...r, output: JSON.stringify(res) };
});
return result.map((r) => ({ json: r }));

