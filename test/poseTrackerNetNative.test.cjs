/**
 * PoseTrackerNet native backend against the compiled package.
 * Run: npm run build && npm test
 *
 * Checks the JavaScript side only: when the native backend is chosen (module
 * present / absent / forced / Expo Go), what the native poses become (39
 * keypoints, the 17 first, normalization over the displayed picture,
 * mirroring), the events, the error codes, the skeleton given to the native
 * overlay, and that the vendored native cores publish the keypoints in this
 * SDK's order. The native code itself is not run here.
 * Same file in both packages (offline and light).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');

const stubPath = path.join(__dirname, 'stubs/react-native.cjs');
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function resolve(request, ...rest) {
  if (request === 'react-native') return stubPath;
  return originalResolve.call(this, request, ...rest);
};

globalThis.fetch = async () => {
  throw new Error('offline (test)');
};

const rn = require(stubPath);
const { PoseTrackerClient } = require('../lib/client');
const {
  NativePoseTrackerNetBackend,
  NATIVE_POSETRACKERNET_BACKEND_NAME,
  isNativePoseTrackerNetBackend,
} = require('../lib/backends/posetrackernet/NativePoseTrackerNetBackend');
const native = require('../lib/backends/posetrackernet/nativeModule');
const map = require('../lib/backends/posetrackernet/mapNative');
const models = require('../lib/models/poseModels');
const { COCO_KEYPOINT_NAMES, POSETRACKERNET_KEYPOINT_NAMES } = require('../lib/types/pose');
const { DEFAULT_SKELETON_DEFINITION, POSETRACKERNET_SKELETON_DEFINITION } = require('../lib/types/skeleton');

const TOKEN = 'test-token-not-a-real-key';
const EVENTS = native.POSETRACKERNET_NATIVE_EVENTS;

/** Installs (or removes) the fake native module, as an app binary would have it or not. */
function setNativeModule(present, extra = {}) {
  if (present) {
    rn.NativeModules.PoseTrackerNetNative = {
      keypointNames: [...POSETRACKERNET_KEYPOINT_NAMES],
      platform: 'android',
      addListener() {},
      removeListeners() {},
      ...extra,
    };
  } else {
    delete rn.NativeModules.PoseTrackerNetNative;
  }
  delete rn.NativeModules.NativeUnimoduleProxy;
  native.resetPoseTrackerNetNativeCacheForTests();
}

function makeClient(apiToken, options = {}) {
  const events = [];
  const diagnostics = [];
  const tracked = [];
  const client = new PoseTrackerClient(apiToken, {
    fileStore: null,
    usageTracker: {
      flushQueue: async () => {},
      trackAnonymous: async (call) => tracked.push({ kind: 'anonymous', ...call }),
      trackMetered: async (call) => tracked.push({ kind: 'metered', ...call }),
    },
    onDiagnostic: (line) => diagnostics.push(line),
    ...options,
  });
  client.addEventListener((e) => events.push(e));
  return { client, events, diagnostics, tracked };
}

/** A native pose: keypoint i at (10 + 10 i, 20 + 15 i) px of a 480 x 640 picture, score 0.9. */
function nativePose(overrides = {}) {
  const k = [];
  for (let i = 0; i < 39; i++) k.push(10 + 10 * i, 20 + 15 * i, 0.9);
  return {
    id: 1,
    k,
    w: 480,
    h: 640,
    mirrored: false,
    inferenceMs: 18.3,
    timestampMs: 1700000000000,
    viewWidth: 480,
    viewHeight: 640,
    ...overrides,
  };
}

const SETUP = {
  id: 1,
  setup: { variant: 'lite', inputSize: 192, threads: 2 },
  reason: 'measured on this phone',
  timingsMs: { 'lite/192/2': 18.3, 'ultra/192/4': 31.2 },
  model: {
    name: 'PoseTrackerNet',
    version: '1.0.0',
    variant: 'lite',
    inputSize: 192,
    threads: 2,
    licenseNotice: 'notice text',
    attribution: models.POSETRACKERNET_ATTRIBUTION,
    licenseUrl: 'https://example.test/licence',
  },
};

