// The room: a corner office, painted once per size, theme and floor. Lower down, the nearer buildings stand taller.

export const THEMES = {
  golden: { name: "Golden hour", sky: ["#3b2a4f", "#8c4a63", "#e58457", "#ffd19a"], sun: "#fff0cf", sunAt: [0.63, 0.5], haze: "#e9a27c", far: "#b06f74", near: "#2b1c33", lit: ["#ffd48a", "#ffb765"], litShare: 0.2, water: ["#f2a878", "#7d4a66"], frame: "#1c1420", ledge: ["#5a3626", "#2a1712"], shine: "#ffb27a" },
  night: { name: "After hours", sky: ["#04100f", "#0a2324", "#14403d", "#2d6259"], sun: "#dfeee4", sunAt: [0.24, 0.2], haze: "#1f4f4a", far: "#17403d", near: "#050d0e", lit: ["#ffe2a0", "#bfe8d4"], litShare: 0.42, water: ["#1c4a46", "#08191a"], frame: "#060c0c", ledge: ["#2c211a", "#0e0a08"], shine: "#7fd6a3" },
  morning: { name: "First light", sky: ["#8fb4dc", "#bcd3ea", "#efdfe0", "#fbeedd"], sun: "#ffffff", sunAt: [0.3, 0.5], haze: "#dfe6ef", far: "#b9c8da", near: "#54708f", lit: ["#ffffff", "#fff4d6"], litShare: 0.08, water: ["#e6edf4", "#a9c0d8"], frame: "#f4f6f8", ledge: ["#d8b48a", "#a97f55"], shine: "#ffffff" },
};

function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => `rgb(${rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * t)).join(",")})`;

