// マスコット「チャーン」（タイの象）。表情は4種（happy=通常, joy=喜び, rest=眠い, cheer=応援）。
// 絵は web/mascot/*.png。差し替えるときは同名のPNG（正方形・透過）を置くだけでよい。
export const MOODS = ['happy', 'joy', 'rest', 'cheer'];
export const mascotSrc = (mood) => `mascot/${MOODS.includes(mood) ? mood : 'happy'}.png`;
