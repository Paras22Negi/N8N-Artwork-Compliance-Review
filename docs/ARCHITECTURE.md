# Architecture

One n8n workflow ([`workflows/artwork-review.json`](../workflows/artwork-review.json), 126 nodes) plus one Python service
([`extractor/`](../extractor/)). A Zoho Creator "Art Creation" record calls the webhook with links to the artwork PDF,
the formula (QQF) and the patient information leaflet (PIL), the product record and the **rule queries** to apply.

```mermaid
flowchart LR
  W[Webhook<br/>record + art_queries] --> D[Download<br/>artwork PDF · QQF · PIL]
  D --> X[PDF extractor<br/>Catalyst AppSail · /extract]
  D --> T[Word parsing<br/>in JavaScript]
  X --> H[Header compliance<br/>code · 5 rules]
  X --> C[Component compliance<br/>code · 69 rules + SOP layout]
  X --> A[AI-judged rules<br/>7 rules · facts, verdicts in code]
  T --> P[Query 1-50<br/>Insert vs PIL · 3 agents + verifier]
  X --> P
  H & C & A & P --> R[HTML report]
  R --> U[WorkDrive upload<br/>+ Creator record: link, Error_Count]
```

## 1. Inputs (webhook)

| Field | Use |
|---|---|
| `art_pdf_download_url` | The Spanish print-ready artwork PDF (one page per component: carton, foil, label, insert...) |
| QQF / PIL download URLs + availability flags | Formula (excipients of record, Spanish QQF under `additional_data`) and leaflet (Spanish PIL preferred, English fallback; no PIL is downloaded if neither flag is set) |
| Product record | Name, generic name, dosage form, pack type, packing, composition, shelf life, codes |
| `art_queries[]` | The rules: `{s_no, Query, dosage_form, component}` (plus `query_type` and `aq_reference`, which the workflow doesn't read) |

**The rules are data, not code.** One real run carried **484 query rows covering 78 rule ids across 9 component
types**, each row scoped to a dosage form. The checks parse their thresholds (point sizes, mm tolerances, required
wording) from the live query text, so editing a query in Zoho changes the check without touching n8n. A rule id that
no component check handles is counted per page in `rules_not_yet_implemented`, so gaps stay visible (the count also
includes ids that other nodes handle, such as the header rules and 1-50).

## 2. Extraction

* **PDF** → the [extractor](../extractor/) (`POST /extract`, header-key auth, 60 s timeout; on error 60 s wait and
  retry, up to 4 attempts, then a clear stop). It returns, per page: text elements with font, size, bbox and rotation;
  the reconstructed **header table**; the **dieline** (component outline and panels, read from vector paths); decoded
  **barcodes**; outlined-text OCR.
* **Word (QQF, PIL)** → parsed inside n8n in plain JavaScript (unzip + `word/document.xml`), paragraphs and table rows
  numbered in document order; Word headers/footers dropped from the PIL body.

## 3. Deterministic checks (code)

| Node | Rules | What it measures |
|---|---|---|
| Header Compliance (spec-driven) | 1-8, 1-13, 1-14, 1-43, 1-48 (1-19 is left to the AI step) | Header rows/columns, size in mm, border weight, fonts, centring; every cell against the record, the SOP tables or the spec; AC reference and version (1-43); barcode digits against the header (1-48) |
| Component Compliance (all pages) | 69 rule ids registered | Fonts and sizes, trade-name parts, colon alignment (per orientation), required/prohibited wording, legends, routes, excipient warnings, reconstitution, shelf life, barcode, dimensions, plus a face-by-face layout audit per component type. For 1-18, 1-23, 1-25 and 6-4 the AI result replaces the code row |
| Declared Excipient Name Check | 1-44 | Re-grades the declared excipient names: they must equal the formula's names (accents, case and pharmacopoeia suffixes ignored) |

SOP knowledge (legends, warning wordings, header cell values, layout specs) lives in code tables. In this repo those
tables are replaced by **clearly marked placeholders** that keep their shape (see [README](../README.md#whats-a-placeholder)).

## 4. AI-judged rules: facts in, verdicts in code

Seven rules need language knowledge:

| Rule | What the agent is asked |
|---|---|
| 1-18 | Which body-text words are not valid Spanish (English, misspelled or hybrid words) |
| 1-19 | Whether the header is in English |
| 1-23 | Whether the route statement is in the SOP route table and plausible for the dosage form |
| 1-25 | Whether each formula excipient that needs a warning carries an acceptable wording (1-29, the older variant, is retired and always reported not applicable) |
| 1-52 | Whether the Spanish text is complete, clear and accurate on its own |
| 5-5 | Whether the reconstitution instructions (dry-powder products) match the leaflet |
| 6-4 | Whether the "see insert for preparation" and diluent statements are present |

* `Prepare AI Audit` builds one task per (rule, page): the question, the live query text, the lines read off the
  artwork, the reference table slice (treated as settled) and an `answer_shape`.
* The agent (**DeepSeek V4 Flash**, temperature 0) is told: *"YOU DO NOT DECIDE PASS OR FAIL. You return facts."* An
  unsure answer is `"unknown"`, which becomes needs_review instead of a pass.
* `Parse AI Audit` decides every verdict **in code**, with sources. (For 1-18, 1-19 and 1-52 the "facts" are the words
  the agent flagged, so each flagged word becomes a failure.)
* **Second-model checks:**
  * Language findings (1-18, 1-19, 1-52) go to Qwen 3.7 Flash, which confirms or rejects each one. Only rejected
    findings are removed.
  * Excipient findings (1-25) go to DeepSeek V4.1 Flash, which confirms, fixes or withdraws each entry by id.
  * If a verifier fails or replies empty, the original findings are kept. Withdrawals are recorded in the execution
    data, not in the report.

## 5. Query 1-50: Insert vs PIL, never fewer than three verdicts

The printed insert must match the approved leaflet word for word, and its Spanish must be correct.

1. Both texts are split into the six numbered PIL sections; the product record is checked against each section in
   code first and passed in as hints.
2. **Each section is reviewed by three agents on different models** (DeepSeek V4.1 Flash, DeepSeek V4 Flash,
   Qwen 3.7 Flash), each with its own empty-reply fallback model, outer retry and encoding repair. (Once a fallback
   fires, two reviewers can end up on the same model.)
3. `Merge PIL Agent Verdicts` takes the **union** of their findings with vote counts; the most severe severity wins;
   a failed or empty agent is recorded as failed, **never as "found nothing"**.
4. A **verifier agent** (REVIEW MODE) confirms, fixes or withdraws each merged issue by id and adds anything all three
   missed.
5. `Format PIL Comparison Result` looks up each quoted passage in the insert / PIL text and tags any it can't find
   with "quote not found, verify manually" (the finding keeps its severity). A section where no agent answered is
   reported as not checked rather than silently passed.

So every section is sent to three independent reviewers plus a verifier. The merge records how many of the three
answered ("merged from 2 of 3 reviewers"), and an agent that failed is never counted as a pass.

## 6. Guard rails

| Risk | Guard |
|---|---|
| Empty model reply | Fallback agent on a different model (for the audit, 0 findings on 1-25 also counts as empty) |
| Model errors | Node retries; the Artwork Audit, PIL Agents 1-3 and the language verifier also get an outer loop (3 attempts, 30 s
apart), the other verifiers retry once. Artwork Audit and PIL Agent 1 stop the run with a clear error, Agents 2-3 and verifiers record "no answer" and continue |
| Garbled Spanish accents (U+FFFD from one provider) | Detected in code; a separate agent repairs only those characters using the artwork text as ground truth |
| Rate limits | 20 s between audit tasks, 30 s between PIL sections |
| Extractor down | 60 s wait, up to 4 attempts, then stop |
| Unparseable threshold in a query | `spec_unavailable`, never a guess |

## 7. Output

* **HTML compliance report** (`text/html`). It shows the header cells, per-page rules with expected vs found evidence,
  the face-by-face layout and a quick reference of failed queries. Verdicts shown: fail, needs review, pass, not
  applicable, and not checked (no reference data or unparseable spec).
* Uploaded to **Zoho WorkDrive**. The Creator record gets `AI_Review_Report` (file name + permalink) and `Error_Count`,
  which is the report's fail total: failed rules plus failed header cells and layout checks.
* A short audit digest (capped at 14,000 characters) is saved to an n8n data table with a 48 h expiry for nightly QA
  sessions. Expired rows are deleted on the next run.

## Leftovers in the export (kept for honesty)

* 4 **disabled** nodes: a warm-up chain from when the extractor ran on Render (cold starts) and an old dedupe guard.
* `Extract PDF Metadata (Hostinger)` → `Compare Extraction Outputs`: a shadow extractor diffed against the main one
  while migrating hosts; its output feeds nothing.
* `Code Audit: PIL vs Insert (test)`: a deterministic diff run beside the AI for comparison; not in the report.
* `Code in JavaScript`: n8n's default template code, left in place.
* Four disabled nodes on the warm-up path; n8n passes data through them unchanged.
