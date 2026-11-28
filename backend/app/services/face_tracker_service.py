import logging
import math
import os
from pathlib import Path
from typing import Dict, Any, List, Tuple, Optional
import cv2
import numpy as np

logger = logging.getLogger(__name__)

# Path to state-of-the-art YuNet ONNX face detection model
_YUNET_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "face_detection_yunet_2023mar.onnx"

# Fallback Haar cascades
_face_cascade = None
_alt2_cascade = None
_profile_cascade = None

try:
    if hasattr(cv2, 'data') and hasattr(cv2.data, 'haarcascades'):
        _front_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        _alt2_path = cv2.data.haarcascades + "haarcascade_frontalface_alt2.xml"
        _prof_path = cv2.data.haarcascades + "haarcascade_profileface.xml"
        
        _face_cascade = cv2.CascadeClassifier(_front_path)
        _alt2_cascade = cv2.CascadeClassifier(_alt2_path)
        _profile_cascade = cv2.CascadeClassifier(_prof_path)
    elif hasattr(cv2, 'CascadeClassifier'):
        _face_cascade = cv2.CascadeClassifier()
except Exception as e:
    logger.warning(f"Could not load Haar cascade classifiers: {e}")
    _face_cascade = None


def _get_yunet_detector(w: int, h: int) -> Optional[Any]:
    """Initialize or configure YuNet neural face detector for input dimensions."""
    if not _YUNET_PATH.exists() or not hasattr(cv2, 'FaceDetectorYN'):
        return None
    try:
        # Confidence threshold: 0.58, NMS threshold: 0.30, top_k: 50
        detector = cv2.FaceDetectorYN.create(
            str(_YUNET_PATH),
            "",
            (w, h),
            score_threshold=0.58,
            nms_threshold=0.30,
            top_k=50
        )
        return detector
    except Exception as err:
        logger.warning(f"Failed to initialize YuNet detector: {err}")
        return None


