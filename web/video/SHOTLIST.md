# Cordon clip: 8 shots, 162 seconds, silent

Record with `node web/video/record.mjs --base-url <address>`. Default mode is rehearsal.
Until `--mode real` runs against a verified live base URL, every frame carries a `REHEARSAL`
stamp and every output name includes `rehearsal`. The recorder refuses to export a rehearsal
clip as real. Real mode needs `--shot-5-url`. Real mode with `--clips` also needs
`--shot-3`, `--shot-4` and `--shot-5` wallet recordings.

Assemble one silent 162 s clip with
`node web/video/cut.mjs --assemble --clip 1=... --wait 3=from:to --out rehearsal-cordon-162s.mp4`.
Each wait cut shows a small `wait cut` mark on the running picture for one second.
The mark is a `#09090B` pill, 24px from the top-left, with a 150 ms fade in and out.
Real mode checks `clips.sidecar.json` for shots 1, 2, 6, 7 and 8: mode must not be rehearsal, and the SHA-256 must match.

Window for every shot: 1280x720, zoom 100, device scale 1, crop `{ x: 0, y: 0, width: 1280, height: 720 }`.

| Shot | Seconds | How | What the frame shows |
|---|---|---|---|
| 1 | 18 | script | Page with nothing sent. Rehearsal opens `?stand-in`. Real mode opens the live URL. Recorded at 30 fps with a slow scroll. |
| 2 | 17 | script | The three columns. Recorded at 30 fps. A pointer glides between columns over 500 ms, then holds about 1.2 s or more on each column. |
| 3 | 26 | human wallet | Payments 1 and 2, auditor reads 0. Layout below. Cutter marks `wait cut`. |
| 4 | 16 | human wallet | Payment 3, panel opens at 12,000. Layout below. Cutter marks `wait cut`. |
| 5 | 16 | human wallet | One payment on BscScan testnet. Never the faucet. Layout below. Cutter marks `wait cut`. |
| 6 | 28 | script | `_update` then `_record` from `contracts/src/ThresholdToken.sol`. Ligatures off, hanging indent, named lines marked with a 3px `#09090B` bar and `#FEF3C7` wash. The last part marks `FHE.allow(view_, auditor);`. |
| 7 | 20 | script | Tests running. Lines appear as Hardhat finishes each test. |
| 8 | 21 | script | Limits section of `README.md` (`What it does not do`). |

Total: 18+17+26+16+16+28+20+21 = 162.

## Human shots: frame layout

Shots 3, 4 and 5 need a person and a wallet in a real run. Use this layout, then pass the
three recordings to `record.mjs` or `cut.mjs --assemble`. Give wait ranges as `from:to` seconds.

| Field | Value |
|---|---|
| window | 1280 x 720 |
| zoom | 100 |
| deviceScaleFactor | 1 |
| scrollY | 0 |
| crop | x 0, y 0, width 1280, height 720 |

Shot 3 and shot 4: keep the auditor panel inside the crop. Measured on the stand-in at 1280x720
with `scrollY` 0, the auditor panel sits from y 550 to y 698, and the auditor value stays on screen
after payment 2 (reads 0) and after payment 3 (reads 12,000).

Shot 5: open `https://testnet.bscscan.com/tx/0x` plus the 64 hex characters of one payment hash.
The recorder refuses any URL that contains `faucet`.

## Rehearsal stamp

Top-right badge, 16px inset, solid `#09090B` fill, `#FFFFFF` bold mono 14px, letter-spacing 0.08em,
padding 6px 12px, border-radius 4px, text `REHEARSAL`.

## Wait cut slate

Centered mono slate, `#09090B` text on `#FAFAFA`, `1px solid #71717A` frame, naming the cut.

## Taste Studio stills

- `web/video/stills/rehearsal-shot-01.png`
- `web/video/stills/rehearsal-shot-02.png`
- `web/video/stills/rehearsal-shot-06-code.png`
- `web/video/stills/rehearsal-shot-07-tests.png`
- `web/video/stills/rehearsal-shot-08-limits.png`
- `web/video/stills/rehearsal-wait-cut.png`
