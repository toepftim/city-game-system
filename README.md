# City Game System (`city_game_system`)

A lightweight, zero-build, reusable Czech web app for outdoor city games (e.g. scout games). Hosted statically on **GitHub Pages**, backed by a **Google Apps Script** Web App storing GPS logs, task submissions, and media in **Google Sheets** and **Google Drive**.

---

## Quick Start (For Organizers)

### 1. URLs
Once hosted on GitHub Pages (e.g. `https://<user>.github.io/<repo>/`):
- **Default game (players):** `https://<user>.github.io/<repo>/` (loads `games/<DEFAULT_GAME>.js` from `config.js`)
- **Specific game (players):** `https://<user>.github.io/<repo>/?g=redakcni-portal` (loads `games/redakcni-portal.js`)
- **Instructor map & monitoring:** `https://<user>.github.io/<repo>/admin.html` (defaults to `DEFAULT_GAME`; also accepts `?g=redakcni-portal`, `?gameId=<id>`, or switching `gameId` in the header)

### 2. Creating or Switching Games
1. Copy `games/default.js` to `games/<new-slug>.js` (lowercase letters, digits, `-`, `_`).
2. Set a **unique `gameId`** inside `window.GAME_CONFIG` — both browser storage and Google Drive/Apps Script use `gameId` to separate games.
3. Edit `title`, `icon`, `story`, optional `texts`, and `tasks`.
4. Either share `?g=<new-slug>` (e.g. as a QR code at the start) **or** set `DEFAULT_GAME: '<new-slug>'` in `config.js` (and bump `CACHE_NAME` in `sw.js`) so the clean root URL opens the new game directly.

#### Supported Task Input Types (`GAME_CONFIG.tasks[].inputs[]`)
| `type` | Options | Behavior |
| :--- | :--- | :--- |
| `'text'` | `id`, `label`, `placeholder`, `multiple?: true`, `addLabel?` | Single text input (`multiple: true` allows dynamically adding/removing unlimited text entries), sent via `submit_text` (or queued offline). |
| `'multi_text'` | `id`, `fields: [label1, label2, ...]` | Multiple labeled text inputs combined into one text submission. |
| `'photo'` | `id`, `label`, `multiple?: true` | In-app compressed JPEG photo or existing image picked from device, stored in IndexedDB (`multiple: true` allows unlimited photos). |
| `'video'` | `id`, `label`, `maxSeconds?`, `multiple?: true` | In-app low-bitrate video (`MediaRecorder`) or existing video picked from device, stored in IndexedDB (`multiple: true` allows unlimited clips). |
| `'audio'` | `id`, `label`, `maxSeconds?`, `multiple?: true` | In-app audio recording or existing audio file picked from device, stored in IndexedDB (`multiple: true` allows unlimited clips). |
| `'media'` | `id`, `label`, `maxSeconds?` | Shows **📸 Přidat fotku**, **🎥 Přidat video**, **🎙️ Přidat audio**, and **📁 Vybrat ze zařízení** buttons for an unlimited mix of media. |

### 3. Global Configuration (`config.js`)
Edit `window.APP_CONFIG` in `config.js` to point `APPS_SCRIPT_URL` to your deployed Google Apps Script Web App (`.../exec`), choose the default game, and tune ping interval or media compression defaults:
- `DEFAULT_GAME`: `'default'` (filename slug in `games/<slug>.js` loaded when no `?g=` parameter is present)
- `PING_INTERVAL_MS`: `5 * 60 * 1000` (5 minutes)
- `PHOTO_MAX_WIDTH`: `1280`, `PHOTO_JPEG_QUALITY`: `0.75`
- `VIDEO_BITRATE`: `1000000` (1 Mbps, ~7.5 MB/min), `DEFAULT_VIDEO_MAX_SEC`: `45`

