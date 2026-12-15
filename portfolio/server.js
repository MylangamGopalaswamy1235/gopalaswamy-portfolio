const http = require("http");
const fs = require("fs");
const path = require("path");
const { loadEnv } = require("./lib/env");
const { ROOT_DIR } = require("./lib/resumeParser");
const {
  handleChatApi,
  handleDriveFileApi,
  handlePortfolioApi,
  handleResumeApi,
  sendJson,
  setCorsHeaders,
} = require("./lib/apiHandlers");

loadEnv(path.join(ROOT_DIR, ".env"));

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".ico": "image/x-icon",
};

const BLOCKED_PREFIXES = ["/api/", "/lib/", "/data/", "/google-apps-script/"];
const BLOCKED_EXACT = new Set(["/.env", "/.env.example", "/server.js", "/package.json", "/vercel.json"]);

function serveStatic(reqPath, res) {
  let cleanPath = decodeURIComponent(reqPath.split("?")[0]);
  if (cleanPath === "/") cleanPath = "/index.html";

  const lower = cleanPath.toLowerCase();
  if (
    BLOCKED_EXACT.has(lower) ||
    BLOCKED_PREFIXES.some((prefix) => lower.startsWith(prefix)) ||
    path.basename(lower).startsWith(".")
  ) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  const target = path.normalize(path.join(ROOT_DIR, cleanPath));
  if (!target.startsWith(ROOT_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  const ext = path.extname(target).toLowerCase();
  const mime = MIME_TYPES[ext] || "application/octet-stream";
  res.writeHead(200, {
    "Content-Type": mime,
    "Cache-Control": ext === ".pdf" || ext === ".json" || ext === ".html" ? "no-store" : "no-cache",
  });
  fs.createReadStream(target).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = urlObj.pathname;

  try {
    if (req.method === "OPTIONS" && pathname.startsWith("/api/")) {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return;
    }

    if (pathname === "/api/portfolio") {
      await handlePortfolioApi(req, res);
      return;
    }

    if (pathname === "/api/chat") {
      await handleChatApi(req, res);
      return;
    }

    if (pathname === "/api/drive-file") {
      await handleDriveFileApi(req, res);
      return;
    }

    if (pathname === "/api/resume") {
      await handleResumeApi(req, res);
      return;
    }

    serveStatic(pathname, res);
  } catch (err) {
    console.error("Server error:", err);
    sendJson(res, 500, { error: err.message || "Internal server error" });
  }
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Gopalaswamy Portfolio Server running at http://${HOST}:${PORT}`);
  });
}

module.exports = server;
