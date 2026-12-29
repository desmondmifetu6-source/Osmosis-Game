// =====================================================================
// FILE: server.js (The Multiplayer Brain)
// =====================================================================
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*'
  },
  pingTimeout: 25000,
  pingInterval: 10000
});

// Server build / start timestamp for real-time version checking
const SERVER_START_TIME = Date.now();

// Security: Explicitly block internal source files, raw dumps, scripts, and tooling from public static serving
const BLOCKED_ROOT_FILES = new Set([
  '/server.js',
  '/package.json',
  '/package-lock.json',
  '/extract_pdf.html'
]);
const BLOCKED_EXTENSIONS = /\.(md|txt|pdf|zip|bak|py|sh|ps1|env|log)$/i;
const BLOCKED_PREFIXES = [
  '/.git', '/.vscode', '/.venv', '/node_modules', '/dist', '/scripts',
  '/split_sections', '/pdf-images', '/cropped diagrams', '/section a-b images',
  '/c-d didagrams', '/e-d diagrams', '/f-j diagrams', '/k_diagrams',
  '/l-m diagrams', '/n-o diagrams', '/p_diagrams', '/new_diagrams', '/final_diagrams',
  '/ab_', '/cd_', '/ef_', '/ghij_', '/detected_', '/k_candidates', '/r_',
  '/diagram_scan_', '/batch_', '/Screenshot_', '/dictionary'
];

app.use((req, res, next) => {
  let reqPath = req.path;
  try { reqPath = decodeURIComponent(req.path); } catch (_) { return res.status(400).send('Bad Request'); }
  const lower = reqPath.toLowerCase();

  if (lower.includes('..') || lower.includes('\0')) {
    return res.status(400).send('Bad Request');
  }
  if (BLOCKED_ROOT_FILES.has(lower)) return res.status(404).send('Not Found');
  if (lower !== '/robots.txt' && BLOCKED_EXTENSIONS.test(lower)) return res.status(404).send('Not Found');
  if (BLOCKED_PREFIXES.some((p) => lower.startsWith(p.toLowerCase()))) {
    return res.status(404).send('Not Found');
  }
  // Block root JSON dumps (allow manifest.json and micro_animations/*.json)
  if (lower.endsWith('.json') && lower !== '/manifest.json' && !lower.startsWith('/micro_animations/')) {
    return res.status(404).send('Not Found');
  }
  return next();
});

// Lazy in-memory gzip cache for the 12MB dictionary (~80% smaller mobile downloads!)
const gzipCache = new Map();
function sendGzippedAsset(fileName, contentType, cacheControl) {
  return (req, res, next) => {
    const absPath = path.join(__dirname, fileName);
    const acceptsGzip = (req.headers['accept-encoding'] || '').includes('gzip');
    if (!acceptsGzip) return next();

    fs.stat(absPath, (err, stat) => {
      if (err || !stat.isFile()) return next();
      const cached = gzipCache.get(fileName);
      if (cached && cached.mtimeMs === stat.mtimeMs) {
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        res.setHeader('Cache-Control', cacheControl);
        res.setHeader('Content-Length', cached.buf.length);
        return res.end(cached.buf);
      }
      fs.readFile(absPath, (readErr, raw) => {
        if (readErr) return next();
        zlib.gzip(raw, { level: 6 }, (gzErr, buf) => {
          if (gzErr) return next();
          gzipCache.set(fileName, { mtimeMs: stat.mtimeMs, buf });
          res.setHeader('Content-Type', contentType);
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Cache-Control', cacheControl);
          res.setHeader('Content-Length', buf.length);
          res.end(buf);
        });
      });
    });
  };
}

app.get('/core_dictionary.js', sendGzippedAsset('core_dictionary.js', 'application/javascript; charset=utf-8', 'public, max-age=604800'));
app.get('/core_shared_state.js', sendGzippedAsset('core_shared_state.js', 'application/javascript; charset=utf-8', 'no-cache, must-revalidate'));
app.get('/favicon.ico', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.type('image/svg+xml');
  res.sendFile(path.join(__dirname, 'assets', 'osmosis-favicon.svg'));
});

// Security headers (minimal & non-breaking)
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Serve safe game files from the current directory
app.use(express.static(__dirname, {
  dotfiles: 'ignore',
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    } else if (/\.(png|jpe?g|webp|gif|svg|mp3|mp4|woff2?|json)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }
  }
}));

app.get('/health', (_req, res) => {
  res.json({ ok: true, rooms: Object.keys(rooms).length });
});

// Safe read-only check so clients/diagnostics can confirm a room exists without leaking player info
app.get('/api/room/:code', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const code = cleanRoomId(req.params.code);
  const room = rooms[code];
  if (!room) return res.json({ exists: false, roomId: code });
  return res.json({
    exists: true,
    roomId: code,
    status: room.status,
    playerCount: room.players.length
  });
});

app.get('/api/version', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.json({ version: SERVER_START_TIME });
});