### 4. Field Checklist Before Running a Game
- **Wi-Fi warm-up:** Teams should open the game URL once on Wi-Fi before leaving base until the header shows `✅ Offline připraveno`.
- **Use Chrome or Safari:** Do not open links inside Messenger/WhatsApp/Instagram in-app browsers (they often block camera access and clear IndexedDB).
- **Delayed media upload:** Photos and videos are saved locally in the phone's IndexedDB and only uploaded when the team taps **Odeslat média** and confirms the mobile-data size warning (ideally on base Wi-Fi).
- **Device switching mid-game:** Teams can log in on another phone with their `login` + `password` to continue submitting text and GPS pings, but unuploaded photos/videos stay on the original phone's browser storage.
- **Cache busting:** Whenever you change `index.html`, `app.js`, `config.js`, or an already-cached game file, bump `CACHE_NAME` in `sw.js` (e.g. `'city-game-v2'` → `'city-game-v3'`).

---

## Architecture & Developer Guide (For Contributors & AI Agents)

### Tech Stack & Constraints
- **Pure static HTML/CSS/Vanilla JS** — no build step, no bundler, no npm dependencies.
- **Player UI & Admin UI are fully in Czech (`lang="cs"`).**
- **Admin map:** Leaflet.js (`1.9.4` via unpkg CDN) with OpenStreetMap (default) and OpenTopoMap tile layers. No API keys required.
- **Backend:** External Google Apps Script project (`Code.gs`, deployed separately at script.google.com as a Web App executing as owner, accessible by "Anyone"). The backend is **not** checked into this repo; its contract is documented below.

### Repository Layout
```text
.
├── index.html               # Player mobile PWA shell, auth/game views, camera & upload dialogs
├── app.js                   # Player app logic (game loader, SW, auth, GPS pings, IndexedDB, Drive upload)
├── admin.html               # Instructor live map & monitoring dashboard (responsive split-screen)
├── admin.js                 # Admin logic (get_latest polling, Leaflet map, trajectories, GPX export)
├── config.js                # Global window.APP_CONFIG (APPS_SCRIPT_URL, ping & media limits)
├── sw.js                    # Offline Service Worker for player app (NOT registered by admin.html)
└── games/
    ├── default.js           # Example / default game config (loaded when no ?g= param is given)
    └── redakcni-portal.js   # Game config loaded via ?g=redakcni-portal
```

### Backend API Contract (Google Apps Script)
**CRITICAL CORS RULE:** Google Apps Script Web Apps do not answer `OPTIONS` CORS preflight requests. All `POST` requests **must** use `Content-Type: text/plain;charset=utf-8` with a JSON-stringified body (parsed on the server via `JSON.parse(e.postData.contents)`). All responses return `{ ok: true, ... }` or `{ ok: false, error: "..." }`.

| `action` | Request Fields | Response | Backend Side Effects |
| :--- | :--- | :--- | :--- |
| `register_team` | `gameId`, `teamName`, `login`, `password?`, `members?`, `phone?` | `{ ok, team }` | Creates `Městské hry/<gameId>/<teamName>` Drive folder + Google Sheet (`Záznamy`, `Poloha`, `Info` tabs); stores team record in `PropertiesService` (`TEAMS_<gameId>`). |
| `login_team` | `gameId`, `login`, `password?` | `{ ok, team }` | Validates credentials against `TEAMS_<gameId>`. |
| `ping` | `gameId`, `teamId`, `lat`, `lng`, `ts?`, `accuracy?`, `battery?` | `{ ok }` | Appends row to team's `Poloha` tab and updates `LATEST_<gameId>` in `PropertiesService`. |
| `submit_text` | `gameId`, `teamId`, `task`, `text`, `lat?`, `lng?`, `ts?`, `battery?` | `{ ok }` | Appends `TEXT` row to team's `Záznamy` tab; updates `LATEST_<gameId>` if coordinates present. |
| `init_upload` | `gameId`, `teamId`, `task`, `fileName`, `mimeType`, `origin` | `{ ok, uploadUrl }` | Initiates Google Drive v3 Resumable Upload session in team's folder (`Origin` header enables direct browser `PUT` CORS). |
| `finalize_upload` | `gameId`, `teamId`, `task`, `mediaType` (`FOTO`\|`VIDEO`), `fileId`, `lat?`, `lng?`, `ts?`, `battery?` | `{ ok, fileUrl }` | Appends `FOTO`/`VIDEO` row with Drive link to team's `Záznamy` tab after upload completes. |
| `get_latest` | `gameId` | `{ ok, teams: [...] }` | Single fast KV read of `TEAMS_<gameId>` + `LATEST_<gameId>` (includes teams with `lat: null`). |
| `get_trajectory` | `gameId`, `teamId` | `{ ok, team, points, submissions }` | Reads team's `Poloha` and `Záznamy` spreadsheet tabs. |

