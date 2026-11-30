/**
 * PoseTrackerNet selection (model: 'posetrackernet') against the compiled
 * package. Run: npm run build && npm test
 *
 * Checks the React Native side only: model resolution, the "needs an API key"
 * error, what reaches the WebView page, the 17-keypoint engine input and the
 * licence metadata. The model itself is not run here (no WebView in Node).
 * Same file in both packages (offline and light).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const { test } = require('node:test');

const stub = path.join(__dirname, 'stubs/react-native.cjs');
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function resolve(request, ...rest) {
  if (request === 'react-native') return stub;
  return originalResolve.call(this, request, ...rest);
};

globalThis.fetch = async () => {
  throw new Error('offline (test)');
};

const { PoseTrackerClient } = require('../lib/client');
const { WebViewPoseBackend } = require('../lib/backends/webview/WebViewPoseBackend');
const { buildPoseHtml } = require('../lib/backends/webview/poseHtml');
const models = require('../lib/models/poseModels');
const {
  COCO_KEYPOINT_NAMES,
  POSETRACKERNET_EXTRA_KEYPOINT_NAMES,
  POSETRACKERNET_KEYPOINT_NAMES,
} = require('../lib/types/pose');
const {
  DEFAULT_SKELETON_DEFINITION,
  POSETRACKERNET_SKELETON_DEFINITION,
} = require('../lib/types/skeleton');

const TOKEN = 'test-token-not-a-real-key';
const PAGE_GLOBAL = ';window.__PT_PTN=';

function makeClient(apiToken, options = {}) {
  const backend = new WebViewPoseBackend();
  const events = [];
  const client = new PoseTrackerClient(apiToken, {
    backend,
    fileStore: null,
    usageTracker: { flushQueue: async () => {}, trackAnonymous: async () => {}, trackMetered: async () => {} },
    onDiagnostic: () => {},
    ...options,
  });
  client.addEventListener((e) => events.push(e));
  return { client, backend, events };
}

function pose39() {
  return {
    keypoints: POSETRACKERNET_KEYPOINT_NAMES.map((name, i) => ({ name, x: i / 100, y: i / 200, score: 0.9 })),
    score: 0.9,
    timestampMs: 1000,
  };
}

test('aliases resolve to PoseTrackerNet; MoveNet stays the default', () => {
  assert.equal(models.resolvePoseModel().kind, 'movenet-graph');
  assert.equal(models.resolvePoseModel({ model: 'movenet' }).modelId, 'movenet-singlepose-lightning');
  assert.equal(models.resolvePoseModel({ model: 'blazepose' }).kind, 'blazepose');
  for (const [alias, variant] of [
    ['posetrackernet', 'lite'],
    ['posetrackernet-lite', 'lite'],
    ['PoseTrackerNet-Ultra', 'ultra'],
    ['PoseTrackerNet-Full', 'ultra'], // former name
  ]) {
    const resolved = models.resolvePoseModel({ model: alias });
    assert.equal(resolved.kind, 'posetrackernet');
    assert.equal(resolved.variant, variant);
    assert.equal(resolved.modelId, `posetrackernet-${variant}`);
  }
  assert.equal(models.isPoseTrackerNetModel('movenet'), false);
  assert.equal(models.isPoseTrackerNetModel(undefined), false);
});

test('39 names: the 17 COCO names first, unchanged, then 22 extras', () => {
  assert.equal(POSETRACKERNET_KEYPOINT_NAMES.length, 39);
  assert.equal(models.POSETRACKERNET_KEYPOINT_COUNT, 39);
  assert.equal(POSETRACKERNET_EXTRA_KEYPOINT_NAMES.length, 22);
  assert.deepEqual(POSETRACKERNET_KEYPOINT_NAMES.slice(0, 17), [...COCO_KEYPOINT_NAMES]);
  assert.equal(new Set(POSETRACKERNET_KEYPOINT_NAMES).size, 39);
});

test('the TypeScript names and skeleton match the module inlined in the page runtime', () => {
  const runtime = fs.readFileSync(path.join(__dirname, '../runtime/pose-runtime.js'), 'utf8');
  const begin = runtime.indexOf('function definePoseTrackerNet() {');
  const end = runtime.indexOf('// <<< POSETRACKERNET MODULE (generated) <<<');
  assert.ok(begin > 0 && end > begin, 'module block present');
  const ptn = new Function(`${runtime.slice(begin, end)}; return definePoseTrackerNet();`)();
  assert.deepEqual(ptn.SKELETON.keypoints, [...POSETRACKERNET_KEYPOINT_NAMES]);
  assert.deepEqual(ptn.SKELETON, POSETRACKERNET_SKELETON_DEFINITION);
  assert.equal(ptn.DEFAULTS.minScore, models.POSETRACKERNET_MIN_SCORE);
  assert.equal(ptn.DEFAULTS.trackingScore, 0.5);
  assert.deepEqual(
    POSETRACKERNET_SKELETON_DEFINITION.keypoint_lines.slice(0, DEFAULT_SKELETON_DEFINITION.keypoint_lines.length),
    DEFAULT_SKELETON_DEFINITION.keypoint_lines,
  );
  // Order sent to React Native: toPoseTrackerKeypoints of a pose in model order.
  const sent = ptn.toPoseTrackerKeypoints(ptn.KEYPOINTS.map((name) => ({ name, x: 0, y: 0, score: 0.69 })));
  assert.deepEqual(sent.map((k) => k.name), [...POSETRACKERNET_KEYPOINT_NAMES]);
  assert.ok(sent.every((k) => k.score === 0), 'nothing under 0.7');
});

test('without an API key: clear error, no fallback to MoveNet', async () => {
  const { client, events } = makeClient(undefined, { model: 'posetrackernet' });
  await assert.rejects(() => client.getRuntimeParts(), /PoseTrackerNet needs an API key and an internet connection/);
  const error = events.find((e) => e.type === 'error');
  assert.equal(error.code, 'invalid_token');
  assert.equal(error.message, models.POSETRACKERNET_NEEDS_API_KEY_MESSAGE);
  // A key given later is used by the next mount.
  client.configure(TOKEN).catch(() => {});
  const parts = await client.getRuntimeParts();
  assert.equal(parts.modelKind, 'posetrackernet');
  assert.equal(parts.poseTrackerNet.token, TOKEN);
  await client.dispose();
});

test('with an API key: the page gets the endpoint on the configured API base', async () => {
  const { client } = makeClient(TOKEN, { model: 'posetrackernet-ultra', baseUrl: 'http://localhost:1337/' });
  const parts = await client.getRuntimeParts();
  assert.equal(parts.modelId, 'posetrackernet-ultra');
  assert.deepEqual(parts.poseTrackerNet, {
    variant: 'ultra',
    endpoint: 'http://localhost:1337/api/sdk/pose-model',
    token: TOKEN,
    litertUrl: 'https://cdn.jsdelivr.net/npm/@litertjs/core@2.6.0/+esm',
    litertWasmUrl: 'https://cdn.jsdelivr.net/npm/@litertjs/core@2.6.0/wasm/',
  });
  const html = buildPoseHtml(parts, { minScore: 0.25 });
  const at = html.indexOf(PAGE_GLOBAL);
  assert.ok(at > 0, 'page global emitted');
  const config = JSON.parse(/window\.__PT_CONFIG=(\{.*?\});window\.__PT_MODEL/s.exec(html)[1]);
  assert.equal(config.modelKind, 'posetrackernet');
  assert.equal(config.modelId, 'posetrackernet-ultra');
  assert.equal(config.inferFrameSkip, 0);
  assert.ok(!JSON.stringify(config).includes(TOKEN), 'the key is not in __PT_CONFIG');
  assert.equal(html.split(TOKEN).length - 1, 1, 'the key appears once, in its own global');
  assert.ok(html.includes(';window.__PT_MODEL_JSON=null;window.__PT_WEIGHTS_B64=null;window.__PT_WASM_B64=null'), 'no MoveNet graph, no TF.js wasm');
  assert.ok(!html.includes('<script src='), 'no CDN script tag: LiteRT.js is imported by the runtime');
  assert.ok(html.length < 400000, 'no TF.js bundle in the page');
  await client.dispose();
});

test('default model: page config has no PoseTrackerNet entry and no key', async () => {
  const { client } = makeClient(TOKEN);
  const parts = await client.getRuntimeParts();
  assert.notEqual(parts.modelKind, 'posetrackernet');
  assert.ok(!parts.poseTrackerNet);
  const html = buildPoseHtml(parts);
  assert.equal(html.indexOf(PAGE_GLOBAL), -1);
  assert.ok(!html.includes(TOKEN));
  assert.equal(client.getPoseModelInfo(), null);
  await client.dispose();
});

test('the embedded page runtime parses and carries the PoseTrackerNet branch', async () => {
  const { client } = makeClient(TOKEN, { model: 'posetrackernet' });
  const parts = await client.getRuntimeParts();
  assert.doesNotThrow(() => new Function(parts.runtimeJs));
  assert.ok(parts.runtimeJs.includes('function definePoseTrackerNet()'));
  const source = fs.readFileSync(path.join(__dirname, '../runtime/pose-runtime.js'), 'utf8');
  assert.equal(parts.runtimeJs, source.replace(/<\/script/gi, '<\\/script'), 'embedded runtime is up to date');
  await client.dispose();
});

test('keypoints events carry 39 points; the engine session receives the 17', async () => {
  const { client, events } = makeClient(TOKEN, { model: 'posetrackernet' });
  const toEngine = [];
  client.session = { processPose: (p) => toEngine.push(p), end: () => null };
  client.features.keypoints = true;
  client.ingestPose(pose39());
  client.session = null;
  const kp = events.find((e) => e.type === 'keypoints');
  assert.equal(kp.keypoints.length, 39);
  assert.equal(toEngine.length, 1);
  assert.deepEqual(toEngine[0].keypoints.map((k) => k.name), [...COCO_KEYPOINT_NAMES]);
  assert.deepEqual(toEngine[0].keypoints, pose39().keypoints.slice(0, 17));
  assert.equal(toEngine[0].timestampMs, 1000);
  await client.dispose();
});

test('default model: the engine session receives the pose object untouched', async () => {
  const { client } = makeClient(TOKEN);
  const toEngine = [];
  client.session = { processPose: (p) => toEngine.push(p), end: () => null };
  const pose = { ...pose39(), keypoints: pose39().keypoints.slice(0, 17) };
  client.ingestPose(pose);
  client.session = null;
  assert.equal(toEngine[0], pose);
  await client.dispose();
});

test('licence of the granted model is surfaced (getPoseModelInfo + diagnostic)', async () => {
  const lines = [];
  const backend = new WebViewPoseBackend({ onDiagnostic: (l) => lines.push(l) });
  const client = new PoseTrackerClient(TOKEN, {
    backend,
    model: 'posetrackernet',
    fileStore: null,
    usageTracker: { flushQueue: async () => {}, trackAnonymous: async () => {}, trackMetered: async () => {} },
    onDiagnostic: () => {},
  });
  assert.equal(client.getPoseModelInfo(), null);
  backend.handleMessage(
    JSON.stringify({
      type: 'model_info',
      modelId: 'posetrackernet-lite',
      name: 'PoseTrackerNet',
      version: '1.0.0',
      variant: 'lite',
      precision: 'int8',
      accelerator: 'wasm',
      keypoints: 39,
      license: { name: 'PoseTrackerNet licence', notice: 'notice text', attribution: models.POSETRACKERNET_ATTRIBUTION, url: null },
    }),
  );
  const info = client.getPoseModelInfo();
  assert.equal(info.version, '1.0.0');
  assert.equal(info.license.notice, 'notice text');
  assert.equal(info.license.attribution, 'Pose estimation by PoseTrackerNet — posetracker.com');
  assert.ok(lines.some((l) => l.includes('notice text')));
  assert.ok(!lines.some((l) => l.includes(TOKEN)));
  await client.dispose();
});
