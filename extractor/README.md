# Artwork PDF extractor (FastAPI · Docker · Zoho Catalyst AppSail)

The Python service behind three n8n workflows. It turns a print-ready artwork PDF into **measured geometry**, so the
n8n checks can test sizes, positions and alignment in millimetres instead of asking an LLM to look at a picture.

| Endpoint | Used by | What it does |
|---|---|---|
| `POST /extract` | Artwork review | Per page: text spans (font, size, colour, rotation, bbox in pt and mm), the reconstructed **header table**, the **dieline** (component outline and panels), decoded **barcodes**, dimension callouts, outlined-text OCR, review flags |
| `POST /render-page` | On demand (vision cross-check) | PNG of a page or a clipped mm region, with px-per-mm factors to map back to `/extract` boxes |
| `POST /extract-gpmi` | [GPMI dossier review](https://github.com/Paras22Negi/N8N-GPMI-Dossier-Review); also the formula / leaflet parsers in the artwork review when those arrive as PDF | PDF text as numbered paragraphs (same format as the Word parser in n8n), super/subscripts kept, OCR for scanned pages |
| `POST /html-to-pdf` | Artwork creation | HTML → PDF that imports cleanly into **CorelDRAW** (see below); also an A4 report mode |
| `GET /health`, `GET /` | Wake-up probe | `/health`: status, OCR languages, memory snapshot; `/`: service info. Both open; every other route needs `x-api-key` when `EXTRACTOR_API_KEY` is set |

Stack: FastAPI, PyMuPDF, pdfminer.six, Tesseract (spa + eng), Playwright driving Chromium. `main.py` is 5,489 lines,
`textrepair.py` 609.

## Engineering highlights

* **Dieline from vector paths.** The physical outline of a carton or foil is in the PDF as stroked rectangles. Panels are
  grouped by **adjacency** (a carton's panels tile edge to edge; a foil sheet carries two separate drawings), blue
  dimension call-outs are excluded, nested content boxes are dropped. Measuring the boundary from text extent would hide
  exactly the shift errors the review exists to catch.
* **Carton style from geometry.** The four body faces form one contiguous run on the flat blank; the run's axis tells
  where the pack opens, and that is cross-checked against the style written in the header.
* **Barcodes decoded from the bars themselves.** The caption digits are outlined vectors, so EAN-13 is decoded
  arithmetically from bar widths and verified with the check digit. No image barcode library.
* **Rotation-aware output.** Every span carries `rotation_deg`, and per-character ink positions are exported, so the
  n8n checks can group elements by orientation before comparing alignment (0/180 measured along x, 90/270 along y).
  Comparing across orientations once reported a 22.35 mm "spread" for a rotated block whose colons were aligned to
  0.07 mm.
* **Text repair.** Ligatures dropped by the PDF producer (`ti`, `fi`, `ft`, `tt`) and mojibake are repaired with
  confidence tiers; guesses are confirmed by OCR instead of trusted.
* **True font sizes.** Sizes are cross-checked with pdfminer because condensed/scaled text reports the wrong size in
  one library alone.
* **CorelDRAW-safe PDFs.** Named CSS `@page` sizes per component with zero margins; line widths rewritten from ExtGState
  into inline operators (CorelDRAW ignores ExtGState and imports strokes about 3× too bold); a font gate (on by default
  for artwork renders) returns 502 if any Type 3 or non-embedded font slips in. The Catalyst image uses Debian's Chromium because the bundled build emitted
  Type 3 fonts on Linux.
* **Fits a 512 MB instance.** cgroup memory detection, extraction/render slots with head-room waits, `malloc_trim`
  after every extraction, render and browser release, one worker per container.

## Run it

```bash
docker build -f Dockerfile.catalyst -t artwork-extractor .
docker run -p 9000:9000 -e EXTRACTOR_API_KEY=change-me artwork-extractor
curl -H "x-api-key: change-me" -F file=@artwork.pdf http://localhost:9000/extract
```

* `Dockerfile.catalyst`: Zoho Catalyst AppSail custom runtime (listens on `X_ZOHO_CATALYST_LISTEN_PORT`, default 9000).
* `Dockerfile`: the earlier Render.com image (port 8000, Playwright's own Chromium).
* `.github-workflows/catalyst-image.yml`: the CI used in production (build, smoke test: OCR present, 401 without key,
  PDF has CID TrueType fonts and no Type 3, then push). Move it to `.github/workflows/` to use it.

Environment variables (names only): `EXTRACTOR_API_KEY`, `EXTRACT_CONCURRENCY`, `MEMORY_HIGH_WATER`,
`MEMORY_WAIT_TIMEOUT_S`, `MEMORY_LIMIT_MB`, `OUTLINED_TEXT_MIN_PATHS`, `KEEP_BROWSER_WARM`, `PDF_CONCURRENCY`,
`PDF_TIMEOUT_MS`, `RENDER_HIGH_WATER`, `CHROMIUM_EXECUTABLE`, `PDF_FONT_GATE`.

**Fonts:** production installs licensed Calibri/Arial from `fonts/`. They are not redistributable, so this folder is
empty; the image falls back to the metric-compatible Carlito/Liberation fonts. The CI font allow-list expects Calibri /
Arial, so relax it if you build without them.

Tests (`tests/`) cover the text-repair helpers: `pip install pytest && pytest tests/`.
