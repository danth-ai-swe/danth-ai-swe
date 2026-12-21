// Draws every card (light + dark) into profile/cards/ and writes README.md.
// SVG + CSS keyframes only: GitHub READMEs run no JavaScript.
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';

const dir = new URL('.', import.meta.url);
const cfg = JSON.parse(await readFile(new URL('config.json', dir), 'utf8'));
const dataFile = new URL('data/github.json', dir);
const real = existsSync(dataFile);
const data = real ? JSON.parse(await readFile(dataFile, 'utf8')) : sampleData();

const L = 12; // loop length, seconds
const FONT = `'JetBrains Mono',ui-monospace,SFMono-Regular,Consolas,'Liberation Mono',Menlo,monospace`;
const THEMES = {
  light: { bg: '#ffffff', fg: '#1f2328', muted: '#656d76', border: '#d0d7de', panel: '#f6f8fa', empty: '#ebedf0' },
  dark: { bg: '#0d1117', fg: '#e6edf3', muted: '#8b949e', border: '#30363d', panel: '#161b22', empty: '#21262d' },
};

// ---------- helpers ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const toHex = rgb => '#' + rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => toHex(hex(a).map((v, i) => v + (hex(b)[i] - v) * t));
const lum = h => { const [r, g, b] = hex(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const shades = t => [0.25, 0.45, 0.7, 1].map(k => mix(t.bg, cfg.accent, k)); // contribution levels 1..4
const short = n => n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n);

// n staggered classes `${p}0..${p}{n-1}`: appear between from%..to% of the loop, hold, fade out at the end.
function stagger(p, n, from, to, kind = 'fade') {
  const hidden = { fade: 'opacity:0', pop: 'opacity:0;transform:scale(.3)', grow: 'opacity:0;transform:scaleY(0)' }[kind];
  const shown = { fade: 'opacity:1', pop: 'opacity:1;transform:scale(1)', grow: 'opacity:1;transform:scaleY(1)' }[kind];
  let css = kind === 'fade' ? '' : `.${p}{transform-box:fill-box;transform-origin:${kind === 'grow' ? '50% 100%' : '50% 50%'}}`;
  for (let i = 0; i < n; i++) {
    const a = +(from + ((to - from) * i) / Math.max(1, n - 1)).toFixed(2);
    css += `@keyframes ${p}${i}{0%,${a}%{${hidden}}${+(a + 3).toFixed(2)}%,90%{${shown}}96%,100%{${hidden}}}.${p}${i}{animation:${p}${i} ${L}s ease-out infinite}`;
  }
  return css;
}

function card(w, h, t, body, css = '', title = '') {
  const head = title ? `<circle cx="22" cy="22" r="5" fill="#ff5f57"/><circle cx="38" cy="22" r="5" fill="#febc2e"/><circle cx="54" cy="22" r="5" fill="#28c840"/><text x="72" y="27" font-size="13" fill="${t.muted}">${esc(title)}</text>` : '';
  const sample = real ? '' : `<text x="${w - 16}" y="${h - 12}" font-size="11" text-anchor="end" fill="${cfg.accent}">Sample data</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}"><style>text{font-family:${FONT}}${css}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style><rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="12" fill="${t.bg}" stroke="${t.border}"/>${head}${body}${sample}</svg>`;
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
  let body = '';
  for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) {
    const i = (y * 40 + x) * 3;
    const c = toHex([avatarPx[i], avatarPx[i + 1], avatarPx[i + 2]].map(v => Math.round(v / 16) * 16 > 255 ? 255 : Math.round(v / 16) * 16));
    body += `<rect class="av${Math.floor((x + y) / 4)}" x="${36 + x * 5.5}" y="${36 + y * 5.5}" width="5" height="5" rx="1" fill="${c}"/>`;
  }
  const name = cfg.shortName.toUpperCase().slice(0, 8);
  const cell = name.length > 6 ? 7 : 9;
  let col = 0;
  for (const ch of name) {
    (GLYPHS[ch] ?? GLYPHS[' ']).forEach((bits, r) => {
      for (let b = 0; b < 5; b++) if (bits & (16 >> b))
        body += `<rect class="nm nm${Math.min(19, Math.floor((col + b) / 2))}" x="${290 + (col + b) * cell}" y="${44 + r * cell}" width="${cell - 1}" height="${cell - 1}" rx="1.5" fill="${cfg.accent}"/>`;
    });
    col += 6;
  }
  body += `<g class="tx0"><text x="290" y="160" font-size="20" font-weight="700" fill="${t.fg}">${esc(cfg.fullName)}</text></g>`;
  body += `<g class="tx1"><text x="290" y="190" font-size="15" fill="${t.fg}">${esc(cfg.role)}</text></g>`;
  body += `<g class="tx2"><text x="290" y="218" font-size="14" fill="${t.muted}">📍 ${esc(cfg.location)}  ·  <tspan fill="${cfg.accent}">@${esc(cfg.username)}</tspan></text></g>`;
  body += `<rect class="cur" x="290" y="238" width="10" height="16" fill="${cfg.accent}"/>`;
  const css = stagger('av', 20, 0, 25) + stagger('nm', 20, 15, 40, 'pop') + stagger('tx', 3, 40, 52)
    + `@keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}.cur{animation:blink 1s steps(1) infinite}`;
  return card(840, 290, t, body, css);
}

