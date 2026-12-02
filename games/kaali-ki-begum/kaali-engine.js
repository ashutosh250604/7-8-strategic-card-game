/*
 * kaali-engine.js - the rules engine for Kaali Ki Begum (Hearts).
 *
 * Pure state and rules: no DOM, no audio, no timers. Four players, a 52-card
 * deck, passing left/right/across/hold, Q♠ worth 13, shooting the moon, and a
 * match to 100 where the lowest total wins. The UI and the AI live outside the
 * rules, and the AI only reads public information.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.KaaliEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const SUITS = ['S', 'H', 'D', 'C'];
    const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
    const SUIT_GLYPH = { S: '♠︎', H: '♥︎', D: '♦︎', C: '♣︎' };
    const SUIT_NAME = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
    const RANK_NAME = { J: 'jack', Q: 'queen', K: 'king', A: 'ace' };
    const DEFAULT_NAMES = ['You', 'Mala', 'Nikhil', 'Grace'];
    const TARGET = 100;

    const rankOf = (card) => card.slice(0, -1);
    const suitOf = (card) => card.slice(-1);
    const rankValue = (value) => {
        const text = typeof value === 'string' ? value : '';
        const rank = SUITS.includes(text.slice(-1)) ? text.slice(0, -1) : text;
        return RANKS.indexOf(rank) + 2;
    };
    const isHeart = (card) => suitOf(card) === 'H';
    const isQueenSpades = (card) => card === 'QS';

    function cardLabel(card) {
        const rank = rankOf(card);
        return `${RANK_NAME[rank] || rank} of ${SUIT_NAME[suitOf(card)]}`;
    }

    function sortHand(hand) {
        return hand.slice().sort((a, b) => {
            const suit = SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b));
            if (suit) return suit;
            return rankValue(b) - rankValue(a);
        });
    }

    function makeDeck() {
        const deck = [];
        SUITS.forEach((suit) => RANKS.forEach((rank) => deck.push(rank + suit)));
        return deck;
    }

    function shuffle(deck, rng) {
        const out = deck.slice();
        for (let i = out.length - 1; i > 0; i -= 1) {
            const j = Math.floor(rng() * (i + 1));
            const swap = out[i];
            out[i] = out[j];
            out[j] = swap;
        }
        return out;
    }

    function directionForRound(round) {
        return ['left', 'right', 'across', 'hold'][(Math.max(1, round) - 1) % 4];
    }

    function passTarget(player, direction) {
        if (direction === 'left') return (player + 1) % 4;
        if (direction === 'right') return (player + 3) % 4;
        if (direction === 'across') return (player + 2) % 4;
        return player;
    }

    function passDirectionLabel(direction) {
        return { left: 'to the left', right: 'to the right', across: 'across the table', hold: 'hold your hand' }[direction] || direction;
    }

    function createGame(options) {
        const opts = options || {};
        const names = Array.isArray(opts.names) ? opts.names.slice(0, 4) : [];
        while (names.length < 4) names.push(DEFAULT_NAMES[names.length]);
        return {
            names,
            scores: [0, 0, 0, 0],
            round: 0,
            target: opts.target || TARGET,
            phase: 'idle',
            hands: [[], [], [], []],
            passDirection: null,
            passes: [null, null, null, null],
            leader: null,
            turn: null,
            trick: [],
            heartsBroken: false,
            trickCount: 0,
            roundPoints: [0, 0, 0, 0],
            lastTrick: null,
            roundScores: null,
            matchWinner: null,
            rng: typeof opts.rng === 'function' ? opts.rng : Math.random
        };
    }

    function resetRoundState(game) {
        game.hands = [[], [], [], []];
        game.passes = [null, null, null, null];
        game.leader = null;
        game.turn = null;
        game.trick = [];
        game.heartsBroken = false;
        game.trickCount = 0;
        game.roundPoints = [0, 0, 0, 0];
        game.lastTrick = null;
        game.roundScores = null;
    }

    function beginPlay(game) {
        game.phase = 'playing';
        game.trick = [];
        game.heartsBroken = false;
        game.trickCount = 0;
        game.lastTrick = null;
        const leader = game.hands.findIndex((hand) => hand.includes('2C'));
        game.leader = leader >= 0 ? leader : 0;
        game.turn = game.leader;
        return game.turn;
    }

    function startRound(game) {
        game.round += 1;
        resetRoundState(game);
        game.passDirection = directionForRound(game.round);
        const deck = shuffle(makeDeck(), game.rng);
        for (let i = 0; i < 4; i += 1) game.hands[i] = sortHand(deck.slice(i * 13, i * 13 + 13));
        game.phase = 'passing';
        if (game.passDirection === 'hold') beginPlay(game);
        return { direction: game.passDirection, leader: game.leader };
    }

    function startMatch(game) {
        game.scores = [0, 0, 0, 0];
        game.round = 0;
        game.matchWinner = null;
        game.roundScores = null;
        return startRound(game);
    }

    function submitPass(game, player, cards) {
        if (game.phase !== 'passing') return { ok: false, reason: 'phase' };
        if (!Number.isInteger(player) || player < 0 || player > 3) return { ok: false, reason: 'player' };
        if (!Array.isArray(cards) || cards.length !== 3) return { ok: false, reason: 'count' };
        if (new Set(cards).size !== 3) return { ok: false, reason: 'duplicate' };
        if (!cards.every((card) => game.hands[player].includes(card))) return { ok: false, reason: 'card' };
        game.passes[player] = cards.slice();
        if (game.passes.every(Boolean)) {
            applyPasses(game);
            return { ok: true, complete: true };
        }
        return { ok: true, complete: false };
    }

    function applyPasses(game) {
        const hands = game.hands.map((hand) => hand.slice());
        const incoming = [[], [], [], []];
        for (let player = 0; player < 4; player += 1) {
            const cards = game.passes[player] || [];
            const target = passTarget(player, game.passDirection);
            cards.forEach((card) => {
                const at = hands[player].indexOf(card);
                if (at >= 0) {
                    hands[player].splice(at, 1);
                    incoming[target].push(card);
                }
            });
        }
        game.hands = hands.map((hand, player) => sortHand(hand.concat(incoming[player])));
        beginPlay(game);
    }

    function currentWinner(trick) {
        if (!trick.length) return null;
        const lead = suitOf(trick[0].card);
        let winner = trick[0];
        for (let i = 1; i < trick.length; i += 1) {
            const entry = trick[i];
            if (suitOf(entry.card) === lead && rankValue(entry.card) > rankValue(winner.card)) winner = entry;
        }
        return winner;
    }

    function trickPoints(trick) {
        return trick.reduce((total, entry) => total
            + (isHeart(entry.card) ? 1 : 0)
            + (isQueenSpades(entry.card) ? 13 : 0), 0);
    }

    function safeFirstTrick(cards) {
        const safe = cards.filter((card) => !isHeart(card) && !isQueenSpades(card));
        return safe.length ? safe : cards.slice();
    }

    function legalPlays(game, player) {
        if (game.phase !== 'playing' || game.turn !== player) return [];
        const hand = game.hands[player] || [];
        if (!hand.length) return [];
        if (!game.trick.length) {
            let legal = hand.filter((card) => !isHeart(card) || game.heartsBroken);
            if (game.trickCount === 0) legal = safeFirstTrick(legal);
            return legal.length ? legal : hand.slice();
        }
        const lead = suitOf(game.trick[0].card);
        let legal = hand.filter((card) => suitOf(card) === lead);
        if (!legal.length) legal = hand.slice();
        if (game.trickCount === 0) legal = safeFirstTrick(legal);
        return legal;
    }

    function finishRound(game) {
        const raw = game.roundPoints.slice();
        const shooter = raw.indexOf(26);
        const points = shooter >= 0 ? raw.map((value, player) => player === shooter ? 0 : 26) : raw;
        game.roundScores = { points, raw, shooter: shooter >= 0 ? shooter : null };
        for (let i = 0; i < 4; i += 1) game.scores[i] += points[i];
        game.phase = 'round-over';
        if (Math.max(...game.scores) >= game.target) {
            game.matchWinner = game.scores.indexOf(Math.min(...game.scores));
            game.phase = 'match-over';
        }
        return game.roundScores;
    }

    function playCard(game, player, card) {
        if (game.phase !== 'playing') return { ok: false, reason: 'phase' };
        if (game.turn !== player) return { ok: false, reason: 'turn' };
        if (!game.hands[player].includes(card)) return { ok: false, reason: 'card' };
        if (!legalPlays(game, player).includes(card)) return { ok: false, reason: 'illegal' };

        const hand = game.hands[player];
        hand.splice(hand.indexOf(card), 1);
        if (isHeart(card)) game.heartsBroken = true;
        game.trick.push({ player, card });

        if (game.trick.length < 4) {
            game.turn = (player + 1) % 4;
            return { ok: true, trickComplete: false, player, card };
        }

        const winner = currentWinner(game.trick);
        const points = trickPoints(game.trick);
        game.roundPoints[winner.player] += points;
        game.lastTrick = {
            cards: game.trick.slice(),
            winner: winner.player,
            points,
            lead: suitOf(game.trick[0].card)
        };
        game.trick = [];
        game.trickCount += 1;
        game.leader = winner.player;
        game.turn = winner.player;

        const roundOver = game.hands.every((h) => h.length === 0);
        if (roundOver) finishRound(game);
        return {
            ok: true,
            trickComplete: true,
            winner: winner.player,
            points,
            trickCount: game.trickCount,
            roundOver,
            matchOver: game.phase === 'match-over',
            roundScores: game.roundScores,
            lastTrick: game.lastTrick
        };
    }

    function nextRound(game) {
        if (game.phase !== 'round-over') return null;
        return startRound(game);
    }

    // ------------------------------------------------------------------ AI
    function passDanger(card) {
        if (card === 'QS') return 100;
        const suit = suitOf(card);
        const value = rankValue(card);
        if (suit === 'S') return 30 + value * 2.2;
        if (suit === 'H') return 24 + value * 1.8;
        return value * 1.1;
    }

    function choosePass(game, player) {
        const hand = game.hands[player] || [];
        return hand.slice().sort((a, b) => passDanger(b) - passDanger(a)).slice(0, 3);
    }

    function leadChoice(game, legal) {
        return legal.slice().sort((a, b) => {
            const score = (card) => {
                let value = rankValue(card) * 0.6;
                if (card === 'QS') value += 100;
                if (isHeart(card)) value += game.heartsBroken ? 10 : 26;
                const length = game.hands[game.turn].filter((c) => suitOf(c) === suitOf(card)).length;
                if (length <= 2) value -= 5;
                return value;
            };
            return score(a) - score(b);
        })[0];
    }

    function followChoice(game, legal) {
        const lead = suitOf(game.trick[0].card);
        const winner = currentWinner(game.trick);
        const points = trickPoints(game.trick);
        const follows = legal.filter((card) => suitOf(card) === lead);

        // Void: give the trick's points away if possible, otherwise shed the
        // highest card. The queen of spades is always the first card to leave.
        if (!follows.length) {
            const queen = legal.find((card) => card === 'QS');
            if (queen) return queen;
            const hearts = legal.filter(isHeart).sort((a, b) => rankValue(b) - rankValue(a));
            if (hearts.length) return hearts[0];
            return legal.slice().sort((a, b) => rankValue(b) - rankValue(a))[0];
        }

        const loses = follows.filter((card) => rankValue(card) < rankValue(winner.card));
        const wins = follows.filter((card) => rankValue(card) > rankValue(winner.card));
        const high = (list) => list.slice().sort((a, b) => rankValue(b) - rankValue(a))[0];
        const low = (list) => list.slice().sort((a, b) => rankValue(a) - rankValue(b))[0];

        if (points > 0) {
            if (loses.length) return high(loses);
            return low(follows);
        }
        if (wins.length) return low(wins);
        return high(loses.length ? loses : follows);
    }

    function choosePlay(game, player) {
        const legal = legalPlays(game, player);
        if (!legal.length) return null;
        if (!game.trick.length) return leadChoice(game, legal);
        return followChoice(game, legal);
    }

    return {
        SUITS,
        RANKS,
        SUIT_GLYPH,
        SUIT_NAME,
        DEFAULT_NAMES,
        TARGET,
        rankOf,
        suitOf,
        rankValue,
        isHeart,
        isQueenSpades,
        cardLabel,
        sortHand,
        makeDeck,
        directionForRound,
        passTarget,
        passDirectionLabel,
        createGame,
        startMatch,
        startRound,
        beginPlay,
        submitPass,
        applyPasses,
        legalPlays,
        playCard,
        finishRound,
        nextRound,
        currentWinner,
        trickPoints,
        choosePass,
        choosePlay
    };
});
