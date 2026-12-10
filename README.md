
# AI Artwork Compliance Review (n8n + Python)

Production n8n workflow that audits **pharmaceutical packaging artwork** (cartons, foils, labels, tubes, sachets, package
inserts) before it goes to print. It checks every page of the Spanish print-ready PDF against the company's artwork
SOP, the product record, the formula and the approved patient leaflet. It then writes an HTML compliance report to
Zoho WorkDrive and the error count back to the Zoho Creator record.

| Part | What it is |
|---|---|
| [`workflows/artwork-review.json`](workflows/artwork-review.json) | The n8n workflow (126 nodes), sanitized |
| [`src/`](src/) | Every Code node as a `.js` file (41) |
| [`prompts/`](prompts/) | Every AI agent's system + user prompt (17) |
| [`extractor/`](extractor/) | The Python PDF extractor it calls (FastAPI, Docker, Zoho Catalyst AppSail) |
| [`config/sample-webhook.json`](config/sample-webhook.json) | Synthetic example of the input, including rule queries |
| [`docs/`](docs/) | [Architecture](docs/ARCHITECTURE.md) · [How it evolved: from RAG to pinpointed queries](docs/EVOLUTION.md) |

## Demo video

Illustrated walkthrough plus redacted footage of a real production run (2:39).

https://github.com/user-attachments/assets/2fcc79ce-7303-4f56-9fb8-1e69f975066c

## How it works

1. **Rules arrive as data.** The Creator record sends the artwork links and the **rule queries** to apply (one real run:
   484 query rows, 78 rule ids, 9 component types, each scoped to a dosage form). Checks parse their thresholds from
   the live query text, so changing a rule in Zoho changes the check.
2. **Measure, don't guess.** The [extractor](extractor/) turns the PDF into geometry. It reads text with fonts and
   sizes, the header table, the die-cut outline and panels (from the PDF's vector paths), barcodes decoded from the
   bars, and alignment per text orientation.
3. **Most rules are plain code.** About 70 rule ids, plus a face-by-face layout audit per component type, are graded
   in JavaScript with expected-vs-found evidence.
4. **AI only where language is needed**, for 7 rules plus the leaflet comparison: Spanish-only text, route plausibility, excipient warnings,
   leaflet consistency and similar. The model returns **facts, not verdicts**, and code decides pass or fail.
   A second model re-checks language and excipient findings; if a verifier fails, the original findings are kept.
5. **Insert vs leaflet (query 1-50).** Each of the six leaflet sections is sent to **three agents on different
   models**. Their findings are merged by union, then a verifier reviews the merged list. An agent that fails after
   its retries shows as "no answer", never as a pass, so one bad model call can't quietly leave part of the leaflet
   unaudited.
6. **Report:** an HTML compliance report goes to WorkDrive, and the error count is written to the Creator record.

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Why not RAG

Before the redesign (spring to July 2026), the workflow embedded the SOP into a vector database and retrieved chunks per rule for an LLM
to judge. It was expensive per run, and retrieval was unreliable. In one diagnostic run the right SOP chunk ranked 25th out of 50,
chunks that were only headings outranked the rule text, and long multi-rule answers ran into the output limit.
The redesign pinpoints exactly what each SOP requirement asks for and turns it into a query. Code checks it wherever
possible, and the model sees only the slice it needs. This covers the whole SOP, is cheaper per run, and points at the exact
rule and evidence for each issue. The full story is in [docs/EVOLUTION.md](docs/EVOLUTION.md).

## Results (production)

| Metric | Value |
|---|---|
| Runs retained by n8n | **130** (Dec 4–9, 2026; older runs pruned) |
| Succeeded | **122** (94%) |
| Time per artwork | about 25–67 minutes (multi-page PDFs, paced to provider rate limits) |
| Rule coverage | 78 rule ids in the query catalogue; each page reports how many ids have no check yet |

## Tech

n8n · OpenRouter (DeepSeek V4.1 Flash, DeepSeek V4 Flash, Qwen 3.7 Flash, all at temperature 0) · JavaScript ·
Python (FastAPI, PyMuPDF, pdfminer, Tesseract, Playwright/Chromium) · Docker · Zoho Catalyst AppSail · Zoho Creator ·
Zoho WorkDrive

## What's a placeholder

This is a sanitized copy of a production system. Company-specific content is replaced, and each replacement is marked:

* `[[PLACEHOLDER: ...]]`: SOP tables (approved legends, excipient warning wordings, header cell values, per-component
  print specs) and the wording of the company's queries. Each table keeps its shape (first entry, values blanked) and
  states how many entries production has.
* `ExamplePharma`, `AC0000`, `YOUR-...-HOST`, `YOUR_DATA_TABLE_ID`, `RECORD_ID`, `WORKDRIVE_ID`: company name, artwork
  codes, hosts and IDs.
* Credentials are names only. Zoho tokens are read at run time from an n8n data table.

The detection and measurement logic is real. To reuse it, fill the SOP tables with your own SOP and send your own
queries.

## Related

* [GPMI dossier review](https://github.com/Paras22Negi/N8N-GPMI-Dossier-Review): the same extractor reads dossier PDFs
  (`/extract-gpmi`).
* [EN→ES document translation](https://github.com/Paras22Negi/N8N-Dosier-Translation-workflow-EN--ES-)
