# Changelog

All notable changes to the PoseTracker React Native human pose estimation SDK
will be documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/).
Versions follow [SemVer](https://semver.org/).

## [0.3.10] — 2026-12-04

### Changed

- PoseTrackerNet: the smoothing follows moving joints more closely. The keypoints were late on a limb in motion; the lateness is about halved, and a keypoint at rest is as steady as before (speed gain of the smoother 80 instead of 20). Nothing to change in an app. MoveNet is unchanged. Same setting in the WebView and on the native backend.

## [0.3.9] — 2026-12-01

### Added

- Optional pose model **PoseTrackerNet**: `options.model = 'posetrackernet'` (aliases `'posetrackernet-lite'`, `'posetrackernet-ultra'`). 39 keypoints: the 17 COCO keypoints first, with the same names, order, fields and coordinates as MoveNet, then 22 more (heels, big toes, neck, trunk front and back, shoulder line).
- It needs an API key (free plan included) and an internet connection. No offline mode yet, also in the offline package: nothing of it is embedded. Without a key the SDK reports "PoseTrackerNet needs an API key and an internet connection…" (view error + `error` event `invalid_token`); it never falls back to MoveNet silently.
- A keypoint appears from a score of 0.7; once shown it stays down to 0.5, so that it does not blink; a keypoint that is not shown has `score: 0`. The movement engine receives the same 17 keypoints as with MoveNet.
- PoseTrackerNet has its own default skeleton in the WebView (`POSETRACKERNET_SKELETON_DEFINITION`); custom skeletons still win. MoveNet keeps its skeleton.
- New exports: `POSETRACKERNET_KEYPOINT_NAMES`, `POSETRACKERNET_EXTRA_KEYPOINT_NAMES`, `PoseTrackerNetKeypointName`, `PoseTrackerNetExtraKeypointName`, `POSETRACKERNET_SKELETON_DEFINITION`, `POSETRACKERNET_LICENSE_NOTICE`, `POSETRACKERNET_ATTRIBUTION`, `POSETRACKERNET_NEEDS_API_KEY_MESSAGE`, `isPoseTrackerNetModel`, `client.getPoseModelInfo()` (licence notice granted with the model).

- **Native backend for PoseTrackerNet.** In a development or production build (not Expo Go), `model: 'posetrackernet'` now runs in native code at the camera's rate instead of in the WebView. Measured on a Samsung Galaxy A13 (low-end Android): about 29.6 pictures per second natively over ten minutes (phone warm, processor slowed down by the system from the fifth minute), against 14 to 15 in the WebView (about 11 on the same warm phone). Android is measured on a phone; iOS compiles but has not been run on an iPhone yet.
- Nothing to change in an app: `WebViewPoseView` renders the native camera view on this backend, with the same props (`position`, `drawSkeleton`, `skeletonDef`, `skeletonUuid`, `showWatermark`, `loadingText`, `onPose`, placement zone) and the same events and keypoints (39, the 17 COCO first, normalized over the displayed picture, mirrored for the front camera). Exercises work the same: the movement engine receives the 17 keypoints.
- `preferredBackend` gains `'native'`. `'auto'` (default) and `'native'` use the native backend when the native module is in the app binary, the WebView otherwise with no error (Expo Go, builds without the native code). `'webview'` forces the WebView. MoveNet, BlazePose and Apple Vision are unchanged.
- The model is still delivered by the PoseTracker API at every camera start: API key and internet connection required, no offline mode for this model (MoveNet remains the embedded offline model of the offline package). Without a key: the same `invalid_token` error as in the WebView.
- **Different default variant on the native backend:** plain `'posetrackernet'` lets the SDK measure the phone and choose Lite or Ultra (and 2 or 4 threads), remember it, and step down or up while running. In the WebView plain `'posetrackernet'` still means lite. `'posetrackernet-lite'` / `'posetrackernet-ultra'` force one network on both.
- New values: `AccelerationState` `'native-cpu'`, `InferenceRuntime` `'native'`, delegate `'xnnpack'`; `PoseModelInfo` gains `backend` (`'webview'` | `'native'`), `inputSize`, `threads`, and `accelerator` can be `'cpu'`.
- New exports: `NativePoseTrackerNetBackend`, `isNativePoseTrackerNetBackend`, `NATIVE_POSETRACKERNET_BACKEND_NAME`, `isPoseTrackerNetNativeAvailable`, `choosePoseTrackerNetBackend`, `forgetPoseTrackerNetNativeSetup`, `poseTrackerNetNativeVariant`, `poseFromNativePayload`, `errorEventFromNative`, `nativeSkeletonSpec`, `client.getPoseTrackerNetNativeConfig()`, and their types (`PoseTrackerNetNativeSetupInfo`, `PoseTrackerNetNativeStats`, …).
- On the native backend the adaptive camera quality of the WebView does not apply (no `quality_changed`, no `performance_warning` from it): the native code follows the real rate itself. The set-up and the rate are read on the backend (`getSetupInfo()`, `getStats()`, `setOnSetup`, `setOnStats`).
- Limits of the native backend: live camera only (`source="video"` / `"image"`, `processFrame` and `warmupExternal` need `preferredBackend: 'webview'`); `keypoint_angles` of a custom skeleton is not drawn; a change of `position` restarts the camera and fetches the model again.
- Native code added to the packages: an Android library (`android/`, LiteRT 1.4.0, CameraX) and PoseTrackerNet sources in the `PoseTrackerVision` pod (TensorFlowLiteSwift 2.17.0, iOS 15.1). They are linked by default in development / production builds. To leave them out of an app: `POSETRACKER_NATIVE_POSETRACKERNET=0` at build time, or `"posetracker": { "nativePoseTrackerNet": false }` in the app's `package.json`.

### Changed

- The `PoseTrackerVision` pod is now linked on iOS in every development / production build (before: only with `react-native-vision-camera`), because it carries the PoseTrackerNet native backend; its minimum iOS version is then 15.1. The Apple Vision plugin is still compiled only with `react-native-vision-camera`. Opting out of the native backend restores the previous linking.
- `KeypointName` now also includes the 22 PoseTrackerNet names. `CocoKeypointName` and `COCO_KEYPOINT_NAMES` are unchanged. Code that builds an exhaustive `Record<KeypointName, …>` must add the new names or switch to `CocoKeypointName`.
- MoveNet stays the default: same keypoints, same events, same bundled model. BlazePose is unchanged.

On both `@pose-tracker/react-native-pose-estimation` and `@pose-tracker/react-native-pose-estimation-light`.

## [0.3.8] — 2026-10-16

### Documented

- Several exercises in one tracking call. `camera_start` is still the only metered event, once per camera open. Calling `startExercise('squat')` then `startExercise('plank')` while the camera (or `processFrame`) stays open is the **same** call: the previous session ends, placement and counter restart, nothing is re-counted. Unmounting `WebViewPoseView`, a new camera open, or a new `warmupExternal()` session counts a new call.
- No API change: `startExercise` / `stopExercise` keep the same signature and behavior. Existing apps need no code change.

Shipped on both `@pose-tracker/react-native-pose-estimation` and `@pose-tracker/react-native-pose-estimation-light`.

## [0.3.7] — 2026-10-09

### Changed

- Freemium watermark now links to posetracker.com. Paid plans still hide it.

Shipped on both `@pose-tracker/react-native-pose-estimation` and `@pose-tracker/react-native-pose-estimation-light`.

## [0.3.6] — 2026-10-02

### Added

- External frames: `warmupExternal()` and `processFrame()`. The app keeps its own camera. The SDK returns keypoints, placement, and rep events and draws nothing.

Shipped on both `@pose-tracker/react-native-pose-estimation` and `@pose-tracker/react-native-pose-estimation-light`.

## [0.3.5] — 2026-10-01

### Changed

- Default placement zone matches the iframe: grayed sides and the PoseTracker frame (`#4DD21D`), replacing the Flexifit coral box.

Shipped on both `@pose-tracker/react-native-pose-estimation` and `@pose-tracker/react-native-pose-estimation-light`.

## [0.3.4] — 2026-09-29

### Fixed

- iOS autolinking no longer pulls in `PoseTrackerVision` unless the app installed `react-native-vision-camera`. Store and Expo builds that only use the WebView camera were failing `pod install` with `Unable to find a specification for VisionCamera`.

Shipped on both `@pose-tracker/react-native-pose-estimation` and `@pose-tracker/react-native-pose-estimation-light`.

## [0.3.3] — 2026-09-29

### Added

- `back_flexibility_test` in the V4-only exercise list.
- `analysis` on counter and rep summaries (peaks, camera, flags, interpretation).
- `disclaimer` and `method` on the exercise summary when the movement emits a report.
- Form grade `E`.

Shipped on both `@pose-tracker/react-native-pose-estimation` and `@pose-tracker/react-native-pose-estimation-light`.

## [0.3.1] — 2026-09-08

### Changed

- Handshake default is now **V4** (`engineChannel: 'v4'` unless `engine: 'v3'`).
- Unlabeled `startExercise('squat')` / `face_squat` still runs the production V3 FSM (embedded in `engine-v4.bundle.js`).
- Pass `engine: 'v4'` at the Provider for the V4 catalog squat; `engine: 'v3'` for the full V3 bundle.
- V4-only ids (`shoulder_roll`, …) work on the default handshake (no extra flag).

### Notes

- Apps on **0.3.0** still default to V3 until they upgrade. **0.2.x** still omits `engineChannel` and stays on V3.
- V4 does not emit `recommendations`. V4 does emit `progression`.

## [0.3.0] — 2026-08-26

### Added

- Opt-in engine channel `engine: 'v4'` on `PoseTrackerProvider` / `configure()` (default remains `'v3'`).
- Handshake sends `engineChannel`; V4 downloads `engine-v4.bundle.js` (remote engine `4.0.0`).
- V4 catalog: `squat`, `shoulder_roll`, `shoulder_deep_breath`, `chair_forward_fold`.
- V4-only ids on a V3 client throw `Exercise 'x' requires engine: 'v4'` (no silent fallback).
- `getEngineChannel()`, `listExercises()` on the V4 bundle, `exercise_summary` on V4 `stopExercise()`.

### Notes

- Jumps (`jump_analysis`, `air_time_jump`) stay V3-only.
- V4 does not emit `recommendations`.
- Apps on **0.2.x** are unchanged (handshake without `engineChannel` still gets V3).

## [0.2.2] — 2026-08-21

### Added

- Expo Go Snack try path in the README (offline + light), linking
  https://docs.posetracker.com/try-expo-go

## [0.2.1] — 2026-08-12

### Changed

- Minor client/session wiring for PoseTracker-internal diagnostics (not a supported public API — see private ops notes).

### Notes

- Exercise counting is served by the **remote engine** via `configure`. Apps on **0.2.0** continue to work when Strapi serves the current engine bundle.

## [0.2.0] — 2026-08-11

### Added

- Camera / video / image media sources
- Branded loading UI + plan-gated watermark
- Default PoseTracker skeleton theme + `skeletonUuid` / `skeletonDef`
- Cold-start modes: `basic` (no camera) vs `full`
- Host permissions docs (`docs/PERMISSIONS.md`)
- Publishing / SEO-GEO runbook (`docs/PUBLISHING.md`, `llms.txt`)

### Fixed

- Hermes-safe engine bundle (Babel after esbuild)
- WebView parity: grades A–F, nested `counter.form_score`, classic angles

## [Light 0.1.0] — 2026-08-11

First public release of **`@pose-tracker/react-native-pose-estimation-light`**.

- Online MoveNet / TF.js (CDN + product model URL); no bundled weights
- Packed tarball ~**206 kB** vs offline ~**9.9 MB** (see `docs/LIGHT_SDK.md`)
- GitHub: https://github.com/Movelytics/react-native-pose-estimation-light

## [0.1.3] — 2026-08-10

### Fixed

- `SDK_VERSION` handshake now tracks `package.json` (was stuck on 0.1.1)
- npm tarball no longer ships duplicate `bundledRuntimeAssets.js` in `src/` (~9 MB saved); Metro uses `lib/`

## [0.1.2] — 2026-08-10

### Changed

- Live watermark (“powered by” + logo) ~20% larger

## [0.1.1] — 2026-08 (first public npm)
