# Website

This website is built using [Docusaurus](https://docusaurus.io/), a modern static website generator.

## Installation

```bash
yarn
```

## Local Development

```bash
yarn start
```

This command starts a local development server and opens up a browser window. Most changes are reflected live without having to restart the server.

## Build

```bash
yarn build
```

This command generates static content into the `build` directory and can be served using any static contents hosting service.

## Quality checks

- `yarn lint:md` — Markdown lint (only rules that catch broken Markdown; config in `.markdownlint.jsonc`).
- `yarn preflight` — runs `lint:md` + `build`; the same checks the deploy job runs before publishing.

### Pre-push hook (one-time setup)

A versioned git hook in `.githooks/` runs two checks before every push:

1. **Secret keyword scan** of the lines being pushed, against
   `.githooks/secret-patterns.txt` (plus an untracked local `secret-patterns.local.txt`).
   False positives go in `.githooks/secret-allow.txt` with a reason.
2. **`yarn preflight`**, so broken links and build errors are caught locally
   instead of breaking the deploy. Skipped for `vault backup:` commits.

Enable it once per clone:

```bash
git config core.hooksPath .githooks
```

Bypass for a single push with `git push --no-verify` (only if you mean it).

## Deployment

**Pushing to `main` publishes the site.** There is no manual deploy step.

- GitHub Pages serves the `gh-pages` branch.
- A self-hosted Mac mini checks `origin/main` every 5 minutes. When it has moved,
  it runs `yarn lint:md` and `yarn build`, then pushes `build/` to `gh-pages`.
  The site is usually live within about 5 minutes of the push.
- Commits whose subject starts with `vault backup:` don't trigger a deploy.
- The GitHub Actions workflow `.github/workflows/deploy.yml` is disabled; builds
  run on the Mac mini instead.

Don't run `yarn deploy` (`docusaurus deploy`). The Mac mini job owns `gh-pages`,
and a second writer would race it.

See [AGENTS.md](./AGENTS.md#deployment) for operating details (logs, forcing a
rebuild, switching back to GitHub Actions).
