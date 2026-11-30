/**
 * Guarded access to the PoseTrackerNet native backend (the `PoseTrackerNetNative`
 * module and the `PoseTrackerNetNativeView` view of this package's `android/`
 * and `ios/` folders).
 *
 * It is in the app binary only in a development or production build that
 * autolinked this package. Expo Go has no custom native code, and a host can
 * opt out (see docs/NATIVE_POSE_BACKENDS.md): in both cases the lookup
 * returns null and `model: 'posetrackernet'` keeps running in the WebView.
 * Nothing here throws.
 */

import { isExpoGo } from '../../support/optionalModules';

declare function require(name: string): unknown;

/** Names of the events the native side sends on the device event emitter. */
export const POSETRACKERNET_NATIVE_EVENTS = {
  pose: 'PoseTrackerNetPose',
  setup: 'PoseTrackerNetSetup',
  stats: 'PoseTrackerNetStats',
  error: 'PoseTrackerNetError',
} as const;

export const POSETRACKERNET_NATIVE_MODULE_NAME = 'PoseTrackerNetNative';
export const POSETRACKERNET_NATIVE_VIEW_NAME = 'PoseTrackerNetNativeView';

/** `NativeModules.PoseTrackerNetNative`. */
export interface PoseTrackerNetNativeModule {
  /** Order of the keypoints in every native pose event. */
  keypointNames?: readonly string[];
  platform?: string;
  licenseNotice?: string;
  attribution?: string;
  /** Forgets the set-up remembered on this phone: the next start measures it again. */
  forgetSetup?: () => void;
  addListener?: (eventName: string) => void;
  removeListeners?: (count: number) => void;
  getConstants?: () => Record<string, unknown>;
}

let cached: PoseTrackerNetNativeModule | null | undefined;

/** The native module, or null when it is not in this app binary. Cached. */
export function getPoseTrackerNetNativeModule(): PoseTrackerNetNativeModule | null {
  if (cached !== undefined) return cached;
  cached = null;
  if (isExpoGo()) return cached;
  try {
    const { NativeModules } = require('react-native') as {
      NativeModules?: Record<string, PoseTrackerNetNativeModule | null | undefined>;
    };
    const found = NativeModules?.[POSETRACKERNET_NATIVE_MODULE_NAME];
    if (found != null && typeof found === 'object') cached = found;
  } catch {
    cached = null;
  }
  return cached ?? null;
}

/**
 * Constants of the native module (`keypointNames`, `platform`, …): own
 * properties on the old architecture, behind `getConstants()` on the new one.
 */
export function getPoseTrackerNetNativeConstants(): {
  keypointNames?: readonly string[];
  platform?: string;
} {
  const found = getPoseTrackerNetNativeModule();
  if (!found) return {};
  try {
    const constants = typeof found.getConstants === 'function' ? found.getConstants() : null;
    const source = (constants ?? found) as { keypointNames?: unknown; platform?: unknown };
    return {
      keypointNames: Array.isArray(source.keypointNames) ? (source.keypointNames as string[]) : undefined,
      platform: typeof source.platform === 'string' ? source.platform : undefined,
    };
  } catch {
    return {};
  }
}

/**
 * True when the PoseTrackerNet native backend is in this app binary
 * (development or production build). Always false in Expo Go.
 */
export function isPoseTrackerNetNativeAvailable(): boolean {
  return getPoseTrackerNetNativeModule() !== null;
}

/**
 * Forgets the set-up the native backend remembered for this phone (network,
 * threads): the next start measures the phone again. No-op without the
 * native backend.
 */
export function forgetPoseTrackerNetNativeSetup(): void {
  try {
    getPoseTrackerNetNativeModule()?.forgetSetup?.();
  } catch {
    // Best effort.
  }
}

export type PoseTrackerNetBackendChoice = 'native' | 'webview';

/**
 * Which backend runs PoseTrackerNet:
 * - `'webview'` forces the WebView;
 * - `'auto'` and `'native'` take the native backend when it is in the app
 *   binary, the WebView otherwise (Expo Go, opted-out builds): never an error;
 * - anything else (`'vision'`) is not a PoseTrackerNet backend: WebView.
 */
export function choosePoseTrackerNetBackend(
  preferredBackend: string | null | undefined,
  nativeAvailable: boolean = isPoseTrackerNetNativeAvailable(),
): PoseTrackerNetBackendChoice {
  const preferred = preferredBackend ?? 'auto';
  if (preferred !== 'auto' && preferred !== 'native') return 'webview';
  return nativeAvailable ? 'native' : 'webview';
}

/** Test helper: clears the lookup cache. */
export function resetPoseTrackerNetNativeCacheForTests(): void {
  cached = undefined;
}
