// 個人専属AIタイ語スクール PWA（ビルド工程なし）。画面の文言はすべて i18n/*.json から読む。
import { chunkForTts, cleanForSpeech, splitByScript, targetSegments, toPlayable } from './speech.js';
import { barChart, lessonStats, lineChart, masteryDistribution } from './charts.js';
import { canLive, prepareLive, startLive } from './live.js';
import { milestone, pickIndex, streakDays, timeOfDay } from './cheer.js';
import { mascotSrc, mascotTierSrc, tierOf } from './mascot.js';
import { addDays, review as srsReview } from './srs.js';
import { fileToJpegBase64 } from './image.js';
import { buildReport } from './report.js';
import { levelFor, masteryScore } from './levels.js';
import { W as IG_W, infographicSvg } from './infographic.js';
import { canRecord, closeMic, openMic, recordUtterance } from './recorder.js';
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';

const cfg = window.APP_CONFIG || {};
const root = document.getElementById('app');
let dict = {};
let sb = null;
const S = { profile: null, lesson: null, karteTab: 'overview', authed: false };

/* ---------- 基本ヘルパー ---------- */
const t = (key, vars = {}) =>
  (dict[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const mount = (...nodes) => { root.replaceChildren(...nodes); window.scrollTo(0, 0); };
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 保存できなくても動作は続ける */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* 同上 */ } },
};
const todayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: cfg.TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const monthStart = () => `${todayStr().slice(0, 7)}-01T00:00:00${cfg.TIMEZONE_OFFSET}`;
const dayOf = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: cfg.TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const hourNow = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: cfg.TIMEZONE, hour: '2-digit', hour12: false }).format(new Date())) % 24;
// レベルに合わせて衣装（段階ごとの絵があれば使う。なければ基本の絵）と、輝き・レベル表示を変える
const mdir = (lang) => cfg.MASCOT_DIR?.[lang || S.profile?.target_language || cfg.LEARNING_PAIRS?.[uiLang]] || 'mascot';
function mascotEl(mood, cls = '') {
  const tier = S.lv ? tierOf(S.lv) : 0;
  const wide = mood === 'cheer';                       // 応援（旗）の絵だけ横長（640×512）。縦横比は崩さない
  const img = h('img', { src: tier ? mascotTierSrc(mood, tier, mdir()) : mascotSrc(mood, mdir()), alt: t('home.mascot_name'), width: wide ? 640 : 512, height: 512, decoding: 'async' });
  img.addEventListener('error', () => { const base = mascotSrc(mood, mdir()); if (!img.src.endsWith(base)) { img.src = base; img.removeAttribute('width'); } }, { once: true });
  return h('div', { class: `mascot ${wide ? 'wide ' : ''}${cls}`.trim(), 'data-tier': tier || false }, img, tier && cls !== 'small' ? h('span', { class: 'mascot-lv' }, t('level.lv', { n: S.lv })) : null);
}
const spinner = () => h('p', { class: 'muted center', role: 'status' }, t('common.loading'));

/* ---------- Edge Function 呼び出し ---------- */
async function callFn(name, body) {
  const { data } = await sb.auth.getSession();
  const token = data.session?.access_token;
  if (!token) return { ok: false, status: 401, body: { error: 'unauthorized' } };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 90000);
  try {
    const res = await fetch(`${cfg.SUPABASE_URL}/functions/v1/${name}`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, apikey: cfg.SUPABASE_ANON_KEY },
      body: JSON.stringify(body ?? {}),
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, body: json };
  } catch {
    return { ok: false, status: 0, body: { error: 'network' } };
  } finally { clearTimeout(timer); }
}
const errText = (body) => t(`error.${dict[`error.${body?.error}`] ? body.error : 'unknown'}`) + (body?.detail && typeof body.detail === 'string' ? ` [${body.detail}]` : '');

/* ---------- 共通UI ---------- */
function budgetBanner(b) {
  if (!b || b.level === 'ok') return null;
  return h('div', { class: `banner ${b.level}`, role: 'status' }, t(`budget.${b.level}`));
}
function shell(active, ...content) {
  const tab = (id, label) => h('button', { class: id === active ? 'active' : '', onclick: () => go(id) }, label);
  return [
    h('header', { class: 'top' }, h('img', { class: 'brand-mark', src: 'icons/icon-192.png', alt: '', width: 32, height: 32 }), h('h1', {}, t('app.name'))),
    h('main', {}, ...content),
    h('nav', { class: 'tabs' }, tab('home', t('nav.home')), tab('interpret', t('nav.interpret')), tab('photo', t('nav.photo')), tab('karte', t('nav.karte')), tab('settings', t('nav.settings'))),
  ];
}
const go = (view) => {
  try { S.onLeave?.(); } catch { /* 後始末の失敗は無視 */ }
  S.onLeave = null;
  return ({ home: renderHome, karte: renderKarte, settings: renderSettings, interpret: renderInterpret, photo: renderPhoto }[view] ?? renderHome)();
};
const dots = (n) => h('span', { class: 'dots', 'aria-label': `${n}/5` }, '●'.repeat(n) + '○'.repeat(5 - n));

function readingOf(item) {
  const mode = S.profile?.reading_mode;
  if (mode === 'none') return '';
  return item.readings?.[mode] || item.reading || '';
}

/* ---------- 認証 ---------- */
function renderLogin(message) {
  const email = h('input', { type: 'email', autocomplete: 'username', placeholder: t('auth.email'), required: true });
  const pass = h('input', { type: 'password', autocomplete: 'current-password', placeholder: t('auth.password'), minlength: 8, required: true });
  const msg = h('p', { class: 'error', role: 'alert' }, message || '');
  const run = (kind) => async (e) => {
    e.preventDefault();
    msg.textContent = '';
    const creds = { email: email.value.trim(), password: pass.value };
    const { data, error } = kind === 'signup'
      ? await sb.auth.signUp({ ...creds, options: { emailRedirectTo: location.origin + location.pathname,
        data: { native_language: uiLang, target_language: cfg.LEARNING_PAIRS?.[uiLang], ...(store.get('invite') ? { invite_code: store.get('invite') } : {}) } } })   // 画面の言語＝母語。学ぶ言語はその組み合わせから決まる
      : await sb.auth.signInWithPassword(creds);
    if (error) { msg.textContent = t(kind === 'signup' ? 'auth.signup_error' : 'auth.error'); return; }
    if (kind === 'signup' && !data.session) { msg.textContent = t('auth.confirm_email'); msg.className = 'muted'; return; }
  };
  const langs = Object.entries(cfg.UI_LANGUAGES || {});
  mount(h('main', { class: 'auth' },
    langs.length > 1 && h('div', { class: 'subtabs', role: 'tablist' }, langs.map(([code, name]) =>
      h('button', { type: 'button', role: 'tab', lang: code, 'aria-selected': code === uiLang, class: code === uiLang ? 'active' : '', onclick: async () => { await loadDict(code); renderLogin(); } }, name))),
    mascotEl('happy', 'big'),
    h('h1', {}, t('app.name')),
    h('form', { onsubmit: run('login') }, email, pass, msg,
      h('button', { class: 'primary', type: 'submit' }, t('auth.login')),
      h('button', { type: 'button', onclick: run('signup') }, t('auth.signup'))),
    h('p', { class: 'muted small' }, t('auth.data_note'))));
}

/* ---------- ホーム ---------- */
async function loadProfile() {
  const [{ data }, access] = await Promise.all([sb.from('profiles').select('*').maybeSingle(), sb.from('account_access').select('role,monthly_cap_jpy,allow_ai_voice').maybeSingle()]);
  S.profile = data || { native_language: cfg.UI_LANGUAGE || 'ja', target_language: cfg.LEARNING_PAIRS?.[uiLang] || 'th', reading_mode: 'romanization', monthly_budget_jpy: null, profile_summary: '' };
  const a = access.data;                  // テスターは上限が固定で、高い機能を使えない（実際の制限はサーバー側）
  if (!access.error && a?.role !== 'full') Object.assign(S.profile, { tester: true, ai_voice: !!a?.allow_ai_voice, monthly_budget_jpy: a?.monthly_cap_jpy ?? 100 });
  if (data && data.native_language !== uiLang) await loadDict(data.native_language);   // 画面の言語は、母語に合わせる
  return S.profile;
}

