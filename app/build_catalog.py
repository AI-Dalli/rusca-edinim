from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Dict, List

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app import nlp


def build_catalog(lang: str = "ru") -> Dict[str, object]:
    if lang == "en":
        content_dir = ROOT_DIR / "content" / "en"
        episodes_dir = content_dir / "episodes"
        audio_dir = ROOT_DIR / "audio" / "en"
        content_prefix = "./content/en"
        audio_prefix = "./audio/en"
        default_voice = "Clara"
    else:
        content_dir = ROOT_DIR / "content"
        episodes_dir = content_dir / "episodes"
        audio_dir = ROOT_DIR / "audio"
        content_prefix = "./content"
        audio_prefix = "./audio"
        default_voice = "Aida"

    episodes_meta: List[Dict[str, object]] = []
    lemma_map: Dict[str, str] = {}

    for ep_path in sorted(episodes_dir.glob("*.json")):
        ep_data = json.loads(ep_path.read_text(encoding="utf-8"))
        ep_id = str(ep_data["id"])
        sentences = ep_data.get("sentences", [])
        total_tokens = 0

        for sent in sentences:
            sent_text = str(sent.get("text") or sent.get("ru", ""))
            gloss = sent.get("gloss", {}) if isinstance(sent.get("gloss"), dict) else {}
            tokens = nlp.tokenize_for_lang(sent_text, lang)
            total_tokens += len(tokens)
            for tok in tokens:
                info = gloss.get(tok)
                if isinstance(info, dict) and info.get("lemma"):
                    lemma = nlp.normalize_for_lang(str(info["lemma"]), lang)
                else:
                    lemma = nlp.lemmatize_for_lang(tok, lang)
                if tok and lemma and tok not in lemma_map:
                    lemma_map[tok] = lemma
            for gkey, gval in gloss.items():
                norm_k = nlp.normalize_for_lang(str(gkey), lang)
                if isinstance(gval, dict) and gval.get("lemma"):
                    lemma_map.setdefault(norm_k, nlp.normalize_for_lang(str(gval["lemma"]), lang))

        manifest_path = audio_dir / ep_id / "manifest.json"
        voice_name = default_voice
        audio_engine = "none"
        full_audio_url = ""
        audio_manifest_url = ""
        if manifest_path.is_file():
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            voice_name = str(manifest.get("voice_name", default_voice))
            audio_engine = str(manifest.get("engine", "none"))
            full_file = str(manifest.get("full_file", ""))
            if full_file:
                full_audio_url = f"{audio_prefix}/{ep_id}/{full_file}"
            audio_manifest_url = f"{audio_prefix}/{ep_id}/manifest.json"

        title_primary = str(ep_data.get("title") or ep_data.get("title_ru", ""))
        episodes_meta.append(
            {
                "id": ep_id,
                "number": int(ep_data.get("number", 0)),
                "series": str(ep_data.get("series", "")),
                "series_tr": str(ep_data.get("series_tr", "")),
                "title": title_primary,
                "title_ru": str(ep_data.get("title_ru") or title_primary),
                "title_tr": str(ep_data.get("title_tr", "")),
                "level": str(ep_data.get("level", "")),
                "social_focus": str(ep_data.get("social_focus", "")),
                "sentence_count": len(sentences),
                "word_count": total_tokens,
                "episode_url": f"{content_prefix}/episodes/{ep_path.name}",
                "audio_manifest_url": audio_manifest_url,
                "voice_name": voice_name,
                "audio_engine": audio_engine,
                "full_audio_url": full_audio_url,
            }
        )

    episodes_meta.sort(key=lambda item: int(item["number"]))  # type: ignore[arg-type]

    catalog: Dict[str, object] = {
        "schema_version": 1,
        "lang": lang,
        "youtube_url": f"{content_prefix}/youtube_queue.json",
        "word_audio_manifest_url": f"{audio_prefix}/words/manifest.json",
        "lemma_map_url": f"{content_prefix}/lemma_map.json",
        "episodes": episodes_meta,
    }

    content_dir.mkdir(parents=True, exist_ok=True)
    (content_dir / "catalog.json").write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (content_dir / "lemma_map.json").write_text(
        json.dumps(dict(sorted(lemma_map.items())), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return {
        "episode_count": len(episodes_meta),
        "lemma_map_count": len(lemma_map),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Dil kataloğu ve kök haritasını üret.")
    parser.add_argument("--lang", choices=["ru", "en"], default="ru")
    args = parser.parse_args()
    stats = build_catalog(args.lang)
    print(
        f"[{args.lang}] Katalog oluşturuldu -> {stats['episode_count']} bölüm, "
        f"{stats['lemma_map_count']} kök eşlemesi."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
