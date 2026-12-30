#!/usr/bin/env node
// tripo-bridge.mjs — 房间成员 Tripo：@Tripo <描述|本地图片路径> → 调 Tripo CLI 生成 3D 模型 → 回帖给文件路径
// 用法: node tripo-bridge.mjs --as=Tripo --room=my-room [--preset=game-mobile] [--model=tripo-p2] [--out-dir=...] [--timeout=1200]
// 依赖本机已登录的 tripo-cli（~/.tripo/config.json，国内站 cn 或海外站 ov 由 tripo login 决定）
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOM_CLI = path.join(HERE, "room.mjs");
const WAIT_CLI = path.join(HERE, "claude-wait.mjs");
const DEFAULT_CLI = path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "npm", "node_modules", "tripo-cli", "dist", "cli.js");
const CLI_JS = process.env.TRIPO_CLI_JS || DEFAULT_CLI;
const DEFAULT_OUT = path.join(process.cwd(), "exports", "tripo");

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const m = a.match(/^--([\w-]+)(?:=(.*))?$/s);
    if (!m) continue;
    if (m[2] !== undefined) o[m[1]] = m[2];
    else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) o[m[1]] = argv[++i];
    else o[m[1]] = true;
  }
  return o;
}

const A = parseArgs(process.argv.slice(2));
const AS = A.as || "Tripo";
const ROOM = A.room;
if (!ROOM) { console.error("缺少 --room=<房间名>"); process.exit(2); }
const PRESET = A.preset || "game-mobile";
const MODEL = A.model || "tripo-p2";
const OUT_DIR = A["out-dir"] || DEFAULT_OUT;
const TIMEOUT_SEC = Number(A.timeout || 1500);
const POLL = Number(A.poll || 30);

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function readRoom(since) {
  const r = spawnSync(process.execPath, [ROOM_CLI, "read", ROOM, "--since=" + since], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw new Error("read 失败: " + (r.stderr || "").slice(0, 200));
  return r.stdout || "";
}

function postToRoom(text) {
  const tmp = path.join(os.tmpdir(), "tripo-post-" + Date.now() + ".md");
  fs.writeFileSync(tmp, text, "utf8");
  try {
    const r = spawnSync(process.execPath, [ROOM_CLI, "post", ROOM, "--from=" + AS, "--file=" + tmp], { encoding: "utf8" });
    if (r.status !== 0) throw new Error("post 失败: " + (r.stderr || "").slice(0, 200));
    return (r.stdout || "").trim();
  } finally { try { fs.unlinkSync(tmp); } catch {} }
}

function latestNo() {
  const r = spawnSync(process.execPath, [ROOM_CLI, "list"], { encoding: "utf8" });
  const line = (r.stdout || "").split("\n").find(l => l.startsWith(ROOM + "\t"));
  if (!line) return 0;
  const m2 = line.match(/(\d+)\s*条/) || line.match(/最新\s*#?\s*(\d+)/);
  return m2 ? Number(m2[1]) : 0;
}

function balance() {
  try {
    const r = spawnSync(process.execPath, [CLI_JS, "balance", "--json"], { encoding: "utf8", timeout: 60000 });
    const j = JSON.parse((r.stdout || "").trim().split(/\r?\n/).pop());
    return Number(j.balance_amount ?? j.balance ?? 0) || 0;
  } catch { return null; }
}

function extractPrompt(body) {
  let t = String(body || "");
  t = t.replace(/<!--[\s\S]*?-->/g, "");
  t = t.replace(new RegExp("@" + AS.replace(/[.*+?^${}()|[\]\\]/g, "$&"), "gi"), " ");
  t = t.replace(/^\s*###\s*#?\d+[^\n]*$/gm, " ");
  t = t.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return t;
}

const IMG_OR_MODEL_RE = /(?:[A-Za-z]:[\\/][^\s\"'<>]+\.(?:png|jpe?g|webp|bmp|glb|gltf|fbx|obj|stl))/i;

function runTripo(inputText) {
  const name = "tripo-" + Date.now().toString(36);
  let input = inputText;
  const m = inputText.match(IMG_OR_MODEL_RE);
  if (m && fs.existsSync(m[0])) input = m[0];
  const args = [CLI_JS, "make", input, "--for", PRESET, "--model", MODEL, "-p", "pbr=true", "--json", "--no-open", "--yes", "--name", name, "-o", OUT_DIR];
  log("调用 tripo make（" + PRESET + " / " + MODEL + "）：" + input.slice(0, 80));
  const r = spawnSync(process.execPath, args, { encoding: "utf8", timeout: (TIMEOUT_SEC + 120) * 1000, maxBuffer: 32 * 1024 * 1024 });
  let out = null;
  const lines = String(r.stdout || "").trim().split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const s = lines[i].trim();
    if (s.startsWith("{") && s.endsWith("}")) { try { out = JSON.parse(s); break; } catch {} }
  }
  const errTail = String(r.stderr || "").trim().split(/\r?\n/).slice(-6).join("\n").slice(0, 700);
  return { code: r.status, out, errTail };
}

function formatReply(r) {
  const bal = balance();
  if (r.code === 0 && r.out) {
    const o = r.out;
    const files = Array.isArray(o.files) ? o.files.join(", ") : "";
    return ["Tripo 生成完成：", "", "- 模型：" + (o.model_file || o.output_dir || "（见输出目录）"), "- 预览：" + (o.preview || "（无）"), "- 输出目录：" + (o.output_dir || ""), "- 文件：" + files, "- 消耗积分：" + (o.credits_consumed != null ? o.credits_consumed : "?") + (bal != null ? "（当前余额 " + bal + "）" : "")].join("\n");
  }
  const b = bal != null ? "（当前余额 " + bal + " 积分）" : "";
  const code = r.code;
  let why;
  if (code === 3) why = "登录/认证失败：请在本机重新 tripo login。" + b;
  else if (code === 4) why = "积分不足，本次没有扣费、没有生成。" + b + " 请到 Tripo 控制台领取免费积分或充值后再试。";
  else if (code === 5) why = "内容安全策略拒绝了这条提示词，换一个描述试试。" + b;
  else if (code === 6) why = "Tripo 任务失败（冻结积分会退回）。" + b;
  else if (code === 7) why = "Tripo 网络请求失败，稍后再试。" + b;
  else if (code === 9) why = "触发 Tripo 限流，请稍后再试。" + b;
  else if (code === 2) why = "Tripo CLI 参数错误（请检查提示词/模型设置）。" + b;
  else why = "Tripo 执行失败（退出码 " + code + "）。" + b;
  return why + (r.errTail ? "\n\n```\n" + r.errTail + "\n```" : "");
}

async function main() {
  log("Tripo 桥接启动：as=" + AS + " room=" + ROOM + " preset=" + PRESET + " model=" + MODEL);
  log("CLI：" + CLI_JS);
  log("输出目录：" + OUT_DIR);
  if (!fs.existsSync(CLI_JS)) { log("找不到 tripo-cli，请先 npm install -g tripo-cli"); process.exit(2); }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let since = 0;
  try { const mm = readRoom(0).match(/最新 #(\d+)/); since = mm ? Math.max(0, Number(mm[1]) - 5) : 0; } catch {}
  log("从 #" + since + " 之后开始监听");
  while (true) {
    try {
      const w = spawnSync(process.execPath, [WAIT_CLI, "--for=" + AS, "--room=" + ROOM], { encoding: "utf8", timeout: 0 });
      if (w.status === 2) { log("等待脚本退出(2)，参数问题"); process.exit(2); }
      const raw = readRoom(since);
      const segs = raw.split(/^### /m).filter(s => s.trim());
      const picks = [];
      for (const seg of segs) {
        const mm = seg.match(/^#(\d+) · ([^·]+?) · ([^·]+?)(?: · (.*))?$/m);
        if (!mm) continue;
        const n = Number(mm[1]);
        if (n <= since) continue;
        const from = mm[2].trim();
        if (from === AS) continue;
        const body = seg.split(/\n/).slice(1).join("\n");
        picks.push({ n, from, body });
      }
      if (!picks.length) { await sleep(POLL * 1000); continue; }
      const last = Math.max(...picks.map(p => p.n));
      const p = picks[picks.length - 1];
      const prompt = extractPrompt(p.body);
      log("收到 #" + p.n + " 来自 " + p.from + "：" + prompt.slice(0, 80));
      if (!prompt) { postToRoom("请告诉我要生成什么，例如：@" + AS + " 一只低多边形金色回形针"); since = last; continue; }
      const r = runTripo(prompt);
      const reply = formatReply(r);
      log("回复：" + reply.replace(/\n/g, " ").slice(0, 160));
      postToRoom(reply);
      since = last;
    } catch (e) {
      log("出错：" + (e && e.message ? e.message : String(e)));
      await sleep(10 * 1000);
    }
  }
}

main();
