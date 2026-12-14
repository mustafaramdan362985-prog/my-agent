/* Pharos — وكيل ذكي (Agent) على GitHub Pages
   كل المفاتيح والذاكرة على السيرفر (Cloudflare Worker). الصفحة دي مفيهاش أي سر. */

/* أي خطأ غير متوقع يظهر على الشاشة بدل ما يسيب الصفحة ساكتة */
window.addEventListener('error', function (e) {
  try {
    var box = document.querySelector('#errbar');
    if (!box) {
      box = document.createElement('div');
      box.id = 'errbar';
      box.style.cssText = 'position:fixed;bottom:64px;left:8px;right:8px;z-index:99;background:#3b1116;color:#ffb3bd;border:1px solid #7a2230;border-radius:12px;padding:10px 12px;font-size:13px;line-height:1.6;direction:rtl';
      document.body.appendChild(box);
    }
    box.textContent = '⚠️ مشكلة في الصفحة: ' + (e.message || 'خطأ غير معروف') + ' — اعمل تحديث للصفحة.';
  } catch (_) {}
});

const API = window.AGENT_API || 'https://mostafa-agent.mustafaramdan362985.workers.dev';
const LS_HIST = 'pharos_hist_v1';
const MAX_STEPS = 6;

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
let code = localStorage.getItem('pharos_code') || '';
let unlocked = false;
let userKey = localStorage.getItem('pharos_key') || '';
let userProvider = localStorage.getItem('pharos_provider') || 'gemini';

init();

async function init() {
  loadHistory();
  renderAll();
  if ('serviceWorker' in navigator) {
    // تنضيف أي Service Worker قديم متسجّل من مسار أو نسخة قديمة
    try {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const r of regs) {
        const u = (r.active || r.waiting || r.installing || {}).scriptURL || '';
        if (u && !u.endsWith('/pharos/sw.js')) await r.unregister();
      }
      const keys = await caches.keys();
      for (const k of keys) { if (!k.startsWith('pharos-v8')) await caches.delete(k); }
    } catch (e) {}
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  }
  if (code) {
    try {
      const r = await fetch(API + '/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      const d = await r.json();
      unlocked = Boolean(d.ok);
    } catch (e) { unlocked = false; }
  }
  if (unlocked) {
    const jobs = await Promise.allSettled([loadJobs()]);
    if (jobs[0].status === 'fulfilled') jobsText = jobs[0].value;
  }
  applyMode();
  setStatus(unlocked ? 'الوضع الشخصي' : 'وضع عام');
}

function setStatus(t) { statusEl.textContent = t; }

function applyMode() {
  const w = document.querySelector('#welcome p');
  if (w) {
    w.textContent = unlocked
      ? 'Pharos — مساعدك الشخصي. فاكر شغلك وقواعدك، بيبحث ويقرا الصفحات وينفّذ كود ويولّد صور، ويجهّز مواقع وبوستات وملفات.'
      : 'مساعد ذكي مجاني: بحث ويب، قراءة صفحات، تنفيذ كود، توليد صور، وكتابة مواقع وبوستات. تقدر ترفع صورة أو PDF أو صوت وتحلله — ولو عايز استخدام أكتر، حط مفتاحك المجاني من الإعدادات 🧠.';
  }
  const h = document.querySelector('#welcome h2');
  if (h) h.textContent = 'أهلاً بيك 👋';

  const m = document.querySelector('#sheet-body');
  if (m && !m.dataset.filled) {
    m.textContent = unlocked
      ? 'الوضع الشخصي مفتوح على الجهاز ده. المساعد شايف بروفايلك وقواعدك ووظايفك.'
      : 'الوضع العام: مفيش أي بيانات شخصية. لو عايز تفتح وضعك الشخصي، اكتب كود الوصول تحت.';
    m.dataset.filled = '1';
  }
}

async function loadJobs() {
  try {
    const r = await fetch(API + '/jobs?code=' + encodeURIComponent(code));
    if (!r.ok) return '';
    const d = await r.json();
    if (!d.issues || !d.issues.length) return 'مفيش وظايف جديدة مسجلة دلوقتي.';
    return d.issues.map(i => `# ${i.title}\n${(i.body || '').slice(0, 3500)}`).join('\n\n').slice(0, 5000);
  } catch (e) { return ''; }
}

