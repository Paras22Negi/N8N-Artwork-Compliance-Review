// n8n Code node: "Extract PIL text"
const zlib = require("zlib");

// ── ROLE AUTO-DETECTION FROM FILENAME ─────────────
const ROLE_MAP = [
  {
    pattern: /method\s+of\s+analysis\s+of\s+finished/i,
    role: "METHOD_ANALYSIS_FP",
  },
  { pattern: /analytical\s+method\s+validation.*assay/i, role: "AMV_ASSAY" },
  {
    pattern:
      /analytical\s+method.*validation.*report.*micro|validation\s+report.*micro/i,
    role: "AMV_REPORT_MICRO",
  },
  {
    pattern:
      /analytical\s+method.*validation.*protocol.*micro|validation\s+protocol.*micro/i,
    role: "AMV_PROTOCOL_MICRO",
  },
  {
    pattern: /analytical\s+method.*validation.*microbiology/i,
    role: "AMV_MICRO",
  },
  {
    pattern:
      /analytical\s+method\s+validation.*protocol.*sterility|sterility\s+method\s+validation/i,
    role: "AMV_PROTOCOL_STERILITY",
  },
  {
    pattern: /analytical\s+method\s+validation.*report.*sterility/i,
    role: "AMV_REPORT_STERILITY",
  },
  {
    pattern:
      /analytical\s+method.*validation.*(?:report|protocol).*dissolution|validation\s+(?:report|protocol).*dissolution/i,
    role: "AMV_REPORT_DISSOLUTION",
  },
  {
    pattern:
      /analytical\s+method.*validation.*report.*related\s+substance/i,
    role: "AMV_REPORT_RELATED_SUBSTANCE",
  },
  {
    pattern:
      /analytical\s+method.*validation.*protocol.*related\s+substance/i,
    role: "AMV_PROTOCOL_RELATED_SUBSTANCE",
  },
  { pattern: /finish\s+product\s+release/i, role: "FP_RELEASE" },
  { pattern: /qualitative.*quantitative/i, role: "QQ" },
  { pattern: /specifications?\s+of\s+finished/i, role: "SPEC_FP" },
  {
    pattern:
      /\bstability\s+protocols?\s+and\s+reports?\s+for\s+(?:finished\s+products?|fp)\b/i,
    role: "STABILITY_FP",
  },
  {
    pattern:
      /\bstability\s+protocols?\s+and\s+reports?\s+for\s+(?:api|active\s+pharmaceutical\s+ingredient)\b/i,
    role: "STABILITY_API",
  },
  { pattern: /coa\s+(for|of)\s+finished/i, role: "COA_FINISHED" },
  { pattern: /specification\s+of\s+excipients/i, role: "EXCIPIENT_SPEC" },
  { pattern: /coa\s+of\s+excipients/i, role: "COA_EXCIPIENTS" },
  { pattern: /manufacturing\s+process/i, role: "FPMP" },
  { pattern: /coa\s+for\s+api/i, role: "COA_API" },
  { pattern: /specifications?\s+of\s+api/i, role: "API_SPEC" },
  {
    pattern: /method\s+of\s+analysis\s+of\s+api/i,
    role: "METHOD_ANALYSIS_API",
  },
  { pattern: /product\s+development\s+report/i, role: "PDR" },
  { pattern: /in[\s-]*process[\s-]*(?:control|spec)/i, role: "FP_INPROCESS" },
  { pattern: /smpc/i, role: "SMPC" },
  { pattern: /patient\s+information|pil/i, role: "PIL" },
  { pattern: /packing\s+material\s+spec/i, role: "PACKING_SPEC" },
  { pattern: /storage\s+condition/i, role: "STORAGE" },
  { pattern: /analytical\s+method\s+validation\s+of\s+api/i, role: "AMV_API" },
  { pattern: /literature\s+review/i, role: "LITERATURE_REVIEW" },
  { pattern: /compendium\s+monograph/i, role: "MONOGRAPH" },
  { pattern: /chemical\s+properties/i, role: "CHEM_PROPERTIES" },
  {
    pattern: /physi[oc]*chemical\s+characteristics?\s+of\s+excipients/i,
    role: "PHYS_CHEM_EXC",
  },
  { pattern: /physical.*chemical/i, role: "PHYS_CHEM" },
  { pattern: /organoleptic/i, role: "ORGANOLEPTIC" },
  { pattern: /product\s+release/i, role: "PRODUCT_RELEASE" },
  { pattern: /working\s+standard\s+msds/i, role: "WS_MSDS" },
  { pattern: /finished\s+product\s+msds/i, role: "MSDS_FP" },
  { pattern: /msds/i, role: "MSDS" },
  { pattern: /api\s+summary/i, role: "API_SUMMARY" },
  { pattern: /inn.*atq/i, role: "INN_ATQ" },
  { pattern: /coa\s+for\s+packing/i, role: "COA_PACKING" },
];

