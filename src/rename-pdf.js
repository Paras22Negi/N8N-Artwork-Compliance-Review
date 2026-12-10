// n8n Code node: "Rename PDF"
const rawName = $('Artwork Webhook V2').first().json.body.generic_name || 'compliance_report';
const items = $input.all();

// AC reference in the name (2026-11-12): two audits of the same product finishing in the same
// minute produced the same name, and the upload uses override-name-exist=true, so the second
// report silently replaced the first and both Creator records pointed at one file.
const acRaw = $('Artwork Webhook V2').first().json.body.ac_reference;
const acRef = acRaw ? String(acRaw).trim().replace(/[^A-Za-z0-9._-]/g, '') : '';

// Sanitize: strip characters that break file systems/URLs, collapse whitespace
let cleanName = String(rawName).trim().replace(/[\/\\:*?"<>|]/g, '_');

// The render server is not in India, so "now" is converted to IST explicitly
// (Asia/Kolkata) rather than trusted as the server's own zone -- Intl resolves
// this from the timezone database, not the host's local setting. Added to the
// filename (2026-09-11, per the artwork owner) so the report's generation time
// is visible without opening it.
//
// Written as "11-Sep-2026_02.30PM", not "20260911_1430" -- a run of eight
// digits reads as noise, not a date/time, until someone stops to parse it.
// A dot instead of a colon between hour and minute because ":" is not a
// filesystem-safe character.
//
// Month abbreviation is a fixed table, not Intl's "short" month -- en-GB
// renders September as "Sept" (4 letters) while every other month is 3,
// which reads as a typo sitting next to eleven consistent ones.
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const parts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hour12: true,
}).formatToParts(new Date());
const get = (t) => parts.find((p) => p.type === t).value;
const month = MONTHS[Number(get('month')) - 1];
const stamp =
  `${get('day')}-${month}-${get('year')}_${get('hour')}.${get('minute')}`
  + `${get('dayPeriod').toUpperCase()}_IST`;

// This node has two upstream branches that both land here: the real render
// call ("ART: report creation(Render)1", an actual PDF) and a fallback that
// just wraps the report's raw HTML as a fake "binary" for when the render
// service is down. Forcing ".pdf" onto both -- what this node did before --
// mislabels the fallback as a working PDF; a viewer or Zoho folder full of
// "compliance_report.pdf" files gives no sign that some of them are really
// HTML the renderer never touched. The extension is read from what was
// actually produced instead of assumed.
const EXT_BY_MIME = {
  'application/pdf': 'pdf',
  'text/html': 'html',
};

return items.map(item => {
  if (!item.binary?.data) return item;
  const mimeType = item.binary.data.mimeType || '';
  const ext =
    EXT_BY_MIME[mimeType]
    || (item.binary.data.fileExtension || '').replace(/^\./, '')
    || 'bin';
  const base = cleanName.replace(/\.(pdf|html?)$/i, '');
  const fileName = acRef ? `${base}_AC${acRef}_${stamp}.${ext}` : `${base}_${stamp}.${ext}`;
  return {
    ...item,
    binary: {
      ...item.binary,
      data: {
        ...item.binary.data,
        fileName: fileName
      }
    }
  };
});

