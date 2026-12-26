(function () {
  "use strict";

  var MAX_DAY = 3;
  var DAYS_PER_MONTH = 30;
  var MAX_CARDS = 8;
  var REVIEW_DAYS = [1, 3, 7, 14, 30];
  var STORE_KEY = "hrvatski-v1";
  var RATE = 0.86;
  var SLOW_RATE = 0.58;
  var LISTEN_TIMEOUT_MS = 10000;

  var stage = document.getElementById("stage");
  var nextBtn = document.getElementById("next");
  var progressEl = document.getElementById("progress");
  var progressLabel = document.getElementById("progress-label");
  var dotsEl = document.getElementById("dots");

  var SpeechRecognitionCtor =
    window.SpeechRecognition || window.webkitSpeechRecognition || null;

  var phrases = [];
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
  var touchX = null;
  var autoplayPending = false;
  var speakToken = 0;
  var lastRate = RATE;
  var revealed = false;
  var loadError = "";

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
      phrases: {}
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
    if (!parsed.results) parsed.results = {};
    if (!parsed.sessionCards) parsed.sessionCards = [];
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
      .replace(/đ/g, "d")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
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

  function isCloseEnough(heard, target) {
    var h = fold(heard);
    var t = fold(target);
    if (!h) return false;
    if (h === t) return true;
    if (h.indexOf(t) !== -1) return true;
    var maxDist = t.length <= 10 ? 2 : 3;
    return levenshtein(h, t) <= maxDist;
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

  function phraseNotice() {
    if (!synthesisSupported()) {
      return "Prehrávanie hlasu na tomto zariadení nie je dostupné. Vetu si môžete prečítať.";
    }
    if (voicesReady && !croatianVoice) {
      return "Chorvátsky hlas tu nie je. Vetu si môžete prečítať.";
    }
    return "";
  }

  function sayNotice() {
    if (!recognitionSupported()) {
      return "Rozpoznávanie reči na tomto zariadení nie je dostupné. Vetu si môžete zopakovať nahlas aj bez kontroly.";
    }
    return "";
  }

  function currentCard() {
    return cards[index] || null;
  }

  function currentPhrase() {
    var card = currentCard();
    if (!card || !card.phraseId) return null;
    return phraseById(card.phraseId);
  }

  function refreshNotices() {
    var card = currentCard();
    if (listening || !card) return;
    if (card.type === "phrase" || card.type === "hear") showNotice(phraseNotice());
    else if (card.type === "say") showNotice(sayNotice());
    else showNotice("");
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

  function speakCroatian(text, rate, fromGesture) {
    var utterance;
    var token;
    var started = false;
    if (!synthesisSupported()) {
      refreshNotices();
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
    token = ++speakToken;
    utterance.onstart = function () {
      started = true;
      autoplayPending = false;
    };
    utterance.onerror = function (event) {
      var code = event && event.error;
      if (token !== speakToken) return;
      if (code === "interrupted" || code === "canceled") return;
      if (!fromGesture) autoplayPending = true;
    };
    window.speechSynthesis.speak(utterance);
    if (!fromGesture) {
      setTimeout(function () {
        if (token !== speakToken || started) return;
        autoplayPending = true;
      }, 500);
    }
  }

  function playPhrase(rate, fromGesture) {
    var phrase = currentPhrase();
    var card = currentCard();
    if (!phrase || !card) return;
    if (card.type !== "phrase" && card.type !== "say" && card.type !== "hear") return;
    speakCroatian(phrase.hr, rate, fromGesture);
  }

  function tryAutoplay() {
    var card = currentCard();
    if (!card || card.type !== "phrase") return;
    autoplayPending = false;
    playPhrase(RATE, false);
  }

  function playPendingAutoplay(event) {
    var target = event.target;
    var card = currentCard();
    if (!autoplayPending || !card || card.type !== "phrase") return;
    if (
      target &&
      target.closest &&
      target.closest("#play, #slow, #next, #mic, #show, #replay")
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

  function micButton() {
    return document.getElementById("mic");
  }

  function resetMic() {
    var mic = micButton();
    holding = false;
    listening = false;
    if (!mic) return;
    mic.classList.remove("is-holding");
    mic.textContent = "Podržte a hovorte";
    fitLayout();
  }

  function stopRecognition(abort) {
    clearListenTimer();
    if (!recognition) return;
    try {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      if (abort) recognition.abort();
      else recognition.stop();
    } catch (e) {}
    recognition = null;
  }

  function explainRecognitionFailure(code) {
    if (code === "not-allowed" || code === "service-not-allowed") {
      if (isStandalone()) {
        return "Rozpoznávanie reči v aplikácii na ploche na tomto zariadení nefunguje. Otvorte stránku v Safari, alebo vetu len zopakujte nahlas.";
      }
      return "Mikrofón alebo rozpoznávanie reči nie je povolené. Povoľte mikrofón a skúste to znova.";
    }
    if (code === "language-not-supported") {
      return "Rozpoznávanie chorvátčiny na tomto zariadení nie je dostupné. Vetu si môžete zopakovať nahlas aj bez kontroly.";
    }
    if (code === "no-speech" || code === "aborted") {
      return "Nič som nepočul. Podržte tlačidlo a povedzte vetu ešte raz.";
    }
    if (code === "network") {
      return "Rozpoznávanie reči potrebuje pripojenie na internet. Skúste to znova, keď budete online.";
    }
    if (code === "timeout") {
      return "Rozpoznávanie reči neodpovedalo. Skúste to znova, alebo vetu len zopakujte nahlas.";
    }
    return "Rozpoznávanie reči sa nepodarilo. Skúste to znova.";
  }

  function hideFeedback() {
    var feedback = document.getElementById("feedback");
    var ok = document.getElementById("feedback-ok");
    if (feedback) feedback.hidden = true;
    if (ok) ok.hidden = true;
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

  function finishWithTranscript(transcript) {
    var phrase = currentPhrase();
    var matched = phraseMatches(transcript, phrase);
    gotResult = true;
    stopRecognition(true);
    resetMic();
    var feedback = document.getElementById("feedback");
    var ok = document.getElementById("feedback-ok");
    if (phrase) {
      rememberResult(phrase.id, { recognitionRan: true, matched: matched });
    }
    if (!feedback) return;
    feedback.hidden = false;
    showRevealButton();
    if (matched) {
      ok.hidden = false;
      showNotice("");
    } else {
      ok.hidden = true;
      showNotice("Skúste to ešte raz, alebo si vetu ukážte.");
    }
    fitLayout();
  }

  function finishWithError(code) {
    var phrase = currentPhrase();
    stopRecognition(true);
    resetMic();
    hideFeedback();
    if (phrase && code !== "no-speech" && code !== "aborted") {
      rememberResult(phrase.id, { recognitionRan: true, matched: false });
    }
    showRevealButton();
    showNotice(explainRecognitionFailure(code));
  }

  function showRevealButton() {
    var show = document.getElementById("show");
    if (show) show.hidden = false;
  }

  function revealCroatian() {
    var phrase = currentPhrase();
    var line = document.getElementById("reveal");
    revealed = true;
    if (line && phrase) {
      line.hidden = false;
      line.textContent = phrase.hr;
    }
    playPhrase(RATE, true);
    fitLayout();
  }

  function startListening() {
    var phrase = currentPhrase();
    var mic = micButton();
    if (!recognitionSupported()) {
      refreshNotices();
      return;
    }
    if (listening || !mic || !phrase) return;

    hideFeedback();
    showNotice("");
    gotResult = false;

    if (synthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
    }

    recognition = new SpeechRecognitionCtor();
    recognition.lang = "hr-HR";
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.maxAlternatives = 3;

    listening = true;
    mic.classList.add("is-holding");
    mic.textContent = "Počúvam…";
    fitLayout();

    recognition.onresult = function (event) {
      var best = "";
      var i;
      var j;
      var results = event.results || [];
      for (i = 0; i < results.length; i++) {
        for (j = 0; j < results[i].length; j++) {
          var piece = results[i][j] && results[i][j].transcript;
          if (!piece) continue;
          if (!best) best = piece;
          if (phraseMatches(piece, phrase)) {
            finishWithTranscript(piece);
            return;
          }
        }
      }
      finishWithTranscript(best);
    };

    recognition.onerror = function (event) {
      var code = (event && event.error) || "chyba";
      if (code === "aborted" && !listening) return;
      finishWithError(code);
    };

    recognition.onend = function () {
      if (!listening) return;
      if (!gotResult) finishWithError("no-speech");
      else {
        stopRecognition(true);
        resetMic();
      }
    };

    listenTimer = setTimeout(function () {
      if (!listening) return;
      finishWithError("timeout");
    }, LISTEN_TIMEOUT_MS);

    try {
      recognition.start();
    } catch (e) {
      finishWithError("start-failed");
    }
  }

  function releaseHold() {
    if (!holding) return;
    holding = false;
    if (listening && recognition) {
      try {
        recognition.stop();
      } catch (e) {}
    }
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
    mic.addEventListener("contextmenu", function (event) {
      event.preventDefault();
    });
  }

  function newCardsFor(phrase) {
    if (phrase.hear === true) {
      return [{ type: "hear", phraseId: phrase.id, review: false }];
    }
    return [
      { type: "phrase", phraseId: phrase.id, review: false },
      { type: "say", phraseId: phrase.id, review: false }
    ];
  }

  function reviewCardsFor(phrase) {
    if (phrase.hear === true) {
      return [{ type: "hear", phraseId: phrase.id, review: true }];
    }
    return [{ type: "say", phraseId: phrase.id, review: true }];
  }

  function buildPracticeCards(day) {
    var fresh = [];
    var due = [];
    var built = [];
    var i;
    var group;

    for (i = 0; i < phrases.length; i++) {
      var phrase = phrases[i];
      var record = state.phrases[phrase.id];
      if (
        phrase.globalDay <= MAX_DAY &&
        phrase.globalDay <= day &&
        !record
      ) {
        fresh.push(phrase);
      } else if (
        record &&
        record.introduced < day &&
        record.due <= day
      ) {
        due.push(phrase);
      }
    }

    fresh.sort(function (a, b) {
      return a.globalDay - b.globalDay;
    });
    due.sort(function (a, b) {
      var left = state.phrases[a.id];
      var right = state.phrases[b.id];
      if (left.due !== right.due) return left.due - right.due;
      return left.introduced - right.introduced;
    });

    function take(list, maker) {
      while (list.length) {
        group = maker(list[0]);
        if (built.length + group.length > MAX_CARDS) break;
        built = built.concat(group);
        list.shift();
      }
    }

    take(fresh, newCardsFor);
    take(due, reviewCardsFor);
    return built;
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
      if (!card.phraseId || seen[card.phraseId]) continue;
      if (card.type !== "say" && card.type !== "hear") continue;
      seen[card.phraseId] = true;
      markPhrase(card.phraseId, day, state.results[card.phraseId] || {});
    }
    state.scheduleApplied = true;
    saveState();
  }

  function markPhrase(id, day, result) {
    var record = state.phrases[id];
    var missed = result.recognitionRan && !result.matched;
    var nextStep;
    if (!record) {
      state.phrases[id] = {
        introduced: day,
        step: 0,
        due: missed ? day + 1 : day + 1
      };
      if (missed) state.phrases[id].step = 0;
      return;
    }
    if (missed) {
      record.step = 0;
      record.due = day + 1;
      return;
    }
    nextStep = Math.min((record.step || 0) + 1, REVIEW_DAYS.length - 1);
    record.step = nextStep;
    record.due = day + REVIEW_DAYS[nextStep];
  }

  function startSession() {
    var day = currentDay();
    var key = sessionKeyFor(day);
    if (state.sessionKey === key && state.sessionCards.length) {
      cards = state.sessionCards;
      index = Math.min(state.sessionIndex || 0, cards.length - 1);
      if (state.sessionComplete) index = cards.length - 1;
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
      if (
        state.sessionCards[i].type === "phrase" ||
        state.sessionCards[i].type === "say" ||
        state.sessionCards[i].type === "hear"
      ) {
        practice.push(state.sessionCards[i]);
      }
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

  function renderProgress() {
    var practice = [];
    var i;
    var current = 0;
    var card = currentCard();
    for (i = 0; i < cards.length; i++) {
      if (
        cards[i].type === "phrase" ||
        cards[i].type === "say" ||
        cards[i].type === "hear"
      ) {
        practice.push(i);
      }
    }
    if (!card || card.type === "welcome" || card.type === "install" || !practice.length) {
      progressEl.hidden = false;
      progressLabel.textContent = "Hrvatski";
      dotsEl.textContent = "";
      return;
    }
    progressEl.hidden = false;
    if (card.type === "done") {
      progressLabel.textContent = practice.length + " z " + practice.length;
      current = practice.length - 1;
    } else {
      for (i = 0; i < practice.length; i++) {
        if (practice[i] === index) current = i;
      }
      progressLabel.textContent = current + 1 + " z " + practice.length;
    }
    dotsEl.textContent = "";
    for (i = 0; i < practice.length; i++) {
      var dot = document.createElement("span");
      dot.className = "dot" + (i === current ? " is-on" : "");
      dotsEl.appendChild(dot);
    }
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

  function fitLayout() {
    fitElement(progressLabel, 20);
    fitElement(document.querySelector(".hear-label"), 20);
    fitElement(document.querySelector(".review-label"), 20);
    fitElement(document.querySelector(".situation"), 24);
    fitElement(document.querySelector(".croatian"), 34);
    fitElement(document.querySelector(".slovak"), 24);
    fitElement(document.querySelector(".slovak-main"), 34);
    fitElement(document.querySelector(".done-title"), 34);
    fitElement(document.querySelector(".welcome-title"), 34);
    fitElement(document.querySelector(".welcome-text"), 24);
    fitElement(document.querySelector(".install-title"), 34);
    fitElement(document.querySelector(".install-text"), 24);
    var steps = document.querySelectorAll(".install-step");
    var s;
    for (s = 0; s < steps.length; s++) fitElement(steps[s], 24);
    fitElement(document.querySelector(".feedback-ok"), 24);
    fitElement(document.getElementById("notice"), 20);
    fitElement(document.getElementById("play"), 20);
    fitElement(document.getElementById("slow"), 20);
    fitElement(document.getElementById("mic"), 20);
    fitElement(document.getElementById("show"), 20);
    fitElement(document.getElementById("replay"), 20);
    fitElement(document.getElementById("reveal"), 34);
    fitElement(nextBtn, 20);
  }

  function escapeHtml(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderCard() {
    var card = currentCard();
    var phrase = currentPhrase();
    var html = '<section class="card"><div class="card-body">';
    stopRecognition(true);
    resetMic();
    autoplayPending = false;
    revealed = false;

    if (synthesisSupported()) {
      try {
        window.speechSynthesis.cancel();
      } catch (e) {}
    }

    if (!card) {
      html += '<p class="welcome-text">Obsah sa nepodarilo načítať.</p>';
    } else if (card.type === "welcome") {
      html +=
        '<p class="emoji" aria-hidden="true">👋</p>' +
        '<p class="welcome-title">Vitajte</p>' +
        '<p class="welcome-text">Každý deň pár viet po chorvátsky. Najprv si ich vypočujete, potom ich skúsite povedať.</p>';
    } else if (card.type === "install") {
      html +=
        '<p class="emoji" aria-hidden="true">📱</p>' +
        '<p class="install-title">Na plochu</p>' +
        '<ol class="install-steps">' +
        '<li class="install-step">1. Otvorte Safari.</li>' +
        '<li class="install-step">2. Ťuknite na <svg class="share-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 15V4"/><path d="M8 8l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg> Zdieľať.</li>' +
        '<li class="install-step">3. Ťuknite na Pridať na plochu.</li>' +
        "</ol>";
    } else if (card.type === "phrase" && phrase) {
      html +=
        '<p class="situation">' +
        escapeHtml(situationLabel(phrase)) +
        "</p>" +
        '<p class="emoji" aria-hidden="true">' +
        escapeHtml(phrase.emoji) +
        "</p>" +
        '<p class="croatian" lang="hr">' +
        escapeHtml(phrase.hr) +
        "</p>" +
        '<p class="slovak" lang="sk">' +
        escapeHtml(phrase.sk) +
        "</p>" +
        '<div class="card-actions">' +
        '<button type="button" class="btn btn-play" id="play">Vypočuť</button>' +
        '<button type="button" class="btn btn-slow" id="slow" aria-label="Pomaly">🐢</button>' +
        "</div>" +
        '<p class="notice" id="notice" hidden></p>';
    } else if (card.type === "hear" && phrase) {
      html +=
        (card.review ? '<p class="review-label">Zopakovanie</p>' : "") +
        '<p class="hear-label">Toto budete počuť</p>' +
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
    } else if (card.type === "say" && phrase) {
      html +=
        (card.review ? '<p class="review-label">Zopakovanie</p>' : "") +
        '<p class="emoji" aria-hidden="true">' +
        escapeHtml(phrase.emoji) +
        "</p>" +
        '<p class="slovak-main" lang="sk">' +
        escapeHtml(phrase.sk) +
        "</p>" +
        '<div class="card-action"><button type="button" class="btn btn-mic" id="mic">Podržte a hovorte</button></div>' +
        '<section class="feedback" id="feedback" hidden aria-live="polite">' +
        '<p class="feedback-ok" id="feedback-ok" hidden><span class="check" aria-hidden="true">✓</span>Výborne</p>' +
        "</section>" +
        '<p class="croatian" id="reveal" lang="hr" hidden></p>' +
        '<div class="card-action"><button type="button" class="btn btn-show" id="show">Ukázať</button></div>' +
        '<p class="notice" id="notice" hidden></p>';
    } else if (card.type === "done") {
      html +=
        '<p class="emoji" aria-hidden="true">🌿</p>' +
        '<p class="done-title">Hotovo na dnes</p>' +
        '<div class="card-action"><button type="button" class="btn btn-replay" id="replay">Zopakovať dnešok</button></div>';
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
    if (phrase && (card.type === "phrase" || card.type === "hear" || card.type === "say")) {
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
    var mic = micButton();
    if (mic) bindMic(mic);

    nextBtn.hidden = !card || card.type === "done" || index >= cards.length - 1;
    renderProgress();
    refreshNotices();
    stage.scrollTop = 0;
    window.scrollTo(0, 0);
    fitLayout();
    tryAutoplay();
  }

  function goNext() {
    var card = currentCard();
    if (!card || card.type === "done") return;
    if (card.type === "welcome") state.welcomeDone = true;
    if (card.type === "install") state.installSeen = true;
    if (index < cards.length - 1) {
      index += 1;
      state.sessionIndex = index;
      if (cards[index] && cards[index].type === "done") {
        state.sessionComplete = true;
        applySchedule(state.sessionDay);
      }
      saveState();
      renderCard();
    }
  }

  function goTo(nextIndex) {
    if (nextIndex < 0 || nextIndex >= cards.length) return;
    index = nextIndex;
    state.sessionIndex = index;
    saveState();
    renderCard();
  }

  nextBtn.addEventListener("click", function () {
    goNext();
  });

  document.addEventListener("pointerdown", playPendingAutoplay, true);

  document.addEventListener(
    "touchstart",
    function (event) {
      if (!event.changedTouches || !event.changedTouches.length) return;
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
    situations = {};
    for (m = 0; m < months.length; m++) {
      monthNumber = months[m].month || m + 1;
      if (months[m].situations) {
        Object.keys(months[m].situations).forEach(function (key) {
          situations[key] = months[m].situations[key];
        });
      }
      if (months[m].method && months[m].method.review_days) {
        REVIEW_DAYS = months[m].method.review_days;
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
    }
  }

  function showLoadError(message) {
    loadError = message;
    cards = [{ type: "error" }];
    index = 0;
    nextBtn.hidden = true;
    renderCard();
  }

  function boot() {
    state = loadState();
    if (!state.firstOpen) state.firstOpen = todayStamp();
    if (isStandalone()) state.installSeen = true;
    saveState();
    loadMonths().then(function (months) {
      if (!months.length) {
        showLoadError("Obsah sa nepodarilo načítať. Skúste to znova, keď budete online.");
        return;
      }
      absorbMonths(months);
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
    });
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

  if (/[?&]text=ax5(?:&|$)/.test(location.search)) {
    document.documentElement.style.fontSize = "53pt";
  }

  window.addEventListener("resize", fitLayout);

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
    fold: fold,
    phraseMatches: phraseMatches,
    lastRate: function () {
      return lastRate;
    }
  };

  boot();
})();
