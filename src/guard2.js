// n8n Code node: "Guard2"
const webhookData = $('Artwork Webhook V2').first().json;
const fileId = webhookData.body.file_id || webhookData.body.record_id || "";
const now = Date.now();
const staticData = $getWorkflowStaticData("global");
if (!staticData.recentFiles) staticData.recentFiles = {};

if (!fileId) return $input.all();

for (const key of Object.keys(staticData.recentFiles)) {
  if (now - staticData.recentFiles[key] > 900000) delete staticData.recentFiles[key];
}

if (staticData.recentFiles[fileId]) return [];

staticData.recentFiles[fileId] = now;
return $input.all();
