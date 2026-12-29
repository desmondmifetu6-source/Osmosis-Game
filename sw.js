// =====================================================================
// FILE: sw.js (Osmosis Service Worker - Offline & PWA Engine)
// =====================================================================
const CACHE_NAME = 'osmosis-core-v53';
const DATA_CACHE_NAME = 'osmosis-data-v1';

// Heavy dictionary bundles cached persistently across app updates (bump DATA_CACHE_NAME only when dictionary data changes)
const DATA_ASSETS = [
  './core_dictionary.js',
  './hunt_dictionary.js',
  './core_dictionary_diagrams.js'
];

// Core Application Shell: essential files for full offline play
const PRECACHE_ASSETS = [
  './',
  './index.html',
  './index.js',
  './01_home_menu.html',
  './01_home_menu.js',
  './manifest.json',
  './core_styles.css',
  './core_shared_state.js',
  './micro_animations.js',
  './micro_animations/successfully-done.json',
  './micro_animations/hatching-chick.json',
  './micro_animations/Done.mp4',
  './micro_animations/Success Loader.mp4',
  './micro_animations/Successfully Done.mp4',
  './core_formula_renderer.js',
  './core_distractor_engine.js',
  './core_diagram_data.js',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/osmosis-favicon.svg',
  './assets/forest_canopy_backdrop.jpg',
  './02_campaign_setup.html',
  './02_campaign_setup.js',
  './02b_personal_study_setup.html',
  './02b_personal_study_setup.js',
  './03_stage1_word_selection.html',
  './03_stage1_word_selection.js',
  './04_stage2_word_fillin.html',
  './04_stage2_word_fillin.js',
  './05_stage3_flash_recall.html',
  './05_stage3_flash_recall.js',
  './06_stage4_self_recall.html',
  './06_stage4_self_recall.js',
  './07_stage5_meaning_exposure.html',
  './07_stage5_meaning_exposure.js',
  './08_stage6_definition_selection.html',
  './08_stage6_definition_selection.js',
  './08b_stage6b_meaning_dropdown.html',
  './08b_stage6b_meaning_dropdown.js',
  './10_stage8_hall_of_fame_intro.html',
  './10_stage8_recall_test.html',
  './10_stage8_recall_test.js',
  './10b_stage8_complete.html',
  './11_results.html',
  './11_results.js',
  './multiplayer_lobby.html',
  './multiplayer_lobby.js',
  './multiplayer_results.html',
  './multiplayer_results.js',
  './module_word_hunt.html',
  './module_word_hunt.js',
  './module_library.html',
  './module_library.js',
  './module_archives.html',
  './module_archives.js',
  './module_profile.html',
  './module_profile.js',
  './module_about.html',
  './module_contributors.html',
  './module_ai_tutor.html',
  './module_ai_tutor.js',
  './module_play_physical.html',
  './privacy.html',
  './assets/wood_workbench_bg.jpg'
];

// Listen for skipWaiting messages from client
self.addEventListener('message', (event) => {
  if (event.data && (event.data.action === 'skipWaiting' || event.data === 'skipWaiting')) {
    self.skipWaiting();
  }
});

// 1. INSTALL: Pre-cache the shell cleanly, and cache heavy dictionary data only if missing
self.addEventListener('install', (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(CACHE_NAME).then(async (cache) => {
        for (const asset of PRECACHE_ASSETS) {
          try {
            await cache.add(new Request(asset, { cache: 'reload' }));
          } catch (err) {
            console.warn('[Service Worker] Could not pre-cache:', asset, err.message);
          }
        }
      }),
      caches.open(DATA_CACHE_NAME).then(async (dataCache) => {
        for (const asset of DATA_ASSETS) {
          try {
            const existing = await dataCache.match(asset, { ignoreSearch: true });
            if (!existing) {
              await dataCache.add(new Request(asset));
            }
          } catch (err) {
            console.warn('[Service Worker] Could not pre-cache data:', asset, err.message);
          }
        }
      })
    ]).then(() => self.skipWaiting())
  );
});

// 2. ACTIVATE: Purge obsolete caches while preserving persistent dictionary data cache
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && key !== DATA_CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// 3. FETCH: Cache-First for heavy dictionary bundles, Network-First (with ETag revalidation) for UI code,
//           Stale-While-Revalidate for media assets.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Skip socket.io, API calls, non-GET requests, and audio/Range streaming requests
  // (bypassing Range keeps MP3 streaming & seeking smooth on Chrome/Safari)
  if (
    request.method !== 'GET' ||
    url.pathname.includes('/socket.io/') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/music/') ||
    request.headers.get('range')
  ) {
    return;
  }

  // Cross-origin requests (e.g. external CDNs): let browser handle
  if (url.origin !== self.location.origin) {
    return;
  }

  const isHeavyData = /\/(core_dictionary|hunt_dictionary|core_dictionary_diagrams)\.js$/i.test(url.pathname);
  if (isHeavyData) {
    event.respondWith(
      caches.open(DATA_CACHE_NAME).then((dataCache) =>
        dataCache.match(request, { ignoreSearch: true }).then((cachedResponse) => {
          if (cachedResponse) return cachedResponse;
          return fetch(request).then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              dataCache.put(request, networkResponse.clone());
            }
            return networkResponse;
          });
        })
      )
    );
    return;
  }

  const isCodeAsset =
    request.mode === 'navigate' ||
    /\.(html|js|css)$/i.test(url.pathname) ||
    url.pathname === '/';

  // Network-First with ETag revalidation (no-cache instead of no-store) so unchanged files use tiny 304s
  if (isCodeAsset) {
    event.respondWith(
      fetch(request.url, { cache: 'no-cache' })
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        })
        .catch(() =>
          caches.match(request, { ignoreSearch: true }).then((cachedResponse) => {
            if (cachedResponse) return cachedResponse;
            if (request.mode === 'navigate' || (request.headers.get('accept') && request.headers.get('accept').includes('text/html'))) {
              return caches.match('./01_home_menu.html') || caches.match('./index.html');
            }
          })
        )
    );
    return;
  }

  // Stale-While-Revalidate for heavy static media assets (images, video, JSON, audio)
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        })
        .catch(() => null);

      if (cachedResponse) {
        return cachedResponse;
      }

      return fetchPromise;
    })
  );
});
