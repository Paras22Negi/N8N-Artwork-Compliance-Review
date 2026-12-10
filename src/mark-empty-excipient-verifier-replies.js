// n8n Code node: "Mark Empty Excipient Verifier Replies"
// Mark Empty Excipient Verifier Replies
// The verifier model sometimes returns NOTHING (empty text, no error). Items must stay aligned with the tasks, so instead of
// branching, every item is passed on with a flag: `_empty` = the primary verifier gave no usable reply (empty or an error), and
// `_primary` = what it said. The fallback verifier (another model) is asked only for the flagged items; for the others it
// gets "NO WORK". "Apply Excipient Verdicts" then takes the primary reply, or the fallback's when the primary was empty.
return $input.all().map((i) => {
  const j = i.json || {};
  const raw = j.output ?? j.text ?? j.content ?? j.data ?? '';
  const s = typeof raw === 'string' ? raw : JSON.stringify(raw || '');
  return { json: { _empty: !String(s).trim() || !!j.error, _primary: s } };
});

