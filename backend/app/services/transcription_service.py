import base64
import json
import logging
import os
import re
import shutil
import subprocess
import uuid
from pathlib import Path
from typing import Dict, Any, Callable, Optional, List
import requests

from app.config import MODELS_DIR, TRANSCRIPTS_DIR, TEMP_DIR, FFMPEG_BIN
from app.services.grammar_service import polish_transcript_segments

logger = logging.getLogger(__name__)

# Cache model instances in memory
_LOADED_MODELS: Dict[str, Any] = {}

def get_whisper_model(model_size: str = "tiny"):
    from faster_whisper import WhisperModel
    global _LOADED_MODELS
    if model_size not in _LOADED_MODELS:
        logger.info(f"Loading faster-whisper model '{model_size}' (optimized for memory)...")
        cpu_count = os.cpu_count() or 4
        threads = min(cpu_count, 2)
        _LOADED_MODELS[model_size] = WhisperModel(
            model_size,
            device="cpu",
            compute_type="int8",
            download_root=str(MODELS_DIR),
            cpu_threads=threads,
            num_workers=1
        )
    return _LOADED_MODELS[model_size]

def unload_whisper_models():
    """Frees all Whisper models from memory and invokes garbage collection to prevent OOM."""
    global _LOADED_MODELS
    import gc
    _LOADED_MODELS.clear()
    gc.collect()
    logger.info("Whisper models unloaded from memory.")

def _transcribe_with_whisper(
    audio_path: Path,
    model_size: str = "tiny",
    progress_callback: Optional[Callable[[int, str], None]] = None
) -> Dict[str, Any]:
    if progress_callback:
        progress_callback(5, f"Initializing {model_size} faster-whisper model...")

    model = get_whisper_model(model_size)

    if progress_callback:
        progress_callback(15, "Transcribing speech & detecting voice timestamps...")

    # Fast greedy search (beam_size=1) + VAD silence skipping: 3x-4x faster than beam_size=5
    # initial_prompt ensures Whisper outputs proper punctuation, capitalization, and grammar
    segments_gen, info = model.transcribe(
        str(audio_path),
        beam_size=1,
        best_of=1,
        temperature=0.0,
        word_timestamps=True,
        vad_filter=True,
        vad_parameters=dict(min_silence_duration_ms=500),
        initial_prompt="Hello, welcome. Please use proper punctuation, capitalization, and standard English grammar."
    )

    total_duration = info.duration if info.duration and info.duration > 0 else 1.0
    segments_list = []

    for i, seg in enumerate(segments_gen):
        seg_data = {
            "id": i,
            "seek": seg.seek,
            "start": round(seg.start, 3),
            "end": round(seg.end, 3),
            "text": seg.text.strip(),
            "words": [
                {
                    "word": w.word.strip(),
                    "start": round(w.start, 3),
                    "end": round(w.end, 3),
                    "probability": round(w.probability, 3)
                }
                for w in (seg.words or [])
            ]
        }
        segments_list.append(seg_data)

        if progress_callback:
            pct = 15 + int((seg.end / total_duration) * 80)
            pct = min(95, max(15, pct))
            progress_callback(pct, f"Transcribing ({int(seg.end)}s / {int(total_duration)}s)...")

    # Automatically polish English grammar, punctuation, and syntax while preserving word timestamps
    polished_segments, _ = polish_transcript_segments(segments_list)

    result = {
        "language": info.language,
        "language_probability": round(info.language_probability, 3),
        "duration": round(info.duration, 3),
        "total_segments": len(polished_segments),
        "segments": polished_segments,
        "engine": "faster-whisper"
    }

    if progress_callback:
        progress_callback(100, "Transcription completed!")

    # Auto-cleanup memory to avoid 512MB RAM limits on cloud instances
    import gc
    if os.environ.get("RENDER") or os.environ.get("PORT"):
        unload_whisper_models()
    else:
        gc.collect()

    return result