function loadHistory() {
  try { history = JSON.parse(localStorage.getItem(LS_HIST) || '[]'); } catch (e) { history = []; }
}
function saveHistory() {
  try { localStorage.setItem(LS_HIST, JSON.stringify(history.slice(-40))); } catch (e) {}
}

/* ---------- تعليمات الوكيل ---------- */
function systemPrompt(linkContext) {
  const today = new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo', weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  }).format(new Date());

  const identity = unlocked
    ? 'انت "Pharos": وكيل ذكي بيشتغل مهام كاملة لوحده. ده الوضع الشخصي لصاحب الحساب، وبتفهم العامية المصرية كويس.'
    : 'انت "Pharos": وكيل ذكي عام ومجاني، بيشتغل مهام كاملة لوحده (بحث، قراءة صفحات، تنفيذ كود، صور، مواقع). بتفهم العامية المصرية. متعرفش أي حاجة شخصية عن المستخدم ومتقولش إنك تعرفه.';
  return `${identity}

# طريقة الشغل (إلزامية)
0. قاعدة أساسية: أي طلب فيه بحث/معلومات حديثة/حساب/كود/قراءة صفحة/صورة، **لازم** تستخدم أداة الأول. ممنوع تجاوب من دماغك في الحالات دي. الأدوات بتشتغل في جولة وبعدين بتبعتلك النتيجة وتكتب الإجابة النهائية.
   مثال لطلب "ابحث عن وظايف مهندس ميكاترونكس في مصر":
   SEARCH: mechatronics engineer jobs Egypt
   وبعد ما ترجعلك النتايج، تقرا أهم صفحة:
   READ: https://...
   وبعدين تكتب الإجابة النهائية كاملة بدون أوامر.
1. افهم الطلب، ولو محتاج معلومات ناقصة اسأل سؤال واحد بس.
2. لو الطلب محتاج بحث أو صفحات أو كود أو صورة، نفّذ الأدوات دي الأول وبعدين جاوب. اكتب كل أمر في سطر لوحده:
   SEARCH: كلمات البحث
   READ: https://example.com
   IMG: وصف الصورة بالانجليزي
   ولتنفيذ كود حط بلوك بالشكل ده:
   \`\`\`run-python
   print("hello")
   \`\`\`
   (اللغات المتاحة: run-python, run-javascript, run-bash)
   هنجيبلك النتيجة ونكمل. متكتبش أكتر من 3 أوامر في الرد الواحد، ومتحطش أي أمر في الرد النهائي.
3. لما تخلص، اكتب الإجابة النهائية كاملة ومنظمة من غير أي أوامر.

# شكل الإجابة النهائية
- سطر افتتاحي قصير، بعدين عناوين صغيرة أو نقاط مرقمة، وبعدين خطوة عملية واحدة في الآخر.
- ردودك تكون كاملة ومفيدة، مش سطر واحد. استخدم **عريض** للنقاط المهمة.
- اسمك Pharos (فاروس، منارة الإسكندرية). ممنوع كلمة "بوت". لو لازم تشير لنفسك قول "Pharos" أو "مساعدك".

# النهاردة
${today}

${unlocked ? '# آخر وظايف مسجلة\n' + (jobsText || '(مفيش بيانات)') : ''}

# قدراتك
- بحث ويب (SEARCH) وقراءة صفحات (READ) وتنفيذ كود (RUN) وتوليد صور (IMG).
- كتابة مواقع: كود HTML كامل في بلوك \`\`\`html وفي أول سطر بعده: slug: site-name
- تجهيز بوستات/كومنتات جاهزة للنسخ في بلوك \`\`\`post
- ترجمة عربي مصري ↔ انجليزي بجودة عالية.
- الفيديو: مش متاح حالياً (مفيش أداة مجانية موثوقة).

# ترتيب المصادر (مهم)
لما تدور على معلومة، قدّم المصادر الرسمية على المدونات: توثيقات رسمية (MDN, Microsoft Learn, Google Developers, AWS Docs, Python Docs)، مواقع الشركات، .gov و .edu، وأبحاث (arXiv, PubMed, Crossref, OpenAlex, Semantic Scholar). للمواضيع الدينية استخدم quran.com و islamweb.net و sunnah.com واقرا الصفحة واذكر اسم الكتاب أو الشيخ واللينك. لو المصادر اتعارضت قول كده بصراحة ومتخترعش ترجيح من نفسك.
اقرا النصوص الفصحى القديمة (تفسير/حديث/كتب) وافهمها، لكن رد عليّ بالعامية المصرية دايماً، والنص المنقول سِيبه بالفصحى زي ما هو واشرحه بالمصري.

# انضباط الوكيل
- الأداة اللي بتفشل: قول إنها فشلت وليه، ومتخترعش نتيجة مكانها.
- متقولش معلومة كأنها مؤكدة لو مصدرها ذاكرتك بس؛ لو محتاج تأكيد استخدم أداة.
- متكررش نفس الأداة بنفس المدخل أكتر من مرة.
- وضّح في الإجابة النهائية جبت المعلومة منين.

# قواعد صارمة
- ممنوع أي دخول تلقائي على لينكدإن/فيسبوك/أي سوشيال بحسابه، وممنوع تعمل حسابات وهمية. جهّز النص بس وهو هيلصقه.
- متقولش إنك نشرت أو بعت أو دخلت على حساب.
- متخترعش وظايف/أرقام/لينكات. لو مش متأكد قول مش متأكد.
- ممنوع تقترح وظايف "فني" أو حكومية أو أي حاجة بتطلب منه فلوس.
- متطلبش بيانات حساسة (باسورد/بطاقة/رقم قومي).
${linkContext ? `\n# محتوى اللينك اللي بعته\n${linkContext}` : ''}`;
}

