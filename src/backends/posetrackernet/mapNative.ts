/**
 * Pure mapping between the PoseTrackerNet native cores and this SDK's own
 * conventions. No React Native import: everything here runs in Node tests.
 *
 * The rule: an app must receive from the native backend exactly what it
 * receives from the WebView page (`ptnPublish` in runtime/pose-runtime.js)
 * for the same picture.
 */

import {
  COCO_KEYPOINT_NAMES,
  POSETRACKERNET_KEYPOINT_NAMES,
  type Pose,
} from '../../types/pose';
import type { ErrorEvent } from '../../types/events';
import {
  POSETRACKERNET_SKELETON_DEFINITION,
  type SkeletonDefinition,
} from '../../types/skeleton';
import {
  POSETRACKERNET_NEEDS_API_KEY_MESSAGE,
  type PoseTrackerNetVariant,
} from '../../models/poseModels';

// ---------------------------------------------------------------------------
// Variant
// ---------------------------------------------------------------------------

/** What the native core is asked to run: `auto` lets it measure the phone and choose. */
export type PoseTrackerNetNativeVariant = 'auto' | PoseTrackerNetVariant;

/**
 * Model alias -> native variant. Plain `posetrackernet` is `auto` here (the
 * core measures the phone and takes the richest set-up that holds the
 * camera's rate); `-lite` / `-ultra` force one. This differs from the WebView
 * path, where plain `posetrackernet` is `lite`. Null for another model.
 */
export function poseTrackerNetNativeVariant(
  model: string | null | undefined,
): PoseTrackerNetNativeVariant | null {
  const key = (model ?? '').trim().toLowerCase();
  if (key === 'posetrackernet') return 'auto';
  if (key === 'posetrackernet-lite') return 'lite';
  if (key === 'posetrackernet-ultra' || key === 'posetrackernet-full') return 'ultra';
  return null;
}

// ---------------------------------------------------------------------------
// Pose
// ---------------------------------------------------------------------------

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

const KEYPOINT_COUNT = POSETRACKERNET_KEYPOINT_NAMES.length;
const COCO_COUNT = COCO_KEYPOINT_NAMES.length;

function clamp01(v: number): number {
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
export function poseFromNativePayload(payload: NativePosePayload | null | undefined): NativePoseResult | null {
  if (!payload || !Array.isArray(payload.k) || payload.k.length < KEYPOINT_COUNT * 3) return null;
  const w = payload.w > 0 ? payload.w : 1;
  const h = payload.h > 0 ? payload.h : 1;
  // Without a laid-out view (0 x 0) the picture itself is the reference.
  const viewW = payload.viewWidth > 0 ? payload.viewWidth : w;
  const viewH = payload.viewHeight > 0 ? payload.viewHeight : h;
  const scale = Math.max(viewW / w, viewH / h);
  const ox = (viewW - w * scale) / 2;
  const oy = (viewH - h * scale) / 2;
  const mirrored = payload.mirrored === true;

  const keypoints: Pose['keypoints'] = new Array(KEYPOINT_COUNT);
  let scoreSum = 0;
  for (let i = 0; i < KEYPOINT_COUNT; i++) {
    const x = Number(payload.k[3 * i]) || 0;
    const y = Number(payload.k[3 * i + 1]) || 0;
    const rawScore = Number(payload.k[3 * i + 2]);
    const score = rawScore > 0 ? rawScore : 0;
    let nx = (x * scale + ox) / viewW;
    const ny = (y * scale + oy) / viewH;
    if (mirrored) nx = 1 - nx;
    if (i < COCO_COUNT) scoreSum += score;
    keypoints[i] = {
      name: POSETRACKERNET_KEYPOINT_NAMES[i]!,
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
export function nativeKeypointOrderMatches(names: readonly string[] | null | undefined): boolean {
  if (!names) return true; // older native build without the constant: nothing to compare
  return (
    names.length === KEYPOINT_COUNT &&
    POSETRACKERNET_KEYPOINT_NAMES.every((name, i) => names[i] === name)
  );
}

// ---------------------------------------------------------------------------
// Set-up, stats, model
// ---------------------------------------------------------------------------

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

export function describeNativeSetup(setup: PoseTrackerNetNativeSetup | null | undefined): string {
  return setup ? `${setup.variant}/${setup.inputSize}/${setup.threads}` : '?';
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Error kinds, the same strings on both platforms. */
export type NativeErrorKind =
  | 'ApiKeyMissing'
  | 'ApiKeyRefused'
  | 'Network'
  | 'Server'
  | 'ModelFile'
  | 'Engine'
  | 'Camera';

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
export function errorEventFromNative(payload: NativeErrorPayload | null | undefined): ErrorEvent {
  const kind = payload?.kind ?? '';
  const message =
    typeof payload?.message === 'string' && payload.message.trim().length > 0
      ? payload.message
      : 'PoseTrackerNet native backend error';
  const status = typeof payload?.status === 'number' ? payload.status : null;
  if (kind === 'ApiKeyMissing') {
    return { type: 'error', code: 'invalid_token', message: POSETRACKERNET_NEEDS_API_KEY_MESSAGE };
  }
  if (status === 429) return { type: 'error', code: 'quota_exceeded', message };
  if (kind === 'ApiKeyRefused' || status === 401 || status === 403) {
    return { type: 'error', code: 'invalid_token', message };
  }
  if (kind === 'Network') return { type: 'error', code: 'network', message };
  if (kind === 'ModelFile') return { type: 'error', code: 'integrity_check_failed', message };
  if (kind === 'Camera') return { type: 'error', code: 'webview_error', message };
  if (kind === 'Server' || kind === 'Engine') return { type: 'error', code: 'model_load_failed', message };
  return { type: 'error', code: 'internal', message };
}

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------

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

function size(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * The skeleton to draw: the app's custom definition when it is usable (same
 * test as the page's `activeSkeleton`), the model's own skeleton otherwise.
 */
export function activeNativeSkeleton(definition: SkeletonDefinition | null | undefined): SkeletonDefinition {
  if (definition && Array.isArray(definition.keypoint_lines) && definition.circles && definition.lines) {
    return definition;
  }
  return POSETRACKERNET_SKELETON_DEFINITION;
}

/**
 * SDK skeleton definition -> what the native overlay draws, with the page's
 * rules (`drawSkeletonDisplay`): lines by name pair, circles for the listed
 * keypoints, and its defaults for a missing colour or size. Names this model
 * does not have (and their lines) are left out. `keypoint_angles` is not
 * drawn natively.
 */
export function nativeSkeletonSpec(definition: SkeletonDefinition): NativeSkeletonSpec {
  const index = new Map<string, number>(POSETRACKERNET_KEYPOINT_NAMES.map((name, i) => [name, i]));
  const lines: number[] = [];
  for (const line of definition.keypoint_lines ?? []) {
    const pair = String(line).split('||');
    if (pair.length < 2) continue;
    const a = index.get(pair[0]!);
    const b = index.get(pair[1]!);
    if (a === undefined || b === undefined) continue;
    lines.push(a, b);
  }
  const points: number[] = [];
  for (const name of definition.keypoints ?? COCO_KEYPOINT_NAMES) {
    const i = index.get(name);
    if (i !== undefined && !points.includes(i)) points.push(i);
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
