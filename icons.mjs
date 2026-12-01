const shapes = {
  // Navigation & views
  today:
    '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v4.5l3 2"/><path d="M12 2v1.5M12 20.5V22"/>',
  program:
    '<rect x="3.5" y="4.5" width="17" height="16" rx="3"/><path d="M8 2.5v4M16 2.5v4M3.5 9.5h17M7.5 14h3m3 0h3M7.5 17.5h6"/>',
  progress:
    '<path d="M3 19h18"/><path d="m5 15 4.5-4.5 3.5 3 6-7"/><path d="M15.5 6.5H19V10"/>',
  planner:
    '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 9h16M9 9v11"/>',
  library: '<path d="M4 5h4v15H4zM10 5h4v15h-4zM16 6l3-1 4 14-3 1z"/>',
  dashboard: '<path d="M4 20h16M6 16v-5m6 5V4m6 12V8"/>',
  calendar:
    '<rect x="3.5" y="5" width="17" height="16" rx="3"/><path d="M7.5 3v4M16.5 3v4M4 10h16"/>',

  // Disciplines
  climb: '<path d="m2 19 8-14 6 10 2-4 5 8ZM7 10.5l3 2 2.5-3"/>',
  run: '<path d="m4 8 3-3 5 8 3 1 3 1c2 0 3 2 3 4H3v-3l4-1-3-7ZM13 10l-3 2m5 0-3 2"/>',
  cali: '<path d="m6 7 11 11m-9-14 3 3-5 5-3-3zm10 10 3 3-5 5-3-3z" transform="translate(0 -1)"/>',
  hands:
    '<circle cx="12" cy="14" r="2"/><path d="M5 20h3l1-8 3-3 3 3 1 8h3M12 9 9 3m3 6 5-7"/>',
  fingers:
    '<rect x="4" y="12" width="13" height="9" rx="3"/><path d="M8 12V6m4 6V4m4 8V6"/>',

  // Controls & telemetry
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
  layers: '<path d="m3 8 9-5 9 5-9 5Zm0 4 9 5 9-5M3 16l9 5 9-5"/>',
  target:
    '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  settings:
    '<path d="M3 7h7m5 0h6M3 17h3m5 0h10"/><circle cx="12.5" cy="7" r="2.5"/><circle cx="8.5" cy="17" r="2.5"/>',
  sliders:
    '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="11" cy="18" r="2" fill="currentColor"/>',
  activity: '<path d="M2 13h5l3-8 4 14 3-8 2 2h3"/>',
  plus: '<path d="M5 12h14m-7-7v14"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  checkCircle:
    '<circle cx="12" cy="12" r="9"/><path d="m8.5 12.2 2.4 2.4 4.8-5.1"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  arrowUp: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  arrowDown: '<path d="M12 5v14m-6-6 6 6 6-6"/>',
  chevron: '<path d="m7 10 5 5 5-5"/>',
  chevronRight: '<path d="m9 6 6 6-6 6"/>',
  chevronLeft: '<path d="m15 6-6 6 6 6"/>',
  play: '<path fill="currentColor" stroke="none" d="M6 3.8a1 1 0 0 1 1.5-.9l13 8.2a1 1 0 0 1 0 1.7l-13 8.3a1 1 0 0 1-1.5-.9z"/>',
  pause: '<path d="M8 5v14m8-14v14"/>',
  skip: '<path d="M5 5l9 7-9 7V5Zm12 0v14"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5Z"/>',
  bolt: '<path d="m14 2-10 12h7l-1 8 10-13h-7z"/>',
  leaf: '<path d="M4 15C2 8 9 5 20 4c1 11-5 17-12 14M4 21l11-11"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  search: '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 5 5"/>',
  book: '<path d="M4 4h12a3 3 0 0 1 3 3v13H6a3 3 0 0 1-3-3V5zm0 13a3 3 0 0 1 3-2h12"/>',
  flag: '<path d="M5 21V4q4-3 8 0t7 0v10q-4 3-8 0t-7 0"/>',
  user: '<circle cx="12" cy="7" r="3.5"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',

  // Adaptive coaching, hardware & lab
  spark:
    '<path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6-5.6-1.9 5.6-1.9Z"/><path d="M19 3v3m-1.5-1.5h3M5 17v3m-1.5-1.5h3"/>',
  shield:
    '<path d="M12 3 5 6v6c0 4.5 3 7.7 7 9 4-1.3 7-4.5 7-9V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>',
  swap: '<path d="M4 8h14m-4-4 4 4-4 4M20 16H6m4 4-4-4 4-4"/>',
  trophy:
    '<path d="M7 4h10v5a5 5 0 0 1-10 0V4Z"/><path d="M7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3M12 14v5M8.5 19h7"/>',
  flame:
    '<path d="M12 3c2.5 3 5 5.4 5 9a5 5 0 1 1-10 0c0-1.9.9-3.7 2-5 .2 1.4 1 2.2 1.8 2.2C11.4 7.3 11.4 5 12 3Z"/>',
  heart:
    '<path d="M12 20s-7.5-4.8-9-9.5A5.2 5.2 0 0 1 12 6.8a5.2 5.2 0 0 1 9 3.7C19.5 15.2 12 20 12 20Z"/>',
  battery:
    '<rect x="3" y="7" width="16" height="10" rx="2"/><path d="M21 10v4M7 10v4m4-4v4"/>',
  volume:
    '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12"/>',
  volumeOff:
    '<path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="m16 9 5 6m0-6-5 6"/>',
  download: '<path d="M12 3v12m-4.5-4.5L12 15l4.5-4.5M4 19h16"/>',
  upload: '<path d="M12 15V3m-4.5 4.5L12 3l4.5 4.5M4 19h16"/>',
  alert:
    '<path d="M12 4 3 19h18L12 4Z"/><path d="M12 10v4m0 3h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  refresh:
    '<path d="M20 11a8 8 0 1 0 2 5.3"/><path d="M20 4v7h-7"/>',
  body: '<circle cx="12" cy="5" r="2.2"/><path d="M6 10h12M12 9v6m-3 6 3-6 3 6"/>',
  dumbbell:
    '<path d="M6 9v6M18 9v6M3 10.5v3M21 10.5v3M6 12h12"/>',
  note: '<path d="M5 4h14v12l-4 4H5V4Z"/><path d="M9 9h6M9 13h4"/>',
  command:
    '<path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3Z"/>',
  keyboard:
    '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8"/>',
  radar:
    '<polygon points="12 3 20.5 9.2 17.3 19.2 6.7 19.2 3.5 9.2"/><polygon points="12 7.5 16.5 10.8 14.8 16.2 9.2 16.2 7.5 10.8" opacity="0.5"/>',
  mountain: '<path d="m3 19 6-11 4 6 3-4 5 9H3Z"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-4 0v4M14 10V4a2 2 0 0 0-4 0v6M10 10V6a2 2 0 0 0-4 0v7a6 6 0 0 0 12 0v-2a2 2 0 0 0-4 0"/>',
  crosshair:
    '<circle cx="12" cy="12" r="7"/><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/>',
  send: '<path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4Z"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
  wand: '<path d="m15 4-1 3-3 1 3 1 1 3 1-3 3-1-3-1-1-3Z"/><path d="m6 13-.7 1.8L3.5 15.5l1.8.7L6 18l.7-1.8 1.8-.7-1.8-.7L6 13Z"/><path d="m14 14-8 8"/>',
};

