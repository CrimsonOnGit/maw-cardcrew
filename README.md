# MAW Cardcrew

Several AI chats build one project together, card by card, and you decide what counts.

**This is being built and cannot run a crew yet.** There is no release so far. "Install from this folder" below says how to try what is there.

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

`samples/converter` is a small project that the tests build.

## Remove MAW Cardcrew

```sh
npm uninstall -g maw-cardcrew
```

Then delete two folders:

- `.cardcrew` in your project folder
- `%LOCALAPPDATA%\maw-cardcrew`, on Linux `~/.local/share/maw-cardcrew`
