import { OrbitControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CanvasTexture, Matrix3, PMREMGenerator, type PerspectiveCamera, Raycaster, SRGBColorSpace, type Sprite, Vector2, Vector3,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { OrbitControls as Controls } from 'three-stdlib';
import type { Pin } from '../api';
import { useText } from '../i18n';
import { NO_CUT, anchorOf, loadModel, type PartModel, type Variant } from './loadModel';

export interface PlacedPin { id: string; label: string; pin: Pin }
interface Props {
  partId: string; revision: string; pins: PlacedPin[]; draft: Pin | null; selectedId: string | null;
  onPick: (pin: Pin) => void; onSelect: (id: string) => void;
}
interface Measurement { fps: number; medianMs: number; p95Ms: number; calls: number; triangles: number; gpu: string }

/**
 * Memoised, and fed only pins and callbacks, so live updates elsewhere on the page never reach the 3D scene.
 * frameloop="demand" draws a frame only when something in the scene changed. Standing still costs no GPU time.
 */
export default memo(function PartViewer({ partId, revision, pins, draft, selectedId, onPick, onSelect }: Props) {
  const { t, number } = useText();
  const [model, setModel] = useState<PartModel | null>(null);
  const [progress, setProgress] = useState(0);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [explode, setExplode] = useState(0);
  const [section, setSection] = useState(0);
  const [fit, setFit] = useState(0);
  const [measuring, setMeasuring] = useState(false);
  const [measured, setMeasured] = useState<Measurement | null>(null);
  // Add ?model=original to the address to compare with the file before optimisation.
  const variant: Variant = new URLSearchParams(location.search).get('model') === 'original' ? 'original' : 'optimised';

  useEffect(() => {
    let current = true;
    setFailed(false);
    loadModel(partId, revision, variant, (p) => current && setProgress(p))
      .then((m) => current && setModel(m), () => current && setFailed(true));
    return () => { current = false; };
  }, [partId, revision, variant, attempt]);
  const onMeasured = useCallback((m: Measurement) => { setMeasured(m); setMeasuring(false); }, []);

  if (failed) return <div className="viewer"><p className="error">{t('modelFailed')}</p><button type="button" onClick={() => setAttempt((n) => n + 1)}>{t('retry')}</button></div>;
  if (!model) return <div className="viewer"><p>{t('loading')} {Math.round(progress * 100)}%</p><progress value={progress} /></div>;
  const { stats } = model;
  return (
    <div className="viewer-box">
      <div className="viewer">
        <Canvas frameloop="demand" dpr={[1, 1.5]} camera={{ fov: 40 }}
          onCreated={({ gl }) => { gl.localClippingEnabled = true; }}>
          <Lighting />
          <Model model={model} explode={explode} section={section} />
          <Pins model={model} pins={pins} draft={draft} selectedId={selectedId} />
          <Picker model={model} revision={revision} onPick={onPick} onSelect={onSelect} />
          <CameraRig model={model} fit={fit} target={pins.find((p) => p.id === selectedId)?.pin ?? null} />
          {measuring && <Benchmark model={model} onDone={onMeasured} />}
        </Canvas>
      </div>
      <div className="row toolbar">
        <button type="button" onClick={() => setFit((n) => n + 1)}>{t('fit')}</button>
        <label>{t('explode')}<input type="range" min={0} max={1} step={0.01} value={explode} onChange={(e) => setExplode(e.target.valueAsNumber)} /></label>
        <label>{t('section')}<input type="range" min={0} max={1} step={0.01} value={section} onChange={(e) => setSection(e.target.valueAsNumber)} /></label>
        <button type="button" disabled={measuring} onClick={() => setMeasuring(true)}>{t(measuring ? 'measuring' : 'measure')}</button>
      </div>
      <p className="muted stats" data-testid="stats">
        {(stats.bytes / 1e6).toFixed(1)} MB · {number(stats.triangles)} triangles · download {Math.round(stats.downloadMs)} ms · prepare {Math.round(stats.prepareMs)} ms
        {measured && ` · ${measured.fps.toFixed(0)} fps (median ${measured.medianMs.toFixed(1)} ms, p95 ${measured.p95Ms.toFixed(1)} ms) · ${measured.calls} draw calls · ${measured.gpu}`}
      </p>
    </div>
  );
});

function Lighting() {
  const { gl, scene, invalidate } = useThree();
  useEffect(() => {
    const generator = new PMREMGenerator(gl);
    const target = generator.fromScene(new RoomEnvironment(), 0.04); // built in code, so no image is fetched
    scene.environment = target.texture;
    invalidate();
    return () => { scene.environment = null; target.dispose(); generator.dispose(); };
  }, [gl, scene, invalidate]);
  return <directionalLight position={[3, 5, 4]} intensity={1.2} />;
}

function Model({ model, explode, section }: { model: PartModel; explode: number; section: number }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    for (const { object, rest, direction } of model.assemblies) object.position.copy(rest).addScaledVector(direction, explode * 1.2);
    model.cut.constant = section === 0 ? NO_CUT : model.center.x + model.radius * (1 - section) * 0.75;
    model.scene.updateMatrixWorld(true);
    invalidate();
  }, [model, explode, section, invalidate]);
  return <primitive object={model.scene} dispose={null} />;
}