async function loadLevels(lang) {             // 学習言語ごとのレベル定義（取れなければ null：レベル表示だけ出さない）
  S.levels = S.levels || {};
  if (S.levels[lang] === undefined) S.levels[lang] = await fetch(`levels/${lang}.json`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return S.levels[lang];
}
function levelLine(st) { return t('level.line', { n: st.level.lv, name: st.level.name }); }
async function storedLevel(lang) {
  const { data } = await sb.from('learning_state').select('level').eq('language', lang).maybeSingle();
  return data?.level ?? 1;
}
function levelCard(levels, score, storedLv, { link = true } = {}) {
  const st = levelFor(levels, storedLv, score);
  return h('section', { class: 'card level-card' },
    h('div', { class: 'row between' }, h('h2', {}, t('level.title')), h('span', { class: 'chip' }, st.level.stage)),
    h('p', { class: 'level-name' }, h('b', {}, t('level.lv', { n: st.level.lv })), ` ${st.level.name}`),
    h('div', { class: 'meter' }, h('i', { class: 'ok', style: `width:${Math.round(st.progress * 100)}%` })),
    h('p', { class: st.ready ? 'level-ready' : 'muted' }, st.max ? t('level.max') : st.ready ? t('level.ready', { n: st.level.lv + 1 }) : t('level.to_next', { k: st.toNext, n: st.level.lv + 1 })),
    st.ready && h('button', { class: 'primary', onclick: () => renderLevelTest() }, t('level.take_test')),
    h('h3', {}, t('level.goal')), h('p', {}, st.level.can),
    st.level.note && h('p', { class: 'muted small' }, `${t('level.guide')}: ${st.level.note}`),
    h('p', { class: 'muted small' }, t('level.score', { n: Math.floor(score) })),
    link && h('button', { class: 'ghost', onclick: () => { S.karteTab = 'levels'; go('karte'); } }, t('level.all')));
}

async function renderHome() {
  mount(...shell('home', spinner()));
  const p = await loadProfile();
  const lang = p.target_language;
  const today = todayStr();
  const cnt = (table, build) => build(sb.from(table).select('id', { count: 'exact', head: true }).eq('language', lang));
  const [ls, due1, due2, due3, mis, active, listening, used, recent, days, vmast, levels] = await Promise.all([
    sb.from('learning_state').select('*').eq('language', lang).maybeSingle(),
    cnt('vocabulary', (q) => q.lte('next_review_date', today)),
    cnt('grammar', (q) => q.lte('next_review_date', today)),
    cnt('letters', (q) => q.lte('next_review_date', today)),
    cnt('mistakes', (q) => q.in('retest_result', ['pending', 'wrong'])),
    sb.from('lessons').select('id').eq('status', 'active').is('context->>mode', null).order('started_at', { ascending: false }).limit(1).maybeSingle(),
    sb.from('lessons').select('id').eq('status', 'active').eq('language', lang).eq('context->>mode', 'listen').order('started_at', { ascending: false }).limit(1).maybeSingle(),
    sb.rpc('usage_since', { p_since: monthStart() }),
    sb.from('lessons').select('id,started_at,status,turn_count,summary,mode:context->>mode').eq('language', lang).order('started_at', { ascending: false }).limit(5),
    sb.from('lessons').select('started_at').eq('language', lang).gte('started_at', new Date(Date.now() - 120 * 86400000).toISOString()).order('started_at', { ascending: false }).limit(300),
    sb.from('vocabulary').select('mastery').eq('language', lang).limit(5000),
    loadLevels(lang),
  ]);
  const lvStored = ls.data?.level ?? 1;
  if (levels) S.lv = levelFor(levels, lvStored, masteryScore(vmast.data || [])).level.lv;
  const limit = p.monthly_budget_jpy ?? cfg.MONTHLY_BUDGET_JPY_DEFAULT;
  const usedJpy = Number(used.data ?? 0);
  const ratio = limit > 0 ? usedJpy / limit : 1;
  const level = ratio >= 1 ? 'exceeded' : ratio >= 0.9 ? 'warn90' : ratio >= 0.7 ? 'warn70' : 'ok';
  const pending = store.get('pending_end');
  const pendingListen = store.get('pending_listen');
  const stat = (n, label) => h('div', { class: 'stat' }, h('b', {}, n ?? 0), h('span', {}, label));

  const startBtn = h('button', { class: 'primary big', disabled: level === 'exceeded' && !active.data,
    onclick: () => (active.data ? resumeLesson(active.data.id) : startLesson()) },
    active.data ? t('home.resume') : t('home.start'));

  const fmtDay = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric', weekday: 'short' });
  const recentCard = h('section', { class: 'card' },
    h('div', { class: 'row between' }, h('h2', {}, t('home.recent')),
      h('button', { class: 'ghost', onclick: () => { S.karteTab = 'lessons'; go('karte'); } }, t('home.recent_all'))),
    (recent.data || []).length ? recent.data.map((l) => h('div', { class: 'item' },
      h('div', { class: 'row between' }, h('b', {}, fmtDay(l.started_at)), h('span', { class: 'chip' }, l.mode === 'listen' ? t('listen.chip') : t('home.recent_turns', { n: l.turn_count }))),
      l.summary && h('div', { class: 'muted recent-summary' }, l.summary))) : h('p', { class: 'muted' }, t('home.recent_none')));
  const lessonDays = (days.data || []).map((x) => dayOf(x.started_at));
  const streak = streakDays(lessonDays, today);
  const doneToday = lessonDays.includes(today);
  const everLessons = (ls.data?.lesson_count ?? 0) > 0 || lessonDays.length > 0;
  const away = everLessons && !doneToday && streak === 0;                   // 昨日も今日も授業なし
  const cheerLine = !everLessons ? t('cheer.first')
    : away ? t('cheer.welcome_back')
    : milestone(streak) ? t('cheer.milestone', { n: streak })
    : doneToday ? t('cheer.today_done')
    : t(`cheer.daily.${pickIndex(today, 10) + 1}`);
  const startCard = h('section', { class: 'hero' },
    h('div', { class: 'hero-top' },
      mascotEl(doneToday ? 'joy' : away ? 'rest' : 'happy'),
      h('div', {},
        h('p', { class: 'hero-th', lang: p.target_language }, t('home.greeting_target')),
        h('p', { class: 'hero-lead' }, t(`cheer.hello.${timeOfDay(hourNow())}`)))),
    h('p', { class: 'hero-cheer' }, cheerLine),
    streak > 0 && h('p', { class: 'streak' }, `🔥 ${t('cheer.streak', { n: streak })}`),
    startBtn,
    h('button', { class: 'ghost-on-brand', disabled: level === 'exceeded' && !listening.data, onclick: () => startListen(listening.data?.id) },
      `🎧 ${t(listening.data ? 'listen.resume' : 'listen.start')}`),
    h('button', { class: 'ghost-on-brand', onclick: () => { S.karteTab = 'cards'; go('karte'); } }, due1.count ? t('home.cards_due', { n: due1.count }) : t('home.cards')));
  mount(...shell('home',
    pending && h('div', { class: 'banner warn90', role: 'alert' },
      h('b', {}, t('home.pending_title')), h('p', {}, t('home.pending_body')),
      h('button', { onclick: () => endLesson(pending.lesson_id) }, t('common.retry'))),
    pendingListen && h('div', { class: 'banner warn90', role: 'alert' },
      h('b', {}, t('home.pending_title')), h('p', {}, t('home.pending_body')),
      h('button', { onclick: () => saveListen(pendingListen) }, t('common.retry'))),
    budgetBanner({ level }),
    h('div', { class: 'home-grid' },
      h('div', { class: 'home-main' }, startCard,
        h('section', { class: 'card' }, h('h2', {}, t('home.next_plan')),
          h('p', { class: 'pre' }, ls.data?.next_plan || t('home.no_plan'))),
        recentCard),
      h('div', { class: 'home-side' },
        levels && levelCard(levels, masteryScore(vmast.data || []), lvStored),
        h('div', { class: 'stats' },
          stat(ls.data?.lesson_count, t('home.stat.lessons')),
          stat((due1.count ?? 0) + (due2.count ?? 0) + (due3.count ?? 0), t('home.stat.due')),
          stat(mis.count, t('home.stat.mistakes'))),
        h('section', { class: 'card' }, h('h2', {}, t('budget.title')),
          h('div', { class: 'meter' }, h('i', { class: level, style: `width:${Math.min(100, Math.round(ratio * 100))}%` })),
          h('p', { class: 'muted' }, t('budget.used', { used: Math.round(usedJpy), limit })))))));
}

/* ---------- 授業 ---------- */
function bubble(role, text) {
  const play = role === 'model' && 'speechSynthesis' in window
    ? h('button', { class: 'ghost play', type: 'button', 'aria-label': t('voice.play'), onclick: () => speak(text) }, '🔊') : null;
  return h('div', { class: `msg ${role}` }, h('div', { class: 'bubble pre' }, text), play);
}

/* ---------- 音声（ブラウザ標準。追加費用なし） ---------- */
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const V = {
  rec: null, listening: false, speakTarget: false, langManual: false,   // 既定は母語で聞き取る
  autoRead: store.get('v_autoread') ?? true, hands: store.get('v_hands') ?? false,
  cloud: store.get('v_cloud') ?? false,   // 既定は端末の声（即時）。AIの声は生成に数秒かかる warnedFallback: false,
  cloudListen: store.get('v_cloudlisten') ?? true, cloudRec: null,
};
const player = new Audio();
player.setAttribute('playsinline', '');
const ttsCache = new Map();   // 同じ文の再生で費用を二重に払わない
let speakToken = 0;           // 読み上げの中断・取り違え防止
const hasAiVoice = () => !S.profile?.tester || S.profile.ai_voice;
const speechCfg = () => cfg.SPEECH?.[S.profile?.target_language] || { lang: 'en-US', script: '[A-Za-z]', rate: 1 };
const nativeSpeech = () => cfg.SPEECH?.[S.profile?.native_language] || { lang: 'en-US', rate: 1 };
const voiceFor = (lang) => {
  const vs = window.speechSynthesis?.getVoices?.() || [];
  const base = lang.split('-')[0];
  const cands = vs.filter((v) => v.lang.replace('_', '-') === lang || v.lang.replace('_', '-').startsWith(base));
  // 高品質の声（Premium / Enhanced / Siri / 拡張）を優先し、ネットワーク音声より端末内の声を選ぶ
  const score = (v) => (/premium|enhanced|siri|\u62e1\u5f35|\u30d7\u30ec\u30df\u30a2\u30e0/i.test(v.name) ? 4 : 0) + (v.localService ? 1 : 0) + (v.lang.replace('_', '-') === lang ? 1 : 0);
  return cands.sort((a, b) => score(b) - score(a))[0];
};
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
function unlockSpeech() {   // iOS はユーザー操作の中で最初の音声再生を行う必要がある
  try { if ('speechSynthesis' in window) window.speechSynthesis.speak(new SpeechSynthesisUtterance('')); } catch { /* 未対応でも続行 */ }
  try { player.src = SILENT_WAV; player.play().catch(() => {}); } catch { /* 未対応でも続行 */ }
}
function stopSpeaking() {
  speakToken += 1;
  try { window.speechSynthesis?.cancel(); } catch { /* 未対応 */ }
  try { player.pause(); player.dispatchEvent(new Event('ended')); } catch { /* 停止済み */ }
}

// 高品質の声（Gemini TTS。サーバー経由・費用は月額上限に含まれる）
function cloudAudioUrl(text) {          // 生成中の同じ文を二重に頼まないよう、Promise を保持する
  if (!ttsCache.has(text)) ttsCache.set(text, fetchAudioUrl(text).catch((e) => { ttsCache.delete(text); throw e; }));
  return ttsCache.get(text);
}
async function fetchAudioUrl(text) {
  const r = await callFn('lesson-speak', { text });
  if (!r.ok || !r.body?.audio) throw new Error(r.body?.error || 'tts_failed');
  const { bytes, type } = toPlayable(r.body.audio, r.body.mime);
  return URL.createObjectURL(new Blob([bytes], { type }));
}
function playUrl(url) {
  return new Promise((resolve, reject) => {
    const done = () => { player.removeEventListener('ended', done); player.removeEventListener('error', fail); resolve(); };
    const fail = () => { player.removeEventListener('ended', done); player.removeEventListener('error', fail); reject(new Error('play_failed')); };
    player.addEventListener('ended', done); player.addEventListener('error', fail);
    player.src = url;
    player.play().catch(fail);
  });
}

// 端末の声（ブラウザ標準。無料）
function browserSpeak(text, onDone, slow = 1) {
  if (!('speechSynthesis' in window)) { onDone?.(); return false; }
  const parts = splitByScript(text, speechCfg(), nativeSpeech().lang);
  if (!parts.length) { onDone?.(); return true; }
  parts.forEach((p, i) => {
    const u = new SpeechSynthesisUtterance(p.text);
    u.lang = p.lang;
    const voice = voiceFor(p.lang); if (voice) u.voice = voice;
    u.rate = (p.lang === speechCfg().lang ? speechCfg().rate : nativeSpeech().rate) * slow;
    if (i === parts.length - 1) { u.onend = () => onDone?.(); u.onerror = () => onDone?.(); }
    window.speechSynthesis.speak(u);
  });
  return true;
}

async function speak(text, onDone, { cloud = false, slow = false } = {}) {
  stopSpeaking();
  const my = speakToken;
  const clean = cleanForSpeech(text).slice(0, 500);
  if ((V.cloud || cloud) && clean && hasAiVoice()) {
    // 文ごとに分け、音声を並列で作りながら先頭から順に再生する（最初の音が出るまでを短くする）
    const chunks = chunkForTts(clean);
    const urls = chunks.map((c) => cloudAudioUrl(c).catch(() => null));
    for (let i = 0; i < chunks.length; i++) {
      const url = await urls[i];
      if (my !== speakToken) return true;       // 途中で止められた
      try {
        if (!url) throw new Error('tts_failed');
        player.defaultPlaybackRate = slow ? 0.75 : 1;       // 「ゆっくり」は同じ音声を遅く再生（追加費用なし）
        await playUrl(url);
      } catch {
        if (my !== speakToken) return true;
        if (!V.warnedFallback) {                // 予算上限・混雑・通信失敗など: 残りは端末の声に戻す（初回だけ知らせる）
          V.warnedFallback = true;
          const e = document.querySelector('.composer .error'); if (e) e.textContent = t('voice.cloud_fallback');
        }
        return browserSpeak(chunks.slice(i).join(' '), onDone, slow ? 0.7 : 1);
      }
    }
    if (my === speakToken) onDone?.();
    return true;
  }
  return browserSpeak(text, onDone, slow ? 0.7 : 1);
}

/* ---------- 聞くモード（声を出せない場所向け：聞いて選ぶ） ---------- */
async function startListen(id) {
  unlockSpeech();
  S.onLeave = stopSpeaking;
  mount(...shell('home', h('p', { class: 'center', role: 'status' }, t('listen.preparing'))));
  const r = await callFn('listen-start', id ? { lesson_id: id } : {});
  if (!r.ok) { await renderHome(); showNotice(r.body?.error === 'budget_exceeded' ? t('budget.exceeded') : errText(r.body)); return; }
  const { lesson_id: lessonId, questions, topic } = r.body;
  const saved = store.get(`listen:${lessonId}`);
  renderListen({ lessonId, topic, questions, answers: Array.isArray(saved) ? saved.slice(0, questions.length) : [] });
}

// 答えは端末にも残す（中断しても続きから。保存に成功したら消す）
function renderListen(L) {
  const i = Math.min(L.current ?? L.answers.length, L.questions.length - 1);
  L.current = i;
  const q = L.questions[i];
  const picked = L.answers[i];
  const done = picked !== undefined;
  const lang = S.profile.target_language;
  const play = (slow) => speak(q.audio, undefined, { cloud: true, slow });     // 聞き取りはAIの声（失敗・上限時は端末の声）
  const next = L.questions[i + 1];
  if (next && hasAiVoice()) chunkForTts(cleanForSpeech(next.audio)).forEach((c) => cloudAudioUrl(c).catch(() => {}));   // 次の1問だけ先に用意
  const last = i === L.questions.length - 1;
  mount(...shell('home',
    h('p', { class: 'muted center', role: 'status' }, `${L.topic} · ${t('cards.progress', { n: i + 1, max: L.questions.length })}`),
    h('section', { class: 'card center' },
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'primary', onclick: () => play(false) }, `🔊 ${t('listen.play')}`),
        h('button', { type: 'button', onclick: () => play(true) }, `🐢 ${t('listen.slow')}`)),
      hasAiVoice() && h('p', { class: 'muted small' }, t('listen.voice_note')),
      done ? [h('p', { class: 'flash-term', lang }, q.audio), S.profile.reading_mode !== 'none' && q.reading && h('p', { class: 'muted', lang }, q.reading), h('p', {}, q.translation)]
        : h('p', { class: 'muted small' }, t('listen.hidden'))),
    h('section', { class: 'card' }, h('p', {}, h('b', {}, q.question)),
      q.choices.map((c, ci) => h('button', { type: 'button', class: `option${done && ci === q.answer_index ? ' right' : ''}${done && ci === picked && ci !== q.answer_index ? ' wrong' : ''}`,
        disabled: done, onclick: () => { L.answers[i] = ci; store.set(`listen:${L.lessonId}`, L.answers); renderListen(L); } },
        `${done && ci === q.answer_index ? '✓ ' : done && ci === picked ? '✗ ' : ''}${c}`))),
    done && h('section', { class: 'card', role: 'status' }, h('b', {}, t(picked === q.answer_index ? 'listen.correct' : 'listen.wrong')),
      h('p', {}, q.explanation), h('p', { class: 'muted' }, `${q.term}（${q.term_reading}） ${q.term_meaning}`)),
    done && h('button', { class: 'primary big', onclick: () => {
      stopSpeaking();
      if (last) { saveListen({ lesson_id: L.lessonId, answers: L.answers }); return; }
      L.current = i + 1; renderListen(L); if (L.answers[i + 1] === undefined) speak(L.questions[i + 1].audio, undefined, { cloud: true });
    } }, t(last ? 'listen.finish' : 'listen.next')),
    h('button', { class: 'ghost', onclick: () => { stopSpeaking(); renderHome(); } }, t('listen.pause'))));
  if (i === 0 && !done) play(false);
}

