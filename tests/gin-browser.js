'use strict';
/*
 * Gin Rummy browser check (dev only).
 * Drives the real page in headless Edge over HTTP: deal, draw, select and
 * discard, the 320/390/1440 fit, knock and match dialogs, rules, file://.
 *   node gin-browser.js
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const { spawn } = require('child_process');
const puppeteer = require('puppeteer-core');

const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const root = path.resolve(__dirname, '..');
const gamePath = 'games/gin-rummy/index.html';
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
    await new Promise((r) => server.listen(8123, '127.0.0.1', r));
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edge-gin-'));
    const port = 9900 + (process.pid % 70);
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
        await page.goto(`http://127.0.0.1:8123/${gamePath}`, { waitUntil: 'load' });
        await page.waitForFunction(() => typeof GinGame !== 'undefined' && typeof GinEngine !== 'undefined', { timeout: 8000 });

        const boot = await page.evaluate(() => ({
            phase: GinGame.state.phase,
            seats: document.querySelectorAll('.g-seat').length,
            startVisible: getComputedStyle(document.getElementById('g-start')).display !== 'none',
            hand: document.querySelectorAll('#g-hand .g-card').length,
            title: document.title,
            stock: GinGame.state.stock.length,
            discard: GinGame.state.discard.length,
            anne: !!document.querySelector('.g-seat [data-anne-avatar] .aa-photo'),
            cardKit: typeof TableCards !== 'undefined' && TableCards.PIPS['7'].length === 7
        }));
        check('page boots on the start panel', boot.phase === 'idle' && boot.startVisible && boot.seats === 1, boot);
        check('the start panel has no dealt hand', boot.hand === 0);
        check('document title names the game', /Gin Rummy/i.test(boot.title), boot.title);
        check('the opponent seat uses Anne\'s portrait', boot.anne);
        check('the shared card face is present', boot.cardKit);

        // The same club sheet as the collection home: profile, coins and decks.
        await page.click('#g-club');
        await page.waitForFunction(() => {
            const layer = document.getElementById('club-layer');
            const sheet = document.getElementById('club-profile');
            return !!layer && !layer.hidden && !!sheet && !sheet.hidden;
        }, { timeout: 2500 });
        const club = await page.evaluate(() => ({
            name: document.getElementById('club-profile-name').textContent,
            deck: document.getElementById('club-profile-deck').textContent,
            coins: TableProfile.get().balance
        }));
        check('the club opens with the local profile and deck', club.name === 'You' && /Ivory/.test(club.deck), club);
        await page.click('#club-profile [data-club-daily]');
        await sleep(160);
        const daily = await page.evaluate(() => ({
            balance: TableProfile.get().balance,
            disabled: document.querySelector('#club-profile [data-club-daily]').disabled
        }));
        check('the daily table bonus pays 25 coins once', daily.balance === 25 && daily.disabled, daily);
        await page.click('#club-profile [data-club-open="store"]');
        await page.waitForFunction(() => {
            const sheet = document.getElementById('club-store');
            return !!sheet && !sheet.hidden;
        }, { timeout: 2000 });
        const store = await page.evaluate(() => ({
            decks: document.querySelectorAll('#club-store-grid .club-deck-card').length,
            balance: document.getElementById('club-store-balance').textContent
        }));
        check('the deck store shows all five decks and the wallet', store.decks === 5 && store.balance === '25', store);
        await page.keyboard.press('Escape');
        await sleep(120);
        check('the club closes with Escape', await page.evaluate(() => document.getElementById('club-layer').hidden));

        await page.click('#g-deal');
        await page.waitForSelector('.tc-shuffle[data-card-pack], .tc-shuffle', { timeout: 2500 });
        const riffle = await page.evaluate(() => ({
            layer: !!document.querySelector('.tc-shuffle'),
            pack: !!document.querySelector('.tc-shuffle-pack[data-riffle="two-packet"]'),
            cards: document.querySelectorAll('.tc-shuffle-card').length
        }));
        check('deal starts with the shared two-packet riffle', riffle.layer && riffle.pack && riffle.cards === 30, riffle);
        await page.waitForFunction(() => GinGame.state.phase === 'draw' && GinGame.state.turn === 0, { timeout: 4000 });
        await sleep(120);
        const dealt = await page.evaluate(() => ({
            phase: GinGame.state.phase,
            round: GinGame.state.round,
            hand: document.querySelectorAll('#g-hand .g-card').length,
            stock: GinGame.state.stock.length,
            discard: GinGame.state.discard.length,
            drawVisible: !document.getElementById('g-draw-actions').hidden,
            discardHidden: document.getElementById('g-discard-actions').hidden,
            startHidden: document.getElementById('g-start').hidden,
            take: document.getElementById('g-take').textContent,
            score: document.getElementById('g-score-label').textContent
        }));
        check('deal enters the first draw', dealt.phase === 'draw' && dealt.round === 1 && dealt.hand === 10, dealt);
        check('the stock has 31 cards and the discard one', dealt.stock === 31 && dealt.discard === 1, dealt);
        check('the draw actions are the only actions shown', dealt.drawVisible && dealt.discardHidden && dealt.startHidden, dealt);
        check('the take button names the top discard', /^Take (?:10|[A2-9JQK])/.test(dealt.take), dealt.take);
        const hostDeal = await page.evaluate(() => ({
            host: !!window.TableHost,
            toast: document.getElementById('g-toast').textContent,
            saved: !!localStorage.getItem('78-gin-save-v1')
        }));
        check('Anne speaks at the deal and the live hand is checkpointed',
            hostDeal.host && hostDeal.toast.length > 20 && hostDeal.saved, hostDeal);

        const faces = await page.evaluate(() => ({
            indexes: document.querySelectorAll('#g-hand .tc-idx').length,
            pips: document.querySelectorAll('#g-hand .tc-pip').length,
            courts: document.querySelectorAll('#g-hand .tc-court').length
        }));
        check('every hand card uses the shared pips or court face', faces.indexes === 20 && faces.pips + faces.courts > 0, faces);

        const top = await page.evaluate(() => GinGame.state.discard[GinGame.state.discard.length - 1]);
        await page.click('#g-take');
        await page.waitForFunction(() => GinGame.state.phase === 'discard' && GinGame.state.turn === 0, { timeout: 3000 });
        const drawn = await page.evaluate(() => ({
            hand: document.querySelectorAll('#g-hand .g-card').length,
            drawHidden: document.getElementById('g-draw-actions').hidden,
            discardVisible: !document.getElementById('g-discard-actions').hidden,
            discardDisabled: document.getElementById('g-discard').disabled,
            knockDisabled: document.getElementById('g-knock').disabled,
            chip: document.getElementById('g-player-deadwood').textContent,
            selected: document.querySelectorAll('#g-hand .is-selected').length
        }));
        check('taking the discard makes an eleven-card hand', drawn.hand === 11, drawn);
        check('the discard actions appear with nothing selected', drawn.drawHidden && drawn.discardVisible && drawn.discardDisabled && drawn.selected === 0, drawn);
        check('the deadwood chip is visible before a discard', /deadwood/.test(drawn.chip), drawn.chip);

        await page.evaluate(() => document.querySelector('#g-hand .g-card').click());
        await sleep(80);
        const selected = await page.evaluate(() => {
            const card = document.querySelector('#g-hand .is-selected');
            const value = card ? card.dataset.card : null;
            const hand = GinGame.state.hands[0];
            const preview = value ? GinEngine.bestMeld(hand.filter((c) => c !== value)) : null;
            return {
                value,
                selected: document.querySelectorAll('#g-hand .is-selected').length,
                discardDisabled: document.getElementById('g-discard').disabled,
                knockDisabled: document.getElementById('g-knock').disabled,
                deadwood: preview ? preview.deadwoodValue : null,
                chip: document.getElementById('g-player-deadwood').textContent
            };
        });
        check('clicking a card selects it and enables discard', !!selected.value && selected.selected === 1 && !selected.discardDisabled, selected);
        check('knock reflects the selected deadwood', selected.knockDisabled === (selected.deadwood > 10), selected);
        check('the selected deadwood preview is shown', /deadwood/.test(selected.chip), selected.chip);

        await page.click('#g-discard');
        await page.waitForFunction(() => {
            const s = GinGame.state;
            return s.phase === 'round-over' || s.phase === 'match-over' || (s.phase === 'draw' && s.turn === 0);
        }, { timeout: 12000 });
        const afterDiscard = await page.evaluate(() => ({
            phase: GinGame.state.phase,
            turn: GinGame.state.turn,
            hand: GinGame.state.hands[0].length,
            discard: GinGame.state.discard.length,
            resultOpen: getComputedStyle(document.getElementById('g-result-modal')).display !== 'none'
        }));
        check('the discard passes the turn and the AI finishes', afterDiscard.phase === 'round-over' || afterDiscard.phase === 'match-over' || (afterDiscard.phase === 'draw' && afterDiscard.turn === 0), afterDiscard);
        check('a live hand returns to ten cards or ends', afterDiscard.phase !== 'draw' || afterDiscard.hand === 10, afterDiscard);

        // Reset to a clean human draw for the layout and result checks.
        await page.evaluate(() => GinGame.deal());
        await page.waitForFunction(() => GinGame.state.phase === 'draw' && GinGame.state.turn === 0, { timeout: 4000 });
        const fits = [];
        for (const viewport of [
            { width: 320, height: 568, name: '320x568' },
            { width: 360, height: 800, name: '360x800' },
            { width: 390, height: 844, name: '390x844' },
            { width: 1440, height: 900, name: '1440x900' }
        ]) {
            await page.setViewport({ width: viewport.width, height: viewport.height });
            await sleep(260);
            const fit = await page.evaluate(() => {
                const cards = Array.from(document.querySelectorAll('#g-hand .g-card'));
                const rects = cards.map((card) => card.getBoundingClientRect());
                const stock = document.getElementById('g-stock-pile').getBoundingClientRect();
                const discard = document.getElementById('g-discard-pile').getBoundingClientRect();
                const actions = document.querySelector('.g-actions-panel').getBoundingClientRect();
                const line = document.querySelector('.g-player-line').getBoundingClientRect();
                const board = document.getElementById('g-board');
                const boardRect = board.getBoundingClientRect();
                const boardPad = parseFloat(getComputedStyle(board).paddingLeft);
                const size = (selector) => {
                    const r = document.querySelector(selector).getBoundingClientRect();
                    return { width: Math.round(r.width), height: Math.round(r.height) };
                };
                const font = (selector) => parseFloat(getComputedStyle(document.querySelector(selector)).fontSize);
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
                    stockLeft: Math.round(stock.left),
                    stockRight: Math.round(stock.right),
                    stockTop: Math.round(stock.top),
                    stockBottom: Math.round(stock.bottom),
                    discardLeft: Math.round(discard.left),
                    discardRight: Math.round(discard.right),
                    actionLeft: Math.round(actions.left),
                    actionRight: Math.round(actions.right),
                    lineTop: Math.round(line.top),
                    lineBottom: Math.round(line.bottom),
                    drawVisible: !document.getElementById('g-draw-actions').hidden,
                    startHidden: document.getElementById('g-start').hidden,
                    cardWidth: rects.length ? Math.round(rects[0].width) : null,
                    cardHeight: rects.length ? Math.round(rects[0].height) : null,
                    gutter: Math.round(boardRect.left + boardPad),
                    controls: [size('#g-rules'), size('#g-sound'), size('#g-draw-stock')],
                    labels: [font('#g-status'), font('#g-hint'), font('.g-pile-label'), font('.g-pile-count'), font('.g-player-line'), font('#g-player-deadwood')],
                    lineScroll: Math.round(line.scrollWidth),
                    lineWidth: Math.round(line.width)
                };
            });
            check(`${viewport.name} has no page overflow`, fit.scrollWidth <= fit.innerWidth + 1 && fit.scrollHeight <= fit.innerHeight + 1, fit);
            check(`${viewport.name} keeps ten cards on screen`, fit.cards === 10 && fit.firstLeft >= 0 && fit.lastRight <= fit.innerWidth + 1, fit);
            check(`${viewport.name} keeps the piles and actions inside the felt`, fit.stockLeft >= 0 && fit.discardRight <= fit.innerWidth + 1 && fit.stockTop >= 0 && fit.stockBottom <= fit.innerHeight + 1 && fit.actionLeft >= 0 && fit.actionRight <= fit.innerWidth + 1, fit);
            check(`${viewport.name} keeps the draw actions and player line visible`, fit.drawVisible && fit.startHidden && fit.lineTop >= 0 && fit.lineBottom <= fit.innerHeight + 1, fit);
            check(`${viewport.name} keeps the player line inside the felt`, fit.lineScroll <= fit.lineWidth + 1, { scroll: fit.lineScroll, width: fit.lineWidth });
            if (viewport.width <= 640) {
                check(`${viewport.name} keeps 52x73 hand cards`, fit.cardWidth >= 52 && fit.cardHeight >= 73, { width: fit.cardWidth, height: fit.cardHeight });
                check(`${viewport.name} keeps 36px touch controls`, fit.controls.every((control) => control.width >= 36 && control.height >= 36), fit.controls);
                check(`${viewport.name} keeps labels at 10.5px or more`, fit.labels.every((px) => px >= 10.5), fit.labels);
                check(`${viewport.name} keeps the felt gutter`, fit.gutter >= (viewport.width === 320 ? 12 : 14), fit.gutter);
            }
            fits.push(fit);
        }

        // A deterministic knock result, without waiting for the AI.
        await page.evaluate(() => {
            const s = GinGame.state;
            s.round = 3;
            s.phase = 'round-over';
            s.turn = null;
            s.scores = [42, 38];
            s.roundResult = {
                draw: false,
                knocker: 0,
                gin: false,
                undercut: false,
                points: [14, 0],
                knockerDeadwood: 4,
                opponentDeadwood: 18,
                knockerMelds: [
                    { cards: ['AS', '2S', '3S'], type: 'run' },
                    { cards: ['9H', '9D', '9C'], type: 'set' }
                ],
                knockerDeadwoodCards: ['4D'],
                layoffs: ['4S'],
                opponentDeadwoodCards: ['KS', 'QH']
            };
            GinGame.render();
            GinGame.showResult();
        });
        await page.waitForFunction(() => getComputedStyle(document.getElementById('g-result-modal')).display !== 'none', { timeout: 3000 });
        const knockResult = await page.evaluate(() => ({
            title: document.getElementById('g-result-title').textContent,
            rows: document.querySelectorAll('#g-result-scores .g-result-row').length,
            knockerRows: document.querySelectorAll('#g-result-scores .is-knocker').length,
            sections: document.querySelectorAll('#g-result-melds .g-meld-section').length,
            mini: document.querySelectorAll('#g-result-melds .g-mini-card').length,
            button: document.getElementById('g-result-next').textContent,
            copy: document.getElementById('g-result-copy').textContent
        }));
        check('knock result names the knocker and the points', /You knock/i.test(knockResult.title) && knockResult.rows === 3 && knockResult.knockerRows === 1, knockResult);
        check('knock result shows both meld sections and cards', knockResult.sections === 2 && knockResult.mini >= 7, knockResult);
        check('knock result offers the next hand', /Next hand/i.test(knockResult.button), knockResult.button);
        check('knock copy explains the deadwood difference', /4 deadwood/.test(knockResult.copy) && /18/.test(knockResult.copy), knockResult.copy);

        await page.click('#g-result-next');
        await page.waitForFunction(() => GinGame.state.round === 4 && (GinGame.state.phase === 'draw' || GinGame.state.phase === 'discard'), { timeout: 4000 });
        const next = await page.evaluate(() => ({
            round: GinGame.state.round,
            scores: GinGame.state.scores.slice(),
            modal: getComputedStyle(document.getElementById('g-result-modal')).display
        }));
        check('next hand advances the round and closes the result', next.round === 4 && next.scores[0] === 42 && next.scores[1] === 38 && next.modal === 'none', next);

        // Match result and rematch.
        await page.evaluate(() => {
            const s = GinGame.state;
            s.phase = 'match-over';
            s.turn = null;
            s.matchWinner = 0;
            s.scores = [105, 78];
            s.roundResult = {
                draw: false, knocker: 0, gin: true, undercut: false, points: [27, 0],
                knockerDeadwood: 0, opponentDeadwood: 2,
                knockerMelds: [{ cards: ['5H', '6H', '7H', '8H'], type: 'run' }],
                knockerDeadwoodCards: [], layoffs: [], opponentDeadwoodCards: ['2C', '3C']
            };
            GinGame.render();
            GinGame.showResult();
        });
        await page.waitForFunction(() => getComputedStyle(document.getElementById('g-result-modal')).display !== 'none', { timeout: 3000 });
        const matchResult = await page.evaluate(() => ({
            title: document.getElementById('g-result-title').textContent,
            kicker: document.getElementById('g-result-kicker').textContent,
            button: document.getElementById('g-result-next').textContent,
            copy: document.getElementById('g-result-copy').textContent,
            reward: document.getElementById('g-result-reward').textContent,
            rewardHidden: document.getElementById('g-result-reward').hidden,
            balance: TableProfile.get().balance,
            history: TableHistory.read('gin')[0] || null,
            saved: localStorage.getItem('78-gin-save-v1')
        }));
        check('match result names the winner and target', /You win the match/i.test(matchResult.title) && /100/.test(matchResult.copy), matchResult);
        check('match result offers a rematch', /Play again/i.test(matchResult.button), matchResult.button);
        check('a match win pays coins into the club wallet', !matchResult.rewardHidden && /coins/.test(matchResult.reward) && matchResult.balance >= 165, matchResult);
        check('a finished Gin match enters the local history and clears its save',
            matchResult.history && matchResult.history.game === 'gin' && matchResult.history.result === 'win' &&
            matchResult.history.scores[0] === 105 && matchResult.history.scores[1] === 78 && matchResult.saved === null,
            { history: matchResult.history, saved: matchResult.saved });

        await page.click('#g-result-next');
        await page.waitForFunction(() => GinGame.state.round === 1 && GinGame.state.phase === 'draw', { timeout: 4000 });
        const rematch = await page.evaluate(() => ({
            round: GinGame.state.round,
            scores: GinGame.state.scores.slice(),
            phase: GinGame.state.phase
        }));
        check('play again clears the scores and deals', rematch.round === 1 && rematch.scores.every((s) => s === 0) && rematch.phase === 'draw', rematch);

        // A refresh mid-hand must put the same cards, scores and turn back.
        const beforeReload = await page.evaluate(() => {
            const s = GinGame.state;
            s.round = 4;
            s.scores = [42, 38];
            GinGame.render();
            return {
                phase: s.phase,
                round: s.round,
                scores: s.scores.slice(),
                hands: s.hands.map((hand) => hand.slice()),
                stock: s.stock.slice(),
                discard: s.discard.slice(),
                turn: s.turn,
                saved: !!localStorage.getItem('78-gin-save-v1')
            };
        });
        await page.reload({ waitUntil: 'load' });
        await page.waitForFunction(() => typeof GinGame !== 'undefined' && GinGame.state.phase !== 'idle', { timeout: 8000 });
        const afterReload = await page.evaluate(() => {
            const s = GinGame.state;
            return {
                phase: s.phase,
                round: s.round,
                scores: s.scores.slice(),
                hands: s.hands.map((hand) => hand.slice()),
                stock: s.stock.slice(),
                discard: s.discard.slice(),
                turn: s.turn,
                startHidden: document.getElementById('g-start').hidden,
                toast: document.getElementById('g-toast').textContent
            };
        });
        const restoredState = {
            phase: afterReload.phase,
            round: afterReload.round,
            scores: afterReload.scores,
            hands: afterReload.hands,
            stock: afterReload.stock,
            discard: afterReload.discard,
            turn: afterReload.turn
        };
        const savedState = {
            phase: beforeReload.phase,
            round: beforeReload.round,
            scores: beforeReload.scores,
            hands: beforeReload.hands,
            stock: beforeReload.stock,
            discard: beforeReload.discard,
            turn: beforeReload.turn
        };
        check('a reload restores a live Gin hand card for card',
            beforeReload.saved && JSON.stringify(restoredState) === JSON.stringify(savedState), { beforeReload, afterReload });
        check('the restored hand opens on the table, not the start panel',
            afterReload.startHidden && /restored/i.test(afterReload.toast), afterReload);

        await page.click('#g-club');
        await page.waitForFunction(() => !document.getElementById('club-layer').hidden, { timeout: 2000 });
        const ginHistory = await page.evaluate(() => ({
            hidden: document.getElementById('club-matches').hidden,
            count: document.querySelectorAll('#club-matches-list .club-match').length,
            text: document.getElementById('club-matches-list').textContent
        }));
        check('the club profile lists the finished Gin match after a reload',
            !ginHistory.hidden && ginHistory.count === 1 && /Gin Rummy/.test(ginHistory.text) && /105/.test(ginHistory.text), ginHistory);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.getElementById('club-layer').hidden, { timeout: 2000 });

        // A scored hand must reopen its result sheet, not just its table.
        const roundOver = await page.evaluate(() => {
            const s = GinGame.state;
            s.phase = 'round-over';
            s.turn = null;
            s.round = 4;
            s.scores = [42, 38];
            s.roundResult = {
                draw: false,
                reason: 'knock',
                knocker: 0,
                gin: false,
                undercut: false,
                points: [14, 0],
                knockerDeadwood: 4,
                opponentDeadwood: 18,
                knockerMelds: [{ cards: ['2C', '3C', '4C'], type: 'run' }],
                knockerDeadwoodCards: ['5C', '6C', '7C', '8C', '9C', '10C', 'JC'],
                layoffs: ['QC'],
                opponentDeadwoodCards: ['KC', '2D', '3D', '4D', '5D', '6D', '7D', '8D', '9D'],
                discarded: 'QD'
            };
            GinGame.render();
            GinGame.showResult();
            return {
                saved: !!localStorage.getItem('78-gin-save-v1'),
                title: document.getElementById('g-result-title').textContent
            };
        });
        check('a completed Gin hand is saved as a round-over checkpoint',
            roundOver.saved && /You knock/i.test(roundOver.title), roundOver);
        await page.reload({ waitUntil: 'load' });
        await page.waitForFunction(() => typeof GinGame !== 'undefined' && GinGame.state.phase === 'round-over'
            && getComputedStyle(document.getElementById('g-result-modal')).display !== 'none', { timeout: 8000 });
        const restoredRound = await page.evaluate(() => ({
            title: document.getElementById('g-result-title').textContent,
            kicker: document.getElementById('g-result-kicker').textContent,
            rows: document.querySelectorAll('#g-result-scores .g-result-row').length,
            saved: !!localStorage.getItem('78-gin-save-v1')
        }));
        check('a round-over reload reopens the Gin result sheet',
            /You knock/i.test(restoredRound.title) && /Hand 4/.test(restoredRound.kicker) && restoredRound.rows === 3 && restoredRound.saved,
            restoredRound);
        await page.click('#g-result-next');
        await page.waitForFunction(() => GinGame.state.round === 5 && (GinGame.state.phase === 'draw' || GinGame.state.phase === 'discard'), { timeout: 4000 });

        await page.click('#g-rules');
        await page.waitForFunction(() => getComputedStyle(document.getElementById('g-rules-modal')).display !== 'none', { timeout: 2000 });
        const rules = await page.evaluate(() => ({
            visible: getComputedStyle(document.getElementById('g-rules-modal')).display,
            title: document.getElementById('g-rules-title').textContent,
            copy: document.getElementById('g-rules-modal').textContent
        }));
        check('rules open with melds, knocking and gin', rules.visible !== 'none' && /Gin Rummy/i.test(rules.title) && /undercut/i.test(rules.copy) && /Gin/.test(rules.copy), rules.title);
        await page.click('#g-rules-close');
        await sleep(180);
        check('rules close', await page.$eval('#g-rules-modal', (el) => getComputedStyle(el).display === 'none'));

        // A modal keeps keyboard focus inside it until it closes.
        await page.click('#g-rules');
        await page.waitForFunction(() => getComputedStyle(document.getElementById('g-rules-modal')).display !== 'none', { timeout: 2000 });
        await page.evaluate(() => document.getElementById('g-rules-close').focus());
        for (let i = 0; i < 4; i += 1) await page.keyboard.press('Tab');
        const trapped = await page.evaluate(() => {
            const modal = document.getElementById('g-rules-modal');
            const active = document.activeElement;
            return { inside: modal.contains(active), tag: active && active.tagName };
        });
        check('tab keeps focus inside the rules modal', trapped.inside, trapped);
        await page.keyboard.press('Escape');
        await sleep(180);
        const restored = await page.evaluate(() => ({
            open: getComputedStyle(document.getElementById('g-rules-modal')).display !== 'none',
            focus: document.activeElement && document.activeElement.id
        }));
        check('escape closes rules and returns focus to the opener', !restored.open && restored.focus === 'g-rules', restored);

        // The New button cannot be reached through an open result sheet.
        await page.evaluate(() => {
            const s = GinGame.state;
            s.phase = 'round-over';
            s.turn = null;
            s.roundResult = {
                draw: true, knocker: null, gin: false, undercut: false, points: [0, 0],
                knockerDeadwood: 0, opponentDeadwood: 0,
                knockerMelds: [], knockerDeadwoodCards: [], layoffs: [], opponentDeadwoodCards: []
            };
            GinGame.render();
            GinGame.showResult();
        });
        await page.waitForFunction(() => getComputedStyle(document.getElementById('g-result-modal')).display !== 'none', { timeout: 3000 });
        const resultGuard = await page.evaluate(() => {
            const modal = document.getElementById('g-result-modal');
            const first = document.getElementById('g-result-next');
            first.focus();
            const before = GinGame.state.phase;
            document.getElementById('g-new').click();
            return {
                phase: GinGame.state.phase,
                unchanged: GinGame.state.phase === before,
                confirmHidden: getComputedStyle(document.getElementById('g-confirm-modal')).display === 'none',
                focusInside: modal.contains(document.activeElement)
            };
        });
        check('New is unreachable behind the result sheet', resultGuard.unchanged && resultGuard.confirmHidden, resultGuard);
        check('the result sheet keeps focus', resultGuard.focusInside, resultGuard);

        // The page must remain a folder game: no build, no server-only APIs.
        await page.click('#g-result-next');
        await page.click('#g-rules');
        await sleep(180);
        await page.keyboard.press('Escape');
        await sleep(180);

        // A malformed result is rejected before the result sheet can index it.
        const malformed = await page.evaluate(() => {
            // The pagehide checkpoint would otherwise replace the payload with
            // the live hand before the reload; pin this reload to the corrupt save.
            if (window.TableSession) window.TableSession.save = () => false;
            const s = GinGame.state;
            const state = {
                names: s.names.slice(),
                scores: s.scores.slice(),
                round: s.round,
                target: 100,
                phase: 'round-over',
                hands: s.hands.map((hand) => hand.slice()),
                stock: s.stock.slice(),
                discard: s.discard.slice(),
                turn: null,
                dealer: s.dealer,
                starter: s.starter,
                roundResult: {
                    draw: false, knocker: 0, gin: false, undercut: false, points: [14, 0],
                    knockerDeadwood: 4, opponentDeadwood: 18,
                    knockerMelds: 'not-an-array', knockerDeadwoodCards: [],
                    layoffs: [], opponentDeadwoodCards: []
                },
                matchWinner: null,
                matchId: null
            };
            localStorage.setItem('78-gin-save-v1', JSON.stringify({ v: 1, savedAt: Date.now(), state }));
            return true;
        });
        await page.reload({ waitUntil: 'load' });
        await page.waitForFunction(() => typeof GinGame !== 'undefined', { timeout: 8000 });
        const rejected = await page.evaluate(() => ({
            phase: GinGame.state.phase,
            startVisible: getComputedStyle(document.getElementById('g-start')).display !== 'none',
            saved: localStorage.getItem('78-gin-save-v1')
        }));
        check('a corrupt Gin round result is dropped instead of opening a broken sheet',
            malformed && rejected.phase === 'idle' && rejected.startVisible && rejected.saved === null, rejected);

        // The page must remain a folder game: no build, no server-only APIs.
        const fileUrl = require('url').pathToFileURL(path.join(root, gamePath)).href;
        await page.goto(fileUrl, { waitUntil: 'load' });
        await page.waitForFunction(() => typeof GinGame !== 'undefined', { timeout: 6000 });
        const offline = await page.evaluate(() => ({
            phase: GinGame.state.phase,
            startVisible: getComputedStyle(document.getElementById('g-start')).display !== 'none',
            engine: typeof GinEngine === 'object'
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
