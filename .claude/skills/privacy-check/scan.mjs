// Gathers privacy evidence for every project in projects.json and prints a Markdown report.
//
//   node .claude/skills/privacy-check/scan.mjs
//
// Per project: a sparse clone of the repo's default branch (source files only), a crawl of the
// live site's bundle, and a visit with headless Chrome/Edge that records requests to other hosts,
// cookies and browser storage. Discovery: every public, non-fork repo of OWNER that links to the
// Info page. Needs Node >= 22 and git; the visit needs Chrome or Edge (or CHROME_PATH).

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const OWNER = "GragonGit";
const PAGES_HOST = "gragongit.github.io";
const INFO_REPO = "GragonGit/Info";
const INFO_LINK_RE = /gragongit\.github\.io\/Info/i;
const WORK_DIR = join(tmpdir(), "info-privacy-scan");
const PROJECTS = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "projects.json"), "utf8"));

const SOURCE_PATTERNS = [
  "*.js", "*.mjs", "*.cjs", "*.ts", "*.mts", "*.tsx", "*.jsx", "*.vue", "*.svelte", "*.astro",
  "*.html", "*.css", "*.scss", "*.sass", "*.json", "*.webmanifest", "*.md", "*.yml", "*.yaml",
  "*.gd", "*.cs", "*.py", "*.toml", "*.cfg", "!package-lock.json", "!pnpm-lock.yaml", "!yarn.lock",
];
const EVIDENCE = {
  storage: /\b(localStorage|sessionStorage|indexedDB|document\.cookie|useCookie|caches\.open|serviceWorker\.register|navigator\.storage)\b/,
  network: /(\bfetch\(|\$fetch\(|\buseFetch\(|XMLHttpRequest|\baxios\b|new WebSocket|sendBeacon|EventSource|\bOctokit\b|HTTPRequest)/,
};
// Hosts whose mere presence usually means a request on page load, or tracking.
const KNOWN_THIRD_PARTY = /fonts\.googleapis\.com|fonts\.gstatic\.com|google-analytics\.com|googletagmanager\.com|doubleclick\.net|api\.iconify\.design|api\.simplesvg\.com|api\.unisvg\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|plausible\.io|matomo|umami|sentry\.io|posthog|hotjar|youtube(-nocookie)?\.com\/embed|player\.vimeo\.com|recaptcha|gravatar\.com|connect\.facebook\.net/i;
const URL_HOST_RE = /https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})/gi;
const NOT_A_REQUEST_HOSTS = new Set(["www.w3.org"]); // XML/SVG namespaces
const ASSET_RE = /["'`(]([^"'`()\s<>]+\.(?:m?js|css|webmanifest))(?:\?[^"'`()\s]*)?["'`)]/g;

const out = [];
const print = (line = "") => out.push(line);

function git(args, cwd) {
  return execFileSync("git", args, {
    cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
  });
}

function sparseClone(repo) {
  const dir = join(WORK_DIR, "repos", repo.replace("/", "__"));
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  git(["clone", "--quiet", "--depth", "1", "--filter=blob:none", "--no-checkout", `https://github.com/${repo}.git`, dir]);
  git(["sparse-checkout", "set", "--no-cone", ...SOURCE_PATTERNS], dir);
  git(["checkout", "--quiet"], dir);
  return {
    dir,
    branch: git(["rev-parse", "--abbrev-ref", "HEAD"], dir).trim(),
    commit: git(["log", "-1", "--format=%h %cs %s"], dir).trim(),
  };
}

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry === ".git" || entry === "node_modules") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

const isEvidenceFile = (rel) =>
  !/\.md$/i.test(rel) && !/(^|\/)(tests?|__tests__|\.github)\//.test(rel) && !/\.(test|spec)\.[a-z]+$/.test(rel);

function scanSource(dir) {
  const hits = { storage: [], network: [], thirdParty: [] };
  const hosts = new Map();
  let linksInfo = false;
  for (const path of walk(dir)) {
    const rel = relative(dir, path).replaceAll("\\", "/");
    const text = readFileSync(path, "utf8");
    if (INFO_LINK_RE.test(text)) linksInfo = true;
    if (!isEvidenceFile(rel)) continue;
    text.split("\n").forEach((line, i) => {
      const where = `${rel}:${i + 1}`;
      const snippet = line.trim().slice(0, 140);
      for (const [kind, re] of Object.entries(EVIDENCE)) if (re.test(line)) hits[kind].push(`${where}  ${snippet}`);
      if (KNOWN_THIRD_PARTY.test(line)) hits.thirdParty.push(`${where}  ${snippet}`);
      for (const [, host] of line.matchAll(URL_HOST_RE)) {
        if (!hosts.has(host)) hosts.set(host, { count: 0, first: where });
        hosts.get(host).count++;
      }
    });
  }
  return { hits, hosts, linksInfo };
}

