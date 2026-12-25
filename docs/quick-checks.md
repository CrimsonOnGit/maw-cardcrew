# Results of the quick checks

## 0.1 Freebuff with DeepSeek

Run on 25 December 2026 with four chats: one alone, then three at the same time. Model, as the owner believes: DeepSeek V4.1 Flash. The effort can be raised to Max; these chats ran at the usual one.

| Question | Answer |
|---|---|
| Does a chat run the join line, change a file in a hidden folder, and go on after a finished card? | Yes, all four. All 20 cards were right at the first hand-in, and nobody worked in the wrong folder. |
| Which shell runs the command? | Git Bash (UCRT64): `sh < bash < bash < bun < Freebuff.exe` |
| What happens to a command of 25, 100 and 240 seconds? | All four chats waited to the end each time and read the answer. |
| How many DeepSeek tabs run at once? | Three were seen working at once. The owner says five are possible. |
| Which setting stops the questions before every command? | None needed. The owner only pasted the line. |

The first change to a file came 2 to 9 seconds after a card was dealt.

At least one chat was first opened in another folder. It found no `.cardcrew`, said so and stopped. The page should show the project folder next to the line to paste.

## 0.2 Serveo

Run on 25 December 2026 over a random address, on this PC and on the owner's phone (asked to use mobile data).

| | PC | Phone |
|---|---|---|
| Delay of a live event, usual / worst | 57 / 75 ms | 77 / 121 ms |
| Live events before the stream broke | 9 | 9 |
| Asking every 2 seconds, usual / worst | 110 / 183 ms | 168 / 448 ms |

**Serveo cuts every answer after about 10 seconds**, even while data flows. Measured with curl: 10.4 s twice over Serveo, while the same stream ran for the full 25 s without it. So over the public link the page asks every 2 seconds. On the same PC a stream is fine.

Known besides:

- Serveo answers on ports 22 and 443. Its ed25519 key has the fingerprint it publishes.
- It closes the connection to `ssh-keyscan`. One empty `ssh` connection with `StrictHostKeyChecking=accept-new` fetches the key instead; the fingerprint is compared before anything is opened.

- `BatchMode=yes` must not be used for the tunnel. Serveo refuses `publickey` even for a registered key and then lets you in through `keyboard-interactive`, which BatchMode switches off. The result is "Permission denied".
- Reserved addresses look like `<name>.serveousercontent.com`.
- After a link ends abruptly, Serveo can refuse the reserved address for a while ("remote port forwarding failed"). Here it was refused for more than 10 minutes and worked again later. A random address works meanwhile. The program must keep trying and say so, instead of giving up.
- An address without a link answers 502, just like one that is taken, so 502 says nothing about who holds it.

## 0.3 The two PCs

Postponed. The second PC has not been checked yet. The network of the main PC is set to "Public" in Windows; the check may need "Private".

## What Windows showed

- The pasted line `./.cardcrew/crew …` works in Git Bash, PowerShell 5.1 and PowerShell 7, also in a folder with a space, an apostrophe and é. In `cmd` it does not: `cmd` wants `.\.cardcrew\crew`.
- Git's `bin\sh.exe` is only a wrapper that ends at once, so what a command started cannot be traced from it. Checks have to start `usr\bin\sh.exe`, with Git's program folders in the path.
- `taskkill /T` misses programs whose parent has already ended. They keep their port and their folder. The process list still names the parent, so they can be found that way.
- If an app ends only PowerShell, the `crew` command behind it goes on running. If the app ends the whole process tree, the crew notices.
- A file name such as `aux.js`, or two names that differ only in case, cannot be made in a folder here. The test for them needs a pack built by hand.

## The first try

On 25 December 2026, with one planner and two crew chats, all in Freebuff. Goal: a small page that keeps track of spending, without a server.

| | |
|---|---|
| Built | A prototype and three more stages (categories, monthly overview, CSV export), 17 cards |
| Time | 72 minutes from the first goal to the last answer, the owner's reading and trying included |
| One card | About a minute to build, then about 50 seconds until it was in the main version |
| Checks | Every card passed at the first hand-in. No review sent anything back |
| Repairs | Three. An amount with a comma was refused; after that repair 1,000 was saved as 1; the CSV file opened in one column |
| Side by side | Two chats built at the same time for 49 seconds in all |
| Empty waits | 302 of 429 commands, because each lasted only 18 seconds. Now 240 |
| Chats that gave up by themselves | None. The program sent them away too early |

What went wrong:

- The faults that got through were already in the plan, so the reviews could not see them. All three came up when somebody used the result or tried it in the real program.
- A chat was sent away after 15 minutes without a job, and all of them as soon as the last card was done, although the owner was still trying the result.
- After "Make a plan" the goal vanished from the page, so it was sent twice.
- The page did not say what exactly to test, which plan it was showing, or where to find the result.
- The last card of every stage changed the same guide and the same test file. That kept other cards waiting.

Not tried: the longer waits with real chats, more than two crew chats, a second PC.
