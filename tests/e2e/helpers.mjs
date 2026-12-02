import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

import {
  buildSession,
  climbingGrades,
  effortLevels,
  equipment,
  fingerWorkouts,
  getExerciseById,
  getExerciseCatalog,
  plans,
  sessionVariants,
} from '../../engine.mjs';
import {
  BODY_ZONES,
  EXERCISE_PROFILES,
  MOVEMENT_PATTERNS,
} from '../../adaptive.mjs';
import * as THREE from '../../vendor/three/three.module.min.js';
import { GLTFLoader } from '../../vendor/three/GLTFLoader.js';
import { clone as cloneSkinned } from '../../vendor/three/SkeletonUtils.js';
import {
  BOARD_HOLD_SPECS,
  captureMixamoRest,
  curlMixamoFingers,
  demoMotion3D,
  getBenchPadSpecs,
  getExerciseGripProfile,
  mountDemo3D,
  poseMixamoHumanoid,
} from '../../viewer3d.mjs';
import { MOTIONS_3D } from '../../motions3d.mjs';

export const PROJECT_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const E2E_ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)));

export function loadMotionIds() {
  const raw = readFileSync(path.join(PROJECT_ROOT, 'motion-ids.txt'), 'utf8').trim();
  const entries = raw
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf(' — ');
      if (idx < 0) return { id: line, description: '' };
      return {
        id: line.slice(0, idx).trim(),
        description: line.slice(idx + 3).trim(),
      };
    });
  return {
    ids: entries.map((e) => e.id),
    entries,
  };
}

export function loadPackageJson() {
  return JSON.parse(readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
}

export function loadManifest() {
  return JSON.parse(readFileSync(path.join(PROJECT_ROOT, 'manifest.webmanifest'), 'utf8'));
}

export function parseServeConfig() {
  const src = readFileSync(path.join(PROJECT_ROOT, 'serve.mjs'), 'utf8');
  const mimeBlock = src.match(/const\s+mime\s*=\s*\{([\s\S]*?)\};/)?.[1] || '';
  const mime = {};
  for (const m of mimeBlock.matchAll(/["'](\.[^"']+)["']\s*:\s*["']([^"']+)["']/g)) {
    mime[m[1]] = m[2];
  }

  const filesBlock = src.match(/const\s+files\s*=\s*new\s+Set\(\[([\s\S]*?)\]\);/)?.[1] || '';
  const files = new Set();
  let filesWithoutSpread = filesBlock;
  for (const spreadMatch of filesBlock.matchAll(/\.\.\.\[([^\]]+)\]\.map\(\([^)]*\)\s*=>\s*`([^`]+)`\)/g)) {
    filesWithoutSpread = filesWithoutSpread.replace(spreadMatch[0], '');
    for (const m of spreadMatch[1].matchAll(/["']([^"']+)["']/g)) {
      files.add(spreadMatch[2].replace(/\$\{[^}]+\}/g, m[1]));
    }
  }
  for (const m of filesWithoutSpread.matchAll(/["']([^"']+)["']/g)) {
    files.add(m[1]);
  }
  return { src, mime, files };
}

export function parseSwConfig() {
  const src = readFileSync(path.join(PROJECT_ROOT, 'sw.js'), 'utf8');
  const cacheLine = src.match(/CACHE\s*=\s*PREFIX\s*\+\s*["']([^"']+)["']/)?.[1] || null;
  const shellBlock = src.match(/const\s+shell\s*=\s*\[([\s\S]*?)\];/)?.[1] || '';
  const shell = [];
  let shellWithoutSpread = shellBlock;
  for (const spreadMatch of shellBlock.matchAll(/\.\.\.\[([^\]]+)\]\.map\(\([^)]*\)\s*=>\s*`([^`]+)`\)/g)) {
    shellWithoutSpread = shellWithoutSpread.replace(spreadMatch[0], '');
    for (const m of spreadMatch[1].matchAll(/["']([^"']+)["']/g)) {
      shell.push(spreadMatch[2].replace(/\$\{[^}]+\}/g, m[1]));
    }
  }
  for (const m of shellWithoutSpread.matchAll(/["']([^"']+)["']/g)) {
    shell.push(m[1]);
  }
  return { src, cacheVersion: cacheLine, shell };
}

export function isSandboxBlockedError(err) {
  if (!err) return false;
  const stack = [err, err.cause, ...(Array.isArray(err.errors) ? err.errors : [])].filter(Boolean);
  return stack.some(
    (item) =>
      item.code === 'EPERM' ||
      item.code === 'EACCES' ||
      /EPERM|EACCES|Operation not permitted/i.test(String(item.message || item)),
  );
}

export async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

export async function stopStaticServer(srv) {
  if (!srv || !srv.child) return;
  const { child } = srv;
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve();
    }, 1500);
    timer.unref?.();
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      child.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

export async function startStaticServer({ port: requestedPort, useEnvPort = false, timeoutMs = 4000 } = {}) {
  const port = requestedPort ?? (await getFreePort());
  const args = useEnvPort ? ['serve.mjs'] : ['serve.mjs', '--port', String(port)];
  const env = useEnvPort ? { ...process.env, PORT: String(port) } : { ...process.env };
  const child = spawn(process.execPath, args, {
    cwd: PROJECT_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  const baseUrl = `http://127.0.0.1:${port}`;

  await new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(val);
    };
    const timer = setTimeout(() => {
      done(reject, new Error(`serve.mjs timed out waiting to start. stdout=${stdout} stderr=${stderr}`));
    }, timeoutMs);
    timer.unref?.();

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
      if (stdout.includes(`Fieldwork: http://`)) {
        done(resolve);
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.once('error', (err) => done(reject, err));
    child.once('exit', (code, signal) => {
      done(reject, new Error(`serve.mjs exited early (code=${code}, signal=${signal}): ${stderr || stdout}`));
    });
  });

  let sandboxBlocked = false;
  const probeAc = new AbortController();
  const probeTimer = setTimeout(() => probeAc.abort(), 1500);
  probeTimer.unref?.();
  try {
    await fetch(`${baseUrl}/index.html`, { signal: probeAc.signal });
  } catch (err) {
    if (isSandboxBlockedError(err)) sandboxBlocked = true;
  } finally {
    clearTimeout(probeTimer);
  }

  return {
    port,
    baseUrl,
    child,
    stdout,
    stderr,
    sandboxBlocked,
    stop: () => stopStaticServer({ child }),
  };
}

export function findChromeExecutable() {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  for (const bin of ['google-chrome', 'chromium', 'chromium-browser']) {
    const res = spawnSync('which', [bin], { encoding: 'utf8' });
    if (res.status === 0 && res.stdout.trim()) return res.stdout.trim();
  }
  return null;
}

function makeScratchUserDataDir(prefix = 'chrome') {
  return mkdtempSync(path.join(os.tmpdir(), `fieldwork-${prefix}-`));
}

function cleanupScratchUserDataDir(userDataDir) {
  try {
    rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // Ignore transient Chrome helper lock races during timeout teardown
  }
}

export function probeChrome({ executablePath = findChromeExecutable(), timeoutMs = 10000 } = {}) {
  if (!executablePath) {
    return { available: false, executablePath: null, reason: 'Chrome/Chromium binary not found' };
  }
  const userDataDir = makeScratchUserDataDir('chrome-probe');
  try {
    const res = spawnSync(
      executablePath,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        `--user-data-dir=${userDataDir}`,
        '--dump-dom',
        'about:blank',
      ],
      { encoding: 'utf8', timeout: timeoutMs },
    );
    if (res.status === 0 && (res.stdout || '').includes('<html')) {
      return { available: true, executablePath, reason: 'ok' };
    }
    const errText = (res.stderr || res.error?.message || `exit ${res.status}`).trim();
    return {
      available: false,
      executablePath,
      reason: /Operation not permitted|sandbox_extension|user data directory/i.test(errText)
        ? `Chrome blocked in sandbox: ${errText.split('\n')[0]}`
        : `Chrome unavailable: ${errText.split('\n')[0]}`,
    };
  } finally {
    cleanupScratchUserDataDir(userDataDir);
  }
}

export function runChromeSmoke(url, { timeoutMs = 10000 } = {}) {
  const probe = probeChrome();
  if (!probe.available) {
    return { ok: false, skipped: true, reason: probe.reason, dom: '', stderr: '' };
  }
  const userDataDir = makeScratchUserDataDir('chrome-smoke');
  try {
    const res = spawnSync(
      probe.executablePath,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--enable-webgl',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--virtual-time-budget=2500',
        `--user-data-dir=${userDataDir}`,
        '--dump-dom',
        url,
      ],
      { encoding: 'utf8', timeout: timeoutMs },
    );
    return {
      ok: res.status === 0 && /cockpit-shell|data-readiness-band/i.test(res.stdout || ''),
      skipped: false,
      status: res.status,
      dom: res.stdout || '',
      stderr: res.stderr || '',
    };
  } finally {
    cleanupScratchUserDataDir(userDataDir);
  }
}

// ============================================================================
// Zero-Dependency DOM + CSS Selector + Event + Virtual Timer + Audio Harness
// ============================================================================

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

