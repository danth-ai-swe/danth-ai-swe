// Draws every card (light + dark) into profile/cards/ and writes README.md.
// SVG + CSS keyframes only: GitHub READMEs run no JavaScript.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';

const dir = new URL('.', import.meta.url);
const cfg = JSON.parse(await readFile(new URL('config.json', dir), 'utf8'));
const dataFile = new URL('data/github.json', dir);
const real = existsSync(dataFile);
const data = real ? JSON.parse(await readFile(dataFile, 'utf8')) : sampleData();

const L = 12; // loop length, seconds
const FONT = `JBM,'JetBrains Mono',ui-monospace,SFMono-Regular,Consolas,Menlo,monospace`;
// light = printed paper with grain, dark = neon terminal with scanlines and glow
const THEMES = {
  light: { name: 'light', bg: '#fbf8f1', fg: '#22201c', muted: '#6b6457', border: '#e3dccb', panel: '#f3eee2', empty: '#e9e2d1', glow: '' },
  dark: { name: 'dark', bg: '#0a0d12', fg: '#e6edf3', muted: '#8b949e', border: '#262c36', panel: '#121720', empty: '#1a2029', glow: ' filter="url(#glow)"' },
};

// ---------- helpers ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const toHex = rgb => '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * t));
const lum = h => { const [r, g, b] = hex(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const shades = t => [0.3, 0.5, 0.75, 1].map(k => mix(t.bg, cfg.accent, k)); // contribution levels 1..4
const short = n => n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n);
const f = n => +n.toFixed(1);
let seed = 7; // fixed seed: cards only change when data changes
const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

// n staggered classes `${p}0..${p}{n-1}`: appear between from%..to% of the loop, hold, fade out at the end.
function stagger(p, n, from, to, kind = 'fade') {
  const hidden = { fade: 'opacity:0', pop: 'opacity:0;transform:scale(.3)' }[kind];
  const shown = { fade: 'opacity:1', pop: 'opacity:1;transform:scale(1)' }[kind];
  let css = kind === 'fade' ? '' : `.${p}{transform-box:fill-box;transform-origin:50% 50%}`;
  for (let i = 0; i < n; i++) {
    const a = +(from + ((to - from) * i) / Math.max(1, n - 1)).toFixed(2);
    css += `@keyframes ${p}${i}{0%,${a}%{${hidden}}${+(a + 3).toFixed(2)}%,90%{${shown}}96%,100%{${hidden}}}.${p}${i}{animation:${p}${i} ${L}s ease-out infinite}`;
  }
  return css;
}

function card(w, h, t, body, css = '', title = '') {
  const head = title ? `<circle cx="22" cy="22" r="5" fill="#ff5f57"/><circle cx="38" cy="22" r="5" fill="#febc2e"/><circle cx="54" cy="22" r="5" fill="#28c840"/><text x="72" y="27" font-size="13" fill="${t.muted}">${esc(title)}</text>` : '';
  const sample = real ? '' : `<text x="${w - 16}" y="${h - 12}" font-size="11" text-anchor="end" fill="${cfg.accent}">Sample data</text>`;
  const defs = `<defs><clipPath id="clip"><rect width="${w}" height="${h}" rx="12"/></clipPath>`
    + (t.name === 'dark'
      ? `<filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`
        + `<pattern id="scan" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="1" fill="#ffffff" opacity=".035"/></pattern>`
        + `<linearGradient id="band" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${cfg.accent}" stop-opacity="0"/><stop offset=".5" stop-color="${cfg.accent}" stop-opacity=".09"/><stop offset="1" stop-color="${cfg.accent}" stop-opacity="0"/></linearGradient>`
      : `<filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter>`)
    + '</defs>';
  const under = t.name === 'light' ? `<rect width="${w}" height="${h}" filter="url(#grain)" opacity=".06" clip-path="url(#clip)"/>` : '';
  const over = t.name === 'dark' ? `<g clip-path="url(#clip)"><rect width="${w}" height="${h}" fill="url(#scan)"/><rect class="band" y="-90" width="${w}" height="90" fill="url(#band)"/></g>` : '';
  const fx = `@keyframes band{0%{transform:translateY(0)}100%{transform:translateY(${h + 180}px)}}.band{animation:band 7s linear infinite}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}"><style>/*FONT*/text{font-family:${FONT}}${fx}${css}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>${defs}<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="12" fill="${t.bg}" stroke="${t.border}"/>${under}${head}${body}${over}${sample}</svg>`;
}

// Embeds only the JetBrains Mono glyphs a card uses.
const fontDir = new URL('../node_modules/@fontsource/jetbrains-mono/files/', dir);
const fonts = { 400: await readFile(new URL('jetbrains-mono-latin-400-normal.woff2', fontDir)), 700: await readFile(new URL('jetbrains-mono-latin-700-normal.woff2', fontDir)) };
async function embedFont(svg) {
  const text = (svg.replace(/<style>[\s\S]*?<\/style>/, '').match(/>[^<]+</g) ?? []).join('')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const chars = [...new Set(text)].join('');
  let face = '';
  for (const w of svg.includes('font-weight="700"') ? [400, 700] : [400]) {
    const sub = await subsetFont(fonts[w], chars, { targetFormat: 'woff2' });
    face += `@font-face{font-family:JBM;font-weight:${w};src:url(data:font/woff2;base64,${sub.toString('base64')}) format('woff2')}`;
  }
  return svg.replace('/*FONT*/', face);
}

// 5x7 pixel font, each row is 5 bits
const GLYPHS = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 17, 25, 21, 19, 17, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4], W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 17, 10, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31], ' ': [0, 0, 0, 0, 0, 0, 0],
};

