import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { scanText } from '../scripts/scan-secrets.mjs';

// テスト用の偽物は実行時に組み立てる（このファイル自体が検知されないように）
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (role) => `eyJ${'h'.repeat(10)}.${b64({ role })}.${'s'.repeat(20)}`;

test('検知: AIキー形式・秘密キー・service_role JWT・値つき代入', () => {
  assert.ok(scanText('x = "AI' + 'za' + 'A'.repeat(35) + '"').length);
  assert.ok(scanText('-----BEGIN ' + 'PRIVATE KEY-----').length);
  assert.ok(scanText(jwt('service_role')).length);
  assert.ok(scanText('GEMINI_API_' + 'KEY=' + 'x'.repeat(24)).length);
  assert.ok(scanText('sb_' + 'secret_' + 'a'.repeat(20)).length);
});
test('許可: anon の JWT・値が空の代入・普通の文章', () => {
  assert.deepEqual(scanText(jwt('anon')), []);
  assert.deepEqual(scanText('GEMINI_API_KEY='), []);
  assert.deepEqual(scanText('キーは .env に置く'), []);
});
test('このリポジトリ（作業ツリーとGit履歴）に秘密情報がない', () => {
  execFileSync(process.execPath, ['scripts/scan-secrets.mjs'], { cwd: new URL('..', import.meta.url), stdio: 'pipe' });
});
