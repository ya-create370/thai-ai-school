import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { callMedia, callModel, callTranscribe, callTts, createLiveToken } from './ai.ts';
import { CONFIG } from './config.ts';
import type { Deps, Reply } from './handlers.ts';
import { createRepo } from './repo.ts';

// deno-lint-ignore no-explicit-any
declare const Deno: any;

// 本番では公開ドメインに絞ること（README参照）。ALLOWED_ORIGIN シークレットで指定する。
const cors = () => ({
  'access-control-allow-origin': Deno.env.get('ALLOWED_ORIGIN') || '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(), 'content-type': 'application/json' } });

/** 認証→Deps組み立て→ハンドラ実行の共通処理。内部エラーの詳細は返さない。 */
export function serve(run: (d: Deps, body: Record<string, unknown>) => Promise<Reply>) {
  Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors() });
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    try {
      const auth = req.headers.get('Authorization') ?? '';
      const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!,
        { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
      const { data, error } = await sb.auth.getUser(auth.replace(/^Bearer\s+/i, ''));
      if (error || !data?.user) return json(401, { error: 'unauthorized' });
      const body = await req.json().catch(() => ({}));
      const deps: Deps = { repo: createRepo(sb, data.user.id), callModel, callTts, callTranscribe, callMedia, createLiveToken, now: () => new Date(), modelName: CONFIG.AI.model };
      const r = await run(deps, body);
      return json(r.status, r.body);
    } catch (e) {
      console.error('internal_error', e instanceof Error ? e.message : 'unknown');
      return json(500, { error: 'internal_error' });
    }
  });
}
