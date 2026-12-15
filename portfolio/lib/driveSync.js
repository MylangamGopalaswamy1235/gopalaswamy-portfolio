const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT_DIR = path.resolve(__dirname, "..");
const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const CACHE_DIR = IS_SERVERLESS ? os.tmpdir() : path.join(ROOT_DIR, "data");
const DRIVE_CACHE_PATH = path.join(CACHE_DIR, ".drive-cache.json");
const FILE_CACHE_DIR = path.join(CACHE_DIR, ".file-cache");

const DEFAULT_FOLDER_IDS = {
  root: "14uA1tXNwGw-cNPXYK0YK3W4abiIUpWuD",
  certificates: "1xVl83qqEqggjMORv6Yas1waZqpy3-3C0",
  projects: "1bppAHJRONCCe1ENrUnkiDpu-KLQgoaM1",
  projectIcons: "1b93qsMQnrrnxfVUH96g8CNXwhmNf2MUK",
  resume: "1aq_RlYifjAhtmcsPx725n8DvrXXvE3XU",
  profile: "1uR1X-TMCGFNkh5bLF4RgcHZLuTlh5_EF",
};

const DISPLAY_NAME_OVERRIDES = {
  "data science.png": "Data Science",
  "introduction to data science.png": "Introduction to Data Science",
  "saram'26.jpg": "SaRaM'26",
};

const fileBufferCache = new Map();

function stripExt(filename) {
  return String(filename || "").replace(/\.[^/.]+$/, "").trim();
}

function formatCertificateTitle(filename) {
  const cleanName = String(filename || "").trim();
  const override = DISPLAY_NAME_OVERRIDES[cleanName.toLowerCase()];
  if (override) return override;
  return stripExt(cleanName).replace(/[_]+/g, " ").trim();
}

function parseCertificateFromDriveFile(file) {
  const title = formatCertificateTitle(file.name);
  const version = encodeURIComponent(file.modifiedTime || file.createdTime || Date.now());
  return {
    id: `drive-${file.id}`,
    driveId: file.id,
    title,
    filename: file.name,
    mimeType: file.mimeType || "image/jpeg",
    modifiedTime: file.modifiedTime || file.createdTime || "",
    imageUrl: `/api/drive-file?id=${encodeURIComponent(file.id)}&v=${version}`,
    webViewLink: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
    source: "google-drive",
  };
}

function parseProjectFromDriveFile(file) {
  const title = stripExt(file.name);
  const rawText = String(file.textContent || "").trim();
  const lines = rawText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  let timeline = "";
  let tech = [];
  let liveUrl = "";
  let iconName = "";
  const summaryLines = [];

  for (const line of lines) {
    if (/^(timeline|period|date)\s*:/i.test(line)) {
      timeline = line.split(":").slice(1).join(":").trim();
    } else if (/^(tech|stack|tools|skills)\s*:/i.test(line)) {
      tech = line
        .split(":")
        .slice(1)
        .join(":")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
    } else if (/^(link|live|repo|github|demo)\s*:/i.test(line)) {
      liveUrl = line.split(":").slice(1).join(":").trim();
    } else if (/^icon\s*:/i.test(line)) {
      iconName = line.split(":").slice(1).join(":").trim();
    } else if (!liveUrl && /^https?:\/\/\S+$/i.test(line)) {
      // Allow pasting just a bare URL inside the Drive doc!
      liveUrl = line;
    } else {
      summaryLines.push(line);
    }
  }

  return {
    id: `drive-${file.id}`,
    title,
    timeline: timeline || "Recent",
    summary: summaryLines.join(" ").slice(0, 420) || file.description || "Synced from Google Drive.",
    tech,
    liveUrl: liveUrl || file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
    iconName,
    modifiedTime: file.modifiedTime || file.createdTime || "",
    linkedDriveMeta: file.linkedDriveMeta || null,
    source: "google-drive",
  };
}

function parseProfileFromText(rawText) {
  const out = {};
  for (const line of String(rawText || "").split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean) continue;
    const idx = clean.indexOf(":");
    if (idx === -1) continue;
    const key = clean.slice(0, idx).trim().toLowerCase();
    const val = clean.slice(idx + 1).trim();
    if (!val) continue;
    if (key === "name") out.name = val;
    else if (key === "tagline" || key === "headline" || key === "subtitle") out.tagline = val;
    else if (key === "email") out.email = val;
    else if (key === "linkedin") out.linkedin = val;
    else if (key === "github") out.github = val;
    else if (key === "leetcode") out.leetcode = val;
    else if (key === "codechef") out.codechef = val;
    else if (key === "hackerrank") out.hackerrank = val;
  }
  return out;
}

