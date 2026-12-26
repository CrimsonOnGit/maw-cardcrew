# MAW Cardcrew

Several AI chats build one project together, card by card, and you decide what counts.

**This is being built.** You can start it, say what you want built, approve the plan and add chats that build it. Trying the result on the page is still missing. There is no release so far. "Install from this folder" below says how to try what is there.

## Start

1. Install Git and Node:

   ```sh
   winget install Git.Git OpenJS.NodeJS.LTS
   ```

   On Linux, take both from your distribution. You need Node 24 or newer and Git 2.38 or newer.

2. Open your project folder:

   ```sh
   cd "C:\My projects\my project"
   ```

3. Start:

   ```sh
   maw-cardcrew up
   ```

   It opens its page in your browser. The page asks before it saves or uses anything, tests your project once, and then leads you step by step to the first result. If you have closed the page, run the same command in a second window: the page comes back. Without any question about the project, for example if an AI starts it for you: `maw-cardcrew up --yes`. With other commands than those it found: `--setup "npm ci"`, `--check "npm test"`, `--start "npm start"` or `--no-check`.

   Keep the window open. Ctrl+C stops the crew, and the same command goes on where it was.

## Install from this folder

```sh
npm install
npm pack
npm install -g ./maw-cardcrew-0.1.0.tgz
```

`npm pack` makes one file. It also works on another PC.

## Work on MAW Cardcrew

```sh
npm test
npm run build
```

The tests of the page use Google Chrome, which has to be installed. `samples/converter` is a small project that the tests build.

## Remove MAW Cardcrew

```sh
npm uninstall -g maw-cardcrew
```

Then delete two folders:

- `.cardcrew` in your project folder
- `%LOCALAPPDATA%\maw-cardcrew`, on Linux `~/.local/share/maw-cardcrew`
