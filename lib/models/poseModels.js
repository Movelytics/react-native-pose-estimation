"use strict";
/**
 * Pose-model selection for the offline SDK.
 *
 * Default is bundled MoveNet SinglePose Lightning (no network).
 * `blazepose` is opt-in and loads `@tensorflow-models/pose-detection` from
 * CDN inside the WebView — same detector path as the light SDK. The npm
 * package still ships unused MoveNet weights in that mode; hosts should
 * switch to `@pose-tracker/react-native-pose-estimation-light`.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.POSETRACKERNET_ATTRIBUTION = exports.POSETRACKERNET_LICENSE_NOTICE = exports.POSETRACKERNET_NEEDS_API_KEY_MESSAGE = exports.POSETRACKERNET_MIN_SCORE = exports.POSETRACKERNET_KEYPOINT_COUNT = exports.POSETRACKERNET_MODEL_PATH = exports.POSETRACKERNET_LITERT_WASM_URL = exports.POSETRACKERNET_LITERT_URL = exports.POSETRACKERNET_LITERT_VERSION = exports.BLAZEPOSE_ON_OFFLINE_SDK_WARNING = exports.ONLINE_POSE_DETECTION_VERSION = void 0;
exports.defaultPoseDetectionCdnUrl = defaultPoseDetectionCdnUrl;
exports.resolvePoseModel = resolvePoseModel;
exports.poseTrackerNetVariant = poseTrackerNetVariant;
exports.isPoseTrackerNetModel = isPoseTrackerNetModel;
exports.poseTrackerNetEndpoint = poseTrackerNetEndpoint;
exports.buildPoseTrackerNetRuntimeConfig = buildPoseTrackerNetRuntimeConfig;
/** pose-detection UMD pin (BlazePose CDN). Matches the light SDK. */
exports.ONLINE_POSE_DETECTION_VERSION = '2.1.3';
const JSDELIVR = 'https://cdn.jsdelivr.net/npm';
/**
 * Metro / logcat warning when BlazePose is selected on this (offline) package.
 * The model is fetched from the network; bundled MoveNet is unused.
 */
exports.BLAZEPOSE_ON_OFFLINE_SDK_WARNING = 'model=blazepose loads BlazePose from the network (CDN @tensorflow-models/pose-detection). ' +
    'This package (@pose-tracker/react-native-pose-estimation) still ships bundled MoveNet ' +
    'for offline use, which is unused in this mode and inflates the app. Switch to ' +
    '@pose-tracker/react-native-pose-estimation-light if you do not need offline MoveNet.';
function defaultPoseDetectionCdnUrl(cdnBase = JSDELIVR, version = exports.ONLINE_POSE_DETECTION_VERSION) {
    const base = cdnBase.replace(/\/$/, '');
    return `${base}/@tensorflow-models/pose-detection@${version}/dist/pose-detection.min.js`;
}
/**
 * Resolve which pose model the offline WebView should run.
 * Default: bundled MoveNet. `blazepose` requires network for pose-detection.
 */
function resolvePoseModel(options = {}) {
    const key = (options.model ?? 'movenet').trim().toLowerCase();
    if (key === '' || key === 'movenet' || key === 'movenet-singlepose-lightning' || key === 'lightning') {
        return { modelId: 'movenet-singlepose-lightning', kind: 'movenet-graph' };
    }
    if (key === 'blazepose') {
        return { modelId: 'blazepose', kind: 'blazepose' };
    }
    const variant = poseTrackerNetVariant(key);
    if (variant) {
        return { modelId: `posetrackernet-${variant}`, kind: 'posetrackernet', variant };
    }
    throw new Error(`Unknown model "${options.model}". Use "movenet" (default, bundled offline), "blazepose" (CDN, requires network) ` +
        'or "posetrackernet" (online, requires an API key).');
}
/** LiteRT.js pin: loaded from the CDN at run time, only when PoseTrackerNet is selected. */
exports.POSETRACKERNET_LITERT_VERSION = '2.6.0';
exports.POSETRACKERNET_LITERT_URL = `https://cdn.jsdelivr.net/npm/@litertjs/core@${exports.POSETRACKERNET_LITERT_VERSION}/+esm`;
exports.POSETRACKERNET_LITERT_WASM_URL = `https://cdn.jsdelivr.net/npm/@litertjs/core@${exports.POSETRACKERNET_LITERT_VERSION}/wasm/`;
/** PoseTracker API route that grants the model to an API token (`POST`). */
exports.POSETRACKERNET_MODEL_PATH = '/api/sdk/pose-model';
/** Number of keypoints: the 17 COCO points of MoveNet first, then 22 more. */
exports.POSETRACKERNET_KEYPOINT_COUNT = 39;
/** A keypoint under this score is sent with a score of 0 (not shown, not used). */
exports.POSETRACKERNET_MIN_SCORE = 0.7;
/**
 * Thrown (and emitted as an `error` event, code `invalid_token`) when
 * PoseTrackerNet is selected without an API key. There is no silent fallback
 * to MoveNet and no offline / embedded mode for this model.
 */
exports.POSETRACKERNET_NEEDS_API_KEY_MESSAGE = 'PoseTrackerNet needs an API key and an internet connection; ' +
    'keypoints with the default model stay free / offline. ' +
    'Pass your PoseTracker API key to the client (free plan included), or remove model: "posetrackernet".';
/** Licence summary. The API returns the authoritative notice with every model grant. */
exports.POSETRACKERNET_LICENSE_NOTICE = 'PoseTrackerNet © PoseTracker. Proprietary model, not open source: ' +
    'no redistribution, retraining, distillation or use in a competing SDK; commercial use requires a paid plan (Developer or above) or a written agreement from PoseTracker. ' +
    'Use subject to the PoseTrackerNet licence.';
/** Credit line to show where your app credits its parts. */
exports.POSETRACKERNET_ATTRIBUTION = 'Pose estimation by PoseTrackerNet — posetracker.com';
/** `posetrackernet` / `posetrackernet-lite` → lite, `posetrackernet-ultra` (former name `posetrackernet-full`) → ultra, else null. */
function poseTrackerNetVariant(model) {
    const key = (model ?? '').trim().toLowerCase();
    if (key === 'posetrackernet' || key === 'posetrackernet-lite')
        return 'lite';
    if (key === 'posetrackernet-ultra' || key === 'posetrackernet-full')
        return 'ultra';
    return null;
}
function isPoseTrackerNetModel(model) {
    return poseTrackerNetVariant(model) !== null;
}
/** Model-grant endpoint on the same API base as the `/api/sdk/configure` handshake. */
function poseTrackerNetEndpoint(baseUrl) {
    return `${baseUrl.replace(/\/+$/, '')}${exports.POSETRACKERNET_MODEL_PATH}`;
}
/**
 * Page config for PoseTrackerNet. Throws {@link POSETRACKERNET_NEEDS_API_KEY_MESSAGE}
 * without an API key.
 */
function buildPoseTrackerNetRuntimeConfig(variant, options) {
    const token = typeof options.apiToken === 'string' ? options.apiToken.trim() : '';
    const baseUrl = typeof options.baseUrl === 'string' ? options.baseUrl.trim() : '';
    if (!token || !baseUrl) {
        throw new Error(exports.POSETRACKERNET_NEEDS_API_KEY_MESSAGE);
    }
    return {
        variant,
        endpoint: poseTrackerNetEndpoint(baseUrl),
        token,
        litertUrl: exports.POSETRACKERNET_LITERT_URL,
        litertWasmUrl: exports.POSETRACKERNET_LITERT_WASM_URL,
    };
}
