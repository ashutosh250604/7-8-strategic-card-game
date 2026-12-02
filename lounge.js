/*
 * lounge.js - the profile and deck-store sheets.
 *
 * Presentation and local UI only. All state and coin arithmetic live in
 * profile.js; this file reads it, renders it, and asks it to buy or equip.
 * No network, no rules, no engine changes.
 */
(function () {
    'use strict';

    const $ = (id) => document.getElementById(id);
    let profileReturn = null;
    let storeReturn = null;
    let storeReturnFocus = null;
    let pendingBuy = null;

    const isOpen = (el) => !!el && el.style.display !== 'none';

    function focusSoon(el) {
        if (!el) return;
        setTimeout(() => {
            try { el.focus({ preventScroll: true }); } catch (e) { /* detached */ }
        }, 30);
    }

    function profile() {
        return window.TableProfile ? window.TableProfile.get() : null;
    }

    function previewHTML() {
        const face = (window.GameView && GameView.cardFaceHTML)
            ? GameView.cardFaceHTML('A_spades')
            : '<span class="ace">♠︎</span>';
        return '<span class="deck-mini back" aria-hidden="true"></span>' +
            `<span class="deck-mini face" aria-hidden="true"><span class="card-face card-front black spades">${face}</span></span>`;
    }

    // ---------------------------------------------------------------- profile
    function renderProfile() {
        const p = profile();
        if (!p) return;
        const avatar = $('profile-avatar');
        const name = $('profile-name');
        const coins = $('profile-coins');
        const deckName = $('profile-deck-name');
        const deckPreview = $('profile-deck-preview');
        const stats = $('profile-stats');
        if (!stats) return;

        const initial = (p.name || 'Y').trim().slice(0, 1).toUpperCase();
        if (avatar) avatar.textContent = initial || 'Y';
        if (name) name.textContent = p.name;
        if (coins) coins.textContent = String(p.balance);
        if (deckName) deckName.textContent = TableProfile.deckById(p.equipped).name;
        if (deckPreview) deckPreview.innerHTML = previewHTML();

        const rows = [
            ['Matches', p.matches],
            ['Wins', p.wins],
            ['Losses', p.losses],
            ['Win rate', `${p.winRate}%`],
            ['Current streak', p.streak],
            ['Best streak', p.bestStreak],
            ['Trump calls', p.trumps],
            ['Coins earned', p.coinsEarned]
        ];
        const list = document.createElement('dl');
        list.className = 'profile-stats';
        list.setAttribute('aria-label', 'All-time statistics on this device');
        rows.forEach(([label, value]) => {
            const cell = document.createElement('div');
            cell.className = 'profile-stat';
            const term = document.createElement('dt');
            term.textContent = label;
            const detail = document.createElement('dd');
            detail.textContent = String(value);
            cell.append(term, detail);
            list.appendChild(cell);
        });
        stats.replaceChildren(list);
    }

    function hideNameForm() {
        const form = $('profile-name-form');
        if (form) form.hidden = true;
    }

    function showNameForm() {
        const form = $('profile-name-form');
        const input = $('profile-name-input');
        const p = profile();
        if (!form || !input || !p) return;
        form.hidden = false;
        input.value = p.name;
        input.focus();
        input.select();
    }

    function openProfile(origin) {
        const modal = $('profile-modal');
        if (!modal || !window.TableProfile) return;
        profileReturn = origin || document.activeElement;
        const settings = $('settings-modal');
        if (isOpen(settings)) settings.style.display = 'none';
        hideNameForm();
        renderProfile();
        modal.style.display = 'flex';
        focusSoon($('close-profile'));
    }

    function closeProfile() {
        const modal = $('profile-modal');
        if (!modal) return;
        modal.style.display = 'none';
        hideNameForm();
        const origin = profileReturn;
        profileReturn = null;
        if (origin && origin.closest && origin.closest('#settings-modal') && $('settings-modal')) {
            $('settings-modal').style.display = 'flex';
            focusSoon(origin);
        } else if (origin && origin.isConnected) {
            focusSoon(origin);
        }
    }

    // ------------------------------------------------------------------ store
    function setStatus(text, kind) {
        const status = $('store-status');
        if (!status) return;
        status.textContent = text || '';
        status.className = `store-status${kind ? ' is-' + kind : ''}`;
    }

    function focusDeck(id) {
        const card = document.querySelector(`.store-card[data-deck-id="${id}"]`);
        const button = card && card.querySelector('button[data-action]');
        if (button) focusSoon(button);
    }

    function deckCard(deck, p) {
        const owned = p.owned.includes(deck.id);
        const equipped = p.equipped === deck.id;
        const card = document.createElement('article');
        card.className = `store-card${equipped ? ' is-equipped' : ''}`;
        card.dataset.deckId = deck.id;

        const preview = document.createElement('div');
        preview.className = 'store-preview';
        preview.setAttribute('aria-hidden', 'true');
        preview.innerHTML = previewHTML();

        const copy = document.createElement('div');
        copy.className = 'store-copy';
        const heading = document.createElement('h4');
        heading.textContent = deck.name;
        const blurb = document.createElement('p');
        blurb.textContent = deck.blurb;
        copy.append(heading, blurb);

        const foot = document.createElement('div');
        foot.className = 'store-foot';
        const price = document.createElement('span');
        price.className = 'store-price';
        price.textContent = owned ? 'Owned' : deck.price === 0 ? 'Free' : `${deck.price} coins`;
        const action = document.createElement('button');
        action.type = 'button';
        action.className = 'store-action';
        if (equipped) {
            action.disabled = true;
            action.textContent = 'Equipped';
            action.setAttribute('aria-label', `${deck.name}, equipped`);
        } else if (owned) {
            action.dataset.action = 'equip';
            action.className += ' primary';
            action.textContent = 'Equip';
            action.setAttribute('aria-label', `Equip ${deck.name}`);
        } else {
            action.dataset.action = 'buy';
            action.textContent = `Buy ${deck.price}`;
            action.setAttribute('aria-label', `Buy ${deck.name} for ${deck.price} coins`);
        }
        foot.append(price, action);
        card.append(preview, copy, foot);
        return card;
    }

    function renderStore() {
        const p = profile();
        if (!p) return;
        const grid = $('store-grid');
        const balance = $('store-balance');
        if (balance) balance.textContent = String(p.balance);
        if (!grid) return;
        grid.replaceChildren(...TableProfile.DECKS.map((deck) => deckCard(deck, p)));
    }

    function openStore(origin) {
        const modal = $('store-modal');
        if (!modal || !window.TableProfile) return;
        const profileModal = $('profile-modal');
        const settings = $('settings-modal');
        storeReturn = isOpen(profileModal) ? profileModal : isOpen(settings) ? settings : null;
        storeReturnFocus = origin || document.activeElement;
        if (isOpen(profileModal)) profileModal.style.display = 'none';
        if (isOpen(settings)) settings.style.display = 'none';
        pendingBuy = null;
        renderStore();
        setStatus('', '');
        modal.style.display = 'flex';
        focusSoon($('close-store'));
    }

    function closeStore() {
        const modal = $('store-modal');
        if (!modal) return;
        modal.style.display = 'none';
        pendingBuy = null;
        const back = storeReturn;
        const origin = storeReturnFocus;
        storeReturn = null;
        storeReturnFocus = null;
        if (back) back.style.display = 'flex';
        if (origin && origin.isConnected) focusSoon(origin);
    }

    function handleStoreClick(event) {
        const button = event.target.closest && event.target.closest('button[data-action]');
        if (!button || button.disabled) return;
        const card = button.closest('.store-card');
        if (!card) return;
        const deck = TableProfile.deckById(card.dataset.deckId);
        const p = profile();
        if (!p) return;

        if (button.dataset.action === 'equip') {
            const result = TableProfile.equipDeck(deck.id);
            if (result.ok) {
                pendingBuy = null;
                setStatus(`${deck.name} equipped.`, 'good');
                renderStore();
                focusDeck(deck.id);
            }
            return;
        }

        if (p.balance < deck.price) {
            pendingBuy = null;
            card.classList.add('is-short');
            setStatus(`You need ${deck.price - p.balance} more coins for ${deck.name}.`, 'warn');
            setTimeout(() => card.classList.remove('is-short'), 420);
            return;
        }

        if (pendingBuy !== deck.id) {
            pendingBuy = deck.id;
            renderStore();
            const fresh = document.querySelector(`.store-card[data-deck-id="${deck.id}"]`);
            if (fresh) {
                fresh.classList.add('is-confirming');
                const confirm = fresh.querySelector('button[data-action="buy"]');
                if (confirm) confirm.textContent = `Confirm ${deck.price}`;
            }
            setStatus(`Tap again to unlock ${deck.name} for ${deck.price} coins.`, '');
            return;
        }

        const result = TableProfile.buyDeck(deck.id);
        pendingBuy = null;
        if (!result.ok) {
            renderStore();
            if (result.reason === 'funds') {
                setStatus(`You need ${result.needed} more coins for ${deck.name}.`, 'warn');
            }
            return;
        }
        renderStore();
        const fresh = document.querySelector(`.store-card[data-deck-id="${deck.id}"]`);
        if (fresh) fresh.classList.add('is-unlocked');
        setStatus(`${deck.name} unlocked and equipped.`, 'good');
        if (window.GameAudio) GameAudio.play('coinLand');
        if (window.GameHaptics) GameHaptics.vibrate('coin');
        focusDeck(deck.id);
    }

    // ------------------------------------------------------------------- wire
    function init() {
        if (!window.TableProfile) return;
        renderProfile();

        const startProfile = $('start-profile');
        const startStore = $('start-store');
        const settingsProfile = $('settings-profile');
        const settingsStore = $('settings-store');
        const profileStore = $('profile-store');
        const profileHistory = $('profile-history');
        const closeProfileBtn = $('close-profile');
        const closeStoreBtn = $('close-store');
        const profileModal = $('profile-modal');
        const storeModal = $('store-modal');

        if (startProfile) startProfile.onclick = () => openProfile(startProfile);
        if (startStore) startStore.onclick = () => openStore(startStore);
        if (settingsProfile) settingsProfile.onclick = () => openProfile(settingsProfile);
        if (settingsStore) settingsStore.onclick = () => openStore(settingsStore);
        if (profileStore) profileStore.onclick = () => openStore(profileStore);
        if (closeProfileBtn) closeProfileBtn.onclick = closeProfile;
        if (closeStoreBtn) closeStoreBtn.onclick = closeStore;

        if (profileHistory) profileHistory.onclick = () => {
            if (window.TableUI && TableUI.openHistory) TableUI.openHistory(profileHistory);
        };

        const editName = $('profile-edit-name');
        const nameForm = $('profile-name-form');
        const nameInput = $('profile-name-input');
        const nameCancel = $('profile-name-cancel');
        if (editName) editName.onclick = showNameForm;
        if (nameCancel) nameCancel.onclick = () => { hideNameForm(); focusSoon(editName); };
        if (nameForm) nameForm.onsubmit = (event) => {
            event.preventDefault();
            TableProfile.rename(nameInput ? nameInput.value : '');
            hideNameForm();
            renderProfile();
            focusSoon(editName);
        };

        const grid = $('store-grid');
        if (grid) grid.onclick = handleStoreClick;

        if (profileModal) profileModal.addEventListener('click', (event) => {
            if (event.target === profileModal) closeProfile();
        });
        if (storeModal) storeModal.addEventListener('click', (event) => {
            if (event.target === storeModal) closeStore();
        });

        document.addEventListener('tableprofile:change', () => {
            renderProfile();
            if (isOpen(storeModal)) renderStore();
        });

        document.addEventListener('keydown', (event) => {
            if (event.key !== 'Escape') return;
            if (isOpen(storeModal)) { closeStore(); return; }
            if (isOpen(profileModal)) closeProfile();
        });

        window.TableLounge = {
            openProfile,
            closeProfile,
            openStore,
            closeStore,
            renderProfile,
            renderStore
        };
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
