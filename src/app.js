import { state, defaultState, sportCategories, loadState, saveState, resetState, recalcGoals, escapeHtml, loadSession, clearSession } from './data.js';

loadState();

// ===== PNG-иконки: генерируются из SVG при первом запуске =====
// (Проект Playground не позволяет загрузить бинарные PNG — рисуем их на canvas
//  и подписываем в манифест; при деплое файлы уже рядом, код просто дополняет его.)
function svgToPngDataUri(svgPath, size) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = size; c.height = size;
        c.getContext('2d').drawImage(img, 0, 0, size, size);
        resolve(c.toDataURL('image/png'));
      } catch (e) { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = svgPath;
  });
}
async function ensurePngAssets() {
  try {
    if (!localStorage.getItem('playfuel_icons_done')) return;
    const manifestUrl = 'manifest.json';
    const res = await fetch(manifestUrl);
    const manifest = await res.json();
    const [i512, i180] = await Promise.all([
      svgToPngDataUri('assets/app-icon.svg', 512),
      svgToPngDataUri('assets/apple-touch-icon.svg', 180)
    ]);
    if (!i512 || !i180) return;
    try {
      localStorage.setItem('playfuel_icon_512', i512);
      localStorage.setItem('playfuel_icon_180', i180);
    } catch (e) {}
    manifest.icons = manifest.icons || [];
    const has = (s) => manifest.icons.some(x => x.src === s);
    if (!has('assets/app-icon.png')) manifest.icons.push({ src: 'assets/app-icon.png', sizes: '512x512', type: 'image/png', purpose: 'any' });
    if (!has('assets/apple-touch-icon.png')) manifest.icons.push({ src: 'assets/apple-touch-icon.png', sizes: '180x180', type: 'image/png', purpose: 'any' });
    localStorage.setItem('playfuel_manifest', JSON.stringify(manifest));
  } catch (e) {}
}
ensurePngAssets();

// ===== PWA-ассеты в рантайме =====
// В HTML превью допускаются только <link rel="stylesheet">,
// поэтому favicon / apple-touch-icon / manifest создаём динамически.
// При деплое (Vercel/GitHub) это даёт полноценный «Домой»-ярлык и PWA.
function injectPwaAssets() {
  const add = (attrs) => {
    const l = document.createElement('link');
    Object.keys(attrs).forEach(k => l.setAttribute(k, attrs[k]));
    document.head.appendChild(l);
  };
  add({ rel: 'icon', type: 'image/svg+xml', href: 'assets/app-icon.svg' });
  add({ rel: 'apple-touch-icon', sizes: '180x180', href: 'assets/app-icon.svg' });
  add({ rel: 'manifest', href: 'manifest.json' });
}
injectPwaAssets();

// ===== Helpers =====
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const todayStr = () => new Date().toISOString().slice(0, 10);

function formatDateRu(dateStr) {
  const d = new Date(dateStr);
  return isNaN(d) ? '' : d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}
function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}
function isSafeUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch { return false; }
}
// Картинки: разрешаем http/https и локальные data-URI изображений (наши SVG-обложки)
function isSafeImage(url) {
  if (!url || typeof url !== 'string') return false;
  if (/^data:image\/(svg\+xml|png|jpeg|jpg|webp|gif);/i.test(url)) return true;
  return isSafeUrl(url);
}

// ===== Хранилище команд =====
function getActiveTeam() {
  return state.teams.find(t => t.id === state.activeTeamId) || state.teams[0] || null;
}
function genInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 7; i++) code += chars[Math.floor(Math.random() * chars.length)];
  } while (state.teams.some(t => String(t.inviteCode).toUpperCase() === code));
  return code;
}
function setActiveTeam(teamId) {
  const team = state.teams.find(t => t.id === teamId);
  if (!team) return;
  state.activeTeamId = team.id;
  if (state.currentUser) {
    state.currentUser.teamId = team.id;
    const u = state.users.find(x => x.id === state.currentUser.id);
    if (u && u.role === 'coach') u.teamId = team.id;
  }
  saveState();
}
function teamStatus(text) { const el = $('#team-status'); if (el) el.textContent = text; }
function copyText(text) {
  const done = () => teamStatus('Код «' + text + '» скопирован — передайте игрокам');
  const fallback = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      if (ok) done(); else teamStatus('Скопируйте код вручную: ' + text);
    } catch (e) { teamStatus('Скопируйте код вручную: ' + text); }
  };
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
      return;
    }
  } catch (e) {}
  fallback();
}
function renderTeamManager() {
  const team = getActiveTeam();
  if (!team) return;
  const tn = $('#team-name'); if (tn) tn.textContent = team.name;
  const ti = $('#team-invite'); if (ti) ti.textContent = team.inviteCode;
  const label = $('#coach-team-label'); if (label) label.textContent = 'Команда: ' + team.name;
  const nameInput = $('#team-name-input');
  if (nameInput && document.activeElement !== nameInput) nameInput.value = team.name;
  const list = $('#teams-list');
  if (list) {
    list.innerHTML = state.teams.map(t => {
      const players = state.users.filter(u => u.role === 'player' && u.teamId === t.id).length;
      const active = t.id === state.activeTeamId;
      return '<div class="team-row' + (active ? ' active' : '') + '">' +
        '<div class="team-row-info"><div class="team-row-name">' + escapeHtml(t.name) + '</div>' +
        '<div class="team-row-meta">' + escapeHtml(t.inviteCode) + ' · ' + players + ' игроков</div></div>' +
        (active ? '<span class="team-row-badge">активна</span>'
                : '<button class="team-row-switch" data-id="' + escapeHtml(t.id) + '">Выбрать</button>') +
        '</div>';
    }).join('');
    list.querySelectorAll('.team-row-switch').forEach(b => b.addEventListener('click', () => {
      setActiveTeam(b.dataset.id);
      refreshCoachUi();
      teamStatus('Активная команда переключена');
    }));
  }
}
function refreshCoachUi() {
  renderTeamManager();
  renderPlayersList();
  renderCoachLeaderboard();
  renderCoachEvents();
  renderCoachChat();
  renderFullNews();
}
function extractRutubeId(url) {
  if (!url) return null;
  const m = url.match(/rutube\.ru\/(?:video|play\/embed)\/([a-z0-9]+)/i);
  return m ? m[1] : null;
}

// ===== News: автономная лента (+ опциональный живой RSS) =====
// В изолированной среде внешние запросы запрещены платформой, поэтому
// по умолчанию используется встроенная лента с локальными обложками
// (SVG data-URI — генерируются на клиенте, без сети).
// Код живой загрузки через rss2json сохранён: включите
// LIVE_NEWS_ENABLED = true при запуске вне песочницы (браузер / WebView).
const LIVE_NEWS_ENABLED = true;
const NEWS_TIMEOUT = 4500;
const NEWS_ENDPOINT = 'https://api.rss2json.com/v1/api.json?rss_url=';
const NEWS_PROXIES = [
  (url) => 'https://api.allorigins.win/raw?url=' + encodeURIComponent(url),
  (url) => 'https://corsproxy.io/?' + encodeURIComponent(url),
  (url) => 'https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(url)
];
const NEWS_FEEDS = [
  { category: 'Футбол', name: 'Спорт-Экспресс', rss: 'https://www.sport-express.ru/football/rss/' },
  { category: 'Футбол', name: 'Чемпионат', rss: 'https://www.championat.com/xml/rss_football.xml' },
  { category: 'Футбол', name: 'Sports.ru', rss: 'https://www.sports.ru/rss/rubric.xml?s=208' },
  { category: 'Хоккей', name: 'Спорт-Экспресс', rss: 'https://www.sport-express.ru/hockey/rss/' },
  { category: 'Хоккей', name: 'Чемпионат', rss: 'https://www.championat.com/xml/rss_hockey.xml' },
  { category: 'Хоккей', name: 'Sports.ru', rss: 'https://www.sports.ru/rss/rubric.xml?s=210' },
  { category: 'Баскетбол', name: 'Спорт-Экспресс', rss: 'https://www.sport-express.ru/basketball/rss/' },
  { category: 'Баскетбол', name: 'Чемпионат', rss: 'https://www.championat.com/xml/rss_basketball.xml' },
  { category: 'Баскетбол', name: 'Sports.ru', rss: 'https://www.sports.ru/rss/rubric.xml?s=211' },
  { category: 'Единоборства', name: 'Спорт-Экспресс', rss: 'https://www.sport-express.ru/fighting/rss/' },
  { category: 'Единоборства', name: 'Чемпионат', rss: 'https://www.championat.com/xml/rss_boxing.xml' },
  { category: 'Все', name: 'РИА Спорт', rss: 'https://ria.ru/export/rss2/sport/index.xml' },
  { category: 'Все', name: 'Газета.Ru Спорт', rss: 'https://www.gazeta.ru/export/rss/sport.xml' },
    { category: 'Все', name: 'Sportbox', rss: 'https://news.sportbox.ru/taxonomy/term/7210/0/feed' },
  { category: 'Все', name: 'ТАСС Спорт', rss: 'https://tass.ru/rss/v2.xml?sections=sport' },
  { category: 'Футбол', name: 'Sportbox Футбол', rss: 'https://news.sportbox.ru/taxonomy/term/1/0/feed' },
  { category: 'Хоккей', name: 'Sportbox Хоккей', rss: 'https://news.sportbox.ru/taxonomy/term/2/0/feed' },
  { category: 'Баскетбол', name: 'Sportbox Баскетбол', rss: 'https://news.sportbox.ru/taxonomy/term/3/0/feed' },
  { category: 'Единоборства', name: 'Sportbox Бокс/ММА', rss: 'https://news.sportbox.ru/taxonomy/term/6/0/feed' },

];

// Оформление обложек по категориям (локально, без картинок из сети)
const NEWS_STYLE = {
  'Футбол': { icon: '⚽', g1: '#16a34a', g2: '#052e16' },
  'Хоккей': { icon: '🏒', g1: '#38bdf8', g2: '#0b1b3a' },
  'Баскетбол': { icon: '🏀', g1: '#f97316', g2: '#3b1206' },
  'Единоборства': { icon: '🥊', g1: '#ef4444', g2: '#3a0a0a' },
  'Все': { icon: '🔥', g1: '#7c3aed', g2: '#0b1020' }
};
function newsStyle(cat) {
  return NEWS_STYLE[cat] || NEWS_STYLE['Все'];
}

