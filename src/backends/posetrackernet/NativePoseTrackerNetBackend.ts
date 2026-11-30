/**
 * Native inference backend of PoseTrackerNet (`model: 'posetrackernet'` in a
 * development or production build).
 *
 * The camera, the model, the set-up choice, the tracking square, the filter
 * and the smoothing all live in the native core hosted by the native view
 * (`PoseTrackerNetNativeView`, mounted by `WebViewPoseView`). This class is
 * the JavaScript end of it: it receives the core's events, turns its poses
 * into this SDK's `Pose` (same conventions as the WebView path) and keeps
 * what the client reports (model info, acceleration, set-up, stats).
 *
 * The model is fetched by the core itself with the API key, at every start:
 * API key and internet connection required, no offline mode.
 */

import type { PoseBackend, PoseBackendInitOptions, PoseInputFrame } from '../PoseBackend';
import type { Pose } from '../../types/pose';
import type {
  AccelerationDiagnostics,
  AccelerationState,
  DiagnosticListener,
} from '../../types/acceleration';
import type { PoseTrackerEvent } from '../../types/events';
import {
  POSETRACKERNET_KEYPOINT_COUNT,
  POSETRACKERNET_LICENSE_NOTICE,
  type PoseModelInfo,
} from '../../models/poseModels';
import {
  describeNativeSetup,
  errorEventFromNative,
  nativeKeypointOrderMatches,
  poseFromNativePayload,
  type NativeErrorPayload,
  type NativePosePayload,
  type NativeSetupPayload,
  type NativeStatsPayload,
  type PoseTrackerNetNativeSetup,
} from './mapNative';
import {
  getPoseTrackerNetNativeConstants,
  getPoseTrackerNetNativeModule,
  POSETRACKERNET_NATIVE_EVENTS,
} from './nativeModule';

declare function require(name: string): unknown;

/** Name of this backend (`client.getBackend().name`). */
export const NATIVE_POSETRACKERNET_BACKEND_NAME = 'native-posetrackernet';

/** Label sent with the `camera_start` usage event. */
export const NATIVE_POSETRACKERNET_TRACK_BACKEND = 'native-cpu';

/** The set-up in use and why (model loaded, or the core stepped down / up). */
export interface PoseTrackerNetNativeSetupInfo {
  setup: PoseTrackerNetNativeSetup;
  /** One sentence, for logs and bug reports. */
  reason: string;
  /** Model time alone on this phone for each set-up measured, in ms. Empty when nothing was measured. */
  timingsMs: Record<string, number>;
}

/** The real rate, once a second, as the native core measures it. */
export interface PoseTrackerNetNativeStats {
  /** Pictures read per second. */
  fps: number;
  /** Pictures the camera gave per second; null when the platform does not count them. */
  cameraFps: number | null;
  /** Median time of the model on a picture, in ms. */
  medianInferenceMs: number;
  setup: PoseTrackerNetNativeSetup;
  /** Always `native-cpu`. */
  backend: string;
}

export interface NativePoseTrackerNetBackendOptions {
  onDiagnostic?: DiagnosticListener;
  onAccelerationChange?: (state: AccelerationState) => void;
  /** Fired for every pose (the mounted view ingests it into the client). */
  onPose?: (pose: Pose, inferenceTimeMs: number) => void;
  /** Fired once per camera start, on its first pose: the camera runs with the model loaded. */
  onReady?: (info: { backend: string; setup: PoseTrackerNetNativeSetup | null }) => void;
  onSetup?: (info: PoseTrackerNetNativeSetupInfo) => void;
  onStats?: (stats: PoseTrackerNetNativeStats) => void;
  /** Initialization / error events for the host, as the WebView backend promotes the page's. */
  onTrackerEvent?: (event: PoseTrackerEvent) => void;
}

type Subscription = { remove: () => void };
type Emitter = { addListener: (name: string, listener: (payload: unknown) => void) => Subscription };

export class NativePoseTrackerNetBackend implements PoseBackend {
  readonly name = NATIVE_POSETRACKERNET_BACKEND_NAME;

  private attached = false;
  private instanceId: number | null = null;
  private subscriptions: Subscription[] = [];
  /** True between the first pose of a camera start and its end. */
  private running = false;
  private lastPose: Pose | null = null;
  private setupInfo: PoseTrackerNetNativeSetupInfo | null = null;
  private stats: PoseTrackerNetNativeStats | null = null;
  private poseModelInfo: PoseModelInfo | null = null;
  private reasons: string[] = [];
  private orderChecked = false;

