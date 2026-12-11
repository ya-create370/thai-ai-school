// リアルタイム音声会話（Gemini Live）。ブラウザからWebSocketで直接つなぎ、音声のまま会話する。
// 接続に使うのはサーバーが発行した一時トークンだけ（APIキーは出ない。先生の指示文もトークンに固定済み）。
import { bytesToB64, cleanTranscript, downsample, floatToPcm16, liveUsageTokens, pcm16ToFloat } from './speech.js';

const WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
const IN_RATE = 16000;
const OUT_RATE = 24000;

export const canLive = () => !!(navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext) && window.WebSocket);

const isMobile = () => /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
const ECHO_HOLD_MS = 700;          // 再生が終わってからマイクを戻すまでの余韻の時間
const LATE_TRANSCRIPT_MS = 800;    // 返事のあとに届く聞き取り文字を待つ時間
const MIC_GAIN = 2.5;   // スマホのマイクは入力が小さいので持ち上げる（クリップは floatToPcm16 が抑える）

/**
 * タップの直後（通信を待つ前）に呼ぶ。iPhoneは、ユーザー操作の中で音声を準備しないと音が出ない・遅れるため。
 * 戻り値を startLive に渡す。
 */
export function prepareLive() {
  const AC = window.AudioContext || window.webkitAudioContext;
  const ctx = new AC();
  ctx.resume?.();
  try { const b = ctx.createBuffer(1, 1, 24000); const s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0); } catch { /* 無音の再生に失敗しても続ける */ }
  const mobile = isMobile();
  const streamPromise = navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: !mobile, autoGainControl: true } });
  streamPromise.catch(() => {});
  return { ctx, streamPromise };
}

/**
 * 音声会話を始める。prepareLive() の結果を渡す。
 * handlers: onState(state)、onTurn({user, model, input, output})、onUser(text)、onModel(text)、onLevel(0〜1)、onLatency(ms)、onClose(reason)
 */
