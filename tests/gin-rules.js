'use strict';
/*
 * Gin Rummy rules checks (dev only).
 * Melds, deadwood, draw/discard, knock, gin, undercut, layoffs, the target and
 * a full AI match.   node gin-rules.js
 */
const G = require('../games/gin-rummy/gin-engine.js');

let checks = 0;
const problems = [];
function check(label, condition, detail) {
    checks += 1;
    console.log(`${condition ? 'ok' : 'FAIL'} - ${label}${detail === undefined ? '' : ': ' + JSON.stringify(detail)}`);
    if (!condition) problems.push(label + (detail === undefined ? '' : ': ' + JSON.stringify(detail)));
}
function eq(label, actual, expected) {
    check(label, JSON.stringify(actual) === JSON.stringify(expected), { actual, expected });
}
function seeded(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// --------------------------------------------------------------- deck / deal
const deck = G.makeDeck();
check('deck has 52 unique cards', deck.length === 52 && new Set(deck).size === 52);
check('card values use ace-low and face-ten', G.valueOf('AS') === 1 && G.valueOf('10H') === 10 && G.valueOf('KD') === 10);
check('rank order keeps J-Q-K consecutive', G.orderOf('JS') === 11 && G.orderOf('QS') === 12 && G.orderOf('KS') === 13);
check('card labels are readable', G.cardLabel('KS') === 'king of spades');

const game = G.createGame({ rng: seeded(9) });
const start = G.startMatch(game);
check('the first hand is dealt to the human', start.starter === 0 && game.turn === 0 && game.dealer === 1, start);
check('ten cards each, thirty-one in stock and one discard', game.hands.every((h) => h.length === 10) && game.stock.length === 31 && game.discard.length === 1, {
    hands: game.hands.map((h) => h.length), stock: game.stock.length, discard: game.discard.length
});
check('all 52 cards are accounted for', new Set(game.hands.flat().concat(game.stock, game.discard)).size === 52);
check('the first phase is draw', game.phase === 'draw');

// ------------------------------------------------------------- melds/deadwood
const mixed = G.bestMeld(['3H', '4H', '5H', '9S', '9D', '9C', '2C', '7D', 'KD', 'AS']);
check('a run and a set are both found', mixed.melds.length === 2 && mixed.melds.every((m) => m.cards && m.type), mixed.melds);
check('deadwood is the unmatched face value', mixed.deadwoodValue === 20, mixed);
check('deadwood cards are returned', mixed.deadwood.length === 4 && mixed.deadwood.includes('KD'));

const faceRun = G.bestMeld(['JS', 'QS', 'KS', '2H', '3H', '4H', '7C', '8D', '9S', '10C']);
check('J-Q-K is a run even though all three are worth ten', faceRun.melds.some((m) => m.type === 'run' && m.cards.includes('JS') && m.cards.includes('QS') && m.cards.includes('KS')), faceRun.melds);
check('the face-run deadwood is correct', faceRun.deadwoodValue === 34, faceRun.deadwoodValue);
check('a bare ace is one, a bare king ten', G.deadwoodValue(['AS', '5D', 'KD']) === 16);

const fourSet = G.bestMeld(['9S', '9H', '9D', '9C', '2C', '3D', '5S', '7H', '8C', '10D']);
check('a four-card set is melded', fourSet.melds.some((m) => m.cards.length === 4 && m.type === 'set'), fourSet.melds);

// ------------------------------------------------------------------- layoffs
const lay = G.layOff(['2H', '6H', '9H', '7C'], [
    { type: 'run', cards: ['3H', '4H', '5H'] },
    { type: 'set', cards: ['9S', '9D', '9C'] }
]);
check('layoffs extend runs at both ends and fill a set', JSON.stringify(lay.laidOff.sort()) === JSON.stringify(['2H', '6H', '9H'].sort()), lay);
check('defender deadwood is the remaining face value', lay.deadwoodValue === 7 && lay.deadwood[0] === '7C', lay);

// --------------------------------------------------------------- draw/discard
const drawGame = G.createGame({ rng: seeded(4) });
G.startMatch(drawGame);
const beforeTake = drawGame.discard[drawGame.discard.length - 1];
const taken = G.takeDiscard(drawGame, 0);
check('taking the discard adds it to the hand and opens discard', taken.ok && drawGame.hands[0].includes(beforeTake) && drawGame.hands[0].length === 11 && drawGame.phase === 'discard');
const stockBefore = drawGame.stock.length;
const discarded = G.discard(drawGame, 0, drawGame.hands[0][0]);
check('a plain discard passes the turn and enters draw', discarded.ok && discarded.turn === 1 && drawGame.phase === 'draw' && drawGame.stock.length === stockBefore, discarded);

const stockGame = G.createGame({ rng: seeded(8) });
G.startMatch(stockGame);
const handBefore = stockGame.hands[0].slice();
const stockCount = stockGame.stock.length;
const drew = G.drawFromStock(stockGame, 0);
check('drawing from stock adds one and opens discard', drew.ok && stockGame.hands[0].length === 11 && stockGame.stock.length === stockCount - 1 && stockGame.phase === 'discard');
check('the stock card is a real new card', stockGame.hands[0].length === handBefore.length + 1);

// --------------------------------------------------------------------- knock
function knockGame(hand, opponent, options) {
    const g = G.createGame();
    g.round = 1;
    g.phase = 'discard';
    g.turn = 0;
    g.scores = [0, 0];
    g.hands = [hand.slice(), opponent.slice()];
    g.discard = [];
    g.stock = ['2S', '3S', '4S', '5S'];
    g.target = (options && options.target) || 100;
    return g;
}

const normal = knockGame(
    ['3H', '4H', '5H', '9S', '9D', '9C', '2C', '3C', '4C', '4D', '8C'],
    ['2H', '6H', '9H', '7D', 'KS', '2D', '5D', '8D', 'JC', 'QC']
);
const normalResult = G.discard(normal, 0, '8C', { knock: true });
check('a four-deadwood hand may knock', normalResult.ok && normalResult.knock && normalResult.roundOver, normalResult);
check('the normal knock scores the deadwood difference', normalResult.result.points[0] === 48 && normalResult.result.points[1] === 0, normalResult.result);
check('the knocker melds are returned', normalResult.result.knockerMelds.length >= 2);

const gin = knockGame(
    ['3H', '4H', '5H', '2C', '3C', '4C', '5D', '6D', '7D', '8D', '8C'],
    ['2H', '6H', '9H', '7C', 'KS', '2D', '5D', '8D', 'JC', 'QC']
);
const ginResult = G.discard(gin, 0, '8C', { knock: true });
check('a zero-deadwood hand is gin', ginResult.ok && ginResult.result.gin === true && ginResult.result.points[0] >= 25, ginResult.result);
check('gin adds the 25 bonus to the opponent deadwood', ginResult.result.points[0] === 25 + ginResult.result.opponentDeadwood, ginResult.result);

const undercut = knockGame(
    ['3H', '4H', '5H', '2C', '3C', '4C', '5D', '6D', '7D', 'KD', '8S'],
    ['2H', '6H', 'AC', '5C', '4D', '8D', 'AH', '2D', '3S', '4S']
);
const undercutResult = G.discard(undercut, 0, '8S', { knock: true });
check('an equal-or-lower defender undercuts', undercutResult.ok && undercutResult.result.undercut === true, undercutResult.result);
check('an undercut gives the defender 25 plus the difference', undercutResult.result.points[1] === 26 && undercutResult.result.points[0] === 0, undercutResult.result);
check('under-cut layoffs reduce the defender deadwood', undercutResult.result.layoffs.length === 7, undercutResult.result);

const tooHigh = knockGame(
    ['3H', '4H', '5H', '9S', '9D', '6C', '2C', '7D', 'KD', 'AS', '8C'],
    ['2H', '6H', '9H', '7C', 'KS', '2D', '5D', '8D', 'JC', 'QC']
);
const rejected = G.discard(tooHigh, 0, '8C', { knock: true });
check('a hand above ten deadwood cannot knock', rejected.ok === false && rejected.reason === 'deadwood', rejected);

const target = knockGame(
    ['3H', '4H', '5H', '9S', '9D', '9C', '2C', '3C', '4C', '4D', '8C'],
    ['2H', '6H', '9H', '7D', 'KS', '2D', '5D', '8D', 'JC', 'QC']
);
target.scores = [60, 10];
target.target = 100;
G.discard(target, 0, '8C', { knock: true });
check('the match ends when a score reaches the target', target.phase === 'match-over' && target.matchWinner === 0, { scores: target.scores, winner: target.matchWinner });

const exhausted = G.createGame();
exhausted.phase = 'draw';
exhausted.turn = 0;
exhausted.stock = [];
exhausted.scores = [12, 9];
const exhaustedResult = G.drawFromStock(exhausted, 0);
check('an empty stock ends the hand in a draw', exhaustedResult.ok && exhaustedResult.roundOver && exhausted.phase === 'round-over' && exhausted.roundResult.draw === true, exhaustedResult);
eq('a drawn hand scores nothing', exhausted.scores, [12, 9]);

// ---------------------------------------------------------------- AI full match
const sim = G.createGame({ rng: seeded(2027) });
G.startMatch(sim);
let guard = 0;
let deals = 0;
let failed = null;
while (sim.phase !== 'match-over' && guard < 600) {
    guard += 1;
    if (sim.phase === 'round-over') {
        deals += 1;
        if (!G.nextRound(sim)) { failed = 'next round failed'; break; }
    } else if (sim.phase === 'draw') {
        const action = G.chooseDraw(sim, sim.turn);
        const result = action.action === 'take' ? G.takeDiscard(sim, sim.turn) : G.drawFromStock(sim, sim.turn);
        if (!result.ok) { failed = `draw failed: ${result.reason}`; break; }
        if (result.roundOver) continue;
    } else if (sim.phase === 'discard') {
        const action = G.chooseDiscard(sim, sim.turn);
        const result = G.discard(sim, sim.turn, action.card, { knock: action.action === 'knock' });
        if (!result.ok) { failed = `discard failed: ${result.reason} (${action.deadwood})`; break; }
    } else {
        failed = `unexpected phase ${sim.phase}`;
        break;
    }
}
check('AI can finish a full Gin Rummy match', failed === null, failed);
check('the simulated match reaches match-over', sim.phase === 'match-over', { phase: sim.phase, deals, guard });
check('scores never go negative', sim.scores.every((score) => Number.isFinite(score) && score >= 0), sim.scores);
check('the higher score wins the match', sim.matchWinner === (sim.scores[0] >= sim.scores[1] ? 0 : 1), { scores: sim.scores, winner: sim.matchWinner });

console.log(`\n${checks - problems.length}/${checks} checks passed`);
if (problems.length) {
    console.error('\nProblems:');
    problems.forEach((problem) => console.error(' - ' + problem));
    process.exitCode = 1;
}