// =====================================================================
// Osmosis AI STEM Tutor (Dictionary RAG + Optional Live Gemini Upgrade)
// =====================================================================
app.use('/api/assistant', express.json({ limit: '32kb' }));

let _ragIndex = null;
const RAG_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'with', 'by', 'of',
  'as', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'it', 'this', 'that', 'these',
  'those', 'what', 'which', 'who', 'whom', 'whose', 'why', 'how', 'when', 'where', 'can',
  'could', 'would', 'should', 'will', 'do', 'does', 'did', 'me', 'my', 'you', 'your',
  'tell', 'about', 'explain', 'define', 'definition', 'meaning', 'mean', 'means', 'give',
  'show', 'find', 'please', 'help', 'know', 'between', 'compare', 'difference', 'differences',
  'vs', 'versus', 'diagram', 'picture', 'image', 'formula', 'equation', 'quiz', 'test', 'ask',
  'question', 'something', 'random', 'simple', 'simply', 'like', 'some', 'more', 'from', 'into'
]);

function normalizeKey(str) {
  return String(str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function stripTags(str) {
  return String(str || '').replace(/<\/?[^>]+(>|$)/g, ' ').replace(/\s+/g, ' ').trim();
}

function loadRagIndex() {
  if (_ragIndex) return _ragIndex;
  const entries = [];
  const exactMap = new Map();
  const normMap = new Map();
  const diagramsMap = new Map();

  try {
    const rawDiag = JSON.parse(fs.readFileSync(path.join(__dirname, 'dictionary_diagrams_map.json'), 'utf8'));
    for (const [k, v] of Object.entries(rawDiag || {})) {
      if (typeof v === 'string' && v.trim()) {
        diagramsMap.set(k.toLowerCase().trim(), v.trim());
        diagramsMap.set(normalizeKey(k), v.trim());
      }
    }
  } catch (err) {
    console.warn('RAG diagram map load warning:', err.message);
  }

  try {
    const rawDict = JSON.parse(fs.readFileSync(path.join(__dirname, 'dictionary.json'), 'utf8'));
    for (const list of Object.values(rawDict || {})) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!item || !item.word || !item.definition) continue;
        const word = String(item.word).trim();
        const wl = word.toLowerCase();
        const def = String(item.definition).trim();
        const synonyms = Array.isArray(item.synonyms) ? item.synonyms.map((s) => String(s).trim()).filter(Boolean) : [];
        let diagram = diagramsMap.get(wl) || diagramsMap.get(normalizeKey(wl)) || null;
        if (!diagram && synonyms.length) {
          for (const syn of synonyms) {
            const d = diagramsMap.get(syn.toLowerCase()) || diagramsMap.get(normalizeKey(syn));
            if (d) { diagram = d; break; }
          }
        }
        const entry = {
          word,
          lower: wl,
          norm: normalizeKey(wl),
          synonyms,
          synonymsLower: synonyms.map((s) => s.toLowerCase()),
          def,
          defLower: stripTags(def).toLowerCase(),
          diagram
        };
        entries.push(entry);
        if (!exactMap.has(wl)) exactMap.set(wl, entry);
        if (entry.norm && !normMap.has(entry.norm)) normMap.set(entry.norm, entry);
        for (const sl of entry.synonymsLower) {
          if (!exactMap.has(sl)) exactMap.set(sl, entry);
          const sn = normalizeKey(sl);
          if (sn && !normMap.has(sn)) normMap.set(sn, entry);
        }
      }
    }
  } catch (err) {
    console.warn('RAG dictionary load warning:', err.message);
  }

  _ragIndex = { entries, exactMap, normMap, count: entries.length };
  console.log(`[RAG] Indexed ${entries.length} STEM entries (${diagramsMap.size} diagram aliases).`);
  return _ragIndex;
}