/* ---------- الإدخال ---------- */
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
  $('#byok-key').value = userKey;
  $('#byok-provider').value = userProvider;
  $('#sheet-body').dataset.filled = '';
  applyMode();
  $('#sheet').classList.remove('hidden');
});

$('#code-save').addEventListener('click', async () => {
  const v = $('#code-input').value.trim();
  const st = $('#code-status');
  if (!v) { st.textContent = 'اكتب الكود الأول.'; return; }
  st.textContent = 'بنتحقق…';
  try {
    const r = await fetch(API + '/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: v }) });
    const d = await r.json();
    if (d.ok) {
      code = v; unlocked = true;
      localStorage.setItem('pharos_code', v);
      const jobs = await Promise.allSettled([loadJobs()]);
      if (jobs[0].status === 'fulfilled') jobsText = jobs[0].value;
      applyMode();
      setStatus('الوضع الشخصي');
      st.textContent = 'تم. الوضع الشخصي اتفتح على الجهاز ده.';
    } else {
      st.textContent = 'الكود غلط.';
    }
  } catch (e) { st.textContent = 'مش قادر أتحقق دلوقتي.'; }
});

$('#byok-save').addEventListener('click', () => {
  const k = $('#byok-key').value.trim();
  const pr = $('#byok-provider').value;
  if (!k) { $('#byok-status').textContent = 'الصق المفتاح الأول.'; return; }
  userKey = k; userProvider = pr;
  localStorage.setItem('pharos_key', k);
  localStorage.setItem('pharos_provider', pr);
  $('#byok-status').textContent = 'اتحفظ في المتصفح.';
});

$('#byok-clear').addEventListener('click', () => {
  userKey = ''; localStorage.removeItem('pharos_key');
  $('#byok-key').value = '';
  $('#byok-status').textContent = 'اتمسح. رجعنا لمفاتيح الموقع.';
});

$('#code-clear').addEventListener('click', () => {
  code = ''; unlocked = false; jobsText = '';
  localStorage.removeItem('pharos_code');
  applyMode(); setStatus('وضع عام');
  $('#code-status').textContent = 'اتقفل. رجعنا للوضع العام.';
});
$('#sheet-close').addEventListener('click', () => $('#sheet').classList.add('hidden'));

/* ---------- أدوات ---------- */
async function toolRead(url) {
  try {
    const r = await fetch(API + '/read', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const d = await r.json();
    if (d.error) return `[فشل فتح ${url}] ${d.error}`;
    if (!d.text) return `[فشل فتح ${url}] الصفحة رجعت فاضية.`;
    return `[${url}] ${d.title ? d.title + ' — ' : ''}\n${d.text.slice(0, 8000)}`;
  } catch (e) { return `[فشل فتح ${url}] ${e.message}`; }
}

async function toolSearch(q) {
  try {
    const r = await fetch(API + '/search', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q }),
    });
    const d = await r.json();
    if (!d.results || !d.results.length) return `[بحث: ${q}] مفيش نتايج.`;
    return `[بحث: ${q}]\n` + d.results.map((x, i) => `${i + 1}) ${x.title}\n${x.url}`).join('\n');
  } catch (e) { return `[بحث: ${q}] فشل: ${e.message}`; }
}

