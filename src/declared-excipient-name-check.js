// n8n Code node: "Declared Excipient Name Check"
// Declared-excipient name check (owner decision 2026-11-26): the names printed under
// "Excipientes de declaración obligatoria:" must equal the QQ names exactly (accents, case and
// pharmacopoeia suffixes ignored). Re-grades the carton 1-44 declaration rows produced by
// "Component Compliance (all pages)", whose matching accepted any group keyword (e.g.
// "hidroxibenzoato") and let the first group that matched a QQ name claim it.
const DECL_TABLE = [{"n":"Aprotinina","p":["aprotinina"],"rows":[{"r":"topical","z":true}]},{"n":"Aceite de Arachis (aceite de cacahuete)","p":["aceite de arachis","cacahuete","cacahuate"],"rows":[{"r":"all","z":true}]},{"n":"Aspartamo (E 951)","p":["aspartamo"],"rows":[{"r":"oral","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["tartrazina","amarillo anaranjado","amarillo ocaso","azorrubina","carmoisina","amaranto","ponceau","cochinilla","negro brillante","colorantes azoicos"],"rows":[{"r":"oral","z":true}]},{"n":"Bálsamo de Perú","p":["balsamo de peru"],"rows":[{"r":"topical","z":true}]},{"n":"Cloruro de benzalconio","p":["benzalconio"],"rows":[{"r":"all","z":true},{"r":"ocular","z":true},{"r":"nasal","z":true},{"r":"inhalation","z":true},{"r":"cutaneous","z":true},{"r":"oromucosal rectal and vaginal","z":true}]},{"n":"Acido benzoico","p":["acido benzoico","benzoato"],"rows":[{"r":"all","z":true},{"r":"oral parenteral","z":true},{"r":"topical","z":true},{"r":"topical","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["alcohol bencilico"],"rows":[{"r":"all","z":true},{"r":"oral parenteral","z":true},{"r":"oral parenteral","z":true},{"r":"oral parenteral","z":true},{"r":"oral parenteral","z":true},{"r":"topical","z":true}]},{"n":"Aceite de bergamota que contiene bergapteno","p":["bergamota","bergapteno"],"rows":[{"r":"topical","z":true}]},{"n":"Ácido bórico (y boratos)","p":["acido borico","borato"],"rows":[{"r":"all","z":false},{"r":"all","z":false},{"r":"all","z":false}]},{"n":"Bronopol","p":["bronopol"],"rows":[{"r":"topical","z":true}]},{"n":"Butil hidroxianisol (E 320)","p":["butil hidroxianisol","butilhidroxianisol"],"rows":[{"r":"topical","z":true}]},{"n":"Butil hidroxitolueno (E 321)","p":["butil hidroxitolueno","butilhidroxitolueno"],"rows":[{"r":"topical","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]] incluyendo alcohol cetílico","p":["cetoestearilico","alcohol cetilico"],"rows":[{"r":"topical","z":true}]},{"n":"Chlorocresol","p":["clorocresol","chlorocresol"],"rows":[{"r":"topical parenteral","z":true}]},{"n":"Ciclodextrinas","p":["ciclodextrina","alfadex","betadex"],"rows":[{"r":"all","z":false},{"r":"oral","z":false},{"r":"parenteral","z":false}]},{"n":"Dextranos","p":["dextrano"],"rows":[{"r":"parenteral and inhalation","z":true}]},{"n":"Dimetilsulfóxido","p":["dimetilsulfoxido"],"rows":[{"r":"topical","z":true}]},{"n":"Etanol","p":["etanol","alcohol etilico"],"rows":[{"r":"oralparenteralinhalation","z":true},{"r":"oralparenteralinhalation","z":false},{"r":"oralparenteralinhalation","z":false},{"r":"cutaneous","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["formaldehido"],"rows":[{"r":"topical","z":true},{"r":"oral","z":true}]},{"n":"Fragancias que contienen alérgenos*(Ver apéndice)","p":["fragancia"],"rows":[{"r":"topical","z":true}]},{"n":"Fructosa","p":["fructosa"],"rows":[{"r":"oral parenteral","z":true},{"r":"oral","z":true},{"r":"intravenous iv","z":true},{"r":"oral parenteral other than iv","z":false}]},{"n":"Galactosa","p":["galactosa"],"rows":[{"r":"oral parenteral","z":true},{"r":"oral parenteral","z":false}]},{"n":"Glucosa","p":["glucosa"],"rows":[{"r":"oral","z":true},{"r":"oral parenteral","z":false},{"r":"oral liquids lozenges and chewable tablets","z":true}]},{"n":"Glicerol (E 422)","p":["glicerol","glicerina"],"rows":[{"r":"oral","z":false},{"r":"rectal","z":false}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["heparina"],"rows":[{"r":"parenteral","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["azucar invertido"],"rows":[{"r":"oral","z":true},{"r":"oral","z":false},{"r":"oral liquids lozenges and chewable tablets","z":true}]},{"n":"Lactitol (E 966)","p":["lactitol"],"rows":[{"r":"oral","z":true},{"r":"oral","z":false}]},{"n":"Lactosa","p":["lactosa"],"rows":[{"r":"oral","z":true},{"r":"oral","z":false}]},{"n":"LátexGoma natural de látex","p":["latex"],"rows":[{"r":"all","z":true}]},{"n":"Aceite de castor","p":["polioxil","ricinoleato de macrogolglicerol","cremophor"],"rows":[{"r":"parenteral","z":true},{"r":"oral","z":true},{"r":"topical","z":true}]},{"n":"Maltitol","p":["maltitol","isomalt"],"rows":[{"r":"oral","z":true},{"r":"oral","z":false}]},{"n":"Manitol (E 421)","p":["manitol","mannitol"],"rows":[{"r":"oral","z":false}]},{"n":"Compuestos mercuriales","p":["tiomersal","fenilmercurio","mercuri"],"rows":[{"r":"ocular","z":true},{"r":"topical","z":true},{"r":"parenteral","z":true},{"r":"parenteral","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["hidroxibenzoato","parabeno","paraben"],"rows":[{"r":"oraloculartopical","z":true},{"r":"parenteral inhalation","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["fenilalanina"],"rows":[{"r":"all","z":true}]},{"n":"Tampon fosfato","p":["tampon fosfato"],"rows":[{"r":"ocular","z":true}]},{"n":"Polisorbatos","p":["polisorbato"],"rows":[{"r":"parenteral","z":true},{"r":"","z":false},{"r":"","z":false},{"r":"topical","z":true}]},{"n":"Prolina","p":["prolina"],"rows":[{"r":"all routes of administration","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]] (E 1520) y ésteres de propilenglicol","p":["propilenglicol","propilen glicol"],"rows":[{"r":"all","z":false},{"r":"oral parenteral","z":false},{"r":"oral parenteral","z":false},{"r":"oral parenteral","z":false},{"r":"oral parenteral","z":false},{"r":"oral parenteral","z":false},{"r":"cutaneous","z":false},{"r":"cutaneous","z":false}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["aceite de sesamo"],"rows":[{"r":"all","z":true}]},{"n":"Laurilsulfato de sodio","p":["laurilsulfato"],"rows":[{"r":"cutaneous","z":true}]},{"n":"Acido sórbico (E 200) y sus sales","p":["acido sorbico","sorbato"],"rows":[{"r":"topical","z":true}]},{"n":"Sorbitol (E 420)","p":["sorbitol"],"rows":[{"r":"oral parenteral","z":true},{"r":"intravenous iv","z":true},{"r":"oral parenteral other than iv","z":false},{"r":"oral","z":false}]},{"n":"Aceite de sojaAceite de soja hidrogenado","p":["aceite de soja"],"rows":[{"r":"all","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]]","p":["alcohol estearilico"],"rows":[{"r":"topical","z":true}]},{"n":"Sacarosa","p":["sacarosa"],"rows":[{"r":"oral","z":true},{"r":"oral","z":false},{"r":"oral liquids lozenges and chewable tablets","z":true}]},{"n":"Sulfitos","p":["sulfito","bisulfito","[[PLACEHOLDER: SOP wording]]","dioxido de azufre"],"rows":[{"r":"oralparenteralinhalation","z":true}]},{"n":"[[PLACEHOLDER: SOP wording]] (que contiene gluten)","p":["almidon de trigo"],"rows":[{"r":"oral","z":true}]},{"n":"Grasa de lana (lanolina)","p":["lanolina","grasa de lana"],"rows":[{"r":"topical","z":true}]},{"n":"Xilitol (E 967)","p":["xilitol"],"rows":[{"r":"oral","z":false}]},{"n":"Ácido salicílico","p":["acido salicilico"],"rows":[{"r":"topical","z":false}]},{"n":"Chlorobutanol","p":["clorobutanol","chlorobutanol"],"rows":[{"r":"","z":false}]},{"n":"Paraformaldehído","p":["paraformaldehido"],"rows":[{"r":"topical","z":false}]},{"n":"Polioles","p":["poliol"],"rows":[{"r":"oral","z":false}]},{"n":"Urea","p":["urea"],"rows":[{"r":"topical intravenous","z":false}]}];
const SRC_NOTE = "Excipients with declaration: mandatory when an SOP 3.4 warning-list excipient is in the QQ formula; Spanish pack text 'Excipientes de declaración obligatoria:' just below the composition. Names must equal the QQ names exactly (owner, 2026-11-26).";
const PHARMA = new Set(["usp","bp","ep","ip","jp","nf","ph","eur","ihs"]);
const fold = (s) => String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const norm = (s) => fold(s).replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
const normName = (s) => norm(s).split(" ").filter((t) => t && !PHARMA.has(t)).join(" ");
const bigrams = (s) => { const t = s.replace(/\s+/g, ""); const m = new Map(); for (let k = 0; k < t.length - 1; k++) { const g = t.slice(k, k + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
const dice = (a, b) => { const A = bigrams(a), B = bigrams(b); let n = 0, ta = 0, tb = 0; for (const v of A.values()) ta += v; for (const v of B.values()) tb += v; for (const [g, v] of A) n += Math.min(v, B.get(g) || 0); return ta + tb ? (2 * n) / (ta + tb) : 0; };

const clean = (x) => x.replace(/[@*]+/g, "").replace(/\s+(?:(?:USP|BP|EP|IP|JP|NF|Ph\.?\s?Eur\.?|IHS)\s*\/?\s*)+$/i, "").trim();
function qqNames(qqText) {
  const out = []; let section = ""; let premix = false;
  for (const raw of String(qqText || "").split(/\r?\n/)) {
    const m = raw.match(/^\[\d+\]\s+(PARAGRAPH|TABLE_HEADER|TABLE_ROW):\s*(.*)$/);
    if (!m) continue;
    const kind = m[1], body = m[2].trim();
    if (kind === "TABLE_HEADER") { if (/^excipientes/i.test(fold(body))) section = "exc"; else if (/^ingrediente activo/i.test(fold(body))) section = "act"; else if (/^peso promedio/i.test(fold(body))) section = ""; continue; }
    if (kind === "PARAGRAPH") { if (/composicion del material de recubrimiento/.test(fold(body))) premix = true; continue; }
    if (section === "exc") { const r = body.match(/^\d+\.?\s*=\s*(.+?)(?:\s*\|.*)?$/); if (r) out.push(clean(r[1])); }
    else if (premix) { const r = body.match(/^(.+?)\s*=\s*[\d.,]+\s*(?:\||$)/); if (r) out.push(clean(r[1])); }
  }
  return [...new Set(out)];
}

function groupFor(name) {
  const n = norm(name); let best = null, bestLen = 0;
  for (const g of DECL_TABLE) for (const p of g.p) if (p && n.includes(p) && p.length > bestLen) { best = g; bestLen = p.length; }
  return best;
}

function printedNames(artText) {
  const blocks = String(artText || "").split(" || ");
  const heading = /excipientes?\s+de\s+declaracion\s+obligatoria/;
  for (const b of blocks) {
    const flat = b.replace(/\s+\/\s+/g, " ");
    const nf = fold(flat);
    const mm = heading.exec(nf.replace(/[:]/g, " "));
    if (!mm) continue;
    const tail = flat.slice(flat.search(/obligatoria/i) + "obligatoria".length).replace(/^\s*:?/, "");
    return tail.split(/[,;•]|\sy\s/).map((x) => x.replace(/\s+/g, " ").replace(/^[-–—\s.]+|[-–—\s.]+$/g, "")).filter((x) => norm(x).length >= 3);
  }
  return null;
}

function regrade(page, ctx) {
  const res = (page.component_results || []).find((r) => r.rule_id === "1-44");
  if (!res || !Array.isArray(res.evidence)) return false;
  const hasHeadingRow = res.evidence.some((e) => /^heading "Excipientes de declaraci/.test(e.constraint || ""));
  if (!hasHeadingRow) return false;
  const dfText = fold(ctx.dosageForm);
  const routes = [];
  if (/inject|parenteral|infus|inyect/.test(dfText)) routes.push("parenteral", "intravenous");
  if (/tablet|capsul|oral|suspens|syrup|jarabe|elixir|sachet|granul|powder for oral/.test(dfText) && !/inject|parenteral/.test(dfText)) routes.push("oral");
  if (/cream|crema|ointment|unguent|gel|lotion|locion|topical|cutaneous|paste|foam|shampoo/.test(dfText)) routes.push("topical", "cutaneous");
  if (/ophthalm|oftalm|eye|ocular/.test(dfText)) routes.push("ocular");
  if (/nasal/.test(dfText)) routes.push("nasal");
  if (/inhal|aerosol/.test(dfText)) routes.push("inhalation");
  if (/rectal|supposit/.test(dfText)) routes.push("rectal");
  const rowApplies = (rt) => /\ball\b/.test(rt) || !routes.length || routes.some((r) => rt.includes(r));

  const required = [];
  for (const name of qqNames(ctx.qqText)) {
    const g = groupFor(name); if (!g) continue;
    const applicable = g.rows.filter((r) => rowApplies(r.r)); if (!applicable.length) continue;
    required.push({ qq: name, qqN: normName(name), group: g.n, thresholdDep: !applicable.some((r) => r.z) });
  }
  const printed = printedNames(res.found && res.found.artwork_composition_text);
  const printedN = (printed || []).map((p) => ({ raw: p, n: normName(p), used: false }));
  const src = { source: "SOP 1.3.2 + QQF", source_kind: "sop", source_note: SRC_NOTE };
  const rows = [], failed = [];
  // pass 1: exact matches
  for (const q of required) { const hit = printedN.find((p) => !p.used && p.n === q.qqN); if (hit) { hit.used = true; q.match = hit; q.exact = true; } }
  // pass 2: closest remaining printed name for the ones that did not match exactly
  for (const q of required) {
    if (q.match) continue;
    let best = null, bs = 0;
    for (const p of printedN) { if (p.used) continue; const s = dice(q.qqN, p.n); if (s > bs) { bs = s; best = p; } }
    if (best && bs >= 0.45) { best.used = true; q.match = best; }
  }
  for (const q of required) {
    const label = 'declared excipient "' + q.qq + '" is printed exactly as in the QQ';
    if (q.exact) rows.push({ constraint: label, verdict: "pass", expected: { value: q.qq, ...src }, found: { value: q.match.raw } });
    else {
      const art = q.match ? q.match.raw : (printed ? "not listed under the heading" : "no heading, so not listed");
      const verdict = (!q.match && q.thresholdDep) ? "needs_review" : "fail";
      const msg = "QQ name: " + q.qq + ", artwork: " + art;
      rows.push({ constraint: label, verdict, expected: { value: q.qq, ...src }, found: { value: msg } });
      if (verdict === "fail") failed.push({ constraint: 'declared excipient name — ' + msg, required: q.qq, found: art });
    }
  }
  const extras = printedN.filter((p) => !p.used);
  rows.push({ constraint: "no excipient is listed that is not in the QQ declaration list", verdict: extras.length ? "fail" : "pass",
    expected: { value: "only excipients present in the QQ and on the SOP 3.4.2 list, named as in the QQ", ...src },
    found: { value: extras.length ? "extra name(s) under the heading: " + extras.map((e) => e.raw).join(" / ") : "no extra names" } });
  if (extras.length) failed.push({ constraint: "extra name(s) under the heading", required: "names present in the QQ", found: extras.map((e) => e.raw).join(" / ") });

  const isOld = (e) => /^declared excipient "/.test(e.constraint || "") || e.constraint === "no excipient is listed that is not both in the QQ and on the SOP 3.4.2 list";
  const first = res.evidence.findIndex(isOld);
  const kept = res.evidence.filter((e) => !isOld(e));
  kept.splice(first < 0 ? kept.length : Math.min(first, kept.length), 0, ...rows);
  res.evidence = kept;
  res.failed_constraints = (res.failed_constraints || []).filter((f) => !/^declared excipient name/.test(f.constraint || "") && f.constraint !== "extra name(s) under the heading").concat(failed);
  const cnt = { of: kept.length, pass: 0, fail: 0, needs_review: 0 };
  for (const e of kept) { if (cnt[e.verdict] !== undefined) cnt[e.verdict]++; }
  res.evidence_summary = Object.fromEntries(Object.entries(cnt).filter(([k, v]) => k === "of" || v > 0));
  res.verdict = cnt.fail ? "fail" : cnt.needs_review ? "needs_review" : "pass";
  res.name_check = "declared excipient names compared exactly with the QQ (2026-11-26)";
  if (res.verdict === "fail" && page.overall_status && page.overall_status !== "fail") page.overall_status = "fail";
  return true;
}

let qqText = "", dosageForm = "";
try { const docs = $("Extract QQF Text").first().json.docs || []; qqText = (docs.find((d) => d.isPrimary) || docs[0] || {}).text || ""; } catch (e) {}
try { dosageForm = String(($("Artwork Webhook V2").first().json.body || {}).dosage_form || ""); } catch (e) {}
return $input.all().map((it) => {
  const j = it.json;
  try { for (const k of Object.keys(j)) if (j[k] && typeof j[k] === "object" && Array.isArray(j[k].component_results)) regrade(j[k], { qqText, dosageForm }); }
  catch (e) { j._declared_name_check_error = String(e && e.message || e); }
  return { json: j };
});

