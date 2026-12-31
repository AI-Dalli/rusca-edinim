from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.tts import build_episode_audio


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Bölümler için ses dosyalarını üret."
    )
    parser.add_argument(
        "--lang",
        choices=["ru", "en"],
        default="ru",
        help="Hedef dil (ru veya en).",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Var olan ses dosyalarını yeniden oluştur.",
    )
    parser.add_argument(
        "--episode",
        type=str,
        default="",
        help="Sadece belirtilen bölüm ID'sini üret (ör: ep001 veya en001).",
    )
    args = parser.parse_args()

    if args.lang == "en":
        episodes_dir = ROOT_DIR / "content" / "en" / "episodes"
        audio_dir = ROOT_DIR / "audio" / "en"
    else:
        episodes_dir = ROOT_DIR / "content" / "episodes"
        audio_dir = ROOT_DIR / "audio"

    episode_files = sorted(episodes_dir.glob("*.json"))
    if args.episode:
        episode_files = [p for p in episode_files if p.stem == args.episode]

    if not episode_files:
        print("Üretilecek bölüm bulunamadı.", file=sys.stderr)
        return 1

    for idx, ep_path in enumerate(episode_files):
        if idx > 0:
            time.sleep(2.0)
        print(f"[{args.lang}] Ses üretiliyor: {ep_path.stem} ...", flush=True)
        manifest = build_episode_audio(ep_path, audio_dir, force=args.force, lang=args.lang)
        mode = str(manifest.get("mode", "files"))
        if mode == "segments":
            seg_count = len(manifest.get("segments", []))
            detail = f"mod: segments ({seg_count} cümle zaman damgası, 1 tam .mp3)"
        else:
            file_count = len(manifest.get("sentences", [])) + 1
            detail = f"mod: files ({file_count} dosya, .{manifest['ext']})"
        print(
            f"  Tamamlandı -> motor: {manifest['engine']}, "
            f"ses: {manifest['voice_name']}, {detail}",
            flush=True,
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
