// SPDX-License-Identifier: GPL-3.0-or-later
// 白名单只读文件预览与资源管理器定位模块（F2 第三批 E2，2026-12-01）
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { DEFAULT_ROOM_DIR } from "./config.mjs";

export const ALLOWED_PREVIEW_EXTS = new Set([".md", ".txt", ".json", ".log", ".mjs"]);
export const ALLOWED_OPEN_DEFAULT_EXTS = new Set([".md", ".txt", ".log"]);
export const IMAGE_MIME_TYPES = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
};
export const MAX_PREVIEW_BYTES = 512 * 1024;
export const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
const FORBIDDEN_RE = /['"\r\n\0]/;

export function isImageExt(ext) {
  return Boolean(IMAGE_MIME_TYPES[String(ext || "").toLowerCase()]);
}

function realPathSafe(p) {
  const fn = fs.realpathSync.native || fs.realpathSync;
  return fn(p);
}

function normWin(p) {
  return p.replace(/[\\/]+$/, "").toLowerCase();
}

// 收集白名单根目录：应用根目录 + 所有未归档房间的 cwd 和 extraDirs
export function collectWhitelistRoots(cfg, activeRoomNames) {
  const rawRoots = [DEFAULT_ROOM_DIR];
  for (const rn of activeRoomNames || []) {
    const rc = cfg?.rooms?.[rn];
    if (!rc || rc.archived) continue;
    if (typeof rc.cwd === "string" && rc.cwd.trim()) rawRoots.push(rc.cwd.trim());
    if (Array.isArray(rc.extraDirs)) {
      for (const d of rc.extraDirs) if (typeof d === "string" && d.trim()) rawRoots.push(d.trim());
    }
  }
  const realRoots = [];
  const seen = new Set();
  for (const r of rawRoots) {
    try {
      const rp = realPathSafe(path.resolve(r));
      const key = normWin(rp);
      if (!seen.has(key)) { seen.add(key); realRoots.push(rp); }
    } catch {}
  }
  return realRoots;
}

export function resolveWhitelistedPath(rawPath, cfg, activeRoomNames) {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    const e = new Error("缺少 path 参数"); e.status = 400; throw e;
  }
  const s = rawPath.trim();
  if (FORBIDDEN_RE.test(s) || !/^[A-Za-z]:[\\/]/.test(s)) {
    const e = new Error("路径格式非法（须为 Windows 绝对路径且不含引号/换行）"); e.status = 400; throw e;
  }
  const resolved = path.resolve(s);
  let real;
  try { real = realPathSafe(resolved); }
  catch { const e = new Error("路径不存在：" + resolved); e.status = 404; throw e; }

  const roots = collectWhitelistRoots(cfg, activeRoomNames);
  const pLow = normWin(real);
  const ok = roots.some(root => {
    const rLow = normWin(root);
    return pLow === rLow || pLow.startsWith(rLow + "\\");
  });
  if (!ok) {
    const e = new Error("路径不在允许的白名单目录内：" + real); e.status = 403; throw e;
  }
  return real;
}

export function readPreviewFile(rawPath, cfg, activeRoomNames) {
  const real = resolveWhitelistedPath(rawPath, cfg, activeRoomNames);
  const st = fs.statSync(real);
  if (!st.isFile()) { const e = new Error("目标不是文件（可使用资源管理器定位）：" + real); e.status = 400; throw e; }
  const ext = path.extname(real).toLowerCase();
  if (isImageExt(ext)) {
    if (st.size > MAX_UPLOAD_BYTES) {
      const e = new Error(`图片大小 ${Math.round(st.size / 1024 / 1024)} MB 超过预览上限`);
      e.status = 413; throw e;
    }
    return {
      path: real,
      name: path.basename(real),
      ext,
      isImage: true,
      canOpenDefault: false,
      size: st.size,
      content: "",
    };
  }
  if (!ALLOWED_PREVIEW_EXTS.has(ext)) {
    const e = new Error(`不支持预览 ${ext || "无扩展名"} 文件（支持图片及 ${[...ALLOWED_PREVIEW_EXTS].join(" / ")}）`);
    e.status = 400; throw e;
  }
  if (st.size > MAX_PREVIEW_BYTES) {
    const e = new Error(`文件大小 ${Math.round(st.size / 1024)} KB 超过 512 KB 预览上限`);
    e.status = 413; throw e;
  }
  return {
    path: real,
    name: path.basename(real),
    ext,
    isImage: false,
    canOpenDefault: ALLOWED_OPEN_DEFAULT_EXTS.has(ext),
    size: st.size,
    content: fs.readFileSync(real, "utf8"),
  };
}

export function readRawImageFile(rawPath, cfg, activeRoomNames) {
  const real = resolveWhitelistedPath(rawPath, cfg, activeRoomNames);
  const st = fs.statSync(real);
  if (!st.isFile()) { const e = new Error("目标不是文件"); e.status = 400; throw e; }
  const ext = path.extname(real).toLowerCase();
  const mime = IMAGE_MIME_TYPES[ext];
  if (!mime) { const e = new Error("仅允许读取常见图片格式"); e.status = 403; throw e; }
  if (st.size > MAX_UPLOAD_BYTES) { const e = new Error("图片超过大小上限"); e.status = 413; throw e; }
  return { path: real, name: path.basename(real), ext, mime, size: st.size, buffer: fs.readFileSync(real) };
}

