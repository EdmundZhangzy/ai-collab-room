// SPDX-License-Identifier: GPL-3.0-or-later
// 房间配置、成员表与路由解析共享模块（F2 / F3 / F4a，2026-12-01）
// 由 room.mjs、notify.mjs、claude-wait.mjs、onboarding.mjs、server.mjs 共用。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOM_DIR = HERE;
export const APP_ROOT = path.resolve(HERE, "..");
export const DEFAULT_ROOM_DIR = APP_ROOT;
export const DEFAULT_NODE_EXE = process.execPath;

export const DEFAULT_USER = Object.freeze({ id: "我", name: "我", color: "#3f6fb5" });
export const DEFAULT_MEMBERS = Object.freeze([
  Object.freeze({ id: "Claude", name: "Claude", color: "#c0673b", driver: "claude" }),
  Object.freeze({ id: "GPT",    name: "GPT",    color: "#7b5bb5", driver: "codex" }),
  Object.freeze({ id: "Gemini", name: "Gemini", color: "#3a9fb5", driver: "agy" }),
  Object.freeze({ id: "DSH",    name: "DSH",    color: "#2f8a6b", driver: "dsh" }),
]);
// 兼容旧引用；新代码应调用 getMembers(cfg) / getAllMembers(cfg) 动态读取
export const AIS = DEFAULT_MEMBERS.map(m => m.id);
export const DRIVERS = new Set(["claude", "codex", "agy", "codebuddy", "dsh", "openai", "doubao", "suno", "none"]);
export const MODES = new Set(["headless", "wait", "off"]);
export const DEFAULT_CONTEXT_BEFORE = 3;
export const MAX_CONTEXT_BEFORE = 20;
export function resolveContextBefore(roomCfg) {
  const v = roomCfg?.contextBefore;
  if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= MAX_CONTEXT_BEFORE) return v;
  return DEFAULT_CONTEXT_BEFORE;
}
// 各驱动思考强度白名单（F3d / F6 / F6.2，经本机各 CLI / 模型目录实测核对）：
// - codex: Codex CLI 0.171.0 (-c model_reasoning_effort="...")，完整六档 low/medium/high/xhigh/max/ultra（各模型具体支持档位以 ~/.codex/models_cache.json 为准）
// - claude: Claude Code 2.1.334 (--effort <level>)
// - agy: agy.exe (--effort <level>；带强度后缀的模型名如 gemini-4-neon-xhigh 与不同 --effort 互斥)
// - dsh: DSH session.modelCatalog 实测（deepseek-flash / deepseek-v4-pro 均为 off / low / high / max）
export const GPT_REASONING_EFFORTS = new Set(["low", "medium", "high", "xhigh", "max", "ultra", "persistent"]);
export const DRIVER_EFFORTS = Object.freeze({
  codex: Object.freeze(["low", "medium", "high", "xhigh", "max", "ultra", "persistent"]),
  claude: Object.freeze(["low", "medium", "high", "xhigh", "max"]),
  agy: Object.freeze(["low", "medium", "high", "xhigh", "max"]),
  dsh: Object.freeze(["off", "low", "high", "max"]),
  doubao: Object.freeze(["low", "medium", "high", "xhigh", "max"]),
});
export const BOOTSTRAP_DRIVERS = new Set(["codex", "claude", "agy", "codebuddy", "doubao"]);
export const DEFAULT_AUTO_CONNECT_IDS = Object.freeze(["GPT", "Gemini", "WorkBuddy", "GeminiCLI", "HMS"]);
export const AGY_SESSION_WARN_MB = 10;
export const AGY_SESSION_HOT_MB = 30;
export const PRESET_DRIVERS = Object.freeze(["codex", "claude", "agy", "codebuddy", "doubao", "dsh"]);
export const QUOTA_DRIVERS = Object.freeze(["codex", "dsh", "agy", "claude", "workbuddy", "dreamina", "hms"]);
// F8：后台唤起统一权限档位（经本机 CLI 实测核定；dsh/none 不设档位）
export const PERMISSION_LEVELS = Object.freeze(["readonly", "standard", "full"]);
export const PERMISSION_SET = new Set(PERMISSION_LEVELS);
export const DRIVER_PERMISSIONS = Object.freeze({
  codex:  Object.freeze(["readonly", "standard", "full"]),
  claude: Object.freeze(["readonly", "standard", "full"]),
  // agy 1.5.21 实测：--mode plan 在无头模式下会超时阻塞无法发帖，仅支持 standard / full
  agy:    Object.freeze(["standard", "full"]),
  // codebuddy（cbc -p）：无头模式没人点权限，两档都带 -y（与 cbc-bridge 的 --skip-perm 等价）
  codebuddy: Object.freeze(["standard", "full"]),
  // doubao（doubao -p）：无头调用直接 --dangerously-bypass-approvals-and-sandbox（豆包沙箱没有可配置的白名单）
  doubao: Object.freeze(["standard", "full"]),
  // openai：任意 OpenAI 兼容端点（HMS），无本地 CLI 权限概念
  openai: Object.freeze(["standard"]),
});
export function getDriverPermissions(driver) {
  return DRIVER_PERMISSIONS[driver] || null;
}
export const EXTRA_CMD_RE = /^[A-Za-z0-9._+-]+(?:\s+[A-Za-z0-9._:/+-]+)?$/;
export function isValidExtraCommand(s) {
  return typeof s === "string" && s.length >= 1 && s.length <= 60 && !/['"\r\n]/.test(s) && EXTRA_CMD_RE.test(s);
}
export function cleanExtraCommands(raw) {
  const list = Array.isArray(raw)
    ? raw
    : (typeof raw === "string" ? raw.split(/[\r\n,，]+/) : []);
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const s = String(item ?? "").trim().replace(/\s+/g, " ");
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}
export const DEFAULT_QUOTA_PANEL = Object.freeze({
  codex: true,
  dsh: false,
  agy: false,
  agyUseRpc: false,
  claude: false,
  claudeProbe: false,
  workbuddy: true,
  hms: true,
});
// F6 二之二：各驱动模型书写格式与软检查规则唯一真源（前后端共用；软检查只提醒不拦截）
export const DRIVER_MODEL_RULES = Object.freeze({
  codex: Object.freeze({
    example: "gpt-6.2-sol",
    hint: "带 gpt- 前缀、用横线，如 gpt-6.2-sol（Codex 亦含 o3 / codex- 等完整名）",
    usualDesc: "gpt- 开头的完整名（如 gpt-6.2-sol）",
    pattern: "^(?:gpt-[a-z0-9._-]+|o\\d[a-z0-9._-]*|codex-[a-z0-9._-]+)$",
  }),
  claude: Object.freeze({
    example: "claude-opus-5-5",
    hint: "claude- 开头完整名（如 claude-opus-5-5），也接受别名 opus / sonnet / haiku / fable",
    usualDesc: "claude- 开头的完整名（如 claude-opus-5-5）或别名 opus / sonnet / haiku / fable",
    pattern: "^(?:claude-[a-z0-9._-]+|opus|sonnet|haiku|fable)$",
  }),
  agy: Object.freeze({
    example: "gemini-4-neon-xhigh",
    hint: "gemini- 或 claude- 开头、用横线（常带强度后缀），如 gemini-4-neon-xhigh",
    usualDesc: "gemini- 或 claude- 开头、用横线的完整名（如 gemini-4-neon-xhigh）",
    pattern: "^(?:gemini-[a-z0-9._-]+|claude-[a-z0-9._-]+)$",
  }),
  codebuddy: Object.freeze({
    example: "deepseek-v4.1-flash",
    hint: "原样传给 cbc --model（如 deepseek-v4.1-flash、glm-5.4、kimi-k3.1-pro）",
    usualDesc: "",
    pattern: "",
  }),
  dsh: Object.freeze({
    example: "deepseek-flash",
    hint: "原样传给你的框架（如 deepseek-flash、deepseek-v4-pro）",
    usualDesc: "",
    pattern: "",
  }),
  doubao: Object.freeze({
    example: "seed-2-2-preview",
    hint: "原样传给 doubao --model（如 seed-2-2-preview、9=Auto、person-kimi-k3-1-pro-261111）",
    usualDesc: "",
    pattern: "",
  }),
  none: Object.freeze({
    example: "",
    hint: "原样传给你的框架（驱动为 none，模型由桌面端自己设置）",
    usualDesc: "",
    pattern: "",
  }),
});
export function checkModelNameSoft(driver, model) {
  const s = String(model ?? "").trim();
  if (!s) return null;
  const rule = DRIVER_MODEL_RULES[driver];
  if (!rule || !rule.pattern) return null;
  if (new RegExp(rule.pattern, "i").test(s)) return null;
  return `${driver} CLI 通常写作 ${rule.usualDesc}，当前填写的「${s}」不太像常见写法，确定要用吗？`;
}
export const DEFAULT_MODEL_PRESETS = Object.freeze({
  codex: Object.freeze(["gpt-6.2-sol", "gpt-6.1-sol"]),
  claude: Object.freeze(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"]),
  agy: Object.freeze([
    "gemini-4-neon-xhigh",
    "gemini-4-neon-high",
    "gemini-4-neon-medium",
    "gemini-4-carbon-high",
    "gemini-4-carbon-medium",
    "gemini-4-hydrogen-xhigh",
    "gemini-4-hydrogen-high",
  ]),
  codebuddy: Object.freeze(["deepseek-v4.1-flash", "glm-5.4", "kimi-k3.1-pro", "minimax-m4"]),
  doubao: Object.freeze(["seed-2-2-preview", "9", "person-kimi-k3-1-pro-261111", "person-deepseek-v4-1-flash-261017"]),
  dsh: Object.freeze([]),
});
export const AGY_MODEL_EFFORT_SUFFIX_RE = /-(low|medium|high|xhigh|max)$/i;

export function getDriverEfforts(driver) {
  return DRIVER_EFFORTS[driver] || null;
}

export function agyModelEffortSuffix(model) {
  const m = typeof model === "string" ? model.trim().match(AGY_MODEL_EFFORT_SUFFIX_RE) : null;
  return m ? m[1].toLowerCase() : "";
}

// F6.2：只读读取本机 Codex 缓存（CODEX_HOME || ~/.codex 下的 models_cache.json 与 config.toml）。
// 文件缺失或解析失败时静默返回空结果，绝不修改 Codex 的任何文件。
const CODEX_INTERNAL_SLUGS = new Set(["gpt-reserve", "codex-auto-review"]);
const MAX_CODEX_CACHE_BYTES = 4 * 1024 * 1024;
const MAX_CODEX_TOML_BYTES = 512 * 1024;

export function resolveCodexHome(c, codexHomeOverride = "") {
  const explicit = typeof codexHomeOverride === "string" ? codexHomeOverride.trim() : "";
  if (explicit) return explicit;
  const envHome = typeof process.env.CODEX_HOME === "string" ? process.env.CODEX_HOME.trim() : "";
  if (envHome) return envHome;
  const cfgHome = typeof c?.GPT?.codexHome === "string" ? c.GPT.codexHome.trim() : "";
  if (cfgHome) return cfgHome;
  return path.join(os.homedir(), ".codex");
}

function readCodexDefaultModelFromToml(tomlPath) {
  try {
    const st = fs.statSync(tomlPath);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_CODEX_TOML_BYTES) return "";
    const text = fs.readFileSync(tomlPath, "utf8").replace(/^\uFEFF/, "");
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      if (line.startsWith("[")) break; // 仅读顶层键，避免误匹配子表里的 model 字段
      const m = /^model\s*=\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)')(?:\s*(?:#.*)?)?$/.exec(line);
      if (m) {
        const slug = (m[1] ?? m[2] ?? "").trim();
        if (slug && isValidModelName(slug)) return slug;
      }
    }
  } catch {}
  return "";
}

