from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.tts import build_words_audio


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Bölümlerdeki tüm benzersiz kelimeler için telaffuz seslerini üret."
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
        help="Var olan kelime seslerini yeniden oluştur.",
    )
    args = parser.parse_args()

    if args.lang == "en":
        episodes_dir = ROOT_DIR / "content" / "en" / "episodes"
        audio_dir = ROOT_DIR / "audio" / "en"
    else:
        episodes_dir = ROOT_DIR / "content" / "episodes"
        audio_dir = ROOT_DIR / "audio"

    print(f"[{args.lang}] Kelime telaffuz sesleri üretiliyor...", flush=True)
    manifest = build_words_audio(episodes_dir, audio_dir, force=args.force, lang=args.lang)
    mode = str(manifest.get("mode", ""))
    count = manifest.get("word_count", 0)
    print(
        f"Tamamlandı -> motor: {manifest['engine']}, ses: {manifest['voice_name']}, "
        f"mod: {mode}, kelime sayısı: {count}",
        flush=True,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
