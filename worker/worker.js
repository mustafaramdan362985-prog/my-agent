/**
 * مساعد مصطفى — Cloudflare Worker (الخطة المجانية)
 * -------------------------------------------------
 * - المفاتيح كلها في Secrets بتاعة الـ Worker، مش في الصفحة ولا في أي ريبو.
 * - بيجرب أكتر من مزود بالترتيب: Gemini -> Groq -> Cerebras -> OpenRouter
 *   ولو واحد خلص حده اليومي أو رجع خطأ، بينتقل للتاني أوتوماتيك.
 * - /chat  : الشات (بروكسي للموديل)
 * - /read  : يقرا صفحة ويب ويرجع نصها (عشان الصفحة مش بتقدر تعمل fetch لمواقع تانية)
 * - /jobs  : ملخص الوظايف من ريبو jobs-bot
 * - /site  : ينشر صفحة HTML على GitHub Pages في ريبو agent-sites
 * - /health: يقولك أي مزود متسجل (بدون ما يظهر أي مفتاح)
 */

const PROVIDERS = [
  { id: 'gemini', kind: 'gemini', keyEnv: 'GEMINI_API_KEY',
    models: ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.5-flash'] },
  { id: 'groq', kind: 'openai', base: 'https://api.groq.com/openai/v1', keyEnv: 'GROQ_API_KEY',
    models: ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b'] },
  { id: 'cerebras', kind: 'openai', base: 'https://api.cerebras.ai/v1', keyEnv: 'CEREBRAS_API_KEY',
    models: ['gpt-oss-120b', 'llama3.1-8b'] },
  { id: 'mistral', kind: 'openai', base: 'https://api.mistral.ai/v1', keyEnv: 'MISTRAL_API_KEY',
    models: ['mistral-small-latest', 'open-mistral-nemo'] },
  { id: 'openrouter', kind: 'openai', base: 'https://openrouter.ai/api/v1', keyEnv: 'OPENROUTER_API_KEY',
    models: ['deepseek/deepseek-chat-v3.1:free', 'z-ai/glm-4.5-air:free'] },
];

const DEFAULT_ORIGINS = [
  'https://mustafaramdan362985-prog.github.io',
];

function allowedOrigins(env) {
  const extra = (env.SITE_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  return new Set([...DEFAULT_ORIGINS, ...extra]);
}

function cors(origin, env) {
  const ok = origin && (allowedOrigins(env).has(origin) || origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1'));
  return {
    'Access-Control-Allow-Origin': ok ? origin : 'https://mustafaramdan362985-prog.github.io',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function json(data, status, origin, env) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin, env) },
  });
}

/* ---------- rate limit بسيط لكل IP ---------- */
const hits = new Map();
function limited(ip, max = 40, windowMs = 60000) {
  const now = Date.now();
  const rec = hits.get(ip) || { n: 0, t: now };
  if (now - rec.t > windowMs) { rec.n = 0; rec.t = now; }
  rec.n++;
  hits.set(ip, rec);
  if (hits.size > 2000) hits.clear();
  return rec.n > max;
}

/* ---------- تحويل الرسايل لصيغة Gemini ---------- */
function toGemini(messages, system) {
  const contents = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    if (!m.content) continue;
    if (contents.length && contents[contents.length - 1].role === role) {
      contents[contents.length - 1].parts[0].text += '\n\n' + m.content;
    } else {
      contents.push({ role, parts: [{ text: m.content }] });
    }
  }
  if (!contents.length || contents[0].role !== 'user') {
    contents.unshift({ role: 'user', parts: [{ text: 'السلام عليكم' }] });
  }
  const body = { contents, generationConfig: { temperature: 0.7, maxOutputTokens: 3072 } };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  return body;
}

function pickGeminiText(d) {
  const c = d.candidates && d.candidates[0];
  if (!c || !c.content || !c.content.parts) return null;
  const t = c.content.parts.map(p => p.text || '').join('').trim();
  return t || null;
}

