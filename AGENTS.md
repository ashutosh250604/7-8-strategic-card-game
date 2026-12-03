# Project Instructions - 7–8 Strategic Card Game

## Mission

Build a premium, professional, highly replayable browser game based on the Indian 7–8 trick-taking card game. Optimize for exceptional gameplay, intelligent AI, beautiful design, usability, reliability, and performance, not merely minimal code changes.

## Working Principles

- Inspect existing code before modifying it.
- Read `PROJECT_PLAN.md` for the current priorities and approved scope.
- Work on one coherent milestone at a time. Finish, test, summarize, and stop before starting unrelated work.
- Do not repeatedly analyze the entire repository when the relevant files and architecture are already known.
- Avoid unnecessary rewrites, speculative abstractions, excessive documentation, and duplicate implementations.
- Do not use subagents unless explicitly requested.
- Prefer focused changes and concise reports. Do not produce long planning essays unless requested.
- Do not claim tests passed unless they were actually run.

## Game Integrity

- Preserve the identity and fundamental rules of 7–8.
- The player-approved match target is configurable (3, 5 or 7 points) and defaults to 3. The old `>= 1` test shortcut is removed from the production path; tests must set their own target explicitly.
- Never change fundamental rules, scoring, or core game behavior without first explaining the proposed change and obtaining approval.
- AI improvements are encouraged when they respect the approved rules.
- Preserve existing behavior unless a change is intentional, justified, and tested.
- Keep the game playable by opening `games/7-8/index.html` directly (no build step). The root `index.html` is the collection launcher.
- The collection homepage must never present a planned game as playable; mark status honestly.

## Architecture

