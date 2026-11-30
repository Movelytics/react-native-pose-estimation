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
/** Names of the events the native side sends on the device event emitter. */
export declare const POSETRACKERNET_NATIVE_EVENTS: {
    readonly pose: "PoseTrackerNetPose";
    readonly setup: "PoseTrackerNetSetup";
    readonly stats: "PoseTrackerNetStats";
    readonly error: "PoseTrackerNetError";
};
export declare const POSETRACKERNET_NATIVE_MODULE_NAME = "PoseTrackerNetNative";
export declare const POSETRACKERNET_NATIVE_VIEW_NAME = "PoseTrackerNetNativeView";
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
/** The native module, or null when it is not in this app binary. Cached. */
export declare function getPoseTrackerNetNativeModule(): PoseTrackerNetNativeModule | null;
/**
 * Constants of the native module (`keypointNames`, `platform`, …): own
 * properties on the old architecture, behind `getConstants()` on the new one.
 */
export declare function getPoseTrackerNetNativeConstants(): {
    keypointNames?: readonly string[];
    platform?: string;
};
/**
 * True when the PoseTrackerNet native backend is in this app binary
 * (development or production build). Always false in Expo Go.
 */
export declare function isPoseTrackerNetNativeAvailable(): boolean;
/**
 * Forgets the set-up the native backend remembered for this phone (network,
 * threads): the next start measures the phone again. No-op without the
 * native backend.
 */
export declare function forgetPoseTrackerNetNativeSetup(): void;
export type PoseTrackerNetBackendChoice = 'native' | 'webview';
/**
 * Which backend runs PoseTrackerNet:
 * - `'webview'` forces the WebView;
 * - `'auto'` and `'native'` take the native backend when it is in the app
 *   binary, the WebView otherwise (Expo Go, opted-out builds): never an error;
 * - anything else (`'vision'`) is not a PoseTrackerNet backend: WebView.
 */
export declare function choosePoseTrackerNetBackend(preferredBackend: string | null | undefined, nativeAvailable?: boolean): PoseTrackerNetBackendChoice;
/** Test helper: clears the lookup cache. */
export declare function resetPoseTrackerNetNativeCacheForTests(): void;