export function readCodexModelsCache(c, { codexHome } = {}) {
  const dir = resolveCodexHome(c, codexHome);
  const defaultModel = readCodexDefaultModelFromToml(path.join(dir, "config.toml"));
  const cacheFile = path.join(dir, "models_cache.json");
  const empty = { ok: false, defaultModel, visibleModels: [], bySlug: {} };
  let raw;
  try {
    const st = fs.statSync(cacheFile);
    if (!st.isFile() || st.size <= 0 || st.size > MAX_CODEX_CACHE_BYTES) return empty;
    raw = JSON.parse(fs.readFileSync(cacheFile, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return empty;
  }
  const arr = Array.isArray(raw?.models) ? raw.models : [];
  if (!arr.length) return empty;

  const bySlug = {};
  const visible = [];
  for (let i = 0; i < arr.length; i++) {
    const m = arr[i];
    if (!m || typeof m !== "object") continue;
    const slug = typeof m.slug === "string" ? m.slug.trim() : "";
    if (!slug || !isValidModelName(slug)) continue;
    const displayName = typeof m.display_name === "string" && m.display_name.trim() ? m.display_name.trim() : slug;
    const visibility = typeof m.visibility === "string" ? m.visibility.trim().toLowerCase() : "";
    const priority = typeof m.priority === "number" && Number.isFinite(m.priority) ? m.priority : (1000 + i);
    const defaultEffort = typeof m.default_reasoning_level === "string" ? m.default_reasoning_level.trim().toLowerCase() : "";
    const rawLevels = Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels : [];
    const efforts = [];
    const seenEff = new Set();
    for (const lv of rawLevels) {
      const e = typeof lv === "string" ? lv.trim().toLowerCase() : (typeof lv?.effort === "string" ? lv.effort.trim().toLowerCase() : "");
      if (!e || !GPT_REASONING_EFFORTS.has(e) || seenEff.has(e)) continue;
      seenEff.add(e);
      efforts.push(e);
    }
    const entry = { slug, displayName, efforts, defaultEffort, visibility };
    bySlug[slug] = entry;
    const isHidden = visibility === "hide" || visibility === "hidden" || visibility === "none" || CODEX_INTERNAL_SLUGS.has(slug.toLowerCase());
    if (!isHidden) {
      visible.push({ slug, displayName, efforts, defaultEffort, priority, order: i });
    }
  }

  visible.sort((a, b) => (a.priority - b.priority) || (a.order - b.order));
  const visibleModels = visible.map(({ slug, displayName, efforts, defaultEffort }) => ({ slug, displayName, efforts, defaultEffort }));
  return {
    ok: Object.keys(bySlug).length > 0,
    defaultModel,
    visibleModels,
    bySlug,
  };
}

export function checkCodexEffortSoft(model, effort, codexCache) {
  const eff = String(effort ?? "").trim().toLowerCase();
  if (!eff || !codexCache?.ok) return null;
  const effModel = String(model ?? "").trim() || codexCache.defaultModel || "";
  if (!effModel) return null;
  const info = codexCache.bySlug?.[effModel];
  if (!info || !Array.isArray(info.efforts) || !info.efforts.length) return null;
  if (info.efforts.includes(eff)) return null;
  return `模型「${effModel}」在 Codex 缓存中支持的思考强度为 ${info.efforts.join(" / ")}，当前所选「${eff}」可能不被该模型支持，确定要保存吗？`;
}

// 这些字段只认房间级配置，合并时绝不从顶层继承（fail-closed 防串线）
export const ROOM_ONLY_KEYS = new Set([
  "session", "enabled", "mode", "cwd", "writableRoots", "addDirs", "extra", "note",
  "permission", "networkAccess", "extraCommands"
]);

const FORBIDDEN_RE = /['"\r\n]/;
const SESSION_RE = /^[A-Za-z0-9-]{6,80}$/;
const MODEL_RE = /^[\w.-]{1,60}$/;
const MEMBER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,31}$/;
const USER_ID_RE = /^[^\s@·'"\r\n]{1,30}$/;
const DISPLAY_NAME_RE = /^[^\r\n\t\x00-\x1f]{1,30}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidSessionId(s) {
  return typeof s === "string" && !FORBIDDEN_RE.test(s) && SESSION_RE.test(s);
}

export function isValidModelName(s) {
  return typeof s === "string" && !FORBIDDEN_RE.test(s) && MODEL_RE.test(s);
}

export function cloneDefaultModelPresets() {
  const out = {};
  for (const d of PRESET_DRIVERS) out[d] = [...DEFAULT_MODEL_PRESETS[d]];
  return out;
}

export function getModelPresets(c) {
  const src = c?.modelPresets && typeof c.modelPresets === "object" && !Array.isArray(c.modelPresets) ? c.modelPresets : null;
  const out = {};
  for (const d of PRESET_DRIVERS) {
    if (src && Object.prototype.hasOwnProperty.call(src, d) && Array.isArray(src[d])) {
      const seen = new Set();
      const list = [];
      for (const item of src[d]) {
        const s = typeof item === "string" ? item.trim() : "";
        if (!s || !isValidModelName(s) || seen.has(s)) continue;
        seen.add(s);
        list.push(s);
      }
      out[d] = list;
    } else {
      out[d] = [...DEFAULT_MODEL_PRESETS[d]];
    }
  }
  return out;
}

export function saveModelPresets(input) {
  const body = (input && typeof input === "object" && input.modelPresets && typeof input.modelPresets === "object")
    ? input.modelPresets
    : input;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("模型列表参数无效");
  }
  const p = cfgPath();
  const raw = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : { chainCap: false, rooms: {} };
  const current = getModelPresets(raw);
  const next = {};
  for (const d of PRESET_DRIVERS) {
    if (!Object.prototype.hasOwnProperty.call(body, d)) {
      next[d] = current[d];
      continue;
    }
    const arr = body[d];
    if (!Array.isArray(arr)) throw new Error(`驱动 ${d} 的模型列表必须是数组`);
    const seen = new Set();
    const clean = [];
    for (const item of arr) {
      const s = String(item ?? "").trim();
      if (!s) continue;
      if (!isValidModelName(s)) {
        throw new Error(`驱动 ${d} 的模型名「${s}」格式非法（仅允许 1-60 位字母、数字、下划线、点、横线）`);
      }
      if (seen.has(s)) continue;
      seen.add(s);
      clean.push(s);
    }
    next[d] = clean;
  }
  raw.modelPresets = next;
  saveCfgAtomic(raw);
  const warnings = [];
  for (const d of PRESET_DRIVERS) {
    for (const m of next[d]) {
      const w = checkModelNameSoft(d, m);
      if (w) warnings.push({ driver: d, model: m, message: w });
    }
  }
  return { modelPresets: getModelPresets(raw), modelRules: DRIVER_MODEL_RULES, warnings };
}

export function getQuotaPanelConfig(c) {
  const src = c?.quotaPanel && typeof c.quotaPanel === "object" && !Array.isArray(c.quotaPanel) ? c.quotaPanel : null;
  return {
    codex: typeof src?.codex === "boolean" ? src.codex : DEFAULT_QUOTA_PANEL.codex,
    dsh: typeof src?.dsh === "boolean" ? src.dsh : DEFAULT_QUOTA_PANEL.dsh,
    agy: typeof src?.agy === "boolean" ? src.agy : DEFAULT_QUOTA_PANEL.agy,
    agyUseRpc: typeof src?.agyUseRpc === "boolean" ? src.agyUseRpc : DEFAULT_QUOTA_PANEL.agyUseRpc,
    claude: typeof src?.claude === "boolean" ? src.claude : DEFAULT_QUOTA_PANEL.claude,
    claudeProbe: typeof src?.claudeProbe === "boolean" ? src.claudeProbe : DEFAULT_QUOTA_PANEL.claudeProbe,
    workbuddy: typeof src?.workbuddy === "boolean" ? src.workbuddy : DEFAULT_QUOTA_PANEL.workbuddy,
    hms: typeof src?.hms === "boolean" ? src.hms : DEFAULT_QUOTA_PANEL.hms,
    dreamina: typeof src?.dreamina === "boolean" ? src.dreamina : true,
  };
}

export function saveQuotaPanelConfig(input) {
  const body = (input && typeof input === "object" && input.quotaPanel && typeof input.quotaPanel === "object")
    ? input.quotaPanel
    : input;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Error("额度设置参数无效");
  }
  const p = cfgPath();
  const raw = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : { chainCap: false, rooms: {} };
  const cur = getQuotaPanelConfig(raw);
  const next = { ...cur };
  for (const key of ["codex", "dsh", "agy", "agyUseRpc", "claude", "claudeProbe", "workbuddy", "hms"]) {
    if (Object.prototype.hasOwnProperty.call(body, key)) {
      if (typeof body[key] !== "boolean") throw new Error(`额度设置项 ${key} 必须是布尔值`);
      next[key] = body[key];
    }
  }
  raw.quotaPanel = next;
  saveCfgAtomic(raw);
  return { quotaPanel: getQuotaPanelConfig(raw) };
}

export function cfgPath() {
  return process.env.ROOM_NOTIFY_CFG || path.join(HERE, "notify.json");
}

// F4b 首次运行自动初始化：若 notify.json 不存在，从 notify.example.json 复制一份（或生成默认配置）
export function ensureConfigInitialized() {
  const p = cfgPath();
  if (fs.existsSync(p)) return { created: false, path: p };
  const dir = path.dirname(p);
  fs.mkdirSync(dir, { recursive: true });
  const candidates = [
    path.join(dir, "notify.example.json"),
    path.join(HERE, "notify.example.json"),
  ];
  let seed = null;
  for (const cand of candidates) {
    try {
      if (fs.existsSync(cand)) {
        const parsed = JSON.parse(fs.readFileSync(cand, "utf8"));
        if (parsed && typeof parsed === "object") { seed = parsed; break; }
      }
    } catch {}
  }
  if (!seed) {
    seed = {
      chainCap: false,
      user: { ...DEFAULT_USER },
      members: DEFAULT_MEMBERS.map(m => ({ ...m })),
      modelPresets: cloneDefaultModelPresets(),
      quotaPanel: { ...DEFAULT_QUOTA_PANEL },
      rooms: {},
    };
  }
  saveCfgAtomic(seed);
  return { created: true, path: p };
}

export function hasAnyConfiguredMember(c) {
  const rooms = c?.rooms;
  if (!rooms || typeof rooms !== "object") return false;
  const ids = getMemberIds(c, { includeHidden: true });
  for (const rc of Object.values(rooms)) {
    if (!rc || typeof rc !== "object" || rc.archived) continue;
    for (const id of ids) {
      const m = resolveMode(rc, id);
      if (m === "headless" || m === "wait") return true;
    }
  }
  return false;
}

export function loadCfg(onError) {
  const p = cfgPath();
  try {
    const raw = JSON.parse(fs.readFileSync(p, "utf8"));
    return raw && typeof raw === "object" ? raw : { chainCap: false, rooms: {} };
  } catch (e) {
    onError?.(e, p);
    return { chainCap: false, rooms: {} };
  }
}

// ---- 用户与动态成员表（F4a）----
export function getUser(c) {
  const u = c?.user && typeof c.user === "object" ? c.user : null;
  const rawId = typeof u?.id === "string" ? u.id.trim() : "";
  const id = rawId && USER_ID_RE.test(rawId) ? rawId : DEFAULT_USER.id;
  const rawName = typeof u?.name === "string" ? u.name.trim() : "";
  const name = rawName && DISPLAY_NAME_RE.test(rawName) ? rawName : id;
  const rawColor = typeof u?.color === "string" ? u.color.trim() : "";
  const color = COLOR_RE.test(rawColor) ? rawColor : DEFAULT_USER.color;
  return { id, name, color };
}

export function getMembers(c, { includeHidden = false } = {}) {
  const src = Array.isArray(c?.members) && c.members.length ? c.members : DEFAULT_MEMBERS;
  const out = [];
  const seen = new Set();
  for (const item of src) {
    if (!item || typeof item !== "object") continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id || !MEMBER_ID_RE.test(id)) continue;
    const low = id.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    const rawName = typeof item.name === "string" ? item.name.trim() : "";
    const name = rawName && DISPLAY_NAME_RE.test(rawName) ? rawName : id;
    const rawColor = typeof item.color === "string" ? item.color.trim() : "";
    const color = COLOR_RE.test(rawColor) ? rawColor : "#7a756b";
    const driver = DRIVERS.has(item.driver) ? item.driver : "none";
    const hidden = item.hidden === true;
    if (!includeHidden && hidden) continue;
    out.push({ id, name, color, driver, hidden });
  }
  if (!out.length && includeHidden) {
    return DEFAULT_MEMBERS.map(m => ({ ...m, hidden: false }));
  }
  return out;
}