async function crawlLive(liveUrl) {
  const base = new URL(liveUrl);
  const queue = [base.href];
  const seen = new Set();
  const texts = [];
  let status = "unreachable";
  while (queue.length && seen.size < 300) {
    const url = queue.shift();
    if (seen.has(url)) continue;
    seen.add(url);
    const res = await fetch(url).catch(() => null);
    if (url === base.href) status = res ? res.status : "unreachable";
    if (!res?.ok) continue;
    const text = await res.text();
    texts.push(text);
    for (const [, ref] of text.matchAll(ASSET_RE)) {
      for (const from of [url, base.href]) {
        let next;
        try { next = new URL(ref, from); } catch { continue; }
        if (next.origin === base.origin && next.pathname.startsWith(base.pathname)) queue.push(next.origin + next.pathname);
      }
    }
  }
  const all = texts.join("\n");
  const hosts = new Map();
  for (const [, host] of all.matchAll(URL_HOST_RE)) {
    if (host === base.host || NOT_A_REQUEST_HOSTS.has(host)) continue;
    hosts.set(host, (hosts.get(host) ?? 0) + 1);
  }
  const markers = new Map();
  for (const [m] of all.matchAll(/localStorage|sessionStorage|indexedDB|document\.cookie|serviceWorker/g)) markers.set(m, (markers.get(m) ?? 0) + 1);
  return { status, files: texts.length, hosts, markers };
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  ];
  return candidates.find((path) => path && existsSync(path));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const pending = new Map();
  const listeners = new Set();
  let nextId = 0;
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else for (const listener of listeners) listener(msg);
  };
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  return {
    send: (method, params = {}, sessionId) => new Promise((resolve, reject) => {
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    }),
    on: (method, fn) => listeners.add((msg) => msg.method === method && fn(msg.params)),
    close: () => ws.close(),
  };
}