The current architecture separates:
- `script.js`: GameEngine, state, rules, AI, and gameplay flow.
- `presentation.js`: GameView, DOM rendering, animation beats, and visual effects.
- `table-standard.js` / `table-standard.css`: the collection's shared table language. `TableCards.faceHTML()` draws the canonical ivory face with pips for 2–10, an ace and framed court panels; `TableShuffle.play()` runs the visible two-packet riffle (30 card backs, three release waves, squared pack) with a 620ms calm path. The sheet also owns the shared table chrome — the coin pill (`.tc-club`), host line (`.tc-host`), start-panel store link (`.tc-start-club`), start note (`.tc-start-note`) and result reward (`.tc-reward`). Presentation only; every table must use these instead of inventing its own card face, silent deal or copied club chrome.
- `ui.js`: UI wiring, buttons, settings, and modals.
- `settings.js`: the defensive `TableSettings` preference store (difficulty, match target, sound, volume, motion, haptics, voice, fireworks) with local persistence.
- `audio.js`: local Web Audio effects, master volume and Vibration API haptics. Over HTTP the recorded files are decoded into Web Audio; from a folder (`file://`) the same recordings play through media elements because fetching sibling files is blocked. The synth remains the final fallback, and failures stay silent. The slot list and file spec live in `assets/audio/README.md`.
- `anne-avatar.js`: the supplied reference photograph, mounted once per host and used by every screen. A slow living-portrait breath, mood grade, speaking ring and voice bars animate it. Presentation-only; `character.js` drives it through `window.TableAvatar`.
- `anne-voice.js`: browser speech synthesis only: female English selection with en-IN priority, calm per-mood delivery, one utterance at a time, and utterance callbacks for the portrait ring.
- `fireworks.js`: the opt-in result celebration canvas. It is off by default, caps DPR and particle count, and stops when the result closes or a new match starts.
- `character.js`: Anne's local dialogue and avatar registry. Presentation-only, with two empty slots reserved for future tables.
- `tutorial.js`: the opt-in, sample-card tutorial. UI-only; it never changes `gameState` or the rules. Finishing the tour arms the live coach for the next real game.
- `coach.js`: the first-round live coach. UI-only and read-only: it reads the real hand/trick to recommend a trump and explain the first follow-suit turn, then retires. It never chooses a card or changes the deal, scoring, or rules.
- `match-history.js`: the device-local last-eight match log opened from Settings. It stores result, scores, target, difficulty, per-round trump calls and timestamp in `localStorage`; a compact strip derives matches, record, win rate and trump calls. Presentation-only, with no network or engine changes.
- `profile.js`: the device-local `78-profile-v1` store: display name, all-time counters, coin wallet, owned decks and the equipped deck. It seeds the counters once from the existing match history, dedupes coin rewards by match id, and paints `html[data-deck]` before the first table render. Local only; never affects rules, scoring or AI.
- `table-host.js`: Anne's shared host layer for Gin Rummy and Kaali Ki Begum. It owns per-game line bags (welcome, knock, gin, undercut, pass, queen, moon, match result), rotates lines without repeats, sets the portrait mood/ring through `TableAvatar`, and speaks through `AnneVoice`, which enforces the saved sound/voice/volume preferences. Presentation only; it never reads hidden cards or changes state.
- `table-session.js`: device-local checkpoints for Gin Rummy (`78-gin-save-v1`) and Kaali Ki Begum (`78-kaali-save-v1`), plus the shared last-eight collection history (`78-table-history-v1`) and its club-sheet renderer. The table controller validates its own state shape before a checkpoint is accepted; history is presentation-only.
- `club.js` / `club.css`: the shared club layer for 7-8, Gin Rummy, Kaali Ki Begum and the collection home. It injects one profile sheet and one deck store, paints the coin pill and header pill, supports the two-tap buy/equip flow, the daily 25-coin claim, display-name editing and the Anne's-voice toggle. The profile sheet renders recent matches from `TableHistory` for Gin/Kaali; 7-8 hides that section and keeps its detailed history in Settings. It reads and writes only `profile.js` (and the voice flag in `settings.js`). `TableClub.nextMatchId()` and `TableClub.settleMatch()` are the shared settlement path: they record the finished match once, pay the win once and paint the coin line, so no table copies reward code. Pages declare their table with `data-table-game` on `<body>`.
- Deck themes are CSS variables on `html[data-deck]` in `theme.css`; they may repaint felt, rail, card back and card stock, but must never change rank, suit, target or scoring treatment.
- `games/7-8/index.html`: the 7-8 game page. Shared game scripts/styles live at the project root; the root `index.html` is the launcher.
- `games/kaali-ki-begum/`: the second live table, Kaali Ki Begum (four-player Hearts). `kaali-engine.js` is the pure rules/AI engine (CommonJS-compatible for tests); `kaali.js` is the table controller; `kaali.css` owns the four-seat layout, pass bar and result sheets. It reuses `profile.js`, `settings.js`, `audio.js`, the deck themes, `table-standard.js/.css` and `club.js/.css`. Anne sits in the north seat with the same portrait, and the start panel uses it as host; Mala and Grace keep their initials. Every deal opens with the shared riffle, every face uses the shared pips/court panels, and a match win pays 120 coins into the same wallet (losses record the match but pay nothing). A settled round is checkpointed to `localStorage` and restored on reload, and finished matches enter the shared last-eight club history. No pass-and-play or network mode.
- `games/gin-rummy/`: the third live table, Gin Rummy (two-player draw-and-discard). `gin-engine.js` is the pure rules/AI engine (CommonJS-compatible for tests); `gin.js` is the two-seat table controller; `gin.css` owns the single-opponent layout, stock/discard piles, actions and meld result sheet. It reuses `profile.js`, `settings.js`, `audio.js`, the deck themes, `table-standard.js/.css` and `club.js/.css`. Anne's seat uses the same portrait as 7-8, every deal opens with the shared riffle, every face uses the shared pips/court panels, and a match win pays 100 coins into the same wallet (losses record the match but pay nothing). A settled hand is checkpointed to `localStorage` and restored on reload, and finished matches enter the shared last-eight club history. No pass-and-play or network mode.
- `home.css` / `index.html`: the collection homepage. It must show 7-8, Kaali Ki Begum and Gin Rummy as live and the remaining four games as planned, with the gamified `[data-club-home]` dashboard between the hero and the game grid. The dashboard is rendered by `club.js` from the same local profile.

Treat this as the established architecture. Inspect the current implementation before relying on these descriptions; update this file if the architecture changes.

- Keep gameplay rules independent of visual animation details.
- Use the existing presentation beat/Promise mechanism for animation sequencing. `GameView.render()` emits `gameview:render`; UI-only listeners may read settled state after that event. When a sheet is about to cover the table, wait for the opening deal to settle (`GameView.settle()`) before opening it.
- Keep coaching read-only. It may label a card or suit, but it must never play, choose, or alter game state.
- Cancel stale asynchronous work when a game restarts.
- Preserve card identity and state consistency across renders.
- Avoid introducing frameworks, build systems, or large dependencies without a compelling reason.

## Quality Requirements

- Deliver polished, coherent, production-quality UI rather than generic templates.
- Use a sophisticated visual identity: deep emerald tabletop, dark walnut, warm gold, premium ivory cards, deliberate typography, realistic depth, and restrained lighting.
- Avoid excessive gradients, neon, generic glassmorphism, visual clutter, and unnecessary effects.
- Treat mobile and desktop as first-class experiences.
- Include keyboard accessibility, visible focus, accessible labels, and reduced-motion support where appropriate.
- Keep animations smooth and avoid expensive continuous rendering.
- Make the AI meaningfully challenging, understandable, and fair.
- Prefer features that improve actual play and replayability over feature count.

