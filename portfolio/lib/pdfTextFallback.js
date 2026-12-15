const zlib = require("zlib");

function decodePdfLiteral(raw) {
  return raw
    .replace(/\\([\\()])/g, "$1")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function hexToUtf16(hex) {
  const clean = hex.replace(/\s+/g, "");
  let out = "";
  for (let i = 0; i + 3 < clean.length; i += 4) {
    const code = parseInt(clean.slice(i, i + 4), 16);
    if (code > 0) out += String.fromCharCode(code);
  }
  return out;
}

function parseCMap(cmapText) {
  const map = new Map();

  const bfcharRe = /beginbfchar([\s\S]*?)endbfchar/g;
  let m;
  while ((m = bfcharRe.exec(cmapText)) !== null) {
    const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let pm;
    while ((pm = pairRe.exec(m[1])) !== null) {
      map.set(pm[1].toUpperCase(), hexToUtf16(pm[2]));
    }
  }

  const bfrangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = bfrangeRe.exec(cmapText)) !== null) {
    const body = m[1];
    const lineRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:\[([\s\S]*?)\]|<([0-9a-fA-F]+)>)/g;
    let lm;
    while ((lm = lineRe.exec(body)) !== null) {
      const start = parseInt(lm[1], 16);
      const end = parseInt(lm[2], 16);
      const width = lm[1].length;
      if (lm[3]) {
        const vals = [...lm[3].matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => x[1]);
        for (let code = start, idx = 0; code <= end && idx < vals.length; code++, idx++) {
          const key = code.toString(16).toUpperCase().padStart(width, "0");
          map.set(key, hexToUtf16(vals[idx]));
        }
      } else if (lm[4]) {
        let dest = parseInt(lm[4], 16);
        for (let code = start; code <= end; code++, dest++) {
          const key = code.toString(16).toUpperCase().padStart(width, "0");
          map.set(key, String.fromCharCode(dest));
        }
      }
    }
  }

  return map;
}

function decodeHexWithMap(hex, cmap) {
  const clean = hex.replace(/\s+/g, "").toUpperCase();
  if (!cmap || cmap.size === 0) return "";
  let out = "";
  for (let i = 0; i + 3 < clean.length; i += 4) {
    const glyph = clean.slice(i, i + 4);
    out += cmap.get(glyph) || "";
  }
  return out;
}

function buildFontMap(rawPdf, decodedStreamsByObj) {
  // Map font resource name (e.g. F1) -> ToUnicode CMap
  const fontObjToCmap = new Map();
  const objRe = /(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g;
  let m;
  while ((m = objRe.exec(rawPdf)) !== null) {
    const objId = m[1];
    const body = m[2];
    const toUni = body.match(/\/ToUnicode\s+(\d+)\s+0\s+R/);
    if (toUni && decodedStreamsByObj.has(toUni[1])) {
      fontObjToCmap.set(objId, parseCMap(decodedStreamsByObj.get(toUni[1])));
    }
  }

  const fontNameToCmap = new Map();
  const resRe = /\/(F\d+)\s+(\d+)\s+0\s+R/g;
  while ((m = resRe.exec(rawPdf)) !== null) {
    const cmap = fontObjToCmap.get(m[2]);
    if (cmap) fontNameToCmap.set(m[1], cmap);
  }
  return fontNameToCmap;
}

function extractTextFromContentStream(streamText, fontNameToCmap) {
  const lines = [];
  let currentFont = null;
  const tokenRe = /\/(F\d+)\s+[\d.]+\s+Tf|\[(.*?)\]\s*TJ|\(((?:\\.|[^\\()])*)\)\s*Tj|<([0-9a-fA-F]+)>\s*Tj|\bET\b/gs;
  let m;
  let currentLine = "";

  while ((m = tokenRe.exec(streamText)) !== null) {
    if (m[1]) {
      currentFont = fontNameToCmap.get(m[1]) || null;
    } else if (m[2] !== undefined) {
      const inner = m[2];
      const partRe = /\(((?:\\.|[^\\()])*)\)|<([0-9a-fA-F]+)>/g;
      let pm;
      while ((pm = partRe.exec(inner)) !== null) {
        if (pm[1] !== undefined) currentLine += decodePdfLiteral(pm[1]);
        else if (pm[2] !== undefined) currentLine += decodeHexWithMap(pm[2], currentFont);
      }
    } else if (m[3] !== undefined) {
      currentLine += decodePdfLiteral(m[3]);
    } else if (m[4] !== undefined) {
      currentLine += decodeHexWithMap(m[4], currentFont);
    } else if (m[0] === "ET") {
      const clean = currentLine.replace(/\s+/g, " ").trim();
      if (clean) lines.push(clean);
      currentLine = "";
    }
  }

  const cleanTail = currentLine.replace(/\s+/g, " ").trim();
  if (cleanTail) lines.push(cleanTail);
  return lines.join("\n");
}

/**
 * Lightweight zero-dependency PDF text fallback (used on serverless runtimes
 * where Python/pypdf is unavailable). Supports both literal text and ToUnicode CMap fonts.
 */
function extractPdfTextFallback(buffer) {
  if (!buffer || !buffer.length) return { pages: 0, text: "" };
  const raw = buffer.toString("latin1");
  const pageMatches = raw.match(/\/Type\s*\/Page\b/g);
  const pages = pageMatches ? pageMatches.length : 1;

  const decodedStreamsByObj = new Map();
  const decodedAll = [];
  const objRe = /(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g;
  let match;

  while ((match = objRe.exec(raw)) !== null) {
    const objId = match[1];
    const sm = /stream(?:\r\n|\n|\r)([\s\S]*?)(?:\r\n|\n|\r)?endstream/.exec(match[2]);
    if (!sm) continue;
    const streamBytes = Buffer.from(sm[1], "latin1");
    let decoded = "";
    try {
      decoded = zlib.inflateSync(streamBytes).toString("latin1");
    } catch {
      decoded = streamBytes.toString("latin1");
    }
    decodedStreamsByObj.set(objId, decoded);
    decodedAll.push(decoded);
  }

  const fontNameToCmap = buildFontMap(raw, decodedStreamsByObj);
  const extracted = [];
  for (const decoded of decodedAll) {
    if (decoded.includes("BT") && (decoded.includes("Tj") || decoded.includes("TJ"))) {
      const txt = extractTextFromContentStream(decoded, fontNameToCmap);
      if (txt) extracted.push(txt);
    }
  }

  return {
    pages,
    text: extracted.join("\n").trim(),
  };
}

module.exports = { extractPdfTextFallback };
