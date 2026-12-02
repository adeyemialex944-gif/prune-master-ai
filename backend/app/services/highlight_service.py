import json
import logging
import re
from pathlib import Path
from typing import List, Dict, Any, Optional
import requests

logger = logging.getLogger(__name__)

# High-impact sermon, podcast, and teaching keywords
SERMON_KEYWORDS = {
    # Inspiration & Faith
    "faith", "believe", "power", "truth", "transform", "change", "listen", "remember",
    "secret", "key", "purpose", "destiny", "greatness", "breakthrough", "freedom",
    "victory", "overcome", "strength", "courage", "wisdom", "promise", "glory",
    # Spiritual & Biblical
    "god", "jesus", "christ", "lord", "holy", "spirit", "prayer", "pray", "amen",
    "hallelujah", "scripture", "bible", "chapter", "verse", "testimony", "prophetic",
    "anointing", "revival", "deliverance", "salvation", "miracle", "worship", "praise",
    "covenant", "kingdom", "blessing", "calling", "father", "son", "gospel", "eternity",
    "grace", "love", "heart", "soul", "peace", "hope", "light", "word", "church", "believer"
}

PODCAST_KEYWORDS = {
    # Engagement, hooks, debate & insights
    "mistake", "secret", "lesson", "realize", "actually", "truth", "problem", "solution",
    "story", "funny", "crazy", "unbelievable", "interview", "advice", "career", "money",
    "success", "failure", "habits", "psychology", "mindset", "perspective", "hack",
    "strategy", "rules", "never", "always", "why", "how", "what", "question", "answer",
    "insight", "business", "growth", "moment", "difference", "experience", "listen"
}

HOOK_STARTERS = (
    "if you", "the reason", "the biggest", "most people", "i want you", "listen to",
    "here is", "here's", "do not", "don't", "never", "always", "every time",
    "when you", "scripture says", "the bible says", "god said", "in the book",
    "let me tell", "the secret", "why do", "how do", "what if", "write this down",
    "let this sink in", "remember this", "take note", "the key is"
)

CLIMAX_MARKERS = (
    "write this down", "listen to me", "take notes", "the secret is", "the key is",
    "the problem is", "the solution is", "let this sink in", "here is the truth",
    "this is why", "remember this", "the bible says", "scripture declares",
    "in the book of", "in chapter", "in verse", "god is saying", "the lord told",
    "breakthrough", "miracle", "anointing", "never forget", "pay attention",
    "the most important", "number one", "first of all", "in conclusion", "finally",
    "this changed my life", "i dare you", "the turning point"
)

# High-virality, shareable statement & quotable soundbite markers
VIRAL_STATEMENT_MARKERS = (
    "hear me", "listen carefully", "don't ever", "never let", "stop doing", "the truth is",
    "nobody talks about", "most people don't", "everyone needs", "you cannot", "if you want",
    "the moment you", "god is not", "the devil", "your destiny", "your future",
    "i prophesy", "i declare", "i decree", "somebody here", "let me show you",
    "the reason why", "this is the problem", "wake up", "pay attention to", "watch this"
)

