// 讀取 Radiance .hdr（RGBE，含新式 RLE 掃描線）成 Float32Array RGB。
// 只供離線烘焙工具使用。

/**
 * @param {Buffer} buf
 * @returns {{ width: number, height: number, data: Float32Array }}
 */
export function decodeRGBE(buf) {
  let pos = 0;
  const readLine = () => {
    let s = '';
    while (pos < buf.length && buf[pos] !== 0x0a) s += String.fromCharCode(buf[pos++]);
    pos++;
    return s;
  };
  const magic = readLine();
  if (!magic.startsWith('#?')) throw new Error('不是 Radiance HDR 檔');
  // 標頭直到空行
  for (;;) {
    const line = readLine();
    if (line === '') break;
    if (line.startsWith('FORMAT=') && line !== 'FORMAT=32-bit_rle_rgbe') throw new Error(`不支援的格式 ${line}`);
  }
  const dims = readLine().match(/-Y (\d+) \+X (\d+)/);
  if (!dims) throw new Error('不支援的影像方向');
  const height = Number(dims[1]);
  const width = Number(dims[2]);
  const data = new Float32Array(width * height * 3);
  const scan = new Uint8Array(width * 4);

  for (let y = 0; y < height; y++) {
    const isRle = buf[pos] === 2 && buf[pos + 1] === 2 && ((buf[pos + 2] << 8) | buf[pos + 3]) === width && width >= 8 && width < 32768;
    if (isRle) {
      pos += 4;
      // 四個通道分開做 RLE
      for (let c = 0; c < 4; c++) {
        let x = 0;
        while (x < width) {
          let count = buf[pos++];
          if (count > 128) {
            count -= 128;
            const v = buf[pos++];
            for (let i = 0; i < count; i++) scan[(x++) * 4 + c] = v;
          } else {
            for (let i = 0; i < count; i++) scan[(x++) * 4 + c] = buf[pos++];
          }
        }
      }
    } else {
      for (let x = 0; x < width; x++) {
        scan[x * 4] = buf[pos++];
        scan[x * 4 + 1] = buf[pos++];
        scan[x * 4 + 2] = buf[pos++];
        scan[x * 4 + 3] = buf[pos++];
      }
    }
    for (let x = 0; x < width; x++) {
      const e = scan[x * 4 + 3];
      const o = (y * width + x) * 3;
      if (e === 0) {
        data[o] = data[o + 1] = data[o + 2] = 0;
      } else {
        const f = Math.pow(2, e - 136); // 2^(e-128) / 256
        data[o] = (scan[x * 4] + 0.5) * f;
        data[o + 1] = (scan[x * 4 + 1] + 0.5) * f;
        data[o + 2] = (scan[x * 4 + 2] + 0.5) * f;
      }
    }
  }
  return { width, height, data };
}