export function getAllMembers(c) {
  return getMembers(c, { includeHidden: true });
}

export function getMember(c, id) {
  if (typeof id !== "string" || !id) return null;
  return getAllMembers(c).find(m => m.id === id) || null;
}

export function getMemberIds(c, opts) {
  return getMembers(c, opts).map(m => m.id);
}

export function getSpeakerIds(c) {
  const u = getUser(c);
  const out = [u.id];
  for (const m of getAllMembers(c)) {
    if (!out.includes(m.id)) out.push(m.id);
  }
  return out;
}

export function getMemberDisplayName(c, id) {
  const u = getUser(c);
  if (id === u.id) return u.name;
  const m = getMember(c, id);
  return m ? m.name : String(id ?? "");
}

function backupStamp(d = new Date()) {
  const z = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}-${String(d.getMilliseconds()).padStart(3, "0")}`;
}

// 原子写配置，写前将旧文件备份到 state/backup/（只保留最近 10 份）
export function saveCfgAtomic(nextCfg) {
  const p = cfgPath();
  const dir = path.dirname(p);
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(p)) {
    const backupDir = path.join(dir, "state", "backup");
    fs.mkdirSync(backupDir, { recursive: true });
    const bak = path.join(backupDir, `notify-${backupStamp()}.json`);
    fs.copyFileSync(p, bak);
    const list = fs.readdirSync(backupDir)
      .filter(n => n.startsWith("notify-") && n.endsWith(".json"))
      .map(n => ({ n, p: path.join(backupDir, n), m: fs.statSync(path.join(backupDir, n)).mtimeMs }))
      .sort((a, b) => b.m - a.m);
    for (const old of list.slice(10)) { try { fs.unlinkSync(old.p); } catch {} }
  }
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(nextCfg, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, p);
}

// 校验并保存用户称呼与成员表（F4a）：
// - user.id 定下来后不可改，仅改 name/color；
// - 已有成员不允许真删除，缺失的旧成员自动保留并标为 hidden: true（历史消息照常显示）；
// - 若成员 driver 改为 none，其各房间中原本为 headless 的模式安全降级为 off（保留原 session/note）。
export function saveMembersConfig(input) {
  if (!input || typeof input !== "object") throw new Error("参数无效");
  const p = cfgPath();
  const raw = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : { chainCap: false, rooms: {} };
  const curUser = getUser(raw);
  const existingMembers = getAllMembers(raw);
  const existingMap = new Map(existingMembers.map(m => [m.id.toLowerCase(), m]));

  // 1. 校验用户
  const uIn = input.user && typeof input.user === "object" ? input.user : {};
  if (uIn.id !== undefined && String(uIn.id).trim() !== curUser.id) {
    throw new Error(`用户 id（${curUser.id}）定下来后不能修改，只需修改显示称呼`);
  }
  const uName = uIn.name !== undefined ? String(uIn.name).trim() : curUser.name;
  if (!uName || !DISPLAY_NAME_RE.test(uName)) {
    throw new Error("用户称呼不能为空，且不能超过 30 字或包含换行");
  }
  let uColor = curUser.color;
  if (uIn.color !== undefined && String(uIn.color).trim() !== "") {
    const cStr = String(uIn.color).trim();
    if (!COLOR_RE.test(cStr)) throw new Error("用户颜色格式非法，须为 #RRGGBB：" + cStr);
    uColor = cStr;
  }
  const nextUser = { id: curUser.id, name: uName, ...(uColor !== DEFAULT_USER.color ? { color: uColor } : {}) };

  // 2. 校验成员表
  if (!Array.isArray(input.members) || !input.members.length) {
    throw new Error("成员列表不能为空");
  }
  const nextMembers = [];
  const seenLow = new Set();
  const userLow = curUser.id.toLowerCase();
  const downgradedToNone = new Set();

  for (const item of input.members) {
    if (!item || typeof item !== "object") throw new Error("成员条目格式无效");
    const id = String(item.id ?? "").trim();
    if (!MEMBER_ID_RE.test(id)) {
      throw new Error(`成员 id「${id}」格式非法：仅允许 ASCII 字母、数字和横线（1-32 位，字母或数字开头）`);
    }
    const low = id.toLowerCase();
    if (low === userLow) throw new Error(`成员 id「${id}」不能与用户 id 重名`);
    if (seenLow.has(low)) throw new Error(`成员 id 重复（不区分大小写）：${id}`);
    // 已有成员保持原始大小写 id，避免改坏房间配置键
    const prev = existingMap.get(low);
    if (prev && prev.id !== id) {
      throw new Error(`已有成员 id「${prev.id}」不可修改大小写为「${id}」`);
    }
    seenLow.add(low);

    const name = String(item.name ?? "").trim();
    if (!name || !DISPLAY_NAME_RE.test(name)) {
      throw new Error(`成员 ${id} 的显示称呼不能为空，且不能超过 30 字或包含换行`);
    }
    const color = String(item.color ?? "").trim();
    if (!COLOR_RE.test(color)) {
      throw new Error(`成员 ${id} 的颜色格式非法，须为 #RRGGBB：${color}`);
    }
    const driver = String(item.driver ?? "none").trim();
    if (!DRIVERS.has(driver)) {
      throw new Error(`成员 ${id} 的驱动只能是 ${[...DRIVERS].join(" / ")}，收到：${driver}`);
    }
    const hidden = item.hidden === true;
    if (prev && prev.driver !== "none" && driver === "none") {
      downgradedToNone.add(id);
    }
    const clean = { id, name, color, driver };
    if (hidden) clean.hidden = true;
    nextMembers.push(clean);
  }

  // 防误删：旧成员若未在提交列表中出现，自动保留并标为 hidden: true
  for (const prev of existingMembers) {
    if (!seenLow.has(prev.id.toLowerCase())) {
      nextMembers.push({ id: prev.id, name: prev.name, color: prev.color, driver: prev.driver, hidden: true });
    }
  }

  raw.user = nextUser;
  raw.members = nextMembers;

  // 若成员驱动降级为 none，各房间原 headless 自动降级为 off（不删 session 等字段）
  if (downgradedToNone.size && raw.rooms && typeof raw.rooms === "object") {
    for (const rc of Object.values(raw.rooms)) {
      if (!rc || typeof rc !== "object") continue;
      for (const id of downgradedToNone) {
        if (rc[id] && typeof rc[id] === "object" && resolveMode(rc, id) === "headless") {
          delete rc[id].enabled;
          rc[id].mode = "off";
        }
      }
    }
  }

  saveCfgAtomic(raw);
  return { user: getUser(raw), members: getAllMembers(raw) };
}

