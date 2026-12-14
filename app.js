/* مساعد مصطفى — واجهة الشات
   كل المفاتيح والذاكرة على السيرفر (Cloudflare Worker). الصفحة دي مفيهاش أي سر. */

const API = window.AGENT_API || 'https://mostafa-agent.mustafaramdan362985.workers.dev';
const LS_HIST = 'mostafa_agent_hist_v2';

const $ = (s) => document.querySelector(s);
const chat = $('#chat');
const input = $('#input');
const form = $('#form');
const sendBtn = $('#send');
const typing = $('#typing');
const typingText = $('#typing-text');
const statusEl = $('#status');

let history = [];
let jobsText = '';
let busy = false;

init();

async function init() {
  loadHistory();
  renderAll();
  const jobs = await Promise.allSettled([loadJobs()]);
  if (jobs[0].status === 'fulfilled') jobsText = jobs[0].value;
  setStatus('جاهز');
}

function setStatus(t) { statusEl.textContent = t; }

async function loadJobs() {
  try {
    const r = await fetch(API + '/jobs');
    if (!r.ok) return '';
    const d = await r.json();
    if (!d.issues || !d.issues.length) return 'مفيش وظايف جديدة مسجلة دلوقتي.';
    return d.issues.map(i => `# ${i.title}\n${(i.body || '').slice(0, 3500)}`).join('\n\n').slice(0, 5000);
  } catch (e) { return ''; }
}

/* ---------- الحفظ ---------- */
function loadHistory() {
  try { history = JSON.parse(localStorage.getItem(LS_HIST) || '[]'); } catch (e) { history = []; }
}
function saveHistory() {
  try { localStorage.setItem(LS_HIST, JSON.stringify(history.slice(-60))); } catch (e) {}
}

/* ---------- تعليمات المساعد ---------- */
function systemPrompt(linkContext) {
  const today = new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  }).format(new Date());

  return `انت "مساعد مصطفى": المساعد الشخصي بتاع مصطفى أحمد رمضان. اتكلم بالعربي المصري، بأسلوب مهني وودود.

# طريقة الرد (مهمة)
- نظّم ردك: سطر افتتاحي قصير، بعدين عناوين صغيرة أو نقاط مرقمة، وبعدين خلاصة أو خطوة عملية واحدة في الآخر.
- خلّي الردود كاملة ومفيدة، مش سطر واحد. لو السؤال محتاج شرح، اشرح بترتيب وبتفاصيل، ولو فيه خيارات قارنها في نقاط.
- استخدم **عريض** للكلام المهم، والقوايم للنقاط والخطوات.
- ممنوع تكتب كلمة "بوت". لو محتاج تشير لنفسك قول "مساعدك" أو "الموقع".

# النهاردة
${today}

# آخر وظايف مسجلة
${jobsText || '(مفيش بيانات)'}

# اللي بتعرفه تعمله
1. بتقرا صفحات الويب. لو محتاج تفتح صفحة (نتيجة بحث، لينك جوه صفحة، وظيفة، شركة)، اكتب في سطر لوحده:
READ: https://example.com
وهنجيبهولك ونكمل. تقدر تطلب لحد 3 صفحات في الرد الواحد.
2. بتكتب مواقع: كود HTML كامل في بلوك \`\`\`html، وفي أول سطر بعد البلوك اكتب: slug: site-name
3. بتجهّز بوستات وكومنتات جاهزة للنسخ، حطها في بلوك \`\`\`post.

# قواعد صارمة
- ممنوع أي دخول تلقائي على لينكدإن أو فيسبوك أو أي سوشيال بحسابه. جهّز النص بس وهو هيلصقه بنفسه. لو طلب منك تدخل أو تنشر، اعتذر واشرح إن ده بيحظر الحساب.
- متقولش إنك نشرت أو بعت أو دخلت على أي حساب.
- متخترعش وظايف أو أرقام أو لينكات. لو مش متأكد قول مش متأكد.
- ممنوع تقترح وظايف "فني" أو حكومية، أو أي حاجة بتطلب منه فلوس.
- متطلبش منه بيانات حساسة (باسورد، بطاقة، رقم قومي).
${linkContext ? `\n# محتوى اللينك اللي بعته\n${linkContext}` : ''}`;
}

/* ---------- إرسال ---------- */
form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
});
input.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 168) + 'px';
});

document.querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => {
  input.value = b.dataset.q; send();
}));