async function saveListen(payload) {
  stopSpeaking();
  store.set('pending_listen', payload);                 // 保存に成功するまで端末にも保持
  mount(...shell('home', h('p', { class: 'center', role: 'status' }, t('lesson.saving'))));
  const r = await callFn('listen-submit', payload);
  if (!r.ok) {
    mount(...shell('home', h('section', { class: 'card' }, h('h2', {}, t('lesson.save_failed_title')), h('p', { class: 'error', role: 'alert' }, errText(r.body)),
      h('button', { class: 'primary', onclick: () => saveListen(payload) }, t('common.retry')),
      h('button', { class: 'ghost', onclick: () => renderHome() }, t('common.back')))));
    return;
  }
  store.del('pending_listen'); store.del(`listen:${payload.lesson_id}`);
  if (r.body.status === 'already_ended') { await renderHome(); return; }
  mount(...shell('home',
    h('section', { class: 'hero cheer-card' }, mascotEl('cheer', 'big'),
      h('h2', {}, t('listen.score', { c: r.body.correct, t: r.body.total })),
      h('p', { class: 'hero-sub' }, t('listen.saved'))),
    h('button', { class: 'primary', onclick: () => renderHome() }, t('lesson.result.home'))));
}

async function startLesson() {
  unlockSpeech();
  mount(...shell('home', spinner()));
  const r = await callFn('lesson-start', {});
  if (!r.ok) { await renderHome(); showNotice(r.body?.error === 'budget_exceeded' ? t('budget.exceeded') : errText(r.body)); return; }
  S.lesson = { id: r.body.lesson_id, messages: [{ role: 'model', text: r.body.message }], turns: 0, budget: r.body.budget };
  renderLesson();
}

async function resumeLesson(id) {
  unlockSpeech();
  mount(...shell('home', spinner()));
  const { data } = await sb.from('lessons').select('id,transcript,turn_count').eq('id', id).maybeSingle();
  if (!data) { await renderHome(); return; }
  S.lesson = { id, messages: (data.transcript || []).filter((m) => m.text).map((m) => ({ role: m.role, text: m.text })), turns: data.turn_count, budget: null };
  renderLesson();
}

function showNotice(text) {
  const n = h('div', { class: 'banner warn90', role: 'alert' }, text);
  const main = root.querySelector('main');
  if (main) main.prepend(n);
}

