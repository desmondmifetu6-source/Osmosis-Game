// FILE: 08_stage5_definition_selection.js (The Multiple Choice Test)
// =====================================================================

const Stage5Controller = {
  state: {
    gameData: null,
    domCache: {},
    testSequence: [],
    testIndex: 0,
    stageScore: 0,
    answerLocked: false
  },

  async init() {
    if (typeof initModal === 'function') initModal();
    sharedState.startTimer();
    this.state.gameData = sharedState.load();
    sharedState.updateTimerUI('timer-display');

    if (!this.state.gameData.selectedWords || this.state.gameData.selectedWords.length === 0) {
      window.location.href = 'index.html';
      return;
    }

    if (typeof DictionaryLogic !== 'undefined' && typeof DictionaryLogic.ensureMeanings === 'function') {
      await DictionaryLogic.ensureMeanings(this.state.gameData);
    }

    this.cacheDOM();
    this.renderInitialUI();
    this.attachListeners();

    this.state.testSequence = this.shuffle([...this.state.gameData.selectedWords]);
    this.state.testIndex = 0;
    this.renderQuestion();
  },

  cacheDOM() {
    this.state.domCache = {
      scoreEl: document.getElementById('current-score'),
      targetWordEl: document.getElementById('target-word'),
      progressEl: document.getElementById('test-progress'),
      optionsContainer: document.getElementById('options-container'),
      feedbackEl: document.getElementById('test-feedback'),
      nextBtn: document.getElementById('next-btn')
    };
  },

  renderInitialUI() {
    if (this.state.domCache.scoreEl) {
      this.state.domCache.scoreEl.textContent = this.state.gameData.score || 0;
    }
  },

  attachListeners() {
    const { domCache } = this.state;

    if (domCache.nextBtn) {
      domCache.nextBtn.addEventListener('click', () => {
        this.state.testIndex++;
        if (this.state.testIndex < this.state.testSequence.length) {
          this.renderQuestion();
        } else {
          this.finishStage();
        }
      });
    }

    // Developer Hack (Alt + P)
    document.addEventListener('keydown', (e) => {
      if (e.key.toLowerCase() === 'p' && e.altKey) {
        e.preventDefault();
        if (!this.state.answerLocked) {
          const allBtns = document.querySelectorAll('.option-btn');
          const correctWord = this.state.testSequence[this.state.testIndex];
          allBtns.forEach(b => {
            if (b.textContent.trim().toLowerCase() === correctWord.toLowerCase()) b.click();
          });
        } else {
          if (domCache.nextBtn) domCache.nextBtn.click();
        }
      }
    });
  },

  shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  },

  renderQuestion() {
    const { domCache, testSequence, testIndex, gameData } = this.state;

    this.state.answerLocked = false;
    if (domCache.nextBtn) domCache.nextBtn.style.display = 'none';
    if (domCache.feedbackEl) {
      domCache.feedbackEl.textContent = '';
      domCache.feedbackEl.className = 'feedback';
    }

    const currentWord = testSequence[testIndex];
    if (!gameData.meanings) gameData.meanings = {};
    let correctMeaning = gameData.meanings[currentWord];
    if (!correctMeaning || String(correctMeaning).startsWith('Error:')) {
      if (typeof DictionaryLogic !== 'undefined') {
        const fresh = DictionaryLogic.fetchMeaning(currentWord);
        if (fresh && !String(fresh).startsWith('Error:')) {
          correctMeaning = fresh;
          gameData.meanings[currentWord] = fresh;
          sharedState.save(gameData);
        }
      }
    }
    if (!correctMeaning || String(correctMeaning).startsWith('Error:')) {
      correctMeaning = "Definition not found.";
    }

    if (domCache.targetWordEl) {
      if (typeof window.renderScienceText === 'function') {
        domCache.targetWordEl.removeAttribute('data-raw-content');
        domCache.targetWordEl.setAttribute('data-raw-content', correctMeaning);
        window.renderScienceText(domCache.targetWordEl);
      } else {
        domCache.targetWordEl.textContent = correctMeaning;
      }
    }
    if (domCache.progressEl) domCache.progressEl.textContent = `${testIndex + 1}/${testSequence.length}`;

    const otherWords = Object.keys(gameData.meanings || {}).filter(w => w !== currentWord);
    let options;
    if (typeof window.DistractorEngine !== 'undefined' && typeof window.DistractorEngine.getSemanticOptions === 'function') {
      options = window.DistractorEngine.getSemanticOptions(
        currentWord,
        correctMeaning,
        4,
        { exclude: otherWords }
      );
    } else if (typeof window.DistractorEngine !== 'undefined') {
      options = window.DistractorEngine.getOptionsWithAnswer(currentWord, 4, {
        exclude: otherWords
      });
    } else {
      const pool = this.shuffle(otherWords);

      options = [currentWord];
      for (let w of pool) {
        if (options.length < 4 && !options.includes(w)) options.push(w);
      }

      if (options.length < 4 && typeof window.STEMDictionary !== 'undefined') {
        let attempts = 0;
        while (options.length < 4 && attempts < 50) {
          const randomLetter = window.STEMDictionary.getRandomLetter();
          const wordsFromLetter = window.STEMDictionary.getWordsByLetter(randomLetter);
          if (wordsFromLetter && wordsFromLetter.length > 0) {
            const randomWordObj = wordsFromLetter[Math.floor(Math.random() * wordsFromLetter.length)];
            if (!options.includes(randomWordObj.word)) {
              options.push(randomWordObj.word);
            }
          }
          attempts++;
        }
      }

      const fallbackWords = ["Anomaly", "Phenomenon", "Paradox", "Catalyst"];
      let fallbackIndex = 0;
      while (options.length < 4) {
        if (!options.includes(fallbackWords[fallbackIndex])) {
          options.push(fallbackWords[fallbackIndex]);
        }
        fallbackIndex = (fallbackIndex + 1) % fallbackWords.length;
      }

      options = this.shuffle(options);
    }

    if (domCache.optionsContainer) {
      domCache.optionsContainer.innerHTML = '';
      options.forEach(opt => {
        const btn = document.createElement('button');
        btn.className = 'option-btn';
        btn.textContent = opt;
        btn.onclick = () => this.handleSelection(btn, opt.toLowerCase() === currentWord.toLowerCase());
        domCache.optionsContainer.appendChild(btn);
      });
    }
  },

  handleSelection(btn, isCorrect) {
    if (this.state.answerLocked) return;
    this.state.answerLocked = true;

    const allBtns = document.querySelectorAll('.option-btn');
    allBtns.forEach(b => b.style.pointerEvents = 'none');

    const { domCache, testSequence, testIndex } = this.state;
    const currentWord = testSequence[testIndex];
    if (typeof sharedState.recordWordMastery === 'function' && currentWord) {
      sharedState.recordWordMastery(currentWord, isCorrect);
    }

    if (isCorrect) {
      btn.classList.add('correct');
      if (domCache.feedbackEl) {
        domCache.feedbackEl.textContent = 'Excellent!';
        domCache.feedbackEl.className = 'feedback success';
      }
      if (typeof AudioManager !== 'undefined') AudioManager.play('success');

      this.state.stageScore += 10;
      this.updateScoreboard(10, btn);

      // Snappy auto-advance: green flash + score floater, then proceed automatically
      setTimeout(() => {
        this.state.testIndex++;
        if (this.state.testIndex < this.state.testSequence.length) {
          this.renderQuestion();
        } else {
          this.finishStage();
        }
      }, 750);
      return;
    } else {
      btn.classList.add('wrong');
      if (domCache.feedbackEl) {
        domCache.feedbackEl.textContent = 'Incorrect word.';
        domCache.feedbackEl.className = 'feedback error';
      }
      if (typeof AudioManager !== 'undefined') AudioManager.play('error');

      allBtns.forEach(b => {
        if (b.textContent.trim().toLowerCase() === testSequence[testIndex].toLowerCase()) {
          b.classList.add('correct');
        }
      });
    }

    if (domCache.nextBtn) {
      domCache.nextBtn.style.display = 'block';
      if (testIndex < testSequence.length - 1) {
        domCache.nextBtn.textContent = 'Next Word →';
        domCache.nextBtn.className = 's6-next-btn';
      } else {
        domCache.nextBtn.textContent = 'Complete Stage 🏆 →';
        domCache.nextBtn.className = 's6-next-btn gold';
      }
      domCache.nextBtn.focus();
    }
  },

  updateScoreboard(amount, refElement) {
    this.state.gameData.score = (this.state.gameData.score || 0) + amount;
    if (this.state.domCache.scoreEl) {
      this.state.domCache.scoreEl.textContent = this.state.gameData.score;
    }

    const rect = refElement.getBoundingClientRect();
    const floater = document.createElement('div');
    floater.className = 'floating-point';
    floater.textContent = `+${amount}`;
    floater.style.left = `${rect.left + rect.width / 2}px`;
    floater.style.top = `${rect.top - 20}px`;
    document.body.appendChild(floater);
    setTimeout(() => floater.remove(), 1000);
  },

  finishStage() {
    sharedState.save(this.state.gameData);
    if (typeof AudioManager !== 'undefined') AudioManager.play('success');

    sharedState.showStageScoreThen('stage5', 'Stage 5: Match Terms to Meanings', this.state.stageScore, () => {
      if (typeof window.navigateWithTransition === 'function') navigateWithTransition('08b_stage6b_meaning_dropdown.html');
      else window.location.href = '08b_stage6b_meaning_dropdown.html';
    });
  }
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => Stage5Controller.init());
} else {
  Stage5Controller.init();
}
