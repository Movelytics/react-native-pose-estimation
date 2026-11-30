/**
 * WebView inference backend — the SDK's base runtime on BOTH platforms.
 *
 * Runs MoveNet SinglePose Lightning (17 keypoints, 192×192) inside a real
 * browser WebGL context (Chromium ANGLE on Android, WKWebView on iOS) — the
 * same approach the PoseTracker WebView product uses in production, and the
 * only one real-time across the whole Android park in Expo Go. MoveNet is
 * fully offline (TF.js + model in the npm package). `model: 'blazepose'`
 * reuses bundled TF.js and loads pose-detection from CDN.
 *
 * By default the WebView owns the camera (`getUserMedia`) and
 * `estimatePose()` returns the latest pose posted by the page. Mount
 * {@link WebViewPoseView} (or a 1×1 warmer) to attach the runtime.
 * Opt-in: {@link pushFrame} infers host-provided frames on a basic warmer.
 */

import type { PoseBackend, PoseBackendInitOptions, PoseInputFrame } from '../PoseBackend';
import type { KeypointName, Pose } from '../../types/pose';
import type {
  AccelerationDiagnostics,
  AccelerationState,
  DiagnosticListener,
} from '../../types/acceleration';
import type { PoseTrackerEvent } from '../../types/events';
import type { ExternalFrame } from '../../types/externalFrame';
import type { PoseModelInfo } from '../../models/poseModels';

export type WebViewPoseMessage =
  | {
      type: 'ready';
      backend: string;
      medianInferenceMs: number | null;
      warmUpRunsMs: number[];
      estimatedFps?: number | null;
      profileId?: string;
      /** false after basic (model-only) cold-start; true once getUserMedia ran. */
      cameraOpened?: boolean;
      coldStart?: 'basic' | 'full';
      gl: { renderer: string | null; vendor: string | null; version: string | null } | null;
      note?: string | null;
    }
  | {
      type: 'warmup_estimate';
      medianInferenceMs: number | null;
      estimatedFps: number | null;
      /** Platform floor (iOS 30 / Android 15). */
      minTargetFps: number;
      /** @deprecated Use {@link minTargetFps}. */
      targetFps?: number;
      profileId: string;
      previousProfileId?: string;
      idealWidth?: number;
      idealHeight?: number;
      gl?: { renderer: string | null; vendor: string | null; version: string | null } | null;
    }
  | {
      type: 'pose';
      keypoints: Array<{ name: string; x: number; y: number; score: number }>;
      score: number;
      inferenceTimeMs: number;
      timestampMs: number;
      /** Set when the pose answers a pushed external frame. */
      frameId?: number;
    }
  | { type: 'frame_result'; id: number; dropped: boolean; error?: string }
  | {
      type: 'stats';
      fps: number;
      medianInferenceMs: number | null;
      estimatedFpsFromMedian?: number | null;
      frames: number;
      backend: string;
      breakdown?: {
        drawMs: number | null;
        fromPixelsMs: number | null;
        executeMs: number | null;
        totalPipelineMs?: number | null;
      };
      windowCounts?: { inferred: number; skipped: number };
      experiments?: Record<string, unknown>;
      leverHints?: {
        dominantStage?: string;
        dominantMs?: number;
        bitmapShare?: number;
        fromPixelsShare?: number;
        executeShare?: number;
        hints?: string[];
      } | null;
      videoSize?: string;
      mode?: string;
    }
  | {
      type: 'initialization';
      message: string;
      ready?: boolean;
      step?: 'accessing_webcam' | 'loading_media' | 'loading_pose_model' | 'ready';
    }
  | { type: 'warning'; message: string; code?: string }
  /** PoseTrackerNet only: build + licence of the model the API granted. */
  | ({ type: 'model_info' } & PoseModelInfo)
  | { type: 'diag'; message: string }
  | { type: 'error'; message: string; code?: string };

