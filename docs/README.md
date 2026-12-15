# Architecture Documentation

Human-facing documentation for `nextjs-clean-skills`.

> [ADR 0001: Capability-First Modules](./0001-capability-first-modules.md) is Accepted. Its pilot
> evidence is retained; its comparative skill gate is withdrawn because the controls inherited
> installed skills. See [Evidence](./evidence.md#agent-evaluation).

## Reading Path

Read in this order; open Evidence only when reviewing or challenging a rule.

| Document | Purpose |
| --- | --- |
| [Architecture Contract](./architecture-contract.md) | normative placement and dependency model: capabilities, segments, operations, ports, public surfaces, Cache Components |
| [Runtime Boundaries](./runtime-boundaries.md) | request flow, trust, failures, transactions, and testing |
| [Frontend Composition](./frontend-composition.md) | RSC, Client Components, forms, state, and component ownership |
| [Adoption And Enforcement](./adoption-and-enforcement.md) | rollout, enforcement status, review order, and known gaps; use it when applying the contract to an existing repository or reviewing a change |
| [ADR 0001: Capability-First Modules](./0001-capability-first-modules.md) | accepted decision, pilots, and evaluation gates |
| [Evidence](./evidence.md) | sources, measurements, and explicit judgement |
| [`rules/`](../rules/) | executable portion of the contract |

## Contract Boundaries

- Human docs explain the architecture a team adopts.
- `rules/` defines the executable subset of module ownership and runtime separation.
- Skill references tell coding agents how to implement a decision.
- `docs/evidence.md` explains why decisions exist; it does not create rules.
- Product repositories provide concrete profiles, names, and stricter local constraints.

A disagreement between human docs, agent guidance, and executable rules is a defect, not an
invitation to choose the convenient version.

## Documentation Standard

Human docs are concise and normative:

- one subject per document;
- tables for contracts and decision inputs;
- vertical Mermaid diagrams for flows;
- no release history, evaluation transcripts, or copy-ready tutorials;
- links to agent references for implementation procedure;
- explicit distinction between normative, enforced, review-only, and known-gap rules.

## Maintenance

Specs under `docs/plans/` and execution plans of `/cc-tuner:run` under `docs/task-plans/` are repository
records, not part of the installed contract.

The complete change procedure is in
[Adoption And Enforcement](./adoption-and-enforcement.md#architecture-change).

Run:

```bash
npm run validate
```

Then inspect the rendered Markdown and hosted CI. Local validation and hosted execution are separate
verdicts.
