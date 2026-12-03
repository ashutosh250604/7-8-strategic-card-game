/*
 * table-session.js - local save/resume and the collection match history.
 *
 * Every table keeps one checkpoint of a settled turn in localStorage, the same
 * way 7-8 does: a reload cannot lose a live match. The table controller owns
 * the state shape and its validation; this module only stores the envelope and
 * supplies the shared history list.
 *
 * History is presentation data only. It never feeds the AI, a rule or a score.
 */
(function () {
    'use strict';

    const SAVE_KEYS = Object.freeze({
        gin: '78-gin-save-v1',
        kaali: '78-kaali-save-v1'
    });
    const HISTORY_KEY = '78-table-history-v1';
    const HISTORY_LIMIT = 8;
    const GAMES = ['gin', 'kaali'];
    const GAME_NAME = { gin: 'Gin Rummy', kaali: 'Kaali Ki Begum' };

    function clear(table) {
        const key = SAVE_KEYS[table];
        if (!key) return;
        try { localStorage.removeItem(key); } catch (e) { /* storage unavailable */ }
    }

    function save(table, snapshot) {
        const key = SAVE_KEYS[table];
        if (!key) return false;
        if (!snapshot) {
            clear(table);
            return false;
        }
        try {
            localStorage.setItem(key, JSON.stringify({ v: 1, savedAt: Date.now(), state: snapshot }));
            return true;
        } catch (e) {
            // Private mode or a full quota: the session still plays, it just
            // will not survive a reload.
            return false;
        }
    }

    function load(table, parse) {
        const key = SAVE_KEYS[table];
        if (!key || typeof parse !== 'function') return null;
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return null;
            const envelope = JSON.parse(raw);
            if (!envelope || envelope.v !== 1 || !envelope.state) {
                clear(table);
                return null;
            }
            const state = parse(envelope.state);
            if (!state) clear(table);
            return state;
        } catch (e) {
            clear(table);
            return null;
        }
    }

    function watch(persist) {
        if (typeof persist !== 'function') return;
        window.addEventListener('pagehide', persist);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') persist();
        });
    }

    // ------------------------------------------------------------------ history
    function cleanText(value, max) {
        return String(value == null ? '' : value)
            .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, max);
    }

    function normaliseEntry(value) {
        if (!value || typeof value !== 'object') return null;
        if (!GAMES.includes(value.game)) return null;
        if (value.result !== 'win' && value.result !== 'loss') return null;
        const id = cleanText(value.id, 80);
        if (!id) return null;
        const seats = value.game === 'gin' ? 2 : 4;
        if (!Array.isArray(value.scores) || value.scores.length !== seats) return null;
        const scores = value.scores.map(Number);
        if (!scores.every((score) => Number.isInteger(score) && score >= 0 && score <= 999)) return null;
        const rounds = Number(value.rounds);
        if (!Number.isInteger(rounds) || rounds < 1 || rounds > 99) return null;
        const names = Array.isArray(value.names)
            ? value.names.slice(0, seats).map((name) => cleanText(name, 16))
            : [];
        while (names.length < seats) names.push(names.length === 0 ? 'You' : `Seat ${names.length + 1}`);
        const playedAt = Number.isFinite(Number(value.playedAt)) && Number(value.playedAt) > 0
            ? Number(value.playedAt)
            : Date.now();
        return { id, game: value.game, result: value.result, scores, names, rounds, playedAt };
    }

    function read(game) {
        try {
            if (typeof localStorage === 'undefined') return [];
            const raw = localStorage.getItem(HISTORY_KEY);
            if (!raw) return [];
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed)) return [];
            const entries = parsed.map(normaliseEntry).filter(Boolean);
            return (GAMES.includes(game) ? entries.filter((entry) => entry.game === game) : entries)
                .slice(0, HISTORY_LIMIT);
        } catch (e) {
            return [];
        }
    }

    function add(value) {
        const entry = normaliseEntry(value);
        if (!entry) return read();
        try {
            if (typeof localStorage === 'undefined') return [entry];
            const existing = (() => {
                const raw = localStorage.getItem(HISTORY_KEY);
                const parsed = raw ? JSON.parse(raw) : [];
                return Array.isArray(parsed) ? parsed.map(normaliseEntry).filter(Boolean) : [];
            })();
            if (existing.some((item) => item.id === entry.id)) return existing;
            const entries = [entry, ...existing].slice(0, HISTORY_LIMIT);
            localStorage.setItem(HISTORY_KEY, JSON.stringify(entries));
            return entries;
        } catch (e) {
            return [entry];
        }
    }

    function summarize(entries) {
        const list = Array.isArray(entries) ? entries : [];
        const wins = list.filter((entry) => entry.result === 'win').length;
        return {
            played: list.length,
            wins,
            losses: list.length - wins,
            winRate: list.length ? Math.round((wins / list.length) * 100) : 0
        };
    }

    function shortDate(timestamp) {
        const date = new Date(timestamp);
        if (!Number.isFinite(date.getTime())) return '';
        return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(date);
    }

    function render(target, game) {
        if (!target) return [];
        const entries = read(game);
        target.replaceChildren();
        if (!entries.length) {
            const empty = document.createElement('p');
            empty.className = 'club-matches-empty';
            empty.textContent = 'No finished matches yet. Complete one and it will appear here.';
            target.appendChild(empty);
            return entries;
        }
        const list = document.createElement('ol');
        list.className = 'club-matches-list';
        list.setAttribute('aria-label', 'Recent finished matches, newest first');
        entries.forEach((entry) => {
            const item = document.createElement('li');
            item.className = `club-match ${entry.result === 'win' ? 'is-win' : 'is-loss'}`;
            const outcome = document.createElement('span');
            outcome.className = 'club-match-outcome';
            outcome.textContent = entry.result === 'win' ? 'W' : 'L';
            outcome.setAttribute('aria-hidden', 'true');
            const copy = document.createElement('span');
            copy.className = 'club-match-copy';
            const title = document.createElement('b');
            title.textContent = GAME_NAME[entry.game];
            const score = document.createElement('span');
            score.textContent = entry.names
                .map((name, index) => `${index === 0 ? 'You' : name} ${entry.scores[index]}`)
                .join(' · ');
            const meta = document.createElement('em');
            meta.textContent = `${entry.rounds} ${entry.rounds === 1 ? 'round' : 'rounds'} · ${shortDate(entry.playedAt)}`;
            copy.append(title, score, meta);
            item.setAttribute('aria-label', `${entry.result === 'win' ? 'Win' : 'Loss'} at ${GAME_NAME[entry.game]}, ${score}, ${entry.rounds} rounds, ${shortDate(entry.playedAt)}`);
            item.append(outcome, copy);
            list.appendChild(item);
        });
        target.appendChild(list);
        return entries;
    }

    window.TableSession = { keys: SAVE_KEYS, save, load, clear, watch };
    window.TableHistory = {
        key: HISTORY_KEY,
        limit: HISTORY_LIMIT,
        read,
        add,
        summarize,
        render,
        gameName: (game) => GAME_NAME[game] || ''
    };
})();
