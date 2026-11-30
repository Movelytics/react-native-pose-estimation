"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.NativePoseTrackerNetBackend = exports.NATIVE_POSETRACKERNET_TRACK_BACKEND = exports.NATIVE_POSETRACKERNET_BACKEND_NAME = void 0;
exports.isNativePoseTrackerNetBackend = isNativePoseTrackerNetBackend;
const poseModels_1 = require("../../models/poseModels");
const mapNative_1 = require("./mapNative");
const nativeModule_1 = require("./nativeModule");
/** Name of this backend (`client.getBackend().name`). */
exports.NATIVE_POSETRACKERNET_BACKEND_NAME = 'native-posetrackernet';
/** Label sent with the `camera_start` usage event. */
exports.NATIVE_POSETRACKERNET_TRACK_BACKEND = 'native-cpu';
class NativePoseTrackerNetBackend {
    constructor(options = {}) {
        this.name = exports.NATIVE_POSETRACKERNET_BACKEND_NAME;
        this.attached = false;
        this.instanceId = null;
        this.subscriptions = [];
        /** True between the first pose of a camera start and its end. */
        this.running = false;
        this.lastPose = null;
        this.setupInfo = null;
        this.stats = null;
        this.poseModelInfo = null;
        this.reasons = [];
        this.orderChecked = false;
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
    async init(_options) {
        this.onDiagnostic?.('[posetracker] NativePoseTrackerNetBackend.init: the native core loads the model when the camera view mounts');
    }
    /**
     * Nothing to warm from JavaScript: the core fetches the model, measures the
     * phone and opens the camera when the camera view mounts. Resolves at once,
     * so `preload()` reaches `ready` without a hidden warmer.
     */
    async warmup() { }
    /** The camera lives in the native view: returns the last pose, for API compatibility. */
    async estimatePose(_frame) {
        return this.lastPose;
    }
    async dispose() {
        this.setAttached(false);
        this.lastPose = null;
        this.setupInfo = null;
        this.stats = null;
        this.poseModelInfo = null;
        this.reasons = [];
    }
    getAcceleration() {
        if (!this.setupInfo)
            return null;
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
                `backend=${this.name} set-up=${(0, mapNative_1.describeNativeSetup)(setup)} (${this.setupInfo.reason})`,
            ],
        };
    }
    // -------------------------------------------------------------------------
    // What the client and the app read
    // -------------------------------------------------------------------------
    /** Build + licence notice of the model the core loaded; null until it is loaded. */
    getPoseModelInfo() {
        return this.poseModelInfo;
    }
    /** The set-up in use and why; null until the model is loaded. */
    getSetupInfo() {
        return this.setupInfo;
    }
    /** Last one-second stats of the core; null before the first second. */
    getStats() {
        return this.stats;
    }
    getLastPose() {
        return this.lastPose;
    }
    isAttached() {
        return this.attached;
    }
    /** True while the camera delivers poses. */
    isRunning() {
        return this.running;
    }
    setOnPose(handler) {
        this.onPose = handler;
    }
    setOnReady(handler) {
        this.onReady = handler;
    }
    /** Called when the model is loaded and each time the core changes its set-up. */
    setOnSetup(handler) {
        this.onSetup = handler;
    }
    /** Called once a second with the real rate and the model time. */
    setOnStats(handler) {
        this.onStats = handler;
    }
    /** Called when the core stops on an error, with the message of the `error` event sent. */
    setOnError(handler) {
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
    setAttached(attached, instanceId) {
        for (const s of this.subscriptions) {
            try {
                s.remove();
            }
            catch {
                // Already removed.
            }
        }
        this.subscriptions = [];
        this.attached = attached;
        this.instanceId = attached ? (instanceId ?? null) : null;
        this.running = false;
        this.onDiagnostic?.(`[posetracker] NativePoseTrackerNetBackend attached=${attached}`);
        if (!attached)
            return;
        const emitter = this.createEmitter();
        if (!emitter)
            return;
        const on = (name, handler) => {
            this.subscriptions.push(emitter.addListener(name, handler));
        };
        on(nativeModule_1.POSETRACKERNET_NATIVE_EVENTS.pose, (p) => this.handleNativePose(p));
        on(nativeModule_1.POSETRACKERNET_NATIVE_EVENTS.setup, (p) => this.handleNativeSetup(p));
        on(nativeModule_1.POSETRACKERNET_NATIVE_EVENTS.stats, (p) => this.handleNativeStats(p));
        on(nativeModule_1.POSETRACKERNET_NATIVE_EVENTS.error, (p) => this.handleNativeError(p));
    }
    /**
     * A new start of the core for this view (mount, camera facing changed):
     * the next first pose reports `ready` again. Sends the page-parity
     * `initialization` event.
     */
    notifyStarting() {
        this.running = false;
        this.onTrackerEvent?.({
            type: 'initialization',
            step: 'loading_pose_model',
            message: 'loading pose model',
            ready: false,
        });
    }
    createEmitter() {
        const nativeModule = (0, nativeModule_1.getPoseTrackerNetNativeModule)();
        if (!nativeModule)
            return null;
        try {
            const rn = require('react-native');
            // iOS needs the module (it starts / stops observing); Android sends on
            // the device emitter, where a module without the two listener methods
            // would only log a warning.
            return new rn.NativeEventEmitter(rn.Platform.OS === 'ios' || typeof nativeModule.addListener === 'function' ? nativeModule : undefined);
        }
        catch (err) {
            this.onDiagnostic?.('[posetracker] PoseTrackerNet native events unavailable: ' +
                (err instanceof Error ? err.message : String(err)));
            return null;
        }
    }
    accepts(payload) {
        if (!this.attached || !payload)
            return false;
        return this.instanceId == null || payload.id == null || payload.id === this.instanceId;
    }
    /** `PoseTrackerNetPose`. Public for tests. */
    handleNativePose(payload) {
        if (!this.accepts(payload))
            return;
        if (!this.orderChecked) {
            this.orderChecked = true;
            if (!(0, mapNative_1.nativeKeypointOrderMatches)((0, nativeModule_1.getPoseTrackerNetNativeConstants)().keypointNames)) {
                const message = 'PoseTrackerNet native backend: the native keypoint order differs from this SDK version. ' +
                    'Rebuild the app so that the native code and the JavaScript come from the same package version.';
                this.reasons.push(message);
                this.onDiagnostic?.(`[posetracker] WARNING: ${message}`);
            }
        }
        const result = (0, mapNative_1.poseFromNativePayload)(payload);
        if (!result)
            return;
        this.lastPose = result.pose;
        if (!this.running) {
            this.running = true;
            this.onDiagnostic?.(`[posetracker] PoseTrackerNet native camera running set-up=${(0, mapNative_1.describeNativeSetup)(this.setupInfo?.setup)} ` +
                `picture=${payload.w}x${payload.h} mirrored=${payload.mirrored === true}`);
            this.onReady?.({ backend: exports.NATIVE_POSETRACKERNET_TRACK_BACKEND, setup: this.setupInfo?.setup ?? null });
            this.onTrackerEvent?.({ type: 'initialization', step: 'ready', message: 'running', ready: true });
        }
        this.onPose?.(result.pose, result.inferenceTimeMs);
    }
    /** `PoseTrackerNetSetup`. Public for tests. */
    handleNativeSetup(payload) {
        if (!this.accepts(payload) || !payload.setup)
            return;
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
                keypoints: poseModels_1.POSETRACKERNET_KEYPOINT_COUNT,
                backend: 'native',
                inputSize: setup.inputSize,
                threads: setup.threads,
                license: {
                    name: null,
                    notice: model.licenseNotice || poseModels_1.POSETRACKERNET_LICENSE_NOTICE,
                    attribution: model.attribution || null,
                    url: model.licenseUrl || null,
                },
            };
        }
        const timings = Object.entries(this.setupInfo.timingsMs)
            .map(([key, ms]) => `${key}=${Number(ms).toFixed(1)}`)
            .join(' ');
        this.onDiagnostic?.(`[posetracker] PoseTrackerNet native set-up ${(0, mapNative_1.describeNativeSetup)(setup)} (${this.setupInfo.reason})` +
            (timings ? ` timingsMs: ${timings}` : '') +
            (previous && !first ? ` previous=${(0, mapNative_1.describeNativeSetup)(previous)}` : ''));
        const info = this.poseModelInfo;
        if (first && info) {
            this.onDiagnostic?.(`[posetracker] pose model ${info.name} ${info.version ?? '?'} ` +
                `${info.variant ?? '?'}/${info.precision ?? '?'} on native cpu ` +
                `(${info.keypoints} keypoints) — licence: ${info.license.notice}` +
                (info.license.attribution ? ` Credit: "${info.license.attribution}".` : '') +
                (info.license.url ? ` ${info.license.url}` : ''));
            // The model is loaded; the core opens the camera next.
            this.onTrackerEvent?.({
                type: 'initialization',
                step: 'accessing_webcam',
                message: 'accessing webcam',
                ready: false,
            });
        }
        if (!first)
            this.reasons.push(`set-up ${(0, mapNative_1.describeNativeSetup)(setup)}: ${this.setupInfo.reason}`);
        this.onAccelerationChange?.('native-cpu');
        this.onSetup?.(this.setupInfo);
    }
    /** `PoseTrackerNetStats`. Public for tests. */
    handleNativeStats(payload) {
        if (!this.accepts(payload) || !payload.setup)
            return;
        const camera = Number(payload.cameraPicturesPerSecond);
        this.stats = {
            fps: Number(payload.picturesPerSecond) || 0,
            cameraFps: camera > 0 ? camera : null,
            medianInferenceMs: Number(payload.modelMs) || 0,
            setup: payload.setup,
            backend: exports.NATIVE_POSETRACKERNET_TRACK_BACKEND,
        };
        this.onDiagnostic?.(`[posetracker] PoseTrackerNet native stats fps=${this.stats.fps.toFixed(1)}` +
            (this.stats.cameraFps != null ? ` cameraFps=${this.stats.cameraFps.toFixed(1)}` : '') +
            ` modelMs=${this.stats.medianInferenceMs.toFixed(1)} set-up=${(0, mapNative_1.describeNativeSetup)(payload.setup)}`);
        this.onStats?.(this.stats);
    }
    /** `PoseTrackerNetError`: the core has stopped. Public for tests. Returns the event it sent. */
    handleNativeError(payload) {
        if (!this.accepts(payload))
            return null;
        const event = (0, mapNative_1.errorEventFromNative)(payload);
        this.running = false;
        this.reasons.push(`${payload.kind}: ${payload.message}`);
        this.onDiagnostic?.(`[posetracker] PoseTrackerNet native error kind=${payload.kind} code=${event.code}: ${event.message}`);
        this.onTrackerEvent?.(event);
        this.onError?.(event.message);
        return event;
    }
}
exports.NativePoseTrackerNetBackend = NativePoseTrackerNetBackend;
function isNativePoseTrackerNetBackend(backend) {
    return backend.name === exports.NATIVE_POSETRACKERNET_BACKEND_NAME;
}