// ---------- cards ----------
const avatarPx = await (async () => {
  const { left, top, size } = cfg.avatarCrop;
  const img = sharp(fileURLToPath(new URL('avatar.jpg', dir))).rotate();
  const crop = size ? img.extract({ left, top, width: size, height: size }) : img;
  return crop.resize(40, 40, { fit: 'cover', position: 'attention' }).removeAlpha().raw().toBuffer();
})();

function header(t) {
  seed = 7;
  // 1. avatar: every pixel flies in from a random spot, then a scan line sweeps it and it glitches once
  let av = '';
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
    const i = (y * 40 + x) * 3;
    const c = toHex([avatarPx[i], avatarPx[i + 1], avatarPx[i + 2]].map(v => Math.round(v / 16) * 16));
    const ang = rand() * Math.PI * 2, dist = 120 + rand() * 260;
    const d = ((x + y) / 78) * 1.3 + rand() * 0.25;
    av += `<rect class="px" x="${36 + x * 5.5}" y="${36 + y * 5.5}" width="5" height="5" rx="1" fill="${c}" style="--dx:${f(Math.cos(ang) * dist)}px;--dy:${f(Math.sin(ang) * dist)}px;animation-delay:${f(d * 10) / 10}s"/>`;
  }
  let body = `<g class="glitch">${av}</g><rect class="scanbar" x="30" y="30" width="232" height="5" fill="${cfg.accent}" opacity="0"${t.glow}/>`;
  // 2. name: pixels drop in like falling blocks, bottom row first, letter by letter
  const name = cfg.shortName.toUpperCase().slice(0, 8);
  const cell = name.length > 6 ? 7 : 9;
  let col = 0, nm = '';
  [...name].forEach((ch, li) => {
    (GLYPHS[ch] ?? GLYPHS[' ']).forEach((bits, r) => {
      for (let b = 0; b < 5; b++) if (bits & (16 >> b)) {
        const d = 1.6 + li * 0.32 + (6 - r) * 0.07 + b * 0.015;
        nm += `<rect class="dr" x="${290 + (col + b) * cell}" y="${44 + r * cell}" width="${cell - 1}" height="${cell - 1}" rx="1.5" fill="${cfg.accent}" style="animation-delay:${f(d * 100) / 100}s"/>`;
      }
    });
    col += 6;
  });
  body += `<g${t.glow}>${nm}</g>`;
  body += `<g class="tx0"><text x="290" y="172" font-size="20" font-weight="700" fill="${t.fg}">${esc(cfg.fullName)}</text></g>`;
  // rotating roles, typed and erased one after another
  const roles = cfg.roles ?? [cfg.role], R = roles.length * 3.5;
  let rcss = '';
  roles.forEach((r, k) => {
    const n = roles.length, W = r.length * 9 + 4, s = f((k / n) * 100), e = f(((k + 1) / n) * 100), t1 = f(s + (e - s) * 0.35), t2 = f(s + (e - s) * 0.8);
    body += `<g class="rl${k}"><text x="290" y="207" font-size="15" fill="${t.fg}">${esc(r)}</text>`
      + `<rect class="cv${k}" x="288" y="190" width="${W + 4}" height="23" fill="${t.bg}"/>`
      + `<rect x="290" y="193" width="9" height="18" fill="${cfg.accent}"${t.glow} style="animation:cu${k} ${R}s steps(${r.length}) infinite,blink 1s steps(1) infinite"/></g>`;
    rcss += `.rl${k}{opacity:${k ? 0 : 1}}@keyframes rl${k}{0%,${s}%{opacity:0}${f(s + 0.01)}%,${f(e - 0.01)}%{opacity:1}${e}%,100%{opacity:0}}.rl${k}{animation:rl${k} ${R}s linear infinite}`
      + `.cv${k}{transform:scaleX(0);transform-box:fill-box;transform-origin:100% 50%;animation:cv${k} ${R}s steps(${r.length}) infinite}`
      + `@keyframes cv${k}{0%,${s}%{transform:scaleX(1)}${t1}%,${t2}%{transform:scaleX(0)}${e}%,100%{transform:scaleX(1)}}`
      + `@keyframes cu${k}{0%,${s}%{transform:translateX(0)}${t1}%,${t2}%{transform:translateX(${W}px)}${e}%,100%{transform:translateX(0)}}`;
  });
  body += `<g class="tx2"><text x="290" y="240" font-size="14" fill="${t.muted}">${esc(cfg.location)}  ·  <tspan fill="${cfg.accent}">@${esc(cfg.username)}</tspan></text></g>`;
  const css = rcss + `.px,.dr{transform-box:fill-box;transform-origin:50% 50%;animation:fly ${L}s cubic-bezier(.2,.8,.2,1) infinite backwards}`
    + `@keyframes fly{0%{transform:translate(var(--dx),var(--dy)) scale(.2);opacity:0}15%,84%{transform:none;opacity:1}98%,100%{transform:translate(var(--dx),var(--dy)) scale(.2);opacity:0}}`
    + `.dr{animation-name:drop;animation-timing-function:linear}`
    + `@keyframes drop{0%{transform:translateY(-320px);opacity:0}1%{opacity:1}6%{transform:translateY(0)}7.5%{transform:translateY(-9px)}9%,84%{transform:translateY(0);opacity:1}92%,100%{transform:translateY(0);opacity:0}}`
    + `@keyframes scanbar{0%,26%{transform:translateY(0);opacity:0}27%{opacity:.85}37%{transform:translateY(222px);opacity:.85}38%,100%{transform:translateY(222px);opacity:0}}.scanbar{animation:scanbar ${L}s linear infinite}`
    + `@keyframes glitch{0%,58%,62%,100%{transform:none}59%{transform:translateX(-5px)}60%{transform:translateX(4px) skewX(-4deg)}61%{transform:translateX(-2px)}}.glitch{animation:glitch ${L}s steps(1) infinite}`
    + stagger('tx', 3, 34, 44)
    + `@keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}.cur{animation:blink 1s steps(1) infinite}`;
  return card(840, 290, t, body, css);
}

