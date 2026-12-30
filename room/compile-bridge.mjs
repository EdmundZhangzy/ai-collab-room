#!/usr/bin/env node
// SPDX-License-Identifier: GPL-3.0-or-later
// compile-bridge.mjs — 团结引擎自动编译 + 错误自动回房间
//
// 机制：
//   ① 跑 Tuanjie batchmode 编译
//   ② 解析日志里的 error CS
//   ③ 有错 → 贴进房间 @GPT
//   ④ 无错 → 报告编译通过
//
// 用法：
//   node compile-bridge.mjs --room=my-room --once
//   node compile-bridge.mjs --room=my-room --watch    (每 90 秒检查一次源码变化)

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const UNITY = "D:\\Unity\\Editor\\2022.3.62t19\\Editor\\Tuanjie.exe";
const PROJECT = String(A.project || process.env.UNITY_PROJECT || process.cwd());
const LOG = path.join(PROJECT, "..", "compile.log");
const ROOM_CLI = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, "")), "room.mjs");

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
const ROOM = String(A.room || "my-room");
const ONCE = !!A.once;
const WATCH = !!A.watch;
const POST = A.post !== false && !A["no-post"];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function postToRoom(text, to) {
  const tmp = path.join(PROJECT, "..", "_compile_msg.md");
  fs.writeFileSync(tmp, text, "utf8");
  const args = [ROOM_CLI, "post", ROOM, "--from=DSH", "--file=" + tmp];
  if (to) args.push("--to=" + to);
  const r = spawnSync(process.execPath, args, { encoding: "utf8" });
  try { fs.unlinkSync(tmp); } catch {}
  if (r.status !== 0) throw new Error("post 失败: " + (r.stderr || "").slice(0, 200));
  return (r.stdout || "").trim();
}

function compile() {
  log("开始编译：" + PROJECT);
  try { fs.unlinkSync(LOG); } catch {}
  const r = spawnSync(UNITY, [
    "-batchmode", "-quit", "-nographics",
    "-projectPath", PROJECT,
    "-logFile", LOG,
  ], {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    timeout: 15 * 60 * 1000,
  });
  log("编译结束，exit=" + r.status);

  let text = "";
  try { text = fs.readFileSync(LOG, "utf8"); } catch (e) {
    return { ok: false, errors: ["读不到日志文件：" + LOG], raw: "" };
  }

  // 提取编译错误：error CSxxxx
  const errs = [];
  const seen = new Set();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/(Assets[\\/][^\s:]+\.cs)\((\d+),(\d+)\):\s*error\s+(CS\d+):\s*(.+)/);
    if (m) {
      const key = m[1] + ":" + m[2] + ":" + m[4];
      if (!seen.has(key)) { seen.add(key); errs.push("- `" + m[1] + ":" + m[2] + "` **" + m[4] + "** " + m[5].trim()); }
    }
  }
  // 也抓非 CS 的 error（比如 asmdef 问题）
  if (!errs.length) {
    for (const line of text.split(/\r?\n/)) {
      if (/error\s+CS\d+/.test(line) || /^Error:/i.test(line.trim()) || /Compilation failed/i.test(line)) {
        const s = line.trim();
        if (s.length < 400 && !seen.has(s)) { seen.add(s); errs.push("- " + s); }
      }
    }
  }

  const ok = errs.length === 0 && /Exiting batchmode successfully|Batchmode quit successfully/i.test(text);
  return { ok, errors: errs.slice(0, 40), raw: text };
}

function report(result) {
  if (result.ok) {
    return "**编译通过** ✅\n\n项目：`unity/`\n时间：" + new Date().toLocaleString("zh-CN") + "\n\n可以进编辑器验收了。";
  }
  const body = [
    "**编译失败** ❌",
    "",
    "共 " + result.errors.length + " 条错误：",
    "",
    result.errors.join("\n"),
    "",
    "---",
    "@GPT 修上面这些编译错误。改完我来重新编译。",
  ].join("\n");
  return body;
}

function cycle() {
  const result = compile();
  log(result.ok ? "✅ 编译通过" : "❌ 编译失败，错误 " + result.errors.length + " 条");
  if (!POST) return result;
  try {
    const rep = postToRoom(report(result), result.ok ? null : "GPT");
    log("已回帖：" + rep);
  } catch (e) {
    log("回帖失败：" + e.message);
  }
  return result;
}

if (WATCH) {
  log("监视模式启动，房间=" + ROOM + "，项目=" + PROJECT);
  let last = 0;
  while (true) {
    // 检查 Assets 下 .cs 是否有变化
    let newest = 0;
    const walk = (d) => {
      let ents = [];
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith(".cs")) {
          try { const t = fs.statSync(p).mtimeMs; if (t > newest) newest = t; } catch {}
        }
      }
    };
    walk(path.join(PROJECT, "Assets"));
    if (newest > last) {
      if (last !== 0) { log("检测到源码变化，触发编译"); cycle(); }
      last = newest;
    }
    spawnSync(process.execPath, ["-e", "setTimeout(()=>{},90000)"], { timeout: 95000 });
  }
} else {
  cycle();
}
