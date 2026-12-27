(function () {
  "use strict";

  var TOTAL_MONTHS = 12;
  var DAYS_PER_MONTH = 30;
  var MAX_DAY = TOTAL_MONTHS * DAYS_PER_MONTH;
  var MAX_CARDS = 12;
  var REVIEW_DAYS = [2, 7, 30];
  var WORD_REVIEW_DAYS = [2, 7, 30];
  var MILESTONES = [3, 7, 14, 30, 60, 100, 180, 365];
  var loadedMonths = {};
  var loadingMonths = {};
  var STORE_KEY = "hrvatski-v1";
  var WHO_KEY = "hrvatski-who";
  var QUEUE_KEY = "hrvatski-events";
  var RATE = 0.86;
  var SLOW_RATE = 0.58;
  var LISTEN_TIMEOUT_MS = 15000;
  var RELEASE_GRACE_MS = 1000;
  var END_GRACE_MS = 700;
  // iOS 27 WebKit bug 326069: after the first session, recognition can get
  // silent audio. If audio started but no speech started within this time
  // while the button is still held, treat it as that bug.
  var SILENT_MIC_MS = 5000;
  var silentMicTimer = null;
  var audioStarted = false;
  var speechStarted = false;
  var soundStarted = false;
  // Silent sessions in a row, kept in memory only (a full reopen tries the mic again).
  var silentMicCount = 0;
  var micSkipped = false;
  var SILENT_MIC_TEXT = "Mikrofón dnes nechce počúvať. Povedz to nahlas a ukáž si to.";
  var MIC_SKIP_LABEL = "Povedz nahlas a ukáž si";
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

  function simulatedDate() {
    var match = /[?&]date=(\d{4}-\d{2}-\d{2})(?:&|$)/.exec(location.search);
    var check;
    if (!match) return null;
    check = new Date(match[1] + "T12:00:00");
    if (isNaN(check.getTime())) return null;
    return match[1];
  }

  function stampOf(date) {
    var month = String(date.getMonth() + 1).padStart(2, "0");
    var day = String(date.getDate()).padStart(2, "0");
    return date.getFullYear() + "-" + month + "-" + day;
  }

  function addDays(stamp, n) {
    var d = new Date(stamp + "T12:00:00");
    d.setDate(d.getDate() + n);
    return stampOf(d);
  }

  function isSunday(stamp) {
    return new Date(stamp + "T12:00:00").getDay() === 0;
  }

  function forceTest() {
    return /[?&]test=1(?:&|$)/.test(location.search);
  }

  function todayStamp() {
    var simulated = simulatedDate();
    var now;
    if (simulated) return simulated;
    now = new Date();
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

  function debugMilestone() {
    var match = /[?&]milestone=(\d+)(?:&|$)/.exec(location.search);
    var n;
    if (!match) return null;
    n = parseInt(match[1], 10);
    if (!n || MILESTONES.indexOf(n) === -1) return null;
    return n;
  }

  function monthForDay(day) {
    if (!day || day < 1) return 1;
    var m = Math.ceil(day / DAYS_PER_MONTH);
    if (m > TOTAL_MONTHS) return TOTAL_MONTHS;
    return m;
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
      finishedDates: {},
      lessonsDoneThrough: 0,
      lessonLog: {},
      tests: {},
      activeTest: null,
      testOfferLater: "",
      view: "",
      scheduleV11: true,
      lessonCards: [],
      lessonCardsKey: "",
      practiceTest: null,
      scheduleV15: true,
      scheduleV18: true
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
    if (typeof parsed.lessonsDoneThrough !== "number") parsed.lessonsDoneThrough = 0;
    if (!parsed.lessonLog) parsed.lessonLog = {};
    if (!parsed.tests) parsed.tests = {};
    if (parsed.activeTest === undefined) parsed.activeTest = null;
    if (typeof parsed.testOfferLater !== "string") parsed.testOfferLater = "";
    if (typeof parsed.view !== "string") parsed.view = "";
    // Coming from the review-card version: rebuild today's session without reviews,
    // and treat everything already introduced as learned.
    if (!parsed.scheduleV11) {
      var migDays = [];
      var migId;
      var migMax = 0;
      ["phrases", "words"].forEach(function (storeName) {
        var store = parsed[storeName] || {};
        for (migId in store) {
          if (!Object.prototype.hasOwnProperty.call(store, migId)) continue;
          var intro = store[migId] && store[migId].introduced;
          if (!intro) continue;
          if (!parsed.lessonLog[intro + ":" + migId]) {
            parsed.lessonLog[intro + ":" + migId] = {
              id: migId,
              day: intro,
              kind: storeName === "words" ? "word" : "phrase"
            };
          }
          if (intro > migMax) migMax = intro;
        }
      });
      if (migMax > parsed.lessonsDoneThrough) parsed.lessonsDoneThrough = migMax;
      parsed.sessionKey = "";
      parsed.sessionCards = [];
      parsed.scheduleV11 = true;
    }
    // v15: no rest days. Rebuild a saved rest session as today's lesson.
    if (!parsed.scheduleV15) {
      var hadRest = (parsed.sessionCards || []).some(function (card) {
        return card && card.type === "rest";
      });
      if (hadRest) {
        parsed.sessionKey = "";
        parsed.sessionCards = [];
        parsed.sessionComplete = false;
        parsed.scheduleApplied = false;
      }
      if (parsed.view === "known" && hadRest) parsed.view = "";
      parsed.scheduleV15 = true;
    }
    // v18: "Čo už viem" lists only cards actually shown. Earlier versions logged
    // a whole program day as soon as its first card appeared. Keep finished
    // program days, and from an unfinished session keep only the cards up to
    // the current one.
    if (!parsed.scheduleV18) {
      var keptLog = {};
      var logKey;
      var throughDay = parsed.lessonsDoneThrough || 0;
      var savedCards = parsed.sessionCards || [];
      var shownUpTo = parsed.sessionComplete ? savedCards.length - 1 : Math.min(parsed.sessionIndex || 0, savedCards.length - 1);
      var ci;
      var shownCard;
      var shownId;
      for (logKey in parsed.lessonLog) {
        if (!Object.prototype.hasOwnProperty.call(parsed.lessonLog, logKey)) continue;
        if ((parsed.lessonLog[logKey].day || 0) <= throughDay) keptLog[logKey] = parsed.lessonLog[logKey];
      }
      for (ci = 0; ci <= shownUpTo; ci++) {
        shownCard = savedCards[ci];
        if (!shownCard || !shownCard.programDay) continue;
        shownId = shownCard.type === "word" ? shownCard.wordId : shownCard.phraseId;
        if (!shownId) continue;
        keptLog[shownCard.programDay + ":" + shownId] = {
          id: shownId,
          day: shownCard.programDay,
          kind: shownCard.type === "word" ? "word" : "phrase"
        };
      }
      parsed.lessonLog = keptLog;
      parsed.scheduleV18 = true;
    }
    return parsed;
  }

  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {}
  }

  // Program day = number of calendar days from the first open through today.
  // Every day, Sundays included, is a lesson day (v15: no rest days).
  function programDayOn(stamp) {
    var span = daysBetween(state.firstOpen, stamp);
    if (span < 0) return 0;
    return span + 1;
  }

  // Lesson days available before Sunday S (program day of the day before S).
  function lessonDaysBefore(sunday) {
    return Math.max(0, programDayOn(addDays(sunday, -1)));
  }

  // The latest Sunday before S that was itself a test Sunday, or "".
  function previousTestSunday(sunday) {
    var cursor = addDays(sunday, -7);
    var guard = 0;
    while (state.firstOpen && daysBetween(state.firstOpen, cursor) >= 0 && guard < 200) {
      if (isTestSunday(cursor)) return cursor;
      cursor = addDays(cursor, -7);
      guard += 1;
    }
    return "";
  }

  // A Sunday is a test Sunday when at least 6 lesson days lie before it,
  // counted since the previous test Sunday (or since the start).
  function isTestSunday(sunday) {
    var prev;
    if (!isSunday(sunday)) return false;
    if (lessonDaysBefore(sunday) < 6) return false;
    prev = previousTestSunday(sunday);
    if (prev && lessonDaysBefore(sunday) - programDayOn(prev) < 6) return false;
    return true;
  }

  function currentDay() {
    var forced = debugDay();
    if (forced) return forced;
    return programDayOn(todayStamp());
  }

  function contentSpan() {
    var max = 0;
    var i;
    for (i = 0; i < phrases.length; i++) {
      if (phrases[i].globalDay > max) max = phrases[i].globalDay;
    }
    for (i = 0; i < words.length; i++) {
      if (words[i].globalDay > max) max = words[i].globalDay;
    }
    return max;
  }

  function contentDayFor(programDay) {
    if (!programDay || programDay < 1) return 1;
    return programDay;
  }

  function sessionKeyFor(day) {
    if (debugDay()) return "debug-" + day + "@" + todayStamp();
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

  function situationEntry(phrase) {
    if (!phrase || !phrase.situation) return null;
    if (phrase.month && situations[phrase.month + ":" + phrase.situation]) {
      return situations[phrase.month + ":" + phrase.situation];
    }
    return situations[phrase.situation] || null;
  }

  function situationLabel(phrase) {
    var item = situationEntry(phrase);
    if (item && item.sk) return item.sk;
    return (phrase && phrase.situation) || "";
  }

  function situationColor(phrase) {
    var item = situationEntry(phrase);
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
    if (state && state.practiceTest && state.view !== "known") return practiceCard();
    return cards[index] || null;
  }

  function testHolder() {
    if (state.practiceTest) return state.practiceTest;
    return state.activeTest;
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
    if (state.view === "known") {
      showNotice("");
    } else if (card.type === "test") {
      showNotice(testStage() === "ask" && !recognitionSupported() ? "Povedz to nahlas a potom si to ukáž." : "");
    } else if (card.type === "phrase" || card.type === "word" || card.type === "hear") {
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

  // iOS audio session routing.
  // Speech recognition puts the iOS audio session into PlayAndRecord (WebKit
  // SpeechRecognitionRealtimeMediaSourceManager sets CategoryType::PlayAndRecord).
  // In "auto" mode WebKit keeps PlayAndRecord while audio keeps playing
  // (MediaSessionManagerCocoa: captureCount || (isPlayingAudio && category ==
  // PlayAndRecord)), and PlayAndRecord uses the VideoChat mode, which can send
  // sound to the earpiece: quiet playback from the second card on.
  // navigator.audioSession.type (Safari 16.4+) sets an explicit override that
  // wins over that rule, so "playback" forces the normal loudspeaker route.
  function setAudioSessionType(type) {
    try {
      if (navigator.audioSession && "type" in navigator.audioSession) {
        navigator.audioSession.type = type;
      }
    } catch (e) {}
  }

  function usePlaybackSession() {
    setAudioSessionType("playback");
  }

  function useRecordSession() {
    setAudioSessionType("play-and-record");
  }

  function getPlayer() {
    if (player) return player;
    player = document.createElement("audio");
    player.setAttribute("playsinline", "true");
    player.setAttribute("webkit-playsinline", "true");
    player.preload = "auto";
    player.volume = 1;
    return player;
  }

  // After a microphone session, use a new <audio> element for later plays,
  // so a play never reuses an element that iOS may have left in a bad state
  // while the session was in PlayAndRecord.
  var playerNeedsRefresh = false;

  function refreshPlayerAfterMic() {
    playerNeedsRefresh = true;
  }

  function refreshPlayerIfNeeded() {
    var old;
    if (!playerNeedsRefresh) return;
    playerNeedsRefresh = false;
    old = player;
    if (old) {
      try {
        old.pause();
      } catch (e) {}
      old.onended = null;
      old.onerror = null;
    }
    player = null;
    getPlayer();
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
    if (!audioFilesEnabled()) return;
    if (audioUnlocked && !playerNeedsRefresh) return;
    // Starting a silent clip in the same gesture that opens the mic can clash
    // with the audio session on iOS, so the mic press does not unlock audio.
    if (target && target.closest && target.closest("#mic")) return;
    usePlaybackSession();
    refreshPlayerIfNeeded();
    el = getPlayer();
    try {
      el.src = SILENT_MP3;
      attempt = el.play();
      if (attempt && attempt.then) {
        attempt
          .then(function () {
            audioUnlocked = true;
            // Do not pause if a real clip already replaced the silent one.
            if ((el.getAttribute("src") || "") !== SILENT_MP3) return;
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
    usePlaybackSession();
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
    var el;
    var token;
    usePlaybackSession();
    refreshPlayerIfNeeded();
    el = getPlayer();
    token = speakToken;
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
    el.muted = false;
    el.volume = 1;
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
    mic.textContent = micSkipped ? MIC_SKIP_LABEL : "Podrž a hovor";
    fitLayout();
  }

  function clearSilentMicTimer() {
    if (silentMicTimer) {
      clearTimeout(silentMicTimer);
      silentMicTimer = null;
    }
  }

  // Speech (or any sound or result) means the mic works: forget earlier silence.
  function noteMicHeard() {
    speechStarted = true;
    silentMicCount = 0;
    clearSilentMicTimer();
  }

  // The mic got silent audio (assumed iOS bug): no error, calm message, and
  // straight to the revealed answer so the parent can compare and continue.
  function handleSilentMic() {
    var card = currentCard();
    var isTest = !!(card && card.type === "test" && state.view !== "known");
    clearSilentMicTimer();
    clearListenTimer();
    clearGraceTimer();
    sessionSeq += 1;
    // End quietly: stop(), then abort() if the engine does not report the end.
    detachRecognition(false);
    listening = false;
    resetMic();
    recognitionSessionClosed();
    silentMicCount += 1;
    if (silentMicCount >= 2) micSkipped = true;
    if (isTest) {
      if (testStage() === "ask") setTestStage("revealed");
      renderCard();
      showNotice(SILENT_MIC_TEXT);
      return;
    }
    hideFeedback();
    revealCroatian(false);
    resetMic();
    showNotice(SILENT_MIC_TEXT);
    fitLayout();
  }

  // Mic skipped for the rest of this app session: a tap reveals the answer.
  function revealFromSkippedMic() {
    var card = currentCard();
    stopPlayback();
    if (card && card.type === "test" && state.view !== "known") {
      if (testStage() === "ask") setTestStage("revealed");
      renderCard();
      return;
    }
    revealCroatian();
  }

  var retiredRecognitions = [];
  var ABORT_FALLBACK_MS = 400;

  function clearRecognitionHandlers(rec) {
    try {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.onspeechend = null;
      rec.onnomatch = null;
      rec.onaudiostart = null;
      rec.onaudioend = null;
      rec.onstart = null;
      rec.onsoundstart = null;
      rec.onsoundend = null;
    } catch (e) {}
  }

  // Fully end one recognition session: stop() (or abort()), then abort() as a
  // fallback if the engine has not reported "end", and drop every handler.
  function retireRecognition(rec, abort) {
    var entry = { rec: rec, ended: false, timer: null };
    if (!rec) return;
    try {
      rec.onresult = null;
      rec.onerror = null;
      rec.onspeechend = null;
      rec.onnomatch = null;
      rec.onend = function () {
        entry.ended = true;
        if (entry.timer) clearTimeout(entry.timer);
        clearRecognitionHandlers(rec);
        retiredRecognitions = retiredRecognitions.filter(function (item) {
          return item !== entry;
        });
      };
    } catch (e) {}
    try {
      if (abort) rec.abort();
      else rec.stop();
    } catch (e) {}
    entry.timer = setTimeout(function () {
      entry.timer = null;
      if (!entry.ended) {
        try {
          rec.abort();
        } catch (e) {}
      }
      clearRecognitionHandlers(rec);
      retiredRecognitions = retiredRecognitions.filter(function (item) {
        return item !== entry;
      });
    }, ABORT_FALLBACK_MS);
    retiredRecognitions.push(entry);
  }

  // Before a new press, make sure every earlier session is aborted.
  function abortRetiredRecognitions() {
    var list = retiredRecognitions;
    var i;
    retiredRecognitions = [];
    for (i = 0; i < list.length; i++) {
      if (list[i].timer) clearTimeout(list[i].timer);
      if (!list[i].ended) {
        try {
          list[i].rec.abort();
        } catch (e) {}
      }
      clearRecognitionHandlers(list[i].rec);
    }
  }

  function detachRecognition(abort) {
    var rec = recognition;
    recognition = null;
    if (!rec) return;
    retireRecognition(rec, abort);
  }

  // Whenever a recognition session is over: back to loudspeaker routing
  // and a fresh audio element for the next play.
  function recognitionSessionClosed() {
    usePlaybackSession();
    refreshPlayerAfterMic();
  }

  function stopRecognition(abort) {
    var had = !!recognition || listening;
    clearListenTimer();
    clearGraceTimer();
    clearSilentMicTimer();
    sessionSeq += 1;
    detachRecognition(abort);
    if (had) recognitionSessionClosed();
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
    if (currentCard() && currentCard().type === "test" && state.view !== "known") {
      gotResult = true;
      clearListenTimer();
      clearGraceTimer();
      sessionSeq += 1;
      detachRecognition(false);
      resetMic();
      recognitionSessionClosed();
      testVoiceResult(matched, transcript);
      return;
    }
    var ok = document.getElementById("feedback-ok");
    var heard = document.getElementById("feedback-heard");
    gotResult = true;
    clearListenTimer();
    clearGraceTimer();
    sessionSeq += 1;
    detachRecognition(false);
    resetMic();
    recognitionSessionClosed();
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
    var testCard = currentCard();
    if (testCard && testCard.type === "test" && state.view !== "known") {
      clearListenTimer();
      clearGraceTimer();
      sessionSeq += 1;
      detachRecognition(code !== "no-speech" && code !== "aborted" && code !== "nomatch");
      resetMic();
      recognitionSessionClosed();
      // A mic problem never counts as a wrong answer and never blocks:
      // Ukáž is always there.
      showNotice(explainRecognitionFailure(code));
      return;
    }
    clearListenTimer();
    clearGraceTimer();
    sessionSeq += 1;
    detachRecognition(code !== "no-speech" && code !== "aborted" && code !== "nomatch");
    resetMic();
    recognitionSessionClosed();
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
    if (currentCard() && currentCard().type === "test") {
      show.hidden = false;
      return;
    }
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
    clearSilentMicTimer();
    audioStarted = false;
    speechStarted = false;
    soundStarted = false;

    // Never reuse a recognizer: abort anything left from earlier presses and
    // always construct a new instance for this press.
    if (recognition) detachRecognition(true);
    abortRetiredRecognitions();
    useRecordSession();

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

    recognition.onaudiostart = function () {
      if (seq !== sessionSeq || !listening) return;
      audioStarted = true;
      clearSilentMicTimer();
      silentMicTimer = setTimeout(function () {
        silentMicTimer = null;
        if (seq !== sessionSeq || !listening) return;
        // Released already: a normal short press, keep the usual behaviour.
        if (released || !holding) return;
        if (speechStarted || finalText || interimText || heardList.length) return;
        handleSilentMic();
      }, SILENT_MIC_MS);
    };
    recognition.onspeechstart = function () {
      if (seq !== sessionSeq) return;
      noteMicHeard();
    };
    recognition.onsoundstart = function () {
      if (seq !== sessionSeq) return;
      soundStarted = true;
      noteMicHeard();
    };

    recognition.onresult = function (event) {
      var finals = [];
      var interims = [];
      var results;
      var i;
      var j;
      var piece;
      if (seq !== sessionSeq) return;
      noteMicHeard();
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
      // Equivalent silent case: audio started, then the engine ended by itself
      // while still held, with no sound, speech or result at all.
      if (!released && holding && audioStarted && !speechStarted && !soundStarted &&
          !finalText && !interimText && !heardList.length) {
        handleSilentMic();
        return;
      }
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
      if (micSkipped) {
        revealFromSkippedMic();
        return;
      }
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

  // Weekday lesson: only the new cards of the program day(s) not done yet,
  // 2 phrases + 2 words per program day. No review cards, no cap.
  function lessonDaysFor(day) {
    var list = [];
    var d;
    var cap = Math.min(day, MAX_DAY);
    for (d = (state.lessonsDoneThrough || 0) + 1; d <= cap; d++) list.push(d);
    return list;
  }

  function itemsForProgramDay(programDay) {
    var contentDay = contentDayFor(programDay);
    var list = [];
    var dayWords = [];
    var i;
    for (i = 0; i < phrases.length; i++) {
      if (phrases[i].globalDay === contentDay) list.push({ item: phrases[i], kind: "phrase" });
    }
    if (wordsEnabled()) {
      for (i = 0; i < words.length; i++) {
        if (words[i].globalDay === contentDay) dayWords.push(words[i]);
      }
      dayWords.sort(function (a, b) {
        if ((a.slot || 0) !== (b.slot || 0)) return (a.slot || 0) - (b.slot || 0);
        return a.id < b.id ? -1 : 1;
      });
      for (i = 0; i < dayWords.length; i++) list.push({ item: dayWords[i], kind: "word" });
    }
    return list;
  }

  function buildLessonCards(days) {
    var built = [];
    var i;
    var j;
    var items;
    for (i = 0; i < days.length; i++) {
      items = itemsForProgramDay(days[i]);
      for (j = 0; j < items.length; j++) {
        if (items[j].kind === "word") {
          built.push({ type: "word", wordId: items[j].item.id, review: false, programDay: days[i] });
        } else {
          built = built.concat(newCardsFor(items[j].item));
          built[built.length - 1].programDay = days[i];
        }
      }
    }
    return built;
  }

  function recordLearned(days) {
    var i;
    var j;
    var items;
    for (i = 0; i < days.length; i++) {
      items = itemsForProgramDay(days[i]);
      for (j = 0; j < items.length; j++) {
        // Keyed by program day + id, so a repeated month counts as introduced again.
        state.lessonLog[days[i] + ":" + items[j].item.id] = {
          id: items[j].item.id,
          day: days[i],
          kind: items[j].kind
        };
      }
    }
  }

  // "Čo už viem" counts only items actually shown: a card is logged when it
  // is displayed. Keyed by program day + id, so replays never count twice.
  function recordSeenCard(card) {
    var id = card.type === "word" ? card.wordId : card.phraseId;
    var key;
    if (!id || !card.programDay) return;
    key = card.programDay + ":" + id;
    if (state.lessonLog[key]) return;
    state.lessonLog[key] = {
      id: id,
      day: card.programDay,
      kind: card.type === "word" ? "word" : "phrase"
    };
    saveState();
  }

  function learnedItems() {
    var list = [];
    var id;
    var item;
    for (id in state.lessonLog) {
      if (!Object.prototype.hasOwnProperty.call(state.lessonLog, id)) continue;
      var realId = state.lessonLog[id].id || id;
      item = state.lessonLog[id].kind === "word" ? wordById(realId) : phraseById(realId);
      if (!item) continue;
      list.push({ id: realId, kind: state.lessonLog[id].kind, day: state.lessonLog[id].day, item: item });
    }
    return list;
  }

  function practisedCount() {
    return (state.practised || []).length;
  }

  function logCounts() {
    var seenP = {};
    var seenW = {};
    var p = 0;
    var w = 0;
    var key;
    var rec;
    var realId;
    if (!state || !state.lessonLog) return { phrases: 0, words: 0, total: 0 };
    for (key in state.lessonLog) {
      if (!Object.prototype.hasOwnProperty.call(state.lessonLog, key)) continue;
      rec = state.lessonLog[key];
      realId = rec.id || key;
      if (rec.kind === "word") {
        if (!seenW[realId]) {
          seenW[realId] = true;
          w += 1;
        }
      } else {
        if (!seenP[realId]) {
          seenP[realId] = true;
          p += 1;
        }
      }
    }
    return { phrases: p, words: w, total: p + w };
  }

  function phrasesLearned() {
    return logCounts().phrases;
  }

  function wordsLearned() {
    return logCounts().words;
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
    var forcedDay = debugDay();
    var programFinished = forcedDay ? forcedDay > MAX_DAY : (state.lessonsDoneThrough || 0) >= MAX_DAY;
    var days = forcedDay ? (forcedDay <= MAX_DAY ? [forcedDay] : []) : lessonDaysFor(day);
    if (!state.welcomeDone) built.push({ type: "welcome" });
    if (!state.installSeen && !isStandalone()) built.push({ type: "install" });
    if (programFinished && !days.length) {
      built.push({ type: "program-done" });
    } else if (days.length) {
      built = built.concat(buildLessonCards(days));
      built.push({ type: "done" });
      state.lessonCards = built.filter(isPractice);
      state.lessonCardsKey = sessionKeyFor(day);
    } else {
      // Program finished for today already (for example reopened later).
      built.push({ type: "done" });
    }
    return built;
  }

  function applySchedule(day) {
    var k;
    if (state.scheduleApplied) return;
    for (k = 0; k < state.sessionCards.length; k++) {
      if (state.sessionCards[k].programDay && state.sessionCards[k].programDay > (state.lessonsDoneThrough || 0)) {
        state.lessonsDoneThrough = state.sessionCards[k].programDay;
      }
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

  // ----- Sunday test -----

  function shuffle(list) {
    var i;
    var j;
    var tmp;
    for (i = list.length - 1; i > 0; i--) {
      j = Math.floor(Math.random() * (i + 1));
      tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
    return list;
  }

  function testRecord(sunday) {
    return state.tests[sunday] || null;
  }

  function testDone(sunday) {
    var rec = testRecord(sunday);
    return !!(rec && rec.done);
  }

  // Items for the test of Sunday S: everything introduced by program days
  // after the previous test Sunday (or after the last completed test, if an
  // earlier one was never done), plus up to 4 random older items.
  function testItemsFor(sunday, upToDay, forced) {
    var through = Math.min(MAX_DAY, upToDay != null ? upToDay : programDayOn(sunday));
    // Previous Sunday is a lesson day too, so the week starts on it.
    var prevSunday = previousTestSunday(sunday) || addDays(sunday, -7);
    var prevThrough = forced ? Math.max(0, through - 6) : Math.max(0, Math.min(MAX_DAY, programDayOn(prevSunday)) - 1);
    var learned = learnedItems();
    var week = [];
    var older = [];
    var inWeek = {};
    var seenOld = {};
    var i;
    if (forced && !learned.length) {
      for (i = 0; i < phrases.length; i++) {
        if (phrases[i].globalDay <= through) {
          learned.push({ id: phrases[i].id, kind: "phrase", day: phrases[i].globalDay, item: phrases[i] });
        }
      }
      if (wordsEnabled()) {
        for (i = 0; i < words.length; i++) {
          if (words[i].globalDay <= through) {
            learned.push({ id: words[i].id, kind: "word", day: words[i].globalDay, item: words[i] });
          }
        }
      }
    }
    for (i = 0; i < learned.length; i++) {
      if (learned[i].day > prevThrough && learned[i].day <= through && !inWeek[learned[i].id]) {
        inWeek[learned[i].id] = true;
        week.push(learned[i]);
      }
    }
    for (i = 0; i < learned.length; i++) {
      if (learned[i].day <= prevThrough && !inWeek[learned[i].id] && !seenOld[learned[i].id]) {
        seenOld[learned[i].id] = true;
        older.push(learned[i]);
      }
    }
    shuffle(older);
    older = older.slice(0, 4);
    return shuffle(week.concat(older));
  }

  // Pending Sunday tests, oldest first. See isTestSunday for when a Sunday
  // is a test Sunday. With fewer than 6 lessons actually done, there is too
  // little to test, so no test is offered.
  function pendingTests() {
    var today = todayStamp();
    var list = [];
    var cursor;
    var guard = 0;
    if (!state.firstOpen) return list;
    cursor = state.firstOpen;
    while (daysBetween(cursor, today) >= 0 && guard < 800) {
      if (
        isSunday(cursor) &&
        isTestSunday(cursor) &&
        (state.lessonsDoneThrough || 0) >= 6 &&
        !testDone(cursor) &&
        !(state.activeTest && state.activeTest.sunday === cursor)
      ) {
        list.push(cursor);
      }
      cursor = addDays(cursor, 1);
      guard += 1;
    }
    return list;
  }

  function makeTest(sunday, forced) {
    var forcedUpTo = debugDay() ? debugDay() : Math.max(programDayOn(sunday), state.lessonsDoneThrough || 0, currentDay());
    var items = testItemsFor(sunday, forced ? forcedUpTo : null, !!forced);
    var queue = [];
    var i;
    for (i = 0; i < items.length; i++) {
      queue.push({ id: items[i].id, kind: items[i].kind, retry: false });
    }
    return {
      sunday: sunday,
      forced: !!forced,
      queue: queue,
      pos: 0,
      total: queue.length,
      firstCorrect: 0,
      stage: "intro",
      started: false,
      finished: false
    };
  }

  function testCardFor(entry) {
    var card = { type: "test", retry: !!entry.retry };
    if (entry.kind === "word") card.wordId = entry.id;
    else card.phraseId = entry.id;
    return card;
  }

  function testSessionCards(test) {
    var built = [];
    if (!state.welcomeDone) built.push({ type: "welcome" });
    if (!state.installSeen && !isStandalone()) built.push({ type: "install" });
    if (test.stage === "intro") built.push({ type: "test-intro", sunday: test.sunday });
    else if (test.stage === "score") built.push({ type: "test-score", sunday: test.sunday });
    else if (test.queue.length) built.push(testCardFor(test.queue[test.pos]));
    else built.push({ type: "test-score", sunday: test.sunday });
    return built;
  }

  function showTest(test) {
    state.activeTest = test;
    state.sessionCards = testSessionCards(test);
    cards = state.sessionCards;
    index = cards.length - 1;
    state.sessionIndex = index;
    state.sessionComplete = false;
    saveState();
  }

  function startTestRun() {
    var test = state.activeTest;
    if (!test) return;
    if (!test.queue.length) {
      test.stage = "score";
      test.finished = true;
      finishTestRecord(test);
    } else {
      test.stage = "run";
      test.started = true;
      test.pos = 0;
    }
    state.sessionCards = testSessionCards(test);
    cards = state.sessionCards;
    index = cards.length - 1;
    state.sessionIndex = index;
    saveState();
    renderCard();
  }

  function finishTestRecord(test) {
    var passed = true;
    state.tests[test.sunday] = {
      done: true,
      passed: passed,
      first: test.firstCorrect,
      total: test.total,
      on: todayStamp(),
      items: test.queue.slice(0, test.total).map(function (entry) {
        return { id: entry.id, kind: entry.kind };
      })
    };
    reportTest(test);
  }

  function answerTest(correct) {
    var test = state.activeTest;
    var entry;
    if (!test || test.stage !== "run") return;
    entry = test.queue[test.pos];
    if (!entry) return;
    if (!entry.retry && correct) test.firstCorrect += 1;
    if (!correct) {
      entry.missed = true;
      test.queue.push({ id: entry.id, kind: entry.kind, retry: true });
    }
    test.pos += 1;
    test.cardStage = "ask";
    test.heardText = "";
    if (test.pos >= test.queue.length) {
      test.stage = "score";
      test.finished = true;
      finishTestRecord(test);
    }
    state.sessionCards = testSessionCards(test);
    cards = state.sessionCards;
    index = cards.length - 1;
    state.sessionIndex = index;
    saveState();
    renderCard();
  }

  function beginPendingTest() {
    var sunday = state.pendingSunday;
    if (!sunday) return;
    showTest(makeTest(sunday, false));
    startTestRun();
  }

  function redoTestAvailable(sunday) {
    var key = sunday || lastPassedSunday();
    var rec = key ? state.tests[key] : null;
    return !!(rec && rec.done);
  }

  // Sunday key of a test completed today (so its redo stays reachable on the
  // finished screen of that day), or "".
  function testPassedToday() {
    var t = todayStamp();
    var keys = Object.keys(state.tests || {}).filter(function (k) {
      var rec = state.tests[k];
      return rec && rec.done && (rec.on === t || k === t);
    });
    keys.sort();
    return keys.length ? keys[keys.length - 1] : "";
  }

  function lastPassedSunday() {
    var keys = Object.keys(state.tests || {}).filter(function (k) {
      return state.tests[k] && state.tests[k].done;
    });
    keys.sort();
    return keys.length ? keys[keys.length - 1] : "";
  }

  function startTestPractice(sunday) {
    var rec = state.tests[sunday];
    var items = rec && rec.items ? rec.items : [];
    var queue = [];
    var i;
    if (!items.length && rec) {
      items = testItemsFor(sunday, null).map(function (entry) {
        return { id: entry.id, kind: entry.kind };
      });
    }
    if (!items.length) return;
    for (i = 0; i < items.length; i++) queue.push({ id: items[i].id, kind: items[i].kind, retry: false });
    state.practiceTest = { sunday: sunday, queue: queue, pos: 0, total: queue.length, cardStage: "ask", heardText: "" };
    saveState();
    renderCard();
  }

  function practiceCard() {
    var pt = state.practiceTest;
    var entry;
    if (!pt) return null;
    if (pt.pos >= pt.queue.length) return { type: "practice-done", sunday: pt.sunday };
    entry = pt.queue[pt.pos];
    var card = { type: "test", retry: !!entry.retry, practice: true };
    if (entry.kind === "word") card.wordId = entry.id;
    else card.phraseId = entry.id;
    return card;
  }

  function answerPractice(correct) {
    var pt = state.practiceTest;
    var entry;
    if (!pt) return;
    entry = pt.queue[pt.pos];
    if (!entry) return;
    if (!correct) {
      entry.missed = true;
      pt.queue.push({ id: entry.id, kind: entry.kind, retry: true });
    }
    pt.pos += 1;
    pt.cardStage = "ask";
    pt.heardText = "";
    saveState();
    renderCard();
  }

  function startYearPracticeTest() {
    ensureMonthsUpTo(TOTAL_MONTHS).then(function () {
      var pool = learnedItems();
      var i;
      if (!pool.length) {
        for (i = 0; i < phrases.length; i++) pool.push({ id: phrases[i].id, kind: "phrase", day: phrases[i].globalDay, item: phrases[i] });
        if (wordsEnabled()) {
          for (i = 0; i < words.length; i++) pool.push({ id: words[i].id, kind: "word", day: words[i].globalDay, item: words[i] });
        }
      }
      shuffle(pool);
      pool = pool.slice(0, 20);
      if (!pool.length) return;
      state.practiceTest = {
        sunday: todayStamp(),
        queue: pool.map(function (entry) {
          return { id: entry.id, kind: entry.kind, retry: false };
        }),
        pos: 0,
        total: pool.length,
        cardStage: "ask",
        heardText: ""
      };
      cards = [practiceCard()];
      index = 0;
      saveState();
      renderCard();
    });
  }

  function restartProgram() {
    state.lessonsDoneThrough = 0;
    state.firstOpen = todayStamp();
    state.sessionKey = "";
    state.sessionCards = [];
    state.sessionComplete = false;
    state.scheduleApplied = false;
    state.activeTest = null;
    state.practiceTest = null;
    saveState();
    ensureMonth(1).then(function () {
      startSession();
      renderCard();
      precacheUpcomingAudio();
    });
  }

  function endTestPractice() {
    state.practiceTest = null;
    saveState();
    startSession();
    renderCard();
  }

  function leaveTestScore() {
    var test = state.activeTest;
    if (test) {
      state.tests[test.sunday] = state.tests[test.sunday] || { done: true, passed: true, first: test.firstCorrect, total: test.total, on: todayStamp() };
      state.tests[test.sunday].seen = true;
    }
    state.activeTest = null;
    state.sessionKey = "";
    saveState();
    startSession();
    renderCard();
  }

  function startSession() {
    var day = currentDay();
    var key = sessionKeyFor(day);
    var pending;
    var today = todayStamp();
    var rec;

    // A test in progress (or its score not yet seen) always resumes first.
    if (state.activeTest && !(state.activeTest.finished && state.tests[state.activeTest.sunday] && state.tests[state.activeTest.sunday].seen)) {
      state.sessionKey = key;
      state.sessionDay = day;
      state.sessionCards = testSessionCards(state.activeTest);
      cards = state.sessionCards;
      index = cards.length - 1;
      if (state.activeTest.stage === "intro") index = 0;
      state.sessionIndex = index;
      saveState();
      return;
    }
    if (state.activeTest && state.activeTest.finished) state.activeTest = null;

    if (forceTest() && !(state.sessionKey === key && state.forcedTestShown === key)) {
      state.forcedTestShown = key;
      state.sessionKey = key;
      state.sessionDay = day;
      showTest(makeTest(isSunday(today) ? today : addDays(today, -new Date(today + "T12:00:00").getDay()), true));
      index = 0;
      state.sessionIndex = 0;
      saveState();
      return;
    }

    pending = debugDay() ? [] : pendingTests();
    if (pending.length && state.testOfferLater !== today) {
      state.sessionKey = key;
      state.sessionDay = day;
      state.sessionComplete = false;
      state.scheduleApplied = false;
      state.results = {};
      state.pendingSunday = pending[0];
      state.sessionCards = [];
      if (!state.welcomeDone) state.sessionCards.push({ type: "welcome" });
      if (!state.installSeen && !isStandalone()) state.sessionCards.push({ type: "install" });
      if (isSunday(today) && pending[0] === today) {
        state.sessionCards.push({ type: "test-intro", sunday: pending[0] });
      } else {
        state.sessionCards.push({ type: "test-offer", sunday: pending[0] });
      }
      cards = state.sessionCards;
      index = 0;
      state.sessionIndex = 0;
      saveState();
      return;
    }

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
    state.replaying = false;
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
    if (!practice.length && state.lessonCards && state.lessonCards.length) {
      practice = state.lessonCards.slice();
    }
    if (!practice.length) {
      // Fallback: rebuild the cards of the last finished program day(s).
      var d = state.sessionDay || currentDay();
      practice = buildLessonCards([debugDay() ? d : Math.max(1, state.lessonsDoneThrough || d)]);
    }
    practice = practice.map(function (card) {
      var copy = {};
      var k;
      for (k in card) if (Object.prototype.hasOwnProperty.call(card, k)) copy[k] = card[k];
      copy.practice = true;
      return copy;
    });
    practice.push({ type: "done" });
    state.sessionCards = practice;
    state.replaying = true;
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
    if (state.view === "known") {
      progressLabel.textContent = "Hrvatski";
      barEl.hidden = true;
      return;
    }
    if (state.practiceTest && card && (card.type === "test" || card.type === "practice-done")) {
      var ptq = state.practiceTest.queue;
      var psolved = 0;
      var pseen = {};
      var pupTo = state.practiceTest.pos;
      if (state.practiceTest.cardStage === "ok") pupTo += 1;
      for (i = 0; i < ptq.length && i < pupTo; i++) {
        if (ptq[i] && !ptq[i].missed) pseen[ptq[i].id] = true;
      }
      psolved = Object.keys(pseen).length;
      if (card.type === "practice-done") psolved = state.practiceTest.total;
      progressEl.hidden = false;
      barEl.hidden = false;
      progressLabel.textContent = psolved + " z " + state.practiceTest.total;
      barFill.style.width = (state.practiceTest.total ? Math.round((psolved / state.practiceTest.total) * 100) : 0) + "%";
      return;
    }
    if (state.activeTest && card && (card.type === "test" || card.type === "test-score" || card.type === "test-intro")) {
      var tq = state.activeTest.queue;
      var uniq = state.activeTest.total;
      var solved = 0;
      var seenIds = {};
      var upTo = state.activeTest.pos;
      var stg = state.activeTest.cardStage;
      // The current card counts once it has been answered correctly.
      if (stg === "ok" || stg === "answered-ok") upTo += 1;
      for (i = 0; i < tq.length && i < upTo; i++) {
        if (tq[i] && !tq[i].missed) seenIds[tq[i].id] = true;
      }
      solved = Object.keys(seenIds).length;
      progressEl.hidden = false;
      barEl.hidden = false;
      if (card.type === "test-score") solved = uniq;
      progressLabel.textContent = solved + " z " + uniq;
      barFill.style.width = (uniq ? Math.round((solved / uniq) * 100) : 0) + "%";
      return;
    }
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
    if (n === 30) return "Mesiac učenia. Je to krásny kus cesty.";
    if (n === 60) {
      return g(
        "Dva mesiace s chorvátčinou. Už si prešla krásny kus cesty.",
        "Dva mesiace s chorvátčinou. Už si prešiel krásny kus cesty.",
        "Dva mesiace s chorvátčinou. Krásny kus cesty."
      );
    }
    if (n === 100) {
      return g(
        "Sto dní s chorvátčinou! Môžeš byť na seba hrdá.",
        "Sto dní s chorvátčinou! Môžeš byť na seba hrdý.",
        "Sto dní s chorvátčinou! Krásny úspech."
      );
    }
    if (n === 180) {
      return "Pol roka učenia za tebou. Chorvátčina ti už ide prirodzene.";
    }
    return g(
      "Celý rok s chorvátčinou! Klobúk dole, zvládla si to.",
      "Celý rok s chorvátčinou! Klobúk dole, zvládol si to.",
      "Celý rok s chorvátčinou! Klobúk dole."
    );
  }

  function milestoneEmoji(n) {
    if (n === 3) return "🌱";
    if (n === 7) return "🌼";
    if (n === 14) return "☀️";
    if (n === 30) return "🌳";
    if (n === 60) return "🌿";
    if (n === 100) return "🌻";
    if (n === 180) return "🌊";
    return "🎉";
  }

  function renderCard() {
    var card = currentCard();
    var phrase = currentPhrase();
    if (card && card.programDay && state.view !== "known") {
      recordSeenCard(card);
    }
    if (state && state.view === "known") {
      card = { type: "known" };
      phrase = null;
    }
    var html = '<section class="card';
    if (card && card.type === "done") html += " is-done";
    if (card && card.type === "milestone") html += " is-mile";
    if (card && (card.type === "word" || card.type === "phrase")) html += " is-merged";
    if (card && (card.type === "word" || card.type === "phrase" || card.type === "hear" || card.type === "test")) html += " is-cue";
    if (card && card.type === "test-score") html += " is-done";
    if (card && card.type === "known") html += " is-known";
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
        '<div class="msg-slot">' +
        '<section class="feedback" id="feedback" hidden aria-live="polite">' +
        '<p class="feedback-ok" id="feedback-ok" hidden><span class="check" aria-hidden="true">✓</span>Výborne, sedí to!</p>' +
        '<p class="feedback-heard" id="feedback-heard" hidden></p>' +
        "</section>" +
        '<p class="notice" id="notice" hidden></p>' +
        '<div class="card-action slot-show"><button type="button" class="btn btn-show" id="show"' +
        (card.review ? "" : " hidden") +
        ">Ukáž</button></div>" +
        "</div>";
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
        '<div class="msg-slot">' +
        '<section class="feedback" id="feedback" hidden aria-live="polite">' +
        '<p class="feedback-ok" id="feedback-ok" hidden><span class="check" aria-hidden="true">✓</span>Výborne, sedí to!</p>' +
        '<p class="feedback-heard" id="feedback-heard" hidden></p>' +
        "</section>" +
        '<p class="notice" id="notice" hidden></p>' +
        '<div class="card-action slot-show"><button type="button" class="btn btn-show" id="show"' +
        (card.review ? "" : " hidden") +
        ">Ukáž</button></div>" +
        "</div>";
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
        escapeHtml(learnedLine(phrasesLearned(), wordsLearned())) +
        "</p>" +
        '<div class="card-action"><button type="button" class="btn btn-replay" id="replay">Zopakuj dnešok</button></div>' +
        (testPassedToday()
          ? '<div class="card-action"><button type="button" class="btn btn-replay" id="redo-test">Zopakuj test</button></div>'
          : "");
    } else if (card.type === "program-done") {
      html +=
        '<div class="done-burst">' +
        '<span class="speck" style="left:18%;top:8%"></span>' +
        '<span class="speck" style="left:72%;top:4%;background:#d7b39a"></span>' +
        '<span class="speck" style="left:46%;top:0;background:#b7c9a8"></span>' +
        '<span class="speck" style="left:30%;top:2%;background:#9fc3c0"></span>' +
        '<span class="speck" style="left:60%;top:10%;background:#e2c27a"></span>' +
        '<p class="emoji" aria-hidden="true">🎉</p>' +
        "</div>" +
        '<p class="done-title">Celý rok máš za sebou!</p>' +
        '<p class="done-line">' +
        escapeHtml(
          g(
            "Prešla si všetkých 360 dní chorvátčiny.",
            "Prešiel si všetkých 360 dní chorvátčiny.",
            "Všetkých 360 dní chorvátčiny je za tebou."
          )
        ) +
        "</p>" +
        '<p class="stat-line">' +
        escapeHtml(practisedLine(practisedCount())) +
        "</p>" +
        '<p class="stat-line">' +
        escapeHtml(learnedLine(phrasesLearned(), wordsLearned())) +
        "</p>" +
        '<div class="card-action"><button type="button" class="btn btn-replay" id="restart-program">Zopakovať od začiatku</button></div>';
    } else if (card.type === "practice-done") {
      html +=
        '<p class="emoji" aria-hidden="true">🌿</p>' +
        '<p class="done-title">Cvičenie je hotové!</p>' +
        '<p class="done-line">Pekne ti to ide!</p>' +
        '<div class="card-action"><button type="button" class="btn btn-replay" id="redo-test">Zopakuj test</button></div>';
    } else if (card.type === "test-offer") {
      html +=
        '<p class="emoji" aria-hidden="true">📝</p>' +
        '<p class="done-title">Nedeľný test</p>' +
        '<p class="done-line">Máš pripravený krátky test. Môžeš ho spraviť teraz, alebo neskôr.</p>' +
        '<div class="card-action"><button type="button" class="btn btn-later" id="later">Neskôr</button></div>';
    } else if (card.type === "test-intro") {
      html +=
        '<p class="emoji" aria-hidden="true">📝</p>' +
        '<p class="done-title">Nedeľný test</p>' +
        '<p class="done-line">Skús si spomenúť na chorvátske vety a slová. Keď si nebudeš vedieť, ťukni na Ukáž.</p>';
    } else if (card.type === "test" && phrase) {
      var tStage = testStage();
      var practicing = !!state.practiceTest;
      html +=
        (card.retry ? '<p class="review-label">Ešte raz</p>' : '<p class="review-label">' + (practicing ? "Cvičenie" : "Nedeľný test") + '</p>') +
        '<p class="emoji" aria-hidden="true">' +
        escapeHtml(phrase.emoji) +
        "</p>" +
        '<p class="croatian" id="reveal" lang="hr"' +
        (tStage === "revealed" || tStage === "miss" ? "" : " hidden") +
        ">" +
        escapeHtml(phrase.hr) +
        "</p>" +
        '<p class="slovak" lang="sk">' +
        escapeHtml(phrase.sk) +
        "</p>";
      if (tStage === "ask") {
        html +=
          '<div class="card-action"><button type="button" class="btn btn-mic" id="mic">Podrž a hovor</button></div>' +
          '<div class="msg-slot is-test">' +
          '<section class="feedback" id="feedback" hidden aria-live="polite">' +
          '<p class="feedback-ok" id="feedback-ok" hidden><span class="check" aria-hidden="true">✓</span>Výborne, sedí to!</p>' +
          '<p class="feedback-heard" id="feedback-heard" hidden></p>' +
          "</section>" +
          '<p class="notice" id="notice" hidden></p>' +
          "</div>" +
          '<div class="card-action"><button type="button" class="btn btn-show" id="show">Ukáž</button></div>';
      } else if (tStage === "heard-miss") {
        html +=
          '<section class="feedback" id="feedback" aria-live="polite">' +
          '<p class="feedback-heard" id="feedback-heard">' +
          escapeHtml((testHolder() && testHolder().heardText) || "") +
          "</p>" +
          "</section>" +
          '<div class="card-action"><button type="button" class="btn btn-show" id="show">Ukáž</button></div>' +
          '<p class="notice" id="notice" hidden>Nič to, na konci si to zopakuješ.</p>';
      } else if (tStage === "revealed") {
        html +=
          '<div class="card-actions know-actions">' +
          '<button type="button" class="btn btn-knew is-primary" id="knew">' +
          g("Vedela som", "Vedel som", "Vedela som") +
          "</button>" +
          '<button type="button" class="btn btn-knew" id="notknew">' +
          g("Nevedela som", "Nevedel som", "Nevedela som") +
          "</button>" +
          "</div>" +
          '<p class="notice" id="notice" hidden></p>';
      } else if (tStage === "ok") {
        html +=
          '<section class="feedback" id="feedback" aria-live="polite">' +
          '<p class="feedback-ok" id="feedback-ok"><span class="check" aria-hidden="true">✓</span>Výborne, sedí to!</p>' +
          "</section>";
      } else if (tStage === "miss") {
        html += '<p class="notice" id="notice">Nič to, na konci si to zopakuješ.</p>';
      }
    } else if (card.type === "test-score") {
      var trec = testRecord(card.sunday) || {};
      var tFirst = trec.first != null ? trec.first : 0;
      var tTotal = trec.total != null ? trec.total : 0;
      html +=
        '<div class="done-burst">' +
        '<span class="speck" style="left:18%;top:8%"></span>' +
        '<span class="speck" style="left:72%;top:4%;background:#d7b39a"></span>' +
        '<span class="speck" style="left:46%;top:0;background:#b7c9a8"></span>' +
        '<span class="speck" style="left:30%;top:2%;background:#9fc3c0"></span>' +
        '<span class="speck" style="left:60%;top:10%;background:#e2c27a"></span>' +
        '<p class="emoji" aria-hidden="true">🎉</p>' +
        "</div>" +
        '<p class="done-title">Test je hotový!</p>' +
        '<p class="score-line">' +
        tFirst +
        " z " +
        tTotal +
        " napoprvé</p>" +
        '<p class="done-line">' +
        escapeHtml(
          tFirst === tTotal
            ? "Všetko napoprvé. Klobúk dole!"
            : g("Zvládla si to, všetko si nakoniec vedela.", "Zvládol si to, všetko si nakoniec vedel.", "Všetko je nakoniec hotové.")
        ) +
        "</p>" +
        (redoTestAvailable(card.sunday)
          ? '<div class="card-action"><button type="button" class="btn btn-replay" id="redo-test">Zopakuj test</button></div>'
          : "");
    } else if (card.type === "known") {
      html += knownListHtml();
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
    if (phrase && (card.type === "phrase" || card.type === "hear" || card.type === "test") && card.phraseId) {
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
    if (mic && micSkipped) mic.textContent = MIC_SKIP_LABEL;
    if (mic && !recognitionSupported()) showUnsupported();
    bindExtraButtons();

    nextBtn.hidden = !card || card.type === "who" || index >= cards.length - 1;
    if (card && card.type === "milestone") nextBtn.hidden = false;
    if (card && card.type === "done" && index < cards.length - 1) nextBtn.hidden = false;
    nextBtn.textContent = "Ďalej";
    nextBtn.classList.remove("btn-back");
    if (card && (card.type === "test-intro" || card.type === "test-offer")) {
      nextBtn.hidden = false;
      nextBtn.textContent = "Začať test";
    }
    if (card && card.type === "test") {
      var st = testStage();
      nextBtn.hidden = !(st === "ok" || st === "miss" || st === "heard-miss");
    }
    if (card && card.type === "test-score") nextBtn.hidden = false;
    if (card && card.type === "program-done") {
      nextBtn.hidden = false;
      nextBtn.textContent = "Pokračovať testom";
    }
    if (card && card.type === "practice-done") nextBtn.hidden = false;
    if (state.practiceTest && card && card.type === "test") {
      nextBtn.hidden = !(testStage() === "ok" || testStage() === "miss" || testStage() === "heard-miss");
    }
    if (card && card.type === "known") {
      nextBtn.hidden = false;
      nextBtn.textContent = "Späť";
      nextBtn.classList.add("btn-back");
    }
    renderProgress();
    renderKnownLink();
    refreshNotices();
    stage.scrollTop = 0;
    window.scrollTo(0, 0);
    fitLayout();
    probeCardAudio();
    tryAutoplay();
  }

  function testStage() {
    var holder = testHolder();
    return (holder && holder.cardStage) || "ask";
  }

  function setTestStage(stage, heardText) {
    var holder = testHolder();
    if (!holder) return;
    holder.cardStage = stage;
    if (heardText != null) state.activeTest.heardText = heardText;
    saveState();
  }

  // Voice result on a test card. Uses the same lenient matching as lessons.
  function testVoiceResult(matched, transcript) {
    var card = currentCard();
    if (!card || card.type !== "test") return false;
    if (testStage() !== "ask") return true;
    if (matched) {
      setTestStage("ok");
      revealCroatian(false);
    } else {
      setTestStage(
        "heard-miss",
        g("Počula som: ", "Počul som: ", "Počula som: ") + "„" + String(transcript || "").trim() + "“."
      );
    }
    renderCard();
    return true;
  }

  function bindExtraButtons() {
    var knew = document.getElementById("knew");
    var notknew = document.getElementById("notknew");
    var later = document.getElementById("later");
    var show = document.getElementById("show");
    var card = currentCard();
    if (knew) {
      knew.addEventListener("click", function () {
        if (state.practiceTest) {
          answerPractice(true);
          return;
        }
        setTestStage("answered-ok");
        answerTest(true);
      });
    }
    if (notknew) {
      notknew.addEventListener("click", function () {
        if (state.practiceTest) {
          answerPractice(false);
          return;
        }
        answerTest(false);
      });
    }
    if (later) {
      later.addEventListener("click", function () {
        state.testOfferLater = todayStamp();
        state.sessionKey = "";
        saveState();
        startSession();
        renderCard();
      });
    }
    if (show && card && card.type === "test") {
      show.addEventListener("click", function () {
        stopRecognition(true);
        resetMic();
        if (testStage() === "heard-miss") {
          setTestStage("miss");
        } else {
          setTestStage("revealed");
        }
        renderCard();
      });
    }
    markWideKnownRows();
    var restartBtn = document.getElementById("restart-program");
    if (restartBtn) {
      restartBtn.addEventListener("click", function () {
        restartProgram();
      });
    }
    var redoTest = document.getElementById("redo-test");
    if (redoTest) {
      redoTest.addEventListener("click", function () {
        var c = currentCard();
        var sunday = c && c.sunday && state.tests[c.sunday] ? c.sunday : (c && c.type === "done" && testPassedToday()) || lastPassedSunday();
        if (state.practiceTest) state.practiceTest = null;
        startTestPractice(sunday);
      });
    }
    var known = document.getElementById("known-link");
    if (known) {
      known.addEventListener("click", openKnown);
    }
    var plays = document.querySelectorAll(".known-play");
    var i;
    for (i = 0; i < plays.length; i++) {
      plays[i].addEventListener("click", function (event) {
        var id = event.currentTarget.getAttribute("data-id");
        var item = phraseById(id) || wordById(id);
        if (!item) return;
        stopPlayback();
        if (!audioFilesEnabled()) {
          speakCroatian(item.hr, RATE, true);
          return;
        }
        playClip(phraseAudioUrl(id, false), item.hr, RATE, true, null);
      });
    }
  }

  function learnedCount() {
    return logCounts().total;
  }

  function knownListHtml() {
    var list = learnedItems();
    var groups = {};
    var days = [];
    var html = '<p class="known-title">Čo už viem</p>';
    var i;
    var d;
    var rows;
    list.forEach(function (entry) {
      var key = String(entry.day);
      if (!groups[key]) {
        groups[key] = [];
        days.push(entry.day);
      }
      groups[key].push(entry);
    });
    days.sort(function (a, b) {
      return b - a;
    });
    if (!list.length) html += '<p class="known-empty">Tu uvidíš všetko, čo sa naučíš.</p>';
    for (d = 0; d < days.length; d++) {
      rows = groups[String(days[d])];
      rows.sort(function (a, b) {
        if (a.kind !== b.kind) return a.kind === "phrase" ? -1 : 1;
        return a.id < b.id ? -1 : 1;
      });
      html += '<h2 class="known-day">Deň ' + days[d] + "</h2>";
      for (i = 0; i < rows.length; i++) {
        html +=
          '<div class="known-row">' +
          '<span class="known-emoji' +
          (rows[i].kind === "word" ? " is-word" : "") +
          '" aria-hidden="true">' +
          escapeHtml(rows[i].item.emoji) +
          "</span>" +
          '<span class="known-hr" lang="hr">' +
          escapeHtml(rows[i].item.hr) +
          "</span>" +
          '<span class="known-sk" lang="sk">' +
          escapeHtml(rows[i].item.sk) +
          (rows[i].kind === "word" ? ' <span class="known-tag">slovo</span>' : "") +
          "</span>" +
          '<button type="button" class="known-play" data-id="' +
          escapeHtml(rows[i].id) +
          '" aria-label="Vypočuť">▶</button>' +
          "</div>";
      }
    }
    return html;
  }

  function wraps(el) {
    var lh;
    if (!el) return false;
    lh = parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.2;
    return el.getBoundingClientRect().height > lh * 1.6;
  }

  function markWideKnownRows() {
    var rows = document.querySelectorAll(".known-row");
    var i;
    var hr;
    var sk;
    for (i = 0; i < rows.length; i++) rows[i].classList.remove("is-wide");
    for (i = 0; i < rows.length; i++) {
      hr = rows[i].querySelector(".known-hr");
      sk = rows[i].querySelector(".known-sk");
      if (wraps(hr) || wraps(sk)) {
        rows[i].classList.add("is-wide");
      }
    }
  }

  function openKnown() {
    ensureMonthsForLog().then(function () {
      state.view = "known";
      saveState();
      renderCard();
    });
  }

  function closeKnown() {
    state.view = "";
    saveState();
    renderCard();
  }

  function renderKnownLink() {
    var link = document.getElementById("known-link");
    var card = currentCard();
    var n = learnedCount();
    var show;
    if (!link) return;
    // Always visible except inside a test (and on the list itself).
    show =
      !!card &&
      state.view !== "known" &&
      !state.practiceTest &&
      card.type !== "test" &&
      card.type !== "test-intro" &&
      card.type !== "test-offer" &&
      card.type !== "test-score" &&
      card.type !== "practice-done" &&
      card.type !== "known";
    link.hidden = !show;
    link.innerHTML =
      '<span class="known-link-icon" aria-hidden="true">📖</span>Čo už viem · ' + n;
    link.setAttribute("aria-label", "Čo už viem, " + n);
  }

  var sessionCardsBeforeKnown = null;

  function reportTest(test) {
    var record;
    if (!who || !endpoint()) return;
    record = {
      who: who,
      date: todayStamp(),
      type: "test",
      sunday: test.sunday,
      passed: true,
      first: test.firstCorrect,
      total: test.total,
      v: 1
    };
    queueRecord(record);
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
    if (!practiceTotalNow()) return;
    if (state.view === "known") return;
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
    queue[record.who + "|" + record.date + (record.type === "test" ? "|test|" + record.sunday : "")] = record;
    saveQueue(queue);
    flushQueue();
  }

  var EVENT_TIMEOUT_MS = 4000;

  // Fire-and-forget event upload: never awaited by the UI, errors swallowed,
  // and aborted after a short timeout so a slow, 429 or 5xx reply never matters.
  function sendEvent(url, body) {
    var controller = null;
    var timer = null;
    var options = {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: body,
      keepalive: true
    };
    try {
      if (typeof AbortController === "function") {
        controller = new AbortController();
        options.signal = controller.signal;
        timer = setTimeout(function () {
          try {
            controller.abort();
          } catch (e) {}
        }, EVENT_TIMEOUT_MS);
      }
    } catch (e) {}
    function clear() {
      if (timer) clearTimeout(timer);
      timer = null;
    }
    try {
      return fetch(url, options).then(
        function (response) {
          clear();
          return response;
        },
        function () {
          clear();
          return null;
        }
      );
    } catch (e) {
      clear();
      return Promise.resolve(null);
    }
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
      sendEvent(base + "/e", snapshot)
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
    if (state.view === "known") {
      closeKnown();
      return;
    }
    if (state.practiceTest) {
      if (card && card.type === "practice-done") {
        endTestPractice();
        return;
      }
      var pst = testStage();
      if (pst === "ok") answerPractice(true);
      else if (pst === "miss" || pst === "heard-miss") answerPractice(false);
      return;
    }
    if (!card || card.type === "who") return;
    if (card.type === "program-done") {
      startYearPracticeTest();
      return;
    }
    if (card.type === "test-intro" || card.type === "test-offer") {
      var targetSunday = card.sunday;
      var maxTestMonth = monthForDay(Math.max(currentDay(), state.lessonsDoneThrough || 1, programDayOn(targetSunday)));
      ensureMonthsUpTo(maxTestMonth).then(function () {
        if (card.type === "test-offer" || !state.activeTest) {
          state.pendingSunday = targetSunday;
          showTest(makeTest(targetSunday, false));
        }
        startTestRun();
      });
      return;
    }
    if (card.type === "test") {
      var st = testStage();
      if (st === "ok") answerTest(true);
      else if (st === "miss" || st === "heard-miss") answerTest(false);
      return;
    }
    if (card.type === "test-score") {
      leaveTestScore();
      return;
    }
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
      if (cards[index] && cards[index].type === "done") {
        if (state.replaying) state.sessionComplete = true;
        else finishDay();
      } else if (!state.replaying) reportActivity(false);
      saveState();
      renderCard();
    }
  }

  function goTo(nextIndex) {
    var here = currentCard();
    if (state.view === "known") return;
    if (state.practiceTest) return;
    if (here && (here.type === "test" || here.type === "test-intro" || here.type === "test-offer" || here.type === "test-score")) return;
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

  function absorbMonth(data) {
    var i;
    var monthNumber;
    if (!data) return;
    monthNumber = data.month || 1;
    if (loadedMonths[monthNumber]) return;
    loadedMonths[monthNumber] = true;
    if (data.situations) {
      Object.keys(data.situations).forEach(function (key) {
        situations[monthNumber + ":" + key] = data.situations[key];
        if (!situations[key]) situations[key] = data.situations[key];
      });
    }
    if (data.method && data.method.review_days && data.method.review_days.length) {
      REVIEW_DAYS = data.method.review_days;
    }
    if (data.method && data.method.word_review_days && data.method.word_review_days.length) {
      WORD_REVIEW_DAYS = data.method.word_review_days;
    }
    if (data.method && data.method.max_cards_per_day) {
      MAX_CARDS = data.method.max_cards_per_day;
    }
    var list = data.phrases || [];
    for (i = 0; i < list.length; i++) {
      if (phraseById(list[i].id)) continue;
      phrases.push({
        id: list[i].id,
        month: monthNumber,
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
    var wordList = data.words || [];
    for (i = 0; i < wordList.length; i++) {
      if (wordById(wordList[i].id)) continue;
      words.push({
        id: wordList[i].id,
        month: monthNumber,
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

  function ensureMonth(n) {
    if (!n || n < 1 || n > TOTAL_MONTHS) return Promise.resolve(false);
    if (loadedMonths[n]) return Promise.resolve(true);
    if (loadingMonths[n]) return loadingMonths[n];
    loadingMonths[n] = fetch(monthFile(n), { cache: "no-cache" })
      .then(function (response) {
        if (!response.ok) return false;
        return response.json().then(function (data) {
          absorbMonth(data);
          return true;
        });
      })
      .catch(function () {
        return false;
      })
      .then(function (ok) {
        delete loadingMonths[n];
        return ok;
      });
    return loadingMonths[n];
  }

  function ensureMonths(nums) {
    var unique = [];
    var seen = {};
    var i;
    for (i = 0; i < nums.length; i++) {
      var m = nums[i];
      if (m >= 1 && m <= TOTAL_MONTHS && !seen[m]) {
        seen[m] = true;
        unique.push(m);
      }
    }
    return Promise.all(unique.map(ensureMonth)).then(function (results) {
      return results.some(Boolean);
    });
  }

  function ensureMonthsUpTo(maxMonth) {
    var list = [];
    var m;
    var cap = Math.min(TOTAL_MONTHS, Math.max(1, maxMonth || 1));
    for (m = 1; m <= cap; m++) list.push(m);
    return ensureMonths(list);
  }

  function ensureMonthsForLog() {
    var list = [];
    var key;
    if (state && state.lessonLog) {
      for (key in state.lessonLog) {
        if (!Object.prototype.hasOwnProperty.call(state.lessonLog, key)) continue;
        list.push(monthForDay(state.lessonLog[key].day || 1));
      }
    }
    if (!list.length) list.push(monthForDay(currentDay()));
    return ensureMonths(list);
  }

  function initialMonthsNeeded() {
    var day = currentDay();
    var mNow = monthForDay(day);
    var need = [mNow];
    var mAhead = monthForDay(Math.min(MAX_DAY, day + 3));
    if (mAhead !== mNow) need.push(mAhead);
    var needsAllUpTo =
      forceTest() ||
      !!state.activeTest ||
      state.view === "known" ||
      (!debugDay() && pendingTests().length > 0);
    if (needsAllUpTo) {
      var cap = monthForDay(Math.max(day, state.lessonsDoneThrough || 1));
      for (var m = 1; m <= cap; m++) need.push(m);
    }
    return need;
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
    var previewMile = debugMilestone();
    if (previewMile) {
      cards = [{ type: "milestone", days: previewMile }];
      index = 0;
      renderCard();
      return;
    }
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
    ensureMonths(initialMonthsNeeded()).then(function (ok) {
      if (!ok && !phrases.length && !words.length) {
        showLoadError("Obsah sa nepodarilo načítať. Skús to znova, keď budeš online.");
        return;
      }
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
        // A home-screen app on iOS is often resumed, not reloaded,
        // so also check for a new version whenever it comes back.
        document.addEventListener("visibilitychange", function () {
          if (!document.hidden) registration.update().catch(function () {});
        });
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
