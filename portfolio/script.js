/* ============================================
   PORTFOLIO SCRIPT — MYLANGAM GOPALASWAMY
   ============================================ */

/* ── CUSTOM DOT CURSOR ── */
(function () {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  const dot = document.getElementById('cursorDot');
  const ring = document.getElementById('cursorRing');
  let rx = 0, ry = 0;

  document.addEventListener('mousemove', e => {
    dot.style.left = e.clientX + 'px';
    dot.style.top = e.clientY + 'px';
    rx += (e.clientX - rx) * 0.18;
    ry += (e.clientY - ry) * 0.18;
    ring.style.left = rx + 'px';
    ring.style.top = ry + 'px';
  });

  function followRing() {
    ring.style.left = rx + 'px';
    ring.style.top = ry + 'px';
    requestAnimationFrame(followRing);
  }
  followRing();

  document.querySelectorAll('a, button, [onclick], .link-pill, .place-card, .project-card').forEach(el => {
    el.addEventListener('mouseenter', () => ring.classList.add('hovered'));
    el.addEventListener('mouseleave', () => ring.classList.remove('hovered'));
  });
})();

/* ── AOS (Animate on Scroll) ── */
(function () {
  const els = document.querySelectorAll('[data-aos]');
  function check() {
    els.forEach(el => {
      if (el.getBoundingClientRect().top < window.innerHeight - 50) {
        el.classList.add('aos-animate');
      }
    });
  }
  window.addEventListener('scroll', check, { passive: true });
  setTimeout(check, 120);
})();

/* ── LIVE PORTFOLIO & GOOGLE DRIVE AUTO-SYNC STATE ── */
const LOCAL_API_BASE = 'http://127.0.0.1:3000';
const FALLBACK_DRIVE_SYNC_URL =
  'https://script.google.com/macros/s/AKfycbyb8KbQMVu7zwz9iOe6zxWRBhZZ9GyaY-Rt5UjjP_Gw7Dmbv05NfwWHiwtjGTXFE5z-wg/exec';

const DEFAULT_CERTS = [
  { title: 'CODE FOR CHANGE', filename: 'CODE FOR CHANGE.jpg' },
  { title: 'codealpha', filename: 'codealpha.jpg' },
  { title: 'codsoft', filename: 'codsoft.jpg' },
  { title: 'Data Science', filename: 'data science.png' },
  { title: 'GFG', filename: 'GFG.jpg' },
  { title: 'GREAT LEARNING', filename: 'GREAT LEARNING.jpg' },
  { title: 'hackerank', filename: 'hackerank.jpg' },
  { title: 'HADOOP', filename: 'HADOOP.jpg' },
  { title: 'HP', filename: 'HP.jpg' },
  { title: 'IBM', filename: 'IBM.jpg' },
  { title: 'Introduction to Data Science', filename: 'introduction to data science.png' },
  { title: 'infosys springboard', filename: 'infosys springboard.jpg' },
  { title: 'mind luster', filename: 'mind luster.jpg' },
  { title: "SaRaM'26", filename: "SaRaM'26.jpg" },
  { title: 'SRM international webminar', filename: 'SRM international webminar.jpg' }
].map(c => ({
  ...c,
  imageUrl: `certificates/${c.filename}`,
  mimeType: c.filename.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg'
}));

let portfolioState = null;
let metaState = null;
let activeApiOrigin = '';
let lastPortfolioHash = '';
let lastSyncAtMs = 0;
let syncInFlight = null;
const chatHistory = [];

function resolveAssetUrl(url) {
  if (!url) return '';
  if (url.startsWith('/api/') && activeApiOrigin) {
    return `${activeApiOrigin}${url}`;
  }
  return url;
}

function getCertDisplayName(cert) {
  return cert.title || String(cert.filename || 'Certificate').replace(/\.[^.]+$/, '').replace(/[-_]/g, ' ');
}

function sortCertificatesAlphabetically(certificates) {
  return [...certificates].sort((a, b) =>
    getCertDisplayName(a).localeCompare(getCertDisplayName(b), undefined, { sensitivity: 'base' })
  );
}

