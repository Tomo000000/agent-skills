#!/usr/bin/env node
// 找旧活：按关键词同时查 项目说明（AGENTS.md / NEXT.md）、文件（Spotlight）、Claude Code 和 dsh 的历史对话。
// 只读，不改任何文件，不联网。
//   node find_work.mjs search 关键词1 [关键词2 ...] [--limit 8] [--since 2026-10-01]
//   node find_work.mjs show <会话id前缀> [--tail 30]     看某次对话说了什么、最后改了哪些文件
// 多个关键词：同一个会话 / 文件里都要出现（AND）。
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join, basename } from "node:path";
import zlib from "node:zlib";

const HOME = homedir();
// 放项目文件夹的地方（往下找 3 层 AGENTS.md / NEXT.md）；用冒号分隔的 FIND_OLD_WORK_ROOTS 覆盖
const REGIONS = (process.env.FIND_OLD_WORK_ROOTS || [join(HOME, "Desktop"), join(HOME, "Documents"), join(HOME, "tools")].join(":")).split(":").filter(Boolean);
const FILE_ROOTS = [join(HOME, "Desktop"), join(HOME, "Documents"), join(HOME, "tools"), join(HOME, "Downloads")];
const CLAUDE_DIR = join(HOME, ".claude/projects");
const DSH_DIR = join(HOME, ".dsh/sessions");
const SKIP_PATH = /\/(\.backup|node_modules|\.git|\.venv|venv|__pycache__|lib|dist)\/|\/~\$|\.DS_Store$|\/\.claude\/projects\//;
const DOC_RE = /\/Users\/[^\n\t"'`<>|*?{}，。；：、！？“”‘’]+?\.(?:docx|doc|pdf|xlsx|xls|pptx|md|txt|csv|zip)(?![A-Za-z])/g;

const args = process.argv.slice(2);
const cmd = args.shift();
const opt = (name, dflt) => {
  const i = args.indexOf(name);
  if (i < 0) return dflt;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};

const day = (ms) => (ms ? new Date(ms).toLocaleString("sv-SE", { hour12: false }).slice(0, 16) : "?");
const short = (p) => p.replace(HOME, "~");
const oneLine = (s) => s.replace(/\s+/g, " ").trim();

function snippet(text, kws, width = 70) {
  const lower = text.toLowerCase();
  let at = -1;
  for (const k of kws) { at = lower.indexOf(k); if (at >= 0) break; }
  if (at < 0) return "";
  const s = Math.max(0, at - width), e = Math.min(text.length, at + width);
  return (s > 0 ? "…" : "") + oneLine(text.slice(s, e)) + (e < text.length ? "…" : "");
}

// ---------- 会话读取 ----------
function textOfContent(c) {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.map((b) => (b?.type === "text" ? b.text : "")).filter(Boolean).join("\n");
}

/** Claude Code 会话 → { id, title, start, end, cwd, msgs: [{role, time, text}], files: Set } */
function readClaude(file) {
  const raw = readFileSync(file, "utf8");
  const s = { kind: "Claude", id: basename(file, ".jsonl"), file, title: "", start: 0, end: 0, cwd: "", msgs: [], files: new Set(), raw };
  for (const line of raw.split("\n")) {
    if (!line) continue;
    let d; try { d = JSON.parse(line); } catch { continue; }
    if (d.type === "ai-title" && d.aiTitle) s.title = d.aiTitle;
    if (d.type === "summary" && d.summary && !s.title) s.title = d.summary;
    if (d.type !== "user" && d.type !== "assistant") continue;
    if (d.isSidechain || d.isMeta) continue;
    const t = d.timestamp ? Date.parse(d.timestamp) : 0;
    if (t) { s.start ||= t; s.end = t; }
    if (d.cwd && !s.cwd) s.cwd = d.cwd;
    const c = d.message?.content;
    if (d.type === "user") {
      const text = textOfContent(c);
      if (text && !/^<(command|local-command|system-reminder)/.test(text.trim())) s.msgs.push({ role: "用户", time: t, text });
    } else if (Array.isArray(c)) {
      for (const b of c) {
        if (b.type === "text" && b.text) s.msgs.push({ role: "AI", time: t, text: b.text });
        if (b.type === "tool_use") {
          const fp = b.input?.file_path || b.input?.notebook_path;
          if (fp && /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(b.name)) s.files.add(fp);
          const inp = JSON.stringify(b.input ?? {});
          s.msgs.push({ role: "工具", time: t, text: `${b.name} ${inp.slice(0, 2000)}` });
        }
      }
    }
  }
  return s;
}

function zstdText(buf) {
  const M = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
  const idx = [];
  for (let i = buf.indexOf(M); i >= 0; i = buf.indexOf(M, i + 4)) idx.push(i);
  let out = "";
  for (let k = 0; k < idx.length; k++) {
    try { out += zlib.zstdDecompressSync(buf.subarray(idx[k], idx[k + 1] ?? buf.length)).toString("utf8"); } catch { /* 帧内误命中魔数，跳过 */ }
  }
  return out;
}

/** dsh 会话（session.v4.jsonl.zstd，多帧拼接） */
function readDsh(file) {
  const raw = zstdText(readFileSync(file));
  const s = { kind: "dsh", id: basename(join(file, "..")).replace(/^session-/, ""), file, title: "", start: 0, end: 0, cwd: "", msgs: [], files: new Set(), raw, origin: "" };
  for (const line of raw.split("\n")) {
    if (!line) continue;
    let d; try { d = JSON.parse(line); } catch { continue; }
    const t = d.time || d.createdAt || 0;
    if (d.type === "session") { s.cwd = d.cwd || ""; s.origin = d.origin || ""; s.start = d.createdAt || 0; }
    if (d.type === "session/title" && d.data?.title) s.title = d.data.title;
    if (d.type === "subagent/descriptor" && d.data?.label && !s.title) s.title = d.data.label;
    if (t) { s.start ||= t; s.end = Math.max(s.end, t); }
    if (d.type === "user/message") {
      const text = textOfContent(d.data?.content);
      if (text) s.msgs.push({ role: "用户", time: t, text });
    } else if (d.type === "assistant/message") {
      for (const b of d.data?.message?.content ?? []) {
        if (b.type === "text" && b.text) s.msgs.push({ role: "AI", time: t, text: b.text });
      }
    } else if (d.type === "tool/call") {
      const a = String(d.data?.arguments ?? "");
      s.msgs.push({ role: "工具", time: t, text: `${d.data?.name} ${a.slice(0, 2000)}` });
      if (/^(write|edit|write_file|edit_file|apply_patch)$/i.test(d.data?.name || "")) {
        try { const j = JSON.parse(a); const fp = j.path || j.file_path; if (fp) s.files.add(fp); } catch { /* */ }
      }
    }
  }
  if (s.origin === "subagent") s.title = `[子任务] ${s.title}`;
  return s;
}

function* sessionFiles() {
  if (existsSync(CLAUDE_DIR)) for (const p of readdirSync(CLAUDE_DIR)) {
    const dir = join(CLAUDE_DIR, p);
    let names; try { names = readdirSync(dir); } catch { continue; }
    for (const n of names) if (n.endsWith(".jsonl")) yield ["Claude", join(dir, n)];
  }
  if (existsSync(DSH_DIR)) for (const p of readdirSync(DSH_DIR)) {
    let ids; try { ids = readdirSync(join(DSH_DIR, p)); } catch { continue; }
    for (const id of ids) {
      const f = join(DSH_DIR, p, id, "session.v4.jsonl.zstd");
      if (existsSync(f)) yield ["dsh", f];
    }
  }
}

/** 会话里提到的文档路径（现在还在的排前面） */
function docsMentioned(s, kws) {
  const found = new Map();
  for (const f of s.files) found.set(f, true);
  for (const m of s.msgs) for (const p of m.text.match(DOC_RE) ?? []) found.set(p.replace(/\\$/, ""), true);
  const list = [...found.keys()].filter((p) => !SKIP_PATH.test(p) && !p.includes("/.claude/"));
  const exists = list.filter((p) => { try { return existsSync(p); } catch { return false; } });
  const rel = (p) => kws.some((k) => p.toLowerCase().includes(k));
  const rank = (p) => (/\.(docx|doc|pdf|xlsx|xls|pptx)$/i.test(p) ? 4 : /\.(md|txt|csv|zip)$/i.test(p) ? 2 : 0) + (rel(p) ? 1 : 0);
  exists.sort((a, b) => rank(b) - rank(a));
  return { exists, gone: list.length - exists.length, goneList: list.filter((p) => !exists.includes(p)) };
}

// ---------- 三路搜索 ----------
function searchProjects(kws) {
  const hits = [];
  const walk = (dir, depth) => {
    let ents; try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 3 && !e.name.startsWith(".")) walk(p, depth + 1);
        if (e.name === ".claude") { const n = join(p, "handoff/NEXT.md"); if (existsSync(n)) check(n); }
      } else if (e.name === "AGENTS.md") check(p);
    }
  };
  const check = (f) => {
    const t = readFileSync(f, "utf8");
    const dirName = f.replace(/\/(AGENTS\.md|\.claude\/handoff\/NEXT\.md)$/, "");
    const hay = (dirName + "\n" + t).toLowerCase();
    if (kws.every((k) => hay.includes(k))) hits.push({ f, dirName, snip: snippet(t, kws) || "（文件夹名命中）", mtime: statSync(f).mtimeMs });
  };
  for (const r of REGIONS) walk(r, 0);
  return hits.sort((a, b) => b.mtime - a.mtime);
}

