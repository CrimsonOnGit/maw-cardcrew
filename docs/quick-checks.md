# Results of the quick checks

## 0.1 Freebuff with DeepSeek

Not run yet.

| Question | Answer |
|---|---|
| Does a chat run the join line, change a file in a hidden folder, and go on after a finished card? | |
| Which shell runs the command? | |
| What happens to a command of 25, 100 and 240 seconds? | |
| How many DeepSeek tabs run at once? | |
| Which setting stops the questions before every command? | |

## 0.2 Serveo

Not run yet with a link. Known so far (25 December 2026):

- Serveo answers on ports 22 and 443. Its ed25519 key has the fingerprint it publishes.
- It closes the connection to `ssh-keyscan`. One empty `ssh` connection with `StrictHostKeyChecking=accept-new` fetches the key instead; the fingerprint is compared before anything is opened.

## 0.3 The two PCs

Postponed. The second PC has not been checked yet. The network of the main PC is set to "Public" in Windows; the check may need "Private".

## What Windows showed

- The pasted line `./.cardcrew/crew …` works in Git Bash, PowerShell 5.1 and PowerShell 7, also in a folder with a space, an apostrophe and é. In `cmd` it does not: `cmd` wants `.\.cardcrew\crew`.
- Git's `bin\sh.exe` is only a wrapper that ends at once, so what a command started cannot be traced from it. Checks have to start `usr\bin\sh.exe`, with Git's program folders in the path.
- `taskkill /T` misses programs whose parent has already ended. They keep their port and their folder. The process list still names the parent, so they can be found that way.
- If an app ends only PowerShell, the `crew` command behind it goes on running. If the app ends the whole process tree, the crew notices.
- A file name such as `aux.js`, or two names that differ only in case, cannot be made in a folder here. The test for them needs a pack built by hand.
