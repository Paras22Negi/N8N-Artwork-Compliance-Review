// n8n Code node: "Record Data Check (Insert)"
// NODE: "Record Data Check (Insert)"  (Code, Run Once for All Items)
// Place between "Split PIL Sections" and "Loop Over Items (PIL Compare)" (and "Code Audit: PIL vs Insert (test)").
//
// WHY: the PIL-vs-Insert agents only ever saw the PIL section and the Insert section. A product detail that is wrong in the
// Insert, or wrong in BOTH the PIL and the Insert, was never compared with the product record, so "ExamplePharma 100 mg" in the
// Insert against a 10 mg record (AC0000) passed. This node reads the record (the webhook body) and, per section, builds
//   record_data_block  : the record facts the agents may use as an extra reference
//   record_check_hints : candidate findings found by code (strengths, quantities / pack counts, INN + brand spelling)
// The hints are CANDIDATES. The AI agents verify each one against the texts and make the final decision.
//
// Items pass through unchanged apart from the two added fields, so everything downstream keeps working.

const body = (() => { try { return $('Artwork Webhook V2').first().json.body || {}; } catch (e) { return {}; } })();
const items = $input.all();

const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const asList = (v) => (Array.isArray(v) ? v : (v ? [v] : [])).map(norm).filter(Boolean);

// ── record facts ───────────────────────────────────────────────────────────────
const rec = {
  spanish: norm(body.spanish),
  product_name: norm(body.product_name),
  generic_name: norm(body.generic_name || body.generic),
  dosage_form: norm(body.dosage_form),
  pack_type: norm(body.pack_type),
  packing: norm(body.packing),
  stacking: asList(body.stacking),
  composition: String(body.composition || body.composition1 || '').replace(/[ \t]+/g, ' ').trim(),
  shelf_life: norm(body.shelf_life_months),
};

// ── number + unit tokens ───────────────────────────────────────────────────────
const UNIT = '(?:mg|mcg|µg|μg|ug|g|kg|ml|mL|l|UI|IU|%|mEq|meq|mmol)';
// "10 mg", "0,5 mg", "125 mg/5 ml", "1 000 mg"; the optional "/<n> <unit>" part is kept (125 mg/5 ml is one strength)
const STRENGTH_RE = new RegExp('(?<![\\w.,])(\\d{1,3}(?:[ .]\\d{3})+|\\d+)(?:[.,](\\d+))?\\s*(' + UNIT + ')(?![A-Za-z])(?:\\s*/\\s*(\\d+(?:[.,]\\d+)?)?\\s*(ml|mL|g|dosis|dose|comprimido|tableta)(?![A-Za-z]))?', 'g');
const canonNum = (int, dec) => {
  const i = String(int).replace(/[ .]/g, '');
  const n = Number(dec ? i + '.' + dec : i);
  return Number.isFinite(n) ? String(n) : String(int);
};
const canonUnit = (u) => { const x = u.toLowerCase(); return x === 'μg' || x === 'ug' || x === 'µg' ? 'mcg' : (x === 'iu' ? 'ui' : (x === 'meq' ? 'meq' : x)); };
function strengthsIn(text) {
  const out = [];
  const t = String(text || '');
  STRENGTH_RE.lastIndex = 0;
  let m;
  while ((m = STRENGTH_RE.exec(t))) {
    const key = canonNum(m[1], m[2]) + canonUnit(m[3]) + (m[5] ? '/' + (m[4] ? canonNum(m[4], '') : '1') + canonUnit(m[5]) : '');
    out.push({ key, raw: norm(m[0]), index: m.index, end: m.index + m[0].length });
  }
  return out;
}
const PACK_RE = /(?<![\w.,])(\d{1,4})\s*[xX×]\s*(\d{1,4})(?![\w])/g;
function packsIn(text) {
  const out = [];
  const t = String(text || '');
  PACK_RE.lastIndex = 0;
  let m;
  while ((m = PACK_RE.exec(t))) out.push({ key: m[1] + 'x' + m[2], raw: norm(m[0]), index: m.index });
  return out;
}

const recordText = [rec.spanish, rec.product_name, rec.generic_name, rec.composition].join('\n');
const recStrengths = new Set(strengthsIn(recordText).map((s) => s.key));
const recPacks = new Set(packsIn([rec.packing, ...rec.stacking].join(' \n ')).map((p) => p.key));

// The Spanish product name from the record: "<INN words> ExamplePharma <strength> <dosage form>"
const rhIdx = rec.spanish.search(/ExamplePharma/i);
const innPrefix = rhIdx > 0 ? rec.spanish.slice(0, rhIdx).trim() : '';
const nameStrengths = new Set(strengthsIn(rec.spanish).map((s) => s.key));
const innWords = innPrefix.split(/\s+/).filter((w) => w.length >= 6 && /^[A-Za-zÁÉÍÓÚÑÜáéíóúñü-]+$/.test(w));

