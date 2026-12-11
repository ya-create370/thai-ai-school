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

/** Gemini への POST（429/503 のときは少し待って1回だけやり直す）。本文はログに出さない。 */
async function postGemini(model: string, body: unknown): Promise<Response> {
  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) throw new AiError('ai_not_configured');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  let res: Response | undefined;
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
  if (!res || !res.ok) throw new AiError(`ai_http_${res?.status ?? 0}`, res?.status);
  return res;
}

export const callModel: CallModel = async (req) => {
  if (CONFIG.AI.provider !== 'gemini') throw new AiError(`unsupported_provider:${CONFIG.AI.provider}`);
  const body = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: req.messages.map((m) => ({ role: m.role, parts: [{ text: m.text }] })),
    generationConfig: {
      maxOutputTokens: req.maxOutputTokens,
      temperature: CONFIG.AI.temperature,
      ...(CONFIG.AI.thinkingBudget !== null ? { thinkingConfig: { thinkingBudget: CONFIG.AI.thinkingBudget } } : {}),
      ...(req.json ? { responseMimeType: 'application/json' } : {}),
    },
  };
  const res = await postGemini(CONFIG.AI.model, body);
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('');
  const u = data?.usageMetadata ?? {};
  const inputTokens = Number(u.promptTokenCount ?? 0);
  const outputTokens = Number(u.candidatesTokenCount ?? 0) + Number(u.thoughtsTokenCount ?? 0);
  if (!text) throw new AiError('ai_empty_response');
  return { text, inputTokens, outputTokens };
};

export interface TtsResponse { audioBase64: string; mimeType: string; inputTokens: number; outputTokens: number }
export type CallTts = (text: string) => Promise<TtsResponse>;

export const callTts: CallTts = async (text) => {
  const body = {
    contents: [{ parts: [{ text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: CONFIG.TTS.voice } } },
    },
  };
  const res = await postGemini(CONFIG.TTS.model, body);
  const data = await res.json();
  const part = data?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
  if (!part?.data) throw new AiError('ai_empty_response');
  const u = data?.usageMetadata ?? {};
  return { audioBase64: part.data, mimeType: part.mimeType ?? 'audio/wav',
    inputTokens: Number(u.promptTokenCount ?? 0), outputTokens: Number(u.candidatesTokenCount ?? 0) };
};

export type CallTranscribe = (a: { audioBase64: string; mime: string; prompt: string }) => Promise<{ text: string; inputTokens: number; outputTokens: number }>;

/** 録音をAIで文字起こしする（言語は自動判別）。 */
export const callTranscribe: CallTranscribe = async ({ audioBase64, mime, prompt }) => {
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }, { inlineData: { mimeType: mime, data: audioBase64 } }] }],
    generationConfig: { maxOutputTokens: CONFIG.LIMITS.MAX_OUTPUT_TOKENS_LISTEN, temperature: 0 },
  };
  const res = await postGemini(CONFIG.AI.model, body);
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('').trim();
  const u = data?.usageMetadata ?? {};
  return { text, inputTokens: Number(u.promptTokenCount ?? 0), outputTokens: Number(u.candidatesTokenCount ?? 0) };
};

export interface MediaRequest { system: string; text: string; media: { mime: string; data: string }; maxOutputTokens: number; json?: boolean }
export type CallMedia = (req: MediaRequest) => Promise<ModelResponse>;

/** 音声・画像つきの呼び出し（通訳・写真で学ぶ）。メディアの中身はログに出さない。 */
export const callMedia: CallMedia = async (req) => {
  const body = {
    systemInstruction: { parts: [{ text: req.system }] },
    contents: [{ role: 'user', parts: [{ text: req.text }, { inlineData: { mimeType: req.media.mime, data: req.media.data } }] }],
    generationConfig: {
      maxOutputTokens: req.maxOutputTokens, temperature: 0.2,
      ...(CONFIG.AI.thinkingBudget !== null ? { thinkingConfig: { thinkingBudget: CONFIG.AI.thinkingBudget } } : {}),
      ...(req.json ? { responseMimeType: 'application/json' } : {}),
    },
  };
  const res = await postGemini(CONFIG.AI.model, body);
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('').trim();
  const u = data?.usageMetadata ?? {};
  return { text, inputTokens: Number(u.promptTokenCount ?? 0), outputTokens: Number(u.candidatesTokenCount ?? 0) + Number(u.thoughtsTokenCount ?? 0) };
};

export type CreateLiveToken = (a: { system: string; expireSeconds: number; languageCode?: string; hearCodes?: string[] }) => Promise<{ token: string }>;

/** ブラウザ用の一時トークンを発行する。モデル・声・先生の指示文はトークンに固定し、ブラウザ側では変えられない。 */
export const createLiveToken: CreateLiveToken = async ({ system, expireSeconds, languageCode, hearCodes }) => {
  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) throw new AiError('missing_api_key', 500);
  const now = Date.now();
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
    method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({
      uses: 1,
      expireTime: new Date(now + expireSeconds * 1000).toISOString(),
      newSessionExpireTime: new Date(now + 60_000).toISOString(),
      bidiGenerateContentSetup: {
        model: `models/${CONFIG.LIVE.model}`,
        generationConfig: { responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: CONFIG.LIVE.voice } }, ...(languageCode ? { languageCode } : {}) } },
        systemInstruction: { parts: [{ text: system }] },
        // 聞き取る言語を母語・学習言語に限る（タイ語がベトナム語などに聞こえる誤認の対策）
        inputAudioTranscription: hearCodes?.length ? { languageCodes: hearCodes } : {}, outputAudioTranscription: {},
        // 話し終わりの判定を速くする（既定は約0.8秒の無音待ち）
        realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: CONFIG.LIVE.SILENCE_MS,
          endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH', startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH' } },
      },
    }),
  });
  if (!res.ok) throw new AiError(`ai_http_${res.status}`, res.status);
  const j = await res.json();
  if (!j?.name) throw new AiError('ai_no_token', 502);
  return { token: String(j.name) };
};
