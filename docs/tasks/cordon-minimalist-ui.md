# Task: cordon-minimalist-ui

Visual and on-page SEO pass for `web/` only, following Taste Studio's Cordon minimalist
direction. No logic changes: `web/src/`, `web/app.js` and `web/mock-client.js` are unchanged.
Nothing outside `web/` and this file changed.

## Done

- Stripped the sealed-ledger styling: warm cream paper, 32 px ruled lines, serif type, the pink
  disclosed column, striped redaction bars, the tilted "LIMIT PASSED" and "DISCLOSED" stamps,
  the hard red offset shadow and the heavy 2 px ink borders.
- New tokens: canvas `#FAFAFA`, surface `#FFFFFF`, fill `#F4F4F5`, border `1px solid #E4E4E7`,
  radius 6 to 8 px, shadow at most `0 1px 2px rgba(9,9,11,0.04)`, ink `#09090B`, `#52525B`,
  `#71717A`.
- Type: Inter and the system sans stack for UI; `ui-monospace, "SFMono-Regular", Menlo, monospace`
  with tabular numbers for amounts, counts, days and step numbers. No font is bundled; Inter is
  used when installed and the system sans is the fallback.
- Status: sealed auditor panel is `#F4F4F5` with `#52525B` pill text. Disclosed panel is
  `#FEF2F2` with `#DC2626` text and a `2px solid #DC2626` left accent, and the disclosed step
  uses the same tint and accent. The primary button is `#09090B` with white text. A finished
  demo button (`aria-disabled`) turns into a quiet grey pill.
- Encrypted public amounts render as a monospace `0x••••` on a `#F4F4F5` pill (CSS `::before`
  on the existing `.cipher` element), followed by the word "encrypted".
- "TESTNET ONLY" and "MOCK TOKEN tmUSD" are quiet pills on a white top bar.
- The "LIMIT PASSED" text is still produced by the step's `::after`, because an existing test
  checks that content. It is now a flat pill, not a tilted stamp.
- Layout rules from bnb-ui-fit are kept: desktop one-row masthead and compact spacing, and the
  phone CSS order that puts the auditor straight after the demo.
- SEO: the Cordon title and meta description, Open Graph and Twitter `summary_large_image` tags,
  a canonical link, and `SoftwareApplication` JSON-LD with `applicationCategory`
  `FinanceApplication`. Added `web/robots.txt` (allow all), `web/sitemap.xml` and
  `web/og-image.png` (1200x630, cropped from the desktop default screenshot). The page already
  used `header`, `main` and `section` landmarks.
- The canonical link, sitemap entry, and OG image use relative paths because no public host
  exists yet. Replace them with absolute URLs once the demo is hosted.

## Measured (headless Chrome on Linux, details closed)

| Viewport | Motion | Auditor panel, payments 0 to 3 (top to bottom, px) | scrollWidth |
|---|---|---|---|
| 1280x720 | normal | 498 to 631 throughout | 1280 |
| 1280x720 | reduced | 498 to 631 throughout | 1280 |
| 390x844 | normal | 574 to 697 before, 594 to 716 after payment 1, 621 to 743 after payment 3 | 390 |
| 390x844 | reduced | 619 to 742 before, 639 to 761 after payment 1, 666 to 788 after payment 3 | 390 |

On 1280x720 the auditor panel ends at 631 px, 89 px above the bottom of the screen. With 0.05 em
extra letter spacing on every element, a stand-in for wider system fonts, `scrollWidth` stayed
1280 at desktop and 390 on phone.

## Tests

- `cd web && SCREENSHOTS=1 npm test`: 32 tests, 32 passing. No test or assertion changed. The
  old "pink edge" checks still pass because they compare colours for sameness, not for pink: the
  disclosed column is white and the page outside it is `#FAFAFA`.
- First test from `BRIEF.md`: `cd contracts && npx hardhat test`, 19 passing, including the
  compute unit check.

## Next

- Review of the draft pull request, including a run on macOS.

## Blocked

- Nothing.

## Not checked

- macOS, real phones, and browsers other than headless Chrome.

## What only the user can do

- Review and merge the draft pull request.
- Choose the public host, then set absolute canonical, sitemap and OG image URLs.
- Record the video, deploy to BSC testnet, post on X, submit, and confirm US eligibility.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-24 | Grok Bot (executor worker, poteto-mode) | Cordon CSS restyle in `web/styles.css`, SEO tags in `web/index.html`, `robots.txt`, `sitemap.xml`, `og-image.png`, tests and screenshots. Key prompt: "Apply Taste Studio's Cordon minimalist CSS and on-page SEO spec in web/ only, keep all existing tests passing, and open a draft pull request." |

## Follow-up: pre-merge rules for design pull requests

- Removed `web/robots.txt`, `web/sitemap.xml` and the relative `<link rel="canonical">`. No app is
  hosted yet, so none of these could point at a real URL.
