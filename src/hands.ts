import { FaceDetector, FilesetResolver, HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { classifyGesture, GestureStabilizer, pinchGap, type Gesture } from './gestures';

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
/** A tiny face detector, only used to find your nose (for picking it). */
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

const CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

const GESTURE_DOT: Record<Gesture, string> = {
  none: '#cccccc',
  open: '#ffffff',
  point: '#ffab40',
  peace: '#7fd6ff',
  fist: '#c38bff',
  pinch: '#9fe8ff',
  three: '#9dffb0',
};

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * One Euro filter (Casiez et al.): smooths away jitter when the hand is still, but follows quickly
 * when it moves fast. minCutoff = smoothing at rest (Hz, lower = smoother), beta = speed response.
 */
class OneEuro {
  private x = NaN;
  private dx = 0;
  constructor(private readonly minCutoff: number, private readonly beta: number, private readonly dCutoff = 1) {}
  private static alpha(cutoff: number, dt: number) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }
  filter(v: number, dt: number) {
    if (Number.isNaN(this.x)) {
      this.x = v;
      return v;
    }
    const d = (v - this.x) / dt;
    this.dx += (d - this.dx) * OneEuro.alpha(this.dCutoff, dt);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += (v - this.x) * OneEuro.alpha(cutoff, dt);
    return this.x;
  }
  reset() {
    this.x = NaN;
    this.dx = 0;
  }
}

/** Jitter filter settings for the tracked hand. */
export const TRACKING = {
  // 3D joints (metres)
  jointMinCutoff: 1.6,
  jointBeta: 25,
  // Screen positions (0..1)
  screenMinCutoff: 1.2,
  screenBeta: 6,
  /** Camera picture size we ask for (bigger = more finger detail, a bit slower). */
  width: 1280,
  height: 720,
  /** How long to remember where your nose is while your hand covers your face (ms). */
  noseMemory: 4000,
};

/** Webcam + MediaPipe hand tracking. Runs entirely in the browser; no video leaves the device. */
export class HandTracker {
  ready = false;
  present = false;
  gesture: Gesture = 'none';
  /** Where the palm is, as 0..1 screen coordinates (already mirrored like a selfie). */
  readonly aim = { x: 0.5, y: 0.5 };
  /** Pinch point (between thumb and index tips) in the same screen coordinates, for drawing runes. */
  readonly pen = { x: 0.5, y: 0.5 };
  /** Hand position in the camera image (mirrored), 0..1, before calibration is applied. */
  readonly raw = { x: 0.5, y: 0.5 };
  /** Pinch point in the camera image (mirrored), 0..1 (for drawing runes with your own sensitivity). */
  readonly penRaw = { x: 0.5, y: 0.5 };
  /** Thumb-to-index gap ÷ palm length, right now (small = fingertips touching). */
  pinchGap = 1;
  /**
   * The 21 hand joints in metres as you'd see them yourself (x right, y up, z toward you),
   * relative to the wrist. Drives the 3D hand on screen.
   */
  readonly joints: [number, number, number][] = Array.from({ length: 21 }, () => [0, 0, 0]);
  /** Which hand is in front of the camera. */
  isLeft = false;
  /**
   * How big your hand looks to the camera (wrist to middle knuckle, share of the picture's height).
   * Bigger = closer to the camera = further from your eyes. Compare with `neutralSize`.
   */
  handSize = 0.2;
  /** Hand size at your comfortable spot (set when you calibrate). */
  neutralSize = HandTracker.loadNeutralSize();
  /** Index fingertip speed relative to the wrist, in hand-lengths per second (a flick is fast). */
  flickSpeed = 0;
  /** Your index fingertip is at your nose. */
  atNose = false;
  /** A face is visible to the camera. */
  faceSeen = false;
  private face: FaceDetector | null = null;
  private readonly jointFilters = Array.from({ length: 63 }, () => new OneEuro(TRACKING.jointMinCutoff, TRACKING.jointBeta));
  private readonly screenFilters = Array.from({ length: 6 }, () => new OneEuro(TRACKING.screenMinCutoff, TRACKING.screenBeta));
  private lastFilterT = 0;
  private nose = { x: 0, y: 0, size: 0, t: -1 };
  private frame = 0;
  private lastTip = { x: 0, y: 0, t: 0 };
  private lastTip2 = { x: 0, y: 0, t: 0 };
  private leftVotes = 0;
  /**
   * Your comfortable resting hand position in camera space. When your hand is here, the game
   * treats it as "centre" (no turning, mid-distance target). Right-handed players usually rest
   * a bit right of their face, so the default leans right. Saved between visits.
   */
  readonly neutral = HandTracker.loadNeutral();

  /** How far (in camera space) from neutral reaches the edge of the screen. */
  static readonly REACH_X = 0.28;
  static readonly REACH_Y = 0.25;

  private toScreenX(v: number) {
    return clamp01(0.5 + ((v - this.neutral.x) / HandTracker.REACH_X) * 0.5);
  }
  private toScreenY(v: number) {
    return clamp01(0.5 + ((v - this.neutral.y) / HandTracker.REACH_Y) * 0.5);
  }

