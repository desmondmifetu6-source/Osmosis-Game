// =====================================================================
// FILE: multiplayer_results.js (Liquid Glass Leaderboard & Words Sheet)
// =====================================================================

document.addEventListener('DOMContentLoaded', () => {
  if (typeof sharedState.stopTimer === 'function') sharedState.stopTimer();
  const gameData = sharedState.load();

  const cardsList = document.getElementById('cards-list');
  const roomMetaEl = document.getElementById('mr-room-meta');
  const dialog = document.getElementById('player-words-dialog');
  const modalAvatar = document.getElementById('modal-avatar');
  const modalName = document.getElementById('modal-name');
  const modalSub = document.getElementById('modal-sub');
  const modalBody = document.getElementById('modal-body');
  const homeBtn = document.getElementById('mp-home-btn');
  const playBtn = document.getElementById('mp-play-btn');

  const myName = gameData.username || localStorage.getItem('osmosis_user') || 'You';
  const myAvatar = gameData.avatar || localStorage.getItem('osmosis_avatar') || '🤓';
  const myClientId = (typeof sharedState.getClientId === 'function') ? sharedState.getClientId() : '';
  const myScore = Number(gameData.score) || 0;
  const myTimeMs = Number(gameData.totalTime) || 0;
  const myWords = Array.isArray(gameData.selectedWords) ? gameData.selectedWords : [];
  const myMeanings = (gameData.meanings && typeof gameData.meanings === 'object') ? gameData.meanings : {};
  const roomId = gameData.currentRoomId || '';

  // Navigation: leave room cleanly and reset multiplayer flags
  function exitTo(targetUrl) {
    if (typeof sharedState.leaveMultiplayerRoom === 'function') {
      sharedState.leaveMultiplayerRoom();
    }
    if (typeof sharedState.clearGameSession === 'function') {
      sharedState.clearGameSession(true, false);
    }
    if (typeof window.navigateWithTransition === 'function') navigateWithTransition(targetUrl);
    else window.location.href = targetUrl;
  }

  if (homeBtn) homeBtn.addEventListener('click', () => exitTo('01_home_menu.html'));
  if (playBtn) playBtn.addEventListener('click', () => exitTo('multiplayer_lobby.html'));

  // Subtle celebratory chime on arrival
  if (typeof AudioManager !== 'undefined') {
    try {
      AudioManager.init();
      AudioManager.play('fanfare');
    } catch (_) {}
  }

  // Light-dismiss fallback for browsers without <dialog closedby="any">
  if (dialog && !('closedBy' in HTMLDialogElement.prototype)) {
    let pressedOutside = false;
    const isOutside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    dialog.addEventListener('pointerdown', (e) => { pressedOutside = isOutside(e); });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && isOutside(e)) dialog.close();
    });
  }

  if (dialog) {
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
    });
  }

  function formatDuration(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return '0:00';
    if (typeof sharedState.getFormattedTime === 'function') {
      return sharedState.getFormattedTime(ms);
    }
    const totalSec = Math.floor(ms / 1000);
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function openPlayerWords(player, rank) {
    if (!dialog) return;
    modalAvatar.textContent = player.avatar || '🤓';
    modalName.textContent = player.name || 'Player';

    const words = Array.isArray(player.words) ? player.words : [];
    const meanings = (player.meanings && typeof player.meanings === 'object') ? player.meanings : {};
    const score = Number(player.score) || 0;
    modalSub.textContent = `Rank #${rank} • ${score.toLocaleString()} pts • ${words.length} word${words.length === 1 ? '' : 's'} treated`;

    modalBody.innerHTML = '';
    if (words.length === 0) {
      modalBody.innerHTML = '<p class="mr-empty">No words recorded for this player yet.</p>';
    } else {
      words.forEach((word) => {
        const def = meanings[word] || 'Definition unavailable.';
        const card = document.createElement('div');
        card.className = 'mr-word-card';

        const termEl = document.createElement('div');
        termEl.className = 'mr-word-term';
        termEl.textContent = word;

        const defEl = document.createElement('div');
        defEl.className = 'mr-word-def';
        if (typeof window.renderScienceText === 'function') {
          defEl.setAttribute('data-raw-content', def);
          window.renderScienceText(defEl);
        } else {
          defEl.textContent = def;
        }

        card.appendChild(termEl);
        card.appendChild(defEl);
        modalBody.appendChild(card);
      });
    }

    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function renderPlayers(players) {
    if (!Array.isArray(players) || players.length === 0) {
      cardsList.innerHTML = '<p class="mr-empty">No player standings found for this match.</p>';
      return;
    }

    try {
      sessionStorage.setItem('mp_final_results', JSON.stringify(players));
    } catch (_) {}

    if (roomMetaEl) {
      const countLabel = `${players.length} Player${players.length === 1 ? '' : 's'}`;
      roomMetaEl.textContent = roomId ? `Room ${roomId} • ${countLabel}` : countLabel;
    }

    const sorted = [...players].sort((a, b) => {
      const sa = Number(a.score) || 0;
      const sb = Number(b.score) || 0;
      if (sb !== sa) return sb - sa;
      return (Number(a.time) || 0) - (Number(b.time) || 0);
    });

    cardsList.innerHTML = '';

    sorted.forEach((player, i) => {
      const rank = i + 1;
      const isMe = (player.clientId && myClientId)
        ? player.clientId === myClientId
        : player.name === myName;
      const isFinished = Boolean(player.isFinished || player.finished);
      const isLeader = rank === 1 && isFinished && sorted.length > 1;
      const wordCount = Array.isArray(player.words) ? player.words.length : 0;
      const scoreVal = Number(player.score) || 0;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mr-row' + (rank === 1 ? ' rank-1' : '') + (isMe ? ' is-me' : '');

      const safeAvatar = sharedState.escapeHTML(player.avatar || '🤓');
      const safeName = sharedState.escapeHTML(player.name || 'Player');
      const statusHtml = isFinished
        ? `<span>${formatDuration(Number(player.time) || 0)}</span><span>${wordCount} word${wordCount === 1 ? '' : 's'}</span>`
        : `<span class="live-text">Stage ${Number(player.currentStage) || 1} in progress</span><span>${wordCount} word${wordCount === 1 ? '' : 's'}</span>`;

      btn.innerHTML = `
        <div class="mr-rank">#${rank}</div>
        <div class="mr-avatar" aria-hidden="true">${safeAvatar}</div>
        <div class="mr-info">
          <div class="mr-name-line">
            <span class="mr-name">${safeName}</span>
            ${isMe ? '<span class="mr-tag">You</span>' : ''}
            ${isLeader ? '<span class="mr-tag leader">Leader</span>' : ''}
          </div>
          <div class="mr-meta">${statusHtml}</div>
        </div>
        <div class="mr-score-col">
          <div class="mr-score">${scoreVal.toLocaleString()}</div>
          <div class="mr-score-sub">${isFinished ? 'Final' : 'Live'}</div>
        </div>
        <span class="mr-chevron" aria-hidden="true">›</span>
      `;

      btn.addEventListener('click', () => openPlayerWords(player, rank));
      cardsList.appendChild(btn);
    });
  }

  // Instant initial render from cache or local player snapshot
  let cachedPlayers = [];
  try {
    const raw = sessionStorage.getItem('mp_final_results');
    if (raw) cachedPlayers = JSON.parse(raw);
  } catch (_) {}

  const mySnapshot = {
    clientId: myClientId,
    name: myName,
    avatar: myAvatar,
    score: myScore,
    time: myTimeMs,
    words: myWords,
    meanings: myMeanings,
    currentStage: 8,
    isFinished: true
  };

  if (Array.isArray(cachedPlayers) && cachedPlayers.length > 0) {
    const myIdx = cachedPlayers.findIndex((p) => (p.clientId && myClientId) ? p.clientId === myClientId : p.name === myName);
    if (myIdx !== -1) cachedPlayers[myIdx] = { ...cachedPlayers[myIdx], ...mySnapshot };
    else cachedPlayers.push(mySnapshot);
    renderPlayers(cachedPlayers);
  } else {
    renderPlayers([mySnapshot]);
  }

  // Live Socket Sync
  if (typeof io !== 'undefined' && roomId) {
    const socket = io({ reconnectionAttempts: 8, reconnectionDelay: 1000 });
    sharedState.socket = socket;

    const pushFinalState = () => {
      socket.emit('join_room', {
        roomId,
        clientId: myClientId,
        username: myName,
        avatar: myAvatar
      });
      socket.emit('update_score', {
        roomId,
        clientId: myClientId,
        username: myName,
        avatar: myAvatar,
        score: myScore,
        time: myTimeMs,
        words: myWords,
        meanings: myMeanings,
        currentStage: 8,
        isFinished: true
      });
      socket.emit('request_leaderboard', { roomId });
    };

    socket.on('connect', pushFinalState);
    if (socket.connected) pushFinalState();

    socket.on('leaderboard_update', (data) => {
      if (data && Array.isArray(data.players)) renderPlayers(data.players);
    });
    socket.on('player_joined', (data) => {
      if (data && Array.isArray(data.players)) renderPlayers(data.players);
    });
    socket.on('player_left', (data) => {
      if (data && Array.isArray(data.players)) renderPlayers(data.players);
    });
  }
});
