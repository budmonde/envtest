# Envtest project instructions

This repository follows the documentation contract defined by `development-principles-wiki`.
Load `development-principles-instructions`, then load and follow `development-principles-wiki` whenever modifying repository contents.
Use `development-principles-tooling` for changes to the Python engine or the optional Envstatus plugin.

The wiki lives in `wiki/` at the Envtest repository root.
The engine and `obsidian/` share one development memory under `https://github.com/budmonde/envtest.git`.
Resolve design, research, and ticket handles across `wiki/memory/active/` and `wiki/memory/archive/`.

- Read the [mission](wiki/mission.md) to decide what belongs in Envtest, its callers, or a vault.
- Consult the [architecture](wiki/architecture.md) before changing check execution, report publication, or dashboard behavior.
- Follow the [contribution workflow](wiki/workflow.md) for the affected components, their validation, and wiki maintenance.
- Check the [roadmap](wiki/roadmap.md) for open validation and distribution decisions before changing support claims.

Use synthetic reports in tests and examples.
Keep actual machine reports, private diagnostics, and vault configuration outside this repository.
Follow the wiki skill's default commit policy and obtain the operator's reviewer score for each new commit.
