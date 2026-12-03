/* =====================================================================
   KAALI KI BEGUM - table controller
   The engine owns the rules. This file owns the room: cards, passing,
   pacing the three AI seats, sound, and the two result dialogs.
   ===================================================================== */
(function () {
    'use strict';

    const E = window.KaaliEngine;
    if (!E) return;

    const $ = (id) => document.getElementById(id);
    const profile = window.TableProfile ? window.TableProfile.get() : { name: 'You' };
    let playerName = (profile && profile.name) || 'You';
    const AI_NAMES = ['Mala', 'Anne', 'Grace'];
    const AI_DELAY = 470;
    const TRICK_PAUSE = 880;

    let game = E.createGame({ names: [playerName].concat(AI_NAMES) });
    let selected = new Set();
    let busy = false;
    let paused = false;
    let displayTrick = null;
    let aiTimer = null;
    let stepToken = 0;
    let toastTimer = null;
    let soundOn = window.TableSettings ? window.TableSettings.get().sound !== false : true;
    let lastFocused = null;
    let matchId = null;
    let riffleBusy = false;
    let resultAnnounced = null;
    let passPromptRound = 0;

    const SUIT_WORD = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };

    // ------------------------------------------------------------------ audio
    function sfx(name) {
        if (!soundOn || !window.GameAudio) return;
        try { window.GameAudio.play(name); } catch (e) { /* sound is optional */ }
    }

    function haptic(name) {
        if (!window.GameHaptics) return;
        try { window.GameHaptics.vibrate(name); } catch (e) { /* haptics are optional */ }
    }

    function unlockAudio() {
        if (window.GameAudio) {
            try { window.GameAudio.unlock(); } catch (e) { /* no audio context */ }
        }
    }

    // ------------------------------------------------------------------- text
    function nameOf(index) {
        return game.names[index] || 'Player';
    }

    function initialOf(name) {
        return (name || '?').trim().charAt(0).toUpperCase() || '?';
    }

    function pluralPoints(value) {
        return `${value} ${value === 1 ? 'point' : 'points'}`;
    }

    function toast(message) {
        const el = $('k-toast');
        if (!el) return;
        el.textContent = message;
        el.classList.add('is-visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.classList.remove('is-visible'), 2400);
    }

    // ------------------------------------------------------------------ cards
    function faceMarkup(card) {
        const suit = E.suitOf(card);
        const rank = E.rankOf(card);
        const red = suit === 'H' || suit === 'D';
        const glyph = E.SUIT_GLYPH[suit];
        const danger = card === 'QS' ? '<span class="k-danger" aria-hidden="true">13</span>' : '';
        const inner = window.TableCards
            ? TableCards.faceHTML(rank, suit)
            : `<span class="k-corner tl"><b>${rank}</b><i>${glyph}</i></span>`
                + `<span class="k-card-center"><b>${rank}</b><i>${glyph}</i></span>`
                + `<span class="k-corner br"><b>${rank}</b><i>${glyph}</i></span>`;
        return `<span class="k-face tc-face${red ? ' is-red' : ''}">${inner}${danger}</span>`;
    }

    function handCardMarkup(card, index, playable, isSelected) {
        const classes = ['k-card'];
        if (isSelected) classes.push('is-selected');
        if (playable) classes.push('is-playable');
        if (!playable) classes.push('is-disabled');
        const state = isSelected ? 'selected' : playable ? 'available' : 'waiting';
        return `<button type="button" class="${classes.join(' ')}" data-card="${card}"`
            + ` style="--i:${index}" aria-label="${E.cardLabel(card)}, ${state}"`
            + ` aria-pressed="${isSelected}" aria-disabled="${!playable}">`
            + faceMarkup(card)
            + '</button>';
    }

    function miniBackMarkup(index) {
        return `<i class="k-back-mini" style="--i:${index}" aria-hidden="true"></i>`;
    }

    function cardHint(card) {
        if (game.phase !== 'playing') return 'That card cannot be played now.';
        if (game.turn !== 0) return 'Wait for your turn.';
        const hand = game.hands[0];
        if (!game.trick.length) {
            if (game.trickCount === 0 && (E.isHeart(card) || E.isQueenSpades(card))) {
                return 'No hearts or queen of spades on the first trick.';
            }
            if (!game.heartsBroken && E.isHeart(card) && hand.some((c) => !E.isHeart(c))) {
                return 'Hearts cannot lead until they are broken.';
            }
            return 'Lead a card from your hand.';
        }
        const lead = E.SUIT_GLYPH[E.suitOf(game.trick[0].card)];
        const follows = hand.some((c) => E.suitOf(c) === E.suitOf(game.trick[0].card));
        if (follows) return `You must follow ${lead} if you can.`;
        return 'That card cannot be played now.';
    }

    // ------------------------------------------------------------------ render
    function render() {
        $('k-start').hidden = game.phase !== 'idle';
        $('k-round-label').textContent = game.phase === 'idle' ? 'Ready' : `Round ${game.round}`;
        $('k-target-label').textContent = `First to ${game.target}`;
        renderSeats();
        renderHand();
        renderTrick();
        renderMeta();
        renderPass();
        renderStatus();
        updateSoundButton();
        persistMatch();
    }

    function renderSeats() {
        $('k-player-name').textContent = playerName;
        $('k-player-score').textContent = pluralPoints(game.scores[0]);
        document.querySelector('.k-you-avatar').textContent = initialOf(playerName);
        $('k-player-turn').hidden = !(game.phase === 'playing' && game.turn === 0 && !busy && !displayTrick);

        for (let player = 1; player < 4; player += 1) {
            const seat = document.querySelector(`.k-seat[data-seat="${player}"]`);
            if (!seat) continue;
            const score = game.scores[player];
            const cards = game.hands[player] ? game.hands[player].length : 0;
            seat.querySelector('[data-name]').textContent = nameOf(player);
            seat.querySelector('[data-meta]').textContent = `${score} ${score === 1 ? 'pt' : 'pts'}`;
            const avatar = seat.querySelector('[data-avatar]');
            if (avatar && !avatar.hasAttribute('data-anne-avatar')) avatar.textContent = initialOf(nameOf(player));
            seat.querySelector('[data-count]').textContent = String(cards);
            const backs = seat.querySelector('[data-backs]');
            const shown = Math.min(5, cards);
            backs.innerHTML = Array.from({ length: shown }, (_, index) => miniBackMarkup(index)).join('');
            seat.classList.toggle('is-turn', game.phase === 'playing' && game.turn === player);
            seat.setAttribute('aria-label', `${nameOf(player)}, ${pluralPoints(score)}, ${cards} cards`);
        }
    }

    function renderHand() {
        const handEl = $('k-hand');
        const active = document.activeElement;
        const hadFocus = handEl.contains(active);
        const focusedCard = hadFocus && active && active.dataset ? active.dataset.card : null;
        const hand = E.sortHand(game.hands[0] || []);
        const passing = game.phase === 'passing' && !game.passes[0];
        const legal = game.phase === 'playing' && game.turn === 0 && !busy
            ? E.legalPlays(game, 0)
            : [];

        handEl.innerHTML = hand.map((card, index) => {
            const playable = passing || legal.includes(card);
            return handCardMarkup(card, index, playable, selected.has(card));
        }).join('');

        if (hadFocus && focusedCard) {
            const next = handEl.querySelector(`[data-card="${focusedCard}"]`);
            if (next) next.focus({ preventScroll: true });
        }
    }

    function renderTrick() {
        const slots = document.querySelectorAll('.k-slot');
        slots.forEach((slot) => {
            slot.innerHTML = '';
            slot.classList.remove('is-winner');
        });
        const entries = displayTrick ? displayTrick.cards : game.trick;
        entries.forEach((entry) => {
            const slot = document.querySelector(`.k-slot[data-slot="${entry.player}"]`);
            if (!slot) return;
            slot.innerHTML = `<div class="k-card k-trick-card">${faceMarkup(entry.card)}</div>`;
            if (displayTrick && displayTrick.winner === entry.player) {
                slot.classList.add('is-winner');
                if (displayTrick.points > 0) {
                    slot.insertAdjacentHTML('beforeend', `<span class="k-trick-points">+${displayTrick.points}</span>`);
                }
            }
        });

        const trickEl = $('k-trick');
        if (!entries.length) {
            trickEl.setAttribute('aria-label', 'The trick is empty');
        } else {
            const cards = entries.map((entry) => `${nameOf(entry.player)}: ${E.cardLabel(entry.card)}`).join('; ');
            trickEl.setAttribute('aria-label', `${displayTrick ? 'Completed' : 'Current'} trick. ${cards}`);
        }
    }

    function renderMeta() {
        const trickNo = game.phase === 'idle' ? 1 : Math.min(13, game.trickCount + 1);
        $('k-trick-label').textContent = `Trick ${trickNo} of 13`;
        const chip = $('k-hearts');
        chip.textContent = game.heartsBroken ? 'Hearts broken' : 'Hearts unbroken';
        chip.classList.toggle('is-broken', !!game.heartsBroken);
    }

    function renderPass() {
        const panel = $('k-pass');
        const active = game.phase === 'passing' && !game.passes[0];
        panel.hidden = !active;
        if (!active) return;
        const target = E.passTarget(0, game.passDirection);
        const direction = { left: 'left', right: 'right', across: 'across' }[game.passDirection] || 'on';
        $('k-pass-copy').textContent = `Pass 3 cards to ${nameOf(target)} (${direction}).`;
        if (window.TableHost && passPromptRound !== game.round) {
            passPromptRound = game.round;
            TableHost.say('pass', 'neutral', {
                name: nameOf(target),
                direction: direction === 'on' ? 'there' : direction
            });
        }
        $('k-pass-count').textContent = `${selected.size} / 3 selected`;
        $('k-pass-confirm').disabled = selected.size !== 3;
        $('k-pass-confirm').textContent = game.passDirection === 'across'
            ? 'Pass across'
            : `Pass ${game.passDirection}`;
    }

    function renderStatus() {
        const status = $('k-status');
        let text = '';
        let yours = false;

        if (game.phase === 'idle') {
            text = 'Deal the cards to begin.';
        } else if (game.phase === 'passing') {
            text = game.passes[0] ? 'Passing the cards…' : 'Choose three cards to pass.';
            yours = !game.passes[0];
        } else if (game.phase === 'playing' && paused) {
            text = 'The table is paused.';
        } else if (game.phase === 'playing') {
            const holdHand = game.passDirection === 'hold' && game.trickCount === 0 && !game.trick.length;
            if (displayTrick) {
                const winner = displayTrick.winner;
                const points = displayTrick.points;
                text = winner === 0
                    ? `You take the trick${points ? ` · +${points}` : ''}.`
                    : `${nameOf(winner)} takes the trick${points ? ` · +${points}` : ''}.`;
                yours = winner === 0;
            } else if (busy) {
                text = `${nameOf(game.turn)} is choosing a card…`;
            } else if (game.turn === 0) {
                yours = true;
                if (!game.trick.length) {
                    text = (holdHand ? 'Hold hand — no passing. ' : '') + (game.trickCount === 0
                        ? 'You hold the 2♣. Lead the first trick.'
                        : 'Your lead.');
                } else {
                    const lead = E.suitOf(game.trick[0].card);
                    const follows = game.hands[0].some((card) => E.suitOf(card) === lead);
                    text = follows
                        ? `Your turn — follow ${SUIT_WORD[lead]}.`
                        : `Your turn — you are void in ${SUIT_WORD[lead]}.`;
                }
            } else if (!game.trick.length) {
                text = (holdHand ? 'Hold hand — no passing. ' : '') + `${nameOf(game.turn)} leads.`;
            } else {
                text = `${nameOf(game.turn)} is to play.`;
            }
        } else {
            text = 'The hand is scored.';
        }

        status.textContent = text;
        status.classList.toggle('is-yours', yours);
    }

    function updateSoundButton() {
        const button = $('k-sound');
        if (!button) return;
        if (window.TableSettings) soundOn = window.TableSettings.get().sound !== false;
        button.setAttribute('aria-pressed', String(!soundOn));
        button.setAttribute('aria-label', soundOn ? 'Mute sound' : 'Unmute sound');
        button.title = soundOn ? 'Mute sound' : 'Unmute sound';
        button.classList.toggle('is-muted', !soundOn);
    }

    // ----------------------------------------------------------------- session
    function persistMatch() {
        if (!window.TableSession) return;
        TableSession.save('kaali', snapshotMatch());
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
            passDirection: game.passDirection,
            passes: game.passes.map((pass) => (pass ? pass.slice() : null)),
            leader: game.leader,
            turn: game.turn,
            trick: game.trick.map((entry) => ({ player: entry.player, card: entry.card })),
            heartsBroken: !!game.heartsBroken,
            trickCount: game.trickCount,
            roundPoints: game.roundPoints.slice(),
            roundScores: game.roundScores,
            matchWinner: game.matchWinner,
            matchId
        };
    }

    // The round sheet reads points and the shooter directly from this object.
    // Accept only the shape finishRound() writes, with every point accounted for.
    function parseRoundScores(raw) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
        if (!Array.isArray(raw.points) || raw.points.length !== 4) return null;
        if (!Array.isArray(raw.raw) || raw.raw.length !== 4) return null;
        if (!raw.points.every((points) => Number.isInteger(points) && points >= 0 && points <= 26)) return null;
        if (!raw.raw.every((points) => Number.isInteger(points) && points >= 0 && points <= 26)) return null;
        if (raw.shooter !== null && (!Number.isInteger(raw.shooter) || raw.shooter < 0 || raw.shooter > 3)) return null;

        if (raw.shooter === null) {
            if (raw.points.some((points, player) => points !== raw.raw[player])) return null;
        } else {
            if (raw.raw[raw.shooter] !== 26 || raw.points[raw.shooter] !== 0) return null;
            if (raw.raw.some((points, player) => player !== raw.shooter && points !== 0)) return null;
            if (raw.points.some((points, player) => player !== raw.shooter && points !== 26)) return null;
        }
        return { points: raw.points.slice(), raw: raw.raw.slice(), shooter: raw.shooter };
    }

    // localStorage is user-editable. Every card, count and phase is checked
    // before a restored table is allowed to draw itself.
    function parseSavedKaali(raw) {
        if (!raw || typeof raw !== 'object') return null;
        if (!['passing', 'playing', 'round-over'].includes(raw.phase)) return null;
        if (!Array.isArray(raw.hands) || raw.hands.length !== 4) return null;
        if (!Array.isArray(raw.scores) || raw.scores.length !== 4) return null;
        if (!raw.scores.every((score) => Number.isInteger(score) && score >= 0 && score <= 999)) return null;
        if (Number(raw.target) !== 100) return null;
        const round = Number(raw.round);
        if (!Number.isInteger(round) || round < 1 || round > 99) return null;

        const pool = new Set(E.makeDeck());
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
        const hands = raw.hands.map((hand) => readCards(hand, 13));
        if (hands.some((hand) => !hand)) return null;
        if (!Array.isArray(raw.trick) || raw.trick.length > 3) return null;
        const trick = [];
        for (const entry of raw.trick) {
            if (!entry || typeof entry !== 'object') return null;
            if (!Number.isInteger(entry.player) || entry.player < 0 || entry.player > 3) return null;
            const cards = readCards([entry.card], 1);
            if (!cards) return null;
            trick.push({ player: entry.player, card: cards[0] });
        }
        const trickCount = Number(raw.trickCount);
        if (!Number.isInteger(trickCount) || trickCount < 0 || trickCount > 13) return null;
        if (seen.size !== 52 - trickCount * 4) return null;
        if (!Array.isArray(raw.roundPoints) || raw.roundPoints.length !== 4) return null;
        if (!raw.roundPoints.every((points) => Number.isInteger(points) && points >= 0 && points <= 26)) return null;

        const passDirection = ['left', 'right', 'across', 'hold'].includes(raw.passDirection)
            ? raw.passDirection
            : null;
        if (!passDirection) return null;
        if (!Array.isArray(raw.passes) || raw.passes.length !== 4) return null;
        const passes = [];
        for (const pass of raw.passes) {
            if (pass === null || pass === undefined) {
                passes.push(null);
            } else if (Array.isArray(pass) && pass.length === 3 && new Set(pass).size === 3
                && pass.every((card) => pool.has(card))) {
                passes.push(pass.slice());
            } else {
                return null;
            }
        }

        if (raw.phase === 'passing') {
            if (passDirection === 'hold') return null;
            if (trick.length || trickCount !== 0) return null;
            if (hands.some((hand) => hand.length !== 13)) return null;
        }
        if (raw.phase === 'playing') {
            if (trickCount > 12) return null;
            if (!Number.isInteger(raw.turn) || raw.turn < 0 || raw.turn > 3) return null;
            if (!Number.isInteger(raw.leader) || raw.leader < 0 || raw.leader > 3) return null;
            if (!trick.length && raw.turn !== raw.leader) return null;
            if (trick.length && raw.turn === trick[trick.length - 1].player) return null;
        }
        let roundScores = null;
        if (raw.phase === 'round-over') {
            if (trick.length) return null;
            roundScores = parseRoundScores(raw.roundScores);
            if (!roundScores) return null;
            if (roundScores.raw.some((points, player) => points !== raw.roundPoints[player])) return null;
        } else if (raw.roundScores) {
            return null;
        }

        const winner = [0, 1, 2, 3].includes(raw.matchWinner) ? raw.matchWinner : null;
        return {
            names: Array.isArray(raw.names) && raw.names.length === 4
                ? raw.names.map((name) => (window.TableProfile ? TableProfile.cleanName(name) : String(name || 'Player').slice(0, 16)))
                : [playerName].concat(AI_NAMES),
            scores: raw.scores.slice(),
            round,
            target: 100,
            phase: raw.phase,
            hands,
            passDirection,
            passes,
            leader: Number.isInteger(raw.leader) ? raw.leader : null,
            turn: raw.phase === 'playing' ? raw.turn : null,
            trick,
            heartsBroken: raw.heartsBroken === true,
            trickCount,
            roundPoints: raw.roundPoints.slice(),
            roundScores,
            matchWinner: winner,
            lastTrick: null,
            rng: Math.random,
            matchId: typeof raw.matchId === 'string' && raw.matchId.length <= 80 ? raw.matchId : null
        };
    }

    function restoreMatch() {
        if (!window.TableSession) return false;
        const saved = TableSession.load('kaali', parseSavedKaali);
        if (!saved) return false;
        game = saved;
        game.names[0] = playerName;
        matchId = saved.matchId || null;
        selected.clear();
        busy = false;
        paused = false;
        displayTrick = null;
        stepToken += 1;
        clearTimeout(aiTimer);
        render();
        toast('Saved match restored. Your table is where you left it.');
        if (game.phase === 'round-over') showResult();
        else if (game.phase === 'passing') focusFirstPlayable();
        else if (game.turn !== 0) scheduleAI(760);
        else focusFirstPlayable();
        return true;
    }

    // -------------------------------------------------------------------- turn
    function focusFirstPlayable() {
        const hand = $('k-hand');
        const card = hand.querySelector('.k-card.is-playable') || hand.querySelector('.k-card');
        if (card) card.focus({ preventScroll: true });
    }

    function choosePass() {
        if (game.phase !== 'passing' || game.passes[0] || selected.size !== 3) return;
        const result = E.submitPass(game, 0, Array.from(selected));
        if (!result.ok) {
            toast('Choose exactly three cards from your hand.');
            return;
        }
        for (let player = 1; player < 4; player += 1) {
            if (game.phase === 'passing' && !game.passes[player]) {
                const aiCards = E.choosePass(game, player);
                E.submitPass(game, player, aiCards);
            }
        }
        selected.clear();
        busy = false;
        displayTrick = null;
        sfx('deal');
        haptic('play');
        render();
        if (game.turn !== 0) scheduleAI(700);
        else focusFirstPlayable();
    }

    function handleCard(card) {
        if (game.phase === 'passing') {
            if (game.passes[0]) return;
            if (selected.has(card)) {
                selected.delete(card);
            } else if (selected.size >= 3) {
                toast('Three cards only. Tap a selected card to change it.');
                haptic('invalid');
                return;
            } else {
                selected.add(card);
            }
            sfx('select');
            haptic('select');
            renderHand();
            renderPass();
            return;
        }

        if (game.phase !== 'playing') return;
        if (game.turn !== 0) {
            toast('Wait for your turn.');
            return;
        }
        if (busy || displayTrick) return;

        const legal = E.legalPlays(game, 0);
        if (!legal.includes(card)) {
            toast(cardHint(card));
            sfx('invalid');
            haptic('invalid');
            return;
        }
        if (!selected.has(card)) {
            selected = new Set([card]);
            sfx('select');
            haptic('select');
            renderHand();
            return;
        }
        playHuman(card);
    }

    function playHuman(card) {
        const result = E.playCard(game, 0, card);
        if (!result.ok) {
            toast(cardHint(card));
            return;
        }
        selected.clear();
        busy = true;
        sfx('place');
        haptic('play');
        afterMove(result);
    }

    function afterMove(result) {
        if (result.trickComplete) {
            displayTrick = result.lastTrick;
            busy = true;
            render();
            sfx(result.winner === 0 ? 'trickWin' : 'trickLose');
            haptic(result.winner === 0 ? 'trickWin' : 'trickLose');
            const ticket = ++stepToken;
            clearTimeout(aiTimer);
            aiTimer = setTimeout(() => {
                if (ticket !== stepToken) return;
                displayTrick = null;
                afterTrick(result);
            }, TRICK_PAUSE);
            return;
        }

        displayTrick = null;
        busy = false;
        render();
        if (game.turn !== 0) scheduleAI();
        else focusFirstPlayable();
    }

    function afterTrick(result) {
        if (result.lastTrick && window.TableHost) {
            const queen = result.lastTrick.cards.find((entry) => entry.card === 'QS');
            if (queen && result.lastTrick.winner === 0) TableHost.say('queen', 'sorry', { points: 13 });
        }
        if (game.phase === 'round-over' || game.phase === 'match-over') {
            busy = false;
            render();
            showResult();
            return;
        }
        if (game.turn === 0) {
            busy = false;
            render();
            focusFirstPlayable();
        } else {
            scheduleAI(520);
        }
    }

    function scheduleAI(delay) {
        clearTimeout(aiTimer);
        if (paused || game.phase !== 'playing') return;
        if (game.turn === 0) {
            busy = false;
            render();
            return;
        }
        busy = true;
        render();
        const ticket = ++stepToken;
        aiTimer = setTimeout(() => {
            if (ticket !== stepToken || game.phase !== 'playing' || game.turn === 0) return;
            const player = game.turn;
            const card = E.choosePlay(game, player);
            if (!card) return;
            const result = E.playCard(game, player, card);
            if (!result.ok) return;
            sfx('place');
            haptic('play');
            afterMove(result);
        }, typeof delay === 'number' ? delay : AI_DELAY);
    }

    // ----------------------------------------------------------------- results
    function buildResultRows(rows, shooter, low) {
        const wrap = $('k-result-scores');
        wrap.textContent = '';
        const head = document.createElement('div');
        head.className = 'k-result-row k-result-head';
        ['Player', 'Hand', 'Total'].forEach((label) => {
            const cell = document.createElement('span');
            cell.textContent = label;
            head.append(cell);
        });
        wrap.append(head);

        rows.forEach((row, index) => {
            const line = document.createElement('div');
            line.className = 'k-result-row';
            if (index === low) line.classList.add('is-low');
            if (index === shooter) line.classList.add('is-shooter');
            const name = document.createElement('span');
            name.textContent = row.name;
            const hand = document.createElement('span');
            hand.textContent = String(row.hand);
            const total = document.createElement('span');
            total.textContent = String(row.total);
            line.append(name, hand, total);
            wrap.append(line);
        });
    }

    // One settlement path for every collection table: club.js records the
    // match, pays once per id and paints the coin line.
    function paintMatchReward(winner) {
        if (!window.TableClub || !TableClub.settleMatch) return;
        if (!matchId) matchId = TableClub.nextMatchId('kaali');
        TableClub.settleMatch({
            id: matchId,
            game: 'kaali',
            label: 'Kaali',
            result: winner === 0 ? 'win' : 'loss',
            target: $('k-result-reward')
        });
    }

    function showResult() {
        if (game.phase !== 'round-over' && game.phase !== 'match-over') return;
        const isMatch = game.phase === 'match-over';
        const winner = isMatch ? game.matchWinner : null;
        const low = Math.min(...game.scores);
        const roundPoints = game.roundScores ? game.roundScores.points : [0, 0, 0, 0];
        const shooter = game.roundScores ? game.roundScores.shooter : null;

        $('k-result-kicker').textContent = isMatch ? 'Match complete' : `Round ${game.round} complete`;
        $('k-result-title').textContent = isMatch
            ? (winner === 0 ? 'You take the table' : `${nameOf(winner)} takes the table`)
            : 'The hand is scored';
        $('k-result-copy').textContent = isMatch
            ? `Lowest total after ${game.round} ${game.round === 1 ? 'round' : 'rounds'}. ${nameOf(winner)} wins with ${game.scores[winner]} points.`
            : (shooter !== null
                ? `${nameOf(shooter)} shot the moon. All 26 points went to everyone else.`
                : `The next hand passes ${E.directionForRound(game.round + 1) === 'hold' ? 'nothing — it is a hold hand' : E.passDirectionLabel(E.directionForRound(game.round + 1))}.`);

        const rows = game.names.map((name, index) => ({
            name,
            hand: roundPoints[index],
            total: game.scores[index]
        }));
        buildResultRows(rows, shooter, game.scores.indexOf(low));
        $('k-result-next').textContent = isMatch ? 'Play again' : 'Next round';
        if (isMatch) {
            paintMatchReward(winner);
            if (window.TableHistory && matchId) {
                TableHistory.add({
                    id: matchId,
                    game: 'kaali',
                    result: winner === 0 ? 'win' : 'loss',
                    scores: game.scores.slice(),
                    names: game.names.slice(),
                    rounds: game.round,
                    playedAt: Date.now()
                });
            }
        }
        const resultKey = `${game.round}:${game.phase}:${game.scores.join('-')}`;
        if (resultKey !== resultAnnounced) {
            resultAnnounced = resultKey;
            if (window.TableHost) {
                if (isMatch) {
                    TableHost.say(winner === 0 ? 'matchWin' : 'matchLoss', winner === 0 ? 'impressed' : 'tease', {
                        name: nameOf(winner)
                    });
                } else if (shooter === 0) {
                    TableHost.say('moon', 'impressed');
                } else if (shooter !== null) {
                    TableHost.say('moonAgainst', 'sorry', { name: nameOf(shooter) });
                }
            }
        }
        openModal('k-result-modal');
        persistMatch();
        if (isMatch) {
            sfx(winner === 0 ? 'victory' : 'defeat');
            haptic(winner === 0 ? 'victory' : 'defeat');
        }
    }

    function nextRound() {
        if (game.phase === 'match-over') {
            beginMatch();
            return;
        }
        if (game.phase !== 'round-over') return;
        closeModal('k-result-modal');
        stepToken += 1;
        clearTimeout(aiTimer);
        paused = false;
        selected.clear();
        busy = false;
        displayTrick = null;
        E.nextRound(game);
        render();
        sfx('deal');
        haptic('play');
        if (game.phase === 'passing') focusFirstPlayable();
        else if (game.turn !== 0) scheduleAI(720);
        else focusFirstPlayable();
    }

    function dealNewMatch() {
        stepToken += 1;
        clearTimeout(aiTimer);
        paused = false;
        selected.clear();
        busy = false;
        displayTrick = null;
        matchId = null;
        closeModal('k-result-modal');
        closeModal('k-confirm-modal');
        closeModal('k-rules-modal');
        game = E.createGame({ names: [playerName].concat(AI_NAMES) });
        E.startMatch(game);
        resultAnnounced = null;
        passPromptRound = 0;
        render();
        if (window.TableHost) {
            TableHost.reset();
            TableHost.say('welcome', 'happy', {
                direction: game.passDirection === 'hold' ? 'no cards this round' : game.passDirection
            });
        }
        haptic('deal');
        if (game.phase === 'playing' && game.turn !== 0) scheduleAI(850);
        else focusFirstPlayable();
    }

    // A visible two-packet riffle before the engine deals, matching 7-8.
    async function beginMatch() {
        if (riffleBusy) return;
        riffleBusy = true;
        // Clear the result or New sheet before the pack is in the air.
        closeModal('k-result-modal');
        closeModal('k-confirm-modal');
        closeModal('k-rules-modal');
        unlockAudio();
        if (window.GameAudio) {
            try { GameAudio.play('shuffle', { maxSeconds: 2.2 }); } catch (e) { /* optional */ }
        }
        if (window.TableShuffle) {
            try { await TableShuffle.play({ label: 'Shuffling the deck' }); } catch (e) { /* show the deal */ }
        }
        dealNewMatch();
        riffleBusy = false;
    }

    // ------------------------------------------------------------------ modals
    function pauseAI() {
        if (paused || displayTrick) return;
        if (game.phase !== 'playing' || game.turn === 0) return;
        paused = true;
        stepToken += 1;
        clearTimeout(aiTimer);
        render();
    }

    function resumeAI() {
        if (riffleBusy) return;
        if (!paused) return;
        paused = false;
        render();
        if (game.phase === 'playing' && game.turn !== 0 && !displayTrick) scheduleAI(520);
        else if (game.phase === 'playing' && game.turn === 0) focusFirstPlayable();
    }

    function openModal(id) {
        const modal = $(id);
        if (!modal) return;
        if (id !== 'k-result-modal') pauseAI();
        lastFocused = document.activeElement;
        modal.style.display = 'grid';
        modal.setAttribute('aria-hidden', 'false');
        const focusTarget = modal.querySelector('button, a');
        if (focusTarget) setTimeout(() => focusTarget.focus({ preventScroll: true }), 30);
    }

    function closeModal(id) {
        const modal = $(id);
        if (!modal) return;
        modal.style.display = 'none';
        modal.setAttribute('aria-hidden', 'true');
        if (lastFocused && lastFocused.focus) {
            lastFocused.focus({ preventScroll: true });
            lastFocused = null;
        }
        if (id !== 'k-result-modal') resumeAI();
    }

    function showNewConfirm() {
        if (game.phase === 'idle') {
            $('k-deal').focus();
            return;
        }
        openModal('k-confirm-modal');
    }

    // ------------------------------------------------------------------ events
    $('k-hand').addEventListener('click', (event) => {
        const card = event.target.closest('[data-card]');
        if (!card) return;
        handleCard(card.dataset.card);
    });

    $('k-pass-confirm').addEventListener('click', choosePass);
    $('k-deal').addEventListener('click', beginMatch);
    $('k-start-rules').addEventListener('click', () => openModal('k-rules-modal'));
    $('k-rules').addEventListener('click', () => openModal('k-rules-modal'));
    $('k-rules-close').addEventListener('click', () => closeModal('k-rules-modal'));
    $('k-result-next').addEventListener('click', nextRound);
    $('k-new').addEventListener('click', showNewConfirm);
    $('k-confirm-cancel').addEventListener('click', () => closeModal('k-confirm-modal'));
    $('k-confirm-accept').addEventListener('click', beginMatch);
    $('k-sound').addEventListener('click', () => {
        if (!window.TableSettings) return;
        const next = !window.TableSettings.get().sound;
        window.TableSettings.update({ sound: next });
        soundOn = next;
        updateSoundButton();
        if (next) {
            unlockAudio();
            sfx('select');
            haptic('select');
        }
    });

    document.querySelectorAll('.k-modal').forEach((modal) => {
        modal.addEventListener('click', (event) => {
            if (event.target !== modal) return;
            if (modal.id === 'k-result-modal') return;
            closeModal(modal.id);
        });
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        ['k-rules-modal', 'k-confirm-modal'].forEach((id) => {
            const modal = $(id);
            if (modal && modal.style.display !== 'none') closeModal(id);
        });
    });

    document.addEventListener('tablesettings:change', () => {
        updateSoundButton();
    });

    document.addEventListener('tableprofile:change', () => {
        if (!window.TableProfile) return;
        playerName = TableProfile.get().name || 'You';
        game.names[0] = playerName;
        renderSeats();
    });

    document.addEventListener('club:open', pauseAI);
    document.addEventListener('club:close', resumeAI);

    // A small, stable handle for browser checks and future table features.
    window.KaaliGame = {
        get state() { return game; },
        render,
        showResult,
        deal: dealNewMatch
    };

    updateSoundButton();
    if (window.TableHost) TableHost.init({ game: 'kaali', show: toast });
    if (window.TableSession) TableSession.watch(persistMatch);
    if (!restoreMatch()) render();
})();
