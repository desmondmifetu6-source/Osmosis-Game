// =====================================================================
// FILE: core_shared_state.js (The World Builder)
// =====================================================================
// Imagine playing a video game where your score gets wiped out 
// every time you go to the next level. That would be terrible! 
// This file is responsible for remembering everything about you
// as you travel between the different web pages (stages) of Osmosis.

/**
 * sharedState: The Game's Backpack
 * We use something called 'sessionStorage' here. Think of sessionStorage 
 * as a temporary backpack that the browser wears. When you close the 
 * tab, the backpack gets thrown away. But while you are playing, 
 * we can put variables (like score) inside the backpack to carry them around!
 */
const sharedState = {

  // Function: load
  // When we need to look in the backpack to grab our stats, we call 'load()'.
  load: function () {
    // We open the backpack and look for 'gameState'.
    // If we find it, we read it. If it's completely empty (||), we create a brand new, empty save file!
    const state = JSON.parse(sessionStorage.getItem('gameState')) || {
      username: '', letters: [], length: 0, wordsPool: [],
      selectedWords: [], meanings: {}, score: 0, usedLetters: [],
      startTime: null, totalTime: 0, sessionStartedAt: null, sessionEndedAt: null, stageScores: {}
    };

    // Self-Healing Engine: If definitions previously failed to load (e.g. offline dictionary glitch),
    // and STEMDictionary is now available, auto-repair the definitions immediately!
    if (state.meanings && typeof window !== 'undefined' && typeof window.STEMDictionary !== 'undefined') {
      let repaired = false;
      const words = state.selectedWords && state.selectedWords.length ? state.selectedWords : Object.keys(state.meanings);
      for (const w of words) {
        if (!state.meanings[w] || (typeof state.meanings[w] === 'string' && state.meanings[w].startsWith('Error:'))) {
          if (typeof DictionaryLogic !== 'undefined' && typeof DictionaryLogic.fetchMeaning === 'function') {
            const fresh = DictionaryLogic.fetchMeaning(w);
            if (fresh && !fresh.startsWith('Error:')) {
              state.meanings[w] = fresh;
              repaired = true;
            }
          }
        }
      }
      if (repaired) {
        sessionStorage.setItem('gameState', JSON.stringify(state));
      }
    }

    return state;
  },

  // Function: save
  // When we earn points or learn new words, we need to put the new info back into the backpack.
  save: function (state) {
    // JSON.stringify is like squishing all your data into a flat piece of paper 
    // so it fits inside the backpack cleanly.
    sessionStorage.setItem('gameState', JSON.stringify(state));
  },

  // Function: clearGameSession
  // Wipes all game-specific progress (score, timers, word pools) from sessionStorage.
  // By default, preserves user profile information (username and avatar) so they stay logged in.
  // Clears stale multiplayer flags unless keepMultiplayer is explicitly true.
  clearGameSession: function (keepUserAndAvatar = true, keepMultiplayer = false) {
    let username = '';
    let avatar = '🤓';
    let multiplayerMode = false;
    let currentRoomId = null;

    if (keepUserAndAvatar) {
      const state = this.load();
      username = state.username || localStorage.getItem('osmosis_user') || '';
      avatar = state.avatar || localStorage.getItem('osmosis_avatar') || '🤓';
      if (keepMultiplayer) {
        multiplayerMode = state.multiplayerMode || false;
        currentRoomId = state.currentRoomId || null;
      }
    }

    const cleanState = {
      username: username,
      avatar: avatar,
      letters: [],
      length: 0,
      wordsPool: [],
      selectedWords: [],
      meanings: {},
      score: 0,
      usedLetters: [],
      startTime: null,
      totalTime: 0,
      sessionStartedAt: null,
      sessionEndedAt: null,
      stageScores: {},
      multiplayerMode: multiplayerMode,
      currentRoomId: currentRoomId
    };

    this.save(cleanState);
    sessionStorage.removeItem('osmosis_saved_result');
    sessionStorage.removeItem('osmosis_stage8_state');
    if (!keepMultiplayer) {
      sessionStorage.removeItem('mp_final_results');
    }
  },

  // Function: startTimer
  // This is a stopwatch that starts ticking the moment a level begins.
  startTimer: function () {
    const state = this.load(); // Grab the backpack
    if (!state.sessionStartedAt) {
      state.sessionStartedAt = Date.now(); // Record exactly what time it is right now
    }
    state.sessionEndedAt = null;

    // If the stopwatch hasn't started yet...
    if (!state.startTime) {
      state.startTime = Date.now(); // Click the stopwatch button!
      this.save(state); // Put it back in the backpack
    }
  },

  // Function: stopTimer
  // Stops the stopwatch when you finish the stage to see how long you took.
  stopTimer: function () {
    const state = this.load();
    if (state.startTime) {
      const now = Date.now();
      // Add the time you just spent onto your total playtime.
      state.totalTime += (now - state.startTime);
      state.startTime = null; // Reset the current stage timer
      state.sessionEndedAt = now;
      this.save(state);
    }
  },

  // Function: getFormattedTime
  // Computers count time in milliseconds (thousands of a second). 
  // Humans don't read time like that. This converts "65000 milliseconds" into "1:05" (1 minute, 5 secs).
  getFormattedTime: function (ms) {
    const totalSeconds = Math.floor(ms / 1000); // Chop off the milliseconds
    const minutes = Math.floor(totalSeconds / 60); // Find out how many full minutes fit 
    const seconds = totalSeconds % 60; // Find the leftover seconds
    // The padStart(2, '0') makes sure it says "1:05" instead of "1:5".
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
  },

  // Function: formatDateTime
  // Converts computer timestamp numbers into a human-readable calendar date.
  formatDateTime: function (ts) {
    if (!ts) return 'N/A';
    return new Date(ts).toLocaleString();
  },

  // Function: recordStageScore
  // Think of this like a report card. It records exactly how you did on a specific test.
  recordStageScore: function (stageKey, stageLabel, score) {
    const state = this.load();
    if (!state.stageScores || typeof state.stageScores !== 'object') state.stageScores = {};

    // Calculate elapsed time for this stage and add to totalTime
    if (state.startTime) {
      const now = Date.now();
      state.totalTime += (now - state.startTime);
      state.startTime = null; // Clear so it can be restarted by the next stage
    }

    // We create a new folder for the specific stage, saving your score and the time you finished it.
    state.stageScores[stageKey] = {
      label: stageLabel || stageKey,
      score: Number(score) || 0,
      at: Date.now()
    };
    this.save(state);

    // Multiplayer Reporting: If we are in a battle, tell the server!
    this.syncScore();
  },

  recordWordMastery: function (word, isCorrect) {
    if (!word) return;
    try {
      const key = String(word).trim().toLowerCase();
      if (!key) return;
      const store = JSON.parse(localStorage.getItem('osmosis_word_mastery')) || {};
      const entry = store[key] || { word: String(word).trim(), correct: 0, wrong: 0, lastAt: 0 };
      if (isCorrect) entry.correct += 1;
      else entry.wrong += 1;
      entry.lastAt = Date.now();
      store[key] = entry;
      localStorage.setItem('osmosis_word_mastery', JSON.stringify(store));
    } catch (_) {}
  },

  recordSessionResult: function (gameData) {
    if (!gameData) return;
    try {
      if (sessionStorage.getItem('osmosis_saved_result')) return;
      const score = Number(gameData.score) || 0;
      const words = Array.isArray(gameData.selectedWords) ? gameData.selectedWords : [];
      if (words.length === 0 && score === 0) return;

      const currentTotal = parseInt(localStorage.getItem('osmosis_total_score'), 10) || 0;
      localStorage.setItem('osmosis_total_score', String(currentTotal + score));

      const history = JSON.parse(localStorage.getItem('osmosis_history')) || [];
      history.push({
        date: new Date().toLocaleDateString(),
        at: Date.now(),
        score,
        time: Number(gameData.totalTime) || 0,
        words
      });
      // Keep last 50 runs so localStorage stays lean
      if (history.length > 50) history.splice(0, history.length - 50);
      localStorage.setItem('osmosis_history', JSON.stringify(history));
      sessionStorage.setItem('osmosis_saved_result', 'true');
    } catch (_) {}
  },

  getSocketServerUrl: function () {
    return undefined;
  },

  escapeHTML: function (str) {
    return String(str || '').replace(/[&<>'"]/g, tag => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      "'": '&#39;',
      '"': '&quot;'
    }[tag] || tag));
  },

  getClientId: function () {
    try {
      let id = sessionStorage.getItem('osmosis_client_id');
      if (!id) {
        id = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
          ? crypto.randomUUID()
          : `c-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        sessionStorage.setItem('osmosis_client_id', id);
      }
      return id;
    } catch (_) {
      return '';
    }
  },

  getCurrentStageNumber: function () {
    const f = (window.location.pathname.split('/').pop() || '').toLowerCase();
    if (f.includes('02_campaign_setup') || f.includes('03_stage1')) return 1;
    if (f.includes('04_stage2')) return 2;
    if (f.includes('05_stage3')) return 3;
    if (f.includes('06_stage4')) return 4;
    if (f.includes('07_stage5')) return 5;
    if (f.includes('08_stage6') || f.includes('08b_stage6b')) return 6;
    if (f.includes('10_stage8') || f.includes('10b_stage8') || f.includes('results')) return 8;
    return 1;
  },

  syncScore: function () {
    const state = this.load();
    if (state.multiplayerMode && state.currentRoomId) {
      this.reportScoreToServer(state.currentRoomId, state.score || 0);
    }
  },

  reportScoreToServer: function (roomId, score) {
    if (typeof io === 'undefined' || !roomId) return;
    const state = this.load();
    if (!this.socket) {
      this.socket = io();
    }
    this.socket.off('leaderboard_update');
    this.socket.on('leaderboard_update', (data) => {
      if (data && Array.isArray(data.players)) this.renderLeaderboard(data.players);
    });

    const elapsed = (state.totalTime || 0) + (state.startTime ? Math.max(0, Date.now() - state.startTime) : 0);
    const isResults = window.location.pathname.includes('results.html') || window.location.pathname.includes('10b_stage8_complete');

    this.socket.emit('update_score', {
      roomId: roomId,
      clientId: this.getClientId(),
      score: Number(score) || 0,
      username: state.username || localStorage.getItem('osmosis_user') || 'Guest',
      avatar: state.avatar || localStorage.getItem('osmosis_avatar') || '🤓',
      time: elapsed,
      words: Array.isArray(state.selectedWords) ? state.selectedWords : [],
      meanings: (state.meanings && typeof state.meanings === 'object') ? state.meanings : {},
      currentStage: this.getCurrentStageNumber(),
      isFinished: isResults
    });
  },

  leaveMultiplayerRoom: function () {
    const state = this.load();
    if (state.currentRoomId && this.socket) {
      try {
        this.socket.emit('leave_room', {
          roomId: state.currentRoomId,
          clientId: this.getClientId(),
          username: state.username || localStorage.getItem('osmosis_user') || 'Guest'
        });
      } catch (_) {}
    }
    state.multiplayerMode = false;
    state.currentRoomId = null;
    this.save(state);
    const el = document.getElementById('mp-leaderboard');
    if (el) el.remove();
  },

  initMultiplayer: function () {
    const path = (window.location.pathname || '').toLowerCase();
    // Dedicated lobby and results pages manage their own sockets cleanly
    if (path.includes('multiplayer_lobby') || path.includes('multiplayer_results')) return;

    const state = this.load();
    if (!(state.multiplayerMode && state.currentRoomId && typeof io !== 'undefined')) return;

    if (!this.socket) {
      this.socket = io();
    }

    const joinAndSync = () => {
      const latest = this.load();
      if (!(latest.multiplayerMode && latest.currentRoomId)) return;
      this.socket.emit('join_room', {
        roomId: latest.currentRoomId,
        clientId: this.getClientId(),
        username: latest.username || localStorage.getItem('osmosis_user') || 'Guest',
        avatar: latest.avatar || localStorage.getItem('osmosis_avatar') || '🤓'
      });
      this.reportScoreToServer(latest.currentRoomId, latest.score || 0);
    };

    this.socket.off('leaderboard_update');
    this.socket.on('leaderboard_update', (data) => {
      if (data && Array.isArray(data.players)) this.renderLeaderboard(data.players);
    });

    this.socket.off('player_left');
    this.socket.on('player_left', (data) => {
      if (data && Array.isArray(data.players)) this.renderLeaderboard(data.players);
    });

    this.socket.off('connect', this._mpReconnectHandler);
    this._mpReconnectHandler = joinAndSync;
    this.socket.on('connect', this._mpReconnectHandler);

    if (this.socket.connected) joinAndSync();

    this.socket.off('error_message');
    this.socket.on('error_message', (msg) => console.warn('MP Notice:', msg));
  },

  renderLeaderboard: function (players) {
    if (!Array.isArray(players)) return;
    const isResultsPage = window.location.pathname.includes('results.html');
    const isHome = window.location.pathname.includes('home_menu.html') || window.location.pathname.endsWith('/');
    const isLobby = window.location.pathname.includes('multiplayer_lobby');

    if (isResultsPage || isHome || isLobby) {
      const existing = document.getElementById('mp-leaderboard');
      if (existing) existing.remove();
      return;
    }

    let el = document.getElementById('mp-leaderboard');
    if (!el) {
      el = document.createElement('div');
      el.id = 'mp-leaderboard';
      el.style.cssText = [
        'position:fixed',
        'top:3.8rem',
        'left:1rem',
        'background:rgba(255,252,246,0.82)',
        'backdrop-filter:blur(16px)',
        '-webkit-backdrop-filter:blur(16px)',
        'padding:10px 14px',
        'border-radius:14px',
        'border:1px solid rgba(110,74,38,0.2)',
        'box-shadow:0 8px 24px rgba(58,36,14,0.14)',
        'z-index:9400',
        'min-width:155px',
        'max-width:210px',
        'font-family:var(--font-main, Inter, sans-serif)',
        'pointer-events:none',
        'color:#271a0e'
      ].join(';');
      document.body.appendChild(el);
    }

    const myClientId = this.getClientId();
    const myName = this.load().username || localStorage.getItem('osmosis_user') || '';
    const sorted = [...players].sort((a, b) => {
      const ds = (b.score || 0) - (a.score || 0);
      return ds !== 0 ? ds : (a.time || 0) - (b.time || 0);
    });

    el.innerHTML = `<div style="margin:0 0 6px 0; font-size:0.65rem; font-weight:800; letter-spacing:1px; text-transform:uppercase; color:#664c34; border-bottom:1px solid rgba(110,74,38,0.14); padding-bottom:4px;">Live Standings</div>`;
    sorted.forEach((p, i) => {
      const isMe = p.clientId ? p.clientId === myClientId : p.name === myName;
      const div = document.createElement('div');
      div.style.cssText = `
        display:flex; justify-content:space-between; align-items:center; gap:8px;
        margin-bottom:3px; font-size:0.78rem;
        ${isMe ? 'color:#17345e; font-weight:800;' : 'color:#4a3522; font-weight:600;'}
      `;
      const escapedAvatar = this.escapeHTML(p.avatar || '🤓');
      const escapedName = this.escapeHTML(p.name || 'Guest');
      div.innerHTML = `
        <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${i + 1}. ${escapedAvatar} ${escapedName}</span>
        <span style="font-variant-numeric:tabular-nums; font-weight:800;">${Number(p.score) || 0}</span>
      `;
      el.appendChild(div);
    });
  },

  // Function: showStageScoreThen
  // When you beat a level, this magically teleports you to the next level seamlessly without a popup.
  showStageScoreThen: function (stageKey, stageLabel, score, onContinue) {
    this.recordStageScore(stageKey, stageLabel, score); // Update report card
    if (typeof onContinue === 'function') onContinue();
  },

  // Function: ensureGlobalTimer
  // If the screen doesn't have a clock visible, this physically builds a clock onto the webpage using code!
  ensureGlobalTimer: function () {
    let el = document.getElementById('global-game-timer');
    if (!el) {
      el = document.createElement('div'); // Create a new empty internet box (div)
      el.id = 'global-game-timer'; // Slap a nametag on it so we can find it later
      document.body.appendChild(el); // Stick it to the body of the webpage
    }
    return el;
  },

  // Function: updateTimerUI
  // This is the animated ticking clock you see on the screen.
  updateTimerUI: function (elementId = 'global-game-timer') {
    if (this._timerLoopId) {
      cancelAnimationFrame(this._timerLoopId);
      this._timerLoopId = null;
    }

    const el = elementId === 'global-game-timer' ? this.ensureGlobalTimer() : document.getElementById(elementId);
    if (!el) return;

    const update = () => {
      const state = this.load();
      if (!state.startTime) {
        this._timerLoopId = null;
        return;
      }
      const now = Date.now();
      const currentElapsed = state.totalTime + (now - state.startTime);
      el.textContent = this.getFormattedTime(currentElapsed); // Update the text on screen
      this._timerLoopId = requestAnimationFrame(update);
    };

    const state = this.load();
    if (state.startTime) {
      this._timerLoopId = requestAnimationFrame(update);
    }
  },
};

// Auto-init multiplayer if needed on page load
if (typeof window !== 'undefined') {
  window.addEventListener('load', () => sharedState.initMultiplayer());
}

// =====================================================================
// AudioManager: The Sound Effects Department
// =====================================================================
// Synthesizes rich audio live in-browser: fanfares, funny boings, page warps & gems!
const AudioManager = {
  ctx: null,

  init: function () {
    if (!this.ctx) {
      try {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AudioContext();
      } catch (err) { }
    }
  },

  vibrate: function (pattern) {
    // Telegram Mini App Haptics
    if (window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.HapticFeedback) {
      try {
        const haptic = window.Telegram.WebApp.HapticFeedback;
        if (pattern === 'error' || (Array.isArray(pattern) && pattern.length === 3)) {
          haptic.notificationOccurred('error');
        } else if (pattern === 'success' || pattern === 'levelup') {
          haptic.notificationOccurred('success');
        } else {
          haptic.impactOccurred('light');
        }
      } catch (e) { }
    }
    // Standard Web Vibration API
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(pattern);
      } catch (e) { }
    }
  },

  play: function (type) {
    try {
      this._playInternal(type);
    } catch (err) {
      // Never let audio glitches block Submit / Continue clicks
    }
  },

  _playInternal: function (type) {
    this.init(); // Guarantee audio context exists
    if (type === 'click') this.vibrate(10);
    else if (type === 'chip') this.vibrate(15);
    else if (type === 'success') this.vibrate([25, 35, 45, 35, 60]);
    else if (type === 'error') this.vibrate([50, 40, 50]);
    else if (type === 'levelup') this.vibrate([35, 50, 35, 50, 90]);
    else if (type === 'gem') this.vibrate([15, 25, 15]);
    else if (type === 'fanfare') this.vibrate([40, 50, 40, 50, 40, 60, 120]);

    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      try { this.ctx.resume(); } catch (e) { }
    }

    const now = this.ctx.currentTime;

    switch (type) {
      case 'fanfare': {
        // Triumphant "Pa-na-na-na-na-naaa!" Victory Trumpet Fanfare
        // Notes: G4 (392Hz), C5 (523.25Hz), E5 (659.25Hz), G5 (783.99Hz), E5 (659.25Hz), G5 (783.99Hz)
        const notes = [
          { freq: 392.00, start: 0.00, duration: 0.09, vol: 0.25 }, // Pa
          { freq: 523.25, start: 0.10, duration: 0.09, vol: 0.27 }, // Na
          { freq: 659.25, start: 0.20, duration: 0.09, vol: 0.29 }, // Na
          { freq: 783.99, start: 0.30, duration: 0.16, vol: 0.30 }, // Na
          { freq: 659.25, start: 0.48, duration: 0.10, vol: 0.27 }, // Na
          { freq: 783.99, start: 0.60, duration: 0.65, vol: 0.35 }  // NAAAA!
        ];

        notes.forEach(n => {
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          const filter = this.ctx.createBiquadFilter();

          osc.type = 'triangle';
          osc.frequency.setValueAtTime(n.freq, now + n.start);

          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(2800, now + n.start);

          const tStart = now + n.start;
          const tEnd = tStart + n.duration;

          // Standard Web Audio gain envelope (0.0001 prevents WebKit exponential ramp DOM exceptions)
          gain.gain.setValueAtTime(0.0001, tStart);
          gain.gain.linearRampToValueAtTime(n.vol, tStart + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);

          osc.connect(filter);
          filter.connect(gain);
          gain.connect(this.ctx.destination);

          osc.start(tStart);
          osc.stop(tEnd);
        });
        break;
      }
      case 'click': {
        // Soft futuristic glass tap (No more heavy drum thud!)
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.connect(gain); gain.connect(this.ctx.destination);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(800, now);
        osc.frequency.exponentialRampToValueAtTime(1100, now + 0.04);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);
        osc.start(now); osc.stop(now + 0.04);
        break;
      }
      case 'chip': {
        // Soft dual-tone crystal tech harmony
        [659.25, 880].forEach((freq, idx) => {
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.connect(gain); gain.connect(this.ctx.destination);
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + idx * 0.02);
          gain.gain.setValueAtTime(0.06, now + idx * 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.02 + 0.08);
          osc.start(now + idx * 0.02);
          osc.stop(now + idx * 0.02 + 0.08);
        });
        break;
      }
      case 'success': {
        // Glorious soft 3-note arpeggio chord (C5 - E5 - G5)
        [523.25, 659.25, 783.99].forEach((freq, idx) => {
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.connect(gain); gain.connect(this.ctx.destination);
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + idx * 0.07);
          gain.gain.setValueAtTime(0, now + idx * 0.07);
          gain.gain.linearRampToValueAtTime(0.18, now + idx * 0.07 + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.07 + 0.35);
          osc.start(now + idx * 0.07);
          osc.stop(now + idx * 0.07 + 0.35);
        });
        break;
      }
      case 'error': {
        // Soft, funny cartoon "boing / oopsie" sound (Gentle sine frequency bend, no harsh buzzing!)
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.connect(gain); gain.connect(this.ctx.destination);
        osc.type = 'sine'; // Soft pure wave
        osc.frequency.setValueAtTime(320, now);
        osc.frequency.exponentialRampToValueAtTime(200, now + 0.12);
        osc.frequency.linearRampToValueAtTime(260, now + 0.22);
        osc.frequency.exponentialRampToValueAtTime(150, now + 0.38);

        gain.gain.setValueAtTime(0.15, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
        osc.start(now); osc.stop(now + 0.38);
        break;
      }
      case 'warp': {
        // Soft futuristic ambient slide for stage transition
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.connect(gain); gain.connect(this.ctx.destination);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(300, now);
        osc.frequency.exponentialRampToValueAtTime(700, now + 0.25);
        gain.gain.setValueAtTime(0.01, now);
        gain.gain.linearRampToValueAtTime(0.12, now + 0.1);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now); osc.stop(now + 0.25);
        break;
      }
      case 'gem': {
        // Sparkling high-pitched double chime
        [1046.50, 1567.98].forEach((freq, idx) => {
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.connect(gain); gain.connect(this.ctx.destination);
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + idx * 0.08);
          gain.gain.setValueAtTime(0.15, now + idx * 0.08);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.08 + 0.25);
          osc.start(now + idx * 0.08);
          osc.stop(now + idx * 0.08 + 0.25);
        });
        break;
      }
      case 'levelup': {
        // Triumph victory trumpet fanfare
        [440, 554.37, 659.25, 880].forEach((freq, idx) => {
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.connect(gain); gain.connect(this.ctx.destination);
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(freq, now + idx * 0.1);
          gain.gain.setValueAtTime(0, now + idx * 0.1);
          gain.gain.linearRampToValueAtTime(0.25, now + idx * 0.1 + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.1 + 0.5);
          osc.start(now + idx * 0.1);
          osc.stop(now + idx * 0.1 + 0.5);
        });
        break;
      }
      case 'applause':
      case 'cheer': {
        // Synthesized crowd cheering swell + staggered realistic hand-claps (0 KB, 100% offline!)
        const duration = 3.6;
        const sampleRate = this.ctx.sampleRate;
        const noiseLen = Math.floor(sampleRate * duration);
        const noiseBuffer = this.ctx.createBuffer(1, noiseLen, sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < noiseLen; i++) {
          data[i] = Math.random() * 2 - 1;
        }

        // Layer 1: Warm crowd roar / cheer bed (bandpass-filtered noise)
        const cheerSrc = this.ctx.createBufferSource();
        cheerSrc.buffer = noiseBuffer;
        const cheerFilter = this.ctx.createBiquadFilter();
        cheerFilter.type = 'bandpass';
        cheerFilter.frequency.setValueAtTime(650, now);
        cheerFilter.frequency.linearRampToValueAtTime(1150, now + 0.9);
        cheerFilter.frequency.linearRampToValueAtTime(800, now + duration);
        cheerFilter.Q.setValueAtTime(0.7, now);

        const cheerGain = this.ctx.createGain();
        cheerGain.gain.setValueAtTime(0.0001, now);
        cheerGain.gain.linearRampToValueAtTime(0.14, now + 0.35);
        cheerGain.gain.setValueAtTime(0.13, now + 1.8);
        cheerGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

        cheerSrc.connect(cheerFilter);
        cheerFilter.connect(cheerGain);
        cheerGain.connect(this.ctx.destination);
        cheerSrc.start(now);
        cheerSrc.stop(now + duration);

        // Layer 2: Staggered hand-claps across the crowd (38 short crisp bursts)
        const clapCount = 38;
        for (let i = 0; i < clapCount; i++) {
          const t = now + 0.05 + Math.random() * (duration - 0.55);
          const clapSrc = this.ctx.createBufferSource();
          clapSrc.buffer = noiseBuffer;

          const clapFilter = this.ctx.createBiquadFilter();
          clapFilter.type = 'bandpass';
          clapFilter.frequency.setValueAtTime(1100 + Math.random() * 1400, t);
          clapFilter.Q.setValueAtTime(2.2, t);

          const clapGain = this.ctx.createGain();
          // Fade out naturally towards the end of the cheer
          const envScale = t < now + 2.2 ? 1.0 : Math.max(0.15, 1 - (t - (now + 2.2)) / 1.4);
          const peak = (0.055 + Math.random() * 0.055) * envScale;
          clapGain.gain.setValueAtTime(0.0001, t);
          clapGain.gain.linearRampToValueAtTime(peak, t + 0.008);
          clapGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.095 + Math.random() * 0.06);

          clapSrc.connect(clapFilter);
          clapFilter.connect(clapGain);
          clapGain.connect(this.ctx.destination);
          clapSrc.start(t, Math.random() * 1.2, 0.2);
        }
        break;
      }
    }
  }
};

// =====================================================================
// MusicManager: Multi-Track Playlist Engine with Auto-Ducking
// =====================================================================
// Plays real instrumental MP3 tracks from /music with:
//   - Mood playlists (menu, focus, final, victory)
//   - Seamless track & timestamp resume across page transitions
//   - Automatic ducking whenever VoiceManager speaks
//   - Clean first-gesture autoplay unlock for modern browsers
const MusicManager = {
  enabledKey: 'osmosis_music_enabled',
  baseVolume: 0.28,
  duckVolume: 0.06,
  _audio: null,
  _currentMood: null,
  _currentIndex: 0,
  _isDucked: false,
  _duckTimer: null,
  _fadeRaf: null,
  _waitingForGesture: false,
  _unlockHandler: null,

  PLAYLISTS: {
    menu: [
      'music/menu_page_tune1.mp3'
    ],
    focus: [
      'music/core_game_stages and definintion_assimilition_stages_or game intro.mp3'
    ],
    hunt: [
      'music/stem_hunt tune1.mp3'
    ],
    library: [
      'music/dictionarylibrary and about page.mp3',
      'music/possible_about_page musc.mp3'
    ],
    about: [
      'music/possible_about_page musc.mp3',
      'music/dictionarylibrary and about page.mp3'
    ],
    victory: [
      'music/hall of fame . very good there..mp3'
    ]
  },

  isEnabled: function () {
    const val = localStorage.getItem(this.enabledKey);
    return val === null ? true : val === 'true';
  },

  setEnabled: function (enabled) {
    localStorage.setItem(this.enabledKey, enabled ? 'true' : 'false');
    if (!enabled) {
      this._removeUnlockListeners();
      this.stop();
    } else {
      this.startForCurrentPage();
    }
    this._updateToggleBtn();
  },

  toggle: function () {
    const next = !this.isEnabled();
    this.setEnabled(next);
    return next;
  },

  getMoodForPage: function () {
    const f = (window.location.pathname.split('/').pop() || 'index.html').toLowerCase();
    if (f.includes('10b_stage8_complete') || f.includes('11_results') || f.includes('multiplayer_results') || f.includes('hall_of_fame')) {
      return 'victory';
    }
    if (f.includes('word_hunt') || f.includes('10_stage8_recall_test')) {
      return 'hunt';
    }
    if (f.includes('module_about') || f.includes('module_play_physical') || f.includes('module_contributors') || f.includes('module_ai_tutor')) {
      return 'about';
    }
    if (f.includes('module_library') || f.includes('module_archives') || f.includes('module_profile')) {
      return 'library';
    }
    if (f.includes('stage')) {
      return 'focus';
    }
    // Includes index.html, 01_home_menu.html, 02_campaign_setup.html, 02b_personal_study_setup.html, multiplayer_lobby.html
    return 'menu';
  },

  _saveState: function () {
    if (!this._audio || !this._currentMood) return;
    try {
      sessionStorage.setItem(`osmosis_bgm_idx_${this._currentMood}`, String(this._currentIndex));
      if (!Number.isNaN(this._audio.currentTime) && this._audio.currentTime > 0) {
        sessionStorage.setItem(`osmosis_bgm_pos_${this._currentMood}`, String(this._audio.currentTime));
      }
    } catch (_) {}
  },

  _clearSavedPos: function (mood) {
    try { sessionStorage.removeItem(`osmosis_bgm_pos_${mood}`); } catch (_) {}
  },

  _removeUnlockListeners: function () {
    this._waitingForGesture = false;
    if (this._unlockHandler) {
      ['pointerdown', 'touchstart', 'click', 'keydown'].forEach((evt) => {
        document.removeEventListener(evt, this._unlockHandler, true);
      });
      this._unlockHandler = null;
    }
  },

  _attachUnlockListeners: function () {
    if (this._waitingForGesture) return;
    this._waitingForGesture = true;
    this._unlockHandler = () => {
      this._removeUnlockListeners();
      if (this.isEnabled() && this._audio && this._audio.paused) {
        this._audio.play().then(() => this._updateToggleBtn()).catch(() => {});
      }
      this._updateToggleBtn();
    };
    ['pointerdown', 'touchstart', 'click', 'keydown'].forEach((evt) => {
      document.addEventListener(evt, this._unlockHandler, { capture: true, passive: true });
    });
  },

  _fadeTo: function (targetVol, ms = 280) {
    if (!this._audio) return;
    if (this._fadeRaf) {
      cancelAnimationFrame(this._fadeRaf);
      this._fadeRaf = null;
    }
    const audio = this._audio;
    const startVol = audio.volume;
    const clampedTarget = Math.max(0, Math.min(1, targetVol));
    if (Math.abs(clampedTarget - startVol) < 0.01) {
      try { audio.volume = clampedTarget; } catch (_) {}
      return;
    }
    const startTs = performance.now();
    const step = (now) => {
      if (this._audio !== audio) return;
      const p = Math.min(1, (now - startTs) / ms);
      try { audio.volume = startVol + (clampedTarget - startVol) * p; } catch (_) {}
      if (p < 1) {
        this._fadeRaf = requestAnimationFrame(step);
      } else {
        this._fadeRaf = null;
      }
    };
    this._fadeRaf = requestAnimationFrame(step);
  },

  _playIndex: function (mood, index, resumeTime = 0) {
    const list = this.PLAYLISTS[mood];
    if (!list || list.length === 0) return;

    const safeIdx = ((index % list.length) + list.length) % list.length;
    const src = encodeURI(list[safeIdx]);

    this.stop();
    this._currentMood = mood;
    this._currentIndex = safeIdx;
    try { sessionStorage.setItem(`osmosis_bgm_idx_${mood}`, String(safeIdx)); } catch (_) {}

    const audio = new Audio(src);
    audio.loop = list.length === 1;
    audio.preload = 'auto';
    audio.volume = this._isDucked ? this.duckVolume : this.baseVolume;

    if (resumeTime > 0) {
      audio.addEventListener('loadedmetadata', () => {
        if (this._audio === audio && Number.isFinite(audio.duration) && resumeTime < audio.duration - 1.5) {
          try { audio.currentTime = resumeTime; } catch (_) {}
        }
      }, { once: true });
    }

    audio.addEventListener('ended', () => {
      if (this._audio !== audio || !this.isEnabled()) return;
      this._clearSavedPos(mood);
      this._playIndex(mood, safeIdx + 1, 0);
    });

    // If a track fails to load, silently try the next track once
    audio.addEventListener('error', () => {
      if (this._audio === audio) {
        this._audio = null;
        if (list.length > 1 && safeIdx < list.length - 1) {
          this._playIndex(mood, safeIdx + 1, 0);
        }
      }
    }, { once: true });

    this._audio = audio;
    const playAttempt = audio.play();
    if (playAttempt && typeof playAttempt.then === 'function') {
      playAttempt
        .then(() => {
          this._removeUnlockListeners();
          this._updateToggleBtn();
        })
        .catch(() => {
          // Browser blocked autoplay until first user gesture
          this._attachUnlockListeners();
          this._updateToggleBtn();
        });
    }
  },

  startForCurrentPage: function () {
    if (typeof window === 'undefined' || !this.isEnabled()) return;
    const mood = this.getMoodForPage();
    const list = this.PLAYLISTS[mood];
    if (!list || list.length === 0) return;

    if (this._audio && this._currentMood === mood && !this._audio.paused) return;

    let savedIdx = 0;
    let savedPos = 0;
    try {
      const idxRaw = parseInt(sessionStorage.getItem(`osmosis_bgm_idx_${mood}`), 10);
      if (!Number.isNaN(idxRaw)) savedIdx = idxRaw % list.length;
      const posRaw = parseFloat(sessionStorage.getItem(`osmosis_bgm_pos_${mood}`));
      if (!Number.isNaN(posRaw) && posRaw > 0) savedPos = posRaw;
    } catch (_) {}

    this._playIndex(mood, savedIdx, savedPos);
  },

  nextTrack: function () {
    if (!this.isEnabled()) return;
    const mood = this._currentMood || this.getMoodForPage();
    const list = this.PLAYLISTS[mood];
    if (!list || list.length < 2) return;
    this._clearSavedPos(mood);
    this._playIndex(mood, this._currentIndex + 1, 0);
  },

  stop: function () {
    if (this._fadeRaf) {
      cancelAnimationFrame(this._fadeRaf);
      this._fadeRaf = null;
    }
    if (this._audio) {
      this._saveState();
      try {
        this._audio.pause();
        this._audio.src = '';
      } catch (_) {}
      this._audio = null;
    }
  },

  duck: function (shouldDuck) {
    if (this._duckTimer) {
      clearTimeout(this._duckTimer);
      this._duckTimer = null;
    }
    if (shouldDuck) {
      this._isDucked = true;
      this._fadeTo(this.duckVolume, 180);
    } else {
      // Short debounce avoids volume flicker when VoiceManager cancels & immediately re-speaks
      this._duckTimer = setTimeout(() => {
        this._isDucked = false;
        this._fadeTo(this.baseVolume, 420);
        this._duckTimer = null;
      }, 140);
    }
  },

  _updateToggleBtn: function () {
    const btn = document.getElementById('osmosis-music-toggle');
    const nextBtn = document.getElementById('osmosis-music-next');
    if (!btn) return;
    const on = this.isEnabled();
    const waiting = on && this._waitingForGesture;
    btn.textContent = on ? '🎵' : '🔇';
    btn.title = waiting ? 'Tap anywhere (or here) to start music' : (on ? 'Mute background music' : 'Play background music');
    btn.setAttribute('aria-label', btn.title);
    btn.style.opacity = on ? '0.96' : '0.58';
    btn.style.boxShadow = '0 3px 10px rgba(15,23,42,0.12)';

    if (nextBtn) {
      const mood = this._currentMood || this.getMoodForPage();
      const hasMultiple = (this.PLAYLISTS[mood] || []).length > 1;
      nextBtn.style.display = (on && hasMultiple) ? 'flex' : 'none';
    }
  },

  injectToggle: function () {
    if (typeof document === 'undefined' || !document.body) return;
    if (document.getElementById('osmosis-music-dock')) return;

    const dock = document.createElement('div');
    dock.id = 'osmosis-music-dock';
    dock.style.cssText = [
      'position:fixed',
      'bottom:16px',
      'right:16px',
      'z-index:9400',
      'display:flex',
      'align-items:center',
      'gap:6px'
    ].join(';');

    const baseBtnStyle = [
      'border-radius:999px',
      'border:1px solid rgba(30,27,75,0.16)',
      'background:rgba(255,255,255,0.85)',
      'backdrop-filter:blur(10px)',
      '-webkit-backdrop-filter:blur(10px)',
      'box-shadow:0 4px 14px rgba(15,23,42,0.14)',
      'cursor:pointer',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'transition:transform 0.15s ease, opacity 0.15s ease, box-shadow 0.25s ease',
      'touch-action:manipulation'
    ].join(';');

    const nextBtn = document.createElement('button');
    nextBtn.id = 'osmosis-music-next';
    nextBtn.type = 'button';
    nextBtn.textContent = '⏭';
    nextBtn.title = 'Next music track';
    nextBtn.setAttribute('aria-label', 'Next music track');
    nextBtn.style.cssText = `${baseBtnStyle};width:34px;height:34px;font-size:0.85rem;display:none;`;
    nextBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.nextTrack();
    });

    const toggleBtn = document.createElement('button');
    toggleBtn.id = 'osmosis-music-toggle';
    toggleBtn.type = 'button';
    toggleBtn.style.cssText = `${baseBtnStyle};width:42px;height:42px;font-size:1.1rem;`;
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.isEnabled() && this._waitingForGesture && this._audio && this._audio.paused) {
        this._removeUnlockListeners();
        this._audio.play().then(() => this._updateToggleBtn()).catch(() => {});
        return;
      }
      this.toggle();
    });

    dock.appendChild(nextBtn);
    dock.appendChild(toggleBtn);
    document.body.appendChild(dock);
    this._updateToggleBtn();
  }
};

if (typeof window !== 'undefined') {
  window.MusicManager = MusicManager;
  const saveMusic = () => MusicManager._saveState();
  window.addEventListener('pagehide', saveMusic);
  window.addEventListener('beforeunload', saveMusic);
  const bootMusic = () => {
    MusicManager.injectToggle();
    MusicManager.startForCurrentPage();
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootMusic);
  } else {
    bootMusic();
  }
}

// =====================================================================
// VoiceManager: Educational Text-to-Speech Engine
// =====================================================================
const VoiceManager = {
  synth: typeof window !== 'undefined' ? window.speechSynthesis : null,
  enabledKey: 'osmosis_voice_enabled',
  selectedVoice: null,
  _currentUtterance: null,
  _currentText: '',
  _currentOptions: null,
  _lastCharIndex: 0,
  _isPaused: false,
  _isPendingSpeak: false,
  _speakId: 0,
  _speakTimer: null,
  _chunkTimer: null,
  _resumeWatchdog: null,

  init: function () {
    if (!this.synth) return;
    if (this.selectedVoice) return;

    const findVoice = () => {
      const voices = this.synth.getVoices();
      if (!voices || voices.length === 0) return;
      // Preference: Natural, Google, British/US English voices
      this.selectedVoice = voices.find(v => (v.name.includes('Natural') || v.name.includes('Google') || v.name.includes('Samantha') || v.name.includes('Serena')) && v.lang.startsWith('en')) ||
        voices.find(v => v.lang === 'en-GB') ||
        voices.find(v => v.lang.startsWith('en')) ||
        voices[0];
    };

    findVoice();
    if (this.synth.onvoiceschanged !== undefined) {
      this.synth.onvoiceschanged = findVoice;
    }
  },

  isEnabled: function () {
    const val = localStorage.getItem(this.enabledKey);
    return val === null ? true : val === 'true';
  },

  setEnabled: function (enabled) {
    localStorage.setItem(this.enabledKey, enabled ? 'true' : 'false');
    if (!enabled) this.stop();
  },

  toggle: function () {
    const nextState = !this.isEnabled();
    this.setEnabled(nextState);
    return nextState;
  },

  cleanTextForSpeech: function (text) {
    if (!text) return '';
    return text
      .replace(/\$\$\\frac\{([^}]+)\}\{([^}]+)\}\$\$/g, '$1 over $2')
      .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '$1 over $2')
      .replace(/\\sqrt\{([^}]+)\}/g, 'square root of $1')
      .replace(/\^2\b/g, ' squared')
      .replace(/\^3\b/g, ' cubed')
      .replace(/\\pm/g, ' plus or minus ')
      .replace(/\\times/g, ' times ')
      .replace(/\\cdot/g, ' dot ')
      .replace(/\\alpha/g, ' alpha ')
      .replace(/\\beta/g, ' beta ')
      .replace(/\\gamma/g, ' gamma ')
      .replace(/\\pi/g, ' pi ')
      .replace(/\$+/g, '')
      .replace(/\\[a-zA-Z]+/g, ' ')
      .replace(/[{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  },

  _splitIntoChunks: function (text, maxLen = 160) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return [];
    if (trimmed.length <= maxLen) return [trimmed];

    const sentences = trimmed.match(/[^.!?;:]+[.!?;:]*\s*/g) || [trimmed];
    const chunks = [];
    let current = '';

    const pushPiece = (piece) => {
      const p = piece.trim();
      if (!p) return;
      if (p.length <= maxLen) {
        if (current && (current.length + 1 + p.length) > maxLen) {
          chunks.push(current);
          current = p;
        } else {
          current = current ? `${current} ${p}` : p;
        }
        return;
      }
      // Split overly long sentence on commas, then spaces
      const words = p.split(/\s+/);
      for (const word of words) {
        if (current && (current.length + 1 + word.length) > maxLen) {
          chunks.push(current);
          current = word;
        } else {
          current = current ? `${current} ${word}` : word;
        }
      }
    };

    for (const s of sentences) {
      if (s.trim().length > maxLen && s.includes(',')) {
        const clauses = s.match(/[^,]+,?\s*/g) || [s];
        clauses.forEach(pushPiece);
      } else {
        pushPiece(s);
      }
    }
    if (current) chunks.push(current);
    return chunks.length > 0 ? chunks : [trimmed];
  },

  speak: function (text, options = {}) {
    if (!this.synth) {
      if (options.onerror) options.onerror(new Error('SpeechSynthesis unavailable'));
      return;
    }
    if (!this.isEnabled() && !options.force) return;

    this.init();
    const wasSpeaking = !!(this.synth.speaking || this.synth.pending || this._isPaused || this._isPendingSpeak);
    // Stop any in-flight or paused speech and invalidate prior callbacks/timers
    this.stop();

    const cleaned = options._isContinuation ? text : this.cleanTextForSpeech(text);
    if (!cleaned) {
      if (options.onend) options.onend();
      return;
    }

    if (!options._isContinuation) {
      this._currentText = cleaned;
      this._currentOptions = options;
      this._lastCharIndex = 0;
    }

    const speakId = this._speakId;
    const chunks = this._splitIntoChunks(cleaned, 160);
    let chunkIndex = 0;
    let charOffset = 0;

    this._isPaused = false;
    this._isPendingSpeak = true;

    const speakNextChunk = () => {
      if (speakId !== this._speakId) return;

      const chunkText = chunks[chunkIndex];
      const chunkStartOffset = charOffset;
      const isLastChunk = chunkIndex >= chunks.length - 1;

      const utterance = new SpeechSynthesisUtterance(chunkText);
      this._currentUtterance = utterance; // Keep reference to prevent GC in Chrome

      if (this.selectedVoice) utterance.voice = this.selectedVoice;

      // Clear, comfortable educational pacing
      utterance.rate = options.rate || 0.92;
      utterance.pitch = options.pitch || 1.0;
      utterance.volume = options.volume || 1.0;

      utterance.onboundary = (e) => {
        if (speakId !== this._speakId) return;
        if (typeof e.charIndex === 'number' && e.charIndex > 0) {
          const absoluteIdx = chunkStartOffset + e.charIndex;
          this._lastCharIndex = options._isContinuation
            ? (this._lastCharIndex + e.charIndex)
            : absoluteIdx;
        }
      };

      utterance.onend = (e) => {
        if (speakId !== this._speakId) return;

        charOffset += chunkText.length + 1;
        if (!isLastChunk) {
          chunkIndex++;
          this._chunkTimer = setTimeout(() => {
            this._chunkTimer = null;
            speakNextChunk();
          }, 25);
          return;
        }

        this._isPaused = false;
        this._isPendingSpeak = false;
        this._currentUtterance = null;
        if (typeof MusicManager !== 'undefined') MusicManager.duck(false);
        if (options.onend) options.onend(e);
      };

      utterance.onerror = (e) => {
        if (speakId !== this._speakId) return;
        // Normal cancellation / interruption should not trigger error handlers
        if (e && (e.error === 'canceled' || e.error === 'interrupted')) {
          return;
        }
        this._isPaused = false;
        this._isPendingSpeak = false;
        this._currentUtterance = null;
        if (typeof MusicManager !== 'undefined') MusicManager.duck(false);
        if (options.onerror) options.onerror(e);
      };

      try {
        if (this.synth.paused) {
          this.synth.resume();
        }
        if (typeof MusicManager !== 'undefined') MusicManager.duck(true);
        this.synth.speak(utterance);
      } catch (err) {
        if (speakId !== this._speakId) return;
        this._isPendingSpeak = false;
        this._currentUtterance = null;
        if (typeof MusicManager !== 'undefined') MusicManager.duck(false);
        console.warn('VoiceManager speak error:', err);
        if (options.onerror) options.onerror(err);
      }
    };

    // If previous speech was cancelled, give Chrome/Safari audio thread 65ms to clear queue cleanly
    if (wasSpeaking) {
      this._speakTimer = setTimeout(() => {
        this._speakTimer = null;
        speakNextChunk();
      }, 65);
    } else {
      speakNextChunk();
    }
  },

  stop: function () {
    this._speakId++;
    this._isPaused = false;
    this._isPendingSpeak = false;
    this._currentUtterance = null;
    if (this._speakTimer) {
      clearTimeout(this._speakTimer);
      this._speakTimer = null;
    }
    if (this._chunkTimer) {
      clearTimeout(this._chunkTimer);
      this._chunkTimer = null;
    }
    if (typeof MusicManager !== 'undefined') MusicManager.duck(false);
    if (this._resumeWatchdog) {
      clearTimeout(this._resumeWatchdog);
      this._resumeWatchdog = null;
    }
    if (this.synth) {
      try {
        // Only cancel when actually speaking/pending/paused so idle Chromium never swallows the next speak()
        if (this.synth.paused) {
          this.synth.resume();
        }
        if (this.synth.speaking || this.synth.pending || this.synth.paused) {
          this.synth.cancel();
        }
      } catch (err) { }
    }
  },

  pause: function () {
    if (!this.synth) return;
    this._isPaused = true;
    try {
      this.synth.pause();
    } catch (err) { }
  },

  resume: function () {
    if (!this.synth) return;
    this._isPaused = false;

    try {
      this.synth.resume();
    } catch (err) { }

    // Chrome Watchdog: Chrome on Windows frequently fails to resume paused audio
    if (this._resumeWatchdog) clearTimeout(this._resumeWatchdog);
    this._resumeWatchdog = setTimeout(() => {
      if (this._isPaused) return; // Still paused, do nothing

      // Check if Chrome synth is stalled or frozen in paused state
      if (!this.synth.speaking || this.synth.paused) {
        try {
          if (this.synth.paused) this.synth.resume();
          if (this.synth.speaking || this.synth.pending) this.synth.cancel();
        } catch (e) { }

        // Seamlessly continue from the paused word/character
        if (this._currentText && this._lastCharIndex < this._currentText.length) {
          const remainingText = this._currentText.slice(this._lastCharIndex);
          if (remainingText.trim()) {
            const nextOpts = Object.assign({}, this._currentOptions, { _isContinuation: true });
            this.speak(remainingText, nextOpts);
          }
        }
      }
    }, 150);
  },

  togglePause: function () {
    if (!this.synth) return false;
    if (this.isPaused()) {
      this.resume();
      return false; // unpaused / playing
    } else if (this.isSpeaking()) {
      this.pause();
      return true; // paused
    }
    return false;
  },

  isPaused: function () {
    return this._isPaused || !!(this.synth && this.synth.paused);
  },

  isSpeaking: function () {
    return this._isPendingSpeak || !!(this.synth && (this.synth.speaking || this.synth.pending)) || this._isPaused;
  },

  _reviseSessionId: 0,

  stopReviseTogether: function (btnEl) {
    this._reviseSessionId++;
    this.stop();
    if (btnEl) {
      btnEl.textContent = "🔊 Let's Revise Together";
    }
  },

  speakRevisionPrompt: function () {
    this.speak("Let's revise together instead!", {
      force: true,
      rate: 0.94,
      pitch: 1.03
    });
  },

  reviseTogether: function (words, meanings, btnEl) {
    const isRunning = btnEl && btnEl.dataset.revising === 'true';
    if (isRunning) {
      btnEl.dataset.revising = 'false';
      this.stopReviseTogether(btnEl);
      return;
    }

    const list = Array.isArray(words) ? words.filter(Boolean) : [];
    const sessionId = ++this._reviseSessionId;
    if (btnEl) {
      btnEl.dataset.revising = 'true';
      btnEl.textContent = '⏹ Stop Revision';
    }

    const finishSession = () => {
      if (sessionId !== this._reviseSessionId) return;
      if (btnEl) {
        btnEl.dataset.revising = 'false';
        btnEl.textContent = "🔊 Let's Revise Together";
      }
    };

    const queue = ["Let's revise together instead!"];
    for (const w of list) {
      const rawDef = meanings && meanings[w] ? String(meanings[w]) : '';
      const cleanDef = rawDef.replace(/<\/?[^>]+(>|$)/g, ' ').replace(/\s+/g, ' ').trim();
      queue.push(cleanDef ? `${w}. ${cleanDef}` : w);
    }

    let idx = 0;
    const speakNext = () => {
      if (sessionId !== this._reviseSessionId) return;
      if (idx >= queue.length) {
        finishSession();
        return;
      }
      const line = queue[idx++];
      this.speak(line, {
        force: true,
        rate: 0.94,
        pitch: 1.02,
        onend: () => {
          if (sessionId !== this._reviseSessionId) return;
          setTimeout(speakNext, 260);
        },
        onerror: finishSession
      });
    };

    speakNext();
  }
};

if (typeof window !== 'undefined') {
  window.VoiceManager = VoiceManager;
  try {
    VoiceManager.init();
  } catch (e) {
    console.warn('VoiceManager init caught:', e);
  }
}

// =====================================================================
// Global Event Listeners (The Lookouts)
// =====================================================================

// Look out for clicks. If someone clicks a button, we make the sound engine play a "click" noise.
document.addEventListener('click', (e) => {
  AudioManager.init(); // Make sure the sound engine is awake
  if (e.target.closest('.classic-btn')) AudioManager.play('click');
  else if (e.target.closest('.word-chip')) {
    setTimeout(() => {
      // If they clicked a bad word, buzzer! Otherwise, happy chip sound.
      if (e.target.closest('.word-chip').classList.contains('wrong')) AudioManager.play('error');
      else AudioManager.play('chip');
    }, 10);
  }
});

// =====================================================================
// DictionaryLogic (The Librarian)
// =====================================================================
// This is an assistant that talks strictly to our word library (core_dictionary.js).
const DictionaryLogic = {
  _loadPromise: null,

  // Lazy-load 12MB core_dictionary.js only on stages that actually need missing definitions
  ensureLoaded: function () {
    if (typeof window === 'undefined') return Promise.resolve(false);
    if (typeof window.STEMDictionary !== 'undefined') return Promise.resolve(true);
    if (this._loadPromise) return this._loadPromise;

    this._loadPromise = new Promise((resolve) => {
      const existing = document.querySelector('script[src*="core_dictionary.js"]');
      if (existing) {
        if (typeof window.STEMDictionary !== 'undefined') return resolve(true);
        existing.addEventListener('load', () => resolve(typeof window.STEMDictionary !== 'undefined'), { once: true });
        existing.addEventListener('error', () => resolve(false), { once: true });
        return;
      }
      const s = document.createElement('script');
      s.src = 'core_dictionary.js';
      s.async = true;
      s.onload = () => resolve(typeof window.STEMDictionary !== 'undefined');
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
    return this._loadPromise;
  },

  // Ensure all selectedWords have valid definitions, lazy-loading core_dictionary.js only if needed
  ensureMeanings: async function (gameData) {
    if (!gameData || !Array.isArray(gameData.selectedWords)) return false;
    if (!gameData.meanings) gameData.meanings = {};
    const missing = gameData.selectedWords.filter(w => !gameData.meanings[w] || String(gameData.meanings[w]).startsWith('Error:'));
    if (missing.length === 0) return true;

    await this.ensureLoaded();
    let changed = false;
    for (const w of missing) {
      const def = this.fetchMeaning(w);
      if (def && !String(def).startsWith('Error:')) {
        gameData.meanings[w] = def;
        changed = true;
      }
    }
    if (changed && typeof sharedState !== 'undefined') {
      sharedState.save(gameData);
    }
    return true;
  },

  // Count only A–Z letters so spaces/hyphens in dictionary entries do not inflate length.
  // Example: "a fortiori" → 9 letters, not 10 characters.
  countLetters: function (word) {
    return String(word || '').replace(/[^a-zA-Z]/g, '').length;
  },

  // Function: fetchWords
  // You hand the librarian a Letter and a Length, and it digs through 
  // the filing cabinet to bring you matched scientific words.
  fetchWords: function (letter, length) {
    if (typeof window.STEMDictionary === 'undefined') return [];
    const words = window.STEMDictionary.getWordsByLetter(letter);
    const targetLen = Number(length);

    // We try to find words that match the exact target letter-count first, AND have a valid definition!
    let matched = words.filter(w => w.definition && w.definition.trim() !== "")
      .filter(w => this.countLetters(w.word) === targetLen)
      .map(w => w.word);

    // If the library has no words of that exact size, we just take any word under that letter with a definition.
    if (matched.length === 0) {
      matched = words.filter(w => w.definition && w.definition.trim() !== "").map(w => w.word);
    }

    // The "sort(() => 0.5 - Math.random())" is a fancy trick to shuffle the deck of words so they are in a random order!
    return [...new Set(matched)].sort(() => 0.5 - Math.random());
  },

  // Function: fetchMeaning
  // You give the librarian a word, and it hands you back the scientific definition.
  fetchMeaning: function (word) {
    if (!word || typeof window.STEMDictionary === 'undefined') return "Error: Dictionary offline.";

    // 1. Direct O(1) dictionary entry lookup (handles synonyms, hyphens, and multi-word terms)
    if (typeof window.STEMDictionary.getEntry === 'function') {
      const entry = window.STEMDictionary.getEntry(word);
      if (entry && entry.definition) return entry.definition;
    }

    // 2. Fallback to letter bucket search
    const cleanWord = String(word).trim();
    const firstLetter = cleanWord.charAt(0).toUpperCase();
    const wordsArray = window.STEMDictionary.getWordsByLetter(firstLetter) || [];
    const found = wordsArray.find(w => w.word.toLowerCase() === cleanWord.toLowerCase());
    return found ? found.definition : "Error: Definition not found in dictionary.";
  }
};

// =====================================================================
// UI Helpers (The Visual Magicians)
// =====================================================================

// Function: initModal
// Builds the pop-up box that tells you your score. It physically constructs HTML code inside JS.
function initModal() {
  // Never stack duplicate overlays — a leftover full-screen modal blocks every button.
  let overlay = document.getElementById('modal-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'modal-overlay';
    overlay.className = 'hidden';
    overlay.innerHTML = `
      <div class="card modal-card" style="max-width: 400px; margin: auto;">
        <h3 id="modal-title">Notice</h3>
        <p id="modal-text"></p>
        <div id="modal-btn-wrap" style="display:flex; gap:10px; margin-top:20px;">
          <button id="modal-forfeit-btn" class="classic-btn secondary" style="display:none; flex:1;">Forfeit</button>
          <button id="modal-close-btn" class="classic-btn" style="flex:1;">Continue</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    document.getElementById('modal-close-btn').addEventListener('click', () => {
      overlay.classList.add('hidden');
      if (typeof window.modalCallback === 'function') {
        const cb = window.modalCallback;
        window.modalCallback = null;
        cb();
      }
    });

    document.getElementById('modal-forfeit-btn').addEventListener('click', () => {
      overlay.classList.add('hidden');
      if (typeof window.modalForfeitCallback === 'function') {
        const cb = window.modalForfeitCallback;
        window.modalForfeitCallback = null;
        cb();
      }
    });
  } else {
    overlay.classList.add('hidden');
  }

  window.showModal = function (title, text, onContinue, onForfeit) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-text').textContent = text;
    window.modalCallback = onContinue;
    window.modalForfeitCallback = onForfeit;

    const forfeitBtn = document.getElementById('modal-forfeit-btn');
    if (onForfeit) {
      forfeitBtn.style.display = 'block';
    } else {
      forfeitBtn.style.display = 'none';
    }

    overlay.classList.remove('hidden');
  };
}


