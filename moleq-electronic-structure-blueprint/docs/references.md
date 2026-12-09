# Reference sources and dependency review

Consult the pinned version's documentation before implementation; this blueprint does not pin versions or verify actual installed dependencies. Record versions, license and redistributable data provenance in the repo.

- Anthropic, [Steering Claude Code: when to use CLAUDE.md, skills, hooks, and subagents](https://claude.com/resources/articles/steering-claude-code-skills-hooks-rules-subagents-and-more). Context organization and deterministic hooks.
- [Claude Code documentation](https://code.claude.com/docs/en/overview): verify current skill, agent, rule and hook configuration before installing.
- MolSSI, [QCSchema specification components](https://molssi-qc-schema.readthedocs.io/en/latest/spec_components.html) and [topology schema](https://molssi-qc-schema.readthedocs.io/en/latest/auto_topology.html): structured interchange, molecular state and provenance. [Schema repository](https://github.com/MolSSI/QCSchema). Choose a stable compatible version, not a development schema blindly.
- [The RDKit Book](https://www.rdkit.org/docs/RDKit_Book.html): sanitization, aromaticity, stereochemistry and conformer generation; chemistry warnings depend on selected model/algorithm.
- [PySCF documentation](https://pyscf.org/): RHF, AO/MO integral transformations and CASCI effective Hamiltonians; validate against actual installed API.
- [ASE documentation](https://ase-lib.org/): optional independent geometry oracle.

For every element/fragment/fixture, retain source identifier, citation or generation recipe, exact tool version, units, seed if applicable, license and validation record. Do not copy third-party molecule libraries, images, basis data or models into a commercial package without confirming redistribution rights. Source constants through a pinned vetted CODATA-based library. A dependency being freely accessible does not establish commercial redistribution rights.
