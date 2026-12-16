# Design feedback (issue-workflow profile partial)

<!-- Full text of the profile section "Design feedback" (`.claude/issue-workflow.md`); read when: a design reason from the user arrives (any channel), a `diverged from` Pattern line, Design recording feedback.
     A section named in quotes without a file name ("Risk areas", "Decisions", "Copy") is a section of the profile. -->

A design reason from the user ("because…", "so that…") builds the design framework only through a proposal the user adopts. Skill: `.claude/skills/design-rule`.
- channels: chat in any session, PR review and issue comments, prototype comments and decision answers, canvas threads (`.claude/ui-canvas.md`), and a `diverged from` reason from the Pattern check. A bare preference without a reason is applied and not turned into a rule.
- flow: apply the request, then the skill (challenge, verdict, proposal). User in the session: the proposal is in the reply. Nobody there (orchestrated worker, PR): a `rule-candidate` issue, referenced from the PR as `Rule candidate: #<n>`; the user adopts later with "adopt #<n>".
- writes: an agent never writes the rule before the user's explicit yes. Adopting a DESIGN.md named rule is the one-way item under "Decisions", so an orchestrated worker never makes it.
- list open proposals: `gh issue list --label rule-candidate`