function searchRagEntries(query, index, limit = 4) {
  const clean = String(query || '').trim().toLowerCase();
  if (!clean) return [];
  const normQ = normalizeKey(clean);
  const scored = new Map();

  const addScore = (entry, pts) => {
    const prev = scored.get(entry.word) || { entry, score: 0 };
    if (pts > prev.score) prev.score = pts;
    else prev.score += Math.min(pts, 12);
    scored.set(entry.word, prev);
  };

  if (index.exactMap.has(clean)) addScore(index.exactMap.get(clean), 100);
  if (normQ && index.normMap.has(normQ)) addScore(index.normMap.get(normQ), 95);

  const tokens = clean
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !RAG_STOPWORDS.has(t));

  // Also test stripped phrase (e.g. "what is osmosis" -> "osmosis")
  const phrase = tokens.join(' ').trim();
  if (phrase && phrase !== clean) {
    if (index.exactMap.has(phrase)) addScore(index.exactMap.get(phrase), 98);
    const pn = normalizeKey(phrase);
    if (pn && index.normMap.has(pn)) addScore(index.normMap.get(pn), 92);
  }

  // Test individual keywords for exact/synonym match
  for (const tok of tokens) {
    if (index.exactMap.has(tok)) addScore(index.exactMap.get(tok), 65);
    const tn = normalizeKey(tok);
    if (tn.length >= 3 && index.normMap.has(tn)) addScore(index.normMap.get(tn), 60);
  }

  // Broad scan only when we need richer matches
  if (tokens.length > 0 && scored.size < limit) {
    for (let i = 0; i < index.entries.length; i++) {
      const e = index.entries[i];
      let s = 0;
      if (phrase && phrase.length >= 3 && e.lower.startsWith(phrase)) s += 52 - Math.min(18, Math.max(0, e.lower.length - phrase.length));
      else if (phrase && phrase.length >= 4 && e.lower.includes(phrase)) s += 38;
      let hitCount = 0;
      for (const tok of tokens) {
        if (tok.length < 3) continue;
        if (e.lower.includes(tok)) { hitCount++; s += 16; }
        else if (e.defLower.includes(tok)) { hitCount++; s += 5; }
      }
      if (hitCount > 0 && s >= 10) {
        addScore(e, s + (e.diagram ? 3 : 0));
      }
    }
  }

  return Array.from(scored.values())
    .sort((a, b) => b.score - a.score || a.entry.word.length - b.entry.word.length)
    .slice(0, limit)
    .map((x) => x.entry);
}