function about(t) {
  const rows = cfg.about.slice(0, 6);
  let body = `<line x1="44" y1="70" x2="44" y2="${70 + (rows.length - 1) * 44}" stroke="${cfg.accent}" stroke-width="2"/>`;
  rows.forEach((r, i) => {
    const y = 70 + i * 44;
    const sha = createHash('sha1').update(r.text).digest('hex').slice(0, 7);
    const x = i === 0 ? 276 : 134;
    body += `<g class="ab${i}"><circle cx="44" cy="${y}" r="6" fill="${t.bg}" stroke="${cfg.accent}" stroke-width="2.5"${t.glow}/>`
      + `<text x="64" y="${y + 5}" font-size="14" fill="${cfg.accent}">${sha}</text>`
      + (i === 0 ? `<text x="134" y="${y + 5}" font-size="14" fill="#2da44e" font-weight="700">(HEAD -&gt; main)</text>` : '')
      + `<text x="${x}" y="${y + 5}" font-size="14" fill="${t.muted}">${esc(r.when)}:</text>`
      + `<text x="${f(x + (r.when.length + 2) * 8.4)}" y="${y + 5}" font-size="14" fill="${t.fg}">${esc(r.text)}</text></g>`;
  });
  return card(840, 70 + rows.length * 44, t, body, stagger('ab', rows.length, 5, 35), '~/about — git log --graph --oneline');
}

const iconBySlug = Object.fromEntries(Object.values(simpleIcons).filter(i => i?.slug).map(i => [i.slug, i]));
function stack(t) {
  const items = cfg.stack.slice(0, 24);
  let body = '';
  items.forEach((slug, i) => {
    const x = 25 + (i % 8) * 100, y = 50 + Math.floor(i / 8) * 104;
    const ic = iconBySlug[slug];
    let color = ic ? '#' + ic.hex : cfg.accent;
    if (Math.abs(lum(color) - lum(t.bg)) < 0.25) color = t.fg; // brand colour too close to the background
    body += `<g class="st st${i}"><rect x="${x}" y="${y}" width="90" height="94" rx="10" fill="${t.panel}" stroke="${t.border}"/>`
      + (ic ? `<path transform="translate(${x + 27} ${y + 14}) scale(1.5)" d="${ic.path}" fill="${color}"/>`
            : `<text x="${x + 45}" y="${y + 50}" font-size="24" text-anchor="middle" fill="${color}">${esc(slug[0].toUpperCase())}</text>`)
      + `<text x="${x + 45}" y="${y + 80}" font-size="11" text-anchor="middle" fill="${t.muted}">${esc((ic?.title ?? slug).slice(0, 12))}</text></g>`;
  });
  return card(840, 50 + Math.ceil(items.length / 8) * 104 + 16, t, body, stagger('st', items.length, 3, 40, 'pop'), '~/stack');
}

function stats(t) {
  const s = data.stats;
  const m = [['commits', s.commits], ['PRs', s.prs], ['issues', s.issues], ['stars', s.stars], ['repos', s.repos], ['followers', s.followers]];
  const max = Math.log10(Math.max(...m.map(v => v[1])) + 1) || 1;
  const sh = shades(t);
  let body = '';
  m.forEach(([label, v], i) => {
    const x = 28 + i * 62, n = Math.max(1, Math.round((Math.log10(v + 1) / max) * 14));
    for (let k = 0; k < n; k++)
      body += `<rect class="tw tw${k}" x="${x}" y="${242 - (k + 1) * 12}" width="38" height="10" rx="2" fill="${sh[Math.min(3, Math.floor((k / 14) * 4))]}"/>`;
    body += `<g class="tw tw${Math.min(15, n)}"><text x="${x + 19}" y="${236 - n * 12}" font-size="13" font-weight="700" text-anchor="middle" fill="${t.fg}">${short(v)}</text></g>`;
    body += `<text x="${x + 19}" y="262" font-size="10.5" text-anchor="middle" fill="${t.muted}">${label}</text>`;
  });
  return card(410, 300, t, body, stagger('tw', 16, 5, 40, 'pop'), '~/stats');
}

