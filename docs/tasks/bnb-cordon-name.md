# Task: bnb-cordon-name

Show the product name Cordon on the payment page and fix the step 3 contrast, in `web/` only,
following Taste Studio's placement and metadata spec. Branch starts at `origin/main` `a338561`.
Nothing outside `web/` and this file changed.

## Done

- `Cordon` sits inline at the start of the eyebrow line, before `· BNB CHAIN PRIVACY, ZAMA TRACK`.
  Name: 14px, weight 700, `#09090B`, `-0.01em` tracking, sans. Track text: 11px, weight 600,
  `0.06em`, uppercase, `#52525B`.
- The eyebrow line keeps its old 18px height (`.kicker { height: 18px; }`), so the desktop layout
  does not move.
- On phone the eyebrow line was already hidden (`display: none` at 860px and below). The name is
  shown instead at the right end of the top label row, which has free space there, and is placed
  absolutely so it adds no height. The track text stays hidden on phone.
- Step 3 `auditor sees 12,000` now uses `var(--red-text)` (`#B91C1C`), 5.91:1 on `#FEF2F2`.
- `<title>`, description, `og:title`, `og:description`, `twitter:title` and `twitter:description`
  use the Cordon title and description from the spec. The robots meta is unchanged
  (`index, follow`). No `robots.txt`, `sitemap.xml`, canonical link or JSON-LD.
- `web/og-image.png` (1200x630) regenerated the same way as before: the top 1280x672 of the
  desktop default screenshot, scaled to 1200x630.
- New browser checks: the Cordon metadata, and at 1280x720 and 390x844 that Cordon is rendered
  and visible, the name styles match the spec, step 3 uses `--red-text` at 4.5:1 or more, and
  the page has no sideways scroll with the auditor panel at least 15px above the bottom.

## Measured (headless Chrome on Linux)

| Viewport | Auditor panel bottom, before -> after | Page height before -> after |
|---|---|---|
| 1280x720 | 630.9 -> 630.9 | 1264 -> 1264 |
| 390x844 | 696.5 -> 696.5 (743 after payment 3, unchanged) | 2334 -> 2334 |

Side gutters are unchanged: 24px on desktop and 14px on phone, which is under 5% of the width.

## Tests

- `cd web && npm test`: 36 tests, 36 passing.