function fmtUploadStamp() {
  const d = new Date();
  const z = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

function sanitizeUploadName(rawName) {
  const base = path.basename(String(rawName || "").replace(/\\/g, "/")).trim();
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/^[.\s]+|[.\s]+$/g, "");
  const extRaw = path.extname(cleaned);
  const ext = extRaw && extRaw.length <= 16 ? extRaw.replace(/[<>:"/\\|?*\x00-\x1f\s]/g, "") : "";
  let stem = ext ? cleaned.slice(0, -extRaw.length) : cleaned;
  stem = stem.replace(/^[.\s]+|[.\s]+$/g, "");
  const isGenericPaste = !stem || /^(image|blob|clipboard|pasted)$/i.test(stem);
  if (isGenericPaste) {
    stem = (isImageExt(ext) ? "截图_" : "文件_") + fmtUploadStamp();
  }
  if (stem.length > 90) stem = stem.slice(0, 90);
  return { stem, ext };
}

// 保存前端上传的图片/文件到当前房间工作目录的「上传文件」子目录
export function saveUploadedFile({ room, filename, buffer, cfg }) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const e = new Error("上传内容为空"); e.status = 400; throw e;
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    const e = new Error(`文件超过 ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)} MB 上限`); e.status = 413; throw e;
  }
  const rc = cfg?.rooms?.[room];
  let baseDir = "";
  let usedFallbackDir = false;
  if (typeof rc?.cwd === "string" && rc.cwd.trim()) {
    const cand = path.resolve(rc.cwd.trim());
    try {
      if (fs.existsSync(cand) && fs.statSync(cand).isDirectory()) baseDir = cand;
    } catch {}
  }
  if (!baseDir) {
    baseDir = DEFAULT_ROOM_DIR;
    usedFallbackDir = true;
  }
  const uploadDir = path.join(baseDir, "上传文件");
  fs.mkdirSync(uploadDir, { recursive: true });

  const { stem, ext } = sanitizeUploadName(filename);
  let finalName = stem + ext;
  let finalPath = path.join(uploadDir, finalName);
  if (fs.existsSync(finalPath)) {
    const stamp = fmtUploadStamp();
    finalName = `${stem}_${stamp}${ext}`;
    finalPath = path.join(uploadDir, finalName);
    let idx = 2;
    while (fs.existsSync(finalPath) && idx < 1000) {
      finalName = `${stem}_${stamp}_${idx}${ext}`;
      finalPath = path.join(uploadDir, finalName);
      idx += 1;
    }
  }
  fs.writeFileSync(finalPath, buffer);
  const realPath = realPathSafe(finalPath);
  return {
    ok: true,
    path: realPath,
    name: path.basename(realPath),
    dir: path.dirname(realPath),
    size: buffer.length,
    ext: ext.toLowerCase(),
    isImage: isImageExt(ext),
    usedFallbackDir,
  };
}

export function buildExplorerArgs(realPath) {
  return [`/select,${realPath}`];
}

// 仅在资源管理器中定位目标，绝不执行文件（F3b #41：去掉 windowsHide，避免资源管理器被 SW_HIDE 藏起）
export function locateInExplorer(rawPath, cfg, activeRoomNames, { dryrun = false } = {}) {
  const real = resolveWhitelistedPath(rawPath, cfg, activeRoomNames);
  const args = buildExplorerArgs(real);
  const isDry = Boolean(dryrun || process.env.ROOM_OPEN_DRYRUN === "1");
  if (!isDry) {
    const ch = spawn("explorer.exe", args, { detached: true, stdio: "ignore" });
    ch.unref();
  }
  return { ok: true, path: real, action: "reveal", args, dryrun: isDry };
}

// 用系统默认程序打开纯文本文件（F3b #40：仅开放 .md / .txt / .log，拒绝 .json / .mjs 等）
export function openWithDefaultApp(rawPath, cfg, activeRoomNames, { dryrun = false } = {}) {
  const real = resolveWhitelistedPath(rawPath, cfg, activeRoomNames);
  const st = fs.statSync(real);
  if (!st.isFile()) { const e = new Error("目标不是文件：" + real); e.status = 400; throw e; }
  const ext = path.extname(real).toLowerCase();
  if (!ALLOWED_OPEN_DEFAULT_EXTS.has(ext)) {
    const e = new Error(`不支持用默认程序打开 ${ext || "无扩展名"} 文件（仅开放 .md / .txt / .log）`);
    e.status = 403; throw e;
  }
  const isDry = Boolean(dryrun || process.env.ROOM_OPEN_DRYRUN === "1");
  if (!isDry) {
    const ch = spawn("explorer.exe", [real], { detached: true, stdio: "ignore" });
    ch.unref();
  }
  return { ok: true, path: real, action: "open", ext, dryrun: isDry };
}
