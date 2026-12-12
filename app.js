(async function () {
  const CFG = window.APP_CONFIG;

  // 1. Dynamically load game config (?g=slug -> games/slug.js, default: CFG.DEFAULT_GAME)
  const params = new URLSearchParams(window.location.search);
  const defaultSlug = (CFG && CFG.DEFAULT_GAME) || 'default';
  const gameSlug = (params.get('g') || defaultSlug).replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  const gameScriptPath = `games/${gameSlug}.js`;

  await new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = gameScriptPath;
    s.onload = resolve;
    s.onerror = () => reject(new Error(`Konfigurace hry (${gameScriptPath}) nebyla nalezena.`));
    document.head.appendChild(s);
  }).catch(err => {
    document.getElementById('gameTitle').textContent = 'Chyba načtení hry';
    alert(err.message);
    throw err;
  });

  const GAME = window.GAME_CONFIG;

  // 2. Register Service Worker for offline caching
  const offlineBadge = document.getElementById('offlineBadge');
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register(`sw.js?game=${encodeURIComponent(gameScriptPath)}`)
      .then(() => { offlineBadge.textContent = '✅ Offline připraveno'; })
      .catch(() => { offlineBadge.textContent = '⚠️ Pouze online'; });
  } else {
    offlineBadge.textContent = '⚠️ Bez offline cache';
  }

  // Apply game branding
  document.title = GAME.title;
  document.getElementById('gameIcon').textContent = GAME.icon || '🧭';
  document.getElementById('gameTitle').textContent = GAME.title;
  document.getElementById('storyCard').textContent = GAME.story || '';
  document.getElementById('loginHintText').textContent =
    (GAME.texts && GAME.texts.loginHint) || 'Zaregistrujte tým nebo se přihlaste.';
  document.getElementById('uploadHintNote').textContent =
    (GAME.texts && GAME.texts.uploadWarningNote) || 'Doporučujeme odesílat média až na Wi-Fi.';

  // 3. LocalStorage keys scoped by gameId
  const LS_TEAM_KEY = `citygame_team_${GAME.gameId}`;
  const LS_ANSWERS_KEY = `citygame_answers_${GAME.gameId}`;
  const LS_OUTBOX_KEY = `citygame_outbox_${GAME.gameId}`; // offline pings & text submissions

  let currentTeam = JSON.parse(localStorage.getItem(LS_TEAM_KEY) || 'null');
  let savedAnswers = JSON.parse(localStorage.getItem(LS_ANSWERS_KEY) || '{}');
  let lastCoords = null;
  let pingTimer = null;

  // ==========================================
  // INDEXEDDB FOR LOCAL PHOTOS & VIDEOS
  // ==========================================
  const DB_NAME = 'CityGameMediaDB';
  const STORE_NAME = 'media';

  function openMediaDb() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function saveMediaRecord(record) {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getAllMediaForGame() {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const all = req.result || [];
        resolve(all.filter(m => m.gameId === GAME.gameId && (!currentTeam || m.teamId === currentTeam.teamId)));
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function deleteMediaRecord(id) {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  // ==========================================
  // BACKEND API & OFFLINE OUTBOX (PINGS + TEXT)
  // ==========================================
  async function postToBackend(payload) {
    const res = await fetch(CFG.APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Chyba serveru');
    return data;
  }

  async function enqueueOrSendLightRequest(payload) {
    try {
      await postToBackend(payload);
      await flushOutbox();
      return true;
    } catch (_) {
      const queue = JSON.parse(localStorage.getItem(LS_OUTBOX_KEY) || '[]');
      queue.push(payload);
      localStorage.setItem(LS_OUTBOX_KEY, JSON.stringify(queue));
      return false;
    }
  }

  async function flushOutbox() {
    const queue = JSON.parse(localStorage.getItem(LS_OUTBOX_KEY) || '[]');
    if (!queue.length) return;
    const remaining = [];
    for (let i = 0; i < queue.length; i++) {
      try {
        await postToBackend(queue[i]);
      } catch (_) {
        remaining.push(...queue.slice(i));
        break;
      }
    }
    localStorage.setItem(LS_OUTBOX_KEY, JSON.stringify(remaining));
  }

  window.addEventListener('online', flushOutbox);

  // ==========================================
  // GPS & BATTERY TRACKING (EVERY 5 MINUTES)
  // ==========================================
  async function getBatteryLevel() {
    try {
      if (navigator.getBattery) {
        const b = await navigator.getBattery();
        return Math.round(b.level * 100);
      }
    } catch (_) {}
    return undefined;
  }

  function getCurrentPositionAsync() {
    return new Promise((resolve) => {
      if (!navigator.geolocation) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        pos => {
          lastCoords = {
            lat: Number(pos.coords.latitude.toFixed(6)),
            lng: Number(pos.coords.longitude.toFixed(6)),
            accuracy: Math.round(pos.coords.accuracy)
          };
          resolve(lastCoords);
        },
        () => resolve(lastCoords),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
      );
    });
  }

  async function sendGpsPing() {
    if (!currentTeam) return;
    const statusEl = document.getElementById('gpsStatusText');
    const coords = await getCurrentPositionAsync();
    if (!coords) {
      if (statusEl) {
        statusEl.textContent = 'Poloha: nepodařilo se zjistit GPS (zkontrolujte oprávnění).';
      }
      return;
    }

    const battery = await getBatteryLevel();
    const now = new Date();
    const sentOnline = await enqueueOrSendLightRequest({
      action: 'ping',
      gameId: GAME.gameId,
      teamId: currentTeam.teamId,
      lat: coords.lat,
      lng: coords.lng,
      accuracy: coords.accuracy,
      battery: battery,
      ts: now.toISOString()
    });

    if (statusEl) {
      const timeStr = now.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });
      statusEl.textContent = sentOnline
        ? `Poloha odeslána: ${timeStr} (±${coords.accuracy} m)`
        : `Poloha uložena offline: ${timeStr} (odešle se při signálu)`;
    }
  }

  function startPingLoop() {
    if (pingTimer) clearInterval(pingTimer);
    sendGpsPing();
    pingTimer = setInterval(sendGpsPing, CFG.PING_INTERVAL_MS);
  }

  // Send immediate ping when user brings app back to foreground if > 4 min elapsed
  let lastForegroundCheck = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && currentTeam) {
      if (Date.now() - lastForegroundCheck > 4 * 60 * 1000) {
        lastForegroundCheck = Date.now();
        sendGpsPing();
      }
    }
  });

  // ==========================================
  // AUTHENTICATION (REGISTER / LOGIN)
  // ==========================================
  const authSection = document.getElementById('authSection');
  const gameSection = document.getElementById('gameSection');
  const bottomBar = document.getElementById('bottomBar');
  const authError = document.getElementById('authError');

  document.getElementById('tabRegister').addEventListener('click', () => {
    document.getElementById('tabRegister').classList.add('active');
    document.getElementById('tabLogin').classList.remove('active');
    document.getElementById('registerForm').classList.remove('hidden');
    document.getElementById('loginForm').classList.add('hidden');
    authError.textContent = '';
  });

  document.getElementById('tabLogin').addEventListener('click', () => {
    document.getElementById('tabLogin').classList.add('active');
    document.getElementById('tabRegister').classList.remove('active');
    document.getElementById('loginForm').classList.remove('hidden');
    document.getElementById('registerForm').classList.add('hidden');
    authError.textContent = '';
  });

  document.getElementById('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    authError.textContent = '';
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = 'Registruji tým...';

    try {
      const res = await postToBackend({
        action: 'register_team',
        gameId: GAME.gameId,
        teamName: document.getElementById('regTeamName').value,
        members: document.getElementById('regMembers').value,
        phone: document.getElementById('regPhone').value,
        login: document.getElementById('regLogin').value,
        password: document.getElementById('regPassword').value
      });
      currentTeam = res.team;
      localStorage.setItem(LS_TEAM_KEY, JSON.stringify(currentTeam));
      enterGame();
    } catch (err) {
      authError.textContent = err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Zaregistrovat tým a začít';
    }
  });

  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    authError.textContent = '';
    const btn = e.target.querySelector('button[type="submit"]');
    btn.disabled = true;
    btn.textContent = 'Přihlašuji...';

    try {
      const res = await postToBackend({
        action: 'login_team',
        gameId: GAME.gameId,
        login: document.getElementById('loginUser').value,
        password: document.getElementById('loginPass').value
      });
      currentTeam = res.team;
      localStorage.setItem(LS_TEAM_KEY, JSON.stringify(currentTeam));
      enterGame();
    } catch (err) {
      authError.textContent = err.message;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Přihlásit se k týmu';
    }
  });

  document.getElementById('btnLogout').addEventListener('click', () => {
    if (!confirm('Opravdu se chcete odhlásit? Lokálně uložená neodeslaná média zůstanou v tomto prohlížeči.')) return;
    localStorage.removeItem(LS_TEAM_KEY);
    currentTeam = null;
    if (pingTimer) clearInterval(pingTimer);
    renderApp();
  });

  // ==========================================
  // TASK RENDERING & TEXT SUBMISSIONS
  // ==========================================
  let activeObjectUrls = [];

  function revokeActiveObjectUrls() {
    activeObjectUrls.forEach(url => URL.revokeObjectURL(url));
    activeObjectUrls = [];
  }

  function createTrackedObjectUrl(blob) {
    const url = URL.createObjectURL(blob);
    activeObjectUrls.push(url);
    return url;
  }

  function saveDraftValue(taskId, inputId, value) {
    savedAnswers[taskId] = { ...(savedAnswers[taskId] || {}), [inputId]: value };
    try {
      localStorage.setItem(LS_ANSWERS_KEY, JSON.stringify(savedAnswers));
    } catch (_) {}
  }

  async function renderTasks() {
    const container = document.getElementById('tasksContainer');
    revokeActiveObjectUrls();
    container.innerHTML = '';
    const allMedia = await getAllMediaForGame();

    GAME.tasks.forEach(task => {
      const card = document.createElement('div');
      card.className = 'card';

      const taskState = savedAnswers[task.id] || {};
      const isSubmitted = Boolean(taskState.submitted);

      card.innerHTML = `
        <div class="task-header">
          <h3 class="task-title">${escapeHtml(task.title)}</h3>
          ${isSubmitted ? '<span class="task-done-pill">✓ Odesláno</span>' : ''}
        </div>
        <p style="margin:0 0 8px; font-size:0.95rem;">${escapeHtml(task.description)}</p>
      `;

      const textInputs = [];

      task.inputs.forEach(inp => {
        const block = document.createElement('div');
        block.className = 'input-block';

        if (inp.type === 'text' && inp.multiple) {
          const rawVal = taskState[inp.id];
          const initialVals = Array.isArray(rawVal)
            ? (rawVal.length ? rawVal : [''])
            : (rawVal ? [String(rawVal)] : ['']);

          block.innerHTML = `
            <label>${escapeHtml(inp.label || 'Odpověď')}</label>
            <div class="dynamic-text-list"></div>
            <button type="button" class="secondary small" data-action="add-text-row" style="margin-top:8px;">
              ${escapeHtml(inp.addLabel || '+ Přidat další')}
            </button>
          `;

          const listEl = block.querySelector('.dynamic-text-list');
          const addBtn = block.querySelector('button[data-action="add-text-row"]');

          const syncDraft = () => {
            const vals = Array.from(listEl.querySelectorAll('input')).map(el => el.value);
            saveDraftValue(task.id, inp.id, vals);
          };

          const updateRemoveButtons = () => {
            const rows = listEl.querySelectorAll('.dynamic-text-row');
            rows.forEach(r => {
              const rmBtn = r.querySelector('button[data-action="remove-text-row"]');
              if (rmBtn) rmBtn.classList.toggle('hidden', rows.length <= 1);
            });
          };

          const appendRow = (value = '', focusNew = false) => {
            const row = document.createElement('div');
            row.className = 'dynamic-text-row';
            row.innerHTML = `
              <input type="text" placeholder="${escapeHtml(inp.placeholder || '')}" value="${escapeHtml(value)}" />
              <button type="button" class="danger small" data-action="remove-text-row" title="Odebrat">✕</button>
            `;
            const inputEl = row.querySelector('input');
            const rmBtn = row.querySelector('button[data-action="remove-text-row"]');
            inputEl.addEventListener('input', syncDraft);
            inputEl.addEventListener('change', syncDraft);
            rmBtn.addEventListener('click', () => {
              row.remove();
              updateRemoveButtons();
              syncDraft();
            });
            listEl.appendChild(row);
            updateRemoveButtons();
            if (focusNew) inputEl.focus();
          };

          initialVals.forEach(v => appendRow(v, false));
          addBtn.addEventListener('click', () => {
            appendRow('', true);
            syncDraft();
          });

          textInputs.push({ inp, listEl });
        } else if (inp.type === 'text') {
          const val = taskState[inp.id] || '';
          block.innerHTML = `
            <label>${escapeHtml(inp.label || 'Odpověď')}</label>
            <input type="text" data-input-id="${inp.id}" placeholder="${escapeHtml(inp.placeholder || '')}" value="${escapeHtml(val)}" />
          `;
          const inputEl = block.querySelector('input');
          const syncTextDraft = () => saveDraftValue(task.id, inp.id, inputEl.value);
          inputEl.addEventListener('input', syncTextDraft);
          inputEl.addEventListener('change', syncTextDraft);
          textInputs.push({ inp, el: inputEl });
        } else if (inp.type === 'multi_text') {
          const vals = taskState[inp.id] || [];
          const fieldsHtml = (inp.fields || []).map((fieldLabel, idx) => `
            <label>${escapeHtml(fieldLabel)}</label>
            <input type="text" data-multi-idx="${idx}" value="${escapeHtml(vals[idx] || '')}" />
          `).join('');
          block.innerHTML = fieldsHtml;
          const els = Array.from(block.querySelectorAll('input'));
          const syncMultiDraft = () => saveDraftValue(task.id, inp.id, els.map(el => el.value));
          els.forEach(el => {
            el.addEventListener('input', syncMultiDraft);
            el.addEventListener('change', syncMultiDraft);
          });
          textInputs.push({ inp, els });
        } else if (inp.type === 'photo' || inp.type === 'video' || inp.type === 'audio' || inp.type === 'media') {
          const isMulti = Boolean(inp.multiple || inp.type === 'media');
          const matchingMedia = allMedia.filter(
            m => (m.taskId === task.id && m.inputId === inp.id) || (!m.taskId && m.id === `${task.id}__${inp.id}`)
          );

          const buttonsHtml = inp.type === 'media'
            ? `<div style="display:flex; gap:8px; flex-wrap:wrap;">
                 <button type="button" class="secondary" data-mode="photo">📸 Přidat fotku</button>
                 <button type="button" class="secondary" data-mode="video">🎥 Přidat video</button>
                 <button type="button" class="secondary" data-mode="audio">🎙️ Přidat audio</button>
                 <button type="button" class="secondary" data-action="pick-device-file">📁 Vybrat ze zařízení</button>
               </div>`
            : `<div style="display:flex; gap:8px; flex-wrap:wrap;">
                 <button type="button" class="secondary" data-mode="${inp.type}">
                   ${inp.type === 'photo'
                     ? (isMulti ? '📸 Přidat fotku' : '📸 Vyfotit v aplikaci')
                     : inp.type === 'video'
                       ? (isMulti ? '🎥 Přidat video' : '🎥 Natočit video v aplikaci')
                       : (isMulti ? '🎙️ Přidat audio' : '🎙️ Nahrát audio v aplikaci')}
                 </button>
                 <button type="button" class="secondary" data-action="pick-device-file">📁 Vybrat ze zařízení</button>
               </div>`;

          const defaultLabel = inp.type === 'photo'
            ? 'Fotografie'
            : inp.type === 'video'
              ? 'Video'
              : inp.type === 'audio'
                ? 'Audio'
                : 'Média';

          block.innerHTML = `
            <label>${escapeHtml(inp.label || defaultLabel)}</label>
            ${buttonsHtml}
            <div class="media-slot"></div>
          `;

          block.querySelectorAll('button[data-mode]').forEach(btn => {
            btn.addEventListener('click', () => {
              openCameraModal(task, inp, btn.dataset.mode);
            });
          });

          const pickBtn = block.querySelector('button[data-action="pick-device-file"]');
          if (pickBtn) {
            pickBtn.addEventListener('click', () => {
              openDeviceFilePicker(task, inp);
            });
          }

          const slot = block.querySelector('.media-slot');
          matchingMedia.forEach(item => {
            const sizeMb = (item.sizeBytes / (1024 * 1024)).toFixed(2);
            const statusLabel = item.uploaded ? '✅ Odesláno na server' : '💾 Uloženo v mobilu';
            const isPhoto = item.mediaType === 'FOTO';
            const isAudio = item.mediaType === 'AUDIO';
            const mediaLabel = isPhoto ? 'Fotka' : isAudio ? 'Audio' : 'Video';
            const thumbHtml = isPhoto
              ? `<img src="${createTrackedObjectUrl(item.blob)}" alt="Náhled" />`
              : `<span style="font-size:1.5rem;">${isAudio ? '🎙️' : '🎥'}</span>`;

            const row = document.createElement('div');
            row.className = isAudio ? 'media-preview media-preview-audio' : 'media-preview';
            const headerHtml = `
              <div style="display:flex; align-items:center; gap:8px;">
                ${thumbHtml}
                <div>
                  <strong>${mediaLabel} (${sizeMb} MB)</strong><br />
                  <span style="color:var(--muted);">${statusLabel}</span>
                </div>
              </div>
              <button type="button" class="danger small">Smazat</button>
            `;
            row.innerHTML = isAudio
              ? `<div class="media-preview-row">${headerHtml}</div>
                 <audio controls preload="metadata" src="${createTrackedObjectUrl(item.blob)}"></audio>`
              : headerHtml;
            row.querySelector('button').addEventListener('click', async () => {
              await deleteMediaRecord(item.id);
              await renderTasks();
              await updateQueueSummary();
            });
            slot.appendChild(row);
          });
        }

        card.appendChild(block);
      });

      // Add "Save / Send text answer" button if task has any text fields
      if (textInputs.length > 0) {
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.style.marginTop = '12px';
        saveBtn.textContent = isSubmitted ? 'Aktualizovat textovou odpověď' : 'Uložit a odeslat odpověď';

        saveBtn.addEventListener('click', async () => {
          saveBtn.disabled = true;
          const newState = { ...(savedAnswers[task.id] || {}), submitted: true };
          const summaryParts = [];

          textInputs.forEach(item => {
            if (item.inp.type === 'text' && item.inp.multiple) {
              const vals = Array.from(item.listEl.querySelectorAll('input'))
                .map(el => el.value.trim())
                .filter(Boolean);
              newState[item.inp.id] = vals.length ? vals : [''];
              const baseLabel = item.inp.label || item.inp.id;
              if (vals.length) {
                vals.forEach((v, idx) => {
                  summaryParts.push(`${baseLabel} #${idx + 1}: ${v}`);
                });
              } else {
                summaryParts.push(`${baseLabel}: `);
              }
            } else if (item.inp.type === 'text') {
              const v = item.el.value.trim();
              newState[item.inp.id] = v;
              summaryParts.push(`${item.inp.label || item.inp.id}: ${v}`);
            } else if (item.inp.type === 'multi_text') {
              const arr = item.els.map(el => el.value.trim());
              newState[item.inp.id] = arr;
              (item.inp.fields || []).forEach((fLabel, idx) => {
                summaryParts.push(`${fLabel}: ${arr[idx] || ''}`);
              });
            }
          });

          savedAnswers[task.id] = newState;
          localStorage.setItem(LS_ANSWERS_KEY, JSON.stringify(savedAnswers));

          const coords = await getCurrentPositionAsync();
          const battery = await getBatteryLevel();
          await enqueueOrSendLightRequest({
            action: 'submit_text',
            gameId: GAME.gameId,
            teamId: currentTeam.teamId,
            task: task.title,
            text: summaryParts.join(' | '),
            lat: coords ? coords.lat : '',
            lng: coords ? coords.lng : '',
            battery: battery,
            ts: new Date().toISOString()
          });

          saveBtn.disabled = false;
          renderTasks();
        });

        card.appendChild(saveBtn);
      }

      container.appendChild(card);
    });
  }

  // ==========================================
  // IN-APP CAMERA & COMPRESSED MEDIA CAPTURE
  // ==========================================
  const cameraDialog = document.getElementById('cameraDialog');
  const videoEl = document.getElementById('cameraStream');
  const audioVisualizerWrap = document.getElementById('audioVisualizerWrap');
  const audioStatusText = document.getElementById('audioStatusText');
  const audioLevelBar = document.getElementById('audioLevelBar');
  const btnCaptureAction = document.getElementById('btnCaptureAction');
  const recordTimerEl = document.getElementById('recordTimer');
  const fallbackWrap = document.getElementById('fallbackUploadWrap');
  const fallbackUploadText = document.getElementById('fallbackUploadText');
  const fallbackInput = document.getElementById('fallbackFileInput');

  let activeStream = null;
  let mediaRecorder = null;
  let recordedChunks = [];
  let recordInterval = null;
  let activeCaptureContext = null; // { task, inp, mode }
  let audioContext = null;
  let audioVizFrame = null;

  function stopAudioVisualizer() {
    if (audioVizFrame) {
      cancelAnimationFrame(audioVizFrame);
      audioVizFrame = null;
    }
    if (audioContext) {
      audioContext.close().catch(() => {});
      audioContext = null;
    }
    audioLevelBar.style.width = '0%';
    audioVisualizerWrap.classList.remove('recording');
  }

  function startAudioVisualizer(stream) {
    stopAudioVisualizer();
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      audioContext = new AudioCtx();
      const source = audioContext.createMediaStreamSource(stream);
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArray = new Uint8Array(analyser.frequencyBinCount);

      const updateLevel = () => {
        if (!audioContext) return;
        analyser.getByteTimeDomainData(dataArray);
        let sumSquares = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const normalized = (dataArray[i] - 128) / 128;
          sumSquares += normalized * normalized;
        }
        const rms = Math.sqrt(sumSquares / dataArray.length);
        const pct = Math.min(100, Math.round(rms * 320));
        audioLevelBar.style.width = `${pct}%`;
        audioVizFrame = requestAnimationFrame(updateLevel);
      };
      updateLevel();
    } catch (_) {}
  }

  function stopCameraStream() {
    if (recordInterval) {
      clearInterval(recordInterval);
      recordInterval = null;
    }
    stopAudioVisualizer();
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.stop();
    }
    mediaRecorder = null;
    if (activeStream) {
      activeStream.getTracks().forEach(t => t.stop());
      activeStream = null;
    }
    videoEl.srcObject = null;
  }

  function cancelAndCloseCaptureModal() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
      mediaRecorder.onstop = null;
    }
    stopCameraStream();
    if (cameraDialog.open) cameraDialog.close();
  }

  document.getElementById('btnCloseCamera').addEventListener('click', cancelAndCloseCaptureModal);
  cameraDialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    cancelAndCloseCaptureModal();
  });

  async function openCameraModal(task, inp, mode) {
    activeCaptureContext = { task, inp, mode };
    fallbackWrap.classList.add('hidden');
    recordTimerEl.classList.add('hidden');
    btnCaptureAction.disabled = false;

    const isVideo = mode === 'video';
    const isAudio = mode === 'audio';
    document.getElementById('cameraModalTitle').textContent = isAudio
      ? 'Nahrát audio'
      : isVideo
        ? 'Natočit video'
        : 'Vyfotit';
    btnCaptureAction.textContent = (isVideo || isAudio) ? '🔴 Spustit nahrávání' : '📸 Vyfotit';
    btnCaptureAction.className = (isVideo || isAudio) ? 'danger' : '';

    videoEl.classList.toggle('hidden', isAudio);
    audioVisualizerWrap.classList.toggle('hidden', !isAudio);
    audioVisualizerWrap.classList.remove('recording');
    audioStatusText.textContent = 'Mikrofon je připraven';
    audioLevelBar.style.width = '0%';

    // Configure fallback file input just in case
    if (isAudio) {
      fallbackInput.accept = 'audio/*';
      fallbackInput.removeAttribute('capture');
      fallbackUploadText.textContent =
        'Přímý přístup k mikrofonu není v tomto prohlížeči dostupný. Vyberte nebo nahrajte zvukový soubor:';
    } else {
      fallbackInput.accept = isVideo ? 'video/*' : 'image/*';
      fallbackInput.setAttribute('capture', 'environment');
      fallbackUploadText.textContent =
        'Přímý náhled kamery není v tomto prohlížeči dostupný. Použijte systémový fotoaparát:';
    }

    cameraDialog.showModal();

    if ((isVideo || isAudio) && typeof MediaRecorder === 'undefined') {
      fallbackWrap.classList.remove('hidden');
      btnCaptureAction.disabled = true;
      return;
    }

    try {
      const constraints = isAudio
        ? { audio: true }
        : {
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 }
            },
            audio: isVideo
          };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      if (!cameraDialog.open) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      activeStream = stream;
      if (isAudio) {
        startAudioVisualizer(activeStream);
      } else {
        videoEl.srcObject = activeStream;
      }
    } catch (_) {
      fallbackWrap.classList.remove('hidden');
      btnCaptureAction.disabled = true;
      if (isAudio) {
        audioStatusText.textContent = 'Mikrofon není dostupný';
      }
    }
  }

  btnCaptureAction.addEventListener('click', async () => {
    if (!activeCaptureContext || !activeStream) return;
    const { task, inp, mode } = activeCaptureContext;

    if (mode === 'photo') {
      btnCaptureAction.disabled = true;
      const blob = await captureCompressedPhoto(videoEl);
      await storeCapturedBlob(task, inp, blob, 'FOTO', 'jpg');
      stopCameraStream();
      cameraDialog.close();
    } else if (mode === 'audio') {
      if (!mediaRecorder || mediaRecorder.state === 'inactive') {
        startAudioRecording(inp.maxSeconds || CFG.DEFAULT_AUDIO_MAX_SEC || 120);
      } else {
        btnCaptureAction.disabled = true;
        mediaRecorder.stop();
      }
    } else {
      // Video start / stop
      if (!mediaRecorder || mediaRecorder.state === 'inactive') {
        startVideoRecording(inp.maxSeconds || CFG.DEFAULT_VIDEO_MAX_SEC || 45);
      } else {
        btnCaptureAction.disabled = true;
        mediaRecorder.stop();
      }
    }
  });

  function captureCompressedPhoto(video) {
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const scale = Math.min(1, CFG.PHOTO_MAX_WIDTH / vw);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vw * scale);
    canvas.height = Math.round(vh * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

    return new Promise(resolve => {
      canvas.toBlob(blob => resolve(blob), 'image/jpeg', CFG.PHOTO_JPEG_QUALITY);
    });
  }

  function startVideoRecording(maxSeconds) {
    recordedChunks = [];
    const mimeCandidates = ['video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'];
    const mimeType = mimeCandidates.find(m => MediaRecorder.isTypeSupported(m)) || '';

    mediaRecorder = new MediaRecorder(activeStream, {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: CFG.VIDEO_BITRATE
    });

    mediaRecorder.ondataavailable = e => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };

    mediaRecorder.onstop = async () => {
      clearInterval(recordInterval);
      const finalMime = mediaRecorder.mimeType || 'video/mp4';
      const ext = finalMime.includes('webm') ? 'webm' : 'mp4';
      const blob = new Blob(recordedChunks, { type: finalMime });
      const { task, inp } = activeCaptureContext;
      await storeCapturedBlob(task, inp, blob, 'VIDEO', ext);
      stopCameraStream();
      cameraDialog.close();
    };

    mediaRecorder.start(500);
    btnCaptureAction.textContent = '⏹️ Ukončit a uložit';
    recordTimerEl.classList.remove('hidden');

    let elapsed = 0;
    recordTimerEl.textContent = `● Nahrávání: 0 s / ${maxSeconds} s`;
    recordInterval = setInterval(() => {
      elapsed++;
      recordTimerEl.textContent = `● Nahrávání: ${elapsed} s / ${maxSeconds} s`;
      if (elapsed >= maxSeconds && mediaRecorder && mediaRecorder.state === 'recording') {
        btnCaptureAction.disabled = true;
        mediaRecorder.stop();
      }
    }, 1000);
  }

  function getAudioExtensionFromMime(mime) {
    const lower = (mime || '').toLowerCase();
    if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) return 'm4a';
    if (lower.includes('ogg')) return 'ogg';
    if (lower.includes('mpeg') || lower.includes('mp3')) return 'mp3';
    if (lower.includes('wav')) return 'wav';
    return 'webm';
  }

  function startAudioRecording(maxSeconds) {
    recordedChunks = [];
    const mimeCandidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
      'audio/ogg'
    ];
    const mimeType = mimeCandidates.find(m => MediaRecorder.isTypeSupported(m)) || '';
    const recorderOpts = {
      ...(mimeType ? { mimeType } : {}),
      ...(CFG.AUDIO_BITRATE ? { audioBitsPerSecond: CFG.AUDIO_BITRATE } : {})
    };

    try {
      mediaRecorder = new MediaRecorder(activeStream, recorderOpts);
    } catch (_) {
      mediaRecorder = new MediaRecorder(activeStream);
    }

    mediaRecorder.ondataavailable = e => {
      if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };

    mediaRecorder.onstop = async () => {
      clearInterval(recordInterval);
      const rawMime = (mediaRecorder && mediaRecorder.mimeType) || mimeType || 'audio/webm';
      const baseMime = rawMime.split(';')[0].trim() || 'audio/webm';
      const ext = getAudioExtensionFromMime(baseMime);
      const blob = new Blob(recordedChunks, { type: baseMime });
      const { task, inp } = activeCaptureContext;
      if (blob.size > 0) {
        await storeCapturedBlob(task, inp, blob, 'AUDIO', ext);
      }
      stopCameraStream();
      cameraDialog.close();
    };

    mediaRecorder.start(500);
    btnCaptureAction.textContent = '⏹️ Ukončit a uložit';
    audioVisualizerWrap.classList.add('recording');
    audioStatusText.textContent = 'Nahrávání probíhá…';
    recordTimerEl.classList.remove('hidden');

    let elapsed = 0;
    recordTimerEl.textContent = `● Nahrávání: 0 s / ${maxSeconds} s`;
    recordInterval = setInterval(() => {
      elapsed++;
      recordTimerEl.textContent = `● Nahrávání: ${elapsed} s / ${maxSeconds} s`;
      if (elapsed >= maxSeconds && mediaRecorder && mediaRecorder.state === 'recording') {
        btnCaptureAction.disabled = true;
        mediaRecorder.stop();
      }
    }, 1000);
  }

  // Fallback native file input handler (compresses photos too)
  fallbackInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file || !activeCaptureContext) return;
    const { task, inp, mode } = activeCaptureContext;

    if (mode === 'photo') {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, CFG.PHOTO_MAX_WIDTH / bmp.width);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', CFG.PHOTO_JPEG_QUALITY));
      await storeCapturedBlob(task, inp, blob, 'FOTO', 'jpg');
    } else if (mode === 'audio') {
      const nameParts = (file.name || '').split('.');
      const ext = (nameParts.length > 1 ? nameParts.pop() : getAudioExtensionFromMime(file.type)).toLowerCase();
      await storeCapturedBlob(task, inp, file, 'AUDIO', ext);
    } else {
      const ext = (file.name.split('.').pop() || 'mp4').toLowerCase();
      await storeCapturedBlob(task, inp, file, 'VIDEO', ext);
    }
    fallbackInput.value = '';
    stopCameraStream();
    cameraDialog.close();
  });

  // ==========================================
  // PICK EXISTING MEDIA FILES FROM DEVICE
  // ==========================================
  const deviceMediaInput = document.getElementById('deviceMediaInput');
  let activeDevicePickContext = null; // { task, inp }

  function detectMediaTypeForFile(inpType, file) {
    if (inpType === 'photo') return 'FOTO';
    if (inpType === 'video') return 'VIDEO';
    if (inpType === 'audio') return 'AUDIO';

    const mime = (file.type || '').toLowerCase();
    if (mime.startsWith('image/')) return 'FOTO';
    if (mime.startsWith('audio/')) return 'AUDIO';
    if (mime.startsWith('video/')) return 'VIDEO';

    const ext = getFileExtension(file.name);
    if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'heic', 'heif', 'bmp'].includes(ext)) return 'FOTO';
    if (['mp3', 'm4a', 'wav', 'ogg', 'aac', 'flac', 'opus', 'amr'].includes(ext)) return 'AUDIO';
    return 'VIDEO';
  }

  function getFileExtension(fileName) {
    const clean = String(fileName || '').trim();
    const dotIdx = clean.lastIndexOf('.');
    if (dotIdx <= 0 || dotIdx === clean.length - 1) return '';
    return clean.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function getFallbackExtension(mediaType, mime) {
    if (mediaType === 'AUDIO') return getAudioExtensionFromMime(mime);
    const lower = (mime || '').toLowerCase();
    if (mediaType === 'FOTO') {
      if (lower.includes('png')) return 'png';
      if (lower.includes('webp')) return 'webp';
      if (lower.includes('gif')) return 'gif';
      if (lower.includes('heic')) return 'heic';
      return 'jpg';
    }
    if (lower.includes('webm')) return 'webm';
    if (lower.includes('quicktime')) return 'mov';
    return 'mp4';
  }

  function openDeviceFilePicker(task, inp) {
    activeDevicePickContext = { task, inp };
    const isMulti = Boolean(inp.multiple || inp.type === 'media');
    if (inp.type === 'photo') {
      deviceMediaInput.accept = 'image/*';
    } else if (inp.type === 'video') {
      deviceMediaInput.accept = 'video/*';
    } else if (inp.type === 'audio') {
      deviceMediaInput.accept = 'audio/*';
    } else {
      deviceMediaInput.accept = 'image/*,video/*,audio/*';
    }
    deviceMediaInput.multiple = isMulti;
    deviceMediaInput.value = '';
    deviceMediaInput.click();
  }

  deviceMediaInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    const ctx = activeDevicePickContext;
    deviceMediaInput.value = '';
    if (!files.length || !ctx) return;

    const { task, inp } = ctx;
    const isMulti = Boolean(inp.multiple || inp.type === 'media');
    const selectedFiles = isMulti ? files : [files[0]];
    const coords = await getCurrentPositionAsync();
    const battery = await getBatteryLevel();

    for (const file of selectedFiles) {
      const mediaType = detectMediaTypeForFile(inp.type, file);
      const ext = getFileExtension(file.name) || getFallbackExtension(mediaType, file.type);
      await storeCapturedBlob(task, inp, file, mediaType, ext, {
        skipRender: true,
        coords,
        battery
      });
    }

    await renderTasks();
    await updateQueueSummary();
  });

  async function storeCapturedBlob(task, inp, blob, mediaType, ext, opts = {}) {
    const coords = opts.coords !== undefined ? opts.coords : await getCurrentPositionAsync();
    const battery = opts.battery !== undefined ? opts.battery : await getBatteryLevel();
    const isMulti = Boolean(inp.multiple || inp.type === 'media');
    const shortUid = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2, 10)).slice(0, 6);
    const id = isMulti ? `${task.id}__${inp.id}__${shortUid}` : `${task.id}__${inp.id}`;
    const fileName = isMulti ? `${inp.id}_${shortUid}.${ext}` : `${inp.id}.${ext}`;
    const fallbackMime = mediaType === 'FOTO'
      ? 'image/jpeg'
      : mediaType === 'AUDIO'
        ? 'audio/webm'
        : 'video/mp4';

    await saveMediaRecord({
      id,
      gameId: GAME.gameId,
      teamId: currentTeam.teamId,
      taskId: task.id,
      taskTitle: task.title,
      inputId: inp.id,
      mediaType,
      fileName,
      mimeType: (blob.type || fallbackMime).split(';')[0].trim(),
      blob,
      sizeBytes: blob.size,
      lat: coords ? coords.lat : '',
      lng: coords ? coords.lng : '',
      battery,
      ts: new Date().toISOString(),
      uploaded: false
    });

    if (!opts.skipRender) {
      await renderTasks();
      await updateQueueSummary();
    }
  }

  // ==========================================
  // DELAYED UPLOAD WITH DATA USAGE WARNING
  // ==========================================
  const uploadDialog = document.getElementById('uploadDialog');
  const btnOpenUploadModal = document.getElementById('btnOpenUploadModal');
  const btnConfirmUpload = document.getElementById('btnConfirmUpload');
  const btnCancelUpload = document.getElementById('btnCancelUpload');

  async function getPendingMedia() {
    const all = await getAllMediaForGame();
    return all.filter(m => !m.uploaded);
  }

  async function updateQueueSummary() {
    const pending = await getPendingMedia();
    const totalBytes = pending.reduce((sum, item) => sum + item.sizeBytes, 0);
    const totalMb = (totalBytes / (1024 * 1024)).toFixed(2);

    document.getElementById('queueSummaryText').textContent =
      pending.length === 1
        ? '1 soubor připraven k odeslání'
        : `${pending.length} souborů připraveno k odeslání`;

    document.getElementById('queueSizeText').textContent =
      pending.length > 0
        ? `Celková velikost: ${totalMb} MB (uloženo lokálně)`
        : 'Žádná neodeslaná média v paměti';

    btnOpenUploadModal.disabled = pending.length === 0;
  }

  btnOpenUploadModal.addEventListener('click', async () => {
    const pending = await getPendingMedia();
    if (!pending.length) return;

    const totalBytes = pending.reduce((sum, item) => sum + item.sizeBytes, 0);
    const totalMb = (totalBytes / (1024 * 1024)).toFixed(2);
    const photosCount = pending.filter(m => m.mediaType === 'FOTO').length;
    const videosCount = pending.filter(m => m.mediaType === 'VIDEO').length;
    const audioCount = pending.filter(m => m.mediaType === 'AUDIO').length;
    const breakdownParts = [];
    if (photosCount) breakdownParts.push(`${photosCount}× foto`);
    if (videosCount) breakdownParts.push(`${videosCount}× video`);
    if (audioCount) breakdownParts.push(`${audioCount}× audio`);
    const breakdownText = breakdownParts.length ? ` (${breakdownParts.join(', ')})` : '';

    document.getElementById('uploadConfirmMessage').innerHTML =
      `Chystáte se odeslat <strong>${pending.length} souborů</strong>` +
      `${breakdownText} o celkové velikosti <strong>${totalMb} MB</strong>.<br><br>` +
      `Pokud nejste připojeni k Wi-Fi, tato akce spotřebuje přibližně <strong>${totalMb} MB mobilních dat</strong>. Chcete pokračovat?`;

    document.getElementById('uploadProgressArea').classList.add('hidden');
    document.getElementById('uploadDialogActions').classList.remove('hidden');
    uploadDialog.showModal();
  });

  btnCancelUpload.addEventListener('click', () => uploadDialog.close());

  btnConfirmUpload.addEventListener('click', async () => {
    const pending = await getPendingMedia();
    if (!pending.length) return;

    const progressArea = document.getElementById('uploadProgressArea');
    const progressBar = document.getElementById('uploadProgressBar');
    const progressStatus = document.getElementById('uploadProgressStatus');

    document.getElementById('uploadDialogActions').classList.add('hidden');
    progressArea.classList.remove('hidden');

    try {
      await flushOutbox();

      for (let i = 0; i < pending.length; i++) {
        const item = pending[i];
        progressStatus.textContent = `Odesílám (${i + 1}/${pending.length}): ${item.taskTitle}...`;
        progressBar.style.width = `${Math.round((i / pending.length) * 100)}%`;

        // Step 1: Request Drive Resumable Upload URL from Apps Script
        const initRes = await postToBackend({
          action: 'init_upload',
          gameId: GAME.gameId,
          teamId: currentTeam.teamId,
          task: item.taskTitle,
          fileName: item.fileName,
          mimeType: item.mimeType,
          origin: window.location.origin
        });

        // Step 2: Stream binary Blob directly to Google Drive
        const putRes = await fetch(initRes.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': item.mimeType },
          body: item.blob
        });
        if (!putRes.ok) {
          throw new Error(`Nahrávání souboru ${item.fileName} na Google Drive selhalo.`);
        }
        const driveFile = await putRes.json();

        // Step 3: Record row in team's Google Sheet
        await postToBackend({
          action: 'finalize_upload',
          gameId: GAME.gameId,
          teamId: currentTeam.teamId,
          task: item.taskTitle,
          mediaType: item.mediaType,
          fileId: driveFile.id,
          lat: item.lat,
          lng: item.lng,
          battery: item.battery,
          ts: item.ts
        });

        item.uploaded = true;
        await saveMediaRecord(item);
      }

      progressBar.style.width = '100%';
      progressStatus.textContent = '✅ Všechny soubory byly úspěšně odeslány!';
      await renderTasks();
      await updateQueueSummary();
      setTimeout(() => uploadDialog.close(), 1200);
    } catch (err) {
      progressStatus.textContent = `❌ Chyba: ${err.message}. Zkuste to prosím znovu na stabilním připojení.`;
      document.getElementById('uploadDialogActions').classList.remove('hidden');
    }
  });

  // ==========================================
  // VIEW ROUTING
  // ==========================================
  function enterGame() {
    authSection.classList.add('hidden');
    gameSection.classList.remove('hidden');
    bottomBar.classList.remove('hidden');
    document.getElementById('teamNameDisplay').textContent = `Tým: ${currentTeam.teamName}`;
    renderTasks();
    updateQueueSummary();
    startPingLoop();
    flushOutbox();
  }

  function renderApp() {
    if (currentTeam) {
      enterGame();
    } else {
      authSection.classList.remove('hidden');
      gameSection.classList.add('hidden');
      bottomBar.classList.add('hidden');
    }
  }

  renderApp();
})();

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
