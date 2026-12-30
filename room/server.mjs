// SPDX-License-Identifier: GPL-3.0-or-later
// 协作房间的本地服务端。只监听 127.0.0.1。
// 启动：node server.mjs   然后打开 http://127.0.0.1:47810
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ROOT, listRooms, listArchived, readRoom, post, createRoom, archiveRoom, unarchiveRoom } from "./room.mjs";
import { initNotify, scan, recentEvents, runStatus, quotaStatus, markSeen, killRun, bootstrapAgent, compactAgySession, handoverAgySession } from "./notify.mjs";
import { ensureConfigInitialized, hasAnyConfiguredMember, loadCfg, isPaused, setPaused, roomModesSummary, readRoomPresence, readRoomSessionSizes, getRoomConfigView, validateAndSaveRoomConfig, markRoomArchived, markRoomUnarchived, getUser, getAllMembers, getMember, saveMembersConfig, getModelPresets, saveModelPresets, getQuotaPanelConfig, saveQuotaPanelConfig, readCodexModelsCache, validateNewRoomCwd, initNewRoomConfig, DEFAULT_AUTO_CONNECT_IDS, DRIVER_MODEL_RULES, DRIVER_EFFORTS, DRIVER_PERMISSIONS, BOOTSTRAP_DRIVERS, ROOM_DIR } from "./config.mjs";
import { queryQuotaPanel, probeClaudeQuota, buildClaudeStatusLineSnippet } from "./quota-panel.mjs";
import { gitStatus, gitPull, gitPush, gitSave, readGitCfg } from "./git.mjs";
import { buildOnboarding } from "./onboarding.mjs";
import { readPreviewFile, readRawImageFile, saveUploadedFile, MAX_UPLOAD_BYTES, locateInExplorer, openWithDefaultApp } from "./files.mjs";

const PORT = +(process.env.ROOM_PORT || 47810);
const HERE = path.dirname(fileURLToPath(import.meta.url));
// 2026-12-11：桌面面板会自己拉起 server.mjs，那条路径的环境变量不受控（之前导致
// 重启后只监听 127.0.0.1、远程失效）。因此把远程配置落到文件：
//   优先级 环境变量 > server.env.json > 内置默认
const ENV_FILE = path.join(HERE, "server.env.json");
let FILE_ENV = {};
try { FILE_ENV = JSON.parse(fs.readFileSync(ENV_FILE, "utf8")) || {}; } catch {}
const envGet = (k, d) => {
  const v = process.env[k];
  if (typeof v === "string" && v.trim()) return v.trim();
  const f = FILE_ENV[k];
  if (typeof f === "string" && f.trim()) return f.trim();
  return d;
};
// 默认只听本机；ROOM_BIND=0.0.0.0 才对外（手机/隧道用）。
const HOST = envGet("ROOM_BIND", "127.0.0.1");
const BOOT_ID = `${Date.now()}-${process.pid}`;
// 2026-12-09：手机经 Tailscale 访问时 Host 头是 tailnet IP / 机器名，
// 用 ROOM_EXTRA_HOSTS 追加（逗号分隔，写 host:port，不带协议）。
// 2026-12-09：公网入口（隧道）用 cookie 门禁；本机直连不受影响。
const PUBLIC_HOST = String(envGet("ROOM_PUBLIC_HOST", "")).toLowerCase();
const ROOM_TOKEN = String(envGet("ROOM_TOKEN", ""));
const AUTH_COOKIE = "room_auth";

const OK_HOSTS = new Set([
  `127.0.0.1:${PORT}`,
  `localhost:${PORT}`,
  ...(PUBLIC_HOST ? [PUBLIC_HOST, `${PUBLIC_HOST}:${PORT}`, `${PUBLIC_HOST}:443`] : []),
  ...String(envGet("ROOM_EXTRA_HOSTS", "")).split(",").map(s => s.trim()).filter(Boolean),
]);