function renderCertificates(certificates) {
  const gallery = document.getElementById('cert-gallery');
  if (!gallery) return;
  gallery.innerHTML = '';

  const list = Array.isArray(certificates) && certificates.length > 0
    ? sortCertificatesAlphabetically(certificates)
    : [];
  if (list.length === 0) {
    gallery.innerHTML = `
      <div class="cert-placeholder">
        <i class="fa-solid fa-certificate"></i>
        <p>No certificates found in Google Drive yet. Add certificate photos to your <code>gopalaswamy portfolio/certificates</code> folder and click <strong>Sync</strong>.</p>
      </div>
    `;
    return;
  }

  list.forEach(cert => {
    const name = getCertDisplayName(cert);
    const card = document.createElement('div');
    card.className = 'cert-img-card';
    card.style.cursor = 'pointer';

    const label = document.createElement('p');
    label.textContent = name;
    card.appendChild(label);

    card.onclick = e => {
      e.preventDefault();
      openCertificatePreview(cert, name);
    };

    gallery.appendChild(card);
  });
}

async function downloadCertificate(cert, displayName, btnEl) {
  const origHtml = btnEl ? btnEl.innerHTML : '';
  if (btnEl) {
    btnEl.disabled = true;
    btnEl.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Saving...';
  }
  try {
    const downloadName = cert.filename || `${displayName}.jpg`;
    const resolved = await resolveCertificatePreviewSrc(cert);
    const url = resolved.src.includes('/api/drive-file')
      ? `${resolved.src}${resolved.src.includes('?') ? '&' : '?'}download=1`
      : resolved.src;

    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch (err) {
    console.error('Certificate download error:', err);
    if (cert.webViewLink) {
      window.open(cert.webViewLink, '_blank', 'noopener,noreferrer');
    }
  } finally {
    if (btnEl) {
      btnEl.disabled = false;
      btnEl.innerHTML = origHtml;
    }
  }
}

const driveFileUrlCache = new Map();
let heicLoaderPromise = null;

function loadHeic2Any() {
  if (window.heic2any) return Promise.resolve(window.heic2any);
  if (heicLoaderPromise) return heicLoaderPromise;
  heicLoaderPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
    s.onload = () => (window.heic2any ? resolve(window.heic2any) : reject(new Error('heic2any unavailable')));
    s.onerror = () => reject(new Error('Failed to load HEIC decoder'));
    document.head.appendChild(s);
  });
  return heicLoaderPromise;
}

async function decodeHeicBlobToUrl(blob) {
  const heic2any = await loadHeic2Any();
  const converted = await heic2any({ blob, toType: 'image/jpeg', quality: 0.9 });
  const outBlob = Array.isArray(converted) ? converted[0] : converted;
  return URL.createObjectURL(outBlob);
}

async function resolveCertificatePreviewSrc(cert) {
  const rawUrl = resolveAssetUrl(cert.imageUrl || (cert.filename ? `certificates/${cert.filename}` : ''));
  if (rawUrl) return { src: rawUrl, mimeType: cert.mimeType || '' };

  if (cert.driveId && FALLBACK_DRIVE_SYNC_URL) {
    if (driveFileUrlCache.has(cert.driveId)) {
      return driveFileUrlCache.get(cert.driveId);
    }
    const sep = FALLBACK_DRIVE_SYNC_URL.includes('?') ? '&' : '?';
    const res = await fetch(`${FALLBACK_DRIVE_SYNC_URL}${sep}fileId=${encodeURIComponent(cert.driveId)}`, {
      redirect: 'follow',
      cache: 'no-store'
    });
    if (!res.ok) throw new Error('Drive file fetch failed');
    const data = await res.json();
    if (!data.base64) throw new Error(data.error || 'Missing file content');
    const mimeType = data.mimeType || cert.mimeType || 'image/jpeg';
    const result = { src: `data:${mimeType};base64,${data.base64}`, mimeType };
    driveFileUrlCache.set(cert.driveId, result);
    return result;
  }

  return { src: cert.localFallbackUrl || '', mimeType: cert.mimeType || '' };
}

