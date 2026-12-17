# Logical Components — U3 Brain

| Component | Responsibility |
|---|---|
| `researchDesk` | Runs the search plan through the hub, builds the five sections, drops unsourced claims, stores the report |
| `searchPlan` | Deterministic query list per section, capped at 8 calls |
| `sourceGuard` | `stripInstructions` (untrusted text), URL allow-through, escaping helpers |
| `strategyMaker` | Reads a complete report, asks the hub for ≥ 2 alternatives, picks one, writes Strategy and CreativeBrief |
| `brainAsk` | Answers a question: reads reports, strategy, `MetricsPort`; calls the hub; runs grounding; writes the DecisionRecord |
| `grounding` | The pure `checkGrounding(answer, sources, metrics)` function |
| `decisionStore` | One-proposal constraint, expected-before-actual, state machine |
| `brainRepo` | Project-scoped reads/writes for the six entities |

Rules they share: every hub call carries an `operationRef`; every record carries `projectId`; `grounding` imports nothing but its arguments; only `researchDesk` and `strategyMaker` write reports and strategies.