def format_time_label(seconds: float) -> str:
    """
    Formats seconds into clean timeline format: MM:SS or H:MM:SS
    """
    hrs = int(seconds // 3600)
    mins = int((seconds % 3600) // 60)
    secs = int(seconds % 60)
    if hrs > 0:
        return f"{hrs}:{mins:02d}:{secs:02d}"
    return f"{mins:02d}:{secs:02d}"

# Backwards compatible alias
POWER_KEYWORDS = SERMON_KEYWORDS

WEAK_OPENERS = (
    "so ", "and ", "um ", "uh ", "okay ", "well ", "now ", "thank you",
    "hallelujah", "amen", "praise the lord", "turn your", "let's go", "let us"
)

def snap_to_hook_start(
    cand: Dict[str, Any],
    segments: List[Dict[str, Any]],
    min_duration: float = 15.0
) -> Dict[str, Any]:
    """
    Hook-First Trimming Engine:
    Ensures every short opens on an immediate scroll-stopping hook rather than
    slow filler words ('so', 'and then', 'uh', greetings). Snaps start_time forward
    to the strongest opening sentence within the first 8s while preserving min_duration.
    """
    c_start = float(cand.get("start_time", 0.0))
    c_end = float(cand.get("end_time", c_start + 15.0))
    inside = [s for s in segments if float(s.get("end", 0)) > c_start and float(s.get("start", 0)) < c_end]

    if len(inside) >= 2:
        first_text = str(inside[0].get("text", "")).strip().lower()
        is_weak_start = any(first_text.startswith(w) for w in WEAK_OPENERS) or len(first_text.split()) <= 3

        if is_weak_start:
            for seg in inside[1:4]:
                seg_start = float(seg.get("start", c_start))
                if (seg_start - c_start) > 8.5 or (c_end - seg_start) < min_duration:
                    break
                seg_txt = str(seg.get("text", "")).strip()
                seg_lower = seg_txt.lower()
                strong = (
                    any(seg_lower.startswith(h) for h in HOOK_STARTERS)
                    or "?" in seg_txt
                    or "!" in seg_txt
                    or any(m in seg_lower for m in CLIMAX_MARKERS)
                    or (len(seg_txt.split()) >= 5 and not any(seg_lower.startswith(w) for w in WEAK_OPENERS))
                )
                if strong:
                    c_start = seg_start
                    cand["start_time"] = round(c_start, 2)
                    cand["duration"] = round(c_end - c_start, 2)
                    break

    # Populate exact spoken text from segments if missing or brief
    matched_segs = [s for s in segments if float(s.get("end", 0)) > c_start and float(s.get("start", 0)) < c_end]
    if matched_segs:
        exact_text = " ".join(str(s.get("text", "")).strip() for s in matched_segs).strip()
        if exact_text and len(exact_text) > len(str(cand.get("text", ""))):
            cand["text"] = exact_text
        if not cand.get("hook"):
            first_hook = clean_title_from_text(str(matched_segs[0].get("text", "")))
            cand["hook"] = first_hook

    if cand.get("hook") and "Hook:" not in str(cand.get("reason", "")):
        cand["reason"] = f"🎣 Hook: \"{cand['hook']}\" • {cand.get('reason', '')}".strip(" •")

    return cand


def clean_title_from_text(text: str) -> str:
    """
    Extracts a punchy 3-7 word title from a segment of text.
    """
    cleaned = re.sub(r'[\r\n]+', ' ', text).strip()
    sentences = re.split(r'[.!?]+', cleaned)
    first_sentence = sentences[0].strip() if sentences else cleaned

    words = first_sentence.split()
    if len(words) <= 7:
        title = " ".join(words)
    else:
        title = " ".join(words[:6]) + "..."
    return title.title() if title else "Key Teaching Highlight"

def detect_highlights_rule_based(
    transcript: Dict[str, Any],
    min_duration: float = 8.0,
    max_duration: float = 60.0,
    target_count: int = 5,
    lab_mode: str = "sermon",
    timeline_strategy: str = "timeline_balanced"
) -> List[Dict[str, Any]]:
    """
    Timeline-Aware Highlight Extractor for long videos (e.g. 30min, 1 hour, 2 hours).
    Analyzes speech cadence, keyword density, sentence boundaries, and emotional climax markers.
    When timeline_strategy="timeline_balanced", partitions the full 2-hour timeline into sectors
    to ensure key moments are captured from the beginning, middle, climax, and ending.
    """
    segments = transcript.get("segments", [])
    if not segments:
        return []

    active_keywords = PODCAST_KEYWORDS if lab_mode == "podcast" else SERMON_KEYWORDS
    total_duration = transcript.get("duration", 0.0)
    candidates = []

    # Build sliding windows of consecutive segments
    n = len(segments)
    for i in range(n):
        accumulated_text = []
        start_time = segments[i]["start"]

        for j in range(i, n):
            seg = segments[j]
            accumulated_text.append(seg["text"])
            end_time = seg["end"]
            duration = end_time - start_time

            if duration < min_duration:
                continue
            if duration > max_duration:
                break

            full_text = " ".join(accumulated_text).strip()
            words_list = re.findall(r'\b[a-zA-Z]+\b', full_text.lower())
            word_count = len(words_list)
            if word_count == 0:
                continue

            # 1. Speech Cadence Score (words per second)
            wps = word_count / duration if duration > 0 else 0
            cadence_score = max(0, 100 - abs(wps - 2.6) * 35)

            # 2. Power Keyword Density Score
            power_matches = [w for w in words_list if w in active_keywords]
            keyword_density = len(power_matches) / word_count
            keyword_score = min(100, keyword_density * 450)

            # 3. Complete Thought / Punctuation Boundary Bonus
            starts_clean = full_text[0].isupper() if full_text else False
            ends_clean = full_text[-1] in ".!?" if full_text else False
            boundary_bonus = 25 if (starts_clean and ends_clean) else 5

            # 4. Opening Hook Bonus
            text_lower = full_text.lower()
            has_hook = any(text_lower.startswith(h) for h in HOOK_STARTERS)
            hook_bonus = 15 if has_hook else 0

            # 5. Climax / Revelation Peak Marker Bonus
            has_climax = any(m in text_lower for m in CLIMAX_MARKERS)
            climax_bonus = 18 if has_climax else 0

            # 6. Question-Answer Dynamic Bonus
            has_question = "?" in full_text
            question_bonus = 10 if has_question else 0

            # 7. Viral Statement / Quotable Soundbite Bonus
            viral_hits = sum(1 for v in VIRAL_STATEMENT_MARKERS if v in text_lower)
            viral_statement_bonus = min(22, viral_hits * 11)

            # Total Composite Score
            final_score = int(
                (cadence_score * 0.25) +
                (keyword_score * 0.35) +
                (boundary_bonus * 0.5) +
                hook_bonus +
                climax_bonus +
                question_bonus +
                viral_statement_bonus
            )
            final_score = min(99, max(55, final_score))

            reason_tags = []
            if viral_hits > 0:
                reason_tags.append("🔥 Viral statement & quotable soundbite")
            if has_hook:
                reason_tags.append("High-retention opening hook")
            if has_climax:
                reason_tags.append("Key revelation & conviction marker")
            if has_question:
                reason_tags.append("Engaging Q&A delivery")
            if len(power_matches) > 0:
                lab_tag = "Sermon themes" if lab_mode == "sermon" else "Podcast insights"
                reason_tags.append(f"{lab_tag} ({', '.join(set(power_matches[:3]))})")
            if starts_clean and ends_clean:
                reason_tags.append("Complete thought delivery")
            if 2.0 <= wps <= 3.5:
                reason_tags.append("Optimal shorts pacing")

            reason = " • ".join(reason_tags) if reason_tags else "High speech density and clear pacing"

            candidates.append({
                "id": f"hl_{i}_{j}",
                "title": clean_title_from_text(full_text),
                "start_time": round(start_time, 2),
                "end_time": round(end_time, 2),
                "duration": round(duration, 2),
                "score": final_score,
                "reason": reason,
                "text": full_text,
                "method": "rule_based"
            })

    # Sort all candidates by score descending
    candidates.sort(key=lambda x: x["score"], reverse=True)

    # TIMELINE PARTITIONING FOR LONG VIDEOS (e.g. 30min, 1hr, 2hr sermons/podcasts):
    # Ensures the K shorts are intelligently distributed across the full narrative journey:
    # (Beginning Hook -> Core Teachings -> Mid Climax -> Breakthrough -> Concluding Call)
    if timeline_strategy == "timeline_balanced" and total_duration > 180.0 and target_count > 1:
        sector_duration = total_duration / target_count
        selected = []

        for s in range(target_count):
            sec_start = s * sector_duration
            sec_end = (s + 1) * sector_duration

            # Find candidates whose center falls in this sector
            sector_candidates = [
                c for c in candidates
                if sec_start <= ((c["start_time"] + c["end_time"]) / 2) < sec_end
            ]
            sector_candidates.sort(key=lambda x: x["score"], reverse=True)

            chosen = None
            for cand in sector_candidates:
                # Check overlap against already chosen clips
                overlap = False
                for existing in selected:
                    inter_start = max(cand["start_time"], existing["start_time"])
                    inter_end = min(cand["end_time"], existing["end_time"])
                    if inter_end > inter_start: # STRICT ZERO SCENE REPETITION
                        overlap = True
                        break
                if not overlap:
                    chosen = cand
                    break

            if chosen:
                time_lbl = format_time_label(chosen["start_time"])
                part_num = s + 1
                if s == 0:
                    phase = "Opening Hook"
                elif s == target_count - 1:
                    phase = "Closing Takeaway"
                elif s == target_count // 2:
                    phase = "Climax Breakthrough"
                else:
                    phase = f"Key Insight #{part_num}"

                clean_t = chosen["title"].replace("...", "")
                chosen["title"] = f"[Part {part_num} • {time_lbl}] {clean_t}"
                chosen["timeline_phase"] = phase
                chosen["reason"] = f"{phase} at {time_lbl} • {chosen['reason']}"
                selected.append(chosen)

        # If any sector lacked candidates (e.g. silence or musical intro), fill from remaining global pool
        if len(selected) < target_count:
            for cand in candidates:
                if len(selected) >= target_count:
                    break
                overlap = False
                for existing in selected:
                    inter_start = max(cand["start_time"], existing["start_time"])
                    inter_end = min(cand["end_time"], existing["end_time"])
                    if inter_end > inter_start: # STRICT ZERO SCENE REPETITION
                        overlap = True
                        break
                if not overlap:
                    time_lbl = format_time_label(cand["start_time"])
                    cand["title"] = f"[Key Place • {time_lbl}] {cand['title'].replace('...', '')}"
                    selected.append(cand)

        # Sort chronologically so clips flow in natural order
        selected.sort(key=lambda x: x["start_time"])
        return selected

    # Standard deduplication for short videos or pure peak mode:
    selected = []
    for cand in candidates:
        overlap = False
        for s in selected:
            inter_start = max(cand["start_time"], s["start_time"])
            inter_end = min(cand["end_time"], s["end_time"])
            if inter_end > inter_start: # STRICT ZERO SCENE REPETITION
                overlap = True
                break
        if not overlap:
            time_lbl = format_time_label(cand["start_time"])
            cand["title"] = f"[{time_lbl}] {cand['title'].replace('...', '')}"
            selected.append(cand)
            if len(selected) >= target_count:
                break

    if not selected and candidates:
        selected = candidates[:target_count]

    return selected

def detect_highlights_gemini(
    transcript: Dict[str, Any],
    api_key: str,
    target_count: int = 4,
    preferred_model: str = "gemini-2.5-pro",
    min_duration: float = 15.0,
    max_duration: float = 60.0,
    lab_mode: str = "sermon",
    timeline_strategy: str = "timeline_balanced"
) -> Optional[List[Dict[str, Any]]]:
    """
    Calls Google Gemini Pro API (e.g. gemini-2.5-pro, gemini-1.5-pro, gemini-2.5-flash, gemini-2.0-flash)
    to identify high-retention viral moments, hooks, and teaching climaxes.
    Supports customizable durations from 15s shorts up to 2m 30s / 3m long-reels and sermons.
    Falls back gracefully across top models or to the timeline-balanced rule engine if needed.
    """
    if not api_key or not api_key.strip():
        return None

    segments = transcript.get("segments", [])
    if not segments:
        return None

    # Format transcript with timestamps for prompt
    transcript_text = "\n".join([
        f"[{seg['start']}s - {seg['end']}s]: {seg['text']}"
        for seg in segments
    ])

    min_desc = f"{int(min_duration)}s" if min_duration < 60 else f"{round(min_duration/60, 1)}m ({int(min_duration)}s)"
    max_desc = f"{int(max_duration)}s" if max_duration < 60 else f"{round(max_duration/60, 1)}m ({int(max_duration)}s)"

    prompt = f"""You are a master social media producer and video editor specializing in virality, audience retention, and clip curation for TikTok, YouTube Shorts, and Instagram Reels.
Analyze this timestamped speech transcript and identify exactly {target_count} magnetic, viral-worthy clips.

CRITICAL DURATION CONSTRAINTS:
- Minimum Clip Duration: {int(min_duration)} seconds ({min_desc})
- Maximum Clip Duration: {int(max_duration)} seconds ({max_desc})
- Every clip duration (end_time - start_time) MUST be between {int(min_duration)} and {int(max_duration)} seconds.
- For longer limits (e.g. 2 min - 2.5 min / 120s - 150s), curate a complete, unbroken narrative arc or deep revelation that fills the target length naturally without padding.

CONTENT & VIRALITY GUIDELINES:
1. HUNT FOR VIRAL STATEMENT SECTIONS: Prioritize the most explosive, quotable, shareable, repost-worthy statement sections anywhere in the video (bold declarations, hard truths, prophetic convictions, emotional climaxes, "mic-drop" moments, and life-changing insights that make viewers comment and share on TikTok/Reels/Shorts). Skip boring announcements, greetings, or filler.
2. STRICT ZERO SCENE REPETITION: Every short MUST be 100% unique footage and speech. NO TWO CLIPS MAY OVERLAP OR REPEAT THE SAME SCENE, SENTENCE, OR TIMESTAMPS. If Clip 1 covers [0.0s - 150.0s], Clip 2 MUST be completely outside that range (e.g. [151.0s - 300.0s]).
3. Strong Opening Hook (MANDATORY): EVERY SINGLE CLIP MUST begin on an irresistible 3-to-5 second scroll-stopping hook (a provocative question, bold prophetic declaration, shocking truth, or emotional climax) that immediately grabs the audience. NEVER start a clip on filler words like "So", "And", "Um", or greetings.
4. Complete Thought & Sentence Boundaries: Start cleanly at the beginning of the hook sentence and conclude on a clear resolution, punchline, or conviction. NEVER cut mid-sentence.
5. Virality Score (75-99): Reflect hook intensity, shareability, emotional payoff, and watch-time retention.
6. Catchy Title & Hook: 3 to 7 words with high click-through appeal.

Transcript:
{transcript_text}

Return strictly a valid JSON array:
[
  {{
    "title": "Punchy Viral Title Here",
    "hook": "The exact 4-8 word attention-grabbing opening hook",
    "start_time": 0.0,
    "end_time": {round(max_duration, 1)},
    "score": 96,
    "reason": "Why this opening hook grabs immediate retention and delivers a complete message",
    "text": "Brief 1-sentence summary"
  }}
]
"""

    headers = {"Content-Type": "application/json"}
    payload = {
        "contents": [
            {"parts": [{"text": prompt}]}
        ],
        "generationConfig": {
            "responseMimeType": "application/json",
            "temperature": 0.35,
            "maxOutputTokens": 8192
        }
    }

    # Model priority: preferred model -> modern Gemini Flash / Flash-Lite / Pro models -> legacy models
    models_to_try = [
        preferred_model if preferred_model else "gemini-flash-lite-latest",
        "gemini-flash-lite-latest",
        "gemini-3.1-flash-lite",
        "gemini-3.5-flash-lite",
        "gemini-flash-latest",
        "gemini-pro-latest",
        "gemini-3.1-pro-preview",
        "gemini-2.5-flash",
        "gemini-2.5-pro",
        "gemini-1.5-flash",
        "gemini-2.0-flash"
    ]
    seen = set()
    ordered_models = [m for m in models_to_try if not (m in seen or seen.add(m))]

    for model_name in ordered_models:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key.strip()}"
        try:
            response = requests.post(url, headers=headers, json=payload, timeout=90)
            if response.status_code != 200:
                logger.warning(f"Gemini model {model_name} returned status {response.status_code}: {response.text}")
                continue

            result_data = response.json()
            candidates_raw = result_data["candidates"][0]["content"]["parts"][0]["text"]
            parsed = json.loads(candidates_raw)

            if not isinstance(parsed, list):
                continue

            formatted = []
            for i, item in enumerate(parsed):
                start = float(item.get("start_time", 0.0))
                end = float(item.get("end_time", start + 15.0))
                cand = {
                    "id": f"gemini_pro_{i}",
                    "title": item.get("title", f"Highlight {i+1}"),
                    "hook": item.get("hook", ""),
                    "start_time": round(start, 2),
                    "end_time": round(end, 2),
                    "duration": round(end - start, 2),
                    "score": int(item.get("score", 95)),
                    "reason": item.get("reason", f"Curated by Gemini ({model_name}) for peak viral retention"),
                    "text": item.get("text", ""),
                    "method": f"gemini_{model_name}"
                }
                formatted.append(snap_to_hook_start(cand, segments, min_duration=min_duration))
            return formatted

        except Exception as e:
            logger.warning(f"Gemini API attempt with {model_name} failed: {e}")
            continue

    return None


def enforce_zero_scene_repetition(candidates: List[Dict[str, Any]], target_count: int = 10, min_gap_seconds: float = 0.5) -> List[Dict[str, Any]]:
    """
    CRITICAL NON-REPETITION ENGINE:
    Enforces 100% unique scenes across all generated shorts.
    Guarantees that no two clips share ANY overlapping video frames, audio, or speech.
    """
    if not candidates:
        return []

    # Sort by score descending to prioritize the highest quality hooks
    sorted_pool = sorted(candidates, key=lambda x: x.get("score", 90), reverse=True)
    non_repeating: List[Dict[str, Any]] = []

    for cand in sorted_pool:
        c_start = float(cand["start_time"])
        c_end = float(cand["end_time"])

        # Check if this candidate overlaps ANY existing selected clip
        is_repeated = False
        for chosen in non_repeating:
            ch_start = float(chosen["start_time"])
            ch_end = float(chosen["end_time"])

            # Overlap check with optional safety gap
            if max(c_start, ch_start) < min(c_end, ch_end) + min_gap_seconds:
                is_repeated = True
                break

        if not is_repeated:
            non_repeating.append(cand)
            if len(non_repeating) >= target_count:
                break

    # Re-sort chronologically for smooth timeline delivery
    non_repeating.sort(key=lambda x: float(x["start_time"]))
    return non_repeating

def extract_video_highlights(
    transcript: Dict[str, Any],
    api_key: Optional[str] = None,
    min_duration: float = 8.0,
    max_duration: float = 60.0,
    target_count: int = 5,
    lab_mode: str = "sermon",
    timeline_strategy: str = "timeline_balanced",
    preferred_model: str = "gemini-2.5-pro"
) -> List[Dict[str, Any]]:
    """
    Main entry point: tries Gemini AI if key is present; always falls back
    to the rule-based engine if absent or upon error.
    """
    if api_key:
        ai_highlights = detect_highlights_gemini(
            transcript,
            api_key,
            target_count=target_count,
            preferred_model=preferred_model,
            min_duration=min_duration,
            max_duration=max_duration,
            lab_mode=lab_mode,
            timeline_strategy=timeline_strategy
        )
        if ai_highlights and len(ai_highlights) > 0:
            # Enforce STRICT ZERO SCENE REPETITION on AI outputs
            clean_ai = enforce_zero_scene_repetition(ai_highlights, target_count=target_count)
            if len(clean_ai) >= target_count:
                return clean_ai
            # If AI returned overlapping clips, supplement with unique rule-based clips to hit target_count
            rule_clips = detect_highlights_rule_based(
                transcript,
                min_duration=min_duration,
                max_duration=max_duration,
                target_count=target_count,
                lab_mode=lab_mode,
                timeline_strategy=timeline_strategy
            )
            for r in rule_clips:
                if len(clean_ai) >= target_count:
                    break
                overlap = False
                for ex in clean_ai:
                    if max(r["start_time"], ex["start_time"]) < min(r["end_time"], ex["end_time"]):
                        overlap = True
                        break
                if not overlap:
                    clean_ai.append(snap_to_hook_start(r, transcript.get("segments", []), min_duration=min_duration))
            clean_ai.sort(key=lambda x: x["start_time"])
            return clean_ai

    rule_only = detect_highlights_rule_based(
        transcript,
        min_duration=min_duration,
        max_duration=max_duration,
        target_count=target_count,
        lab_mode=lab_mode,
        timeline_strategy=timeline_strategy
    )
    segs = transcript.get("segments", [])
    return [snap_to_hook_start(r, segs, min_duration=min_duration) for r in rule_only]


def find_best_internal_hook(
    transcript: Dict[str, Any],
    clip_start: float,
    clip_end: float,
    min_hook_dur: float = 2.5,
    max_hook_dur: float = 5.5
) -> Optional[Dict[str, Any]]:
    """
    Cold-Open Hook Finder:
    Scans inside [clip_start + 5.0, clip_end] for the single most explosive,
    attention-grabbing 2.5s-5.5s viral statement to place at the very start (0:00)
    of the rendered short as a teaser hook before the full clip plays.
    """
    clip_dur = clip_end - clip_start
    if clip_dur < 12.0 or not transcript:
        return None

    segments = transcript.get("segments", [])
    if not segments:
        return None

    # Only look at segments starting at least 4.5s after clip_start so we don't repeat the opener
    candidate_segs = [
        s for s in segments
        if float(s.get("start", 0.0)) >= (clip_start + 4.5)
        and float(s.get("end", 0.0)) <= clip_end
    ]
    if not candidate_segs:
        return None

    best_hook = None
    best_score = -1.0

    for i in range(len(candidate_segs)):
        h_start = float(candidate_segs[i]["start"])
        texts = []
        for j in range(i, len(candidate_segs)):
            h_end = float(candidate_segs[j]["end"])
            dur = h_end - h_start
            texts.append(str(candidate_segs[j].get("text", "")).strip())
            if dur < min_hook_dur:
                continue
            if dur > max_hook_dur:
                break

            combined = " ".join(texts).strip()
            lower = combined.lower()
            words = re.findall(r'\b[a-zA-Z]+\b', lower)
            if len(words) < 4:
                continue

            # Score viral hook impact
            score = 0.0
            if any(lower.startswith(h) for h in HOOK_STARTERS):
                score += 20.0
            if any(v in lower for v in VIRAL_STATEMENT_MARKERS):
                score += 28.0
            if any(m in lower for m in CLIMAX_MARKERS):
                score += 22.0
            if "?" in combined or "!" in combined:
                score += 14.0
            kw_hits = sum(1 for w in words if w in SERMON_KEYWORDS or w in PODCAST_KEYWORDS)
            score += min(25.0, kw_hits * 6.0)
            # Prefer clean sentence boundaries
            if combined and combined[0].isupper():
                score += 6.0
            if combined and combined[-1] in ".!?":
                score += 8.0

            if score > best_score:
                best_score = score
                best_hook = {
                    "hook_start": round(h_start, 2),
                    "hook_end": round(h_end, 2),
                    "hook_duration": round(dur, 2),
                    "hook_text": combined,
                    "score": round(score, 1)
                }

    # Only prepend if the internal moment has meaningful viral/keyword energy
    if best_hook and best_score >= 10.0:
        return best_hook
    return None


def extract_video_sections(
    transcript: Dict[str, Any],
    api_key: Optional[str] = None,
    preferred_model: str = "gemini-flash-lite-latest"
) -> List[Dict[str, Any]]:
    """
    Topical Section / Chapter Splitter:
    Separates a full sermon or teaching video into distinct, sequential topical sections
    (e.g., 'What Is Money', '5 Ways to Make Money', '5 Ways to Keep Money', 'How Money Grows').
    Users can then cut whole sections as standalone 16:9/9:16 videos OR mine N reels from any section.
    """
    segments = transcript.get("segments", [])
    if not segments:
        return []

    total_dur = float(transcript.get("duration") or segments[-1].get("end", 0.0) or 0.0)

    if api_key and api_key.strip():
        # Sample/condense transcript into ~30-second blocks if very long so it fits cleanly in prompt
        lines = []
        bucket_text = []
        bucket_start = float(segments[0].get("start", 0.0))
        for seg in segments:
            s_start = float(seg.get("start", 0.0))
            s_end = float(seg.get("end", s_start))
            bucket_text.append(str(seg.get("text", "")).strip())
            if (s_end - bucket_start) >= 20.0 or seg is segments[-1]:
                lines.append(f"[{round(bucket_start, 1)}s - {round(s_end, 1)}s]: {' '.join(bucket_text)}")
                bucket_text = []
                bucket_start = s_end
        condensed = "\n".join(lines)

        prompt = f"""You are an expert sermon & educational video producer.
Analyze this timestamped transcript (total duration: {round(total_dur, 1)}s) and separate the video into its distinct, sequential TOPICAL SECTIONS / CHAPTERS (typically 3 to 10 sections depending on how many distinct points or sub-topics the speaker teaches — e.g., "What Is Money", "5 Ways to Make Money", "5 Ways to Keep Money", "How Your Money Can Grow").

RULES:
1. Cover the main teachings sequentially from start to finish with NO overlaps.
2. Each section should represent one complete point, sub-topic, or teaching block (minimum ~30s each).
3. Give each section a clear, descriptive chapter title (3-8 words) and a 1-sentence topic summary.

Transcript:
{condensed}

Return strictly a valid JSON array:
[
  {{
    "title": "Clear Topical Section Title",
    "topic_summary": "1-sentence summary of what is taught in this section",
    "start_time": 0.0,
    "end_time": 180.0
  }}
]"""

        headers = {"Content-Type": "application/json"}
        payload = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {
                "responseMimeType": "application/json",
                "temperature": 0.25,
                "maxOutputTokens": 4096
            }
        }
        models_to_try = [
            preferred_model or "gemini-flash-lite-latest",
            "gemini-flash-lite-latest",
            "gemini-2.5-flash",
            "gemini-flash-latest"
        ]
        seen = set()
        for model_name in [m for m in models_to_try if not (m in seen or seen.add(m))]:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key.strip()}"
            try:
                res = requests.post(url, headers=headers, json=payload, timeout=60)
                if res.status_code != 200:
                    continue
                raw_txt = res.json()["candidates"][0]["content"]["parts"][0]["text"]
                parsed = json.loads(raw_txt)
                if isinstance(parsed, list) and len(parsed) > 0:
                    sections = []
                    for idx, item in enumerate(parsed):
                        st = max(0.0, float(item.get("start_time", 0.0)))
                        en = min(total_dur, float(item.get("end_time", st + 60.0))) if total_dur > 0 else float(item.get("end_time", st + 60.0))
                        if en <= st + 5.0:
                            continue
                        matched = [s for s in segments if float(s.get("end", 0)) > st and float(s.get("start", 0)) < en]
                        full_txt = " ".join(str(s.get("text", "")).strip() for s in matched[:12]).strip()
                        sections.append({
                            "id": f"sec_{idx}",
                            "title": f"[{format_time_label(st)}] {item.get('title', f'Section {idx + 1}')}",
                            "start_time": round(st, 2),
                            "end_time": round(en, 2),
                            "duration": round(en - st, 2),
                            "score": 95,
                            "reason": item.get("topic_summary", "Topical teaching section"),
                            "text": full_txt or item.get("topic_summary", ""),
                            "method": f"sections_{model_name}"
                        })
                    if sections:
                        sections.sort(key=lambda x: x["start_time"])
                        return sections
            except Exception as e:
                logger.warning(f"Section extraction failed with {model_name}: {e}")
                continue

    # Rule-based fallback: partition into 3-6 minute cohesive sections at sentence boundaries
    target_secs = max(2, min(8, int(round(total_dur / 240.0)) or 3))
    approx_len = max(45.0, total_dur / target_secs)
    sections = []
    cur_start = float(segments[0].get("start", 0.0))
    cur_segs = []

    for seg in segments:
        cur_segs.append(seg)
        cur_end = float(seg.get("end", cur_start))
        txt = str(seg.get("text", "")).strip()
        is_end_sentence = txt.endswith((".", "!", "?"))
        if ((cur_end - cur_start) >= approx_len and is_end_sentence) or (seg is segments[-1]):
            combined = " ".join(str(s.get("text", "")).strip() for s in cur_segs[:10]).strip()
            title_txt = clean_title_from_text(combined)
            sections.append({
                "id": f"sec_{len(sections)}",
                "title": f"[{format_time_label(cur_start)}] Part {len(sections) + 1}: {title_txt}",
                "start_time": round(cur_start, 2),
                "end_time": round(cur_end, 2),
                "duration": round(cur_end - cur_start, 2),
                "score": 90,
                "reason": f"Section {len(sections) + 1} ({format_time_label(cur_start)} - {format_time_label(cur_end)})",
                "text": combined,
                "method": "sections_rule_based"
            })
            cur_start = cur_end
            cur_segs = []

    return sections


