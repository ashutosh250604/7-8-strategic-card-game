/*
 * table-host.js - Anne's spoken lines at the collection tables.
 *
 * 7-8's character.js is built around that table's engine and seat markup. This
 * is the same host behaviour for Gin Rummy and Kaali Ki Begum: a short line, a
 * mood on the portrait and the browser voice when the player has it enabled.
 *
 * Presentation only. It never reads a hidden card or changes a rule, a score or
 * the AI. AnneVoice enforces the saved sound, volume and voice preferences, so
 * a muted table stays silent; the line is still shown as table text.
 */
(function () {
    'use strict';

    const MOOD_BEAT = { happy: true, impressed: true, tease: true, sorry: true };
    const HOLD = { neutral: 2800, happy: 3200, tease: 3400, impressed: 3400, focused: 3200, sorry: 3000 };

    const LINES = {
        gin: {
            welcome: [
                'Gin Rummy. Ten cards each, first to a hundred. I will try to keep my knocking polite.',
                'One hundred points between us. Draw something useful, and do not hand me the discard I need.',
                'Ten cards, one discard between us. I have been practising my innocent face.',
                'First to a hundred. Knock early if you must, but knock honestly.',
                'A quiet game, this one. Until somebody knocks on four deadwood.',
                'Draw, discard, repeat. The whole evening is in the discards, friend.'
            ],
            knock: [
                'A knock at {n}. Let us see what the deadwood says.',
                'You are knocking? Bold, with {n} left over.',
                'Knock accepted. I will be laying off whatever I can.',
                '{n} deadwood and a knock. Fine. Count them for me.',
                'A knock. I do like a player who knows when to stop drawing.'
            ],
            gin: [
                'Gin! Every card melded. That is a hand worth the wait.',
                'Gin, and not a scrap of deadwood. I am almost impressed.',
                'All ten melded. You may gloat. Briefly.',
                'Gin. I felt that one from my side of the table.'
            ],
            undercut: [
                'Undercut. I was holding less than you thought.',
                'You knocked into my hand. That is going to cost you.',
                'Undercut, and the twenty-five is mine. Sorry about the arithmetic.',
                'I let you knock. That was the trap.'
            ],
            anneGin: [
                'Gin. All ten of mine. That is the hand I was waiting for.',
                'Gin, and nothing left over. I did tell you I was drawing well.',
                'Every card melded. I would apologise, but it is such a good hand.',
                'Gin. Count the twenty-five and the deadwood, friend.'
            ],
            undercutAnne: [
                'I undercut you. My deadwood was smaller than it looked.',
                'You knocked into my hand. That is a costly mistake.',
                'Undercut, and the bonus is mine. Sorry about the arithmetic.',
                'I let you knock. That was the trap.'
            ],
            anneKnock: [
                'I am knocking. Count your deadwood carefully.',
                'A knock from me. Let us see who is holding the bricks.',
                'I have had enough drawing. Knocking.',
                'Knock. And I am fairly sure about this one.'
            ],
            matchWin: [
                'A hundred points. You took the table, and you took it properly.',
                'You win the match. I will be thinking about that discard for a while.',
                'The table is yours. Rematch? I will deal.',
                'Beaten to a hundred. I will remember the hand that decided it.'
            ],
            matchLoss: [
                'A hundred points, and the table is mine. You made me work for it.',
                'I win the match. Gracious, mostly.',
                'That is the evening. Another hundred? I have plenty of cards.',
                'Mine at last. Come back and try again.'
            ]
        },
        kaali: {
            welcome: [
                'Four at the table. The queen of spades is watching all of us.',
                'Hearts and the black queen. Keep your score low and your nerve high.',
                'Mala, Grace and I are ready. Thirteen cards each, and one card nobody wants.',
                'The first hand passes {direction}. Choose carefully what you hand me.',
                'Lowest score takes the table. The queen takes thirteen from whoever holds her.',
                'A full table. Mind the hearts, and mind your manners.'
            ],
            pass: [
                'Pass three to {name}. I will be watching what comes back.',
                'Three cards to {name}. Make them cards you will not miss.',
                'Your pass, {direction}. I do hope you are not sending me a present.',
                'Choose three for {name}. The queen is a terrible gift.',
                'Passing {direction}. I already know which three I am sending.'
            ],
            queen: [
                'The black queen finds you. Thirteen points, friend.',
                'Queen of spades. That is going to hurt the scoreboard.',
                'You took the queen. I did try to warn you.',
                'Thirteen points in one card. The table feels lighter already.'
            ],
            moon: [
                'A moon! Every heart and the queen. The rest of us take twenty-six.',
                'You shot the moon. That was not luck, that was a plan.',
                'All twenty-six points to us. You are allowed to smile.',
                'A moon at my table. I will be telling that story later.'
            ],
            moonAgainst: [
                '{name} shot the moon. Twenty-six points each, I am afraid.',
                'A moon against us. That is the whole round in one hand.',
                'The moon went to {name}. Nothing to do but deal again.'
            ],
            matchWin: [
                'Lowest score at the end. You take the table, friend.',
                'You win the match. The queen never found you when it mattered.',
                'The table is yours. I will be reviewing my passes.',
                'A clean win on points. Rematch? I will deal.',
                'You kept the hearts off your score. Well played.'
            ],
            matchLoss: [
                'The table is mine. Lowest score, and I did not even need the moon.',
                '{name} takes the match. The rest of us were counting hearts.',
                'I win this one. You made it expensive.',
                'The scoreboard is unkind to you tonight. Another round?',
                'Mine. Try not to take the queen next time.'
            ]
        }
    };

    let game = 'gin';
    let show = function () {};
    let bags = Object.create(null);
    let recent = [];
    let speechToken = 0;

    const format = (template, vars) => String(template).replace(/\{(\w+)\}/g, (_, name) => (vars && vars[name] != null ? vars[name] : ''));

    function shuffled(n) {
        const list = Array.from({ length: n }, (_, i) => i);
        for (let i = list.length - 1; i > 0; i -= 1) {
            const j = Math.floor(Math.random() * (i + 1));
            const swap = list[i];
            list[i] = list[j];
            list[j] = swap;
        }
        return list;
    }

    function draw(key, vars) {
        const bank = (LINES[game] && LINES[game][key]) || [];
        if (!bank.length) return '';
        let bag = bags[game + ':' + key];
        if (!bag || !bag.length) {
            bag = shuffled(bank.length);
            bags[game + ':' + key] = bag;
        }
        let text = '';
        for (let attempt = 0; attempt < 4 && bag.length; attempt += 1) {
            text = format(bank[bag.pop()], vars);
            if (!recent.includes(text)) break;
        }
        recent.push(text);
        if (recent.length > 12) recent.shift();
        return text;
    }

    function quiet() {
        speechToken += 1;
        if (window.AnneVoice) window.AnneVoice.stop();
        if (window.TableAvatar) window.TableAvatar.quiet();
    }

    function say(key, mood, vars) {
        const text = draw(key, vars);
        if (!text) return '';
        const tone = mood || 'neutral';
        show(text);
        if (!window.TableAvatar) return text;

        window.TableAvatar.mood(tone, { beat: !!MOOD_BEAT[tone] });
        const token = ++speechToken;
        let started = false;
        const startRing = () => {
            if (token !== speechToken || started) return;
            started = true;
            window.TableAvatar.speak(text, 12000);
        };
        const endRing = () => {
            if (token === speechToken) window.TableAvatar.quiet();
        };
        const spoken = window.AnneVoice
            ? window.AnneVoice.speak(text, tone, { onstart: startRing, onend: endRing })
            : false;
        if (!spoken) {
            window.TableAvatar.speak(text, HOLD[tone] || 3000);
            setTimeout(() => { if (token === speechToken) window.TableAvatar.quiet(); }, HOLD[tone] || 3000);
        } else {
            // A blocked utterance can skip onstart; keep the ring honest.
            setTimeout(() => { if (token === speechToken && !started) startRing(); }, 650);
        }
        return text;
    }

    function reset() {
        bags = Object.create(null);
        recent = [];
        quiet();
        if (window.TableAvatar) window.TableAvatar.mood('neutral');
    }

    function init(options) {
        const opts = options || {};
        game = opts.game === 'kaali' ? 'kaali' : 'gin';
        if (typeof opts.show === 'function') show = opts.show;
    }

    window.TableHost = {
        init,
        say,
        reset,
        quiet,
        lines: LINES
    };
})();
