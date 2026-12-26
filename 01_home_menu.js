// =====================================================================
// FILE: 01_home_menu.js (The Crossroad)
// =====================================================================
// This is the Main Menu lobby. From here, you pick which hallway to walk down.

document.addEventListener('DOMContentLoaded', () => {
  // 1. Initialize & Security Check
  if (typeof initModal === 'function') initModal();

  const gameData = sharedState.load();
  if (!gameData.username) {
    navigate('index.html');
    return;
  }

  // 2. Display Username & Warm Greeting
  const usernameEl = document.getElementById('home-username');
  if (usernameEl) usernameEl.textContent = gameData.username;

  let _greetTimer = null;

  function stopVoice() {
    if (_greetTimer) {
      clearTimeout(_greetTimer);
      _greetTimer = null;
    }
    if (typeof VoiceManager !== 'undefined') {
      try { VoiceManager.stop(); } catch (_) {}
    }
  }

  function speakGreeting() {
    if (_greetTimer) {
      clearTimeout(_greetTimer);
      _greetTimer = null;
    }
    if (typeof VoiceManager === 'undefined') return;
    if (typeof AudioManager !== 'undefined') {
      try { AudioManager.init(); } catch (_) {}
    }
    const safeName = String(gameData.username || 'Scholar').trim();
    VoiceManager.speak(`Welcome to the six in one STEM dictionary mastery game, ${safeName}! Click your preference.`, {
      force: true,
      rate: 0.94,
      pitch: 1.04
    });
  }

  const greetBtn = document.getElementById('home-greet-btn');
  if (greetBtn) {
    greetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      speakGreeting();
    });
  }

  // Greet the user shortly after menu loads (matches the celebrations page feel)
  _greetTimer = setTimeout(speakGreeting, 350);

  // 3. Navigation Helper
  function navigate(url) {
    stopVoice();
    if (typeof window.navigateWithTransition === 'function') navigateWithTransition(url);
    else window.location.href = url;
  }

  // 4. Standard Navigation Buttons
  const routes = {
    'profile-btn': 'module_profile.html',
    'about-btn': 'module_about.html',
    'contributors-btn': 'module_contributors.html'
  };

  for (const [id, url] of Object.entries(routes)) {
    const btn = document.getElementById(id);
    if (btn) btn.addEventListener('click', () => navigate(url));
  }

  // Stop greeting voice when opening the external STEM Dictionary
  const libraryBtn = document.getElementById('library-btn');
  if (libraryBtn) {
    libraryBtn.addEventListener('click', () => stopVoice());
  }

  // 5. Play Solo Logic — show popup first
  const playSoloBtn = document.getElementById('play-solo-btn');
  const soloOverlay = document.getElementById('solo-popup-overlay');
  const soloContinueBtn = document.getElementById('solo-popup-continue');

  if (playSoloBtn && soloOverlay) {
    playSoloBtn.addEventListener('click', () => {
      stopVoice();
      soloOverlay.classList.add('active');
      if (typeof VoiceManager !== 'undefined') {
        if (typeof AudioManager !== 'undefined') {
          try { AudioManager.init(); } catch (_) {}
        }
        VoiceManager.speak(
          'Play Solo. Play Solo means play alone or with one or two people supporting you.',
          { force: true, rate: 0.94, pitch: 1.03 }
        );
      }
    });

    // Close when clicking outside the popup
    soloOverlay.addEventListener('click', (e) => {
      if (e.target === soloOverlay) {
        soloOverlay.classList.remove('active');
        stopVoice();
      }
    });
  }

  if (soloContinueBtn) {
    soloContinueBtn.addEventListener('click', () => {
      // Wipe session data for a fresh run
      if (typeof sharedState.clearGameSession === 'function') {
        sharedState.clearGameSession(true);
      }
      navigate('02_campaign_setup.html');
    });
  }

  // 5b. Personal Study Logic — show popup first
  const personalStudyBtn = document.getElementById('personal-study-btn');
  const studyOverlay = document.getElementById('study-popup-overlay');
  const studyContinueBtn = document.getElementById('study-popup-continue');

  if (personalStudyBtn && studyOverlay) {
    personalStudyBtn.addEventListener('click', () => {
      studyOverlay.classList.add('active');
    });

    studyOverlay.addEventListener('click', (e) => {
      if (e.target === studyOverlay) {
        studyOverlay.classList.remove('active');
      }
    });
  }

  if (studyContinueBtn) {
    studyContinueBtn.addEventListener('click', () => {
      if (typeof sharedState.clearGameSession === 'function') {
        sharedState.clearGameSession(true);
      }
      navigate('02b_personal_study_setup.html');
    });
  }

  // 5c. STEM Hunt Logic — show popup first
  const wordhuntBtn = document.getElementById('wordhunt-btn');
  const huntOverlay = document.getElementById('hunt-popup-overlay');
  const huntContinueBtn = document.getElementById('hunt-popup-continue');

  if (wordhuntBtn && huntOverlay) {
    wordhuntBtn.addEventListener('click', () => {
      huntOverlay.classList.add('active');
    });

    huntOverlay.addEventListener('click', (e) => {
      if (e.target === huntOverlay) {
        huntOverlay.classList.remove('active');
      }
    });
  }

  if (huntContinueBtn) {
    huntContinueBtn.addEventListener('click', () => {
      navigate('module_word_hunt.html?v=2.0');
    });
  }

  // 6. Play Physical/Manual opens directly without a popup
  const playFriendsBtn = document.getElementById('play-friends-btn');
  const multiplayerBtn = document.getElementById('multiplayer-btn');
  const friendsOverlay = document.getElementById('friends-popup-overlay');
  const friendsContinueBtn = document.getElementById('friends-popup-continue');

  if (playFriendsBtn) {
    playFriendsBtn.addEventListener('click', () => {
      navigate('module_play_physical.html');
    });
  }

  if (friendsOverlay) {
    friendsOverlay.addEventListener('click', (e) => {
      if (e.target === friendsOverlay) {
        friendsOverlay.classList.remove('active');
      }
    });
  }

  if (friendsContinueBtn) {
    friendsContinueBtn.addEventListener('click', () => {
      friendsOverlay.classList.remove('active');
      navigate('module_play_physical.html');
    });
  }

  if (multiplayerBtn) {
    multiplayerBtn.addEventListener('click', () => {
      navigate('multiplayer_lobby.html');
    });
  }

  // 7. Purge Saved Data Logic
  const resetBtn = document.getElementById('reset-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      if (confirm("Are you sure you want to purge all saved data? This will delete your profile and score forever.")) {
        localStorage.clear();
        sessionStorage.clear();
        navigate('index.html');
      }
    });
  }

  // 8. Check for Latest Update Button
  const checkUpdateBtn = document.getElementById('check-update-btn');
  if (checkUpdateBtn) {
    checkUpdateBtn.addEventListener('click', async () => {
      const origHtml = checkUpdateBtn.innerHTML;
      checkUpdateBtn.innerHTML = '<span>⏳ Checking for updates...</span>';
      checkUpdateBtn.style.pointerEvents = 'none';

      if (typeof window.OsmosisUpdater !== 'undefined' && typeof window.OsmosisUpdater.checkUpdateManual === 'function') {
        await window.OsmosisUpdater.checkUpdateManual(checkUpdateBtn, origHtml);
      } else {
        setTimeout(() => {
          checkUpdateBtn.innerHTML = '<span>✅ Osmosis is Up to Date!</span>';
          setTimeout(() => {
            checkUpdateBtn.innerHTML = origHtml;
            checkUpdateBtn.style.pointerEvents = 'auto';
          }, 2000);
        }, 800);
      }
    });
  }
});
