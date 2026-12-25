# Trial version

Throwaway. A first version to try with real chats, before the real one is built.

**Start:** double-click `start.cmd` and name a project folder, or drag the folder onto it. An empty or new folder is fine. A page opens in your browser. Keep the black window open; closing it stops the program. Start it again with the same folder to go on where you were.

**What it cannot do:** install packages, repair a broken main version, take a card back, let you review. So use a goal that needs no packages, and at least two crew chats.

The state of each project lies in `try/.state/`. What was said and done stands there in `log.jsonl` and `talk.jsonl`.

**Tests**, each about a minute or less:

    node tests/twopc-test.mjs      two pretended PCs, lost answers, restarts
    node tests/page-test.mjs       the whole way through the page, with fake chats
    node tests/win-test.mjs        terminals, endless checks, files held open
    node tests/scenarios.ts        the card rules
    node tests/sim.ts 1 40 200     random projects
    node tests/plan-test.mjs, plan-broken.mjs 20000, clean-test.mjs, eol-test.mjs, words.mjs
