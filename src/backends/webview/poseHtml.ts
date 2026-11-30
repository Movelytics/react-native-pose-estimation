/**
 * WebView HTML assembler.
 *
 * Injects the bundled pose runtime (TF.js + MoveNet + pose-pipeline.wasm +
 * page runtime) from {@link getBundledRuntimeParts} into a single HTML
 * string (`source={{ html }}`). Same injection path as before — camera,
 * adaptive quality, postMessage events unchanged.
 *
 * BlazePose (`parts.modelKind === 'blazepose'`): bundled TF.js stays inline;
 * `@tensorflow-models/pose-detection` is loaded from CDN. MoveNet graph
 * artifacts are omitted from the HTML (they remain in the npm package).
 *
 * PoseTrackerNet (`parts.modelKind === 'posetrackernet'`): online only. No
 * TF.js, no MoveNet in the HTML; the page runtime imports LiteRT.js from the
 * CDN and fetches the model from the PoseTracker API (`window.__PT_PTN`).
 */

import { Platform } from 'react-native';
import {
  ANDROID_INFER_FRAME_SKIP,
  ANDROID_INFER_FRAME_SKIP_BLAZEPOSE,
  ANDROID_PERF_DEBUG,
  ANDROID_PREPROCESS_PATH,
  ANDROID_SOFT_CAP_PROFILE,
  CAPTURE_CONSTRAINT_MODE,
} from '../../quality/captureMode';
import type { CapturePriority } from '../../quality/profiles';
import type { PoseRuntimeParts } from '../../runtime/RuntimeCache';
import type { SkeletonDefinition } from '../../types/skeleton';
import { POSETRACKER_LOGO_DATA_URL } from './brandAssets';

/** Bumped on every assembler-path change — appears in WebView diag logs. */
export const POSE_HTML_BUILD = '20261129-posetrackernet';

/** Default boot overlay copy (WebView `loading_message` parity). */
export const DEFAULT_LOADING_TEXT = 'AI Loading';

/** Freemium watermark. Paid plans hide the element; the URL itself does not change. */
export const WATERMARK_URL =
  'https://www.posetracker.com/?utm_source=watermark&utm_medium=react-native';

export interface PoseHtmlOptions {
  facingMode?: 'user' | 'environment';
  /**
   * Min keypoint score for the in-page skeleton. Default 0.25.
   * PoseTrackerNet: its own rule is 0.7 (a keypoint under it has score 0);
   * this option only counts when it is higher than 0.7.
   */
  minScore?: number;
  /**
   * getUserMedia resolution hint. Defaults follow the adaptive quality
   * profile (often UltraLite on Android, Pro/Prime on iOS). Inference
   * letterboxes to 192×192 (MoveNet) or 256×256 (BlazePose).
   */
  idealWidth?: number;
  idealHeight?: number;
  idealFrameRate?: number;
  /** Active adaptive quality profile id (ceiling for warm-up downgrades). */
  profileId?: string;
  /**
   * Platform minimum target FPS (floor). iOS ≈ 30, Android ≈ 10 (experiment).
   * Passed from RN so the HTML page shares the same AdaptiveChoice policy.
   */
  minTargetFps?: number;
  /** Draw the skeleton overlay inside the page. Default true. */
  drawSkeleton?: boolean;
  /**
   * `performance` (default) applies Android soft-cap / warm-up floor mapping.
   * `quality` disables soft-cap and opens at prime / device-native HD.
   */
  capturePriority?: CapturePriority;
  /**
   * `basic` (default for warmers): model + WebGL zeros only — no getUserMedia.
   * `full`: open the camera after warm-up (camera screens / explicit full preload).
   */
  coldStart?: 'basic' | 'full';
  /**
   * Custom skeleton overlay (Strapi skeleton document). When omitted, the
   * page uses PoseTrackerFront `DEFAULT_SKELETON` (navy + gold).
   */
  skeletonDef?: SkeletonDefinition | null;
  /**
   * Boot overlay label (WebView `loading_message` query param parity).
   * Default {@link DEFAULT_LOADING_TEXT}. Technical progress stays on
   * `initialization` / `diag` events — never on this UI.
   */
  loadingText?: string;
  /**
   * Bottom-right “powered by” + join-logo watermark on the live camera
   * surface. Hosts typically derive this from plan (`!isPaidPlan`).
   * Ignored / forced off for `coldStart: 'basic'` warmers.
   */
  showWatermark?: boolean;
  /** Show the technical `#hud` overlay (FPS / backend). Default false. */
  debugHud?: boolean;
  /**
   * Input source mode. Default `camera`.
   * For `video` / `image`, pass a URI the WebView can load (`sourceUrl`).
   */
  sourceType?: 'camera' | 'video' | 'image';
  /** file://, content://, https://, or data: URL for video/image modes. */
  sourceUrl?: string;
}

