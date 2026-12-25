from __future__ import annotations

import sqlite3
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional, Set, Tuple

ROOT_DIR = Path(__file__).resolve().parent.parent
STATE_DIR = ROOT_DIR / "state"
DB_PATH = STATE_DIR / "progress.db"
DAILY_GOAL_MIN = 45
VALID_STATUSES = {"new", "learning", "known"}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _today_str() -> str:
    return date.today().isoformat()


def _connect() -> sqlite3.Connection:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    return conn


def init_db() -> None:
    with _connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS words (
                lemma TEXT PRIMARY KEY,
                status TEXT NOT NULL DEFAULT 'new',
                encounters INTEGER NOT NULL DEFAULT 0,
                clicks INTEGER NOT NULL DEFAULT 0,
                sample_tr TEXT DEFAULT '',
                last_seen TEXT
            );

            CREATE TABLE IF NOT EXISTS episode_runs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                episode_id TEXT NOT NULL,
                pass_mode TEXT NOT NULL,
                duration_sec INTEGER NOT NULL DEFAULT 0,
                difficulty TEXT DEFAULT '',
                note TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS video_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                video_id TEXT NOT NULL,
                title TEXT NOT NULL,
                duration_min INTEGER NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS daily_activity (
                day TEXT PRIMARY KEY,
                reading_sec INTEGER NOT NULL DEFAULT 0,
                video_sec INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS user_notes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                episode_id TEXT DEFAULT '',
                note TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )


def get_word_status_map() -> Dict[str, str]:
    with _connect() as conn:
        rows = conn.execute("SELECT lemma, status FROM words").fetchall()
    return {str(row["lemma"]): str(row["status"]) for row in rows}


def get_words_grouped() -> Dict[str, List[Dict[str, object]]]:
    with _connect() as conn:
        rows = conn.execute(
            """
            SELECT lemma, status, encounters, clicks, sample_tr, last_seen
            FROM words
            ORDER BY clicks DESC, encounters DESC, lemma ASC
            """
        ).fetchall()
    grouped: Dict[str, List[Dict[str, object]]] = {
        "learning": [],
        "known": [],
        "new": [],
    }
    for row in rows:
        item = {
            "lemma": str(row["lemma"]),
            "status": str(row["status"]),
            "encounters": int(row["encounters"]),
            "clicks": int(row["clicks"]),
            "sample_tr": str(row["sample_tr"] or ""),
            "last_seen": str(row["last_seen"] or ""),
        }
        status = item["status"] if item["status"] in grouped else "new"
        grouped[str(status)].append(item)
    return grouped


def record_word_click(lemma: str, sample_tr: str) -> Dict[str, object]:
    clean_lemma = lemma.strip().lower()
    clean_tr = sample_tr.strip()
    now = _now_iso()
    with _connect() as conn:
        row = conn.execute(
            "SELECT lemma, status, encounters, clicks, sample_tr FROM words WHERE lemma = ?",
            (clean_lemma,),
        ).fetchone()
        if row is None:
            conn.execute(
                """
                INSERT INTO words (lemma, status, encounters, clicks, sample_tr, last_seen)
                VALUES (?, 'learning', 1, 1, ?, ?)
                """,
                (clean_lemma, clean_tr, now),
            )
        else:
            new_sample = clean_tr or str(row["sample_tr"] or "")
            conn.execute(
                """
                UPDATE words
                SET clicks = clicks + 1,
                    status = 'learning',
                    sample_tr = ?,
                    last_seen = ?
                WHERE lemma = ?
                """,
                (new_sample, now, clean_lemma),
            )
        updated = conn.execute(
            "SELECT lemma, status, encounters, clicks, sample_tr, last_seen FROM words WHERE lemma = ?",
            (clean_lemma,),
        ).fetchone()
    assert updated is not None
    return dict(updated)


def set_word_status(lemma: str, status: str) -> Dict[str, object]:
    clean_lemma = lemma.strip().lower()
    clean_status = status.strip().lower()
    if clean_status not in VALID_STATUSES:
        raise ValueError(f"Invalid status: {status}")
    now = _now_iso()
    with _connect() as conn:
        row = conn.execute(
            "SELECT lemma FROM words WHERE lemma = ?", (clean_lemma,)
        ).fetchone()
        if row is None:
            conn.execute(
                """
                INSERT INTO words (lemma, status, encounters, clicks, sample_tr, last_seen)
                VALUES (?, ?, 0, 0, '', ?)
                """,
                (clean_lemma, clean_status, now),
            )
        else:
            conn.execute(
                "UPDATE words SET status = ?, last_seen = ? WHERE lemma = ?",
                (clean_status, now, clean_lemma),
            )
        updated = conn.execute(
            "SELECT lemma, status, encounters, clicks, sample_tr, last_seen FROM words WHERE lemma = ?",
            (clean_lemma,),
        ).fetchone()
    assert updated is not None
    return dict(updated)


