// GLSL ES 3.00 sources. Kept as JS strings so the static site needs no extra fetches.
//
// Look reference: real brightfield footage of C. elegans on agar: a cool blue-grey, softly mottled
// field with dark debris; a translucent grey-olive body with a dark granular intestine around a
// light lumen, a long tapered nose with the pharynx (procorpus, metacorpus, isthmus, terminal bulb)
// and a very long whip tail.
//
// Colour is carried in three channels of one offscreen target so the post pass can colourise it:
//   r = brightness, g - r = warm tint (olive worm, yellow lawn), b - r = temperature tint,
//   a = 1 - muscle contraction (written by the muscle pass only).

const NOISE = `
float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return s; }
`;

export const QUAD_VS = `#version 300 es
in vec2 p; out vec2 uv;
void main(){ uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

export const TRAIL_HALF = 0.7; // body lengths from the lawn centre to the edge of the eaten-trail mask

/** Agar plate with a faint bacterial lawn, a pure function of world position (no seams, ever). */
export const AGAR_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 res; uniform vec2 cam; uniform float scale; uniform vec4 food; // x, y, on, fraction left
uniform sampler2D trail; // eaten path through the lawn, centred on the lawn, TRAIL_HALF body lengths each side
uniform vec4 thermo; uniform float thermoOn; // t0, gx, gy, tc
${NOISE}
void main(){
  vec2 px = (uv - 0.5) * res;
  vec2 w = cam + vec2(px.x, -px.y) / scale;
  // soft mottled gel, dark debris specks
  float base = 0.62 + 0.14 * (fbm(w * 1.3) - 0.5) + 0.07 * (fbm(w * 6.0) - 0.5) + 0.02 * (noise(w * 90.0) - 0.5);
  vec2 cell = floor(w * 7.0);
  float h = hash(cell);
  if (h > 0.86) {
    vec2 c = (cell + 0.2 + 0.6 * vec2(hash(cell + 3.1), hash(cell + 7.7))) / 7.0;
    float r = 0.003 + 0.010 * hash(cell + 1.3);
    base -= (0.10 + 0.18 * hash(cell + 5.5)) * smoothstep(r, r * 0.25, distance(w, c)) * (0.6 + 0.8 * noise(w * 160.0));
  }
  // the bacterial lawn: yellowish-white and slightly raised while whole, greying out and shrinking as it is eaten
  float lawnT = 0.0;
  if (food.z > 0.5) {
    float left = clamp(food.w, 0.0, 1.0);
    float d = distance(w, food.xy);
    float edge = (0.38 + 0.08 * (fbm(w * 6.0) - 0.5)) * mix(0.8, 1.0, left);
    float m = smoothstep(edge, edge - 0.12, d);
    // where the worm has grazed, the lawn is a flat, dull grey channel through the bright bacteria
    float eaten = texture(trail, (w - food.xy) / (2.0 * ${TRAIL_HALF}) + 0.5).r;
    float lf = left * (1.0 - eaten);
    base += m * (0.10 + 0.10 * (fbm(w * 22.0) - 0.5) + 0.05) * smoothstep(0.0, 0.7, lf);
    base -= m * 0.09 * (1.0 - lf);
    lawnT = m * 0.045 * lf * lf;
  }
  // temperature field: isotherms every degC (the cultivation temperature stronger) and a warm/cool tint
  float tint = 0.0;
  if (thermoOn > 0.5) {
    float T = thermo.x + thermo.y * w.x + thermo.z * w.y;
    float lw = max(fwidth(T), 1e-4);
    float dn = abs(fract(T + 0.5) - 0.5);
    base -= 0.045 * (1.0 - smoothstep(0.0, 1.6 * lw, dn));
    base -= 0.10 * (1.0 - smoothstep(0.0, 2.4 * lw, abs(T - thermo.w)));
    tint = clamp((T - thermo.w) / 5.0, -1.0, 1.0) * 0.45;
  }
  o = vec4(base, base + lawnT, clamp(base + tint, 0.0, 1.0), 1.0);
}`;

export const WORM_VS = `#version 300 es
in vec2 pos; in vec2 uvv; in vec2 wpos;
out vec2 vuv; out vec2 vw;
void main(){ vuv = uvv; vw = wpos; gl_Position = vec4(pos, 0.0, 1.0); }`;

/**
 * Translucent worm. u runs head (0) to tail (1), v across (-1..1, dorsal positive).
 * Organs: buccal cavity and lips, pharynx (procorpus, metacorpus, isthmus, terminal bulb with
 * grinder) that pumps with `pump` (phase in cycles), granular intestine around a light lumen,
 * gonad arms, and the long clear tail.
 */
