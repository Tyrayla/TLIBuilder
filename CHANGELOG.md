# Changelog

## [Unreleased]

## [0.6.15] - 2026-12-24

### Bug fixes
- **SS14 skills now use the correct cast times.** Skills and Spirit Magi no longer treat casts per second as seconds per cast.

## [0.6.14] - 2026-11-03

### UE_game.log import
- **Import an editable build from UE_game.log.** Builder imports gear, skills and supports, allocated talents, Hero Traits, Hero Memories, pact spirits, divinity slates, and Ethereal Prisms when the log and current data provide enough detail. Import warnings call out selections that need review.
- **Import Hero Memory affixes across the current catalog.** The SS14 crosswalk maps all 1,257 legacy memory IDs and accounts for every current base-stat and affix family. When a mapping has no exact tier, Builder infers it from the logged roll and leaves ambiguous rolls unmatched. Two fixed-affix families have no IDs in the available legacy crosswalk.
- **Combine log captures for the same character.** Builder fills gaps from partial captures without restoring stale data over a newer complete capture.
- **Import Nether King's Divinity variants and talents from logs.** Judgment, Contamination, and Banishment keep their distinct footprints, mod pools, and locally served icons. Builder matches logged talents against the available trees and warns when it cannot confirm a variant or placement.

### Improvements
- **Open talent trees without waiting through the loading spinner again.** Builder caches trees and loads them in the background when you open a build.
- **Search Config conditions.** Find conditions by name, group, or key, including conditions gated by their source.
- **Keep web builds available after a refresh.** Builder restores editing sessions and loads reference data as you need it, so shared builds open sooner.
- **Keep unsaved edits while imported gear finishes resolving.** Builder now completes affix lookups after the initial load without replacing your changes.

### Damage calculations
- **Avoid duplicate stats from core talents on gear.** Builder counts the talent once, keeps the item's other bonuses, and avoids repeating those bonuses when the same weapon fills both slots.

## [0.6.13] - 2026-10-19

### Season data
- **Craft affix pools are complete again for all 38 equipment bases.** Since the Season 14 import, the Craft screen showed only part of each base's prefix and suffix pools (for example, One-Handed Sword listed 36 prefixes and 21 suffixes instead of 133 and 127). Every base now lists its full pools.

### Bug fixes
- **SS14 skills now cast at their real speed.** The SS14 data stored 110 skills' cast speed upside down (Chain Lightning cast once every 1.54 s instead of 1.54 times a second). Cast times now match SS13's. Chain Lightning, Ice Lances and Chromatic Shot (0.65 s) deal about 2.4 times the DPS they showed, and skills that take longer than 1 s to cast, such as Earthshatter (1.8 s), are now correspondingly slower. Spirit Magus casts, including Erosion Magus's Withering Payback and World of Thorns, use the corrected times too.
- **Youga 3's effects panel no longer overlaps the hero memory rail.** The Hero Trait screen keeps the tree at its full height and scrolls the effects below it.

## [0.6.12] - 2026-10-16

### Season data
- **Season 14 data now includes imported craft affixes, glossary entries, hero-trait ranks and effects, talent variants and connections, and season-specific records.**

### Hero traits
- **Youga's The Ultimate One tree now reads rank effects from season data.** Its node positions and connections remain hand-authored.

### Bug fixes
- **Fixed Spell Burst calculation convergence, Max Active Divinity parsing, SS14 support-level scaling, and rank alignment for hero-trait root effects.**

## [0.6.11] - 2026-10-11

### Engine & DPS
- **Ring of Blades now calculates damage from its orbiting blades.** Projectile Speed, Blade Formation, Razor Edge, and supported damage bonuses affect the result. The model awaits in-game verification.
- **Fervor now scales the bonuses from Ghost Slaughter and Ralph's Footsteps.** Ghost Slaughter grants Skill Area, Attack Damage, and Ailment Damage per Fervor Rating. Ralph's Footsteps grants Movement Speed per Fervor Rating. Fervor Effect scales each bonus. Ailment DPS is not modeled, and the formulas await in-game verification.
- **Rock Magus now models its Base and Enhanced rotation.** The calculation includes Gold Rush uptime and shows separate damage for its four skills. The model awaits in-game verification.
- **Erosion Magus now calculates damage for its Base and Enhanced rotation.** Enhanced casts replace Base casts at your Enhanced chance and hit twice. Withering Payback's +20% additional Erosion damage, averaged over its buff uptime, is included, and its cast time is counted (waived with Harvest Time). Physical damage converts to Erosion, and all four skills, including World of Thorns, show separate per-cast damage. The model awaits in-game verification.
- **Thunder Magus's Lightning Surge Ultimate now has a per-cast damage breakdown.** It hits each target seven times and stays out of unmerged DPS; Iris's Merged Magi Rotation can use it. Bolt travel and chain targeting distances are estimates. The Ultimate damage awaits in-game verification.

### Hero traits
- **Iris's Vigilant Breeze trait now has a Merged Magi Rotation.** Pick which of your Spirit Magi Iris is merged with (the dropdown shows each Magus with its skill slot), then tick which skills it keeps casting: Base Skill, Ultimate and Empower. The Ultimate takes priority whenever it is ready, Base fills the remaining time, and Empower keeps its buff and cast time. Merged Magi now deal damage from those skills, with +16% additional damage per Breeze stack, plus Growth, Reconjuring and Happiest Reunion (which merges all your Magi). These controls only appear when the trait is selected. Everything in this model awaits in-game verification.

### Bug fixes
- **Minion Elemental Damage now affects Fire, Cold, and Lightning hits only.** Physical and Erosion hits no longer receive this bonus.
- **Mana Boil no longer triggers a false season warning.** The app compares its current data with the correction's reference text, so it warns only when Mana Boil's data changes.

## [0.6.10] - 2026-10-10

### Engine & DPS
- **Well Matched is now modeled.** It grants up to +40% additional Attack Damage and -15% additional damage taken from enemies. Builder applies the maximum values while an enemy is in proximity. Distance falloff is not modeled and remains unverified.

### Hero traits
- **Youga's third trait, The Ultimate One, can be selected.** The 11-node tree is browsable and allocatable with your Hero Memories, along with the 19 Alternate Spacetime skill effects as reference text. The trait does not change your DPS yet. Builder now defaults to the SS14 Pre-Season dataset, which is the SS13 data plus this trait, so your existing builds and calculations are unchanged.

### Bug fixes
- Fixed Impermanence lowering Thunder Spike DPS by applying minimum and maximum damage bonuses to the entire hit. These bonuses now change their respective damage endpoints and follow Physical damage through conversion. In-game verification of Impermanence remains open.
- Periodic Burst now averages its Attack and Cast Speed buff over its duration and interval and applies it to all skills when attached to a Mobility skill.
- Willpower now appears for Thunder Spike, and Periodic Burst appears for Spiral Strike in the support picker.
- Willpower no longer adds an extra unconditional damage multiplier on top of its stack bonus.

### Features
- Flame Slash's Config now lets you choose how many Steep Strike fire torrents hit the target. Auto uses each slot's full torrent count, and Shotgunning shows the selected hits. Inverted Blaze's returning hits default to and are capped by the torrents that hit.
- **Flame Slash now calculates Sweep Slash and Steep Strike damage**, including Area-scaled fire torrents, Immediate Threat's distance bonus, and Inverted Blaze's returning hits. Torrent Hits and Torrent Return Hits use numeric fields; each shows Auto only while an override is set, and clearing the field restores its automatic value. This model awaits in-game verification.

## [0.6.9] - 2026-10-03

### Engine & DPS
- **Affliction and True Flame are now modeled.** Set the enemy's Affliction on the Config tab (it defaults to the full 100 stacks; anything raising your maximum Affliction raises the cap). Each stack makes the enemy take 1% more damage over time, scaled by your Affliction effect. True Flame turns 65% of that bonus into extra Fire hit damage taken by an Ignited enemy, and Black Hole instantly applies 100 Affliction, then adds 100 per second while its damage over time is active. The skill calculations show an Affliction breakdown, including True Flame's share. Confirmed in-game.
- **The training dummy settings now apply everywhere.** Changing the dummy's level, armor, or resistances on the Config tab was ignored for some skills (any skill with a skill-specific modifier) and for Seething Silhouette's Seething Spirit, which kept using the default Lv 85 dummy. Damage against the target now uses your dummy settings in every case.
- **Custom mod lines each count as their own source.** Two lines with the same wording in the Custom Mods box (for example two "+50% additional attack damage" lines) used to add together; each line now multiplies separately, the same as two separate sources in-game. A custom line also multiplies separately from a gear affix with the same wording. To get the added-together result, type it as one combined line.

