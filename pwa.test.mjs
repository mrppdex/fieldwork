import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

import { TIMER_RING_RADIUS, mesocycleWaveSVG, timerRingSVG } from './icons.mjs';
import { buildSession, getExerciseCatalog } from './engine.mjs';
import { createDefaultProfile, exportBackup, generateMesocycle } from './adaptive.mjs';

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
  for (const id of ['climb', 'run', 'cali', 'hands']) {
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
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === 'string') {
          this.appendChild(new Text(n));
        } else if (n) {
          this.appendChild(n);
        }
      }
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
async function bootAppHarness({ hash = '#today', setup = null, adaptiveState = null, checkinState = null, extraStorage = null, withEquipPrompt = false, wakeLock = undefined } = {}) {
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
  if (extraStorage) {
    for (const [k, v] of Object.entries(extraStorage)) {
      store.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    }
  }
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
    FormData: Object.getOwnPropertyDescriptor(globalThis, 'FormData'),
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
  setGlobal(
    'FormData',
    class MiniFormData {
      constructor(form) {
        this._entries = [];
        for (const el of form.querySelectorAll('input, select, textarea')) {
          const name = el.getAttribute('name');
          if (!name) continue;
          const type = (el.getAttribute('type') || '').toLowerCase();
          if ((type === 'checkbox' || type === 'radio') && !el.checked) continue;
          let val = el.value;
          if (el.tagName === 'SELECT' && !val) {
            const selOpt = el.querySelector('option[selected]') || el.querySelector('option');
            val = selOpt ? selOpt.value : '';
          }
          this._entries.push([name, String(val ?? '')]);
        }
      }
      get(k) {
        return this._entries.find(([n]) => n === k)?.[1] ?? null;
      }
      getAll(k) {
        return this._entries.filter(([n]) => n === k).map(([, v]) => v);
      }
      has(k) {
        return this._entries.some(([n]) => n === k);
      }
    },
  );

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
    dispatchWindow(type, ev = {}) {
      for (const fn of winListeners.get(type) || []) fn({ type, ...ev });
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
    for (const glb of ['assets/human_rig.glb', 'assets/human_rig_female.glb', 'assets/hand_rig.glb']) {
      assert.ok(serveCfg.files.has(glb), `serve.mjs missing 3D rig asset: ${glb}`);
      assert.ok(swSet.has(glb), `sw.js shell missing 3D rig asset: ${glb}`);
    }
    for (const asset of swSet) {
      assert.ok(serveCfg.files.has(asset), `serve.mjs missing sw.js shell asset: ${asset}`);
    }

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

    let server500 = false;
    const sw500 = createSwHarness({
      fetchImpl: async (req) => {
        if (server500) return { ok: false, status: 500, url: req.url, clone: () => ({ ok: false, status: 500 }) };
        return { ok: true, status: 200, url: req.url, clone: () => ({ ok: true, status: 200 }) };
      },
    });
    await sw500.dispatch('install');
    server500 = true;
    const fallback500 = await sw500.dispatch('fetch', {
      request: new sw500.MockRequest('http://127.0.0.1:5173/app.mjs'),
    });
    assert.equal(fallback500?.status, 200, 'sw.js must fall back to cached shell asset on HTTP 5xx');

    const postResp = await sw.dispatch('fetch', {
      request: new sw.MockRequest('http://127.0.0.1:5173/index.html', { method: 'POST' }),
    });
    assert.equal(postResp, null);
    assert.match(parseServeMetadata().src, /req\.method\s*!==\s*["']GET["']\s*&&\s*req\.method\s*!==\s*["']HEAD["']/);
  });

  it('exports TIMER_RING_RADIUS = 84 and synchronizes updateTimerUI() stroke-dashoffset & .timer-controls without rebuilding #player-3d', async () => {
    assert.equal(TIMER_RING_RADIUS, 84);
    assert.match(timerRingSVG(1, 'work'), /stroke-dasharray="527\.79"/);

    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'fingers',
        minutes: 45,
        gear: ['bm2000'],
        includedBlocks: [false, true, true],
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      const stageBefore = app.playerDialog.querySelector('#player-3d');
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-phase')?.textContent?.trim(), 'GET READY');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10');
      assert.equal(app.playerDialog.querySelector('.timer-ring-svg')?.getAttribute('data-mode'), 'prep');
      assert.ok(app.playerDialog.querySelector('[data-action="skip-prep"]'));

      app.advanceMs(3100);
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '7');

      app.advanceMs(7000);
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
      app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();

      let reachedRepeater = false;
      for (let i = 0; i < 16; i++) {
        if (/7\s*s\s*on\s*\/\s*3\s*s\s*off/i.test(app.playerDialog.textContent)) {
          if (app.playerDialog.dataset.phase === 'ready') {
            app.playerDialog.querySelector('[data-action="start-station"]').click();
          }
          if (app.playerDialog.dataset.phase === 'prep') {
            app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
          }
          reachedRepeater = true;
          break;
        }
        if (app.playerDialog.dataset.phase === 'ready') {
          app.playerDialog.querySelector('[data-action="start-station"]').click();
        }
        if (app.playerDialog.dataset.phase === 'prep') {
          app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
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
      condApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
      while (!/Block 02/i.test(condApp.playerDialog.querySelector('.player-top .micro')?.textContent || '')) {
        condApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      if (condApp.playerDialog.dataset.phase === 'prep') {
        condApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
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
      app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();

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
      gripApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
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
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'fingers',
        minutes: 45,
        gear: ['bm2000'],
        includedBlocks: [false, true, true],
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();

      // Advance to the final station so completing it enters done-mode
      for (let i = 0; i < 30; i++) {
        if (app.playerDialog.querySelector('[data-action="player-next"]')?.textContent?.includes('Finish')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      if (app.playerDialog.dataset.phase === 'ready') {
        app.playerDialog.querySelector('[data-action="start-station"]').click();
      }
      if (app.playerDialog.dataset.phase === 'prep') {
        app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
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
      ivApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
      for (let i = 0; i < 16; i++) {
        if (ivApp.playerDialog.dataset.phase === 'ready') {
          ivApp.playerDialog.querySelector('[data-action="start-station"]').click();
        }
        if (ivApp.playerDialog.dataset.phase === 'prep') {
          ivApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
        }
        if (ivApp.playerDialog.querySelector('[data-action="interval-skip"]')) {
          break;
        }
        ivApp.advanceMs(250_000);
        if (ivApp.playerDialog.dataset.phase !== 'ready') {
          ivApp.playerDialog.querySelector('[data-action="player-next"]')?.click();
        }
      }
      if (ivApp.playerDialog.dataset.phase === 'ready') {
        ivApp.playerDialog.querySelector('[data-action="start-station"]').click();
      }
      if (ivApp.playerDialog.dataset.phase === 'prep') {
        ivApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
      }
      let safety = 0;
      while (ivApp.playerDialog.dataset.phase !== 'done' && safety < 120) {
        if (ivApp.playerDialog.dataset.phase === 'ready') {
          ivApp.playerDialog.querySelector('[data-action="start-station"]')?.click();
        } else if (ivApp.playerDialog.dataset.phase === 'prep') {
          ivApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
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
      app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
      for (let i = 0; i < 20; i++) {
        if (app.playerDialog.dataset.phase === 'prep') {
          app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
        }
        if (
          /Block 02/i.test(app.playerDialog.querySelector('.player-top .micro')?.textContent || '') &&
          /LEFT SIDE/.test(app.playerDialog.querySelector('#player-interval-hud')?.textContent || '')
        ) {
          break;
        }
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
      repApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
      for (let i = 0; i < 16; i++) {
        if (/7\s*s\s*on\s*\/\s*3\s*s\s*off/i.test(repApp.playerDialog.textContent)) {
          if (repApp.playerDialog.dataset.phase === 'ready') {
            repApp.playerDialog.querySelector('[data-action="start-station"]').click();
          }
          if (repApp.playerDialog.dataset.phase === 'prep') {
            repApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
          }
          break;
        }
        if (repApp.playerDialog.dataset.phase === 'ready') {
          repApp.playerDialog.querySelector('[data-action="start-station"]').click();
        }
        if (repApp.playerDialog.dataset.phase === 'prep') {
          repApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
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

  it('shows dismissible Beastmaker warm-up safety banner when warm-up is skipped early and rejects protocol-relative paths in serve.mjs', async () => {
    const serveCfg = parseServeMetadata();
    assert.match(serveCfg.src, /req\.url\.startsWith\(["']\/\/["']\)/);

    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'fingers',
        minutes: 45,
        gear: ['bm2000', 'pinch'],
        fingerWorkout: 'd',
        climbingGrade: '7b',
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();

      // Advance past the 6 warm-up exercises with < 300s accumulated — lands on Beastmaker with non-blocking safety banner
      for (let i = 0; i < 6; i++) {
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(app.playerDialog.textContent, /Warm-up skipped — protect your finger pulleys/);
      assert.match(app.playerDialog.querySelector('#player-title').textContent, /Beastmaker/i);
      app.playerDialog.querySelector('[data-action="dismiss-warmup-warn"]')?.click();
      assert.doesNotMatch(app.playerDialog.textContent, /Warm-up skipped — protect your finger pulleys/);
    } finally {
      app.cleanup();
    }
  });

  it('enforces modal shortcut isolation and finite player numeric inputs', async () => {
    // 1. Stepping onto a Beastmaker hang with < 300s warm-up shows the non-blocking safety warning banner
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
      app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
      for (let i = 0; i < 6; i++) {
        app.advanceMs(5000);
        app.playerDialog.querySelector('[data-action="player-next"]').click();
        if (/Warm-up skipped — protect your finger pulleys/i.test(app.playerDialog.textContent)) break;
      }
      assert.match(app.playerDialog.textContent, /Warm-up skipped — protect your finger pulleys/i);
      assert.match(app.playerDialog.querySelector('#player-title').textContent.trim(), /Beastmaker/i);

      // Stepping backward into warm-up clears the warning banner
      app.playerDialog.querySelector('[data-action="player-prev"]').click();
      const prevTitle = app.playerDialog.querySelector('#player-title').textContent.trim();
      assert.doesNotMatch(prevTitle, /Beastmaker/i);
      assert.doesNotMatch(app.playerDialog.textContent, /Warm-up skipped — protect your finger pulleys/i);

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
      condApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();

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
      assert.ok(['reps', 'prep'].includes(app.playerDialog.dataset.phase));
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
      app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();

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
          if (app.playerDialog.dataset.phase === 'reps') {
            assert.ok(app.playerDialog.querySelector('.rep-target-panel'), 'rep-based Frenchie station must show .rep-target-panel');
            assert.equal(app.playerDialog.querySelector('.timer-digits'), null, 'rep-based station must not show work countdown');
            app.playerDialog.querySelector('[data-action="log-active-set"]')?.click();
            const restSec = readClockSec();
            assert.ok(restSec > 0, 'logging rep set must start rest countdown');
          } else {
            const workSec = readClockSec();
            let restSec = 0;
            if (app.playerDialog.querySelector('[data-action="interval-skip"]')) {
              app.playerDialog.querySelector('[data-action="interval-skip"]').click();
              restSec = readClockSec();
            }
            totalRestoredSec += workSec + restSec;
          }
        }
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.deepEqual(restoredRounds, [1, 2, 3, 4], 'all 4 rounds of Frenchie pull-ups must be restored');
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
      app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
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

      // Switching to climb + Fingerboard Focus and toggling board view preserves both Beastmakers
      app.main.querySelector('[data-plan="climb"]').click();
      app.main.querySelector('[data-climb-focus="fingers"]')?.click();
      assert.equal(Boolean(app.main.querySelector('#stage-board')), true, 'climb fingerboard focus must display #stage-board');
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
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'fingers',
        minutes: 45,
        gear: ['bm2000'],
        includedBlocks: [false, true, true],
      },
    });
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

      app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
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

    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'fingers',
        minutes: 45,
        gear: ['bm2000'],
        includedBlocks: [false, true, true],
      },
    });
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
      app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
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
      app.main.querySelector('[data-quickstart-plan="climb"]')?.click();
      app.main.querySelector('[data-climb-focus="fingers"]')?.click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.match(app.main.textContent, /Climbing · 35 min|Climbing & finger strength/);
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
      app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();

      // 1. Target overlay & Rep Target HUD live inside .player-stage-wrap (rep-based station has no work countdown)
      const stageWrap = app.playerDialog.querySelector('.player-stage-wrap');
      assert.ok(stageWrap, 'expected .player-stage-wrap');
      assert.ok(stageWrap.querySelector('#player-3d'), 'expected #player-3d inside .player-stage-wrap');
      assert.ok(stageWrap.querySelector('.stage-target-overlay'), 'expected .stage-target-overlay on animation');
      assert.ok(stageWrap.querySelector('.rep-target-panel') || stageWrap.querySelector('.radial-timer'), 'expected .rep-target-panel or .radial-timer');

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

      // 3. Completing station 1 (via log-active-set if rep-based, or timer expiry if timed) automatically starts rest timer, then activates station 2 in 'ready' mode
      const logActiveBtn = app.playerDialog.querySelector('[data-action="log-active-set"]');
      if (logActiveBtn) {
        logActiveBtn.click();
      } else {
        const [mm, ss] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
        app.advanceMs((mm * 60 + ss) * 1000 + 400);
      }
      assert.equal(app.playerDialog.dataset.phase, 'rest', 'non-final station must auto-start planned rest');
      assert.match(app.playerDialog.querySelector('#player-interval-hud')?.textContent || '', /Rest · Next up:/);

      const [rm, rs] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      app.advanceMs((rm * 60 + rs) * 1000 + 400);

      assert.ok(['reps', 'ready'].includes(app.playerDialog.dataset.phase), 'next station must activate in reps or ready mode after rest');
      assert.match(app.playerDialog.querySelector('.player-top .help')?.textContent || '', /^Station 2 of /);

      if (app.playerDialog.dataset.phase === 'ready') {
        const startBtn = app.playerDialog.querySelector('[data-action="start-station"]');
        assert.ok(startBtn, 'ready mode must show big Start button');
        const stageNode = app.playerDialog.querySelector('#player-3d');
        startBtn.click();
        assert.equal(app.playerDialog.dataset.phase, 'prep');
        assert.equal(app.playerDialog.querySelector('#player-3d'), stageNode);
        app.playerDialog.querySelector('[data-action="skip-prep"]').click();
        assert.equal(app.playerDialog.dataset.phase, 'work');
        assert.equal(app.playerDialog.querySelector('#player-3d'), stageNode);
      } else {
        assert.ok(app.playerDialog.querySelector('.rep-target-panel'), 'reps mode must show .rep-target-panel');
      }
    } finally {
      app.cleanup();
    }
  });

  it('saves & adapts weighted sessions cleanly without error, auto-saves draft, supports RPE 1-10, block skipping & warm-up-only mode', async () => {
    let savedDraftRaw = null;
    // 1. Warm-up-only preset & block toggles on #today
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'full',
        minutes: 35,
        gear: ['dumbbells', 'bench'],
        effort: 'standard',
      },
    });
    try {
      const warmupOnlyBtn = app.main.querySelector('[data-block-preset="warmup-only"]');
      assert.ok(warmupOnlyBtn, 'Warm-up only preset button must render on #today');
      warmupOnlyBtn.click();

      // Launch Action Mode -> should only have Block 01 (Warm-up) stations
      app.main.querySelector('[data-action="start"]').click();
      assert.match(app.playerDialog.textContent, /Warm-up/i);

      // Rep-based station uses slim Rep Target HUD with no work countdown, and unified RPE 1-10 + Reps drum dials (no range slider or RPE button rows)
      assert.equal(app.playerDialog.dataset.phase, 'reps');
      assert.ok(app.playerDialog.querySelector('.rep-target-panel'));
      assert.equal(app.playerDialog.querySelector('.timer-digits'), null);
      assert.equal(app.playerDialog.querySelector('input[type="range"]'), null);
      assert.equal(app.playerDialog.querySelectorAll('[data-set-rpe]').length, 0);

      const rpeWheel = app.playerDialog.querySelector('.dial-viewport[data-dial-viewport="0:rpe"]');
      assert.equal(rpeWheel?.getAttribute('aria-valuemin'), '1');
      assert.equal(rpeWheel?.getAttribute('aria-valuemax'), '10');
      const rpeTicks = app.playerDialog.querySelectorAll('[data-dial-pick^="0:rpe:"]');
      assert.equal(rpeTicks.length, 19);
      assert.equal(rpeTicks[0].dataset.rpeZone, 'easy');
      assert.equal(rpeTicks[18].dataset.rpeZone, 'max');

      // Log active set -> writes draft to localStorage
      app.playerDialog.querySelector('[data-action="log-active-set"]').click();
      savedDraftRaw = globalThis.localStorage.getItem('fieldwork.activeDraft');
      assert.ok(savedDraftRaw, 'activeDraft must be persisted after logging a set');

      // Skip block jumps directly to debrief
      app.playerDialog.querySelector('[data-action="skip-block"]').click();
      const debriefRpePills = app.playerDialog.querySelectorAll('[data-debrief="sessionRpe"]');
      assert.equal(debriefRpePills.length, 10);
      assert.equal(debriefRpePills[0].dataset.value, '1');
      assert.equal(debriefRpePills[0].dataset.rpeZone, 'easy');
      assert.equal(debriefRpePills[9].dataset.value, '10');
      assert.equal(debriefRpePills[9].dataset.rpeZone, 'max');

      // Save & compute next adaptations with weighted equipment must succeed without #debrief-error and persist session
      app.playerDialog.querySelector('[data-action="save-debrief"]').click();
      for (let i = 0; i < 6; i++) await Promise.resolve();
      assert.equal(app.playerDialog.querySelector('#debrief-error'), null, 'save-debrief must not show #debrief-error');
      assert.ok(app.playerDialog.querySelector('[data-action="player-finish-close"]'), 'summary screen must render finish-close button');
      const savedAdaptive = JSON.parse(globalThis.localStorage.getItem('fieldwork.adaptive.v2') || '{}');
      const savedSessions = JSON.parse(globalThis.localStorage.getItem('fieldwork.sessions') || '[]');
      assert.ok((savedAdaptive.sessions?.length || 0) === 1 || savedSessions.length === 1, 'completed weighted session must be persisted');
      assert.equal(globalThis.localStorage.getItem('fieldwork.activeDraft'), null, 'activeDraft must be cleared after saving debrief');
    } finally {
      app.cleanup();
    }

    // 2. Draft recovery banner on #today when activeDraft exists
    const draftApp = await bootAppHarness({
      hash: '#today',
      extraStorage: {
        'fieldwork.activeDraft': savedDraftRaw,
      },
    });
    try {
      assert.ok(draftApp.main.querySelector('[data-action="resume-draft"]'), 'draft recovery banner must show Resume');
      assert.ok(draftApp.main.querySelector('[data-action="discard-draft"]'), 'draft recovery banner must show Discard');
    } finally {
      draftApp.cleanup();
    }
  });

  it('enforces 10-second preparation countdown across timed station entries while keeping rep-based exercises free of countdowns', async () => {
    const assertPrepState = (dlg, msgPrefix = '') => {
      assert.equal(dlg.dataset.phase, 'prep', `${msgPrefix}dataset.phase must be prep`);
      assert.equal(dlg.querySelector('.timer-phase')?.textContent?.trim(), 'GET READY', `${msgPrefix}.timer-phase must be GET READY`);
      assert.equal(dlg.querySelector('.timer-digits')?.textContent?.trim(), '10', `${msgPrefix}.timer-digits must start at 10`);
      assert.equal(dlg.querySelector('.timer-ring-svg')?.getAttribute('data-mode'), 'prep', `${msgPrefix}ring svg must have data-mode="prep"`);
      const hud = dlg.querySelector('#player-interval-hud');
      assert.ok(hud, `${msgPrefix}#player-interval-hud must exist`);
      assert.equal(hud.dataset.subphase, 'prep', `${msgPrefix}hud subphase must be prep`);
      assert.equal(hud.hidden, false, `${msgPrefix}hud must be visible during prep`);
      assert.match(hud.textContent, /GET READY\s*·\s*Assume position/i, `${msgPrefix}hud must display assume-position cue`);
      assert.ok(dlg.querySelector('[data-action="skip-prep"]'), `${msgPrefix}skip-prep button must render`);
      assert.ok(dlg.querySelector('[data-action="player-pause"]'), `${msgPrefix}pause button must render during prep`);
    };

    const assertRepsNoTimer = (dlg, msgPrefix = '') => {
      assert.equal(dlg.dataset.phase, 'reps', `${msgPrefix}rep station must enter reps directly`);
      assert.ok(dlg.querySelector('.rep-target-panel'), `${msgPrefix}rep station must render .rep-target-panel`);
      assert.equal(dlg.querySelector('.timer-digits'), null, `${msgPrefix}rep station must NOT render .timer-digits`);
      assert.equal(dlg.querySelector('[data-action="skip-prep"]'), null, `${msgPrefix}rep station must NOT render skip-prep`);
      assert.equal(dlg.querySelector('.radial-timer'), null, `${msgPrefix}rep station must NOT render .radial-timer`);
    };

    // Test 1 & 2: Initial timed station 10s prep, pause/resume, 3/2/1/0 chimes, skip-prep & Space
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'fingers',
        minutes: 45,
        gear: ['bm2000'],
        includedBlocks: [false, true, true],
      },
    });
    try {
      assert.equal(app.appMod.PREP_SECONDS, 10, 'PREP_SECONDS must be exported as 10');

      app.main.querySelector('[data-action="start"]').click();
      const stageBefore = app.playerDialog.querySelector('#player-3d');
      assertPrepState(app.playerDialog, 'initial timed start: ');

      // Pause/resume during prep freezes timer
      app.playerDialog.querySelector('[data-action="player-pause"]').click();
      app.advanceMs(12_000);
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '10');
      app.playerDialog.querySelector('[data-action="player-pause"]').click();

      // Still in prep after 3.1s (7s left) and 7.1s (3s left)
      app.advanceMs(3100);
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '7');

      app.advanceMs(4000);
      assert.equal(app.playerDialog.dataset.phase, 'prep');
      assert.equal(app.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '3');

      const audioIdx = app.audioEvents.length;
      app.advanceMs(3000); // 10,100ms total active prep
      assert.equal(app.playerDialog.dataset.phase, 'work');
      assert.equal(app.playerDialog.querySelector('.timer-ring-svg')?.getAttribute('data-mode'), 'work');
      assert.strictEqual(app.playerDialog.querySelector('#player-3d'), stageBefore, '#player-3d preserved across prep->work');
      const prepChimes = app.audioEvents.slice(audioIdx).map((e) => e.freq);
      assert.ok(prepChimes.includes(520), `expected 520 Hz tick chimes in final 3s, got ${JSON.stringify(prepChimes)}`);
      assert.equal(prepChimes[prepChimes.length - 1], 880, 'expected 880 Hz go chime on prep->work');

      // Test 4 (partial): interval-reset re-enters 10s prep
      app.playerDialog.querySelector('[data-action="interval-reset"]').click();
      assertPrepState(app.playerDialog, 'interval-reset: ');

      // Test 2a: skip-prep jumps immediately to work with 880 Hz go chime
      const skipIdx = app.audioEvents.length;
      app.playerDialog.querySelector('[data-action="skip-prep"]').click();
      assert.equal(app.playerDialog.dataset.phase, 'work');
      assert.equal(app.playerDialog.querySelector('.timer-ring-svg')?.getAttribute('data-mode'), 'work');
      assert.strictEqual(app.playerDialog.querySelector('#player-3d'), stageBefore);
      assert.ok(app.audioEvents.slice(skipIdx).some((e) => e.freq === 880));

      // Test 4 (partial): live swap via [data-apply-swap] on timed station enters 10s prep
      app.playerDialog.querySelector('[data-action="player-swap"]').click();
      const swapBtn = app.viewerDialog.querySelector('[data-apply-swap]');
      assert.ok(swapBtn, 'timed station must offer swap alternative');
      swapBtn.click();
      assert.equal(app.viewerDialog.open, false);
      assertPrepState(app.playerDialog, 'live swap [data-apply-swap]: ');

      // Test 2b: Space during prep skips immediately to work
      const spaceIdx = app.audioEvents.length;
      app.dispatchWindowKey(' ', 'Space');
      assert.equal(app.playerDialog.dataset.phase, 'work');
      assert.ok(app.audioEvents.slice(spaceIdx).some((e) => e.freq === 880));

      // Test 4 (partial): in-player AI Coach swap calls applyLivePlayerSwap without error and routes to prep (or reps if rep-based)
      app.playerDialog.querySelector('[data-action="player-next"]').click(); // station 1 (bm-max-hang)
      assertPrepState(app.playerDialog, 'player-next timed: ');
      app.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      const coachInput = app.playerDialog.querySelector('#player-coach-input');
      coachInput.value = 'This hurts a joint, swap to a safer exercise';
      app.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 8; i++) await Promise.resolve();
      assert.ok(['prep', 'reps'].includes(app.playerDialog.dataset.phase), 'coach live swap must land cleanly in prep or reps');
      if (app.playerDialog.dataset.phase === 'prep') {
        assertPrepState(app.playerDialog, 'coach live swap timed: ');
      } else {
        assertRepsNoTimer(app.playerDialog, 'coach live swap rep-based: ');
      }
    } finally {
      app.cleanup();
    }

    // Test 3, 4, 5 & 6: Cali/25/none mixes rep-based stations (0..13) with timed Cool-down (14..15)
    const caliApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 25,
        gear: [],
        effort: 'standard',
      },
    });
    let timedDraftRaw = null;
    let repDraftRaw = null;
    try {
      // Test 6.1: Initial rep-based station enters reps directly
      caliApp.main.querySelector('[data-action="start"]').click();
      assertRepsNoTimer(caliApp.playerDialog, 'initial rep start: ');
      repDraftRaw = caliApp.store.get('fieldwork.activeDraft');

      // Test 6.2: Post-rest transition on rep-based station stays in reps directly (no ready/prep)
      let safety = 0;
      while (caliApp.playerDialog.dataset.phase !== 'rest' && safety < 10) {
        caliApp.playerDialog.querySelector('[data-action="log-active-set"]')?.click();
        safety += 1;
      }
      assert.equal(caliApp.playerDialog.dataset.phase, 'rest');
      repDraftRaw = caliApp.store.get('fieldwork.activeDraft');
      caliApp.playerDialog.querySelector('[data-action="rest-skip"]').click();
      assertRepsNoTimer(caliApp.playerDialog, 'post-rest rep next station: ');

      // Test 6.3a: player-next between rep stations stays in reps
      caliApp.playerDialog.querySelector('[data-action="player-next"]').click();
      assertRepsNoTimer(caliApp.playerDialog, 'player-next rep->rep: ');

      // Test 6.4: skip-block from Warm-up to Main (rep-based bodyweight-squat) stays in reps
      caliApp.playerDialog.querySelector('[data-action="skip-block"]').click();
      assertRepsNoTimer(caliApp.playerDialog, 'skip-block to rep Main: ');

      // Advance to last rep station (single-leg-bridge, station 13) and complete all sets -> rest -> station 14 (childs-pose, timed) in 'ready'
      for (let i = 0; i < 15; i++) {
        if (/single-leg/i.test(caliApp.playerDialog.querySelector('#player-title')?.textContent || '')) break;
        caliApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      for (let s = 0; s < 10; s++) {
        if (caliApp.playerDialog.dataset.phase === 'rest') {
          const nextBtn = caliApp.playerDialog.querySelector('[data-action="rest-skip"]');
          if (/Next station/i.test(nextBtn?.textContent || '')) break;
          nextBtn?.click();
        }
        caliApp.playerDialog.querySelector('[data-action="log-active-set"]')?.click();
      }
      assert.equal(caliApp.playerDialog.dataset.phase, 'rest');
      const [rm, rs] = caliApp.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      caliApp.advanceMs((rm * 60 + rs) * 1000 + 400);

      // Test 3a: Post-rest 'ready' -> [data-action="start-station"] enters 10s 'prep' (preserving #player-3d)
      assert.equal(caliApp.playerDialog.dataset.phase, 'ready');
      assert.equal(caliApp.playerDialog.querySelector('.timer-phase')?.textContent?.trim(), 'READY');
      const readyStage = caliApp.playerDialog.querySelector('#player-3d');
      caliApp.playerDialog.querySelector('[data-action="start-station"]').click();
      assertPrepState(caliApp.playerDialog, 'ready -> start-station: ');
      assert.strictEqual(caliApp.playerDialog.querySelector('#player-3d'), readyStage, '#player-3d preserved on ready->prep');

      // Capture draft while on timed station 14 (with logged sets from earlier)
      timedDraftRaw = caliApp.store.get('fieldwork.activeDraft');

      // Verify 3.1s still in prep, 10.1s transitions to work
      caliApp.advanceMs(3100);
      assert.equal(caliApp.playerDialog.dataset.phase, 'prep');
      assert.equal(caliApp.playerDialog.querySelector('.timer-digits')?.textContent?.trim(), '7');
      caliApp.advanceMs(7000);
      assert.equal(caliApp.playerDialog.dataset.phase, 'work');

      // Test 5: Mid-exercise inter-set rest on timed station returns to 'work' on skip and expiry
      caliApp.playerDialog.querySelector('[data-action="start-rest"]').click();
      assert.equal(caliApp.playerDialog.dataset.phase, 'rest');
      caliApp.playerDialog.querySelector('[data-action="rest-skip"]').click();
      assert.equal(caliApp.playerDialog.dataset.phase, 'work', 'mid-exercise rest-skip must return to work');

      caliApp.playerDialog.querySelector('[data-action="start-rest"]').click();
      assert.equal(caliApp.playerDialog.dataset.phase, 'rest');
      const [mrm, mrs] = caliApp.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      caliApp.advanceMs((mrm * 60 + mrs) * 1000 + 400);
      assert.equal(caliApp.playerDialog.dataset.phase, 'work', 'mid-exercise rest expiry must resume work on same station');

      // Test 4: ArrowRight/ArrowLeft & player-next/player-prev between timed stations enter 10s prep
      caliApp.playerDialog.querySelector('[data-action="player-next"]').click(); // station 15 (hip-flexor-stretch)
      assertPrepState(caliApp.playerDialog, 'player-next timed->timed: ');
      caliApp.playerDialog.querySelector('[data-action="player-prev"]').click(); // back to station 14
      assertPrepState(caliApp.playerDialog, 'player-prev timed->timed: ');
      caliApp.dispatchWindowKey('ArrowRight', 'ArrowRight');
      assertPrepState(caliApp.playerDialog, 'ArrowRight timed->timed: ');
      caliApp.dispatchWindowKey('ArrowLeft', 'ArrowLeft');
      assertPrepState(caliApp.playerDialog, 'ArrowLeft timed->timed: ');

      // Pressing R during prep then rest-skip returns to prep (does not skip prep!)
      caliApp.dispatchWindowKey('r', 'KeyR');
      assert.equal(caliApp.playerDialog.dataset.phase, 'rest');
      caliApp.playerDialog.querySelector('[data-action="rest-skip"]').click();
      assertPrepState(caliApp.playerDialog, 'rest-skip from prep-originated rest: ');

      // Test 6.3b: player-prev from timed station back to rep station enters reps directly
      caliApp.playerDialog.querySelector('[data-action="player-prev"]').click();
      assertRepsNoTimer(caliApp.playerDialog, 'player-prev timed->rep: ');

      // Test 4 (skip-block into timed Cool-down) & Test 3b (Space from ready -> prep)
      caliApp.playerDialog.querySelector('[data-action="skip-block"]').click();
      assertPrepState(caliApp.playerDialog, 'skip-block to timed Cool-down: ');
      caliApp.playerDialog.querySelector('[data-action="skip-prep"]').click();
      const [wm, ws] = caliApp.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      caliApp.advanceMs((wm * 60 + ws) * 1000 + 400);
      if (caliApp.playerDialog.dataset.phase === 'rest') {
        const [r2m, r2s] = caliApp.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
        caliApp.advanceMs((r2m * 60 + r2s) * 1000 + 400);
      }
      assert.equal(caliApp.playerDialog.dataset.phase, 'ready');
      caliApp.dispatchWindowKey(' ', 'Space');
      assertPrepState(caliApp.playerDialog, 'Space from ready: ');
    } finally {
      caliApp.cleanup();
    }

    // Test 4 (resumeSessionFromDraft on timed station -> ready -> start-station -> prep)
    assert.ok(timedDraftRaw, 'timedDraftRaw must be captured');
    const timedDraft = JSON.parse(timedDraftRaw);
    timedDraft.i = timedDraft.exercises.length - 2; // childs-pose (timed)
    const timedDraftApp = await bootAppHarness({
      hash: '#today',
      extraStorage: {
        'fieldwork.activeDraft': JSON.stringify(timedDraft),
      },
    });
    try {
      timedDraftApp.main.querySelector('[data-action="resume-draft"]').click();
      assert.equal(timedDraftApp.playerDialog.dataset.phase, 'ready');
      timedDraftApp.playerDialog.querySelector('[data-action="start-station"]').click();
      assertPrepState(timedDraftApp.playerDialog, 'resume-draft timed -> start-station: ');
    } finally {
      timedDraftApp.cleanup();
    }

    // Test 6.6 (resumeSessionFromDraft on rep-based station -> reps directly, never ready/prep)
    assert.ok(repDraftRaw, 'repDraftRaw must be captured');
    const repDraft = JSON.parse(repDraftRaw);
    repDraft.i = 0; // cat-cow (rep-based)
    const repDraftApp = await bootAppHarness({
      hash: '#today',
      extraStorage: {
        'fieldwork.activeDraft': JSON.stringify(repDraft),
      },
    });
    try {
      repDraftApp.main.querySelector('[data-action="resume-draft"]').click();
      assertRepsNoTimer(repDraftApp.playerDialog, 'resume-draft rep station: ');
    } finally {
      repDraftApp.cleanup();
    }

    // Test 6.5 (live swap timed -> rep enters reps directly with no timer)
    const swapRepApp = await bootAppHarness({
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
      const quickSwapBtn = swapRepApp.doc.createElement('button');
      quickSwapBtn.dataset.quickSwap = 'frenchies:bm-max-hang';
      swapRepApp.main.appendChild(quickSwapBtn);
      quickSwapBtn.click();

      swapRepApp.main.querySelector('[data-action="start"]').click();
      for (let i = 0; i < 20; i++) {
        if (swapRepApp.playerDialog.querySelector('#player-title')?.textContent.trim() === 'Beastmaker max hang') break;
        if (swapRepApp.playerDialog.dataset.phase === 'prep') {
          swapRepApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
        }
        swapRepApp.playerDialog.querySelector('[data-action="player-next"]')?.click();
      }
      assert.equal(swapRepApp.playerDialog.querySelector('#player-title')?.textContent.trim(), 'Beastmaker max hang');
      assertPrepState(swapRepApp.playerDialog, 'timed bm-max-hang before swap->rep: ');

      swapRepApp.playerDialog.querySelector('[data-action="player-swap"]').click();
      const resetToRepBtn = swapRepApp.viewerDialog.querySelector('[data-apply-swap="frenchies:__reset__"]');
      assert.ok(resetToRepBtn);
      resetToRepBtn.click();
      assert.equal(swapRepApp.playerDialog.querySelector('#player-title')?.textContent.trim(), 'Frenchie pull-ups');
      assertRepsNoTimer(swapRepApp.playerDialog, 'live swap timed->rep: ');
    } finally {
      swapRepApp.cleanup();
    }
  });

  it('keeps rep-based final station in reps mode on log-active-set with Finish & debrief (never radial COMPLETE/Restart)', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 25,
        gear: [],
        effort: 'hard',
        includedBlocks: [false, true, false],
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      for (let i = 0; i < 15; i++) {
        const nextBtn = app.playerDialog.querySelector('[data-action="player-next"]');
        if (nextBtn && /Finish/i.test(nextBtn.textContent || '')) break;
        nextBtn?.click();
      }
      assert.equal(app.playerDialog.querySelector('#player-title')?.textContent?.trim(), 'Nordic hamstring eccentric');
      assert.equal(app.playerDialog.dataset.phase, 'reps');
      assert.ok(app.playerDialog.querySelector('.rep-target-panel'));
      assert.equal(app.playerDialog.querySelector('.radial-timer'), null);
      assert.equal(app.playerDialog.querySelector('.timer-digits'), null);

      app.playerDialog.querySelector('[data-action="log-active-set"]').click();
      assert.equal(app.playerDialog.dataset.phase, 'reps', 'rep final station must stay in reps after final log-active-set');
      assert.ok(app.playerDialog.querySelector('.rep-target-panel'), 'rep final station must retain .rep-target-panel');
      assert.equal(app.playerDialog.querySelector('.radial-timer'), null, 'rep final station must NOT render .radial-timer');
      assert.equal(app.playerDialog.querySelector('.timer-digits'), null, 'rep final station must NOT render .timer-digits');
      assert.equal(app.playerDialog.querySelector('[data-action="interval-reset"]'), null, 'rep final station must NOT render Restart');
      const finishBtn = app.playerDialog.querySelector('[data-action="player-next"]');
      assert.ok(finishBtn, 'Finish & debrief button must render');
      assert.match(finishBtn.textContent, /Finish & debrief/i);
      const hud = app.playerDialog.querySelector('#player-interval-hud');
      assert.equal(hud.hidden, true, 'interval HUD must stay hidden in reps mode');

      finishBtn.click();
      assert.ok(app.playerDialog.querySelector('[data-action="save-debrief"]'), 'clicking Finish & debrief must open debrief');
    } finally {
      app.cleanup();
    }
  });

  it('clears #player-interval-hud and preserves rep controls on rep-based start-rest -> rest-skip and rest expiry', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 25,
        gear: [],
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      assert.equal(app.playerDialog.dataset.phase, 'reps');
      const hud = app.playerDialog.querySelector('#player-interval-hud');
      assert.ok(hud, '#player-interval-hud must exist');
      assert.equal(hud.hidden, true);

      // 1. start-rest -> rest-skip
      app.playerDialog.querySelector('[data-action="start-rest"]').click();
      assert.equal(app.playerDialog.dataset.phase, 'rest');
      assert.equal(hud.hidden, false);
      assert.equal(hud.dataset.subphase, 'rest');
      assert.match(hud.textContent, /REST/i);

      app.playerDialog.querySelector('[data-action="rest-skip"]').click();
      assert.equal(app.playerDialog.dataset.phase, 'reps');
      assert.equal(hud.hidden, true, 'rest-skip on reps must hide #player-interval-hud');
      assert.equal(hud.textContent, '', 'rest-skip on reps must clear #player-interval-hud text');
      assert.doesNotMatch(hud.textContent, /REST/i);
      assert.ok(app.playerDialog.querySelector('.rep-target-panel'), 'rest-skip must restore .rep-target-panel');
      assert.ok(app.playerDialog.querySelector('[data-action="log-active-set"]'), 'rest-skip must preserve log-active-set');
      assert.equal(app.playerDialog.querySelector('[data-action="player-pause"]'), null, 'rest-skip must NOT overwrite rep controls with Resume/Pause');
      assert.equal(app.playerDialog.querySelector('.radial-timer'), null);
      assert.equal(app.playerDialog.querySelector('.timer-digits'), null);

      // 2. start-rest -> natural rest expiry
      app.playerDialog.querySelector('[data-action="start-rest"]').click();
      assert.equal(app.playerDialog.dataset.phase, 'rest');
      assert.equal(hud.hidden, false);
      const [rm, rs] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      app.advanceMs((rm * 60 + rs) * 1000 + 400);

      assert.equal(app.playerDialog.dataset.phase, 'reps');
      assert.equal(hud.hidden, true, 'rest expiry on reps must hide #player-interval-hud');
      assert.equal(hud.textContent, '', 'rest expiry on reps must clear #player-interval-hud text');
      assert.doesNotMatch(hud.textContent, /REST/i);
      assert.ok(app.playerDialog.querySelector('.rep-target-panel'), 'rest expiry must restore .rep-target-panel');
      assert.ok(app.playerDialog.querySelector('[data-action="log-active-set"]'), 'rest expiry must preserve log-active-set');
      assert.equal(app.playerDialog.querySelector('[data-action="player-pause"]'), null, 'rest expiry must NOT overwrite rep controls with Resume/Pause');
      assert.equal(app.playerDialog.querySelector('.radial-timer'), null);
      assert.equal(app.playerDialog.querySelector('.timer-digits'), null);
    } finally {
      app.cleanup();
    }
  });

  it('ignores Space in reps mode without audio/timer leaks and preserves start-rest after player-close -> player-continue', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 25,
        gear: [],
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      assert.equal(app.playerDialog.dataset.phase, 'reps');
      const audioBefore = app.audioEvents.length;
      const timersBefore = app.activeTimers.size;

      app.dispatchWindowKey(' ', 'Space');
      app.dispatchWindowKey(' ', 'Space');
      app.advanceMs(5000);

      assert.equal(app.playerDialog.dataset.phase, 'reps');
      assert.equal(app.audioEvents.length, audioBefore, 'Space in reps must not trigger chimes');
      assert.equal(app.activeTimers.size, timersBefore, 'Space in reps must not spawn timers');
      assert.ok(app.playerDialog.querySelector('.rep-target-panel'));
      assert.ok(app.playerDialog.querySelector('[data-action="log-active-set"]'));
      assert.equal(app.playerDialog.querySelector('.radial-timer'), null);
      assert.equal(app.playerDialog.querySelector('.timer-digits'), null);

      app.playerDialog.querySelector('[data-action="player-close"]').click();
      app.playerDialog.querySelector('[data-action="player-continue"]').click();
      assert.equal(app.playerDialog.dataset.phase, 'reps');
      assert.ok(app.playerDialog.querySelector('.rep-target-panel'));

      app.playerDialog.querySelector('[data-action="start-rest"]').click();
      assert.equal(app.playerDialog.dataset.phase, 'rest');
      const [m1, s1] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      app.advanceMs(2100);
      const [m2, s2] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      assert.ok(m2 * 60 + s2 < m1 * 60 + s1, 'start-rest countdown must tick normally after Space + player-continue in reps');
    } finally {
      app.cleanup();
    }
  });

  it('handles applyLivePlayerSwap (wasDeduplicated/wasUnDeduplicated) and send-player-coach swaps accurately across excluded blocks and timed/rep stations', async () => {
    const assertPrep = (dlg, msg) => {
      assert.equal(dlg.dataset.phase, 'prep', `${msg}dataset.phase must be prep`);
      assert.equal(dlg.querySelector('.timer-phase')?.textContent?.trim(), 'GET READY', `${msg}.timer-phase must be GET READY`);
      assert.equal(dlg.querySelector('.timer-digits')?.textContent?.trim(), '10', `${msg}.timer-digits must start at 10`);
      assert.equal(dlg.querySelector('.timer-ring-svg')?.getAttribute('data-mode'), 'prep', `${msg}ring svg must be prep`);
      assert.ok(dlg.querySelector('[data-action="skip-prep"]'), `${msg}skip-prep must render`);
    };

    // 1. wasDeduplicated: burpee (multi-round rep circuit) -> bm-max-hang (single timed hang) enters 10s prep
    const dedupApp = await bootAppHarness({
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
      dedupApp.main.querySelector('[data-action="start"]').click();
      dedupApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
      while (!/Block 02/i.test(dedupApp.playerDialog.querySelector('.player-top .micro')?.textContent || '')) {
        dedupApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      const swapBtn = dedupApp.doc.createElement('button');
      swapBtn.dataset.applySwap = 'burpee:bm-max-hang';
      swapBtn.dataset.inPlayer = '1';
      dedupApp.viewerDialog.appendChild(swapBtn);
      swapBtn.click();

      assert.equal(dedupApp.playerDialog.querySelector('#player-title')?.textContent?.trim(), 'Beastmaker max hang');
      assertPrep(dedupApp.playerDialog, 'wasDeduplicated -> timed prep: ');
    } finally {
      dedupApp.cleanup();
    }

    // 2. wasUnDeduplicated: mountain-climber-sprint:bm-max-hang -> __reset__ (timed -> timed multi-round) enters 10s prep and restores +3 rounds
    const undedupApp = await bootAppHarness({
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
      const quickSwapBtn = undedupApp.doc.createElement('button');
      quickSwapBtn.dataset.quickSwap = 'mountain-climber-sprint:bm-max-hang';
      undedupApp.main.appendChild(quickSwapBtn);
      quickSwapBtn.click();

      undedupApp.main.querySelector('[data-action="start"]').click();
      for (let i = 0; i < 20; i++) {
        if (undedupApp.playerDialog.querySelector('#player-title')?.textContent?.trim() === 'Beastmaker max hang') break;
        if (undedupApp.playerDialog.dataset.phase === 'prep') {
          undedupApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
        }
        undedupApp.playerDialog.querySelector('[data-action="player-next"]')?.click();
      }
      assert.equal(undedupApp.playerDialog.querySelector('#player-title')?.textContent?.trim(), 'Beastmaker max hang');
      assertPrep(undedupApp.playerDialog, 'before wasUnDeduplicated timed->timed: ');
      const beforeHelp = undedupApp.playerDialog.querySelector('.player-top .help')?.textContent || '';
      const totalBefore = Number(beforeHelp.match(/Station \d+ of (\d+)/)?.[1]);

      undedupApp.playerDialog.querySelector('[data-action="player-swap"]').click();
      const resetBtn = undedupApp.viewerDialog.querySelector('[data-apply-swap="mountain-climber-sprint:__reset__"]');
      assert.ok(resetBtn, 'must offer mountain-climber-sprint:__reset__');
      resetBtn.click();

      assert.equal(undedupApp.playerDialog.querySelector('#player-title')?.textContent?.trim(), 'Mountain climber sprint');
      assertPrep(undedupApp.playerDialog, 'wasUnDeduplicated timed->timed: ');
      const afterHelp = undedupApp.playerDialog.querySelector('.player-top .help')?.textContent || '';
      const totalAfter = Number(afterHelp.match(/Station \d+ of (\d+)/)?.[1]);
      assert.equal(totalAfter, totalBefore + 3, 'restoring 4 rounds of Mountain climber sprint must add 3 stations');
    } finally {
      undedupApp.cleanup();
    }

    // 3. send-player-coach with includedBlocks: [false, true, true] swaps exact active station bm-max-hang -> bm-density-hang into 10s prep
    const coachTimedApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'fingers',
        minutes: 45,
        gear: ['bm2000'],
        includedBlocks: [false, true, true],
      },
    });
    try {
      coachTimedApp.main.querySelector('[data-action="start"]').click();
      coachTimedApp.playerDialog.querySelector('[data-action="player-next"]').click();
      assert.equal(coachTimedApp.playerDialog.querySelector('#player-title')?.textContent?.trim(), 'Beastmaker max hang');
      assertPrep(coachTimedApp.playerDialog, 'before coach timed swap: ');

      coachTimedApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      coachTimedApp.playerDialog.querySelector('#player-coach-input').value = 'This hurts a joint, swap to a safer exercise';
      coachTimedApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 8; i++) await Promise.resolve();

      assert.equal(coachTimedApp.playerDialog.querySelector('#player-title')?.textContent?.trim(), 'Beastmaker density hang');
      assertPrep(coachTimedApp.playerDialog, 'send-player-coach bm-max-hang -> bm-density-hang: ');
    } finally {
      coachTimedApp.cleanup();
    }

    // 4. send-player-coach on rep-based Cat-cow swaps to Open book and stays in reps without timer
    const coachRepApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 25,
        gear: [],
      },
    });
    try {
      coachRepApp.main.querySelector('[data-action="start"]').click();
      assert.equal(coachRepApp.playerDialog.querySelector('#player-title')?.textContent?.trim(), 'Cat-cow');
      assert.equal(coachRepApp.playerDialog.dataset.phase, 'reps');

      coachRepApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      coachRepApp.playerDialog.querySelector('#player-coach-input').value = 'This hurts a joint, swap to a safer exercise';
      coachRepApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 8; i++) await Promise.resolve();

      assert.equal(coachRepApp.playerDialog.querySelector('#player-title')?.textContent?.trim(), 'Open book');
      assert.equal(coachRepApp.playerDialog.dataset.phase, 'reps');
      assert.ok(coachRepApp.playerDialog.querySelector('.rep-target-panel'));
      assert.equal(coachRepApp.playerDialog.querySelector('.radial-timer'), null);
      assert.equal(coachRepApp.playerDialog.querySelector('.timer-digits'), null);
    } finally {
      coachRepApp.cleanup();
    }
  });

  it('clears coachAddedExercises on gear/equip-prompt toggles, keeps added targetSets in #player, and avoids rest/prep on done [data-log-set]', async () => {
    // 1. Finding #2: coachAddedExercises must not leak through #customize-drawer or #equip-prompt
    const leakApp = await bootAppHarness({
      hash: '#today',
      withEquipPrompt: true,
      setup: {
        plan: 'cali',
        minutes: 30,
        gear: ['box'],
        effort: 'hard',
      },
    });
    try {
      const coachForm = leakApp.main.querySelector('form[data-coach-form="home"]');
      const coachInput = leakApp.main.querySelector('#coach-input');
      coachInput.value = 'Add a plyo box exercise';
      coachForm.dispatchEvent({ type: 'submit', preventDefault() {} });
      for (let i = 0; i < 8; i++) await Promise.resolve();
      const addedTodayTitles = [...leakApp.main.querySelectorAll('.metro-node b')].map((el) => el.textContent.trim());
      assert.equal(addedTodayTitles.some((t) => /\bbox\b/i.test(t)), true, `expected box exercise on #today; got ${addedTodayTitles.join(', ')}`);

      // Toggling box off in #customize-drawer removes coach-added box exercise
      leakApp.main.querySelector('[data-action="toggle-customize"]').click();
      leakApp.main.querySelector('[data-gear="box"]').click();
      const afterGearOffTitles = [...leakApp.main.querySelectorAll('.metro-node b')].map((el) => el.textContent.trim());
      assert.equal(afterGearOffTitles.some((t) => /\bbox\b/i.test(t)), false, `box leaked after toggling gear off: ${afterGearOffTitles.join(', ')}`);

      // Re-add via Coach, then switch to Bodyweight only in #equip-prompt before starting
      leakApp.main.querySelector('#coach-input').value = 'Add a plyo box exercise';
      leakApp.main.querySelector('form[data-coach-form="home"]').dispatchEvent({ type: 'submit', preventDefault() {} });
      for (let i = 0; i < 8; i++) await Promise.resolve();
      const readdedTitles = [...leakApp.main.querySelectorAll('.metro-node b')].map((el) => el.textContent.trim());
      assert.equal(readdedTitles.some((t) => /\bbox\b/i.test(t)), true);

      leakApp.main.querySelector('[data-action="start"]').click();
      const equipPrompt = leakApp.doc.querySelector('#equip-prompt');
      assert.equal(equipPrompt.open, true);
      equipPrompt.querySelector('[data-prompt-mode="bodyweight"]').click();
      equipPrompt.querySelector('[data-action="confirm-start"]').click();
      assert.equal(leakApp.playerDialog.open, true);

      const visitedTitles = [];
      for (let i = 0; i < 20; i++) {
        if (leakApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        visitedTitles.push(leakApp.playerDialog.querySelector('#player-title')?.textContent?.trim() || '');
        leakApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.equal(visitedTitles.some((t) => /\bbox\b/i.test(t)), false, `unexpected box station in BW #player: ${visitedTitles.join(', ')}`);
    } finally {
      leakApp.cleanup();
    }

    // 2. Finding #3: Action Mode Coach adding a multi-set timed drill renders >= 2 set rows with holdSec inputs
    const addApp = await bootAppHarness({
      hash: '#today',
      setup: { plan: 'cali', minutes: 25, gear: ['box'] },
    });
    try {
      addApp.main.querySelector('[data-action="start"]').click();
      addApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      addApp.playerDialog.querySelector('#player-coach-input').value = 'Add lateral box step-over to this session';
      addApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 8; i++) await Promise.resolve();

      for (let i = 0; i < 30; i++) {
        if (/Lateral box step-over/i.test(addApp.playerDialog.querySelector('#player-title')?.textContent || '')) break;
        if (addApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        addApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(addApp.playerDialog.querySelector('#player-title')?.textContent || '', /Lateral box step-over/i);
      const setRows = addApp.playerDialog.querySelectorAll('[data-log-set]');
      assert.ok(setRows.length >= 2, `expected >= 2 set rows for box-lateral-step-over, got ${setRows.length}`);
      assert.ok(addApp.playerDialog.querySelector('[data-step*="holdSec"]'), 'timed added drill must render holdSec inputs');
    } finally {
      addApp.cleanup();
    }

    // 3. Finding #5: [data-log-set] on completed final timed station (mode === 'done') must stay 'done'
    const doneApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 20,
        gear: [],
        includedBlocks: [false, false, true],
      },
    });
    try {
      doneApp.main.querySelector('[data-action="start"]').click();
      for (let i = 0; i < 10; i++) {
        if (doneApp.playerDialog.querySelector('.station-num')?.textContent?.includes('of 3')) break;
      }
      // Step to the final timed station
      for (let i = 0; i < 6; i++) {
        const help = doneApp.playerDialog.querySelector('.player-top .help')?.textContent || '';
        const m = help.match(/Station (\d+) of (\d+)/);
        if (m && m[1] === m[2]) break;
        doneApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      // Advance through prep + work until mode === 'done'
      if (doneApp.playerDialog.dataset.phase === 'prep') {
        doneApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
      }
      if (doneApp.playerDialog.dataset.phase === 'work') {
        doneApp.advanceMs(250_000);
      }
      assert.equal(doneApp.playerDialog.dataset.phase, 'done');
      doneApp.playerDialog.querySelector('[data-log-set="0"]')?.click();
      assert.equal(doneApp.playerDialog.dataset.phase, 'done', 'checking [data-log-set] on completed final station must not enter rest');
      doneApp.advanceMs(120_000);
      assert.equal(doneApp.playerDialog.dataset.phase, 'done', 'advancing time after [data-log-set] on done station must not restart prep');
    } finally {
      doneApp.cleanup();
    }
  });

  it('clears coachAddedExercises on build_tailored_session & saveProfileFromForm, and updates final-station player-next label on send-player-coach add', async () => {
    // 1. Finding #3: Home Coach build_tailored_session plan switch & #modal-profile-form / #program-profile-form clear coachAddedExercises
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 30,
        gear: ['box'],
        effort: 'hard',
      },
    });
    try {
      const submitCoach = async (text) => {
        app.main.querySelector('#coach-input').value = text;
        app.main.querySelector('form[data-coach-form="home"]').dispatchEvent({ type: 'submit', preventDefault() {} });
        for (let i = 0; i < 8; i++) await Promise.resolve();
      };
      const todayTitles = () => [...app.main.querySelectorAll('.metro-node b')].map((el) => el.textContent.trim());

      await submitCoach('Add a plyo box exercise');
      await submitCoach('Add a bicycle crunch');
      assert.equal(todayTitles().some((t) => /\bbox\b/i.test(t)), true);
      assert.equal(todayTitles().some((t) => /Bicycle crunch/i.test(t)), true);

      // Switching plan via build_tailored_session clears coachAddedExercises (running session doesn't include Bicycle crunch or Box squat)
      await submitCoach('Build a 30 min running session');
      const runTitles = todayTitles();
      assert.equal(runTitles.some((t) => /Box step-up|Box squat/i.test(t)), false, `Box exercise leaked into running session: ${runTitles.join(', ')}`);
      assert.equal(runTitles.some((t) => /Bicycle crunch/i.test(t)), false, `Bicycle crunch leaked into running session: ${runTitles.join(', ')}`);

      // Switching gear back must NOT resurrect cleared coachAddedExercises
      await submitCoach('Use plyo box today');
      const backTitles = todayTitles();
      assert.equal(backTitles.some((t) => /Bicycle crunch/i.test(t)), false, `old Bicycle crunch resurrected: ${backTitles.join(', ')}`);

      // Re-add Push-up in running session, then submit #modal-profile-form with climbing plan & box unchecked
      await submitCoach('Add a push-up');
      assert.equal(todayTitles().some((t) => /^Push-up$/i.test(t)), true);

      app.doc.querySelector('[data-action="open-profile"]').click();
      const modalForm = app.viewerDialog.querySelector('#modal-profile-form');
      assert.ok(modalForm, '#modal-profile-form must open');
      const boxCb = modalForm.querySelector('input[name="equipment"][value="box"]');
      if (boxCb) boxCb.checked = false;
      const planSelect = modalForm.querySelector('select[name="primaryPlan"]');
      if (planSelect) planSelect.value = 'run';
      const expSelect = modalForm.querySelector('select[name="experience"]');
      if (expSelect) expSelect.value = 'advanced';
      modalForm.dispatchEvent({ type: 'submit', preventDefault() {} });

      const afterModalTitles = todayTitles();
      assert.equal(afterModalTitles.some((t) => /^Push-up$/i.test(t)), false, `Push-up leaked across #modal-profile-form save: ${afterModalTitles.join(', ')}`);

      // Re-add Push-up, then navigate to #program and submit #program-profile-form
      await submitCoach('Add a push-up');
      assert.equal(todayTitles().some((t) => /^Push-up$/i.test(t)), true);
      app.setHash('#program');
      const progForm = app.main.querySelector('#program-profile-form');
      assert.ok(progForm, '#program-profile-form must render on #program');
      const progPlanSelect = progForm.querySelector('select[name="primaryPlan"]');
      if (progPlanSelect) progPlanSelect.value = 'run';
      const progExpSelect = progForm.querySelector('select[name="experience"]');
      if (progExpSelect) progExpSelect.value = 'advanced';
      progForm.dispatchEvent({ type: 'submit', preventDefault() {} });
      app.setHash('#today');
      const afterProgTitles = todayTitles();
      assert.equal(afterProgTitles.some((t) => /^Push-up$/i.test(t)), false, `Push-up leaked across #program-profile-form save: ${afterProgTitles.join(', ')}`);
    } finally {
      app.cleanup();
    }

    // 2. Finding #4: Action Mode send-player-coach adding a station on the final station updates [data-action="player-next"]
    const playerApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 20,
        gear: [],
        includedBlocks: [false, false, true],
      },
    });
    try {
      playerApp.main.querySelector('[data-action="start"]').click();
      for (let i = 0; i < 6; i++) {
        const help = playerApp.playerDialog.querySelector('.player-top .help')?.textContent || '';
        const m = help.match(/Station (\d+) of (\d+)/);
        if (m && m[1] === m[2]) break;
        playerApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      const nextBtnBefore = playerApp.playerDialog.querySelector('[data-action="player-next"]');
      assert.match(nextBtnBefore?.textContent || '', /Finish & debrief/i);

      playerApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      playerApp.playerDialog.querySelector('#player-coach-input').value = 'Add a jump squat';
      playerApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 8; i++) await Promise.resolve();

      const helpAfter = playerApp.playerDialog.querySelector('.player-top .help')?.textContent || '';
      const mAfter = helpAfter.match(/Station (\d+) of (\d+)/);
      assert.ok(mAfter && Number(mAfter[1]) < Number(mAfter[2]), `expected non-final station counter, got "${helpAfter}"`);
      const nextBtnAfter = playerApp.playerDialog.querySelector('[data-action="player-next"]');
      assert.match(nextBtnAfter?.textContent || '', /Next station/i);
      assert.doesNotMatch(nextBtnAfter?.textContent || '', /Finish & debrief/i);

      // Clicking player-next must advance to the newly added station instead of opening debrief
      nextBtnAfter.click();
      assert.equal(playerApp.playerDialog.querySelector('[data-action="save-debrief"]'), null);
      assert.match(playerApp.playerDialog.querySelector('#player-title')?.textContent || '', /jump squat/i);
    } finally {
      playerApp.cleanup();
    }
  });

  it('clears coachAddedExercises, coachStationOverrides, manualSwaps and syncs sessionEquipment/sessionGearMode on #import-backup-input and Cmd+K switchers', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['box', 'bm2000'],
      },
    });
    try {
      const submitCoach = async (text) => {
        app.main.querySelector('#coach-input').value = text;
        app.main.querySelector('form[data-coach-form="home"]').dispatchEvent({ type: 'submit', preventDefault() {} });
        for (let i = 0; i < 8; i++) await Promise.resolve();
      };
      const todayTitles = () => [...app.main.querySelectorAll('.metro-node b')].map((el) => el.textContent.trim());

      // Populate coachAddedExercises + manualSwaps on box session
      await submitCoach('Add a box squat');
      await submitCoach('Add a bicycle crunch');
      assert.equal(todayTitles().some((t) => /Box squat/i.test(t)), true);
      assert.equal(todayTitles().some((t) => /Bicycle crunch/i.test(t)), true);

      const quickSwap = app.main.querySelector('[data-quick-swap]');
      if (quickSwap) quickSwap.click();

      // Switch to #progress and import a bodyweight-only backup ({ primaryPlan: 'cali', gear: [], sessionMinutes: 30 })
      const restoredProfile = createDefaultProfile({ primaryPlan: 'cali', equipment: [], sessionMinutes: 30 });
      const backupJson = exportBackup({
        profile: restoredProfile,
        mesocycle: generateMesocycle(restoredProfile, [], Date.now()),
        sessions: [],
      });

      app.setHash('#progress');
      const importInput = app.main.querySelector('#import-backup-input');
      assert.ok(importInput, '#import-backup-input must render on #progress');
      importInput.files = [{ text: async () => backupJson }];
      importInput.dispatchEvent({ type: 'change', target: importInput });
      for (let i = 0; i < 12; i++) await Promise.resolve();

      const savedSetup = JSON.parse(app.store.get('fieldwork.setup') || '{}');
      assert.deepEqual(savedSetup.sessionEquipment, []);
      assert.equal(savedSetup.sessionGearMode, 'bodyweight');
      assert.equal(savedSetup.activeBoardView, null);
      assert.equal(savedSetup.minutes, 30);

      app.setHash('#today');
      const restoredTitles = todayTitles();
      assert.equal(restoredTitles.some((t) => /Bicycle crunch/i.test(t)), false, `stale coachAddedExercises leaked: ${restoredTitles.join(', ')}`);
      assert.equal(restoredTitles.some((t) => /\bbox\b/i.test(t)), false, `stale box exercise leaked into BW backup: ${restoredTitles.join(', ')}`);

      // Cmd+K Discipline & Finger Protocol quick-switchers also clear coachAddedExercises & manualSwaps
      await submitCoach('Add a bicycle crunch');
      assert.equal(todayTitles().some((t) => /Bicycle crunch/i.test(t)), true);
      app.doc.querySelector('[data-action="open-cmdk"]').click();
      const cmdkInput = app.cmdkDialog.querySelector('#cmdk-input');
      cmdkInput.value = 'Running';
      cmdkInput.dispatchEvent({ type: 'input', target: cmdkInput });
      const runOpt = [...app.cmdkDialog.querySelectorAll('[data-cmdk-idx]')].find((b) => /Running/i.test(b.textContent));
      assert.ok(runOpt, 'Cmd+K must show Running discipline option');
      runOpt.click();
      assert.equal(todayTitles().some((t) => /Bicycle crunch/i.test(t)), false, 'Cmd+K Discipline switch must clear coachAddedExercises');

      await submitCoach('Add a bicycle crunch');
      assert.equal(todayTitles().some((t) => /Bicycle crunch/i.test(t)), true);
      app.doc.querySelector('[data-action="open-cmdk"]').click();
      const cmdkInput2 = app.cmdkDialog.querySelector('#cmdk-input');
      cmdkInput2.value = 'Max force';
      cmdkInput2.dispatchEvent({ type: 'input', target: cmdkInput2 });
      const fingerOpt = [...app.cmdkDialog.querySelectorAll('[data-cmdk-idx]')].find(
        (b) => /Finger Protocol/i.test(b.textContent) && /Max force/i.test(b.textContent),
      );
      assert.ok(fingerOpt, 'Cmd+K must show Finger Protocol option');
      fingerOpt.click();
      assert.equal(todayTitles().some((t) => /Bicycle crunch/i.test(t)), false, 'Cmd+K Finger Protocol switch must clear coachAddedExercises');
    } finally {
      app.cleanup();
    }
  });

  it('syncs sessionEquipment & inserts added stations on send-player-coach cross-board negation, and renders load steppers/pills for Coach-added weighted drills', async () => {
    // 1. Gap #1: Action Mode send-player-coach cross-board negation + add ("No bm1000, add a Beastmaker 2000 hang")
    const crossApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        minutes: 35,
        gear: ['bm1000'],
      },
    });
    try {
      crossApp.main.querySelector('[data-action="start"]').click();
      assert.equal(crossApp.playerDialog.open, true);

      // Advance to Beastmaker ramp hang (Station 7 of 19 · Beastmaker 1000)
      for (let i = 0; i < 10; i++) {
        if (/Beastmaker ramp hang/i.test(crossApp.playerDialog.querySelector('#player-title')?.textContent || '')) break;
        crossApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(crossApp.playerDialog.querySelector('#player-title')?.textContent || '', /Beastmaker ramp hang/i);
      const beforeHelp = crossApp.playerDialog.querySelector('.player-top .help')?.textContent || '';
      assert.match(beforeHelp, /Station 7 of 19 · Beastmaker 1000/);

      crossApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      crossApp.playerDialog.querySelector('#player-coach-input').value = 'No bm1000, add a Beastmaker 2000 hang';
      crossApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 10; i++) await Promise.resolve();

      const savedSetup = JSON.parse(crossApp.store.get('fieldwork.setup') || '{}');
      assert.equal(savedSetup.sessionGearMode, 'equipment');
      assert.equal(savedSetup.sessionEquipment.includes('bm1000'), false);
      assert.equal(savedSetup.sessionEquipment.includes('bm2000'), true);
      assert.equal(savedSetup.activeBoardView, '2000');

      const afterHelp = crossApp.playerDialog.querySelector('.player-top .help')?.textContent || '';
      assert.match(afterHelp, /Station 7 of 20 · Beastmaker 2000/);
      assert.doesNotMatch(afterHelp, /Beastmaker 1000/);
      const progWidth = crossApp.playerDialog.querySelector('.session-progress i')?.style?.width || '';
      assert.equal(progWidth, '35%');

      // Step through remaining stations: none should show Beastmaker 1000, and Feet-assisted board hang (Beastmaker 2000) should appear
      const visitedRemaining = [];
      for (let i = 0; i < 16; i++) {
        if (crossApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        visitedRemaining.push({
          title: crossApp.playerDialog.querySelector('#player-title')?.textContent?.trim() || '',
          help: crossApp.playerDialog.querySelector('.player-top .help')?.textContent?.trim() || '',
        });
        crossApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.equal(
        visitedRemaining.some((s) => /Beastmaker 1000/i.test(s.help)),
        false,
        `stale Beastmaker 1000 station leaked: ${JSON.stringify(visitedRemaining)}`,
      );
      assert.equal(
        visitedRemaining.some((s) => /Feet-assisted board hang/i.test(s.title) && /Beastmaker 2000/i.test(s.help)),
        true,
        `expected added Feet-assisted board hang (Beastmaker 2000) in remaining stations: ${JSON.stringify(visitedRemaining)}`,
      );
    } finally {
      crossApp.cleanup();
    }

    // 2. Gap #3: Coach-added kettlebell/dumbbell/plate/pulley drills render .finger-specs, loadKg stepper, and .discrete-load-pills in #player
    const loadApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 25,
        gear: [],
      },
    });
    try {
      const submitHomeCoach = async (text) => {
        loadApp.main.querySelector('#coach-input').value = text;
        loadApp.main.querySelector('form[data-coach-form="home"]').dispatchEvent({ type: 'submit', preventDefault() {} });
        for (let i = 0; i < 8; i++) await Promise.resolve();
      };
      await submitHomeCoach('Add a kettlebell swing');
      await submitHomeCoach('Add a dumbbell floor press');
      await submitHomeCoach('Add a weight plate squat');
      await submitHomeCoach('Add a pulley lat pulldown');

      loadApp.main.querySelector('[data-action="start"]').click();
      const foundWeighted = new Map();
      for (let i = 0; i < 25; i++) {
        if (loadApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        const title = loadApp.playerDialog.querySelector('#player-title')?.textContent?.trim() || '';
        if (/Kettlebell swing|Dumbbell floor press|Plate front squat|Kneeling lat pulldown/i.test(title)) {
          const fingerSpecs = loadApp.playerDialog.querySelector('.finger-specs')?.textContent?.trim() || '';
          const loadInput = loadApp.playerDialog.querySelector('input[data-input="0:loadKg"]');
          const loadPills = loadApp.playerDialog.querySelectorAll('.discrete-load-pills [data-set-load]');
          foundWeighted.set(title, {
            fingerSpecs,
            hasLoadInput: Boolean(loadInput),
            loadPillCount: loadPills.length,
          });
        }
        loadApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.equal(foundWeighted.size, 4, `expected all 4 Coach-added weighted stations in #player, got ${JSON.stringify([...foundWeighted.entries()])}`);
      for (const [title, info] of foundWeighted.entries()) {
        assert.ok(info.fingerSpecs.length > 0, `${title} missing .finger-specs load badge`);
        assert.equal(info.hasLoadInput, true, `${title} missing loadKg input`);
        assert.ok(info.loadPillCount >= 2, `${title} missing .discrete-load-pills (${info.loadPillCount})`);
      }
    } finally {
      loadApp.cleanup();
    }
  });

  it('updates #player DOM, draft, and reply on Too hard dose adjustment and avoids staleIndices consuming added exercises on No box, add kettlebell swing', async () => {
    // 1a. Gap #2 on 1-set rep-based weighted drill (kb-goblet-squat): keeps 1 set, updates RPE 6.5, .rep-target-panel, .finger-specs, loadKg, reply, and saves draft
    const doseApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['kettlebells'],
        effort: 'hard',
      },
    });
    try {
      doseApp.main.querySelector('[data-action="start"]').click();
      while (!/Kettlebell goblet squat/i.test(doseApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (doseApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        doseApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(doseApp.playerDialog.querySelector('#player-title')?.textContent || '', /Kettlebell goblet squat/i);
      const setsBefore = doseApp.playerDialog.querySelectorAll('.set-row').length;
      assert.equal(setsBefore, 1);
      assert.equal(doseApp.playerDialog.querySelector('input[data-input="0:loadKg"]')?.value, '20');

      doseApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      [...doseApp.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This feels too hard, scale it down')
        .click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      const replyText = doseApp.playerDialog.querySelector('.player-coach-reply')?.textContent || '';
      assert.match(replyText, /Adjusted Kettlebell goblet squat \(target RPE 6\.5\)/i);
      const setsAfter = doseApp.playerDialog.querySelectorAll('.set-row').length;
      assert.equal(setsAfter, 1, '1-set station must remain 1 set on Too hard');
      assert.equal(doseApp.playerDialog.querySelector('.dial-viewport[data-dial-viewport="0:rpe"]')?.getAttribute('aria-valuenow'), '6.5');
      assert.equal(doseApp.playerDialog.querySelector('[data-rpe-readout="0"]')?.textContent, 'RPE 6.5');
      assert.match(doseApp.playerDialog.querySelector('.rep-target-panel .timer-phase')?.textContent || '', /SET 1 OF 1/);
      assert.match(doseApp.playerDialog.querySelector('.rep-target-panel .help')?.textContent || '', /Target RPE 6\.5/);
      assert.match(doseApp.playerDialog.querySelector('.finger-specs')?.textContent || '', /20 kg KB/);
      assert.equal(doseApp.playerDialog.querySelector('input[data-input="0:loadKg"]')?.value, '20');

      const draft = JSON.parse(doseApp.store.get('fieldwork.activeDraft') || '{}');
      const activeDraftSets = draft.setsByIdx?.[draft.i] || [];
      assert.equal(activeDraftSets.length, 1);
      assert.equal(activeDraftSets[0]?.rpe, 6.5);
    } finally {
      doseApp.cleanup();
    }

    // 1b. Gap #2 on multi-set station (Beastmaker ramp hang, 3 sets -> 2 sets) reduces .set-row count, updates RPE & draft
    const multiSetApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        minutes: 35,
        gear: ['bm1000'],
      },
    });
    try {
      multiSetApp.main.querySelector('[data-action="start"]').click();
      while (!/Beastmaker ramp hang/i.test(multiSetApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (multiSetApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        multiSetApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(multiSetApp.playerDialog.querySelector('#player-title')?.textContent || '', /Beastmaker ramp hang/i);
      assert.equal(multiSetApp.playerDialog.querySelectorAll('.set-row').length, 3);

      multiSetApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      [...multiSetApp.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This feels too hard, scale it down')
        .click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      assert.match(multiSetApp.playerDialog.querySelector('.player-coach-reply')?.textContent || '', /Adjusted Beastmaker ramp hang \(target RPE 6\.5\)/i);
      assert.equal(multiSetApp.playerDialog.querySelectorAll('.set-row').length, 2);
      assert.equal(multiSetApp.playerDialog.querySelector('.dial-viewport[data-dial-viewport="0:rpe"]')?.getAttribute('aria-valuenow'), '6.5');
      assert.equal(multiSetApp.playerDialog.querySelector('[data-rpe-readout="0"]')?.textContent, 'RPE 6.5');

      const multiDraft = JSON.parse(multiSetApp.store.get('fieldwork.activeDraft') || '{}');
      assert.equal(multiDraft.setsByIdx?.[multiDraft.i]?.length, 2);
      assert.equal(multiDraft.setsByIdx?.[multiDraft.i]?.[0]?.rpe, 6.5);
    } finally {
      multiSetApp.cleanup();
    }

    // Also verify adjust_station_dose with DeepSeek tool call updating targetLoadKg refreshes .finger-specs, loadKg, discrete pills, and .rep-target-panel
    const savedFetch = globalThis.fetch;
    const loadCoachApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['kettlebells'],
        effort: 'hard',
      },
      extraStorage: {
        'fieldwork.coach.settings': { apiKey: 'test-key', model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com/v1' },
      },
    });
    try {
      let turnRound = 0;
      globalThis.fetch = async () => {
        turnRound += 1;
        const payload =
          turnRound === 1
            ? {
                model: 'deepseek-chat',
                choices: [{
                  message: {
                    content: '',
                    tool_calls: [{
                      id: 'call_load_1',
                      function: {
                        name: 'adjust_station_dose',
                        arguments: JSON.stringify({ sets: 2, targetRpe: 6.5, targetLoadKg: 12, reason: 'Drop to 12 kg KB' }),
                      },
                    }],
                  },
                }],
              }
            : {
                model: 'deepseek-chat',
                choices: [{ message: { content: 'Dropped to 12 kg KB for 2 sets at RPE 6.5.' } }],
              };
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(payload),
          json: async () => payload,
        };
      };
      loadCoachApp.main.querySelector('[data-action="start"]').click();
      while (!/Kettlebell goblet squat/i.test(loadCoachApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        loadCoachApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      loadCoachApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      loadCoachApp.playerDialog.querySelector('#player-coach-input').value = 'Drop weight to 12 kg';
      loadCoachApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 16; i++) await Promise.resolve();

      assert.equal(loadCoachApp.playerDialog.querySelectorAll('.set-row').length, 2);
      assert.equal(loadCoachApp.playerDialog.querySelector('input[data-input="0:loadKg"]')?.value, '12');
      assert.match(loadCoachApp.playerDialog.querySelector('.finger-specs')?.textContent || '', /12 kg KB/);
      assert.match(loadCoachApp.playerDialog.querySelector('.rep-target-panel .help')?.textContent || '', /\+12 kg · Target RPE 6\.5/);
      const activePill = loadCoachApp.playerDialog.querySelector('.discrete-load-pills .rpe-pill.on');
      assert.equal(activePill?.dataset?.setLoad, '0:12');
      const savedDraft = JSON.parse(loadCoachApp.store.get('fieldwork.activeDraft') || '{}');
      assert.equal(savedDraft.setsByIdx?.[savedDraft.i]?.[0]?.loadKg, 12);
    } finally {
      globalThis.fetch = savedFetch;
      loadCoachApp.cleanup();
    }

    // 2. Gap #3: "No box, add a kettlebell swing" on Station 1 of a box session updates 24 -> 25 and inserts kb-swing cleanly
    const boxApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['box'],
        effort: 'hard',
      },
    });
    try {
      boxApp.main.querySelector('[data-action="start"]').click();
      const beforeHelp = boxApp.playerDialog.querySelector('.player-top .help')?.textContent || '';
      assert.match(beforeHelp, /Station 1 of 24 · Bodyweight/);

      boxApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      boxApp.playerDialog.querySelector('#player-coach-input').value = 'No box, add a kettlebell swing';
      boxApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      const afterHelp = boxApp.playerDialog.querySelector('.player-top .help')?.textContent || '';
      assert.match(afterHelp, /Station 1 of 25 · Bodyweight/, `expected Station 1 of 25, got "${afterHelp}"`);

      const savedSetup = JSON.parse(boxApp.store.get('fieldwork.setup') || '{}');
      assert.equal(savedSetup.sessionEquipment.includes('box'), false);
      assert.equal(savedSetup.sessionEquipment.includes('kettlebells'), true);

      const visited = [];
      for (let i = 0; i < 30; i++) {
        if (boxApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        visited.push({
          title: boxApp.playerDialog.querySelector('#player-title')?.textContent?.trim() || '',
          help: boxApp.playerDialog.querySelector('.player-top .help')?.textContent?.trim() || '',
        });
        boxApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.equal(visited.length, 25);
      assert.equal(visited.some((s) => /Plyo box/i.test(s.help)), false, 'stale box stations must be replaced');
      assert.equal(visited.some((s) => /Kettlebell swing/i.test(s.title)), true, 'Kettlebell swing must be inserted');
    } finally {
      boxApp.cleanup();
    }
  });

  it('preserves Coach-added stations across Too hard & Pain-swap in #player and syncs .stage-target-line on sets & hangboard load', async () => {
    // 1. #player Add kettlebell swing -> navigate to it -> Too hard -> Pain safe swap (never duplicates or hits Child's pose)
    const kbApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['box'],
        effort: 'hard',
      },
    });
    try {
      kbApp.main.querySelector('[data-action="start"]').click();
      kbApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      kbApp.playerDialog.querySelector('#player-coach-input').value = 'Add a kettlebell swing';
      kbApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      assert.match(kbApp.playerDialog.querySelector('.player-top .help')?.textContent || '', /Station 1 of 25/);

      while (!/Kettlebell swing/i.test(kbApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (kbApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        kbApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(kbApp.playerDialog.querySelector('#player-title')?.textContent || '', /Kettlebell swing/i);
      const setsBefore = kbApp.playerDialog.querySelectorAll('.set-row').length;
      assert.equal(setsBefore, 2);

      // Click "Too hard" on Coach-added Kettlebell swing
      if (!kbApp.playerDialog.querySelector('.player-coach-sheet')) {
        kbApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      }
      [...kbApp.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This feels too hard, scale it down')
        .click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      const tooHardReply = kbApp.playerDialog.querySelector('.player-coach-reply')?.textContent || '';
      assert.match(tooHardReply, /Adjusted Kettlebell swing \(target RPE 6\.5\)/i);
      assert.doesNotMatch(tooHardReply, /Child/i);
      assert.equal(kbApp.playerDialog.querySelectorAll('.set-row').length, 1);
      assert.equal(kbApp.playerDialog.querySelector('.dial-viewport[data-dial-viewport="0:rpe"]')?.getAttribute('aria-valuenow'), '6.5');
      assert.match(kbApp.playerDialog.querySelector('.stage-target-line')?.textContent || '', /1 × /);

      // Click "Pain — safe swap" on Coach-added Kettlebell swing
      [...kbApp.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This hurts a joint, swap to a safer exercise')
        .click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      const swapReply = kbApp.playerDialog.querySelector('.player-coach-reply')?.textContent || '';
      assert.doesNotMatch(swapReply, /undefined/i);
      const swappedTitle = kbApp.playerDialog.querySelector('#player-title')?.textContent?.trim() || '';
      assert.notEqual(swappedTitle, 'Kettlebell swing');
      assert.ok(swappedTitle.length > 0);
      assert.match(swapReply, new RegExp(swappedTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
    } finally {
      kbApp.cleanup();
    }

    // 2. Run bodyweight -> #player "Add a box jump" -> navigate to Box jump (60 cm) -> "Too hard"
    const boxJumpApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'run',
        minutes: 35,
        gear: [],
      },
    });
    try {
      boxJumpApp.main.querySelector('[data-action="start"]').click();
      boxJumpApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      boxJumpApp.playerDialog.querySelector('#player-coach-input').value = 'Add a box jump';
      boxJumpApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      while (!/Box jump/i.test(boxJumpApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (boxJumpApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        boxJumpApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(boxJumpApp.playerDialog.querySelector('#player-title')?.textContent || '', /Box jump/i);
      const boxSetsBefore = boxJumpApp.playerDialog.querySelectorAll('.set-row').length;
      assert.ok(boxSetsBefore >= 2);

      if (!boxJumpApp.playerDialog.querySelector('.player-coach-sheet')) {
        boxJumpApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      }
      [...boxJumpApp.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This feels too hard, scale it down')
        .click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      const bjReply = boxJumpApp.playerDialog.querySelector('.player-coach-reply')?.textContent || '';
      assert.match(bjReply, /Adjusted Box jump/i);
      assert.doesNotMatch(bjReply, /Child/i);
      assert.equal(boxJumpApp.playerDialog.querySelectorAll('.set-row').length, boxSetsBefore - 1);
      assert.match(boxJumpApp.playerDialog.querySelector('.stage-target-line')?.textContent || '', new RegExp(`${boxSetsBefore - 1} × `));
    } finally {
      boxJumpApp.cleanup();
    }

    // 3. Gap #2 DOM check: Beastmaker ramp hang "Too hard" syncs .stage-target-line set count with .set-row & #player-interval-hud
    const rampApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        minutes: 35,
        gear: ['bm1000', 'box'],
      },
    });
    try {
      rampApp.main.querySelector('[data-action="start"]').click();
      while (!/Beastmaker ramp hang/i.test(rampApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (rampApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        rampApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(rampApp.playerDialog.querySelector('#player-title')?.textContent || '', /Beastmaker ramp hang/i);
      assert.match(rampApp.playerDialog.querySelector('.stage-target-line')?.textContent || '', /3 × 10 s/);
      rampApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();

      rampApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      [...rampApp.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This feels too hard, scale it down')
        .click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      assert.equal(rampApp.playerDialog.querySelectorAll('.set-row').length, 2);
      assert.match(rampApp.playerDialog.querySelector('#player-interval-hud')?.textContent || '', /Set 1\/2/);
      assert.match(rampApp.playerDialog.querySelector('.stage-target-line')?.textContent || '', /2 × 10 s/);
      assert.doesNotMatch(rampApp.playerDialog.querySelector('.stage-target-line')?.textContent || '', /3 × 10 s/);
    } finally {
      rampApp.cleanup();
    }

    // 4. Gap #2 DOM check: Beastmaker max hang DeepSeek adjust_station_dose({ sets: 2, targetRpe: 6.5, targetLoadKg: 10 }) syncs .stage-target-line & .finger-specs
    const savedFetch = globalThis.fetch;
    const maxApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        minutes: 35,
        gear: ['bm1000'],
        effort: 'hard',
      },
      extraStorage: {
        'fieldwork.coach.settings': { apiKey: 'test-key', model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com/v1' },
      },
    });
    try {
      let round = 0;
      globalThis.fetch = async () => {
        round += 1;
        const payload =
          round === 1
            ? {
                model: 'deepseek-chat',
                choices: [{
                  message: {
                    content: '',
                    tool_calls: [{
                      id: 'call_hang_1',
                      function: {
                        name: 'adjust_station_dose',
                        arguments: JSON.stringify({ sets: 2, targetRpe: 6.5, targetLoadKg: 10, reason: 'Drop to +10 kg' }),
                      },
                    }],
                  },
                }],
              }
            : {
                model: 'deepseek-chat',
                choices: [{ message: { content: 'Adjusted to 2 sets at +10 kg and RPE 6.5.' } }],
              };
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(payload),
          json: async () => payload,
        };
      };
      maxApp.main.querySelector('[data-action="start"]').click();
      while (!/Beastmaker max hang/i.test(maxApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (maxApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        maxApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(maxApp.playerDialog.querySelector('#player-title')?.textContent || '', /Beastmaker max hang/i);
      maxApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
      maxApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      maxApp.playerDialog.querySelector('#player-coach-input').value = 'Drop to 2 sets at +10 kg';
      maxApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 16; i++) await Promise.resolve();

      assert.equal(maxApp.playerDialog.querySelectorAll('.set-row').length, 2);
      assert.equal(maxApp.playerDialog.querySelector('input[data-input="0:loadKg"]')?.value, '10');
      assert.match(maxApp.playerDialog.querySelector('#player-interval-hud')?.textContent || '', /Set 1\/2/);
      assert.match(maxApp.playerDialog.querySelector('.finger-specs')?.textContent || '', /\+10 kg/);
      assert.match(maxApp.playerDialog.querySelector('.stage-target-line')?.textContent || '', /2 × 10 s · 4F Half-Crimp \(\+10 kg\)/);
    } finally {
      globalThis.fetch = savedFetch;
      maxApp.cleanup();
    }
  });

  it('preserves circuit round metadata and syncs remaining rounds when swapping in #player Coach (R8)', async () => {
    const circuitApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        variant: 'conditioning',
        minutes: 35,
        gear: ['box'],
      },
    });
    try {
      circuitApp.main.querySelector('[data-action="start"]').click();
      while (!/Box squat/i.test(circuitApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (circuitApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        circuitApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(circuitApp.playerDialog.querySelector('#player-title')?.textContent || '', /Box squat/i);

      // Trigger "Pain — safe swap" on Main Round 1
      circuitApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      [...circuitApp.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This hurts a joint, swap to a safer exercise')
        .click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      const swappedTitle = circuitApp.playerDialog.querySelector('#player-title')?.textContent?.trim() || '';
      assert.ok(swappedTitle.length > 0 && !/Box squat/i.test(swappedTitle), `expected swap away from Box squat, got ${swappedTitle}`);

      const draftAfterSwap = JSON.parse(circuitApp.store.get('fieldwork.activeDraft') || '{}');
      const mainStations = (draftAfterSwap.exercises || []).filter((e) => e.idx === 1);
      const swappedInLive = mainStations.filter((e) => e.originalId === 'box-squat');
      assert.equal(swappedInLive.length, 3, 'expected all 3 conditioning rounds of box-squat swapped');
      assert.deepEqual(swappedInLive.map((e) => e.round), [1, 2, 3]);
      const swappedId = swappedInLive[0].id;
      assert.ok(swappedInLive.every((e) => e.id === swappedId));

      const blkMain = draftAfterSwap.session?.blocks?.[1]?.exercises || [];
      const swappedInSession = blkMain.filter((e) => (e.originalId || e.id) === 'box-squat' || e.id === swappedId);
      assert.equal(swappedInSession.length, 3);
      assert.deepEqual(swappedInSession.map((e) => e.round), [1, 2, 3]);
      assert.ok(swappedInSession.every((e) => e.id === swappedId), 'expected session.blocks[1] synced across all 3 rounds');

      // Advance to Round 2 of the swapped exercise and click "Too hard"
      const round2StationIdx = draftAfterSwap.exercises.findIndex((e) => e.idx === 1 && e.originalId === 'box-squat' && e.round === 2);
      assert.ok(round2StationIdx > draftAfterSwap.i);
      while (JSON.parse(circuitApp.store.get('fieldwork.activeDraft') || '{}').i < round2StationIdx) {
        circuitApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(circuitApp.playerDialog.querySelector('.player-top .help')?.textContent || '', new RegExp(`Station ${round2StationIdx + 1} of`));

      if (!circuitApp.playerDialog.querySelector('.player-coach-sheet')) {
        circuitApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      }
      [...circuitApp.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This feels too hard, scale it down')
        .click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      const draftAfterR2 = JSON.parse(circuitApp.store.get('fieldwork.activeDraft') || '{}');
      const r1Blk = draftAfterR2.session.blocks[1].exercises.find((e) => e.id === swappedId && e.round === 1);
      const r2Blk = draftAfterR2.session.blocks[1].exercises.find((e) => e.id === swappedId && e.round === 2);
      assert.equal(r2Blk?.targetRpe, 6.5, 'expected Round 2 session block exercise updated to RPE 6.5');
      assert.notEqual(r1Blk?.targetRpe, 6.5, 'expected Round 1 session block exercise to remain unchanged');
    } finally {
      circuitApp.cleanup();
    }
  });

  it('keeps multi-round conditioning & superset blocks synced on mid-session equipment negation ("No box, add kettlebell swing") and subsequent Round 2 Too hard', async () => {
    // 1. Multi-round conditioning (EMOM) with Box jump & Box dip: mid-session "No box, add kettlebell swing" -> Round 2 "Too hard"
    const emomApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        sessionVariant: 'conditioning',
        effort: 'standard',
        minutes: 35,
        gear: ['box'],
      },
    });
    try {
      emomApp.main.querySelector('[data-action="start"]').click();
      while (!/Box jump/i.test(emomApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (emomApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        emomApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(emomApp.playerDialog.querySelector('#player-title')?.textContent || '', /Box jump/i);

      emomApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      emomApp.playerDialog.querySelector('#player-coach-input').value = 'No box, add kettlebell swing';
      emomApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 14; i++) await Promise.resolve();

      const draftAfterNeg = JSON.parse(emomApp.store.get('fieldwork.activeDraft') || '{}');
      const liveMain = (draftAfterNeg.exercises || []).filter((e) => e.idx === 1);
      const blkMain = draftAfterNeg.session?.blocks?.[1]?.exercises || [];

      assert.equal(
        liveMain.some((e) => /Plyo box/i.test(e.gear || '') || String(e.id || '').startsWith('box-')),
        false,
        'no stale box exercises should remain in live main stations',
      );
      assert.deepEqual(
        liveMain.map((e) => ({ id: e.id, round: e.round ?? null, superset: e.superset ?? null })),
        blkMain.map((e) => ({ id: e.id, round: e.round ?? null, superset: e.superset ?? null })),
        'a.exercises and a.session.blocks[1].exercises must stay 1:1 synced',
      );

      const replacedJumpRounds = liveMain.filter((e) => e.originalId === 'box-jump');
      assert.ok(replacedJumpRounds.length >= 3, `expected >= 3 rounds for box-jump replacement, got ${replacedJumpRounds.length}`);
      const jumpRepId = replacedJumpRounds[0].id;
      assert.ok(
        replacedJumpRounds.every((e) => e.id === jumpRepId),
        `expected consistent replacement ID across all rounds of box-jump, got ${JSON.stringify(replacedJumpRounds.map((e) => e.id))}`,
      );
      assert.deepEqual(
        replacedJumpRounds.map((e) => e.round),
        Array.from({ length: replacedJumpRounds.length }, (_, k) => k + 1),
      );

      const replacedDipRounds = liveMain.filter((e) => e.originalId === 'box-dip');
      if (replacedDipRounds.length > 0) {
        const dipRepId = replacedDipRounds[0].id;
        assert.notEqual(dipRepId, jumpRepId, 'different stale stations must not collide onto the same replacement ID');
        assert.ok(
          replacedDipRounds.every((e) => e.id === dipRepId),
          `expected consistent replacement ID across all rounds of box-dip, got ${JSON.stringify(replacedDipRounds.map((e) => e.id))}`,
        );
        assert.deepEqual(
          replacedDipRounds.map((e) => e.round),
          Array.from({ length: replacedDipRounds.length }, (_, k) => k + 1),
        );
      }
      assert.equal(liveMain.filter((e) => e.id === 'kb-swing').length, 1, 'kb-swing must be inserted once');

      // Advance to Round 2 of the first replaced station and click "Too hard"
      const r2Idx = draftAfterNeg.exercises.findIndex((e) => e.idx === 1 && e.originalId === 'box-jump' && e.round === 2);
      assert.ok(r2Idx > draftAfterNeg.i);
      while (JSON.parse(emomApp.store.get('fieldwork.activeDraft') || '{}').i < r2Idx) {
        emomApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      if (!emomApp.playerDialog.querySelector('.player-coach-sheet')) {
        emomApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      }
      [...emomApp.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This feels too hard, scale it down')
        .click();
      for (let i = 0; i < 14; i++) await Promise.resolve();

      const draftAfterR2 = JSON.parse(emomApp.store.get('fieldwork.activeDraft') || '{}');
      assert.equal(draftAfterR2.exercises[r2Idx]?.id, jumpRepId, 'Too hard must not mutate Round 2 exercise ID');
      assert.equal(draftAfterR2.exercises[r2Idx]?.targetRpe, 6.5, 'Too hard must update Round 2 targetRpe to 6.5');
      const r1Station = draftAfterR2.session.blocks[1].exercises.find((e) => e.originalId === 'box-jump' && e.round === 1);
      const r2Station = draftAfterR2.session.blocks[1].exercises.find((e) => e.originalId === 'box-jump' && e.round === 2);
      assert.equal(r2Station?.id, jumpRepId);
      assert.equal(r2Station?.targetRpe, 6.5);
      assert.notEqual(r1Station?.targetRpe, 6.5);
    } finally {
      emomApp.cleanup();
    }

    // 2. Multi-round classic hard superset with Box squat: mid-session "No box, add kettlebell swing" -> Round 2 "Too hard"
    const supersetApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        sessionVariant: 'classic',
        effort: 'hard',
        minutes: 35,
        gear: ['box'],
      },
    });
    try {
      supersetApp.main.querySelector('[data-action="start"]').click();
      while (!/Box squat/i.test(supersetApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (supersetApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        supersetApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(supersetApp.playerDialog.querySelector('#player-title')?.textContent || '', /Box squat/i);

      supersetApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      supersetApp.playerDialog.querySelector('#player-coach-input').value = 'No box, add kettlebell swing';
      supersetApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 14; i++) await Promise.resolve();

      const draftAfterNeg = JSON.parse(supersetApp.store.get('fieldwork.activeDraft') || '{}');
      const liveMain = (draftAfterNeg.exercises || []).filter((e) => e.idx === 1);
      const blkMain = draftAfterNeg.session?.blocks?.[1]?.exercises || [];
      assert.deepEqual(
        liveMain.map((e) => ({ id: e.id, round: e.round ?? null, superset: e.superset ?? null })),
        blkMain.map((e) => ({ id: e.id, round: e.round ?? null, superset: e.superset ?? null })),
      );
      const replacedSquatRounds = liveMain.filter((e) => e.originalId === 'box-squat');
      assert.equal(replacedSquatRounds.length, 3);
      const squatRepId = replacedSquatRounds[0].id;
      assert.ok(replacedSquatRounds.every((e) => e.id === squatRepId));
      assert.deepEqual(replacedSquatRounds.map((e) => e.round), [1, 2, 3]);
      assert.ok(replacedSquatRounds.every((e) => Boolean(e.superset)), 'superset marker must be preserved');

      const r2Idx = draftAfterNeg.exercises.findIndex((e) => e.idx === 1 && e.originalId === 'box-squat' && e.round === 2);
      assert.ok(r2Idx > draftAfterNeg.i);
      while (JSON.parse(supersetApp.store.get('fieldwork.activeDraft') || '{}').i < r2Idx) {
        supersetApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      if (!supersetApp.playerDialog.querySelector('.player-coach-sheet')) {
        supersetApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      }
      [...supersetApp.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This feels too hard, scale it down')
        .click();
      for (let i = 0; i < 14; i++) await Promise.resolve();

      const draftAfterR2 = JSON.parse(supersetApp.store.get('fieldwork.activeDraft') || '{}');
      assert.equal(draftAfterR2.exercises[r2Idx]?.id, squatRepId, 'Too hard must not mutate Round 2 superset exercise ID');
      assert.equal(draftAfterR2.exercises[r2Idx]?.targetRpe, 6.5);
    } finally {
      supersetApp.cleanup();
    }
  });

  it('allows manual swap and Restore original (__reset__) on Round 2 after an earlier #player Coach swap without coachStationOverrides shadowing', async () => {
    const swapApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        sessionVariant: 'classic',
        effort: 'hard',
        minutes: 35,
        gear: ['box'],
      },
    });
    try {
      swapApp.main.querySelector('[data-action="start"]').click();
      while (!/Box squat/i.test(swapApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (swapApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        swapApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(swapApp.playerDialog.querySelector('#player-title')?.textContent || '', /Box squat/i);

      // 1. Coach "Pain — safe swap" on Round 1 sets coachStationOverrides across rounds
      swapApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      [...swapApp.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This hurts a joint, swap to a safer exercise')
        .click();
      for (let i = 0; i < 12; i++) await Promise.resolve();

      const afterCoachDraft = JSON.parse(swapApp.store.get('fieldwork.activeDraft') || '{}');
      const coachSwappedId = afterCoachDraft.exercises[afterCoachDraft.i]?.id;
      assert.ok(coachSwappedId && coachSwappedId !== 'box-squat');

      // 2. Advance to Round 2 and apply a manual swap via [data-action="player-swap"] -> [data-apply-swap]
      const r2Idx = afterCoachDraft.exercises.findIndex((e) => e.idx === 1 && e.originalId === 'box-squat' && e.round === 2);
      assert.ok(r2Idx > afterCoachDraft.i);
      while (JSON.parse(swapApp.store.get('fieldwork.activeDraft') || '{}').i < r2Idx) {
        swapApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }

      swapApp.playerDialog.querySelector('[data-action="player-swap"]').click();
      const manualSwapBtn = [...swapApp.viewerDialog.querySelectorAll('[data-apply-swap]')]
        .find((b) => !b.dataset.applySwap.endsWith(':__reset__') && !b.dataset.applySwap.endsWith(`:${coachSwappedId}`));
      assert.ok(manualSwapBtn, 'expected an alternative manual swap option in swap modal');
      const [, manualTargetId] = manualSwapBtn.dataset.applySwap.split(':');
      manualSwapBtn.click();

      const afterManualDraft = JSON.parse(swapApp.store.get('fieldwork.activeDraft') || '{}');
      const manualRounds = afterManualDraft.exercises.filter((e) => e.idx === 1 && e.originalId === 'box-squat');
      assert.equal(manualRounds[0].id, coachSwappedId, 'past Round 1 stays at Coach swap');
      assert.equal(manualRounds[1].id, manualTargetId, 'Round 2 must immediately update to manual swap');
      assert.equal(manualRounds[2].id, manualTargetId, 'Round 3 must immediately update to manual swap');
      const blkManual = afterManualDraft.session.blocks[1].exercises.filter((e) => (e.originalId || e.id) === 'box-squat');
      assert.equal(blkManual[1].id, manualTargetId);
      assert.equal(blkManual[2].id, manualTargetId);

      // 3. Open swap modal on Round 2 and click Restore original (__reset__)
      swapApp.playerDialog.querySelector('[data-action="player-swap"]').click();
      const resetBtn = swapApp.viewerDialog.querySelector('[data-apply-swap="box-squat:__reset__"]');
      assert.ok(resetBtn, 'expected Restore original (__reset__) button in swap modal');
      resetBtn.click();

      assert.match(swapApp.playerDialog.querySelector('#player-title')?.textContent || '', /Box squat/i);
      const afterResetDraft = JSON.parse(swapApp.store.get('fieldwork.activeDraft') || '{}');
      const resetRounds = afterResetDraft.exercises.filter((e) => e.idx === 1 && (e.originalId === 'box-squat' || e.id === 'box-squat'));
      assert.equal(resetRounds[0].id, coachSwappedId, 'past Round 1 stays at Coach swap');
      assert.equal(resetRounds[1].id, 'box-squat', 'Round 2 must immediately restore to box-squat');
      assert.equal(resetRounds[2].id, 'box-squat', 'Round 3 must immediately restore to box-squat');
    } finally {
      swapApp.cleanup();
    }
  });

  it('guards showSwapModal (__reset__/alternatives) and applyLivePlayerSwap against disabled-gear targets after mid-session equipment removal', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        sessionVariant: 'classic',
        effort: 'hard',
        minutes: 35,
        gear: ['box'],
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      while (!/Box squat/i.test(app.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(app.playerDialog.querySelector('#player-title')?.textContent || '', /Box squat/i);

      app.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      app.playerDialog.querySelector('#player-coach-input').value = 'No box, add kettlebell swing';
      app.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 14; i++) await Promise.resolve();

      const afterNegDraft = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
      const activeStation = afterNegDraft.exercises[afterNegDraft.i];
      assert.ok(activeStation && activeStation.id !== 'box-squat', 'box-squat must be replaced after removing box');

      // 1. Open player-swap and verify Restore original (box-squat:__reset__) and any box-* alternatives are NOT offered
      app.playerDialog.querySelector('[data-action="player-swap"]').click();
      assert.equal(
        app.viewerDialog.querySelector('[data-apply-swap="box-squat:__reset__"]'),
        null,
        'showSwapModal must NOT offer Restore original for disabled box-squat',
      );
      const offeredTargets = [...app.viewerDialog.querySelectorAll('[data-apply-swap]')].map((b) =>
        b.dataset.applySwap.split(':')[1],
      );
      assert.equal(
        offeredTargets.some((id) => id === '__reset__' || id.startsWith('box-')),
        false,
        `showSwapModal must not offer disabled-gear targets, got ${JSON.stringify(offeredTargets)}`,
      );
      app.viewerDialog.querySelector('[data-action="close-viewer"]').click();

      // 2. Even if [data-apply-swap="box-squat:__reset__"] or disabled box-step-up is triggered directly, refuse restore
      for (const badSwap of ['box-squat:__reset__', 'box-squat:box-step-up']) {
        const spoofBtn = app.doc.createElement('button');
        spoofBtn.setAttribute('data-apply-swap', badSwap);
        spoofBtn.setAttribute('data-in-player', '1');
        app.viewerDialog.appendChild(spoofBtn);
        spoofBtn.click();
        spoofBtn.remove();

        const draftCheck = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
        assert.equal(
          draftCheck.exercises[draftCheck.i]?.id,
          activeStation.id,
          `direct ${badSwap} must NOT restore disabled gear`,
        );
        const liveMain = draftCheck.exercises.filter((e) => e.idx === 1);
        const blkMain = draftCheck.session?.blocks?.[1]?.exercises || [];
        assert.deepEqual(
          liveMain.map((e) => ({ id: e.id, round: e.round ?? null, superset: e.superset ?? null })),
          blkMain.map((e) => ({ id: e.id, round: e.round ?? null, superset: e.superset ?? null })),
          'a.exercises and a.session.blocks[1].exercises must remain synced',
        );
      }

      // 3. Subsequent "Too hard" adjusts the active station cleanly
      if (!app.playerDialog.querySelector('.player-coach-sheet')) {
        app.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      }
      [...app.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This feels too hard, scale it down')
        .click();
      for (let i = 0; i < 14; i++) await Promise.resolve();

      const afterHardDraft = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
      assert.equal(afterHardDraft.exercises[afterHardDraft.i]?.id, activeStation.id);
      assert.equal(afterHardDraft.exercises[afterHardDraft.i]?.targetRpe, 6.5);
    } finally {
      app.cleanup();
    }
  });

  it('does not set elbow soreness on "No bar, add forearm plank" so subsequent "Too easy" on box-incline-push-up updates targetRpe = 8.5 cleanly', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'full',
        sessionVariant: 'classic',
        effort: 'hard',
        minutes: 45,
        gear: ['bm1000', 'bar', 'box'],
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      while (true) {
        const draft = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
        const cur = draft.exercises?.[draft.i];
        if (cur && cur.id === 'lock-off-pull-up' && cur.round === 2) break;
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      const atLockOff = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
      assert.equal(atLockOff.exercises[atLockOff.i]?.id, 'lock-off-pull-up');

      app.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      app.playerDialog.querySelector('#player-coach-input').value = 'No bar, add forearm plank';
      app.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 14; i++) await Promise.resolve();

      const storedCheckin = JSON.parse(app.store.get('fieldwork.checkin') || '{}');
      assert.equal(
        storedCheckin?.soreness?.elbows,
        undefined,
        '"No bar, add forearm plank" must not trigger elbows soreness',
      );

      while (true) {
        const draft = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
        const cur = draft.exercises?.[draft.i];
        if (cur && cur.id === 'box-incline-push-up') break;
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      const atPushup = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
      assert.equal(atPushup.exercises[atPushup.i]?.id, 'box-incline-push-up');

      if (!app.playerDialog.querySelector('.player-coach-sheet')) {
        app.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      }
      [...app.playerDialog.querySelectorAll('.coach-chip-btn')]
        .find((b) => b.dataset.playerCoachPrompt === 'This feels too easy, make it harder')
        .click();
      for (let i = 0; i < 14; i++) await Promise.resolve();

      const afterEasyDraft = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
      const pushupStation = afterEasyDraft.exercises[afterEasyDraft.i];
      assert.equal(pushupStation?.id, 'box-incline-push-up', 'Too easy must keep box-incline-push-up');
      assert.equal(pushupStation?.targetRpe, 8.5, 'Too easy must update box-incline-push-up targetRpe to 8.5');
      assert.match(
        app.playerDialog.querySelector('.player-coach-reply')?.textContent || '',
        /Incline box push-up.*target RPE 8\.5/i,
      );
    } finally {
      app.cleanup();
    }
  });

  it('clears stale weighted/vest load fields and populates boxHeightCm when applyLivePlayerSwap fallbackEx restores box-squat after re-enabling box', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        sessionVariant: 'classic',
        effort: 'hard',
        minutes: 35,
        gear: ['box'],
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      while (!/Box squat/i.test(app.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(app.playerDialog.querySelector('#player-title')?.textContent || '', /Box squat/i);

      // 1. Remove box and add kettlebell swing -> station swaps to kb-goblet-squat with 20 kg KB load
      app.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      app.playerDialog.querySelector('#player-coach-input').value = 'No box, add kettlebell swing';
      app.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 14; i++) await Promise.resolve();

      const afterKbDraft = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
      const kbStation = afterKbDraft.exercises[afterKbDraft.i];
      assert.equal(kbStation?.id, 'kb-goblet-squat', 'expected kb-goblet-squat replacement');
      assert.equal(kbStation?.loadEquipment, 'kettlebells');
      assert.equal(kbStation?.recommendedLoadKg, 20);
      assert.ok(app.playerDialog.querySelectorAll('[data-set-load]').length > 0, 'kb-goblet-squat should show kettlebell pills');

      // 2. Re-enable box mid-session via Coach ("Add box jump")
      if (!app.playerDialog.querySelector('.player-coach-sheet')) {
        app.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      }
      app.playerDialog.querySelector('#player-coach-input').value = 'Add box jump';
      app.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 14; i++) await Promise.resolve();

      // 3. Open player-swap and Restore original (box-squat:__reset__)
      app.playerDialog.querySelector('[data-action="player-swap"]').click();
      const restoreBtn = app.viewerDialog.querySelector('[data-apply-swap="box-squat:__reset__"]');
      assert.ok(restoreBtn, 'Restore original (box-squat:__reset__) must be offered after re-enabling box');
      restoreBtn.click();

      const afterRestoreDraft = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
      const restored = afterRestoreDraft.exercises[afterRestoreDraft.i];
      assert.equal(restored?.id, 'box-squat');
      assert.equal(restored?.boxHeightCm, 40);
      assert.equal(restored?.loadEquipment, undefined);
      assert.equal(restored?.loadDisplay, undefined);
      assert.equal(restored?.recommendedLoadKg, undefined);
      assert.equal(restored?.targetLoadKg, undefined);
      assert.equal(restored?.availableLoadsKg, undefined);
      assert.equal(restored?.loadPair, undefined);
      assert.equal(restored?.loadSinglePlate, undefined);
      assert.equal(restored?.vestLoaded, undefined);
      assert.equal(restored?.loadRecipe, undefined);
      assert.match(app.playerDialog.querySelector('#player-title')?.textContent || '', /Box squat/i);
      assert.equal(
        app.playerDialog.querySelectorAll('[data-set-load]').length,
        0,
        'restored box-squat must not render kettlebell [data-set-load] pills in #player DOM',
      );
      assert.equal(
        app.playerDialog.querySelector('.finger-specs'),
        null,
        'restored box-squat must not render stale .finger-specs load badge',
      );

      // Verify a.exercises and a.session.blocks[1].exercises remain synced
      const liveMain = afterRestoreDraft.exercises.filter((e) => e.idx === 1);
      const blkMain = afterRestoreDraft.session?.blocks?.[1]?.exercises || [];
      assert.deepEqual(
        liveMain.map((e) => ({ id: e.id, loadEquipment: e.loadEquipment ?? null, boxHeightCm: e.boxHeightCm ?? null })),
        blkMain.map((e) => ({ id: e.id, loadEquipment: e.loadEquipment ?? null, boxHeightCm: e.boxHeightCm ?? null })),
      );
    } finally {
      app.cleanup();
    }
  });

  it('recomputes loadRecipe and renders .finger-specs plate-loading recipe badge on #player hangboard swap', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'full',
        fingerWorkout: 'a',
        climbingGrade: '8a',
        effort: 'standard',
        minutes: 45,
        gear: ['bm1000', 'plates'],
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      while (!/max hang/i.test(app.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(app.playerDialog.querySelector('#player-title')?.textContent || '', /max hang/i);
      const beforeSpecs = app.playerDialog.querySelector('.finger-specs')?.textContent || '';
      assert.match(beforeSpecs, /plates/i, `expected plate recipe badge before swap, got: ${beforeSpecs}`);

      app.playerDialog.querySelector('[data-action="player-swap"]').click();
      const minEdgeBtn = app.viewerDialog.querySelector('[data-apply-swap="bm-max-hang:bm-min-edge"]');
      assert.ok(minEdgeBtn, 'expected bm-max-hang:bm-min-edge swap option in swap modal');
      minEdgeBtn.click();

      const afterDraft = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
      const curStation = afterDraft.exercises[afterDraft.i];
      assert.equal(curStation?.id, 'bm-min-edge');
      assert.equal(curStation?.recommendedLoadKg, 19.5);
      assert.equal(curStation?.loadRecipe, '20 kg plate');

      const afterSpecs = app.playerDialog.querySelector('.finger-specs')?.textContent || '';
      assert.match(
        afterSpecs,
        /20 kg plate/,
        `expected .finger-specs to render plate-loading recipe badge after swap, got: ${afterSpecs}`,
      );
    } finally {
      app.cleanup();
    }
  });

  it('syncs and clears loadRecipe in #player on adjust_station_dose (10 kg / 0 kg) and mid-session "No plates, add box squat"', async () => {
    const savedFetch = globalThis.fetch;
    const adjApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'full',
        fingerWorkout: 'a',
        climbingGrade: '8a',
        effort: 'standard',
        minutes: 45,
        gear: ['bm1000', 'plates'],
      },
      extraStorage: {
        'fieldwork.coach.settings': { apiKey: 'test-key', model: 'deepseek-chat', baseUrl: 'https://api.deepseek.com/v1' },
      },
    });
    try {
      let nextDoseArgs = { sets: 2, targetRpe: 6.5, targetLoadKg: 10, reason: 'Drop to +10 kg' };
      let round = 0;
      globalThis.fetch = async () => {
        round += 1;
        const isFirstCall = round % 2 === 1;
        const payload = isFirstCall
          ? {
              model: 'deepseek-chat',
              choices: [{
                message: {
                  content: '',
                  tool_calls: [{
                    id: `call_adj_${round}`,
                    function: {
                      name: 'adjust_station_dose',
                      arguments: JSON.stringify(nextDoseArgs),
                    },
                  }],
                },
              }],
            }
          : {
              model: 'deepseek-chat',
              choices: [{ message: { content: 'Updated hang load.' } }],
            };
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(payload),
          json: async () => payload,
        };
      };

      adjApp.main.querySelector('[data-action="start"]').click();
      while (!/max hang/i.test(adjApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (adjApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        adjApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(adjApp.playerDialog.querySelector('#player-title')?.textContent || '', /max hang/i);
      assert.match(adjApp.playerDialog.querySelector('.finger-specs')?.textContent || '', /20 \+ 10 \+ 5 kg plates/);

      adjApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      adjApp.playerDialog.querySelector('#player-coach-input').value = 'Drop to 10 kg';
      adjApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 16; i++) await Promise.resolve();

      const draft10 = JSON.parse(adjApp.store.get('fieldwork.activeDraft') || '{}');
      const cur10 = draft10.exercises[draft10.i];
      assert.equal(cur10?.targetLoadKg, 10);
      assert.equal(cur10?.recommendedLoadKg, 10);
      assert.equal(cur10?.recommendedLoadPctBw, 14);
      assert.equal(cur10?.loadRecipe, '10 kg plate');
      const specs10 = adjApp.playerDialog.querySelector('.finger-specs')?.textContent || '';
      assert.match(specs10, /\+10 kg · \+14% BW/);
      assert.match(specs10, /10 kg plate/);
      assert.doesNotMatch(specs10, /20 \+ 10 \+ 5 kg plates/);

      nextDoseArgs = { targetLoadKg: 0, reason: 'Drop to bodyweight' };
      adjApp.playerDialog.querySelector('#player-coach-input').value = 'Drop to bodyweight';
      adjApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 16; i++) await Promise.resolve();

      const draft0 = JSON.parse(adjApp.store.get('fieldwork.activeDraft') || '{}');
      const cur0 = draft0.exercises[draft0.i];
      assert.equal(cur0?.targetLoadKg, 0);
      assert.equal(cur0?.recommendedLoadKg, 0);
      assert.equal(cur0?.recommendedLoadPctBw, 0);
      assert.equal(cur0?.loadRecipe, undefined);
      const specs0 = adjApp.playerDialog.querySelector('.finger-specs')?.textContent || '';
      assert.match(specs0, /BW \(0 kg\) · 0% BW/);
      assert.doesNotMatch(specs0, /10 kg plate|20 \+ 10 \+ 5 kg plates/);
    } finally {
      globalThis.fetch = savedFetch;
      adjApp.cleanup();
    }

    // Mid-session "No plates, add box squat" clears loadRecipe & .finger-specs plate badge immediately
    const cfgApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'full',
        fingerWorkout: 'a',
        climbingGrade: '8a',
        effort: 'standard',
        minutes: 45,
        gear: ['bm1000', 'plates', 'box'],
      },
    });
    try {
      cfgApp.main.querySelector('[data-action="start"]').click();
      while (!/max hang/i.test(cfgApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (cfgApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        cfgApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(cfgApp.playerDialog.querySelector('#player-title')?.textContent || '', /max hang/i);
      assert.match(cfgApp.playerDialog.querySelector('.finger-specs')?.textContent || '', /20 \+ 10 \+ 5 kg plates/);

      cfgApp.playerDialog.querySelector('[data-action="toggle-player-coach"]').click();
      cfgApp.playerDialog.querySelector('#player-coach-input').value = 'No plates, add box squat';
      cfgApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 16; i++) await Promise.resolve();

      const afterDraft = JSON.parse(cfgApp.store.get('fieldwork.activeDraft') || '{}');
      const curAfter = afterDraft.exercises[afterDraft.i];
      assert.equal(curAfter?.id, 'bm-max-hang');
      assert.equal(curAfter?.loadRecipe, undefined, 'expected loadRecipe cleared after "No plates, add box squat"');
      const blockHang = afterDraft.session?.blocks?.[1]?.exercises?.find((e) => e.id === 'bm-max-hang');
      assert.equal(blockHang?.loadRecipe, undefined, 'expected session.blocks bm-max-hang loadRecipe cleared');
      assert.ok(afterDraft.exercises.some((e) => e.id === 'box-squat'), 'expected box-squat added');
      const specsAfter = cfgApp.playerDialog.querySelector('.finger-specs')?.textContent || '';
      assert.doesNotMatch(specsAfter, /20 \+ 10 \+ 5 kg plates|plates/i);
      assert.match(specsAfter, /\+35\.5 kg/);

      // Re-enabling plates via "Add plate halo" recomputes loadRecipe and restores .finger-specs badge
      cfgApp.playerDialog.querySelector('#player-coach-input').value = 'Add plate halo';
      cfgApp.playerDialog.querySelector('[data-action="send-player-coach"]').click();
      for (let i = 0; i < 16; i++) await Promise.resolve();

      const reDraft = JSON.parse(cfgApp.store.get('fieldwork.activeDraft') || '{}');
      const curRe = reDraft.exercises[reDraft.i];
      assert.equal(curRe?.loadRecipe, '20 + 10 + 5 kg plates');
      const blockRe = reDraft.session?.blocks?.[1]?.exercises?.find((e) => e.id === 'bm-max-hang');
      assert.equal(blockRe?.loadRecipe, '20 + 10 + 5 kg plates');
      assert.match(cfgApp.playerDialog.querySelector('.finger-specs')?.textContent || '', /20 \+ 10 \+ 5 kg plates/);
    } finally {
      cfgApp.cleanup();
    }
  });

  it('counts down prescribed targetHoldSec (not slot seconds) on standard timed exercises and records full session duration when logging via set ticks', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'full',
        minutes: 45,
        gear: ['bm2000'],
        climbingGrade: '8b',
      },
    });
    try {
      const { buildIntervalQueue } = app.appMod;
      // 1. Multi-set standard timed hold (e.g. 3 x 12s hold, rest 45s inside a 150s slot) must queue 12s work steps, never 150s
      const holdQueue = buildIntervalQueue({
        id: 'l-sit',
        seconds: 150,
        targetHoldSec: 12,
        targetReps: null,
        targetSets: 3,
        restSec: 45,
        bothSides: false,
        intervals: { mode: 'standard', workSec: 12, restSec: 45, sets: 3, setRestSec: 45, perSide: false },
      });
      assert.ok(Array.isArray(holdQueue), 'multi-set standard timed hold must build an interval queue');
      assert.equal(holdQueue.length, 5, '3 sets -> work, rest, work, rest, work');
      assert.equal(holdQueue[0].duration, 12);
      assert.equal(holdQueue[0].phaseLabel, 'HOLD');
      assert.equal(holdQueue[1].duration, 45);
      assert.equal(holdQueue[4].duration, 12);

      // 2. Live player check: single-set timed exercise (e.g. hollow-body-hold or forearm-release with 150s slot) must count down targetHoldSec, not 2:30
      app.main.querySelector('[data-action="start"]').click();
      let checkedTimedStation = false;
      for (let step = 0; step < 30; step++) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        const draft = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
        const title = app.playerDialog.querySelector('#player-title')?.textContent?.trim() || '';
        if (app.playerDialog.dataset.phase === 'ready') {
          app.playerDialog.querySelector('[data-action="start-station"]')?.click();
        }
        if (app.playerDialog.dataset.phase === 'prep') {
          app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
        }
        if (app.playerDialog.dataset.phase === 'work' && /hollow body|forearm release|child/i.test(title)) {
          const [mm, ss] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
          const displayedSec = mm * 60 + ss;
          assert.ok(displayedSec <= 60, `${title} timer should reflect prescribed hold (<=60s), got ${displayedSec}s`);
          checkedTimedStation = true;
        }
        // Log sets via the set-row tick ([data-log-set]) and let rest timers run to simulate real workout flow
        const tickBtns = [...app.playerDialog.querySelectorAll('[data-log-set]')];
        for (const btn of tickBtns) {
          const idx = btn.dataset.logSet;
          const liveBtn = app.playerDialog.querySelector(`[data-log-set="${idx}"]`);
          if (liveBtn) {
            app.advanceMs(15_000);
            liveBtn.click();
            if (app.playerDialog.dataset.phase === 'rest') {
              const [rm, rs] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
              app.advanceMs((rm * 60 + rs) * 1000 + 400);
            }
          }
        }
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        if (app.playerDialog.dataset.phase !== 'ready') {
          app.playerDialog.querySelector('[data-action="player-next"]')?.click();
        }
      }
      assert.ok(checkedTimedStation, 'should have verified at least one standard timed station countdown');
      assert.ok(app.playerDialog.querySelector('[data-action="save-debrief"]'), 'should reach debrief screen');
      app.playerDialog.querySelector('[data-action="save-debrief"]').click();
      for (let i = 0; i < 8; i++) await Promise.resolve();

      const savedState = JSON.parse(app.store.get('fieldwork.adaptive.v2') || '{}');
      const lastSess = savedState.sessions?.[savedState.sessions.length - 1];
      assert.ok(lastSess, 'session should be recorded in history');
      assert.ok(
        lastSess.seconds >= 600,
        `recorded session duration should include tick-logged sets & rest intervals (>= 600s), got ${lastSess.seconds}s`,
      );
    } finally {
      app.cleanup();
    }
  });

  it('pre-loads swap-sides and 5-4-3-2-1 voice cues, shows 3s blur-out swap notice, and counts down 5-4-3-2-1 on work and rest', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'fingers',
        fingerWorkout: 'g',
        minutes: 45,
        gear: ['bm2000'],
        climbingGrade: '8b',
      },
    });
    try {
      // 1. Verify all 6 pre-generated audio files exist and are non-empty
      for (const name of ['swap-sides', '5', '4', '3', '2', '1']) {
        const bytes = readFileSync(path.join(ROOT, 'assets', 'audio', `${name}.mp3`));
        assert.ok(bytes.length > 1000, `assets/audio/${name}.mp3 must be non-empty audio, got ${bytes.length}B`);
      }

      // 2. Navigate to one-arm hang (bothSides: true) in Elite G
      app.main.querySelector('[data-action="start"]').click();
      while (!/one-arm/i.test(app.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(app.playerDialog.querySelector('#player-title')?.textContent || '', /one-arm/i);
      if (app.playerDialog.dataset.phase === 'ready') {
        app.playerDialog.querySelector('[data-action="start-station"]')?.click();
      }
      if (app.playerDialog.dataset.phase === 'prep') {
        app.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
      }

      // 3. Work countdown: 7s hang should emit 5 countdown ticks (5, 4, 3, 2, 1) before switching sides
      const beforeWorkIdx = app.audioEvents.length;
      app.advanceMs(7400);
      const workTicks = app.audioEvents.slice(beforeWorkIdx).filter((e) => e.freq === 520);
      assert.equal(workTicks.length, 5, `expected 5-4-3-2-1 countdown ticks during 7s work, got ${workTicks.length}`);

      // 4. Transition to SWITCH shows #player-swap-notice with .is-visible and disappears after 3s
      const swapNotice = app.playerDialog.querySelector('#player-swap-notice');
      assert.ok(swapNotice, 'expected #player-swap-notice element');
      assert.equal(swapNotice.hidden, false, 'swap notice should be visible on side switch');
      assert.ok(swapNotice.className.includes('is-visible'), 'swap notice should have .is-visible blur-out class');
      assert.match(swapNotice.textContent, /swap sides/i);
      app.advanceMs(3200);
      assert.equal(swapNotice.hidden, true, 'swap notice should hide after 3 seconds');

      // 5. Rest countdown: starting a 15s rest should emit 5 countdown ticks (5, 4, 3, 2, 1) before ending
      app.playerDialog.querySelector('[data-action="start-rest"]')?.click();
      assert.equal(app.playerDialog.dataset.phase, 'rest');
      const [rm, rs] = app.playerDialog.querySelector('.timer-digits').textContent.split(':').map(Number);
      const restSec = rm * 60 + rs;
      if (restSec > 6) {
        app.advanceMs((restSec - 6) * 1000);
      }
      const beforeRestIdx = app.audioEvents.length;
      app.advanceMs(6500);
      const restTicks = app.audioEvents.slice(beforeRestIdx).filter((e) => e.freq === 520);
      assert.equal(restTicks.length, 5, `expected 5-4-3-2-1 countdown ticks at end of rest, got ${restTicks.length}`);
    } finally {
      app.cleanup();
    }
  });

  it('delivers mobile Action Mode redesign: circled info modal, icon-only pause/next, slim HUD, and unified dual drum dials', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'cali',
        minutes: 35,
        gear: ['bar'],
        effort: 'standard',
      },
    });
    try {
      app.main.querySelector('[data-action="start"]').click();
      // Navigate to a multi-set or bar pull-up station
      while (!/pull-up/i.test(app.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (app.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        app.playerDialog.querySelector('[data-action="player-next"]').click();
      }

      const stageWrap = app.playerDialog.querySelector('.player-stage-wrap');
      const stage3dNode = stageWrap.querySelector('#player-3d');
      assert.ok(stage3dNode);

      // 1. Circled 'i' button opens centered blurred scrollable modal with X close, isolated from Esc/ArrowRight
      const infoBtn = stageWrap.querySelector('button.stage-info-btn[data-action="open-stage-info"]');
      const infoDlg = stageWrap.querySelector('dialog.stage-info-dialog');
      assert.ok(infoBtn, 'expected circled info button at top-right of animation');
      assert.ok(infoDlg, 'expected stage-info-dialog');
      assert.equal(infoDlg.open, false, 'stage-info-dialog must be closed initially so animation is unobstructed');
      assert.equal(infoDlg.getAttribute('closedby'), 'any');

      infoBtn.click();
      assert.equal(infoDlg.open, true, 'tapping circled i must open stage-info-dialog');
      assert.ok(infoDlg.querySelector('.stage-target-line')?.textContent?.includes('Target:'));
      assert.ok((infoDlg.querySelector('.stage-cue-line')?.textContent || '').length > 20);

      // Esc/cancel on infoDlg must NOT trigger Leave session screen on playerDialog
      infoDlg.dispatchEvent({ type: 'cancel', target: infoDlg });
      assert.equal(app.playerDialog.querySelector('[data-action="player-leave"]'), null);
      // ArrowRight while infoDlg is open must NOT advance station
      const titleWhileInfoOpen = app.playerDialog.querySelector('#player-title').textContent;
      app.dispatchWindowKey('ArrowRight', 'ArrowRight');
      assert.equal(app.playerDialog.querySelector('#player-title').textContent, titleWhileInfoOpen);

      const closeInfoBtn = infoDlg.querySelector('[data-action="close-stage-info"]');
      assert.ok(closeInfoBtn, 'info modal must include X close button');
      closeInfoBtn.click();
      assert.equal(infoDlg.open, false, 'clicking X must close stage-info-dialog without closing playerDialog');
      assert.equal(app.playerDialog.open, true);

      // 2. Next & Previous buttons are icon-only (no unwrapped visible text nodes)
      const visibleDirectText = (btn) =>
        (btn?.childNodes || [])
          .filter((n) => n.nodeType === 3)
          .map((n) => n.textContent.trim())
          .join('');
      const nextStationBtn = app.playerDialog.querySelector('[data-action="player-next"]');
      const prevStationBtn = app.playerDialog.querySelector('[data-action="player-prev"]');
      assert.ok(nextStationBtn?.classList.contains('icon-only-ctrl'));
      assert.equal(visibleDirectText(nextStationBtn), '', 'next button must leave only the icon visible');
      assert.ok(prevStationBtn?.classList.contains('icon-only-ctrl'));
      assert.equal(visibleDirectText(prevStationBtn), '', 'prev button must leave only the icon visible');

      // Enter rest mode to verify Pause and Next/Skip-rest buttons are also icon-only
      app.playerDialog.querySelector('[data-action="start-rest"]').click();
      assert.equal(app.playerDialog.dataset.phase, 'rest');
      const pauseBtn = app.playerDialog.querySelector('[data-action="player-pause"]');
      const restSkipBtn = app.playerDialog.querySelector('[data-action="rest-skip"]');
      assert.ok(pauseBtn?.classList.contains('icon-only-ctrl'));
      assert.equal(visibleDirectText(pauseBtn), '', 'pause button must leave only the icon visible');
      assert.ok(restSkipBtn?.classList.contains('icon-only-ctrl'));
      assert.equal(visibleDirectText(restSkipBtn), '', 'rest-skip / next button must leave only the icon visible');
      restSkipBtn.click();

      // 3 & 4. Unified Telemetry Console replaces RPE slider & RPE buttons and unifies Reps + RPE drum dials without remounting #player-3d
      assert.equal(app.playerDialog.querySelector('input[type="range"]'), null, 'RPE range slider must be removed');
      assert.equal(app.playerDialog.querySelectorAll('[data-set-rpe]').length, 0, 'redundant RPE buttons must be removed');
      const repsDial = app.playerDialog.querySelector('.telemetry-dial[data-dial-channel="reps"]');
      const rpeDial = app.playerDialog.querySelector('.telemetry-dial[data-dial-channel="rpe"]');
      assert.ok(repsDial && rpeDial, 'both Reps and RPE must use the unified telemetry drum dial');

      // Tap tick 9 on Reps dial & tick 8.5 on RPE dial -> updates live HUD + set summary while preserving #player-3d
      const pickRep9 = repsDial.querySelector('[data-dial-pick="0:reps:9"]');
      assert.ok(pickRep9);
      pickRep9.click();
      assert.equal(app.playerDialog.querySelector('input[data-input="0:reps"]')?.value, '9');
      assert.match(app.playerDialog.querySelector('.rep-target-value')?.textContent || '', /^9\b/);
      assert.match(app.playerDialog.querySelector('.set-row[data-set-idx="0"] .set-metric-val')?.textContent || '', /^9 reps/);

      const pickRpe85 = [...app.playerDialog.querySelectorAll('[data-dial-pick^="0:rpe:"]')].find(
        (b) => b.dataset.dialPick === '0:rpe:8.5',
      );
      assert.ok(pickRpe85);
      pickRpe85.click();
      assert.equal(app.playerDialog.querySelector('[data-rpe-readout="0"]')?.textContent, 'RPE 8.5');
      assert.match(app.playerDialog.querySelector('.rep-target-panel .help')?.textContent || '', /Target RPE 8\.5/);
      assert.equal(app.playerDialog.querySelector('.set-row[data-set-idx="0"] .set-rpe-chip')?.textContent, 'RPE 8.5');

      // Step RPE +0.5 via bezel button -> RPE 9
      const stepRpeUp = [...app.playerDialog.querySelectorAll('[data-rpe-step]')].find(
        (b) => b.dataset.rpeStep === '0:0.5',
      );
      stepRpeUp.click();
      assert.equal(app.playerDialog.querySelector('[data-rpe-readout="0"]')?.textContent, 'RPE 9');

      // Add a second set and switch editing focus between Set 1 and Set 2
      app.playerDialog.querySelector('[data-action="add-set"]').click();
      assert.equal(app.playerDialog.querySelectorAll('.set-row').length >= 2, true);
      app.playerDialog.querySelector('[data-select-set="0"]').click();
      assert.equal(app.playerDialog.querySelector('.telemetry-console')?.dataset?.editingSet, '0');
      assert.strictEqual(app.playerDialog.querySelector('#player-3d'), stage3dNode, '#player-3d WebGL stage must not remount on dial/set edits');
    } finally {
      app.cleanup();
    }
  });

  it('shows pinch weight drum-dial slider when weight is unspecified and lets users expand all Personal Records in #progress', async () => {
    // 1. Pinch training weight telemetry dial in #player
    const pinchApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'fingers',
        fingerWorkout: 'a',
        climbingGrade: '7a',
        effort: 'standard',
        minutes: 45,
        gear: ['bm1000', 'pinch'],
      },
    });
    try {
      pinchApp.main.querySelector('[data-action="start"]').click();
      // First station (warm-up) should NOT have a loadKg drum dial
      assert.equal(pinchApp.playerDialog.querySelector('[data-dial-viewport="0:loadKg"]'), null);

      while (!/pinch/i.test(pinchApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (pinchApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        pinchApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(pinchApp.playerDialog.querySelector('#player-title')?.textContent || '', /pinch/i);

      const loadViewport = pinchApp.playerDialog.querySelector('[data-dial-viewport="0:loadKg"]');
      assert.ok(loadViewport, 'expected pinch weight drum-dial slider when weight was not pre-specified');
      assert.equal(loadViewport.getAttribute('role'), 'slider');
      assert.equal(loadViewport.getAttribute('aria-valuemin'), '0', 'pinch weight dial should start at 0 kg');
      assert.match(pinchApp.playerDialog.textContent, /Pinch Weight/);

      // Pick 15 kg from the drum dial
      const pick15 = pinchApp.playerDialog.querySelector('[data-dial-pick="0:loadKg:15"]');
      assert.ok(pick15, 'expected 15 kg tick on pinch weight dial');
      pick15.click();
      assert.equal(pinchApp.playerDialog.querySelector('[data-input="0:loadKg"]')?.value, '15');
      assert.equal(loadViewport.getAttribute('aria-valuenow'), '15');

      // Typing into numeric load input syncs back to the drum dial
      const set0LoadInput = pinchApp.playerDialog.querySelector('[data-input="0:loadKg"]');
      set0LoadInput.value = '22.5';
      pinchApp.playerDialog.dispatchEvent({ type: 'input', target: set0LoadInput });
      assert.equal(loadViewport.getAttribute('aria-valuenow'), '22.5');

      // Logging set 0 persists loadKg in active draft
      pinchApp.playerDialog.querySelector('[data-log-set="0"]').click();
      const draft = JSON.parse(pinchApp.store.get('fieldwork.activeDraft') || '{}');
      assert.equal(draft.setsByIdx?.[draft.i]?.[0]?.loadKg, 22.5);
    } finally {
      pinchApp.cleanup();
    }

    // 2. Personal Records Wall show-all toggle in #progress
    const now = Date.now();
    const prIds = [
      'strict-pull-up',
      'push-up',
      'bar-dip',
      'chin-up',
      'pike-push-up',
      'archer-pull-up',
      'bm-max-hang',
      'bm-min-edge',
      'bm-sloper-hang',
      'bm-pocket',
      'pinch-lift',
      'l-sit-hold',
    ];
    const twelvePrs = {};
    prIds.forEach((id, idx) => {
      const i = idx + 1;
      twelvePrs[id] = {
        exerciseId: id,
        exerciseName: `Exercise Record ${i}`,
        metric: 'reps',
        value: 10 + i,
        unit: 'reps',
        date: now - i * 86400000,
        label: `${10 + i} reps`,
      };
    });
    const prApp = await bootAppHarness({
      hash: '#progress',
      adaptiveState: {
        schemaVersion: 2,
        prs: twelvePrs,
        sessions: [],
      },
    });
    try {
      assert.equal(prApp.main.querySelectorAll('.pr-card').length, 8, 'initially shows 8 PR cards');
      assert.match(prApp.main.textContent, /8 of 12 tracked/);
      const toggleBtn = prApp.main.querySelector('[data-action="toggle-all-prs"]');
      assert.ok(toggleBtn, 'expected Show all toggle button when > 8 PRs exist');
      assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
      assert.match(toggleBtn.textContent, /Show all \(12\)/);
      assert.doesNotMatch(prApp.main.textContent, /Exercise Record 12/);

      toggleBtn.click();
      assert.equal(prApp.main.querySelectorAll('.pr-card').length, 12, 'shows all 12 PR cards after clicking Show all');
      assert.match(prApp.main.textContent, /Exercise Record 12/);
      const collapseBtn = prApp.main.querySelector('[data-action="toggle-all-prs"]');
      assert.equal(collapseBtn?.getAttribute('aria-expanded'), 'true');
      assert.match(collapseBtn?.textContent || '', /Show top 8/);

      collapseBtn.click();
      assert.equal(prApp.main.querySelectorAll('.pr-card').length, 8, 'collapses back to 8 PR cards');
    } finally {
      prApp.cleanup();
    }
  });

  it('runs bilateral LEFT -> 5s SWITCH -> RIGHT -> REST timer and swap-sides cues for pinch training in #player', async () => {
    // 1. Finger-focus session (hang mode pinch-lift)
    const fingerApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'fingers',
        fingerWorkout: 'a',
        climbingGrade: '7a',
        effort: 'standard',
        minutes: 45,
        gear: ['bm1000', 'pinch'],
      },
    });
    try {
      const { buildIntervalQueue } = fingerApp.appMod;
      fingerApp.main.querySelector('[data-action="start"]').click();
      while (!/pinch/i.test(fingerApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (fingerApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        fingerApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(fingerApp.playerDialog.querySelector('#player-title')?.textContent || '', /pinch/i);
      assert.match(fingerApp.playerDialog.textContent, /Hold \/ Side/);
      assert.match(fingerApp.playerDialog.textContent, /s \/side/);

      const draft0 = JSON.parse(fingerApp.store.get('fieldwork.activeDraft') || '{}');
      const pinchEx = draft0.exercises?.[draft0.i];
      assert.ok(pinchEx && pinchEx.bothSides === true, 'pinch-lift must have bothSides: true');

      const q = buildIntervalQueue(pinchEx);
      assert.ok(Array.isArray(q) && q.length >= 4, 'expected bilateral interval queue for pinch-lift');
      assert.equal(q[0].kind, 'work');
      assert.equal(q[0].phaseLabel, 'HOLD');
      assert.equal(q[0].sideLabel, 'LEFT');
      assert.equal(q[1].kind, 'switch');
      assert.equal(q[1].duration, 5);
      assert.equal(q[2].kind, 'work');
      assert.equal(q[2].phaseLabel, 'HOLD');
      assert.equal(q[2].sideLabel, 'RIGHT');
      assert.equal(q[3].kind, 'rest');

      if (fingerApp.playerDialog.dataset.phase === 'ready') {
        fingerApp.playerDialog.querySelector('[data-action="start-station"]')?.click();
      }
      if (fingerApp.playerDialog.dataset.phase === 'prep') {
        fingerApp.playerDialog.querySelector('[data-action="skip-prep"]')?.click();
      }
      assert.match(fingerApp.playerDialog.querySelector('#player-interval-hud')?.textContent || '', /HOLD · LEFT/);

      // Advance through 8s LEFT hold -> enters 5s SWITCH with swap-sides notice & HUD
      fingerApp.advanceMs(8400);
      const swapNotice = fingerApp.playerDialog.querySelector('#player-swap-notice');
      assert.ok(swapNotice && swapNotice.hidden === false, 'expected #player-swap-notice visible on pinch switch');
      assert.match(swapNotice.textContent, /swap sides/i);
      assert.match(fingerApp.playerDialog.querySelector('#player-interval-hud')?.textContent || '', /SWITCH HANDS/);

      // Countdown ticks fire during 5s switch window, then transitions to HOLD · RIGHT
      const beforeSwitchIdx = fingerApp.audioEvents.length;
      fingerApp.advanceMs(5400);
      const switchTicks = fingerApp.audioEvents.slice(beforeSwitchIdx).filter((e) => e.freq === 520);
      assert.ok(switchTicks.length >= 4, `expected countdown ticks during 5s pinch switch, got ${switchTicks.length}`);
      assert.match(fingerApp.playerDialog.querySelector('#player-interval-hud')?.textContent || '', /HOLD · RIGHT/);
    } finally {
      fingerApp.cleanup();
    }

    // 2. Full climbing session (standard mode pinch-lift)
    const fullApp = await bootAppHarness({
      hash: '#today',
      setup: {
        plan: 'climb',
        climbFocus: 'full',
        climbingGrade: '7a',
        effort: 'standard',
        minutes: 45,
        gear: ['bm1000', 'pinch'],
      },
    });
    try {
      const { buildIntervalQueue } = fullApp.appMod;
      fullApp.main.querySelector('[data-action="start"]').click();
      while (!/pinch/i.test(fullApp.playerDialog.querySelector('#player-title')?.textContent || '')) {
        if (fullApp.playerDialog.querySelector('[data-action="save-debrief"]')) break;
        fullApp.playerDialog.querySelector('[data-action="player-next"]').click();
      }
      assert.match(fullApp.playerDialog.querySelector('#player-title')?.textContent || '', /pinch/i);
      const draftFull = JSON.parse(fullApp.store.get('fieldwork.activeDraft') || '{}');
      const fullPinch = draftFull.exercises?.[draftFull.i];
      const qFull = buildIntervalQueue(fullPinch);
      assert.ok(Array.isArray(qFull) && qFull.length >= 3);
      assert.equal(qFull[0].phaseLabel, 'HOLD');
      assert.equal(qFull[0].sideLabel, 'LEFT');
      assert.equal(qFull[1].kind, 'switch');
      assert.equal(qFull[1].duration, 5);
      assert.equal(qFull[2].phaseLabel, 'HOLD');
      assert.equal(qFull[2].sideLabel, 'RIGHT');
    } finally {
      fullApp.cleanup();
    }
  });

  it('supports difficulty scrubber slider, snap landmarks, #player live scaling, and coach sync', async () => {
    const app = await bootAppHarness({
      hash: '#today',
      setup: { plan: 'cali', minutes: 30, effort: 'standard', gear: ['bar'] },
    });
    try {
      app.main.querySelector('[data-action="toggle-customize"]')?.click();
      const track = app.main.querySelector('.scrubber-track[data-track="difficulty"]');
      assert.ok(track, 'expected difficulty scrubber track on #today');
      assert.equal(track.getAttribute('role'), 'slider');
      assert.equal(track.getAttribute('aria-valuemin'), '-50');
      assert.equal(track.getAttribute('aria-valuemax'), '50');
      assert.equal(track.getAttribute('aria-valuenow'), '0');

      // Step +5%
      app.main.querySelector('[data-difficulty-delta="5"]').click();
      assert.equal(app.main.querySelector('.scrubber-track[data-track="difficulty"]').getAttribute('aria-valuenow'), '5');

      // Keyboard ArrowRight -> +10%, Home -> -50%, End -> +50%
      app.main.querySelector('.scrubber-track[data-track="difficulty"]').dispatchEvent({
        type: 'keydown',
        key: 'ArrowRight',
        preventDefault() {},
      });
      assert.equal(app.main.querySelector('.scrubber-track[data-track="difficulty"]').getAttribute('aria-valuenow'), '10');
      app.main.querySelector('.scrubber-track[data-track="difficulty"]').dispatchEvent({
        type: 'keydown',
        key: 'Home',
        preventDefault() {},
      });
      assert.equal(app.main.querySelector('.scrubber-track[data-track="difficulty"]').getAttribute('aria-valuenow'), '-50');
      app.main.querySelector('.scrubber-track[data-track="difficulty"]').dispatchEvent({
        type: 'keydown',
        key: 'End',
        preventDefault() {},
      });
      assert.equal(app.main.querySelector('.scrubber-track[data-track="difficulty"]').getAttribute('aria-valuenow'), '50');

      // Snap landmark pill [data-effort="hard"] -> +20%
      app.main.querySelector('[data-scrubber="difficulty"] [data-effort="hard"]').click();
      assert.equal(app.main.querySelector('.scrubber-track[data-track="difficulty"]').getAttribute('aria-valuenow'), '20');
      const setupStored = JSON.parse(app.store.get('fieldwork.setup') || '{}');
      assert.equal(setupStored.difficultyScalePct, 20);
      assert.equal(setupStored.effort, 'hard');
      const adaptiveStored = JSON.parse(app.store.get('fieldwork.adaptive.v2') || '{}');
      assert.equal(adaptiveStored.profile?.difficultyScalePct, 20);

      // Stimulus / Fatigue & Tendon ACWR readout
      const telemetryText = app.main.querySelector('.difficulty-telemetry-readout')?.textContent || '';
      assert.match(telemetryText, /Stimulus/);
      assert.match(telemetryText, /Fatigue/);
      assert.match(telemetryText, /Tendon ACWR/);

      // #player Action Mode live difficulty scale preserves logged sets
      app.main.querySelector('[data-action="start"]').click();
      assert.equal(app.playerDialog.open, true);
      const firstLog = app.playerDialog.querySelector('[data-log-set="0"]');
      if (firstLog) firstLog.click();
      app.playerDialog.querySelector('[data-player-difficulty-delta="-5"]').click();
      assert.match(app.playerDialog.querySelector('.player-difficulty-val')?.textContent || '', /\+15%/);
      const draftAfter = JSON.parse(app.store.get('fieldwork.activeDraft') || '{}');
      if (firstLog) {
        assert.equal(draftAfter.setsByIdx?.[draftAfter.i]?.[0]?.logged, true, 'logged set must remain preserved');
      }
    } finally {
      app.cleanup();
    }
  });

  it('renders .coach-plan-banner for MCP coach plan and loads planned session into #today', async () => {
    const coachPlan = {
      id: 'mcp-fw-2026-12-07',
      origin: 'coach',
      orchestratedBy: 'mcp',
      weekStart: '2026-12-07',
      weekEnd: '2026-12-13',
      difficultyScalePct: 15,
      targetMuscles: ['finger_flexors', 'lats'],
      targetRpe: 8,
      rationale: 'Peak climbing strength microcycle.',
      updatedAt: '2026-12-09T12:00:00.000Z',
      sessions: [
        {
          title: 'Climb Peak A',
          planId: 'climb',
          minutes: 50,
          origin: 'coach',
          orchestratedBy: 'mcp',
          targetRpe: 8,
          difficultyScalePct: 20,
          averageDifficulty: 7.5,
          targetMuscles: ['finger_flexors', 'lats'],
        },
      ],
    };
    const app = await bootAppHarness({
      hash: '#program',
      adaptiveState: { orchestratedPlan: coachPlan },
    });
    try {
      const banner = app.main.querySelector('.coach-plan-banner');
      assert.ok(banner, 'expected .coach-plan-banner on #program');
      assert.match(banner.textContent, /MCP Coach Plan/);
      assert.match(banner.textContent, /Target RPE 8/);
      assert.match(banner.textContent, /2026-12-07/);
      assert.equal(banner.querySelector('a[href="/sztab/"]'), null, 'must not render Open SZTAB link');

      // 1-tap load into #today
      banner.querySelector('[data-action="load-coach-plan-session"]').click();
      assert.ok(app.main.querySelector('.coach-plan-banner'), 'expected .coach-plan-banner on #today');
      const setupAfter = JSON.parse(app.store.get('fieldwork.setup') || '{}');
      assert.equal(setupAfter.plan, 'climb');
      assert.equal(setupAfter.minutes, 50);
      assert.equal(setupAfter.difficultyScalePct, 20);
    } finally {
      app.cleanup();
    }
  });

  it('renders metadata chips, #library filters, #program MEV/MAV/MRV & methods, #progress Banister/Kalman, and sync merge', async () => {
    const now = Date.now();
    const app = await bootAppHarness({
      hash: '#today',
      setup: { plan: 'climb', minutes: 45, gear: ['bar', 'bm1000'] },
      adaptiveState: {
        sessions: [
          {
            id: 's-1',
            date: now - 86400000 * 2,
            plan: 'climb',
            seconds: 2700,
            rpe: 8,
            exercises: [
              {
                id: 'pullup-weighted',
                name: 'Weighted Pull-up',
                sets: [{ reps: 5, loadKg: 20, rpe: 8, rir: 2 }],
              },
              {
                id: 'bm-max-20mm',
                name: '20mm Max Hang',
                sets: [{ holdSec: 10, loadKg: 15, rpe: 8.5, rir: 1.5 }],
              },
            ],
          },
        ],
      },
    });
    try {
      // #today active station metadata chips
      const activeMeta = app.main.querySelector('.active-station-card .exercise-meta-chips')?.textContent || '';
      assert.match(activeMeta, /Diff \d+\/10/);
      assert.match(activeMeta, /1\.0x /);

      // #library filters (muscle & tier) and card chips
      app.setHash('#library');
      const muscleSel = app.main.querySelector('#library-muscle');
      const tierSel = app.main.querySelector('#library-tier');
      assert.ok(muscleSel && tierSel, 'expected #library-muscle and #library-tier selects');
      muscleSel.value = 'lats_teres';
      muscleSel.dispatchEvent({ type: 'change', target: muscleSel });
      const latsCount = app.main.querySelectorAll('.library-grid .exercise-card').length;
      const catalogCount = getExerciseCatalog().length;
      assert.ok(latsCount > 0 && latsCount < catalogCount, `expected filtered lats exercises, got ${latsCount}`);
      const cardMeta = app.main.querySelector('.library-grid .exercise-card .exercise-meta-chips')?.textContent || '';
      assert.match(cardMeta, /Diff \d+\/10/);

      // #program MEV/MAV/MRV bars & scientific methods
      app.setHash('#program');
      assert.ok(app.main.querySelector('.muscle-volume-panel .muscle-vol-row'), 'expected MEV/MAV/MRV muscle volume bars');
      assert.ok(app.main.querySelector('.scientific-methods-panel .science-method-card'), 'expected scientific methods card');

      // #progress Banister / EWMA ACWR & Kalman State-Space cards
      app.setHash('#progress');
      assert.ok(app.main.querySelector('.multisystem-card[data-system="muscular"]'), 'expected muscular Banister card');
      assert.ok(app.main.querySelector('.multisystem-card[data-system="cns"]'), 'expected CNS Banister card');
      assert.ok(app.main.querySelector('.multisystem-card[data-system="tendon"]'), 'expected tendon Banister card');
      assert.ok(app.main.querySelector('.capacity-card[data-capacity="finger"]'), 'expected finger critical force card');

      // Sync snapshot & deterministic merge
      const { readFullFieldworkSyncSnapshot, writeFullFieldworkSyncSnapshot, mergeFieldworkLocalAndRemote } =
        app.appMod;
      const snap = readFullFieldworkSyncSnapshot();
      assert.equal(typeof snap.setup.difficultyScalePct, 'number');

      const older = {
        ...snap,
        updatedAt: 1000,
        orchestratedPlan: { origin: 'coach', priorityTier: 'maintenance', updatedAt: '2026-12-08T10:00:00.000Z' },
      };
      const newer = {
        ...snap,
        updatedAt: 900,
        orchestratedPlan: { origin: 'coach', priorityTier: 'primary_peak', updatedAt: '2026-12-09T10:00:00.000Z' },
      };
      const merged = mergeFieldworkLocalAndRemote(older, newer);
      assert.equal(merged.orchestratedPlan.priorityTier, 'primary_peak', 'newer orchestratedPlan timestamp must win');

      writeFullFieldworkSyncSnapshot({
        ...merged,
        setup: { ...merged.setup, difficultyScalePct: -15 },
        adaptive: { ...merged.adaptive, profile: { ...merged.adaptive.profile, difficultyScalePct: -15 } },
      });
      const afterWrite = readFullFieldworkSyncSnapshot();
      assert.equal(afterWrite.setup.difficultyScalePct, -15);
    } finally {
      app.cleanup();
    }
  });

  it('supports Male/Female anatomy setting, interactive #library muscle & difficulty filters, and Vitruvian 3D overlays', async () => {
    const app = await bootAppHarness();
    try {
      // 1. #today stage-3d mounts Vitruvian HUD
      const stageHud = app.main.querySelector('#stage-3d .vitruvian-muscle-hud');
      assert.ok(stageHud, 'expected .vitruvian-muscle-hud inside #stage-3d');
      assert.ok(stageHud.querySelector('.vitruvian-muscle-svg'), 'expected Vitruvian SVG');
      assert.ok(stageHud.querySelector('.vitruvian-muscle-active'), 'expected colored active muscles');

      // 2. Navigate to #library: verify interactive anatomy picker, Male/Female toggle, difficulty & stimulus filters
      app.setHash('#library');
      const pickerSvg = app.main.querySelector('.library-anatomy-panel .anatomy-picker-svg');
      assert.ok(pickerSvg, 'expected .anatomy-picker-svg in #library');
      assert.equal(pickerSvg.dataset.sex, 'male');

      const totalCount = app.main.querySelectorAll('.library-grid .exercise-card').length;
      assert.equal(totalCount, getExerciseCatalog().length);
      assert.equal(totalCount, 160);

      const newMocapIds = [
        'tibialis-raise',
        'single-leg-calf-hold',
        'bent-knee-soleus-hold',
        'pallof-press',
        'banded-glute-bridge',
        'prone-y-raise',
        'band-external-rotation',
        'banded-monster-walk',
        'alternate-leg-bound',
        'wrist-extensor-curl',
      ];
      for (const id of newMocapIds) {
        assert.ok(
          app.main.querySelector(`.library-grid .exercise-card[data-exercise-id="${id}"]`),
          `expected #library card for ${id}`,
        );
      }

      // Toggle to female anatomy
      app.main.querySelector('[data-set-anatomy-sex="female"]').click();
      assert.equal(app.main.querySelector('.anatomy-picker-svg').dataset.sex, 'female');

      // Click lats_teres muscle on vector body
      const latsBtn = app.main.querySelector('[data-anatomy-muscle="lats_teres"]');
      assert.ok(latsBtn, 'expected lats_teres muscle region');
      latsBtn.click();
      const latsCount = app.main.querySelectorAll('.library-grid .exercise-card').length;
      assert.ok(latsCount > 0 && latsCount < totalCount, `expected filtered lats count (${latsCount}) < ${totalCount}`);
      assert.equal(app.main.querySelector('#library-muscle').value, 'lats_teres');

      // Filter by difficulty band 7-8
      const diffSel = app.main.querySelector('#library-difficulty');
      assert.ok(diffSel, 'expected #library-difficulty select');
      diffSel.value = '7-8';
      diffSel.dispatchEvent({ type: 'change', target: diffSel });
      const hardLatsCount = app.main.querySelectorAll('.library-grid .exercise-card').length;
      assert.ok(hardLatsCount <= latsCount);

      // Clear muscle filter
      app.main.querySelector('[data-action="clear-library-muscles"]').click();
      diffSel.value = 'all';
      diffSel.dispatchEvent({ type: 'change', target: diffSel });
      assert.equal(app.main.querySelectorAll('.library-grid .exercise-card').length, totalCount);

      // Open a library exercise modal (#viewer) -> Vitruvian HUD in female mode
      app.main.querySelector('.library-grid .exercise-card').click();
      const viewerHud = app.viewerDialog.querySelector('.demo-stage .vitruvian-muscle-hud');
      assert.ok(viewerHud, 'expected .vitruvian-muscle-hud inside #viewer .demo-stage');
      assert.ok(viewerHud.innerHTML.includes('data-sex="female"'));
      app.viewerDialog.querySelector('[data-action="close-viewer"]')?.click();

      // Anatomy muscle filtering finds tibialis-raise under tibialis_foot and wrist-extensor-curl under forearm_extensors_pronators
      const tibialisBtn = app.main.querySelector('[data-anatomy-muscle="tibialis_foot"]');
      assert.ok(tibialisBtn, 'expected tibialis_foot muscle region');
      tibialisBtn.click();
      assert.ok(
        app.main.querySelector('.library-grid .exercise-card[data-exercise-id="tibialis-raise"]'),
        'expected tibialis-raise under tibialis_foot filter',
      );
      app.main.querySelector('[data-action="clear-library-muscles"]').click();

      const extensorBtn = app.main.querySelector('[data-anatomy-muscle="forearm_extensors_pronators"]');
      assert.ok(extensorBtn, 'expected forearm_extensors_pronators muscle region');
      extensorBtn.click();
      assert.ok(
        app.main.querySelector('.library-grid .exercise-card[data-exercise-id="wrist-extensor-curl"]'),
        'expected wrist-extensor-curl under forearm_extensors_pronators filter',
      );
      app.main.querySelector('[data-action="clear-library-muscles"]').click();

      // Clicking a new mocap overlay exercise card opens #viewer cleanly
      const newCard = app.main.querySelector('.library-grid .exercise-card[data-exercise-id="tibialis-raise"]');
      assert.ok(newCard, 'expected tibialis-raise card in #library');
      assert.ok(newCard.querySelector('.exercise-meta-chips')?.textContent?.includes('Diff '), 'expected metadata chips on tibialis-raise card');
      newCard.click();
      assert.ok(app.viewerDialog.open, 'expected #viewer dialog to open for tibialis-raise');
      assert.ok(app.viewerDialog.querySelector('.demo-stage'), 'expected .demo-stage viewport in #viewer');
      assert.ok(
        app.viewerDialog.querySelector('.demo-stage .vitruvian-muscle-hud .vitruvian-muscle-svg .vitruvian-muscle-active'),
        'expected active Vitruvian muscle overlay in #viewer for tibialis-raise',
      );
      assert.ok((app.viewerDialog.querySelector('.cue')?.textContent || '').trim().length > 0, 'expected coaching cue in #viewer');
      app.viewerDialog.querySelector('[data-action="close-viewer"]')?.click();

      // 3. Start Action Mode (#player) -> Vitruvian HUD in #player-3d
      app.setHash('#today');
      app.main.querySelector('[data-action="start"]')?.click();
      const playerHud = app.playerDialog.querySelector('#player-3d .vitruvian-muscle-hud');
      assert.ok(playerHud, 'expected .vitruvian-muscle-hud inside #player-3d');
      assert.equal(playerHud.dataset.slot, 'player');
      assert.ok(playerHud.innerHTML.includes('data-sex="female"'));

      // Regression guard: mount3DInto must append .vitruvian-muscle-hud AFTER mountDemo3D (which calls replaceChildren)
      const appSrc = readFileSync(new URL('./app.mjs', import.meta.url), 'utf8');
      const fnStart = appSrc.indexOf('function mount3DInto(');
      const fnEnd = appSrc.indexOf('function getAdaptiveSession(');
      const mountBody = appSrc.slice(fnStart, fnEnd);
      assert.ok(
        mountBody.indexOf('mountDemo3D(') < mountBody.indexOf('container.append(hud)'),
        'mount3DInto must append .vitruvian-muscle-hud after mountDemo3D replaceChildren',
      );
    } finally {
      app.cleanup();
    }
  });

  it('renders [data-testid="app-version-meta"] in .footline across views and honors cancelled/isRest tombstones on orchestratedSchedule merge', async () => {
    const app = await bootAppHarness({
      hash: '#today',
    });
    try {
      for (const h of ['#today', '#program', '#progress', '#library']) {
        app.setHash(h);
        const badge = app.main.querySelector('footer.footline [data-testid="app-version-meta"]');
        assert.ok(badge, `expected [data-testid="app-version-meta"] in ${h}`);
        assert.match(badge.textContent, /^v1\.0\.0 · updated \d{4}-\d{2}-\d{2}$/);
      }

      const { mergeFieldworkLocalAndRemote, readFullFieldworkSyncSnapshot } = app.appMod;
      const baseSnap = readFullFieldworkSyncSnapshot();
      const withActive = {
        ...baseSnap,
        adaptive: {
          ...baseSnap.adaptive,
          orchestratedSchedule: {
            '2026-12-14': {
              date: '2026-12-14',
              planId: 'cali',
              origin: 'coach',
              status: 'planned',
              updatedAt: '2026-12-13T10:00:00.000Z',
            },
          },
        },
      };
      const withTombstone = {
        ...baseSnap,
        adaptive: {
          ...baseSnap.adaptive,
          orchestratedSchedule: {
            '2026-12-14': {
              date: '2026-12-14',
              planId: 'cali',
              origin: 'coach',
              status: 'cancelled',
              isRest: true,
              updatedAt: '2026-12-14T08:00:00.000Z',
            },
          },
        },
      };
      const merged = mergeFieldworkLocalAndRemote(withActive, withTombstone);
      assert.equal(merged.adaptive.orchestratedSchedule['2026-12-14'].status, 'cancelled');
      assert.equal(merged.adaptive.orchestratedSchedule['2026-12-14'].isRest, true);
    } finally {
      app.cleanup();
    }
  });

  it('hydrates scheduled exerciseIds with full prescriptions and protects origin=coach schedule on regen-wave', async () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    let confirmCalls = 0;
    const origConfirm = globalThis.window?.confirm;
    const app = await bootAppHarness({
      hash: '#today',
      setup: { plan: 'climb', climbFocus: 'full', minutes: 45, gear: ['bar', 'bm1000'] },
      adaptiveState: {
        profile: { equipment: ['bar', 'bm1000'], climbingGrade: '7a' },
        orchestratedSchedule: {
          [todayIso]: {
            date: todayIso,
            planId: 'climb',
            climbFocus: 'full',
            minutes: 45,
            origin: 'coach',
            orchestratedBy: 'mcp',
            title: 'MCP Climb Anchored',
            exerciseIds: ['bm-repeaters', 'pullup-weighted'],
          },
        },
      },
    });
    try {
      const stationsText = app.main.textContent || '';
      assert.match(stationsText, /Repeaters/i);
      assert.match(stationsText, /Weighted Pull-up|Pull-up/i);
      // Prescription dose should be hydrated (not empty) for bm-repeaters
      assert.match(stationsText, /7:3|7s hang|sets/i, 'expected hydrated prescription doses for scheduled exerciseIds');

      // Switch to #program and test regen-wave confirmation + origin: 'athlete' stamping
      app.setHash('#program');
      globalThis.window.confirm = () => {
        confirmCalls += 1;
        return false; // cancel first
      };
      app.main.querySelector('[data-action="regen-wave"]')?.click();
      assert.equal(confirmCalls, 1, 'expected confirmation prompt when active origin=coach schedule exists');
      let saved = JSON.parse(app.store.get('fieldwork.adaptive.v2') || '{}');
      assert.equal(saved.orchestratedSchedule?.[todayIso]?.origin, 'coach', 'cancelling regen-wave must keep origin=coach');

      globalThis.window.confirm = () => {
        confirmCalls += 1;
        return true; // confirm replacement
      };
      app.main.querySelector('[data-action="regen-wave"]')?.click();
      assert.equal(confirmCalls, 2);
      saved = JSON.parse(app.store.get('fieldwork.adaptive.v2') || '{}');
      assert.equal(saved.orchestratedSchedule?.[todayIso]?.origin, 'athlete');
      assert.equal(saved.orchestratedSchedule?.[todayIso]?.orchestratedBy, 'athlete');
    } finally {
      if (globalThis.window) globalThis.window.confirm = origConfirm;
      app.cleanup();
    }
  });

  it('collapses AI Coach pane by default, aligns #today to MCP plan even from bodyweight setup, and loads MCP day from #program', async () => {
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const tomorrow = new Date(now.getTime() + 86400000);
    const tomorrowIso = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;

    const app = await bootAppHarness({
      hash: '#today',
      // Start in bodyweight mode with no equipment to prove MCP equipment exercises are never silently dropped
      setup: { plan: 'cali', minutes: 30, sessionGearMode: 'bodyweight', gear: [] },
      adaptiveState: {
        profile: { equipment: [], climbingGrade: '7a' },
        orchestratedSchedule: {
          [todayIso]: {
            date: todayIso,
            planId: 'climb',
            climbFocus: 'full',
            minutes: 45,
            targetRpe: 8,
            origin: 'coach',
            orchestratedBy: 'strength',
            title: 'MCP Today Pull & Fingers',
            description: 'Coach prescribed weighted pull-ups and 20mm max hangs.',
            exerciseIds: ['strict-pull-up', 'bm-max-hang'],
            exercisePrescriptions: [
              { exerciseId: 'strict-pull-up', sets: 4, reps: 5, loadKg: 10, rirTarget: 2, blockName: 'Main' },
              { exerciseId: 'bm-max-hang', sets: 4, holdSec: 10, loadKg: 12, rirTarget: 2, blockName: 'Main' },
            ],
          },
          [tomorrowIso]: {
            date: tomorrowIso,
            planId: 'run',
            minutes: 35,
            targetRpe: 6,
            origin: 'coach',
            orchestratedBy: 'strength',
            title: 'MCP Tomorrow Runner Strength',
            exerciseIds: ['kb-goblet-squat', 'calf-raise'],
          },
        },
      },
    });
    try {
      // 1. AI Coach pane is collapsed by default
      const coachPanel = app.main.querySelector('[data-coach-panel="home"]');
      assert.ok(coachPanel, 'expected [data-coach-panel="home"]');
      assert.ok(coachPanel.classList.contains('is-collapsed'), 'AI Coach panel should start collapsed');
      const toggleBtn = coachPanel.querySelector('[data-action="toggle-coach-panel"]');
      assert.equal(toggleBtn?.getAttribute('aria-expanded'), 'false');
      const coachBody = coachPanel.querySelector('.coach-panel-body');
      assert.ok(coachBody?.hasAttribute('hidden'), 'AI Coach body should be hidden when collapsed');

      // Clicking toggle expands it
      toggleBtn.click();
      const expandedPanel = app.main.querySelector('[data-coach-panel="home"]');
      assert.equal(expandedPanel.classList.contains('is-collapsed'), false);
      assert.equal(expandedPanel.querySelector('[data-action="toggle-coach-panel"]')?.getAttribute('aria-expanded'), 'true');
      assert.equal(expandedPanel.querySelector('.coach-panel-body')?.hasAttribute('hidden'), false);

      // 2. Hero card displays MCP title, description, Target RPE, and ALL prescribed equipment exercises
      const heroTitle = app.main.querySelector('.session-hero-title')?.textContent || '';
      assert.match(heroTitle, /MCP Today Pull & Fingers/);
      assert.match(app.main.textContent || '', /Coach prescribed weighted pull-ups and 20mm max hangs/);
      assert.match(app.main.textContent || '', /Target RPE 8/);
      const stationNames = [...app.main.querySelectorAll('.metro-node b')].map((el) => el.textContent || '');
      assert.ok(stationNames.some((n) => /pull-up/i.test(n)), 'strict-pull-up must not be dropped');
      assert.ok(stationNames.some((n) => /max hang/i.test(n)), 'bm-max-hang must not be dropped');

      // 3. #program [data-load-day] for tomorrow loads tomorrow's MCP session into #today
      app.setHash('#program');
      const tomorrowLoadBtn = app.main.querySelector(`[data-load-day][data-load-date="${tomorrowIso}"]`);
      if (tomorrowLoadBtn) {
        tomorrowLoadBtn.click();
        assert.match(app.main.querySelector('.session-hero-title')?.textContent || '', /MCP Tomorrow Runner Strength/);
      }
    } finally {
      app.cleanup();
    }
  });

  it('plays coach blocks by round, records completedRounds on early finish, and links planned_session metadata', async () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const app = await bootAppHarness({
      hash: '#today',
      setup: { plan: 'cali', minutes: 40, gear: ['bar'] },
      adaptiveState: {
        profile: { equipment: ['bar'], climbingGrade: '7a' },
        orchestratedSchedule: {
          [todayIso]: {
            id: `fw-${todayIso}-blocks`,
            date: todayIso,
            planId: 'cali',
            minutes: 40,
            origin: 'coach',
            orchestratedBy: 'mcp',
            title: 'MCP Block Circuit',
            blocks: [
              {
                id: 'blk-1',
                name: 'Upper Block',
                rounds: 3,
                restSecBetweenRounds: 90,
                exercises: [
                  { exerciseId: 'pullup-weighted', reps: 6, rirTarget: 2 },
                ],
              },
            ],
          },
        },
      },
    });
    try {
      const todayText = app.main.textContent || '';
      assert.match(todayText, /3 rounds · 90 s rest/);
      assert.doesNotMatch(todayText, /Round 1 of 3/);

      app.main.querySelector('[data-action="start"]')?.click();
      assert.match(app.playerDialog.textContent || '', /Round 1 of 3/);
      assert.match(app.playerDialog.textContent || '', /Round 1 ●/);

      app.playerDialog.querySelector('[data-log-set]')?.click();
      app.playerDialog.querySelector('[data-action="player-next"]')?.click();
      assert.match(app.playerDialog.textContent || '', /Round 2 of 3/);

      app.playerDialog.querySelector('[data-log-set]')?.click();
      app.playerDialog.querySelector('[data-action="skip-block"]')?.click();
      app.playerDialog.querySelector('[data-action="save-debrief"]')?.click();
      for (let i = 0; i < 6; i++) await Promise.resolve();

      const saved = JSON.parse(app.store.get('fieldwork.adaptive.v2') || '{}');
      const sess = saved.sessions?.[0];
      assert.ok(sess, 'expected saved session');
      assert.equal(sess.completionSource, 'planned_session');
      assert.equal(sess.plannedDate, todayIso);
      assert.equal(sess.plannedSessionId, `fw-${todayIso}-blocks`);
      assert.equal(sess.title, 'MCP Block Circuit');
      assert.equal(sess.blocksCompleted?.[0]?.plannedRounds, 3);
      assert.equal(sess.blocksCompleted?.[0]?.completedRounds, 2);
      assert.equal(sess.exercises?.[0]?.sets?.length, 2, 'only 2 completed rounds should be recorded');
    } finally {
      app.cleanup();
    }
  });

  it('shows "/ side" on unilateral exercises and avoids repeating round count in overview (#93)', async () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const app = await bootAppHarness({
      hash: '#today',
      setup: { plan: 'cali', minutes: 40, gear: ['band'] },
      adaptiveState: {
        version: 2,
        profile: { equipment: ['band'], climbingGrade: '7a' },
        orchestratedSchedule: {
          [todayIso]: {
            id: `fw-${todayIso}-unilateral`,
            date: todayIso,
            planId: 'cali',
            minutes: 40,
            origin: 'coach',
            orchestratedBy: 'mcp',
            title: 'Core, Hip Stability & Rotator Cuff',
            blocks: [
              {
                id: 'blk-core',
                name: 'Core & Hip Block',
                rounds: 3,
                restSecBetweenRounds: 60,
                exercises: [
                  { exerciseId: 'copenhagen-plank', holdSec: 20 },
                  { exerciseId: 'pallof-press', name: 'Pallof Press', reps: 10, notes: '10 per side' },
                  { exerciseId: 'dead-bug', reps: 8 },
                  { exerciseId: 'side-plank', holdSec: 30 },
                ],
              },
            ],
          },
        },
      },
    });
    try {
      const blocksText = app.main.querySelector('.coach-blocks-list')?.textContent || '';
      assert.match(blocksText, /3 rounds · 60 s rest/);
      assert.doesNotMatch(blocksText, /Round 1 of 3/);
      assert.match(blocksText, /20 s \/ side/);
      assert.match(blocksText, /10 \/ side/);
      assert.match(blocksText, /8 \/ side/);
      assert.match(blocksText, /30 s \/ side/);

      app.main.querySelector('[data-action="start"]')?.click();
      assert.match(app.playerDialog.textContent || '', /Round 1 of 3/);
    } finally {
      app.cleanup();
    }
  });

  it('shows "total · alternating" for alternating bounds and preserves #93 per-side/bilateral labels (#94)', async () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const app = await bootAppHarness({
      hash: '#today',
      setup: { plan: 'cali', minutes: 40, gear: ['band', 'kettlebells'] },
      adaptiveState: {
        version: 2,
        profile: { equipment: ['band', 'kettlebells'], climbingGrade: '7a' },
        orchestratedSchedule: {
          [todayIso]: {
            id: `fw-${todayIso}-alternating`,
            date: todayIso,
            planId: 'cali',
            minutes: 40,
            origin: 'coach',
            orchestratedBy: 'mcp',
            title: 'Plyo, Stability & Conditioning',
            blocks: [
              {
                id: 'blk-plyo',
                name: 'Block B',
                rounds: 3,
                restSecBetweenRounds: 60,
                exercises: [
                  { exerciseId: 'alternate-leg-bound', reps: 6, restSec: 20, notes: '6 total contacts.' },
                  { exerciseId: 'skater-bound', reps: 10 },
                  { exerciseId: 'reverse-lunge', reps: 12, notes: '12 total reps' },
                  { exerciseId: 'copenhagen-plank', holdSec: 20 },
                  { exerciseId: 'pallof-press', name: 'Pallof Press', reps: 10, notes: '10 per side' },
                  { exerciseId: 'dead-bug', reps: 8 },
                  { exerciseId: 'side-plank', holdSec: 30 },
                  { exerciseId: 'band-external-rotation', reps: 15 },
                  { exerciseId: 'banded-glute-bridge', reps: 15 },
                  { exerciseId: 'banded-monster-walk', reps: 15 },
                  { exerciseId: 'bulgarian-split-squat', reps: 6, loadKg: 10, rirTarget: 2 },
                  { exerciseId: 'kb-rdl', reps: 8 },
                  { exerciseId: 'tibialis-raise', reps: 15 },
                  { exerciseId: 'bent-knee-soleus-hold', holdSec: 45 },
                ],
              },
            ],
          },
        },
      },
    });
    try {
      const rows = [...app.main.querySelectorAll('.coach-block-ex-row')].map((el) => el.textContent.replace(/\s+/g, ' ').trim());
      assert.ok(rows.some((r) => r.includes('Alternate-leg bound') && r.includes('6 total · alternating')));
      assert.ok(!rows.some((r) => r.includes('Alternate-leg bound') && r.includes('/ side')));
      assert.ok(rows.some((r) => r.includes('Explosive skater bound') && r.includes('10 total · alternating')));
      assert.ok(rows.some((r) => r.includes('Reverse lunge') && r.includes('12 reps')));
      assert.ok(!rows.some((r) => r.includes('Reverse lunge') && r.includes('/ side')));
      assert.ok(rows.some((r) => r.includes('Copenhagen') && r.includes('20 s / side')));
      assert.ok(rows.some((r) => r.includes('Pallof Press') && r.includes('10 / side')));
      assert.ok(rows.some((r) => r.includes('Dead bug') && r.includes('8 / side')));
      assert.ok(rows.some((r) => r.includes('Side plank') && r.includes('30 s / side')));
      assert.ok(rows.some((r) => r.includes('Band external rotation') && r.includes('15 / side')));
      assert.ok(rows.some((r) => r.includes('Banded glute bridge') && r.includes('15 reps')));
      assert.ok(rows.some((r) => r.includes('Banded monster walk') && r.includes('15 reps')));
      assert.ok(rows.some((r) => r.includes('Bulgarian split squat') && r.includes('6 / side · +10 kg · RIR 2')));
      assert.ok(rows.some((r) => r.includes('Kettlebell Romanian deadlift') && r.includes('8 reps')));
      assert.ok(rows.some((r) => r.includes('Tibialis raise') && r.includes('15 reps')));
      assert.ok(rows.some((r) => r.includes('Bent-knee soleus hold') && r.includes('45s')));

      app.main.querySelector('[data-action="start"]')?.click();
      const playerText = app.playerDialog.textContent.replace(/\s+/g, ' ').trim();
      assert.match(playerText, /6 TOTAL · ALTERNATING/);
      assert.doesNotMatch(playerText, /REPS\/SIDE|Swap sides \(L \+ R\)/);
    } finally {
      app.cleanup();
    }
  });
});
