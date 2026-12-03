# Review an intended modifier parser change

1. Hydrate the canonical dataset from the checkout root with `npm run fetch:data`.
2. Run `py -3.12 backend/tools/parser_golden.py --check` before changing a parser rule.
3. Make the intended parser change and run the check again. Inspect each named modifier and its result diff.
4. Run `py -3.12 backend/tools/parser_golden.py --pin` to regenerate the baseline and both coverage reports.
5. Run the check again. From `backend/`, run `py -3.12 -m pytest tests/test_parser_golden.py -q`.
6. Put all three generated files in a companion private `tli-data` PR under `data/parser-golden/`. Link the code and data PRs.

On Windows, run pytest outside the Codex sandbox, following `AGENTS.md`.
If your task prohibits cloning, have the coordinator hydrate the dataset or download its canonical archive instead of running `fetch:data`.
After generating artifacts, preserve them before another data fetch, which replaces hydrated data.

Use `--season <season>` with either command to select a season other than the active season.
The commands also honor `TLI_DATA_DIR`. They do not change the active season.

The outputs are `<season>.jsonl`, `coverage-<season>.json`, and `coverage-<season>.md`.
They contain private dataset text. Never add them to the public TLIBuilder repository, paste their contents into a public PR, or move them into test fixtures.
Task workers leave the files in their ignored `data/parser-golden/` directory and report their paths for the companion data task.

Each JSONL record contains one distinct text and every source context that reads it.
Results retain parser contributions, stat keys, amounts, conditions, scope, flags, and support tier values.
Support probes cover attack and spell categories at each available tier with default and permissive condition inputs.
Source locations identify the catalog field, entity index, and variant.
Unknown season catalogs fail the command until their modifier fields are classified.
Names, glossary definitions, icon paths, flavor text, crosswalks, and numerical base-stat tables are excluded.

Coverage counts distinct text within each source. If any context is unsupported, that source's line counts as unsupported.
Multi-clause gear lines count as unsupported when any clause fails, even if the catalog maps part of the line.
Unsupported wordings replace numbers with `#` and sort by frequency, then wording.
The reports measure text resolution. A resolved key can be unused by the engine, so the golden also records `unconsumed_keys` using the existing coverage universe.
An inert result means the support mapper explicitly captures the line without a DPS effect.
Recognized behavioral lines count as resolved, since their effects can change DPS without a plain stat key.
Support probe errors are pinned with their exception type and message.
Trait text uses the generic text reader. Each trait result also records the existing trait coverage probe in `trait_coverage`; that field is separate metadata and does not change the line's text-resolution status or coverage counts. This report does not prove a modifier affects a particular build.

The backend corpus test skips when the private golden directory is absent.
If the directory exists but a season baseline or report is missing, the test fails.
When `CI` or `GITHUB_ACTIONS` is enabled, failures name the changed artifacts and redact private diff text.
Run the check locally to inspect the full modifier diffs.
Review baseline updates with the same care as parser changes. The first pin captures existing behavior, including incorrect results.
