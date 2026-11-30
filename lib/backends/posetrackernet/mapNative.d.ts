/**
 * Pure mapping between the PoseTrackerNet native cores and this SDK's own
 * conventions. No React Native import: everything here runs in Node tests.
 *
 * The rule: an app must receive from the native backend exactly what it
 * receives from the WebView page (`ptnPublish` in runtime/pose-runtime.js)
 * for the same picture.
 */
import { type Pose } from '../../types/pose';
import type { ErrorEvent } from '../../types/events';
import { type SkeletonDefinition } from '../../types/skeleton';
import { type PoseTrackerNetVariant } from '../../models/poseModels';
/** What the native core is asked to run: `auto` lets it measure the phone and choose. */
export type PoseTrackerNetNativeVariant = 'auto' | PoseTrackerNetVariant;
/**
 * Model alias -> native variant. Plain `posetrackernet` is `auto` here (the
 * core measures the phone and takes the richest set-up that holds the
 * camera's rate); `-lite` / `-ultra` force one. This differs from the WebView
 * path, where plain `posetrackernet` is `lite`. Null for another model.
 */
export declare function poseTrackerNetNativeVariant(model: string | null | undefined): PoseTrackerNetNativeVariant | null;
/** `PoseTrackerNetPose` event, as sent by both platforms. */
export interface NativePosePayload {
    /** `config.instanceId` of the view that sent it. */
    id?: number;
    /** x, y, score of the 39 keypoints, flat, in pixels of the upright camera picture, NOT mirrored. */
    k: readonly number[];
    /** Size of the upright camera picture. */
    w: number;
    h: number;
    /** True with the front camera (its preview is shown as a mirror). */
    mirrored: boolean;
    inferenceMs: number;
    /** Wall clock of the phone, in milliseconds. */
    timestampMs: number;
    /** Size of the native view: the preview is cropped to fill it. */
    viewWidth: number;
    viewHeight: number;
}
export interface NativePoseResult {
    pose: Pose;
    inferenceTimeMs: number;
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
export declare function poseFromNativePayload(payload: NativePosePayload | null | undefined): NativePoseResult | null;
/**
 * True when the native side sends its keypoints in the order this SDK
 * publishes. The names are constants of the native module.
 */
export declare function nativeKeypointOrderMatches(names: readonly string[] | null | undefined): boolean;
/** How the native core runs the model. */
export interface PoseTrackerNetNativeSetup {
    variant: PoseTrackerNetVariant;
    /** Side of the picture given to the model, in pixels. */
    inputSize: number;
    /** CPU threads. */
    threads: number;
}
/** `PoseTrackerNetSetup` event: the model is loaded, or the core changed its set-up. */
export interface NativeSetupPayload {
    id?: number;
    setup: PoseTrackerNetNativeSetup;
    /** One sentence: measured, remembered, set by the app, one step down / up. */
    reason: string;
    /** Model time alone on this phone for each set-up measured, in ms (`"lite/192/2"` keys). */
    timingsMs?: Record<string, number>;
    model?: {
        name: string;
        version: string;
        variant: string;
        inputSize: number;
        threads: number;
        licenseNotice: string;
        attribution: string;
        licenseUrl: string;
    };
}
/** `PoseTrackerNetStats` event, once a second. */
export interface NativeStatsPayload {
    id?: number;
    /** Pictures read per second. */
    picturesPerSecond: number;
    /** Pictures the camera gave per second (0 when the platform does not count them). */
    cameraPicturesPerSecond: number;
    /** Median time of the model on a picture, in ms. */
    modelMs: number;
    setup: PoseTrackerNetNativeSetup;
}
export declare function describeNativeSetup(setup: PoseTrackerNetNativeSetup | null | undefined): string;
/** Error kinds, the same strings on both platforms. */
export type NativeErrorKind = 'ApiKeyMissing' | 'ApiKeyRefused' | 'Network' | 'Server' | 'ModelFile' | 'Engine' | 'Camera';
/** `PoseTrackerNetError` event: the core has stopped. */
export interface NativeErrorPayload {
    id?: number;
    kind: NativeErrorKind | (string & {});
    message: string;
    /** HTTP status, when the API answered with an error. */
    status?: number;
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
export declare function errorEventFromNative(payload: NativeErrorPayload | null | undefined): ErrorEvent;
/** What the native overlay draws. Sizes in density-independent points (CSS px of the page). */
export interface NativeSkeletonSpec {
    /** Flat index pairs into the 39 keypoints. */
    lines: number[];
    /** Indices of the keypoints that get a circle. */
    points: number[];
    lineColor: string;
    lineWidth: number;
    fillColor: string;
    strokeColor: string;
    strokeWidth: number;
    radius: number;
}
/**
 * The skeleton to draw: the app's custom definition when it is usable (same
 * test as the page's `activeSkeleton`), the model's own skeleton otherwise.
 */
export declare function activeNativeSkeleton(definition: SkeletonDefinition | null | undefined): SkeletonDefinition;
/**
 * SDK skeleton definition -> what the native overlay draws, with the page's
 * rules (`drawSkeletonDisplay`): lines by name pair, circles for the listed
 * keypoints, and its defaults for a missing colour or size. Names this model
 * does not have (and their lines) are left out. `keypoint_angles` is not
 * drawn natively.
 */
export declare function nativeSkeletonSpec(definition: SkeletonDefinition): NativeSkeletonSpec;
