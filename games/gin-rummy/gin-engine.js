/*
 * gin-engine.js - the rules engine for Gin Rummy.
 *
 * Pure state and rules: no DOM, no audio, no timers. Two players, ten cards
 * each, draw/discard, runs and sets, knock at ten deadwood or less, gin bonus,
 * undercut, layoffs, and a match to 100. The AI only reads public information
 * (its own hand and the face-up discard).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.GinEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const SUITS = ['S', 'H', 'D', 'C'];
    const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    const SUIT_GLYPH = { S: '♠︎', H: '♥︎', D: '♦︎', C: '♣︎' };
    const SUIT_NAME = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' };
    const RANK_NAME = { A: 'ace', J: 'jack', Q: 'queen', K: 'king' };
    const TARGET = 100;
    const KNOCK_LIMIT = 10;

    const rankOf = (card) => card.slice(0, -1);
    const suitOf = (card) => card.slice(-1);
    const valueOf = (card) => {
        const rank = rankOf(card);
        if (rank === 'A') return 1;
        if (rank === 'J' || rank === 'Q' || rank === 'K') return 10;
        return Number(rank);
    };
    // Run adjacency is by rank order, not deadwood value: J-Q-K are consecutive
    // even though all three are worth ten points.
    const orderOf = (card) => RANKS.indexOf(rankOf(card)) + 1;
    const cardLabel = (card) => `${RANK_NAME[rankOf(card)] || rankOf(card)} of ${SUIT_NAME[suitOf(card)]}`;
    const sortCards = (cards) => cards.slice().sort((a, b) => {
        const suit = SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b));
        if (suit) return suit;
        return orderOf(a) - orderOf(b);
    });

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

    function combinations(items, size) {
        const out = [];
        function walk(start, picked) {
            if (picked.length === size) {
                out.push(picked.slice());
                return;
            }
            for (let i = start; i < items.length; i += 1) {
                picked.push(items[i]);
                walk(i + 1, picked);
                picked.pop();
            }
        }
        walk(0, []);
        return out;
    }

    // Every possible set and run in a hand, each with its bitmask. All sub-runs
    // are generated because a shorter run can free a card for a set.
    function meldCandidates(hand) {
        const out = [];
        const byRank = {};
        const bySuit = {};
        hand.forEach((card, index) => {
            (byRank[rankOf(card)] = byRank[rankOf(card)] || []).push({ card, index });
            (bySuit[suitOf(card)] = bySuit[suitOf(card)] || []).push({ card, index });
        });

        Object.values(byRank).forEach((group) => {
            if (group.length < 3) return;
            const sizes = group.length === 4 ? [3, 4] : [3];
            sizes.forEach((size) => {
                combinations(group, size).forEach((picked) => {
                    const mask = picked.reduce((total, entry) => total | (1 << entry.index), 0);
                    out.push({ cards: picked.map((entry) => entry.card), mask, type: 'set' });
                });
            });
        });

        Object.values(bySuit).forEach((group) => {
            const sorted = group.slice().sort((a, b) => orderOf(a.card) - orderOf(b.card));
            for (let start = 0; start < sorted.length; start += 1) {
                for (let end = start + 2; end < sorted.length; end += 1) {
                    let consecutive = true;
                    for (let i = start + 1; i <= end; i += 1) {
                        if (orderOf(sorted[i].card) !== orderOf(sorted[i - 1].card) + 1) {
                            consecutive = false;
                            break;
                        }
                    }
                    if (!consecutive) break;
                    const picked = sorted.slice(start, end + 1);
                    const mask = picked.reduce((total, entry) => total | (1 << entry.index), 0);
                    out.push({ cards: picked.map((entry) => entry.card), mask, type: 'run' });
                }
            }
        });
        return out;
    }

    // Optimal partition of a hand into disjoint melds and deadwood. Hand sizes
    // are at most eleven, so a memoised bitmask search is exact and cheap.
    function bestMeld(hand) {
        const cards = hand.slice();
        const n = cards.length;
        if (!n) return { melds: [], deadwood: [], deadwoodValue: 0 };
        const candidates = meldCandidates(cards);
        const memo = new Map();
        const full = (1 << n) - 1;

        function solve(mask) {
            if (mask === full) return { value: 0, melds: [], deadwood: [] };
            if (memo.has(mask)) return memo.get(mask);
            let first = 0;
            while (mask & (1 << first)) first += 1;

            const skip = solve(mask | (1 << first));
            let best = {
                value: valueOf(cards[first]) + skip.value,
                melds: skip.melds.slice(),
                deadwood: [cards[first]].concat(skip.deadwood)
            };

            candidates.forEach((candidate) => {
                if (!(candidate.mask & (1 << first))) return;
                if (candidate.mask & mask) return;
                const next = solve(mask | candidate.mask);
                const option = {
                    value: next.value,
                    melds: [{ cards: candidate.cards.slice(), type: candidate.type }].concat(next.melds),
                    deadwood: next.deadwood.slice()
                };
                if (option.value < best.value
                    || (option.value === best.value && option.deadwood.length < best.deadwood.length)) {
                    best = option;
                }
            });
            memo.set(mask, best);
            return best;
        }

        const result = solve(0);
        result.melds.sort((a, b) => (a.type === 'set' ? 0 : 1) - (b.type === 'set' ? 0 : 1));
        result.deadwood = sortCards(result.deadwood);
        return { melds: result.melds, deadwood: result.deadwood, deadwoodValue: result.value };
    }

    function deadwoodValue(hand) {
        return bestMeld(hand).deadwoodValue;
    }

    function canExtend(meld, card) {
        if (!meld.cards.length) return false;
        if (meld.type === 'set') {
            return meld.cards.length < 4
                && rankOf(card) === rankOf(meld.cards[0])
                && !meld.cards.includes(card);
        }
        if (suitOf(card) !== suitOf(meld.cards[0])) return false;
        const values = meld.cards.map(orderOf);
        return orderOf(card) === Math.min(...values) - 1 || orderOf(card) === Math.max(...values) + 1;
    }

    // The defender lays off every possible card onto the knocker's melds. The
    // remaining cards are deadwood at face value.
    function layOff(hand, melds) {
        const table = melds.map((meld) => ({ type: meld.type, cards: meld.cards.slice() }));
        const remaining = hand.slice();
        const laidOff = [];
        let changed = true;
        while (changed) {
            changed = false;
            for (let i = 0; i < remaining.length; i += 1) {
                const card = remaining[i];
                for (let m = 0; m < table.length; m += 1) {
                    if (canExtend(table[m], card)) {
                        table[m].cards.push(card);
                        table[m].cards = sortCards(table[m].cards);
                        laidOff.push(card);
                        remaining.splice(i, 1);
                        i -= 1;
                        changed = true;
                        break;
                    }
                }
            }
        }
        return {
            laidOff,
            deadwood: sortCards(remaining),
            deadwoodValue: remaining.reduce((total, card) => total + valueOf(card), 0)
        };
    }

    function createGame(options) {
        const opts = options || {};
        const names = Array.isArray(opts.names) ? opts.names.slice(0, 2) : [];
        while (names.length < 2) names.push(names.length === 0 ? 'You' : 'Anne');
        return {
            names,
            scores: [0, 0],
            round: 0,
            target: opts.target || TARGET,
            phase: 'idle',
            hands: [[], []],
            stock: [],
            discard: [],
            turn: null,
            dealer: null,
            starter: null,
            roundResult: null,
            matchWinner: null,
            rng: typeof opts.rng === 'function' ? opts.rng : Math.random
        };
    }

    function finishDraw(game) {
        game.phase = 'round-over';
        game.turn = null;
        game.roundResult = {
            draw: true,
            reason: 'stock',
            points: [0, 0],
            knocker: null,
            gin: false,
            undercut: false,
            knockerMelds: [],
            knockerDeadwood: null,
            opponentDeadwood: null,
            layoffs: [],
            opponentDeadwoodCards: []
        };
        return game.roundResult;
    }

    function startRound(game) {
        game.round += 1;
        game.phase = 'draw';
        game.roundResult = null;
        game.matchWinner = null;
        game.turn = game.round % 2 === 1 ? 0 : 1;
        game.starter = game.turn;
        game.dealer = 1 - game.turn;
        const deck = shuffle(makeDeck(), game.rng);
        game.hands = [sortCards(deck.slice(0, 10)), sortCards(deck.slice(10, 20))];
        game.discard = [deck[20]];
        game.stock = deck.slice(21);
        game.pending = null;
        return { starter: game.starter, dealer: game.dealer };
    }

    function startMatch(game) {
        game.scores = [0, 0];
        game.round = 0;
        game.matchWinner = null;
        game.roundResult = null;
        return startRound(game);
    }

    function drawFromStock(game, player) {
        if (game.phase !== 'draw' || game.turn !== player) return { ok: false, reason: 'phase' };
        if (!game.stock.length) {
            finishDraw(game);
            return { ok: true, draw: true, roundOver: true };
        }
        const card = game.stock.pop();
        game.hands[player].push(card);
        game.hands[player] = sortCards(game.hands[player]);
        game.phase = 'discard';
        return { ok: true, card, stock: game.stock.length };
    }

    function takeDiscard(game, player) {
        if (game.phase !== 'draw' || game.turn !== player) return { ok: false, reason: 'phase' };
        if (!game.discard.length) return { ok: false, reason: 'empty' };
        const card = game.discard.pop();
        game.hands[player].push(card);
        game.hands[player] = sortCards(game.hands[player]);
        game.phase = 'discard';
        return { ok: true, card, discard: game.discard.length };
    }

    function canKnock(game, player, discardCard) {
        if (game.phase !== 'discard' || game.turn !== player) return { ok: false, reason: 'phase' };
        if (!game.hands[player].includes(discardCard)) return { ok: false, reason: 'card' };
        const after = game.hands[player].filter((card) => card !== discardCard);
        const melds = bestMeld(after);
        return {
            ok: melds.deadwoodValue <= KNOCK_LIMIT,
            reason: melds.deadwoodValue <= KNOCK_LIMIT ? null : 'deadwood',
            deadwood: melds.deadwoodValue,
            gin: melds.deadwoodValue === 0,
            melds
        };
    }

    function settleKnock(game, player, evaluation, discarded) {
        const opponent = 1 - player;
        const lay = layOff(game.hands[opponent], evaluation.melds);
        const knockerDeadwood = evaluation.deadwoodValue;
        const opponentDeadwood = lay.deadwoodValue;
        let knockerPoints = 0;
        let opponentPoints = 0;
        let undercut = false;
        const gin = knockerDeadwood === 0;

        if (gin) {
            knockerPoints = 25 + opponentDeadwood;
        } else if (opponentDeadwood <= knockerDeadwood) {
            undercut = true;
            opponentPoints = 25 + (knockerDeadwood - opponentDeadwood);
        } else {
            knockerPoints = opponentDeadwood - knockerDeadwood;
        }

        game.scores[player] += knockerPoints;
        game.scores[opponent] += opponentPoints;
        game.phase = 'round-over';
        game.turn = null;
        game.roundResult = {
            draw: false,
            reason: undercut ? 'undercut' : gin ? 'gin' : 'knock',
            knocker: player,
            gin,
            undercut,
            discarded,
            points: [knockerPoints, opponentPoints],
            knockerDeadwood,
            opponentDeadwood,
            knockerMelds: evaluation.melds,
            knockerDeadwoodCards: evaluation.deadwood,
            layoffs: lay.laidOff,
            opponentDeadwoodCards: lay.deadwood
        };

        if (Math.max(game.scores[0], game.scores[1]) >= game.target) {
            game.matchWinner = game.scores[0] >= game.scores[1] ? 0 : 1;
            game.phase = 'match-over';
        }
        return game.roundResult;
    }

    function discard(game, player, card, options) {
        const knock = !!(options && options.knock);
        if (game.phase !== 'discard' || game.turn !== player) return { ok: false, reason: 'phase' };
        if (!game.hands[player].includes(card)) return { ok: false, reason: 'card' };
        if (knock) {
            const check = canKnock(game, player, card);
            if (!check.ok) return { ok: false, reason: check.reason, deadwood: check.deadwood };
            game.hands[player].splice(game.hands[player].indexOf(card), 1);
            game.hands[player] = sortCards(game.hands[player]);
            game.discard.push(card);
            const result = settleKnock(game, player, check.melds, card);
            return { ok: true, knock: true, roundOver: true, result, matchOver: game.phase === 'match-over' };
        }

        game.hands[player].splice(game.hands[player].indexOf(card), 1);
        game.hands[player] = sortCards(game.hands[player]);
        game.discard.push(card);
        if (game.stock.length <= 2) {
            const result = finishDraw(game);
            return { ok: true, roundOver: true, draw: true, result };
        }
        game.turn = 1 - player;
        game.phase = 'draw';
        return { ok: true, card, turn: game.turn, stock: game.stock.length };
    }

    function nextRound(game) {
        if (game.phase !== 'round-over') return null;
        return startRound(game);
    }

    // ------------------------------------------------------------------ AI
    function bestAfterDiscard(hand) {
        let best = null;
        hand.forEach((card, index) => {
            const after = hand.slice();
            after.splice(index, 1);
            const melds = bestMeld(after);
            if (!best
                || melds.deadwoodValue < best.deadwoodValue
                || (melds.deadwoodValue === best.deadwoodValue && valueOf(card) > valueOf(best.card))) {
                best = { card, ...melds };
            }
        });
        return best;
    }

    function chooseDraw(game, player) {
        const current = bestMeld(game.hands[player]);
        const top = game.discard[game.discard.length - 1];
        if (top) {
            const trial = game.hands[player].concat(top);
            const best = bestAfterDiscard(trial);
            if (best && best.deadwoodValue < current.deadwoodValue) {
                return { action: 'take', card: top, deadwood: best.deadwoodValue };
            }
        }
        return { action: 'stock' };
    }

    function chooseDiscard(game, player) {
        const best = bestAfterDiscard(game.hands[player]);
        return {
            action: best.deadwoodValue <= KNOCK_LIMIT ? 'knock' : 'discard',
            card: best.card,
            deadwood: best.deadwoodValue,
            gin: best.deadwoodValue === 0,
            melds: best.melds
        };
    }

    return {
        SUITS,
        RANKS,
        SUIT_GLYPH,
        SUIT_NAME,
        TARGET,
        KNOCK_LIMIT,
        rankOf,
        suitOf,
        valueOf,
        orderOf,
        cardLabel,
        sortCards,
        makeDeck,
        bestMeld,
        deadwoodValue,
        layOff,
        createGame,
        startMatch,
        startRound,
        drawFromStock,
        takeDiscard,
        canKnock,
        discard,
        nextRound,
        chooseDraw,
        chooseDiscard
    };
});
