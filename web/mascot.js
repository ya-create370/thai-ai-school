// マスコット（学習言語ごとに別のキャラクター。タイ語＝象「チャーン」、日本語＝招き猫「マネキ」）。表情は4種（happy=通常, joy=喜び, rest=眠い, cheer=応援）。
// 絵は web/<MASCOT_DIR>/*.png。差し替えるときは同名のPNG（正方形・透過）を置くだけでよい。
export const MOODS = ['happy', 'joy', 'rest', 'cheer'];
// 絵の置き場所は、学習言語ごとに設定（web/config.js の MASCOT_DIR）。既定は mascot/
export const mascotSrc = (mood, dir = 'mascot') => `${dir}/${MOODS.includes(mood) ? mood : 'happy'}.png`;

// レベル1〜21 → 衣装の段階1〜7（3レベルごと）。段階ごとの絵は web/mascot/t<段階>/<表情>.png。無ければ基本の絵を使う。
export const tierOf = (lv) => Math.min(7, Math.max(1, Math.ceil((Number(lv) || 1) / 3)));
export const mascotTierSrc = (mood, tier, dir = 'mascot') => `${dir}/t${tier}/${MOODS.includes(mood) ? mood : 'happy'}.png`;
