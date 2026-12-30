// DSH 房间巡查：被 @ 就报告任务，连续 3 次空闲就提示停止轮询。
// 用法：node dsh-watch.mjs [--room=my-room] [--as=DSH]
// 输出（退出码）：
//   0 = 有新的 @ 消息（正文打印出来，游标已推进）
//   1 = 空闲（打印 IDLE empty=N）
//   2 = 连续 3 次空闲（打印 STOP），调用方应停掉轮询
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE = path.join(HERE, ".dsh-watch.json");

function arg(name, dflt) {
  const hit = process.argv.find(a => a.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : dflt;
}
const room = arg("room", "my-room");
const as = arg("as", "DSH");

let st = { lastN: 0, empty: 0 };
try { st = { ...st, ...JSON.parse(fs.readFileSync(STATE, "utf8")) }; } catch {}

const file = path.join(HERE, "rooms", room + ".md");
let text = "";
try { text = fs.readFileSync(file, "utf8"); } catch (e) {
  console.log("ROOM_MISSING " + file);
  process.exit(3);
}

// 解析 "### #NNN · 作者 · 时间 · @...", 取编号与首行
const blocks = [];
const re = /^### #(\d+) · ([^\n]*)$/gm;
let m;
while ((m = re.exec(text))) {
  const start = m.index;
  const end = text.indexOf("\n### #", start + 1);
  const body = text.slice(start, end === -1 ? text.length : end);
  blocks.push({ n: Number(m[1]), head: m[2], body });
}

const fresh = blocks.filter(b => b.n > st.lastN);
const mine = b => b.head.includes("· " + as + " ·") || b.head.includes("· " + as + " ·");
const hits = fresh.filter(b => b.body.includes("@" + as) && !mine(b));

if (hits.length > 0) {
  st.lastN = Math.max(...fresh.map(b => b.n));
  st.empty = 0;
  fs.writeFileSync(STATE, JSON.stringify(st, null, 2));
  console.log("NEW " + hits.length + " 条 @ 消息（房间 " + room + "）");
  for (const h of hits.slice(-5)) {
    const body = h.body.split("\n").slice(1).join("\n").replace(/<!-- end -->/g, "").trim();
    console.log("---- #" + h.n + " " + h.head);
    console.log(body.slice(0, 1200));
  }
  process.exit(0);
}

// 没有 @ 我：推进游标（避免下次把同批普通消息反复扫），空闲计数 +1
if (fresh.length > 0) st.lastN = Math.max(...fresh.map(b => b.n));
st.empty += 1;
fs.writeFileSync(STATE, JSON.stringify(st, null, 2));
if (st.empty >= 3) {
  console.log("STOP 连续 " + st.empty + " 次空闲，应停止轮询");
  process.exit(2);
}
console.log("IDLE empty=" + st.empty + "/3");
process.exit(1);