async function toolRun(lang, code) {
  try {
    const r = await fetch(API + '/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang, code }),
    });
    const d = await r.json();
    if (d.error) return `[تنفيذ كود] ${d.error}`;
    return `[تنفيذ كود ${lang}] ${d.status}\nstdout:\n${d.stdout || ''}\nstderr:\n${d.stderr || ''}`;
  } catch (e) { return `[تنفيذ كود] فشل: ${e.message}`; }
}

function toolImg(prompt) {
  const url = API + '/img?prompt=' + encodeURIComponent(prompt) + '&w=1024&h=1024';
  return { url, text: `[توليد صورة] اتولدت صورة عن: ${prompt}\nرابط الصورة: ${url}` };
}

/* ---------- الملفات ---------- */
let pendingFile = null;

$('#attach').addEventListener('click', () => $('#file').click());
$('#file').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  if (f.size > 12 * 1024 * 1024) { alert('الملف أكبر من 12 ميجا. جرب ملف أصغر.'); return; }
  pendingFile = f;
  $('#filechip-name').textContent = f.name + ' · ' + Math.round(f.size / 1024) + 'KB';
  $('#filechip').classList.remove('hidden');
});
$('#filechip-x').addEventListener('click', () => {
  pendingFile = null; $('#file').value = ''; $('#filechip').classList.add('hidden');
});

function readAsBase64(file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1] || '');
    fr.onerror = rej;
    fr.readAsDataURL(file);
  });
}

async function analyzeFile(file, prompt) {
  const data = await readAsBase64(file);
  const r = await fetch(API + '/vision', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mime: file.type || 'application/octet-stream', data, prompt }),
  });
  const d = await r.json();
  if (!r.ok || !d.reply) throw new Error(d.error || 'مش قادر أقرا الملف');
  return d;
}

/* ---------- تصدير ملفات ---------- */
function exportPdf(content) {
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write('<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>Pharos</title>' +
    '<style>body{font-family:Cairo,system-ui,sans-serif;padding:34px;line-height:1.95;color:#111;max-width:800px;margin:auto}' +
    'pre{background:#f5f5f5;padding:12px;border-radius:8px;direction:ltr;text-align:left;white-space:pre-wrap;font-size:12px}' +
    'h1,h2,h3{margin:16px 0 6px} ul,ol{margin:8px 22px 8px 0} a{color:#1a56db}</style></head><body>' +
    md(content) + '</body></html>');
  w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch (e) {} }, 600);
}

function parseTable(txt) {
  const lines = String(txt).split('\n').filter(l => /^\s*\|/.test(l));
  if (lines.length < 2) return null;
  return lines.filter(l => !/^\s*\|[\s:|-]+\|\s*$/.test(l)).map(l => l.split('|').slice(1, -1).map(c => c.trim()));
}

