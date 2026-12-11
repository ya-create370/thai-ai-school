import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const ja = JSON.parse(rd('web/i18n/ja.json'));
const appJs = rd('web/app.js');
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
const JP = /[぀-ヿ㐀-鿿ｦ-ﾟ฀-๿]/;

test('app.js は構文エラーなし', () => {
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/app.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/sw.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/speech.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/recorder.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/live.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/charts.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/cheer.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/srs.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/image.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/levels.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/infographic.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/report.js', import.meta.url))]);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../web/mascot.js', import.meta.url))]);
});

test('i18n: コードに画面文言（日本語・タイ文字）を直書きしていない', () => {
  const code = stripComments(appJs);
  const hits = code.split('\n').filter((l) => JP.test(l));
  assert.deepEqual(hits, [], '直書きの文言は web/i18n/ja.json へ');
  const body = rd('web/index.html').replace(/<head>[\s\S]*<\/head>/, '');
  assert.ok(!JP.test(body));
});

test('i18n: app.js が使うキーがすべて ja.json にある', () => {
  const keys = new Set([...appJs.matchAll(/\bt\(\s*'([\w.]+)'/g)].map((m) => m[1]));
  const missing = [...keys].filter((k) => !(k in ja));
  assert.deepEqual(missing, []);
});

test('i18n: テンプレートで組み立てるキー（budget / category / karte.* / reading.* / error.*）も揃っている', () => {
  const need = [];
  for (const l of ['ok', 'warn70', 'warn90', 'exceeded']) if (l !== 'ok') need.push(`budget.${l}`);
  for (const c of ['prosody', 'vocabulary', 'grammar', 'context']) need.push(`category.${c}`);
  for (const s of ['pending', 'correct', 'wrong']) need.push(`karte.mistake.retest.${s}`);
  for (const s of ['active', 'ended', 'ended_unsummarized']) need.push(`karte.lesson.status.${s}`);
  for (const tab of ['overview', 'vocabulary', 'grammar', 'mistakes', 'lessons']) need.push(`karte.tab.${tab}`);
  const cfgSrc = rd('web/config.js');
  for (const m of cfgSrc.matchAll(/READING_MODES:\s*\{([\s\S]*?)\n\s*\}/g)) for (const k of m[1].matchAll(/'(\w+)'/g)) if (!/^(th|ja)$/.test(k[1])) need.push(`reading.${k[1]}`);
  for (const e of ['network', 'unauthorized', 'budget_exceeded', 'rate_limited', 'turn_limit_reached', 'ai_unavailable', 'invalid_ai_output', 'save_failed', 'message_too_long', 'lesson_not_active', 'lesson_not_found', 'unknown']) need.push(`error.${e}`);
  assert.deepEqual(need.filter((k) => !(k in ja)), []);
});

test('Edge Function が返すエラーコードはすべて画面側に文言がある', () => {
  const src = readdirSync(new URL('../supabase/functions/_shared/', import.meta.url)).filter((f) => f.endsWith('.ts')).map((f) => rd('supabase/functions/_shared/' + f)).join('\n');
  const codes = new Set([...src.matchAll(/error: '(\w+)'/g)].map((m) => m[1]));
  for (const internal of ['bad_request', 'method_not_allowed', 'internal_error']) codes.delete(internal);
  const missing = [...codes].filter((c) => !(`error.${c}` in ja));
  assert.deepEqual(missing, []);
});

test('web/ に秘密情報・service_role・AIキーを置いていない／configは空欄のひな形', () => {
  for (const f of ['app.js', 'config.js', 'index.html', 'sw.js']) {
    const s = rd('web/' + f);
    assert.ok(!/service_role|GEMINI|AIza[0-9A-Za-z_-]{20,}|sb_secret_/.test(s), f);
  }
  const key = rd('web/config.js').match(/SUPABASE_ANON_KEY: '([^']*)'/)[1];
  assert.ok(key === '' || key.startsWith('sb_publishable_') || key.startsWith('eyJ'), '公開用キー以外は置かない');
});

test('manifest と SW: 必須項目・API通信を横取りしない', () => {
  const m = JSON.parse(rd('web/manifest.json'));
  assert.equal(m.display, 'standalone'); assert.ok(m.icons.length >= 2);
  const sw = rd('web/sw.js');
  assert.ok(sw.includes('url.origin !== self.location.origin'));
});

test('聞き取り言語の自動切替: 先生が学習言語での返答を求めたときだけマッチする', () => {
  const re = new RegExp(ja['voice.target_cue'].replace('{lang}', 'タイ語'));
  assert.ok(re.test('「さようなら」を意味するタイ語を言ってみてください'.replace('タイ語を', 'タイ語を')));
  assert.ok(re.test('タイ語で言ってみてください'));
  assert.ok(!re.test('「สวัสดี」の意味は何でしたか？'));
  assert.ok(!re.test('今日の授業を始めましょう'));
});
