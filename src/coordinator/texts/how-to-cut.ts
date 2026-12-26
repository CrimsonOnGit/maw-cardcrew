// The rules for cutting the work into cards and for writing a card. They stand in every planning job.
export const CUT = `How to cut the work
1. Cut by meaning. What can only be understood together stays on one card: a system with its parts, its callers and its tests. Every chat starts from zero and cannot ask the others, so a system cut in two is built in two ways that do not fit.
2. Make few and big cards, each with one whole result: 10 to 40 minutes of work. A chat writes 200 lines with their tests in about 4 minutes, and each card also costs a review, a test run and a merge. So one or two small files are too little for a card, small steps that can only follow each other are one card, and so is a small wish.
3. If people see or hear the result, one card builds one visible thing completely: what it does, how it looks, how one gets it, and its place in the running product. Never put what it does on one card and how it looks on another. More than 12 files need the reason under "why". The limit is 20 existing files.
4. Cards that can run at the same time must not change the same file. If several things have to be entered in the same places, the first card makes room: it enters all of them there and makes an empty file for each of them, so that every later card fills only its own.
5. If three or more cards change the same file: are these changes one system? Then put them on one card. If they only meet in that file, let an early card split it by topic. The others wait for it and use the new files. Add to the list "shared": {"file": "src/main.ts", "split": "C06"}. If neither makes sense: {"file": "src/main.ts", "why": "..."}.
6. List files, not folders. Only a new folder is fine without a "why".
7. Let many cards start early. Write "after" only where a card uses what the other one makes. What counts is the longest chain of cards that wait for each other: two or three are good.

How to write a card
8. "change" lists every file the card creates or changes, with its tests and every place that has to change along. "rely_on" lists files it uses but must not change. Keep files under about 300 lines, one topic each.
9. "context" says in one sentence what the card is good for in the product. "module" names the part of the project in one or two plain words, such as "Battle". A plan has about 3 to 6.
10. "done_when" has 1 to 5 lines that another chat can check by running something. Write the exact expected result. If people see the result, one line says what a picture of the running product has to show.
11. If one card calls what another builds, write the exact name, inputs and result into both.
12. "check" is a quick command that tests this card only, run in the project folder. If only reading can judge the card, write "check": "review only".
13. Every feature ends with one card, its "finish". If one card can build the whole feature, it is the finish itself: add none that only connects things. Otherwise it waits for the other cards of its feature and connects them to the product. It has a "proof": a command that uses the real product, and a text its output must contain, tomorrow as well as today: no dates, random numbers or network. "try" has "say" (one sentence), "open" (the page or file to look at), "run" (the command it needs, if any) and 2 to 6 plain "steps": what your user does and sees.
14. A card that repairs a bug also has "bug": {"steps": "how to see it", "expected": "...", "actual": "...", "cause": "file, function, and why it happens", "cause_is": "confirmed"}. See the bug yourself first. If you are not sure of the cause, write "suspected".
15. If your plan changes what a guide or README describes, plan that change too.
16. What only your user can do, such as adding a file or an account, goes under "for_owner".
17. New packages: look up the newest stable version. Your memory is old. The first card with packages also lists .gitignore and the lock file.`;
