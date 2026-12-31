from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from app.nlp import normalize_for_lang, normalize_word, strip_stress, tokenize_for_lang

LANG_PROFILES: Dict[str, Dict[str, str]] = {
    "ru": {
        "edge_voice": "ru-RU-SvetlanaNeural",
        "edge_rate": "-10%",
        "voice_name": "Aida",
        "offline_voice": "Milena",
        "offline_rate": "145",
    },
    "en": {
        "edge_voice": "en-US-JennyNeural",
        "edge_rate": "-5%",
        "voice_name": "Clara",
        "offline_voice": "Samantha",
        "offline_rate": "165",
    },
}

EDGE_VOICE = "ru-RU-SvetlanaNeural"
EDGE_RATE = "-10%"
VOICE_DISPLAY_NAME = "Aida"
OFFLINE_VOICE = "Milena"
OFFLINE_RATE = "145"

_ALIGN_RE = re.compile(r"[^а-я0-9]+")
_ALIGN_EN_RE = re.compile(r"[^a-z0-9]+")
_VALID_WORD_RE = re.compile(r"^[а-яё]{1,40}$")
_VALID_EN_WORD_RE = re.compile(r"^[a-z]{1,40}(?:'[a-z]{1,15})?$")
_TTS_STRIP_CHARS_RE = re.compile(r"[«»\"“”„‟‹›\\/\[\]\(\)]+")
_TTS_EN_SMART_APOS_RE = re.compile(r"(?<=[a-zA-Z])[’‘](?=[a-zA-Z])")
_TTS_OUTER_APOS_RE = re.compile(r"(?:(?<![a-zA-Z])['‘’]+|['‘’]+(?![a-zA-Z]))")
_TTS_COMMA_DASH_RE = re.compile(r",\s*[—–\-]+\s*")
_TTS_END_DASH_RE = re.compile(r"([!?.…])\s*[—–\-]+\s*")
_TTS_MID_DASH_RE = re.compile(r"\s+[—–]\s+")
_TTS_LEAD_DASH_RE = re.compile(r"^\s*[—–]+\s*")
_TTS_MULTI_SPACE_RE = re.compile(r"\s+")
_WORD_LOCKS_GUARD = threading.Lock()
_WORD_LOCKS: Dict[str, threading.Lock] = {}


def _profile(lang: str = "ru") -> Dict[str, str]:
    return LANG_PROFILES.get(lang, LANG_PROFILES["ru"])


def _sentence_text(sent: Dict[str, object]) -> str:
    return str(sent.get("text") or sent.get("ru") or sent.get("ru_stressed") or "")


def _norm_align(text: str, lang: str = "ru") -> str:
    cleaned = strip_stress(text).lower()
    if lang == "en":
        return _ALIGN_EN_RE.sub("", cleaned)
    return _ALIGN_RE.sub("", cleaned.replace("ё", "е"))


def sanitize_for_tts(text: str, lang: str = "ru") -> str:
    s = strip_stress(text)
    if lang == "en":
        s = _TTS_EN_SMART_APOS_RE.sub("'", s)
    s = _TTS_STRIP_CHARS_RE.sub("", s)
    if lang == "en":
        s = _TTS_OUTER_APOS_RE.sub("", s)
    else:
        s = re.sub(r"['‘’]+", "", s)
    s = _TTS_LEAD_DASH_RE.sub("", s)
    s = _TTS_COMMA_DASH_RE.sub(", ", s)
    s = _TTS_END_DASH_RE.sub(r"\1 ", s)
    s = _TTS_MID_DASH_RE.sub(", ", s)
    s = _TTS_MULTI_SPACE_RE.sub(" ", s).strip()
    return s


async def _edge_stream_episode(
    full_text: str, out_mp3: Path, lang: str = "ru"
) -> Tuple[int, List[Dict[str, object]]]:
    import edge_tts  # type: ignore

    prof = _profile(lang)
    comm = edge_tts.Communicate(
        full_text,
        voice=prof["edge_voice"],
        rate=prof["edge_rate"],
        boundary="SentenceBoundary",
    )
    audio_bytes = 0
    bounds: List[Dict[str, object]] = []
    with out_mp3.open("wb") as fh:
        async for chunk in comm.stream():
            ctype = chunk.get("type")
            if ctype == "audio":
                data = chunk.get("data", b"")
                if data:
                    fh.write(data)
                    audio_bytes += len(data)
            elif ctype == "SentenceBoundary":
                bounds.append(dict(chunk))
    return audio_bytes, bounds