function renderLesson() {
  const L = S.lesson;
  const log = h('div', { class: 'chat', 'aria-live': 'polite' }, L.messages.map((m) => bubble(m.role, m.text)));
  const input = h('textarea', { rows: 2, placeholder: t('lesson.input'), enterkeyhint: 'send', autocomplete: 'off' });
  const draftKey = `draft:${L.id}`;
  input.value = store.get(draftKey) || '';
  input.addEventListener('input', () => store.set(draftKey, input.value));
  const err = h('p', { class: 'error', role: 'alert' });
  const sendBtn = h('button', { class: 'primary', type: 'submit' }, t('lesson.send'));
  const status = h('span', { class: 'muted' }, t('lesson.turns', { n: L.turns, max: cfg.MAX_TURNS_PER_LESSON }));

  const scroll = () => window.scrollTo(0, document.body.scrollHeight);
  const form = h('form', { class: 'composer' });
  const micBtn = h('button', { type: 'button', class: 'mic' }, t('voice.mic'));
  const langBtn = h('button', { type: 'button', class: 'chip-btn' });
  const showLang = () => { langBtn.textContent = `${t('voice.speak_lang')}: ${t(`lang.${V.speakTarget ? S.profile.target_language : S.profile.native_language}`)}`; };
  const toggle = (key, store_key, label) => {
    const b = h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(V[key]) }, label);
    b.addEventListener('click', () => { V[key] = !V[key]; store.set(store_key, V[key]); b.setAttribute('aria-pressed', String(V[key])); if (!V[key]) stopSpeaking(); if (key === 'hands' && V.hands) V.autoRead = true; langBtn.hidden = V.cloudListen && canRecord(); });
    return b;
  };
  const recLang = () => (V.speakTarget ? speechCfg().lang : nativeSpeech().lang);
  function stopListening() { try { V.rec?.abort(); } catch { /* 既に停止 */ } try { V.cloudRec?.cancel(); } catch { /* 停止済み */ } V.cloudRec = null; V.listening = false; micBtn.textContent = t('voice.mic'); micBtn.classList.remove('on'); }
  let retries = 0;
  function startBrowserListening() {
    if (!SR) { err.textContent = t('voice.unsupported'); return; }
    if (V.listening) return;
    stopSpeaking(); err.textContent = '';
    const r = new SR(); V.rec = r;
    r.lang = recLang(); r.interimResults = true; r.continuous = true;   // 息継ぎで途中終了しない
    let lastText = '', silenceTimer = null, restart = false;
    const SILENCE_MS = 1200;                                           // 話し終えてからの無音で確定
    r.onresult = (ev) => {
      let txt = ''; for (const res of ev.results) txt += res[0].transcript;
      lastText = txt; retries = 0;
      input.value = txt; store.set(draftKey, txt);
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => { try { r.stop(); } catch { /* 停止済み */ } }, SILENCE_MS);
    };
    r.onerror = (ev) => {
      if (ev.error === 'no-speech' && V.hands && retries < 3) { restart = true; retries += 1; return; }   // 会話モードでは聞き直す
      err.textContent = ev.error === 'not-allowed' || ev.error === 'service-not-allowed' ? t('voice.denied')
        : ev.error === 'no-speech' ? t('voice.nospeech') : ev.error === 'aborted' ? '' : t('voice.error');
      if (ev.error !== 'no-speech') V.hands = false;
    };
    r.onend = () => {
      clearTimeout(silenceTimer); stopListening();
      if (restart && !lastText.trim()) { setTimeout(startListening, 300); return; }
      if (lastText.trim() && V.hands) form.requestSubmit();
    };
    try { r.start(); V.listening = true; micBtn.textContent = t('voice.stop'); micBtn.classList.add('on'); err.textContent = t('voice.listening'); }
    catch { err.textContent = t('voice.error'); }
  }
  // AIの聞き取り: 録音 → サーバーで文字起こし（日本語・学習言語を自動判別）。失敗・上限時は端末の聞き取りへ戻す
  async function startCloudListening() {
    if (V.listening) return;
    stopSpeaking(); err.textContent = '';
    try { await openMic(); } catch { err.textContent = t('voice.mic_denied_stream'); return; }
    V.listening = true; micBtn.textContent = t('voice.stop'); micBtn.classList.add('on'); err.textContent = t('voice.listening');
    const rec = recordUtterance(); V.cloudRec = rec;
    const got = await rec.promise;
    if (V.cloudRec !== rec) return;                       // 手動で止められた
    V.cloudRec = null; stopListening();
    const again = () => { if (V.hands && retries < 3) { retries += 1; setTimeout(startListening, 300); return true; } return false; };
    if (!got) { if (!again()) err.textContent = t('voice.nospeech'); return; }
    err.textContent = t('voice.transcribing');
    const r = await callFn('lesson-listen', { audio: got.audio, mime: 'audio/wav' });
    if (!r.ok) {                                            // 予算上限・混雑・通信失敗: 端末の聞き取りに切り替える
      if (r.body?.error === 'budget_exceeded') V.cloudListen = false;
      err.textContent = t('voice.listen_fallback');
      return startBrowserListening();
    }
    const text = (r.body.text || '').trim();
    if (!text) { err.textContent = ''; if (!again()) err.textContent = t('voice.nospeech'); return; }
    retries = 0; err.textContent = '';
    input.value = text; store.set(draftKey, text);
    if (V.hands) form.requestSubmit();
  }
  function startListening() { return V.cloudListen && canRecord() ? startCloudListening() : startBrowserListening(); }
  micBtn.addEventListener('click', () => { unlockSpeech(); V.listening ? stopListening() : startListening(); });
  langBtn.addEventListener('click', () => { V.speakTarget = !V.speakTarget; V.langManual = true; showLang(); if (V.listening) { stopListening(); startListening(); } });
  showLang();
  langBtn.hidden = V.cloudListen && canRecord();     // AIの聞き取りは言語を自動判別するので、切替ボタンは不要
  const replyDone = () => { if (V.hands) startListening(); };
  // 先生が学習言語での返答を求めたときだけ、聞き取りを学習言語に切り替える（手動で切り替えたら手動を優先）
  const pickLang = (text) => {
    if (V.langManual) return;
    const name = t(`lang.${S.profile.target_language}`).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    V.speakTarget = new RegExp(t('voice.target_cue', { lang: name })).test(text);
    showLang();
  };
  const readReply = (text) => {
    pickLang(text);
    if (V.autoRead) speak(text, replyDone); else replyDone(); };
  async function send(e) {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || sendBtn.disabled) return;
    stopListening(); unlockSpeech();
    err.textContent = '';
    sendBtn.disabled = true;
    const mine = bubble('user', text);
    const wait = bubble('model', t('lesson.thinking'));
    log.append(mine, wait); scroll();
    const r = await callFn('lesson-chat', { lesson_id: L.id, message: text });
    wait.remove();
    sendBtn.disabled = false;
    if (!r.ok) {
      mine.remove();                       // 送れなかった発話は入力欄に残す（消さない）
      err.textContent = r.body?.error === 'turn_limit_reached' ? t('lesson.turn_limit') : errText(r.body);
      V.hands = false;                      // エラー時は自動ループを止める（会話モードを手動で入れ直す）
      return;
    }
    input.value = ''; store.del(draftKey);
    L.messages.push({ role: 'user', text }, { role: 'model', text: r.body.message });
    L.turns = r.body.turn_count; L.budget = r.body.budget;
    status.textContent = t('lesson.turns', { n: L.turns, max: r.body.turn_limit });
    log.append(bubble('model', r.body.message));
    readReply(r.body.message);
    const b = budgetBanner(r.body.budget);
    banner.replaceChildren(...(b ? [b] : []));
    scroll();
  }
  // ---------- リアルタイム音声会話（Gemini Live） ----------
  const liveBtn = h('button', { type: 'button', class: 'primary live-btn' }, t('live.start'));
  const liveStatus = h('p', { class: 'muted live-status', role: 'status' });
  const meter = h('span', { class: 'mic-meter', 'aria-label': t('live.mic_level') });
  const bargeBtn = h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(!!store.get('v_barge')) }, t('live.barge'));
  bargeBtn.addEventListener('click', () => { const v = !store.get('v_barge'); store.set('v_barge', v); bargeBtn.setAttribute('aria-pressed', String(v)); });
  let live = null, pendingLog = [], logging = false, lastLag = '';
  let liveUserBubble = null, liveModelBubble = null;
  const bubbleText = (b) => b.querySelector('.bubble');
  const ensureBubble = (role, text) => {
    const cur = role === 'user' ? liveUserBubble : liveModelBubble;
    if (cur) { bubbleText(cur).textContent = text; return; }
    const b = bubble(role, text); log.append(b);
    if (role === 'user') liveUserBubble = b; else liveModelBubble = b;
    scroll();
  };
  // 先生（Live）の声は学習言語の発音が不自然なため、返事の中の学習言語の語句を、端末の標準の声でお手本として再生する
  const speakExample = (seg, done) => {
    // iPhoneは、マイクを開いている間、読み上げの「終わった」合図が来ないことがある。時間切れでも必ず先へ進む
    let finished = false;
    const finish = () => { if (finished) return; finished = true; clearTimeout(guard); done?.(); };
    const guard = setTimeout(finish, Math.min(9000, 2500 + seg.length * 220));
    if (!('speechSynthesis' in window)) { finish(); return; }
    try {
      window.speechSynthesis.cancel(); window.speechSynthesis.resume?.();
      const u = new SpeechSynthesisUtterance(seg); const sp = speechCfg();
      u.lang = sp.lang; const v = voiceFor(sp.lang); if (v) u.voice = v; u.rate = sp.rate;
      u.onend = u.onerror = finish;
      window.speechSynthesis.speak(u);
    } catch { finish(); }
  };
  // お手本の音声を取得（標準のタイ語音声。先に取りに行き、先生の声が終わるまでに用意する）
  const exampleBytes = (seg) => cloudAudioUrl(seg).then((u) => fetch(u)).then((r) => r.arrayBuffer()).catch(() => null);
  const playExample = async (seg, job) => {
    const buf = await (job || exampleBytes(seg));
    if (buf && live) { try { await live.playBuffer(buf); return; } catch { /* 端末の声に切り替え */ } }
    await new Promise((res) => speakExample(seg, res));
  };
  function playExamples(segs) {
    if (!live || !segs.length) return;
    live.mute(true);
    const jobs = segs.map((seg) => exampleBytes(seg));
    const unmute = () => live?.mute(false);
    live.whenIdle(async () => {
      for (let i = 0; i < segs.length && live; i++) { await playExample(segs[i], jobs[i]); await new Promise((r) => setTimeout(r, 250)); }
      unmute();
    });
    setTimeout(unmute, 30000);          // 何があっても30秒後にはマイクを戻す
  }
  function exampleChips(bubbleEl, segs) {
    if (!bubbleEl || !segs.length) return;
    (bubbleEl.querySelector('.bubble') || bubbleEl).append(h('div', { class: 'examples' }, h('span', { class: 'muted' }, t('live.example')),
      segs.map((seg) => h('button', { type: 'button', class: 'chip-btn', onclick: () => { stopSpeaking(); playExample(seg); } }, `🔊 ${seg}`))));
  }
  async function flushLiveLog() {                       // 保存に失敗した分は残し、次の機会に再送する
    if (logging || !pendingLog.length) return;
    logging = true;
    const batch = pendingLog.slice(0, 6);
    const r = await callFn('lesson-live-log', { lesson_id: L.id, turns: batch.map((x) => ({ user: x.user, model: x.model })),
      input_tokens: batch.reduce((a, x) => a + x.input, 0), output_tokens: batch.reduce((a, x) => a + x.output, 0) });
    logging = false;
    if (r.ok) {
      pendingLog = pendingLog.slice(batch.length); err.textContent = '';
      L.turns = r.body.turn_count; L.budget = r.body.budget;
      status.textContent = t('lesson.turns', { n: L.turns, max: r.body.turn_limit });
      const b = budgetBanner(r.body.budget); banner.replaceChildren(...(b ? [b] : []));
      if (pendingLog.length) flushLiveLog();
    } else if (r.body?.error === 'lesson_not_active') { pendingLog = []; }
    else { err.textContent = t('live.save_failed'); }
  }
  function endLive(reason) {
    live?.stop(); live = null; liveBtn.textContent = t('live.start'); liveBtn.classList.remove('on'); form.classList.remove('live-on');
    liveStatus.textContent = reason === 'time' ? t('live.time_up') : ''; liveUserBubble = liveModelBubble = null;
    stopListening(); flushLiveLog();
  }
  liveBtn.addEventListener('click', async () => {
    if (live) { endLive(); return; }
    unlockSpeech(); stopSpeaking(); stopListening(); closeMic(); V.hands = false; err.textContent = '';
    const prepared = prepareLive();                 // タップの直後に音声とマイクを準備（iPhone対策。通信を待たない）
    liveBtn.disabled = true; liveStatus.textContent = t('live.connecting');
    const r = await callFn('lesson-live-token', { lesson_id: L.id });
    if (!r.ok) { try { prepared.ctx.close(); prepared.streamPromise.then((st) => st.getTracks().forEach((x) => x.stop())).catch(() => {}); } catch { /* 停止済み */ } liveBtn.disabled = false; liveStatus.textContent = ''; err.textContent = r.body?.error === 'budget_exceeded' ? t('budget.exceeded') : errText(r.body); return; }
    const started = Date.now();
    try {
      live = await startLive({ token: r.body.token, model: r.body.model, bargeIn: !!store.get('v_barge'), prepared }, {
        onLevel: (v) => { meter.textContent = '▮'.repeat(Math.round(v * 8)).padEnd(8, '▯'); },
        onState: (st) => { liveStatus.textContent = t(`live.${st}`) + (lastLag ? ` ${t('live.lag', { s: lastLag })}` : ''); },
        onLatency: (ms) => { lastLag = (ms / 1000).toFixed(1); },
        onUser: (text) => ensureBubble('user', text),
        onModel: (text) => ensureBubble('model', text),
        onTurn: (turn) => {
          if (turn.user) L.messages.push({ role: 'user', text: turn.user });
          if (turn.model) L.messages.push({ role: 'model', text: turn.model });
          const segs = targetSegments(turn.model, speechCfg()).slice(0, 4);
          exampleChips(liveModelBubble, segs); playExamples(segs);
          liveUserBubble = liveModelBubble = null;
          pendingLog.push(turn); flushLiveLog();
        },
        onClose: (reason) => {
          const wasLive = !!live; live = null; liveBtn.textContent = t('live.start'); liveBtn.classList.remove('on'); form.classList.remove('live-on'); liveBtn.disabled = false;
          if (String(reason).startsWith('connect_failed')) liveStatus.textContent = t('live.connect_failed');
          else if (wasLive && reason !== 'user') liveStatus.textContent = Date.now() - started > (r.body.max_seconds - 15) * 1000 ? t('live.time_up') : t('live.connect_failed');
          flushLiveLog();
        },
      });
      liveBtn.textContent = t('live.stop'); liveBtn.classList.add('on'); form.classList.add('live-on'); scroll();
    } catch (e) {
      live = null; liveStatus.textContent = '';
      err.textContent = e?.message === 'mic_denied' ? t('live.mic_denied') : t('live.connect_failed');
    }
    liveBtn.disabled = false;
  });

  const banner = h('div', {}, budgetBanner(L.budget));
  mount(
    h('header', { class: 'top' }, h('h1', {}, t('lesson.title')), status,
      h('button', { class: 'ghost', onclick: () => confirm(t('lesson.end_confirm')) && (endLive(), endLesson(L.id)) }, t('lesson.end'))),
    h('main', { class: 'lesson' }, banner, log),
    (form.onsubmit = send, form.append(err,
      ...(canLive() && !S.profile?.tester ? [h('div', { class: 'live-bar' }, liveBtn, bargeBtn, meter, liveStatus)] : []),
      h('details', { class: 'voice-settings' }, h('summary', {}, t('voice.settings')), h('div', { class: 'voice-bar' }, langBtn, toggle('autoRead', 'v_autoread', t('voice.autoread')), hasAiVoice() && toggle('cloud', 'v_cloud', t('voice.cloud')), toggle('cloudListen', 'v_cloudlisten', t('voice.cloud_listen')), toggle('hands', 'v_hands', t('voice.hands')))),
      h('div', { class: 'row' }, micBtn, input, sendBtn)), form));
  scroll();
  if (L.turns === 0 && L.messages.length === 1 && V.autoRead) readReply(L.messages[0].text);   // 開始直後の先生の第一声
}

