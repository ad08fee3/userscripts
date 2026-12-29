// ==UserScript==
// @name         autoCloseZoom
// @version      1.3
// @description  Automatically closes Zoom meeting launch tabs once the app launches.
// @match        https://*.zoom.us/j/*
// @match        https://*.zoom.us/wc/*
// @match        https://*.zoom.us/s/*
// @downloadURL  https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/autoclosers/zoom/autoCloseZoom.user.js
// @updateURL    https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/autoclosers/zoom/autoCloseZoom.user.js
// @require      https://raw.githubusercontent.com/ad08fee3/userscripts/lib-v2/lib/autoCloser.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        window.close
// @run-at       document-idle
// ==/UserScript==

(function () {
    const POLL_INTERVAL_MS = 500;
    const POLL_MAX_MS = 30000;
    const STORAGE_KEY = 'acz_countdown_sec';

    function isMeetingLaunched() {
        // Check if the `#success` hash is present (primary signal)
        if (window.location.href.toLowerCase().includes('success')) {
            return true;
        }
        // Check for web client leave page
        if (window.location.pathname.startsWith('/wc/leave')) {
            return true;
        }
        // Check for postattendee page
        if (window.location.pathname.startsWith('/postattendee')) {
            return true;
        }
        // Check for specific page text
        const pageText = document?.body?.innerText?.toLowerCase() || '';
        if (pageText.includes('click open zoom.') ||
            pageText.includes('click launch meeting below') ||
            pageText.includes('meeting has been launched') ||
            pageText.includes('having issues with zoom')) {
            return true;
        }
        return false;
    }

    // Poll until meeting is launched
    let pollTime = 0;
    const pollInterval = setInterval(() => {
        pollTime += POLL_INTERVAL_MS;

        if (isMeetingLaunched()) {
            clearInterval(pollInterval);
            AutoCloser.start({ storageKey: STORAGE_KEY });
            return;
        }

        if (pollTime >= POLL_MAX_MS) {
            clearInterval(pollInterval);
        }
    }, POLL_INTERVAL_MS);
})();