#### Direct-to-Drive 3-Step Media Upload Flow
To bypass Apps Script's 50 MB `doPost`/Blob ceiling for long videos:
1. Client sends `POST` `init_upload` (including `origin: window.location.origin`) → receives temporary Drive `uploadUrl`.
2. Client streams raw binary `Blob` via `PUT` directly to `uploadUrl` with `Content-Type: item.mimeType` → Drive returns `{ id }`.
3. Client sends `POST` `finalize_upload` with `fileId: id` → Apps Script logs the row in the team's Sheet.

### Client Storage Schema
- **`localStorage` (player, scoped per `gameId`):**
  - `citygame_team_<gameId>` — logged-in team object (`{ teamId, gameId, teamName, login, members, phone }`)
  - `citygame_answers_<gameId>` — saved text answers & submission state per `task.id`
  - `citygame_outbox_<gameId>` — queued offline `ping` and `submit_text` payloads flushed on reconnect (`online` event) or next request
- **`localStorage` (admin):**
  - `citygame_admin_last_game_id` — last viewed `gameId`
- **`IndexedDB` (`CityGameMediaDB`, object store `media`, `keyPath: 'id'`):**
  - Single-file input key: `${task.id}__${inp.id}`
  - Multi-file (`multiple: true` or `type: 'media'`) key: `${task.id}__${inp.id}__${shortUid}`
  - Record fields: `{ id, gameId, teamId, taskId, taskTitle, inputId, mediaType, fileName, mimeType, blob, sizeBytes, lat, lng, battery, ts, uploaded }`

### Important Invariants & Gotchas for Future Edits
- **Service Worker (`sw.js`):**
  - Uses stale-while-revalidate with `{ ignoreSearch: true }` so `?g=<slug>` matches cached `index.html` offline.
  - Only `app.js` registers `sw.js`. Keep `admin.html` **without** Service Worker registration so instructors always receive live code and never fight cache issues.
  - Bump `CACHE_NAME` in `sw.js` whenever deploying player-side changes.
- **Removed GPS status banner:** `#gpsStatusText`, `#btnPingNow`, and `#btnWakeLock` were intentionally removed from `index.html` so passive GPS tracking runs silently. Keep any UI updates to `#gpsStatusText` null-guarded in `app.js`.
- **Google Sheets timestamp formatting:** `get_trajectory` reads raw cell values converted via `String(ts)`. Because Sheets auto-parses date strings into `Date` objects, `points[].ts` and `submissions[].ts` may arrive either as `YYYY-MM-DD HH:mm:ss` or full JS `Date.toString()` strings. Always parse through `parseTimestamp()` in `admin.js`.
- **Admin media policy:** By design, `admin.html` does not embed inline media previews or Google Drive folder access—it displays text submissions inline and indicates when photo/video files were saved for a task, along with their map pins and timestamps.
- **Syntax verification:** Because there is no build toolchain, validate changes with `node --check app.js admin.js sw.js config.js games/default.js games/redakcni-portal.js`.