export interface WebViewPoseStats {
  fps: number;
  medianInferenceMs: number | null;
  estimatedFpsFromMedian?: number | null;
  frames: number;
  backend: string;
  videoSize?: string;
  mode?: string;
  breakdown?: {
    drawMs: number | null;
    fromPixelsMs: number | null;
    executeMs: number | null;
    totalPipelineMs?: number | null;
  };
  windowCounts?: { inferred: number; skipped: number };
  experiments?: Record<string, unknown>;
  leverHints?: {
    dominantStage?: string;
    dominantMs?: number;
    bitmapShare?: number;
    fromPixelsShare?: number;
    executeShare?: number;
    hints?: string[];
  } | null;
}

export interface WebViewPoseBackendOptions {
  onDiagnostic?: DiagnosticListener;
  onAccelerationChange?: (state: AccelerationState) => void;
  /** Fired on every pose from the WebView (used by WebViewPoseView / ingest). */
  onPose?: (pose: Pose, inferenceTimeMs: number) => void;
  /** Fired when the Chromium page reports ready (model + backend warmed). */
  onReady?: (info: {
    backend: string;
    medianInferenceMs: number | null;
    estimatedFps?: number | null;
    profileId?: string | null;
    glRenderer: string | null;
  }) => void;
  /**
   * Fired after zeros warm-up, typically *before* getUserMedia — used to pick
   * a capture profile targeting ≥15 FPS.
   */
  onWarmupEstimate?: (info: {
    medianInferenceMs: number | null;
    estimatedFps: number | null;
    profileId: string;
    glRenderer: string | null;
  }) => void;
  /** Fired ~1 Hz with inference FPS / breakdown (adaptive quality input). */
  onStats?: (stats: WebViewPoseStats) => void;
  /**
   * Promotes page-level init / warning / error into typed {@link PoseTrackerEvent}s
   * so the host can listen the same way as the classic PoseTracker WebView.
   */
  onTrackerEvent?: (event: PoseTrackerEvent) => void;
}

type ReadyResolver = {
  resolve: () => void;
  reject: (err: Error) => void;
};

