// The 2D effects layer: things travelling from each category into the jar, and confetti.
// Every category has its own shape and motion, drawn here in its own colour.

const TAU = Math.PI * 2;
function shade(hex, k) { // k < 0 darker, > 0 lighter
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const f = (c) => Math.round(k < 0 ? c * (1 + k) : c + (255 - c) * k);
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}
function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function doc(ctx, s, c) { // a page with a folded corner
  const w = s * 0.78, h = s, f = s * 0.28;
  ctx.beginPath(); ctx.moveTo(-w / 2, -h / 2); ctx.lineTo(w / 2 - f, -h / 2); ctx.lineTo(w / 2, -h / 2 + f); ctx.lineTo(w / 2, h / 2); ctx.lineTo(-w / 2, h / 2); ctx.closePath();
  ctx.fillStyle = c; ctx.fill();
  ctx.beginPath(); ctx.moveTo(w / 2 - f, -h / 2); ctx.lineTo(w / 2 - f, -h / 2 + f); ctx.lineTo(w / 2, -h / 2 + f); ctx.closePath(); ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fill();
}
function lines(ctx, s, n, y0) {
  ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = Math.max(1, s * 0.08); ctx.beginPath();
  for (let i = 0; i < n; i++) { const y = y0 + i * s * 0.18; ctx.moveTo(-s * 0.24, y); ctx.lineTo(s * 0.2 - (i % 2) * s * 0.1, y); }
  ctx.stroke();
}

