// "How inefficient is it?" as a short explainer: the simple worm is one big dot, it shrinks to its true size,
// then the other dots fly in, a few at first and then a flood, until all 1,900 are there. Plays once when seen.
const N = 1900, COLS = 50, ROWS = 38, R = 3.1, PAD = 170, W = COLS * 10, H = ROWS * 10; // in drawing units; PAD is room to fly in from
const SHRINK = 1.5, SHRUNK = 2.2, FILL = 4.2, FLY = 0.85, END = SHRUNK + FILL + FLY; // seconds
const INK = '#111a1d', GREEN = '#1b8f3a';
const clamp = (t) => Math.min(1, Math.max(0, t)), out = (t) => 1 - (1 - t) ** 3, inOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const land = (t) => 1 + 2.1 * (t - 1) ** 3 + 1.1 * (t - 1) ** 2; // eases in a touch past its spot, then settles

export function explain(fig) {
  const svg = fig.querySelector('svg'), count = fig.querySelector('.count b'), again = fig.querySelector('.again');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div'), canvas = document.createElement('canvas'), ctx = canvas.getContext('2d'), layer = document.createElement('canvas'), done = layer.getContext('2d');
  box.className = 'fly'; canvas.setAttribute('aria-hidden', 'true'); svg.replaceWith(box); box.append(svg, canvas); svg.style.opacity = 0;
  // Fill from the bottom up, with a loose edge. Slot 0 is the green dot.
  const order = Array.from({ length: N - 1 }, (_, i) => i + 1).map((i) => [i, i + Math.random() * 110]).sort((a, b) => a[1] - b[1]);
  const dots = order.map(([i], n) => { const a = -Math.PI * (0.08 + 0.84 * Math.random()), far = 90 + 120 * Math.random(); // from above, left or right
    const x = (i % COLS) * 10 + 5, y = H - 5 - Math.floor(i / COLS) * 10;
    return { x, y, dx: Math.cos(a) * far * 1.3, dy: Math.sin(a) * far, at: SHRUNK + FILL * ((n + 1) / N) ** 0.36, swing: (Math.random() - 0.5) * 60 }; });
  let k = 1, first = 0, start = 0, raf = 0;
  const dot = (c, x, y, r) => { c.moveTo(x + r, y); c.arc(x, y, r, 0, 7); };
  function size() {
    const w = svg.clientWidth || W, d = Math.min(devicePixelRatio || 1, 2); k = (w / W) * d;
    for (const c of [canvas, layer]) { c.width = Math.round((W + 2 * PAD) * k); c.height = Math.round((H + 2 * PAD) * k); }
    canvas.style.cssText = `width:${canvas.width / d}px;left:${-PAD * w / W}px;top:${-PAD * w / W}px`;
    for (const c of [ctx, done]) c.setTransform(k, 0, 0, k, PAD * k, PAD * k); first = 0;
  }
  function draw(t) {
    // Dots that have landed go on their own layer once, so a frame only moves the ones in the air.
    done.fillStyle = INK; done.beginPath(); while (first < dots.length && t >= dots[first].at + FLY) { dot(done, dots[first].x, dots[first].y, R); first++; } done.fill();
    ctx.clearRect(-PAD, -PAD, W + 2 * PAD, H + 2 * PAD); ctx.drawImage(layer, -PAD, -PAD, W + 2 * PAD, H + 2 * PAD); ctx.fillStyle = INK;
    let n = first;
    for (; n < dots.length && dots[n].at <= t; n++) {
      const q = dots[n], u = (t - q.at) / FLY, e = 1 - land(u), bow = Math.sin(Math.PI * u) * q.swing; ctx.globalAlpha = clamp(u * 1.7);
      ctx.beginPath(); dot(ctx, q.x + q.dx * e + bow, q.y + q.dy * e, R * (1 + 1.5 * (1 - out(u)))); ctx.fill();
    }
    ctx.globalAlpha = clamp(t / 0.25);
    const s = inOut(clamp((t - SHRINK) / (SHRUNK - SHRINK))), pop = t < 0.6 ? Math.max(0, land(t / 0.6)) : 1, r = 130 * (4.6 / 130) ** s * pop, x = W / 2 + (5 - W / 2) * s, y = H / 2 + (H - 5 - H / 2) * s;
    ctx.fillStyle = GREEN; ctx.beginPath(); dot(ctx, x, y, r); ctx.fill();
    const words = clamp((t - 0.3) / 0.3) * clamp((SHRINK - t) / 0.2 + 0.4); if (words) { ctx.globalAlpha = words; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = '700 30px "Hanken Grotesk",system-ui,sans-serif'; ctx.fillText('Simple worm', x, y + 10); }
    ctx.globalAlpha = 1; count.textContent = (t >= END ? N : 1 + first).toLocaleString('en-US') + '×';
  }
  const frame = (now) => { start ||= now; const t = (now - start) / 1000; draw(t); if (t < END) raf = requestAnimationFrame(frame); else { raf = 0; again.hidden = false; } };
  const play = () => { cancelAnimationFrame(raf); size(); done.save(); done.setTransform(1, 0, 0, 1, 0, 0); done.clearRect(0, 0, layer.width, layer.height); done.restore(); start = 0; again.hidden = true; raf = requestAnimationFrame(frame); };
  count.textContent = '1×'; again.addEventListener('click', play);
  const seen = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { seen.disconnect(); play(); } }, { threshold: 0.55 }); seen.observe(box);
  addEventListener('resize', () => { if (!start) return; size(); if (!raf) draw(END); });
}
