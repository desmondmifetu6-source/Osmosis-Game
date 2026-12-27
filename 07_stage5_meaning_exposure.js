// =====================================================================
// FILE: 07_stage5_meaning_exposure.js (The Library Reading Room)
// =====================================================================
// This phase is simple: It's just a reading room. 
// We give the player 5 massive minutes to stare at a clean list of all 26 words 
// and their definitions, trying to memorize them before the hard tests begin.

initModal(); // Wake up the popup system
sharedState.startTimer();
const state = sharedState.load(); // Open the backpack
sharedState.updateTimerUI('timer-display');
const scoreEl = document.getElementById('current-score');
if (scoreEl) scoreEl.textContent = state.score || 0;

// Built-in Security: No backpack? Back to the lobby!
if (!state.selectedWords || state.selectedWords.length === 0) window.location.href = 'index.html';

const transitionContainer = document.getElementById('transition-container'); // The big red curtain
const revisionContainer = document.getElementById('revision-container'); // The study desk empty paper

let globalTimerInt = null; // A slot for our ticking study clock

// When they click 'Start' on the red curtain...
document.getElementById('start-btn').addEventListener('click', async () => {
  if (typeof DictionaryLogic !== 'undefined' && typeof DictionaryLogic.ensureMeanings === 'function') {
    await DictionaryLogic.ensureMeanings(state);
  }
  transitionContainer.style.display = 'none'; // Rip away the curtain
  document.getElementById('current-score').textContent = state.score || 0; // Show their current score
  startRevisionPhase(); // Start studying!
});

// Function: startRevisionPhase
// Prints the definitions on the page and starts a 5-minute countdown clock.
function startRevisionPhase() {
  revisionContainer.style.display = 'flex'; // Make the study desk visible

  const listEl = document.getElementById('rev-list'); // The blank piece of paper
  const reviseTogetherBtn = document.getElementById('revise-together-btn');

  if (reviseTogetherBtn) {
    reviseTogetherBtn.addEventListener('click', () => {
      if (typeof VoiceManager !== 'undefined') {
        VoiceManager.reviseTogether(state.selectedWords, state.meanings, reviseTogetherBtn);
      }
    });
  }

  const cancelReviseAll = () => {
    if (reviseTogetherBtn && typeof VoiceManager !== 'undefined') {
      reviseTogetherBtn.dataset.revising = 'false';
      reviseTogetherBtn.textContent = "🔊 Let's Revise Together";
      VoiceManager._reviseSessionId++;
    }
  };

  // For every single word the player collected...
  state.selectedWords.forEach(w => {
    const item = document.createElement('div'); // Make a nice box
    item.className = 'revision-item';
    let defText = state.meanings && state.meanings[w] ? state.meanings[w] : '';
    if (!defText || String(defText).startsWith("Error:")) {
      if (typeof DictionaryLogic !== 'undefined') {
        const fetched = DictionaryLogic.fetchMeaning(w);
        if (fetched && !String(fetched).startsWith("Error:")) {
          defText = fetched;
          if (!state.meanings) state.meanings = {};
          state.meanings[w] = fetched;
          sharedState.save(state);
        }
      }
    }
    const formattedDef = (typeof window.formatScienceText === 'function')
      ? window.formatScienceText(defText)
      : defText;
    // Write the bold Word, audio buttons, and scientific meaning
    item.innerHTML = `
      <div class="rev-word-header">
        <strong>${w}</strong>
        <div class="rev-audio-btns">
          <button type="button" class="rev-voice-btn rev-pronounce-btn" title="Pronounce word">🔊 Word</button>
          <button type="button" class="rev-voice-btn rev-pause-btn" title="Pause / Resume reading">⏸️ Pause</button>
          <button type="button" class="rev-voice-btn rev-def-btn" title="Read meaning aloud">📖 Meaning</button>
        </div>
      </div>
      <p class="revision-def-text"></p>
    `;
    listEl.appendChild(item); // Tape the box to the piece of paper

    const pronounceBtn = item.querySelector('.rev-pronounce-btn');
    const pauseBtn = item.querySelector('.rev-pause-btn');
    const defBtn = item.querySelector('.rev-def-btn');

    if (pronounceBtn) {
      pronounceBtn.addEventListener('click', () => {
        cancelReviseAll();
        if (pauseBtn) pauseBtn.innerHTML = '⏸️ Pause';
        if (typeof VoiceManager !== 'undefined') {
          VoiceManager.speak(w, {
            force: true,
            onend: () => { if (pauseBtn) pauseBtn.innerHTML = '⏸️ Pause'; }
          });
        }
      });
    }

    if (pauseBtn) {
      pauseBtn.addEventListener('click', () => {
        if (typeof VoiceManager !== 'undefined') {
          const isPaused = VoiceManager.togglePause();
          pauseBtn.innerHTML = isPaused ? '▶️ Resume' : '⏸️ Pause';
        }
      });
    }

    if (defBtn) {
      defBtn.addEventListener('click', () => {
        cancelReviseAll();
        if (pauseBtn) pauseBtn.innerHTML = '⏸️ Pause';
        if (typeof VoiceManager !== 'undefined') {
          VoiceManager.speak(defText, {
            force: true,
            rate: 0.95,
            onend: () => { if (pauseBtn) pauseBtn.innerHTML = '⏸️ Pause'; },
            onerror: () => { if (pauseBtn) pauseBtn.innerHTML = '⏸️ Pause'; }
          });
        }
      });
    }

    const pEl = item.querySelector('.revision-def-text');
    if (pEl) {
      if (typeof window.renderScienceText === 'function') {
        pEl.setAttribute('data-raw-content', defText);
        window.renderScienceText(pEl);
      } else {
        pEl.textContent = defText;
      }
    }
  });

  if (typeof VoiceManager !== 'undefined') {
    setTimeout(() => VoiceManager.speakRevisionPrompt(), 250);
  }

  // The clock! 300 seconds = exactly 5 minutes.
  let timeLeft = 300;
  const timeEl = document.getElementById('rev-timer'); // The visual ticking clock on screen

  // The metronome tick function
  const tick = () => {
    const min = String(Math.floor(timeLeft / 60)).padStart(2, '0');
    const sec = String(timeLeft % 60).padStart(2, '0');
    timeEl.textContent = `${min}:${sec}`;

    // If 5 minutes pass and they are still staring at the screen...
    if (timeLeft <= 0) {
      clearInterval(globalTimerInt); // Smash the metronome
      endRevisionPhase(); // Rip the paper away!
    }
    timeLeft--; // Subtract 1 second
  };

  tick(); // Tick once manually
  globalTimerInt = setInterval(tick, 1000); // Tick automatically every 1 second

  // What if the player is super smart, finishes reading in 30 seconds, and clicks the button?
  document.getElementById('start-test-btn').addEventListener('click', () => {
    clearInterval(globalTimerInt); // Smash the clock early
    endRevisionPhase(); // Move on
  });
}

// Function: endRevisionPhase
// Throws the player out of the reading room and right into Stage 5!
function endRevisionPhase() {
  if (typeof VoiceManager !== 'undefined') {
    VoiceManager.stopReviseTogether(document.getElementById('revise-together-btn'));
  }
  navigateWithTransition('08_stage6_definition_selection.html');
}
