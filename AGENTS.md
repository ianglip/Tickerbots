# AGENTS.md

Instructions for any coding agent working in this repository.

## Finishing a task

Every finished task ends with a commit and a push. Do not ask first.

1. Run the checks below and fix what they find.
2. Commit everything the task changed, with a message that says what changed and why.
3. Push to the branch you are on.
4. Say in the closing message what was committed and pushed. If a check fails and you cannot fix it, say
   so there, and do not push code that breaks `npm run check` or `npm test`.

Work on the current branch. Never create or propose a new branch unless one is named in the request.

Commit as `ianglip <143299156+ianglip@users.noreply.github.com>`:

```bash
git -c user.name=ianglip -c user.email=143299156+ianglip@users.noreply.github.com commit
```

## Checks

Run from the repository root.

- `npm run format` applies Biome's formatting and safe fixes.
- `npm run check` runs the typecheck in every workspace, Biome, and the determinism lint.
- `npm test` runs the unit tests.
- `npm run e2e` runs the Playwright tests of the web client. Run it when the web client changed.

## Rules that always hold

- **No real orders, ever.** The market-data client only makes GET requests to an allowlist of data
  endpoints. Do not add brokerage endpoints.
- **Secrets stay out of the repository and out of output.** Keys live in the git-ignored `.env` and in
  GitHub Actions secrets. Never print `.env`, never put a key in browser code, a commit or a log.
- **Vendor market data never leaves this machine.** `data/` is git-ignored; keep it that way.
- **The engine is deterministic.** `packages/engine` uses safe integers only; `npm run detlint` enforces it.

## The web client

- The player may know nothing about markets. Text is plain English, in sentence case.
- Every market word has an entry in `apps/web/src/analyst/glossary.ts`. Running text goes through
  `<Explain>` (`apps/web/src/ui/Explain.tsx`), which turns those words into ones the player can point at
  for a definition. A new word needs a glossary entry and a pattern in `apps/web/src/analyst/terms.ts`.
- Colours, type and spacing come from the tokens at the top of `apps/web/src/styles/base.css`.