  private readonly onDiagnostic: DiagnosticListener | undefined;
  private readonly onAccelerationChange: ((state: AccelerationState) => void) | undefined;
  private onPose: NativePoseTrackerNetBackendOptions['onPose'];
  private onReady: NativePoseTrackerNetBackendOptions['onReady'];
  private onSetup: NativePoseTrackerNetBackendOptions['onSetup'];
  private onStats: NativePoseTrackerNetBackendOptions['onStats'];
  private onError: ((message: string) => void) | undefined;
  private readonly onTrackerEvent: NativePoseTrackerNetBackendOptions['onTrackerEvent'];

  constructor(options: NativePoseTrackerNetBackendOptions = {}) {
    this.onDiagnostic = options.onDiagnostic;
    this.onAccelerationChange = options.onAccelerationChange;
    this.onPose = options.onPose;
    this.onReady = options.onReady;
    this.onSetup = options.onSetup;
    this.onStats = options.onStats;
    this.onTrackerEvent = options.onTrackerEvent;
  }

  // -------------------------------------------------------------------------
  // PoseBackend
  // -------------------------------------------------------------------------

  async init(_options: PoseBackendInitOptions): Promise<void> {
    this.onDiagnostic?.(
      '[posetracker] NativePoseTrackerNetBackend.init: the native core loads the model when the camera view mounts',
    );
  }

  /**
   * Nothing to warm from JavaScript: the core fetches the model, measures the
   * phone and opens the camera when the camera view mounts. Resolves at once,
   * so `preload()` reaches `ready` without a hidden warmer.
   */
  async warmup(): Promise<void> {}

  /** The camera lives in the native view: returns the last pose, for API compatibility. */
  async estimatePose(_frame: PoseInputFrame): Promise<Pose | null> {
    return this.lastPose;
  }

  async dispose(): Promise<void> {
    this.setAttached(false);
    this.lastPose = null;
    this.setupInfo = null;
    this.stats = null;
    this.poseModelInfo = null;
    this.reasons = [];
  }

  getAcceleration(): AccelerationDiagnostics | null {
    if (!this.setupInfo) return null;
    const setup = this.setupInfo.setup;
    return {
      state: 'native-cpu',
      tfjsBackend: null,
      runtime: 'native',
      delegate: 'xnnpack',
      medianInferenceMs: this.stats?.medianInferenceMs ?? null,
      inferenceTimesMs: [],
      maxAcceptableInferenceMs: 1000 / 30,
      capabilities: null,
      flags: {
        NATIVE_POSETRACKERNET: true,
        variant: setup.variant,
        inputSize: setup.inputSize,
        threads: setup.threads,
        note: 'Inference runs natively on the CPU (XNNPACK); the core chooses and adjusts its own set-up',
      },
      contextLossCount: 0,
      reasons: [
        ...this.reasons,
        `backend=${this.name} set-up=${describeNativeSetup(setup)} (${this.setupInfo.reason})`,
      ],
    };
  }

  // -------------------------------------------------------------------------
  // What the client and the app read
  // -------------------------------------------------------------------------

  /** Build + licence notice of the model the core loaded; null until it is loaded. */
  getPoseModelInfo(): PoseModelInfo | null {
    return this.poseModelInfo;
  }

  /** The set-up in use and why; null until the model is loaded. */
  getSetupInfo(): PoseTrackerNetNativeSetupInfo | null {
    return this.setupInfo;
  }

  /** Last one-second stats of the core; null before the first second. */
  getStats(): PoseTrackerNetNativeStats | null {
    return this.stats;
  }

  getLastPose(): Pose | null {
    return this.lastPose;
  }

  isAttached(): boolean {
    return this.attached;
  }

  /** True while the camera delivers poses. */
  isRunning(): boolean {
    return this.running;
  }

  setOnPose(handler: NativePoseTrackerNetBackendOptions['onPose']): void {
    this.onPose = handler;
  }

  setOnReady(handler: NativePoseTrackerNetBackendOptions['onReady']): void {
    this.onReady = handler;
  }

  /** Called when the model is loaded and each time the core changes its set-up. */
  setOnSetup(handler: NativePoseTrackerNetBackendOptions['onSetup']): void {
    this.onSetup = handler;
  }

  /** Called once a second with the real rate and the model time. */
  setOnStats(handler: NativePoseTrackerNetBackendOptions['onStats']): void {
    this.onStats = handler;
  }

  /** Called when the core stops on an error, with the message of the `error` event sent. */
  setOnError(handler: ((message: string) => void) | undefined): void {
    this.onError = handler;
  }