### Bug fixes
- **The desktop app recovers from a slow start.** On a slow or busy computer, a reference list could fail to load for the whole session ("restart to retry"), Full DPS could stay on "—" until you changed something, and a new build could miss its default hero trait. The app now retries failed loads and calculations on its own, shows "Error" (with the reason on hover) instead of a blank dash when a calculation can't finish, and gives a new build its default hero trait from any screen.
- **Folders show up before you have any saved builds.** A folder created while the build list was empty was saved but never shown.
- **Settings fits short windows.** The Settings window now fits the window at any UI scale and scrolls inside, so Close is always reachable. Escape closes it, and with the bug-report form open on top, Escape closes only the form.
- **The talent point total counts Inverse Image points.** The sidebar's total talent points now includes points spent in an Inverse Image prism's reflected cells, matching the tree's own counter.

## [0.6.8] - 2026-09-17

### Sharing & reporting
- **Share any Builder loadout with a permanent overview page.** Generate a shareable link from Import / Export, then open a responsive read-only overview in the browser. Shared pages include Discord and Twitter/X preview cards, and the desktop app now recognizes `tlibuilder://` links so a shared build can open directly in Builder.
- **Bug reports can include a build code.** Reports now carry a build code alongside the opted-in diagnostic snapshot, making a reported build reproducible without exposing a full saved-build library.

### Engine & DPS
- **Corrected Seething Spirit's source breakdown.** Its damage contributions now show the proper source rows and effective skill-level attribution.
- **Improved additional-damage attribution.** Skill-intrinsic additional damage is tracked as a real stat source, and the engine exports computed breakdown key lists instead of relying on frontend guesses. This improves source rows for affected skills and supports.
- **Fixed Berserking Blade source names and Steep Strike additional damage.**

### Web
- **Fixed production web data-CDN configuration.** The web build now targets the correct static-data CDN, with deploy verification checking that the CDN serves real content after a release.

## [0.6.7] - 2026-09-13

### Bug fixes
- **Fixed: Tower Sequence's "Adds Damage to Attacks/Spells per N Strength/Dexterity/Intelligence" weapon nodes resolved to a flat, non-scaling amount instead of scaling with the attribute.** A parser regex swallowed the "...to Attacks" portion of the text before the attribute-scaling logic ever saw it. The scaling now applies correctly and is credited only to the specific Attacks/Spells the text names — unlike Ralph's Burial/Magnus' Jealousy's similar-looking but unscoped mod, which owner-confirmed applies to both. Recorded as unverified pending in-game confirmation. **Known remaining gap:** Tower Sequence also has an "Adds Physical Damage to Attacks per 2260 Armor" variant that hits the same underlying truncation bug and is NOT fixed by this change — tracked separately, since Armor's total isn't available at the same point in the calculation the Strength/Dexterity/Intelligence totals are.
- **Fixed: Seething Silhouette's Seething Spirit summon didn't scale with +Main Skill Level bonuses (gear/support/talent).** The base skill level itself always scaled Spirit's damage correctly, in lockstep with the player — only a bonus stat that raises the level further was being dropped for Spirit specifically. Spirit now inherits the same effective-level treatment as the player's own hit.

### Support
- **Report a bug directly from the app.** The build sidebar and start screen now open a structured report form for calculation, data, and app-behavior issues. Reports include the selected category, expected and actual behavior, optional reproduction steps and Discord username, plus a deliberately bounded diagnostic/build snapshot only when you opt in. They are sent through the desktop IPC path to the private operator inbox, never exposed through a public read API.

## [0.6.6] - 2026-09-08

### Engine & DPS
- **Fixed: stacking several distinct damage-taken-reduction sources (gear, talents, Blessings, Warcry) could wrongly fail to compute at all.** The engine summed every reduction into one flat total; enough legitimate sources stacked together could cross -100% and imply nonsensical immunity, which the engine correctly refused to trust — but that meant the whole calculation just stopped, with no explanation. Distinct sources now multiply toward zero instead (confirmed in-game), the same pattern already used for Max Life/Mana/Energy Shield/Armor/Evasion. A single source alone still reaching -100% is unaffected — that's still flagged, since true single-source immunity isn't a thing this engine models.

### Bug fixes
- **A failed calculation no longer looks like a stuck or blank screen.** When a build genuinely can't be computed (see above, or any other engine error), the Calcs screen and damage-preview tooltips now show the real reason instead of silently going stale with no indication anything failed.
- **Hardened the web build's compute worker against crashes and hangs.** Requests to the in-browser engine now have bounded timeouts, recover cleanly if the worker crashes mid-request, and are serialized so two calculations can never race into the same worker at once — closing off a class of "permanently frozen tab" bug.

## [0.6.5] - 2026-09-07

### Hero Traits
- **Seething Silhouette (Rehan) is now modeled.** The base trait, the Artificial Moon revival, and all six advanced picks are implemented. Rage and Berserk are user-set conditions rather than simulated from combat. Seething Spirit — the trait's spirit summon — computes its own independent DPS (cloned from the player's own main-slot stats) and appears as its own row in the build sidebar, with a Player / Seething Spirit toggle on the stats screen. Ritual of Offering correctly zeroes the player's own DPS (Disarm) unless Rage Infusion is also picked. Recorded as unverified pending in-game confirmation.

### Engine & DPS
- **Attribute-scaling talents and 6 named legendary items now resolve to full coverage.** A new generic per-attribute condition (Strength/Dexterity/Intelligence) covers 8 core-talent lines plus most of Royal Cycle, Last Words of Chaos, Ralph's Journey, and Magnus' Scar; Troublemaker's per-100-Growth damage/Attack-Speed line extends the existing per-Growth fold family; attribute-scaled added elemental damage (Ralph's Burial, Magnus' Jealousy) and the "main stat no longer increases damage" companion line (which disables only the generic Main-Stat Damage Bonus, leaving an item's own per-attribute lines untouched) are both wired in. All recorded as unverified pending in-game confirmation. Along the way, two silent-drop parser bugs were fixed (a ranged-divisor text clause and bare "Mana" talent phrasing weren't resolving).
- **Effective skill/support level displays and their source breakdowns are corrected.** Above-max-level multipliers in Calcs are now attributed to their source, and the Skills screen shows the same effective level the damage math actually uses.
- **Local gear-defense breakdowns (Armour/Energy Shield/Evasion) are reworked.** Per-item local "% increased" affixes (chest, shield) were pooling globally with every other local-defense source instead of applying only to their own item's flat value; each item's local increase now applies to that item alone, with a per-item breakdown row showing the raw value, its own local multiplier, and every contributing source. Recorded as unverified pending in-game confirmation.

### Warcry
- **Warcry skills now have a dedicated Calcs panel and are fully modeled.** All six Warcries (Charging, Commanding, Fearless, Raging, Resurrection, Shockwave) show live Warcry Effect, Power, Cooldown, Duration, Charges, Uptime, and a per-contribution breakdown. Warcry Power auto-derives from target enemy count and any minimum-enemies modifiers (capped at 8, or 16 with Formless), with a manual override available in Config. Charging Warcry's Shadow Strike Tracking Distance is now modeled as its own 9.5m-base pool, separate from general Skill Area. Kragol's Roar's distinct-cast counter and Warcry-only cooldown/duration bonuses are wired in, and duplicate equipped copies of the same Warcry resolve to the most recently cast one.
- **Fixed: Berserking Blade's Sweep support "additional Skill Area" bonus wasn't applying.** It was being parsed and tracked but silently dropped from the skill's actual Skill Area total; it's now correctly folded in, alongside every other skill's `additional` Skill Area contributions (e.g. Shockwave Warcry's Combo Finisher stacking).