export const WORM_FS = `#version 300 es
precision highp float;
in vec2 vuv; in vec2 vw; out vec4 o;
uniform float time; uniform float pump; uniform float eating;
${NOISE}
float blob(float u, float c, float r){ return exp(-pow((u - c) / r, 2.0)); }
void main(){
  float u = vuv.x, v = vuv.y;
  float e = abs(v);
  float fw = max(fwidth(v), 1e-4);
  float alpha = smoothstep(1.0, 1.0 - 2.0 * fw, e);
  // pump pulse: a quick contraction of the corpus and terminal bulb, then slow relaxation
  float ph = fract(pump);
  float pulse = exp(-pow((ph - 0.12) / 0.07, 2.0)) + 0.35 * exp(-pow((ph - 0.28) / 0.14, 2.0));
  float inner = 0.74 - 0.05 * e * e;                       // clear cuticle and hypodermis
  float tailClear = smoothstep(0.76, 0.92, u);
  // intestine: dark, granular, filling the middle of the body, with a light lumen down the centre
  float gutSpan = smoothstep(0.215, 0.255, u) * (1.0 - smoothstep(0.80, 0.90, u));
  float gutW = smoothstep(0.80, 0.50, e);
  float gran = fbm(vec2(u * 70.0 - time * 0.05, v * 4.0) + 3.0);
  float cellsN = noise(vec2(u * 260.0, v * 14.0));
  float gut = gutSpan * gutW;
  inner -= gut * (0.30 + 0.20 * (gran - 0.5) + 0.12 * (cellsN - 0.5));
  inner += gutSpan * 0.20 * exp(-v * v * 90.0);            // lumen
  // gonad arms and oocytes along both sides, lighter and finely mottled
  float gonad = smoothstep(0.30, 0.38, u) * (1.0 - smoothstep(0.70, 0.80, u)) * smoothstep(0.42, 0.62, e) * (1.0 - smoothstep(0.82, 0.95, e));
  inner += gonad * (0.10 - 0.14 * noise(vec2(u * 38.0, v * 8.0 + 9.0)));
  // pharynx: nose, procorpus, metacorpus, isthmus, terminal bulb with grinder
  float corpus = blob(u, 0.060, 0.030) * 0.55 + blob(u, 0.105, 0.032) * (0.85 + 0.30 * pulse);
  float isthmus = blob(u, 0.158, 0.028) * 0.35;
  float bulb = blob(u, 0.205, 0.028) * (0.95 + 0.18 * pulse);
  float phar = max(max(corpus, isthmus), bulb);
  float pharW = smoothstep(0.95, 0.20, e / max(phar, 0.12));
  float pharMask = step(u, 0.235) * pharW * smoothstep(0.012, 0.04, u);
  inner += 0.07 * pharMask * (1.0 - bulb);                 // pharyngeal muscle is a little denser than the clear head
  inner -= 0.26 * pharMask * bulb * (1.0 - 0.8 * exp(-pow(e / 0.12, 2.0)));  // terminal bulb: dark muscular ring
  float grinder = blob(u, 0.205, 0.012) * exp(-pow(e / (0.06 + 0.10 * pulse), 2.0));
  inner += 0.30 * grinder * (0.3 + 0.7 * pulse);           // the grinder flashes open on each pump
  inner -= 0.10 * pharMask * (blob(u, 0.058, 0.008) + blob(u, 0.103, 0.008) + blob(u, 0.158, 0.007)); // bulb borders
  // mouth: a dark buccal slit at the very tip; the lips part on each pump
  float mouth = blob(u, 0.012, 0.014) * (1.0 - smoothstep(0.0, 0.07 + 0.30 * pulse, e));
  inner -= 0.35 * mouth * (0.4 + 0.6 * pulse) - 0.10 * mouth * (1.0 - pulse);
  inner += 0.05 * tailClear;
  // refractive outline: thin and dark, a little heavier along the pharynx
  float ring = smoothstep(0.86, 0.96, e) * (1.0 - smoothstep(0.985, 1.0, e));
  float I = mix(inner, 0.22, ring * 0.85);
  float body = 1.0 - 0.7 * tailClear;
  o = vec4(vec3(I), alpha * 0.93);
  o.g += 0.045 * body * (1.0 - ring);                       // grey-olive transmission
}`;

/**
 * Muscle pass: writes only the alpha channel (1 - contraction) over the body. Each of the 24 segments
 * has a dorsal and a ventral cell along the body wall; an active cell lights up and shows two
 * converging chevrons (the cell is shortening). mus[2k] is dorsal, mus[2k+1] ventral, each 0..1.
 */