function detectRole(filename) {
  for (const entry of ROLE_MAP) {
    if (entry.pattern.test(filename)) return entry.role;
  }
  return "REFERENCE";
}

// ── DOCX / ZIP HELPERS ───────────────
function findEOCD(buf) {
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}
function parseZip(buf) {
  const eocd = findEOCD(buf);
  if (eocd === -1) return null;
  const cdOff = buf.readUInt32LE(eocd + 16);
  const cnt = buf.readUInt16LE(eocd + 10);
  const entries = [];
  let p = cdOff;
  for (let i = 0; i < cnt; i++) {
    const cm = buf.readUInt16LE(p + 10);
    const cs = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28);
    const el = buf.readUInt16LE(p + 30);
    const cl = buf.readUInt16LE(p + 32);
    const lo = buf.readUInt32LE(p + 42);
    const nm = buf.slice(p + 46, p + 46 + nl).toString("utf-8");
    entries.push({ name: nm, compMethod: cm, compSize: cs, localOffset: lo });
    p += 46 + nl + el + cl;
  }
  return { entries };
}
function extractEntry(buf, e) {
  const p = e.localOffset;
  const nl = buf.readUInt16LE(p + 26);
  const el = buf.readUInt16LE(p + 28);
  const d = buf.slice(p + 30 + nl + el, p + 30 + nl + el + e.compSize);
  return e.compMethod === 8 ? zlib.inflateRawSync(d) : d;
}
function decodeXml(s) {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

let _imgCounter = 0;
let _imgAccum = [];

function parseRels(relsXml) {
  const map = {};
  const re = /<Relationship\b[^>]*>/g;
  let m;
  while ((m = re.exec(relsXml)) !== null) {
    const tag = m[0];
    if (!/\/image"/i.test(tag)) continue;
    const idM = tag.match(/\bId="([^"]+)"/);
    const tgtM = tag.match(/\bTarget="([^"]+)"/);
    if (!idM || !tgtM) continue;
    const rId = idM[1];
    const target = tgtM[1];
    const fullPath = "word/" + target.replace(/^\//, "");
    const ext = target.split(".").pop().toLowerCase();
    const mimeMap = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      tiff: "image/tiff",
      bmp: "image/bmp",
    };
    const mimeType = mimeMap[ext];
    if (mimeType) map[rId] = { path: fullPath, mimeType };
  }
  return map;
}

function extractMathText(xml) {
  return [...xml.matchAll(/<m:t[^>]*>([^<]*)<\/m:t>/g)]
    .map((x) => x[1])
    .join("");
}
function normalizeMath(xml) {
  xml = xml.replace(/<m:f\b[\s\S]*?<\/m:f>/g, (frac) => {
    const numM = frac.match(/<m:num\b[\s\S]*?<\/m:num>/);
    const denM = frac.match(/<m:den\b[\s\S]*?<\/m:den>/);
    const num = numM ? extractMathText(numM[0]) : "";
    const den = denM ? extractMathText(denM[0]) : "";
    if (!num && !den) return "";
    const text = den ? `(${num})/(${den})` : num;
    return `<w:r><w:t xml:space="preserve"> ${text} </w:t></w:r>`;
  });
  xml = xml.replace(/<m:r\b[\s\S]*?<\/m:r>/g, (mr) => {
    const text = [...mr.matchAll(/<m:t[^>]*>([^<]*)<\/m:t>/g)]
      .map((x) => x[1])
      .join("");
    return text ? `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>` : "";
  });
  return xml;
}

