/**
 * Pose-model selection for the offline SDK.
 *
 * Default is bundled MoveNet SinglePose Lightning (no network).
 * `blazepose` is opt-in and loads `@tensorflow-models/pose-detection` from
 * CDN inside the WebView — same detector path as the light SDK. The npm
 * package still ships unused MoveNet weights in that mode; hosts should
 * switch to `@pose-tracker/react-native-pose-estimation-light`.
 */
/** pose-detection UMD pin (BlazePose CDN). Matches the light SDK. */
export declare const ONLINE_POSE_DETECTION_VERSION = "2.1.3";
/** Docs API / Front `model` query aliases. */
export type PoseModelAlias = 'movenet' | 'movenet-singlepose-lightning' | 'lightning' | 'blazepose' | 'posetrackernet' | 'posetrackernet-lite' | 'posetrackernet-ultra'
/** Former name of 'posetrackernet-ultra', still accepted. */
 | 'posetrackernet-full' | (string & {});
export type PoseModelKind = 'movenet-graph' | 'blazepose' | 'posetrackernet';
export interface ResolvePoseModelOptions {
    /**
     * Docs API `model` query parity (`movenet` default, `blazepose`).
     * `posetrackernet` (aliases `posetrackernet-lite`, `posetrackernet-ultra`)
     * selects PoseTrackerNet: online only, needs an API key.
     * Unknown values throw.
     */
    model?: PoseModelAlias;
}
export interface ResolvedPoseModel {
    modelId: string;
    kind: PoseModelKind;
    /** Set when kind is `posetrackernet`. */
    variant?: PoseTrackerNetVariant;
}
/**
 * Metro / logcat warning when BlazePose is selected on this (offline) package.
 * The model is fetched from the network; bundled MoveNet is unused.
 */
export declare const BLAZEPOSE_ON_OFFLINE_SDK_WARNING: string;
export declare function defaultPoseDetectionCdnUrl(cdnBase?: string, version?: string): string;
/**
 * Resolve which pose model the offline WebView should run.
 * Default: bundled MoveNet. `blazepose` requires network for pose-detection.
 */
export declare function resolvePoseModel(options?: ResolvePoseModelOptions): ResolvedPoseModel;
/** PoseTrackerNet network size. Plain `posetrackernet` is `lite`. */
export type PoseTrackerNetVariant = 'lite' | 'ultra';
/** LiteRT.js pin: loaded from the CDN at run time, only when PoseTrackerNet is selected. */
export declare const POSETRACKERNET_LITERT_VERSION = "2.6.0";
export declare const POSETRACKERNET_LITERT_URL = "https://cdn.jsdelivr.net/npm/@litertjs/core@2.6.0/+esm";
export declare const POSETRACKERNET_LITERT_WASM_URL = "https://cdn.jsdelivr.net/npm/@litertjs/core@2.6.0/wasm/";
/** PoseTracker API route that grants the model to an API token (`POST`). */
export declare const POSETRACKERNET_MODEL_PATH = "/api/sdk/pose-model";
/** Number of keypoints: the 17 COCO points of MoveNet first, then 22 more. */
export declare const POSETRACKERNET_KEYPOINT_COUNT = 39;
/** A keypoint under this score is sent with a score of 0 (not shown, not used). */
export declare const POSETRACKERNET_MIN_SCORE = 0.7;
/**
 * Thrown (and emitted as an `error` event, code `invalid_token`) when
 * PoseTrackerNet is selected without an API key. There is no silent fallback
 * to MoveNet and no offline / embedded mode for this model.
 */
export declare const POSETRACKERNET_NEEDS_API_KEY_MESSAGE: string;
/** Licence summary. The API returns the authoritative notice with every model grant. */
export declare const POSETRACKERNET_LICENSE_NOTICE: string;
/** Credit line to show where your app credits its parts. */
export declare const POSETRACKERNET_ATTRIBUTION = "Pose estimation by PoseTrackerNet \u2014 posetracker.com";
/** What the WebView page needs to fetch and run PoseTrackerNet. Never persisted. */
export interface PoseTrackerNetRuntimeConfig {
    variant: PoseTrackerNetVariant;
    /** `<PoseTracker API base>/api/sdk/pose-model`. */
    endpoint: string;
    /** PoseTracker API key. Lives in memory only (page closure). */
    token: string;
    litertUrl: string;
    litertWasmUrl: string;
}
/** Licence and build of the model actually loaded (from the API grant). */
export interface PoseModelInfo {
    modelId: string;
    name: string;
    version: string | null;
    variant: string | null;
    precision: string | null;
    /** WebView: `webgpu` or `wasm`. Native backend: `cpu`. */
    accelerator: string | null;
    keypoints: number;
    /**
     * Which backend runs the model: `webview` (LiteRT.js in the page) or
     * `native` (the native module of a development / production build).
     */
    backend?: 'webview' | 'native';
    /** Native backend only: side of the picture given to the model, in pixels. */
    inputSize?: number;
    /** Native backend only: CPU threads the model runs on. */
    threads?: number;
    license: {
        name: string | null;
        notice: string;
        attribution: string | null;
        url: string | null;
    };
}
/** `posetrackernet` / `posetrackernet-lite` → lite, `posetrackernet-ultra` (former name `posetrackernet-full`) → ultra, else null. */
export declare function poseTrackerNetVariant(model: string | null | undefined): PoseTrackerNetVariant | null;
export declare function isPoseTrackerNetModel(model: string | null | undefined): boolean;
/** Model-grant endpoint on the same API base as the `/api/sdk/configure` handshake. */
export declare function poseTrackerNetEndpoint(baseUrl: string): string;
/**
 * Page config for PoseTrackerNet. Throws {@link POSETRACKERNET_NEEDS_API_KEY_MESSAGE}
 * without an API key.
 */
export declare function buildPoseTrackerNetRuntimeConfig(variant: PoseTrackerNetVariant, options: {
    apiToken?: string | null;
    baseUrl?: string | null;
}): PoseTrackerNetRuntimeConfig;