function languages(t) {
  const langs = data.languages.filter(l => l.size > 0);
  const total = langs.reduce((a, l) => a + l.size, 0) || 1;
  const top = langs.slice(0, 5);
  const rest = langs.slice(5).reduce((a, l) => a + l.size, 0);
  if (rest) top.push({ name: 'Other', size: rest, color: '#8b949e' });
  // largest remainder so squares add up to exactly 100
  const raw = top.map(l => (l.size / total) * 100);
  const pct = raw.map(Math.floor);
  raw.map((r, i) => [r - pct[i], i]).sort((a, b) => b[0] - a[0]).slice(0, 100 - pct.reduce((a, b) => a + b, 0)).forEach(([, i]) => pct[i]++);
  const cells = top.flatMap((l, i) => Array(pct[i]).fill(l.color));
  let body = '';
  cells.forEach((c, k) => {
    body += `<rect class="lg${Math.floor(k / 10)}" x="${22 + (k % 10) * 19}" y="${56 + Math.floor(k / 10) * 19}" width="16" height="16" rx="3" fill="${c}"/>`;
  });
  top.forEach((l, i) => {
    body += `<g class="lg${Math.min(9, i * 2)}"><rect x="232" y="${64 + i * 30}" width="12" height="12" rx="3" fill="${l.color}"/>`
      + `<text x="252" y="${75 + i * 30}" font-size="13" fill="${t.fg}">${esc(l.name.replace(' Notebook', '').slice(0, 11))}</text>`
      + `<text x="392" y="${75 + i * 30}" font-size="13" text-anchor="end" fill="${t.muted}">${pct[i]}%</text></g>`;
  });
  return card(410, 300, t, body, stagger('lg', 10, 5, 40), '~/languages');
}

// 3. a year of contributions as an isometric city: day in light mode, lit windows at night in dark mode
function city(t) {
  seed = 11;
  const days = data.days.slice(-371);
  const counts = days.map(d => d[1]);
  let cur = 0, best = 0, run = 0;
  counts.forEach(c => { run = c ? run + 1 : 0; best = Math.max(best, run); });
  for (let i = counts.length - 1; i >= 0; i--) { if (counts[i]) cur++; else if (i < counts.length - 1) break; }
  const nz = counts.filter(Boolean).sort((a, b) => a - b);
  const q = k => nz[Math.floor((nz.length - 1) * k)] ?? 1;
  const level = c => !c ? -1 : c <= q(0.25) ? 0 : c <= q(0.5) ? 1 : c <= q(0.75) ? 2 : 3;
  const sh = shades(t);
  // weeks run to the right, days run down-left: a flat, wide skyline
  const ux = 13, uy = 2.2, vx = 7, vy = 5, ox = 50 + 7 * vx, oy = 185;
  const P = (u, v, h = 0) => `${f(ox + u * ux - v * vx)},${f(oy + u * uy + v * vy - h)}`;
  const firstDow = new Date(days[0][0] + 'T00:00:00Z').getUTCDay();
  const cells = days.map(([, c], i) => ({ c, w: Math.floor((i + firstDow) / 7), d: (i + firstDow) % 7 }))
    .filter(x => x.w < 53).sort((p, q2) => (p.w * uy + p.d * vy) - (q2.w * uy + q2.d * vy));
  let body = '';
  for (const { c, w, d } of cells) {
    const lv = level(c);
    const h = lv < 0 ? 2 : 10 + lv * 16 + Math.min(10, c);
    const top = lv < 0 ? t.empty : sh[lv];
    const u0 = w + 0.12, u1 = w + 0.88, v0 = d + 0.12, v1 = d + 0.88;
    let g = `<polygon points="${P(u0, v1, h)} ${P(u1, v1, h)} ${P(u1, v1)} ${P(u0, v1)}" fill="${mix(top, '#000000', 0.18)}"/>`
      + `<polygon points="${P(u1, v0, h)} ${P(u1, v1, h)} ${P(u1, v1)} ${P(u1, v0)}" fill="${mix(top, '#000000', 0.34)}"/>`
      + `<polygon points="${P(u0, v0, h)} ${P(u1, v0, h)} ${P(u1, v1, h)} ${P(u0, v1, h)}" fill="${top}"/>`;
    if (t.name === 'dark' && lv >= 1)
      for (let k = 0; k < lv + 1; k++) {
        const tt = 0.3 + 0.4 * rand(), hy = 6 + rand() * (h - 10);
        const [wx, wy] = P(u1, v0 + (v1 - v0) * tt, hy).split(',');
        g += `<rect class="win" x="${wx - 0.6}" y="${wy}" width="1.8" height="2.4" fill="#ffd166" style="animation-delay:${f(rand() * 4)}s"/>`;
      }
    body += lv < 0 ? g : `<g class="bd bd${Math.floor(w / 4)}">${g}</g>`;
  }
  const sky = t.name === 'dark'
    ? `<circle cx="770" cy="90" r="16" fill="#f5f3ce" opacity=".9"${t.glow}/><circle cx="762" cy="85" r="15" fill="${t.bg}"/>`
      + Array.from({ length: 22 }, () => `<circle class="star" cx="${f(330 + rand() * 400)}" cy="${f(60 + rand() * 50)}" r="${f(0.6 + rand())}" fill="#ffffff" style="animation-delay:${f(rand() * 3)}s"/>`).join('')
    : `<circle cx="770" cy="92" r="18" fill="#f4b740" opacity=".9"/>`;
  body = sky + body
    + `<text x="24" y="70" font-size="14" fill="${t.fg}"><tspan font-weight="700">${data.totalContributions}</tspan> contributions in the last year</text>`
    + `<text x="24" y="92" font-size="13" fill="${t.muted}">current streak <tspan fill="${cfg.accent}" font-weight="700">${cur}d</tspan>  ·  longest <tspan fill="${t.fg}" font-weight="700">${best}d</tspan></text>`;
  const css = `.bd{transform-box:fill-box;transform-origin:50% 100%}`
    + Array.from({ length: 14 }, (_, i) => { const s = f(3 + i * 2.6); return `@keyframes bd${i}{0%,${s}%{transform:scaleY(0);opacity:0}${f(s + 0.5)}%{opacity:1}${f(s + 5)}%,90%{transform:scaleY(1);opacity:1}97%,100%{transform:scaleY(0);opacity:0}}.bd${i}{animation:bd${i} ${L}s cubic-bezier(.3,1.4,.5,1) infinite}`; }).join('')
    + `@keyframes win{0%,100%{opacity:1}45%{opacity:.25}50%{opacity:1}}.win{animation:win 4s steps(1) infinite}`
    + `@keyframes twinkle{0%,100%{opacity:.9}50%{opacity:.2}}.star{animation:twinkle 3s ease-in-out infinite}`;
  return card(840, Math.ceil(oy + 53 * uy + 7 * vy + 24), t, body, css, '~/city — one building per day');
}