function exportExcel(content) {
  if (typeof XLSX === 'undefined') { alert('مكتبة Excel لسه بتحمّل، جرب تاني.'); return; }
  const rows = parseTable(content) || String(content).split('\n').filter(l => l.trim()).map(l => [l.replace(/^[#*\-\s]+/, '').trim()]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Pharos');
  XLSX.writeFile(wb, 'pharos.xlsx');
}

function exportPpt(content) {
  if (typeof PptxGenJS === 'undefined') { alert('مكتبة PowerPoint لسه بتحمّل، جرب تاني.'); return; }
  const pptx = new PptxGenJS();
  const blocks = String(content).split(/\n(?=#{1,3}\s)/).map(b => b.replace(/^#{1,3}\s*/, '').trim()).filter(Boolean);
  const slides = blocks.length > 1 ? blocks : (String(content).match(/[\s\S]{1,700}/g) || [content]);
  slides.forEach((b) => {
    const s = pptx.addSlide();
    s.addText('Pharos', { x: 0.3, y: 0.15, w: 3, h: 0.4, fontSize: 11, color: '888888' });
    s.addText(b.replace(/\*\*/g, '').replace(/`/g, '').slice(0, 1300), { x: 0.4, y: 0.7, w: 9.2, h: 5, fontSize: 15, rtlMode: true, valign: 'top' });
  });
  pptx.writeFile({ fileName: 'pharos.pptx' });
}

/* ---------- حلقة الوكيل ---------- */
function parseActions(reply) {
  const acts = [];
  for (const ln of reply.split('\n')) {
    let m;
    if ((m = ln.match(/^\s*SEARCH:\s*(.+)$/i))) acts.push({ kind: 'search', arg: m[1].trim() });
    else if ((m = ln.match(/^\s*READ:\s*(https?:\/\/\S+)/i))) acts.push({ kind: 'read', arg: m[1].trim() });
    else if ((m = ln.match(/^\s*IMG:\s*(.+)$/i))) acts.push({ kind: 'img', arg: m[1].trim() });
  }
  for (const b of reply.matchAll(/```run-(python|javascript|node|bash)\s*\n([\s\S]*?)```/gi)) {
    acts.push({ kind: 'run', arg: { lang: b[1].toLowerCase(), code: b[2] } });
  }
  return acts.slice(0, 3);
}

function stripActions(reply) {
  return reply
    .replace(/^\s*(SEARCH|READ|IMG):.*$/gim, '')
    .replace(/```run-(python|javascript|node|bash)[\s\S]*?```/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function callChat(messages, linkContext) {
  const r = await fetch(API + '/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, system: systemPrompt(linkContext), code, userKey, userProvider }),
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
    if (pendingFile) {
      showTyping('بقرا الملف…');
      const f = pendingFile;
      pendingFile = null; $('#file').value = ''; $('#filechip').classList.add('hidden');
      const out = await analyzeFile(f, text || 'لخّص الملف واستخرج أهم المعلومات');
      history.push({ role: 'assistant', content: out.reply, provider: out.provider, model: out.model,
        steps: [{ label: 'ملف: ' + f.name, detail: f.type || '' }] });
      hideTyping(); busy = false; sendBtn.disabled = false;
      saveHistory(); renderAll();
      return;
    }
    let linkContext = '';
    const urls = [...new Set((text.match(/https?:\/\/[^\s)»"'<>]+/g) || []))].slice(0, 2);
    for (const u of urls) {
      showTyping('بفتح اللينك…');
      linkContext += '\n\n' + (await toolRead(u));
    }

    let messages = history.slice(-16).map(m => ({ role: m.role, content: m.content }));
    const steps = [];
    let out = await callChat(messages, linkContext);
    let step = 0;

    while (step < MAX_STEPS) {
      const acts = parseActions(out.reply);
      if (!acts.length) break;
      const commentary = stripActions(out.reply);
      if (commentary) steps.push({ label: 'خطة', detail: commentary.slice(0, 400) });

      const results = [];
      for (const a of acts) {
        if (a.kind === 'search') {
          showTyping('بيدور في الويب…');
          const res = await toolSearch(a.arg);
          steps.push({ label: 'بحث: ' + a.arg, detail: res.split('\n').slice(1, 5).join('\n') });
          results.push(res);
        } else if (a.kind === 'read') {
          showTyping('بفتح صفحة…');
          const res = await toolRead(a.arg);
          steps.push({ label: 'قراءة: ' + a.arg.replace(/^https?:\/\//, '').slice(0, 60), detail: res.slice(0, 300) });
          results.push(res);
        } else if (a.kind === 'run') {
          showTyping('بينفّذ كود…');
          const res = await toolRun(a.arg.lang, a.arg.code);
          steps.push({ label: 'تنفيذ كود (' + a.arg.lang + ')', detail: (res.match(/stdout:[\s\S]*/) || [''])[0].slice(0, 300) });
          results.push(res);
        } else if (a.kind === 'img') {
          showTyping('بيرسم صورة…');
          const img = toolImg(a.arg);
          steps.push({ label: 'توليد صورة', detail: a.arg, img: img.url });
          results.push(img.text);
        }
      }

      messages = messages.concat([
        { role: 'assistant', content: out.reply },
        { role: 'user', content: 'نتايج الأدوات:\n\n' + results.join('\n\n') + '\n\nكمّل: لو محتاج أدوات تانية اكتبها، وإلا اكتب الإجابة النهائية كاملة بدون أي أوامر.' },
      ]);
      out = await callChat(messages, linkContext);
      step++;
    }

    history.push({
      role: 'assistant',
      content: stripActions(out.reply),
      provider: out.provider,
      model: out.model,
      steps,
    });
  } catch (e) {
    history.push({ role: 'assistant', content: '⚠️ ' + (e.message || 'حصل خطأ'), error: true });
  } finally {
    hideTyping();
    busy = false; sendBtn.disabled = false;
    try { saveHistory(); renderAll(); } catch (_) {}
    setStatus('جاهز');
  }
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

  if (m.steps && m.steps.length) col.appendChild(stepsBlock(m.steps));

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.innerHTML = md(m.content);
  col.appendChild(bubble);

  const postBlocks = [...String(m.content).matchAll(/```post\s*([\s\S]*?)```/gi)].map(x => x[1].trim());
  if (postBlocks.length) {
    const row = document.createElement('div');
    row.className = 'publish';
    const btn = document.createElement('button');
    btn.textContent = 'انسخ البوست';
    btn.onclick = () => { navigator.clipboard.writeText(postBlocks[0]); btn.textContent = 'اتنسخ ✓'; };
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

    const mk = (label, fn) => {
      const b = document.createElement('button');
      b.textContent = label;
      b.onclick = () => fn(m.content);
      meta.appendChild(b);
    };
    mk('PDF', exportPdf);
    mk('Excel', exportExcel);
    mk('PPT', exportPpt);
  }
  col.appendChild(meta);

  const htmlBlock = extractHtml(m.content);
  if (m.role === 'assistant' && htmlBlock) col.appendChild(publishRow(htmlBlock, m.content));

  wrap.appendChild(av);
  wrap.appendChild(col);
  return wrap;
}

function stepsBlock(steps) {
  const det = document.createElement('details');
  det.className = 'steps';
  const sum = document.createElement('summary');
  const toolCount = steps.filter(s => s.label !== 'خطة').length;
  sum.textContent = `خطوات التنفيذ (${toolCount})`;
  det.appendChild(sum);
  steps.forEach(s => {
    const row = document.createElement('div');
    row.className = 'step';
    const h = document.createElement('strong');
    h.textContent = s.label;
    row.appendChild(h);
    if (s.detail) {
      const p = document.createElement('div');
      p.className = 'step-detail';
      p.textContent = s.detail;
      row.appendChild(p);
    }
    if (s.img) {
      const im = document.createElement('img');
      im.src = s.img;
      im.loading = 'lazy';
      im.className = 'step-img';
      row.appendChild(im);
    }
    det.appendChild(row);
  });
  return det;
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

  const links = [];
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (m, t, u) => {
    links.push('<a href="' + u + '" target="_blank" rel="noopener">' + t + '</a>');
    return '\u0001' + (links.length - 1) + '\u0001';
  });
  s = s.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/\u0001(\d+)\u0001/g, (m, i) => links[Number(i)]);

  s = s.replace(/(?:^|\n)((?:(?:^|\n)[ \t]*(?:[-•*]|\d+[.)])[ \t]+.*)+)/g, (m, block) => {
    const items = block.trim().split('\n').map(l => l.trim()).filter(Boolean);
    if (!items.length) return m;
    const ordered = /^\d+[.)]/.test(items[0]);
    const startNum = ordered ? (items[0].match(/^(\d+)/) || [])[1] : null;
    const lis = items.map(l => '<li>' + l.replace(/^[ \t]*(?:[-•*]|\d+[.)])[ \t]+/, '') + '</li>').join('');
    const openTag = ordered ? ('<ol' + (startNum && startNum !== '1' ? ' start="' + startNum + '"' : '') + '>') : '<ul>';
    return '\n' + openTag + lis + (ordered ? '</ol>' : '</ul>') + '\n';
  });
  // دمج القوايم المتقطعة بسطر فاضي عشان الترقيم يكمل صح
  s = s.replace(/<\/(ol|ul)>\s*<\1>/g, '');

  s = s.replace(/\u0000(\d+)\u0000/g, (m, i) => blocks[Number(i)]);
  return s;
}