// 解析某房间某 AI 的配置模式：headless / wait / off（始终返回真实配置，不受全局 paused 影响）
// 兼容旧写法：没有 mode 时，enabled === true 且有 session -> headless，否则 off
export function resolveMode(roomCfg, ai) {
  const a = roomCfg?.[ai];
  if (!a || typeof a !== "object") return "off";
  if (MODES.has(a.mode)) return a.mode;
  if (a.enabled === true && a.session) return "headless";
  return "off";
}

// 全局暂停状态（F3b）：仅影响 notify.mjs 和 claude-wait.mjs 的运行时唤醒，绝不污染设置抽屉/归档快照
export function isPaused(c) {
  return c?.paused === true;
}

export function effectiveMode(c, room, ai) {
  if (isPaused(c)) return "off";
  const m = getMember(c, ai);
  const mode = resolveMode(c?.rooms?.[room], ai);
  if (m && m.driver === "none" && mode === "headless") return "off";
  return mode;
}

export function setPaused(paused) {
  const p = cfgPath();
  const raw = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : { chainCap: false, rooms: {} };
  raw.paused = Boolean(paused);
  saveCfgAtomic(raw);
  return raw.paused;
}

// F8：解析某房间某成员的生效权限档位，兼容旧配置无感迁移：
// - 房间级 permission 优先；其次兼容顶层 permission；
// - 未显式配置时：agy 若启用了 skipPermissions: true 则迁移为 full，其余（codex/claude/新 agy）默认 standard；
// - dsh / none 不适用，返回 ""。
export function resolveAgentPermission(c, ai, room) {
  const mem = getMember(c, ai);
  const driver = mem?.driver || "none";
  const allowed = getDriverPermissions(driver);
  if (!allowed) return "";
  const a = c?.rooms?.[room]?.[ai];
  const top = c?.[ai];
  if (typeof a?.permission === "string" && allowed.includes(a.permission)) return a.permission;
  if (typeof top?.permission === "string" && allowed.includes(top.permission)) return top.permission;
  if (driver === "agy") {
    const skip = a?.skipPermissions !== undefined ? Boolean(a.skipPermissions) : Boolean(top?.skipPermissions);
    if (skip) return "full";
  }
  return "standard";
}