// ---------------------------------------------------------------------------
// Backend selection
// ---------------------------------------------------------------------------

test('variant: plain posetrackernet is auto natively, lite in the WebView; -lite / -ultra force one', () => {
  assert.equal(map.poseTrackerNetNativeVariant('posetrackernet'), 'auto');
  assert.equal(map.poseTrackerNetNativeVariant('PoseTrackerNet-Lite'), 'lite');
  assert.equal(map.poseTrackerNetNativeVariant('posetrackernet-ultra'), 'ultra');
  assert.equal(map.poseTrackerNetNativeVariant('movenet'), null);
  assert.equal(map.poseTrackerNetNativeVariant(undefined), null);
  // The WebView path is unchanged.
  assert.equal(models.poseTrackerNetVariant('posetrackernet'), 'lite');
});

test('choice: native only when the module is present and the backend is auto or native', () => {
  assert.equal(native.choosePoseTrackerNetBackend('auto', true), 'native');
  assert.equal(native.choosePoseTrackerNetBackend(undefined, true), 'native');
  assert.equal(native.choosePoseTrackerNetBackend('native', true), 'native');
  assert.equal(native.choosePoseTrackerNetBackend('webview', true), 'webview');
  assert.equal(native.choosePoseTrackerNetBackend('vision', true), 'webview');
  assert.equal(native.choosePoseTrackerNetBackend('auto', false), 'webview');
  assert.equal(native.choosePoseTrackerNetBackend('native', false), 'webview');
});

test('native module present: posetrackernet runs on the native backend (auto and native)', async () => {
  setNativeModule(true);
  assert.equal(native.isPoseTrackerNetNativeAvailable(), true);
  for (const preferredBackend of [undefined, 'auto', 'native']) {
    const { client, events } = makeClient(TOKEN, { model: 'posetrackernet', preferredBackend });
    assert.equal(client.getBackend().name, NATIVE_POSETRACKERNET_BACKEND_NAME);
    assert.ok(isNativePoseTrackerNetBackend(client.getBackend()));
    assert.deepEqual(events.filter((e) => e.type === 'error'), []);
    await client.dispose();
  }
  setNativeModule(false);
});

test('native module present: preferredBackend webview forces the WebView', async () => {
  setNativeModule(true);
  const { client } = makeClient(TOKEN, { model: 'posetrackernet', preferredBackend: 'webview' });
  assert.equal(client.getBackend().name, 'webview-movenet');
  // The WebView path is untouched: same page config as without the native module.
  const parts = await client.getRuntimeParts();
  assert.equal(parts.modelKind, 'posetrackernet');
  assert.equal(parts.poseTrackerNet.variant, 'lite');
  await client.dispose();
  setNativeModule(false);
});

test('native module absent (Expo Go, opted-out build): WebView, no error, also when native is asked', async () => {
  setNativeModule(false);
  assert.equal(native.isPoseTrackerNetNativeAvailable(), false);
  for (const preferredBackend of [undefined, 'auto', 'native']) {
    const { client, events, diagnostics } = makeClient(TOKEN, { model: 'posetrackernet', preferredBackend });
    assert.equal(client.getBackend().name, 'webview-movenet');
    const parts = await client.getRuntimeParts();
    assert.equal(parts.modelKind, 'posetrackernet');
    assert.equal(parts.poseTrackerNet.token, TOKEN);
    assert.deepEqual(events.filter((e) => e.type === 'error'), []);
    if (preferredBackend === 'native') {
      assert.ok(diagnostics.some((l) => l.includes('running in the WebView')));
    }
    await client.dispose();
  }
});