function searchFiles(kws, limit) {
  const seen = new Set(), out = [];
  for (const root of FILE_ROOTS) {
    if (!existsSync(root)) continue;
    let res = "";
    try { res = execFileSync("mdfind", ["-onlyin", root, ...kws], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 << 20 }); } catch { continue; }
    for (const p of res.split("\n")) {
      if (!p || seen.has(p) || SKIP_PATH.test(p)) continue;
      seen.add(p);
      let st; try { st = statSync(p); } catch { continue; }
      const nameHit = kws.every((k) => p.toLowerCase().includes(k));
      out.push({ p, dir: st.isDirectory(), mtime: st.mtimeMs, nameHit });
    }
  }
  // 名字里带关键词的文件夹最有用，其次名字命中的文件，最后是只在正文里出现的
  out.sort((a, b) => (Number(b.nameHit) * 2 + Number(b.dir && b.nameHit)) - (Number(a.nameHit) * 2 + Number(a.dir && a.nameHit)) || b.mtime - a.mtime);
  return { total: out.length, top: out.slice(0, limit * 2) };
}

function searchSessions(kws, limit, since) {
  const hits = [];
  for (const [kind, f] of sessionFiles()) {
    let st; try { st = statSync(f); } catch { continue; }
    if (since && st.mtimeMs < since) continue;
    // 先粗筛：原文里每个关键词都要出现（JSON 转义过的中文也是原样 UTF-8）
    let s;
    if (kind === "Claude") {
      const raw = readFileSync(f, "utf8").toLowerCase();
      if (!kws.every((k) => raw.includes(k))) continue;
      s = readClaude(f);
    } else {
      s = readDsh(f);
      if (!kws.every((k) => s.raw.toLowerCase().includes(k))) continue;
    }
    const all = s.msgs.map((m) => m.text).join("\n").toLowerCase() + "\n" + s.title.toLowerCase();
    if (!kws.every((k) => all.includes(k))) continue;
    // 用户自己说的话里命中的权重最高
    let score = 0; const snips = [];
    for (const m of s.msgs) {
      const low = m.text.toLowerCase();
      const n = kws.filter((k) => low.includes(k)).length;
      if (!n) continue;
      score += n * (m.role === "用户" ? 3 : m.role === "AI" ? 2 : 1);
      const sn = `${m.role}：${snippet(m.text, kws)}`;
      if (snips.length < 3 && m.role !== "工具" && !snips.includes(sn)) snips.push(sn);
    }
    if (!snips.length) { const m = s.msgs.find((m) => kws.some((k) => m.text.toLowerCase().includes(k))); if (m) snips.push(`${m.role}：${snippet(m.text, kws)}`); }
    hits.push({ s, score, snips, docs: docsMentioned(s, kws) });
    delete s.raw;
  }
  hits.sort((a, b) => b.score - a.score || b.s.end - a.s.end);
  return { total: hits.length, top: hits.slice(0, limit) };
}

