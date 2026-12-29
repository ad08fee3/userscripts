// ==UserScript==
// @name         autoCloseSlack
// @version      1.3
// @description  Automatically closes Slack redirect pages once the app launches.
// @match        https://*.slack.com/archives/*
// @match        https://*.slack.com/app_redirect*
// @match        https://*.slack.com/ssb/signin_redirect*
// @match        https://*.enterprise.slack.com/?redir=*signin_redirect*
// @downloadURL  https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/autoclosers/slack/autoCloseSlack.user.js
// @updateURL    https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/autoclosers/slack/autoCloseSlack.user.js
// @require      https://raw.githubusercontent.com/ad08fee3/userscripts/lib-v1/lib/autoCloser.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        window.close
// @run-at       document-idle
// ==/UserScript==

(function () {
    const POLL_INTERVAL_MS = 500;
    const POLL_MAX_MS = 30000;
    const STORAGE_KEY = 'acsl_countdown_sec';

    function isRedirectPageDetected() {
        const pageText = document?.body?.innerText?.toLowerCase() || '';
        if (pageText.includes('redirecting to') ||
            pageText.includes('redirected you') ||
            pageText.includes('launching')) {
            return true;
        }

        const url = window.location.href;
        if (url.includes('redir=') && url.includes('signin_redirect')) {
            return true;
        }

        return false;
    }

    function shouldBlockAutoClose() {
        const pageText = document?.body?.innerText?.toLowerCase() || '';
        if (pageText.includes('sign in to')) {
            return true;
        }
        return false;
    }

    // Poll until redirect page is detected
    let pollTime = 0;
    const pollInterval = setInterval(() => {
        pollTime += POLL_INTERVAL_MS;

        if (isRedirectPageDetected() && !shouldBlockAutoClose()) {
            clearInterval(pollInterval);
            AutoCloser.start({ storageKey: STORAGE_KEY });
            return;
        }

        if (pollTime >= POLL_MAX_MS) {
            clearInterval(pollInterval);
        }
    }, POLL_INTERVAL_MS);
})();