async function callGemini(provider, model, key, messages, system, signal) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(toGemini(messages, system)),
    signal,
  });
  const txt = await r.text();
  if (!r.ok) {
    const err = new Error(`gemini ${r.status}: ${txt.slice(0, 300)}`);
    err.status = r.status;
    throw err;
  }
  const d = JSON.parse(txt);
  const out = pickGeminiText(d);
  if (!out) {
    const err = new Error('gemini: empty response');
    err.status = 502;
    throw err;
  }
  return out;
}

async function callOpenAI(provider, model, key, messages, system, signal) {
  const msgs = system ? [{ role: 'system', content: system }, ...messages] : messages;
  const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` };
  if (provider.id === 'openrouter') {
    headers['HTTP-Referer'] = 'https://mustafaramdan362985-prog.github.io';
    headers['X-Title'] = 'Mostafa Agent';
  }
  const r = await fetch(`${provider.base}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ model, messages: msgs, temperature: 0.7, max_tokens: 3072 }),
    signal,
  });
  const txt = await r.text();
  if (!r.ok) {
    const err = new Error(`${provider.id} ${r.status}: ${txt.slice(0, 300)}`);
    err.status = r.status;
    throw err;
  }
  const d = JSON.parse(txt);
  const out = d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
  if (!out) {
    const err = new Error(`${provider.id}: empty response`);
    err.status = 502;
    throw err;
  }
  return out.trim();
}


/* ---------- التحقق من كود الوصول (وضع شخصي) ---------- */
async function sha256hex(txt) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
async function isOwner(code, env) {
  if (!env.ACCESS_CODE_HASH || !code) return false;
  try { return (await sha256hex(String(code))) === String(env.ACCESS_CODE_HASH).toLowerCase(); } catch (e) { return false; }
}

/* حد يومي تقريبي لكل IP (بيتحسب جوّه نفس نسخة الـWorker) */
const daily = new Map();
function dailyLimited(ip, max) {
  const day = new Date().toISOString().slice(0, 10);
  const rec = daily.get(ip);
  if (!rec || rec.day !== day) { daily.set(ip, { day, n: 1 }); return false; }
  rec.n++;
  if (daily.size > 5000) daily.clear();
  return rec.n > max;
}

/* ---------- /chat ---------- */
async function handleChat(body, env, origin) {
  const messages = Array.isArray(body.messages) ? body.messages.slice(-20) : [];
  const owner = await isOwner(body.code, env);
  const memory = owner && typeof env.MEMORY_PROFILE === 'string' ? env.MEMORY_PROFILE : '';
  const base = typeof body.system === 'string' ? body.system.slice(0, 20000) : '';
  const system = (memory ? '# بروفايل المستخدم وقواعده (سري، على السيرفر)\n' + memory + '\n\n' : '') + base;
  if (!messages.length) return json({ error: 'مفيش رسايل' }, 400, origin, env);

  const userKey = String(body.userKey || '').trim();
  const userProv = String(body.userProvider || 'gemini').trim();
  const tried = [];
  const queue = [];
  if (userKey) {
    const up = PROVIDERS.find(x => x.id === userProv);
    if (!up) return json({ error: 'المزود ده مش مدعوم' }, 400, origin, env);
    for (const m of up.models) queue.push([up, m]);
  } else {
    for (const p of PROVIDERS) if (p.models[0]) queue.push([p, p.models[0]]);
    for (const p of PROVIDERS) for (const m of p.models.slice(1)) queue.push([p, m]);
  }

  for (const [p, model] of queue) {
    const key = userKey || env[p.keyEnv];
    if (!key) { tried.push(p.id + ': مفيش مفتاح'); continue; }
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 14000);
    try {
      const reply = p.kind === 'gemini'
        ? await callGemini(p, model, key, messages, system, ac.signal)
        : await callOpenAI(p, model, key, messages, system, ac.signal);
      clearTimeout(timer);
      return json({ reply, provider: p.id, model, byok: Boolean(userKey) }, 200, origin, env);
    } catch (e) {
      clearTimeout(timer);
      tried.push(p.id + '/' + model + ': ' + (e.message || e));
    }
  }
  return json({
    error: userKey
      ? 'مفتاحك مش شغال أو خلص حده. اتأكد إنه صح وإنه لنفس المزود، أو غيّره من الإعدادات.'
      : 'خلص حد كل المزودين المجانيين دلوقتي. استنى شوية أو بكرة الصبح. ولو عندك مفتاح مجاني خاص بيك، حطه من الإعدادات.',
    tried,
  }, 503, origin, env);
}

