window.APP_CONFIG = {
  // Paste your deployed Google Apps Script Web App URL here:
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbxL3PGd_8N5BjxrW6_tlT_XjVfa4zdhN46DO03VTlMirqaA6pQerW8WMFi1pwtyMZiMow/exec',

  // Default game file slug from games/<slug>.js when no ?g= URL parameter is provided
  DEFAULT_GAME: 'redakcni-portal',

  // Passive GPS ping interval in milliseconds (5 minutes)
  PING_INTERVAL_MS: 5 * 60 * 1000,

  // Media compression defaults
  PHOTO_MAX_WIDTH: 1280,
  PHOTO_JPEG_QUALITY: 0.75,
  VIDEO_BITRATE: 1000000, // 1 Mbps (~7.5 MB per minute)
  DEFAULT_VIDEO_MAX_SEC: 45,
  AUDIO_BITRATE: 64000, // 64 kbps (~0.48 MB per minute)
  DEFAULT_AUDIO_MAX_SEC: 120
};