function wrap(text, n) {
  const lines = [''];
  for (const w of text.split(' ')) {
    if ((lines.at(-1) + ' ' + w).trim().length > n) lines.push(w);
    else lines[lines.length - 1] = (lines.at(-1) + ' ' + w).trim();
  }
  return lines.slice(0, 3);
}

function project(p, i, t) {
  const color = data.languages.find(l => l.name === p.lang)?.color ?? cfg.accent;
  let body = `<g class="pj0"><text x="20" y="34" font-size="16" font-weight="700" fill="${t.fg}">${esc(p.name)}</text><text x="390" y="34" font-size="16" text-anchor="end" fill="${cfg.accent}" class="ar">↗</text></g>`;
  body += `<g class="pj1">` + wrap(p.desc, 44).map((l, k) => `<text x="20" y="${62 + k * 18}" font-size="12.5" fill="${t.muted}">${esc(l)}</text>`).join('') + '</g>';
  let x = 20;
  body += `<g class="pj2"><circle cx="${x + 6}" cy="136" r="6" fill="${color}"/><text x="${x + 18}" y="140" font-size="12" fill="${t.fg}">${esc(p.lang)}</text>`;
  x += 30 + p.lang.length * 7.3;
  for (const tag of (p.tags ?? []).slice(0, 3)) {
    const w = tag.length * 6.6 + 16;
    body += `<rect x="${f(x)}" y="125" width="${f(w)}" height="20" rx="10" fill="none" stroke="${cfg.accent}"/><text x="${f(x + w / 2)}" y="139" font-size="11" text-anchor="middle" fill="${cfg.accent}">${esc(tag)}</text>`;
    x += w + 6;
  }
  body += '</g>';
  const css = stagger('pj', 3, 5 + i * 6, 15 + i * 6) + `@keyframes nudge{0%,80%,100%{transform:translate(0,0)}88%{transform:translate(3px,-3px)}}.ar{animation:nudge 3s ease-in-out infinite}`;
  return card(410, 165, t, body, css);
}

function link(l, i, t) {
  const body = `<g class="lk0"><text x="18" y="25" font-size="12" fill="${t.muted}">${esc(l.label)}</text>`
    + `<text x="18" y="45" font-size="13.5" font-weight="700" fill="${t.fg}">${esc(l.handle.slice(0, 26))}</text></g>`
    + `<text x="252" y="40" font-size="18" text-anchor="end" fill="${cfg.accent}" class="ar"${t.glow}>→</text>`;
  const css = stagger('lk', 1, 5 + i * 4, 5 + i * 4) + `@keyframes slide{0%,70%,100%{transform:translateX(0)}85%{transform:translateX(5px)}}.ar{animation:slide 2.5s ease-in-out ${i * 0.3}s infinite}`;
  return card(270, 60, t, body, css);
}