- Removed the relative `og:image`, `og:image:alt` and `twitter:image` tags. `web/og-image.png`
  stays in the repo, unreferenced, until there is a public URL for it.
- Kept the project's current name. The title, `og:title`, `twitter:title`, `og:site_name` and the
  JSON-LD `name` say "Threshold disclosure explorer" (the title as it was on `main` before this
  branch), not "Cordon". The rename waits for Chinmay's approval.
- Rewrote the meta, Open Graph, Twitter and JSON-LD descriptions so they match what the page does
  now: "Payment amounts stay encrypted until a sender passes a published daily limit. The auditor
  reads 0 at or under the limit and the real total above it. Local mock client, testnet only,
  nothing deployed." The earlier text said "merchant payouts" and "BNB Chain", which the local mock
  page does not show.
- The "TESTNET ONLY", "MOCK TOKEN tmUSD" and "Local mock client, nothing deployed, no real funds"
  labels are unchanged.

### Contrast of marks that communicate state

Measured from computed styles in headless Chrome, WCAG contrast ratio.

| Mark | Before | After | Against |
|---|---|---|---|
| Gauge outline (chart edge) | 1.15 | 4.35 inside, 4.83 outside | gauge fill `#F4F4F5`, white |
| Gauge fill `#09090B` | 18.10 | 18.10 | gauge fill `#F4F4F5` |
| Gauge limit line `#DC2626` | 4.35 | 4.35 | gauge fill `#F4F4F5` |
| Sealed auditor panel border and left edge | 1.15 | 4.40 inside, 4.83 outside | panel `#F4F4F5`, white |
| Sealed stamp border | 1.27 | 4.83 | stamp white |
| Disclosed auditor panel border | 1.32 | 4.41 inside, 4.83 outside | panel `#FEF2F2`, white |
| Disclosed left accent `#DC2626` | 4.41 | 4.41 | panel `#FEF2F2` |
| Disclosed stamp border | 1.45 | 4.83 | stamp white |
| "LIMIT PASSED" pill border | 1.45 | 4.83 | pill white |
| Limit passed step left accent `#DC2626` | 4.41 | 4.41 | step `#FEF2F2` |
| "Counted" tag border | 1.15 | 4.40 | tag `#F4F4F5` |
| "Not counted" dashed tag border | 1.27 | 4.83 | tag white |
| Encrypted `0x••••` pill text `#52525B` | 7.03 | 7.03 | pill `#F4F4F5` |

The encrypted pill's `#F4F4F5` fill is 1.10 against the white row. It is a backdrop for the text,
and the text carries the state at 7.03, so the fill was left as it is. Light `#E4E4E7` edges remain
only on cards, rows, inputs and secondary buttons, where they are decoration.

State marks that were below 3:1 now use muted ink `#71717A` (neutral states) or `#DC2626`
(disclosed and limit passed).

- `cd web && SCREENSHOTS=1 npm test`: 32 tests, 32 passing. Screenshots refreshed.

## Follow-up: gauge background, contrast tokens and metadata

- Gauge background bug: the colour token `--fill` (`#F4F4F5`) had the same name as the percentage
  that `app.js` sets on `.gauge`. On `.gauge`, `--fill` was `0%`, so `background: var(--fill)`
  was invalid and the gauge track was transparent. The colour token is now `--surface-2`
  everywhere it is used as a colour. The percentage variable keeps the name `--fill`, and
  `app.js` and `src/` are unchanged.
- New test in `web/test/browser.test.mjs`: "the gauge track has an opaque background, not a
  transparent one". It checks that both gauges have computed background `rgb(244, 244, 245)`.
  Before the rename it failed with "gauge background is transparent". After the rename it passes.
- Contrast tokens from Taste Studio:
  - Gauge outline stays `#71717A` (4.83:1 on `#FFFFFF`).
  - Small red text on the disclosed panel, the "Auditor view" label and the "Disclosed" stamp,
    is now `#B91C1C` (5.91:1 on `#FEF2F2`). The large disclosed total stays `#DC2626`.
  - The "Auditor view" label on the sealed panel is now `#52525B` (7.03:1 on `#F4F4F5`).
- Removed the JSON-LD block. `robots.txt`, `sitemap.xml` and the canonical link stay removed.
- `<title>`, `og:title` and `twitter:title` are now
  "Sealed until the daily limit is passed (testnet mock)".
- The meta, Open Graph and Twitter descriptions are now "A demo of payments on BNB Chain that stay
  encrypted until a sender passes a published daily limit. Local mock, test token, no real funds."
- `web/og-image.png` (1200x630) was regenerated from the updated `desktop-default.png`.
- `cd web && SCREENSHOTS=1 npm test`: 33 tests, 33 passing. All screenshots refreshed.
