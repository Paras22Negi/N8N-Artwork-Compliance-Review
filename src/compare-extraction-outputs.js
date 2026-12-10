// n8n Code node: "Compare Extraction Outputs"
// Extraction comparison v1.0. Run Once for All Items.
// Place after a two-input Merge (Append), so BOTH extractors finish first.
const oldItems = $('Extract PDF Metadata (Catalyst)').all();
const newItems = $('Extract PDF Metadata (Hostinger)').all();
if (oldItems.length !== 1 || newItems.length !== 1) {
  throw new Error('Expected one PDF output from each extractor.');
}
const oldDoc = oldItems[0].json;
const newDoc = newItems[0].json;
for (const [name, doc] of [['Original', oldDoc], ['Catalyst', newDoc]]) {
  if (doc.error || !doc.document_meta) {
    throw new Error(name + ' did not return a valid extraction: ' + JSON.stringify(doc.error || doc));
  }
}
if (oldDoc.document_meta.filename !== newDoc.document_meta.filename) {
  throw new Error('Different filenames: compare the same downloaded PDF.');
}
const CAP = 200;
const ignored = new Set(['extraction_seconds']);
const stable = v => JSON.stringify(v);
function clean(v, key = '') {
  if (Array.isArray(v)) {
    const a = v.map(x => clean(x));
    // Compare span CONTENT independently of the deliberately changed order.
    if (key === 'body' || key === 'header_table') {
      a.sort((x, y) => stable(x).localeCompare(stable(y)));
    }
    return a;
  }
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v).sort()) {
      if (ignored.has(k) || k.startsWith('source_')) continue;
      out[k] = clean(v[k], k);
    }
    return out;
  }
  return v;
}
function displayed(v) {
  if (v === undefined) return { missing: true };
  const s = stable(v);
  return s.length > 1200
    ? { preview: s.slice(0, 1200), characters: s.length, truncated: true }
    : v;
}
function compare(a, b) {
  const rows = [];
  let total = 0;
  function walk(x, y, path) {
    if (stable(x) === stable(y)) return;
    const xo = x !== null && typeof x === 'object';
    const yo = y !== null && typeof y === 'object';
    if (xo && yo && Array.isArray(x) === Array.isArray(y)) {
      const keys = [...new Set([...Object.keys(x), ...Object.keys(y)])];
      for (const k of keys) walk(x[k], y[k], path ? path + '.' + k : k);
    } else {
      total++;
      if (rows.length < CAP) rows.push({
        field: path, original: displayed(x), catalyst: displayed(y)
      });
    }
  }
  walk(clean(a), clean(b), '');
  return { difference_count: total, details: rows, omitted_details: Math.max(0, total - rows.length) };
}
function blocks(doc, key) {
  return (doc.reconstructed?.[key]?.artwork?.components || []).flatMap((c, ci) =>
    (c.panels || []).flatMap((p, pi) => (p.blocks || []).map(b => ({
      component: ci + 1, panel: pi + 1, legend: b.legend,
      text: b.text, bbox_mm: b.bbox_mm
    })))
  );
}
const pageKeys = [...new Set([...Object.keys(oldDoc), ...Object.keys(newDoc)])]
  .filter(k => /^page\d+$/.test(k))
  .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
const pages = pageKeys.map(key => {
  const a = oldDoc[key], b = newDoc[key];
  if (!a || !b) return { page: key, status: 'PAGE_MISSING', missing_from: !a ? 'original' : 'catalyst' };
  const text = compare({ body_text: a.body_text, body_text_all: a.body_text_all },
                       { body_text: b.body_text, body_text_all: b.body_text_all });
  const spans = compare(a.sections, b.sections);
  const reconstruction = compare(oldDoc.reconstructed?.[key], newDoc.reconstructed?.[key]);
  const rest = doc => Object.fromEntries(Object.entries(doc)
    .filter(([k]) => !['sections', 'body_text', 'body_text_all'].includes(k)));
  const measurements = compare(rest(a), rest(b));
  return {
    page: key, component: b.name || a.name,
    status: [text, spans, reconstruction, measurements].some(x => x.difference_count) ? 'DIFFERENT' : 'SAME',
    text_order_and_wording: text,
    spans_fonts_and_coordinates: spans,
    page_measurements_and_metadata: measurements,
    reconstruction,
    original_blocks: blocks(oldDoc, key),
    catalyst_blocks: blocks(newDoc, key)
  };
});
return [
  { json: {
    row_type: 'SUMMARY', filename: oldDoc.document_meta.filename,
    original_node: 'Extract PDF Metadata (Catalyst)',
    catalyst_node: 'Extract PDF Metadata (Hostinger)',
    pages_compared: pageKeys.length,
    pages_with_differences: pages.filter(p => p.status !== 'SAME').map(p => p.page),
    document_metadata: compare(oldDoc.document_meta, newDoc.document_meta),
    original_seconds: oldDoc.document_meta.extraction_seconds,
    catalyst_seconds: newDoc.document_meta.extraction_seconds,
    note: 'Differences are not automatic errors. Span order is ignored for span-content comparison; body text and reconstructed blocks reveal ordering changes. New source_* fields and timing are excluded from difference counts.'
  }},
  ...pages.map(p => ({ json: { row_type: 'PAGE', ...p } }))
];
