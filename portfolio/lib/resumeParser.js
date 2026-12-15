const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { fetchDrivePayload, getWritableResumeDest } = require("./driveSync");
const { enrichDriveProjects } = require("./projectEnricher");
const { extractPdfTextFallback } = require("./pdfTextFallback");

const ROOT_DIR = path.resolve(__dirname, "..");
const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const DATA_PATH = path.join(ROOT_DIR, "data", "portfolio.json");
const CACHE_PATH = IS_SERVERLESS
  ? path.join(os.tmpdir(), ".resume-cache.json")
  : path.join(ROOT_DIR, "data", ".resume-cache.json");
const EXTRACTOR_SCRIPT = path.join(__dirname, "extract_pdf.py");

function runPdfExtractor(absPdfPath) {
  return new Promise((resolve) => {
    const pythonCmd = process.env.PYTHON_BIN || "python";
    execFile(
      pythonCmd,
      [EXTRACTOR_SCRIPT, absPdfPath],
      { timeout: 15000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (!err && stdout) {
          try {
            const parsed = JSON.parse(stdout);
            if (parsed.text) {
              resolve(parsed);
              return;
            }
          } catch {
            // fall through to JS fallback
          }
        }
        try {
          const buf = fs.readFileSync(absPdfPath);
          resolve(extractPdfTextFallback(buf));
        } catch (readErr) {
          resolve({ pages: 0, text: "", error: readErr.message });
        }
      }
    );
  });
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function getFileMeta(absPath) {
  if (!fs.existsSync(absPath)) {
    return { exists: false, mtimeMs: 0, size: 0, updatedAt: null };
  }
  const stat = fs.statSync(absPath);
  return {
    exists: true,
    mtimeMs: Math.floor(stat.mtimeMs),
    size: stat.size,
    updatedAt: stat.mtime.toISOString(),
  };
}

function normalizeCertsFromBase(baseCerts = []) {
  return baseCerts.map((c) => {
    const fileName = c.filename || `${c.title}.jpg`;
    return {
      id: `local-${fileName}`,
      title: c.title || fileName.replace(/\.[^/.]+$/, ""),
      filename: fileName,
      mimeType: fileName.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg",
      imageUrl: `certificates/${encodeURIComponent(fileName).replace(/%20/g, " ").replace(/%27/g, "'")}`,
      source: "local",
    };
  });
}

function normalizeKey(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function sortCertsAlphabetically(certs) {
  return [...certs].sort((a, b) =>
    String(a.title || a.filename || "").localeCompare(
      String(b.title || b.filename || ""),
      undefined,
      { sensitivity: "base" }
    )
  );
}

function mergeCertificates(baseCerts, driveCerts, useDriveAsPrimary) {
  const localNormalized = normalizeCertsFromBase(baseCerts);
  if (!useDriveAsPrimary) return sortCertsAlphabetically(localNormalized);
  if (!Array.isArray(driveCerts)) return sortCertsAlphabetically(localNormalized);

  const localByKey = new Map();
  for (const lc of localNormalized) {
    localByKey.set(normalizeKey(lc.title), lc);
  }

  // When Drive is active, Drive folder is the source of truth (add/rename/delete reflects immediately)
  const merged = driveCerts.map((dc) => {
    const match = localByKey.get(normalizeKey(dc.title));
    return {
      ...dc,
      title: match?.title || dc.title,
      localFallbackUrl: match?.imageUrl || "",
    };
  });
  return sortCertsAlphabetically(merged);
}

async function syncResumeDocument(basePortfolio) {
  const cache = readJsonSafe(CACHE_PATH, { files: {} });
  const resumeRel = (basePortfolio.resume && basePortfolio.resume.resumeFile) || "GOPALASWAMY.pdf";
  const tmpResume = getWritableResumeDest();
  const absPath =
    IS_SERVERLESS && fs.existsSync(tmpResume)
      ? tmpResume
      : path.join(ROOT_DIR, "public", resumeRel);

  const meta = getFileMeta(absPath);
  if (!meta.exists) {
    return { exists: false, rel: resumeRel, pages: 0, text: "", updatedAt: null };
  }

  const cached = cache.files?.resume;
  if (!cached || cached.mtimeMs !== meta.mtimeMs || cached.size !== meta.size || !cached.text) {
    const extracted = await runPdfExtractor(absPath);
    cache.files = cache.files || {};
    cache.files.resume = {
      mtimeMs: meta.mtimeMs,
      size: meta.size,
      updatedAt: meta.updatedAt,
      pages: extracted.pages || 0,
      text: extracted.text || "",
    };
    try {
      fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
      fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), "utf8");
    } catch {
      // ignore read-only fs
    }
  }

  return {
    ...meta,
    rel: resumeRel,
    pages: cache.files.resume.pages,
    text: cache.files.resume.text,
  };
}

