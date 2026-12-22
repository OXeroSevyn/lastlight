// Gives scanned plants back their outlines. Their pictures arrive as JPG, which has no transparency,
// so without this step the empty space around every leaf is drawn as a solid dark card.
import sharp from 'sharp';

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const raw = (img, n) => sharp(img).removeAlpha().resize(n, n).raw().toBuffer();
const blur = async (plane, n, sigma) => sharp(plane, { raw: { width: n, height: n, channels: 1 } }).blur(sigma).toColourspace('b-w').raw().toBuffer();

/** Grass was photographed on black; ferns are told apart by the shape in their normal map. */
export async function outline(id, color, normal, n) {
  const c = await raw(color, n), out = Buffer.alloc(n * n);
  if (id.startsWith('grass')) {
    for (let i = 0; i < n * n; i++) out[i] = smooth(12, 40, Math.max(c[i * 3], c[i * 3 + 1], c[i * 3 + 2])) * 255;
    return out;
  }
  const m = await raw(normal, n), bumps = Buffer.alloc(n * n);
  for (let i = 0; i < n * n; i++) bumps[i] = Math.min(255, Math.hypot(m[i * 3] - 128, m[i * 3 + 1] - 128) * 4);
  const soft = await blur(bumps, n, 1.6);
  for (let i = 0; i < n * n; i++) out[i] = smooth(62, 104, soft[i]) * 255;
  return out;
}

/** The picture with its outline, and leaf colour carried outward so that small copies get no dark fringe. */
export async function cutout(id, color, normal) {
  const n = (await sharp(color).metadata()).width, c = await raw(color, n), a = await outline(id, color, normal, n), rgba = Buffer.alloc(n * n * 4);
  const fill = Array.from({ length: n * n }, () => null);
  for (const sigma of [2, 6, 20, 60]) {
    const w = await blur(a, n, sigma), ch = [];
    for (let k = 0; k < 3; k++) { const p = Buffer.alloc(n * n); for (let i = 0; i < n * n; i++) p[i] = (c[i * 3 + k] * a[i]) / 255; ch.push(await blur(p, n, sigma)); }
    for (let i = 0; i < n * n; i++) if (!fill[i] && w[i] > 24) fill[i] = ch.map((p) => Math.min(255, (p[i] * 255) / w[i]));
  }
  for (let i = 0; i < n * n; i++) {
    const t = a[i] / 255, f = fill[i] ?? [70, 80, 40];
    for (let k = 0; k < 3; k++) rgba[i * 4 + k] = c[i * 3 + k] * t + f[k] * (1 - t);
    rgba[i * 4 + 3] = a[i];
  }
  return sharp(rgba, { raw: { width: n, height: n, channels: 4 } }).webp({ quality: 78, alphaQuality: 90 }).toBuffer();
}

export const PLANTS = ['fern_02', 'grass_medium_02'];
/** A step for gltf-transform. */
export const cutPlants = (id) => async (doc) => {
  for (const m of doc.getRoot().listMaterials()) {
    const color = m.getBaseColorTexture(), normal = m.getNormalTexture();
    if (!color || !normal || (await sharp(color.getImage()).metadata()).hasAlpha) continue;
    color.setImage(await cutout(id, color.getImage(), normal.getImage())).setMimeType('image/webp');
    m.setAlphaMode('MASK').setAlphaCutoff(0.4);
  }
};

/**
 * The trunk pictures are laid out for one scanned tree: bark, roots and forest floor side by side.
 * This takes the clean strip of bark and makes it repeat without a seam.
 */
export async function barkTile(img, isColor) {
  const from = await sharp(img).metadata(), k = from.width / 1024, box = { left: Math.round(30 * k), top: Math.round(592 * k), width: Math.round(290 * k), height: Math.round(412 * k) };
  const w = 320, h = 480, lap = 72, fw = w + lap, fh = h + lap;
  const src = await sharp(img).removeAlpha().extract(box).resize(fw, fh, { fit: 'fill' }).raw().toBuffer(), flat = new Float32Array(src);
  if (isColor) {
    // Broad light and dark bands would show up as a pattern once repeated
    const broad = await sharp(src, { raw: { width: fw, height: fh, channels: 3 } }).blur(30).raw().toBuffer(), mean = [0, 0, 0];
    for (let i = 0; i < broad.length; i++) mean[i % 3] += broad[i] / (fw * fh);
    for (let i = 0; i < src.length; i++) flat[i] = src[i] * (mean[i % 3] / Math.max(8, broad[i]));
  }
  const at = (x, y, c) => flat[(y * fw + x) * 3 + c], out = Buffer.alloc(w * h * 3);
  const across = (x, y, c) => { const t = smooth(0, lap, x); return x < lap ? at(x + w, y, c) * (1 - t) + at(x, y, c) * t : at(x, y, c); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    const t = smooth(0, lap, y), v = y < lap ? across(x, y + h, c) * (1 - t) + across(x, y, c) * t : across(x, y, c);
    out[(y * w + x) * 3 + c] = Math.max(0, Math.min(255, v));
  }
  return sharp(out, { raw: { width: w, height: h, channels: 3 } }).resize(512, 768).png().toBuffer();
}