// Локальные SVG-обложки (data-URI, генерируются на клиенте — без сети и внешних файлов).
// Служат запасным вариантом, если у новости из ленты нет картинки.
function svgUri(svg) { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); }
const NEWS_COVERS = {
  'Футбол': svgUri("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 225'><defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#052e16'/><stop offset='1' stop-color='#16a34a'/></linearGradient></defs><rect width='400' height='225' fill='url(#g)'/><g fill='#ffffff' opacity='.1'><rect x='20' y='20' width='45' height='185'/><rect x='110' y='20' width='45' height='185'/><rect x='200' y='20' width='45' height='185'/><rect x='290' y='20' width='45' height='185'/></g><g stroke='#ffffff' stroke-opacity='.4' fill='none' stroke-width='2'><rect x='20' y='20' width='360' height='185'/><line x1='200' y1='20' x2='200' y2='205'/><circle cx='200' cy='112' r='34'/><rect x='20' y='62' width='46' height='100'/><rect x='334' y='62' width='46' height='100'/></g><circle cx='200' cy='112' r='10' fill='#fff' opacity='.92'/><path d='M195 106 l7 4 -7 4z' fill='#052e16'/><g fill='#f8fafc' opacity='.3'><circle cx='60' cy='36' r='3'/><circle cx='340' cy='36' r='3'/></g></svg>"),
  'Хоккей': svgUri("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 225'><defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#0b1b3a'/><stop offset='1' stop-color='#38bdf8'/></linearGradient></defs><rect width='400' height='225' fill='url(#g)'/><rect x='30' y='25' width='340' height='175' rx='80' fill='#e0f2fe' opacity='.16'/><g stroke-width='3' fill='none'><line x1='200' y1='25' x2='200' y2='200' stroke='#ef4444' stroke-opacity='.7'/><line x1='120' y1='25' x2='120' y2='200' stroke='#3b82f6' stroke-opacity='.6'/><line x1='280' y1='25' x2='280' y2='200' stroke='#3b82f6' stroke-opacity='.6'/></g><circle cx='200' cy='112' r='26' fill='none' stroke='#ef4444' stroke-opacity='.5' stroke-width='2'/><circle cx='252' cy='140' r='8' fill='#111827'/><ellipse cx='252' cy='146' rx='8' ry='3' fill='#000' opacity='.35'/><path d='M60 160 q40 -30 80 0' stroke='#fff' stroke-opacity='.3' fill='none' stroke-width='2'/></svg>"),
  'Баскетбол': svgUri("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 225'><defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#3b1206'/><stop offset='1' stop-color='#f97316'/></linearGradient></defs><rect width='400' height='225' fill='url(#g)'/><g fill='#ffffff' opacity='.08'><rect x='0' y='0' width='400' height='28'/><rect x='0' y='56' width='400' height='28'/><rect x='0' y='112' width='400' height='28'/><rect x='0' y='168' width='400' height='28'/></g><rect x='150' y='0' width='100' height='90' fill='#dc2626' opacity='.55'/><line x1='150' y1='0' x2='150' y2='90' stroke='#fff' stroke-opacity='.6' stroke-width='2'/><line x1='250' y1='0' x2='250' y2='90' stroke='#fff' stroke-opacity='.6' stroke-width='2'/><circle cx='200' cy='96' r='22' fill='none' stroke='#fff' stroke-opacity='.6' stroke-width='2'/><rect x='186' y='8' width='28' height='18' fill='#fff' opacity='.85'/><circle cx='200' cy='150' r='16' fill='#ea580c'/><g stroke='#7c2d12' stroke-width='1.6' fill='none'><line x1='184' y1='150' x2='216' y2='150'/><line x1='200' y1='134' x2='200' y2='166'/><path d='M188 140 q12 10 24 0'/><path d='M188 160 q12 -10 24 0'/></g></svg>"),
  'Единоборства': svgUri("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 225'><defs><linearGradient id='g' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#3a0a0a'/><stop offset='1' stop-color='#ef4444'/></linearGradient><radialGradient id='spot' cx='.5' cy='.2' r='.7'><stop offset='0' stop-color='#fef3c7' stop-opacity='.5'/><stop offset='1' stop-color='#fef3c7' stop-opacity='0'/></radialGradient></defs><rect width='400' height='225' fill='url(#g)'/><polygon points='200,0 120,225 280,225' fill='url(#spot)'/><g stroke='#fca5a5' stroke-opacity='.65' stroke-width='3'><line x1='20' y1='70' x2='380' y2='70'/><line x1='20' y1='110' x2='380' y2='110'/><line x1='20' y1='150' x2='380' y2='150'/></g><g fill='#111827'><rect x='14' y='58' width='14' height='104' rx='4'/><rect x='372' y='58' width='14' height='104' rx='4'/></g><circle cx='168' cy='132' r='17' fill='#dc2626'/><circle cx='232' cy='132' r='17' fill='#dc2626'/><rect x='158' y='142' width='20' height='10' rx='4' fill='#991b1b'/><rect x='222' y='142' width='20' height='10' rx='4' fill='#991b1b'/></svg>"),
  'Все': svgUri("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 400 225'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='#0b1020'/><stop offset='1' stop-color='#7c3aed'/></linearGradient><linearGradient id='f' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stop-color='#f5d0fe'/><stop offset='1' stop-color='#d946ef'/></linearGradient></defs><rect width='400' height='225' fill='url(#g)'/><g fill='#e879f9' opacity='.25'><circle cx='40' cy='40' r='3'/><circle cx='90' cy='28' r='2.4'/><circle cx='150' cy='44' r='2.8'/><circle cx='250' cy='30' r='2.4'/><circle cx='310' cy='46' r='3'/><circle cx='360' cy='28' r='2.4'/></g><path d='M200 52 C 208 78 224 92 236 110 C 252 132 258 152 258 170 A 58 58 0 1 1 142 170 C 142 152 150 136 164 122 C 172 112 178 102 180 90 C 188 104 192 116 190 128 C 198 120 202 110 202 98 C 204 88 200 70 200 52 Z' fill='none' stroke='url(#f)' stroke-width='7' stroke-linejoin='round' opacity='.9'/><path d='M200 128 C 206 140 216 148 222 158 A 32 32 0 1 1 178 160 C 180 148 188 140 194 134 C 197 131 199 129 200 128 Z' fill='none' stroke='#67e8f9' stroke-width='5' stroke-linejoin='round'/></svg>")
};

function rss2jsonUrl(rss) {
  return NEWS_ENDPOINT + encodeURIComponent(rss);
}
function stripHtml(html) {
  if (!html) return '';
  try {
    const doc = new DOMParser().parseFromString(String(html), 'text/html');
    return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
  } catch {
    return String(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  }
}
function extractImageFromHtml(html) {
  if (!html) return '';
  const m = String(html).match(/<img[^>]+src=["']([^"']+)["']/i);
  return m && isSafeUrl(m[1]) ? m[1] : '';
}
function truncate(s, n) {
  s = String(s || '');
  return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s;
}
function formatRssDate(str) {
  const d = str ? new Date(str) : new Date();
  if (isNaN(d.getTime())) return new Date().toLocaleDateString('ru-RU');
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' +
    d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}
function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}
function parseRssItem(it, feed) {
  if (!it) return null;
  const title = stripHtml(it.title);
  if (!title) return null;
  const link = isSafeUrl(it.link) ? it.link : '';
  let image = '';
  if (it.enclosure) {
    const e = it.enclosure.link || it.enclosure.url;
    if (isSafeUrl(e)) image = e;
  }
  if (!image && isSafeUrl(it.thumbnail)) image = it.thumbnail;
  if (!image) image = extractImageFromHtml(it.content || it.description);
  return {
    title,
    description: truncate(stripHtml(it.description || it.content || ''), 220),
    image,
    date: formatRssDate(it.pubDate),
    category: feed.category,
    link,
    source: feed.name,
    _ts: it.pubDate ? new Date(it.pubDate).getTime() : 0
  };
}
function parseXmlRss(xmlText, feed) {
  const doc = new DOMParser().parseFromString(String(xmlText || ''), 'text/xml');
  const items = Array.from(doc.querySelectorAll('item, entry'));
  return items.map(node => {
    const getText = (tag) => {
      const el = node.querySelector(tag);
      return el ? (el.textContent || '').trim() : '';
    };
    const linkEl = node.querySelector('link');
    const rawLink = linkEl ? (linkEl.getAttribute('href') || linkEl.textContent || '').trim() : '';
    const enc = node.querySelector('enclosure');
    const encUrl = enc ? (enc.getAttribute('url') || '') : '';
    const descHtml = getText('description') || getText('summary') || getText('content\\:encoded');
    return parseRssItem({
      title: getText('title'),
      link: rawLink,
      description: descHtml,
      pubDate: getText('pubDate') || getText('updated') || getText('published'),
      enclosure: encUrl ? { url: encUrl } : null,
      image: encUrl || extractImageFromHtml(descHtml)
    }, feed);
  }).filter(Boolean);
}
async function fetchWithTimeout(url, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}
async function fetchFeed(feed) {
  try {
    const res = await fetchWithTimeout(rss2jsonUrl(feed.rss), NEWS_TIMEOUT);
    if (res && res.ok) {
      const data = await res.json();
      if (data && data.status === 'ok' && Array.isArray(data.items)) {
        const parsed = data.items.map(it => parseRssItem(it, feed)).filter(Boolean);
        if (parsed.length) return parsed;
      }
    }
  } catch (_) {}

  for (const makeProxyUrl of NEWS_PROXIES) {
    try {
      const res2 = await fetchWithTimeout(makeProxyUrl(feed.rss), NEWS_TIMEOUT);
      if (!res2 || !res2.ok) continue;
      const xml = await res2.text();
      const parsedXml = parseXmlRss(xml, feed);
      if (parsedXml.length) return parsedXml;
    } catch (_) {}
  }

  return [];
}
function mergeNews(items) {
  const seen = new Set();
  const out = [];
  items.slice().sort((a, b) => (b._ts || 0) - (a._ts || 0)).forEach(it => {
    const key = String(it.link || it.title || '').toLowerCase().trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(it);
  });
  return out.slice(0, 60);
}

let newsLoading = false;
function setNewsStatus(text) {
  ['#news-updated', '#coach-news-updated'].forEach(sel => { const el = $(sel); if (el) el.textContent = text; });
}
function setNewsLoading(on) {
  $$('.news-refresh-btn').forEach(b => b.classList.toggle('loading', !!on));
  if (on) setNewsStatus('Загрузка свежих новостей…');
}
function setNewsUpdated(suffix) {
  setNewsStatus('Обновлено ' + new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) +
    ' · ' + (state.news || []).length + ' новостей' + (suffix || ''));
}
async function loadLiveNews() {
  if (newsLoading) return;
  newsLoading = true;
  setNewsLoading(true);
  try {
    let fresh = [];
    if (LIVE_NEWS_ENABLED) {
      const settled = await Promise.allSettled(NEWS_FEEDS.map(fetchFeed));
      settled.forEach(r => { if (r.status === 'fulfilled' && Array.isArray(r.value)) fresh.push(...r.value); });
    }
    if (fresh.length) {
      state.news = mergeNews(fresh);
      saveState();
      setNewsUpdated();
    } else if (state.news && state.news.length) {
      setNewsStatus('Нет сети — показаны сохранённые новости');
    } else {
      setNewsStatus('Нет сети — новости временно недоступны');
    }
  } catch (e) {
    setNewsStatus('Ошибка ленты — показаны сохранённые новости');
  } finally {
    newsLoading = false;
    setNewsLoading(false);
    renderHomeNews();
    renderFullNews();
  }
}
function getFilteredNews(filter) {
  const list = state.news || [];
  return filter === 'Все' ? list : list.filter(n => n.category === filter || n.category === 'Все');
}
function newsThumbHtml(n, cls) {
  const st = newsStyle(n.category);
  const pic = (n.image && isSafeImage(n.image))
    ? n.image
    : (NEWS_COVERS[n.category] || NEWS_COVERS['Все'] || '');
  const hasImg = !!pic;
  const cover = '<div class="news-cover" data-icon="' + st.icon + '" style="--ng1:' + escapeHtml(st.g1) + ';--ng2:' + escapeHtml(st.g2) + '">' +
    (hasImg ? '' : '<span class="news-ph">' + st.icon + '</span>') + '</div>';
  const img = hasImg
    ? '<img class="news-img" src="' + escapeHtml(pic) + '" alt="" loading="lazy">'
    : '';
  return '<div class="' + cls + '">' + cover + img + '</div>';
}
function bindNewsImages(container) {
  if (!container) return;
  container.querySelectorAll('img.news-img').forEach(im => {
    im.onerror = () => {
      im.remove();
      const cover = im.parentElement && im.parentElement.querySelector('.news-cover');
      if (cover && !cover.querySelector('.news-ph')) {
        cover.insertAdjacentHTML('beforeend', '<span class="news-ph">' + (cover.dataset.icon || '📰') + '</span>');
      }
    };
  });
}

