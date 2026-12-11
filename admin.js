(async function () {
  const CFG = window.APP_CONFIG;
  if (!CFG || !CFG.APPS_SCRIPT_URL) {
    alert('Chybí konfigurace APPS_SCRIPT_URL v souboru config.js.');
    return;
  }

  const LS_GAME_ID_KEY = 'citygame_admin_last_game_id';
  const TEAM_COLORS = [
    '#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c',
    '#0891b2', '#db2777', '#65a30d', '#4f46e5', '#b45309'
  ];

  // ==========================================
  // STATE
  // ==========================================
  let activeGameId = '';
  let teamsLatest = []; // from get_latest
  let teamColorMap = new Map(); // teamId -> hex color
  let teamMarkers = new Map(); // teamId -> L.Marker
  let trajectoryCache = new Map(); // teamId -> { team, points, submissions }
  let trajectoryLayers = new Map(); // teamId -> L.LayerGroup
  let visibleTrajectories = new Set(); // teamIds currently showing trajectory on map
  let submissionMarkerIndex = new Map(); // `${teamId}__${idx}` -> L.Marker

  let selectedTeamId = null;
  let activeSubFilter = 'ALL';
  let pollTimer = null;
  let hasFittedInitialBounds = false;
  let isFetchingLatest = false;

  // ==========================================
  // DOM ELEMENTS
  // ==========================================
  const gameIconEl = document.getElementById('gameIcon');
  const gameTitleEl = document.getElementById('gameTitle');
  const gameIdForm = document.getElementById('gameIdForm');
  const gameIdInput = document.getElementById('gameIdInput');
  const pollIntervalSelect = document.getElementById('pollIntervalSelect');
  const btnRefresh = document.getElementById('btnRefresh');
  const btnFitAll = document.getElementById('btnFitAll');
  const lastUpdateBadge = document.getElementById('lastUpdateBadge');

  const workspace = document.getElementById('workspace');
  const tabMobileList = document.getElementById('tabMobileList');
  const tabMobileMap = document.getElementById('tabMobileMap');

  const teamListView = document.getElementById('teamListView');
  const errorBanner = document.getElementById('errorBanner');
  const teamsSummaryText = document.getElementById('teamsSummaryText');
  const teamListContainer = document.getElementById('teamListContainer');
  const btnShowAllTrajectories = document.getElementById('btnShowAllTrajectories');
  const btnHideAllTrajectories = document.getElementById('btnHideAllTrajectories');

  const teamDetailView = document.getElementById('teamDetailView');
  const btnBackToList = document.getElementById('btnBackToList');
  const btnRefreshDetail = document.getElementById('btnRefreshDetail');
  const detailColorDot = document.getElementById('detailColorDot');
  const detailTeamName = document.getElementById('detailTeamName');
  const detailErrorBanner = document.getElementById('detailErrorBanner');
  const detailInfoGrid = document.getElementById('detailInfoGrid');
  const btnFocusTeam = document.getElementById('btnFocusTeam');
  const btnExportGpx = document.getElementById('btnExportGpx');
  const chkShowPolyline = document.getElementById('chkShowPolyline');
  const lblShowPolyline = document.getElementById('lblShowPolyline');
  const chkShowPingDots = document.getElementById('chkShowPingDots');
  const chkShowSubPins = document.getElementById('chkShowSubPins');
  const lblShowSubPins = document.getElementById('lblShowSubPins');
  const submissionFilters = document.getElementById('submissionFilters');
  const submissionsList = document.getElementById('submissionsList');

  // ==========================================
  // LEAFLET MAP SETUP
  // ==========================================
  const osmLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; OpenStreetMap contributors'
  });

  const topoLayer = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    maxZoom: 17,
    attribution: '&copy; OpenTopoMap (CC-BY-SA)'
  });

  const map = L.map('map', {
    center: [49.8175, 15.473],
    zoom: 7,
    layers: [osmLayer]
  });

  L.control.layers(
    { 'OpenStreetMap': osmLayer, 'OpenTopoMap (terén)': topoLayer },
    {},
    { position: 'topright' }
  ).addTo(map);

  const liveMarkersGroup = L.layerGroup().addTo(map);
  const trajectoriesRootGroup = L.layerGroup().addTo(map);

  // ==========================================
  // INITIAL GAME RESOLUTION
  // ==========================================
  async function tryLoadGameConfig(slug) {
    return new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = `games/${slug}.js`;
      s.onload = () => resolve(window.GAME_CONFIG || null);
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    });
  }

  async function resolveInitialGame() {
    const params = new URLSearchParams(window.location.search);
    const paramGameId = (params.get('gameId') || '').trim();
    const paramSlug = (params.get('g') || '').replace(/[^a-zA-Z0-9_-]/g, '');

    if (paramSlug) {
      const gameCfg = await tryLoadGameConfig(paramSlug);
      if (gameCfg) {
        applyGameBranding(gameCfg);
        activeGameId = paramGameId || gameCfg.gameId || '';
      }
    }

    if (!activeGameId && paramGameId) {
      activeGameId = paramGameId;
    }

    if (!activeGameId) {
      const defaultSlug = ((CFG && CFG.DEFAULT_GAME) || 'default').replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
      const defaultCfg = await tryLoadGameConfig(defaultSlug);
      if (defaultCfg) {
        applyGameBranding(defaultCfg);
        activeGameId = defaultCfg.gameId || '';
      } else {
        const savedId = localStorage.getItem(LS_GAME_ID_KEY);
        if (savedId) activeGameId = savedId;
      }
    }

    gameIdInput.value = activeGameId;
  }

  function applyGameBranding(gameCfg) {
    if (!gameCfg) return;
    gameIconEl.textContent = gameCfg.icon || '🗺️';
    gameTitleEl.textContent = `${gameCfg.title || 'Městská hra'} – Admin`;
    document.title = `Admin – ${gameCfg.title || 'Městská hra'}`;
  }

  // ==========================================
  // BACKEND API
  // ==========================================
  async function postToBackend(payload) {
    const res = await fetch(CFG.APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      throw new Error(`Server vrátil chybu HTTP ${res.status}`);
    }
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || 'Chyba serveru');
    return data;
  }

  // ==========================================
  // DATA LOADING & POLLING
  // ==========================================
  async function fetchLatestTeams({ fitBoundsIfFirst = false } = {}) {
    if (!activeGameId) {
      showListError('Zadejte ID hry (gameId) v horní liště a klikněte na Načíst.');
      lastUpdateBadge.textContent = 'Bez ID hry';
      return;
    }
    if (isFetchingLatest) return;
    isFetchingLatest = true;
    btnRefresh.disabled = true;

    try {
      hideListError();
      const res = await postToBackend({
        action: 'get_latest',
        gameId: activeGameId
      });

      teamsLatest = Array.isArray(res.teams) ? res.teams : [];
      assignTeamColors(teamsLatest);
      renderLiveMarkers();
      renderTeamList();

      if (selectedTeamId) {
        renderTeamDetailHeaderAndInfo();
      }

      if (fitBoundsIfFirst && !hasFittedInitialBounds) {
        const fitted = fitMapToAllTeams();
        if (fitted) hasFittedInitialBounds = true;
      }

      const nowStr = new Date().toLocaleTimeString('cs-CZ', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
      lastUpdateBadge.textContent = `Aktualizováno ${nowStr}`;
      lastUpdateBadge.classList.remove('error');
    } catch (err) {
      showListError(`Nepodařilo se načíst polohy týmů: ${err.message}`);
      lastUpdateBadge.textContent = 'Chyba připojení';
      lastUpdateBadge.classList.add('error');
    } finally {
      isFetchingLatest = false;
      btnRefresh.disabled = false;
    }
  }

  async function fetchTeamTrajectory(teamId, { forceRefresh = false } = {}) {
    if (!forceRefresh && trajectoryCache.has(teamId)) {
      return trajectoryCache.get(teamId);
    }
    const res = await postToBackend({
      action: 'get_trajectory',
      gameId: activeGameId,
      teamId
    });
    const record = {
      team: res.team || null,
      points: Array.isArray(res.points) ? res.points : [],
      submissions: Array.isArray(res.submissions) ? res.submissions : []
    };
    trajectoryCache.set(teamId, record);
    return record;
  }

  function startPolling() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    const ms = Number(pollIntervalSelect.value);
    if (ms > 0) {
      pollTimer = setInterval(() => {
        fetchLatestTeams();
      }, ms);
    }
  }

  function resetForNewGame(newGameId) {
    activeGameId = newGameId.trim();
    localStorage.setItem(LS_GAME_ID_KEY, activeGameId);

    const url = new URL(window.location.href);
    if (activeGameId) {
      url.searchParams.set('gameId', activeGameId);
    } else {
      url.searchParams.delete('gameId');
    }
    window.history.replaceState({}, '', url.toString());

    teamsLatest = [];
    teamColorMap.clear();
    teamMarkers.clear();
    trajectoryCache.clear();
    trajectoryLayers.clear();
    visibleTrajectories.clear();
    submissionMarkerIndex.clear();
    liveMarkersGroup.clearLayers();
    trajectoriesRootGroup.clearLayers();
    selectedTeamId = null;
    hasFittedInitialBounds = false;

    showListView();
    fetchLatestTeams({ fitBoundsIfFirst: true });
    startPolling();
  }

  // ==========================================
  // COLORS & FRESHNESS HELPERS
  // ==========================================
  function assignTeamColors(teams) {
    teams.forEach((t) => {
      if (!teamColorMap.has(t.teamId)) {
        const color = TEAM_COLORS[teamColorMap.size % TEAM_COLORS.length];
        teamColorMap.set(t.teamId, color);
      }
    });
  }

  function getTeamColor(teamId) {
    return teamColorMap.get(teamId) || '#2563eb';
  }

  function getFreshnessInfo(isoTs) {
    if (!isoTs) {
      return {
        status: 'none',
        label: 'Bez polohy',
        badgeClass: 'badge-none',
        relativeText: 'Zatím bez polohy',
        ageMinutes: Infinity
      };
    }
    const ms = Date.parse(isoTs);
    if (Number.isNaN(ms)) {
      return {
        status: 'none',
        label: 'Neznámý čas',
        badgeClass: 'badge-none',
        relativeText: String(isoTs),
        ageMinutes: Infinity
      };
    }
    const ageMinutes = Math.max(0, (Date.now() - ms) / 60000);
    const relativeText = formatRelativeMinutes(ageMinutes);

    if (ageMinutes < 10) {
      return { status: 'fresh', label: 'Aktivní', badgeClass: 'badge-fresh', relativeText, ageMinutes };
    }
    if (ageMinutes < 25) {
      return { status: 'delayed', label: 'Zpožděno', badgeClass: 'badge-delayed', relativeText, ageMinutes };
    }
    return { status: 'stale', label: 'Neaktivní', badgeClass: 'badge-stale', relativeText, ageMinutes };
  }

  function formatRelativeMinutes(mins) {
    if (mins < 1) return 'právě teď';
    const rounded = Math.round(mins);
    if (rounded < 60) return `před ${rounded} min`;
    const hours = Math.floor(rounded / 60);
    const remMin = rounded % 60;
    if (hours < 24) {
      return remMin > 0 ? `před ${hours} h ${remMin} min` : `před ${hours} h`;
    }
    const days = Math.floor(hours / 24);
    return days === 1 ? 'před 1 dnem' : `před ${days} dny`;
  }

  function parseTimestamp(rawTs) {
    if (!rawTs) return null;
    if (rawTs instanceof Date) return Number.isNaN(rawTs.getTime()) ? null : rawTs;
    const str = String(rawTs).trim();
    if (!str) return null;
    // Handle 'YYYY-MM-DD HH:mm:ss' reliably across browsers
    const isoCandidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)
      ? str.replace(' ', 'T')
      : str;
    const d = new Date(isoCandidate);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function formatDisplayTime(rawTs) {
    const d = parseTimestamp(rawTs);
    if (!d) return String(rawTs || '—');
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();

    if (sameDay) {
      return d.toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }
    return d.toLocaleString('cs-CZ', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function isValidCoord(lat, lng) {
    return typeof lat === 'number' && typeof lng === 'number' && !Number.isNaN(lat) && !Number.isNaN(lng);
  }

  // ==========================================
  // LIVE MARKERS RENDERING
  // ==========================================
  function renderLiveMarkers() {
    liveMarkersGroup.clearLayers();
    teamMarkers.clear();

    teamsLatest.forEach((team) => {
      if (!isValidCoord(team.lat, team.lng)) return;

      const color = getTeamColor(team.teamId);
      const fresh = getFreshnessInfo(team.ts);
      const staleClass = fresh.status === 'stale' ? 'team-marker-stale' : '';

      const icon = L.divIcon({
        className: '',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
        popupAnchor: [0, -28],
        html: `
          <div class="team-marker-wrap ${staleClass}">
            <div class="team-marker-label" style="border-color:${color};">${escapeHtml(team.teamName)}</div>
            <div class="team-marker-dot" style="background:${color};"></div>
          </div>
        `
      });

      const marker = L.marker([team.lat, team.lng], { icon });

      const batLine = team.battery !== null && team.battery !== undefined
        ? `<div><strong>Baterie:</strong> ${team.battery} %</div>`
        : '';
      const phoneLine = team.phone
        ? `<div><strong>Telefon:</strong> <a href="tel:${escapeHtml(team.phone)}">${escapeHtml(team.phone)}</a></div>`
        : '';

      const popupEl = document.createElement('div');
      popupEl.style.fontSize = '0.86rem';
      popupEl.innerHTML = `
        <div style="font-weight:700; font-size:0.95rem; margin-bottom:4px;">${escapeHtml(team.teamName)}</div>
        <div><strong>Stav:</strong> ${escapeHtml(fresh.label)} (${escapeHtml(fresh.relativeText)})</div>
        <div><strong>Čas:</strong> ${escapeHtml(formatDisplayTime(team.ts || team.tsFormatted))}</div>
        ${batLine}
        ${phoneLine}
        <button type="button" class="small" style="margin-top:8px; width:100%;">Zobrazit detail a trasu</button>
      `;

      popupEl.querySelector('button').addEventListener('click', () => {
        openTeamDetail(team.teamId);
        if (window.innerWidth <= 860) {
          setMobileView('list');
        }
      });

      marker.bindPopup(popupEl);
      marker.addTo(liveMarkersGroup);
      teamMarkers.set(team.teamId, marker);
    });
  }

  // ==========================================
  // TRAJECTORY & SUBMISSION MAP LAYERS
  // ==========================================
  function renderTeamTrajectoryOnMap(teamId) {
    // Remove previous layer for this team if present
    if (trajectoryLayers.has(teamId)) {
      trajectoriesRootGroup.removeLayer(trajectoryLayers.get(teamId));
      trajectoryLayers.delete(teamId);
    }

    // Clear old submission marker references for this team
    for (const key of Array.from(submissionMarkerIndex.keys())) {
      if (key.startsWith(`${teamId}__`)) {
        submissionMarkerIndex.delete(key);
      }
    }

    if (!visibleTrajectories.has(teamId)) return;
    const data = trajectoryCache.get(teamId);
    if (!data) return;

    const color = getTeamColor(teamId);
    const group = L.layerGroup();

    const showPoly = selectedTeamId === teamId ? chkShowPolyline.checked : true;
    const showDots = selectedTeamId === teamId ? chkShowPingDots.checked : false;
    const showSubs = selectedTeamId === teamId ? chkShowSubPins.checked : true;

    const validPoints = data.points.filter((p) => isValidCoord(p.lat, p.lng));

    if (showPoly && validPoints.length > 0) {
      const latLngs = validPoints.map((p) => [p.lat, p.lng]);
      if (latLngs.length >= 2) {
        L.polyline(latLngs, {
          color,
          weight: 4,
          opacity: 0.85
        }).addTo(group);
      }

      // Start point flag
      const first = validPoints[0];
      const startIcon = L.divIcon({
        className: '',
        iconSize: [24, 24],
        iconAnchor: [12, 12],
        html: `<div class="sub-pin" style="border-color:${color}; font-size:0.75rem;" title="Start">🚩</div>`
      });
      L.marker([first.lat, first.lng], { icon: startIcon })
        .bindPopup(`<strong>Start: ${escapeHtml((data.team && data.team.teamName) || '')}</strong><br />${escapeHtml(formatDisplayTime(first.ts))}`)
        .addTo(group);
    }

    if (showDots && validPoints.length > 0) {
      validPoints.forEach((p, idx) => {
        const acc = p.accuracy !== null && p.accuracy !== undefined ? `±${p.accuracy} m` : '—';
        const bat = p.battery !== null && p.battery !== undefined ? `${p.battery} %` : '—';
        L.circleMarker([p.lat, p.lng], {
          radius: 5,
          color: '#ffffff',
          weight: 1.5,
          fillColor: color,
          fillOpacity: 0.9
        })
          .bindPopup(
            `<strong>Bod #${idx + 1}</strong><br />` +
            `Čas: ${escapeHtml(formatDisplayTime(p.ts))}<br />` +
            `Přesnost: ${escapeHtml(acc)}<br />` +
            `Baterie: ${escapeHtml(bat)}`
          )
          .addTo(group);
      });
    }

    if (showSubs && data.submissions.length > 0) {
      data.submissions.forEach((sub, idx) => {
        if (!isValidCoord(sub.lat, sub.lng)) return;
        const typeUpper = String(sub.type || 'TEXT').toUpperCase();
        const emoji = typeUpper === 'FOTO' ? '📸' : typeUpper === 'VIDEO' ? '🎥' : typeUpper === 'AUDIO' ? '🎙️' : '📝';

        const pinIcon = L.divIcon({
          className: '',
          iconSize: [26, 26],
          iconAnchor: [13, 13],
          html: `<div class="sub-pin" style="border-color:${color};">${emoji}</div>`
        });

        const bodyHtml = typeUpper === 'TEXT'
          ? `<div style="margin-top:4px; white-space:pre-wrap;">${escapeHtml(sub.content || '')}</div>`
          : `<div style="margin-top:4px; color:#64748b;">${
              typeUpper === 'FOTO'
                ? 'Fotografie nahrána'
                : typeUpper === 'AUDIO'
                  ? 'Audio nahráno'
                  : 'Video nahráno'
            }</div>`;

        const m = L.marker([sub.lat, sub.lng], { icon: pinIcon })
          .bindPopup(
            `<strong>${emoji} ${escapeHtml(sub.task || 'Úkol')}</strong><br />` +
            `<span style="color:#64748b; font-size:0.8rem;">${escapeHtml(formatDisplayTime(sub.ts))}</span>` +
            bodyHtml
          )
          .addTo(group);

        submissionMarkerIndex.set(`${teamId}__${idx}`, m);
      });
    }

    group.addTo(trajectoriesRootGroup);
    trajectoryLayers.set(teamId, group);
    updateTrajectoryBulkButtons();
  }

  function updateTrajectoryBulkButtons() {
    if (visibleTrajectories.size > 0) {
      btnHideAllTrajectories.classList.remove('hidden');
    } else {
      btnHideAllTrajectories.classList.add('hidden');
    }
  }

  function fitMapToAllTeams() {
    const coords = [];
    teamsLatest.forEach((t) => {
      if (isValidCoord(t.lat, t.lng)) coords.push([t.lat, t.lng]);
    });
    visibleTrajectories.forEach((teamId) => {
      const data = trajectoryCache.get(teamId);
      if (!data) return;
      data.points.forEach((p) => {
        if (isValidCoord(p.lat, p.lng)) coords.push([p.lat, p.lng]);
      });
    });

    if (!coords.length) return false;
    if (coords.length === 1) {
      map.setView(coords[0], 15);
    } else {
      map.fitBounds(L.latLngBounds(coords), { padding: [45, 45], maxZoom: 16 });
    }
    return true;
  }

  function focusTeamOnMap(teamId) {
    const coords = [];
    const data = trajectoryCache.get(teamId);
    if (data && visibleTrajectories.has(teamId)) {
      data.points.forEach((p) => {
        if (isValidCoord(p.lat, p.lng)) coords.push([p.lat, p.lng]);
      });
    }
    const latest = teamsLatest.find((t) => t.teamId === teamId);
    if (latest && isValidCoord(latest.lat, latest.lng)) {
      coords.push([latest.lat, latest.lng]);
    }

    if (!coords.length) {
      alert('Tento tým zatím neodeslal žádnou GPS polohu.');
      return;
    }

    if (window.innerWidth <= 860) {
      setMobileView('map');
    }

    setTimeout(() => {
      map.invalidateSize();
      if (coords.length === 1) {
        map.setView(coords[0], 16);
      } else {
        map.fitBounds(L.latLngBounds(coords), { padding: [45, 45], maxZoom: 16 });
      }
      const marker = teamMarkers.get(teamId);
      if (marker) marker.openPopup();
    }, 60);
  }

  // ==========================================
  // TEAM LIST SIDEBAR RENDERING
  // ==========================================
  function renderTeamList() {
    const activeCount = teamsLatest.filter((t) => getFreshnessInfo(t.ts).status === 'fresh').length;
    const noPosCount = teamsLatest.filter((t) => !isValidCoord(t.lat, t.lng)).length;

    teamsSummaryText.textContent = teamsLatest.length === 0
      ? 'Žádné týmy nenalezeny'
      : `${teamsLatest.length} týmů • ${activeCount} aktivních${noPosCount ? ` • ${noPosCount} bez polohy` : ''}`;

    teamListContainer.innerHTML = '';

    if (teamsLatest.length === 0) {
      teamListContainer.innerHTML = `
        <div class="empty-state">
          Pro hru <strong>${escapeHtml(activeGameId || '—')}</strong> zatím není zaregistrován žádný tým.
        </div>
      `;
      return;
    }

    // Sort: freshest ping first, teams without position at the bottom
    const sorted = [...teamsLatest].sort((a, b) => {
      const aAge = getFreshnessInfo(a.ts).ageMinutes;
      const bAge = getFreshnessInfo(b.ts).ageMinutes;
      if (aAge !== bAge) return aAge - bAge;
      return String(a.teamName).localeCompare(String(b.teamName), 'cs');
    });

    sorted.forEach((team) => {
      const color = getTeamColor(team.teamId);
      const fresh = getFreshnessInfo(team.ts);
      const isTrajVisible = visibleTrajectories.has(team.teamId);

      const batHtml = team.battery !== null && team.battery !== undefined
        ? `<span class="badge ${team.battery < 20 ? 'badge-low-bat' : ''}" style="${team.battery >= 20 ? 'background:#f1f5f9; color:#334155;' : ''}">🔋 ${team.battery} %</span>`
        : '';

      const exactTime = team.ts ? formatDisplayTime(team.ts) : '';

      const card = document.createElement('div');
      card.className = 'card team-card';
      card.innerHTML = `
        <div class="team-card-top">
          <div class="team-name-wrap">
            <span class="color-dot" style="background:${color};"></span>
            <span class="team-name">${escapeHtml(team.teamName)}</span>
          </div>
          <span class="badge ${fresh.badgeClass}">${escapeHtml(fresh.label)}</span>
        </div>

        <div class="team-meta">
          <span title="${escapeHtml(team.tsFormatted || '')}">🕒 ${escapeHtml(fresh.relativeText)}${exactTime ? ` (${escapeHtml(exactTime)})` : ''}</span>
          ${batHtml}
        </div>

        <div class="team-card-actions">
          <div>
            ${team.phone
              ? `<a class="phone-link" href="tel:${escapeHtml(team.phone)}">📞 ${escapeHtml(team.phone)}</a>`
              : '<span style="color:var(--muted);">Bez telefonu</span>'}
          </div>
          <div style="display:flex; align-items:center; gap:10px;">
            <label class="toggle-label" title="Zobrazit trasu týmu na mapě">
              <input type="checkbox" class="chk-team-traj" ${isTrajVisible ? 'checked' : ''} />
              <span>Trasa</span>
            </label>
            <span style="color:var(--primary); font-weight:600;">Detail →</span>
          </div>
        </div>
      `;

      // Prevent phone tap & checkbox from opening detail view
      const phoneLink = card.querySelector('.phone-link');
      if (phoneLink) {
        phoneLink.addEventListener('click', (e) => e.stopPropagation());
      }

      const toggleLabel = card.querySelector('.toggle-label');
      toggleLabel.addEventListener('click', (e) => e.stopPropagation());

      const chk = card.querySelector('.chk-team-traj');
      chk.addEventListener('change', async (e) => {
        e.stopPropagation();
        if (chk.checked) {
          visibleTrajectories.add(team.teamId);
          try {
            await fetchTeamTrajectory(team.teamId);
            renderTeamTrajectoryOnMap(team.teamId);
          } catch (err) {
            chk.checked = false;
            visibleTrajectories.delete(team.teamId);
            showListError(`Nepodařilo se načíst trasu týmu ${team.teamName}: ${err.message}`);
          }
        } else {
          visibleTrajectories.delete(team.teamId);
          renderTeamTrajectoryOnMap(team.teamId);
        }
      });

      card.addEventListener('click', () => {
        openTeamDetail(team.teamId);
      });

      teamListContainer.appendChild(card);
    });
  }

  // ==========================================
  // TEAM DETAIL VIEW
  // ==========================================
  function showListView() {
    selectedTeamId = null;
    teamDetailView.classList.add('hidden');
    teamListView.classList.remove('hidden');
    renderTeamList();
  }

  async function openTeamDetail(teamId, { forceRefresh = false } = {}) {
    selectedTeamId = teamId;
    activeSubFilter = 'ALL';
    updateFilterPillUI();

    teamListView.classList.add('hidden');
    teamDetailView.classList.remove('hidden');
    detailErrorBanner.classList.add('hidden');

    // Automatically show trajectory when inspecting a team
    visibleTrajectories.add(teamId);
    chkShowPolyline.checked = true;

    renderTeamDetailHeaderAndInfo();
    submissionsList.innerHTML = '<div class="empty-state">Načítám trasu a odevzdané záznamy…</div>';
    btnExportGpx.disabled = true;

    try {
      const data = await fetchTeamTrajectory(teamId, { forceRefresh });
      if (selectedTeamId !== teamId) return; // User navigated away

      renderTeamDetailHeaderAndInfo(data.team);
      lblShowPolyline.textContent = `Zobrazit trasu (${data.points.length} bodů)`;
      lblShowSubPins.textContent = `Zobrazit body odevzdání (${data.submissions.length})`;
      btnExportGpx.disabled = data.points.filter((p) => isValidCoord(p.lat, p.lng)).length === 0;

      renderTeamTrajectoryOnMap(teamId);
      renderSubmissionsList(data.submissions);
    } catch (err) {
      if (selectedTeamId !== teamId) return;
      detailErrorBanner.textContent = `Nepodařilo se načíst detail týmu: ${err.message}`;
      detailErrorBanner.classList.remove('hidden');
      submissionsList.innerHTML = '';
    }
  }

  function renderTeamDetailHeaderAndInfo(fullTeamInfo) {
    const latest = teamsLatest.find((t) => t.teamId === selectedTeamId);
    const cached = trajectoryCache.get(selectedTeamId);
    const team = fullTeamInfo || (cached && cached.team) || latest;
    if (!team) return;

    const color = getTeamColor(selectedTeamId);
    detailColorDot.style.background = color;
    detailTeamName.textContent = team.teamName || selectedTeamId;

    const fresh = latest ? getFreshnessInfo(latest.ts) : getFreshnessInfo(null);
    const batText = latest && latest.battery !== null && latest.battery !== undefined
      ? `${latest.battery} %`
      : '—';
    const posText = latest && isValidCoord(latest.lat, latest.lng)
      ? `${fresh.relativeText} (${formatDisplayTime(latest.ts)})`
      : 'Zatím bez polohy';

    const phone = team.phone || (latest && latest.phone) || '';
    const phoneHtml = phone
      ? `<a class="phone-link" href="tel:${escapeHtml(phone)}">${escapeHtml(phone)}</a>`
      : '—';

    detailInfoGrid.innerHTML = `
      <span class="info-label">Členové:</span>
      <span>${escapeHtml(team.members || '—')}</span>
      <span class="info-label">Telefon:</span>
      <span>${phoneHtml}</span>
      <span class="info-label">Login:</span>
      <span>${escapeHtml(team.login || '—')}</span>
      <span class="info-label">Poslední GPS:</span>
      <span>${escapeHtml(posText)}</span>
      <span class="info-label">Baterie:</span>
      <span>${escapeHtml(batText)}</span>
    `;
  }

  function renderSubmissionsList(submissions) {
    const list = Array.isArray(submissions) ? submissions : [];

    // Update filter counts
    const counts = {
      ALL: list.length,
      TEXT: list.filter((s) => String(s.type).toUpperCase() === 'TEXT').length,
      FOTO: list.filter((s) => String(s.type).toUpperCase() === 'FOTO').length,
      VIDEO: list.filter((s) => String(s.type).toUpperCase() === 'VIDEO').length,
      AUDIO: list.filter((s) => String(s.type).toUpperCase() === 'AUDIO').length
    };
    submissionFilters.querySelectorAll('button').forEach((btn) => {
      const f = btn.dataset.filter;
      const base = f === 'ALL'
        ? 'Vše'
        : f === 'TEXT'
          ? '📝 Text'
          : f === 'FOTO'
            ? '📸 Foto'
            : f === 'VIDEO'
              ? '🎥 Video'
              : '🎙️ Audio';
      btn.textContent = `${base} (${counts[f] || 0})`;
    });

    // Keep original indices so we can link to submissionMarkerIndex, then show newest first
    const indexed = list.map((sub, origIdx) => ({ sub, origIdx }));
    const filtered = activeSubFilter === 'ALL'
      ? indexed
      : indexed.filter(({ sub }) => String(sub.type).toUpperCase() === activeSubFilter);

    filtered.reverse();

    submissionsList.innerHTML = '';
    if (!filtered.length) {
      submissionsList.innerHTML = '<div class="empty-state">Žádné záznamy v této kategorii.</div>';
      return;
    }

    filtered.forEach(({ sub, origIdx }) => {
      const typeUpper = String(sub.type || 'TEXT').toUpperCase();
      const typeIcon = typeUpper === 'FOTO'
        ? '📸 FOTO'
        : typeUpper === 'VIDEO'
          ? '🎥 VIDEO'
          : typeUpper === 'AUDIO'
            ? '🎙️ AUDIO'
            : '📝 TEXT';
      const hasCoords = isValidCoord(sub.lat, sub.lng);

      const contentHtml = typeUpper === 'TEXT'
        ? `<div class="submission-content">${escapeHtml(sub.content || '(prázdná odpověď)')}</div>`
        : `<div class="submission-content" style="color:var(--muted);">${
            typeUpper === 'FOTO'
              ? 'Fotografie uložena ve složce týmu.'
              : typeUpper === 'AUDIO'
                ? 'Audio uloženo ve složce týmu.'
                : 'Video uloženo ve složce týmu.'
          }</div>`;

      const item = document.createElement('div');
      item.className = 'submission-item';
      item.innerHTML = `
        <div class="submission-top">
          <span class="sub-type-pill ${escapeHtml(typeUpper)}">${typeIcon}</span>
          <span style="font-size:0.78rem; color:var(--muted);">${escapeHtml(formatDisplayTime(sub.ts))}</span>
        </div>
        <div class="submission-task">${escapeHtml(sub.task || 'Bez názvu úkolu')}</div>
        ${contentHtml}
        ${hasCoords
          ? `<div class="submission-footer">
               <span>${sub.lat.toFixed(5)}, ${sub.lng.toFixed(5)}</span>
               <button type="button" class="secondary small btn-locate-sub">📍 Ukázat na mapě</button>
             </div>`
          : ''}
      `;

      const locateBtn = item.querySelector('.btn-locate-sub');
      if (locateBtn) {
        locateBtn.addEventListener('click', () => {
          if (!chkShowSubPins.checked) {
            chkShowSubPins.checked = true;
            renderTeamTrajectoryOnMap(selectedTeamId);
          }
          if (window.innerWidth <= 860) {
            setMobileView('map');
          }
          setTimeout(() => {
            map.invalidateSize();
            map.setView([sub.lat, sub.lng], 17);
            const marker = submissionMarkerIndex.get(`${selectedTeamId}__${origIdx}`);
            if (marker) marker.openPopup();
          }, 60);
        });
      }

      submissionsList.appendChild(item);
    });
  }

  function updateFilterPillUI() {
    submissionFilters.querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.filter === activeSubFilter);
    });
  }

  // ==========================================
  // GPX EXPORT
  // ==========================================
  function exportTeamGpx(teamId) {
    const data = trajectoryCache.get(teamId);
    if (!data) return;
    const points = data.points.filter((p) => isValidCoord(p.lat, p.lng));
    if (!points.length) return;

    const teamName = (data.team && data.team.teamName) || teamId;
    const trkpts = points.map((p) => {
      const d = parseTimestamp(p.ts);
      const timeTag = d ? `\n        <time>${d.toISOString()}</time>` : '';
      return `      <trkpt lat="${p.lat}" lon="${p.lng}">${timeTag}\n      </trkpt>`;
    }).join('\n');

    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="MestskaHraAdmin" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${escapeXml(teamName)} (${escapeXml(activeGameId)})</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;

    const blob = new Blob([gpx], { type: 'application/gpx+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = sanitizeSlug(`${teamName}_${activeGameId}`);
    a.href = url;
    a.download = `${safeName}.gpx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ==========================================
  // UI EVENTS
  // ==========================================
  function setMobileView(view) {
    workspace.dataset.mobileView = view;
    tabMobileList.classList.toggle('active', view === 'list');
    tabMobileMap.classList.toggle('active', view === 'map');
    if (view === 'map') {
      setTimeout(() => map.invalidateSize(), 50);
    }
  }

  tabMobileList.addEventListener('click', () => setMobileView('list'));
  tabMobileMap.addEventListener('click', () => setMobileView('map'));

  gameIdForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const nextId = gameIdInput.value.trim();
    if (!nextId) return;
    resetForNewGame(nextId);
  });

  pollIntervalSelect.addEventListener('change', startPolling);

  btnRefresh.addEventListener('click', async () => {
    await fetchLatestTeams();
    if (selectedTeamId) {
      await openTeamDetail(selectedTeamId, { forceRefresh: true });
    }
  });

  btnFitAll.addEventListener('click', () => {
    if (window.innerWidth <= 860) {
      setMobileView('map');
    }
    setTimeout(() => {
      map.invalidateSize();
      if (!fitMapToAllTeams()) {
        alert('Žádný tým zatím nemá zaznamenanou GPS polohu.');
      }
    }, 60);
  });

  btnShowAllTrajectories.addEventListener('click', async () => {
    if (!teamsLatest.length) return;
    btnShowAllTrajectories.disabled = true;
    btnShowAllTrajectories.textContent = 'Načítám…';
    try {
      for (const team of teamsLatest) {
        visibleTrajectories.add(team.teamId);
        await fetchTeamTrajectory(team.teamId);
        renderTeamTrajectoryOnMap(team.teamId);
      }
      renderTeamList();
      fitMapToAllTeams();
    } catch (err) {
      showListError(`Chyba při načítání tras: ${err.message}`);
    } finally {
      btnShowAllTrajectories.disabled = false;
      btnShowAllTrajectories.textContent = 'Všechny trasy';
    }
  });

  btnHideAllTrajectories.addEventListener('click', () => {
    const ids = Array.from(visibleTrajectories);
    visibleTrajectories.clear();
    ids.forEach((id) => renderTeamTrajectoryOnMap(id));
    renderTeamList();
  });

  btnBackToList.addEventListener('click', showListView);

  btnRefreshDetail.addEventListener('click', () => {
    if (selectedTeamId) {
      openTeamDetail(selectedTeamId, { forceRefresh: true });
    }
  });

  btnFocusTeam.addEventListener('click', () => {
    if (selectedTeamId) focusTeamOnMap(selectedTeamId);
  });

  btnExportGpx.addEventListener('click', () => {
    if (selectedTeamId) exportTeamGpx(selectedTeamId);
  });

  [chkShowPolyline, chkShowPingDots, chkShowSubPins].forEach((chk) => {
    chk.addEventListener('change', () => {
      if (!selectedTeamId) return;
      if (chkShowPolyline.checked || chkShowPingDots.checked || chkShowSubPins.checked) {
        visibleTrajectories.add(selectedTeamId);
      } else {
        visibleTrajectories.delete(selectedTeamId);
      }
      renderTeamTrajectoryOnMap(selectedTeamId);
    });
  });

  submissionFilters.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-filter]');
    if (!btn || !selectedTeamId) return;
    activeSubFilter = btn.dataset.filter;
    updateFilterPillUI();
    const data = trajectoryCache.get(selectedTeamId);
    if (data) renderSubmissionsList(data.submissions);
  });

  function showListError(msg) {
    errorBanner.textContent = msg;
    errorBanner.classList.remove('hidden');
  }

  function hideListError() {
    errorBanner.classList.add('hidden');
  }

  // ==========================================
  // BOOTSTRAP
  // ==========================================
  await resolveInitialGame();
  await fetchLatestTeams({ fitBoundsIfFirst: true });
  startPolling();
})();

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeXml(str) {
  return escapeHtml(str).replace(/'/g, '&apos;');
}

function sanitizeSlug(str) {
  return String(str || 'trasa')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60) || 'trasa';
}
