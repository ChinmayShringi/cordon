# Task: bnb-share-tags

Static title and share tags in `web/index.html`, so link preview crawlers see them without JavaScript.

## Done

- `web/index.html` carries the live title, description, Open Graph and Twitter tags.
- Removed the runtime override in `web/src/app.ts`, which set the same values.
- `cd web && npm test`: 80 passing. `npm run build`, `build:live` and `check:live` pass.
- The stand-in page (`?stand-in`) now has the same title and tags as the live page.

## Next

- `twitter:card` is `summary_large_image` but there is no `og:image` tag. It needs an absolute URL, so add it
  once the page has a host.

## Blocked

- Nothing.

## What only the user can do

- Review and squash merge the draft pull request.
- Host the page.

## AI use

| Date | Tool | Used for |
|---|---|---|
| 2026-12-25 | Grok Build cloud agent (poteto-mode) | Static share tags, test and README updates. Key prompt: "Put the live-mode title and OG/Twitter share tags directly into web/index.html". |
