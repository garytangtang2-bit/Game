import { BufferAttribute, BufferGeometry, type Object3D, SkinnedMesh } from 'three';
import {
  appendLayeredWrap, createRobeSink, getBoneModelPos, measureSkinnedBoundsInModel,
  SkinSpaceProjector,
} from './HeroRobeSkinMath';

/** 貼圖內布料色塊 UV（chRole=0 布料；實際深靛藍／深酒紅由頂點屬性 aCharZone 控制） */
const CLOTH_UV: readonly [number, number] = [0.047, 0.363];

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / Math.max(1e-5, e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * A7 主角長袍＋垂落布披肩（合併單一 SkinnedMesh，共用 Rogue_Body 材質，0 新 shader／0 額外 draw call）：
 * 1. 長袍三層前開衩設計（企定完全遮住靴身，最多微露鞋尖）：
 *    - 內層（aCharZone=0 深靛藍）：貼合腰身向下展開至鞋面以上約 3.5%，正中優雅開衩；
 *    - 外層（aCharZone=1 深酒紅）：正前較寬 V 形開衩露內層靛藍，前短後長呈自然褶浪；
 *    - 腰側疊褶片（aCharZone=1 深酒紅）：覆蓋腰臀至大腿中段，取代僵硬梯形盒感。
 * 2. 垂落布披肩（aCharZone=1 深酒紅短斗篷）：由領口柔和覆蓋膊頭至上臂一半，前胸微開 V 口露幼金領邊。
 * 3. 多骨蒙皮（hips + upperleg + lowerleg / chest + upperarm）配合 aSkirtFlex GPU 擺動防穿腿。
 */
export function addHeroRobeSkirt(model: Object3D): SkinnedMesh | null {
  let body: SkinnedMesh | null = null;
  const legs: SkinnedMesh[] = [];
  model.traverse((o) => {
    const sm = o as SkinnedMesh;
    if (!sm.isSkinnedMesh) return;
    if (!body && /body/i.test(sm.name)) body = sm;
    if (/leg/i.test(sm.name)) legs.push(sm);
  });
  if (!body) return null;
  const src: SkinnedMesh = body;
  const names = src.skeleton.bones.map((b) => b.name);
  const idxOf = (n: string): number => names.indexOf(n);
  const iH = idxOf('hips');
  const iCh = idxOf('chest');
  const iUL = idxOf('upperlegl');
  const iUR = idxOf('upperlegr');
  const iLL = idxOf('lowerlegl');
  const iLR = idxOf('lowerlegr');
  const iUAL = idxOf('upperarml');
  const iUAR = idxOf('upperarmr');
  if (iH < 0 || iUL < 0 || iUR < 0 || iCh < 0) return null;

  model.updateMatrixWorld(true);
  const bodyBB = measureSkinnedBoundsInModel(model, src);
  const bodyH = Math.max(0.1, bodyBB.max.y - bodyBB.min.y);
  const bodyRX = Math.max(0.12, (bodyBB.max.x - bodyBB.min.x) * 0.5);
  const bodyRZ = Math.max(0.11, (bodyBB.max.z - bodyBB.min.z) * 0.5);
  const centerZ = (bodyBB.min.z + bodyBB.max.z) * 0.5;

  // 量度拉長後雙腳實際鞋底高度，確保長袍下擺剛好遮住整隻靴身（離地僅留 ~3.5% 腿長）
  let soleY = bodyBB.min.y - bodyH * 1.1;
  for (const leg of legs) {
    const lb = measureSkinnedBoundsInModel(model, leg);
    if (Number.isFinite(lb.min.y)) soleY = Math.min(soleY, lb.min.y);
  }
  const waistY = bodyBB.min.y + bodyH * 0.14;
  const legDrop = Math.max(0.35, waistY - soleY);
  const baseRX = bodyRX * 0.78;
  const baseRZ = bodyRZ * 0.80;

  const proj = new SkinSpaceProjector(model, src);
  const sink = createRobeSink();

  // 共用長袍下擺多骨權重：腰部 100% hips，大腿與小腿隨深度平順接入同側腿骨防穿模
  const skirtWeights = (d: number, a: number): {
    indices: readonly [number, number, number, number];
    weights: readonly [number, number, number, number];
  } => {
    const s = Math.sin(a); // +1=左(+X)，-1=右(-X)
    const isLeft = s >= 0;
    const uBone = isLeft ? iUL : iUR;
    const lBone = isLeft ? (iLL >= 0 ? iLL : iUL) : (iLR >= 0 ? iLR : iUR);
    const sideMask = smoothstep(0.05, 0.55, Math.abs(s));
    const frontBias = 0.72 + 0.28 * Math.max(0, Math.cos(a));
    const wUpper = 0.44 * smoothstep(0.10, 0.72, d) * (0.32 + 0.68 * sideMask) * frontBias;
    const wLower = 0.30 * smoothstep(0.42, 1.0, d) * (0.28 + 0.72 * sideMask) * frontBias;
    const wHips = Math.max(0.15, 1.0 - wUpper - wLower);
    const sum = wHips + wUpper + wLower;
    return {
      indices: [iH, uBone, lBone, 0],
      weights: [wHips / sum, wUpper / sum, wLower / sum, 0],
    };
  };

  // 第 1 層：內層深靛藍前開衩長袍（長至離鞋底僅 3.5%，企定完全遮靴身）
  const innerDrop = legDrop * 0.965;
  appendLayeredWrap(sink, proj, {
    rows: 10, cols: 28, zone: 0, uv: CLOTH_UV, innerOffset: baseRX * 0.03,
    frontSlitHalfRad: (d) => 0.04 + 0.24 * smoothstep(0.08, 1.0, d),
    sample: (d, a) => {
      const flare = 1.0 + 0.54 * Math.pow(d, 0.92);
      const pleat = Math.cos(a * 7.0) * baseRX * 0.038 * d;
      const frontRoom = Math.max(0, Math.cos(a)) * baseRZ * 0.14 * d;
      const rx = baseRX * flare + pleat;
      const rz = baseRZ * flare + pleat + frontRoom;
      const y = waistY - d * innerDrop;
      const sw = skirtWeights(d, a);
      return { pos: [Math.sin(a) * rx, y, centerZ + Math.cos(a) * rz], ...sw, flex: 0.72 * Math.pow(d, 1.55) };
    },
  });

  // 第 2 層：外層深酒紅開衩前襟片（前 V 開衩更寬以顯露內層靛藍，前略短後長垂落）
  appendLayeredWrap(sink, proj, {
    rows: 9, cols: 26, zone: 1, uv: CLOTH_UV, innerOffset: baseRX * 0.028,
    frontSlitHalfRad: (d) => 0.16 + 0.36 * smoothstep(0.04, 1.0, d),
    sample: (d, a) => {
      const backFactor = 0.5 - 0.5 * Math.cos(a); // 0=前, 1=後
      const drop = legDrop * (0.89 + 0.065 * backFactor);
      const flare = 1.065 + 0.58 * Math.pow(d, 0.90);
      const pleat = Math.sin(a * 6.0) * baseRX * 0.046 * d;
      const waveY = Math.cos(a * 4.0) * legDrop * 0.018 * d;
      const rx = baseRX * flare + pleat;
      const rz = baseRZ * flare + pleat + Math.max(0, Math.cos(a)) * baseRZ * 0.16 * d;
      const y = waistY - d * drop + waveY;
      const sw = skirtWeights(d, a);
      return { pos: [Math.sin(a) * rx, y, centerZ + Math.cos(a) * rz], ...sw, flex: 0.88 * Math.pow(d, 1.55) };
    },
  });

  // 第 3 層：腰臀疊褶短覆片（中大腿長度，柔化腰帶至長袍下擺的過渡層次）
  const hipDrop = legDrop * 0.42;
  appendLayeredWrap(sink, proj, {
    rows: 5, cols: 22, zone: 1, uv: CLOTH_UV, innerOffset: baseRX * 0.025,
    frontSlitHalfRad: (d) => 0.34 + 0.32 * d,
    sample: (d, a) => {
      const flare = 1.12 + 0.36 * d;
      const scallop = -Math.cos(a * 4.0) * hipDrop * 0.09 * d;
      const rx = baseRX * flare;
      const rz = baseRZ * flare;
      const y = waistY - d * hipDrop + scallop;
      const sw = skirtWeights(d * 0.55, a);
      return { pos: [Math.sin(a) * rx, y, centerZ + Math.cos(a) * rz], ...sw, flex: 0.44 * d * d };
    },
  });

  // 第 4 部分：垂落布披肩（短斗篷，由領口柔和覆蓋膊頭到上臂一半，完全柔化四方肩線）
  const shL = iUAL >= 0 ? getBoneModelPos(model, src.skeleton.bones[iUAL]!) : null;
  const elBone = model.getObjectByName('lowerarml');
  const elL = elBone ? getBoneModelPos(model, elBone) : null;
  const collarY = bodyBB.max.y + bodyH * 0.02;
  const shoulderY = shL ? shL.y : bodyBB.max.y - bodyH * 0.14;
  const midArmY = shL && elL ? shoulderY + (elL.y - shoulderY) * 0.52 : bodyBB.min.y + bodyH * 0.34;
  const shawlDrop = Math.max(bodyH * 0.46, collarY - midArmY);
  const shRX = Math.max(bodyRX * 1.14, shL ? Math.abs(shL.x) * 1.34 : bodyRX * 1.14);
  const shRZ = bodyRZ * 1.06;

  appendLayeredWrap(sink, proj, {
    rows: 7, cols: 28, zone: 1, uv: CLOTH_UV, innerOffset: shRX * 0.032,
    frontSlitHalfRad: (d) => 0.22 + 0.34 * smoothstep(0.05, 1.0, d),
    sample: (d, a) => {
      const backFactor = 0.5 - 0.5 * Math.cos(a);
      // 頂部收貼領口，中段以圓潤弧線柔和包過三角肌，下擺自然垂墜並帶柔浪布褶
      const dome = 0.46 + 0.56 * Math.pow(Math.sin(d * Math.PI * 0.5), 0.72) + 0.08 * d;
      const wave = Math.cos(a * 8.0) * shRX * 0.026 * d;
      const hemScallop = (-0.11 * backFactor + Math.cos(a * 6.0) * 0.035) * shawlDrop * d;
      const rx = shRX * dome + wave;
      const rz = shRZ * (0.50 + 0.54 * Math.pow(Math.sin(d * Math.PI * 0.5), 0.76)) + wave;
      const y = collarY - Math.pow(d, 0.92) * shawlDrop + hemScallop;
      const s = Math.sin(a);
      const armBone = s >= 0 ? iUAL : iUAR;
      const armW = armBone >= 0 ? 0.36 * smoothstep(0.28, 1.0, d) * smoothstep(0.25, 0.85, Math.abs(s)) : 0;
      const indices: readonly [number, number, number, number] = [iCh, armBone >= 0 ? armBone : iCh, 0, 0];
      const weights: readonly [number, number, number, number] = [1 - armW, armW, 0, 0];
      return { pos: [Math.sin(a) * rx, y, centerZ + Math.cos(a) * rz], indices, weights, flex: 0.22 * d * d };
    },
  });

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(sink.pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(sink.uvs), 2));
  geo.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(sink.skinIdx), 4));
  geo.setAttribute('skinWeight', new BufferAttribute(new Float32Array(sink.skinW), 4));
  geo.setAttribute('aCharZone', new BufferAttribute(new Float32Array(sink.zones), 1));
  geo.setAttribute('aSkirtFlex', new BufferAttribute(new Float32Array(sink.flex), 1));
  geo.setIndex(sink.index);
  geo.computeVertexNormals();

  const skirt = new SkinnedMesh(geo, src.material);
  skirt.name = 'HeroRobeSkirt';
  skirt.castShadow = src.castShadow;
  skirt.receiveShadow = src.receiveShadow;
  skirt.frustumCulled = false;
  skirt.position.copy(src.position);
  skirt.quaternion.copy(src.quaternion);
  skirt.scale.copy(src.scale);
  src.parent?.add(skirt);
  skirt.bind(src.skeleton, src.bindMatrix);
  return skirt;
}
