# Agent instructions — Sibambo Benchmark

Before changing source, read `README.md`, `docs/architecture.md`, `docs/data-and-evidence.md` and `docs/verification.md`. Preserve benchmark evidence and correct timing definitions. E4 remains `candidate_pending_cross_model_validation`; synthetic CI, an empty catalog and unverified deployment cannot justify certification claims. Use Bun workspace check/test/build and record exact SHA.

## Shared multi-agent development (required)

Follow [docs/AGENT-ORCHESTRATION.md](docs/AGENT-ORCHESTRATION.md). Roadmap tasks are unassigned until explicit claim. ChatGPT Work, Codex Cloud/local and optional future agents can plan/code/review interchangeably, but each claimed unit has a **single writer** with disjoint files and logical resources. GitHub labels are not atomic locks: serialize conflicts unless a fenced transactional claim controller is operating. Use separate branches, draft PRs and pushed, sanitized micro-checkpoints with SHA and a recovery receipt. Silence, browser failure or Codex quota exhaustion never prove an old writer is stopped; read-only diagnosis is allowed, but continuation requires fenced transfer.

Sibambo integrates four repos. Lock shared BOMC/E4 schemas and record project-level acceptance against a specific matrix of accepted SHAs. Keep real browser/human gates distinct from cloud validation. Prefer authorized owner-verified GitHub noreply attribution where supported; record actual agent work in PR/task metadata rather than inserting unsolicited co-author trailers, and disclose attribution exceptions. Never mark a phase DONE without its independent CI/local/user gates.

## Sibambo neutral roadmap tasks

Before claiming `SIB-F...` or a short task ID such as `F1E`, inspect [docs/TASK-INDEX.md](docs/TASK-INDEX.md) and the central [Sibambo BIG plan](https://github.com/KaisAbiyyi/sibambo/blob/main/docs/BIG-IMPLEMENTATION-PLAN.md). Never start before dependencies and logical resource claims are checked. Task IDs are not permanent ChatGPT/Codex assignments.
