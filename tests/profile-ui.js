'use strict';
/*
 * Profile and deck-store browser check (dev only).
 *
 * Drives the real page in headless Edge: the shared club profile and deck
 * sheets, the daily claim and coin pill, the two-tap purchase, ownership and
 * deck persistence, the 320/390 fit, and the coin line on a finished match.
 * It does not replace a physical-phone pass.
 *
 *   node profile-ui.js
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer-core');

const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root = path.resolve(__dirname, '..');
const gamePath = path.join('games', '7-8', 'index.html').replace(/\\/g, '/');
const outDir = path.join(__dirname, 'out');
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json',
    '.mp3': 'audio/mpeg', '.wav': 'audio/wav'
};
const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || gamePath;
    const file = path.join(root, rel);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404);
        return res.end();
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
});

const problems = [];
function check(label, condition, detail) {
    console.log(`${condition ? 'ok' : 'FAIL'} - ${label}${detail === undefined ? '' : ': ' + JSON.stringify(detail)}`);
    if (!condition) problems.push(label + (detail === undefined ? '' : ': ' + JSON.stringify(detail)));
}

(async () => {
    await new Promise((r) => server.listen(8112, '127.0.0.1', r));
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-lounge-'));
    const port = 9720 + (process.pid % 90);
    const proc = spawn(EDGE, [
        '--headless=new', '--no-first-run',
        '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows', '--mute-audio',
        `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, 'about:blank'
    ], { stdio: 'ignore' });

    let browser = null;
    for (let i = 0; i < 60 && !browser; i++) {
        await sleep(300);
        try { browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` }); } catch (e) { /* wait */ }
    }
    if (!browser) {
        proc.kill();
        server.close();
        throw new Error('could not connect to Edge');
    }

    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await page.bringToFront();
    await page.setRequestInterception(true);
    page.on('request', (r) => (/googletagmanager|google-analytics/.test(r.url()) ? r.abort('blockedbyclient') : r.continue()));
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
        if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT/.test(m.text())) errors.push(m.text());
    });

    const url = `http://127.0.0.1:8112/${gamePath}`;
    const ready = () => page.waitForFunction(() => typeof GameEngine !== 'undefined' && document.getElementById('start-game'), { timeout: 8000 });
    const open = async (selector, sheetId) => {
        await page.click(selector);
        await page.waitForFunction((id) => {
            const layer = document.getElementById('club-layer');
            const sheet = document.getElementById(id);
            return layer && !layer.hidden && sheet && !sheet.hidden;
        }, { timeout: 3000 }, sheetId);
        await sleep(120);
    };
    const closeSheet = async (sheetId) => {
        await page.click(`#${sheetId} .club-close`);
        await page.waitForFunction(() => document.getElementById('club-layer').hidden, { timeout: 2000 });
        await sleep(80);
    };
    const fit = (sheetId) => page.evaluate((id) => {
        const sheet = document.getElementById(id);
        const r = sheet.getBoundingClientRect();
        return {
            docW: document.documentElement.scrollWidth,
            viewW: innerWidth,
            top: Math.round(r.top),
            bottom: Math.round(r.bottom),
            viewH: innerHeight,
            scrollW: sheet.scrollWidth,
            clientW: sheet.clientWidth
        };
    }, sheetId);

    await page.goto(url, { waitUntil: 'load' });
    await ready();
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'load' });
    await ready();

    const startLinks = await page.evaluate(() => ({
        profile: !!document.getElementById('start-profile'),
        store: !!document.getElementById('start-store'),
        pill: !!document.getElementById('club-pill') && !!document.querySelector('#club-pill [data-club-coins]'),
        docW: document.documentElement.scrollWidth,
        viewW: innerWidth
    }));
    check('the start panel exposes Profile, Store and the club coin pill without horizontal overflow',
        startLinks.profile && startLinks.store && startLinks.pill && startLinks.docW <= startLinks.viewW, startLinks);

    // ------------------------------------------------------------------ profile
    await open('#start-profile', 'club-profile');
    const profile = await page.evaluate(() => {
        const p = TableProfile.get();
        const sheet = document.getElementById('club-profile');
        const stats = [...sheet.querySelectorAll('[data-club-stat]')].map((cell) => ({
            key: cell.dataset.clubStat,
            label: cell.closest('div').querySelector('dt').textContent.trim(),
            value: cell.textContent.trim()
        }));
        return {
            name: document.getElementById('club-profile-name').textContent.trim(),
            avatar: document.getElementById('club-profile-avatar').textContent.trim(),
            coins: sheet.querySelector('[data-club-coins]').textContent.trim(),
            deck: document.getElementById('club-profile-deck').textContent.trim(),
            stats,
            equipped: p.equipped,
            owned: p.owned,
            profile: p
        };
    });
    check('the club profile shows the local identity, coins and equipped deck',
        profile.name === 'You' && profile.avatar === 'Y' && profile.coins === '0' &&
        profile.deck === 'Classic Ivory' && profile.equipped === 'ivory', profile);
    check('the club stat grid carries the shared all-time counters',
        profile.stats.length === 4 &&
        profile.stats.map((stat) => stat.label).join('|') === 'Matches|Wins|Win rate|Streak' &&
        profile.stats.every((stat) => stat.value === '0' || stat.value === '0%'),
        profile.stats);

    for (const view of [{ w: 1440, h: 900 }, { w: 390, h: 844 }, { w: 390, h: 664 }, { w: 320, h: 568 }]) {
        await page.setViewport({ width: view.w, height: view.h });
        await sleep(160);
        const layout = await fit('club-profile');
        check(`${view.w}x${view.h}: profile sheet stays inside the viewport`,
            layout.docW <= layout.viewW && layout.top >= 0 && layout.bottom <= layout.viewH + 1 &&
            layout.scrollW <= layout.clientW + 1, layout);
    }
    await page.screenshot({ path: path.join(outDir, 'lounge-profile-320x568.png') });

    await page.setViewport({ width: 1440, height: 900 });
    await sleep(120);
    await page.click('#club-name-edit');
    await page.waitForSelector('#club-name-input', { visible: true, timeout: 2000 });
    await page.click('#club-name-input', { clickCount: 3 });
    await page.type('#club-name-input', 'Mira');
    await page.keyboard.press('Enter');
    await sleep(120);
    const renamed = await page.evaluate(() => ({
        heading: document.getElementById('club-profile-name').textContent.trim(),
        saved: TableProfile.get().name,
        formHidden: document.getElementById('club-name-form').hidden
    }));
    check('the display name can be changed and is saved locally',
        renamed.heading === 'Mira' && renamed.saved === 'Mira' && renamed.formHidden, renamed);

    await page.click('#club-profile [data-club-daily]');
    await sleep(160);
    const claimed = await page.evaluate(() => ({
        balance: TableProfile.get().balance,
        sheetCoins: document.querySelector('#club-profile [data-club-coins]').textContent.trim(),
        pillCoins: document.querySelector('#club-pill [data-club-coins]').textContent.trim(),
        disabled: document.querySelector('#club-profile [data-club-daily]').disabled
    }));
    check('7-8 claims the shared daily bonus once and repaints the coin pill',
        claimed.balance === 25 && claimed.sheetCoins === '25' && claimed.pillCoins === '25' && claimed.disabled, claimed);

    await page.screenshot({ path: path.join(outDir, 'lounge-profile-1440.png') });
    await closeSheet('club-profile');

    // --------------------------------------------------------------- the store
    await page.evaluate(() => {
        const p = JSON.parse(localStorage.getItem('78-profile-v1'));
        p.balance = 500;
        p.name = 'Mira';
        p.seeded = true;
        localStorage.setItem('78-profile-v1', JSON.stringify(p));
    });
    await page.reload({ waitUntil: 'load' });
    await ready();
    await open('#start-store', 'club-store');

    const cards = await page.evaluate(() => [...document.querySelectorAll('.club-deck-card')].map((card) => ({
        id: card.dataset.deckId,
        name: card.querySelector('h3').textContent.trim(),
        price: card.querySelector('.club-store-buy > span').textContent.trim(),
        action: card.querySelector('button').textContent.trim(),
        disabled: card.querySelector('button').disabled,
        previews: card.querySelectorAll('.club-mini').length
    })));
    check('the club store shows five decks with real back and face previews',
        cards.length === 5 && cards.every((card) => card.previews === 2) &&
        cards.map((card) => card.id).join(',') === 'ivory,midnight,rosewood,monsoon,marigold' &&
        cards[0].disabled && /equipped/i.test(cards[0].action), cards);
    check('the club store shows the current coin balance', await page.$eval('#club-store-balance', (el) => el.textContent.trim()) === '500');

    await page.click('.club-deck-card[data-deck-id="rosewood"] button[data-action="buy"]');
    await sleep(120);
    const short = await page.evaluate(() => ({
        status: document.getElementById('club-status').textContent.trim(),
        balance: TableProfile.get().balance,
        owned: TableProfile.get().owned
    }));
    check('insufficient funds explain the exact shortfall and buy nothing',
        /need 200 more coins/i.test(short.status) && short.balance === 500 && !short.owned.includes('rosewood'), short);

    await page.click('.club-deck-card[data-deck-id="midnight"] button[data-action="buy"]');
    await sleep(120);
    const confirming = await page.evaluate(() => ({
        text: document.querySelector('.club-deck-card[data-deck-id="midnight"] button').textContent.trim(),
        status: document.getElementById('club-status').textContent.trim(),
        balance: TableProfile.get().balance
    }));
    check('the first tap only arms a purchase and names the price',
        /confirm 450/i.test(confirming.text) && /tap again/i.test(confirming.status) && confirming.balance === 500, confirming);

    await page.click('.club-deck-card[data-deck-id="midnight"] button[data-action="buy"]');
    await sleep(220);
    const bought = await page.evaluate(() => ({
        balance: TableProfile.get().balance,
        owned: TableProfile.get().owned,
        equipped: TableProfile.get().equipped,
        deck: document.documentElement.dataset.deck,
        status: document.getElementById('club-status').textContent.trim(),
        unlocked: document.querySelector('.club-deck-card[data-deck-id="midnight"]').classList.contains('is-equipped'),
        button: document.querySelector('.club-deck-card[data-deck-id="midnight"] button').textContent.trim(),
        felt: getComputedStyle(document.documentElement).getPropertyValue('--felt-a').trim(),
        back: getComputedStyle(document.documentElement).getPropertyValue('--back-1').trim()
    }));
    check('the second tap buys, equips and paints the deck immediately',
        bought.balance === 50 && bought.owned.includes('midnight') && bought.equipped === 'midnight' &&
        bought.deck === 'midnight' && /unlocked and equipped/i.test(bought.status) && bought.unlocked &&
        /equipped/i.test(bought.button) && bought.felt === '#0c2f27' && bought.back === '#143b32', bought);

    await page.click('.club-deck-card[data-deck-id="ivory"] button[data-action="equip"]');
    await sleep(180);
    const switched = await page.evaluate(() => ({
        equipped: TableProfile.get().equipped,
        deck: document.documentElement.dataset.deck,
        balance: TableProfile.get().balance
    }));
    check('an owned deck can be switched back without another charge',
        switched.equipped === 'ivory' && switched.deck === 'ivory' && switched.balance === 50, switched);

    await page.click('.club-deck-card[data-deck-id="midnight"] button[data-action="equip"]');
    await sleep(180);
    for (const view of [{ w: 390, h: 844 }, { w: 390, h: 664 }, { w: 320, h: 568 }]) {
        await page.setViewport({ width: view.w, height: view.h });
        await sleep(160);
        const layout = await fit('club-store');
        check(`${view.w}x${view.h}: store sheet stays inside the viewport`,
            layout.docW <= layout.viewW && layout.top >= 0 && layout.bottom <= layout.viewH + 1 &&
            layout.scrollW <= layout.clientW + 1, layout);
    }
    await page.screenshot({ path: path.join(outDir, 'lounge-store-320x568.png') });
    await page.setViewport({ width: 1440, height: 900 });
    await sleep(120);
    await page.screenshot({ path: path.join(outDir, 'lounge-store-1440.png') });
    await closeSheet('club-store');

    // The Settings entries open the same one club sheet, not a second dialog.
    await page.click('#settings-btn');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('settings-modal')).display !== 'none', { timeout: 2000 });
    await page.click('#settings-profile');
    await page.waitForFunction(() => {
        const layer = document.getElementById('club-layer');
        const sheet = document.getElementById('club-profile');
        return layer && !layer.hidden && sheet && !sheet.hidden;
    }, { timeout: 3000 });
    const fromSettings = await page.evaluate(() => ({
        settingsHidden: getComputedStyle(document.getElementById('settings-modal')).display === 'none',
        sheetOpen: !document.getElementById('club-profile').hidden
    }));
    check('the Settings profile entry opens the shared club sheet alone',
        fromSettings.settingsHidden && fromSettings.sheetOpen, fromSettings);
    await closeSheet('club-profile');
    const settingsBack = await page.evaluate(() =>
        getComputedStyle(document.getElementById('settings-modal')).display !== 'none');
    check('closing the club returns to the Settings sheet', settingsBack, { settingsBack });
    await page.click('#close-settings');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('settings-modal')).display === 'none', { timeout: 2000 });

    await page.reload({ waitUntil: 'load' });
    await ready();
    const persisted = await page.evaluate(() => ({
        equipped: TableProfile.get().equipped,
        deck: document.documentElement.dataset.deck,
        owned: TableProfile.get().owned,
        balance: TableProfile.get().balance,
        name: TableProfile.get().name,
        felt: getComputedStyle(document.documentElement).getPropertyValue('--felt-a').trim()
    }));
    check('the equipped deck, collection, wallet and name survive a reload',
        persisted.equipped === 'midnight' && persisted.deck === 'midnight' &&
        persisted.owned.includes('midnight') && persisted.balance === 50 && persisted.name === 'Mira' &&
        persisted.felt === '#0c2f27', persisted);

    // ---------------------------------------------------------- result reward
    await page.evaluate(() => {
        GameEngine.state.gameStarted = true;
        GameEngine.state.gameOver = false;
        GameEngine.state.player.score = 3;
        GameEngine.state.computer.score = 1;
        GameEngine.state.matchTarget = 3;
        GameEngine.state.gamePhase = 'playing';
        GameEngine.state.matchId = 'browser-reward-1';
        GameEngine.state.lastReward = null;
        matchHistoryRecorded = false;
        checkGameEnd();
    });
    await page.waitForFunction(() => getComputedStyle(document.getElementById('game-over-modal')).display !== 'none', { timeout: 3000 });
    await page.waitForFunction(() => /\+140 coins/.test(document.querySelector('.match-reward-amount')?.textContent || ''), { timeout: 4000 });
    const reward = await page.evaluate(() => ({
        hidden: document.getElementById('match-reward').hidden,
        amount: document.querySelector('.match-reward-amount')?.textContent.trim(),
        total: document.querySelector('.match-reward-total')?.textContent.trim(),
        detail: document.querySelector('.match-reward-detail')?.textContent.trim(),
        balance: TableProfile.get().balance,
        matches: TableProfile.get().matches,
        wins: TableProfile.get().wins,
        streak: TableProfile.get().streak,
        history: MatchHistory.read().length,
        rewardState: GameEngine.state.lastReward
    }));
    check('a Medium win shows a counted coin line and pays once',
        !reward.hidden && reward.amount === '+140 coins' && reward.total === '190 total' &&
        /Medium 100/.test(reward.detail || '') && /first win today \+40/.test(reward.detail || '') &&
        reward.balance === 190 && reward.matches === 1 && reward.wins === 1 && reward.streak === 1 &&
        reward.history === 1, reward);

    const duplicate = await page.evaluate(() => {
        const before = TableProfile.get().balance;
        const result = TableProfile.recordMatch({
            id: 'browser-reward-1', result: 'win', difficulty: 'medium', target: 3, playedAt: Date.now()
        });
        return { duplicate: result.duplicate, before, after: TableProfile.get().balance, matches: TableProfile.get().matches };
    });
    check('the result line cannot pay the same match twice',
        duplicate.duplicate === true && duplicate.before === 190 && duplicate.after === 190 && duplicate.matches === 1, duplicate);

    await page.setViewport({ width: 320, height: 568 });
    await sleep(180);
    const resultFit = await page.evaluate(() => ({
        docW: document.documentElement.scrollWidth,
        viewW: innerWidth,
        rewardVisible: !document.getElementById('match-reward').hidden,
        amountVisible: (() => {
            const el = document.querySelector('.match-reward-amount');
            if (!el) return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        })()
    }));
    check('320x568: the reward line is visible without horizontal overflow',
        resultFit.docW <= resultFit.viewW && resultFit.rewardVisible && resultFit.amountVisible, resultFit);
    await page.screenshot({ path: path.join(outDir, 'lounge-reward-320x568.png') });
    await page.setViewport({ width: 1440, height: 900 });
    await sleep(160);
    await page.screenshot({ path: path.join(outDir, 'lounge-reward-1440.png') });

    // A loss must not pay, and the result line stays out of the way.
    await page.evaluate(() => {
        document.getElementById('game-over-modal').style.display = 'none';
        GameEngine.state.gameStarted = true;
        GameEngine.state.gameOver = false;
        GameEngine.state.player.score = 0;
        GameEngine.state.computer.score = 3;
        GameEngine.state.matchTarget = 3;
        GameEngine.state.gamePhase = 'playing';
        GameEngine.state.matchId = 'browser-reward-loss';
        matchHistoryRecorded = false;
        checkGameEnd();
    });
    await page.waitForFunction(() => getComputedStyle(document.getElementById('game-over-modal')).display !== 'none', { timeout: 3000 });
    await sleep(180);
    const loss = await page.evaluate(() => ({
        hidden: document.getElementById('match-reward').hidden,
        balance: TableProfile.get().balance,
        matches: TableProfile.get().matches,
        losses: TableProfile.get().losses,
        streak: TableProfile.get().streak
    }));
    check('a loss pays nothing and hides the coin line',
        loss.hidden && loss.balance === 190 && loss.matches === 2 && loss.losses === 1 && loss.streak === 0, loss);

    check('no page or console errors', errors.length === 0, errors);

    console.log('\nPROBLEMS:' + (problems.length ? '\n  ' + problems.join('\n  ') : ' none'));
    try { await browser.close(); } catch (e) { /* already gone */ }
    proc.kill();
    server.close();
    process.exit(problems.length ? 1 : 0);
})().catch((e) => {
    console.error('PROFILE UI FAILED:', e);
    server.close();
    process.exit(2);
});