def extract_long_highlight_block(
    transcript: Dict[str, Any],
    target_minutes: int = 10,
    api_key: Optional[str] = None,
    preferred_model: str = "gemini-flash-lite-latest"
) -> Optional[Dict[str, Any]]:
    """
    Long-Form Sermon Highlight Extractor (10m, 15m, 20m):
    Finds the single best continuous teaching block of ~target_minutes duration
    from a full sermon transcript, snapping cleanly to sentence boundaries.
    """
    segments = transcript.get("segments", [])
    if not segments:
        return None

    total_dur = float(transcript.get("duration") or segments[-1].get("end", 0.0) or 0.0)
    target_sec = float(target_minutes) * 60.0

    # If the entire video is shorter than or close to target_sec, return the full main speech block
    if total_dur <= target_sec * 1.05:
        s_t = float(segments[0].get("start", 0.0))
        e_t = float(segments[-1].get("end", total_dur))
        combined = " ".join(str(s.get("text", "")).strip() for s in segments[:12]).strip()
        return {
            "id": f"long_{target_minutes}m",
            "title": f"[{target_minutes}m Highlight] {clean_title_from_text(combined)}",
            "start_time": round(s_t, 2),
            "end_time": round(e_t, 2),
            "duration": round(e_t - s_t, 2),
            "score": 96,
            "reason": f"Best {target_minutes}-minute continuous sermon highlight",
            "text": combined,
            "method": "long_highlight_full"
        }

    # Try Gemini AI to pinpoint the most impactful continuous N-minute teaching block
    if api_key and api_key.strip():
        lines = []
        bucket_text = []
        bucket_start = float(segments[0].get("start", 0.0))
        for seg in segments:
            s_end = float(seg.get("end", bucket_start))
            bucket_text.append(str(seg.get("text", "")).strip())
            if (s_end - bucket_start) >= 30.0 or seg is segments[-1]:
                lines.append(f"[{round(bucket_start, 1)}s - {round(s_end, 1)}s]: {' '.join(bucket_text)}")
                bucket_text = []
                bucket_start = s_end
        condensed = "\n".join(lines)

        min_s = round(target_sec * 0.90, 1)
        max_s = round(target_sec * 1.10, 1)
        prompt = f"""You are a master sermon video editor.
From this timestamped sermon transcript (total duration: {round(total_dur, 1)}s), select the SINGLE BEST continuous {target_minutes}-minute teaching block ({min_s}s to {max_s}s long) that delivers the strongest revelation, highest engagement, and a complete message from start to finish.

Return strictly a valid JSON object:
{{
  "title": "Compelling {target_minutes}-Minute Sermon Title (4-8 words)",
  "start_time": 0.0,
  "end_time": {target_sec},
  "reason": "Why this {target_minutes}-minute block is the best part of the sermon"
}}

Transcript:
{condensed}"""

        headers = {"Content-Type": "application/json"}
        payload = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"responseMimeType": "application/json", "temperature": 0.25}
        }
        for model_name in [preferred_model or "gemini-flash-lite-latest", "gemini-flash-lite-latest", "gemini-2.5-flash"]:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key.strip()}"
            try:
                res = requests.post(url, headers=headers, json=payload, timeout=45)
                if res.status_code != 200:
                    continue
                item = json.loads(res.json()["candidates"][0]["content"]["parts"][0]["text"])
                if isinstance(item, list) and item:
                    item = item[0]
                if isinstance(item, dict):
                    st = max(0.0, float(item.get("start_time", 0.0)))
                    en = min(total_dur, float(item.get("end_time", st + target_sec)))
                    if (en - st) >= target_sec * 0.65:
                        matched = [s for s in segments if float(s.get("end", 0)) > st and float(s.get("start", 0)) < en]
                        if matched:
                            st = float(matched[0].get("start", st))
                            en = float(matched[-1].get("end", en))
                        txt = " ".join(str(s.get("text", "")).strip() for s in matched[:12]).strip()
                        return {
                            "id": f"long_{target_minutes}m",
                            "title": f"[{target_minutes}m Highlight] {item.get('title', 'Best Sermon Section')}",
                            "start_time": round(st, 2),
                            "end_time": round(en, 2),
                            "duration": round(en - st, 2),
                            "score": 97,
                            "reason": item.get("reason", f"Best {target_minutes}-minute teaching highlight"),
                            "text": txt,
                            "method": f"long_highlight_{model_name}"
                        }
            except Exception as e:
                logger.warning(f"Long highlight Gemini error ({model_name}): {e}")
                continue

    # Rule-based sliding window over segments for best ~target_sec block
    best_score = -1.0
    best_block = None
    n = len(segments)
    for i in range(n):
        st = float(segments[i].get("start", 0.0))
        if total_dur - st < target_sec * 0.70 and i > 0:
            break
        block_texts = []
        end_idx = i
        for j in range(i, n):
            block_texts.append(str(segments[j].get("text", "")).strip())
            en = float(segments[j].get("end", st))
            end_idx = j
            if (en - st) >= target_sec:
                break
        combined = " ".join(block_texts)
        lower = combined.lower()
        words = re.findall(r'\b[a-zA-Z]+\b', lower)
        kw_hits = sum(1 for w in words if w in SERMON_KEYWORDS or w in PODCAST_KEYWORDS)
        climax_hits = sum(1 for m in CLIMAX_MARKERS if m in lower)
        viral_hits = sum(1 for v in VIRAL_STATEMENT_MARKERS if v in lower)
        score = kw_hits + (climax_hits * 8.0) + (viral_hits * 10.0)
        if score > best_score:
            best_score = score
            en_val = float(segments[end_idx].get("end", st + target_sec))
            sample_txt = " ".join(block_texts[:10]).strip()
            best_block = {
                "id": f"long_{target_minutes}m",
                "title": f"[{target_minutes}m Highlight] {clean_title_from_text(sample_txt)}",
                "start_time": round(st, 2),
                "end_time": round(en_val, 2),
                "duration": round(en_val - st, 2),
                "score": 95,
                "reason": f"Highest-density {target_minutes}-minute teaching section",
                "text": sample_txt,
                "method": "long_highlight_rule_based"
            }
    return best_block