  // -------------------------------------------------------------------------
  // The native view
  // -------------------------------------------------------------------------

  /**
   * The native view calls this when it mounts (with the `instanceId` it gives
   * the native side) and when it unmounts. Events of another instance (an
   * earlier mount still shutting down) are ignored.
   */
  setAttached(attached: boolean, instanceId?: number): void {
    for (const s of this.subscriptions) {
      try {
        s.remove();
      } catch {
        // Already removed.
      }
    }
    this.subscriptions = [];
    this.attached = attached;
    this.instanceId = attached ? (instanceId ?? null) : null;
    this.running = false;
    this.onDiagnostic?.(`[posetracker] NativePoseTrackerNetBackend attached=${attached}`);
    if (!attached) return;
    const emitter = this.createEmitter();
    if (!emitter) return;
    const on = (name: string, handler: (payload: unknown) => void) => {
      this.subscriptions.push(emitter.addListener(name, handler));
    };
    on(POSETRACKERNET_NATIVE_EVENTS.pose, (p) => this.handleNativePose(p as NativePosePayload));
    on(POSETRACKERNET_NATIVE_EVENTS.setup, (p) => this.handleNativeSetup(p as NativeSetupPayload));
    on(POSETRACKERNET_NATIVE_EVENTS.stats, (p) => this.handleNativeStats(p as NativeStatsPayload));
    on(POSETRACKERNET_NATIVE_EVENTS.error, (p) => this.handleNativeError(p as NativeErrorPayload));
  }

  /**
   * A new start of the core for this view (mount, camera facing changed):
   * the next first pose reports `ready` again. Sends the page-parity
   * `initialization` event.
   */
  notifyStarting(): void {
    this.running = false;
    this.onTrackerEvent?.({
      type: 'initialization',
      step: 'loading_pose_model',
      message: 'loading pose model',
      ready: false,
    });
  }

  private createEmitter(): Emitter | null {
    const nativeModule = getPoseTrackerNetNativeModule();
    if (!nativeModule) return null;
    try {
      const rn = require('react-native') as {
        NativeEventEmitter: new (module?: unknown) => Emitter;
        Platform: { OS: string };
      };
      // iOS needs the module (it starts / stops observing); Android sends on
      // the device emitter, where a module without the two listener methods
      // would only log a warning.
      return new rn.NativeEventEmitter(
        rn.Platform.OS === 'ios' || typeof nativeModule.addListener === 'function' ? nativeModule : undefined,
      );
    } catch (err) {
      this.onDiagnostic?.(
        '[posetracker] PoseTrackerNet native events unavailable: ' +
          (err instanceof Error ? err.message : String(err)),
      );
      return null;
    }
  }

  private accepts(payload: { id?: number } | null | undefined): boolean {
    if (!this.attached || !payload) return false;
    return this.instanceId == null || payload.id == null || payload.id === this.instanceId;
  }

  /** `PoseTrackerNetPose`. Public for tests. */
  handleNativePose(payload: NativePosePayload): void {
    if (!this.accepts(payload)) return;
    if (!this.orderChecked) {
      this.orderChecked = true;
      if (!nativeKeypointOrderMatches(getPoseTrackerNetNativeConstants().keypointNames)) {
        const message =
          'PoseTrackerNet native backend: the native keypoint order differs from this SDK version. ' +
          'Rebuild the app so that the native code and the JavaScript come from the same package version.';
        this.reasons.push(message);
        this.onDiagnostic?.(`[posetracker] WARNING: ${message}`);
      }
    }
    const result = poseFromNativePayload(payload);
    if (!result) return;
    this.lastPose = result.pose;
    if (!this.running) {
      this.running = true;
      this.onDiagnostic?.(
        `[posetracker] PoseTrackerNet native camera running set-up=${describeNativeSetup(this.setupInfo?.setup)} ` +
          `picture=${payload.w}x${payload.h} mirrored=${payload.mirrored === true}`,
      );
      this.onReady?.({ backend: NATIVE_POSETRACKERNET_TRACK_BACKEND, setup: this.setupInfo?.setup ?? null });
      this.onTrackerEvent?.({ type: 'initialization', step: 'ready', message: 'running', ready: true });
    }
    this.onPose?.(result.pose, result.inferenceTimeMs);
  }