// ---------- 命令 ----------
function search() {
  const limit = Number(opt("--limit", "8"));
  const sinceStr = opt("--since", "");
  const since = sinceStr ? Date.parse(sinceStr) : 0;
  const kws = args.map((k) => k.toLowerCase()).filter(Boolean);
  if (!kws.length) { console.error("用法：node find_work.mjs search 关键词1 [关键词2 ...]"); process.exit(2); }
  console.log(`# 找旧活：${kws.join(" + ")}\n`);

  const projects = searchProjects(kws);
  console.log(`## 1. 项目（AGENTS.md / NEXT.md）：${projects.length} 个`);
  for (const h of projects.slice(0, limit)) console.log(`- ${short(h.dirName)}  ←${basename(h.f)}，${day(h.mtime)}\n    ${h.snip}`);

  const files = searchFiles(kws, limit);
  console.log(`\n## 2. 文件（Spotlight，名字或正文）：${files.total} 个，列前 ${files.top.length}`);
  for (const h of files.top) console.log(`- ${h.dir ? "[文件夹] " : ""}${short(h.p)}  ${day(h.mtime)}${h.nameHit ? "" : "  （正文命中）"}`);

  const ss = searchSessions(kws, limit, since);
  console.log(`\n## 3. 历史对话：${ss.total} 次，列前 ${ss.top.length}`);
  for (const h of ss.top) {
    const s = h.s;
    console.log(`- [${s.kind}] ${s.id.slice(0, 8)}  ${day(s.start)} ~ ${day(s.end)}  ${oneLine(s.title || "（无标题）").slice(0, 60)}`);
    if (s.cwd && s.cwd !== HOME) console.log(`    目录：${short(s.cwd)}`);
    for (const sn of h.snips) console.log(`    ${sn}`);
    if (h.docs.exists.length) console.log(`    提到的文件：${h.docs.exists.slice(0, 5).map(short).join("；")}${h.docs.exists.length > 5 ? ` 等 ${h.docs.exists.length} 个` : ""}`);
    if (h.docs.gone) console.log(`    （另有 ${h.docs.gone} 个提到的路径现在已不在，可能被移走或改名）`);
  }
  console.log(`\n看某次对话的细节：node find_work.mjs show <会话id前缀>`);
}

