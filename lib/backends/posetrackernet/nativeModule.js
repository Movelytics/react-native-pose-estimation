"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.POSETRACKERNET_NATIVE_VIEW_NAME = exports.POSETRACKERNET_NATIVE_MODULE_NAME = exports.POSETRACKERNET_NATIVE_EVENTS = void 0;
exports.getPoseTrackerNetNativeModule = getPoseTrackerNetNativeModule;
exports.getPoseTrackerNetNativeConstants = getPoseTrackerNetNativeConstants;
exports.isPoseTrackerNetNativeAvailable = isPoseTrackerNetNativeAvailable;
exports.forgetPoseTrackerNetNativeSetup = forgetPoseTrackerNetNativeSetup;
exports.choosePoseTrackerNetBackend = choosePoseTrackerNetBackend;
exports.resetPoseTrackerNetNativeCacheForTests = resetPoseTrackerNetNativeCacheForTests;
const optionalModules_1 = require("../../support/optionalModules");
/** Names of the events the native side sends on the device event emitter. */
exports.POSETRACKERNET_NATIVE_EVENTS = {
    pose: 'PoseTrackerNetPose',
    setup: 'PoseTrackerNetSetup',
    stats: 'PoseTrackerNetStats',
    error: 'PoseTrackerNetError',
};
exports.POSETRACKERNET_NATIVE_MODULE_NAME = 'PoseTrackerNetNative';
exports.POSETRACKERNET_NATIVE_VIEW_NAME = 'PoseTrackerNetNativeView';
let cached;
/** The native module, or null when it is not in this app binary. Cached. */
function getPoseTrackerNetNativeModule() {
    if (cached !== undefined)
        return cached;
    cached = null;
    if ((0, optionalModules_1.isExpoGo)())
        return cached;
    try {
        const { NativeModules } = require('react-native');
        const found = NativeModules?.[exports.POSETRACKERNET_NATIVE_MODULE_NAME];
        if (found != null && typeof found === 'object')
            cached = found;
    }
    catch {
        cached = null;
    }
    return cached ?? null;
}
/**
 * Constants of the native module (`keypointNames`, `platform`, …): own
 * properties on the old architecture, behind `getConstants()` on the new one.
 */
function getPoseTrackerNetNativeConstants() {
    const found = getPoseTrackerNetNativeModule();
    if (!found)
        return {};
    try {
        const constants = typeof found.getConstants === 'function' ? found.getConstants() : null;
        const source = (constants ?? found);
        return {
            keypointNames: Array.isArray(source.keypointNames) ? source.keypointNames : undefined,
            platform: typeof source.platform === 'string' ? source.platform : undefined,
        };
    }
    catch {
        return {};
    }
}
/**
 * True when the PoseTrackerNet native backend is in this app binary
 * (development or production build). Always false in Expo Go.
 */
function isPoseTrackerNetNativeAvailable() {
    return getPoseTrackerNetNativeModule() !== null;
}
/**
 * Forgets the set-up the native backend remembered for this phone (network,
 * threads): the next start measures the phone again. No-op without the
 * native backend.
 */
function forgetPoseTrackerNetNativeSetup() {
    try {
        getPoseTrackerNetNativeModule()?.forgetSetup?.();
    }
    catch {
        // Best effort.
    }
}
/**
 * Which backend runs PoseTrackerNet:
 * - `'webview'` forces the WebView;
 * - `'auto'` and `'native'` take the native backend when it is in the app
 *   binary, the WebView otherwise (Expo Go, opted-out builds): never an error;
 * - anything else (`'vision'`) is not a PoseTrackerNet backend: WebView.
 */
function choosePoseTrackerNetBackend(preferredBackend, nativeAvailable = isPoseTrackerNetNativeAvailable()) {
    const preferred = preferredBackend ?? 'auto';
    if (preferred !== 'auto' && preferred !== 'native')
        return 'webview';
    return nativeAvailable ? 'native' : 'webview';
}
/** Test helper: clears the lookup cache. */
function resetPoseTrackerNetNativeCacheForTests() {
    cached = undefined;
}