function mifflin(user) {
  const bmr = user.gender === 'male'
    ? 10 * user.weight + 6.25 * user.height - 5 * user.age + 5
    : 10 * user.weight + 6.25 * user.height - 5 * user.age - 161;
  let factor = 1.55;
  if (user.goal === 'loss') factor = 1.35;
  if (user.goal === 'gain') factor = 1.75;
  return Math.round(bmr * factor);
}
function macrosFromCalories(cal) {
  return {
    protein: Math.round((cal * 0.3) / 4),
    fat: Math.round((cal * 0.25) / 9),
    carbs: Math.round((cal * 0.45) / 4)
  };
}
function getPlayerStatus(player) {
  const today = todayStr();
  const food = state.foodLogs.filter(f => f.playerId === player.id && f.date === today);
  const activity = state.activityLogs.find(a => a.playerId === player.id && a.date === today);
  const eaten = food.reduce((s, f) => s + f.calories, 0);
  const steps = activity ? activity.steps : 0;
  const goal = player.goalCalories || mifflin(player);
  const overCal = eaten > goal * 1.2;
  const underProtein = food.reduce((s, f) => s + f.protein, 0) < (goal * 0.3) / 4 * 0.7;
  const lowSteps = steps < 5000;
  const noActivity = steps === 0;
  if (overCal || noActivity) return 'red';
  if (underProtein || lowSteps || eaten < goal * 0.8 || eaten > goal * 1.1) return 'yellow';
  return 'green';
}
function statusText(status) {
  if (status === 'green') return 'Норма';
  if (status === 'yellow') return 'Есть отклонения';
  return 'Критические отклонения';
}

// ===== Polza.ai (Gemini) food recognition =====
const POLZA_API_KEY = 'pza_VozyHdlGKNhLo750uCzy9cQHb9xJ8YoR';
const POLZA_URL = 'https://polza.ai/api/v1/chat/completions';
const POLZA_MODEL = 'google/gemini-3.1-flash-lite-preview';

function fileToDataUri(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
function extractJson(text) {
  if (!text) return null;
  let t = String(text).trim();
  t = t.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end === -1) return null;
  try { return JSON.parse(t.slice(start, end + 1)); } catch { return null; }
}
async function recognizeFood(file) {
  const dataUri = await fileToDataUri(file);
  const prompt = 'Определи блюдо на фото. Верни ТОЛЬКО JSON без Markdown: {"name":"...","calories":число,"protein":число,"fat":число,"carbs":число}. Числа — ккал и граммы.';
  const body = JSON.stringify({
    model: POLZA_MODEL,
    messages: [{ role: 'user', content: [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: dataUri } }
    ]}],
    temperature: 0.2,
    max_tokens: 512
  });
  const res = await fetch(POLZA_URL, {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + POLZA_API_KEY,
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    body
  });
  if (!res.ok) throw new Error('Polza.ai: ' + res.status);
  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content;
  const parsed = extractJson(content);
  if (!parsed) throw new Error('Не удалось разобрать ответ нейросети');
  return {
    dishName: String(parsed.name || 'Неизвестное блюдо'),
    calories: Number(parsed.calories) || 0,
    protein: Number(parsed.protein) || 0,
    fat: Number(parsed.fat) || 0,
    carbs: Number(parsed.carbs) || 0,
    emoji: '🍽'
  };
}

// ===== Navigation =====
function showScreen(id) {
  $$('.screen').forEach(s => s.classList.remove('active'));
  const el = $(`#${id}`);
  if (el) el.classList.add('active');
}
function switchTab(tabId) {
  const panel = $(`#${tabId}`);
  if (!panel) return;
  const screen = panel.closest('.screen');
  const nav = screen.querySelector('.glass-dock');
  if (nav) nav.querySelectorAll('.dock-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
  screen.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
  panel.classList.add('active');
  updateFab();
  if (tabId === 'player-news' || tabId === 'coach-news') loadLiveNews();
}
function updateFab() {
  const fab = $('#fab-add');
  if (!fab) return;
  const isPlayer = state.currentUser && state.currentUser.role === 'player';
  const activeHome = $('#player-screen .tab-panel.active');
  const onChat = activeHome && activeHome.id === 'player-chat';
  fab.classList.toggle('hidden', !isPlayer || onChat);
}

// ===== Splash + восстановление сессии («Запомнить меня») =====
setTimeout(() => {
  $('#splash-screen').classList.remove('active');
  const saved = loadSession();
  if (saved) {
    state.currentUser = { id: saved.user.id, role: saved.user.role, teamId: saved.team.id };
    state.activeTeamId = saved.team.id;
    if (saved.user.role === 'coach') {
      initCoach();
      showScreen('coach-screen');
      showPush('PlayFuel Coach', 'С возвращением, ' + saved.user.name + '!');
    } else {
      initPlayer();
      showScreen('player-screen');
      showPush('PlayFuel', 'С возвращением, ' + saved.user.name + '!');
    }
    return;
  }
  showScreen('auth-screen');
}, 2000);

// ===== Push =====
function showPush(title, body) {
  const banner = $('#push-banner');
  if (!banner) return;
  $('#push-title').textContent = title;
  $('#push-body').textContent = body;
  banner.classList.remove('hidden');
  state.notifications.push({ title, body, time: Date.now() });
  clearTimeout(showPush._t);
  showPush._t = setTimeout(() => banner.classList.add('hidden'), 4000);
}

// ===== Run timers =====
let runWatchId = null, runStartTime = null, runTimer = null, runRoute = [];
function clearRunTimers() {
  if (runWatchId !== null && navigator.geolocation) navigator.geolocation.clearWatch(runWatchId);
  runWatchId = null;
  clearInterval(runTimer); runTimer = null;
}

// ===== One-time UI binding =====
let coreBound = false;
function bindCoreUi() {
  if (coreBound) return;
  coreBound = true;

  // Dock
  $$('.glass-dock').forEach(nav => {
    nav.addEventListener('click', (e) => {
      const btn = e.target.closest('.dock-btn');
      if (btn) switchTab(btn.dataset.tab);
    });
  });

  // FAB
  $('#fab-add').addEventListener('click', () => {
    switchTab('player-home');
    setTimeout(() => { const el = $('#food-photo'); if (el) el.click(); }, 300);
  });

  // Push close
  $('#push-close').addEventListener('click', () => $('#push-banner').classList.add('hidden'));

  // Logout
  $('#player-logout').addEventListener('click', logout);
  $('#coach-logout').addEventListener('click', logout);

  // Water
  $('#add-water-btn').addEventListener('click', () => {
    waterMl = Math.min(waterMl + GLASS_ML, WATER_GOAL * 1.5);
    saveWater(); renderWater(); saveState();
    if (waterMl >= WATER_GOAL) showPush('💧 PlayFuel', 'Норма воды выполнена!');
  });
  $('#reset-water-btn').addEventListener('click', () => {
    waterMl = 0; saveWater(); renderWater(); saveState();
  });

  // Food photo
  $('#food-photo').addEventListener('change', onFoodPhotoChange);
  $('#add-food-btn').addEventListener('click', addFoodToDiary);

  // Profile save
  $('#save-profile-btn').addEventListener('click', saveProfile);

  // Activity (реальный авто-подсчёт шагов через акселерометр)
  $('#live-steps-btn').addEventListener('click', toggleLiveSteps);
  $('#start-run-btn').addEventListener('click', startRun);
  $('#stop-run-btn').addEventListener('click', stopRun);

  // Filters (once)
  bindFilterChips('#tips-chips', 'tips');
  bindNewsFilters();

  // Sport catalog navigation (once)
  const backBtn = $('#sport-back-btn');
  if (backBtn) backBtn.addEventListener('click', backToCatalog);
  populateCoachSportSelect();

  // Chat tabs + inputs (once)
  bindChatUi();

  // Manual food entry + save video url (once)
  $('#mf-add-btn').addEventListener('click', addManualFood);
  $('#save-video-url-btn').addEventListener('click', saveVideoUrlFromModal);

  // Coach forms (once)
  $('#add-event-btn').addEventListener('click', addEvent);
  $('#add-workout-btn').addEventListener('click', addWorkout);

  // Team manager (once)
  $('#rename-team-btn').addEventListener('click', () => {
    const team = getActiveTeam(); if (!team) return;
    const v = $('#team-name-input').value.trim();
    if (!v) return teamStatus('Введите название команды');
    team.name = v; saveState(); renderTeamManager();
    teamStatus('Название обновлено');
    showPush('PlayFuel Coach', 'Команда переименована в «' + v + '»');
  });
  $('#regen-code-btn').addEventListener('click', () => {
    const team = getActiveTeam(); if (!team) return;
    team.inviteCode = genInviteCode(); saveState(); renderTeamManager();
    teamStatus('Новый код: ' + team.inviteCode);
    showPush('PlayFuel Coach', 'Сгенерирован новый инвайт-код ' + team.inviteCode);
  });
  $('#copy-code-btn').addEventListener('click', () => {
    const team = getActiveTeam(); if (team) copyText(team.inviteCode);
  });
  $('#create-team-coach-btn').addEventListener('click', () => {
    const name = $('#new-team-name-coach').value.trim() || ('Команда ' + (state.teams.length + 1));
    const coach = state.users.find(u => u.id === state.currentUser.id);
    const team = { id: 'team-' + Date.now(), coachId: coach ? coach.id : '', name, inviteCode: genInviteCode(), createdAt: todayStr() };
    state.teams.push(team);
    setActiveTeam(team.id);
    $('#new-team-name-coach').value = '';
    refreshCoachUi();
    teamStatus('Создана команда «' + name + '», код ' + team.inviteCode);
    showPush('PlayFuel Coach', 'Команда «' + name + '» создана');
  });
  $('#back-to-team').addEventListener('click', () => {
    state.selectedPlayerId = null;
    switchTab('coach-team');
    renderPlayersList();
  });

  // Modals (once)
  $('#open-tips-btn').addEventListener('click', () => { $('#tips-modal').classList.remove('hidden'); renderTips(); });
  $('#close-tips-btn').addEventListener('click', () => $('#tips-modal').classList.add('hidden'));
  $('#close-video-btn').addEventListener('click', closeVideoModal);
  $('#close-article-btn').addEventListener('click', closeArticleModal);
  $$('.modal-overlay').forEach(el => {
    el.addEventListener('click', () => {
      const modal = el.closest('.modal');
      modal.classList.add('hidden');
      if (modal.id === 'video-modal') $('#video-frame').innerHTML = '';
      if (modal.id === 'article-modal') resetArticleModal();
    });
  });
}

let selectedRole = 'player';
function doLogin(create) {
  const phone = $('#auth-phone').value.trim();
  const code = $('#auth-code').value.trim();
  if (!phone) return alert('Введите телефон/email');

  let team = null;
  let user = null;
  let created = false;

  const displayName = ($('#auth-name').value || '').trim();
  if (!displayName) return alert('Укажите ваше имя');
  const findUser = (role) => state.users.find(u => u.role === role && (u.phone === phone || (u.email && u.email === phone)));
  const createUser = (role, teamId) => {
    const u = {
      id: role + '-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
      role,
      teamId,
      name: displayName,
      phone,
      email: phone.includes('@') ? phone : '',
      gender: 'male', weight: 70, height: 175, age: 25,
      goal: 'maintain', goalCalories: 0, water: 0
    };
    state.users.push(u);
    return u;
  };

  if (create) {
    // Создание команды доступно тренеру
    if (selectedRole !== 'coach') return alert('Создавать команды может тренер');
    const name = ($('#new-team-name').value || '').trim() || ('Команда ' + (state.teams.length + 1));
    team = code ? state.teams.find(t => String(t.inviteCode).toUpperCase() === code.toUpperCase()) : null;
    if (!team) {
      const newCode = code ? code.toUpperCase() : genInviteCode();
      if (state.teams.some(t => String(t.inviteCode).toUpperCase() === newCode)) return alert('Такой код уже занят');
      team = { id: 'team-' + Date.now(), coachId: '', name, inviteCode: newCode, createdAt: todayStr() };
      state.teams.push(team);
      created = true;
    }
    user = findUser('coach') || createUser('coach', team.id);
    team.coachId = user.id;
    state.activeTeamId = team.id;
    user.teamId = team.id;
  } else if (selectedRole === 'coach' && !code) {
    // Тренер без кода: открываем его существующую команду
    user = findUser('coach');
    if (!user) return alert('Профиль тренера не найден. Введите инвайт-код или создайте команду.');
    team = state.teams.find(t => t.coachId === user.id) || state.teams.find(t => t.id === user.teamId);
    if (!team) return alert('У вашего профиля пока нет команды — создайте её кнопкой «Создать команду».');
    state.activeTeamId = team.id;
    user.teamId = team.id;
  } else {
    if (!code) return alert('Введите инвайт-код команды');
    team = state.teams.find(t => String(t.inviteCode).toUpperCase() === code.toUpperCase());
    if (!team) return alert('Команда с таким кодом не найдена. Тренер может создать новую команду кнопкой «Создать команду».');
    state.activeTeamId = team.id;
    user = findUser(selectedRole);
    if (!user) {
      if (selectedRole === 'coach') {
        user = state.users.find(u => u.id === team.coachId) || createUser('coach', team.id);
        team.coachId = user.id;
      } else {
        user = createUser('player', team.id);
      }
    }
    user.teamId = team.id;
  }

  state.currentUser = { id: user.id, role: user.role, teamId: team.id };
  // Сессия сохраняется только при «Запомнить меня»
  if ($('#remember-me').checked) saveState();
  else { clearSession(); try { localStorage.removeItem('playfuel_state'); } catch (e) {} saveState(); }
  if (user.role === 'coach') {
    initCoach();
    showScreen('coach-screen');
    showPush('PlayFuel Coach', created
      ? 'Команда «' + team.name + '» создана, код ' + team.inviteCode
      : 'Добро пожаловать, ' + user.name + '!');
  } else {
    initPlayer();
    showScreen('player-screen');
    showPush('PlayFuel', 'Добро пожаловать, ' + user.name + '!');
  }
}
function logout() {
  clearSession();
  saveState();
  clearRunTimers();
  stopLiveSteps();
  state.currentUser = null;
  state.selectedPlayerId = null;
  showScreen('auth-screen');
}

// ===== Filters =====
function bindFilterChips(containerSel, group) {
  const box = $(containerSel);
  if (!box) return;
  box.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const filter = chip.dataset.filter;
    box.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === chip));
    if (group === 'muscle') { workoutMuscleFilter = filter; renderWorkouts(); }
    else if (group === 'sport') { workoutSportFilter = filter; renderWorkouts(); }
    else if (group === 'tips') { tipsCategoryFilter = filter; renderTips(); }
  });
}
function bindNewsFilters() {
  const home = $('#news-filter');
  if (home) home.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip'); if (!chip) return;
    newsFilterHome = chip.dataset.filter;
    home.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === chip));
    renderHomeNews();
  });
  const full = $('#full-news-filter');
  if (full) full.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip'); if (!chip) return;
    newsFilterFull = chip.dataset.filter;
    full.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === chip));
    renderFullNews();
  });
  const coachFull = $('#coach-full-news-filter');
  if (coachFull) coachFull.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip'); if (!chip) return;
    coachNewsFilter = chip.dataset.filter;
    coachFull.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c === chip));
    renderFullNews();
  });
}