const PAGE_CSS = `
    html, body { margin:0; padding:0; width:100%; height:100%; background:#000; overflow:hidden; }
    #wrap { position:relative; width:100%; height:100%; background:#000; }
    video, img#still, canvas {
      position:absolute; inset:0; width:100%; height:100%;
      object-fit:cover; opacity:0; transition:opacity 180ms ease-out;
    }
    video, img#still { z-index:1; background:#000; }
    canvas { z-index:2; pointer-events:none; }
    #boot {
      position:absolute; inset:0; z-index:4;
      display:flex; flex-direction:column; align-items:center; justify-content:center;
      background:#0a0a0a; color:#fff;
      font:15px/1.4 -apple-system,system-ui,sans-serif;
      transition:opacity 180ms ease-out;
      gap:0;
      padding:24px;
      box-sizing:border-box;
    }
    #boot.hide { opacity:0; pointer-events:none; }
    #boot .boot-powered {
      color:rgba(255,255,255,0.55);
      font-size:11px;
      font-weight:600;
      letter-spacing:0.14em;
      text-transform:uppercase;
      margin-bottom:10px;
    }
    #boot .boot-logo {
      width:min(220px, 62vw);
      height:auto;
      margin-bottom:22px;
      display:block;
      box-sizing:border-box;
      background:#3a3a3a;
      padding:14px 16px;
      border-radius:10px;
    }
    #boot .boot-spinner {
      width:28px; height:28px; margin-bottom:16px;
      border:2px solid #333; border-top-color:#ffc300; border-radius:50%;
      animation:ptspin 0.8s linear infinite;
    }
    #boot .boot-msg {
      color:#e8e8e8; font-size:14px; font-weight:500;
      text-align:center; padding:0 12px; min-height:1.2em;
    }
    #boot .boot-msg.is-error { color:#FE8370; font-size:13px; }
    @keyframes ptspin { to { transform:rotate(360deg); } }
    #wm {
      position:absolute; right:10px; bottom:10px; z-index:3;
      display:none; align-items:flex-end;
      pointer-events:none;
      text-shadow:0 1px 2px rgba(0,0,0,0.55);
    }
    #wm.show { display:flex; pointer-events:auto; }
    #wm a {
      color:#fff;
      font:600 12px/1.3 -apple-system,system-ui,sans-serif;
      text-decoration:underline;
      pointer-events:auto;
    }
    #hud {
      position:absolute; left:8px; right:8px; bottom:8px; z-index:3;
      color:#ffc300; font:12px/1.3 -apple-system,system-ui,sans-serif;
      text-shadow:0 1px 2px #000; pointer-events:none;
      display:none;
    }
    #hud.debug { display:block; }
`;

/** Escape text for safe HTML text-node content. */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** `</script` inside injected JS text would terminate the inline script tag. */
function escapeScript(js: string): string {
  return js.replace(/<\/script/gi, '<\\/script');
}

/**
 * JSON for an inline <script>: `<` is escaped so no value can close the tag.
 */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * Assemble the pose page from the downloaded runtime parts. Pure assembly:
 * no pose logic lives here.
 */