// kind -> how it looks
const DRAW = {
  // Temp files: torn scraps with a little clock.
  scrap(ctx, s, c, p) {
    ctx.beginPath(); const n = 7;
    for (let i = 0; i < n; i++) { const a = (i / n) * TAU, r = s * 0.5 * p.j[i % p.j.length]; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r * 0.85); }
    ctx.closePath(); ctx.fillStyle = c; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = Math.max(1, s * 0.09);
    ctx.beginPath(); ctx.arc(0, 0, s * 0.2, 0, TAU); ctx.moveTo(0, 0); ctx.lineTo(0, -s * 0.13); ctx.moveTo(0, 0); ctx.lineTo(s * 0.1, 0); ctx.stroke();
  },
  // Browser cache: tiny browser windows.
  tab(ctx, s, c) {
    const w = s * 1.1, h = s * 0.8;
    rr(ctx, -w / 2, -h / 2, w, h, s * 0.14); ctx.fillStyle = c; ctx.fill();
    rr(ctx, -w / 2, -h / 2, w, h * 0.28, [s * 0.14, s * 0.14, 0, 0]); ctx.fillStyle = shade(c, -0.35); ctx.fill();
    ctx.fillStyle = '#fff'; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.arc(-w / 2 + s * 0.14 + i * s * 0.14, -h / 2 + h * 0.14, s * 0.045, 0, TAU); ctx.fill(); }
    lines(ctx, s, 2, -h / 2 + h * 0.5);
  },
  // Crash reports: little bugs that scuttle.
  bug(ctx, s, c, p) {
    const leg = Math.sin(p.t * 40) * s * 0.08;
    ctx.strokeStyle = shade(c, -0.45); ctx.lineWidth = Math.max(1, s * 0.09); ctx.beginPath();
    for (const k of [-1, 0, 1]) { const y = k * s * 0.18; ctx.moveTo(-s * 0.2, y); ctx.lineTo(-s * 0.48, y + (k ? leg * k : leg)); ctx.moveTo(s * 0.2, y); ctx.lineTo(s * 0.48, y - (k ? leg * k : leg)); }
    ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, s * 0.06, s * 0.27, s * 0.36, 0, 0, TAU); ctx.fillStyle = c; ctx.fill();
    ctx.beginPath(); ctx.arc(0, -s * 0.36, s * 0.16, 0, TAU); ctx.fillStyle = shade(c, -0.3); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.beginPath(); ctx.moveTo(0, -s * 0.2); ctx.lineTo(0, s * 0.4); ctx.stroke();
  },
  // Duplicates: twin pages.
  twins(ctx, s, c) {
    ctx.save(); ctx.translate(-s * 0.16, -s * 0.12); doc(ctx, s * 0.85, shade(c, -0.3)); ctx.restore();
    ctx.save(); ctx.translate(s * 0.12, s * 0.1); doc(ctx, s * 0.85, c); lines(ctx, s * 0.85, 3, -s * 0.1); ctx.restore();
  },
  // Empty folders: folders flapping open.
  folder(ctx, s, c, p) {
    const w = s * 1.1, h = s * 0.78, flap = Math.abs(Math.sin(p.t * 10)) * s * 0.18;
    rr(ctx, -w / 2, -h / 2 - s * 0.12, w * 0.45, s * 0.3, s * 0.08); ctx.fillStyle = shade(c, -0.25); ctx.fill();
    rr(ctx, -w / 2, -h / 2, w, h, s * 0.1); ctx.fillStyle = shade(c, -0.25); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-w / 2, -h / 2 + flap); ctx.lineTo(w / 2, -h / 2 + flap); ctx.lineTo(w / 2, h / 2); ctx.lineTo(-w / 2, h / 2); ctx.closePath(); ctx.fillStyle = c; ctx.fill();
  },
  // Windows temp: spinning cogs.
  cog(ctx, s, c) {
    const n = 8, R = s * 0.5, r = s * 0.36; ctx.beginPath();
    for (let i = 0; i < n * 2; i++) { const a = (i / (n * 2)) * TAU, q = i % 2 ? r : R; ctx.lineTo(Math.cos(a - 0.12) * q, Math.sin(a - 0.12) * q); ctx.lineTo(Math.cos(a + 0.12) * q, Math.sin(a + 0.12) * q); }
    ctx.closePath(); ctx.fillStyle = c; ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, s * 0.14, 0, TAU); ctx.fillStyle = shade(c, -0.5); ctx.fill();
  },
  // Update files: packets with a down arrow.
  packet(ctx, s, c) {
    rr(ctx, -s / 2, -s / 2, s, s, s * 0.2); ctx.fillStyle = c; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.2, s * 0.12); ctx.lineCap = 'round'; ctx.beginPath();
    ctx.moveTo(0, -s * 0.24); ctx.lineTo(0, s * 0.2); ctx.moveTo(-s * 0.17, s * 0.04); ctx.lineTo(0, s * 0.2); ctx.lineTo(s * 0.17, s * 0.04); ctx.stroke();
  },
  // Recycle Bin: crumpled paper balls.
  crumple(ctx, s, c, p) {
    ctx.beginPath(); const n = 10;
    for (let i = 0; i < n; i++) { const a = (i / n) * TAU, r = s * 0.46 * p.j[i % p.j.length]; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    ctx.closePath(); ctx.fillStyle = c; ctx.fill();
    ctx.strokeStyle = shade(c, -0.4); ctx.lineWidth = Math.max(1, s * 0.07); ctx.beginPath();
    ctx.moveTo(-s * 0.25, -s * 0.1); ctx.lineTo(0, s * 0.05); ctx.lineTo(s * 0.2, -s * 0.15); ctx.moveTo(-s * 0.1, s * 0.25); ctx.lineTo(s * 0.05, 0); ctx.stroke();
  },
  // Old downloads: pages with a download arrow.
  docdown(ctx, s, c) {
    doc(ctx, s, c);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = Math.max(1.2, s * 0.1); ctx.lineCap = 'round'; ctx.beginPath();
    ctx.moveTo(0, -s * 0.2); ctx.lineTo(0, s * 0.22); ctx.moveTo(-s * 0.14, s * 0.08); ctx.lineTo(0, s * 0.22); ctx.lineTo(s * 0.14, s * 0.08); ctx.stroke();
  },
  // Large files: heavy blocks.
  block(ctx, s, c) {
    const w = s * 0.9, d = s * 0.25;
    ctx.beginPath(); ctx.moveTo(-w / 2, -w / 2); ctx.lineTo(-w / 2 + d, -w / 2 - d); ctx.lineTo(w / 2 + d, -w / 2 - d); ctx.lineTo(w / 2, -w / 2); ctx.closePath(); ctx.fillStyle = shade(c, 0.3); ctx.fill();
    ctx.beginPath(); ctx.moveTo(w / 2, -w / 2); ctx.lineTo(w / 2 + d, -w / 2 - d); ctx.lineTo(w / 2 + d, w / 2 - d); ctx.lineTo(w / 2, w / 2); ctx.closePath(); ctx.fillStyle = shade(c, -0.35); ctx.fill();
    ctx.fillStyle = c; ctx.fillRect(-w / 2, -w / 2, w, w);
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.font = `700 ${Math.round(s * 0.3)}px Onest, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('GB', 0, s * 0.02);
  },
  // Old installers: taped boxes.
  box(ctx, s, c) {
    const w = s, h = s * 0.8;
    ctx.beginPath(); ctx.moveTo(-w / 2, -h / 2); ctx.lineTo(-w / 2 + s * 0.12, -h / 2 - s * 0.2); ctx.lineTo(w / 2 - s * 0.12, -h / 2 - s * 0.2); ctx.lineTo(w / 2, -h / 2); ctx.closePath(); ctx.fillStyle = shade(c, 0.25); ctx.fill();
    ctx.fillStyle = c; ctx.fillRect(-w / 2, -h / 2, w, h);
    ctx.fillStyle = 'rgba(255,255,255,.75)'; ctx.fillRect(-s * 0.07, -h / 2 - s * 0.2, s * 0.14, h + s * 0.2);
  },
};
export const GLYPH = {
  user_temp: 'scrap', browser_cache: 'tab', crash_dumps: 'bug', duplicates: 'twins', empty_folders: 'folder',
  windows_temp: 'cog', update_cache: 'packet', recycle_bin: 'crumple', old_downloads: 'docdown', large_files: 'block', old_installers: 'box',
};
// How each kind moves: size, spin speed, how high it arcs, and travel time (seconds).
// Sizes are big on purpose: each section's shape should be easy to tell apart as it flies.
const MOVE = {
  scrap: { s: 30, spin: 3, lift: 1.0, life: 1.7, flutter: 6 }, tab: { s: 30, spin: 0.8, lift: 1.0, life: 1.6 },
  bug: { s: 30, spin: 0, lift: 0.8, life: 1.9, face: true, wiggle: 6 }, twins: { s: 32, spin: 1.2, lift: 1.0, life: 1.7 },
  folder: { s: 32, spin: 1, lift: 1.05, life: 1.7 }, cog: { s: 30, spin: 5, lift: 0.9, life: 1.6 },
  packet: { s: 28, spin: 0, lift: 1.1, life: 1.5 }, crumple: { s: 30, spin: 4, lift: 1.0, life: 1.7 },
  docdown: { s: 32, spin: 0.8, lift: 1.0, life: 1.7 }, block: { s: 36, spin: 0.4, lift: 0.7, life: 2.0 },
  box: { s: 34, spin: 1, lift: 0.9, life: 1.8 },
};

export function createFx(canvas, onLand) {
  const ctx = canvas.getContext('2d');
  let items = [], conf = [];
  const resize = () => { const r = window.devicePixelRatio || 1; canvas.width = Math.round(innerWidth * r); canvas.height = Math.round(innerHeight * r); ctx.setTransform(r, 0, 0, r, 0, 0); };
  addEventListener('resize', resize); resize();
  let ceil = 0; // nothing is drawn above this line (the header)
  let landed = 0;
  return {
    // One thing leaves a category icon and drops into the jar.
    setCeiling(y) { ceil = y; },
    send(cat, color, from, jar, scale = 1) {
      const kind = GLYPH[cat] || 'scrap', m = MOVE[kind];
      const size = m.s * scale * (0.9 + Math.random() * 0.25);
      const x1 = jar.cx + (Math.random() - 0.5) * jar.r * 1.0, y1 = jar.fillY - 3;
      // The arc peaks just over the rim, never up into the header.
      const rim = Math.max(ceil + size * 0.8 + 6, jar.top - 18 - Math.random() * 40 * m.lift);
      const cy = 2 * rim - (from.y + y1) / 2;
      const cx = (from.x + x1) / 2 + (Math.random() - 0.5) * 60;
      items.push({ kind, m, c: color, x0: from.x + (Math.random() - 0.5) * from.d * 0.4, y0: from.y + (Math.random() - 0.5) * from.d * 0.4, cx, cy, x1, y1, t: 0, life: m.life * (0.85 + Math.random() * 0.3),
        s: size, rot: Math.random() * TAU, j: Array.from({ length: 10 }, () => 0.72 + Math.random() * 0.32), rimY: jar.top });
    },
    // Confetti from a point, in the given colours.
    confetti(x, y, colors, n = 120, power = 1) {
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.9;
        const v = (420 + Math.random() * 560) * power;
        conf.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, w: 5 + Math.random() * 6, h: 3 + Math.random() * 4, rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 14,
          flip: Math.random() * TAU, vf: 6 + Math.random() * 10, c: colors[i % colors.length], t: 0, life: 1.8 + Math.random() * 1.2, round: Math.random() < 0.25 });
      }
    },
    busy() { return items.length + conf.length > 0; },
    frame(dt) {
      const r = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(innerWidth * r) || canvas.height !== Math.round(innerHeight * r)) resize(); // e.g. Windows scaling changed
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      if (!items.length && !conf.length) return;
      ctx.save(); ctx.beginPath(); ctx.rect(0, ceil, innerWidth, innerHeight - ceil); ctx.clip();
      items = items.filter((p) => {
        p.t += dt; const f = p.t / p.life;
        if (f >= 1) { if (++landed % 3 === 0) onLand && onLand(p.c); return false; }
        const e = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2; // ease in and out
        const u = 1 - e;
        let x = u * u * p.x0 + 2 * u * e * p.cx + e * e * p.x1, y = u * u * p.y0 + 2 * u * e * p.cy + e * e * p.y1;
        if (p.m.flutter) x += Math.sin(p.t * p.m.flutter) * 4;
        if (p.m.wiggle) x += Math.sin(p.t * 30) * 2;
        let ang = p.rot + p.t * p.m.spin;
        if (p.m.face) { const dx = 2 * u * (p.cx - p.x0) + 2 * e * (p.x1 - p.cx), dy = 2 * u * (p.cy - p.y0) + 2 * e * (p.y1 - p.cy); ang = Math.atan2(dy, dx) + Math.PI / 2; }
        const inside = y > p.rimY && f > 0.5; // through the glass: a little dimmer
        const sc = f < 0.1 ? 0.4 + 6 * f : f > 0.86 ? Math.max(0.35, 1 - (f - 0.86) * 4.5) : 1;
        ctx.save(); ctx.globalAlpha = inside ? 0.8 : 1; ctx.translate(x, y); ctx.rotate(ang); ctx.scale(sc, sc);
        // A soft dark halo behind each shape, so it reads against the jar and the floor.
        ctx.shadowColor = 'rgba(0,0,0,.65)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3;
        DRAW[p.kind](ctx, p.s, p.c, p);
        ctx.restore();
        return true;
      });
      conf = conf.filter((q) => {
        q.t += dt; if (q.t > q.life || q.y > innerHeight + 30) return false;
        q.vy += 1300 * dt; q.vx *= Math.pow(0.35, dt); q.vy *= Math.pow(0.6, dt);
        q.x += q.vx * dt; q.y += q.vy * dt; q.rot += q.vr * dt; q.flip += q.vf * dt;
        ctx.save(); ctx.globalAlpha = Math.min(1, (q.life - q.t) * 2); ctx.translate(q.x, q.y); ctx.rotate(q.rot); ctx.scale(1, Math.cos(q.flip));
        ctx.fillStyle = q.c;
        if (q.round) { ctx.beginPath(); ctx.arc(0, 0, q.w * 0.4, 0, TAU); ctx.fill(); } else ctx.fillRect(-q.w / 2, -q.h / 2, q.w, q.h);
        ctx.restore();
        return true;
      });
      ctx.restore();
    },
  };
}