export const MUSCLE_FS = `#version 300 es
precision highp float;
in vec2 vuv; in vec2 vw; out vec4 o;
uniform float mus[48];
void main(){
  float u = vuv.x, v = vuv.y;
  float e = abs(v);
  if (e > 0.97 || u < 0.012 || u > 0.97) discard;
  float s = u * 24.0;
  int k = int(clamp(floor(s), 0.0, 23.0));
  float m = mus[2 * k + (v > 0.0 ? 0 : 1)];
  float cx = fract(s);
  float ey = (e - 0.34) / 0.56;                             // across the muscle strip, 0..1
  if (ey < 0.0 || ey > 1.0) discard;
  float edge = smoothstep(0.0, 0.12, cx) * smoothstep(1.0, 0.88, cx);
  float dy = abs(ey - 0.5);
  float a1 = smoothstep(0.09, 0.0, abs(cx - (0.46 - dy * 0.55)));
  float a2 = smoothstep(0.09, 0.0, abs(cx - (0.54 + dy * 0.55)));
  float cellFill = 0.30 * edge;
  float k0 = clamp(m, 0.0, 1.0) * (cellFill + 0.85 * max(a1, a2)) + 0.07 * (1.0 - edge) * 0.5;
  o = vec4(0.0, 0.0, 0.0, 1.0 - clamp(k0, 0.0, 1.0));
}`;

/** Brightfield look: cool neutral light, soft defocus drift, gentle edge halo, circular field, fine static grain, faint lens dust. */
export const POST_FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform sampler2D tex; uniform vec2 res; uniform float time; uniform float dpr;
${NOISE}
void main(){
  vec2 px = (uv - 0.5) * res;
  vec2 d = vec2(sin(time * 0.13), cos(time * 0.11)) * 0.6 * dpr / res;
  vec2 k = 1.4 * dpr / res;
  vec4 t0 = texture(tex, uv);
  vec3 c = t0.rgb;
  vec3 bl = 0.2 * (texture(tex, uv + d).rgb + texture(tex, uv + vec2(k.x, 0) - d).rgb
          + texture(tex, uv - vec2(k.x, 0)).rgb + texture(tex, uv + vec2(0, k.y)).rgb + texture(tex, uv - vec2(0, k.y) + d).rgb);
  float g = c.r;
  float halo = g - bl.r;
  g = bl.r * 0.30 + g * 0.70 + 0.7 * halo;
  g = clamp((g - 0.5) * 1.12 + 0.52, 0.0, 1.0);
  float R = 0.5 * min(res.x, res.y) * 0.97;
  float r = length(px) / R;
  float field = smoothstep(1.0, 0.985, r);
  g *= 1.0 - 0.30 * r * r;                                  // even, slightly dim edge of field
  g += (hash(gl_FragCoord.xy * 0.73 + floor(time * 12.0) * 17.0) - 0.5) * 0.028;
  // dust on the lens: fixed in screen space, very faint
  vec2 cell = floor(px / (90.0 * dpr));
  float h = hash(cell + 11.0);
  if (h > 0.85) {
    vec2 c0 = (cell + 0.15 + 0.7 * vec2(hash(cell + 2.0), hash(cell + 5.0))) * 90.0 * dpr;
    float rad = (3.0 + 8.0 * hash(cell + 9.0)) * dpr;
    g -= 0.020 * smoothstep(rad, rad * 0.25, distance(px, c0));
  }
  // cool, slightly blue-grey brightfield; the worm and the lawn carry a warm olive-yellow tint
  vec3 col = vec3(g) * vec3(0.83, 0.93, 1.04);
  float warm = clamp(c.g - c.r, 0.0, 0.2);
  col *= 1.0 + warm * vec3(2.4, 1.9, -3.4);
  float tint = c.b - c.r; // warm (+) / cool (-) field of the plate
  col *= vec3(1.0 + 0.55 * tint, 1.0 - 0.05 * abs(tint), 1.0 - 0.75 * tint);
  float mus = clamp(1.0 - t0.a, 0.0, 1.0);                  // muscle contraction overlay
  col = mix(col, vec3(1.0, 0.40, 0.10) * (0.55 + 0.7 * g), clamp(mus * 0.9, 0.0, 1.0));
  col = mix(vec3(0.02, 0.022, 0.028), col, field);
  col *= 1.0 - 0.5 * smoothstep(0.975, 1.0, r) * field;     // thin dark rim of the eyepiece
  o = vec4(col, 1.0);
}`;
