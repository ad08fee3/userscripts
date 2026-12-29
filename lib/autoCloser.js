// Shared countdown popup for scripts that close a leftover tab.
// Scripts that @require this file need these grants: GM_getValue, GM_setValue, window.close
// See README.md in this folder for how to release a change.

const AutoCloser = (() => {
    const DEFAULT_COUNTDOWN_SEC = 5;
    const MIN_SEC = 1;
    const MAX_SEC = 60;
    const INTERVAL_MS = 1000;

    // Applied to each element directly, because some sites (like Slack) have a
    // Content Security Policy that blocks <style> tags.
    const STYLES = {
        '.auto-closer-wrapper': `
            position: fixed;
            top: 0;
            left: 0;
            right: 0;
            margin: auto;
            width: fit-content;
            z-index: 999999;
        `,
        '.auto-closer-popup': `
            margin-top: 8px;
            padding: 6px 12px;
            text-align: center;
            color: #3a3c3e;
            font-size: 18px;
            font-weight: 400;
            font-family: sans-serif;
            text-shadow: 0 0 2px white, 0 0 4px white, 0 0 6px snow, 0 0 10px snow;
            background: hsla(0, 0%, 100%, 90%);
            box-shadow: 0px 1px 10px 1px rgba(0,0,0,0.67);
            border-radius: 4px;
        `,
        '.auto-closer-countdown': `
            margin-bottom: 6px;
        `,
        '.auto-closer-cancel': `
            cursor: pointer;
            font-size: 16px;
            padding: 4px;
            color: #3a3c3e;
            text-decoration: underline;
        `,
        '.auto-closer-close-now': `
            cursor: pointer;
            font-size: 16px;
            font-weight: bold;
            padding: 4px;
            margin-left: 36px;
            color: #3a3c3e;
            text-decoration: underline;
        `,
        '.auto-closer-settings': `
            margin-top: 6px;
            padding: 6px 10px;
            text-align: center;
            color: #1e1e1f;
            font-size: 12px;
            font-family: sans-serif;
            background: rgb(255 240 178 / 80%);
            box-shadow: 0px 1px 5px 1px rgba(0,0,0,0.33);
            border-radius: 2px;
        `,
        '.auto-closer-settings a': `
            cursor: pointer;
            font-size: 12px;
            padding: 1px;
            color: #1e1e1f;
            text-decoration: underline;
        `,
    };

    function applyStyles(root) {
        for (const [selector, css] of Object.entries(STYLES)) {
            root.querySelectorAll(selector).forEach(el => {
                el.style.cssText = css;
            });
        }
    }

    // Shows the popup and closes the tab when the countdown ends.
    // storageKey is where the user's preferred countdown length is saved.
    function start({ storageKey }) {
        let countdownSec = Number(GM_getValue(storageKey, DEFAULT_COUNTDOWN_SEC));
        if (isNaN(countdownSec) || countdownSec < MIN_SEC || countdownSec > MAX_SEC) {
            countdownSec = DEFAULT_COUNTDOWN_SEC;
        }
        let remaining = countdownSec;
        let intervalId;

        // --- DOM ---
        const wrapper = document.createElement('div');
        wrapper.className = 'auto-closer-wrapper';
        wrapper.innerHTML = `
            <div class="auto-closer-popup">
                <div class="auto-closer-countdown"></div>
                <a class="auto-closer-cancel">cancel</a>
                <a class="auto-closer-close-now">close now</a>
            </div>
        `;
        wrapper.style.cssText = STYLES['.auto-closer-wrapper'];
        applyStyles(wrapper);
        document.body.appendChild(wrapper);

        const countdownEl = wrapper.querySelector('.auto-closer-countdown');

        function updateCountdownText() {
            countdownEl.innerText = `Closing tab in ${remaining} second${remaining !== 1 ? 's' : ''}`;
        }

        function renderSettings() {
            wrapper.querySelector('.auto-closer-settings')?.remove();

            const dec = countdownSec - 1;
            const inc = countdownSec + 1;
            const canDec = dec >= MIN_SEC;
            const canInc = inc <= MAX_SEC;
            if (!canDec && !canInc) return;

            const settingsEl = document.createElement('div');
            settingsEl.className = 'auto-closer-settings';

            let html = `${countdownSec} second${countdownSec !== 1 ? 's' : ''} not your speed? Try `;
            if (canDec) html += `<a data-sec="${dec}">${dec}s</a>`;
            if (canDec && canInc) html += ` or `;
            if (canInc) html += `<a data-sec="${inc}">${inc}s</a>`;
            settingsEl.innerHTML = html;

            settingsEl.querySelectorAll('a').forEach(a => {
                a.onclick = () => {
                    countdownSec = Number(a.dataset.sec);
                    GM_setValue(storageKey, countdownSec);
                    remaining = countdownSec;
                    clearInterval(intervalId);
                    startCountdown();
                    renderSettings();
                };
            });

            wrapper.appendChild(settingsEl);
            applyStyles(wrapper);
        }

        function startCountdown() {
            updateCountdownText();
            intervalId = setInterval(() => {
                remaining -= 1;
                if (remaining <= 0) {
                    clearInterval(intervalId);
                    window.close();
                    return;
                }
                updateCountdownText();
            }, INTERVAL_MS);
        }

        wrapper.querySelector('.auto-closer-close-now').onclick = () => {
            clearInterval(intervalId);
            window.close();
        };

        wrapper.querySelector('.auto-closer-cancel').onclick = () => {
            clearInterval(intervalId);
            wrapper.remove();
        };

        startCountdown();
        renderSettings();
    }

    return { start };
})();