/* ---------- /read ---------- */
function htmlToText(html) {
  let s = html;
  s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ')
       .replace(/<style[\s\S]*?<\/style>/gi, ' ')
       .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
       .replace(/<!--[\s\S]*?-->/g, ' ');
  const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleM ? decodeEntities(titleM[1]).trim() : '';
  s = s.replace(/<\/(p|div|li|h[1-6]|tr|br|section|article)>/gi, '\n')
       .replace(/<br\s*\/?>/gi, '\n')
       .replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  s = s.replace(/[ \t\u00a0]+/g, ' ').replace(/\n\s*\n\s*\n+/g, '\n\n').trim();
  return { title, text: s };
}

function decodeEntities(s) {
  const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", '#34': '"' };
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return map[e] !== undefined ? map[e] : m;
  });
}

async function handleRead(body, origin, env) {
  const url = String(body.url || '');
  if (!/^https?:\/\//i.test(url)) return json({ error: 'لينك غير صالح' }, 400, origin, env);
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 20000);
  let status = 0;
  try {
    const r = await fetch(url, {
      signal: ac.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MostafaAgent/1.0)', 'Accept': 'text/html,application/xhtml+xml,text/plain' },
      redirect: 'follow',
    });
    clearTimeout(timer);
    status = r.status;
    const ct = r.headers.get('content-type') || '';
    const raw = await r.text();
    let out = ct.includes('text/html') ? htmlToText(raw) : { title: '', text: raw.replace(/[ \t]+/g, ' ').trim() };
    const challenge = /just a moment|performing security verification|enable javascript and cookies|attention required/i;
    if (r.status >= 400 || challenge.test(out.text.slice(0, 400))) {
      try {
        const jr = await fetch('https://r.jina.ai/' + url, { headers: { 'User-Agent': 'MostafaAgent/1.0' } });
        if (jr.ok) {
          const jt = await jr.text();
          if (jt && !challenge.test(jt.slice(0, 400))) out = { title: '', text: jt.replace(/^Title:[^\n]*\n/, '').trim() };
        }
      } catch (e) {}
    }
    if (!out.text || challenge.test(out.text.slice(0, 300))) {
      return json({ url, status, error: 'الصفحة بتحمي نفسها من القراءة الآلية (حماية Cloudflare)، محتاجة تتفتح من متصفحك انت.' }, 200, origin, env);
    }
    return json({ url, status, title: out.title, text: out.text.slice(0, 14000), truncated: out.text.length > 14000 }, 200, origin, env);
  } catch (e) {
    clearTimeout(timer);
    return json({ url, error: 'مش قادر أفتح اللينك: ' + (e.message || e) }, 502, origin, env);
  }
}

async function handleJobs(env, origin, code) {
  if (!(await isOwner(code, env))) return json({ issues: [], error: 'الوظايف متاحة في الوضع الشخصي بس' }, 200, origin, env);
  const repo = env.JOBS_REPO || 'mustafaramdan362985-prog/jobs-bot';
  const headers = { 'Accept': 'application/vnd.github+json', 'User-Agent': 'MostafaAgent' };
  if (env.GH_TOKEN) headers['Authorization'] = `Bearer ${env.GH_TOKEN}`;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/issues?state=open&per_page=5`, { headers });
    if (!r.ok) return json({ error: `github ${r.status}` }, 502, origin, env);
    const issues = (await r.json()).filter(i => !i.pull_request).slice(0, 2);
    const out = [];
    for (const i of issues) {
      let extra = '';
      try {
        const cr = await fetch(`https://api.github.com/repos/${repo}/issues/${i.number}/comments?per_page=30`, { headers });
        if (cr.ok) {
          const cs = await cr.json();
          extra = cs.map(c => (c.body || '')).join('\n---\n');
        }
      } catch (e) {}
      out.push({
        number: i.number, title: i.title, url: i.html_url, created_at: i.created_at,
        body: ((i.body || '') + '\n\n' + extra).slice(0, 12000),
      });
    }
    return json({ repo: `https://github.com/${repo}`, issues: out }, 200, origin, env);
  } catch (e) {
    return json({ error: e.message || String(e) }, 502, origin, env);
  }
}

