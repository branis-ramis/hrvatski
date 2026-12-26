(function () {
  "use strict";

  var MAX_DAY = 30;
  var DAYS_PER_MONTH = 30;
  var MAX_CARDS = 12;
  var REVIEW_DAYS = [2, 7, 30];
  var WORD_REVIEW_DAYS = [2, 7, 30];
  var MILESTONES = [3, 7, 14, 30];
  var STORE_KEY = "hrvatski-v1";
  var WHO_KEY = "hrvatski-who";
  var QUEUE_KEY = "hrvatski-events";
  var RATE = 0.86;
  var SLOW_RATE = 0.58;
  var LISTEN_TIMEOUT_MS = 15000;
  var RELEASE_GRACE_MS = 1000;
  var END_GRACE_MS = 700;
  var BASE_PX = 17;
  var TYPE_CAP = 1.35;

  var stage = document.getElementById("stage");
  var nextBtn = document.getElementById("next");
  var progressEl = document.getElementById("progress");
  var progressLabel = document.getElementById("progress-label");
  var barEl = document.getElementById("bar");
  var barFill = document.getElementById("bar-fill");

  var SpeechRecognitionCtor =
    window.SpeechRecognition || window.webkitSpeechRecognition || null;

  var phrases = [];
  var words = [];
  var situations = {};
  var state = null;
  var cards = [];
  var index = 0;
  var croatianVoice = null;
  var voicesReady = false;
  var recognition = null;
  var listenTimer = null;
  var listening = false;
  var holding = false;
  var gotResult = false;
  var released = false;
  var stopping = false;
  var finalText = "";
  var interimText = "";
  var heardList = [];
  var graceTimer = null;
  var sessionSeq = 0;
  var touchX = null;
  var autoplayPending = false;
  var speakToken = 0;
  var lastRate = RATE;
  var revealed = false;
  var loadError = "";
  var who = "";
  var flushBusy = false;
  var player = null;
  var audioUnlocked = false;
  var audioMissing = false;
  var filePlayed = false;
  var fileFailed = false;
  var synthesisFailed = false;
  var SILENT_MP3 =
    "data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjYwLjE2LjEwMAAAAAAAAAAAAAAA//NwwAAAAAAA" +
    "AAAAAEluZm8AAAAPAAAACAAAAYYAiIiIiIiIiIiIiIiImZmZmZmZmZmZmZmZqqqqqqqqqqqq" +
    "qqqqqru7u7u7u7u7u7u7u8zMzMzMzMzMzMzMzMzd3d3d3d3d3d3d3d3u7u7u7u7u7u7u7u7u" +
    "////////////////AAAAAExhdmM2MC4zMQAAAAAAAAAAAAAAACQC1AAAAAAAAAGGL7FozgAA" +
    "AAAAAAAAAAAAAAD/8xDEAAAAA0gAAAAATEFNRTMuMTAwVVVVVf/zEMQNAAADSAAAAABVVVVV" +
    "VVVVVVVVVVVV//MQxBoAAANIAAAAAFVVVVVVVVVVVVVVVVX/8xDEJwAAA0gAAAAAVVVVVVVV" +
    "VVVVVVVVVf/zEMQ0AAADSAAAAABVVVVVVVVVVVVVVVVV//MQxEEAAANIAAAAAFVVVVVVVVVV" +
    "VVVVVVX/8xDETgAAA0gAAAAAVVVVVVVVVVVVVVVVVf/zEMRbAAADSAAAAABVVVVVVVVVVVVV" +
    "VVVV";

  function todayStamp() {
    var now = new Date();
    var month = String(now.getMonth() + 1).padStart(2, "0");
    var day = String(now.getDate()).padStart(2, "0");
    return now.getFullYear() + "-" + month + "-" + day;
  }

  function daysBetween(start, end) {
    var a = Date.parse(start + "T12:00:00");
    var b = Date.parse(end + "T12:00:00");
    return Math.round((b - a) / 86400000);
  }

  function debugDay() {
    var match = /[?&]day=(\d+)(?:&|$)/.exec(location.search);
    var n;
    if (!match) return null;
    n = parseInt(match[1], 10);
    if (!n || n < 1) return null;
    return n;
  }

  function previewHear() {
    return /[?&]preview=hear(?:&|$)/.test(location.search);
  }

  function whoReset() {
    return /[?&]who=reset(?:&|$)/.test(location.search);
  }

  function isStandalone() {
    return (
      window.navigator.standalone === true ||
      (window.matchMedia &&
        window.matchMedia("(display-mode: standalone)").matches)
    );
  }

  function recognitionSupported() {
    return typeof SpeechRecognitionCtor === "function";
  }

  function synthesisSupported() {
    return "speechSynthesis" in window && "SpeechSynthesisUtterance" in window;
  }

  function endpoint() {
    var cfg = window.HRVATSKI_CONFIG || {};
    return String(cfg.ENDPOINT || "").replace(/\/+$/, "");
  }

  function audioFilesEnabled() {
    var cfg = window.HRVATSKI_CONFIG || {};
    return cfg.AUDIO_FILES === true;
  }

  function wordsEnabled() {
    var cfg = window.HRVATSKI_CONFIG || {};
    return cfg.WORDS === true;
  }

  function firstInterval(days) {
    if (days && days.length && days[0] > 0) return days[0];
    return 1;
  }

  function loadWho() {
    try {
      var value = localStorage.getItem(WHO_KEY);
      if (value === "mama" || value === "oco") return value;
    } catch (e) {}
    return "";
  }

  function saveWho(value) {
    who = value;
    try {
      localStorage.setItem(WHO_KEY, value);
    } catch (e) {}
  }

  function clearWho() {
    who = "";
    try {
      localStorage.removeItem(WHO_KEY);
    } catch (e) {}
  }

  function g(fem, masc, neutral) {
    if (who === "mama") return fem;
    if (who === "oco") return masc;
    return neutral != null ? neutral : fem;
  }

  function emptyState() {
    return {
      firstOpen: todayStamp(),
      welcomeDone: false,
      installSeen: false,
      sessionKey: "",
      sessionDay: 1,
      sessionComplete: false,
      scheduleApplied: false,
      sessionIndex: 0,
      sessionCards: [],
      results: {},
      phrases: {},
      words: {},
      practised: [],
      milestonesSeen: {},
      finishedDates: {}
    };
  }

  function loadState() {
    var raw;
    var parsed;
    try {
      raw = localStorage.getItem(STORE_KEY);
      parsed = raw ? JSON.parse(raw) : null;
    } catch (e) {
      parsed = null;
    }
    if (!parsed || typeof parsed !== "object") return emptyState();
    if (!parsed.firstOpen) parsed.firstOpen = todayStamp();
    if (!parsed.phrases) parsed.phrases = {};
    if (!parsed.words) parsed.words = {};
    if (!parsed.results) parsed.results = {};
    if (!parsed.sessionCards) parsed.sessionCards = [];
    if (!parsed.practised) parsed.practised = [];
    if (!parsed.milestonesSeen) parsed.milestonesSeen = {};
    if (!parsed.finishedDates) parsed.finishedDates = {};
    return parsed;
  }

  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {}
  }

  function currentDay() {
    var forced = debugDay();
    if (forced) return forced;
    return daysBetween(state.firstOpen, todayStamp()) + 1;
  }

  function sessionKeyFor(day) {
    if (debugDay()) return "debug-" + day;
    return todayStamp();
  }

  function phraseById(id) {
    var i;
    for (i = 0; i < phrases.length; i++) {
      if (phrases[i].id === id) return phrases[i];
    }
    return null;
  }

  function wordById(id) {
    var i;
    for (i = 0; i < words.length; i++) {
      if (words[i].id === id) return words[i];
    }
    return null;
  }

  function situationLabel(phrase) {
    var item = phrase && situations[phrase.situation];
    if (item && item.sk) return item.sk;
    return (phrase && phrase.situation) || "";
  }

  function situationColor(phrase) {
    var item = phrase && situations[phrase.situation];
    if (item && item.color) return item.color;
    return "#f6e0d0";
  }

  function fold(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/đ/g, "dj")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function foldD(text) {
    return fold(text).replace(/dj/g, "d");
  }

  function levenshtein(a, b) {
    var i;
    var j;
    var prev = [];
    var cur = [];
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur[0] = i;
      for (j = 1; j <= b.length; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      }
      prev = cur.slice();
    }
    return prev[b.length];
  }

  function editDistance(a, b) {
    return Math.min(levenshtein(a, b), levenshtein(a.replace(/dj/g, "d"), b.replace(/dj/g, "d")));
  }

  function similarity(a, b) {
    var max = Math.max(a.replace(/dj/g, "d").length, b.replace(/dj/g, "d").length);
    if (!max) return 0;
    return 1 - editDistance(a, b) / max;
  }

  // Two words count as the same when they are equal after folding, differ by
  // one letter (short words), or are at least 70% alike in spelling.
  function wordsClose(a, b) {
    if (!a || !b) return false;
    if (a === b || a.replace(/dj/g, "d") === b.replace(/dj/g, "d")) return true;
    var dist = editDistance(a, b);
    var longest = Math.max(a.length, b.length);
    if (dist <= 1 && longest >= 3) return true;
    return similarity(a, b) >= 0.7;
  }

  function isCloseEnough(heard, target) {
    var h = fold(heard);
    var t = fold(target);
    var hw;
    var tw;
    var used;
    var hit = 0;
    var i;
    var j;
    if (!h || !t) return false;
    if (h === t || foldD(heard) === foldD(target)) return true;
    if (editDistance(h, t) <= 1) return true;
    if (similarity(h, t) >= 0.75) return true;
    hw = h.split(" ");
    tw = t.split(" ");
    used = {};
    for (i = 0; i < tw.length; i++) {
      for (j = 0; j < hw.length; j++) {
        if (used[j]) continue;
        if (wordsClose(tw[i], hw[j])) {
          used[j] = true;
          hit++;
          break;
        }
      }
    }
    // A word target must be said on its own (or with one filler word), and the
    // heard word must be close to the whole target, so "vas" in a longer
    // sentence does not pass for "pas".
    if (tw.length === 1) {
      if (hw.length > 2) return false;
      for (j = 0; j < hw.length; j++) {
        if (hw[j] === tw[0] || hw[j].replace(/dj/g, "d") === tw[0].replace(/dj/g, "d")) return true;
        if (hw.length === 1 && wordsClose(tw[0], hw[j]) && similarity(tw[0], hw[j]) >= 0.6) return true;
      }
      return false;
    }
    // Extra words beyond the target (plus one) mean a different sentence.
    if (hw.length > tw.length + 1) return false;
    // Two-word targets need both words; longer ones pass at 70%.
    if (tw.length === 2) return hit === 2;
    return hit / tw.length >= 0.7;
  }

  function phraseMatches(heard, phrase) {
    var i;
    var variants;
    if (!phrase) return false;
    if (isCloseEnough(heard, phrase.hr)) return true;
    variants = phrase.accept || [];
    for (i = 0; i < variants.length; i++) {
      if (isCloseEnough(heard, variants[i])) return true;
    }
    return false;
  }

  function findCroatianVoice(voices) {
    var i;
    var v;
    var fallback = null;
    for (i = 0; i < voices.length; i++) {
      v = voices[i];
      if (/^hr(-|$)/i.test(v.lang || "")) return v;
    }
    for (i = 0; i < voices.length; i++) {
      v = voices[i];
      if (/croat|hrvat|lana/i.test((v.name || "") + " " + (v.voiceURI || ""))) {
        fallback = v;
        break;
      }
    }
    return fallback;
  }

  function showNotice(text) {
    var notice = document.getElementById("notice");
    if (!notice) return;
    if (!text) {
      notice.hidden = true;
      notice.textContent = "";
      return;
    }
    notice.hidden = false;
    notice.textContent = text;
    fitLayout();
  }

  function synthesisUnavailable() {
    if (!synthesisSupported()) return true;
    if (voicesReady && !croatianVoice) return true;
    return synthesisFailed;
  }

  function phraseNotice() {
    if (audioFilesEnabled()) {
      if (filePlayed || !fileFailed) return "";
      if (!synthesisUnavailable()) return "";
      if (!synthesisSupported()) {
        return "Hlas sa tu nedá prehrať. Vetu si môžeš prečítať.";
      }
      return "Chorvátsky hlas tu nie je. Vetu si môžeš prečítať.";
    }
    if (!synthesisSupported()) {
      return "Hlas sa tu nedá prehrať. Vetu si môžeš prečítať.";
    }
    if (voicesReady && !croatianVoice) {
      return "Chorvátsky hlas tu nie je. Vetu si môžeš prečítať.";
    }
    return "";
  }

  function sayNotice() {
    if (!recognitionSupported()) {
      return "Povedz to nahlas a potom si to ukáž.";
    }
    return "";
  }

  function currentCard() {
    return cards[index] || null;
  }

  function currentPhrase() {
    var card = currentCard();
    if (!card) return null;
    if (card.phraseId) return phraseById(card.phraseId);
    if (card.wordId) return wordById(card.wordId);
    return null;
  }

  function refreshNotices() {
    var card = currentCard();
    if (listening || !card) return;
    if (card.type === "phrase" || card.type === "word" || card.type === "hear") {
      showNotice(phraseNotice() || (card.type === "word" || card.type === "phrase" ? sayNotice() : ""));
    } else showNotice("");
  }

  function refreshVoices() {
    if (!synthesisSupported()) {
      voicesReady = true;
      croatianVoice = null;
      refreshNotices();
      return;
    }
    var voices = window.speechSynthesis.getVoices() || [];
    if (voices.length) {
      voicesReady = true;
      croatianVoice = findCroatianVoice(voices);
    }
    refreshNotices();
  }

  function monthFolderFor(id) {
    var match = /^m(\d+)/i.exec(String(id || ""));
    var num = match ? match[1] : "01";
    while (num.length < 2) num = "0" + num;
    return "month-" + num;
  }

  function phraseAudioUrl(id, slow) {
    return "./audio/" + monthFolderFor(id) + "/" + id + (slow ? "-slow" : "") + ".mp3";
  }

  function getPlayer() {
    if (player) return player;
    player = document.createElement("audio");
    player.setAttribute("playsinline", "true");
    player.setAttribute("webkit-playsinline", "true");
    player.preload = "auto";
    return player;
  }

  function stopPlayback() {
    speakToken += 1;
    if (player) {
      try {
        player.pause();
      } catch (e) {}
      player.onended = null;
      player.onerror = null;
    }
    if (synthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
    }
  }

  function unlockAudio(event) {
    var el;
    var attempt;
    var target = event && event.target;
    if (!audioFilesEnabled() || audioUnlocked) return;
    // Starting a silent clip in the same gesture that opens the mic can clash
    // with the audio session on iOS, so the mic press does not unlock audio.
    if (target && target.closest && target.closest("#mic")) return;
    el = getPlayer();
    try {
      el.src = SILENT_MP3;
      attempt = el.play();
      if (attempt && attempt.then) {
        attempt
          .then(function () {
            audioUnlocked = true;
            try {
              el.pause();
            } catch (e) {}
          })
          .catch(function () {});
      } else {
        audioUnlocked = true;
      }
    } catch (e) {}
  }

  function speakCroatian(text, rate, fromGesture, onDone) {
    var utterance;
    var token;
    var started = false;
    if (!synthesisSupported()) {
      synthesisFailed = true;
      refreshNotices();
      if (onDone) onDone();
      return;
    }
    try {
      window.speechSynthesis.cancel();
    } catch (e) {}
    lastRate = rate || RATE;
    utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = "hr-HR";
    utterance.rate = lastRate;
    if (croatianVoice) utterance.voice = croatianVoice;
    token = speakToken;
    utterance.onstart = function () {
      started = true;
      autoplayPending = false;
      synthesisFailed = false;
      refreshNotices();
    };
    utterance.onend = function () {
      if (token !== speakToken) return;
      if (onDone) onDone();
    };
    utterance.onerror = function (event) {
      var code = event && event.error;
      if (token !== speakToken) return;
      if (code === "interrupted" || code === "canceled") return;
      if (!fromGesture) autoplayPending = true;
      synthesisFailed = true;
      refreshNotices();
      if (onDone) onDone();
    };
    window.speechSynthesis.speak(utterance);
    if (!fromGesture) {
      setTimeout(function () {
        if (token !== speakToken || started) return;
        autoplayPending = true;
      }, 500);
    }
  }

  function playClip(url, text, rate, fromGesture, onDone) {
    var el = getPlayer();
    var token = speakToken;
    var settled = false;
    lastRate = rate || RATE;

    function failFile() {
      if (settled || token !== speakToken) return;
      settled = true;
      audioMissing = true;
      fileFailed = true;
      filePlayed = false;
      speakCroatian(text, rate, fromGesture, onDone);
      refreshNotices();
    }

    function succeed() {
      if (settled || token !== speakToken) return;
      settled = true;
      audioMissing = false;
      filePlayed = true;
      fileFailed = false;
      synthesisFailed = false;
      audioUnlocked = true;
      autoplayPending = false;
      refreshNotices();
      if (onDone) onDone();
    }

    el.onended = succeed;
    el.onerror = failFile;
    try {
      el.pause();
    } catch (e) {}
    el.src = url;
    try {
      var attempt = el.play();
      if (attempt && attempt.then) {
        attempt
          .then(function () {
            if (token !== speakToken) return;
            audioUnlocked = true;
            autoplayPending = false;
            audioMissing = false;
            filePlayed = true;
            fileFailed = false;
            synthesisFailed = false;
            refreshNotices();
          })
          .catch(function (err) {
            var name = err && err.name;
            if (token !== speakToken || settled) return;
            if (name === "NotAllowedError" || name === "AbortError") {
              if (!fromGesture) autoplayPending = true;
              return;
            }
            failFile();
          });
      }
    } catch (e) {
      failFile();
    }
  }

  function playPhrase(rate, fromGesture) {
    var phrase = currentPhrase();
    var card = currentCard();
    var slow = rate === SLOW_RATE;
    if (!phrase || !card) return;
    if (card.type !== "phrase" && card.type !== "word" && card.type !== "hear") return;
    stopPlayback();
    filePlayed = false;
    fileFailed = false;
    synthesisFailed = false;
    if (!audioFilesEnabled()) {
      speakCroatian(phrase.hr, rate, fromGesture);
      return;
    }
    playClip(phraseAudioUrl(phrase.id, slow), phrase.hr, rate, fromGesture, null);
  }

  function cardAudioUrls() {
    var card = currentCard();
    var phrase = currentPhrase();
    var urls = [];
    if (phrase && card && (card.type === "phrase" || card.type === "word" || card.type === "hear")) {
      urls.push(phraseAudioUrl(phrase.id, false));
      urls.push(phraseAudioUrl(phrase.id, true));
    }
    return urls;
  }

  function probeCardAudio() {
    var urls = cardAudioUrls();
    var pending;
    audioMissing = false;
    if (!audioFilesEnabled() || !urls.length) return;
    pending = urls.length;
    urls.forEach(function (url) {
      fetch(url)
        .then(function (res) {
          if (!res || !res.ok) audioMissing = true;
        })
        .catch(function () {
          audioMissing = true;
        })
        .then(function () {
          pending -= 1;
          if (!pending) refreshNotices();
        });
    });
  }

  function upcomingAudioUrls() {
    var day = state ? state.sessionDay || currentDay() : 1;
    var ahead = day + 3;
    var urls = [];
    var seen = {};
    var i;
    function add(url) {
      if (!url || seen[url]) return;
      seen[url] = true;
      urls.push(url);
    }
    for (i = 0; i < cards.length; i++) {
      if (cards[i].phraseId) {
        add(phraseAudioUrl(cards[i].phraseId, false));
        add(phraseAudioUrl(cards[i].phraseId, true));
      }
      if (cards[i].wordId) {
        add(phraseAudioUrl(cards[i].wordId, false));
        add(phraseAudioUrl(cards[i].wordId, true));
      }
    }
    for (i = 0; i < phrases.length; i++) {
      if (phrases[i].globalDay >= day && phrases[i].globalDay <= ahead) {
        add(phraseAudioUrl(phrases[i].id, false));
        add(phraseAudioUrl(phrases[i].id, true));
      }
    }
    if (wordsEnabled()) {
      for (i = 0; i < words.length; i++) {
        if (words[i].globalDay >= day && words[i].globalDay <= ahead) {
          add(phraseAudioUrl(words[i].id, false));
          add(phraseAudioUrl(words[i].id, true));
        }
      }
    }
    return urls;
  }

  function precacheUpcomingAudio() {
    var urls = upcomingAudioUrls();
    if (!audioFilesEnabled() || !urls.length || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.ready
      .then(function (registration) {
        var worker = registration.active || navigator.serviceWorker.controller;
        if (worker) worker.postMessage({ type: "precache-audio", urls: urls });
      })
      .catch(function () {});
  }

  function tryAutoplay() {
    var card = currentCard();
    if (!card || card.review || (card.type !== "phrase" && card.type !== "word")) return;
    autoplayPending = false;
    playPhrase(RATE, false);
  }

  function playPendingAutoplay(event) {
    var target = event.target;
    var card = currentCard();
    if (!autoplayPending || !card || card.review || (card.type !== "phrase" && card.type !== "word")) return;
    if (
      target &&
      target.closest &&
      target.closest("#play, #slow, #next, #mic, #show, #replay, #mama, #oco")
    ) {
      return;
    }
    autoplayPending = false;
    playPhrase(RATE, true);
  }

  function clearListenTimer() {
    if (listenTimer) {
      clearTimeout(listenTimer);
      listenTimer = null;
    }
  }

  function clearGraceTimer() {
    if (graceTimer) {
      clearTimeout(graceTimer);
      graceTimer = null;
    }
  }

  function micButton() {
    return document.getElementById("mic");
  }

  function resetMic() {
    var mic = micButton();
    holding = false;
    listening = false;
    if (!mic) return;
    mic.classList.remove("is-holding");
    mic.textContent = "Podrž a hovor";
    fitLayout();
  }

  function detachRecognition(abort) {
    var rec = recognition;
    recognition = null;
    if (!rec) return;
    try {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.onspeechend = null;
      rec.onnomatch = null;
      if (abort) rec.abort();
      else rec.stop();
    } catch (e) {}
  }

  function stopRecognition(abort) {
    clearListenTimer();
    clearGraceTimer();
    sessionSeq += 1;
    detachRecognition(abort);
  }

  function explainRecognitionFailure(code) {
    if (code === "not-allowed") {
      return "Mikrofón nie je povolený. Povoľ ho a skús to znova.";
    }
    if (code === "service-not-allowed") {
      return "Rozpoznávanie reči tu nie je povolené. Povedz to nahlas a potom si to ukáž.";
    }
    if (code === "language-not-supported") {
      return "Rozpoznávanie chorvátčiny tu nie je. Povedz to nahlas a potom si to ukáž.";
    }
    if (code === "no-speech" || code === "aborted" || code === "nomatch") {
      return g(
        "Nič som nepočula, skús to znova a hovor nahlas.",
        "Nič som nepočul, skús to znova a hovor nahlas.",
        "Nič som nepočula, skús to znova a hovor nahlas."
      );
    }
    if (code === "network") {
      return "Rozpoznávanie reči potrebuje internet. Skús to znova, keď budeš online.";
    }
    if (code === "timeout") {
      return "Rozpoznávanie reči neodpovedalo. Skús to znova, alebo to len povedz nahlas.";
    }
    if (code === "unsupported") {
      return "Povedz to nahlas a potom si to ukáž.";
    }
    return "Rozpoznávanie reči sa nepodarilo. Skús to znova, alebo to len povedz nahlas.";
  }

  function hideFeedback() {
    var feedback = document.getElementById("feedback");
    var ok = document.getElementById("feedback-ok");
    var heard = document.getElementById("feedback-heard");
    if (feedback) feedback.hidden = true;
    if (ok) ok.hidden = true;
    if (heard) {
      heard.hidden = true;
      heard.textContent = "";
    }
  }

  function rememberResult(phraseId, patch) {
    var current = state.results[phraseId] || {
      recognitionRan: false,
      matched: false
    };
    if (patch.recognitionRan) current.recognitionRan = true;
    if (patch.matched) current.matched = true;
    state.results[phraseId] = current;
    saveState();
  }

  function bestHeard(phrase) {
    var i;
    for (i = 0; i < heardList.length; i++) {
      if (phraseMatches(heardList[i], phrase)) return { text: heardList[i], matched: true };
    }
    return { text: finalText || interimText || heardList[0] || "", matched: false };
  }

  function finishWithTranscript(transcript, matchedKnown) {
    var phrase = currentPhrase();
    var matched = matchedKnown != null ? matchedKnown : phraseMatches(transcript, phrase);
    var feedback = document.getElementById("feedback");
    var ok = document.getElementById("feedback-ok");
    var heard = document.getElementById("feedback-heard");
    gotResult = true;
    clearListenTimer();
    clearGraceTimer();
    sessionSeq += 1;
    detachRecognition(false);
    resetMic();
    if (phrase) {
      rememberResult(phrase.id, { recognitionRan: true, matched: matched });
    }
    if (!feedback) return;
    feedback.hidden = false;
    showRevealButton();
    if (matched) {
      if (ok) ok.hidden = false;
      if (heard) heard.hidden = true;
      showNotice("");
      if (currentCard() && (currentCard().type === "word" || (currentCard().type === "phrase" && currentCard().single))) {
        revealCroatian(false);
      }
    } else {
      if (ok) ok.hidden = true;
      if (heard) {
        heard.hidden = false;
        heard.textContent =
          g("Počula som: ", "Počul som: ", "Počula som: ") + "„" + String(transcript || "").trim() + "“.";
      }
      showNotice("Skús to znova, alebo si to ukáž.");
    }
    fitLayout();
  }

  function finishWithError(code) {
    var phrase = currentPhrase();
    clearListenTimer();
    clearGraceTimer();
    sessionSeq += 1;
    detachRecognition(code !== "no-speech" && code !== "aborted" && code !== "nomatch");
    resetMic();
    hideFeedback();
    if (phrase && code !== "no-speech" && code !== "aborted" && code !== "nomatch") {
      rememberResult(phrase.id, { recognitionRan: true, matched: false });
    }
    showRevealButton();
    showNotice(explainRecognitionFailure(code));
  }

  // Decide once the engine has had time to deliver its final result.
  function settleSession() {
    var phrase = currentPhrase();
    var best;
    if (!listening || gotResult) return;
    best = bestHeard(phrase);
    if (best.matched || best.text) {
      finishWithTranscript(best.text, best.matched);
      return;
    }
    finishWithError("no-speech");
  }

  function armGrace(ms) {
    var seq = sessionSeq;
    clearGraceTimer();
    graceTimer = setTimeout(function () {
      graceTimer = null;
      if (seq !== sessionSeq) return;
      settleSession();
    }, ms);
  }

  function showRevealButton() {
    var show = document.getElementById("show");
    var line = document.getElementById("reveal");
    if (!show) return;
    if (!recognitionSupported()) {
      show.hidden = false;
      return;
    }
    if (line && line.hidden && !revealed) show.hidden = false;
  }

  function hideRevealButton() {
    var show = document.getElementById("show");
    if (show) show.hidden = true;
  }

  function revealCroatian(play) {
    var phrase = currentPhrase();
    var line = document.getElementById("reveal");
    revealed = true;
    if (line && phrase) {
      line.hidden = false;
      line.textContent = phrase.hr;
    }
    hideRevealButton();
    if (play !== false) playPhrase(RATE, true);
    fitLayout();
  }

  function showUnsupported() {
    var mic = micButton();
    if (mic) mic.hidden = true;
    showRevealButton();
    showNotice("Povedz to nahlas a potom si to ukáž.");
  }

  function startListening() {
    var phrase = currentPhrase();
    var mic = micButton();
    var seq;
    if (!recognitionSupported()) {
      showUnsupported();
      return;
    }
    if (listening || !mic || !phrase) return;

    hideFeedback();
    showNotice("");
    gotResult = false;
    released = false;
    stopping = false;
    finalText = "";
    interimText = "";
    heardList = [];

    stopPlayback();

    sessionSeq += 1;
    seq = sessionSeq;
    recognition = new SpeechRecognitionCtor();
    recognition.lang = "hr-HR";
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 5;

    listening = true;
    mic.classList.add("is-holding");
    mic.textContent = "Počúvam…";
    fitLayout();

    recognition.onresult = function (event) {
      var finals = [];
      var interims = [];
      var results;
      var i;
      var j;
      var piece;
      if (seq !== sessionSeq) return;
      results = event.results || [];
      for (i = 0; i < results.length; i++) {
        for (j = 0; j < results[i].length; j++) {
          piece = results[i][j] && results[i][j].transcript;
          if (!piece) continue;
          if (heardList.indexOf(piece) === -1) heardList.push(piece);
        }
        piece = results[i][0] && results[i][0].transcript;
        if (!piece) continue;
        if (results[i].isFinal === false) interims.push(piece);
        else finals.push(piece);
      }
      if (finals.length) finalText = finals.join(" ").trim();
      if (interims.length) interimText = interims.join(" ").trim();
      // A correct final answer can be shown straight away.
      if (finals.length && bestHeard(phrase).matched) {
        finishWithTranscript(bestHeard(phrase).text, true);
        return;
      }
      // After release (or after the engine ended) a final result settles soon.
      if (finals.length && (released || stopping)) armGrace(250);
    };

    recognition.onerror = function (event) {
      var code = (event && event.error) || "chyba";
      if (seq !== sessionSeq || !listening) return;
      if (code === "no-speech" || code === "aborted" || code === "nomatch") {
        // Often fired by stop() on release before the final result arrives.
        // Keep whatever was heard and give the result a moment.
        stopping = true;
        if (!graceTimer) armGrace(released ? RELEASE_GRACE_MS : END_GRACE_MS);
        return;
      }
      if ((finalText || interimText) && code !== "not-allowed" && code !== "service-not-allowed") {
        settleSession();
        return;
      }
      finishWithError(code);
    };

    recognition.onnomatch = function () {
      if (seq !== sessionSeq || !listening) return;
      stopping = true;
      if (!graceTimer) armGrace(released ? RELEASE_GRACE_MS : END_GRACE_MS);
    };

    recognition.onend = function () {
      if (seq !== sessionSeq || !listening) return;
      stopping = true;
      if (released) {
        // Wait out the grace period for a late final result.
        if (!graceTimer) armGrace(RELEASE_GRACE_MS);
        else if (finalText) armGrace(250);
        return;
      }
      // Ended by itself while still held: short wait for a trailing result.
      if (bestHeard(phrase).matched) {
        settleSession();
        return;
      }
      armGrace(END_GRACE_MS);
    };

    listenTimer = setTimeout(function () {
      if (seq !== sessionSeq || !listening) return;
      if (finalText || interimText) {
        settleSession();
        return;
      }
      finishWithError("timeout");
    }, LISTEN_TIMEOUT_MS);

    try {
      recognition.start();
    } catch (e) {
      finishWithError("start-failed");
    }
  }

  function releaseHold() {
    var rec = recognition;
    if (!holding) return;
    holding = false;
    released = true;
    if (!listening) return;
    if (!rec) {
      settleSession();
      return;
    }
    if (!stopping) {
      try {
        rec.stop();
      } catch (e) {}
    }
    stopping = true;
    armGrace(RELEASE_GRACE_MS);
  }

  function bindMic(mic) {
    mic.addEventListener("pointerdown", function (event) {
      event.preventDefault();
      if (mic.setPointerCapture) {
        try {
          mic.setPointerCapture(event.pointerId);
        } catch (e) {}
      }
      holding = true;
      startListening();
    });
    mic.addEventListener("pointerup", releaseHold);
    mic.addEventListener("pointercancel", releaseHold);
    mic.addEventListener("lostpointercapture", function () {
      if (holding) releaseHold();
    });
    mic.addEventListener("contextmenu", function (event) {
      event.preventDefault();
    });
    mic.addEventListener(
      "touchstart",
      function (event) {
        if (event.cancelable) event.preventDefault();
      },
      { passive: false }
    );
  }

  function newCardsFor(phrase) {
    if (phrase.hear === true) {
      return [{ type: "hear", phraseId: phrase.id, review: false }];
    }
    return [{ type: "phrase", phraseId: phrase.id, review: false, single: true }];
  }

  function reviewCardsFor(phrase) {
    if (phrase.hear === true) {
      return [{ type: "hear", phraseId: phrase.id, review: true }];
    }
    return [{ type: "phrase", phraseId: phrase.id, review: true, single: true }];
  }

  function newWordCards(word) {
    return [{ type: "word", wordId: word.id, review: false }];
  }

  function reviewWordCards(word) {
    return [{ type: "word", wordId: word.id, review: true }];
  }

  function isPractice(card) {
    return (
      card &&
      (card.type === "phrase" ||
        card.type === "word" ||
        card.type === "hear")
    );
  }

  function reviewRecord(item) {
    if (item && item.kind === "word") return state.words[item.id];
    return state.phrases[item.id];
  }

  function reviewRecent(item) {
    var record = reviewRecord(item) || {};
    return record.recent || record.introduced || 0;
  }

  function sortDue(list) {
    list.sort(function (a, b) {
      var left = reviewRecent(a);
      var right = reviewRecent(b);
      if (left !== right) return right - left;
      var leftIntro = (reviewRecord(a) || {}).introduced || 0;
      var rightIntro = (reviewRecord(b) || {}).introduced || 0;
      if (leftIntro !== rightIntro) return rightIntro - leftIntro;
      return a.id < b.id ? -1 : 1;
    });
  }

  function isDue(record, day) {
    return !!(
      record &&
      !record.dropped &&
      !record.done &&
      record.due != null &&
      record.introduced < day &&
      record.due <= day
    );
  }

  function dropReview(item) {
    var record = reviewRecord(item);
    if (!record) return;
    record.dropped = true;
    record.due = null;
  }

  function buildPracticeCards(day) {
    var fresh = [];
    var due = [];
    var built = [];
    var i;
    var group;
    var freshWords = [];
    var dayCursor;
    var lastFreshDay = 0;

    for (i = 0; i < phrases.length; i++) {
      var phrase = phrases[i];
      var record = state.phrases[phrase.id];
      if (
        phrase.globalDay <= MAX_DAY &&
        phrase.globalDay <= day &&
        !record
      ) {
        fresh.push(phrase);
      } else if (isDue(record, day)) {
        due.push(phrase);
      }
    }

    fresh.sort(function (a, b) {
      return a.globalDay - b.globalDay;
    });

    if (wordsEnabled()) {
      for (i = 0; i < words.length; i++) {
        var word = words[i];
        var wordRecord = state.words[word.id];
        if (word.globalDay <= MAX_DAY && word.globalDay <= day && !wordRecord) {
          freshWords.push(word);
        } else if (isDue(wordRecord, day)) {
          due.push(word);
        }
      }
      freshWords.sort(function (a, b) {
        if (a.globalDay !== b.globalDay) return a.globalDay - b.globalDay;
        if ((a.slot || 0) !== (b.slot || 0)) return (a.slot || 0) - (b.slot || 0);
        return a.id < b.id ? -1 : 1;
      });
    }

    sortDue(due);

    for (i = 0; i < fresh.length; i++) {
      if (fresh[i].globalDay > lastFreshDay) lastFreshDay = fresh[i].globalDay;
    }
    for (i = 0; i < freshWords.length; i++) {
      if (freshWords[i].globalDay > lastFreshDay) lastFreshDay = freshWords[i].globalDay;
    }

    for (dayCursor = 1; dayCursor <= lastFreshDay; dayCursor++) {
      for (i = 0; i < fresh.length; i++) {
        if (fresh[i].globalDay === dayCursor) {
          built = built.concat(newCardsFor(fresh[i]));
        }
      }
      for (i = 0; i < freshWords.length; i++) {
        if (freshWords[i].globalDay === dayCursor) {
          built = built.concat(newWordCards(freshWords[i]));
        }
      }
    }

    for (i = 0; i < due.length; i++) {
      group = due[i].kind === "word" ? reviewWordCards(due[i]) : reviewCardsFor(due[i]);
      if (built.length + group.length > MAX_CARDS) {
        dropReview(due[i]);
        continue;
      }
      built = built.concat(group);
    }
    return built;
  }

  function practisedCount() {
    return (state.practised || []).length;
  }

  function phrasesLearned() {
    return Object.keys(state.phrases || {}).length;
  }

  function pendingMilestone() {
    var count = practisedCount();
    var i;
    for (i = 0; i < MILESTONES.length; i++) {
      if (count === MILESTONES[i] && !state.milestonesSeen[String(MILESTONES[i])]) {
        return MILESTONES[i];
      }
    }
    return 0;
  }

  function buildSessionCards(day) {
    var built = [];
    if (!state.welcomeDone) built.push({ type: "welcome" });
    if (!state.installSeen && !isStandalone()) built.push({ type: "install" });
    built = built.concat(buildPracticeCards(day));
    built.push({ type: "done" });
    return built;
  }

  function applySchedule(day) {
    var i;
    var card;
    var seen = {};
    if (state.scheduleApplied) return;
    for (i = 0; i < state.sessionCards.length; i++) {
      card = state.sessionCards[i];
      if (card.wordId) {
        if (seen[card.wordId] || card.type !== "word") continue;
        seen[card.wordId] = true;
        markWord(card.wordId, day, state.results[card.wordId] || {});
        continue;
      }
      if (!card.phraseId || seen[card.phraseId]) continue;
      if (card.type !== "phrase" && card.type !== "hear") continue;
      seen[card.phraseId] = true;
      markPhrase(card.phraseId, day, state.results[card.phraseId] || {});
    }
    state.scheduleApplied = true;
    saveState();
  }

  function markItem(store, id, day, result, intervals) {
    var record = store[id];
    var missed = result.recognitionRan && !result.matched;
    if (!record) {
      store[id] = {
        introduced: day,
        step: 0,
        due: day + firstInterval(intervals),
        recent: day
      };
      if (missed) {
        store[id].step = 0;
        store[id].due = day + 1;
        store[id].recent = day;
      }
      return;
    }
    if (record.dropped || record.done) return;
    if (missed) {
      record.step = 0;
      record.due = day + 1;
      record.recent = day;
      return;
    }
    if ((record.step || 0) >= intervals.length - 1) {
      record.done = true;
      record.due = null;
      return;
    }
    record.step = (record.step || 0) + 1;
    record.due = day + intervals[record.step];
  }

  function markPhrase(id, day, result) {
    markItem(state.phrases, id, day, result, REVIEW_DAYS);
  }

  function markWord(id, day, result) {
    markItem(state.words, id, day, result, WORD_REVIEW_DAYS);
  }

  function markPractised() {
    var stamp = todayStamp();
    var i;
    for (i = 0; i < state.practised.length; i++) {
      if (state.practised[i] === stamp) return;
    }
    state.practised.push(stamp);
  }

  function startSession() {
    var day = currentDay();
    var key = sessionKeyFor(day);
    if (state.sessionKey === key && state.sessionCards.length) {
      if (state.sessionComplete) {
        state.sessionCards = state.sessionCards.filter(function (card) {
          return card.type !== "milestone";
        });
        if (pendingMilestone()) {
          state.sessionCards.push({ type: "milestone", days: pendingMilestone() });
        }
        cards = state.sessionCards;
        index = cards.length - 1;
        if (cards[index] && cards[index].type === "milestone") index -= 1;
        state.sessionIndex = index;
        saveState();
        return;
      }
      cards = state.sessionCards;
      index = Math.min(state.sessionIndex || 0, cards.length - 1);
      return;
    }
    state.sessionKey = key;
    state.sessionDay = day;
    state.sessionComplete = false;
    state.scheduleApplied = false;
    state.sessionIndex = 0;
    state.results = {};
    state.sessionCards = buildSessionCards(day);
    cards = state.sessionCards;
    index = 0;
    saveState();
  }

  function replayToday() {
    var practice = [];
    var i;
    for (i = 0; i < state.sessionCards.length; i++) {
      if (isPractice(state.sessionCards[i])) practice.push(state.sessionCards[i]);
    }
    practice.push({ type: "done" });
    state.sessionCards = practice;
    state.sessionComplete = false;
    state.sessionIndex = 0;
    state.results = {};
    cards = state.sessionCards;
    index = 0;
    saveState();
    renderCard();
  }

  function practiceCounts() {
    var total = 0;
    var done = 0;
    var i;
    var card = currentCard();
    for (i = 0; i < cards.length; i++) {
      if (!isPractice(cards[i])) continue;
      total += 1;
      if (state.sessionComplete || i < index) done += 1;
    }
    if (card && card.type === "done") done = total;
    if (card && card.type === "milestone") done = total;
    return { done: done, total: total };
  }

  function renderProgress() {
    var practice = [];
    var i;
    var current = 0;
    var card = currentCard();
    var counts;
    for (i = 0; i < cards.length; i++) {
      if (isPractice(cards[i])) practice.push(i);
    }
    progressEl.hidden = false;
    if (!card || card.type === "who" || card.type === "welcome" || card.type === "install" || !practice.length) {
      progressLabel.textContent = "Hrvatski";
      barEl.hidden = true;
      barFill.style.width = "0";
      return;
    }
    counts = practiceCounts();
    barEl.hidden = false;
    if (card.type === "done" || card.type === "milestone") {
      progressLabel.textContent = practice.length + " z " + practice.length;
      current = practice.length;
    } else {
      for (i = 0; i < practice.length; i++) {
        if (practice[i] === index) current = i;
      }
      progressLabel.textContent = current + 1 + " z " + practice.length;
      current = current + 1;
    }
    barEl.setAttribute("aria-valuemin", "0");
    barEl.setAttribute("aria-valuemax", String(practice.length));
    barEl.setAttribute("aria-valuenow", String(counts.done || current));
    barFill.style.width = Math.round((current / practice.length) * 100) + "%";
  }

  function ptToPx(pt) {
    return pt * (96 / 72);
  }

  function contentWidth(el) {
    var style = getComputedStyle(el);
    var pad =
      (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    return Math.max(0, el.clientWidth - pad);
  }

  function wordWidth(word, style, sizePx) {
    if (!wordWidth.ctx) {
      wordWidth.ctx = document.createElement("canvas").getContext("2d");
    }
    var ctx = wordWidth.ctx;
    ctx.font =
      style.fontStyle +
      " " +
      style.fontWeight +
      " " +
      sizePx +
      "px " +
      style.fontFamily;
    var width = ctx.measureText(word).width;
    var spacing = parseFloat(style.letterSpacing);
    if (spacing) width += spacing * Math.max(0, word.length - 1);
    return width;
  }

  function wordsFit(el, sizePx) {
    var style = getComputedStyle(el);
    var width = contentWidth(el);
    var words = String(el.textContent || "")
      .trim()
      .split(/\s+/);
    var i;
    if (!width) return true;
    for (i = 0; i < words.length; i++) {
      if (wordWidth(words[i], style, sizePx) > width + 0.5) return false;
    }
    return true;
  }

  function fitElement(el, floorPt) {
    var floorPx;
    var size;
    if (!el || el.hidden) return;
    el.style.fontSize = "";
    el.classList.remove("is-split");
    floorPx = ptToPx(floorPt);
    size = parseFloat(getComputedStyle(el).fontSize);
    while (size > floorPx + 0.4 && !wordsFit(el, size)) {
      size -= 0.5;
    }
    if (size + 0.4 < parseFloat(getComputedStyle(el).fontSize)) {
      el.style.fontSize = Math.max(size, floorPx) + "px";
    }
    if (!wordsFit(el, parseFloat(getComputedStyle(el).fontSize))) {
      el.classList.add("is-split");
    }
  }

  function fitEmoji() {
    var emojis = document.querySelectorAll(".emoji");
    var size;
    var floor = 44;
    var i;
    if (!emojis.length) return;
    for (i = 0; i < emojis.length; i++) emojis[i].style.fontSize = "";
    size = parseFloat(getComputedStyle(emojis[0]).fontSize);
    if (document.querySelector(".card.is-cue")) {
      size = Math.min(size, 120);
      for (i = 0; i < emojis.length; i++) emojis[i].style.fontSize = size + "px";
    }
    while (stage.scrollHeight > stage.clientHeight + 1 && size > floor) {
      size -= 2;
      for (i = 0; i < emojis.length; i++) emojis[i].style.fontSize = size + "px";
    }
  }

  function fitLayout() {
    fitElement(document.querySelector(".hear-label"), 20);
    fitElement(document.querySelector(".review-label"), 20);
    fitElement(document.querySelector(".word-label"), 20);
    fitElement(document.querySelector(".situation"), 24);
    var croatianLines = document.querySelectorAll(".croatian");
    var slovakLines = document.querySelectorAll(".slovak");
    var c;
    for (c = 0; c < croatianLines.length; c++) fitElement(croatianLines[c], 34);
    for (c = 0; c < slovakLines.length; c++) fitElement(slovakLines[c], 24);
    fitElement(document.querySelector(".slovak-main"), 34);
    fitElement(document.querySelector(".done-title"), 34);
    fitElement(document.querySelector(".welcome-title"), 34);
    fitElement(document.querySelector(".welcome-text"), 24);
    fitElement(document.querySelector(".install-title"), 34);
    fitElement(document.querySelector(".who-title"), 34);
    fitElement(document.querySelector(".mile-title"), 34);
    fitElement(document.querySelector(".mile-text"), 24);
    fitElement(document.querySelector(".done-line"), 24);
    var stats = document.querySelectorAll(".stat-line");
    var steps = document.querySelectorAll(".install-step");
    var s;
    for (s = 0; s < steps.length; s++) fitElement(steps[s], 24);
    for (s = 0; s < stats.length; s++) fitElement(stats[s], 24);
    fitElement(document.querySelector(".feedback-ok"), 24);
    fitElement(document.getElementById("notice"), 20);
    fitElement(document.getElementById("feedback-heard"), 20);
    fitElement(document.getElementById("play"), 20);
    fitElement(document.getElementById("mic"), 20);
    fitElement(document.getElementById("show"), 20);
    fitElement(document.getElementById("replay"), 20);
    fitElement(document.getElementById("mama"), 20);
    fitElement(document.getElementById("oco"), 20);
    fitElement(document.getElementById("reveal"), 34);
    fitElement(nextBtn, 20);
    fitEmoji();
  }

  function escapeHtml(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function dayWord(n) {
    if (n === 1) return "deň";
    if (n >= 2 && n <= 4) return "dni";
    return "dní";
  }

  function phraseWord(n) {
    if (n === 1) return "vetu";
    if (n >= 2 && n <= 4) return "vety";
    return "viet";
  }

  function wordWord(n) {
    if (n === 1) return "slovo";
    if (n >= 2 && n <= 4) return "slová";
    return "slov";
  }

  function practisedLine(n) {
    if (who !== "mama" && who !== "oco") {
      return "Už " + n + " " + dayWord(n) + " s chorvátčinou.";
    }
    return g("Precvičila", "Precvičil") + " si už " + n + " " + dayWord(n) + ".";
  }

  function learnedLine(n, w) {
    var what = n + " " + phraseWord(n);
    if (w > 0) what += " a " + w + " " + wordWord(w);
    if (who !== "mama" && who !== "oco") {
      return what + " za tebou.";
    }
    return g("Naučila", "Naučil") + " si sa " + what + ".";
  }

  function milestoneCopy(n) {
    if (n === 3) return "Tri dni s chorvátčinou. Pekne ti to ide!";
    if (n === 7) {
      return g(
        "Celý týždeň si sa venovala chorvátčine.",
        "Celý týždeň si sa venoval chorvátčine.",
        "Celý týždeň s chorvátčinou. Pekne ti to ide!"
      );
    }
    if (n === 14) return "Dva týždne pokojného učenia. Ďakujem, že pokračuješ.";
    return "Mesiac učenia. Je to krásny kus cesty.";
  }

  function milestoneEmoji(n) {
    if (n === 3) return "🌱";
    if (n === 7) return "🌼";
    if (n === 14) return "☀️";
    return "🌳";
  }

  function renderCard() {
    var card = currentCard();
    var phrase = currentPhrase();
    var html = '<section class="card';
    if (card && card.type === "done") html += " is-done";
    if (card && card.type === "milestone") html += " is-mile";
    if (card && (card.type === "word" || card.type === "phrase")) html += " is-merged";
    if (card && (card.type === "word" || card.type === "phrase" || card.type === "hear")) html += " is-cue";
    html += '"><div class="card-body">';
    stopRecognition(true);
    resetMic();
    stopPlayback();
    autoplayPending = false;
    revealed = false;
    audioMissing = false;
    filePlayed = false;
    fileFailed = false;
    synthesisFailed = false;

    if (!card) {
      html += '<p class="welcome-text">Obsah sa nepodarilo načítať.</p>';
    } else if (card.type === "who") {
      html +=
        '<p class="emoji" aria-hidden="true">👋</p>' +
        '<p class="who-title">Kto si?</p>' +
        '<div class="who-actions">' +
        '<button type="button" class="btn btn-who" id="mama">Mama</button>' +
        '<button type="button" class="btn btn-who" id="oco">Oco</button>' +
        "</div>";
    } else if (card.type === "welcome") {
      html +=
        '<p class="emoji" aria-hidden="true">👋</p>' +
        '<p class="welcome-title">Vitaj!</p>' +
        '<p class="welcome-text">Každý deň pár viet po chorvátsky. Najprv si ich vypočuješ, potom ich skúsiš povedať.</p>';
    } else if (card.type === "install") {
      html +=
        '<p class="emoji" aria-hidden="true">📱</p>' +
        '<p class="install-title">Na plochu</p>' +
        '<ol class="install-steps">' +
        '<li class="install-step">1. Otvor Safari.</li>' +
        '<li class="install-step">2. Ťukni na <svg class="share-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 15V4"/><path d="M8 8l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg> Zdieľať.</li>' +
        '<li class="install-step">3. Ťukni na Pridať na plochu.</li>' +
        "</ol>";
    } else if (card.type === "phrase" && phrase) {
      html +=
        (card.review ? '<p class="review-label">Zopakuj si</p>' : "") +
        '<p class="situation">' +
        escapeHtml(situationLabel(phrase)) +
        "</p>" +
        '<p class="emoji" aria-hidden="true">' +
        escapeHtml(phrase.emoji) +
        "</p>" +
        '<p class="croatian" id="reveal" lang="hr"' +
        (card.review ? " hidden" : "") +
        ">" +
        escapeHtml(phrase.hr) +
        "</p>" +
        '<p class="slovak" lang="sk">' +
        escapeHtml(phrase.sk) +
        "</p>" +
        '<div class="card-actions">' +
        '<button type="button" class="btn btn-play" id="play">Vypočuť</button>' +
        '<button type="button" class="btn btn-slow" id="slow" aria-label="Pomaly">🐢</button>' +
        "</div>" +
        '<div class="card-action"><button type="button" class="btn btn-mic" id="mic">Podrž a hovor</button></div>' +
        '<section class="feedback" id="feedback" hidden aria-live="polite">' +
        '<p class="feedback-ok" id="feedback-ok" hidden><span class="check" aria-hidden="true">✓</span>Výborne, sedí to!</p>' +
        '<p class="feedback-heard" id="feedback-heard" hidden></p>' +
        "</section>" +
        '<div class="card-action"><button type="button" class="btn btn-show" id="show"' +
        (card.review ? "" : " hidden") +
        ">Ukáž</button></div>" +
        '<p class="notice" id="notice" hidden></p>';
    } else if (card.type === "word" && phrase) {
      html +=
        '<p class="emoji" aria-hidden="true">' +
        escapeHtml(phrase.emoji) +
        "</p>" +
        '<p class="croatian" id="reveal" lang="hr"' +
        (card.review ? " hidden" : "") +
        ">" +
        escapeHtml(phrase.hr) +
        "</p>" +
        '<p class="slovak" lang="sk">' +
        escapeHtml(phrase.sk) +
        "</p>" +
        '<div class="card-actions">' +
        '<button type="button" class="btn btn-play" id="play">Vypočuť</button>' +
        '<button type="button" class="btn btn-slow" id="slow" aria-label="Pomaly">🐢</button>' +
        "</div>" +
        '<div class="card-action"><button type="button" class="btn btn-mic" id="mic">Podrž a hovor</button></div>' +
        '<section class="feedback" id="feedback" hidden aria-live="polite">' +
        '<p class="feedback-ok" id="feedback-ok" hidden><span class="check" aria-hidden="true">✓</span>Výborne, sedí to!</p>' +
        '<p class="feedback-heard" id="feedback-heard" hidden></p>' +
        "</section>" +
        '<div class="card-action"><button type="button" class="btn btn-show" id="show"' +
        (card.review ? "" : " hidden") +
        ">Ukáž</button></div>" +
        '<p class="notice" id="notice" hidden></p>';
    } else if (card.type === "hear" && phrase) {
      html +=
        (card.review ? '<p class="review-label">Zopakuj si</p>' : "") +
        '<p class="hear-label">Toto budeš počuť</p>' +
        '<p class="emoji" aria-hidden="true">' +
        escapeHtml(phrase.emoji) +
        "</p>" +
        '<p class="croatian" lang="hr">' +
        escapeHtml(phrase.hr) +
        "</p>" +
        '<p class="slovak" lang="sk">' +
        escapeHtml(phrase.sk) +
        "</p>" +
        '<div class="card-action"><button type="button" class="btn btn-play" id="play">Vypočuť</button></div>' +
        '<p class="notice" id="notice" hidden></p>';
    } else if (card.type === "done") {
      html +=
        '<div class="done-burst">' +
        '<span class="speck" style="left:18%;top:8%"></span>' +
        '<span class="speck" style="left:72%;top:4%;background:#d7b39a"></span>' +
        '<span class="speck" style="left:46%;top:0;background:#b7c9a8"></span>' +
        '<p class="emoji" aria-hidden="true">🌿</p>' +
        "</div>" +
        '<p class="done-title">Super, máš hotovo!</p>' +
        '<p class="done-line">Pekne ti to ide!</p>' +
        '<p class="stat-line">' +
        escapeHtml(practisedLine(practisedCount())) +
        "</p>" +
        '<p class="stat-line">' +
        escapeHtml(learnedLine(phrasesLearned(), Object.keys(state.words || {}).length)) +
        "</p>" +
        '<div class="card-action"><button type="button" class="btn btn-replay" id="replay">Zopakuj dnešok</button></div>';
    } else if (card.type === "milestone") {
      html +=
        '<p class="emoji" aria-hidden="true">' +
        milestoneEmoji(card.days) +
        "</p>" +
        '<p class="mile-title">Pekne ti to ide!</p>' +
        '<p class="mile-text">' +
        escapeHtml(milestoneCopy(card.days)) +
        "</p>";
    } else {
      html +=
        '<p class="welcome-text">' +
        escapeHtml(loadError || "Obsah sa nepodarilo načítať.") +
        "</p>";
    }

    html += "</div></section>";
    stage.innerHTML = html;

    document.body.style.background = "";
    document.documentElement.style.background = "";
    if (phrase && (card.type === "phrase" || card.type === "hear") && card.phraseId) {
      document.body.style.background = situationColor(phrase);
      document.documentElement.style.background = situationColor(phrase);
    }

    var play = document.getElementById("play");
    if (play) {
      play.addEventListener("click", function () {
        autoplayPending = false;
        playPhrase(RATE, true);
      });
    }
    var slow = document.getElementById("slow");
    if (slow) {
      slow.addEventListener("click", function () {
        autoplayPending = false;
        playPhrase(SLOW_RATE, true);
      });
    }
    var show = document.getElementById("show");
    if (show) {
      show.addEventListener("click", function () {
        revealCroatian();
      });
    }
    var replay = document.getElementById("replay");
    if (replay) {
      replay.addEventListener("click", function () {
        replayToday();
      });
    }
    var mama = document.getElementById("mama");
    var oco = document.getElementById("oco");
    if (mama) {
      mama.addEventListener("click", function () {
        chooseWho("mama");
      });
    }
    if (oco) {
      oco.addEventListener("click", function () {
        chooseWho("oco");
      });
    }
    var mic = micButton();
    if (mic) bindMic(mic);
    if (mic && !recognitionSupported()) showUnsupported();

    nextBtn.hidden = !card || card.type === "who" || index >= cards.length - 1;
    if (card && card.type === "milestone") nextBtn.hidden = false;
    if (card && card.type === "done" && index < cards.length - 1) nextBtn.hidden = false;
    renderProgress();
    refreshNotices();
    stage.scrollTop = 0;
    window.scrollTo(0, 0);
    fitLayout();
    probeCardAudio();
    tryAutoplay();
  }

  function chooseWho(value) {
    saveWho(value);
    if (location.search.indexOf("who=reset") !== -1) {
      history.replaceState(null, "", location.pathname + location.search.replace(/([?&])who=reset&?/, "$1").replace(/[?&]$/, ""));
    }
    startAfterWho();
  }

  function practiceTotalNow() {
    var total = 0;
    var i;
    for (i = 0; i < cards.length; i++) {
      if (isPractice(cards[i])) total += 1;
    }
    return total;
  }

  function practiceDoneNow() {
    var done = 0;
    var i;
    for (i = 0; i < cards.length; i++) {
      if (!isPractice(cards[i])) continue;
      if (i < index) done += 1;
    }
    if (state.sessionComplete) return practiceTotalNow();
    return done;
  }

  function reportActivity(finished) {
    var counts;
    var record;
    var stamp;
    if (!who || !endpoint()) return;
    stamp = todayStamp();
    counts = {
      done: practiceDoneNow(),
      total: practiceTotalNow()
    };
    if (finished) {
      counts.done = counts.total;
    }
    if (state.finishedDates[stamp]) finished = true;
    record = {
      who: who,
      date: stamp,
      day: state.sessionDay || currentDay(),
      done: counts.done,
      total: counts.total,
      finished: !!finished,
      v: 1
    };
    queueRecord(record);
  }

  function loadQueue() {
    try {
      var raw = localStorage.getItem(QUEUE_KEY);
      var parsed = raw ? JSON.parse(raw) : {};
      if (parsed && typeof parsed === "object") return parsed;
    } catch (e) {}
    return {};
  }

  function saveQueue(queue) {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch (e) {}
  }

  function queueRecord(record) {
    var queue = loadQueue();
    queue[record.who + "|" + record.date] = record;
    saveQueue(queue);
    flushQueue();
  }

  function flushQueue() {
    var base = endpoint();
    var queue;
    var keys;
    var i;
    if (!base || flushBusy) return;
    queue = loadQueue();
    keys = Object.keys(queue);
    if (!keys.length) return;
    flushBusy = true;
    i = 0;
    function next() {
      var key;
      var record;
      var snapshot;
      if (i >= keys.length) {
        flushBusy = false;
        return;
      }
      key = keys[i++];
      record = loadQueue()[key];
      if (!record) {
        next();
        return;
      }
      snapshot = JSON.stringify(record);
      fetch(base + "/e", {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: snapshot,
        keepalive: true
      })
        .then(function (response) {
          var latest;
          if (!response || response.status < 200 || response.status >= 300) return;
          latest = loadQueue();
          if (latest[key] && JSON.stringify(latest[key]) === snapshot) {
            delete latest[key];
            saveQueue(latest);
          }
        })
        .catch(function () {})
        .then(next);
    }
    next();
  }

  function finishDay() {
    var mile;
    state.sessionComplete = true;
    applySchedule(state.sessionDay);
    markPractised();
    state.finishedDates[todayStamp()] = true;
    mile = pendingMilestone();
    if (mile) {
      state.sessionCards.push({ type: "milestone", days: mile });
      cards = state.sessionCards;
    }
    saveState();
    reportActivity(true);
  }

  function goNext() {
    var card = currentCard();
    if (!card || card.type === "who") return;
    if (card.type === "milestone") {
      state.sessionCards = state.sessionCards.filter(function (item) {
        return item.type !== "milestone";
      });
      cards = state.sessionCards;
      index = Math.max(0, cards.length - 1);
      state.sessionIndex = index;
      saveState();
      renderCard();
      return;
    }
    if (card.type === "done") {
      if (index < cards.length - 1) {
        index += 1;
        state.sessionIndex = index;
        if (cards[index] && cards[index].type === "milestone") {
          state.milestonesSeen[String(cards[index].days)] = true;
        }
        saveState();
        renderCard();
      }
      return;
    }
    if (card.type === "welcome") state.welcomeDone = true;
    if (card.type === "install") state.installSeen = true;
    if (index < cards.length - 1) {
      index += 1;
      state.sessionIndex = index;
      if (cards[index] && cards[index].type === "done") finishDay();
      else reportActivity(false);
      saveState();
      renderCard();
    }
  }

  function goTo(nextIndex) {
    if (nextIndex < 0 || nextIndex >= cards.length) return;
    if (cards[nextIndex] && cards[nextIndex].type === "milestone") return;
    index = nextIndex;
    state.sessionIndex = index;
    saveState();
    renderCard();
  }

  nextBtn.addEventListener("click", function () {
    goNext();
  });

  document.addEventListener(
    "pointerdown",
    function (event) {
      unlockAudio(event);
      playPendingAutoplay(event);
    },
    true
  );

  document.addEventListener(
    "touchstart",
    function (event) {
      if (!event.changedTouches || !event.changedTouches.length) return;
      if (event.target && event.target.closest && event.target.closest("#mic")) {
        touchX = null;
        return;
      }
      touchX = event.changedTouches[0].clientX;
    },
    { passive: true }
  );

  document.addEventListener(
    "touchend",
    function (event) {
      if (touchX === null || !event.changedTouches || !event.changedTouches.length) {
        return;
      }
      var dx = event.changedTouches[0].clientX - touchX;
      touchX = null;
      if (Math.abs(dx) < 60) return;
      if (dx < 0) goNext();
      else goTo(index - 1);
    },
    { passive: true }
  );

  function monthFile(n) {
    var nn = n < 10 ? "0" + n : String(n);
    return "./content/month-" + nn + ".json";
  }

  function loadMonths() {
    var loaded = [];
    function next(n) {
      if (n > 36) return Promise.resolve(loaded);
      return fetch(monthFile(n), { cache: "no-cache" })
        .then(function (response) {
          if (!response.ok) return loaded;
          return response.json().then(function (data) {
            loaded.push(data);
            return next(n + 1);
          });
        })
        .catch(function () {
          return loaded;
        });
    }
    return next(1);
  }

  function absorbMonths(months) {
    var m;
    var i;
    var monthNumber;
    phrases = [];
    words = [];
    situations = {};
    for (m = 0; m < months.length; m++) {
      monthNumber = months[m].month || m + 1;
      if (months[m].situations) {
        Object.keys(months[m].situations).forEach(function (key) {
          situations[key] = months[m].situations[key];
        });
      }
      if (months[m].method && months[m].method.review_days && months[m].method.review_days.length) {
        REVIEW_DAYS = months[m].method.review_days;
      }
      if (months[m].method && months[m].method.word_review_days && months[m].method.word_review_days.length) {
        WORD_REVIEW_DAYS = months[m].method.word_review_days;
      } else {
        WORD_REVIEW_DAYS = REVIEW_DAYS.slice();
      }
      if (months[m].method && months[m].method.max_cards_per_day) {
        MAX_CARDS = months[m].method.max_cards_per_day;
      }
      var list = months[m].phrases || [];
      for (i = 0; i < list.length; i++) {
        phrases.push({
          id: list[i].id,
          day: list[i].day,
          globalDay: (monthNumber - 1) * DAYS_PER_MONTH + list[i].day,
          situation: list[i].situation,
          sk: list[i].sk,
          hr: list[i].hr,
          emoji: list[i].emoji,
          hear: list[i].hear === true,
          accept: list[i].accept || []
        });
      }
      var wordList = months[m].words || [];
      for (i = 0; i < wordList.length; i++) {
        words.push({
          id: wordList[i].id,
          day: wordList[i].day,
          globalDay: (monthNumber - 1) * DAYS_PER_MONTH + wordList[i].day,
          sk: wordList[i].sk,
          hr: wordList[i].hr,
          emoji: wordList[i].emoji,
          accept: wordList[i].accept || [],
          slot: wordList[i].slot || 0,
          kind: "word"
        });
      }
    }
  }

  function showLoadError(message) {
    loadError = message;
    cards = [{ type: "error" }];
    index = 0;
    nextBtn.hidden = true;
    renderCard();
  }

  function showWho() {
    cards = [{ type: "who" }];
    index = 0;
    nextBtn.hidden = true;
    renderCard();
  }

  function startAfterWho() {
    if (previewHear()) {
      var hearPhrase = null;
      var p;
      for (p = 0; p < phrases.length; p++) {
        if (phrases[p].hear) {
          hearPhrase = phrases[p];
          break;
        }
      }
      if (hearPhrase) {
        cards = [
          { type: "hear", phraseId: hearPhrase.id, review: false },
          { type: "done" }
        ];
        index = 0;
        renderCard();
        return;
      }
    }
      startSession();
      renderCard();
      precacheUpcomingAudio();
      reportActivity(!!state.sessionComplete);
    }

  function boot() {
    state = loadState();
    if (!state.firstOpen) state.firstOpen = todayStamp();
    if (isStandalone()) state.installSeen = true;
    if (whoReset()) clearWho();
    else who = loadWho();
    saveState();
    flushQueue();
    loadMonths().then(function (months) {
      if (!months.length) {
        showLoadError("Obsah sa nepodarilo načítať. Skús to znova, keď budeš online.");
        return;
      }
      absorbMonths(months);
      if (!who) {
        showWho();
        return;
      }
      startAfterWho();
    });
  }

  function capDynamicType() {
    var probe = document.createElement("span");
    var measured = BASE_PX;
    var capped;
    var supported = window.CSS && CSS.supports && CSS.supports("font", "-apple-system-body");
    if (supported) {
      probe.setAttribute("aria-hidden", "true");
      probe.style.cssText = "position:absolute;left:-9999px;top:0;font:-apple-system-body;";
      document.documentElement.appendChild(probe);
      measured = parseFloat(getComputedStyle(probe).fontSize) || BASE_PX;
      probe.remove();
    }
    if (/[?&]text=ax5(?:&|$)/.test(location.search)) measured = Math.max(measured, BASE_PX * TYPE_CAP);
    capped = Math.min(Math.max(measured, BASE_PX), BASE_PX * TYPE_CAP);
    document.documentElement.style.fontSize = capped + "px";
  }

  if (synthesisSupported()) {
    refreshVoices();
    window.speechSynthesis.addEventListener("voiceschanged", refreshVoices);
    setTimeout(function () {
      if (!voicesReady) {
        voicesReady = true;
        refreshVoices();
      }
    }, 1500);
  } else {
    voicesReady = true;
  }

  capDynamicType();

  window.addEventListener("resize", function () {
    capDynamicType();
    fitLayout();
  });
  window.addEventListener("online", flushQueue);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) flushQueue();
  });

  if ("serviceWorker" in navigator) {
    var refreshing = false;
    var hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", function () {
      if (!hadController || refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("./sw.js").then(function (registration) {
        registration.update();
      }).catch(function () {});
    });
  }

  window.HrvatskiApp = {
    maxDay: MAX_DAY,
    state: function () {
      return state;
    },
    cards: function () {
      return cards;
    },
    phrases: function () {
      return phrases;
    },
    words: function () {
      return words;
    },
    who: function () {
      return who;
    },
    fold: fold,
    phraseMatches: phraseMatches,
    isCloseEnough: isCloseEnough,
    lastRate: function () {
      return lastRate;
    },
    flushQueue: flushQueue,
    queue: loadQueue
  };

  boot();
})();
