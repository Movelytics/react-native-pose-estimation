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
import { type PoseModelAlias } from '../../models/poseModels';
export interface GetBundledRuntimeOptions {
    /** `movenet` (default, bundled), `blazepose` (CDN pose-detection) or `posetrackernet` (online, API key). */
    model?: PoseModelAlias;
    /** PoseTracker API key — required by `posetrackernet`, unused otherwise. */
    apiToken?: string | null;
    /** PoseTracker API base URL (same as the handshake) — used by `posetrackernet` only. */
    baseUrl?: string | null;
}
/** Ready-to-inject pose runtime shipped inside the package. */
export declare function getBundledRuntimeParts(options?: GetBundledRuntimeOptions): PoseRuntimeParts;
export declare function getBundledRuntimeVersion(): string;