// Function: applyOsmosisFavicon
// A tiny magic spell that puts the neat little logo in your browser tab.
function applyOsmosisFavicon() {
  const href = 'assets/osmosis-favicon.svg';
  let link = document.querySelector("link[rel='icon']");
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'icon');
    document.head.appendChild(link);
  }
  link.setAttribute('type', 'image/svg+xml');
  link.setAttribute('href', href);
}

// Function: navigateWithTransition
// Instant zero-freeze navigation paired with View Transitions & Speculation Rules prerendering.
window.navigateWithTransition = function navigateWithTransition(url) {
  if (!url) return;
  const isResults = url.includes('results');

  if (typeof VoiceManager !== 'undefined') {
    try { VoiceManager.stop(); } catch (_) {}
  }

  // Fire sound non-blocking without stalling navigation
  if (typeof AudioManager !== 'undefined') {
    try {
      AudioManager.init();
      AudioManager.play(isResults ? 'fanfare' : 'warp');
    } catch (_) {}
  }

  window.location.href = url;
};

// High-Speed Instant Page Prefetcher + Speculation Rules Prerenderer
window.prefetchUrl = function prefetchUrl(url, prerender = false) {
  if (!url || typeof document === 'undefined') return;
  if (!document.querySelector(`link[rel="prefetch"][href="${url}"]`)) {
    try {
      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.href = url;
      document.head.appendChild(link);
    } catch (_) {}
  }

  if (prerender && typeof HTMLScriptElement !== 'undefined' && HTMLScriptElement.supports && HTMLScriptElement.supports('speculationrules')) {
    const ruleKey = 'spec-' + url;
    if (!document.getElementById(ruleKey)) {
      try {
        const s = document.createElement('script');
        s.id = ruleKey;
        s.type = 'speculationrules';
        s.textContent = JSON.stringify({
          prerender: [{ source: 'list', urls: [url], eagerness: 'moderate' }]
        });
        document.head.appendChild(s);
      } catch (_) {}
    }
  }
};

