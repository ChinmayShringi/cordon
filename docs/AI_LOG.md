# AI use log

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Claude Code | Research and build brief |
| 2026-12-24 | Grok Bot | Built `contracts/` from the task prompt in `docs/tasks/bnb-contract.md` |
| 2026-12-24 | Claude | Wrote the brief, reviewed and tested `contracts/`, fixed the first-payment privacy gap |
| 2026-12-24 | Grok Bot | Built `web/` from the task prompt in `docs/tasks/bnb-ui.md` |
| 2026-12-24 | Claude | Reviewed `web/`, fixed two page bugs, added the test that compares the page with the contract |
| 2026-12-24 | Grok Bot | Made the demo and the auditor view fit on one screen, from `docs/tasks/bnb-ui-fit.md` |
| 2026-12-24 | Claude | Reviewed the layout and fixed two places where Mac fonts made the page too wide or too tall |
| 2026-12-24 | Grok Bot | New look for the payment page, from `docs/tasks/cordon-minimalist-ui.md` |
| 2026-12-24 | Claude Code | Reviewed the new look on macOS, and found the missing gauge background and the low-contrast text that Grok Bot then fixed |
| 2026-12-24 | Grok Bot | Showed the name Cordon on the page, from `docs/tasks/bnb-cordon-name.md`. The name was chosen by Taste Studio, part of Grok Bot |
| 2026-12-25 | Grok Bot | Wallet, network and transaction states behind one chain interface, from `docs/tasks/bnb-chain-ui.md`; reviewed and tested by Claude before merging |
| 2026-12-25 | Claude Code | The live chain client in `web/src/live/`, its tests against the real contract, the payment list in the contract, and the deploy script |
| 2026-12-29 | Grok Bot | `scripts/go-live.mjs` and its tests, from `docs/tasks/bnb-golive.md`; reviewed by Claude Code, which ran every suite before and after the switch on a throwaway copy |
| 2026-12-30 | Grok Bot | Scripts and tests that also run where `STATUS.md` is left out, and free ports for the page tests; reviewed by Claude Code, which ran both kinds of clone at the same time |
| 2026-12-30 | Grok Bot | Recorder and cutter for the film in `web/video/`, from `docs/tasks/bnb-clip.md`; reviewed over three rounds by Claude Code, which built the film and tried takes that were too long, too short, the wrong shape or from a rehearsal |