const esc = (str) =>
  String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

export const icon = (name, size = 18) =>
  `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${shapes[name] || ""}</svg>`;

const ZONE_META = [
  { id: "shoulders", label: "Shoulders", pts: [[64, 72], [116, 72]], r: 10 },
  { id: "upper_back", label: "Upper back", pts: [[90, 76]], r: 11 },
  { id: "elbows", label: "Elbows", pts: [[48, 108], [132, 108]], r: 9 },
  { id: "wrists", label: "Wrists", pts: [[38, 138], [142, 138]], r: 8.5 },
  { id: "fingers", label: "Fingers", pts: [[33, 155], [147, 155]], r: 8 },
  { id: "lower_back", label: "Lower back", pts: [[90, 122]], r: 11 },
  { id: "hips", label: "Hips & core", pts: [[75, 146], [105, 146]], r: 10 },
  { id: "knees", label: "Knees", pts: [[74, 198], [106, 198]], r: 10 },
  { id: "ankles_calves", label: "Ankles & calves", pts: [[73, 244], [107, 244]], r: 9.5 },
];

const LEVEL_NAMES = ["clear", "mild tightness", "sore", "pain / avoid load"];

/**
 * Interactive anatomical body-zone SVG for pre-session readiness & soreness check-in.
 */
export function bodyMapSVG(soreness = {}) {
  const hotspots = ZONE_META.map((z) => {
    const level = Math.max(0, Math.min(3, Number(soreness[z.id] || 0)));
    const circles = z.pts
      .map(
        ([cx, cy]) =>
          `<circle class="zone-halo" cx="${cx}" cy="${cy}" r="${z.r + 4}" /><circle class="zone-dot" cx="${cx}" cy="${cy}" r="${z.r}" />`,
      )
      .join("");
    return `<g class="body-zone" data-zone="${z.id}" data-level="${level}" role="button" tabindex="0" aria-label="${z.label}: ${LEVEL_NAMES[level]}"><title>${z.label} (${LEVEL_NAMES[level]})</title>${circles}</g>`;
  }).join("");

  return `<svg class="body-map-svg" viewBox="0 0 180 272" role="group" aria-label="Interactive body soreness map">
    <g class="body-silhouette" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="90" cy="31" r="14" />
      <path d="M83 45v10m14-10v10" />
      <path d="M62 60c8-5 48-5 56 0l14 44 13 42c1 4-2 8-6 7l-6-2-10-32-8-22v42l6 62 2 50c0 5-5 8-9 8s-8-3-8-8l-4-44-8-46h-8l-8 46-4 44c0 5-4 8-8 8s-9-3-9-8l2-50 6-62V97l-8 22-10 32-6 2c-4 1-7-3-6-7l13-42 14-44Z" />
      <path class="body-axis" d="M90 58v78M68 100h44M72 138h36" stroke-dasharray="2 3" opacity="0.3" />
    </g>
    ${hotspots}
  </svg>`;
}