async function endLesson(lessonId, opts = {}) {
  stopSpeaking(); try { V.rec?.abort(); } catch { /* 停止済み */ } try { V.cloudRec?.cancel(); } catch { /* 停止済み */ } closeMic();
  const local = S.lesson?.id === lessonId ? S.lesson.messages : (store.get('pending_end')?.messages || []);
  store.set('pending_end', { lesson_id: lessonId, messages: local });          // 保存に成功するまで端末にも保持
  mount(...shell('home', h('p', { class: 'center', role: 'status' }, t('lesson.saving'))));
  const r = await callFn('lesson-end', { lesson_id: lessonId, skip_summary: !!opts.skipSummary });
  if (r.ok && ['saved', 'saved_unsummarized', 'already_ended'].includes(r.body.status)) {
    store.del('pending_end'); store.del(`draft:${lessonId}`);
    S.lesson = null;
    return renderResult(r.body);
  }
  const b = r.body;
  mount(...shell('home',
    h('section', { class: 'card' }, h('h2', {}, t('lesson.save_failed_title')), h('p', { class: 'error', role: 'alert' }, errText(b)),
      h('button', { class: 'primary', onclick: () => endLesson(lessonId) }, t('common.retry')),
      ['invalid_ai_output', 'ai_unavailable', 'save_failed'].includes(b.error) &&
        h('button', { onclick: () => endLesson(lessonId, { skipSummary: true }) }, t('lesson.skip_summary')),
      h('button', { class: 'ghost', onclick: () => renderHome() }, t('common.back')))));
}

async function renderResult(b) {
  const c = b.counts;
  const today = todayStr();
  let streak = 0;
  try {   // 連続日数（取れなければ表示しないだけ）
    const { data } = await sb.from('lessons').select('started_at').gte('started_at', new Date(Date.now() - 120 * 86400000).toISOString()).limit(300);
    streak = streakDays((data || []).map((x) => dayOf(x.started_at)), today);
  } catch { /* 表示しないだけ */ }
  mount(...shell('home',
    h('section', { class: 'hero cheer-card' },
      mascotEl('cheer', 'big'),
      h('p', { class: 'hero-lead' }, t(`cheer.done.${pickIndex(`${today}${b.lesson_id || b.summary || ''}`, 6) + 1}`)),
      streak > 0 && h('p', { class: 'streak' }, `🔥 ${milestone(streak) ? t('cheer.milestone', { n: streak }) : t('cheer.done.streak', { n: streak })}`),
      h('p', { class: 'hero-sub' }, t('cheer.done.next'))),
    h('section', { class: 'card' },
      h('h2', {}, b.status === 'saved_unsummarized' ? t('lesson.result.saved_unsummarized') : t('lesson.result.saved')),
      b.status === 'saved_unsummarized' && b.reason === 'budget_exceeded' && h('p', { class: 'muted' }, t('budget.exceeded')),
      b.summary && [h('h3', {}, t('lesson.result.summary')), h('p', { class: 'pre' }, b.summary)],
      b.next_plan && [h('h3', {}, t('lesson.result.next_plan')), h('p', { class: 'pre' }, b.next_plan)],
      c && h('p', { class: 'muted' }, t('lesson.result.counts', c)),
      b.uncertain_items?.length > 0 && [h('h3', {}, t('lesson.result.uncertain')), h('ul', {}, b.uncertain_items.map((u) => h('li', {}, u)))]),
    h('button', { class: 'primary', onclick: () => renderHome() }, t('lesson.result.home'))));
}