function extractTexts(xml) {
  const texts = [];
  const re = /<w:p[ >][\s\S]*?<\/w:p>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const para = m[0];
    const runs = [...para.matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)];
    let paraText = "";
    for (const run of runs) {
      const runXml = run[0];
      const strikeTagMatch = runXml.match(
        /<w:(?:d)?strike(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/w:(?:d)?strike>)/,
      );
      const hasStrike =
        strikeTagMatch !== null &&
        !/w:val="(?:false|0)"/.test(strikeTagMatch[0]);
      const vertMatch = runXml.match(
        /<w:vertAlign\s+w:val="(superscript|subscript)"/,
      );
      const tMatches = [...runXml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)];
      let runText = decodeXml(tMatches.map((x) => x[1]).join(""));
      if (vertMatch && runText) {
        if (vertMatch[1] === "superscript") runText = `<sup>${runText}</sup>`;
        else runText = `<sub>${runText}</sub>`;
      }
      if (hasStrike && runText) runText = `[STRUCK: ${runText}]`;
      paraText += runText;
    }
    const t = paraText.trim();
    if (t.length > 1) {
      texts.push(t);
    } else if (!t && /<w:drawing[\s>]/.test(para)) {
      const rm = para.match(/<a:blip\s[^>]*r:embed="([^"]+)"/);
      if (rm) texts.push(`[IMAGE_REF:${rm[1]}]`);
    }
  }
  return texts;
}

function extractTextboxes(xml) {
  const results = [];
  const re = /<w:txbxContent[>\s][\s\S]*?<\/w:txbxContent>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    const texts = extractTexts(m[0]);
    for (const t of texts) {
      if (t.trim().length > 1) {
        results.push(`PARAGRAPH: ${t.trim()}`);
      }
    }
  }
  return results;
}

