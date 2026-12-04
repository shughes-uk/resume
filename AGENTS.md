# AGENTS.md

Static React + Vite resume site on S3 + CloudFront at samanthahughes.me. No backend — the old Django API was deleted; don't resurrect it.

## Commands

Everything runs through pixi; there is no system `terraform`, `node` or `npm`.

- `pixi run frontend-dev` / `frontend-build` / `frontend-lint` / `frontend-format`
- `pixi run terraform-plan` / `terraform-apply` (Terraform 1.16, pinned)
- `pixi run checks` runs every pre-commit hook; `pixi run frontend-preview` serves the built site
- `pixi run resume-build` regenerates the resume `.pdf` (pandoc + Typst) and `.docx` (pandoc) from `frontend/public/Samantha_Hughes_Resume.md`. Edit the Markdown and rebuild; never edit the binaries. Keep it to two pages, with roles never split across the break, and dates in ASCII `->`.
- After cloning or a Python bump: `pixi run setup` (deps + git hook), or commits fail with "`pre-commit` not found"

## Rules

- **Terraform**: state is in S3 with native locking. Plans run in CI on PRs; applies are local. Use `-target` when config and live infrastructure disagree — an untargeted apply once rebuilt the deleted backend.
- **README.md** is the owner's: only remove stale content or fix something factually wrong. Explain changes in the PR instead.
- **Lint** is oxlint. TypeScript 7 provides `tsc`.
- **Dev servers**: the port is derived from the checkout path, so every worktree has its own. Use only the URL your own `frontend-dev` or `frontend-preview` prints — never assume 5173. If the port is taken, your server is already running; don't kill servers you didn't start.
- **Worktrees**: background sessions work in `.claude/worktrees/`. A fresh one has no dependencies, so run `pixi run setup` first.

## Deploy (`scripts/deploy_frontend.py`)

`main` deploys automatically. Order matters, so keep it:

1. fingerprinted `assets/` first (immutable cache), then other files, then `index.html` last (`no-cache`)
2. invalidate CloudFront and **wait** for it
3. only then delete objects missing from the build
4. smoke-test the live URL

Any failed upload must fail the deploy — never swallow those errors.

## Family wishlist (`/xmas.html`)

A second Vite entry (`frontend/xmas.html`, `frontend/src/xmas/`), still with no backend: Google Sign-In → Cognito identity pool → DynamoDB, all in `terraform/xmas.tf`.

- The family's names and addresses never go in the repo or the bundle (both are public). They are the sensitive `family` Terraform variable: locally `terraform/family.auto.tfvars.json` (gitignored), in CI the `XMAS_FAMILY` secret. Terraform turns them into the identity pool's role rules and the table's `config:members` row, which the page reads after sign-in. Changing the family is a Terraform apply plus updating that secret; no deploy needed.
- Only `@gmail.com`/`@googlemail.com` addresses: Google doesn't vouch for the `email` claim on any other domain. The rules match that claim exactly, case and dots included, so list any other spelling a person's account uses under `aliases`.
- Sign-in only works on origins registered on the Google OAuth client (made by hand in the Google Cloud console; Google has no API for it): production and `localhost:5689`. PR previews and other dev ports get `origin_mismatch`.
- Keep it out of Datadog RUM.

## Previews

Every same-repo PR deploys to `https://pr-<N>.preview.samanthahughes.me` from a separate bucket, distribution and role, and is deleted when the PR closes. Fork PRs are skipped: they get no OIDC token.
