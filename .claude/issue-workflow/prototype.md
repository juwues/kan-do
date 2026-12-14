# Prototype (issue-workflow profile partial)

<!-- Full text of the profile section "Prototype" (`.claude/issue-workflow.md`); read when: Design, building or checking a prototype; Build, the Look comment.
     A section named in quotes without a file name ("Risk areas", "Decisions", "Copy") is a section of the profile. -->

- host: `PORT=<port> npm run dev`, then `/tasks?seed=local&variant=<key>`; ready when the log shows `Ready in` (never `curl` a redirecting route). Seed and variant go in one URL: a later `goto` without `seed` shows onboarding. Variants mount inside the existing page (board, task sheet, settings page); a new top-level surface gets a route under `pages/prototype/`.
- switcher: copy `.claude/templates/PrototypeSwitcher.vue.template` to `components/prototype/PrototypeSwitcher.vue` and edit only its `GROUPS` map (groups per question: the template's header). It is not on `main`; older proto branches hardwire their own. Nuxt names components in that folder `Prototype<Name>`: other proto-only components live outside it or are used by the prefixed name.
- branch: `proto/<n>-<slug>`, own worktree, never PR'd or merged; pushed per round as the record. While issue #<n> is open the branch stays as the Design record; `.claude/hooks/cleanup-merged.sh` removes it after (its header has the rules).
- proto CSS sits outside `@layer`, so it beats Tailwind utilities too (`max-md:hidden` loses to a proto `display:flex`): switch proto layouts with media queries in the proto CSS, not with utilities.
- relaxed: `.claude/hooks/verify.sh` and `eslint-file.sh` skip `proto/*`, so raw German strings, missing tests and lint warnings are fine. Keep `nuxt build` working (the round's production-build check builds it).
- share: a pushed `proto/*` branch builds a gated Worker Preview (ADR 021 "Prototype previews"). `wf_proto_preview_url <branch>` (`.claude/issue-workflow.sh`) prints its URL once Workers Builds built the pushed head (a few minutes; use a 10-minute Bash timeout), else fails: then the local link is the only one. The round's `Preview:` is that URL plus route, seed and variant; the user adds the gate token once per preview host (never an agent). Seed URLs work on the preview and locally (the web build uses `localStorage`).
- agent checks of a prototype:
  - one dev server per directory (Nuxt's dev lock): iterate on the coordinator's server read-only.
  - every round's check includes one real pointer click on the switcher (keys and URLs miss a dead pill).
  - a page reachable by two paths through a vue-router alias needs `navigateTo(..., { force: true })`, else the move is a silent redundant navigation.
  - shoot every screenshot batch from a fresh server of the own worktree, `npm run shots:server -- prod --port <port>` (safe beside the coordinator's dev server; dev HMR serves stale CSS), with `npm run shots -- local --variant <key> --port <port>`.
- look (Build's Look comment, `ux-impact` issues): PR branches get no preview, so `Preview:` is the dev instance `https://kan-do-dev.julius-wuestefeld.de` (current `main`, behind Cloudflare Access, the user is logged in; `wf_deploy_check` reads its deploy check run) followed by `Path:`, marked "valid once merged and deployed". The Look is taken after Done, on the dev instance; production gets it with the next release.
- data: local seed only; no Notion, Todoist or GitHub calls.