function resolveProjectIcon(project, localIcons, driveIcons = []) {
  const wantedNames = [project.iconName, project.title, project.icon ? path.basename(project.icon) : ""].filter(Boolean);
  for (const wanted of wantedNames) {
    const cleanWanted = normalizeKey(String(wanted).replace(/\.[^/.]+$/, ""));
    if (!cleanWanted) continue;

    // 1. Serve from local project icon/ whenever synced locally (instant 1ms load!)
    for (const file of localIcons) {
      const base = file.replace(/\.[^/.]+$/, "");
      const cleanFile = normalizeKey(base);
      if (cleanFile === cleanWanted || cleanWanted.includes(cleanFile) || cleanFile.includes(cleanWanted)) {
        return `project icon/${file}`;
      }
    }

    // 2. Fallback to Drive /api/drive-file (e.g., on serverless read-only environments)
    for (const di of driveIcons) {
      const cleanDrive = normalizeKey(String(di.name || "").replace(/\.[^/.]+$/, ""));
      if (cleanDrive === cleanWanted || cleanWanted.includes(cleanDrive) || cleanDrive.includes(cleanWanted)) {
        const ver = encodeURIComponent(di.modifiedTime || di.createdTime || "");
        return `/api/drive-file?id=${encodeURIComponent(di.id)}${ver ? `&v=${ver}` : ""}`;
      }
    }
  }
  if (project.icon && fs.existsSync(path.join(ROOT_DIR, "public", project.icon))) {
    return project.icon;
  }
  return project.icon || "";
}

function listLocalProjectIcons() {
  const dir = path.join(ROOT_DIR, "public", "project icon");
  try {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((f) => /\.(png|jpe?g|webp|gif|svg)$/i.test(f));
  } catch {
    return [];
  }
}

const TOOL_SKILLS_RE = /^(vs code|visual studio|github|git|android studio|cisco packet tracer|packet tracer|streamlit|docker|kubernetes|postman|figma|vercel|netlify|firebase|supabase|google colab|colab|google drive|jupyter|linux|aws|gcp|azure|power bi|tableau|gradle|maven|npm|vite|render|railway)$/i;
const DB_SKILLS_RE = /^(mysql|postgresql|postgres|mongodb|mongoose|sqlite|redis|dynamodb|mariadb|oracle|sql server|firestore|firebase realtime database|cassandra)$/i;
const LANG_SKILLS_RE = /^(c|c\+\+|c#|f#|go|golang|rust|php|ruby|swift|dart|r|python|java|javascript|typescript|kotlin|xml|sql|html|css|html\/css|scss|sass|bootstrap|tailwind|tailwind css|react|react native|next\.js|nextjs|vue|angular|svelte|node\.js|nodejs|express|django|flask|fastapi|spring|spring boot|flutter|hadoop|uml|artificial intelligence|machine learning|deep learning|pytorch|tensorflow|keras|graphql)$/i;

function normalizeSkillKey(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, " ")
    .trim();
}

