import logging
import math
from pathlib import Path
from typing import Dict, Any, List, Tuple, Optional
import cv2
import numpy as np

logger = logging.getLogger(__name__)

# Path to YuNet ONNX deep neural face detection model
_YUNET_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "face_detection_yunet_2023mar.onnx"

# Fallback Haar cascade
_face_cascade = None
try:
    if hasattr(cv2, 'data') and hasattr(cv2.data, 'haarcascades'):
        _front_path = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
        _face_cascade = cv2.CascadeClassifier(_front_path)
    elif hasattr(cv2, 'CascadeClassifier'):
        _face_cascade = cv2.CascadeClassifier()
except Exception as e:
    logger.warning(f"Could not load Haar cascade classifier: {e}")
    _face_cascade = None


def _get_yunet_detector(w: int, h: int) -> Optional[Any]:
    """Initialize YuNet neural face detector for given scan dimensions."""
    if not _YUNET_PATH.exists() or not hasattr(cv2, 'FaceDetectorYN'):
        return None
    try:
        return cv2.FaceDetectorYN.create(
            str(_YUNET_PATH),
            "",
            (w, h),
            score_threshold=0.60,
            nms_threshold=0.30,
            top_k=40
        )
    except Exception as err:
        logger.warning(f"Failed to initialize YuNet detector: {err}")
        return None


