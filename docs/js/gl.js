// WebGL2 renderer. One fragment shader carries the full look pipeline:
// crop -> pairing blend -> sharpen -> develop -> hue -> posterize
//      -> colour mode (mono / duotone / channel) -> edge -> halftone.

const VS = `#version 300 es
in vec2 aPos;
out vec2 vUV;
void main() {
  vUV = aPos * 0.5 + 0.5;
  vUV.y = 1.0 - vUV.y;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uTex2;
uniform vec2 uTexel;
in vec2 vUV;
out vec4 outColor;

uniform float uExposure, uContrast, uSaturation, uTemp, uTint, uVibrance, uGamma, uFade;
uniform float uHueShift, uInvert;
uniform int   uColorMode;        // 0 colour, 1 mono, 2 duotone, 3 channel
uniform vec3  uMixW;
uniform int   uMonoStyle;        // 0 mixer, 1 threshold
uniform float uThresh;
uniform vec3  uDuoA, uDuoB, uDuoM;
uniform float uDuoMidOn;
uniform int   uChannel;          // 0 R 1 G 2 B
uniform int   uChannelTint;
uniform float uPosterize, uSharpen, uEdge, uHalftone;
uniform int   uEdgeStyle;        // 0 ink, 1 relief
uniform vec4  uCrop;             // x y w h in uv
uniform int   uTileMode;
uniform int   uBlendMode;        // 0 off 1 multiply 2 screen 3 overlay 4 difference
uniform float uBlendMix;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec2 mapUV(vec2 uv) {
  if (uTileMode > 0) {                  // mirror-tiled grid of the crop window: 1 -> 2x2, 2 -> 4x4
    vec2 t = uv * (uTileMode == 1 ? 2.0 : 4.0);
    t = 1.0 - abs(1.0 - mod(t, 2.0));   // mirrored repeat
    uv = t;
  }
  return uCrop.xy + uv * uCrop.zw;
}

vec3 blendPair(vec3 a, vec3 b) {
  if (uBlendMode == 1) return a * b;
  if (uBlendMode == 2) return 1.0 - (1.0 - a) * (1.0 - b);
  if (uBlendMode == 3) {
    vec3 lo = 2.0 * a * b;
    vec3 hi = 1.0 - 2.0 * (1.0 - a) * (1.0 - b);
    return vec3(a.r < 0.5 ? lo.r : hi.r, a.g < 0.5 ? lo.g : hi.g, a.b < 0.5 ? lo.b : hi.b);
  }
  if (uBlendMode == 4) return abs(a - b);
  return a;
}

vec3 sampleBase(vec2 uv) {
  vec3 c = texture(uTex, uv).rgb;
  if (uBlendMode > 0) c = mix(c, blendPair(c, texture(uTex2, uv).rgb), uBlendMix);
  return c;
}

vec3 hueRotate(vec3 c, float deg) {
  float a = radians(deg);
  float cs = cos(a), sn = sin(a);
  mat3 m = mat3(
    0.213 + cs*0.787 - sn*0.213, 0.213 - cs*0.213 + sn*0.143, 0.213 - cs*0.213 - sn*0.787,
    0.715 - cs*0.715 - sn*0.715, 0.715 + cs*0.285 + sn*0.140, 0.715 - cs*0.715 + sn*0.715,
    0.072 - cs*0.072 + sn*0.928, 0.072 - cs*0.072 - sn*0.283, 0.072 + cs*0.928 + sn*0.072);
  return clamp(m * c, 0.0, 1.5);
}

void main() {
  vec2 uv = mapUV(vUV);
  vec3 c = sampleBase(uv);

  if (uSharpen > 0.001) {
    vec3 n = sampleBase(uv + vec2(uTexel.x, 0.0)) + sampleBase(uv - vec2(uTexel.x, 0.0))
           + sampleBase(uv + vec2(0.0, uTexel.y)) + sampleBase(uv - vec2(0.0, uTexel.y));
    c = clamp(c + uSharpen * 0.8 * (c * 4.0 - n), 0.0, 2.0);
  }

  // ---- develop ----
  c *= exp2(uExposure);
  c.r *= 1.0 + 0.22 * uTemp;  c.b *= 1.0 - 0.22 * uTemp;
  c.g *= 1.0 + 0.18 * uTint;
  c = mix(vec3(0.46), c, 1.0 + uContrast);
  c = pow(max(c, 0.0), vec3(1.0 / max(uGamma, 0.05)));
  float l0 = luma(c);
  float sat0 = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  c = mix(vec3(l0), c, 1.0 + uVibrance * (1.0 - clamp(sat0 * 2.2, 0.0, 1.0)));
  c = mix(vec3(luma(c)), c, 1.0 + uSaturation);
  c = mix(c, vec3(0.13) + c * 0.80, uFade);

  if (abs(uHueShift) > 0.1) c = hueRotate(c, uHueShift);
  c = mix(c, 1.0 - c, uInvert);
  c = clamp(c, 0.0, 1.0);

  if (uPosterize > 1.5) c = floor(c * uPosterize + 0.5) / uPosterize;

  // ---- colour mode ----
  if (uColorMode == 1) {
    float l = dot(c, uMixW / max(uMixW.r + uMixW.g + uMixW.b, 0.001));
    if (uMonoStyle == 1) l = smoothstep(uThresh - 0.06, uThresh + 0.06, l);
    c = vec3(l);
  } else if (uColorMode == 2) {
    float l = luma(c);
    if (uDuoMidOn > 0.5) {
      c = l < 0.5 ? mix(uDuoA, uDuoM, l * 2.0) : mix(uDuoM, uDuoB, l * 2.0 - 1.0);
    } else {
      c = mix(uDuoA, uDuoB, l);
    }
  } else if (uColorMode == 3) {
    float v = uChannel == 0 ? c.r : (uChannel == 1 ? c.g : c.b);
    if (uChannelTint == 1) {
      vec3 t = uChannel == 0 ? vec3(1.0, 0.16, 0.14) : (uChannel == 1 ? vec3(0.15, 1.0, 0.2) : vec3(0.2, 0.35, 1.0));
      c = v * t;
    } else c = vec3(v);
  }

  // ---- edge ----
  if (uEdge > 0.001) {
    float tl = luma(sampleBase(uv + uTexel * vec2(-1.0, -1.0)));
    float  t = luma(sampleBase(uv + uTexel * vec2( 0.0, -1.0)));
    float tr = luma(sampleBase(uv + uTexel * vec2( 1.0, -1.0)));
    float  L = luma(sampleBase(uv + uTexel * vec2(-1.0,  0.0)));
    float  R = luma(sampleBase(uv + uTexel * vec2( 1.0,  0.0)));
    float bl = luma(sampleBase(uv + uTexel * vec2(-1.0,  1.0)));
    float  b = luma(sampleBase(uv + uTexel * vec2( 0.0,  1.0)));
    float br = luma(sampleBase(uv + uTexel * vec2( 1.0,  1.0)));
    float gx = (tr + 2.0 * R + br) - (tl + 2.0 * L + bl);
    float gy = (bl + 2.0 * b + br) - (tl + 2.0 * t + tr);
    if (uEdgeStyle == 0) {
      float m = clamp(length(vec2(gx, gy)) * 2.2, 0.0, 1.0);
      c = mix(c, vec3(0.965, 0.955, 0.935) - vec3(m) * 0.92, uEdge);
    } else {
      float relief = clamp(0.5 + (gx - gy) * 1.8, 0.0, 1.0);
      c = mix(c, vec3(relief), uEdge);
    }
  }

  // ---- halftone ----
  if (uHalftone > 0.5) {
    float l = luma(c);
    vec2 px = vUV / uTexel;
    float a = radians(45.0);
    vec2 rp = mat2(cos(a), -sin(a), sin(a), cos(a)) * px / uHalftone;
    float d = length(fract(rp) - 0.5);
    float r = sqrt(max(1.0 - l, 0.0)) * 0.62;
    float v = smoothstep(r - 0.09, r + 0.09, d);
    c = mix(vec3(0.07, 0.065, 0.06), vec3(0.95, 0.94, 0.91), v);
  }

  outColor = vec4(c, 1.0);
}`;