type PendingFrame = {
  pose: Pose | null;
  resolve: (result: { dropped: boolean; pose: Pose | null }) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const PUSH_FRAME_TIMEOUT_MS = 10_000;

export class WebViewPoseBackend implements PoseBackend {
  readonly name = 'webview-movenet';

  private acceleration: AccelerationState = 'unknown';
  private attached = false;
  private ready = false;
  private warm = false;
  /** True after the page successfully opened getUserMedia. */
  private cameraOpened = false;
  private openCameraHandler: (() => void) | undefined;
  private pushFrameHandler: ((payload: string) => void) | undefined;
  private frameSeq = 0;
  private readonly pendingFrames = new Map<number, PendingFrame>();
  private lastPose: Pose | null = null;
  private poseModelInfo: PoseModelInfo | null = null;
  private inferenceTimesMs: number[] = [];
  private medianInferenceMs: number | null = null;
  private glRenderer: string | null = null;
  private glVendor: string | null = null;
  private glVersion: string | null = null;
  private tfjsBackend: string | null = null;
  private reasons: string[] = [];
  private readyWaiters: ReadyResolver[] = [];
  private cameraWaiters: ReadyResolver[] = [];
  private readonly onDiagnostic: DiagnosticListener | undefined;
  private readonly onAccelerationChange: ((state: AccelerationState) => void) | undefined;
  private onPose: ((pose: Pose, inferenceTimeMs: number) => void) | undefined;
  private onReady: WebViewPoseBackendOptions['onReady'];
  private onWarmupEstimate: WebViewPoseBackendOptions['onWarmupEstimate'];
  private onStats: WebViewPoseBackendOptions['onStats'];
  private onTrackerEvent: WebViewPoseBackendOptions['onTrackerEvent'];

  constructor(options: WebViewPoseBackendOptions = {}) {
    this.onDiagnostic = options.onDiagnostic;
    this.onAccelerationChange = options.onAccelerationChange;
    this.onPose = options.onPose;
    this.onReady = options.onReady;
    this.onWarmupEstimate = options.onWarmupEstimate;
    this.onStats = options.onStats;
    this.onTrackerEvent = options.onTrackerEvent;
  }

  /** Host view calls this when the WebView mounts / unmounts. */
  setAttached(attached: boolean): void {
    this.attached = attached;
    this.onDiagnostic?.(
      `[posetracker] WebViewPoseBackend attached=${attached} ready=${this.ready}`,
    );
    if (!attached) {
      this.ready = false;
      this.warm = false;
      this.cameraOpened = false;
      this.openCameraHandler = undefined;
      this.pushFrameHandler = undefined;
      this.rejectPendingFrames('WebView detached while a frame was in flight.');
    }
  }

  isAttached(): boolean {
    return this.attached;
  }

  /** Model warm in the attached page (basic or full cold-start). */
  isWarm(): boolean {
    return this.warm;
  }

  getLastPose(): Pose | null {
    return this.lastPose;
  }

  /**
   * Build + licence notice of the model the page loaded, when the model
   * comes with one (PoseTrackerNet). Null for MoveNet / BlazePose.
   */
  getPoseModelInfo(): PoseModelInfo | null {
    return this.poseModelInfo;
  }

  setOnPose(handler: ((pose: Pose, inferenceTimeMs: number) => void) | undefined): void {
    this.onPose = handler;
  }

  setOnReady(handler: WebViewPoseBackendOptions['onReady']): void {
    this.onReady = handler;
  }

  setOnStats(handler: WebViewPoseBackendOptions['onStats']): void {
    this.onStats = handler;
  }

  /** Feed a message from the WebView `onMessage` handler. */
  handleMessage(raw: string): void {
    let msg: WebViewPoseMessage;
    try {
      msg = JSON.parse(raw) as WebViewPoseMessage;
    } catch {
      return;
    }

    if (msg.type === 'warmup_estimate') {
      this.glRenderer = msg.gl?.renderer ?? this.glRenderer;
      this.medianInferenceMs = msg.medianInferenceMs;
      const minTarget = msg.minTargetFps ?? msg.targetFps;
      this.onDiagnostic?.(
        `[posetracker] WebView warmup_estimate fps=${
          msg.estimatedFps != null ? msg.estimatedFps.toFixed(1) : '?'
        } medianMs=${msg.medianInferenceMs != null ? msg.medianInferenceMs.toFixed(1) : '?'} ` +
          `profile=${msg.profileId} minTarget=${minTarget}`,
      );
      this.onWarmupEstimate?.({
        medianInferenceMs: msg.medianInferenceMs,
        estimatedFps: msg.estimatedFps,
        profileId: msg.profileId,
        glRenderer: this.glRenderer,
      });
      return;
    }

    if (msg.type === 'ready') {
      this.ready = true;
      this.warm = true;
      if (msg.cameraOpened === true) {
        this.cameraOpened = true;
        this.flushCameraWaiters();
      }
      this.tfjsBackend = msg.backend;
      this.medianInferenceMs = msg.medianInferenceMs;
      this.inferenceTimesMs = msg.warmUpRunsMs ?? [];
      this.glRenderer = msg.gl?.renderer ?? null;
      this.glVendor = msg.gl?.vendor ?? null;
      this.glVersion = msg.gl?.version ?? null;
      const med = msg.medianInferenceMs;
      // Chromium WebGL on Android mid-range is typically 15–80 ms — treat as GPU.
      this.setAcceleration(med != null && med > 200 ? 'cpu-fallback' : 'gpu');
      this.onDiagnostic?.(
        `[posetracker] WebView Chromium ready backend=${msg.backend} ` +
          `medianMs=${med != null ? med.toFixed(1) : 'n/a'} ` +
          `estFps=${msg.estimatedFps != null ? msg.estimatedFps.toFixed(1) : 'n/a'} ` +
          `profile=${msg.profileId ?? 'n/a'} coldStart=${msg.coldStart ?? '?'} ` +
          `camera=${msg.cameraOpened === true ? 'on' : 'deferred'} ` +
          `renderer=${this.glRenderer ?? 'n/a'}` +
          (msg.note ? ` note=${msg.note}` : ''),
      );
      this.onReady?.({
        backend: msg.backend,
        medianInferenceMs: med,
        estimatedFps: msg.estimatedFps,
        profileId: msg.profileId,
        glRenderer: this.glRenderer,
      });
      this.onTrackerEvent?.({
        type: 'initialization',
        step: 'ready',
        message: 'running',
        ready: true,
      });
      this.flushReadyWaiters();
      return;
    }

    if (msg.type === 'initialization') {
      const step = msg.step ?? (msg.ready ? 'ready' : 'loading_pose_model');
      this.onDiagnostic?.(
        `[posetracker] WebView init: ${msg.message} ready=${Boolean(msg.ready)}`,
      );
      this.onTrackerEvent?.({
        type: 'initialization',
        step,
        message: msg.message,
        ready: Boolean(msg.ready),
      });
      return;
    }

    if (msg.type === 'warning') {
      this.onDiagnostic?.(`[posetracker] WebView warning: ${msg.message}`);
      this.onTrackerEvent?.({
        type: 'warning',
        code: 'webview',
        message: msg.message,
        timestampMs: Date.now(),
      });
      return;
    }

    if (msg.type === 'error') {
      // Mid-boot quality swaps abort getUserMedia; ignore so warmup can finish.
      if (/abort/i.test(msg.message)) {
        this.onDiagnostic?.(
          `[posetracker] WebView pose error ignored (abort during quality swap): ${msg.message}`,
        );
        return;
      }
      this.reasons.push(msg.message);
      this.onDiagnostic?.(`[posetracker] WebView pose error: ${msg.message}`);
      this.onTrackerEvent?.({
        type: 'error',
        code: 'webview_error',
        message: msg.message,
      });
      const err = new Error(msg.message);
      for (const w of this.readyWaiters) w.reject(err);
      this.readyWaiters = [];
      return;
    }

    if (msg.type === 'model_info') {
      const license = msg.license ?? { name: null, notice: '', attribution: null, url: null };
      this.poseModelInfo = {
        modelId: msg.modelId,
        name: msg.name,
        version: msg.version ?? null,
        variant: msg.variant ?? null,
        precision: msg.precision ?? null,
        accelerator: msg.accelerator ?? null,
        keypoints: msg.keypoints,
        backend: 'webview',
        license: {
          name: license.name ?? null,
          notice: license.notice ?? '',
          attribution: license.attribution ?? null,
          url: license.url ?? null,
        },
      };
      this.onDiagnostic?.(
        `[posetracker] pose model ${msg.name} ${msg.version ?? '?'} ` +
          `${msg.variant ?? '?'}/${msg.precision ?? '?'} on ${msg.accelerator ?? '?'} ` +
          `(${msg.keypoints} keypoints) — licence: ${license.notice}` +
          (license.attribution ? ` Credit: "${license.attribution}".` : '') +
          (license.url ? ` ${license.url}` : ''),
      );
      return;
    }

    if (msg.type === 'diag') {
      this.onDiagnostic?.(`[posetracker] WebView diag: ${msg.message}`);
      return;
    }

    if (msg.type === 'stats') {
      this.medianInferenceMs = msg.medianInferenceMs;
      this.tfjsBackend = msg.backend;
      const b = msg.breakdown;
      const fmt = (v: number | null | undefined) => (v != null ? v.toFixed(1) : 'n/a');
      const wc = msg.windowCounts;
      const lh = msg.leverHints;
      this.onDiagnostic?.(
        `[posetracker] WebView stats fps=${msg.fps} medianMs=${
          msg.medianInferenceMs != null ? Math.round(msg.medianInferenceMs) : 'n/a'
        }` +
          (msg.estimatedFpsFromMedian != null
            ? ` estFps=${msg.estimatedFpsFromMedian.toFixed(1)}`
            : '') +
          ` backend=${msg.backend}` +
          (msg.mode ? ` mode=${msg.mode}` : '') +
          (msg.videoSize ? ` video=${msg.videoSize}` : '') +
          (b
            ? ` bitmap=${fmt(b.drawMs)} fromPixels=${fmt(b.fromPixelsMs)} execute=${fmt(b.executeMs)}` +
              (b.totalPipelineMs != null ? ` total=${fmt(b.totalPipelineMs)}` : '')
            : '') +
          (wc ? ` inferred/skipped=${wc.inferred}/${wc.skipped}` : ''),
      );
      if (lh?.hints?.length) {
        this.onDiagnostic?.(
          `[posetracker] WebView leverHints dominant=${lh.dominantStage ?? '?'} ` +
            `shares bmp=${lh.bitmapShare ?? '?'} px=${lh.fromPixelsShare ?? '?'} ex=${lh.executeShare ?? '?'} ` +
            `→ ${lh.hints.join(' | ')}`,
        );
      }
      this.onStats?.({
        fps: msg.fps,
        medianInferenceMs: msg.medianInferenceMs,
        estimatedFpsFromMedian: msg.estimatedFpsFromMedian,
        frames: msg.frames,
        backend: msg.backend,
        videoSize: msg.videoSize,
        mode: msg.mode,
        breakdown: msg.breakdown,
        windowCounts: msg.windowCounts,
        experiments: msg.experiments,
        leverHints: msg.leverHints,
      });
      return;
    }

    if (msg.type === 'pose') {
      const pose: Pose = {
        keypoints: msg.keypoints.map((k) => ({
          name: k.name as KeypointName,
          x: k.x,
          y: k.y,
          score: k.score,
        })),
        score: msg.score,
        timestampMs: msg.timestampMs,
      };
      this.lastPose = pose;
      if (msg.frameId != null) {
        const pending = this.pendingFrames.get(msg.frameId);
        if (pending) pending.pose = pose;
      }
      this.onPose?.(pose, msg.inferenceTimeMs);
      return;
    }

    if (msg.type === 'frame_result') {
      const pending = this.pendingFrames.get(msg.id);
      if (!pending) return;
      this.pendingFrames.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.error) {
        pending.reject(new Error(`processFrame: ${msg.error}`));
      } else {
        pending.resolve({ dropped: msg.dropped === true, pose: pending.pose });
      }
    }
  }

  /** Host view injects `__PT_PUSH_FRAME` with the JSON payload. */
  setPushFrameHandler(handler: ((payload: string) => void) | undefined): void {
    this.pushFrameHandler = handler;
  }

  /**
   * Infer one host-provided frame in the attached page. Resolves after the
   * page posted the pose (already forwarded to `onPose`, hence the engine).
   */
  pushFrame(frame: ExternalFrame): Promise<{ dropped: boolean; pose: Pose | null }> {
    const handler = this.pushFrameHandler;
    if (!handler) {
      return Promise.reject(
        new Error('processFrame: no WebViewPoseView is attached. Call warmupExternal() first.'),
      );
    }
    const id = ++this.frameSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingFrames.delete(id);
        reject(new Error('processFrame: timed out waiting for the pose runtime.'));
      }, PUSH_FRAME_TIMEOUT_MS);
      this.pendingFrames.set(id, { pose: null, resolve, reject, timer });
      handler(
        JSON.stringify({
          id,
          base64: frame.base64 ?? null,
          uri: frame.uri ?? null,
          mime: frame.mime ?? null,
          width: frame.width,
          height: frame.height,
          timestampMs: frame.timestampMs,
          mirrored: frame.mirrored !== false,
        }),
      );
    });
  }

  private rejectPendingFrames(message: string): void {
    for (const pending of this.pendingFrames.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(`processFrame: ${message}`));
    }
    this.pendingFrames.clear();
  }

  async init(_options: PoseBackendInitOptions): Promise<void> {
    this.onDiagnostic?.(
      '[posetracker] WebViewPoseBackend.init — waiting for Chromium WebView to mount (WebViewPoseView)',
    );
    // Actual model load happens inside the HTML page once the view attaches.
  }

  async warmup(): Promise<void> {
    if (this.warm) return;
    this.onDiagnostic?.(
      '[posetracker] WebViewPoseBackend.warmup — awaiting page ready (model cold-start)…',
    );
    await this.waitUntilReady(60_000);
  }

  /** Whether getUserMedia has already run in the attached page. */
  isCameraOpened(): boolean {
    return this.cameraOpened;
  }

  /**
   * Host injects `__PT_OPEN_CAMERA` via {@link setOpenCameraHandler}.
   * Used when upgrading basic → full cold-start without remounting the page.
   */
  setOpenCameraHandler(handler: (() => void) | undefined): void {
    this.openCameraHandler = handler;
  }

  /**
   * Open getUserMedia after a basic (model-only) ready. No-op if the page
   * already opened the camera (coldStart=full boot).
   */
  async openCamera(): Promise<void> {
    if (this.cameraOpened) return;
    if (!this.ready) {
      await this.waitUntilReady(60_000);
    }
    if (this.cameraOpened) return;
    if (!this.openCameraHandler) {
      throw new Error(
        'WebViewPoseBackend.openCamera: no WebViewPoseView attached to inject __PT_OPEN_CAMERA.',
      );
    }
    this.onDiagnostic?.('[posetracker] WebViewPoseBackend.openCamera — requesting getUserMedia…');
    this.openCameraHandler();
    await this.waitUntilCameraOpened(30_000);
  }

  async estimatePose(_frame: PoseInputFrame): Promise<Pose | null> {
    // Camera lives inside the WebView; return last pose for API compatibility.
    return this.lastPose;
  }

  getAcceleration(): AccelerationDiagnostics | null {
    if (this.acceleration === 'unknown' && !this.ready) {
      return null;
    }
    return {
      state: this.acceleration,
      tfjsBackend: this.tfjsBackend,
      runtime: 'webview',
      medianInferenceMs: this.medianInferenceMs,
      inferenceTimesMs: [...this.inferenceTimesMs],
      maxAcceptableInferenceMs: 200,
      capabilities: this.glRenderer
        ? {
            glVersion: this.glVersion,
            renderer: this.glRenderer,
            vendor: this.glVendor,
            maxTextureSize: null,
            colorBufferFloat: true,
            colorBufferHalfFloat: true,
            textureFloat: true,
            textureHalfFloat: true,
            extensionQueriesShimmed: false,
          }
        : null,
      flags: {
        WEBVIEW_CHROMIUM: true,
        note:
          this.tfjsBackend === 'wasm'
            ? 'Inference runs in WebView WASM (slow fallback)'
            : 'Inference runs in WebView main-thread WebGL MoveNet (camera capped, createImageBitmap 192)',
      },
      contextLossCount: 0,
      reasons: [
        ...this.reasons,
        'backend=webview-movenet (Chromium getUserMedia + TF.js WebGL MoveNet Lightning)',
      ],
    };
  }

  async dispose(): Promise<void> {
    this.ready = false;
    this.warm = false;
    this.cameraOpened = false;
    this.attached = false;
    this.openCameraHandler = undefined;
    this.pushFrameHandler = undefined;
    this.rejectPendingFrames('client disposed.');
    this.lastPose = null;
    this.acceleration = 'unknown';
    this.readyWaiters = [];
    this.cameraWaiters = [];
  }

  private waitUntilReady(timeoutMs: number): Promise<void> {
    if (this.ready) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(
            'WebViewPoseBackend: timed out waiting for Chromium page ready. ' +
              'Mount <WebViewPoseView coldStart="basic" /> (or full) so MoveNet can warm up.',
          ),
        );
      }, timeoutMs);
      this.readyWaiters.push({
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
  }

  private waitUntilCameraOpened(timeoutMs: number): Promise<void> {
    if (this.cameraOpened) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(
            'WebViewPoseBackend: timed out waiting for getUserMedia. ' +
              'Ensure the user grants camera permission when prompted.',
          ),
        );
      }, timeoutMs);
      this.cameraWaiters.push({
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
  }

  private flushReadyWaiters(): void {
    const waiters = this.readyWaiters;
    this.readyWaiters = [];
    for (const w of waiters) w.resolve();
  }

  private flushCameraWaiters(): void {
    const waiters = this.cameraWaiters;
    this.cameraWaiters = [];
    for (const w of waiters) w.resolve();
  }

  private setAcceleration(state: AccelerationState): void {
    if (this.acceleration !== state) {
      this.acceleration = state;
      this.onAccelerationChange?.(state);
    }
  }
}

export function isWebViewPoseBackend(backend: PoseBackend): backend is WebViewPoseBackend {
  return backend.name === 'webview-movenet';
}
