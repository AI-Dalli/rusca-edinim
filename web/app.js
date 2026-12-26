import { store, stripStress } from "./store.js?v=20261226a";

const WORD_RE = /([а-яА-ЯёЁ\u0301]+)/g;

const state = {
  appState: null,
  currentEpisodeId: "ep001",
  episodePayload: null,
  readingMode: "bilingual", // bilingual | flow | unstressed
  difficulty: "just_right",
  authMode: "login", // login | signup
  clickedLemmasThisRun: new Set(),
  revealedSentenceIds: new Set(),

  // Audio playback
  audioEl: null,
  isPlayingSequence: false,
  playingSingleIndex: null,
  currentSentenceIndex: 0,
  pauseTimer: null,
  segTimer: null,
  playbackRate: 0.85,
  interSentencePauseMs: 1000,
  loadedFullUrl: "",

  // Word pronunciation audio
  wordAudioEl: null,
  wordAudioTimer: null,
  wordMetaHandler: null,
  loadedWordSpriteUrl: "",
  lastClickedWord: "",

  // Active reading timer (counts only while tab visible)
  sessionActiveSec: 0,
  unflushedSec: 0,
  lastTickTs: Date.now(),
};

const els = {};

function qs(id) {
  return document.getElementById(id);
}

function formatMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function formatTrDecimal(num, digits = 1) {
  return Number(num || 0).toFixed(digits).replace(".", ",");
}

function showToast(msg) {
  const el = els.toast;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.hidden = true;
  }, 2800);
}

function initTheme() {
  const saved = localStorage.getItem("rusca_theme") || "light";
  document.documentElement.setAttribute("data-theme", saved);
  els.themeToggleBtn.textContent = saved === "dark" ? "☀️" : "🌙";
}

function toggleTheme() {
  const curr = document.documentElement.getAttribute("data-theme") || "light";
  const next = curr === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", next);
  localStorage.setItem("rusca_theme", next);
  els.themeToggleBtn.textContent = next === "dark" ? "☀️" : "🌙";
}

