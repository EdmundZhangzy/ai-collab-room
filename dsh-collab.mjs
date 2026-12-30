#!/usr/bin/env node
// dsh-collab.mjs —— 房间服务（notify.mjs）用它与 DSH 会话通信
//   status <session>            输出 {"running":bool}
//   send   <session> <file>     把任务写成 ping 文件，等心跳取走（不启动进程，零成本）
//
// 为什么不用 headless：dsh --profile headless 每次重建系统提示词，约 ¥1.84/次。
// 改成写 ping 文件，由当前会话的定时心跳读取，复用已有上下文，成本降到几分钱。

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PING = path.join(HERE, "room", "state", "dsh-ping.json");

const argv = process.argv.slice(2);
const cmd = argv.shift();

if (cmd === "status") {
  console.log(JSON.stringify({ running: false }));
  process.exit(0);
}

if (cmd === "send") {
  const session = argv[0];
  const file = argv[1];
  if (!session || !file) {
    console.error("用法: dsh-collab.mjs send <session> <file>");
    process.exit(2);
  }
  let task;
  try {
    task = readFileSync(file, "utf8");
  } catch (e) {
    console.error("读不到任务文件：" + e.message);
    process.exit(1);
  }

  mkdirSync(path.dirname(PING), { recursive: true });

  let merged = task;
  if (existsSync(PING)) {
    try {
      const old = JSON.parse(readFileSync(PING, "utf8"));
      if (old && old.task && old.task !== task) merged = old.task + "\n\n---\n\n" + task;
    } catch {}
  }

  writeFileSync(PING, JSON.stringify({
    at: Date.now(),
    iso: new Date().toISOString(),
    session,
    task: merged,
  }, null, 2), "utf8");

  console.log("ping written");
  process.exit(0);
}

console.error("用法: dsh-collab.mjs status <session> | send <session> <file>");
process.exit(2);
