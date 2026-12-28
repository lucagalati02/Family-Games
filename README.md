# Hive Mind

An original party game for two teams in one room. One computer shows the board on a TV, keeps
time, judges typed answers and keeps score. Players join by scanning a QR code and buzz and type
on their phones. No app, no account, no internet needed once installed.

## Run it

Needs [Node.js](https://nodejs.org) 22.13 or newer on Windows, Linux or an Apple silicon Mac.

```sh
npm install     # once, needs internet; also downloads a 23 MB matching model
npm start
```

The host page opens at `http://localhost:8080/host`. Put it on the TV, click **Open the room**,
and have everyone scan the code. Phones must be on the same Wi-Fi as the computer.

| | |
| --- | --- |
| `npm start -- --new` | Forget the saved game and start fresh |
| `npm start -- --no-open` | Don't open a browser |
| `PORT=8090 npm start` | Use another port |
| `npm run get-model` | Retry the model download |
| `npm run editor` | Edit questions and accepted wordings at `http://localhost:8081` |

A game saved in the last 6 hours comes back, paused, when you start again.

**Phones can't connect?** Allow Node through the computer's firewall, avoid guest Wi-Fi, turn off
mobile data and VPNs, or use a phone hotspot for everyone.

## Questions

The game starts with `packs/protoqa.json`: 8,767 Family Feud survey questions with real answer
counts, converted from [ProtoQA](https://github.com/iesl/protoqa-data) (Boratko et al., 2020,
CC BY 4.0) by `scripts/import-protoqa.ts`. They are fan-transcribed, so expect some typos, dated
references and the odd grown-up question (**Skip** moves on). Most answers have no extra accepted
wordings, so matching is less forgiving than with a hand-written pack.

The sample pack in `packs/sample.json` has 24 original questions with **made-up sample points**.
The game plays a copy in `data/packs/`, so your edits (including wordings accepted from the
"Missed answers" list after a game) don't change the sample. Put more `.json` packs in
`data/packs/` and choose one on the setup screen.

## How answers are judged

Clean up, same answer (word order and spaces don't matter, and everyday synonyms in
`src/match/synonyms.ts` count), key phrase, a small typo
allowance, and last, meaning: a small model (all-MiniLM-L6-v2) running on the computer. It counts
an answer only when it is confident and clearly prefers one, and gets 300 ms to decide. Each
answer can list wordings that never count, and "not" or "no" must agree.

### The AI judge (optional)

```sh
npm run get-llm   # once, downloads about 3 GB
npm start
```

A small language model (Gemma 4 E2B) on the game computer then judges whatever the steps above
can't place, so "netflix" counts for "Watch TV". Nothing leaves the computer. It needs about 4 GB
of free memory, and takes a second or two on a computer without a graphics card. The setup screen
says when it is on; it takes a few seconds to load after starting. It is generous on purpose: in
testing it also let through about 1 in 6 of the wrong answers the other steps had rejected. To play
without it, start with `HIVE_LLM=off npm start`.

On the test answers written for the sample pack (not collected from real players):

| | Right answers counted | Wrong answers counted |
| --- | --- | --- |
| Set used to set the thresholds, without meaning | 214 of 218 | 2 of 149 |
| Set used to set the thresholds, with meaning | 217 of 218 | 4 of 149 |
| Second set of harder paraphrases, without meaning | 11 of 46 | 0 of 54 |
| Second set of harder paraphrases, with meaning | 26 of 46 | 0 of 54 |

Without the model (no internet at install, or an Intel Mac) the game runs on the first four steps.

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
