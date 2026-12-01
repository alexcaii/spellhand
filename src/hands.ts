import { FilesetResolver, HandLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision';
import { classifyGesture, GestureStabilizer, type Gesture } from './gestures';

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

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
  /**
   * The 21 hand joints in metres as you'd see them yourself (x right, y up, z toward you),
   * relative to the wrist. Drives the 3D hand on screen.
   */
  readonly joints: [number, number, number][] = Array.from({ length: 21 }, () => [0, 0, 0]);
  /** Which hand is in front of the camera. */
  isLeft = false;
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

  /** Make the hand's current position the new centre. */
  setNeutral(x = this.raw.x, y = this.raw.y) {
    this.neutral.x = Math.min(0.75, Math.max(0.25, x));
    this.neutral.y = Math.min(0.72, Math.max(0.28, y));
    try {
      localStorage.setItem('spellhand.neutral', JSON.stringify(this.neutral));
    } catch {
      /* storage unavailable: calibration just won't be remembered */
    }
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
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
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
      // The camera faces you, you look the other way: turn its view around (x and y flip, depth stays)
      const w0 = wl[0];
      for (let i = 0; i < 21; i++) {
        const j = this.joints[i];
        j[0] = -(wl[i].x - w0.x);
        j[1] = -(wl[i].y - w0.y);
        j[2] = wl[i].z - w0.z;
      }
      this.isLeft = result.handedness?.[0]?.[0]?.categoryName === 'Left';
    }
    if (lm) {
      this.present = true;
      this.lostFrames = 0;
      const aspect = this.video.videoWidth / this.video.videoHeight || 4 / 3;
      this.gesture = this.stabilizer.push(classifyGesture(lm, aspect));

      // Aim with the palm centre: steadier than a fingertip and doesn't jump when the gesture changes.
      let px = 0, py = 0;
      for (const i of [0, 5, 9, 13, 17]) {
        px += lm[i].x / 5;
        py += lm[i].y / 5;
      }
      // Mirror (selfie view). "raw" is where the hand is in the camera image (0..1).
      this.raw.x = clamp01((1 - px - 0.05) / 0.9);
      this.raw.y = clamp01((py - 0.05) / 0.9);
      // Measure from your comfortable resting spot (calibrated), not from the middle of the camera
      this.aim.x = this.toScreenX(this.raw.x);
      this.aim.y = this.toScreenY(this.raw.y);
      const penX = this.toScreenX(clamp01((1 - (lm[4].x + lm[8].x) / 2 - 0.05) / 0.9));
      const penY = this.toScreenY(clamp01(((lm[4].y + lm[8].y) / 2 - 0.05) / 0.9));
      this.pen.x += (penX - this.pen.x) * 0.6;
      this.pen.y += (penY - this.pen.y) * 0.6;
    } else if (++this.lostFrames > 6) {
      // Keep the last gesture for a few frames so a brief tracking drop doesn't cancel a spell.
      this.present = false;
      this.gesture = 'none';
      this.stabilizer.reset();
    }
    this.draw(lm);
  }

  private draw(lm: NormalizedLandmark[] | undefined) {
    const { ctx, overlay } = this;
    const w = overlay.width, h = overlay.height;
    ctx.clearRect(0, 0, w, h);
    if (!lm) return;
    ctx.lineWidth = 3;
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
      ctx.arc(p.x * w, p.y * h, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
