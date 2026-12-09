# Agentic development workflow

The maintainer owns product scope and scientific conventions. The coordinating agent owns planning, interface agreements, integration and honest acceptance reporting. Use specialized agents only when their context or independence adds value. Do not run all roles for every ticket.

## Workflow
1. Inspect repository and relevant specs; identify current milestone, constraints and user journey. For multi-package tasks, outline acceptance criteria, affected files, interfaces and tests.
2. Resolve high-impact decisions with maintainer; routine reversible choices may proceed. Record significant choices in ADRs.
3. Implement smallest end-to-end slice. Write failing kernel/scientific tests first. Define shared schemas before parallel work. Use isolated branches/worktrees and explicit ownership when concurrent.
4. Independently review numerical changes against references; review UI changes in actual browser and capture screenshots. Reviewers should not rewrite unrelated code. Test agent should exercise independent fixtures, not only production-derived expected values.
5. Coordinator integrates, checks schema/dependency drift, runs gates, records limitations and updates docs. Stop when acceptance criteria are satisfied, not after generating scaffolding alone.

## Roles
Initial configured reviewers: architect, product/visual reviewer, scientific/numerics reviewer, test reviewer, security reviewer. Implementation roles (frontend/graphics, kernel, Python/electronic structure, backend) are assigned per ticket by the coordinator rather than permanently active agents. Add dedicated performance review only when justified.

## Skills
Initial callable procedures cover editor tools, molecular library entries, compute adapters, Hamiltonian validation, and visual/acceptance review. Add file-format, orbital field, mapping, performance and release skills when those workflows recur. A skill contains an executable development procedure, not a job title. Scoped rules contain persistent constraints; avoid duplicating all specs in root instructions.

## Hooks and CI
Once actual scripts exist, implement fast post-edit checks on affected files where reliable, and full checks at milestone/PR boundaries. Prefer deterministic enforcement of schema validity, import boundaries, lint and tests rather than prose reminders. Do not blindly enable broad shell permissions, auto-commit or push. Keep agent outputs reviewable. Never send private project data to external services without consent. `.claude/settings.json` is intentionally not supplied because the project commands do not exist yet.