// ===== Player state =====
let recognizedFood = null;
let tipsCategoryFilter = 'all';
let demoSportFilter = 'all';
let newsFilterHome = 'Все', newsFilterFull = 'Все', coachNewsFilter = 'Все';
let waterMl = 0;
const WATER_GOAL = 2000, GLASS_ML = 250, GLASSES = 8;
let chatMode = 'team', coachChatMode = 'team', coachChatPlayerId = null;

function initPlayer() {
  const player = state.users.find(u => u.id === state.currentUser.id);
  if (!player) return;
  $('#today-date').textContent = formatDateRu(todayStr());
  const bt = $('#brand-team');
  const curTeam = getActiveTeam();
  if (bt) bt.textContent = curTeam ? 'Команда: ' + curTeam.name : 'Создайте команду или введите инвайт-код';
  $('#p-name').value = player.name;
  $('#p-gender').value = player.gender;
  $('#p-weight').value = player.weight;
  $('#p-height').value = player.height;
  $('#p-age').value = player.age;
  $('#p-goal').value = player.goal;
  waterMl = player.water || 0;
  chatMode = 'team';
  activeSportId = null;
  demoSportFilter = 'all';
  $$('#player-chat .chat-tab').forEach(c => c.classList.toggle('active', c.dataset.mode === 'team'));

  bindCoreUi();
  refreshPlayerUi();
  updateFab();
}
function refreshPlayerUi() {
  updatePlayerNutrition();
  updatePlayerProfile();
  renderPlayerFoodList();
  resetRun();
  renderNextWorkout();
  renderHomeNews();
  renderWorkouts();
  renderFullNews();
  renderTips();
  renderLeaderboard();
  renderEvents();
  renderWater();
  renderChat();
}

function updatePlayerNutrition() {
  const player = state.users.find(u => u.id === state.currentUser.id);
  if (!player) return;
  const today = todayStr();
  const food = state.foodLogs.filter(f => f.playerId === player.id && f.date === today);
  const eaten = food.reduce((s, f) => s + f.calories, 0);
  const goal = player.goalCalories || mifflin(player);
  $('#eaten-cal').textContent = eaten;
  $('#goal-cal').textContent = goal;
  $('#day-protein').textContent = food.reduce((s, f) => s + f.protein, 0);
  $('#day-fat').textContent = food.reduce((s, f) => s + f.fat, 0);
  $('#day-carbs').textContent = food.reduce((s, f) => s + f.carbs, 0);
  const circle = $('#cal-ring');
  if (circle) circle.style.strokeDashoffset = 327 * (1 - Math.min(eaten / goal, 1));
}
function updatePlayerProfile() {
  const player = state.users.find(u => u.id === state.currentUser.id);
  if (!player) return;
  const cal = player.goalCalories || mifflin(player);
  const m = macrosFromCalories(cal);
  $('#norm-cal').textContent = cal;
  $('#norm-protein').textContent = m.protein;
  $('#norm-fat').textContent = m.fat;
  $('#norm-carbs').textContent = m.carbs;
}
function saveProfile() {
  const player = state.users.find(u => u.id === state.currentUser.id);
  if (!player) return;
  player.name = $('#p-name').value.trim();
  player.gender = $('#p-gender').value;
  player.weight = Number($('#p-weight').value) || player.weight;
  player.height = Number($('#p-height').value) || player.height;
  player.age = Number($('#p-age').value) || player.age;
  player.goal = $('#p-goal').value;
  recalcGoals();
  updatePlayerNutrition();
  updatePlayerProfile();
  renderLeaderboard();
  saveState();
  showPush('PlayFuel', 'Профиль сохранён');
}

// Water
function renderWater() {
  const track = $('#water-track');
  if (!track) return;
  track.innerHTML = '';
  const filled = Math.floor(waterMl / GLASS_ML);
  for (let i = 0; i < GLASSES; i++) {
    const glass = document.createElement('div');
    glass.className = 'water-glass' + (i < filled ? ' filled' : '');
    const fill = document.createElement('div');
    fill.className = 'water-fill';
    fill.style.height = i < filled ? '100%' : '0%';
    glass.appendChild(fill);
    glass.addEventListener('click', () => {
      waterMl = i < filled ? i * GLASS_ML : (i + 1) * GLASS_ML;
      saveWater(); renderWater(); saveState();
    });
    track.appendChild(glass);
  }
  $('#water-count').textContent = waterMl + ' мл / ' + WATER_GOAL + ' мл';
}
function saveWater() {
  const player = state.users.find(u => u.id === state.currentUser.id);
  if (player) player.water = waterMl;
}

