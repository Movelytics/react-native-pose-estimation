/**
 * Autolinking of this package's native code.
 *
 * Two native parts, both optional at run time (the WebView runtime needs
 * neither):
 *
 * 1. The PoseTrackerNet native backend (`model: 'posetrackernet'` at the
 *    camera's rate): `android/` (Kotlin module + the vendored core) and, on
 *    iOS, the PoseTrackerNet sources of the `PoseTrackerVision` pod. Linked
 *    by default in development / production builds. A host that does not use
 *    this model natively can leave it out (no LiteRT / TensorFlow Lite, no
 *    CameraX added to the app):
 *      - environment: POSETRACKER_NATIVE_POSETRACKERNET=0 at build time, or
 *      - the app's package.json: { "posetracker": { "nativePoseTrackerNet": false } }
 *    Without it the model runs in the WebView, as in Expo Go.
 *
 * 2. The Apple Vision frame-processor plugin (iOS). It compiles against the
 *    VisionCamera pod, so it is part of the pod only when the host app
 *    installed react-native-vision-camera.
 *
 * iOS has ONE pod for both (`PoseTrackerVision.podspec`, the historical
 * name): autolinking links a single podspec per package. The podspec applies
 * the same two rules to choose its sources.
 */
const fs = require('fs');
const path = require('path');

function hostDirectories() {
  const cwd = process.cwd();
  const candidates = [cwd];
  const base = path.basename(cwd);
  if (base === 'ios' || base === 'android') {
    candidates.push(path.dirname(cwd));
  }
  return candidates;
}

function hostHasVisionCamera() {
  return hostDirectories().some((dir) =>
    fs.existsSync(path.join(dir, 'node_modules', 'react-native-vision-camera', 'package.json')),
  );
}

/** False when the host opted out of the PoseTrackerNet native backend. */
function hostWantsNativePoseTrackerNet() {
  const env = (process.env.POSETRACKER_NATIVE_POSETRACKERNET || '').trim().toLowerCase();
  if (env === '0' || env === 'false' || env === 'no' || env === 'off') return false;
  if (env === '1' || env === 'true' || env === 'yes' || env === 'on') return true;
  for (const dir of hostDirectories()) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      if (pkg && pkg.posetracker && pkg.posetracker.nativePoseTrackerNet === false) return false;
    } catch {
      // No package.json here.
    }
  }
  return true;
}

const nativePoseTrackerNet = hostWantsNativePoseTrackerNet();

module.exports = {
  dependency: {
    platforms: {
      android: nativePoseTrackerNet
        ? {
            sourceDir: './android',
            packageImportPath: 'import com.posetracker.rn.posetrackernet.PoseTrackerNetPackage;',
            packageInstance: 'new PoseTrackerNetPackage()',
          }
        : null,
      ios: nativePoseTrackerNet || hostHasVisionCamera() ? {} : null,
    },
  },
};