async function openCertificatePreview(cert, displayName) {
  const imgEl = document.getElementById('cert-preview-img');
  const pdfEl = document.getElementById('cert-preview-pdf');
  const loadingEl = document.getElementById('cert-preview-loading');
  const nameEl = document.getElementById('cert-preview-name');
  const previewDlBtn = document.getElementById('cert-preview-download');

  nameEl.textContent = displayName;
  if (previewDlBtn) {
    previewDlBtn.onclick = e => {
      e.preventDefault();
      downloadCertificate(cert, displayName, previewDlBtn);
    };
  }
  pdfEl.style.display = 'none';
  pdfEl.src = '';
  imgEl.style.display = 'none';
  imgEl.removeAttribute('src');
  loadingEl.textContent = 'Loading certificate...';
  loadingEl.style.display = 'block';
  openModal('cert-preview-modal');

  try {
    const resolved = await resolveCertificatePreviewSrc(cert);
    const mime = (resolved.mimeType || cert.mimeType || '').toLowerCase();
    const fname = String(cert.filename || '').toLowerCase();
    const isPdf = mime === 'application/pdf' || fname.endsWith('.pdf');
    const isHeic = mime.includes('heic') || mime.includes('heif') || fname.endsWith('.heic') || fname.endsWith('.heif');

    if (isPdf) {
      loadingEl.style.display = 'none';
      pdfEl.style.display = 'block';
      pdfEl.src = resolved.src;
      return;
    }

    let displaySrc = resolved.src;
    if (isHeic) {
      loadingEl.textContent = 'Converting HEIC image...';
      const blobRes = await fetch(resolved.src);
      const blob = await blobRes.blob();
      displaySrc = await decodeHeicBlobToUrl(blob);
    }

    imgEl.onload = () => {
      loadingEl.style.display = 'none';
      imgEl.style.display = 'block';
    };
    imgEl.onerror = async () => {
      try {
        const blobRes = await fetch(resolved.src);
        const blob = await blobRes.blob();
        if (blob.type.includes('heic') || blob.type.includes('heif') || fname.endsWith('.heic')) {
          imgEl.src = await decodeHeicBlobToUrl(blob);
          return;
        }
      } catch {
        // ignore and fall through
      }
      if (cert.localFallbackUrl && imgEl.src !== new URL(cert.localFallbackUrl, window.location.href).href) {
        imgEl.src = cert.localFallbackUrl;
        return;
      }
      loadingEl.textContent = 'Preview unavailable. Open in Google Drive if needed.';
      loadingEl.style.display = 'block';
    };
    imgEl.src = displaySrc;
  } catch (err) {
    console.error('Certificate preview error:', err);
    if (cert.localFallbackUrl) {
      imgEl.src = cert.localFallbackUrl;
      imgEl.style.display = 'block';
      loadingEl.style.display = 'none';
    } else {
      loadingEl.textContent = 'Preview unavailable. Open in Google Drive if needed.';
    }
  }
}

function renderSkills(skills) {
  if (!skills || typeof skills !== 'object') return;
  const buckets = [
    ['skills-languages', skills.languages],
    ['skills-tools', skills.tools],
    ['skills-databases', skills.databases],
    ['skills-subjects', skills.subjects]
  ];
  buckets.forEach(([id, list]) => {
    const el = document.getElementById(id);
    if (!el || !Array.isArray(list)) return;
    el.innerHTML = '';
    list.forEach(item => {
      const span = document.createElement('span');
      span.textContent = item;
      el.appendChild(span);
    });
  });
}