function parseSkillsFromText(rawText) {
  const skills = [];
  for (const line of String(rawText || "").split(/\r?\n/)) {
    const clean = line.replace(/^[-*•]\s*/, "").trim();
    if (!clean || /^#/.test(clean)) continue;
    skills.push(clean);
  }
  return skills;
}

function isTextEntryFile(file) {
  return Boolean(
    file &&
      (typeof file.textContent === "string" ||
        (file.mimeType &&
          (file.mimeType.startsWith("text/") ||
            file.mimeType === "application/vnd.google-apps.document")))
  );
}

function isProjectDriveFile(file) {
  if (!file) return false;
  if (isTextEntryFile(file)) return true;
  const mime = (file.mimeType || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  return (
    mime === "application/vnd.google-apps.shortcut" ||
    mime === "application/vnd.android.package-archive" ||
    mime === "application/pdf" ||
    name.endsWith(".apk") ||
    name.endsWith(".ipynb") ||
    name.endsWith(".url")
  );
}

function writeFileIfChanged(destAbsPath, buf) {
  try {
    fs.mkdirSync(path.dirname(destAbsPath), { recursive: true });
    if (fs.existsSync(destAbsPath)) {
      const prev = fs.readFileSync(destAbsPath);
      if (prev.length === buf.length && prev.equals(buf)) {
        return false;
      }
    }
    fs.writeFileSync(destAbsPath, buf);
    return true;
  } catch {
    return false;
  }
}

function getWritableResumeDest() {
  return IS_SERVERLESS
    ? path.join(os.tmpdir(), "GOPALASWAMY.pdf")
    : path.join(ROOT_DIR, "public", "GOPALASWAMY.pdf");
}

function saveProfileImageBuffer(buf, mimeType, modifiedTime) {
  if (!buf || !buf.length) return "";
  const safeMime = mimeType || "image/jpeg";
  if (IS_SERVERLESS) {
    return `data:${safeMime};base64,${buf.toString("base64")}`;
  }
  const ext = safeMime.includes("png") ? ".png" : safeMime.includes("webp") ? ".webp" : ".jpg";
  const filename = `profile-drive${ext}`;
  const destAbs = path.join(ROOT_DIR, "public", "image", filename);
  writeFileIfChanged(destAbs, buf);
  const version = encodeURIComponent(modifiedTime || Date.now());
  return `image/${filename}?v=${version}`;
}

async function listFolderViaApiKey(folderId, apiKey) {
  if (!folderId || !apiKey) return [];
  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  const fields = encodeURIComponent(
    "files(id,name,mimeType,webViewLink,modifiedTime,createdTime,description)"
  );
  const url = `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime%20desc&fields=${fields}&key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Drive API list failed (${res.status})`);
  }
  const data = await res.json();
  return Array.isArray(data.files) ? data.files : [];
}

async function readTextViaApiKey(file, apiKey) {
  if (!file || !apiKey) return "";
  try {
    if (file.mimeType === "application/vnd.google-apps.document") {
      const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}/export?mimeType=text/plain&key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url);
      return res.ok ? await res.text() : "";
    }
    if (file.mimeType && file.mimeType.startsWith("text/")) {
      const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(file.id)}?alt=media&key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url);
      return res.ok ? await res.text() : "";
    }
  } catch {
    return "";
  }
  return "";
}

