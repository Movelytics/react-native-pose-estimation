/**
 * Skeleton overlay definition — same JSON shape as Strapi `api::skeleton.skeleton`
 * / PoseTrackerFront `DEFAULT_SKELETON` (WebView `?skeleton=<api_uuid>`).
 */
export interface SkeletonCirclesStyle {
    circleFillColor: string;
    circleStrokeColor: string;
    strokeWidth: string | number;
    radius: string | number;
}
export interface SkeletonLinesStyle {
    lineStrokeColor: string;
    strokeWidth: string | number;
}
export interface SkeletonAnglesStyle {
    fontColor?: string;
    strokeColor?: string;
}
export interface SkeletonDefinition {
    keypoints: string[];
    /** Named pairs `"left_hip||left_knee"`. */
    keypoint_lines: string[];
    keypoint_angles?: string[];
    circles: SkeletonCirclesStyle;
    lines: SkeletonLinesStyle;
    angles?: SkeletonAnglesStyle;
}
/** PoseTracker API default (navy `#010A73` + gold `#FFC300`). */
export declare const DEFAULT_SKELETON_DEFINITION: SkeletonDefinition;
/**
 * Default skeleton of PoseTrackerNet (`model: 'posetrackernet'`), same format
 * and colours as {@link DEFAULT_SKELETON_DEFINITION}: the 17 base points and
 * their lines, plus the feet, the neck, the trunk (front and back) and the
 * shoulder line. The WebView page draws it when this model is active and no
 * custom skeleton is supplied; MoveNet keeps {@link DEFAULT_SKELETON_DEFINITION}.
 * Mirrors `SKELETON` of the PoseTrackerNet module inlined in the page runtime.
 */
export declare const POSETRACKERNET_SKELETON_DEFINITION: SkeletonDefinition;
