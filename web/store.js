import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  setDoc,
  writeBatch,
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

import { firebaseConfig, firebaseEnabled } from "./firebase-config.js?v=20261231a";

const ASSET_VERSION = "20261231a";
const ACTIVE_LANG_KEY = "edinim_active_lang";
const STRESS_RE = /\u0301/g;
const CYRILLIC_WORD_RE = /[а-яА-ЯёЁ\u0301]+/g;
const CYRILLIC_CHAR_RE = /[а-яА-ЯёЁ]/;
const ENGLISH_WORD_RE = /[a-zA-Z]+(?:['’][a-zA-Z]+)?/g;
const VALID_STATUSES = new Set(["new", "learning", "known"]);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const LANG_SETTINGS = {
  ru: {
    lang: "ru",
    defaultGoalMin: 45,
    videoGoalMin: 20,
    catalogUrl: "./content/catalog.json",
    audioBase: "./audio",
    guestKey: "rusca_edinim_guest_v1",
    cloudCachePrefix: "rusca_edinim_cloud_cache_",
    collections: {
      profile: "profile",
      words: "words",
      daily: "daily",
      runs: "episode_runs",
      videos: "video_logs",
      notes: "notes",
    },
    voiceName: "Aida",
    defaultMode: "bilingual",
  },
  en: {
    lang: "en",
    defaultGoalMin: 25,
    videoGoalMin: 10,
    catalogUrl: "./content/en/catalog.json",
    audioBase: "./audio/en",
    guestKey: "rusca_edinim_en_guest_v1",
    cloudCachePrefix: "rusca_edinim_en_cloud_cache_",
    collections: {
      profile: "en_profile",
      words: "en_words",
      daily: "en_daily",
      runs: "en_episode_runs",
      videos: "en_video_logs",
      notes: "en_notes",
    },
    voiceName: "Clara",
    defaultMode: "flow",
  },
};

const EN_IRREGULAR_LEMMAS = {
  am: "be", is: "be", are: "be", was: "be", were: "be", been: "be", being: "be",
  have: "have", has: "have", had: "have", having: "have",
  do: "do", does: "do", did: "do", done: "do",
  go: "go", goes: "go", went: "go", gone: "go",
  say: "say", says: "say", said: "say",
  get: "get", gets: "get", got: "get",
  make: "make", makes: "make", made: "make",
  know: "know", knows: "know", knew: "know", known: "know",
  think: "think", thinks: "think", thought: "think",
  take: "take", takes: "take", took: "take", taken: "take",
  see: "see", sees: "see", saw: "see", seen: "see",
  come: "come", comes: "come", came: "come",
  find: "find", finds: "find", found: "find",
  give: "give", gives: "give", gave: "give", given: "give",
  tell: "tell", tells: "tell", told: "tell",
  feel: "feel", feels: "feel", felt: "feel",
  leave: "leave", leaves: "leave", left: "leave",
  put: "put", puts: "put",
  mean: "mean", means: "mean", meant: "mean",
  keep: "keep", keeps: "keep", kept: "keep",
  let: "let", lets: "let",
  begin: "begin", begins: "begin", began: "begin", begun: "begin",
  stand: "stand", stands: "stand", stood: "stand",
  hear: "hear", hears: "hear", heard: "hear",
  run: "run", runs: "run", ran: "run",
  bring: "bring", brings: "bring", brought: "bring",
  write: "write", writes: "write", wrote: "write", written: "write",
  sit: "sit", sits: "sit", sat: "sit",
  speak: "speak", speaks: "speak", spoke: "speak", spoken: "speak",
  read: "read", reads: "read",
  pay: "pay", pays: "pay", paid: "pay",
  meet: "meet", meets: "meet", met: "meet",
  buy: "buy", buys: "buy", bought: "buy",
  send: "send", sends: "send", sent: "send",
  fall: "fall", falls: "fall", fell: "fall", fallen: "fall",
  hide: "hide", hides: "hide", hid: "hide", hidden: "hide",
  hold: "hold", holds: "hold", held: "hold",
  ring: "ring", rings: "ring", rang: "ring", rung: "ring",
  understand: "understand", understands: "understand", understood: "understand",
  men: "man", women: "woman", people: "person", children: "child",
  me: "i", my: "i", mine: "i", myself: "i",
  him: "he", his: "he", himself: "he",
  her: "she", hers: "she", herself: "she",
  us: "we", our: "we", ours: "we", ourselves: "we",
  them: "they", their: "they", theirs: "they", themselves: "they",
  your: "you", yours: "you", yourself: "you",
  its: "it", itself: "it",
  "won't": "will", "can't": "can", "don't": "do", "doesn't": "do", "didn't": "do",
  "isn't": "be", "aren't": "be", "wasn't": "be", "weren't": "be",
  "i'm": "i", "you're": "you", "we're": "we", "they're": "they",
  "it's": "it", "that's": "that", "there's": "there", "here's": "here",
  "what's": "what", "who's": "who", "how's": "how",
  "i've": "i", "you've": "you", "we've": "we", "they've": "they",
  "i'll": "i", "you'll": "you", "he'll": "he", "she'll": "she", "we'll": "we", "they'll": "they",
  "i'd": "i", "you'd": "you", "he'd": "he", "she'd": "she", "we'd": "we",
  "haven't": "have", "hasn't": "have", "hadn't": "have",
  "wouldn't": "would", "couldn't": "could", "shouldn't": "should", "let's": "let",
};

let fbApp = null;
let fbAuth = null;
let fbDb = null;

if (firebaseEnabled) {
  try {
    fbApp = initializeApp(firebaseConfig);
    fbAuth = getAuth(fbApp);
    try {
      fbDb = initializeFirestore(fbApp, {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      });
    } catch (_cacheErr) {
      fbDb = getFirestore(fbApp);
    }
  } catch (_initErr) {
    fbApp = null;
    fbAuth = null;
    fbDb = null;
  }
}

function withAssetVersion(url) {
  if (!url) return "";
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}v=${ASSET_VERSION}`;
}

export function stripStress(text) {
  return String(text || "").replace(STRESS_RE, "");
}

export function normalizeWord(word, lang = "ru") {
  const base = stripStress(word).toLowerCase().trim();
  if (lang === "en") {
    return base.replaceAll("’", "'").replaceAll("‘", "'").replace(/^'+|'+$/g, "");
  }
  return base;
}

function lemmatizeEnglishJs(word) {
  let w = normalizeWord(word, "en");
  if (!w) return "";
  if (EN_IRREGULAR_LEMMAS[w]) return EN_IRREGULAR_LEMMAS[w];
  for (const suffix of ["'s", "n't", "'re", "'ve", "'ll", "'d", "'m"]) {
    if (w.endsWith(suffix) && w.length > suffix.length) {
      w = w.slice(0, -suffix.length);
      break;
    }
  }
  if (EN_IRREGULAR_LEMMAS[w]) return EN_IRREGULAR_LEMMAS[w];
  w = w.replace(/[^a-z]/g, "");
  if (!w) return "";
  if (EN_IRREGULAR_LEMMAS[w]) return EN_IRREGULAR_LEMMAS[w];
  if (w.endsWith("ies") && w.length > 4) return w.slice(0, -3) + "y";
  if (w.endsWith("ing") && w.length > 5) {
    const base = w.slice(0, -3);
    if (base.length >= 2 && base[base.length - 1] === base[base.length - 2]) {
      return base.slice(0, -1);
    }
    return base;
  }
  if (w.endsWith("ed") && w.length > 4) {
    const base = w.slice(0, -2);
    if (base.length >= 2 && base[base.length - 1] === base[base.length - 2]) {
      return base.slice(0, -1);
    }
    return base;
  }
  if (w.endsWith("es") && w.length > 4 && "sxzho".includes(w[w.length - 3])) {
    return w.slice(0, -2);
  }
  if (w.endsWith("s") && w.length > 3 && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) {
    return w.slice(0, -1);
  }
  return w;
}

export function tokenizeRussian(text) {
  const out = [];
  const src = String(text || "");
  CYRILLIC_WORD_RE.lastIndex = 0;
  let match;
  while ((match = CYRILLIC_WORD_RE.exec(src)) !== null) {
    const cleaned = normalizeWord(match[0], "ru");
    if (cleaned) out.push(cleaned);
  }
  return out;
}

export function tokenizeEnglish(text) {
  const out = [];
  const src = String(text || "");
  ENGLISH_WORD_RE.lastIndex = 0;
  let match;
  while ((match = ENGLISH_WORD_RE.exec(src)) !== null) {
    const cleaned = normalizeWord(match[0], "en");
    if (cleaned) out.push(cleaned);
  }
  return out;
}

export function tokenizeText(text, lang = "ru") {
  return lang === "en" ? tokenizeEnglish(text) : tokenizeRussian(text);
}

function nowIso() {
  return new Date().toISOString().slice(0, 19) + "Z";
}

function todayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function clampInt(val, minVal, maxVal) {
  const n = Math.floor(Number(val) || 0);
  return Math.max(minVal, Math.min(maxVal, n));
}

function clipStr(val, maxLen) {
  return String(val || "").trim().slice(0, maxLen);
}

function emptyProgress(lang = "ru") {
  const cfg = LANG_SETTINGS[lang] || LANG_SETTINGS.ru;
  return {
    profile: {
      goalMin: cfg.defaultGoalMin,
      schemaVersion: 1,
      updatedAt: nowIso(),
    },
    words: {},
    daily: {},
    episode_runs: [],
    video_logs: [],
    notes: [],
  };
}

function emptyAssets(lang = "ru") {
  const cfg = LANG_SETTINGS[lang] || LANG_SETTINGS.ru;
  return {
    loaded: false,
    catalog: null,
    youtubeQueue: { tip_tr: "", playlists: [], videos: [] },
    lemmaMap: {},
    wordAudio: {
      mode: "browser-tts",
      engine: "browser-tts",
      voice_name: cfg.voiceName,
      sprite_url: "",
      cues: {},
    },
    episodeCache: new Map(),
    episodePlainTextCache: new Map(),
  };
}

function hasAnyProgress(prog) {
  if (!prog) return false;
  return (
    Object.keys(prog.words || {}).length > 0 ||
    Object.keys(prog.daily || {}).length > 0 ||
    (prog.episode_runs || []).length > 0 ||
    (prog.video_logs || []).length > 0 ||
    (prog.notes || []).length > 0
  );
}

function loadJsonStorage(key, lang = "ru") {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return {
      profile: parsed.profile || emptyProgress(lang).profile,
      words: parsed.words && typeof parsed.words === "object" ? parsed.words : {},
      daily: parsed.daily && typeof parsed.daily === "object" ? parsed.daily : {},
      episode_runs: Array.isArray(parsed.episode_runs) ? parsed.episode_runs : [],
      video_logs: Array.isArray(parsed.video_logs) ? parsed.video_logs : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
    };
  } catch (_err) {
    return null;
  }
}

function saveJsonStorage(key, prog) {
  try {
    localStorage.setItem(key, JSON.stringify(prog));
  } catch (_err) {
    // Ignore storage quota errors
  }
}

function safeDocId(raw) {
  const s = clipStr(raw, 60).replaceAll("/", "_");
  return s || "item";
}

function hasCyrillicWordKeys(payload) {
  if (!payload || typeof payload !== "object") return false;
  const wordKeys = payload.words && typeof payload.words === "object" ? Object.keys(payload.words) : [];
  if (wordKeys.some((k) => CYRILLIC_CHAR_RE.test(k))) return true;
  if (Array.isArray(payload.learning_words_top)) {
    if (payload.learning_words_top.some((w) => w && CYRILLIC_CHAR_RE.test(String(w.lemma || "")))) return true;
  }
  const runs = Array.isArray(payload.episode_runs) ? payload.episode_runs : [];
  if (runs.some((r) => r && String(r.episode_id || "").startsWith("ep"))) return true;
  return false;
}

function translateAuthError(err) {
  const code = (err && err.code) || "";
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") {
    return "E-posta veya şifre hatalı.";
  }
  if (code === "auth/email-already-in-use") {
    return "Bu e-posta ile zaten bir hesap var. Giriş Yap sekmesini dene.";
  }
  if (code === "auth/weak-password") {
    return "Şifre en az 6 karakter olmalı.";
  }
  if (code === "auth/invalid-email") {
    return "Geçerli bir e-posta adresi gir.";
  }
  if (code === "auth/network-request-failed") {
    return "İnternet bağlantısı kurulamadı. Çevrimdışı modda devam edebilirsin.";
  }
  if (code === "auth/too-many-requests") {
    return "Çok fazla deneme yapıldı. Birkaç dakika sonra tekrar dene.";
  }
  if (code === "auth/operation-not-allowed") {
    return "Firebase Console'da E-posta/Şifre girişi henüz açılmamış görünüyor.";
  }
  return (err && err.message) || "Giriş işlemi başarısız oldu.";
}

class AppStore {
  constructor() {
    const savedLang = localStorage.getItem(ACTIVE_LANG_KEY);
    this.lang = savedLang === "en" ? "en" : "ru";
    this.assetsByLang = {
      ru: emptyAssets("ru"),
      en: emptyAssets("en"),
    };
    this.progressByLang = {
      ru: loadJsonStorage(LANG_SETTINGS.ru.guestKey, "ru") || emptyProgress("ru"),
      en: loadJsonStorage(LANG_SETTINGS.en.guestKey, "en") || emptyProgress("en"),
    };

    this.currentUser = null;
    this.authListeners = new Set();
    this.cloudStatus = "guest";
    this.lastSyncError = "";
  }

  get cfg() {
    return LANG_SETTINGS[this.lang] || LANG_SETTINGS.ru;
  }

  get assets() {
    return this.assetsByLang[this.lang];
  }

  get progress() {
    return this.progressByLang[this.lang];
  }

  set progress(val) {
    this.progressByLang[this.lang] = val;
  }

  getLangConfig(lang = this.lang) {
    return LANG_SETTINGS[lang] || LANG_SETTINGS.ru;
  }

  async setLanguage(lang) {
    const next = lang === "en" ? "en" : "ru";
    this.lang = next;
    try {
      localStorage.setItem(ACTIVE_LANG_KEY, next);
    } catch (_err) {
      // Ignore storage write error
    }
    if (!this.assetsByLang[next].loaded) {
      await this.loadStaticAssets(next);
    }
    return this.getAppState();
  }

  async loadStaticAssets(lang = this.lang) {
    const targetLang = lang === "en" ? "en" : "ru";
    const cfg = LANG_SETTINGS[targetLang];
    const bucket = this.assetsByLang[targetLang];

    const catRes = await fetch(withAssetVersion(cfg.catalogUrl), { cache: "no-store" });
    if (!catRes.ok) throw new Error(`${cfg.catalogUrl} yüklenemedi`);
    bucket.catalog = await catRes.json();

    const [ytData, lemmaData, wordManifest] = await Promise.all([
      fetch(withAssetVersion(bucket.catalog.youtube_url), { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { tip_tr: "", playlists: [], videos: [] }))
        .catch(() => ({ tip_tr: "", playlists: [], videos: [] })),
      fetch(withAssetVersion(bucket.catalog.lemma_map_url), { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({})),
      fetch(withAssetVersion(bucket.catalog.word_audio_manifest_url), { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]);

    bucket.youtubeQueue = ytData;
    bucket.lemmaMap = lemmaData || {};
    if (wordManifest && wordManifest.mode === "sprite" && wordManifest.sprite_file) {
      const resolvedCues = {};
      Object.entries(wordManifest.cues || {}).forEach(([k, c]) => {
        if (c && typeof c === "object") {
          const file = String(c.file || wordManifest.sprite_file);
          resolvedCues[k] = {
            start: Number(c.start || 0),
            end: Number(c.end || 0),
            url: withAssetVersion(`${cfg.audioBase}/words/${file}`),
          };
        }
      });
      bucket.wordAudio = {
        mode: "sprite",
        engine: String(wordManifest.engine || "edge-tts"),
        voice_name: String(wordManifest.voice_name || cfg.voiceName),
        sprite_url: withAssetVersion(`${cfg.audioBase}/words/${wordManifest.sprite_file}`),
        cues: resolvedCues,
      };
    }

    const eps = (bucket.catalog && bucket.catalog.episodes) || [];
    await Promise.all(
      eps.map((ep) => this.loadEpisode(ep.id, targetLang).catch(() => null))
    );
    bucket.loaded = true;
  }

  async loadEpisode(epId, lang = this.lang) {
    const targetLang = lang === "en" ? "en" : "ru";
    const cfg = LANG_SETTINGS[targetLang];
    const bucket = this.assetsByLang[targetLang];

    if (bucket.episodeCache.has(epId)) {
      const cached = bucket.episodeCache.get(epId);
      return {
        episode: cached.episode,
        audio: cached.audio,
        coverage: this.analyzeText(bucket.episodePlainTextCache.get(epId) || "", targetLang),
        word_statuses: this.getWordStatusMap(targetLang),
      };
    }

    const meta = ((bucket.catalog && bucket.catalog.episodes) || []).find((e) => e.id === epId);
    if (!meta) throw new Error("Bölüm bulunamadı");

    const epData = await fetch(withAssetVersion(meta.episode_url), { cache: "no-store" }).then((r) => {
      if (!r.ok) throw new Error("Bölüm JSON yüklenemedi");
      return r.json();
    });

    let audioInfo = null;
    if (meta.audio_manifest_url) {
      try {
        const amRes = await fetch(withAssetVersion(meta.audio_manifest_url), { cache: "no-store" });
        if (amRes.ok) {
          const manifest = await amRes.json();
          const fullFile = manifest.full_file || "";
          const sents = Array.isArray(manifest.sentences) ? manifest.sentences : [];
          audioInfo = {
            voice_name: manifest.voice_name || cfg.voiceName,
            engine: manifest.engine || "unknown",
            mode: manifest.mode || "files",
            ext: manifest.ext || "mp3",
            full_url: fullFile ? withAssetVersion(`${cfg.audioBase}/${epId}/${fullFile}`) : "",
            segments: Array.isArray(manifest.segments) ? manifest.segments : [],
            sentence_urls: sents.map((name) => withAssetVersion(`${cfg.audioBase}/${epId}/${name}`)),
          };
        }
      } catch (_err) {
        audioInfo = null;
      }
    }

    const plainText = (epData.sentences || []).map((s) => s.text || s.ru || "").join("\n");
    bucket.episodePlainTextCache.set(epId, plainText);
    bucket.episodeCache.set(epId, { episode: epData, audio: audioInfo });

    return {
      episode: epData,
      audio: audioInfo,
      coverage: this.analyzeText(plainText, targetLang),
      word_statuses: this.getWordStatusMap(targetLang),
    };
  }

  getWordStatusMap(lang = this.lang) {
    const out = {};
    const words = (this.progressByLang[lang] && this.progressByLang[lang].words) || {};
    Object.keys(words).forEach((k) => {
      out[k] = words[k].status || "new";
    });
    return out;
  }

  getLemma(word, lang = this.lang) {
    const clean = normalizeWord(word, lang);
    const map = (this.assetsByLang[lang] && this.assetsByLang[lang].lemmaMap) || {};
    if (map[clean]) return map[clean];
    return lang === "en" ? lemmatizeEnglishJs(clean) : clean;
  }

  analyzeText(text, lang = this.lang) {
    const tokens = tokenizeText(text, lang);
    const totalTokens = tokens.length;
    if (totalTokens === 0) {
      return {
        total_tokens: 0,
        unique_lemmas: 0,
        known_tokens: 0,
        learning_tokens: 0,
        new_tokens: 0,
        known_pct: 0.0,
        familiar_pct: 0.0,
        verdict_tr:
          lang === "en"
            ? "İngilizce metin bulunamadı. Latin harfleriyle bir parça yapıştır."
            : "Rusça metin bulunamadı. Kiril harfleriyle bir parça yapıştır.",
        verdict_level: "empty",
        top_unknown_lemmas: [],
      };
    }

    const statusMap = this.getWordStatusMap(lang);
    const uniqueLemmas = new Set();
    const unknownCounts = new Map();
    let knownTokens = 0;
    let learningTokens = 0;
    let newTokens = 0;

    for (const tok of tokens) {
      const lemma = this.getLemma(tok, lang);
      uniqueLemmas.add(lemma);
      const status = statusMap[lemma] || "new";
      if (status === "known") {
        knownTokens += 1;
      } else if (status === "learning") {
        learningTokens += 1;
      } else {
        newTokens += 1;
        unknownCounts.set(lemma, (unknownCounts.get(lemma) || 0) + 1);
      }
    }

    const knownPct = Math.round((knownTokens / totalTokens) * 1000) / 10;
    const familiarPct = Math.round(((knownTokens + learningTokens) / totalTokens) * 1000) / 10;

    let verdictTr = "";
    let verdictLevel = "heavy";
    if (knownPct >= 97.0) {
      verdictTr = "İdeal akış aralığı (%97+). Çevirisiz ve sözlüksüz okuma/dinleme için çok uygun.";
      verdictLevel = "ideal";
    } else if (knownPct >= 95.0) {
      verdictTr = "Sınır bölge (%95–96,9). Anlaşılabilir ama biraz zorlayabilir; sesli takip veya kısa bağlam desteği iyi olur.";
      verdictLevel = "borderline";
    } else {
      verdictTr = "Tek dilli okuma için ağır (<%95). Şimdilik sesli destekle oku ve gerçekten zorlandığın kelimeleri sözlüğe ekle.";
      verdictLevel = "heavy";
    }

    const topUnknown = Array.from(unknownCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 20)
      .map(([lemma, count]) => ({ lemma, count }));

    return {
      total_tokens: totalTokens,
      unique_lemmas: uniqueLemmas.size,
      known_tokens: knownTokens,
      learning_tokens: learningTokens,
      new_tokens: newTokens,
      known_pct: knownPct,
      familiar_pct: familiarPct,
      verdict_tr: verdictTr,
      verdict_level: verdictLevel,
      top_unknown_lemmas: topUnknown,
    };
  }

  getWordsGrouped(lang = this.lang) {
    const prog = this.progressByLang[lang] || emptyProgress(lang);
    const grouped = { learning: [], known: [], new: [] };
    const all = Object.values(prog.words || {});
    all.sort(
      (a, b) =>
        (b.clicks || 0) - (a.clicks || 0) ||
        (b.encounters || 0) - (a.encounters || 0) ||
        String(a.lemma).localeCompare(String(b.lemma))
    );
    for (const w of all) {
      const status = VALID_STATUSES.has(w.status) ? w.status : "new";
      grouped[status].push({
        lemma: String(w.lemma || ""),
        status,
        encounters: Number(w.encounters || 0),
        clicks: Number(w.clicks || 0),
        sample_tr: String(w.sample_tr || ""),
        last_seen: String(w.last_seen || ""),
      });
    }
    return grouped;
  }

  getSummary(lang = this.lang) {
    const cfg = LANG_SETTINGS[lang] || LANG_SETTINGS.ru;
    const prog = this.progressByLang[lang] || emptyProgress(lang);
    const day = todayStr();
    const todayRec = (prog.daily && prog.daily[day]) || { reading_sec: 0, video_sec: 0 };
    const readingSecToday = Number(todayRec.reading_sec || 0);
    const videoSecToday = Number(todayRec.video_sec || 0);

    let totalSec = 0;
    let activeDays = 0;
    Object.values(prog.daily || {}).forEach((rec) => {
      const s = Number(rec.reading_sec || 0) + Number(rec.video_sec || 0);
      totalSec += s;
      if (s > 0) activeDays += 1;
    });

    const grouped = this.getWordsGrouped(lang);
    const epRuns = {};
    const sortedRuns = [...(prog.episode_runs || [])].sort((a, b) =>
      String(a.created_at || "").localeCompare(String(b.created_at || ""))
    );
    for (const r of sortedRuns) {
      const id = String(r.episode_id || "");
      if (!id) continue;
      if (!epRuns[id]) {
        epRuns[id] = { runs: 0, last_difficulty: "", last_pass_mode: "", last_at: "" };
      }
      epRuns[id].runs += 1;
      epRuns[id].last_difficulty = String(r.difficulty || "");
      epRuns[id].last_pass_mode = String(r.pass_mode || "");
      epRuns[id].last_at = String(r.created_at || "");
    }

    const videoWatches = {};
    for (const v of prog.video_logs || []) {
      const vid = String(v.video_id || "");
      if (!vid) continue;
      if (!videoWatches[vid]) {
        videoWatches[vid] = { watches: 0, last_at: "" };
      }
      videoWatches[vid].watches += 1;
      if (String(v.created_at || "") > videoWatches[vid].last_at) {
        videoWatches[vid].last_at = String(v.created_at || "");
      }
    }

    const recentNotes = [...(prog.notes || [])]
      .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
      .slice(0, 15);

    const goalMin = clampInt(
      (prog.profile && prog.profile.goalMin) || cfg.defaultGoalMin,
      1,
      600
    );

    return {
      today: {
        day,
        reading_sec: readingSecToday,
        video_sec: videoSecToday,
        reading_min: Math.round((readingSecToday / 60) * 10) / 10,
        video_min: Math.round((videoSecToday / 60) * 10) / 10,
        total_min: Math.round(((readingSecToday + videoSecToday) / 60) * 10) / 10,
        goal_min: goalMin,
      },
      lifetime: {
        total_sec: totalSec,
        total_hours: Math.round((totalSec / 3600) * 100) / 100,
        active_days: activeDays,
      },
      words: {
        known: grouped.known.length,
        learning: grouped.learning.length,
        total_seen: grouped.known.length + grouped.learning.length,
      },
      episode_runs: epRuns,
      video_watches: videoWatches,
      recent_notes: recentNotes,
    };
  }

  getAppState() {
    const lang = this.lang;
    const bucket = this.assetsByLang[lang];
    const summary = this.getSummary(lang);
    const epRuns = summary.episode_runs || {};
    const vidWatches = summary.video_watches || {};

    const episodesMeta = ((bucket.catalog && bucket.catalog.episodes) || []).map((ep) => {
      const plain = bucket.episodePlainTextCache.get(ep.id) || "";
      const cov = plain
        ? this.analyzeText(plain, lang)
        : { known_pct: 0, familiar_pct: 0, total_tokens: ep.word_count || 0 };
      const runInfo = epRuns[ep.id] || { runs: 0, last_difficulty: "", last_pass_mode: "" };
      return {
        ...ep,
        known_pct: cov.known_pct,
        familiar_pct: cov.familiar_pct,
        word_count: cov.total_tokens || ep.word_count || 0,
        runs: runInfo.runs,
        last_difficulty: runInfo.last_difficulty,
        last_pass_mode: runInfo.last_pass_mode,
      };
    });

    const enrichedVideos = ((bucket.youtubeQueue && bucket.youtubeQueue.videos) || []).map((vid) => {
      const wi = vidWatches[vid.id] || { watches: 0, last_at: "" };
      return { ...vid, watches: wi.watches, last_at: wi.last_at };
    });

    return {
      lang,
      summary,
      episodes: episodesMeta,
      youtube: {
        tip_tr: (bucket.youtubeQueue && bucket.youtubeQueue.tip_tr) || "",
        playlists: (bucket.youtubeQueue && bucket.youtubeQueue.playlists) || [],
        videos: enrichedVideos,
      },
      words_grouped: this.getWordsGrouped(lang),
      word_audio: bucket.wordAudio,
      auth: {
        enabled: Boolean(fbAuth && fbDb),
        user: this.currentUser
          ? { uid: this.currentUser.uid, email: this.currentUser.email || "" }
          : null,
        cloud_status: this.cloudStatus,
        last_error: this.lastSyncError,
      },
    };
  }

  _persistLocal(lang = this.lang) {
    const cfg = LANG_SETTINGS[lang] || LANG_SETTINGS.ru;
    const prog = this.progressByLang[lang];
    if (this.currentUser) {
      saveJsonStorage(cfg.cloudCachePrefix + this.currentUser.uid, prog);
    } else {
      saveJsonStorage(cfg.guestKey, prog);
    }
  }

  _sanitizedWordDoc(w) {
    const lemma = safeDocId(clipStr(w.lemma, 60));
    const status = VALID_STATUSES.has(w.status) ? w.status : "learning";
    return {
      lemma,
      status,
      encounters: clampInt(w.encounters, 0, 100000),
      clicks: clampInt(w.clicks, 0, 100000),
      sample_tr: clipStr(w.sample_tr, 300),
      last_seen: clipStr(w.last_seen || nowIso(), 64),
    };
  }

  _sanitizedDailyDoc(dayKey, rec) {
    const day = DAY_RE.test(dayKey) ? dayKey : todayStr();
    return {
      day,
      reading_sec: clampInt(rec.reading_sec, 0, 86400),
      video_sec: clampInt(rec.video_sec, 0, 86400),
      updatedAt: clipStr(rec.updatedAt || nowIso(), 64),
    };
  }

  async _syncProfileDoc(lang = this.lang) {
    if (!this.currentUser || !fbDb) return;
    const cfg = LANG_SETTINGS[lang] || LANG_SETTINGS.ru;
    const prog = this.progressByLang[lang];
    const uid = this.currentUser.uid;
    const profileDoc = {
      goalMin: clampInt(
        (prog.profile && prog.profile.goalMin) || cfg.defaultGoalMin,
        1,
        600
      ),
      schemaVersion: 1,
      updatedAt: nowIso(),
    };
    prog.profile = profileDoc;
    await setDoc(doc(fbDb, "users", uid, cfg.collections.profile, "main"), profileDoc, { merge: true });
  }

  async _loadCloudProgress(uid, lang = this.lang) {
    const cfg = LANG_SETTINGS[lang] || LANG_SETTINGS.ru;
    const c = cfg.collections;
    const [profileSnap, wordsSnap, dailySnap, runsSnap, vidsSnap, notesSnap] = await Promise.all([
      getDoc(doc(fbDb, "users", uid, c.profile, "main")),
      getDocs(collection(fbDb, "users", uid, c.words)),
      getDocs(collection(fbDb, "users", uid, c.daily)),
      getDocs(collection(fbDb, "users", uid, c.runs)),
      getDocs(collection(fbDb, "users", uid, c.videos)),
      getDocs(collection(fbDb, "users", uid, c.notes)),
    ]);

    const prog = emptyProgress(lang);
    if (profileSnap.exists()) {
      prog.profile = { ...prog.profile, ...profileSnap.data() };
    }
    wordsSnap.forEach((d) => {
      const data = d.data();
      prog.words[d.id] = { ...data, lemma: String(data.lemma || d.id) };
    });
    dailySnap.forEach((d) => {
      const data = d.data();
      prog.daily[d.id] = { ...data, day: String(data.day || d.id) };
    });
    runsSnap.forEach((d) => {
      prog.episode_runs.push({ id: d.id, ...d.data() });
    });
    vidsSnap.forEach((d) => {
      prog.video_logs.push({ id: d.id, ...d.data() });
    });
    notesSnap.forEach((d) => {
      prog.notes.push({ id: d.id, ...d.data() });
    });
    return prog;
  }

  async _uploadFullProgress(uid, prog, lang = this.lang) {
    const cfg = LANG_SETTINGS[lang] || LANG_SETTINGS.ru;
    const c = cfg.collections;
    const batchOps = [];
    const profileDoc = {
      goalMin: clampInt(
        (prog.profile && prog.profile.goalMin) || cfg.defaultGoalMin,
        1,
        600
      ),
      schemaVersion: 1,
      updatedAt: nowIso(),
    };
    batchOps.push([doc(fbDb, "users", uid, c.profile, "main"), profileDoc]);

    Object.entries(prog.words || {}).forEach(([k, w]) => {
      const clean = this._sanitizedWordDoc({ ...w, lemma: k });
      batchOps.push([doc(fbDb, "users", uid, c.words, clean.lemma), clean]);
    });
    Object.entries(prog.daily || {}).forEach(([dayKey, rec]) => {
      const clean = this._sanitizedDailyDoc(dayKey, rec);
      batchOps.push([doc(fbDb, "users", uid, c.daily, clean.day), clean]);
    });

    for (let i = 0; i < batchOps.length; i += 400) {
      const batch = writeBatch(fbDb);
      for (const [ref, data] of batchOps.slice(i, i + 400)) {
        batch.set(ref, data);
      }
      await batch.commit();
    }

    for (const r of prog.episode_runs || []) {
      await addDoc(collection(fbDb, "users", uid, c.runs), {
        episode_id: clipStr(r.episode_id, 40) || (lang === "en" ? "en001" : "ep001"),
        pass_mode: clipStr(r.pass_mode, 30) || cfg.defaultMode,
        duration_sec: clampInt(r.duration_sec, 0, 14400),
        difficulty: clipStr(r.difficulty, 30),
        note: clipStr(r.note, 2000),
        created_at: clipStr(r.created_at || nowIso(), 64),
      });
    }
    for (const v of prog.video_logs || []) {
      await addDoc(collection(fbDb, "users", uid, c.videos), {
        video_id: clipStr(v.video_id, 40) || "video",
        title: clipStr(v.title, 300) || "Video",
        duration_min: clampInt(v.duration_min, 1, 300),
        created_at: clipStr(v.created_at || nowIso(), 64),
      });
    }
    for (const n of prog.notes || []) {
      const cleanNote = clipStr(n.note, 2000);
      if (!cleanNote) continue;
      await addDoc(collection(fbDb, "users", uid, c.notes), {
        episode_id: clipStr(n.episode_id, 40),
        note: cleanNote,
        created_at: clipStr(n.created_at || nowIso(), 64),
      });
    }
  }

  async _syncLangOnLogin(uid, lang) {
    const cfg = LANG_SETTINGS[lang];
    const cloudProg = await this._loadCloudProgress(uid, lang);
    const guestProg = loadJsonStorage(cfg.guestKey, lang);
    let migrated = false;
    if (!hasAnyProgress(cloudProg) && hasAnyProgress(guestProg)) {
      await this._uploadFullProgress(uid, guestProg, lang);
      this.progressByLang[lang] = guestProg;
      localStorage.removeItem(cfg.guestKey);
      migrated = true;
    } else {
      this.progressByLang[lang] = cloudProg;
    }
    await this._syncProfileDoc(lang);
    this._persistLocal(lang);
    return migrated;
  }

  onAuthChange(cb) {
    this.authListeners.add(cb);
    if (!fbAuth) {
      this.cloudStatus = "guest";
      cb({ user: null, migrated: false });
      return () => this.authListeners.delete(cb);
    }

    const unsub = onAuthStateChanged(fbAuth, async (user) => {
      let migrated = false;
      this.lastSyncError = "";
      if (user && fbDb) {
        this.currentUser = user;
        this.cloudStatus = "syncing";
        for (const lang of ["ru", "en"]) {
          const cached = loadJsonStorage(LANG_SETTINGS[lang].cloudCachePrefix + user.uid, lang);
          if (cached) this.progressByLang[lang] = cached;
        }
        this.authListeners.forEach((fn) => fn({ user, migrated: false, syncing: true }));

        try {
          const [ruMig, enMig] = await Promise.all([
            this._syncLangOnLogin(user.uid, "ru"),
            this._syncLangOnLogin(user.uid, "en"),
          ]);
          migrated = ruMig || enMig;
          this.cloudStatus = "synced";
        } catch (err) {
          this.cloudStatus = "error";
          this.lastSyncError = (err && err.message) || "Bulut senkron hatası";
        }
      } else {
        this.currentUser = null;
        this.cloudStatus = "guest";
        this.progressByLang.ru = loadJsonStorage(LANG_SETTINGS.ru.guestKey, "ru") || emptyProgress("ru");
        this.progressByLang.en = loadJsonStorage(LANG_SETTINGS.en.guestKey, "en") || emptyProgress("en");
      }
      this.authListeners.forEach((fn) => fn({ user: this.currentUser, migrated, syncing: false }));
    });

    return () => {
      this.authListeners.delete(cb);
      unsub();
    };
  }

  async signInEmail(email, password) {
    if (!fbAuth) throw new Error("Firebase bağlantısı hazır değil.");
    try {
      await signInWithEmailAndPassword(fbAuth, email.trim(), password);
    } catch (err) {
      throw new Error(translateAuthError(err));
    }
  }

  async signUpEmail(email, password) {
    if (!fbAuth) throw new Error("Firebase bağlantısı hazır değil.");
    try {
      await createUserWithEmailAndPassword(fbAuth, email.trim(), password);
    } catch (err) {
      throw new Error(translateAuthError(err));
    }
  }

  async signOutUser() {
    if (!fbAuth) return;
    await signOut(fbAuth);
  }

  async addWordToDictionary(lemmaRaw, sampleTrRaw) {
    const lang = this.lang;
    const cfg = LANG_SETTINGS[lang];
    const prog = this.progressByLang[lang];
    const lemma = safeDocId(normalizeWord(lemmaRaw, lang));
    if (!lemma) return null;
    const sampleTr = clipStr(sampleTrRaw, 300);
    const now = nowIso();
    const prev = prog.words[lemma];
    const next = prev
      ? {
          lemma,
          status: "learning",
          encounters: Math.max(1, clampInt(prev.encounters, 0, 100000)),
          clicks: clampInt((prev.clicks || 0) + 1, 0, 100000),
          sample_tr: sampleTr || clipStr(prev.sample_tr, 300),
          last_seen: now,
        }
      : {
          lemma,
          status: "learning",
          encounters: 1,
          clicks: 1,
          sample_tr: sampleTr,
          last_seen: now,
        };

    prog.words[lemma] = next;
    this._persistLocal(lang);

    if (this.currentUser && fbDb) {
      try {
        await setDoc(
          doc(fbDb, "users", this.currentUser.uid, cfg.collections.words, lemma),
          this._sanitizedWordDoc(next),
          { merge: true }
        );
      } catch (_err) {
        // Offline cache queues or next retry syncs
      }
    }
    return next;
  }

  async recordWordClick(lemmaRaw, sampleTrRaw) {
    return this.addWordToDictionary(lemmaRaw, sampleTrRaw);
  }

  async setWordStatus(lemmaRaw, statusRaw, sampleTrRaw = "") {
    const lang = this.lang;
    const cfg = LANG_SETTINGS[lang];
    const prog = this.progressByLang[lang];
    const lemma = safeDocId(normalizeWord(lemmaRaw, lang));
    const status = String(statusRaw || "").toLowerCase();
    if (!lemma || !VALID_STATUSES.has(status)) throw new Error("Geçersiz kelime durumu");
    const prev = prog.words[lemma] || {
      lemma,
      encounters: 0,
      clicks: 0,
      sample_tr: "",
    };
    const next = {
      lemma,
      status,
      encounters: clampInt(prev.encounters, 0, 100000),
      clicks: clampInt(prev.clicks, 0, 100000),
      sample_tr: clipStr(prev.sample_tr, 300) || clipStr(sampleTrRaw, 300),
      last_seen: nowIso(),
    };
    prog.words[lemma] = next;
    this._persistLocal(lang);

    if (this.currentUser && fbDb) {
      await setDoc(
        doc(fbDb, "users", this.currentUser.uid, cfg.collections.words, lemma),
        this._sanitizedWordDoc(next),
        { merge: true }
      );
    }
    return next;
  }

  async logReadingSeconds(seconds, lang = this.lang) {
    const targetLang = lang === "en" ? "en" : "ru";
    const cfg = LANG_SETTINGS[targetLang];
    const prog = this.progressByLang[targetLang];
    const addSec = clampInt(seconds, 1, 600);
    const day = todayStr();
    const prev = prog.daily[day] || { day, reading_sec: 0, video_sec: 0 };
    const next = this._sanitizedDailyDoc(day, {
      day,
      reading_sec: Number(prev.reading_sec || 0) + addSec,
      video_sec: Number(prev.video_sec || 0),
      updatedAt: nowIso(),
    });
    prog.daily[day] = next;
    this._persistLocal(targetLang);

    if (this.currentUser && fbDb) {
      try {
        await setDoc(doc(fbDb, "users", this.currentUser.uid, cfg.collections.daily, day), next, { merge: true });
      } catch (_err) {
        // Retry happens on next flush
      }
    }
    return this.getSummary(targetLang);
  }

  async completeEpisode({ episodeId, passMode, durationSec, difficulty, note, addedLemmas, clickedLemmas }) {
    const lang = this.lang;
    const cfg = LANG_SETTINGS[lang];
    const prog = this.progressByLang[lang];
    const bucket = this.assetsByLang[lang];
    const cached = bucket.episodeCache.get(episodeId);
    if (!cached) throw new Error("Bölüm bulunamadı");

    const now = nowIso();
    const day = todayStr();
    const safeDur = clampInt(durationSec, 0, 14400);
    const cleanNote = clipStr(note, 2000);
    const cleanDiff = clipStr(difficulty, 30);
    const cleanMode = clipStr(passMode || cfg.defaultMode, 30);
    const listToAdd = Array.isArray(addedLemmas) ? addedLemmas : Array.isArray(clickedLemmas) ? clickedLemmas : [];
    const addedSet = new Set(listToAdd.map((w) => safeDocId(normalizeWord(w, lang))));

    const runRec = {
      episode_id: clipStr(episodeId, 40),
      pass_mode: cleanMode,
      duration_sec: safeDur,
      difficulty: cleanDiff,
      note: cleanNote,
      created_at: now,
    };
    prog.episode_runs.push(runRec);

    let dailyDoc = null;
    if (safeDur > 0) {
      const prevDaily = prog.daily[day] || { day, reading_sec: 0, video_sec: 0 };
      dailyDoc = this._sanitizedDailyDoc(day, {
        day,
        reading_sec: Number(prevDaily.reading_sec || 0) + safeDur,
        video_sec: Number(prevDaily.video_sec || 0),
        updatedAt: now,
      });
      prog.daily[day] = dailyDoc;
    }

    let noteDoc = null;
    if (cleanNote) {
      noteDoc = {
        episode_id: clipStr(episodeId, 40),
        note: cleanNote,
        created_at: now,
      };
      prog.notes.push(noteDoc);
    }

    // Collect unique lemmas from episode sentences.
    // Explicit dictionary rule: words the user did NOT add are marked known (not flooded into learning).
    const seenUnique = new Map();
    for (const sent of cached.episode.sentences || []) {
      const gloss = sent.gloss || {};
      const sentText = sent.text || sent.ru || "";
      for (const tok of tokenizeText(sentText, lang)) {
        const info = gloss[tok];
        const lemma = safeDocId(
          normalizeWord((info && info.lemma) || this.getLemma(tok, lang), lang)
        );
        const sampleTr = clipStr((info && info.tr) || "", 300);
        if (!lemma) continue;
        if (!seenUnique.has(lemma) || (!seenUnique.get(lemma) && sampleTr)) {
          seenUnique.set(lemma, sampleTr);
        }
      }
    }

    const updatedWords = [];
    for (const [lemma, sampleTr] of seenUnique.entries()) {
      const prev = prog.words[lemma];
      let next;
      if (!prev) {
        if (addedSet.has(lemma)) {
          next = {
            lemma,
            status: "learning",
            encounters: 1,
            clicks: 1,
            sample_tr: sampleTr,
            last_seen: now,
          };
        } else {
          next = {
            lemma,
            status: "known",
            encounters: 1,
            clicks: 0,
            sample_tr: sampleTr,
            last_seen: now,
          };
        }
      } else {
        const encounters = clampInt((prev.encounters || 0) + 1, 0, 100000);
        const clicks = clampInt(prev.clicks || 0, 0, 100000);
        const prevStatus = VALID_STATUSES.has(prev.status) ? prev.status : "known";
        let newStatus = prevStatus;
        if (addedSet.has(lemma)) {
          newStatus = "learning";
        } else if (prevStatus === "known") {
          newStatus = "known";
        } else if (encounters >= (clicks || 1) + 3) {
          newStatus = "known";
        } else {
          newStatus = "learning";
        }
        next = {
          lemma,
          status: newStatus,
          encounters,
          clicks,
          sample_tr: clipStr(prev.sample_tr, 300) || sampleTr,
          last_seen: now,
        };
      }
      prog.words[lemma] = next;
      updatedWords.push(this._sanitizedWordDoc(next));
    }

    this._persistLocal(lang);

    if (this.currentUser && fbDb) {
      const uid = this.currentUser.uid;
      const c = cfg.collections;
      const writes = [addDoc(collection(fbDb, "users", uid, c.runs), runRec)];
      if (dailyDoc) {
        writes.push(setDoc(doc(fbDb, "users", uid, c.daily, day), dailyDoc, { merge: true }));
      }
      if (noteDoc) {
        writes.push(addDoc(collection(fbDb, "users", uid, c.notes), noteDoc));
      }
      for (let i = 0; i < updatedWords.length; i += 400) {
        const batch = writeBatch(fbDb);
        for (const w of updatedWords.slice(i, i + 400)) {
          batch.set(doc(fbDb, "users", uid, c.words, w.lemma), w, { merge: true });
        }
        writes.push(batch.commit());
      }
      await Promise.all(writes);
    }

    return this.getAppState();
  }

  async logVideoWatch(videoId, title, durationMin) {
    const lang = this.lang;
    const cfg = LANG_SETTINGS[lang];
    const prog = this.progressByLang[lang];
    const now = nowIso();
    const day = todayStr();
    const safeMin = clampInt(durationMin, 1, 300);
    const logRec = {
      video_id: clipStr(videoId, 40) || "video",
      title: clipStr(title, 300) || "Video",
      duration_min: safeMin,
      created_at: now,
    };
    prog.video_logs.push(logRec);

    const prevDaily = prog.daily[day] || { day, reading_sec: 0, video_sec: 0 };
    const dailyDoc = this._sanitizedDailyDoc(day, {
      day,
      reading_sec: Number(prevDaily.reading_sec || 0),
      video_sec: Number(prevDaily.video_sec || 0) + safeMin * 60,
      updatedAt: now,
    });
    prog.daily[day] = dailyDoc;
    this._persistLocal(lang);

    if (this.currentUser && fbDb) {
      const uid = this.currentUser.uid;
      await Promise.all([
        addDoc(collection(fbDb, "users", uid, cfg.collections.videos), logRec),
        setDoc(doc(fbDb, "users", uid, cfg.collections.daily, day), dailyDoc, { merge: true }),
      ]);
    }
    return this.getAppState();
  }

  async importProgressBackup(payload) {
    if (!payload || typeof payload !== "object") {
      throw new Error("Geçersiz JSON dosyası.");
    }

    const targetLang =
      payload.language === "en"
        ? "en"
        : payload.language === "ru"
        ? "ru"
        : hasCyrillicWordKeys(payload)
        ? "ru"
        : this.lang;
    const cfg = LANG_SETTINGS[targetLang];
    const prog = this.progressByLang[targetLang];
    const now = nowIso();
    const isFullBackup =
      payload.format === "rusca-edinim-backup-v1" ||
      (payload.words && typeof payload.words === "object") ||
      (payload.daily && typeof payload.daily === "object");

    const nextProfile = {
      goalMin: clampInt(
        (payload.profile && payload.profile.goalMin) ||
          (prog.profile && prog.profile.goalMin) ||
          cfg.defaultGoalMin,
        1,
        600
      ),
      schemaVersion: 1,
      updatedAt: now,
    };
    prog.profile = nextProfile;

    const incomingWords = [];
    if (payload.words && typeof payload.words === "object" && !Array.isArray(payload.words)) {
      Object.entries(payload.words).forEach(([k, w]) => {
        if (w && typeof w === "object") {
          incomingWords.push({ ...w, lemma: w.lemma || k });
        }
      });
    } else if (Array.isArray(payload.learning_words_top)) {
      payload.learning_words_top.forEach((w) => {
        if (w && typeof w === "object" && w.lemma) incomingWords.push(w);
      });
    }

    const changedWords = [];
    for (const rawW of incomingWords) {
      const lemma = safeDocId(normalizeWord(rawW.lemma, targetLang));
      if (!lemma) continue;
      const inStatus = VALID_STATUSES.has(rawW.status) ? rawW.status : "learning";
      const inEnc = clampInt(rawW.encounters, 0, 100000);
      const inClicks = clampInt(rawW.clicks, 0, 100000);
      const inTr = clipStr(rawW.sample_tr, 300);
      const inSeen = clipStr(rawW.last_seen || now, 64);
      const prev = prog.words[lemma];
      let merged;
      if (!prev) {
        merged = {
          lemma,
          status: inStatus,
          encounters: inEnc,
          clicks: inClicks,
          sample_tr: inTr,
          last_seen: inSeen,
        };
      } else {
        const prevStatus = VALID_STATUSES.has(prev.status) ? prev.status : "learning";
        const mergedStatus =
          prevStatus === "known" || inStatus === "known"
            ? "known"
            : prevStatus === "learning" || inStatus === "learning"
            ? "learning"
            : "new";
        const prevSeen = clipStr(prev.last_seen, 64);
        merged = {
          lemma,
          status: mergedStatus,
          encounters: Math.max(clampInt(prev.encounters, 0, 100000), inEnc),
          clicks: Math.max(clampInt(prev.clicks, 0, 100000), inClicks),
          sample_tr: clipStr(prev.sample_tr, 300) || inTr,
          last_seen: inSeen >= prevSeen ? inSeen : prevSeen,
        };
      }
      prog.words[lemma] = merged;
      changedWords.push(this._sanitizedWordDoc(merged));
    }

    const changedDays = [];
    if (payload.daily && typeof payload.daily === "object" && !Array.isArray(payload.daily)) {
      Object.entries(payload.daily).forEach(([dayKey, rec]) => {
        if (!rec || typeof rec !== "object") return;
        const cleanDay = clipStr(rec.day || dayKey, 10);
        if (!DAY_RE.test(cleanDay)) return;
        const prev = prog.daily[cleanDay];
        const merged = this._sanitizedDailyDoc(cleanDay, {
          day: cleanDay,
          reading_sec: Math.max(
            clampInt(prev && prev.reading_sec, 0, 86400),
            clampInt(rec.reading_sec, 0, 86400)
          ),
          video_sec: Math.max(
            clampInt(prev && prev.video_sec, 0, 86400),
            clampInt(rec.video_sec, 0, 86400)
          ),
          updatedAt: now,
        });
        prog.daily[cleanDay] = merged;
        changedDays.push(merged);
      });
    }

    const existingRunKeys = new Set(
      (prog.episode_runs || []).map(
        (r) => `${clipStr(r.episode_id, 40)}|${clipStr(r.created_at, 64)}`
      )
    );
    const incomingRuns = Array.isArray(payload.episode_runs)
      ? payload.episode_runs
      : Array.isArray(payload.recent_episode_runs)
      ? payload.recent_episode_runs
      : [];
    const newRuns = [];
    for (const r of incomingRuns) {
      if (!r || typeof r !== "object") continue;
      const epId = clipStr(r.episode_id, 40);
      const createdAt = clipStr(r.created_at || now, 64);
      if (!epId) continue;
      const key = `${epId}|${createdAt}`;
      if (existingRunKeys.has(key)) continue;
      existingRunKeys.add(key);
      const cleanRun = {
        episode_id: epId,
        pass_mode: clipStr(r.pass_mode || cfg.defaultMode, 30),
        duration_sec: clampInt(r.duration_sec, 0, 14400),
        difficulty: clipStr(r.difficulty, 30),
        note: clipStr(r.note, 2000),
        created_at: createdAt,
      };
      prog.episode_runs.push(cleanRun);
      newRuns.push(cleanRun);
    }

    const existingVidKeys = new Set(
      (prog.video_logs || []).map(
        (v) => `${clipStr(v.video_id, 40)}|${clipStr(v.created_at, 64)}`
      )
    );
    const incomingVids = Array.isArray(payload.video_logs) ? payload.video_logs : [];
    const newVids = [];
    for (const v of incomingVids) {
      if (!v || typeof v !== "object") continue;
      const vidId = clipStr(v.video_id, 40);
      const createdAt = clipStr(v.created_at || now, 64);
      if (!vidId) continue;
      const key = `${vidId}|${createdAt}`;
      if (existingVidKeys.has(key)) continue;
      existingVidKeys.add(key);
      const cleanVid = {
        video_id: vidId,
        title: clipStr(v.title || "Video", 300),
        duration_min: clampInt(v.duration_min, 1, 300),
        created_at: createdAt,
      };
      prog.video_logs.push(cleanVid);
      newVids.push(cleanVid);
    }

    const existingNoteKeys = new Set(
      (prog.notes || []).map(
        (n) => `${clipStr(n.episode_id, 40)}|${clipStr(n.created_at, 64)}|${clipStr(n.note, 2000)}`
      )
    );
    const incomingNotes = Array.isArray(payload.notes)
      ? payload.notes
      : Array.isArray(payload.recent_notes)
      ? payload.recent_notes
      : [];
    const newNotes = [];
    for (const n of incomingNotes) {
      if (!n || typeof n !== "object") continue;
      const noteText = clipStr(n.note, 2000);
      if (!noteText) continue;
      const epId = clipStr(n.episode_id, 40);
      const createdAt = clipStr(n.created_at || now, 64);
      const key = `${epId}|${createdAt}|${noteText}`;
      if (existingNoteKeys.has(key)) continue;
      existingNoteKeys.add(key);
      const cleanNote = {
        episode_id: epId,
        note: noteText,
        created_at: createdAt,
      };
      prog.notes.push(cleanNote);
      newNotes.push(cleanNote);
    }

    if (!isFullBackup && changedWords.length === 0 && newRuns.length === 0 && newNotes.length === 0) {
      throw new Error("Bu JSON dosyasında içe aktarılacak veri bulunamadı.");
    }

    this._persistLocal(targetLang);

    let uploadedToCloud = false;
    if (this.currentUser && fbDb) {
      const uid = this.currentUser.uid;
      const c = cfg.collections;
      const batchOps = [[doc(fbDb, "users", uid, c.profile, "main"), nextProfile]];
      for (const w of changedWords) {
        batchOps.push([doc(fbDb, "users", uid, c.words, w.lemma), w]);
      }
      for (const d of changedDays) {
        batchOps.push([doc(fbDb, "users", uid, c.daily, d.day), d]);
      }
      for (let i = 0; i < batchOps.length; i += 400) {
        const batch = writeBatch(fbDb);
        for (const [ref, data] of batchOps.slice(i, i + 400)) {
          batch.set(ref, data, { merge: true });
        }
        await batch.commit();
      }
      const addWrites = [
        ...newRuns.map((r) => addDoc(collection(fbDb, "users", uid, c.runs), r)),
        ...newVids.map((v) => addDoc(collection(fbDb, "users", uid, c.videos), v)),
        ...newNotes.map((n) => addDoc(collection(fbDb, "users", uid, c.notes), n)),
      ];
      if (addWrites.length) {
        await Promise.all(addWrites);
      }
      this.cloudStatus = "synced";
      this._persistLocal(targetLang);
      uploadedToCloud = true;
    }

    return {
      language: targetLang,
      uploadedToCloud,
      counts: {
        words: changedWords.length,
        daily: changedDays.length,
        runs: newRuns.length,
        videos: newVids.length,
        notes: newNotes.length,
      },
    };
  }

  exportProgressReport(lang = this.lang) {
    const targetLang = lang === "en" ? "en" : "ru";
    const prog = this.progressByLang[targetLang];
    const summary = this.getSummary(targetLang);
    const grouped = this.getWordsGrouped(targetLang);
    const runs = [...(prog.episode_runs || [])]
      .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
      .slice(0, 30);
    return {
      format: "rusca-edinim-backup-v1",
      language: targetLang,
      generated_at: nowIso(),
      storage_mode: this.currentUser ? "firebase-firestore" : "local-guest",
      profile: prog.profile,
      words: prog.words,
      daily: prog.daily,
      episode_runs: prog.episode_runs,
      video_logs: prog.video_logs,
      notes: prog.notes,
      summary,
      learning_words_top: grouped.learning.slice(0, 80),
      known_words_count: grouped.known.length,
      known_words_sample: grouped.known.slice(0, 60).map((w) => w.lemma),
      recent_episode_runs: runs,
      recent_notes: summary.recent_notes,
    };
  }
}

export const store = new AppStore();
