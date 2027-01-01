---
paths:
  - ".github/workflows/**"
  - "scripts/ci-e2e-plan.mjs"
  - ".githooks/**"
  - "worker/**"
  - "wrangler.jsonc"
---
# CI: the GitHub workflow

What a PR runs and the local gate: root `CLAUDE.md` "CI".

- `.github/workflows/ci.yml`: the E2E run (`plan` + `e2e`) uses 8 shards in Playwright's image. To turn PR E2E back on, drop the `if` on the `plan` job (`scripts/ci-e2e-plan.mjs` still selects the gate's specs). Docs-only changes skip; read-only, no secrets; actions pinned by SHA.
- `.github/workflows/app-store.yml` (ADR 027): store builds of the Mac and iOS app, by hand from `main`; the key sits in the environment `app-store`, in a job that runs no npm or cargo code: keep it so. PR label `store-check` = the unsigned builds.
- `git config core.hooksPath .githooks` (the maintainer's checkout) checks every push (`npm run verify`; a sprint branch the lighter sprint set; `.githooks/pre-push`, `tests/config/pre-push-hook.test.ts`).

## Cloudflare (the public instance, ADR 021)

Worker `kando` (`wrangler.jsonc`, `worker/`) runs released versions only: Workers Builds deploys its branch `production`, which `scripts/web-deploy.mjs` moves to a released tag (run by `npm run release`, or by hand: `npm run web:deploy -- <version> [--manual]`; which stages go live and why it runs locally: its header). `main` deploys to the dev instance `kando-dev` (`env.dev`, `npm run build:cloudflare:dev`, Cloudflare Access, `GATE: "access"` checks the Access token in `worker/access.ts`). Both are dashboard connections, no token in the repository. `tests/config/cloudflare-deploy.test.ts` holds the deployed gate (`cloudflare.deployConfig: false`, `scripts/check-cloudflare-bundle.mjs`); reproduce the CI path with `WORKERS_CI=1 npm run build:cloudflare`. Worker tests: `worker/*.test.ts`; `npm run typecheck` includes `tsc -p worker`.

- `GATE_SECRET` lives in Cloudflare only: never write it into an issue, PR, commit, log or ledger. The top-level `vars.GATE` is `"on"` in `wrangler.jsonc` and nowhere else; `env.dev` (the dev instance) has `"access"` on purpose.
- Pitfalls: the build image's npm must match the lockfile's (`packageManager`); of other branches only `proto/*` builds (a gated Preview, `scripts/workers-preview.mjs`); `compatibility_date` must not be newer than the pinned `wrangler`'s workerd.
- Web CSP (`worker/csp.ts`, hashes from `scripts/csp-hashes.mjs`): a change to the shell's inline scripts shows in `tests/config/web-csp.test.ts` (run it after `npm run build:cloudflare`); a new host needs `connect-src` in `worker/csp.ts` and `worker/csp.test.ts`.