export async function startLive({ token, model, bargeIn = false, prepared }, handlers) {
  const { ctx, streamPromise } = prepared;
  await ctx.resume?.();
  let stream;
  try { stream = await streamPromise; } catch (e) { ctx.close(); throw Object.assign(new Error('mic_denied'), { cause: e }); }
  ctx.onstatechange = () => { if (ctx.state === 'suspended' || ctx.state === 'interrupted') ctx.resume?.(); };

  const ws = new WebSocket(`${WS_BASE}?access_token=${encodeURIComponent(token)}`);
  let quietUntil = 0, closed = false, ready = false, muted = false, lastMsgAt = Date.now(), speakingState = false;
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
    if (nextTime < ctx.currentTime + 0.02) nextTime = ctx.currentTime + 0.2;   // 途切れた（または最初）ときは少しためてから再生。モバイル回線の揺れで止まらないように
    src.start(nextTime); nextTime += buf.duration; speakingUntil = nextTime;
    sources.push(src); src.onended = () => { sources = sources.filter((x) => x !== src); };
    state('speaking'); speakingState = true;
  }

  // マイク → 16kHz PCM → 送信。先生が話している間は送らない（スピーカーの音の回り込みで先生の話が遮られるのを防ぐ）。
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const mute = ctx.createGain(); mute.gain.value = 0;
  src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
  proc.onaudioprocess = (e) => {
    if (!ready || closed || ws.readyState !== 1) return;
    const raw = e.inputBuffer.getChannelData(0); let sum = 0;
    for (let i = 0; i < raw.length; i += 8) sum += raw[i] * raw[i];
    const rms = Math.sqrt(sum / (raw.length / 8));
    handlers.onLevel?.(Math.min(1, rms * MIC_GAIN * 6));
    // 再生中と、再生が終わった直後（部屋の反響・スピーカーの余韻）は送らない。先生やお手本の声を自分の声と誤認するのを防ぐ
    if (!bargeIn && isPlaying()) quietUntil = Date.now() + ECHO_HOLD_MS;
    if (muted || (!bargeIn && Date.now() < quietUntil)) return;
    if (rms * MIC_GAIN > 0.02) { lastVoiceAt = Date.now(); awaiting = true; }   // 最後に声が出た時刻（遅れの計測用）
    const x = new Float32Array(raw.length); for (let i = 0; i < raw.length; i++) x[i] = raw[i] * MIC_GAIN;
    const pcm = floatToPcm16(downsample(x, ctx.sampleRate, IN_RATE));
    ws.send(JSON.stringify({ realtimeInput: { audio: { data: bytesToB64(pcm), mimeType: `audio/pcm;rate=${IN_RATE}` } } }));
  };

  const flushTurn = (u, mdlRaw) => {
    if (mdlRaw === undefined) { mdlRaw = modelText; modelText = ''; }
    const user = cleanTranscript(userText), mdl = cleanTranscript(mdlRaw);
    userText = '';
    const { input, output } = liveUsageTokens(u);
    if (user || mdl || input || output) handlers.onTurn?.({ user, model: mdl, input, output });
  };
  let lastUsage = null;

  ws.onopen = () => { state('connecting'); ws.send(JSON.stringify({ setup: { model: `models/${model}` } })); };
  ws.onmessage = async (ev) => {
    lastMsgAt = Date.now();
    let m; try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : await ev.data.text()); } catch { return; }
    if (m.setupComplete) { ready = true; state('listening'); handlers.onReady?.(); }
    if (m.usageMetadata) lastUsage = m.usageMetadata;
    const sc = m.serverContent; if (!sc) return;
    if (sc.interrupted) { stopPlayback(); }
    if (sc.inputTranscription?.text) { userText += sc.inputTranscription.text; handlers.onUser?.(cleanTranscript(userText)); }
    if (sc.outputTranscription?.text) { modelText += sc.outputTranscription.text; handlers.onModel?.(cleanTranscript(modelText)); }
    for (const p of sc.modelTurn?.parts || []) if (p.inlineData?.data) play(p.inlineData.data);
    if (sc.turnComplete) {
      const u = lastUsage; lastUsage = null; speakingState = false; state('listening');
      // 聞き取った文字は返事より遅れて届くことがある。次の発話に混ざらないよう、先生の分を確保して少し待つ
      const mdl = modelText; modelText = '';
      if (userText) flushTurn(u, mdl); else setTimeout(() => { if (!closed) flushTurn(u, mdl); }, LATE_TRANSCRIPT_MS);
    }
  };
  // 見張り: 返事の途中で通信が6秒止まったら、固まったままにせず聞く状態へ戻す（再生が終わっていることが条件）
  const watchdog = setInterval(() => {
    if (closed) return;
    if (speakingState && !isPlaying() && Date.now() - lastMsgAt > 6000) {
      speakingState = false; if (userText || modelText || lastUsage) flushTurn(lastUsage); lastUsage = null; state('listening');
    }
  }, 1500);
  const finish = (reason) => {
    clearInterval(watchdog);
    if (closed) return; closed = true;
    try { proc.onaudioprocess = null; src.disconnect(); proc.disconnect(); mute.disconnect(); } catch { /* 切断済み */ }
    try { stream.getTracks().forEach((t) => t.stop()); } catch { /* 停止済み */ }
    stopPlayback(); try { ws.close(); } catch { /* 切断済み */ } try { ctx.close(); } catch { /* 停止済み */ }
    handlers.onClose?.(reason);
  };
  ws.onclose = (e) => finish(ready ? 'closed' : `connect_failed:${e.code}`);
  ws.onerror = () => { /* onclose で処理 */ };
  return {
    mute: (b) => { muted = !!b; if (!b) quietUntil = Date.now() + ECHO_HOLD_MS; },                                                    // 端末の声（お手本）を再生している間はマイクを送らない
    whenIdle: (cb) => setTimeout(() => { if (!closed) cb(); }, Math.max(0, (speakingUntil - ctx.currentTime) * 1000) + 150),   // 先生の声が終わってから呼ぶ
    // 録音済みの音声（wav等）を、Liveと同じ音声経路で再生する。iPhoneは、マイクを開いたままだと端末の読み上げが鳴らないことがあるため
    playBuffer: async (ab) => {
      const buf = await ctx.decodeAudioData(ab.slice(0));
      await new Promise((resolve) => {
        const src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
        const guard = setTimeout(resolve, buf.duration * 1000 + 800);
        src.onended = () => { clearTimeout(guard); resolve(); };
        src.start();
      });
    },
    stop: () => { if (userText || modelText || lastUsage) flushTurn(lastUsage); finish('user'); } };
}
