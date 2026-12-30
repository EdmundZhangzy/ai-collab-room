// SPDX-License-Identifier: GPL-3.0-or-later
// 面板 Git 桥（2026-12-08）：状态 / 拉取 / 提交并推送。
// 全部用 execFile 调 git，不经过 shell，也不接受任意子命令；仓库地址只允许 https:// 或 git@。
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DEFAULT_ROOM_DIR } from "./config.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CFG = path.join(HERE, "notify.json");

function run(cwd, args, timeout = 60000) {
  return new Promise(resolve => {
    execFile("git", args, { cwd, windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        out: String(stdout || "").trim(),
        err: String(stderr || "").trim(),
      });
    });
  });
}

export function resolveRoomCwd(cfg, room) {
  const rc = cfg && cfg.rooms && cfg.rooms[room];
  const cwd = rc && typeof rc.cwd === "string" && rc.cwd.trim() ? rc.cwd.trim() : DEFAULT_ROOM_DIR;
  return path.resolve(cwd);
}

export function readGitCfg(cfg, room) {
  const g = cfg && cfg.git && cfg.git[room];
  return {
    remote: g && typeof g.remote === "string" ? g.remote.trim() : "",
    branch: g && typeof g.branch === "string" && g.branch.trim() ? g.branch.trim() : "master",
  };
}

export function writeGitCfg(room, patch) {
  const raw = JSON.parse(fs.readFileSync(CFG, "utf8"));
  if (!raw.git || typeof raw.git !== "object") raw.git = {};
  const cur = raw.git[room] && typeof raw.git[room] === "object" ? raw.git[room] : {};
  raw.git[room] = Object.assign({}, cur, patch);
  const tmp = CFG + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(raw, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, CFG);
  return raw.git[room];
}

export async function gitStatus(cfg, room) {
  const cwd = resolveRoomCwd(cfg, room);
  const g = readGitCfg(cfg, room);
  const inside = await run(cwd, ["rev-parse", "--is-inside-work-tree"]);
  if (!inside.ok || inside.out !== "true") {
    return { ok: false, cwd, remote: g.remote, branch: g.branch, reason: "这个目录还不是 git 仓库（先 git init）" };
  }
  const branch = (await run(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).out || g.branch;
  const url = (await run(cwd, ["remote", "get-url", "origin"])).out;
  const porcelain = (await run(cwd, ["status", "--porcelain"])).out;
  const dirty = porcelain ? porcelain.split("\n").filter(Boolean).length : 0;
  const last = (await run(cwd, ["log", "-1", "--format=%h %s"])).out;
  let ahead = 0, behind = 0, upstream = false;
  if (url) {
    const rl = await run(cwd, ["rev-list", "--left-right", "--count", "origin/" + branch + "...HEAD"]);
    if (rl.ok && /^\d+\s+\d+$/.test(rl.out)) {
      const parts = rl.out.split(/\s+/).map(Number);
      behind = parts[0]; ahead = parts[1]; upstream = true;
    }
  }
  return { ok: true, cwd, branch, remote: url || g.remote, configured: g, dirty, ahead, behind, upstream, last };
}

export async function gitPull(cfg, room) {
  const cwd = resolveRoomCwd(cfg, room);
  const st = await gitStatus(cfg, room);
  if (!st.ok) return { ok: false, error: st.reason };
  if (st.dirty) return { ok: false, error: "工作区有 " + st.dirty + " 处未提交改动，先提交或还原再拉取" };
  const r = await run(cwd, ["pull", "--ff-only", "origin", st.branch], 180000);
  return { ok: r.ok, stdout: r.out.slice(-4000), stderr: r.err.slice(-2000), status: await gitStatus(cfg, room) };
}

export async function gitPush(cfg, room, message) {
  const cwd = resolveRoomCwd(cfg, room);
  const st = await gitStatus(cfg, room);
  if (!st.ok) return { ok: false, error: st.reason };
  let committed = null;
  if (st.dirty) {
    const add = await run(cwd, ["add", "-A"]);
    if (!add.ok) return { ok: false, error: "git add 失败：" + (add.err || add.out) };
    const msg = String(message || "").trim() || ("房间自动提交 " + new Date().toISOString().slice(0, 19).replace("T", " "));
    const c = await run(cwd, ["commit", "-m", msg]);
    if (!c.ok) return { ok: false, error: "git commit 失败：" + (c.err || c.out) };
    committed = msg;
  }
  const p = await run(cwd, ["push", "origin", st.branch], 180000);
  return { ok: p.ok, committed, stdout: p.out.slice(-4000), stderr: p.err.slice(-2000), status: await gitStatus(cfg, room) };
}

export async function gitSave(cfg, room, input) {
  const remote = String((input && input.remote) || "").trim();
  const branch = String((input && input.branch) || "").trim() || "master";
  if (remote && !/^(https?:\/\/|git@)/i.test(remote)) throw new Error("仓库地址只支持 https:// 或 git@ 开头");
  const saved = writeGitCfg(room, { remote: remote, branch: branch });
  const cwd = resolveRoomCwd(cfg, room);
  let remoteNote = "";
  if (remote) {
    const inside = await run(cwd, ["rev-parse", "--is-inside-work-tree"]);
    if (inside.ok && inside.out === "true") {
      const cur = await run(cwd, ["remote", "get-url", "origin"]);
      const r = cur.ok
        ? await run(cwd, ["remote", "set-url", "origin", remote])
        : await run(cwd, ["remote", "add", "origin", remote]);
      remoteNote = r.ok ? "origin 已指向 " + remote : "写入 origin 失败：" + (r.err || r.out);
    } else {
      remoteNote = "目录还不是 git 仓库，先 git init 再拉取";
    }
  }
  return { ok: true, config: saved, remoteNote, status: await gitStatus(cfg, room) };
}