function classifySkillBucket(skillName) {
  const s = String(skillName || "").trim();
  if (DB_SKILLS_RE.test(s)) return "databases";
  if (TOOL_SKILLS_RE.test(s)) return "tools";
  if (LANG_SKILLS_RE.test(s)) return "languages";
  return "subjects";
}

function mergeAutoLearnedSkills(baseSkills = {}, projects = [], extraDriveSkills = []) {
  const out = {
    languages: [...(baseSkills.languages || [])],
    tools: [...(baseSkills.tools || [])],
    databases: [...(baseSkills.databases || [])],
    subjects: [...(baseSkills.subjects || [])],
  };

  const seen = new Set();
  for (const list of Object.values(out)) {
    for (const item of list) seen.add(normalizeSkillKey(item));
  }
  // Treat HTML and CSS as covered if HTML/CSS is already present
  if (seen.has("html/css") || seen.has("html css")) {
    seen.add("html");
    seen.add("css");
  }

  const candidates = [];
  for (const pr of projects) {
    for (const t of pr.tech || []) candidates.push(t);
  }
  for (const s of extraDriveSkills || []) candidates.push(s);

  for (const raw of candidates) {
    const clean = String(raw || "").trim();
    const key = normalizeSkillKey(clean);
    if (!clean || !key || seen.has(key)) continue;
    seen.add(key);
    const bucket = classifySkillBucket(clean);
    out[bucket].push(clean);
  }
  return out;
}

function mergeProjects(baseProjects = [], driveProjects = [], useDriveAsPrimary = false, driveIcons = []) {
  const localIcons = listLocalProjectIcons();
  const baseWithIcons = baseProjects.map((bp) => ({
    ...bp,
    icon: resolveProjectIcon(bp, localIcons, driveIcons),
  }));

  if (!useDriveAsPrimary || !Array.isArray(driveProjects) || driveProjects.length === 0) {
    return baseWithIcons;
  }

  const byKey = new Map();
  for (const bp of baseWithIcons) {
    byKey.set(normalizeKey(bp.title), bp);
  }

  const merged = [];
  const seen = new Set();
  for (const dp of driveProjects) {
    const k = normalizeKey(dp.title);
    if (!k) continue;
    seen.add(k);
    const match = byKey.get(k);
    const combined = {
      ...(match || {}),
      ...dp,
      tech: dp.tech?.length ? dp.tech : (match?.tech || []),
    };
    combined.icon = resolveProjectIcon(combined, localIcons, driveIcons);
    merged.push(combined);
  }
  for (const bp of baseWithIcons) {
    const k = normalizeKey(bp.title);
    if (!seen.has(k)) merged.push(bp);
  }
  return merged;
}

const SECTION_HEADINGS = [
  { key: "education", re: /^education$/i },
  { key: "projects", re: /^projects?$/i },
  { key: "certifications", re: /^certifications?$/i },
  { key: "volunteering", re: /^volunteering$/i },
  { key: "workshops", re: /^(conferences and workshops|workshops?|hackathons?)$/i },
  { key: "skills", re: /^(skills?|technical skills?)$/i },
  { key: "languages", re: /^languages?$/i },
  { key: "links", re: /^links?$/i },
];

function parseResumeSections(resumeText) {
  const sections = {
    education: [],
    projects: [],
    certifications: [],
    volunteering: [],
    workshops: [],
    skills: [],
    languages: [],
    projectsList: [],
  };
  if (!resumeText) return sections;

  let current = null;
  const lines = String(resumeText).split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^\[Page \d+\]$/.test(line) || /^\d+\s*\/\s*\d+$/.test(line)) continue;
    const heading = SECTION_HEADINGS.find((h) => h.re.test(line));
    if (heading) {
      current = heading.key;
      continue;
    }
    if (current && sections[current]) {
      sections[current].push(line);
    }
  }

  // Parse individual project blocks from the resume's Projects section
  let activeProj = null;
  for (const line of sections.projects) {
    if (/\|/.test(line)) {
      if (activeProj) sections.projectsList.push(activeProj);
      const parts = line.split("|").map((x) => x.trim());
      const title = parts[0] || "";
      const rest = parts.slice(1).join(" ").replace(/^Link\s*/i, "").trim();
      activeProj = { title, timeline: rest || "Resume", details: [] };
    } else if (activeProj) {
      activeProj.details.push(line);
    }
  }
  if (activeProj) sections.projectsList.push(activeProj);

  return sections;
}

