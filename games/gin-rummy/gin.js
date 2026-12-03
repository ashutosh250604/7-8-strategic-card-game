/* =====================================================================
   GIN RUMMY - table controller
   The engine owns melds and scoring. This file owns the two seats, the
   stock/discard piles, the draw/discard choice, AI pacing and the result.
   ===================================================================== */
(function () {
    'use strict';

    const G = window.GinEngine;
    if (!G) return;

    const $ = (id) => document.getElementById(id);
    const profile = window.TableProfile ? window.TableProfile.get() : { name: 'You' };
    let playerName = (profile && profile.name) || 'You';
    const AI_NAME = 'Anne';
    const AI_DELAY = 520;
    const SETTLE_DELAY = 420;

    let game = G.createGame({ names: [playerName, AI_NAME] });
    let selected = null;
    let busy = false;
    let paused = false;
    let aiTimer = null;
    let stepToken = 0;
    let toastTimer = null;
    let soundOn = window.TableSettings ? window.TableSettings.get().sound !== false : true;
    let lastFocused = null;
    let matchId = null;
    let riffleBusy = false;
    let resultAnnounced = null;

    // ------------------------------------------------------------------ audio
    function sfx(name) {
        if (!soundOn || !window.GameAudio) return;
        try { window.GameAudio.play(name); } catch (e) { /* optional */ }
    }
    function haptic(name) {
        if (!window.GameHaptics) return;
        try { window.GameHaptics.vibrate(name); } catch (e) { /* optional */ }
    }
    function unlockAudio() {
        if (!window.GameAudio) return;
        try { window.GameAudio.unlock(); } catch (e) { /* no context */ }
    }

    // ------------------------------------------------------------------- text
    function nameOf(index) { return game.names[index] || (index === 0 ? playerName : AI_NAME); }
    function initialOf(name) { return (name || '?').trim().charAt(0).toUpperCase() || '?'; }
    function points(value) { return `${value} ${value === 1 ? 'point' : 'points'}`; }
    function glyph(card) { return G.SUIT_GLYPH[G.suitOf(card)]; }
    function shortCard(card) { return `${G.rankOf(card)}${glyph(card)}`; }
    function isRed(card) { return G.suitOf(card) === 'H' || G.suitOf(card) === 'D'; }

    function toast(message) {
        const el = $('g-toast');
        if (!el) return;
        el.textContent = message;
        el.classList.add('is-visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2400);
    }

    // ------------------------------------------------------------------ cards
    function faceMarkup(card) {
        const red = isRed(card);
        const rank = G.rankOf(card);
        const suit = G.suitOf(card);
        const inner = window.TableCards
            ? TableCards.faceHTML(rank, suit)
            : `<span class="g-corner tl"><b>${rank}</b><i>${glyph(card)}</i></span>`
                + `<span class="g-card-center"><b>${rank}</b><i>${glyph(card)}</i></span>`
                + `<span class="g-corner br"><b>${rank}</b><i>${glyph(card)}</i></span>`;
        return `<span class="g-face tc-face${red ? ' is-red' : ''}">${inner}</span>`;
    }

    function handCardMarkup(card, index, active, selectedCard) {
        const classes = ['g-card'];
        if (selectedCard) classes.push('is-selected');
        if (active) classes.push('is-inspectable');
        return `<button type="button" class="${classes.join(' ')}" data-card="${card}"`
            + ` style="--i:${index}" aria-label="${G.cardLabel(card)}${selectedCard ? ', selected' : ''}"`
            + ` aria-pressed="${selectedCard}" aria-disabled="${!active}">`
            + faceMarkup(card)
            + '</button>';
    }

    function miniBack(index) {
        return `<i class="g-back-mini" style="--i:${index}" aria-hidden="true"></i>`;
    }

    function miniCard(card) {
        return `<span class="g-mini-card${isRed(card) ? ' is-red' : ''}">${G.rankOf(card)}<i>${glyph(card)}</i></span>`;
    }

    // ------------------------------------------------------------------ render
    function render() {
        $('g-start').hidden = game.phase !== 'idle';
        $('g-round-label').textContent = game.phase === 'idle' ? 'Ready' : `Hand ${game.round}`;
        $('g-score-label').textContent = `${game.scores[0]} – ${game.scores[1]}`;
        renderSeats();
        renderHand();
        renderPiles();
        renderActions();
        renderStatus();
        persistMatch();
    }

    function renderSeats() {
        $('g-player-name').textContent = playerName;
        $('g-player-score').textContent = points(game.scores[0]);
        const youAvatar = document.querySelector('.g-you-avatar');
        if (youAvatar) youAvatar.textContent = initialOf(playerName);
        $('g-player-turn').hidden = !(game.phase === 'draw' || game.phase === 'discard') || game.turn !== 0;

        const seat = document.querySelector('.g-seat[data-seat="1"]');
        if (seat) {
            const cards = game.hands[1] ? game.hands[1].length : 0;
            seat.querySelector('[data-name]').textContent = nameOf(1);
            seat.querySelector('[data-meta]').textContent = points(game.scores[1]);
            const avatar = seat.querySelector('[data-avatar]');
            if (avatar && !avatar.hasAttribute('data-anne-avatar')) avatar.textContent = initialOf(nameOf(1));
            seat.querySelector('[data-count]').textContent = String(cards);
            seat.querySelector('[data-backs]').innerHTML = Array.from({ length: Math.min(5, cards) }, (_, index) => miniBack(index)).join('');
            seat.classList.toggle('is-turn', (game.phase === 'draw' || game.phase === 'discard') && game.turn === 1);
            seat.setAttribute('aria-label', `${nameOf(1)}, ${points(game.scores[1])}, ${cards} cards`);
        }

        const hand = game.hands[0] || [];
        const chip = $('g-player-deadwood');
        if (!hand.length) {
            chip.textContent = 'First to 100';
        } else if (game.phase === 'discard' && game.turn === 0 && selected) {
            const preview = G.bestMeld(hand.filter((card) => card !== selected));
            chip.textContent = `${preview.deadwoodValue} deadwood`;
            chip.classList.toggle('is-broken', preview.deadwoodValue <= G.KNOCK_LIMIT);
        } else {
            const current = G.bestMeld(hand);
            chip.textContent = `${hand.length} cards · ${current.deadwoodValue} deadwood`;
            chip.classList.remove('is-broken');
        }
    }

    function renderHand() {
        const handEl = $('g-hand');
        const active = document.activeElement;
        const hadFocus = handEl.contains(active);
        const focused = hadFocus && active && active.dataset ? active.dataset.card : null;
        const hand = G.sortCards(game.hands[0] || []);
        const inspectable = game.phase === 'discard' && game.turn === 0 && !busy && !paused;
        handEl.innerHTML = hand.map((card, index) => handCardMarkup(card, index, inspectable, selected === card)).join('');
        if (hadFocus && focused) {
            const next = handEl.querySelector(`[data-card="${focused}"]`);
            if (next) next.focus({ preventScroll: true });
        }
    }

    function renderPiles() {
        const stock = game.stock.length;
        const top = game.discard[game.discard.length - 1] || null;
        $('g-stock-count').textContent = String(stock);
        $('g-discard-count').textContent = String(game.discard.length);
        const slot = $('g-discard-slot');
        slot.innerHTML = top
            ? `<span class="g-card" style="--i:0">${faceMarkup(top)}</span>`
            : '';
        slot.classList.toggle('is-empty', !top);
        const canDraw = game.phase === 'draw' && game.turn === 0 && !busy && !paused;
        $('g-stock-pile').classList.toggle('is-actionable', canDraw && stock > 0);
        $('g-discard-pile').classList.toggle('is-actionable', canDraw && !!top);
        $('g-stock-pile').setAttribute('aria-disabled', String(!(canDraw && stock > 0)));
        $('g-discard-pile').setAttribute('aria-disabled', String(!(canDraw && top)));
        if (top) {
            $('g-discard-pile').setAttribute('aria-label', `Take ${G.cardLabel(top)}`);
        } else {
            $('g-discard-pile').setAttribute('aria-label', 'The discard pile is empty');
        }
        $('g-stock-pile').setAttribute('aria-label', `Draw from the stock, ${stock} cards`);
    }

    function renderActions() {
        const humanDraw = game.phase === 'draw' && game.turn === 0 && !busy && !paused;
        const humanDiscard = game.phase === 'discard' && game.turn === 0 && !busy && !paused;
        $('g-draw-actions').hidden = !humanDraw;
        $('g-discard-actions').hidden = !humanDiscard;

        const top = game.discard[game.discard.length - 1];
        $('g-take').textContent = top ? `Take ${shortCard(top)}` : 'Take the discard';
        $('g-take').disabled = !top;
        $('g-draw-stock').disabled = game.stock.length === 0;

        const hasSelection = !!selected;
        const preview = hasSelection && game.hands[0].length === 11
            ? G.bestMeld(game.hands[0].filter((card) => card !== selected))
            : null;
        $('g-discard').disabled = !hasSelection;
        $('g-discard').textContent = hasSelection ? `Discard ${shortCard(selected)}` : 'Discard';
        $('g-knock').disabled = !preview || preview.deadwoodValue > G.KNOCK_LIMIT;
        $('g-knock').classList.toggle('is-gin', !!preview && preview.deadwoodValue === 0);
        if (preview && preview.deadwoodValue <= G.KNOCK_LIMIT) {
            $('g-knock').textContent = preview.deadwoodValue === 0 ? 'Gin' : `Knock ${preview.deadwoodValue}`;
        } else {
            $('g-knock').textContent = 'Knock';
        }

        let hint = '';
        if (game.phase === 'idle') hint = 'Deal the cards to begin.';
        else if (game.phase === 'draw' && game.turn === 0) hint = top ? `Take ${shortCard(top)} or draw from the stock.` : 'Draw from the stock.';
        else if (game.phase === 'discard' && game.turn === 0) {
            if (!selected) hint = 'Select one card to discard.';
            else if (preview && preview.deadwoodValue <= G.KNOCK_LIMIT) hint = `${preview.deadwoodValue} deadwood — you can knock.`;
            else if (preview) hint = `${preview.deadwoodValue} deadwood — too high to knock. Discard and play on.`;
            else hint = 'Choose a card to discard.';
        } else if (game.phase === 'draw' && game.turn === 1) hint = 'Anne is choosing her draw.';
        else if (game.phase === 'discard' && game.turn === 1) hint = 'Anne has drawn and is choosing a discard.';
        else hint = 'The hand is complete.';
        $('g-hint').textContent = hint;
    }

    function renderStatus() {
        const status = $('g-status');
        const top = game.discard[game.discard.length - 1];
        let text = '';
        let yours = false;
        if (game.phase === 'idle') {
            text = 'Deal the cards to begin.';
        } else if (game.phase === 'draw') {
            if (game.turn === 0) {
                yours = true;
                text = top ? `Your draw. Take ${shortCard(top)} or draw from the stock.` : 'Your draw. The stock is empty.';
            } else {
                text = 'Anne is deciding whether to take the discard.';
            }
        } else if (game.phase === 'discard') {
            if (game.turn === 0) {
                yours = true;
                if (!selected) text = 'Your discard. Select a card from your hand.';
                else {
                    const preview = G.bestMeld(game.hands[0].filter((card) => card !== selected));
                    text = preview.deadwoodValue <= G.KNOCK_LIMIT
                        ? `Discard ${shortCard(selected)} and knock, or discard and play on.`
                        : `Discard ${shortCard(selected)} and play on.`;
                }
            } else {
                text = 'Anne is choosing a discard.';
            }
        } else {
            text = 'The hand is complete.';
        }
        status.textContent = text;
        status.classList.toggle('is-yours', yours);

        const phaseChip = $('g-phase-chip');
        if (game.phase === 'idle') phaseChip.textContent = 'Ready';
        else if (game.phase === 'draw') phaseChip.textContent = game.turn === 0 ? 'Your draw' : "Anne's draw";
        else if (game.phase === 'discard') phaseChip.textContent = game.turn === 0 ? 'Your discard' : "Anne's discard";
        else if (game.phase === 'match-over') phaseChip.textContent = 'Match over';
        else phaseChip.textContent = 'Hand over';
    }

    // ----------------------------------------------------------------- session
    function persistMatch() {
        if (!window.TableSession) return;
        TableSession.save('gin', snapshotMatch());
    }

    function snapshotMatch() {
        if (game.phase === 'idle' || game.phase === 'match-over') return null;
        return {
            names: game.names.slice(),
            scores: game.scores.slice(),
            round: game.round,
            target: game.target,
            phase: game.phase,
            hands: game.hands.map((hand) => hand.slice()),
            stock: game.stock.slice(),
            discard: game.discard.slice(),
            turn: game.turn,
            dealer: game.dealer,
            starter: game.starter,
            roundResult: game.roundResult,
            matchWinner: game.matchWinner,
            matchId
        };
    }

    function readResultCards(list, pool, used, max) {
        if (!Array.isArray(list) || list.length > max) return null;
        const out = [];
        for (const card of list) {
            if (typeof card !== 'string' || !pool.has(card) || used.has(card)) return null;
            used.add(card);
            out.push(card);
        }
        return out;
    }

    // The result sheet indexes points, melds and deadwood arrays directly. A
    // saved result is accepted only when every one of those is complete and
    // made of real cards, so a corrupt checkpoint can never reach the sheet.
    function parseRoundResult(raw, pool) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        if (typeof raw.draw !== 'boolean' || typeof raw.gin !== 'boolean' || typeof raw.undercut !== 'boolean') return null;
        if (raw.gin && raw.undercut) return null;
        if (!Array.isArray(raw.points) || raw.points.length !== 2) return null;
        if (!raw.points.every((point) => Number.isInteger(point) && point >= 0 && point <= 200)) return null;

        const result = {
            draw: raw.draw,
            reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 20) : '',
            knocker: null,
            gin: raw.gin,
            undercut: raw.undercut,
            points: raw.points.slice(),
            knockerDeadwood: 0,
            opponentDeadwood: 0,
            knockerMelds: [],
            knockerDeadwoodCards: [],
            layoffs: [],
            opponentDeadwoodCards: [],
            discarded: null
        };

        if (raw.draw) {
            if (raw.knocker !== null && raw.knocker !== undefined) return null;
            if (raw.gin || raw.undercut) return null;
            if (raw.points.some((point) => point !== 0)) return null;
            return result;
        }

        if (raw.knocker !== 0 && raw.knocker !== 1) return null;
        const deadwood = (value) => Number.isInteger(value) && value >= 0 && value <= 120;
        if (!deadwood(raw.knockerDeadwood) || !deadwood(raw.opponentDeadwood)) return null;
        if (!Array.isArray(raw.knockerMelds) || raw.knockerMelds.length > 4) return null;

        const used = new Set();
        let meldCards = 0;
        for (const meld of raw.knockerMelds) {
            if (!meld || typeof meld !== 'object' || Array.isArray(meld)) return null;
            if (meld.type !== 'run' && meld.type !== 'set') return null;
            const cards = readResultCards(meld.cards, pool, used, 10);
            if (!cards || cards.length < 3) return null;
            meldCards += cards.length;
            result.knockerMelds.push({ cards, type: meld.type });
        }
        const deadwoodCards = readResultCards(raw.knockerDeadwoodCards, pool, used, 10);
        const layoffs = readResultCards(raw.layoffs, pool, used, 10);
        const opponentDeadwoodCards = readResultCards(raw.opponentDeadwoodCards, pool, used, 10);
        if (!deadwoodCards || !layoffs || !opponentDeadwoodCards) return null;
        // Both hands still hold exactly ten cards when the result is shown.
        if (meldCards + deadwoodCards.length !== 10) return null;
        if (layoffs.length + opponentDeadwoodCards.length !== 10) return null;
        if (raw.discarded !== undefined && raw.discarded !== null) {
            if (typeof raw.discarded !== 'string' || !pool.has(raw.discarded) || used.has(raw.discarded)) return null;
            result.discarded = raw.discarded;
        }

        result.knocker = raw.knocker;
        result.knockerDeadwood = raw.knockerDeadwood;
        result.opponentDeadwood = raw.opponentDeadwood;
        result.knockerDeadwoodCards = deadwoodCards;
        result.layoffs = layoffs;
        result.opponentDeadwoodCards = opponentDeadwoodCards;
        return result;
    }

    // localStorage is user-editable, so a checkpoint is checked card by card
    // before it reaches the table. A rejected save is dropped, not repaired.
    function parseSavedGin(raw) {
        if (!raw || typeof raw !== 'object') return null;
        if (!['draw', 'discard', 'round-over'].includes(raw.phase)) return null;
        if (!Array.isArray(raw.hands) || raw.hands.length !== 2) return null;
        if (!Array.isArray(raw.stock) || !Array.isArray(raw.discard)) return null;
        if (!Array.isArray(raw.scores) || raw.scores.length !== 2) return null;
        if (!raw.scores.every((score) => Number.isInteger(score) && score >= 0 && score <= 999)) return null;
        if (Number(raw.target) !== 100) return null;
        const round = Number(raw.round);
        if (!Number.isInteger(round) || round < 1 || round > 99) return null;

        const pool = new Set(G.makeDeck());
        const seen = new Set();
        const readCards = (list, max) => {
            if (!Array.isArray(list) || list.length > max) return null;
            const out = [];
            for (const card of list) {
                if (typeof card !== 'string' || !pool.has(card) || seen.has(card)) return null;
                seen.add(card);
                out.push(card);
            }
            return out;
        };
        const hands = raw.hands.map((hand) => readCards(hand, 11));
        const stock = readCards(raw.stock, 31);
        const discard = readCards(raw.discard, 52);
        if (!hands[0] || !hands[1] || !stock || !discard) return null;
        if (seen.size !== 52) return null;

        let roundResult = null;
        if (raw.phase === 'round-over') {
            if (raw.turn !== null && raw.turn !== undefined) return null;
            if (hands[0].length !== 10 || hands[1].length !== 10) return null;
            roundResult = parseRoundResult(raw.roundResult, pool);
            if (!roundResult) return null;
        } else {
            if (raw.turn !== 0 && raw.turn !== 1) return null;
            if (raw.phase === 'draw' && (hands[0].length !== 10 || hands[1].length !== 10)) return null;
            if (raw.phase === 'discard' && hands[raw.turn].length !== 11) return null;
            if (raw.phase === 'discard' && hands[1 - raw.turn].length !== 10) return null;
            if (raw.roundResult) return null;
        }

        return {
            names: Array.isArray(raw.names) && raw.names.length === 2
                ? raw.names.map((name) => (window.TableProfile ? TableProfile.cleanName(name) : String(name || 'Player').slice(0, 16)))
                : [playerName, AI_NAME],
            scores: raw.scores.slice(),
            round,
            target: 100,
            phase: raw.phase,
            hands,
            stock,
            discard,
            turn: raw.phase === 'round-over' ? null : raw.turn,
            dealer: raw.dealer === 0 || raw.dealer === 1 ? raw.dealer : null,
            starter: raw.starter === 0 || raw.starter === 1 ? raw.starter : null,
            roundResult,
            matchWinner: raw.matchWinner === 0 || raw.matchWinner === 1 ? raw.matchWinner : null,
            rng: Math.random,
            matchId: typeof raw.matchId === 'string' && raw.matchId.length <= 80 ? raw.matchId : null
        };
    }

    function restoreMatch() {
        if (!window.TableSession) return false;
        const saved = TableSession.load('gin', parseSavedGin);
        if (!saved) return false;
        game = saved;
        game.names[0] = playerName;
        matchId = saved.matchId || null;
        selected = null;
        busy = false;
        paused = false;
        stepToken += 1;
        clearTimeout(aiTimer);
        render();
        toast('Saved match restored. Your table is where you left it.');
        if (game.phase === 'round-over') showResult();
        else if (game.turn === 1) scheduleAI(760);
        else focusDraw();
        return true;
    }

    // ------------------------------------------------------------------- turns
    function focusDraw() {
        if (game.phase === 'draw' && game.turn === 0) {
            ($('g-take').disabled ? $('g-draw-stock') : $('g-take')).focus({ preventScroll: true });
        }
    }

    function focusHand() {
        const card = $('g-hand').querySelector('.g-card');
        if (card) card.focus({ preventScroll: true });
    }

    function takeTurnDraw(kind) {
        if (game.phase !== 'draw' || game.turn !== 0 || busy || paused) return;
        const result = kind === 'take' ? G.takeDiscard(game, 0) : G.drawFromStock(game, 0);
        if (!result.ok) {
            toast(result.reason === 'empty' ? 'The discard pile is empty.' : 'The stock is empty.');
            return;
        }
        selected = null;
        sfx(kind === 'take' ? 'flip' : 'deal');
        haptic('select');
        if (result.roundOver) {
            render();
            showResult();
            return;
        }
        render();
        focusHand();
    }

    function humanDiscard(withKnock) {
        if (game.phase !== 'discard' || game.turn !== 0 || busy || paused || !selected) return;
        const result = G.discard(game, 0, selected, { knock: withKnock });
        if (!result.ok) {
            if (result.reason === 'deadwood') toast(`${result.deadwood} deadwood — too high to knock.`);
            else toast('That card cannot be discarded now.');
            return;
        }
        selected = null;
        if (withKnock) {
            sfx('trickWin');
            haptic('trickWin');
            settleSoon();
        } else {
            sfx('place');
            haptic('play');
            render();
            if (result.roundOver) showResult();
            else scheduleAI();
        }
    }

    function settleSoon() {
        busy = true;
        render();
        const ticket = ++stepToken;
        clearTimeout(aiTimer);
        aiTimer = setTimeout(() => {
            if (ticket !== stepToken) return;
            busy = false;
            render();
            showResult();
        }, SETTLE_DELAY);
    }

    function scheduleAI(delay) {
        clearTimeout(aiTimer);
        if (paused || busy) return;
        if (game.phase !== 'draw' && game.phase !== 'discard') return;
        if (game.turn !== 1) return;
        busy = true;
        render();
        const ticket = ++stepToken;
        const wait = typeof delay === 'number' ? delay : AI_DELAY;

        aiTimer = setTimeout(() => {
            if (ticket !== stepToken || paused) return;
            if (game.phase === 'draw' && game.turn === 1) {
                const choice = G.chooseDraw(game, 1);
                const result = choice.action === 'take' ? G.takeDiscard(game, 1) : G.drawFromStock(game, 1);
                if (!result.ok) { busy = false; render(); return; }
                sfx(choice.action === 'take' ? 'flip' : 'deal');
                haptic('select');
                busy = false;
                render();
                if (result.roundOver) showResult();
                else scheduleAI(560);
                return;
            }
            if (game.phase === 'discard' && game.turn === 1) {
                const choice = G.chooseDiscard(game, 1);
                const result = G.discard(game, 1, choice.card, { knock: choice.action === 'knock' });
                if (!result.ok) { busy = false; render(); return; }
                sfx(choice.action === 'knock' ? 'trickWin' : 'place');
                haptic(choice.action === 'knock' ? 'trickWin' : 'play');
                if (result.roundOver) {
                    settleSoon();
                } else {
                    busy = false;
                    render();
                    focusDraw();
                }
            }
        }, wait);
    }

    // ------------------------------------------------------------------ result
    function buildResultRows() {
        const r = game.roundResult;
        const wrap = $('g-result-scores');
        wrap.textContent = '';
        const head = document.createElement('div');
        head.className = 'g-result-row g-result-head';
        ['Player', 'Hand', 'Total'].forEach((label) => {
            const cell = document.createElement('span');
            cell.textContent = label;
            head.append(cell);
        });
        wrap.append(head);
        game.names.forEach((name, index) => {
            const row = document.createElement('div');
            row.className = 'g-result-row';
            if (!r.draw && r.knocker === index) {
                row.classList.add('is-knocker');
                if (r.gin) row.classList.add('is-gin');
                if (r.undercut) row.classList.add('is-undercut');
            }
            const who = document.createElement('span');
            who.textContent = name;
            const hand = document.createElement('span');
            hand.textContent = String(r.points[index]);
            const total = document.createElement('span');
            total.textContent = String(game.scores[index]);
            row.append(who, hand, total);
            wrap.append(row);
        });
    }

    function addMeldSection(title, groups, note) {
        const section = document.createElement('div');
        section.className = 'g-meld-section';
        const heading = document.createElement('h3');
        heading.textContent = title;
        section.append(heading);
        if (!groups || !groups.length) {
            const p = document.createElement('p');
            p.className = 'g-meld-note';
            p.textContent = 'No melds.';
            section.append(p);
        } else {
            groups.forEach((group) => {
                const row = document.createElement('div');
                row.className = 'g-meld-group';
                const cards = group.cards || group;
                cards.forEach((card) => {
                    const el = document.createElement('span');
                    el.className = `g-mini-card${isRed(card) ? ' is-red' : ''}`;
                    el.innerHTML = `${G.rankOf(card)}<i>${glyph(card)}</i>`;
                    row.append(el);
                });
                section.append(row);
            });
        }
        if (note) {
            const p = document.createElement('p');
            p.className = 'g-meld-note';
            p.textContent = note;
            section.append(p);
        }
        $('g-result-melds').append(section);
    }

    // One settlement path for every collection table: club.js records the
    // match, pays once per id and paints the coin line.
    function paintMatchReward(winner) {
        if (!window.TableClub || !TableClub.settleMatch) return;
        if (!matchId) matchId = TableClub.nextMatchId('gin');
        TableClub.settleMatch({
            id: matchId,
            game: 'gin',
            label: 'Gin',
            result: winner === 0 ? 'win' : 'loss',
            target: $('g-result-reward')
        });
    }

    function announceResult(winner, r, isMatch) {
        if (!window.TableHost) return;
        if (isMatch) {
            TableHost.say(winner === 0 ? 'matchWin' : 'matchLoss', winner === 0 ? 'impressed' : 'tease');
            return;
        }
        if (r.draw) return;
        if (r.gin) {
            TableHost.say(r.knocker === 0 ? 'gin' : 'anneGin', r.knocker === 0 ? 'impressed' : 'tease');
            return;
        }
        if (r.undercut) {
            TableHost.say(r.knocker === 0 ? 'undercut' : 'undercutAnne', r.knocker === 0 ? 'sorry' : 'tease');
            return;
        }
        TableHost.say(r.knocker === 0 ? 'knock' : 'anneKnock', 'focused', { n: r.knockerDeadwood });
    }

    function showResult() {
        if (game.phase !== 'round-over' && game.phase !== 'match-over') return;
        const r = game.roundResult;
        const isMatch = game.phase === 'match-over';
        const winner = isMatch ? game.matchWinner : null;

        let title = 'The hand is scored';
        let kicker = `Hand ${game.round} complete`;
        let copy = '';
        if (r.draw) {
            title = 'The stock ran out';
            copy = 'Neither player knocked. No points are scored; the next hand is dealt.';
        } else if (isMatch) {
            title = winner === 0 ? 'You win the match' : `${nameOf(winner)} wins the match`;
            kicker = 'Match complete';
            copy = `First to ${game.target}. ${nameOf(winner)} ${winner === 0 ? 'finish' : 'finishes'} on ${game.scores[winner]} points.`;
        } else if (r.gin) {
            title = r.knocker === 0 ? 'Gin!' : `${nameOf(r.knocker)} has gin`;
            copy = `All ten cards melded. ${nameOf(r.knocker)} scores 25 plus ${r.opponentDeadwood} deadwood.`;
        } else if (r.undercut) {
            title = r.knocker === 0 ? 'Anne undercuts you' : 'You undercut Anne';
            copy = `${nameOf(1 - r.knocker)} defends with ${r.opponentDeadwood} deadwood against ${r.knockerDeadwood}. The undercut scores 25 plus the difference.`;
        } else {
            title = r.knocker === 0 ? 'You knock' : `${nameOf(r.knocker)} knocks`;
            copy = `${r.knockerDeadwood} deadwood against ${r.opponentDeadwood}. The difference goes to the knocker.`;
        }

        $('g-result-kicker').textContent = kicker;
        $('g-result-title').textContent = title;
        $('g-result-copy').textContent = copy;
        buildResultRows();
        const melds = $('g-result-melds');
        melds.textContent = '';
        if (!r.draw) {
            addMeldSection(
                `${nameOf(r.knocker)}'s melds`,
                r.knockerMelds,
                `Knocker deadwood: ${r.knockerDeadwood}${r.knockerDeadwoodCards.length ? ` (${r.knockerDeadwoodCards.map(shortCard).join(', ')})` : ''}`
            );
            addMeldSection(
                `${nameOf(1 - r.knocker)}'s layoffs`,
                r.layoffs.length ? [{ cards: r.layoffs }] : [],
                `Remaining deadwood: ${r.opponentDeadwood}${r.opponentDeadwoodCards.length ? ` (${r.opponentDeadwoodCards.map(shortCard).join(', ')})` : ''}`
            );
        }
        $('g-result-next').textContent = isMatch ? 'Play again' : 'Next hand';
        if (isMatch) {
            paintMatchReward(winner);
            if (window.TableHistory && matchId) {
                TableHistory.add({
                    id: matchId,
                    game: 'gin',
                    result: winner === 0 ? 'win' : 'loss',
                    scores: game.scores.slice(),
                    names: [playerName, AI_NAME],
                    rounds: game.round,
                    playedAt: Date.now()
                });
            }
        }
        const resultKey = `${game.round}:${game.phase}:${game.scores.join('-')}`;
        if (resultKey !== resultAnnounced) {
            resultAnnounced = resultKey;
            announceResult(winner, r, isMatch);
        }
        openModal('g-result-modal');
        persistMatch();
        if (isMatch) {
            sfx(winner === 0 ? 'victory' : 'defeat');
            haptic(winner === 0 ? 'victory' : 'defeat');
        }
    }

    function nextHand() {
        if (game.phase === 'match-over') {
            beginMatch();
            return;
        }
        if (game.phase !== 'round-over') return;
        closeModal('g-result-modal');
        stepToken += 1;
        clearTimeout(aiTimer);
        paused = false;
        busy = false;
        selected = null;
        G.nextRound(game);
        render();
        sfx('deal');
        haptic('select');
        if (game.turn === 1) scheduleAI(700);
        else focusDraw();
    }

    function startNewMatch() {
        stepToken += 1;
        clearTimeout(aiTimer);
        paused = false;
        busy = false;
        selected = null;
        matchId = null;
        closeModal('g-result-modal');
        closeModal('g-confirm-modal');
        closeModal('g-rules-modal');
        game = G.createGame({ names: [playerName, AI_NAME] });
        G.startMatch(game);
        resultAnnounced = null;
        render();
        if (window.TableHost) {
            TableHost.reset();
            TableHost.say('welcome', 'happy');
        }
        haptic('deal');
        if (game.turn === 1) scheduleAI(820);
        else focusDraw();
    }

    // The riffle is the table's own beat: a visible two-packet shuffle before
    // the engine deals. The state stays idle until the pack is squared.
    async function beginMatch() {
        if (riffleBusy) return;
        riffleBusy = true;
        // Clear the result or New sheet before the pack is in the air.
        closeModal('g-result-modal');
        closeModal('g-confirm-modal');
        closeModal('g-rules-modal');
        unlockAudio();
        if (window.GameAudio) {
            try { GameAudio.play('shuffle', { maxSeconds: 2.2 }); } catch (e) { /* optional */ }
        }
        if (window.TableShuffle) {
            try { await TableShuffle.play({ label: 'Shuffling the deck' }); } catch (e) { /* show the deal */ }
        }
        startNewMatch();
        riffleBusy = false;
    }

    // ------------------------------------------------------------------ modals
    function pauseAI() {
        if (paused) return;
        if (game.phase !== 'draw' && game.phase !== 'discard') return;
        if (game.turn !== 1) return;
        paused = true;
        stepToken += 1;
        clearTimeout(aiTimer);
        render();
    }

    function resumeAI() {
        if (riffleBusy) return;
        if (!paused) return;
        paused = false;
        busy = false;
        render();
        if (game.turn === 1 && (game.phase === 'draw' || game.phase === 'discard')) scheduleAI(500);
        else if (game.turn === 0) focusDraw();
    }

    function modalIsOpen(modal) {
        return !!modal && modal.style.display !== 'none';
    }

    function openModal(id) {
        const modal = $(id);
        if (!modal || modalIsOpen(modal)) return;
        if (id !== 'g-result-modal') pauseAI();
        lastFocused = document.activeElement;
        modal.style.display = 'grid';
        modal.setAttribute('aria-hidden', 'false');
        const target = modal.querySelector('button, a');
        if (target) setTimeout(() => target.focus({ preventScroll: true }), 30);
    }

    function closeModal(id) {
        const modal = $(id);
        if (!modalIsOpen(modal)) return;
        modal.style.display = 'none';
        modal.setAttribute('aria-hidden', 'true');
        const opener = lastFocused;
        lastFocused = null;
        if (opener && opener.focus && opener.isConnected && opener.getClientRects().length) {
            opener.focus({ preventScroll: true });
        } else if (game.phase === 'draw' && game.turn === 0) {
            focusDraw();
        } else if (game.phase === 'discard' && game.turn === 0) {
            focusHand();
        }
        if (id !== 'g-result-modal') resumeAI();
    }

    function showNewConfirm() {
        if (game.phase === 'idle') {
            $('g-deal').focus();
            return;
        }
        if (Array.from(document.querySelectorAll('.g-modal')).some(modalIsOpen)) return;
        openModal('g-confirm-modal');
    }

    // ------------------------------------------------------------------ events
    $('g-hand').addEventListener('click', (event) => {
        const card = event.target.closest('[data-card]');
        if (!card) return;
        if (game.phase !== 'discard' || game.turn !== 0 || busy || paused) {
            toast('Wait until you have drawn.');
            return;
        }
        selected = selected === card.dataset.card ? null : card.dataset.card;
        sfx('select');
        haptic('select');
        render();
    });

    $('g-take').addEventListener('click', () => takeTurnDraw('take'));
    $('g-draw-stock').addEventListener('click', () => takeTurnDraw('stock'));
    $('g-stock-pile').addEventListener('click', () => takeTurnDraw('stock'));
    $('g-discard-pile').addEventListener('click', () => takeTurnDraw('take'));
    $('g-discard').addEventListener('click', () => humanDiscard(false));
    $('g-knock').addEventListener('click', () => humanDiscard(true));
    $('g-deal').addEventListener('click', beginMatch);
    $('g-start-rules').addEventListener('click', () => openModal('g-rules-modal'));
    $('g-rules').addEventListener('click', () => openModal('g-rules-modal'));
    $('g-rules-close').addEventListener('click', () => closeModal('g-rules-modal'));
    $('g-result-next').addEventListener('click', nextHand);
    $('g-new').addEventListener('click', showNewConfirm);
    $('g-confirm-cancel').addEventListener('click', () => closeModal('g-confirm-modal'));
    $('g-confirm-accept').addEventListener('click', beginMatch);
    $('g-sound').addEventListener('click', () => {
        if (!window.TableSettings) return;
        const next = !window.TableSettings.get().sound;
        window.TableSettings.update({ sound: next });
        soundOn = next;
        updateSound();
        if (next) {
            unlockAudio();
            sfx('select');
            haptic('select');
        }
    });

    function updateSound() {
        if (window.TableSettings) soundOn = window.TableSettings.get().sound !== false;
        const button = $('g-sound');
        if (!button) return;
        button.setAttribute('aria-pressed', String(!soundOn));
        button.setAttribute('aria-label', soundOn ? 'Mute sound' : 'Unmute sound');
        button.title = soundOn ? 'Mute sound' : 'Unmute sound';
        button.classList.toggle('is-muted', !soundOn);
    }

    document.querySelectorAll('.g-modal').forEach((modal) => {
        modal.addEventListener('click', (event) => {
            if (event.target !== modal) return;
            if (modal.id === 'g-result-modal') return;
            closeModal(modal.id);
        });
    });

    document.addEventListener('keydown', (event) => {
        const open = Array.from(document.querySelectorAll('.g-modal')).filter(modalIsOpen);
        if (event.key === 'Escape') {
            ['g-rules-modal', 'g-confirm-modal'].forEach((id) => closeModal(id));
            return;
        }
        if (event.key !== 'Tab' || !open.length) return;
        const modal = open[open.length - 1];
        const items = Array.from(modal.querySelectorAll('button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'))
            .filter((el) => el.getClientRects().length > 0);
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (!modal.contains(document.activeElement)) {
            event.preventDefault();
            first.focus({ preventScroll: true });
        } else if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus({ preventScroll: true });
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus({ preventScroll: true });
        }
    });

    document.addEventListener('tablesettings:change', updateSound);

    document.addEventListener('tableprofile:change', () => {
        if (!window.TableProfile) return;
        playerName = TableProfile.get().name || 'You';
        game.names[0] = playerName;
        renderSeats();
    });

    // The club sits above the table. Pause Anne while a sheet is open, then let
    // her finish the turn when it closes.
    document.addEventListener('club:open', pauseAI);
    document.addEventListener('club:close', resumeAI);

    window.GinGame = {
        get state() { return game; },
        render,
        showResult,
        deal: startNewMatch
    };

    updateSound();
    if (window.TableHost) TableHost.init({ game: 'gin', show: toast });
    if (window.TableSession) TableSession.watch(persistMatch);
    if (!restoreMatch()) render();
})();