/**
 * Climber Hand & A2/A4 Pulley Tendon Check-In SVG (toggles `fingers` & `wrists` soreness).
 */
export function handPulleySVG(soreness = {}) {
  const fLevel = Math.max(0, Math.min(3, Number(soreness.fingers || 0)));
  const wLevel = Math.max(0, Math.min(3, Number(soreness.wrists || 0)));
  return `<svg class="hand-pulley-svg" viewBox="0 0 160 190" role="group" aria-label="Climber hand and pulley soreness check-in">
    <g class="hand-outline" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <path d="M52 168v-28c-9-9-16-24-21-38-2-6 2-11 7-10 6 1 11 9 15 18V56c0-5 4-9 8-9s8 4 8 9v38V40c0-5 4-9 8-9s8 4 8 9v52V46c0-5 4-9 8-9s8 4 8 9v50V62c0-5 4-8 8-8s7 4 7 9v48c0 16-7 28-14 35v22" />
      <path d="M61 54v48M77 38v62M93 44v58M109 60v44" stroke-dasharray="2 3" opacity="0.35" />
    </g>
    <g class="body-zone" data-zone="fingers" data-level="${fLevel}" role="button" tabindex="0" aria-label="Fingers & A2/A4 pulleys: ${LEVEL_NAMES[fLevel]}">
      <title>Fingers &amp; A2/A4 pulleys (${LEVEL_NAMES[fLevel]})</title>
      <rect class="zone-halo" x="53" y="57" width="64" height="32" rx="12" />
      <rect class="zone-dot" x="56" y="64" width="10" height="7" rx="3" />
      <rect class="zone-dot" x="72" y="54" width="10" height="7" rx="3" />
      <rect class="zone-dot" x="72" y="72" width="10" height="7" rx="3" />
      <rect class="zone-dot" x="88" y="58" width="10" height="7" rx="3" />
      <rect class="zone-dot" x="88" y="74" width="10" height="7" rx="3" />
      <rect class="zone-dot" x="104" y="72" width="10" height="7" rx="3" />
    </g>
    <g class="body-zone" data-zone="wrists" data-level="${wLevel}" role="button" tabindex="0" aria-label="Wrists: ${LEVEL_NAMES[wLevel]}">
      <title>Wrists (${LEVEL_NAMES[wLevel]})</title>
      <rect class="zone-halo" x="48" y="146" width="66" height="22" rx="10" />
      <rect class="zone-dot" x="54" y="151" width="54" height="12" rx="6" />
    </g>
    <text x="80" y="182" text-anchor="middle" font-family="ui-monospace,monospace" font-size="9" fill="currentColor" opacity="0.7">PULLEYS &amp; WRIST</text>
  </svg>`;
}

