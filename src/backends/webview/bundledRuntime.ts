/**
 * Local pose-runtime loader — assets are embedded in the npm package by
 * `scripts/build-runtime-payload.mjs` (`bundledRuntimeAssets.ts`).
 * No network, no filesystem cache required for keypoints-only **MoveNet**.
 *
 * BlazePose (`model: 'blazepose'`) reuses the bundled TF.js but loads
 * `@tensorflow-models/pose-detection` from CDN — see {@link resolvePoseModel}.
 *
 * PoseTrackerNet (`model: 'posetrackernet'`) is online only, also in this
 * package: nothing of it is embedded. The page loads LiteRT.js from the CDN
 * and asks the PoseTracker API for the model with the API key.
 */

import type { PoseRuntimeParts } from '../../runtime/RuntimeCache';
import {
  buildPoseTrackerNetRuntimeConfig,
  defaultPoseDetectionCdnUrl,
  resolvePoseModel,
  type PoseModelAlias,
} from '../../models/poseModels';
import {
  BUNDLED_MODEL_JSON,
  BUNDLED_PIPELINE_WASM_B64,
  BUNDLED_RUNTIME_JS,
  BUNDLED_RUNTIME_VERSION,
  BUNDLED_TFJS_JS,
  BUNDLED_TFJS_WASM_JSON,
  BUNDLED_WEIGHTS_JSON,
} from './bundledRuntimeAssets';

let cachedBase: PoseRuntimeParts | null = null;

export interface GetBundledRuntimeOptions {
  /** `movenet` (default, bundled), `blazepose` (CDN pose-detection) or `posetrackernet` (online, API key). */
  model?: PoseModelAlias;
  /** PoseTracker API key — required by `posetrackernet`, unused otherwise. */
  apiToken?: string | null;
  /** PoseTracker API base URL (same as the handshake) — used by `posetrackernet` only. */
  baseUrl?: string | null;
}

function loadBundledBase(): PoseRuntimeParts {
  if (cachedBase) return cachedBase;
  cachedBase = {
    version: BUNDLED_RUNTIME_VERSION,
    tfjsJs: BUNDLED_TFJS_JS,
    tfjsWasmB64: JSON.parse(BUNDLED_TFJS_WASM_JSON) as PoseRuntimeParts['tfjsWasmB64'],
    modelJson: BUNDLED_MODEL_JSON,
    weightsB64: JSON.parse(BUNDLED_WEIGHTS_JSON) as string[],
    pipelineWasmB64: BUNDLED_PIPELINE_WASM_B64 || null,
    runtimeJs: BUNDLED_RUNTIME_JS,
    modelId: 'movenet-singlepose-lightning',
    modelKind: 'movenet-graph',
    poseDetectionScriptUrl: null,
  };
  return cachedBase;
}

/** Ready-to-inject pose runtime shipped inside the package. */
export function getBundledRuntimeParts(
  options: GetBundledRuntimeOptions = {},
): PoseRuntimeParts {
  const resolved = resolvePoseModel({ model: options.model });
  const base = loadBundledBase();
  if (resolved.kind === 'posetrackernet') {
    // Throws the "needs an API key" error before anything is injected.
    const poseTrackerNet = buildPoseTrackerNetRuntimeConfig(resolved.variant ?? 'lite', {
      apiToken: options.apiToken,
      baseUrl: options.baseUrl,
    });
    // Neither TF.js nor MoveNet are injected: the page only needs the runtime.
    return {
      ...base,
      tfjsJs: '',
      modelJson: '{}',
      weightsB64: [],
      pipelineWasmB64: null,
      modelId: resolved.modelId,
      modelKind: 'posetrackernet',
      poseDetectionScriptUrl: null,
      poseTrackerNet,
    };
  }
  if (resolved.kind !== 'blazepose') {
    return {
      ...base,
      modelId: resolved.modelId,
      modelKind: 'movenet-graph',
      poseDetectionScriptUrl: null,
    };
  }
  // Do not inject unused MoveNet graph / pipeline into the HTML document
  // (the npm package still contains those assets — that is the size warning).
  return {
    ...base,
    modelJson: '{}',
    weightsB64: [],
    pipelineWasmB64: null,
    modelId: 'blazepose',
    modelKind: 'blazepose',
    poseDetectionScriptUrl: defaultPoseDetectionCdnUrl(),
  };
}

export function getBundledRuntimeVersion(): string {
  return BUNDLED_RUNTIME_VERSION;
}
