#!/usr/bin/env node
// Builds README.md and assets/*.svg from profile.config.json + live GitHub data.
// Runs daily in .github/workflows/profile.yml. Locally:  GH_TOKEN=$(gh auth token) node scripts/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'assets');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'profile.config.json'), 'utf8'));
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
if (!TOKEN) { console.error('Set GITHUB_TOKEN (or GH_TOKEN) to build.'); process.exit(1); }
const USER = cfg.username;

// ------------------------------------------------------------------ helpers
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f = n => +(+n).toFixed(2);
let seed = 11;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const r = (a, b) => a + rnd() * (b - a);
const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const rgb2hex = a => '#' + a.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => { const A = hex2rgb(a), B = hex2rgb(b); return rgb2hex(A.map((v, i) => v + (B[i] - v) * t)); };
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const pretty = n => n.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const ago = d => { const days = Math.floor((Date.now() - new Date(d)) / 864e5); if (days < 1) return 'today'; if (days < 30) return `${days}d ago`; if (days < 365) return `${Math.floor(days / 30)}mo ago`; return `${Math.floor(days / 365)}y ago`; };
const wrap = (text, max, lines = 2) => { const out = ['']; for (const w of text.split(/\s+/)) { if ((out.at(-1) + ' ' + w).trim().length > max) out.push(w); else out[out.length - 1] = (out.at(-1) + ' ' + w).trim(); } if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].replace(/\s*\S*$/, '') + '…'; } return out; };
const write = (name, svg) => fs.writeFileSync(path.join(ASSETS, name), svg.trim() + '\n');

// ------------------------------------------------------------------ theme
const A = cfg.theme.accent;
const C = {
  accent: A,
  soft: mix(A, '#ffffff', 0.5),
  ink: '#030806', panel: '#08110d', bar: '#0b1813', line: '#183027',
  muted: '#86a399', text: '#d6e8e0', dim: '#4d6b60', fog: '#d4efe4',
};
const SANS = "'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
const MONO = "'JetBrains Mono', 'Cascadia Code', Consolas, 'SFMono-Regular', Menlo, monospace";

