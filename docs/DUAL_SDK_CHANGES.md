# Dual SDK changes — offline + light (for agents)

Internal policy for anyone (human or LLM) editing either React Native pose package.

## Packages

| | Offline | Light |
|--|---------|-------|
| Path | `packages/pose-estimation-react-native/` | `packages/pose-estimation-react-native-light/` |
| npm | `@pose-tracker/react-native-pose-estimation` | `@pose-tracker/react-native-pose-estimation-light` |
| Delivery | Bundled MoveNet / TF.js (`bundledRuntime`) | CDN + `modelUrl` each boot (`onlineRuntime`) |

Cross-links:

- Comparison + sizes → [`LIGHT_SDK.md`](./LIGHT_SDK.md)
- Camera / video / image inputs → [`MEDIA_SOURCES.md`](./MEDIA_SOURCES.md)
- Offline README → [`../packages/pose-estimation-react-native/README.md`](../packages/pose-estimation-react-native/README.md)
- Light README → [`../packages/pose-estimation-react-native-light/README.md`](../packages/pose-estimation-react-native-light/README.md)
- Cursor rule → `PoseTracker/.cursor/rules/dual-rn-pose-sdks.mdc` (and `posetracker-rn-sdk/.cursor/rules/`)

## Default assumption

When you edit **one** SDK:

1. Check whether the change is **shared UX / API / bug fix** (WebView shell, events, client surface, watermark, permissions behavior, adaptive quality, boot UI).
2. If **yes** → mirror the same change to the **other** package in the same task.
3. If **unclear** → **ask the user before implementing**: offline only, light only, or both.
4. Do not silently land a shared fix on a single package.

## Almost always both

- `poseHtml` boot UI / CSS / loading copy
- Watermark / free-tier chrome
- Camera permission behavior and `docs/PERMISSIONS.md` (shared docs)
- Host WebView GPU flags: `docs/HOST_WEBVIEW_PERF.md`
- `WebViewPoseView` props and provider options that are product API
  (including `source` / `sourceUri` / `sourceBase64` / `sourceMime` — see [`MEDIA_SOURCES.md`](./MEDIA_SOURCES.md))
- Client / provider public TypeScript API (where both expose it)
- Event shapes and classic `onMessage` parity (`docs/EVENTS.md`)
- Adaptive quality / `capturePriority` behavior (`docs/ADAPTIVE_QUALITY.md`)
- Shared logic inside `pose-runtime.js` (inference loop, messaging, `__PT_SET_SOURCE` / `__PT_ANALYZE` / `__PT_PUSH_FRAME`) — not asset injection
- External frames (`warmupExternal` / `processFrame`, hidden warmer, `__PT_PUSH_FRAME`) — [`EXTERNAL_FRAMES.md`](./EXTERNAL_FRAMES.md). Public recipes: `posetracker-docs/external-frames.mdx`

## Usually offline-only

- `bundledRuntime` / `bundledRuntimeAssets` and generate/pack scripts for them
- Model / WASM / TF.js files under package `assets/`
- Offline pack size and “no network for keypoints” guarantees

## Usually light-only

- CDN base URLs, `tfjsVersion`, `modelUrl` resolution / model catalog (MoveNet)
- `onlineRuntime` thin page runtime wiring
- Network-required boot path and light pack-size claims
- Light-only demo (`testapp-light/`) unless the change is a shared demo pattern

## BlazePose on offline (explicit exception)

User-requested: `options.model = 'blazepose'` on the **offline** package loads
CDN `@tensorflow-models/pose-detection` (same detector as light: TF.js lite,
256 letterbox, Android skip 2) while **MoveNet stays bundled**. Always emit
`BLAZEPOSE_ON_OFFLINE_SDK_WARNING` (Metro + `onDiagnostic`) so hosts know
this package still inflates the app with unused MoveNet. Do **not** switch
offline MoveNet to CDN as a side effect.

## PoseTrackerNet (both packages, online only)

