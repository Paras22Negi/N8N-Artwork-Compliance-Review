// n8n Code node: "Detect PIL Agent 2 Response Corruption"
// Same mojibake check as 'Detect Audit Response Corruption' -- see that
// node's comment. Applies to 'AI Node: Compare PIL vs Insert' (1-50),
// which uses the same DeepSeek model family and the same Spanish-accent
// U+FFFD risk.
return $input.all().map((item) => {
  const raw = String(item.json.output ?? item.json.text ?? item.json.content ?? item.json.data ?? '');
  return { json: { ...item.json, _mojibake_detected: raw.indexOf('�') !== -1 } };
});
