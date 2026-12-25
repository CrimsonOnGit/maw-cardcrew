# Quick checks

Throwaway. Two small programs that need nothing of the product. Each prints one block with the result. Paste it into the building chat.

## 0.1 A chat app and the `crew` command (about 10 minutes)

1. `node quick/freebuff.mjs` makes a small project folder, `maw-freebuff-check`, beside this one, and prints one line to paste.
2. Open two or three Freebuff chats with DeepSeek **in that folder** and paste the line into each.
3. Leave them alone. Some commands wait 25, 100 and 240 seconds on purpose.
4. The block appears when all chats are finished. Enter shows it earlier.
5. By hand: how many DeepSeek tabs run at once, and which setting stops the questions before every command.

## 0.2 Live updates through Serveo (about 5 minutes)

1. `node quick/serveo.mjs`. The first time it prints a key for you to add to a free Serveo account.
2. Open the link on this PC, then on your phone **with Wi-Fi switched off**. Click through the warning page. Each page runs for a minute.
3. Ctrl+C ends the link.

The key was made only for this check and lies in `quick/.local/`, which git ignores. Remove it from your Serveo account if you do not want to go on with it.

## 0.3 Two PCs

Comes later, when the second PC has been checked.

`node quick/test.mjs` tries out check 0.1 with pretended chats.
