/**
 * FaceGuard ML helpers — 100% client-side. Nothing here talks to a server:
 * webcam frames are processed in the browser by face-api.js (detection +
 * landmarks + recognition descriptor) and COCO-SSD (cell-phone detection),
 * both lazy-loaded via dynamic import so the models (~7 MB, self-hosted in
 * public/models/face-api) only download when FaceGuard is active.
 *
 * Key concepts:
 *  - Prominent face: the largest detected face box. Smaller/background faces
 *    (students walking behind in a lab hall) are ignored by design.
 *  - Descriptor: 128-number faceprint; Euclidean distance < MATCH_THRESHOLD
 *    means "same person" (face-api.js convention).
 *  - Head pose: simple landmark ratios (nose vs eye midpoint) — generous
 *    thresholds so normal screen use never triggers.
 *  - Liveness challenge: a typed 4-digit code (see generateTypedCode).
 *    Blink/head-movement challenges were removed — eye-aspect-ratio and
 *    head-yaw thresholds proved unreliable across glasses, lighting, and
 *    webcams, causing false failures for genuine students. Typing a random
 *    code while face-match checks run proves a live person is present with
 *    zero vision-model flakiness. Head pose is still monitored passively
 *    during monitoring (isFacingScreen).
 */

/** Random 4-digit typed-code challenge (leading digit non-zero). */
export function generateTypedCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

/** Attempts allowed per typed code before the challenge fails. */
export const TYPED_CODE_ATTEMPTS = 3;

export const FACE_MODEL_URL = '/models/face-api';
/** Cross-session genuine matches on cheap webcams commonly land at
 *  0.6–0.7 (lighting/pose drift), different people typically >0.75. */
export const MATCH_THRESHOLD = 0.65;

const VIRTUAL_CAM_RE = /(obs|virtual|manycam|snap\s*camera|vcam|fake|dummy|e2e|test)/i;

export function isVirtualCameraLabel(label: string): boolean {
  return VIRTUAL_CAM_RE.test(label || '');
}

export interface ProminentFace {
  descriptor: number[];
  box: { width: number; height: number; x: number; y: number };
  /** Nose x-offset relative to eye midpoint, normalized by eye distance. */
  yaw: number;
  /** Nose y-offset relative to eye midpoint (grows when looking down). */
  pitch: number;
  /** Rough openness of the eyes (higher = open). */
  eyeOpenRatio: number;
}

type FaceApiModule = any; // face-api.js surface used here (loaded dynamically)

let faceApiPromise: Promise<FaceApiModule> | null = null;
let detectErrorLogged = false;

/** Backend chosen by loadFaceModels ('webgl' probed OK, else 'cpu'). */
let selectedBackend: 'webgl' | 'cpu' = 'cpu';

export function getFaceBackend(): 'webgl' | 'cpu' {
  return selectedBackend;
}

export function loadFaceModels(): Promise<FaceApiModule> {
  if (!faceApiPromise) {
    const pending = (async () => {
      const faceapi = (await import('face-api.js')) as FaceApiModule;
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL),
        faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODEL_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_URL),
      ]);
      // Backend selection: prefer WebGL (GPU — 10–50× faster than CPU, no
      // main-thread saturation on slow processors), but PROBE the actual
      // FromPixels kernel first: tfjs 1.7's WebGL can initialize yet lack
      // kernels on modern/WebGL2-only or headless environments ("Kernel
      // 'FromPixels' not registered" — detection then returns null
      // forever, looking exactly like "no face"). On probe failure fall
      // back to CPU (slower, but works everywhere). Initialize face-api's
      // (tfjs 1.7) backend NOW, before COCO-SSD's tfjs 3.21 is imported
      // anywhere: tfjs shares a global backend registry across copies, and
      // early initialization pins face-api to its own backend instance
      // (importing 3.21 first cross-wires the engines and detection dies
      // with "c.toFloat is not a function").
      let backend: 'webgl' | 'cpu' = 'cpu';
      try {
        await faceapi.tf.setBackend('webgl');
        await faceapi.tf.ready();
        const probeCanvas = document.createElement('canvas');
        probeCanvas.width = 8;
        probeCanvas.height = 8;
        faceapi.tf.tidy(() => {
          faceapi.tf.browser.fromPixels(probeCanvas).mean().dataSync();
        });
        backend = 'webgl';
      } catch {
        try {
          await faceapi.tf.setBackend('cpu');
          await faceapi.tf.ready();
        } catch {
          // Detection itself logs the real error (see detectProminentFace).
        }
      }
      selectedBackend = backend;
      return faceapi;
    })();
    faceApiPromise = pending.catch((error) => {
      faceApiPromise = null;
      throw error;
    });
  }
  return faceApiPromise;
}

/** Allow the Retry button to start a fresh model load after a failed attempt. */
export function resetFaceModels(): void {
  faceApiPromise = null;
  phoneModelPromise = null;
  detectErrorLogged = false;
}

function avgPoint(points: { x: number; y: number }[]): { x: number; y: number } {
  const sum = points.reduce((a, p) => ({ x: a.x + p.x, y: a.y + p.y }), { x: 0, y: 0 });
  return { x: sum.x / points.length, y: sum.y / points.length };
}

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Detect all faces and return only the most prominent (largest) one. */
/**
 * Detect the prominent face, returning null on any failure. Errors are
 * logged ONCE (console) instead of being silently swallowed by callers'
 * `.catch(() => null)` — a tfjs/backend failure in production otherwise
 * looks exactly like "no face in frame" and loops forever with no clue.
 */
