// n8n Code node: "Get Query 1-50 Text"
// NODE: "Get Query 1-50 Text"
// Place right after "Artwork Webhook V2"
// -----------------------------------------------------------------
// Pulls the live query text for s_no "1-50" straight from the
// webhook's own art_queries, so if the query wording is edited later
// in the CRM, this node (and the report's displayed query_text) picks
// it up automatically -- nothing hardcoded. Returns null if this
// product's webhook doesn't carry a 1-50 entry yet (older catalog
// captures) -- downstream nodes handle that gracefully.

const body = $('Artwork Webhook V2').first().json.body || {};
const queries = body.art_queries || [];
const q150 = queries.find(q => q.s_no === '1-50');

return [{
  json: {
    query_1_50_text: q150 ? q150.Query : null,
    query_1_50_component: q150 ? q150.component : null,
  },
}];