// ------------------------------------------------------------------ GitHub data
async function gql(query, variables) {
  const res = await fetch('https://api.github.com/graphql', { method: 'POST', headers: { Authorization: `bearer ${TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-builder' }, body: JSON.stringify({ query, variables }) });
  const j = await res.json();
  if (j.errors || !j.data) throw new Error(JSON.stringify(j.errors || j));
  return j.data;
}
async function rest(p) {
  const res = await fetch('https://api.github.com' + p, { headers: { Authorization: `bearer ${TOKEN}`, 'User-Agent': 'profile-builder', Accept: 'application/vnd.github+json' } });
  return res.ok ? res.json() : null;
}
const REPO_FIELDS = `name nameWithOwner description url isFork isArchived isPrivate stargazerCount pushedAt owner{login}
  primaryLanguage{name color} repositoryTopics(first:4){nodes{topic{name}}}`;
const data = await gql(`query($login:String!){ user(login:$login){
  repositories(first:100, ownerAffiliations:OWNER, privacy:PUBLIC, orderBy:{field:PUSHED_AT,direction:DESC}){ totalCount nodes{ ${REPO_FIELDS} } }
  repositoriesContributedTo(first:30, includeUserRepositories:false, contributionTypes:[COMMIT,PULL_REQUEST], orderBy:{field:STARGAZERS,direction:DESC}){ nodes{ ${REPO_FIELDS} } }
  contributionsCollection{ contributionCalendar{ totalContributions } }
}}`, { login: USER });
const u = data.user;
const lc = s => s.toLowerCase();

const own = u.repositories.nodes.filter(x => !x.isPrivate && !x.isArchived && lc(x.name) !== lc(USER) && !(cfg.projects.exclude || []).map(lc).includes(lc(x.name)));
const pinned = (cfg.projects.pinned || []).map(n => own.find(x => lc(x.name) === lc(n))).filter(Boolean);
const projects = [...pinned, ...own.filter(x => !pinned.includes(x) && (cfg.projects.includeForks || !x.isFork))].slice(0, cfg.projects.max || 6);

let contribs = u.repositoriesContributedTo.nodes.filter(x => !x.isPrivate && lc(x.owner.login) !== lc(USER));
for (const nwo of cfg.contributions?.extra || []) {
  if (contribs.some(x => lc(x.nameWithOwner) === lc(nwo))) continue;
  const [owner, name] = nwo.split('/');
  const d = await gql(`query($o:String!,$n:String!){ repository(owner:$o,name:$n){ ${REPO_FIELDS} } }`, { o: owner, n: name }).catch(() => null);
  if (d?.repository) contribs.push(d.repository);
}
contribs = contribs.filter(x => !(cfg.contributions?.exclude || []).map(lc).includes(lc(x.nameWithOwner))).slice(0, cfg.contributions?.max ?? 4);
for (const c of contribs) {
  const list = await rest(`/repos/${c.nameWithOwner}/contributors?per_page=100`);
  c.yourCommits = list?.find(p => lc(p.login) === lc(USER))?.contributions || 0;
}

const latest = u.repositories.nodes.find(x => !x.isPrivate && lc(x.name) !== lc(USER));
const tokens = {
  latestRepo: latest ? `${latest.name} · ${ago(latest.pushedAt)}` : '—',
  publicRepos: String(u.repositories.totalCount),
  yearContributions: String(u.contributionsCollection.contributionCalendar.totalContributions),
};
const fill = s => s.replace(/\{(\w+)\}/g, (_, k) => tokens[k] ?? '');

// ------------------------------------------------------------------ header: misty mountains + fireflies
function header() {
  const W = 1280, H = 420;
  const ridge = (base, a1, a2, a3, ph) => { const pts = []; for (let x = -40; x <= W + 40; x += 14) pts.push([x, base + a1 * Math.sin(x * 0.0042 + ph) + a2 * Math.sin(x * 0.012 + ph * 2.3) + a3 * Math.sin(x * 0.037 + ph * 5.1) + r(-1, 1) * a3 * 0.5]); return pts; };
  const yAt = (pts, x) => { const i = Math.max(0, Math.min(pts.length - 2, Math.floor((x + 40) / 14))); const [x0, y0] = pts[i], [x1, y1] = pts[i + 1]; return y0 + (y1 - y0) * ((x - x0) / (x1 - x0)); };
  const pines = (pts, n, hMin, hMax) => { let d = ''; for (let i = 0; i < n; i++) { const x = r(0, W), y = yAt(pts, x) + 3, h = r(hMin, hMax), w = h * 0.32; d += `M${f(x - w)} ${f(y)}L${f(x)} ${f(y - h)}L${f(x + w)} ${f(y)}Z M${f(x - w * 0.8)} ${f(y - h * 0.35)}L${f(x)} ${f(y - h * 1.12)}L${f(x + w * 0.8)} ${f(y - h * 0.35)}Z`; } return d; };
  const shape = pts => 'M' + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join(' L') + ` V ${H} H -40 Z`;
  const fogBand = (y, amp) => { let d = `M0 ${y}`; for (let x = 0; x <= 2560; x += 160) d += ` Q ${x + 80} ${y + ((x / 160) % 2 ? amp : -amp)} ${x + 160} ${y}`; return d + ` V ${y + 70} H 0 Z`; };
  const layers = [
    { pts: ridge(232, 38, 16, 5, 0.6), c: mix(A, C.ink, 0.80), trees: 0 },
    { pts: ridge(278, 30, 14, 5, 2.1), c: mix(A, C.ink, 0.86), trees: 50 },
    { pts: ridge(322, 22, 12, 4, 3.7), c: mix(A, C.ink, 0.91), trees: 90 },
    { pts: ridge(366, 16, 9, 3, 5.2), c: mix(A, C.ink, 0.955), trees: 120 },
  ];
  const th = [[6, 12], [9, 18], [12, 26], [16, 34]];
  const stars = Array.from({ length: 50 }, () => `<circle class="tw" cx="${f(r(0, W))}" cy="${f(r(0, 200))}" r="${f(r(0.4, 1.3))}" style="animation-delay:${f(r(-6, 0))}s;animation-duration:${f(r(3, 7))}s"/>`).join('');
  const flies = Array.from({ length: 34 }, () => { const d = r(7, 14); return `<g class="fly" style="--dx:${f(r(-70, 70))}px;--dy:${f(r(-50, 20))}px;animation-duration:${f(d)}s;animation-delay:${f(-r(0, d))}s"><g class="blink" style="animation-duration:${f(r(2, 4.5))}s;animation-delay:${f(-r(0, 4))}s"><circle cx="${f(r(0, W))}" cy="${f(r(200, 410))}" r="${f(r(1.2, 2.2))}" fill="${C.soft}" filter="url(#ff)"/></g></g>`; }).join('');
  const typeSteps = Array.from({ length: cfg.tagline.length + 1 }, (_, i) => f(i * 12.6));
  let scene = '';
  layers.forEach((L, i) => {
    scene += `<path d="${shape(L.pts)}" fill="${L.c}"/>`;
    if (L.trees) scene += `<path d="${pines(L.pts, L.trees, ...th[i])}" fill="${L.c}"/>`;
    if (i < 3) scene += `<g filter="url(#blur)"><path class="m${i}" d="${fogBand(L.pts[46][1] + 14, 10)}" fill="${C.fog}" opacity="${[0.09, 0.08, 0.07][i]}"/></g>`;
  });
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#020504"/><stop offset=".55" stop-color="${mix(A, C.ink, 0.93)}"/><stop offset="1" stop-color="${mix(A, C.ink, 0.84)}"/></linearGradient>
  <radialGradient id="dawn" cx="950" cy="250" r="430" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${A}" stop-opacity=".34"/><stop offset=".5" stop-color="${A}" stop-opacity=".08"/><stop offset="1" stop-color="${A}" stop-opacity="0"/></radialGradient>
  <linearGradient id="title" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffffff"/><stop offset=".65" stop-color="${C.soft}"/><stop offset="1" stop-color="${A}"/></linearGradient>
  <filter id="blur" x="-10%" y="-100%" width="120%" height="300%"><feGaussianBlur stdDeviation="9"/></filter>
  <filter id="ff" x="-400%" y="-400%" width="900%" height="900%"><feGaussianBlur stdDeviation="2.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <clipPath id="frame"><rect width="${W}" height="${H}" rx="18"/></clipPath>
  <clipPath id="type"><rect x="90" y="222" height="40" width="0"><animate attributeName="width" begin="1.2s" dur="${f(cfg.tagline.length * 0.05)}s" fill="freeze" calcMode="discrete" values="${typeSteps.map(v => v + 4).join(';')}"/></rect></clipPath>
</defs>
<style>
  .tw{fill:#fff;animation:tw 5s ease-in-out infinite}@keyframes tw{0%,100%{opacity:.12}50%{opacity:.8}}
  .dawn{animation:breathe 9s ease-in-out infinite}@keyframes breathe{0%,100%{opacity:.75}50%{opacity:1}}
  .m0{animation:drift 70s linear infinite}.m1{animation:drift 45s linear infinite reverse}.m2{animation:drift 30s linear infinite}
  @keyframes drift{from{transform:translateX(0)}to{transform:translateX(-1280px)}}
  .fly{animation:wander ease-in-out infinite alternate}@keyframes wander{to{transform:translate(var(--dx),var(--dy))}}
  .blink{animation:blink ease-in-out infinite}@keyframes blink{0%,100%{opacity:.1}50%{opacity:1}}
  .rise{opacity:0;animation:rise 1.4s cubic-bezier(.2,.8,.2,1) forwards}@keyframes rise{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:none}}
  .caret{animation:cb 1s steps(1) infinite}@keyframes cb{50%{opacity:0}}
</style>
<g clip-path="url(#frame)">
  <rect width="${W}" height="${H}" fill="url(#sky)"/>
  ${stars}
  <rect class="dawn" width="${W}" height="${H}" fill="url(#dawn)"/>
  ${scene}
  ${flies}
  <g class="rise" style="animation-delay:.2s"><text x="92" y="112" font-family="${MONO}" font-size="16" letter-spacing="5" fill="${A}">${esc(cfg.kicker)}</text></g>
  <g class="rise" style="animation-delay:.45s"><text x="86" y="196" font-family="${SANS}" font-weight="800" font-size="84" letter-spacing="6" fill="url(#title)">${esc(cfg.displayName)}</text></g>
  <g clip-path="url(#type)"><text x="92" y="250" font-family="${MONO}" font-size="21" fill="${C.text}" opacity=".85">${esc(cfg.tagline)}</text></g>
  <rect class="caret" x="96" y="232" width="11" height="22" fill="${A}"><animate attributeName="x" begin="1.2s" dur="${f(cfg.tagline.length * 0.05)}s" fill="freeze" calcMode="discrete" values="${typeSteps.map(v => f(96 + v)).join(';')}"/></rect>
</g>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="18" fill="none" stroke="${C.line}"/>
</svg>`;
}

// ------------------------------------------------------------------ section title
function section(index, title, note = '') {
  const W = 1280, H = 84, lineX = 54 + title.length * 22 + 30, lineEnd = W - 24 - note.length * 10.5 - 24;
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><linearGradient id="ln" x1="0" x2="1"><stop offset="0" stop-color="${A}"/><stop offset="1" stop-color="${A}" stop-opacity=".05"/></linearGradient></defs>
<style>.in{opacity:0;animation:in .9s cubic-bezier(.2,.8,.2,1) forwards}@keyframes in{from{opacity:0;transform:translateX(-16px)}to{opacity:1;transform:none}}</style>
<g class="in">
  <text x="8" y="52" font-family="${MONO}" font-size="18" fill="${A}" letter-spacing="2">${index}</text>
  <text x="54" y="54" font-family="${SANS}" font-weight="700" font-size="30" letter-spacing="3" fill="#ffffff">${esc(title)}</text>
</g>
<rect x="${lineX}" y="43" height="2" width="0" fill="url(#ln)"><animate attributeName="width" to="${Math.max(0, lineEnd - lineX)}" begin=".3s" dur="1.2s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".2 .8 .2 1"/></rect>
<text x="${W - 24}" y="51" text-anchor="end" font-family="${MONO}" font-size="17" fill="${C.dim}">${esc(note)}</text>
</svg>`;
}

// ------------------------------------------------------------------ terminal / neofetch with ASCII mountains in fog
function terminal() {
  const W = 1280, H = 500;
  const cols = 48, rows = 22;
  const peaks = [[13, 3], [30, 6], [42, 10]];
  const mtn = [], fog = [];
  for (let y = 0; y < rows; y++) {
    let m = '', g = '';
    for (let x = 0; x < cols; x++) {
      let best = null;
      for (const [px, py] of peaks) { const top = py + Math.abs(x - px) / 2; if (!best || top < best.top) best = { top, px, py }; }
      const fogP = y >= 14 ? (y - 13) / 9 : 0;
      const isFog = rnd() < fogP * 0.75 && (x + y) % 3 !== 0;
      let ch = ' ';
      if (y >= best.top) {
        const depth = y - Math.floor(best.top), lit = x < best.px;
        if (depth === 0) ch = x === best.px ? '^' : lit ? '/' : '\\';
        else if (y < best.py + 3) ch = lit ? '*' : '.';
        else ch = lit ? '#%*+=-'[Math.min(5, Math.floor(depth / 3))] : ':.'[depth % 2];
      } else if (y < 6 && rnd() < 0.03) ch = '.';
      if (isFog) { g += '~'; m += ' '; } else { g += ' '; m += ch; }
    }
    mtn.push(m); fog.push(g);
  }
  const lines = (arr, cls) => arr.map((l, i) => `<text class="${cls}" x="64" y="${120 + i * 15.6}" xml:space="preserve">${esc(l)}</text>`).join('');
  const rowsData = cfg.about.map(([k, v]) => [k, fill(v)]);
  const X = 520, Y0 = 162, LH = 30, start = 1.5;
  const info = rowsData.map(([k, v], i) => `<g class="ln" style="animation-delay:${f(start + i * 0.15)}s"><text x="${X}" y="${Y0 + i * LH}"><tspan fill="${A}" font-weight="700">${esc(k)}</tspan><tspan x="${X + 160}" fill="${C.text}">${esc(v)}</tspan></text></g>`).join('');
  const pal = [0.95, 0.85, 0.7, 0.5, 0.25, 0, -0.4, -0.8].map(t => t >= 0 ? mix(A, C.ink, t) : mix(A, '#ffffff', -t));
  const endT = start + rowsData.length * 0.15 + 0.3, by = Y0 + rowsData.length * LH + 2;
  const blocks = pal.map((c, i) => `<rect x="${X + i * 38}" y="${by}" width="34" height="18" rx="3" fill="${c}" stroke="${C.line}"/>`).join('');
  const cmd = 'neofetch';
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
  <clipPath id="cmd"><rect x="96" y="60" height="30" width="0"><animate attributeName="width" begin=".3s" dur=".6s" fill="freeze" calcMode="discrete" values="${Array.from({ length: cmd.length + 1 }, (_, i) => f(i * 9.6)).join(';')}"/></rect></clipPath>
  <radialGradient id="g" cx="250" cy="300" r="280" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${A}" stop-opacity=".13"/><stop offset="1" stop-color="${A}" stop-opacity="0"/></radialGradient>
  <pattern id="scan" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="4" height="1" fill="#fff" opacity=".018"/></pattern>
</defs>
<style>
  text{font-family:${MONO};font-size:16px}
  .a,.fg{font-size:13px}
  .ln{opacity:0;animation:show .35s ease-out forwards}@keyframes show{from{opacity:0;transform:translateX(-8px)}to{opacity:1;transform:none}}
  .art{opacity:0;animation:show 1s ease-out 1.1s forwards}
  .a{fill:${A}}
  .fg{fill:${C.fog};opacity:.45;animation:sway 7s ease-in-out infinite alternate}@keyframes sway{to{transform:translateX(14px)}}
  .caret{animation:cb 1s steps(1) infinite}@keyframes cb{50%{opacity:0}}
</style>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="16" fill="${C.panel}" stroke="${C.line}"/>
<path d="M.5 16.5 A16 16 0 0 1 16.5 .5 H${W - 16.5} A16 16 0 0 1 ${W - .5} 16.5 V44 H.5Z" fill="${C.bar}"/>
<line x1="0" y1="44" x2="${W}" y2="44" stroke="${C.line}"/>
<circle cx="28" cy="22" r="6.5" fill="#ff5f57"/><circle cx="50" cy="22" r="6.5" fill="#febc2e"/><circle cx="72" cy="22" r="6.5" fill="${A}"/>
<text x="${W / 2}" y="27" text-anchor="middle" fill="${C.dim}" font-size="14">${esc(lc(USER))}@github: ~</text>
<rect width="${W}" height="${H}" rx="16" fill="url(#g)"/>
<text x="64" y="82" fill="${A}">❯</text>
<g clip-path="url(#cmd)"><text x="96" y="82" fill="${C.text}">${cmd}</text></g>
<g class="art">${lines(mtn, 'a')}${lines(fog, 'fg')}</g>
<g class="ln" style="animation-delay:1.3s"><text x="${X}" y="${Y0 - 52}" font-weight="700" font-size="20px"><tspan fill="${A}">${esc(lc(USER).split('-')[0])}</tspan><tspan fill="${C.muted}">@</tspan><tspan fill="#fff">${esc(lc(USER).split('-').slice(1).join('-') || 'github')}</tspan></text></g>
<g class="ln" style="animation-delay:1.4s"><text x="${X}" y="${Y0 - 28}" fill="${C.line}">────────────────────────────────────</text></g>
${info}
<g class="ln" style="animation-delay:${f(endT)}s">${blocks}</g>
<g class="ln" style="animation-delay:${f(endT + 0.3)}s"><text x="64" y="${H - 34}" fill="${A}">❯</text><rect class="caret" x="96" y="${H - 48}" width="10" height="19" fill="${C.text}"/></g>
<rect width="${W}" height="${H}" rx="16" fill="url(#scan)"/>
</svg>`;
}

// ------------------------------------------------------------------ project cards (icon picked from repo name/description/topics)
const ICONS = [
  [/connect|share|cast|sync|\btv\b|remote/, 'connect'],
  [/desktop|windows|macos|linux/, 'desktop'],
  [/source|api|data|database|server|scrap|backend/, 'data'],
  [/schedule|timer|clock|planner|daily|reminder/, 'clock'],
  [/game|cultivation|rpg|play|mod\b/, 'game'],
  [/web|site|blog|portfolio|page/, 'globe'],
  [/bot|ai|llm|agent/, 'bot'],
];
const GLYPH = {
  connect: `<rect x="-20" y="-12" width="22" height="15" rx="2"/><path d="M-13 8h8"/><rect x="7" y="-5" width="13" height="20" rx="2.5"/><path class="pulse" d="M-1 -19q8 -6 16 0"/><path class="pulse p2" d="M-5 -25q12 -9 24 0"/>`,
  desktop: `<rect x="-22" y="-17" width="44" height="28" rx="3"/><path d="M-8 18h16M0 11v7"/><path class="pulse" d="M-9 -3l5 5l10 -10"/>`,
  data: `<ellipse cx="0" cy="-12" rx="17" ry="6"/><path d="M-17 -12v10a17 6 0 0 0 34 0v-10M-17 -2v10a17 6 0 0 0 34 0v-10"/><circle class="pulse" cx="10" cy="5" r="2" fill="${A}"/>`,
  clock: `<circle r="18"/><path d="M0 0V-10M0 0L8 5"/><path class="spin" d="M0 -25v-4M25 0h4M0 25v4M-25 0h-4"/>`,
  game: `<rect x="-22" y="-12" width="44" height="26" rx="12"/><path d="M-12 -1v8M-16 3h8"/><circle class="pulse" cx="10" cy="0" r="2" fill="${A}"/><circle class="pulse p2" cx="15" cy="6" r="2" fill="${A}"/>`,
  globe: `<circle r="19"/><path d="M-19 0h38M0 -19c-9 10 -9 28 0 38M0 -19c9 10 9 28 0 38"/>`,
  bot: `<rect x="-17" y="-12" width="34" height="26" rx="6"/><path d="M0 -12v-7"/><circle class="pulse" cx="-7" cy="1" r="2.5" fill="${A}"/><circle class="pulse" cx="7" cy="1" r="2.5" fill="${A}"/>`,
  code: `<path d="M-10 -12l-12 12l12 12M10 -12l12 12l-12 12"/><path class="pulse" d="M4 -16l-8 32"/>`,
};
function card(repo, n, contributed) {
  const W = 640, H = 250;
  const hay = lc(`${repo.name} ${repo.description || ''} ${repo.repositoryTopics?.nodes.map(t => t.topic.name).join(' ') || ''}`);
  const icon = (ICONS.find(([re]) => re.test(hay)) || [, 'code'])[1];
  const title = pretty(repo.name);
  const tSize = Math.min(27, 400 / (title.length * 0.56));
  const desc = (!contributed && cfg.projects.descriptions?.[repo.name]) || repo.description || 'No description yet.';
  const lines = wrap(desc, 50);
  const lang = repo.primaryLanguage?.name || '—', lColor = repo.primaryLanguage?.color || C.muted;
  const right = contributed
    ? [`★ ${repo.stargazerCount}`, `${repo.yourCommits} commit${repo.yourCommits === 1 ? '' : 's'} by me`]
    : [...(repo.stargazerCount ? [`★ ${repo.stargazerCount}`] : []), ...(repo.repositoryTopics?.nodes.slice(0, 2).map(t => t.topic.name) || []), `updated ${ago(repo.pushedAt)}`];
  let px = W - 30; const pills = right.slice().reverse().map(t => { const w = t.length * 8.4 + 24; px -= w; const s = `<rect x="${f(px)}" y="200" width="${f(w)}" height="26" rx="13" fill="${A}" fill-opacity=".08" stroke="${A}" stroke-opacity=".3"/><text x="${f(px + w / 2)}" y="217.5" text-anchor="middle" font-family="${MONO}" font-size="13" fill="${C.soft}">${esc(t)}</text>`; px -= 8; return s; }).join('');
  const per = 2 * (W + H - 4);
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${C.bar}"/><stop offset="1" stop-color="${C.ink}"/></linearGradient>
  <radialGradient id="tile" cx=".5" cy=".5" r=".6"><stop offset="0" stop-color="${A}" stop-opacity=".26"/><stop offset="1" stop-color="${A}" stop-opacity=".03"/></radialGradient>
  <filter id="gl" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3.5" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<style>
  .run{stroke-dasharray:150 ${per - 150};animation:run 7s linear infinite;animation-delay:-${f(n * 1.7)}s}@keyframes run{to{stroke-dashoffset:-${per}}}
  .pulse{animation:pu 2s ease-in-out infinite}.p2{animation-delay:.35s}@keyframes pu{0%,100%{opacity:.25}50%{opacity:1}}
  .spin{animation:sp 9s linear infinite}@keyframes sp{to{transform:rotate(360deg)}}
</style>
<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="18" fill="url(#bg)" stroke="${C.line}"/>
<rect class="run" x="1" y="1" width="${W - 2}" height="${H - 2}" rx="18" fill="none" stroke="${A}" stroke-width="2" stroke-linecap="round" filter="url(#gl)"/>
<text x="${W - 26}" y="74" text-anchor="end" font-family="${SANS}" font-weight="800" font-size="64" fill="#fff" opacity=".04">${String(n).padStart(2, '0')}</text>
<rect x="30" y="30" width="72" height="72" rx="18" fill="url(#tile)" stroke="${A}" stroke-opacity=".4"/>
<g transform="translate(66 66)" fill="none" stroke="${A}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" filter="url(#gl)">${GLYPH[icon]}</g>
<text x="124" y="60" font-family="${SANS}" font-weight="700" font-size="${f(tSize)}" fill="#ffffff">${esc(title)}</text>
<text x="124" y="88" font-family="${MONO}" font-size="14" fill="${C.dim}">${esc(repo.nameWithOwner)}</text>
${lines.map((l, i) => `<text x="32" y="${142 + i * 26}" font-family="${SANS}" font-size="19" fill="${C.muted}">${esc(l)}</text>`).join('')}
<circle cx="40" cy="213" r="6" fill="${lColor}"/>
<text x="54" y="218.5" font-family="${MONO}" font-size="14" fill="${C.text}">${esc(lang)}</text>
${pills}
</svg>`;
}

// ------------------------------------------------------------------ tech stack chips
function stack() {
  const W = 1280, gap = 16, CH = 64, CW = 13.8, maxRow = 1180;
  const rows = [[]]; let acc = 0;
  for (const it of cfg.stack) { const w = it[0].length * CW + 76; if (acc + w > maxRow && rows.at(-1).length) { rows.push([]); acc = 0; } rows.at(-1).push([...it, w]); acc += w + gap; }
  let out = '', k = 0;
  rows.forEach((row, ri) => {
    let x = (W - (row.reduce((a, it) => a + it[2], 0) + gap * (row.length - 1))) / 2; const y = 20 + ri * (CH + 22);
    for (const [name, c, w] of row) { out += `<g class="chip" style="animation-delay:${f(k++ * 0.35)}s"><rect x="${f(x)}" y="${y}" width="${f(w)}" height="${CH}" rx="${CH / 2}" fill="${C.panel}" stroke="${C.line}" stroke-width="1.5"/><circle cx="${f(x + 32)}" cy="${y + CH / 2}" r="16" fill="${c}" opacity=".16"/><circle cx="${f(x + 32)}" cy="${y + CH / 2}" r="8" fill="${c}"/><text x="${f(x + 56)}" y="${y + CH / 2 + 8}" font-family="${MONO}" font-size="23" fill="${C.text}">${esc(name)}</text></g>`; x += w + gap; }
  });
  const H = 20 + rows.length * (CH + 22) + 10;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><style>.chip{animation:fl 4.5s ease-in-out infinite}@keyframes fl{0%,100%{transform:translateY(0)}50%{transform:translateY(-5px)}}</style>${out}</svg>`;
}

// ------------------------------------------------------------------ footer: fog rolling over a ridge
function footer() {
  const W = 1280, H = 180;
  const band = (y, a) => { let d = `M0 ${y}`; for (let x = 0; x <= 2560; x += 160) d += ` Q ${x + 80} ${y + ((x / 160) % 2 ? a : -a)} ${x + 160} ${y}`; return d + ` V ${H} H 0Z`; };
  let ridge = 'M0 150'; for (let x = 0; x <= W; x += 20) ridge += ` L${x} ${f(140 + 14 * Math.sin(x * 0.006) + 6 * Math.sin(x * 0.021 + 1))}`; ridge += ` V${H} H0Z`;
  return `
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs><linearGradient id="fg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${C.ink}" stop-opacity="0"/><stop offset="1" stop-color="${mix(A, C.ink, 0.9)}"/></linearGradient>
<clipPath id="c"><rect width="${W}" height="${H}" rx="18"/></clipPath><filter id="b" x="-10%" y="-100%" width="120%" height="300%"><feGaussianBlur stdDeviation="7"/></filter></defs>
<style>.a{animation:d 40s linear infinite}.b{animation:d 26s linear infinite reverse}@keyframes d{to{transform:translateX(-1280px)}}
.t{animation:p 5s ease-in-out infinite}@keyframes p{0%,100%{opacity:.55}50%{opacity:1}}</style>
<g clip-path="url(#c)">
<rect width="${W}" height="${H}" fill="url(#fg)"/>
<path d="${ridge}" fill="${mix(A, C.ink, 0.9)}"/>
<g filter="url(#b)"><path class="a" d="${band(118, 12)}" fill="${C.fog}" opacity=".07"/><path class="b" d="${band(140, 9)}" fill="${A}" opacity=".10"/></g>
</g>
<g class="t"><text x="${W / 2}" y="70" text-anchor="middle" font-family="${MONO}" font-size="18" letter-spacing="6" fill="${C.text}"><tspan fill="${A}">霧</tspan>  SEE YOU IN THE MIST  <tspan fill="${A}">霧</tspan></text></g>
</svg>`;
}

// ------------------------------------------------------------------ write everything
fs.mkdirSync(ASSETS, { recursive: true });
for (const old of fs.readdirSync(ASSETS)) if (old.endsWith('.svg')) fs.unlinkSync(path.join(ASSETS, old));

write('header.svg', header());
write('terminal.svg', terminal());
write('stack.svg', stack());
write('footer.svg', footer());

let idx = 1;
const sections = [];
const sec = (title, note) => { const file = `section-${slug(title)}.svg`; write(file, section(String(idx++).padStart(2, '0'), title, note)); return `<img src="./assets/${file}" width="100%" alt="${esc(title.toLowerCase())}" />`; };
const cardBlock = (repos, contributed) => '<p align="center">\n' + repos.map((x, i) => {
  const file = `card-${contributed ? 'c-' : ''}${slug(x.nameWithOwner)}.svg`; write(file, card(x, i + 1, contributed));
  return `  <a href="${x.url}"><img src="./assets/${file}" width="49%" alt="${esc(x.nameWithOwner)}" /></a>`;
}).join('\n') + '\n</p>';

sections.push(sec('WHOAMI'), `<img src="./assets/terminal.svg" width="100%" alt="${esc(cfg.about.map(([k, v]) => `${k}: ${fill(v)}`).join('; '))}" />`);
sections.push(sec('PROJECTS', `${projects.length} of ${own.length} repos`), cardBlock(projects, false));
if (contribs.length) sections.push(sec('CONTRIBUTIONS', `${contribs.length} upstream`), cardBlock(contribs, true));
sections.push(sec('ARSENAL'), `<img src="./assets/stack.svg" width="100%" alt="${esc(cfg.stack.map(s => s[0]).join(', '))}" />`);
const hx = A.slice(1);
sections.push(sec('ACTIVITY'), `<div align="center">

<img src="https://streak-stats.demolab.com?user=${USER}&theme=transparent&hide_border=true&ring=${hx}&fire=${hx}&currStreakLabel=${hx}&sideLabels=86a399&dates=4d6b60&currStreakNum=d6e8e0&sideNums=d6e8e0&stroke=183027" width="80%" alt="Contribution streak" />

<br/><br/>

<img src="https://raw.githubusercontent.com/${USER}/${USER}/output/snake.svg" width="100%" alt="A snake eating my contribution graph" />

</div>`);

const links = (cfg.links || []).map(l => `<a href="${l.url}"><img src="https://img.shields.io/badge/${encodeURIComponent(l.label.replace(/-/g, '--'))}-${hx}?style=for-the-badge&labelColor=08110d" /></a>`).join('\n');
const readme = `<!-- Generated by scripts/build.mjs from profile.config.json. Edit the config, not this file. -->
<div align="center">

<img src="./assets/header.svg" width="100%" alt="${esc(cfg.displayName)}: ${esc(cfg.tagline)}" />

<br/>

${links}
<img src="https://komarev.com/ghpvc/?username=${USER}&label=VISITORS&color=${hx}&style=for-the-badge&labelColor=08110d" />

</div>

${sections.join('\n\n')}

<img src="./assets/footer.svg" width="100%" alt="see you in the mist" />
`;
fs.writeFileSync(path.join(ROOT, 'README.md'), readme);
console.log(`built: ${projects.length} projects (${projects.map(p => p.name).join(', ')}), ${contribs.length} contributions (${contribs.map(c => `${c.nameWithOwner}:${c.yourCommits}`).join(', ')})`);
