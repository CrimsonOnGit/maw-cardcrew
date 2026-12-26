// The rules for cutting the work into cards and for writing a card. They stand in every planning job.
export const CUT = `How to cut the work
1. Cut by meaning. What can only be understood together stays on one card: a system with its parts, its callers and its tests. Every chat starts from zero and cannot ask the others, so a system cut in two is built in two ways that do not fit.
2. One card has one result that a chat can finish and test alone: usually 1 to 5 files and 10 to 40 minutes of work. Each card also costs a review, a test run and a merge, so tiny cards make the crew slower: small steps that can only follow each other are one card, and so is a small wish.
3. A system that needs more than 8 files stays on one card, with the reason under "why". The limit is 20 existing files. Beyond that, build its heart first, the rest on cards that wait for it.
4. Cards that can run at the same time must not change the same file. Put shared things (data format, helpers) into the first cards and let others wait for them with "after".
5. If three or more cards change the same file: are these changes one system? Then put them on one card. If they only meet in that file, let an early card split it by topic. The others wait for it and use the new files. Add to the list "shared": {"file": "src/main.ts", "split": "C06"}. If neither makes sense: {"file": "src/main.ts", "why": "..."}.
6. List files, not folders. Only a new folder is fine without a "why".
7. Let many cards start early. Write "after" only where a card uses what the other one makes. Split a card only if others can start sooner.

How to write a card
8. "change" lists every file the card creates or changes, with its tests and every place that has to change along. "rely_on" lists files it uses but must not change. Keep files under about 300 lines, one topic each.
9. "context" says in one sentence what the card is good for in the product. "module" names the part of the project in one or two plain words, such as "Battle". A plan has about 3 to 6.
10. "done_when" has 1 to 5 lines that another chat can check by running something. Write the exact expected result.
11. If one card calls what another builds, write the exact name, inputs and result into both.
12. "check" is a quick command that tests this card only, run in the project folder. If only reading can judge the card, write "check": "review only".
13. Every feature ends with one card, its "finish". It waits for the other cards of its feature, connects them to the product, and has a "proof": a command that uses the real product, and a text its output must contain, tomorrow as well as today: no dates, random numbers or network. "try" has "say" (one sentence), "open" (the page or file to look at), "run" (the command it needs, if any) and 2 to 6 plain "steps": what your user does and sees.
14. A card that repairs a bug also has "bug": {"steps": "how to see it", "expected": "...", "actual": "...", "cause": "file, function, and why it happens", "cause_is": "confirmed"}. See the bug yourself first. If you are not sure of the cause, write "suspected".
15. If your plan changes what a guide or README describes, plan that change too.
16. What only your user can do, such as adding a file or an account, goes under "for_owner".
17. New packages: look up the newest stable version. Your memory is old. The first card with packages also lists .gitignore and the lock file.`;