function switchTab(tabName) {
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabName}`);
  });
  hidePopover();
}

function refreshAppState() {
  state.appState = store.getAppState();
  renderAllMeta();
}

function renderAuthUI() {
  const auth = (state.appState && state.appState.auth) || {
    enabled: false,
    user: null,
    cloud_status: "guest",
    last_error: "",
  };

  if (auth.user && auth.user.email) {
    const shortName = auth.user.email.split("@")[0].slice(0, 14);
    els.authBtnLabel.textContent = `☁️ ${shortName}`;
    els.authBtn.classList.add("signed-in");
    els.authSignedOutView.hidden = true;
    els.authSignedInView.hidden = false;
    els.authUserEmail.textContent = auth.user.email;
    if (auth.cloud_status === "syncing") {
      els.authCloudStatus.textContent = "Senkronize ediliyor...";
    } else if (auth.cloud_status === "error") {
      els.authCloudStatus.textContent = `Senkron uyarısı: ${auth.last_error || "bağlantı hatası"}`;
    } else {
      els.authCloudStatus.textContent = "Firebase Spark bulutu ile senkron ✓";
    }
  } else {
    els.authBtnLabel.textContent = "☁️ Giriş Yap";
    els.authBtn.classList.remove("signed-in");
    els.authSignedOutView.hidden = false;
    els.authSignedInView.hidden = true;
  }
}

function renderTopStats(summary) {
  if (!summary) return;
  const today = summary.today;
  const goal = today.goal_min || 45;
  const pct = Math.min(100, Math.round((today.total_min / goal) * 100));
  els.todayMinText.textContent = `${formatTrDecimal(today.total_min, 1)} / ${goal} dk`;
  els.todayProgressFill.style.width = `${pct}%`;
  els.lifetimeHoursText.textContent = `${formatTrDecimal(summary.lifetime.total_hours, 1)} saat`;
  els.wordCountsText.textContent = `${summary.words.known} oturmuş · ${summary.words.learning} tekrar`;
  els.dailyBreakdownText.textContent = `Okuma: ${formatTrDecimal(today.reading_min, 1)} dk · Video: ${formatTrDecimal(today.video_min, 1)} dk`;
}

function renderDailyTasks() {
  const data = state.appState;
  if (!data) return;
  const eps = data.episodes || [];
  const firstUnfinished = eps.find((e) => e.runs === 0) || eps[0];
  const lastFinished = [...eps].reverse().find((e) => e.runs > 0) || eps[0];

  if (firstUnfinished) {
    els.taskNewEpSub.textContent = `Bölüm ${firstUnfinished.number} · ${firstUnfinished.title_tr}`;
    els.taskNewEp.dataset.targetEp = firstUnfinished.id;
    els.taskNewEp.classList.toggle("done", firstUnfinished.runs > 0);
  }
  if (lastFinished) {
    els.taskReviewEpSub.textContent = `Bölüm ${lastFinished.number} (Türkçesiz 2. tur)`;
    els.taskReviewEp.dataset.targetEp = lastFinished.id;
    els.taskReviewEp.classList.toggle("done", lastFinished.runs >= 2);
  }
  const videoMin = data.summary.today.video_min || 0;
  els.taskVideoSub.textContent = videoMin >= 20 ? `Bugün ${formatTrDecimal(videoMin, 0)} dk izlendi ✓` : "Comprehensible Russian (A0)";
  els.taskVideo.classList.toggle("done", videoMin >= 20);
}

function renderEpisodePills() {
  const eps = (state.appState && state.appState.episodes) || [];
  els.episodePills.innerHTML = "";
  eps.forEach((ep) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ep-pill" + (ep.id === state.currentEpisodeId ? " active" : "");
    const mark = ep.runs > 0 ? ` ✓${ep.runs > 1 ? ep.runs : ""}` : "";
    btn.textContent = `Bölüm ${ep.number}: ${ep.title_tr}${mark}`;
    btn.addEventListener("click", () => loadEpisode(ep.id));
    els.episodePills.appendChild(btn);
  });
}

function engineLabel(engine) {
  if (engine === "edge-tts") return "Ses: Aida · Doğal";
  if (engine === "macos-offline") return "Ses: Aida · Çevrimdışı";
  return "Ses: Aida";
}

function renderEpisode() {
  const payload = state.episodePayload;
  if (!payload) return;
  const ep = payload.episode;
  const cov = payload.coverage;
  const audio = payload.audio;
  const wordStatuses = payload.word_statuses || {};

  els.epSeriesTag.textContent = `${ep.series} · ${ep.series_tr} · ${ep.level}`;
  els.epTitleRu.textContent = state.readingMode === "unstressed" ? stripStress(ep.title_ru) : ep.title_ru;
  els.epTitleTr.textContent = ep.title_tr;
  els.epSocialFocus.textContent = ep.social_focus ? `Sosyal odak: ${ep.social_focus}` : "";
  els.voiceBadge.textContent = engineLabel(audio && audio.engine);

  if (audio && audio.full_url) {
    els.downloadFullAudio.href = audio.full_url;
    els.downloadFullAudio.setAttribute("download", `${ep.id}_Aida.${audio.ext || "mp3"}`);
    els.downloadFullAudio.hidden = false;
  } else {
    els.downloadFullAudio.hidden = true;
  }

  els.episodeCoverageBadge.textContent =
    `Bilinen: %${formatTrDecimal(cov.known_pct, 1)} · Tanıdık: %${formatTrDecimal(cov.familiar_pct, 1)} (${cov.total_tokens} kelime)`;

  const list = els.sentencesList;
  list.innerHTML = "";
  ep.sentences.forEach((sent, idx) => {
    const row = document.createElement("div");
    row.className = "sentence-row";
    row.dataset.index = String(idx);
    if (state.playingSingleIndex === idx || (state.isPlayingSequence && state.currentSentenceIndex === idx)) {
      row.classList.add("playing");
    }

    const actions = document.createElement("div");
    actions.className = "sentence-actions";

    const num = document.createElement("span");
    num.className = "sent-num";
    num.textContent = String(sent.id);
    actions.appendChild(num);

    const speakBtn = document.createElement("button");
    speakBtn.type = "button";
    speakBtn.className = "sent-icon-btn";
    speakBtn.title = "Bu cümleyi dinle (Aida)";
    speakBtn.textContent = "🔊";
    speakBtn.addEventListener("click", () => playSingleSentence(idx));
    actions.appendChild(speakBtn);

    if (state.readingMode !== "bilingual") {
      const eyeBtn = document.createElement("button");
      eyeBtn.type = "button";
      eyeBtn.className = "sent-icon-btn";
      const isShown = state.revealedSentenceIds.has(sent.id);
      eyeBtn.title = isShown ? "Türkçeyi gizle" : "Türkçeyi göster";
      eyeBtn.textContent = isShown ? "🙈" : "👁";
      eyeBtn.addEventListener("click", () => {
        if (state.revealedSentenceIds.has(sent.id)) {
          state.revealedSentenceIds.delete(sent.id);
        } else {
          state.revealedSentenceIds.add(sent.id);
        }
        renderEpisode();
      });
      actions.appendChild(eyeBtn);
    }

    const content = document.createElement("div");
    content.className = "sentence-content";

    const ruLine = document.createElement("div");
    ruLine.className = "ru-line";
    const displayRu = state.readingMode === "unstressed" ? sent.ru : sent.ru_stressed;
    const gloss = sent.gloss || {};

    let lastIdx = 0;
    let match;
    WORD_RE.lastIndex = 0;
    while ((match = WORD_RE.exec(displayRu)) !== null) {
      if (match.index > lastIdx) {
        ruLine.appendChild(document.createTextNode(displayRu.slice(lastIdx, match.index)));
      }
      const surfaceWord = match[1];
      const lookupKey = stripStress(surfaceWord).toLowerCase();
      const info = gloss[lookupKey] || { lemma: lookupKey, tr: "" };
      const lemma = String(info.lemma || lookupKey).toLowerCase();
      const status = wordStatuses[lemma] || "new";

      const span = document.createElement("span");
      span.className = "ru-word";
      span.dataset.lemma = lemma;
      if (status === "learning" || state.clickedLemmasThisRun.has(lemma)) {
        span.classList.add("word-learning");
      } else if (status === "known") {
        span.classList.add("word-known");
      }
      span.textContent = surfaceWord;
      span.addEventListener("click", (ev) => {
        ev.stopPropagation();
        handleWordClick(span, surfaceWord, lemma, info.tr || "");
      });
      ruLine.appendChild(span);
      lastIdx = WORD_RE.lastIndex;
    }
    if (lastIdx < displayRu.length) {
      ruLine.appendChild(document.createTextNode(displayRu.slice(lastIdx)));
    }
    content.appendChild(ruLine);

    const trLine = document.createElement("div");
    trLine.className = "tr-line";
    const showTr = state.readingMode === "bilingual" || state.revealedSentenceIds.has(sent.id);
    if (!showTr) trLine.classList.add("hidden-tr");
    trLine.textContent = sent.tr;
    content.appendChild(trLine);

    row.appendChild(actions);
    row.appendChild(content);
    list.appendChild(row);
  });
}

function highlightActiveSentence(idx) {
  document.querySelectorAll(".sentence-row").forEach((row) => {
    const active = idx !== null && Number(row.dataset.index) === idx;
    row.classList.toggle("playing", active);
    if (active) {
      row.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  });
}

function clearSegmentTimer() {
  if (state.segTimer !== null) {
    clearInterval(state.segTimer);
    state.segTimer = null;
  }
}

function getAudioInfo() {
  return (state.episodePayload && state.episodePayload.audio) || null;
}

function isSegmentsMode() {
  const audio = getAudioInfo();
  return Boolean(
    audio &&
      audio.mode === "segments" &&
      audio.full_url &&
      Array.isArray(audio.segments) &&
      audio.segments.length
  );
}

function getTotalSentences() {
  const audio = getAudioInfo();
  if (!audio) return 0;
  if (isSegmentsMode()) return audio.segments.length;
  return Array.isArray(audio.sentence_urls) ? audio.sentence_urls.length : 0;
}

function ensureFullAudioLoaded() {
  const audio = getAudioInfo();
  if (!audio || !audio.full_url) return;
  if (state.loadedFullUrl !== audio.full_url) {
    state.loadedFullUrl = audio.full_url;
    els.audioEl.src = audio.full_url;
    els.audioEl.load();
  }
}

function seekAndPlay(targetSec) {
  const el = els.audioEl;
  const doPlay = () => {
    try {
      el.currentTime = Math.max(0, targetSec);
    } catch (_err) {
      // Ignore transient seek errors
    }
    el.playbackRate = state.playbackRate;
    el.play().catch(() => {
      els.playerStatus.textContent = "Oynatılamadı";
      state.isPlayingSequence = false;
      state.playingSingleIndex = null;
      clearSegmentTimer();
    });
  };
  if (el.readyState >= 1) {
    doPlay();
  } else {
    const onMeta = () => {
      el.removeEventListener("loadedmetadata", onMeta);
      doPlay();
    };
    el.addEventListener("loadedmetadata", onMeta);
  }
}

function startSegmentMonitor() {
  clearSegmentTimer();
  if (!isSegmentsMode()) return;
  const segs = getAudioInfo().segments;
  state.segTimer = setInterval(() => {
    if (els.audioEl.paused) return;
    const t = els.audioEl.currentTime;

    if (state.playingSingleIndex !== null) {
      const seg = segs[state.playingSingleIndex];
      if (seg && t >= seg.end) {
        els.audioEl.pause();
        clearSegmentTimer();
        state.playingSingleIndex = null;
        els.btnPlayToggle.textContent = "▶ Oynat";
        els.playerStatus.textContent = "Hazır";
        highlightActiveSentence(null);
      }
      return;
    }

    if (state.isPlayingSequence) {
      if (state.interSentencePauseMs <= 400) {
        let foundIdx = state.currentSentenceIndex;
        for (let i = 0; i < segs.length; i += 1) {
          if (t >= segs[i].start - 0.05 && t <= segs[i].end + 0.15) {
            foundIdx = i;
            break;
          }
        }
        if (foundIdx !== state.currentSentenceIndex) {
          state.currentSentenceIndex = foundIdx;
          els.playerStatus.textContent = `Cümle ${foundIdx + 1}/${segs.length}`;
          highlightActiveSentence(foundIdx);
        }
        return;
      }

      const currSeg = segs[state.currentSentenceIndex];
      if (currSeg && t >= currSeg.end) {
        const nextIdx = state.currentSentenceIndex + 1;
        els.audioEl.pause();
        clearSegmentTimer();
        if (nextIdx >= segs.length) {
          stopAudio();
          els.playerStatus.textContent = "Bitti ✓";
          return;
        }
        state.pauseTimer = setTimeout(() => {
          if (state.isPlayingSequence) {
            playSentenceAt(nextIdx, true);
          }
        }, state.interSentencePauseMs);
      }
    }
  }, 60);
}

function clearWordAudioTimer() {
  if (state.wordAudioTimer !== null) {
    clearInterval(state.wordAudioTimer);
    state.wordAudioTimer = null;
  }
}

function stopWordAudio() {
  clearWordAudioTimer();
  if (els.wordAudioEl && state.wordMetaHandler) {
    els.wordAudioEl.removeEventListener("loadedmetadata", state.wordMetaHandler);
    state.wordMetaHandler = null;
  }
  if (els.wordAudioEl) {
    els.wordAudioEl.pause();
  }
  if ("speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch (_err) {
      // Ignore
    }
  }
}

function stopAudio() {
  stopWordAudio();
  clearTimeout(state.pauseTimer);
  state.pauseTimer = null;
  clearSegmentTimer();
  state.isPlayingSequence = false;
  state.playingSingleIndex = null;
  els.audioEl.pause();
  if (!isSegmentsMode()) {
    els.audioEl.currentTime = 0;
  }
  els.btnPlayToggle.textContent = "▶ Oynat";
  els.playerStatus.textContent = "Hazır";
  highlightActiveSentence(null);
}

function getSentenceUrls() {
  return (
    (state.episodePayload && state.episodePayload.audio && state.episodePayload.audio.sentence_urls) ||
    []
  );
}

function playSentenceAt(idx, sequence) {
  const total = getTotalSentences();
  if (!total) {
    showToast("Bu bölüm için ses dosyası bulunamadı.");
    return;
  }
  if (idx < 0) idx = 0;
  if (idx >= total) {
    stopAudio();
    els.playerStatus.textContent = "Bitti";
    return;
  }

  stopWordAudio();
  clearTimeout(state.pauseTimer);
  state.pauseTimer = null;
  state.currentSentenceIndex = idx;
  state.isPlayingSequence = Boolean(sequence);
  state.playingSingleIndex = sequence ? null : idx;

  els.btnPlayToggle.textContent = sequence ? "⏸ Duraklat" : "▶ Oynat";
  els.playerStatus.textContent = `Cümle ${idx + 1}/${total}`;
  highlightActiveSentence(idx);

  if (isSegmentsMode()) {
    const seg = getAudioInfo().segments[idx];
    ensureFullAudioLoaded();
    startSegmentMonitor();
    seekAndPlay(seg.start);
    return;
  }

  const urls = getSentenceUrls();
  state.loadedFullUrl = "";
  els.audioEl.src = urls[idx];
  els.audioEl.playbackRate = state.playbackRate;
  els.audioEl.play().catch(() => {
    els.playerStatus.textContent = "Oynatılamadı";
    state.isPlayingSequence = false;
  });
}

function playSingleSentence(idx) {
  playSentenceAt(idx, false);
}

function togglePlaySequence() {
  if (state.isPlayingSequence) {
    if (!els.audioEl.paused) {
      els.audioEl.pause();
      clearTimeout(state.pauseTimer);
      clearSegmentTimer();
      els.btnPlayToggle.textContent = "▶ Devam Et";
      els.playerStatus.textContent = "Duraklatıldı";
    } else {
      stopWordAudio();
      els.audioEl.playbackRate = state.playbackRate;
      if (isSegmentsMode()) {
        startSegmentMonitor();
      }
      els.audioEl.play().catch(() => {});
      els.btnPlayToggle.textContent = "⏸ Duraklat";
      els.playerStatus.textContent = `Cümle ${state.currentSentenceIndex + 1}/${getTotalSentences()}`;
    }
    return;
  }
  playSentenceAt(state.currentSentenceIndex || 0, true);
}

function handlePrevOrRewind() {
  if (isSegmentsMode()) {
    const segs = getAudioInfo().segments;
    const currSeg = segs[state.currentSentenceIndex];
    if (!els.audioEl.paused && currSeg && els.audioEl.currentTime - currSeg.start > 5) {
      els.audioEl.currentTime = Math.max(currSeg.start, els.audioEl.currentTime - 5);
      return;
    }
    const prev = Math.max(0, state.currentSentenceIndex - 1);
    playSentenceAt(prev, state.isPlayingSequence);
    return;
  }
  if (!els.audioEl.paused && els.audioEl.currentTime > 5) {
    els.audioEl.currentTime = Math.max(0, els.audioEl.currentTime - 5);
    return;
  }
  const prev = Math.max(0, state.currentSentenceIndex - 1);
  playSentenceAt(prev, state.isPlayingSequence);
}

function ensureWordSpriteLoaded(targetUrl = "") {
  const wa = state.appState && state.appState.word_audio;
  if (!wa || wa.mode !== "sprite") return;
  const url = targetUrl || wa.sprite_url || "";
  if (!url) return;
  if (state.loadedWordSpriteUrl !== url) {
    state.loadedWordSpriteUrl = url;
    els.wordAudioEl.src = url;
    els.wordAudioEl.load();
  }
}

function playWordPronunciation(rawWord) {
  const key = stripStress(rawWord).toLowerCase().trim();
  if (!key) return;

  if (state.isPlayingSequence && (!els.audioEl.paused || state.pauseTimer)) {
    els.audioEl.pause();
    clearTimeout(state.pauseTimer);
    state.pauseTimer = null;
    clearSegmentTimer();
    els.btnPlayToggle.textContent = "▶ Devam Et";
    els.playerStatus.textContent = "Duraklatıldı";
  } else if (state.playingSingleIndex !== null || !els.audioEl.paused) {
    stopAudio();
  }

  stopWordAudio();

  const wa = state.appState && state.appState.word_audio;
  const cue = wa && wa.mode === "sprite" && wa.cues ? wa.cues[key] : null;
  const targetUrl = (cue && cue.url) || (wa && wa.sprite_url) || "";

  if (cue && targetUrl) {
    ensureWordSpriteLoaded(targetUrl);
    const el = els.wordAudioEl;
    const startSpriteCue = () => {
      try {
        el.currentTime = Math.max(0, cue.start);
      } catch (_err) {
        // Ignore transient seek error
      }
      el.playbackRate = 1.0;
      clearWordAudioTimer();
      state.wordAudioTimer = setInterval(() => {
        if (el.paused) {
          clearWordAudioTimer();
          return;
        }
        if (el.currentTime >= cue.end) {
          el.pause();
          clearWordAudioTimer();
        }
      }, 30);
      el.play().catch(() => {
        clearWordAudioTimer();
      });
    };

    if (el.readyState >= 1 && state.loadedWordSpriteUrl === targetUrl) {
      startSpriteCue();
    } else {
      state.wordMetaHandler = () => {
        el.removeEventListener("loadedmetadata", state.wordMetaHandler);
        state.wordMetaHandler = null;
        startSpriteCue();
      };
      el.addEventListener("loadedmetadata", state.wordMetaHandler);
    }
    return;
  }

  // Browser speech synthesis fallback for unlisted words
  if ("speechSynthesis" in window) {
    try {
      const utter = new SpeechSynthesisUtterance(key);
      utter.lang = "ru-RU";
      utter.rate = 0.9;
      window.speechSynthesis.speak(utter);
    } catch (_err) {
      // Silent fallback
    }
  }
}

function hidePopover() {
  els.wordPopover.hidden = true;
}

function syncWordSpansAndCoverage(lemma, status) {
  if (els.sentencesList) {
    els.sentencesList.querySelectorAll(".ru-word").forEach((el) => {
      if (el.dataset.lemma === lemma) {
        el.classList.toggle("word-learning", status === "learning");
        el.classList.toggle("word-known", status === "known");
      }
    });
  }
  if (state.episodePayload && state.episodePayload.episode) {
    const plain = (state.episodePayload.episode.sentences || [])
      .map((s) => s.ru || "")
      .join("\n");
    const cov = store.analyzeText(plain);
    state.episodePayload.coverage = cov;
    els.episodeCoverageBadge.textContent =
      `Bilinen: %${formatTrDecimal(cov.known_pct, 1)} · Tanıdık: %${formatTrDecimal(cov.familiar_pct, 1)} (${cov.total_tokens} kelime)`;
  }
}

async function handleWordClick(spanEl, surfaceWord, lemma, trMeaning) {
  const rect = spanEl.getBoundingClientRect();
  state.lastClickedWord = surfaceWord;
  els.popoverWord.textContent = surfaceWord;
  els.popoverLemma.textContent = `kök: ${lemma}`;
  els.popoverTr.textContent = trMeaning || "(bağlam anlamı yok)";
  els.wordPopover.hidden = false;

  const popW = Math.min(280, window.innerWidth - 24);
  let left = rect.left + rect.width / 2 - popW / 2;
  left = Math.max(12, Math.min(left, window.innerWidth - popW - 12));
  let top = rect.top - 108;
  if (top < 12) top = rect.bottom + 8;
  els.wordPopover.style.left = `${left}px`;
  els.wordPopover.style.top = `${top}px`;

  playWordPronunciation(surfaceWord);

  const currentStatus =
    (state.episodePayload &&
      state.episodePayload.word_statuses &&
      state.episodePayload.word_statuses[lemma]) ||
    "new";
  const isCurrentlyLearning =
    currentStatus === "learning" || state.clickedLemmasThisRun.has(lemma);

  if (isCurrentlyLearning) {
    state.clickedLemmasThisRun.delete(lemma);
    els.popoverFoot.textContent = "Oturmuş işaretlendi · Tekrardan çıkarıldı ✓";
    els.popoverFoot.classList.add("known-foot");
    if (state.episodePayload && state.episodePayload.word_statuses) {
      state.episodePayload.word_statuses[lemma] = "known";
    }
    syncWordSpansAndCoverage(lemma, "known");

    try {
      await store.setWordStatus(lemma, "known", trMeaning);
      syncWordSpansAndCoverage(lemma, "known");
      refreshAppState();
    } catch (_err) {
      // Keep UI calm
    }
    return;
  }

  state.clickedLemmasThisRun.add(lemma);
  els.popoverFoot.textContent = "Tekrar havuzuna eklendi ✓ (çıkarmak için tekrar tıkla)";
  els.popoverFoot.classList.remove("known-foot");
  if (state.episodePayload && state.episodePayload.word_statuses) {
    state.episodePayload.word_statuses[lemma] = "learning";
  }
  syncWordSpansAndCoverage(lemma, "learning");

  try {
    await store.recordWordClick(lemma, trMeaning);
    syncWordSpansAndCoverage(lemma, "learning");
    refreshAppState();
  } catch (_err) {
    // Keep UI calm
  }
}

async function flushReadingSeconds() {
  if (state.unflushedSec < 15) return;
  const toSend = Math.min(600, Math.floor(state.unflushedSec));
  state.unflushedSec -= toSend;
  try {
    await store.logReadingSeconds(toSend);
    refreshAppState();
  } catch (_err) {
    state.unflushedSec += toSend;
  }
}

function startActiveTimer() {
  state.lastTickTs = Date.now();
  setInterval(() => {
    const now = Date.now();
    const delta = (now - state.lastTickTs) / 1000;
    state.lastTickTs = now;
    const readTabActive = qs("tab-read").classList.contains("active");
    if (document.visibilityState === "visible" && readTabActive && delta > 0 && delta < 5) {
      state.sessionActiveSec += delta;
      state.unflushedSec += delta;
      els.activeTimerBadge.textContent = `⏱ ${formatMMSS(state.sessionActiveSec)}`;
      if (state.unflushedSec >= 30) {
        flushReadingSeconds();
      }
    }
  }, 1000);
}

async function completeEpisode() {
  if (!state.episodePayload) return;
  const epId = state.episodePayload.episode.id;
  const note = els.episodeNoteInput.value.trim();
  const durationToLog = Math.max(0, Math.floor(state.unflushedSec));
  els.btnCompleteEpisode.disabled = true;
  try {
    await store.completeEpisode({
      episodeId: epId,
      passMode: state.readingMode,
      durationSec: durationToLog,
      difficulty: state.difficulty,
      note,
      clickedLemmas: Array.from(state.clickedLemmasThisRun),
    });
    state.unflushedSec = 0;
    state.clickedLemmasThisRun.clear();
    els.episodeNoteInput.value = "";
    refreshAppState();
    await loadEpisode(epId, false);
    els.completeFeedback.textContent = "Kaydedildi ✓";
    showToast(
      store.currentUser
        ? "Bölüm ilerlemesi buluta kaydedildi."
        : "Bölüm ilerlemesi bu cihaza kaydedildi."
    );
    setTimeout(() => {
      els.completeFeedback.textContent = "";
    }, 3000);
  } catch (_err) {
    els.completeFeedback.textContent = "Kayıt sırasında hata oluştu.";
  } finally {
    els.btnCompleteEpisode.disabled = false;
  }
}

function renderYouTube() {
  const yt = (state.appState && state.appState.youtube) || { videos: [], playlists: [], tip_tr: "" };
  els.ytTipBox.textContent = yt.tip_tr || "";

  els.ytPlaylists.innerHTML = "";
  (yt.playlists || []).forEach((pl) => {
    const card = document.createElement("div");
    card.className = "playlist-card";
    const h4 = document.createElement("h4");
    h4.textContent = pl.title;
    const p = document.createElement("p");
    p.textContent = pl.note_tr || "";
    const wrap = document.createElement("div");
    const a = document.createElement("a");
    a.className = "outline-btn";
    a.href = pl.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = "Oynatma Listesini Aç ↗";
    wrap.appendChild(a);
    card.appendChild(h4);
    card.appendChild(p);
    card.appendChild(wrap);
    els.ytPlaylists.appendChild(card);
  });

  els.ytVideosList.innerHTML = "";
  (yt.videos || []).forEach((vid) => {
    const row = document.createElement("div");
    row.className = "video-row";

    const info = document.createElement("div");
    info.className = "video-info";
    const ord = document.createElement("span");
    ord.className = "video-order";
    ord.textContent = String(vid.order);
    const metaBox = document.createElement("div");
    const titleEl = document.createElement("div");
    titleEl.className = "video-title";
    titleEl.textContent = vid.title;
    const metaEl = document.createElement("div");
    metaEl.className = "video-meta";
    metaEl.textContent = `${vid.channel} · ${vid.duration}`;
    metaBox.appendChild(titleEl);
    metaBox.appendChild(metaEl);
    info.appendChild(ord);
    info.appendChild(metaBox);

    const actions = document.createElement("div");
    actions.className = "video-actions";

    const badge = document.createElement("span");
    const watches = vid.watches || 0;
    badge.className = "watch-badge" + (watches >= 2 ? " done" : "");
    badge.textContent = watches >= 2 ? `${watches}× ✓` : `${watches}×`;
    actions.appendChild(badge);

    const link = document.createElement("a");
    link.className = "outline-btn";
    link.href = vid.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Aç ↗";
    actions.appendChild(link);

    const logBtn = document.createElement("button");
    logBtn.type = "button";
    logBtn.className = "primary-btn";
    logBtn.textContent = `İzledim (+${vid.duration_min} dk)`;
    logBtn.addEventListener("click", async () => {
      try {
        await store.logVideoWatch(vid.id, vid.title, vid.duration_min);
        refreshAppState();
        showToast(`+${vid.duration_min} dk video kaydedildi.`);
      } catch (_err) {
        showToast("Video kaydı başarısız.");
      }
    });
    actions.appendChild(logBtn);

    row.appendChild(info);
    row.appendChild(actions);
    els.ytVideosList.appendChild(row);
  });
}

function renderWordsAndNotes() {
  const grouped = (state.appState && state.appState.words_grouped) || { learning: [], known: [] };
  const learning = grouped.learning || [];
  const known = grouped.known || [];
  els.learningCountPill.textContent = String(learning.length);
  els.knownCountPill.textContent = String(known.length);

  function fillList(container, items, targetStatus, btnLabel) {
    container.innerHTML = "";
    if (!items.length) {
      const empty = document.createElement("p");
      empty.className = "muted small";
      empty.textContent = "Henüz kayıt yok.";
      container.appendChild(empty);
      return;
    }
    items.forEach((w) => {
      const row = document.createElement("div");
      row.className = "word-row";
      const left = document.createElement("div");
      left.className = "word-row-left";
      const lemmaEl = document.createElement("span");
      lemmaEl.className = "word-row-lemma";
      lemmaEl.textContent = w.lemma;
      const metaEl = document.createElement("span");
      metaEl.className = "word-row-meta";
      const meaning = w.sample_tr ? `${w.sample_tr} · ` : "";
      metaEl.textContent = `${meaning}karşılaşma: ${w.encounters} · tık: ${w.clicks}`;
      left.appendChild(lemmaEl);
      left.appendChild(metaEl);

      const actions = document.createElement("div");
      actions.className = "word-row-actions";

      const speakBtn = document.createElement("button");
      speakBtn.type = "button";
      speakBtn.className = "sent-icon-btn";
      speakBtn.title = "Kelimeyi dinle (Aida)";
      speakBtn.textContent = "🔊";
      speakBtn.addEventListener("click", () => playWordPronunciation(w.lemma));

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mini-btn";
      btn.textContent = btnLabel;
      btn.addEventListener("click", async () => {
        try {
          await store.setWordStatus(w.lemma, targetStatus);
          refreshAppState();
          if (state.episodePayload && state.episodePayload.word_statuses) {
            state.episodePayload.word_statuses[w.lemma] = targetStatus;
            renderEpisode();
          }
        } catch (_err) {
          showToast("Güncelleme başarısız.");
        }
      });

      actions.appendChild(speakBtn);
      actions.appendChild(btn);
      row.appendChild(left);
      row.appendChild(actions);
      container.appendChild(row);
    });
  }

  fillList(els.learningWordsList, learning, "known", "Oturdu ✓");
  fillList(els.knownWordsList, known, "learning", "Tekrara Al");

  const notes = (state.appState && state.appState.summary && state.appState.summary.recent_notes) || [];
  els.recentNotesList.innerHTML = "";
  if (!notes.length) {
    els.recentNotesList.innerHTML = `<p class="muted small">Henüz not eklemedin.</p>`;
    return;
  }
  notes.forEach((n) => {
    const div = document.createElement("div");
    div.className = "note-item";
    const meta = document.createElement("div");
    meta.className = "note-item-meta";
    meta.textContent = `${n.episode_id || "Genel"} · ${(n.created_at || "").slice(0, 10)}`;
    const body = document.createElement("div");
    body.textContent = n.note;
    div.appendChild(meta);
    div.appendChild(body);
    els.recentNotesList.appendChild(div);
  });
}

function analyzeText() {
  const text = els.analyzeInput.value.trim();
  if (!text) {
    showToast("Önce Rusça bir metin yapıştır.");
    return;
  }
  const r = store.analyzeText(text);
  const cls =
    r.verdict_level === "ideal"
      ? "metric-ideal"
      : r.verdict_level === "borderline"
      ? "metric-borderline"
      : "metric-heavy";
  const box = els.analyzeResult;
  box.hidden = false;
  box.innerHTML = `
    <div class="analyze-metrics">
      <div><div class="muted small">Bilinen (oturmuş)</div><div class="metric-big ${cls}">%${formatTrDecimal(r.known_pct, 1)}</div></div>
      <div><div class="muted small">Tanıdık (+tekrar)</div><div class="metric-big">%${formatTrDecimal(r.familiar_pct, 1)}</div></div>
      <div><div class="muted small">Toplam / Yeni kelime</div><div class="metric-big">${r.total_tokens} / ${r.new_tokens}</div></div>
    </div>
    <p style="margin:0 0 8px;"></p>
  `;
  box.lastElementChild.textContent = r.verdict_tr;

  if (r.top_unknown_lemmas && r.top_unknown_lemmas.length) {
    const label = document.createElement("div");
    label.className = "muted small";
    label.textContent = "En sık bilinmeyen kökler:";
    const chips = document.createElement("div");
    chips.className = "unknown-chips";
    r.top_unknown_lemmas.forEach((item) => {
      const span = document.createElement("span");
      span.className = "chip";
      span.textContent = `${item.lemma} (${item.count}×)`;
      chips.appendChild(span);
    });
    box.appendChild(label);
    box.appendChild(chips);
  }
}

function downloadProgressJson() {
  const report = store.exportProgressReport();
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `rusca-edinim-ilerleme-${report.generated_at.slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast("İlerleme JSON dosyası indirildi.");
}