async function downloadFileViaApiKey(fileId, apiKey, exportMime = "") {
  if (!fileId || !apiKey) return null;
  const url = exportMime
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=${encodeURIComponent(exportMime)}&key=${encodeURIComponent(apiKey)}`
    : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    buffer: buf,
    mimeType: exportMime || res.headers.get("content-type") || "application/octet-stream",
  };
}

function getDriveConfig() {
  return {
    syncUrl: (process.env.DRIVE_SYNC_URL || "").trim(),
    apiKey: (process.env.GOOGLE_DRIVE_API_KEY || "").trim(),
    certsFolderId: (process.env.DRIVE_CERTIFICATES_FOLDER_ID || DEFAULT_FOLDER_IDS.certificates).trim(),
    projectsFolderId: (process.env.DRIVE_PROJECTS_FOLDER_ID || DEFAULT_FOLDER_IDS.projects).trim(),
    projectIconsFolderId: (process.env.DRIVE_PROJECT_ICONS_FOLDER_ID || DEFAULT_FOLDER_IDS.projectIcons).trim(),
    resumeFolderId: (process.env.DRIVE_RESUME_FOLDER_ID || DEFAULT_FOLDER_IDS.resume).trim(),
    profileFolderId: (process.env.DRIVE_PROFILE_FOLDER_ID || DEFAULT_FOLDER_IDS.profile).trim(),
    resumeDriveUrl: (process.env.DRIVE_RESUME_URL || "").trim(),
    cacheTtlMs: Number(process.env.DRIVE_CACHE_SECONDS || 30) * 1000,
  };
}

function isDriveConfigured() {
  const cfg = getDriveConfig();
  return Boolean(
    cfg.syncUrl ||
      (cfg.apiKey && (cfg.certsFolderId || cfg.resumeFolderId || cfg.profileFolderId))
  );
}

async function fetchDrivePayload(forceRefresh = false) {
  const cfg = getDriveConfig();
  if (!isDriveConfigured()) {
    return {
      configured: false,
      mode: "local-base",
      resumeDriveUrl: cfg.resumeDriveUrl || "",
      resumeFileId: "",
      resumeFileName: "",
      resumeModifiedTime: "",
      profilePhotoUrl: "",
      profileFileId: "",
      profileModifiedTime: "",
      profileOverrides: null,
      certificates: [],
      projects: [],
      extraSkills: [],
      resumeText: "",
      syncedAt: null,
    };
  }

  let prevCachedPayload = null;
  if (fs.existsSync(DRIVE_CACHE_PATH)) {
    try {
      const cached = JSON.parse(fs.readFileSync(DRIVE_CACHE_PATH, "utf8"));
      prevCachedPayload = cached.payload || null;
      if (!forceRefresh && cached.cachedAt && Date.now() - cached.cachedAt < cfg.cacheTtlMs) {
        return cached.payload;
      }
    } catch {
      // ignore invalid cache
    }
  }

  const payload = {
    configured: true,
    mode: cfg.syncUrl ? "apps-script" : "drive-api",
    resumeDriveUrl: cfg.resumeDriveUrl || "",
    resumeFileId: "",
    resumeFileName: "",
    resumeModifiedTime: "",
    profilePhotoUrl: "",
    profileFileId: "",
    profileModifiedTime: "",
    profileOverrides: null,
    certificates: [],
    projects: [],
    extraSkills: [],
    resumeText: "",
    syncedAt: new Date().toISOString(),
  };

  try {
    if (cfg.syncUrl) {
      const params = new URLSearchParams();
      if (prevCachedPayload?.resumeModifiedTime) {
        params.set("lastResumeMod", prevCachedPayload.resumeModifiedTime);
      }
      if (prevCachedPayload?.profileModifiedTime) {
        params.set("lastProfileMod", prevCachedPayload.profileModifiedTime);
      }
      const sep = cfg.syncUrl.includes("?") ? "&" : "?";
      const qs = params.toString();
      const targetUrl = qs ? `${cfg.syncUrl}${sep}${qs}` : cfg.syncUrl;
      const res = await fetch(targetUrl, { redirect: "follow" });
      if (!res.ok) throw new Error(`Apps Script returned ${res.status}`);
      const data = await res.json();

      payload.certificates = (data.certificates || []).map(parseCertificateFromDriveFile);
      payload.projects = (data.projects || []).filter(isProjectDriveFile).map(parseProjectFromDriveFile);
      payload.projectIcons = Array.isArray(data.projectIcons) ? data.projectIcons : [];

      if (typeof data.profileText === "string" && data.profileText.trim()) {
        payload.profileOverrides = parseProfileFromText(data.profileText);
      }
      if (typeof data.skillsText === "string" && data.skillsText.trim()) {
        payload.extraSkills = parseSkillsFromText(data.skillsText);
      }

      if (data.resume) {
        payload.resumeFileId = data.resume.id || "";
        payload.resumeDriveUrl = data.resume.webViewLink || "";
        payload.resumeFileName = data.resume.name || "GOPALASWAMY.pdf";
        payload.resumeModifiedTime = data.resume.modifiedTime || "";
        if (data.resume.textContent) payload.resumeText = data.resume.textContent;
        if (data.resume.pdfBase64) {
          const buf = Buffer.from(data.resume.pdfBase64, "base64");
          if (buf.slice(0, 4).toString("ascii") === "%PDF") {
            writeFileIfChanged(getWritableResumeDest(), buf);
            if (payload.resumeFileId) {
              fileBufferCache.set(payload.resumeFileId, {
                buffer: buf,
                mimeType: "application/pdf",
                name: payload.resumeFileName,
                cachedAt: Date.now(),
              });
            }
          }
        }
      }

      if (data.profilePhoto) {
        payload.profileFileId = data.profilePhoto.id || "";
        payload.profileModifiedTime = data.profilePhoto.modifiedTime || "";
        if (data.profilePhoto.imageBase64) {
          const buf = Buffer.from(data.profilePhoto.imageBase64, "base64");
          payload.profilePhotoUrl = saveProfileImageBuffer(
            buf,
            data.profilePhoto.mimeType,
            data.profilePhoto.modifiedTime
          );
          if (payload.profileFileId) {
            fileBufferCache.set(payload.profileFileId, {
              buffer: buf,
              mimeType: data.profilePhoto.mimeType || "image/jpeg",
              name: data.profilePhoto.name || "profile.jpg",
              cachedAt: Date.now(),
            });
          }
        } else if (
          prevCachedPayload?.profilePhotoUrl &&
          prevCachedPayload.profileModifiedTime === payload.profileModifiedTime
        ) {
          payload.profilePhotoUrl = prevCachedPayload.profilePhotoUrl;
        }
      }

      // Sync only new/updated project icons from Drive into local project icon/ folder
      if (!IS_SERVERLESS && payload.projectIcons.length > 0) {
        await syncProjectIconsToLocalDisk(payload.projectIcons);
      }
    } else {
      if (cfg.certsFolderId) {
        const certFiles = await listFolderViaApiKey(cfg.certsFolderId, cfg.apiKey);
        payload.certificates = certFiles.map(parseCertificateFromDriveFile);
      }

      if (cfg.projectsFolderId) {
        const projFiles = await listFolderViaApiKey(cfg.projectsFolderId, cfg.apiKey);
        for (const pf of projFiles) {
          pf.textContent = await readTextViaApiKey(pf, cfg.apiKey);
        }
        payload.projects = projFiles.filter((f) => f.textContent).map(parseProjectFromDriveFile);
      }

      if (cfg.projectIconsFolderId) {
        payload.projectIcons = await listFolderViaApiKey(cfg.projectIconsFolderId, cfg.apiKey);
      }
      if (cfg.resumeFolderId) {
        const resFiles = await listFolderViaApiKey(cfg.resumeFolderId, cfg.apiKey);
        const latest = resFiles[0];
        if (latest) {
          payload.resumeFileId = latest.id;
          payload.resumeDriveUrl = latest.webViewLink || `https://drive.google.com/file/d/${latest.id}/view`;
          payload.resumeFileName = latest.name;
          payload.resumeModifiedTime = latest.modifiedTime || "";

          const isGoogleDoc = latest.mimeType === "application/vnd.google-apps.document";
          const dl = await downloadFileViaApiKey(
            latest.id,
            cfg.apiKey,
            isGoogleDoc ? "application/pdf" : ""
          );
          if (dl && dl.buffer.slice(0, 4).toString("ascii") === "%PDF") {
            writeFileIfChanged(getWritableResumeDest(), dl.buffer);
            fileBufferCache.set(latest.id, {
              buffer: dl.buffer,
              mimeType: "application/pdf",
              name: latest.name,
              cachedAt: Date.now(),
            });
          }
          if (isGoogleDoc) {
            payload.resumeText = await readTextViaApiKey(latest, cfg.apiKey);
          }
        }
      }

      if (cfg.profileFolderId) {
        const profileFiles = await listFolderViaApiKey(cfg.profileFolderId, cfg.apiKey);
        const latestPhoto = profileFiles.find((f) => f.mimeType && f.mimeType.startsWith("image/"));
        if (latestPhoto) {
          payload.profileFileId = latestPhoto.id;
          payload.profileModifiedTime = latestPhoto.modifiedTime || "";
          const dl = await downloadFileViaApiKey(latestPhoto.id, cfg.apiKey);
          if (dl && dl.buffer.length) {
            payload.profilePhotoUrl = saveProfileImageBuffer(
              dl.buffer,
              latestPhoto.mimeType,
              latestPhoto.modifiedTime
            );
            fileBufferCache.set(latestPhoto.id, {
              buffer: dl.buffer,
              mimeType: latestPhoto.mimeType,
              name: latestPhoto.name,
              cachedAt: Date.now(),
            });
          }
        }
        const textFile = profileFiles.find(
          (f) =>
            f.mimeType === "application/vnd.google-apps.document" ||
            (f.mimeType && f.mimeType.startsWith("text/"))
        );
        if (textFile) {
          const txt = await readTextViaApiKey(textFile, cfg.apiKey);
          if (txt.trim()) payload.profileOverrides = parseProfileFromText(txt);
        }
      }
    }

    try {
      fs.mkdirSync(path.dirname(DRIVE_CACHE_PATH), { recursive: true });
      fs.writeFileSync(
        DRIVE_CACHE_PATH,
        JSON.stringify({ cachedAt: Date.now(), payload }, null, 2),
        "utf8"
      );
    } catch {
      // ignore read-only fs errors
    }
  } catch (err) {
    payload.error = err.message;
  }

  return payload;
}

