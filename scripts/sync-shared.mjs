// prompts/ の内容を Edge Functions から読める形（TypeScriptモジュール）に同期する。
// Edge Function のデプロイは supabase/functions/ 配下しか含まないため。
// 使い方: node scripts/sync-shared.mjs [--check]   （--check は差分があれば失敗）
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const promptsDir = path.join(root, 'prompts');
const out = path.join(root, 'supabase/functions/_shared/generated/prompts.ts');

export function render() {
  const prompts = {};
  for (const f of readdirSync(promptsDir).filter((f) => f.endsWith('.md')).sort()) {
    prompts[f.replace(/\.md$/, '')] = readFileSync(path.join(promptsDir, f), 'utf8');
  }
  const schema = JSON.parse(readFileSync(path.join(promptsDir, 'lesson-end-schema.json'), 'utf8'));
  const languages = JSON.parse(readFileSync(path.join(promptsDir, 'languages.json'), 'utf8'));
  const levels = {};
  const levelsDir = path.join(root, 'web/levels');
  for (const f of readdirSync(levelsDir).filter((f) => f.endsWith('.json')).sort()) levels[f.replace(/\.json$/, '')] = JSON.parse(readFileSync(path.join(levelsDir, f), 'utf8'));
  const interpretSchema = JSON.parse(readFileSync(path.join(promptsDir, 'interpret-schema.json'), 'utf8'));
  const photoSchema = JSON.parse(readFileSync(path.join(promptsDir, 'photo-schema.json'), 'utf8'));
  const levelTestSchema = JSON.parse(readFileSync(path.join(promptsDir, 'level-test-schema.json'), 'utf8'));
  const listenSchema = JSON.parse(readFileSync(path.join(promptsDir, 'listen-schema.json'), 'utf8'));
  return `// 自動生成: node scripts/sync-shared.mjs （直接編集しない。元は prompts/）
export const PROMPTS: Record<string, string> = ${JSON.stringify(prompts, null, 2)};
// deno-lint-ignore no-explicit-any
export const LESSON_END_SCHEMA: any = ${JSON.stringify(schema, null, 2)};
export const LANGUAGE_NAMES: Record<string, string> = ${JSON.stringify(languages, null, 2)};
// deno-lint-ignore no-explicit-any
export const LEVEL_TEST_SCHEMA: any = ${JSON.stringify(levelTestSchema, null, 2)};
// deno-lint-ignore no-explicit-any
export const INTERPRET_SCHEMA: any = ${JSON.stringify(interpretSchema, null, 2)};
// deno-lint-ignore no-explicit-any
export const PHOTO_SCHEMA: any = ${JSON.stringify(photoSchema, null, 2)};
// deno-lint-ignore no-explicit-any
export const LISTEN_SCHEMA: any = ${JSON.stringify(listenSchema, null, 2)};
// 元は web/levels/（画面と同じ定義）。vocab = そのレベルを修了する目安の習得語数
export const LEVELS: Record<string, { lv: number; stage: string; name: string; can: string; vocab: number; note: string }[]> = ${JSON.stringify(levels, null, 2)};
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = render();
  if (process.argv.includes('--check')) {
    if (!existsSync(out) || readFileSync(out, 'utf8') !== text) { console.error('generated/prompts.ts is out of date: run npm run sync'); process.exit(1); }
    console.log('generated/prompts.ts is up to date');
  } else {
    writeFileSync(out, text);
    console.log('wrote', path.relative(root, out));
  }
}