function unescapeHtml(str) {
  return String(str)
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function escapeHtmlAttr(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function toCamelCase(str) {
  return str.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function toKebabCase(str) {
  return str.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
}

function parseSingleSelector(sel) {
  const parts = [];
  let rest = sel.trim();
  const tagMatch = rest.match(/^([a-zA-Z0-9_-]+|\*)/);
  let tag = null;
  if (tagMatch) {
    tag = tagMatch[1] === '*' ? null : tagMatch[1].toLowerCase();
    rest = rest.slice(tagMatch[0].length);
  }
  let id = null;
  const classes = [];
  const attrs = [];

  while (rest.length > 0) {
    if (rest[0] === '#') {
      const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
      if (!m) break;
      id = m[1];
      rest = rest.slice(m[0].length);
    } else if (rest[0] === '.') {
      const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
      if (!m) break;
      classes.push(m[1]);
      rest = rest.slice(m[0].length);
    } else if (rest[0] === '[') {
      const m = rest.match(/^\[([a-zA-Z0-9_:-]+)(?:([\^$*]?=)(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/);
      if (!m) break;
      attrs.push({
        name: m[1].toLowerCase(),
        op: m[2] || null,
        hasValue: Boolean(m[2]),
        value: m[3] ?? m[4] ?? m[5] ?? '',
      });
      rest = rest.slice(m[0].length);
    } else {
      break;
    }
  }
  parts.push({ tag, id, classes, attrs });
  return parts[0];
}

function tokenizeComplexSelector(selector) {
  const tokens = [];
  let i = 0;
  const s = selector.trim();
  let cur = '';
  let inBracket = false;
  let quote = null;
  while (i < s.length) {
    const ch = s[i];
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      i++;
      continue;
    }
    if (ch === '[') inBracket = true;
    if (ch === ']') inBracket = false;
    if (!inBracket && (ch === '>' || ch === ' ' || ch === '\t' || ch === '\n')) {
      if (cur) {
        tokens.push({ type: 'simple', spec: parseSingleSelector(cur) });
        cur = '';
      }
      if (ch === '>') {
        if (tokens.at(-1)?.type === 'desc') tokens.pop();
        tokens.push({ type: 'child' });
      } else if (tokens.length && tokens.at(-1).type === 'simple') {
        tokens.push({ type: 'desc' });
      }
      i++;
      continue;
    }
    cur += ch;
    i++;
  }
  if (cur) tokens.push({ type: 'simple', spec: parseSingleSelector(cur) });
  return tokens;
}

function splitSelectorList(selector) {
  const out = [];
  let cur = '';
  let inBracket = false;
  let quote = null;
  for (const ch of selector) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '[') inBracket = true;
    if (ch === ']') inBracket = false;
    if (!inBracket && ch === ',') {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function matchesSimple(el, spec) {
  if (!el || el.nodeType !== 1) return false;
  if (spec.tag && el.tagName.toLowerCase() !== spec.tag) return false;
  if (spec.id && el.id !== spec.id) return false;
  if (spec.classes.length) {
    const cls = new Set((el.className || '').split(/\s+/).filter(Boolean));
    for (const c of spec.classes) {
      if (!cls.has(c)) return false;
    }
  }
  for (const attr of spec.attrs) {
    const actual = el.getAttribute(attr.name);
    if (actual === null) return false;
    if (attr.hasValue) {
      if (attr.op === '^=' && !actual.startsWith(attr.value)) return false;
      else if (attr.op === '$=' && !actual.endsWith(attr.value)) return false;
      else if (attr.op === '*=' && !actual.includes(attr.value)) return false;
      else if ((!attr.op || attr.op === '=') && actual !== attr.value) return false;
    }
  }
  return true;
}

function matchesComplex(el, tokens) {
  if (!tokens.length || !el || el.nodeType !== 1) return false;
  let ti = tokens.length - 1;
  if (tokens[ti].type !== 'simple' || !matchesSimple(el, tokens[ti].spec)) return false;
  ti--;
  let cur = el;
  while (ti >= 0) {
    const comb = tokens[ti];
    const targetSpec = tokens[ti - 1];
    if (!targetSpec || targetSpec.type !== 'simple') return false;
    if (comb.type === 'child') {
      cur = cur.parentNode;
      if (!cur || !matchesSimple(cur, targetSpec.spec)) return false;
      ti -= 2;
    } else {
      let anc = cur.parentNode;
      let found = null;
      while (anc) {
        if (matchesSimple(anc, targetSpec.spec)) {
          found = anc;
          break;
        }
        anc = anc.parentNode;
      }
      if (!found) return false;
      cur = found;
      ti -= 2;
    }
  }
  return true;
}

class MiniTextNode {
  constructor(text, ownerDocument) {
    this.nodeType = 3;
    this.nodeValue = String(text);
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
  }
  get textContent() {
    return this.nodeValue;
  }
  set textContent(v) {
    this.nodeValue = String(v ?? '');
  }
}

class MiniElement extends EventTarget {
  constructor(tagName, ownerDocument) {
    super();
    this.nodeType = 1;
    this.tagName = String(tagName).toUpperCase();
    this.tag = String(tagName).toLowerCase();
    this.ownerDocument = ownerDocument;
    this.parentNode = null;
    this.childNodes = [];
    this.attributes = {};
    this.style = {};
    this.scrollTop = 0;
    this.tabIndex = 0;
    this._open = false;
    this._checked = undefined;
    this._value = undefined;
    this._files = [];

    const self = this;
    this.dataset = new Proxy(
      {},
      {
        get(_, prop) {
          if (typeof prop !== 'string') return undefined;
          const key = `data-${toKebabCase(prop)}`;
          return Object.prototype.hasOwnProperty.call(self.attributes, key)
            ? self.attributes[key]
            : undefined;
        },
        set(_, prop, val) {
          if (typeof prop === 'string') {
            self.setAttribute(`data-${toKebabCase(prop)}`, String(val));
          }
          return true;
        },
        deleteProperty(_, prop) {
          if (typeof prop === 'string') {
            self.removeAttribute(`data-${toKebabCase(prop)}`);
          }
          return true;
        },
        has(_, prop) {
          return typeof prop === 'string' && Object.prototype.hasOwnProperty.call(self.attributes, `data-${toKebabCase(prop)}`);
        },
        ownKeys() {
          return Object.keys(self.attributes)
            .filter((k) => k.startsWith('data-'))
            .map((k) => toCamelCase(k.slice(5)));
        },
        getOwnPropertyDescriptor(_, prop) {
          if (typeof prop !== 'string') return undefined;
          const key = `data-${toKebabCase(prop)}`;
          if (!Object.prototype.hasOwnProperty.call(self.attributes, key)) return undefined;
          return { enumerable: true, configurable: true, value: self.attributes[key] };
        },
      },
    );

    this.classList = {
      add: (...names) => {
        const set = new Set((this.className || '').split(/\s+/).filter(Boolean));
        for (const n of names) if (n) set.add(n);
        this.className = [...set].join(' ');
      },
      remove: (...names) => {
        const set = new Set((this.className || '').split(/\s+/).filter(Boolean));
        for (const n of names) set.delete(n);
        this.className = [...set].join(' ');
      },
      contains: (name) => (this.className || '').split(/\s+/).filter(Boolean).includes(name),
      toggle: (name, force) => {
        const has = this.classList.contains(name);
        const shouldAdd = force === undefined ? !has : Boolean(force);
        if (shouldAdd) this.classList.add(name);
        else this.classList.remove(name);
        return shouldAdd;
      },
    };
  }

  get id() {
    return this.attributes.id || '';
  }
  set id(val) {
    this.setAttribute('id', val);
  }
  get className() {
    return this.attributes.class || '';
  }
  set className(val) {
    this.setAttribute('class', val);
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get open() {
    return this._open;
  }
  set open(val) {
    this._open = Boolean(val);
    if (this._open) this.setAttribute('open', '');
    else this.removeAttribute('open');
  }
  get hidden() {
    return this.hasAttribute('hidden');
  }
  set hidden(val) {
    if (val) this.setAttribute('hidden', '');
    else this.removeAttribute('hidden');
  }
  get checked() {
    return this._checked !== undefined ? this._checked : this.hasAttribute('checked');
  }
  set checked(val) {
    this._checked = Boolean(val);
    if (this._checked) this.setAttribute('checked', '');
    else this.removeAttribute('checked');
  }
  get value() {
    if (this._value !== undefined) return this._value;
    if (this.tag === 'textarea') return this.textContent;
    if (this.tag === 'select') {
      const selected = this.querySelector('option[selected]') || this.querySelector('option');
      return selected ? selected.value : '';
    }
    return this.attributes.value ?? '';
  }
  set value(val) {
    this._value = String(val ?? '');
    if (this.tag === 'input') this.attributes.value = this._value;
  }
  get files() {
    return this._files;
  }
  set files(val) {
    this._files = val;
  }

  setAttribute(name, value) {
    const key = String(name).toLowerCase();
    const str = String(value ?? '');
    this.attributes[key] = str;
    if (key === 'open') this._open = true;
    if (key === 'value') this._value = str;
  }
  getAttribute(name) {
    const key = String(name).toLowerCase();
    return Object.prototype.hasOwnProperty.call(this.attributes, key) ? this.attributes[key] : null;
  }
  hasAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, String(name).toLowerCase());
  }
  removeAttribute(name) {
    const key = String(name).toLowerCase();
    delete this.attributes[key];
    if (key === 'open') this._open = false;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        this.childNodes.push(new MiniTextNode(node, this.ownerDocument));
      } else if (node) {
        node.parentNode = this;
        this.childNodes.push(node);
      }
    }
  }
  removeChild(child) {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  remove() {
    if (this.parentNode && typeof this.parentNode.removeChild === 'function') {
      this.parentNode.removeChild(this);
    }
  }
  replaceChildren(...nodes) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }

  get textContent() {
    return this.childNodes.map((c) => c.textContent).join('');
  }
  set textContent(val) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = val === '' || val === null || val === undefined
      ? []
      : [new MiniTextNode(String(val), this.ownerDocument)];
  }

  get innerHTML() {
    return this.childNodes
      .map((c) => (c.nodeType === 3 ? escapeHtmlAttr(c.nodeValue) : c.outerHTML))
      .join('');
  }
  get outerHTML() {
    const attrs = Object.entries(this.attributes)
      .map(([k, v]) => (v === '' ? k : `${k}="${escapeHtmlAttr(v)}"`))
      .join(' ');
    const openTag = attrs ? `<${this.tag} ${attrs}>` : `<${this.tag}>`;
    if (VOID_TAGS.has(this.tag)) return openTag;
    return `${openTag}${this.innerHTML}</${this.tag}>`;
  }
  set innerHTML(html) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = parseHtmlFragment(String(html ?? ''), this.ownerDocument, this);
  }

  insertAdjacentHTML(position, html) {
    const nodes = parseHtmlFragment(String(html ?? ''), this.ownerDocument, this);
    if (position === 'afterbegin') {
      for (let i = nodes.length - 1; i >= 0; i--) {
        nodes[i].parentNode = this;
        this.childNodes.unshift(nodes[i]);
      }
    } else if (position === 'beforeend') {
      this.append(...nodes);
    }
  }

  matches(selector) {
    return splitSelectorList(selector).some((part) => matchesComplex(this, tokenizeComplexSelector(part)));
  }
  closest(selector) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(selector) {
    const chains = splitSelectorList(selector).map(tokenizeComplexSelector);
    const out = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (chains.some((c) => matchesComplex(child, c))) out.push(child);
          walk(child);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    const chains = splitSelectorList(selector).map(tokenizeComplexSelector);
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === 1) {
          if (chains.some((c) => matchesComplex(child, c))) return child;
          const nested = walk(child);
          if (nested) return nested;
        }
      }
      return null;
    };
    return walk(this);
  }

  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
  }
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  scrollIntoView() {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100 };
  }
  click() {
    this.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
  }

  dispatchEvent(event) {
    if (!event.target) {
      Object.defineProperty(event, 'target', { value: this, configurable: true });
    }
    const chain = [];
    let cur = this;
    while (cur) {
      chain.push(cur);
      cur = cur.parentNode;
    }
    for (const node of chain) {
      Object.defineProperty(event, 'currentTarget', { value: node, configurable: true });
      EventTarget.prototype.dispatchEvent.call(node, event);
      if (!event.bubbles) break;
    }
    return !event.defaultPrevented;
  }
}

function parseAttributes(rawAttrs, el) {
  const attrRegex = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of rawAttrs.matchAll(attrRegex)) {
    const name = m[1].toLowerCase();
    const rawVal = m[2] ?? m[3] ?? m[4] ?? '';
    el.setAttribute(name, unescapeHtml(rawVal));
  }
}

function parseHtmlFragment(html, ownerDocument, rootParent) {
  const rootChildren = [];
  const stack = [{ node: rootParent, children: rootChildren }];
  const tokenRegex = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9_-]+)\s*>|<([a-zA-Z0-9_-]+)((?:\s+[^<>]*?)?)(\/?)\s*>|([^<]+)/g;

  for (const m of html.matchAll(tokenRegex)) {
    if (m[0].startsWith('<!--')) continue;
    const top = stack.at(-1);
    if (m[5] !== undefined) {
      const txt = unescapeHtml(m[5]);
      const tNode = new MiniTextNode(txt, ownerDocument);
      tNode.parentNode = top.node === rootParent ? rootParent : top.node;
      top.children.push(tNode);
    } else if (m[1]) {
      const closeTag = m[1].toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].node.tag === closeTag) {
          stack.length = i;
          break;
        }
      }
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const rawAttrs = m[3] || '';
      const selfClose = m[4] === '/' || VOID_TAGS.has(tag);
      const el = ownerDocument.createElement(tag);
      if (rawAttrs) parseAttributes(rawAttrs, el);
      el.parentNode = top.node === rootParent ? rootParent : top.node;
      top.children.push(el);
      if (!selfClose) {
        stack.push({ node: el, children: el.childNodes });
      }
    }
  }
  return rootChildren;
}

