"use strict";
/**
 * Pure mapping between the PoseTrackerNet native cores and this SDK's own
 * conventions. No React Native import: everything here runs in Node tests.
 *
 * The rule: an app must receive from the native backend exactly what it
 * receives from the WebView page (`ptnPublish` in runtime/pose-runtime.js)
 * for the same picture.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.poseTrackerNetNativeVariant = poseTrackerNetNativeVariant;
exports.poseFromNativePayload = poseFromNativePayload;
exports.nativeKeypointOrderMatches = nativeKeypointOrderMatches;
exports.describeNativeSetup = describeNativeSetup;
exports.errorEventFromNative = errorEventFromNative;
exports.activeNativeSkeleton = activeNativeSkeleton;
exports.nativeSkeletonSpec = nativeSkeletonSpec;
const pose_1 = require("../../types/pose");
const skeleton_1 = require("../../types/skeleton");
const poseModels_1 = require("../../models/poseModels");
/**
 * Model alias -> native variant. Plain `posetrackernet` is `auto` here (the
 * core measures the phone and takes the richest set-up that holds the
 * camera's rate); `-lite` / `-ultra` force one. This differs from the WebView
 * path, where plain `posetrackernet` is `lite`. Null for another model.
 */
function poseTrackerNetNativeVariant(model) {
    const key = (model ?? '').trim().toLowerCase();
    if (key === 'posetrackernet')
        return 'auto';
    if (key === 'posetrackernet-lite')
        return 'lite';
    if (key === 'posetrackernet-ultra' || key === 'posetrackernet-full')
        return 'ultra';
    return null;
}
const KEYPOINT_COUNT = pose_1.POSETRACKERNET_KEYPOINT_NAMES.length;
const COCO_COUNT = pose_1.COCO_KEYPOINT_NAMES.length;
function clamp01(v) {
    return Math.min(1, Math.max(0, v));
}
/**
 * Native pose -> SDK `Pose`, with the conventions of the WebView path:
 * - 39 keypoints, the 17 COCO points first, in `POSETRACKERNET_KEYPOINT_NAMES` order;
 * - x / y normalized to [0, 1] over the DISPLAYED picture (the preview fills
 *   the view and is cropped, like `object-fit: cover`), clamped;
 * - x mirrored with the front camera (`x = 1 - x`), so that it matches the
 *   mirrored preview;
 * - a keypoint that is not shown keeps its place with `score: 0`;
 * - pose score = mean over the 17 COCO points (zeros included).
 * Returns null for a payload that is not a pose of this model.
 */
function poseFromNativePayload(payload) {
    if (!payload || !Array.isArray(payload.k) || payload.k.length < KEYPOINT_COUNT * 3)
        return null;
    const w = payload.w > 0 ? payload.w : 1;
    const h = payload.h > 0 ? payload.h : 1;
    // Without a laid-out view (0 x 0) the picture itself is the reference.
    const viewW = payload.viewWidth > 0 ? payload.viewWidth : w;
    const viewH = payload.viewHeight > 0 ? payload.viewHeight : h;
    const scale = Math.max(viewW / w, viewH / h);
    const ox = (viewW - w * scale) / 2;
    const oy = (viewH - h * scale) / 2;
    const mirrored = payload.mirrored === true;
    const keypoints = new Array(KEYPOINT_COUNT);
    let scoreSum = 0;
    for (let i = 0; i < KEYPOINT_COUNT; i++) {
        const x = Number(payload.k[3 * i]) || 0;
        const y = Number(payload.k[3 * i + 1]) || 0;
        const rawScore = Number(payload.k[3 * i + 2]);
        const score = rawScore > 0 ? rawScore : 0;
        let nx = (x * scale + ox) / viewW;
        const ny = (y * scale + oy) / viewH;
        if (mirrored)
            nx = 1 - nx;
        if (i < COCO_COUNT)
            scoreSum += score;
        keypoints[i] = {
            name: pose_1.POSETRACKERNET_KEYPOINT_NAMES[i],
            x: clamp01(nx),
            y: clamp01(ny),
            score,
        };
    }
    return {
        pose: {
            keypoints,
            score: scoreSum / COCO_COUNT,
            timestampMs: payload.timestampMs > 0 ? payload.timestampMs : Date.now(),
        },
        inferenceTimeMs: Number(payload.inferenceMs) || 0,
    };
}
/**
 * True when the native side sends its keypoints in the order this SDK
 * publishes. The names are constants of the native module.
 */
