import json
import logging
import os
import re
import subprocess
from pathlib import Path
from typing import Dict, Any, List, Optional, Callable

from app.config import FFMPEG_BIN, TEMP_DIR, CLIPS_DIR
from app.services.face_tracker_service import analyze_speaker_face_tracking, apply_face_mosaic_and_motion_track

logger = logging.getLogger(__name__)

_HW_ENCODER_CACHE: Optional[str] = None
_HW_ENCODER_CHECKED: bool = False

def _get_hw_encoder(ffmpeg_bin: str) -> Optional[str]:
    """Detect available GPU H.264 encoder once per process for 5x+ faster rendering."""
    global _HW_ENCODER_CACHE, _HW_ENCODER_CHECKED
    if _HW_ENCODER_CHECKED:
        return _HW_ENCODER_CACHE
    _HW_ENCODER_CHECKED = True
    for enc in ("h264_nvenc", "h264_qsv", "h264_amf"):
        try:
            p = subprocess.run(
                [ffmpeg_bin, "-y", "-f", "lavfi", "-i", "color=c=black:s=320x240:d=0.2", "-c:v", enc, "-f", "null", "-"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=6
            )
            if p.returncode == 0:
                _HW_ENCODER_CACHE = enc
                logger.info(f"Hardware GPU encoder enabled: {enc}")
                return enc
        except Exception:
            continue
    return None

RESOLUTIONS_BY_ASPECT = {
    "9:16": {
        "4k": {"width": 2160, "height": 3840, "fontsize": 136, "margin_v": 720},
        "1080p": {"width": 1080, "height": 1920, "fontsize": 68, "margin_v": 360},
        "720p": {"width": 720, "height": 1280, "fontsize": 46, "margin_v": 240},
        "480p": {"width": 480, "height": 854, "fontsize": 32, "margin_v": 160}
    },
    "16:9": {
        "4k": {"width": 3840, "height": 2160, "fontsize": 108, "margin_v": 200},
        "1080p": {"width": 1920, "height": 1080, "fontsize": 54, "margin_v": 100},
        "720p": {"width": 1280, "height": 720, "fontsize": 38, "margin_v": 70},
        "480p": {"width": 854, "height": 480, "fontsize": 26, "margin_v": 45}
    },
    "1:1": {
        "4k": {"width": 2160, "height": 2160, "fontsize": 116, "margin_v": 320},
        "1080p": {"width": 1080, "height": 1080, "fontsize": 58, "margin_v": 160},
        "720p": {"width": 720, "height": 720, "fontsize": 40, "margin_v": 110},
        "480p": {"width": 480, "height": 480, "fontsize": 28, "margin_v": 75}
    }
}

RESOLUTIONS = RESOLUTIONS_BY_ASPECT["9:16"]

def get_resolution_config(resolution: str = "1080p", aspect_ratio: str = "9:16") -> dict:
    if "16:9" in str(aspect_ratio):
        aspect = "16:9"
    elif "1:1" in str(aspect_ratio):
        aspect = "1:1"
    else:
        aspect = "9:16"
    res_dict = RESOLUTIONS_BY_ASPECT.get(aspect, RESOLUTIONS_BY_ASPECT["9:16"])
    return res_dict.get(resolution.lower(), res_dict["1080p"])

def format_ass_time(seconds: float) -> str:
    """
    Formats seconds into ASS format: H:MM:SS.cc (centiseconds)
    """
    hrs = int(seconds // 3600)
    mins = int((seconds % 3600) // 60)
    secs = int(seconds % 60)
    centis = int(round((seconds - int(seconds)) * 100))
    if centis >= 100:
        centis = 99
    return f"{hrs}:{mins:02d}:{secs:02d}.{centis:02d}"

def generate_ass_subtitle_file(
    transcript: Dict[str, Any],
    clip_start: float,
    clip_end: float,
    output_ass_path: Path,
    style_name: str = "default",
    resolution: str = "1080p",
    aspect_ratio: str = "9:16",
    text_position: str = "center",
    font_size_scale: float = 1.0,
    custom_overlays: Optional[List[Dict[str, Any]]] = None,
    edited_segments: Optional[List[Dict[str, Any]]] = None,
    watermark: bool = False,
    watermark_text: str = "ClipMaster AI",
    burn_captions: bool = True,
    hook_start: Optional[float] = None,
    hook_end: Optional[float] = None
) -> bool:
    """
    Generates an Advanced SubStation Alpha (.ass) subtitle file specifically styled
    for vertical 9:16 reels or widescreen 16:9 videos.
    Supports adjustable vertical positioning, scalable font sizing, segment erasure,
    and custom text overlays placed or burned into the video.
    """
    res_cfg = get_resolution_config(resolution, aspect_ratio)
    play_res_x = res_cfg["width"]
    play_res_y = res_cfg["height"]
    font_size = res_cfg["fontsize"]
    margin_v = res_cfg["margin_v"]

    # Use edited segments if provided by the user, otherwise raw transcript segments
    raw_segments = edited_segments if edited_segments is not None else transcript.get("segments", [])

    # Filter out erased segments (allowing users to erase words/segments from burned video)
    segments = [
        seg for seg in raw_segments
        if not seg.get("erased", False) and str(seg.get("text", "")).strip() != ""
    ]
    
    # 1. Extract all words falling inside the clip window (plus optional cold-open hook prepended at t=0)
    clip_words = []
    clip_dur = max(0.1, clip_end - clip_start)
    has_cold_open = (
        hook_start is not None
        and hook_end is not None
        and (hook_end - hook_start) >= 2.0
    )
    hook_dur = (hook_end - hook_start) if has_cold_open else 0.0

    def _collect_words_for_window(w_start_abs: float, w_end_abs: float, time_offset: float):
        win_dur = max(0.1, w_end_abs - w_start_abs)
        for seg in segments:
            seg_text = seg.get("text", "").strip()
            if not seg_text:
                continue

            seg_words = seg.get("words", [])
            raw_s_start = float(seg.get("start", 0.0))
            raw_s_end = float(seg.get("end", raw_s_start + 1.0))
            abs_s_start = float(seg.get("abs_start", raw_s_start))
            abs_s_end = float(seg.get("abs_end", raw_s_end))

            if abs_s_end <= w_start_abs or abs_s_start >= w_end_abs:
                continue

            seg_rel_start = max(0.0, abs_s_start - w_start_abs)
            seg_rel_end = min(win_dur, abs_s_end - w_start_abs)

            words_joined = " ".join([w.get("word", "") for w in seg_words]).strip() if seg_words else ""
            text_was_edited = bool(words_joined and words_joined.lower() != seg_text.lower())

            if seg_words and not text_was_edited:
                for w in seg_words:
                    w_raw_start = float(w.get("start", 0.0))
                    w_raw_end = float(w.get("end", w_raw_start + 0.2))
                    w_abs_start = float(w.get("abs_start", w_raw_start))
                    w_abs_end = float(w.get("abs_end", w_raw_end))
                    w_str = w.get("word", "").strip()
                    if not w_str:
                        continue

                    if w_abs_end <= w_start_abs or w_abs_start >= w_end_abs:
                        continue

                    w_rel_start = max(0.0, w_abs_start - w_start_abs) + time_offset
                    w_rel_end = min(win_dur, max(w_rel_start - time_offset + 0.1, w_abs_end - w_start_abs)) + time_offset
                    clip_words.append({
                        "word": w_str,
                        "start": round(w_rel_start, 2),
                        "end": round(w_rel_end, 2)
                    })
            elif seg_text:
                split_words = seg_text.split()
                if split_words:
                    word_dur = max(0.15, (seg_rel_end - seg_rel_start) / len(split_words))
                    for idx, w_str in enumerate(split_words):
                        ws = seg_rel_start + (idx * word_dur) + time_offset
                        we = min(win_dur + time_offset, ws + word_dur)
                        clip_words.append({
                            "word": w_str,
                            "start": round(ws, 2),
                            "end": round(we, 2)
                        })

    if has_cold_open:
        _collect_words_for_window(float(hook_start), float(hook_end), 0.0)
    _collect_words_for_window(clip_start, clip_end, hook_dur)

    # Determine if single-word or phrase rendering
    is_word_by_word = (
        style_name in ("word_red", "word_yellow", "word_white", "dark_crisp", "default")
        or style_name.startswith("word_")
    )

    # Style configuration based on style_name
    outline_width = 6 if play_res_y >= 1920 else 4 if play_res_y >= 1280 else 3
    font_name = "Arial Black" if is_word_by_word else "Arial"

    if style_name in ("word_red", "default"):
        primary_color = "&H000000FF"     # Pure Red
        outline_color = "&H00FFFFFF"     # Pure White outline
        shadow_color = "&H70000000"      # Soft drop shadow
        outline_width = 10 if play_res_y >= 1920 else 7 if play_res_y >= 1280 else 5
        font_size = int(font_size * 1.35)
        margin_v = int(play_res_y * 0.38)
    elif style_name == "word_yellow":
        primary_color = "&H0000FFFF"     # Vibrant Yellow
        outline_color = "&H00000000"     # Pure Black outline
        shadow_color = "&H80000000"
        outline_width = 8 if play_res_y >= 1920 else 5 if play_res_y >= 1280 else 4
        font_size = int(font_size * 1.25)
        margin_v = int(play_res_y * 0.38)
    elif style_name in ("word_white", "dark_crisp"):
        primary_color = "&H00FFFFFF"     # Crisp Pure White
        outline_color = "&H00000000"     # Pure Black crisp outline
        shadow_color = "&H90000000"      # Deep crisp dark shadow
        outline_width = 9 if play_res_y >= 1920 else 6 if play_res_y >= 1280 else 4
        font_size = int(font_size * 1.3)
        margin_v = int(play_res_y * 0.38)
    elif style_name in ("purple_pop", "phrase_purple"):
        primary_color = "&H00FFFFFF"
        outline_color = "&H0050186E"     # Deep Purple outline
        shadow_color = "&H80000000"
    elif style_name in ("clean_white", "phrase_white"):
        primary_color = "&H00FFFFFF"     # Clean Crisp White
        outline_color = "&H00000000"     # Pure Black outline
        shadow_color = "&H80000000"
    else:
        # Default phrase yellow
        primary_color = "&H0000FFFF"
        outline_color = "&H00000000"
        shadow_color = "&H80000000"

    # Apply customizable horizontal and vertical positioning
    # Supports "X%,Y%" (e.g. "50%,42%"), keywords ("top", "bottom", "center", "left", "right"), or single "Y%"
    pos_str = str(text_position).strip().lower()
    pos_x_pct = 50.0
    pos_y_pct = 42.0

    if "," in pos_str:
        parts = [p.strip() for p in pos_str.split(",", 1)]
        x_part, y_part = parts[0], parts[1]
        if x_part == "left":
            pos_x_pct = 22.0
        elif x_part == "right":
            pos_x_pct = 78.0
        elif x_part == "center":
            pos_x_pct = 50.0
        else:
            try:
                pos_x_pct = max(10.0, min(90.0, float(x_part.replace("%", ""))))
            except Exception:
                pos_x_pct = 50.0

        if y_part == "top":
            pos_y_pct = 20.0
        elif y_part == "bottom":
            pos_y_pct = 82.0
        elif y_part == "center":
            pos_y_pct = 50.0
        else:
            try:
                pos_y_pct = max(8.0, min(92.0, float(y_part.replace("%", ""))))
            except Exception:
                pos_y_pct = 42.0
    elif pos_str == "top":
        pos_y_pct = 20.0
    elif pos_str == "bottom":
        pos_y_pct = 82.0
    elif pos_str == "center":
        pos_y_pct = 50.0
    else:
        try:
            pos_y_pct = max(8.0, min(92.0, float(pos_str.replace("%", ""))))
        except Exception:
            pos_y_pct = 42.0

    pos_x = int(play_res_x * (pos_x_pct / 100.0))
    pos_y = int(play_res_y * (pos_y_pct / 100.0))
    margin_v = max(20, play_res_y - pos_y)

    # Apply customizable font size scale factor (e.g. 0.8x to 2.0x)
    try:
        scale_factor = max(0.5, min(2.5, float(font_size_scale)))
    except Exception:
        scale_factor = 1.0
    font_size = int(font_size * scale_factor)
    outline_width = max(2, int(outline_width * (0.8 + 0.2 * scale_factor)))

    # Build dialogue lines: word-by-word (1 word at a time) or short phrases (if burn_captions is True)
    dialogue_lines = []
    if burn_captions:
        if clip_words and is_word_by_word:
            # Render exactly one single word at a time
            for i in range(len(clip_words)):
                w = clip_words[i]
                w_text = w["word"].strip()
                if not w_text:
                    continue

                c_start = w["start"]
                # Smooth transition to the next word so there is no flickering black gap
                if i + 1 < len(clip_words):
                    next_start = clip_words[i + 1]["start"]
                    if next_start > c_start and (next_start - w["end"]) < 0.35:
                        c_end = min(c_start + 1.2, next_start)
                    else:
                        c_end = max(w["end"], c_start + 0.18)
                else:
                    c_end = max(w["end"], c_start + 0.3)

                # Ensure minimum visibility duration (at least 0.18s)
                if c_end - c_start < 0.18:
                    c_end = c_start + 0.18

                # Clean trailing punctuation and capitalize first letter
                clean_w = w_text.strip(" ,.?!:;\"'()[]{}")
                display_word = clean_w if clean_w else w_text
                if display_word and display_word[0].islower():
                    display_word = display_word[0].upper() + display_word[1:]

                start_str = format_ass_time(c_start)
                end_str = format_ass_time(c_end)
                # Lock position with \an5\pos to completely eliminate vertical bouncing / jumping up and down
                dialogue_lines.append(
                    f"Dialogue: 0,{start_str},{end_str},Default,,0,0,0,,{{\\an5\\pos({pos_x},{pos_y})}}{display_word}"
                )
        elif clip_words:
            # Group words into short 3-4 word rhythmic chunks
            chunk_size = 4
            for i in range(0, len(clip_words), chunk_size):
                chunk = clip_words[i:i + chunk_size]
                c_start = chunk[0]["start"]
                c_end = chunk[-1]["end"]
                c_text = " ".join([w["word"] for w in chunk])

                if c_text and not c_text[0].isupper():
                    c_text = c_text[0].upper() + c_text[1:]

                start_str = format_ass_time(c_start)
                end_str = format_ass_time(c_end)
                dialogue_lines.append(
                    f"Dialogue: 0,{start_str},{end_str},Default,,0,0,0,,{{\\an5\\pos({pos_x},{pos_y})}}{c_text}"
                )
        else:
            # Fallback to segment slices
            for seg in segments:
                s_start = seg.get("start", 0.0)
                s_end = seg.get("end", 0.0)
                if s_end > clip_start and s_start < clip_end:
                    rel_start = max(0.0, s_start - clip_start)
                    rel_end = max(rel_start + 0.5, min(clip_end - clip_start, s_end - clip_start))
                    start_str = format_ass_time(rel_start)
                    end_str = format_ass_time(rel_end)
                    s_text = seg.get("text", "").strip()
                    dialogue_lines.append(
                        f"Dialogue: 0,{start_str},{end_str},Default,,0,0,0,,{{\\an5\\pos({pos_x},{pos_y})}}{s_text}"
                    )

    # 3. Burn Custom Text Overlays (Headlines, Callouts, Titles, Watermarks)
    if custom_overlays:
        COLOR_HEX = {
            "white": "&H00FFFFFF&",
            "yellow": "&H0000FFFF&",
            "red": "&H000000FF&",
            "cyan": "&H00FFFF00&",
            "green": "&H0000FF00&",
            "purple": "&H00D02090&",
            "black": "&H00000000&"
        }
        for o in custom_overlays:
            if o.get("burn") is False or o.get("erased") is True:
                continue
            o_text = str(o.get("text", "")).strip()
            if not o_text:
                continue

            raw_o_start = float(o.get("start_time", 0.0))
            raw_o_end = float(o.get("end_time", clip_end))
            if raw_o_start >= clip_start:
                o_start = max(0.0, raw_o_start - clip_start)
                o_end = min(clip_end - clip_start, raw_o_end - clip_start)
            else:
                o_start = max(0.0, raw_o_start)
                o_end = min(clip_end - clip_start, raw_o_end)
            if o_end <= o_start:
                o_end = max(o_start + 0.5, clip_end - clip_start)

            pct_y = float(o.get("position_y", 20))
            pos_y = int(play_res_y * (pct_y / 100.0))

            pos_x_mode = str(o.get("position_x", "center")).lower()
            if pos_x_mode == "left":
                pos_x = int(play_res_x * 0.12)
                an = 4
            elif pos_x_mode == "right":
                pos_x = int(play_res_x * 0.88)
                an = 6
            else:
                pos_x = play_res_x // 2
                an = 5

            base_fs = int(o.get("font_size", 48))
            # Scale proportionally to resolution
            fs = max(24, int(base_fs * (play_res_y / 1920.0) * 1.6))
            col_key = str(o.get("color", "yellow")).lower()
            col_hex = COLOR_HEX.get(col_key, "&H0000FFFF&")

            start_str = format_ass_time(o_start)
            end_str = format_ass_time(o_end)
            anim = str(o.get("animation", "none")).lower()

            if anim == "slide_up":
                slide_from_y = min(play_res_y, pos_y + int(play_res_y * 0.08))
                style_tag = f"{{\\move({pos_x},{slide_from_y},{pos_x},{pos_y},0,450)\\an{an}\\fs{fs}\\bord7\\shad3\\c{col_hex}}}"
            elif anim == "bounce":
                style_tag = f"{{\\an{an}\\pos({pos_x},{pos_y})\\fs{fs}\\fad(150,150)\\t(0,250,\\fscx115\\fscy115)\\t(250,500,\\fscx100\\fscy100)\\bord7\\shad3\\c{col_hex}}}"
            elif anim == "pulse":
                style_tag = f"{{\\an{an}\\pos({pos_x},{pos_y})\\fs{fs}\\fad(200,200)\\t(0,350,\\fscx118\\fscy118)\\t(350,700,\\fscx100\\fscy100)\\bord7\\shad3\\c{col_hex}}}"
            elif anim == "wiggle":
                style_tag = f"{{\\an{an}\\pos({pos_x},{pos_y})\\fs{fs}\\fad(150,150)\\t(0,150,\\frz4)\\t(150,300,\\frz-4)\\t(300,450,\\frz2)\\t(450,600,\\frz0)\\bord7\\shad3\\c{col_hex}}}"
            elif anim == "glow":
                style_tag = f"{{\\an{an}\\pos({pos_x},{pos_y})\\fs{fs}\\fad(250,250)\\bord10\\shad5\\c{col_hex}}}"
            elif anim == "marquee":
                style_tag = f"{{\\move({play_res_x + 100},{pos_y},{-100},{pos_y})\\an{an}\\fs{fs}\\bord7\\shad3\\c{col_hex}}}"
            else:
                style_tag = f"{{\\an{an}\\pos({pos_x},{pos_y})\\fs{fs}\\bord7\\shad3\\c{col_hex}}}"

            dialogue_lines.append(
                f"Dialogue: 1,{start_str},{end_str},Default,,0,0,0,,{style_tag}{o_text}"
            )

    # 4. Burn Custom or Platform Watermark if requested
    if watermark:
        wm_text = str(watermark_text or "ClipMaster AI").strip()
        if wm_text:
            pos_x = int(play_res_x * 0.5)
            pos_y = int(play_res_y * 0.94)  # 6% from bottom edge
            fs = max(18, int(26 * (play_res_y / 1920.0)))
            clip_dur = max(0.1, clip_end - clip_start)
            dialogue_lines.append(
                f"Dialogue: 2,0:00:00.00,{format_ass_time(clip_dur)},Default,,0,0,0,,{{\\an5\\pos({pos_x},{pos_y})\\fs{fs}\\bord3\\shad1\\c&H50FFFFFF&\\alpha&H60&}}{wm_text}"
            )

    if not dialogue_lines:
        return False

    ass_content = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {play_res_x}
PlayResY: {play_res_y}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{font_name},{font_size},{primary_color},&H000000FF,{outline_color},{shadow_color},-1,0,0,0,100,100,1,0,1,{outline_width},3,5,60,60,{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
""" + "\n".join(dialogue_lines) + "\n"

    try:
        with open(output_ass_path, "w", encoding="utf-8") as f:
            f.write(ass_content)
        return True
    except Exception as e:
        logger.error(f"Failed to write ASS subtitle file: {e}")
        return False

def render_vertical_clip(
    source_video_path: Path,
    output_clip_path: Path,
    start_time: float,
    end_time: float,
    framing_mode: str = "blur", # "blur" or "crop" or "smart_face" or "fit"
    subtitle_ass_path: Optional[Path] = None,
    progress_callback: Optional[Callable[[int, str], None]] = None,
    resolution: str = "1080p",
    burn_captions: bool = True,
    aspect_ratio: str = "9:16",
    volume_level: float = 1.0,
    vocal_boost: bool = False,
    transition: str = "none",
    crop_x_percent: Optional[float] = None,
    video_quality: str = "high",
    hook_start: Optional[float] = None,
    hook_end: Optional[float] = None,
    track_target: str = "head",
    subject_size_lock: bool = False,
    mosaic_mode: str = "none",
    mosaic_strength: int = 65,
    motion_track_label: str = ""
) -> bool:
    """
    Renders a clip (9:16 vertical or 16:9 widescreen) using FFmpeg with framing
    and burns high-impact ASS captions directly onto the video.
    """
    duration = end_time - start_time
    if duration <= 0:
        raise ValueError("Invalid duration: end_time must be greater than start_time")

    res_cfg = get_resolution_config(resolution, aspect_ratio)
    target_w = res_cfg["width"]
    target_h = res_cfg["height"]
    is_16_9 = "16:9" in str(aspect_ratio)
    is_1_1 = "1:1" in str(aspect_ratio)
    aspect_label = "16:9 Widescreen" if is_16_9 else ("1:1 Square" if is_1_1 else "9:16 Vertical")

    if progress_callback:
        progress_callback(10, f"Building {aspect_label} filtergraph ({target_w}x{target_h})...")

    ffmpeg_bin = FFMPEG_BIN or "ffmpeg"

    # 1. Build video filter chain based on aspect ratio
    # PERFORMANCE OPTIMIZATION: For blurred backgrounds, we downsample the background layer
    # to a compact canvas (e.g. 1/4th resolution), apply a smooth blur, and scale back up.
    # This reduces heavy boxblur pixel computations by over 90% and accelerates rendering by 6x-10x!
    bg_w = max(180, target_w // 4)
    bg_h = max(180, target_h // 4)

    if is_16_9:
        if framing_mode == "crop":
            filtergraph = f"scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=lanczos+accurate_rnd,crop={target_w}:{target_h}"
        elif framing_mode == "fit":
            filtergraph = f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease:flags=lanczos+accurate_rnd,pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2"
        else:
            # High-performance blurred background for 16:9
            filtergraph = (
                f"[0:v]split=2[bg_in][fg_in];"
                f"[bg_in]scale={bg_w}:{bg_h}:force_original_aspect_ratio=increase,crop={bg_w}:{bg_h},boxblur=4:1,scale={target_w}:{target_h}[bg];"
                f"[fg_in]scale={target_w}:{target_h}:force_original_aspect_ratio=decrease:flags=lanczos+accurate_rnd[fg];"
                f"[bg][fg]overlay=(W-w)/2:(H-h)/2"
            )
    elif is_1_1:
        if framing_mode == "crop":
            filtergraph = f"scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=lanczos+accurate_rnd,crop={target_w}:{target_h}"
        elif framing_mode == "fit":
            filtergraph = f"scale={target_w}:{target_h}:force_original_aspect_ratio=decrease:flags=lanczos+accurate_rnd,pad={target_w}:{target_h}:(ow-iw)/2:(oh-ih)/2"
        else:
            # High-performance blurred background for 1:1 square
            filtergraph = (
                f"[0:v]split=2[bg_in][fg_in];"
                f"[bg_in]scale={bg_w}:{bg_h}:force_original_aspect_ratio=increase,crop={bg_w}:{bg_h},boxblur=4:1,scale={target_w}:{target_h}[bg];"
                f"[fg_in]scale={target_w}:{target_h}:force_original_aspect_ratio=decrease:flags=lanczos+accurate_rnd[fg];"
                f"[bg][fg]overlay=(W-w)/2:(H-h)/2"
            )
    else:
        # 9:16 Vertical video
        if crop_x_percent is not None or framing_mode in ("smart_face", "face_tracking", "autotrack"):
            if progress_callback:
                progress_callback(12, "Scanning speaker face coordinates & calculating smart center...")
            face_info = analyze_speaker_face_tracking(
                source_video_path,
                start_time,
                end_time,
                target_w=target_w,
                target_h=target_h,
                crop_x_percent=crop_x_percent,
                framing_mode=framing_mode,
                track_target=track_target,
                subject_size_lock=subject_size_lock
            )
            filtergraph = face_info.get(
                "filter_crop",
                f"scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=lanczos+accurate_rnd,crop={target_w}:{target_h}"
            )
        elif framing_mode == "crop":
            # Scale to fill target_w x target_h and crop the center
            filtergraph = f"scale={target_w}:{target_h}:force_original_aspect_ratio=increase:flags=lanczos+accurate_rnd,crop={target_w}:{target_h}"
        else:
            # High-performance blurred background for 9:16 vertical
            filtergraph = (
                f"[0:v]split=2[bg_in][fg_in];"
                f"[bg_in]scale={bg_w}:{bg_h}:force_original_aspect_ratio=increase,crop={bg_w}:{bg_h},boxblur=4:1,scale={target_w}:{target_h}[bg];"
                f"[fg_in]scale={target_w}:-2:flags=lanczos+accurate_rnd[fg];"
                f"[bg][fg]overlay=(W-w)/2:(H-h)/2"
            )

    # 1b. Studio Video Quality Remaster & Low-Res Upscale Optimizer
    # Detects low-resolution/compressed sources (<720p) and applies stronger de-blocking,
    # detail sharpening, and studio color/contrast grading BEFORE burning subtitles.
    try:
        import cv2
        _cap = cv2.VideoCapture(str(source_video_path))
        _src_h = int(_cap.get(cv2.CAP_PROP_FRAME_HEIGHT)) if _cap.isOpened() else 1080
        _cap.release()
    except Exception:
        _src_h = 1080

    if _src_h > 0 and _src_h < 720:
        logger.info(f"Low-res source detected ({_src_h}p). Applying Deep Studio Remaster & Upscale Enhancement.")
        filtergraph += ",hqdn3d=1.5:1.2:3.0:3.0,unsharp=5:5:1.0:5:5:0.0,eq=contrast=1.06:brightness=0.02:saturation=1.10"
    else:
        # HD source: fast studio color/contrast polish without heavy CPU 3D denoise
        filtergraph += ",eq=contrast=1.03:saturation=1.06"

    # Replace slow lanczos+accurate_rnd with fast crisp bicubic scaling
    filtergraph = filtergraph.replace("flags=lanczos+accurate_rnd", "flags=bicubic")

    # 2. Add subtitle / text overlay / watermark burning filter if ASS file is provided and exists
    if subtitle_ass_path and subtitle_ass_path.exists():
        # Clean path for FFmpeg filter on Windows: replace backslashes with forward slashes
        clean_sub_path = str(subtitle_ass_path).replace("\\", "/")
        # Escape colon for Windows drive letter: C:/ -> C\\:/
        clean_sub_path = clean_sub_path.replace(":", "\\:")
        filtergraph += f",subtitles='{clean_sub_path}'"

    # 3. Add video transitions (Fade to black / smooth dissolve)
    trans_mode = str(transition or "none").lower()
    if trans_mode in ("fade", "fade_black", "fade_to_black"):
        fade_dur = min(0.4, max(0.15, duration / 6.0))
        out_start = max(0.1, duration - fade_dur)
        filtergraph += f",fade=t=in:st=0:d={fade_dur:.2f},fade=t=out:st={out_start:.2f}:d={fade_dur:.2f}"

    # 4. Audio filters: Volume adjustment and Vocal Clarity Normalization
    af_filters = []
    try:
        vol_num = float(volume_level)
        if abs(vol_num - 1.0) > 0.05:
            vol_safe = max(0.0, min(3.0, vol_num))
            af_filters.append(f"volume={vol_safe:.2f}")
    except Exception:
        pass

    if vocal_boost:
        af_filters.append("highpass=f=85,dynaudnorm=f=150:g=15")

    # High-Speed Hardware-Accelerated Video Engine (Intel QSV / NVENC / AMF) with fast libx264 fallback
    vq = str(video_quality or "high").lower()
    is_4k = str(resolution).lower() == "4k"
    is_1080 = str(resolution).lower() == "1080p"

    if vq == "ultra":
        crf_val = "16" if is_4k else ("18" if is_1080 else "19")
        preset_val = "veryfast"
        maxrate_val = "40M" if is_4k else "25M"
        bufsize_val = "80M" if is_4k else "50M"
        audio_bitrate = "320k"
    elif vq == "balanced":
        crf_val = "22"
        preset_val = "superfast"
        maxrate_val = "16M" if is_4k else "10M"
        bufsize_val = "32M" if is_4k else "20M"
        audio_bitrate = "192k"
    else:  # "high" (Default: crisp quality + 3x faster encoding)
        crf_val = "18" if is_4k else ("19" if is_1080 else "20")
        preset_val = "veryfast"
        maxrate_val = "30M" if is_4k else "18M"
        bufsize_val = "60M" if is_4k else "36M"
        audio_bitrate = "256k"

    # Detect available GPU encoder once per process
    hw_enc = _get_hw_encoder(ffmpeg_bin)
    if hw_enc and not is_4k:
        if hw_enc == "h264_qsv":
            v_enc_args = ["-c:v", "h264_qsv", "-preset", "veryfast", "-global_quality", crf_val, "-pix_fmt", "nv12"]
        elif hw_enc == "h264_nvenc":
            v_enc_args = ["-c:v", "h264_nvenc", "-preset", "p4", "-cq", crf_val, "-pix_fmt", "yuv420p"]
        else:
            v_enc_args = ["-c:v", "h264_amf", "-quality", "speed", "-qp_i", crf_val, "-qp_p", crf_val, "-pix_fmt", "yuv420p"]
    else:
        v_enc_args = [
            "-c:v", "libx264",
            "-preset", preset_val,
            "-crf", crf_val,
            "-tune", "film",
            "-profile:v", "high",
            "-level", "5.1" if is_4k else "4.2",
            "-maxrate", maxrate_val,
            "-bufsize", bufsize_val,
            "-pix_fmt", "yuv420p"
        ]

    has_cold_open = (
        hook_start is not None
        and hook_end is not None
        and (hook_end - hook_start) >= 2.0
    )
    hook_dur = round(float(hook_end - hook_start), 3) if has_cold_open else 0.0

    def _run_ffmpeg_single(
        in_start: float,
        in_dur: float,
        fg: str,
        out_file: Path,
        report_progress: bool = True
    ) -> bool:
        c = [
            ffmpeg_bin,
            "-y",
            "-threads", "0",
            "-ss", str(in_start),
            "-t", str(in_dur),
            "-i", str(source_video_path),
            "-filter_complex", fg,
            *v_enc_args
        ]
        if af_filters:
            c.extend(["-af", ", ".join(af_filters)])
        c.extend([
            "-c:a", "aac",
            "-b:a", audio_bitrate,
            "-ar", "48000",
            "-movflags", "+faststart",
            str(out_file)
        ])

        proc = subprocess.Popen(
            c,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
            errors="replace"
        )
        err_tail = []
        t_pat = re.compile(r"time=(\d+):(\d+):(\d+\.\d+)")
        while True:
            ln = proc.stderr.readline()
            if not ln and proc.poll() is not None:
                break
            if ln:
                err_tail.append(ln)
                if len(err_tail) > 40:
                    err_tail.pop(0)
                if report_progress and progress_callback:
                    m = t_pat.search(ln)
                    if m:
                        hours, mins, secs = m.groups()
                        current_secs = int(hours) * 3600 + int(mins) * 60 + float(secs)
                        pct = 25 + int((current_secs / max(0.1, in_dur)) * 70)
                        pct = min(96, max(25, pct))
                        progress_callback(pct, f"Rendering {aspect_label} frames ({int(current_secs)}s / {int(in_dur)}s)...")
        try:
            proc.wait(timeout=180)
        except subprocess.TimeoutExpired:
            proc.kill()
            logger.error("FFmpeg render timed out after 180s - process killed.")
            return False

        if proc.returncode != 0:
            err_output = "".join(err_tail[-15:])
            logger.error(f"FFmpeg render failed ({proc.returncode}): {err_output}")
            return False

        return out_file.exists() and out_file.stat().st_size > 0

    if progress_callback:
        progress_callback(25, f"Encoding {aspect_label} video and burning captions...")

    try:
        if has_cold_open:
            import uuid as _uuid
            uid = _uuid.uuid4().hex[:8]
            temp_hook_mp4 = TEMP_DIR / f"hook_{uid}.mp4"
            temp_main_mp4 = TEMP_DIR / f"main_{uid}.mp4"
            concat_txt = TEMP_DIR / f"concat_{uid}.txt"
            main_ass_file = None

            try:
                hook_fg = filtergraph
                if subtitle_ass_path and subtitle_ass_path.exists():
                    # Shift Dialogue timestamps back by -hook_dur for temp_main_mp4
                    main_ass_file = TEMP_DIR / f"main_{uid}.ass"
                    ass_lines = subtitle_ass_path.read_text(encoding="utf-8").splitlines()
                    shifted_lines = []
                    dlg_pat = re.compile(r"^(Dialogue:\s*\d+,)(\d+:\d{2}:\d{2}\.\d{2}),(\d+:\d{2}:\d{2}\.\d{2}),(.*)$")

                    def _parse_ass_t(ts: str) -> float:
                        h, m, s = ts.split(":")
                        return int(h) * 3600 + int(m) * 60 + float(s)

                    for line in ass_lines:
                        dm = dlg_pat.match(line)
                        if dm:
                            t1 = _parse_ass_t(dm.group(2)) - hook_dur
                            t2 = _parse_ass_t(dm.group(3)) - hook_dur
                            if t2 > 0.05:
                                shifted_lines.append(f"{dm.group(1)}{format_ass_time(max(0.0, t1))},{format_ass_time(max(0.1, t2))},{dm.group(4)}")
                        else:
                            shifted_lines.append(line)
                    main_ass_file.write_text("\n".join(shifted_lines), encoding="utf-8")

                    orig_ass_esc = str(subtitle_ass_path).replace("\\", "/").replace(":", "\\:")
                    main_ass_esc = str(main_ass_file).replace("\\", "/").replace(":", "\\:")
                    main_fg = filtergraph.replace(orig_ass_esc, main_ass_esc)
                else:
                    main_fg = filtergraph

                ok_hook = _run_ffmpeg_single(float(hook_start), hook_dur, hook_fg, temp_hook_mp4, report_progress=False)
                if not ok_hook:
                    # Fallback to standard single-clip render if hook fails
                    ok_main = _run_ffmpeg_single(start_time, duration, main_fg, output_clip_path, report_progress=True)
                    if ok_main and progress_callback:
                        progress_callback(100, f"{aspect_label} clip ready!")
                    return ok_main

                ok_main = _run_ffmpeg_single(start_time, duration, main_fg, temp_main_mp4, report_progress=True)
                if not ok_main:
                    return False

                concat_txt.write_text(
                    f"file '{str(temp_hook_mp4).replace(chr(92), '/')}'\nfile '{str(temp_main_mp4).replace(chr(92), '/')}'\n",
                    encoding="utf-8"
                )
                join_res = subprocess.run(
                    [ffmpeg_bin, "-y", "-f", "concat", "-safe", "0", "-i", str(concat_txt), "-c", "copy", "-movflags", "+faststart", str(output_clip_path)],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.PIPE,
                    text=True,
                    timeout=30
                )
                if join_res.returncode != 0:
                    logger.error(f"Concat join failed: {join_res.stderr[-300:]}")
                    return False

                if progress_callback:
                    progress_callback(100, f"{aspect_label} clip ready!")
                ok_final = output_clip_path.exists() and output_clip_path.stat().st_size > 0
                if ok_final and (str(mosaic_mode or "none") != "none" or str(motion_track_label or "").strip()):
                    tmp_fx = output_clip_path.with_name(f"fx_{output_clip_path.name}")
                    if apply_face_mosaic_and_motion_track(output_clip_path, tmp_fx, mosaic_mode=mosaic_mode, mosaic_strength=mosaic_strength, motion_track_label=motion_track_label, ffmpeg_bin=ffmpeg_bin):
                        tmp_fx.replace(output_clip_path)
                return ok_final
            finally:
                for p in (temp_hook_mp4, temp_main_mp4, concat_txt, main_ass_file):
                    if p and p.exists():
                        try:
                            p.unlink()
                        except Exception:
                            pass
        else:
            ok = _run_ffmpeg_single(start_time, duration, filtergraph, output_clip_path, report_progress=True)
            if ok and (str(mosaic_mode or "none") != "none" or str(motion_track_label or "").strip()):
                tmp_fx = output_clip_path.with_name(f"fx_{output_clip_path.name}")
                if apply_face_mosaic_and_motion_track(output_clip_path, tmp_fx, mosaic_mode=mosaic_mode, mosaic_strength=mosaic_strength, motion_track_label=motion_track_label, ffmpeg_bin=ffmpeg_bin):
                    tmp_fx.replace(output_clip_path)
            if ok and progress_callback:
                progress_callback(100, f"{aspect_label} clip ready!")
            return ok

    except Exception as e:
        logger.error(f"Render process error: {e}")
        return False

# Backward-compatible alias
render_clip = render_vertical_clip