def _median_smooth_xs(values: List[int], window: int = 5) -> List[int]:
    """Apply a temporal median filter to eliminate single-frame outlier jumps."""
    if len(values) < 3:
        return list(values)
    half = window // 2
    out = []
    for i in range(len(values)):
        lo = max(0, i - half)
        hi = min(len(values), i + half + 1)
        out.append(int(np.median(values[lo:hi])))
    return out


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
    CinemaTrack 3.0: Broadcast-Grade Sermon & Active Speaker Steadicam Engine.

    Key protections against dangling / jumping / false background locks:
    1. Dominant Speaker Filtering: Rejects background choir, congregation, and small
       screen faces (< 50% of the main speaker's face height).
    2. Strict Dialogue Verification: Only enters Two-Speaker mode when TWO comparably
       sized faces (>= 65% height ratio) BOTH have active speaking mouth motion.
       Solo sermons with background people ALWAYS stay locked on the preacher.
    3. Temporal Median Outlier Rejection: Eliminates single-frame false jumps to the
       far left/right before computing any camera movement.
    4. Pulpit Deadzone + Cool-Down: Camera holds steady during normal gestures and
       enforces a full 3.0s hold AFTER a 2.5s cosine S-curve pan completes.
    """
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        logger.warning(f"Could not open video {video_path} for face tracking.")
        return {"mode": "fallback_center", "crop_x": None, "crop_x_percent": 50.0, "detections_count": 0}

    total_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    orig_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    orig_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    crop_h = orig_h
    crop_w = int(orig_h * 9 / 16)
    if crop_w % 2 != 0:
        crop_w -= 1

    max_x = max(0, orig_w - crop_w)
    fallback_center_x = max_x // 2
    if fallback_center_x % 2 != 0:
        fallback_center_x -= 1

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

    if crop_x_percent is not None and framing_mode in ("crop", "manual"):
        cap.release()
        pct = max(0.0, min(100.0, float(crop_x_percent)))
        user_crop_x = int(max_x * (pct / 100.0))
        if user_crop_x % 2 != 0:
            user_crop_x -= 1
        user_crop_x = max(0, min(max_x, user_crop_x))
        speaker_cx = user_crop_x + (crop_w // 2)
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
    eff_interval = max(sample_interval, duration / 14.0)
    num_samples = int(duration / eff_interval) + 1
    sample_times = [min(end_time, start_time + i * eff_interval) for i in range(num_samples)]

    scan_w = min(640, orig_w)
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

            raw_faces: List[Tuple[int, int, int, int, float, str]] = []

            if yunet is not None:
                try:
                    yunet.setInputSize((scan_w, scan_h))
                    _, y_detections = yunet.detect(small_bgr)
                    if y_detections is not None:
                        for det in y_detections:
                            fx, fy, fw, fh = det[0:4].astype(int)
                            conf = float(det[-1])
                            if conf >= 0.58:
                                raw_faces.append((fx, fy, fw, fh, conf, "yunet"))
                except Exception as y_err:
                    logger.debug(f"YuNet scan error: {y_err}")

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

            # Only decode the +0.12s secondary frame for mouth/optical motion if we need to
            # disambiguate 2+ faces or if no face was found at all (4x faster for solo sermons!)
            small_gray2 = None
            if len(raw_faces) != 1:
                t2 = min(end_time, t + 0.12)
                frame_num2 = int(t2 * total_fps)
                cap.set(cv2.CAP_PROP_POS_FRAMES, frame_num2)
                ret2, frame2 = cap.read()
                if ret2 and frame2 is not None:
                    small_bgr2 = cv2.resize(frame2, (scan_w, scan_h), interpolation=cv2.INTER_AREA)
                    small_gray2 = cv2.cvtColor(small_bgr2, cv2.COLOR_BGR2GRAY)

            if not raw_faces and small_gray2 is not None:
                frame_diff = cv2.absdiff(small_gray, small_gray2)
                _, diff_thresh = cv2.threshold(frame_diff, 18, 255, cv2.THRESH_BINARY)
                diff_thresh[int(scan_h * 0.68):, :] = 0
                m = cv2.moments(diff_thresh)
                if m["m00"] > 100:
                    mcx = int((m["m10"] / m["m00"]) / scale_factor)
                    motion_centers.append(mcx)

            frame_faces = []
            for (fx, fy, fw, fh, conf, model_name) in raw_faces:
                orig_face_cx = int((fx + (fw // 2)) / scale_factor)
                orig_face_cy = int((fy + (fh // 2)) / scale_factor)
                orig_face_w = int(fw / scale_factor)
                orig_face_h = int(fh / scale_factor)

                # Reject congregation (bottom 32%) and extreme top/edge logos
                if orig_face_cy > (orig_h * 0.68) or orig_face_cy < (orig_h * 0.06):
                    continue
                if orig_face_h < (orig_h * 0.05):
                    continue

                # Mouth motion energy
                mouth_y1 = min(scan_h - 1, fy + int(fh * 0.55))
                mouth_y2 = min(scan_h, fy + fh)
                mouth_x1 = max(0, fx + int(fw * 0.20))
                mouth_x2 = min(scan_w, fx + int(fw * 0.80))

                motion_energy = 0.0
                if small_gray2 is not None and mouth_y2 > mouth_y1 and mouth_x2 > mouth_x1:
                    m1 = small_gray[mouth_y1:mouth_y2, mouth_x1:mouth_x2]
                    m2 = small_gray2[mouth_y1:mouth_y2, mouth_x1:mouth_x2]
                    if m1.shape == m2.shape and m1.size > 0:
                        motion_energy = float(np.mean(cv2.absdiff(m1, m2)))

                # Favor center-stage speaker height (18%-52% from top) and horizontal center
                vert_factor = max(0.35, 1.2 - abs(orig_face_cy - (orig_h * 0.34)) / (orig_h * 0.34))
                horiz_centrality = max(0.5, 1.15 - abs(orig_face_cx - (orig_w * 0.5)) / (orig_w * 0.6))
                area_ratio = (fw * fh) / float(scan_w * scan_h)

                # Prioritize face size (main speaker is foreground) + mouth movement + centrality
                score = (area_ratio * 120.0 * vert_factor * horiz_centrality) + (motion_energy * 2.0) + (conf * 6.0)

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

            # Keep only faces that are at least 50% the height of the largest face in this frame
            # (eliminates distant choir singers, audience heads, and background monitors)
            if frame_faces:
                max_h = max(f["h"] for f in frame_faces)
                foreground_faces = [f for f in frame_faces if f["h"] >= max_h * 0.50]
                if foreground_faces:
                    observations.append({
                        "rel_t": rel_t,
                        "faces": foreground_faces
                    })
    except Exception as e:
        logger.error(f"Error during speaker face tracking scan: {e}")
    finally:
        cap.release()

    if not observations:
        if motion_centers:
            median_motion_x = int(np.median(motion_centers))
            ideal_crop_x = max(0, min(max_x, median_motion_x - (crop_w // 2)))
            if ideal_crop_x % 2 != 0:
                ideal_crop_x -= 1
            computed_percent = round((ideal_crop_x / max(1, max_x)) * 100.0, 1)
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
    # Strict Two-Speaker Dialogue Verification (Only for true 2-person interviews)
    # -------------------------------------------------------------------------
    multi_face_frames = [obs for obs in observations if len(obs["faces"]) >= 2]
    is_two_speaker_scene = False
    speaker_candidates: List[int] = []

    if len(multi_face_frames) >= max(4, int(len(observations) * 0.55)):
        left_xs, right_xs = [], []
        left_active, right_active = 0, 0
        comparable_count = 0

        for obs in multi_face_frames:
            sorted_by_x = sorted(obs["faces"], key=lambda f: f["center_x"])
            f_left = sorted_by_x[0]
            f_right = sorted_by_x[-1]
            # Both speakers must be comparable foreground size (>= 65% height ratio)
            min_h = min(f_left["h"], f_right["h"])
            max_h = max(f_left["h"], f_right["h"])
            if max_h > 0 and (min_h / max_h) >= 0.65:
                comparable_count += 1
                left_xs.append(f_left["center_x"])
                right_xs.append(f_right["center_x"])
                if f_left["mouth_motion"] > f_right["mouth_motion"] * 1.4 and f_left["mouth_motion"] > 2.5:
                    left_active += 1
                elif f_right["mouth_motion"] > f_left["mouth_motion"] * 1.4 and f_right["mouth_motion"] > 2.5:
                    right_active += 1

        if comparable_count >= max(4, int(len(observations) * 0.50)) and left_active >= 2 and right_active >= 2:
            median_left = int(np.median(left_xs))
            median_right = int(np.median(right_xs))
            if (median_right - median_left) >= (orig_w * 0.25):
                is_two_speaker_scene = True
                speaker_candidates = [median_left, median_right]
                logger.info(
                    f"CinemaTrack 3.0: Verified Two-Speaker Dialogue @ X={median_left} & X={median_right}."
                )

    def build_crop_expr(timeline: List[Dict[str, Any]], default_x: int) -> str:
        if not timeline:
            return str(default_x)
        if len(timeline) == 1:
            return str(timeline[0]["x"])

        expr = str(timeline[-1]["x"])
        for seg in reversed(timeline[:-1]):
            p_start = seg["t_end"]
            p_dur = seg.get("pan_duration", 2.5)
            p_end = p_start + p_dur
            x_val = seg["x"]
            x_next = seg.get("next_x", x_val)
            pan_calc = f"({x_val}+({x_next}-{x_val})*(0.5*(1-cos(3.14159265*(t-{p_start:.2f})/{p_dur:.2f}))))"
            expr = f"if(lt(t,{p_start:.2f}),{x_val},if(lt(t,{p_end:.2f}),{pan_calc},{expr}))"
        return expr

    # -------------------------------------------------------------------------
    # 1. SERMON / SOLO SPEAKER MODE: Temporal-Smoothed Pulpit Steadicam
    # -------------------------------------------------------------------------
    if not is_two_speaker_scene:
        # First pass: compute dominant speaker anchor across all observations
        raw_best_xs = [max(obs["faces"], key=lambda f: f["score"])["center_x"] for obs in observations]
        anchor_x = int(np.median(raw_best_xs))

        # Second pass: track nearest foreground face to temporal trajectory (prevents background jumps)
        tracked_xs: List[int] = []
        prev_x = anchor_x
        for obs in observations:
            # Prefer a face close to the ongoing trajectory unless another face has overwhelming score
            best_f = min(
                obs["faces"],
                key=lambda f: abs(f["center_x"] - prev_x) - (f["score"] * 4.0)
            )
            prev_x = best_f["center_x"]
            tracked_xs.append(prev_x)

        # Temporal median smoothing (5-point window) wipes out single-frame outlier jumps
        smooth_face_xs = _median_smooth_xs(tracked_xs, window=5)

        keyframe_obs = []
        for idx, obs in enumerate(observations):
            fcx = smooth_face_xs[idx]
            cx = max(0, min(max_x, fcx - (crop_w // 2)))
            if cx % 2 != 0:
                cx -= 1
            keyframe_obs.append({
                "rel_t": obs["rel_t"],
                "face_x": fcx,
                "crop_x": cx
            })

        all_face_xs = [k["face_x"] for k in keyframe_obs]
        overall_median_speaker_x = int(np.median(all_face_xs))
        ideal_crop_x = max(0, min(max_x, overall_median_speaker_x - (crop_w // 2)))
        if ideal_crop_x % 2 != 0:
            ideal_crop_x -= 1
        computed_percent = round((ideal_crop_x / max(1, max_x)) * 100.0, 1)

        spread_x = max(all_face_xs) - min(all_face_xs) if all_face_xs else 0

        # Pulpit Lock: if speaker stays within 15% of frame width, hold rock-solid tripod shot
        if spread_x <= (orig_w * 0.15) or len(keyframe_obs) < 4:
            filter_expr = f"crop={crop_w}:{crop_h}:{ideal_crop_x}:0,scale={target_w}:{target_h}:flags=lanczos+accurate_rnd"
            logger.info(
                f"CinemaTrack 3.0 Pulpit Lock: Steady center at X={overall_median_speaker_x} (crop_x={ideal_crop_x}, spread={spread_x}px)."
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

        # Stage Pacing Steadicam: 50% comfort deadzone + 2.5s cosine pan + full 3.0s hold after pan ends
        deadzone_half_w = int(crop_w * 0.25)
        pan_dur = 2.5
        min_hold_after_pan = 3.0

        curr_crop_x = keyframe_obs[0]["crop_x"]
        curr_center_x = curr_crop_x + (crop_w // 2)
        smoothed_timeline: List[Dict[str, Any]] = []
        seg_start = 0.0
        last_pan_end = 0.0

        for i in range(1, len(keyframe_obs)):
            t = keyframe_obs[i]["rel_t"]
            face_x = keyframe_obs[i]["face_x"]
            target_crop_x = keyframe_obs[i]["crop_x"]

            if abs(face_x - curr_center_x) > deadzone_half_w:
                if (t - last_pan_end) >= min_hold_after_pan and abs(target_crop_x - curr_crop_x) > (orig_w * 0.06):
                    smoothed_timeline.append({
                        "t_start": seg_start,
                        "t_end": t,
                        "x": curr_crop_x
                    })
                    curr_crop_x = target_crop_x
                    curr_center_x = curr_crop_x + (crop_w // 2)
                    last_pan_end = t + pan_dur
                    seg_start = last_pan_end

        smoothed_timeline.append({
            "t_start": seg_start,
            "t_end": round(duration, 2),
            "x": curr_crop_x
        })

        for i in range(len(smoothed_timeline) - 1):
            seg = smoothed_timeline[i]
            next_seg = smoothed_timeline[i + 1]
            if seg["x"] != next_seg["x"]:
                seg["pan_duration"] = pan_dur
                seg["next_x"] = next_seg["x"]

        dynamic_x_expr = build_crop_expr(smoothed_timeline, ideal_crop_x)
        filter_expr = f"crop={crop_w}:{crop_h}:'{dynamic_x_expr}':0,scale={target_w}:{target_h}:flags=lanczos+accurate_rnd"

        sampled_keyframe_crops = []
        for k in keyframe_obs:
            t = k["rel_t"]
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
            f"CinemaTrack 3.0 Steadicam: Smooth 2.5s glide across {len(smoothed_timeline)} segments (spread={spread_x}px)."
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
    # 2. VERIFIED TWO-SPEAKER DIALOGUE MODE: Clean 0.2s TV Broadcast Cuts
    # -------------------------------------------------------------------------
    spk_A_x, spk_B_x = speaker_candidates[0], speaker_candidates[1]

    crop_x_A = max(0, min(max_x, spk_A_x - (crop_w // 2)))
    if crop_x_A % 2 != 0:
        crop_x_A -= 1

    crop_x_B = max(0, min(max_x, spk_B_x - (crop_w // 2)))
    if crop_x_B % 2 != 0:
        crop_x_B -= 1

    active_speaker_history: List[Tuple[float, int]] = []
    current_active = 0

    for obs in observations:
        t = obs["rel_t"]
        motion_A, motion_B = 0.0, 0.0
        for f in obs["faces"]:
            if abs(f["center_x"] - spk_A_x) < abs(f["center_x"] - spk_B_x):
                motion_A = max(motion_A, f.get("mouth_motion", 0.0))
            else:
                motion_B = max(motion_B, f.get("mouth_motion", 0.0))

        if motion_A > (motion_B * 1.45) and motion_A > 2.2:
            current_active = 0
        elif motion_B > (motion_A * 1.45) and motion_B > 2.2:
            current_active = 1
        active_speaker_history.append((t, current_active))

    min_dialogue_dwell = 3.5
    smoothed_timeline: List[Dict[str, Any]] = []
    if active_speaker_history:
        curr_speaker = active_speaker_history[0][1]
        seg_start = 0.0
        for i in range(1, len(active_speaker_history)):
            t, spk = active_speaker_history[i]
            if spk != curr_speaker and (t - seg_start) >= min_dialogue_dwell:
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
        smoothed_timeline.append({"speaker": 0, "t_start": 0.0, "t_end": duration, "x": crop_x_A})

    for i in range(len(smoothed_timeline) - 1):
        if smoothed_timeline[i]["x"] != smoothed_timeline[i + 1]["x"]:
            smoothed_timeline[i]["pan_duration"] = 0.20
            smoothed_timeline[i]["next_x"] = smoothed_timeline[i + 1]["x"]

    dynamic_x_expr = build_crop_expr(smoothed_timeline, crop_x_A)
    filter_expr = f"crop={crop_w}:{crop_h}:'{dynamic_x_expr}':0,scale={target_w}:{target_h}:flags=lanczos+accurate_rnd"

    return {
        "mode": "dialogue_tv_director",
        "speaker_count": 2,
        "speakers": [
            {"label": "Speaker 1 (Left)", "face_center_x": spk_A_x, "crop_x": crop_x_A},
            {"label": "Speaker 2 (Right)", "face_center_x": spk_B_x, "crop_x": crop_x_B}
        ],
        "switches_count": max(0, len(smoothed_timeline) - 1),
        "orig_w": orig_w,
        "orig_h": orig_h,
        "crop_w": crop_w,
        "crop_h": crop_h,
        "crop_x": crop_x_A,
        "crop_x_percent": round((crop_x_A / max(1, max_x)) * 100.0, 1),
        "speaker_center_x": spk_A_x,
        "fallback_center_x": fallback_center_x,
        "detections_count": len(observations),
        "filter_crop": filter_expr
    }