function hostName(h) { return String(h || "").split(":")[0].toLowerCase(); }
function isLoopbackHost(h) { const n = hostName(h); return n === "127.0.0.1" || n === "localhost" || n === "::1"; }
function publicHostMatch(req) {
  if (!PUBLIC_HOST) return false;
  const h = hostName(req.headers["x-forwarded-host"] || req.headers.host);
  return h === PUBLIC_HOST;
}
function authCookieOk(req) {
  const raw = String(req.headers.cookie || "");
  const want = AUTH_COOKIE + "=" + encodeURIComponent(ROOM_TOKEN);
  return raw.split(/;\s*/).some(p => p === want);
}
// 2026-12-09：公网入口（手机）只放行"看帖 + 发帖 + 刷新"用到的接口，
// 其余能读写本机文件、改配置、起进程的接口一律只对 loopback 开放。
const PUBLIC_BLOCKED = new Set([
  "/api/open", "/api/file", "/api/raw-file", "/api/upload", "/api/git", "/api/members", "/api/room-config",
  "/api/quota-settings", "/api/quota-claude-probe", "/api/run/kill", "/api/session/bootstrap", "/api/session/compact", "/api/session/handover",
  "/api/pause", "/api/room/archive", "/api/room/unarchive", "/api/new", "/api/model-presets", "/api/codex-cache",
]);
function isBlockedPublic(req, pathname) {
  if (isLoopbackHost(req.headers.host)) return false;
  return PUBLIC_BLOCKED.has(pathname);
}

