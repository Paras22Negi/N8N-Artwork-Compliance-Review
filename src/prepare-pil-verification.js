// n8n Code node: "Prepare PIL Verification"
// Prepare PIL Verification -- builds the input of the verifier for ONE section.
// The three reviewers have been merged by "Merge PIL Agent Verdicts"; every merged issue
// already carries an id (<execution>:S<section>:P<pass>:<n>). The verifier is given the
// same two texts the reviewers saw, plus the merged result, so it can re-check every
// verdict (failures AND passes) against the source, not against its own memory.
const base = $('Carry Agent 2 Result').first().json;
const m = $input.first().json;
let out = null;
try { out = JSON.parse(String(m.output || '')); } catch (e) { out = null; }
if (!out || typeof out !== 'object' || !Array.isArray(out.content_structure_issues) || !(m.agents_ok > 0)) {
  return [{ json: { has_work: false, payload: null } }];
}
const issue = (i, pass) => ({
  id: i.id, pass, category: i.category, severity: i.severity, constraint: i.constraint,
  expected: i.expected, found: i.found, also_in_pil: i.also_in_pil,
});
const votes = {};
((out.agent_review && out.agent_review.issues) || []).forEach((a) => { votes[a.id] = { voted: a.voted, of: a.of, by: Object.keys(a.by || {}) }; });
const items = [
  ...out.content_structure_issues.map((i) => issue(i, 1)),
  ...(out.grammar_formatting_issues || []).map((i) => issue(i, 2)),
].map((x) => ({ ...x, reviewers: votes[x.id] || null }));
return [{
  json: {
    has_work: true,
    payload: {
      section_number: out.section_number != null ? out.section_number : base.section_number,
      total_sections: base.total_sections,
      component_under_test: base.query_1_50_component,
      reference_language: base.pil_language_label,
      pil_section: base.pil_section_text,
      insert_section: base.insert_section_text,
      record_data: base.record_data_block || '',
      record_check_hints: base.record_check_hints || '',
      merged_verdict: out.verdict,
      reviewer_notes: ((out.agent_review && out.agent_review.agents) || []).map((a) => ({ agent: a.id, status: a.status, verdict: a.verdict, notes: a.notes })),
      pass2_summary: out.pass2_summary || null,
      product_name_check: out.product_name_check || null,
      issues: items,
    },
  },
}];