$('#btn-new').addEventListener('click', () => {
  history = []; saveHistory(); renderAll();
  input.value = ''; setStatus('محادثة جديدة');
});
$('#btn-memory').addEventListener('click', () => {
  $('#sheet-body').textContent =
    'ذاكرتك محفوظة على السيرفر (مش في الصفحة).\n\n' +
    'المساعد بيقرا البروفايل والقواعد مع كل رسالة، ومحدش يقدر يفتحها من المتصفح.\n\n' +
    'لو عايز تعدّل أي حاجة في الذاكرة (وظايف ممنوعة، أماكن، قواعد)، قول لمينستنكت وهو يعدّلها.';
  $('#sheet').classList.remove('hidden');
});
$('#sheet-close').addEventListener('click', () => $('#sheet').classList.add('hidden'));

async function readUrl(url) {
  try {
    const r = await fetch(API + '/read', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const d = await r.json();
    if (d.error) return `[فشل فتح ${url}] ${d.error}`;
    if (!d.text) return `[فشل فتح ${url}] الصفحة رجعت فاضية.`;
    return `[${url}] ${d.title ? d.title + ' — ' : ''}\n${d.text.slice(0, 9000)}`;
  } catch (e) { return `[فشل فتح ${url}] ${e.message}`; }
}

async function callChat(messages, linkContext) {
  const r = await fetch(API + '/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, system: systemPrompt(linkContext) }),
  });
  const d = await r.json();
  if (!r.ok || !d.reply) throw new Error(d.error || 'مش قادر أرد دلوقتي، جرب تاني.');
  return d;
}

