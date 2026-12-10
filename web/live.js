// リアルタイム音声会話（Gemini Live）。ブラウザからWebSocketで直接つなぎ、音声のまま会話する。
// 接続に使うのはサーバーが発行した一時トークンだけ（APIキーは出ない。先生の指示文もトークンに固定済み）。
import { bytesToB64, cleanTranscript, downsample, floatToPcm16, liveUsageTokens, pcm16ToFloat } from './speech.js';

const WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
const IN_RATE = 16000;
const OUT_RATE = 24000;

export const canLive = () => !!(navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext) && window.WebSocket);

/**
 * 音声会話を始める。ユーザーのタップの中で呼ぶこと（iPhoneの音声再生・マイクの制約）。
 * handlers: onState(state) 'connecting'|'listening'|'speaking'、onTurn({user, model, input, output})、onUser(text)、onModel(text)、onClose(reason)
 */
export async function startLive({ token, model, bargeIn = false }, handlers) {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  await ctx.resume?.();
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) { ctx.close(); throw Object.assign(new Error('mic_denied'), { cause: e }); }

  const ws = new WebSocket(`${WS_BASE}?access_token=${encodeURIComponent(token)}`);
  let closed = false, ready = false;
  let userText = '', modelText = '';
  let sources = [], nextTime = 0, speakingUntil = 0, lastVoiceAt = 0, awaiting = false;

  const state = (s) => handlers.onState?.(s);
  const stopPlayback = () => { for (const s of sources) { try { s.stop(); } catch { /* 再生済み */ } } sources = []; nextTime = 0; speakingUntil = 0; };
  const isPlaying = () => ctx.currentTime < speakingUntil + 0.1;

  function play(b64) {
    if (awaiting && lastVoiceAt) { awaiting = false; handlers.onLatency?.(Date.now() - lastVoiceAt); }
    const bin = atob(b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const f = pcm16ToFloat(bytes);
    const buf = ctx.createBuffer(1, f.length, OUT_RATE); buf.copyToChannel(f, 0);
    const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
    nextTime = Math.max(ctx.currentTime + 0.03, nextTime);
    src.start(nextTime); nextTime += buf.duration; speakingUntil = nextTime;
    sources.push(src); src.onended = () => { sources = sources.filter((x) => x !== src); };
    state('speaking');
  }

  // マイク → 16kHz PCM → 送信。先生が話している間は送らない（スピーカーの音の回り込みで先生の話が遮られるのを防ぐ）。
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const mute = ctx.createGain(); mute.gain.value = 0;
  src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
  proc.onaudioprocess = (e) => {
    if (!ready || closed || ws.readyState !== 1) return;
    if (!bargeIn && isPlaying()) return;
    const d0 = e.inputBuffer.getChannelData(0); let sum = 0; for (let i = 0; i < d0.length; i += 8) sum += d0[i] * d0[i];
    if (Math.sqrt(sum / (d0.length / 8)) > 0.02) { lastVoiceAt = Date.now(); awaiting = true; }   // 最後に声が出た時刻（遅れの計測用）
    const pcm = floatToPcm16(downsample(new Float32Array(e.inputBuffer.getChannelData(0)), ctx.sampleRate, IN_RATE));
    ws.send(JSON.stringify({ realtimeInput: { audio: { data: bytesToB64(pcm), mimeType: `audio/pcm;rate=${IN_RATE}` } } }));
  };

  const flushTurn = (u) => {
    const user = cleanTranscript(userText), mdl = cleanTranscript(modelText);
    userText = ''; modelText = '';
    const { input, output } = liveUsageTokens(u);
    if (user || mdl || input || output) handlers.onTurn?.({ user, model: mdl, input, output });
  };
  let lastUsage = null;

  ws.onopen = () => { state('connecting'); ws.send(JSON.stringify({ setup: { model: `models/${model}` } })); };
  ws.onmessage = async (ev) => {
    let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text()); } catch { return; }
    if (m.setupComplete) { ready = true; state('listening'); handlers.onReady?.(); }
    if (m.usageMetadata) lastUsage = m.usageMetadata;
    const sc = m.serverContent; if (!sc) return;
    if (sc.interrupted) { stopPlayback(); }
    if (sc.inputTranscription?.text) { userText += sc.inputTranscription.text; handlers.onUser?.(cleanTranscript(userText)); }
    if (sc.outputTranscription?.text) { modelText += sc.outputTranscription.text; handlers.onModel?.(cleanTranscript(modelText)); }
    for (const p of sc.modelTurn?.parts || []) if (p.inlineData?.data) play(p.inlineData.data);
    if (sc.turnComplete) { const u = lastUsage; lastUsage = null; flushTurn(u); state('listening'); }
  };
  const finish = (reason) => {
    if (closed) return; closed = true;
    try { proc.onaudioprocess = null; src.disconnect(); proc.disconnect(); mute.disconnect(); } catch { /* 切断済み */ }
    try { stream.getTracks().forEach((t) => t.stop()); } catch { /* 停止済み */ }
    stopPlayback(); try { ws.close(); } catch { /* 切断済み */ } try { ctx.close(); } catch { /* 停止済み */ }
    handlers.onClose?.(reason);
  };
  ws.onclose = (e) => finish(ready ? 'closed' : `connect_failed:${e.code}`);
  ws.onerror = () => { /* onclose で処理 */ };
  return { stop: () => { if (userText || modelText || lastUsage) flushTurn(lastUsage); finish('user'); } };
}
