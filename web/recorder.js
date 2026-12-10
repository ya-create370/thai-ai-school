// マイク録音（ブラウザ専用）。話し終わりを無音で検知し、16kHz・16bitのWAV(base64)を返す。
import { bytesToB64, downsample, floatToPcm16, makeVad, pcmToWav } from './speech.js';

let stream = null;
let ctx = null;
const TARGET_RATE = 16000;

/** マイクを開く（授業中は開いたままにして、許可の確認を繰り返さない）。ユーザー操作の中で呼ぶこと。 */
export async function openMic() {
  if (stream && stream.active) return;
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
}

export function closeMic() {
  try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* 停止済み */ }
  stream = null;
  try { ctx?.close(); } catch { /* 停止済み */ }
  ctx = null;
}

export const canRecord = () => !!(navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext));

/** 1回分の発話を録音する。{ promise, cancel }。promise は { audio: base64 } か、無音・中断なら null。 */
export function recordUtterance() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!ctx || ctx.state === 'closed') ctx = new AC();
  ctx.resume?.();
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const mute = ctx.createGain(); mute.gain.value = 0;                 // 自分の声をスピーカーへ戻さない
  src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);

  const vad = makeVad({ chunkSec: 4096 / ctx.sampleRate });
  const chunks = []; const pre = [];
  let finished = false, resolveFn;
  const promise = new Promise((res) => { resolveFn = res; });

  const finish = (value) => {
    if (finished) return; finished = true;
    try { proc.onaudioprocess = null; src.disconnect(); proc.disconnect(); mute.disconnect(); } catch { /* 切断済み */ }
    resolveFn(value);
  };
  proc.onaudioprocess = (e) => {
    if (finished) return;
    const data = new Float32Array(e.inputBuffer.getChannelData(0));
    let sum = 0; for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const state = vad.feed(Math.sqrt(sum / data.length));
    if (vad.speaking) { if (pre.length) chunks.push(...pre.splice(0)); chunks.push(data); }
    else { pre.push(data); if (pre.length > 3) pre.shift(); }          // 話し始めの頭が切れないよう少し遡る
    if (state === 'timeout') finish(null);
    if (state === 'end') {
      let total = 0; for (const c of chunks) total += c.length;
      const all = new Float32Array(total); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
      const wav = pcmToWav(floatToPcm16(downsample(all, ctx.sampleRate, TARGET_RATE)), TARGET_RATE);
      finish({ audio: bytesToB64(wav) });
    }
  };
  return { promise, cancel: () => finish(null) };
}
