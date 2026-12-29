// Raw CAD-style GLB in, web-ready GLB out.
//
// One rule shapes this script: comment pins are stored as (mesh name, mesh-local position).
// A pin placed on the original must land on the same spot of the optimised file, so we never
// flatten, join or rename nodes, and we never quantise POSITION (glTF quantisation rescales the
// mesh's local space). The script fails if any mesh's name or transform changed.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, quantize, reorder, resample, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { statSync } from 'node:fs';

const [input = '../../models/car-concept.original.glb', output = '../../models/car-concept.optimised.glb'] =
  process.argv.slice(2);

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });

const stats = (doc) => {
  let triangles = 0;
  for (const node of doc.getRoot().listNodes())
    for (const prim of node.getMesh()?.listPrimitives() ?? [])
      triangles += (prim.getIndices() ?? prim.getAttribute('POSITION')).getCount() / 3;
  return { triangles: Math.round(triangles), nodes: doc.getRoot().listNodes().length };
};
const frames = (doc) =>
  Object.fromEntries(
    doc.getRoot().listNodes().filter((n) => n.getMesh())
      .map((n) => [n.getName(), n.getWorldMatrix().map((x) => x.toFixed(5)).join()]),
  );

const doc = await io.read(input);
// Unnamed nodes cannot anchor a pin across revisions, so name them after their parent.
for (const node of doc.getRoot().listNodes())
  if (!node.getName()) node.setName(`${node.getParentNode()?.getName() ?? 'Root'}_Part`);

const before = stats(doc);
const framesBefore = frames(doc);

await doc.transform(
  dedup(),
  resample(),
  weld(),
  simplify({ simplifier: MeshoptSimplifier, ratio: 0.35, error: 0.0001, lockBorder: true }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 82 }),
  reorder({ encoder: MeshoptEncoder }),
  quantize({ pattern: /^(NORMAL|TANGENT|TEXCOORD_\d+)$/ }),
);
doc.createExtension(EXTMeshoptCompression)
  .setRequired(true)
  .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });

const framesAfter = frames(doc);
const moved = Object.keys(framesBefore).filter((name) => framesBefore[name] !== framesAfter[name]);
if (moved.length) throw new Error(`Pin anchors would break, these meshes changed frame: ${moved.join(', ')}`);

await io.write(output, doc);
const mb = (file) => `${(statSync(file).size / 1e6).toFixed(2)} MB`;
console.table({ before: { size: mb(input), ...before }, after: { size: mb(output), ...stats(doc) } });