async function syncProjectIconsToLocalDisk(projectIcons) {
  const iconsDir = path.join(ROOT_DIR, "public", "project icon");
  try {
    fs.mkdirSync(iconsDir, { recursive: true });
  } catch {
    return;
  }

  const pending = projectIcons.filter((di) => {
    if (!di || !di.id || !di.name || !/\.(png|jpe?g|webp|gif|svg)$/i.test(di.name)) return false;
    const dest = path.join(iconsDir, path.basename(di.name));
    if (!fs.existsSync(dest)) return true;
    const driveMs = Date.parse(di.modifiedTime || di.createdTime || "");
    if (!Number.isNaN(driveMs)) {
      const localMs = fs.statSync(dest).mtimeMs;
      return driveMs > localMs + 2000;
    }
    return false;
  });

  if (pending.length === 0) return;

  await Promise.all(
    pending.map(async (di) => {
      try {
        const fileData = await fetchDriveFileContent(di.id, true);
        if (fileData?.buffer?.length) {
          const dest = path.join(iconsDir, path.basename(di.name));
          writeFileIfChanged(dest, fileData.buffer);
        }
      } catch {
        // ignore single icon sync failure
      }
    })
  );
}

function readDiskFileCache(fileId) {
  const metaPath = path.join(FILE_CACHE_DIR, `${fileId}.json`);
  const binPath = path.join(FILE_CACHE_DIR, `${fileId}.bin`);
  try {
    if (!fs.existsSync(metaPath) || !fs.existsSync(binPath)) return null;
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    const buffer = fs.readFileSync(binPath);
    return { ...meta, buffer };
  } catch {
    return null;
  }
}

