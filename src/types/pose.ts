/**
 * Backend-agnostic pose types.
 *
 * MoveNet backends emit the 17-point COCO topology. Apple Vision
 * (`VNDetectHumanBodyPoseRequest`) emits those 17 plus two extras
 * (`neck`, `root`) — see `VISION_EXTRA_KEYPOINT_NAMES` and
 * docs/NATIVE_POSE_BACKENDS.md. Downstream engine code that only knows
 * COCO safely ignores unknown names.
 *
 * PoseTrackerNet (`model: 'posetrackernet'`) emits the same 17 first — same
 * names, order and fields — then 22 extra points
 * (`POSETRACKERNET_EXTRA_KEYPOINT_NAMES`). The movement engine is only given
 * the 17.
 */

export type CocoKeypointName =
  | 'nose'
  | 'left_eye'
  | 'right_eye'
  | 'left_ear'
  | 'right_ear'
  | 'left_shoulder'
  | 'right_shoulder'
  | 'left_elbow'
  | 'right_elbow'
  | 'left_wrist'
  | 'right_wrist'
  | 'left_hip'
  | 'right_hip'
  | 'left_knee'
  | 'right_knee'
  | 'left_ankle'
  | 'right_ankle';

/** Extra joints from Apple Vision body pose (not in COCO-17 / MoveNet). */
export type VisionExtraKeypointName = 'neck' | 'root';

/** The 22 joints PoseTrackerNet adds after the COCO-17 (not in MoveNet). */
export type PoseTrackerNetExtraKeypointName =
  | 'lower_neck_front'
  | 'left_toe_inner'
  | 'right_toe_inner'
  | 'left_heel'
  | 'right_heel'
  | 'lower_neck_back'
  | 'trunk_f1'
  | 'trunk_f2'
  | 'trunk_f3'
  | 'trunk_f4'
  | 'trunk_f5'
  | 'trunk_b1'
  | 'trunk_b2'
  | 'trunk_b3'
  | 'trunk_b4'
  | 'trunk_b5'
  | 'left_deltoid'
  | 'right_deltoid'
  | 'left_trapezius'
  | 'right_trapezius'
  | 'upper_neck_front'
  | 'upper_neck_back';

/** Every name PoseTrackerNet can emit (39): COCO-17 + its 22 extras. */
export type PoseTrackerNetKeypointName = CocoKeypointName | PoseTrackerNetExtraKeypointName;

export type KeypointName =
  | CocoKeypointName
  | VisionExtraKeypointName
  | PoseTrackerNetExtraKeypointName;

export const COCO_KEYPOINT_NAMES: readonly CocoKeypointName[] = [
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
];

/** Vision-only joints appended after the COCO-aligned 17. */
export const VISION_EXTRA_KEYPOINT_NAMES: readonly VisionExtraKeypointName[] = [
  'neck',
  'root',
];

/** Full Apple Vision body-pose set (19): COCO-17 + neck + root. */
export const VISION_KEYPOINT_NAMES: readonly KeypointName[] = [
  ...COCO_KEYPOINT_NAMES,
  ...VISION_EXTRA_KEYPOINT_NAMES,
];

/**
 * PoseTrackerNet-only joints, in the order they are sent after the COCO-17.
 * `trunk_f1`..`f5` run down the front of the trunk, `trunk_b1`..`b5` down the
 * back; `<side>_trapezius` / `<side>_deltoid` are the shoulder line (towards
 * the neck / towards the arm); `<side>_toe_inner` is the big toe.
 */
export const POSETRACKERNET_EXTRA_KEYPOINT_NAMES: readonly PoseTrackerNetExtraKeypointName[] = [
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
];

/** Full PoseTrackerNet set (39), in emission order: COCO-17 then the 22 extras. */
export const POSETRACKERNET_KEYPOINT_NAMES: readonly PoseTrackerNetKeypointName[] = [
  ...COCO_KEYPOINT_NAMES,
  ...POSETRACKERNET_EXTRA_KEYPOINT_NAMES,
];

const POSETRACKERNET_EXTRA_NAME_SET: ReadonlySet<string> = new Set(POSETRACKERNET_EXTRA_KEYPOINT_NAMES);

/**
 * The pose without PoseTrackerNet's extra joints — what the movement engine
 * is given, so it receives exactly the keypoints it receives with MoveNet.
 * Returns the same object when there is nothing to remove.
 */
export function withoutPoseTrackerNetExtras(pose: Pose): Pose {
  const keypoints = pose.keypoints.filter((k) => !POSETRACKERNET_EXTRA_NAME_SET.has(k.name));
  return keypoints.length === pose.keypoints.length ? pose : { ...pose, keypoints };
}

export interface Keypoint {
  name: KeypointName;
  /** Horizontal position, normalized to [0, 1] relative to the input image width. */
  x: number;
  /** Vertical position, normalized to [0, 1] relative to the input image height. */
  y: number;
  /** Optional depth (reserved for future 3D-capable backends). */
  z?: number;
  /** Confidence score in [0, 1]. */
  score: number;
}

export interface Pose {
  keypoints: Keypoint[];
  /**
   * Overall pose confidence in [0, 1] (mean of keypoint scores for MoveNet;
   * mean over the 17 COCO points for PoseTrackerNet).
   */
  score: number;
  /** Capture timestamp in milliseconds (host clock). */
  timestampMs: number;
}