/**
 * Loads portfolio.json merged with live Google Drive items & synced resume text.
 */
async function getLiveSnapshot(forceDriveRefresh = false) {
  const portfolioStat = getFileMeta(DATA_PATH);
  const basePortfolio = readJsonSafe(DATA_PATH, {});
  const drive = await fetchDrivePayload(forceDriveRefresh);

  const useDriveAsPrimary = drive.configured && !drive.error;
  const certificates = mergeCertificates(
    basePortfolio.certificates || [],
    drive.certificates,
    useDriveAsPrimary
  );

  const po = drive.profileOverrides || {};
  const mergedLinks = {
    ...(basePortfolio.profile?.links || {}),
    ...(po.linkedin ? { linkedin: po.linkedin } : {}),
    ...(po.github ? { github: po.github } : {}),
    ...(po.leetcode ? { leetcode: po.leetcode } : {}),
    ...(po.codechef ? { codechef: po.codechef } : {}),
    ...(po.hackerrank ? { hackerrank: po.hackerrank } : {}),
  };

  const rawDriveProjects = useDriveAsPrimary && Array.isArray(drive.projects)
    ? await enrichDriveProjects(drive.projects)
    : [];

  const projects = mergeProjects(
    basePortfolio.projects || [],
    rawDriveProjects,
    useDriveAsPrimary,
    drive.projectIcons || []
  );

  const mergedSkills = mergeAutoLearnedSkills(
    basePortfolio.skills || {},
    projects,
    drive.extraSkills || []
  );

  const resumeVersion = encodeURIComponent(drive.resumeModifiedTime || "");
  const liveResumeUrl = useDriveAsPrimary && (drive.resumeFileId || drive.resumeDriveUrl)
    ? `/api/resume${resumeVersion ? `?v=${resumeVersion}` : ""}`
    : `${basePortfolio.resume?.resumeFile || "GOPALASWAMY.pdf"}?v=20261209`;

  const mergedPortfolio = {
    ...basePortfolio,
    profile: {
      ...(basePortfolio.profile || {}),
      ...(po.name ? { name: po.name } : {}),
      ...(po.tagline ? { tagline: po.tagline } : {}),
      ...(po.email ? { email: po.email } : {}),
      links: mergedLinks,
      photo: drive.profilePhotoUrl || basePortfolio.profile?.photo || "image/IMG_20251222_140324.png",
    },
    projects,
    skills: mergedSkills,
    certificates,
    resume: {
      ...(basePortfolio.resume || {}),
      resumeUrl: liveResumeUrl,
      resumeFileName: drive.resumeFileName || basePortfolio.resume?.resumeFile || "GOPALASWAMY.pdf",
      resumeDriveUrl: drive.resumeDriveUrl || basePortfolio.resume?.resumeDriveUrl || "",
      resumeFileId: drive.resumeFileId || "",
      resumeModifiedTime: drive.resumeModifiedTime || "",
    },
  };

  const resumeDoc = await syncResumeDocument(basePortfolio);
  if (drive.resumeText && (!resumeDoc.text || drive.resumeText.length > resumeDoc.text.length)) {
    resumeDoc.text = drive.resumeText;
  }
  const resumeSections = parseResumeSections(resumeDoc.text);

  return {
    portfolio: mergedPortfolio,
    portfolioUpdatedAt: portfolioStat.updatedAt,
    drive,
    docs: { resume: resumeDoc },
    resumeSections,
    syncedAt: new Date().toISOString(),
  };
}

module.exports = {
  DATA_PATH,
  ROOT_DIR,
  getLiveSnapshot,
};