// Food
async function onFoodPhotoChange(e) {
  const file = e.target.files[0];
  if (!file) return;
  recognizedFood = null;
  $('#food-result').classList.add('hidden');
  $('#add-food-btn').classList.add('hidden');
  const st = $('#recognition-status');
  st.classList.remove('hidden');
  st.textContent = 'Распознаём блюдо через Polza.ai (Gemini)…';
  try {
    recognizedFood = await recognizeFood(file);
    $('#dish-name').textContent = recognizedFood.dishName;
    $('#dish-macros').textContent = recognizedFood.calories + ' ккал · Б ' + recognizedFood.protein + ' · Ж ' + recognizedFood.fat + ' · У ' + recognizedFood.carbs;
    $('.food-thumb').textContent = recognizedFood.emoji || '🍽';
    st.classList.add('hidden');
    $('#food-result').classList.remove('hidden');
    $('#add-food-btn').classList.remove('hidden');
  } catch (err) {
    // Распознавание недоступно — предлагаем ввести данные вручную
    recognizedFood = null;
    st.textContent = 'Не удалось распознать блюдо (нет сети или ошибка API). Введите данные вручную:';
    $('#manual-food').classList.remove('hidden');
  }
}
function addFoodToDiary() {
  if (!recognizedFood) return;
  const player = state.users.find(u => u.id === state.currentUser.id);
  if (!player) return;
  state.foodLogs.unshift({
    id: 'fx-' + Date.now(),
    playerId: player.id,
    date: todayStr(),
    dishName: recognizedFood.dishName,
    calories: recognizedFood.calories,
    protein: recognizedFood.protein,
    fat: recognizedFood.fat,
    carbs: recognizedFood.carbs,
    imageUrl: ''
  });
  recognizedFood = null;
  $('#food-result').classList.add('hidden');
  $('#add-food-btn').classList.add('hidden');
  $('#food-photo').value = '';
  updatePlayerNutrition();
  renderPlayerFoodList();
  renderLeaderboard();
  saveState();
  showPush('PlayFuel', 'Приём пищи добавлен в дневник');
}
function addManualFood() {
  const name = $('#mf-name').value.trim();
  const cal = Number($('#mf-cal').value) || 0;
  if (!name || cal <= 0) return showPush('PlayFuel', 'Укажите название и калории блюда');
  const player = state.users.find(u => u.id === state.currentUser.id);
  if (!player) return;
  state.foodLogs.unshift({
    id: 'fx-' + Date.now(),
    playerId: player.id,
    date: todayStr(),
    dishName: name,
    calories: cal,
    protein: Number($('#mf-protein').value) || 0,
    fat: Number($('#mf-fat').value) || 0,
    carbs: Number($('#mf-carbs').value) || 0,
    imageUrl: ''
  });
  ['mf-name', 'mf-weight', 'mf-cal', 'mf-protein', 'mf-fat', 'mf-carbs'].forEach(id => { $('#' + id).value = ''; });
  $('#manual-food').classList.add('hidden');
  $('#recognition-status').classList.add('hidden');
  $('#food-photo').value = '';
  updatePlayerNutrition();
  renderPlayerFoodList();
  renderLeaderboard();
  saveState();
  showPush('PlayFuel', 'Блюдо добавлено в дневник');
}
function saveVideoUrlFromModal() {
  const url = $('#video-url-input').value.trim();
  if (!url) return showPush('PlayFuel Coach', 'Вставьте ссылку на видео');
  if (!isSafeUrl(url)) return showPush('PlayFuel Coach', 'Разрешены только ссылки http/https');
  const title = $('#video-title').textContent;
  const w = state.workouts.find(x => x.title === title);
  if (!w) return showPush('PlayFuel Coach', 'Тренировка не найдена');
  w.videoUrl = url;
  saveState();
  $('#video-add').classList.add('hidden');
  openVideoModal(w.title, w.videoUrl);
  renderWorkouts();
  renderNextWorkout();
  showPush('PlayFuel Coach', 'Ссылка на видео сохранена');
}
function renderPlayerFoodList() {
  const player = state.users.find(u => u.id === state.currentUser.id);
  const ul = $('#player-food-list');
  if (!ul) return;
  const list = player ? state.foodLogs.filter(f => f.playerId === player.id).slice(0, 8) : [];
  ul.innerHTML = list.length
    ? list.map(f => '<li><div><b>' + escapeHtml(f.dishName) + '</b><br><small>' + escapeHtml(formatDateRu(f.date)) + '</small></div><div>' + f.calories + ' ккал</div></li>').join('')
    : '<li class="empty-state">Пока нет записей</li>';
}