/* ---- Pins ---- */
const world = new Vector3();
const lifted = new Vector3();
const normalMatrix = new Matrix3();

/** Mesh-local to world. Because the mesh carries the pin, it follows any exploded or moved assembly. */
function pinToWorld(model: PartModel, pin: Pin, position: Vector3, normal: Vector3): boolean {
  const anchor = model.anchors.get(pin.meshId);
  if (!anchor) return false;
  anchor.updateWorldMatrix(true, false);
  position.fromArray(pin.position).applyMatrix4(anchor.matrixWorld);
  normal.fromArray(pin.normal).applyMatrix3(normalMatrix.getNormalMatrix(anchor.matrixWorld)).normalize();
  return true;
}

function badge(label: string, colour: string) {
  const canvas = Object.assign(document.createElement('canvas'), { width: 64, height: 64 });
  const c = canvas.getContext('2d')!;
  c.beginPath(); c.arc(32, 32, 28, 0, Math.PI * 2);
  c.fillStyle = colour; c.fill(); c.lineWidth = 5; c.strokeStyle = '#fff'; c.stroke();
  c.fillStyle = '#fff'; c.font = 'bold 30px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(label, 32, 34);
  return Object.assign(new CanvasTexture(canvas), { colorSpace: SRGBColorSpace });
}

function PinSprite({ model, pin, label, colour, id }: { model: PartModel; pin: Pin; label: string; colour: string; id?: string }) {
  const sprite = useRef<Sprite>(null);
  const texture = useMemo(() => badge(label, colour), [label, colour]);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => { invalidate(); return () => { texture.dispose(); invalidate(); }; }, [texture, pin, invalidate]);
  useFrame(({ camera, size }) => {
    if (!sprite.current) return;
    sprite.current.visible = pinToWorld(model, pin, world, lifted);
    sprite.current.position.copy(world).addScaledVector(lifted, model.radius * 0.004);
    // A constant 26 pixels on screen, near or far.
    const perPixel = (2 * Math.tan(((camera as PerspectiveCamera).fov * Math.PI) / 360) * camera.position.distanceTo(world)) / size.height;
    sprite.current.scale.setScalar(perPixel * 26);
  });
  return (
    <sprite ref={sprite} renderOrder={10} userData={{ pinId: id }}>
      <spriteMaterial map={texture} depthTest={false} transparent toneMapped={false} />
    </sprite>
  );
}

function Pins({ model, pins, draft, selectedId }: { model: PartModel; pins: PlacedPin[]; draft: Pin | null; selectedId: string | null }) {
  return (
    <group name="pins">
      {pins.map((p) => <PinSprite key={p.id} id={p.id} model={model} pin={p.pin} label={p.label} colour={p.id === selectedId ? '#c2410c' : '#1d4ed8'} />)}
      {draft && <PinSprite model={model} pin={draft} label="+" colour="#15803d" />}
    </group>
  );
}

/**
 * Casts one ray per click. React Three Fiber's own pointer handlers would cast one on every mouse move,
 * against every triangle, which is what makes large models feel slow.
 */
