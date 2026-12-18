// AI Hub — KAN-7 review queue and receipt confirmation artboards.
// Tokens are copied from design/KAN-5/build-artboards.mjs, the single source of truth for
// design/DESIGN-SYSTEM.md — kept in sync by hand since each ticket's script writes its own
// folder. If you change a token here, change it there too (and in DESIGN-SYSTEM.md).
// Run: node design/KAN-7/build-artboards.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = dirname(fileURLToPath(import.meta.url));
mkdirSync(OUT, { recursive: true });

/* ---------------------------------------------------------------- tokens
   Identical to design/KAN-5/build-artboards.mjs — KAN-7 inherits the baseline; new primitives are text field, segmented choice, check badge, queue banner (see DESIGN-SYSTEM.md section 5). */
const T = {
  bg:         'oklch(0.975 0 0)',
  surface:    '#ffffff',
  sunk:       'oklch(0.945 0 0)',
  line:       'oklch(0.900 0 0)',
  lineStrong: 'oklch(0.800 0 0)',
  ink:        'oklch(0.200 0 0)',
  inkMuted:   'oklch(0.500 0 0)',
  inkFaint:   'oklch(0.650 0 0)',
  chrome:     'oklch(0.160 0 0)',
  chromeRaised:'oklch(0.240 0 0)',
  onDark:     'oklch(0.970 0 0)',
  onDarkMuted:'oklch(0.720 0 0)',
  accent:     'oklch(0.520 0.160 252)',
  accentTint: 'oklch(0.960 0.025 252)',
  positive:   'oklch(0.500 0.130 150)',
  positiveTint:'oklch(0.955 0.030 150)',
  warn:       'oklch(0.520 0.110 70)',
  warnTint:   'oklch(0.955 0.035 75)',
  danger:     'oklch(0.520 0.160 27)',
  dangerTint: 'oklch(0.955 0.028 27)',
};

const FONT = "'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', sans-serif";
const NUM = 'font-variant-numeric: tabular-nums; ';

const R_CTRL = 6;
const R_CARD = 12;

const W = 390, H = 844, TOP = 59, BOTTOM = 34, GUT = 16;
const ROW_H = 64, THUMB = 40;

