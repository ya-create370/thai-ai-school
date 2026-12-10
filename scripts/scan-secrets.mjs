// 秘密情報の混入チェック。Gitに含まれる/含まれうる全ファイルと、Git履歴を調べる。
// 使い方: node scripts/scan-secrets.mjs   （見つかれば終了コード1。値そのものは出力しない）
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PATTERNS = [
  ['Google APIキー', /AIza[0-9A-Za-z_-]{30,}/],
  ['Supabase シークレットキー', /sb_secret_[0-9A-Za-z_-]{10,}/],
  ['秘密鍵ブロック', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['OpenAI系キー', /\bsk-[0-9A-Za-z_-]{20,}/],
  ['GitHubトークン', /\bgh[pousr]_[0-9A-Za-z]{30,}/],
  ['キー代入（値あり）', /\b(GEMINI_API_KEY|SERVICE_ROLE_KEY|API_KEY|SECRET|PASSWORD)\s*[:=]\s*['"]?[A-Za-z0-9_\-./+]{16,}/i],
];

/** JWTを検出し、service_role など管理者権限のものだけを問題とする（anon は公開用なので許可）。 */
function jwtFindings(text) {
  const out = [];
  for (const m of text.matchAll(/eyJ[0-9A-Za-z_-]{8,}\.([0-9A-Za-z_-]{8,})\.[0-9A-Za-z_-]{8,}/g)) {
    try {
      const payload = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
      if (payload.role && payload.role !== 'anon') out.push(`JWT（role=${payload.role}）`);
    } catch { out.push('JWTらしき文字列（解析不可）'); }
  }
  return out;
}

export function scanText(text) {
  const found = [];
  for (const [name, re] of PATTERNS) if (re.test(text)) found.push(name);
  found.push(...jwtFindings(text));
  return found;
}

function main() {
  const problems = [];
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
  for (const f of files) {
    if (/\.(png|jpg|lock)$|package-lock\.json$/.test(f)) continue;
    const p = path.join(root, f);
    if (!existsSync(p)) continue;
    const buf = readFileSync(p);
    if (buf.includes(0)) continue;
    for (const hit of scanText(buf.toString('utf8'))) problems.push(`${f}: ${hit}`);
  }
  if (files.some((f) => /(^|\/)\.env($|\.)/.test(f) && !f.endsWith('.env.example'))) problems.push('.env がGit管理下（または管理対象になりうる）にあります');

  // Git履歴
  try {
    const revs = execFileSync('git', ['rev-list', '--all'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
    for (const rev of revs) {
      const names = execFileSync('git', ['ls-tree', '-r', '--name-only', rev], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
      if (names.some((n) => /(^|\/)\.env$/.test(n))) problems.push(`履歴 ${rev.slice(0, 7)}: .env が含まれています`);
      const diff = execFileSync('git', ['show', '--format=', '-U0', rev], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      for (const hit of scanText(diff)) problems.push(`履歴 ${rev.slice(0, 7)}: ${hit}`);
    }
  } catch { /* コミットが無い場合など */ }

  if (problems.length) { console.error('秘密情報の疑いがあります:\n' + [...new Set(problems)].join('\n')); process.exit(1); }
  console.log(`OK: ${files.length}ファイルとGit履歴に秘密情報は見つかりませんでした`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main();
