// The Keynote stage: one glass drive on a dark reflective floor.
// Everything is drawn locally with three.js (bundled in ./vendor).
import * as THREE from './vendor/three.module.js';
import { RoomEnvironment } from './vendor/RoomEnvironment.js';
import { Reflector } from './vendor/Reflector.js';

const damp = (a, b, k, dt) => b + (a - b) * Math.exp(-k * dt);

export function createStage(canvas) {
  const R = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  R.setClearColor(0x000000, 0);
  R.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  R.toneMapping = THREE.ACESFilmicToneMapping;
  R.outputColorSpace = THREE.SRGBColorSpace;

  const S = new THREE.Scene();
  const pm = new THREE.PMREMGenerator(R);
  S.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  S.environmentIntensity = 0.05;

  const cam = new THREE.PerspectiveCamera(28, 1, 0.1, 100);

  const key = new THREE.DirectionalLight('#fff4e8', 0); key.position.set(4, 6, 5); S.add(key);
  const rim = new THREE.SpotLight('#9fc4ff', 0, 30, 0.5, 0.6); rim.position.set(-3, 5, -6);
  rim.target.position.set(0, 1.3, 0); S.add(rim, rim.target);
  const amb = new THREE.AmbientLight('#ffffff', 0); S.add(amb);

  const refl = new Reflector(new THREE.CircleGeometry(30, 64), { textureWidth: 1024, textureHeight: 640, color: 0x777777 });
  refl.rotation.x = -Math.PI / 2; S.add(refl);
  const veil = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshBasicMaterial({ color: '#040506', transparent: true, opacity: 0.8 }));
  veil.rotation.x = -Math.PI / 2; veil.position.y = 0.002; S.add(veil);

  const H = 3.0, RAD = 1.25, BASE = 0.13, USABLE = H - 0.14;
  const G = new THREE.Group(); S.add(G);
  const shell = new THREE.Mesh(
    new THREE.CylinderGeometry(RAD, RAD, H, 128, 1, true),
    new THREE.MeshPhysicalMaterial({ color: '#cfd8e6', roughness: 0.04, transparent: true, opacity: 0.16, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide, envMapIntensity: 2.2 })
  );
  shell.position.y = H / 2 + 0.06; G.add(shell);
  const metal = new THREE.MeshStandardMaterial({ color: '#d9dde3', metalness: 1, roughness: 0.18 });
  const ringB = new THREE.Mesh(new THREE.TorusGeometry(RAD, 0.045, 24, 160), metal);
  ringB.rotation.x = Math.PI / 2; ringB.position.y = 0.06; G.add(ringB);
  const ringT = ringB.clone(); ringT.position.y = H + 0.06; G.add(ringT);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(RAD + 0.05, RAD + 0.12, 0.06, 128), new THREE.MeshStandardMaterial({ color: '#15171b', metalness: 0.8, roughness: 0.35 }));
  base.position.y = 0.03; G.add(base);

  const col = (mat) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(RAD - 0.07, RAD - 0.07, 1, 96), mat); G.add(m); return m; };
  const files = col(new THREE.MeshStandardMaterial({ color: '#1c1f25', metalness: 0.55, roughness: 0.32 }));
  const foundMat = new THREE.MeshStandardMaterial({ color: '#5a3216', emissive: '#ff5a12', emissiveIntensity: 0.12, roughness: 0.5 });
  const found = col(foundMat);
  const selMat = new THREE.MeshStandardMaterial({ color: '#ff8a3d', emissive: '#ff5a12', emissiveIntensity: 0.7, roughness: 0.35 });
  const sel = col(selMat);
  const tintNow = new THREE.Color('#ff8a3d'), tintTo = new THREE.Color('#ff8a3d'), dark = new THREE.Color('#000000');

  const scan = new THREE.Mesh(new THREE.TorusGeometry(RAD + 0.02, 0.012, 12, 160), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0 }));
  scan.rotation.x = Math.PI / 2; G.add(scan);
  const scanGlow = new THREE.PointLight('#ffd7a8', 0, 4); G.add(scanGlow);

  // A ring that sweeps out across the floor when the scan completes.
  const flashRing = new THREE.Mesh(new THREE.RingGeometry(0.98, 1, 128), new THREE.MeshBasicMaterial({ color: '#7EE3B9', transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
  flashRing.rotation.x = -Math.PI / 2; flashRing.position.y = 0.01; S.add(flashRing);

  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const st = {
    t: 0, lit: 0, zoom: 1, zoomTo: 1, look: 0, lookTo: 0, pulse: 0, scanning: false, scanT: 0, flashT: -1, shift: 0, shiftTo: 0,
    target: { used: 0.5, found: 0, sel: 0 }, cur: { used: 0, found: 0, sel: 0 },
  };

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize); resize();

  const v = new THREE.Vector3();
  const api = {
    camera: cam,
    setLevels(used, foundF, selF) { st.target = { used, found: foundF, sel: selF }; },
    setScanning(on) { st.scanning = on; },
    flash() { st.flashT = 0; },
    shiftX(x) { st.shiftTo = x; },
    topY() { return BASE + (st.cur.used) * USABLE; },
    project(x, y, z) {
      v.set(x, y, z).project(cam);
      return { x: (v.x + 1) / 2 * canvas.clientWidth, y: (1 - v.y) / 2 * canvas.clientHeight, z: v.z };
    },
    time() { return st.t; },
    // Where the jar is on screen, so the category icons can sit beside it.
    jar() {
      const mid = api.project(0, H / 2 + 0.06, 0), edge = api.project(RAD, H / 2 + 0.06, 0);
      const top = api.project(0, H + 0.06, 0), bot = api.project(0, 0.06, 0), fill = api.project(0, api.topY(), 0);
      return { cx: mid.x, cy: mid.y, r: Math.abs(edge.x - mid.x), top: top.y, bottom: bot.y, fillY: fill.y, ppu: Math.abs(edge.x - mid.x) / RAD, zoom: st.zoom };
    },
    shiftPx(px, ppu) { st.shiftTo = ppu ? -px / ppu : 0; },
    // Colour the jar's fill with whatever is being cleaned (null = the usual amber).
    tint(hex) { tintTo.set(hex || '#ff8a3d'); },
    // A short glow on the fill when something lands in it.
    pulse() { st.pulse = Math.min(1.4, st.pulse + 0.35); },
    zoom(z, look = (z - 1) * 1.2) { st.zoomTo = z; st.lookTo = look; },
    // Places the jar so its rim sits at topPx and its base at bottomPx on screen.
    // Works for any window size, so nothing ends up under the header or the headline.
    measure(topPx, bottomPx) { this._dry = true; try { return this.fit(topPx, bottomPx); } finally { this._dry = false; } },
    fit(topPx, bottomPx) {
      const h = canvas.clientHeight || 1, want = Math.max(40, bottomPx - topPx), mid = (topPx + bottomPx) / 2;
      const tc = cam.clone();
      const pr = (z, look, y) => {
        const D = 13.4 * z;
        tc.position.set(Math.sin(-0.3) * D, 2.4 * z, Math.cos(-0.3) * D); tc.lookAt(0, 0.55 + look, 0); tc.updateMatrixWorld();
        v.set(0, y, 0).project(tc); return (1 - v.y) / 2 * h;
      };
      const lookFor = (z) => { // the look that puts the jar's middle at `mid`
        let lo = -6, hi = 6;
        for (let i = 0; i < 28; i++) { const m = (lo + hi) / 2; const y = (pr(z, m, 0.06) + pr(z, m, H + 0.06)) / 2; if (y < mid) lo = m; else hi = m; }
        return (lo + hi) / 2;
      };
      let zlo = 0.4, zhi = 6;
      for (let i = 0; i < 26; i++) {
        const z = (zlo + zhi) / 2, l = lookFor(z), size = pr(z, l, 0.06) - pr(z, l, H + 0.06);
        if (size > want) zlo = z; else zhi = z;
      }
      const z = (zlo + zhi) / 2, l = lookFor(z);
      // Radius on screen at the target camera, for the caller to fit icons around it.
      const D = 13.4 * z; tc.position.set(Math.sin(-0.3) * D, 2.4 * z, Math.cos(-0.3) * D); tc.lookAt(0, 0.55 + l, 0); tc.updateMatrixWorld();
      const w = canvas.clientWidth || 1;
      v.set(0, H / 2 + 0.06, 0).project(tc); const cx = (v.x + 1) / 2 * w;
      v.set(RAD, H / 2 + 0.06, 0).project(tc); const ex = (v.x + 1) / 2 * w;
      if (!this._dry) { st.zoomTo = z; st.lookTo = l; }
      return { z, r: Math.abs(ex - cx) };
    },
  };

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now; st.t += dt;
    st.lit = Math.min(1, st.lit + dt / 1.6);
    const e = 1 - Math.pow(1 - st.lit, 3);
    rim.intensity = 180 * e; key.intensity = 2.2 * e; S.environmentIntensity = 0.05 + 0.85 * e; amb.intensity = 0.15 * e;

    const a = reduce ? -0.3 : -0.3 + Math.sin(st.t * 0.08) * 0.35;
    st.shift = damp(st.shift, st.shiftTo, 4, dt); st.zoom = damp(st.zoom, st.zoomTo, 5, dt); st.look = damp(st.look, st.lookTo, 5, dt);
    const D = 13.4 * st.zoom;
    cam.position.set(Math.sin(a) * D + st.shift, 2.4 * st.zoom, Math.cos(a) * D); cam.lookAt(st.shift, 0.55 + st.look, 0);
    if (st.flashT >= 0) {
      st.flashT += dt; const f = Math.min(1, st.flashT / 1.4);
      flashRing.scale.setScalar(1.4 + f * 9); flashRing.material.opacity = 0.9 * (1 - f);
      if (f >= 1) st.flashT = -1;
    }

    for (const k of ['used', 'found', 'sel']) st.cur[k] = damp(st.cur[k], st.target[k], 3.2, dt);
    const used = Math.max(0.001, st.cur.used), fnd = Math.min(st.cur.found, used), sl = Math.min(st.cur.sel, fnd);
    const filesH = (used - fnd) * USABLE, unselH = (fnd - sl) * USABLE, selH = sl * USABLE;
    const place = (m, y0, h) => { m.visible = h > 0.002; m.scale.y = Math.max(h, 0.001); m.position.y = y0 + h / 2; };
    place(files, BASE, filesH);
    place(found, BASE + filesH, unselH);
    place(sel, BASE + filesH + unselH, selH);
    tintNow.lerp(tintTo, 1 - Math.exp(-dt * 3));
    st.pulse = Math.max(0, st.pulse - dt * 2.2);
    foundMat.color.copy(tintNow).lerp(dark, 0.62); foundMat.emissive.copy(tintNow);
    foundMat.emissiveIntensity = 0.12 + 0.35 * st.pulse;
    selMat.color.copy(tintNow); selMat.emissive.copy(tintNow).lerp(dark, 0.1);
    selMat.emissiveIntensity = 0.55 + 0.2 * Math.sin(st.t * 3) + 0.4 * st.pulse;

    if (st.scanning) st.scanT += dt;
    const sp = st.scanning ? (st.scanT % 1.8) / 1.8 : 0;
    scan.position.y = 0.1 + sp * (H - 0.04);
    scan.material.opacity = st.scanning ? Math.sin(Math.PI * sp) : Math.max(0, scan.material.opacity - dt * 2);
    scanGlow.position.y = scan.position.y; scanGlow.intensity = 6 * scan.material.opacity;

    R.render(S, cam);
    api.onFrame && api.onFrame(dt);
    if (!document.hidden) requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = performance.now(); requestAnimationFrame(frame); } });
  requestAnimationFrame(frame);
  return api;
}
