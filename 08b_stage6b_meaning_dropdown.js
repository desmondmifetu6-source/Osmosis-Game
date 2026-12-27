// =====================================================================
// FILE: 08b_stage6b_meaning_dropdown.js (The Missing Word Trick Test)
// =====================================================================

const Stage6bController = {
  state: {
    gameData: null,
    domCache: {},
    testSequence: [],
    testIndex: 0,
    stageScore: 0,
    activeDropdown: null,
    // Pause-at-blank voice state
    segments: [],
    blanks: [],
    solvedBlanks: new Set(),
    activeBlankPos: 0,
    hadMistake: false,
    masteryRecorded: false,
    cardCompleted: false,
    speechToken: 0,
    _advanceTimer: null
  },

  init() {
    if (typeof initModal === 'function') initModal();
    sharedState.startTimer();
    this.state.gameData = sharedState.load();
    sharedState.updateTimerUI('timer-display');

    if (!this.state.gameData.selectedWords || this.state.gameData.selectedWords.length === 0) {
      window.location.href = 'index.html';
      return;
    }

    this.cacheDOM();
    this.renderInitialUI();
    this.attachListeners();

    this.bootstrapStage();
  },

  cacheDOM() {
    this.state.domCache = {
      scoreEl: document.getElementById('current-score'),
      loadingContainer: document.getElementById('loading-container'),
      testContainer: document.getElementById('test-container'),
      scoreboard: document.getElementById('scoreboard'),
      testWord: document.getElementById('test-word'),
      testProgress: document.getElementById('test-progress'),
      testMeaningContainer: document.getElementById('test-meaning-container'),
      submitBtn: document.getElementById('submit-btn'),
      skipBtn: document.getElementById('skip-btn'),
      testFeedback: document.getElementById('test-feedback'),
      replayBtn: document.getElementById('s6b-replay-btn'),
      voiceToggleBtn: document.getElementById('s6b-voice-toggle-btn')
    };
  },

  renderInitialUI() {
    if (this.state.domCache.scoreEl) {
      this.state.domCache.scoreEl.textContent = this.state.gameData.score || 0;
    }
  },

  attachListeners() {
    const { domCache } = this.state;

    if (domCache.submitBtn) {
      domCache.submitBtn.addEventListener('click', () => {
        if (domCache.submitBtn.textContent.includes('Next') || domCache.submitBtn.textContent.includes('Proceed')) {
          this.nextWord();
        } else {
          this.processValidation();
        }
      });
    }

    if (domCache.skipBtn) {
      domCache.skipBtn.addEventListener('click', () => this.skipWord());
    }

    if (domCache.replayBtn) {
      domCache.replayBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.speakCurrentSegment({ force: true });
      });
    }

    if (domCache.voiceToggleBtn) {
      domCache.voiceToggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof VoiceManager === 'undefined') return;
        const enabled = VoiceManager.toggle();
        this.updateVoiceToggleUI();
        if (!enabled) {
          this.cancelSpeech();
        } else if (!this.state.cardCompleted) {
          this.speakCurrentSegment();
        }
      });
    }

    this.updateVoiceToggleUI();

    // Close open dropdowns when clicking outside
    document.addEventListener('click', (e) => {
      if (this.state.activeDropdown && !e.target.closest('.custom-dropdown-container')) {
        this.closeActiveDropdown();
      }
    });
  },

  async bootstrapStage() {
    const { gameData, domCache } = this.state;

    if (typeof DictionaryLogic !== 'undefined' && typeof DictionaryLogic.ensureMeanings === 'function') {
      await DictionaryLogic.ensureMeanings(gameData);
    }

    if (!gameData.meanings) gameData.meanings = {};
    for (let w of gameData.selectedWords) {
      if (!gameData.meanings[w] || String(gameData.meanings[w]).startsWith("Error:")) {
        gameData.meanings[w] = "Definition unavailable";
      }
    }
    sharedState.save(gameData);

    this.state.testSequence = [...gameData.selectedWords].sort(() => 0.5 - Math.random());

    if (domCache.loadingContainer) domCache.loadingContainer.style.display = 'none';

    this.startTestPhase();
  },

  startTestPhase() {
    if (this.state.domCache.scoreboard) {
      this.state.domCache.scoreboard.style.display = 'block';
    }
    if (this.state.domCache.scoreEl) {
      this.state.domCache.scoreEl.textContent = this.state.gameData.score || 0;
    }

    if (this.state.domCache.testContainer) {
      this.state.domCache.testContainer.style.display = 'block';
    }
    this.renderTestCurrent({ speakIntro: true });
  },

  closeActiveDropdown() {
    if (this.state.activeDropdown) {
      this.state.activeDropdown.classList.remove('open');
      this.state.activeDropdown = null;
    }
  },

  toggleDropdown(container) {
    if (this.state.activeDropdown === container) {
      this.closeActiveDropdown();
    } else {
      this.closeActiveDropdown();
      container.classList.add('open');
      this.state.activeDropdown = container;
    }
  },

  selectOption(container, optionText) {
    if (this.state.cardCompleted) return;
    const btn = container.querySelector('.custom-dropdown-btn');
    if (!btn || btn.classList.contains('correct') || btn.disabled) return;

    const textSpan = btn.querySelector('.dropdown-text');
    textSpan.textContent = optionText;
    btn.classList.add('filled');
    container.dataset.selected = optionText;
    this.closeActiveDropdown();

    const correctAns = (container.dataset.ans || '').trim().toLowerCase();
    const chosen = String(optionText || '').trim().toLowerCase();
    const blankPos = parseInt(container.dataset.blankPos, 10);

    if (chosen !== correctAns) {
      // Wrong choice: pronounce it, mark wrong, do NOT read past this blank
      btn.classList.remove('correct', 'wrong');
      // Force reflow so the shake animation replays cleanly on repeat wrong guesses
      void btn.offsetWidth;
      btn.classList.add('wrong');
      this.state.hadMistake = true;
      this.triggerFeedback('Incorrect choice. Try another word for this blank.', 'error');
      this.speakWrongChoice(optionText);
      return;
    }

    // Correct choice: lock this blank and continue reading
    btn.classList.remove('wrong', 'waiting-voice');
    btn.classList.add('correct');
    this.state.solvedBlanks.add(blankPos);

    const totalBlanks = this.state.blanks.length;
    if (this.state.solvedBlanks.size >= totalBlanks) {
      this.state.cardCompleted = true;
      const currentWord = this.state.testSequence[this.state.testIndex];
      if (!this.state.masteryRecorded && typeof sharedState.recordWordMastery === 'function' && currentWord) {
        this.state.masteryRecorded = true;
        sharedState.recordWordMastery(currentWord, !this.state.hadMistake);
      }

      const tailText = this.collectBridgeText(blankPos, totalBlanks);
      this.triggerFeedback('Correct!', 'success');
      const pts = 10;
      this.state.stageScore += pts;
      this.updateScoreboard(pts);

      const { domCache } = this.state;
      if (domCache.skipBtn) domCache.skipBtn.disabled = true;
      if (domCache.submitBtn) domCache.submitBtn.style.display = 'none';

      this.speakChoiceAndContinue(optionText, tailText, () => this.nextWord());
      return;
    }

    // More blanks remain
    if (blankPos === this.state.activeBlankPos) {
      let nextPos = -1;
      for (let i = 0; i < totalBlanks; i++) {
        if (!this.state.solvedBlanks.has(i)) {
          nextPos = i;
          break;
        }
      }
      const bridgeText = nextPos >= 0 ? this.collectBridgeText(blankPos, nextPos) : '';
      this.state.activeBlankPos = nextPos >= 0 ? nextPos : totalBlanks;
      this.triggerFeedback('Good! Continue to the next blank.', 'success');
      this.speakChoiceAndContinue(optionText, bridgeText, () => {
        this.highlightActiveBlank();
      });
    } else {
      // Answered a later blank out of order: pronounce it and keep waiting at the earlier blank
      this.triggerFeedback('Good! Now complete the earlier blank.', 'success');
      this.speakWrongChoice(optionText);
    }
  },

  renderTestCurrent(opts = {}) {
    const { domCache, testSequence, testIndex, gameData } = this.state;

    if (testIndex >= testSequence.length) return;

    const currentWord = testSequence[testIndex];
    if (domCache.testWord) domCache.testWord.textContent = currentWord;
    if (domCache.testProgress) domCache.testProgress.textContent = `${testIndex + 1}/${testSequence.length}`;

    let rawMeaning = gameData.meanings[currentWord] || "";
    // Protect LaTeX math blocks ($$...$$ and $...$) as atomic non-blankable tokens
    const s6bMathMap = new Map();
    let s6bProtected = String(rawMeaning).replace(/<\/?[^>]+(>|$)/g, "");
    s6bProtected = s6bProtected.replace(/\$\$[\s\S]+?\$\$|\$[^\$\n]+?\$/g, (m) => {
      if (m.startsWith("$") && !m.startsWith("$$")) {
        const inner = m.slice(1, -1).trim();
        if (/^\d[\d.,]*\s+(?:million|billion|trillion|thousand|USD|dollars?)/i.test(inner)) return m;
      }
      const key = `__MATHTOK_${s6bMathMap.size}__`;
      s6bMathMap.set(key, m);
      return key;
    });
    let plainMeaning = s6bProtected;
    let stopWords = ["that", "with", "this", "have", "they", "their", "them", "what", "which", "when", "where", "who", "whom", "whose", "why", "how", "some", "such", "than", "very", "will", "just", "should", "also", "into", "only", "about", "many", "then", "would", "like", "these", "because", "could", "been", "much", "even", "from", "were", "there", "used", "part", "made"];
    let tokens = plainMeaning.split(/(__MATHTOK_\d+__|\b[\w'-]+\b)/);
    let validIndices = [];
    
    tokens.forEach((t, i) => {
      if (t.length > 3 && /^[a-zA-Z]+$/.test(t) && t.toLowerCase() !== currentWord.toLowerCase()) {
        if (!stopWords.includes(t.toLowerCase())) {
          validIndices.push(i);
        }
      }
    });

    if (validIndices.length === 0) {
      tokens.forEach((t, i) => {
        if (t.length > 3 && /^[a-zA-Z]+$/.test(t) && t.toLowerCase() !== currentWord.toLowerCase()) {
          validIndices.push(i);
        }
      });
    }

    let chosenIndices = [];
    if (validIndices.length > 0) {
      // Pick 1 to 3 words randomly based on how many valid ones exist
      let numToPick = Math.min(validIndices.length, Math.floor(Math.random() * 3) + 1);
      
      // Shuffle validIndices to pick random
      let shuffled = [...validIndices].sort(() => 0.5 - Math.random());
      chosenIndices = shuffled.slice(0, numToPick).sort((a,b) => a - b);
    }
    validIndices = chosenIndices;

    function escapeHTML(str) {
      return str.replace(/[&<>'"]/g, tag => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
      }[tag] || tag));
    }

    // Helper function: Generate deceptively similar trick words for a given target word
    function generateDeceptiveTricks(targetWord) {
      const lower = targetWord.toLowerCase();
      const candidates = new Set();

      // 1. Morphological & Suffix Variations (Deceptive Grammatical Distractors)
      if (lower.endsWith('ion')) {
        candidates.add(lower.replace(/ion$/, 'ive'));
        candidates.add(lower.replace(/ion$/, 'ing'));
        candidates.add(lower.replace(/ion$/, 'or'));
        candidates.add(lower.replace(/ion$/, 'ional'));
        candidates.add(lower.replace(/ion$/, 'ions'));
      } else if (lower.endsWith('ive')) {
        candidates.add(lower.replace(/ive$/, 'ion'));
        candidates.add(lower.replace(/ive$/, 'ity'));
        candidates.add(lower.replace(/ive$/, 'ely'));
        candidates.add(lower.replace(/ive$/, 'iveness'));
      } else if (lower.endsWith('ic')) {
        candidates.add(lower + 'al');
        candidates.add(lower.replace(/ic$/, 'ism'));
        candidates.add(lower.replace(/ic$/, 'ist'));
        candidates.add(lower + 'ally');
      } else if (lower.endsWith('al')) {
        candidates.add(lower.replace(/al$/, 'ic'));
        candidates.add(lower.replace(/al$/, 'ity'));
        candidates.add(lower + 'ly');
        candidates.add(lower.replace(/al$/, 'ism'));
      } else if (lower.endsWith('ous')) {
        candidates.add(lower.replace(/ous$/, 'ity'));
        candidates.add(lower.replace(/ous$/, 'ive'));
        candidates.add(lower.replace(/ous$/, 'ly'));
        candidates.add(lower.replace(/ous$/, 'ness'));
      } else if (lower.endsWith('ure')) {
        candidates.add(lower.replace(/ure$/, 'ural'));
        candidates.add(lower.replace(/ure$/, 'ured'));
        candidates.add(lower.replace(/ure$/, 'ures'));
        candidates.add(lower.replace(/ure$/, 'uring'));
      } else if (lower.endsWith('y')) {
        candidates.add(lower.replace(/y$/, 'ies'));
        candidates.add(lower.replace(/y$/, 'ical'));
        candidates.add(lower.replace(/y$/, 'ic'));
        candidates.add(lower.replace(/y$/, 'ist'));
      }

      // Add common suffix variations for any word
      if (lower.length > 4) {
        if (!lower.endsWith('s')) candidates.add(lower + 's');
        if (!lower.endsWith('ed')) candidates.add(lower.endsWith('e') ? lower + 'd' : lower + 'ed');
        if (!lower.endsWith('ing')) candidates.add(lower.endsWith('e') ? lower.slice(0, -1) + 'ing' : lower + 'ing');
        if (!lower.endsWith('al')) candidates.add(lower + 'al');
        if (!lower.endsWith('ly')) candidates.add(lower + 'ly');
      }

      // 2. Search STEMDictionary for words with matching prefix (first 2-3 letters) and similar length
      if (typeof window.STEMDictionary !== 'undefined' && typeof window.STEMDictionary.getWordsByLetter === 'function') {
        const firstLetter = lower[0];
        const prefix2 = lower.slice(0, 2);
        const prefix3 = lower.slice(0, 3);
        const dictWords = window.STEMDictionary.getWordsByLetter(firstLetter) || [];

        for (const wObj of dictWords) {
          if (!wObj || !wObj.word) continue;
          const w = wObj.word.toLowerCase();
          if (w === lower) continue;

          // Match starting prefix and similar length (±2 chars)
          if ((w.startsWith(prefix3) || w.startsWith(prefix2)) && Math.abs(w.length - lower.length) <= 2) {
            candidates.add(w);
          }
          if (candidates.size >= 15) break;
        }
      }

      // Filter candidates: remove exact answer, non-alphabetic, or tiny words
      const validTricks = Array.from(candidates).filter(w => {
        return w !== lower && w.length >= 3 && /^[a-zA-Z]+$/.test(w);
      });

      // Shuffle valid deceptive tricks
      validTricks.sort(() => 0.5 - Math.random());

      // Fallback if needed
      const fallbacks = ["process", "system", "structure", "function", "element", "reaction", "compound", "property", "energy", "substance"];
      for (const fb of fallbacks) {
        if (validTricks.length >= 3) break;
        if (fb !== lower && !validTricks.includes(fb)) {
          validTricks.push(fb);
        }
      }

      return validTricks.slice(0, 3);
    }

    // Build HTML and ordered speech segments around each blank
    this.cancelSpeech();
    this.state.segments = [];
    this.state.blanks = [];
    this.state.solvedBlanks = new Set();
    this.state.activeBlankPos = 0;
    this.state.hadMistake = false;
    this.state.masteryRecorded = false;
    this.state.cardCompleted = false;

    if (domCache.testMeaningContainer) domCache.testMeaningContainer.innerHTML = '';

    let currentSegment = '';
    tokens.forEach((t, i) => {
      if (validIndices.includes(i)) {
        const blankPos = this.state.blanks.length;
        this.state.segments.push(currentSegment);
        currentSegment = '';

        const correctAns = t.toLowerCase();
        this.state.blanks.push({ tokenIndex: i, answer: t, lowerAnswer: correctAns });

        // Generate deceptive trick options matching exact length and part-of-speech
        let allOptions;
        if (typeof window.DistractorEngine !== 'undefined') {
          allOptions = window.DistractorEngine.getOptionsWithAnswer(correctAns, 4, {
            exclude: [currentWord]
          });
        } else {
          let trickOptions = generateDeceptiveTricks(correctAns);
          allOptions = [correctAns, ...trickOptions].sort(() => 0.5 - Math.random());
        }
        
        // Build Custom Dropdown UI
        const container = document.createElement('div');
        container.className = 'custom-dropdown-container';
        container.dataset.ans = correctAns;
        container.dataset.selected = "";
        container.dataset.blankPos = String(blankPos);
        
        const btn = document.createElement('div');
        btn.className = 'custom-dropdown-btn';
        btn.innerHTML = `<span class="dropdown-text">______</span><span class="dropdown-arrow">▼</span>`;
        btn.onclick = (e) => {
          e.stopPropagation();
          if (btn.classList.contains('correct') || btn.disabled) return;
          this.toggleDropdown(container);
        };
        
        const menu = document.createElement('div');
        menu.className = 'custom-dropdown-menu';
        
        allOptions.forEach(opt => {
          const item = document.createElement('div');
          item.className = 'custom-option';
          item.textContent = opt;
          item.onclick = (e) => {
            e.stopPropagation();
            this.selectOption(container, opt);
          };
          menu.appendChild(item);
        });
        
        container.appendChild(btn);
        container.appendChild(menu);
        
        domCache.testMeaningContainer.appendChild(container);
      } else if (s6bMathMap.has(t)) {
        const rawMath = s6bMathMap.get(t);
        currentSegment += " ";
        const mathWrap = document.createElement(rawMath.startsWith("$$") ? "div" : "span");
        mathWrap.className = rawMath.startsWith("$$") ? "stem-formula-card" : "stem-inline-math";
        if (window.katex && typeof window.katex.renderToString === "function") {
          const isDisplay = rawMath.startsWith("$$");
          const tex = isDisplay ? rawMath.slice(2, -2) : rawMath.slice(1, -1);
          try {
            mathWrap.innerHTML = window.katex.renderToString(tex, { displayMode: isDisplay, throwOnError: false });
          } catch (err) {
            mathWrap.textContent = rawMath;
          }
        } else if (typeof window.renderScienceText === "function") {
          mathWrap.setAttribute("data-raw-content", rawMath);
          window.renderScienceText(mathWrap);
        } else {
          mathWrap.textContent = rawMath;
        }
        domCache.testMeaningContainer.appendChild(mathWrap);
      } else {
        currentSegment += t;
        if (typeof window.formatScienceText === "function") {
          const span = document.createElement("span");
          span.innerHTML = window.formatScienceText(t);
          domCache.testMeaningContainer.appendChild(span);
        } else {
          const textNode = document.createTextNode(t);
          domCache.testMeaningContainer.appendChild(textNode);
        }
      }
    });
    this.state.segments.push(currentSegment);

    if (domCache.submitBtn) {
      domCache.submitBtn.textContent = "Submit Findings";
      domCache.submitBtn.disabled = false;
      domCache.submitBtn.style.display = 'none'; // Auto-advances when all blanks are filled correctly
    }
    if (domCache.skipBtn) domCache.skipBtn.disabled = false;

    if (domCache.testFeedback) {
      domCache.testFeedback.textContent = '';
      domCache.testFeedback.className = 'feedback';
    }

    // Read the opening segment (after the stage instruction on the first card)
    if (opts.speakIntro && typeof VoiceManager !== 'undefined' && VoiceManager.isEnabled()) {
      const instrEl = document.querySelector('.s6b-instruction');
      const instrText = instrEl ? instrEl.textContent.trim() : '';
      if (instrText) {
        const token = this.state.speechToken;
        const proceedToSegment = () => {
          if (token !== this.state.speechToken) return;
          this.speakCurrentSegment();
        };
        VoiceManager.speak(instrText, {
          rate: 0.94,
          onend: proceedToSegment,
          onerror: proceedToSegment
        });
        return;
      }
    }

    this.speakCurrentSegment();
  },

  processValidation() {
    const { domCache } = this.state;
    this.closeActiveDropdown();

    const dropdowns = document.querySelectorAll('.custom-dropdown-container');
    let allCorrect = true;
    let hasEmpty = false;

    dropdowns.forEach(dd => {
      const userVal = (dd.dataset.selected || '').toLowerCase();
      const correctVal = (dd.dataset.ans || '').toLowerCase();
      const btn = dd.querySelector('.custom-dropdown-btn');
      if (!btn) return;
      
      btn.classList.remove('wrong', 'correct');

      if (userVal === '') hasEmpty = true;

      if (userVal && userVal === correctVal) {
        btn.classList.add('correct');
      } else if (userVal !== '') {
        btn.classList.add('wrong');
        allCorrect = false;
      } else {
        allCorrect = false;
      }
    });

    if (hasEmpty && !allCorrect) {
      this.triggerFeedback("Please select a word for all blanks.", 'error');
      return;
    }

    const currentWord = this.state.testSequence[this.state.testIndex];
    if (typeof sharedState.recordWordMastery === 'function' && currentWord) {
      sharedState.recordWordMastery(currentWord, allCorrect);
    }

    if (allCorrect) {
      this.triggerFeedback("Correct!", 'success');
      const pts = 10;
      this.state.stageScore += pts;
      this.updateScoreboard(pts);

      if (domCache.skipBtn) domCache.skipBtn.disabled = true;
      if (domCache.submitBtn) domCache.submitBtn.style.display = 'none';

      // Snappy auto-advance without requiring extra click
      setTimeout(() => this.nextWord(), 750);
    } else {
      this.triggerFeedback("Incorrect interpretation. Try another choice or skip.", 'error');
    }
  },

  triggerFeedback(message, type) {
    if (this.state.domCache.testFeedback) {
      this.state.domCache.testFeedback.textContent = message;
      this.state.domCache.testFeedback.className = `feedback ${type}`;
    }
    if (typeof AudioManager !== 'undefined') AudioManager.play(type);
  },

  skipWord() {
    this.cancelSpeech();
    this.closeActiveDropdown();
    this.state.cardCompleted = true;

    const currentWord = this.state.testSequence[this.state.testIndex];
    if (!this.state.masteryRecorded && typeof sharedState.recordWordMastery === 'function' && currentWord) {
      this.state.masteryRecorded = true;
      sharedState.recordWordMastery(currentWord, false);
    }

    const dropdowns = document.querySelectorAll('.custom-dropdown-container');
    dropdowns.forEach(dd => {
      const correctVal = dd.dataset.ans;
      const btn = dd.querySelector('.custom-dropdown-btn');
      const textSpan = btn.querySelector('.dropdown-text');
      textSpan.textContent = correctVal;
      btn.classList.remove('waiting-voice');
      btn.classList.add('wrong', 'filled');
      btn.style.pointerEvents = 'none'; // Disable clicks
    });

    this.triggerFeedback("", 'error');

    const { domCache } = this.state;
    if (domCache.skipBtn) domCache.skipBtn.disabled = true;
    if (domCache.submitBtn) {
      domCache.submitBtn.style.display = '';
      domCache.submitBtn.textContent = (this.state.testIndex < this.state.testSequence.length - 1) ? "Next Definition →" : "Proceed to Hall of Fame 🏆 →";
    }
  },

  nextWord() {
    this.cancelSpeech();
    this.state.testIndex++;
    if (this.state.testIndex < this.state.testSequence.length) {
      this.renderTestCurrent();
    } else {
      this.finishGame();
    }
  },

  // ── Voice Pause-at-Blank Engine ──────────────────────────────────

  updateVoiceToggleUI() {
    const btn = this.state.domCache.voiceToggleBtn;
    if (!btn) return;
    const enabled = typeof VoiceManager !== 'undefined' && VoiceManager.isEnabled();
    btn.textContent = enabled ? '🗣️ Voice: On' : '🔇 Muted';
    btn.classList.toggle('muted', !enabled);
  },

  clearActiveHighlight() {
    document.querySelectorAll('.custom-dropdown-btn.waiting-voice').forEach(btn => {
      btn.classList.remove('waiting-voice');
    });
  },

  highlightActiveBlank() {
    this.clearActiveHighlight();
    if (this.state.cardCompleted) return;
    const pos = this.state.activeBlankPos;
    const container = document.querySelector(`.custom-dropdown-container[data-blank-pos="${pos}"]`);
    const btn = container?.querySelector('.custom-dropdown-btn');
    if (btn && !btn.classList.contains('correct')) {
      btn.classList.add('waiting-voice');
    }
  },

  collectBridgeText(fromBlankPos, toBlankPosExcl) {
    const parts = [];
    for (let i = fromBlankPos; i < toBlankPosExcl; i++) {
      const seg = this.state.segments[i + 1];
      if (seg) parts.push(seg);
      if (i + 1 < toBlankPosExcl && this.state.blanks[i + 1]) {
        parts.push(this.state.blanks[i + 1].answer);
      }
    }
    return parts.join(' ').replace(/\s+/g, ' ').trim();
  },

  cancelSpeech() {
    this.state.speechToken++;
    if (this.state._advanceTimer) {
      clearTimeout(this.state._advanceTimer);
      this.state._advanceTimer = null;
    }
    this.clearActiveHighlight();
    if (typeof VoiceManager !== 'undefined') {
      try { VoiceManager.stop(); } catch (_) {}
    }
  },

  speakCurrentSegment(opts = {}) {
    this.cancelSpeech();
    const { segments, blanks, activeBlankPos, cardCompleted } = this.state;
    const hasSpoken = (str) => /[a-zA-Z0-9]/.test(String(str || ''));

    // If all blanks are solved (e.g. Replay pressed right after completing), read the full definition
    let textToSpeak = '';
    if (cardCompleted || blanks.length === 0) {
      const fullParts = [];
      for (let i = 0; i < segments.length; i++) {
        if (segments[i]) fullParts.push(segments[i]);
        if (blanks[i]) fullParts.push(blanks[i].answer);
      }
      textToSpeak = fullParts.join(' ').replace(/\s+/g, ' ').trim();
    } else {
      textToSpeak = (segments[activeBlankPos] || '').trim();
    }

    if (typeof VoiceManager === 'undefined') {
      this.highlightActiveBlank();
      return;
    }
    if (!VoiceManager.isEnabled() && !opts.force) {
      return;
    }

    if (!hasSpoken(textToSpeak)) {
      this.highlightActiveBlank();
      return;
    }

    const token = this.state.speechToken;
    VoiceManager.speak(textToSpeak, {
      force: Boolean(opts.force),
      rate: 0.92,
      onend: () => {
        if (token !== this.state.speechToken) return;
        this.highlightActiveBlank();
      },
      onerror: () => {
        if (token !== this.state.speechToken) return;
        this.highlightActiveBlank();
      }
    });
  },

  speakWrongChoice(word) {
    if (typeof VoiceManager === 'undefined' || !VoiceManager.isEnabled()) {
      this.highlightActiveBlank();
      return;
    }
    this.cancelSpeech();
    const token = this.state.speechToken;
    VoiceManager.speak(word, {
      rate: 0.92,
      onend: () => {
        if (token !== this.state.speechToken) return;
        this.highlightActiveBlank();
      },
      onerror: () => {
        if (token !== this.state.speechToken) return;
        this.highlightActiveBlank();
      }
    });
  },

  speakChoiceAndContinue(word, followText, onComplete) {
    this.cancelSpeech();
    const token = this.state.speechToken;
    const isCardFinish = this.state.cardCompleted;
    const startedAt = Date.now();
    const cleanFollow = String(followText || '').trim();
    const hasFollow = /[a-zA-Z0-9]/.test(cleanFollow);
    const estimatedMs = Math.max(4000, ((word || '').length + cleanFollow.length) * 165 + 2500);
    const hardCeilingMs = Math.min(45000, estimatedMs + 15000);

    const scheduleDone = (delayMs) => {
      if (this.state._advanceTimer) clearTimeout(this.state._advanceTimer);
      this.state._advanceTimer = setTimeout(() => {
        if (token !== this.state.speechToken) return;
        if (onComplete) onComplete();
      }, delayMs);
    };

    if (typeof VoiceManager === 'undefined' || !VoiceManager.isEnabled()) {
      scheduleDone(isCardFinish ? 850 : 250);
      return;
    }

    // Safety fallback: never cut off active speech; only continue once speaking finishes or hard ceiling hits
    const scheduleSafetyFallback = (delayMs) => {
      if (this.state._advanceTimer) clearTimeout(this.state._advanceTimer);
      this.state._advanceTimer = setTimeout(() => {
        if (token !== this.state.speechToken) return;
        const elapsed = Date.now() - startedAt;
        if (VoiceManager.isSpeaking() && elapsed < hardCeilingMs) {
          scheduleSafetyFallback(1000);
          return;
        }
        if (onComplete) onComplete();
      }, delayMs);
    };
    scheduleSafetyFallback(estimatedMs);

    const readFollowThenFinish = () => {
      if (token !== this.state.speechToken) return;
      if (!hasFollow) {
        scheduleDone(isCardFinish ? 550 : 120);
        return;
      }
      // Brief natural pause between the chosen word and the following segment
      if (this.state._advanceTimer) clearTimeout(this.state._advanceTimer);
      this.state._advanceTimer = setTimeout(() => {
        if (token !== this.state.speechToken) return;
        scheduleSafetyFallback(Math.max(3500, cleanFollow.length * 165 + 2000));
        VoiceManager.speak(cleanFollow, {
          rate: 0.94,
          onend: () => {
            if (token !== this.state.speechToken) return;
            scheduleDone(isCardFinish ? 550 : 80);
          },
          onerror: () => {
            if (token !== this.state.speechToken) return;
            scheduleDone(isCardFinish ? 550 : 80);
          }
        });
      }, 120);
    };

    VoiceManager.speak(word, {
      rate: 0.92,
      onend: readFollowThenFinish,
      onerror: readFollowThenFinish
    });
  },

  updateScoreboard(amount) {
    this.state.gameData.score = (this.state.gameData.score || 0) + amount;
    if (this.state.domCache.scoreEl) {
      this.state.domCache.scoreEl.textContent = this.state.gameData.score;
    }

    const btn = this.state.domCache.submitBtn;
    if (btn) {
      const rect = btn.getBoundingClientRect();
      const floater = document.createElement('div');
      floater.className = 'floating-point';
      floater.textContent = `+${amount}`;
      floater.style.left = `${rect.left + rect.width / 2}px`;
      floater.style.top = `${rect.top - 20}px`;
      document.body.appendChild(floater);
      setTimeout(() => floater.remove(), 1000);
    }
  },

  finishGame() {
    this.cancelSpeech();
    sharedState.save(this.state.gameData);

    sharedState.showStageScoreThen('stage6b', 'Stage 6b: Missing Word Analysis', this.state.stageScore, () => {
      if (typeof window.navigateWithTransition === 'function') navigateWithTransition('10_stage8_hall_of_fame_intro.html');
      else window.location.href = '10_stage8_hall_of_fame_intro.html';
    });
  }
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => Stage6bController.init());
} else {
  Stage6bController.init();
}