def _align_sentence_bounds(
    sentences: List[Dict[str, object]],
    bounds: List[Dict[str, object]],
    lang: str = "ru",
) -> Optional[List[Dict[str, float]]]:
    if not sentences or not bounds:
        return None

    cursor = 0
    raw_segments: List[Dict[str, float]] = []

    for sent in sentences:
        sent_text = _sentence_text(sent)
        target_norm = _norm_align(sent_text, lang)
        if not target_norm:
            return None

        if cursor >= len(bounds):
            return None

        first_bound = bounds[cursor]
        last_bound = first_bound
        acc = ""
        consumed = 0

        while cursor < len(bounds) and len(acc) < len(target_norm):
            b = bounds[cursor]
            b_norm = _norm_align(str(b.get("text", "")), lang)
            acc += b_norm
            last_bound = b
            cursor += 1
            consumed += 1
            if acc == target_norm:
                break

        if consumed == 0 or acc != target_norm:
            # Allow tiny mismatch only when boundary text omits/alters punctuation?
            # Punctuation is already stripped by _norm_align; mismatch means real misalignment.
            return None

        start_s = round(int(first_bound["offset"]) / 1e7, 3)  # type: ignore[arg-type]
        end_s = round(
            (int(last_bound["offset"]) + int(last_bound["duration"])) / 1e7, 3  # type: ignore[arg-type]
        )
        raw_segments.append({"start": start_s, "end": end_s})

    if cursor != len(bounds) or len(raw_segments) != len(sentences):
        return None

    # Add gentle +0.08s tail padding clamped to next_start - 0.02s so syllables never clip
    padded: List[Dict[str, float]] = []
    for idx, seg in enumerate(raw_segments):
        start_s = max(0.0, seg["start"])
        end_s = seg["end"] + 0.08
        if idx + 1 < len(raw_segments):
            next_start = max(0.0, raw_segments[idx + 1]["start"])
            end_s = min(end_s, max(seg["end"], next_start - 0.02))
        if idx > 0 and start_s < padded[-1]["start"]:
            return None
        if not (start_s < end_s):
            return None
        padded.append({"start": round(start_s, 3), "end": round(end_s, 3)})

    return padded


def synthesize_edge_episode(
    sentences: List[Dict[str, object]],
    out_mp3: Path,
    retries: int = 15,
    lang: str = "ru",
) -> Optional[List[Dict[str, float]]]:
    full_text = "\n".join(
        sanitize_for_tts(_sentence_text(s), lang)
        for s in sentences
    )
    if not full_text.strip():
        return None

    out_mp3.parent.mkdir(parents=True, exist_ok=True)
    for attempt in range(retries + 1):
        try:
            audio_bytes, bounds = asyncio.run(
                _edge_stream_episode(full_text, out_mp3, lang=lang)
            )
            if audio_bytes <= 1024 or not out_mp3.exists():
                raise RuntimeError(f"Audio too small: {audio_bytes} bytes")
            segments = _align_sentence_bounds(sentences, bounds, lang=lang)
            if segments is None:
                print(
                    f"    [hizalama hatası] bounds={len(bounds)} sentences={len(sentences)}",
                    flush=True,
                )
                try:
                    out_mp3.unlink()
                except OSError:
                    pass
                return None
            return segments
        except Exception as exc:
            if out_mp3.exists():
                try:
                    out_mp3.unlink()
                except OSError:
                    pass
            if attempt < retries:
                wait_s = min(4.0, 1.0 + attempt * 0.5)
                print(
                    f"    [edge-tts tekrar {attempt + 1}/{retries}] "
                    f"{type(exc).__name__}, {wait_s:.1f}s bekleniyor...",
                    flush=True,
                )
                time.sleep(wait_s)
    return None


def synthesize_offline(
    text: str, out_m4a: Path, min_bytes: int = 1024, lang: str = "ru"
) -> bool:
    clean_text = sanitize_for_tts(text, lang)
    if not clean_text:
        return False
    prof = _profile(lang)
    out_m4a.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(suffix=".aiff", delete=False) as tmp:
        tmp_aiff = Path(tmp.name)
    try:
        say_cmd = [
            "say",
            "-v",
            prof["offline_voice"],
            "-r",
            prof["offline_rate"],
            "-o",
            str(tmp_aiff),
            "--",
            clean_text,
        ]
        subprocess.run(
            say_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE
        )
        af_cmd = [
            "/usr/bin/afconvert",
            "-f",
            "m4af",
            "-d",
            "aac",
            str(tmp_aiff),
            str(out_m4a),
        ]
        subprocess.run(
            af_cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE
        )
        return out_m4a.exists() and out_m4a.stat().st_size >= min_bytes
    except Exception:
        if out_m4a.exists():
            try:
                out_m4a.unlink()
            except OSError:
                pass
        return False
    finally:
        if tmp_aiff.exists():
            try:
                tmp_aiff.unlink()
            except OSError:
                pass