async function copyProgressJson() {
  const report = store.exportProgressReport();
  const text = JSON.stringify(report, null, 2);
  try {
    await navigator.clipboard.writeText(text);
    showToast("İlerleme raporu panoya kopyalandı.");
  } catch (_err) {
    showToast("Kopyalanamadı; İndir butonunu kullanabilirsin.");
  }
}

function setImportStatus(msg, color = "") {
  if (!els.authImportStatus) return;
  if (!msg) {
    els.authImportStatus.hidden = true;
    els.authImportStatus.textContent = "";
    els.authImportStatus.style.color = "";
    return;
  }
  els.authImportStatus.hidden = false;
  els.authImportStatus.textContent = msg;
  els.authImportStatus.style.color = color;
}

async function handleImportJsonFile(ev) {
  const file = ev.target.files && ev.target.files[0];
  if (!file) return;
  setImportStatus("Yükleniyor...", "var(--text-muted)");
  showToast("Veriler yükleniyor...");
  try {
    const raw = await file.text();
    const parsed = JSON.parse(raw);
    const res = await store.importProgressBackup(parsed);
    refreshAppState();
    await loadEpisode(state.currentEpisodeId, false);
    const c = res.counts;
    const summaryTxt = `${c.words} kelime, ${c.daily} gün, ${c.runs} bölüm, ${c.notes} not`;
    if (res.uploadedToCloud) {
      const okMsg = `Buluta yüklendi ✓ (${summaryTxt})`;
      setImportStatus(okMsg, "var(--accent)");
      showToast(okMsg);
      setTimeout(() => {
        if (!els.authModalBackdrop.hidden) closeAuthModal();
      }, 1200);
    } else {
      const localMsg = `Bu cihaza yüklendi (${summaryTxt}). Buluta aktarmak için giriş yap.`;
      setImportStatus(localMsg, "var(--learning-underline)");
      showToast(localMsg);
      openAuthModal();
    }
  } catch (err) {
    console.error("JSON import error:", err);
    const errMsg = (err && err.message) || "JSON dosyası okunamadı.";
    setImportStatus(`Hata: ${errMsg}`, "var(--danger)");
    showToast(errMsg);
  } finally {
    els.importJsonFile.value = "";
  }
}