function about(t) {
  const rows = cfg.about.slice(0, 4);
  let body = `<line x1="44" y1="70" x2="44" y2="${70 + (rows.length - 1) * 44}" stroke="${cfg.accent}" stroke-width="2" class="ln"/>`;
  rows.forEach((r, i) => {
    const y = 70 + i * 44;
    const sha = createHash('sha1').update(r.text).digest('hex').slice(0, 7);
    body += `<g class="ab${i}"><circle cx="44" cy="${y}" r="6" fill="${t.bg}" stroke="${cfg.accent}" stroke-width="2.5"/>`
      + `<text x="64" y="${y + 5}" font-size="14" fill="${cfg.accent}">${sha}</text>`
      + (i === 0 ? `<text x="134" y="${y + 5}" font-size="14" fill="#2da44e" font-weight="700">(HEAD -&gt; main)</text>` : '')
      + `<text x="${i === 0 ? 276 : 134}" y="${y + 5}" font-size="14" fill="${t.muted}">${esc(r.when)}:</text>`
      + `<text x="${(i === 0 ? 276 : 134) + (r.when.length + 2) * 8.5}" y="${y + 5}" font-size="14" fill="${t.fg}">${esc(r.text)}</text></g>`;
  });
  const css = stagger('ab', rows.length, 5, 35);
  return card(840, 70 + rows.length * 44, t, body, css, '~/about — git log --graph --oneline');
}