def log_reading_seconds(seconds: int) -> Dict[str, object]:
    clamped = max(1, min(600, int(seconds)))
    today = _today_str()
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO daily_activity (day, reading_sec, video_sec)
            VALUES (?, ?, 0)
            ON CONFLICT(day) DO UPDATE SET reading_sec = reading_sec + excluded.reading_sec
            """,
            (today, clamped),
        )
        row = conn.execute(
            "SELECT day, reading_sec, video_sec FROM daily_activity WHERE day = ?",
            (today,),
        ).fetchone()
    assert row is not None
    return dict(row)


def complete_episode(
    episode_id: str,
    pass_mode: str,
    duration_sec: int,
    difficulty: str,
    note: str,
    episode_lemmas: List[Tuple[str, str]],
    clicked_lemmas: Set[str],
) -> Dict[str, object]:
    now = _now_iso()
    today = _today_str()
    safe_duration = max(0, min(7200, int(duration_sec)))
    clean_note = note.strip()
    clean_difficulty = difficulty.strip()
    clean_clicked = {w.strip().lower() for w in clicked_lemmas if w.strip()}

    seen_unique: Dict[str, str] = {}
    for lemma, sample_tr in episode_lemmas:
        key = lemma.strip().lower()
        if not key:
            continue
        if key not in seen_unique or (not seen_unique[key] and sample_tr.strip()):
            seen_unique[key] = sample_tr.strip()

    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO episode_runs (episode_id, pass_mode, duration_sec, difficulty, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (episode_id, pass_mode, safe_duration, clean_difficulty, clean_note, now),
        )
        if safe_duration > 0:
            conn.execute(
                """
                INSERT INTO daily_activity (day, reading_sec, video_sec)
                VALUES (?, ?, 0)
                ON CONFLICT(day) DO UPDATE SET reading_sec = reading_sec + excluded.reading_sec
                """,
                (today, safe_duration),
            )
        if clean_note:
            conn.execute(
                """
                INSERT INTO user_notes (episode_id, note, created_at)
                VALUES (?, ?, ?)
                """,
                (episode_id, clean_note, now),
            )

        for lemma, sample_tr in seen_unique.items():
            row = conn.execute(
                "SELECT status, encounters, clicks, sample_tr FROM words WHERE lemma = ?",
                (lemma,),
            ).fetchone()
            if row is None:
                status = "learning"
                encounters = 1
                clicks = 1 if lemma in clean_clicked else 0
                conn.execute(
                    """
                    INSERT INTO words (lemma, status, encounters, clicks, sample_tr, last_seen)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (lemma, status, encounters, clicks, sample_tr, now),
                )
            else:
                prev_status = str(row["status"])
                encounters = int(row["encounters"]) + 1
                clicks = int(row["clicks"])
                new_sample = str(row["sample_tr"] or "") or sample_tr
                if lemma in clean_clicked:
                    new_status = "learning"
                elif prev_status == "known":
                    new_status = "known"
                elif encounters >= 3 and (clicks == 0 or encounters >= clicks + 3):
                    new_status = "known"
                else:
                    new_status = "learning"
                conn.execute(
                    """
                    UPDATE words
                    SET status = ?, encounters = ?, sample_tr = ?, last_seen = ?
                    WHERE lemma = ?
                    """,
                    (new_status, encounters, new_sample, now, lemma),
                )

    return get_summary_state()


