# Hive Mind

An original party game for two teams in one room. One computer shows the board on a TV, keeps
time, judges typed answers and keeps score. Players join by scanning a QR code and buzz and type
on their phones. No app, no account, no internet needed once installed.

## Run it

Needs [Node.js](https://nodejs.org) 22.13 or newer.

```sh
npm install     # once, needs internet
npm start
```

The host page opens at `http://localhost:8080/host`. Put it on the TV, click **Open the room**,
and have everyone scan the code. Phones must be on the same Wi-Fi as the computer.

| | |
| --- | --- |
| `npm start -- --new` | Forget the saved game and start fresh |
| `npm start -- --no-open` | Don't open a browser |
| `PORT=8090 npm start` | Use another port |
| `npm run editor` | Edit questions and accepted wordings at `http://localhost:8081` |

A game saved in the last 6 hours comes back, paused, when you start again.

**Phones can't connect?** Allow Node through the computer's firewall, avoid guest Wi-Fi, turn off
mobile data and VPNs, or use a phone hotspot for everyone.

## Questions

The sample pack in `packs/sample.json` has 24 original questions with **made-up sample points**.
The game plays a copy in `data/packs/`, so your edits (including wordings accepted from the
"Missed answers" list after a game) don't change the sample. Put more `.json` packs in
`data/packs/` and choose one on the setup screen.

## How answers are judged

Clean up, same answer (word order and spaces don't matter), key phrase, then a small typo
allowance. Each answer can list wordings that never count, and "not" or "no" must agree.
Matching by meaning (step 5 of the design) is not built yet.

## Code

| Path | What's there |
| --- | --- |
| `src/game/engine.ts` | Rules, stages, timers, scoring, undo, and what each screen may see |
| `src/match/match.ts` | Answer matching |
| `src/pack/` | Pack format and checks |
| `src/server/` | HTTP, Socket.IO, SQLite saving, network address |
| `src/client/` | TV, phone and pack editor screens (Preact) |

```sh
npm test            # rules, matching, fairness, and a full game over real sockets
npm run typecheck
npm run e2e         # a full game in real browsers (needs Playwright's Chromium)
```

## Before any public release

Check the name "Hive Mind" for trademarks. This isn't legal advice.