const iconBySlug = Object.fromEntries(Object.values(simpleIcons).filter(i => i?.slug).map(i => [i.slug, i]));
function stack(t) {
  const items = cfg.stack.slice(0, 16);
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

function streak(t) {
  const days = data.days.slice(-371);
  const counts = days.map(d => d[1]);
  let cur = 0, best = 0, run = 0;
  counts.forEach(c => { run = c ? run + 1 : 0; best = Math.max(best, run); });
  for (let i = counts.length - 1; i >= 0; i--) { if (counts[i]) cur++; else if (i < counts.length - 1) break; }
  const nz = counts.filter(Boolean).sort((a, b) => a - b);
  const q = k => nz[Math.floor((nz.length - 1) * k)] ?? 1;
  const level = c => !c ? -1 : c <= q(0.25) ? 0 : c <= q(0.5) ? 1 : c <= q(0.75) ? 2 : 3;
  const sh = shades(t);
  const firstDow = new Date(days[0][0] + 'T00:00:00Z').getUTCDay();
  let body = '';
  days.forEach(([, c], i) => {
    const p = i + firstDow, w = Math.floor(p / 7), d = p % 7;
    if (w > 52) return;
    const lv = level(c);
    body += `<rect class="sk${Math.floor(w / 4)}" x="${46 + w * 14}" y="${84 + d * 14}" width="11" height="11" rx="2.5" fill="${lv < 0 ? t.empty : sh[lv]}"/>`;
  });
  body += `<text x="46" y="68" font-size="14" fill="${t.fg}"><tspan font-weight="700">${data.totalContributions}</tspan> contributions in the last year</text>`
    + `<text x="794" y="68" font-size="14" text-anchor="end" fill="${t.muted}">current <tspan fill="${cfg.accent}" font-weight="700">${cur}d</tspan>  ·  longest <tspan fill="${t.fg}" font-weight="700">${best}d</tspan></text>`;
  return card(840, 200, t, body, stagger('sk', 14, 3, 40), '~/streak');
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
  let body = `<g class="pj0"><text x="20" y="34" font-size="16" font-weight="700" fill="${t.fg}">📁 ${esc(p.name)}</text><text x="390" y="34" font-size="16" text-anchor="end" fill="${cfg.accent}" class="ar">↗</text></g>`;
  body += `<g class="pj1">` + wrap(p.desc, 44).map((l, k) => `<text x="20" y="${62 + k * 18}" font-size="12.5" fill="${t.muted}">${esc(l)}</text>`).join('') + '</g>';
  let x = 20;
  body += `<g class="pj2"><circle cx="${x + 6}" cy="136" r="6" fill="${color}"/><text x="${x + 18}" y="140" font-size="12" fill="${t.fg}">${esc(p.lang)}</text>`;
  x += 30 + p.lang.length * 7.5;
  for (const tag of (p.tags ?? []).slice(0, 3)) {
    const w = tag.length * 7.3 + 16;
    body += `<rect x="${x}" y="125" width="${w}" height="20" rx="10" fill="none" stroke="${cfg.accent}"/><text x="${x + w / 2}" y="139" font-size="11" text-anchor="middle" fill="${cfg.accent}">${esc(tag)}</text>`;
    x += w + 6;
  }
  body += '</g>';
  const css = stagger('pj', 3, 5 + i * 6, 15 + i * 6) + `@keyframes nudge{0%,80%,100%{transform:translate(0,0)}88%{transform:translate(3px,-3px)}}.ar{animation:nudge 3s ease-in-out infinite}`;
  return card(410, 165, t, body, css);
}

function link(l, i, t) {
  const body = `<g class="lk0"><text x="18" y="25" font-size="12" fill="${t.muted}">${esc(l.label)}</text>`
    + `<text x="18" y="45" font-size="13.5" font-weight="700" fill="${t.fg}">${esc(l.handle.slice(0, 20))}</text></g>`
    + `<text x="182" y="40" font-size="18" text-anchor="end" fill="${cfg.accent}" class="ar">→</text>`;
  const css = stagger('lk', 1, 5 + i * 5, 5 + i * 5) + `@keyframes slide{0%,70%,100%{transform:translateX(0)}85%{transform:translateX(5px)}}.ar{animation:slide 2.5s ease-in-out ${i * 0.3}s infinite}`;
  return card(200, 60, t, body, css);
}

function footer(t) {
  const cmd = '$ git push origin main';
  let body = '';
  [...cmd].forEach((ch, i) => {
    body += `<text class="ft${i}" x="${24 + i * 9}" y="64" font-size="15" fill="${i < 1 ? cfg.accent : t.fg}" xml:space="preserve">${esc(ch)}</text>`;
  });
  body += `<g class="ft${cmd.length}"><text x="24" y="94" font-size="15" fill="#2da44e">Everything up-to-date</text></g>`;
  const css = stagger('ft', cmd.length + 1, 5, 45) + `@keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}.cur{animation:blink 1s steps(1) infinite}`;
  body += `<rect class="cur" x="${24 + cmd.length * 9 + 4}" y="51" width="9" height="16" fill="${cfg.accent}"/>`;
  return card(840, 120, t, body, css, '~/' + cfg.username);
}

// ---------- write ----------
const cardsDir = new URL('cards/', dir);
await rm(cardsDir, { recursive: true, force: true });
await mkdir(cardsDir, { recursive: true });
const cards = {
  header, about, stack, stats, languages, streak, footer,
  ...Object.fromEntries(cfg.projects.slice(0, 4).map((p, i) => [`project-${i + 1}`, t => project(p, i, t)])),
  ...Object.fromEntries(cfg.links.slice(0, 4).map((l, i) => [`link-${i + 1}`, t => link(l, i, t)])),
};
for (const [name, fn] of Object.entries(cards))
  for (const mode of ['light', 'dark']) {
    const svg = fn(THEMES[mode]);
    await sharp(Buffer.from(svg)).png().toBuffer(); // throws if the SVG is malformed
    await writeFile(new URL(`${name}-${mode}.svg`, cardsDir), svg);
  }

const pic = (name, width, alt) => `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg"><img src="profile/cards/${name}-light.svg" width="${width}" alt="${esc(alt)}"></picture>`;
const a = (url, inner) => `<a href="${esc(url)}">${inner}</a>`;
const readme = `<div align="center">

${pic('header', '100%', `${cfg.fullName}: ${cfg.role}`)}

${pic('about', '100%', 'About')}

${pic('stack', '100%', 'Stack: ' + cfg.stack.join(', '))}

${pic('stats', '49%', 'GitHub stats')} ${pic('languages', '49%', 'Top languages')}

${pic('streak', '100%', 'Contribution streak')}

${cfg.projects.slice(0, 4).map((p, i) => a(p.url, pic(`project-${i + 1}`, '49%', p.name))).join(' ')}

${cfg.links.slice(0, 4).map((l, i) => a(l.url, pic(`link-${i + 1}`, '23.5%', l.label))).join(' ')}

${pic('footer', '100%', 'git push origin main')}

</div>
`;
await writeFile(new URL('../README.md', dir), readme);

// local preview: both themes side by side
const preview = ['light', 'dark'].map(m => `<section style="background:${THEMES[m].bg};padding:24px;flex:1"><h3 style="color:${THEMES[m].fg};font-family:sans-serif">${m}</h3><div style="max-width:880px;margin:auto;text-align:center">`
  + readme.replace(/<picture><source[^>]*><img src="profile\/cards\/([\w-]+)-light\.svg"/g, `<picture><img src="cards/$1-${m}.svg"`).replace(/<\/?div[^>]*>/g, '').replace(/\n\n/g, '<br>') + '</div></section>').join('');
await writeFile(new URL('preview.html', dir), `<!DOCTYPE html><html><body style="margin:0;display:flex;gap:0">${preview}</body></html>`);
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