  /** Make the hand's current position (and distance) the new centre. */
  setNeutral(x = this.raw.x, y = this.raw.y, size = this.handSize) {
    this.neutral.x = Math.min(0.75, Math.max(0.25, x));
    this.neutral.y = Math.min(0.72, Math.max(0.28, y));
    this.neutralSize = Math.min(0.5, Math.max(0.08, size));
    try {
      localStorage.setItem('spellhand.neutral', JSON.stringify(this.neutral));
      localStorage.setItem('spellhand.neutralSize', String(this.neutralSize));
    } catch {
      /* storage unavailable: calibration just won't be remembered */
    }
  }

  private static loadNeutralSize(): number {
    try {
      const v = parseFloat(localStorage.getItem('spellhand.neutralSize') ?? '');
      if (v > 0.05 && v < 0.6) return v;
    } catch {
      /* ignore */
    }
    return 0.2;
  }

  private static loadNeutral(): { x: number; y: number } {
    try {
      const v = JSON.parse(localStorage.getItem('spellhand.neutral') ?? 'null');
      if (v && typeof v.x === 'number' && typeof v.y === 'number') return { x: v.x, y: v.y };
    } catch {
      /* ignore */
    }
    return { x: 0.6, y: 0.5 };
  }

  private landmarker: HandLandmarker | null = null;
  private lastVideoTime = -1;
  private lostFrames = 0;
  private readonly stabilizer = new GestureStabilizer(3);
  private readonly ctx: CanvasRenderingContext2D;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly overlay: HTMLCanvasElement,
  ) {
    this.ctx = overlay.getContext('2d')!;
  }

  async start(onStatus: (msg: string) => void) {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser has no camera access (needs HTTPS or localhost).');
    onStatus('Asking for camera permission…');
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: TRACKING.width }, height: { ideal: TRACKING.height }, frameRate: { ideal: 30 }, facingMode: 'user' },
      audio: false,
    });
    this.video.srcObject = stream;
    await this.video.play();
    this.overlay.width = this.video.videoWidth || 640;
    this.overlay.height = this.video.videoHeight || 480;

    onStatus('Loading hand-tracking model…');
    const fileset = await FilesetResolver.forVisionTasks(new URL('mediapipe/wasm', document.baseURI).href);
    const make = (delegate: 'GPU' | 'CPU') =>
      HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO',
        numHands: 1,
        minHandDetectionConfidence: 0.6,
        minHandPresenceConfidence: 0.6,
        minTrackingConfidence: 0.5,
      });
    try {
      this.landmarker = await make('GPU');
    } catch {
      this.landmarker = await make('CPU');
    }
    // The first detection compiles GPU shaders and can take seconds; do it now
    // behind the loading message instead of freezing the first game frame.
    onStatus('Warming up…');
    await new Promise((r) => setTimeout(r, 0));
    this.landmarker.detectForVideo(this.video, performance.now());
    this.ready = true;
    // The nose finder is a bonus: if it fails to load, everything else still works
    FaceDetector.createFromOptions(fileset, { baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate: 'GPU' }, runningMode: 'VIDEO', minDetectionConfidence: 0.5 })
      .then((f) => (this.face = f))
      .catch((e) => console.warn('Face detector unavailable (nose picking off)', e));
  }

  /** Call once per animation frame. Only runs the model when a new video frame is available. */
  update(nowMs: number) {
    if (!this.landmarker || this.video.readyState < 2) return;
    if (this.video.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.video.currentTime;

    const result = this.landmarker.detectForVideo(this.video, nowMs);
    const lm = result.landmarks[0];
    const wl = result.worldLandmarks?.[0];
    if (lm && wl) {
      // The camera faces you, you look the other way: turn its view around (x and y flip, depth stays).
      // Then smooth out the jitter.
      const fdt = Math.min(0.1, Math.max(0.005, (nowMs - this.lastFilterT) / 1000));
      this.lastFilterT = nowMs;
      const w0 = wl[0];
      for (let i = 0; i < 21; i++) {
        const j = this.joints[i];
        j[0] = this.jointFilters[i * 3].filter(-(wl[i].x - w0.x), fdt);
        j[1] = this.jointFilters[i * 3 + 1].filter(-(wl[i].y - w0.y), fdt);
        j[2] = this.jointFilters[i * 3 + 2].filter(wl[i].z - w0.z, fdt);
      }
      // Which hand: only switch after several frames agree, so the model never flickers
      const left = result.handedness?.[0]?.[0]?.categoryName === 'Left';
      this.leftVotes = Math.max(-8, Math.min(8, this.leftVotes + (left ? 1 : -1)));
      if (this.leftVotes >= 5) this.isLeft = true;
      else if (this.leftVotes <= -5) this.isLeft = false;
    }
    // Look for your nose every few frames (faces move slowly)
    if (this.face && this.frame++ % 2 === 0) {
      const f = this.face.detectForVideo(this.video, nowMs).detections[0];
      const k = f?.keypoints?.[2];
      // While your hand is near your face it hides it and the detection wobbles: keep the old nose
      const handNear = this.present && this.nose.t > 0 && this.lastTip2.t > 0 && Math.hypot(this.lastTip2.x - this.nose.x, this.lastTip2.y - this.nose.y) < Math.max(0.12, this.nose.size * 0.8);
      if (f && k && !handNear) {
        this.nose.x = k.x;
        this.nose.y = k.y;
        this.nose.size = (f.boundingBox?.width ?? 120) / (this.video.videoWidth || 640);
        this.nose.t = nowMs;
      }
    }
    // Your hand covers your face while you pick: remember where the nose was for a while
    this.faceSeen = this.nose.t > 0 && nowMs - this.nose.t < TRACKING.noseMemory;
    if (lm) {
      this.present = true;
      this.lostFrames = 0;
      const aspectR = this.video.videoWidth / this.video.videoHeight || 4 / 3;
      // How big the hand looks (depth), and how fast the index fingertip moves (flicks)
      this.handSize += (Math.hypot((lm[9].x - lm[0].x) * aspectR, lm[9].y - lm[0].y) - this.handSize) * 0.35;
      const tx = (lm[8].x - lm[0].x) / this.handSize, ty = (lm[8].y - lm[0].y) / this.handSize;
      const dtv = Math.max(1, nowMs - this.lastTip.t) / 1000;
      const sp = Math.hypot(tx - this.lastTip.x, ty - this.lastTip.y) / dtv;
      this.flickSpeed = dtv < 0.2 ? sp : 0;
      this.lastTip = { x: tx, y: ty, t: nowMs };
      // Fingertip at the nose (within about a quarter of the face's width)
      // On the nose: a generous circle to enter, an even bigger one to leave (no flicker)
      const nd = Math.hypot((lm[8].x - this.nose.x) * aspectR, lm[8].y - this.nose.y);
      const r = Math.max(0.045, this.nose.size * 0.38);
      this.atNose = this.faceSeen && nd < (this.atNose ? r * 1.6 : r);
      this.lastTip2 = { x: lm[8].x, y: lm[8].y, t: nowMs };
      const aspect = this.video.videoWidth / this.video.videoHeight || 4 / 3;
      this.gesture = this.stabilizer.push(classifyGesture(lm, aspect, wl, this.gesture === 'pinch'));
      this.pinchGap = pinchGap(lm, aspect);

      // Aim with the palm centre: steadier than a fingertip and doesn't jump when the gesture changes.
      let px = 0, py = 0;
      for (const i of [0, 5, 9, 13, 17]) {
        px += lm[i].x / 5;
        py += lm[i].y / 5;
      }
      // Mirror (selfie view). "raw" is where the hand is in the camera image (0..1).
      const sdt = Math.min(0.1, Math.max(0.005, (nowMs - this.lastFilterT) / 1000 || 0.033));
      this.raw.x = clamp01(this.screenFilters[0].filter((1 - px - 0.05) / 0.9, sdt));
      this.raw.y = clamp01(this.screenFilters[1].filter((py - 0.05) / 0.9, sdt));
      // Measure from your comfortable resting spot (calibrated), not from the middle of the camera
      this.aim.x = this.toScreenX(this.raw.x);
      this.aim.y = this.toScreenY(this.raw.y);
      const rx = clamp01((1 - (lm[4].x + lm[8].x) / 2 - 0.05) / 0.9), ry = clamp01(((lm[4].y + lm[8].y) / 2 - 0.05) / 0.9);
      this.penRaw.x += (rx - this.penRaw.x) * 0.6;
      this.penRaw.y += (ry - this.penRaw.y) * 0.6;
      const penX = this.toScreenX(rx);
      const penY = this.toScreenY(ry);
      this.pen.x += (penX - this.pen.x) * 0.6;
      this.pen.y += (penY - this.pen.y) * 0.6;
    } else if (++this.lostFrames > 6) {
      // Keep the last gesture for a few frames so a brief tracking drop doesn't cancel a spell.
      this.present = false;
      // Fingers on the nose can hide the hand for a moment: don't drop the "at nose" state at once
      if (this.lostFrames > 15) this.atNose = false;
      this.flickSpeed = 0;
      this.gesture = 'none';
      for (const f of this.jointFilters) f.reset();
      for (const f of this.screenFilters) f.reset();
      this.stabilizer.reset();
    }
    this.draw(lm);
  }

  private draw(lm: NormalizedLandmark[] | undefined) {
    const { ctx, overlay } = this;
    const w = overlay.width, h = overlay.height;
    ctx.clearRect(0, 0, w, h);
    if (!lm) return;
    ctx.lineWidth = 3 * (w / 640);
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    for (const [a, b] of CONNECTIONS) {
      ctx.moveTo(lm[a].x * w, lm[a].y * h);
      ctx.lineTo(lm[b].x * w, lm[b].y * h);
    }
    ctx.stroke();
    ctx.fillStyle = GESTURE_DOT[this.gesture];
    for (const p of lm) {
      ctx.beginPath();
      ctx.arc(p.x * w, p.y * h, 4 * (w / 640), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