// big numbers whose digits roll like an odometer
function impact(t) {
  const hfCount = data.hf?.length ?? 57;
  const items = cfg.impact.slice(0, 5), cw = 800 / items.length, size = 34, lh = 42, chW = size * 0.6;
  let body = '', defs = '';
  items.forEach((m, i) => {
    const v = m.value.replace('{hf}', hfCount), cx = 20 + cw * i + cw / 2, x0 = cx - (v.length * chW) / 2, y = 100;
    [...v].forEach((ch, j) => {
      const x = f(x0 + j * chW);
      if (!/\d/.test(ch)) { body += `<text x="${x}" y="${y}" font-size="${size}" font-weight="700" fill="${cfg.accent}"${t.glow}>${esc(ch)}</text>`; return; }
      defs += `<clipPath id="o${i}_${j}"><rect x="${x - 2}" y="${y - size}" width="${f(chW + 4)}" height="${lh}"/></clipPath>`;
      const strip = Array.from({ length: 20 }, (_, k) => `<text x="${x}" y="${y + k * lh}" font-size="${size}" font-weight="700" fill="${cfg.accent}">${k % 10}</text>`).join('');
      body += `<g clip-path="url(#o${i}_${j})"><g class="roll"${t.glow} style="--to:-${(10 + +ch) * lh}px;animation-delay:${f(0.2 + i * 0.25 + j * 0.12)}s">${strip}</g></g>`;
    });
    body += `<g class="im${i}"><text x="${f(cx)}" y="132" font-size="13" font-weight="700" text-anchor="middle" fill="${t.fg}">${esc(m.label)}</text>`
      + `<text x="${f(cx)}" y="152" font-size="11.5" text-anchor="middle" fill="${t.muted}">${esc(m.sub)}</text></g>`;
    if (i) body += `<line x1="${f(20 + cw * i)}" y1="66" x2="${f(20 + cw * i)}" y2="150" stroke="${t.border}"/>`;
  });
  const css = `.roll{transform:translateY(var(--to));animation:roll ${L}s cubic-bezier(.15,.8,.25,1) infinite backwards}`
    + `@keyframes roll{0%{transform:translateY(0)}25%,92%{transform:translateY(var(--to));opacity:1}97%{opacity:0}100%{transform:translateY(var(--to));opacity:0}}`
    + stagger('im', items.length, 12, 30);
  return card(840, 180, t, `<defs>${defs}</defs>` + body, css, '~/impact — numbers from production');
}