`options.model = 'posetrackernet'` runs the same way in both packages: the
page runtime imports LiteRT.js from the CDN and asks the PoseTracker API for
the model with the API key. It is **not** embedded in the offline package and
is **not** part of `build-runtime-payload` parts. Keep it out of every cache
and storage (decrypted bytes and key live in the page's memory only).

The model's JS module is inlined in `runtime/pose-runtime.js` of **both**
packages, between the `POSETRACKERNET MODULE` markers, by
`node scripts/sync-posetrackernet.mjs` (same script in both). Never edit the
block by hand; re-run the script in both packages, then rebuild (offline:
`npm run build:runtime-payload && npm run build`; light: `npm run build`).
The glue around it (`ptn*` functions, `IS_PTN` branches) is shared logic:
mirror any change.

## PoseTrackerNet native backend (both packages, same files)

`model: 'posetrackernet'` runs natively in development / production builds
(see [`NATIVE_POSE_BACKENDS.md`](./NATIVE_POSE_BACKENDS.md)). Everything about
it is **shared**: the same files in both packages, always changed together.

| What | Where (in each package) | How it changes |
|---|---|---|
| The native cores (camera, model, delivery, set-up choice, filter, smoothing) | `android/generated/posetrackernet/`, `ios/PoseTrackerNetNative/generated/posetrackernet/` | **Never by hand.** They are copies of `posetracker-android-sdk/posetrackernet/src/main` and `posetracker-ios-sdk/Sources`. Change the core, then run `node scripts/sync-posetrackernet-native.mjs` in **both** packages (`npm run sync:posetrackernet-native`). |
| React Native wrapper, Android | `android/build.gradle`, `android/src/main/` (`PoseTrackerNetPackage`, `PoseTrackerNetModule`, `PoseTrackerNetViewManager`, `PoseTrackerNetCameraView`, `SkeletonOverlayView`) | ordinary shared code: mirror |
| React Native wrapper, iOS | `ios/PoseTrackerNetNative/*.swift`, `PoseTrackerNetNativeBridge.m`, `PoseTrackerVision.podspec` | ordinary shared code: mirror |
| JavaScript | `src/backends/posetrackernet/`, `src/camera/NativePoseTrackerNetView.tsx`, the native branches of `src/client.ts` and `src/camera/WebViewPoseView.tsx` | ordinary shared code: mirror |
| Autolinking and opt-out | `react-native.config.js` | mirror |
| Tests | `test/poseTrackerNetNative.test.cjs`, `test/stubs/react-native.cjs` | same file in both |

The sync script (same file in both packages):

```bash
node scripts/sync-posetrackernet-native.mjs            # both platforms
node scripts/sync-posetrackernet-native.mjs --android  # or --ios
node scripts/sync-posetrackernet-native.mjs --check    # writes nothing, exit 1 when a copy is out of date
#   --android-core <path> / --ios-core <path>: cores elsewhere than next to this repository
```

It copies the sources and writes next to them `SOURCE.txt` (commit of the core
and a digest), `core.gradle` (Android: LiteRT, CameraX, NDK, CMake versions
read from the core's `build.gradle.kts`) and `core.json` (iOS:
TensorFlowLiteSwift version read from the core's podspec).
`android/build.gradle` and `PoseTrackerVision.podspec` read those files, so
the dependency versions always follow the core (LiteRT is pinned by the core
on purpose). The published packages contain the copies: nothing outside the
package is needed to build an app.

Rules:

- No model file, key or token in these folders, ever. The model is delivered
  by the PoseTracker API at run time; the offline package does not embed it.
- The wrapper must not re-implement what the core does (delivery, set-up
  choice, tracking square, filter, 0.7 rule, smoothing). JavaScript only maps
  the core's output to the SDK's conventions
  (`src/backends/posetrackernet/mapNative.ts`).
- What an app receives must stay identical to the WebView path (`ptnPublish`
  in `runtime/pose-runtime.js`): a change of conventions there is mirrored in
  `mapNative.ts`, and the other way round. `test/poseTrackerNetNative.test.cjs`
  compares the two.
- iOS has one pod per package (`PoseTrackerVision`, autolinking links a single
  podspec): it carries the Vision plugin (with `react-native-vision-camera`)
  and the PoseTrackerNet backend (unless the host opted out).
- After a sync: `npm run build && npm test` in both packages, then a build of
  `testapp` on a phone (`testapp/NATIVE_BUILD.md`).

## Divergent by design — do not “unify” casually

Offline = assets in npm (MoveNet). Light = fetch TF.js + model at boot. Keep those delivery paths separate unless the user explicitly requests a redesign.

## Checklist (before finishing a shared change)

- [ ] Same behavior/API on offline **and** light (or user said one-sided)
- [ ] Both package builds still make sense (`npm run build` in each touched package)
- [ ] Shared markdown under `docs/` updated once (not duplicated per package)
- [ ] Public sync later if needed: `.private/sync-public-repos.sh` (do not block on publish)