export function paint(canvas, theme, floor = 52) {
  const down = (52 - floor) / 18;
  const T = THEMES[theme], W = innerWidth, H = innerHeight, scale = Math.min(devicePixelRatio || 1, 2);
  canvas.width = W * scale;
  canvas.height = H * scale;
  const c = canvas.getContext("2d"), r = random(52);
  c.scale(scale, scale);
  const fall = (x0, y0, x1, y1, ...stops) => {
    const g = c.createLinearGradient(x0, y0, x1, y1);
    stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
    return g;
  };
  const horizon = H * 0.56, ledge = H - 86;

  // Sky, sun and long thin clouds.
  c.fillStyle = fall(0, 0, 0, horizon, ...T.sky);
  c.fillRect(0, 0, W, horizon + 2);
  const sx = W * T.sunAt[0], sy = H * T.sunAt[1], R = Math.max(26, H * 0.045);
  const glow = c.createRadialGradient(sx, sy, R * 0.6, sx, sy, H * 0.55);
  glow.addColorStop(0, `${T.sun}cc`);
  glow.addColorStop(0.18, `${T.sun}55`);
  glow.addColorStop(1, `${T.sun}00`);
  c.fillStyle = glow;
  c.fillRect(0, 0, W, H);
  c.fillStyle = T.sun;
  c.beginPath();
  c.arc(sx, sy, R, 0, 7);
  c.fill();
  for (let i = 0; i < 16; i++) {
    const x = r() * W, y = H * (0.08 + r() * 0.42), w = W * (0.1 + r() * 0.3), h = 3 + r() * 9;
    c.fillStyle = mix(T.sky[3], T.sky[1], r());
    c.globalAlpha = 0.16 + r() * 0.2;
    c.beginPath();
    c.ellipse(x, y, w / 2, h, 0, 0, 7);
    c.ellipse(x + w * 0.2, y - h * 0.7, w / 4, h * 0.8, 0, 0, 7);
    c.fill();
  }
  c.globalAlpha = 1;

  // The bay, with the sun on it.
  c.fillStyle = fall(0, horizon, 0, H, ...T.water);
  c.fillRect(0, horizon, W, H - horizon);
  c.fillStyle = T.sun;
  for (let i = 0; i < 46; i++) {
    const y = horizon + 3 + i * i * 0.13, w = (14 + r() * 70) * (1 + i / 26);
    c.globalAlpha = 0.34 * (1 - i / 50);
    c.fillRect(sx - w / 2 + (r() - 0.5) * 26, y, w, 1.6);
  }
  c.globalAlpha = 1;
  c.fillStyle = mix(T.far, T.haze, 0.55);
  c.beginPath();
  c.moveTo(0, horizon + 2);
  for (let x = 0; x <= W; x += 24) c.lineTo(x, horizon - 9 - 12 * Math.sin(x / 210) - 7 * Math.sin(x / 71));
  c.lineTo(W, horizon + 2);
  c.fill();

  // The city below, far to near. Each nearer row is darker, larger and lower.
  const rows = 6;
  for (let row = 0; row < rows; row++) {
    const near = row / (rows - 1), unit = 15 + near * near * 62, base = horizon + 14 + near * near * (H - horizon) * 0.95;
    const wall = mix(T.far, T.near, Math.pow(near, 0.8)), side = mix(T.far, T.near, Math.min(1, Math.pow(near, 0.8) + 0.16)), edge = mix(T.shine, T.near, 0.35 + near * 0.35);
    let x = -unit;
    while (x < W + unit) {
      const w = unit * (0.7 + r() * 1.1), gap = row < 3 ? r() * unit * 0.7 : r() * unit * 1.3;
      const tall = r() < 0.16, h = unit * (tall ? 4.4 + r() * 3 : 1.3 + r() * 2.5) * (1 - near * 0.22) * (1 + down * near * 1.15), y = base - h;
      const q = random(row * 9973 + Math.round(x * 7)); // its windows, so that the rest of the city is the same from every floor
      const sunRight = x + w / 2 < sx;
      c.fillStyle = fall(0, y, 0, base + 40, wall, mix(T.haze, T.near, 0.25 + near * 0.6));
      c.fillRect(x, y, w, H - y);
      c.fillStyle = side;
      c.fillRect(sunRight ? x : x + w * 0.66, y, w * 0.34, H - y);
      // The side the sun is on catches a thin edge of light.
      c.globalAlpha = 0.75 - near * 0.2;
      c.fillStyle = edge;
      c.fillRect(sunRight ? x + w - 1.6 : x, y, 1.6, h * 0.8);
      c.fillRect(x, y, w, 1);
      c.globalAlpha = 1;
      if (tall) {
        c.fillStyle = wall;
        c.fillRect(x + w * 0.18, y - unit * 0.5, w * 0.64, unit * 0.5);
        c.fillRect(x + w * 0.34, y - unit * 0.95, w * 0.32, unit * 0.45);
        c.fillRect(x + w * 0.49, y - unit * 2, Math.max(1, unit * 0.05), unit * 1.1);
      }
      const px = Math.max(2.6, unit * 0.12), py = px * 1.5;
      for (let wy = y + py; wy < Math.min(base + unit * 3, H); wy += py) for (let wx = x + px * 0.7; wx < x + w - px * 0.6; wx += px * 1.35) {
        if (q() > T.litShare * (0.5 + near * 0.7)) continue;
        c.fillStyle = T.lit[q() < 0.7 ? 0 : 1];
        c.globalAlpha = 0.35 + q() * 0.6;
        c.fillRect(wx, wy, px * 0.62, py * 0.5);
      }
      c.globalAlpha = 1;
      x += w + gap;
    }
    // Haze settles between the rows.
    c.globalAlpha = 0.24 * (1 - near);
    c.fillStyle = fall(0, base - unit * 3, 0, base + unit, `${T.haze}00`, T.haze);
    c.fillRect(0, base - unit * 3, W, unit * 4);
    c.globalAlpha = 1;
  }

  // Reflections in the glass, then the steel that holds it.
  c.save();
  c.globalAlpha = 0.055;
  c.fillStyle = "#ffffff";
  for (const at of [0.08, 0.4, 0.78]) {
    c.beginPath();
    c.moveTo(W * at, 0);
    c.lineTo(W * (at + 0.13), 0);
    c.lineTo(W * (at - 0.1), ledge);
    c.lineTo(W * (at - 0.23), ledge);
    c.fill();
  }
  c.restore();
  const panes = W > 1500 ? 4 : W > 820 ? 3 : 2;
  const post = (x, w) => {
    c.fillStyle = fall(x, 0, x + w, 0, mix(T.frame, T.shine, 0.3), T.frame, mix(T.frame, "#000000", 0.25));
    c.fillRect(x, 0, w, ledge);
  };
  for (let i = 1; i < panes; i++) post((W / panes) * i - 6, 12);
  c.fillStyle = fall(0, 104, 0, 112, mix(T.frame, T.shine, 0.28), T.frame);
  c.fillRect(0, 104, W, 8);

  // The desk's edge, where the dock sits.
  c.fillStyle = fall(0, ledge, 0, H, ...T.ledge);
  c.fillRect(0, ledge, W, H - ledge);
  for (let i = 0; i < 26; i++) {
    c.globalAlpha = 0.05 + r() * 0.09;
    c.strokeStyle = r() < 0.5 ? "#000000" : T.shine;
    const y = ledge + 4 + r() * 82;
    c.beginPath();
    c.moveTo(0, y);
    c.bezierCurveTo(W * 0.3, y + r() * 8 - 4, W * 0.6, y + r() * 8 - 4, W, y + r() * 6 - 3);
    c.stroke();
  }
  c.globalAlpha = 0.5;
  c.fillStyle = fall(sx - W * 0.4, 0, sx + W * 0.4, 0, `${T.shine}00`, `${T.shine}88`, `${T.shine}00`);
  c.fillRect(0, ledge, W, 86);
  c.globalAlpha = 0.9;
  c.fillStyle = mix(T.ledge[0], T.shine, 0.45);
  c.fillRect(0, ledge, W, 1.5);
  c.globalAlpha = 1;
}