function buildQuizCard(topic, index) {
  let pool = [];
  if (topic) {
    pool = searchRagEntries(topic, index, 25).filter((e) => stripTags(e.def).length >= 25);
  }
  if (pool.length < 4) {
    // Pick rich, engaging terms that have clean definitions (prefer terms with diagrams!)
    const withDiag = index.entries.filter((e) => e.diagram && e.word.length >= 4 && e.word.length <= 22 && stripTags(e.def).length >= 35 && stripTags(e.def).length <= 260);
    const source = withDiag.length >= 10 ? withDiag : index.entries;
    for (let i = 0; i < 12 && pool.length < 10; i++) {
      const pick = source[Math.floor(Math.random() * source.length)];
      if (pick && !pool.some((p) => p.word === pick.word)) pool.push(pick);
    }
  }
  const target = pool[Math.floor(Math.random() * Math.min(pool.length, 6))] || index.entries[0];
  if (!target) return null;

  const distractors = [];
  const used = new Set([target.lower]);
  for (const cand of pool) {
    if (distractors.length >= 3) break;
    if (!used.has(cand.lower)) {
      used.add(cand.lower);
      distractors.push(cand.word);
    }
  }
  while (distractors.length < 3 && index.entries.length > 4) {
    const pick = index.entries[Math.floor(Math.random() * index.entries.length)];
    if (pick && !used.has(pick.lower)) {
      used.add(pick.lower);
      distractors.push(pick.word);
    }
  }
  const options = [target.word, ...distractors].sort(() => Math.random() - 0.5);
  const maskedDef = stripTags(target.def).replace(new RegExp(target.word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '_____');

  return {
    answer: target.word,
    question: `Which STEM term matches this definition from the 6-in-1 Dictionary?`,
    clue: maskedDef.length > 260 ? `${maskedDef.slice(0, 257)}...` : maskedDef,
    options,
    explanation: target.def,
    diagram: target.diagram || null
  };
}

function buildLocalTutorReply(question, index) {
  const q = String(question || '').trim();
  const ql = q.toLowerCase();

  // Greeting
  if (/^(hi|hello|hey|good (morning|afternoon|evening)|yo|sup)\b/i.test(ql) && q.split(/\s+/).length <= 5) {
    return {
      reply: `Hello! I am the Osmosis STEM Tutor, connected straight to all ${index.count.toLocaleString()} entries in the 6-in-1 Science, Technology and Mathematics Dictionary. Ask me to define a term, research a topic, compare two ideas, show a diagram, or quiz you!`,
      sources: [],
      mode: 'dictionary'
    };
  }

  // Quiz request
  if (/\b(quiz|test me|practice question|ask me a question|mcq)\b/i.test(ql)) {
    const topic = ql.replace(/\b(quiz|me|on|about|test|give|a|an|practice|question|ask|mcq|please|some|biology|chemistry|physics|math|maths|agriculture|ict)\b/gi, (m) =>
      /biology|chemistry|physics|math|maths|agriculture|ict/i.test(m) ? m : ' '
    ).replace(/\s+/g, ' ').trim();
    const quiz = buildQuizCard(topic, index);
    if (quiz) {
      return {
        reply: `Quick quiz from the 6-in-1 STEM Dictionary! Read the clue below and tap the right term.`,
        sources: [{ word: quiz.answer, definition: '', diagram: null, hidden: true }],
        quiz,
        mode: 'dictionary'
      };
    }
  }

  // Comparison request ("difference between X and Y", "X vs Y", "compare X and Y")
  const cmpMatch = q.match(/(?:difference between|differences between|compare)\s+(.+?)\s+(?:and|with|to)\s+(.+?)(?:\?|$)/i) ||
    q.match(/^(.+?)\s+(?:vs\.?|versus)\s+(.+?)(?:\?|$)/i);
  if (cmpMatch) {
    const termA = cmpMatch[1].replace(/^(a|an|the)\s+/i, '').trim();
    const termB = cmpMatch[2].replace(/^(a|an|the)\s+/i, '').trim();
    const hitA = searchRagEntries(termA, index, 1)[0];
    const hitB = searchRagEntries(termB, index, 1)[0];
    if (hitA && hitB && hitA.word !== hitB.word) {
      const defA = stripTags(hitA.def);
      const defB = stripTags(hitB.def);
      const shortA = defA.length > 260 ? `${defA.slice(0, 257)}...` : defA;
      const shortB = defB.length > 260 ? `${defB.slice(0, 257)}...` : defB;
      return {
        reply: `Here is how the 6-in-1 STEM Dictionary defines both terms side by side:\n\n1. ${hitA.word.toUpperCase()}: ${shortA}\n\n2. ${hitB.word.toUpperCase()}: ${shortB}\n\nKey study tip: focus on what each one acts on, where it happens, and what it produces.`,
        sources: [
          { word: hitA.word, definition: hitA.def, diagram: hitA.diagram, synonyms: hitA.synonyms.slice(0, 4) },
          { word: hitB.word, definition: hitB.def, diagram: hitB.diagram, synonyms: hitB.synonyms.slice(0, 4) }
        ],
        mode: 'dictionary'
      };
    }
  }

  // Standard RAG lookup
  const wantDiagram = /\b(diagram|picture|image|draw|show)\b/i.test(ql);
  const matches = searchRagEntries(q, index, 4);
  if (matches.length === 0) {
    return {
      reply: `I searched all ${index.count.toLocaleString()} entries in the 6-in-1 STEM Dictionary and did not find an exact match for "${q}". Try a shorter science term like "osmosis", "photosynthesis", "mitosis", or "Newton's law", or tap Quiz Me!`,
      sources: [],
      mode: 'dictionary'
    };
  }

  const best = matches[0];
  const related = matches.slice(1).map((m) => m.word);
  let reply = `According to the 6-in-1 STEM Dictionary, **${best.word.toUpperCase()}**: ${stripTags(best.def)}`;
  if (best.synonyms && best.synonyms.length > 0) {
    reply += `\n\nAlso known as: ${best.synonyms.slice(0, 4).join(', ')}.`;
  }
  if (wantDiagram && best.diagram) {
    reply += `\n\nI attached the dictionary diagram for ${best.word} right below.`;
  } else if (wantDiagram && !best.diagram) {
    const withDiag = matches.find((m) => m.diagram);
    if (withDiag) {
      reply += `\n\nI did not find a diagram directly on ${best.word}, so I attached the closest diagram (${withDiag.word}).`;
    } else {
      reply += `\n\nThere is no mapped diagram for ${best.word} yet, though the full definition is shown below.`;
    }
  }
  if (related.length > 0) {
    reply += `\n\nRelated terms you can ask about: ${related.join(', ')}.`;
  }

  return {
    reply,
    sources: matches.slice(0, 2).map((m) => ({
      word: m.word,
      definition: m.def,
      diagram: m.diagram,
      synonyms: m.synonyms.slice(0, 4)
    })),
    mode: 'dictionary'
  };
}

let _lastGeminiStatus = null;

async function askGeminiWithRag(question, matches, index, previousInteractionId) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;

  const preferredModel = (process.env.GEMINI_MODEL || 'gemini-4-hydrogen').trim();
  const modelCandidates = [preferredModel, 'gemini-flash-latest', 'gemini-2.5-flash']
    .filter((m, i, arr) => m && arr.indexOf(m) === i);

  const contextText = matches.length > 0
    ? matches.map((m, i) => `[${i + 1}] ${m.word}${m.synonyms.length ? ` (aliases: ${m.synonyms.slice(0, 4).join(', ')})` : ''}: ${stripTags(m.def)}`).join('\n\n')
    : 'No direct dictionary entry matched the query.';

  const prompt = [
    'You are the Osmosis STEM Tutor, a real-time research and study assistant for Science, Technology, and Mathematics.',
    'Keep answers clear, encouraging, accurate, and practical (concise unless comparing concepts or explaining step-by-step).',
    'Always ground definitions in the 6-in-1 STEM Dictionary entries below first, and use Google Search when the student asks for recent facts, deeper research, real-world examples, or topics beyond the dictionary.',
    'Use plain sentences without long em-dashes.',
    '',
    'DICTIONARY ENTRIES:',
    contextText,
    '',
    `STUDENT QUESTION: ${question}`
  ].join('\n');

  for (const model of modelCandidates) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 18000);
    try {
      const payload = {
        model,
        input: prompt,
        tools: [{ type: 'google_search' }]
      };
      if (previousInteractionId) {
        payload.previous_interaction_id = String(previousInteractionId).slice(0, 160);
      }

      const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
          'Api-Revision': '2026-05-20'
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      _lastGeminiStatus = { status: resp.status, model, at: new Date().toISOString() };
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => '');
        console.warn(`[Gemini] ${model} HTTP ${resp.status}: ${errBody.slice(0, 180)}`);
        // If auth/quota fails, no point retrying other model aliases
        if (resp.status === 401 || resp.status === 403 || resp.status === 429) break;
        continue;
      }
      const data = await resp.json();
      // Extract text and any Google Search web citations from Interactions API response
      let text = '';
      const webSources = [];
      const seenUrls = new Set();

      if (typeof data.output_text === 'string' && data.output_text.trim()) {
        text = data.output_text.trim();
      } else if (Array.isArray(data.outputs)) {
        text = data.outputs.map((o) => o && o.text ? o.text : '').join('').trim();
      }

      if (Array.isArray(data.steps)) {
        const parts = [];
        for (const s of data.steps) {
          if (!s) continue;
          if (!text && s.type === 'model_output' && Array.isArray(s.content)) {
            for (const c of s.content) {
              if (c && typeof c.text === 'string') parts.push(c.text);
            }
          }
          if (s.type === 'google_search_result' && Array.isArray(s.result)) {
            for (const item of s.result) {
              const url = item && item.url ? String(item.url) : '';
              if (url && !seenUrls.has(url) && webSources.length < 4) {
                seenUrls.add(url);
                webSources.push({
                  title: String(item.title || url).slice(0, 90),
                  url
                });
              }
            }
          }
        }
        if (!text) text = parts.join('').trim();
      }
      if (!text) {
        console.warn(`[Gemini] ${model} returned empty text payload.`);
        continue;
      }
      return {
        reply: text,
        interactionId: data.id || null,
        sources: matches.slice(0, 2).map((m) => ({
          word: m.word,
          definition: m.def,
          diagram: m.diagram,
          synonyms: m.synonyms.slice(0, 4)
        })),
        webSources,
        mode: 'gemini'
      };
    } catch (err) {
      _lastGeminiStatus = { status: 'ERR', model, error: err.message, at: new Date().toISOString() };
      console.warn(`[Gemini] ${model} fallback:`, err.message);
    } finally {
      clearTimeout(timeout);
    }
  }
  return null;
}

