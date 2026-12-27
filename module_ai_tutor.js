// =====================================================================
// FILE: module_ai_tutor.js (Osmosis AI STEM Tutor — Chat + Live Voice)
// =====================================================================

(function () {
  const messagesEl = document.getElementById('ai-messages');
  const formEl = document.getElementById('ai-form');
  const inputEl = document.getElementById('ai-input');
  const sendBtn = document.getElementById('ai-send-btn');
  const clearBtn = document.getElementById('ai-clear-btn');
  const modeBadge = document.getElementById('ai-mode-badge');
  const tabChat = document.getElementById('tab-chat');
  const tabVoice = document.getElementById('tab-voice');
  const voicePanel = document.getElementById('ai-voice-panel');
  const micBtn = document.getElementById('ai-mic-btn');
  const voiceStatus = document.getElementById('ai-voice-status');
  const voiceSub = document.getElementById('ai-voice-sub');
  const startersEl = document.getElementById('ai-starters');
  const lightbox = document.getElementById('ai-lightbox');
  const lightboxImg = document.getElementById('ai-lightbox-img');
  const lightboxClose = document.getElementById('ai-lightbox-close');

  let activeMode = 'chat';
  let isBusy = false;
  let recognition = null;
  let isListening = false;
  let lastInteractionId = null;

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  function esc(str) {
    return String(str || '').replace(/[&<>'"]/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    }[c] || c));
  }

  function cleanForSpeech(str) {
    return String(str || '')
      .replace(/<\/?[^>]+(>|$)/g, ' ')
      .replace(/\*\*/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function stopVoiceOutput() {
    if (typeof VoiceManager !== 'undefined') {
      try { VoiceManager.stop(); } catch (_) {}
    }
  }

  function speakAnswer(text) {
    if (typeof VoiceManager === 'undefined' || !text) return;
    if (typeof AudioManager !== 'undefined') {
      try { AudioManager.init(); } catch (_) {}
    }
    const clean = cleanForSpeech(text);
    VoiceManager.speak(clean, {
      force: true,
      rate: 0.94,
      pitch: 1.02,
      onend: () => {
        if (activeMode === 'voice' && !isListening) {
          voiceStatus.textContent = 'Tap the microphone to ask another question';
        }
      }
    });
  }

  function renderRichText(targetEl, rawText) {
    const htmlSafe = esc(String(rawText || '').replace(/\*\*/g, ''));
    if (typeof window.formatScienceText === 'function') {
      targetEl.innerHTML = window.formatScienceText(String(rawText || '').replace(/\*\*/g, ''));
      if (typeof window.renderScienceText === 'function') {
        try { window.renderScienceText(targetEl); } catch (_) {}
      }
    } else {
      targetEl.innerHTML = htmlSafe;
    }
  }

  function appendUserMessage(text) {
    const div = document.createElement('div');
    div.className = 'ai-msg user';
    div.textContent = text;
    messagesEl.appendChild(div);
    scrollToBottom();
  }

  function appendAssistantMessage(payload, animateStream = false) {
    const wrap = document.createElement('div');
    wrap.className = 'ai-msg assistant';

    const textEl = document.createElement('div');
    textEl.className = 'ai-msg-text';
    const fullReply = String(payload.reply || '');
    if (animateStream && fullReply.length > 0 && activeMode === 'chat') {
      const words = fullReply.replace(/\*\*/g, '').split(/(\s+)/);
      let idx = 0;
      const step = Math.max(2, Math.ceil(words.length / 45));
      const streamTimer = setInterval(() => {
        idx = Math.min(words.length, idx + step);
        textEl.textContent = words.slice(0, idx).join('');
        scrollToBottom();
        if (idx >= words.length) {
          clearInterval(streamTimer);
          renderRichText(textEl, fullReply);
          scrollToBottom();
        }
      }, 22);
    } else {
      renderRichText(textEl, fullReply);
    }
    wrap.appendChild(textEl);

    // Interactive quiz card
    if (payload.quiz && Array.isArray(payload.quiz.options)) {
      const quiz = payload.quiz;
      const box = document.createElement('div');
      box.className = 'ai-quiz-box';

      const clue = document.createElement('p');
      clue.className = 'ai-quiz-clue';
      clue.textContent = quiz.clue;
      box.appendChild(clue);

      const grid = document.createElement('div');
      grid.className = 'ai-quiz-options';
      const fb = document.createElement('div');
      fb.className = 'ai-quiz-feedback';

      let answered = false;
      quiz.options.forEach((opt) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ai-quiz-opt';
        btn.textContent = opt;
        btn.addEventListener('click', () => {
          if (answered) return;
          answered = true;
          const isRight = opt.toLowerCase() === String(quiz.answer || '').toLowerCase();
          Array.from(grid.querySelectorAll('.ai-quiz-opt')).forEach((b) => {
            b.disabled = true;
            if (b.textContent.toLowerCase() === String(quiz.answer || '').toLowerCase()) {
              b.classList.add('correct');
            }
          });
          if (!isRight) btn.classList.add('wrong');
          if (typeof AudioManager !== 'undefined') AudioManager.play(isRight ? 'success' : 'error');

          fb.textContent = isRight
            ? `Correct! ${quiz.answer.toUpperCase()} is right.`
            : `Not quite. The answer is ${quiz.answer.toUpperCase()}.`;

          if (quiz.diagram) {
            const fig = document.createElement('div');
            fig.className = 'ai-source-diagram';
            fig.innerHTML = `<img src="${esc(quiz.diagram)}" alt="${esc(quiz.answer)} diagram">`;
            fig.addEventListener('click', () => openLightbox(quiz.diagram, quiz.answer));
            box.appendChild(fig);
          }

          const againBtn = document.createElement('button');
          againBtn.type = 'button';
          againBtn.className = 'ai-speak-btn';
          againBtn.style.marginTop = '0.6rem';
          againBtn.textContent = 'Another Question';
          againBtn.addEventListener('click', () => askQuestion('Quiz me'));
          box.appendChild(againBtn);

          if (activeMode === 'voice') {
            speakAnswer(fb.textContent);
          }
          scrollToBottom();
        });
        grid.appendChild(btn);
      });

      box.appendChild(grid);
      box.appendChild(fb);
      wrap.appendChild(box);
    }

    // Grounded dictionary source cards + diagrams
    const visibleSources = (payload.sources || []).filter((s) => s && !s.hidden && s.word);
    visibleSources.forEach((src) => {
      const card = document.createElement('div');
      card.className = 'ai-source-card';

      const head = document.createElement('div');
      head.className = 'ai-source-head';
      head.innerHTML = `<span class="ai-source-word">${esc(src.word)}</span><span class="ai-source-badge">6-in-1 Dictionary</span>`;
      card.appendChild(head);

      if (src.definition && visibleSources.length > 1) {
        const defEl = document.createElement('p');
        defEl.className = 'ai-source-def';
        renderRichText(defEl, src.definition.length > 260 ? `${src.definition.slice(0, 257)}...` : src.definition);
        card.appendChild(defEl);
      }

      if (src.diagram) {
        const fig = document.createElement('div');
        fig.className = 'ai-source-diagram';
        fig.title = 'Tap to enlarge diagram';
        fig.innerHTML = `<img src="${esc(src.diagram)}" alt="${esc(src.word)} diagram">`;
        fig.addEventListener('click', () => openLightbox(src.diagram, src.word));
        card.appendChild(fig);
      }

      wrap.appendChild(card);
    });

    // Web research sources (when Gemini used Google Search)
    if (Array.isArray(payload.webSources) && payload.webSources.length > 0) {
      const webWrap = document.createElement('div');
      webWrap.className = 'ai-web-sources';
      payload.webSources.forEach((ws) => {
        if (!ws || !ws.url) return;
        const a = document.createElement('a');
        a.className = 'ai-web-link';
        a.href = ws.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = `🔎 ${ws.title || 'Source'}`;
        webWrap.appendChild(a);
      });
      wrap.appendChild(webWrap);
    }

    // Action row (Read Aloud + Open in Dictionary)
    const actions = document.createElement('div');
    actions.className = 'ai-msg-actions';

    const readBtn = document.createElement('button');
    readBtn.type = 'button';
    readBtn.className = 'ai-speak-btn';
    readBtn.textContent = '🔊 Read Aloud';
    readBtn.addEventListener('click', () => {
      const textToRead = payload.quiz
        ? `${payload.reply} ${payload.quiz.clue}`
        : payload.reply;
      speakAnswer(textToRead);
    });
    actions.appendChild(readBtn);

    if (visibleSources[0] && visibleSources[0].word) {
      const dictLink = document.createElement('a');
      dictLink.className = 'ai-speak-btn';
      dictLink.style.textDecoration = 'none';
      dictLink.href = `module_library.html?q=${encodeURIComponent(visibleSources[0].word)}`;
      dictLink.textContent = 'Open in Dictionary';
      actions.appendChild(dictLink);
    }

    wrap.appendChild(actions);
    messagesEl.appendChild(wrap);
    scrollToBottom();
  }

  function appendTyping() {
    const div = document.createElement('div');
    div.className = 'ai-msg assistant';
    div.id = 'ai-typing';
    div.textContent = 'Searching 6-in-1 Dictionary & researching live...';
    messagesEl.appendChild(div);
    scrollToBottom();
    return div;
  }

  function openLightbox(src, alt) {
    lightboxImg.src = src;
    lightboxImg.alt = `${alt || 'STEM'} diagram`;
    lightbox.classList.add('open');
  }

  function closeLightbox() {
    lightbox.classList.remove('open');
    lightboxImg.src = '';
  }

  async function askQuestion(raw) {
    const q = String(raw || '').trim();
    if (!q || isBusy) return;
    isBusy = true;
    sendBtn.disabled = true;
    inputEl.value = '';
    stopVoiceOutput();

    appendUserMessage(q);
    const typing = appendTyping();

    try {
      const res = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, previousInteractionId: lastInteractionId })
      });
      const data = await res.json();
      typing.remove();
      if (!res.ok) {
        appendAssistantMessage({ reply: data.error || 'Could not reach the tutor right now. Please try again.' });
      } else {
        if (data.interactionId) lastInteractionId = data.interactionId;
        appendAssistantMessage(data, true);
        if (activeMode === 'voice') {
          voiceStatus.textContent = 'Speaking answer...';
          const speakText = data.quiz ? `${data.reply} ${data.quiz.clue}` : data.reply;
          speakAnswer(speakText);
        }
      }
    } catch (_) {
      typing.remove();
      appendAssistantMessage({
        reply: 'Connection hiccup. Make sure the Osmosis server is online and try again, or open the Dictionary directly.'
      });
    } finally {
      isBusy = false;
      sendBtn.disabled = false;
    }
  }

  function setMode(mode) {
    activeMode = mode;
    const isVoice = mode === 'voice';
    tabChat.classList.toggle('active', !isVoice);
    tabChat.setAttribute('aria-selected', String(!isVoice));
    tabVoice.classList.toggle('active', isVoice);
    tabVoice.setAttribute('aria-selected', String(isVoice));
    voicePanel.classList.toggle('active', isVoice);
    if (!isVoice) stopListening();
  }

  function stopListening() {
    isListening = false;
    micBtn.classList.remove('listening');
    micBtn.textContent = '🎙️';
    if (recognition) {
      try { recognition.stop(); } catch (_) {}
      recognition = null;
    }
  }

  function toggleListening() {
    if (isListening) {
      stopListening();
      voiceStatus.textContent = 'Tap the microphone to ask another question';
      return;
    }
    if (!SpeechRecognition) {
      voiceStatus.textContent = 'Voice input is not supported on this browser';
      voiceSub.textContent = 'Use Type / Read mode below, and tap Read Aloud on any answer.';
      return;
    }
    stopVoiceOutput();
    if (typeof AudioManager !== 'undefined') {
      try { AudioManager.init(); } catch (_) {}
    }

    recognition = new SpeechRecognition();
    recognition.lang = 'en-GH';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    isListening = true;
    micBtn.classList.add('listening');
    micBtn.textContent = '⏹️';
    voiceStatus.textContent = 'Listening... speak your STEM question';

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      stopListening();
      if (transcript.trim()) {
        voiceStatus.textContent = `You asked: "${transcript.trim()}"`;
        askQuestion(transcript.trim());
      }
    };

    recognition.onerror = () => {
      stopListening();
      voiceStatus.textContent = 'Could not hear clearly. Tap the mic to try again.';
    };

    recognition.onend = () => {
      if (isListening) stopListening();
    };

    try {
      recognition.start();
    } catch (_) {
      stopListening();
      voiceStatus.textContent = 'Tap the microphone again to speak';
    }
  }

  function seedWelcome() {
    messagesEl.innerHTML = '';
    lastInteractionId = null;
    const user = (typeof sharedState !== 'undefined' && sharedState.load().username) || 'Scholar';
    appendAssistantMessage({
      reply: `Hello, ${user}! Ask me anything from the 6-in-1 Science, Technology and Mathematics Dictionary or any STEM topic. I can research live, explain concepts, show diagrams, or quiz you!`,
      sources: []
    });
  }

  // Event listeners
  formEl.addEventListener('submit', (e) => {
    e.preventDefault();
    askQuestion(inputEl.value);
  });

  startersEl.addEventListener('click', (e) => {
    const chip = e.target.closest('.ai-chip');
    if (chip && chip.dataset.q) askQuestion(chip.dataset.q);
  });

  tabChat.addEventListener('click', () => setMode('chat'));
  tabVoice.addEventListener('click', () => setMode('voice'));
  micBtn.addEventListener('click', toggleListening);
  clearBtn.addEventListener('click', () => {
    stopVoiceOutput();
    stopListening();
    seedWelcome();
  });

  lightboxClose.addEventListener('click', closeLightbox);
  lightbox.addEventListener('click', (e) => {
    if (e.target === lightbox) closeLightbox();
  });

  // Check server RAG / Gemini status
  fetch('/api/assistant/status')
    .then((r) => r.json())
    .then((data) => {
      if (modeBadge) {
        if (data.mode === 'gemini') {
          modeBadge.textContent = `Gemini AI + ${Number(data.entries || 0).toLocaleString()} terms`;
        } else {
          modeBadge.textContent = `Dictionary Live (${Number(data.entries || 0).toLocaleString()} terms)`;
        }
      }
    })
    .catch(() => {
      if (modeBadge) modeBadge.textContent = 'Dictionary Tutor';
    });

  seedWelcome();

  // Support deep link: module_ai_tutor.html?q=osmosis
  const params = new URLSearchParams(window.location.search);
  const initialQ = params.get('q');
  if (initialQ && initialQ.trim()) {
    setTimeout(() => askQuestion(initialQ.trim()), 250);
  }
})();
