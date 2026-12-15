const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT_DIR = path.resolve(__dirname, "..");
const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const CACHE_PATH = IS_SERVERLESS
  ? path.join(os.tmpdir(), ".project-cache.json")
  : path.join(ROOT_DIR, "data", ".project-cache.json");

const FRAMEWORK_RULES = [
  { label: "React", re: /\b(react|react-dom|reactjs)\b/i },
  { label: "Next.js", re: /\b(next\.js|nextjs|__next)\b/i },
  { label: "Node.js", re: /\b(node\.js|nodejs|express)\b/i },
  { label: "Tailwind CSS", re: /\b(tailwindcss|tailwind)\b/i },
  { label: "Bootstrap", re: /\bbootstrap\b/i },
  { label: "Django", re: /\bdjango\b/i },
  { label: "Flask", re: /\bflask\b/i },
  { label: "FastAPI", re: /\bfastapi\b/i },
  { label: "Streamlit", re: /\bstreamlit\b/i },
  { label: "PyTorch", re: /\b(pytorch|torch)\b/i },
  { label: "TensorFlow", re: /\b(tensorflow|keras)\b/i },
  { label: "Machine Learning", re: /\b(scikit-learn|sklearn|machine learning|xgboost|random forest)\b/i },
  { label: "Computer Vision", re: /\b(opencv|cv2|yolo|computer vision|cnn)\b/i },
  { label: "Data Analysis", re: /\b(pandas|numpy|matplotlib|seaborn|data analysis)\b/i },
  { label: "MySQL", re: /\bmysql\b/i },
  { label: "PostgreSQL", re: /\b(postgres|postgresql)\b/i },
  { label: "MongoDB", re: /\b(mongodb|mongoose)\b/i },
  { label: "Docker", re: /\bdocker\b/i },
  { label: "Android", re: /\b(android|apk|jetpack)\b/i },
  { label: "Kotlin", re: /\bkotlin\b/i },
  { label: "Python", re: /\bpython\b/i },
  { label: "JavaScript", re: /\bjavascript\b/i },
  { label: "TypeScript", re: /\btypescript\b/i },
  { label: "HTML", re: /\bhtml5?\b/i },
  { label: "CSS", re: /\bcss3?\b/i },
];

function readCache() {
  try {
    if (!fs.existsSync(CACHE_PATH)) return {};
    return JSON.parse(fs.readFileSync(CACHE_PATH, "utf8"));
  } catch {
    return {};
  }
}