export const DEFAULTS = {
  exposure: 0, contrast: 0, saturation: 0, temp: 0, tint: 0, vibrance: 0, gamma: 1, fade: 0,
  hueShift: 0, invert: 0,
  colorMode: 0, mixW: [0.2126, 0.7152, 0.0722], monoStyle: 0, thresh: 0.5,
  duoA: [0.07, 0.09, 0.16], duoB: [0.93, 0.91, 0.85], duoM: [0.5, 0.4, 0.3], duoMidOn: 0,
  channel: 0, channelTint: 0,
  posterize: 0, sharpen: 0, edge: 0, edgeStyle: 0, halftone: 0,
  crop: [0, 0, 1, 1], tileMode: 0,
  blendMode: 0, blendMix: 0.5,
};

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true });
    if (!gl) throw new Error('webgl2');
    this.gl = gl;
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(prog, sh);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    this.prog = prog;

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    this.u = {};
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(prog, i);
      this.u[info.name] = gl.getUniformLocation(prog, info.name);
    }
    this.tex = this.makeTex();
    this.tex2 = this.makeTex();
    gl.uniform1i(this.u.uTex, 0);
    gl.uniform1i(this.u.uTex2, 1);
    this.imgW = 1; this.imgH = 1;
  }

  makeTex() {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
    return t;
  }

  setImage(img, w = img.naturalWidth || img.width, h = img.naturalHeight || img.height) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    this.imgW = w; this.imgH = h;
  }

  setPartner(img) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.tex2);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    gl.activeTexture(gl.TEXTURE0);
  }

  render(p, outW, outH) {
    const gl = this.gl;
    const cropW = Math.max(p.crop[2], 0.02), cropH = Math.max(p.crop[3], 0.02);
    const w = outW || Math.round(this.imgW * cropW);
    const h = outH || Math.round(this.imgH * cropH);
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    gl.viewport(0, 0, w, h);

    gl.uniform2f(this.u.uTexel, 1 / this.imgW, 1 / this.imgH);
    gl.uniform1f(this.u.uExposure, p.exposure);
    gl.uniform1f(this.u.uContrast, p.contrast);
    gl.uniform1f(this.u.uSaturation, p.saturation);
    gl.uniform1f(this.u.uTemp, p.temp);
    gl.uniform1f(this.u.uTint, p.tint);
    gl.uniform1f(this.u.uVibrance, p.vibrance);
    gl.uniform1f(this.u.uGamma, p.gamma);
    gl.uniform1f(this.u.uFade, p.fade);
    gl.uniform1f(this.u.uHueShift, p.hueShift);
    gl.uniform1f(this.u.uInvert, p.invert);
    gl.uniform1i(this.u.uColorMode, p.colorMode);
    gl.uniform3fv(this.u.uMixW, p.mixW);
    gl.uniform1i(this.u.uMonoStyle, p.monoStyle);
    gl.uniform1f(this.u.uThresh, p.thresh);
    gl.uniform3fv(this.u.uDuoA, p.duoA);
    gl.uniform3fv(this.u.uDuoB, p.duoB);
    gl.uniform3fv(this.u.uDuoM, p.duoM);
    gl.uniform1f(this.u.uDuoMidOn, p.duoMidOn);
    gl.uniform1i(this.u.uChannel, p.channel);
    gl.uniform1i(this.u.uChannelTint, p.channelTint);
    gl.uniform1f(this.u.uPosterize, p.posterize);
    gl.uniform1f(this.u.uSharpen, p.sharpen);
    gl.uniform1f(this.u.uEdge, p.edge);
    gl.uniform1i(this.u.uEdgeStyle, p.edgeStyle);
    gl.uniform1f(this.u.uHalftone, p.halftone);
    gl.uniform4fv(this.u.uCrop, p.crop);
    gl.uniform1i(this.u.uTileMode, p.tileMode);
    gl.uniform1i(this.u.uBlendMode, p.blendMode);
    gl.uniform1f(this.u.uBlendMix, p.blendMix);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Average colour of a (2r+1)^2 patch centred on canvas pixel (cx, cy), top-left origin. */
  readRect(cx, cy, r = 0) {
    const gl = this.gl;
    const w = this.canvas.width, h = this.canvas.height;
    const x0 = Math.max(0, Math.round(cx) - r);
    const y0 = Math.max(0, (h - 1 - Math.round(cy)) - r);   // flip to GL origin
    const rw = Math.min(w - x0, 2 * r + 1);
    const rh = Math.min(h - y0, 2 * r + 1);
    if (rw < 1 || rh < 1) return null;
    const buf = new Uint8Array(rw * rh * 4);
    gl.readPixels(x0, y0, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    let sr = 0, sg = 0, sb = 0;
    const n = rw * rh;
    for (let i = 0; i < n; i++) { sr += buf[i * 4]; sg += buf[i * 4 + 1]; sb += buf[i * 4 + 2]; }
    return [Math.round(sr / n), Math.round(sg / n), Math.round(sb / n)];
  }
}