function renderProjects(projects) {
  const grid = document.getElementById('project-grid');
  if (!grid || !Array.isArray(projects) || projects.length === 0) return;

  grid.innerHTML = '';
  projects.forEach(pr => {
    const card = document.createElement('div');
    card.className = 'project-card';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'proj-icon';
    if (pr.icon) {
      const img = document.createElement('img');
      img.src = resolveAssetUrl(pr.icon);
      img.alt = `${pr.title} Icon`;
      img.onerror = () => { img.style.display = 'none'; };
      iconWrap.appendChild(img);
    } else if (pr.driveIconId && FALLBACK_DRIVE_SYNC_URL) {
      const img = document.createElement('img');
      img.alt = `${pr.title} Icon`;
      img.style.display = 'none';
      iconWrap.appendChild(img);
      resolveCertificatePreviewSrc({ driveId: pr.driveIconId, mimeType: 'image/png' })
        .then(res => {
          if (res?.src) {
            img.src = res.src;
            img.style.display = '';
          }
        })
        .catch(() => {});
    } else {
      iconWrap.innerHTML = '<i class="fa-solid fa-folder-open"></i>';
    }
    card.appendChild(iconWrap);

    const headerRow = document.createElement('div');
    headerRow.className = 'proj-header-row';
    const h3 = document.createElement('h3');
    h3.textContent = pr.title || 'Project';
    const timeline = document.createElement('span');
    timeline.className = 'proj-timeline';
    timeline.innerHTML = '<i class="fa-regular fa-calendar"></i> ';
    timeline.appendChild(document.createTextNode(pr.timeline || 'Recent'));
    headerRow.appendChild(h3);
    headerRow.appendChild(timeline);
    card.appendChild(headerRow);

    const desc = document.createElement('p');
    desc.textContent = pr.summary || '';
    card.appendChild(desc);

    if (Array.isArray(pr.tech) && pr.tech.length > 0) {
      const tags = document.createElement('div');
      tags.className = 'proj-tags';
      pr.tech.forEach(t => {
        const span = document.createElement('span');
        span.textContent = t;
        tags.appendChild(span);
      });
      card.appendChild(tags);
    }

    if (pr.liveUrl) {
      const link = document.createElement('a');
      link.href = pr.liveUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.className = 'proj-live-btn';
      link.innerHTML = '<i class="fa-solid fa-arrow-up-right-from-square"></i> Live Link';
      card.appendChild(link);
    }

    grid.appendChild(card);
  });
}

function renderProfileAndResume(data, meta) {
  const footerYearEl = document.getElementById('footer-year');
  if (footerYearEl) {
    const syncDate = meta?.driveSyncedAt ? new Date(meta.driveSyncedAt) : new Date();
    const year = Number.isNaN(syncDate.getTime()) ? new Date().getFullYear() : syncDate.getFullYear();
    footerYearEl.textContent = String(year);
  }

  const photoEl = document.getElementById('profile-photo');
  const photoUrl = resolveAssetUrl(data?.profile?.photo || '');
  if (photoEl && photoUrl && photoEl.getAttribute('src') !== photoUrl) {
    photoEl.style.display = '';
    photoEl.src = photoUrl;
  }

  const resumeLink = document.getElementById('resume-link');
  const resumeDriveUrl = data?.resume?.resumeDriveUrl || meta?.resume?.driveUrl || '';
  const resumeUrl = resumeDriveUrl || resolveAssetUrl(data?.resume?.resumeUrl || meta?.resume?.url || '');
  if (resumeLink && resumeUrl) {
    resumeLink.href = resumeUrl;
    resumeLink.target = '_blank';
    resumeLink.rel = 'noopener noreferrer';
    resumeLink.removeAttribute('download');
  }
}

function formatDriveCertTitle(filename) {
  const clean = String(filename || '').trim();
  const lower = clean.toLowerCase();
  if (lower === 'data science.png') return 'Data Science';
  if (lower === 'introduction to data science.png') return 'Introduction to Data Science';
  if (lower === "saram'26.jpg") return "SaRaM'26";
  return clean.replace(/\.[^/.]+$/, '').replace(/[_]+/g, ' ').trim();
}

