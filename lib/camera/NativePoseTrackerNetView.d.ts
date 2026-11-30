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
import React from 'react';
import type { NativePoseTrackerNetBackend } from '../backends/posetrackernet/NativePoseTrackerNetBackend';
import type { WebViewPoseViewProps } from './WebViewPoseView';
export declare function NativePoseTrackerNetView(props: WebViewPoseViewProps & {
    backend: NativePoseTrackerNetBackend;
}): React.ReactElement;
