/*
 * profile.js - the local player profile, coin wallet and deck collection.
 *
 * Everything here stays on this device: no account, no network, no analytics.
 * The store is deliberately defensive, like settings.js and match-history.js:
 * malformed or outdated values fall back to defaults instead of breaking the
 * table. Coins have no real-money value and never affect the rules.
 */
(function () {
    'use strict';

    const STORAGE_KEY = '78-profile-v1';
    const HISTORY_KEY = '78-match-history-v1';
    const MAX_RECORDED = 120;
    const BASE_REWARD = { easy: 60, medium: 100, hard: 160 };
    const TARGET_BONUS = { 3: 0, 5: 40, 7: 80 };
    const DAILY_BONUS = 40;
    const DAILY_CLAIM = 25;
    const STREAK_BONUS = 30;
    const STREAK_EVERY = 3;
    // A finished match at the two collection tables pays a flat win reward.
    // The 7-8 table keeps its difficulty and target bonuses above.
    const TABLE_REWARD = Object.freeze({ gin: 100, kaali: 120 });

    const DECKS = Object.freeze([
        Object.freeze({ id: 'ivory', name: 'Classic Ivory', price: 0, blurb: 'Emerald felt, ivory cards and warm gold. The table as it was built.' }),
        Object.freeze({ id: 'midnight', name: 'Midnight Emerald', price: 450, blurb: 'Near-black green, a silver edge and pale ivory faces.' }),
        Object.freeze({ id: 'rosewood', name: 'Rosewood', price: 700, blurb: 'Oxblood and walnut, lit by a rose-gold edge.' }),
        Object.freeze({ id: 'monsoon', name: 'Monsoon Blue', price: 950, blurb: 'Indigo and teal felt with pale-gold detail.' }),
        Object.freeze({ id: 'marigold', name: 'Royal Marigold', price: 1200, blurb: 'Saffron and ink, finished in rich gold.' })
    ]);
    const DECK_IDS = DECKS.map((deck) => deck.id);
    const DIFFICULTIES = ['easy', 'medium', 'hard'];
    const TARGETS = [3, 5, 7];

    const DEFAULTS = Object.freeze({
        name: 'You',
        matches: 0,
        wins: 0,
        losses: 0,
        trumps: 0,
        streak: 0,
        bestStreak: 0,
        coinsEarned: 0,
        balance: 0,
        owned: ['ivory'],
        equipped: 'ivory',
        lastWinDay: null,
        lastClaimDay: null,
        recorded: [],
        seeded: false
    });

    const count = (value) => {
        const n = Number(value);
        return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    };

    function cleanName(value) {
        const text = String(value == null ? '' : value)
            .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 16);
        return text || DEFAULTS.name;
    }

    function ownedDecks(value) {
        const list = Array.isArray(value) ? value : [];
        const owned = DECK_IDS.filter((id) => list.includes(id) || id === 'ivory');
        return owned.length ? owned : ['ivory'];
    }

    function normalise(raw) {
        const out = { ...DEFAULTS, owned: ['ivory'], recorded: [] };
        if (!raw || typeof raw !== 'object') return out;

        out.name = cleanName(raw.name);
        out.wins = count(raw.wins);
        out.losses = count(raw.losses);
        out.matches = Math.max(count(raw.matches), out.wins + out.losses);
        out.trumps = count(raw.trumps);
        out.streak = Math.min(count(raw.streak), out.wins);
        out.bestStreak = Math.max(count(raw.bestStreak), out.streak);
        out.coinsEarned = count(raw.coinsEarned);
        out.balance = count(raw.balance);
        out.owned = ownedDecks(raw.owned);
        out.equipped = out.owned.includes(raw.equipped) ? raw.equipped : 'ivory';
        out.lastWinDay = typeof raw.lastWinDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastWinDay)
            ? raw.lastWinDay
            : null;
        out.lastClaimDay = typeof raw.lastClaimDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastClaimDay)
            ? raw.lastClaimDay
            : null;
        out.recorded = Array.isArray(raw.recorded)
            ? raw.recorded.filter((id) => typeof id === 'string' && id.length > 0 && id.length <= 80).slice(0, MAX_RECORDED)
            : [];
        out.seeded = raw.seeded === true;
        return out;
    }

    function read() {
        try {
            if (typeof localStorage === 'undefined') return { ...DEFAULTS, owned: ['ivory'], recorded: [] };
            const raw = localStorage.getItem(STORAGE_KEY);
            return normalise(raw ? JSON.parse(raw) : null);
        } catch (e) {
            return { ...DEFAULTS, owned: ['ivory'], recorded: [] };
        }
    }

    let current = read();

    function persist() {
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
                return true;
            }
        } catch (e) {
            // Private mode, a full quota or file:// with storage disabled. The
            // session still works; the profile simply will not survive a reload.
        }
        return false;
    }

    function announce() {
        if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            document.dispatchEvent(new CustomEvent('tableprofile:change', { detail: get() }));
        }
    }

    function applyDeck() {
        if (typeof document !== 'undefined' && document.documentElement) {
            document.documentElement.dataset.deck = current.equipped;
        }
    }

    function get() {
        return {
            name: current.name,
            matches: current.matches,
            wins: current.wins,
            losses: current.losses,
            winRate: current.matches ? Math.round((current.wins / current.matches) * 100) : 0,
            streak: current.streak,
            bestStreak: current.bestStreak,
            trumps: current.trumps,
            coinsEarned: current.coinsEarned,
            balance: current.balance,
            owned: current.owned.slice(),
            equipped: current.equipped,
            lastWinDay: current.lastWinDay,
            lastClaimDay: current.lastClaimDay,
            seeded: current.seeded
        };
    }

    function deckById(id) {
        return DECKS.find((deck) => deck.id === id) || DECKS[0];
    }

    function dayKey(timestamp) {
        const date = new Date(Number.isFinite(Number(timestamp)) ? Number(timestamp) : Date.now());
        if (!Number.isFinite(date.getTime())) return dayKey(Date.now());
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    /*
     * Seed the all-time counters once from the existing eight-match history, so
     * a player who was already at the table does not start at zero. This only
     * copies facts that already happened; it does not mint coins for old wins.
     */
    function seedFromHistory() {
        if (current.seeded) return 0;
        let entries = [];
        try {
            if (typeof localStorage !== 'undefined') {
                const raw = localStorage.getItem(HISTORY_KEY);
                const parsed = raw ? JSON.parse(raw) : [];
                if (Array.isArray(parsed)) entries = parsed;
            }
        } catch (e) {
            entries = [];
        }
        let matches = 0;
        let wins = 0;
        let losses = 0;
        let trumps = 0;
        let streak = 0;
        let best = 0;
        // Stored newest first; the streak reads in the order it was played.
        entries.slice().reverse().forEach((entry) => {
            if (!entry || typeof entry !== 'object') return;
            if (entry.result !== 'win' && entry.result !== 'loss') return;
            matches += 1;
            if (entry.result === 'win') {
                wins += 1;
                streak += 1;
                best = Math.max(best, streak);
            } else {
                losses += 1;
                streak = 0;
            }
            trumps += Array.isArray(entry.trumps) ? entry.trumps.length : 0;
        });
        current.matches = Math.max(current.matches, matches);
        current.wins = Math.max(current.wins, wins);
        current.losses = Math.max(current.losses, losses);
        current.trumps = Math.max(current.trumps, trumps);
        current.streak = Math.max(current.streak, streak);
        current.bestStreak = Math.max(current.bestStreak, best, current.streak);
        current.seeded = true;
        persist();
        return matches;
    }

    function normaliseMatch(value) {
        if (!value || typeof value !== 'object') return null;
        if (value.result !== 'win' && value.result !== 'loss') return null;
        if (!DIFFICULTIES.includes(value.difficulty)) return null;
        if (!TARGETS.includes(Number(value.target))) return null;
        const id = typeof value.id === 'string' ? value.id.trim().slice(0, 80) : '';
        if (!id) return null;
        const playedAt = Number.isFinite(Number(value.playedAt)) && Number(value.playedAt) > 0 ? Number(value.playedAt) : Date.now();
        return {
            id,
            result: value.result,
            difficulty: value.difficulty,
            target: Number(value.target),
            playedAt,
            trumps: Array.isArray(value.trumps) ? Math.min(value.trumps.length, 24) : 0
        };
    }

    function normaliseTableMatch(value) {
        if (!value || typeof value !== 'object') return null;
        if (value.result !== 'win' && value.result !== 'loss') return null;
        if (!Object.prototype.hasOwnProperty.call(TABLE_REWARD, value.game)) return null;
        const id = typeof value.id === 'string' ? value.id.trim().slice(0, 80) : '';
        if (!id) return null;
        const playedAt = Number.isFinite(Number(value.playedAt)) && Number(value.playedAt) > 0 ? Number(value.playedAt) : Date.now();
        return { id, result: value.result, game: value.game, playedAt, trumps: 0 };
    }

    /*
     * Record one finished match and pay a win once. The match id is the wallet's
     * dedupe key: a re-render or a repeated call cannot pay the same match twice.
     * Both the 7-8 rules and the collection tables settle through this path so
     * wins, streaks and the daily first-win bonus stay consistent everywhere.
     */
    function settleMatch(match, base, targetBonus) {
        if (current.recorded.includes(match.id)) {
            return { ok: true, duplicate: true, reward: null, profile: get() };
        }

        current.matches += 1;
        current.trumps += match.trumps;
        if (match.result === 'win') {
            current.wins += 1;
            current.streak += 1;
            current.bestStreak = Math.max(current.bestStreak, current.streak);
        } else {
            current.losses += 1;
            current.streak = 0;
        }

        let reward = null;
        if (match.result === 'win') {
            const day = dayKey(match.playedAt);
            const dailyBonus = current.lastWinDay === day ? 0 : DAILY_BONUS;
            const streakBonus = current.streak % STREAK_EVERY === 0 ? STREAK_BONUS : 0;
            const total = base + targetBonus + dailyBonus + streakBonus;
            current.lastWinDay = day;
            current.balance += total;
            current.coinsEarned += total;
            reward = {
                base,
                targetBonus,
                dailyBonus,
                streakBonus,
                total,
                balance: current.balance,
                streak: current.streak
            };
        }

        current.recorded.unshift(match.id);
        current.recorded = current.recorded.slice(0, MAX_RECORDED);
        persist();
        announce();
        return { ok: true, duplicate: false, reward, profile: get() };
    }

    function recordMatch(value) {
        const match = normaliseMatch(value);
        if (!match) return { ok: false, duplicate: false, reward: null, profile: get() };
        return settleMatch(match, BASE_REWARD[match.difficulty], TARGET_BONUS[match.target]);
    }

    /*
     * Gin Rummy and Kaali Ki Begum finish a match rather than a 3/5/7-point
     * target, so they have their own small validator and a flat win reward.
     * Everything else, including duplicate protection, is shared with 7-8.
     */
    function recordTableMatch(value) {
        const match = normaliseTableMatch(value);
        if (!match) return { ok: false, duplicate: false, reward: null, profile: get() };
        const result = settleMatch(match, TABLE_REWARD[match.game], 0);
        if (result.reward) result.reward.game = match.game;
        return result;
    }

    // One local bonus a day. It is a reason to return, not a purchase path.
    function claimDaily(timestamp) {
        const day = dayKey(timestamp);
        if (current.lastClaimDay === day) {
            return { ok: false, reason: 'claimed', amount: 0, day, profile: get() };
        }
        current.lastClaimDay = day;
        current.balance += DAILY_CLAIM;
        current.coinsEarned += DAILY_CLAIM;
        persist();
        announce();
        return { ok: true, amount: DAILY_CLAIM, balance: current.balance, day, profile: get() };
    }

    function buyDeck(id) {
        const deck = DECKS.find((entry) => entry.id === id);
        if (!deck) return { ok: false, reason: 'unknown', profile: get() };
        if (current.owned.includes(id)) return { ok: false, reason: 'owned', profile: get() };
        if (current.balance < deck.price) {
            return { ok: false, reason: 'funds', needed: deck.price - current.balance, profile: get() };
        }
        current.balance -= deck.price;
        current.owned = ownedDecks([...current.owned, id]);
        current.equipped = id;
        persist();
        applyDeck();
        announce();
        return { ok: true, deck, reward: null, profile: get() };
    }

    function equipDeck(id) {
        if (!current.owned.includes(id)) return { ok: false, reason: 'locked', profile: get() };
        current.equipped = id;
        persist();
        applyDeck();
        announce();
        return { ok: true, deck: deckById(id), profile: get() };
    }

    function rename(value) {
        current.name = cleanName(value);
        persist();
        announce();
        return current.name;
    }

    function reset() {
        current = { ...DEFAULTS, owned: ['ivory'], recorded: [] };
        persist();
        applyDeck();
        announce();
        return get();
    }

    // Seed once at load, then paint the chosen deck before the first table is
    // drawn (this file is loaded in <head> so a reload cannot flash the default).
    seedFromHistory();
    applyDeck();

    window.TableProfile = {
        STORAGE_KEY,
        HISTORY_KEY,
        DECKS,
        DECK_IDS,
        DEFAULTS,
        DAILY_CLAIM,
        TABLE_REWARD,
        get,
        deckById,
        dayKey,
        cleanName,
        normalise,
        recordMatch,
        recordTableMatch,
        claimDaily,
        buyDeck,
        equipDeck,
        rename,
        reset,
        seedFromHistory
    };
})();