export async function detectProminentFaceWithStatus(
  video: HTMLVideoElement,
  faceapi: FaceApiModule
): Promise<{ face: ProminentFace | null; error?: string }> {
  try {
    return { face: await detectProminentFaceInner(video, faceapi) };
  } catch (err) {
    if (!detectErrorLogged) {
      detectErrorLogged = true;
      console.error('[FaceGuard] face detection failed (further detection errors suppressed):', err);
    }
    return { face: null, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function detectProminentFace(
  video: HTMLVideoElement,
  faceapi: FaceApiModule
): Promise<ProminentFace | null> {
  return (await detectProminentFaceWithStatus(video, faceapi)).face;
}

async function detectProminentFaceInner(
  video: HTMLVideoElement,
  faceapi: FaceApiModule
): Promise<ProminentFace | null> {
  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 });
  // Let queued UI events (keys, clicks, fullscreenchange) run before this
  // tick's synchronous inference burst — bounds input latency even on CPU.
  await yieldToUi();
  const detections = await faceapi
    .detectAllFaces(video, options)
    .withFaceLandmarks()
    .withFaceDescriptors();
  if (!detections || detections.length === 0) return null;

  let best: any = null;
  let bestArea = -1;
  for (const d of detections) {
    const area = d.detection.box.width * d.detection.box.height;
    if (area > bestArea) {
      bestArea = area;
      best = d;
    }
  }
  if (!best) return null;

  const pos = best.landmarks.positions as { x: number; y: number }[];
  const leftEye = pos.slice(36, 42);
  const rightEye = pos.slice(42, 48);
  const leftCenter = avgPoint(leftEye);
  const rightCenter = avgPoint(rightEye);
  const eyeMid = avgPoint([leftCenter, rightCenter]);
  const eyeDist = Math.max(1, dist(leftCenter, rightCenter));
  const nose = pos[30];

  const lidGap = (eye: { x: number; y: number }[]) =>
    Math.abs(avgPoint([eye[1], eye[2]]).y - avgPoint([eye[4], eye[5]]).y);
  const eyeWidth = (eye: { x: number; y: number }[]) => Math.max(1, dist(eye[0], eye[3]));
  const eyeOpenRatio =
    (lidGap(leftEye) / eyeWidth(leftEye) + lidGap(rightEye) / eyeWidth(rightEye)) / 2;

  return {
    descriptor: Array.from(best.descriptor as Float32Array),
    box: best.detection.box,
    yaw: (nose.x - eyeMid.x) / eyeDist,
    pitch: (nose.y - eyeMid.y) / eyeDist,
    eyeOpenRatio,
  };
}

export function euclideanDistance(a: number[], b: number[]): number {
  let sum = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/** Minimum distance from a candidate descriptor to any enrolled template. */
export function minDescriptorDistance(candidate: number[], templates: number[][]): number {
  let best = Infinity;
  for (const t of templates) {
    const d = euclideanDistance(candidate, t);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Macrotask yield: lets queued browser events (input, fullscreenchange,
 * renders) run between ML stages. Microtask awaits alone do NOT flush the
 * event queue, which is how a tick's inference burst starved input/Esc.
 */
export function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Generous facing check: normal screen use must never trip this. */
export function isFacingScreen(face: ProminentFace): boolean {
  return Math.abs(face.yaw) < 0.5 && face.pitch > -0.3 && face.pitch < 1.25;
}

// ---- Cell-phone detection (COCO-SSD, lazy) ----

let phoneModelPromise: Promise<any> | null = null;

export function loadPhoneModel(): Promise<any> {
  if (!phoneModelPromise) {
    const pending = (async () => {
      // Register a tfjs backend first: coco-ssd only declares tfjs-core/converter
      // as peers, and with NO backend installed its load fails inside the tfjs
      // engine ("t is not a function" from scopedRun). CPU backend is reliable
      // everywhere (including headless/no-GPU machines).
      await import('@tensorflow/tfjs-backend-cpu');
      const cocoSsd: any = await import('@tensorflow-models/coco-ssd');
      const load = cocoSsd.load ?? cocoSsd.default?.load;
      if (typeof load !== 'function') throw new Error('COCO-SSD load() not found');
      return load({ base: 'lite_mobilenet_v2' });
    })();
    phoneModelPromise = pending.catch((err) => {
      // COCO-SSD weights load from the TFHub CDN at runtime; if that fetch
      // fails (offline lab, CDN outage) phone detection is unavailable.
      // FaceGuard catches this and continues with face checks only — log
      // visibly so the degradation is diagnosable, never silent.
      console.warn('[FaceGuard] phone detection unavailable (model load failed):', err);
      phoneModelPromise = null;
      throw err;
    });
  }
  return phoneModelPromise;
}

/** True when a cell phone occupies a large, foreground portion of the frame. */
export async function detectCellPhone(video: HTMLVideoElement, model: any): Promise<boolean> {
  if (!model || video.videoWidth === 0) return false;
  const preds = await model.detect(video);
  const frameArea = video.videoWidth * video.videoHeight;
  return (preds as any[]).some(
    (p) => p.class === 'cell phone' && p.bbox[2] * p.bbox[3] > 0.05 * frameArea
  );
}