// Deterministic Back Navigation + Universal Home Rescue Bar
function injectUniversalNavBar() {
  if (typeof document === 'undefined' || !document.body) return;
  if (document.getElementById('osmosis-nav-bar')) return;

  const currentFile = window.location.pathname.split('/').pop() || 'index.html';
  const hiddenPages = new Set([
    '', 'index.html', '01_home_menu.html', 'module_about.html', 'module_contributors.html', 'module_ai_tutor.html', 'module_word_hunt.html', 'extract_pdf.html'
  ]);
  if (hiddenPages.has(currentFile)) return;

  const prevPageMap = {
    '02_campaign_setup.html': '01_home_menu.html',
    '02b_personal_study_setup.html': '01_home_menu.html',
    '03_stage1_word_selection.html': () => {
      const d = sharedState.load();
      return d.personalStudyMode ? '02b_personal_study_setup.html' : '02_campaign_setup.html';
    },
    '04_stage2_word_fillin.html': () => {
      const d = sharedState.load();
      return d.isStemHunt ? 'module_word_hunt.html' : '03_stage1_word_selection.html';
    },
    '05_stage3_flash_recall.html': '04_stage2_word_fillin.html',
    '06_stage4_self_recall.html': '05_stage3_flash_recall.html',
    '07_stage5_meaning_exposure.html': '06_stage4_self_recall.html',
    '08_stage6_definition_selection.html': '07_stage5_meaning_exposure.html',
    '08b_stage6b_meaning_dropdown.html': '08_stage6_definition_selection.html',
    '10_stage8_hall_of_fame_intro.html': '08b_stage6b_meaning_dropdown.html',
    '10_stage8_recall_test.html': () => {
      const d = sharedState.load();
      return d.isStemHunt ? 'module_word_hunt.html' : '10_stage8_hall_of_fame_intro.html';
    },
    '10b_stage8_complete.html': '10_stage8_recall_test.html',
    '11_results.html': '10b_stage8_complete.html',
    'module_library.html': '01_home_menu.html',
    'module_archives.html': '01_home_menu.html',
    'module_profile.html': '01_home_menu.html',
    'module_about.html': '01_home_menu.html',
    'module_contributors.html': '01_home_menu.html',
    'module_ai_tutor.html': '01_home_menu.html',
    'module_play_physical.html': '01_home_menu.html',
    'multiplayer_lobby.html': '01_home_menu.html',
    'multiplayer_results.html': '01_home_menu.html'
  };

  const nav = document.createElement('nav');
  nav.id = 'osmosis-nav-bar';
  nav.className = 'osmosis-nav-bar';
  if (document.querySelector('.scoreboard')) nav.classList.add('has-fixed-hud');
  if (document.querySelector('.hall-background') || currentFile === '11_results.html' || currentFile === 'multiplayer_results.html') {
    nav.classList.add('dark-theme');
  }

  nav.innerHTML = `
    <button type="button" id="osmosis-global-back-btn" class="osmosis-nav-btn" title="Go back to previous screen">← Back</button>
    <button type="button" id="osmosis-global-home-btn" class="osmosis-nav-btn" title="Return to Home Menu">🏠 Home</button>
  `;

  document.body.insertBefore(nav, document.body.firstChild);

  const backBtn = document.getElementById('osmosis-global-back-btn');
  const homeBtn = document.getElementById('osmosis-global-home-btn');

  if (backBtn) {
    backBtn.addEventListener('click', () => {
      const entry = prevPageMap[currentFile];
      const target = typeof entry === 'function' ? entry() : entry;
      if (target) {
        window.navigateWithTransition(target);
      } else if (window.history.length > 1) {
        if (typeof VoiceManager !== 'undefined') { try { VoiceManager.stop(); } catch (_) {} }
        window.history.back();
      } else {
        window.navigateWithTransition('01_home_menu.html');
      }
    });
  }

  if (homeBtn) {
    homeBtn.addEventListener('click', () => {
      window.navigateWithTransition('01_home_menu.html');
    });
  }
}