function writeCache(cache) {
  try {
    fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
    fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2), "utf8");
  } catch {
    // ignore read-only fs
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function extractFrameworks(text, baseTech = []) {
  const seen = new Set(baseTech.map((t) => t.toLowerCase()));
  const out = [...baseTech];
  for (const rule of FRAMEWORK_RULES) {
    if (!seen.has(rule.label.toLowerCase()) && rule.re.test(text)) {
      seen.add(rule.label.toLowerCase());
      out.push(rule.label);
    }
  }
  return out.slice(0, 12);
}

function cleanMarkdownSummary(md) {
  const lines = String(md || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !l.startsWith("![") && !l.startsWith("[![") && !l.startsWith("```") && !l.startsWith("---"));
  const text = lines
    .join(" ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, 280);
}

function formatMonthYear(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

async function inspectGithubRepo(url) {
  const m = String(url || "").match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i);
  if (!m) return null;
  const owner = m[1];
  const repo = m[2].replace(/\.git$/i, "");
  const headers = { "User-Agent": "Gopalaswamy-Portfolio-Bot", Accept: "application/vnd.github+json" };

  try {
    const [repoRes, langRes, readmeRes] = await Promise.all([
      fetchWithTimeout(`https://api.github.com/repos/${owner}/${repo}`, { headers }),
      fetchWithTimeout(`https://api.github.com/repos/${owner}/${repo}/languages`, { headers }),
      fetchWithTimeout(`https://api.github.com/repos/${owner}/${repo}/readme`, {
        headers: { ...headers, Accept: "application/vnd.github.raw" },
      }),
    ]);

    const repoData = repoRes.ok ? await repoRes.json() : {};
    const langData = langRes.ok ? await langRes.json() : {};
    const readmeText = readmeRes.ok ? await readmeRes.text() : "";

    const langs = Object.keys(langData || {});
    const tech = extractFrameworks(`${langs.join(" ")}\n${repoData.description || ""}\n${readmeText.slice(0, 4000)}`, langs);
    const summary =
      (repoData.description && repoData.description.trim()) ||
      cleanMarkdownSummary(readmeText) ||
      `Open-source project hosted on GitHub (${owner}/${repo}).`;

    return {
      summary,
      tech,
      timeline: formatMonthYear(repoData.created_at || repoData.pushed_at),
      rawContext: `${repoData.description || ""}\n${readmeText.slice(0, 2500)}`,
    };
  } catch {
    return null;
  }
}

function parseIpynbJson(rawJson, fallbackName = "Google Colab Notebook") {
  try {
    const nb = JSON.parse(rawJson);
    const cells = Array.isArray(nb.cells) ? nb.cells : [];
    const mdLines = [];
    const codeLines = [];
    for (const c of cells) {
      const src = Array.isArray(c.source) ? c.source.join("") : String(c.source || "");
      if (c.cell_type === "markdown") mdLines.push(src);
      else if (c.cell_type === "code") codeLines.push(src);
    }
    const mdClean = cleanMarkdownSummary(mdLines.join("\n"));
    const codeSample = codeLines.join("\n").slice(0, 5000);
    const tech = extractFrameworks(`python ${mdLines.join(" ")}\n${codeSample}`, ["Python", "Google Colab"]);
    return {
      summary: mdClean || `Machine learning and Python notebook implemented in Google Colab (${fallbackName}).`,
      tech,
      rawContext: `${mdLines.join("\n").slice(0, 1500)}\n${codeSample.slice(0, 1500)}`,
    };
  } catch {
    return null;
  }
}

async function inspectColabOrDrive(url, project) {
  // Prefer metadata extracted directly by Google Apps Script (works for private Drive items too)
  const linked = project.linkedDriveMeta;
  if (linked) {
    if (linked.ipynbJson) {
      const parsed = parseIpynbJson(linked.ipynbJson, linked.name || project.title);
      if (parsed) return parsed;
    }
    const extList = (linked.fileNames || []).join(" ");
    const combined = `${linked.name || ""} ${linked.description || ""} ${linked.readmeText || ""} ${extList}`;
    const baseTech = [];
    if (/\.apk\b/i.test(extList) || /\.apk$/i.test(linked.name || "")) {
      baseTech.push("Android", "Mobile App");
    }
    if (/\.ipynb\b/i.test(extList) || /colab/i.test(url)) {
      baseTech.push("Python", "Google Colab");
    }
    const tech = extractFrameworks(combined, baseTech);
    const summary =
      cleanMarkdownSummary(linked.readmeText) ||
      linked.description ||
      (baseTech.includes("Android")
        ? `Android application package (${linked.name || project.title}) shared via Google Drive.`
        : `Project resources (${linked.name || project.title}) hosted on Google Drive.`);
    return { summary, tech, rawContext: combined };
  }

  // Fallback for public Colab notebooks
  const colabMatch = String(url || "").match(/colab\.research\.google\.com\/drive\/([^/?#]+)/i);
  if (colabMatch) {
    try {
      const dlUrl = `https://drive.google.com/uc?export=download&id=${encodeURIComponent(colabMatch[1])}`;
      const res = await fetchWithTimeout(dlUrl, { redirect: "follow" });
      if (res.ok) {
        const text = await res.text();
        if (text.trim().startsWith("{")) {
          const parsed = parseIpynbJson(text, project.title);
          if (parsed) return parsed;
        }
      }
    } catch {
      // ignore private Colab download failure
    }
    return {
      summary: `${project.title} implemented and shared as an interactive Google Colab notebook.`,
      tech: ["Python", "Google Colab", "Machine Learning"],
      rawContext: "",
    };
  }

  if (/drive\.google\.com/i.test(url)) {
    const isApk = /\bapk\b/i.test(`${project.title} ${project.summary}`);
    return {
      summary: isApk
        ? `${project.title} Android application build shared via Google Drive.`
        : `${project.title} project files and build shared via Google Drive.`,
      tech: isApk ? ["Android", "Kotlin", "Mobile App"] : ["Google Drive"],
      rawContext: "",
    };
  }

  return null;
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ");
}

async function inspectWebPage(url) {
  try {
    const res = await fetchWithTimeout(url, {
      redirect: "follow",
      headers: { "User-Agent": "Mozilla/5.0 (compatible; PortfolioSync/1.0)" },
    });
    if (!res.ok) return null;
    const html = await res.text();

    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const metaDesc =
      html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i) ||
      html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);

    // If the live Vercel site links to its GitHub repo, inspect that repo too!
    const ghLink = html.match(/https?:\/\/github\.com\/[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+/);
    let ghInfo = null;
    if (ghLink) {
      ghInfo = await inspectGithubRepo(ghLink[0]);
    }

    const strippedBody = decodeHtmlEntities(
      html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    ).slice(0, 2000);

    const pageTitle = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : "";
    const desc = metaDesc ? decodeHtmlEntities(metaDesc[1].trim()) : "";
    const summary =
      desc ||
      ghInfo?.summary ||
      (strippedBody.length > 40 ? strippedBody.slice(0, 240) : "") ||
      `Live deployed web application${pageTitle ? ` (${pageTitle})` : ""}.`;

    const tech = extractFrameworks(
      `${html.slice(0, 12000)}\n${ghInfo?.rawContext || ""}`,
      ghInfo?.tech || ["HTML", "CSS", "JavaScript"]
    );

    return { summary, tech, timeline: ghInfo?.timeline || "", rawContext: `${pageTitle}\n${desc}\n${strippedBody}` };
  } catch {
    return null;
  }
}

async function summarizeWithLlmIfConfigured(projectTitle, rawContext, fallbackInfo) {
  const apiKey = process.env.OPENROUTER_API_KEY || process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY;
  if (!apiKey || !rawContext || rawContext.trim().length < 25) {
    return fallbackInfo;
  }

  const prompt = [
    `Project title: ${projectTitle}`,
    `Context from live link:\n${rawContext.slice(0, 2800)}`,
    `Return strict JSON only: {"summary":"1-2 concise sentences describing what the project does","tech":["Skill1","Skill2"]}`,
  ].join("\n\n");

  try {
    let content = "";
    if (process.env.GEMINI_API_KEY) {
      const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 250 },
          }),
        },
        6000
      );
      if (res.ok) {
        const data = await res.json();
        content = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
      }
    } else if (process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY) {
      const isOr = Boolean(process.env.OPENROUTER_API_KEY);
      const endpoint = isOr
        ? "https://openrouter.ai/api/v1/chat/completions"
        : `${(process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "")}/chat/completions`;
      const model = isOr
        ? process.env.OPENROUTER_MODEL || "mistralai/mistral-7b-instruct:free"
        : process.env.OPENAI_MODEL || "gpt-4o-mini";
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${isOr ? process.env.OPENROUTER_API_KEY : process.env.OPENAI_API_KEY}`,
          },
          body: JSON.stringify({
            model,
            messages: [{ role: "user", content: prompt }],
            temperature: 0.2,
            max_tokens: 250,
          }),
        },
        6000
      );
      if (res.ok) {
        const data = await res.json();
        content = data?.choices?.[0]?.message?.content || "";
      }
    }

    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        summary: typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : fallbackInfo.summary,
        tech: Array.isArray(parsed.tech) && parsed.tech.length ? parsed.tech.slice(0, 12) : fallbackInfo.tech,
        timeline: fallbackInfo.timeline || "",
      };
    }
  } catch {
    // fallback cleanly
  }
  return fallbackInfo;
}

async function enrichProject(project) {
  if (!project || !project.liveUrl) return project;
  const needsSummary = !project.summary || project.summary === "Synced from Google Drive." || project.summary === project.liveUrl;
  const needsTech = !Array.isArray(project.tech) || project.tech.length === 0;
  if (!needsSummary && !needsTech) return project;

  const cache = readCache();
  const cacheKey = `${project.id || project.title}::${project.liveUrl}::${project.modifiedTime || ""}`;
  if (cache[cacheKey]) {
    const c = cache[cacheKey];
    return {
      ...project,
      summary: needsSummary ? c.summary || project.summary : project.summary,
      tech: needsTech ? c.tech || project.tech : project.tech,
      timeline: project.timeline && project.timeline !== "Recent" ? project.timeline : (c.timeline || project.timeline),
    };
  }

  let info = null;
  const url = project.liveUrl.trim();
  if (/github\.com\//i.test(url)) {
    info = await inspectGithubRepo(url);
  } else if (/colab\.research\.google\.com|drive\.google\.com/i.test(url)) {
    info = await inspectColabOrDrive(url, project);
  } else if (/^https?:\/\//i.test(url)) {
    info = await inspectWebPage(url);
  }

  if (!info) return project;
  const finalInfo = await summarizeWithLlmIfConfigured(project.title, info.rawContext, info);

  cache[cacheKey] = {
    summary: finalInfo.summary,
    tech: finalInfo.tech,
    timeline: finalInfo.timeline || "",
    cachedAt: Date.now(),
  };
  writeCache(cache);

  return {
    ...project,
    summary: needsSummary ? finalInfo.summary || project.summary : project.summary,
    tech: needsTech ? finalInfo.tech || [] : project.tech,
    timeline: project.timeline && project.timeline !== "Recent" ? project.timeline : (finalInfo.timeline || project.timeline),
  };
}

async function enrichDriveProjects(projects = []) {
  return Promise.all(projects.map((pr) => enrichProject(pr)));
}

module.exports = {
  enrichDriveProjects,
  enrichProject,
};
