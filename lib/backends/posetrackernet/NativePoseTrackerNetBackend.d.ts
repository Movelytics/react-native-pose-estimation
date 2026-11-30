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
import type { AccelerationDiagnostics, AccelerationState, DiagnosticListener } from '../../types/acceleration';
import type { PoseTrackerEvent } from '../../types/events';
import { type PoseModelInfo } from '../../models/poseModels';
import { type NativeErrorPayload, type NativePosePayload, type NativeSetupPayload, type NativeStatsPayload, type PoseTrackerNetNativeSetup } from './mapNative';
/** Name of this backend (`client.getBackend().name`). */
export declare const NATIVE_POSETRACKERNET_BACKEND_NAME = "native-posetrackernet";
/** Label sent with the `camera_start` usage event. */
export declare const NATIVE_POSETRACKERNET_TRACK_BACKEND = "native-cpu";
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
    onReady?: (info: {
        backend: string;
        setup: PoseTrackerNetNativeSetup | null;
    }) => void;
    onSetup?: (info: PoseTrackerNetNativeSetupInfo) => void;
    onStats?: (stats: PoseTrackerNetNativeStats) => void;
    /** Initialization / error events for the host, as the WebView backend promotes the page's. */
    onTrackerEvent?: (event: PoseTrackerEvent) => void;
}
export declare class NativePoseTrackerNetBackend implements PoseBackend {
    readonly name = "native-posetrackernet";
    private attached;
    private instanceId;
    private subscriptions;
    /** True between the first pose of a camera start and its end. */
    private running;
    private lastPose;
    private setupInfo;
    private stats;
    private poseModelInfo;
    private reasons;
    private orderChecked;
    private readonly onDiagnostic;
    private readonly onAccelerationChange;
    private onPose;
    private onReady;
    private onSetup;
    private onStats;
    private onError;
    private readonly onTrackerEvent;
    constructor(options?: NativePoseTrackerNetBackendOptions);
    init(_options: PoseBackendInitOptions): Promise<void>;
    /**
     * Nothing to warm from JavaScript: the core fetches the model, measures the
     * phone and opens the camera when the camera view mounts. Resolves at once,
     * so `preload()` reaches `ready` without a hidden warmer.
     */
    warmup(): Promise<void>;
    /** The camera lives in the native view: returns the last pose, for API compatibility. */
    estimatePose(_frame: PoseInputFrame): Promise<Pose | null>;
    dispose(): Promise<void>;
    getAcceleration(): AccelerationDiagnostics | null;
    /** Build + licence notice of the model the core loaded; null until it is loaded. */
    getPoseModelInfo(): PoseModelInfo | null;
    /** The set-up in use and why; null until the model is loaded. */
    getSetupInfo(): PoseTrackerNetNativeSetupInfo | null;
    /** Last one-second stats of the core; null before the first second. */
    getStats(): PoseTrackerNetNativeStats | null;
    getLastPose(): Pose | null;
    isAttached(): boolean;
    /** True while the camera delivers poses. */
    isRunning(): boolean;
    setOnPose(handler: NativePoseTrackerNetBackendOptions['onPose']): void;
    setOnReady(handler: NativePoseTrackerNetBackendOptions['onReady']): void;
    /** Called when the model is loaded and each time the core changes its set-up. */
    setOnSetup(handler: NativePoseTrackerNetBackendOptions['onSetup']): void;
    /** Called once a second with the real rate and the model time. */
    setOnStats(handler: NativePoseTrackerNetBackendOptions['onStats']): void;
    /** Called when the core stops on an error, with the message of the `error` event sent. */
    setOnError(handler: ((message: string) => void) | undefined): void;
    /**
     * The native view calls this when it mounts (with the `instanceId` it gives
     * the native side) and when it unmounts. Events of another instance (an
     * earlier mount still shutting down) are ignored.
     */
    setAttached(attached: boolean, instanceId?: number): void;
    /**
     * A new start of the core for this view (mount, camera facing changed):
     * the next first pose reports `ready` again. Sends the page-parity
     * `initialization` event.
     */
    notifyStarting(): void;
    private createEmitter;
    private accepts;
    /** `PoseTrackerNetPose`. Public for tests. */
    handleNativePose(payload: NativePosePayload): void;
    /** `PoseTrackerNetSetup`. Public for tests. */
    handleNativeSetup(payload: NativeSetupPayload): void;
    /** `PoseTrackerNetStats`. Public for tests. */
    handleNativeStats(payload: NativeStatsPayload): void;
    /** `PoseTrackerNetError`: the core has stopped. Public for tests. Returns the event it sent. */
    handleNativeError(payload: NativeErrorPayload): PoseTrackerEvent | null;
}
export declare function isNativePoseTrackerNetBackend(backend: PoseBackend): backend is NativePoseTrackerNetBackend;