// Sequential Next-Stage Prerendering & Universal Touch Pre-warming
document.addEventListener('DOMContentLoaded', () => {
  injectUniversalNavBar();

  const nextStageMap = {
    '01_home_menu.html': ['02_campaign_setup.html', '02b_personal_study_setup.html'],
    '02_campaign_setup.html': ['03_stage1_word_selection.html'],
    '02b_personal_study_setup.html': ['03_stage1_word_selection.html'],
    '03_stage1_word_selection.html': ['04_stage2_word_fillin.html'],
    '04_stage2_word_fillin.html': ['05_stage3_flash_recall.html'],
    '05_stage3_flash_recall.html': ['06_stage4_self_recall.html'],
    '06_stage4_self_recall.html': ['07_stage5_meaning_exposure.html'],
    '07_stage5_meaning_exposure.html': ['08_stage6_definition_selection.html', '08b_stage6b_meaning_dropdown.html'],
    '08_stage6_definition_selection.html': ['08b_stage6b_meaning_dropdown.html'],
    '08b_stage6b_meaning_dropdown.html': ['10_stage8_hall_of_fame_intro.html'],
    '10_stage8_hall_of_fame_intro.html': ['10_stage8_recall_test.html'],
    '10_stage8_recall_test.html': ['10b_stage8_complete.html'],
    '10b_stage8_complete.html': ['11_results.html']
  };

  const currentFile = window.location.pathname.split('/').pop() || '01_home_menu.html';
  if (nextStageMap[currentFile]) {
    const runPrefetch = () => {
      nextStageMap[currentFile].forEach((u, i) => window.prefetchUrl(u, i === 0));
    };
    if ('requestIdleCallback' in window) requestIdleCallback(runPrefetch, { timeout: 600 });
    else setTimeout(runPrefetch, 120);
  }

  // Pre-warm on pointerenter and touchstart
  document.addEventListener('pointerenter', (e) => {
    const target = e.target && e.target.closest && e.target.closest('a[href], button[data-href], [onclick*=".html"]');
    if (target) {
      const href = target.getAttribute('href') || target.getAttribute('data-href');
      if (href && href.endsWith('.html')) window.prefetchUrl(href, true);
    }
  }, { passive: true, capture: true });

  document.addEventListener('touchstart', (e) => {
    const target = e.target && e.target.closest && e.target.closest('a[href], button[data-href], [onclick*=".html"]');
    if (target) {
      const href = target.getAttribute('href') || target.getAttribute('data-href');
      if (href && href.endsWith('.html')) window.prefetchUrl(href, true);
    }
  }, { passive: true, capture: true });
});