// Activity (шаги считаются реально — через датчик движения, см. toggleLiveSteps)
function renderActivity(activity) {
  $('#steps-val').textContent = activity ? activity.steps : 0;
  $('#burned-val').textContent = activity ? activity.caloriesBurned : 0;
  $('#run-steps').textContent = activity ? activity.steps : 0;
  $('#run-burned').textContent = activity ? activity.caloriesBurned : 0;
}
function resetRun() {
  const player = state.users.find(u => u.id === state.currentUser.id);
  const activity = player ? state.activityLogs.find(a => a.playerId === player.id && a.date === todayStr()) : null;
  renderActivity(activity);
  $('#run-dist').textContent = '0.00';
  $('#run-time').textContent = '00:00';
  $('#run-map').innerHTML = '';
  $('#start-run-btn').classList.remove('hidden');
  $('#stop-run-btn').classList.add('hidden');
}
function startRun() {
  clearRunTimers();
  runRoute = [];
  runStartTime = Date.now();
  $('#start-run-btn').classList.add('hidden');
  $('#stop-run-btn').classList.remove('hidden');
  $('#run-map').innerHTML = '<div class="empty-state">Получаем GPS…</div>';
  runTimer = setInterval(updateRunTimer, 1000);
  if ('geolocation' in navigator) {
    runWatchId = navigator.geolocation.watchPosition(
      (pos) => { runRoute.push({ lat: pos.coords.latitude, lng: pos.coords.longitude }); renderRunMap('run-map', runRoute, true); },
      () => {
        clearRunTimers();
        $('#run-map').innerHTML = '<div class="empty-state">Разрешите доступ к геолокации, чтобы записать пробежку — без разрешения маршрут не сохраняется.</div>';
        $('#start-run-btn').classList.remove('hidden');
        $('#stop-run-btn').classList.add('hidden');
        showPush('PlayFuel', 'Нет доступа к геолокации');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );
  } else {
    clearRunTimers();
    $('#run-map').innerHTML = '<div class="empty-state">Геолокация недоступна на этом устройстве — включите GPS и разрешите доступ в настройках браузера.</div>';
    $('#start-run-btn').classList.remove('hidden');
    $('#stop-run-btn').classList.add('hidden');
  }
}

function updateRunTimer() {
  const diff = Math.floor((Date.now() - runStartTime) / 1000);
  $('#run-time').textContent = String(Math.floor(diff / 60)).padStart(2, '0') + ':' + String(diff % 60).padStart(2, '0');
  $('#run-dist').textContent = (runRoute.length > 1 ? calculateDistance(runRoute) : 0).toFixed(2);
}
function stopRun() {
  clearRunTimers();
  const player = state.users.find(u => u.id === state.currentUser.id);
  if (!player) return;
  let activity = state.activityLogs.find(a => a.playerId === player.id && a.date === todayStr());
  if (!activity) {
    activity = { id: 'ax-' + Date.now(), playerId: player.id, date: todayStr(), steps: 0, caloriesBurned: 0, gpsRoute: [] };
    state.activityLogs.push(activity);
  }
  const distKm = runRoute.length > 1 ? calculateDistance(runRoute) : 0;
  const addedSteps = Math.round(distKm * 1300);
  activity.steps += addedSteps;
  activity.caloriesBurned += Math.round(addedSteps * 0.06);
  activity.gpsRoute = [...runRoute];
  $('#start-run-btn').classList.remove('hidden');
  $('#stop-run-btn').classList.add('hidden');
  renderActivity(activity);
  renderLeaderboard();
  saveState();
  showPush('PlayFuel', 'Пробежка завершена: ' + distKm.toFixed(2) + ' км');
}
function calculateDistance(points) {
  let total = 0; const R = 6371;
  for (let i = 1; i < points.length; i++) {
    const dLat = (points[i].lat - points[i - 1].lat) * Math.PI / 180;
    const dLng = (points[i].lng - points[i - 1].lng) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(points[i - 1].lat * Math.PI / 180) * Math.cos(points[i].lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    total += R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }
  return total;
}
function renderRunMap(containerId, points, live) {
  const container = $('#' + containerId);
  if (!container) return;
  if (!points.length) { container.innerHTML = '<div class="empty-state">Нет маршрута</div>'; return; }
  const pad = 0.0002;
  const lats = points.map(p => p.lat), lngs = points.map(p => p.lng);
  const minLat = Math.min(...lats) - pad, maxLat = Math.max(...lats) + pad;
  const minLng = Math.min(...lngs) - pad, maxLng = Math.max(...lngs) + pad;
  const w = container.clientWidth || 300, h = container.clientHeight || 220;
  const proj = (lat, lng) => ({ x: ((lng - minLng) / (maxLng - minLng)) * w, y: h - ((lat - minLat) / (maxLat - minLat)) * h });
  const pathD = points.map((p, i) => { const { x, y } = proj(p.lat, p.lng); return (i === 0 ? 'M' : 'L') + ' ' + x.toFixed(1) + ' ' + y.toFixed(1); }).join(' ');
  const s = proj(points[0].lat, points[0].lng), e = proj(points[points.length - 1].lat, points[points.length - 1].lng);
  container.innerHTML = '<svg viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none"><rect width="100%" height="100%" fill="rgba(0,0,0,0.3)"/><path d="' + pathD + '" fill="none" stroke="#38bdf8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="' + s.x.toFixed(1) + '" cy="' + s.y.toFixed(1) + '" r="5" fill="#22c55e"/>' + (live ? '' : '<circle cx="' + e.x.toFixed(1) + '" cy="' + e.y.toFixed(1) + '" r="5" fill="#dc2626"/>') + '</svg>';
}

// Next workout
function renderNextWorkout() {
  const w = state.workouts[0];
  const card = $('#next-workout-card');
  if (!card) return;
  if (!w) {
    $('#next-workout-title').textContent = 'Нет тренировок';
    $('#next-workout-meta').textContent = 'Добавьте тренировку в кабинете тренера';
    card.onclick = null;
    return;
  }
  const cat = sportCategories.find(c => c.id === w.sport);
  $('#next-workout-title').textContent = w.title;
  $('#next-workout-meta').textContent = (cat ? cat.name + ' · ' : '') + w.muscleGroup + ' · ' + (w.duration || 0) + ' мин';
  card.onclick = () => openVideoModal(w.title, w.videoUrl);
}

// Leaderboard
function getPlayerScore(player) {
  const today = todayStr();
  const food = state.foodLogs.filter(f => f.playerId === player.id && f.date === today);
  const activity = state.activityLogs.find(a => a.playerId === player.id && a.date === today);
  const eaten = food.reduce((s, f) => s + f.calories, 0);
  const steps = activity ? activity.steps : 0;
  const goal = player.goalCalories || mifflin(player);
  const status = getPlayerStatus(player);
  let score = 0;
  if (status === 'green') score += 100;
  if (status === 'yellow') score += 50;
  score += Math.min(steps / 100, 50);
  score += (player.water || 0) / WATER_GOAL * 30;
  if (eaten >= goal * 0.8 && eaten <= goal * 1.1) score += 40;
  return Math.round(score);
}
function renderLeaderboard() {
  const container = $('#leaderboard-list');
  if (!container || !state.currentUser) return;
  const players = state.users.filter(u => u.role === 'player' && u.teamId === state.currentUser.teamId)
    .map(p => Object.assign({}, p, { score: getPlayerScore(p) }))
    .sort((a, b) => b.score - a.score);
  container.innerHTML = players.length ? players.map((p, i) =>
    '<div class="leaderboard-item"><div class="leaderboard-rank ' + (i === 0 ? 'first' : i === 1 ? 'second' : i === 2 ? 'third' : '') + '">' + (i + 1) + '</div><div class="leaderboard-info"><div class="leaderboard-name">' + escapeHtml(p.name) + '</div><div class="leaderboard-stats">' + escapeHtml(statusText(getPlayerStatus(p))) + ' · ' + (p.water || 0) + ' мл воды</div></div><div class="leaderboard-points">' + p.score + ' pts</div></div>'
  ).join('') : '<div class="empty-state">Нет игроков</div>';
}

// Events (привязаны к активной команде)
function teamEvents() {
  const tid = state.activeTeamId;
  return state.events.filter(e => !e.teamId || e.teamId === tid);
}
function teamWorkouts() {
  const tid = state.activeTeamId;
  return state.workouts.filter(w => !w.teamId || w.teamId === tid);
}
function renderEvents() {
  const container = $('#team-events');
  if (!container) return;
  const sorted = [...teamEvents()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  container.innerHTML = sorted.length ? sorted.map(e =>
    '<div class="event-item"><div class="event-info"><div class="event-title">' + escapeHtml(e.title) + '</div><div class="event-meta">' + escapeHtml(e.date) + ' · ' + escapeHtml(e.time) + ' · ' + escapeHtml(e.type) + '</div></div></div>'
  ).join('') : '<div class="empty-state">Нет событий</div>';
}

// News
function renderHomeNews() {
  const container = $('#home-news-list');
  if (!container) return;
  const filtered = getFilteredNews(newsFilterHome);
  container.innerHTML = filtered.length ? filtered.slice(0, 3).map((n, i) =>
    '<div class="home-news-item" data-idx="' + i + '">' + newsThumbHtml(n, 'home-news-thumb') + '<div class="home-news-content"><div class="home-news-title">' + escapeHtml(n.title) + '</div><div class="home-news-desc">' + escapeHtml(n.description) + '</div><div class="home-news-meta"><span class="home-news-category">' + escapeHtml(n.category || 'Спорт') + '</span><span>' + escapeHtml(n.date || '') + '</span></div></div></div>'
  ).join('') : '<div class="empty-state">Нет новостей</div>';
  bindNewsImages(container);
  container.querySelectorAll('.home-news-item').forEach(el => el.addEventListener('click', () => openArticleModal(filtered[el.dataset.idx])));
}
function renderNewsInto(container, filterValue) {
  if (!container) return;
  const filtered = getFilteredNews(filterValue);
  container.innerHTML = filtered.length ? filtered.map((n, i) =>
    '<div class="news-item" data-idx="' + i + '">' + newsThumbHtml(n, 'news-image') + '<div class="news-content"><div class="news-title">' + escapeHtml(n.title) + '</div><div class="news-desc">' + escapeHtml(n.description) + '</div><div class="news-date">' + escapeHtml((n.category ? n.category + ' · ' : '') + (n.date || '')) + '</div></div></div>'
  ).join('') : '<div class="empty-state">Нет новостей</div>';
  bindNewsImages(container);
  container.querySelectorAll('.news-item').forEach(el => el.addEventListener('click', () => openArticleModal(filtered[el.dataset.idx])));
}
function renderFullNews() {
  // Обновляем только контейнер, соответствующий текущей роли
  const isCoach = state.currentUser && state.currentUser.role === 'coach';
  if (isCoach) renderNewsInto($('#coach-news-list'), coachNewsFilter);
  else renderNewsInto($('#news-list'), newsFilterFull);
}
function openArticleModal(item) {
  if (!item) return;
  $('#article-title').textContent = item.title;
  const src = item.source || (item.link ? domainOf(item.link) : '');
  $('#article-date').textContent = (item.category ? item.category + ' · ' : '') + (item.date || '') + (src ? ' · ' + src : '');
  $('#article-body').textContent = item.description || 'Нет описания.';

  const box = $('#article-image');
  if (box) {
    box.innerHTML = newsThumbHtml(item, 'article-cover');
    box.classList.remove('hidden');
    bindNewsImages(box);
  }

  const linkBtn = $('#article-link');
  const urlBox = $('#article-url');
  if (isSafeUrl(item.link)) {
    linkBtn.classList.remove('hidden');
    linkBtn.textContent = 'Открыть источник' + (src ? ' · ' + src : '') + ' →';
    linkBtn.onclick = () => {
      // В изолированном окружении popup заблокирован — показываем ссылку текстом
      let win = null;
      try { win = window.open(item.link, '_blank', 'noopener'); } catch (e) { win = null; }
      if (!win && urlBox) {
        urlBox.classList.remove('hidden');
        urlBox.textContent = item.link;
      }
    };
  } else {
    linkBtn.classList.add('hidden');
    if (urlBox) { urlBox.classList.add('hidden'); urlBox.textContent = ''; }
  }
  $('#article-modal').classList.remove('hidden');
}
// Сброс картинки/ссылки при закрытии — чтобы следующая новость не мелькала старой картинкой
function resetArticleModal() {
  const box = $('#article-image');
  if (box) { box.innerHTML = ''; box.classList.add('hidden'); }
  const urlBox = $('#article-url');
  if (urlBox) { urlBox.classList.add('hidden'); urlBox.textContent = ''; }
}
function closeArticleModal() {
  $('#article-modal').classList.add('hidden');
  resetArticleModal();
}

// Workouts: catalog of sports + detail page
let activeSportId = null;

function getFilteredWorkouts(sportId) {
  return state.workouts.filter(w => !sportId || w.sport === sportId);
}

function renderWorkouts() {
  if (activeSportId) renderSportDetail();
  else renderSportCatalog();
}

function renderSportCatalog() {
  const grid = $('#sport-grid');
  if (!grid) return;
  const catalog = $('#sport-catalog'), detail = $('#sport-detail');
  if (catalog) catalog.classList.remove('hidden');
  if (detail) detail.classList.add('hidden');
  grid.innerHTML = sportCategories.map(cat => {
    const all = state.workouts.filter(w => w.sport === cat.id);
    const shown = getFilteredWorkouts(cat.id);
    const first = shown[0] || all[0];
    const dim = shown.length === 0 ? ' dim' : '';
    const style = '--g1:' + escapeHtml(cat.g1) + ';--g2:' + escapeHtml(cat.g2);
    const posterInner = cat.poster
      ? '<img src="' + escapeHtml(cat.poster) + '" alt="' + escapeHtml(cat.name) + '" style="width:100%;height:100%;object-fit:cover">'
      : '<span class="sport-emoji">' + cat.icon + '</span>';
    return '<div class="sport-tile' + dim + '" data-sport="' + escapeHtml(cat.id) + '" style="' + style + '">' +
      '<div class="sport-poster pat-' + escapeHtml(cat.pattern) + '">' + posterInner +
        '<span class="sport-count">' + all.length + ' трен.</span>' +
        '<span class="sport-name">' + escapeHtml(cat.name) + '</span>' +
      '</div>' +
      '<div class="sport-preview"><div class="sp-info">' +
        '<div class="sp-title">' + (first ? escapeHtml(first.title) : 'Нет тренировок') + '</div>' +
        '<div class="sp-meta">' + (first ? escapeHtml(first.coach || 'Тренер') + ' · ' + (first.duration || 0) + ' мин' : escapeHtml(cat.tagline)) + '</div>' +
      '</div><button class="sp-play" data-sport="' + escapeHtml(cat.id) + '">▶</button></div>' +
    '</div>';
  }).join('');
  grid.querySelectorAll('.sport-tile').forEach(el => {
    el.addEventListener('click', () => openSport(el.dataset.sport));
  });
}

function openSport(id) {
  if (!sportCategories.find(c => c.id === id)) return;
  activeSportId = id;
  renderSportDetail();
}

function renderSportDetail() {
  const cat = sportCategories.find(c => c.id === activeSportId);
  const catalog = $('#sport-catalog'), detail = $('#sport-detail');
  if (!cat || !detail) { activeSportId = null; renderSportCatalog(); return; }
  if (catalog) catalog.classList.add('hidden');
  detail.classList.remove('hidden');
  const hero = $('#sport-hero');
  const all = state.workouts.filter(w => w.sport === cat.id);
  const style = '--g1:' + escapeHtml(cat.g1) + ';--g2:' + escapeHtml(cat.g2);
  hero.innerHTML = '<div class="sport-poster pat-' + escapeHtml(cat.pattern) + '" style="' + style + '">' +
      (cat.poster ? '<img src="' + escapeHtml(cat.poster) + '" alt="" style="width:100%;height:100%;object-fit:cover">' : '<span class="sport-emoji">' + cat.icon + '</span>') +
    '</div>' +
    '<div class="sport-hero-text"><div class="sport-hero-name">' + escapeHtml(cat.name) + '</div>' +
    '<div class="sport-hero-tag">' + escapeHtml(cat.tagline) + '</div>' +
    '<div class="sport-hero-count">' + all.length + ' тренировок в разделе</div></div>';
  renderDemoFilter(cat, all);

  const list = $('#workouts-list');
  if (!list) return;
  let shown = all;
  if (cat.id === 'match-demos' && demoSportFilter !== 'all') {
    shown = shown.filter(w => w.demoSport === demoSportFilter);
  }
  list.innerHTML = shown.length ? shown.map(w => {
    const demoCat = w.demoSport ? sportCategories.find(c => c.id === w.demoSport) : null;
    return '<div class="workout-item" data-id="' + escapeHtml(w.id) + '"><div class="workout-thumb">▶</div><div class="workout-info"><div class="workout-title">' + escapeHtml(w.title) + '</div><div class="workout-meta">' + (demoCat ? escapeHtml(demoCat.name) + ' · ' : '') + escapeHtml(w.muscleGroup) + ' · ' + (w.duration || 0) + ' мин · ' + escapeHtml(w.coach || 'Тренер') + '</div><div class="workout-desc">' + escapeHtml(w.description || '') + '</div></div></div>';
  }).join('') : '<div class="empty-state">Нет записей по выбранному виду спорта</div>';
  list.querySelectorAll('.workout-item').forEach(el => el.addEventListener('click', () => {
    const w = state.workouts.find(x => x.id === el.dataset.id);
    if (w) openVideoModal(w.title, w.videoUrl);
  }));
}

function renderDemoFilter(cat, all) {
  const box = $('#demo-sport-filter');
  if (!box) return;
  if (cat.id !== 'match-demos') {
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  const ids = [...new Set(all.map(w => w.demoSport).filter(Boolean))];
  box.classList.remove('hidden');
  box.innerHTML = ['all', ...ids].map(id => {
    const label = id === 'all' ? 'Все' : (sportCategories.find(c => c.id === id)?.name || id);
    return '<button class="chip' + (demoSportFilter === id ? ' active' : '') + '" data-demo="' + escapeHtml(id) + '">' + escapeHtml(label) + '</button>';
  }).join('');
  box.querySelectorAll('.chip').forEach(ch => ch.addEventListener('click', () => {
    demoSportFilter = ch.dataset.demo;
    renderSportDetail();
  }));
}

function backToCatalog() {
  activeSportId = null;
  demoSportFilter = 'all';
  renderSportCatalog();
}

function populateCoachSportSelect() {
  const sel = $('#wt-sport');
  if (!sel || sel.options.length) return;
  sel.innerHTML = sportCategories.map(c => '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.name) + '</option>').join('');
}
function openVideoModal(title, url) {
  $('#video-title').textContent = title;
  const frame = $('#video-frame');
  const addBox = $('#video-add');
  if (addBox) addBox.classList.add('hidden');
  if (!url) {
    frame.innerHTML = '<div class="empty-state" style="flex-direction:column"><div style="font-size:42px;margin-bottom:10px">🎬</div><div style="font-weight:700;color:#fff;margin-bottom:6px">' + escapeHtml(title) + '</div><div>Видео ещё не добавлено тренером.</div></div>';
    if (addBox && state.currentUser && state.currentUser.role === 'coach') {
      $('#video-url-input').value = '';
      addBox.classList.remove('hidden');
    }
    $('#video-modal').classList.remove('hidden');
    return;
  }
  const id = extractRutubeId(url);
  const isDirectVideo = isSafeUrl(url) && /\.(mp4|webm|ogg|ogv|mov)(\?|#|$)/i.test(url);
  if (id && isSafeUrl(url)) {
    frame.innerHTML = '<iframe src="https://rutube.ru/play/embed/' + encodeURIComponent(id) + '" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>';
  } else if (isDirectVideo) {
    frame.innerHTML = '<video src="' + escapeHtml(url) + '" controls playsinline preload="metadata" style="width:100%;height:100%;background:#000;border-radius:14px"></video>';
  } else if (isSafeUrl(url)) {
    frame.innerHTML = '<div class="empty-state"><div style="font-size:40px;margin-bottom:10px">▶️</div><div style="font-weight:600;margin-bottom:10px">' + escapeHtml(title) + '</div><a href="' + escapeHtml(url) + '" target="_blank" rel="noopener" style="color:#38bdf8;text-decoration:none;padding:10px 18px;border:1px solid #38bdf8;border-radius:12px;display:inline-block">Открыть видео →</a></div>';
  } else {
    frame.innerHTML = '<div class="empty-state">Некорректная ссылка на видео</div>';
  }
  $('#video-modal').classList.remove('hidden');
}
function closeVideoModal() {
  $('#video-modal').classList.add('hidden');
  $('#video-frame').innerHTML = '';
}

// Tips
function renderTips() {
  const container = $('#tips-list');
  if (!container) return;
  const filtered = tipsCategoryFilter === 'all' ? state.tips : state.tips.filter(t => t.category === tipsCategoryFilter);
  container.innerHTML = filtered.length ? filtered.map(t =>
    '<div class="tip-item"><div class="tip-category">' + escapeHtml(t.category) + '</div><div class="tip-title">' + escapeHtml(t.title) + '</div><div class="tip-content">' + escapeHtml(t.content) + '</div></div>'
  ).join('') : '<div class="empty-state">Нет советов в этой категории</div>';
}

// Chat
function bindChatUi() {
  $$('#player-chat .chat-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      chatMode = tab.dataset.mode;
      $$('#player-chat .chat-tab').forEach(c => c.classList.toggle('active', c.dataset.mode === chatMode));
      renderChat();
      updateFab();
    });
  });
  $('#chat-send').addEventListener('click', sendPlayerMessage);
  $('#chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendPlayerMessage(); });

  $$('#coach-chat .chat-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      coachChatMode = tab.dataset.mode;
      $$('#coach-chat .chat-tab').forEach(c => c.classList.toggle('active', c.dataset.mode === coachChatMode));
      const sel = $('#coach-chat-player');
      if (sel) sel.classList.toggle('hidden', coachChatMode === 'team');
      renderCoachChat();
    });
  });
  const sel = $('#coach-chat-player');
  if (sel) sel.addEventListener('change', (e) => { coachChatPlayerId = e.target.value || null; renderCoachChat(); });
  $('#coach-chat-send').addEventListener('click', sendCoachMessage);
  $('#coach-chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendCoachMessage(); });
}
function getChatMessages(mode, userId, teamId, isCoach, targetPlayerId) {
  return state.messages.filter(m => {
    if (m.teamId !== teamId) return false;
    if (mode === 'team') return m.receiverId === null;
    if (isCoach) return (m.senderId === userId && m.receiverId === targetPlayerId) || (m.senderId === targetPlayerId && m.receiverId === userId);
    const coachId = state.users.find(u => u.role === 'coach' && u.teamId === teamId)?.id;
    return (m.senderId === userId && m.receiverId === coachId) || (m.senderId === coachId && m.receiverId === userId);
  }).sort((a, b) => a.timestamp - b.timestamp);
}
function renderMessageList(container, msgs, myId) {
  if (!container) return;
  container.innerHTML = msgs.length ? msgs.map(m => {
    const isOwn = m.senderId === myId;
    const roleLabel = m.senderRole === 'coach' ? '👨‍🏫 Тренер' : '🏃 Игрок';
    return '<div class="chat-msg ' + (isOwn ? 'own' : '') + '"><div class="chat-msg-meta"><span class="chat-msg-role">' + roleLabel + '</span><span>' + escapeHtml(m.senderName) + '</span><span>' + formatTime(m.timestamp) + '</span></div><div class="chat-msg-bubble">' + escapeHtml(m.text) + '</div></div>';
  }).join('') : '<div class="empty-state">Нет сообщений. Напишите первым!</div>';
  container.scrollTop = container.scrollHeight;
}
function renderChat() {
  const user = state.users.find(u => u.id === state.currentUser.id);
  if (!user) return;
  renderMessageList($('#chat-messages'), getChatMessages(chatMode, user.id, user.teamId, false, null), user.id);
}
function sendPlayerMessage() {
  const input = $('#chat-input');
  const text = input.value.trim();
  if (!text) return;
  const user = state.users.find(u => u.id === state.currentUser.id);
  if (!user) return;
  const coachId = state.users.find(u => u.role === 'coach' && u.teamId === user.teamId)?.id;
  state.messages.push({ id: 'm' + Date.now(), teamId: user.teamId, senderId: user.id, senderRole: 'player', senderName: user.name, receiverId: chatMode === 'team' ? null : coachId, text, timestamp: Date.now() });
  input.value = '';
  renderChat();
  saveState();
}
function renderCoachChat() {
  const user = state.users.find(u => u.id === state.currentUser.id);
  if (!user) return;
  const teamPlayers = state.users.filter(u => u.role === 'player' && u.teamId === user.teamId);
  const sel = $('#coach-chat-player');
  if (sel) {
    sel.innerHTML = teamPlayers.map(p => '<option value="' + escapeHtml(p.id) + '">' + escapeHtml(p.name) + '</option>').join('');
    if (teamPlayers.length && !teamPlayers.find(p => p.id === coachChatPlayerId)) coachChatPlayerId = teamPlayers[0].id;
    if (coachChatPlayerId) sel.value = coachChatPlayerId;
  }
  const targetId = coachChatMode === 'personal' ? (coachChatPlayerId || teamPlayers[0]?.id) : null;
  renderMessageList($('#coach-chat-messages'), getChatMessages(coachChatMode, user.id, user.teamId, true, targetId), user.id);
}
function sendCoachMessage() {
  const input = $('#coach-chat-input');
  const text = input.value.trim();
  if (!text) return;
  const user = state.users.find(u => u.id === state.currentUser.id);
  if (!user) return;
  const targetId = coachChatMode === 'personal' ? (coachChatPlayerId || state.users.find(u => u.role === 'player' && u.teamId === user.teamId)?.id) : null;
  state.messages.push({ id: 'm' + Date.now(), teamId: user.teamId, senderId: user.id, senderRole: 'coach', senderName: user.name, receiverId: targetId, text, timestamp: Date.now() });
  input.value = '';
  renderCoachChat();
  saveState();
}

// Coach
function initCoach() {
  const team = getActiveTeam();
  if (!team) return;
  state.currentUser.teamId = team.id;
  renderTeamManager();
  coachChatMode = 'team';
  $$('#coach-chat .chat-tab').forEach(c => c.classList.toggle('active', c.dataset.mode === 'team'));
  const sel = $('#coach-chat-player');
  if (sel) sel.classList.add('hidden');
  bindCoreUi();
  renderPlayersList();
  renderCoachLeaderboard();
  renderCoachEvents();
  renderCoachChat();
  renderFullNews();
  updateFab();
}
function renderPlayersList() {
  const container = $('#players-list');
  if (!container || !state.currentUser) return;
  const players = state.users.filter(u => u.role === 'player' && u.teamId === state.currentUser.teamId);
  container.innerHTML = players.length ? players.map(p => {
    const status = getPlayerStatus(p);
    const today = todayStr();
    const eaten = state.foodLogs.filter(f => f.playerId === p.id && f.date === today).reduce((s, f) => s + f.calories, 0);
    return '<div class="player-item" data-id="' + escapeHtml(p.id) + '"><div class="player-left"><div class="traffic-light light-' + status + '"></div><div><div class="player-name">' + escapeHtml(p.name) + '</div><div class="player-sub">' + eaten + ' ккал · ' + escapeHtml(statusText(status)) + '</div></div></div><span>›</span></div>';
  }).join('') : '<div class="empty-state">Нет игроков</div>';
  container.querySelectorAll('.player-item').forEach(el => el.addEventListener('click', () => selectPlayer(el.dataset.id)));
}
function renderCoachLeaderboard() {
  const container = $('#coach-leaderboard');
  if (!container || !state.currentUser) return;
  const players = state.users.filter(u => u.role === 'player' && u.teamId === state.currentUser.teamId)
    .map(p => Object.assign({}, p, { score: getPlayerScore(p) }))
    .sort((a, b) => b.score - a.score);
  container.innerHTML = players.length ? players.map((p, i) =>
    '<div class="leaderboard-item"><div class="leaderboard-rank ' + (i === 0 ? 'first' : i === 1 ? 'second' : i === 2 ? 'third' : '') + '">' + (i + 1) + '</div><div class="leaderboard-info"><div class="leaderboard-name">' + escapeHtml(p.name) + '</div><div class="leaderboard-stats">' + escapeHtml(statusText(getPlayerStatus(p))) + ' · ' + (p.water || 0) + ' мл воды</div></div><div class="leaderboard-points">' + p.score + ' pts</div></div>'
  ).join('') : '<div class="empty-state">Нет игроков</div>';
}
function renderCoachEvents() {
  const container = $('#coach-events');
  if (!container) return;
  const sorted = [...teamEvents()].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  container.innerHTML = sorted.length ? sorted.map(e =>
    '<div class="event-item"><div class="event-info"><div class="event-title">' + escapeHtml(e.title) + '</div><div class="event-meta">' + escapeHtml(e.date) + ' · ' + escapeHtml(e.time) + ' · ' + escapeHtml(e.type) + '</div></div><div class="event-actions">' + (e.editable ? '<button class="event-btn edit" data-id="' + escapeHtml(e.id) + '">✏️</button><button class="event-btn delete" data-id="' + escapeHtml(e.id) + '">🗑</button>' : '') + '</div></div>'
  ).join('') : '<div class="empty-state">Нет событий</div>';
  container.querySelectorAll('.event-btn.edit').forEach(btn => btn.addEventListener('click', () => editEvent(btn.dataset.id)));
  container.querySelectorAll('.event-btn.delete').forEach(btn => btn.addEventListener('click', () => deleteEvent(btn.dataset.id)));
}
function addEvent() {
  const title = $('#event-title').value.trim();
  const date = $('#event-date').value;
  const time = $('#event-time').value;
  if (!title || !date || !time) return showPush('PlayFuel Coach', 'Заполните все поля события');
  state.events.push({ id: 'ev-' + Date.now(), teamId: state.activeTeamId, date, time, title, type: 'Тренировка', editable: true });
  $('#event-title').value = ''; $('#event-date').value = ''; $('#event-time').value = '';
  renderCoachEvents(); renderEvents(); saveState();
  showPush('PlayFuel Coach', 'Событие "' + title + '" добавлено');
}
function addWorkout() {
  const title = $('#wt-title').value.trim();
  const muscle = $('#wt-muscle').value.trim();
  const sport = $('#wt-sport').value.trim();
  const url = $('#wt-url').value.trim();
  const desc = $('#wt-desc').value.trim();
  if (!title || !muscle || !sport) return showPush('PlayFuel Coach', 'Заполните название, группу мышц и вид спорта');
  state.workouts.unshift({ id: 'wx-' + Date.now(), teamId: state.activeTeamId, title, muscleGroup: muscle, sport: sport, videoUrl: url, description: desc, coach: state.users.find(u => u.id === state.currentUser.id)?.name || 'Тренер', duration: 15 });
  $('#wt-title').value = ''; $('#wt-muscle').value = ''; $('#wt-sport').value = ''; $('#wt-url').value = ''; $('#wt-desc').value = '';
  renderWorkouts(); renderNextWorkout(); saveState();
  showPush('PlayFuel Coach', 'Тренировка "' + title + '" добавлена');
}
function editEvent(id) {
  const e = state.events.find(x => x.id === id);
  if (!e) return;
  const newTitle = prompt('Новое название события:', e.title); if (newTitle === null) return;
  const newDate = prompt('Новая дата (ГГГГ-ММ-ДД):', e.date); if (newDate === null) return;
  const newTime = prompt('Новое время (ЧЧ:ММ):', e.time); if (newTime === null) return;
  e.title = newTitle.trim() || e.title; e.date = newDate.trim() || e.date; e.time = newTime.trim() || e.time;
  renderCoachEvents(); renderEvents(); saveState();
  showPush('PlayFuel Coach', 'Событие обновлено');
}
function deleteEvent(id) {
  if (!confirm('Удалить событие?')) return;
  state.events = state.events.filter(x => x.id !== id);
  renderCoachEvents(); renderEvents(); saveState();
  showPush('PlayFuel Coach', 'Событие удалено');
}
function selectPlayer(id) {
  state.selectedPlayerId = id;
  const player = state.users.find(u => u.id === id);
  if (!player) return;
  const status = getPlayerStatus(player);
  const today = todayStr();
  const food = state.foodLogs.filter(f => f.playerId === player.id && f.date === today);
  const activity = state.activityLogs.find(a => a.playerId === player.id && a.date === today);
  $('#selected-player-name').textContent = player.name;
  const badge = $('#player-status');
  badge.textContent = statusText(status);
  badge.className = 'status-badge status-' + status;
  $('#sp-cal').textContent = food.reduce((s, f) => s + f.calories, 0);
  $('#sp-steps').textContent = activity ? activity.steps : 0;
  $('#sp-burned').textContent = activity ? activity.caloriesBurned : 0;
  renderNutritionChart(player.id);
  renderActivityChart(player.id);
  renderCoachFoodList(player.id);
  renderCoachMap(player.id);
  switchTab('coach-player');
}
function last7Days() {
  const days = [];
  for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); days.push(d.toISOString().slice(0, 10)); }
  return days;
}
function renderNutritionChart(playerId) {
  const days = last7Days();
  const data = days.map(day => state.foodLogs.filter(f => f.playerId === playerId && f.date === day).reduce((s, f) => s + f.calories, 0));
  const max = Math.max(...data, 500);
  const labels = days.map(d => d.slice(8) + '.' + d.slice(5, 7));
  $('#nutrition-chart').innerHTML = data.map((val, i) => '<div class="bar-wrap"><div class="bar" style="height:' + ((val / max) * 100) + '%"><span class="bar-val">' + val + '</span></div><span class="bar-label">' + labels[i] + '</span></div>').join('');
}
function renderActivityChart(playerId) {
  const days = last7Days();
  const data = days.map(day => { const a = state.activityLogs.find(x => x.playerId === playerId && x.date === day); return a ? a.steps : 0; });
  const max = Math.max(...data, 5000);
  const labels = days.map(d => d.slice(8) + '.' + d.slice(5, 7));
  $('#activity-chart').innerHTML = data.map((val, i) => '<div class="bar-wrap"><div class="bar" style="height:' + ((val / max) * 100) + '%;background:#22c55e"><span class="bar-val">' + val + '</span></div><span class="bar-label">' + labels[i] + '</span></div>').join('');
}
function renderCoachFoodList(playerId) {
  const list = state.foodLogs.filter(f => f.playerId === playerId).slice(0, 6);
  const ul = $('#coach-food-list');
  if (!ul) return;
  ul.innerHTML = list.length ? list.map(f => '<li><div><b>' + escapeHtml(f.dishName) + '</b><br><small>' + escapeHtml(formatDateRu(f.date)) + '</small></div><div>' + f.calories + ' ккал</div></li>').join('') : '<li class="empty-state">Пока нет записей</li>';
}
function renderCoachMap(playerId) {
  const logs = state.activityLogs.filter(a => a.playerId === playerId && a.gpsRoute && a.gpsRoute.length);
  const container = $('#coach-map');
  if (!container) return;
  if (!logs.length) { container.innerHTML = '<div class="empty-state">Нет маршрутов</div>'; return; }
  renderRunMap('coach-map', logs[logs.length - 1].gpsRoute, false);
}