export function buildPoseHtml(parts: PoseRuntimeParts, options?: PoseHtmlOptions): string {
  const isAndroid = Platform.OS === 'android';
  const capturePriority: CapturePriority =
    options?.capturePriority === 'quality' ? 'quality' : 'performance';
  const preferQuality = capturePriority === 'quality';
  const coldStart = options?.coldStart === 'full' ? 'full' : 'basic';
  const loadingText =
    typeof options?.loadingText === 'string' && options.loadingText.trim().length > 0
      ? options.loadingText.trim()
      : DEFAULT_LOADING_TEXT;
  // Live watermark only on full camera surfaces. Default on (keyless / free);
  // hosts pass false for paid / enterprise via WebViewPoseView.
  const watermarkOn = coldStart === 'full' && (options?.showWatermark ?? true);
  const debugHud = !!options?.debugHud;
  const isBlazePose = parts.modelKind === 'blazepose' || parts.modelId === 'blazepose';
  const isPoseTrackerNet = parts.modelKind === 'posetrackernet';
  const modelId = parts.modelId ?? (isBlazePose ? 'blazepose' : 'movenet-singlepose-lightning');
  const modelKind = parts.modelKind ?? (isBlazePose ? 'blazepose' : 'movenet-graph');
  const config = JSON.stringify({
    facingMode: options?.facingMode ?? 'user',
    minScore: options?.minScore ?? 0.25,
    // Safe default before AdaptiveQualityController resolves: UltraLite.
    // WebViewPoseView always injects the resolved profile constraints.
    idealWidth: options?.idealWidth ?? 480,
    idealHeight: options?.idealHeight ?? 360,
    idealFrameRate: options?.idealFrameRate ?? 24,
    profileId: options?.profileId ?? 'ultralite',
    minTargetFps: options?.minTargetFps ?? 15,
    drawSkeleton: options?.drawSkeleton ?? true,
    coldStart,
    skeletonDef: options?.skeletonDef ?? null,
    loadingText,
    showWatermark: watermarkOn,
    debugHud,
    sourceType:
      options?.sourceType === 'video' || options?.sourceType === 'image'
        ? options.sourceType
        : 'camera',
    sourceUrl: typeof options?.sourceUrl === 'string' ? options.sourceUrl : null,
    /** See src/quality/captureMode.ts — REVERT by flipping that flag. */
    captureConstraintMode: CAPTURE_CONSTRAINT_MODE,
    capturePriority,
    platform: Platform.OS,
    modelId,
    modelKind,
    /**
     * Android-only knobs. iOS always gets inert defaults so behaviour stays
     * identical to the pre-experiment path. Soft-cap is off when the host
     * opts into capturePriority=quality (sharp preview over FPS).
     */
    // PoseTrackerNet never skips: its next picture goes in as soon as a pose is done.
    inferFrameSkip: isAndroid && !isPoseTrackerNet
      ? (isBlazePose ? ANDROID_INFER_FRAME_SKIP_BLAZEPOSE : ANDROID_INFER_FRAME_SKIP)
      : 0,
    preprocessPath: isAndroid ? ANDROID_PREPROCESS_PATH : 'imagebitmap',
    softCapProfile:
      isAndroid && !preferQuality ? ANDROID_SOFT_CAP_PROFILE : null,
    perfDebug: isAndroid && ANDROID_PERF_DEBUG,
  });

  const poseDetectionScript = parts.poseDetectionScriptUrl
    ? `<script src="${escapeAttr(parts.poseDetectionScriptUrl)}"></script>`
    : '';

  const noGraph = isBlazePose || isPoseTrackerNet;
  const modelJson = noGraph ? null : parts.modelJson;
  const weightsB64 = noGraph ? null : parts.weightsB64;
  const pipelineWasmB64 = noGraph ? null : parts.pipelineWasmB64;
  const tfjsWasmB64 = isPoseTrackerNet ? null : parts.tfjsWasmB64;

  // PoseTrackerNet only: API endpoint + key for the model grant. Emitted in a
  // global of its own (the page runtime reads it once and clears it) — not in
  // __PT_CONFIG, and not at all for the other models.
  const poseTrackerNetGlobal =
    isPoseTrackerNet && parts.poseTrackerNet
      ? `;window.__PT_PTN=${scriptJson(parts.poseTrackerNet)}`
      : '';

  return [
    '<!DOCTYPE html><html><head><meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />',
    '<style>', PAGE_CSS, '</style></head><body>',
    '<div id="wrap">',
    '<video id="video" playsinline muted autoplay></video>',
    '<img id="still" alt="" draggable="false" />',
    '<canvas id="overlay"></canvas>',
    // Watermark visibility is toggled by pose-runtime once the camera is
    // revealed (CFG.showWatermark + coldStart=full). Start hidden.
    '<div id="wm">',
    '<a id="wm-link" href="', WATERMARK_URL, '" target="_blank" rel="noopener">Powered by PoseTracker</a>',
    '</div>',
    '<div id="boot">',
    '<div class="boot-powered">powered by</div>',
    '<img class="boot-logo" alt="PoseTracker" src="', POSETRACKER_LOGO_DATA_URL, '" />',
    '<div class="boot-spinner"></div>',
    '<div class="boot-msg">', escapeHtml(loadingText), '</div>',
    '</div>',
    '<div id="hud"', debugHud || (isAndroid && ANDROID_PERF_DEBUG) ? ' class="debug"' : '', '>',
    'booting…',
    '</div>',
    '</div>',
    '<script>', escapeScript(parts.tfjsJs), '</script>',
    poseDetectionScript,
    '<script>window.__PT_BUILD=', JSON.stringify(`${POSE_HTML_BUILD}/${parts.version}`),
    ';window.__PT_CONFIG=', config,
    ';window.__PT_MODEL_ID=', JSON.stringify(modelId),
    ';window.__PT_MODEL_KIND=', JSON.stringify(modelKind),
    ';window.__PT_MODEL_JSON=', JSON.stringify(modelJson),
    ';window.__PT_WEIGHTS_B64=', JSON.stringify(weightsB64),
    ';window.__PT_WASM_B64=', JSON.stringify(tfjsWasmB64),
    ';window.__PT_PIPELINE_WASM_B64=', JSON.stringify(pipelineWasmB64),
    poseTrackerNetGlobal,
    ';</script>',
    '<script>', escapeScript(parts.runtimeJs), '</script>',
    '<script>document.getElementById("wm-link").addEventListener("click",function(e){e.preventDefault();if(window.ReactNativeWebView&&window.ReactNativeWebView.postMessage){window.ReactNativeWebView.postMessage(JSON.stringify({type:"posetracker_open_url",url:this.href}));}});</script>',
    '</body></html>',
  ].join('');
}
