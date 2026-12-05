/** Markup helpers for the battle HUD and result screen (kept out of game.ts). */

/** Laurel-wreathed shield crest for the result screen. */
export function crestSVG(kind: 'win' | 'lose' | 'draw'): string {
  const leaves: string[] = [];
  // one branch of the wreath, mirrored for the other side
  for (let i = 0; i < 8; i++) {
    const t = i / 7;
    const a = ((105 + t * 120) * Math.PI) / 180; // from the bottom round to the upper left
    const r = 44;
    const cx = 60 + Math.cos(a) * r;
    const cy = 54 + Math.sin(a) * r;
    const rot = (a * 180) / Math.PI + 90 + 32;
    const s = 1 - t * 0.35;
    leaves.push(`<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${(8.5 * s).toFixed(1)}" ry="${(3.6 * s).toFixed(1)}" transform="rotate(${rot.toFixed(0)} ${cx.toFixed(1)} ${cy.toFixed(1)})"/>`);
  }
  const branch = `<g fill="url(#lf)" stroke="#4a2a07" stroke-width=".8">${leaves.join('')}</g>`;
  const pal =
    kind === 'win'
      ? { rim: ['#fff4cf', '#e6aa45', '#7a4512', '#ffd98a'], face: ['#3a3488', '#141238'], leaf: ['#fff1c0', '#d79a3a'] }
      : kind === 'lose'
        ? { rim: ['#ffd0d6', '#b02a40', '#4a0816', '#e0606e'], face: ['#4a1024', '#16040c'], leaf: ['#9a8a8a', '#4a3a3e'] }
        : { rim: ['#f0ecff', '#9a90d0', '#3a3270', '#d8d0ff'], face: ['#2e2a70', '#100e30'], leaf: ['#dcd6f0', '#7a72a8'] };
  const icon =
    kind === 'win'
      ? '<path d="M45 64l4-15 6 6 5-10 5 10 6-6 4 15z" fill="url(#ic)" stroke="#5a3006" stroke-width="1.2" stroke-linejoin="round"/><circle cx="60" cy="43" r="2.6" fill="#fff4cf"/><circle cx="48.5" cy="47.5" r="2" fill="#fff4cf"/><circle cx="71.5" cy="47.5" r="2" fill="#fff4cf"/>'
      : kind === 'lose'
        ? '<path d="M60 36v36M52 46h16" stroke="#e8c0c4" stroke-width="3.2" stroke-linecap="round"/><path d="M53 31l9 13-6 6 9 12" fill="none" stroke="#16040c" stroke-width="2.4" stroke-linejoin="round"/>'
        : '<path d="M48 44l24 24M72 44L48 68" stroke="#e6e0ff" stroke-width="3.4" stroke-linecap="round"/><circle cx="60" cy="56" r="4" fill="#e6e0ff"/>';
  return `<svg viewBox="0 0 120 110" aria-hidden="true">
    <defs>
      <linearGradient id="lf" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${pal.leaf[0]}"/><stop offset="1" stop-color="${pal.leaf[1]}"/></linearGradient>
      <linearGradient id="rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.rim[0]}"/><stop offset=".45" stop-color="${pal.rim[1]}"/><stop offset=".7" stop-color="${pal.rim[2]}"/><stop offset="1" stop-color="${pal.rim[3]}"/></linearGradient>
      <radialGradient id="fc" cx=".5" cy=".3" r=".8"><stop offset="0" stop-color="${pal.face[0]}"/><stop offset="1" stop-color="${pal.face[1]}"/></radialGradient>
      <linearGradient id="ic" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fffaf0"/><stop offset=".5" stop-color="#ffd66e"/><stop offset="1" stop-color="#c97414"/></linearGradient>
    </defs>
    ${branch}<g transform="translate(120 0) scale(-1 1)">${branch}</g>
    <path d="M60 18l30 10v26c0 20-13 34-30 42-17-8-30-22-30-42V28z" fill="url(#rim)" stroke="#2a1606" stroke-width="1.2"/>
    <path d="M60 24l24 8v22c0 16-10 28-24 35-14-7-24-19-24-35V32z" fill="url(#fc)"/>
    <path d="M60 24l24 8v6L60 30 36 38v-6z" fill="#fff" opacity=".12"/>
    ${icon}
    <path d="M60 6l5 6-5 6-5-6z" fill="url(#rim)" stroke="#2a1606" stroke-width="1"/>
  </svg>`;
}

/** Drifting motes (rising embers on a win, falling ash on a loss). */
export function motes(n = 18): string {
  let h = '';
  for (let i = 0; i < n; i++) {
    const left = Math.random() * 100;
    const s = 3 + Math.random() * 5;
    const d = 3.5 + Math.random() * 4;
    const dl = -Math.random() * d;
    const x = (Math.random() - 0.5) * 80;
    h += `<i style="left:${left.toFixed(1)}%;--s:${s.toFixed(1)}px;--d:${d.toFixed(2)}s;--dl:${dl.toFixed(2)}s;--x:${x.toFixed(0)}px"></i>`;
  }
  return h;
}

/** Counts every [data-count] number up from 0 with an ease-out. */
export function countUp(root: HTMLElement, delay = 700, dur = 1000) {
  const els = [...root.querySelectorAll<HTMLElement>('[data-count]')];
  const start = performance.now() + delay;
  const step = (now: number) => {
    const k = Math.max(0, Math.min(1, (now - start) / dur));
    const e = 1 - Math.pow(1 - k, 3);
    for (const el of els) el.textContent = Math.round(Number(el.dataset.count) * e).toLocaleString();
    if (k < 1 && root.isConnected) requestAnimationFrame(step);
  };
  for (const el of els) el.textContent = '0';
  requestAnimationFrame(step);
}
