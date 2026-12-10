// n8n Code node: "ART: report creation (HTML)1"
const html = $('Add Header Failures To Report').first().json.formatted_report;

return [{
  json: {},
  binary: {
    data: {
      data: Buffer.from(html, 'utf-8').toString('base64'),
      mimeType: 'text/html',
      fileName: 'report.html',
      fileExtension: 'html'
    }
  }
}];

