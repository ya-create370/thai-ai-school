// AI呼び出し層。提供元・モデルは config.ts で差し替える。APIキーは Edge Function のシークレットだけから読む。
import { CONFIG } from './config.ts';

export interface ModelMessage { role: 'user' | 'model'; text: string }
export interface ModelRequest { system: string; messages: ModelMessage[]; maxOutputTokens: number; json?: boolean }
export interface ModelResponse { text: string; inputTokens: number; outputTokens: number }
export type CallModel = (req: ModelRequest) => Promise<ModelResponse>;

export class AiError extends Error {
  httpStatus?: number;
  constructor(message: string, httpStatus?: number) { super(message); this.httpStatus = httpStatus; }
}

// deno-lint-ignore no-explicit-any
declare const Deno: any;

export const callModel: CallModel = async (req) => {
  if (CONFIG.AI.provider !== 'gemini') throw new AiError(`unsupported_provider:${CONFIG.AI.provider}`);
  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) throw new AiError('ai_not_configured');

  const body = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: req.messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
    generationConfig: {
      maxOutputTokens: req.maxOutputTokens,
      temperature: CONFIG.AI.temperature,
      thinkingConfig: { thinkingBudget: 0 },
      ...(req.json ? { responseMimeType: 'application/json' } : {}),
    },
  };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${CONFIG.AI.model}:generateContent`;
  let res: Response | undefined;
  // 混雑・回数上限（429/503）のときは少し待って1回だけやり直す
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(CONFIG.AI.timeoutMs),
      });
    } catch (_e) {
      throw new AiError('ai_unreachable');
    }
    if (res.ok || (res.status !== 429 && res.status !== 503) || attempt === 1) break;
    await new Promise((r) => setTimeout(r, 2500));
  }
  if (!res || !res.ok) throw new AiError(`ai_http_${res?.status ?? 0}`, res?.status);   // 本文はログに出さない
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('');
  const u = data?.usageMetadata ?? {};
  const inputTokens = Number(u.promptTokenCount ?? 0);
  const outputTokens = Number(u.candidatesTokenCount ?? 0) + Number(u.thoughtsTokenCount ?? 0);
  if (!text) throw new AiError('ai_empty_response');
  return { text, inputTokens, outputTokens };
};
