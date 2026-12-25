from __future__ import annotations

import argparse
import json
import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DB = ROOT_DIR / "state" / "progress.db"
VALID_STATUSES = {"new", "learning", "known"}
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _clamp_int(val: object, min_val: int, max_val: int) -> int:
    try:
        n = int(val)  # type: ignore[arg-type]
    except Exception:
        n = 0
    return max(min_val, min(max_val, n))


def _clip(val: object, max_len: int) -> str:
    return str(val or "").strip()[:max_len]


def _safe_id(val: object, max_len: int = 60) -> str:
    s = _clip(val, max_len).replace("/", "_")
    return s


def export_sqlite(db_path: Path) -> Dict[str, object]:
    if not db_path.is_file():
        raise FileNotFoundError(f"SQLite veritabanı bulunamadı: {db_path}")

    now = _now_iso()
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    try:
        words: Dict[str, Dict[str, object]] = {}
        for row in conn.execute(
            "SELECT lemma, status, encounters, clicks, sample_tr, last_seen FROM words"
        ).fetchall():
            lemma = _safe_id(str(row["lemma"]).lower(), 60)
            if not lemma:
                continue
            status = str(row["status"] or "learning").lower()
            if status not in VALID_STATUSES:
                status = "learning"
            words[lemma] = {
                "lemma": lemma,
                "status": status,
                "encounters": _clamp_int(row["encounters"], 0, 100000),
                "clicks": _clamp_int(row["clicks"], 0, 100000),
                "sample_tr": _clip(row["sample_tr"], 300),
                "last_seen": _clip(row["last_seen"] or now, 64),
            }

        daily: Dict[str, Dict[str, object]] = {}
        for row in conn.execute(
            "SELECT day, reading_sec, video_sec FROM daily_activity"
        ).fetchall():
            day = _clip(row["day"], 10)
            if not DAY_RE.match(day):
                continue
            daily[day] = {
                "day": day,
                "reading_sec": _clamp_int(row["reading_sec"], 0, 86400),
                "video_sec": _clamp_int(row["video_sec"], 0, 86400),
                "updatedAt": now,
            }

        episode_runs: List[Dict[str, object]] = []
        for row in conn.execute(
            "SELECT episode_id, pass_mode, duration_sec, difficulty, note, created_at FROM episode_runs ORDER BY id ASC"
        ).fetchall():
            ep_id = _clip(row["episode_id"], 40)
            pass_mode = _clip(row["pass_mode"] or "bilingual", 30)
            if not ep_id:
                continue
            episode_runs.append(
                {
                    "episode_id": ep_id,
                    "pass_mode": pass_mode,
                    "duration_sec": _clamp_int(row["duration_sec"], 0, 14400),
                    "difficulty": _clip(row["difficulty"], 30),
                    "note": _clip(row["note"], 2000),
                    "created_at": _clip(row["created_at"] or now, 64),
                }
            )

        video_logs: List[Dict[str, object]] = []
        for row in conn.execute(
            "SELECT video_id, title, duration_min, created_at FROM video_logs ORDER BY id ASC"
        ).fetchall():
            vid_id = _clip(row["video_id"], 40)
            title = _clip(row["title"] or "Video", 300)
            if not vid_id:
                continue
            video_logs.append(
                {
                    "video_id": vid_id,
                    "title": title,
                    "duration_min": _clamp_int(row["duration_min"], 1, 300),
                    "created_at": _clip(row["created_at"] or now, 64),
                }
            )

        notes: List[Dict[str, object]] = []
        for row in conn.execute(
            "SELECT episode_id, note, created_at FROM user_notes ORDER BY id ASC"
        ).fetchall():
            note_text = _clip(row["note"], 2000)
            if not note_text:
                continue
            notes.append(
                {
                    "episode_id": _clip(row["episode_id"], 40),
                    "note": note_text,
                    "created_at": _clip(row["created_at"] or now, 64),
                }
            )
    finally:
        conn.close()

    return {
        "format": "rusca-edinim-backup-v1",
        "exported_at": now,
        "profile": {
            "goalMin": 45,
            "schemaVersion": 1,
            "updatedAt": now,
        },
        "words": words,
        "daily": daily,
        "episode_runs": episode_runs,
        "video_logs": video_logs,
        "notes": notes,
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Yerel SQLite ilerleme verilerini Firestore uyumlu JSON yedeğine aktar."
    )
    parser.add_argument(
        "--db",
        type=Path,
        default=DEFAULT_DB,
        help="Kaynak SQLite veritabanı yolu.",
    )
    parser.add_argument(
        "--out",
        type=Path,
        required=True,
        help="Çıktı JSON dosya yolu (public repo dışında tut!).",
    )
    args = parser.parse_args()

    payload = export_sqlite(args.db)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(
        f"Dışa aktarıldı: {args.out} -> "
        f"{len(payload['words'])} kelime, "
        f"{len(payload['daily'])} gün, "
        f"{len(payload['episode_runs'])} bölüm, "
        f"{len(payload['video_logs'])} video, "
        f"{len(payload['notes'])} not."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