/* ---------- 学習カルテ ---------- */
async function renderKarte() {
  mount(...shell('karte', spinner()));
  const p = S.profile || await loadProfile();
  const lang = p.target_language;
  const tabs = ['overview', 'levels', 'cards', 'report', 'vocabulary', 'grammar', 'mistakes', 'lessons'];
  const tabBar = h('div', { class: 'subtabs', role: 'tablist' }, tabs.map((id) =>
    h('button', { role: 'tab', 'aria-selected': id === S.karteTab, class: id === S.karteTab ? 'active' : '',
      onclick: () => { S.karteTab = id; renderKarte(); } }, t(`karte.tab.${id}`))));
  const body = h('div', {});
  mount(...shell('karte', tabBar, body));
  const empty = () => h('p', { class: 'muted' }, t('common.none'));

  if (S.karteTab === 'overview') {
    const [ls, sk, vocab, rv, lsn, gram] = await Promise.all([
      sb.from('learning_state').select('*').eq('language', lang).maybeSingle(),
      sb.from('skills').select('*').eq('language', lang).order('skill'),
      sb.from('vocabulary').select('correct_count,wrong_count,mastery').eq('language', lang),
      sb.from('reviews').select('lesson_id,quality').eq('language', lang).order('reviewed_at', { ascending: false }).limit(2000),
      sb.from('lessons').select('id,started_at').eq('language', lang).order('started_at', { ascending: false }).limit(60),
      sb.from('grammar').select('mastery').eq('language', lang),
    ]);
    const stats = lessonStats(rv.data, lsn.data, 12);
    const dist = masteryDistribution([...(vocab.data || []), ...(gram.data || [])]);
    const day = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
    const chartCard = h('section', { class: 'card' }, h('h2', {}, t('chart.title')),
      stats.length ? [
        h('h3', {}, t('chart.avg_quality')), lineChart(stats.map((x) => ({ label: day(x.date), value: x.avgQuality })), { max: 5, label: t('chart.avg_quality') }),
        h('h3', {}, t('chart.accuracy')), barChart(stats.map((x) => ({ label: day(x.date), value: x.accuracy })), { max: 1, label: t('chart.accuracy') }),
      ] : h('p', { class: 'muted' }, t('chart.empty')),
      dist.some((n) => n > 0) && [h('h3', {}, t('chart.distribution')),
        barChart(dist.map((n, i) => ({ label: t('chart.level', { n: i }), value: n, text: String(n) })), { max: Math.max(1, ...dist), label: t('chart.distribution'), colorVar: '--brand' })]);
    const c = (vocab.data || []).reduce((a, v) => a + v.correct_count, 0), w = (vocab.data || []).reduce((a, v) => a + v.wrong_count, 0);
    body.append(chartCard,
      h('section', { class: 'card' }, h('h2', {}, t('karte.profile_summary')), h('p', { class: 'pre' }, p.profile_summary || t('common.none'))),
      h('section', { class: 'card' }, h('h2', {}, t('karte.last_summary')), h('p', { class: 'pre' }, ls.data?.last_summary || t('common.none')),
        h('h3', {}, t('home.next_plan')), h('p', { class: 'pre' }, ls.data?.next_plan || t('common.none')),
        (c + w) > 0 && h('p', { class: 'muted' }, `${t('karte.accuracy')}: ${Math.round((c / (c + w)) * 100)}%`)),
      h('section', { class: 'card' }, h('h2', {}, t('karte.skills')),
        (sk.data || []).length ? (sk.data).map((s) => h('div', { class: 'row between' }, h('span', {}, s.skill), dots(s.level))) : empty()));
  } else if (S.karteTab === 'levels') {
    await renderLevels(body, lang);
  } else if (S.karteTab === 'cards') {
    await renderCards(body, lang);
  } else if (S.karteTab === 'report') {
    await renderReport(body, lang);
  } else if (S.karteTab === 'vocabulary') {
    let q = sb.from('vocabulary').select('*').eq('language', lang).order('updated_at', { ascending: false }).limit(300);
    if (S.favOnly) q = q.eq('favorite', true);
    const { data } = await q;
    body.append(h('div', { class: 'subtabs', role: 'tablist' }, [false, true].map((f) =>
      h('button', { role: 'tab', 'aria-selected': !!S.favOnly === f, class: !!S.favOnly === f ? 'active' : '', onclick: () => { S.favOnly = f; renderKarte(); } }, f ? `★ ${t('fav.only')}` : t('fav.all')))),
      ...(data?.length ? data.map((v) => h('div', { class: 'item' },
      h('div', { class: 'row between' }, h('b', { class: 'term' }, v.term), h('span', { class: 'row' }, dots(v.mastery), favButton(v))),
      h('div', { class: 'muted' }, [readingOf(v), v.prosody].filter(Boolean).join(' · ')),
      h('div', {}, v.meaning), v.example && h('div', { class: 'muted' }, v.example),
      h('div', { class: 'muted small' }, `${t('karte.correct_wrong', { c: v.correct_count, w: v.wrong_count })} · ${t('karte.next_review')}: ${v.next_review_date || '-'}`))) : [empty()]));
  } else if (S.karteTab === 'grammar') {
    const { data } = await sb.from('grammar').select('*').eq('language', lang).order('updated_at', { ascending: false }).limit(200);
    body.append(...(data?.length ? data.map((g) => h('div', { class: 'item' },
      h('div', { class: 'row between' }, h('b', { class: 'term' }, g.pattern), dots(g.mastery)),
      h('div', {}, g.explanation), g.example && h('div', { class: 'muted' }, g.example),
      h('div', { class: 'muted small' }, `${t('karte.correct_wrong', { c: g.correct_count, w: g.wrong_count })} · ${t('karte.next_review')}: ${g.next_review_date || '-'}`))) : [empty()]));
  } else if (S.karteTab === 'mistakes') {
    const { data } = await sb.from('mistakes').select('*').eq('language', lang).order('created_at', { ascending: false }).limit(200);
    body.append(...(data?.length ? data.map((m) => h('div', { class: 'item' },
      h('div', { class: 'row between' }, h('b', {}, m.question), h('span', { class: 'chip' }, t(`category.${m.category}`))),
      h('div', {}, `${t('karte.mistake.your')}: ${m.user_answer || '-'}`),
      h('div', {}, `${t('karte.mistake.correct')}: ${m.correct_answer || '-'}`),
      h('div', { class: 'muted' }, m.reason),
      h('div', { class: 'muted small' }, t(`karte.mistake.retest.${m.retest_result}`)))) : [empty()]));
  } else {
    const { data } = await sb.from('lessons').select('id,started_at,status,turn_count,summary,mode:context->>mode').eq('language', lang).order('started_at', { ascending: false }).limit(50);
    body.append(...(data?.length ? data.map((l) => h('div', { class: 'item' },
      h('div', { class: 'row between' }, h('b', {}, new Date(l.started_at).toLocaleString()), h('span', { class: 'chip' }, t(`karte.lesson.status.${l.status}`))),
      l.summary && h('div', { class: 'pre' }, l.summary),
      l.status === 'active' && h('button', { onclick: () => (l.mode === 'listen' ? startListen(l.id) : resumeLesson(l.id)) }, t('home.resume')))) : [empty()]));
  }
}

/* ---------- お気に入り・単語の登録（写真/通訳/単語帳で共通） ---------- */
const tomorrowStr = () => addDays(todayStr(), 1);
async function uid() { S.uid = S.uid || (await sb.auth.getUser()).data.user.id; return S.uid; }
/** 気に入った単語・フレーズを単語帳に登録する（既にあれば上書きしない）。favorite=true ならお気に入りにも付ける。 */
async function registerWords(lang, items, { favorite = false } = {}) {
  const user_id = await uid();
  const rows = items.filter((x) => x.term?.trim()).map((x) => ({ user_id, language: lang, term: x.term.trim(), reading: x.reading || '',
    readings: x.reading ? { [cfg.READING_MODES[lang]?.[0] || 'romanization']: x.reading } : {}, meaning: x.meaning || '', example: x.example || '', next_review_date: tomorrowStr() }));
  if (!rows.length) return [];
  const up = await sb.from('vocabulary').upsert(rows, { onConflict: 'user_id,language,term', ignoreDuplicates: true });
  if (up.error) throw new Error('register_failed');
  const terms = rows.map((r) => r.term);
  if (favorite) { const f = await sb.from('vocabulary').update({ favorite: true }).eq('language', lang).in('term', terms); if (f.error) throw new Error('register_failed'); }
  const { data, error } = await sb.from('vocabulary').select('*').eq('language', lang).in('term', terms);
  if (error) throw new Error('register_failed');
  return data || [];
}
/** ★ボタン。押すとお気に入りを切り替えて保存する（失敗したら元に戻して知らせる）。 */
function favButton(v) {
  const btn = h('button', { type: 'button', class: 'fav-btn', 'aria-pressed': String(!!v.favorite), 'aria-label': t('fav.toggle') }, v.favorite ? '★' : '☆');
  btn.addEventListener('click', async (e) => {
    e.stopPropagation(); btn.disabled = true;
    const next = !v.favorite;
    const { error } = await sb.from('vocabulary').update({ favorite: next }).eq('id', v.id);
    btn.disabled = false;
    if (error) { showNotice(t('fav.save_failed')); return; }
    v.favorite = next; btn.textContent = next ? '★' : '☆'; btn.setAttribute('aria-pressed', String(next));
  });
  return btn;
}

/* ---------- 通訳（聞く／話す／字幕） ---------- */
function renderInterpret() {
  const lang = (S.profile || { target_language: 'th' }).target_language;
  const mode = S.imode || 'listen';
  const list = h('div', { class: 'interp-list', role: 'log', 'aria-live': 'polite' });
  const status = h('p', { class: 'muted center', role: 'status' });
  const err = h('p', { class: 'error', role: 'alert' });
  let running = false, rec = null, wake = null;
  const stop = () => { running = false; try { rec?.cancel(); } catch { /* 停止済み */ } rec = null; try { wake?.release?.(); } catch { /* 解放済み */ } wake = null; closeMic(); };
  S.onLeave = stop;

  const cardFor = (res, dir, caption) => {
    const thai = dir === 'listen' ? res.source_text : res.translation, other = dir === 'listen' ? res.translation : res.source_text;
    const big = h('div', { class: 'interp-card' + (caption ? ' caption' : '') },
      caption ? [h('p', { class: 'interp-main' }, other), h('p', { class: 'muted interp-sub', lang }, [thai, res.reading].filter(Boolean).join(t('report.sep')))]
        : [h('p', { class: 'interp-thai', lang }, thai), res.reading && h('p', { class: 'muted' }, res.reading), h('p', { class: 'interp-main' }, other)],
      res.uncertain && h('span', { class: 'chip warn-chip' }, t('interp.uncertain')),
      !caption && h('div', { class: 'row interp-actions' },
        h('button', { type: 'button', onclick: () => speak(thai) }, `🔊 ${t('cards.listen')}`),
        h('button', { type: 'button', onclick: () => big.classList.toggle('zoom') }, t('interp.zoom')),
        h('button', { type: 'button', onclick: async (e) => { e.currentTarget.disabled = true;
          try { await registerWords(lang, [{ term: thai, reading: res.reading, meaning: other }], { favorite: true }); e.currentTarget.textContent = `★ ${t('fav.saved')}`; }
          catch { e.currentTarget.disabled = false; showNotice(t('fav.save_failed')); } } }, `☆ ${t('fav.add_phrase')}`)));
    return big;
  };
  const send = async (got, dir, caption) => {
    const ph = h('div', { class: 'interp-card pending' }, '…');
    list.append(ph); ph.scrollIntoView?.({ block: 'end' });
    const r = await callFn('interpret', { audio: got.audio, mime: 'audio/wav', direction: dir });
    if (!r.ok) { ph.remove(); err.textContent = r.body?.error === 'budget_exceeded' ? t('budget.exceeded') : errText(r.body); if (caption || r.body?.error === 'budget_exceeded') stop(); status.textContent = ''; return; }
    if (r.body.empty) { ph.remove(); if (!caption) status.textContent = t('voice.nospeech'); return; }
    err.textContent = '';
    ph.replaceWith(cardFor(r.body, dir, caption)); list.lastElementChild?.scrollIntoView?.({ block: 'end' });
  };
  const oneShot = async (dir) => {
    if (running) { stop(); status.textContent = ''; return; }
    err.textContent = ''; running = true;
    try { await openMic(); } catch { running = false; err.textContent = t('live.mic_denied'); return; }
    status.textContent = t('interp.listening');
    rec = recordUtterance(); const got = await rec.promise; rec = null; running = false;
    if (!got) { status.textContent = t('voice.nospeech'); return; }
    status.textContent = t('interp.translating'); await send(got, dir, false); if (!err.textContent) status.textContent = '';
  };
  const captionBtn = h('button', { class: 'primary big', type: 'button' }, t('interp.caption_start'));
  captionBtn.addEventListener('click', async () => {
    if (running) { stop(); captionBtn.textContent = t('interp.caption_start'); status.textContent = ''; return; }
    err.textContent = ''; running = true;
    try { await openMic(); } catch { running = false; err.textContent = t('live.mic_denied'); return; }
    try { wake = await navigator.wakeLock?.request('screen'); } catch { /* 画面を点けたままにできなくても続ける */ }
    captionBtn.textContent = t('interp.caption_stop'); status.textContent = t('interp.captioning');
    while (running) {                                   // 発話ごとに区切って訳す（話し終わりを無音で検知）
      rec = recordUtterance(); const got = await rec.promise; rec = null;
      if (!running) break;
      if (got) send(got, 'listen', true);
    }
    captionBtn.textContent = t('interp.caption_start');
  });
  const modeTabs = h('div', { class: 'subtabs', role: 'tablist' }, ['listen', 'speak', 'caption'].map((m) =>
    h('button', { role: 'tab', 'aria-selected': m === mode, class: m === mode ? 'active' : '', onclick: () => { stop(); S.imode = m; renderInterpret(); } }, t(`interp.mode.${m}`))));
  const action = mode === 'caption' ? captionBtn
    : h('button', { class: 'primary big', type: 'button', onclick: () => oneShot(mode) }, t(`interp.press.${mode}`));
  mount(...shell('interpret', modeTabs, h('p', { class: 'muted small center' }, t(`interp.help.${mode}`)), action, status, err, list,
    h('p', { class: 'muted small' }, t('interp.privacy'))));
}