// Function: setupPageTransitions
function setupPageTransitions() {
  if (!document.body) return;
  document.body.classList.remove('page-preload', 'page-leave');
}

// As soon as the browser brings up the page, apply the icon and start the in-fade animation.
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    applyOsmosisFavicon();
    setupPageTransitions();
  });
} else {
  applyOsmosisFavicon();
  setupPageTransitions();
}


// =====================================================================
// General Keyboard Shortcuts (Making things easy)
// =====================================================================

// Look out for people pressing keys on their keyboard...
document.addEventListener('keydown', (e) => {
  // If they smash the "Enter" key...
  if (e.key === 'Enter') {
    // If they were typing in a specific test box, submit that stage's answer.
    if (document.activeElement && (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA')) {
      const active = document.activeElement;
      const submitCandidates = [
        'submit-btn',
        'lap1-submit',
        'lap2-submit-btn'
      ];

      // Prefer stage-specific submit when typing in known answer fields
      if (
        active.classList.contains('meaning-input') ||
        active.classList.contains('s3-input') ||
        active.classList.contains('word-input') ||
        active.id === 'lap1-input' ||
        active.id === 'lap2-input'
      ) {
        for (const id of submitCandidates) {
          const submitBtn = document.getElementById(id);
          if (submitBtn && submitBtn.offsetParent !== null && submitBtn.style.display !== 'none' && !submitBtn.disabled) {
            e.preventDefault();
            submitBtn.click();
            return;
          }
        }
      }
      return;
    }

    // If there is a popup box waiting to be closed, Enter closes it instantly!
    const modalOverlay = document.getElementById('modal-overlay');
    if (modalOverlay && !modalOverlay.classList.contains('hidden')) {
      const closeBtn = document.getElementById('modal-close-btn');
      if (closeBtn) closeBtn.click();
      return;
    }

    // Otherwise, we look around for ANY big primary button on the screen and push it for them.
    const primaryButtons = [
      'login-btn', 'continue-saved-btn', 'play-solo-btn', 'setup-continue-btn',
      's2-finish-btn', 'start-test-early-btn', 'lap1-submit', 'lap2-submit-btn', 'start-lap2-btn',
      'start-test-btn', 'ready-btn', 'submit-btn', 'start-btn', 'next-btn',
      'play-again-btn', 'go-home-btn'
    ];

    for (const id of primaryButtons) {
      const btn = document.getElementById(id);
      if (btn && btn.offsetParent !== null && btn.style.display !== 'none' && !btn.disabled) {
        btn.click();
        break; // Only press one!
      }
    }
  }
});

// Automatically load PWA & Realtime Update Engine if not already present
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const initPwaEngine = () => {
    if (!window.OsmosisUpdater && !document.querySelector('script[src*="pwa_installer.js"]')) {
      const pwaScript = document.createElement('script');
      pwaScript.src = 'pwa_installer.js';
      pwaScript.defer = true;
      document.body.appendChild(pwaScript);
    }
  };
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initPwaEngine);
  } else {
    initPwaEngine();
  }
}