def log_video_watch(video_id: str, title: str, duration_min: int) -> Dict[str, object]:
    now = _now_iso()
    today = _today_str()
    safe_min = max(1, min(180, int(duration_min)))
    with _connect() as conn:
        conn.execute(
            """
            INSERT INTO video_logs (video_id, title, duration_min, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (video_id, title, safe_min, now),
        )
        conn.execute(
            """
            INSERT INTO daily_activity (day, reading_sec, video_sec)
            VALUES (?, 0, ?)
            ON CONFLICT(day) DO UPDATE SET video_sec = video_sec + excluded.video_sec
            """,
            (today, safe_min * 60),
        )
    return get_summary_state()


def get_summary_state() -> Dict[str, object]:
    today = _today_str()
    with _connect() as conn:
        today_row = conn.execute(
            "SELECT reading_sec, video_sec FROM daily_activity WHERE day = ?",
            (today,),
        ).fetchone()
        reading_sec_today = int(today_row["reading_sec"]) if today_row else 0
        video_sec_today = int(today_row["video_sec"]) if today_row else 0

        totals_row = conn.execute(
            "SELECT COALESCE(SUM(reading_sec), 0) AS r, COALESCE(SUM(video_sec), 0) AS v FROM daily_activity"
        ).fetchone()
        total_sec = int(totals_row["r"]) + int(totals_row["v"]) if totals_row else 0

        word_rows = conn.execute(
            "SELECT status, COUNT(*) AS cnt FROM words GROUP BY status"
        ).fetchall()
        counts = {"known": 0, "learning": 0, "new": 0}
        for row in word_rows:
            status = str(row["status"])
            if status in counts:
                counts[status] = int(row["cnt"])

        ep_rows = conn.execute(
            """
            SELECT episode_id, COUNT(*) AS runs
            FROM episode_runs
            GROUP BY episode_id
            """
        ).fetchall()
        ep_runs: Dict[str, Dict[str, object]] = {}
        for row in ep_rows:
            ep_id = str(row["episode_id"])
            last = conn.execute(
                """
                SELECT difficulty, pass_mode, created_at
                FROM episode_runs
                WHERE episode_id = ?
                ORDER BY id DESC LIMIT 1
                """,
                (ep_id,),
            ).fetchone()
            ep_runs[ep_id] = {
                "runs": int(row["runs"]),
                "last_difficulty": str(last["difficulty"]) if last else "",
                "last_pass_mode": str(last["pass_mode"]) if last else "",
                "last_at": str(last["created_at"]) if last else "",
            }

        vid_rows = conn.execute(
            """
            SELECT video_id, COUNT(*) AS watches, MAX(created_at) AS last_at
            FROM video_logs
            GROUP BY video_id
            """
        ).fetchall()
        video_watches = {
            str(row["video_id"]): {
                "watches": int(row["watches"]),
                "last_at": str(row["last_at"] or ""),
            }
            for row in vid_rows
        }

        note_rows = conn.execute(
            """
            SELECT id, episode_id, note, created_at
            FROM user_notes
            ORDER BY id DESC
            LIMIT 15
            """
        ).fetchall()
        recent_notes = [dict(row) for row in note_rows]

        active_days_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM daily_activity WHERE (reading_sec + video_sec) > 0"
        ).fetchone()
        active_days = int(active_days_row["cnt"]) if active_days_row else 0

    reading_min = round(reading_sec_today / 60.0, 1)
    video_min = round(video_sec_today / 60.0, 1)
    total_min = round((reading_sec_today + video_sec_today) / 60.0, 1)
    total_hours = round(total_sec / 3600.0, 2)

    return {
        "today": {
            "day": today,
            "reading_sec": reading_sec_today,
            "video_sec": video_sec_today,
            "reading_min": reading_min,
            "video_min": video_min,
            "total_min": total_min,
            "goal_min": DAILY_GOAL_MIN,
        },
        "lifetime": {
            "total_sec": total_sec,
            "total_hours": total_hours,
            "active_days": active_days,
        },
        "words": {
            "known": counts["known"],
            "learning": counts["learning"],
            "total_seen": counts["known"] + counts["learning"],
        },
        "episode_runs": ep_runs,
        "video_watches": video_watches,
        "recent_notes": recent_notes,
    }


def export_progress_report() -> Dict[str, object]:
    summary = get_summary_state()
    grouped = get_words_grouped()
    with _connect() as conn:
        runs = [
            dict(row)
            for row in conn.execute(
                """
                SELECT episode_id, pass_mode, duration_sec, difficulty, note, created_at
                FROM episode_runs
                ORDER BY id DESC
                LIMIT 30
                """
            ).fetchall()
        ]
    return {
        "generated_at": _now_iso(),
        "summary": summary,
        "learning_words_top": grouped["learning"][:80],
        "known_words_count": len(grouped["known"]),
        "known_words_sample": [w["lemma"] for w in grouped["known"][:60]],
        "recent_episode_runs": runs,
        "recent_notes": summary["recent_notes"],
    }


init_db()
