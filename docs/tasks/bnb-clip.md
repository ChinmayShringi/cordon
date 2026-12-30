# Task: bnb-clip

Silent 162-second storyboard tools in `web/video/`. Nothing was deployed, hosted, or published.
No `.mp4` files were committed.

## Done

- First test from `BRIEF.md`: `cd contracts && npx hardhat test` gave 32 passing. Auditor view
  decrypts to 0 below the limit. Compute units per payment stayed at 1,127,128 HCU or less,
  5.64% of the 20,000,000 limit.
- `web/video/record.mjs --base-url <address>` records the scripted shots at 30 fps. Default mode
  is rehearsal. Shot 1 opens `?stand-in` in rehearsal and the live URL in real mode, with a slow
  scroll. Shot 2 glides a pointer between the three columns over 500 ms and holds on each one.
- Shot list in `web/video/SHOTLIST.md` and `web/video/shots.mjs`. Durations are
  18+17+26+16+16+28+20+21 = 162 seconds.
- Shots 3, 4 and 5 have a frame layout: window 1280x720, zoom 100, `scrollY` 0, crop
  `{ x: 0, y: 0, width: 1280, height: 720 }`.
- `web/video/cut.mjs --assemble` takes the scripted clips and the three wallet recordings, cuts
  waits given as from/to times, shows a small `wait cut` mark on the running picture for one
  second, and writes one silent 162 s, 1280x720, 30 fps `.mp4`.
- The cutter refuses rehearsal sidecars in real mode, kept takes more than 0.5 s over the shot,
  holds longer than 2 s, and any take that is not 16:9 or is under 1280 wide.
- `record.mjs` writes `clips.sidecar.json` with the mode and SHA-256 of each clip, and passes
  `--wait` through to assemble.
- Real mode needs `--shot-5-url` and calls `assertShot5Url`. Real mode with `--clips` needs
  `--shot-3`, `--shot-4` and `--shot-5`, and refuses to run if any is missing.
- Shot 5 refuses any URL that contains `faucet`.
- Until `--mode real` runs against a verified live page, every frame shows the Taste Studio
  `REHEARSAL` badge and every output name includes `rehearsal`. The recorder refuses to export
  a rehearsal clip as real. Real mode refused the current stand-in page, because the token is
  not deployed.
- Shot 6 uses hanging indents, marks the named lines, and marks `FHE.allow(view_, auditor);`
  in the last part. Shot 7 shows Hardhat lines as each test finishes.
- Chrome lookup: `CHROME`, then the macOS app path, then `google-chrome`, then `chromium`.
- Six rehearsal stills at 1280x720 in `web/video/stills/`.
- The rehearsal 162 s clip uses generated mock wallet footage for shots 3, 4 and 5. That footage
  is not a real wallet take.
- In rehearsal mode the cutter burns the top-right `REHEARSAL` stamp into every frame of shots
  3, 4 and 5. A test samples frames from those shots and checks the stamp pill.
- Shot 2 scrolls so the day row sits at least 48px below the top of the frame, with the stamp
  over empty space.
- Shot 6 wrapped continuation lines sit 4ch deeper than their own line.
- The rehearsal stamp overlay ends with each wallet shot, so concat reaches shots 6, 7 and 8.
  A test checks that every shot appears in its own `SHOTLIST.md` window.

## Next

- Taste Studio sign-off on the six stills, including half-size legibility.
- After the user deploys and hosts the page, rerun with `--mode real --base-url <live address>`
  and the three wallet recordings.
- A person records shots 3, 4 and 5 with a wallet, using the layout in `SHOTLIST.md`.

## Blocked

- Real-mode recording needs a deployed contract and a live page. The token address is still null.

## What only the user can do

- Deploy the contract, host the page, connect a wallet, and record shots 3, 4 and 5.
- Record the three-minute video in their own voice, post on X, and submit.
- Confirm US eligibility.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-26 | Grok Build cloud agent (poteto-mode) | Built the rehearsal recorder, wait-cut helper, stills and tests in `web/video/`. Key prompt: "8-shot 162-second silent storyboard with rehearsal stamp, wait-cut helper, and Taste Studio visual specs." |
| 2026-12-30 | Grok Build cloud agent (poteto-mode) | Review round: assembler for one 162 s clip, real-mode wallet inputs, 30 fps shots 1 and 2, live shot 7 lines, shot 6 type and ligatures. Key prompt: "Add NEW commits on feat/bnb-clip-3812" with the six review items. |
| 2026-12-30 | Grok Build cloud agent (poteto-mode) | Review round: cutter guards, sidecar hashes, wait passthrough, cut-mark pill, hanging indents, pointer glide. Key prompt: "The cutter accepts wrong input without a word." |
| 2026-12-30 | Grok Build cloud agent (poteto-mode) | Review round: stamp rehearsal wallet frames, shot 2 day-row clearance, shot 6 wrap indent. Key prompt: "Three small visual fixes on hack-bnb PR #14 at 9155e40." |
| 2026-12-30 | Grok Build cloud agent (poteto-mode) | Review round: stamp overlay kept concat on shot 3, so shots 6 to 8 never appeared. Key prompt: "The rehearsal film at 060ce7b is wrong." |