## Dependencies and Safety

- Prefer locally vendored dependencies when practical, especially to preserve offline/local-file operation.
- Do not introduce external services, API keys, paid services, or copyrighted assets without approval.
- Never overwrite or discard unrelated user work.
- Do not delete archived work or test assets without checking their purpose.
- Do not commit, push, or publish changes unless explicitly asked.

## Testing

- Run relevant existing tests after each meaningful change.
- Preserve the established gameplay trace baseline and use it to detect unintended behavior changes.
- Keep intentional changes distinguishable from regressions.
- Test browser behavior, restart, complete rounds, invalid plays, responsive layouts, and console errors as relevant.
- Keep the launcher/tutorial/live-coach browser coverage in `tests/tutorial-e2e.js` (`npm run test:e2e`); it fails on console errors and checks first-run state, keyboard flow and the first live round.
- Keep `tests/browser-smoke.js --full` for the complete animated match and rematch, and `tests/settings-e2e.js` (`npm run test:settings`) for preference persistence, target deferral, reduced motion and haptic fallbacks.
- Keep `tests/mobile-pass.js` (`npm run test:mobile`) for the emulated touch path, audio unlock, haptics call path and the "tap again" selection cue. Layout changes must keep 320×568, 360×800, 390×664 (Safari toolbar viewport), 390×844 and 844×390 free of page scrolling, with the full phone hand visible and HUD controls at least 36px and labels at least 10.5px; do not solve fit by shrinking the 320 hand below 52×73. Keep a visible felt side gutter (12px at 320, 14px at 360/390) and vertically centered HUD labels; `mobile-pass` asserts both.
- Keep `tests/tutorial-e2e.js` and `tests/resume-e2e.js` covering the device-local match history, its eight-row cap, the totals strip and saved trump calls. Match history must stay local; do not add a server dependency for it.
- Keep `tests/profile-store.js` (`npm run test:profile`) for wallet arithmetic, dedupe, daily/streak bonuses, the 7-8 match rewards, `recordTableMatch()` for Gin (100) and Kaali (120), the 25-coin daily claim, history seed and purchase/equip/name validation, and `tests/profile-ui.js` (`npm run test:profile-ui`) for the shared club profile/store sheets, previews, daily claim, persistence, result reward and 320/390 fit. The vm engine gates stub `document`/`window` because `script.js` registers save/resume listeners at load.
- Kaali Ki Begum is live at `games/kaali-ki-begum/`. Keep `tests/kaali-rules.js` (`npm run test:kaali`) for dealing, passing rotations, follow-suit, first-trick restrictions, QS, hearts broken, shooting the moon, target scoring and the full AI match, and `tests/kaali-browser.js` (`npm run test:kaali-ui`) for the Anne host portrait, shared card faces, shared riffle, club sheet, deal/pass/play, the 320/390/1440 fit, result dialogs and console errors. The engine has no DOM dependency; the table controller owns pacing and must cancel stale AI timers on a new deal.
- Gin Rummy is live at `games/gin-rummy/`. Keep `tests/gin-rules.js` (`npm run test:gin`) for dealing, meld/deadwood search, draw/discard, knock, gin, undercut, layoffs, stock exhaustion, the 100-point match and the full AI match, and `tests/gin-browser.js` (`npm run test:gin-ui`) for the Anne seat portrait, shared card faces and riffle, club sheet and daily claim, deck store, deal/draw/take/discard, knock and match results with the coin reward, the 320/360/390/1440 fit with 52×73 cards, 36px controls and 10.5px labels, rules, modal focus, file:// boot and console errors. The launcher suite must also open the home club dashboard and its deck store. The engine stays DOM-free; the controller owns AI pacing and cancels stale timers on a new deal. The remaining four collection games must stay marked Planned and must not present as playable until their own rules, AI, table and tests exist.
- Safari/WebKit checks use the dev-only Playwright probe under `tests/out/safari-check.js` (generated and git-ignored). Treat it as engine coverage, not an iOS hardware pass; Chromium touch emulation is not an Android hardware pass either.
- Measure AI changes with `tests/sim/ai-match.js` and `tests/sim/ai-rules.js`; do not describe a difficulty change as stronger without a repeatable sample.
- Do not spend time repeatedly running expensive or redundant tests when a focused test is sufficient; run comprehensive verification at major milestones.

## Completion Protocol

At the end of each milestone:
1. Summarize the important changes briefly.
2. List tests actually run and their results.
3. Disclose known issues and unfinished work.
4. Update `PROJECT_PLAN.md` with completed work and the next milestone.
5. Stop and wait for the next instruction.

The goal is a finished, reliable, premium game, not an endless refactor. Make thoughtful decisions autonomously within these boundaries.