async function send() {
  const text = input.value.trim();
  if (!text || busy) return;
  busy = true; sendBtn.disabled = true;
  input.value = ''; input.style.height = 'auto';

  history.push({ role: 'user', content: text });
  renderAll(); saveHistory();
  showTyping('بيفكر…');

  try {
    // 1) لو الرسالة فيها لينك، نقراه
    let linkContext = '';
    const urls = [...new Set((text.match(/https?:\/\/[^\s)»"'<>]+/g) || []))].slice(0, 2);
    for (const u of urls) {
      showTyping('بفتح اللينك…');
      const got = await readUrl(u);
      if (got) linkContext += '\n\n' + got;
    }

    // 2) ندور المحادثة، مع لحد 3 صفحات يطلبها المساعد
    let messages = history.slice(-20).map(m => ({ role: m.role, content: m.content }));
    let hops = 0;
    let out = await callChat(messages, linkContext);

    while (hops < 3) {
      const m = out.reply.match(/READ:\s*(https?:\/\/\S+)/);
      if (!m) break;
      showTyping('بفتح صفحة…');
      const page = await readUrl(m[1]);
      if (!page) break;
      messages = messages.concat([
        { role: 'assistant', content: out.reply },
        { role: 'user', content: 'نتيجة فتح الصفحة:\n' + page },
      ]);
      out = await callChat(messages, linkContext);
      hops++;
    }

    const clean = out.reply.replace(/^\s*READ:\s*https?:\/\/\S+\s*$/gm, '').trim();
    history.push({ role: 'assistant', content: clean, provider: out.provider, model: out.model });
  } catch (e) {
    history.push({ role: 'assistant', content: '⚠️ ' + (e.message || 'حصل خطأ'), error: true });
  }

  hideTyping();
  busy = false; sendBtn.disabled = false;
  saveHistory(); renderAll();
  setStatus('جاهز');
}

function showTyping(t) { typingText.textContent = t; typing.classList.remove('hidden'); }
function hideTyping() { typing.classList.add('hidden'); }

/* ---------- الرسم ---------- */
function renderAll() {
  chat.querySelectorAll('.msg').forEach(n => n.remove());
  $('#welcome').classList.toggle('hidden', history.length > 0);
  history.forEach((m) => chat.appendChild(renderMsg(m)));
  chat.scrollTop = chat.scrollHeight;
}

function renderMsg(m) {
  const wrap = document.createElement('div');
  wrap.className = 'msg ' + (m.role === 'user' ? 'user' : 'assistant');

  const av = document.createElement('div');
  av.className = 'avatar';
  av.textContent = m.role === 'user' ? 'أنت' : '🤖';

  const col = document.createElement('div');
  col.className = 'col';

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.innerHTML = md(m.content);
  col.appendChild(bubble);

  // بلوكات البوست الجاهز
  const postBlocks = [...String(m.content).matchAll(/```post\s*([\s\S]*?)```/gi)].map(x => x[1].trim());
  if (postBlocks.length) {
    const row = document.createElement('div');
    row.className = 'publish';
    const btn = document.createElement('button');
    btn.textContent = 'انسخ البوست';
    btn.onclick = () => {
      navigator.clipboard.writeText(postBlocks[0]);
      btn.textContent = 'اتنسخ ✓';
    };
    row.appendChild(btn);
    col.appendChild(row);
  }

  const meta = document.createElement('div');
  meta.className = 'meta';
  if (m.role === 'assistant' && !m.error) {
    if (m.provider) {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = providerName(m.provider) + (m.model ? ' · ' + shortModel(m.model) : '');
      meta.appendChild(b);
    }
    const cp = document.createElement('button');
    cp.textContent = 'نسخ';
    cp.onclick = () => { navigator.clipboard.writeText(m.content); cp.textContent = 'تم النسخ ✓'; };
    meta.appendChild(cp);
  }
  col.appendChild(meta);

  const htmlBlock = extractHtml(m.content);
  if (m.role === 'assistant' && htmlBlock) {
    col.appendChild(publishRow(htmlBlock, m.content));
  }

  wrap.appendChild(av);
  wrap.appendChild(col);
  return wrap;
}

function publishRow(html, fullText) {
  const row = document.createElement('div');
  row.className = 'publish';
  const slugInput = document.createElement('input');
  slugInput.placeholder = 'site-name';
  const guess = (fullText.match(/slug\s*:\s*([a-z0-9-]+)/i) || [])[1];
  slugInput.value = guess || 'site-' + Math.random().toString(36).slice(2, 6);
  const btn = document.createElement('button');
  btn.textContent = 'انشر على GitHub Pages';
  const out = document.createElement('span');
  btn.onclick = async () => {
    btn.disabled = true; btn.textContent = 'بنشر…';
    try {
      const r = await fetch(API + '/site', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: slugInput.value, html }),
      });
      const d = await r.json();
      if (!r.ok || !d.url) throw new Error(d.error || 'فشل النشر');
      out.className = 'done';
      out.innerHTML = 'اتنشر: <a href="' + d.url + '" target="_blank" rel="noopener">' + d.url + '</a>';
      btn.textContent = 'اتنشر ✓';
    } catch (e) {
      out.className = '';
      out.textContent = '⚠️ ' + e.message;
      btn.disabled = false; btn.textContent = 'جرب تاني';
    }
  };
  row.appendChild(slugInput); row.appendChild(btn); row.appendChild(out);
  return row;
}

function extractHtml(txt) {
  const m = String(txt).match(/```html\s*([\s\S]*?)```/i);
  return m ? m[1].trim() : null;
}

function providerName(p) {
  return { gemini: 'Gemini', groq: 'Groq', cerebras: 'Cerebras', openrouter: 'OpenRouter' }[p] || p;
}
function shortModel(m) {
  return m.replace('models/', '').replace(/-\d{4}-\d{2}-\d{2}$/, '');
}

/* ---------- ماركداون ---------- */
function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function md(src) {
  const blocks = [];
  let s = String(src).replace(/```(\w+)?\n?([\s\S]*?)```/g, (m, lang, code) => {
    blocks.push('<pre class="code"><code>' + esc(code.replace(/\n$/, '')) + '</code></pre>');
    return '\u0000' + (blocks.length - 1) + '\u0000';
  });

  s = esc(s);
  s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|\s)\*([^*\n]+)\*(?=\s|$)/g, '$1<em>$2</em>');
  s = s.replace(/^###\s+(.*)$/gm, '<h3>$1</h3>');
  s = s.replace(/^##\s+(.*)$/gm, '<h2>$1</h2>');
  s = s.replace(/^#\s+(.*)$/gm, '<h1>$1</h1>');

  // روابط [نص](لينك)
  const links = [];
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => {
    links.push('<a href="' + u + '" target="_blank" rel="noopener">' + t + '</a>');
    return '\u0001' + (links.length - 1) + '\u0001';
  });
  s = s.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/\u0001(\d+)\u0001/g, (m, i) => links[Number(i)]);

  // قوايم
  s = s.replace(/(?:^|\n)((?:(?:^|\n)[ \t]*(?:[-•*]|\d+[.)])[ \t]+.*)+)/g, (m, block) => {
    const items = block.trim().split('\n').map(l => l.trim()).filter(Boolean);
    if (!items.length) return m;
    const ordered = /^\d+[.)]/.test(items[0]);
    const lis = items.map(l => '<li>' + l.replace(/^[ \t]*(?:[-•*]|\d+[.)])[ \t]+/, '') + '</li>').join('');
    return '\n' + (ordered ? '<ol>' : '<ul>') + lis + (ordered ? '</ol>' : '</ul>') + '\n';
  });

  s = s.replace(/\u0000(\d+)\u0000/g, (m, i) => blocks[Number(i)]);
  return s;
}