// data packets flowing through the RAG pipeline, each stage lights up as they pass
function pipeline(t) {
  const st = cfg.pipeline.slice(0, 10), top = Math.ceil(st.length / 2), w = 140, h = 54, gap = 22;
  const pos = st.map((_, i) => i < top ? [26 + i * (w + gap), 66] : [26 + (top - 1 - (i - top)) * (w + gap), 166]);
  const P = 4, travel = 85; // seconds per packet, % of that spent moving
  let body = '';
  for (let i = 1; i < pos.length; i++) {
    const [ax, ay] = pos[i - 1], [bx, by] = pos[i];
    body += `<line x1="${ax + w / 2}" y1="${ay + h / 2}" x2="${bx + w / 2}" y2="${by + h / 2}" stroke="${t.border}" stroke-width="2" stroke-dasharray="4 4"/>`;
  }
  st.forEach((s, i) => {
    const [x, y] = pos[i], arrive = f((i / (st.length - 1)) * travel * P / 100);
    body += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="9" fill="${t.panel}" stroke="${t.border}"/>`
      + `<rect class="nd" x="${x}" y="${y}" width="${w}" height="${h}" rx="9" fill="none" stroke="${cfg.accent}" stroke-width="2"${t.glow} style="animation-delay:${f(arrive % (P / 2))}s"/>`
      + `<text x="${x + w / 2}" y="${y + 23}" font-size="12.5" font-weight="700" text-anchor="middle" fill="${t.fg}">${esc(s.title)}</text>`
      + `<text x="${x + w / 2}" y="${y + 41}" font-size="11" text-anchor="middle" fill="${t.muted}">${esc(s.sub)}</text>`;
  });
  const kf = pos.map(([x, y], i) => `${f((i / (pos.length - 1)) * travel)}%{transform:translate(${x + w / 2}px,${y + h / 2}px)}`).join('');
  body += [0, P / 2].map(d => `<circle class="pk" cx="0" cy="0" r="5" fill="${cfg.accent}"${t.glow} style="animation-delay:${d}s"/>`).join('');
  const css = `@keyframes pk{${kf}${travel + 1}%{opacity:1}${travel + 6}%,100%{opacity:0;transform:translate(${pos.at(-1)[0] + w / 2}px,${pos.at(-1)[1] + h / 2}px)}}.pk{animation:pk ${P}s linear infinite backwards}`
    + `@keyframes nd{0%{opacity:.9}30%,100%{opacity:0}}.nd{opacity:0;animation:nd ${P / 2}s ease-out infinite backwards}`;
  return card(840, 246, t, body, css, '~/rag-pipeline — hybrid retrieval running in production');
}

// career as a metro line: a train runs through each station and lights it up
function career(t) {
  const st = cfg.career.slice(0, 5), x0 = 90, x1 = 750, y = 96, gapX = (x1 - x0) / (st.length - 1);
  let body = `<line x1="${x0 - 40}" y1="${y}" x2="${x1 + 40}" y2="${y}" stroke="${t.border}" stroke-width="6" stroke-linecap="round"/>`
    + `<line class="track" x1="${x0}" y1="${y}" x2="${x1}" y2="${y}" stroke="${cfg.accent}" stroke-width="6" stroke-linecap="round"${t.glow}/>`;
  const run = 60; // % of the loop the train needs
  st.forEach((s, i) => {
    const x = f(x0 + i * gapX), at = f((i / (st.length - 1)) * run);
    body += `<text x="${x}" y="${y - 22}" font-size="13" font-weight="700" text-anchor="middle" fill="${cfg.accent}">${esc(s.date)}</text>`
      + `<circle cx="${x}" cy="${y}" r="11" fill="${t.bg}" stroke="${t.border}" stroke-width="3"/>`
      + `<circle class="sn${i}" cx="${x}" cy="${y}" r="7" fill="${cfg.accent}"${t.glow}/>`
      + `<g class="sn${i}"><text x="${x}" y="${y + 36}" font-size="13.5" font-weight="700" text-anchor="middle" fill="${t.fg}">${esc(s.title)}</text>`
      + `<text x="${x}" y="${y + 56}" font-size="12" text-anchor="middle" fill="${t.muted}">${esc(s.org)}</text>`
      + `<text x="${x}" y="${y + 76}" font-size="11.5" text-anchor="middle" fill="${cfg.accent}">${esc(s.tags)}</text></g>`;
    body += `<style>@keyframes sn${i}{0%,${at}%{opacity:.15}${f(+at + 2)}%,92%{opacity:1}97%,100%{opacity:.15}}.sn${i}{animation:sn${i} ${L}s linear infinite}</style>`;
  });
  body += `<g class="train"><rect x="-20" y="${y - 9}" width="40" height="18" rx="6" fill="${cfg.accent}"${t.glow}/><rect x="-14" y="${y - 5}" width="8" height="6" rx="1" fill="${t.bg}"/><rect x="-3" y="${y - 5}" width="8" height="6" rx="1" fill="${t.bg}"/><rect x="8" y="${y - 5}" width="7" height="6" rx="1" fill="${t.bg}"/></g>`;
  const css = `@keyframes train{0%{transform:translateX(${x0}px);opacity:0}2%{opacity:1}${run}%,90%{transform:translateX(${x1}px);opacity:1}96%,100%{transform:translateX(${x1}px);opacity:0}}.train{animation:train ${L}s cubic-bezier(.45,0,.55,1) infinite}`
    + `.track{transform-box:fill-box;transform-origin:0 50%;animation:track ${L}s cubic-bezier(.45,0,.55,1) infinite}@keyframes track{0%{transform:scaleX(0)}${run}%,92%{transform:scaleX(1);opacity:1}97%,100%{transform:scaleX(1);opacity:0}}`;
  return card(840, 200, t, body, css, '~/career — next stop: ?');
}

// public Hugging Face models, sorted by downloads (last 30 days)
function models(t) {
  const hf = (data.hf ?? []).slice().sort((a, b) => b.downloads - a.downloads);
  const total = hf.reduce((s, m) => s + m.downloads, 0), top = hf.slice(0, 5), max = top[0]?.downloads || 1;
  let body = `<text x="24" y="66" font-size="14" fill="${t.fg}"><tspan font-weight="700">${hf.length}</tspan> public models  ·  <tspan font-weight="700">${short(total)}</tspan> downloads in 30 days</text>`;
  top.forEach((m, i) => {
    const y = 96 + i * 32, bw = f(Math.max(4, (m.downloads / max) * 300));
    body += `<text x="24" y="${y + 13}" font-size="12.5" fill="${t.fg}">${esc(m.id.slice(0, 44))}</text>`
      + `<rect x="430" y="${y}" width="300" height="16" rx="4" fill="${t.panel}"/>`
      + `<rect class="bar bar${i}" x="430" y="${y}" width="${bw}" height="16" rx="4" fill="${mix(t.bg, cfg.accent, 1 - i * 0.12)}"/>`
      + `<text x="816" y="${y + 13}" font-size="12.5" font-weight="700" text-anchor="end" fill="${t.fg}">${short(m.downloads)}</text>`;
  });
  if (!top.length) body += `<text x="24" y="110" font-size="13" fill="${t.muted}">No public models found yet.</text>`;
  const css = `.bar{transform-box:fill-box;transform-origin:0 50%}`
    + Array.from({ length: 5 }, (_, i) => `@keyframes bar${i}{0%,${5 + i * 4}%{transform:scaleX(0)}${25 + i * 4}%,90%{transform:scaleX(1);opacity:1}97%,100%{transform:scaleX(1);opacity:0}}.bar${i}{animation:bar${i} ${L}s cubic-bezier(.2,.8,.2,1) infinite}`).join('');
  return card(840, 96 + Math.max(1, top.length) * 32 + 14, t, body, css, '~/huggingface — ' + (cfg.huggingface ?? []).join(' · '));
}

function footer(t) {
  const cmd = '$ git push origin main';
  let body = '';
  [...cmd].forEach((ch, i) => {
    body += `<text class="ft${i}" x="${24 + i * 9}" y="64" font-size="15" fill="${i < 1 ? cfg.accent : t.fg}" xml:space="preserve">${esc(ch)}</text>`;
  });
  body += `<g class="ft${cmd.length}"><text x="24" y="94" font-size="15" fill="#2da44e">Everything up-to-date</text></g>`;
  body += `<rect class="cur" x="${24 + cmd.length * 9 + 4}" y="51" width="9" height="16" fill="${cfg.accent}"${t.glow}/>`;
  const css = stagger('ft', cmd.length + 1, 5, 45) + `@keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}.cur{animation:blink 1s steps(1) infinite}`;
  return card(840, 120, t, body, css, '~/' + cfg.username);
}

// ---------- write ----------
const cardsDir = new URL('cards/', dir);
await rm(cardsDir, { recursive: true, force: true });
await mkdir(cardsDir, { recursive: true });
const projects = cfg.projects.slice(0, 4), links = cfg.links.slice(0, 6);
const cards = {
  header, about, impact, pipeline, career, stack, stats, languages, city, models, footer,
  ...Object.fromEntries(projects.map((p, i) => [`project-${i + 1}`, t => project(p, i, t)])),
  ...Object.fromEntries(links.map((l, i) => [`link-${i + 1}`, t => link(l, i, t)])),
};
for (const [name, fn] of Object.entries(cards))
  for (const mode of ['light', 'dark']) {
    const svg = await embedFont(fn(THEMES[mode]));
    await sharp(Buffer.from(svg)).png().toBuffer(); // throws if the SVG is malformed
    await writeFile(new URL(`${name}-${mode}.svg`, cardsDir), svg);
  }

const pic = (name, width, alt) => `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alt)}"></picture>`;
const a = (url, inner) => `<a href="${esc(url)}">${inner}</a>`;
const readme = `<div align="center">

${pic('header', '100%', `${cfg.fullName}: ${cfg.role}`)}

${pic('about', '100%', 'About')}

${pic('impact', '100%', 'Impact: ' + cfg.impact.map(m => m.value + ' ' + m.label).join(', '))}

${pic('pipeline', '100%', 'RAG pipeline: ' + cfg.pipeline.map(s => s.title).join(' → '))}

${pic('career', '100%', 'Career: ' + cfg.career.map(c => c.date + ' ' + c.title).join(', '))}

${pic('stack', '100%', 'Stack: ' + cfg.stack.join(', '))}

${pic('stats', '49%', 'GitHub stats')} ${pic('languages', '49%', 'Top languages')}

${pic('city', '100%', 'Contribution city')}

${a('https://huggingface.co/' + (cfg.huggingface?.[0] ?? ''), pic('models', '100%', 'Hugging Face models'))}

${projects.map((p, i) => a(p.url, pic(`project-${i + 1}`, '49%', p.name))).join(' ')}

${links.map((l, i) => a(l.url, pic(`link-${i + 1}`, '32%', l.label))).join(' ')}

${pic('footer', '100%', 'git push origin main')}

</div>
`;
await writeFile(new URL('../README.md', dir), readme);

