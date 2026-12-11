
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

## Side note: experience and pathway

Notes from building and running this workflow and the extractor that go beyond the sections above. Dates come from my working notes and session logs.

**First guesses that were wrong**
- **I suspected the wrong part of the extractor.** On the original free host (512 MB), the extractor kept getting killed for using too much memory. The extraction code looked like the obvious cause, so I measured it first: memory stayed flat at about 93 MB after 45 extractions in a row. The real cause was the headless browser used for HTML-to-PDF. It was launched at startup even when no render was needed, and a failed render left its tab open. Now the browser starts only when a render needs it and is released after each render. Lesson: measure before optimising (Aug 2026).
- **Two hosts gave two answers.** While the VPS copy and the Catalyst copy ran side by side, I expected identical output. They grouped text blocks differently, and some trade-name text lost its tag. It looked like an environment difference, but the two deploy branches had drifted 112 lines apart in `main.py`, with a fix on one branch that had never been ported to the other. Now every extractor change is committed on the main branch and cherry-picked to the deploy branch, and the image is tagged with the full commit hash. That tag matters: once the deploy dialog was still set to the previous tag, and a new font check almost went undeployed (Oct–Dec 2026).

**What broke in production**
- **An empty field matched every rule.** One product record had a blank dosage form, and in JavaScript `"anything".includes("")` is always true. As a result, an AI-judged rule meant only for oral suspensions ran on a capsule product, and its wrong "fail" replaced the code check's correct "not applicable". Now a blank dosage form matches no rule (Sep 2026).
- **Empty AI answers that looked like success.** Some of the verdict drift between identical leaflets came from replies with zero output tokens. These came after minutes of running on large prompts (up to about 25k input tokens). n8n counted them as successful calls, so nothing retried. That is why the fallback agents exist. The first time a fallback fired on a real run, the provider account's model allow-list blocked it until that model was allowed (Nov 2026).
- **A burst of runs took the extractor down.** Reviews started automatically by the artwork creation workflow arrived at 2–7 a minute. The extractor stayed on a single instance with 4 extraction slots, so queued requests ran past the platform's time limit. Most of the failures came from automated test runs re-sending the same few artworks. Instant node retries made the pile-up worse. The fixes were a random 3–10 minute wait before the creation workflow triggers a review, and the 60 s outer retry in place of instant retries. Lowering the extractor's concurrency would not have helped, because the time limit includes time spent waiting in the queue. On the same day the AI provider's monthly budget ran out, and n8n reported that as a credentials error (28 Nov 2026).
- **A check passed for the wrong reason.** The manufacturer-address rule passed on many pages while its evidence was a garbled mix of registration numbers and address text. The required wording just happened to be a substring of the mix. I caught it by reading the report, not from a test. Paragraphs are now split using the artwork's own line spacing. Lesson: read the evidence string, not just the verdict (Aug 2026).
- **"The PDF is an image" usually isn't.** On some artworks only the header was exported as live text, and the whole body had been converted to curves, with no images at all. Marking those rules "not applicable" made whole components vanish from the report while the summary still showed a defect count. They are now "not checked", with a clear note on how to re-export the file (Sep 2026).

**Trade-offs I chose**
- **No code patches over wrong AI answers.** When an agent gave a false failure, I chose not to add a hard-coded exception. An exception fixes one case, can corrupt others, and does nothing for the next wrong answer. Fixes go into the prompt or the architecture instead, and that decision led to the verifier pass (Sep–Nov 2026).
- **I kept AI for the leaflet comparison.** When leaflet verdicts varied between runs, one proposal was a code pass that would list every difference first and leave the AI only to classify them. I kept the AI comparison because covering a whole leaflet in code was too large a job. The deterministic diff still runs beside it for comparison only (Nov 2026).
- **When every file fails the same way, question the rule first.** One query asked for 8 pt insert body text, but all 1,815 measured insert text elements were 5 pt. A uniform value like that is a house standard, not a defect, and the query was corrected. The check reads the size from the query again. Where a rule genuinely can't be met, for example two queries on the same label that cannot both pass, the check keeps failing until the business decides. A tolerance goes in only on an explicit ruling, and the report says when something passed on a "developer tolerance", so the pass explains itself (Aug–Nov 2026).

**What I learned**
- **Fixes kept undoing older fixes.** The same symptom came back from a different cause, and a tolerance was added and later reverted. So now every change gets a change-log entry and an offline regression run over the last 20–30 unique artworks, checked against pinned expected verdicts. A failing pin means an older fix was undone, and that gets discussed before going further (Nov 2026).
- **A nightly audit of the audit.** Scheduled AI-assistant sessions go through the day's failed and needs-review checks. They sort each one into a node bug, an extraction error, a real artwork defect or a data problem. The sessions only propose fixes, and I apply them in the morning. A shared ledger table with expiring claims stops overlapping sessions from taking the same run. Each run's findings are written as soon as that run is done, so a session that gets cut off loses nothing. A daily report built from the ledger is posted to a team chat (Oct–Dec 2026).

**Where it could go next**
- Cap concurrent review runs inside n8n, so the extractor only receives what one instance can handle instead of relying on retries.
- A separate cross-file stage that compares the Spanish artwork with the English copy the creation workflow also produces. The per-page checks cannot express a comparison between two files, which is one reason the review became Spanish-only.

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
