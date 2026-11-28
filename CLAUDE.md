# MajaDor

Private household app for Theodor and Maja (shopping list, film list with
ratings and project list with photos so far; calendar and wishlist later).
React + TypeScript + Vite, installed on the
phones as a PWA (no app stores), data in Supabase, hosted on GitHub Pages at
https://theodorkirkeby.github.io/Majador/ (Actions workflow deploys `main`; the
build uses base path `/Majador/`, so never hard-code root-absolute URLs).

All text the user sees is Danish (UI, error messages, notification texts).
Code, comments and commit messages stay English.

`demo/` is a dev-only notification playground (`npm run dev`, then `/demo/`):
the catalogue of notification types and every option a push can vary on. It
is not part of the production build. When a notification type is added or
its wording changes, update `KINDS` in `demo/demo.js` too.

## Tests

`npm test` runs the end-to-end tests (Playwright, `tests/`): the real app in a
phone-sized Chromium with Supabase replaced by an in-memory fake
(`tests/fake-backend.ts`), so they need no network and never touch the real
database. The deploy workflow runs them first; a failing test stops the
deploy. When a feature or fix changes what the user sees or what is saved,
add or update a test for it, and when the app starts calling a new table or
Edge Function, teach the fake backend to answer it.

## Shared Supabase database

This app shares ONE Supabase project (`upiaqzyucpcfaqsyagsq`) with other
personal projects. Each app owns exactly one schema and must never create or
alter objects outside it:

- **MajaDor** (this repo) — schema `majador`
- **NaboUlv** — schema `ulv`
- **NaboSvin** — schema `svin`
- **Advent calendar** — schema `advent`
- **tour-de-chambre** — schema `tdc`
- **plan2groom** — no DB objects, Realtime Broadcast only

MajaDor is the only app using Supabase Auth logins. `auth.users` is
project-wide; access to MajaDor data is gated by a row in `majador.members`
(checked by `majador.is_member()` in every RLS policy), not by merely having
an account.

### Keys

The legacy anon and service_role keys are DISABLED on this project. The app
uses the publishable key (committed in `.env`, public by design). There is no
service key in this repo and the Edge Function does not need one: it queries
as the calling user and uses SECURITY DEFINER RPCs (`push_targets`,
`remove_push_subscriptions`) for household-wide access. Secrets (the VAPID
private key) live in `.env.local`, which is gitignored.

### Migration rules

- `supabase/migrations/` holds only this repo's schema history. Numbering is
  per-repo.
- **File first, then run.** Every statement executed against the database must
  exist as a committed migration file before it is run. Claude writes the
  file; the user pastes it into the Supabase SQL Editor. Don't run
  `supabase db push`.
- A migration that touches shared objects (extensions, `public`, roles,
  `cron` jobs, Realtime config) must say so in its header comment.
- Grants are not auto-applied on this project. New tables need explicit
  GRANTs or clients fail with `42501 permission denied`. Grant nothing to
  `anon` — MajaDor has no logged-out access. New functions are executable by
  PUBLIC by default: revoke that and grant `authenticated` only.
- A migration that has already been run on the real database must not be
  edited; add a new one.
- **Run before pushing.** A push to `main` deploys on its own. The app reads
  every table each time it syncs, so code that expects a table the database
  does not have yet shows a sync error on both phones until the migration is
  run. Paste the migration first, then push.

### Storage

Project photos are files in the private bucket `majador-projects` (created in
0006). Buckets and the policies on `storage.objects` are project-wide, so
both carry the `majador` name, and every policy starts with
`bucket_id = 'majador-projects'`. Photos are shown through signed links;
deleting files goes through the Storage API (`supabase.storage...remove`),
never through SQL on `storage.objects`.

### Edge Functions and secrets

Function names and secrets are project-wide, so they are prefixed:
`majador-*` functions, `MAJADOR_*` secrets. Deploy with
`supabase functions deploy majador-push --project-ref upiaqzyucpcfaqsyagsq --use-api --no-verify-jwt`.

`majador-tmdb` looks film titles up in The Movie Database for the film list
(summary, poster, year). Its key is the secret `MAJADOR_TMDB_KEY`; it is
deployed the same way as `majador-push`.

## Movement

Screens move into each other, but nothing waits for an animation before
saving or showing data, and with "reduce motion" on the phone everything
simply switches. The pieces are in `src/lib/motion.ts`, the timings and
keyframes under "Movement" in `src/index.css`:

- `transition(move, update)` slides between the bottom menu's pages and the
  two tabs at the top of a page (a browser view transition).
- `useClosing(onClose)` gives a drawer, the search screen or the photo viewer
  its exit animation; put the flag on the element as `data-closing`. A layer
  whose closing removes the thing it shows (delete) does the removal in that
  `onClose`, after the animation.
- `useFresh(ids)` marks rows added after a list was first shown, so only
  those animate in.

While a page slides, the part that moves does not take touches (about a
fifth of a second). A test that drags with the mouse right after changing
page must first wait for `html` to lose its `data-vt` attribute.

## PWA notes

- Every drawer, the search screen, the photo viewer and the settings close on
  the phone's Back button. A new layer gets this by calling `useBackToClose`
  (or rendering `<BackToClose>`) from `src/lib/back.ts` while it is open.
- Android paints its navigation bar and the gap behind the sliding keyboard
  in the manifest's `background_color` / `theme_color` (`vite.config.ts`),
  not in the page's colours. A changed manifest reaches an installed app
  within a day or so, or at once by reinstalling.
- `src/sw.ts` is the service worker (precache + push). It must always show a
  notification on a push event, or iOS revokes the subscription.
- iOS only allows push when the app is opened from the home screen, and only
  asks for permission on a tap.
- The installed app is tied to its domain: changing the domain means both
  phones reinstall, log in and re-enable notifications.
