const { getLiveSnapshot } = require("./resumeParser");

const STOPWORDS = new Set([
  "what", "when", "where", "which", "who", "whom", "whose", "why", "how",
  "tell", "about", "with", "from", "this", "that", "these", "those", "have",
  "has", "had", "does", "did", "can", "could", "will", "would", "should",
  "are", "was", "were", "been", "being", "your", "yours", "his", "her",
  "the", "and", "for", "not", "but", "you", "they", "them", "give", "list",
  "show", "explain", "know", "please", "any", "all", "more", "some", "into",
]);

function outOfScopeReply(profile) {
  const email = profile?.email || "gm5840@srmist.edu.in";
  return `That's an interesting question! 😊 I'm Dexter AI, Gopalaswamy's personal AI assistant, so I specialize in his projects, certificates, skills, and resume. For more details or other inquiries, please contact: 📧 ${email}`;
}

function detectAiMode() {
  if (process.env.OPENROUTER_API_KEY) return "openrouter";
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.OPENAI_API_KEY) return "openai";
  return "local-sync";
}

function buildKnowledgeContext(snapshot) {
  const { portfolio, docs } = snapshot;
  const compactPortfolio = JSON.stringify(
    {
      profile: portfolio.profile,
      education: portfolio.education,
      projects: portfolio.projects,
      skills: portfolio.skills,
      certificates: (portfolio.certificates || []).map((c) => c.title),
      resume: portfolio.resume,
    },
    null,
    2
  );
  const resumeText = (docs.resume && docs.resume.text) || "";

  return [
    "=== LIVE PORTFOLIO JSON (SYNCED WITH GOOGLE DRIVE) ===",
    compactPortfolio,
    "",
    "=== LIVE RESUME PDF TEXT (AUTO-SYNCED FROM GOOGLE DRIVE) ===",
    resumeText.slice(0, 9000),
  ].join("\n");
}

function buildSystemPrompt(snapshot) {
  const profile = snapshot.portfolio.profile || {};
  const email = profile.email || "gm5840@srmist.edu.in";
  return [
    "You are Dexter AI, Gopalaswamy's personal AI assistant for Mylangam Gopalaswamy.",
    "Your knowledge is automatically synchronized with his live portfolio website, Google Drive certificates/profile/resume folders, and latest uploaded Resume PDF.",
    "Rules:",
    "1. Answer questions accurately, warmly, and concisely using ONLY the live portfolio and live resume context below.",
    "2. Whenever certificates, resume details, education, CGPA, skills, or projects are updated in Google Drive, reflect the exact latest details from the live context below.",
    "3. When explaining skills, group them clearly into languages, tools/platforms, databases, and subjects.",
    `4. For anything outside Gopalaswamy's portfolio, resume, projects, skills, or certificates, reply exactly: "That's an interesting question! 😊 I'm Dexter AI, Gopalaswamy's personal AI assistant, so I specialize in his projects, certificates, skills, and resume. For more details or other inquiries, please contact: 📧 ${email}"`,
    "",
    buildKnowledgeContext(snapshot),
  ].join("\n");
}

async function callOpenRouter(systemPrompt, message, history) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  const model = process.env.OPENROUTER_MODEL || "mistralai/mistral-7b-instruct:free";
  const messages = [{ role: "system", content: systemPrompt }];
  for (const turn of history.slice(-8)) {
    if (!turn || !turn.content) continue;
    messages.push({
      role: turn.role === "assistant" ? "assistant" : "user",
      content: String(turn.content),
    });
  }
  messages.push({ role: "user", content: message });

  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "https://gopalaswamy-portfolio.vercel.app",
      "X-Title": "Dexter AI — Gopalaswamy's Personal AI Assistant",
    },
    body: JSON.stringify({ model, messages, max_tokens: 450, temperature: 0.4 }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenRouter API ${res.status}: ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  const reply = data?.choices?.[0]?.message?.content?.trim();
  if (!reply) throw new Error("Empty OpenRouter response");
  return reply;
}