export async function createAppHarness({
  hash = '#today',
  storage = {},
  reducedMotion = false,
  withServiceWorker = false,
  virtualTime = true,
  withEquipPrompt = false,
  width = 1280,
  innerWidth,
} = {}) {
  const savedGlobals = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    location: Object.getOwnPropertyDescriptor(globalThis, 'location'),
    matchMedia: Object.getOwnPropertyDescriptor(globalThis, 'matchMedia'),
    scrollTo: Object.getOwnPropertyDescriptor(globalThis, 'scrollTo'),
    requestAnimationFrame: Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame'),
    cancelAnimationFrame: Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame'),
    setTimeout: Object.getOwnPropertyDescriptor(globalThis, 'setTimeout'),
    clearTimeout: Object.getOwnPropertyDescriptor(globalThis, 'clearTimeout'),
    setInterval: Object.getOwnPropertyDescriptor(globalThis, 'setInterval'),
    clearInterval: Object.getOwnPropertyDescriptor(globalThis, 'clearInterval'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    FormData: Object.getOwnPropertyDescriptor(globalThis, 'FormData'),
  };
  const realPerf = globalThis.performance;
  const savedPerfNowDesc = Object.getOwnPropertyDescriptor(realPerf, 'now') ||
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(realPerf), 'now');

  const store = new Map(Object.entries(storage).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const localStorageMock = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };

  const audioEvents = [];
  let virtualNowMs = 1000;
  let nextTimerId = 1;
  const activeTimers = new Map();
  const realTimers = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    performance: globalThis.performance,
  };

  class MockAudioContext {
    constructor() {
      this.state = 'running';
      this.destination = {};
    }
    get currentTime() {
      return virtualTime ? virtualNowMs / 1000 : realTimers.performance.now() / 1000;
    }
    resume() {
      this.state = 'running';
    }
    createOscillator() {
      const osc = {
        type: 'sine',
        _freq: 440,
        _startAt: 0,
        _stopAt: 0,
        frequency: {
          setValueAtTime: (freq, at) => {
            osc._freq = freq;
            osc._startAt = at;
          },
        },
        connect: () => {},
        start: (at) => {
          osc._startAt = at;
        },
        stop: (at) => {
          osc._stopAt = at;
          audioEvents.push({
            freq: osc._freq,
            startAt: osc._startAt,
            stopAt: osc._stopAt,
            dur: Number((osc._stopAt - osc._startAt).toFixed(3)),
          });
        },
      };
      return osc;
    }
    createGain() {
      return {
        gain: {
          setValueAtTime: () => {},
          exponentialRampToValueAtTime: () => {},
        },
        connect: () => {},
      };
    }
  }

  const doc = {
    nodeType: 9,
    title: 'Fieldwork',
    activeElement: null,
    createElement(tag) {
      return new MiniElement(tag, doc);
    },
    querySelector(sel) {
      return this.documentElement.querySelector(sel);
    },
    querySelectorAll(sel) {
      return this.documentElement.querySelectorAll(sel);
    },
  };

  const htmlEl = doc.createElement('html');
  htmlEl.setAttribute('data-theme', 'dark');
  const headEl = doc.createElement('head');
  const metaTheme = doc.createElement('meta');
  metaTheme.setAttribute('name', 'theme-color');
  metaTheme.setAttribute('content', '#070a09');
  headEl.append(metaTheme);

  const bodyEl = doc.createElement('body');
  const headerEl = doc.createElement('header');
  headerEl.className = 'header';
  headerEl.innerHTML = `
    <div class="bar">
      <button type="button" data-action="open-cmdk"></button>
      <a href="#program" id="header-phase" data-phase="accumulation"><span class="pill-label"></span></a>
      <button type="button" id="header-readiness" data-action="focus-readiness" data-band="ready"><span class="pill-score">--</span></button>
      <button type="button" id="header-coach-status" data-action="open-coach-settings"></button>
      <button type="button" data-action="open-profile"></button>
      <button type="button" data-action="toggle-theme"></button>
    </div>`;

  const mainEl = doc.createElement('main');
  mainEl.id = 'main';

  const navEl = doc.createElement('nav');
  navEl.className = 'command-dock';
  navEl.innerHTML = `
    <a href="#today" data-nav="today"><span>Today</span></a>
    <a href="#program" data-nav="program"><span>Program</span></a>
    <a href="#progress" data-nav="progress"><span>Progress</span></a>
    <a href="#library" data-nav="library"><span>Library</span></a>`;

  const playerDialog = doc.createElement('dialog');
  playerDialog.id = 'player';
  const equipPromptDialog = withEquipPrompt ? doc.createElement('dialog') : null;
  if (equipPromptDialog) equipPromptDialog.id = 'equip-prompt';
  const viewerDialog = doc.createElement('dialog');
  viewerDialog.id = 'viewer';
  const cmdkDialog = doc.createElement('dialog');
  cmdkDialog.id = 'cmdk';
  const coachSettingsDialog = doc.createElement('dialog');
  coachSettingsDialog.id = 'coach-settings';
  const noticeEl = doc.createElement('div');
  noticeEl.id = 'notice';

  bodyEl.append(
    headerEl,
    mainEl,
    navEl,
    playerDialog,
    ...(equipPromptDialog ? [equipPromptDialog] : []),
    viewerDialog,
    cmdkDialog,
    coachSettingsDialog,
    noticeEl,
  );
  htmlEl.append(headEl, bodyEl);
  doc.documentElement = htmlEl;
  doc.head = headEl;
  doc.body = bodyEl;

  const win = new EventTarget();
  let currentHash = hash.startsWith('#') ? hash : `#${hash}`;
  const locationMock = {
    get hash() {
      return currentHash;
    },
    set hash(v) {
      const next = String(v).startsWith('#') ? String(v) : `#${v}`;
      if (next !== currentHash) {
        currentHash = next;
        win.dispatchEvent(new Event('hashchange'));
      }
    },
    href: `http://127.0.0.1:5173/${currentHash}`,
  };

  const preference = new EventTarget();
  preference.matches = reducedMotion;

  const rafPending = new Map();
  let rafSeq = 0;

  Object.assign(win, {
    document: doc,
    localStorage: localStorageMock,
    location: locationMock,
    AudioContext: MockAudioContext,
    innerWidth: innerWidth ?? width,
    matchMedia: () => preference,
    scrollTo: () => {},
    requestAnimationFrame: (fn) => {
      const id = ++rafSeq;
      rafPending.set(id, fn);
      return id;
    },
    cancelAnimationFrame: (id) => rafPending.delete(id),
  });
  doc.defaultView = win;

  const installTimerGlobals = () => {
    Object.defineProperty(realPerf, 'now', {
      configurable: true,
      writable: true,
      value: () => virtualNowMs,
    });
    globalThis.setTimeout = (fn, ms = 0, ...args) => {
      const id = nextTimerId++;
      activeTimers.set(id, {
        kind: 'timeout',
        fn: () => fn(...args),
        due: virtualNowMs + Math.max(0, Number(ms) || 0),
        interval: 0,
      });
      return id;
    };
    globalThis.clearTimeout = (id) => activeTimers.delete(id);
    globalThis.setInterval = (fn, ms = 16, ...args) => {
      const id = nextTimerId++;
      const step = Math.max(10, Number(ms) || 16);
      activeTimers.set(id, {
        kind: 'interval',
        fn: () => fn(...args),
        due: virtualNowMs + step,
        interval: step,
      });
      return id;
    };
    globalThis.clearInterval = (id) => activeTimers.delete(id);
  };

  const swRegistrations = [];
  globalThis.window = win;
  globalThis.document = doc;
  globalThis.localStorage = localStorageMock;
  globalThis.location = locationMock;
  globalThis.matchMedia = win.matchMedia;
  globalThis.scrollTo = win.scrollTo;
  globalThis.requestAnimationFrame = win.requestAnimationFrame;
  globalThis.cancelAnimationFrame = win.cancelAnimationFrame;

  const RealFormData = savedGlobals.FormData?.value;
  class MiniFormData {
    constructor(formEl) {
      this._entries = [];
      if (formEl && typeof formEl.querySelectorAll === 'function') {
        for (const el of formEl.querySelectorAll('input, select, textarea')) {
          const name = el.getAttribute('name');
          if (!name || el.hasAttribute('disabled')) continue;
          const type = (el.getAttribute('type') || '').toLowerCase();
          if (el.tag === 'input' && (type === 'checkbox' || type === 'radio')) {
            if (!el.checked) continue;
            this._entries.push([name, el.value || 'on']);
          } else {
            this._entries.push([name, el.value ?? '']);
          }
        }
      } else if (RealFormData && formEl) {
        return new RealFormData(formEl);
      }
    }
    has(name) {
      const key = String(name);
      return this._entries.some(([k]) => k === key);
    }
    get(name) {
      const key = String(name);
      const hit = this._entries.find(([k]) => k === key);
      return hit ? hit[1] : null;
    }
    getAll(name) {
      const key = String(name);
      return this._entries.filter(([k]) => k === key).map(([, v]) => v);
    }
    append(name, value) {
      this._entries.push([String(name), String(value)]);
    }
    delete(name) {
      const key = String(name);
      this._entries = this._entries.filter(([k]) => k !== key);
    }
    set(name, value) {
      const key = String(name);
      const val = String(value);
      let replaced = false;
      const next = [];
      for (const [k, v] of this._entries) {
        if (k === key) {
          if (!replaced) {
            next.push([key, val]);
            replaced = true;
          }
        } else {
          next.push([k, v]);
        }
      }
      if (!replaced) next.push([key, val]);
      this._entries = next;
    }
    entries() {
      return this._entries[Symbol.iterator]();
    }
    keys() {
      return this._entries.map(([k]) => k)[Symbol.iterator]();
    }
    values() {
      return this._entries.map(([, v]) => v)[Symbol.iterator]();
    }
    forEach(cb, thisArg) {
      for (const [k, v] of this._entries) cb.call(thisArg, v, k, this);
    }
    [Symbol.iterator]() {
      return this.entries();
    }
  }
  globalThis.FormData = MiniFormData;

  if (virtualTime) installTimerGlobals();

  const navMock = {
    locks: { request: async (_n, fn) => fn() },
    ...(withServiceWorker
      ? {
          serviceWorker: {
            register: async (scriptUrl) => {
              swRegistrations.push(scriptUrl);
              return { scope: 'http://127.0.0.1:5173/' };
            },
          },
        }
      : {}),
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    enumerable: true,
    value: navMock,
  });
  win.navigator = navMock;

  const caseToken = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const appUrl = `${pathToFileURL(path.join(PROJECT_ROOT, 'app.mjs')).href}?case=${caseToken}`;
  await import(appUrl);

  const advanceMs = (ms) => {
    const target = virtualNowMs + Math.max(0, ms);
    while (true) {
      let nextDue = Infinity;
      let nextEntry = null;
      let nextId = null;
      for (const [id, entry] of activeTimers.entries()) {
        if (entry.due <= target && entry.due < nextDue) {
          nextDue = entry.due;
          nextEntry = entry;
          nextId = id;
        }
      }
      if (!nextEntry) break;
      virtualNowMs = nextDue;
      if (nextEntry.kind === 'timeout') {
        activeTimers.delete(nextId);
        nextEntry.fn();
      } else {
        nextEntry.due = nextDue + nextEntry.interval;
        nextEntry.fn();
      }
    }
    virtualNowMs = target;
  };

  const click = (selectorOrEl, root = doc) => {
    const el = typeof selectorOrEl === 'string' ? root.querySelector(selectorOrEl) : selectorOrEl;
    assert.ok(el, `Element not found for click: ${selectorOrEl}`);
    el.click();
    return el;
  };

  const cleanup = () => {
    // Stop player if still open so intervals never leak
    const leaveBtn = playerDialog.querySelector('[data-action="player-leave"]');
    if (leaveBtn) leaveBtn.click();
    else if (playerDialog.open) {
      const closeBtn = playerDialog.querySelector('[data-action="player-close"], [data-action="player-finish-close"]');
      if (closeBtn) closeBtn.click();
      const leave2 = playerDialog.querySelector('[data-action="player-leave"]');
      if (leave2) leave2.click();
    }
    activeTimers.clear();
    rafPending.clear();

    if (virtualTime) {
      if (savedPerfNowDesc && Object.prototype.hasOwnProperty.call(realPerf, 'now')) {
        delete realPerf.now;
      } else if (savedPerfNowDesc) {
        Object.defineProperty(realPerf, 'now', savedPerfNowDesc);
      }
    }
    for (const [key, desc] of Object.entries(savedGlobals)) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  };

  return {
    doc,
    win,
    main: mainEl,
    playerDialog,
    equipPromptDialog,
    viewerDialog,
    cmdkDialog,
    coachSettingsDialog,
    noticeEl,
    headerEl,
    localStorage: localStorageMock,
    store,
    audioEvents,
    swRegistrations,
    preference,
    activeTimers,
    get virtualNowMs() {
      return virtualNowMs;
    },
    advanceMs,
    click,
    dispatchKey: (target, type, props = {}) => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(ev, props);
      return target.dispatchEvent(ev);
    },
    cleanup,
  };
}

// ============================================================================
// WebGL Mock Harness (for F5)
// ============================================================================

export function createWebGLHarness({ webgl = true, reduce = false } = {}) {
  const draws = [];
  const pending = new Map();
  let camera = null;
  let center = null;
  let radii = null;
  let basis = null;
  let color = null;
  let target = null;
  let raf = 0;

  const gl = new Proxy(
    {
      getShaderParameter: () => true,
      getProgramParameter: () => true,
      isContextLost: () => false,
      getError: () => 0,
      NO_ERROR: 0,
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      FLOAT: 0x1406,
      TRIANGLES: 0x0004,
      DEPTH_TEST: 0x0b71,
      COLOR_BUFFER_BIT: 0x4000,
      DEPTH_BUFFER_BIT: 0x0100,
      getUniformLocation: (_, name) => name,
      getAttribLocation: (_, name) => (name === 'aPosition' ? 0 : 1),
      uniform4f: (_, ...values) => {
        camera = values;
      },
      uniform3fv: (name, values) => {
        if (name === 'uCenter') center = [...values];
        if (name === 'uScale') radii = [...values];
        if (name === 'uColor') color = [...values];
        if (name === 'uTarget') target = [...values];
      },
      uniformMatrix3fv: (name, transpose, values) => {
        if (name === 'uBasis') {
          const arr = [...values];
          if (arr.length === 9) {
            basis = transpose
              ? [
                  [arr[0], arr[3], arr[6]],
                  [arr[1], arr[4], arr[7]],
                  [arr[2], arr[5], arr[8]],
                ]
              : [
                  [arr[0], arr[1], arr[2]],
                  [arr[3], arr[4], arr[5]],
                  [arr[6], arr[7], arr[8]],
                ];
          } else {
            basis = null;
          }
        }
      },
      drawArrays: (_, __, vertexCount) =>
        draws.push({
          mesh: vertexCount === 36 ? 'box' : 'sphere',
          camera,
          center,
          radii,
          basis,
          color,
          target,
          vertexCount,
        }),
    },
    { get: (obj, key) => obj[key] ?? (() => {}) },
  );

  const preference = new EventTarget();
  preference.matches = reduce;
  const doc = {
    defaultView: {
      matchMedia: () => preference,
      requestAnimationFrame: (fn) => {
        pending.set(++raf, fn);
        return raf;
      },
      cancelAnimationFrame: (id) => pending.delete(id),
    },
    createElement(tag) {
      const node = Object.assign(new EventTarget(), {
        ownerDocument: this,
        tag,
        childNodes: [],
        style: {},
        attributes: {},
      });
      node.setAttribute = (name, value) => {
        node.attributes[name] = String(value);
      };
      node.append = (...children) =>
        children.forEach((child) => {
          child.parentNode = node;
          node.childNodes.push(child);
        });
      node.replaceChildren = (...children) => {
        for (const child of node.childNodes) child.parentNode = null;
        node.childNodes = [];
        node.append(...children);
      };
      node.getContext = () => (webgl ? gl : null);
      return node;
    },
  };

  const container = doc.createElement('div');
  const svg = doc.createElement('svg');
  container.append(svg);
  const event = (node, type, props = {}) =>
    node.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));

  return {
    container,
    svg,
    draws,
    pending,
    event,
    preference,
    tick(stamp) {
      const callbacks = [...pending.values()];
      pending.clear();
      callbacks.forEach((fn) => fn(stamp));
    },
    cleanup() {
      pending.clear();
    },
  };
}

// ============================================================================
// Service Worker VM Harness (for F6)
// ============================================================================