test('Expo Go: the lookup is short-circuited even if a module of that name exists', async () => {
  setNativeModule(true);
  rn.NativeModules.NativeUnimoduleProxy = { modulesConstants: { ExponentConstants: { appOwnership: 'expo' } } };
  native.resetPoseTrackerNetNativeCacheForTests();
  assert.equal(native.isPoseTrackerNetNativeAvailable(), false);
  const { client } = makeClient(TOKEN, { model: 'posetrackernet' });
  assert.equal(client.getBackend().name, 'webview-movenet');
  await client.dispose();
  setNativeModule(false);
});

test('other models never take the native backend; an injected backend still wins', async () => {
  setNativeModule(true);
  for (const model of [undefined, 'movenet', 'blazepose']) {
    const { client, events } = makeClient(TOKEN, { model, preferredBackend: 'native' });
    assert.equal(client.getBackend().name, 'webview-movenet');
    assert.deepEqual(events.filter((e) => e.type === 'error'), []);
    await client.dispose();
  }
  const { client: vision } = makeClient(TOKEN, { model: 'movenet', preferredBackend: 'vision' });
  assert.equal(vision.getBackend().name, 'apple-vision');
  await vision.dispose();
  const injected = new NativePoseTrackerNetBackend();
  const { client } = makeClient(TOKEN, { model: 'posetrackernet', preferredBackend: 'webview', backend: injected });
  assert.equal(client.getBackend(), injected);
  await client.dispose();
  setNativeModule(false);
});

// ---------------------------------------------------------------------------
// What the core is given
// ---------------------------------------------------------------------------

test('core config: API key, the API base of the handshake, the variant of the alias', async () => {
  setNativeModule(true);
  const a = makeClient(` ${TOKEN} `, { model: 'posetrackernet' });
  assert.deepEqual(a.client.getPoseTrackerNetNativeConfig(), {
    apiKey: TOKEN,
    apiBase: 'https://movelytics-strapi-c78a339b7070.herokuapp.com',
    variant: 'auto',
  });
  await a.client.dispose();
  const b = makeClient(TOKEN, { model: 'posetrackernet-ultra', baseUrl: 'http://127.0.0.1:1337/' });
  assert.deepEqual(b.client.getPoseTrackerNetNativeConfig(), {
    apiKey: TOKEN,
    apiBase: 'http://127.0.0.1:1337',
    variant: 'ultra',
  });
  await b.client.dispose();
  setNativeModule(false);
});

test('without an API key: the same error as the WebView path, no fallback to MoveNet', async () => {
  setNativeModule(true);
  const { client, events } = makeClient(undefined, { model: 'posetrackernet' });
  assert.equal(client.getBackend().name, NATIVE_POSETRACKERNET_BACKEND_NAME);
  assert.throws(() => client.getPoseTrackerNetNativeConfig(), /PoseTrackerNet needs an API key and an internet connection/);
  const error = events.find((e) => e.type === 'error');
  assert.equal(error.code, 'invalid_token');
  assert.equal(error.message, models.POSETRACKERNET_NEEDS_API_KEY_MESSAGE);
  // A key given later is used by the next mount.
  client.configure(TOKEN).catch(() => {});
  assert.equal(client.getPoseTrackerNetNativeConfig().apiKey, TOKEN);
  await client.dispose();
  setNativeModule(false);
});

// ---------------------------------------------------------------------------
// Pose mapping
// ---------------------------------------------------------------------------

test('pose: 39 keypoints, the 17 COCO first, normalized to the picture when the view has its shape', () => {
  const { pose, inferenceTimeMs } = map.poseFromNativePayload(nativePose());
  assert.equal(pose.keypoints.length, 39);
  assert.deepEqual(pose.keypoints.map((k) => k.name), [...POSETRACKERNET_KEYPOINT_NAMES]);
  assert.deepEqual(pose.keypoints.slice(0, 17).map((k) => k.name), [...COCO_KEYPOINT_NAMES]);
  for (let i = 0; i < 39; i++) {
    assert.ok(Math.abs(pose.keypoints[i].x - (10 + 10 * i) / 480) < 1e-9);
    assert.ok(Math.abs(pose.keypoints[i].y - (20 + 15 * i) / 640) < 1e-9);
    assert.equal(pose.keypoints[i].score, 0.9);
    assert.deepEqual(Object.keys(pose.keypoints[i]), ['name', 'x', 'y', 'score']);
  }
  assert.ok(Math.abs(pose.score - 0.9) < 1e-9);
  assert.equal(pose.timestampMs, 1700000000000);
  assert.equal(inferenceTimeMs, 18.3);
});

