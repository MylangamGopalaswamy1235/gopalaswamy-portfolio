/**
 * Google Apps Script Web App for Gopalaswamy's Automated Portfolio Sync
 * ---------------------------------------------------------------------
 * Root Drive Folder: "gopalaswamy portfolio"
 * Subfolders: certificates, projects, resume, profile, (optional: project icons)
 *
 * Deploy steps:
 * 1. Go to https://script.google.com and open your project.
 * 2. Paste this entire file into Code.gs and save.
 * 3. Click Deploy -> Manage deployments -> Edit (pencil) -> New version -> Deploy.
 *    (Your existing Web App /exec URL stays the same!)
 */

const PORTFOLIO_ROOT_FOLDER_ID = "14uA1tXNwGw-cNPXYK0YK3W4abiIUpWuD";

function doGet(e) {
  const root = DriveApp.getFolderById(PORTFOLIO_ROOT_FOLDER_ID);

  // Single-file fetch mode (used to load certificate photo/PDF/icon on click)
  if (e && e.parameter && e.parameter.fileId) {
    return serveSingleFile(root, String(e.parameter.fileId).trim());
  }

  const result = {
    syncedAt: new Date().toISOString(),
    certificates: [],
    projects: [],
    projectIcons: [],
    skillsText: "",
    resume: null,
    profilePhoto: null,
    profileText: "",
  };

  const certsFolder = getSubfolder(root, ["certificates", "Certificates"]);
  if (certsFolder) result.certificates = listFilesInfo(certsFolder, false, false, false);

  const projectsFolder = getSubfolder(root, ["projects", "Projects"]);
  if (projectsFolder) result.projects = listProjectFilesInfo(projectsFolder);

  const iconsFolder =
    getSubfolder(root, ["project icon", "project icons", "Project Icon", "Project Icons"]) ||
    (projectsFolder ? getSubfolder(projectsFolder, ["project icon", "project icons"]) : null);
  if (iconsFolder) result.projectIcons = listFilesInfo(iconsFolder, false, false, false);

  const lastResumeMod = e && e.parameter && e.parameter.lastResumeMod ? String(e.parameter.lastResumeMod) : "";
  const lastProfileMod = e && e.parameter && e.parameter.lastProfileMod ? String(e.parameter.lastProfileMod) : "";

  const resumeFolder = getSubfolder(root, ["resume", "Resume"]);
  if (resumeFolder) {
    const files = listFilesInfo(resumeFolder, true, true, false, lastResumeMod);
    result.resume = files[0] || null;
  }

  const profileFolder = getSubfolder(root, ["profile", "Profile", "Profile photo"]);
  if (profileFolder) {
    const files = listFilesInfo(profileFolder, true, false, true, lastProfileMod);
    for (var i = 0; i < files.length; i++) {
      if (!result.profilePhoto && (files[i].imageBase64 || files[i].mimeType.indexOf("image/") === 0)) {
        result.profilePhoto = files[i];
      }
      if (!result.profileText && files[i].textContent) result.profileText = files[i].textContent;
    }
  }

  const skillsFiles = root.getFilesByName("Skills");
  if (skillsFiles.hasNext()) {
    const f = skillsFiles.next();
    if (f.getMimeType() === MimeType.GOOGLE_DOCS) {
      result.skillsText = DocumentApp.openById(f.getId()).getBody().getText();
    } else {
      result.skillsText = f.getBlob().getDataAsString();
    }
  }

  return jsonResponse(result);
}

function listProjectFilesInfo(folder) {
  const files = listFilesInfo(folder, true, false, false);
  for (var i = 0; i < files.length; i++) {
    const item = files[i];
    const text = item.textContent || "";
    const driveMatch =
      text.match(/https?:\/\/colab\.research\.google\.com\/drive\/([a-zA-Z0-9_-]+)/i) ||
      text.match(/https?:\/\/drive\.google\.com\/(?:drive\/folders|file\/d)\/([a-zA-Z0-9_-]+)/i);

    if (driveMatch && driveMatch[1]) {
      item.linkedDriveMeta = inspectLinkedDriveId(driveMatch[1], text);
    } else if (item.mimeType === "application/vnd.google-apps.shortcut") {
      try {
        const sc = DriveApp.getFileById(item.id);
        const targetId = sc.getTargetId ? sc.getTargetId() : "";
        if (targetId) {
          item.webViewLink = "https://drive.google.com/file/d/" + targetId + "/view";
          item.linkedDriveMeta = inspectLinkedDriveId(targetId, "");
        }
      } catch (err) {
        // ignore shortcut resolution error
      }
    } else if (/\.ipynb$/i.test(item.name || "")) {
      try {
        const f = DriveApp.getFileById(item.id);
        item.linkedDriveMeta = {
          name: item.name,
          ipynbJson: f.getBlob().getDataAsString().slice(0, 60000),
        };
      } catch (err) {
        // ignore
      }
    }
  }
  return files;
}

