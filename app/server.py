from __future__ import annotations

import json
import mimetypes
import os
import re
import socket
import sys
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from urllib.parse import parse_qs, unquote, urlparse

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app import db, nlp, tts

WEB_DIR = (ROOT_DIR / "web").resolve()
AUDIO_DIR = (ROOT_DIR / "audio").resolve()
EPISODES_DIR = (ROOT_DIR / "content" / "episodes").resolve()
YOUTUBE_QUEUE_PATH = (ROOT_DIR / "content" / "youtube_queue.json").resolve()

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}

RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")


def _get_lan_ip() -> str:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect(("10.255.255.255", 1))
        ip = str(sock.getsockname()[0])
    except Exception:
        ip = "127.0.0.1"
    finally:
        sock.close()
    return ip


def _load_episode(ep_id: str) -> Optional[Dict[str, object]]:
    if not re.match(r"^[a-zA-Z0-9_-]+$", ep_id):
        return None
    ep_path = (EPISODES_DIR / f"{ep_id}.json").resolve()
    if not str(ep_path).startswith(str(EPISODES_DIR)) or not ep_path.is_file():
        return None
    return json.loads(ep_path.read_text(encoding="utf-8"))


def _episode_plain_text(ep_data: Dict[str, object]) -> str:
    sentences = ep_data.get("sentences", [])
    return "\n".join(str(s.get("ru", "")) for s in sentences)  # type: ignore[union-attr]


def _episode_lemmas(ep_data: Dict[str, object]) -> List[Tuple[str, str]]:
    result: List[Tuple[str, str]] = []
    sentences = ep_data.get("sentences", [])
    for sent in sentences:  # type: ignore[union-attr]
        gloss = sent.get("gloss", {})
        ru_text = str(sent.get("ru", ""))
        for token in nlp.tokenize_russian(ru_text):
            info = gloss.get(token)
            if isinstance(info, dict):
                lemma = str(info.get("lemma") or nlp.lemmatize(token)).lower()
                sample_tr = str(info.get("tr") or "")
            else:
                lemma = nlp.lemmatize(token)
                sample_tr = ""
            result.append((lemma, sample_tr))
    return result


def _load_manifest(ep_id: str) -> Optional[Dict[str, object]]:
    manifest_path = (AUDIO_DIR / ep_id / "manifest.json").resolve()
    if not str(manifest_path).startswith(str(AUDIO_DIR)) or not manifest_path.is_file():
        return None
    try:
        return json.loads(manifest_path.read_text(encoding="utf-8"))
    except Exception:
        return None


def _load_youtube_queue() -> Dict[str, object]:
    if not YOUTUBE_QUEUE_PATH.is_file():
        return {"videos": [], "playlists": [], "tip_tr": ""}
    return json.loads(YOUTUBE_QUEUE_PATH.read_text(encoding="utf-8"))


