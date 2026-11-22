# About this fork

This is a private fork of [homielab/noteflare](https://github.com/homielab/noteflare) that keeps the original project's full history, so updates come in with a normal `git merge`.

It started from **v0.10.0**. The original project is the `upstream` remote. A fresh clone doesn't have that remote yet, so set it up once:

```bash
git remote add upstream https://github.com/homielab/noteflare.git
git remote set-url --push upstream DISABLED   # never push to the original by accident
git fetch upstream --tags                     # release tags (v0.10.0, …) used below
```

## What's different from upstream

- `.github/workflows/` was removed. Those jobs were the original project's CI, release and auto-update workflows. The update workflow ran a script from upstream's `main` branch and deployed the result without anyone reviewing it.
- `.github/dependabot.yml` was removed. Dependency updates come in with upstream releases instead, so `bun.lock` doesn't drift and cause a conflict on every merge.
- `wrangler.jsonc` serves the app only at `notes.mallownetwork.com`, with workers.dev turned off. Its Access values were set by hand from the Zero Trust application, so the in-app setup screen never turns on.
- Encrypted attachments and daily encrypted backups are on: `wrangler.jsonc` binds the R2 bucket `noteflare-attachments`.
- Don't set `GITHUB_UPDATE_TOKEN` or `GITHUB_UPDATE_REPO`. They only exist to power the auto-updater.

Add a line here for each feature or change you make, so you know what to check when you merge an upstream release.

## Deploy

1. In Zero Trust, go to Access → Applications and create a self-hosted app for the hostname. Give it an Allow policy that lists only your email.
2. In `wrangler.jsonc`, set `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` and `ALLOWED_EMAILS`. For a custom domain, add `"routes": [{ "pattern": "notes.example.com", "custom_domain": true }]` and set `"workers_dev": false`.
3. Run `bun install`, then `bunx wrangler login`, then `bun run deploy`. Commit the `database_id` that Wrangler writes into `wrangler.jsonc`.

## Take an upstream release

```bash
git fetch upstream --tags
git diff v0.10.0 vX.Y.Z --stat                 # what changed
git diff v0.10.0 vX.Y.Z -- worker packages/client/src/crypto.ts src/lib package.json bun.lock
git checkout -b update-vX.Y.Z
git merge vX.Y.Z                               # conflicts with your own changes show up here
bun install && bun run test
git checkout main && git merge update-vX.Y.Z
bun run deploy
```

Merge release **tags**, not `upstream/main`. Read the diff before you deploy: the app's JavaScript sees your passphrase, so whoever writes that code can read your notes.

## Making your own changes

- Put new features in new files where you can, and keep edits to upstream files small. Small edits mean smaller merge conflicts.
- The `src/i18n/en.ts` file is the source of truth for UI text. Add new strings there, and in the other language files if you want them translated.
- Run `bun run test` before every deploy. The `bun run test:critical` suite covers encryption, sync, auth and setup.