function extractTables(xml) {
  function cellContent(tcXml) {
    const cellParaRe = /<w:p[ >][\s\S]*?<\/w:p>/g;
    const cellParas = [];
    let pm;
    while ((pm = cellParaRe.exec(tcXml)) !== null) {
      const cellRunRe = /<w:r[ >][\s\S]*?<\/w:r>/g;
      let paraText = "";
      let runMatch;
      while ((runMatch = cellRunRe.exec(pm[0])) !== null) {
        const runXml = runMatch[0];
        const strikeTagMatch = runXml.match(
          /<w:(?:d)?strike(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/w:(?:d)?strike>)/,
        );
        const hasStrike =
          strikeTagMatch !== null &&
          !/w:val="(?:false|0)"/.test(strikeTagMatch[0]);
        const vertMatch = runXml.match(
          /<w:vertAlign\s+w:val="(superscript|subscript)"/,
        );
        const tMatches = [...runXml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)];
        let runText = decodeXml(tMatches.map((x) => x[1]).join(""));
        if (vertMatch && runText) {
          runText =
            vertMatch[1] === "superscript"
              ? `<sup>${runText}</sup>`
              : `<sub>${runText}</sub>`;
        }
        if (hasStrike && runText) runText = `[STRUCK: ${runText}]`;
        paraText += runText;
      }
      paraText = paraText.trim();
      if (paraText) cellParas.push(paraText);
    }

    const nestedTblRe = /<w:tbl[\s>][\s\S]*?<\/w:tbl>/g;
    let ntm;
    while ((ntm = nestedTblRe.exec(tcXml)) !== null) {
      const nestedTrRe = /<w:tr[\s>][\s\S]*?<\/w:tr>/g;
      let nrm;
      while ((nrm = nestedTrRe.exec(ntm[0])) !== null) {
        const nestedTcRe = /<w:tc[\s>][\s\S]*?<\/w:tc>/g;
        const nestedCells = [];
        let ncm;
        while ((ncm = nestedTcRe.exec(nrm[0])) !== null) {
          const npRe = /<w:p[ >][\s\S]*?<\/w:p>/g;
          const nParas = [];
          let npm;
          while ((npm = npRe.exec(ncm[0])) !== null) {
            const nRunRe = /<w:r[ >][\s\S]*?<\/w:r>/g;
            let nParaText = "";
            let nrm2;
            while ((nrm2 = nRunRe.exec(npm[0])) !== null) {
              const nRunXml = nrm2[0];
              const nStrikeMatch = nRunXml.match(
                /<w:(?:d)?strike(?:\s[^>]*)?(?:\/>|>[\s\S]*?<\/w:(?:d)?strike>)/,
              );
              const nHasStrike =
                nStrikeMatch !== null &&
                !/w:val="(?:false|0)"/.test(nStrikeMatch[0]);
              const nTMatches = [
                ...nRunXml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g),
              ];
              let nRunText = decodeXml(nTMatches.map((x) => x[1]).join(""));
              if (nHasStrike && nRunText) nRunText = `[STRUCK: ${nRunText}]`;
              nParaText += nRunText;
            }
            nParaText = nParaText.trim();
            if (nParaText) nParas.push(nParaText);
          }
          const cellText = nParas.join(" ").trim();
          if (cellText) nestedCells.push(cellText);
        }
        if (nestedCells.length > 0) {
          cellParas.push(nestedCells.join(" | "));
        }
      }
    }

    const joined = cellParas.join(" | ");
    if (!joined && /<w:drawing[\s>]|<w:pict[\s>]|<a:blip[\s>]/.test(tcXml)) {
      const rm = tcXml.match(/<a:blip\s[^>]*r:embed="([^"]+)"/);
      return rm ? `[IMAGE_REF:${rm[1]}]` : "[IMAGE]";
    }
    return joined;
  }

  function cellHasNumPr(tcXml) {
    return (
      /<w:numPr>/.test(tcXml) && /<w:numId\s+w:val="(?!0")[^"]*"/.test(tcXml)
    );
  }

  const rows = [];

  function findRanges(str, openRe, closeStr) {
    const ranges = [];
    const ec = closeStr.replace(/[<>/]/g, "\\$&");
    const re = new RegExp(`(${openRe.source})|${ec}`, "g");
    let depth = 0,
      start = -1,
      m;
    while ((m = re.exec(str)) !== null) {
      if (m[1] !== undefined) {
        if (depth === 0) start = m.index;
        depth++;
      } else {
        if (depth > 0) depth--;
        if (depth === 0 && start !== -1) {
          ranges.push([start, m.index + m[0].length]);
          start = -1;
        }
      }
    }
    return ranges;
  }

  for (const [tblS, tblE] of findRanges(xml, /<w:tbl[\s>]/, "</w:tbl>")) {
    const tblXml = xml.slice(tblS, tblE);
    const vmergeState = {};
    let col0IsSerialNo = false;
    let serialCounter = 0;

    for (const [trS, trE] of findRanges(tblXml, /<w:tr[\s>]/, "</w:tr>")) {
      const rm0 = tblXml.slice(trS, trE);
      let gridCol = 0;
      const displayCells = [];
      const rawCells = [];

      for (const [tcS, tcE] of findRanges(rm0, /<w:tc[\s>]/, "</w:tc>")) {
        const cm0 = rm0.slice(tcS, tcE);

        const gsMatch = cm0.match(/<w:gridSpan\s+w:val="(\d+)"/);
        const colSpan = gsMatch ? parseInt(gsMatch[1], 10) : 1;
        const vmRestart = /<w:vMerge\s+w:val="restart"\s*\/>/.test(cm0);
        const vmCont =
          !vmRestart && /<w:vMerge(?:\s+w:val="[^"]*")?\s*\/>/.test(cm0);
        const text = cellContent(cm0);
        const hasNum = cellHasNumPr(cm0);

        rawCells.push({
          tcXml: cm0,
          gridCol,
          colSpan,
          vmRestart,
          vmCont,
          text,
          hasNum,
        });

        if (vmCont) {
          for (let c = 0; c < colSpan; c++) {
            const parent = vmergeState[gridCol + c] || "merged";
            displayCells.push(`[↑${parent}]`);
          }
        } else {
          const spanTag = colSpan > 1 ? `[×${colSpan}]` : "";
          const cellStr = (text || "BLANK") + spanTag;
          displayCells.push(cellStr);
          for (let c = 0; c < colSpan; c++) {
            if (vmRestart) {
              vmergeState[gridCol + c] = text || "BLANK";
            } else {
              delete vmergeState[gridCol + c];
            }
          }
        }

        gridCol += colSpan;
      }

      if (displayCells.length >= 2) {
        const firstCellText = displayCells[0];
        if (
          /^S\.?\s*N[oO]\.?$|^Sr\.?\s*N[oO]\.?$/i.test(
            firstCellText.replace(/\[.*?\]/g, "").trim(),
          )
        ) {
          col0IsSerialNo = true;
          serialCounter = 0;
        } else if (col0IsSerialNo && firstCellText === "BLANK") {
          const col0Cell = rawCells.find((c) => c.gridCol === 0 && !c.vmCont);
          if (col0Cell && col0Cell.hasNum) {
            serialCounter++;
            displayCells[0] = `${serialCounter}.`;
          }
        } else if (
          col0IsSerialNo &&
          firstCellText !== "BLANK" &&
          !/^\[/.test(firstCellText)
        ) {
          col0IsSerialNo = false;
        }
      }

      if (displayCells.length === 0) continue;
      if (displayCells.length === 1) {
        const cellTxt = displayCells[0];
        const isProse =
          cellTxt.length > 60 &&
          /\s{2,}|[.!?]\s|\w{4,}\s+\w{4,}\s+\w{4,}/.test(cellTxt);
        rows.push(
          isProse ? `PARAGRAPH: ${cellTxt}` : `TABLE_HEADER: ${cellTxt}`,
        );
      } else if (displayCells.length === 2) {
        rows.push(`TABLE_ROW: ${displayCells[0]} = ${displayCells[1]}`);
      } else {
        rows.push(
          `TABLE_ROW: ${displayCells[0]} = ${displayCells.slice(1).join(" | ")}`,
        );
      }
    }
  }
  return rows;
}

