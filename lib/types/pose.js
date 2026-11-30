"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.POSETRACKERNET_KEYPOINT_NAMES = exports.POSETRACKERNET_EXTRA_KEYPOINT_NAMES = exports.VISION_KEYPOINT_NAMES = exports.VISION_EXTRA_KEYPOINT_NAMES = exports.COCO_KEYPOINT_NAMES = void 0;
exports.withoutPoseTrackerNetExtras = withoutPoseTrackerNetExtras;
exports.COCO_KEYPOINT_NAMES = [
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
exports.VISION_EXTRA_KEYPOINT_NAMES = [
    'neck',
    'root',
];
/** Full Apple Vision body-pose set (19): COCO-17 + neck + root. */
exports.VISION_KEYPOINT_NAMES = [
    ...exports.COCO_KEYPOINT_NAMES,
    ...exports.VISION_EXTRA_KEYPOINT_NAMES,
];
/**
 * PoseTrackerNet-only joints, in the order they are sent after the COCO-17.
 * `trunk_f1`..`f5` run down the front of the trunk, `trunk_b1`..`b5` down the
 * back; `<side>_trapezius` / `<side>_deltoid` are the shoulder line (towards
 * the neck / towards the arm); `<side>_toe_inner` is the big toe.
 */
exports.POSETRACKERNET_EXTRA_KEYPOINT_NAMES = [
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
exports.POSETRACKERNET_KEYPOINT_NAMES = [
    ...exports.COCO_KEYPOINT_NAMES,
    ...exports.POSETRACKERNET_EXTRA_KEYPOINT_NAMES,
];
const POSETRACKERNET_EXTRA_NAME_SET = new Set(exports.POSETRACKERNET_EXTRA_KEYPOINT_NAMES);
/**
 * The pose without PoseTrackerNet's extra joints — what the movement engine
 * is given, so it receives exactly the keypoints it receives with MoveNet.
 * Returns the same object when there is nothing to remove.
 */
function withoutPoseTrackerNetExtras(pose) {
    const keypoints = pose.keypoints.filter((k) => !POSETRACKERNET_EXTRA_NAME_SET.has(k.name));
    return keypoints.length === pose.keypoints.length ? pose : { ...pose, keypoints };
}