/**
 * Radial SVG Readiness Gauge (0..100).
 */
export function readinessRingSVG(score = 80, band = "ready", size = 112) {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  const r = 44;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  return `<svg class="readiness-ring" data-band="${esc(band)}" width="${size}" height="${size}" viewBox="0 0 108 108" aria-hidden="true">
    <circle class="ring-track" cx="54" cy="54" r="${r}" />
    <circle class="ring-fill" cx="54" cy="54" r="${r}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}" />
  </svg>`;
}

export const TIMER_RING_RADIUS = 84;

/**
 * Kinetic Radial Timer Ring for the Action Mode Live Player.
 */
export function timerRingSVG(progress = 1, mode = "work") {
  const clamped = Math.max(0, Math.min(1, Number(progress) || 0));
  const r = TIMER_RING_RADIUS;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped);
  return `<svg class="timer-ring-svg" data-mode="${esc(mode)}" viewBox="0 0 196 196" aria-hidden="true">
    <circle class="timer-track" cx="98" cy="98" r="${r}" />
    <circle class="timer-arc" cx="98" cy="98" r="${r}" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}" />
  </svg>`;
}

/**
 * 5-Axis Climber Grip-Balance Radar Chart SVG for Progress Studio.
 * axes: [{ id, label, score: 0..100, bestLoadKg?, sessions? }]
 */
export function gripRadarSVG(axes = []) {
  const fallback = [
    { id: "half_crimp", label: "Half-Crimp", score: 68 },
    { id: "open_drag", label: "3F Drag", score: 62 },
    { id: "sloper", label: "Slopers", score: 56 },
    { id: "pocket_2f", label: "2F Pockets", score: 58 },
    { id: "pinch", label: "Pinch", score: 60 },
  ];
  const data = axes.length === 5 ? axes : fallback;
  const cx = 150;
  const cy = 132;
  const maxR = 88;
  const point = (i, pct) => {
    const angle = (-Math.PI / 2) + (i * 2 * Math.PI) / 5;
    const r = (Math.max(0, Math.min(100, pct)) / 100) * maxR;
    return [cx + Math.cos(angle) * r, cy + Math.sin(angle) * r];
  };
  const poly = (pct) =>
    data.map((_, i) => point(i, pct).map((n) => n.toFixed(1)).join(",")).join(" ");

  const rings = [25, 50, 75, 100]
    .map((p) => `<polygon class="radar-ring" points="${poly(p)}" />`)
    .join("");
  const spokes = data
    .map((_, i) => {
      const [x, y] = point(i, 100);
      return `<line class="radar-spoke" x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" />`;
    })
    .join("");
  const dataPts = data.map((a, i) => point(i, a.score));
  const dataPoly = dataPts.map((p) => p.map((n) => n.toFixed(1)).join(",")).join(" ");
  const dots = dataPts
    .map(([x, y], i) => {
      const a = data[i];
      const best = a.bestLoadKg != null && Number.isFinite(Number(a.bestLoadKg)) ? Number(a.bestLoadKg) : null;
      return `<circle class="radar-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" data-radar-axis="${esc(a.id)}"><title>${esc(a.label)}: ${Math.round(Number(a.score) || 0)}/100${best != null ? ` · Best ${best > 0 ? "+" : ""}${best} kg` : ""}</title></circle>`;
    })
    .join("");
  const labels = data
    .map((a, i) => {
      const [x, y] = point(i, 122);
      const anchor = Math.abs(x - cx) < 12 ? "middle" : x < cx ? "end" : "start";
      return `<text class="radar-label" x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" dominant-baseline="central">${esc(a.label)}</text><text class="radar-score" x="${x.toFixed(1)}" y="${(y + 13).toFixed(1)}" text-anchor="${anchor}" dominant-baseline="central">${Math.round(Number(a.score) || 0)}</text>`;
    })
    .join("");

  return `<svg class="svg-chart radar-svg" viewBox="0 0 300 264" role="img" aria-label="5-axis climber grip balance radar">
    ${rings}
    ${spokes}
    <polygon class="radar-area" points="${dataPoly}" />
    ${dots}
    ${labels}
  </svg>`;
}

