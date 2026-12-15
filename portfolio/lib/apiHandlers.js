const fs = require("fs");
const path = require("path");
const { getLiveSnapshot, ROOT_DIR } = require("./resumeParser");
const { fetchDriveFileContent, getWritableResumeDest } = require("./driveSync");
const { detectAiMode, handleChat } = require("./chatbot");

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  setCorsHeaders(res);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return req.body.trim() ? JSON.parse(req.body) : {};
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

async function handlePortfolioApi(req, res) {
  if (req.method === "OPTIONS") {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  const urlObj = new URL(req.url || "/api/portfolio", `http://${req.headers?.host || "localhost"}`);
  const forceRefresh = req.query?.refresh === "1" || urlObj.searchParams.get("refresh") === "1";
  const snapshot = await getLiveSnapshot(forceRefresh);

  sendJson(res, 200, {
    portfolio: snapshot.portfolio,
    meta: {
      aiMode: detectAiMode(),
      driveConfigured: snapshot.drive.configured,
      driveMode: snapshot.drive.mode,
      driveSyncedAt: snapshot.drive.syncedAt,
      driveError: snapshot.drive.error || null,
      portfolioUpdatedAt: snapshot.portfolioUpdatedAt,
      syncedAt: snapshot.syncedAt,
      resume: {
        exists: snapshot.docs.resume?.exists || false,
        updatedAt: snapshot.docs.resume?.updatedAt || null,
        pages: snapshot.docs.resume?.pages || 0,
        url: snapshot.portfolio.resume?.resumeUrl || "GOPALASWAMY.pdf",
        driveUrl: snapshot.portfolio.resume?.resumeDriveUrl || "",
        fileName: snapshot.portfolio.resume?.resumeFileName || "GOPALASWAMY.pdf",
      },
    },
  });
}

async function handleChatApi(req, res) {
  if (req.method === "OPTIONS") {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  const body = await readJsonBody(req);
  // Support both { message, history } and OpenAI-style { messages: [...] }
  let message = String(body.message || "").trim();
  let history = Array.isArray(body.history) ? body.history : [];

  if (!message && Array.isArray(body.messages) && body.messages.length > 0) {
    const userMsgs = body.messages.filter((m) => m && m.role !== "system");
    const last = userMsgs[userMsgs.length - 1];
    if (last) message = String(last.content || "").trim();
    history = userMsgs.slice(0, -1);
  }

  if (!message) {
    sendJson(res, 400, { error: "Message is required" });
    return;
  }

  const result = await handleChat(message, history);
  sendJson(res, 200, result);
}

async function handleDriveFileApi(req, res) {
  if (req.method === "OPTIONS") {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  const urlObj = new URL(req.url || "/api/drive-file", `http://${req.headers?.host || "localhost"}`);
  const fileId = (req.query?.id || urlObj.searchParams.get("id") || "").trim();
  const download = req.query?.download === "1" || urlObj.searchParams.get("download") === "1";
  if (!fileId) {
    sendJson(res, 400, { error: "Missing file id" });
    return;
  }

  const fileData = await fetchDriveFileContent(fileId);
  if (!fileData) {
    sendJson(res, 404, { error: "File not found in Google Drive" });
    return;
  }

  const safeName = String(fileData.name || "certificate").replace(/"/g, "");
  setCorsHeaders(res);
  res.writeHead(200, {
    "Content-Type": fileData.mimeType || "application/octet-stream",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${safeName}"`,
    "Cache-Control": "public, max-age=3600",
  });
  res.end(fileData.buffer);
}

async function handleResumeApi(req, res) {
  if (req.method === "OPTIONS") {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method !== "GET") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  const urlObj = new URL(req.url || "/api/resume", `http://${req.headers?.host || "localhost"}`);
  const download = req.query?.download === "1" || urlObj.searchParams.get("download") === "1";
  const snapshot = await getLiveSnapshot(false);

  const fileId = snapshot.drive?.resumeFileId;
  let pdfBuffer = null;
  let fileName = snapshot.portfolio?.resume?.resumeFileName || "GOPALASWAMY.pdf";
  if (!fileName.toLowerCase().endsWith(".pdf")) fileName = `${fileName}.pdf`;

  if (fileId) {
    const fileData = await fetchDriveFileContent(fileId);
    if (fileData && fileData.buffer?.length) {
      pdfBuffer = fileData.buffer;
    }
  }

  if (!pdfBuffer) {
    const candidates = [getWritableResumeDest(), path.join(ROOT_DIR, "public", "GOPALASWAMY.pdf")];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        pdfBuffer = fs.readFileSync(p);
        break;
      }
    }
  }

  if (!pdfBuffer) {
    sendJson(res, 404, { error: "Resume PDF not found" });
    return;
  }

  setCorsHeaders(res);
  res.writeHead(200, {
    "Content-Type": "application/pdf",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${fileName.replace(/"/g, "")}"`,
    "Cache-Control": "no-store",
  });
  res.end(pdfBuffer);
}

module.exports = {
  handleChatApi,
  handleDriveFileApi,
  handlePortfolioApi,
  handleResumeApi,
  sendJson,
  setCorsHeaders,
};
