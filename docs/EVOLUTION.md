# How it evolved: from RAG to pinpointed queries

Dates are from workflow exports, backups, the change log and notes kept while building it. Numbers are only those that
were recorded at the time.

## 1. Prompt-only (April 2026)

One large LLM call per check over the extracted artwork text (GPT-4o era), then a Spanish, page-by-page version. The
n8n workflow that is still in production was created on **23 April 2026**.

**Problem:** one prompt cannot hold the whole SOP plus the artwork, and answers covering many rules were inconsistent.

## 2. RAG over the SOP (April–July 2026)

The SOP (a Word document) was chunked, embedded with `text-embedding-3-small` and stored in **Qdrant Cloud**. A separate
monthly workflow re-indexed it and used a vision model to describe the SOP's images. In review, every rule on every page
ran its own retrieval, and GPT-4.1 judged the retrieved chunks in **batches of 10 rules**. The export from 31 July has
**61 nodes**.

What went wrong (recorded in node comments and design notes at the time):

* **Retrieval missed the rule.** In one case the correct SOP chunk ranked **#25 of 50**. Chunks that were only a section
  heading outranked the text that held the requirement. A shared top-k pool pushed out a rule's own best match.
* **Weak chunks.** About **45%** of the prose chunks (29 of 64) were only a section heading.
* **Long answers.** One answer covering about 30 rules ran to about 11k tokens, and a verbose page could push toward
  the 32k output limit. A cut-off answer would lose a whole page's verdicts; an audit script checked for dropped and
  invented answers.
* **Cost.** One embedding call and one vector search per rule per page, then large judging calls. The owner's reason
  for the redesign was the per-run cost (no spend figure was recorded).

## 3. Pinpointed queries + measured geometry (by August 2026)

Instead of asking a model to find the relevant SOP text, each requirement was pinpointed and written as a **query**:
a rule id, the component it applies to, the dosage form, and wording with an explicit fail condition (and, where it
matters, the number: points, millimetres, required text). The queries live in Zoho and arrive with each request.

* Section 1 rules (1-1 … 1-57) apply to every product. Sections 2–8 are dosage-form specific and are switched off in code
  when they don't apply.
* **68 rules** at the switch. By **22 August** all 68 had deterministic JavaScript checks (6 in the header checker, 62 in
  the component checker). The query catalogue has since grown to **78 rule ids** (484 rows in one December run).
* Where a query and the SOP both say something, **the query wins**, and the SOP fills the gaps.
* The Python extractor grew from "text with positions" to **measurement**: the dieline from vector paths, panels grouped
  by adjacency, the header table rebuilt from its grid, barcodes decoded from bar widths, and alignment measured per
  rotation.

The model now sees only the slice it needs, for the few rules that need language judgement.

## 4. Cleaning up and moving hosts (September–October 2026)

* The September export still carried the old RAG branch on the canvas. Only 42 of its 137 nodes were reachable from the
  webhook, and the rest were disconnected. By the **23 October** backup the workflow was down to 57 nodes with no Qdrant.
* Models moved to DeepSeek. The leaflet check went from one call over the whole document to **one call per section**
  (25–26 September).
* The extractor moved from Render (free tier with cold starts, hence the now-disabled warm-up nodes) to **Zoho Catalyst
  AppSail** in Docker. A second copy on a VPS ran in parallel for a while so the two outputs could be compared.

## 5. Three agents and a verifier for the leaflet (November 2026)

* **3 Nov:** the same insert and leaflet gave different verdicts on runs minutes apart. Real issues were sometimes missed
  and some replies came back empty.
* **14 Nov:** each section now goes to **three agents with the same prompt on different models** (DeepSeek V4.1 Flash,
  DeepSeek V4 Flash, Qwen 3.7 Flash). Findings are merged as a **union**, so anything one agent finds is kept, and the
  report shows how many of the three agreed. A failed agent is recorded as failed, never as "found nothing".
* **17–18 Nov:** a false failure showed that union alone lets noise through. A **verifier pass over every finding** was
  added, not just over the suspicious ones; it confirms, fixes or withdraws by id. On one run it fixed 6 findings and
  withdrew 18. Withdrawn findings stay in the report with a reason.
* **18 Nov:** the same verifier pattern was applied to the excipient-warning rules (1-25 / 1-29), and later to the
  language rules.

## 6. Today (December 2026)

126 nodes, one webhook, Spanish-only review (since 9 December), about 70 rules graded in code, 7 judged by AI (facts
only, with verdicts decided in code), and the leaflet check sent to three reviewers plus a verifier per section. In the 130 runs
retained by n8n (Dec 4–9), 122 succeeded.

## Things it caught (described generically)

* In an August study, barcodes decoded from the drawn bars: **13 of 13** valid, and **two header cells disagreed with the barcode** (one
  transposed digit pair, one wrong number).
* A strength in the insert **10×** the product record's.
* A colour name in the header that didn't match the ink actually printed.
* Text printed twice on top of itself.
* An outdated reference number on resubmitted files.
* One nightly audit found 27 defects across 8 artworks.

(For scale: a 13-artwork sweep on 25 Aug produced 659 passing and 446 failing checks, before many false-failure fixes.)

False positives were treated as bugs too. For example, a single ruling to accept one extra ink, missing from the SOP
table, cleared 18 false failures.