  /** `PoseTrackerNetSetup`. Public for tests. */
  handleNativeSetup(payload: NativeSetupPayload): void {
    if (!this.accepts(payload) || !payload.setup) return;
    const first = this.setupInfo === null || !this.running;
    const previous = this.setupInfo?.setup ?? null;
    this.setupInfo = {
      setup: {
        variant: payload.setup.variant === 'ultra' ? 'ultra' : 'lite',
        inputSize: Number(payload.setup.inputSize) || 192,
        threads: Number(payload.setup.threads) || 0,
      },
      reason: typeof payload.reason === 'string' ? payload.reason : '',
      timingsMs: payload.timingsMs ?? {},
    };
    const setup = this.setupInfo.setup;
    const model = payload.model;
    if (model) {
      this.poseModelInfo = {
        modelId: `posetrackernet-${setup.variant}`,
        name: model.name || 'PoseTrackerNet',
        version: model.version || null,
        variant: setup.variant,
        precision: 'int8',
        accelerator: 'cpu',
        keypoints: POSETRACKERNET_KEYPOINT_COUNT,
        backend: 'native',
        inputSize: setup.inputSize,
        threads: setup.threads,
        license: {
          name: null,
          notice: model.licenseNotice || POSETRACKERNET_LICENSE_NOTICE,
          attribution: model.attribution || null,
          url: model.licenseUrl || null,
        },
      };
    }
    const timings = Object.entries(this.setupInfo.timingsMs)
      .map(([key, ms]) => `${key}=${Number(ms).toFixed(1)}`)
      .join(' ');
    this.onDiagnostic?.(
      `[posetracker] PoseTrackerNet native set-up ${describeNativeSetup(setup)} (${this.setupInfo.reason})` +
        (timings ? ` timingsMs: ${timings}` : '') +
        (previous && !first ? ` previous=${describeNativeSetup(previous)}` : ''),
    );
    const info = this.poseModelInfo;
    if (first && info) {
      this.onDiagnostic?.(
        `[posetracker] pose model ${info.name} ${info.version ?? '?'} ` +
          `${info.variant ?? '?'}/${info.precision ?? '?'} on native cpu ` +
          `(${info.keypoints} keypoints) — licence: ${info.license.notice}` +
          (info.license.attribution ? ` Credit: "${info.license.attribution}".` : '') +
          (info.license.url ? ` ${info.license.url}` : ''),
      );
      // The model is loaded; the core opens the camera next.
      this.onTrackerEvent?.({
        type: 'initialization',
        step: 'accessing_webcam',
        message: 'accessing webcam',
        ready: false,
      });
    }
    if (!first) this.reasons.push(`set-up ${describeNativeSetup(setup)}: ${this.setupInfo.reason}`);
    this.onAccelerationChange?.('native-cpu');
    this.onSetup?.(this.setupInfo);
  }

  /** `PoseTrackerNetStats`. Public for tests. */
  handleNativeStats(payload: NativeStatsPayload): void {
    if (!this.accepts(payload) || !payload.setup) return;
    const camera = Number(payload.cameraPicturesPerSecond);
    this.stats = {
      fps: Number(payload.picturesPerSecond) || 0,
      cameraFps: camera > 0 ? camera : null,
      medianInferenceMs: Number(payload.modelMs) || 0,
      setup: payload.setup,
      backend: NATIVE_POSETRACKERNET_TRACK_BACKEND,
    };
    this.onDiagnostic?.(
      `[posetracker] PoseTrackerNet native stats fps=${this.stats.fps.toFixed(1)}` +
        (this.stats.cameraFps != null ? ` cameraFps=${this.stats.cameraFps.toFixed(1)}` : '') +
        ` modelMs=${this.stats.medianInferenceMs.toFixed(1)} set-up=${describeNativeSetup(payload.setup)}`,
    );
    this.onStats?.(this.stats);
  }

  /** `PoseTrackerNetError`: the core has stopped. Public for tests. Returns the event it sent. */
  handleNativeError(payload: NativeErrorPayload): PoseTrackerEvent | null {
    if (!this.accepts(payload)) return null;
    const event = errorEventFromNative(payload);
    this.running = false;
    this.reasons.push(`${payload.kind}: ${payload.message}`);
    this.onDiagnostic?.(
      `[posetracker] PoseTrackerNet native error kind=${payload.kind} code=${event.code}: ${event.message}`,
    );
    this.onTrackerEvent?.(event);
    this.onError?.(event.message);
    return event;
  }
}

export function isNativePoseTrackerNetBackend(backend: PoseBackend): backend is NativePoseTrackerNetBackend {
  return backend.name === NATIVE_POSETRACKERNET_BACKEND_NAME;
}