function openAuthModal() {
  els.authError.hidden = true;
  els.authError.textContent = "";
  setImportStatus("");
  renderAuthUI();
  els.authModalBackdrop.hidden = false;
}

function closeAuthModal() {
  els.authModalBackdrop.hidden = true;
}

function setAuthMode(mode) {
  state.authMode = mode;
  document.querySelectorAll("[data-auth-mode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.authMode === mode);
  });
  els.authSubmitBtn.textContent = mode === "signup" ? "Hesap Oluştur ve Senkronize Et" : "Giriş Yap";
  els.authPassword.setAttribute("autocomplete", mode === "signup" ? "new-password" : "current-password");
  els.authError.hidden = true;
}

function renderAllMeta() {
  renderAuthUI();
  renderTopStats(state.appState.summary);
  renderDailyTasks();
  renderEpisodePills();
  renderYouTube();
  renderWordsAndNotes();
}

async function loadEpisode(epId, stopPlayback = true) {
  if (stopPlayback) {
    stopAudio();
    state.currentSentenceIndex = 0;
  }
  state.currentEpisodeId = epId;
  state.revealedSentenceIds.clear();
  state.clickedLemmasThisRun.clear();
  hidePopover();
  try {
    const payload = await store.loadEpisode(epId);
    state.episodePayload = payload;
    if (stopPlayback) {
      state.loadedFullUrl = "";
      if (payload.audio && payload.audio.mode === "segments" && payload.audio.full_url) {
        ensureFullAudioLoaded();
      }
    }
    renderEpisodePills();
    renderEpisode();
  } catch (_err) {
    showToast("Bölüm yüklenemedi.");
  }
}

