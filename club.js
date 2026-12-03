/*
 * club.js - the local player's club, coins and deck store.
 *
 * One shared sheet for the whole collection. 7-8, Gin Rummy, Kaali Ki Begum
 * and the collection home all use this injected version, so the wallet, decks,
 * daily bonus and host-voice preference exist once instead of once per table.
 *
 * All state lives in profile.js. This file only paints it, asks it to buy or
 * equip a deck, and claims the local daily table bonus.
 */
(function () {
    'use strict';

    const $ = (selector, root) => (root || document).querySelector(selector);
    const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));
    const DAILY_FALLBACK = 25;
    const RANKS = [
        { at: 0, name: 'Newcomer' },
        { at: 3, name: 'Regular' },
        { at: 8, name: 'Card sharp' },
        { at: 15, name: 'House champion' }
    ];

    const REWARD_CACHE = new Map();
    const REWARD_CACHE_LIMIT = 8;

    let openKind = null;
    let lastFocus = null;
    let pendingBuy = null;
    let currentGame = null;
    let underlay = null;

    const profile = () => (window.TableProfile ? TableProfile.get() : null);
    const dailyAmount = () => (window.TableProfile && TableProfile.DAILY_CLAIM) || DAILY_FALLBACK;

    function initial(name) {
        const text = String(name || 'You').trim();
        return text ? text.charAt(0).toUpperCase() : 'Y';
    }

    function rankFor(wins) {
        let index = 0;
        RANKS.forEach((rank, i) => { if (wins >= rank.at) index = i; });
        const current = RANKS[index];
        const next = RANKS[index + 1] || null;
        const span = next ? next.at - current.at : 1;
        const done = next ? Math.max(0, Math.min(span, wins - current.at)) : 1;
        return {
            index,
            level: index + 1,
            name: current.name,
            next,
            progress: Math.round((done / span) * 100),
            toNext: next ? Math.max(0, next.at - wins) : 0
        };
    }

    function miniDeck() {
        return '<span class="club-mini back" aria-hidden="true"></span>'
            + '<span class="club-mini face" aria-hidden="true"><b>A</b><span>\u2660</span></span>';
    }

    function deckPreview(id) {
        return `<span class="club-deck-preview" data-deck-preview="${id}" aria-hidden="true">${miniDeck()}</span>`;
    }

    function setText(root, selector, value) {
        const el = $(selector, root);
        if (el) el.textContent = String(value);
    }

    function claimedToday(p) {
        try {
            return !!(p && p.lastClaimDay && TableProfile.dayKey(Date.now()) === p.lastClaimDay);
        } catch (e) {
            return false;
        }
    }

    function paintDaily(root, p) {
        const button = $('[data-club-daily]', root);
        if (!button) return;
        const claimed = claimedToday(p);
        button.disabled = claimed;
        button.textContent = claimed ? 'Claimed today' : `Claim ${dailyAmount()}`;
        button.setAttribute('aria-label', claimed
            ? 'Daily table bonus already claimed today'
            : `Claim the daily table bonus, ${dailyAmount()} coins`);
    }

    // --------------------------------------------------------------- rewards
    function nextMatchId(game) {
        const slug = String(game || 'table').toLowerCase().replace(/[^a-z0-9-]/g, '') || 'table';
        return `${slug}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    }

    /*
     * Record one finished match and paint its coin line. The match id is the
     * wallet's dedupe key, so a result sheet that renders twice shows the same
     * reward instead of paying again. Returns null for a loss or no profile.
     */
    function settleMatch(options) {
        const opts = options || {};
        const id = String(opts.id || '');
        if (!id) return null;
        if (!REWARD_CACHE.has(id)) {
            const result = window.TableProfile && TableProfile.recordTableMatch
                ? TableProfile.recordTableMatch({
                    id,
                    game: opts.game,
                    result: opts.result === 'win' ? 'win' : 'loss',
                    playedAt: Date.now()
                })
                : null;
            REWARD_CACHE.set(id, (result && result.reward) || null);
            if (REWARD_CACHE.size > REWARD_CACHE_LIMIT) {
                REWARD_CACHE.delete(REWARD_CACHE.keys().next().value);
            }
        }
        const reward = REWARD_CACHE.get(id);
        const target = opts.target;
        if (!target) return reward;
        if (!reward) {
            target.hidden = true;
            target.textContent = '';
            return null;
        }
        const notes = [`${opts.label || 'Table'} win ${reward.base}`];
        if (reward.dailyBonus) notes.push(`first win today +${reward.dailyBonus}`);
        if (reward.streakBonus) notes.push(`streak +${reward.streakBonus}`);
        target.hidden = false;
        target.innerHTML = `<b>+${reward.total} coins</b><span>${notes.join(' · ')} · ${reward.balance} total</span>`;
        return reward;
    }

    // ------------------------------------------------------------------ home
    function renderHome() {
        const p = profile();
        $$('[data-club-home]').forEach((root) => {
            if (!p) return;
            const rank = rankFor(p.wins);
            setText(root, '[data-home-name]', p.name);
            setText(root, '[data-home-rank]', `Level ${rank.level}, ${rank.name}`);
            setText(root, '[data-home-wins]', p.wins);
            setText(root, '[data-home-matches]', p.matches);
            setText(root, '[data-home-streak]', p.streak);
            setText(root, '[data-home-next]', rank.next
                ? `${rank.toNext} more ${rank.toNext === 1 ? 'win' : 'wins'} to ${rank.next.name}`
                : 'Top rank reached');
            setText(root, '[data-home-progress]', `${rank.progress}%`);
            setText(root, '[data-home-deck]', TableProfile.deckById(p.equipped).name);
            const avatar = $('[data-home-avatar]', root);
            if (avatar) {
                avatar.textContent = initial(p.name);
                avatar.setAttribute('aria-label', `${p.name}, level ${rank.level}, ${rank.name}`);
            }
            const bar = $('[data-home-bar]', root);
            if (bar) {
                bar.setAttribute('aria-valuenow', String(rank.progress));
                const fill = $('i', bar);
                if (fill) fill.style.width = `${rank.progress}%`;
            }
            const preview = $('[data-home-deck-preview]', root);
            if (preview) {
                preview.dataset.deckPreview = p.equipped;
                preview.innerHTML = miniDeck();
            }
            paintDaily(root, p);
        });
    }

    // ----------------------------------------------------------------- sheet
    function inject() {
        if ($('#club-layer')) return;
        const layer = document.createElement('div');
        layer.className = 'club-layer';
        layer.id = 'club-layer';
        layer.hidden = true;
        layer.innerHTML = `
<div class="club-veil" data-club-close></div>
<section class="club-sheet club-profile-sheet" id="club-profile" role="dialog" aria-modal="true" aria-labelledby="club-profile-title" hidden>
    <header class="club-head">
        <h2 id="club-profile-title">Your club</h2>
        <button class="club-close" type="button" data-club-close aria-label="Close your club">&times;</button>
    </header>
    <div class="club-hero">
        <span class="club-avatar" id="club-profile-avatar" aria-hidden="true">Y</span>
        <div class="club-ident">
            <b id="club-profile-name">You</b>
            <span id="club-profile-rank">Level 1, Newcomer</span>
        </div>
        <button class="club-link club-name-edit" id="club-name-edit" type="button">Change</button>
        <span class="club-coin-pill">
            <span class="club-coin-dot" aria-hidden="true"></span>
            <b data-club-coins>0</b>
            <span>coins</span>
        </span>
    </div>
    <form class="club-name-form" id="club-name-form" hidden>
        <label for="club-name-input">Display name</label>
        <div class="club-name-row">
            <input id="club-name-input" name="display-name" type="text" maxlength="16" autocomplete="nickname" spellcheck="false">
            <button class="club-claim" type="submit">Save</button>
            <button class="club-link" id="club-name-cancel" type="button">Cancel</button>
        </div>
    </form>
    <dl class="club-stats" aria-label="All-time record on this device">
        <div><dt>Matches</dt><dd data-club-stat="matches">0</dd></div>
        <div><dt>Wins</dt><dd data-club-stat="wins">0</dd></div>
        <div><dt>Win rate</dt><dd data-club-stat="winRate">0%</dd></div>
        <div><dt>Streak</dt><dd data-club-stat="streak">0</dd></div>
    </dl>
    <div class="club-deck-row">
        <span id="club-profile-preview" aria-hidden="true"></span>
        <div class="club-deck-copy">
            <span>Equipped deck</span>
            <b id="club-profile-deck">Classic Ivory</b>
        </div>
        <button class="club-link" type="button" data-club-open="store">Choose a deck</button>
    </div>
    <div class="club-daily-row">
        <div>
            <span>Daily table bonus</span>
            <b>${dailyAmount()} coins, once a day</b>
        </div>
        <button class="club-claim" type="button" data-club-daily>Claim ${dailyAmount()}</button>
    </div>
    <p class="club-daily-note" id="club-daily-note" role="status" aria-live="polite"></p>
    <div class="club-voice-row" id="club-voice-row">
        <div>
            <span>Anne's voice</span>
            <b>Spoken lines at the table</b>
        </div>
        <button class="club-claim" id="club-voice-toggle" type="button" aria-pressed="false">Off</button>
    </div>
    <section class="club-matches" id="club-matches" aria-labelledby="club-matches-title">
        <h3 id="club-matches-title">Recent matches</h3>
        <div id="club-matches-list"></div>
    </section>
    <p class="club-note">Coins come from playing. They buy card decks and never change a rule.</p>
</section>
<section class="club-sheet club-store-sheet" id="club-store" role="dialog" aria-modal="true" aria-labelledby="club-store-title" hidden>
    <header class="club-head">
        <h2 id="club-store-title">Deck store</h2>
        <button class="club-close" type="button" data-club-close aria-label="Close the deck store">&times;</button>
    </header>
    <div class="club-store-top">
        <p>A deck changes the felt, rail and card back. Ranks and rules stay the same.</p>
        <span class="club-coin-pill">
            <span class="club-coin-dot" aria-hidden="true"></span>
            <b id="club-store-balance">0</b>
            <span>coins</span>
        </span>
    </div>
    <div class="club-store-grid" id="club-store-grid"></div>
    <p class="club-status" id="club-status" role="status" aria-live="polite"></p>
</section>`;
        document.body.appendChild(layer);
    }

    function applyProfile() {
        const p = profile();
        if (!p) return;
        const rank = rankFor(p.wins);
        const layer = $('#club-layer');
        setText(layer, '#club-profile-name', p.name);
        setText(layer, '#club-profile-rank', `Level ${rank.level}, ${rank.name}`);
        setText(layer, '#club-profile-deck', TableProfile.deckById(p.equipped).name);
        const avatar = $('#club-profile-avatar');
        if (avatar) {
            avatar.textContent = initial(p.name);
            avatar.setAttribute('aria-label', `${p.name}, level ${rank.level}, ${rank.name}`);
        }
        const preview = $('#club-profile-preview');
        if (preview) {
            preview.className = 'club-deck-preview';
            preview.dataset.deckPreview = p.equipped;
            preview.innerHTML = miniDeck();
        }
        $$('[data-club-stat]', layer).forEach((el) => {
            const key = el.dataset.clubStat;
            el.textContent = key === 'winRate' ? `${p.winRate}%` : String(p[key] || 0);
        });
        $$('[data-club-coins]', layer).forEach((el) => { el.textContent = String(p.balance); });
        const note = $('#club-daily-note');
        if (note) note.textContent = claimedToday(p) ? 'Bonus claimed today.' : '';
        paintDaily(layer, p);
        paintVoice();
        renderMatches();
    }

    function paintVoice() {
        const row = $('#club-voice-row');
        const button = $('#club-voice-toggle');
        if (!row || !button) return;
        if (!window.TableSettings) {
            row.hidden = true;
            return;
        }
        row.hidden = false;
        const prefs = window.TableSettings.get();
        const on = prefs.voice !== false && prefs.sound !== false;
        button.textContent = on ? 'On' : 'Off';
        button.setAttribute('aria-pressed', String(on));
        button.setAttribute('aria-label', on ? 'Turn Anne\'s voice off' : 'Turn Anne\'s voice on');
    }

    function renderMatches() {
        const section = $('#club-matches');
        if (!section) return;
        const perGame = currentGame === 'gin' || currentGame === 'kaali';
        if (currentGame && !perGame) {
            section.hidden = true;
            return;
        }
        if (!window.TableHistory) {
            section.hidden = true;
            return;
        }
        section.hidden = false;
        const title = section.querySelector('h3');
        if (title) title.textContent = perGame ? `Recent ${TableHistory.gameName(currentGame)} matches` : 'Recent matches';
        TableHistory.render($('#club-matches-list'), perGame ? currentGame : undefined);
    }

    function showNameForm() {
        const form = $('#club-name-form');
        const input = $('#club-name-input');
        const p = profile();
        if (!form || !input || !p) return;
        form.hidden = false;
        input.value = p.name;
        input.focus();
        input.select();
    }

    function hideNameForm() {
        const form = $('#club-name-form');
        if (form) form.hidden = true;
    }

    function toggleVoice() {
        if (!window.TableSettings) return;
        const prefs = window.TableSettings.get();
        const next = prefs.voice === false;
        window.TableSettings.update({ voice: next });
        paintVoice();
        if (next && window.AnneVoice) window.AnneVoice.greet();
    }

    function setStatus(text, tone) {
        const status = $('#club-status');
        if (!status) return;
        status.textContent = text || '';
        status.className = `club-status${tone ? ' is-' + tone : ''}`;
    }

    function deckCard(deck, p) {
        const owned = p.owned.includes(deck.id);
        const equipped = p.equipped === deck.id;
        const card = document.createElement('article');
        card.className = `club-deck-card${equipped ? ' is-equipped' : ''}${owned ? ' is-owned' : ''}`;
        card.dataset.deckId = deck.id;
        card.innerHTML = `
${deckPreview(deck.id)}
<div class="club-store-copy">
    <h3>${deck.name}</h3>
    <p>${deck.blurb}</p>
</div>
<div class="club-store-buy">
    <span>${owned ? 'Owned' : deck.price === 0 ? 'Free' : `${deck.price} coins`}</span>
    <button class="club-deck-action" type="button"></button>
</div>`;
        const button = $('button', card);
        if (equipped) {
            button.disabled = true;
            button.textContent = 'Equipped';
            button.setAttribute('aria-label', `${deck.name}, equipped`);
        } else if (owned) {
            button.dataset.action = 'equip';
            button.textContent = 'Equip';
            button.setAttribute('aria-label', `Equip ${deck.name}`);
        } else {
            button.dataset.action = 'buy';
            button.textContent = `Buy`;
            button.setAttribute('aria-label', `Buy ${deck.name} for ${deck.price} coins`);
            button.dataset.price = String(deck.price);
        }
        return card;
    }

    function renderStore() {
        const p = profile();
        if (!p) return;
        const grid = $('#club-store-grid');
        const balance = $('#club-store-balance');
        if (balance) balance.textContent = String(p.balance);
        if (!grid) return;
        grid.replaceChildren(...TableProfile.DECKS.map((deck) => deckCard(deck, p)));
    }

    function renderAll() {
        const p = profile();
        if (!p) return;
        $$('[data-club-coins]').forEach((el) => { el.textContent = String(p.balance); });
        renderHome();
        if (openKind === 'profile') applyProfile();
        if (openKind === 'store') renderStore();
    }

    // ------------------------------------------------------------------ open
    function setOpen(kind, origin) {
        inject();
        const layer = $('#club-layer');
        const profileSheet = $('#club-profile');
        const storeSheet = $('#club-store');
        if (!layer || !profileSheet || !storeSheet) return;
        if (layer.hidden) {
            lastFocus = origin || document.activeElement;
            // 7-8 opens the club from its Settings sheet. Put that dialog away
            // so two modal focus scopes are never live at once; restore it on close.
            const settings = document.getElementById('settings-modal');
            if (settings && getComputedStyle(settings).display !== 'none') {
                underlay = settings;
                settings.style.display = 'none';
            }
        }
        openKind = kind === 'store' ? 'store' : 'profile';
        hideNameForm();
        profileSheet.hidden = openKind !== 'profile';
        storeSheet.hidden = openKind !== 'store';
        layer.hidden = false;
        document.documentElement.classList.add('club-open');
        if (openKind === 'profile') applyProfile();
        else {
            clearConfirm();
            setStatus('', '');
            renderStore();
        }
        const target = openKind === 'store' ? $('#club-store .club-close') : $('#club-profile .club-close');
        if (target) setTimeout(() => target.focus({ preventScroll: true }), 30);
        document.dispatchEvent(new CustomEvent('club:open', { detail: { kind: openKind } }));
    }

    function close() {
        const layer = $('#club-layer');
        if (!layer || layer.hidden) return;
        layer.hidden = true;
        openKind = null;
        if (underlay) {
            underlay.style.display = 'flex';
            underlay = null;
        }
        clearConfirm();
        document.documentElement.classList.remove('club-open');
        const origin = lastFocus;
        lastFocus = null;
        if (origin && origin.focus && origin.isConnected && origin.getClientRects().length) {
            setTimeout(() => origin.focus({ preventScroll: true }), 20);
        }
        document.dispatchEvent(new CustomEvent('club:close'));
    }

    function claim() {
        if (!window.TableProfile) return;
        const result = TableProfile.claimDaily(Date.now());
        renderAll();
        if (result.ok) {
            if (window.GameAudio) {
                try { GameAudio.play('coinLand'); } catch (e) { /* optional */ }
            }
            if (openKind === 'profile') {
                const note = $('#club-daily-note');
                if (note) note.textContent = `${result.amount} coins added. Come back tomorrow.`;
            }
        }
    }

    // Only one deck card can wait for its confirming tap.
    function clearConfirm() {
        pendingBuy = null;
        $$('.club-deck-card.is-confirming').forEach((card) => {
            card.classList.remove('is-confirming');
            const button = $('.club-deck-action', card);
            if (button && button.dataset.action === 'buy') button.textContent = 'Buy';
        });
    }

    function handleStore(button) {
        const card = button.closest('.club-deck-card');
        if (!card || !window.TableProfile) return;
        const deck = TableProfile.deckById(card.dataset.deckId);
        const p = profile();
        if (!p) return;

        if (button.dataset.action === 'equip') {
            const result = TableProfile.equipDeck(deck.id);
            if (result.ok) {
                setStatus(`${deck.name} equipped.`, 'good');
                renderStore();
            }
            return;
        }

        if (p.balance < deck.price) {
            clearConfirm();
            card.classList.add('is-short');
            setStatus(`You need ${deck.price - p.balance} more coins for ${deck.name}.`, 'warn');
            setTimeout(() => card.classList.remove('is-short'), 420);
            return;
        }

        if (pendingBuy !== deck.id) {
            clearConfirm();
            pendingBuy = deck.id;
            button.textContent = `Confirm ${deck.price}`;
            card.classList.add('is-confirming');
            setStatus(`Tap again to unlock ${deck.name} for ${deck.price} coins.`, '');
            return;
        }

        const result = TableProfile.buyDeck(deck.id);
        clearConfirm();
        if (!result.ok) {
            renderStore();
            if (result.reason === 'funds') {
                setStatus(`You need ${result.needed} more coins for ${deck.name}.`, 'warn');
            }
            return;
        }
        renderStore();
        setStatus(`${deck.name} unlocked and equipped.`, 'good');
        const fresh = $(`.club-deck-card[data-deck-id="${deck.id}"] .club-deck-action`);
        if (fresh) fresh.focus({ preventScroll: true });
        if (window.GameAudio) {
            try { GameAudio.play('coinLand'); } catch (e) { /* optional */ }
        }
    }

    // ----------------------------------------------------------------- events
    function onClick(event) {
        const target = event.target && event.target.closest ? event.target : null;
        if (!target) return;
        const closeTarget = target.closest('[data-club-close]');
        if (closeTarget) {
            close();
            return;
        }
        if (target.closest('#club-name-edit')) {
            showNameForm();
            return;
        }
        if (target.closest('#club-name-cancel')) {
            hideNameForm();
            return;
        }
        if (target.closest('#club-voice-toggle')) {
            toggleVoice();
            return;
        }
        const openTarget = target.closest('[data-club-open]');
        if (openTarget) {
            event.preventDefault();
            setOpen(openTarget.dataset.clubOpen, openTarget);
            return;
        }
        const daily = target.closest('[data-club-daily]');
        if (daily && !daily.disabled) {
            claim();
            return;
        }
        const deckButton = target.closest('.club-deck-action');
        if (deckButton && !deckButton.disabled) handleStore(deckButton);
    }

    function onKeydown(event) {
        if (!openKind) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
            return;
        }
        if (event.key !== 'Tab') return;
        const sheet = openKind === 'store' ? $('#club-store') : $('#club-profile');
        if (!sheet) return;
        const items = $$('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])', sheet)
            .filter((el) => el.getClientRects().length > 0);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (!sheet.contains(document.activeElement)) {
            event.preventDefault();
            first.focus({ preventScroll: true });
        } else if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus({ preventScroll: true });
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus({ preventScroll: true });
        }
    }

    function init() {
        currentGame = (document.body && document.body.getAttribute('data-table-game')) || null;
        inject();
        renderAll();
        document.addEventListener('click', onClick);
        document.addEventListener('keydown', onKeydown);
        document.addEventListener('tableprofile:change', renderAll);
        document.addEventListener('tablesettings:change', paintVoice);
        document.addEventListener('submit', (event) => {
            if (!event.target || event.target.id !== 'club-name-form') return;
            event.preventDefault();
            if (!window.TableProfile) return;
            const input = $('#club-name-input');
            const name = TableProfile.rename(input ? input.value : '');
            hideNameForm();
            applyProfile();
            const edit = $('#club-name-edit');
            if (edit) {
                edit.focus({ preventScroll: true });
                const status = $('#club-daily-note');
                if (status) status.textContent = `Name saved as ${name}.`;
            }
        });
        window.TableClub = {
            openProfile: (origin) => setOpen('profile', origin),
            openStore: (origin) => setOpen('store', origin),
            close,
            refresh: renderAll,
            setGame: (game) => {
                currentGame = game || null;
                if (openKind === 'profile') renderMatches();
            },
            nextMatchId,
            settleMatch
        };
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