def build_episode_audio(
    episode_path: Path, audio_root: Path, force: bool = False, lang: str = "ru"
) -> Dict[str, object]:
    prof = _profile(lang)
    voice_name = prof["voice_name"]
    data = json.loads(episode_path.read_text(encoding="utf-8"))
    episode_id = str(data["id"])
    sentences = data.get("sentences", [])
    ep_dir = audio_root / episode_id
    ep_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = ep_dir / "manifest.json"

    if not force and manifest_path.exists():
        try:
            existing = json.loads(manifest_path.read_text(encoding="utf-8"))
            full_path = ep_dir / str(existing.get("full_file", ""))
            full_ok = full_path.exists() and full_path.stat().st_size > 1024
            mode = str(existing.get("mode", "files"))
            if mode == "segments":
                segs = existing.get("segments", [])
                if full_ok and isinstance(segs, list) and len(segs) == len(sentences):
                    return existing
            else:
                sents = existing.get("sentences", [])
                sents_ok = (
                    isinstance(sents, list)
                    and len(sents) == len(sentences)
                    and all(
                        (ep_dir / str(name)).exists()
                        and (ep_dir / str(name)).stat().st_size > 1024
                        for name in sents
                    )
                )
                if full_ok and sents_ok:
                    return existing
        except Exception:
            pass

    full_mp3 = ep_dir / "full.mp3"
    segments = synthesize_edge_episode(sentences, full_mp3, retries=15, lang=lang)
    if segments is not None:
        # Clean up stale per-sentence mp3 and offline m4a files
        for stale in list(ep_dir.glob("s*.mp3")) + list(ep_dir.glob("*.m4a")):
            try:
                stale.unlink()
            except OSError:
                pass
        manifest: Dict[str, object] = {
            "episode_id": episode_id,
            "voice_name": voice_name,
            "engine": "edge-tts",
            "mode": "segments",
            "ext": "mp3",
            "full_file": "full.mp3",
            "segments": segments,
        }
        manifest_path.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        return manifest

    # Fallback: offline macOS voice (per-sentence + full .m4a)
    print(
        f"    [{episode_id}] edge-tts kullanılamadı; çevrimdışı {voice_name} yedeğine geçiliyor...",
        flush=True,
    )
    for stale in ep_dir.glob("*.mp3"):
        try:
            stale.unlink()
        except OSError:
            pass

    sentence_files: List[str] = []
    for idx, sent in enumerate(sentences, start=1):
        text = sanitize_for_tts(_sentence_text(sent), lang)
        out_m4a = ep_dir / f"s{idx:02d}.m4a"
        if not synthesize_offline(text, out_m4a, lang=lang):
            raise RuntimeError(f"Offline TTS failed on {episode_id} sentence {idx}")
        sentence_files.append(out_m4a.name)

    full_text = " ... \n".join(
        sanitize_for_tts(_sentence_text(s), lang)
        for s in sentences
    )
    full_m4a = ep_dir / "full.m4a"
    if not synthesize_offline(full_text, full_m4a, lang=lang):
        raise RuntimeError(f"Offline TTS failed for full audio of {episode_id}")

    manifest = {
        "episode_id": episode_id,
        "voice_name": voice_name,
        "engine": "macos-offline",
        "mode": "files",
        "ext": "m4a",
        "full_file": "full.m4a",
        "sentences": sentence_files,
    }
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return manifest


def _get_word_lock(norm_word: str) -> threading.Lock:
    with _WORD_LOCKS_GUARD:
        lock = _WORD_LOCKS.get(norm_word)
        if lock is None:
            lock = threading.Lock()
            _WORD_LOCKS[norm_word] = lock
        return lock


def word_cache_filename(word: str) -> str:
    norm = normalize_word(word)
    digest = hashlib.sha1(norm.encode("utf-8")).hexdigest()[:16]
    return f"{digest}.m4a"