app.get('/api/assistant/status', (_req, res) => {
  const index = loadRagIndex();
  res.json({
    ok: true,
    entries: index.count,
    mode: process.env.GEMINI_API_KEY ? 'gemini' : 'dictionary',
    lastGeminiStatus: _lastGeminiStatus
  });
});

app.post('/api/assistant', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const question = String(req.body?.question || '').trim().slice(0, 400);
  if (!question) {
    return res.status(400).json({ error: 'Please type or say a question first.' });
  }

  const index = loadRagIndex();
  const isQuiz = /\b(quiz|test me|practice question|ask me a question|mcq)\b/i.test(question);

  // Quizzes always use exact dictionary cards so grading is 100% deterministic
  if (isQuiz) {
    return res.json(buildLocalTutorReply(question, index));
  }

  const matches = searchRagEntries(question, index, 4);
  if (process.env.GEMINI_API_KEY) {
    const previousInteractionId = req.body?.previousInteractionId || null;
    const live = await askGeminiWithRag(question, matches, index, previousInteractionId);
    if (live) return res.json(live);
  }

  return res.json(buildLocalTutorReply(question, index));
});

// Room Data Storage (in-memory)
const rooms = {};
const disconnectTimers = new Map(); // key: `${roomId}:${playerKey}` -> timeoutId
const WAITING_GRACE_MS = 10 * 60 * 1000; // 10 min so mobile hosts switching to WhatsApp never lose their room
const PLAYING_GRACE_MS = 5 * 60 * 1000;  // 5 min for slow mobile connections & page transitions
const ROOM_IDLE_TTL_MS = 30 * 60 * 1000; // Clean up abandoned rooms after 30 min
const MAX_PLAYERS = 10;
const MAX_ROOMS = 200;
const MAX_SCORE = 25000;
const MAX_SCORE_DELTA = 2500;
const MAX_WORDS = 100;