/* ---------- /site : نشر صفحة على GitHub Pages ---------- */
async function handleSite(body, env, origin) {
  if (!env.GH_TOKEN) return json({ error: 'مفيش صلاحية نشر (GH_TOKEN مش متسجل)' }, 503, origin, env);
  const repo = env.SITES_REPO || 'mustafaramdan362985-prog/agent-sites';
  const slug = String(body.slug || '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  const html = String(body.html || '');
  if (!slug) return json({ error: 'اسم الموقع مطلوب (حروف انجليزية وأرقام)' }, 400, origin, env);
  if (html.length < 50) return json({ error: 'الكود فاضي' }, 400, origin, env);
  if (html.length > 400000) return json({ error: 'الكود أكبر من الحد' }, 400, origin, env);

  const path = `${slug}/index.html`;
  const api = `https://api.github.com/repos/${repo}/contents/${path}`;
  const headers = {
    'Accept': 'application/vnd.github+json',
    'Authorization': `Bearer ${env.GH_TOKEN}`,
    'User-Agent': 'MostafaAgent',
    'Content-Type': 'application/json',
  };
  let sha;
  const g = await fetch(api, { headers });
  if (g.ok) { const d = await g.json(); sha = d.sha; }
  const put = await fetch(api, {
    method: 'PUT',
    headers,
    body: JSON.stringify({
      message: `نشر ${slug} من مساعد مصطفى`,
      content: b64(html),
      ...(sha ? { sha } : {}),
    }),
  });
  if (!put.ok) {
    const t = await put.text();
    return json({ error: `github ${put.status}: ${t.slice(0, 300)}` }, 502, origin, env);
  }
  const owner = repo.split('/')[0];
  const repoName = repo.split('/')[1];
  const url = `https://${owner}.github.io/${repoName}/${slug}/`;
  return json({ ok: true, url, path }, 200, origin, env);
}

function b64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/* ---------- الراوتر ---------- */

/* ---------- /search : بحث ويب مجاني (DuckDuckGo) ---------- */
async function fetchT(url, opts, ms) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms || 7000);
  try {
    const r = await fetch(url, { ...(opts || {}), signal: ac.signal });
    clearTimeout(t);
    return r;
  } catch (e) { clearTimeout(t); throw e; }
}