function setReadingMode(mode) {
  state.readingMode = mode;
  document.querySelectorAll(".seg-btn[data-mode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
  renderEpisode();
}

function bindEvents() {
  els.themeToggleBtn.addEventListener("click", toggleTheme);
  els.authBtn.addEventListener("click", openAuthModal);
  els.authModalClose.addEventListener("click", closeAuthModal);
  els.authModalBackdrop.addEventListener("click", (ev) => {
    if (ev.target === els.authModalBackdrop) closeAuthModal();
  });

  document.querySelectorAll("[data-auth-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setAuthMode(btn.dataset.authMode));
  });

  els.authForm.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    els.authError.hidden = true;
    els.authSubmitBtn.disabled = true;
    const email = els.authEmail.value.trim();
    const password = els.authPassword.value;
    try {
      if (state.authMode === "signup") {
        await store.signUpEmail(email, password);
        showToast("Hesap oluşturuldu! Bulut kaydı aktif ✓");
      } else {
        await store.signInEmail(email, password);
        showToast("Giriş yapıldı! Bulut kaydı aktif ✓");
      }
      els.authPassword.value = "";
      closeAuthModal();
    } catch (err) {
      els.authError.textContent = (err && err.message) || "İşlem başarısız.";
      els.authError.hidden = false;
    } finally {
      els.authSubmitBtn.disabled = false;
    }
  });

  els.authLogoutBtn.addEventListener("click", async () => {
    await store.signOutUser();
    showToast("Çıkış yapıldı.");
    closeAuthModal();
  });

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  els.taskNewEp.addEventListener("click", () => {
    setReadingMode("bilingual");
    loadEpisode(els.taskNewEp.dataset.targetEp || "ep001");
    switchTab("read");
  });

  els.taskReviewEp.addEventListener("click", () => {
    setReadingMode("flow");
    loadEpisode(els.taskReviewEp.dataset.targetEp || "ep001");
    switchTab("read");
  });

  els.taskVideo.addEventListener("click", () => switchTab("youtube"));

  document.querySelectorAll(".seg-btn[data-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setReadingMode(btn.dataset.mode));
  });

  document.querySelectorAll(".diff-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.difficulty = btn.dataset.difficulty;
      document.querySelectorAll(".diff-btn").forEach((b) => {
        b.classList.toggle("selected", b === btn);
      });
    });
  });

  els.btnPlayToggle.addEventListener("click", togglePlaySequence);
  els.btnPrevSent.addEventListener("click", handlePrevOrRewind);
  els.btnStop.addEventListener("click", stopAudio);

  els.speedSelect.addEventListener("change", () => {
    state.playbackRate = Number(els.speedSelect.value) || 0.85;
    els.audioEl.playbackRate = state.playbackRate;
  });

  els.pauseSelect.addEventListener("change", () => {
    state.interSentencePauseMs = Number(els.pauseSelect.value) || 1000;
  });

  els.audioEl.addEventListener("ended", () => {
    clearSegmentTimer();
    if (isSegmentsMode()) {
      stopAudio();
      els.playerStatus.textContent = "Bitti ✓";
      return;
    }
    if (state.isPlayingSequence) {
      const nextIdx = state.currentSentenceIndex + 1;
      const urls = getSentenceUrls();
      if (nextIdx >= urls.length) {
        stopAudio();
        els.playerStatus.textContent = "Bitti ✓";
        return;
      }
      state.pauseTimer = setTimeout(() => {
        if (state.isPlayingSequence) {
          playSentenceAt(nextIdx, true);
        }
      }, state.interSentencePauseMs);
    } else {
      state.playingSingleIndex = null;
      els.playerStatus.textContent = "Hazır";
      highlightActiveSentence(null);
    }
  });

  els.btnCompleteEpisode.addEventListener("click", completeEpisode);
  els.btnAnalyzeText.addEventListener("click", analyzeText);
  els.importJsonFile.addEventListener("change", handleImportJsonFile);
  [els.btnImportJson, els.authImportJsonBtn].forEach((lbl) => {
    lbl.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        els.importJsonFile.click();
      }
    });
  });
  els.btnExportJson.addEventListener("click", downloadProgressJson);
  if (els.authExportJsonBtn) {
    els.authExportJsonBtn.addEventListener("click", () => {
      downloadProgressJson();
      setImportStatus("Yedek JSON dosyası indirildi ✓", "var(--accent)");
    });
  }
  els.btnCopyJson.addEventListener("click", copyProgressJson);

  els.btnFillSample.addEventListener("click", () => {
    if (state.episodePayload) {
      els.analyzeInput.value = state.episodePayload.episode.sentences
        .map((s) => s.ru)
        .join("\n");
      analyzeText();
    }
  });

  els.popoverSpeakBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    if (state.lastClickedWord) {
      playWordPronunciation(state.lastClickedWord);
    }
  });

  document.addEventListener("click", (ev) => {
    if (!els.wordPopover.hidden && !els.wordPopover.contains(ev.target)) {
      hidePopover();
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushReadingSeconds();
    }
  });
}