def ensure_word_audio_file(word: str, words_cache_dir: Path) -> Optional[Path]:
    norm = normalize_word(word)
    if not _VALID_WORD_RE.match(norm):
        return None
    words_cache_dir.mkdir(parents=True, exist_ok=True)
    target = words_cache_dir / word_cache_filename(norm)
    if target.exists() and target.stat().st_size > 256:
        return target

    lock = _get_word_lock(norm)
    with lock:
        if target.exists() and target.stat().st_size > 256:
            return target
        tmp_path = target.with_suffix(f".{os.getpid()}.{threading.get_ident()}.tmp.m4a")
        try:
            ok = synthesize_offline(norm, tmp_path, min_bytes=256)
            if not ok:
                return None
            tmp_path.replace(target)
            return target if target.exists() and target.stat().st_size > 256 else None
        finally:
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass


def _collect_episode_words(episodes_dir: Path, lang: str = "ru") -> List[str]:
    valid_re = _VALID_EN_WORD_RE if lang == "en" else _VALID_WORD_RE
    vocab = set()
    for ep_path in sorted(episodes_dir.glob("*.json")):
        try:
            data = json.loads(ep_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        for sent in data.get("sentences", []):
            for tok in tokenize_for_lang(_sentence_text(sent), lang):
                if valid_re.match(tok):
                    vocab.add(tok)
            gloss = sent.get("gloss", {})
            if isinstance(gloss, dict):
                for info in gloss.values():
                    if isinstance(info, dict):
                        lemma = normalize_for_lang(str(info.get("lemma", "")), lang)
                        if valid_re.match(lemma):
                            vocab.add(lemma)
    return sorted(vocab)


def _align_word_bounds(
    words: List[str], bounds: List[Dict[str, object]], lang: str = "ru"
) -> Optional[Dict[str, Dict[str, float]]]:
    if not words or len(bounds) != len(words):
        return None
    raw_cues: List[Tuple[str, float, float]] = []
    for word, b in zip(words, bounds):
        b_norm = _norm_align(str(b.get("text", "")), lang)
        w_norm = _norm_align(word, lang)
        if not b_norm or b_norm != w_norm:
            return None
        start_s = max(0.0, int(b["offset"]) / 1e7)  # type: ignore[arg-type]
        end_s = (int(b["offset"]) + int(b["duration"])) / 1e7  # type: ignore[arg-type]
        raw_cues.append((word, start_s, end_s))

    cues: Dict[str, Dict[str, float]] = {}
    for idx, (word, start_s, raw_end) in enumerate(raw_cues):
        if idx + 1 < len(raw_cues):
            next_start = raw_cues[idx + 1][1]
            clamped_end = min(raw_end, next_start - 0.04)
            end_s = max(start_s + 0.12, clamped_end)
            if end_s >= next_start - 0.01:
                end_s = max(start_s + 0.05, next_start - 0.01)
        else:
            end_s = max(start_s + 0.12, raw_end)
        if idx > 0:
            prev_word = raw_cues[idx - 1][0]
            if start_s < cues[prev_word]["start"]:
                return None
        if not (start_s < end_s):
            return None
        cues[word] = {"start": round(start_s, 3), "end": round(end_s, 3)}
    return cues


def _next_sprite_index(words_dir: Path, existing_cues: Dict[str, Dict[str, object]]) -> int:
    max_idx = 1 if existing_cues else 0
    for cue in existing_cues.values():
        if isinstance(cue, dict):
            fname = str(cue.get("file", ""))
            m = re.match(r"^sprite_(\d+)\.mp3$", fname)
            if m:
                max_idx = max(max_idx, int(m.group(1)))
    for p in words_dir.glob("sprite_*.mp3"):
        m = re.match(r"^sprite_(\d+)\.mp3$", p.name)
        if m:
            max_idx = max(max_idx, int(m.group(1)))
    return max_idx + 1


def build_words_audio(
    episodes_dir: Path, audio_root: Path, force: bool = False, lang: str = "ru"
) -> Dict[str, object]:
    prof = _profile(lang)
    voice_name = prof["voice_name"]
    words = _collect_episode_words(episodes_dir, lang=lang)
    words_dir = audio_root / "words"
    words_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = words_dir / "manifest.json"
    sprite_path = words_dir / "sprite.mp3"
    existing_cues: Dict[str, Dict[str, object]] = {}

    if not force and manifest_path.exists():
        try:
            existing = json.loads(manifest_path.read_text(encoding="utf-8"))
            if str(existing.get("mode", "")) == "sprite":
                raw_cues = existing.get("cues", {})
                base_file = str(existing.get("sprite_file", "sprite.mp3"))
                if isinstance(raw_cues, dict) and raw_cues:
                    referenced_files = {
                        str(c.get("file", base_file)) if isinstance(c, dict) else base_file
                        for c in raw_cues.values()
                    }
                    all_files_ok = all(
                        (words_dir / fname).exists() and (words_dir / fname).stat().st_size > 1024
                        for fname in referenced_files
                    )
                    if all_files_ok:
                        existing_cues = {
                            str(k): dict(v)
                            for k, v in raw_cues.items()
                            if isinstance(v, dict)
                        }
                        if all(w in existing_cues for w in words):
                            return existing
        except Exception:
            existing_cues = {}

    missing = [w for w in words if w not in existing_cues]
    if not missing and existing_cues:
        manifest: Dict[str, object] = {
            "mode": "sprite",
            "engine": "edge-tts",
            "voice_name": voice_name,
            "sprite_file": "sprite.mp3",
            "word_count": len(existing_cues),
            "cues": dict(sorted(existing_cues.items())),
        }
        return manifest

    if force:
        existing_cues = {}
        for old_sprite in words_dir.glob("sprite_*.mp3"):
            try:
                old_sprite.unlink()
            except OSError:
                pass
        missing = list(words)

    CHUNK_SIZE = 50
    merged_cues: Dict[str, Dict[str, object]] = dict(existing_cues)
    next_idx = _next_sprite_index(words_dir, merged_cues)
    chunks = [missing[i : i + CHUNK_SIZE] for i in range(0, len(missing), CHUNK_SIZE)]

    for ci, chunk in enumerate(chunks):
        if ci > 0:
            time.sleep(1.5)
        if next_idx == 1 and not merged_cues:
            chunk_name = "sprite.mp3"
        else:
            chunk_name = f"sprite_{max(2, next_idx):02d}.mp3"
        next_idx = max(2, next_idx + 1) if chunk_name == "sprite.mp3" else next_idx + 1
        chunk_path = words_dir / chunk_name
        tmp_mp3 = words_dir / f".{chunk_name}.tmp.mp3"
        full_text = "\n".join(f"{w}." for w in chunk)

        print(
            f"  [kelime parçası {ci + 1}/{len(chunks)}] {len(chunk)} kelime -> {chunk_name} ...",
            flush=True,
        )
        chunk_cues: Optional[Dict[str, Dict[str, float]]] = None
        last_err: Optional[str] = None
        for attempt in range(12):
            try:
                audio_bytes, bounds = asyncio.run(
                    _edge_stream_episode(full_text, tmp_mp3, lang=lang)
                )
                if audio_bytes <= 1024 or not tmp_mp3.exists():
                    raise RuntimeError(f"Sprite chunk too small: {audio_bytes} bytes")
                aligned = _align_word_bounds(chunk, bounds, lang=lang)
                if aligned is None:
                    last_err = f"alignment mismatch: bounds={len(bounds)} words={len(chunk)}"
                    print(f"    [kelime hizalama hatası] {last_err}", flush=True)
                    try:
                        tmp_mp3.unlink()
                    except OSError:
                        pass
                    break
                tmp_mp3.replace(chunk_path)
                chunk_cues = aligned
                break
            except Exception as exc:
                last_err = f"{type(exc).__name__}: {exc}"
                if tmp_mp3.exists():
                    try:
                        tmp_mp3.unlink()
                    except OSError:
                        pass
                if attempt < 11:
                    wait_s = min(4.0, 1.5 + attempt * 0.5)
                    print(
                        f"    [edge-tts kelime tekrar {attempt + 1}/11] "
                        f"{type(exc).__name__}, {wait_s:.1f}s bekleniyor...",
                        flush=True,
                    )
                    time.sleep(wait_s)

        if chunk_cues is None:
            raise RuntimeError(
                f"edge-tts failed for word chunk {chunk_name} ({len(chunk)} words): {last_err}"
            )

        for word, cue in chunk_cues.items():
            entry: Dict[str, object] = {
                "start": cue["start"],
                "end": cue["end"],
                "file": chunk_name,
            }
            merged_cues[word] = entry

        manifest = {
            "mode": "sprite",
            "engine": "edge-tts",
            "voice_name": voice_name,
            "sprite_file": "sprite.mp3",
            "word_count": len(merged_cues),
            "cues": dict(sorted(merged_cues.items())),
        }
        manifest_path.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(
            f"  [kelime parçası {ci + 1}/{len(chunks)}] tamamlandı -> {chunk_name} (toplam {len(merged_cues)} kelime)",
            flush=True,
        )

    return {
        "mode": "sprite",
        "engine": "edge-tts",
        "voice_name": voice_name,
        "sprite_file": "sprite.mp3",
        "word_count": len(merged_cues),
        "cues": dict(sorted(merged_cues.items())),
    }