async function handleSearch(body, origin, env) {
  const q = String(body.q || '').slice(0, 200);
  if (!q) return json({ error: 'مفيش كلمة بحث' }, 400, origin, env);
  const results = [];
  const seen = new Set();
  const push = (title, url, snippet, source) => {
    if (!url || seen.has(url) || !title) return;
    seen.add(url);
    results.push({ title: String(title).slice(0, 160), url, snippet: String(snippet || '').slice(0, 220), source: source || '' });
  };

  // 1) Google Programmable Search (لو المفتاح متسجل)
  if (env.GOOGLE_CSE_KEY && env.GOOGLE_CSE_CX) {
    try {
      const u = 'https://www.googleapis.com/customsearch/v1?key=' + env.GOOGLE_CSE_KEY + '&cx=' + env.GOOGLE_CSE_CX + '&num=8&q=' + encodeURIComponent(q);
      const r = await fetchT(u);
      if (r.ok) {
        const d = await r.json();
        for (const it of (d.items || [])) push(it.title, it.link, it.snippet, 'google');
      }
    } catch (e) {}
  }

  // 2) بحث ويب عام (DuckDuckGo HTML)
  if (results.length < 5) {
    try {
      const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36';
      for (const base of ['https://html.duckduckgo.com/html/?q=', 'https://lite.duckduckgo.com/lite/?q=']) {
        if (results.length >= 5) break;
        const r = await fetchT(base + encodeURIComponent(q), { headers: { 'User-Agent': UA, 'Accept-Language': 'ar,en;q=0.8' } });
        const html = await r.text();
        const re = /<a[^>]+href="([^"]+)"[^>]*>([\s\S]{0,200}?)<\/a>/g;
        let m;
        while ((m = re.exec(html)) && results.length < 8) {
          let u = m[1];
          const um = u.match(/uddg=([^&]+)/);
          if (um) u = decodeURIComponent(um[1]);
          if (!/^https?:\/\//.test(u) || /duckduckgo\.com/.test(u)) continue;
          const title = decodeEntities(m[2].replace(/<[^>]+>/g, '')).trim();
          if (title.length < 4) continue;
          push(title, u, '', 'web');
        }
      }
    } catch (e) {}
  }

  // 2b) Mojeek (بحث ويب مستقل، مجاني بدون مفتاح)
  if (results.length < 6) {
    try {
      const r = await fetchT('https://www.mojeek.com/search?q=' + encodeURIComponent(q), { headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36' } });
      if (r.ok) {
        const html = await r.text();
        const re = /<a[^>]+class="ob"[^>]+href="([^"]+)"[^>]*>([\s\S]{0,200}?)<\/a>/g;
        let m;
        while ((m = re.exec(html)) && results.length < 10) {
          const title = decodeEntities(m[2].replace(/<[^>]+>/g, '')).trim();
          if (title.length > 4) push(title, m[1], '', 'mojeek');
        }
      }
    } catch (e) {}
  }

  // 2c) يوتيوب: فيديوهات من صفحة البحث العامة
  if (String(body.videos) === '1') {
    try {
      const r = await fetchT('https://www.youtube.com/results?search_query=' + encodeURIComponent(q.replace(/يوتيوب|youtube/gi, '').trim()), { headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122 Safari/537.36', 'Accept-Language': 'ar,en;q=0.8' } });
      if (r.ok) {
        const html = await r.text();
        const re = /"videoId":"([\w-]{11})"[\s\S]{0,400}?"title":\{"runs":\[\{"text":"([^"]{3,120})"/g;
        let m, n = 0;
        while ((m = re.exec(html)) && n < 4) {
          push(m[2], 'https://www.youtube.com/watch?v=' + m[1], '', 'youtube');
          n++;
        }
      }
    } catch (e) {}
  }

  // 3) أبحاث: Crossref (مجاني بدون مفتاح)
  if (results.length < 6) {
    try {
      const r = await fetchT('https://api.crossref.org/works?rows=5&select=title,URL,container-title&query=' + encodeURIComponent(q), { headers: { 'User-Agent': 'Tizian/1.0 (mailto:mustafaramdan362985@gmail.com)' } });
      if (r.ok) {
        const d = await r.json();
        for (const it of ((d.message && d.message.items) || [])) {
          const t = (it.title || [''])[0];
          push(t, it.URL, (it['container-title'] || [''])[0] || '', 'crossref');
        }
      }
    } catch (e) {}
  }

  // 3b) أبحاث: OpenAlex (مجاني بالكامل بدون مفتاح)
  if (results.length < 6) {
    try {
      const r = await fetchT('https://api.openalex.org/works?search=' + encodeURIComponent(q) + '&per_page=5&mailto=mustafaramdan362985@gmail.com');
      if (r.ok) {
        const d = await r.json();
        for (const w of (d.results || [])) {
          const url = (w.primary_location && w.primary_location.landing_page_url) || w.doi || ('https://openalex.org/' + (w.id || '').split('/').pop());
          push(w.title || '', url, (w.abstract_inverted_index ? '' : ''), 'openalex');
        }
      }
    } catch (e) {}
  }

  // 4) أبحاث: Semantic Scholar
  if (results.length < 7) {
    try {
      const r = await fetchT('https://api.semanticscholar.org/graph/v1/paper/search?limit=5&fields=title,url,abstract,year&query=' + encodeURIComponent(q));
      if (r.ok) {
        const d = await r.json();
        for (const pp of (d.data || [])) push(pp.title || '', pp.url, (pp.abstract || '').slice(0, 200), 'semantic');
      }
    } catch (e) {}
  }

  // 5) ويكيبيديا آخر حل
  if (results.length < 3) {
    for (const lang of ['ar', 'en']) {
      try {
        const r = await fetchT('https://' + lang + '.wikipedia.org/w/api.php?action=query&list=search&srlimit=4&format=json&srsearch=' + encodeURIComponent(q), { headers: { 'User-Agent': 'Tizian/1.0 (personal assistant)' } });
        const d = await r.json();
        for (const it of ((d.query && d.query.search) || [])) {
          push(it.title, 'https://' + lang + '.wikipedia.org/wiki/' + encodeURIComponent(it.title.replace(/ /g, '_')), (it.snippet || '').replace(/<[^>]+>/g, ''), 'wikipedia');
        }
      } catch (e) {}
    }
  }

  return json({ q, count: results.length, results: results.slice(0, 10), note: results.length ? '' : 'مفيش نتايج، جرب صياغة تانية' }, 200, origin, env);
}

/* ---------- /run : تنفيذ كود (Judge0 مجاني) ---------- */
const LANGS = { python: 71, javascript: 63, node: 63, cpp: 54, 'c++': 54, java: 62, bash: 46 };
async function handleRun(body, origin, env) {
  const code = String(body.code || '').slice(0, 20000);
  const lang = String(body.lang || 'python').toLowerCase();
  const id = LANGS[lang] || 71;
  if (!code.trim()) return json({ error: 'مفيش كود' }, 400, origin, env);
  try {
    const r = await fetch('https://ce.judge0.com/submissions?base64_encoded=false&wait=true', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source_code: code, language_id: id, stdin: String(body.stdin || '') }),
    });
    const d = await r.json();
    return json({
      status: (d.status && d.status.description) || 'unknown',
      stdout: (d.stdout || '').slice(0, 4000),
      stderr: (d.stderr || d.compile_output || '').slice(0, 2000),
    }, 200, origin, env);
  } catch (e) {
    return json({ error: 'التنفيذ فشل: ' + (e.message || e) }, 502, origin, env);
  }
}

