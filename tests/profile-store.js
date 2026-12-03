'use strict';
/*
 * Profile, wallet and store logic (dev only, no browser).
 *
 * Loads profile.js in a vm with a fake localStorage so the arithmetic and
 * validation can be checked without a layout or a server.
 *
 *   node profile-store.js
 */
const path = require('path');
const fs = require('fs');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'profile.js'), 'utf8');
let checks = 0;
const problems = [];

function check(label, condition, detail) {
    checks += 1;
    if (condition) {
        console.log(`ok - ${label}`);
    } else {
        console.log(`FAIL - ${label}${detail === undefined ? '' : ': ' + JSON.stringify(detail)}`);
        problems.push(label);
    }
}

function makeStorage() {
    const values = new Map();
    return {
        getItem: (key) => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => { values.set(key, String(value)); },
        removeItem: (key) => { values.delete(key); },
        clear: () => values.clear(),
        dump: () => Object.fromEntries(values)
    };
}

function load(options = {}) {
    const storage = options.storage || makeStorage();
    if (options.profile !== undefined) storage.setItem('78-profile-v1', JSON.stringify(options.profile));
    if (options.history !== undefined) storage.setItem('78-match-history-v1', JSON.stringify(options.history));
    const events = [];
    const context = {
        console,
        Date,
        Math,
        JSON,
        Number,
        String,
        Array,
        Object,
        localStorage: storage,
        document: {
            documentElement: { dataset: {} },
            dispatchEvent: (event) => events.push(event)
        },
        CustomEvent: function CustomEvent(type, init) {
            this.type = type;
            this.detail = init && init.detail;
        }
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(source, context, { filename: 'profile.js' });
    return { api: context.TableProfile, storage, events, context };
}

const day = (month, date, hour = 12) => new Date(2026, month - 1, date, hour, 0, 0, 0).getTime();
const profileFor = (patch = {}) => ({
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
    recorded: [],
    seeded: true,
    ...patch
});

// ---------------------------------------------------------------- defaults
{
    const { api, context } = load();
    const p = api.get();
    check('a fresh profile starts at zero with the classic deck',
        p.name === 'You' && p.matches === 0 && p.balance === 0 && p.equipped === 'ivory' &&
        p.owned.join(',') === 'ivory' && p.winRate === 0 && p.seeded, p);
    check('the default deck is painted on the document before the table renders',
        context.document.documentElement.dataset.deck === 'ivory', context.document.documentElement.dataset);
    check('the catalogue has five decks with the approved prices',
        api.DECKS.length === 5 &&
        api.DECKS.map((deck) => `${deck.id}:${deck.price}`).join(',') === 'ivory:0,midnight:450,rosewood:700,monsoon:950,marigold:1200',
        api.DECKS);
}

// ------------------------------------------------------------- history seed
{
    const history = [
        { result: 'loss', playerScore: 1, computerScore: 3, target: 3, difficulty: 'medium', trumps: [] },
        { result: 'win', playerScore: 3, computerScore: 1, target: 3, difficulty: 'medium', trumps: [{ suit: 'hearts' }, { suit: 'spades' }] },
        { result: 'win', playerScore: 5, computerScore: 2, target: 5, difficulty: 'hard', trumps: [{ suit: 'clubs' }] }
    ];
    const first = load({ history });
    const p = first.api.get();
    check('the eight-match history seeds all-time counters once',
        p.matches === 3 && p.wins === 2 && p.losses === 1 && p.trumps === 3 &&
        p.bestStreak === 2 && p.streak === 0 && p.seeded, p);
    check('seeding old matches never prints coins', p.balance === 0 && p.coinsEarned === 0, p);
    const second = load({ storage: first.storage, history });
    check('a reload does not seed the same history twice',
        second.api.get().matches === 3 && second.api.get().wins === 2, second.api.get());
}

// ------------------------------------------------------ rewards and streaks
{
    const { api } = load({ profile: profileFor() });
    const first = api.recordMatch({
        id: 'match-1', result: 'win', difficulty: 'medium', target: 3, playedAt: day(1, 10, 10), trumps: [{ suit: 'hearts' }]
    });
    check('a Medium win pays 100 plus the first win of the day',
        first.ok && !first.duplicate && first.reward.base === 100 && first.reward.dailyBonus === 40 &&
        first.reward.total === 140 && first.reward.balance === 140, first.reward);

    const second = api.recordMatch({
        id: 'match-2', result: 'win', difficulty: 'hard', target: 5, playedAt: day(1, 10, 11)
    });
    check('a Hard first-to-5 win pays 160 + 40 with no second daily bonus',
        second.reward.base === 160 && second.reward.targetBonus === 40 && second.reward.dailyBonus === 0 &&
        second.reward.streakBonus === 0 && second.reward.total === 200 && second.reward.balance === 340, second.reward);

    const third = api.recordMatch({
        id: 'match-3', result: 'win', difficulty: 'easy', target: 7, playedAt: day(1, 10, 12)
    });
    check('the third consecutive win pays its 30-coin bonus',
        third.reward.streak === 3 && third.reward.streakBonus === 30 && third.reward.base === 60 &&
        third.reward.targetBonus === 80 && third.reward.total === 170 && third.reward.balance === 510, third.reward);

    const fourth = api.recordMatch({
        id: 'match-4', result: 'win', difficulty: 'medium', target: 7, playedAt: day(2, 9)
    });
    check('a new day restores the first-win bonus and the streak continues',
        fourth.reward.dailyBonus === 40 && fourth.reward.streakBonus === 0 &&
        fourth.reward.total === 220 && fourth.reward.balance === 730, fourth.reward);

    const duplicate = api.recordMatch({
        id: 'match-3', result: 'win', difficulty: 'easy', target: 7, playedAt: day(1, 10, 12)
    });
    check('recording the same match id again pays nothing and changes no counter',
        duplicate.duplicate === true && duplicate.reward === null &&
        api.get().balance === 730 && api.get().matches === 4 && api.get().wins === 4, api.get());

    const loss = api.recordMatch({
        id: 'match-5', result: 'loss', difficulty: 'hard', target: 5, playedAt: day(2, 10), trumps: [{ suit: 'clubs' }]
    });
    const p = api.get();
    check('a loss pays nothing and resets the current streak',
        loss.reward === null && p.balance === 730 && p.coinsEarned === 730 && p.streak === 0 &&
        p.bestStreak === 4 && p.matches === 5 && p.wins === 4 && p.losses === 1 && p.trumps === 2, p);
    check('win rate is derived from the counters', p.winRate === 80, p.winRate);
}

// --------------------------------------------------------------- buy/equip
// --------------------------------------- daily claim and collection tables
{
    const { api } = load({ profile: profileFor() });
    const daily = api.claimDaily(day(3, 1, 8));
    check('the daily table bonus pays 25 coins once',
        daily.ok && daily.amount === 25 && daily.balance === 25 &&
        api.get().coinsEarned === 25 && api.get().lastClaimDay === '2026-03-01', daily);
    const again = api.claimDaily(day(3, 1, 9));
    check('a second daily claim on the same day pays nothing',
        again.ok === false && again.reason === 'claimed' && again.amount === 0 &&
        api.get().balance === 25, again);

    const gin = api.recordTableMatch({ id: 'gin-1', game: 'gin', result: 'win', playedAt: day(3, 1, 10) });
    check('a Gin Rummy win pays its flat 100 plus the first win of the day',
        gin.ok && gin.reward.base === 100 && gin.reward.targetBonus === 0 &&
        gin.reward.dailyBonus === 40 && gin.reward.total === 140 &&
        gin.reward.balance === 165, gin.reward);
    const kaali = api.recordTableMatch({ id: 'kaali-1', game: 'kaali', result: 'loss', playedAt: day(3, 1, 11) });
    const tableProfile = api.get();
    check('a Kaali loss records the match without paying coins',
        kaali.reward === null && tableProfile.balance === 165 &&
        tableProfile.matches === 2 && tableProfile.wins === 1 && tableProfile.losses === 1 &&
        tableProfile.streak === 0, tableProfile);
    const duplicate = api.recordTableMatch({ id: 'gin-1', game: 'gin', result: 'win', playedAt: day(3, 1, 12) });
    check('a repeated collection match id pays nothing',
        duplicate.duplicate === true && duplicate.reward === null && api.get().balance === 165, duplicate);
    const invalid = api.recordTableMatch({ id: 'poker-1', game: 'poker', result: 'win' });
    check('an unknown collection game is refused', invalid.ok === false && invalid.reward === null, invalid);
}

// --------------------------------------------------------------- buy/equip
{
    const { api, storage, context } = load({ profile: profileFor({ balance: 500 }) });
    const poor = api.buyDeck('rosewood');
    check('an unaffordable deck reports the exact shortfall',
        poor.ok === false && poor.reason === 'funds' && poor.needed === 200 &&
        api.get().balance === 500 && api.get().owned.join(',') === 'ivory', poor);

    const bought = api.buyDeck('midnight');
    check('buying a deck deducts its price, adds it to the collection and equips it',
        bought.ok && bought.profile.balance === 50 && bought.profile.owned.includes('midnight') &&
        bought.profile.equipped === 'midnight', bought);
    check('buying a deck paints it immediately',
        context.document.documentElement.dataset.deck === 'midnight', context.document.documentElement.dataset.deck);

    const again = api.buyDeck('midnight');
    check('a second purchase of an owned deck is refused', again.ok === false && again.reason === 'owned', again);
    check('an unknown deck id is refused', api.buyDeck('neon') .ok === false, api.buyDeck('neon'));

    const locked = api.equipDeck('rosewood');
    check('a locked deck cannot be equipped', locked.ok === false && locked.reason === 'locked', locked);
    const ivory = api.equipDeck('ivory');
    check('an owned deck can be equipped at any time',
        ivory.ok && api.get().equipped === 'ivory' && context.document.documentElement.dataset.deck === 'ivory', ivory);

    const saved = JSON.parse(storage.getItem('78-profile-v1'));
    const reloaded = load({ storage });
    const p = reloaded.api.get();
    check('the wallet, ownership and equipped deck survive a reload',
        saved.balance === 50 && p.balance === 50 && p.owned.join(',') === 'ivory,midnight' && p.equipped === 'ivory', p);
}

// ------------------------------------------------------- names and defects
{
    const { api } = load({ profile: profileFor({ name: 'You' }) });
    check('names are trimmed to 16 characters and cannot carry markup',
        api.cleanName('  <Bob>   the   Great and Long  ') === 'Bob the Great an' &&
        api.cleanName('   ') === 'You', api.cleanName('  <Bob>   the   Great and Long  '));
    const saved = api.rename('  <Bob>   the   Great and Long  ');
    check('renaming saves the sanitised name', saved === 'Bob the Great an' && api.get().name === saved, saved);

    const broken = load({
        profile: {
            name: '<>', balance: -40, coinsEarned: -2, matches: 1, wins: 4, losses: 4,
            owned: ['neon'], equipped: 'rosewood', recorded: ['ok', 42, 'x'.repeat(120)]
        }
    });
    const p = broken.api.get();
    check('malformed profile data falls back safely',
        p.name === 'You' && p.balance === 0 && p.coinsEarned === 0 && p.matches === 8 &&
        p.owned.join(',') === 'ivory' && p.equipped === 'ivory', p);

    const corrupt = broken.storage;
    corrupt.setItem('78-profile-v1', '{not json');
    const fallback = load({ storage: corrupt });
    check('corrupt profile storage opens the default profile instead of throwing',
        fallback.api.get().name === 'You' && fallback.api.get().balance === 0, fallback.api.get());
}

console.log(`\n${checks - problems.length}/${checks} checks passed`);
console.log('PROBLEMS:' + (problems.length ? '\n  ' + problems.join('\n  ') : ' none'));
process.exit(problems.length ? 1 : 0);