// Push simulation
setInterval(() => {
  if (!state.currentUser || state.currentUser.role !== 'coach') return;
  state.users.filter(u => u.role === 'player' && u.teamId === state.currentUser.teamId).forEach(p => {
    if (getPlayerStatus(p) === 'red') showPush('PlayFuel Coach', p.name + ': критическое отклонение');
  });
}, 30000);
setInterval(() => {
  if (!state.currentUser || state.currentUser.role !== 'player') return;
  const msgs = ['💧 Не забудьте выпить воды!', '🏃 Время для лёгкой разминки', '🥗 Проверьте дневник питания', '🏆 Вы в топе таблицы лидеров!'];
  if (Math.random() > 0.7) showPush('PlayFuel', msgs[Math.floor(Math.random() * msgs.length)]);
}, 45000);

// ===== Auth bindings — immediately on load =====
function syncAuthMode() {
  const isCoach = selectedRole === 'coach';
  const btn = $('#create-team-btn');
  const block = $('#create-team-block');
  if (btn) btn.classList.toggle('hidden', !isCoach);
  if (block) block.classList.toggle('hidden', !isCoach);
}
$$('.role-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    $$('.role-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    selectedRole = btn.dataset.role;
    syncAuthMode();
  });
});

$('#login-btn').addEventListener('click', () => doLogin(false));
$('#create-team-btn').addEventListener('click', () => doLogin(true));
syncAuthMode();

