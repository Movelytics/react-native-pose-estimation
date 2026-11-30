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
export const ONLINE_POSE_DETECTION_VERSION = '2.1.3';

const JSDELIVR = 'https://cdn.jsdelivr.net/npm';

/** Docs API / Front `model` query aliases. */
export type PoseModelAlias =
  | 'movenet'
  | 'movenet-singlepose-lightning'
  | 'lightning'
  | 'blazepose'
  | 'posetrackernet'
  | 'posetrackernet-lite'
  | 'posetrackernet-ultra'
  /** Former name of 'posetrackernet-ultra', still accepted. */
  | 'posetrackernet-full'
  | (string & {});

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
export const BLAZEPOSE_ON_OFFLINE_SDK_WARNING =
  'model=blazepose loads BlazePose from the network (CDN @tensorflow-models/pose-detection). ' +
  'This package (@pose-tracker/react-native-pose-estimation) still ships bundled MoveNet ' +
  'for offline use, which is unused in this mode and inflates the app. Switch to ' +
  '@pose-tracker/react-native-pose-estimation-light if you do not need offline MoveNet.';

export function defaultPoseDetectionCdnUrl(
  cdnBase: string = JSDELIVR,
  version: string = ONLINE_POSE_DETECTION_VERSION,
): string {
  const base = cdnBase.replace(/\/$/, '');
  return `${base}/@tensorflow-models/pose-detection@${version}/dist/pose-detection.min.js`;
}

/**
 * Resolve which pose model the offline WebView should run.
 * Default: bundled MoveNet. `blazepose` requires network for pose-detection.
 */
export function resolvePoseModel(options: ResolvePoseModelOptions = {}): ResolvedPoseModel {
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
  throw new Error(
    `Unknown model "${options.model}". Use "movenet" (default, bundled offline), "blazepose" (CDN, requires network) ` +
      'or "posetrackernet" (online, requires an API key).',
  );
}

// ---------------------------------------------------------------------------
// PoseTrackerNet (optional, online only)
// ---------------------------------------------------------------------------

/** PoseTrackerNet network size. Plain `posetrackernet` is `lite`. */
export type PoseTrackerNetVariant = 'lite' | 'ultra';

/** LiteRT.js pin: loaded from the CDN at run time, only when PoseTrackerNet is selected. */
export const POSETRACKERNET_LITERT_VERSION = '2.6.0';
export const POSETRACKERNET_LITERT_URL =
  `https://cdn.jsdelivr.net/npm/@litertjs/core@${POSETRACKERNET_LITERT_VERSION}/+esm`;
export const POSETRACKERNET_LITERT_WASM_URL =
  `https://cdn.jsdelivr.net/npm/@litertjs/core@${POSETRACKERNET_LITERT_VERSION}/wasm/`;

/** PoseTracker API route that grants the model to an API token (`POST`). */
export const POSETRACKERNET_MODEL_PATH = '/api/sdk/pose-model';

/** Number of keypoints: the 17 COCO points of MoveNet first, then 22 more. */
export const POSETRACKERNET_KEYPOINT_COUNT = 39;

/** A keypoint under this score is sent with a score of 0 (not shown, not used). */
export const POSETRACKERNET_MIN_SCORE = 0.7;

/**
 * Thrown (and emitted as an `error` event, code `invalid_token`) when
 * PoseTrackerNet is selected without an API key. There is no silent fallback
 * to MoveNet and no offline / embedded mode for this model.
 */
export const POSETRACKERNET_NEEDS_API_KEY_MESSAGE =
  'PoseTrackerNet needs an API key and an internet connection; ' +
  'keypoints with the default model stay free / offline. ' +
  'Pass your PoseTracker API key to the client (free plan included), or remove model: "posetrackernet".';

/** Licence summary. The API returns the authoritative notice with every model grant. */
export const POSETRACKERNET_LICENSE_NOTICE =
  'PoseTrackerNet © PoseTracker. Proprietary model, not open source: ' +
  'no redistribution, retraining, distillation or use in a competing SDK; commercial use requires a paid plan (Developer or above) or a written agreement from PoseTracker. ' +
  'Use subject to the PoseTrackerNet licence.';

/** Credit line to show where your app credits its parts. */
export const POSETRACKERNET_ATTRIBUTION = 'Pose estimation by PoseTrackerNet — posetracker.com';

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
export function poseTrackerNetVariant(model: string | null | undefined): PoseTrackerNetVariant | null {
  const key = (model ?? '').trim().toLowerCase();
  if (key === 'posetrackernet' || key === 'posetrackernet-lite') return 'lite';
  if (key === 'posetrackernet-ultra' || key === 'posetrackernet-full') return 'ultra';
  return null;
}

export function isPoseTrackerNetModel(model: string | null | undefined): boolean {
  return poseTrackerNetVariant(model) !== null;
}

/** Model-grant endpoint on the same API base as the `/api/sdk/configure` handshake. */
export function poseTrackerNetEndpoint(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${POSETRACKERNET_MODEL_PATH}`;
}

/**
 * Page config for PoseTrackerNet. Throws {@link POSETRACKERNET_NEEDS_API_KEY_MESSAGE}
 * without an API key.
 */
export function buildPoseTrackerNetRuntimeConfig(
  variant: PoseTrackerNetVariant,
  options: { apiToken?: string | null; baseUrl?: string | null },
): PoseTrackerNetRuntimeConfig {
  const token = typeof options.apiToken === 'string' ? options.apiToken.trim() : '';
  const baseUrl = typeof options.baseUrl === 'string' ? options.baseUrl.trim() : '';
  if (!token || !baseUrl) {
    throw new Error(POSETRACKERNET_NEEDS_API_KEY_MESSAGE);
  }
  return {
    variant,
    endpoint: poseTrackerNetEndpoint(baseUrl),
    token,
    litertUrl: POSETRACKERNET_LITERT_URL,
    litertWasmUrl: POSETRACKERNET_LITERT_WASM_URL,
  };
}
