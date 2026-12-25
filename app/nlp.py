from __future__ import annotations

import re
from collections import Counter
from typing import Dict, List, Optional

STRESS_CHAR = "\u0301"
CYRILLIC_WORD_RE = re.compile(r"[а-яА-ЯёЁ\u0301]+")

_MORPH_ANALYZER: Optional[object] = None
_MORPH_TRIED = False


def strip_stress(text: str) -> str:
    """Remove combining acute accent marks used for Russian stress notation."""
    return text.replace(STRESS_CHAR, "")


def normalize_word(word: str) -> str:
    """Return unstressed lowercase Russian token."""
    return strip_stress(word).lower().strip()


def tokenize_russian(text: str) -> List[str]:
    """Extract unstressed lowercase Russian word tokens from text."""
    tokens: List[str] = []
    for match in CYRILLIC_WORD_RE.finditer(text):
        cleaned = normalize_word(match.group(0))
        if cleaned:
            tokens.append(cleaned)
    return tokens


def _get_morph() -> Optional[object]:
    global _MORPH_ANALYZER, _MORPH_TRIED
    if _MORPH_TRIED:
        return _MORPH_ANALYZER
    _MORPH_TRIED = True
    try:
        import pymorphy3  # type: ignore

        _MORPH_ANALYZER = pymorphy3.MorphAnalyzer()
    except Exception:
        _MORPH_ANALYZER = None
    return _MORPH_ANALYZER


def lemmatize(word: str) -> str:
    """Return dictionary/base form (lemma) of a Russian word."""
    cleaned = normalize_word(word)
    if not cleaned:
        return ""
    morph = _get_morph()
    if morph is not None:
        try:
            parses = morph.parse(cleaned)  # type: ignore[attr-defined]
            if parses:
                return str(parses[0].normal_form).lower()
        except Exception:
            pass
    return cleaned


def analyze_text_coverage(text: str, word_status_map: Dict[str, str]) -> Dict[str, object]:
    """Measure coverage using Doruk's repeated-token 100-word test logic.

    Every token occurrence counts toward total_tokens, and each token is
    classified by its lemma status ('known', 'learning', or 'new').
    """
    tokens = tokenize_russian(text)
    total_tokens = len(tokens)
    if total_tokens == 0:
        return {
            "total_tokens": 0,
            "unique_lemmas": 0,
            "known_tokens": 0,
            "learning_tokens": 0,
            "new_tokens": 0,
            "known_pct": 0.0,
            "familiar_pct": 0.0,
            "verdict_tr": "Rusça metin bulunamadı. Kiril harfleriyle bir parça yapıştır.",
            "verdict_level": "empty",
            "top_unknown_lemmas": [],
        }

    known_tokens = 0
    learning_tokens = 0
    new_tokens = 0
    unique_lemmas = set()
    unknown_counter: Counter[str] = Counter()

    for token in tokens:
        lemma = lemmatize(token)
        unique_lemmas.add(lemma)
        status = word_status_map.get(lemma, "new")
        if status == "known":
            known_tokens += 1
        elif status == "learning":
            learning_tokens += 1
        else:
            new_tokens += 1
            unknown_counter[lemma] += 1

    known_pct = round((known_tokens / total_tokens) * 100.0, 1)
    familiar_pct = round(((known_tokens + learning_tokens) / total_tokens) * 100.0, 1)

    if known_pct >= 97.0:
        verdict_tr = (
            "İdeal akış aralığı (%97+). Çevirisiz ve sözlüksüz okuma/dinleme için çok uygun."
        )
        verdict_level = "ideal"
    elif known_pct >= 95.0:
        verdict_tr = (
            "Sınır bölge (%95–96,9). Anlaşılabilir ama biraz zorlayabilir; "
            "sesli takip veya gerekirse kısa bağlam desteği iyi olur."
        )
        verdict_level = "borderline"
    else:
        verdict_tr = (
            "Tek dilli okuma için ağır (<%95). Şimdilik çevirili + sesli "
            "Seviye 1 modunda tüket veya daha sade içerik seç."
        )
        verdict_level = "heavy"

    top_unknown = [
        {"lemma": lemma, "count": count}
        for lemma, count in unknown_counter.most_common(20)
    ]

    return {
        "total_tokens": total_tokens,
        "unique_lemmas": len(unique_lemmas),
        "known_tokens": known_tokens,
        "learning_tokens": learning_tokens,
        "new_tokens": new_tokens,
        "known_pct": known_pct,
        "familiar_pct": familiar_pct,
        "verdict_tr": verdict_tr,
        "verdict_level": verdict_level,
        "top_unknown_lemmas": top_unknown,
    }
