// --- CLAUDE RTL PATCH (RTL + SIC + YOLO) ---
;(function() {
    'use strict';
    if (typeof document === 'undefined') return;
    if (window.__claudeYoloSearch) return; // מניעת הזרקה כפולה
    window.__claudeYoloSearch = true;
    try {
        var WRITING_SEL = '[data-testid="chat-input"]';
        var SEARCH_BTN_ID = 'claude-rtl-search-btn';
        var SEARCH_BAR_ID = 'claude-rtl-search-bar';
        var YOLO_BTN_ID = 'claude-rtl-yolo-btn';
        var TOOLBAR_ID = 'claude-rtl-tool-dock';
        var YOLO_LS_KEY = 'claude-rtl-yolo-delay-ms';
        var YOLO_AUTO_APPROVE_PLANS_LS_KEY = 'claude-rtl-yolo-auto-approve-plans';
        var YOLO_POLL_MS = 500;
        var searchMatches = [];
        var searchCurrentIndex = -1;
        var searchDebounceId = null;
        var searchQuery = '';
        var yoloPollId = null;
        var yoloRunning = false;
        var yoloCountdownActive = false;
        var yoloCancelledBtn = null;
        var yoloCountdownCancel = null;

        if (localStorage.getItem(YOLO_LS_KEY) === null) {
            localStorage.setItem(YOLO_LS_KEY, '5000');
        }
        if (localStorage.getItem(YOLO_AUTO_APPROVE_PLANS_LS_KEY) === null) {
            localStorage.setItem(YOLO_AUTO_APPROVE_PLANS_LS_KEY, 'false');
        }

        function isRTL(c) {
            var code = c.charCodeAt(0);
            return (code >= 0x0590 && code <= 0x05FF) ||
                   (code >= 0x0600 && code <= 0x06FF) ||
                   (code >= 0x0750 && code <= 0x077F) ||
                   (code >= 0x08A0 && code <= 0x08FF);
        }

        function hasRTL(text) {
            if (!text) return false;
            for (var i = 0; i < text.length; i++) { if (isRTL(text[i])) return true; }
            return false;
        }

        // First strong character direction in a string
        function firstStrong(text) {
            if (!text) return null;
            for (var i = 0; i < text.length; i++) {
                if (isRTL(text[i])) return 'rtl';
                if (/[a-zA-Z]/.test(text[i])) return 'ltr';
            }
            return null;
        }

        // Get text from element excluding <code> children (DOM-aware)
        function textWithoutCode(el) {
            var out = '';
            var nodes = el.childNodes;
            for (var i = 0; i < nodes.length; i++) {
                var n = nodes[i];
                if (n.nodeType === 3) { out += n.textContent; }
                else if (n.nodeType === 1 && n.tagName !== 'CODE' && n.tagName !== 'PRE') {
                    out += textWithoutCode(n);
                }
            }
            return out;
        }

        // Strip leading LTR-only patterns from plain text
        // Removes: filenames (x.js), URLs, paths (a/b/c), backtick-code
        function stripLeadingLTR(text) {
            return text
                .replace(/^[\s]*(?:[\w.\-]+\.[\w]{1,5})\s*/g, '')
                .replace(/https?:\/\/\S+/g, '')
                .replace(/[\w.\-]+[\/\\][\w.\-\/\\]+/g, '')
                .replace(/`[^`]+`/g, '');
        }

        // --- HYBRID DIRECTION DETECTION ---

        // For DOM elements (output): 3-layer detection
        function detectElDir(el) {
            var full = el.textContent || '';
            if (!hasRTL(full)) return null;

            // Layer 1: first-strong on text excluding <code> children
            var noCode = textWithoutCode(el);
            var d = firstStrong(noCode);
            if (d === 'rtl') return 'rtl';

            // Layer 2: strip leading filenames/URLs, then first-strong
            var stripped = stripLeadingLTR(noCode);
            d = firstStrong(stripped);
            if (d === 'rtl') return 'rtl';

            // Layer 3: there ARE RTL chars (we checked above) but they hide
            // behind code/filenames. Since RTL exists, treat as RTL.
            return 'rtl';
        }

        // For plain text (input box, dialogs without DOM structure)
        function detectTextDir(text) {
            if (!text || !text.trim()) return null;
            var d = firstStrong(text);
            if (d === 'rtl') return 'rtl';
            if (!hasRTL(text)) return 'ltr';

            // Has RTL but first-strong is LTR — strip patterns and retry
            var stripped = stripLeadingLTR(text);
            d = firstStrong(stripped);
            if (d === 'rtl') return 'rtl';

            // RTL chars exist somewhere → RTL
            return 'rtl';
        }

        // --- ELEMENT PROCESSING ---

        // querySelectorAll that INCLUDES root itself if it matches
        function qsa(root, sel) {
            var base = root.querySelectorAll ? root : document;
            var els = Array.from(base.querySelectorAll(sel));
            if (root.matches && root.matches(sel)) els.unshift(root);
            return els;
        }

        function getYoloDelayMs() {
            var v = parseInt(localStorage.getItem(YOLO_LS_KEY), 10);
            return isNaN(v) ? 5000 : Math.max(0, v);
        }

        function setYoloDelayMs(ms) {
            localStorage.setItem(YOLO_LS_KEY, String(Math.max(0, ms)));
        }

        function getYoloAutoApprovePlans() {
            return localStorage.getItem(YOLO_AUTO_APPROVE_PLANS_LS_KEY) === 'true';
        }

        function setYoloAutoApprovePlans(on) {
            localStorage.setItem(YOLO_AUTO_APPROVE_PLANS_LS_KEY, String(!!on));
        }

        function buttonText(btn) {
            return ((btn && (btn.innerText || btn.textContent)) || '').replace(/\s+/g, ' ').trim();
        }

        function isVisible(el) {
            if (!el || !el.isConnected) return false;
            var style = getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity || '1') === 0) return false;
            var rect = el.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
        }

        function isInsideOurUi(el) {
            return !!(el && el.closest && el.closest('#' + TOOLBAR_ID + ', #' + SEARCH_BAR_ID + ', .claude-rtl-yolo-countdown, .claude-rtl-yolo-settings'));
        }

        function getConversationRoot() {
            return document.querySelector('main') || document.body;
        }

        function isSearchOpen() {
            return !!document.getElementById(SEARCH_BAR_ID);
        }

        function getClosestVisibleContainer(el, minButtons) {
            var node = el;
            while (node && node !== document.body) {
                if (isVisible(node)) {
                    var btns = node.querySelectorAll ? node.querySelectorAll('button').length : 0;
                    if (btns >= minButtons) return node;
                }
                node = node.parentElement;
            }
            return null;
        }

        function getSearchContainers() {
            var root = getConversationRoot();
            var selectors = [
                'article',
                '[data-testid*="message"]',
                '[data-testid*="turn"]',
                '[data-testid*="assistant"]',
                '[data-testid*="user"]',
                '[role="article"]',
                '.prose'
            ];
            for (var i = 0; i < selectors.length; i++) {
                var nodes = Array.from(root.querySelectorAll(selectors[i])).filter(function(el) {
                    return !isInsideOurUi(el) && !el.closest(WRITING_SEL) && isVisible(el) && (el.textContent || '').trim().length > 0;
                });
                if (nodes.length >= 2) return nodes;
            }
            return [root];
        }

        function forceCodeLTR(root) {
            qsa(root, 'pre, .code-block__code, .relative.group\\/copy').forEach(function(b) {
                b.dir = 'ltr'; b.style.textAlign = 'left'; b.style.unicodeBidi = 'embed';
            });
            qsa(root, 'code').forEach(function(c) {
                if (!c.closest('pre') && !c.closest('.code-block__code')) c.dir = 'ltr';
            });
        }

        function processText(root) {
            // Standard text elements
            qsa(root, 'p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, summary, label, dt, dd').forEach(function(el) {
                if (el.closest(WRITING_SEL) || el.closest('pre') || el.closest('.code-block__code')) return;
                var dir = detectElDir(el);
                if (dir) {
                    el.dir = dir;
                    el.style.direction = dir;
                    if (el.tagName === 'LI') {
                        el.style.listStylePosition = (dir === 'rtl') ? 'inside' : '';
                        // Propagate RTL to parent list immediately to fix bullet position
                        var parentList = el.closest('ul, ol');
                        if (parentList && dir === 'rtl' && !parentList.hasAttribute('dir')) {
                            parentList.dir = 'rtl';
                            parentList.style.direction = 'rtl';
                            var pl = getComputedStyle(parentList).paddingLeft;
                            if (parseFloat(pl) > 0) { parentList.style.paddingRight = pl; parentList.style.paddingLeft = '0'; }
                        }
                    }
                } else {
                    if (el.hasAttribute('dir')) el.removeAttribute('dir');
                    el.style.direction = '';
                    if (el.tagName === 'LI') el.style.listStylePosition = '';
                }
            });

            // Lists
            qsa(root, 'ul, ol').forEach(function(el) {
                if (el.closest(WRITING_SEL) || el.closest('pre')) return;
                var dir = detectElDir(el);
                if (dir === 'rtl') {
                    el.dir = 'rtl';
                    el.style.direction = 'rtl';
                    var pl = getComputedStyle(el).paddingLeft;
                    if (parseFloat(pl) > 0) { el.style.paddingRight = pl; el.style.paddingLeft = '0'; }
                } else {
                    if (el.hasAttribute('dir')) el.removeAttribute('dir');
                    el.style.direction = '';
                    el.style.paddingRight = ''; el.style.paddingLeft = '';
                }
            });
        }

        // Universal: process ANY leaf text container (catches dialogs, tooltips, etc.)
        function processContainers(root) {
            qsa(root, 'div, span, button, a, label').forEach(function(el) {
                if (el.closest('pre') || el.closest('code') || el.closest(WRITING_SEL)) return;
                // Skip if has block children (not a leaf)
                if (el.querySelector('p, div, ul, ol, h1, h2, h3, h4, h5, h6, pre, table')) return;
                // Skip elements already handled by processText
                if (/^(P|LI|H[1-6]|BLOCKQUOTE|TD|TH|UL|OL)$/.test(el.tagName)) return;
                var text = (el.textContent || '').trim();
                if (text.length < 2) return;
                if (hasRTL(text)) {
                    el.dir = detectTextDir(text) || 'rtl';
                    el.style.textAlign = 'start';
                } else if (el.hasAttribute('dir')) {
                    el.removeAttribute('dir');
                    el.style.textAlign = '';
                }
            });
        }

        function processInput() {
            document.querySelectorAll(WRITING_SEL).forEach(function(input) {
                var text = input.textContent || input.innerText || '';
                var dir = detectTextDir(text);
                if (dir === 'rtl') {
                    input.style.direction = 'rtl'; input.style.textAlign = 'right'; input.style.paddingRight = '25px';
                } else {
                    input.style.direction = 'ltr'; input.style.textAlign = 'left'; input.style.paddingRight = '';
                }
            });
        }

        function alignUserBubbles() {
            // Code view (epitaxy): 3-layer approach to keep Hebrew bubbles on the right.
            // Layer 1: data-rtl-bubble attribute on group/msg (survives React re-renders)
            // Layer 2: inline styles (margin-left:auto, justify-content:flex-end)
            // Layer 3: CSS :has() rules in stylesheet (backup)
            document.querySelectorAll('p[dir="rtl"]').forEach(function(p) {
                if (isInsideOurUi(p)) return;
                if (p.closest && p.closest(WRITING_SEL)) return;

                // Walk up: find group/msg, track the child just below it
                var cur = p.parentElement;
                var child = p;
                for (var i = 0; i < 10 && cur && cur !== document.body; i++) {
                    var cls = cur.className || '';
                    if (typeof cls === 'string' && cls.indexOf('group/msg') !== -1) {
                        // Layer 1: persistent data attribute (React doesn't strip data-* it didn't create)
                        cur.setAttribute('data-rtl-bubble', '1');
                        // Layer 2: inline styles
                        child.style.setProperty('margin-left', 'auto', 'important');
                        child.style.setProperty('align-items', 'flex-end', 'important');
                        cur.style.setProperty('justify-content', 'flex-end', 'important');
                        // Toggle items-start → items-end on bubble wrapper (flex-col container)
                        if (child.classList && child.classList.contains('items-start')) {
                            child.classList.remove('items-start');
                            child.classList.add('items-end');
                        }
                        break;
                    }
                    child = cur;
                    cur = cur.parentElement;
                }
            });

            // Chat view (claude.ai web): data-testid="user-message" fallback
            document.querySelectorAll('[data-testid="user-message"]').forEach(function(el) {
                var p = el.parentElement;
                while (p && p !== document.body) {
                    var cs = getComputedStyle(p);
                    if (cs.flexDirection === 'column' && cs.alignItems === 'flex-end') {
                        p.style.setProperty('direction', 'ltr', 'important');
                        break;
                    }
                    p = p.parentElement;
                }
            });
        }

        function processAll() {
            processText(document);
            processContainers(document.body);
            processInput();
            forceCodeLTR(document.body);
            alignUserBubbles();
        }

        function injectStyles() {
            if (document.getElementById('claude-rtl-styles')) return;
            var s = document.createElement('style');
            s.id = 'claude-rtl-styles';
            s.textContent = [
                'p:not([dir]),li:not([dir]),h1:not([dir]),h2:not([dir]),h3:not([dir]),h4:not([dir]),h5:not([dir]),h6:not([dir]),blockquote:not([dir]),td:not([dir]),th:not([dir]),summary:not([dir]),label:not([dir]),legend:not([dir]),dt:not([dir]),dd:not([dir]),figcaption:not([dir]),caption:not([dir]){unicode-bidi:plaintext!important;text-align:start!important}',
                'pre,.code-block__code,.relative.group\\/copy{unicode-bidi:embed!important;direction:ltr!important;text-align:left!important}',
                'code{unicode-bidi:isolate!important;direction:ltr!important}',
                '[dir]{text-align:start!important}[dir="rtl"]{direction:rtl!important}[dir="ltr"]{direction:ltr!important}',
                '[dir]>*:not([dir]):not(pre):not(code):not(.code-block__code){unicode-bidi:plaintext;text-align:start}',
                '#' + TOOLBAR_ID + '{position:fixed;left:16px;bottom:18px;z-index:2147483645;display:flex;gap:8px;align-items:center;padding:8px 10px;border-radius:999px;background:rgba(26,26,26,.9);backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,.14);box-shadow:0 10px 30px rgba(0,0,0,.35)}',
                '#' + TOOLBAR_ID + '.claude-rtl-inline-dock{position:static;left:auto;bottom:auto;z-index:auto;padding:0;background:transparent;backdrop-filter:none;border:0;box-shadow:none}',
                '#' + TOOLBAR_ID + ' button{height:30px;padding:0 11px;border-radius:999px;border:1px solid rgba(255,255,255,.2);background:#3a3a3a;color:#fff;cursor:pointer;font-size:11px;font-weight:700;letter-spacing:.6px;line-height:1;display:inline-flex;align-items:center;gap:5px;transition:transform .12s ease,background .12s ease;font-family:system-ui,sans-serif;white-space:nowrap}',
                '#' + TOOLBAR_ID + ' button:hover{transform:translateY(-1px);background:#505050}',
                '#' + TOOLBAR_ID + ' button svg{flex-shrink:0}',
                '#' + TOOLBAR_ID + ' button.claude-rtl-yolo-active{background:#7a2f2f;color:#fff3e8;border-color:#f59f7a;box-shadow:0 0 0 1px rgba(245,159,122,.25)}',
                '#' + TOOLBAR_ID + '.claude-rtl-inline-dock button{height:26px;padding:0 9px;font-size:11px}',
                '#' + TOOLBAR_ID + '.claude-rtl-inline-dock{margin-right:4px}',
                /* Layer 1: data-rtl-bubble attribute — most reliable, set by alignUserBubbles() */
                '[data-rtl-bubble]{justify-content:flex-end!important}',
                '[data-rtl-bubble]>*{margin-left:auto!important;align-items:flex-end!important}',
                /* Layer 3: CSS :has() fallback — kicks in when dir="rtl" is present */
                '[class*="group/msg"]:has([dir="rtl"]){justify-content:flex-end!important}',
                '[class*="group/msg"]>:has([dir="rtl"]){margin-left:auto!important;align-items:flex-end!important}',
                '#' + SEARCH_BAR_ID + '{position:fixed;left:16px;bottom:72px;z-index:2147483646;display:flex;gap:8px;align-items:center;padding:10px 12px;border-radius:14px;background:rgba(26,26,26,.96);border:2px solid rgba(208,208,208,.35);box-shadow:0 12px 34px rgba(0,0,0,.38)}',
                '#' + SEARCH_BAR_ID + ' input{width:240px;max-width:50vw;background:#161616;color:#fff;border:1px solid rgba(255,255,255,.15);border-radius:10px;padding:8px 10px;outline:none}',
                '#' + SEARCH_BAR_ID + ' input:focus{border-color:#f1b36f}',
                '#' + SEARCH_BAR_ID + ' .claude-rtl-search-counter{min-width:44px;text-align:center;color:#d7d7d7;font:12px/1.2 system-ui,sans-serif}',
                '#' + SEARCH_BAR_ID + ' .claude-rtl-search-counter.no-matches{color:#f98383}',
                '#' + SEARCH_BAR_ID + ' button{width:30px;height:30px;border-radius:8px;border:1px solid rgba(255,255,255,.15);background:#262626;color:#fff;cursor:pointer}',
                '#' + SEARCH_BAR_ID + ' button:disabled{opacity:.45;cursor:default}',
                'mark.claude-rtl-search-mark{background:#f1d06b;color:#111;padding:0 .08em;border-radius:3px}',
                'mark.claude-rtl-search-mark.claude-rtl-search-active{background:#f59f7a;color:#111}',
                '.claude-rtl-yolo-countdown{position:fixed;left:16px;bottom:126px;z-index:2147483646;display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:14px;background:rgba(26,26,26,.97);border:2px solid rgba(208,208,208,.35);box-shadow:0 12px 34px rgba(0,0,0,.38);color:#fff;font:13px/1.2 system-ui,sans-serif}',
                '.claude-rtl-yolo-track{width:140px;height:8px;border-radius:999px;background:#403737;overflow:hidden}',
                '.claude-rtl-yolo-fill{height:100%;background:linear-gradient(90deg,#f59f7a,#f1d06b)}',
                '.claude-rtl-yolo-no{border:1px solid rgba(255,255,255,.15);background:#612b2b;color:#fff;border-radius:8px;padding:5px 8px;cursor:pointer}',
                '.claude-rtl-yolo-settings{position:fixed;z-index:2147483647;display:flex;flex-direction:column;align-items:stretch;gap:8px;padding:10px 12px;border-radius:14px;background:rgba(26,26,26,.97);border:2px solid rgba(208,208,208,.35);box-shadow:0 12px 34px rgba(0,0,0,.38);color:#fff;font:13px/1.2 system-ui,sans-serif;min-width:220px}',
                '.claude-rtl-yolo-settings-row{display:flex;align-items:center;gap:8px;white-space:nowrap}',
                '.claude-rtl-yolo-settings-check{display:flex;align-items:center;gap:8px;cursor:pointer;user-select:none}',
                '.claude-rtl-yolo-settings input{width:58px;background:#161616;color:#fff;border:1px solid rgba(255,255,255,.15);border-radius:8px;padding:6px 8px;outline:none}',
                '.claude-rtl-yolo-settings-check input{width:auto;padding:0;margin:0}'
            ].join('');
            document.head.appendChild(s);
        }

        function unwrapSearchMarks() {
            document.querySelectorAll('mark.claude-rtl-search-mark').forEach(function(mark) {
                var parent = mark.parentNode;
                if (!parent) return;
                while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
                parent.removeChild(mark);
                parent.normalize();
            });
        }

        function wrapMatchesInElement(el, query) {
            if (!query) return [];
            var marks = [];
            var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
                acceptNode: function(node) {
                    if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
                    var parent = node.parentNode;
                    if (!parent) return NodeFilter.FILTER_REJECT;
                    if (parent.closest('pre, code, script, style, #' + SEARCH_BAR_ID + ', #' + TOOLBAR_ID)) return NodeFilter.FILTER_REJECT;
                    return node.nodeValue.toLowerCase().indexOf(query) !== -1
                        ? NodeFilter.FILTER_ACCEPT
                        : NodeFilter.FILTER_REJECT;
                }
            });
            var nodes = [];
            var n;
            while ((n = walker.nextNode())) nodes.push(n);
            var qLen = query.length;
            nodes.forEach(function(node) {
                var text = node.nodeValue;
                var lower = text.toLowerCase();
                var frag = document.createDocumentFragment();
                var i = 0;
                var idx;
                while ((idx = lower.indexOf(query, i)) !== -1) {
                    if (idx > i) frag.appendChild(document.createTextNode(text.slice(i, idx)));
                    var mark = document.createElement('mark');
                    mark.className = 'claude-rtl-search-mark';
                    mark.appendChild(document.createTextNode(text.slice(idx, idx + qLen)));
                    frag.appendChild(mark);
                    marks.push(mark);
                    i = idx + qLen;
                }
                if (i < text.length) frag.appendChild(document.createTextNode(text.slice(i)));
                node.parentNode.replaceChild(frag, node);
            });
            return marks;
        }

        function collectSearchMatches(query) {
            unwrapSearchMarks();
            if (!query) return [];
            var containers = getSearchContainers();
            var allMarks = [];
            containers.forEach(function(el) {
                var marks = wrapMatchesInElement(el, query);
                Array.prototype.push.apply(allMarks, marks);
            });
            return allMarks;
        }

        function scrollToSearchHit(el) {
            document.querySelectorAll('mark.claude-rtl-search-active').forEach(function(mark) {
                mark.classList.remove('claude-rtl-search-active');
            });
            el.classList.add('claude-rtl-search-active');
            el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }

        function updateSearchCounter() {
            var bar = document.getElementById(SEARCH_BAR_ID);
            if (!bar) return;
            var counter = bar.querySelector('.claude-rtl-search-counter');
            var upBtn = bar.querySelector('button[data-dir="up"]');
            var downBtn = bar.querySelector('button[data-dir="down"]');
            var total = searchMatches.length;
            var pos = total > 0 ? (searchCurrentIndex + 1) : 0;
            counter.textContent = pos + '/' + total;
            counter.classList.toggle('no-matches', searchQuery !== '' && total === 0);
            upBtn.disabled = total === 0;
            downBtn.disabled = total === 0;
        }

        function updateSearchResults() {
            var bar = document.getElementById(SEARCH_BAR_ID);
            if (!bar) return;
            var input = bar.querySelector('input');
            searchQuery = ((input.value || '').trim()).toLowerCase();
            searchMatches = collectSearchMatches(searchQuery);
            if (searchMatches.length > 0) {
                searchCurrentIndex = 0;
                scrollToSearchHit(searchMatches[0]);
            } else {
                searchCurrentIndex = -1;
            }
            updateSearchCounter();
        }

        function refreshSearchResults(preserveIndex) {
            if (!searchQuery) {
                unwrapSearchMarks();
                searchMatches = [];
                searchCurrentIndex = -1;
                updateSearchCounter();
                return;
            }
            var previous = preserveIndex ? searchCurrentIndex : -1;
            searchMatches = collectSearchMatches(searchQuery);
            if (searchMatches.length === 0) {
                searchCurrentIndex = -1;
            } else if (previous >= 0 && previous < searchMatches.length) {
                searchCurrentIndex = previous;
                scrollToSearchHit(searchMatches[searchCurrentIndex]);
            } else {
                searchCurrentIndex = 0;
                scrollToSearchHit(searchMatches[0]);
            }
            updateSearchCounter();
        }

        function navigateSearch(direction) {
            if (!searchQuery) return;
            if (searchMatches.length === 0 || (searchCurrentIndex >= 0 && !searchMatches[searchCurrentIndex].isConnected)) {
                refreshSearchResults(true);
            }
            if (searchMatches.length === 0) return;
            if (searchCurrentIndex < 0 || searchCurrentIndex >= searchMatches.length) {
                searchCurrentIndex = direction === -1 ? searchMatches.length - 1 : 0;
            }
            searchCurrentIndex += direction;
            if (searchCurrentIndex < 0) searchCurrentIndex = searchMatches.length - 1;
            if (searchCurrentIndex >= searchMatches.length) searchCurrentIndex = 0;
            scrollToSearchHit(searchMatches[searchCurrentIndex]);
            updateSearchCounter();
        }

        function onSearchInput() {
            if (searchDebounceId) clearTimeout(searchDebounceId);
            searchDebounceId = setTimeout(function() {
                searchDebounceId = null;
                updateSearchResults();
            }, 120);
        }

        function closeSearchBar() {
            if (searchDebounceId) {
                clearTimeout(searchDebounceId);
                searchDebounceId = null;
            }
            var bar = document.getElementById(SEARCH_BAR_ID);
            if (bar) bar.remove();
            unwrapSearchMarks();
            searchMatches = [];
            searchCurrentIndex = -1;
            searchQuery = '';
        }

        function openSearchBar() {
            if (document.getElementById(SEARCH_BAR_ID)) return;
            var bar = document.createElement('div');
            bar.id = SEARCH_BAR_ID;
            bar.addEventListener('mousedown', function(e) { e.stopPropagation(); });

            var input = document.createElement('input');
            input.type = 'text';
            input.placeholder = 'Search in conversation...';
            input.addEventListener('input', onSearchInput);
            input.addEventListener('keydown', function(e) {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    navigateSearch(e.shiftKey ? -1 : 1);
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    closeSearchBar();
                }
            });

            var counter = document.createElement('span');
            counter.className = 'claude-rtl-search-counter';
            counter.textContent = '0/0';

            var upBtn = document.createElement('button');
            upBtn.type = 'button';
            upBtn.dataset.dir = 'up';
            upBtn.title = 'Previous match';
            upBtn.textContent = '↑';
            upBtn.disabled = true;
            upBtn.onclick = function(e) { e.preventDefault(); e.stopPropagation(); navigateSearch(-1); };

            var downBtn = document.createElement('button');
            downBtn.type = 'button';
            downBtn.dataset.dir = 'down';
            downBtn.title = 'Next match';
            downBtn.textContent = '↓';
            downBtn.disabled = true;
            downBtn.onclick = function(e) { e.preventDefault(); e.stopPropagation(); navigateSearch(1); };

            var closeBtn = document.createElement('button');
            closeBtn.type = 'button';
            closeBtn.title = 'Close';
            closeBtn.textContent = '×';
            closeBtn.onclick = function(e) { e.preventDefault(); e.stopPropagation(); closeSearchBar(); };

            bar.appendChild(input);
            bar.appendChild(counter);
            bar.appendChild(upBtn);
            bar.appendChild(downBtn);
            bar.appendChild(closeBtn);
            document.body.appendChild(bar);
            input.focus();
        }

        function getButtonContextText(btn) {
            if (!btn) return '';
            var scope = btn.closest('[role="dialog"], form, [data-testid*="permission"], [data-testid*="tool"], [data-testid*="modal"]') || btn.parentElement;
            return ((scope && scope.innerText) || '').replace(/\s+/g, ' ').trim().toLowerCase();
        }

        function normalizeButtonLabel(text) {
            return (text || '')
                .replace(/[\u2303\u2318\u2325\u21B5\u23CE\u238B]/g, ' ')
                .replace(/\b(?:esc|ctrl|cmd|shift|alt|enter|return|space|tab)\b/gi, ' ')
                .replace(/[^\p{L}\p{N}\s]/gu, ' ')
                .replace(/\s+/g, ' ')
                .trim()
                .toLowerCase();
        }

        function getApprovalCard(doc) {
            var scopes = Array.from(doc.querySelectorAll('[role="dialog"], form, main, section, article, div')).filter(function(el) {
                if (!isVisible(el) || isInsideOurUi(el)) return false;
                var text = ((el.innerText || el.textContent || '')).replace(/\s+/g, ' ').trim().toLowerCase();
                if (!text) return false;
                var hasApprovalText = /requires approval|allow claude to|ask permissions|permission/.test(text);
                if (!hasApprovalText) return false;
                var buttons = Array.from(el.querySelectorAll('button')).filter(isVisible);
                if (buttons.length < 2) return false;
                var labels = buttons.map(function(btn) { return normalizeButtonLabel(buttonText(btn)); });
                var hasDeny = labels.some(function(label) { return /^deny\b/.test(label); });
                var hasAllow = labels.some(function(label) { return /^allow\b/.test(label) || /^always allow\b/.test(label); });
                return hasDeny && hasAllow;
            });

            scopes.sort(function(a, b) {
                return a.getBoundingClientRect().width * a.getBoundingClientRect().height -
                    b.getBoundingClientRect().width * b.getBoundingClientRect().height;
            });
            return scopes[0] || null;
        }

        function classifyApprovalButton(btn) {
            var text = normalizeButtonLabel(buttonText(btn));
            var aria = ((btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('title') || '')).toLowerCase();
            var combined = normalizeButtonLabel(text + ' ' + aria);
            if (!combined) return 0;
            if (/(cancel|deny|reject|decline|close|dismiss|collapse|back|edit|stop|no\b)/i.test(combined)) return 0;
            if (/^allow once\b/.test(text)) return 120;
            return 0;
        }

        function findYesButton(doc) {
            if (!doc) return null;
            var approvalCard = getApprovalCard(doc);
            var scope = approvalCard || doc;
            var buttons = Array.from(scope.querySelectorAll('button')).filter(function(btn) {
                return isVisible(btn) && !isInsideOurUi(btn);
            });
            var bestBtn = null;
            var bestScore = 0;
            for (var i = 0; i < buttons.length; i++) {
                var score = classifyApprovalButton(buttons[i]);
                if (!score) continue;
                var ctx = getButtonContextText(buttons[i]);
                if (ctx && /permission|tool|allow|approve|command|run|execute|edit|bash|terminal|access|confirm/.test(ctx)) {
                    score += 15;
                }
                var rect = buttons[i].getBoundingClientRect();
                score += Math.max(0, Math.round(rect.left / 200));
                if (score > bestScore) {
                    bestScore = score;
                    bestBtn = buttons[i];
                }
            }
            if (bestBtn) return bestBtn;

            var iframes = doc.querySelectorAll('iframe');
            for (var k = 0; k < iframes.length; k++) {
                try {
                    var iframeDoc = iframes[k].contentDocument || (iframes[k].contentWindow && iframes[k].contentWindow.document);
                    if (iframeDoc) {
                        var found = findYesButton(iframeDoc);
                        if (found) return found;
                    }
                } catch (_) {}
            }
            return null;
        }

        function isPlanApprovalButton(button) {
            if (!button) return false;

            var text = ((button.textContent || '') + '').toLowerCase();
            if (text.indexOf('auto-accept') !== -1) return true;

            var el = button;
            for (var i = 0; el && i < 6; i++, el = el.parentElement) {
                text = ((el.textContent || '') + '').toLowerCase();
                if (
                    text.indexOf('accept this plan?') !== -1 &&
                    (
                        text.indexOf('yes, and manually approve edits') !== -1 ||
                        text.indexOf('no, keep planning') !== -1 ||
                        text.indexOf('auto-accept') !== -1
                    )
                ) {
                    return true;
                }
            }
            return false;
        }

        function showCountdown(targetButton) {
            yoloCountdownActive = true;
            var overlay = document.createElement('div');
            overlay.className = 'claude-rtl-yolo-countdown';

            var label = document.createElement('span');
            label.textContent = 'YOLO';

            var track = document.createElement('div');
            track.className = 'claude-rtl-yolo-track';
            var fill = document.createElement('div');
            fill.className = 'claude-rtl-yolo-fill';
            fill.style.width = '100%';
            track.appendChild(fill);

            var timer = document.createElement('span');
            timer.style.minWidth = '32px';
            timer.style.textAlign = 'center';

            var noBtn = document.createElement('button');
            noBtn.className = 'claude-rtl-yolo-no';
            noBtn.type = 'button';
            noBtn.textContent = 'NO!';

            overlay.appendChild(label);
            overlay.appendChild(track);
            overlay.appendChild(timer);
            overlay.appendChild(noBtn);
            document.body.appendChild(overlay);

            var delayMs = getYoloDelayMs();
            var startTime = Date.now();
            var cancelled = false;
            var animFrame = null;

            function cleanup() {
                yoloCountdownActive = false;
                yoloCountdownCancel = null;
                if (animFrame) cancelAnimationFrame(animFrame);
                overlay.remove();
            }

            function tick() {
                if (!targetButton.isConnected && !cancelled) {
                    cleanup();
                    return;
                }
                var elapsed = Date.now() - startTime;
                var remaining = Math.max(0, delayMs - elapsed);
                var pct = delayMs > 0 ? (remaining / delayMs) * 100 : 0;
                fill.style.width = pct + '%';
                timer.textContent = (remaining / 1000).toFixed(1) + 's';
                if (remaining <= 0 && !cancelled) {
                    cleanup();
                    if (targetButton.isConnected) targetButton.click();
                    return;
                }
                animFrame = requestAnimationFrame(tick);
            }

            function cancel() {
                cancelled = true;
                yoloCancelledBtn = targetButton;
                cleanup();
            }

            noBtn.addEventListener('click', function(e) {
                e.stopPropagation();
                cancel();
            });

            animFrame = requestAnimationFrame(tick);
            yoloCountdownCancel = cancel;
            return cancel;
        }

        function yoloPoll() {
            if (yoloCountdownActive) return;
            if (yoloCancelledBtn && !yoloCancelledBtn.isConnected) yoloCancelledBtn = null;
            var btn = findYesButton(document);
            if (!btn) return;
            if (btn === yoloCancelledBtn) return;
            if (isPlanApprovalButton(btn) && !getYoloAutoApprovePlans()) return;
            if (getYoloDelayMs() <= 0) {
                btn.click();
                return;
            }
            showCountdown(btn);
        }

        function startYolo() {
            if (yoloRunning) return;
            yoloRunning = true;
            yoloPoll();
            yoloPollId = setInterval(yoloPoll, YOLO_POLL_MS);
            syncYoloButtonState();
        }

        function stopYolo() {
            if (!yoloRunning) return;
            yoloRunning = false;
            if (yoloPollId) {
                clearInterval(yoloPollId);
                yoloPollId = null;
            }
            if (yoloCountdownCancel) yoloCountdownCancel();
            var overlay = document.querySelector('.claude-rtl-yolo-countdown');
            if (overlay) overlay.remove();
            yoloCountdownActive = false;
            syncYoloButtonState();
        }

        function toggleYolo() {
            if (yoloRunning) stopYolo(); else startYolo();
            return yoloRunning;
        }

        function syncYoloButtonState() {
            var btn = document.getElementById(YOLO_BTN_ID);
            if (btn) btn.classList.toggle('claude-rtl-yolo-active', yoloRunning);
        }

        function showYoloSettings(anchorEvent) {
            var existing = document.querySelector('.claude-rtl-yolo-settings');
            if (existing) { existing.remove(); return; }

            var popup = document.createElement('div');
            popup.className = 'claude-rtl-yolo-settings';
            popup.style.left = Math.max(12, anchorEvent.clientX - 110) + 'px';
            popup.style.top = Math.max(12, anchorEvent.clientY - 58) + 'px';

            var delayRow = document.createElement('div');
            delayRow.className = 'claude-rtl-yolo-settings-row';

            var label = document.createElement('span');
            label.textContent = 'Delay:';
            var input = document.createElement('input');
            input.type = 'number';
            input.min = '0';
            input.max = '30';
            input.step = '1';
            input.value = String(Math.round(getYoloDelayMs() / 1000));
            var unit = document.createElement('span');
            unit.textContent = 'sec';

            function commit() {
                var secs = parseInt(input.value, 10);
                if (isNaN(secs)) secs = 5;
                secs = Math.max(0, Math.min(30, secs));
                input.value = String(secs);
                setYoloDelayMs(secs * 1000);
            }

            input.addEventListener('change', commit);
            input.addEventListener('keydown', function(e) {
                if (e.key === 'Enter') {
                    commit();
                    popup.remove();
                } else if (e.key === 'Escape') {
                    popup.remove();
                }
            });

            delayRow.appendChild(label);
            delayRow.appendChild(input);
            delayRow.appendChild(unit);
            popup.appendChild(delayRow);

            var plansToggle = document.createElement('label');
            plansToggle.className = 'claude-rtl-yolo-settings-check';
            var plansCheckbox = document.createElement('input');
            plansCheckbox.type = 'checkbox';
            plansCheckbox.checked = getYoloAutoApprovePlans();
            var plansLabel = document.createElement('span');
            plansLabel.textContent = 'Auto Approve Plans';
            plansToggle.appendChild(plansCheckbox);
            plansToggle.appendChild(plansLabel);
            popup.appendChild(plansToggle);

            plansCheckbox.addEventListener('change', function() {
                setYoloAutoApprovePlans(plansCheckbox.checked);
            });

            document.body.appendChild(popup);
            input.focus();
            input.select();

            setTimeout(function() {
                function onDocMouseDown(e) {
                    if (!popup.contains(e.target)) {
                        document.removeEventListener('mousedown', onDocMouseDown, true);
                        popup.remove();
                    }
                }
                document.addEventListener('mousedown', onDocMouseDown, true);
            }, 0);
        }

        function ensureToolDock() {
            if (!document.body) return;
            var dock = document.getElementById(TOOLBAR_ID);
            if (!dock) {
                dock = document.createElement('div');
                dock.id = TOOLBAR_ID;

                var searchBtn = document.createElement('button');
                searchBtn.id = SEARCH_BTN_ID;
                searchBtn.type = 'button';
                searchBtn.title = 'Search in conversation (SIC)';
                searchBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg><span>SIC</span>';
                searchBtn.onclick = function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (document.getElementById(SEARCH_BAR_ID)) closeSearchBar(); else openSearchBar();
                };

                var yoloBtn = document.createElement('button');
                yoloBtn.id = YOLO_BTN_ID;
                yoloBtn.type = 'button';
                yoloBtn.title = 'YOLO: auto-approve permission prompts';
                yoloBtn.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg><span>YOLO</span>';
                yoloBtn.onclick = function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    toggleYolo();
                };
                yoloBtn.addEventListener('contextmenu', function(e) {
                    e.preventDefault();
                    e.stopPropagation();
                    showYoloSettings(e);
                });

                dock.appendChild(searchBtn);
                dock.appendChild(yoloBtn);

            }

            var actionRow = null;
            var insertionBefore = null;

            var labels = Array.from(document.querySelectorAll('button, div, span')).filter(function(el) {
                if (!isVisible(el) || isInsideOurUi(el)) return false;
                var text = (el.innerText || el.textContent || '').trim();
                return /^(accept edits|ask permissions)$/i.test(text);
            });

            for (var i = 0; i < labels.length && !actionRow; i++) {
                var candidate = getClosestVisibleContainer(labels[i], 3);
                if (!candidate) continue;
                var buttons = Array.from(candidate.querySelectorAll('button')).filter(function(btn) {
                    return isVisible(btn) && !isInsideOurUi(btn);
                });
                if (buttons.length >= 2) {
                    actionRow = candidate;
                    for (var j = 0; j < buttons.length; j++) {
                        var label = normalizeButtonLabel(buttonText(buttons[j]));
                        if (!label || /^(local|grading|search|yolo)$/.test(label)) continue;
                        insertionBefore = buttons[j];
                        break;
                    }
                }
            }

            // Fallback: אם לא נמצאה שורת "Accept edits", חפש שורת "Plan mode"
            if (!actionRow) {
                var allBtns = Array.from(document.querySelectorAll('button'));
                for (var k = 0; k < allBtns.length && !actionRow; k++) {
                    var bt = (allBtns[k].innerText || allBtns[k].textContent || '').trim().toLowerCase();
                    if (bt === 'plan mode' || bt === 'enter plan mode') {
                        var cand = getClosestVisibleContainer(allBtns[k], 4);
                        if (cand && cand !== document.body) {
                            actionRow = cand;
                            insertionBefore = allBtns[k];
                        }
                    }
                }
            }

            if (actionRow && actionRow !== document.body) {
                if (dock.parentElement !== actionRow) {
                    if (insertionBefore && insertionBefore.parentElement === actionRow) {
                        actionRow.insertBefore(dock, insertionBefore);
                    } else {
                        actionRow.prepend(dock);
                    }
                } else if (insertionBefore && dock.nextSibling !== insertionBefore && insertionBefore.parentElement === actionRow) {
                    actionRow.insertBefore(dock, insertionBefore);
                }
                dock.classList.add('claude-rtl-inline-dock');
            } else {
                if (dock.parentElement !== document.body) document.body.appendChild(dock);
                dock.classList.remove('claude-rtl-inline-dock');
            }
            syncYoloButtonState();
        }

        function init() {
            injectStyles();
            processAll();
            ensureToolDock();

            // Retry processAll in the first seconds — epitaxy loads content
            // from the server AFTER init(), so early messages get missed.
            // These retries catch any content rendered before MutationObserver fires.
            setTimeout(function() { injectStyles(); processAll(); ensureToolDock(); }, 500);
            setTimeout(function() { injectStyles(); processAll(); ensureToolDock(); }, 1500);
            setTimeout(function() { injectStyles(); processAll(); ensureToolDock(); }, 3000);
            setTimeout(function() { injectStyles(); processAll(); ensureToolDock(); }, 6000);

            // Input box live direction switching
            document.addEventListener('input', function(e) {
                var t = e.target;
                if (!t || !(t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable)) return;
                var text = t.textContent || t.innerText || t.value || '';
                var dir = detectTextDir(text);
                if (dir === 'rtl') {
                    t.style.direction = 'rtl'; t.style.textAlign = 'right'; t.style.paddingRight = '25px';
                } else {
                    t.style.direction = 'ltr'; t.style.textAlign = 'left'; t.style.paddingRight = '';
                }
            }, true);

            // Watch DOM changes (throttle, not debounce — process DURING streaming)
            var pendingMuts = [];
            var obs = new MutationObserver(function(muts) {
                var dominated = false;
                for (var i = 0; i < muts.length; i++) {
                    if (muts[i].addedNodes.length > 0 || muts[i].type === 'characterData') { dominated = true; break; }
                }
                if (!dominated) return;
                for (var j = 0; j < muts.length; j++) pendingMuts.push(muts[j]);
                if (window._rtlT) return; // throttle: already scheduled
                window._rtlT = setTimeout(function() {
                    window._rtlT = null;
                    var toProcess = pendingMuts;
                    pendingMuts = [];
                    var roots = new Set();
                    toProcess.forEach(function(m) {
                        m.addedNodes.forEach(function(n) { if (n.nodeType === 1) roots.add(n); });
                        if (m.type === 'characterData' && m.target.parentElement) roots.add(m.target.parentElement);
                    });
                    // Expand roots to include ancestor text/list elements
                    var expanded = new Set(roots);
                    roots.forEach(function(r) {
                        if (!r.closest) return;
                        var txt = r.closest('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, summary, label, dt, dd');
                        if (txt) expanded.add(txt);
                        var list = r.closest('ul, ol');
                        if (list) expanded.add(list);
                    });
                    roots = expanded;
                    if (roots.size > 0 && roots.size <= 30) {
                        roots.forEach(function(r) {
                            processText(r);
                            processContainers(r);
                            forceCodeLTR(r);
                        });
                        processInput();
                        alignUserBubbles();
                    } else {
                        processAll();
                    }
                    injectStyles(); // re-inject if React removed our <style>
                    if (isSearchOpen() && searchQuery) {
                        refreshSearchResults(true);
                    }
                    ensureToolDock();
                }, 50);
            });
            obs.observe(document.body, { childList: true, subtree: true, characterData: true });
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', init);
        } else { init(); }
    } catch(e) { console.error('[Claude RTL]', e); }
})();
// --- CLAUDE RTL PATCH END ---
