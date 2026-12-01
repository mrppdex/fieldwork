import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

import { TIMER_RING_RADIUS, mesocycleWaveSVG, timerRingSVG } from './icons.mjs';
import { buildSession } from './engine.mjs';
import { generateMesocycle } from './adaptive.mjs';

const ROOT = path.dirname(new URL(import.meta.url).pathname);

function readText(rel) {
  return readFileSync(path.join(ROOT, rel), 'utf8');
}

function parseServeMetadata() {
  const src = readText('serve.mjs');
  const mimeMatch = src.match(/const\s+mime\s*=\s*\{([\s\S]*?)\};/);
  assert.ok(mimeMatch, 'serve.mjs must define mime map');
  const mime = {};
  for (const [, ext, type] of mimeMatch[1].matchAll(/["'](\.[^"']+)["']\s*:\s*["']([^"']+)["']/g)) {
    mime[ext] = type;
  }

  const filesMatch = src.match(/const\s+files\s*=\s*new\s+Set\(\[([\s\S]*?)\]\);/);
  assert.ok(filesMatch, 'serve.mjs must define files Set');
  const files = vm.runInNewContext(`new Set([${filesMatch[1]}])`);
  return { mime, files, src };
}

function parseSwMetadata() {
  const src = readText('sw.js');
  const verMatch = src.match(/CACHE\s*=\s*PREFIX\s*\+\s*["']([^"']+)["']/);
  assert.ok(verMatch, 'sw.js must define CACHE = PREFIX + "..."');
  const shellMatch = src.match(/const\s+shell\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(shellMatch, 'sw.js must define shell array');
  const shell = vm.runInNewContext(`[${shellMatch[1]}]`);
  return { cacheVersion: verMatch[1], shell, src };
}

function collectRuntimeGraph() {
  const seen = new Set(['index.html', 'manifest.webmanifest', 'icon.svg', 'styles.css', 'app.mjs']);
  const manifest = JSON.parse(readText('manifest.webmanifest'));
  for (const ic of manifest.icons || []) seen.add(ic.src);

  const visitedMods = new Set();
  const walkModule = (rel) => {
    if (visitedMods.has(rel)) return;
    visitedMods.add(rel);
    seen.add(rel);
    const code = readText(rel);
    for (const [, spec] of code.matchAll(/(?:import|export)\s+[\s\S]*?from\s+["'](\.[^"']+)["']/g)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      walkModule(target);
    }
    for (const [, asset] of code.matchAll(/["'](art\/[^"']+)["']/g)) {
      seen.add(asset);
    }
  };
  walkModule('app.mjs');
  for (const id of ['climb', 'run', 'cali', 'hands', 'fingers']) {
    seen.add(`art/${id}.svg`);
  }
  return seen;
}

function createSwHarness({ initialCaches = {}, fetchImpl } = {}) {
  const swSrc = readText('sw.js');
  const cacheStore = new Map();
  for (const [k, entries] of Object.entries(initialCaches)) {
    cacheStore.set(k, new Map(Object.entries(entries)));
  }

  class MockRequest {
    constructor(input, init = {}) {
      this.url = typeof input === 'string' ? input : input.href || input.url;
      this.method = init.method || 'GET';
      this.cache = init.cache || 'default';
    }
  }

  const normalizeKey = (req, opts = {}) => {
    const u = new URL(typeof req === 'string' ? req : req.url, 'http://127.0.0.1:5173/');
    if (opts.ignoreSearch) u.search = '';
    return u.href;
  };

  const cachesMock = {
    async open(name) {
      if (!cacheStore.has(name)) cacheStore.set(name, new Map());
      const bucket = cacheStore.get(name);
      return {
        async addAll(requests) {
          for (const r of requests) {
            const req = typeof r === 'string' ? new MockRequest(r) : r;
            const res = await (fetchImpl ? fetchImpl(req) : Promise.resolve({ ok: true, status: 200, url: req.url }));
            if (!res || !res.ok) throw new Error(`Precache failed for ${req.url}`);
            bucket.set(normalizeKey(req), res);
          }
        },
        async match(req, opts = {}) {
          const target = normalizeKey(req, opts);
          if (bucket.has(target)) return bucket.get(target);
          if (opts.ignoreSearch) {
            for (const [k, v] of bucket.entries()) {
              if (normalizeKey(k, { ignoreSearch: true }) === target) return v;
            }
          }
          return undefined;
        },
      };
    },
    async keys() {
      return [...cacheStore.keys()];
    },
    async delete(name) {
      return cacheStore.delete(name);
    },
  };

  const listeners = new Map();
  const context = vm.createContext({
    self: {
      registration: { scope: 'http://127.0.0.1:5173/' },
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
    },
    caches: cachesMock,
    Request: MockRequest,
    URL,
    fetch: fetchImpl || (async (req) => ({ ok: true, status: 200, url: req.url })),
  });
  vm.runInContext(swSrc, context, { filename: 'sw.js' });

  return {
    cacheStore,
    async dispatch(type, ev = {}) {
      const waits = [];
      let responsePromise = null;
      for (const fn of listeners.get(type) || []) {
        fn({
          ...ev,
          waitUntil: (p) => waits.push(p),
          respondWith: (p) => {
            responsePromise = p;
          },
        });
      }
      await Promise.all(waits);
      return responsePromise ? await responsePromise : null;
    },
    MockRequest,
  };
}

// Lightweight DOM + Timer + Web Audio harness for testing app.mjs directly without network/browser
function parseAttributes(raw) {
  const attrs = new Map();
  for (const m of raw.matchAll(/([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const name = m[1];
    const val = m[2] ?? m[3] ?? m[4] ?? '';
    attrs.set(name, val);
  }
  return attrs;
}

function createMiniDom() {
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const decode = (s) =>
    String(s)
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&amp;', '&');

  class Node {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.parentNode = null;
      this.childNodes = [];
    }
    appendChild(child) {
      if (child.parentNode) {
        const idx = child.parentNode.childNodes.indexOf(child);
        if (idx >= 0) child.parentNode.childNodes.splice(idx, 1);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      if (idx >= 0) this.parentNode.childNodes.splice(idx, 1);
      this.parentNode = null;
    }
    before(node) {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      node.parentNode = this.parentNode;
      this.parentNode.childNodes.splice(idx, 0, node);
    }
  }

  class Text extends Node {
    constructor(v) {
      super(3);
      this._text = String(v ?? '');
    }
    get textContent() {
      return this._text;
    }
    set textContent(v) {
      this._text = String(v ?? '');
    }
  }

  class Element extends Node {
    constructor(tagName, ownerDocument) {
      super(1);
      this.tagName = tagName.toUpperCase();
      this.ownerDocument = ownerDocument;
      this.attrs = new Map();
      this.listeners = new Map();
      this.style = {};
      this.value = '';
      this.checked = false;
      this.open = false;
      this.hidden = false;
      this.scrollTop = 0;
      this.dataset = new Proxy(
        {},
        {
          get: (_, prop) => {
            const attr = 'data-' + String(prop).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
            return this.attrs.has(attr) ? this.attrs.get(attr) : undefined;
          },
          set: (_, prop, val) => {
            const attr = 'data-' + String(prop).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
            this.attrs.set(attr, String(val));
            return true;
          },
          deleteProperty: (_, prop) => {
            const attr = 'data-' + String(prop).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
            this.attrs.delete(attr);
            return true;
          },
        },
      );
      this.classList = {
        contains: (c) => (this.attrs.get('class') || '').split(/\s+/).includes(c),
        add: (...cs) => {
          const cur = new Set((this.attrs.get('class') || '').split(/\s+/).filter(Boolean));
          for (const c of cs) cur.add(c);
          this.attrs.set('class', [...cur].join(' '));
        },
      };
    }
    get id() {
      return this.attrs.get('id') || '';
    }
    set id(v) {
      this.attrs.set('id', String(v));
    }
    get className() {
      return this.attrs.get('class') || '';
    }
    set className(v) {
      this.attrs.set('class', String(v));
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
      if (k === 'value') this.value = String(v);
      if (k === 'open') this.open = true;
      if (k === 'hidden') this.hidden = true;
    }
    removeAttribute(k) {
      this.attrs.delete(k);
      if (k === 'open') this.open = false;
      if (k === 'hidden') this.hidden = false;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    get textContent() {
      return this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this.childNodes = [];
      if (v !== '' && v != null) this.appendChild(new Text(v));
    }
    get innerHTML() {
      return this.childNodes
        .map((c) => {
          if (c.nodeType === 3) return c._text;
          const attrStr = [...c.attrs.entries()].map(([k, v]) => (v === '' ? k : `${k}="${v}"`)).join(' ');
          const tag = c.tagName.toLowerCase();
          return VOID.has(tag) ? `<${tag}${attrStr ? ' ' + attrStr : ''} />` : `<${tag}${attrStr ? ' ' + attrStr : ''}>${c.innerHTML}</${tag}>`;
        })
        .join('');
    }
    set innerHTML(html) {
      this.childNodes = [];
      const stack = [this];
      const tokRe = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)(\s+[^<>]*?)?\s*(\/?)>/g;
      let last = 0;
      for (const m of String(html).matchAll(tokRe)) {
        if (m.index > last) stack.at(-1).appendChild(new Text(decode(html.slice(last, m.index))));
        last = m.index + m[0].length;
        if (m[0].startsWith('<!--')) continue;
        if (m[1]) {
          const closeTag = m[1].toUpperCase();
          while (stack.length > 1) {
            const top = stack.pop();
            if (top.tagName === closeTag) break;
          }
          continue;
        }
        const tag = m[2].toLowerCase();
        const el = new Element(tag, this.ownerDocument);
        if (m[3]) {
          for (const [k, v] of parseAttributes(m[3])) {
            el.setAttribute(k, decode(v));
            if (k === 'checked') el.checked = true;
          }
        }
        stack.at(-1).appendChild(el);
        if (!m[4] && !VOID.has(tag)) stack.push(el);
      }
      if (last < String(html).length) stack.at(-1).appendChild(new Text(decode(html.slice(last))));
    }
    insertAdjacentHTML(pos, html) {
      if (pos === 'afterbegin') {
        const tmp = new Element('div', this.ownerDocument);
        tmp.innerHTML = html;
        for (let i = tmp.childNodes.length - 1; i >= 0; i--) {
          const n = tmp.childNodes[i];
          n.parentNode = this;
          this.childNodes.unshift(n);
        }
      }
    }
    matches(selectorList) {
      return selectorList.split(',').some((sel) => {
        let s = sel.trim();
        if (!s) return false;
        const tagM = s.match(/^([a-zA-Z][\w-]*)/);
        if (tagM) {
          if (this.tagName !== tagM[1].toUpperCase()) return false;
          s = s.slice(tagM[0].length);
        }
        for (const idM of s.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
          if (this.id !== idM[1]) return false;
        }
        for (const clsM of s.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
          if (!this.classList.contains(clsM[1])) return false;
        }
        for (const attrM of s.matchAll(/\[([^\]=^$*]+)(?:([*^$]?=)["']?([^"'\]]*)["']?)?\]/g)) {
          const [, k, op, val] = attrM;
          if (!this.attrs.has(k)) return false;
          const got = this.attrs.get(k);
          if (op === '=' && got !== val) return false;
          if (op === '^=' && !got.startsWith(val)) return false;
          if (op === '$=' && !got.endsWith(val)) return false;
          if (op === '*=' && !got.includes(val)) return false;
        }
        return true;
      });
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
      const out = [];
      const parts = selector.trim().split(/\s+/);
      const walk = (node) => {
        for (const ch of node.childNodes) {
          if (ch.nodeType === 1) {
            if (parts.length === 1) {
              if (ch.matches(parts[0])) out.push(ch);
            } else if (ch.matches(parts.at(-1))) {
              let p = ch.parentNode;
              let idx = parts.length - 2;
              while (p && p.nodeType === 1 && idx >= 0) {
                if (p.matches(parts[idx])) idx -= 1;
                p = p.parentNode;
              }
              if (idx < 0) out.push(ch);
            }
            walk(ch);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(ev) {
      ev.target ||= this;
      ev.preventDefault ||= () => {};
      let cur = this;
      while (cur) {
        for (const fn of cur.listeners?.get(ev.type) || []) fn(ev);
        cur = cur.parentNode;
      }
    }
    click() {
      this.dispatchEvent({ type: 'click', target: this });
    }
    focus() {}
    scrollIntoView() {}
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 200, height: 100 };
    }
    showModal() {
      this.open = true;
      this.setAttribute('open', '');
    }
    close() {
      this.open = false;
      this.removeAttribute('open');
      this.dispatchEvent({ type: 'close', target: this });
    }
  }

  const doc = new Element('document', null);
  doc.documentElement = new Element('html', doc);
  doc.body = new Element('body', doc);
  doc.appendChild(doc.documentElement);
  doc.documentElement.appendChild(doc.body);
  doc.createElement = (tag) => new Element(tag, doc);
  doc.body.innerHTML = `
    <header class="header">
      <a id="header-phase"><span class="pill-label"></span></a>
      <button id="header-readiness"><span class="pill-score"></span></button>
      <button id="header-coach-status" data-action="open-coach-settings"><span class="pill-label"></span></button>
      <button data-action="open-profile"></button>
      <button data-action="toggle-theme"></button>
      <button data-action="open-cmdk"></button>
    </header>
    <main id="main"></main>
    <nav class="command-dock">
      <a href="#today" data-nav="today"></a>
      <a href="#progress" data-nav="progress"></a>
      <a href="#library" data-nav="library"></a>
    </nav>
    <dialog id="player"></dialog>
    <dialog id="viewer"></dialog>
    <dialog id="cmdk"></dialog>
    <dialog id="coach-settings"></dialog>
    <div id="notice"></div>
  `;
  return doc;
}

let harnessSeq = 0;
async function bootAppHarness({ hash = '#today', setup = null, adaptiveState = null, checkinState = null, withEquipPrompt = false, wakeLock = undefined } = {}) {
  const doc = createMiniDom();
  doc.visibilityState = 'visible';
  if (withEquipPrompt) {
    const ep = doc.createElement('dialog');
    ep.setAttribute('id', 'equip-prompt');
    doc.body.appendChild(ep);
  }
  const store = new Map();
  if (setup) store.set('fieldwork.setup', JSON.stringify(setup));
  if (adaptiveState) store.set('fieldwork.adaptive.v2', typeof adaptiveState === 'string' ? adaptiveState : JSON.stringify(adaptiveState));
  if (checkinState) store.set('fieldwork.checkin', typeof checkinState === 'string' ? checkinState : JSON.stringify(checkinState));
  const audioEvents = [];
  let fakeNow = 1000;
  let nextTimerId = 1;
  const intervals = new Map();
  const timeouts = new Map();
  const winListeners = new Map();

  const saved = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    localStorage: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'),
    location: Object.getOwnPropertyDescriptor(globalThis, 'location'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    matchMedia: Object.getOwnPropertyDescriptor(globalThis, 'matchMedia'),
    performance: Object.getOwnPropertyDescriptor(globalThis, 'performance'),
    setInterval: Object.getOwnPropertyDescriptor(globalThis, 'setInterval'),
    clearInterval: Object.getOwnPropertyDescriptor(globalThis, 'clearInterval'),
    setTimeout: Object.getOwnPropertyDescriptor(globalThis, 'setTimeout'),
    clearTimeout: Object.getOwnPropertyDescriptor(globalThis, 'clearTimeout'),
    scrollTo: Object.getOwnPropertyDescriptor(globalThis, 'scrollTo'),
  };
  const setGlobal = (k, value) => {
    Object.defineProperty(globalThis, k, { value, writable: true, configurable: true });
  };

  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 0;
      this.destination = {};
    }
    resume() {}
    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: { setValueAtTime: (freq, at) => { osc._freq = freq; osc._at = at; } },
        connect() {},
        start() {
          audioEvents.push({ freq: osc._freq, at: osc._at });
        },
        stop() {},
      };
      return osc;
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
      };
    }
  }

  const fakeLocation = { hash };
  const fakeWin = {
    location: fakeLocation,
    AudioContext: FakeAudioContext,
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
  };

  setGlobal('window', fakeWin);
  setGlobal('document', doc);
  setGlobal('location', fakeLocation);
  setGlobal('localStorage', {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  });
  setGlobal('navigator', {
    serviceWorker: { register: async () => ({}) },
    locks: { request: async (_n, fn) => fn() },
    ...(wakeLock ? { wakeLock } : {}),
  });
  setGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  setGlobal('performance', { now: () => fakeNow });
  setGlobal('scrollTo', () => {});
  setGlobal('setInterval', (fn, ms) => {
    const id = nextTimerId++;
    intervals.set(id, { fn, ms: Math.max(10, Number(ms) || 100), next: fakeNow + Math.max(10, Number(ms) || 100) });
    return id;
  });
  setGlobal('clearInterval', (id) => intervals.delete(id));
  setGlobal('setTimeout', (fn, ms) => {
    const id = nextTimerId++;
    timeouts.set(id, { fn, at: fakeNow + Math.max(0, Number(ms) || 0) });
    return id;
  });
  setGlobal('clearTimeout', (id) => timeouts.delete(id));

  harnessSeq += 1;
  const appMod = await import(`${pathToFileURL(path.join(ROOT, 'app.mjs')).href}?pwaTest=${harnessSeq}`);

  const main = doc.querySelector('#main');
  const playerDialog = doc.querySelector('#player');
  const viewerDialog = doc.querySelector('#viewer');
  const cmdkDialog = doc.querySelector('#cmdk');

  return {
    doc,
    main,
    playerDialog,
    viewerDialog,
    cmdkDialog,
    activeTimers: intervals,
    store,
    audioEvents,
    appMod,
    dispatchWindowKey(key, code = key, opts = {}) {
      const ev = { key, code, target: doc.body, preventDefault() {}, ...opts };
      for (const fn of winListeners.get('keydown') || []) fn(ev);
    },
    advanceMs(ms) {
      const target = fakeNow + ms;
      while (true) {
        let soonest = Infinity;
        for (const t of intervals.values()) if (t.next < soonest) soonest = t.next;
        for (const t of timeouts.values()) if (t.at < soonest) soonest = t.at;
        if (soonest > target) break;
        fakeNow = soonest;
        for (const [id, t] of [...timeouts.entries()]) {
          if (t.at <= fakeNow) {
            timeouts.delete(id);
            t.fn();
          }
        }
        for (const t of [...intervals.values()]) {
          if (t.next <= fakeNow) {
            t.next = fakeNow + t.ms;
            t.fn();
          }
        }
      }
      fakeNow = target;
    },
    setHash(nextHash) {
      fakeLocation.hash = nextHash;
      for (const fn of winListeners.get('hashchange') || []) fn({ type: 'hashchange' });
    },
    setVisibility(state) {
      doc.visibilityState = state;
      doc.dispatchEvent({ type: 'visibilitychange', target: doc });
    },
    cleanup() {
      intervals.clear();
      timeouts.clear();
      for (const [k, desc] of Object.entries(saved)) {
        if (!desc) delete globalThis[k];
        else Object.defineProperty(globalThis, k, desc);
      }
    },
  };
}