test('pose: front camera mirrors x (x -> 1 - x), y and scores unchanged', () => {
  const plain = map.poseFromNativePayload(nativePose()).pose;
  const mirrored = map.poseFromNativePayload(nativePose({ mirrored: true })).pose;
  for (let i = 0; i < 39; i++) {
    assert.ok(Math.abs(mirrored.keypoints[i].x - (1 - plain.keypoints[i].x)) < 1e-9);
    assert.equal(mirrored.keypoints[i].y, plain.keypoints[i].y);
    assert.equal(mirrored.keypoints[i].name, plain.keypoints[i].name);
  }
});

test('pose: same numbers as the WebView page for a cropped (cover) preview', () => {
  // The formula of ptnPublish in runtime/pose-runtime.js, written out again.
  function page(result, dispW, dispH, mirrored) {
    const scale = Math.max(dispW / result.width, dispH / result.height);
    const ox = (dispW - result.width * scale) / 2;
    const oy = (dispH - result.height * scale) / 2;
    return result.keypoints.map((k) => {
      let nx = (k.x * scale + ox) / dispW;
      const ny = (k.y * scale + oy) / dispH;
      if (mirrored) nx = 1 - nx;
      return { name: k.name, x: Math.min(1, Math.max(0, nx)), y: Math.min(1, Math.max(0, ny)), score: k.score };
    });
  }
  for (const [viewWidth, viewHeight] of [[1080, 2200], [720, 720], [1600, 900]]) {
    for (const mirrored of [false, true]) {
      const payload = nativePose({ viewWidth, viewHeight, mirrored });
      const expected = page(
        {
          width: 480,
          height: 640,
          keypoints: POSETRACKERNET_KEYPOINT_NAMES.map((name, i) => ({ name, x: payload.k[3 * i], y: payload.k[3 * i + 1], score: payload.k[3 * i + 2] })),
        },
        viewWidth,
        viewHeight,
        mirrored,
      );
      const got = map.poseFromNativePayload(payload).pose.keypoints;
      for (let i = 0; i < 39; i++) {
        assert.ok(Math.abs(got[i].x - expected[i].x) < 1e-9, `x ${i} ${viewWidth}x${viewHeight}`);
        assert.ok(Math.abs(got[i].y - expected[i].y) < 1e-9, `y ${i} ${viewWidth}x${viewHeight}`);
        assert.ok(got[i].x >= 0 && got[i].x <= 1 && got[i].y >= 0 && got[i].y <= 1);
      }
    }
  }
  // A tall phone crops the sides of the 3:4 picture: its centre stays the centre.
  const centre = nativePose({ viewWidth: 1080, viewHeight: 2200 });
  centre.k[0] = 240;
  centre.k[1] = 320;
  const nose = map.poseFromNativePayload(centre).pose.keypoints[0];
  assert.ok(Math.abs(nose.x - 0.5) < 1e-9 && Math.abs(nose.y - 0.5) < 1e-9);
});

test('pose: a keypoint that is not shown keeps its place with score 0; the pose score is the mean of the 17', () => {
  const payload = nativePose();
  payload.k[3 * 9 + 2] = 0; // left_wrist not shown
  for (let i = 17; i < 39; i++) payload.k[3 * i + 2] = 0; // no extra point shown
  const { pose } = map.poseFromNativePayload(payload);
  assert.equal(pose.keypoints.length, 39);
  assert.equal(pose.keypoints[9].name, 'left_wrist');
  assert.equal(pose.keypoints[9].score, 0);
  assert.ok(Math.abs(pose.score - (0.9 * 16) / 17) < 1e-9);
  assert.ok(pose.keypoints.every((k) => k.score === 0 || k.score >= models.POSETRACKERNET_MIN_SCORE));
  // Not a pose of this model.
  assert.equal(map.poseFromNativePayload(null), null);
  assert.equal(map.poseFromNativePayload({ k: [1, 2, 3] }), null);
});

