# Training-dummy simulator design

Status: proposal for owner review, 2026-12-02. No implementation is included.

Last verified against: `e40cb48a7a5bc8bbd4caff1cd3e5386f2d2502d7`.

The simulator estimates the spread of damage-meter readings across repeated
fights. The default experiment is 200 seeded runs of 60 seconds against the
configured dummy. Each run schedules individual hits on the engine's 30 Hz
clock and rolls their damage range, Critical Strike, and Double Damage.

The averaged engine remains responsible for damage rules. It prepares a
simulation plan once, and a small simulator samples that plan. Recomputing the
whole build on each tick would be expensive under Pyodide and would duplicate
work that the engine already does.

## Evidence and limits

The following repository sources establish the starting point.

| Source | What the design uses |
|---|---|
| [Server clock](../backend/engine/tick.py) | `TICK_RATE`, smooth `cap_rate`, and explicit `period_ticks` breakpoints. The 30 actions per second cap belongs to each caster. |
| [Player offense](../backend/engine/offense.py) | `HitFormResult`, `OffenseResult`, `DamageRow`, hit ranges, crit probabilities, damage-tier probabilities, and post-target totals. |
| [Build computation](../backend/engine/compute.py) | Per-slot sources, conditions, minion ownership, delivery factors, and steady-state uptime adjustments. |
| [Minion offense](../backend/engine/minion_offense.py) | Per-ability ranges, timing, count, shotgun, and Multistrike data. |
| [Training Dummy verification](verification/training-dummy.md) | Compare DPS vs Target with Recount's **Average DPS in a span**, usually over at least 60 to 90 seconds. |
| [DoT verification](verification/dot-model.md) | Persistent damage, span-average measurements, and unresolved model residuals. The character-sheet tick discrepancy is not a universal correction. |
| [STDSUP-01 measurements](INGAME_VERIFICATION_BACKLOG.md#stdsup-01--standard-support-skills-chain-lightning-l16-no-geartalents) | A recorded hit-skill acceptance case, including evidence that short parses can vary. |

The local `data/verification/*.json` files were unavailable during this design.
These citations use checked-in generated reports and the recorded support sweep.
Implementation must hydrate canonical `tli-data` and retain its revision with
the acceptance fixture. Historical measurements describe their recorded season,
not a guarantee about the current game or current catalogs.

The existing engine defines marginal probabilities and expected damage. Those
values do not prove correlations between projectiles, damage types, or casts.
Version 1 therefore predicts spread under explicit sampling assumptions.
Agreement with engine mean DPS validates arithmetic, not the game's variance.

## Version 1 scope

Version 1 includes every delivery represented by the averaged engine, for both
player skills and minion or Spirit Magus rotations. This includes Tangle, Spell
Burst, Multistrike, channeled cycles, fractional projectile counts, and other
modeled delivery factors. Each mechanic needs an adapter that turns its engine
result into timed events and damage packets. A descriptor without enough timing
information is an engine export gap to close before that mechanic qualifies.
The scope does not permit returning a partial result while an included
contribution lacks an adapter.

All runs use a 60-second span by default and begin with the selected conditions
already active. The owner accepted this sustained-state comparison. It does not
simulate arriving from town.

The plan compiler reports whether each damage contribution is supported and
why. A result requires every contribution from the selected build to be
accounted for. Unsupported delivery blocks the result until its adapter is
complete. Version 1 does not offer partial totals.

Multiple casters, minions, and Spirit Magi need per-actor event streams. Their
counts, rotations, and damage uptime cannot be inferred from one aggregate DPS
multiplier. The plan compiler must reconcile all such streams to the matching
engine total before it reports a full result.

Represent each modeled persistent DoT as its own standing stream of
`post_target_dps / 30` damage per active tick. It has no hit, crit, or Double
Damage roll. This is an integration convention, not a measured pulse schedule.
Model ailments and True Damage with their engine-defined application and trigger
relationships. If the averaged result does not expose enough lifecycle data,
add an adapter before the build qualifies for a full version 1 result. Sampling
an unrelated flat DPS stream would invent variance.

## Engine-owned simulation plan

Add an optional plan export to the compute path. Ordinary stats requests keep
their current behavior and cost. The simulator consumes explicit descriptors,
not renderer breakdown labels or reverse calculations from total DPS.

Each plan contains a schema version, engine revision, data revision, season,
normalized build and target fingerprint, fixed conditions, coverage reasons,
and the engine's expected DPS for exactly the included damage. Each source has
a stable slot, owner, ability, and form identifier. `DamageRow.form_index` is
the existing join within an offense result, not a globally stable identifier.

The proposed per-source fields are as follows.

| Data | Available today | Export or change needed |
|---|---|---|
| Base event cadence | `OffenseResult.skills_per_second`, `HitFormResult.fires_per_sec`, timing fields, `tick.py` | Export cadence kind, rate or whole-tick period, phase, caster count, and parent event. Separate attempted uses from proc-weighted rates. |
| Per-type hit endpoints | `hit_min_by_type`, `hit_max_by_type` | Export final post-target endpoints before crit and damage-tier rolls, plus damage-roll policy. Preserve conversion dependencies where known. |
| Critical Strike | Effective `crit_chance`, `crit_multiplier`, `crit_luck_effect` | Use the effective chance once. Do not apply Lucky to that probability a second time. Export the scope of a shared crit roll. |
| Double Damage and higher tiers | `double_dmg_chance`, `triple_dmg_chance`, `quad_dmg_chance` | Export the engine's tier probabilities and precedence. Never roll an averaged `double_dmg_factor` as another bonus. |
| Lucky damage | Player `_luck_ratio` and type-local luck calculation, minion `_type_avg` | Export normal, Lucky, or Unlucky per type. Endpoints alone lose the information needed to reproduce the mean. |
| Forms and extra hits | `form_type`, `proc_chance`, `hits_per_fire`, `shotgun_falloff`, `shotgun_mult` | Export exclusive-form selection groups, additive triggers, integer packet counts, per-packet weights, and known roll-sharing groups. |
| Delivery and ownership | Offense delivery factors and compute's player, minion, and Magus composition | Export one factor exactly once as either event count, event rate, or damage weight. Identify missing timing explicitly. |
| Non-hit contributions | `DamageRow.kind` and final DPS | Export standing DoT streams or hit-linked True Damage rules. A row with no hit endpoints is not a random hit. |
| Buff state | Conditions and specialized skill or trait outputs | In v1 export fixed values and provenance. In v2 add duration, trigger, refresh, and stack rules. |

Today player hit endpoints already include enemy vulnerability in the ordinary
conversion path, but still need target mitigation. Minion endpoints exclude
both vulnerability and target mitigation. The plan exporter applies those
remaining factors in their owning modules and emits the same final convention
for both. It must not apply vulnerability twice. Special conversion branches
need their own reconciliation checks.

`DamageRow.dps_vs_target_final` is useful for reconciliation. It already includes
delivery and expected crit and damage-tier factors, so it is not a per-hit
damage input. Likewise, a proc-weighted `fires_per_sec` must not be combined
with another roll of that proc chance.

The proposed module responsibilities are as follows.

| Module | Proposed change |
|---|---|
| `backend/engine/offense.py` | Construct optional sampling descriptors alongside the same local damage and delivery calculations. Export luck and target-adjusted endpoints without changing averaged results. |
| `backend/engine/minion_offense.py` | Emit per-caster descriptors before count, uptime, and rotation aggregation. Preserve ability identifiers when combining forms. |
| `backend/engine/compute.py` | Assemble descriptors from slot-specific sources, attach conditions and ownership, and validate coverage. Preserve pre-uptime cadence where a later adapter needs it. |
| `backend/engine/skill_resolver.py`, `skill_effects/`, `hero_traits/`, `minion_effects/` | Add small timing or dependency adapters only where the existing result loses information. Keep mechanic formulas in their existing owner. |
| `backend/engine/tick.py` | Reuse clock helpers unchanged initially. Do not opt another mechanic into rounded breakpoints as part of simulation. |
| New `backend/engine/simulation.py` and plan models | Validate plans, schedule events, sample damage, read spans, and aggregate runs. No modifier parsing or stat pooling here. |
| `backend/server.py` | Add validated request and response models and a bounded simulation endpoint using the existing stats preparation path. Factor shared preparation rather than copy `engine_stats`. |
| `backend/models/conditions.py`, `data/conditions.json` | Reuse existing keys and bounds. Timing metadata is a separate v2 contract because condition definitions do not contain a complete lifecycle. |
| `src/renderer/src/api/client.ts` | Add typed simulation calls. The renderer displays engine-owned results. |
| `src/renderer/src/web/computeWorker.ts`, `pyodideCompute.ts` | Reuse real ASGI routing and add bounded batches, progress, and cancellation between requests. |
| Backend bundle export tools | Verify that the simulator and its models enter the web engine bundle. |

## Timeline and sampling

Time is an integer tick. The default run contains 1,800 tick intervals.
Damage events belong to ticks 0 through 1,799. Tick 1,800 is outside the run.
For the sustained v1 experiment, a smooth source starts with zero fractional
progress and accrues `rate / 30` during each interval. When progress reaches
one, the source emits and keeps the remainder. Its first event therefore
requires one action's progress. There is no extra free cast at time zero.

This scheduler preserves smooth rates. Rounding every action period upward
would introduce breakpoints that `cap_rate` deliberately avoids. Use a
whole-tick countdown only when the engine descriptor explicitly chooses it.
Apply the 30 per second cap to each caster before adding extra casters or
instant child events. Aggregate hit rate may exceed 30 per second.

The loop follows this order.

1. Prepare and validate the plan once. Fix all v1 conditions and source phases.
2. Derive each run's seed from the experiment seed and absolute run index.
3. For each tick, expire timed state, apply scheduled state changes, and accrue
   action progress. Version 1 has only fixed state.
4. Resolve due uses in stable source order. Select exclusive forms once per
   parent use, and roll additive forms according to their declared dependency.
5. Emit individual hit packets, including declared child hits. Sample a damage
   range for each type, then crit and damage tier according to roll groups.
6. Add post-target damage to the tick and source totals. Apply hit-triggered
   state changes after that hit. Child events use an explicit order and cannot
   recursively create an unbounded number of events in one tick.
7. Read the configured span and retain summaries. Repeat for the next run.

Same-tick ordering and expiration-before-hit are proposed conventions until
measurements establish a mechanic's actual ordering. Version 2 adapters must
state exceptions explicitly. Future projectile travel time requires an adapter,
not a delay guessed from the averaged result.

Use a versioned integer PRNG shared by CPython and Pyodide, with published
test vectors and an explicit conversion to uniform numbers in `[0, 1)`.
A proposed choice is PCG32 with fixed 64-bit state and stream parameters.
Specify the algorithm completely before implementation. Do not use Python's
process-randomized `hash()` to derive seeds.

Derive separate streams from the experiment seed, run index, stable source
identifier, and roll purpose. Crit, damage tiers, range rolls, and later state
procs then remain reproducible when batch size changes. Cache keys include the
PRNG and sampling-policy versions. No browser-side random damage calculation
is needed.

For ordinary range sampling, interpolate uniformly between the endpoints.
Lucky keeps the higher of two rolls, and Unlucky keeps the lower. These match
the expected-value conventions in offense. Use one Bernoulli trial at the
already-effective crit chance. For damage tiers, sample a categorical outcome
with probabilities `q4`, `(1-q4)*q3`, `(1-q4)*(1-q3)*q2`, and the remaining
probability for ordinary damage. This reproduces the current highest-tier
expected value rather than multiplying successful tiers together.

The default assumption is independent packet rolls and independent final-type
range rolls, with one crit and tier outcome shared across a packet's types.
The owner accepts showing the spread under this assumption when the result
labels it clearly. Known shared conversion rolls must override that assumption.
Other inferred correlations remain explicitly identified as assumptions. The
simulator must not label an inferred correlation as verified.

## Reading a run like the damage meter

Version 1 reads **Average DPS in a span** as damage inside a selected time
interval divided by that interval's duration. For the default full run, the
denominator is exactly 60 seconds, including time without a hit. It is never
the interval between first and last damage, the average of nonempty seconds,
or a sum of character-sheet tooltip values.

Each tick represents `[tick / 30, (tick + 1) / 30)`. A selected span is
`[start_tick, end_tick)`, and its duration is `(end_tick - start_tick) / 30`.
Standing streams contribute their damage over those same intervals.
The simulator stops all accounting at the selected end. Optional DoT tails
require a separate labeled observation window rather than silent extra damage.

The repository establishes span-average comparison, but does not fully document
Recount's idle reset, recording start, final-hit inclusion, or display rounding.
The initial UI therefore says **Simulated span DPS** and shows its boundaries.
Acceptance capture records the in-game selected span as well as its reading.
Any later meter start or stop policy belongs in the reader, not the damage loop.
Do not add a universal 31-tick divisor or a fitted correction for DoT residuals.

STDSUP-01's Chain Lightning L16 with Control Spell L16 remains an acceptance
candidate. The recorded meter value is 261 DPS and the historical engine value
is 258.9 DPS. The owner has left this acceptance choice open pending more
information. Do not treat the candidate or either proposed tolerance as an
approved gate.

Before choosing the acceptance check, provide the owner with the historical
fixture inputs and data revision, the measured span and sample duration, the
engine expectation for that exact fixture, and the simulation mean and spread
across the proposed 200 runs. Explain that Control Spell suppresses crit, so
this case cannot validate crit spread. Include at least one crit-enabled
candidate if the acceptance goal includes stochastic variance. Keep arithmetic
reconciliation against engine expectation as a separate engineering check.
Do not tune damage to match a meter reading.

## Runtime, batches, and caching

Propose `POST /api/engine/simulate` with an existing engine-stats input plus
`duration_ticks`, `run_count`, `seed`, `first_run_index`, span bounds, and output
resolution. Initially bound the experiment to 200 runs and 1,800 ticks. Return
the normalized plan fingerprint, coverage, expected DPS, per-run span DPS,
summary quantiles, and chart arrays. Reject nonfinite values, invalid spans,
and plans whose estimated event count exceeds a configured budget.

The same Python implementation runs behind local FastAPI and through the web
worker's existing ASGI dispatch. `computeWorker.ts` already routes arbitrary
method, path, and body requests through `server.app`. No second simulator in
TypeScript is needed.

Split an experiment into requests of at most 10 runs, reduced further if needed
to meet a 250 ms batch target. Use absolute run indices so chunking does not
change results. Keep each batch below the existing 90-second request timeout.
The renderer owns progress and discards stale responses after build edits.
Cancellation stops new batches and ignores an in-flight response. A synchronous
Python loop cannot receive a worker message halfway through that request.
Check cancellation between desktop batches too, and yield between requests so
stats calculations can proceed. Bound plan-cache lifetime and request ownership
so one desktop client cannot reuse another client's private build data.

For 200 runs of 60 seconds, the loop visits 360,000 tick intervals. One caster
at the cap produces at most 360,000 uses. Seven hit packets per use would mean
2.52 million packets before extra casters. With five damage types, ordinary
range, crit, and tier sampling can require about 17.6 million uniform draws.
Lucky damage adds more. This example is an upper workload estimate, not a
claim that every supported skill has that shape.

For planning, assume 1 to 5 microseconds per packet under CPython and 5 to 25
under Pyodide. The capped one-packet case would cost roughly 0.36 to 1.8 seconds
on desktop and 1.8 to 9 seconds on web, plus plan preparation and chart work.
The seven-packet example would cost roughly 2.5 to 12.6 seconds and 12.6 to
63 seconds respectively. These rates are unmeasured assumptions. Benchmark
the first implementation before selecting UI defaults or promising latency.
Use 100,000 packets per batch as an initial budget, then tune from measurements.

Measure plan preparation, simulation, serialization, and renderer chart time
separately on CPython and a midrange browser. If the default single-source
experiment exceeds 10 seconds on web, reduce the preview count and show the
estimated completion time for the full 200 runs. Do not run 200 full engine
computations, and never run compute once per tick.

Cache the immutable plan by normalized input, conditions, target, season, engine
revision, data revision, and plan version. Cache results additionally by seed,
absolute run range, duration, reader version, span, and output resolution.
Use a bounded in-memory LRU, initially eight plans and a 32 MiB result budget.
Eviction is safe because requests carry the full normalized input. Persistent
result caching can wait until usage justifies it. No build-code format change
is required.

Keep per-run totals and at most one replay's tick details. Two hundred runs
with 60 one-second bins need 12,000 numeric values, about 96 KB in packed
float64 storage before Python and JSON overhead. Retaining every packet would
cost much more. Aggregate a batch before returning it, and fetch a selected
run again with the same seed when the player asks for a replay.

## Version 2 conditions and uptimes

Reuse condition keys, types, and bounds from `backend/models/conditions.py`
and the canonical `conditions.json`. `compute._clamp_and_rederive`, derived
numeric sums, and condition maximums remain authoritative. The simulator owns
time and expiry, while the existing engine evaluates the damage for a state.

A temporal descriptor needs a condition key, source, trigger, effective duration,
stack increment and cap, refresh policy, cooldown, application order, and
evidence status. Existing condition definitions alone do not establish these
rules. `empower_resolver.py`, skill effects, and hero traits supply the values
they already calculate. Missing lifecycle rules remain unsupported.

Start v2 with verified deterministic durations and hit-triggered refreshes.
Expire stacks individually only when the source says they expire individually.
Other descriptors can refresh all stacks or replace a single expiry. Preserve
manual fixed conditions as pinned inputs and show that provenance in the table.
An auto-condition produced by the averaged engine is not evidence of 100%
simulated uptime.

Cache a full engine-derived plan for each reachable discrete state, rather than
changing damage formulas inside the simulator. Never apply a dynamic buff on
top of endpoints that already include its averaged effect. Plan preparation
must disable that averaging for the dynamic key and select the actual state.
Report keys that the existing fixed-point computation forces back to an
averaged value. Those keys need an explicit evaluation mode before simulation.

For chance-dependent states in v3, evaluate a small grid through the existing
engine and interpolate only continuous quantities. Include every known
threshold, cap, form change, and rate breakpoint as an exact grid boundary.
Boolean and enum states use exact plans. Test intermediate values against
direct compute and refine the grid to a proposed maximum 1% damage error.
Unsupported state interactions or too many grid dimensions require exact
memoized evaluation or a coverage restriction. Interpolating scalar DPS alone
cannot preserve hit timing, crit chance, and the damage distribution.

For a condition active over 900 of 1,800 ticks, uptime is 50%. Count ticks with
positive stacks for uptime, and report the time-weighted stack mean separately.
The denominator is the selected observation span, including gaps. Version 2
still begins from a declared sustained-state setup. Cold-start initialization
from town remains a separate v3 decision.

## Proposed UI

Place a **Training dummy** screen beside the existing calculation screens.
Use the current build and target, with controls for duration, runs, seed, and
**Run simulation**. Show fixed conditions and coverage before starting.
Build edits mark existing results stale. Simulation never edits build inputs.

The screen could use this layout.

```text
Training dummy       Level 85     60 seconds   200 runs   Seed 42
Fixed conditions     Coverage summary          [Run simulation]

Span DPS distribution
  histogram of the 200 final readings, engine expectation marker
  mean | median | 5th and 95th percentiles | uncertainty in the mean

DPS over time
  one-second bin mean with a 5th to 95th percentile band
  optional selected run, selectable observation span

Condition             Uptime      Mean stacks      Source
Pinned condition      100%        ...              Build input
Timed condition       ...         ...              Trigger and duration
```

The histogram describes run-to-run spread. The confidence interval describes
uncertainty in the estimated mean. Label them separately. The timeline band
contains pointwise bin quantiles, not a promise that one run stays inside the
band throughout the fight. Version 1 shows pinned inputs only. Version 2 adds
the uptime table and a selected-run condition timeline.

## Validation strategy

Implementation needs the following behavioral checks.

- Pin PRNG vectors and a small literal event trace. The same input and seed
  produce the same run totals on CPython and Pyodide within a declared numeric
  tolerance. Event order, roll decisions, and hit counts must match exactly.
- Compare one request, several batches, and a resumed batch using identical
  absolute run indices. Their summaries match. Cancellation and build edits
  cannot attach stale results to the new build.
- Verify clock boundaries with zero rate, a fractional smooth rate, the per-caster
  cap, two casters, explicit countdowns, and an event at the excluded end tick.
- Use fixed-damage, no-crit plans with literal total damage and meter readings.
  Include empty ticks and a non-default selected span.
- Check plan expectations analytically against `damage_rows` and
  `total_dps_vs_target`, accounting for every included source exactly once.
  Assert that existing averaged results remain unchanged by optional export.
- Exercise crit at zero and one, damage tiers including their precedence,
  Lucky and Unlucky ranges, mutually exclusive forms, shotgun packets, target
  factors, and unsupported delivery. Test player and minion endpoints separately.
- Check that the Monte Carlo mean approaches the engine expectation on fixed
  large seed sets. Use a bound that includes sampling uncertainty and the
  finite-window event-count error. Do not demand monotonic improvement from
  every increase in run count.
- For a stationary source, use `floor(rate * duration)` scheduled actions when
  calculating its finite-span expected damage. Its difference from the engine's
  continuous-rate DPS is less than one action's expected damage per duration.
  This boundary effect must not be disguised as RNG error.
- Evaluate the STDSUP-01 acceptance candidate after its exact inputs and run
  distribution are available. Add a crit-enabled measurement before treating
  the displayed spread as verified against the game.
- For v2, test literal application and expiry ticks, stack caps, refresh rules,
  derived conditions, and direct-compute agreement for every state transition.
- Benchmark the workload estimates on desktop and web. Run the app-harness
  journeys for request parity, progress, stale results, cancellation, and charts
  before claiming player-visible behavior works.

## Phases, settled decisions, and open acceptance

Sizes below are engineering estimates for one worker, including tests and
review. The sequential v1 estimate is about 7 to 13 weeks. Verification captures
and missing timing rules can extend it.

| Phase | Estimate | Completion condition |
|---|---|---|
| v1a, event contracts and delivery audit | 1 to 2 weeks | Inventory every averaged DPS contribution, define event descriptors, and identify missing timing or correlation data for player, minion, and Spirit Magus paths. |
| v1b, player delivery adapters | 2 to 4 weeks | Reconcile ordinary hits, Tangle, Spell Burst, Multistrike, channeled cycles, fractional projectiles, and other player delivery to engine totals. |
| v1c, minion and Spirit Magus adapters | 2 to 3 weeks | Reconcile actor counts, ability rotations, uptime, merged and unmerged Magi, and per-ability events to engine totals. |
| v1d, seeded loop and span reader | 1 to 2 weeks | Deterministic event simulation, range and crit rolls, damage tiers, 60-second span reading, desktop and Pyodide parity. |
| v1e, charts and release checks | 1 to 2 weeks | Histogram, mean and labelled spread, time chart, progress, cancellation, performance limits, and acceptance selected by the owner after reviewing the requested information. |
| v2, timed conditions | 1 to 3 weeks for the first verified family | Temporal descriptors, exact-state plans, uptime table, selected-run timeline. Estimate each additional lifecycle after its trigger and stack rules are audited. |
| v3, optional research | 2 to 3 days to scope, then estimate | Owner decides whether cold start, damage cap, and chance-dependent states justify the next implementation. |

The largest risk is loss of timing and correlation in averaged delivery. The
export must prove that a plan reconstructs each contribution before simulation
can claim full coverage. Requiring every delivery adapter in v1 makes the
adapter and audit work a substantial part of the schedule. Engine agreement
alone cannot validate spread. Pyodide cost grows with packets and random draws,
and state combinations can grow faster than the event loop. Bounded batches,
measured limits, and explicit coverage are required parts of v1.

The owner has settled the following design choices.

- V1 delivery coverage is decided. It includes player delivery, Tangle, Spell
  Burst, Multistrike, channeled cycles, fractional projectile counts, and
  minion and Spirit Magus rotations.
- The default comparison is a 60-second span with sustained initial conditions.
  Exact Recount start and stop rules remain measurement details for the reader.
- The owner accepts a spread labelled with the independent-roll assumption.
- The STDSUP-01 acceptance check remains open. The needed information is the
  historical inputs and data revision, sample span, exact engine expectation,
  and simulated distribution described above. The Control Spell case does not
  test crit spread. Include a crit-enabled candidate if spread validation is
  part of the chosen gate.
- Decide on v3 after v1 measurements. A damage cap needs sourced per-hit scope
  and ordering. Cold start needs an action policy, initial resources, and buff
  initialization. Neither can be supplied by interpolation alone.
