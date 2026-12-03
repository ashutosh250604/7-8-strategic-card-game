/*
 * table-standard.js - the collection's shared table language.
 *
 * One card face for every game: ivory stock, pips for number cards, a framed
 * court card and the same corner index. One riffle for every deal: two packets,
 * a three-wave cascade and a squared pack. The 7-8 table established this
 * language; Gin Rummy and Kaali Ki Begum use it here instead of their own
 * simplified faces and silent deal.
 *
 * Presentation only. No rules, scores or engine state live in this file.
 */
(function () {
    'use strict';

    const GLYPH = {
        H: '\u2665\uFE0E',
        D: '\u2666\uFE0E',
        C: '\u2663\uFE0E',
        S: '\u2660\uFE0E'
    };

    // Pip positions for every rank. The 7-A coordinates are exactly the ones
    // the 7-8 table uses, so the same cards read the same way at every table.
    const PIPS = {
        '2': [[50, 24], [50, 76]],
        '3': [[50, 22], [50, 50], [50, 78]],
        '4': [[28, 24], [72, 24], [28, 76], [72, 76]],
        '5': [[28, 24], [72, 24], [50, 50], [28, 76], [72, 76]],
        '6': [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
        '7': [[28, 22], [72, 22], [28, 50], [72, 50], [28, 78], [72, 78], [50, 36]],
        '8': [[28, 22], [72, 22], [28, 41], [72, 41], [28, 59], [72, 59], [28, 78], [72, 78]],
        '9': [[28, 22], [72, 22], [28, 41], [72, 41], [28, 59], [72, 59], [28, 78], [72, 78], [50, 50]],
        '10': [[28, 22], [72, 22], [28, 41], [72, 41], [28, 59], [72, 59], [28, 78], [72, 78], [50, 31], [50, 69]]
    };

    function glyphFor(suit) {
        return GLYPH[String(suit || '').toUpperCase()] || String(suit || '');
    }

    function faceHTML(rank, suit) {
        const glyph = glyphFor(suit);
        let center;
        if (rank === 'A') {
            center = `<span class="tc-ace">${glyph}</span>`;
        } else if (PIPS[rank]) {
            center = PIPS[rank].map(([x, y]) =>
                `<span class="tc-pip${y > 50 ? ' flip' : ''}" style="left:${x}%;top:${y}%">${glyph}</span>`
            ).join('');
        } else {
            center = `<span class="tc-court"><b>${rank}</b><i>${glyph}</i></span>`;
        }
        return `<span class="tc-idx tl"><b>${rank}</b><i>${glyph}</i></span>`
            + `<span class="tc-center">${center}</span>`
            + `<span class="tc-idx br"><b>${rank}</b><i>${glyph}</i></span>`;
    }

    // A tiny face for result sheets and anything that needs a card at a glance.
    function miniHTML(rank, suit) {
        return `<span class="tc-mini-rank">${rank}</span><i class="tc-mini-suit">${glyphFor(suit)}</i>`;
    }

    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    function prefersCalm() {
        try {
            if (window.TableSettings && TableSettings.get().motion === 'reduced') return true;
        } catch (e) { /* settings are optional */ }
        try {
            if (document.documentElement.dataset.motion === 'reduced') return true;
            return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
        } catch (e) {
            return false;
        }
    }

    /*
     * The riffle. The pack is built from the same back variables as the table,
     * so every deck theme shuffles in its own colours. Resolves when the pack
     * has been squared and removed; the caller deals after that.
     */
    function shuffle(options) {
        const opts = options || {};
        const calm = opts.calm === true || prefersCalm();
        const count = Math.max(8, Math.min(52, Number(opts.cards) || 30));
        const half = Math.floor(count / 2);

        // A second deal can arrive before the first pack lands; never stack two.
        document.querySelectorAll('.tc-shuffle').forEach((el) => el.remove());
        const layer = document.createElement('div');
        layer.className = 'tc-shuffle';
        layer.setAttribute('aria-hidden', 'true');
        const pack = document.createElement('div');
        pack.className = 'tc-shuffle-pack';
        pack.dataset.riffle = 'two-packet';
        pack.dataset.cards = String(count);
        for (let i = 0; i < count; i += 1) {
            const card = document.createElement('span');
            card.className = 'tc-shuffle-card';
            card.style.setProperty('--i', String(i));
            card.style.transform = `translate3d(0, ${-i * 0.35}px, 0)`;
            pack.appendChild(card);
        }
        const label = document.createElement('p');
        label.className = 'tc-shuffle-label';
        label.textContent = opts.label || 'Shuffling the deck';
        layer.append(pack, label);
        document.body.appendChild(layer);

        return new Promise((resolve) => {
            let done = false;
            const finish = async () => {
                if (done) return;
                done = true;
                layer.classList.remove('is-live');
                await wait(180);
                layer.remove();
                resolve();
            };

            requestAnimationFrame(() => layer.classList.add('is-live'));

            if (calm) {
                wait(620).then(finish);
                return;
            }

            const cards = Array.from(pack.children);
            const split = Math.max(20, pack.getBoundingClientRect().width * 0.62);
            const order = [];
            for (let i = 0; i < half; i += 1) order.push(i, i + half);

            const splitAt = (index) => {
                const left = index < half;
                const n = index % half;
                return {
                    left,
                    n,
                    x: (left ? -1 : 1) * (split + n * 0.16),
                    y: (left ? -3.4 : 0.8) - n * 1.2,
                    rotation: left ? 9.5 : -8.5
                };
            };

            const run = async () => {
                try {
                    await animate();
                } catch (e) {
                    // A blocked animation must never stall the deal behind it.
                }
                finish();
            };

            const animate = async () => {
                await wait(190);
                cards.forEach((card, index) => {
                    const spot = splitAt(index);
                    card.animate([
                        { transform: card.style.transform },
                        { transform: `translate3d(${spot.x}px, ${spot.y}px, 0) rotate(${spot.rotation}deg)` }
                    ], {
                        duration: 210,
                        delay: spot.n * 2,
                        easing: 'cubic-bezier(.2,.8,.2,1)',
                        fill: 'both'
                    });
                });

                await wait(430);
                order.forEach((index, n) => {
                    const spot = splitAt(index);
                    const wave = Math.floor(n / Math.max(4, Math.floor(count / 3)));
                    const within = n % Math.max(4, Math.floor(count / 3));
                    const at = wave * 280 + within * 26;
                    const landY = -n * 0.9;
                    cards[index].animate([
                        { transform: `translate3d(${spot.x}px, ${spot.y}px, 0) rotate(${spot.rotation}deg)` },
                        { transform: `translate3d(0, ${landY - 3.5}px, 0) rotate(${((index % 3) - 1) * 0.8}deg)` },
                        { transform: `translate3d(0, ${landY}px, 0) rotate(0deg)` }
                    ], {
                        duration: 190,
                        delay: at,
                        easing: 'cubic-bezier(.2,.8,.2,1)',
                        fill: 'both'
                    });
                });

                await wait(1120);
                pack.animate([
                    { transform: 'translateY(0) scale(1) rotate(0deg)' },
                    { transform: 'translateY(-3px) scale(1.035) rotate(-1.2deg)' },
                    { transform: 'translateY(1px) scale(1.01) rotate(.7deg)' },
                    { transform: 'translateY(0) scale(1) rotate(0deg)' }
                ], { duration: 420, easing: 'cubic-bezier(.2,.9,.2,1)', fill: 'both' });

                await wait(390);
            };

            run();
        });
    }

    window.TableCards = {
        GLYPH,
        PIPS,
        glyphFor,
        faceHTML,
        miniHTML
    };
    window.TableShuffle = {
        play: shuffle,
        prefersCalm
    };
})();
