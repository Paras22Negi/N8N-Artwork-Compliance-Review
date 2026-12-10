// n8n Code node: "Add Header Failures To Report"
// Runs after "Build Compliance Report (HTML)1", only on the branch that renders
// the report. The "rules failed" tile counts failed header-table cells as well
// as failed query rules, but the quick-reference section at the bottom listed
// query rules only, so a report could read "8 failed" over "No failures".
// This adds a "Header table failures" table from the builder's own
// pages[].failed_cells, placed just before the layout-failures section.
const core = $input.first().json;
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const flat = (v) => {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map((x) => (x && typeof x === 'object' ? (x.text != null ? x.text : JSON.stringify(x)) : x)).join(', ');
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
};
const rows = [];
for (const p of core.pages || []) {
  for (const c of p.failed_cells || []) {
    rows.push('<tr class="fail"><td class="rid">p' + esc(p.page_number) + ' ' + esc(p.page_name || p.component_type || '') + '</td><td>' + esc(c.field) + '</td><td><span class="badge fail">fail</span></td><td>' + esc(flat(c.found)) + '</td><td>' + esc(flat(c.expected)) + '</td></tr>');
  }
}
const section =
  '<h2 id="header-failures">Header table failures — quick reference<span class="cnt">' + rows.length + ' failed</span></h2>' +
  '<div class="blurb">Every header-table cell that did not match its reference. These are counted in the "rules failed" tile at the top, and are shown cell by cell in the header section of each page; they are gathered here too so this list adds up to that tile.</div>' +
  (rows.length
    ? '<table><tr><th>Page</th><th>Header field</th><th>Status</th><th>Found on artwork</th><th>Expected</th></tr>' + rows.join('') + '</table>'
    : '<p class="muted">No header-table failures on this artwork.</p>') +
  '\n\n';
let html = String(core.formatted_report || core.html || '');
const mark = '<h2 id="layout-failures">';
const at = html.indexOf(mark) >= 0 ? html.indexOf(mark) : html.indexOf('<footer>');
if (at >= 0 && html.indexOf('id="header-failures"') < 0) html = html.slice(0, at) + section + html.slice(at);
return [{ json: { ...core, html, formatted_report: html } }];

