"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NativePoseTrackerNetView = NativePoseTrackerNetView;
const jsx_runtime_1 = require("react/jsx-runtime");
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
const react_1 = require("react");
const react_native_1 = require("react-native");
const PoseTrackerProvider_1 = require("../PoseTrackerProvider");
const mapNative_1 = require("../backends/posetrackernet/mapNative");
const nativeModule_1 = require("../backends/posetrackernet/nativeModule");
const brandAssets_1 = require("../backends/webview/brandAssets");
const poseHtml_1 = require("../backends/webview/poseHtml");
const features_1 = require("../types/features");
let nativeView = null;
function getNativeView() {
    // Registered once: requireNativeComponent throws on a second call for the same name.
    if (!nativeView) {
        nativeView = (0, react_native_1.requireNativeComponent)(nativeModule_1.POSETRACKERNET_NATIVE_VIEW_NAME);
    }
    return nativeView;
}
let nextInstanceId = 1;
const CAMERA_DENIED_MESSAGE = 'PoseTrackerNet: the camera permission is not granted. Ask for it before opening the camera screen.';
const CAMERA_ONLY_MESSAGE = 'The PoseTrackerNet native backend reads the camera only. For source="video" or "image", ' +
    "create the client with preferredBackend: 'webview'.";
function NativePoseTrackerNetView(props) {
    const { backend } = props;
    const { client, manifest } = (0, PoseTrackerProvider_1.usePoseTracker)();
    const coldStart = props.coldStart ?? 'full';
    const facing = props.position === 'back' ? 'back' : 'front';
    const drawSkeleton = props.drawSkeleton ?? true;
    const drawPlacementBox = props.drawPlacementBox ?? true;
    const placementPaddingPercent = props.placementPaddingPercent ?? 10;
    const cameraSource = (props.source ?? 'camera') === 'camera';
    const loadingText = typeof props.loadingText === 'string' && props.loadingText.trim().length > 0
        ? props.loadingText.trim()
        : poseHtml_1.DEFAULT_LOADING_TEXT;
    const planType = manifest?.plan?.plan ?? client.getPlanType();
    const showWatermark = coldStart === 'basic' ? false : (props.showWatermark ?? (0, features_1.shouldShowWatermark)(planType));
    // One id per mount: the native side stamps its events with it.
    const instanceId = (0, react_1.useMemo)(() => nextInstanceId++, []);
    const [error, setError] = (0, react_1.useState)(null);
    const [permitted, setPermitted] = (0, react_1.useState)(react_native_1.Platform.OS !== 'android');
    const [running, setRunning] = (0, react_1.useState)(false);
    const [paused, setPaused] = (0, react_1.useState)(react_native_1.AppState.currentState === 'background');
    const [showPlacementBox, setShowPlacementBox] = (0, react_1.useState)(false);
    const [resolvedSkeleton, setResolvedSkeleton] = (0, react_1.useState)(props.skeletonDef ?? null);
    const onPoseRef = (0, react_1.useRef)(props.onPose);
    onPoseRef.current = props.onPose;
    // What the core needs. A missing API key is the same error as on the
    // WebView path (view text + `error` event `invalid_token`).
    const core = (0, react_1.useMemo)(() => {
        if (coldStart !== 'full' || !cameraSource)
            return null;
        try {
            return client.getPoseTrackerNetNativeConfig();
        }
        catch (err) {
            return err instanceof Error ? err : new Error(String(err));
        }
    }, [client, coldStart, cameraSource]);
    const coreError = core instanceof Error ? core.message : null;
    const config = (0, react_1.useMemo)(() => (core && !(core instanceof Error) ? { instanceId, ...core, facing } : null), [core, instanceId, facing]);
    // Custom skeleton: explicit definition wins; else fetch by uuid (same rule as the WebView view).
    (0, react_1.useEffect)(() => {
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
            if (!cancelled)
                setResolvedSkeleton(def);
        })
            .catch(() => {
            if (!cancelled)
                setResolvedSkeleton(null);
        });
        return () => {
            cancelled = true;
        };
    }, [client, props.skeletonDef, props.skeletonUuid]);
    const skeleton = (0, react_1.useMemo)(() => {
        const spec = (0, mapNative_1.nativeSkeletonSpec)((0, mapNative_1.activeNativeSkeleton)(resolvedSkeleton));
        const color = (value, fallback) => {
            const parsed = (0, react_native_1.processColor)(value) ?? (0, react_native_1.processColor)(fallback);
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
    (0, react_1.useEffect)(() => {
        if (!drawPlacementBox) {
            setShowPlacementBox(false);
            return;
        }
        return client.addEventListener((event) => {
            if (event.type === 'posture') {
                setShowPlacementBox(!event.ready);
            }
            else if (event.type === 'exercise_summary') {
                setShowPlacementBox(false);
            }
        });
    }, [client, drawPlacementBox]);
    // Android: the core does not ask for the camera. Ask when it is not granted
    // yet, and keep looking: the host app usually asks too (docs/PERMISSIONS.md),
    // and only one of two requests made at the same time gets the answer.
    (0, react_1.useEffect)(() => {
        if (react_native_1.Platform.OS !== 'android' || !config || permitted)
            return;
        let done = false;
        let timer;
        const permission = react_native_1.PermissionsAndroid.PERMISSIONS.CAMERA ?? 'android.permission.CAMERA';
        const refuse = () => {
            if (done)
                return;
            done = true;
            setError(CAMERA_DENIED_MESSAGE);
            backend.handleNativeError({ id: instanceId, kind: 'Camera', message: CAMERA_DENIED_MESSAGE });
        };
        const look = () => {
            react_native_1.PermissionsAndroid.check(permission)
                .then((granted) => {
                if (done)
                    return;
                if (granted) {
                    done = true;
                    setPermitted(true);
                }
                else {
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
        react_native_1.PermissionsAndroid.check(permission)
            .then((granted) => {
            if (done)
                return;
            if (granted) {
                done = true;
                setPermitted(true);
                return;
            }
            look();
            react_native_1.PermissionsAndroid.request(permission)
                .then((answer) => {
                if (answer === react_native_1.PermissionsAndroid.RESULTS.DENIED || answer === react_native_1.PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
                    // Another request may have been granted meanwhile: the check decides.
                    react_native_1.PermissionsAndroid.check(permission)
                        .then((granted2) => {
                        if (!granted2)
                            refuse();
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
            if (timer)
                clearTimeout(timer);
        };
    }, [backend, config, instanceId, permitted]);
    // Events of the native core -> the backend -> the client (keypoints, exercises).
    (0, react_1.useEffect)(() => {
        if (coldStart !== 'full')
            return;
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
    (0, react_1.useEffect)(() => {
        if (!config || !permitted)
            return;
        setRunning(false);
        setError(null);
        backend.notifyStarting();
    }, [backend, config, permitted]);
    // Battery / thermal safety, as the WebView view: release the camera while
    // the app is in the background ('inactive' overlays are ignored).
    (0, react_1.useEffect)(() => {
        const sub = react_native_1.AppState.addEventListener('change', (state) => {
            if (state === 'background')
                setPaused(true);
            else if (state === 'active')
                setPaused(false);
        });
        return () => sub.remove();
    }, []);
    if (coldStart !== 'full') {
        // Model-only warm-up has no native equivalent: the core loads the model
        // when the camera view mounts. Nothing to show, nothing to prompt.
        return (0, jsx_runtime_1.jsx)(react_native_1.View, { style: [styles.fill, props.style] });
    }
    const message = !cameraSource ? CAMERA_ONLY_MESSAGE : (coreError ?? error);
    if (message) {
        return ((0, jsx_runtime_1.jsx)(react_native_1.View, { style: [styles.fill, styles.center, props.style], children: (0, jsx_runtime_1.jsx)(react_native_1.Text, { style: styles.error, children: message }) }));
    }
    if (!config || !permitted) {
        return (0, jsx_runtime_1.jsx)(react_native_1.View, { style: [styles.fill, props.style] });
    }
    const NativeView = getNativeView();
    return ((0, jsx_runtime_1.jsxs)(react_native_1.View, { style: [styles.fill, props.style], collapsable: false, children: [(0, jsx_runtime_1.jsx)(NativeView, { style: react_native_1.StyleSheet.absoluteFill, config: config, drawSkeleton: drawSkeleton, skeleton: skeleton, paused: paused }), running ? null : ((0, jsx_runtime_1.jsxs)(react_native_1.View, { style: styles.boot, pointerEvents: "none", children: [(0, jsx_runtime_1.jsx)(react_native_1.Text, { style: styles.bootPowered, children: "POWERED BY" }), (0, jsx_runtime_1.jsx)(react_native_1.View, { style: styles.bootLogoBox, children: (0, jsx_runtime_1.jsx)(react_native_1.Image, { source: { uri: brandAssets_1.POSETRACKER_LOGO_DATA_URL }, style: styles.bootLogo, resizeMode: "contain" }) }), (0, jsx_runtime_1.jsx)(react_native_1.ActivityIndicator, { color: "#FFC300", style: styles.bootSpinner }), (0, jsx_runtime_1.jsx)(react_native_1.Text, { style: styles.bootMessage, children: loadingText })] })), showPlacementBox ? (0, jsx_runtime_1.jsx)(PlacementZone, { paddingPercent: placementPaddingPercent }) : null, showWatermark && running ? ((0, jsx_runtime_1.jsx)(react_native_1.Text, { style: styles.watermark, accessibilityRole: "link", onPress: () => {
                    react_native_1.Linking.openURL(poseHtml_1.WATERMARK_URL).catch(() => undefined);
                }, children: "Powered by PoseTracker" })) : null, props.children] }));
}
/** Same placement zone as the WebView view: outside dim `#000` at 0.55, frame `#4DD21D`. */
function PlacementZone({ paddingPercent }) {
    const pad = `${paddingPercent}%`;
    return ((0, jsx_runtime_1.jsxs)(react_native_1.View, { pointerEvents: "none", style: react_native_1.StyleSheet.absoluteFill, children: [(0, jsx_runtime_1.jsx)(react_native_1.View, { style: [styles.placementDim, { top: 0, left: 0, right: 0, height: pad }] }), (0, jsx_runtime_1.jsx)(react_native_1.View, { style: [styles.placementDim, { bottom: 0, left: 0, right: 0, height: pad }] }), (0, jsx_runtime_1.jsx)(react_native_1.View, { style: [styles.placementDim, { top: pad, bottom: pad, left: 0, width: pad }] }), (0, jsx_runtime_1.jsx)(react_native_1.View, { style: [styles.placementDim, { top: pad, bottom: pad, right: 0, width: pad }] }), (0, jsx_runtime_1.jsx)(react_native_1.View, { style: [styles.placementBox, { top: pad, bottom: pad, left: pad, right: pad }] })] }));
}
const styles = react_native_1.StyleSheet.create({
    fill: { flex: 1, backgroundColor: '#000' },
    center: { alignItems: 'center', justifyContent: 'center', padding: 16 },
    error: { color: '#FE8370', textAlign: 'center', fontSize: 13 },
    boot: {
        ...react_native_1.StyleSheet.absoluteFillObject,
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