function Picker({ model, revision, onPick, onSelect }: { model: PartModel; revision: string; onPick: (pin: Pin) => void; onSelect: (id: string) => void }) {
  const { gl, camera, scene } = useThree();
  useEffect(() => {
    const canvas = gl.domElement;
    const down = new Vector2();
    const ray = new Raycaster();
    const onDown = (e: PointerEvent) => down.set(e.clientX, e.clientY);
    const onUp = (e: PointerEvent) => {
      if (e.button !== 0 || down.distanceTo(new Vector2(e.clientX, e.clientY)) > 4) return; // that was a drag
      const rect = canvas.getBoundingClientRect();
      ray.setFromCamera(new Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2), camera);
      const pin = ray.intersectObjects(scene.getObjectByName('pins')?.children ?? []).find((h) => h.object.userData.pinId);
      if (pin) { onSelect(pin.object.userData.pinId as string); return; }
      const hit = ray.intersectObject(model.scene).find((h) => model.cut.distanceToPoint(h.point) >= 0); // not the part cut away
      const anchor = hit && anchorOf(hit.object);
      if (!hit?.face || !anchor) return;
      onPick({
        meshId: anchor.userData.meshId as string, modelRevision: revision,
        position: anchor.worldToLocal(hit.point.clone()).toArray(), normal: hit.face.normal.toArray(),
      });
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    return () => { canvas.removeEventListener('pointerdown', onDown); canvas.removeEventListener('pointerup', onUp); };
  }, [gl, camera, scene, model, revision, onPick, onSelect]);
  return null;
}

/** Orbit controls, plus a short glide to the whole part or to the selected pin. */
function CameraRig({ model, fit, target }: { model: PartModel; fit: number; target: Pin | null }) {
  const controls = useRef<Controls>(null);
  const goal = useRef<{ position: Vector3; look: Vector3 } | null>(null);
  const { camera, size, invalidate } = useThree();
  const started = useRef(false);

  useEffect(() => {
    const view = camera as PerspectiveCamera;
    const halfHeight = (view.fov * Math.PI) / 360;
    const half = Math.min(halfHeight, Math.atan(Math.tan(halfHeight) * (size.width / size.height)));
    const distance = (model.radius / Math.sin(half)) * 0.65;
    view.near = model.radius / 100; view.far = model.radius * 50; view.updateProjectionMatrix();
    const position = model.center.clone().add(new Vector3(0.75, 0.45, 1).normalize().multiplyScalar(distance));
    if (started.current) goal.current = { position, look: model.center.clone() };
    else { camera.position.copy(position); controls.current?.target.copy(model.center); controls.current?.update(); started.current = true; }
    invalidate();
    // The view is fitted on load and on request. Resizing the window must not move the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, fit]);

  useEffect(() => {
    const look = new Vector3();
    const normal = new Vector3();
    if (!target || !pinToWorld(model, target, look, normal)) return;
    goal.current = { look, position: look.clone().addScaledVector(normal.add(new Vector3(0, 0.35, 0)).normalize(), model.radius * 0.9) };
    invalidate();
  }, [target, model, invalidate]);

  useFrame((_, delta) => {
    if (!goal.current || !controls.current) return;
    const step = 1 - Math.exp(-8 * Math.min(delta, 0.1));
    camera.position.lerp(goal.current.position, step);
    controls.current.target.lerp(goal.current.look, step);
    controls.current.update();
    if (camera.position.distanceTo(goal.current.position) < model.radius * 0.002) goal.current = null;
    invalidate();
  });
  return <OrbitControls ref={controls} makeDefault enableDamping={false} onStart={() => { goal.current = null; }} />;
}

/** Turns the part once around in 120 frames and reports real frame times on this machine. */
function Benchmark({ model, onDone }: { model: PartModel; onDone: (m: Measurement) => void }) {
  const { gl, camera, invalidate } = useThree();
  const run = useRef({ times: [] as number[], last: 0, start: camera.position.clone() });
  useFrame(() => {
    const { times, start } = run.current;
    const now = performance.now();
    if (run.current.last) times.push(now - run.current.last);
    run.current.last = now;
    if (times.length < 120) {
      camera.position.copy(start).sub(model.center).applyAxisAngle(camera.up, (times.length / 120) * Math.PI * 2).add(model.center);
      camera.lookAt(model.center);
      invalidate();
      return;
    }
    camera.position.copy(start); camera.lookAt(model.center); invalidate();
    const sorted = times.slice(5).sort((a, b) => a - b); // the first frames include start-up work
    const debug = gl.getContext().getExtension('WEBGL_debug_renderer_info');
    onDone({
      fps: 1000 / (sorted.reduce((a, b) => a + b, 0) / sorted.length), medianMs: sorted[Math.floor(sorted.length / 2)]!, p95Ms: sorted[Math.floor(sorted.length * 0.95)]!,
      calls: gl.info.render.calls, triangles: gl.info.render.triangles,
      gpu: debug ? String(gl.getContext().getParameter(debug.UNMASKED_RENDERER_WEBGL)) : 'unknown GPU',
    });
  });
  return null;
}