describe('Zero-Dependency Offline PWA & Action Mode Integration (M3)', () => {
  it('enforces zero external npm dependencies and no-build-step scripts in package.json', () => {
    const pkg = JSON.parse(readText('package.json'));
    assert.equal(pkg.type, 'module');
    assert.equal(pkg.scripts?.start, 'node serve.mjs');
    assert.equal(pkg.scripts?.test, 'node --test *.test.mjs');
    assert.equal(Object.keys(pkg.dependencies || {}).length, 0);
    assert.equal(Object.keys(pkg.devDependencies || {}).length, 0);
  });

  it('validates index.html shell and manifest.webmanifest icons on disk with zero external CDNs', () => {
    const html = readText('index.html');
    assert.doesNotMatch(html, /https?:\/\//i);
    assert.match(html, /<link\s+rel="manifest"\s+href="manifest\.webmanifest"/);
    assert.match(html, /<script\s+type="module"\s+src="app\.mjs"/);
    for (const id of ['main', 'player', 'viewer', 'cmdk', 'notice']) {
      assert.match(html, new RegExp(`id="${id}"`));
    }

    const manifest = JSON.parse(readText('manifest.webmanifest'));
    assert.equal(manifest.start_url, './');
    assert.equal(manifest.scope, './');
    assert.equal(manifest.display, 'standalone');
    for (const ic of manifest.icons) {
      assert.equal(existsSync(path.join(ROOT, ic.src)), true, `missing icon ${ic.src}`);
    }
    assert.ok(manifest.icons.some((i) => i.sizes === '192x192'));
    assert.ok(manifest.icons.some((i) => i.sizes === '512x512'));
  });

  it('keeps runtime import/asset graph, serve.mjs allowlist, and sw.js shell in 100% parity (including motions3d.mjs)', () => {
    const runtimeAssets = collectRuntimeGraph();
    const serveCfg = parseServeMetadata();
    const swCfg = parseSwMetadata();
    const swSet = new Set(swCfg.shell.map((p) => (p === './' ? 'index.html' : p)));

    for (const asset of runtimeAssets) {
      assert.ok(serveCfg.files.has(asset), `serve.mjs missing runtime asset: ${asset}`);
      const ext = path.extname(asset);
      assert.ok(serveCfg.mime[ext], `serve.mjs missing MIME type for ${ext}`);
      assert.ok(swSet.has(asset), `sw.js shell missing runtime asset: ${asset}`);
      assert.equal(existsSync(path.join(ROOT, asset)), true, `runtime asset missing on disk: ${asset}`);
    }

    assert.ok(serveCfg.files.has('motions3d.mjs'));
    assert.ok(swSet.has('motions3d.mjs'));
    assert.ok(serveCfg.files.has('sw.js'));

    for (const entry of [...serveCfg.files, ...swSet]) {
      assert.equal(entry.startsWith('tools/'), false, `dev tool leaked: ${entry}`);
      assert.equal(entry.startsWith('tests/'), false, `test file leaked: ${entry}`);
      assert.equal(entry.endsWith('.test.mjs'), false, `unit test leaked: ${entry}`);
      assert.notEqual(entry, 'package.json');
      assert.equal(existsSync(path.join(ROOT, entry)), true, `listed asset missing on disk: ${entry}`);
    }
  });

  it('bumps sw.js CACHE version, precaches shell offline, prunes stale caches, and ignores non-GET', async () => {
    const swCfg = parseSwMetadata();
    assert.ok(Number(swCfg.cacheVersion) >= 17, `expected CACHE >= 17, got ${swCfg.cacheVersion}`);

    let offline = false;
    const sw = createSwHarness({
      initialCaches: {
        'fieldwork:http://127.0.0.1:5173/:16': { 'http://127.0.0.1:5173/index.html': { ok: true, status: 200 } },
        'unrelated:v1': { 'http://127.0.0.1:5173/keep.js': { ok: true, status: 200 } },
      },
      fetchImpl: async (req) => {
        if (offline) throw new TypeError('Offline');
        return { ok: true, status: 200, url: req.url };
      },
    });

    await sw.dispatch('install');
    const activeName = `fieldwork:http://127.0.0.1:5173/:${swCfg.cacheVersion}`;
    assert.equal(sw.cacheStore.get(activeName)?.size, swCfg.shell.length);

    await sw.dispatch('activate');
    assert.equal(sw.cacheStore.has('fieldwork:http://127.0.0.1:5173/:16'), false);
    assert.equal(sw.cacheStore.has('unrelated:v1'), true);

    offline = true;
    const cachedMotions = await sw.dispatch('fetch', {
      request: new sw.MockRequest('http://127.0.0.1:5173/motions3d.mjs?v=17'),
    });
    assert.equal(cachedMotions?.status, 200);

    const postResp = await sw.dispatch('fetch', {
      request: new sw.MockRequest('http://127.0.0.1:5173/index.html', { method: 'POST' }),
    });
    assert.equal(postResp, null);
  });

  it('exports TIMER_RING_RADIUS = 84 and synchronizes updateTimerUI() stroke-dashoffset & .timer-controls without rebuilding #player-3d', async () => {
    assert.equal(TIMER_RING_RADIUS, 84);
    assert.match(timerRingSVG(1, 'work'), /stroke-dasharray="527\.79"/);

    const app = await bootAppHarness({ hash: '#today' });
    try {
      app.main.querySelector('[data-action="start"]').click();
      const stageBefore = app.playerDialog.querySelector('#player-3d');
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.ok(app.playerDialog.querySelector('[data-action="skip-prep"]'));

      app.advanceMs(3100);
      assert.equal(app.playerDialog.dataset.phase, 'work');
      assert.strictEqual(app.playerDialog.querySelector('#player-3d'), stageBefore, '#player-3d must not be rebuilt on prep->work');
      assert.ok(app.playerDialog.querySelector('[data-action="start-rest"]'), 'start-rest must render after prep expires');

      const arc = app.playerDialog.querySelector('.timer-arc');
      const dash = Number(arc.getAttribute('stroke-dasharray'));
      const [mm, ss] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      const totalSec = mm * 60 + ss;
      app.advanceMs(Math.floor(totalSec / 2) * 1000);
      const [rm, rs] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      const remSec = rm * 60 + rs;
      const expectedOffset = dash * (1 - remSec / totalSec);
      const actualOffset = Number(arc.getAttribute('stroke-dashoffset'));
      assert.ok(Math.abs(actualOffset - expectedOffset) <= 1.5);
    } finally {
      app.cleanup();
    }
  });

  it('executes 7:3 repeater and EMOM intra-set sub-phases with audio cues, plus M1 UI surface integration', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'fingers',
        minutes: 45,
        gear: ['bm2000', 'pinch'],
        fingerWorkout: 'f',
        climbingGrade: '7b',
        bodyweightKg: 68,
      },
    });
    try {
      assert.ok(app.main.querySelector('[data-finger-workout="f"]'));
      assert.match(app.main.textContent, /BW 68 kg/);
      assert.match(app.main.textContent, /Sweat \d+\/100/);
      app.main.querySelector('[data-finger-workout="a"]').click();
      app.main.querySelector('[data-station="7"]')?.click();
      assert.match(app.main.textContent, /\+\d+% BW/);

      // Switch to Workout D (7:3 repeaters) and run Action Mode repeater check
      app.main.querySelector('[data-finger-workout="d"]').click();
      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="skip-prep"]').click();

      let reachedRepeater = false;
      for (let i = 0; i < 16; i++) {
        if (/7\s*s\s*on\s*\/\s*3\s*s\s*off/i.test(app.playerDialog.textContent)) {
          if (app.playerDialog.dataset.phase === 'ready') {
            app.playerDialog.querySelector('[data-action="start-station"]').click();
          }
          reachedRepeater = true;
          break;
        }
        if (app.playerDialog.dataset.phase === 'ready') {
          app.playerDialog.querySelector('[data-action="start-station"]').click();
        }
        app.advanceMs(250_000);
        if (app.playerDialog.dataset.phase !== 'ready') {
          app.playerDialog.querySelector('[data-action="player-next"]')?.click();
        }
      }
      assert.equal(reachedRepeater, true);

      const hud = app.playerDialog.querySelector('#player-interval-hud');
      assert.ok(hud);
      assert.equal(hud.dataset.subphase, 'work');
      assert.doesNotMatch(hud.textContent, /\b(off|rest|recover)\b/i);

      const audioCount0 = app.audioEvents.length;
      app.advanceMs(7200);
      assert.equal(hud.dataset.subphase, 'rest');
      assert.match(hud.textContent, /\bOFF\b/);

      app.advanceMs(3200);
      assert.equal(hud.dataset.subphase, 'work');
      assert.match(hud.textContent, /Rep 2\/6/);
      assert.ok(app.audioEvents.length > audioCount0);

      // Verify live swap inside #player updates full prescription & intervals via adaptive engine
      app.playerDialog.querySelector('[data-action="player-swap"]').click();
      const swapBtn = app.viewerDialog.querySelector('[data-apply-swap]');
      assert.ok(swapBtn, 'swap modal must offer at least one alternative');
      const [, swapTargetId] = swapBtn.dataset.applySwap.split(':');
      swapBtn.click();
      assert.equal(app.viewerDialog.open, false);
      assert.ok(app.playerDialog.querySelector('#player-title').textContent.length > 0);
      assert.notEqual(swapTargetId, '');

      // Verify #library and #progress rendering
      app.playerDialog.querySelector('[data-action="player-close"]').click();
      app.playerDialog.querySelector('[data-action="player-leave"]').click();
      app.setHash('#library');
      assert.match(app.main.innerHTML, /exercise-card/);
      app.main.querySelector('[data-exercise-id="bm-density-hang"]')?.click();
      assert.match(app.viewerDialog.textContent, /board hold & grip posture/i);
      app.viewerDialog.close();

      app.setHash('#program');
      assert.match(app.main.textContent, /BW 68 kg/);

      app.setHash('#progress');
      assert.match(app.main.textContent, /Sweat & Conditioning Demand/);
    } finally {
      app.cleanup();
    }

    // Verify conditioning EMOM sub-phase & debrief benchmark PR persistence
    const condSession = buildSession('cali', 35, ['bar', 'band'], 'floor', 'conditioning', 'hard')[1];
    const emomStation = condSession.exercises.find((e) => e.intervals?.mode === 'emom');
    assert.ok(emomStation);

    const condApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['bar', 'band'],
        sessionVariant: 'conditioning',
        effort: 'hard',
      },
    });
    try {
      condApp.main.querySelector('[data-action="start"]').click();
      condApp.playerDialog.querySelector('[data-action="skip-prep"]').click();
      while (!/Block 02/i.test(condApp.playerDialog.querySelector('.player-top .micro')?.textContent || '')) {
        condApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      const hud = condApp.playerDialog.querySelector('#player-interval-hud');
      assert.equal(hud.dataset.subphase, 'work');
      condApp.advanceMs((emomStation.intervals.workSec + 0.5) * 1000);
      assert.equal(hud.dataset.subphase, 'rest');
      assert.match(hud.textContent, /\bREST\b/);

      while (!condApp.playerDialog.querySelector('[data-action="save-debrief"]')) {
        condApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.ok(condApp.playerDialog.querySelector('#debrief-rounds'));
      assert.ok(condApp.playerDialog.querySelector('#debrief-finish-sec'));
      condApp.playerDialog.querySelector('[data-action="save-debrief"]').click();
      await Promise.resolve();
      await Promise.resolve();

      const savedAdaptive = JSON.parse(condApp.store.get('fieldwork.adaptive.v2'));
      assert.equal(savedAdaptive.sessions.length, 1);
      assert.ok(savedAdaptive.sessions[0].benchmarkName);
      assert.ok(savedAdaptive.sessions[0].roundsCompleted >= 1);
    } finally {
      condApp.cleanup();
    }
  });

  it('syncs multi-round circuit live swaps across Round 1..N and deduplicates grip swaps cleanly', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['bar', 'band'],
        sessionVariant: 'conditioning',
        effort: 'standard',
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="skip-prep"]').click();

      while (!/Block 02/i.test(app.playerDialog.querySelector('.player-top .micro')?.textContent || '')) {
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.equal(app.playerDialog.querySelector('#player-title').textContent.trim(), 'Chest-to-floor burpee');

      // Live swap burpee -> step-back-burpee on Round 1
      app.playerDialog.querySelector('[data-action="player-swap"]').click();
      const swapBtn = app.viewerDialog.querySelector('[data-apply-swap="burpee:step-back-burpee"]');
      assert.ok(swapBtn, 'swap modal must offer step-back-burpee for burpee');
      swapBtn.click();
      assert.equal(app.playerDialog.querySelector('#player-title').textContent.trim(), 'Step-back burpee');

      // Advance through the rest of Round 1 to reach Round 2..4 of the swapped station
      const seenSwappedRounds = [];
      for (let step = 0; step < 25; step++) {
        const title = app.playerDialog.querySelector('#player-title')?.textContent.trim();
        if (!title) break;
        if (title === 'Step-back burpee') seenSwappedRounds.push(step);
        assert.notEqual(title, 'Chest-to-floor burpee', 'Round 2..N must not retain unswapped burpee');
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.equal(seenSwappedRounds.length, 4, `expected all 4 rounds synced to Step-back burpee, got ${seenSwappedRounds.length}`);
    } finally {
      app.cleanup();
    }

    // Verify HEAVY_FINGER_IDS deduplication when swapping a multi-round circuit station into a grip hang
    const gripApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['bar', 'band', 'bm2000'],
        sessionVariant: 'conditioning',
        effort: 'standard',
      },
    });
    try {
      gripApp.main.querySelector('[data-action="start"]').click();
      gripApp.playerDialog.querySelector('[data-action="skip-prep"]').click();
      while (!/Block 02/i.test(gripApp.playerDialog.querySelector('.player-top .micro')?.textContent || '')) {
        gripApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      const gripSwapBtn = gripApp.doc.createElement('button');
      gripSwapBtn.dataset.applySwap = 'burpee:bm-max-hang';
      gripSwapBtn.dataset.inPlayer = '1';
      gripApp.viewerDialog.appendChild(gripSwapBtn);
      gripSwapBtn.click();

      assert.equal(gripApp.playerDialog.querySelector('#player-title').textContent.trim(), 'Beastmaker max hang');
      let maxHangCount = 0;
      for (let step = 0; step < 25; step++) {
        const title = gripApp.playerDialog.querySelector('#player-title')?.textContent.trim();
        if (title === 'Beastmaker max hang') maxHangCount += 1;
        assert.notEqual(title, 'Chest-to-floor burpee');
        if (gripApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        gripApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.equal(maxHangCount, 1, 'deduplicated grip swap must appear only once across remaining stations');
    } finally {
      gripApp.cleanup();
    }
  });

  it('locks done-mode controls against Resume/Space/Next-interval re-entry and accumulated inflation', async () => {
    const app = await bootAppHarness({ hash: '#today' });
    try {
      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="skip-prep"]').click();

      // Advance to the final station so completing it enters done-mode
      for (let i = 0; i < 30; i++) {
        if (app.playerDialog.querySelector('[data-action="player-next"]')?.textContent?.includes('Finish')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      if (app.playerDialog.dataset.phase === 'ready') {
        app.playerDialog.querySelector('[data-action="start-station"]').click();
      }
      // If the final station has a structured interval queue, skip to its last work step
      while (app.playerDialog.querySelector('[data-action="interval-skip"]')) {
        app.playerDialog.querySelector('[data-action="interval-skip"]').click();
      }

      const [mm, ss] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      const workSec = mm * 60 + ss;
      app.advanceMs(workSec * 1000 + 400);
      while (app.playerDialog.dataset.phase === 'rest') {
        const [rm, rs] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
        app.advanceMs((rm * 60 + rs) * 1000 + 400);
      }

      assert.equal(app.playerDialog.dataset.phase, 'done');
      assert.equal(app.playerDialog.querySelector('.timer-phase').textContent, 'COMPLETE');
      assert.equal(app.playerDialog.querySelector('.timer-digits').textContent, '0:00');
      assert.equal(app.playerDialog.querySelector('[data-action="player-pause"]'), null, 'done mode must not render Resume');
      assert.equal(app.playerDialog.querySelector('[data-action="interval-skip"]'), null, 'done mode must not render Next interval');
      assert.ok(app.playerDialog.querySelector('[data-action="interval-reset"]'), 'done mode should render Restart');

      const chimesAtDone = app.audioEvents.length;
      app.dispatchWindowKey(' ', 'Space');
      app.dispatchWindowKey(' ', 'Space');
      app.advanceMs(800);
      assert.equal(app.audioEvents.length, chimesAtDone, 'Space in done mode must fire 0 extra chimes');
      assert.equal(app.playerDialog.dataset.phase, 'done');

      app.playerDialog.querySelector('[data-action="player-next"]').click();
      assert.ok(app.playerDialog.querySelector('[data-action="save-debrief"]'));
      assert.match(app.playerDialog.textContent, /timed/);
    } finally {
      app.cleanup();
    }

    // Verify structured interval done-mode reached via interval-skip sets 00:00 and blocks extra skips
    const ivApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'fingers',
        minutes: 45,
        gear: ['bm2000'],
        fingerWorkout: 'a',
        climbingGrade: '7a',
      },
    });
    try {
      ivApp.main.querySelector('[data-action="start"]').click();
      ivApp.playerDialog.querySelector('[data-action="skip-prep"]').click();
      for (let i = 0; i < 16; i++) {
        if (ivApp.playerDialog.querySelector('[data-action="interval-skip"]')) {
          if (ivApp.playerDialog.dataset.phase === 'ready') {
            ivApp.playerDialog.querySelector('[data-action="start-station"]').click();
          }
          break;
        }
        if (ivApp.playerDialog.dataset.phase === 'ready') {
          ivApp.playerDialog.querySelector('[data-action="start-station"]').click();
        }
        ivApp.advanceMs(250_000);
        if (ivApp.playerDialog.dataset.phase !== 'ready') {
          ivApp.playerDialog.querySelector('[data-action="player-next"]')?.click();
        }
      }
      if (ivApp.playerDialog.dataset.phase === 'ready') {
        ivApp.playerDialog.querySelector('[data-action="start-station"]').click();
      }
      let safety = 0;
      while (ivApp.playerDialog.dataset.phase !== 'done' && safety < 120) {
        if (ivApp.playerDialog.dataset.phase === 'ready') {
          ivApp.playerDialog.querySelector('[data-action="start-station"]')?.click();
        } else if (ivApp.playerDialog.dataset.phase === 'rest') {
          ivApp.playerDialog.querySelector('[data-action="rest-skip"]')?.click();
        } else {
          ivApp.playerDialog.querySelector('[data-action="interval-skip"]')?.click();
          const nextBtn = ivApp.playerDialog.querySelector('[data-action="player-next"]');
          if (!ivApp.playerDialog.querySelector('[data-action="interval-skip"]') && ivApp.playerDialog.dataset.phase === 'work') {
            if (nextBtn && !nextBtn.textContent.includes('Finish')) {
              nextBtn.click();
            } else {
              const [wm, ws] = (ivApp.playerDialog.querySelector('.timer-digits')?.textContent || '0:10').split(':').map(Number);
              ivApp.advanceMs((wm * 60 + ws) * 1000 + 400);
            }
          }
        }
        safety += 1;
      }
      assert.equal(ivApp.playerDialog.dataset.phase, 'done');
      assert.equal(ivApp.playerDialog.querySelector('.timer-digits').textContent, '0:00');
      assert.equal(ivApp.playerDialog.querySelector('[data-action="player-pause"]'), null);
      assert.equal(ivApp.playerDialog.querySelector('[data-action="interval-skip"]'), null);
      const chimesAfterSkipDone = ivApp.audioEvents.length;
      ivApp.dispatchWindowKey(' ', 'Space');
      ivApp.advanceMs(600);
      assert.equal(ivApp.audioEvents.length, chimesAfterSkipDone);
    } finally {
      ivApp.cleanup();
    }
  });

  it('renders LEFT SIDE -> RIGHT SIDE for tabata perSide and preserves repeater step on mid-set rest-skip', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        minutes: 40,
        gear: ['bar', 'band'],
        sessionVariant: 'conditioning',
        effort: 'hard',
      },
    });
    try {
      const { buildIntervalQueue, getIntervalHudState } = app.appMod;
      const tabataQueue = buildIntervalQueue({
        intervals: { mode: 'tabata', workSec: 20, restSec: 10, reps: 2, sets: 2, setRestSec: 10, perSide: true },
      });
      assert.ok(tabataQueue[0].perSideMidpoint);
      const leftHud = getIntervalHudState({
        mode: 'work',
        intervalQueue: tabataQueue,
        intervalIdx: 0,
        sideCueFired: false,
      });
      const rightHud = getIntervalHudState({
        mode: 'work',
        intervalQueue: tabataQueue,
        intervalIdx: 0,
        sideCueFired: true,
      });
      assert.equal(leftHud.hudText, 'Set 1/2 · Round 1/2 · WORK · LEFT SIDE');
      assert.equal(rightHud.hudText, 'Set 1/2 · Round 1/2 · WORK · RIGHT SIDE');
      assert.doesNotMatch(leftHud.hudText, /\b(off|rest|recover)\b/i);
      assert.doesNotMatch(rightHud.hudText, /\b(off|rest|recover)\b/i);

      // Verify live #player-interval-hud renders LEFT SIDE -> RIGHT SIDE across midpoint for perSide conditioning
      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="skip-prep"]').click();
      while (
        !/Block 02/i.test(app.playerDialog.querySelector('.player-top .micro')?.textContent || '') ||
        !/LEFT SIDE/.test(app.playerDialog.querySelector('#player-interval-hud')?.textContent || '')
      ) {
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      const hud = app.playerDialog.querySelector('#player-interval-hud');
      assert.match(hud.textContent, /LEFT SIDE/);
      const [em, es] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      const emomWorkSec = em * 60 + es;
      app.advanceMs(Math.ceil(emomWorkSec / 2) * 1000 + 400);
      assert.match(hud.textContent, /RIGHT SIDE/);
    } finally {
      app.cleanup();
    }

    // Verify rest-skip mid-repeater preserves current Rep 2/6 instead of resetting to Rep 1/6
    const repApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'fingers',
        minutes: 45,
        gear: ['bm2000'],
        fingerWorkout: 'd',
        climbingGrade: '7b',
      },
    });
    try {
      repApp.main.querySelector('[data-action="start"]').click();
      repApp.playerDialog.querySelector('[data-action="skip-prep"]').click();
      for (let i = 0; i < 16; i++) {
        if (/7\s*s\s*on\s*\/\s*3\s*s\s*off/i.test(repApp.playerDialog.textContent)) {
          if (repApp.playerDialog.dataset.phase === 'ready') {
            repApp.playerDialog.querySelector('[data-action="start-station"]').click();
          }
          break;
        }
        if (repApp.playerDialog.dataset.phase === 'ready') {
          repApp.playerDialog.querySelector('[data-action="start-station"]').click();
        }
        repApp.advanceMs(250_000);
        if (repApp.playerDialog.dataset.phase !== 'ready') {
          repApp.playerDialog.querySelector('[data-action="player-next"]')?.click();
        }
      }
      repApp.advanceMs(10_400);
      const hud = repApp.playerDialog.querySelector('#player-interval-hud');
      assert.match(hud.textContent, /Rep 2\/6 · HANG/);
      repApp.playerDialog.querySelector('[data-action="start-rest"]').click();
      assert.equal(repApp.playerDialog.dataset.phase, 'rest');
      repApp.playerDialog.querySelector('[data-action="rest-skip"]').click();
      assert.equal(repApp.playerDialog.dataset.phase, 'work');
      assert.match(hud.textContent, /Rep 2\/6 · HANG/);
    } finally {
      repApp.cleanup();
    }
  });

  it('skips all consecutive Beastmaker hangs when warm-up is skipped early and rejects protocol-relative paths in serve.mjs', async () => {
    const serveCfg = parseServeMetadata();
    assert.match(serveCfg.src, /req\.url\.startsWith\(["']\/\/["']\)/);

    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'fingers',
        minutes: 45,
        gear: ['bm2000', 'pinch'],
        fingerWorkout: 'd',
        climbingGrade: '7b',
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="skip-prep"]').click();

      // Advance past the 6 warm-up exercises with < 300s accumulated
      for (let i = 0; i < 6; i++) {
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(app.playerDialog.textContent, /Board hangs skipped: complete at least 5 minutes of active warm-up/);
      assert.match(app.playerDialog.querySelector('#player-title').textContent, /Pinch block/i);
    } finally {
      app.cleanup();
    }
  });

  it('enforces backward Beastmaker warm-up guard, modal shortcut isolation, and finite player numeric inputs', async () => {
    // 1. advancePlayerStation(-1) skips backward over Beastmaker hangs when accumulated < 600s and clears skippedBoard in warm-up
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        minutes: 45,
        gear: ['bm2000', 'bar'],
        effort: 'standard',
        climbingGrade: '7a',
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="skip-prep"]').click();
      for (let i = 0; i < 6; i++) {
        app.advanceMs(5000);
        app.playerDialog.querySelector('[data-action="player-next"]').click();
        if (/Board hangs skipped/i.test(app.playerDialog.textContent)) break;
      }
      assert.match(app.playerDialog.textContent, /Board hangs skipped/i);
      const skippedAtTitle = app.playerDialog.querySelector('#player-title').textContent.trim();
      assert.doesNotMatch(skippedAtTitle, /Beastmaker/i);

      // Stepping backward with accumulated < 300 must skip Beastmaker hangs and land on the last warm-up drill
      app.playerDialog.querySelector('[data-action="player-prev"]').click();
      const prevTitle = app.playerDialog.querySelector('#player-title').textContent.trim();
      assert.doesNotMatch(prevTitle, /Beastmaker/i);
      assert.doesNotMatch(app.playerDialog.textContent, /Board hangs skipped/i);

      // 2. Modal-behind-modal shortcut isolation: ArrowRight / Space ignored while viewerDialog or cmdkDialog is open
      app.playerDialog.querySelector('[data-action="player-swap"]')?.click();
      if (!app.viewerDialog.open) app.viewerDialog.showModal();
      const titleBeforeKey = app.playerDialog.querySelector('#player-title').textContent.trim();
      app.dispatchWindowKey('ArrowRight', 'ArrowRight');
      assert.equal(app.playerDialog.querySelector('#player-title').textContent.trim(), titleBeforeKey);
      app.viewerDialog.close();

      const cmdkDialog = app.doc.querySelector('#cmdk');
      if (cmdkDialog && !cmdkDialog.open) cmdkDialog.showModal();
      app.dispatchWindowKey('ArrowRight', 'ArrowRight');
      assert.equal(app.playerDialog.querySelector('#player-title').textContent.trim(), titleBeforeKey);
      cmdkDialog?.close();

      // 3. dataset.input rejects negative/NaN reps and validates loadKg
      const repsInput = app.playerDialog.querySelector('input[data-input="0:reps"]');
      if (repsInput) {
        repsInput.value = '-4';
        repsInput.dispatchEvent({ type: 'input', target: repsInput });
        repsInput.value = 'abc';
        repsInput.dispatchEvent({ type: 'input', target: repsInput });
      }
    } finally {
      app.cleanup();
    }

    // 4. debrief-finish-sec "0" -> 1 and dataset.input bounds on Beastmaker + conditioning debrief
    const condApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['bar', 'band'],
        sessionVariant: 'conditioning',
        effort: 'standard',
      },
    });
    try {
      condApp.main.querySelector('[data-action="start"]').click();
      condApp.playerDialog.querySelector('[data-action="skip-prep"]').click();

      const setInp = condApp.playerDialog.querySelector('input[data-input="0:reps"]');
      if (setInp) {
        setInp.value = '-5';
        setInp.dispatchEvent({ type: 'input', target: setInp });
        condApp.playerDialog.querySelector('[data-log-set="0"]').click();
      }

      while (!condApp.playerDialog.querySelector('[data-action="save-debrief"]')) {
        condApp.advanceMs(2000);
        condApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      const finishInp = condApp.playerDialog.querySelector('#debrief-finish-sec');
      assert.ok(finishInp);
      finishInp.value = '0';
      finishInp.dispatchEvent({ type: 'input', target: finishInp });
      condApp.playerDialog.querySelector('[data-action="save-debrief"]').click();
      await Promise.resolve();
      await Promise.resolve();

      const saved = JSON.parse(condApp.store.get('fieldwork.adaptive.v2'));
      assert.equal(saved.sessions[0].finishSeconds, 1);
      if (saved.sessions[0].exercises[0]?.sets?.[0]) {
        assert.equal(saved.sessions[0].exercises[0].sets[0].reps, 0);
      }
    } finally {
      condApp.cleanup();
    }
  });

  it('imports backups with missing/invalid PR dates and malformed mesocycle days without crashing #progress or #program', async () => {
    const malformedBackup = JSON.stringify({
      profile: { primaryPlan: 'climb', gear: ['bm1000', 'bar'] },
      prs: {
        'bm-max-hang': { exerciseId: 'bm-max-hang', value: 10, label: '+10 kg' },
        'push-up': { exerciseId: 'push-up', value: 18, date: 'bad', exerciseName: 'Push-up', label: '18 reps' },
      },
      mesocycle: {
        currentWeek: 1,
        weeks: [
          { week: 1, volumeFactor: 1, days: [null] },
          { week: 2, volumeFactor: 1, days: [] },
          { week: 3, volumeFactor: 1, days: [] },
          { week: 4, volumeFactor: 1, days: [] },
          { week: 5, volumeFactor: 0.65, days: [] },
        ],
      },
    });

    const app = await bootAppHarness({ hash: '#progress' });
    try {
      const importInput = app.main.querySelector('#import-backup-input');
      assert.ok(importInput, '#import-backup-input must render in #progress');
      importInput.files = [{ text: async () => malformedBackup }];
      importInput.dispatchEvent({ type: 'change', target: importInput });
      for (let i = 0; i < 6; i++) await Promise.resolve();

      assert.match(app.main.textContent, /Personal Records Wall/);
      assert.match(app.main.textContent, /Beastmaker max hang/);
      assert.match(app.main.textContent, /\+10 kg/);
      assert.doesNotMatch(app.main.textContent, /Invalid Date/);

      app.setHash('#program');
      assert.match(app.main.textContent, /Periodized training wave/);
      assert.match(app.main.textContent, /Weekly training schedule/);
      assert.match(app.main.textContent, /Mon/);
    } finally {
      app.cleanup();
    }

    const storageApp = await bootAppHarness({
      hash: '#program',
      adaptiveState: JSON.parse(malformedBackup),
    });
    try {
      assert.match(storageApp.main.textContent, /Weekly training schedule/);
      assert.match(storageApp.main.textContent, /Mon/);
      storageApp.setHash('#progress');
      assert.match(storageApp.main.textContent, /Personal Records Wall/);
      assert.match(storageApp.main.textContent, /\+10 kg/);
    } finally {
      storageApp.cleanup();
    }
  });

  it('blocks XSS payloads in imported mesocycle fields and keeps #today scrubber numeric on data-load-day', async () => {
    // 1. Direct icons.mjs mesocycleWaveSVG() escaping check
    const rawSvg = mesocycleWaveSVG([
      { week: 1, phase: 'accumulation" onclick="alert(1)', phaseName: '</text><svg onload="window.__xss=1">', volumeFactor: 'bad' },
    ], 1);
    assert.doesNotMatch(rawSvg, /<svg onload/i);
    assert.doesNotMatch(rawSvg, /" onclick="/i);
    assert.doesNotMatch(rawSvg, /NaN/);

    // 2. Hostile backup import via #progress -> #program -> [data-load-day] -> #today scrubber
    const hostileMeso = generateMesocycle({ primaryPlan: 'climb', equipment: ['bm1000', 'bar'] });
    hostileMeso.weeks[0].phase = '</text><svg onload="window.__xss=0">';
    hostileMeso.weeks[0].phaseName = '</text><svg onload="window.__xss=1">';
    hostileMeso.weeks[0].days[0] = {
      dayIndex: 0,
      dayLabel: '<img src="x" onerror="window.__xss=2">',
      isRest: false,
      planId: 'climb',
      variantId: 'classic',
      minutes: 'not-a-number',
      title: 'Climbing · Classic',
      focus: 'Strength',
      completedSessionId: null,
    };
    const hostileBackup = JSON.stringify({
      profile: { primaryPlan: 'climb', gear: ['bm1000', 'bar'], sessionMinutes: 40 },
      mesocycle: hostileMeso,
    });

    const app = await bootAppHarness({ hash: '#progress' });
    try {
      const importInput = app.main.querySelector('#import-backup-input');
      importInput.files = [{ text: async () => hostileBackup }];
      importInput.dispatchEvent({ type: 'change', target: importInput });
      for (let i = 0; i < 6; i++) await Promise.resolve();

      app.setHash('#program');
      assert.equal(app.main.querySelectorAll('img').length, 0, 'XSS <img> must not render in #program');
      assert.equal(app.main.querySelectorAll('svg[onload]').length, 0, 'XSS <svg onload> must not render in #program');
      assert.doesNotMatch(app.main.innerHTML, /<img\b/i);
      assert.doesNotMatch(app.main.innerHTML, /<svg[^>]*onload/i);

      const loadBtn = app.main.querySelector('[data-load-day]');
      assert.ok(loadBtn, '#program must render a valid [data-load-day] button');
      loadBtn.click();

      const scrubberVal = app.main.querySelector('.scrubber-val')?.textContent || '';
      assert.doesNotMatch(scrubberVal, /NaN/);
      const minsMatch = scrubberVal.match(/(\d+)\s*min/);
      assert.ok(minsMatch, `expected numeric minutes in scrubber, got "${scrubberVal}"`);
      const mins = Number(minsMatch[1]);
      assert.ok(mins >= 15 && mins <= 90, `expected 15..90 min, got ${mins}`);
      assert.doesNotMatch(app.main.innerHTML, /width:NaN%/);
    } finally {
      app.cleanup();
    }

    // 3. Backup with HTML payload in day.minutes + valid phase/dayIndex/planId also renders 0 XSS and valid scrubber
    const imgMinutesMeso = generateMesocycle({ primaryPlan: 'climb', equipment: ['bm1000', 'bar'] });
    imgMinutesMeso.weeks[0].phaseName = '</text><svg onload="window.__xss=1">';
    imgMinutesMeso.weeks[0].days[0] = {
      dayIndex: 0,
      dayLabel: '<img src="x" onerror="window.__xss=2">',
      isRest: false,
      planId: 'climb',
      variantId: 'classic',
      minutes: '<img src="y" onerror="window.__xss=3">',
      title: '<img src="z" onerror="window.__xss=4">',
      focus: 'Strength',
      completedSessionId: null,
    };
    const app2 = await bootAppHarness({
      hash: '#program',
      adaptiveState: {
        profile: { primaryPlan: 'climb', gear: ['bm1000', 'bar'], sessionMinutes: 35 },
        mesocycle: imgMinutesMeso,
      },
    });
    try {
      assert.equal(app2.main.querySelectorAll('img').length, 0);
      assert.equal(app2.main.querySelectorAll('svg[onload]').length, 0);
      app2.main.querySelector('[data-load-day]')?.click();
      app2.main.querySelector('[data-delta="5"]')?.click();
      const val2 = app2.main.querySelector('.scrubber-val')?.textContent || '';
      assert.doesNotMatch(val2, /NaN/);
      assert.match(val2, /\b(?:15|20|25|30|35|40|45|50|55|60|65|70|75|80|85|90)\s*min\b/);
    } finally {
      app2.cleanup();
    }
  });

  it('renders #progress and imports backups with null/primitive/array exercises without crashing, and fits merged circuit-to-grip interval queues', async () => {
    const now = Date.now();
    const malformedExercises = [
      null,
      123,
      ['bad-array'],
      { id: 'push-up', sets: null },
      { id: 'bm-max-hang', sets: [null, 'bad', [1], { holdSec: 10, loadKg: null, rpe: 7 }] },
    ];
    const backupWithNullExercises = JSON.stringify({
      profile: { primaryPlan: 'climb', gear: ['bm1000', 'bar'] },
      sessions: [
        {
          plan: 'climb',
          seconds: 1800,
          date: now - 3600_000,
          exercises: malformedExercises,
        },
      ],
    });

    // 1. Importing via #import-backup-input on #progress succeeds without error notice and renders cleanly
    const importApp = await bootAppHarness({ hash: '#progress' });
    try {
      const importInput = importApp.main.querySelector('#import-backup-input');
      assert.ok(importInput, '#import-backup-input must render in #progress');
      importInput.files = [{ text: async () => backupWithNullExercises }];
      importInput.dispatchEvent({ type: 'change', target: importInput });
      for (let i = 0; i < 6; i++) await Promise.resolve();

      const noticeText = importApp.doc.querySelector('#notice')?.textContent || '';
      assert.doesNotMatch(noticeText, /Could not read backup file\./);
      assert.match(noticeText, /Restored 1 sessions from backup\./);
      assert.match(importApp.main.textContent, /Session history/);
      assert.match(importApp.main.textContent, /1 sets/);

      const persisted = JSON.parse(importApp.store.get('fieldwork.adaptive.v2'));
      assert.deepEqual(persisted.sessions[0].exercises, [
        { id: 'push-up', sets: [] },
        { id: 'bm-max-hang', sets: [{ holdSec: 10, loadKg: null, rpe: 7 }] },
      ]);
    } finally {
      importApp.cleanup();
    }

    // 2. Booting directly onto #progress with null/primitive exercises in localStorage renders cleanly
    const bootProgressApp = await bootAppHarness({
      hash: '#progress',
      adaptiveState: {
        profile: { primaryPlan: 'climb', gear: ['bm1000', 'bar'] },
        sessions: [
          {
            plan: 'climb',
            seconds: 1800,
            date: now - 7200_000,
            exercises: [null, 123, { id: 'push-up', sets: null }],
          },
        ],
      },
    });
    try {
      assert.match(bootProgressApp.main.textContent, /Session history/);
      assert.match(bootProgressApp.main.textContent, /Climbing/);
    } finally {
      bootProgressApp.cleanup();
    }

    // 3. Circuit-to-grip swap interval queue fits strictly within merged 230s slot with restSec >= 90
    const swapApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['bar', 'band', 'bm2000'],
        sessionVariant: 'conditioning',
        effort: 'standard',
      },
    });
    try {
      const { buildAdaptiveSession } = await import('./adaptive.mjs');
      const adapted = buildAdaptiveSession({
        planId: 'cali',
        variantId: 'conditioning',
        effortId: 'standard',
        minutes: 35,
        manualSwaps: { burpee: 'bm-max-hang' },
        now,
      });
      const mergedEx = adapted.blocks[1].exercises.find((e) => e.id === 'bm-max-hang');
      assert.ok(mergedEx);
      assert.equal(mergedEx.seconds, 245);
      assert.ok(mergedEx.restSec >= 90, `expected restSec >= 90, got ${mergedEx.restSec}`);

      const queue = swapApp.appMod.buildIntervalQueue(mergedEx);
      assert.ok(Array.isArray(queue) && queue.length > 0);
      const totalQueueSec = queue.reduce((sum, step) => sum + step.duration, 0);
      assert.ok(totalQueueSec <= mergedEx.seconds, `expected queue ${totalQueueSec}s <= ${mergedEx.seconds}s`);
    } finally {
      swapApp.cleanup();
    }
  });

  it('restarts Action Mode via Cmd+K without timer leaks or duplicate showModal() and normalizes malformed checkin soreness', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      checkinState: {
        sleep: 99,
        energy: 'bad',
        motivation: 0,
        soreness: { fingers: 2.5, wrists: 99, elbows: 'bad', knees: -3 },
      },
    });
    try {
      // Malformed stored checkin soreness must normalize to integers 0..3 with no data-level="2.5" or undefined
      assert.equal(app.main.querySelector('[data-zone="fingers"].zone-pill')?.dataset.level, '3');
      assert.equal(app.main.querySelector('[data-zone="wrists"].zone-pill')?.dataset.level, '3');
      assert.equal(app.main.querySelector('[data-zone="elbows"].zone-pill')?.dataset.level, '0');
      assert.equal(app.main.querySelector('[data-zone="knees"].zone-pill')?.dataset.level, '0');
      assert.doesNotMatch(app.main.innerHTML, /data-level="(?:2\.5|99|-3|NaN)"/);
      assert.doesNotMatch(app.main.innerHTML, /undefined/);

      // Enforce native browser HTMLDialogElement.showModal() InvalidStateError when already open
      for (const dlg of [app.playerDialog, app.viewerDialog, app.cmdkDialog]) {
        const origShowModal = dlg.showModal.bind(dlg);
        dlg.showModal = () => {
          if (dlg.open) throw new Error('InvalidStateError: dialog already open');
          return origShowModal();
        };
      }

      app.main.querySelector('[data-action="start"]').click();
      assert.equal(app.playerDialog.open, true);
      assert.equal(app.activeTimers.size, 1);

      // Open Swap modal on top of Action Mode, then trigger Meta+K -> Launch Action Mode Player
      app.playerDialog.querySelector('[data-action="player-swap"]')?.click();
      app.dispatchWindowKey('k', 'KeyK', { metaKey: true });
      assert.equal(app.cmdkDialog.open, true);

      const launchEntry = [...app.cmdkDialog.querySelectorAll('[data-cmdk-idx]')].find((b) =>
        /Launch Action Mode Player/.test(b.textContent),
      );
      assert.ok(launchEntry, 'Command palette must expose "Launch Action Mode Player"');
      launchEntry.click();

      assert.equal(app.cmdkDialog.open, false);
      assert.equal(app.viewerDialog.open, false);
      assert.equal(app.playerDialog.open, true);
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.activeTimers.size, 1, 'relaunching Action Mode via Cmd+K must not leak intervals');

      app.playerDialog.querySelector('[data-action="player-close"]').click();
      app.playerDialog.querySelector('[data-action="player-leave"]').click();
      assert.equal(app.playerDialog.open, false);
      assert.equal(app.activeTimers.size, 0, 'leaving Action Mode must clear all player intervals');
    } finally {
      app.cleanup();
    }
  });

  it('un-deduplicates 1 -> N rounds when restoring a quick-swapped circuit-to-grip station in Action Mode', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        minutes: 35,
        gear: ['bm2000', 'bar', 'band'],
        sessionVariant: 'conditioning',
        effort: 'standard',
      },
    });
    try {
      const quickSwapBtn = app.doc.createElement('button');
      quickSwapBtn.dataset.quickSwap = 'frenchies:bm-max-hang';
      app.main.appendChild(quickSwapBtn);
      quickSwapBtn.click();

      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="skip-prep"]').click();

      // Advance past the 600s warmup to reach the merged bm-max-hang station
      for (let i = 0; i < 20; i++) {
        if (app.playerDialog.querySelector('#player-title')?.textContent.trim() === 'Beastmaker max hang') {
          if (app.playerDialog.dataset.phase === 'ready') {
            app.playerDialog.querySelector('[data-action="start-station"]').click();
          }
          break;
        }
        if (app.playerDialog.dataset.phase === 'ready') {
          app.playerDialog.querySelector('[data-action="start-station"]').click();
        }
        app.advanceMs(250_000);
        if (app.playerDialog.dataset.phase !== 'ready') {
          app.playerDialog.querySelector('[data-action="player-next"]')?.click();
        }
      }
      assert.equal(app.playerDialog.querySelector('#player-title')?.textContent.trim(), 'Beastmaker max hang');
      const beforeHelp = app.playerDialog.querySelector('.player-top .help')?.textContent || '';
      const beforeMatch = beforeHelp.match(/Station (\d+) of (\d+)/);
      assert.ok(beforeMatch, `expected Station X of Y, got "${beforeHelp}"`);
      const totalBefore = Number(beforeMatch[2]);
      assert.equal(totalBefore, 23);

      app.playerDialog.querySelector('[data-action="player-swap"]').click();
      const resetBtn = app.viewerDialog.querySelector('[data-apply-swap="frenchies:__reset__"]');
      assert.ok(resetBtn, 'swap modal must offer frenchies:__reset__');
      resetBtn.click();

      assert.equal(app.viewerDialog.open, false);
      assert.equal(app.playerDialog.querySelector('#player-title')?.textContent.trim(), 'Frenchie pull-ups');
      const afterHelp = app.playerDialog.querySelector('.player-top .help')?.textContent || '';
      const afterMatch = afterHelp.match(/Station (\d+) of (\d+)/);
      assert.ok(afterMatch, `expected Station X of Y after reset, got "${afterHelp}"`);
      const totalAfter = Number(afterMatch[2]);
      assert.equal(totalAfter, totalBefore + 3, 'restoring 4 rounds of frenchies must increase total stations by 3');

      // Walk through the restored stations to verify all 4 rounds of frenchies and full 210s duration
      const restoredRounds = [];
      let totalRestoredSec = 0;
      const readClockSec = () => {
        const [mm, ss] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
        return mm * 60 + ss;
      };
      for (let step = 0; step < 25; step++) {
        const title = app.playerDialog.querySelector('#player-title')?.textContent.trim();
        if (title === 'Frenchie pull-ups') {
          const micro = app.playerDialog.querySelector('.player-top .micro')?.textContent || '';
          const roundM = micro.match(/Round (\d+)\/(\d+)/);
          assert.ok(roundM, `expected Round X/4 in "${micro}"`);
          restoredRounds.push(Number(roundM[1]));
          const workSec = readClockSec();
          let restSec = 0;
          if (app.playerDialog.querySelector('[data-action="interval-skip"]')) {
            app.playerDialog.querySelector('[data-action="interval-skip"]').click();
            restSec = readClockSec();
          }
          totalRestoredSec += workSec + restSec;
        }
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.deepEqual(restoredRounds, [1, 2, 3, 4], 'all 4 rounds of Frenchie pull-ups must be restored');
      assert.equal(totalRestoredSec, 225, 'restored rounds must preserve full 225s circuit budget');
    } finally {
      app.cleanup();
    }
  });

  it('hides Beastmaker schematics on non-Beastmaker stations and supports multi-select equipment including BW and both boards', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        minutes: 35,
        gear: ['bm1000'],
        effort: 'standard',
      },
    });
    try {
      // Initial active station defaults to firstMain (bm-max-hang), so #stage-board is shown
      assert.equal(Boolean(app.main.querySelector('#stage-board')), true, '#stage-board must render on active Beastmaker hang station');

      // Non-Beastmaker warm-up station must not show #stage-board or .mini-board-preview
      const metroNodes = [...app.main.querySelectorAll('.metro-node')];
      assert.ok(metroNodes.length >= 3);
      assert.equal(Boolean(metroNodes[0].querySelector('.mini-board-preview')), false, 'non-Beastmaker station must not have mini-board preview');
      const hangStationIdx = metroNodes.findIndex((n) => /Beastmaker/i.test(n.textContent));
      assert.ok(hangStationIdx >= 0, 'climb session with bm1000 must include a Beastmaker station');
      assert.equal(Boolean(metroNodes[hangStationIdx].querySelector('.mini-board-preview')), true, 'Beastmaker station must keep mini-board preview');

      metroNodes[0].click();
      assert.equal(Boolean(app.main.querySelector('#stage-board')), false, '#stage-board must stay hidden on warm-up station');

      [...app.main.querySelectorAll('.metro-node')][hangStationIdx].click();
      assert.equal(Boolean(app.main.querySelector('#stage-board')), true, '#stage-board must reappear when selecting Beastmaker station');

      // Start session on non-Beastmaker warm-up station -> #player-board must NOT render
      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="skip-prep"]').click();
      assert.equal(Boolean(app.playerDialog.querySelector('#player-board')), false, '#player-board must not render underneath non-Beastmaker animations');

      // Advance to Beastmaker hang station -> #player-board MUST render
      let reachedHang = false;
      for (let i = 0; i < 12; i++) {
        if (/Beastmaker/i.test(app.playerDialog.querySelector('#player-title')?.textContent || '')) {
          if (app.playerDialog.dataset.phase === 'ready') {
            app.playerDialog.querySelector('[data-action="start-station"]').click();
          }
          reachedHang = true;
          break;
        }
        if (app.playerDialog.dataset.phase === 'ready') {
          app.playerDialog.querySelector('[data-action="start-station"]').click();
        }
        app.advanceMs(60_000);
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.equal(reachedHang, true, 'must reach a Beastmaker hang station');
      assert.equal(Boolean(app.playerDialog.querySelector('#player-board')), true, '#player-board must render on Beastmaker stations');

      // Close player and test multi-select equipment (BW + bm1000 + bm2000 + pinch + bar + band)
      app.playerDialog.querySelector('[data-action="player-close"]').click();
      app.playerDialog.querySelector('[data-action="player-leave"]').click();

      app.main.querySelector('[data-gear="bm2000"]').click();
      app.main.querySelector('[data-gear="pinch"]').click();
      app.main.querySelector('[data-gear="bar"]').click();
      app.main.querySelector('[data-gear="band"]').click();

      for (const gid of ['bm1000', 'bm2000', 'pinch', 'bar', 'band']) {
        const btn = app.main.querySelector(`.hardware-pills [data-gear="${gid}"]`);
        assert.equal(btn?.getAttribute('aria-pressed'), 'true', `expected ${gid} to stay selected in multi-select mode`);
      }
      assert.equal(app.main.querySelector('.hardware-pills [data-gear="none"]').getAttribute('aria-pressed'), 'false');

      // Clicking BW only switches to bodyweight-only mode without erasing saved profile equipment, and clicking it again restores equipment
      app.main.querySelector('[data-gear="none"]').click();
      assert.equal(app.main.querySelector('.hardware-pills [data-gear="none"]').getAttribute('aria-pressed'), 'true');
      assert.equal(app.main.querySelector('.hardware-pills [data-gear="bm1000"]').getAttribute('aria-pressed'), 'false');
      app.main.querySelector('[data-gear="none"]').click();
      assert.equal(app.main.querySelector('.hardware-pills [data-gear="none"]').getAttribute('aria-pressed'), 'false');
      assert.equal(app.main.querySelector('.hardware-pills [data-gear="bm1000"]').getAttribute('aria-pressed'), 'true');
      assert.equal(app.main.querySelector('.hardware-pills [data-gear="bm2000"]').getAttribute('aria-pressed'), 'true');

      // Switching to cali with bm1000/bm2000 selected must hide #stage-board
      app.main.querySelector('[data-plan="cali"]').click();
      assert.equal(Boolean(app.main.querySelector('#stage-board')), false, 'cali view must hide #stage-board even when Beastmakers are selected');

      // Switching to fingers and toggling board view preserves both Beastmakers
      app.main.querySelector('[data-plan="fingers"]').click();
      assert.equal(Boolean(app.main.querySelector('#stage-board')), true, 'fingers view must display #stage-board');
      app.main.querySelector('[data-board-view="1000"]').click();
      assert.equal(app.main.querySelector('.hardware-pills [data-gear="bm1000"]').getAttribute('aria-pressed'), 'true');
      assert.equal(app.main.querySelector('.hardware-pills [data-gear="bm2000"]').getAttribute('aria-pressed'), 'true');
      assert.equal(app.main.querySelector('[data-board-view="1000"]').getAttribute('aria-pressed'), 'true');
      assert.match(app.main.querySelector('#stage-board svg')?.getAttribute('aria-label') || '', /Beastmaker 1000/);

      app.main.querySelector('[data-board-view="2000"]').click();
      assert.equal(app.main.querySelector('.hardware-pills [data-gear="bm1000"]').getAttribute('aria-pressed'), 'true');
      assert.equal(app.main.querySelector('.hardware-pills [data-gear="bm2000"]').getAttribute('aria-pressed'), 'true');
      assert.equal(app.main.querySelector('[data-board-view="2000"]').getAttribute('aria-pressed'), 'true');
      assert.match(app.main.querySelector('#stage-board svg')?.getAttribute('aria-label') || '', /Beastmaker 2000/);
    } finally {
      app.cleanup();
    }
  });

  it('modernizes index.html dialogs with closedby and color-scheme metadata', () => {
    const html = readText('index.html');
    assert.match(html, /<meta\s+name="color-scheme"\s+content="dark light"/i);
    assert.match(html, /<dialog[^>]*id="player"[^>]*closedby="closerequest"/);
    assert.match(html, /<dialog[^>]*id="viewer"[^>]*closedby="any"/);
    assert.match(html, /<dialog[^>]*id="cmdk"[^>]*closedby="any"/);
  });

  it('supports combobox ARIA, IME-safe Enter, Readiness Pad arrow keys, and Metro keyboard navigation', async () => {
    const app = await bootAppHarness({ hash: '#today' });
    try {
      // 1. #cmdk combobox/listbox ARIA and IME-safe Enter
      app.doc.querySelector('[data-action="open-cmdk"]').click();
      assert.equal(app.cmdkDialog.open, true);
      const cmdkInput = app.cmdkDialog.querySelector('#cmdk-input');
      assert.equal(cmdkInput?.getAttribute('role'), 'combobox');
      assert.equal(cmdkInput?.getAttribute('aria-controls'), 'cmdk-list');
      const firstOpt = app.cmdkDialog.querySelector('[data-cmdk-idx="0"]');
      assert.equal(firstOpt?.getAttribute('role'), 'option');
      assert.equal(firstOpt?.getAttribute('aria-selected'), 'true');
      assert.equal(cmdkInput?.getAttribute('aria-activedescendant'), 'cmdk-opt-0');

      app.cmdkDialog.dispatchEvent({ type: 'keydown', key: 'Enter', isComposing: true, preventDefault() {} });
      assert.equal(app.cmdkDialog.open, true, 'IME composing Enter must not close or execute #cmdk');
      app.cmdkDialog.dispatchEvent({ type: 'keydown', key: 'Enter', keyCode: 229, preventDefault() {} });
      assert.equal(app.cmdkDialog.open, true, 'Safari keyCode 229 Enter must not close or execute #cmdk');
      app.cmdkDialog.close();

      // 2. #readiness-pad keyboard navigation (ArrowRight increments Sleep, ArrowUp increments Energy)
      const padBefore = app.main.querySelector('#readiness-pad');
      const beforeLabel = padBefore?.getAttribute('aria-label') || '';
      padBefore.dispatchEvent({ type: 'keydown', key: 'ArrowRight', target: padBefore, preventDefault() {} });
      const padAfter = app.main.querySelector('#readiness-pad');
      assert.notEqual(padAfter?.getAttribute('aria-label'), beforeLabel);
      padAfter.dispatchEvent({ type: 'keydown', key: 'ArrowUp', target: padAfter, preventDefault() {} });
      assert.match(app.main.querySelector('#readiness-pad')?.getAttribute('aria-label') || '', /Sleep \d of 5, Energy \d of 5/);

      // 3. .metro-node keyboard navigation (ArrowRight / ArrowLeft)
      const activeBefore = app.main.querySelector('.metro-node.active');
      const idxBefore = Number(activeBefore?.dataset.station);
      activeBefore.dispatchEvent({ type: 'keydown', key: 'ArrowRight', target: activeBefore, preventDefault() {} });
      const activeAfter = app.main.querySelector('.metro-node.active');
      assert.equal(Number(activeAfter?.dataset.station), idxBefore + 1);
      activeAfter.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', target: activeAfter, preventDefault() {} });
      assert.equal(Number(app.main.querySelector('.metro-node.active')?.dataset.station), idxBefore);
    } finally {
      app.cleanup();
    }
  });

  it('opens #equip-prompt on Start, switches between BW-only and kettlebells/effort, and launches #player with discrete load pills', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      withEquipPrompt: true,
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['kettlebells'],
        effort: 'standard',
      },
    });
    try {
      const equipPrompt = app.doc.querySelector('#equip-prompt');
      assert.ok(equipPrompt);
      app.main.querySelector('[data-action="start"]').click();
      assert.equal(equipPrompt.open, true);
      assert.equal(app.playerDialog.open, false);
      assert.match(equipPrompt.textContent, /12 kg KB/);

      equipPrompt.querySelector('[data-prompt-mode="bodyweight"]').click();
      assert.match(equipPrompt.textContent, /Pure bodyweight main block/);

      equipPrompt.querySelector('[data-prompt-gear="kettlebells"]').click();
      equipPrompt.querySelector('[data-prompt-effort="hard"]').click();
      assert.match(equipPrompt.textContent, /20 kg KB/);

      equipPrompt.querySelector('[data-action="confirm-start"]').click();
      assert.equal(equipPrompt.open, false);
      assert.equal(app.playerDialog.open, true);

      app.playerDialog.querySelector('[data-action="skip-prep"]').click();
      for (let i = 0; i < 10; i++) {
        if (app.playerDialog.querySelector('[data-set-load]')) break;
        app.advanceMs(60_000);
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      const loadPills = app.playerDialog.querySelectorAll('[data-set-load]');
      assert.ok(loadPills.length >= 3, 'expected discrete KB weight quick-select pills [6, 12, 20]');
    } finally {
      app.cleanup();
    }
  });

  it('defaults to light theme, configures DeepSeek Flash/V4 Pro in #coach-settings, tailors #today, asks Coach in #player, and switches #progress timeframes', async () => {
    const html = readText('index.html');
    assert.match(html, /<html[^>]*data-theme="light"/);
    assert.match(html, /<dialog[^>]*id="coach-settings"[^>]*closedby="any"/);

    const app = await bootAppHarness({ hash: '#today' });
    try {
      assert.equal(app.doc.documentElement.dataset.theme, 'light');

      // 1. Open AI Coach Settings, enter API key, choose deepseek-v4-pro, save & persist
      app.doc.querySelector('[data-action="open-coach-settings"]').click();
      const csDialog = app.doc.querySelector('#coach-settings');
      assert.equal(csDialog.open, true);
      const keyInput = csDialog.querySelector('#coach-api-key');
      keyInput.value = 'sk-deepseek-demo-123';
      csDialog.querySelector('[data-select-model="deepseek-v4-pro"]').click();
      csDialog.querySelector('[data-action="save-coach-settings"]').click();
      assert.equal(csDialog.open, false);

      const savedSettings = JSON.parse(app.store.get('fieldwork.coach.settings'));
      assert.equal(savedSettings.apiKey, 'sk-deepseek-demo-123');
      assert.equal(savedSettings.model, 'deepseek-v4-pro');
      assert.match(app.doc.querySelector('#header-coach-status')?.textContent || '', /V4 Pro/);

      // 2. Clear API key to test Local Coach quick-chip tailoring on #today
      app.doc.querySelector('[data-action="open-coach-settings"]').click();
      csDialog.querySelector('[data-action="clear-coach-key"]').click();
      csDialog.querySelector('[data-action="save-coach-settings"]').click();
      app.main.querySelector('[data-coach-prompt]')?.click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.match(app.main.textContent, /20 min/);
      assert.ok(app.main.querySelector('.coach-skill-pill'), 'expected active skill pill after Coach turn');

      // 3. Action Mode "Ask Coach" sheet toggles and swaps without timer leaks
      app.main.querySelector('[data-action="start"]').click();
      assert.equal(app.playerDialog.open, true);
      app.playerDialog.querySelector('[data-action="skip-prep"]').click();
      const timersBefore = app.activeTimers.size;
      app.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      assert.ok(app.playerDialog.querySelector('.player-coach-sheet'));
      app.playerDialog.querySelector('[data-player-coach-prompt]')?.click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.equal(app.activeTimers.size, timersBefore, 'Ask Coach must not leak timers');
      app.playerDialog.querySelector('[data-action="player-close"]').click();
      app.playerDialog.querySelector('[data-action="player-leave"]').click();

      // 4. Progress Studio timeframe tabs and collapsible Advanced Lab
      app.setHash('#progress');
      assert.match(app.main.textContent, /Your Training Progress/);
      assert.ok(app.main.querySelector('.advanced-lab-drawer'));
      app.main.querySelector('[data-progress-timeframe="7d"]').click();
      assert.match(app.main.textContent, /Workouts \(7D\)/);
      app.main.querySelector('[data-progress-timeframe="all"]').click();
      assert.match(app.main.textContent, /Workouts \(ALL\)/);

      // 5. #program route still works directly
      app.setHash('#program');
      assert.match(app.main.textContent, /Weekly training schedule/);
    } finally {
      app.cleanup();
    }
  });

  it('acquires, re-acquires on visibilitychange, toggles, and cleanly releases Screen Wake Lock during training', async () => {
    const sentinels = [];
    let deferredResolve = null;
    const wakeLockMock = {
      requestCount: 0,
      async request(type) {
        assert.equal(type, 'screen');
        this.requestCount += 1;
        if (deferredResolve) {
          const p = new Promise((resolve) => {
            deferredResolve = resolve;
          });
          return p;
        }
        const listeners = new Map();
        const sentinel = {
          released: false,
          addEventListener(ev, fn) {
            if (!listeners.has(ev)) listeners.set(ev, []);
            listeners.get(ev).push(fn);
          },
          async release() {
            if (this.released) return;
            this.released = true;
            for (const fn of listeners.get('release') || []) fn();
          },
          simulateOsRelease() {
            this.released = true;
            for (const fn of listeners.get('release') || []) fn();
          },
        };
        sentinels.push(sentinel);
        return sentinel;
      },
    };

    const app = await bootAppHarness({ hash: '#today', wakeLock: wakeLockMock });
    try {
      // 1. Starting Action Mode requests screen wake lock and updates button state
      app.main.querySelector('[data-action="start"]').click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.equal(wakeLockMock.requestCount, 1);
      assert.equal(sentinels.length, 1);
      assert.equal(sentinels[0].released, false);
      const wlBtn = app.playerDialog.querySelector('[data-action="toggle-wakelock"]');
      assert.equal(wlBtn?.dataset.state, 'active');

      // 2. OS release + visibilitychange returning to visible re-acquires lock automatically
      sentinels[0].simulateOsRelease();
      assert.equal(wlBtn?.dataset.state, 'idle');
      app.setVisibility('visible');
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.equal(wakeLockMock.requestCount, 2);
      assert.equal(sentinels.length, 2);
      assert.equal(sentinels[1].released, false);
      assert.equal(app.playerDialog.querySelector('[data-action="toggle-wakelock"]')?.dataset.state, 'active');

      // 3. Toggling wake lock button off releases lock and allows sleep
      app.playerDialog.querySelector('[data-action="toggle-wakelock"]').click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.equal(sentinels[1].released, true);
      assert.equal(app.playerDialog.querySelector('[data-action="toggle-wakelock"]')?.dataset.state, 'off');

      // Toggling back on re-acquires
      app.playerDialog.querySelector('[data-action="toggle-wakelock"]').click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.equal(wakeLockMock.requestCount, 3);
      assert.equal(sentinels[2].released, false);

      // 4. Leaving Action Mode releases sentinel and does NOT re-acquire on visibilitychange
      app.playerDialog.querySelector('[data-action="player-close"]').click();
      app.playerDialog.querySelector('[data-action="player-leave"]').click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.equal(sentinels[2].released, true);
      app.setVisibility('visible');
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.equal(wakeLockMock.requestCount, 3);

      // 5. Async race: closing session before request('screen') resolves immediately releases late sentinel
      deferredResolve = () => {};
      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="player-close"]').click();
      app.playerDialog.querySelector('[data-action="player-leave"]').click();
      let lateReleased = false;
      deferredResolve({
        released: false,
        addEventListener() {},
        async release() {
          lateReleased = true;
          this.released = true;
        },
      });
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.equal(lateReleased, true);
    } finally {
      app.cleanup();
    }
  });

  it('auto-routes Quick-Start goal through AI Coach, renders BM2000 schematics + pinch block, and updates via Customize ribbon Magic button', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        minutes: 35,
        gear: ['bm1000'],
        effort: 'standard',
      },
    });
    try {
      // 1. Quick-Start goal triggers AI Coach automatically
      app.main.querySelector('[data-quickstart-plan="fingers"]')?.click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.match(app.main.textContent, /Fingers · 35 min|Beastmaker finger strength/);
      assert.ok(app.main.querySelector('.coach-skill-pill'), 'Quick-Start must route through AI Coach');

      // 2. Customize equipment (BM2000 + Pinch) marks Magic CTA dirty, and clicking Magic CTA updates via AI Coach
      app.main.querySelector('[data-action="toggle-customize"]').click();
      app.main.querySelector('[data-gear="bm2000"]').click();
      app.main.querySelector('[data-gear="pinch"]').click();
      // Deselect bm1000 so only bm2000 + pinch are active
      app.main.querySelector('[data-gear="bm1000"]').click();

      const magicBtn = app.main.querySelector('[data-action="coach-apply-custom"]');
      assert.ok(magicBtn?.classList.contains('is-dirty'), 'Magic CTA should highlight after customizing equipment');
      assert.match(magicBtn?.textContent || '', /Update with AI Coach/);

      magicBtn.click();
      for (let i = 0; i < 6; i++) await Promise.resolve();

      assert.equal(app.main.querySelector('[data-action="coach-apply-custom"]')?.classList.contains('is-dirty'), false);
      // Verify BM2000 schematics (never BM1000) and pinch block station appear
      assert.match(app.main.querySelector('#stage-board svg')?.getAttribute('aria-label') || '', /Beastmaker 2000/);
      assert.match(app.main.textContent, /pinch/i);
    } finally {
      app.cleanup();
    }
  });

  it('overlays timer & targets on Action Mode animation, adds pull-up bar exercise mid-session, and auto-runs rest -> Ready Start button', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 25,
        gear: [],
        effort: 'standard',
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="skip-prep"]').click();

      // 1. Timer & target overlay live inside .player-stage-wrap
      const stageWrap = app.playerDialog.querySelector('.player-stage-wrap');
      assert.ok(stageWrap, 'expected .player-stage-wrap');
      assert.ok(stageWrap.querySelector('#player-3d'), 'expected #player-3d inside .player-stage-wrap');
      assert.ok(stageWrap.querySelector('.stage-target-overlay'), 'expected .stage-target-overlay on animation');
      assert.ok(stageWrap.querySelector('.radial-timer'), 'expected .radial-timer overlaid on animation');

      // 2. Ask AI Coach mid-session to add a pull-up bar exercise without erasing existing stations
      const beforeHelp = app.playerDialog.querySelector('.player-top .help')?.textContent || '';
      const beforeMatch = beforeHelp.match(/Station 1 of (\d+)/);
      const countBefore = Number(beforeMatch?.[1] || 0);
      assert.ok(countBefore >= 3);

      app.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      const input = app.playerDialog.querySelector('#player-coach-input');
      input.value = 'Add a pull-up bar exercise to this session';
      app.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 6; i++) await Promise.resolve();

      const afterHelp = app.playerDialog.querySelector('.player-top .help')?.textContent || '';
      const afterMatch = afterHelp.match(/Station 1 of (\d+)/);
      const countAfter = Number(afterMatch?.[1] || 0);
      assert.equal(countAfter, countBefore + 1, 'station count must increment by 1 without erasing existing stations');

      // 3. Completing station 1 automatically starts rest timer, then activates station 2 in 'ready' mode with big Start button
      const [mm, ss] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      app.advanceMs((mm * 60 + ss) * 1000 + 400);
      assert.equal(app.playerDialog.dataset.phase, 'rest', 'non-final station must auto-start planned rest');
      assert.match(app.playerDialog.querySelector('#player-interval-hud')?.textContent || '', /Rest · Next up:/);

      const [rm, rs] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      app.advanceMs((rm * 60 + rs) * 1000 + 400);

      assert.equal(app.playerDialog.dataset.phase, 'ready', 'next station must activate in ready mode after rest');
      assert.equal(app.playerDialog.querySelector('.timer-phase')?.textContent, 'READY');
      const startBtn = app.playerDialog.querySelector('[data-action="start-station"]');
      assert.ok(startBtn, 'ready mode must show big Start button');
      assert.match(app.playerDialog.querySelector('.player-top .help')?.textContent || '', /^Station 2 of /);

      // Pressing Start transitions to work without rebuilding #player-3d
      const stageNode = app.playerDialog.querySelector('#player-3d');
      startBtn.click();
      assert.equal(app.playerDialog.dataset.phase, 'work');
      assert.equal(app.playerDialog.querySelector('#player-3d'), stageNode);
    } finally {
      app.cleanup();
    }
  });
});
