// The live picture inside the "Open the neuron viewer" button: all 302 cells, lit by the running worm.
import D from './connections.js';
import * as worm from './engine.js';

const N = 302, RGB = [[84, 214, 255], [255, 205, 64], [255, 92, 150]], calm = matchMedia('(prefers-reduced-motion: reduce)');
const wires = []; for (let k = 0; k < D.syn.length; k += 3) if (D.syn[k + 2] >= 9) wires.push([D.syn[k], D.syn[k + 1]]);
const soft = RGB.map((c) => { const s = document.createElement('canvas'); s.width = s.height = 48; const x = s.getContext('2d'), g = x.createRadialGradient(24, 24, 0, 24, 24, 24); g.addColorStop(0, '#fff'); g.addColorStop(0.2, `rgba(${c},.95)`); g.addColorStop(0.45, `rgba(${c},.35)`); g.addColorStop(1, `rgba(${c},0)`); x.fillStyle = g; x.fillRect(0, 0, 48, 48); return s; });

export function mini(button) {
  const c = button.querySelector('canvas'), x = c.getContext('2d'), at = new Float32Array(3 * N); let W = 1, H = 1, yaw = 0.6, keen = 0, over = false, seen = true, last = 0;
  const size = () => { const d = Math.min((devicePixelRatio || 1) * 1.3, 2.6); W = c.clientWidth; H = c.clientHeight; c.width = W * d; c.height = H * d; x.setTransform(d, 0, 0, d, 0, 0); };
  new ResizeObserver(size).observe(c); new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; }).observe(c);
  for (const [t, v] of [['pointerenter', true], ['pointerleave', false], ['focus', true], ['blur', false]]) button.addEventListener(t, () => { over = v; });
  const draw = (now) => {
    requestAnimationFrame(draw); const gap = now - last; if (gap < 55 || !seen || document.hidden || document.body.classList.contains('viewing')) return; last = now;
    const dt = Math.min(0.1, gap / 1000); keen += ((over ? 1 : 0) - keen) * (1 - Math.exp(-dt / 0.2)); if (!calm.matches && !worm.isPaused()) yaw += dt * (0.22 + 0.9 * keen);
    const cy = Math.cos(yaw), sy = Math.sin(yaw), sx = W * 0.40 * (1 + 0.08 * keen), sH = H * 0.60 * (1 + 0.08 * keen);
    for (let i = 0; i < N; i++) { const [a, b, d] = D.web[i], X = a * cy + d * sy, Z = d * cy - a * sy, f = 3 / (3 - Z); at[3 * i] = W / 2 + X * sx * f; at[3 * i + 1] = H / 2 + (b * 0.96 - Z * 0.28) * sH * f; at[3 * i + 2] = Z; }
    x.clearRect(0, 0, W, H); x.globalCompositeOperation = 'lighter'; x.lineWidth = 1;
    for (let j = 0; j < 3; j++) { x.strokeStyle = `rgba(${RGB[j]},${0.13 + 0.12 * keen})`; x.beginPath(); for (const [a, b] of wires) if (D.job[a] === j) { x.moveTo(at[3 * a], at[3 * a + 1]); x.lineTo(at[3 * b], at[3 * b + 1]); } x.stroke(); }
    for (let i = 0; i < N; i++) { const up = worm.jump(i), near = 0.75 + 0.35 * at[3 * i + 2], r = (3.1 + 7.5 * up) * near; x.globalAlpha = Math.min(1, (0.34 + 1.2 * up) * near); x.drawImage(soft[D.job[i]], at[3 * i] - r, at[3 * i + 1] - r, 2 * r, 2 * r); }
    x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
  };
  size(); requestAnimationFrame(draw);
}
