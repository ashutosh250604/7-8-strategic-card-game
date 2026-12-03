'use strict';
/*
 * Kaali Ki Begum browser check (dev only).
 * Drives the real page in headless Edge over HTTP: deal, pass three, play a
 * legal card, the 320/390/1440 fit, both result dialogs, and console errors.
 *   node kaali-browser.js
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer-core');

const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root = path.resolve(__dirname, '..');
const gamePath = 'games/kaali-ki-begum/index.html';
const outDir = path.join(__dirname, 'out');
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MIME = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
    '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
    '.webmanifest': 'application/manifest+json', '.mp3': 'audio/mpeg', '.wav': 'audio/wav'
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
let checks = 0;
function check(label, condition, detail) {
    checks += 1;
    console.log(`${condition ? 'ok' : 'FAIL'} - ${label}${detail === undefined ? '' : ': ' + JSON.stringify(detail)}`);
    if (!condition) problems.push(label + (detail === undefined ? '' : ': ' + JSON.stringify(detail)));
}

(async () => {
    await new Promise((r) => server.listen(8121, '127.0.0.1', r));
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-kaali-'));
    const port = 9820 + (process.pid % 70);
    const proc = spawn(EDGE, [
        '--headless=new', '--no-first-run', '--mute-audio',
        '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, 'about:blank'
    ], { stdio: 'ignore' });

    let browser = null;
    for (let i = 0; i < 60 && !browser; i += 1) {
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
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => {
        if (m.type() === 'error' && !/ERR_BLOCKED_BY_CLIENT/.test(m.text())) errors.push('console: ' + m.text());
    });
    page.on('requestfailed', (r) => {
        if (!/ERR_BLOCKED_BY_CLIENT/.test(String(r.failure() && r.failure().errorText))) {
            errors.push('requestfailed: ' + r.url());
        }
    });

    try {
        await page.goto(`http://127.0.0.1:8121/${gamePath}`, { waitUntil: 'load' });
        await page.waitForFunction(() => typeof KaaliGame !== 'undefined' && typeof KaaliEngine !== 'undefined', { timeout: 8000 });

        const boot = await page.evaluate(() => ({
            phase: KaaliGame.state.phase,
            seats: document.querySelectorAll('.k-seat').length,
            startVisible: getComputedStyle(document.getElementById('k-start')).display !== 'none',
            hand: document.querySelectorAll('#k-hand .k-card').length,
            title: document.title,
            anne: !!document.querySelector('.tc-host [data-anne-avatar] .aa-photo'),
            anneSeat: !!document.querySelector('.k-seat[data-seat="2"] [data-anne-avatar] .aa-photo'),
            anneName: (document.querySelector('.k-seat[data-seat="2"] [data-name]') || {}).textContent,
            cardKit: typeof TableCards !== 'undefined' && TableCards.PIPS['10'].length === 10
        }));
        check('page boots on the start panel', boot.phase === 'idle' && boot.startVisible && boot.seats === 3, boot);
        check('the start panel has no dealt hand', boot.hand === 0);
        check('document title names the game', /Kaali Ki Begum/i.test(boot.title), boot.title);
        check('the start panel uses Anne\'s portrait as host', boot.anne);
        check('Anne takes the north seat with the same portrait', boot.anneSeat && boot.anneName === 'Anne', boot);
        check('the shared card face is present', boot.cardKit);

        await page.click('#k-club');
        await page.waitForFunction(() => {
            const layer = document.getElementById('club-layer');
            const sheet = document.getElementById('club-profile');
            return !!layer && !layer.hidden && !!sheet && !sheet.hidden;
        }, { timeout: 2500 });
        const club = await page.evaluate(() => ({
            coins: document.querySelector('#club-profile [data-club-coins]').textContent,
            daily: !!document.querySelector('#club-profile [data-club-daily]')
        }));
        check('the club opens with a wallet and daily bonus', club.coins === '0' && club.daily, club);
        await page.keyboard.press('Escape');
        await sleep(120);

        await page.click('#k-deal');
        await page.waitForSelector('.tc-shuffle', { timeout: 2500 });
        const riffle = await page.evaluate(() => ({
            layer: !!document.querySelector('.tc-shuffle'),
            pack: !!document.querySelector('.tc-shuffle-pack[data-riffle="two-packet"]'),
            cards: document.querySelectorAll('.tc-shuffle-card').length
        }));
        check('deal starts with the shared two-packet riffle', riffle.layer && riffle.pack && riffle.cards === 30, riffle);
        await page.waitForFunction(() => KaaliGame.state.phase === 'passing', { timeout: 4000 });
        await sleep(120);
        const passing = await page.evaluate(() => ({
            phase: KaaliGame.state.phase,
            round: KaaliGame.state.round,
            direction: KaaliGame.state.passDirection,
            hand: document.querySelectorAll('#k-hand .k-card').length,
            panel: !document.getElementById('k-pass').hidden,
            copy: document.getElementById('k-pass-copy').textContent,
            count: document.getElementById('k-pass-count').textContent,
            disabled: document.getElementById('k-pass-confirm').disabled,
            startHidden: document.getElementById('k-start').hidden
        }));
        check('deal enters the left pass', passing.phase === 'passing' && passing.round === 1 && passing.direction === 'left', passing);
        check('pass panel and thirteen cards are visible', passing.panel && passing.hand === 13 && passing.startHidden, passing);
        check('pass panel names the target and starts empty', /Mala/.test(passing.copy) && /0 \/ 3/.test(passing.count) && passing.disabled, passing);

        const faces = await page.evaluate(() => ({
            indexes: document.querySelectorAll('#k-hand .tc-idx').length,
            pips: document.querySelectorAll('#k-hand .tc-pip').length,
            courts: document.querySelectorAll('#k-hand .tc-court').length
        }));
        check('every hand card uses the shared pips or court face', faces.indexes === 26 && faces.pips + faces.courts > 0, faces);

        for (let i = 0; i < 3; i += 1) {
            await page.evaluate((index) => {
                const cards = document.querySelectorAll('#k-hand .k-card');
                if (cards[index]) cards[index].click();
            }, i);
            await sleep(60);
        }
        const picked = await page.evaluate(() => ({
            count: document.getElementById('k-pass-count').textContent,
            disabled: document.getElementById('k-pass-confirm').disabled,
            selected: document.querySelectorAll('#k-hand .k-card.is-selected').length
        }));
        check('three selected cards enable the pass', /3 \/ 3/.test(picked.count) && !picked.disabled && picked.selected === 3, picked);

        await page.click('#k-pass-confirm');
        await page.waitForFunction(() => KaaliGame.state.phase === 'playing', { timeout: 4000 });
        const afterPass = await page.evaluate(() => ({
            hand: KaaliGame.state.hands[0].length,
            total: KaaliGame.state.hands.reduce((n, h) => n + h.length, 0),
            leader: KaaliGame.state.leader,
            turn: KaaliGame.state.turn,
            panelHidden: document.getElementById('k-pass').hidden,
            twoClubs: KaaliGame.state.hands[KaaliGame.state.leader].includes('2C')
        }));
        check('passing leaves thirteen cards each and the 2C leads', afterPass.hand === 13 && afterPass.total === 52 && afterPass.twoClubs, afterPass);
        check('the pass panel closes when play starts', afterPass.panelHidden);

        await page.waitForFunction(() => KaaliGame.state.phase === 'playing' && KaaliGame.state.turn === 0, { timeout: 10000 });
        const card = await page.evaluate(() => KaaliEngine.legalPlays(KaaliGame.state, 0)[0]);
        check('a legal card exists on the human turn', typeof card === 'string', card);
        await page.evaluate((value) => {
            document.querySelector(`#k-hand [data-card="${value}"]`).click();
        }, card);
        await sleep(80);
        await page.evaluate((value) => {
            document.querySelector(`#k-hand [data-card="${value}"]`).click();
        }, card);
        await page.waitForFunction(() => KaaliGame.state.hands[0].length === 12, { timeout: 3000 });
        const afterPlay = await page.evaluate(() => ({
            hand: KaaliGame.state.hands[0].length,
            trick: KaaliGame.state.trick.length,
            played: KaaliGame.state.trick.some((entry) => entry.player === 0)
        }));
        check('a second tap plays the selected card', afterPlay.hand === 12, afterPlay);

        await sleep(1600);
        const mid = await page.evaluate(() => ({
            phase: KaaliGame.state.phase,
            hand: KaaliGame.state.hands[0].length,
            trick: KaaliGame.state.trick.length,
            busy: !document.getElementById('k-status').textContent.includes('Your')
        }));
        check('the table keeps playing after the human card', ['playing', 'round-over', 'match-over'].includes(mid.phase), mid);

        // Reset to a clean passing hand for the layout pass.
        await page.evaluate(() => KaaliGame.deal());
        await page.waitForFunction(() => KaaliGame.state.phase === 'passing', { timeout: 4000 });
        const fits = [];
        for (const viewport of [
            { width: 320, height: 568, name: '320x568' },
            { width: 390, height: 844, name: '390x844' },
            { width: 1440, height: 900, name: '1440x900' }
        ]) {
            await page.setViewport({ width: viewport.width, height: viewport.height });
            await sleep(260);
            const fit = await page.evaluate(() => {
                const cards = Array.from(document.querySelectorAll('#k-hand .k-card'));
                const rects = cards.map((card) => card.getBoundingClientRect());
                const pass = document.getElementById('k-pass').getBoundingClientRect();
                return {
                    scrollWidth: document.documentElement.scrollWidth,
                    scrollHeight: document.documentElement.scrollHeight,
                    innerWidth,
                    innerHeight,
                    cards: cards.length,
                    firstLeft: rects.length ? Math.round(rects[0].left) : null,
                    lastRight: rects.length ? Math.round(rects[rects.length - 1].right) : null,
                    cardTop: rects.length ? Math.round(rects[0].top) : null,
                    cardBottom: rects.length ? Math.round(rects[0].bottom) : null,
                    passLeft: Math.round(pass.left),
                    passRight: Math.round(pass.right),
                    passTop: Math.round(pass.top),
                    passBottom: Math.round(pass.bottom),
                    passVisible: !document.getElementById('k-pass').hidden
                };
            });
            check(`${viewport.name} has no page overflow`, fit.scrollWidth <= fit.innerWidth + 1 && fit.scrollHeight <= fit.innerHeight + 1, fit);
            check(`${viewport.name} keeps thirteen cards on screen`, fit.cards === 13 && fit.firstLeft >= 0 && fit.lastRight <= fit.innerWidth + 1, fit);
            check(`${viewport.name} keeps the pass panel on screen`, fit.passVisible && fit.passLeft >= 0 && fit.passRight <= fit.innerWidth + 1 && fit.passTop >= 0 && fit.passBottom <= fit.innerHeight + 1, fit);
            fits.push(fit);
        }

        // Round result dialog and next hand.
        await page.evaluate(() => {
            const s = KaaliGame.state;
            s.round = 4;
            s.phase = 'round-over';
            s.scores = [50, 60, 45, 55];
            s.roundPoints = [7, 13, 0, 6];
            s.roundScores = { points: [7, 13, 0, 6], raw: [7, 13, 0, 6], shooter: null };
            s.trickCount = 13;
            KaaliGame.render();
            KaaliGame.showResult();
        });
        await page.waitForFunction(() => getComputedStyle(document.getElementById('k-result-modal')).display !== 'none', { timeout: 3000 });
        const roundResult = await page.evaluate(() => ({
            title: document.getElementById('k-result-title').textContent,
            rows: document.querySelectorAll('#k-result-scores .k-result-row').length,
            button: document.getElementById('k-result-next').textContent,
            low: document.querySelectorAll('#k-result-scores .is-low').length
        }));
        check('round result shows four rows and a low winner', roundResult.rows === 5 && roundResult.low === 1, roundResult);
        check('round result offers the next hand', /Next round/i.test(roundResult.button), roundResult);

        await page.click('#k-result-next');
        await page.waitForFunction(() => KaaliGame.state.round === 5 && KaaliGame.state.phase === 'passing', { timeout: 3000 });
        const next = await page.evaluate(() => ({
            round: KaaliGame.state.round,
            phase: KaaliGame.state.phase,
            modal: getComputedStyle(document.getElementById('k-result-modal')).display
        }));
        check('next round deals again and closes the result', next.round === 5 && next.phase === 'passing' && next.modal === 'none', next);

        // Match result and play again.
        await page.evaluate(() => {
            const s = KaaliGame.state;
            s.round = 8;
            s.phase = 'match-over';
            s.matchWinner = 1;
            s.scores = [101, 20, 30, 40];
            s.roundScores = { points: [13, 0, 4, 3], raw: [13, 0, 4, 3], shooter: null };
            s.roundPoints = [13, 0, 4, 3];
            s.trickCount = 13;
            KaaliGame.render();
            KaaliGame.showResult();
        });
        await page.waitForFunction(() => getComputedStyle(document.getElementById('k-result-modal')).display !== 'none', { timeout: 3000 });
        const matchResult = await page.evaluate(() => ({
            title: document.getElementById('k-result-title').textContent,
            button: document.getElementById('k-result-next').textContent,
            copy: document.getElementById('k-result-copy').textContent,
            rewardHidden: document.getElementById('k-result-reward').hidden,
            balance: TableProfile.get().balance
        }));
        check('match result names the low-score winner', /Mala takes the table/i.test(matchResult.title), matchResult);
        check('match result offers a rematch', /Play again/i.test(matchResult.button), matchResult);
        check('match copy states the low-score rule', /Lowest total/i.test(matchResult.copy), matchResult);
        check('a loss records the match without minting coins', matchResult.rewardHidden && matchResult.balance === 0, matchResult);

        await page.click('#k-result-next');
        await page.waitForFunction(() => KaaliGame.state.round === 1 && KaaliGame.state.phase === 'passing', { timeout: 4000 });
        const rematch = await page.evaluate(() => ({
            round: KaaliGame.state.round,
            scores: KaaliGame.state.scores,
            phase: KaaliGame.state.phase
        }));
        check('play again clears the scores and deals', rematch.round === 1 && rematch.scores.every((s) => s === 0) && rematch.phase === 'passing', rematch);

        // Rules dialog.
        await page.click('#k-rules');
        await page.waitForFunction(() => getComputedStyle(document.getElementById('k-rules-modal')).display !== 'none', { timeout: 2000 });
        const rules = await page.evaluate(() => ({
            visible: getComputedStyle(document.getElementById('k-rules-modal')).display,
            title: document.getElementById('k-rules-title').textContent,
            copy: document.getElementById('k-rules-modal').textContent
        }));
        check('rules open with the pass and moon rules', rules.visible !== 'none' && /Kaali Ki Begum/i.test(rules.title) && /Shoot the moon/i.test(rules.copy) && /queen of spades/i.test(rules.copy), rules.title);
        await page.click('#k-rules-close');
        await sleep(180);
        check('rules close', await page.$eval('#k-rules-modal', (el) => getComputedStyle(el).display === 'none'));

        // The new page must remain a folder game: no build, no server-only APIs.
        const fileUrl = require('url').pathToFileURL(path.join(root, gamePath)).href;
        await page.goto(fileUrl, { waitUntil: 'load' });
        await page.waitForFunction(() => typeof KaaliGame !== 'undefined', { timeout: 6000 });
        const offline = await page.evaluate(() => ({
            phase: KaaliGame.state.phase,
            startVisible: getComputedStyle(document.getElementById('k-start')).display !== 'none',
            engine: typeof KaaliEngine === 'object'
        }));
        check('the page boots from file:// without a server', offline.phase === 'idle' && offline.startVisible && offline.engine, offline);

        await page.setViewport({ width: 1440, height: 900 });
        await sleep(200);
        if (errors.length) {
            console.log('BROWSER ERRORS:', JSON.stringify(errors, null, 2));
            problems.push(...errors);
        }
        check('no page errors or broken requests', errors.length === 0, errors.slice(0, 4));
    } finally {
        try { await browser.close(); } catch (e) { /* already gone */ }
        proc.kill();
        server.close();
    }

    console.log(`\n${checks - problems.length}/${checks} checks passed`);
    if (problems.length) {
        console.error('\nProblems:');
        problems.forEach((problem) => console.error(' - ' + problem));
        process.exitCode = 1;
    }
})().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