// ── helpers ────────────────────────────────────────────────────────────────────
function lev(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
const snippet = (text, a, b, pad = 28) => norm(text.slice(Math.max(0, a - pad), Math.min(text.length, b + pad)));
const uniqBy = (arr, f) => { const seen = new Set(); return arr.filter((x) => { const k = f(x); if (seen.has(k)) return false; seen.add(k); return true; }); };

// ── record block (same for every section) ─────────────────────────────────────
const block = [
  rec.spanish ? 'Spanish product name (record): ' + rec.spanish : '',
  rec.product_name ? 'English product name (record): ' + rec.product_name : '',
  rec.generic_name ? 'Generic name (record): ' + rec.generic_name : '',
  rec.dosage_form ? 'Dosage form (record): ' + rec.dosage_form : '',
  rec.pack_type ? 'Pack type (record): ' + rec.pack_type : '',
  rec.packing ? 'Packing (record): ' + rec.packing : '',
  rec.stacking.length ? 'Stacking / pack presentations (record): ' + rec.stacking.join(', ') : '',
  rec.shelf_life ? 'Shelf life, months (record): ' + rec.shelf_life : '',
  rec.composition ? 'Composition (record, English):\n' + rec.composition.slice(0, 700) : '',
  recStrengths.size ? 'Strengths in the record: ' + [...recStrengths].join(', ') : '',
].filter(Boolean).join('\n') || 'NO RECORD DATA RECEIVED';

// ── per section ────────────────────────────────────────────────────────────────
function hintsFor(insert, pil) {
  const hints = [];
  if (!insert) return hints;

  // H1  product name: every "ExamplePharma <strength>" in the Insert must carry the record's strength; INN spelling before it.
  const pilStrengths = new Set(strengthsIn(pil).map((s) => s.key));
  const flaggedStrength = new Set();
  if (nameStrengths.size && innPrefix) {
    const wrong = [];
    const re = /ExamplePharma\s*(?:usp\s*)?/gi;
    let m;
    while ((m = re.exec(insert))) {
      const after = insert.slice(m.index + m[0].length, m.index + m[0].length + 40);
      const st = strengthsIn(after)[0];
      if (!st || st.index > 3) continue;                       // not "ExamplePharma <strength>"
      if (!nameStrengths.has(st.key)) {
        wrong.push({ at: m.index, found: snippet(insert, Math.max(0, m.index - innPrefix.length - 1), m.index + m[0].length + st.end, 0), strength: st.raw, key: st.key });
        flaggedStrength.add(st.key);
      }
    }
    if (wrong.length) {
      const sample = uniqBy(wrong, (w) => w.found).slice(0, 4).map((w) => '"' + w.found + '"').join(' ; ');
      const inPil = wrong.every((w) => pilStrengths.has(w.key));
      hints.push({
        type: 'product_name_strength',
        text: 'The Insert writes the product name with strength ' + [...new Set(wrong.map((w) => w.strength))].join(' / ') + ' (' + wrong.length + ' occurrence' + (wrong.length > 1 ? 's' : '') + '); the record says "' + rec.spanish + '" (strength ' + [...nameStrengths].join(' / ') + '). '
          + (inPil ? 'The PIL section carries the same strength, so PIL and Insert agree and both differ from the record. ' : 'The PIL section does not carry that strength. ')
          + 'Examples: ' + sample,
      });
    }
    // INN / brand spelling before "ExamplePharma" and elsewhere
    const bad = [];
    const wordRe = /[A-Za-zÁÉÍÓÚÑÜáéíóúñü-]{5,}/g;
    while ((m = wordRe.exec(insert))) {
      const w = m[0];
      const lw = w.toLowerCase();
      for (const inn of innWords) {
        const li = inn.toLowerCase();
        if (lw === li) break;
        const max = li.length >= 9 ? 2 : 1;
        if (lev(lw, li, max) <= max) { bad.push({ w, inn }); break; }
      }
      if (/^rhyd[a-z]{3,6}$/i.test(w) && lw !== 'ExamplePharma' && lev(lw, 'ExamplePharma', 2) <= 2) bad.push({ w, inn: 'ExamplePharma' });
    }
    if (bad.length) {
      const u = uniqBy(bad, (b) => b.w + '>' + b.inn).slice(0, 5);
      hints.push({ type: 'name_spelling', text: 'Words that look like a misspelling of the record name: ' + u.map((b) => '"' + b.w + '" (record: "' + b.inn + '")').join(' ; ') + '.' });
    }
  }

  // H2  strengths / amounts in the Insert that are in neither the record nor this PIL section
  const loose = strengthsIn(insert).filter((s) => !recStrengths.has(s.key) && !pilStrengths.has(s.key) && !flaggedStrength.has(s.key));
  if (loose.length) {
    const u = uniqBy(loose, (s) => s.key).slice(0, 8);
    hints.push({
      type: 'strength_not_in_record_or_pil',
      text: 'Strength / amount values in the Insert that are not in the record and not in this PIL section: ' + u.map((s) => '"' + snippet(insert, s.index, s.end, 25) + '"').join(' ; ') + '. Record strengths: ' + ([...recStrengths].join(', ') || 'none') + '.',
    });
  }

  // H3  pack counts (10x10, 3x10) in the Insert that are in neither the record nor this PIL section
  if (recPacks.size) {
    const pilPacks = new Set(packsIn(pil).map((p) => p.key));
    const lp = packsIn(insert).filter((p) => !recPacks.has(p.key) && !pilPacks.has(p.key));
    if (lp.length) {
      const u = uniqBy(lp, (p) => p.key).slice(0, 6);
      hints.push({ type: 'pack_not_in_record_or_pil', text: 'Pack counts in the Insert that are not in the record and not in this PIL section: ' + u.map((p) => '"' + snippet(insert, p.index, p.index + p.raw.length, 25) + '"').join(' ; ') + '. Record packing: ' + ([...recPacks].join(', ')) + '.' });
    }
  }
  return hints;
}

return items.map((it) => {
  const j = it.json || {};
  const h = hintsFor(String(j.insert_section_text || ''), String(j.pil_section_text || ''));
  const text = h.length
    ? h.map((x, n) => (n + 1) + '. [' + x.type + '] ' + x.text).join('\n')
    : 'NONE (the code pre-check found nothing in this section)';
  return { json: { ...j, record_data_block: block, record_check_hints: text, record_check_hint_count: h.length }, binary: it.binary };
});