/* ---------- 写真で学ぶ ---------- */
async function renderPhoto() {
  const p = S.profile || await loadProfile(); const lang = p.target_language;
  const out = h('div'); const status = h('p', { class: 'muted center', role: 'status' }); const err = h('p', { class: 'error', role: 'alert' });
  const pick = (capture) => h('label', { class: 'file-btn' }, t(capture ? 'photo.take' : 'photo.choose'),
    h('input', { type: 'file', accept: 'image/*', ...(capture ? { capture: 'environment' } : {}), class: 'visually-hidden',
      onchange: async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) await analyze(f); } }));
  async function analyze(file) {
    err.textContent = ''; out.replaceChildren(); status.textContent = t('photo.analyzing');
    let img;
    try { img = await fileToJpegBase64(file); } catch { status.textContent = ''; err.textContent = t('photo.read_failed'); return; }
    const r = await callFn('photo-learn', { image: img.base64, mime: 'image/jpeg' });
    status.textContent = '';
    if (!r.ok) { err.textContent = r.body?.error === 'budget_exceeded' ? t('budget.exceeded') : errText(r.body); return; }
    showResult(r.body, img.preview);
  }
  function showResult(res, preview) {
    const rows = new Map();                                   // term → 登録済みの行
    const regBtn = (it) => h('button', { type: 'button', onclick: async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try { const [row] = await registerWords(lang, [it], { favorite: true }); if (row) rows.set(it.term, row); b.textContent = `★ ${t('fav.saved')}`; }
      catch { b.disabled = false; showNotice(t('fav.save_failed')); } } }, `☆ ${t('photo.register')}`);
    const cards = res.items.map((it) => h('div', { class: 'item photo-item' },
      h('div', { class: 'row between' }, h('b', { class: 'term', lang }, it.term), h('button', { type: 'button', class: 'ghost', onclick: () => speak(it.term), 'aria-label': t('cards.listen') }, '🔊')),
      it.reading && h('div', { class: 'muted' }, it.reading), h('div', {}, it.meaning),
      it.example && h('div', { class: 'muted' }, it.example), it.note && h('div', { class: 'muted small' }, it.note), regBtn(it)));
    const practice = h('button', { class: 'primary', type: 'button', onclick: async (e) => {
      e.currentTarget.disabled = true;
      try {
        const deck = await registerWords(lang, res.items);        // 登録して、その場で練習（単語帳の復習と同じ採点）
        const box = h('div'); mount(...shell('photo', box)); await renderCards(box, lang, false, deck);
      } catch { e.currentTarget.disabled = false; showNotice(t('fav.save_failed')); } } }, t('photo.practice'));
    out.replaceChildren(h('img', { class: 'photo-preview', src: preview, alt: '' }), res.scene && h('p', { class: 'muted' }, res.scene),
      ...(res.items.length ? [...cards, practice] : [h('p', { class: 'muted' }, t('photo.none'))]));   // 標準のDOM操作は配列を展開しない
  }
  mount(...shell('photo', h('section', { class: 'card' }, h('h2', {}, t('photo.title')), h('p', { class: 'muted' }, t('photo.help')),
    h('div', { class: 'row' }, pick(true), pick(false)), h('p', { class: 'muted small' }, t('photo.privacy'))), status, err, out));
}

/* ---------- 進級テスト ---------- */
async function renderLevelTest() {
  mount(...shell('home', h('p', { class: 'center', role: 'status' }, t('leveltest.preparing'))));
  const r = await callFn('level-test-start', {});
  if (!r.ok) { await renderHome(); showNotice(r.body?.error === 'budget_exceeded' ? t('budget.exceeded') : errText(r.body)); return; }
  const { test_id: testId, questions, level, name } = r.body;
  const picked = new Array(questions.length).fill(null);
  const msg = h('p', { class: 'error', role: 'alert' });
  const submit = h('button', { class: 'primary', disabled: true }, t('leveltest.submit'));
  const refresh = () => { submit.disabled = picked.some((x) => x === null); };
  const qEls = questions.map((q, qi) => h('fieldset', { class: 'card question' }, h('legend', {}, `${qi + 1}. ${q.question}`),
    q.choices.map((c, ci) => h('label', { class: 'choice' }, h('input', { type: 'radio', name: `q${qi}`, onchange: () => { picked[qi] = ci; refresh(); } }), h('span', {}, c)))));
  submit.addEventListener('click', async () => {
    submit.disabled = true; msg.textContent = '';
    const res = await callFn('level-test-submit', { test_id: testId, answers: picked });
    if (!res.ok) { msg.textContent = errText(res.body); submit.disabled = false; return; }   // 失敗は隠さず、同じ画面で再試行できる
    renderLevelResult(res.body, name);
  });
  mount(...shell('home', h('section', { class: 'card' }, h('h2', {}, t('leveltest.title', { n: level, name })), h('p', { class: 'muted' }, t('leveltest.rule', { pct: 80 }))),
    qEls, msg, submit, h('button', { class: 'ghost', onclick: () => renderHome() }, t('leveltest.later'))));
}
function renderLevelResult(b, name) {
  if (b.passed) S.lv = b.new_level;
  const wrong = b.results.filter((x) => !x.correct);
  mount(...shell('home',
    h('section', { class: 'hero cheer-card' }, mascotEl(b.passed ? 'cheer' : 'happy', 'big'),
      h('h2', {}, b.passed ? t('leveltest.passed', { n: b.new_level }) : t('leveltest.failed')),
      h('p', { class: 'hero-lead' }, t('leveltest.score', { c: b.correct, t: b.total })),
      h('p', { class: 'hero-sub' }, b.passed ? t('leveltest.passed_sub') : t('leveltest.failed_sub'))),
    wrong.length > 0 && h('section', { class: 'card' }, h('h3', {}, t('leveltest.review')),
      wrong.map((x) => h('div', { class: 'item' }, h('b', {}, x.question),
        h('div', { class: 'muted' }, `${t('karte.mistake.your')}: ${x.choices[x.your_index]}`),
        h('div', {}, `${t('karte.mistake.correct')}: ${x.choices[x.answer_index]}`), h('div', { class: 'muted' }, x.explanation)))),
    h('button', { class: 'primary', onclick: () => renderHome() }, t('lesson.result.home'))));
}

/* ---------- レベル一覧 ---------- */
async function renderLevels(body, lang) {
  const [levels, vm, lvStored] = await Promise.all([loadLevels(lang), sb.from('vocabulary').select('mastery').eq('language', lang).limit(5000), storedLevel(lang)]);
  if (!levels) { body.append(h('p', { class: 'muted' }, t('common.none'))); return; }
  const score = masteryScore(vm.data || []); const st = levelFor(levels, lvStored, score); S.lv = st.level.lv;
  body.append(levelCard(levels, score, lvStored, { link: false }), h('p', { class: 'muted small' }, t('level.explain')),
    ...levels.map((l) => h('div', { class: `item level-row${l.lv === st.level.lv ? ' current' : ''}${l.lv < st.level.lv ? ' passed' : ''}` },
      h('div', { class: 'row between' }, h('b', {}, `${t('level.lv', { n: l.lv })}　${l.name}`), h('span', { class: 'chip' }, l.lv === st.level.lv ? t('level.here') : l.stage)),
      h('div', {}, l.can), h('div', { class: 'muted small' }, [t('level.vocab', { n: l.vocab }), l.note].filter(Boolean).join(t('report.sep'))))));
}

/* ---------- 単語帳（フラッシュカード） ---------- */
async function renderCards(body, lang, practice = false, deckOverride = null) {
  const today = todayStr();
  let q = sb.from('vocabulary').select('*').eq('language', lang).limit(20);
  if (practice === 'fav') q = q.eq('favorite', true).order('mastery', { ascending: true });
  else q = practice ? q.order('mastery', { ascending: true }).order('updated_at', { ascending: true }) : q.lte('next_review_date', today).order('next_review_date', { ascending: true });
  const { data, error } = deckOverride ? { data: deckOverride, error: null } : await q;
  body.replaceChildren();
  if (error) { body.append(h('p', { class: 'error', role: 'alert' }, t('error.unknown'))); return; }
  const deck = data || [];
  if (!deck.length) {
    body.append(h('section', { class: 'card center' }, mascotEl(practice ? 'happy' : 'joy', 'big'), h('p', {}, t(practice ? 'cards.none_at_all' : 'cards.none_due')),
      !practice && h('button', { onclick: () => renderCards(body, lang, true) }, t('cards.practice')),
      practice !== 'fav' && h('button', { onclick: () => renderCards(body, lang, 'fav') }, `★ ${t('fav.practice')}`)));
    return;
  }
  const tally = { again: 0, hazy: 0, got: 0 };
  let i = 0, flipped = false;
  const draw = (errMsg) => {
    if (i >= deck.length) {
      body.replaceChildren(h('section', { class: 'card center' }, mascotEl('joy', 'big'),
        h('h2', {}, t('cards.done')), h('p', {}, t('cards.done_counts', tally)),
        h('p', { class: 'muted' }, t('cheer.done.next')),
        h('button', { class: 'primary', onclick: () => renderCards(body, lang, practice) }, t('cards.again_round')),
        h('button', { onclick: () => { S.karteTab = 'overview'; renderKarte(); } }, t('cards.back'))));
      return;
    }
    const v = deck[i]; const rd = [readingOf(v), v.prosody].filter(Boolean).join(' · ');
    const rate = (key, quality) => async () => {
      const st = srsReview({ mastery: v.mastery, ease: Number(v.ease), intervalDays: v.interval_days, repetitions: v.repetitions }, quality, today);
      const { error: e } = await sb.from('vocabulary').update({
        mastery: st.mastery, interval_days: st.intervalDays, repetitions: st.repetitions, next_review_date: st.nextReviewDate, last_reviewed_at: new Date().toISOString(),
        correct_count: v.correct_count + (quality >= 3 ? 1 : 0), wrong_count: v.wrong_count + (quality < 3 ? 1 : 0) }).eq('id', v.id);
      if (e) { draw(t('cards.save_failed')); return; }          // 保存失敗は隠さず、同じカードで再試行できる
      tally[key] += 1; i += 1; flipped = false; draw();
    };
    body.replaceChildren(
      h('p', { class: 'muted center', role: 'status' }, t('cards.progress', { n: i + 1, max: deck.length })),
      h('button', { class: 'flash', type: 'button', 'aria-label': t('cards.flip'), onclick: () => { flipped = !flipped; draw(); } },
        h('span', { class: 'flash-term', lang }, v.term), rd && h('span', { class: 'muted' }, rd),
        flipped ? [h('span', { class: 'flash-meaning' }, v.meaning), v.example && h('span', { class: 'muted' }, v.example)] : h('span', { class: 'muted small' }, t('cards.tap'))),
      errMsg && h('p', { class: 'error', role: 'alert' }, errMsg),
      h('div', { class: 'row' }, h('button', { type: 'button', onclick: () => speak(v.term) }, `🔊 ${t('cards.listen')}`), favButton(v)),
      flipped && h('div', { class: 'rate' },
        h('button', { onclick: rate('again', 2) }, t('cards.again')),
        h('button', { onclick: rate('hazy', 3) }, t('cards.hazy')),
        h('button', { class: 'primary', onclick: rate('got', 4) }, t('cards.got'))));
  };
  draw();
}