$('#reset-data-btn').addEventListener('click', () => {
  if (!confirm('Сбросить все данные? Профили, команды, дневники и чаты будут удалены.')) return;
  resetState();
  state.currentUser = null;
  state.selectedPlayerId = null;
  clearRunTimers();
  showScreen('auth-screen');
  showPush('PlayFuel', 'Данные сброшены');
});

// ===== Live news startup =====
$$('.news-refresh-btn').forEach(b => b.addEventListener('click', (e) => {
  e.stopPropagation();
  loadLiveNews();
}));
loadLiveNews();
setInterval(loadLiveNews, 6 * 60 * 1000);

// ===== Реальный авто-подсчёт шагов через DeviceMotionEvent =====
let liveStepsOn = false, motionHandler = null, lastStepAt = 0, lastMag = 0;
function stepsStatus(text) {
  const el = $('#live-steps-status');
  if (el) { el.classList.remove('hidden'); el.textContent = text; }
}
async function toggleLiveSteps() {
  if (liveStepsOn) { stopLiveSteps(); return; }
  try {
    if (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') {
      const res = await DeviceMotionEvent.requestPermission();
      if (res !== 'granted') return stepsStatus('Разрешение на датчики не выдано — включите доступ в настройках.');
    }
  } catch (e) {
    return stepsStatus('Датчик движения недоступен на этом устройстве.');
  }
  if (!('DeviceMotionEvent' in window)) return stepsStatus('Акселерометр не поддерживается этим устройством/браузером.');
  liveStepsOn = true;
  lastStepAt = 0; lastMag = 0;
  motionHandler = (ev) => {
    const a = ev.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    const mag = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
    if (lastMag === 0) { lastMag = mag; return; }
    const delta = Math.abs(mag - lastMag);
    lastMag = mag;
    const now = Date.now();
    if (delta > 2.2 && now - lastStepAt > 260) {
      lastStepAt = now;
      addStep();
    }
  };
  window.addEventListener('devicemotion', motionHandler);
  stepsStatus('Подсчёт активен: носите телефон с собой. Нажмите ещё раз, чтобы остановить.');
  $('#live-steps-btn').textContent = '⏸ Остановить подсчёт';
}
function stopLiveSteps() {
  liveStepsOn = false;
  if (motionHandler) window.removeEventListener('devicemotion', motionHandler);
  motionHandler = null;
  const b = $('#live-steps-btn');
  if (b) b.textContent = '📡 Авто-подсчёт шагов';
  stepsStatus('Подсчёт остановлен.');
}
function addStep() {
  const user = state.users.find(u => u.id === state.currentUser.id);
  if (!user || state.currentUser.role !== 'player') return;
  let activity = state.activityLogs.find(a => a.playerId === user.id && a.date === todayStr());
  if (!activity) {
    activity = { id: 'ax-' + Date.now(), playerId: user.id, date: todayStr(), steps: 0, caloriesBurned: 0, gpsRoute: [] };
    state.activityLogs.push(activity);
  }
  activity.steps += 1;
  activity.caloriesBurned = Math.round(activity.steps * 0.045);
  renderActivity(activity);
  renderLeaderboard();
  saveState();
}
