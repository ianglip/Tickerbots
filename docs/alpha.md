# The private alpha

The alpha is the game as a website, for a few invited testers. It needs no server of its own: a Cloudflare
Worker serves the built web client as static files, each tester's browser runs the game, and Cloudflare
Access lets in only the email addresses on its list.

## What testers get

The whole single-player game: every campaign level on its practice market, the workshop and the analyst,
the pit, the Academy's labs, and the hands-on lessons. Saves stay in each tester's browser (IndexedDB), so
another browser or computer starts afresh, and clearing the site's data wipes them. The top bar says
"Private alpha", and its card says this.

What needs the game server on your own computer is left out (`apps/web/src/hosted.ts`):

- **The Live pit.** It trades real prices from the market-data vendor, and vendor data never leaves this
  computer. It is gone from the top bar and the main menu, and so is the lesson that teaches it.
- **Language-model readers and AI keys.** Models are reached through the server's allowlist, and the house
  key is spent there. The news desk offers every other model, Options has no AI keys group, and the
  lesson about language models is left out.

The alpha makes no network calls besides its own files. Its headers (`apps/web/public/_headers`) forbid
anything else, framing, and indexing by search engines.

## Putting it online

Once, on this computer:

1. `npx wrangler login`. It opens Cloudflare in the browser; sign in and allow Wrangler.
2. `npm run deploy:alpha`. It builds the last commit in a fresh worktree, so edits that are not committed
   never reach the testers. It runs `npm run check` and `npm test` there, then uploads the Worker
   `tickerbots-alpha`. The address it prints ends in `workers.dev`.
3. Straight away, in the Cloudflare dashboard: Workers & Pages, `tickerbots-alpha`, Settings, Domains &
   Routes. Next to `workers.dev`, choose **Enable Cloudflare Access**, then **Manage Cloudflare Access**,
   and put the testers' email addresses in its policy. Until then the address is public, though unlisted
   and kept out of search engines.

A tester opens the address, types their email, and gets a one-time code by email. Nothing to install, no
password.

After that, `npm run deploy:alpha` puts the newest commit online. `npm run deploy:alpha -- --dry-run` does
everything but the upload.

## Cost

Nothing at this size. Requests for a Worker's static files are free and unlimited, and Cloudflare Access
is free for up to 50 users.

## Later

- **Language models for testers:** a Worker route in front of the providers, with the house key as a
  Worker secret, the same allowlist, and a daily allowance per tester (Access tells the Worker who is
  asking). It spends real money, so it waits for a decision.
- **Saves that follow a tester:** a small store keyed by the tester's Access identity (Workers KV or D1).