// 合并某房间某 AI 的生效配置：顶层只继承技术默认值，房间级目录兜底，绝不继承顶层会话/开关/目录
export function target(c, ai, room) {
  const top = c?.[ai];
  const base = {};
  if (top && typeof top === "object") {
    for (const [k, v] of Object.entries(top)) {
      if (!ROOM_ONLY_KEYS.has(k)) base[k] = v;
    }
  }
  const roomCfg = c?.rooms?.[room];
  const aiCfg = roomCfg?.[ai];
  const mode = resolveMode(roomCfg, ai);
  const mem = getMember(c, ai);
  const driver = mem?.driver || "none";
  const permission = resolveAgentPermission(c, ai, room);
  const merged = {
    ...base,
    ...(aiCfg && typeof aiCfg === "object" ? aiCfg : {}),
    mode,
    driver,
    ...(permission ? { permission } : {}),
  };
  if (driver === "codex") {
    merged.networkAccess = aiCfg?.networkAccess === true;
  }
  if (driver === "claude") {
    merged.extraCommands = cleanExtraCommands(aiCfg?.extraCommands);
  }
  if (!aiCfg?.cwd && roomCfg?.cwd) merged.cwd = roomCfg.cwd;
  if (driver === "codex" && aiCfg?.writableRoots === undefined && Array.isArray(roomCfg?.extraDirs)) {
    merged.writableRoots = roomCfg.extraDirs;
  }
  if ((driver === "agy" || driver === "claude") && aiCfg?.addDirs === undefined && Array.isArray(roomCfg?.extraDirs)) {
    merged.addDirs = roomCfg.extraDirs;
  }
  return merged;
}

export function roomModesSummary(c, roomNames) {
  const out = {};
  const memberIds = getMemberIds(c, { includeHidden: true });
  for (const r of roomNames) {
    out[r] = {};
    for (const ai of memberIds) out[r][ai] = resolveMode(c?.rooms?.[r], ai);
  }
  return out;
}

const PRESENCE_TTL_MS = 90000;

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { return e?.code === "EPERM"; }
}

// 读取 agy CLI 本地会话文件体积（.db / .db-wal / .pb，仅 O(1) statSync，零正文读取）
export function readAgySessionSize(sessionId) {
  const sid = String(sessionId || "").trim();
  if (!sid || !isValidSessionId(sid)) return null;
  const bases = [
    path.join(os.homedir(), ".gemini", "antigravity-cli", "conversations"),
    path.join(os.homedir(), ".gemini", "antigravity", "conversations"),
  ];
  for (const dir of bases) {
    for (const ext of [".db", ".pb"]) {
      const p = path.join(dir, `${sid}${ext}`);
      try {
        const st = fs.statSync(p);
        if (st.isFile()) {
          let bytes = st.size;
          if (ext === ".db") {
            try {
              const wal = fs.statSync(p + "-wal");
              if (wal.isFile()) bytes += wal.size;
            } catch {}
          }
          const mb = Math.round((bytes / (1024 * 1024)) * 10) / 10;
          const level = mb >= AGY_SESSION_HOT_MB ? "hot" : (mb >= AGY_SESSION_WARN_MB ? "warn" : "ok");
          return { exists: true, bytes, mb, level, path: p };
        }
      } catch {}
    }
  }
  return { exists: false, bytes: 0, mb: 0, level: "ok", path: "" };
}

export function readRoomSessionSizes(c, room) {
  const out = {};
  if (!room) return out;
  for (const mem of getAllMembers(c)) {
    if (mem.driver !== "agy") continue;
    const tg = target(c, mem.id, room);
    if (!tg?.session) continue;
    const info = readAgySessionSize(tg.session);
    if (info) out[mem.id] = info;
  }
  return out;
}

// 汇总某房间各成员的桌面等待在线状态（F2.1 / F3d / F4a）：beatAt 在 90 秒内且 pid 存活才算在线
export function readRoomPresence(room, c = loadCfg()) {
  const out = {};
  const stateDir = path.join(HERE, "state");
  const now = Date.now();
  for (const ai of getMemberIds(c, { includeHidden: true })) {
    const f = path.join(stateDir, `presence-${ai}-${room}.json`);
    let rec = null;
    try {
      const raw = JSON.parse(fs.readFileSync(f, "utf8"));
      if (raw && typeof raw === "object") rec = raw;
    } catch {}
    if (!rec) {
      out[ai] = { online: false, pid: null, startedAt: null, beatAt: null, label: "", session: "" };
      continue;
    }
    const pid = Number.isInteger(rec.pid) ? rec.pid : null;
    const beatMs = typeof rec.beatAt === "number" ? rec.beatAt : Date.parse(rec.beatAt);
    const startMs = typeof rec.startedAt === "number" ? rec.startedAt : Date.parse(rec.startedAt);
    const fresh = Number.isFinite(beatMs) && (now - beatMs) <= PRESENCE_TTL_MS && (beatMs - now) <= 60000;
    const alive = pid !== null && isPidAlive(pid);
    const rawSid = typeof rec.session === "string" ? rec.session.trim() : "";
    out[ai] = {
      online: fresh && alive,
      pid,
      startedAt: Number.isFinite(startMs) ? startMs : null,
      beatAt: Number.isFinite(beatMs) ? beatMs : null,
      label: typeof rec.label === "string" ? rec.label : "",
      session: rawSid && isValidSessionId(rawSid) ? rawSid : "",
    };
  }
  return out;
}

// 修改某房间某 AI 的 mode（仅动 rooms[room][ai].mode，保留其他字段）
export function setRoomAgentMode(room, ai, mode) {
  const p = cfgPath();
  const raw = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : { chainCap: false, rooms: {} };
  const mem = getMember(raw, ai);
  if (!mem) throw new Error("未知成员：" + ai);
  if (!MODES.has(mode)) throw new Error("无效 mode：" + mode);
  if (mem.driver === "none" && mode === "headless") {
    throw new Error(`${mem.name} (${ai}) 的驱动为 none，不支持后台唤起`);
  }
  if (!raw.rooms || typeof raw.rooms !== "object") raw.rooms = {};
  if (!raw.rooms[room] || typeof raw.rooms[room] !== "object") raw.rooms[room] = {};
  const prev = raw.rooms[room][ai] && typeof raw.rooms[room][ai] === "object" ? { ...raw.rooms[room][ai] } : {};
  delete prev.enabled;
  prev.mode = mode;
  raw.rooms[room][ai] = prev;
  saveCfgAtomic(raw);
  return prev;
}

// 绑定某房间某 AI 的会话 id 并设为目标 mode（F3d bootstrap 用，原子写，旧 id 记进 note）
export function bindRoomAgentSession(room, ai, session, { mode = "headless" } = {}) {
  const p = cfgPath();
  const raw = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : { chainCap: false, rooms: {} };
  if (!getMember(raw, ai)) throw new Error("未知成员：" + ai);
  if (!MODES.has(mode)) throw new Error("无效 mode：" + mode);
  const sid = String(session ?? "").trim();
  if (!isValidSessionId(sid)) throw new Error(`${ai} 的会话 id 格式非法：${sid}`);
  if (!raw.rooms || typeof raw.rooms !== "object") raw.rooms = {};
  if (!raw.rooms[room] || typeof raw.rooms[room] !== "object") raw.rooms[room] = {};
  const prevAi = raw.rooms[room][ai] && typeof raw.rooms[room][ai] === "object" ? { ...raw.rooms[room][ai] } : {};
  const oldSid = typeof prevAi.session === "string" ? prevAi.session.trim() : "";
  delete prevAi.enabled;
  prevAi.mode = mode;
  prevAi.session = sid;
  if (oldSid && oldSid !== sid) {
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const entry = `${today} 新建专用会话，替换旧会话 ${oldSid}`;
    prevAi.note = prevAi.note ? `${prevAi.note}；${entry}` : entry;
  }
  raw.rooms[room][ai] = prevAi;
  saveCfgAtomic(raw);
  return { prevSession: oldSid, session: sid, mode, note: prevAi.note || "" };
}

function isWinAbsPath(p) {
  return typeof p === "string" && path.isAbsolute(p) && (/^[A-Za-z]:[\\/]/.test(p) || /^\\\\[^\\]+\\[^\\]+/.test(p));
}