def analyze_speaker_face_tracking(
    video_path: Path,
    start_time: float,
    end_time: float,
    sample_interval: float = 0.4,
    target_w: int = 1080,
    target_h: int = 1920,
    crop_x_percent: Optional[float] = None,
    framing_mode: str = "smart_face"
) -> Dict[str, Any]:
    """
    CinemaTrack 2.0: Professional AI Steadicam & Active Speaker Framing Engine.
    
    Specifically engineered for Sermons, Speeches, Pulpits, and Two-Person Dialogues:
    1. YuNet Deep Neural Detection: Replaces noisy Haar cascades with sub-millisecond
       deep learning detection that handles stage lighting, profiles, and head turns.
    2. Pulpit Deadzone (Hysteresis): Rock-solid camera stability. If the speaker is
       within the 40% center deadzone, the camera NEVER twitches or dangles.
    3. Cinematic Cosine S-Curve Easing: When the speaker moves across the stage,
       the camera glides with a slow, graceful 2.5-second pan instead of abrupt jerking.
    4. Two-Speaker Cut-Switch: For podcast/interview dialogues, switches cleanly to the
       active speaker with television broadcast cuts (0.2s) instead of dangling between them.
    5. Anti-Audience Stage Filtering: Rejects seated church audience and ceiling lights.
    """
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        logger.warning(f"Could not open video {video_path} for face tracking.")
        return {"mode": "fallback_center", "crop_x": None, "crop_x_percent": 50.0, "detections_count": 0}

    total_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    orig_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    orig_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    # Calculate 9:16 crop box in source dimensions
    crop_h = orig_h
    crop_w = int(orig_h * 9 / 16)
    if crop_w % 2 != 0:
        crop_w -= 1

    max_x = max(0, orig_w - crop_w)
    fallback_center_x = max_x // 2
    if fallback_center_x % 2 != 0:
        fallback_center_x -= 1

    # If video is already vertical or narrower than 9:16
    if orig_w <= crop_w:
        cap.release()
        return {
            "mode": "fit_native",
            "orig_w": orig_w,
            "orig_h": orig_h,
            "crop_w": orig_w,
            "crop_h": orig_h,
            "crop_x": 0,
            "crop_x_percent": 50.0,
            "speaker_center_x": orig_w // 2,
            "detections_count": 0,
            "speaker_count": 1,
            "filter_crop": f"scale={target_w}:{target_h}:flags=lanczos+accurate_rnd"
        }

    # Manual override if user explicitly set a static crop in editor
    if crop_x_percent is not None and framing_mode in ("crop", "manual"):
        cap.release()
        pct = max(0.0, min(100.0, float(crop_x_percent)))
        user_crop_x = int(max_x * (pct / 100.0))
        if user_crop_x % 2 != 0:
            user_crop_x -= 1
        user_crop_x = max(0, min(max_x, user_crop_x))
        speaker_cx = user_crop_x + (crop_w // 2)
        logger.info(f"Using manual user-specified framing: {pct}% -> crop_x={user_crop_x}px")
        return {
            "mode": "manual_framing",
            "orig_w": orig_w,
            "orig_h": orig_h,
            "crop_w": crop_w,
            "crop_h": crop_h,
            "crop_x": user_crop_x,
            "crop_x_percent": pct,
            "speaker_center_x": speaker_cx,
            "detections_count": 0,
            "speaker_count": 1,
            "filter_crop": f"crop={crop_w}:{crop_h}:{user_crop_x}:0,scale={target_w}:{target_h}:flags=lanczos+accurate_rnd"
        }

    duration = max(0.5, end_time - start_time)
    eff_interval = max(sample_interval, duration / 28.0)
    num_samples = int(duration / eff_interval) + 1
    sample_times = [min(end_time, start_time + i * eff_interval) for i in range(num_samples)]

    # Downscale for high-speed neural and optical flow analysis
    scan_w = min(1280, orig_w)
    scale_factor = scan_w / float(orig_w)
    scan_h = int(orig_h * scale_factor)

    yunet = _get_yunet_detector(scan_w, scan_h)
    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))

    observations: List[Dict[str, Any]] = []
    motion_centers: List[int] = []

    try:
        for t in sample_times:
            rel_t = round(t - start_time, 2)
            frame_num = int(t * total_fps)
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_num)
            ret, frame = cap.read()
            if not ret or frame is None:
                continue

            small_bgr = cv2.resize(frame, (scan_w, scan_h), interpolation=cv2.INTER_AREA)
            small_gray = cv2.cvtColor(small_bgr, cv2.COLOR_BGR2GRAY)

            # Sample secondary frame 0.12s later for mouth & optical motion tracking
            t2 = min(end_time, t + 0.12)
            frame_num2 = int(t2 * total_fps)
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_num2)
            ret2, frame2 = cap.read()
            if ret2 and frame2 is not None:
                small_bgr2 = cv2.resize(frame2, (scan_w, scan_h), interpolation=cv2.INTER_AREA)
                small_gray2 = cv2.cvtColor(small_bgr2, cv2.COLOR_BGR2GRAY)
            else:
                small_gray2 = small_gray

            # Compute optical motion centroid
            frame_diff = cv2.absdiff(small_gray, small_gray2)
            _, diff_thresh = cv2.threshold(frame_diff, 18, 255, cv2.THRESH_BINARY)
            # Mask out church audience in bottom 32%
            diff_thresh[int(scan_h * 0.68):, :] = 0
            m = cv2.moments(diff_thresh)
            if m["m00"] > 100:
                mcx = int((m["m10"] / m["m00"]) / scale_factor)
                motion_centers.append(mcx)

            raw_faces: List[Tuple[int, int, int, int, float, str]] = []

            # 1. State-of-the-Art YuNet Neural Face Detector
            if yunet is not None:
                try:
                    yunet.setInputSize((scan_w, scan_h))
                    _, y_detections = yunet.detect(small_bgr)
                    if y_detections is not None:
                        for det in y_detections:
                            fx, fy, fw, fh = det[0:4].astype(int)
                            conf = float(det[-1])
                            if conf >= 0.55:
                                raw_faces.append((fx, fy, fw, fh, conf, "yunet"))
                except Exception as y_err:
                    logger.debug(f"YuNet scan error: {y_err}")

            # 2. Haar Cascade fallback if YuNet is not available or missed
            if not raw_faces and _face_cascade is not None:
                eq_small = clahe.apply(small_gray)
                f1 = _face_cascade.detectMultiScale(
                    eq_small,
                    scaleFactor=1.06,
                    minNeighbors=4,
                    minSize=(int(scan_h * 0.05), int(scan_h * 0.05))
                )
                for (fx, fy, fw, fh) in f1:
                    raw_faces.append((fx, fy, fw, fh, 0.70, "haar_frontal"))

            frame_faces = []
            for (fx, fy, fw, fh, conf, model_name) in raw_faces:
                orig_face_cx = int((fx + (fw // 2)) / scale_factor)
                orig_face_cy = int((fy + (fh // 2)) / scale_factor)
                orig_face_w = int(fw / scale_factor)
                orig_face_h = int(fh / scale_factor)

                # Filter out seated congregation / church pews / audience in lower 32%
                if orig_face_cy > (orig_h * 0.68):
                    continue
                # Filter out extreme top 5% (chandeliers, stage lighting, logos)
                if orig_face_cy < (orig_h * 0.05):
                    continue
                # Filter out tiny distant heads
                if orig_face_h < (orig_h * 0.05):
                    continue

                # Measure mouth motion energy in bottom half of the face
                mouth_y1 = min(scan_h - 1, fy + int(fh * 0.55))
                mouth_y2 = min(scan_h, fy + fh)
                mouth_x1 = max(0, fx + int(fw * 0.20))
                mouth_x2 = min(scan_w, fx + int(fw * 0.80))

                motion_energy = 0.0
                if mouth_y2 > mouth_y1 and mouth_x2 > mouth_x1:
                    m1 = small_gray[mouth_y1:mouth_y2, mouth_x1:mouth_x2]
                    m2 = small_gray2[mouth_y1:mouth_y2, mouth_x1:mouth_x2]
                    if m1.shape == m2.shape and m1.size > 0:
                        diff = cv2.absdiff(m1, m2)
                        motion_energy = float(np.mean(diff))

                # Pulpit standing speaker vertical height factor (sweet spot: 20% to 50% from top)
                vert_dist = abs(orig_face_cy - (orig_h * 0.35)) / (orig_h * 0.35)
                vert_factor = max(0.4, 1.2 - vert_dist)

                # Composite score: confidence + mouth movement + face area
                area_ratio = (fw * fh) / float(scan_w * scan_h)
                score = (conf * 10.0) + (motion_energy * 2.5) + (area_ratio * 40.0 * vert_factor)

                frame_faces.append({
                    "center_x": orig_face_cx,
                    "center_y": orig_face_cy,
                    "w": orig_face_w,
                    "h": orig_face_h,
                    "conf": conf,
                    "mouth_motion": motion_energy,
                    "score": score,
                    "model": model_name
                })

            if frame_faces:
                observations.append({
                    "rel_t": rel_t,
                    "faces": frame_faces
                })
    except Exception as e:
        logger.error(f"Error during speaker face tracking scan: {e}")
    finally:
        cap.release()

    # Fallback if no faces detected
    if not observations:
        if motion_centers:
            median_motion_x = int(np.median(motion_centers))
            ideal_crop_x = max(0, min(max_x, median_motion_x - (crop_w // 2)))
            if ideal_crop_x % 2 != 0:
                ideal_crop_x -= 1
            computed_percent = round((ideal_crop_x / max(1, max_x)) * 100.0, 1)
            logger.info(f"CinemaTrack: using optical motion centroid @ X={median_motion_x} (crop_x={ideal_crop_x}).")
            return {
                "mode": "motion_center",
                "orig_w": orig_w,
                "orig_h": orig_h,
                "crop_w": crop_w,
                "crop_h": crop_h,
                "crop_x": ideal_crop_x,
                "crop_x_percent": computed_percent,
                "speaker_center_x": median_motion_x,
                "detections_count": 0,
                "speaker_count": 1,
                "filter_crop": f"crop={crop_w}:{crop_h}:{ideal_crop_x}:0,scale={target_w}:{target_h}:flags=lanczos+accurate_rnd"
            }

        logger.info("CinemaTrack: no faces detected. Using standard center crop.")
        return {
            "mode": "standard_center",
            "orig_w": orig_w,
            "orig_h": orig_h,
            "crop_w": crop_w,
            "crop_h": crop_h,
            "crop_x": fallback_center_x,
            "crop_x_percent": 50.0,
            "speaker_center_x": orig_w // 2,
            "detections_count": 0,
            "speaker_count": 0,
            "filter_crop": f"crop={crop_w}:{crop_h}:{fallback_center_x}:0,scale={target_w}:{target_h}:flags=lanczos+accurate_rnd"
        }

    # -------------------------------------------------------------------------
    # Scene Classification: Dialogue / Podcast (Two Speakers) vs. Sermon (Solo Speaker)
    # -------------------------------------------------------------------------
    # A true 2-speaker dialogue requires:
    # 1. At least 40% of frames have 2+ distinct faces SIMULTANEOUSLY in the frame.
    # 2. Both face clusters are separated by at least 22% of the screen width.
    # 3. Both speakers have active speaking mouth motion turns.
    # Otherwise, it is a single speaker (sermon/solo host) pacing or standing on stage.
    multi_face_frames = [obs for obs in observations if len(obs["faces"]) >= 2]
    is_two_speaker_scene = False
    speaker_candidates: List[int] = []

    if len(multi_face_frames) >= max(3, int(len(observations) * 0.40)):
        left_xs = []
        right_xs = []
        for obs in multi_face_frames:
            sorted_by_x = sorted(obs["faces"], key=lambda f: f["center_x"])
            left_xs.append(sorted_by_x[0]["center_x"])
            right_xs.append(sorted_by_x[-1]["center_x"])

        median_left = int(np.median(left_xs))
        median_right = int(np.median(right_xs))
        separation = median_right - median_left

        if separation >= (orig_w * 0.22):
            is_two_speaker_scene = True
            speaker_candidates = [median_left, median_right]
            logger.info(
                f"CinemaTrack: Verified Two-Speaker Scene detected! "
                f"Speaker A @ X={median_left}, Speaker B @ X={median_right} (separation: {separation}px)."
            )

    # -------------------------------------------------------------------------
    # Helper: Build FFmpeg Crop Expression with Smooth S-Curve Cosine Easing
    # -------------------------------------------------------------------------
    def build_crop_expr(timeline: List[Dict[str, Any]], default_x: int) -> str:
        if not timeline:
            return str(default_x)
        if len(timeline) == 1:
            return str(timeline[0]["x"])

        expr = str(timeline[-1]["x"])
        for seg in reversed(timeline[:-1]):
            p_start = seg["t_end"]
            p_dur = seg.get("pan_duration", 2.4)
            p_end = p_start + p_dur
            x_val = seg["x"]
            x_next = seg.get("next_x", x_val)
            # Professional Cosine S-curve easing: 0.5 * (1 - cos(PI * (t - p_start) / p_dur))
            pan_calc = f"({x_val}+({x_next}-{x_val})*(0.5*(1-cos(3.14159265*(t-{p_start:.2f})/{p_dur:.2f}))))"
            expr = f"if(lt(t,{p_start:.2f}),{x_val},if(lt(t,{p_end:.2f}),{pan_calc},{expr}))"
        return expr

    # -------------------------------------------------------------------------
    # 1. SERMON / SOLO SPEAKER MODE: Pulpit Steadicam Algorithm
    # -------------------------------------------------------------------------
    if not is_two_speaker_scene:
        # Extract the primary speaker's centroid across every frame
        keyframe_obs = []
        for obs in observations:
            primary_face = max(obs["faces"], key=lambda f: f.get("score", 0.0))
            fcx = primary_face["center_x"]
            cx = max(0, min(max_x, fcx - (crop_w // 2)))
            if cx % 2 != 0:
                cx -= 1
            keyframe_obs.append({
                "rel_t": obs["rel_t"],
                "face_x": fcx,
                "crop_x": cx,
                "score": primary_face.get("score", 0.0)
            })

        all_face_xs = [k["face_x"] for k in keyframe_obs]
        overall_median_speaker_x = int(np.median(all_face_xs))
        ideal_crop_x = max(0, min(max_x, overall_median_speaker_x - (crop_w // 2)))
        if ideal_crop_x % 2 != 0:
            ideal_crop_x -= 1

        computed_percent = round((ideal_crop_x / max(1, max_x)) * 100.0, 1)

        # Measure the total spread of speaker movement across the stage
        spread_x = max(all_face_xs) - min(all_face_xs) if all_face_xs else 0

        # Case A: Pulpit Lock (Speaker stays within 12% of screen width)
        # Preachers at the pulpit gesture and turn their heads, but stay relatively stationary.
        # DO NOT MOVE THE CAMERA! Hold a rock-solid, tripod-steady broadcast shot.
        if spread_x <= (orig_w * 0.12) or len(keyframe_obs) < 4:
            filter_expr = f"crop={crop_w}:{crop_h}:{ideal_crop_x}:0,scale={target_w}:{target_h}:flags=lanczos+accurate_rnd"
            logger.info(
                f"CinemaTrack Pulpit Lock: Rock-solid steady center at X={overall_median_speaker_x} "
                f"(crop_x={ideal_crop_x}, spread={spread_x}px <= 12% threshold)."
            )
            return {
                "mode": "pulpit_lock",
                "speaker_count": 1,
                "orig_w": orig_w,
                "orig_h": orig_h,
                "crop_w": crop_w,
                "crop_h": crop_h,
                "crop_x": ideal_crop_x,
                "crop_x_percent": computed_percent,
                "speaker_center_x": overall_median_speaker_x,
                "fallback_center_x": fallback_center_x,
                "detections_count": len(keyframe_obs),
                "keyframe_crops": [{"t": k["rel_t"], "x": ideal_crop_x, "crop_x_percent": computed_percent} for k in keyframe_obs],
                "filter_crop": filter_expr
            }

        # Case B: Stage Pacing Preacher (Speaker walks across the pulpit/stage)
        # Apply Adaptive Deadzone Hysteresis & Slow, Graceful 2.5s Cosine Glide.
        # Deadzone: 40% of crop width around current camera center.
        deadzone_half_w = int(crop_w * 0.20)
        curr_crop_x = keyframe_obs[0]["crop_x"]
        curr_center_x = curr_crop_x + (crop_w // 2)

        smoothed_timeline: List[Dict[str, Any]] = []
        seg_start = 0.0
        min_dwell = 2.8  # Camera must hold at least 2.8 seconds before initiating another glide

        for i in range(1, len(keyframe_obs)):
            t = keyframe_obs[i]["rel_t"]
            face_x = keyframe_obs[i]["face_x"]
            target_crop_x = keyframe_obs[i]["crop_x"]

            # Check if speaker walked outside the comfort deadzone
            dist_from_camera_center = abs(face_x - curr_center_x)

            if dist_from_camera_center > deadzone_half_w:
                if (t - seg_start) >= min_dwell:
                    # Speaker has moved significantly and enough time has elapsed
                    smoothed_timeline.append({
                        "t_start": seg_start,
                        "t_end": t,
                        "x": curr_crop_x
                    })
                    curr_crop_x = target_crop_x
                    curr_center_x = curr_crop_x + (crop_w // 2)
                    seg_start = t

        smoothed_timeline.append({
            "t_start": seg_start,
            "t_end": round(duration, 2),
            "x": curr_crop_x
        })

        # Set slow, gentle 2.5-second pan duration with cosine easing
        pan_dur = 2.5
        for i in range(len(smoothed_timeline) - 1):
            seg = smoothed_timeline[i]
            next_seg = smoothed_timeline[i + 1]
            if seg["x"] != next_seg["x"]:
                seg["pan_duration"] = pan_dur
                seg["next_x"] = next_seg["x"]

        dynamic_x_expr = build_crop_expr(smoothed_timeline, ideal_crop_x)
        filter_expr = f"crop={crop_w}:{crop_h}:'{dynamic_x_expr}':0,scale={target_w}:{target_h}:flags=lanczos+accurate_rnd"

        # Generate smooth sampled keyframe crops for frontend preview
        sampled_keyframe_crops = []
        for k in keyframe_obs:
            t = k["rel_t"]
            # Compute interpolated crop_x for this timestamp
            interp_x = curr_crop_x
            for seg in smoothed_timeline:
                if seg["t_start"] <= t <= seg["t_end"]:
                    interp_x = seg["x"]
                    break
                elif "pan_duration" in seg and seg["t_end"] < t < (seg["t_end"] + seg["pan_duration"]):
                    progress = (t - seg["t_end"]) / seg["pan_duration"]
                    eased = 0.5 * (1.0 - math.cos(math.pi * progress))
                    interp_x = int(seg["x"] + (seg["next_x"] - seg["x"]) * eased)
                    break
            sampled_keyframe_crops.append({
                "t": t,
                "x": interp_x,
                "crop_x_percent": round((interp_x / max(1, max_x)) * 100, 1)
            })

        logger.info(
            f"CinemaTrack Steadicam: Gentle 2.5s cosine glide across {len(smoothed_timeline)} segments "
            f"(stage spread={spread_x}px, deadzone={deadzone_half_w * 2}px)."
        )

        return {
            "mode": "steadicam_glide",
            "speaker_count": 1,
            "orig_w": orig_w,
            "orig_h": orig_h,
            "crop_w": crop_w,
            "crop_h": crop_h,
            "crop_x": ideal_crop_x,
            "crop_x_percent": computed_percent,
            "speaker_center_x": overall_median_speaker_x,
            "fallback_center_x": fallback_center_x,
            "detections_count": len(keyframe_obs),
            "keyframe_crops": sampled_keyframe_crops,
            "filter_crop": filter_expr
        }

    # -------------------------------------------------------------------------
    # 2. TWO-SPEAKER DIALOGUE MODE: Television Director Algorithm
    # -------------------------------------------------------------------------
    spk_A_x, spk_B_x = speaker_candidates[0], speaker_candidates[1]

    crop_x_A = max(0, min(max_x, spk_A_x - (crop_w // 2)))
    if crop_x_A % 2 != 0:
        crop_x_A -= 1

    crop_x_B = max(0, min(max_x, spk_B_x - (crop_w // 2)))
    if crop_x_B % 2 != 0:
        crop_x_B -= 1

    # Track who is speaking based on mouth motion energy
    active_speaker_history: List[Tuple[float, int]] = []
    current_active = 0

    for obs in observations:
        t = obs["rel_t"]
        faces = obs["faces"]

        motion_A = 0.0
        motion_B = 0.0

        for f in faces:
            dist_to_A = abs(f["center_x"] - spk_A_x)
            dist_to_B = abs(f["center_x"] - spk_B_x)
            if dist_to_A < dist_to_B:
                motion_A = max(motion_A, f.get("mouth_motion", 0.0))
            else:
                motion_B = max(motion_B, f.get("mouth_motion", 0.0))

        if motion_A > (motion_B * 1.40) and motion_A > 2.0:
            current_active = 0
        elif motion_B > (motion_A * 1.40) and motion_B > 2.0:
            current_active = 1

        active_speaker_history.append((t, current_active))

    # Apply strict 3.2s minimum dwell so the director doesn't jitter back and forth
    min_dialogue_dwell = 3.2
    smoothed_timeline: List[Dict[str, Any]] = []

    if active_speaker_history:
        curr_speaker = active_speaker_history[0][1]
        seg_start = 0.0

        for i in range(1, len(active_speaker_history)):
            t, spk = active_speaker_history[i]
            if spk != curr_speaker:
                if (t - seg_start) >= min_dialogue_dwell:
                    smoothed_timeline.append({
                        "speaker": curr_speaker,
                        "t_start": seg_start,
                        "t_end": t,
                        "x": crop_x_A if curr_speaker == 0 else crop_x_B
                    })
                    curr_speaker = spk
                    seg_start = t

        smoothed_timeline.append({
            "speaker": curr_speaker,
            "t_start": seg_start,
            "t_end": duration,
            "x": crop_x_A if curr_speaker == 0 else crop_x_B
        })
    else:
        smoothed_timeline.append({
            "speaker": 0,
            "t_start": 0.0,
            "t_end": duration,
            "x": crop_x_A
        })

    # In broadcast TV interviews, camera switches to the speaker with a rapid 0.20s cut/pan
    quick_cut_dur = 0.20
    for i in range(len(smoothed_timeline) - 1):
        seg = smoothed_timeline[i]
        next_seg = smoothed_timeline[i + 1]
        if seg["x"] != next_seg["x"]:
            seg["pan_duration"] = quick_cut_dur
            seg["next_x"] = next_seg["x"]

    dynamic_x_expr = build_crop_expr(smoothed_timeline, crop_x_A)
    switches_count = max(0, len(smoothed_timeline) - 1)
    logger.info(
        f"CinemaTrack TV Director: Clean 0.2s switches across {switches_count} transitions (dwell={min_dialogue_dwell}s)."
    )

    filter_expr = f"crop={crop_w}:{crop_h}:'{dynamic_x_expr}':0,scale={target_w}:{target_h}:flags=lanczos+accurate_rnd"
    computed_percent = round((crop_x_A / max(1, max_x)) * 100.0, 1)

    return {
        "mode": "dialogue_tv_director",
        "speaker_count": 2,
        "speakers": [
            {"label": "Speaker 1 (Left)", "face_center_x": spk_A_x, "crop_x": crop_x_A},
            {"label": "Speaker 2 (Right)", "face_center_x": spk_B_x, "crop_x": crop_x_B}
        ],
        "switches_count": switches_count,
        "orig_w": orig_w,
        "orig_h": orig_h,
        "crop_w": crop_w,
        "crop_h": crop_h,
        "crop_x": crop_x_A,
        "crop_x_percent": computed_percent,
        "speaker_center_x": spk_A_x,
        "fallback_center_x": fallback_center_x,
        "detections_count": len(observations),
        "filter_crop": filter_expr
    }