// 2026-12-11：未登录时给一个能直接输入的登录页（手机友好），不再甩裸 JSON。
function renderLoginPage(errMsg) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>协作房间 · 登录</title>
<style>
  :root{color-scheme:light dark}
  body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;
       background:#14161a;color:#e8e8e8;font:16px/1.6 system-ui,"Microsoft YaHei",sans-serif}
  form{width:min(340px,88vw);background:#1c1f24;border:1px solid #2c3138;border-radius:12px;padding:22px}
  h1{margin:0 0 4px;font-size:17px}
  p{margin:0 0 16px;color:#8b939c;font-size:13px}
  input{width:100%;box-sizing:border-box;padding:11px 12px;border-radius:8px;border:1px solid #2c3138;
        background:#14161a;color:#e8e8e8;font-size:16px}
  button{margin-top:12px;width:100%;padding:11px;border:0;border-radius:8px;background:#3a6ea5;color:#fff;
         font-size:15px;cursor:pointer}
  .err{margin-top:12px;color:#e07b7b;font-size:13px;min-height:18px}
</style></head><body>
<form method="POST" action="/_login">
  <h1>协作房间</h1>
  <p>输入访问口令进入</p>
  <input type="password" name="k" autofocus autocomplete="current-password" placeholder="访问口令">
  <button type="submit">进入</button>
  <div class="err">${errMsg || ""}</div>
</form></body></html>`;
}

function needsAuth(req) {
  if (!ROOM_TOKEN) return false;
  if (publicHostMatch(req)) return true;
  return !isLoopbackHost(req.headers.host); // 非本机 Host 一律要登录
}
fs.mkdirSync(ROOT, { recursive: true });
const INIT_STATE = ensureConfigInitialized();
if (INIT_STATE.created) console.log(`首次运行，已自动初始化配置：${INIT_STATE.path}`);

const clients = new Set();
// 20 秒一条 SSE 注释帧：Cloudflare 免费版 100s 空闲断连、运营商 NAT 30~90s 清理静默连接。
setInterval(() => {
  for (const c of clients) {
    try { c.write(":\n\n"); } catch { clients.delete(c); }
  }
}, 20000).unref();
let timer = null;
const changedRooms = new Set();
let listChanged = false;
function broadcast(payload) {
  const line = `data: ${JSON.stringify(payload)}\n\n`;
  for (const c of clients) c.write(line);
}
initNotify();
fs.watch(ROOT, (_ev, filename) => {
  if (typeof filename === "string") {
    if (filename.endsWith(".lock")) return;
    if (filename.endsWith(".md")) changedRooms.add(filename.slice(0, -3));
    else listChanged = true;
  } else {
    listChanged = true;
  }
  clearTimeout(timer);
  timer = setTimeout(() => {
    try { scan(); } catch (e) { console.error("提醒扫描出错：", e.message); }
    const rs = [...changedRooms];
    const hasList = listChanged;
    changedRooms.clear();
    listChanged = false;
    if (rs.length) {
      for (const rn of rs) broadcast({ room: rn });
      if (hasList) broadcast({ list: true });
    } else {
      broadcast({ list: true });
    }
  }, 150);
});

function send(res, code, obj) { res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); }
function body(req) {
  return new Promise((ok, bad) => {
    let s = ""; req.setEncoding("utf8");
    req.on("data", d => { s += d; if (s.length > 64000) { bad(new Error("太长")); req.destroy(); } });
    req.on("end", () => { try { ok(JSON.parse(s || "{}")); } catch { bad(new Error("不是 JSON")); } });
  });
}
function rawBody(req, maxBytes = MAX_UPLOAD_BYTES) {
  return new Promise((ok, bad) => {
    const chunks = [];
    let total = 0;
    let failed = false;
    req.on("data", chunk => {
      if (failed) return;
      total += chunk.length;
      if (total > maxBytes) {
        failed = true;
        const e = new Error(`文件超过 ${Math.round(maxBytes / 1024 / 1024)} MB 上限`);
        e.status = 413;
        bad(e);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => { if (!failed) ok(Buffer.concat(chunks)); });
    req.on("error", err => { if (!failed) { failed = true; bad(err); } });
  });
}

http.createServer(async (req, res) => {
  // 只认本机地址，挡掉别的网页借浏览器往这里发请求
  if (!OK_HOSTS.has(req.headers.host)) return send(res, 403, { error: "host" });
  // 登录入口：GET /_login?k=<ROOM_TOKEN> → 下发 cookie 并跳回首页（手机扫码即可）
  // 登录入口：GET /_login?k=<ROOM_TOKEN>（扫码/直链）或 POST /_login（表单）
  if (new URL(req.url, "http://x").pathname === "/_login") {
    const u0 = new URL(req.url, "http://x");
    let token = u0.searchParams.get("k") || "";
    if (req.method === "POST") {
      let raw = "";
      try { raw = await new Promise(ok => { let s = ""; req.setEncoding("utf8"); req.on("data", d => { s += d; if (s.length > 4096) req.destroy(); }); req.on("end", () => ok(s)); }); } catch {}
      try { token = new URLSearchParams(raw).get("k") || ""; } catch {}
    }
    const okToken = Boolean(ROOM_TOKEN) && token === ROOM_TOKEN;
    if (!okToken) {
      if (req.method === "POST") {
        res.writeHead(401, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        return res.end(renderLoginPage("口令不正确"));
      }
      return send(res, 401, { error: "token" });
    }
    const secure = String(req.headers["x-forwarded-proto"] || "").toLowerCase() === "https" ? "; Secure" : "";
    res.writeHead(302, {
      "set-cookie": AUTH_COOKIE + "=" + encodeURIComponent(ROOM_TOKEN) + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000" + secure,
      location: "/",
    });
    return res.end();
  }
  if (isBlockedPublic(req, new URL(req.url, "http://x").pathname)) {
    return send(res, 403, { error: "endpoint-blocked-for-public" });
  }
  if (needsAuth(req) && !authCookieOk(req)) {
    const isHtml = req.method === "GET" && (new URL(req.url, "http://x").pathname === "/" || /\.html|text\/html|\*\/\*/.test(String(req.headers.accept || "")));
    if (isHtml) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      return res.end(renderLoginPage(""));
    }
    return send(res, 401, { error: "auth" });
  }
  if (req.method === "POST" && req.headers.origin && !OK_HOSTS.has(req.headers.origin.replace(/^https?:\/\//, ""))) return send(res, 403, { error: "origin" });
  const u = new URL(req.url, "http://x");
  try {
    if (req.method === "GET" && u.pathname === "/") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": "frame-ancestors 'self' http://127.0.0.1:47812",
      });
      return res.end(fs.readFileSync(path.join(HERE, "index.html")));
    }
    if (req.method === "GET" && u.pathname === "/api/notify") return send(res, 200, recentEvents());
    if (req.method === "GET" && u.pathname === "/api/status") {
      const c = loadCfg();
      const names = listRooms().map(r => r.name);
      const qRoom = u.searchParams.get("room");
      const validRoom = qRoom && names.includes(qRoom) ? qRoom : null;
      return send(res, 200, {
        bootId: BOOT_ID,
        firstRun: INIT_STATE.created,
        needsSetup: !hasAnyConfiguredMember(c),
        paused: isPaused(c),
        user: getUser(c),
        members: getAllMembers(c),
        modelPresets: getModelPresets(c),
        modelRules: DRIVER_MODEL_RULES,
        driverEfforts: DRIVER_EFFORTS,
        driverPermissions: DRIVER_PERMISSIONS,
        bootstrapDrivers: [...BOOTSTRAP_DRIVERS],
        defaultAutoConnect: [...DEFAULT_AUTO_CONNECT_IDS],
        codexCache: readCodexModelsCache(c),
        quotaPanel: getQuotaPanelConfig(c),
        runs: runStatus(),
        quota: quotaStatus(),
        modes: roomModesSummary(c, names),
        presence: validRoom ? readRoomPresence(validRoom, c) : {},
        sessionSizes: validRoom ? readRoomSessionSizes(c, validRoom) : {},
      });
    }
    if (req.method === "GET" && u.pathname === "/api/members") {
      const c = loadCfg();
      return send(res, 200, { user: getUser(c), members: getAllMembers(c) });
    }
    if (req.method === "POST" && u.pathname === "/api/members") {
      const b = await body(req);
      const saved = saveMembersConfig(b);
      broadcast({ list: true, membersChanged: true });
      return send(res, 200, saved);
    }
    if (req.method === "GET" && u.pathname === "/api/model-presets") {
      const c = loadCfg();
      return send(res, 200, { modelPresets: getModelPresets(c), modelRules: DRIVER_MODEL_RULES, codexCache: readCodexModelsCache(c) });
    }
    if (req.method === "GET" && u.pathname === "/api/codex-cache") {
      return send(res, 200, readCodexModelsCache(loadCfg()));
    }
    if (req.method === "POST" && u.pathname === "/api/model-presets") {
      const b = await body(req);
      const saved = saveModelPresets(b);
      broadcast({ list: true, presetsChanged: true });
      return send(res, 200, saved);
    }
    if (req.method === "GET" && u.pathname === "/api/quota-panel") {
      const force = u.searchParams.get("force") === "1" || u.searchParams.get("force") === "true";
      const data = await queryQuotaPanel(loadCfg(), { force });
      return send(res, 200, data);
    }
    if (req.method === "POST" && u.pathname === "/api/quota-claude-probe") {
      const result = await probeClaudeQuota(loadCfg());
      const { status, ...payload } = result;
      return send(res, status || 200, payload);
    }
    if (req.method === "GET" && u.pathname === "/api/quota-settings") {
      const c = loadCfg();
      const nodeExe = typeof c.nodeExe === "string" && c.nodeExe.trim() ? c.nodeExe.trim() : process.execPath;
      return send(res, 200, {
        quotaPanel: getQuotaPanelConfig(c),
        claudeStatusLine: buildClaudeStatusLineSnippet(ROOM_DIR, nodeExe),
      });
    }
    if (req.method === "POST" && u.pathname === "/api/quota-settings") {
      const b = await body(req);
      const saved = saveQuotaPanelConfig(b);
      broadcast({ list: true, quotaConfigChanged: true });
      return send(res, 200, saved);
    }
    if (req.method === "POST" && u.pathname === "/api/pause") {
      const b = await body(req);
      if (typeof b.paused !== "boolean") return send(res, 400, { error: "paused 必须是布尔值" });
      const next = setPaused(b.paused);
      broadcast({ list: true });
      return send(res, 200, { ok: true, paused: next });
    }
    if (req.method === "GET" && u.pathname === "/api/onboarding") {
      const room = u.searchParams.get("room");
      const ai = u.searchParams.get("ai");
      const kind = u.searchParams.get("kind");
      const roomData = readRoom(room);
      return send(res, 200, buildOnboarding({ room, ai, kind, cfg: loadCfg(), roomData }));
    }
    if (req.method === "GET" && u.pathname === "/api/room-config") {
      const room = u.searchParams.get("room");
      readRoom(room);
      const activeNames = listRooms().map(r => r.name);
      return send(res, 200, getRoomConfigView(loadCfg(), room, activeNames));
    }
    if (req.method === "POST" && u.pathname === "/api/room-config") {
      const b = await body(req);
      if (!b.room) return send(res, 400, { error: "缺少 room 参数" });
      readRoom(b.room);
      const activeNames = listRooms().map(r => r.name);
      const view = validateAndSaveRoomConfig(b.room, b.cfg, { activeRoomNames: activeNames, force: !!b.force });
      return send(res, 200, view);
    }
    if (req.method === "POST" && u.pathname === "/api/room/archive") {
      const b = await body(req);
      if (!b.room) return send(res, 400, { error: "缺少 room 参数" });
      if (runStatus().some(r => r.room === b.room)) {
        return send(res, 409, { error: `房间「${b.room}」有任务正在运行，请等任务结束后再归档` });
      }
      archiveRoom(b.room);
      markRoomArchived(b.room);
      broadcast({ list: true });
      return send(res, 200, { ok: true });
    }
    if (req.method === "POST" && u.pathname === "/api/room/unarchive") {
      const b = await body(req);
      if (!b.room) return send(res, 400, { error: "缺少 room 参数" });
      unarchiveRoom(b.room);
      markSeen(b.room, readRoom(b.room).latest);
      markRoomUnarchived(b.room);
      broadcast({ list: true });
      return send(res, 200, { ok: true });
    }
    if (req.method === "POST" && u.pathname === "/api/run/kill") {
      const b = await body(req);
      if (!b.key) return send(res, 400, { error: "缺少 key 参数" });
      return send(res, 200, killRun(b.key));
    }
    if (req.method === "POST" && u.pathname === "/api/session/bootstrap") {
      const b = await body(req);
      if (!b.room) return send(res, 400, { error: "缺少 room 参数" });
      const ai = typeof b.ai === "string" && b.ai.trim() ? b.ai.trim() : "GPT";
      const mem = getMember(loadCfg(), ai);
      if (!mem) return send(res, 400, { error: "未知成员：" + ai });
      if (!BOOTSTRAP_DRIVERS.has(mem.driver)) return send(res, 400, { error: `${mem.name} (${ai}) 的驱动为 ${mem.driver}，不支持新建专用会话` });
      const ret = bootstrapAgent(b.room, ai, {
        onBound: info => broadcast({ list: true, bootstrap: { ...info, bound: true, done: false } }),
        onDone: info => broadcast({ list: true, bootstrap: { ...info, done: true } }),
      });
      return send(res, 200, ret);
    }
    if (req.method === "POST" && u.pathname === "/api/session/compact") {
      const b = await body(req);
      if (!b.room) return send(res, 400, { error: "缺少 room 参数" });
      const ai = typeof b.ai === "string" && b.ai.trim() ? b.ai.trim() : "Gemini";
      const ret = await compactAgySession(b.room, ai);
      broadcast({ list: true });
      return send(res, 200, ret);
    }
    if (req.method === "POST" && u.pathname === "/api/session/handover") {
      const b = await body(req);
      if (!b.room) return send(res, 400, { error: "缺少 room 参数" });
      const ai = typeof b.ai === "string" && b.ai.trim() ? b.ai.trim() : "Gemini";
      const ret = handoverAgySession(b.room, ai, {
        onBound: info => broadcast({ list: true, bootstrap: { ...info, bound: true, done: false } }),
        onDone: info => broadcast({ list: true, bootstrap: { ...info, done: true } }),
      });
      broadcast({ list: true });
      return send(res, 200, ret);
    }
    if (req.method === "GET" && u.pathname === "/api/file") {
      const activeNames = listRooms().map(r => r.name);
      return send(res, 200, readPreviewFile(u.searchParams.get("path"), loadCfg(), activeNames));
    }
    if (req.method === "GET" && u.pathname === "/api/raw-file") {
      const activeNames = listRooms().map(r => r.name);
      const img = readRawImageFile(u.searchParams.get("path"), loadCfg(), activeNames);
      res.writeHead(200, {
        "content-type": img.mime,
        "content-length": String(img.size),
        "cache-control": "private, max-age=60",
        "x-content-type-options": "nosniff",
      });
      return res.end(img.buffer);
    }
    if (req.method === "POST" && u.pathname === "/api/upload") {
      const room = String(u.searchParams.get("room") || "").trim();
      if (!room) return send(res, 400, { error: "缺少 room 参数" });
      readRoom(room);
      const filename = String(u.searchParams.get("name") || "").trim();
      const buf = await rawBody(req, MAX_UPLOAD_BYTES);
      return send(res, 200, saveUploadedFile({ room, filename, buffer: buf, cfg: loadCfg() }));
    }
    if (req.method === "POST" && u.pathname === "/api/open") {
      const b = await body(req);
      const activeNames = listRooms().map(r => r.name);
      const dryrun = u.searchParams.has("dryrun") && u.searchParams.get("dryrun") !== "0" || b.dryrun === true;
      const action = b.action === "open" ? "open" : "reveal";
      if (action === "open") return send(res, 200, openWithDefaultApp(b.path, loadCfg(), activeNames, { dryrun }));
      return send(res, 200, locateInExplorer(b.path, loadCfg(), activeNames, { dryrun }));
    }
    if (req.method === "GET" && u.pathname === "/api/git") {
      const room = String(u.searchParams.get("room") || "").trim();
      const c = loadCfg();
      if (!room || !c.rooms || !c.rooms[room]) return send(res, 400, { error: "未知房间：" + room });
      const st = await gitStatus(c, room);
      return send(res, 200, { ok: true, room, config: readGitCfg(c, room), status: st });
    }
    if (req.method === "POST" && u.pathname === "/api/git") {
      const b = await body(req);
      const room = String(b.room || "").trim();
      const c = loadCfg();
      if (!room || !c.rooms || !c.rooms[room]) return send(res, 400, { error: "未知房间：" + room });
      try {
        if (b.action === "save") return send(res, 200, await gitSave(c, room, b));
        if (b.action === "pull") return send(res, 200, await gitPull(c, room));
        if (b.action === "push") return send(res, 200, await gitPush(c, room, b.message));
        return send(res, 400, { error: "action 只能是 save / pull / push" });
      } catch (e) {
        return send(res, 500, { error: String(e && e.message || e) });
      }
    }
    if (req.method === "GET" && u.pathname === "/api/rooms") {
      return send(res, 200, u.searchParams.get("archived") === "1" ? listArchived() : listRooms());
    }
    if (req.method === "GET" && u.pathname === "/api/room") {
      return send(res, 200, readRoom(u.searchParams.get("name"), +(u.searchParams.get("since") || 0), { archived: u.searchParams.get("archived") === "1" }));
    }
    if (req.method === "GET" && u.pathname === "/api/events") {
      // 2026-12-09：SSE 过隧道会断流——补 retry、禁缓冲头，并由全局心跳保活。
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        "x-accel-buffering": "no",
        connection: "keep-alive",
      });
      res.write("retry: 3000\n\n");
      res.write(`data: ${JSON.stringify({ hello: true, bootId: BOOT_ID })}\n\n`);
      clients.add(res); req.on("close", () => clients.delete(res)); return;
    }
    if (req.method === "POST" && u.pathname === "/api/post") {
      const b = await body(req);
      const userId = getUser(loadCfg()).id;
      return send(res, 200, { n: post(b.room, { from: userId, to: Array.isArray(b.to) ? b.to : [], text: b.text }) });
    }
    if (req.method === "POST" && u.pathname === "/api/new") {
      const b = await body(req);
      const cleanCwd = validateNewRoomCwd(b.cwd, Boolean(b.createCwd));
      createRoom(b.room, b.title);
      markSeen(b.room, 0);
      const wantAuto = b.autoConnect !== false;
      let readyImmediately = [];
      let bootstrapStarted = [];
      let bootstrapQueued = [];
      let bootstrapFailed = [];
      let skipped = [];
      if (wantAuto || cleanCwd || (typeof b.autonomy === "string" && b.autonomy.trim())) {
        const autoIds = wantAuto
          ? (Array.isArray(b.autoConnect) ? b.autoConnect : null)
          : [];
        const initRes = initNewRoomConfig(b.room, {
          cwd: cleanCwd,
          createCwd: Boolean(b.createCwd),
          autonomy: typeof b.autonomy === "string" ? b.autonomy : "",
          autoConnectIds: autoIds,
        });
        readyImmediately = initRes.readyImmediately;
        skipped = initRes.skipped;

        // 按驱动分组：不同驱动并发启动，同驱动（如 Gemini 与 GeminiCLI 同用 agy）错峰串行防冲突
        const byDriver = new Map();
        for (const item of initRes.toBootstrap) {
          const list = byDriver.get(item.driver) || [];
          list.push(item.ai);
          byDriver.set(item.driver, list);
        }
        const launchChain = (aiList, idx) => {
          if (idx >= aiList.length) return;
          const ai = aiList[idx];
          let chained = false;
          const triggerNext = () => {
            if (chained) return;
            chained = true;
            if (idx + 1 < aiList.length) setTimeout(() => launchChain(aiList, idx + 1), 1500);
          };
          try {
            bootstrapAgent(b.room, ai, {
              onBound: info => {
                broadcast({ list: true, bootstrap: { ...info, bound: true, done: false } });
                triggerNext();
              },
              onDone: info => {
                broadcast({ list: true, bootstrap: { ...info, done: true } });
                triggerNext();
              },
            });
            if (idx === 0) bootstrapStarted.push(ai);
          } catch (err) {
            bootstrapFailed.push({ ai, error: String(err?.message || err) });
            triggerNext();
          }
        };
        for (const aiList of byDriver.values()) {
          if (aiList.length > 1) bootstrapQueued.push(...aiList.slice(1));
          launchChain(aiList, 0);
        }
      }
      broadcast({ list: true });
      return send(res, 200, {
        ok: true,
        room: b.room,
        readyImmediately,
        bootstrapStarted,
        bootstrapQueued,
        bootstrapFailed,
        skipped,
      });
    }
    send(res, 404, { error: "not found" });
  } catch (e) { send(res, e.status || 400, { error: e.message, ...(e.conflicts ? { conflicts: e.conflicts } : {}) }); }
}).listen(PORT, HOST, () => console.log(`房间小窗口：http://${HOST}:${PORT}`));
