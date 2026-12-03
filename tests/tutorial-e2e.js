'use strict';
/*
 * End-to-end acceptance check for the collection launcher, the opt-in
 * tutorial and the first-round live coach.
 *
 *   cd tests && node tutorial-e2e.js
 *
 * Runs the real pages in headless Edge/Chrome over HTTP (the manifest and shared
 * root scripts need a normal origin). Requires the dev dependencies in this
 * folder and a Chromium-based browser. Analytics is blocked, console errors fail
 * the run, and screenshots land in tests/out/.
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const cp = require('child_process');
const puppeteer = require('puppeteer-core');

const root = path.resolve(__dirname, '..');
const out = path.join(__dirname, 'out');
fs.mkdirSync(out, { recursive: true });

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json'
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let cleanup = async () => { try { server.close(); } catch (e) { /* not listening */ } };

const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
    const file = path.join(root, rel);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404);
        return res.end('not found');
    }
    res.writeHead(200, {
        'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        // A dev server should never make a just-edited script look stale.
        'Cache-Control': 'no-store'
    });
    fs.createReadStream(file).pipe(res);
});

function browserExecutable() {
    const candidates = [
        process.env.EDGE_PATH,
        process.env.CHROME_PATH,
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        '/usr/bin/google-chrome',
        '/usr/bin/google-chrome-stable',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
    ].filter(Boolean);
    return candidates.find((file) => {
        try { return fs.statSync(file).isFile(); } catch (e) { return false; }
    }) || null;
}

