/**
 * Camera + inference surface of the PoseTrackerNet native backend.
 *
 * Not mounted by apps: {@link WebViewPoseView} renders it instead of the
 * WebView when the client runs `model: 'posetrackernet'` on the native
 * backend, with the same props. The native view shows the camera (cropped to
 * fill, like the page's `object-fit: cover`) and draws the skeleton; the
 * watermark, the loading cover and the placement zone are React Native views
 * over it.
 *
 * Not available on this backend: `source="video" | "image"` and external
 * frames (the native core reads the camera only) — use
 * `preferredBackend: 'webview'` for those.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Image,
  Linking,
  PermissionsAndroid,
  Platform,
  processColor,
  requireNativeComponent,
  StyleSheet,
  Text,
  View,
  type HostComponent,
} from 'react-native';

import { usePoseTracker } from '../PoseTrackerProvider';
import type { NativePoseTrackerNetBackend } from '../backends/posetrackernet/NativePoseTrackerNetBackend';
import { activeNativeSkeleton, nativeSkeletonSpec } from '../backends/posetrackernet/mapNative';
import { POSETRACKERNET_NATIVE_VIEW_NAME } from '../backends/posetrackernet/nativeModule';
import { POSETRACKER_LOGO_DATA_URL } from '../backends/webview/brandAssets';
import { DEFAULT_LOADING_TEXT, WATERMARK_URL } from '../backends/webview/poseHtml';
import { shouldShowWatermark } from '../types/features';
import type { SkeletonDefinition } from '../types/skeleton';
import type { WebViewPoseViewProps } from './WebViewPoseView';

interface NativeViewProps {
  style?: unknown;
  config: {
    instanceId: number;
    apiKey: string;
    apiBase: string;
    variant: string;
    facing: 'front' | 'back';
  };
  drawSkeleton: boolean;
  skeleton: Record<string, unknown>;
  paused: boolean;
}

let nativeView: HostComponent<NativeViewProps> | null = null;
function getNativeView(): HostComponent<NativeViewProps> {
  // Registered once: requireNativeComponent throws on a second call for the same name.
  if (!nativeView) {
    nativeView = requireNativeComponent<NativeViewProps>(POSETRACKERNET_NATIVE_VIEW_NAME);
  }
  return nativeView;
}

let nextInstanceId = 1;

const CAMERA_DENIED_MESSAGE =
  'PoseTrackerNet: the camera permission is not granted. Ask for it before opening the camera screen.';
const CAMERA_ONLY_MESSAGE =
  'The PoseTrackerNet native backend reads the camera only. For source="video" or "image", ' +
  "create the client with preferredBackend: 'webview'.";

export function NativePoseTrackerNetView(
  props: WebViewPoseViewProps & { backend: NativePoseTrackerNetBackend },
): React.ReactElement {
  const { backend } = props;
  const { client, manifest } = usePoseTracker();
  const coldStart = props.coldStart ?? 'full';
  const facing: 'front' | 'back' = props.position === 'back' ? 'back' : 'front';
  const drawSkeleton = props.drawSkeleton ?? true;
  const drawPlacementBox = props.drawPlacementBox ?? true;
  const placementPaddingPercent = props.placementPaddingPercent ?? 10;
  const cameraSource = (props.source ?? 'camera') === 'camera';
  const loadingText =
    typeof props.loadingText === 'string' && props.loadingText.trim().length > 0
      ? props.loadingText.trim()
      : DEFAULT_LOADING_TEXT;
  const planType = manifest?.plan?.plan ?? client.getPlanType();
  const showWatermark =
    coldStart === 'basic' ? false : (props.showWatermark ?? shouldShowWatermark(planType));

  // One id per mount: the native side stamps its events with it.
  const instanceId = useMemo(() => nextInstanceId++, []);
  const [error, setError] = useState<string | null>(null);
  const [permitted, setPermitted] = useState<boolean>(Platform.OS !== 'android');
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(AppState.currentState === 'background');
  const [showPlacementBox, setShowPlacementBox] = useState(false);
  const [resolvedSkeleton, setResolvedSkeleton] = useState<SkeletonDefinition | null>(
    props.skeletonDef ?? null,
  );
  const onPoseRef = useRef(props.onPose);
  onPoseRef.current = props.onPose;

  // What the core needs. A missing API key is the same error as on the
  // WebView path (view text + `error` event `invalid_token`).
  const core = useMemo(() => {
    if (coldStart !== 'full' || !cameraSource) return null;
    try {
      return client.getPoseTrackerNetNativeConfig();
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    }
  }, [client, coldStart, cameraSource]);
  const coreError = core instanceof Error ? core.message : null;
  const config = useMemo(
    () => (core && !(core instanceof Error) ? { instanceId, ...core, facing } : null),
    [core, instanceId, facing],
  );

  // Custom skeleton: explicit definition wins; else fetch by uuid (same rule as the WebView view).
  useEffect(() => {
    if (props.skeletonDef) {
      setResolvedSkeleton(props.skeletonDef);
      return;
    }
    const uuid = props.skeletonUuid?.trim();
    if (!uuid || uuid === 'true' || uuid === 'false') {
      setResolvedSkeleton(null);
      return;
    }
    let cancelled = false;
    client
      .fetchSkeleton(uuid)
      .then((def) => {
        if (!cancelled) setResolvedSkeleton(def);
      })
      .catch(() => {
        if (!cancelled) setResolvedSkeleton(null);
      });
    return () => {
      cancelled = true;
    };
  }, [client, props.skeletonDef, props.skeletonUuid]);

  const skeleton = useMemo(() => {
    const spec = nativeSkeletonSpec(activeNativeSkeleton(resolvedSkeleton));
    const color = (value: string, fallback: string): number => {
      const parsed = processColor(value) ?? processColor(fallback);
      return typeof parsed === 'number' ? parsed : 0xff010a73;
    };
    return {
      lines: spec.lines,
      points: spec.points,
      lineColor: color(spec.lineColor, '#010A73'),
      lineWidth: spec.lineWidth,
      fillColor: color(spec.fillColor, '#010A73'),
      strokeColor: color(spec.strokeColor, '#FFC300'),
      strokeWidth: spec.strokeWidth,
      radius: spec.radius,
    };
  }, [resolvedSkeleton]);

  // Placement zone while the active exercise reports the posture as not ready.
  useEffect(() => {
    if (!drawPlacementBox) {
      setShowPlacementBox(false);
      return;
    }
    return client.addEventListener((event) => {
      if (event.type === 'posture') {
        setShowPlacementBox(!event.ready);
      } else if (event.type === 'exercise_summary') {
        setShowPlacementBox(false);
      }
    });
  }, [client, drawPlacementBox]);

  // Android: the core does not ask for the camera. Ask when it is not granted
  // yet, and keep looking: the host app usually asks too (docs/PERMISSIONS.md),
  // and only one of two requests made at the same time gets the answer.
  useEffect(() => {
    if (Platform.OS !== 'android' || !config || permitted) return;
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const permission = PermissionsAndroid.PERMISSIONS.CAMERA ?? 'android.permission.CAMERA';
    const refuse = () => {
      if (done) return;
      done = true;
      setError(CAMERA_DENIED_MESSAGE);
      backend.handleNativeError({ id: instanceId, kind: 'Camera', message: CAMERA_DENIED_MESSAGE });
    };
    const look = (): void => {
      PermissionsAndroid.check(permission)
        .then((granted) => {
          if (done) return;
          if (granted) {
            done = true;
            setPermitted(true);
          } else {
            timer = setTimeout(look, 400);
          }
        })
        .catch(() => {
          // Let the core report the permission itself.
          if (!done) {
            done = true;
            setPermitted(true);
          }
        });
    };
    PermissionsAndroid.check(permission)
      .then((granted) => {
        if (done) return;
        if (granted) {
          done = true;
          setPermitted(true);
          return;
        }
        look();
        PermissionsAndroid.request(permission)
          .then((answer) => {
            if (answer === PermissionsAndroid.RESULTS.DENIED || answer === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
              // Another request may have been granted meanwhile: the check decides.
              PermissionsAndroid.check(permission)
                .then((granted2) => {
                  if (!granted2) refuse();
                })
                .catch(() => undefined);
            }
          })
          .catch(() => undefined);
      })
      .catch(() => {
        if (!done) {
          done = true;
          setPermitted(true);
        }
      });
    return () => {
      done = true;
      if (timer) clearTimeout(timer);
    };
  }, [backend, config, instanceId, permitted]);

  // Events of the native core -> the backend -> the client (keypoints, exercises).
  useEffect(() => {
    if (coldStart !== 'full') return;
    backend.setAttached(true, instanceId);
    backend.setOnPose((pose, inferenceTimeMs) => {
      setRunning(true);
      client.ingestPose(pose);
      onPoseRef.current?.(pose, { inferenceTimeMs, timestampMs: pose.timestampMs });
    });
    // The core stops on an error: its message replaces the camera, as the
    // WebView view does for a runtime that cannot start.
    backend.setOnError((text) => setError(text));
    return () => {
      backend.setOnPose(undefined);
      backend.setOnError(undefined);
      backend.setAttached(false);
    };
  }, [backend, client, coldStart, instanceId]);

  // A (re)start of the core: mount, camera facing, API key.
  useEffect(() => {
    if (!config || !permitted) return;
    setRunning(false);
    setError(null);
    backend.notifyStarting();
  }, [backend, config, permitted]);

  // Battery / thermal safety, as the WebView view: release the camera while
  // the app is in the background ('inactive' overlays are ignored).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') setPaused(true);
      else if (state === 'active') setPaused(false);
    });
    return () => sub.remove();
  }, []);

  if (coldStart !== 'full') {
    // Model-only warm-up has no native equivalent: the core loads the model
    // when the camera view mounts. Nothing to show, nothing to prompt.
    return <View style={[styles.fill, props.style]} />;
  }

  const message = !cameraSource ? CAMERA_ONLY_MESSAGE : (coreError ?? error);
  if (message) {
    return (
      <View style={[styles.fill, styles.center, props.style]}>
        <Text style={styles.error}>{message}</Text>
      </View>
    );
  }

  if (!config || !permitted) {
    return <View style={[styles.fill, props.style]} />;
  }

  const NativeView = getNativeView();
  return (
    <View style={[styles.fill, props.style]} collapsable={false}>
      <NativeView
        style={StyleSheet.absoluteFill}
        config={config}
        drawSkeleton={drawSkeleton}
        skeleton={skeleton}
        paused={paused}
      />
      {running ? null : (
        <View style={styles.boot} pointerEvents="none">
          <Text style={styles.bootPowered}>POWERED BY</Text>
          <View style={styles.bootLogoBox}>
            <Image source={{ uri: POSETRACKER_LOGO_DATA_URL }} style={styles.bootLogo} resizeMode="contain" />
          </View>
          <ActivityIndicator color="#FFC300" style={styles.bootSpinner} />
          <Text style={styles.bootMessage}>{loadingText}</Text>
        </View>
      )}
      {showPlacementBox ? <PlacementZone paddingPercent={placementPaddingPercent} /> : null}
      {showWatermark && running ? (
        <Text
          style={styles.watermark}
          accessibilityRole="link"
          onPress={() => {
            Linking.openURL(WATERMARK_URL).catch(() => undefined);
          }}
        >
          Powered by PoseTracker
        </Text>
      ) : null}
      {props.children}
    </View>
  );
}

/** Same placement zone as the WebView view: outside dim `#000` at 0.55, frame `#4DD21D`. */
function PlacementZone({ paddingPercent }: { paddingPercent: number }) {
  const pad = `${paddingPercent}%` as `${number}%`;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={[styles.placementDim, { top: 0, left: 0, right: 0, height: pad }]} />
      <View style={[styles.placementDim, { bottom: 0, left: 0, right: 0, height: pad }]} />
      <View style={[styles.placementDim, { top: pad, bottom: pad, left: 0, width: pad }]} />
      <View style={[styles.placementDim, { top: pad, bottom: pad, right: 0, width: pad }]} />
      <View style={[styles.placementBox, { top: pad, bottom: pad, left: pad, right: pad }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#000' },
  center: { alignItems: 'center', justifyContent: 'center', padding: 16 },
  error: { color: '#FE8370', textAlign: 'center', fontSize: 13 },
  boot: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0a0a0a',
    padding: 24,
  },
  bootPowered: {
    color: 'rgba(255,255,255,0.55)',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 1.5,
    marginBottom: 10,
  },
  bootLogoBox: {
    backgroundColor: '#3a3a3a',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 10,
    marginBottom: 22,
  },
  bootLogo: { width: 188, height: 34 },
  bootSpinner: { marginBottom: 16 },
  bootMessage: { color: '#e8e8e8', fontSize: 14, fontWeight: '500', textAlign: 'center' },
  watermark: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
    textDecorationLine: 'underline',
    textShadowColor: 'rgba(0,0,0,0.55)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  placementDim: { position: 'absolute', backgroundColor: 'rgba(0,0,0,0.55)' },
  placementBox: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: '#4DD21D',
    backgroundColor: 'rgba(0,0,0,0)',
  },
});
