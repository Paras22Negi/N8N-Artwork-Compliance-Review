// n8n Code node: "Track Outer Retry Count (Extraction)"
// Extraction failed (timeout / 408 under load). Rebuild the item the Catalyst node needs (the PDF binary) from the download, and count attempts.
const count = $runIndex + 1;
const src = $('Download Artwork PDF2').first();
return [{ json: { ...src.json, _outerRetryCount: count }, binary: src.binary }];