(async () => {
    const executable = browserExecutable();
    if (!executable) {
        throw new Error('No Edge/Chrome executable found. Set EDGE_PATH or CHROME_PATH.');
    }

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;

    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-tutorial-e2e-'));
    const debugPort = 9400 + Math.floor(Math.random() * 300);
    const proc = cp.spawn(executable, [
        '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
        `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, 'about:blank'
    ], { stdio: 'ignore' });

    let browser = null;
    for (let i = 0; i < 60 && !browser; i++) {
        await sleep(500);
        try { browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${debugPort}` }); } catch (e) { /* not up yet */ }
    }
    if (!browser) {
        proc.kill();
        server.close();
        throw new Error('Could not connect to the headless browser.');
    }

    const problems = [];
    const bad = (message) => problems.push(message);
    const page = await browser.newPage();
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await page.setViewport({ width: 1280, height: 900 });

    await page.setRequestInterception(true);
    page.on('request', (r) => (/googletagmanager|google-analytics/.test(r.url()) ? r.abort('blockedbyclient') : r.continue()));
    page.on('console', (m) => {
        if (m.type() !== 'error') return;
        if (/ERR_BLOCKED_BY_CLIENT|googletagmanager|google-analytics/.test(m.text())) return;
        bad('console: ' + m.text());
    });
    page.on('pageerror', (e) => bad('pageerror: ' + e.message));
    page.on('requestfailed', (r) => {
        const text = String(r.failure() && r.failure().errorText);
        if (/googletagmanager|google-analytics/.test(r.url()) || /ERR_BLOCKED_BY_CLIENT/.test(text)) return;
        bad(`requestfailed: ${r.url()} ${text}`);
    });
    page.on('response', (r) => {
        if (r.status() >= 400 && !/googletagmanager|google-analytics/.test(r.url())) bad(`http ${r.status()}: ${r.url()}`);
    });
    page.on('dialog', (d) => d.dismiss().catch(() => {}));

    const visible = (selector) => page.$eval(selector, (el) => {
        const s = getComputedStyle(el);
        return s.display !== 'none' && s.visibility !== 'hidden';
    }).catch(() => false);
    const text = (selector) => page.$eval(selector, (el) => el.textContent.replace(/\s+/g, ' ').trim()).catch(() => '');
    const shot = async (name) => {
        await page.screenshot({ path: path.join(out, name) });
        console.log('shot:', name);
    };
    const waitGame = () => page.waitForFunction(
        () => typeof GameEngine !== 'undefined' && GameEngine.state && typeof GameView !== 'undefined',
        { timeout: 15000 }
    );

    const shutdown = async () => {
        try { await browser.close(); } catch (e) { /* already gone */ }
        try { proc.kill(); } catch (e) { /* already gone */ }
        server.close();
        try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* locked profile */ }
    };
    cleanup = shutdown;

    // ------------------------------------------------------------ launcher
    await page.goto(`${origin}/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.game-tile.is-live');
    const home = await page.evaluate(() => ({
        title: document.title,
        tiles: document.querySelectorAll('.game-tile').length,
        live: document.querySelectorAll('.game-tile.is-live').length,
        soon: document.querySelectorAll('.game-tile.is-soon').length,
        href: document.querySelector('.game-tile.is-live').getAttribute('href'),
        action: document.querySelector('.game-tile.is-live .tile-go').textContent.replace(/\s+/g, ' ').trim(),
        overflow: document.documentElement.scrollWidth - innerWidth,
        club: !!document.querySelector('[data-club-home]'),
        clubName: (document.querySelector('[data-home-name]') || {}).textContent,
        clubDeck: (document.querySelector('[data-home-deck]') || {}).textContent,
        clubWallets: document.querySelectorAll('[data-club-coins]').length
    }));
    console.log('HOME:', JSON.stringify(home));
    if (home.tiles !== 8 || home.live !== 3 || home.soon !== 4) bad('launcher tile counts are wrong');
    if (!home.href.endsWith('games/7-8/index.html')) bad('live tile href is wrong: ' + home.href);
    if (!/Deal the cards/i.test(home.action)) bad('live tile does not use the Deal action');
    if (home.overflow > 1) bad('launcher overflows at 1280x900: ' + home.overflow);
    if (!home.club || home.clubName !== 'You' || !/Ivory/.test(home.clubDeck) || home.clubWallets < 2) {
        bad('home club card is missing its profile, wallet or deck');
    }
    await page.click('[data-club-home] [data-club-open="store"]');
    await page.waitForFunction(() => {
        const sheet = document.getElementById('club-store');
        return !!sheet && !sheet.hidden;
    }, { timeout: 2500 });
    const homeStore = await page.evaluate(() => ({
        decks: document.querySelectorAll('#club-store-grid .club-deck-card').length,
        balance: document.getElementById('club-store-balance').textContent
    }));
    console.log('HOME STORE:', JSON.stringify(homeStore));
    if (homeStore.decks !== 5 || homeStore.balance !== '0') bad('home deck store did not open with five decks');
    await page.keyboard.press('Escape');
    await sleep(120);
    await shot('e2e-home.png');

    await page.setViewport({ width: 390, height: 844 });
    await sleep(150);
    const homeMobile = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth - innerWidth,
        cols: getComputedStyle(document.querySelector('.game-grid')).gridTemplateColumns.split(' ').length
    }));
    console.log('HOME MOBILE:', JSON.stringify(homeMobile));
    if (homeMobile.overflow > 1) bad('launcher overflows at 390x844: ' + homeMobile.overflow);
    if (homeMobile.cols !== 1) bad('launcher is not one column at 390px');

    await page.setViewport({ width: 320, height: 568 });
    await sleep(150);
    const homeNarrow = await page.evaluate(() => {
        const club = document.querySelector('[data-club-home]').getBoundingClientRect();
        return {
            overflow: document.documentElement.scrollWidth - innerWidth,
            clubLeft: Math.round(club.left),
            clubRight: Math.round(club.right),
            clubScroll: document.querySelector('[data-club-home]').scrollWidth - document.querySelector('[data-club-home]').clientWidth
        };
    });
    console.log('HOME 320:', JSON.stringify(homeNarrow));
    if (homeNarrow.overflow > 1 || homeNarrow.clubLeft < 0 || homeNarrow.clubRight > 320 || homeNarrow.clubScroll > 1) {
        bad('home club card overflows at 320x568');
    }
    await page.setViewport({ width: 1280, height: 900 });

    // Keyboard activation of the live tile (anchors navigate on Enter).
    await page.focus('.game-tile.is-live');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => location.pathname.endsWith('/games/7-8/index.html'), { timeout: 10000 });
    await waitGame();
    console.log('keyboard tile navigation:', await page.evaluate(() => location.pathname));

    if (!/Deal the cards/i.test(await text('#start-game'))) bad('start button does not use the Deal action');
    if (!(await visible('#hud-rules'))) bad('Rules is not reachable from the game HUD');
    await page.click('#hud-rules');
    await page.waitForSelector('#rules-modal', { visible: true, timeout: 3000 });
    await page.keyboard.press('Escape');
    await sleep(120);
    const rulesClosed = await page.evaluate(() => ({
        open: getComputedStyle(document.getElementById('rules-modal')).display,
        focus: document.activeElement && document.activeElement.id
    }));
    if (rulesClosed.open !== 'none') bad('Escape did not close the in-play rules');
    if (rulesClosed.focus !== 'hud-rules') bad('rules did not return focus to the HUD trigger: ' + rulesClosed.focus);

    // The first-run invitation, Deal action and target note all share one panel.
    for (const [w, h] of [[1280, 900], [390, 844], [320, 568], [844, 390]]) {
        await page.setViewport({ width: w, height: h });
        await sleep(200);
        const fit = await page.evaluate(() => {
            const panel = document.querySelector('.start-panel').getBoundingClientRect();
            const board = document.querySelector('.game-board').getBoundingClientRect();
            const note = document.querySelector('.start-note').getBoundingClientRect();
            return {
                doc: document.documentElement.scrollWidth - innerWidth,
                panelTop: panel.top, panelBottom: panel.bottom,
                boardTop: board.top, boardBottom: board.bottom,
                noteH: note.height,
                invite: getComputedStyle(document.getElementById('tutorial-invite')).display,
                start: getComputedStyle(document.getElementById('start-game')).display
            };
        });
        console.log(`SETUP ${w}x${h}:`, JSON.stringify(fit));
        if (fit.doc > 1) bad(`setup overflows at ${w}x${h}: ${fit.doc}`);
        if (fit.panelTop < fit.boardTop - 1 || fit.panelBottom > fit.boardBottom + 1) bad(`setup panel leaves the board at ${w}x${h}`);
        if (fit.start === 'none') bad(`Deal action is hidden at ${w}x${h}`);
        if (h > 560 && fit.invite === 'none') bad(`first-run invite is missing at ${w}x${h}`);
        if (h <= 560 && fit.invite !== 'none') bad(`first-run invite should yield to short landscape at ${w}x${h}`);
    }
    await page.setViewport({ width: 1280, height: 900 });
    await sleep(200);

    // ------------------------------------------------- first-run localStorage
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitGame();
    await page.waitForSelector('#tutorial-invite:not([hidden])', { timeout: 5000 });
    if (!(await visible('#tutorial-invite'))) bad('first-run tutorial invite is not visible');
    if (!(await visible('#start-tutorial'))) bad('permanent Tutorial button is missing');

    await page.click('#tutorial-dismiss');
    await sleep(100);
    const dismissed = await page.evaluate(() => ({
        invite: getComputedStyle(document.getElementById('tutorial-invite')).display,
        seen: localStorage.getItem('78-tutorial-seen-v1'),
        focus: document.activeElement && document.activeElement.id
    }));
    console.log('dismissed:', JSON.stringify(dismissed));
    if (dismissed.invite !== 'none') bad('invite did not hide after Not now');
    if (dismissed.seen !== '1') bad('seen flag was not stored after Not now');
    if (dismissed.focus !== 'start-tutorial') bad('focus did not return to the Tutorial button after Not now');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitGame();
    const afterReload = await page.evaluate(() => ({
        invite: getComputedStyle(document.getElementById('tutorial-invite')).display,
        button: !!document.getElementById('start-tutorial')
    }));
    console.log('after reload:', JSON.stringify(afterReload));
    if (afterReload.invite !== 'none') bad('invite returned after reload');
    if (!afterReload.button) bad('Tutorial button disappeared after reload');

    // ------------------------------------------------------- tutorial keyboard
    await page.focus('#start-tutorial');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#tutorial-modal', { visible: true });
    await page.waitForFunction(() => document.activeElement && document.activeElement.dataset.suit === 'hearts', { timeout: 3000 });
    await page.keyboard.press('Tab');
    const tabFocus = await page.evaluate(() => document.activeElement && document.activeElement.dataset.suit);
    if (tabFocus !== 'spades') bad('Tab did not move from hearts to spades: ' + tabFocus);
    await page.keyboard.down('Shift');
    await page.keyboard.press('Tab');
    await page.keyboard.up('Shift');
    const shiftFocus = await page.evaluate(() => document.activeElement && document.activeElement.dataset.suit);
    if (shiftFocus !== 'hearts') bad('Shift+Tab did not move back to hearts: ' + shiftFocus);

    await page.keyboard.press('Escape');
    await sleep(160);
    const escaped = await page.evaluate(() => ({
        open: getComputedStyle(document.getElementById('tutorial-modal')).display,
        focus: document.activeElement && document.activeElement.id
    }));
    console.log('after Escape:', JSON.stringify(escaped));
    if (escaped.open !== 'none') bad('Escape did not close the tutorial');
    if (escaped.focus !== 'start-tutorial') bad('Escape did not return focus to the Tutorial button: ' + escaped.focus);

    // ----------------------------------------------------- wrong-answer flow
    await page.click('#start-tutorial');
    await page.waitForSelector('#tutorial-modal', { visible: true });
    await page.click('.tut-suit[data-suit="diamonds"]');
    if (!(await page.$('.tut-feedback.is-wrong'))) bad('wrong trump was not explained');
    if (await page.$('[data-tut-next]')) bad('Next appeared after a wrong trump');
    if (!(await page.$('.tut-suit.is-best'))) bad('strongest suit was not hinted after a wrong trump');
    await page.click('.tut-suit[data-suit="hearts"]');
    if (!(await page.$('.tut-feedback.is-right'))) bad('correct trump was not confirmed');
    await page.click('[data-tut-next]');

    await page.click('.tut-quiz-btn[data-target="7"]');
    if (!(await page.$('.tut-feedback.is-wrong'))) bad('wrong 8-vs-7 answer was not explained');
    await page.click('.tut-quiz-btn[data-target="8"]');
    if (!(await page.$('.tut-feedback.is-right'))) bad('correct 8-vs-7 answer was not confirmed');
    await page.click('[data-tut-next]');

    await page.click('[data-follow="A_spades"]');
    if (!(await page.$('.tut-feedback.is-wrong'))) bad('illegal follow-suit card was not rejected');
    if (await page.$('#tut-follow-slot .tut-card')) bad('illegal follow-suit card appeared in the trick');
    await page.click('[data-follow="K_diamonds"]');
    if (!(await page.$('.tut-feedback.is-right'))) bad('legal follow-suit card was not confirmed');
    if (!(await page.$('#tut-follow-slot .tut-card'))) bad('legal follow-suit card did not reach the trick');
    if (await page.$('[data-follow="K_diamonds"]')) bad('played sample card is still in the sample hand');
    await page.click('[data-tut-next]');
    if ((await text('#tutorial-step-label')) !== 'Recap') bad('tutorial did not reach the recap');

    const beforePlay = await page.evaluate(() => ({
        started: GameEngine.state.gameStarted,
        armed: LiveCoach.state().armed
    }));
    if (beforePlay.started) bad('the tutorial started a game before the play action');
    if (beforePlay.armed) bad('live coaching was armed before the tutorial was finished');

    await page.click('[data-tut-play]');
    await page.waitForSelector('#coin-toss-modal', { visible: true, timeout: 5000 });
    const afterPlay = await page.evaluate(() => ({
        phase: GameEngine.state.gamePhase,
        started: GameEngine.state.gameStarted,
        seen: localStorage.getItem('78-tutorial-seen-v1'),
        invite: getComputedStyle(document.getElementById('tutorial-invite')).display,
        armed: LiveCoach.state().armed
    }));
    console.log('after tutorial play:', JSON.stringify(afterPlay));
    if (!afterPlay.started || afterPlay.phase !== 'coin-toss') bad('tutorial play did not start the normal game');
    if (afterPlay.seen !== '1') bad('seen flag was not stored after finishing the tutorial');
    if (afterPlay.invite !== 'none') bad('invite is still visible after finishing the tutorial');
    if (!afterPlay.armed) bad('live coaching was not armed after finishing the tutorial');

    // ------------------------------------------------------ live trump coach
    await page.evaluate(() => { Math.random = () => 0.1; });
    await page.click('.coin-btn[data-choice="heads"]');
    await page.waitForSelector('#trump-selection-modal', { visible: true, timeout: 20000 });
    await page.waitForSelector('#live-coach-trump:not([hidden])', { timeout: 5000 });

    const openingDeal = await page.evaluate(() => ({
        pending: GameView.pendingCount(),
        flying: document.querySelectorAll('.card.flying').length,
        status: document.getElementById('game-status').textContent.trim()
    }));
    console.log('opening deal before trump:', JSON.stringify(openingDeal));
    if (openingDeal.pending || openingDeal.flying) bad('trump sheet opened before the opening deal settled');
    if (!/choose trump/i.test(openingDeal.status)) bad('table status does not invite the trump choice');

    const coinCheck = await page.evaluate(() => {
        const coin = document.getElementById('coin');
        return {
            result: (document.getElementById('coin-result').innerText || '').replace(/\s+/g, ' ').trim(),
            aria: coin.getAttribute('aria-label'),
            className: coin.className,
            winner: GameEngine.state.coinTossWinner
        };
    });
    console.log('coin result:', JSON.stringify(coinCheck));
    const expectedCoin = coinCheck.winner === 'player' ? 'HEADS' : 'TAILS';
    if (!coinCheck.result.includes(expectedCoin)) bad(`coin presentation ${coinCheck.result} disagrees with engine ${coinCheck.winner}`);
    if (!new RegExp(expectedCoin.toLowerCase()).test(coinCheck.aria || '')) bad('coin aria-label does not announce the result');
    if (!coinCheck.className.includes(expectedCoin.toLowerCase())) bad('coin face class does not match the result');

    const trumpCoach = await page.evaluate(() => {
        const SUITS = ['hearts', 'spades', 'diamonds', 'clubs'];
        const stats = {};
        SUITS.forEach((suit) => { stats[suit] = { suit, count: 0, high: 0, cards: [] }; });
        GameEngine.state.player.hand.filter(Boolean).forEach((card) => {
            const suit = GameEngine.getCardSuit(card);
            const value = GameEngine.getCardValue(card);
            stats[suit].count++;
            if (value >= 11) stats[suit].high++;
            stats[suit].cards.push(card);
        });
        const score = (s) => s.high * 2 + s.count;
        const bestCard = (s) => Math.max.apply(null, s.cards.map(GameEngine.getCardValue));
        const best = SUITS.map((suit) => stats[suit]).filter((s) => s.count > 0).sort((a, b) => {
            if (score(b) !== score(a)) return score(b) - score(a);
            if (bestCard(b) !== bestCard(a)) return bestCard(b) - bestCard(a);
            return SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit);
        })[0];
        return {
            expected: best.suit,
            pick: document.querySelector('.trump-btn.is-coach-pick') && document.querySelector('.trump-btn.is-coach-pick').dataset.suit,
            tags: document.querySelectorAll('.suit-coach').length,
            text: document.getElementById('live-coach-trump').innerText,
            trump: GameEngine.state.trumpSuit,
            hand: GameEngine.state.player.hand
        };
    });
    console.log('live trump coach:', JSON.stringify(trumpCoach));
    if (trumpCoach.pick !== trumpCoach.expected) bad(`coach picked ${trumpCoach.pick}, expected ${trumpCoach.expected}`);
    if (trumpCoach.tags !== 1) bad('exactly one Coach pick tag should be visible');
    if (trumpCoach.trump !== null) bad('coach changed trump before the player chose');
    if (!/strongest suit|safest call/.test(trumpCoach.text)) bad('trump coach did not explain the recommendation');
    if (!/8 tricks/.test(trumpCoach.text) || !/7/.test(trumpCoach.text)) bad('trump coach did not teach the 8-vs-7 target');
    await sleep(420); // let the veil finish before the visual evidence
    await shot('e2e-live-trump.png');

    for (const [w, h] of [[390, 844], [320, 568], [844, 390]]) {
        await page.setViewport({ width: w, height: h });
        await sleep(250);
        const fit = await page.evaluate(() => {
            const content = document.querySelector('#trump-selection-modal .modal-content');
            const options = document.querySelector('.trump-options').getBoundingClientRect();
            const coach = document.getElementById('live-coach-trump').getBoundingClientRect();
            const host = document.querySelector('#trump-selection-modal .anne-line-avatar');
            const avatar = host.getBoundingClientRect();
            const hand = document.querySelector('.player-area .hand-area').getBoundingClientRect();
            const handCards = [...document.querySelectorAll('#player-hand .card')];
            const cardTops = handCards.map((card) => card.getBoundingClientRect().top);
            return {
                doc: document.documentElement.scrollWidth - innerWidth,
                ih: innerHeight,
                optionsBottom: options.bottom,
                coachBottom: coach.bottom,
                sheetBottom: content.getBoundingClientRect().bottom,
                handTop: Math.min(...cardTops),
                handCards: handCards.length,
                handLabelTop: hand.top,
                scroll: content.scrollHeight - content.clientHeight,
                bust: host.classList.contains('aa-crop-bust'),
                avatarW: Math.round(avatar.width),
                avatarH: Math.round(avatar.height)
            };
        });
        console.log(`TRUMP COACH ${w}x${h}:`, JSON.stringify(fit));
        if (fit.doc > 1) bad(`trump coach causes horizontal overflow at ${w}x${h}: ${fit.doc}`);
        if (fit.optionsBottom > fit.ih + 1) bad(`trump options are below the viewport at ${w}x${h}`);
        if (fit.coachBottom > fit.ih + 1) bad(`trump coach is off-screen at ${w}x${h}`);
        if (fit.handCards !== 5 || fit.sheetBottom > fit.handTop + 1) bad(`trump sheet covers the hand at ${w}x${h}: ${JSON.stringify(fit)}`);
        if (!fit.bust || fit.avatarH !== fit.avatarW || fit.avatarW < 34) bad(`trump host portrait is not the shared square frame at ${w}x${h}: ${JSON.stringify(fit)}`);
        await shot(`e2e-trump-${w}x${h}.png`);
    }
    await page.setViewport({ width: 1280, height: 900 });
    await sleep(200);

    // The coach is advice only: choose a different suit and the engine must use it.
    const chosen = await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('.trump-btn')];
        const nonPick = buttons.find((b) => !b.classList.contains('is-coach-pick')) || buttons[0];
        nonPick.click();
        return nonPick.dataset.suit;
    });
    await page.waitForFunction(() => GameEngine.state.gamePhase === 'playing', { timeout: 20000 });
    await page.waitForSelector('#live-coach:not([hidden])', { timeout: 5000 });
    const targetNote = await text('#live-coach');
    console.log('after choosing trump:', chosen, JSON.stringify(targetNote));
    if (await page.evaluate(() => GameEngine.state.trumpSuit) !== chosen) bad('player trump choice was not respected');
    if (!/You called/.test(targetNote)) bad('coach did not confirm the player-calling target');
    if (!/8/.test(targetNote) || !/7/.test(targetNote)) bad('coach did not restate the two targets');
    if (!(await page.evaluate(() => LiveCoach.state().armed))) bad('coach disarmed before the follow-suit lesson');

    // -------------------------------------------------- live follow-suit coach
    let followSeen = false;
    for (let i = 0; i < 10 && !followSeen; i++) {
        await page.waitForFunction(() => {
            const s = GameEngine.state;
            return s.gamePhase === 'playing' && s.currentPlayer === 'player' && !s.resolvingTrick &&
                (s.trick.cards.length === 0 || (s.trick.cards.length === 1 && s.trick.cards[0].player === 'computer')) &&
                !!document.querySelector('#player-hand .card.playable, #player-faceup .card.playable');
        }, { timeout: 25000 });

        const turn = await page.evaluate(() => ({
            len: GameEngine.state.trick.cards.length,
            ledBy: GameEngine.state.trick.cards.length ? GameEngine.state.trick.cards[0].player : null,
            trickCount: GameEngine.state.trickCount
        }));
        if (turn.len === 1 && turn.ledBy === 'computer') {
            followSeen = true;
            break;
        }

        await page.evaluate(() => {
            const card = document.querySelector('#player-hand .card.playable, #player-faceup .card.playable');
            if (card) card.click();
        });
        await page.waitForFunction((trickCount) => GameEngine.state.trickCount > trickCount, { timeout: 25000 }, turn.trickCount);
    }
    if (!followSeen) throw new Error('could not reach a computer-led trick in the first round');

    await page.waitForFunction(() => /Anne led/.test(document.getElementById('live-coach').innerText), { timeout: 5000 });
    const follow = await page.evaluate(() => {
        const s = GameEngine.state;
        const lead = s.trick.leadSuit;
        const cards = [];
        ['hand', 'faceUp'].forEach((source) => {
            s.player[source].forEach((card, index) => {
                if (!card) return;
                const el = document.querySelector(`#${source === 'hand' ? 'player-hand' : 'player-faceup'} .card[data-source="${source}"][data-index="${index}"]`);
                if (el) cards.push({
                    card,
                    suit: GameEngine.getCardSuit(card),
                    playable: el.classList.contains('playable'),
                    coach: el.classList.contains('coach-pick')
                });
            });
        });
        return {
            lead,
            played: s.trick.cards[0].card,
            cards,
            text: document.getElementById('live-coach').innerText,
            coach: LiveCoach.state()
        };
    });
    console.log('live follow coach:', JSON.stringify(follow));
    if (!/Anne led/.test(follow.text)) bad('follow coach did not name the led card');
    if (!/follow|any card is legal/i.test(follow.text)) bad('follow coach did not teach follow-suit');
    if (/heartss|diamondss|clubss|spadess/i.test(follow.text)) bad('coach text has a plural typo');
    if (!follow.coach.followActive || follow.coach.followTaught) bad('follow lesson state is wrong before the player plays');

    const suited = follow.cards.filter((c) => c.suit === follow.lead);
    const coachCard = follow.cards.find((c) => c.coach);
    if (suited.length) {
        if (!coachCard) bad('follow coach did not mark a recommended legal card');
        if (coachCard && !coachCard.playable) bad('coach recommended a card the UI marks unplayable');
        const wrongSuitPlayable = follow.cards.filter((c) => c.suit !== follow.lead && c.playable);
        if (wrongSuitPlayable.length) bad('cards outside the led suit are playable while following suit');
    } else if (coachCard) {
        bad('coach marked a card even though the hand is void in the led suit');
    }
    await shot('e2e-live-follow.png');

    // The coach bar is new chrome: prove it fits and stays above the player's table.
    for (const [w, h] of [[390, 844], [320, 568], [844, 390]]) {
        await page.setViewport({ width: w, height: h });
        await sleep(300);
        const fit = await page.evaluate(() => {
            const bar = document.getElementById('live-coach').getBoundingClientRect();
            const player = document.querySelector('.player-area').getBoundingClientRect();
            return {
                doc: document.documentElement.scrollWidth - innerWidth,
                barRight: bar.right, barBottom: bar.bottom, barTop: bar.top,
                playerTop: player.top, iw: innerWidth, ih: innerHeight
            };
        });
        console.log(`COACH ${w}x${h}:`, JSON.stringify(fit));
        if (fit.doc > 1) bad(`coach causes horizontal overflow at ${w}x${h}: ${fit.doc}`);
        if (fit.barRight > fit.iw + 1 || fit.barTop < 0 || fit.barBottom > fit.ih + 1) bad(`coach is off-screen at ${w}x${h}`);
        if (fit.barBottom > fit.playerTop + 1) bad(`coach overlaps the player area at ${w}x${h}`);
        await shot(`e2e-coach-${w}x${h}.png`);
    }
    await page.setViewport({ width: 1280, height: 900 });
    await sleep(200);

    await page.evaluate(() => {
        const card = document.querySelector('.card.coach-pick.playable, .card.playable');
        if (card) card.click();
    });
    await page.waitForFunction(() => /You followed suit/.test(document.getElementById('live-coach').innerText), { timeout: 5000 });
    const completion = await page.evaluate(() => ({
        text: document.getElementById('live-coach').innerText,
        coach: LiveCoach.state(),
        hidden: document.getElementById('live-coach').hidden
    }));
    console.log('coach completion:', JSON.stringify(completion));
    if (completion.hidden) bad('completion note was not visible');
    if (!completion.coach.followTaught || completion.coach.armed) bad('coach did not finish after the live follow turn');
    await shot('e2e-coach-complete.png');

    await sleep(7000);
    if (await visible('#live-coach')) bad('completion note did not retire after its time');

    // ------------------------------------- computer-wins toss / player target 7
    await page.click('#restart-game');
    await page.waitForSelector('#confirm-modal', { visible: true, timeout: 3000 });
    await page.click('#confirm-cancel');
    await sleep(120);
    const cancelled = await page.evaluate(() => ({
        modal: getComputedStyle(document.getElementById('confirm-modal')).display,
        started: GameEngine.state.gameStarted
    }));
    if (cancelled.modal !== 'none' || !cancelled.started) bad('cancelling New match did not keep the live match');
    await page.click('#restart-game');
    await page.waitForSelector('#confirm-modal', { visible: true, timeout: 3000 });
    await page.click('#confirm-accept');
    await page.waitForFunction(() => GameEngine.state.gamePhase === 'setup', { timeout: 5000 });
    await page.evaluate(() => {
        window.__coachTexts = [];
        window.__flowLog = [];
        const coach = document.getElementById('live-coach');
        new MutationObserver(() => window.__coachTexts.push(coach.innerText)).observe(coach, { childList: true, subtree: true });
        setInterval(() => {
            window.__flowLog.push(`${Math.round(performance.now() / 1000)}s ${GameEngine.state.gamePhase} pending=${GameView.pendingCount()} ${JSON.stringify(GameView.pendingLabels().slice(0, 3))}`);
            if (window.__flowLog.length > 60) window.__flowLog.shift();
        }, 1000);
        LiveCoach.arm();
        Math.random = () => 0.9;
    });
    await page.click('#start-game');
    await page.waitForSelector('#coin-toss-modal', { visible: true, timeout: 5000 });
    await page.click('.coin-btn[data-choice="heads"]');
    await page.waitForFunction(() => GameEngine.state.gamePhase === 'playing', { timeout: 25000 }).catch(async (e) => {
        console.log('STALL after computer toss:', JSON.stringify(await page.evaluate(() => ({
            phase: GameEngine.state.gamePhase,
            selector: GameEngine.state.lastTrumpSelector,
            coin: GameEngine.state.coinTossWinner,
            trump: GameEngine.state.trumpSuit,
            pending: GameView.pendingCount(),
            labels: GameView.pendingLabels(),
            rig: !!document.querySelector('.shuffle-rig'),
            status: document.getElementById('game-status').textContent.trim(),
            modals: [...document.querySelectorAll('.modal')].filter((m) => getComputedStyle(m).display !== 'none').map((m) => m.id),
            coach: document.getElementById('live-coach').innerText.replace(/\s+/g, ' ').slice(0, 90),
            flow: window.__flowLog || []
        })), null, 1));
        throw e;
    });
    const computerToss = await page.evaluate(() => (window.__coachTexts || []).find((t) => /Anne called/.test(t)) || '');
    console.log('computer-called trump:', JSON.stringify(computerToss));
    if (!/Anne called/.test(computerToss)) bad('coach did not explain the computer-called trump');
    if (!/You need 7/.test(computerToss) || !/needs 8/.test(computerToss)) bad('coach did not give the player the 7-trick target after losing the toss');

    // -------------------------------------------------------- match result
    await page.evaluate(() => TableSettings.update({ fireworks: true }));
    await page.evaluate(() => {
        GameEngine.state.player.score = 3;
        GameEngine.state.computer.score = 1;
        GameEngine.state.matchTarget = 3;
        checkGameEnd();
    });
    await page.waitForSelector('#game-over-modal', { visible: true, timeout: 3000 });
    const winResult = await page.evaluate(() => ({
        title: document.getElementById('winner-announcement').textContent.trim(),
        context: document.getElementById('match-context').textContent.trim(),
        scores: document.getElementById('final-scores').innerText.replace(/\s+/g, ' ').trim(),
        anne: document.getElementById('anne-result-line').textContent.trim(),
        avatar: !!document.querySelector('#anne-result-avatar'),
        buttons: [...document.querySelectorAll('#game-over-modal button, #game-over-modal a')].map((b) => b.textContent.trim())
    }));
    console.log('win result:', JSON.stringify(winResult));
    if (!/You win the match/i.test(winResult.title)) bad('player victory copy is missing');
    if (!/First to 3/i.test(winResult.context)) bad('result does not state the match target');
    if (!/3/.test(winResult.scores) || !/1/.test(winResult.scores) || !/Anne/i.test(winResult.scores)) bad('final scoreline is wrong');
    if (!/is-live/.test(await page.$eval('#fireworks-canvas', (el) => el.className))) bad('victory fireworks did not start');
    if (!winResult.anne) bad('Anne did not react to the result');
    if (!winResult.avatar) bad('Anne portrait is missing from the result');
    if (!winResult.buttons.some((b) => /Play another match/i.test(b))) bad('result has no rematch action');
    await shot('e2e-match-win.png');

    await page.click('#result-settings');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('settings-modal')).display !== 'none', { timeout: 3000 });
    await page.click('#settings-match-history');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('match-history-modal')).display !== 'none', { timeout: 3000 });
    const history = await page.evaluate(() => ({
        rows: document.querySelectorAll('#match-history-list .history-row').length,
        text: document.getElementById('match-history-list').innerText.replace(/\s+/g, ' ').trim(),
        calls: [...document.querySelectorAll('#match-history-list .history-trump')].map((el) => el.textContent.trim()),
        stats: [...document.querySelectorAll('#match-history-stats .history-stat')].map((el) => ({
            label: el.querySelector('dt').textContent.trim(),
            value: el.querySelector('dd').textContent.trim()
        })),
        stored: JSON.parse(localStorage.getItem('78-match-history-v1') || '[]')
    }));
    console.log('match history:', JSON.stringify(history));
    if (history.rows < 1) bad('completed match was not added to match history');
    if (!/3.*1/.test(history.text) || !/First to 3/i.test(history.text)) bad('match history does not show the result and score');
    if (!history.calls.length) bad('match history does not show the called trump');
    if (history.stored.length < 1 || history.stored[0].result !== 'win') bad('match history was not persisted locally');
    const totals = Object.fromEntries(history.stats.map((stat) => [stat.label, stat.value]));
    if (totals.Matches !== '1' || totals.Record !== '1–0' || totals['Win rate'] !== '100%' || totals['Trump calls'] !== '1') bad(`match history totals are wrong: ${JSON.stringify(totals)}`);
    await page.click('#close-history');
    await page.click('#close-settings');

    await page.click('#play-again');
    await page.waitForSelector('#coin-toss-modal', { visible: true, timeout: 5000 });
    const rematch = await page.evaluate(() => ({
        start: getComputedStyle(document.getElementById('start-game')).display,
        modal: getComputedStyle(document.getElementById('game-over-modal')).display,
        target: GameEngine.state.matchTarget,
        started: GameEngine.state.gameStarted,
        score: `${GameEngine.state.player.score}-${GameEngine.state.computer.score}`
    }));
    if (!rematch.started || rematch.modal !== 'none' || rematch.score !== '0-0') bad('Play another match did not start a clean rematch');
    if (rematch.target !== 3) bad('rematch lost the three-point target');
    await page.evaluate(() => GameEngine.restartGame());
    await page.waitForFunction(() => !GameEngine.state.gameStarted && GameEngine.state.gamePhase === 'setup', { timeout: 5000 });

    // A loss uses the same presentation, with a different honest reaction.
    await page.evaluate(() => {
        GameEngine.state.gameStarted = true;
        GameEngine.state.gameOver = false;
        GameEngine.state.player.score = 1;
        GameEngine.state.computer.score = 3;
        checkGameEnd();
    });
    await page.waitForSelector('#game-over-modal', { visible: true, timeout: 3000 });
    const lossResult = await page.evaluate(() => ({
        title: document.getElementById('winner-announcement').textContent.trim(),
        anne: document.getElementById('anne-result-line').textContent.trim()
    }));
    console.log('loss result:', JSON.stringify(lossResult));
    if (!/Anne wins the match/i.test(lossResult.title)) bad('Anne victory copy is missing');
    if (!lossResult.anne) bad('Anne did not react after winning');
    if (/stupid|idiot|lose badly|pathetic/i.test(lossResult.anne)) bad('Anne reaction is not friendly');
    const historyAfterLoss = await page.evaluate(() => JSON.parse(localStorage.getItem('78-match-history-v1') || '[]'));
    if (historyAfterLoss.length < 2 || historyAfterLoss[0].result !== 'loss') bad('loss was not added to match history');
    const totalsAfterLoss = await page.evaluate(() => MatchHistory.summarize(MatchHistory.read()));
    if (totalsAfterLoss.played !== 2 || totalsAfterLoss.wins !== 1 || totalsAfterLoss.losses !== 1 || totalsAfterLoss.winRate !== 50) bad(`match history totals did not update after a loss: ${JSON.stringify(totalsAfterLoss)}`);
    await page.evaluate(() => { document.getElementById('play-again').click(); GameEngine.restartGame(); });
    await page.waitForFunction(() => !GameEngine.state.gameStarted && GameEngine.state.gamePhase === 'setup', { timeout: 5000 });

    // ------------------------------------------------------ settings + storage
    await page.click('#settings-btn');
    await page.waitForSelector('#settings-modal', { visible: true, timeout: 3000 });
    await page.click('.target-btn[data-target="3"]');
    await page.click('.motion-btn[data-motion="fast"]');
    await page.click('.difficulty-btn[data-difficulty="hard"]');
    await page.click('#settings-sound');
    await page.evaluate(() => {
        const input = document.getElementById('settings-volume');
        input.value = '20';
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const stored = await page.evaluate(() => ({
        raw: localStorage.getItem('78-settings-v3'),
        target: GameEngine.state.pendingMatchTarget,
        difficulty: GameEngine.state.difficulty,
        note: document.getElementById('target-note').textContent.trim(),
        sound: document.getElementById('settings-sound').getAttribute('aria-checked'),
        volume: document.getElementById('volume-value').textContent.trim(),
        mute: document.getElementById('mute-btn').getAttribute('aria-pressed')
    }));
    console.log('settings stored:', JSON.stringify(stored));
    if (!stored.raw) bad('settings were not stored');
    if (stored.target !== 3 || stored.difficulty !== 'hard') bad('settings did not reach the engine');
    if (!/Applies next match/i.test(stored.note)) bad('live target change did not explain that it applies next match');
    if (stored.sound !== 'false' || stored.volume !== '20%' || stored.mute !== 'true') bad('sound controls did not sync');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitGame();
    const persisted = await page.evaluate(() => ({
        target: GameEngine.state.pendingMatchTarget,
        difficulty: GameEngine.state.difficulty,
        hard: document.querySelector('[data-difficulty="hard"]').getAttribute('aria-pressed'),
        volume: document.getElementById('volume-value').textContent.trim(),
        muted: document.getElementById('mute-btn').getAttribute('aria-pressed')
    }));
    console.log('settings persisted:', JSON.stringify(persisted));
    if (persisted.target !== 3 || persisted.difficulty !== 'hard') bad('settings did not persist across reload');
    if (persisted.hard !== 'true' || persisted.volume !== '20%' || persisted.muted !== 'true') bad('settings UI did not restore');

    await page.evaluate(() => localStorage.setItem('78-settings-v3', '{"difficulty":"nightmare","matchTarget":"lots","volume":"loud","motion":"warp","sound":"yes","haptics":5}'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitGame();
    const sanitised = await page.evaluate(() => ({
        target: GameEngine.state.pendingMatchTarget,
        difficulty: GameEngine.state.difficulty,
        volume: document.getElementById('volume-value').textContent.trim(),
        motion: document.querySelector('.motion-btn.active') && document.querySelector('.motion-btn.active').dataset.motion,
        sound: document.getElementById('settings-sound').getAttribute('aria-checked')
    }));
    console.log('settings sanitised:', JSON.stringify(sanitised));
    if (sanitised.target !== 3 || sanitised.difficulty !== 'medium') bad('invalid stored settings were not reset');
    if (sanitised.volume !== '55%' || sanitised.motion !== 'full' || sanitised.sound !== 'true') bad('invalid settings UI is not at defaults');
    await page.evaluate(() => localStorage.removeItem('78-settings-v3'));

    console.log('\nPROBLEMS:', problems.length ? '\n  ' + problems.join('\n  ') : 'none');
    await shutdown();
    process.exit(problems.length ? 1 : 0);
})().catch(async (e) => {
    console.error('E2E FAILED:', e && e.stack || e);
    await cleanup();
    process.exit(2);
});