function checkAbsPath(p, label, { mustExistDir = false } = {}) {
  if (typeof p !== "string") throw new Error(`${label}必须是字符串`);
  if (FORBIDDEN_RE.test(p)) throw new Error(`${label}不能包含引号或换行：${p}`);
  if (!isWinAbsPath(p)) throw new Error(`${label}必须是绝对路径（带盘符或 UNC）：${p}`);
  if (mustExistDir) {
    let st;
    try { st = fs.statSync(p); } catch { throw new Error(`${label}不存在：${p}`); }
    if (!st.isDirectory()) throw new Error(`${label}不是目录：${p}`);
  }
}

function cleanStrList(arr) {
  if (!Array.isArray(arr)) return [];
  return [...new Set(arr.map(x => String(x ?? "").trim()).filter(Boolean))];
}

function cleanDirList(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const item of arr) {
    const s = String(item ?? "").trim();
    if (!s) continue;
    const key = path.resolve(s).replace(/[\\/]+$/, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

function findSessionConflicts(c, room, activeRoomNames, sessionByAi) {
  const activeSet = new Set(activeRoomNames || []);
  const allMemberIds = getMemberIds(c, { includeHidden: true });
  const hits = [];
  for (const [ai, sid] of Object.entries(sessionByAi)) {
    if (!sid) continue;
    const rooms = [];
    for (const other of activeSet) {
      if (other === room) continue;
      const rc = c?.rooms?.[other];
      if (!rc || rc.archived) continue;
      for (const oAi of allMemberIds) {
        if (rc[oAi]?.session === sid) { rooms.push(other); break; }
      }
    }
    if (rooms.length) hits.push({ ai, session: sid, rooms });
  }
  return hits;
}

export function getRoomConfigView(c, room, activeRoomNames) {
  const rc = c?.rooms?.[room] || {};
  const allMembers = getAllMembers(c);
  const agents = {};
  const resolved = {};
  const sessionByAi = {};
  for (const mem of allMembers) {
    const ai = mem.id;
    const a = rc[ai] && typeof rc[ai] === "object" ? rc[ai] : {};
    const mode = resolveMode(rc, ai);
    const tg = target(c, ai, room);
    const hasEffort = Boolean(getDriverEfforts(mem.driver));
    const hasPerm = Boolean(getDriverPermissions(mem.driver));
    const writableDirs = mem.driver === "codex"
      ? cleanDirList(a.writableRoots)
      : ((mem.driver === "agy" || mem.driver === "claude") ? cleanDirList(a.addDirs) : []);
    agents[ai] = {
      mode,
      session: typeof a.session === "string" ? a.session : "",
      model: typeof a.model === "string" ? a.model : "",
      ...(hasEffort ? { reasoningEffort: typeof a.reasoningEffort === "string" ? a.reasoningEffort : "" } : {}),
      ...(hasPerm ? { permission: resolveAgentPermission(c, ai, room), writableDirs } : {}),
      ...(mem.driver === "codex" ? { networkAccess: a.networkAccess === true } : {}),
      ...(mem.driver === "claude" ? { extraCommands: cleanExtraCommands(a.extraCommands) } : {}),
    };
    resolved[ai] = {
      mode,
      driver: mem.driver,
      session: typeof tg.session === "string" ? tg.session : "",
      cwd: tg.cwd || DEFAULT_ROOM_DIR,
      model: typeof tg.model === "string" ? tg.model : "",
      ...(hasEffort ? { reasoningEffort: typeof tg.reasoningEffort === "string" ? tg.reasoningEffort : "" } : {}),
      ...(hasPerm ? { permission: tg.permission || "standard" } : {}),
      ...(mem.driver === "codex" ? { networkAccess: Boolean(tg.networkAccess), writableRoots: cleanStrList(tg.writableRoots) } : {}),
      ...(mem.driver === "agy" ? { addDirs: cleanStrList(tg.addDirs) } : {}),
      ...(mem.driver === "claude" ? { addDirs: cleanStrList(tg.addDirs), extraCommands: cleanExtraCommands(tg.extraCommands) } : {}),
    };
    if (agents[ai].session) sessionByAi[ai] = agents[ai].session;
  }
  const onboardingFiles = cleanStrList(rc.onboardingFiles);
  const onboardingExists = onboardingFiles.map(f => ({
    path: f,
    exists: (() => { try { return fs.existsSync(f) && fs.statSync(f).isFile(); } catch { return false; } })(),
  }));
  const conflictList = findSessionConflicts(c, room, activeRoomNames, sessionByAi);
  const conflicts = {};
  for (const h of conflictList) conflicts[h.ai] = h.rooms;
  return {
    room,
    user: getUser(c),
    members: allMembers,
    modelPresets: getModelPresets(c),
    modelRules: DRIVER_MODEL_RULES,
    driverEfforts: DRIVER_EFFORTS,
    driverPermissions: DRIVER_PERMISSIONS,
    codexCache: readCodexModelsCache(c),
    bootstrapDrivers: [...BOOTSTRAP_DRIVERS],
    globalChainCap: c?.chainCap === false ? false : (typeof c?.chainCap === "number" ? c.chainCap : false),
    cfg: {
      cwd: typeof rc.cwd === "string" ? rc.cwd : "",
      extraDirs: cleanStrList(rc.extraDirs),
      onboardingFiles,
      autonomy: typeof rc.autonomy === "string" ? rc.autonomy : "",
      chainCap: rc.chainCap === false ? false : (typeof rc.chainCap === "number" ? rc.chainCap : null),
      contextBefore: (typeof rc.contextBefore === "number" && Number.isInteger(rc.contextBefore) && rc.contextBefore >= 0 && rc.contextBefore <= MAX_CONTEXT_BEFORE) ? rc.contextBefore : null,
      agents,
    },
    resolved,
    sessionSizes: readRoomSessionSizes(c, room),
    onboardingExists,
    conflicts,
  };
}

// 校验并保存单房间配置：只改 rooms[room] 子树，保留未知字段与未提交的隐藏成员配置，冲突返回 409
export function validateAndSaveRoomConfig(room, input, { activeRoomNames, force = false } = {}) {
  if (!input || typeof input !== "object") throw new Error("配置内容无效");
  const cwd = String(input.cwd ?? "").trim();
  if (cwd) checkAbsPath(cwd, "工作目录 cwd", { mustExistDir: true });

  const extraDirs = cleanStrList(input.extraDirs);
  for (const d of extraDirs) checkAbsPath(d, "附加目录 extraDirs", { mustExistDir: true });

  const onboardingFiles = cleanStrList(input.onboardingFiles);
  for (const f of onboardingFiles) checkAbsPath(f, "必读文件 onboardingFiles", { mustExistDir: false });

  const autonomy = String(input.autonomy ?? "").trim();

  let chainCap;
  if (input.chainCap === false) chainCap = false;
  else if (input.chainCap === null || input.chainCap === undefined || input.chainCap === "") chainCap = undefined;
  else {
    const n = Number(input.chainCap);
    if (!Number.isInteger(n) || n < 1) throw new Error("防刷屏上限必须是正整数或勾选不限");
    chainCap = n;
  }

  let contextBefore;
  if (input.contextBefore === null || input.contextBefore === undefined || input.contextBefore === "") contextBefore = undefined;
  else {
    const n = Number(input.contextBefore);
    if (!Number.isInteger(n) || n < 0 || n > MAX_CONTEXT_BEFORE) {
      throw new Error(`唤醒前文条数必须是 0～${MAX_CONTEXT_BEFORE} 的整数`);
    }
    contextBefore = n;
  }

  const p = cfgPath();
  const raw = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : { chainCap: false, rooms: {} };
  if (!raw.rooms || typeof raw.rooms !== "object") raw.rooms = {};
  const allMembers = getAllMembers(raw);

  const agentsIn = input.agents && typeof input.agents === "object" ? input.agents : {};
  const agentsClean = {};
  const sessionByAi = {};
  for (const mem of allMembers) {
    const ai = mem.id;
    // 隐藏成员如果前端未提交，保留房间里原有的配置不动
    if (mem.hidden && !Object.prototype.hasOwnProperty.call(agentsIn, ai)) continue;
    const a = agentsIn[ai] && typeof agentsIn[ai] === "object" ? agentsIn[ai] : {};
    const mode = String(a.mode ?? "off").trim();
    if (!MODES.has(mode)) throw new Error(`${mem.name} (${ai}) 的唤醒方式只能是 headless / wait / off，收到：${mode}`);
    if (mem.driver === "none" && mode === "headless") {
      throw new Error(`${mem.name} (${ai}) 的驱动为 none，仅支持桌面等待 (wait) 或关 (off)`);
    }
    const session = String(a.session ?? "").trim();
    const model = String(a.model ?? "").trim();
    if (session) {
      if (!isValidSessionId(session))
        throw new Error(`${mem.name} (${ai}) 的会话 id 格式非法（仅允许 6-80 位字母/数字/横线，不含引号换行）：${session}`);
      sessionByAi[ai] = session;
    }
    if (mode === "headless" && !session) {
      throw new Error(`${mem.name} (${ai}) 设为后台唤起（headless）时必须填写会话 id`);
    }
    if (model) {
      if (!isValidModelName(model))
        throw new Error(`${mem.name} (${ai}) 的模型名格式非法（仅允许 1-60 位字母/数字/下划线/点/横线）：${model}`);
    }
    const allowedEfforts = getDriverEfforts(mem.driver);
    let reasoningEffort = "";
    if (allowedEfforts) {
      reasoningEffort = String(a.reasoningEffort ?? "").trim();
      if (reasoningEffort && !allowedEfforts.includes(reasoningEffort)) {
        throw new Error(`${mem.name} (${ai}) 的思考强度只能是留空（默认）或 ${allowedEfforts.join(" / ")}，收到：${reasoningEffort}`);
      }
      if (mem.driver === "agy" && reasoningEffort) {
        const effModel = model || (typeof raw?.[ai]?.model === "string" ? raw[ai].model.trim() : "");
        const suffix = agyModelEffortSuffix(effModel);
        if (suffix && suffix !== reasoningEffort) {
          throw new Error(`${mem.name} (${ai}) 当前生效模型「${effModel}」已自带思考强度（${suffix}），与思考强度「${reasoningEffort}」冲突；请将思考强度设为默认，或改用不带强度后缀的模型名`);
        }
      }
    }
    const allowedPerms = getDriverPermissions(mem.driver);
    let permission = "";
    let writableDirs = null; // null 表示本次未提交该字段，保留原值
    let networkAccess = null;
    let extraCommands = null;
    if (allowedPerms) {
      const hasPermIn = Object.prototype.hasOwnProperty.call(a, "permission") && String(a.permission ?? "").trim() !== "";
      permission = hasPermIn ? String(a.permission).trim() : resolveAgentPermission(raw, ai, room);
      if (!allowedPerms.includes(permission)) {
        const extraNote = mem.driver === "agy" && permission === "readonly"
          ? "（agy CLI 无头模式不支持只读发帖）"
          : "";
        throw new Error(`${mem.name} (${ai}) 不支持权限档位「${permission}」${extraNote}，可选：${allowedPerms.join(" / ")}`);
      }
      if (Object.prototype.hasOwnProperty.call(a, "writableDirs")) {
        writableDirs = cleanDirList(a.writableDirs);
        for (const d of writableDirs) {
          checkAbsPath(d, `${mem.name} (${ai}) 额外可写目录`, { mustExistDir: true });
        }
      }
      if (mem.driver === "codex" && Object.prototype.hasOwnProperty.call(a, "networkAccess")) {
        if (typeof a.networkAccess !== "boolean") {
          throw new Error(`${mem.name} (${ai}) 的联网开关必须是布尔值`);
        }
        networkAccess = a.networkAccess;
      }
      if (mem.driver === "claude" && Object.prototype.hasOwnProperty.call(a, "extraCommands")) {
        extraCommands = cleanExtraCommands(a.extraCommands);
        for (const cmd of extraCommands) {
          if (!isValidExtraCommand(cmd)) {
            throw new Error(`${mem.name} (${ai}) 的额外允许命令「${cmd}」格式非法（仅允许命令名及可选安全子命令，禁止引号/通配符/管道分号等字符）`);
          }
        }
      }
    }
    agentsClean[ai] = {
      mode, session, model, reasoningEffort, hasEffort: Boolean(allowedEfforts),
      driver: mem.driver, hasPerm: Boolean(allowedPerms), permission, writableDirs, networkAccess, extraCommands,
    };
  }

  const conflicts = findSessionConflicts(raw, room, activeRoomNames, sessionByAi);
  if (conflicts.length && !force) {
    const msg = conflicts.map(h => `${getMemberDisplayName(raw, h.ai)} 的会话已绑在：${h.rooms.join("、")}`).join("；");
    const err = new Error(msg);
    err.status = 409;
    err.conflicts = conflicts;
    throw err;
  }

  const prevRoom = raw.rooms[room] && typeof raw.rooms[room] === "object" ? { ...raw.rooms[room] } : {};
  if (cwd) prevRoom.cwd = cwd; else delete prevRoom.cwd;
  if (extraDirs.length) prevRoom.extraDirs = extraDirs; else delete prevRoom.extraDirs;
  if (onboardingFiles.length) prevRoom.onboardingFiles = onboardingFiles; else delete prevRoom.onboardingFiles;
  if (autonomy) prevRoom.autonomy = autonomy; else delete prevRoom.autonomy;
  if (chainCap === undefined) delete prevRoom.chainCap; else prevRoom.chainCap = chainCap;
  if (contextBefore === undefined) delete prevRoom.contextBefore; else prevRoom.contextBefore = contextBefore;

  for (const [ai, clean] of Object.entries(agentsClean)) {
    const prevAi = prevRoom[ai] && typeof prevRoom[ai] === "object" ? { ...prevRoom[ai] } : {};
    delete prevAi.enabled;
    prevAi.mode = clean.mode;
    if (clean.session) prevAi.session = clean.session; else delete prevAi.session;
    if (clean.model) prevAi.model = clean.model; else delete prevAi.model;
    if (clean.hasEffort) {
      if (clean.reasoningEffort) prevAi.reasoningEffort = clean.reasoningEffort;
      else delete prevAi.reasoningEffort;
    }
    if (clean.hasPerm) {
      prevAi.permission = clean.permission;
      if (clean.driver === "agy" && clean.permission !== "full") {
        delete prevAi.skipPermissions;
      }
      if (clean.writableDirs !== null) {
        const dirKey = clean.driver === "codex" ? "writableRoots" : "addDirs";
        if (clean.writableDirs.length) prevAi[dirKey] = clean.writableDirs;
        else delete prevAi[dirKey];
      }
      if (clean.driver === "codex" && clean.networkAccess !== null) {
        if (clean.networkAccess) prevAi.networkAccess = true;
        else delete prevAi.networkAccess;
      }
      if (clean.driver === "claude" && clean.extraCommands !== null) {
        if (clean.extraCommands.length) prevAi.extraCommands = clean.extraCommands;
        else delete prevAi.extraCommands;
      }
    }
    prevRoom[ai] = prevAi;
  }

  raw.rooms[room] = prevRoom;
  saveCfgAtomic(raw);
  const view = getRoomConfigView(raw, room, activeRoomNames);
  const warnings = [];
  for (const mem of allMembers) {
    if (mem.driver !== "codex") continue;
    const clean = agentsClean[mem.id];
    if (!clean || clean.mode !== "headless" || !clean.reasoningEffort) continue;
    const effModel = clean.model || (typeof raw?.[mem.id]?.model === "string" ? raw[mem.id].model.trim() : "");
    const w = checkCodexEffortSoft(effModel, clean.reasoningEffort, view.codexCache);
    if (w) warnings.push({ ai: mem.id, message: `${mem.name}：${w}` });
  }
  return warnings.length ? { ...view, warnings } : view;
}

// 归档联动：记录原 mode -> 全部改 off -> 标记 archived / archivedAt
export function markRoomArchived(room) {
  const p = cfgPath();
  if (!fs.existsSync(p)) return;
  const raw = JSON.parse(fs.readFileSync(p, "utf8"));
  if (!raw.rooms || typeof raw.rooms !== "object") raw.rooms = {};
  const rc = raw.rooms[room] && typeof raw.rooms[room] === "object" ? { ...raw.rooms[room] } : {};
  const before = {};
  for (const ai of getMemberIds(raw, { includeHidden: true })) {
    before[ai] = resolveMode(rc, ai);
    const prevAi = rc[ai] && typeof rc[ai] === "object" ? { ...rc[ai] } : {};
    delete prevAi.enabled;
    prevAi.mode = "off";
    rc[ai] = prevAi;
  }
  rc.modesBeforeArchive = before;
  rc.archived = true;
  rc.archivedAt = new Date().toISOString();
  raw.rooms[room] = rc;
  saveCfgAtomic(raw);
}

// 恢复联动：按 modesBeforeArchive 还原成员 mode，清除归档标记
export function markRoomUnarchived(room) {
  const p = cfgPath();
  if (!fs.existsSync(p)) return;
  const raw = JSON.parse(fs.readFileSync(p, "utf8"));
  const rc = raw.rooms?.[room];
  if (!rc || typeof rc !== "object") return;
  const before = rc.modesBeforeArchive && typeof rc.modesBeforeArchive === "object" ? rc.modesBeforeArchive : {};
  for (const ai of getMemberIds(raw, { includeHidden: true })) {
    if (MODES.has(before[ai])) {
      const prevAi = rc[ai] && typeof rc[ai] === "object" ? { ...rc[ai] } : {};
      delete prevAi.enabled;
      prevAi.mode = before[ai];
      rc[ai] = prevAi;
    }
  }
  delete rc.modesBeforeArchive;
  delete rc.archived;
  delete rc.archivedAt;
  raw.rooms[room] = rc;
  saveCfgAtomic(raw);
}

function makeRoomAsciiSlug(room) {
  const s = String(room || "").trim();
  if (/^[A-Za-z0-9._-]+$/.test(s)) {
    const ascii = s.replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
    if (ascii.length >= 2) return ascii.toLowerCase().slice(0, 28);
  }
  const hex = Array.from(s).map(ch => ch.charCodeAt(0).toString(16)).join("").slice(0, 16);
  return hex || String(Date.now()).slice(-8);
}

function collectUsedSessions(raw) {
  const used = new Set();
  for (const rc of Object.values(raw?.rooms || {})) {
    if (!rc || typeof rc !== "object") continue;
    for (const v of Object.values(rc)) {
      if (v && typeof v === "object" && typeof v.session === "string" && v.session.trim()) {
        used.add(v.session.trim());
      }
    }
  }
  return used;
}

// 从现有活跃房间中提取某成员最近使用的技术参数模板（不继承 session/note/full 权限）
function findLatestMemberTemplate(raw, ai) {
  const entries = Object.entries(raw?.rooms || {});
  for (let i = entries.length - 1; i >= 0; i--) {
    const [, rc] = entries[i];
    if (!rc || typeof rc !== "object" || rc.archived) continue;
    const a = rc[ai];
    if (!a || typeof a !== "object") continue;
    if (resolveMode(rc, ai) === "headless" || a.model || a.baseUrl) return a;
  }
  return null;
}

export function validateNewRoomCwd(cwd, createCwd = false) {
  const cleanCwd = String(cwd || "").trim();
  if (!cleanCwd) return "";
  checkAbsPath(cleanCwd, "工作目录 cwd", { mustExistDir: !createCwd });
  return cleanCwd;
}

// 新建房间时写入初始配置（cwd、autonomy、自动接入成员的模型/权限等模板；openai 驱动立即生成唯一 session 并设为 headless）
export function initNewRoomConfig(room, { cwd = "", createCwd = false, autonomy = "", autoConnectIds = null } = {}) {
  const cleanCwd = validateNewRoomCwd(cwd, createCwd);
  if (cleanCwd && createCwd) {
    fs.mkdirSync(cleanCwd, { recursive: true });
    checkAbsPath(cleanCwd, "工作目录 cwd", { mustExistDir: true });
  }

  const p = cfgPath();
  const raw = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : { chainCap: false, rooms: {} };
  if (!raw.rooms || typeof raw.rooms !== "object") raw.rooms = {};

  const allMembers = getAllMembers(raw);
  const memberById = new Map(allMembers.map(m => [m.id, m]));
  const wantedIds = Array.isArray(autoConnectIds)
    ? [...new Set(autoConnectIds.map(x => String(x || "").trim()).filter(id => memberById.has(id)))]
    : DEFAULT_AUTO_CONNECT_IDS.filter(id => memberById.has(id));

  const nextRoom = raw.rooms[room] && typeof raw.rooms[room] === "object" ? { ...raw.rooms[room] } : {};
  if (cleanCwd) nextRoom.cwd = cleanCwd;
  const cleanAuto = String(autonomy || "").trim();
  if (cleanAuto) nextRoom.autonomy = cleanAuto;
  if (nextRoom.chainCap === undefined) nextRoom.chainCap = false;

  const usedSessions = collectUsedSessions(raw);
  const slug = makeRoomAsciiSlug(room);
  const readyImmediately = [];
  const toBootstrap = [];
  const skipped = [];

  for (const ai of wantedIds) {
    const mem = memberById.get(ai);
    if (!mem || mem.driver === "none") {
      skipped.push({ ai, name: mem?.name || ai, reason: "驱动为 none，不支持后台唤起" });
      continue;
    }
    const tpl = findLatestMemberTemplate(raw, ai) || {};
    const rec = nextRoom[ai] && typeof nextRoom[ai] === "object" ? { ...nextRoom[ai] } : {};
    delete rec.enabled;
    delete rec.skipPermissions;

    // 继承常用技术参数（模型、思考强度、联网、配额、OpenAI 端点参数等），权限统一默认 standard 保安全
    if (typeof tpl.model === "string" && tpl.model.trim()) rec.model = tpl.model.trim();
    if (typeof tpl.reasoningEffort === "string" && tpl.reasoningEffort.trim()) rec.reasoningEffort = tpl.reasoningEffort.trim();
    if (getDriverPermissions(mem.driver)) rec.permission = "standard";
    if (mem.driver === "codex") {
      if (tpl.networkAccess === true) rec.networkAccess = true;
      if (tpl.quota && typeof tpl.quota === "object") rec.quota = { ...tpl.quota };
    }
    if (mem.driver === "agy") {
      rec.addDirs = [ROOM_DIR];
    }

    if (mem.driver === "openai") {
      if (typeof tpl.baseUrl === "string" && tpl.baseUrl.trim()) rec.baseUrl = tpl.baseUrl.trim();
      if (typeof tpl.keyFile === "string" && tpl.keyFile.trim()) rec.keyFile = tpl.keyFile.trim();
      if (typeof tpl.apiKey === "string" && tpl.apiKey.trim()) rec.apiKey = tpl.apiKey.trim();
      if (Number.isFinite(Number(tpl.maxToolTurns))) rec.maxToolTurns = Number(tpl.maxToolTurns);
      if (Number.isFinite(Number(tpl.maxTokens))) rec.maxTokens = Number(tpl.maxTokens);
      if (Number.isFinite(Number(tpl.timeoutMinutes))) rec.timeoutMinutes = Number(tpl.timeoutMinutes);
      let sid = `${ai.toLowerCase()}-${slug}`;
      if (sid.length < 6) sid = `${sid}-room`;
      let idx = 2;
      while (usedSessions.has(sid) && idx < 1000) {
        sid = `${ai.toLowerCase()}-${slug}-${idx}`;
        idx += 1;
      }
      usedSessions.add(sid);
      rec.session = sid;
      rec.mode = "headless";
      nextRoom[ai] = rec;
      readyImmediately.push(ai);
    } else if (BOOTSTRAP_DRIVERS.has(mem.driver)) {
      rec.mode = rec.mode || "off";
      nextRoom[ai] = rec;
      toBootstrap.push({ ai, driver: mem.driver });
    } else {
      skipped.push({ ai, name: mem.name, reason: `驱动 ${mem.driver} 不支持自动新建会话` });
    }
  }

  raw.rooms[room] = nextRoom;
  saveCfgAtomic(raw);
  return { readyImmediately, toBootstrap, skipped };
}

// 删除已归档房间的配置项（仅命令行 delete --force 调用）
export function deleteRoomConfig(room) {
  const p = cfgPath();
  if (!fs.existsSync(p)) return;
  const raw = JSON.parse(fs.readFileSync(p, "utf8"));
  if (raw.rooms && Object.prototype.hasOwnProperty.call(raw.rooms, room)) {
    delete raw.rooms[room];
    saveCfgAtomic(raw);
  }
}