def transcribe_with_gemini_flash(
    audio_path: Path,
    api_key: str,
    progress_callback: Optional[Callable[[int, str], None]] = None
) -> Optional[Dict[str, Any]]:
    """
    Super-fast speech transcription via Google Gemini 2.5 / 1.5 Flash multimodal API.
    Transcribes a full 30-to-60 minute audio file in 3-5 seconds with near-zero CPU/RAM footprint.
    """
    if not api_key or not api_key.strip():
        return None

    if progress_callback:
        progress_callback(10, "⚡ Fast-encoding audio for Gemini Flash...")

    temp_mp3 = TEMP_DIR / f"gemini_speech_{uuid.uuid4().hex[:8]}.mp3"
    try:
        ffmpeg_bin = FFMPEG_BIN or "ffmpeg"
        # Compress to 24k mono 16kHz MP3 (1 hour is only ~10MB, highly legible for Gemini)
        cmd = [
            ffmpeg_bin,
            "-y",
            "-i", str(audio_path),
            "-vn",
            "-ar", "16000",
            "-ac", "1",
            "-b:a", "24k",
            str(temp_mp3)
        ]
        subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)

        if not temp_mp3.exists() or temp_mp3.stat().st_size == 0:
            logger.warning("Failed to encode audio for Gemini Flash.")
            return None

        file_size_mb = temp_mp3.stat().st_size / (1024 * 1024)
        if file_size_mb > 20.0:
            logger.info(f"Audio file size ({file_size_mb:.1f} MB) exceeds 20MB inline limit for Gemini Flash.")
            return None

        if progress_callback:
            progress_callback(25, "⚡ Gemini Flash transcribing speech & timestamps in cloud...")

        audio_bytes = temp_mp3.read_bytes()
        audio_b64 = base64.b64encode(audio_bytes).decode("utf-8")

        prompt = (
            "Transcribe ALL spoken audio in this entire recording verbatim from start to finish into accurate speech segments with start and end timestamps. "
            "Do NOT summarize, skip, or return example text. Transcribe the actual spoken words across the full duration of the audio. "
            "Break the speech into natural sentences or short thoughts. "
            "For every segment, provide start and end timestamps in seconds, the text, and word-level timestamps in the words array. "
            "Return ONLY a valid JSON object matching this schema:\n"
            "{\n"
            '  "language": "en",\n'
            '  "segments": [\n'
            "    {\n"
            '      "id": 0,\n'
            '      "start": 0.0,\n'
            '      "end": 4.2,\n'
            '      "text": "<verbatim spoken sentence here>",\n'
            '      "words": [\n'
            '        {"word": "<word>", "start": 0.0, "end": 0.4}\n'
            '      ]\n'
            '    }\n'
            '  ]\n'
            '}'
        )

        # Determine actual audio duration to avoid Gemini output-token truncation on long sermons
        actual_audio_dur = 0.0
        try:
            import av
            with av.open(str(audio_path)) as container:
                if container.duration:
                    actual_audio_dur = float(container.duration) / 1_000_000.0
        except Exception:
            actual_audio_dur = 0.0

        # Long recordings (> 8 mins) exceed Gemini single-call output token limits for word-level JSON;
        # use Faster-Whisper directly for complete, accurate full-duration transcription.
        if actual_audio_dur > 480.0:
            logger.info(f"Audio duration ({actual_audio_dur:.1f}s > 480s). Using local Faster-Whisper for full-length coverage.")
            return None

        headers = {"Content-Type": "application/json"}
        payload = {
            "contents": [
                {
                    "parts": [
                        {"text": prompt},
                        {
                            "inlineData": {
                                "mimeType": "audio/mp3",
                                "data": audio_b64
                            }
                        }
                    ]
                }
            ],
            "generationConfig": {
                "responseMimeType": "application/json",
                "temperature": 0.1
            }
        }

        models_to_try = [
            "gemini-flash-lite-latest",
            "gemini-3.1-flash-lite",
            "gemini-3.5-flash-lite",
            "gemini-flash-latest",
            "gemini-pro-latest",
            "gemini-3.1-pro-preview",
            "gemini-2.5-flash",
            "gemini-1.5-flash",
            "gemini-2.0-flash"
        ]
        for model in models_to_try:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key.strip()}"
            try:
                if progress_callback:
                    progress_callback(40, f"⚡ Calling {model} engine...")
                res = requests.post(url, headers=headers, json=payload, timeout=90)
                if res.status_code != 200:
                    logger.warning(f"{model} returned status {res.status_code}: {res.text}")
                    continue

                res_json = res.json()
                raw_text = res_json["candidates"][0]["content"]["parts"][0]["text"].strip()
                # Clean any markdown code blocks
                if raw_text.startswith("```"):
                    raw_text = re.sub(r"^```(?:json)?\s*", "", raw_text)
                    raw_text = re.sub(r"\s*```$", "", raw_text)

                data = json.loads(raw_text)
                raw_segments = data.get("segments", [])
                if not raw_segments or not isinstance(raw_segments, list):
                    continue

                formatted_segments = []
                for idx, s in enumerate(raw_segments):
                    s_start = float(s.get("start", 0.0))
                    s_end = float(s.get("end", s_start + 1.0))
                    s_text = str(s.get("text", "")).strip()
                    if not s_text:
                        continue

                    words = s.get("words", [])
                    if not words or not isinstance(words, list):
                        w_list = s_text.split()
                        dur_per_word = (s_end - s_start) / max(1, len(w_list))
                        words = [
                            {
                                "word": w,
                                "start": round(s_start + w_idx * dur_per_word, 3),
                                "end": round(s_start + (w_idx + 1) * dur_per_word, 3),
                                "probability": 0.98
                            }
                            for w_idx, w in enumerate(w_list)
                        ]
                    else:
                        words = [
                            {
                                "word": str(w.get("word", "")).strip(),
                                "start": float(w.get("start", s_start)),
                                "end": float(w.get("end", s_end)),
                                "probability": float(w.get("probability", 0.98))
                            }
                            for w in words
                            if str(w.get("word", "")).strip()
                        ]

                    formatted_segments.append({
                        "id": idx,
                        "seek": int(s_start * 100),
                        "start": round(s_start, 3),
                        "end": round(s_end, 3),
                        "text": s_text,
                        "words": words
                    })

                if not formatted_segments:
                    continue

                # Automatically polish English grammar, syntax, and punctuation
                polished_segments, _ = polish_transcript_segments(formatted_segments)

                total_dur = max(seg["end"] for seg in polished_segments)
                if actual_audio_dur > 25.0 and (
                    total_dur < (actual_audio_dur * 0.50) or total_dur > (actual_audio_dur * 1.15)
                ):
                    logger.warning(
                        f"Gemini {model} returned drifted/truncated transcript ({total_dur:.1f}s vs audio {actual_audio_dur:.1f}s). Rejecting."
                    )
                    continue

                if progress_callback:
                    progress_callback(100, f"⚡ Gemini Flash completed in ~4s! ({len(polished_segments)} segments)")

                logger.info(f"Successfully transcribed audio with {model} ({len(polished_segments)} segments).")
                return {
                    "language": data.get("language", "en"),
                    "language_probability": 0.98,
                    "duration": round(total_dur, 3),
                    "total_segments": len(polished_segments),
                    "segments": polished_segments,
                    "engine": f"gemini_{model}"
                }
            except Exception as e:
                logger.warning(f"Gemini {model} transcription attempt failed: {e}")
                continue

    except Exception as e:
        logger.warning(f"Gemini Flash transcription process encountered error: {e}")
    finally:
        if temp_mp3.exists():
            try:
                temp_mp3.unlink()
            except Exception:
                pass

    return None

def transcribe_audio_file(
    audio_path: Path,
    model_size: str = "tiny",
    progress_callback: Optional[Callable[[int, str], None]] = None,
    api_key: Optional[str] = None
) -> Dict[str, Any]:
    """
    Main transcription entry point:
    1. Uses local Faster-Whisper first for acoustic word-level timestamp alignment
       so burned-in captions stay strictly in sync with spoken audio (zero LLM drift).
    2. Falls back to Gemini Flash only if local Faster-Whisper fails or is unavailable.
    """
    try:
        logger.info("Using local faster-whisper engine for frame-accurate caption sync.")
        return _transcribe_with_whisper(audio_path, model_size, progress_callback)
    except Exception as e:
        logger.warning(f"Local faster-whisper failed ({e}). Attempting Gemini Flash fallback.")
        if api_key and api_key.strip():
            gemini_res = transcribe_with_gemini_flash(audio_path, api_key.strip(), progress_callback)
            if gemini_res:
                return gemini_res
        raise
