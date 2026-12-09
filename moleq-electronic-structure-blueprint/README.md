# MoleQ — electronic-structure development blueprint

This is an instruction/documentation bundle for Claude Code, not a runnable molecular editor. No source implementation, package manager configuration, installed hooks or test results are represented as existing.

1. Unzip into a new repository or review and selectively merge into an existing MoleQ repository. Do not overwrite existing code or approved decisions blindly.
2. Open the repository root in VS Code and Claude Code. Keep `CLAUDE.md` and `docs/` together; the root file links to detailed specifications. `.claude/` contains proposed skills, reviewers and scoped rules.
3. Review `docs/decisions.md`, particularly the first C/H milestone vs expansion to common organic chemistry and scientific data/energy conventions.
4. Give Claude the first task: “Read CLAUDE.md, docs/product-spec.md, docs/architecture.md and docs/roadmap.md. Inspect the repo, propose M0 with exact acceptance criteria and implementation plan. Implement only M0 and report actual test commands and results. Do not scaffold future empty packages.”
5. Progress milestone by milestone; use the scientific conventions/model before adding backend code. Install hooks and CI only when their scripts exist.

The directory tree is the proposed eventual source organization (`docs/directory-structure.md`), not a list of existing implementation folders. The scientific data model uses illustrative TypeScript types; implement and validate actual wire schemas in the codebase before depending on them.
