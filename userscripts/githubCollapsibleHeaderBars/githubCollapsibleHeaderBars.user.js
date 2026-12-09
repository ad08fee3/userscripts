// ==UserScript==
// @name         githubCollapsibleHeaderBars
// @version      1.10
// @description  Makes GitHub header bars fully clickable to collapse content (PR file headers, comment threads, etc). Detects Refined Github dynamically to avoid double-handling.
// @match        https://github.com/*
// @downloadURL  https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/githubCollapsibleHeaderBars/githubCollapsibleHeaderBars.user.js
// @updateURL    https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/githubCollapsibleHeaderBars/githubCollapsibleHeaderBars.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    const HANDLED_ATTR = 'data-collapsible-handled';

    // Bars carrying GitHub's own bar-wide click-to-toggle behavior. Resolved/outdated
    // comment threads on the PR overview page use .js-toggle-outdated-comments, where
    // GitHub already toggles the thread when the bar itself is clicked. Synthesizing a
    // second click on the chevron would toggle it straight back, so leave those alone.
    const NATIVE_BAR_TOGGLE_SELECTOR = '.js-toggle-outdated-comments';

    // Diff file header handlers - split out so we can apply deferToRefinedGithub when
    // needed (Refined Github already handles click-to-collapse on a few pages).
    const diffFileHeaderSelectors = [
        // File diff headers (new React diff UI; class carries a build hash)
        {
            selector: '[class*="diff-file-header__"]',
            getButton: (header) => {
                const chevronButton = header.querySelector('button[aria-labelledby] svg.octicon-chevron-down, button[aria-labelledby] svg.octicon-chevron-right');
                return chevronButton ? chevronButton.closest('button') : null;
            }
        },
        // File diff headers (classic/legacy diff UI, still served on commit and
        // compare pages, especially on GitHub Enterprise). The whole bar is
        // .file-header / .js-file-header; the collapse toggle is the
        // "Toggle diff contents" chevron button (button.js-details-target).
        {
            selector: '.js-file-header',
            getButton: (header) => header.querySelector('button.js-details-target')
        },
    ];

    // Inline and file-level ("Comment on file") comment threads. GitHub's class names
    // no longer include the module name, so both thread kinds, and the individual
    // comments nested inside them, share the `ReviewThreadContainer__<hash>` class.
    // Only the outermost container is handled: an inner one would find the same
    // chevron, and a click bubbling through both listeners would toggle it twice.
    // File-level threads have the chevron as a direct child of the container (scoped
    // to avoid picking up buttons inside the expanded comment body); inline threads
    // mark theirs with data-is-first-collapse-button.
    const REVIEW_THREAD_SELECTOR = '[class*="ReviewThreadContainer__"]';
    const commentThreadHandler = {
        selector: REVIEW_THREAD_SELECTOR,
        getButton: (header) => {
            if (header.parentElement?.closest(REVIEW_THREAD_SELECTOR)) return null;
            return header.querySelector(':scope > button[data-component="IconButton"]')
                ?? header.querySelector('button[data-is-first-collapse-button="true"]');
        }
    };

    // Diff file headers deferred to Refined Github when it's installed, with comment
    // threads always fully handled. Shared by the PR Files, commit, and compare pages
    // since Refined Github handles click-to-collapse on all of them.
    const deferredDiffFileHandlers = [
        ...diffFileHeaderSelectors.map(h => ({ ...h, deferToRefinedGithub: true })),
        commentThreadHandler,
    ];

    // Map of URL patterns to arrays of handlers
    // Each handler: { selector: string, getButton: function, deferToRefinedGithub?: boolean }
    // deferToRefinedGithub: skip the click handler if refined-github attr is present at click time
    const pageHandlers = new Map([
        // PR Files/Changes page - Refined Github handles collapse clicks on file headers when
        // installed, so those are deferred to it. Inline comment threads always get full handling.
        [/\/pull\/\d+\/(files|changes)/, deferredDiffFileHandlers],
        // Commit page - Refined Github also handles collapse clicks here, so defer.
        [/\/commit\/[0-9a-f]+$/, deferredDiffFileHandlers],
        // Branch/ref compare page (.../compare/main...feature) - same deferral.
        [/\/compare\//, deferredDiffFileHandlers],
        // PR Overview/Discussion page
        [/\/pull\/\d+\/?$/, [
            // Review comment thread headers (React timeline). Individual comment headers
            // share the `header__<hash>` class, so match only the ones whose row holds the
            // thread expand/collapse chevron.
            {
                selector: '[class*="header__"]:has(> div > button[data-telemetry-action^="pull_requests.thread."])',
                getButton: (header) => header.querySelector(':scope > div > button[data-telemetry-action^="pull_requests.thread."]')
            },
            // Comment thread headers (legacy timeline)
            {
                selector: '.d-flex.flex-items-center.p-2.rounded-top-2.bgColor-muted',
                getButton: (header) => {
                    return header.querySelector('button[data-target="review-thread-collapsible.button"]');
                }
            }
        ]]
    ]);

    function makeHeaderCollapsible(header, getButton, deferToRefinedGithub) {
        if (header.hasAttribute(HANDLED_ATTR)) return;
        header.setAttribute(HANDLED_ATTR, '1');

        const button = getButton(header);
        if (!button) return;

        // Make header cursor a pointer
        header.style.cursor = 'pointer';

        if (header.matches(NATIVE_BAR_TOGGLE_SELECTOR)) return;

        // Click handler for the entire header
        header.addEventListener('click', (e) => {
            // Don't trigger if clicking on interactive elements
            // (A label forwards its own click to its input, e.g. the legacy "Viewed" toggle.)
            // Uses composedPath() rather than e.target.closest(): buttons like "Copy file
            // name" and the "..." menu re-render their icon on click, detaching e.target
            // from the button before the event bubbles here, so closest() finds nothing.
            // The composed path is fixed at dispatch time and still includes the button.
            const path = e.composedPath();
            const interactive = path.slice(0, path.indexOf(header)).some(
                el => el instanceof Element && el.matches('button, a, input, label, summary, details, [role="button"], [role="menuitem"]')
            );
            if (interactive) return;

            // Re-resolved per click, since React can replace the button element.
            const currentButton = getButton(header) ?? button;

            // If Refined Github is present and this handler defers to it, give RG
            // the first chance to toggle. RG's own bar-click handling breaks
            // whenever GitHub reships its diff header markup, so if the toggle
            // button looks unchanged a couple of frames later, RG didn't act and we
            // click it ourselves. Comparing the button's markup covers both the
            // React UI (chevron icon swaps) and the legacy UI (aria-expanded flips).
            if (deferToRefinedGithub && document.documentElement.hasAttribute('refined-github')) {
                const before = currentButton.outerHTML;
                requestAnimationFrame(() => requestAnimationFrame(() => {
                    const after = getButton(header) ?? currentButton;
                    if (after.outerHTML === before) after.click();
                }));
                return;
            }

            // Click the collapse button
            currentButton.click();
        });
    }

    function processHeaders() {
        const currentPath = window.location.pathname;

        // Find matching URL pattern(s) and process all handlers for that pattern
        for (const [urlPattern, handlers] of pageHandlers) {
            if (urlPattern.test(currentPath)) {
                for (const handler of handlers) {
                    const headers = document.querySelectorAll(handler.selector);
                    headers.forEach(header => makeHeaderCollapsible(header, handler.getButton, handler.deferToRefinedGithub));
                }
            }
        }
    }

    // Initial processing
    processHeaders();

    // Watch for new headers (handles dynamic loading and URL changes)
    const observer = new MutationObserver(() => {
        processHeaders();
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true,
    });
})();