export function createSwVmHarness({
  origin = 'http://127.0.0.1:5173/',
  initialCaches = {},
  networkImpl = null,
} = {}) {
  const swSrc = readFileSync(path.join(PROJECT_ROOT, 'sw.js'), 'utf8');
  const listeners = new Map();
  const cacheStore = new Map();

  for (const [cacheName, entries] of Object.entries(initialCaches)) {
    const map = new Map();
    for (const [u, resp] of Object.entries(entries)) map.set(u, resp);
    cacheStore.set(cacheName, map);
  }

  class MockRequest {
    constructor(input, init = {}) {
      if (typeof input === 'string') {
        this.url = new URL(input, origin).href;
      } else if (input instanceof URL || typeof input?.href === 'string') {
        this.url = input.href;
      } else {
        this.url = String(input?.url || '');
      }
      this.method = (init.method || input?.method || 'GET').toUpperCase();
      this.cache = init.cache || input?.cache || 'default';
    }
  }

  class MockResponse {
    constructor(body = '', init = {}) {
      this.body = body;
      this.status = init.status ?? 200;
      this.ok = this.status >= 200 && this.status < 300;
      this.headers = init.headers || {};
    }
    clone() {
      return new MockResponse(this.body, { status: this.status, headers: { ...this.headers } });
    }
  }

  const defaultFetch = async (req) => {
    const u = typeof req === 'string' ? req : req.url;
    const rel = new URL(u).pathname.slice(1) || 'index.html';
    return new MockResponse(`fetched:${rel}`, { status: 200 });
  };
  const fetchFn = networkImpl || defaultFetch;

  const cachesMock = {
    open: async (name) => {
      if (!cacheStore.has(name)) cacheStore.set(name, new Map());
      const map = cacheStore.get(name);
      return {
        addAll: async (reqs) => {
          for (const r of reqs) {
            const reqObj = typeof r === 'string' ? new MockRequest(r) : r;
            const resp = await fetchFn(reqObj);
            if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${reqObj.url}`);
            map.set(reqObj.url, resp);
          }
        },
        match: async (req, opts = {}) => {
          const rawUrl = typeof req === 'string' ? new URL(req, origin).href : req.url;
          if (map.has(rawUrl)) return map.get(rawUrl);
          if (opts.ignoreSearch) {
            const target = new URL(rawUrl);
            target.search = '';
            const clean = target.href;
            for (const [k, v] of map.entries()) {
              const ku = new URL(k);
              ku.search = '';
              if (ku.href === clean) return v;
            }
          }
          return undefined;
        },
        put: async (req, resp) => {
          const u = typeof req === 'string' ? new URL(req, origin).href : req.url;
          map.set(u, resp);
        },
      };
    },
    keys: async () => [...cacheStore.keys()],
    delete: async (name) => cacheStore.delete(name),
  };

  const selfMock = {
    registration: { scope: origin },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };

  const context = vm.createContext({
    self: selfMock,
    caches: cachesMock,
    Request: MockRequest,
    Response: MockResponse,
    URL,
    fetch: fetchFn,
  });
  vm.runInContext(swSrc, context, { filename: 'sw.js' });

  return {
    cacheStore,
    MockRequest,
    MockResponse,
    async triggerInstall() {
      const promises = [];
      for (const fn of listeners.get('install') || []) {
        fn({ waitUntil: (p) => promises.push(p) });
      }
      await Promise.all(promises);
    },
    async triggerActivate() {
      const promises = [];
      for (const fn of listeners.get('activate') || []) {
        fn({ waitUntil: (p) => promises.push(p) });
      }
      await Promise.all(promises);
    },
    async triggerFetch(urlPath, method = 'GET') {
      let responded = null;
      const req = new MockRequest(new URL(urlPath, origin).href, { method });
      for (const fn of listeners.get('fetch') || []) {
        fn({
          request: req,
          respondWith: (p) => {
            responded = p;
          },
        });
      }
      return responded ? await responded : null;
    },
  };
}

// ============================================================================
// Domain & Kinematic Evaluators (F1, F2, F3, F5)
// ============================================================================

export function collectReachableSessionIds() {
  const durations = [15, 20, 25, 29, 30, 35, 45, 60, 90];
  const gearSets = [
    [],
    ['bm1000'],
    ['bm2000'],
    ['pinch'],
    ['bar'],
    ['band'],
    ['bench'],
    ['box'],
    ['bm1000', 'pinch', 'bar', 'band'],
    ['bm2000', 'pinch', 'bar', 'band'],
    ['plates'],
    ['dumbbells'],
    ['bench', 'dumbbells'],
    ['box', 'dumbbells'],
    ['kettlebells'],
    ['vest'],
    ['pulley'],
    ['bm2000', 'pinch', 'bar', 'band', 'bench', 'box'],
  ];
  const sampleGrades = ['6a', '7a', '7b+', '8a+', '8c'];
  const seen = new Set();
  const invalidIds = [];
  const catalogIds = new Set(getExerciseCatalog().map((e) => e.id));

  for (const plan of plans) {
    const stages = plan.id === 'hands' ? ['floor', 'wall', 'steps'] : ['floor'];
    const focuses = plan.id === 'climb' ? ['full', 'fingers'] : ['full'];
    for (const climbFocus of focuses) {
      for (const stage of stages) {
        for (const minutes of durations) {
          for (const gear of gearSets) {
            for (const variant of sessionVariants) {
              for (const effort of effortLevels) {
                const workouts = plan.id === 'climb' && climbFocus === 'fingers'
                  ? fingerWorkouts.map((w) => w.id)
                  : ['a'];
                const grades = plan.id === 'climb' ? sampleGrades : ['7a'];
                for (const fw of workouts) {
                  for (const grade of grades) {
                    const blocks = buildSession(
                      plan.id,
                      minutes,
                      gear,
                      stage,
                      variant.id,
                      effort.id,
                      fw,
                      grade,
                      70,
                      undefined,
                      climbFocus,
                    );
                    for (const blk of blocks) {
                      for (const ex of blk.exercises) {
                        seen.add(ex.id);
                        if (!catalogIds.has(ex.id)) invalidIds.push(ex.id);
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return { seen, invalidIds };
}

export function readRepeaterUiState(playerDialog) {
  const phase = playerDialog.querySelector('.timer-phase')?.textContent?.trim() || '';
  const ringMode = playerDialog.querySelector('.timer-ring-svg')?.getAttribute('data-mode') || '';
  const liveStatus = playerDialog.querySelector('#player-timer-status')?.textContent?.trim() || '';
  const hudEl = playerDialog.querySelector('#player-interval-hud');
  const hudText = hudEl?.textContent?.trim() || '';
  const subphase = hudEl?.dataset?.subphase || '';
  const timerCard = playerDialog.querySelector('.timer-card') || playerDialog.querySelector('.player-stage-wrap');
  const cardTexts = [];
  if (timerCard) {
    const walk = (node) => {
      if (node.nodeType === 3) {
        const t = node.textContent.trim();
        if (t) cardTexts.push(t);
        return;
      }
      if (node.nodeType === 1) {
        if (node.matches('.timer-digits, .timer-controls, .stage-target-overlay')) return;
        for (const child of node.childNodes) walk(child);
      }
    };
    walk(timerCard);
  }
  const statusText = [phase, hudText, ...cardTexts.filter((t) => t !== phase && t !== hudText), liveStatus, ringMode]
    .filter(Boolean)
    .join(' | ');
  return { phase, ringMode, liveStatus, hudText, subphase, cardTexts, statusText };
}

export function skipPrepIfPresent(app) {
  if (app?.playerDialog?.dataset?.phase === 'prep') {
    const btn = app.playerDialog.querySelector('[data-action="skip-prep"]');
    if (btn) {
      btn.click();
      return true;
    }
  }
  return false;
}

export function advanceToTimedStation(app, maxSteps = 20) {
  const pd = app?.playerDialog;
  if (!pd) return { reached: false, phase: null, title: '' };
  for (let step = 0; step < maxSteps; step++) {
    const phase = pd.dataset?.phase || '';
    const title = pd.querySelector('#player-title')?.textContent?.trim() || '';
    if (phase === 'prep' || phase === 'work') {
      return { reached: true, phase, title, steps: step };
    }
    if (phase === 'ready') {
      const startBtn = pd.querySelector('[data-action="start-station"]');
      if (startBtn) {
        startBtn.click();
        return { reached: true, phase: pd.dataset?.phase || '', title, steps: step };
      }
    }
    if (pd.querySelector('[data-action="save-debrief"]')) {
      return { reached: false, phase: 'debrief', title, steps: step };
    }
    const nextBtn = pd.querySelector('[data-action="player-next"]');
    if (!nextBtn) break;
    nextBtn.click();
  }
  return {
    reached: pd.dataset?.phase === 'prep' || pd.dataset?.phase === 'work',
    phase: pd.dataset?.phase || '',
    title: pd.querySelector('#player-title')?.textContent?.trim() || '',
    steps: maxSteps,
  };
}

const CONTRACT3_JOINT_NAMES = [
  'shoulderL', 'elbowL', 'wristL',
  'shoulderR', 'elbowR', 'wristR',
  'hipL', 'kneeL', 'ankleL', 'toeL',
  'hipR', 'kneeR', 'ankleR', 'toeR',
  'pelvis', 'chest', 'head',
];

export function extractTrackJoints(frame) {
  if (Array.isArray(frame)) return frame.slice(0, 17);
  if (frame && Array.isArray(frame.j)) return frame.j.slice(0, 17);
  if (frame && Array.isArray(frame.joints)) return frame.joints.slice(0, 17);
  if (frame && typeof frame === 'object') {
    return CONTRACT3_JOINT_NAMES.map((k) => frame[k]).filter((v) => Array.isArray(v));
  }
  return [];
}

function interpolateRawJoints(a, b, w) {
  return a.map((pt, idx) => [
    pt[0] + (b[idx][0] - pt[0]) * w,
    pt[1] + (b[idx][1] - pt[1]) * w,
    pt[2] + (b[idx][2] - pt[2]) * w,
  ]);
}

function sampleRawTrackJoints(native, time) {
  if (!native || !Array.isArray(native.times) || !Array.isArray(native.frames) || !native.frames.length) {
    return null;
  }
  const seconds = native.seconds;
  const once = Boolean(native.once);
  const other = Array.isArray(native.alternate) && native.alternate.length === native.frames.length
    ? native.alternate
    : null;
  const cycle = once ? Math.min(seconds, time) : time % (seconds * (other ? 2 : 1));
  const track = other && cycle >= seconds ? other : native.frames;
  const t = (track === other ? cycle - seconds : cycle) / seconds;
  const next = native.times.findIndex((key) => key > t);
  if (next <= 0) {
    const rawFrame = next === 0 ? track[0] : track.at(-1);
    const j = extractTrackJoints(rawFrame);
    return j.length === 17 ? j : null;
  }
  const span = native.times[next] - native.times[next - 1];
  const weight = span > 0 ? Math.min(1, Math.max(0, (t - native.times[next - 1]) / span)) : 0;
  if (weight <= 1e-6) {
    const j = extractTrackJoints(track[next - 1]);
    return j.length === 17 ? j : null;
  }
  if (weight >= 1 - 1e-6) {
    const j = extractTrackJoints(track[next]);
    return j.length === 17 ? j : null;
  }
  const ja = extractTrackJoints(track[next - 1]);
  const jb = extractTrackJoints(track[next]);
  if (ja.length !== 17 || jb.length !== 17) return null;
  return interpolateRawJoints(ja, jb, weight);
}

export function computeWorkDensity(mainBlock) {
  let totalSec = 0;
  let activeWorkSec = 0;
  let shortestRestSec = Infinity;

  for (const ex of mainBlock?.exercises || []) {
    const slot = Number(ex.seconds) || 0;
    totalSec += slot;
    if (ex.intervals && Number.isFinite(ex.intervals.workSec)) {
      const mult = ex.intervals.perSide ? 2 : 1;
      const sets = Math.max(1, Number(ex.intervals.sets) || 1);
      const reps = Math.max(1, Number(ex.intervals.reps) || 1);
      const work = Math.min(slot, mult * sets * reps * ex.intervals.workSec);
      activeWorkSec += work;
      if (Number.isFinite(ex.intervals.restSec)) {
        shortestRestSec = Math.min(shortestRestSec, ex.intervals.restSec);
      }
    } else {
      const dose = String(ex.dose || '');
      const restMatch = dose.match(/rest\s+(\d+)\s*s/i);
      const restSec = restMatch ? Number(restMatch[1]) : 45;
      shortestRestSec = Math.min(shortestRestSec, restSec);
      const stripped = dose
        .replace(/rest\s+\d+\s*s/gi, '')
        .replace(/stop\s+with\s+at\s+least\s+\d+\s*s(?:econds?)?/gi, '');
      const perSideMult = /per\s+(?:side|hand)/i.test(dose) ? 2 : 1;
      const timedWork = stripped.match(/(\d+)\s*[×x]\s*(?:up\s+to\s+)?(\d+)(?:[–-](\d+))?\s*s\b/i);
      if (timedWork) {
        const sets = Number(timedWork[1]);
        const lo = Number(timedWork[2]);
        const hi = timedWork[3] ? Number(timedWork[3]) : lo;
        activeWorkSec += Math.min(slot, sets * ((lo + hi) / 2) * perSideMult);
      } else {
        const singleTimed = stripped.match(/(?:up\s+to\s+)?(\d+)(?:[–-](\d+))?\s*s\b/i);
        if (singleTimed) {
          const lo = Number(singleTimed[1]);
          const hi = singleTimed[2] ? Number(singleTimed[2]) : lo;
          activeWorkSec += Math.min(slot, ((lo + hi) / 2) * perSideMult);
        } else {
          const setsMatch = stripped.match(/(\d+)\s*[×x]/i);
          const sets = setsMatch ? Number(setsMatch[1]) : 1;
          const repsMatch = stripped.match(
            /(?:[×x]\s*(?:up\s+to\s+)?|\bup\s+to\s+)(\d+)(?:[–-](\d+))?\s*(?:[a-zA-Z-]+\s+){0,2}?(?:reps?|burpees?|sprawls?|lunges?|squats?|pulls?|dips?|HSPUs?|V-ups?|lowers?|cycles?|walks?|shifts?|taps?)\b/i,
          );
          if (repsMatch) {
            const lo = Number(repsMatch[1]);
            const hi = repsMatch[2] ? Number(repsMatch[2]) : lo;
            const reps = (lo + hi) / 2;
            activeWorkSec += Math.min(slot, sets * reps * 3 * perSideMult);
          }
        }
      }
    }
  }

  return {
    totalSec,
    activeWorkSec,
    ratio: totalSec > 0 ? activeWorkSec / totalSec : 0,
    shortestRestSec: Number.isFinite(shortestRestSec) ? shortestRestSec : null,
  };
}

export function assertValidSessionContract(blocks, expectedMinutes, allowedGearNames = null) {
  assert.equal(Array.isArray(blocks), true, 'blocks must be an array');
  assert.equal(blocks.length, 3, 'session must have exactly 3 blocks');
  const totalSec = blocks.reduce((s, b) => s + b.seconds, 0);
  assert.equal(totalSec, expectedMinutes * 60, `total seconds ${totalSec} !== ${expectedMinutes * 60}`);

  const catalogIds = new Set(getExerciseCatalog().map((e) => e.id));
  const validModes = new Set(['repeater', 'hang', 'emom', 'amrap', 'circuit', 'tabata', 'standard']);

  for (const blk of blocks) {
    assert.ok(blk.name && typeof blk.name === 'string', 'block name required');
    assert.ok(Array.isArray(blk.exercises) && blk.exercises.length > 0, `block ${blk.name} must be non-empty`);
    const sum = blk.exercises.reduce((s, e) => s + e.seconds, 0);
    assert.equal(sum, blk.seconds, `block ${blk.name} exercises sum ${sum} !== ${blk.seconds}`);
    for (const ex of blk.exercises) {
      assert.ok(catalogIds.has(ex.id), `unknown catalog id in session: ${ex.id}`);
      assert.ok(Number.isInteger(ex.seconds) && ex.seconds > 0, `invalid seconds on ${ex.id}: ${ex.seconds}`);
      assert.ok(ex.name && ex.cue && ex.dose, `missing metadata on ${ex.id}`);
      assert.doesNotMatch(ex.dose, /up to 0\b|NaN|undefined|null/, `dirty dose on ${ex.id}: ${ex.dose}`);
      if (allowedGearNames) {
        assert.ok(allowedGearNames.includes(ex.gear), `disallowed gear ${ex.gear} on ${ex.id}`);
      }
      if (ex.intervals !== undefined) {
        assert.ok(validModes.has(ex.intervals.mode), `invalid intervals.mode ${ex.intervals.mode} on ${ex.id}`);
        assert.ok(Number.isFinite(ex.intervals.workSec) && ex.intervals.workSec > 0, `invalid workSec on ${ex.id}`);
        assert.ok(Number.isFinite(ex.intervals.restSec) && ex.intervals.restSec >= 0, `invalid restSec on ${ex.id}`);
        assert.ok(Number.isFinite(ex.intervals.reps) && ex.intervals.reps >= 1, `invalid reps on ${ex.id}`);
        assert.ok(Number.isFinite(ex.intervals.sets) && ex.intervals.sets >= 1, `invalid sets on ${ex.id}`);
        assert.ok(Number.isFinite(ex.intervals.setRestSec) && ex.intervals.setRestSec >= 0, `invalid setRestSec on ${ex.id}`);
        assert.equal(typeof ex.intervals.perSide, 'boolean', `intervals.perSide must be boolean on ${ex.id}`);
      }
    }
  }
}

function poseHas3DVolume(pose, isFingers) {
  const flat = isFingers ? pose.flat(2) : pose.flat();
  if (!flat.length) return false;
  const origin = flat[0];
  const rel = flat.slice(1).map((p) => [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]]);
  let a = null;
  let maxA = 0;
  for (const p of rel) {
    const n = Math.hypot(p[0], p[1], p[2]);
    if (n > maxA) {
      maxA = n;
      a = p;
    }
  }
  if (!a || maxA < 1e-3) return false;

  const crossVec = (u, v) => [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  let bestCross = null;
  let maxCross = 0;
  for (const p of rel) {
    const c = crossVec(a, p);
    const cn = Math.hypot(c[0], c[1], c[2]);
    if (cn > maxCross) {
      maxCross = cn;
      bestCross = c;
    }
  }
  if (!bestCross || maxCross < 1e-3) return false;

  let maxVol = 0;
  for (const p of rel) {
    const v = Math.abs(bestCross[0] * p[0] + bestCross[1] * p[1] + bestCross[2] * p[2]);
    if (v > maxVol) maxVol = v;
  }
  return maxVol > 1;
}

function maxSegmentDrift(segLengths) {
  let maxDrift = 0;
  for (const lens of segLengths) {
    if (!lens.length) continue;
    const sorted = [...lens].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const lo = sorted[0];
    const hi = sorted[sorted.length - 1];
    const drift = (hi - lo) / Math.max(0.5, median);
    maxDrift = Math.max(maxDrift, drift);
    if (lo < 1.0 && hi > 2.0) {
      maxDrift = Math.max(maxDrift, 1);
    }
  }
  return maxDrift;
}

export function measure3DKinematics(id) {
  const motion = demoMotion3D(id);
  if (!motion) return null;

  const poses = Array.from({ length: 11 }, (_, i) => motion.at((motion.seconds * i) / 10));
  const allFinite = poses.flat(Infinity).every(Number.isFinite);
  const distinctPoses = new Set(poses.map((p) => JSON.stringify(p))).size;
  const hasVolume = poses.every((p) => poseHas3DVolume(p, Boolean(motion.fingers)));

  let minY = Infinity;
  let minToeY = Infinity;
  let maxToeY = -Infinity;
  let maxBoneDiff = 0;

  if (!motion.fingers) {
    const segLengths = [[], [], [], [], [], [], [], [], [], []];
    const spineLengths = [];
    const clavLLengths = [];
    const clavRLengths = [];
    const torsoProxyLengths = [];
    const native = typeof id === 'string' && Object.hasOwn(MOTIONS_3D, id) ? MOTIONS_3D[id] : null;
    const rawJointSamples = native
      ? Array.from({ length: 11 }, (_, i) => sampleRawTrackJoints(native, (motion.seconds * i) / 10))
      : [];
    const hasNative17 = rawJointSamples.length === 11 && rawJointSamples.every((j) => Array.isArray(j) && j.length === 17);
    const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

    for (let i = 0; i < poses.length; i++) {
      const pose = poses[i];
      for (const limb of pose.slice(0, 4)) {
        for (const pt of limb) {
          if (pt[1] < minY) minY = pt[1];
        }
      }
      for (const legIdx of [1, 3]) {
        const toeY = pose[legIdx][3][1];
        if (toeY < minToeY) minToeY = toeY;
        if (toeY > maxToeY) maxToeY = toeY;
      }
      let segIdx = 0;
      for (const limb of pose.slice(0, 4)) {
        for (let k = 0; k < limb.length - 1; k++) {
          const p = limb[k];
          const q = limb[k + 1];
          const len = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
          segLengths[segIdx++].push(len);
        }
      }
      if (hasNative17) {
        const j = rawJointSamples[i];
        spineLengths.push(dist3(j[14], j[15]));
        clavLLengths.push(dist3(j[15], j[0]));
        clavRLengths.push(dist3(j[15], j[3]));
      } else {
        const shMid = [
          (pose[0][0][0] + pose[2][0][0]) / 2,
          (pose[0][0][1] + pose[2][0][1]) / 2,
          (pose[0][0][2] + pose[2][0][2]) / 2,
        ];
        const hipMid = [
          (pose[1][0][0] + pose[3][0][0]) / 2,
          (pose[1][0][1] + pose[3][0][1]) / 2,
          (pose[1][0][2] + pose[3][0][2]) / 2,
        ];
        torsoProxyLengths.push(dist3(shMid, hipMid));
      }
    }
    maxBoneDiff = maxSegmentDrift(
      hasNative17
        ? [...segLengths, spineLengths, clavLLengths, clavRLengths]
        : [...segLengths, torsoProxyLengths],
    );
  } else {
    const fingerSegs = [];
    let hasNonFinite = false;
    for (const pose of poses) {
      let segIdx = 0;
      for (const hand of pose) {
        for (const chain of hand) {
          for (let k = 0; k < chain.length; k++) {
            const pt = chain[k];
            if (!pt.every(Number.isFinite)) {
              hasNonFinite = true;
            } else if (pt[1] < minY) {
              minY = pt[1];
            }
            if (k < chain.length - 1) {
              const q = chain[k + 1];
              const len = Math.hypot(q[0] - pt[0], q[1] - pt[1], q[2] - pt[2]);
              if (!fingerSegs[segIdx]) fingerSegs[segIdx] = [];
              fingerSegs[segIdx++].push(len);
            }
          }
        }
      }
    }
    if (hasNonFinite) minY = NaN;
    maxBoneDiff = maxSegmentDrift(fingerSegs);
  }

  return {
    id,
    motion,
    poses,
    allFinite,
    distinctPoses,
    hasVolume,
    minY,
    minToeY,
    maxToeY,
    maxBoneDiff,
  };
}

export function extractStaticImportGraph(entryFile = 'index.html') {
  const visited = new Set();
  const queue = [entryFile];
  const assets = new Set([entryFile]);

  const resolveRel = (baseFile, spec) => {
    const cleanSpec = String(spec || '').split('?')[0].split('#')[0];
    if (!cleanSpec || cleanSpec.startsWith('http:') || cleanSpec.startsWith('https:') || cleanSpec.startsWith('data:')) {
      return null;
    }
    if (cleanSpec.startsWith('/')) return cleanSpec.replace(/^\/+/, '');
    const baseDir = path.posix.dirname(baseFile);
    const joined = baseDir === '.' ? cleanSpec : path.posix.join(baseDir, cleanSpec);
    return path.posix.normalize(joined).replace(/^\.\//, '');
  };

  while (queue.length) {
    const rel = queue.shift();
    if (visited.has(rel)) continue;
    visited.add(rel);
    const full = path.join(PROJECT_ROOT, rel);
    if (!existsSync(full)) continue;
    const text = readFileSync(full, 'utf8');

    if (rel.endsWith('.html')) {
      for (const m of text.matchAll(/(?:href|src)=["']([^"']+)["']/g)) {
        const target = resolveRel(rel, m[1]);
        if (target && !m[1].startsWith('#')) {
          assets.add(target);
          queue.push(target);
        }
      }
    } else if (rel.endsWith('.webmanifest')) {
      try {
        const mf = JSON.parse(text);
        for (const ic of mf.icons || []) {
          const target = resolveRel(rel, ic.src);
          if (target) assets.add(target);
        }
      } catch {
        // ignore
      }
    } else if (rel.endsWith('.mjs') || rel.endsWith('.js')) {
      for (const m of text.matchAll(/(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?["'](\.\.?\/[^"']+)["']/g)) {
        const target = resolveRel(rel, m[1]);
        if (target) {
          assets.add(target);
          queue.push(target);
        }
      }
      for (const m of text.matchAll(/["'](?:\.\/)?((?:art|assets)\/[^"']+\.(?:svg|txt|png|glb))["']/g)) {
        assets.add(m[1]);
      }
    }
  }
  return assets;
}

// ============================================================================
// Anatomical 3-Point Rubric & Board Prop Inspectors (F5 / E2E Audit)
// ============================================================================

const rubricSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const rubricMix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rubricDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const rubricCross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const rubricDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const rubricScale = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
const rubricClamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rubricUnit = (v) => {
  const n = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
};

function evaluateRubricTrack(frames, times, motion, halfOffsetSec) {
  const samples = [];
  for (let i = 0; i < frames.length; i++) {
    samples.push({ t: times[i], j: frames[i].j, cf: frames[i].cf, prop: frames[i].prop ?? null });
  }
  for (let i = 0; i < frames.length - 1; i++) {
    const a = frames[i];
    const b = frames[i + 1];
    samples.push({
      t: (times[i] + times[i + 1]) / 2,
      j: a.j.map((pt, idx) => rubricMix(pt, b.j[idx], 0.5)),
      cf: rubricUnit(rubricMix(a.cf, b.cf, 0.5)),
      prop: a.prop && b.prop ? rubricMix(a.prop, b.prop, 0.5) : (a.prop ?? b.prop ?? null),
    });
  }

  let motionAtFinite = true;
  if (motion) {
    for (const s of samples) {
      const p = motion.at(halfOffsetSec + s.t * motion.seconds);
      if (!p || !p.flat(Infinity).every(Number.isFinite)) {
        motionAtFinite = false;
      }
    }
  }

  let worstNegSin = Infinity;
  let worstHyperextDeg = 0;
  let maxLateralSplay = 0;
  let maxLateralSplayL = 0;
  let maxLateralSplayR = 0;
  let maxStraightLegSplay = 0;

  let minKneeFlex = Infinity;
  let maxKneeFlex = 0;
  let minKneeFlexL = Infinity;
  let maxKneeFlexL = 0;
  let minKneeFlexR = Infinity;
  let maxKneeFlexR = 0;
  let maxInvertedKneeFlex = 0;
  let maxInvertedKneeFlexFirstHalf = 0;
  let maxInvertedKneeFlexWallHs = 0;

  let minElbow = Infinity;
  let maxElbow = 0;
  let minElbowL = Infinity;
  let maxElbowL = 0;
  let minElbowR = Infinity;
  let maxElbowR = 0;
  let minOffArmElbowAtPeak = Infinity;

  let minShoulderChirality = Infinity;
  let minHipChirality = Infinity;
  let minArmCrossDot = Infinity;
  let minLegCrossDot = Infinity;
  let minShoulderGap = Infinity;
  let maxShoulderToWristL = 0;
  let maxShoulderToWristR = 0;

  let minPelvisX = Infinity;
  let maxPelvisX = -Infinity;
  let minChestX = Infinity;
  let maxChestX = -Infinity;
  let minWristX = Infinity;
  let maxWristX = -Infinity;
  let minPelvisZ = Infinity;
  let maxPelvisZ = -Infinity;
  let minChestZ = Infinity;
  let maxChestZ = -Infinity;
  let minHeadZ = Infinity;
  let minCfZ = Infinity;
  let maxCfZ = -Infinity;

  let minWristZ = Infinity;
  let maxWristZ = -Infinity;
  let minWristZL = Infinity;
  let maxWristZL = -Infinity;
  let minWristZR = Infinity;
  let maxWristZR = -Infinity;

  let minWristY = Infinity;
  let maxWristY = -Infinity;
  let minWristLY = Infinity;
  let maxWristLY = -Infinity;
  let minWristRY = Infinity;
  let maxWristRY = -Infinity;

  let minFootY = Infinity;
  let maxFootY = -Infinity;
  let minToeY = Infinity;
  let maxToeY = -Infinity;
  let minFootX = Infinity;
  let maxFootX = -Infinity;
  let minFootZ = Infinity;
  let maxFootZ = -Infinity;

  let minHeadY = Infinity;
  let minKneeY = Infinity;
  let maxKneeY = -Infinity;
  let minPelvisY = Infinity;
  let maxPelvisY = -Infinity;
  let minChestY = Infinity;
  let maxChestY = -Infinity;
  let minShMinusElbY = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;

  let openBookKneeDeltaZ = Infinity;
  let openBookAnkleDeltaZ = -Infinity;

  let minAnkleDeg = Infinity;
  let maxAnkleSin = -Infinity;
  let maxElbowSinLat = -Infinity;
  let maxElbowBendUp = -Infinity;
  let minTorsoLen = Infinity;
  let maxTorsoLen = 0;
  let maxWristToPropDist = 0;
  let midWristZMin = Infinity;
  let midWristZMax = -Infinity;
  let minWristDistFromBar145 = Infinity;
  let minWristDistFromDip100 = Infinity;

  for (const s of samples) {
    const j = s.j;
    const cf = s.cf;
    const hipLat = rubricUnit(rubricSub(j[10], j[6]));
    const shLat = rubricUnit(rubricSub(j[3], j[0]));
    const up = rubricUnit(rubricSub(j[15], j[14]));
    const expectedLat = rubricUnit(rubricCross(up, cf));

    const torsoLen = rubricDist(j[14], j[15]);
    minTorsoLen = Math.min(minTorsoLen, torsoLen);
    maxTorsoLen = Math.max(maxTorsoLen, torsoLen);

    minShoulderChirality = Math.min(minShoulderChirality, rubricDot(shLat, expectedLat));
    minHipChirality = Math.min(minHipChirality, rubricDot(hipLat, expectedLat));
    minArmCrossDot = Math.min(minArmCrossDot, rubricDot(rubricSub(j[3], j[0]), rubricSub(j[5], j[2])));
    minLegCrossDot = Math.min(minLegCrossDot, rubricDot(rubricSub(j[10], j[6]), rubricSub(j[12], j[8])));
    minShoulderGap = Math.min(minShoulderGap, rubricDist(j[0], j[3]));
    maxShoulderToWristL = Math.max(maxShoulderToWristL, rubricDist(j[0], j[2]));
    maxShoulderToWristR = Math.max(maxShoulderToWristR, rubricDist(j[3], j[5]));

    const TL = rubricUnit(rubricSub(j[7], j[6]));
    const SL = rubricUnit(rubricSub(j[8], j[7]));
    const flexL = (Math.acos(rubricClamp(rubricDot(TL, SL), -1, 1)) * 180) / Math.PI;
    const sinL = rubricDot(rubricCross(TL, SL), hipLat);

    const TR = rubricUnit(rubricSub(j[11], j[10]));
    const SR = rubricUnit(rubricSub(j[12], j[11]));
    const flexR = (Math.acos(rubricClamp(rubricDot(TR, SR), -1, 1)) * 180) / Math.PI;
    const sinR = rubricDot(rubricCross(TR, SR), hipLat);

    minKneeFlexL = Math.min(minKneeFlexL, flexL);
    maxKneeFlexL = Math.max(maxKneeFlexL, flexL);
    minKneeFlexR = Math.min(minKneeFlexR, flexR);
    maxKneeFlexR = Math.max(maxKneeFlexR, flexR);
    minKneeFlex = Math.min(minKneeFlex, flexL, flexR);
    maxKneeFlex = Math.max(maxKneeFlex, flexL, flexR);

    if (j[14][1] > j[15][1] + 10) {
      maxInvertedKneeFlex = Math.max(maxInvertedKneeFlex, flexL, flexR);
      if (s.t <= 0.5) maxInvertedKneeFlexFirstHalf = Math.max(maxInvertedKneeFlexFirstHalf, flexL, flexR);
      if (s.t <= 0.64) maxInvertedKneeFlexWallHs = Math.max(maxInvertedKneeFlexWallHs, flexL, flexR);
    }

    if (flexL >= 12) {
      worstNegSin = Math.min(worstNegSin, sinL);
      if (sinL < 0) worstHyperextDeg = Math.max(worstHyperextDeg, flexL);
    }
    if (flexR >= 12) {
      worstNegSin = Math.min(worstNegSin, sinR);
      if (sinR < 0) worstHyperextDeg = Math.max(worstHyperextDeg, flexR);
    }

    const haL = rubricUnit(rubricSub(j[8], j[6]));
    const khL = rubricSub(j[7], j[6]);
    const splayL = Math.abs(rubricDot(rubricSub(khL, rubricScale(haL, rubricDot(khL, haL))), hipLat));

    const haR = rubricUnit(rubricSub(j[12], j[10]));
    const khR = rubricSub(j[11], j[10]);
    const splayR = Math.abs(rubricDot(rubricSub(khR, rubricScale(haR, rubricDot(khR, haR))), hipLat));

    maxLateralSplayL = Math.max(maxLateralSplayL, splayL);
    maxLateralSplayR = Math.max(maxLateralSplayR, splayR);
    maxLateralSplay = Math.max(maxLateralSplay, splayL, splayR);
    if (Math.max(flexL, flexR) <= 25) {
      maxStraightLegSplay = Math.max(maxStraightLegSplay, splayL, splayR);
    }

    const UL = rubricUnit(rubricSub(j[1], j[0]));
    const FL = rubricUnit(rubricSub(j[2], j[1]));
    const elbL = (Math.acos(rubricClamp(rubricDot(UL, FL), -1, 1)) * 180) / Math.PI;

    const UR = rubricUnit(rubricSub(j[4], j[3]));
    const FR = rubricUnit(rubricSub(j[5], j[4]));
    const elbR = (Math.acos(rubricClamp(rubricDot(UR, FR), -1, 1)) * 180) / Math.PI;

    for (const [shIdx, elIdx, wrIdx, deg, U, F] of [
      [0, 1, 2, elbL, UL, FL],
      [3, 4, 5, elbR, UR, FR],
    ]) {
      if (deg >= 15) {
        maxElbowSinLat = Math.max(maxElbowSinLat, rubricDot(rubricCross(U, F), shLat));
        const swVec = rubricSub(j[wrIdx], j[shIdx]);
        const swLen = Math.hypot(swVec[0], swVec[1], swVec[2]);
        if (swLen > 1e-4) {
          const sw = rubricScale(swVec, 1 / swLen);
          const se = rubricSub(j[elIdx], j[shIdx]);
          const perp = rubricSub(se, rubricScale(sw, rubricDot(se, sw)));
          const perpLen = Math.hypot(perp[0], perp[1], perp[2]);
          if (perpLen > 1e-4) {
            const bendDir = rubricScale(perp, 1 / perpLen);
            maxElbowBendUp = Math.max(maxElbowBendUp, rubricDot(bendDir, up));
          }
        }
      }
    }

    for (const [kIdx, aIdx, tIdx] of [
      [7, 8, 9],
      [11, 12, 13],
    ]) {
      const shinToKnee = rubricUnit(rubricSub(j[kIdx], j[aIdx]));
      const ankleToToe = rubricUnit(rubricSub(j[tIdx], j[aIdx]));
      const ankDeg = (Math.acos(rubricClamp(rubricDot(shinToKnee, ankleToToe), -1, 1)) * 180) / Math.PI;
      minAnkleDeg = Math.min(minAnkleDeg, ankDeg);
      if (ankDeg <= 130) {
        const kneeToAnkle = rubricUnit(rubricSub(j[aIdx], j[kIdx]));
        const ankSin = rubricDot(rubricCross(kneeToAnkle, ankleToToe), hipLat);
        maxAnkleSin = Math.max(maxAnkleSin, ankSin);
      }
    }

    if (s.prop) {
      const dProp = Math.min(
        rubricDist(j[2], s.prop),
        rubricDist(j[5], s.prop),
        rubricDist(rubricMix(j[2], j[5], 0.5), s.prop),
      );
      maxWristToPropDist = Math.max(maxWristToPropDist, dProp);
    }
    const midWrZ = (j[2][2] + j[5][2]) * 0.5;
    midWristZMin = Math.min(midWristZMin, midWrZ);
    midWristZMax = Math.max(midWristZMax, midWrZ);
    minWristDistFromBar145 = Math.min(
      minWristDistFromBar145,
      Math.hypot(j[2][1] - 145, j[2][2] - 9),
      Math.hypot(j[5][1] - 145, j[5][2] - 9),
    );
    minWristDistFromDip100 = Math.min(
      minWristDistFromDip100,
      Math.hypot(j[2][1] - 100, j[2][2] - 9),
      Math.hypot(j[5][1] - 100, j[5][2] - 9),
    );

    minElbowL = Math.min(minElbowL, elbL);
    maxElbowL = Math.max(maxElbowL, elbL);
    minElbowR = Math.min(minElbowR, elbR);
    maxElbowR = Math.max(maxElbowR, elbR);
    minElbow = Math.min(minElbow, elbL, elbR);
    maxElbow = Math.max(maxElbow, elbL, elbR);
    if (Math.max(elbL, elbR) >= 45) {
      minOffArmElbowAtPeak = Math.min(minOffArmElbowAtPeak, Math.min(elbL, elbR));
    }

    minPelvisX = Math.min(minPelvisX, j[14][0]);
    maxPelvisX = Math.max(maxPelvisX, j[14][0]);
    minChestX = Math.min(minChestX, j[15][0]);
    maxChestX = Math.max(maxChestX, j[15][0]);
    minWristX = Math.min(minWristX, j[2][0], j[5][0]);
    maxWristX = Math.max(maxWristX, j[2][0], j[5][0]);
    minPelvisZ = Math.min(minPelvisZ, j[14][2]);
    maxPelvisZ = Math.max(maxPelvisZ, j[14][2]);
    minChestZ = Math.min(minChestZ, j[15][2]);
    maxChestZ = Math.max(maxChestZ, j[15][2]);
    minHeadZ = Math.min(minHeadZ, j[16][2]);
    minCfZ = Math.min(minCfZ, cf[2]);
    maxCfZ = Math.max(maxCfZ, cf[2]);

    minWristZL = Math.min(minWristZL, j[2][2]);
    maxWristZL = Math.max(maxWristZL, j[2][2]);
    minWristZR = Math.min(minWristZR, j[5][2]);
    maxWristZR = Math.max(maxWristZR, j[5][2]);
    minWristZ = Math.min(minWristZ, j[2][2], j[5][2]);
    maxWristZ = Math.max(maxWristZ, j[2][2], j[5][2]);

    minWristLY = Math.min(minWristLY, j[2][1]);
    maxWristLY = Math.max(maxWristLY, j[2][1]);
    minWristRY = Math.min(minWristRY, j[5][1]);
    maxWristRY = Math.max(maxWristRY, j[5][1]);
    minWristY = Math.min(minWristY, j[2][1], j[5][1]);
    maxWristY = Math.max(maxWristY, j[2][1], j[5][1]);

    minFootY = Math.min(minFootY, j[8][1], j[9][1], j[12][1], j[13][1]);
    maxFootY = Math.max(maxFootY, j[8][1], j[9][1], j[12][1], j[13][1]);
    minToeY = Math.min(minToeY, j[9][1], j[13][1]);
    maxToeY = Math.max(maxToeY, j[9][1], j[13][1]);
    minFootX = Math.min(minFootX, j[8][0], j[9][0], j[12][0], j[13][0]);
    maxFootX = Math.max(maxFootX, j[8][0], j[9][0], j[12][0], j[13][0]);
    minFootZ = Math.min(minFootZ, j[8][2], j[9][2], j[12][2], j[13][2]);
    maxFootZ = Math.max(maxFootZ, j[8][2], j[9][2], j[12][2], j[13][2]);

    minHeadY = Math.min(minHeadY, j[16][1]);
    minKneeY = Math.min(minKneeY, j[7][1], j[11][1]);
    maxKneeY = Math.max(maxKneeY, j[7][1], j[11][1]);
    minPelvisY = Math.min(minPelvisY, j[14][1]);
    maxPelvisY = Math.max(maxPelvisY, j[14][1]);
    minChestY = Math.min(minChestY, j[15][1]);
    maxChestY = Math.max(maxChestY, j[15][1]);
    minShMinusElbY = Math.min(minShMinusElbY, j[0][1] - j[1][1], j[3][1] - j[4][1]);

    for (const pt of j) {
      if (pt[0] > maxX) maxX = pt[0];
      if (pt[2] < minZ) minZ = pt[2];
    }

    openBookKneeDeltaZ = Math.min(openBookKneeDeltaZ, j[7][2] - j[6][2], j[11][2] - j[10][2]);
    openBookAnkleDeltaZ = Math.max(openBookAnkleDeltaZ, j[8][2] - j[7][2], j[12][2] - j[11][2]);
  }

  let minPeakWristToToeDist = Infinity;
  for (const s of samples) {
    const j = s.j;
    const frameMaxToeY = Math.max(j[9][1], j[13][1]);
    if (frameMaxToeY >= maxToeY - 5) {
      minPeakWristToToeDist = Math.min(
        minPeakWristToToeDist,
        rubricDist(j[2], j[9]),
        rubricDist(j[5], j[13]),
      );
    }
  }

  return {
    sampleCount: samples.length,
    motionAtFinite,
    worstNegSin,
    worstHyperextDeg,
    maxLateralSplay,
    maxLateralSplayL,
    maxLateralSplayR,
    maxStraightLegSplay,
    minKneeFlex,
    maxKneeFlex,
    minKneeFlexL,
    maxKneeFlexL,
    minKneeFlexR,
    maxKneeFlexR,
    maxInvertedKneeFlex,
    maxInvertedKneeFlexFirstHalf,
    maxInvertedKneeFlexWallHs,
    minElbow,
    maxElbow,
    minElbowL,
    maxElbowL,
    minElbowR,
    maxElbowR,
    minOffArmElbowAtPeak,
    minShoulderChirality,
    minHipChirality,
    minArmCrossDot,
    minLegCrossDot,
    minShoulderGap,
    maxShoulderToWristL,
    maxShoulderToWristR,
    minPelvisX,
    maxPelvisX,
    minChestX,
    maxChestX,
    minWristX,
    maxWristX,
    minPelvisZ,
    maxPelvisZ,
    minChestZ,
    maxChestZ,
    minHeadZ,
    minCfZ,
    maxCfZ,
    minWristZ,
    maxWristZ,
    minWristZL,
    maxWristZL,
    minWristZR,
    maxWristZR,
    minWristY,
    maxWristY,
    minWristLY,
    maxWristLY,
    minWristRY,
    maxWristRY,
    minHandY: minWristY,
    maxHandY: maxWristY,
    minFootY,
    maxFootY,
    minToeY,
    maxToeY,
    minFootX,
    maxFootX,
    minFootZ,
    maxFootZ,
    minHeadY,
    minKneeY,
    maxKneeY,
    minPelvisY,
    maxPelvisY,
    minChestY,
    maxChestY,
    chestExcursion: maxChestY - minChestY,
    pelvisExcursion: maxPelvisY - minPelvisY,
    minShMinusElbY,
    maxX,
    minZ,
    minPeakWristToToeDist,
    openBookKneeDeltaZ,
    openBookAnkleDeltaZ,
    minAnkleDeg,
    maxAnkleSin,
    maxElbowSinLat,
    maxElbowBendUp,
    minTorsoLen,
    maxTorsoLen,
    maxWristToPropDist,
    midWristZMin,
    midWristZMax,
    minWristDistFromBar145,
    minWristDistFromDip100,
  };
}

export function measureAnatomicalRubric(id) {
  const raw = typeof id === 'string' && Object.hasOwn(MOTIONS_3D, id) ? MOTIONS_3D[id] : null;
  const motion = demoMotion3D(id);
  if (!raw || !motion) return null;
  if (raw.fingers) {
    return {
      id,
      fingers: true,
      hasAlternate: Boolean(raw.alternate),
      seconds: raw.seconds,
      tracks: [],
    };
  }

  const rawTracks = [raw.frames];
  if (Array.isArray(raw.alternate) && raw.alternate.length === raw.frames.length) {
    rawTracks.push(raw.alternate);
  }
  const tracks = rawTracks.map((frames, idx) =>
    evaluateRubricTrack(frames, raw.times, motion, idx * motion.seconds),
  );

  const minOf = (key) => Math.min(...tracks.map((t) => t[key]));
  const maxOf = (key) => Math.max(...tracks.map((t) => t[key]));

  return {
    id,
    fingers: false,
    hasAlternate: tracks.length > 1,
    seconds: raw.seconds,
    once: Boolean(raw.once),
    motionAtFinite: tracks.every((t) => t.motionAtFinite),
    tracks,
    worstNegSin: minOf('worstNegSin'),
    worstHyperextDeg: maxOf('worstHyperextDeg'),
    maxLateralSplay: maxOf('maxLateralSplay'),
    maxLateralSplayL: maxOf('maxLateralSplayL'),
    maxLateralSplayR: maxOf('maxLateralSplayR'),
    maxStraightLegSplay: maxOf('maxStraightLegSplay'),
    minKneeFlex: minOf('minKneeFlex'),
    maxKneeFlex: maxOf('maxKneeFlex'),
    minKneeFlexL: minOf('minKneeFlexL'),
    maxKneeFlexL: maxOf('maxKneeFlexL'),
    minKneeFlexR: minOf('minKneeFlexR'),
    maxKneeFlexR: maxOf('maxKneeFlexR'),
    maxInvertedKneeFlex: maxOf('maxInvertedKneeFlex'),
    maxInvertedKneeFlexFirstHalf: maxOf('maxInvertedKneeFlexFirstHalf'),
    maxInvertedKneeFlexWallHs: maxOf('maxInvertedKneeFlexWallHs'),
    minElbow: minOf('minElbow'),
    maxElbow: maxOf('maxElbow'),
    minElbowL: minOf('minElbowL'),
    maxElbowL: maxOf('maxElbowL'),
    minElbowR: minOf('minElbowR'),
    maxElbowR: maxOf('maxElbowR'),
    minOffArmElbowAtPeak: minOf('minOffArmElbowAtPeak'),
    minShoulderChirality: minOf('minShoulderChirality'),
    minHipChirality: minOf('minHipChirality'),
    minArmCrossDot: minOf('minArmCrossDot'),
    minLegCrossDot: minOf('minLegCrossDot'),
    minShoulderGap: minOf('minShoulderGap'),
    maxShoulderToWristL: maxOf('maxShoulderToWristL'),
    maxShoulderToWristR: maxOf('maxShoulderToWristR'),
    minPelvisX: minOf('minPelvisX'),
    maxPelvisX: maxOf('maxPelvisX'),
    minChestX: minOf('minChestX'),
    maxChestX: maxOf('maxChestX'),
    minWristX: minOf('minWristX'),
    maxWristX: maxOf('maxWristX'),
    minPelvisZ: minOf('minPelvisZ'),
    maxPelvisZ: maxOf('maxPelvisZ'),
    minChestZ: minOf('minChestZ'),
    maxChestZ: maxOf('maxChestZ'),
    minHeadZ: minOf('minHeadZ'),
    minCfZ: minOf('minCfZ'),
    maxCfZ: maxOf('maxCfZ'),
    minWristZ: minOf('minWristZ'),
    maxWristZ: maxOf('maxWristZ'),
    minWristZL: minOf('minWristZL'),
    maxWristZL: maxOf('maxWristZL'),
    minWristZR: minOf('minWristZR'),
    maxWristZR: maxOf('maxWristZR'),
    minWristY: minOf('minWristY'),
    maxWristY: maxOf('maxWristY'),
    minWristLY: minOf('minWristLY'),
    maxWristLY: maxOf('maxWristLY'),
    minWristRY: minOf('minWristRY'),
    maxWristRY: maxOf('maxWristRY'),
    minHandY: minOf('minHandY'),
    maxHandY: maxOf('maxHandY'),
    minFootY: minOf('minFootY'),
    maxFootY: maxOf('maxFootY'),
    minToeY: minOf('minToeY'),
    maxToeY: maxOf('maxToeY'),
    minFootX: minOf('minFootX'),
    maxFootX: maxOf('maxFootX'),
    minFootZ: minOf('minFootZ'),
    maxFootZ: maxOf('maxFootZ'),
    minHeadY: minOf('minHeadY'),
    minKneeY: minOf('minKneeY'),
    maxKneeY: maxOf('maxKneeY'),
    minPelvisY: minOf('minPelvisY'),
    maxPelvisY: maxOf('maxPelvisY'),
    minChestY: minOf('minChestY'),
    maxChestY: maxOf('maxChestY'),
    chestExcursion: maxOf('chestExcursion'),
    pelvisExcursion: maxOf('pelvisExcursion'),
    minShMinusElbY: minOf('minShMinusElbY'),
    maxX: maxOf('maxX'),
    minZ: minOf('minZ'),
    minPeakWristToToeDist: minOf('minPeakWristToToeDist'),
    openBookKneeDeltaZ: minOf('openBookKneeDeltaZ'),
    openBookAnkleDeltaZ: maxOf('openBookAnkleDeltaZ'),
    minAnkleDeg: minOf('minAnkleDeg'),
    maxAnkleSin: maxOf('maxAnkleSin'),
    maxElbowSinLat: maxOf('maxElbowSinLat'),
    maxElbowBendUp: maxOf('maxElbowBendUp'),
    minTorsoLen: minOf('minTorsoLen'),
    maxTorsoLen: maxOf('maxTorsoLen'),
    maxWristToPropDist: maxOf('maxWristToPropDist'),
    midWristZMin: minOf('midWristZMin'),
    midWristZMax: maxOf('midWristZMax'),
    minWristDistFromBar145: minOf('minWristDistFromBar145'),
    minWristDistFromDip100: minOf('minWristDistFromDip100'),
  };
}

export function inspectBoardProps(id) {
  const gl = createWebGLHarness({ reduce: true });
  const cleanup = mountDemo3D(gl.container, id);
  if (typeof cleanup !== 'function') {
    gl.cleanup();
    return null;
  }
  try {
    const draws = gl.draws;
    const slab = draws.find(
      (d) => d.mesh === 'box' && d.center[1] === 144 && d.radii[0] >= 35 && d.radii[0] <= 65,
    ) || null;
    const rail = draws.find(
      (d) => d.mesh === 'box' && d.center[1] === 137 && d.radii[0] >= 25 && d.radii[0] <= 55,
    ) || null;
    const holds = draws.filter(
      (d) =>
        d.mesh === 'box' &&
        d.center[1] >= 125 &&
        d.radii[0] < 25 &&
        (d.center[2] > 12 || (d.center[1] >= 150 && d.center[2] >= 9)),
    );
    const curlIndicators = draws.filter(
      (d) => d.mesh === 'sphere' && d.center[2] > 13.5 && d.center[1] > 125,
    );
    return {
      id,
      slab,
      slabFrontZ: slab ? slab.center[2] + slab.radii[2] : null,
      slabBackZ: slab ? slab.center[2] - slab.radii[2] : null,
      rail,
      railMaxZ: rail ? rail.center[2] + rail.radii[2] : null,
      holds,
      curlIndicators,
    };
  } finally {
    cleanup();
    gl.cleanup();
  }
}

function unpackBasis(rawBasis) {
  if (Array.isArray(rawBasis) && rawBasis.length === 3 && Array.isArray(rawBasis[0])) {
    return rawBasis;
  }
  if (Array.isArray(rawBasis) && rawBasis.length === 9) {
    return [rawBasis.slice(0, 3), rawBasis.slice(3, 6), rawBasis.slice(6, 9)];
  }
  return [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
}

function boxWorldHalfExtents(d) {
  const b = unpackBasis(d.basis);
  const [rx, ry, rz] = d.radii;
  return [
    Math.abs(b[0][0]) * rx + Math.abs(b[1][0]) * ry + Math.abs(b[2][0]) * rz,
    Math.abs(b[0][1]) * rx + Math.abs(b[1][1]) * ry + Math.abs(b[2][1]) * rz,
    Math.abs(b[0][2]) * rx + Math.abs(b[1][2]) * ry + Math.abs(b[2][2]) * rz,
  ];
}

export function inspectBoxProps(id) {
  const gl = createWebGLHarness({ reduce: true });
  const cleanup = mountDemo3D(gl.container, id);
  if (typeof cleanup !== 'function') {
    gl.cleanup();
    return null;
  }
  try {
    const boxes = gl.draws
      .filter((d) => {
        if (d.mesh !== 'box') return false;
        const [wx, wy, wz] = boxWorldHalfExtents(d);
        return (
          d.center[1] + wy > 0 &&
          d.center[1] < 80 &&
          wy >= 8 &&
          wy <= 30 &&
          Math.min(wx, wz) >= 10
        );
      })
      .map((d) => {
        const [wx, wy, wz] = boxWorldHalfExtents(d);
        const yMin = d.center[1] - wy;
        const yMax = d.center[1] + wy;
        const dimsU = [wx * 2, wy * 2, wz * 2].map((v) => Number(v.toFixed(2)));
        const dimsCm = dimsU.map((u) => Number((u / 0.8).toFixed(2)));
        return {
          center: d.center,
          radii: d.radii,
          basis: unpackBasis(d.basis),
          color: d.color,
          yMin,
          yMax,
          dimsU,
          dimsCm,
          heightU: dimsU[1],
          heightCm: dimsCm[1],
        };
      });
    const primaryBox = boxes[0] || null;
    return { id, boxes, primaryBox, allDraws: gl.draws };
  } finally {
    cleanup();
    gl.cleanup();
  }
}

export function measureApparatusClearance(id) {
  const raw = typeof id === 'string' && Object.hasOwn(MOTIONS_3D, id) ? MOTIONS_3D[id] : null;
  if (!raw || raw.fingers) return null;
  const hasAlt = Array.isArray(raw.alternate) && raw.alternate.length === raw.frames.length;
  const gl = createWebGLHarness({ reduce: !hasAlt });
  const cleanup = mountDemo3D(gl.container, id);
  if (typeof cleanup !== 'function') {
    gl.cleanup();
    return null;
  }
  try {
    let primaryDraws = [];
    let altDraws = [];
    if (hasAlt) {
      gl.tick(0);
      primaryDraws = gl.draws.splice(0);
      const targetMs = Math.ceil((raw.seconds + Math.min(0.25, raw.seconds * 0.5)) * 1000);
      for (let t = 80; t <= targetMs; t += 80) {
        gl.draws.length = 0;
        gl.tick(t);
        if (gl.draws.length > 0) altDraws = gl.draws.slice();
      }
    } else {
      primaryDraws = gl.draws.slice();
    }

    const filterPadBoxes = (draws) =>
      draws.filter(
        (d) =>
          d.mesh === 'box' &&
          d.center[1] > 20 &&
          d.center[1] < 80 &&
          d.radii[1] >= 2.5 &&
          d.radii[1] <= 5.0 &&
          d.radii[2] >= 10 &&
          d.color[0] < 0.25 &&
          d.color[1] < 0.35,
      );
    const filterStepBoxes = (draws) =>
      draws.filter((d) => {
        if (d.mesh !== 'box') return false;
        const [wx, wy, wz] = boxWorldHalfExtents(d);
        return (
          d.center[1] + wy > 0 &&
          d.center[1] < 80 &&
          wy >= 8 &&
          wy <= 30 &&
          Math.min(wx, wz) >= 10
        );
      });

    const primaryPads = filterPadBoxes(primaryDraws);
    const primaryStepBoxes = filterStepBoxes(primaryDraws);

    const buildSamples = (frames) => {
      const out = [];
      for (let i = 0; i < frames.length; i++) {
        out.push(frames[i].j);
        if (i < frames.length - 1) {
          const a = frames[i].j;
          const b = frames[i + 1].j;
          out.push(a.map((pt, idx) => rubricMix(pt, b[idx], 0.5)));
        }
      }
      return out;
    };

    const trackRuns = [[buildSamples(raw.frames), primaryDraws]];
    if (hasAlt) {
      trackRuns.push([buildSamples(raw.alternate), altDraws]);
    }

    const toPadLocal = (pt, box) => {
      const b = unpackBasis(box.basis);
      const d = rubricSub(pt, box.center);
      return [rubricDot(d, b[0]), rubricDot(d, b[1]), rubricDot(d, b[2])];
    };

    const padBasisFinite = primaryPads.every((p) =>
      unpackBasis(p.basis).flat().every(Number.isFinite),
    );

    let pelvisPadSamples = 0;
    let chestPadSamples = 0;
    let wristPadSamples = 0;
    let padSampleCount = 0;
    let minPelvisClearance = Infinity;
    let minChestClearance = Infinity;
    let minWristOverPad = Infinity;
    let maxWristOverPad = -Infinity;
    let maxPadSpineSlopeCos = -Infinity;

    let boxFootPadSamples = 0;
    let boxHandPadSamples = 0;
    let boxPelvisPadSamples = 0;
    let minBoxFootClearance = Infinity;
    let minBoxHandClearance = Infinity;
    let minBoxPelvisClearance = Infinity;
    let boxInteriorHits = 0;

    for (const [samples, draws] of trackRuns) {
      const padBoxes = filterPadBoxes(draws);
      const stepBoxes = filterStepBoxes(draws);

      for (const j of samples) {
        const spineDir = rubricUnit(rubricSub(j[15], j[14]));
        for (const pad of padBoxes) {
          padSampleCount += 1;
          const b = unpackBasis(pad.basis);
          maxPadSpineSlopeCos = Math.max(maxPadSpineSlopeCos, Math.abs(rubricDot(spineDir, b[0])));

          const pLoc = toPadLocal(j[14], pad);
          if (Math.abs(pLoc[0]) <= pad.radii[0] + 4 && Math.abs(pLoc[2]) <= pad.radii[2] + 4) {
            pelvisPadSamples += 1;
            minPelvisClearance = Math.min(minPelvisClearance, pLoc[1] - pad.radii[1]);
          }
          const cLoc = toPadLocal(j[15], pad);
          if (Math.abs(cLoc[0]) <= pad.radii[0] + 4 && Math.abs(cLoc[2]) <= pad.radii[2] + 4) {
            chestPadSamples += 1;
            minChestClearance = Math.min(minChestClearance, cLoc[1] - pad.radii[1]);
          }
          for (const wIdx of [2, 5]) {
            const wLoc = toPadLocal(j[wIdx], pad);
            if (Math.abs(wLoc[0]) <= pad.radii[0] + 4 && Math.abs(wLoc[2]) <= pad.radii[2] + 4) {
              wristPadSamples += 1;
              const cl = wLoc[1] - pad.radii[1];
              minWristOverPad = Math.min(minWristOverPad, cl);
              maxWristOverPad = Math.max(maxWristOverPad, cl);
            }
          }
        }

        for (const bx of stepBoxes) {
          for (let ji = 0; ji < j.length; ji++) {
            const bxLoc = toPadLocal(j[ji], bx);
            if (
              Math.abs(bxLoc[0]) < bx.radii[0] - 1.5 &&
              Math.abs(bxLoc[2]) < bx.radii[2] - 1.5 &&
              bxLoc[1] < bx.radii[1] - 1.5 &&
              bxLoc[1] > -bx.radii[1] + 1.5
            ) {
              boxInteriorHits += 1;
            }
          }
          const [wx, wy, wz] = boxWorldHalfExtents(bx);
          const boxTopY = bx.center[1] + wy;
          for (const fIdx of [8, 9, 12, 13]) {
            const pt = j[fIdx];
            if (Math.abs(pt[0] - bx.center[0]) <= wx + 4 && Math.abs(pt[2] - bx.center[2]) <= wz + 4) {
              boxFootPadSamples += 1;
              minBoxFootClearance = Math.min(minBoxFootClearance, pt[1] - boxTopY);
            }
          }
          for (const hIdx of [2, 5]) {
            const pt = j[hIdx];
            if (Math.abs(pt[0] - bx.center[0]) <= wx + 4 && Math.abs(pt[2] - bx.center[2]) <= wz + 4) {
              boxHandPadSamples += 1;
              minBoxHandClearance = Math.min(minBoxHandClearance, pt[1] - boxTopY);
            }
          }
          const pPt = j[14];
          if (Math.abs(pPt[0] - bx.center[0]) <= wx + 4 && Math.abs(pPt[2] - bx.center[2]) <= wz + 4) {
            boxPelvisPadSamples += 1;
            minBoxPelvisClearance = Math.min(minBoxPelvisClearance, pPt[1] - boxTopY);
          }
        }
      }
    }

    return {
      id,
      padCount: primaryPads.length,
      stepBoxCount: primaryStepBoxes.length,
      padBoxes: primaryPads.map((p) => ({
        center: p.center,
        radii: p.radii,
        basis: unpackBasis(p.basis),
      })),
      padBasisFinite,
      padSampleCount,
      pelvisPadSamples,
      chestPadSamples,
      wristPadSamples,
      minPelvisClearance,
      minChestClearance,
      minWristOverPad,
      maxWristOverPad,
      maxPadSpineSlopeCos,
      boxFootPadSamples,
      boxHandPadSamples,
      boxPelvisPadSamples,
      minBoxFootClearance,
      minBoxHandClearance,
      minBoxPelvisClearance,
      boxInteriorHits,
    };
  } finally {
    cleanup();
    gl.cleanup();
  }
}

let cachedGlbPromise = null;
function loadHumanRigGlb() {
  if (!cachedGlbPromise) {
    const glb = readFileSync(path.join(PROJECT_ROOT, 'assets', 'human_rig.glb'));
    const buf = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
    cachedGlbPromise = new GLTFLoader().parseAsync(buf, '');
  }
  return cachedGlbPromise;
}

export async function verifyMixamoRigCatalog(ids = loadMotionIds().ids) {
  const gltf = await loadHumanRigGlb();
  const root = cloneSkinned(gltf.scene);
  const rigData = captureMixamoRest(root);
  const { bones, fingerRest } = rigData;
  const S = 1 / 80;
  const q = new THREE.Quaternion();
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const v = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const barSet = new Set([
    'strict-pull-up',
    'scapular-pull-up',
    'recruitment-pull',
    'lock-off-pull-up',
    'frenchies',
    'hanging-knee-to-bar',
    'archer-pull-up',
    'explosive-pull-up',
    'chin-up',
    'alternating-one-arm-hang',
  ]);
  const padPen = (ux, uy, uz, pad) => {
    const dx = ux - pad.pos[0];
    const dy = uy - pad.pos[1];
    const dz = uz - pad.pos[2];
    const c = Math.cos(-(pad.rotZ || 0));
    const s = Math.sin(-(pad.rotZ || 0));
    const lx = dx * c - dy * s;
    const ly = dx * s + dy * c;
    if (Math.abs(lx) < pad.radii[0] && Math.abs(ly) < pad.radii[1] && Math.abs(dz) < pad.radii[2]) {
      return Math.min(pad.radii[0] - Math.abs(lx), pad.radii[1] - Math.abs(ly), pad.radii[2] - Math.abs(dz));
    }
    return 0;
  };

  const failures = [];
  for (const id of ids) {
    const mot = demoMotion3D(id);
    if (!mot) {
      failures.push(`${id}: demoMotion3D returned null`);
      continue;
    }
    const prof = getExerciseGripProfile(id, mot.still, null, false);
    if (!Array.isArray(prof.Left?.fingerCurl) || prof.Left.fingerCurl.length !== 4) {
      failures.push(`${id}: missing Left gripProfile`);
    }
    if (!Array.isArray(prof.Right?.fingerCurl) || prof.Right.fingerCurl.length !== 4) {
      failures.push(`${id}: missing Right gripProfile`);
    }
    if (mot.fingers) continue;

    const benchPads = getBenchPadSpecs(id);
    const halves = mot.alternate ? [0, 1] : [0];
    for (const half of halves) {
      for (let k = 0; k < 5; k++) {
        const alt = Boolean(half);
        const pose = mot.at(half * mot.seconds + (mot.seconds * k) / 4);
        poseMixamoHumanoid(root, rigData, pose, null, id, mot, alt);
        curlMixamoFingers(bones, fingerRest, mot.gripDetail, id, pose, null, alt);
        root.updateMatrixWorld(true);

        for (const side of ['Left', 'Right']) {
          bones[`mixamorig:${side}Arm`].getWorldQuaternion(q);
          const armY = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
          bones[`mixamorig:${side}ForeArm`].getWorldQuaternion(q);
          const foreY = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
          const armDot = armY.dot(foreY);
          if (armDot < 0.7) {
            failures.push(`${id} half=${half} k=${k} ${side} elbow twist armY.foreY=${armDot.toFixed(3)} < 0.7`);
          }

          bones[`mixamorig:${side}UpLeg`].getWorldQuaternion(q);
          const upX = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
          bones[`mixamorig:${side}Leg`].getWorldQuaternion(q);
          const legX = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
          const legY = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
          const legDot = upX.dot(legX);
          if (legDot < 0.7) {
            failures.push(`${id} half=${half} k=${k} ${side} knee twist upX.legX=${legDot.toFixed(3)} < 0.7`);
          }

          bones[`mixamorig:${side}Foot`].getWorldQuaternion(q);
          const footX = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
          const footZ = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
          const footDot = legX.dot(footX);
          const dorsumDot = footZ.dot(legY);
          if (!(footDot >= 0.4 || (id === 'wall-lat-stretch' && dorsumDot >= 0.35))) {
            failures.push(`${id} half=${half} k=${k} ${side} ankle twist legX.footX=${footDot.toFixed(3)} footZ.legY=${dorsumDot.toFixed(3)}`);
          }
        }

        const p = getExerciseGripProfile(id, pose, null, alt);
        for (const side of ['Left', 'Right']) {
          if (Math.max(...p[side].fingerCurl) > 0.45 && rigData.lastGrips?.[side]) {
            bones[`mixamorig:${side}HandMiddle1`].getWorldPosition(va);
            bones[`mixamorig:${side}HandMiddle4`].getWorldPosition(vb);
            const curlDot = vb.sub(va).dot(rigData.lastGrips[side].palmNormal);
            if (curlDot <= 0.015) {
              failures.push(`${id} half=${half} k=${k} ${side} finger not curled toward palm dot=${curlDot.toFixed(4)}`);
            }
          }
        }

        let maxBenchPen = 0;
        let maxBoardPen = 0;
        let maxBoxPen = 0;
        let minFloorY = Infinity;
        root.traverse((o) => {
          if (!o.isSkinnedMesh) return;
          o.skeleton.update();
          const pos = o.geometry.attributes.position;
          for (let i = 0; i < pos.count; i += 6) {
            v.fromBufferAttribute(pos, i);
            o.applyBoneTransform(i, v);
            v.applyMatrix4(o.matrixWorld);
            const ux = v.x / S;
            const uy = v.y / S;
            const uz = v.z / S;
            for (const pad of benchPads) maxBenchPen = Math.max(maxBenchPen, padPen(ux, uy, uz, pad));
            if (Object.hasOwn(BOARD_HOLD_SPECS, id)) {
              maxBoardPen = Math.max(maxBoardPen, padPen(ux, uy, uz, { pos: [0, 144, 9], radii: [49, 11, 5.2], rotZ: 0 }));
            }
            if (id === 'bulgarian-split-squat') {
              maxBoxPen = Math.max(maxBoxPen, padPen(ux, uy, uz, { pos: [-44, 14.5, 0], radii: [16, 14.5, 18], rotZ: 0 }));
            }
            if (id === 'copenhagen-plank') {
              const bx = pose[1][2][0] > 0 ? 66 : -66;
              maxBoxPen = Math.max(maxBoxPen, padPen(ux, uy, uz, { pos: [bx, 14.5, 0], radii: [16, 14.5, 18], rotZ: 0 }));
            }
            if ((mot.surface === 'floor' || mot.surface === 'none') && !benchPads.length) {
              minFloorY = Math.min(minFloorY, uy);
            }
          }
        });

        if (maxBenchPen > 1.0) failures.push(`${id} half=${half} k=${k} bench pad penetration ${maxBenchPen.toFixed(2)}u > 1.0u`);
        if (maxBoardPen > 1.0) failures.push(`${id} half=${half} k=${k} board slab penetration ${maxBoardPen.toFixed(2)}u > 1.0u`);
        if (maxBoxPen > 1.0) failures.push(`${id} half=${half} k=${k} step box penetration ${maxBoxPen.toFixed(2)}u > 1.0u`);
        const minAllowedY = id === 'l-sit-hold' ? -0.5 : -1.8;
        if (minFloorY < minAllowedY) failures.push(`${id} half=${half} k=${k} floor penetration minY=${minFloorY.toFixed(2)}u < ${minAllowedY}`);

        const gripR = rigData.lastGrips?.Right?.pos;
        const gripL = rigData.lastGrips?.Left?.pos;
        if (barSet.has(id) && gripR && gripL) {
          const checkBar = (gp) => Math.hypot(gp.y / S - 145, gp.z / S - 9);
          if (id === 'alternating-one-arm-hang') {
            const activeGp = pose[0][2][1] > 120 ? gripR : gripL;
            if (checkBar(activeGp) > 4.5) failures.push(`${id} half=${half} k=${k} active grip missed y=145 bar`);
          } else if (checkBar(gripR) > 4.5 || checkBar(gripL) > 4.5) {
            failures.push(`${id} half=${half} k=${k} grip missed y=145 bar`);
          }
        } else if (id === 'bar-dip' && gripR && gripL) {
          if (Math.hypot(gripR.x / S + 22, gripR.y / S - 100) > 4.5 || Math.hypot(gripL.x / S - 22, gripL.y / S - 100) > 4.5) {
            failures.push(`${id} half=${half} k=${k} grip missed x=±22,y=100 parallel dip bars`);
          }
        } else if (Object.hasOwn(BOARD_HOLD_SPECS, id) && gripR && gripL) {
          const rawHolds = BOARD_HOLD_SPECS[id];
          const holds = alt && id === 'bm-offset-hang'
            ? rawHolds.map(([hx, ...rest]) => [-hx, ...rest])
            : rawHolds;
          const activeSides = id === 'bm-one-arm-hang'
            ? [pose[0][2][1] >= pose[2][2][1] ? ['Right', gripR] : ['Left', gripL]]
            : [['Right', gripR], ['Left', gripL]];
          for (const [side, gp] of activeSides) {
            bones[`mixamorig:${side}HandMiddle4`].getWorldPosition(tip);
            const tx = tip.x / S;
            const ty = tip.y / S;
            const tz = tip.z / S;
            const minTipDist = Math.min(...holds.map(([hx, hy, hz, rx, ry, rz]) => {
              const dx = Math.max(0, Math.abs(tx - hx) - rx);
              const dy = Math.max(0, Math.abs(ty - hy) - ry);
              const dz = Math.max(0, Math.abs(tz - hz) - rz);
              return Math.hypot(dx, dy, dz);
            }));
            if (minTipDist > 3.5) failures.push(`${id} half=${half} k=${k} ${side} fingertip dist=${minTipDist.toFixed(2)}u > 3.5u`);
            if (gp.z / S < 14.2) failures.push(`${id} half=${half} k=${k} ${side} MCP behind board z=${(gp.z / S).toFixed(2)}`);
          }
        }
      }
    }
  }
  return { checked: ids.length, failures };
}

export function findBoxSetupForExercise(targetId) {
  for (const plan of ['run', 'cali', 'climb']) {
    for (const variant of ['conditioning', 'variety', 'classic']) {
      for (const effort of ['hard', 'standard', 'easy', 'advanced']) {
        for (const minutes of [45, 60, 30]) {
          const blocks = buildSession(plan, minutes, ['box'], 'steps', variant, effort);
          for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
            if (blocks[bIdx].exercises.some((ex) => ex.id === targetId)) {
              return { plan, minutes, sessionVariant: variant, effort, bIdx };
            }
          }
        }
      }
    }
  }
  return null;
}
