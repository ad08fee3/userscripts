// ==UserScript==
// @name         autoCloseAwsSso
// @version      1.4
// @description  Automatically closes AWS SSO tabs after login.
// @include      /^http:\/\/127\.0\.0\.1:\d+\/.*$/
// @downloadURL  https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/autoclosers/awsSso/autoCloseAwsSso.user.js
// @updateURL    https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/autoclosers/awsSso/autoCloseAwsSso.user.js
// @require      https://raw.githubusercontent.com/ad08fee3/userscripts/lib-v1/lib/autoCloser.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        window.close
// @run-at       document-idle
// ==/UserScript==

(function () {
    const TARGET_TEXT = 'Your credentials have been shared successfully and can be used until your session expires. You can now close this tab.';
    const STORAGE_KEY = 'acas_countdown_sec';

    if (!document.body || !document.body.innerText.includes(TARGET_TEXT)) return;

    AutoCloser.start({ storageKey: STORAGE_KEY });
})();
