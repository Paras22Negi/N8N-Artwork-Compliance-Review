// n8n Code node: "Track Outer Retry Count (PIL Agent 3)"
return $input.all().map((item) => {
  const count = (item.json._outerRetryCount || 0) + 1;
  return { json: { ...item.json, _outerRetryCount: count } };
});
