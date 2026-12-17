// ==UserScript==
// @name         gmailSenderPhotos
// @version      1.0
// @description  Replaces Gmail's placeholder sender avatars with the sender's real contact photo
// @match        https://mail.google.com/*
// @match        https://contacts.google.com/widget/hovercard/*
// @downloadURL  https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/gmailSenderPhotos/gmailSenderPhotos.user.js
// @updateURL    https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/gmailSenderPhotos/gmailSenderPhotos.user.js
// @run-at       document-idle
// @grant        none
// ==/UserScript==

// How it works: Gmail never has the photo itself; its hovercard is a contacts.google.com
// iframe that fetches it with an RPC needing that frame's XSRF token. This script runs in
// both frames. The Gmail side asks the hovercard frame (via postMessage) to look up an
// email; the hovercard side makes the same RPC the hovercard uses and replies with the URL.

(function () {
    'use strict';

    const GMAIL_ORIGIN = 'https://mail.google.com';
    const CONTACTS_ORIGIN = 'https://contacts.google.com';
    const REQUEST_TYPE = 'gmail-sender-photos:lookup';
    const RESPONSE_TYPE = 'gmail-sender-photos:result';
    const HANDLED_ATTR = 'data-sender-photo-handled';
    const PHOTO_SIZE = 's80-p';
    const CACHE_KEY = 'gmailSenderPhotos:cache';
    const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
    const RETRY_INTERVAL_MS = 3000;
    const MAX_UNANSWERED_RETRIES = 5;

    // Google can change any of the undocumented pieces this script relies on. Each kind of
    // failure is logged once per page, naming the piece that broke, so a breakage shows up
    // in the console instead of the photos just quietly going missing.
    const warned = new Set();
    function warnOnce(problem, ...details) {
        if (warned.has(problem)) return;
        warned.add(problem);
        console.warn(`[gmailSenderPhotos] ${problem}`, ...details);
    }

    if (location.origin === CONTACTS_ORIGIN) {
        runInHovercardFrame();
    } else if (window.top === window) {
        runInGmail();
    }

    // ---- contacts.google.com hovercard iframe ----

    function runInHovercardFrame() {
        window.addEventListener('message', async (event) => {
            if (event.origin !== GMAIL_ORIGIN || event.data?.type !== REQUEST_TYPE) return;
            const { email } = event.data;
            // On failure, reply with ok: false so Gmail does not cache the sender as photoless.
            let reply;
            try {
                reply = { ok: true, photoUrl: await lookUpPhoto(email) };
            } catch (err) {
                warnOnce(`lookup failed: ${err.message}`, email);
                reply = { ok: false, photoUrl: null };
            }
            event.source.postMessage({ type: RESPONSE_TYPE, email, ...reply }, GMAIL_ORIGIN);
        });
    }

    // Sends only what the endpoint requires (the RPC id and the XSRF token); the hovercard's
    // own request also sends session, build and language parameters that it works without.
    async function lookUpPhoto(email) {
        const token = window.WIZ_global_data?.SNlM0e;
        if (!token) throw new Error('XSRF token (WIZ_global_data.SNlM0e) not found in the hovercard frame');

        const args = JSON.stringify([[[3, 3, '1', 1]], [null, null, null, email], [1, 5, 4, 2], [null, email]]);
        const body = new URLSearchParams({
            'f.req': JSON.stringify([[['wiDBGd', args, null, 'generic']]]),
            at: token,
        });
        const response = await fetch('/_/SocialPeopleHovercardUi/data/batchexecute?rpcids=wiDBGd', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded;charset=utf-8' },
            body,
            credentials: 'include',
        });
        if (!response.ok) throw new Error(`HTTP ${response.status} from the wiDBGd RPC`);
        return parsePhotoUrl(await response.text());
    }

    // The response is length-prefixed chunks of JSON. The wiDBGd chunk holds a JSON
    // string describing the person, e.g.
    // [1,[["Jane Doe",1],["https://lh3...",1], ..., [["https://lh3...",1],true], ...]]
    // The photo URL always exists (a generic silhouette when the person has none); the
    // [[url, n], isCustomPhoto] entry says whether it is a real photo. Returns null for
    // the silhouette so Gmail's own placeholder (often the domain's logo) stays, and throws
    // when the response no longer has that shape.
    function parsePhotoUrl(text) {
        for (const line of text.split('\n')) {
            if (!line.startsWith('[[')) continue;
            let chunk;
            try {
                chunk = JSON.parse(line);
            } catch {
                continue;
            }
            const entry = chunk.find((e) => e[0] === 'wrb.fr' && e[1] === 'wiDBGd');
            if (!entry?.[2]) continue;
            const person = JSON.parse(entry[2])?.[1];
            if (!Array.isArray(person)) continue;
            const photo = person.find(
                (field) => Array.isArray(field) && Array.isArray(field[0]) && typeof field[1] === 'boolean'
                    && typeof field[0][0] === 'string' && field[0][0].startsWith('https://'),
            );
            if (!photo) throw new Error('response has no [[url, n], isCustomPhoto] field');
            return photo[1] ? photo[0][0] : null;
        }
        throw new Error('response has no wiDBGd result');
    }

    // ---- Gmail top frame ----

    // Lookups are cached in Gmail's localStorage for CACHE_TTL_MS, so a sender is looked up
    // about once a week across page loads, not once per email or per reload. Senders with no
    // photo are cached too (as null), so they are not looked up again either.
    function loadCache() {
        try {
            const entries = JSON.parse(localStorage.getItem(CACHE_KEY)) ?? {};
            const now = Date.now();
            return new Map(Object.entries(entries).filter(([, entry]) => now - entry.at < CACHE_TTL_MS));
        } catch {
            return new Map();
        }
    }

    function saveCache(cache) {
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(cache)));
        } catch (err) {
            warnOnce('could not save the photo cache', err);
        }
    }

    function runInGmail() {
        // email -> { url, at }: url is the photo URL, or null when the sender has none.
        // Emails missing from the cache have not been looked up yet.
        const cache = loadCache();
        // email -> number of retry passes the lookup has gone unanswered.
        const pending = new Map();
        // Emails whose lookup failed. They are not cached (the failure may be temporary) and
        // not retried until the next page load, so a broken endpoint is not hit repeatedly.
        const failed = new Set();

        window.addEventListener('message', (event) => {
            if (event.origin !== CONTACTS_ORIGIN || event.data?.type !== RESPONSE_TYPE) return;
            const { email, ok, photoUrl } = event.data;
            pending.delete(email);
            if (!ok) {
                failed.add(email); // The hovercard frame already logged why.
                return;
            }
            cache.set(email, { url: photoUrl ? `${photoUrl}=${PHOTO_SIZE}` : null, at: Date.now() });
            saveCache(cache);
            applyAll();
        });

        function findHovercardFrame() {
            return document.querySelector('iframe[src^="https://contacts.google.com/widget/hovercard/"]');
        }

        // Gmail's placeholder avatars (the BIMI/brand logo and the generic one) are data: URIs.
        function placeholderAvatars() {
            return document.querySelectorAll('img[jid][data-hovercard-id][src^="data:"]');
        }

        function applyAll() {
            const frame = findHovercardFrame();
            for (const img of placeholderAvatars()) {
                const email = img.getAttribute('jid').toLowerCase();
                const cached = cache.get(email);
                if (cached?.url) {
                    img.src = cached.url;
                    img.setAttribute(HANDLED_ATTR, '');
                } else if (!cached && !pending.has(email) && !failed.has(email) && frame?.contentWindow) {
                    pending.set(email, 0);
                    frame.contentWindow.postMessage({ type: REQUEST_TYPE, email }, CONTACTS_ORIGIN);
                }
            }
        }

        // The hovercard frame may load after us, or before its copy of this script is
        // listening; resend unanswered lookups on each pass, and warn when they keep failing.
        let passesWithoutFrame = 0;
        setInterval(() => {
            if (findHovercardFrame()) {
                passesWithoutFrame = 0;
            } else if (++passesWithoutFrame >= MAX_UNANSWERED_RETRIES && placeholderAvatars().length) {
                warnOnce('hovercard iframe not found; Gmail may have changed how it embeds contacts.google.com');
            }
            const frameWindow = findHovercardFrame()?.contentWindow;
            for (const [email, passes] of pending) {
                if (passes >= MAX_UNANSWERED_RETRIES) {
                    warnOnce('the hovercard iframe never answered; is this script running in contacts.google.com frames?', email);
                }
                pending.set(email, passes + 1);
                frameWindow?.postMessage({ type: REQUEST_TYPE, email }, CONTACTS_ORIGIN);
            }
            applyAll();
        }, RETRY_INTERVAL_MS);

        let scheduled = false;
        new MutationObserver(() => {
            if (scheduled) return;
            scheduled = true;
            requestAnimationFrame(() => {
                scheduled = false;
                applyAll();
            });
        }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });

        applyAll();
    }
})();