test('the vendored native cores publish the keypoints in this SDK order', () => {
  const quoted = (text) => [...text.matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
  function publicOrder(modelNames, baseNames) {
    return [...baseNames, ...modelNames.filter((n) => !baseNames.includes(n))];
  }
  const kotlin = fs.readFileSync(
    path.join(__dirname, '../android/generated/posetrackernet/java/com/posetracker/posetrackernet/core/Model.kt'),
    'utf8',
  );
  const kModel = quoted(/val KEYPOINTS = listOf\(([\s\S]*?)\n  \)/.exec(kotlin)[1]);
  const kBase = quoted(/val BASE_KEYPOINTS = listOf\(([\s\S]*?)\n  \)/.exec(kotlin)[1]);
  assert.equal(kModel.length, 39);
  assert.deepEqual(publicOrder(kModel, kBase), [...POSETRACKERNET_KEYPOINT_NAMES]);

  const swift = fs.readFileSync(
    path.join(__dirname, '../ios/PoseTrackerNetNative/generated/posetrackernet/PoseTrackerNetCore/Keypoints.swift'),
    'utf8',
  );
  const sModel = quoted(/static let modelKeypoints = \[([\s\S]*?)\n  \]/.exec(swift)[1]);
  const sBase = quoted(/static let baseKeypoints = \[([\s\S]*?)\n  \]/.exec(swift)[1]);
  assert.equal(sModel.length, 39);
  assert.deepEqual(publicOrder(sModel, sBase), [...POSETRACKERNET_KEYPOINT_NAMES]);

  assert.equal(map.nativeKeypointOrderMatches([...POSETRACKERNET_KEYPOINT_NAMES]), true);
  assert.equal(map.nativeKeypointOrderMatches([...POSETRACKERNET_KEYPOINT_NAMES].reverse()), false);
});

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

test('events: set-up, first pose (ready + usage), keypoints with 39 points, the engine gets the 17', async () => {
  setNativeModule(true);
  const { client, events, tracked } = makeClient(TOKEN, { model: 'posetrackernet' });
  const backend = client.getBackend();
  assert.equal(client.getPoseModelInfo(), null);
  assert.equal(client.getAcceleration(), 'unknown');

  // What the mounted view does.
  backend.setAttached(true, 1);
  backend.setOnPose((pose) => client.ingestPose(pose));
  backend.notifyStarting();
  assert.equal(rn.nativeListenerCount(EVENTS.pose), 1);

  rn.emitNativeEvent(EVENTS.setup, SETUP);
  const info = client.getPoseModelInfo();
  assert.equal(info.backend, 'native');
  assert.equal(info.accelerator, 'cpu');
  assert.equal(info.variant, 'lite');
  assert.equal(info.version, '1.0.0');
  assert.equal(info.keypoints, 39);
  assert.equal(info.threads, 2);
  assert.equal(info.inputSize, 192);
  assert.equal(info.license.notice, 'notice text');
  assert.equal(info.license.attribution, 'Pose estimation by PoseTrackerNet — posetracker.com');
  assert.equal(client.getAcceleration(), 'native-cpu');
  assert.equal(client.getAccelerationDiagnostics().runtime, 'native');
  assert.deepEqual(backend.getSetupInfo().setup, { variant: 'lite', inputSize: 192, threads: 2 });

  const toEngine = [];
  client.session = { processPose: (p) => toEngine.push(p), end: () => null };
  client.features.keypoints = true;
  rn.emitNativeEvent(EVENTS.pose, nativePose({ mirrored: true, viewWidth: 1080, viewHeight: 2200 }));
  rn.emitNativeEvent(EVENTS.pose, nativePose({ mirrored: true, viewWidth: 1080, viewHeight: 2200 }));
  client.session = null;

  const steps = events.filter((e) => e.type === 'initialization').map((e) => `${e.step}:${e.message}:${e.ready}`);
  assert.deepEqual(steps, ['loading_pose_model:loading pose model:false', 'accessing_webcam:accessing webcam:false', 'ready:running:true']);
  const keypoints = events.filter((e) => e.type === 'keypoints');
  assert.equal(keypoints.length, 2);
  assert.equal(keypoints[0].keypoints.length, 39);
  assert.deepEqual(keypoints[0].keypoints.slice(0, 17).map((k) => k.name), [...COCO_KEYPOINT_NAMES]);
  assert.deepEqual(Object.keys(keypoints[0]).sort(), ['keypoints', 'score', 'timestampMs', 'type']);
  assert.equal(toEngine.length, 2);
  assert.deepEqual(toEngine[0].keypoints.map((k) => k.name), [...COCO_KEYPOINT_NAMES]);
  assert.deepEqual(toEngine[0].keypoints, keypoints[0].keypoints.slice(0, 17));

  // Usage: one camera_start for this camera start, labelled with the native backend.
  await new Promise((r) => setImmediate(r));
  assert.equal(tracked.length, 1);
  assert.equal(tracked[0].kind, 'metered');
  assert.equal(tracked[0].event, 'camera_start');
  assert.equal(tracked[0].params.backend, 'native-cpu');
  assert.ok(!JSON.stringify(events).includes(TOKEN));

  // Events of another mount are ignored; after unmount nothing is listened to.
  const before = events.length;
  rn.emitNativeEvent(EVENTS.pose, nativePose({ id: 2 }));
  assert.equal(events.length, before);
  backend.setAttached(false);
  assert.equal(rn.nativeListenerCount(EVENTS.pose), 0);
  rn.emitNativeEvent(EVENTS.pose, nativePose());
  assert.equal(events.length, before);
  await client.dispose();
  setNativeModule(false);
});

test('the native rate is not given to the adaptive quality logic: no downgrade, no "device too slow"', async () => {
  setNativeModule(true);
  const { client, events } = makeClient(TOKEN, { model: 'posetrackernet' });
  const backend = client.getBackend();
  backend.setAttached(true, 1);
  rn.emitNativeEvent(EVENTS.setup, SETUP);
  const quality = JSON.stringify(client.getQualityState());
  const seen = [];
  backend.setOnStats((s) => seen.push(s));
  for (let i = 0; i < 40; i++) {
    rn.emitNativeEvent(EVENTS.stats, { id: 1, picturesPerSecond: 4, cameraPicturesPerSecond: 30, modelMs: 220, setup: SETUP.setup });
  }
  // The core steps down by itself and says so.
  rn.emitNativeEvent(EVENTS.setup, { ...SETUP, setup: { variant: 'lite', inputSize: 192, threads: 4 }, reason: 'pictures were missed: one step down' });
  await new Promise((r) => setImmediate(r));
  assert.equal(seen.length, 40);
  assert.deepEqual(seen[0], { fps: 4, cameraFps: 30, medianInferenceMs: 220, setup: SETUP.setup, backend: 'native-cpu' });
  assert.equal(JSON.stringify(client.getQualityState()), quality);
  assert.deepEqual(events.filter((e) => ['performance_warning', 'quality_changed', 'warning', 'error'].includes(e.type)), []);
  assert.equal(backend.getSetupInfo().setup.threads, 4);
  assert.equal(client.getPoseModelInfo().threads, 4);
  await client.dispose();
  setNativeModule(false);
});

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

test('errors: native typed errors map to the existing SDK codes', async () => {
  const cases = [
    [{ kind: 'ApiKeyMissing', message: 'PoseTrackerNet needs a PoseTracker API key' }, 'invalid_token', models.POSETRACKERNET_NEEDS_API_KEY_MESSAGE],
    [{ kind: 'ApiKeyRefused', message: 'The PoseTracker API refused the API key: unknown' }, 'invalid_token', null],
    [{ kind: 'ApiKeyRefused', message: 'quota', status: 429 }, 'quota_exceeded', null],
    [{ kind: 'Server', message: 'The PoseTracker API answered 429: quota', status: 429 }, 'quota_exceeded', null],
    [{ kind: 'Server', message: 'The PoseTracker API answered 403: plan', status: 403 }, 'invalid_token', null],
    [{ kind: 'Server', message: 'The PoseTracker API answered 500: oops', status: 500 }, 'model_load_failed', null],
    [{ kind: 'Network', message: 'The PoseTracker API could not be reached: timeout' }, 'network', null],
    [{ kind: 'ModelFile', message: 'The model file could not be decrypted' }, 'integrity_check_failed', null],
    [{ kind: 'Engine', message: 'The model could not be run: x' }, 'model_load_failed', null],
    [{ kind: 'Camera', message: 'The camera could not be started: permission' }, 'webview_error', null],
    [{ kind: 'SomethingNew', message: 'x' }, 'internal', null],
  ];
  for (const [payload, code, message] of cases) {
    const event = map.errorEventFromNative(payload);
    assert.equal(event.type, 'error');
    assert.equal(event.code, code, payload.kind);
    assert.equal(event.message, message ?? payload.message);
  }

  setNativeModule(true);
  const { client, events } = makeClient(TOKEN, { model: 'posetrackernet' });
  const backend = client.getBackend();
  const shown = [];
  backend.setAttached(true, 1);
  backend.setOnError((message) => shown.push(message));
  rn.emitNativeEvent(EVENTS.error, { id: 1, kind: 'Network', message: 'The PoseTracker API could not be reached: timeout' });
  const error = events.find((e) => e.type === 'error');
  assert.equal(error.code, 'network');
  assert.deepEqual(shown, ['The PoseTracker API could not be reached: timeout']);
  assert.equal(backend.isRunning(), false);
  await client.dispose();
  setNativeModule(false);
});

test('external frames stay on the WebView backend: clear error on the native one', async () => {
  setNativeModule(true);
  const { client } = makeClient(TOKEN, { model: 'posetrackernet' });
  await assert.rejects(() => client.warmupExternal(), /preferredBackend: 'webview'/);
  await assert.rejects(
    () => client.processFrame({ base64: 'AAAA', width: 2, height: 2, timestampMs: 1 }),
    /preferredBackend: 'webview'/,
  );
  await client.dispose();
  setNativeModule(false);
});

// ---------------------------------------------------------------------------
// Skeleton
// ---------------------------------------------------------------------------

test('skeleton: the model own skeleton by default, a custom definition when usable', () => {
  assert.equal(map.activeNativeSkeleton(null), POSETRACKERNET_SKELETON_DEFINITION);
  assert.equal(map.activeNativeSkeleton({ keypoints: [] }), POSETRACKERNET_SKELETON_DEFINITION);
  const own = map.nativeSkeletonSpec(map.activeNativeSkeleton(undefined));
  assert.equal(own.lines.length, 2 * POSETRACKERNET_SKELETON_DEFINITION.keypoint_lines.length);
  assert.equal(own.lines.length, 68);
  assert.deepEqual(own.points, [...Array(39).keys()]);
  assert.deepEqual(
    { lineColor: own.lineColor, lineWidth: own.lineWidth, fillColor: own.fillColor, strokeColor: own.strokeColor, strokeWidth: own.strokeWidth, radius: own.radius },
    { lineColor: '#010A73', lineWidth: 4, fillColor: '#010A73', strokeColor: '#FFC300', strokeWidth: 4, radius: 8 },
  );
  // First line of the definition: right_shoulder||left_shoulder -> indices 6, 5.
  assert.deepEqual(own.lines.slice(0, 2), [6, 5]);

  // The same lines as the vendored Android core draws by default.
  const kotlin = fs.readFileSync(
    path.join(__dirname, '../android/generated/posetrackernet/java/com/posetracker/posetrackernet/core/Model.kt'),
    'utf8',
  );
  const block = /val SKELETON_LINES = listOf\(([\s\S]*?)\n  \)/.exec(kotlin)[1];
  const pairs = [...block.matchAll(/"([a-z0-9_]+)" to "([a-z0-9_]+)"/g)].map((m) => `${m[1]}||${m[2]}`);
  assert.deepEqual(pairs, POSETRACKERNET_SKELETON_DEFINITION.keypoint_lines);

  const custom = {
    keypoints: ['nose', 'left_wrist', 'not_a_keypoint'],
    keypoint_lines: ['left_wrist||left_elbow', 'nose||not_a_keypoint', 'broken'],
    circles: { circleFillColor: '#FF0000', circleStrokeColor: '#00FF00', strokeWidth: '2', radius: 5 },
    lines: { lineStrokeColor: '#0000FF', strokeWidth: '3' },
  };
  assert.equal(map.activeNativeSkeleton(custom), custom);
  assert.deepEqual(map.nativeSkeletonSpec(custom), {
    lines: [9, 7],
    points: [0, 9],
    lineColor: '#0000FF',
    lineWidth: 3,
    fillColor: '#FF0000',
    strokeColor: '#00FF00',
    strokeWidth: 2,
    radius: 5,
  });
  // The MoveNet skeleton on this model: 12 lines, 17 circles.
  const coco = map.nativeSkeletonSpec(DEFAULT_SKELETON_DEFINITION);
  assert.equal(coco.lines.length, 24);
  assert.deepEqual(coco.points, [...Array(17).keys()]);
});

// ---------------------------------------------------------------------------
// Packaging
// ---------------------------------------------------------------------------

test('autolinking: native code linked by default, left out when the host opts out', () => {
  const file = path.join(__dirname, '../react-native.config.js');
  const load = (env) => {
    const previous = process.env.POSETRACKER_NATIVE_POSETRACKERNET;
    if (env === undefined) delete process.env.POSETRACKER_NATIVE_POSETRACKERNET;
    else process.env.POSETRACKER_NATIVE_POSETRACKERNET = env;
    delete require.cache[require.resolve(file)];
    try {
      return require(file).dependency.platforms;
    } finally {
      if (previous === undefined) delete process.env.POSETRACKER_NATIVE_POSETRACKERNET;
      else process.env.POSETRACKER_NATIVE_POSETRACKERNET = previous;
    }
  };
  const linked = load(undefined);
  assert.equal(linked.android.packageInstance, 'new PoseTrackerNetPackage()');
  assert.ok(fs.existsSync(path.join(__dirname, '..', linked.android.sourceDir, 'build.gradle')));
  assert.deepEqual(linked.ios, {});
  const out = load('0');
  assert.equal(out.android, null);
  // iOS stays linked only for the Vision plugin, when the host has vision-camera (not here).
  assert.equal(out.ios, null);
});

test('vendored cores: generated folders carry their source commit and no model, key or token', () => {
  const roots = [
    path.join(__dirname, '../android/generated/posetrackernet'),
    path.join(__dirname, '../ios/PoseTrackerNetNative/generated/posetrackernet'),
  ];
  for (const root of roots) {
    const note = fs.readFileSync(path.join(root, 'SOURCE.txt'), 'utf8');
    assert.match(note, /commit: [0-9a-f]{40}/);
    assert.match(note, /DO NOT EDIT/);
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    for (const file of walk(root)) {
      assert.ok(!/\.(tflite|bin|ptn|enc)$/.test(file), `no model file: ${file}`);
      assert.ok(fs.statSync(file).size < 200000, `source-sized: ${file}`);
    }
  }
});