function nativeKeypointOrderMatches(names) {
    if (!names)
        return true; // older native build without the constant: nothing to compare
    return (names.length === KEYPOINT_COUNT &&
        pose_1.POSETRACKERNET_KEYPOINT_NAMES.every((name, i) => names[i] === name));
}
function describeNativeSetup(setup) {
    return setup ? `${setup.variant}/${setup.inputSize}/${setup.threads}` : '?';
}
/**
 * Native typed error -> the SDK's existing `error` event:
 * - no key: `invalid_token` with the same message as the WebView path;
 * - key refused by the API (401 / 403): `invalid_token`;
 * - quota (429): `quota_exceeded`;
 * - API or model file unreachable: `network`;
 * - damaged or undecryptable file: `integrity_check_failed`;
 * - other API answers, interpreter: `model_load_failed`;
 * - camera (permission, hardware): `webview_error`, the code the WebView path
 *   gives for a camera failure of this same component.
 */
function errorEventFromNative(payload) {
    const kind = payload?.kind ?? '';
    const message = typeof payload?.message === 'string' && payload.message.trim().length > 0
        ? payload.message
        : 'PoseTrackerNet native backend error';
    const status = typeof payload?.status === 'number' ? payload.status : null;
    if (kind === 'ApiKeyMissing') {
        return { type: 'error', code: 'invalid_token', message: poseModels_1.POSETRACKERNET_NEEDS_API_KEY_MESSAGE };
    }
    if (status === 429)
        return { type: 'error', code: 'quota_exceeded', message };
    if (kind === 'ApiKeyRefused' || status === 401 || status === 403) {
        return { type: 'error', code: 'invalid_token', message };
    }
    if (kind === 'Network')
        return { type: 'error', code: 'network', message };
    if (kind === 'ModelFile')
        return { type: 'error', code: 'integrity_check_failed', message };
    if (kind === 'Camera')
        return { type: 'error', code: 'webview_error', message };
    if (kind === 'Server' || kind === 'Engine')
        return { type: 'error', code: 'model_load_failed', message };
    return { type: 'error', code: 'internal', message };
}
function size(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
}
/**
 * The skeleton to draw: the app's custom definition when it is usable (same
 * test as the page's `activeSkeleton`), the model's own skeleton otherwise.
 */
function activeNativeSkeleton(definition) {
    if (definition && Array.isArray(definition.keypoint_lines) && definition.circles && definition.lines) {
        return definition;
    }
    return skeleton_1.POSETRACKERNET_SKELETON_DEFINITION;
}
/**
 * SDK skeleton definition -> what the native overlay draws, with the page's
 * rules (`drawSkeletonDisplay`): lines by name pair, circles for the listed
 * keypoints, and its defaults for a missing colour or size. Names this model
 * does not have (and their lines) are left out. `keypoint_angles` is not
 * drawn natively.
 */
function nativeSkeletonSpec(definition) {
    const index = new Map(pose_1.POSETRACKERNET_KEYPOINT_NAMES.map((name, i) => [name, i]));
    const lines = [];
    for (const line of definition.keypoint_lines ?? []) {
        const pair = String(line).split('||');
        if (pair.length < 2)
            continue;
        const a = index.get(pair[0]);
        const b = index.get(pair[1]);
        if (a === undefined || b === undefined)
            continue;
        lines.push(a, b);
    }
    const points = [];
    for (const name of definition.keypoints ?? pose_1.COCO_KEYPOINT_NAMES) {
        const i = index.get(name);
        if (i !== undefined && !points.includes(i))
            points.push(i);
    }
    return {
        lines,
        points,
        lineColor: definition.lines?.lineStrokeColor || '#010A73',
        lineWidth: size(definition.lines?.strokeWidth, 4),
        fillColor: definition.circles?.circleFillColor || '#010A73',
        strokeColor: definition.circles?.circleStrokeColor || '#FFC300',
        strokeWidth: size(definition.circles?.strokeWidth, 4),
        radius: size(definition.circles?.radius, 8),
    };
}
