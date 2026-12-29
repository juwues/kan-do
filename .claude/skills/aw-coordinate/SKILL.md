---
name: aw-coordinate
description: "Drive several GitHub issues to merged PRs with subagents."
argument-hint: "<issue numbers | query> [interactive]"
---

Launcher for cloud sessions; on a machine with agent-workflow installed, the personal skill of the same name wins.

1. `~/.claude/agent-workflow/skills/aw-coordinate/SKILL.md` missing: run `bash .claude/hooks/cloud-setup.sh --thread` in a cloud session (elsewhere agent-workflow is not installed: follow CONTRIBUTING.md and stop here).
2. Read that file completely and follow it as this skill. Its arguments: `$ARGUMENTS`. "This skill's directory" is `~/.claude/agent-workflow/skills/aw-coordinate/`.
3. What differs in the cloud is in `.claude/cloud.md`; read it first.
