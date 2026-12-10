// ローカル検証用: PGlite（WASM版Postgres）にマイグレーションを流し、tests/rls.test.sql を実行する。
// 本物のSupabaseではないため、本番での再実行（tests/rls.test.sql）も必ず行うこと。
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const db = new PGlite();
await db.exec(readFileSync(path.join(root, 'tests/shim/supabase_shim.sql'), 'utf8'));
for (const f of readdirSync((process.env.MIGRATIONS_DIR || path.join(root, 'supabase/migrations'))).sort()) {
  await db.exec(readFileSync(path.join(process.env.MIGRATIONS_DIR || path.join(root, 'supabase/migrations'), f), 'utf8'));
  console.log('applied', f);
}
try {
  const res = await db.exec(readFileSync(path.join(root, 'tests/rls.test.sql'), 'utf8'));
  const last = res[res.length - 1]?.rows?.[0];
  console.log(last?.result ?? JSON.stringify(res.at(-1)));
  process.exit(last?.result === 'RLS TESTS PASSED' ? 0 : 1);
} catch (e) {
  console.error('RLS TEST FAILED:', e.message);
  process.exit(1);
}
