// 處理 KayKit Rogue_Hooded.glb 成為主角（紅＋金）與對手（紫藍＋銀）兩個遊戲用 GLB：
//  1. 刪走非必要動畫，只保留 22 段戰鬥／移動動畫
//  2. 移除匕首、弓、箭筒等武器節點
//  3. 用 sharp 將 rogue_texture.png 改色並縮放至 256×256（保留像素清晰感）
//  4. dedup / resample / prune + meshopt 壓縮，輸出至 public/assets/models/
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getBounds, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC_GLB = join(ROOT, 'assets-src', 'kaykit', 'Rogue_Hooded.glb');
const SRC_TEX = join(ROOT, 'assets-src', 'kaykit', 'rogue_texture.png');
const OUT_DIR = join(ROOT, 'public', 'assets', 'models');

const KEEP_ANIMS = new Set([
  'Idle', 'Running_A', 'Running_Strafe_Left', 'Running_Strafe_Right', 'Walking_Backwards',
  'Jump_Start', 'Jump_Idle', 'Jump_Land',
  'Dodge_Forward', 'Dodge_Backward', 'Dodge_Left', 'Dodge_Right',
  'Spellcast_Raise', 'Spellcast_Long', 'Spellcast_Shoot', 'Spellcasting',
  'Block', 'Blocking', 'Hit_A', 'Hit_B', 'Death_A', 'Cheer',
]);

const WEAPON_RE = /(dagger|knife|bow|crossbow|arrow|quiver|sword|blade|axe|staff|wand|shield|weapon|mug|throw)/i;

/** 依像素位置與色相將 rogue_texture.png 改色（主角紅＋金／對手紫藍＋銀） */
async function recolorTexture(texBuf, variant) {
  const { data, info } = await sharp(texBuf)
    .resize(256, 256, { kernel: sharp.kernel.nearest })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const out = Buffer.from(data);
  for (let i = 0; i < out.length; i += 4) {
    const r = out[i] / 255;
    const g = out[i + 1] / 255;
    const b = out[i + 2] / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const sat = max > 1e-4 ? (max - min) / max : 0;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const isGreen = g > r * 1.15 && g > b * 1.05 && sat > 0.25;
    const isNeutralTrim = sat < 0.14 && lum > 0.22 && lum < 0.88;

    let nr = r;
    let ng = g;
    let nb = b;
    if (variant === 'player') {
      if (isGreen) {
        // 綠袍／兜帽 → 深紅至緋紅（配合設定圖紅袍法師）
        nr = Math.min(1, 0.22 + lum * 1.25);
        ng = lum * 0.24;
        nb = lum * 0.22;
      } else if (isNeutralTrim) {
        // 灰銀飾邊／扣環 → 暖金色
        nr = Math.min(1, lum * 1.28);
        ng = Math.min(1, lum * 1.02);
        nb = lum * 0.42;
      }
    } else {
      if (isGreen) {
        // 綠袍／兜帽 → 紫藍（配合設定圖對手）
        nr = Math.min(1, 0.18 + lum * 0.58);
        ng = Math.min(1, 0.14 + lum * 0.48);
        nb = Math.min(1, 0.34 + lum * 1.18);
      } else if (isNeutralTrim) {
        // 飾邊 → 冷銀白
        nr = Math.min(1, lum * 1.05);
        ng = Math.min(1, lum * 1.08);
        nb = Math.min(1, lum * 1.2);
      } else if (sat > 0.2 && r > b * 1.2) {
        // 啡色皮革轉為暗藍灰皮，讓整體更統一
        nr = lum * 0.62;
        ng = lum * 0.64;
        nb = Math.min(1, lum * 0.88);
      }
    }
    out[i] = Math.round(Math.max(0, Math.min(1, nr)) * 255);
    out[i + 1] = Math.round(Math.max(0, Math.min(1, ng)) * 255);
    out[i + 2] = Math.round(Math.max(0, Math.min(1, nb)) * 255);
  }
  return sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

async function buildVariant(io, texBuf, variant, outName, inspect) {
  const doc = await io.read(SRC_GLB);
  const root = doc.getRoot();
  if (inspect) {
    const meshes = root.listNodes().filter((n) => n.getMesh()).map((n) => n.getName());
    const bones = root.listNodes().filter((n) => !n.getMesh()).map((n) => n.getName());
    const bounds = getBounds(root.listScenes()[0]);
    console.log('Mesh nodes:', meshes.join(', '));
    console.log('Non-mesh nodes (sample):', bones.slice(0, 35).join(', '));
    console.log('Bounds min/max:', bounds.min.map((v) => v.toFixed(3)), bounds.max.map((v) => v.toFixed(3)));
  }

  let removedWeapons = 0;
  for (const node of root.listNodes()) {
    if (node.getMesh() && WEAPON_RE.test(node.getName())) {
      node.dispose();
      removedWeapons++;
    }
  }
  const kept = [];
  for (const anim of root.listAnimations()) {
    if (KEEP_ANIMS.has(anim.getName())) kept.push(anim.getName());
    else anim.dispose();
  }
  const png = await recolorTexture(texBuf, variant);
  for (const tex of root.listTextures()) {
    tex.setImage(new Uint8Array(png)).setMimeType('image/png').setName(`${variant}_tex`);
  }
  await doc.transform(dedup(), resample(), prune(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const glb = await io.writeBinary(doc);
  const dst = join(OUT_DIR, outName);
  await writeFile(dst, glb);
  console.log(`${outName}: ${(glb.length / 1024).toFixed(1)} KB | anims ${kept.length}/${KEEP_ANIMS.size} | weapons removed ${removedWeapons}`);
}

await MeshoptEncoder.ready;
await mkdir(OUT_DIR, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const srcSize = (await stat(SRC_GLB)).size;
console.log(`Source Rogue_Hooded.glb: ${(srcSize / 1024).toFixed(1)} KB`);
const texBuf = await readFile(SRC_TEX);
await buildVariant(io, texBuf, 'player', 'mage_player.glb', true);
await buildVariant(io, texBuf, 'opponent', 'mage_opponent.glb', false);
