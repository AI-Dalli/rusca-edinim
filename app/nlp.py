from __future__ import annotations

import re
from collections import Counter
from typing import Dict, List, Optional

STRESS_CHAR = "\u0301"
CYRILLIC_WORD_RE = re.compile(r"[а-яА-ЯёЁ\u0301]+")
ENGLISH_WORD_RE = re.compile(r"[a-zA-Z]+(?:['’][a-zA-Z]+)?")

_EN_IRREGULAR_LEMMAS: Dict[str, str] = {
    "am": "be", "is": "be", "are": "be", "was": "be", "were": "be", "been": "be", "being": "be",
    "have": "have", "has": "have", "had": "have", "having": "have",
    "do": "do", "does": "do", "did": "do", "done": "do",
    "go": "go", "goes": "go", "went": "go", "gone": "go",
    "say": "say", "says": "say", "said": "say",
    "get": "get", "gets": "get", "got": "get",
    "make": "make", "makes": "make", "made": "make",
    "know": "know", "knows": "know", "knew": "know", "known": "know",
    "think": "think", "thinks": "think", "thought": "think",
    "take": "take", "takes": "take", "took": "take", "taken": "take",
    "see": "see", "sees": "see", "saw": "see", "seen": "see",
    "come": "come", "comes": "come", "came": "come",
    "find": "find", "finds": "find", "found": "find",
    "give": "give", "gives": "give", "gave": "give", "given": "give",
    "tell": "tell", "tells": "tell", "told": "tell",
    "feel": "feel", "feels": "feel", "felt": "feel",
    "leave": "leave", "leaves": "leave", "left": "leave",
    "put": "put", "puts": "put",
    "mean": "mean", "means": "mean", "meant": "mean",
    "keep": "keep", "keeps": "keep", "kept": "keep",
    "let": "let", "lets": "let",
    "begin": "begin", "begins": "begin", "began": "begin", "begun": "begin",
    "stand": "stand", "stands": "stand", "stood": "stand",
    "hear": "hear", "hears": "hear", "heard": "hear",
    "run": "run", "runs": "run", "ran": "run",
    "bring": "bring", "brings": "bring", "brought": "bring",
    "write": "write", "writes": "write", "wrote": "write", "written": "write",
    "sit": "sit", "sits": "sit", "sat": "sit",
    "speak": "speak", "speaks": "speak", "spoke": "speak", "spoken": "speak",
    "read": "read", "reads": "read",
    "pay": "pay", "pays": "pay", "paid": "pay",
    "meet": "meet", "meets": "meet", "met": "meet",
    "buy": "buy", "buys": "buy", "bought": "buy",
    "send": "send", "sends": "send", "sent": "send",
    "fall": "fall", "falls": "fall", "fell": "fall", "fallen": "fall",
    "hide": "hide", "hides": "hide", "hid": "hide", "hidden": "hide",
    "hold": "hold", "holds": "hold", "held": "hold",
    "ring": "ring", "rings": "ring", "rang": "ring", "rung": "ring",
    "understand": "understand", "understands": "understand", "understood": "understand",
    "men": "man", "women": "woman", "people": "person", "children": "child",
    "me": "i", "my": "i", "mine": "i", "myself": "i",
    "him": "he", "his": "he", "himself": "he",
    "her": "she", "hers": "she", "herself": "she",
    "us": "we", "our": "we", "ours": "we", "ourselves": "we",
    "them": "they", "their": "they", "theirs": "they", "themselves": "they",
    "your": "you", "yours": "you", "yourself": "you",
    "its": "it", "itself": "it",
    "won't": "will", "can't": "can", "don't": "do", "doesn't": "do", "didn't": "do",
    "isn't": "be", "aren't": "be", "wasn't": "be", "weren't": "be",
    "i'm": "i", "you're": "you", "we're": "we", "they're": "they",
    "it's": "it", "that's": "that", "there's": "there", "here's": "here", "what's": "what", "who's": "who", "how's": "how",
    "i've": "i", "you've": "you", "we've": "we", "they've": "they",
    "i'll": "i", "you'll": "you", "he'll": "he", "she'll": "she", "we'll": "we", "they'll": "they",
    "i'd": "i", "you'd": "you", "he'd": "he", "she'd": "she", "we'd": "we",
    "haven't": "have", "hasn't": "have", "hadn't": "have",
    "wouldn't": "would", "couldn't": "could", "shouldn't": "should", "let's": "let",
}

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


def normalize_english_word(word: str) -> str:
    """Return lowercase normalized English token keeping intra-word apostrophe."""
    return strip_stress(word).replace("’", "'").replace("‘", "'").lower().strip().strip("'")


def tokenize_english(text: str) -> List[str]:
    """Extract lowercase English word tokens (including contractions) from text."""
    tokens: List[str] = []
    for match in ENGLISH_WORD_RE.finditer(text):
        cleaned = normalize_english_word(match.group(0))
        if cleaned:
            tokens.append(cleaned)
    return tokens


def lemmatize_english(word: str) -> str:
    """Return base lemma (lowercase [a-z]+) of an English word."""
    w = normalize_english_word(word)
    if not w:
        return ""
    if w in _EN_IRREGULAR_LEMMAS:
        return _EN_IRREGULAR_LEMMAS[w]
    for suffix in ("'s", "n't", "'re", "'ve", "'ll", "'d", "'m"):
        if w.endswith(suffix) and len(w) > len(suffix):
            w = w[: -len(suffix)]
            break
    if w in _EN_IRREGULAR_LEMMAS:
        return _EN_IRREGULAR_LEMMAS[w]
    w = re.sub(r"[^a-z]", "", w)
    if not w:
        return ""
    if w in _EN_IRREGULAR_LEMMAS:
        return _EN_IRREGULAR_LEMMAS[w]
    if w.endswith("ies") and len(w) > 4:
        return w[:-3] + "y"
    if w.endswith("ing") and len(w) > 5:
        base = w[:-3]
        if len(base) >= 2 and base[-1] == base[-2]:
            return base[:-1]
        return base
    if w.endswith("ed") and len(w) > 4:
        base = w[:-2]
        if len(base) >= 2 and base[-1] == base[-2]:
            return base[:-1]
        return base
    if w.endswith("es") and len(w) > 4 and w[-3] in "sxzho":
        return w[:-2]
    if w.endswith("s") and len(w) > 3 and not w.endswith(("ss", "us", "is")):
        return w[:-1]
    return w


def normalize_for_lang(word: str, lang: str = "ru") -> str:
    return normalize_english_word(word) if lang == "en" else normalize_word(word)


def tokenize_for_lang(text: str, lang: str = "ru") -> List[str]:
    return tokenize_english(text) if lang == "en" else tokenize_russian(text)


def lemmatize_for_lang(word: str, lang: str = "ru") -> str:
    return lemmatize_english(word) if lang == "en" else lemmatize(word)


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