const PDF_API_URL = "https://YOUR-RENDER-SERVICE/extract-gpmi";

async function extractPdfViaApi(buf, fileName, helpers) {
  const boundary = "----n8nBoundary" + Date.now().toString(36);
  const header = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
      `Content-Type: application/pdf\r\n\r\n`,
  );
  const footer = Buffer.from(`\r\n--${boundary}--\r\n`);
  const body = Buffer.concat([header, buf, footer]);

  const response = await helpers.httpRequest({
    method: "POST",
    url: PDF_API_URL,
    body,
    headers: {
      "Content-Type": `multipart/form-data; boundary=${boundary}`,
    },
    timeout: 120000,
  });
  return typeof response === "string" ? JSON.parse(response) : response;
}

function getFileType(fileName, mimeType) {
  const fn = (fileName || "").toLowerCase();
  const mt = (mimeType || "").toLowerCase();
  if (fn.endsWith(".docx") || mt.includes("wordprocessingml")) return "docx";
  if (fn.endsWith(".pdf") || mt.includes("pdf")) return "pdf";
  return "unknown";
}

const item = $input.first();
const binary = item.binary || {};
const allKeys = Object.keys(binary);

if (allKeys.length === 0) throw new Error("No files uploaded.");

const primaryKeys = allKeys.filter((k) => k.startsWith("primary_document"));
const refKeys = allKeys.filter((k) => k.startsWith("reference_documents"));

if (primaryKeys.length === 0) throw new Error("No primary document uploaded.");
// This node is a copy of Extract QQF Text, repointed at the PIL download
// (primary_document_pil) via its own independent IF PIL Available branch --
// see that node's history for why PIL must not share QQF's execution path.

const docs = [];
let docId = 1;
const pdfItems = [];