function parseDriveProjectText(file) {
  const title = String(file.name || '').replace(/\.[^/.]+$/, '').trim();
  const lines = String(file.textContent || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let timeline = '';
  let tech = [];
  let liveUrl = '';
  let iconName = '';
  const summaryLines = [];

  lines.forEach(line => {
    if (/^(timeline|period|date)\s*:/i.test(line)) timeline = line.split(':').slice(1).join(':').trim();
    else if (/^(tech|stack|tools|skills)\s*:/i.test(line)) {
      tech = line.split(':').slice(1).join(':').split(',').map(t => t.trim()).filter(Boolean);
    } else if (/^(link|live|repo|github|demo)\s*:/i.test(line)) liveUrl = line.split(':').slice(1).join(':').trim();
    else if (/^icon\s*:/i.test(line)) iconName = line.split(':').slice(1).join(':').trim();
    else if (!liveUrl && /^https?:\/\/\S+$/i.test(line)) liveUrl = line;
    else summaryLines.push(line);
  });

  return {
    id: `drive-${file.id}`,
    title,
    timeline: timeline || 'Recent',
    summary: summaryLines.join(' ').slice(0, 420) || file.description || 'Synced from Google Drive.',
    tech,
    liveUrl: liveUrl || file.webViewLink || '',
    iconName,
    source: 'google-drive'
  };
}

function mergeDriveProjectsClient(baseProjects, driveProjects, driveIcons = []) {
  if (!Array.isArray(driveProjects) || driveProjects.length === 0) return baseProjects || [];
  const norm = s => String(s || '').toLowerCase().replace(/\.[^/.]+$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const byKey = new Map();
  (baseProjects || []).forEach(bp => byKey.set(norm(bp.title), bp));

  const findDriveIconId = (proj, match) => {
    const wanted = [proj.iconName, proj.title, match?.icon].filter(Boolean).map(norm).filter(Boolean);
    for (const w of wanted) {
      const hit = (driveIcons || []).find(di => {
        const dk = norm(di.name);
        return dk && (dk === w || w.includes(dk) || dk.includes(w));
      });
      if (hit) return hit.id;
    }
    return '';
  };

  const merged = [];
  const seen = new Set();
  driveProjects.forEach(dp => {
    const k = norm(dp.title);
    if (!k) return;
    seen.add(k);
    const match = byKey.get(k);
    const driveIconId = findDriveIconId(dp, match);
    merged.push({
      ...(match || {}),
      ...dp,
      icon: dp.icon || match?.icon || '',
      driveIconId,
      tech: dp.tech?.length ? dp.tech : (match?.tech || [])
    });
  });
  (baseProjects || []).forEach(bp => {
    if (!seen.has(norm(bp.title))) merged.push(bp);
  });
  return merged;
}

function mergeAutoLearnedSkillsClient(baseSkills, projects) {
  const out = {
    languages: [...(baseSkills?.languages || [])],
    tools: [...(baseSkills?.tools || [])],
    databases: [...(baseSkills?.databases || [])],
    subjects: [...(baseSkills?.subjects || [])]
  };
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9+#.]+/g, ' ').trim();
  const seen = new Set();
  Object.values(out).forEach(list => list.forEach(item => seen.add(norm(item))));
  if (seen.has('html/css') || seen.has('html css')) {
    seen.add('html');
    seen.add('css');
  }

  const dbRe = /^(mysql|postgresql|postgres|mongodb|mongoose|sqlite|redis|dynamodb|mariadb|oracle|sql server|firestore)$/i;
  const toolRe = /^(vs code|visual studio|github|git|android studio|cisco packet tracer|packet tracer|streamlit|docker|kubernetes|postman|figma|vercel|netlify|firebase|supabase|google colab|colab|google drive|jupyter|linux|aws|gcp|azure|power bi|tableau|gradle|maven|npm|vite)$/i;
  const langRe = /^(c|c\+\+|c#|f#|go|golang|rust|php|ruby|swift|dart|r|python|java|javascript|typescript|kotlin|xml|sql|html|css|html\/css|scss|sass|bootstrap|tailwind|tailwind css|react|react native|next\.js|nextjs|vue|angular|svelte|node\.js|nodejs|express|django|flask|fastapi|spring|spring boot|flutter|hadoop|uml|artificial intelligence|machine learning|deep learning|pytorch|tensorflow|keras|graphql)$/i;

  (projects || []).forEach(pr => {
    (pr.tech || []).forEach(raw => {
      const clean = String(raw || '').trim();
      const k = norm(clean);
      if (!clean || !k || seen.has(k)) return;
      seen.add(k);
      if (dbRe.test(clean)) out.databases.push(clean);
      else if (toolRe.test(clean)) out.tools.push(clean);
      else if (langRe.test(clean)) out.languages.push(clean);
      else out.subjects.push(clean);
    });
  });
  return out;
}

async function fetchDirectDriveFallback() {
  let base = {};
  try {
    const baseRes = await fetch('data/portfolio.json', { cache: 'no-store' });
    if (baseRes.ok) base = await baseRes.json();
  } catch {
    base = {};
  }

  const sep = FALLBACK_DRIVE_SYNC_URL.includes('?') ? '&' : '?';
  const driveRes = await fetch(`${FALLBACK_DRIVE_SYNC_URL}${sep}t=${Date.now()}`, {
    redirect: 'follow',
    cache: 'no-store'
  });
  if (!driveRes.ok) throw new Error('Drive endpoint unavailable');
  const data = await driveRes.json();

  const driveCerts = Array.isArray(data.certificates)
    ? data.certificates.map(file => ({
        id: `drive-${file.id}`,
        driveId: file.id,
        title: formatDriveCertTitle(file.name),
        filename: file.name,
        mimeType: file.mimeType || 'image/jpeg',
        modifiedTime: file.modifiedTime || file.createdTime || '',
        imageUrl: '',
        webViewLink: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view`,
        source: 'google-drive'
      }))
    : [];

  const driveProjects = Array.isArray(data.projects)
    ? data.projects.filter(f => typeof f.textContent === 'string').map(parseDriveProjectText)
    : [];

  const mergedProjects = mergeDriveProjectsClient(base.projects || [], driveProjects, data.projectIcons || []);
  const mergedPortfolio = {
    ...base,
    projects: mergedProjects,
    skills: mergeAutoLearnedSkillsClient(base.skills || {}, mergedProjects),
    certificates: sortCertificatesAlphabetically(
      driveCerts.length ? driveCerts : (base.certificates || DEFAULT_CERTS)
    ),
    resume: {
      ...(base.resume || {}),
      resumeDriveUrl: data.resume?.webViewLink || base.resume?.resumeDriveUrl || '',
      resumeFileName: data.resume?.name || base.resume?.resumeFile || 'GOPALASWAMY.pdf',
      resumeTextContent: data.resume?.textContent || '',
      resumeUrl: data.resume?.pdfBase64
        ? `data:application/pdf;base64,${data.resume.pdfBase64}`
        : (data.resume?.webViewLink || base.resume?.resumeFile || 'GOPALASWAMY.pdf')
    }
  };

  if (data.profilePhoto?.imageBase64 && data.profilePhoto?.mimeType) {
    mergedPortfolio.profile = {
      ...(mergedPortfolio.profile || {}),
      photo: `data:${data.profilePhoto.mimeType};base64,${data.profilePhoto.imageBase64}`
    };
  }

  return {
    portfolio: mergedPortfolio,
    meta: {
      aiMode: 'direct-drive-fallback',
      driveConfigured: true,
      driveMode: 'apps-script-browser',
      driveSyncedAt: data.syncedAt || new Date().toISOString()
    }
  };
}

async function fetchPortfolioPayload(forceRefresh = false) {
  const suffix = forceRefresh ? `/api/portfolio?refresh=1&t=${Date.now()}` : '/api/portfolio';

  try {
    const res = await fetch(suffix, { cache: 'no-store' });
    if (res.ok) {
      activeApiOrigin = '';
      return await res.json();
    }
  } catch {
    // try local Node server or direct Drive fallback
  }

  if (window.location.origin !== LOCAL_API_BASE) {
    try {
      const res = await fetch(`${LOCAL_API_BASE}${suffix}`, { cache: 'no-store' });
      if (res.ok) {
        activeApiOrigin = LOCAL_API_BASE;
        return await res.json();
      }
    } catch {
      // local node server not running
    }
  }

  try {
    return await fetchDirectDriveFallback();
  } catch {
    // fallback to static JSON
  }

  try {
    const res = await fetch('data/portfolio.json', { cache: 'no-store' });
    if (res.ok) {
      return {
        portfolio: await res.json(),
        meta: { aiMode: 'static-fallback' }
      };
    }
  } catch {
    // ignore
  }

  return {
    portfolio: { certificates: DEFAULT_CERTS },
    meta: { aiMode: 'static-fallback' }
  };
}

async function loadPortfolio(forceRefresh = false) {
  if (syncInFlight) return syncInFlight;

  const syncBtns = [
    document.getElementById('sync-drive-btn'),
    document.getElementById('sync-projects-btn'),
    document.getElementById('sync-skills-btn')
  ].filter(Boolean);
  if (forceRefresh) {
    syncBtns.forEach(btn => {
      btn.disabled = true;
      btn.classList.add('is-syncing');
      btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Syncing...';
    });
  }

  let syncSuccess = false;
  syncInFlight = (async () => {
    try {
      const payload = await fetchPortfolioPayload(forceRefresh);
      lastSyncAtMs = Date.now();
      syncSuccess = Boolean(payload?.meta?.driveConfigured && !payload?.meta?.driveError);
      const nextHash = JSON.stringify(payload.portfolio || {});
      const changed = nextHash !== lastPortfolioHash;
      lastPortfolioHash = nextHash;

      portfolioState = payload.portfolio;
      metaState = payload.meta;

      if (changed) {
        renderProfileAndResume(portfolioState, metaState);
        renderProjects(portfolioState?.projects || []);
        renderSkills(portfolioState?.skills);
        renderCertificates(portfolioState?.certificates || DEFAULT_CERTS);
        try {
          localStorage.setItem('portfolio_live_cache_v1', JSON.stringify({
            portfolio: portfolioState,
            meta: metaState,
            savedAt: Date.now()
          }));
        } catch {
          // ignore storage quota errors
        }
      }
    } finally {
      syncInFlight = null;
      syncBtns.forEach(btn => {
        btn.disabled = false;
        btn.classList.remove('is-syncing');
        if (forceRefresh) {
          btn.innerHTML = syncSuccess
            ? '<i class="fa-solid fa-check"></i> Synced'
            : '<i class="fa-solid fa-triangle-exclamation"></i> Check Drive';
          setTimeout(() => {
            if (!syncInFlight) {
              btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Sync';
            }
          }, 2200);
        } else {
          btn.innerHTML = '<i class="fa-solid fa-rotate"></i> Sync';
        }
      });
    }
  })();

  return syncInFlight;
}

/* ── MODAL HELPERS ── */
function openModal(id) {
  const m = document.getElementById(id);
  if (m) { m.classList.add('open'); document.body.style.overflow = 'hidden'; }
  return false;
}
function closeModal(id) {
  const m = document.getElementById(id);
  if (m) { m.classList.remove('open'); document.body.style.overflow = ''; }
}
function closeModalOverlay(e, id) {
  if (e.target === e.currentTarget) closeModal(id);
}
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-overlay.open').forEach(m => {
      m.classList.remove('open');
      document.body.style.overflow = '';
    });
  }
});

/* ── DEXTER CHATBOT (AUTO-SYNCED WITH PORTFOLIO & RESUME) ── */
const NON_PROJECT_REPLY = "That's an interesting question! 😊 I'm Dexter AI, Gopalaswamy's personal AI assistant, so I specialize in his projects, certificates, skills, and resume. For more details or other inquiries, please contact: 📧 gm5840@srmist.edu.in";

function generateLocalFallback(userMessage) {
  const msg = userMessage.toLowerCase();
  const p = portfolioState || {};
  const certs = p.certificates || DEFAULT_CERTS;
  const projects = p.projects || [];
  const resumeDriveUrl = p.resume?.resumeDriveUrl || '';
  const resumeUrl = resumeDriveUrl || resolveAssetUrl(p.resume?.resumeUrl || 'GOPALASWAMY.pdf?v=20261209');
  const resumeName = p.resume?.resumeFileName || 'GOPALASWAMY.pdf';

  if (/\b(certificate|certificates|certification|certifications|credential|credentials)\b/.test(msg)) {
    return `🏅 Gopalaswamy currently has <strong>${certs.length}</strong> certificates synced: ${certs.map(c => c.title).join(', ')}.`;
  }

  if (/\b(resume|cv|education|qualification|cgpa|graduation)\b/.test(msg)) {
    return `Here is Gopalaswamy's latest synced resume (${resumeName}).<br><a href="${resumeUrl}" target="_blank" rel="noopener noreferrer">Preview Resume in Google Drive ↗</a>`;
  }

  if (/\b(who is|who he is|who's|tell me about|about gopalaswamy|about him)\b/.test(msg)) {
    return "Mylangam Gopalaswamy is an SRMIST student ('28) and an innovative developer focused on AI/ML systems and web development, especially healthcare-related systems and productivity tools.";
  }

  const matched = projects.filter(pr => msg.includes((pr.title || '').toLowerCase()));
  if (matched.length > 0) {
    return matched.map(pr => `🚀 <strong>${pr.title}</strong> (${pr.timeline}): ${pr.summary}`).join('<br>');
  }

  if (/\bprojects?\b/.test(msg) && projects.length > 0) {
    return `🚀 Gopalaswamy has ${projects.length} projects: ${projects.map((pr, i) => `${i + 1}) ${pr.title}`).join(', ')}. Ask about any specific one!`;
  }

  return NON_PROJECT_REPLY;
}

async function callDexterAI(userMessage) {
  const payload = {
    message: userMessage,
    history: chatHistory.slice(-8)
  };

  try {
    let response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(() => null);

    if ((!response || !response.ok) && window.location.origin !== LOCAL_API_BASE) {
      response = await fetch(`${LOCAL_API_BASE}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).catch(() => null);
    }

    if (!response || !response.ok) {
      throw new Error('Chat backend unavailable');
    }

    const data = await response.json();
    const reply = data.reply || data?.choices?.[0]?.message?.content;
    if (!reply) throw new Error('Empty chat reply');
    return reply;
  } catch (err) {
    console.error('Dexter AI Error:', err);
    return generateLocalFallback(userMessage);
  }
}

function addMsg(content, isBot) {
  const msgs = document.getElementById('chatMessages');
  const div = document.createElement('div');
  div.className = `msg ${isBot ? 'msg-bot' : 'msg-user'}`;
  const p = document.createElement('p');
  if (isBot) {
    p.innerHTML = content;
  } else {
    p.textContent = content;
  }
  div.appendChild(p);
  msgs.appendChild(div);
  msgs.scrollTop = msgs.scrollHeight;
}

function setTyping(show) {
  const t = document.getElementById('typingIndicator');
  if (t) t.style.display = show ? 'flex' : 'none';
}

async function sendMessage() {
  const input = document.getElementById('chatInput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  addMsg(text, false);
  chatHistory.push({ role: 'user', content: text });
  setTyping(true);

  try {
    const reply = await callDexterAI(text);
    setTyping(false);
    const finalReply = reply && reply.length > 0 ? reply : "I'm thinking... 🤔 Please try again!";
    addMsg(finalReply, true);
    chatHistory.push({ role: 'assistant', content: finalReply });
  } catch (err) {
    console.error('Send Message Error:', err);
    setTyping(false);
    addMsg('Got it! Let me tell you about Gopalaswamy. What would you like to know? 😊', true);
  }
}

function quickAsk(q) {
  document.getElementById('chatInput').value = q;
  sendMessage();
}

function handleKey(e) {
  if (e.key === 'Enter') sendMessage();
}

function toggleChat() {
  const win = document.getElementById('chatWindow');
  win.classList.toggle('active');
  if (win.classList.contains('active')) {
    setTimeout(() => document.getElementById('chatInput').focus(), 350);
  }
}

/* ── INIT & AUTO-SYNC ── */
(function initSync() {
  let hydrated = false;
  try {
    const raw = localStorage.getItem('portfolio_live_cache_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.portfolio) {
        portfolioState = parsed.portfolio;
        metaState = parsed.meta || null;
        lastPortfolioHash = JSON.stringify(portfolioState);
        renderProfileAndResume(portfolioState, metaState);
        renderProjects(portfolioState.projects || []);
        renderSkills(portfolioState.skills);
        renderCertificates(portfolioState.certificates || DEFAULT_CERTS);
        hydrated = true;
      }
    }
  } catch {
    // ignore invalid cache
  }
  if (!hydrated) {
    renderCertificates(DEFAULT_CERTS);
  }

  ['sync-drive-btn', 'sync-projects-btn', 'sync-skills-btn'].forEach(id => {
    const syncBtn = document.getElementById(id);
    if (syncBtn) {
      syncBtn.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        loadPortfolio(true);
      });
    }
  });

  const resumeLink = document.getElementById('resume-link');
  if (resumeLink) {
    resumeLink.addEventListener('click', async e => {
      if (syncInFlight && !resumeLink.href.includes('drive.google.com')) {
        e.preventDefault();
        await syncInFlight;
        window.open(resumeLink.href, '_blank', 'noopener,noreferrer');
      }
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && Date.now() - lastSyncAtMs > 45000) {
      loadPortfolio(false);
    }
  });

  loadPortfolio(false);
})();