/* ---------- /img : توليد صورة (Pollinations مجاني) ---------- */
async function handleImg(url, origin, env) {
  const prompt = url.searchParams.get('prompt') || '';
  if (!prompt) return json({ error: 'مفيش وصف للصورة' }, 400, origin, env);
  const w = url.searchParams.get('w') || '1024';
  const h = url.searchParams.get('h') || '1024';
  const target = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) + '?width=' + w + '&height=' + h + '&nologo=true';
  try {
    const r = await fetch(target);
    if (!r.ok) return json({ error: 'توليد الصورة فشل ' + r.status }, 502, origin, env);
    return new Response(r.body, {
      status: 200,
      headers: { 'Content-Type': r.headers.get('content-type') || 'image/jpeg', 'Cache-Control': 'public, max-age=3600', ...cors(origin, env) },
    });
  } catch (e) {
    return json({ error: 'توليد الصورة فشل: ' + (e.message || e) }, 502, origin, env);
  }
}


/* ---------- /vision : قراءة صورة/PDF/صوت/فيديو (Gemini multimodal) ---------- */
async function handleVision(body, origin, env) {
  const key = env.GEMINI_API_KEY;
  if (!key) return json({ error: 'قراءة الملفات محتاجة مفتاح Gemini' }, 503, origin, env);
  const mime = String(body.mime || '').slice(0, 80);
  const data = String(body.data || '');
  const prompt = String(body.prompt || 'لخّص محتوى الملف واستخرج أهم المعلومات').slice(0, 4000);
  if (!data) return json({ error: 'مفيش ملف' }, 400, origin, env);
  const bytes = Math.floor(data.length * 0.75);
  if (bytes > 12 * 1024 * 1024) return json({ error: 'الملف أكبر من 12 ميجا. جرب ملف أصغر.' }, 400, origin, env);

  const system = (typeof env.MEMORY_PROFILE === 'string' ? '# بروفايل المستخدم\n' + env.MEMORY_PROFILE + '\n\n' : '') +
    'انت مساعد مصطفى. حلّل الملف المرفق بدقة، ورد بالعربي المصري، منظم ومختصر ومفيد.';

  const models = ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite', 'gemini-flash-latest'];
  const tried = [];
  for (const model of models) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 40000);
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: prompt }, { inline_data: { mime_type: mime, data } }] }],
          generationConfig: { temperature: 0.4, maxOutputTokens: 3072 },
        }),
        signal: ac.signal,
      });
      clearTimeout(timer);
      const txt = await r.text();
      if (!r.ok) { tried.push(model + ': ' + txt.slice(0, 160)); continue; }
      const d = JSON.parse(txt);
      const c = d.candidates && d.candidates[0];
      const out = c && c.content && c.content.parts ? c.content.parts.map(x => x.text || '').join('').trim() : '';
      if (!out) { tried.push(model + ': فاضي'); continue; }
      return json({ reply: out, provider: 'gemini', model }, 200, origin, env);
    } catch (e) {
      clearTimeout(timer);
      tried.push(model + ': ' + (e.message || e));
    }
  }
  return json({ error: 'مش قادر أقرا الملف دلوقتي', tried }, 503, origin, env);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin, env) });

    const url = new URL(request.url);
    const ip = request.headers.get('CF-Connecting-IP') || 'anon';
    if (url.pathname !== '/health' && limited(ip)) {
      return json({ error: 'بعتّ رسايل كتير بسرعة. استنى دقيقة وجرب تاني.' }, 429, origin, env);
    }

    try {
      if (url.pathname === '/health') {
        return json({
          ok: true,
          providers: PROVIDERS.map(p => ({ id: p.id, ready: Boolean(env[p.keyEnv]), models: p.models })),
          github: Boolean(env.GH_TOKEN),
          memory: Boolean(env.MEMORY_PROFILE),
          gated: Boolean(env.ACCESS_CODE_HASH),
          jobs_repo: env.JOBS_REPO || 'mustafaramdan362985-prog/jobs-bot',
          sites_repo: env.SITES_REPO || 'mustafaramdan362985-prog/agent-sites',
        }, 200, origin, env);
      }
      if (url.pathname === '/auth' && request.method === 'POST') {
        const b = await request.json();
        return json({ ok: await isOwner(b.code, env) }, 200, origin, env);
      }
      if (url.pathname === '/chat' && request.method === 'POST') {
        if (dailyLimited(ip, 80)) return json({ error: 'وصلت لحد الرسايل اليومي على الشبكة دي. جرب بكرة.' }, 429, origin, env);
        return handleChat(await request.json(), env, origin);
      }
      if (url.pathname === '/read' && request.method === 'POST') return handleRead(await request.json(), origin, env);
      if (url.pathname === '/jobs' && request.method === 'GET') return handleJobs(env, origin, url.searchParams.get('code'));
      if (url.pathname === '/site' && request.method === 'POST') return handleSite(await request.json(), env, origin);
      if (url.pathname === '/search' && request.method === 'POST') return handleSearch(await request.json(), origin, env);
      if (url.pathname === '/run' && request.method === 'POST') return handleRun(await request.json(), origin, env);
      if (url.pathname === '/img' && request.method === 'GET') return handleImg(url, origin, env);
      if (url.pathname === '/vision' && request.method === 'POST') return handleVision(await request.json(), origin, env);
      return json({ error: 'مش موجود' }, 404, origin, env);
    } catch (e) {
      return json({ error: 'خطأ داخلي: ' + (e.message || String(e)) }, 500, origin, env);
    }
  },
};
