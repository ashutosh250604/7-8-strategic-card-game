'use strict';
/*
 * Kaali Ki Begum rules checks (dev only).
 * Exercises the pure engine: dealing, passing rotations, following suit, the
 * first-trick restrictions, hearts broken, Q♠, shooting the moon, the target,
 * and a full AI match.   node kaali-rules.js
 */
const R = require('../games/kaali-ki-begum/kaali-engine.js');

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

// ---------------------------------------------------------------- deck/deal
const deck = R.makeDeck();
check('deck has 52 unique cards', deck.length === 52 && new Set(deck).size === 52, deck.length);
check('deck has one QS and thirteen hearts', deck.filter((c) => c === 'QS').length === 1 && deck.filter(R.isHeart).length === 13);
check('card labels are human readable', R.cardLabel('QS') === 'queen of spades' && R.cardLabel('10H') === '10 of hearts');

const game = R.createGame({ rng: seeded(11) });
const start = R.startMatch(game);
check('first round passes left', start.direction === 'left' && game.round === 1);
check('four hands of thirteen', game.hands.every((h) => h.length === 13), game.hands.map((h) => h.length));
check('all 52 cards dealt', new Set(game.hands.flat()).size === 52);
check('pass targets rotate correctly',
    R.passTarget(0, 'left') === 1 && R.passTarget(0, 'right') === 3 && R.passTarget(0, 'across') === 2 && R.passTarget(0, 'hold') === 0);

// -------------------------------------------------------------- passing
const p = R.createGame();
p.phase = 'passing';
p.passDirection = 'left';
p.hands = [
    ['2C', '3C', '4C'],
    ['5C', '6C', '7C'],
    ['8C', '9C', '10C'],
    ['JC', 'QC', 'KC']
];
check('a pass needs exactly three cards', R.submitPass(p, 0, ['2C']).ok === false);
for (let i = 0; i < 4; i += 1) {
    const result = R.submitPass(p, i, p.hands[i].slice());
    check(`player ${i} pass accepted`, result.ok === true);
}
check('pass left sends each hand one seat clockwise', p.hands[1].includes('2C') && p.hands[2].includes('5C') && p.hands[0].includes('JC'));
check('the 2C holder leads after the pass', p.phase === 'playing' && p.leader === 1 && p.turn === 1);
check('hands are still three cards after the exchange', p.hands.every((h) => h.length === 3));

// ------------------------------------------------------- legal play / suit
const follow = R.createGame();
follow.phase = 'playing';
follow.turn = 1;
follow.trickCount = 1;
follow.heartsBroken = true;
follow.hands[1] = ['2H', '3S', '4S'];
follow.trick = [{ player: 0, card: '5H' }];
eq('must follow the led suit', R.legalPlays(follow, 1), ['2H']);

const lead = R.createGame();
lead.phase = 'playing';
lead.turn = 0;
lead.trickCount = 4;
lead.heartsBroken = false;
lead.hands[0] = ['2H', '3S'];
eq('hearts cannot lead until broken', R.legalPlays(lead, 0), ['3S']);
lead.hands[0] = ['2H', '3H'];
eq('a hand of only hearts may lead hearts', R.legalPlays(lead, 0), ['2H', '3H']);

const firstLead = R.createGame();
firstLead.phase = 'playing';
firstLead.turn = 0;
firstLead.trickCount = 0;
firstLead.heartsBroken = false;
firstLead.hands[0] = ['2C', 'QS', '5H', '3S'];
eq('first lead excludes hearts and QS', R.legalPlays(firstLead, 0), ['2C', '3S']);

const firstFollow = R.createGame();
firstFollow.phase = 'playing';
firstFollow.turn = 1;
firstFollow.trickCount = 0;
firstFollow.hands[1] = ['QS', '5H', '3C'];
firstFollow.trick = [{ player: 0, card: '2S' }];
eq('a lone spade must follow on the first trick', R.legalPlays(firstFollow, 1), ['QS']);
firstFollow.hands[1] = ['5H', '3C'];
eq('first-trick void avoids hearts when possible', R.legalPlays(firstFollow, 1), ['3C']);

check('a player cannot act out of turn', R.legalPlays(follow, 2).length === 0);

// ---------------------------------------------------------- trick settlement
const winnerGame = R.createGame();
winnerGame.phase = 'playing';
winnerGame.turn = 3;
winnerGame.trickCount = 1;
winnerGame.heartsBroken = true;
winnerGame.hands = [['2D'], ['3D'], ['4D'], ['QH']];
winnerGame.trick = [
    { player: 0, card: '2S' },
    { player: 1, card: 'AS' },
    { player: 2, card: '3S' }
];
const won = R.playCard(winnerGame, 3, 'QH');
check('highest led suit wins the trick', won.trickComplete === true && won.winner === 1, won);
check('one heart is one point', won.points === 1 && winnerGame.roundPoints[1] === 1);
check('the winner leads the next trick', winnerGame.turn === 1 && winnerGame.trick.length === 0);