function inspectLinkedDriveId(targetId, sourceText) {
  try {
    if (/\/folders\//i.test(sourceText)) {
      const folder = DriveApp.getFolderById(targetId);
      const fileNames = [];
      let readmeText = "";
      const it = folder.getFiles();
      while (it.hasNext() && fileNames.length < 30) {
        const cf = it.next();
        const cname = cf.getName();
        fileNames.push(cname);
        if (!readmeText && /^readme/i.test(cname)) {
          if (cf.getMimeType() === MimeType.GOOGLE_DOCS) {
            readmeText = DocumentApp.openById(cf.getId()).getBody().getText().slice(0, 2000);
          } else if (cf.getMimeType().indexOf("text/") === 0) {
            readmeText = cf.getBlob().getDataAsString().slice(0, 2000);
          }
        }
      }
      return {
        kind: "folder",
        name: folder.getName(),
        description: folder.getDescription() || "",
        fileNames: fileNames,
        readmeText: readmeText,
      };
    }

    const f = DriveApp.getFileById(targetId);
    const mime = f.getMimeType();
    const meta = {
      kind: "file",
      name: f.getName(),
      mimeType: mime,
      description: f.getDescription() || "",
      fileNames: [f.getName()],
    };
    if (/\.ipynb$/i.test(f.getName()) || mime === "application/vnd.google.colaboratory") {
      try {
        const nb = JSON.parse(f.getBlob().getDataAsString());
        const slimCells = (nb.cells || []).slice(0, 20).map(function (c) {
          return { cell_type: c.cell_type, source: c.source };
        });
        meta.ipynbJson = JSON.stringify({ cells: slimCells }).slice(0, 8000);
      } catch (e) {
        meta.ipynbJson = "";
      }
    }
    return meta;
  } catch (err) {
    return null;
  }
}

function serveSingleFile(root, fileId) {
  try {
    const file = DriveApp.getFileById(fileId);
    if (!isInsideFolder(file, PORTFOLIO_ROOT_FOLDER_ID)) {
      return jsonResponse({ error: "Access denied: file is outside portfolio folder." });
    }
    const mime = file.getMimeType();
    let blob = file.getBlob();
    let outMime = mime;
    if (mime === MimeType.GOOGLE_DOCS || mime === MimeType.GOOGLE_SLIDES) {
      blob = file.getAs(MimeType.PDF);
      outMime = MimeType.PDF;
    }
    return jsonResponse({
      id: file.getId(),
      name: file.getName(),
      mimeType: outMime,
      modifiedTime: file.getLastUpdated().toISOString(),
      webViewLink: "https://drive.google.com/file/d/" + file.getId() + "/view",
      base64: Utilities.base64Encode(blob.getBytes()),
    });
  } catch (err) {
    return jsonResponse({ error: String(err && err.message ? err.message : err) });
  }
}

function isInsideFolder(file, targetFolderId) {
  const visited = {};
  const queue = [];
  const parents = file.getParents();
  while (parents.hasNext()) queue.push(parents.next());
  while (queue.length > 0) {
    const folder = queue.shift();
    const id = folder.getId();
    if (id === targetFolderId) return true;
    if (visited[id]) continue;
    visited[id] = true;
    const up = folder.getParents();
    while (up.hasNext()) queue.push(up.next());
  }
  return false;
}

function getSubfolder(parent, names) {
  const wanted = {};
  for (var i = 0; i < names.length; i++) {
    wanted[names[i].toLowerCase()] = true;
  }
  const it = parent.getFolders();
  while (it.hasNext()) {
    const f = it.next();
    if (wanted[f.getName().toLowerCase()]) return f;
  }
  return null;
}

function listFilesInfo(folder, includeDocText, includePdfBase64, includeImageBase64, skipBase64IfMod) {
  const files = [];
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const mime = f.getMimeType();
    const modIso = f.getLastUpdated().toISOString();
    const item = {
      id: f.getId(),
      name: f.getName(),
      mimeType: mime,
      webViewLink: "https://drive.google.com/file/d/" + f.getId() + "/view",
      modifiedTime: modIso,
    };

    const unchanged = skipBase64IfMod && skipBase64IfMod === modIso;

    if (includeDocText) {
      if (mime === MimeType.GOOGLE_DOCS) {
        item.textContent = DocumentApp.openById(f.getId()).getBody().getText();
      } else if (mime.indexOf("text/") === 0) {
        item.textContent = f.getBlob().getDataAsString();
      }
    }

    if (includePdfBase64 && !unchanged) {
      if (mime === MimeType.PDF) {
        item.pdfBase64 = Utilities.base64Encode(f.getBlob().getBytes());
      } else if (mime === MimeType.GOOGLE_DOCS) {
        item.pdfBase64 = Utilities.base64Encode(f.getAs(MimeType.PDF).getBytes());
      }
    }

    if (includeImageBase64 && !unchanged && mime.indexOf("image/") === 0) {
      item.imageBase64 = Utilities.base64Encode(f.getBlob().getBytes());
    }

    files.push(item);
  }

  files.sort(function (a, b) {
    return new Date(b.modifiedTime) - new Date(a.modifiedTime);
  });
  return files;
}

function jsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
