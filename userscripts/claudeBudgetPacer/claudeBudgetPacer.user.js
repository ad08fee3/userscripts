// ==UserScript==
// @name         claudeBudgetPacer
// @version      1.8
// @description  Shows spending progress relative to monthly budget and days remaining on Claude API usage page
// @match        https://claude.ai/*
// @downloadURL  https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/claudeBudgetPacer/claudeBudgetPacer.user.js
// @updateURL    https://github.com/ad08fee3/userscripts/raw/refs/heads/main/userscripts/claudeBudgetPacer/claudeBudgetPacer.user.js
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function() {
    'use strict';

    // The business day runs 8am-5pm in the browser's time zone, which is also the
    // zone the page uses to display the reset time.
    const BUSINESS_DAY_START_HOUR = 8;
    const BUSINESS_DAY_END_HOUR = 17;
    const HOURS_PER_BUSINESS_DAY = BUSINESS_DAY_END_HOUR - BUSINESS_DAY_START_HOUR;
    const MS_PER_HOUR = 60 * 60 * 1000;

    function isWeekday(date) {
        const dayOfWeek = date.getDay();
        return dayOfWeek >= 1 && dayOfWeek <= 5;
    }

    // Count business days (Mon-Fri) from startDate's day through endDate's day,
    // inclusive on both ends. A day whose business window has already closed at
    // startDate does not count, so a window that opens at a 5pm reset starts the
    // following day.
    function countBusinessDays(startDate, endDate) {
        const cursor = new Date(startDate);
        cursor.setHours(0, 0, 0, 0);
        if (startDate.getHours() >= BUSINESS_DAY_END_HOUR) {
            cursor.setDate(cursor.getDate() + 1);
        }

        const last = new Date(endDate);
        last.setHours(0, 0, 0, 0);

        let daysCount = 0;
        while (cursor <= last) {
            if (isWeekday(cursor)) {
                daysCount += 1;
            }
            cursor.setDate(cursor.getDate() + 1);
        }

        return daysCount;
    }

    function dayStart(date) {
        const d = new Date(date);
        d.setHours(BUSINESS_DAY_START_HOUR, 0, 0, 0);
        return d;
    }

    function dayEnd(date) {
        const d = new Date(date);
        d.setHours(BUSINESS_DAY_END_HOUR, 0, 0, 0);
        return d;
    }

    // Business hours (Mon-Fri, 8am-5pm) between two dates, clipping partial days
    // to the actual overlap so a mid-morning "now" is counted precisely.
    function businessHoursBetween(startDate, endDate) {
        if (endDate <= startDate) return 0;

        let ms = 0;
        const cursor = new Date(startDate);
        cursor.setHours(0, 0, 0, 0);

        while (cursor < endDate) {
            if (isWeekday(cursor)) {
                const overlapStart = Math.max(startDate.getTime(), dayStart(cursor).getTime());
                const overlapEnd = Math.min(endDate.getTime(), dayEnd(cursor).getTime());
                if (overlapEnd > overlapStart) {
                    ms += overlapEnd - overlapStart;
                }
            }
            cursor.setDate(cursor.getDate() + 1);
        }

        return ms / MS_PER_HOUR;
    }

    // Percentage through the budget window, measured in business hours
    function getWindowProgressPercent(windowStart, now, resetDate) {
        const totalBusinessHours = businessHoursBetween(windowStart, resetDate);
        if (totalBusinessHours === 0) return 0;
        const remaining = businessHoursBetween(now, resetDate);
        const elapsed = totalBusinessHours - remaining;
        return Math.min(100, Math.max(0, (elapsed / totalBusinessHours) * 100));
    }

    // Calculate recommended spend per business hour to hit limit by reset date
    function getBudgetPerBusinessHour(spentAmount, limitAmount, now, resetDate) {
        const remainingBusinessHours = businessHoursBetween(now, resetDate);
        if (remainingBusinessHours === 0) return 0;
        return (limitAmount - spentAmount) / remainingBusinessHours;
    }

    function getBudgetPerBusinessDay(spentAmount, limitAmount, now, resetDate) {
        const paced = getBudgetPerBusinessHour(spentAmount, limitAmount, now, resetDate) * HOURS_PER_BUSINESS_DAY;
        return Math.min(paced, limitAmount - spentAmount);
    }

    // Linear extrapolation of the spend rate so far across the whole window.
    // Returns null until enough business hours have elapsed for the rate to mean anything.
    const MIN_PROJECTION_BUSINESS_HOURS = 1;

    function getProjectedSpend(spentAmount, elapsedBusinessHours, totalBusinessHours) {
        if (elapsedBusinessHours < MIN_PROJECTION_BUSINESS_HOURS) return null;
        return (spentAmount / elapsedBusinessHours) * totalBusinessHours;
    }

    // Colour thresholds for the projection overlay, as a percent of the limit.
    // The gradient is anchored to the full track, so the overlay's colour at its
    // right edge is the colour of the projected percent.
    const PROJECTION_GRADIENT = 'linear-gradient(to right, ' +
        '#22c55e 0%, #22c55e 50%, #f59e0b 60%, #f59e0b 70%, #ef4444 80%, #ef4444 100%)';

    // Draw the projected spend over the spend meter's track, clipped at the projected percent.
    function addProjectionOverlay(meter, projectedPercent) {
        if (meter.querySelector('[data-projection-overlay]')) return;
        if (getComputedStyle(meter).position === 'static') {
            meter.style.position = 'relative';
        }
        const clipped = Math.min(100, Math.max(0, projectedPercent));
        const overlay = document.createElement('div');
        overlay.setAttribute('data-projection-overlay', 'true');
        overlay.style.cssText = 'position:absolute;top:0;bottom:0;left:0;right:0;' +
            'pointer-events:none;opacity:0.25;border-radius:inherit;' +
            'background:' + PROJECTION_GRADIENT + ';' +
            'clip-path:inset(0 ' + (100 - clipped) + '% 0 0);';
        overlay.title = 'Projected spend: ' + projectedPercent.toFixed(0) + '% of limit';
        meter.appendChild(overlay);
    }

    // Parse reset date from text like "Resets Fri, Jul 31, 5:00 PM PDT"
    function parseResetDate(resetText) {
        const match = resetText.match(/(\w+)\s+(\d+)/);
        if (!match) return null;

        const monthStr = match[1];
        const dayStr = parseInt(match[2]);

        const months = {
            'Jan': 0, 'Feb': 1, 'Mar': 2, 'Apr': 3, 'May': 4, 'Jun': 5,
            'Jul': 6, 'Aug': 7, 'Sep': 8, 'Oct': 9, 'Nov': 10, 'Dec': 11
        };

        const month = months[monthStr];
        if (month === undefined) return null;

        // The reset happens at a wall-clock time on that day (5:00 PM in practice).
        // Without it the final day of the window would be dropped entirely.
        let hour = BUSINESS_DAY_END_HOUR;
        let minute = 0;
        const timeMatch = resetText.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
        if (timeMatch) {
            hour = parseInt(timeMatch[1]) % 12;
            if (timeMatch[3].toUpperCase() === 'PM') hour += 12;
            minute = parseInt(timeMatch[2]);
        }

        const year = new Date().getFullYear();
        const resetDate = new Date(year, month, dayStr, hour, minute, 0, 0);

        // If the reset date is in the past, it must be next year
        if (resetDate < new Date()) {
            resetDate.setFullYear(year + 1);
        }

        return resetDate;
    }

    // Remembering past reset times lets us measure the window from the previous
    // reset rather than assuming it started on the 1st of the month.
    const DEADLINE_STORAGE_KEY = 'claudeBudgetPacer.deadlines';
    const MAX_STORED_DEADLINES = 2;
    const MAX_WINDOW_DAYS = 45;

    function readStoredDeadlines() {
        try {
            const raw = localStorage.getItem(DEADLINE_STORAGE_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            return parsed
                .map(value => new Date(value))
                .filter(date => !isNaN(date.getTime()));
        } catch (e) {
            return [];
        }
    }

    function writeStoredDeadlines(deadlines) {
        try {
            const serialized = deadlines
                .slice()
                .sort((a, b) => a - b)
                .slice(-MAX_STORED_DEADLINES)
                .map(date => date.toISOString());
            localStorage.setItem(DEADLINE_STORAGE_KEY, JSON.stringify(serialized));
        } catch (e) {
            // Storage unavailable; fall back to the default window start.
        }
    }

    // Record the current reset time and return the start of the current window:
    // the most recent previously-seen reset, or the 1st of the reset month.
    function resolveWindowStart(resetDate, now) {
        const stored = readStoredDeadlines();
        const known = stored.some(date => date.getTime() === resetDate.getTime());
        writeStoredDeadlines(known ? stored : stored.concat([resetDate]));

        const earliestAllowed = new Date(resetDate.getTime() - MAX_WINDOW_DAYS * 24 * MS_PER_HOUR);
        const candidates = stored.filter(date =>
            date < resetDate && date <= now && date > earliestAllowed
        );

        if (candidates.length === 0) {
            return new Date(resetDate.getFullYear(), resetDate.getMonth(), 1, 0, 0, 0, 0);
        }

        return new Date(Math.max.apply(null, candidates.map(date => date.getTime())));
    }

    // Parse spend amount from text like
    // "You've used $499.17 of your $2,000.00 monthly limit. It resets on Dec 31."
    function parseSpendAmounts(spendText) {
        const match = spendText.match(/\$([0-9,]+(?:\.\d{2})?)\s+of\s+your\s+\$([0-9,]+(?:\.\d{2})?)\s+monthly limit/);
        if (!match) return null;

        const spent = parseFloat(match[1].replace(/,/g, ''));
        const limit = parseFloat(match[2].replace(/,/g, ''));

        return { spent, limit };
    }

    // Format currency for display
    function formatCurrency(amount) {
        return '$' + amount.toFixed(2);
    }

    // The observer fires on nearly every SPA render, so a bail-out reason would be
    // logged hundreds of times. Log each distinct reason at most once per interval.
    const BAIL_LOG_INTERVAL_MS = 5000;
    const lastBailLogAt = {};

    // Log why injection stopped, then return false so callers can `return bail(...)`.
    function bail(reason, details) {
        const now = Date.now();
        if (lastBailLogAt[reason] && now - lastBailLogAt[reason] < BAIL_LOG_INTERVAL_MS) return false;
        lastBailLogAt[reason] = now;
        console.log('[claudeBudgetPacer] stopped: ' + reason, details || '');
        return false;
    }

    // Compact description of an element for bail-out logs: enough to compare against
    // the selectors above without dumping the whole subtree.
    function describe(el) {
        if (!el) return null;
        return {
            tag: el.tagName,
            className: typeof el.className === 'string' ? el.className : String(el.className),
            childCount: el.children.length,
            text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200)
        };
    }

    // Innermost div under root whose text matches. Ancestors come before their
    // descendants in document order, so the last match is the most specific one.
    function findInnermostDiv(root, pattern) {
        return Array.from(root.querySelectorAll('div'))
            .filter(el => pattern.test(el.textContent))
            .pop();
    }

    const RESET_TEXT_PATTERN = /Resets/;
    const PERCENT_LABEL_PATTERN = /^\s*\d+% used\s*$/;

    // Find and inject progress bars into the usage limits section
    function injectProgressBars() {
        // Everything here is found by text and semantic attributes rather than by
        // layout classes, since the app renames and restructures those often.
        // The dollar amounts live in a heading above the section with the meter.
        const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4'));
        const spendHeading = headings.find(h => parseSpendAmounts(h.textContent));
        if (!spendHeading) {
            return bail('no heading containing "$X of your $Y monthly limit"', {
                path: location.pathname + location.hash,
                headingTexts: headings.map(h => h.tagName + ': ' + h.textContent.trim().slice(0, 100))
            });
        }

        const spendRow = Array.from(document.querySelectorAll('section [data-settings-item]')).find(el =>
            !el.hasAttribute('data-usage-month-progress') &&
            /monthly limit/i.test(el.textContent) &&
            el.querySelector('[data-cds="Meter"]')
        );
        if (!spendRow) {
            return bail('no [data-settings-item] row containing "Monthly limit" and a Meter', {
                meterCount: document.querySelectorAll('[data-cds="Meter"]').length,
                rows: Array.from(document.querySelectorAll('[data-settings-item]')).map(describe)
            });
        }

        // Check if we've already injected (prevent double-injection on re-renders)
        if (spendRow.parentElement.querySelector('[data-usage-month-progress]')) return;

        const existingMeter = spendRow.querySelector('[data-cds="Meter"]');
        const resetTextDiv = findInnermostDiv(spendRow, RESET_TEXT_PATTERN);
        const percentLabel = findInnermostDiv(spendRow, PERCENT_LABEL_PATTERN);
        const titleId = existingMeter.querySelector('[role="meter"]')?.getAttribute('aria-labelledby');
        const title = titleId && spendRow.querySelector('#' + CSS.escape(titleId));
        if (!resetTextDiv || !percentLabel || !title) {
            return bail('spend row is missing its reset text, percent label, or meter title', {
                hasResetText: Boolean(resetTextDiv),
                hasPercentLabel: Boolean(percentLabel),
                hasTitle: Boolean(title),
                spendRowHtml: spendRow.outerHTML.slice(0, 3000)
            });
        }

        const resetText = resetTextDiv.textContent;
        const amounts = parseSpendAmounts(spendHeading.textContent);
        const resetDate = parseResetDate(resetText);
        if (!resetDate) {
            return bail('could not parse the reset text', {
                resetText: resetText.replace(/\s+/g, ' ').trim().slice(0, 200)
            });
        }

        const now = new Date();
        const windowStart = resolveWindowStart(resetDate, now);
        const monthProgressPercent = getWindowProgressPercent(windowStart, now, resetDate);
        const budgetPerBusinessDay = getBudgetPerBusinessDay(amounts.spent, amounts.limit, now, resetDate);

        const totalCalendarDays = resetDate.getDate();
        const currentCalendarDay = now.getDate();
        const totalBusinessDays = countBusinessDays(windowStart, resetDate);
        const currentBusinessDay = countBusinessDays(windowStart, now);
        const totalBusinessHours = businessHoursBetween(windowStart, resetDate);
        const remainingBusinessHours = businessHoursBetween(now, resetDate);
        const elapsedBusinessHours = totalBusinessHours - remainingBusinessHours;
        const budgetPerHour = getBudgetPerBusinessHour(amounts.spent, amounts.limit, now, resetDate);
        const projectedSpend = getProjectedSpend(amounts.spent, elapsedBusinessHours, totalBusinessHours);
        const spentPercent = amounts.limit === 0 ? 0 : (amounts.spent / amounts.limit) * 100;

        console.log('[claudeBudgetPacer]', {
            now: now.toLocaleString(),
            resetDate: resetDate.toLocaleString(),
            windowStart: windowStart.toLocaleString(),
            spent: amounts.spent,
            limit: amounts.limit,
            remaining: amounts.limit - amounts.spent,
            calendarDays: `Day ${currentCalendarDay} of ${totalCalendarDays}`,
            businessDays: `Business day ${currentBusinessDay} of ${totalBusinessDays}`,
            totalBusinessHours,
            elapsedBusinessHours,
            remainingBusinessHours,
            monthProgressPercent: monthProgressPercent.toFixed(2) + '%',
            spentPercent: spentPercent.toFixed(2) + '%',
            paceDeltaPercent: (spentPercent - monthProgressPercent).toFixed(2) + '%',
            projectedSpend: projectedSpend === null ? null : formatCurrency(projectedSpend),
            budgetPerHour: '$' + budgetPerHour.toFixed(2) + '/hour',
            budgetPerBusinessDay: '$' + budgetPerBusinessDay.toFixed(2) + `/business day (${HOURS_PER_BUSINESS_DAY} hours)`
        });

        // Clone the entire spend row to create the month progress row
        const monthProgressRow = spendRow.cloneNode(true);
        monthProgressRow.setAttribute('data-usage-month-progress', 'month-bar');

        // Update the labels of the month progress row. The title gets its own id so
        // the cloned meter is not labelled by the original "Monthly limit" title.
        const monthTitleId = 'claude-budget-pacer-month-title';
        const monthTitle = monthProgressRow.querySelector('#' + CSS.escape(titleId));
        monthTitle.id = monthTitleId;
        monthTitle.textContent = 'Month progress';
        findInnermostDiv(monthProgressRow, RESET_TEXT_PATTERN).textContent =
            `Day ${currentCalendarDay} of ${totalCalendarDays} - Business day ${currentBusinessDay} of ${totalBusinessDays}`;
        findInnermostDiv(monthProgressRow, PERCENT_LABEL_PATTERN).textContent =
            Math.round(monthProgressPercent) + '% through';

        // Update the meter fill in the month progress row
        const monthMeter = monthProgressRow.querySelector('[data-cds="Meter"]');
        if (monthMeter) {
            // Update the inner fill bar transform
            const fillBar = monthMeter.querySelector('[role="meter"]');
            if (!fillBar) {
                bail('cloned meter has no [role="meter"] fill bar; bar will not reflect progress', {
                    monthMeterHtml: monthMeter.outerHTML.slice(0, 500)
                });
            }
            if (fillBar) {
                const innerDiv = fillBar.querySelector('div');
                if (!innerDiv) {
                    bail('fill bar has no inner div to transform', {
                        fillBarHtml: fillBar.outerHTML.slice(0, 500)
                    });
                }
                if (innerDiv) {
                    // Use the same transform calculation as the original component
                    innerDiv.style.transform = `translateX(calc(var(--_meter-dir, -1) * (100% - min(100%, max(${monthProgressPercent}%, 8px)))))`;
                }
                // Update aria attributes
                fillBar.setAttribute('aria-labelledby', monthTitleId);
                fillBar.setAttribute('aria-valuenow', monthProgressPercent.toFixed(1));
                fillBar.setAttribute('aria-valuetext', Math.round(monthProgressPercent) + '% through');
            }
        }

        // Insert the month progress row after the spend row
        spendRow.parentElement.insertBefore(monthProgressRow, spendRow.nextSibling);

        // Added after cloning so the month progress meter doesn't inherit it
        if (projectedSpend !== null && amounts.limit > 0) {
            addProjectionOverlay(existingMeter, (projectedSpend / amounts.limit) * 100);
        }

        // Add budget per business day text below the spend amount (under the reset text)
        if (!resetTextDiv.querySelector('[data-budget-per-day]')) {
            const budgetDiv = document.createElement('div');
            budgetDiv.className = 'text-footnote text-secondary';
            budgetDiv.setAttribute('data-budget-per-day', 'true');
            budgetDiv.style.marginTop = '0.25rem';
            budgetDiv.textContent = 'Budget: ' + formatCurrency(budgetPerBusinessDay) + ' / day';
            resetTextDiv.appendChild(budgetDiv);
        }

        // Add projected end-of-month spend below the budget line
        if (projectedSpend !== null && !resetTextDiv.querySelector('[data-projected-spend]')) {
            const projectionDiv = document.createElement('div');
            projectionDiv.className = 'text-footnote text-secondary';
            projectionDiv.setAttribute('data-projected-spend', 'true');
            projectionDiv.style.marginTop = '0.25rem';
            projectionDiv.textContent = 'Projected: ' + formatCurrency(projectedSpend) + ' by reset';
            resetTextDiv.appendChild(projectionDiv);
        }

        console.log('[claudeBudgetPacer] injected month progress row');
        return true;
    }

    // Set up mutation observer to handle SPA re-renders
    function setupObserver() {
        const observer = new MutationObserver(() => {
            try {
                injectProgressBars();
            } catch (e) {
                console.error('[claudeBudgetPacer] Error injecting bars:', e);
            }
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class']
        });

        // Initial injection
        try {
            injectProgressBars();
        } catch (e) {
            console.error('[claudeBudgetPacer] Error on initial injection:', e);
        }
    }

    // Manual entry point for debugging: run one injection attempt with the
    // throttle cleared, so the current bail-out reason always prints.
    window.claudeBudgetPacerDebug = function() {
        Object.keys(lastBailLogAt).forEach(key => delete lastBailLogAt[key]);
        const existing = document.querySelector('[data-usage-month-progress]');
        if (existing) existing.remove();
        return injectProgressBars();
    };

    // Start the script
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', setupObserver);
    } else {
        setupObserver();
    }
})();