def _build_state_payload(port: int) -> Dict[str, object]:
    summary = db.get_summary_state()
    word_map = db.get_word_status_map()
    ep_runs = summary["episode_runs"]  # type: ignore[index]
    video_watches = summary["video_watches"]  # type: ignore[index]

    episodes_meta: List[Dict[str, object]] = []
    for ep_path in sorted(EPISODES_DIR.glob("*.json")):
        try:
            ep_data = json.loads(ep_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        ep_id = str(ep_data["id"])
        plain = _episode_plain_text(ep_data)
        coverage = nlp.analyze_text_coverage(plain, word_map)
        manifest = _load_manifest(ep_id)
        run_info = ep_runs.get(ep_id, {"runs": 0, "last_difficulty": "", "last_pass_mode": "", "last_at": ""})  # type: ignore[union-attr]
        episodes_meta.append(
            {
                "id": ep_id,
                "number": int(ep_data.get("number", 0)),
                "series": str(ep_data.get("series", "")),
                "series_tr": str(ep_data.get("series_tr", "")),
                "title_ru": str(ep_data.get("title_ru", "")),
                "title_tr": str(ep_data.get("title_tr", "")),
                "level": str(ep_data.get("level", "")),
                "social_focus": str(ep_data.get("social_focus", "")),
                "sentence_count": len(ep_data.get("sentences", [])),
                "word_count": coverage["total_tokens"],
                "known_pct": coverage["known_pct"],
                "familiar_pct": coverage["familiar_pct"],
                "voice_name": str(manifest.get("voice_name", "Aida")) if manifest else "Aida",
                "audio_engine": str(manifest.get("engine", "none")) if manifest else "none",
                "full_audio_url": (
                    f"/audio/{ep_id}/{manifest['full_file']}" if manifest else ""
                ),
                "runs": int(run_info.get("runs", 0)),
                "last_difficulty": str(run_info.get("last_difficulty", "")),
                "last_pass_mode": str(run_info.get("last_pass_mode", "")),
            }
        )

    yt_queue = _load_youtube_queue()
    enriched_videos: List[Dict[str, object]] = []
    for vid in yt_queue.get("videos", []):  # type: ignore[union-attr]
        vid_id = str(vid["id"])
        watch_info = video_watches.get(vid_id, {"watches": 0, "last_at": ""})  # type: ignore[union-attr]
        enriched = dict(vid)
        enriched["watches"] = int(watch_info.get("watches", 0))
        enriched["last_at"] = str(watch_info.get("last_at", ""))
        enriched_videos.append(enriched)

    lan_ip = _get_lan_ip()
    word_audio_info: Dict[str, object] = {
        "mode": "endpoint",
        "engine": "macos-offline",
        "voice_name": "Aida",
        "sprite_url": "",
        "cues": {},
    }
    words_manifest_path = (AUDIO_DIR / "words" / "manifest.json").resolve()
    if str(words_manifest_path).startswith(str(AUDIO_DIR)) and words_manifest_path.is_file():
        try:
            wm = json.loads(words_manifest_path.read_text(encoding="utf-8"))
            if wm.get("mode") == "sprite":
                sprite_file = str(wm.get("sprite_file", "sprite.mp3"))
                sprite_path = (AUDIO_DIR / "words" / sprite_file).resolve()
                if str(sprite_path).startswith(str(AUDIO_DIR)) and sprite_path.is_file():
                    word_audio_info = {
                        "mode": "sprite",
                        "engine": str(wm.get("engine", "edge-tts")),
                        "voice_name": str(wm.get("voice_name", "Aida")),
                        "sprite_url": f"/audio/words/{sprite_file}",
                        "cues": wm.get("cues", {}),
                    }
        except Exception:
            pass

    return {
        "summary": summary,
        "episodes": episodes_meta,
        "youtube": {
            "tip_tr": yt_queue.get("tip_tr", ""),
            "playlists": yt_queue.get("playlists", []),
            "videos": enriched_videos,
        },
        "words_grouped": db.get_words_grouped(),
        "word_audio": word_audio_info,
        "lan_url": f"http://{lan_ip}:{port}" if lan_ip != "127.0.0.1" else "",
    }


class AppHandler(BaseHTTPRequestHandler):
    server_port = 8765

    def log_message(self, fmt: str, *args: object) -> None:
        # Keep daemon logs tidy but readable for errors
        return

    def _send_json(self, payload: object, status: int = HTTPStatus.OK) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _read_json_body(self) -> Dict[str, object]:
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > 2_000_000:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _serve_file(self, base_dir: Path, rel_path: str) -> None:
        clean_rel = unquote(rel_path).lstrip("/")
        target = (base_dir / clean_rel).resolve()
        if not str(target).startswith(str(base_dir)) or not target.is_file():
            self.send_error(HTTPStatus.NOT_FOUND, "Dosya bulunamadı")
            return

        suffix = target.suffix.lower()
        content_type = MIME_TYPES.get(suffix) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        file_size = target.stat().st_size

        range_header = self.headers.get("Range")
        if range_header:
            match = RANGE_RE.match(range_header.strip())
            if match:
                start_str, end_str = match.group(1), match.group(2)
                start = int(start_str) if start_str else 0
                end = int(end_str) if end_str else file_size - 1
                if start >= file_size:
                    self.send_response(HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE)
                    self.send_header("Content-Range", f"bytes */{file_size}")
                    self.end_headers()
                    return
                end = min(end, file_size - 1)
                chunk_len = (end - start) + 1
                self.send_response(HTTPStatus.PARTIAL_CONTENT)
                self.send_header("Content-Type", content_type)
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Range", f"bytes {start}-{end}/{file_size}")
                self.send_header("Content-Length", str(chunk_len))
                self.end_headers()
                with target.open("rb") as fh:
                    fh.seek(start)
                    remaining = chunk_len
                    while remaining > 0:
                        data = fh.read(min(65536, remaining))
                        if not data:
                            break
                        self.wfile.write(data)
                        remaining -= len(data)
                return

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(file_size))
        if suffix in {".html", ".js", ".css", ".json"}:
            self.send_header("Cache-Control", "no-store")
        else:
            self.send_header("Cache-Control", "public, max-age=3600")
        self.end_headers()
        with target.open("rb") as fh:
            while True:
                data = fh.read(65536)
                if not data:
                    break
                self.wfile.write(data)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/" or path == "/index.html":
            self._serve_file(ROOT_DIR, "index.html")
            return

        if path == "/manifest.webmanifest":
            self._serve_file(ROOT_DIR, "manifest.webmanifest")
            return

        if path.startswith("/content/"):
            rel = path[len("/content/") :]
            self._serve_file((ROOT_DIR / "content").resolve(), rel)
            return

        if path == "/api/state":
            self._send_json(_build_state_payload(self.server_port))
            return

        if path == "/api/export-progress":
            self._send_json(db.export_progress_report())
            return

        if path == "/api/word-audio":
            params = parse_qs(parsed.query)
            raw_word = params.get("w", [""])[0]
            clean_word = nlp.normalize_word(raw_word)
            if not re.match(r"^[а-яё]{1,40}$", clean_word):
                self._send_json({"error": "Geçersiz kelime."}, HTTPStatus.BAD_REQUEST)
                return
            cache_dir = (AUDIO_DIR / "words" / "cache").resolve()
            audio_path = tts.ensure_word_audio_file(clean_word, cache_dir)
            if audio_path is None:
                self._send_json(
                    {"error": "Kelime sesi üretilemedi."},
                    HTTPStatus.INTERNAL_SERVER_ERROR,
                )
                return
            self._serve_file(cache_dir, audio_path.name)
            return

        if path.startswith("/api/episode/"):
            ep_id = path[len("/api/episode/") :].strip("/")
            ep_data = _load_episode(ep_id)
            if ep_data is None:
                self._send_json({"error": "Bölüm bulunamadı."}, HTTPStatus.NOT_FOUND)
                return
            word_map = db.get_word_status_map()
            coverage = nlp.analyze_text_coverage(_episode_plain_text(ep_data), word_map)
            manifest = _load_manifest(ep_id)
            audio_info: Optional[Dict[str, object]] = None
            if manifest:
                audio_info = {
                    "voice_name": manifest.get("voice_name", "Aida"),
                    "engine": manifest.get("engine", "unknown"),
                    "mode": manifest.get("mode", "files"),
                    "ext": manifest.get("ext", "mp3"),
                    "full_url": f"/audio/{ep_id}/{manifest['full_file']}",
                    "segments": manifest.get("segments", []),
                    "sentence_urls": [
                        f"/audio/{ep_id}/{name}" for name in manifest.get("sentences", [])
                    ],
                }
            self._send_json(
                {
                    "episode": ep_data,
                    "coverage": coverage,
                    "word_statuses": word_map,
                    "audio": audio_info,
                }
            )
            return

        if path.startswith("/audio/"):
            rel = path[len("/audio/") :]
            self._serve_file(AUDIO_DIR, rel)
            return

        if path.startswith("/web/"):
            rel = path[len("/web/") :]
            self._serve_file(WEB_DIR, rel)
            return

        self._serve_file(WEB_DIR, path.lstrip("/"))

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            body = self._read_json_body()
        except Exception:
            self._send_json({"error": "Geçersiz JSON verisi."}, HTTPStatus.BAD_REQUEST)
            return

        if path == "/api/word-click":
            lemma = str(body.get("lemma", "")).strip()
            sample_tr = str(body.get("sample_tr", "")).strip()
            if not lemma:
                self._send_json({"error": "lemma gerekli."}, HTTPStatus.BAD_REQUEST)
                return
            record = db.record_word_click(lemma, sample_tr)
            self._send_json({"word": record, "summary": db.get_summary_state()})
            return

        if path == "/api/word-status":
            lemma = str(body.get("lemma", "")).strip()
            status = str(body.get("status", "")).strip()
            if not lemma or not status:
                self._send_json(
                    {"error": "lemma ve status gerekli."}, HTTPStatus.BAD_REQUEST
                )
                return
            try:
                record = db.set_word_status(lemma, status)
            except ValueError as exc:
                self._send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
                return
            self._send_json({"word": record, "summary": db.get_summary_state()})
            return

        if path == "/api/log-reading":
            try:
                seconds = int(body.get("seconds", 0))
            except Exception:
                self._send_json({"error": "Geçersiz seconds."}, HTTPStatus.BAD_REQUEST)
                return
            if seconds <= 0:
                self._send_json({"ok": True, "summary": db.get_summary_state()})
                return
            db.log_reading_seconds(seconds)
            self._send_json({"ok": True, "summary": db.get_summary_state()})
            return

        if path == "/api/complete-episode":
            episode_id = str(body.get("episode_id", "")).strip()
            ep_data = _load_episode(episode_id)
            if ep_data is None:
                self._send_json({"error": "Bölüm bulunamadı."}, HTTPStatus.NOT_FOUND)
                return
            pass_mode = str(body.get("pass_mode", "bilingual")).strip() or "bilingual"
            difficulty = str(body.get("difficulty", "")).strip()
            note = str(body.get("note", "")).strip()
            try:
                duration_sec = int(body.get("duration_sec", 0))
            except Exception:
                duration_sec = 0
            clicked_raw = body.get("clicked_lemmas", [])
            clicked_set = (
                {str(x).strip().lower() for x in clicked_raw}
                if isinstance(clicked_raw, list)
                else set()
            )
            lemmas = _episode_lemmas(ep_data)
            summary = db.complete_episode(
                episode_id=episode_id,
                pass_mode=pass_mode,
                duration_sec=duration_sec,
                difficulty=difficulty,
                note=note,
                episode_lemmas=lemmas,
                clicked_lemmas=clicked_set,
            )
            self._send_json(
                {
                    "ok": True,
                    "summary": summary,
                    "state": _build_state_payload(self.server_port),
                }
            )
            return

        if path == "/api/log-video":
            video_id = str(body.get("video_id", "")).strip()
            title = str(body.get("title", "")).strip()
            try:
                duration_min = int(body.get("duration_min", 5))
            except Exception:
                duration_min = 5
            if not video_id or not title:
                self._send_json(
                    {"error": "video_id ve title gerekli."}, HTTPStatus.BAD_REQUEST
                )
                return
            db.log_video_watch(video_id, title, duration_min)
            self._send_json({"ok": True, "state": _build_state_payload(self.server_port)})
            return

        if path == "/api/analyze-text":
            text = str(body.get("text", ""))
            word_map = db.get_word_status_map()
            result = nlp.analyze_text_coverage(text, word_map)
            self._send_json(result)
            return

        self._send_json({"error": "Endpoint bulunamadı."}, HTTPStatus.NOT_FOUND)


def main() -> None:
    db.init_db()
    port = int(os.environ.get("PORT", "8765"))
    AppHandler.server_port = port
    server = ThreadingHTTPServer(("0.0.0.0", port), AppHandler)
    lan_ip = _get_lan_ip()
    print(f"Rusça Edinim (Aida) sunucusu başlatıldı:", flush=True)
    print(f"  Bilgisayar: http://localhost:{port}", flush=True)
    if lan_ip != "127.0.0.1":
        print(f"  Telefon (aynı Wi-Fi): http://{lan_ip}:{port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nSunucu durduruluyor...", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