// What a plain visit (no clicks, no input) does: requests to other hosts, cookies, storage.
async function visit(liveUrl, chrome) {
  const profile = mkdtempSync(join(tmpdir(), "info-privacy-profile-"));
  const browser = spawn(chrome, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank",
  ], { stdio: "ignore" });
  let cdp;
  try {
    const portFile = join(profile, "DevToolsActivePort");
    for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
    const port = readFileSync(portFile, "utf8").split("\n")[0].trim();
    const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    cdp = await connectCdp(webSocketDebuggerUrl);

    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const ownHost = new URL(liveUrl).host;
    const requests = new Map();
    cdp.on("Network.requestWillBeSent", ({ request }) => {
      if (!/^https?:/.test(request.url)) return;
      const host = new URL(request.url).host;
      if (host !== ownHost) requests.set(host, (requests.get(host) ?? 0) + 1);
    });
    let loaded = false;
    cdp.on("Page.loadEventFired", () => { loaded = true; });
    await cdp.send("Network.enable", {}, sessionId);
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Page.navigate", { url: liveUrl }, sessionId);
    for (let i = 0; i < 200 && !loaded; i++) await sleep(100);
    await sleep(4000); // lazy chunks, service worker install, deferred requests

    const { cookies } = await cdp.send("Storage.getCookies");
    const { result } = await cdp.send("Runtime.evaluate", {
      expression: `(async () => {
        const safe = async (fn) => { try { return await fn(); } catch (e) { return "error: " + e.message; } };
        return JSON.stringify({
          localStorage: await safe(() => Object.keys(localStorage)),
          sessionStorage: await safe(() => Object.keys(sessionStorage)),
          indexedDB: await safe(async () => (await indexedDB.databases()).map((db) => db.name)),
          cacheStorage: await safe(() => caches.keys()),
          serviceWorkers: await safe(async () => (await navigator.serviceWorker.getRegistrations()).map((r) => r.scope)),
        });
      })()`,
      awaitPromise: true, returnByValue: true,
    }, sessionId);
    return { requests, cookies: cookies.map((c) => `${c.domain} ${c.name}`), storage: JSON.parse(result.value) };
  } finally {
    await cdp?.send("Browser.close").catch(() => {});
    cdp?.close();
    browser.kill();
    await sleep(500);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

const list = (items, limit = 15) =>
  items.length ? [...items.slice(0, limit), ...(items.length > limit ? [`… ${items.length - limit} more`] : [])].map((x) => `  - ${x}`) : ["  - none"];
const counts = (map) => [...map].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} (${n})`).join(", ") || "none";

async function main() {
  const chrome = findChrome();
  const date = new Date().toISOString().slice(0, 10);
  print(`# Privacy scan ${date}`);
  print();
  print(`Clones: ${join(WORK_DIR, "repos")}. Browser visit: ${chrome ?? "skipped, no Chrome/Edge found (set CHROME_PATH)"}`);

  const listed = new Set(PROJECTS.map((p) => p.repo.toLowerCase()));
  const linking = new Map(); // repo -> links the Info page

  for (const project of PROJECTS) {
    print();
    print(`## ${project.name}`);
    print(`Repo ${project.repo}, policy section: ${project.section}`);
    print();
    try {
      const clone = sparseClone(project.repo);
      const { hits, hosts, linksInfo } = scanSource(clone.dir);
      if (project.repo !== INFO_REPO) linking.set(project.repo.toLowerCase(), linksInfo);
      print(`### Source: ${clone.branch} @ ${clone.commit}`);
      if (project.repo !== INFO_REPO) print(`- links the Info page: ${linksInfo ? "yes" : "NO"}`);
      print(`- storage APIs:`);
      out.push(...list(hits.storage));
      print(`- network calls:`);
      out.push(...list(hits.network));
      print(`- known third-party / tracking hosts:`);
      out.push(...list(hits.thirdParty));
      print(`- hosts named in code (links or requests): ${[...hosts].sort((a, b) => b[1].count - a[1].count).slice(0, 40).map(([h, v]) => `${h} (${v.count}, ${v.first})`).join(", ") || "none"}`);
    } catch (err) {
      print(`### Source: clone failed: ${String(err.stderr || err.message).trim().split("\n")[0]}`);
    }
    print();
    const live = await crawlLive(project.live);
    print(`### Live: ${project.live} (HTTP ${live.status})`);
    if (live.status !== 200) continue;
    print(`- bundle (${live.files} files): hosts ${counts(live.hosts)}`);
    print(`- bundle storage/cookie markers (may be dead code): ${counts(live.markers)}`);
    if (!chrome) continue;
    try {
      const v = await visit(project.live, chrome);
      print(`- visit: requests to other hosts: ${counts(v.requests)}`);
      print(`- visit: cookies: ${v.cookies.join(", ") || "none"}`);
      for (const [kind, value] of Object.entries(v.storage)) {
        print(`- visit: ${kind}: ${Array.isArray(value) ? value.join(", ") || "none" : value}`);
      }
    } catch (err) {
      print(`- visit failed: ${err.message}`);
    }
  }

  print();
  print("## Discovery");
  const res = await fetch(`https://api.github.com/users/${OWNER}/repos?per_page=100&type=owner`);
  const repos = res.ok ? await res.json() : [];
  if (!res.ok) print(`GitHub API: HTTP ${res.status}, discovery of unlisted repos skipped`);
  const unlisted = [];
  for (const repo of repos) {
    if (repo.fork || repo.archived || listed.has(repo.full_name.toLowerCase())) continue;
    try {
      const { dir } = sparseClone(repo.full_name);
      if (scanSource(dir).linksInfo) unlisted.push(`${repo.full_name}${repo.has_pages ? ` (Pages: https://${PAGES_HOST}/${repo.name}/)` : ""}`);
    } catch (err) {
      print(`- ${repo.full_name}: clone failed`);
    }
  }
  print(`- public repos checked: ${repos.filter((r) => !r.fork && !r.archived).length} (private repos are only seen via projects.json)`);
  print(`- linking the Info page but missing from projects.json:`);
  out.push(...list(unlisted));
  print(`- in projects.json but no longer linking the Info page:`);
  out.push(...list([...linking].filter(([, links]) => !links).map(([repo]) => repo)));

  console.log(out.join("\n"));
}

await main();