const queenGame = R.createGame();
queenGame.phase = 'playing';
queenGame.turn = 3;
queenGame.trickCount = 2;
queenGame.hands = [['2D'], ['3D'], ['4D'], ['4C']];
queenGame.trick = [
    { player: 0, card: '2S' },
    { player: 1, card: 'QS' },
    { player: 2, card: '3S' }
];
const queenWon = R.playCard(queenGame, 3, '4C');
check('the queen of spades is thirteen points', queenWon.points === 13 && queenWon.winner === 1, queenWon);

const brokenGame = R.createGame();
brokenGame.phase = 'playing';
brokenGame.turn = 0;
brokenGame.trickCount = 5;
brokenGame.heartsBroken = false;
brokenGame.hands = [['2H'], ['3D'], ['4D'], ['5D']];
R.playCard(brokenGame, 0, '2H');
check('playing a heart breaks hearts', brokenGame.heartsBroken === true);

const illegalGame = R.createGame();
illegalGame.phase = 'playing';
illegalGame.turn = 1;
illegalGame.trickCount = 1;
illegalGame.hands[1] = ['2H', '3S'];
illegalGame.trick = [{ player: 0, card: '5H' }];
check('an off-suit card is rejected while following', R.playCard(illegalGame, 1, '3S').ok === false);

// ------------------------------------------------------------- scoring/match
const moon = R.createGame();
moon.round = 1;
moon.roundPoints = [26, 0, 0, 0];
R.finishRound(moon);
eq('shooting the moon gives the shooter zero', moon.roundScores.points, [0, 26, 26, 26]);
eq('moon total is added to the other three', moon.scores, [0, 26, 26, 26]);
check('a moon round is not a match at zero', moon.phase === 'round-over');

const match = R.createGame();
match.round = 7;
match.scores = [95, 20, 30, 40];
match.roundPoints = [10, 0, 0, 0];
R.finishRound(match);
check('reaching the target ends the match', match.phase === 'match-over');
check('lowest total wins the match', match.matchWinner === 1, match.scores);
check('no round can be dealt after the match', R.nextRound(match) === null);

const hold = R.createGame({ rng: seeded(5) });
hold.round = 3;
R.startRound(hold);
check('the fourth hand is a hold hand', hold.passDirection === 'hold' && hold.phase === 'playing' && hold.round === 4);

// --------------------------------------------------------------- AI full match
const sim = R.createGame({ rng: seeded(2026) });
R.startMatch(sim);
let guard = 0;
let rounds = 0;
let failed = null;
while (sim.phase !== 'match-over' && guard < 900) {
    guard += 1;
    if (sim.phase === 'passing') {
        for (let i = 0; i < 4; i += 1) {
            if (sim.passes[i]) continue;
            const cards = R.choosePass(sim, i);
            const result = R.submitPass(sim, i, cards);
            if (!result.ok) { failed = `pass ${i}: ${result.reason}`; break; }
        }
    } else if (sim.phase === 'playing') {
        const player = sim.turn;
        const legal = R.legalPlays(sim, player);
        const card = R.choosePlay(sim, player);
        if (!legal.length) { failed = `no legal play for ${player}`; break; }
        if (!legal.includes(card)) { failed = `AI chose illegal ${card} for ${player}`; break; }
        const result = R.playCard(sim, player, card);
        if (!result.ok) { failed = `play rejected: ${result.reason}`; break; }
    } else if (sim.phase === 'round-over') {
        if (sim.trickCount !== 13) { failed = `round ended after ${sim.trickCount} tricks`; break; }
        rounds += 1;
        if (!R.nextRound(sim)) { failed = 'could not deal the next round'; break; }
    } else {
        failed = `unexpected phase ${sim.phase}`;
        break;
    }
}
check('AI can finish a full match without an illegal play', failed === null, failed);
check('the simulated match reaches match-over', sim.phase === 'match-over', { phase: sim.phase, rounds, guard });
check('every simulated round has thirteen tricks', rounds >= 1);
check('all scores are non-negative', sim.scores.every((score) => Number.isFinite(score) && score >= 0), sim.scores);

console.log(`\n${checks - problems.length}/${checks} checks passed`);
if (problems.length) {
    console.error('\nProblems:');
    problems.forEach((problem) => console.error(' - ' + problem));
    process.exitCode = 1;
}
