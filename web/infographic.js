// 学習レポートを1枚の図解（SVG）にする。文言は呼び出し側（i18n）から渡す。画像生成AIは使わない（追加費用なし）。
export const W = 1080;   // 高さは内容に合わせて決める（切れない）
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cut = (s, n) => { const a = [...String(s ?? '')]; return a.length > n ? `${a.slice(0, n - 1).join('')}…` : a.join(''); };
const FONT = "'Hiragino Sans','Noto Sans JP','Sarabun','Thonburi','Noto Sans Thai',sans-serif";

/**
 * r: buildReport() の結果。
 * L: ラベル { app, title, period, date, cheer, lessons, newWords, mastered, due, newList, weak, kinds, none, kindNames }
 * mascot: PNGのdata URI（画像として保存するとき外部ファイルを読めないため埋め込む）。無ければ象なし。
 */
export function infographicSvg(r, L, mascot) {
  const tile = (x, n, label, color) => `<g transform="translate(${x},420)"><rect width="230" height="150" rx="24" fill="#fff" stroke="#e4e0d3"/><rect width="230" height="10" rx="5" fill="${color}"/><text x="115" y="90" text-anchor="middle" font-size="64" font-weight="800" fill="#14534D">${esc(n)}</text><text x="115" y="128" text-anchor="middle" font-size="24" fill="#5b6b67">${esc(label)}</text></g>`;
  const tiles = [[L.lessons, r.lessonCount, '#14534D'], [L.newWords, r.newWords.length, '#B5892E'], [L.mastered, r.mastered, '#C93B3B'], [L.due, r.due, '#5b6b67']]
    .map(([label, n, c], i) => tile(60 + i * 245, n, label, c)).join('');
  const head = (y, text) => `<text x="60" y="${y}" font-size="32" font-weight="700" fill="#14534D">${esc(text)}</text>`;

  let y = 650; const parts = [];
  parts.push(head(y, L.newList)); y += 24;
  const shown = r.newWords.slice(0, 12);
  if (shown.length) {
    parts.push(shown.map((v, i) => `<g transform="translate(${60 + (i % 3) * 320},${y + Math.floor(i / 3) * 88})"><rect width="304" height="76" rx="16" fill="#fff" stroke="#e4e0d3"/><text x="16" y="35" font-size="28" font-weight="700" fill="#14534D">${esc(cut(v.term, 14))}</text><text x="16" y="63" font-size="21" fill="#5b6b67">${esc(cut(v.meaning, 16))}</text></g>`).join(''));
    y += Math.ceil(shown.length / 3) * 88 + 30;
  } else { parts.push(`<text x="60" y="${y + 36}" font-size="24" fill="#5b6b67">${esc(L.none)}</text>`); y += 80; }

  const weak = r.weak.slice(0, 3);
  if (weak.length) {
    parts.push(head(y + 20, L.weak));
    parts.push(weak.map((v, i) => `<text x="60" y="${y + 70 + i * 44}" font-size="26" fill="#14534D"><tspan font-weight="700">${esc(cut(v.term, 14))}</tspan><tspan fill="#5b6b67" font-size="22">　${esc(cut(v.meaning, 18))}</tspan></text>`).join(''));
    y += 70 + weak.length * 44 + 20;
  }
  let end = y;
  const kinds = Object.entries(r.categories).sort((a, b) => b[1] - a[1]).slice(0, 4);
  if (kinds.length) {
    const max = Math.max(1, ...kinds.map((k) => k[1]));
    parts.push(head(y + 20, L.kinds));
    parts.push(kinds.map(([k, n], i) => { const w = Math.round((n / max) * 520); return `<g transform="translate(60,${y + 50 + i * 50})"><text y="30" font-size="24" fill="#14534D">${esc(L.kindNames[k] || k)}</text><rect x="170" y="6" width="${w}" height="30" rx="15" fill="#B5892E"/><text x="${170 + w + 12}" y="30" font-size="24" fill="#5b6b67">${n}</text></g>`; }).join(''));
    end = y + 50 + kinds.length * 50;
  }
  const H = Math.max(1100, end + 110);

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}">
<rect width="${W}" height="${H}" fill="#f7f6f2"/>
<rect width="${W}" height="390" fill="#14534D"/><rect y="384" width="${W}" height="6" fill="#B5892E"/>
<text x="60" y="100" font-size="30" font-weight="700" fill="#E9C46A">${esc(L.app)}</text>
<text x="60" y="180" font-size="62" font-weight="800" fill="#fff">${esc(L.title)}</text>
<text x="60" y="236" font-size="28" fill="#cfe3dd">${esc(L.period)}　${esc(L.date)}</text>
${L.level ? `<text x="60" y="290" font-size="34" font-weight="800" fill="#E9C46A">${esc(L.level)}</text>` : ''}
<text x="60" y="350" font-size="28" fill="#f0d48a">${esc(cut(L.cheer, 24))}</text>
${mascot ? `<image href="${mascot}" xlink:href="${mascot}" x="700" y="20" width="340" height="340"/>` : ''}
${tiles}
${parts.join('\n')}
<text x="${W / 2}" y="${H - 36}" text-anchor="middle" font-size="22" fill="#8a948f">${esc(L.app)}</text>
</svg>`;
}
