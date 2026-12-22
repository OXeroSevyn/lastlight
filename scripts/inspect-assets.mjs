import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { getBounds } from '@gltf-transform/functions';
import { readdirSync } from 'node:fs';
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
for (const f of readdirSync('public/assets/models')) {
  const d = await io.read('public/assets/models/' + f); const s = d.getRoot().listScenes()[0]; const b = getBounds(s);
  const sz = b.max.map((v, i) => (v - b.min[i]).toFixed(2)); console.log(f, 'size', sz.join('x'), 'min', b.min.map((v) => v.toFixed(2)).join(','));
  if (/grass|fern|rock_moss|crate|power|branches/.test(f)) for (const n of d.getRoot().listNodes()) { const m = n.getMesh(); if (!m) continue; const bb = getBounds(n); console.log('   ', n.getName(), Math.round(m.listPrimitives().reduce((a, p) => a + p.getIndices().getCount() / 3, 0)), bb.max.map((v, i) => (v - bb.min[i]).toFixed(2)).join('x'), m.listPrimitives()[0].getMaterial()?.getAlphaMode()); }
}
