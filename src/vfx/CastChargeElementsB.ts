import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, FrontSide,
  IcosahedronGeometry, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  NormalBlending, PlaneGeometry, ShaderMaterial,
} from 'three';
import { createSeededRng } from './CastChargeConfig';
import { makeSeededInstanced, type SharedChargeUniforms } from './CastChargeCoreLayers';

const B_NOISE = /* glsl */ `
const float PI = 3.14159265359;
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise2(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + 1.0), f.x), f.y);
}
`;

/** 風元素：螺旋升騰風帶（12 股彎月截面氣流，wind-vortex / energy-vortex 技法，1 draw call） */
export function buildWindRibbonsMesh(u: SharedChargeUniforms, count = 12): Mesh {
  const geo = makeSeededInstanced(new PlaneGeometry(1, 1, 20, 2), count, 51203);
  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uCompress, uRadius;
      varying vec2 vUv;
      varying float vSeed, vFade;
      void main() {
        vUv = uv;
        vSeed = aSeed.z;
        float s = uv.x;
        float cyc = fract(uProgress * (1.1 + aSeed.w * 0.5) + aSeed.x);
        float h = 0.05 + cyc * 0.65 + s * 0.35;
        float ang = aSeed.x * 6.2831853 + s * (3.6 + aSeed.y * 1.4) - uTime * (4.2 + aSeed.w * 1.6);
        float r = uRadius * (0.32 + pow(h, 1.15) * 0.78) * (1.0 - uCompress * 0.30);
        float w = (0.08 + h * 0.14) * pow(max(0.0, sin(s * 3.14159265)), 0.7);
        float across = (uv.y - 0.5) * 2.0;
        // 彎月截面捲曲（wind-vortex crescent roll 技法）
        float cr = r + (cos(across * 1.6) - 1.0) * w * 0.7;
        float y = h * 2.55 + sin(across * 1.6) * w * 1.1;
        vec3 p = vec3(cos(ang) * cr, y, sin(ang) * cr);
        vFade = smoothstep(0.04, 0.2, uProgress) * sin(cyc * 3.14159265) * sin(s * 3.14159265);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: B_NOISE + /* glsl */ `
      uniform float uTime, uAlpha;
      uniform vec3 uPrimary, uInlay, uHotCore;
      varying vec2 vUv;
      varying float vSeed, vFade;
      void main() {
        float rim = abs(vUv.y * 2.0 - 1.0);
        float n = noise2(vec2(vUv.x * 8.0 - uTime * 3.2, vUv.y * 2.5 + vSeed * 13.0));
        float a = (1.0 - smoothstep(0.45, 0.96, rim)) * smoothstep(0.18, 0.52, n) * vFade * uAlpha * 0.75;
        if (a < 0.005) discard;
        float streak = exp(-pow((vUv.y - 0.5) * 6.0, 2.0));
        vec3 c = mix(uPrimary, mix(uInlay, uHotCore, 0.5), clamp(streak * 0.75 + n * 0.35, 0.0, 1.0));
        gl_FragColor = vec4((1.0 - exp(-c * 1.45)) * 1.5, a);
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-wind-ribbons';
  m.frustumCulled = false;
  m.renderOrder = 4;
  return m;
}

/** 風元素：捲入氣流的飄葉與微塵（56 片翻轉葉片，1 draw call） */
export function buildWindLeavesMesh(u: SharedChargeUniforms, count = 56): Mesh {
  const geo = makeSeededInstanced(new PlaneGeometry(1, 1), count, 51887);
  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uCompress, uSuctionRadius;
      varying vec2 vUv;
      varying float vFade, vSeed;
      void main() {
        vUv = uv;
        vSeed = aSeed.w;
        float q = fract(uProgress * (1.2 + aSeed.w * 0.65) + aSeed.x);
        float ang = aSeed.y * 6.2831853 - uTime * (3.6 + aSeed.z * 2.2) - q * 4.5;
        float r = mix(uSuctionRadius * (0.45 + aSeed.z * 0.55), 0.35, pow(q, 0.75)) * (1.0 - uCompress * 0.25);
        float y = 0.10 + q * (2.1 + aSeed.w * 1.2) + sin(uTime * 5.0 + aSeed.y * 19.0) * 0.14;
        vec3 p = vec3(cos(ang) * r, y, sin(ang) * r);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float spin = uTime * (6.0 + aSeed.z * 5.0) + aSeed.x * 6.283;
        mat2 r2 = mat2(cos(spin), -sin(spin), sin(spin), cos(spin));
        float sz = 0.08 + aSeed.z * 0.09;
        mv.xy += (r2 * (position.xy * vec2(1.5, 0.65))) * sz * length(modelViewMatrix[0].xyz);
        vFade = smoothstep(0.04, 0.18, uProgress) * sin(q * 3.14159265);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha;
      uniform vec3 uPrimary, uInlay;
      varying vec2 vUv;
      varying float vFade, vSeed;
      void main() {
        vec2 q = vUv * 2.0 - 1.0;
        // 葉片菱弧輪廓（wind-vortex debris 技法）
        float leaf = abs(q.y) + q.x * q.x * 0.85;
        float a = (1.0 - smoothstep(0.55, 0.92, leaf)) * vFade * uAlpha;
        if (a < 0.01) discard;
        vec3 leafCol = mix(vec3(0.28, 0.68, 0.42), uInlay, 0.35 + vSeed * 0.45);
        vec3 c = mix(leafCol, uPrimary, 0.32);
        gl_FragColor = vec4(c, a * 0.88);
      }
    `,
    transparent: true, depthWrite: false, blending: NormalBlending, side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-wind-leaves';
  m.frustumCulled = false;
  m.renderOrder = 4;
  return m;
}

/** 土元素：自地面拔起翻滾的稜角浮石（18 塊，1 draw call） */
export function buildEarthRocksMesh(u: SharedChargeUniforms, count = 18): Mesh {
  const base = new IcosahedronGeometry(0.18, 0);
  const posAttr = base.getAttribute('position');
  const rng = createSeededRng(62119);
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i); const y = posAttr.getY(i); const z = posAttr.getZ(i);
    const s = 0.78 + rng() * 0.44;
    posAttr.setXYZ(i, x * s * 1.15, y * s * 0.85, z * s);
  }
  base.computeVertexNormals();
  const geo = new InstancedBufferGeometry();
  geo.index = base.index ? base.index.clone() : null;
  for (const [k, attr] of Object.entries(base.attributes)) geo.setAttribute(k, attr.clone());
  base.dispose();

  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = (i + rng() * 0.5) / count;
    seeds[i * 4 + 1] = rng();
    seeds[i * 4 + 2] = rng();
    seeds[i * 4 + 3] = rng();
  }
  geo.setAttribute('aSeed', new InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = count;

  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uCompress, uRadius;
      varying vec3 vN, vV;
      varying float vHeat, vFade;
      void main() {
        float delay = aSeed.x * 0.32;
        float liftP = clamp((uProgress - delay) / max(0.25, 1.0 - delay), 0.0, 1.0);
        float ease = 1.0 - pow(1.0 - liftP, 2.2);
        float ang = aSeed.x * 6.2831853 + uTime * (0.35 + aSeed.w * 0.45);
        float rad = uRadius * (0.42 + aSeed.y * 0.62) * (1.0 - uCompress * 0.22);
        float hoverY = 0.14 + ease * (0.75 + aSeed.z * 1.65) + sin(uTime * 3.8 + aSeed.y * 17.0) * 0.08 * liftP;
        // 緩慢自轉
        float rx = uTime * (1.2 + aSeed.w * 2.0) + aSeed.y * 6.28;
        float ry = uTime * (1.5 + aSeed.z * 1.8) + aSeed.x * 6.28;
        vec3 p = position * (0.65 + aSeed.z * 0.95) * smoothstep(0.0, 0.14, liftP);
        vec3 n = normal;
        mat2 mX = mat2(cos(rx), -sin(rx), sin(rx), cos(rx));
        mat2 mY = mat2(cos(ry), -sin(ry), sin(ry), cos(ry));
        p.yz = mX * p.yz; n.yz = mX * n.yz;
        p.xz = mY * p.xz; n.xz = mY * n.xz;
        vec3 worldP = p + vec3(cos(ang) * rad, hoverY, sin(ang) * rad);
        vec4 mv = modelViewMatrix * vec4(worldP, 1.0);
        vN = normalize(normalMatrix * n);
        vV = -mv.xyz;
        vHeat = smoothstep(0.25, 1.0, uProgress);
        vFade = smoothstep(0.0, 0.12, liftP);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha, uBeat;
      uniform vec3 uPrimary, uInlay;
      varying vec3 vN, vV;
      varying float vHeat, vFade;
      void main() {
        if (vFade * uAlpha < 0.02) discard;
        vec3 n = normalize(vN);
        float lit = 0.25 + max(0.0, dot(n, normalize(vec3(-0.4, 0.85, 0.45)))) * 0.75;
        float rim = pow(1.0 - abs(dot(n, normalize(vV))), 2.4);
        vec3 stone = mix(vec3(0.14, 0.11, 0.09), vec3(0.42, 0.34, 0.26), lit);
        // 岩石邊緣炙熱地脈輝光
        vec3 glow = mix(uPrimary, uInlay, 0.45) * rim * (0.55 + vHeat * 0.85 + uBeat * 0.45);
        gl_FragColor = vec4(stone + glow, vFade * uAlpha);
      }
    `,
    transparent: true, depthWrite: true, blending: NormalBlending, side: FrontSide, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-earth-rocks';
  m.frustumCulled = false;
  m.renderOrder = 2;
  return m;
}

/** 土元素：放射狀發光地裂（12 條分支裂紋，golden-chain-rain / arcane-arrow 技法，1 draw call） */
export function buildEarthCracksMesh(u: SharedChargeUniforms): Mesh {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const rng = createSeededRng(62987);
  const pushStrip = (x0: number, z0: number, x1: number, z1: number, w: number, r0: number, r1: number): void => {
    const dx = x1 - x0; const dz = z1 - z0;
    const len = Math.hypot(dx, dz) || 1;
    const nx = (-dz / len) * w; const nz = (dx / len) * w;
    const base = positions.length / 3;
    positions.push(
      x0 + nx, 0.036, z0 + nz,
      x0 - nx, 0.036, z0 - nz,
      x1 + nx * 0.55, 0.036, z1 + nz * 0.55,
      x1 - nx * 0.55, 0.036, z1 - nz * 0.55,
    );
    uvs.push(-1, r0, 1, r0, -1, r1, 1, r1);
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  };
  for (let ray = 0; ray < 12; ray++) {
    let ang = (ray / 12) * Math.PI * 2 + (rng() - 0.5) * 0.25;
    let px = Math.cos(ang) * 0.14; let pz = Math.sin(ang) * 0.14;
    let curR = 0.14;
    for (let s = 1; s <= 5; s++) {
      ang += (rng() - 0.5) * 0.36;
      const nextR = curR + 0.16 + rng() * 0.12;
      const nx = Math.cos(ang) * nextR; const nz = Math.sin(ang) * nextR;
      pushStrip(px, pz, nx, nz, 0.048 * (1 - s / 7.5), (s - 1) / 5, s / 5);
      if (s === 2 || s === 4) {
        const ba = ang + (rng() > 0.5 ? 0.62 : -0.62);
        const bl = 0.22 + rng() * 0.18;
        pushStrip(nx, nz, nx + Math.cos(ba) * bl, nz + Math.sin(ba) * bl, 0.022, s / 5, Math.min(1, s / 5 + 0.2));
      }
      px = nx; pz = nz; curR = nextR;
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(indices);

  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      uniform float uRadius;
      varying vec2 vCrack;
      void main() {
        vCrack = uv;
        vec3 p = vec3(position.x * uRadius, position.y, position.z * uRadius);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress, uBeat, uAlpha;
      uniform vec3 uPrimary, uInlay, uHotCore;
      varying vec2 vCrack;
      void main() {
        float reveal = smoothstep(vCrack.y * 0.72, vCrack.y * 0.72 + 0.14, uProgress);
        float across = abs(vCrack.x);
        float core = 1.0 - smoothstep(0.08, 0.52, across);
        float glow = exp(-across * across * 3.8);
        float a = (core * 0.95 + glow * 0.45) * reveal * uAlpha;
        if (a < 0.005) discard;
        vec3 c = mix(uPrimary, uInlay, core * 0.65);
        c = mix(c, uHotCore, clamp(core * 0.55 + uBeat * 0.35, 0.0, 0.92));
        gl_FragColor = vec4((1.0 - exp(-c * 1.6)) * (1.55 + uBeat * 0.5), a);
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-earth-cracks';
  m.frustumCulled = false;
  m.renderOrder = 2;
  return m;
}

/** 大招：金星匯聚成刃（160 顆四芒星自 8 m 螺旋聚入星劍，starblade-cataclysm 技法，1 draw call） */
export function buildUltStarsMesh(u: SharedChargeUniforms, count = 160): Mesh {
  const geo = makeSeededInstanced(new PlaneGeometry(2, 2), count, 82963);
  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uCompress, uSuctionRadius;
      varying vec2 vUv;
      varying float vAlpha, vGold;
      void main() {
        vUv = uv * 2.0 - 1.0;
        float cyc = fract(uProgress * (1.15 + aSeed.w * 0.55) + aSeed.x);
        float pull = pow(cyc, 0.88);
        float ang = aSeed.y * 6.2831853 + (1.0 - pull) * (3.4 + aSeed.z * 2.2);
        // 匯聚終點：施法者上方 y=2.6..4.4 的星劍刃軸
        vec3 bladeTarget = vec3(0.0, 2.35 + aSeed.z * 2.15, 0.0);
        float r = mix(uSuctionRadius * (0.45 + aSeed.w * 0.60), 0.14 * (1.0 - uCompress * 0.5), pull);
        float yOff = (aSeed.w - 0.3) * 3.8 * (1.0 - pull);
        vec3 p = bladeTarget + vec3(cos(ang) * r, yOff, sin(ang) * r);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float sz = mix(0.055 + aSeed.z * 0.05, 0.14 + aSeed.z * 0.11, step(0.76, aSeed.w));
        float spin = aSeed.x * 6.283 + uTime * (1.8 + aSeed.w * 2.0);
        mat2 m2 = mat2(cos(spin), -sin(spin), sin(spin), cos(spin));
        mv.xy += (m2 * position.xy) * sz * length(modelViewMatrix[0].xyz);
        vGold = pull;
        vAlpha = smoothstep(0.02, 0.14, uProgress) * smoothstep(0.0, 0.12, cyc) * (1.0 - smoothstep(0.88, 1.0, cyc));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha, uBeat;
      uniform vec3 uPrimary, uInlay, uHotCore;
      varying vec2 vUv;
      varying float vAlpha, vGold;
      void main() {
        vec2 q = abs(vUv);
        // starblade-cataclysm 銳利四芒星 SDF
        float crossStar = pow(max(0.0, 1.0 - pow(q.x, 0.45) - pow(q.y, 0.45)), 0.42);
        float center = exp(-dot(vUv, vUv) * 38.0);
        float glow = exp(-dot(vUv, vUv) * 4.5) * 0.20;
        float a = (crossStar * 0.88 + center + glow) * vAlpha * uAlpha;
        if (a < 0.004) discard;
        vec3 col = mix(uPrimary, uInlay, 0.35 + vGold * 0.45);
        col = mix(col, uHotCore, clamp(center * 0.8 + uBeat * 0.25, 0.0, 0.96));
        gl_FragColor = vec4((1.0 - exp(-col * 1.7)) * 1.85, clamp(a, 0.0, 0.98));
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-ult-stars';
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

/** 大招：施法者上方凝結的黃金星劍輪廓與四瓣星芒核心（1 draw call） */
export function buildUltBladeMesh(u: SharedChargeUniforms): Mesh {
  // 雙交叉菱刃＋護手平面幾何（正反面與十字面皆清晰可見）
  const pts: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  const addQuad = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number): void => {
    const base = pts.length / 3;
    pts.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  // 十字交叉雙片立體劍影（寬 1.6 m × 高 3.2 m，中心於 y=3.3）
  addQuad(-0.85, 1.75, 0, 0.85, 1.75, 0, 0.85, 5.05, 0, -0.85, 5.05, 0);
  addQuad(0, 1.75, -0.85, 0, 1.75, 0.85, 0, 5.05, 0.85, 0, 5.05, -0.85);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pts), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(idx);

  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      uniform float uTime, uProgress, uCompress, uBeat;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        float form = smoothstep(0.18, 0.72, uProgress);
        float spin = uTime * (1.1 + uCompress * 2.4);
        float scale = (0.35 + 0.65 * form) * (1.0 + uBeat * 0.08) * (1.0 + uCompress * 0.16);
        vec3 p = position;
        p.y -= 3.3;
        p.xz = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * p.xz;
        p *= scale;
        p.y += 3.3 + sin(uTime * 3.0) * 0.08;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime, uProgress, uBeat, uCompress, uAlpha;
      uniform vec3 uPrimary, uInlay, uHotCore;
      varying vec2 vUv;
      void main() {
        float form = smoothstep(0.18, 0.68, uProgress);
        if (form * uAlpha < 0.005) discard;
        vec2 q = vec2((vUv.x - 0.5) * 2.0, vUv.y);
        // 劍身：由護手(y=0.22) 漸收至劍尖(y=0.96)
        float bladeY = clamp((q.y - 0.22) / 0.74, 0.0, 1.0);
        float halfW = (0.14 - bladeY * 0.125) * step(0.22, q.y) * step(q.y, 0.97);
        float bladeCore = 1.0 - smoothstep(halfW * 0.35, max(0.008, halfW), abs(q.x));
        float bladeGlow = exp(-pow(abs(q.x) / max(0.025, halfW * 2.4), 2.0)) * step(0.18, q.y) * (1.0 - smoothstep(0.92, 1.0, q.y));
        // 護手橫翼＋柄
        float guardD = abs(q.y - 0.22) * 5.2 + abs(q.x) * 1.45;
        float guard = 1.0 - smoothstep(0.32, 0.52, guardD);
        float hilt = (1.0 - smoothstep(0.02, 0.048, abs(q.x))) * step(0.04, q.y) * step(q.y, 0.22);
        // 四瓣星芒匯聚核心
        vec2 gc = vec2(q.x, (q.y - 0.22) * 1.8);
        float star = pow(max(0.0, 1.0 - pow(abs(gc.x), 0.48) - pow(abs(gc.y), 0.48)), 0.45);
        float reveal = smoothstep(q.y - 0.18, q.y + 0.05, uProgress * 1.25);
        float shape = max(max(bladeCore, guard), max(hilt, star * 0.9)) * reveal;
        float a = clamp((shape * 0.95 + bladeGlow * 0.45) * form * uAlpha, 0.0, 0.98);
        if (a < 0.005) discard;
        float vein = exp(-abs(q.x) * 42.0) * bladeCore;
        vec3 col = mix(uPrimary, uInlay, clamp(bladeCore * 0.65 + guard * 0.5, 0.0, 1.0));
        col = mix(col, uHotCore, clamp(vein + star * 0.7 + uBeat * 0.3 + uCompress * 0.35, 0.0, 0.98));
        gl_FragColor = vec4((1.0 - exp(-col * 1.75)) * (1.7 + uBeat * 0.6), a);
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-ult-blade';
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}

/** 大招：六芒法陣頂點升起的細長黃金光柱（6 道，1 draw call） */
export function buildUltPillarsMesh(u: SharedChargeUniforms, count = 6): Mesh {
  const geo = makeSeededInstanced(new PlaneGeometry(1, 1, 1, 8), count, 82991);
  const mat = new ShaderMaterial({
    uniforms: { ...u },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime, uProgress, uCompress, uRadius;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vUv = uv;
        float idx = floor(aSeed.x * 6.0);
        float ang = idx * 1.0471975 + uTime * 0.45;
        float r = uRadius * 0.78 * (1.0 - uCompress * 0.25);
        float h = (2.6 + uProgress * 3.8) * smoothstep(0.15, 0.65, uProgress);
        vec3 base = vec3(cos(ang) * r, uv.y * h, sin(ang) * r);
        vec4 mv = modelViewMatrix * vec4(base, 1.0);
        float w = (0.14 + uCompress * 0.08) * (1.0 - uv.y * 0.65);
        mv.x += (uv.x - 0.5) * w * 2.0 * length(modelViewMatrix[0].xyz);
        vFade = smoothstep(0.15, 0.45, uProgress) * (1.0 - uv.y) * smoothstep(0.0, 0.08, uv.y);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uAlpha, uBeat;
      uniform vec3 uPrimary, uInlay, uHotCore;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        float across = abs(vUv.x * 2.0 - 1.0);
        float core = exp(-across * across * 16.0);
        float halo = exp(-across * across * 3.2);
        float a = (core * 0.82 + halo * 0.34) * vFade * uAlpha;
        if (a < 0.004) discard;
        vec3 col = mix(uPrimary, mix(uInlay, uHotCore, core * 0.75 + uBeat * 0.25), 0.55);
        gl_FragColor = vec4((1.0 - exp(-col * 1.6)) * 1.65, a);
      }
    `,
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, forceSinglePass: true, toneMapped: false,
  });
  const m = new Mesh(geo, mat);
  m.name = 'charge-ult-pillars';
  m.frustumCulled = false;
  m.renderOrder = 4;
  return m;
}
