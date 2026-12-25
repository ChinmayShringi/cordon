# Task: bnb-ui-fit

Layout only. No logic changes: `web/src/`, `web/app.js` and `web/mock-client.js` are unchanged.

## Done

- 1280x720 desktop: the demo button, the three steps and the auditor panel, including its number,
  are all on one screen without scrolling, before any payment and after each of the three demo
  payments, also with reduced motion. Measured in headless Chrome after the third payment: the
  auditor panel runs from 528 px to 673 px (699 px with reduced motion). On `main` it ran from
  755 px to 918 px. The masthead is now one row, with the title on the left and the lede on the
  right, and spacing above the views is tighter.
- 390x844 phone: the auditor view comes straight after the demo, so its panel is on screen right
  after pressing the demo button, with no scrolling. The three steps sit side by side, the labels
  fit on fewer lines, and the day picker follows the three views. The public explorer and the payer
  follow the auditor. This uses CSS `order` and `display: contents` on `.views`, so the DOM and the
  keyboard order are unchanged.
- The pink disclosed background now reaches the right edge of the frame. The cause was the 24 px
  side padding on `.views` (14 px on phone), which left an unpainted strip inside the frame border.
- Ruled lines no longer run through text. Each block of text sits on its own sheet of paper, and the
  views have an opaque background, so the ruled lines stay in the empty paper around the text.
  Steps that are not done yet used `opacity: 0.75`, which let lines show through; they now use a
  lighter ink colour instead.
- The "Measured on the local mock" (HCU) and "Limits, stated openly" sections stay below the three
  views.
- Tests: `cd web && npm test` runs 32 tests, all passing on Linux. Eight are new: the 1280x720 fit
  and the 390x844 auditor check, each with and without reduced motion, plus the pink edge and the
  ruled lines at phone and desktop width. The pink edge and ruled line checks fail on `main`'s
  styles. The phone stacking check now expects the auditor, then the public explorer, then the payer.
- The Chrome lookup is unchanged: `CHROME`, then the macOS app path, then `google-chrome`.
- Screenshots in `web/screenshots/` are refreshed. New viewport captures:
  `desktop-720-third-payment.png` (1280x720), `phone-844-after-demo.png` (390x844 right after the
  first demo payment) and `phone-844-third-payment.png`.
- First test from `BRIEF.md`: `cd contracts && npx hardhat test` gave 19 passing.

## Next

- Review of the draft pull request, including a run on macOS.

## Blocked

- Nothing.

## What failed

- During development, a `white-space: nowrap` on the phone steps made the page 476 px wide on a
  390 px screen. It was removed.
- Not checked: macOS, real phones, and browsers other than headless Chrome.

## What only the user can do

- Review and merge the draft pull request.
- Record the video, including the reveal on a 1280x720 screen.
- Deploy to BSC testnet, host the live demo, post on X, submit, and confirm US eligibility.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Grok Bot (executor worker, poteto-mode) | Layout changes in `web/styles.css`, browser tests and screenshots. Key prompt: "Layout only, no logic changes. On a 1280x720 screen the demo button, the three steps and the auditor panel must all be visible without scrolling. On a 390x844 phone the auditor panel must be visible right after pressing the demo button." |
