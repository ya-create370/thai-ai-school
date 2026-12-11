// マスコット「チャーン」（タイの象）。固定のSVG文字列（外部入力なし）。ChatGPT等で作った絵に差し替えるときは、このファイルだけ直す。
const MOODS = {
  happy: { eyes: '<circle cx="48" cy="54" r="3.6" fill="#1b2b28"/><circle cx="72" cy="54" r="3.6" fill="#1b2b28"/>', extra: '' },
  cheer: { eyes: '<path d="M43 55q5-8 10 0M67 55q5-8 10 0" stroke="#1b2b28" stroke-width="3" fill="none" stroke-linecap="round"/>', extra: '<path d="M16 20l3 7 7 3-7 3-3 7-3-7-7-3 7-3zM104 14l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#E9C46A"/>' },
  rest: { eyes: '<path d="M43 54q5 6 10 0M67 54q5 6 10 0" stroke="#1b2b28" stroke-width="3" fill="none" stroke-linecap="round"/>', extra: '<text x="92" y="24" font-size="14" fill="#E9C46A" font-weight="700">z</text><text x="102" y="14" font-size="10" fill="#E9C46A" font-weight="700">z</text>' },
};

export function mascotSvg(mood = 'happy') {
  const m = MOODS[mood] || MOODS.happy;
  return `<svg viewBox="0 0 120 120" role="img" aria-label="マスコットのチャーン" xmlns="http://www.w3.org/2000/svg">
<circle cx="26" cy="58" r="19" fill="#BFD8D1"/><circle cx="94" cy="58" r="19" fill="#BFD8D1"/>
<circle cx="26" cy="58" r="11" fill="#F2B8B0" opacity=".7"/><circle cx="94" cy="58" r="11" fill="#F2B8B0" opacity=".7"/>
<path d="M60 70v18q0 12 12 12q9 0 9-9" stroke="#E4EFEB" stroke-width="15" fill="none" stroke-linecap="round"/>
<ellipse cx="60" cy="56" rx="33" ry="31" fill="#E4EFEB"/>
<path d="M36 38Q60 22 84 38" stroke="#B5892E" stroke-width="7" fill="none" stroke-linecap="round"/>
<path d="M60 26l5 6-5 6-5-6z" fill="#E9C46A" stroke="#B5892E" stroke-width="1.5"/>
${m.eyes}
<ellipse cx="40" cy="66" rx="6" ry="4" fill="#F2B8B0" opacity=".8"/><ellipse cx="80" cy="66" rx="6" ry="4" fill="#F2B8B0" opacity=".8"/>
${m.extra}</svg>`;
}
