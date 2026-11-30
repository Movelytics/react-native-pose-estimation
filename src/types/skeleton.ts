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
export const DEFAULT_SKELETON_DEFINITION: SkeletonDefinition = {
  keypoints: [
    'nose',
    'left_eye',
    'right_eye',
    'left_ear',
    'right_ear',
    'left_shoulder',
    'right_shoulder',
    'left_elbow',
    'right_elbow',
    'left_wrist',
    'right_wrist',
    'left_hip',
    'right_hip',
    'left_knee',
    'right_knee',
    'left_ankle',
    'right_ankle',
  ],
  keypoint_lines: [
    'right_shoulder||left_shoulder',
    'right_hip||left_hip',
    'right_hip||right_shoulder',
    'right_hip||right_knee',
    'right_ankle||right_knee',
    'right_shoulder||right_elbow',
    'right_wrist||right_elbow',
    'left_hip||left_shoulder',
    'left_hip||left_knee',
    'left_ankle||left_knee',
    'left_shoulder||left_elbow',
    'left_wrist||left_elbow',
  ],
  keypoint_angles: [],
  angles: { fontColor: '#000000', strokeColor: '#FFC300' },
  circles: {
    circleFillColor: '#010A73',
    circleStrokeColor: '#FFC300',
    strokeWidth: '4',
    radius: '8',
  },
  lines: { lineStrokeColor: '#010A73', strokeWidth: '4' },
};

/**
 * Default skeleton of PoseTrackerNet (`model: 'posetrackernet'`), same format
 * and colours as {@link DEFAULT_SKELETON_DEFINITION}: the 17 base points and
 * their lines, plus the feet, the neck, the trunk (front and back) and the
 * shoulder line. The WebView page draws it when this model is active and no
 * custom skeleton is supplied; MoveNet keeps {@link DEFAULT_SKELETON_DEFINITION}.
 * Mirrors `SKELETON` of the PoseTrackerNet module inlined in the page runtime.
 */
export const POSETRACKERNET_SKELETON_DEFINITION: SkeletonDefinition = {
  keypoints: [
    ...DEFAULT_SKELETON_DEFINITION.keypoints,
    'lower_neck_front',
    'left_toe_inner',
    'right_toe_inner',
    'left_heel',
    'right_heel',
    'lower_neck_back',
    'trunk_f1',
    'trunk_f2',
    'trunk_f3',
    'trunk_f4',
    'trunk_f5',
    'trunk_b1',
    'trunk_b2',
    'trunk_b3',
    'trunk_b4',
    'trunk_b5',
    'left_deltoid',
    'right_deltoid',
    'left_trapezius',
    'right_trapezius',
    'upper_neck_front',
    'upper_neck_back',
  ],
  keypoint_lines: [
    ...DEFAULT_SKELETON_DEFINITION.keypoint_lines,
    // feet
    'left_ankle||left_heel',
    'left_heel||left_toe_inner',
    'left_ankle||left_toe_inner',
    'right_ankle||right_heel',
    'right_heel||right_toe_inner',
    'right_ankle||right_toe_inner',
    // neck and trunk, front
    'upper_neck_front||lower_neck_front',
    'lower_neck_front||trunk_f1',
    'trunk_f1||trunk_f2',
    'trunk_f2||trunk_f3',
    'trunk_f3||trunk_f4',
    'trunk_f4||trunk_f5',
    // neck and trunk, back
    'upper_neck_back||lower_neck_back',
    'lower_neck_back||trunk_b1',
    'trunk_b1||trunk_b2',
    'trunk_b2||trunk_b3',
    'trunk_b3||trunk_b4',
    'trunk_b4||trunk_b5',
    // shoulder line
    'left_trapezius||left_deltoid',
    'left_deltoid||left_shoulder',
    'right_trapezius||right_deltoid',
    'right_deltoid||right_shoulder',
  ],
  keypoint_angles: [],
  angles: { fontColor: '#000000', strokeColor: '#FFC300' },
  circles: {
    circleFillColor: '#010A73',
    circleStrokeColor: '#FFC300',
    strokeWidth: '4',
    radius: '8',
  },
  lines: { lineStrokeColor: '#010A73', strokeWidth: '4' },
};
