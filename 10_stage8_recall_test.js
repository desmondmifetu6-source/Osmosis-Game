// =====================================================================
// FILE: 10_stage7_recall_test.js (The Final Recall Test)
// =====================================================================
// Welcome to the final battle! This is like standing before a great king who 
// wants you to interpret his dreams.
// For every word you've collected, we show it to you along with its meaning 
// for just 5 short seconds. Then, poof! It vanishes! 
// You have to type back the exact word and meaning entirely from memory. 
// Get it right, and the king rewards you. Get it wrong, and you lose points!

const Stage7Controller = {
  state: {
    gameData: null,
    domCache: {},
    sequence: [],
    idx: -1,
    phase: 'intro',
    stageStartScore: 0,
    isFinishing: false,
    flashTimer: null,
    flashCapTimer: null,
    flashToken: 0,
    currentWord: '',
    currentMeaning: '',
    hiddenNote: 'Now type the word and meaning you saw.',
    helpDeskUsesLeft: 2,
    helpUnlockedIdx: null
  },

  CONFIG: {
    FLASH_MS: 5000,
    MAX_HELP_DESK_USES: 2,
    HELP_STORAGE_KEY: 'osmosis_stage8_state'
  },

  init() {
    if (typeof initModal === 'function') initModal();
    sharedState.startTimer();
    this.state.gameData = sharedState.load();
    sharedState.updateTimerUI('timer-display');

    if (!this.state.gameData.selectedWords || this.state.gameData.selectedWords.length === 0) {
      if (typeof window.navigateWithTransition === 'function') navigateWithTransition('index.html');
      else window.location.href = 'index.html';
      return;
    }

    this.state.stageStartScore = this.state.gameData.score || 0;
    this.state.sequence = [...(this.state.gameData.selectedWords || [])].sort(() => Math.random() - 0.5);
    this.loadHelpDeskState();

    this.cacheDOM();
    this.renderInitialUI();
    this.attachListeners();
    this.updateHelpDeskUI();
    this.advanceToNextCard(); // Auto-start — no need for a "Continue" click
  },

  cacheDOM() {
    this.state.domCache = {
      scoreEl: document.getElementById('current-score'),
      progressEl: document.getElementById('nd-progress'),
      memoryBoxEl: document.getElementById('nd-memory-box'),
      inputWrapEl: document.getElementById('nd-input-wrap'),
      wordInput: document.getElementById('nd-word-input'),
      meaningInput: document.getElementById('nd-meaning-input'),
      feedbackEl: document.getElementById('nd-feedback'),
      revealEl: document.getElementById('nd-reveal'),
      revealWordEl: document.getElementById('nd-reveal-word'),
      revealMeaningEl: document.getElementById('nd-reveal-meaning'),
      mainBtn: document.getElementById('nd-main-btn'),
      audioBtn: document.getElementById('nd-audio-btn'),
      revealAudioBtn: document.getElementById('nd-reveal-audio-btn'),
      readyPromptEl: document.getElementById('nd-ready-prompt'),
      relistenBtn: document.getElementById('nd-relisten-btn'),
      proceedBtn: document.getElementById('nd-proceed-btn'),
      helpDeskBtn: document.getElementById('nd-help-desk-btn'),
      helpDeskLabel: document.getElementById('nd-help-desk-label'),
      helpCountEl: document.getElementById('nd-help-count'),
      helpOverlay: document.getElementById('s8-help-overlay'),
      helpCloseBtn: document.getElementById('s8-help-close-btn'),
      helpResumeBtn: document.getElementById('s8-help-resume-btn'),
      helpSubEl: document.getElementById('s8-help-sub'),
      helpFullWordEl: document.getElementById('s8-help-full-word'),
      helpFullMeaningEl: document.getElementById('s8-help-full-meaning'),
      helpUsesTextEl: document.getElementById('s8-help-uses-text'),
      helpSpeakBtn: document.getElementById('s8-help-speak-btn')
    };
  },

  renderInitialUI() {
    if (this.state.domCache.scoreEl) {
      this.state.domCache.scoreEl.textContent = this.state.gameData.score || 0;
    }
  },

  attachListeners() {
    const { domCache } = this.state;

    if (domCache.mainBtn) {
      domCache.mainBtn.addEventListener('click', () => this.handleMainAction());
    }

    if (domCache.audioBtn) {
      domCache.audioBtn.addEventListener('click', () => {
        if (this.state.phase === 'flash' || this.state.phase === 'ready') {
          this.playCurrentCardRead({ force: true, waitMinMs: false });
          return;
        }
        const { sequence, idx } = this.state;
        const word = sequence && sequence[idx];
        const meaning = word ? this.getWordMeaning(word) : '';
        this.speakCardContent(word, meaning, { force: true });
      });
    }

    if (domCache.relistenBtn) {
      domCache.relistenBtn.addEventListener('click', () => {
        if (this.state.phase === 'flash' || this.state.phase === 'ready') {
          this.playCurrentCardRead({ force: true, waitMinMs: false });
        }
      });
    }

    if (domCache.proceedBtn) {
      domCache.proceedBtn.addEventListener('click', () => {
        if (this.state.phase === 'flash' || this.state.phase === 'ready') {
          this.revealRecallInputs();
        }
      });
    }

    if (domCache.revealAudioBtn) {
      domCache.revealAudioBtn.addEventListener('click', () => {
        const { sequence, idx } = this.state;
        const word = sequence && sequence[idx];
        const meaning = word ? this.getWordMeaning(word) : '';
        this.speakCardContent(word, meaning, { force: true });
      });
    }

    if (domCache.helpDeskBtn) {
      domCache.helpDeskBtn.addEventListener('click', () => this.openHelpDesk());
    }
    if (domCache.helpCloseBtn) {
      domCache.helpCloseBtn.addEventListener('click', () => this.closeHelpDesk());
    }
    if (domCache.helpResumeBtn) {
      domCache.helpResumeBtn.addEventListener('click', () => this.closeHelpDesk());
    }
    if (domCache.helpOverlay) {
      domCache.helpOverlay.addEventListener('click', (e) => {
        if (e.target === domCache.helpOverlay) this.closeHelpDesk();
      });
    }
    if (domCache.helpSpeakBtn) {
      domCache.helpSpeakBtn.addEventListener('click', () => this.speakHelpDeskWord());
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && domCache.helpOverlay && domCache.helpOverlay.classList.contains('open')) {
        this.closeHelpDesk();
      }
    });
  },

  escapeHTML(str) {
    return String(str || '').replace(/[&<>'"]/g, tag => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[tag] || tag));
  },

  extractKeywords(text) {
    // This is a special word-filter. It throws away small, boring words 
    // like "the" or "and", and keeps only the big, juicy words (keywords) 
    // so we can see if you *actually* understood the meaning!
    const stopwords = ['the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'of', 'as', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'this', 'that', 'which', 'who', 'whom', 'whose', 'some', 'any', 'such', 'into'];
    const words = String(text || '').toLowerCase().replace(/[^\w\s]/g, '').split(/\s+/);
    return [...new Set(words.filter(w => w.length > 2 && !stopwords.includes(w)))];
  },

  gradeAttempt(userWord, userMeaning, trueWord, trueMeaning) {
    // Here we grade your answer like a strict but fair teacher.
    // It checks if you spelled your word perfectly, and counts how many 
    // "juicy" keywords you got right in the meaning.
    const cleanUserWord = String(userWord || '').trim().toLowerCase();
    const cleanTrueWord = String(trueWord || '').trim().toLowerCase();

    // Partial word matching: if user types part of the word or vice versa
    const wOk = cleanUserWord === cleanTrueWord ||
      (cleanUserWord.length > 2 && cleanTrueWord.includes(cleanUserWord)) ||
      (cleanTrueWord.length > 2 && cleanUserWord.includes(cleanTrueWord));

    const trueK = this.extractKeywords(trueMeaning);
    const userK = this.extractKeywords(userMeaning);
    let mRatio = 0;

    if (trueK.length > 0) {
      // Relaxed keyword matching: partial match allowed
      const hit = trueK.filter(k => userK.some(uk => uk.includes(k) || k.includes(uk))).length;
      // Boost the ratio to make it easier
      mRatio = Math.min(1.0, (hit / trueK.length) * 1.5);
    } else if (String(userMeaning || '').trim().length > 10) {
      mRatio = 0.5; // Easier fallback
    }

    let pts = 0;
    if (wOk) pts += 10;
    pts += Math.round(mRatio * 10);
    pts = Math.max(0, pts); // Safety guard — score can never decrease here

    return { wOk, mRatio, pts };
  },

  setProgress() {
    const { domCache, sequence, idx } = this.state;
    if (!domCache.progressEl) return;

    if (idx < 0) {
      domCache.progressEl.textContent = `0 / ${sequence.length}`;
    } else {
      domCache.progressEl.textContent = `${idx + 1} / ${sequence.length}`;
    }
  },

  clearFlashTimer() {
    this.state.flashToken++;
    if (this.state.flashTimer) {
      clearTimeout(this.state.flashTimer);
      this.state.flashTimer = null;
    }
    if (this.state.flashCapTimer) {
      clearTimeout(this.state.flashCapTimer);
      this.state.flashCapTimer = null;
    }
  },

  hideReadyPrompt() {
    if (this.state.domCache.readyPromptEl) {
      this.state.domCache.readyPromptEl.classList.remove('open');
    }
  },

  showReadyPrompt() {
    const { domCache, phase } = this.state;
    if (phase !== 'flash' && phase !== 'ready') return;
    this.clearFlashTimer();
    this.state.phase = 'ready';
    if (domCache.readyPromptEl) {
      domCache.readyPromptEl.classList.add('open');
    }
    if (domCache.audioBtn) {
      domCache.audioBtn.style.display = 'inline-flex';
      domCache.audioBtn.textContent = '🔊 Re-listen';
    }
    if (domCache.mainBtn) {
      domCache.mainBtn.style.display = 'none';
      domCache.mainBtn.disabled = false;
      domCache.mainBtn.textContent = 'Proceed to Test →';
    }
    this.updateHelpDeskUI();
  },

  revealRecallInputs() {
    const { domCache, idx, sequence, phase } = this.state;
    if (phase !== 'flash' && phase !== 'ready') return;
    this.clearFlashTimer();
    this.hideReadyPrompt();
    if (typeof VoiceManager !== 'undefined') {
      try { VoiceManager.stop(); } catch (_) { }
    }
    if (domCache.audioBtn) {
      domCache.audioBtn.style.display = 'none';
      domCache.audioBtn.textContent = '🔊 Read Aloud';
    }
    if (domCache.memoryBoxEl) {
      domCache.memoryBoxEl.innerHTML = `<div class="nd-hidden-note">${this.state.hiddenNote}</div>`;
    }
    if (domCache.inputWrapEl) domCache.inputWrapEl.style.display = 'block';
    if (domCache.wordInput) domCache.wordInput.focus();
    if (domCache.mainBtn) {
      domCache.mainBtn.style.display = '';
      domCache.mainBtn.disabled = false;
      domCache.mainBtn.textContent = (idx === sequence.length - 1) ? 'Check & Finish' : 'Check';
    }
    this.state.phase = 'answer';
    this.updateHelpDeskUI();
  },

  finishStage() {
    if (this.state.isFinishing) return;
    this.state.isFinishing = true;
    this.clearFlashTimer();
    this.closeHelpDesk({ restoreFocus: false });
    try { sessionStorage.removeItem(this.CONFIG.HELP_STORAGE_KEY); } catch (_) { }

    if (typeof VoiceManager !== 'undefined') {
      try { VoiceManager.stop(); } catch (_) { }
    }
    const targetUrl = (this.state.gameData && this.state.gameData.isStemHunt)
      ? 'module_word_hunt.html?celebration=true'
      : '10b_stage8_complete.html';

    try {
      sharedState.save(this.state.gameData);
      const stageScore = Math.max(0, (this.state.gameData.score || 0) - this.state.stageStartScore);

      if (typeof AudioManager !== 'undefined') AudioManager.play('success');

      sharedState.showStageScoreThen('stage8', "Stage 8: Final Recall Test", stageScore, () => {
        if (typeof window.navigateWithTransition === 'function') navigateWithTransition(targetUrl);
        else window.location.href = targetUrl;
      });
    } catch (err) {
      console.error('Stage 8 finishStage fallback navigation:', err);
      if (typeof window.navigateWithTransition === 'function') navigateWithTransition(targetUrl);
      else window.location.href = targetUrl;
    }
  },

  getWordMeaning(word) {
    const { gameData } = this.state;
    let meaning = (gameData.meanings && gameData.meanings[word]) ? gameData.meanings[word] : '';
    if (!meaning || String(meaning).startsWith('Error:')) {
      if (typeof DictionaryLogic !== 'undefined') {
        const recovered = DictionaryLogic.fetchMeaning(word);
        if (recovered && !String(recovered).startsWith('Error:')) {
          meaning = recovered;
          if (!gameData.meanings) gameData.meanings = {};
          gameData.meanings[word] = recovered;
          sharedState.save(gameData);
        }
      }
    }
    return String(meaning).startsWith('Error:') ? '' : meaning;
  },

  speakCardContent(word, meaning, options = {}) {
    if (typeof VoiceManager === 'undefined' || !word) {
      if (options.onDone) options.onDone();
      return false;
    }
    const cleanMeaning = String(meaning || '').replace(/<\/?[^>]+(>|$)/g, ' ').replace(/\s+/g, ' ').trim();
    const speechText = cleanMeaning ? `${word}. ${cleanMeaning}` : word;
    if (!VoiceManager.synth || (!VoiceManager.isEnabled() && !options.force)) {
      if (options.onDone) options.onDone();
      return false;
    }

    let finished = false;
    const finishOnce = () => {
      if (finished) return;
      finished = true;
      if (options.onDone) options.onDone();
    };

    VoiceManager.speak(speechText, {
      force: !!options.force,
      rate: 0.94,
      onend: finishOnce,
      onerror: finishOnce
    });
    return true;
  },

  playCurrentCardRead({ force = false, waitMinMs = true } = {}) {
    const { domCache, currentWord, currentMeaning } = this.state;
    this.clearFlashTimer();
    this.hideReadyPrompt();
    const token = this.state.flashToken;
    this.state.phase = 'flash';

    if (domCache.audioBtn) {
      domCache.audioBtn.style.display = 'inline-flex';
      domCache.audioBtn.textContent = '🔊 Re-listen';
    }
    if (domCache.mainBtn) {
      domCache.mainBtn.style.display = '';
      domCache.mainBtn.disabled = false;
      domCache.mainBtn.textContent = 'Proceed to Test →';
    }
    this.updateHelpDeskUI();

    const minMs = waitMinMs ? this.CONFIG.FLASH_MS : 0;
    let minElapsed = minMs === 0;
    let speechDone = false;
    const startedAt = Date.now();

    const cleanMeaning = String(currentMeaning || '').replace(/<\/?[^>]+(>|$)/g, ' ').replace(/\s+/g, ' ').trim();
    const speechLen = String(currentWord || '').length + cleanMeaning.length;
    const estimatedMs = Math.max(minMs + 2500, speechLen * 165 + 3000);
    const hardCeilingMs = Math.min(60000, estimatedMs + 20000);

    const tryShowReady = () => {
      if (token !== this.state.flashToken) return;
      if (minElapsed && speechDone) {
        this.showReadyPrompt();
      }
    };

    if (minMs > 0) {
      this.state.flashTimer = setTimeout(() => {
        if (token !== this.state.flashToken) return;
        minElapsed = true;
        tryShowReady();
      }, minMs);
    }

    const speechStarted = this.speakCardContent(currentWord, currentMeaning, {
      force,
      onDone: () => {
        if (token !== this.state.flashToken) return;
        speechDone = true;
        tryShowReady();
      }
    });

    if (!speechStarted) {
      speechDone = true;
      tryShowReady();
      return;
    }

    // Speech-aware safety fallback: never cut off active speech or repeating
    const checkFallback = (delayMs) => {
      if (this.state.flashCapTimer) clearTimeout(this.state.flashCapTimer);
      this.state.flashCapTimer = setTimeout(() => {
        if (token !== this.state.flashToken) return;
        const elapsed = Date.now() - startedAt;
        if (typeof VoiceManager !== 'undefined' && VoiceManager.isSpeaking() && elapsed < hardCeilingMs) {
          checkFallback(1000);
          return;
        }
        speechDone = true;
        minElapsed = true;
        this.showReadyPrompt();
      }, delayMs);
    };
    checkFallback(estimatedMs);
  },

  startFlashCountdown(word, meaning, { hiddenNote }) {
    const { domCache } = this.state;
    this.state.currentWord = word;
    this.state.currentMeaning = meaning;
    this.state.hiddenNote = hiddenNote || 'Now type the word and meaning you saw.';

    this.hideReadyPrompt();
    if (domCache.inputWrapEl) domCache.inputWrapEl.style.display = 'none';
    if (domCache.memoryBoxEl) {
      domCache.memoryBoxEl.style.display = 'flex';
      const formattedMeaning = (typeof window.formatScienceText === 'function')
        ? window.formatScienceText(meaning)
        : this.escapeHTML(meaning);
      domCache.memoryBoxEl.innerHTML = `<div class="nd-word">${this.escapeHTML(word)}</div><div class="nd-meaning">${formattedMeaning}</div>`;
      const mEl = domCache.memoryBoxEl.querySelector('.nd-meaning');
      if (mEl && typeof window.renderScienceText === 'function') {
        window.renderScienceText(mEl);
      }
    }

    this.playCurrentCardRead({ force: false, waitMinMs: true });
  },

  showFlashCard() {
    const { domCache, sequence, idx } = this.state;

    const word = sequence[idx];
    const meaning = this.getWordMeaning(word);

    this.setProgress();

    if (domCache.feedbackEl) {
      domCache.feedbackEl.textContent = '';
      domCache.feedbackEl.className = 'nd-feedback';
    }

    if (domCache.revealEl) domCache.revealEl.style.display = 'none';
    if (domCache.wordInput) domCache.wordInput.value = '';
    if (domCache.meaningInput) domCache.meaningInput.value = '';

    this.startFlashCountdown(word, meaning, {
      hiddenNote: 'Now type the word and meaning you saw.'
    });
  },

  advanceToNextCard() {
    this.clearFlashTimer();
    this.closeHelpDesk({ restoreFocus: false });
    if (typeof VoiceManager !== 'undefined') {
      try { VoiceManager.stop(); } catch (_) { }
    }
    this.state.helpUnlockedIdx = null;
    this.state.idx += 1;
    if (this.state.idx >= this.state.sequence.length) {
      this.finishStage();
      return;
    }
    this.showFlashCard();
  },

  renderRevealedAnswer(word, meaning) {
    const { domCache } = this.state;
    if (domCache.revealWordEl) domCache.revealWordEl.textContent = word || '';
    if (domCache.revealMeaningEl) {
      if (typeof window.renderScienceText === 'function') {
        domCache.revealMeaningEl.removeAttribute('data-raw-content');
        domCache.revealMeaningEl.setAttribute('data-raw-content', meaning || '');
        window.renderScienceText(domCache.revealMeaningEl);
      } else {
        domCache.revealMeaningEl.textContent = meaning || '';
      }
    }
    if (domCache.revealEl) domCache.revealEl.style.display = 'block';
  },

  skipCard() {
    const { domCache, sequence, idx, phase } = this.state;
    if (phase === 'advancing') return;

    if (phase === 'next' || phase === 'intro') {
      this.advanceToNextCard();
      return;
    }

    if (phase === 'flash' || phase === 'ready' || phase === 'answer') {
      this.clearFlashTimer();
      this.hideReadyPrompt();
      if (typeof VoiceManager !== 'undefined') {
        try { VoiceManager.stop(); } catch (_) { }
      }
      if (domCache.audioBtn) {
        domCache.audioBtn.style.display = 'none';
        domCache.audioBtn.textContent = '🔊 Read Aloud';
      }
      const word = sequence[idx];
      const meaning = this.getWordMeaning(word);

      if (domCache.inputWrapEl) domCache.inputWrapEl.style.display = 'block';
      this.renderRevealedAnswer(word, meaning);
      if (domCache.feedbackEl) {
        domCache.feedbackEl.className = 'nd-feedback partial';
        domCache.feedbackEl.textContent = 'Skipped.';
      }

      this.state.phase = 'next';
      this.closeHelpDesk({ restoreFocus: false });
      this.updateHelpDeskUI();
      const isLast = idx >= sequence.length - 1;
      if (domCache.mainBtn) {
        domCache.mainBtn.style.display = '';
        domCache.mainBtn.disabled = false;
        domCache.mainBtn.textContent = isLast ? 'Finish to Results' : 'Next';
      }
    }
  },

  handleMainAction() {
    const { sequence, phase } = this.state;

    if (sequence.length === 0) {
      if (typeof window.navigateWithTransition === 'function') navigateWithTransition('10b_stage8_complete.html');
      else window.location.href = '10b_stage8_complete.html';
      return;
    }

    if (phase === 'intro' || phase === 'next') {
      this.advanceToNextCard();
      return;
    }

    if (phase === 'flash' || phase === 'ready') {
      this.revealRecallInputs();
      return;
    }

    if (phase !== 'answer') return;

    this.submitAnswer();
  },

  // ── Help Desk (Lightbulb Lifeline — 2 Uses Total) ───────────────

  loadHelpDeskState() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(this.CONFIG.HELP_STORAGE_KEY) || '{}');
      if (typeof saved.helpDeskUsesLeft === 'number') {
        this.state.helpDeskUsesLeft = Math.max(0, Math.min(this.CONFIG.MAX_HELP_DESK_USES, saved.helpDeskUsesLeft));
      } else {
        this.state.helpDeskUsesLeft = this.CONFIG.MAX_HELP_DESK_USES;
      }
    } catch (_) {
      this.state.helpDeskUsesLeft = this.CONFIG.MAX_HELP_DESK_USES;
    }
  },

  saveHelpDeskState() {
    try {
      const existing = JSON.parse(sessionStorage.getItem(this.CONFIG.HELP_STORAGE_KEY) || '{}');
      existing.helpDeskUsesLeft = this.state.helpDeskUsesLeft;
      sessionStorage.setItem(this.CONFIG.HELP_STORAGE_KEY, JSON.stringify(existing));
    } catch (_) { }
  },

  updateHelpDeskUI() {
    const { domCache, helpDeskUsesLeft, helpUnlockedIdx, idx, phase } = this.state;
    const btn = domCache.helpDeskBtn;
    const label = domCache.helpDeskLabel;
    const countEl = domCache.helpCountEl;
    if (!btn) return;

    const alreadyUnlockedHere = helpUnlockedIdx === idx;
    const isAnswerPhase = phase === 'answer';

    if (countEl) countEl.textContent = String(helpDeskUsesLeft);
    btn.classList.toggle('active-hint', alreadyUnlockedHere && isAnswerPhase);

    if (alreadyUnlockedHere && isAnswerPhase) {
      btn.disabled = false;
      if (label) label.textContent = 'View Hint';
      btn.title = `Re-open your Help Desk hint for this word (${helpDeskUsesLeft} left)`;
    } else if (helpDeskUsesLeft <= 0) {
      btn.disabled = true;
      if (label) label.textContent = 'Used Up';
      btn.title = 'You have used both Help Desk lifelines';
    } else if (!isAnswerPhase) {
      btn.disabled = true;
      if (label) label.textContent = 'Help Desk';
      btn.title = 'Help Desk unlocks once the card hides';
    } else {
      btn.disabled = false;
      if (label) label.textContent = 'Help Desk';
      btn.title = `Stuck? Open the Help Desk (${helpDeskUsesLeft} use${helpDeskUsesLeft === 1 ? '' : 's'} left)`;
    }
  },

  openHelpDesk() {
    const { domCache, phase, idx, sequence, helpDeskUsesLeft, helpUnlockedIdx } = this.state;
    if (phase !== 'answer' || !domCache.helpOverlay) return;

    const alreadyUnlockedHere = helpUnlockedIdx === idx;
    if (!alreadyUnlockedHere) {
      if (helpDeskUsesLeft <= 0) return;
      this.state.helpDeskUsesLeft -= 1;
      this.state.helpUnlockedIdx = idx;
      this.saveHelpDeskState();
      if (typeof AudioManager !== 'undefined') AudioManager.play('gem');
    }

    const word = sequence[idx] || '';
    const meaning = this.getWordMeaning(word);

    if (domCache.helpSubEl) {
      const left = this.state.helpDeskUsesLeft;
      domCache.helpSubEl.textContent = left > 0
        ? `${left} use${left === 1 ? '' : 's'} remaining after this`
        : 'Final Help Desk use — 0 left after this word';
    }
    if (domCache.helpFullWordEl) {
      domCache.helpFullWordEl.textContent = word;
    }
    if (domCache.helpFullMeaningEl) {
      if (typeof window.renderScienceText === 'function') {
        domCache.helpFullMeaningEl.removeAttribute('data-raw-content');
        domCache.helpFullMeaningEl.setAttribute('data-raw-content', meaning || 'Definition unavailable.');
        window.renderScienceText(domCache.helpFullMeaningEl);
      } else {
        domCache.helpFullMeaningEl.textContent = meaning || 'Definition unavailable.';
      }
    }

    if (domCache.helpUsesTextEl) {
      domCache.helpUsesTextEl.textContent = `${this.state.helpDeskUsesLeft} left`;
    }
    this.updateHelpDeskUI();
    domCache.helpOverlay.classList.add('open');
  },

  speakHelpDeskWord() {
    const { sequence, idx } = this.state;
    const word = sequence[idx] || '';
    const meaning = this.getWordMeaning(word);
    this.speakCardContent(word, meaning, { force: true });
  },

  closeHelpDesk(opts = {}) {
    const { restoreFocus = true } = opts;
    const { domCache } = this.state;
    if (domCache.helpOverlay) domCache.helpOverlay.classList.remove('open');
    if (typeof VoiceManager !== 'undefined') {
      try { VoiceManager.stop(); } catch (_) { }
    }
    if (restoreFocus && this.state.phase === 'answer') {
      if (domCache.wordInput && !domCache.wordInput.value.trim()) {
        domCache.wordInput.focus();
      } else if (domCache.meaningInput) {
        domCache.meaningInput.focus();
      }
    }
  },

  submitAnswer() {
    const { domCache, sequence, idx, gameData } = this.state;
    const word = sequence[idx];
    const meaning = this.getWordMeaning(word);
    const userWord = domCache.wordInput ? domCache.wordInput.value : '';
    const userMeaning = domCache.meaningInput ? domCache.meaningInput.value : '';

    const g = this.gradeAttempt(userWord, userMeaning, word, meaning);
    const isPerfect = (g.wOk && g.mRatio >= 0.8);

    // Final grading on single attempt
    if (typeof sharedState.recordWordMastery === 'function') {
      sharedState.recordWordMastery(word, isPerfect || (g.wOk && g.mRatio >= 0.50));
    }
    const finalPts = g.pts;

    gameData.score = (gameData.score || 0) + finalPts;
    if (domCache.scoreEl) domCache.scoreEl.textContent = gameData.score;
    sharedState.save(gameData);

    const pct = Math.round(g.mRatio * 100);

    if (domCache.feedbackEl) {
      if (isPerfect) {
        domCache.feedbackEl.className = 'nd-feedback ok';
        domCache.feedbackEl.textContent = `Excellent! You remembered it perfectly! +${finalPts} pts`;
        if (typeof AudioManager !== 'undefined') AudioManager.play('success');

        this.state.phase = 'advancing';
        if (domCache.mainBtn) {
          domCache.mainBtn.disabled = true;
          domCache.mainBtn.textContent = (idx === sequence.length - 1) ? 'Finishing...' : 'Next...';
        }

        // Snappy auto-advance for flawless recall
        this.clearFlashTimer();
        this.state.flashTimer = setTimeout(() => {
          this.state.flashTimer = null;
          this.advanceToNextCard();
        }, 850);
        return;
      } else if (g.wOk || g.mRatio >= 0.50) {
        domCache.feedbackEl.className = 'nd-feedback partial';
        domCache.feedbackEl.textContent = `You have partially remembered +${finalPts} pts (${pct}% match)`;
        if (typeof AudioManager !== 'undefined') AudioManager.play('chip');
      } else {
        domCache.feedbackEl.className = 'nd-feedback bad';
        domCache.feedbackEl.textContent = `Keep going, The correct answer is shown below. (${pct}% match)`;
        if (typeof AudioManager !== 'undefined') AudioManager.play('error');
      }
    }

    this.renderRevealedAnswer(word, meaning);

    this.state.phase = 'next';
    this.closeHelpDesk({ restoreFocus: false });
    this.updateHelpDeskUI();
    if (domCache.mainBtn) {
      domCache.mainBtn.disabled = false;
      domCache.mainBtn.textContent = (idx === sequence.length - 1) ? 'Finish to Results' : 'Next';
    }
  }
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => Stage7Controller.init());
} else {
  Stage7Controller.init();
}