for (const binKey of [...primaryKeys, ...refKeys]) {
  const fileName = binary[binKey]?.fileName || binKey;
  const mimeType = binary[binKey]?.mimeType || "";
  const isPrimary = binKey.startsWith("primary_document");
  const fileType = getFileType(fileName, mimeType);

  if (fileType === "pdf") {
    const pdfDocId = docId++;
    docs.push({
      docId: pdfDocId,
      role: detectRole(fileName),
      fileName: fileName.replace(/\.pdf$/i, ""),
      paragraphCount: 0,
      text: "",
      isPrimary,
      fileType: "pdf",
      pending: true,
    });
    pdfItems.push({
      json: {
        _type: "pdf_extract",
        docId: pdfDocId,
        binKey,
        fileName,
        role: detectRole(fileName),
        isPrimary,
        _allDocs: docs,
      },
      binary: { file: binary[binKey] },
    });
  } else {
    try {
      const buf = await this.helpers.getBinaryDataBuffer(0, binKey);
      const zip = parseZip(buf);
      if (!zip) throw new Error("Cannot parse DOCX ZIP structure");

      const partRIdMaps = {};
      for (const relEntry of zip.entries) {
        const relM = relEntry.name.match(/^word\/_rels\/(.+)\.rels$/);
        if (relM) {
          const ownerPart = "word/" + relM[1];
          partRIdMaps[ownerPart] = parseRels(
            extractEntry(buf, relEntry).toString("utf-8"),
          );
        }
      }

      const xmlEntries = zip.entries
        .filter((e) =>
          /^word\/(document|header\d*|footer\d*)\.xml$/.test(e.name),
        )
        .sort((a, b) =>
          a.name === "word/document.xml"
            ? -1
            : b.name === "word/document.xml"
              ? 1
              : a.name.localeCompare(b.name),
        );

      const allTexts = [];
      // Where the document body ends: the Word header and footer parts are read after word/document.xml, so every line from
      // this index on is page header/footer text, not leaflet content (the PIL picker drops it).
      let bodyParagraphCount = null;
      const thisDocId = docId;

      for (const entry of xmlEntries) {
        const rawXml = extractEntry(buf, entry).toString("utf-8");
        const xml = normalizeMath(rawXml);
        const txbxTexts = extractTextboxes(xml);
        const tblOpenRe = /<w:tbl[\s>]/;
        const tblRanges = (function () {
          const ranges = [];
          const ec = "</w:tbl>".replace(/[<>/]/g, "\\$&");
          const re = new RegExp(`(${tblOpenRe.source})|${ec}`, "g");
          let depth = 0,
            start = -1,
            m;
          while ((m = re.exec(xml)) !== null) {
            if (m[1] !== undefined) {
              if (depth === 0) start = m.index;
              depth++;
            } else {
              if (depth > 0) depth--;
              if (depth === 0 && start !== -1) {
                ranges.push([start, m.index + m[0].length]);
                start = -1;
              }
            }
          }
          return ranges;
        })();
        const ordered = [];
        let docCursor = 0;
        for (const [s, e] of tblRanges) {
          const seg = xml.slice(docCursor, s);
          extractTexts(seg).forEach((t) => ordered.push(`PARAGRAPH: ${t}`));
          extractTables(xml.slice(s, e)).forEach((r) => ordered.push(r));
          docCursor = e;
        }
        extractTexts(xml.slice(docCursor)).forEach((t) =>
          ordered.push(`PARAGRAPH: ${t}`),
        );
        ordered.push(...txbxTexts);

        const thisPartRIdMap = partRIdMaps[entry.name] || {};
        const baseIdx = allTexts.length;
        if (bodyParagraphCount === null && entry.name !== "word/document.xml") bodyParagraphCount = baseIdx;
        const resolvedOrdered = ordered.map((raw, localIdx) => {
          return raw.replace(/\[IMAGE_REF:([^\]]+)\]/g, (full, rId) => {
            const info = thisPartRIdMap[rId];
            if (info) {
              const imgId = ++_imgCounter;
              _imgAccum.push({
                imgId,
                docId: thisDocId,
                paragraphIdx: baseIdx + localIdx,
                path: info.path,
                mimeType: info.mimeType,
                buf: null,
              });
              return `[IMAGE:imgId=${imgId}]`;
            }
            return full;
          });
        });

        allTexts.push(...resolvedOrdered);
      }

      const resolvedLines = allTexts.map((raw, i) => `[${i}] ${raw}`);

      for (const imgRef of _imgAccum.filter(
        (r) => r.docId === thisDocId && !r.buf,
      )) {
        const entry = zip.entries.find((e) => e.name === imgRef.path);
        if (entry) imgRef.buf = extractEntry(buf, entry);
      }

      docs.push({
        docId: docId++,
        role: detectRole(fileName),
        fileName: fileName.replace(/\.docx$/i, ""),
        paragraphCount: allTexts.length,
        body_paragraph_count: bodyParagraphCount === null ? allTexts.length : bodyParagraphCount,
        text: resolvedLines.join("\n"),
        isPrimary,
        fileType: "docx",
      });
    } catch (err) {
      docs.push({
        docId: docId++,
        role: "ERROR",
        fileName,
        paragraphCount: 0,
        text: `ERROR: ${err.message}`,
        error: true,
        isPrimary,
        fileType: "docx",
      });
    }
  }
}

const mainItem = {
  json: {
    _type: "docx_results",
    docs,
    docCount: docs.length,
    pdfCount: pdfItems.length,
    imageCount: _imgAccum.filter((r) => r.buf).length,
  },
};

const imageItems = _imgAccum
  .filter((r) => r.buf)
  .map((r) => ({
    json: {
      _type: "docx_image",
      imgId: r.imgId,
      docId: r.docId,
      paragraphIdx: r.paragraphIdx,
      mimeType: r.mimeType,
      fileName: r.path.split("/").pop(),
    },
    binary: {
      image: {
        data: r.buf.toString("base64"),
        mimeType: r.mimeType,
        fileName: r.path.split("/").pop(),
        fileExtension: r.path.split(".").pop(),
      },
    },
  }));

return [mainItem, ...pdfItems, ...imageItems];

