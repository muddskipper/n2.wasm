// WebGL2 brightfield-microscope renderer: agar -> worm -> post, via one offscreen target.
import { QUAD_VS, AGAR_FS, WORM_VS, WORM_FS, MUSCLE_FS, POST_FS, TRAIL_HALF } from './shaders.js';
import { stripVertices, STRIP_STRIDE } from './geometry.js';
import { fitCanvas, stereoShift } from '../layout.js';

const SUB = 5; // spline samples per body interval
const WORM_HEIGHT = 0.14; // body lengths above the plate, for stereo disparity
const LAWN_HEIGHT = 0.03;
const TRAIL_PX = 256; // eaten-trail mask resolution (covers 2 * TRAIL_HALF body lengths)
const TRAIL_WIDTH_BL = 0.11; // width of the channel the head cuts

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
  return s;
}

function program(gl, vs, fs, attribs = null) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  if (attribs) attribs.forEach((name, i) => gl.bindAttribLocation(p, i, name));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`link: ${gl.getProgramInfoLog(p)}`);
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(p, i).name;
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    this.agar = program(gl, QUAD_VS, AGAR_FS);
    this.post = program(gl, QUAD_VS, POST_FS);
    const WORM_ATTRIBS = ['pos', 'uvv', 'wpos'];
    this.worm = program(gl, WORM_VS, WORM_FS, WORM_ATTRIBS);
    this.muscleProg = program(gl, WORM_VS, MUSCLE_FS, WORM_ATTRIBS);

    this.quad = gl.createVertexArray();
    gl.bindVertexArray(this.quad);
    const qb = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, qb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    for (const prog of [this.agar, this.post]) {
      const loc = gl.getAttribLocation(prog.p, 'p');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }

    this.wormVao = gl.createVertexArray();
    gl.bindVertexArray(this.wormVao);
    this.wormBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.wormBuf);
    const stride = STRIP_STRIDE * 4;
    [['pos', 0], ['uvv', 8], ['wpos', 16]].forEach(([name, off]) => {
      const loc = WORM_ATTRIBS.indexOf(name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, stride, off);
    });
    gl.bindVertexArray(null);

    this.fbo = gl.createFramebuffer();
    this.tex = gl.createTexture();
    this.w = 1;
    this.h = 1;
    this.dpr = 1;
    this.viewScale = 300;
    this.zoom = 1;
    this.stereo = false;
    this.thermal = null; // {t0, gx, gy, tc} or null
    this.muscles = new Float32Array(48); // 0..1 contraction, [2k] dorsal, [2k+1] ventral
    this.showMuscles = false;
    this.pump = 0; // pharyngeal pump phase, cycles
    this.eating = 0;
    // eaten trail: the head's path while feeding is painted into a lawn-centred mask the agar shader reads
    this.trailCanvas = document.createElement('canvas');
    this.trailCanvas.width = this.trailCanvas.height = TRAIL_PX;
    this.trailCtx = this.trailCanvas.getContext('2d');
    this.trailTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.trailTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.trailCanvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.trailKey = '';
    this.trailLast = null; // previous head position while feeding, to join stamps into a continuous channel
    this.trailDirty = false;
    this.renderScale = 1; // dynamic resolution: fraction of the full backing size actually rendered
    this.pairX = 0;
    this.fw = 1; // width of one eye's image
    this.baseScale = 300;
    this.resize(canvas.clientWidth || 1, canvas.clientHeight || 1, window.devicePixelRatio || 1);
  }

  /** Backing size follows CSS size x clamped DPR; the target texture is reallocated to match. */
  resize(cssW, cssH, dpr) {
    this.cssW = cssW;
    this.cssH = cssH;
    this.devicePx = dpr;
    const { w, h } = fitCanvas(cssW * this.renderScale, cssH * this.renderScale, dpr, 1.5);
    this.canvas.width = w;
    this.canvas.height = h;
    this.w = w;
    this.h = h;
    this.dpr = w / Math.max(1, cssW);
    this.#allocate();
  }

  /** Render at a fraction of the full resolution (the canvas is stretched by CSS); keeps frame time in budget. */
  setRenderScale(s) {
    this.renderScale = Math.min(1, Math.max(0.4, s));
    this.resize(this.cssW, this.cssH, this.devicePx);
  }

  setStereo(on) {
    this.stereo = !!on;
    this.#allocate();
  }

  setThermal(t) {
    this.thermal = t;
  }

  setZoom(z) {
    this.zoom = Math.min(8, Math.max(0.5, Number.isFinite(z) ? z : 1));
    this.viewScale = this.baseScale * this.zoom;
  }

  #allocate() {
    const gl = this.gl;
    // Stereo: two narrow, zoomed-out panels side by side in the middle of the screen. Cross-eye fusing needs the
    // images close together (about the eye spacing as seen from the screen), which half a big monitor each is not.
    this.fw = this.stereo ? Math.max(1, Math.min(Math.floor(this.w / 2), Math.round(this.h * 0.55))) : this.w;
    this.pairX = this.stereo ? Math.floor((this.w - 2 * this.fw) / 2) : 0; // left edge of the pair, in backing pixels
    // ~3.2 body lengths across the short axis of one eye's field of view (3.8 in stereo: zoomed out)
    this.baseScale = Math.min(this.fw, this.h) / (this.stereo ? 3.8 : 3.2);
    this.viewScale = this.baseScale * this.zoom;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.fw, this.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** body: Float32Array(48) x[24],y[24]; cam: {x,y}; food: {x,y,on}; timeSec drives drift and grain. */
  draw(body, cam, food, timeSec) {
    const gl = this.gl;
    this.#updateTrail(body, food);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.w, this.h);
    gl.clearColor(0.02, 0.014, 0.008, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.stereo) return this.#eye(null, 0, body, cam, food, timeSec);
    // cross-eye layout: the right eye's view on the left half, the left eye's on the right half
    this.#eye(1, this.pairX, body, cam, food, timeSec);
    this.#eye(0, this.pairX + this.fw, body, cam, food, timeSec);
  }

  /** Paint the head's path into the eaten-trail mask while feeding; a new or removed lawn clears it. */
  #updateTrail(body, food) {
    const key = food.on ? `${food.x},${food.y}` : '';
    const c = this.trailCtx;
    if (key !== this.trailKey) {
      this.trailKey = key;
      c.clearRect(0, 0, TRAIL_PX, TRAIL_PX);
      this.trailLast = null;
      this.trailDirty = true;
    }
    if (!key || !this.eating) { this.trailLast = null; return; }
    const k = TRAIL_PX / (2 * TRAIL_HALF);
    const px = (body[0] - food.x) * k + TRAIL_PX / 2, py = (body[24] - food.y) * k + TRAIL_PX / 2;
    c.strokeStyle = c.fillStyle = '#fff';
    c.lineWidth = TRAIL_WIDTH_BL * k;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(this.trailLast ? this.trailLast[0] : px, this.trailLast ? this.trailLast[1] : py);
    c.lineTo(px, py);
    c.stroke();
    this.trailLast = [px, py];
    this.trailDirty = true;
  }

  #eye(eye, x0, body, cam, food, timeSec) {
    const gl = this.gl;
    const fw = this.fw, h = this.h;
    const dxLawn = eye === null ? 0 : stereoShift(eye, LAWN_HEIGHT);
    const dxWorm = eye === null ? 0 : stereoShift(eye, WORM_HEIGHT);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, fw, h);
    gl.disable(gl.BLEND);

    gl.useProgram(this.agar.p);
    gl.bindVertexArray(this.quad);
    gl.uniform2f(this.agar.u.res, fw, h);
    gl.uniform2f(this.agar.u.cam, cam.x, cam.y);
    gl.uniform1f(this.agar.u.scale, this.viewScale);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.trailTex);
    if (this.trailDirty) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.trailCanvas); this.trailDirty = false; }
    gl.uniform1i(this.agar.u.trail, 1);
    gl.activeTexture(gl.TEXTURE0);
    // the lawn sits slightly above the plate, so it shifts a little between the two eyes
    gl.uniform4f(this.agar.u.food, food.x + dxLawn, food.y, food.on ? 1 : 0, food.left ?? 1);
    const th = this.thermal;
    gl.uniform1f(this.agar.u.thermoOn, th ? 1 : 0);
    gl.uniform4f(this.agar.u.thermo, th ? th.t0 : 0, th ? th.gx : 0, th ? th.gy : 0, th ? th.tc : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const verts = stripVertices(body, SUB, this.viewScale, { x: cam.x - dxWorm, y: cam.y }, fw, h, timeSec);
    gl.useProgram(this.worm.p);
    gl.uniform1f(this.worm.u.time, timeSec);
    gl.uniform1f(this.worm.u.pump, this.pump);
    gl.uniform1f(this.worm.u.eating, this.eating);
    gl.bindVertexArray(this.wormVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.wormBuf);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); // keep alpha for the muscle pass
    const n = verts.length / STRIDE_FLOATS;
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, n);
    gl.disable(gl.BLEND);
    if (this.showMuscles) {
      gl.colorMask(false, false, false, true);
      gl.useProgram(this.muscleProg.p);
      gl.uniform1fv(this.muscleProg.u['mus[0]'], this.muscles);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, n);
      gl.colorMask(true, true, true, true);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(x0, 0, fw, h);
    gl.useProgram(this.post.p);
    gl.bindVertexArray(this.quad);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(this.post.u.tex, 0);
    gl.uniform2f(this.post.u.res, fw, h);
    gl.uniform1f(this.post.u.time, timeSec);
    gl.uniform1f(this.post.u.dpr, this.dpr);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

const STRIDE_FLOATS = STRIP_STRIDE;