### Build management
- **Fixed: the Base/Special hero-memory slot no longer vanishes on save/reload.** A memory socketed into the revival-enabled Base slot was silently dropped by the save path (both the on-disk build file writer and the Save button's outgoing payload never carried the field) and came back empty the next time the build was opened. It now round-trips correctly.

### Under the hood
- Fixed a flaky CI run: floating-ui's `useFocus` is now guarded against the DOM-less Vitest environment.

## [0.6.4] - 2026-08-19

### Hero Memory
- **Hero memories now have a full inventory, creator, and preview card.** Memories work like slates: each loadout owns its own memory inventory, and a creator lets you build one with an in-game-style preview/tooltip card — rarity-tinted icon on a rarity-filled background, the name/level slot layout, the additive Trait Level line, Wax & Wane and revival display, and a damage-delta divider so you can see a memory's effect before you equip it. Memories (like slates) can be renamed with a custom display label that resolves in the notes system with rarity color. The fixed (non-Selena) hero-trait screen was rebuilt on an aligned grid so the base trait and its three memory slots sit on one row with each level's options split above and below. Clicking `+` on an empty slot opens the inventory to equip an existing memory of that type (and only jumps to Create when you own none), and equipped memories carry an Unequip button.
- **Socketed memories now drive your build's numbers (Phase B).** Three in-game-verified mechanics are wired into DPS: a memory's *trait level* is derived from its level (1, plus one at 30 and at 50, plus any fixed "+N to Hero Trait Level"), so an empty slot leaves that advanced trait inactive and a socketed one levels it; *Wax & Wane* multiplies a revived memory's base stat by 1.3 (shown as the boosted value with a blue "(+30%)" tag); and the *revival mod* is applied as a normal memory effect. The same level rules now apply uniformly to tree-styled traits (Selena) as to conventional ones — only the allocation differs.
- **Base-stat values now scale by memory level.** A memory's base stat is computed from its type, stat, rarity, and level via a season-stable scaling table, replacing the old coarse tier-ladder estimate; the creator auto-computes it from rarity and level, and imported memories are recomputed against this ground truth. The table is sourced from MinMaxedARPG and is recorded as needs-verification.
- **Base / Special slot for revived memories.** A revived memory whose revival mod is a base-slot enabler (e.g. Artificial Moon) opens a single Base slot that accepts one non-revived memory of the named type. Equipping it levels the base trait and applies the mod's stat penalty to the base stat and random-affix values (fixed affixes are untouched), with each penalized line showing its final value and a blue "(-N%)" tag in the tooltip. The slot stays hidden until an enabler is equipped.
- **Combo affixes now roll their two stats independently.** The Combo Starter/Finisher affix grants two different stats with different ranges on one line that roll separately in-game; the creator previously collapsed both to a single value. It now shows a tier picker and one input per range, and each roll is saved and scaled on its own. Single-range affixes are unchanged.

### Spirit Magus
- **All five Spirit Magus Origin effects are now data-driven and displayed.** Origin magnitudes (Fire crit rating, Ice Life + Energy Shield regen, Rock/Erosion damage-taken reduction with their -50% caps, and Thunder's formula) are read per-level from the season data instead of being hardcoded, and each magus gets its own Origin box beside the Spirit Magi (Minion) panel showing the Origin Effect, that magus's seal reservation (percent by default, flat total and pool share on hover), per-grant rows with base × factor popovers, and any Magnificent added-origin effects attributed to the support that granted them. Magi whose damage isn't modeled get an honest "damage not modeled" headline plus their abilities and Origin box rather than an empty partial panel. Origin values are recorded as unverified with their assumptions noted; the Wicked origin is deferred to the minion engine. This also adds Energy Shield regen (surfaced on the recovery panel).

### Terra
- **Terra is now modeled: a Terra Charge system, Frost Terra, and full Terra mod coverage.** Terra Charge is modeled as an owner-verified pool (1 base plus bonus stacks, each charge restoring on a 0.5s cadence); charges default to the maximum consumed and are user-overridable via a new "Terra charges consumed" condition. Each charge contributes an additive per-charge damage bonus — note the *multiplicative* per-charge claim from the community is deliberately **not** modeled pending verification (TERRA-01). Frost Terra is the first Terra skill wired end-to-end as a pure damage-over-time skill (recorded as unverified). A new "Terra" stat category collects every Terra modifier (increased/additional Terra skill damage, Terra damage enhancement, area, duration, and skill level), and the parser now recognizes every Terra mod line.

### Import / Compendium
- **Import a TLI Compendium build directly into the Builder.** A new "Import from Compendium" path converts a Compendium build JSON export into a Builder build in-app, using the crosswalk bridge tables for the active season. The Import/Export overlay and the main-menu import modal now share one panel with a "Builder Code | Compendium Build" toggle, tailored instructions, and hardened file intake (size cap, safe parse, shape check). It converts against the active season and errors clearly on a season mismatch; any items it can't map are skipped and listed in the build notes. On the web build the crosswalk tables are served from the data CDN, so import works there as well as on desktop.

### Engine & DPS
- **Multistrike no longer overcounts damage on long chains (bug-263).** The increasing-damage increment that multistrike adds per hit is now capped at the realized Max Multistrike Count, so builds that start with an Initial Multistrike Count (e.g. Wind Stalker's Cat's Punches) no longer let the ramp push later hits past the cap. This is a DPS-accuracy correction: affected builds will read lower and more correct, while builds without an initial count are unchanged. (Verification for multistrike is downgraded from confirmed to partial pending a live cap-split measurement.)
- **Unregistered skills now get a partial, damage-free display instead of nothing.** A skill the engine doesn't yet model runs through the full pipeline to populate its generic mechanics and stats but never states a damage number — browsable and informative, but honestly not DPS-modeled. Auto-derived conditions (channeling, Terra, chromatic) now derive from any equipped skill rather than only registered ones.
- **Granted element Tags now feed +<Tag> Skill Level.** When a support grants the supported skill an element Tag (Chromatic Shot's Condensed supports), a matching "+<Element> Skill Level" now applies to the skill's effective level, and the slot summary shows the same level the damage math uses. Damage-only pseudo-tags deliberately do not count.

### Build management
- **Editing screens keep their in-progress state as you navigate away and back.** Gear, Skills, Hero Traits, Pact Spirits, Slates, Config, Notes, and Import/Export now stay mounted (hidden) instead of being torn down when you switch screens, so a half-finished edit is still there when you return. The Talent Tree also reopens the last tree you were viewing. Calcs and the tree canvas still re-render on demand.
- **Combined affix lines that are really one roll now move as one control.** In the gear roll editors, same-stat number pairs on a single affix line — the player/minion mirror ("+X% Attack and Cast Speed / +X% Minion Attack and Cast Speed") and same-stat conditional splits — are a single in-game roll, so they're now driven by one input that writes both values in lockstep. Two genuinely distinct stats that merely share a range (e.g. Ignite damage vs. chance to Ignite) stay independent. Saved builds aren't rewritten.
- **Per-loadout hero-trait allocations and instant tree/slate refresh.** Tree-mode hero-trait allocations are now stored per loadout and swap with the loadout (older builds are migrated so nothing is lost), and switching loadouts now refreshes the viewed talent tree and slate board immediately instead of showing the previous loadout until you navigated away.
- **Empty slates now appear in the slate inventory.** Placed slates with no modifier chosen (empty base slates, Corner of Divinity, and the node-less Moth/Prairie legendary slates) were being skipped and never showed up in the inventory; every placed slate is now included.

### Mobile
- **Tap-to-remove toggle for the talent tree.** On phones there's no right-click, so removing a talent point meant a long-press — which also opened the node tooltip and felt awkward. A new mobile-only toolbar toggle flips a node tap between adding and removing points, so deallocating is now a single tap (with the same cascade behavior as a desktop right-click). Desktop is unchanged (left-click adds, right-click removes), and the toggle auto-resets if you widen back to desktop.

### Fixes
- **Fresh builds are no longer flagged as unsaved the moment you open them.** A new build lands on the Hero Trait screen, which auto-selects a default trait — that default was tripping the dirty tracker even though you'd touched nothing. Applying the default no longer counts as an edit.
- **Ethereal-prism "do not replace core talent" options now appear in the editor.** These advanced options were keyed by the wrong text internally and never matched any prism, so the "no core talent replacement" choices were hidden for every prism. They're now keyed by the prism's name and show up correctly.
- **Compendium imports no longer crash on unexpected data shapes.** A non-string gear base name, slate node type, or memory rarity/type in an imported file used to throw and abort the entire import; those values are now coerced safely and degrade gracefully. Gear items missing an affixes array are likewise tolerated in tooltips and note mentions.

### Project
- **Added a "Support the developer" Ko-fi link** in the main-menu footer and pinned to the bottom of the build sidebar, opening ko-fi.com/tlibuilder in your system browser (desktop) or a new tab (web).
- **Added a favicon and touch icon for tlibuilder.com** (web only; the desktop app icon is unchanged).

## [0.6.3] - 2026-08-06

### Mobile
- **The build sidebar becomes an overlay drawer on phones.** At 768px and below the persistent sidebar is replaced by a fixed drawer with a floating toggle, a dimmed backdrop, and auto-close on navigation, backdrop tap, or Escape; opening a build shows the drawer so its navigation is reachable. Settings and Loadout overlays were lifted out of the sidebar shell (a transformed ancestor had been dragging fixed modals along with the drawer), and every modal is now capped to the viewport width so nothing spills off-screen. Desktop is untouched — the responsive rules only apply at phone widths, and the Electron window never gets that small.
- **Every screen now stacks cleanly on a phone instead of squishing.** Config, Gear, Skills, Hero Traits, the tree screens, Slates, and Pact Spirits lay out at natural height as a long scroll rather than cramming their internal sections side-by-side; the talent and Dance of the Deep trees render full-size with touch pan, slate cells own their drag gesture so placing works by touch, and the pact-spirit picker gains a close button.

### Talent trees
- **The tree selector now shows each god's icon.** God/goddess selector cards and the slot-rail slots carry full-bleed tree art behind their text (with an accent-tinted scrim for legibility), and the static points display is now a real fill meter — purple as you allocate, amber once you pass the cap.
- **Shared, consistent screen headers.** The tree selector and tree viewer now use one `ScreenHeader` component, fixing headers that had drifted apart in padding and cards that visibly resized when moving between the two screens; a border seam at the sidebar/header corner and the tree card's Remove/Shift button widths were also corrected.
- **Selena's Dance of the Deep tree is back to its authored layout.** The trait had regressed to a generic flat node list during an earlier data recrawl; its real tree-allocation topology is restored (and the flat-schema fallback now warns loudly instead of silently degrading), with the Dance Step sub-variants — Crimson Dash, Agonizing Revival, Eternal Sleep — corrected in the glossary. As in 0.6.0, the trait is browsable but still not DPS-modeled.
- **SS13 post-launch data refresh.** A live re-crawl brings in the real Dance of the Deep tree data and icons (replacing a pre-release placeholder), pact-spirit and ethereal-prism icon/affix corrections, a Memory Revival rebalance, and Sweet Dream / corrosion-base content changes across 38 craft base types — the last of which had never had a working import path.

### Preview Mode
- **Preview Mode is now a display toggle inside the normal app, not a separate stripped-down shell.** Previously entering preview bypassed the persistent sidebar entirely; now the sidebar always renders (showing empty slots in preview, never touching your real build), the Preview button turns into an active Exit Preview control that returns you to wherever you entered from, and identity comes from a subtle diagonal watermark on the tree canvas. Allocating a node while previewing provably never reaches your saved build.

### Build management
- **Build cards and the sidebar now show character identity.** A build card reads e.g. "Lv 100 Selena — Dance of the Deep" (hero trait in gold) instead of a list of tree names, and the same identity line sits above Save / Save As — so imported builds, whose share codes carry no name, are finally identifiable at a glance. It degrades gracefully to level-only while the catalog is still loading or for an unknown trait.

### Loading & gear editor
- **Real loading states everywhere.** A shared spinner replaces the drifted placeholders that used to imply the wrong thing while data loaded — the tree selector's hardcoded card grid, Skills' false "no results", Gear's "0 items" header and inert rows, and the empty pact-spirit board — and every load path now has an explicit failure branch, so there are no stuck spinners and an empty result is never mistaken for a loading one. A new bottom-left load-progress pill fills as each catalog settles and then fades to "Loaded".
- **Gear editor actions and custom item names.** The gear editor now carries Rename, Duplicate, and Remove actions alongside Save/Cancel, and you can give an item a custom display name (up to 60 characters) that shows in equipment slots, Items in Build, and note mentions while the editor, preview, and tooltips keep the true name. The name survives save, duplicate, and the share-code round trip — carried additively through the frozen build code, so builds without a renamed item still encode byte-for-byte identically. The editor column is now a fixed viewport-derived width, so opening it no longer shifts the layout.

### Engine & DPS
- **The Crit Multiplier breakdown now attributes every source of Crit Damage.** It previously summed a stat key that doesn't exist, so it only ever showed the 150% base — your gear, tree, support, and base Crit Damage sources are now all itemized. Tyrant's Iron Fist's "Crit Damage per Mana consumed recently" is likewise now folded into the real Crit Damage pool with a labeled "Mana Consumed" source. Computed values are unchanged (byte-identical goldens); this is a reporting fix.
- **Crit Rating per Mana consumed gets the same treatment** — Tyrant's Iron Fist's Crit Rating bonus now shows a labeled Mana Consumed source in the Crit Rating breakdown instead of being folded in silently, again with no change to the resulting crit chance.
- **Per-Mana affixes now badge Consumed instead of Inactive.** Compensatory Life (spell-damage-per-mana) and mana-regen-per-mana-consumed affixes were contributing but showing an Inactive badge; they now correctly read Consumed. Badge-only — no DPS changes.

### Fixes
- **Fixed a crash that could wipe unsaved build progress.** A real user lost all in-memory work when rapid place/remove clicks on a legendary slate briefly desynced the slate's view of a slot, and — with no error boundary anywhere in the app — a single uncaught render error unmounted the whole interface. Fixed in two layers: every persisted-key lookup in the slate screen is now guarded, and a root error boundary catches anything that still slips through, offering recovery that generates a real build code (or raw JSON download) from the untouched in-memory build so your progress is never lost to a render crash.

### Security
- **Backend hardened against path traversal and DNS-rebinding** (from an owner-reviewed security scan). Season-tree file reads/writes and the untrusted slate slug are now normalized and traversal-guarded (CWE-22), and a Host-header check rejects non-loopback requests on the network path while leaving the in-process web build's worker dispatch exempt (CWE-352). Full backend suite green.

### Project
- **The app is unchanged for users, but the game dataset now lives outside the public repo.** `data/` is no longer tracked in the source tree; it's pulled from a private source at build time, and the CDN that serves the web build's data now enforces an origin allowlist. The application code stays MIT-licensed, while the game dataset carries its own separate terms (`DATA-LICENSE.md`).

### Under the hood
- Dead-code cleanup (Phases 1–5): removed the deprecated legacy compute chain, ~18 unused API endpoints and their client wrappers, the orphaned form-upload IPC chain (and the `python-multipart` dependency), and a batch of zero-caller Python symbols, the hand-curated `node_modifier_pool`, and the retired manual tree-editing surface. Live compute path untouched; goldens byte-identical.
- Added a GitHub Actions CI workflow (typecheck, vitest, pytest, plus a skip-count guard).
- Added a Playwright E2E harness covering both the web (dist + Pyodide) and Electron targets.
- Desktop packaging fixed to positive file globs and prod deps trimmed to `electron-updater`, cutting the packaged app from ~123MB to 3.9MB.
- Trimmed the web bundles (`backend-py.zip` 596→498KB, `engine-data.zip` 1.8→1.1MB) and switched the data zip to content-hashed immutable caching.
- Fixed a cross-drive relative-path crash in a test fixture index on Windows CI.

## [0.6.2] - 2026-07-24

### Theme & readability
- **App-wide theme overhaul.** The interface moves to a cool blue-grey ("Steel+") palette built on a single 8-step surface ramp, replacing the patchwork of hand-picked dark blues and purples that had accumulated across screens. The practical change: the page background is now the *darkest* surface and panels sit above it, so cards read as raised rather than as holes punched into the background.
- **Panels are actually panels now.** The stat boxes on Calcs and the category cards on Config previously had no background of their own — they were a faint hairline over the page, so nothing read as a container. They now carry a real fill with a distinct header strip, separated by contrast rather than by outlines, which removes the boxed-in grid look.
- **Text is white-led.** Body text moves to near-white with a single neutral grey scale beneath it, retiring the mix of lavender and blue-grey tints that made labels look muddy. Config's toggle labels in particular were rendering at a muted-label tint despite being the screen's main content.
- **Talent tree is legible.** Unallocated nodes were nearly invisible against the canvas (about 1.13:1 contrast — you were effectively reading the rings alone); nodes now sit at roughly 1.87:1 and read as filled chips. Connector lines, column labels, and locked-node text were retuned to match.
- **Tree selector columns carry their god's colour.** Each column's identity colour tinted only a 6px strip at the top, so a column scanned as a grey card with a stripe. The colour now runs through the whole card, with the selected tree brightest in its column and selection outlined in the column's own colour.
- Buttons share one shape across variants — Reset, Reselect and Add Prism were each hand-styled with their own palette and read as controls from three different applications.

### Skills
- **Focus and Spirit Magus skills are now correctly allowed in active slots** when your build enables it — Steel Vanguard's "Knowledgeable" core talent (resolved from all five grant paths: tree slot, slate, legendary bracket affix, belt blend, and ethereal prism) and Iris's Vigilant Breeze / Growing Breeze base traits. Previously both were flatly excluded from the catalog regardless of build state.
- **Turning off the enabling talent no longer strips your setup.** A skill parked in a slot it's no longer permitted in stays equipped and shows a per-slot error badge and banner, but contributes nothing — no damage, no stat contribution, no reservation. The same applies on import.
- Support levels are quicker to set, and level selectors sit consistently at the top of their panel.

### Import / Export
- **The importer now says plainly that Torchlight: Infinite's own in-game build codes aren't supported**, in both the hint and the failure message, and mentions that share links work — which the importer has always accepted but never advertised.
- **Importing with unsaved changes asks about your work only once the import is known to be viable.** Previously the "Save before importing?" prompt appeared before the pasted code had been validated at all, so an unusable code still made you decide about unsaved work for an import that was always going to fail.

### Verification Database
- New entries for **Ill Omen + Reap Purification** and **Torturer's Touch (Affliction + Reaping)** (research capture, unverified).
- New entries covering the slot rules above, including the **Iris slot-2 "no attacking or casting action" restriction**, which is deliberately *not* modeled — Dazzling Bloom, the common pick for that slot, contradicts the predicate the description implies. Recorded as an open verification item rather than guessed at.

### Fixes
- Fire damage-type text now clears WCAG AA contrast on the new surfaces.
- The hero-trait active checkmark badge is scaled to match the allocation badge.
- Line endings are normalised via `.gitattributes`, ending the CRLF churn on generated verification docs.

## [0.6.1] - 2026-07-16

### Talent trees
- **Passive tree visual-clarity pass**: node bodies now fill as an allocation meter, connectors light or dim based on whether their prerequisite is satisfied, and hovering previews what a click would do — the auto-allocate path in green, or a right-click cascade-deallocate in red, each showing point cost and DPS delta in the tooltip.
- **Talent-point counters** — per-tree allocated points now show on the slot rail, alongside a global total against the 115-point budget with a warn-only over-budget state (the 115 cap is an assumed in-game max, pending verification).
- **Hero trait tree enlarged** — bigger nodes and allocation badges, taller canvas.

### Engine & conditions
- **SS13 Afterlight engine fixes**: Chromatic Shot, and the Licorice Note / Unsullied Blade / High Court Chariot hero traits, now read their values from the season catalog instead of hardcoded SS12 numbers — several had silently drifted (all over-reporting DPS) since the SS13 rollover. Chromatic Shot's shots-on-target shotgun cap had also gone silently dead under SS13's new Physical-based version of the skill (measured ~49% DPS overstatement on an affected build). Spell Burst's SS13 trigger-wording change ("activating" → "consuming") is now recognized, restoring three mechanics (Squidnova grant, mana loss, Life/ES restore) that had silently stopped firing. Modeled the 4 new SS13 Condensed supports (Physical→element conversion).
- New **"Have Been Hit Recently"** condition toggle — "(haven't) been hit recently" gear/pact-spirit lines now resolve properly (Preserver of Eternity's Graceful Pace Movement Speed wired to stats; SS12 Injury Buffer and SS13 Deflection lines recognized).

### UI
- **Build-select screen toolbar regrouped** — create actions (Import Code / New Folder / New Build) are now a single cluster, Dev Tools is tucked into a corner, and Select is a checkbox toggle.

### Fixes
- **Fixed Dance of the Deep (Selena) builds losing their allocated trait-tree nodes on save/reload.**
- Fixed a crash opening the talent tree (hooks called after an early return).
- Fixed the Skill panel showing raw crawler-mangled text (most visibly Mana Boil's consume line — now correctly "Consumes 3% of Max Mana every second"); skill overrides now apply to the skill list/tooltips, not just DPS computation.

## [0.6.0] - 2026-07-15

### New Season: SS13 "Afterlight"
- **SS13 "Afterlight" is live** — full new-season data: new and rebalanced skills, legendary gear, pact spirits, talent trees, and hero traits, plus the new **Nether King** god talent tree and its Divinity slate data.
- **Nether King's Divinity slate is fully craftable** — all 92 talent nodes are selectable and appear correctly in the slate picker (fixed a same-day issue where a name-collision bug had silently collapsed 88 of the 92 nodes down to a handful of duplicates).
- **Glossary expanded** for the new SS13 mechanics, including newly-added Dance of the Deep terms sourced directly from the game database.

### Hero traits
- **Selena — Dance of the Deep**, Selena's SS13 hero trait, is now browsable and selectable: its node tree, Dance Step and its Crimson Dash / Agonizing Revival / Eternal Sleep variants, Activation Medium: Terra, Crimson Tide/Shade, and more are documented in the in-app glossary. **Its DPS is not yet modeled** — too many interlocking unknown mechanics (Crimson Tide, Dance Step/Eternal Sleep, Crimson Shade summons, Ominous Curse, Terra Charge, Catalyst: Ground) to model accurately yet. Selecting it has no effect on computed stats; tracked in `data/verification/dance-of-the-deep.json` (status: unverified).

### New skill mechanics
- **Shadow Strike** — the engine now models Thunder Spike's Shadow-summoning mechanic: N Shadows repeat the player's own attack against a target, with each Shadow beyond the first dealing reduced damage (the game's Shotgun Effect falloff, confirmed flat rather than compounding via in-game testing); the player's own hit is unaffected. Shadow sources are wired from Haunt, Frantic Shadow, Despised Shadow (its 33%-chance-for-extra-Shadows roll, correctly gated to manual use only — it doesn't proc off Rhythm/Instruction-triggered casts), and a Ronin talent node.
- **Thunder Spike** is now a fully modeled skill: 205%→277% Weapon Attack Damage, a full Physical→Lightning conversion, and an inherent Numbed application on hit with an in-game-measured uptime formula. Both Shadow Strike and Thunder Spike were validated against in-game Recount testing and moved from unverified to partially confirmed in the Verification Database — see `data/verification/shadow-strike.json` and `data/verification/thunder-spike.json` for the full write-up, including a couple of remaining unmodeled edge cases (Numb Magnificent's shadow-hit-count proc chance, Everburn Thunderfire on Thunder Spike specifically).
- **Damage over Time (skill-DoTs)** — the engine now models the ongoing tick damage of skills that deal Damage over Time directly, rather than only a skill's Hit component. First two skills: **Mind Control** (Erosion) and **Path of Flames** (Fire). Validated against the training dummy to within ~±10%; treat DoT DPS numbers as an estimate for now. Type-matched "X Damage" sources and "Elemental Damage" now correctly scale a matching skill-DoT, and above-max-skill-level scaling applies to DoT the same way it applies to Hit damage.
- **Split Shot** — new skill with four supports, including Collaboration and Rapid Advance's channeled-transform behavior.
- **Spell Burst** completed end-to-end: Squidnova's buff, skill area, sustain, and kismet interactions are wired; **Lucky/Unlucky** critical strikes are modeled (Perched River kismet), with your true (uncapped) crit chance surfaced in Calcs.
- **Tangles**: per-Tangle modifier scaling and Magister's generate-Tangle nodes are now wired.
- New activation-medium roll system built around **Wind Rhythm**, plus the **Demolisher** and **Groundshaker** skills.

### Minions
- **Minion DPS is now modeled** — a dedicated minion engine (Spirit Magus, Thunder Magus, and more) covers minion Multistrike, Empower, per-skill scaling, and supports attached to a minion, mirroring the player damage model.
- **Known limitation:** SS13 minion base values are a stopgap carried over from SS12 pending fresh in-game measurement of the new season's numbers — treat minion DPS as provisional until re-measured.

### Sustain: Mana/Life consumption and recovery
- New **Restoration** engine — Regain, Regen, and effective-HP (EHP) now feed a dedicated recovery/sustain display, alongside a steady-state Life%/Mana solve ("Stable Life").
- Per-skill mana/life cost is now modeled and folded into sustain, including intrinsic cost conversions (e.g. Bull's Rage's mana-to-life conversion) and Compensatory Life.
- **Elixir system** — scent-bottle buffs scaled by Elixir Effect, including Licorice Note (Sage hero trait) ingredients and cross-apply.

### Gear, hero memory, and talents
- **Editable roll values** — click a number in the gear or hero-memory editor to set an exact roll instead of only dragging a slider.
- Hero memory gets **searchable affix dropdowns** and per-slot-type affix lockouts, with combo-mod tiers grouped under one modifier.
- **Fate/Kismet roll values** are now settable exactly, with roll ranges shown in the UI instead of just the midpoint.
- **Path allocation** — clicking a distant talent node now fills in the prerequisite chain to reach it, instead of requiring each node in between to be clicked individually.
- **Gear corruption edits are staged** instead of applying live, so you can back out before committing.
- Fixed: a "+X% Max Life and Max Energy Shield" gear affix that fed only Energy Shield; negative-range affix parsing that failed to show a slider; a missing base-item implicit when a legendary omits it; a Max Life + Energy Shield combo that dropped the Life half; Additional Life/Mana/Energy Shield/Armor/Evasion now correctly multiply per source instead of summing.

### Build management
- **Build folders** — the build select screen now supports folders: create, rename, nest arbitrarily deep, and delete (deleting a folder moves its contents up to the parent). Navigate via folder cards plus a breadcrumb.
- **Drag-and-drop**: drag builds into folders, onto breadcrumb segments to move them up a level, or between cards to reorder; folders drag the same way. Manually reordering a folder keeps your custom order; otherwise builds sort by most recently saved, newest at top (build files now carry created/updated timestamps, falling back to file time for older builds).
- **Bulk delete** replaces the per-card Delete button: hit **Select**, check builds, then **Delete (n)** with one confirmation — plus a **Move to…** bulk action.
- Folder layout is stored locally in a `folders.json` next to your builds; share codes are unaffected. New `GET`/`PUT /api/builds/folders` backend endpoints persist it.

### Verification & reference
- New **Verification Knowledge Base** — searchable in-app (Verification Database, main menu) and in `docs/verification/`, tracking confirmed in-game behavior and modeled-but-untested coverage for every mechanic, cross-linked to the in-app glossary.
- **DPS-coverage badges** (Full / Partial / None) now appear across skill, support, and gear catalogs, so what's fully modeled is clear at a glance.
- Reference browser: 3-mode tabs, click-through glossary/Help DB terms with navigation history and colored links.

### Fixes
- **Extended Duration support is selectable again** — a long-standing bug gated it off every skill.
- **Rhythm activation medium's movement-damage rate is now tier-correct**: the per-meter bonus was hardcoded to a flat 3% at every tier; it's now sourced per-level from the crawled data (3% / 3% / 2% / 2% for levels 0–3), correcting a prior overstatement at tiers 2–3.
- **"Cannot inflict Numbed"** no longer overrides a manual Numbed toggle — it now only suppresses the engine's automatic application, matching how Frostbite already behaves. (Only affects builds with both a manual Numbed toggle and a "cannot inflict Numbed" source active.)
- Importing a malformed or too-new build code now shows a clear error message instead of failing silently or crashing.
- Ailment-damage additional and crit-strike supports no longer inflate hits they shouldn't apply to; per-N-consumed gear lines no longer inflate stats; fixed gear implicit double-counting and weapon+shield attack-speed averaging; channeled Split Shot now fires at the correct smooth attack rate.

### Security
- **Renderer hardened against XSS**: all HTML rendering (including update-notes display) now runs through a shared sanitizer with an allowlist, closing a path where a malicious changelog/release-notes entry could have run arbitrary code; external links now open with `rel="noopener noreferrer"`; added clickjacking protection headers to the web deploy.

### Known limitations
- **Selena's Dance of the Deep and the new Terra skills** are selectable but not yet DPS-modeled — SS13 in-game data for these mechanics is still being gathered.
- **SS13 minion base values** are an SS12 stopgap pending re-measurement against the new season.

---

## [0.5.5] - 2026-06-26

### New skill
- **Chromatic Shot** with its canvas supports **Lightchaser** (Magnificent) and **Splendor** (Noble) — compulsory damage-type conversion (a random element each cast, modeled as the expected average across Fire/Cold/Lightning), shotgunning projectiles with a per-element damage breakdown. Validated to within ~0.5% of in-game.

### Cast-speed breakpoints
- **Tangles** now follow the game's whole-tick **cast-speed breakpoints** (30 ticks/sec): the Tangle panel shows ticks-per-cast and tells you exactly how much **Increased or Additional** cast speed reaches the next breakpoint.
- **Spell Burst** breakpoint helper now shows both the Increased and Additional speed needed (charge speed, or cast speed with Play Safe), combining the labels when both reach the same breakpoint.

### Config
- **Auto-inflicted conditions** your build guarantees (e.g. Splendor inflicting Numbed/Frostbite/Ignite, and the derived Frostbite Rating) now appear in Config automatically, tagged with their source. A new Settings toggle locks them or leaves them editable.
- Cleaner numeric inputs — no more clunky "/ max"; the cap shows on hover. "Shots on Target" is now **Projectile Hits** and tracks your projectile count.

### Performance
- **Much snappier** stat updates: disabling an aura, or opening a skill/support catalog, no longer lags — the headline DPS updates immediately and the catalog's per-item comparisons are batched into one request. Season data is now cached, making bulk computes ~3.6× faster. (Big win on the web version too.)

### Fixes
- Running the dev and installed app at the same time no longer cross-wires their saved builds (separate backend ports).
- Importing a current build no longer shows a bogus "older version" warning.
- **Erosion is no longer treated as Elemental** for "on Elemental hit" effects — Elemental is Fire/Cold/Lightning only.

## [0.5.4] - 2026-06-26

### Hero traits
- **Fixed missing nodes** — several hero-trait nodes weren't showing up at all (e.g. Wind Stalker's Cat's Punches, Incarnation of the Gods' Incarnation, Frostbitten Heart's Glacial Night, Zealot of War's Ceasefire/Extreme Heat/Eternal Flames, Creative Genius's Auto-Ingenuity Program & Multi-Coupling Equation, and more). All recovered.
- **Cleaner node layout** — levels now line up consistently (a single-option level no longer floats higher than the others), guaranteed/always-granted nodes are shown on top, and per-rank nodes show only the **selected rank** in their tooltip instead of every rank at once.
- **Creative Genius** now displays its real structure: a guaranteed node plus separate pick groups per level, shown as combined "pick one" bubbles that fan out to the options when clicked (with the chosen option's tooltip on hover).
- **Community trait names** — the hero-trait dropdown now shows each trait's community shorthand (e.g. "Thea 1", "Bing 2") and is **sorted by release order**.
- **Cat's Punches** (Wind Stalker) is now calculated — its Initial Multistrike Count scaling and additional damage are modeled.

## [0.5.3] - 2026-06-26

### New damage mechanics
- **Spell Burst** — eligible Spells charge up and auto-recast in a burst, modeled on the game's 30-per-second server tick, with manual vs. auto-trigger handling and per-support burst-damage bonuses.
- **Tangles** — the Spell Tangle skill type: your spell is cast by attached tangles, with Tangle Damage, Tangle Damage Enhancement, attached count, and Dormant Entanglement.
- **Curses** — curse application from skills and gear, per-type damage-taken amplification scaled by Curse Effect, a curse limit with an over-limit resolver, and per-curse breakdowns.
- **Empower skills** — Euphoria buffs from slotted Empower skills scaled by Empower Skill Effect, including Well-Fought Battle and Mass Effect.
- **Channeled skills** — a channeled-DPS framework (stack ramp and refresh) plus two new modeled skills, **Icebound Beam** and **Howling Gale**, and their canvas supports.
- **Multistrike** — full attack-speed and chain model.

### Hero traits
- **Erika** — Lightning Shadow (Numbed).
- **Rosa** — High Court Chariot (No Guard, Block Ratio, Holy Domain).

### Build management
- **Web version** — TLI Builder now runs in the browser at **tlibuilder.com**; your builds save locally in the browser.

### Config screen (was Conditionals + Calcs)
- Renamed **Stats → Calcs** and **Conditionals → Config**, with the old Calcs page folded in.
- Conditions now **auto-hide** unless your build actually uses them — toggle **Show all** to see every option.
- **Editable enemy / target stats** per loadout: pick a level dummy or customize armor and per-type resistances.
- A free-form **Custom Modifiers** editor — type one modifier per line, each line color-coded by whether it's recognized, with a hover tooltip.

### Calcs / Player Stats
- New boxes for **Numbed**, ailments, and crowd control; a **channeled** panel; and per-skill **Skill Effects** (projectile speed, penetration, jumps, and base mana cost).
- **Enemy Multiplier** and effective-resistance display, plus an enemy-type lever for enemy-count weighting.

### Quality of life
- **Global UI scale** slider and a **draggable sidebar** width.
- **Roll-tier badges** (T1/T2/…) on gear and hero-memory tooltips.
- **Share Feedback** button (Discord) on the main menu.
- Slate inventory: add-to-inventory and right-click remove/delete.

### Experimental (new — still being verified; please report any issues)
- **Loadouts** — multiple full-build variants inside one build, each able to inherit from a shared base, swappable from a sidebar dropdown.
- **Notes inline links** — type `@` in build notes to link an item, talent node, skill, hero trait, pact spirit, memory, or condition; shown as a colored chip with its tooltip on hover.
- **Pact Fates, Kismets, Dual Kismets, and Undetermined Fates** — install onto spirit nodes to replace their effects, with global limits and expansion slots.
- **Ethereal Prisms (24)** and the **Inverse Image** prism — craftable passive-tree items, including reflected-copy damage.
- **Hero traits:** Erika **Wind Stalker**, Rosa **Unsullied Blade** (spell-to-attack, Mercury Baptism), and Selena **Sing with the Tide** (Tide effects, Bard).

### Fixes
- Skill and support tooltips no longer wrongly mark modeled mechanics as "not implemented."
- Fixed craft base types failing to load.
- Removed the deprecated Debug Stats page.

---

## [0.5.2] - 2026-06-16

### Mana / Life sealing & reservation
- Auras, Focus, and Spirit Magus skills now **seal Mana / Life** when active. Full reservation math: base seal × support Mana Multipliers ÷ ((1 + Σ increased) × (1 + Σ additional)) Sealed Mana Compensation — with increased and additional tracked as separate multiplicative pools.
- **Seal Conversion** routes a seal onto Life (off Max Life) with its compensation penalty; **Off the Beaten Track** (95% support multiplier + support levels); **Ward** (Energy Shield from sealed pools); **Lunar Eclipse** (imparted seal + damage per Mana sealed).
- Player Stats shows **Sealed / Unsealed (Available) Life and Mana** with insufficient-pool warnings and clickable per-skill reservation breakdowns. Sealed + Unsealed always sum to Max and round against the player to match in-game; Energy Shield is truncated to match.
- Socketing rules: a base aura/support and its **Precise** variant are now mutually exclusive, and the same support can't be socketed twice on one skill.

### Auras & Focus as build buffs
- Equipped, enabled **Aura and Focus** skills now grant their buffs to the build, scaled by Aura Effect, flowing into the same stat pools offense and defense read. Per-aura buff breakdowns surface any not-yet-modeled lines.

### Updates & Settings
- **One-click silent updates** — no installer wizard, folder picker, or UAC prompt. After Download, "Restart & Install" relaunches straight onto the new version (a dirty build still prompts to save first).
- New **Settings overlay** (gear button in the sidebar and the build list) with a **Stable / Nightly** release-channel toggle, so you can opt into frequent nightly patches.
- Deleting a build now asks for confirmation first.

### Skills & supports
- Full **skill-data reimport** from the recrawl: deduplicated lines, detailed level-aware descriptions, and seal amounts.
- Rebuilt skill/support tooltips with structured, level-aware lines; a support **sort dropdown**; passive-skill DPS-delta sorting and a catalog **refresh button**.
- Supports and offense are computed **per skill slot** (no cross-slot contamination), with a Full-DPS sidebar and per-skill contribution toggles.
- Fixed Attack Focus phantom damage and mapped additional support lines.

### Talent tree, slates & stats
- **Bundled game icons** for talents, hero traits, pact spirits, and core talents; cross-tree **node search** on the overview.
- **Slate Board** rework: saved-slate inventory, floating tooltips, live editing, unified divinity-slate art, and affix tiers.
- **Stats screen v2**: three-column category layout, real source names, per-weapon sources, and crit shown as a tooltip.
- Character level is now driven by the level condition (default 90).

### Quality of life
- Custom title bar with logo and a dark window frame.
- Clearing a conditional's value resets it to its default; brighter, roomier talent tree.

---

## [0.5.1] - 2026-06-13

### Fixed
- Updating the app now refreshes the bundled game data. Previously an update kept the data copied at first install, so after updating the calculator could fail — skills showed no damage and every stat appeared inactive. Your saved builds are preserved.

---

## [0.5.0] - 2026-06-13

### Damage calculation
- Per-skill damage engine for **Berserking Blade, Focused Slash, Moon Strike, and Chain Lightning**, plus their **Magnificent/Noble (canvas) supports**. In-app badges mark every modifier as Consumed (working), Inactive (modeled, not for your skill), Unconsumed (not wired), or NYI, so anything not yet modeled is obvious at a glance.
- Verified against in-game dummy testing (2-minute Recount average), generally within ~3%; the remaining gap is mostly buff/debuff uptime, crit variance, and wide roll ranges.
- Mechanics modeled: Steep Strike / Sweep Slash, crit and crit damage, double/triple/quadruple damage, shotgun (Chain Lightning: Merge / Web), Chain Lightning: Augmentation, Lucky, Willpower, Fervor, main-stat damage bonus, and blessings (Focus/Agility/Tenacity).
- Damage-type conversion (e.g. Lightning to Cold); Elemental split into Fire/Cold/Lightning.
- Enemy mitigation: armor plus elemental/erosion resistance and all penetration types (can go negative to amplify), plus enemy debuffs (Numbed, Frail, Infiltration, Paralysis) shown in a target enemy-stats panel.
- Dual-wielding base effects.

### Skills and supports
- Enable/disable toggles on every active/passive skill and each individual support, saved with the build.
- Each support is calculated local to its skill slot, so separate setups don't cross-contaminate.
- Support Rank (1-5) and Tier controls, roll sliders, and explicit per-line rolls.

### Core talents and belt blends
- Core talents modeled and applied, shown on every tree with badges and a preview.
- Belt blend (Blending Ritual) selection via a searchable picker.

### Gear and crafting
- Gear modifiers are fully resolved and surfaced (nothing silently dropped), with engine badges shown in the affix and belt-blend pickers and the item preview before you add the item.
- Damage-delta previews on gear, multi-slot swaps, list reordering, and a live customization preview.
- Craft no-affix white items; suffix affix tiers; per-item Energy Shield / Armor / Evasion scaling.

### Stats, badges, and quality of life
- New interactive Player Stats screen with clickable source breakdowns.
- Derived stats (total Life, Energy Shield, Mana, and more) and a dedicated Energy Shield panel.
- Modifier badges app-wide with a clear four-state taxonomy (Consumed / Inactive / Unconsumed / NYI).
- DPS Delta previews on mods, nodes, and gear.
- Conditionals manager (low life, enemy debuffs, life %, proximity, and more), settable and auto-derived, with a tidier layout.
- Custom Mods panel; pact-spirit per-node and spirit-total DPS on hover; shared tooltips and broad UI revamps.

---

## [0.4.0] - 2026-05-28

### New Features
- **Calcs screen** — new Calcs tab in the sidebar with a full damage breakdown for the active skill in slot 1.
  - Per-hit-form display: effectiveness %, proc chance, average hit pre- and post-crit, DPS contribution per form.
  - Blended **Total DPS** and **vs Target Dummy** DPS (applies target dummy's baseline mitigation: 50% physical armor; 30% armor + 30% elemental/erosion resistance for non-physical damage).
  - Crit Chance, Crit Multiplier, Steep Strike Chance, and Attacks per Second displayed below the form breakdown.
  - NYI badge list shows which modifiers are not yet wired so numbers are always clearly partial rather than silently wrong.
  - Unsupported skills show a clear "not yet supported" state with no zeroed numbers.
- **Offense engine** — explicit per-skill damage pipeline. Only skills registered in the engine produce calculations; all others show NYI rather than a partial or guessed result.
  - **Berserking Blade** fully supported: Sweep Slash and Steep Strike as mutually exclusive hit forms; skill's intrinsic +20% Steep Strike chance passive parsed from skill data.
  - Above-max-level effectiveness scaling: ×1.10 per level for levels max+1 to max+10, ×1.08 per level beyond that (compound).
  - Tag-filtered increased damage pool: all `*_dmg_inc` stats from the talent tree whose tags intersect the skill's tag set are summed into a single additive multiplier. Generic (untagged) stats always apply.
  - Crit formula: final CSR ÷ 10000 = crit chance (100 CSR = 1%).
- **Legendary gear corruption** — Corruption dropdown (None / Desecration / Mutation) on legendary items that have a corroded variant.
  - **Desecration** — toggle up to 2 explicit modifiers to their corroded tier; affected rows highlight in purple and stats update immediately.
  - **Mutation** — select one slot-specific mutation implicit from the craft base pool; appears in purple above regular implicits and contributes to stats.
- **Legendary random affix pools** — placeholder "Random X" explicits now show an enabled dropdown listing all valid options. Selecting eagerly swaps the affix; range sliders appear for numeric affixes. Selection persists across save/load.
- **Craft item corruption** — Corruption dropdown (None / Desecration / Mutation) on crafted items.
  - **Desecration** — per-slot toggle (max 2) upgrades to T0+; T0+ is excluded from the dropdown unless the slot is already corroded.
  - **Mutation** — replaces both base slots from the corrosion pool with range sliders for numeric modifiers.
- **Dev data inspector** — browser tool at `/api/dev/inspect/` for exploring season JSON files: field discovery, variant exploration, filtered queries, syntax-highlighted output.

### Improvements
- **Weapon implicit stat parsing** — crafted weapon base types (Physical Damage, Attack Speed, Critical Strike Rating) now resolve to engine stat keys and feed the damage calculation correctly.
- **Dev-mode API gating** — `/api/dev/*` routes return 404 in packaged builds.
- **Legendary corrosion toggle redesigned** — inline 7×7 px square to the left of modifier text; active = solid purple, inactive = dim border.

### Bug Fixes
- Fixed tag-filtered increased damage from talent nodes not applying to skill damage — `inc_total` was a hardcoded 0.0 placeholder; now reads all matching `*_dmg_inc` stats from the talent tree filtered by skill tags.
- Fixed Berserking Blade showing 0% Steep Strike chance — the skill's intrinsic `+20% Steep Strike` passive was not being parsed from skill data.
- Fixed crafted weapon implicits (Physical Damage, Attack Speed, CSR) not contributing to engine stats — `affix_kind: 'implicit'` affixes have no resolved stat keys and were silently skipped by the payload builder.
- Fixed skills cache always empty — `_get_skills_data()` was reading the wrong root key (`"items"` instead of `"skills"`) from `_skills.json`, causing offense calculation to never run.
- Fixed crit chance always 100% for any weapon with CSR — the formula used `raw_csr / 100` instead of `/ 10000` (500 CSR should be 5%, not 500%).
- Fixed mutation affix pool not populating after reimporting craft base types — the reference store now refreshes immediately after a successful DevTools import.
- Fixed mutation affixes having no stat contribution — `corrosion_base` entries are now parsed with `parse_affix_text` at import time.
- Fixed craft modifier dropdown grouping fixed-value tiers separately from range-value tiers — tier groups are now keyed on a normalized expression with all numeric literals replaced by `#`.
- Fixed leaving Desecration mode clearing the selected modifier — slot now downgrades to the best non-corroded tier rather than clearing.
- Fixed blessing stack conditions having min_base and max_base swapped.

---

## [0.3.2] - 2026-05-25

### New Features
- **Conditions framework revamp** — condition system rebuilt on a fixed-point iteration engine. Numeric conditions (blessing/channeled stacks, enemy ailment/wilt/torment counts, trauma stacks) are now first-class with dynamic build-driven maximums. Boolean conditions support compound expressions (`and`/`or`/`not`/threshold operators). Per-stack scaling recipes can reference numeric condition values. Load-time validation rejects unknown or mistyped condition keys at startup rather than silently computing wrong values.
- **Data-driven Conditionals screen** — BuildOverviewScreen now renders entirely from the server's condition definitions. Numeric conditions show spinners with engine-derived maximums. Auto-derived active flags (`tenacity_active`, `agility_active`, `focus_active`) display as read-only indicators rather than user-toggleable checkboxes. Clamp warnings appear inline when a user's entered value exceeds the current build's dynamic maximum.

### Improvements
- **Unified `conditionState`** — replaces the previous split of `conditions: string[]` + `conditionValues: Record`. All condition values (boolean and numeric) now live in a single `conditionState` map on build, store, and API payload. Old builds are migrated automatically on load.
- **Build code migration** — `SCHEMA_VERSION` bumped to 2; old codes carrying `conditions`/`conditionValues` are migrated to `conditionState` transparently on import.

### Bug Fixes
- Fixed condition values not being preserved correctly across engine passes when a talent-derived maximum was lower than the user's entered stack count — the engine now clamps and reports clamped values rather than computing at the unclamped input.
- Fixed test fixture for `test_round_trip_rehydrates_legendary_gear` using a flat `affixes` shape instead of the real `variants` catalog format, which caused the round-trip test to fail on a correct rehydration path.
- **Support skill levels** — support skills now have level controls. Normal supports range from 1–40. Activation Medium, Magnificent, and Noble supports range from 0–2 (default 1). Old saves default to level 20 / `support_skill` type on load.
- **Support skill detail panel** — the description panel for a selected support now shows only the advanced/effect lines rather than the full raw description text.
- **Vorax gear slot enforcement** — Vorax items now auto-assign to their correct slot type on creation (e.g. Head limb → Helmet) and can only be dragged to valid slots, matching the behaviour of legendary and crafted items.
- **Slate board state preserved on navigation** — switching screens via the sidebar no longer discards uncommitted slate changes; state is now synced to session on every board mutation rather than only on "Done".
- **Moth/Prairie slate copy in stat calculations** — fixed two bugs: (1) the board position map was built with doubled anchor offsets because cells are stored as absolute board positions; (2) all slots were being copied instead of only the bottom slot, which is what the mechanic specifies.
- Fixed nine stale stat enum references in `node_modifier_pool.py` (`CRIT_DMG` → `CRIT_DMG_INC`, `PHYSICAL_` prefix additions) that prevented all backend tests from collecting.
- Fixed `coreTalentSelections` typed as `Record<number, string>` — JSON keys are always strings; changed to `Record<string, string>` and updated the `sanitizeSlot` migration guard accordingly.
- Fixed `'conditional'` missing from the `UnresolvedStat.reason` union type, causing a spurious TypeScript error in DevToolsScreen.
- Fixed "What's New" update dialog showing raw HTML tags — release notes are now rendered as HTML with styled headings, lists, and code spans.

---

## [0.3.1] - 2026-05-25

### Bug Fixes
- Fixed pact spirit outer/main skill being counted twice in stat calculations — outer effects now come from the selected rank's modifiers only, not the base slot effect.
- Fixed gear stats missing after importing a build via build code or share link — legendary items are now fully rehydrated with a flat affixes list on decode.
- Fixed notes, hero traits, hero memories, and pact spirits not being saved — extra fields were silently dropped by Pydantic v2; resolved with `extra='allow'` on `BuildRequest`.

### Security
- Path traversal guard on build IDs and season names in the Python backend.
- `shell.openExternal` restricted to `http://` and `https://` URLs only.
- Renderer sandbox enabled.
- Share service responses capped at 512 KB; `tli1_` prefix validated before decode.

### Other
- Windows Start Menu and taskbar now show the TLI Builder icon instead of the default Electron icon.

---

## [0.3.0] - 2026-05-24

### New Features
- **Share via Link** — export tab now includes a "Share via Link" button that uploads the build code to the share service and returns a short URL. Both import fields (overlay and build select screen) accept either a raw `tli1_` code or a share link.
- **Crafted/Vorax item re-edit** — previously crafted and Vorax items in the build can now be reopened and edited directly from the gear screen instead of having to re-craft from scratch.
- **Instant screen navigation** — all season-global catalogs (legendary gear, craft bases, grafts, hero traits, hero memories, conditions) are now prefetched once at app init. Returning to GearScreen, HeroTraitScreen, BuildOverviewScreen, and PactSpiritScreen is instant after the first load.

### Improvements
- **Dual-value and range-multi affix display** — gear affixes that represent two separate ranges (dual-stat) or split min/max values now display and compute correctly.
- **Hero memory stat coverage** — alias lookups and multi-stat mappings added for hero memory modifiers that previously returned no stat contribution.
- **Stat resolver extended** — ~60 new stat enum values added; crit damage keys renamed for consistency; new override entries and normalization fixes for edge-case modifier text.

### Bug Fixes
- Fixed gear stat resolution for crafted items loaded from a saved build (affix `stat_key` fields were not being rehydrated on build open).
- Fixed Content Security Policy blocking outbound requests to the share service (`https://api.tlibuilder.com` added to `connect-src`).

---

## [0.2.0] - 2025-12-01

- Hero Memories and Pact Spirits features
- Version display, Check for Update, and About buttons on main menu

## [0.1.1] - 2025-11-15

- Auto-updater, dev mode gating, and packaging config fixes

## [0.1.0] - 2025-11-10

- Initial release