async function callGemini(systemPrompt, message, history) {
  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const contents = [];
  for (const turn of history.slice(-8)) {
    if (!turn || !turn.content) continue;
    contents.push({
      role: turn.role === "assistant" ? "model" : "user",
      parts: [{ text: String(turn.content) }],
    });
  }
  contents.push({ role: "user", parts: [{ text: message }] });

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature: 0.3, maxOutputTokens: 550 },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API ${res.status}: ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text).join("").trim();
  if (!reply) throw new Error("Empty Gemini response");
  return reply;
}

async function callOpenAI(systemPrompt, message, history) {
  const apiKey = process.env.OPENAI_API_KEY;
  const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";

  const messages = [{ role: "system", content: systemPrompt }];
  for (const turn of history.slice(-8)) {
    if (!turn || !turn.content) continue;
    messages.push({
      role: turn.role === "assistant" ? "assistant" : "user",
      content: String(turn.content),
    });
  }
  messages.push({ role: "user", content: message });

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, messages, temperature: 0.3, max_tokens: 550 }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenAI API ${res.status}: ${errText.slice(0, 200)}`);
  }
  const data = await res.json();
  const reply = data?.choices?.[0]?.message?.content?.trim();
  if (!reply) throw new Error("Empty OpenAI response");
  return reply;
}

function extractCgpaFromResume(resumeText, education) {
  const m = String(resumeText || "").match(/\bCGPA\s*[-:]\s*([0-9]+(?:\.[0-9]+)?(?:\s*\/\s*10)?)/i);
  if (m) return m[1].trim();
  return education?.[0]?.score || "8.26/10";
}

function getCombinedProjects(snapshot) {
  const portfolioProjects = snapshot.portfolio?.projects || [];
  const resumeProjects = snapshot.resumeSections?.projectsList || [];
  const seen = new Set(
    portfolioProjects.map((pr) =>
      String(pr.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    )
  );
  // Avoid duplicating existing portfolio items that have slightly different resume titles
  const aliasMap = [
    ["ai notes app", "ai smartnotes"],
    ["crop yield prediction", "crop yield prediction using weather parameters"],
  ];
  for (const [a, b] of aliasMap) {
    if (seen.has(a)) seen.add(b);
    if (seen.has(b)) seen.add(a);
  }

  const extraFromResume = [];
  for (const rp of resumeProjects) {
    const key = String(rp.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    extraFromResume.push({
      title: rp.title,
      timeline: rp.timeline || "Resume",
      summary: rp.details.join(" ").slice(0, 360),
      tech: [],
      liveUrl: "",
      source: "resume-pdf",
    });
  }
  return [...portfolioProjects, ...extraFromResume];
}

function answerLocally(snapshot, message) {
  const q = message.toLowerCase().trim();
  const p = snapshot.portfolio;
  const profile = p.profile || {};
  const projects = getCombinedProjects(snapshot);
  const certificates = p.certificates || [];
  const skills = p.skills || {};
  const education = p.education || [];
  const resumeText = (snapshot.docs?.resume && snapshot.docs.resume.text) || "";
  const resumeSections = snapshot.resumeSections || {};
  const resumeUrl = p.resume?.resumeUrl || "GOPALASWAMY.pdf";
  const resumeName = p.resume?.resumeFileName || "GOPALASWAMY.pdf";

  // Greeting / intro (do not hijack "tell me about <project/skill/cert>")
  if (
    /^\s*(hi|hello|hey|good morning|good evening)\b/.test(q) ||
    /\b(who is|who he is|who's|introduce|tell me about (yourself|gopalaswamy|him|mylangam)|about gopalaswamy|about him|about mylangam|what does he do)\b/.test(q)
  ) {
    const cgpa = extractCgpaFromResume(resumeText, education);
    return [
      `Hi! I'm <strong>Dexter AI</strong> 👾 — Gopalaswamy's personal AI assistant.`,
      `• <strong>Focus:</strong> ${profile.tagline || "SRMIST '28 – Builds AI & ML Systems"}`,
      `• <strong>Education:</strong> B.Tech CSE at SRM IST, Ramapuram (2028) — CGPA ${cgpa}`,
      `• <strong>Projects:</strong> ${projects.length} featured (${projects.map((pr) => pr.title).join(", ")})`,
      `• <strong>Certificates:</strong> ${certificates.length} synced certificates`,
      `Ask me about his projects, certificates, skills, or latest resume!`,
    ].join("<br>");
  }

  // Contact / links
  if (/\b(contact|email|mail|reach|linkedin|github|leetcode|codechef|hackerrank)\b/.test(q)) {
    const links = profile.links || {};
    return [
      `You can connect with <strong>${profile.name || "Mylangam Gopalaswamy"}</strong>:`,
      `• Email: ${profile.email || "gm5840@srmist.edu.in"}`,
      links.linkedin ? `• LinkedIn: ${links.linkedin}` : "",
      links.github ? `• GitHub: ${links.github}` : "",
      links.leetcode ? `• LeetCode: ${links.leetcode}` : "",
      links.codechef ? `• CodeChef: ${links.codechef}` : "",
      links.hackerrank ? `• HackerRank: ${links.hackerrank}` : "",
    ]
      .filter(Boolean)
      .join("<br>");
  }

  // Certificates (live synced list from Google Drive + live Resume Certifications section)
  if (/\b(certificate|certificates|certification|certifications|credential|credentials|badge)\b/.test(q)) {
    const titles = certificates.map((c) => c.title);
    const terms = q.split(/\W+/).filter((w) => w.length > 2 && !STOPWORDS.has(w));
    const matched = certificates.filter((c) =>
      terms.some((t) => c.title.toLowerCase().includes(t))
    );
    if (matched.length > 0 && matched.length < certificates.length) {
      return `🏅 Matching certificates (${matched.length} of ${certificates.length} total): <strong>${matched.map((c) => c.title).join(", ")}</strong>. Open the <strong>Certificates</strong> tab to view them!`;
    }
    const resumeCertLines = (resumeSections.certifications || []).slice(0, 8);
    return [
      `🏅 Gopalaswamy currently has <strong>${certificates.length}</strong> certificates synced from Google Drive: ${titles.join(", ")}.`,
      resumeCertLines.length ? `• Resume Certifications: ${resumeCertLines.join(" | ")}` : "",
      `Click <strong>Certificates</strong> on the portfolio to preview or download any certificate!`,
    ]
      .filter(Boolean)
      .join("<br>");
  }

  // Resume / education / CGPA (live synced)
  if (/\b(resume|cv|pdf|download|education|qualification|cgpa|graduation|college|school)\b/.test(q)) {
    const cgpa = extractCgpaFromResume(resumeText, education);
    const eduLines = (resumeSections.education || []).slice(0, 4);
    const resumeSnippet = resumeText.replace(/\s+/g, " ").trim().slice(0, 260);
    const previewUrl = p.resume?.resumeDriveUrl || resumeUrl;
    return [
      `📄 Here is Gopalaswamy's latest synced resume (<strong>${resumeName}</strong>):`,
      eduLines.length
        ? `• Education: ${eduLines.join(" | ")}`
        : `• B.Tech CSE at SRM IST, Ramapuram (2028) — CGPA: <strong>${cgpa}</strong>`,
      resumeSnippet ? `• Live Resume Preview: "${resumeSnippet}..."` : "",
      `<a href="${previewUrl}" target="_blank" rel="noopener noreferrer">Preview Resume in Google Drive ↗</a>`,
    ]
      .filter(Boolean)
      .join("<br>");
  }

  // Workshops / Conferences / Volunteering / Languages from live resume
  if (/\b(workshop|workshops|conference|conferences|volunteer|volunteering|discipline|language|languages)\b/.test(q)) {
    const items = [
      ...(resumeSections.workshops || []).slice(0, 6),
      ...(resumeSections.volunteering || []).slice(0, 4),
      ...(resumeSections.languages || []).slice(0, 3),
    ];
    if (items.length > 0) {
      return `📌 From Gopalaswamy's live resume:<br>• ${items.join("<br>• ")}`;
    }
  }

  // Specific project match (covers portfolio.json, Drive projects folder, AND updated Resume PDF)
  const matchedProjects = projects.filter((pr) => {
    const t = (pr.title || "").toLowerCase();
    if (q.includes(t)) return true;
    const words = t.split(/\W+/).filter((w) => w.length > 3);
    return words.some((w) => q.includes(w));
  });
  if (matchedProjects.length > 0) {
    return matchedProjects
      .map(
        (pr) =>
          `🚀 <strong>${pr.title}</strong> (${pr.timeline || "Recent"}): ${pr.summary}${pr.tech?.length ? `<br><strong>Tech:</strong> ${pr.tech.join(", ")}` : ""}${pr.liveUrl ? `<br>Link: ${pr.liveUrl}` : ""}`
      )
      .join("<br><br>");
  }

  // Skills (covers portfolio.json, Drive Skills doc, AND updated Resume PDF Skills section)
  if (/\b(skill|skillset|skills|technologies|technology|tech stack|programming language|tools|database)\b/.test(q)) {
    const resumeSkillLines = (resumeSections.skills || []).filter(Boolean);
    const parts = [
      `🧰 <strong>Gopalaswamy's Skillsets:</strong>`,
      skills.languages?.length ? `<strong>Languages & AI/ML:</strong> ${skills.languages.join(", ")}` : "",
      skills.tools?.length ? `<strong>Tools / Platforms:</strong> ${skills.tools.join(", ")}` : "",
      skills.databases?.length ? `<strong>Databases:</strong> ${skills.databases.join(", ")}` : "",
      skills.subjects?.length ? `<strong>Subjects:</strong> ${skills.subjects.join(", ")}` : "",
      skills.driveSynced?.length ? `<strong>Drive Synced Skills:</strong> ${skills.driveSynced.join(", ")}` : "",
      resumeSkillLines.length ? `<strong>Latest Resume Skills:</strong> ${resumeSkillLines.join(" | ")}` : "",
    ].filter(Boolean);
    return parts.join("<br>");
  }

  // General projects list
  if (/\bprojects?\b/.test(q)) {
    return `🚀 Gopalaswamy currently has <strong>${projects.length}</strong> synced projects: ${projects
      .map((pr, i) => `${i + 1}) ${pr.title}`)
      .join(", ")}. Ask about any specific project for details!`;
  }

  // Live keyword search across portfolio + Drive items + latest synced Resume PDF text
  const terms = q.split(/\W+/).filter((t) => t.length > 2 && !STOPWORDS.has(t));
  if (terms.length > 0) {
    const candidates = [
      ...projects.map((x) => `${x.title} (${x.timeline || "Recent"}): ${x.summary} (${(x.tech || []).join(", ")})`),
      ...certificates.map((x) => `Certificate: ${x.title}`),
      ...education.map((x) => `Education: ${x.institution} — ${x.degree} (${x.score})`),
      ...resumeText.split(/\r?\n/).filter((l) => l.trim().length > 15),
    ];
    const scored = candidates
      .map((line) => {
        const lower = line.toLowerCase();
        const score = terms.reduce((acc, term) => acc + (lower.includes(term) ? 1 : 0), 0);
        return { line: line.trim(), score };
      })
      .filter((item) => item.score >= Math.min(2, terms.length))
      .sort((a, b) => b.score - a.score);

    if (scored.length > 0) {
      const top = [];
      for (const item of scored) {
        if (!top.includes(item.line)) top.push(item.line);
        if (top.length >= 4) break;
      }
      return `Here is what I found in Gopalaswamy's live portfolio & resume:<br>• ${top.join("<br>• ")}`;
    }
  }

  return outOfScopeReply(profile);
}

async function handleChat(message, history = []) {
  const snapshot = await getLiveSnapshot();
  const mode = detectAiMode();
  const systemPrompt = buildSystemPrompt(snapshot);

  try {
    let reply = "";
    if (mode === "openrouter") {
      reply = await callOpenRouter(systemPrompt, message, history);
    } else if (mode === "gemini") {
      reply = await callGemini(systemPrompt, message, history);
    } else if (mode === "openai") {
      reply = await callOpenAI(systemPrompt, message, history);
    } else {
      reply = answerLocally(snapshot, message);
    }
    return {
      reply,
      choices: [{ message: { content: reply } }],
      mode,
      syncedAt: snapshot.syncedAt,
    };
  } catch (err) {
    console.error("Chatbot LLM error, falling back to live local sync:", err.message);
    const fallback = answerLocally(snapshot, message);
    return {
      reply: fallback,
      choices: [{ message: { content: fallback } }],
      mode: "local-sync",
      syncedAt: snapshot.syncedAt,
    };
  }
}

module.exports = {
  detectAiMode,
  handleChat,
};