function show() {
  const tail = Number(opt("--tail", "30"));
  const id = args[0];
  if (!id) { console.error("用法：node find_work.mjs show <会话id前缀>"); process.exit(2); }
  for (const [kind, f] of sessionFiles()) {
    const sid = kind === "Claude" ? basename(f, ".jsonl") : basename(join(f, "..")).replace(/^session-/, "");
    if (!sid.startsWith(id)) continue;
    const s = kind === "Claude" ? readClaude(f) : readDsh(f);
    console.log(`# [${s.kind}] ${s.id}\n标题：${s.title}\n时间：${day(s.start)} ~ ${day(s.end)}\n目录：${short(s.cwd)}\n记录：${short(f)}\n`);
    const docs = docsMentioned(s, []);
    if (s.files.size) console.log(`改过 / 写过的文件：\n${[...s.files].map((p) => `- ${short(p)}${existsSync(p) ? "" : "（现在不在了）"}`).join("\n")}\n`);
    if (docs.exists.length) console.log(`提到且现在还在的文档：\n${docs.exists.slice(0, 20).map((p) => `- ${short(p)}`).join("\n")}\n`);
    const moved = docs.goneList.filter((p) => /\.(docx|doc|pdf|xlsx|xls|pptx)$/i.test(p)).slice(0, 10);
    if (moved.length) {
      console.log("当时提到、现在原位置没有的文档（按文件名找新位置）：");
      for (const p of moved) {
        let now = [];
        try { now = execFileSync("mdfind", ["-name", basename(p)], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter((x) => x && basename(x) === basename(p) && !SKIP_PATH.test(x)).sort((x, y) => Number(y.includes("/Desktop/")) - Number(x.includes("/Desktop/"))); } catch { /* */ }
        console.log(`- ${short(p)}\n    → ${now.length ? now.slice(0, 3).map(short).join("；") : "没找到同名文件（可能改了名或删了）"}`);
      }
      console.log("");
    }
    const talk = s.msgs.filter((m) => m.role !== "工具");
    const first = talk.find((m) => m.role === "用户");
    if (first) console.log(`## 开头用户说\n${first.text.slice(0, 800)}\n`);
    console.log(`## 最后 ${Math.min(tail, talk.length)} 条（共 ${talk.length} 条）`);
    for (const m of talk.slice(-tail)) console.log(`\n[${day(m.time)} ${m.role}]\n${m.text.slice(0, 1200)}`);
    return;
  }
  console.error(`没找到 id 以 ${id} 开头的会话`);
  process.exit(1);
}

if (cmd === "search") search();
else if (cmd === "show") show();
else { console.error("用法：node find_work.mjs search 关键词... | show <会话id前缀>"); process.exit(2); }
