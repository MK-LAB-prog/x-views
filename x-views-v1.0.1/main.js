(() => {
  'use strict';
  if (window.__XV_LOADED__) return;
  window.__XV_LOADED__ = true;

  const BEARER = 'AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
  const cache = new Map();          // id -> {count:number|null, state}
  const pending = new Set();
  const queue = [];
  const stats = { fromNet: 0, fromFiber: 0, fromApi: 0, apiErr: 0, injected: 0, lastErr: '' };
  window.__XV__ = { cache, stats };

  let qidByRestId = null;           // queryId of TweetResultByRestId
  let lastFeatures = null;          // features JSON captured from X's own requests
  let lastFieldToggles = null;

  const SVG = '<svg viewBox="0 0 24 24" aria-hidden="true" style="width:18.75px;height:18.75px;fill:currentColor;vertical-align:text-bottom"><g><path d="M8.75 21V3h2v18h-2zM18 21V8.5h2V21h-2zM4 21l.004-10h2L6 21H4zm9.248 0v-7h2v7h-2z"></path></g></svg>';

  // ---------- 数字格式（与 X 中文显示一致） ----------
  function lang() { return (document.documentElement.lang || navigator.language || 'zh').toLowerCase(); }
  function fmt(n) {
    if (n == null || !isFinite(n)) return '';
    const one = (v) => { const x = Math.floor(v * 10) / 10; return x % 1 === 0 ? x.toFixed(0) : x.toFixed(1); };
    if (lang().startsWith('zh')) {
      const tw = /hant|tw|hk|mo/.test(lang());
      const W = tw ? '萬' : '万', Y = tw ? '億' : '亿';
      if (n < 10000) return n.toLocaleString('en-US');
      if (n < 1e8) return n < 1e6 ? one(n / 1e4) + W : Math.floor(n / 1e4).toLocaleString('en-US') + W;
      return one(n / 1e8) + Y;
    }
    if (n < 1000) return String(n);
    if (n < 1e6) return one(n / 1e3) + 'K';
    if (n < 1e9) return one(n / 1e6) + 'M';
    return one(n / 1e9) + 'B';
  }

  // ---------- 来源 1：读取 X 自己的接口返回 ----------
  function put(id, views, src) {
    if (!id || !views || typeof views !== 'object') return false;
    const c = views.count != null ? Number(views.count) : null;
    const prev = cache.get(String(id));
    if (prev && prev.count != null && (c == null || c <= prev.count)) return false;
    cache.set(String(id), { count: isFinite(c) ? c : null, state: views.state || (isFinite(c) ? 'EnabledWithCount' : 'Disabled') });
    if (cache.size > 8000) cache.delete(cache.keys().next().value);
    if (src) stats[src]++;
    return true;
  }
  function walk(node, d) {
    if (!node || typeof node !== 'object' || d > 80) return;
    if (Array.isArray(node)) { for (const x of node) walk(x, d + 1); return; }
    if (node.views && typeof node.views === 'object') {
      const id = node.rest_id || node.id_str || (node.legacy && node.legacy.id_str);
      put(id, node.views, 'fromNet');
    }
    for (const k in node) { const v = node[k]; if (v && typeof v === 'object') walk(v, d + 1); }
  }
  function onText(t) {
    if (typeof t !== 'string' || t.indexOf('"views"') < 0) return;
    try { walk(JSON.parse(t), 0); schedule(); } catch (e) {}
  }
  const isGql = (u) => typeof u === 'string' && u.indexOf('/graphql/') >= 0;

  // 让 X 自己的请求带上浏览数字段
  function patchFeatureObj(f) {
    if (!f || typeof f !== 'object') return f;
    f.view_counts_everywhere_api_enabled = true;
    return f;
  }
  function learnFromUrl(u) {
    try {
      const url = new URL(u, location.origin);
      const m = url.pathname.match(/\/graphql\/([^/]+)\/([^/?]+)/);
      if (m && m[2] === 'TweetResultByRestId') qidByRestId = m[1];
      const f = url.searchParams.get('features');
      if (f) { lastFeatures = JSON.parse(f); }
      const ft = url.searchParams.get('fieldToggles');
      if (ft) lastFieldToggles = ft;
    } catch (e) {}
  }
  function patchUrl(u) {
    try {
      if (!isGql(u)) return u;
      const url = new URL(u, location.origin);
      const f = url.searchParams.get('features');
      if (!f) return u;
      const obj = JSON.parse(f);
      if (obj.view_counts_everywhere_api_enabled === true) return u;
      if (!('view_counts_everywhere_api_enabled' in obj)) return u; // 不认识的接口不动
      url.searchParams.set('features', JSON.stringify(patchFeatureObj(obj)));
      return url.toString();
    } catch (e) { return u; }
  }
  function patchBody(b) {
    if (typeof b !== 'string' || b.indexOf('view_counts_everywhere_api_enabled') < 0) return b;
    try {
      const o = JSON.parse(b);
      if (o && o.features) { patchFeatureObj(o.features); lastFeatures = o.features; }
      return JSON.stringify(o);
    } catch (e) { return b; }
  }

  try {
    const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) {
      try {
        if (isGql(String(u))) { u = patchUrl(String(u)); learnFromUrl(u); arguments[1] = u; this.__xvG = 1; }
      } catch (e) {}
      return XO.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function (body) {
      if (this.__xvG) {
        try { if (typeof body === 'string') arguments[0] = patchBody(body); } catch (e) {}
        this.addEventListener('load', () => {
          try {
            if (this.responseType === '' || this.responseType === 'text') onText(this.responseText);
            else if (this.responseType === 'json' && this.response) { walk(this.response, 0); schedule(); }
          } catch (e) {}
        });
      }
      return XS.apply(this, arguments);
    };
  } catch (e) {}

  try {
    const F = window.fetch;
    if (typeof F === 'function') {
      const wrapped = function (input, init) {
        let url = typeof input === 'string' ? input : (input && input.url);
        let gql = false;
        try {
          if (isGql(url)) {
            gql = true;
            const nu = patchUrl(url); learnFromUrl(nu);
            if (nu !== url) { if (typeof input === 'string') input = nu; else input = new Request(nu, input); }
            if (init && typeof init.body === 'string') init = Object.assign({}, init, { body: patchBody(init.body) });
          }
        } catch (e) {}
        const p = F.call(window, input, init);
        if (gql && !(init && init.__xv)) p.then((r) => { try { r.clone().text().then(onText).catch(() => {}); } catch (e) {} }).catch(() => {});
        return p;
      };
      window.fetch = wrapped;
    }
  } catch (e) {}

  // ---------- 来源 2：读页面组件数据 ----------
  function fiberOf(el) {
    for (const k in el) if (k.startsWith('__reactFiber$') || k.startsWith('__reactProps$')) return el[k];
    return null;
  }
  function scanObj(o, id, d, seen) {
    if (!o || typeof o !== 'object' || d > 4 || seen.has(o)) return null;
    seen.add(o);
    if (o.views && typeof o.views === 'object') {
      const oid = String(o.rest_id || o.id_str || (o.legacy && o.legacy.id_str) || '');
      if (!id || oid === id) return o.views;
    }
    for (const k in o) {
      if (k === 'children' || k === '_owner' || k.startsWith('_')) continue;
      const v = o[k];
      if (v && typeof v === 'object' && !(v instanceof Node)) {
        const r = scanObj(v, id, d + 1, seen); if (r) return r;
      }
    }
    return null;
  }
  function fromFiber(article, id) {
    let f = null;
    for (const k in article) if (k.startsWith('__reactFiber$')) { f = article[k]; break; }
    const seen = new WeakSet();
    for (let i = 0; i < 60 && f; i++, f = f.return) {
      const v = scanObj(f.memoizedProps, id, 0, seen);
      if (v) return v;
    }
    return null;
  }

  // ---------- 来源 3：用当前登录状态逐条查询（限速） ----------
  function ct0() { const m = document.cookie.match(/(?:^|;\s*)ct0=([^;]+)/); return m ? m[1] : ''; }
  async function findQid() {
    if (qidByRestId) return qidByRestId;
    const srcs = [...document.querySelectorAll('script[src]')].map((s) => s.src).filter((s) => /\/responsive-web\/client-web[^/]*\/(main|api)\./.test(s));
    for (const s of srcs) {
      try {
        const t = await (await fetch(s, { __xv: 1 })).text();
        const m = t.match(/queryId:"([^"]+)",operationName:"TweetResultByRestId"/);
        if (m) { qidByRestId = m[1]; return qidByRestId; }
      } catch (e) {}
    }
    return null;
  }
  let apiBusy = 0, apiCooldownUntil = 0;
  const extraFeatures = {};
  async function apiFetch(id) {
    const qid = await findQid();
    const tok = ct0();
    if (!qid || !tok) { stats.lastErr = !qid ? 'no-qid' : 'no-ct0'; return; }
    const features = Object.assign({}, lastFeatures || {}, extraFeatures, { view_counts_everywhere_api_enabled: true });
    const vars = { tweetId: id, withCommunity: false, includePromotedContent: false, withVoice: false };
    const url = `/i/api/graphql/${qid}/TweetResultByRestId?variables=${encodeURIComponent(JSON.stringify(vars))}&features=${encodeURIComponent(JSON.stringify(features))}` + (lastFieldToggles ? `&fieldToggles=${encodeURIComponent(lastFieldToggles)}` : '');
    const r = await fetch(url, {
      __xv: 1, credentials: 'include',
      headers: { authorization: 'Bearer ' + decodeURIComponent(BEARER), 'x-csrf-token': tok, 'x-twitter-auth-type': 'OAuth2Session', 'x-twitter-active-user': 'yes', 'content-type': 'application/json' },
    });
    if (r.status === 429) { apiCooldownUntil = Date.now() + 60000; stats.lastErr = '429'; return 'retry'; }
    const j = await r.json().catch(() => null);
    if (j && j.errors && /features cannot be null|following features/i.test(JSON.stringify(j.errors))) {
      const msg = j.errors.map((e) => e.message).join(' ');
      const m = msg.split(':').pop() || '';
      m.split(',').map((s) => s.trim()).filter(Boolean).forEach((k) => { extraFeatures[k] = false; });
      stats.lastErr = 'features'; return 'retry';
    }
    if (j) { const before = stats.fromNet; walk(j, 0); const got = stats.fromNet - before; stats.fromNet = before; if (got) stats.fromApi++; else stats.apiErr++; }
    if (!cache.has(id)) cache.set(id, { count: null, state: 'Unknown' });
  }
  function enqueue(id) {
    if (cache.has(id) || pending.has(id)) return;
    pending.add(id); queue.push(id); pump();
  }
  async function pump() {
    if (apiBusy >= 2 || !queue.length) return;
    if (Date.now() < apiCooldownUntil) { setTimeout(pump, 5000); return; }
    apiBusy++;
    const id = queue.shift();
    try {
      let tries = 0, res;
      do { res = await apiFetch(id); tries++; } while (res === 'retry' && tries < 3 && Date.now() >= apiCooldownUntil);
      if (res === 'retry') queue.push(id);
    } catch (e) { stats.apiErr++; stats.lastErr = String(e && e.message || e); }
    pending.delete(id);
    apiBusy--;
    schedule();
    setTimeout(pump, 350);
  }

  // ---------- 显示 ----------
  const LIKE_SEL = '[data-engagement-action="like"],[data-engagement-action="unlike"],[data-testid="like"],[data-testid="unlike"]';
  function permalinkOf(article) {
    const t = article.querySelector('a[href*="/status/"] time');
    let h = t ? t.closest('a').getAttribute('href') : null;
    if (!h) {
      for (const a of article.querySelectorAll('a[href*="/status/"]')) {
        if (a.closest('article') !== article) continue;
        const x = a.getAttribute('href') || '';
        if (/^\/[^/]+\/status\/\d+$/.test(x)) { h = x; break; }
      }
    }
    return h ? h.replace(/\/(photo|video|analytics|media_tags|quotes|retweets|likes)(\/.*)?$/, '') : '';
  }
  function tweetIdOf(article) {
    const m = permalinkOf(article).match(/\/status\/(\d+)/);
    return m ? m[1] : null;
  }
  function isFocal(article) {
    const m = location.pathname.match(/\/status\/(\d+)/);
    if (!m) return false;
    return tweetIdOf(article) === m[1];
  }
  function ensureStyle() {
    if (document.getElementById('xv-style')) return;
    const s = document.createElement('style'); s.id = 'xv-style';
    s.textContent = `.xv-box{display:flex;align-items:center;flex:1 1 0;min-width:0;justify-content:flex-start}
.xv-a{display:inline-flex;align-items:center;gap:2px;color:inherit;opacity:.85;text-decoration:none;font-size:13px;line-height:16px;padding:0 4px;border-radius:9999px;cursor:pointer;white-space:nowrap}
.xv-a:hover{color:rgb(29,155,240);opacity:1}
.xv-n{padding-left:3px;font-variant-numeric:tabular-nums}`;
    (document.head || document.documentElement).appendChild(s);
  }
  function groupOf(article) {
    for (const g of article.querySelectorAll('[role="group"]')) {
      if (g.closest('article') === article && g.querySelector(LIKE_SEL)) return g;
    }
    return null;
  }
  function likeSlot(group) {
    for (const c of group.children) if (c.matches(LIKE_SEL) || c.querySelector(LIKE_SEL)) return c;
    return null;
  }
  function render(article) {
    if (article.parentElement && article.parentElement.closest('article')) return; // 引用帖子
    const group = groupOf(article);
    if (!group) return;
    let box = group.querySelector(':scope > .xv-box');
    if (isFocal(article)) { if (box) box.remove(); return; }
    if (group.querySelector('a[href$="/analytics"]:not(.xv-a)')) { if (box) box.remove(); return; }
    const id = tweetIdOf(article);
    if (!id) return;
    let info = cache.get(id);
    if (!info || info.count == null) {
      const v = fromFiber(article, id);
      if (v && put(id, v, 'fromFiber')) info = cache.get(id);
    }
    if (!info) enqueue(id);
    const text = info && info.count != null ? fmt(info.count) : '';
    if (!box) {
      box = document.createElement('div'); box.className = 'xv-box';
      const a = document.createElement('a'); a.className = 'xv-a'; a.innerHTML = SVG + '<span class="xv-n"></span>';
      a.addEventListener('click', (e) => e.stopPropagation(), true);
      box.appendChild(a);
      const ls = likeSlot(group);
      if (ls && ls.nextSibling) group.insertBefore(box, ls.nextSibling); else group.appendChild(box);
      const ref = ls && (ls.querySelector('button') || ls);
      if (ref) { const cs = getComputedStyle(ref); a.style.color = cs.color; a.style.fontFamily = cs.fontFamily; }
      stats.injected++;
    }
    const a = box.firstChild;
    if (box.dataset.id !== id || a.querySelector('.xv-n').textContent !== text) {
      box.dataset.id = id;
      a.querySelector('.xv-n').textContent = text;
      const link = permalinkOf(article);
      if (link) a.href = link + '/analytics';
      a.title = info && info.count != null ? `${info.count.toLocaleString('en-US')} 次浏览` : '浏览数加载中';
      box.style.visibility = text ? 'visible' : 'hidden';
    }
  }
  let sched = false;
  function schedule() {
    if (sched) return; sched = true;
    requestAnimationFrame(() => {
      sched = false;
      ensureStyle();
      document.querySelectorAll('article').forEach((a) => { try { render(a); } catch (e) { stats.lastErr = String(e && e.message); } });
    });
  }
  function start() {
    if (!document.body) return void document.addEventListener('DOMContentLoaded', start, { once: true });
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    setInterval(() => { if (!document.hidden) schedule(); }, 3000);
    schedule();
  }
  start();
})();
