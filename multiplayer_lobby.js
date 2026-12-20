// =====================================================================
// FILE: multiplayer_lobby.js (Reliable Multiplayer Lobby Hub)
// =====================================================================

document.addEventListener('DOMContentLoaded', () => {
  if (typeof initModal === 'function') initModal();

  const gameData = sharedState.load();
  const username = gameData.username || localStorage.getItem('osmosis_user') || 'Player';
  const avatar = gameData.avatar || localStorage.getItem('osmosis_avatar') || '🤓';
  const clientId = (typeof sharedState.getClientId === 'function') ? sharedState.getClientId() : '';

  const modeHost = document.getElementById('mode-host');
  const modeJoin = document.getElementById('mode-join');
  const hostSection = document.getElementById('host-section');
  const joinSection = document.getElementById('join-section');
  const roomIdEl = document.getElementById('room-id');
  const hostPlayerName = document.getElementById('host-player-name');
  const extraPlayers = document.getElementById('extra-players');
  const startBtn = document.getElementById('start-multi-btn');
  const copyInviteBtn = document.getElementById('copy-invite-btn');
  const inviteStatus = document.getElementById('invite-status');
  const joinInput = document.getElementById('join-code-input');
  const confirmJoinBtn = document.getElementById('confirm-join-btn');
  const guestStatus = document.getElementById('guest-status-container');
  const guestJoinedBanner = document.getElementById('guest-joined-banner');
  const guestPlayerList = document.getElementById('guest-player-list');
  const guestLeaveBtn = document.getElementById('guest-leave-btn');
  const backMenuBtn = document.getElementById('mp-back-menu-btn');
  const connPill = document.getElementById('mp-conn-pill');

  if (hostPlayerName) {
    hostPlayerName.textContent = `${avatar} ${username}`;
  }

  function notify(title, msg) {
    if (typeof window.showModal === 'function') window.showModal(title, msg);
    else alert(`${title}: ${msg}`);
  }

  function setConnStatus(text, state) {
    if (!connPill) return;
    connPill.textContent = text;
    connPill.className = 'mp-conn-pill' + (state ? ` ${state}` : '');
  }

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let result = '';
    for (let i = 0; i < 6; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  }

  let currentMode = 'host';
  const savedHostRoom = (() => {
    try {
      const r = (sessionStorage.getItem('osmosis_host_room_id') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      return r.length === 6 ? r : '';
    } catch (_) {
      return '';
    }
  })();
  let currentRoomId = savedHostRoom || generateRoomCode();
  try { sessionStorage.setItem('osmosis_host_room_id', currentRoomId); } catch (_) {}
  let joinedRoomId = null;
  let hostRoomConfirmed = false;
  let roomPlayers = [];
  let pendingJoinCode = null;

  // Never show an unconfirmed code — wait until the server replies with room_created
  if (roomIdEl) roomIdEl.textContent = '------';
  if (copyInviteBtn) {
    copyInviteBtn.disabled = true;
    copyInviteBtn.textContent = 'Creating Room...';
  }

  const urlParams = new URLSearchParams(window.location.search);
  const invitedRoom = (urlParams.get('room') || sessionStorage.getItem('osmosis_pending_room') || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  if (invitedRoom) sessionStorage.removeItem('osmosis_pending_room');

  function renderPlayers(players) {
    roomPlayers = Array.isArray(players) ? players : [];

    // Update Host View
    if (extraPlayers) {
      const others = roomPlayers.filter((p) => {
        if (p.clientId && clientId) return p.clientId !== clientId;
        return p.name !== username;
      });

      if (others.length === 0) {
        extraPlayers.innerHTML = '<p style="text-align:center; color:#664c34; font-size:0.84rem; padding:0.75rem 0; margin:0;">Waiting for players to join...</p>';
      } else {
        extraPlayers.innerHTML = '';
        others.forEach((p) => {
          const div = document.createElement('div');
          div.className = 'player-entry';
          const pAvatar = sharedState.escapeHTML(p.avatar || '🤓');
          const pName = sharedState.escapeHTML(p.name || 'Player');
          const statusText = p.connected === false ? 'Reconnecting' : 'Connected';
          const statusClass = p.connected === false ? 'player-status offline' : 'player-status';
          div.innerHTML = `<span class="player-name">${pAvatar} ${pName}</span><span class="${statusClass}">${statusText}</span>`;
          extraPlayers.appendChild(div);
        });
      }
    }

    if (startBtn) {
      const canStart = roomPlayers.length >= 2;
      startBtn.disabled = !canStart;
      startBtn.textContent = canStart
        ? `Start Match (${roomPlayers.length} Players)`
        : 'Waiting for players...';
    }

    // Update Guest View
    if (currentMode === 'join' && joinedRoomId && guestPlayerList) {
      guestPlayerList.innerHTML = '';
      roomPlayers.forEach((p) => {
        const div = document.createElement('div');
        div.className = 'player-entry';
        const pAvatar = sharedState.escapeHTML(p.avatar || '🤓');
        const pName = sharedState.escapeHTML(p.name || 'Player');
        const isMe = (p.clientId && clientId) ? p.clientId === clientId : p.name === username;
        const roleLabel = p.isHost ? 'Host' : (p.connected === false ? 'Reconnecting' : 'Ready');
        const statusClass = p.connected === false ? 'player-status offline' : 'player-status';
        div.innerHTML = `<span class="player-name">${pAvatar} ${pName}${isMe ? ' (You)' : ''}</span><span class="${statusClass}">${roleLabel}</span>`;
        guestPlayerList.appendChild(div);
      });
    }
  }

  function resetGuestUI() {
    joinedRoomId = null;
    if (guestStatus) guestStatus.style.display = 'none';
    if (confirmJoinBtn) {
      confirmJoinBtn.style.display = '';
      confirmJoinBtn.disabled = false;
      confirmJoinBtn.textContent = 'Join Room';
    }
    if (joinInput) joinInput.style.display = '';
  }

  async function copyInvite() {
    if (!hostRoomConfirmed || !currentRoomId) return;
    const basePath = window.location.href.replace(/multiplayer_lobby\.html.*$/i, '');
    const inviteUrl = `${basePath}index.html?room=${encodeURIComponent(currentRoomId)}`;
    const fallbackCopy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = inviteUrl;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        return true;
      } catch (_) {
        return false;
      }
    };

    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Osmosis STEM Battle',
          text: `Join my Osmosis STEM match. Room code: ${currentRoomId}`,
          url: inviteUrl
        });
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(inviteUrl);
      } else if (!fallbackCopy()) {
        throw new Error('Clipboard unavailable');
      }
      if (inviteStatus) inviteStatus.textContent = `Copied invite link for room ${currentRoomId}.`;
      if (copyInviteBtn) {
        copyInviteBtn.textContent = 'Link Copied';
        setTimeout(() => { copyInviteBtn.textContent = 'Copy Invite Link'; }, 2000);
      }
    } catch (_) {
      if (inviteStatus) inviteStatus.textContent = `Share room code: ${currentRoomId}`;
    }
  }

  if (copyInviteBtn) copyInviteBtn.addEventListener('click', copyInvite);

  // Socket setup
  let socket = null;

  function emitLeave(roomToLeave) {
    if (!socket || !roomToLeave) return;
    socket.emit('leave_room', { roomId: roomToLeave, clientId, username });
  }

  function extractRoomCode(raw) {
    const str = String(raw || '').trim();
    const match = str.match(/[?&]room=([a-zA-Z0-9]+)/i);
    const candidate = match ? match[1] : str;
    return candidate.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  }

  function emitCreateHostRoom() {
    if (!socket) return;
    hostRoomConfirmed = false;
    if (roomIdEl) roomIdEl.textContent = '------';
    if (copyInviteBtn) {
      copyInviteBtn.disabled = true;
      copyInviteBtn.textContent = 'Creating Room...';
    }
    socket.emit('create_room', { roomId: currentRoomId, clientId, username, avatar });
  }

  function attemptJoin(rawCode) {
    const clean = extractRoomCode(rawCode);
    if (clean.length < 4) {
      notify('Invalid Code', 'Enter the 6-character room code shared by the host.');
      return;
    }
    if (joinInput) joinInput.value = clean;
    if (!socket) {
      notify('Server Unavailable', 'Live multiplayer requires the Node server to be running.');
      return;
    }
    if (confirmJoinBtn) {
      confirmJoinBtn.disabled = true;
      confirmJoinBtn.textContent = socket.connected ? 'Joining...' : 'Connecting to server...';
    }
    if (!socket.connected) {
      pendingJoinCode = clean;
      return;
    }
    pendingJoinCode = null;
    socket.emit('join_room', { roomId: clean, clientId, username, avatar });
  }

  function switchToHost() {
    if (currentMode === 'host') return;
    pendingJoinCode = null;
    if (joinedRoomId) {
      emitLeave(joinedRoomId);
      resetGuestUI();
    }
    currentMode = 'host';
    modeHost.classList.add('active');
    modeJoin.classList.remove('active');
    hostSection.style.display = 'block';
    joinSection.style.display = 'none';
    currentRoomId = generateRoomCode();
    try { sessionStorage.setItem('osmosis_host_room_id', currentRoomId); } catch (_) {}
    roomPlayers = [];
    renderPlayers([]);
    emitCreateHostRoom();
  }

  function switchToJoin() {
    if (currentMode === 'join') return;
    if (currentRoomId) emitLeave(currentRoomId);
    try { sessionStorage.removeItem('osmosis_host_room_id'); } catch (_) {}
    currentMode = 'join';
    modeJoin.classList.add('active');
    modeHost.classList.remove('active');
    hostSection.style.display = 'none';
    joinSection.style.display = 'block';
    resetGuestUI();
  }

  if (modeHost) modeHost.addEventListener('click', switchToHost);
  if (modeJoin) modeJoin.addEventListener('click', switchToJoin);

  if (confirmJoinBtn) {
    confirmJoinBtn.addEventListener('click', () => attemptJoin(joinInput ? joinInput.value : ''));
  }

  if (joinInput) {
    joinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') attemptJoin(joinInput.value);
    });
  }

  if (guestLeaveBtn) {
    guestLeaveBtn.addEventListener('click', () => {
      if (joinedRoomId) emitLeave(joinedRoomId);
      resetGuestUI();
    });
  }

  if (backMenuBtn) {
    backMenuBtn.addEventListener('click', () => {
      const activeRoom = currentMode === 'host' ? currentRoomId : joinedRoomId;
      if (activeRoom) emitLeave(activeRoom);
      try { sessionStorage.removeItem('osmosis_host_room_id'); } catch (_) {}
      if (typeof sharedState.leaveMultiplayerRoom === 'function') {
        sharedState.leaveMultiplayerRoom();
      }
      window.location.href = '01_home_menu.html';
    });
  }

  try {
    if (typeof io !== 'undefined') {
      socket = io({ reconnectionAttempts: 12, reconnectionDelay: 1000 });

      socket.on('connect', () => {
        setConnStatus('Connected', 'ok');
        if (currentMode === 'host') {
          emitCreateHostRoom();
        } else if (pendingJoinCode) {
          const code = pendingJoinCode;
          pendingJoinCode = null;
          socket.emit('join_room', { roomId: code, clientId, username, avatar });
        } else if (joinedRoomId) {
          socket.emit('join_room', { roomId: joinedRoomId, clientId, username, avatar });
        }
      });

      socket.on('disconnect', () => {
        setConnStatus('Connection lost. Reconnecting...', 'err');
      });

      socket.on('connect_error', () => {
        setConnStatus('Unable to reach server', 'err');
      });

      socket.on('room_created', (data) => {
        if (data && data.roomId) currentRoomId = data.roomId;
        hostRoomConfirmed = true;
        try { sessionStorage.setItem('osmosis_host_room_id', currentRoomId); } catch (_) {}
        if (roomIdEl) roomIdEl.textContent = currentRoomId;
        if (copyInviteBtn) {
          copyInviteBtn.disabled = false;
          copyInviteBtn.textContent = 'Copy Invite Link';
        }
        renderPlayers(data?.players || []);
      });

      socket.on('room_joined', (data) => {
        if (currentMode !== 'join') return;
        joinedRoomId = data.roomId;
        currentRoomId = data.roomId;
        if (confirmJoinBtn) confirmJoinBtn.style.display = 'none';
        if (joinInput) joinInput.style.display = 'none';
        if (guestStatus) guestStatus.style.display = 'block';
        if (guestJoinedBanner) guestJoinedBanner.textContent = `Joined room ${data.roomId}`;
        renderPlayers(data.players || []);
      });

      socket.on('player_joined', (data) => {
        if (data && Array.isArray(data.players)) renderPlayers(data.players);
      });

      socket.on('player_left', (data) => {
        if (data && Array.isArray(data.players)) renderPlayers(data.players);
      });

      socket.on('leaderboard_update', (data) => {
        if (data && Array.isArray(data.players)) renderPlayers(data.players);
      });

      socket.on('error_message', (msg) => {
        notify('Room Notice', msg || 'Could not complete request.');
        if (currentMode === 'join' && !joinedRoomId) resetGuestUI();
      });

      socket.on('game_started', (data) => {
        const activeRoom = (data && data.roomId) || (currentMode === 'host' ? currentRoomId : joinedRoomId);
        if (!activeRoom) return;
        try { sessionStorage.removeItem('osmosis_host_room_id'); } catch (_) {}
        if (typeof sharedState.clearGameSession === 'function') {
          sharedState.clearGameSession(true, false);
        }
        const fresh = sharedState.load();
        fresh.username = username;
        fresh.avatar = avatar;
        fresh.multiplayerMode = true;
        fresh.currentRoomId = activeRoom;
        fresh.score = 0;
        fresh.usedLetters = [];
        fresh.selectedWords = [];
        fresh.stageScores = {};
        fresh.meanings = {};
        fresh.totalTime = 0;
        fresh.sessionStartedAt = null;
        sharedState.save(fresh);
        if (data && Array.isArray(data.players)) {
          try { sessionStorage.setItem('mp_final_results', JSON.stringify(data.players)); } catch (_) {}
        }
        window.location.href = '02_campaign_setup.html';
      });

      if (startBtn) {
        startBtn.addEventListener('click', () => {
          if (currentMode !== 'host' || roomPlayers.length < 2) return;
          startBtn.disabled = true;
          startBtn.textContent = 'Starting...';
          socket.emit('start_game', { roomId: currentRoomId, clientId });
        });
      }

      // Auto-switch to Join mode if opened via invite link
      if (invitedRoom && invitedRoom.length >= 4) {
        switchToJoin();
        if (joinInput) joinInput.value = invitedRoom;
        attemptJoin(invitedRoom);
      }
    } else {
      setConnStatus('Server offline', 'err');
      if (inviteStatus) {
        inviteStatus.textContent = 'Live multiplayer requires the Node server to be running.';
      }
    }
  } catch (err) {
    console.error('Socket initialization failed:', err);
    setConnStatus('Connection error', 'err');
  }
});