function cleanRoomId(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

function cleanName(raw, fallback = 'Player') {
  const s = String(raw || '').trim().slice(0, 30);
  return s || fallback;
}

function cleanClientId(raw) {
  return String(raw || '').trim().slice(0, 64);
}

function getPlayerKey(player) {
  return player.clientId || player.name || player.id;
}

function clearGraceTimer(roomId, playerKey) {
  const key = `${roomId}:${playerKey}`;
  if (disconnectTimers.has(key)) {
    clearTimeout(disconnectTimers.get(key));
    disconnectTimers.delete(key);
  }
}

function findPlayer(room, socketId, clientId, username) {
  if (!room) return null;
  if (clientId) {
    const byClient = room.players.find((p) => p.clientId && p.clientId === clientId);
    if (byClient) return byClient;
  }
  const bySocket = room.players.find((p) => p.id === socketId);
  if (bySocket) return bySocket;
  // Legacy fallback only for clients without a clientId
  if (!clientId && username) {
    return room.players.find((p) => !p.clientId && p.name === username) || null;
  }
  return null;
}

function mergeWords(player, words) {
  if (!Array.isArray(words) || words.length === 0) return;
  const cleaned = [];
  const seen = new Set();
  for (const w of words) {
    const s = String(w || '').trim().slice(0, 80);
    if (s && !seen.has(s.toLowerCase())) {
      seen.add(s.toLowerCase());
      cleaned.push(s);
    }
    if (cleaned.length >= MAX_WORDS) break;
  }
  if (cleaned.length > 0) player.words = cleaned;
}

function mergeMeanings(player, meanings) {
  if (!meanings || typeof meanings !== 'object' || Array.isArray(meanings)) return;
  if (!player.meanings || typeof player.meanings !== 'object') player.meanings = {};
  const keys = Object.keys(meanings).slice(0, MAX_WORDS);
  for (const k of keys) {
    const val = meanings[k];
    if (typeof val === 'string' && val.trim() && !val.startsWith('Error:')) {
      player.meanings[String(k).slice(0, 80)] = val.slice(0, 1200);
    }
  }
}

function sanitizeRoomPlayers(room) {
  return room.players.map((p) => ({
    id: p.id,
    clientId: p.clientId || '',
    name: p.name,
    avatar: p.avatar || '🎓',
    score: Number(p.score) || 0,
    time: Number(p.time) || 0,
    currentStage: Number(p.currentStage) || 0,
    isFinished: Boolean(p.isFinished),
    connected: Boolean(p.connected),
    isHost: Boolean(p.clientId ? p.clientId === room.hostClientId : p.isHost),
    words: Array.isArray(p.words) ? p.words : [],
    meanings: p.meanings && typeof p.meanings === 'object' ? p.meanings : {}
  }));
}

io.on('connection', (socket) => {
  console.log('A player connected:', socket.id);
  socket.emit('server_info', { version: SERVER_START_TIME });

  // 1. HOST: Create a Room
  socket.on('create_room', (data) => {
    const roomId = cleanRoomId(data?.roomId);
    const username = cleanName(data?.username, 'Host');
    const clientId = cleanClientId(data?.clientId);
    const avatar = String(data?.avatar || '🤓').slice(0, 8);
    if (!roomId) {
      socket.emit('error_message', 'Invalid room code. Please refresh and try again.');
      return;
    }

    const existing = rooms[roomId];
    if (!existing && Object.keys(rooms).length >= MAX_ROOMS) {
      socket.emit('error_message', 'Server is busy right now. Please try again in a moment.');
      return;
    }
    if (existing && clientId && existing.hostClientId === clientId) {
      // Idempotent reconnect by the same host
      existing.lastActiveAt = Date.now();
      const hostPlayer = findPlayer(existing, socket.id, clientId, username);
      if (hostPlayer) {
        clearGraceTimer(roomId, getPlayerKey(hostPlayer));
        hostPlayer.id = socket.id;
        hostPlayer.name = username;
        hostPlayer.avatar = avatar;
        hostPlayer.connected = true;
      }
      socket.join(roomId);
      const players = sanitizeRoomPlayers(existing);
      socket.emit('room_created', { roomId, status: existing.status, players });
      io.to(roomId).emit('leaderboard_update', { roomId, status: existing.status, players });
      return;
    }

    if (existing && clientId && existing.hostClientId !== clientId) {
      socket.emit('error_message', 'That room code is already in use. Please try again.');
      return;
    }

    const hostPlayer = {
      id: socket.id,
      clientId,
      name: username,
      avatar,
      score: 0,
      time: 0,
      currentStage: 0,
      isFinished: false,
      connected: true,
      isHost: true,
      words: [],
      meanings: {}
    };

    rooms[roomId] = {
      hostClientId: clientId,
      players: [hostPlayer],
      status: 'waiting',
      createdAt: Date.now(),
      lastActiveAt: Date.now()
    };

    socket.join(roomId);
    const players = sanitizeRoomPlayers(rooms[roomId]);
    socket.emit('room_created', { roomId, status: 'waiting', players });
    console.log(`[ROOM CREATED] ID: ${roomId} | Host: ${username} | Client: ${clientId || socket.id}`);
  });

  // 2. GUEST / RECONNECT: Join a Room
  socket.on('join_room', (data) => {
    const roomId = cleanRoomId(data?.roomId);
    const username = cleanName(data?.username, 'Guest');
    const clientId = cleanClientId(data?.clientId);
    const avatar = String(data?.avatar || '🤓').slice(0, 8);
    console.log(`[JOIN ATTEMPT] ID: ${roomId} | User: ${username} | Client: ${clientId || socket.id}`);

    const room = rooms[roomId];
    if (!room) {
      console.warn(`[JOIN FAILED] Room "${roomId}" not found. Active rooms: ${Object.keys(rooms).length}`);
      socket.emit('error_message', `Room "${roomId || 'EMPTY'}" was not found. Make sure both players are on the same site, the host sees "Connected", and the host keeps their room open.`);
      return;
    }
    room.lastActiveAt = Date.now();

    let player = findPlayer(room, socket.id, clientId, username);
    const isNewPlayer = !player;

    if (isNewPlayer) {
      if (room.players.length >= MAX_PLAYERS) {
        socket.emit('error_message', `Room is full. Maximum ${MAX_PLAYERS} players allowed.`);
        return;
      }
      player = {
        id: socket.id,
        clientId,
        name: username,
        avatar,
        score: 0,
        time: 0,
        currentStage: room.status === 'playing' ? 1 : 0,
        isFinished: false,
        connected: true,
        isHost: false,
        words: [],
        meanings: {}
      };
      room.players.push(player);
    } else {
      clearGraceTimer(roomId, getPlayerKey(player));
      player.id = socket.id;
      player.name = username;
      player.avatar = avatar || player.avatar;
      player.connected = true;
      if (clientId && !player.clientId) player.clientId = clientId;
    }

    socket.join(roomId);
    const players = sanitizeRoomPlayers(room);

    socket.emit('room_joined', { roomId, status: room.status, players });

    if (isNewPlayer || room.status === 'waiting') {
      io.to(roomId).emit('player_joined', {
        roomId,
        status: room.status,
        players,
        message: `${username} joined the room.`
      });
    }

    io.to(roomId).emit('leaderboard_update', {
      roomId,
      status: room.status,
      players
    });

    console.log(`[JOIN SUCCESS] ID: ${roomId} | User: ${username} | Reconnect: ${!isNewPlayer}`);
  });

  // 3. BATTLE: Update Score, Stage, Words & Meanings
  socket.on('update_score', (data) => {
    const roomId = cleanRoomId(data?.roomId);
    const room = rooms[roomId];
    if (!room) return;

    const clientId = cleanClientId(data?.clientId);
    const username = cleanName(data?.username, '');
    let player = findPlayer(room, socket.id, clientId, username);

    // If a player somehow rejoined after a server restart or missed join, gracefully add them
    if (!player && username && room.players.length < MAX_PLAYERS) {
      player = {
        id: socket.id,
        clientId,
        name: username,
        avatar: String(data?.avatar || '🤓').slice(0, 8),
        score: 0,
        time: 0,
        currentStage: 1,
        isFinished: false,
        connected: true,
        isHost: false,
        words: [],
        meanings: {}
      };
      room.players.push(player);
      socket.join(roomId);
    }

    if (!player) return;

    room.lastActiveAt = Date.now();
    clearGraceTimer(roomId, getPlayerKey(player));
    player.id = socket.id;
    player.connected = true;
    if (username) player.name = username;
    if (data?.avatar) player.avatar = String(data.avatar).slice(0, 8);
    if (data.score !== undefined && Number.isFinite(Number(data.score))) {
      const nextScore = Math.max(0, Math.min(MAX_SCORE, Math.round(Number(data.score))));
      const prevScore = Number(player.score) || 0;
      if (nextScore <= prevScore || (nextScore - prevScore) <= MAX_SCORE_DELTA) {
        player.score = nextScore;
      }
    }
    if (data.time !== undefined && Number.isFinite(Number(data.time))) {
      player.time = Math.max(0, Number(data.time));
    }
    if (data.currentStage !== undefined && Number.isFinite(Number(data.currentStage))) {
      player.currentStage = Math.max(player.currentStage || 0, Number(data.currentStage));
    }
    if (data.isFinished !== undefined) {
      player.isFinished = Boolean(player.isFinished || data.isFinished);
    }
    mergeWords(player, data.words);
    mergeMeanings(player, data.meanings);

    socket.join(roomId);
    io.to(roomId).emit('leaderboard_update', {
      roomId,
      status: room.status,
      players: sanitizeRoomPlayers(room)
    });
  });

  // 4. REQUEST SNAPSHOT: Explicitly fetch latest room leaderboard
  socket.on('request_leaderboard', (data) => {
    const roomId = cleanRoomId(typeof data === 'string' ? data : data?.roomId);
    const room = rooms[roomId];
    if (!room) {
      socket.emit('leaderboard_missing', { roomId });
      return;
    }
    socket.join(roomId);
    socket.emit('leaderboard_update', {
      roomId,
      status: room.status,
      players: sanitizeRoomPlayers(room)
    });
  });

  // 5. START GAME: Host starts for everyone
  socket.on('start_game', (payload) => {
    const roomId = cleanRoomId(typeof payload === 'string' ? payload : payload?.roomId);
    const clientId = typeof payload === 'object' ? cleanClientId(payload?.clientId) : '';
    const room = rooms[roomId];
    if (!room) {
      socket.emit('error_message', 'Room no longer exists. Please create a new room.');
      return;
    }
    if (clientId && room.hostClientId && clientId !== room.hostClientId) {
      socket.emit('error_message', 'Only the host can start the match.');
      return;
    }
    if (room.players.length < 2) {
      socket.emit('error_message', 'Wait for at least one competitor to join before starting.');
      return;
    }
    room.status = 'playing';
    room.startedAt = Date.now();
    const players = sanitizeRoomPlayers(room);
    io.to(roomId).emit('game_started', { roomId, players });
    console.log(`[GAME STARTED] Room: ${roomId} | Players: ${players.length}`);
  });

  // 6. EXPLICIT LEAVE: Player intentionally exits multiplayer
  socket.on('leave_room', (data) => {
    const roomId = cleanRoomId(data?.roomId);
    const room = rooms[roomId];
    if (!room) return;
    const clientId = cleanClientId(data?.clientId);
    const username = cleanName(data?.username, '');
    const player = findPlayer(room, socket.id, clientId, username);
    if (!player) return;

    const idx = room.players.indexOf(player);
    if (idx !== -1) {
      const [removed] = room.players.splice(idx, 1);
      clearGraceTimer(roomId, getPlayerKey(removed));
      socket.leave(roomId);

      if (room.players.length === 0) {
        delete rooms[roomId];
      } else {
        // Reassign host if the host left while waiting
        if (removed.clientId && removed.clientId === room.hostClientId) {
          room.hostClientId = room.players[0].clientId || '';
          room.players[0].isHost = true;
        }
        const players = sanitizeRoomPlayers(room);
        io.to(roomId).emit('player_left', {
          roomId,
          status: room.status,
          players,
          message: `${removed.name} left the room.`
        });
        io.to(roomId).emit('leaderboard_update', {
          roomId,
          status: room.status,
          players
        });
      }
    }
  });

  socket.on('disconnect', () => {
    console.log(`[DISCONNECT] Socket: ${socket.id}`);

    for (const roomId of Object.keys(rooms)) {
      const room = rooms[roomId];
      const player = room.players.find((p) => p.id === socket.id);
      if (!player) continue;

      player.connected = false;
      const pKey = getPlayerKey(player);
      clearGraceTimer(roomId, pKey);

      const graceMs = room.status === 'playing' ? PLAYING_GRACE_MS : WAITING_GRACE_MS;

      // Grace window preserves rooms & scores during MPA HTML page transitions
      const timer = setTimeout(() => {
        disconnectTimers.delete(`${roomId}:${pKey}`);
        const activeRoom = rooms[roomId];
        if (!activeRoom) return;
        const idx = activeRoom.players.findIndex((p) => getPlayerKey(p) === pKey && !p.connected);
        if (idx === -1) return;

        // During or after gameplay, keep finished players in the results leaderboard!
        if (activeRoom.players[idx].isFinished) return;

        const [removedPlayer] = activeRoom.players.splice(idx, 1);
        console.log(`[GRACE EXPIRED] Removed player: ${removedPlayer.name} from Room: ${roomId}`);

        if (activeRoom.players.length === 0) {
          delete rooms[roomId];
          console.log(`[ROOM DELETED] Room ${roomId} is empty.`);
        } else {
          if (removedPlayer.clientId && removedPlayer.clientId === activeRoom.hostClientId) {
            activeRoom.hostClientId = activeRoom.players[0].clientId || '';
            activeRoom.players[0].isHost = true;
          }
          const players = sanitizeRoomPlayers(activeRoom);
          io.to(roomId).emit('player_left', {
            roomId,
            status: activeRoom.status,
            players,
            message: `${removedPlayer.name} disconnected.`
          });
          io.to(roomId).emit('leaderboard_update', {
            roomId,
            status: activeRoom.status,
            players
          });
        }
      }, graceMs);

      disconnectTimers.set(`${roomId}:${pKey}`, timer);
    }
  });
});

// Periodic cleanup of abandoned rooms so RAM stays clean
setInterval(() => {
  const now = Date.now();
  for (const roomId of Object.keys(rooms)) {
    const room = rooms[roomId];
    const anyConnected = room.players.some((p) => p.connected);
    const lastActive = room.lastActiveAt || room.createdAt || now;
    if (!anyConnected && now - lastActive > ROOM_IDLE_TTL_MS) {
      for (const p of room.players) clearGraceTimer(roomId, getPlayerKey(p));
      delete rooms[roomId];
      console.log(`[TTL CLEANUP] Deleted idle room: ${roomId}`);
    }
  }
}, 5 * 60 * 1000).unref();

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`
  ==========================================
  OSMOSIS STEM MULTIPLAYER IS LIVE
  Local:   http://localhost:${PORT}
  Network: http://0.0.0.0:${PORT}
  ==========================================
  `);
});