async function init() {
  [
    ["todayMinText", "today-min-text"],
    ["todayProgressFill", "today-progress-fill"],
    ["lifetimeHoursText", "lifetime-hours-text"],
    ["wordCountsText", "word-counts-text"],
    ["dailyBreakdownText", "daily-breakdown-text"],
    ["authBtn", "auth-btn"],
    ["authBtnLabel", "auth-btn-label"],
    ["themeToggleBtn", "theme-toggle-btn"],
    ["taskNewEp", "task-new-ep"],
    ["taskNewEpSub", "task-new-ep-sub"],
    ["taskReviewEp", "task-review-ep"],
    ["taskReviewEpSub", "task-review-ep-sub"],
    ["taskVideo", "task-video"],
    ["taskVideoSub", "task-video-sub"],
    ["episodePills", "episode-pills"],
    ["episodeCoverageBadge", "episode-coverage-badge"],
    ["downloadFullAudio", "download-full-audio"],
    ["epSeriesTag", "ep-series-tag"],
    ["epTitleRu", "ep-title-ru"],
    ["epTitleTr", "ep-title-tr"],
    ["epSocialFocus", "ep-social-focus"],
    ["voiceBadge", "voice-badge"],
    ["activeTimerBadge", "active-timer-badge"],
    ["btnPlayToggle", "btn-play-toggle"],
    ["btnPrevSent", "btn-prev-sent"],
    ["btnStop", "btn-stop"],
    ["speedSelect", "speed-select"],
    ["pauseSelect", "pause-select"],
    ["playerStatus", "player-status"],
    ["sentencesList", "sentences-list"],
    ["episodeNoteInput", "episode-note-input"],
    ["btnCompleteEpisode", "btn-complete-episode"],
    ["completeFeedback", "complete-feedback"],
    ["ytTipBox", "yt-tip-box"],
    ["ytPlaylists", "yt-playlists"],
    ["ytVideosList", "yt-videos-list"],
    ["analyzeInput", "analyze-input"],
    ["btnAnalyzeText", "btn-analyze-text"],
    ["btnImportJson", "btn-import-json"],
    ["importJsonFile", "import-json-file"],
    ["btnExportJson", "btn-export-json"],
    ["btnCopyJson", "btn-copy-json"],
    ["btnFillSample", "btn-fill-sample"],
    ["analyzeResult", "analyze-result"],
    ["learningCountPill", "learning-count-pill"],
    ["knownCountPill", "known-count-pill"],
    ["learningWordsList", "learning-words-list"],
    ["knownWordsList", "known-words-list"],
    ["recentNotesList", "recent-notes-list"],
    ["wordPopover", "word-popover"],
    ["popoverWord", "popover-word"],
    ["popoverSpeakBtn", "popover-speak-btn"],
    ["popoverLemma", "popover-lemma"],
    ["popoverTr", "popover-tr"],
    ["popoverFoot", "popover-foot"],
    ["authModalBackdrop", "auth-modal-backdrop"],
    ["authModalClose", "auth-modal-close"],
    ["authSignedOutView", "auth-signed-out-view"],
    ["authSignedInView", "auth-signed-in-view"],
    ["authForm", "auth-form"],
    ["authEmail", "auth-email"],
    ["authPassword", "auth-password"],
    ["authError", "auth-error"],
    ["authSubmitBtn", "auth-submit-btn"],
    ["authUserEmail", "auth-user-email"],
    ["authCloudStatus", "auth-cloud-status"],
    ["authImportJsonBtn", "auth-import-json-btn"],
    ["authExportJsonBtn", "auth-export-json-btn"],
    ["authImportStatus", "auth-import-status"],
    ["authLogoutBtn", "auth-logout-btn"],
    ["toast", "toast"],
    ["audioEl", "audio-el"],
    ["wordAudioEl", "word-audio-el"],
  ].forEach(([prop, id]) => {
    els[prop] = qs(id);
  });

  state.audioEl = els.audioEl;
  state.wordAudioEl = els.wordAudioEl;
  initTheme();
  bindEvents();

  try {
    await store.loadStaticAssets();
    state.appState = store.getAppState();
    ensureWordSpriteLoaded();
    renderAllMeta();

    const firstEp = (state.appState.episodes && state.appState.episodes[0]) || null;
    if (firstEp) {
      await loadEpisode(firstEp.id);
    }

    store.onAuthChange(({ migrated, syncing }) => {
      if (syncing) {
        refreshAppState();
        return;
      }
      refreshAppState();
      if (state.episodePayload) {
        loadEpisode(state.currentEpisodeId, false);
      }
      if (migrated) {
        showToast("Yerel ilerlemen buluta aktarıldı ✓");
      }
    });

    startActiveTimer();
  } catch (err) {
    showToast("İçerik dosyaları yüklenemedi.");
    console.error(err);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}