function writeDiskFileCache(fileId, item) {
  try {
    fs.mkdirSync(FILE_CACHE_DIR, { recursive: true });
    fs.writeFileSync(
      path.join(FILE_CACHE_DIR, `${fileId}.json`),
      JSON.stringify({ mimeType: item.mimeType, name: item.name, cachedAt: item.cachedAt })
    );
    fs.writeFileSync(path.join(FILE_CACHE_DIR, `${fileId}.bin`), item.buffer);
  } catch {
    // ignore read-only fs
  }
}

async function fetchDriveFileContent(fileId, forceRefresh = false) {
  if (!fileId) return null;
  const cached = fileBufferCache.get(fileId);
  if (!forceRefresh && cached && Date.now() - cached.cachedAt < 15 * 60 * 1000) {
    return cached;
  }

  if (!forceRefresh) {
    const disk = readDiskFileCache(fileId);
    if (disk) {
      fileBufferCache.set(fileId, disk);
      return disk;
    }
  }

  const cfg = getDriveConfig();
  if (cfg.syncUrl) {
    const sep = cfg.syncUrl.includes("?") ? "&" : "?";
    const res = await fetch(`${cfg.syncUrl}${sep}fileId=${encodeURIComponent(fileId)}`, {
      redirect: "follow",
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.error || !data.base64) return null;
    const item = {
      buffer: Buffer.from(data.base64, "base64"),
      mimeType: data.mimeType || "application/octet-stream",
      name: data.name || "file",
      cachedAt: Date.now(),
    };
    fileBufferCache.set(fileId, item);
    writeDiskFileCache(fileId, item);
    return item;
  }

  if (cfg.apiKey) {
    const metaRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType&key=${encodeURIComponent(cfg.apiKey)}`
    );
    if (!metaRes.ok) return null;
    const meta = await metaRes.json();
    const isDoc =
      meta.mimeType === "application/vnd.google-apps.document" ||
      meta.mimeType === "application/vnd.google-apps.presentation";
    const dl = await downloadFileViaApiKey(fileId, cfg.apiKey, isDoc ? "application/pdf" : "");
    if (!dl) return null;
    const item = {
      buffer: dl.buffer,
      mimeType: isDoc ? "application/pdf" : meta.mimeType || dl.mimeType,
      name: meta.name || "file",
      cachedAt: Date.now(),
    };
    fileBufferCache.set(fileId, item);
    writeDiskFileCache(fileId, item);
    return item;
  }

  return null;
}

module.exports = {
  DEFAULT_FOLDER_IDS,
  ROOT_DIR,
  fetchDriveFileContent,
  fetchDrivePayload,
  getDriveConfig,
  getWritableResumeDest,
  isDriveConfigured,
};
