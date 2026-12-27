// =====================================================================
// FILE: 02_campaign_setup.js (The Mission Dispenser)
// =====================================================================
// Imagine being a secret agent and getting your next top-secret mission envelope.
// This file looks at what alphabet letters you've already completed.
// It then rolls a dice to assign you a totally random Letter and Word Length 
// to hunt down next in the dictionary!

document.addEventListener('DOMContentLoaded', () => {
  // 1. Initialize & Security Check
  const gameData = sharedState.load();
  if (!gameData.username) {
    window.location.href = 'index.html';
    return;
  }

  // 2. Prepare Data State
  if (!gameData.usedLetters) gameData.usedLetters = [];
  if (!gameData.selectedWords) gameData.selectedWords = [];
  if (typeof gameData.score === 'undefined') gameData.score = 0;

  // 3. Cache DOM Elements Natively
  const setupContinueBtn = document.getElementById('setup-continue-btn');
  const setupCodeEl = document.getElementById('setup-code');
  const setupDescEl = document.getElementById('setup-desc');
  const setupStatusText = document.getElementById('setup-status-text');
  const rulesScreen = document.getElementById('rules-screen');
  const generatorScreen = document.getElementById('generator-screen');
  const rulesContinueBtn = document.getElementById('rules-continue-btn');
  const rulesReplayBtn = document.getElementById('rules-replay-btn');
  const setupReplayBtn = document.getElementById('setup-replay-btn');

  let _activeCipherInterval = null;
  let _lastAssignmentSpeech = '';
  let _rulesSpeakTimer = null;

  function stopVoice() {
    if (_rulesSpeakTimer) {
      clearTimeout(_rulesSpeakTimer);
      _rulesSpeakTimer = null;
    }
    if (typeof VoiceManager !== 'undefined') {
      try { VoiceManager.stop(); } catch (_) {}
    }
  }

  function speakText(text) {
    if (!text || typeof VoiceManager === 'undefined') return;
    if (typeof AudioManager !== 'undefined') {
      try { AudioManager.init(); } catch (_) {}
    }
    VoiceManager.speak(text, {
      force: true,
      rate: 0.94,
      pitch: 1.03
    });
  }

  function speakRules() {
    const msg = 'Stage 1: Word Selection. Selection: Words are selected randomly with alphabets and numbers, alpha-numeric. Logic: The letter indicates the section of the dictionary, and the number indicates the word length. Your goal: Identify and select the target word from the projected list as fast as possible.';
    speakText(msg);
  }

  // 4. Navigation Helper
  function navigate(url) {
    stopVoice();
    if (typeof window.navigateWithTransition === 'function') navigateWithTransition(url);
    else window.location.href = url;
  }

  function syncGameDataFromStorage() {
    const latest = sharedState.load();
    Object.keys(latest).forEach((key) => {
      gameData[key] = latest[key];
    });
    if (!gameData.usedLetters) gameData.usedLetters = [];
    if (!gameData.selectedWords) gameData.selectedWords = [];
    if (typeof gameData.score === 'undefined') gameData.score = 0;
  }

  function stopShuffle() {
    if (_activeCipherInterval) {
      clearInterval(_activeCipherInterval);
      _activeCipherInterval = null;
    }
  }

  function showGeneratorAndRun() {
    stopVoice();
    syncGameDataFromStorage();
    if (rulesScreen) rulesScreen.style.display = 'none';
    if (generatorScreen) generatorScreen.style.display = 'block';
    if (setupContinueBtn) setupContinueBtn.style.display = 'none';
    if (setupReplayBtn) setupReplayBtn.style.display = 'none';
    runSelectionAlgorithm();
  }

  if (rulesReplayBtn) {
    rulesReplayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      speakRules();
    });
  }

  if (setupReplayBtn) {
    setupReplayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      speakText(_lastAssignmentSpeech);
    });
  }

  // 5. Route Flow Control
  // If they have played before, skip rules and go straight to generator
  if (gameData.usedLetters && gameData.usedLetters.length > 0) {
    showGeneratorAndRun();
  } else {
    // Read Stage 1 instructions aloud shortly after page load
    _rulesSpeakTimer = setTimeout(() => {
      _rulesSpeakTimer = null;
      speakRules();
    }, 350);
    // Wait for them to read rules and click Proceed
    if (rulesContinueBtn) {
      rulesContinueBtn.addEventListener('click', showGeneratorAndRun);
    } else {
      showGeneratorAndRun(); // Fallback if button missing
    }
  }

  // Re-run when browser restores this page from cache (2nd letter, 3rd letter, etc.)
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    if (gameData.usedLetters && gameData.usedLetters.length > 0) {
      showGeneratorAndRun();
    }
  });

  window.addEventListener('pagehide', () => {
    stopShuffle();
    stopVoice();
  });

  // Setup continue button routes to stage 1
  if (setupContinueBtn) {
    setupContinueBtn.addEventListener('click', () => navigate('03_stage1_word_selection.html'));
  }

  // 6. Core Selection Algorithm (from committed git version)
  function runSelectionAlgorithm() {
    syncGameDataFromStorage();
    stopShuffle();

    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const availableLetters = alphabet.split('').filter(l => !gameData.usedLetters.includes(l));

    // If we ran out of alphabet letters, they beat all sections! Move to Stage 2.
    if (availableLetters.length === 0) {
      navigate('04_stage2_word_fillin.html');
      return;
    }

    if (setupStatusText) setupStatusText.textContent = "Shuffling ...";

    // Start a rapid shuffle animation to build suspense
    let counter = 0;
    _activeCipherInterval = setInterval(() => {
      const randChar = availableLetters[Math.floor(Math.random() * availableLetters.length)];
      const randLength = Math.floor(Math.random() * 8) + 4; // Between 4 and 11

      if (setupCodeEl) setupCodeEl.textContent = `${randLength},${randChar}`;
      counter++;

      // After 30 shuffles (about 1.5 seconds), finalize the assignment
      if (counter > 30) {
        stopShuffle();
        finalizeAssignment(availableLetters);
      }
    }, 50);
  }

  // 7. Finalize The Word Length & Letter
  function finalizeAssignment(availableLetters) {
    // Pick the letter
    gameData.letter = availableLetters[Math.floor(Math.random() * availableLetters.length)];
    gameData.usedLetters.push(gameData.letter);
    gameData.letters = [gameData.letter]; // Keeping for backwards compatibility

    // Fetch words for this letter to determine an appropriate length
    if (typeof window.STEMDictionary === 'undefined') {
      if (typeof showModal === 'function') {
        showModal('Error', 'Dictionary offline. Please refresh the page.');
      } else {
        alert("CRITICAL ERROR: Dictionary failed to load.");
      }
      return; // Stop the game from breaking further!
    }

    let possibleWords = window.STEMDictionary.getWordsByLetter(gameData.letter)
      .filter(w => w.definition && w.definition.trim() !== "")
      .map(w => w.word);

    // Cooldown Logic: Don't repeat words played globally in the last 3 days
    const globalUsedRaw = JSON.parse(localStorage.getItem('osmosis_global_used_words')) || [];
    const now = Date.now();
    const cooldownMs = 3 * 24 * 60 * 60 * 1000;

    const onCooldown = globalUsedRaw
      .map(item => typeof item === 'string' ? { word: item.toLowerCase(), time: now } : item)
      .filter(item => (now - item.time) < cooldownMs)
      .map(i => i.word);

    let freshWords = possibleWords.filter(w => !onCooldown.includes(w.toLowerCase()));

    // If somehow all words are on cooldown, ignore cooldown and use all words
    if (freshWords.length === 0) freshWords = possibleWords;
    possibleWords = freshWords;

    // Prefer solid single-token STEM terms (no spaces) so length matches what players expect.
    // Letter-count ignores spaces/hyphens/punctuation: "brain" = 5, "a fortiori" = 9.
    const countLetters = (word) =>
      (typeof DictionaryLogic !== 'undefined' && DictionaryLogic.countLetters)
        ? DictionaryLogic.countLetters(word)
        : String(word || '').replace(/[^a-zA-Z]/g, '').length;

    const solidWords = possibleWords.filter((w) => !/\s/.test(w) && countLetters(w) >= 4 && countLetters(w) <= 11);
    const lengthPool = solidWords.length > 0
      ? solidWords
      : possibleWords.filter((w) => countLetters(w) >= 4 && countLetters(w) <= 11);

    if (lengthPool.length > 0) {
      const chosenWord = lengthPool[Math.floor(Math.random() * lengthPool.length)];
      gameData.length = countLetters(chosenWord);
    } else if (possibleWords.length > 0) {
      const chosenWord = possibleWords[Math.floor(Math.random() * possibleWords.length)];
      gameData.length = countLetters(chosenWord) || 7;
    } else {
      gameData.length = 7; // Fallback
    }

    gameData.wordsPool = possibleWords;

    // Play Success Sound & Save State
    if (typeof AudioManager !== 'undefined') AudioManager.play('success');
    sharedState.save(gameData);

    // Update UI with final assignment
    if (setupStatusText) setupStatusText.textContent = "ASSIGNMENT GENERATOR";
    if (setupCodeEl) setupCodeEl.innerHTML = `<span style="animation: pulse 1s ease-in-out;">${gameData.length},${gameData.letter}</span>`;
    if (setupDescEl) {
      setupDescEl.innerHTML = `
        <span class="setup-implies-label">This implies</span>
        <span class="setup-implies-body">Select one word starting with <strong>${gameData.letter}</strong> that is exactly <strong>${gameData.length}</strong> letters long.</span>
        <span class="setup-implies-breakdown">
          <strong>${gameData.length}</strong> = Word length (${gameData.length} letters) &bull; <strong>${gameData.letter}</strong> = Starting letter
        </span>
      `;
    }

    if (setupContinueBtn) {
      setupContinueBtn.style.display = 'block';
      setupContinueBtn.textContent = 'Continue';
    }

    _lastAssignmentSpeech = `Your assignment is ${gameData.length}, ${gameData.letter}. This implies: select one word starting with the letter ${gameData.letter} that is exactly ${gameData.length} letters long.`;
    if (setupReplayBtn) setupReplayBtn.style.display = 'inline-flex';
    speakText(_lastAssignmentSpeech);
  }
});