/* ---------- 学習レポート（AIを使わず、DBの値から集計） ---------- */
function printReport(kind) {                       // ig=図解を1ページ、full=文字のフル版
  document.body.dataset.print = kind;
  window.addEventListener('afterprint', () => { delete document.body.dataset.print; }, { once: true });
  window.print();
}
async function renderReport(body, lang) {
  const days = S.reportDays ?? 7;
  const sinceIso = days ? new Date(Date.now() - days * 86400000).toISOString() : null;
  const [lsn, vocab, gram, mis, st, levels, lvStored] = await Promise.all([
    sb.from('lessons').select('started_at,turn_count,summary').eq('language', lang).order('started_at', { ascending: false }).limit(300),
    sb.from('vocabulary').select('term,reading,readings,meaning,created_at,mastery,correct_count,wrong_count,next_review_date').eq('language', lang).limit(2000),
    sb.from('grammar').select('created_at').eq('language', lang).limit(1000),
    sb.from('mistakes').select('created_at,category').eq('language', lang).limit(1000),
    sb.from('learning_state').select('next_plan').eq('language', lang).maybeSingle(),
    loadLevels(lang),
    storedLevel(lang),
  ]);
  const r = buildReport({ lessons: lsn.data || [], vocab: vocab.data || [], grammar: gram.data || [], mistakes: mis.data || [], sinceIso, today: todayStr() });
  const fmt = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
  const pick = h('div', { class: 'subtabs no-print', role: 'tablist' }, [7, 30, 0].map((d) =>
    h('button', { role: 'tab', 'aria-selected': d === days, class: d === days ? 'active' : '', onclick: () => { S.reportDays = d; renderKarte(); } }, t(`report.period.${d}`))));
  const num = (n, label) => h('div', { class: 'stat' }, h('b', {}, n), h('span', {}, label));
  const asDataUri = (src) => fetch(src).then((x) => x.blob()).then((b) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(b); })).catch(() => null);
  const kindNames = Object.fromEntries(['prosody', 'vocabulary', 'grammar', 'context'].map((k) => [k, t(`category.${k}`)]));
  const svg = infographicSvg(r, { app: t('app.name'), title: t('report.title'), period: t(`report.period.${days}`), date: fmt(new Date().toISOString()), cheer: t('report.info_cheer'), level: levels ? levelLine(levelFor(levels, lvStored, masteryScore(vocab.data || []))) : '',
    lessons: t('report.lessons'), newWords: t('report.new_words'), mastered: t('report.mastered'), due: t('report.due'), newList: t('report.new_words_list'),
    weak: t('report.weak'), kinds: t('report.mistake_kinds'), none: t('common.none'), kindNames }, await asDataUri(S.lv ? mascotTierSrc('cheer', tierOf(S.lv), mdir()) : mascotSrc('cheer', mdir())));
  const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const saveMsg = h('p', { class: 'muted', role: 'status' });
  const savePng = async () => {                       // SVG → PNG にして、共有シート（iPhone）またはダウンロード（PC）へ
    saveMsg.textContent = '';
    try {
      const img = new Image(); img.src = svgUrl; await img.decode();
      const cv = document.createElement('canvas'); const ih = Math.round(IG_W * (img.naturalHeight / img.naturalWidth)); cv.width = IG_W; cv.height = ih; cv.getContext('2d').drawImage(img, 0, 0, IG_W, ih);
      const blob = await new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('blob'))), 'image/png'));
      const file = new File([blob], `thai-report-${todayStr()}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
      const a = h('a', { href: URL.createObjectURL(blob), download: file.name }); document.body.append(a); a.click(); a.remove();
    } catch (e) { if (e?.name !== 'AbortError') saveMsg.textContent = t('report.save_failed'); }
  };
  body.append(pick, h('section', { class: 'card infographic' }, h('h2', {}, t('report.infographic')),
    h('img', { class: 'infographic-img', src: svgUrl, alt: t('report.title') }),
    h('button', { class: 'primary no-print', onclick: savePng }, t('report.save_image')), saveMsg),
    h('section', { class: 'card report' },
    h('div', { class: 'row between' }, h('div', { class: 'row' }, mascotEl('cheer', 'small'), h('h2', {}, t('report.title'))), h('span', { class: 'chip' }, t(`report.period.${days}`))),
    levels && h('p', { class: 'level-name' }, `${levelLine(levelFor(levels, lvStored, masteryScore(vocab.data || [])))}`),
    h('div', { class: 'stats' }, num(r.lessonCount, t('report.lessons')), num(r.newWords.length, t('report.new_words')), num(r.mastered, t('report.mastered')), num(r.due, t('report.due'))),
    r.accuracy != null && h('p', { class: 'muted' }, t('report.line', { acc: Math.round(r.accuracy * 100), words: r.totalWords, turns: r.turns })),
    h('h3', {}, t('report.new_words_list')),
    r.newWords.length ? h('div', { class: 'wordlist' }, r.newWords.slice(0, 60).map((v) => h('div', { class: 'word' }, h('b', { lang }, v.term), h('span', { class: 'muted' }, v.meaning)))) : h('p', { class: 'muted' }, t('common.none')),
    r.weak.length > 0 && [h('h3', {}, t('report.weak')), h('div', { class: 'wordlist' }, r.weak.map((v) => h('div', { class: 'word' }, h('b', { lang }, v.term), h('span', { class: 'muted' }, `${v.meaning} (${t('karte.correct_wrong', { c: v.correct_count, w: v.wrong_count })})`))))],
    Object.keys(r.categories).length > 0 && [h('h3', {}, t('report.mistake_kinds')), h('p', {}, Object.entries(r.categories).sort((a, b) => b[1] - a[1]).map(([k, n]) => t('report.kind_n', { k: t(`category.${k}`), n })).join(t('report.sep')))],
    r.summaries.length > 0 && [h('h3', {}, t('report.what_learned')), r.summaries.map((x) => h('p', { class: 'pre' }, `${fmt(x.date)}　${x.text}`))],
    st.data?.next_plan && [h('h3', {}, t('home.next_plan')), h('p', { class: 'pre' }, st.data.next_plan)]),
    h('div', { class: 'no-print rate2' },
      h('button', { onclick: () => printReport('ig') }, t('report.print_ig')),
      h('button', { onclick: () => printReport('full') }, t('report.print_full'))));
}

/* ---------- 設定 ---------- */
async function renderSettings() {
  mount(...shell('settings', spinner()));
  const p = S.profile || await loadProfile();
  const modes = cfg.READING_MODES[p.target_language] || ['none'];
  const sel = h('select', {}, modes.map((m) => h('option', { value: m, selected: m === p.reading_mode }, t(`reading.${m}`))));
  const budget = h('input', { type: 'number', disabled: p.tester, min: 0, step: 100, inputmode: 'numeric', value: p.monthly_budget_jpy ?? cfg.MONTHLY_BUDGET_JPY_DEFAULT });
  const msg = h('p', { class: 'muted', role: 'status' });
  const save = async () => {
    const { error } = await sb.from('profiles').update({ reading_mode: sel.value, ...(p.tester ? {} : { monthly_budget_jpy: Math.max(0, parseInt(budget.value, 10) || 0) }) }).eq('user_id', p.user_id);
    msg.textContent = error ? t('error.unknown') : t('settings.saved');
    if (!error) await loadProfile();
  };
  mount(...shell('settings',
    h('section', { class: 'card' }, h('h2', {}, t('settings.title')),
      h('label', {}, t('settings.reading_mode'), sel),
      h('label', {}, t('settings.budget'), budget), h('p', { class: 'muted small' }, t('settings.budget_help')),
      h('button', { class: 'primary', onclick: save }, t('settings.save')), msg),
    h('section', { class: 'card' }, h('h2', {}, t('settings.account')),
      h('button', { onclick: () => sb.auth.signOut() }, t('auth.logout')))));
}

/* ---------- 起動 ---------- */
let uiLang = cfg.UI_LANGUAGE || 'ja';
async function loadDict(lang) {                 // 画面の文言を読み込む（母語ごとのファイル。なければ既定の言語）
  let d = null;
  for (const l of [lang, cfg.UI_LANGUAGE || 'ja']) {
    try { const res = await fetch(`./i18n/${l}.json`); if (res.ok) { d = await res.json(); uiLang = l; break; } } catch { /* 次の候補へ */ }
  }
  dict = d || {};
  store.set('ui_lang', uiLang);
  document.documentElement.lang = uiLang;
  document.title = t('app.name');
}
async function boot() {
  const invite = new URLSearchParams(location.search).get('invite');   // 招待リンクの番号は、登録まで端末に控える
  if (invite) store.set('invite', invite);
  const saved = store.get('ui_lang');
  await loadDict(cfg.UI_LANGUAGES?.[saved] ? saved : (cfg.UI_LANGUAGE || 'ja'));
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY) { mount(h('main', {}, h('p', { class: 'error' }, t('setup.missing_config')))); return; }
  sb = createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
  sb.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') { S.authed = false; S.profile = null; S.lesson = null; S.lv = 0; S.levels = null; renderLogin(); }
    else if (event === 'SIGNED_IN' && session && !S.authed) { S.authed = true; loadProfile().then(renderHome); }   // 再フォーカス時の再発火で授業を中断しない
  });
  const { data } = await sb.auth.getSession();
  if (data.session) { S.authed = true; await loadProfile(); renderHome(); } else renderLogin();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
}
boot();