/* ------------------------------------------------------------ primitives */
const icon = {
  camera: (c, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h1.7a1 1 0 0 0 .84-.46l.92-1.42A1 1 0 0 1 9.8 3.7h4.4a1 1 0 0 1 .84.42l.92 1.42A1 1 0 0 0 16.8 6h1.7A2.5 2.5 0 0 1 21 8.5v8A2.5 2.5 0 0 1 18.5 19h-13A2.5 2.5 0 0 1 3 16.5Z"/><circle cx="12" cy="12.5" r="3.6"/></svg>`,
  chevronLeft: (c, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5 8 12l7 7"/></svg>`,
  receipt: (c, s = 24, sw = 1.5) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.2h12v17.6l-2-1.4-2 1.4-2-1.4-2 1.4-2-1.4-2 1.4Z"/><path d="M9 8h6M9 11.5h6M9 15h3.5"/></svg>`,
  alert: (c, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4.5 21 19.5H3Z"/><path d="M12 10v4"/><circle cx="12" cy="17" r="0.7" fill="${c}" stroke="none"/></svg>`,
};

// Drawn stand-in for a receipt photo. Flat: no shadow, no gradient. Copied verbatim from KAN-5.
const photoPlate = (w, h, r, tone = 'light') => {
  const bg = T.sunk, paper = '#ffffff', rule = T.line, edge = T.line;
  const pw = Math.round(w * 0.44), ph = Math.round(h * 0.64);
  return `<div style="width: ${w}px; height: ${h}px; border-radius: ${r}px; background: ${bg}; border: 1px solid ${edge}; display: flex; align-items: center; justify-content: center; overflow: hidden; flex-shrink: 0;">
      <div style="width: ${pw}px; height: ${ph}px; background: ${paper}; transform: rotate(-3deg); display: flex; flex-direction: column; gap: ${Math.max(3, Math.round(ph / 16))}px; padding: ${Math.max(4, Math.round(pw / 8))}px;">
        ${Array.from({ length: 6 }, (_, i) => `<div style="height: 2px; background: ${rule}; width: ${[70, 100, 100, 88, 100, 52][i]}%;"></div>`).join('')}
      </div>
    </div>`;
};

const badge = (kind) => {
  const map = {
    pending:  ['Not read yet', T.warn, T.warnTint],
    review:   ['Needs a check', T.danger, T.dangerTint],
    extracted:['Read', T.positive, T.positiveTint],
  };
  const [label, fg, bg] = map[kind];
  return `<span style="display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: ${R_CTRL}px; background: ${bg}; color: ${fg}; font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; white-space: nowrap;">${label}</span>`;
};

const listRow = (opts) => {
  const { title, meta, right, tint, last } = opts;
  return `<div style="display: flex; align-items: center; gap: 12px; height: ${ROW_H}px; padding: 0 ${GUT}px; background: ${tint || 'transparent'}; box-shadow: ${last ? 'none' : `inset 0 -1px 0 0 ${T.line}`}; cursor: pointer;">
      ${photoPlate(THUMB, THUMB, R_CTRL)}
      <div style="display: flex; flex-direction: column; gap: 2px; flex-grow: 1; min-width: 0;">
        <div style="font-size: 16px; font-weight: 600; color: ${T.ink}; letter-spacing: -0.008em;">${title}</div>
        <div style="font-size: 13px; color: ${T.inkMuted}; ${NUM}">${meta}</div>
      </div>
      <div style="display: flex; align-items: center; justify-content: flex-end; min-width: 88px; flex-shrink: 0;">${right}</div>
    </div>`;
};

// New primitive for this ticket: a skeleton row, same geometry as listRow so the swap-in
// on data arrival cannot reflow. Fill is --sunk (the token already used for inset wells);
// no new colour token needed. The pulse explains a state change (loading), the one motion
// exception the system allows.
const skeletonRow = (last) => `<div style="display: flex; align-items: center; gap: 12px; height: ${ROW_H}px; padding: 0 ${GUT}px; box-shadow: ${last ? 'none' : `inset 0 -1px 0 0 ${T.line}`};">
    <div class="sk" style="width: ${THUMB}px; height: ${THUMB}px; border-radius: ${R_CTRL}px; background: ${T.sunk}; flex-shrink: 0;"></div>
    <div style="display: flex; flex-direction: column; gap: 6px; flex-grow: 1; min-width: 0;">
      <div class="sk" style="width: 96px; height: 14px; border-radius: ${R_CTRL}px; background: ${T.sunk};"></div>
      <div class="sk" style="width: 64px; height: 11px; border-radius: ${R_CTRL}px; background: ${T.sunk};"></div>
    </div>
    <div class="sk" style="width: 60px; height: 20px; border-radius: ${R_CTRL}px; background: ${T.sunk}; flex-shrink: 0;"></div>
  </div>`;

// New primitive: refresh spinner. Accent stroke — this is progress feedback, the same
// exemption the upload progress bar uses; it is the only other place the accent fills/draws a shape.
const spinner = (s = 20) => `<svg class="spin" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="${T.line}" stroke-width="2.5"/><path d="M21 12a9 9 0 0 0-9-9" stroke="${T.accent}" stroke-width="2.5" stroke-linecap="round"/></svg>`;

const btnPrimary = (label, glyph = '') => `<button style="width: 100%; height: 48px; border: none; border-radius: ${R_CTRL}px; background: ${T.ink}; color: #ffffff; font-family: ${FONT}; font-size: 16px; font-weight: 600; letter-spacing: -0.008em; display: flex; align-items: center; justify-content: center; gap: 8px; cursor: pointer;">${glyph}${label}</button>`;

const banner = (tone, title, body) => {
  const [fg, bg] = tone === 'danger' ? [T.danger, T.dangerTint] : [T.warn, T.warnTint];
  return `<div style="display: flex; gap: 10px; padding: 12px 14px; border-radius: ${R_CARD}px; background: ${bg};">
      <div style="flex-shrink: 0; padding-top: 2px;">${icon.alert(fg, 18)}</div>
      <div style="display: flex; flex-direction: column; gap: 3px;">
        <div style="font-size: 15px; font-weight: 600; color: ${fg}; letter-spacing: -0.006em;">${title}</div>
        <div style="font-size: 14px; line-height: 20px; color: ${T.ink};">${body}</div>
      </div>
    </div>`;
};

const screenTitle = (text, sub) => `<div style="padding: 4px ${GUT}px 12px; display: flex; align-items: baseline; justify-content: space-between; gap: 12px;">
    <div style="font-size: 28px; font-weight: 700; letter-spacing: -0.021em; color: ${T.ink};">${text}</div>
    ${sub ? `<div style="font-size: 13px; color: ${T.inkMuted}; ${NUM}">${sub}</div>` : ''}
  </div>`;

const backRow = (label = 'Projects') => `<div style="display: flex; align-items: center; gap: 2px; height: 44px; padding: 0 ${GUT - 5}px;">
    ${icon.chevronLeft(T.accent, 18)}<span style="font-size: 15px; font-weight: 500; color: ${T.accent}; letter-spacing: -0.006em;">${label}</span>
  </div>`;

const spec = (text) => `<div style="position: absolute; left: 0; right: 0; bottom: 0; padding: 5px ${GUT}px; background: ${T.sunk}; border-top: 1px solid ${T.line}; font-size: 10px; font-weight: 500; letter-spacing: 0.015em; color: ${T.inkFaint};">${text}</div>`;

const wrap = (inner, pw = W, ph = H, extraStyle = '') => `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600;700&display=swap">
  <style>
    body { margin: 0; font-family: ${FONT}; -webkit-font-smoothing: antialiased; }
    * { box-sizing: border-box; }
    button { font-family: ${FONT}; }
    a { color: ${T.accent}; text-decoration: none; }
    a:hover { color: oklch(0.42 0.16 252); }
    ${extraStyle}
  </style>
</helmet>
${inner}
</x-dc>
<script data-dc-script data-props='{"$preview":{"width":${pw},"height":${ph}}}'>
class Component extends DCLogic {
  renderVals() { return {}; }
}
</script>
</body>
</html>
`;

const phone = (body, bg = T.bg) => `<div style="width: ${W}px; height: ${H}px; background: ${bg}; position: relative; overflow: hidden; display: flex; flex-direction: column;">
${body}
</div>`;

const topInset = `<div style="height: ${TOP}px; flex-shrink: 0;"></div>`;
const bottomInset = `<div style="height: ${BOTTOM}px; flex-shrink: 0;"></div>`;

/* ---------------------------------------------------- KAN-7 additions */
icon.expand = (c, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg>`;
icon.chevronRight = (c, s = 18) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 5 7 7-7 7"/></svg>`;
icon.check = (c, s = 28) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.8 2.8L16 9.5"/></svg>`;
icon.close = (c, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`;

// Confirmed receipts get a fourth badge: "Checked" (positive). Internal name `confirmed` is never shown.
const badge2 = (kind) => kind === 'checked'
  ? `<span style="display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: ${R_CTRL}px; background: ${T.positiveTint}; color: ${T.positive}; font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase;">Checked</span>` : badge(kind);

const amount = (v, cur = 'PLN') => `<span style="font-size: 19px; font-weight: 600; color: ${T.ink}; ${NUM}">${v}<span style="font-size: 13px; font-weight: 400; color: ${T.inkMuted}; margin-left: 4px;">${cur}</span></span>`;
const noTotal = `<span style="font-size: 13px; color: ${T.inkMuted};">No total</span>`;

// New primitive: text field. Label above (Label style), 48 tall input, control radius, 1px --line-strong.
// Error: 1px --danger border (2px via inset shadow is NOT used - border only), message 13 in --danger below.
const field = ({ label, value, placeholder, error, hint, flex, suffix, disabled }) => `<div style="flex-shrink: 0; display: flex; flex-direction: column; gap: 6px; ${flex ? `flex: ${flex}; min-width: 0;` : ''} ${disabled ? 'opacity: 0.5;' : ''}">
    <div style="font-size: 13px; line-height: 18px; color: ${T.inkMuted};">${label}</div>
    <div style="display: flex; align-items: center; height: 48px; padding: 0 12px; border-radius: ${R_CTRL}px; background: ${T.surface}; border: 1px solid ${error ? T.danger : T.lineStrong};">
      <div style="flex-grow: 1; font-size: 16px; ${NUM} color: ${value ? T.ink : T.inkFaint};">${value || placeholder || ''}</div>
      ${suffix || ''}
    </div>
    ${error ? `<div style="font-size: 13px; line-height: 18px; color: ${T.danger};">${error}</div>` : hint ? `<div style="font-size: 13px; line-height: 18px; color: ${T.inkMuted};">${hint}</div>` : ''}
  </div>`;

// New primitive: segmented choice for enum fields (payment_method). 44 tall cells, control radius,
// selected = 2px ink border + 600 weight; no accent, no fill.
const segmented = (label, opts, sel, disabled) => `<div style="flex-shrink: 0; display: flex; flex-direction: column; gap: 6px; ${disabled ? 'opacity: 0.5;' : ''}">
    <div style="font-size: 13px; line-height: 18px; color: ${T.inkMuted};">${label}</div>
    <div style="display: flex; gap: 8px;">${opts.map(o => `<div style="flex: 1; height: 44px; display: flex; align-items: center; justify-content: center; border-radius: ${R_CTRL}px; background: ${T.surface}; font-size: 15px; ${o === sel ? `font-weight: 600; color: ${T.ink}; border: 2px solid ${T.ink};` : `color: ${T.inkMuted}; border: 1px solid ${T.lineStrong};`}">${o}</div>`).join('')}</div>
  </div>`;

// New primitive: queue banner on the receipts list. 56 tall tappable row, danger-tint, card radius.
const queueBanner = (n) => `<div style="display: flex; align-items: center; gap: 10px; height: 56px; margin: 0 ${GUT}px 12px; padding: 0 14px; border-radius: ${R_CARD}px; background: ${T.dangerTint};">
    ${icon.alert(T.danger, 18)}
    <div style="flex-grow: 1; font-size: 15px; font-weight: 600; color: ${T.danger}; letter-spacing: -0.006em; ${NUM}">${n} receipts need a check</div>
    ${icon.chevronRight(T.danger, 18)}
  </div>`;

const toast = (text) => `<div style="position: absolute; left: ${GUT}px; right: ${GUT}px; bottom: ${BOTTOM + 70}px; display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-radius: ${R_CARD}px; background: ${T.chrome}; color: ${T.onDark}; font-size: 15px;">${icon.check(T.onDark, 18)}${text}</div>`;

const photoPane = (state) => {
  const h = 180;
  if (state === 'loading') return `<div class="sk" style="height: ${h}px; background: ${T.sunk}; border-bottom: 1px solid ${T.line}; flex-shrink: 0;"></div>`;
  if (state === 'error') return `<div style="height: ${h}px; background: ${T.sunk}; border-bottom: 1px solid ${T.line}; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; flex-shrink: 0;">
      ${icon.alert(T.inkMuted, 24)}
      <div style="font-size: 15px; font-weight: 600; color: ${T.ink}; margin-top: 4px;">Couldn&#39;t load the photo</div>
      <div style="font-size: 13px; color: ${T.inkMuted};">You can still fill in the fields below.</div>
      <div style="display: flex; align-items: center; height: 44px; font-size: 15px; font-weight: 600; color: ${T.accent};">Try again</div>
    </div>`;
  return `<div style="position: relative; height: ${h}px; background: ${T.sunk}; border-bottom: 1px solid ${T.line}; display: flex; align-items: center; justify-content: center; flex-shrink: 0; overflow: hidden;">
      ${photoPlate(150, 150, 0)}
      <div style="position: absolute; right: 8px; bottom: 8px; width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; border-radius: ${R_CTRL}px; background: ${T.chromeRaised};">${icon.expand(T.onDark, 18)}</div>
    </div>`;
};

const lineItems = (n) => `<div style="flex-shrink: 0; display: flex; align-items: center; justify-content: space-between; height: 44px; padding: 0 12px; border-radius: ${R_CTRL}px; background: ${T.sunk};">
    <div style="font-size: 15px; color: ${T.ink};">Items on the receipt</div><div style="font-size: 15px; color: ${T.inkMuted}; ${NUM}">${n}</div></div>`;

// `scrolled` pins the form content to the bottom of its viewport, i.e. scrolled to the end.
const detail = ({ scrolled = false, photo = 'ok', form = {}, bar, banner: bn, dim, spec: sp, title = 'Needs a check', overlay = '' }) => {
  const f = Object.assign({ merchant: 'Biedronka', date: '31 Aug 2026', total: '', cur: 'PLN', tax: '', pay: 'Card' }, form);
  const loading = photo === 'loading' && form.__loading;
  return wrap(phone(`
${topInset}
<div style="display: flex; align-items: center; justify-content: space-between; height: 44px; padding: 0 ${GUT - 5}px 0 ${GUT - 5}px; flex-shrink: 0;">
  <div style="display: flex; align-items: center; gap: 2px;">${icon.chevronLeft(T.accent, 18)}<span style="font-size: 15px; font-weight: 500; color: ${T.accent};">Needs a check</span></div>
  <div style="font-size: 13px; color: ${T.inkMuted}; ${NUM}">31 Aug, 19:22</div>
</div>
${photoPane(photo)}
<div style="flex: 1 1 0; min-height: 0; overflow: hidden; background: ${T.surface}; padding: 0 ${GUT}px; display: flex; flex-direction: column; justify-content: ${scrolled ? 'flex-end' : 'flex-start'};">
<div style="flex-shrink: 0; display: flex; flex-direction: column; gap: 16px; padding: 16px 0 24px;">
  ${bn || ''}
  ${loading ? [0,1,2,3].map(() => `<div style="display: flex; flex-direction: column; gap: 6px;"><div class="sk" style="width: 72px; height: 12px; border-radius: ${R_CTRL}px; background: ${T.sunk};"></div><div class="sk" style="height: 48px; border-radius: ${R_CTRL}px; background: ${T.sunk};"></div></div>`).join('') : `
  ${field({ label: 'Store', value: f.merchant, error: f.eMerchant, disabled: dim })}
  ${field({ label: 'Date', value: f.date, error: f.eDate, disabled: dim })}
  <div style="flex-shrink: 0; display: flex; gap: 12px;">
    ${field({ label: 'Total', value: f.total, placeholder: '0.00', error: f.eTotal, flex: 2, disabled: dim, hint: f.total || f.eTotal ? '' : 'We couldn&#39;t read this one' })}
    ${field({ label: 'Currency', value: f.cur, error: f.eCur, flex: 1, disabled: dim })}
  </div>
  ${field({ label: 'Tax (optional)', value: f.tax, placeholder: '0.00', error: f.eTax, disabled: dim })}
  ${segmented('Paid with', ['Card', 'Cash', 'Other'], f.pay, dim)}
  ${lineItems(4)}`}
</div></div>
<div style="flex-shrink: 0; padding: 10px ${GUT}px 0; background: ${T.bg}; border-top: 1px solid ${T.line}; display: flex; flex-direction: column; gap: 10px;">
  ${bar}
</div>
${bottomInset}
${overlay}
${spec(sp + (scrolled ? ' · scrolled to the end of the form' : ' · form scrolls under the pinned Save button'))}
`), W, H, `
    @keyframes sk-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
    .sk { animation: sk-pulse 1.1s ease-in-out infinite; }
  `);
};

const queueScreen = (inner, sp, extra = '') => wrap(phone(`
${topInset}
${backRow('Receipts')}
${inner}
${bottomInset}
${extra}
${spec(sp)}
`));

/* ------------------------------------------------------------- artboards */
const files = {};
const q = (title, meta, right, last) => listRow({ title, meta, right, last });

files['QueueEntry.dc.html'] = wrap(phone(`
${topInset}
${backRow()}
${screenTitle('Receipts', '6 receipts')}
${queueBanner(3)}
<div style="flex-grow: 1; overflow: hidden; background: ${T.surface}; border-top: 1px solid ${T.line};">
  ${q('Receipt', 'Today, 14:32', badge('pending'))}
  ${q('Orlen', 'Today, 08:03', badge('review'))}
  ${q('Receipt', 'Yesterday, 18:44', badge('review'))}
  ${q('Żabka', 'Yesterday, 12:10', amount('18.40'))}
  ${q('Biedronka', '31 Aug, 19:22', badge('review'))}
  ${q('Lidl', '30 Aug, 08:15', amount('64.12'), true)}
</div>
<div style="flex-shrink: 0; padding: 10px ${GUT}px 0; background: ${T.bg}; border-top: 1px solid ${T.line};">${btnPrimary('Capture receipt', icon.camera('#ffffff', 20))}</div>
${bottomInset}
${spec('Entry points · 6 receipts, newest first, 3 need a check = banner count · banner opens the queue · a "Needs a check" row opens that receipt directly')}
`));

files['QueuePopulated.dc.html'] = queueScreen(`
${screenTitle('Needs a check', '3 receipts')}
<div style="padding: 0 ${GUT}px 12px; font-size: 13px; color: ${T.inkMuted};">Oldest first</div>
<div style="flex-grow: 1; overflow: hidden; background: ${T.surface}; border-top: 1px solid ${T.line};">
  ${q('Biedronka', '31 Aug, 19:22', noTotal)}
  ${q('Receipt', 'Yesterday, 18:44', noTotal)}
  ${q('Orlen', 'Today, 08:03', amount('212.90'), true)}
</div>`, 'AC-1 · queue, populated · only receipts that need a check · oldest first · count in header');

files['QueueEmpty.dc.html'] = queueScreen(`
${screenTitle('Needs a check')}
<div style="flex-grow: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 0 40px 70px; text-align: center;">
  ${icon.check(T.positive, 30)}
  <div style="font-size: 17px; font-weight: 600; color: ${T.ink}; letter-spacing: -0.01em; margin-top: 2px;">All caught up</div>
  <div style="font-size: 15px; line-height: 21px; color: ${T.inkMuted};">Every receipt has been read or checked.</div>
</div>
<div style="flex-shrink: 0; padding: 10px ${GUT}px 0;">${btnPrimary('Back to receipts')}</div>`, 'AC-1 · queue, empty · the good case, stated positively · way out: back to receipts');

files['QueueSaved.dc.html'] = queueScreen(`
${screenTitle('Needs a check', '2 receipts')}
<div style="padding: 0 ${GUT}px 12px; font-size: 13px; color: ${T.inkMuted};">Oldest first</div>
<div style="flex-grow: 1; overflow: hidden; background: ${T.surface}; border-top: 1px solid ${T.line};">
  ${q('Receipt', 'Yesterday, 18:44', noTotal)}
  ${q('Orlen', 'Today, 08:03', amount('212.90'), true)}
</div>`, 'AC-3 · after save · receipt leaves the queue, count drops, it shows as "Checked" in the main list', toast('Receipt checked'));

files['DetailLoading.dc.html'] = detail({ photo: 'loading', form: { __loading: true }, bar: btnPrimary('Save receipt').replace('background: ' + T.ink, 'opacity: 0.35; background: ' + T.ink), spec: 'AC-2 · detail, loading · photo and fields load together · Save disabled' });

files['Detail.dc.html'] = detail({ bar: btnPrimary('Save receipt'), spec: 'AC-2 · detail · photo + a field for every schema field, pre-filled · back leaves with no change (AC-5)' });

files['DetailErrors.dc.html'] = detail({
  form: { date: '31 Augst 2026', eDate: 'Couldn&#39;t read this date. Use a date like 31 Aug 2026.', total: '', eTotal: 'Enter the total.', tax: '-3.20', eTax: 'Can&#39;t be below 0.' },
  banner: banner('warn', '3 fields need fixing', 'Fix the fields marked below, then save again.'),
  bar: btnPrimary('Save receipt'), spec: 'AC-4 · per-field errors from the 400 · receipt stays "Needs a check" · fields keep what the user typed' });

files['DetailSaving.dc.html'] = detail({ form: { total: '48.20', tax: '9.01' }, dim: true,
  bar: `<div style="width: 100%; height: 48px; border-radius: ${R_CTRL}px; background: ${T.ink}; opacity: 0.35; color: #fff; font-size: 16px; font-weight: 600; display: flex; align-items: center; justify-content: center; gap: 10px;">Saving your receipt</div>`,
  spec: 'AC-3 · saving · fields locked, button disabled, no double-submit' });

files['DetailSaveFailed.dc.html'] = detail({ form: { total: '48.20', tax: '9.01' },
  bar: banner('danger', 'Couldn&#39;t save that receipt', 'Check your connection. What you typed is still here.') + btnPrimary('Try again'),
  spec: 'AC-3 · save failed (network or server) · Try again resubmits · back still available' });

files['DetailPhotoError.dc.html'] = detail({ photo: 'error', form: { total: '48.20', tax: '9.01' }, bar: btnPrimary('Save receipt'),
  spec: 'AC-7 / AC-8 · photo failed or link expired · Try again fetches a fresh link · form stays usable' });

files['DetailScrolled.dc.html'] = detail({ scrolled: true, form: { total: '48.20', tax: '9.01' }, bar: btnPrimary('Save receipt'), spec: 'AC-2 · Paid with and Items on the receipt, in full' });
files['DetailErrorsScrolled.dc.html'] = detail({ scrolled: true,
  form: { date: '31 Augst 2026', eDate: 'Couldn&#39;t read this date. Use a date like 31 Aug 2026.', total: '', eTotal: 'Enter the total.', tax: '-3.20', eTax: 'Can&#39;t be below 0.' },
  banner: banner('warn', '3 fields need fixing', 'Fix the fields marked below, then save again.'),
  bar: btnPrimary('Save receipt'), spec: 'AC-4 · errors, rows below the fold shown in full' });

files['PhotoZoom.dc.html'] = wrap(`<div style="width: ${W}px; height: ${H}px; background: ${T.chrome}; position: relative; overflow: hidden; display: flex; flex-direction: column;">
  ${topInset}
  <div style="display: flex; align-items: center; justify-content: space-between; height: 44px; padding: 0 ${GUT}px; flex-shrink: 0;">
    <div style="display: flex; align-items: center; justify-content: center; width: 44px; height: 44px; margin-left: -12px;">${icon.close(T.onDark, 20)}</div>
    <div style="font-size: 13px; color: ${T.onDarkMuted}; ${NUM}">Pinch to zoom</div>
  </div>
  <div style="flex-grow: 1; display: flex; align-items: center; justify-content: center; overflow: hidden;"><div style="transform: scale(2.3);">${photoPlate(300, 460, 0)}</div></div>
  ${bottomInset}
  ${spec('AC-2 · photo zoom · full-screen, pinch and pan, double-tap to reset · inline photo also pinches')}
</div>`);

files['QueueEntry.dc.html'] = files['QueueEntry.dc.html'];

for (const [name, html] of Object.entries(files)) writeFileSync(join(OUT, name), html, 'utf8');
console.log(`wrote ${Object.keys(files).length} artboards to ${OUT}`);
