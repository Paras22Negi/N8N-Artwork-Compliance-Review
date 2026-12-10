// n8n Code node: "Carry Agent 2 Result"
// Carry Agent 2 Result -- keep agent 1's and agent 2's answers with the section fields
// for agent 3 and the merge. Reached with agent 2's answer, or (after the outer retries
// are used up) with the item that failed, in which case agent 2 is recorded as "no answer".
const base = $('Carry Agent 1 Result').first().json;
const cur = $input.first().json;
const raw = cur.output ?? cur.text ?? cur.content ?? cur.data ?? '';
const s = typeof raw === 'string' ? raw : JSON.stringify(raw);
return [{ json: { ...base, a2_output: s, a2_failed: !String(s).trim(), _outerRetryCount: 0 } }];