/**
 * Clickable Mountain-Profile Mesocycle Wave SVG for Program View.
 */
export function mesocycleWaveSVG(weeks = [], activeWeek = 1) {
  if (!weeks.length) return "";
  const w = 640;
  const h = 164;
  const padX = 56;
  const padY = 30;
  const baseY = 122;
  const stepX = weeks.length > 1 ? (w - padX * 2) / (weeks.length - 1) : 0;

  const pts = weeks.map((wk, i) => {
    const vf = Number.isFinite(Number(wk?.volumeFactor)) ? Number(wk.volumeFactor) : 1;
    const rpe = Number.isFinite(Number(wk?.intensityRpeTarget)) ? Number(wk.intensityRpeTarget) : 7.5;
    const loadIndex = Math.min(
      1,
      Math.max(0.2, (vf * 0.55 + (rpe / 10) * 0.65) - 0.15),
    );
    const x = padX + i * stepX;
    const y = baseY - loadIndex * (baseY - padY);
    return { wk, x, y, idx: i };
  });

  const linePath = pts
    .map((p, i) => {
      if (i === 0) return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
      const prev = pts[i - 1];
      const midX = ((prev.x + p.x) / 2).toFixed(1);
      return `C ${midX} ${prev.y.toFixed(1)}, ${midX} ${p.y.toFixed(1)}, ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    })
    .join(" ");
  const areaPath = `${linePath} L ${pts.at(-1).x.toFixed(1)} ${baseY} L ${pts[0].x.toFixed(1)} ${baseY} Z`;

  const nodes = pts
    .map(({ wk, x, y, idx }) => {
      const weekNum = Number.isFinite(Number(wk?.week)) ? Math.round(Number(wk.week)) : idx + 1;
      const phaseAttr = esc(wk?.phase ?? "");
      const phaseName = esc(wk?.phaseName ?? "");
      const isCurrent = weekNum === activeWeek;
      return `<g class="wave-node${isCurrent ? " is-active" : ""}" data-wave-week="${weekNum}" data-phase="${phaseAttr}" role="button" tabindex="0" aria-label="Week ${weekNum}: ${phaseName}">
        <line class="wave-drop" x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${x.toFixed(1)}" y2="${baseY}" />
        <circle class="wave-halo" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${isCurrent ? 14 : 9}" />
        <circle class="wave-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${isCurrent ? 6.5 : 4.5}" />
        <text class="wave-wk" x="${x.toFixed(1)}" y="${baseY + 18}" text-anchor="middle">W${weekNum}</text>
        <text class="wave-ph" x="${x.toFixed(1)}" y="${baseY + 32}" text-anchor="middle">${phaseName}</text>
      </g>`;
    })
    .join("");

  return `<svg class="svg-chart wave-svg" viewBox="0 0 ${w} ${h}" role="group" aria-label="Mesocycle periodization wave">
    <defs>
      <linearGradient id="meso-wave-grad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.34" />
        <stop offset="100%" stop-color="var(--accent)" stop-opacity="0.02" />
      </linearGradient>
    </defs>
    <line class="grid-line" x1="${padX - 18}" y1="${baseY}" x2="${w - padX + 18}" y2="${baseY}" />
    <path class="wave-area" d="${areaPath}" fill="url(#meso-wave-grad)" />
    <path class="wave-curve" d="${linePath}" />
    ${nodes}
  </svg>`;
}
