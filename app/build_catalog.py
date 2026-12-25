from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Dict, List

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app import nlp

CONTENT_DIR = ROOT_DIR / "content"
EPISODES_DIR = CONTENT_DIR / "episodes"
AUDIO_DIR = ROOT_DIR / "audio"


def build_catalog() -> Dict[str, object]:
    episodes_meta: List[Dict[str, object]] = []
    lemma_map: Dict[str, str] = {}

    for ep_path in sorted(EPISODES_DIR.glob("*.json")):
        ep_data = json.loads(ep_path.read_text(encoding="utf-8"))
        ep_id = str(ep_data["id"])
        sentences = ep_data.get("sentences", [])
        total_tokens = 0

        for sent in sentences:
            ru_text = str(sent.get("ru", ""))
            gloss = sent.get("gloss", {}) if isinstance(sent.get("gloss"), dict) else {}
            tokens = nlp.tokenize_russian(ru_text)
            total_tokens += len(tokens)
            for tok in tokens:
                info = gloss.get(tok)
                if isinstance(info, dict) and info.get("lemma"):
                    lemma = nlp.normalize_word(str(info["lemma"]))
                else:
                    lemma = nlp.lemmatize(tok)
                if tok and lemma and tok not in lemma_map:
                    lemma_map[tok] = lemma
            for gkey, gval in gloss.items():
                norm_k = nlp.normalize_word(str(gkey))
                if isinstance(gval, dict) and gval.get("lemma"):
                    lemma_map.setdefault(norm_k, nlp.normalize_word(str(gval["lemma"])))

        manifest_path = AUDIO_DIR / ep_id / "manifest.json"
        voice_name = "Aida"
        audio_engine = "none"
        full_audio_url = ""
        audio_manifest_url = ""
        if manifest_path.is_file():
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            voice_name = str(manifest.get("voice_name", "Aida"))
            audio_engine = str(manifest.get("engine", "none"))
            full_file = str(manifest.get("full_file", ""))
            if full_file:
                full_audio_url = f"./audio/{ep_id}/{full_file}"
            audio_manifest_url = f"./audio/{ep_id}/manifest.json"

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
                "sentence_count": len(sentences),
                "word_count": total_tokens,
                "episode_url": f"./content/episodes/{ep_path.name}",
                "audio_manifest_url": audio_manifest_url,
                "voice_name": voice_name,
                "audio_engine": audio_engine,
                "full_audio_url": full_audio_url,
            }
        )

    episodes_meta.sort(key=lambda item: int(item["number"]))  # type: ignore[arg-type]

    catalog: Dict[str, object] = {
        "schema_version": 1,
        "youtube_url": "./content/youtube_queue.json",
        "word_audio_manifest_url": "./audio/words/manifest.json",
        "lemma_map_url": "./content/lemma_map.json",
        "episodes": episodes_meta,
    }

    (CONTENT_DIR / "catalog.json").write_text(
        json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (CONTENT_DIR / "lemma_map.json").write_text(
        json.dumps(dict(sorted(lemma_map.items())), ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return {
        "episode_count": len(episodes_meta),
        "lemma_map_count": len(lemma_map),
    }


def main() -> int:
    stats = build_catalog()
    print(
        f"Katalog oluşturuldu -> {stats['episode_count']} bölüm, "
        f"{stats['lemma_map_count']} kök eşlemesi."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