// local preview: both themes side by side
const preview = ['light', 'dark'].map(m => `<section style="background:${m === 'dark' ? '#0d1117' : '#ffffff'};padding:24px;flex:1"><div style="max-width:880px;margin:auto;text-align:center">`
  + readme.replace(/<picture><source[^>]*><img src="profile\/cards\/([\w-]+)-light\.svg"/g, `<picture><img src="cards/$1-${m}.svg"`).replace(/<\/?div[^>]*>/g, '').replace(/\n\n/g, '<br>') + '</div></section>').join('');
await writeFile(new URL('preview.html', dir), `<!DOCTYPE html><html><body style="margin:0;display:flex">${preview}</body></html>`);
console.log(`Rendered ${Object.keys(cards).length * 2} cards (${real ? 'real' : 'sample'} data).`);

function sampleData() {
  const days = [];
  const start = Date.now() - 370 * 864e5;
  for (let i = 0; i < 371; i++) days.push([new Date(start + i * 864e5).toISOString().slice(0, 10), (i * 7919) % 11 > 5 ? (i * 31) % 9 : 0]);
  return {
    stats: { commits: 420, prs: 24, issues: 8, stars: 12, repos: 30, followers: 15 },
    languages: [{ name: 'Java', size: 50, color: '#b07219' }, { name: 'Python', size: 25, color: '#3572A5' }, { name: 'TypeScript', size: 15, color: '#3178c6' }, { name: 'Go', size: 10, color: '#00ADD8' }],
    totalContributions: days.reduce((a, d) => a + d[1], 0),
    days,
  };
}
