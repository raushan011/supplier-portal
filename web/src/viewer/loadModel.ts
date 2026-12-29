import { Box3, type Group, Mesh, type MeshPhysicalMaterial, type Object3D, Plane, Vector3 } from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { request, session } from '../api';

export type Variant = 'optimised' | 'original';
export interface PartModel {
  scene: Group; center: Vector3; radius: number;
  /** Named mesh nodes that pins can refer to. */
  anchors: Map<string, Object3D>;
  /** Assemblies that move apart, with their rest position and direction in the parent's space. */
  assemblies: { object: Object3D; rest: Vector3; direction: Vector3 }[];
  /** Shared by all model materials. Out of the way until the section view is on. */
  cut: Plane;
  stats: { bytes: number; triangles: number; downloadMs: number; prepareMs: number };
}
export const NO_CUT = 1e6;

const cache = new Map<string, Promise<PartModel>>();

/** Each signed-in user gets their own entry, so a shared browser tab cannot reuse someone else's model. */
export function loadModel(partId: string, revision: string, variant: Variant, onProgress: (fraction: number) => void) {
  const key = [session.get()?.user.id, partId, revision, variant].join('/');
  let model = cache.get(key);
  if (!model) {
    model = fetchModel(partId, variant, onProgress);
    model.catch(() => cache.delete(key));
    cache.set(key, model);
  }
  return model;
}

async function fetchModel(partId: string, variant: Variant, onProgress: (fraction: number) => void): Promise<PartModel> {
  const start = performance.now();
  const res = await request(`/parts/${partId}/model?variant=${variant}`);
  const total = Number(res.headers.get('Content-Length'));
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  for (const reader = res.body!.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    bytes += value.length;
    if (total) onProgress(bytes / total);
  }
  const downloaded = performance.now();
  const buffer = await new Blob(chunks).arrayBuffer();
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, '');
  const model = prepare(gltf);
  return { ...model, stats: { ...model.stats, bytes, downloadMs: downloaded - start, prepareMs: performance.now() - downloaded } };
}

function prepare(gltf: GLTF): PartModel {
  const { scene } = gltf;
  const nodes = (gltf.parser.json as { nodes: { name?: string }[] }).nodes;
  const anchors = new Map<string, Object3D>();
  const cut = new Plane(new Vector3(-1, 0, 0), NO_CUT);
  let triangles = 0;
  scene.updateMatrixWorld(true);
  scene.traverse((object) => {
    // three.js rewrites node names, so take them from the file. Unnamed nodes follow the same rule as optimise.mjs.
    const index = (gltf.parser.associations.get(object) as { nodes?: number } | undefined)?.nodes;
    if (index !== undefined) {
      const name = nodes[index]!.name ?? `${String(object.parent?.userData.meshId ?? 'Root')}_Part`;
      object.userData.meshId = name;
      anchors.set(name, object);
    }
    if (!(object instanceof Mesh)) return;
    triangles += (object.geometry.index ?? object.geometry.attributes.position).count / 3;
    for (const material of [object.material].flat() as MeshPhysicalMaterial[]) {
      material.clippingPlanes = [cut];
      // Real transmission draws the whole scene a second time. Plain transparency is enough here, and suits integrated graphics.
      if (material.transmission > 0) Object.assign(material, { transmission: 0, transparent: true, opacity: 0.35, depthWrite: false });
    }
  });

  const box = new Box3().setFromObject(scene);
  const center = box.getCenter(new Vector3());
  const radius = box.getSize(new Vector3()).length() / 2;
  // Go down to the level where the model splits into parts.
  let level: Object3D = scene;
  while (level.children.length === 1) level = level.children[0]!;
  const assemblies = level.children.map((object) => {
    const from = level.worldToLocal(center.clone());
    const to = level.worldToLocal(new Box3().setFromObject(object).getCenter(new Vector3()));
    return { object, rest: object.position.clone(), direction: to.sub(from) };
  });
  return { scene, center, radius, anchors, assemblies, cut, stats: { bytes: 0, triangles: Math.round(triangles), downloadMs: 0, prepareMs: 0 } };
}

/** Walks up from what the ray hit to the node that owns it: a node with several materials becomes several meshes. */
export function anchorOf(object: Object3D | null): Object3D | null {
  while (object && !object.userData.meshId) object = object.parent;
  return object;
}
