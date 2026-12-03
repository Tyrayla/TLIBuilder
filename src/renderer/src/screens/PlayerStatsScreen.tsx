import React, { useState, useMemo, useEffect, useContext, useRef, useLayoutEffect } from 'react'
import { useWorthCalculation } from '../store/useWorthCalculation'
import { formatWorthDelta, formatWorthNumber, type WorthRow } from '../utils/worth'
import { StatPanel } from '../components/StatPanel'
import { FloatingPortal } from '@floating-ui/react'
import { useBuildStore } from '../store/buildStore'
import { useUiPrefs } from '../store/uiPrefsStore'
import { minionOffenseForSlot } from '../utils/minionOffense'
import type { OffenseResult, DamageRow, DefenseResult, IncomingResult, RecoveryResult, EquippedSkill, StatEntry, EquippedGearItem, TargetStats, BlessingSummary, SkillItem, AuraSummary, ReservationResult, ReservationSummary, CurseSummary, CurseMeta, EmpowerSummary, ElixirSummary, HeroTrait, SkillCost, OriginGrant, OriginSkillSummary, WarcrySummary, LevelSummary, AfflictionInfo } from '../api/client'
import { api, buildSpiritEffects, buildMemoryEffects, MEMORY_RARITY_COLORS, deriveTraitSlotLevels } from '../api/client'
import { useReferenceStore } from '../store/referenceStore'
import { TraitTooltipBody } from '../components/HeroTraitShared'
import { useFloatingTooltip } from '../components/tooltip/useFloatingTooltip'
import { GearTooltipBody } from '../components/tooltip/bodies/GearTooltipBody'
import { SpiritTooltipBody } from '../components/tooltip/bodies/SpiritTooltipBody'
import { SkillTooltipBody } from '../components/tooltip/bodies/SkillTooltipBody'
import { StructuredSkillTooltipBody } from '../components/tooltip/bodies/StructuredSkillTooltipBody'
import { MiniTree } from '../components/MiniTree'
import { StatsErrorBanner } from '../components/StatsErrorBanner'
import { gearQualityColor } from '../utils/gearItem'
import { sourceKindLabel, sourceKindColor } from '../utils/sourceKind'
import { dec } from '../utils/num'
import { DAMAGE_TYPES } from '../utils/damageTypes'

// ── Source breakdown ────────────────────────────────────────────────────────────
// Hover a stat/cell to open its breakdown; click to pin; click-off / Escape closes (the existing
// useFloatingTooltip pinnable+interactive mode). Shows a Min/Max/Total header + a
// Value · Stat · Source · Source Name table, plus a "Skill-specific (slot N)" group for slot-local
// contributions (supports / skill self-buffs that fold into a slot's offense, not the character total).

interface BreakdownCtxValue {
  statMap: Record<string, StatEntry>
  gear: EquippedGearItem[]
  // sourceName → its effect lines, for the spirit/memory/support hover tooltips. Built once at the root.
  sourceLines: Map<string, string[]>
  // tree name → its branch color (War/Knowledge/Hunting/…), for coloring talent + core-talent sources.
  treeColors: Record<string, string>
  // memory name ("Memory of Origin") → its rarity color, for coloring hero-memory sources.
  memoryColors: Record<string, string>
  // skill/support name → catalog SkillItem (carries the structured `tooltip` spec) for the new
  // contribution hover; and support name → its equipped level/rolls so the spec resolves at the right tier.
  skillsByName: Record<string, SkillItem> | null
  supportInstances: Record<string, { level: number; specific_rolls?: Record<string, number> }>
  // hero-trait source name (node name) → the granting node's tooltip data (same tooltip as the Hero Trait
  // screen). null when the name doesn't resolve to a node on the selected trait.
  traitNodeTooltip: (sourceName: string) => { name: string; level: number; effects: string[]; moonEffects?: string[] } | null
  // The skill slot currently being viewed — slot-local contributions are filtered to this so a stat's
  // breakdown shows only the selected skill's supports (plus global sources), never another slot's.
  selectedSlot: number
  // Tag-scoped entries are exported for every skill, then filtered for the selected skill here.
  selectedSkillTags: Set<string>
}

const MEMORY_NAMES: Record<string, string> = {
  origin: 'Memory of Origin', discipline: 'Memory of Discipline', progress: 'Memory of Progress',
}
const BreakdownCtx = React.createContext<BreakdownCtxValue | null>(null)

interface Collected {
  statKey: string; statName: string; unit: string
  source_type: string; label: string; text: string; source_name: string | null
  amount: number; points: number; slot: number | null; scope: string | null
  displayValue?: string
}

function levelSourceRows(sources: NonNullable<LevelSummary['bonus_sources']>): Collected[] {
  return sources.map(source => ({
    statKey: source.stat,
    statName: `${source.levels >= 0 ? '+' : ''}${source.levels} ${source.stat.replace(/_skill_level$/, ' Skill Level').replace(/_/g, ' ')}`,
    unit: '', source_type: source.source_type, label: source.label, text: source.text,
    source_name: source.source_name, amount: source.levels, points: 1, slot: null, scope: null,
  }))
}

// Qualify a stat's display name by its pool so a combined breakdown (e.g. Max Life = flat/increased/additional,
// which all share the display name "Max Life") labels each row correctly. Suffix-based and idempotent — a stat
// whose name already reads "Additional …"/"Increased …" (e.g. dmg_additional → "Additional Damage") is untouched.
function qualifiedStatName(statKey: string, displayName: string): string {
  if (/_inc$/.test(statKey) && !/^increased\b/i.test(displayName)) return `Increased ${displayName}`
  if (/_additional$/.test(statKey) && !/^additional\b/i.test(displayName)) return `Additional ${displayName}`
  return displayName
}

function collectSources(keys: string[], stats: Record<string, StatEntry>): { main: Collected[]; slot: Collected[] } {
  const main: Collected[] = []
  const slot: Collected[] = []
  for (const k of keys) {
    const entry = stats[k]
    if (!entry) continue
    const base = { statKey: k, statName: qualifiedStatName(k, entry.display_name || k), unit: entry.unit || '' }
    for (const s of entry.sources ?? [])
      main.push({ ...base, source_type: s.source_type, label: s.label, text: s.text, source_name: s.source_name ?? null, amount: s.amount, points: s.points, slot: s.slot ?? null, scope: s.scope ?? null })
    for (const s of entry.slot_sources ?? [])
      slot.push({ ...base, source_type: s.source_type, label: s.label, text: s.text, source_name: s.source_name ?? null, amount: s.amount, points: s.points, slot: s.slot ?? null, scope: s.scope ?? null })
  }
  return { main, slot }
}

type GroupedCollected = Collected & { count: number; reservePercentSpace?: boolean }
function groupCollected(list: Collected[]): GroupedCollected[] {
  const out: GroupedCollected[] = []
  for (const c of list) {
    const m = out.find(g => g.text === c.text && g.label === c.label && g.statKey === c.statKey && g.slot === c.slot)
    if (m) m.count += c.points ?? 1
    else out.push({ ...c, count: c.points ?? 1 })
  }
  return out
}

function fmtSourceValue(c: Collected & { reservePercentSpace?: boolean }): string {
  if (c.displayValue) return c.displayValue
  const v = c.amount
  // Increased/additional pools are stored as fractions (0.09 = 9%) — show them as percent, not "0.09%".
  if (c.unit === '%') {
    const p = v * 100
    const s = Math.abs(p % 1) < 1e-9 ? p.toFixed(0) : dec(p)
    return `${v > 0 ? '+' : ''}${s}%`
  }
  const s = v % 1 === 0 ? v.toFixed(0) : dec(v)
  return `${v > 0 ? '+' : ''}${s}${c.reservePercentSpace ? '\u00a0' : ''}`
}

// Grid shared by the breakdown header + each source row: Value · Stat · Source · Source Name.
// Value/Stat/Source size to their content (Stat is often a single repeated name like "Max Life", so it
// shouldn't eat width); Source Name is the only flexible track, absorbing slack and truncating long names.
// A fixed Value track keeps +511 and +57% aligned without a percent glyph shifting the other columns.
const BD_GRID = '8px 52px minmax(0, 1fr) 62px minmax(0, 1.1fr)'

// Format a breakdown TOTAL: '%' unit treats the value as a fraction (0.6 → "60%"); else plain number.
function fmtTotalVal(v: number, unit: string): string {
  if (unit === '%') return `${dec(v * 100)}%`   // up to 2 decimals, trims trailing zeros (14.44%, 50%)
  if (unit === '×') return `×${dec(v)}`   // multiplier pools (e.g. Total Additional = Π(1+x))
  if (unit === 'm') return `${dec(v)} m`
  return v % 1 === 0 ? v.toFixed(0) : dec(v)
}

// The title + Total header shared by the main breakdown and each section, so they look identical.
function BreakdownHeader({ title, total, totalUnit, formula, totalSuffix }: { title: string; total?: number; totalUnit?: string; formula?: string; totalSuffix?: string }) {
  return (
    <>
      <div style={{ marginBottom: 3 }}>
        <span style={{ fontWeight: 700, color: '#cfcfe6' }}>{title}</span>
        {formula && <span style={{ fontWeight: 400, color: '#bdb4e6', fontSize: 11, marginLeft: 8, fontVariantNumeric: 'tabular-nums' }}>{formula}</span>}
      </div>
      {total !== undefined && (
        <div style={{ marginBottom: 6, display: 'flex', alignItems: 'baseline', gap: 12 }}>
          <span style={{ fontSize: 10, color: '#888' }}>Total</span>
          <span style={{ fontSize: 16, fontWeight: 700, color: '#e8e8f4', fontVariantNumeric: 'tabular-nums' }}>
            {fmtTotalVal(total, totalUnit ?? '')}
            {totalSuffix && <span style={{ fontSize: 12, fontWeight: 400, color: '#9a93c0', marginLeft: 6 }}>{totalSuffix}</span>}
          </span>
        </div>
      )}
    </>
  )
}

// Column header row (subgrid) shared by the main table + each section table.
function BreakdownColHeader() {
  return (
    <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'subgrid', fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: '#666', paddingBottom: 3, borderBottom: '1px solid rgba(255,255,255,0.1)', position: 'sticky', top: 0, background: '#0e0e1e', zIndex: 1 }}>
      <span /><span style={{ textAlign: 'right' }}>Value</span><span>Stat</span><span>Source</span><span>Source Name</span>
    </div>
  )
}

// One breakdown row: Value · Stat · Source(type+context) · Source Name. The Source Name hovers a
// type-appropriate tooltip — gear → item tooltip + unequip delta, talent → mini tree, spirit/memory/
// support → their effect lines.
function BreakdownSourceRow({ g, ctx, nested = false, hierarchy, sameItemAsParent = false }: { g: GroupedCollected; ctx: BreakdownCtxValue; nested?: boolean; hierarchy?: 'branch' | 'last'; sameItemAsParent?: boolean }) {
  const isGear = g.source_type === 'gear' || g.source_type === 'normal_gear' || g.source_type === 'legendary_gear'
  const isTalent = g.source_type === 'talent' || g.source_type === 'slate'
  const isLines = g.source_type === 'pact_spirit' || g.source_type === 'hero_memory' || g.source_type === 'support' || g.source_type === 'aura'

  // Gear: the backend carries the item NAME in source_name → match the equipped item for its tooltip.
  // Two dual-wield weapons share the SAME name, so name-only would always match the first; disambiguate by the
  // slot encoded in the label ("Gear · Weapon 1"/"Weapon 2" → weapon1/weapon2) and fall back to name-only.
  const _byName = (it: { name: string }) => it.name === g.source_name || it.name === g.text || it.name === g.label
  const _labelSlot = g.label.startsWith('Gear · ') ? g.label.slice(7).toLowerCase().replace(/\s+/g, '') : null
  const _slotMatches = (s: unknown) => _labelSlot == null ? true
    : Array.isArray(s) ? s.map(String).map(x => x.toLowerCase()).includes(_labelSlot)
    : String(s).toLowerCase() === _labelSlot
  const matchedItem = isGear
    ? (ctx.gear.find(it => _byName(it) && _slotMatches((it as { slot?: unknown }).slot)) ?? ctx.gear.find(_byName))
    : undefined
  // Talent: tree name + node id from the "Tree · node_id" label; the mini tree highlights the node.
  const hasNodeLabel = g.label.includes(' · ')
  // `source_name` may be a human-readable node identity ("The Brave · Legendary Medium Talent").
  // The label retains the tree + node id needed for the mini-tree highlight and branch color.
  const treeName = hasNodeLabel ? g.label.split(' · ')[0] : (g.source_name || g.label)
  const nodeId = hasNodeLabel ? g.label.split(' · ').slice(-1)[0] : ''
  // Support keeps its full effect list (that's the gem's identity, not stacked ranks). Pact spirit /
  // hero memory show ONLY this contribution's own line — not the spirit's entire rank/value dump
  // (hovering a single "+8% Attack Speed" row used to list every modifier the spirit grants).
  const lines = !isLines ? []
    : g.source_type === 'support'
      ? (g.source_name ? (ctx.sourceLines.get(g.source_name) ?? []) : [])
      // Aura buff text carries a " |aura|<id>" pooling-identity suffix — strip it for the tooltip.
      : g.source_type === 'aura'
        ? (g.text ? [g.text.replace(/\s*\|aura\|.*$/, '')] : [])
        : (g.text ? [g.text] : [])

  // Support contribution → prefer the structured, level-aware tooltip (same one the Skills screen uses)
  // when its catalog SkillItem (with a tooltip spec) is found by name. Resolve at the equipped tier.
  const supSkill = g.source_type === 'support' && g.source_name ? ctx.skillsByName?.[g.source_name] : undefined
  const supSpec = supSkill?.tooltip
  const supInst = g.source_name ? ctx.supportInstances[g.source_name] : undefined

  // Hero trait: resolve the granting node → its full tooltip (same as the Hero Trait screen).
  const traitNode = g.source_type === 'hero_trait' && g.source_name ? ctx.traitNodeTooltip(g.source_name) : null

  const hasHover = !!matchedItem || (isTalent && !!nodeId) || !!supSpec || (isLines && lines.length > 0) || !!traitNode
  const tip = useFloatingTooltip({ anchor: 'element', side: 'right-start', interactive: true })

  // Color by attribution (pure display — no recompute): gear → rarity/legendary color; talent + core talent
  // → their tree's branch color; hero memory → its rarity color; else the flat source-type color.
  const kindColor = matchedItem ? gearQualityColor(matchedItem)
    : isTalent ? (ctx.treeColors[treeName] ?? sourceKindColor(g.source_type))
    : g.source_type === 'core_talent' ? (ctx.treeColors[g.source_name ?? ''] ?? sourceKindColor(g.source_type))
    : g.source_type === 'hero_memory' ? (ctx.memoryColors[g.source_name ?? ''] ?? sourceKindColor(g.source_type))
    : sourceKindColor(g.source_type)
  // Source column = type+context. Gear shows just its slot (drop the "Gear · " prefix → "Weapon 1");
  // everything else uses the short kind ("Pact Spirit", "Tree", …).
  const sourceLabel = isGear ? g.label.replace(/^Gear · /, '') : sourceKindLabel(g.source_type)
  // Character baselines (50+13/level life, etc.) carry the value+scaling in their text; the scaling now
  // lives in the breakdown's top formula, so the Source Name shows a clean identity instead ("Base
  // Character" for the base, else the role: Gear / Levels / Prism).
  const charName = g.source_type === 'character'
    ? (() => { const sub = g.label.replace(/^Character · /, ''); return sub === 'Base' || !sub ? 'Base Character' : sub })()
    : null
  // Core talents show the NODE name (from the "Core · <node>" label, e.g. "Play Safe") rather than just the
  // granting tree — more specific, and the tree still drives the row color above. Other talents show the tree.
  const coreName = g.source_type === 'core_talent' && hasNodeLabel
    ? g.label.split(' · ').slice(1).join(' · ')
    : null
  // Tree/slate sources always display their TREE name. The source payload may carry a node-type label from
  // older builds, but that is neither a stable identity nor useful here; label still retains the node id for
  // the mini-tree hover. Other source kinds keep their own concrete identity.
  const sourceName = coreName || charName || (isTalent ? treeName : (g.source_name || g.text || g.label || '—'))

  return (
    <>
      <div {...(hasHover ? tip.triggerProps : {})}
        style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'subgrid', alignItems: 'start', padding: '2px 0', borderBottom: '1px solid rgba(255,255,255,0.04)', cursor: hasHover ? 'help' : undefined, outline: tip.open ? '1px solid #fff' : undefined, outlineOffset: tip.open ? 3 : undefined, background: tip.open ? 'rgba(255,255,255,0.06)' : nested ? 'rgba(255,255,255,0.035)' : undefined }}>
        <span style={{ color: '#c8a050', textAlign: 'center', alignSelf: 'center', lineHeight: 1 }}>{hierarchy === 'branch' ? '│' : hierarchy === 'last' ? '└' : ''}</span>
        <span style={{ color: '#e0e0e0', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', textAlign: 'right' }}>
          {g.count > 1 && <span style={{ color: '#666' }}>×{g.count} </span>}{fmtSourceValue(g)}
        </span>
        <span style={{ color: '#888', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{g.statName}</span>
        {sameItemAsParent ? (
          <span aria-label={`Same item as above: ${sourceName}`} title={`Same item as above: ${sourceName}`}
            style={{ gridColumn: '4 / -1', color: kindColor, fontSize: 12, lineHeight: 1, alignSelf: 'center' }}>↑</span>
        ) : <>
          <span style={{ color: kindColor, fontSize: 10, whiteSpace: 'nowrap' }}>{sourceLabel}</span>
          <span style={{ color: kindColor, whiteSpace: 'normal', overflowWrap: 'anywhere', textDecoration: hasHover ? 'underline dotted' : undefined }}>
            {sourceName}
          </span>
        </>}
      </div>
      {hasHover && tip.open && (
        <FloatingPortal>
          {matchedItem ? (
            <div className="tooltip tooltip--gear" {...tip.floatingProps}><GearTooltipBody item={matchedItem} hideBadges /></div>
          ) : isTalent ? (
            <div className="tooltip" {...tip.floatingProps}><MiniTree treeName={treeName} nodeId={nodeId} /></div>
          ) : supSpec ? (
            <div className="tooltip tooltip--skill" {...tip.floatingProps}>
              <StructuredSkillTooltipBody spec={supSpec} level={supInst?.level ?? supSpec.default_level}
                                          specificRolls={supInst?.specific_rolls} />
            </div>
          ) : traitNode ? (
            <div className="trait-info-card" {...tip.floatingProps}>
              <TraitTooltipBody name={traitNode.name} slotLevel={traitNode.level}
                                effects={traitNode.effects} moonEffects={traitNode.moonEffects} />
            </div>
          ) : (
            <div className="tooltip" {...tip.floatingProps}>
              {g.source_type === 'support' ? <SkillTooltipBody lines={lines} /> : <SpiritTooltipBody lines={lines} />}
            </div>
          )}
        </FloatingPortal>
      )}
    </>
  )
}

// A non-source contribution shown verbatim in a breakdown (e.g. an intrinsic baseline like a spell's
// base crit rating or the ×1.5 base crit multiplier) — no stat_map source backs it.
interface ExtraRow { value: string; stat: string; source: string; sourceName: string }

type LocalGearDefenseSource = NonNullable<DefenseResult['local_gear_sources']>[string][number]

// Engine pooling identities keep distinct node/slate instances mathematically separate. They are metadata,
// never player-facing modifier text (e.g. "|node|the_brave_c3_r4").
function localDefenseEffectText(text: string): string {
  return text.replace(/\s*\|(node|slate)\|[^|]+$/, '')
}

function localDefenseStatName(increase: LocalGearDefenseSource['local_increases'][number], defenseName: string): string {
  if (increase.source_type === 'gear') return `Increased ${defenseName} (gear)`
  const text = localDefenseEffectText(increase.text).replace(/^[+−-]?\(?[\d\s.,–-]+\)?\s*%?\s*/, '').trim()
  return text || `Increased ${defenseName}`
}

// Local gear defense is calculated per item, not as a global stat-map source. Keep that item as the
// first-class row, then let the user expand it to see the raw defense and every local increase that formed it.
function LocalGearDefenseRow({ source, defenseName, ctx }: { source: LocalGearDefenseSource; defenseName: string; ctx: BreakdownCtxValue }) {
  const [expanded, setExpanded] = useState(false)
  const item = ctx.gear.find(it => it.name === source.source_name && String((it as { slot?: unknown }).slot).toLowerCase() === source.label.replace(/^Gear · /, '').replace(/\s+/g, '').toLowerCase())
    ?? ctx.gear.find(it => it.name === source.source_name)
  const tip = useFloatingTooltip({ anchor: 'element', side: 'right-start', interactive: true })
  const itemName = source.source_name ?? source.text ?? source.label
  return (
    <>
      <button type="button" onClick={() => setExpanded(value => !value)} aria-expanded={expanded}
        style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'subgrid', alignItems: 'center', padding: '3px 0', border: 0, borderBottom: '1px solid rgba(255,255,255,0.04)', background: expanded ? 'rgba(255,255,255,0.06)' : 'transparent', color: 'inherit', font: 'inherit', textAlign: 'left', cursor: 'pointer' }}>
        <span style={{ color: '#c8a050', textAlign: 'center' }}>{expanded ? '▾' : '▸'}</span>
        <span style={{ color: '#e0e0e0', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', textAlign: 'right' }}>{fmtNum(source.amount)}</span>
        <span style={{ color: '#888' }}>{defenseName}</span>
        <span style={{ color: sourceKindColor('gear'), fontSize: 10, whiteSpace: 'nowrap' }}>{source.label.replace(/^Gear · /, '')}</span>
        <span {...(item ? tip.triggerProps : {})} onClick={event => event.stopPropagation()} style={{ color: item ? gearQualityColor(item) : sourceKindColor('gear'), whiteSpace: 'normal', overflowWrap: 'anywhere', textDecoration: item ? 'underline dotted' : undefined }}>{itemName}</span>
      </button>
      {expanded && <>
        <BreakdownSourceRow nested sameItemAsParent hierarchy={source.local_increases.length ? 'branch' : 'last'} ctx={ctx} g={{
          statKey: `local_${defenseName.toLowerCase().replace(/\s+/g, '_')}_flat`,
          statName: `Flat ${defenseName}`, unit: '', source_type: 'gear', label: source.label,
          text: source.text, source_name: source.source_name ?? null, amount: source.raw_amount,
          points: 1, slot: null, scope: null, count: 1, reservePercentSpace: true,
        }} />
        {source.local_increases.map((increase, index) => (
          <BreakdownSourceRow key={index} nested hierarchy={index === source.local_increases.length - 1 ? 'last' : 'branch'}
            sameItemAsParent={increase.source_type === 'gear' && increase.label === source.label && increase.source_name === source.source_name} ctx={ctx} g={{
            statKey: `local_${defenseName.toLowerCase().replace(/\s+/g, '_')}_inc`,
            statName: localDefenseStatName(increase, defenseName), unit: '%',
            source_type: increase.source_type, label: increase.label, text: increase.text,
            source_name: increase.source_name ?? null, amount: increase.amount, points: 1,
            slot: null, scope: null, count: 1,
          }} />
        ))}
      </>}
      {item && tip.open && <FloatingPortal><div className="tooltip tooltip--gear" {...tip.floatingProps}><GearTooltipBody item={item} hideBadges /></div></FloatingPortal>}
    </>
  )
}

// A secondary labelled group inside a breakdown (e.g. "Max Fire Resistance" under "Fire Resistance"),
// with its own baseline rows + stat_map sources.
interface BreakdownSection { label: string; keys: string[]; extra?: ExtraRow[]; formula?: string; total?: number; totalUnit?: string }

// One static (non-source) row, used for baselines + section extras.
function ExtraRowView({ e }: { e: ExtraRow }) {
  return (
    <div style={{ gridColumn: '1 / -1', display: 'grid', gridTemplateColumns: 'subgrid', alignItems: 'start', padding: '2px 0', borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
      <span />
      <span style={{ color: '#e0e0e0', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', textAlign: 'right' }}>{e.value}</span>
      <span style={{ color: '#888', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{e.stat}</span>
      <span style={{ color: '#8a8aa0', fontSize: 10, whiteSpace: 'nowrap' }}>{e.source}</span>
      <span style={{ color: '#8a8aa0', whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{e.sourceName}</span>
    </div>
  )
}

function localDefenseName(title: string): string {
  if (title.includes('Energy Shield')) return 'Energy Shield'
  if (title.includes('Armour')) return 'Armour'
  if (title.includes('Evasion')) return 'Evasion'
  return title
}

function BreakdownBody({ title, keys, ctx, totalOverride, totalUnit, extra, displaySources, localGearSources, formula, sections, totalSuffix }: { title: string; keys: string[]; ctx: BreakdownCtxValue; totalOverride?: number; totalUnit?: string; extra?: ExtraRow[]; displaySources?: Collected[]; localGearSources?: LocalGearDefenseSource[]; formula?: string; sections?: BreakdownSection[]; totalSuffix?: string }) {
  const { main, slot } = collectSources(keys, ctx.statMap)
  // When a row passes its already-derived value (e.g. Max Energy Shield = flat × (1+increased)), show THAT
  // as the header — summing mixed flat/increased/additional keys is meaningless (it printed "0.27" for a 0
  // ES with 27% increased). Otherwise (single-pool breakdowns like "Increased — All Types") sum the keys.
  const headerVal = totalOverride !== undefined ? totalOverride : keys.reduce((s, k) => s + (ctx.statMap[k]?.total ?? 0), 0)
  const headerUnit = totalOverride !== undefined ? (totalUnit ?? '') : (ctx.statMap[keys[0]]?.unit ?? '')
  const groupedMain = groupCollected(main)
  // Tag-scoped sources are exported with a null slot: they are not tied to one
  // equipped gem, but compute has already filtered them to the skill currently
  // shown. They must not go through the numeric-slot filter below (null became
  // 0, silently hiding every such source from breakdowns).
  const scopedRows = groupCollected(slot).filter(g =>
    g.slot == null && (g.scope == null || ctx.selectedSkillTags.has(g.scope.toLowerCase())))
  const slotGroups = new Map<number, GroupedCollected[]>()
  for (const g of groupCollected(slot)) {
    if (g.slot == null) continue
    const k = g.slot
    if (k !== ctx.selectedSlot) continue   // show only the slot being viewed — no cross-slot leak
    if (!slotGroups.has(k)) slotGroups.set(k, [])
    slotGroups.get(k)!.push(g)
  }
  const renderedSources = groupCollected(displaySources ?? [])
  const empty = groupedMain.length === 0 && scopedRows.length === 0 && slotGroups.size === 0 && !(extra && extra.length) && renderedSources.length === 0 && !(localGearSources && localGearSources.length) && !(sections && sections.length)
  return (
    // Flex column that fills the size-capped .tooltip--breakdown height: the title header stays fixed at the top
    // and the rows scroll into whatever space remains, so the popover always fits the viewport (no top cutoff)
    // regardless of where the anchor sits or how many sources there are. Mirrors the .tooltip--stat pattern.
    <div style={{ minWidth: 340, maxWidth: 620, fontSize: 11, display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
      <BreakdownHeader title={title} total={headerVal} totalUnit={headerUnit} formula={formula} totalSuffix={totalSuffix} />
      {empty ? <div style={{ color: '#555' }}>No sources found</div> : (
        // ONE grid so every column sizes to the widest entry across ALL rows (header + extras + sources);
        // each row is a subgrid spanning all columns so it keeps its own box (hover/outline) while its
        // cells snap to the shared column tracks. columnGap lives on the parent; subgrids inherit it.
        // Scrollable rows under the fixed header. maxHeight caps the ROWS to ~half the viewport so the whole
        // popover stays SHORT (never fills the window / hugs the top chrome); flex:1 + min-height:0 keep the
        // header pinned and let it scroll when long. So the title is always visible whether the anchor is high
        // or low on-screen — a long breakdown (Max Life's ~40 sources) just scrolls inside this box.
        <div style={{ display: 'grid', gridTemplateColumns: BD_GRID, columnGap: 5, padding: '0 8px', flex: 1, minHeight: 0, maxHeight: 'min(50vh, 360px)', overflowY: 'auto' }}>
          <BreakdownColHeader />
          {(extra ?? []).map((e, i) => <ExtraRowView key={`e${i}`} e={e} />)}
          {renderedSources.map((g, i) => <BreakdownSourceRow key={`d${i}`} g={g} ctx={ctx} />)}
          {(localGearSources ?? []).map((source, i) => <LocalGearDefenseRow key={`local-gear-${i}`} source={source} defenseName={localDefenseName(title)} ctx={ctx} />)}
          {groupedMain.map((g, i) => <BreakdownSourceRow key={`m${i}`} g={g} ctx={ctx} />)}
          {scopedRows.length > 0 && <>
            <div style={{ gridColumn: '1 / -1', fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: '#7a9af0', margin: '6px 0 2px' }}>
              Skill-specific (matching tag)
            </div>
            {scopedRows.map((g, i) => <BreakdownSourceRow key={`tag${i}`} g={g} ctx={ctx} />)}
          </>}
          {[...slotGroups.entries()].map(([slotNo, rows]) => (
            <React.Fragment key={`s${slotNo}`}>
              <div style={{ gridColumn: '1 / -1', fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: '#7a9af0', margin: '6px 0 2px' }}>
                Skill-specific (slot {slotNo})
              </div>
              {rows.map((g, i) => <BreakdownSourceRow key={`s${slotNo}-${i}`} g={g} ctx={ctx} />)}
            </React.Fragment>
          ))}
          {/* Each section is its own titled mini-table sharing the same column tracks (same size/style as
              the main breakdown), separated by a divider. */}
          {(sections ?? []).map((sec, si) => {
            const secRows = groupCollected(collectSources(sec.keys, ctx.statMap).main)
            return (
              <React.Fragment key={`sec${si}`}>
                <div style={{ gridColumn: '1 / -1', marginTop: 10, paddingTop: 8, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                  <BreakdownHeader title={sec.label} total={sec.total} totalUnit={sec.totalUnit} formula={sec.formula} />
                </div>
                <BreakdownColHeader />
                {(sec.extra ?? []).map((e, i) => <ExtraRowView key={`sec${si}-e${i}`} e={e} />)}
                {secRows.map((g, i) => <BreakdownSourceRow key={`sec${si}-r${i}`} g={g} ctx={ctx} />)}
              </React.Fragment>
            )
          })}
        </div>
      )}
    </div>
  )
}

// Wrap any value/label to make it a hover-open, click-pin source breakdown. No-op (renders children
// only) outside a BreakdownCtx provider.
function Breakdown({ title, keys, children, block, total, totalUnit, extra, displaySources, localGearSources, formula, sections }: { title: string; keys: string[]; children: React.ReactNode; block?: boolean; total?: number; totalUnit?: string; extra?: ExtraRow[]; displaySources?: Collected[]; localGearSources?: LocalGearDefenseSource[]; formula?: string; sections?: BreakdownSection[] }) {
  const ctx = useContext(BreakdownCtx)
  // 'right-start' top-aligns the breakdown with its row and grows DOWNWARD (flips to left-start with no room on
  // the right) — a tall breakdown near the top of the screen no longer centers on the row and overflows the top.
  const tip = useFloatingTooltip({ anchor: 'element', side: 'right-start', trigger: 'hover', pinnable: true, interactive: true, openDelay: 90 })
  if (!ctx) return <>{children}</>
  return (
    <>
      <span {...tip.triggerProps} tabIndex={0} role="button" aria-label={`${title} breakdown`} style={{ cursor: 'pointer', display: block ? 'block' : undefined, outline: tip.open ? '1px solid #fff' : undefined, outlineOffset: 3, background: tip.open ? 'rgba(255,255,255,0.06)' : undefined }}>{children}</span>
      {tip.open && (
        <FloatingPortal>
          <div className="tooltip tooltip--breakdown" {...tip.floatingProps}>
            <BreakdownBody title={title} keys={keys} ctx={ctx} totalOverride={total} totalUnit={totalUnit} extra={extra} displaySources={displaySources} localGearSources={localGearSources} formula={formula} sections={sections} />
          </div>
        </FloatingPortal>
      )}
    </>
  )
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const DTYPE_COLOR: Record<string, string> = {
  physical:  '#e0d0b0',
  fire:      'var(--fire)',
  cold:      '#60b8e8',
  lightning: '#e0d040',
  erosion:   '#80c878',
}

// Attribute colors (match the in-game tags): STR red, DEX green, INT blue.
const ATTR_COLOR: Record<string, string> = {
  strength:     '#e0726a',
  dexterity:    '#7fc97f',
  intelligence: '#6fa8e0',
}

function fmtNum(n: number): string {
  // Displayed stat values FLOOR (match in-game — never round a pool up). The precise value is kept for the
  // source-breakdown total and all downstream math; only the shown integer floors.
  n = Math.floor(n)
  if (n >= 1_000_000_000_000_000) return `${dec((n / 1_000_000_000_000_000))}Q`
  if (n >= 1_000_000_000_000)     return `${dec((n / 1_000_000_000_000))}T`
  if (n >= 1_000_000_000)         return `${dec((n / 1_000_000_000))}B`
  if (n >= 1_000_000)             return `${dec((n / 1_000_000))}M`
  if (n >= 100_000)               return `${dec((n / 1_000))}k`
  return n.toFixed(0)
}

function fmtResistValue(capped: number, raw: number): React.ReactNode {
  const cappedStr = `${capped.toFixed(0)}%`
  const display = raw > capped ? `${cappedStr} (${raw.toFixed(0)}% total)` : cappedStr
  let color = '#e0e0e0'
  if (capped >= 60) color = '#6ddb6d'
  else if (capped >= 30) color = '#e0c050'
  else color = '#e05050'
  return <span style={{ color }}>{display}</span>
}

// ── Layout primitives ─────────────────────────────────────────────────────────

function Row({ label, children, labelColor, onClick, expandable, expanded, breakdown }: {
  label: string; children: React.ReactNode; labelColor?: string;
  onClick?: (e: React.MouseEvent) => void;
  expandable?: boolean; expanded?: boolean;
  breakdown?: { title: string; keys: string[]; total?: number; totalUnit?: string; extra?: ExtraRow[]; displaySources?: Collected[]; localGearSources?: LocalGearDefenseSource[]; formula?: string; sections?: BreakdownSection[]; totalSuffix?: string };
}) {
  const ctx = useContext(BreakdownCtx)
  // 'right-start' top-aligns the breakdown with its row and grows DOWNWARD (flips to left-start with no room on
  // the right) — a tall breakdown near the top of the screen no longer centers on the row and overflows the top.
  const tip = useFloatingTooltip({ anchor: 'element', side: 'right-start', trigger: 'hover', pinnable: true, interactive: true, openDelay: 90 })
  const bd = !!breakdown && !!ctx
  return (
    <>
      {/* When this is a breakdown row, spread tip.triggerProps (incl. its click-to-pin onClick) and do
          NOT add our own onClick — an explicit onClick here (even undefined) overrides the pin handler. */}
      <div {...(bd ? tip.triggerProps : {})}
        style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', fontSize: 12, borderBottom: '1px solid rgba(255,255,255,0.03)', cursor: (bd || onClick) ? 'pointer' : undefined, outline: bd && tip.open ? '1px solid #fff' : undefined, outlineOffset: bd && tip.open ? 3 : undefined, background: bd && tip.open ? 'rgba(255,255,255,0.06)' : undefined }}
        {...(!bd && onClick ? { onClick } : {})}>
        <span style={{ color: labelColor ?? '#999' }}>
          {expandable && <span style={{ display: 'inline-block', width: 10, fontSize: 8, color: '#555', marginRight: 2 }}>{expanded ? '▾' : '▸'}</span>}
          {label}
        </span>
        <span style={{ color: '#e0e0e0', fontVariantNumeric: 'tabular-nums' }}>{children}</span>
      </div>
      {bd && tip.open && (
        <FloatingPortal>
          <div className="tooltip tooltip--breakdown" {...tip.floatingProps}>
            <BreakdownBody title={breakdown!.title} keys={breakdown!.keys} ctx={ctx!} totalOverride={breakdown!.total} totalUnit={breakdown!.totalUnit} extra={breakdown!.extra} displaySources={breakdown!.displaySources} localGearSources={breakdown!.localGearSources} formula={breakdown!.formula} sections={breakdown!.sections} totalSuffix={breakdown!.totalSuffix} />
          </div>
        </FloatingPortal>
      )}
    </>
  )
}


// ── Skill selector ────────────────────────────────────────────────────────────

// Slot → human label. Slots 1-5 active (1 = main), 6-9 passive (slot = index + 1).
function slotLabel(slot: number): string {
  if (slot === 1) return 'Main Skill Slot'
  if (slot >= 2 && slot <= 5) return `Active Slot ${slot}`
  if (slot >= 6 && slot <= 9) return `Passive Slot ${slot - 5}`
  return `Slot ${slot}`
}


// Calculation modes — only "full_uptime" is wired today (≈ the engine's current "max"); the rest are stubbed
// placeholders for a future uptime/scenario pass (Phase 2).
// Enemy type → Enemy-Count weight for "for each enemy" lines (Normal/Magic 1, Rare 2, Boss 5). Set via the
// enemy_count_weight condition; Boss (5) is the training-dummy default so unset builds are unchanged.
const ENEMY_TYPES: { label: string; weight: number }[] = [
  { label: 'Boss', weight: 5 },
  { label: 'Rare', weight: 2 },
  { label: 'Normal', weight: 1 },
]

// Calc mode ↔ engine uptime_mode: Full Uptime = 'max' (assume-max / 100% uptime), Effective = 'real' (compute the
// steady state from the build's actual rates: ailment ramp, restoration charge-weighted recast, …). Mapping/Boss
// are future scenario presets (not yet wired).
const CALC_MODES: { key: string; label: string; enabled: boolean }[] = [
  { key: 'full_uptime', label: 'Full Uptime', enabled: true },
  { key: 'effective', label: 'Effective', enabled: true },
  { key: 'mapping', label: 'Mapping', enabled: false },
  { key: 'boss', label: 'Boss', enabled: false },
]

// Selection bar for the skill/offense area: pick the skill by NAME (not slot label), the calculation mode
// (stub), and which damage form to show (All forms, or a single form's contribution).
function SkillSelectionBar({
  skills, selected, onSelect,
  forms, selectedForm, onSelectForm,
  calcMode, onCalcMode,
}: {
  skills: EquippedSkill[]
  selected: number
  onSelect: (slot: number) => void
  forms: string[]
  selectedForm: string | null
  onSelectForm: (form: string | null) => void
  calcMode: string
  onCalcMode: (mode: string) => void
}) {
  // Equipped skills in slot order, by name. Each carries its slot so selection maps back to slot_offense.
  const ordered = [...skills].sort((a, b) => a.slot - b.slot)
  const showAll = useUiPrefs(s => s.statsShowAllBoxes)
  const setShowAll = useUiPrefs(s => s.setStatsShowAllBoxes)
  // Enemy type (target scenario) drives the enemy_count_weight condition → recompute. Default Boss (5).
  const conditionState = useBuildStore(s => s.conditionState)
  const setConditionState = useBuildStore(s => s.setConditionState)
  const enemyWeight = Number(conditionState['enemy_count_weight'] ?? 5)
  const selectSt: React.CSSProperties = {
    fontSize: 11, background: 'rgba(255,255,255,0.06)', color: '#cfd6e6',
    border: '1px solid rgba(255,255,255,0.12)', borderRadius: 3, padding: '2px 4px',
  }
  const skillSelectSt: React.CSSProperties = {
    fontSize: 12, fontWeight: 600, background: 'rgba(200,120,32,0.18)', color: '#f0c070',
    border: '1px solid #c87820', borderRadius: 3, padding: '4px 6px', maxWidth: '100%',
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
      {/* Skill dropdown — select by name */}
      <div>
        {ordered.length === 0
          ? <span style={{ fontSize: 11, color: '#555' }}>No skills equipped.</span>
          : (
            <select
              value={selected}
              onChange={e => onSelect(Number(e.target.value))}
              style={skillSelectSt}
            >
              {ordered.map(sk => (
                <option key={sk.slot} value={sk.slot}>{sk.name}</option>
              ))}
            </select>
          )}
      </div>
      {/* Mode + form controls */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#888' }}>
          Mode
          <select value={calcMode} onChange={e => onCalcMode(e.target.value)} style={selectSt}>
            {CALC_MODES.map(m => (
              <option key={m.key} value={m.key} disabled={!m.enabled}>
                {m.label}{m.enabled ? '' : ' (soon)'}
              </option>
            ))}
          </select>
        </label>
        {/* Enemy type → enemy-count weight for "for each enemy" lines (e.g. Rosa's Unbreakable Stand). */}
        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#888' }}>
          Enemy
          <select value={enemyWeight}
            onChange={e => setConditionState({ ...conditionState, enemy_count_weight: Number(e.target.value) })}
            style={selectSt}>
            {ENEMY_TYPES.map(t => <option key={t.weight} value={t.weight}>{t.label}</option>)}
          </select>
        </label>
        {forms.length > 1 && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#888' }}>
            Form
            <select
              value={selectedForm ?? '__all__'}
              onChange={e => onSelectForm(e.target.value === '__all__' ? null : e.target.value)}
              style={selectSt}
            >
              <option value="__all__">All forms (combined)</option>
              {forms.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
        )}
        {/* Reveal every mechanic/ailment/CC box even when this skill can't use it (find a box you think is
            wrongly hidden). Default off → boxes are skill-gated. */}
        <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: '#888', cursor: 'pointer' }}>
          <input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} />
          Show all boxes
        </label>
      </div>
    </div>
  )
}

// ── Damage breakdown table ────────────────────────────────────────────────────

const ALL_DTYPES = DAMAGE_TYPES   // shared constant (utils/damageTypes) — single source of truth

const DTYPE_LABEL: Record<string, string> = {
  physical:  'Physical',
  fire:      'Fire',
  cold:      'Cold',
  lightning: 'Lightning',
  erosion:   'Erosion',
}

// Skill tags arrive capitalized from the engine (e.g. "Spell", "Attack", "Area") — compare
// case-insensitively so spell/attack detection and key selection actually match.
const hasTag = (offense: OffenseResult, tag: string) => offense.skill_tags.some(t => t.toLowerCase() === tag)

// Engine-emitted (offense.flat_min_keys/flat_max_keys, per dtype) — a true spell reads ONLY
// {dtype}_spell_dmg_flat_*; weapon base never applies to it. The old hand-written version here always
// included the weapon-gear keys regardless, which could show a weapon's flat damage as an "Added Min/Max"
// source on a spell it never actually contributes to. Minion mode (a single fixed `minion_*` key, no
// attack/spell branch to get wrong) stays hand-written.
function flatMinKeys(dtype: string, offense: OffenseResult, minion = false): string[] {
  if (minion) return [`minion_${dtype}_dmg_flat_min`]
  return offense.flat_min_keys?.[dtype] ?? []
}

function flatMaxKeys(dtype: string, offense: OffenseResult, minion = false): string[] {
  if (minion) return [`minion_${dtype}_dmg_flat_max`]
  return offense.flat_max_keys?.[dtype] ?? []
}

// Engine-emitted key lists (OffenseResult.generic_inc_keys/generic_add_keys/type_inc_keys/type_add_keys/
// crit_dmg_keys) — the EXACT stat keys `calculate_offense` filtered into each pool for THIS skill/build,
// via the same tag-gate predicates that computed the pool's own value. These functions used to hand-derive
// an approximation via hasTag() checks; that copy silently drifted from the engine's real pool membership
// more than once (confirmed missing: channeled_dmg_additional, sentry_dmg_additional, ailment_dmg_inc,
// ranged_dmg_inc, dmg_max_additional, dmg_min_additional, at_center_dmg_additional, and others — each
// correctly affecting DPS with no breakdown source to show for it). `?? []` only matters for an
// old/cached payload from before these fields existed; any current backend always populates them.
// Minion mode is unrelated (a single fixed `minion_*` key, no tag-gating) and stays hand-written.
function genericIncKeys(offense: OffenseResult, minion = false): string[] {
  if (minion) return ['minion_dmg_inc']
  return offense.generic_inc_keys ?? []
}

function typeIncKeys(offense: OffenseResult, dtype: string, minion = false): string[] {
  if (minion) return [`minion_${dtype}_dmg_inc`]
  return offense.type_inc_keys?.[dtype] ?? []
}

function genericAddKeys(offense: OffenseResult, minion = false): string[] {
  if (minion) return ['minion_dmg_additional']
  return offense.generic_add_keys ?? []
}

function typeAddKeys(offense: OffenseResult, dtype: string, minion = false): string[] {
  if (minion) return [`minion_${dtype}_dmg_additional`]
  return offense.type_add_keys?.[dtype] ?? []
}

function critDmgKeys(offense: OffenseResult): string[] {
  return offense.crit_dmg_keys ?? []
}

// Small kind tag next to a row's name — "hit" rows (the common case) get no tag; "true" (Mercury Baptism /
// Spell Ripple) and "dot" (Mind Control / Path of Flames) rows are add-ons with no hit form of their own, so a
// tag makes that legible at a glance instead of relying on the name suffix alone.
const ROW_KIND_TAG: Record<string, { label: string; color: string }> = {
  true: { label: 'TRUE', color: '#b090e0' },
  dot: { label: 'DOT', color: '#5ecab0' },
}

function DamageBreakdownTable({ offense, minion = false }: { offense: OffenseResult; minion?: boolean }) {
  const totalDps = offense.total_dps_vs_target
  // Levels beyond a skill's native cap multiply its whole damage output, so present that factor in the
  // All-Types Additional bucket alongside the other universal damage multipliers rather than as a detached
  // line above the damage table. Per-type columns remain type-specific only.
  const aboveMaxLevelMult = offense.above_max_mult ?? 1
  const totalGenericAdd = offense.generic_add * aboveMaxLevelMult
  const aboveMaxLevelSources = offense.level_summary?.above_max_sources ?? []
  const aboveMaxDisplaySources: Collected[] = aboveMaxLevelSources.map(levelSource => ({
    statKey: levelSource.stat,
    statName: `${levelSource.levels >= 0 ? '+' : ''}${levelSource.levels} ${levelSource.stat.replace(/_skill_level$/, ' Skill Level').replace(/_/g, ' ')}`,
    unit: '',
    source_type: levelSource.source_type,
    label: levelSource.label,
    text: levelSource.text,
    source_name: levelSource.source_name,
    amount: levelSource.levels,
    points: 1,
    slot: null,
    scope: null,
    displayValue: `×${dec(levelSource.multiplier)}`,
  }))

  // Only forms that deal DIRECT damage belong in this table / the "All forms (combined)" view — NYI, buff, and
  // can't-activate forms (a minion's Empower / locked Ultimate) are excluded here (they're still selectable in
  // the Form dropdown, where selecting one shows its effect). This is what makes the combined page show only
  // real contributors.
  // Engine-owned breakdown rows (backend/engine/offense.py DamageRow) — ALREADY fully delivered (cast/tangle/
  // spell-burst/multistrike multiplier applied) and ALREADY split per damage type post-mitigation. A pure
  // render of what the backend emits — nothing here is multiplied or re-derived. `displayOffense` has already
  // narrowed both hit_forms and damage_rows when a single form is selected, so no form-matching is needed here.
  const rows = (offense.damage_rows ?? []).filter(r => !(r.nyi?.length))
  // A row's source form, if any. `form_index` — never `name` — is the engine's stable join key back to
  // hit_forms (names are not guaranteed unique). kind="true"/"dot" rows carry -1 and have no form.
  const formFor = (r: DamageRow) => { const i = r.form_index ?? -1; return i >= 0 ? offense.hit_forms[i] : undefined }
  // Percentages only mean something when more than one row shares the denominator.
  const multiRow = rows.length > 1

  // Per-dtype DPS total across all rows (already post-mitigation — a straight sum, not a re-derived ratio).
  const dtypeDpsTotal: Record<string, number> = {}
  for (const dtype of ALL_DTYPES) {
    dtypeDpsTotal[dtype] = rows.reduce((sum, row) => sum + (row.dps_by_type_vs_target[dtype] ?? 0), 0)
  }

  // Shared cell styles. Tight font/padding so all six damage-type columns (incl. Erosion) fit the
  // left column without overflowing into the middle column.
  const thSt: React.CSSProperties = { textAlign: 'right', fontSize: 12, color: '#888', fontWeight: 600, paddingBottom: 3, paddingLeft: 2, paddingRight: 2, whiteSpace: 'nowrap' }
  const td:   React.CSSProperties = { textAlign: 'right', fontSize: 12, fontVariantNumeric: 'tabular-nums', paddingLeft: 2, paddingRight: 2, color: '#e0e0e0', whiteSpace: 'nowrap' }
  const tdLbl: React.CSSProperties = { textAlign: 'left', fontSize: 12, color: '#888', paddingRight: 6, whiteSpace: 'nowrap' }
  const tdDim: React.CSSProperties = { ...td, color: '#444' }
  const tdSub: React.CSSProperties = { ...tdLbl, color: '#666' }

  // Mini formulas shown dim next to each breakdown title (so the math is verifiable). Flat-damage build-up
  // differs for spells (intrinsic base + added×effectiveness) vs attacks (weapon base × gear + added).
  const addedFormula = hasTag(offense, 'spell') ? 'Skill Base + Added × Effectiveness' : 'Weapon Base × (1 + Gear) + Added'

  return (
    <div>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
        <thead>
          <tr>
            <th style={{ ...thSt, textAlign: 'left', color: '#555' }}></th>
            <th style={{ ...thSt, color: '#aaa' }}>All Types</th>
            {ALL_DTYPES.map(d => (
              <th key={d} style={{ ...thSt, color: DTYPE_COLOR[d] }}>{DTYPE_LABEL[d]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {/* ── Flat damage ── */}
          <tr>
            <td style={tdLbl}>Added Min</td>
            <td style={tdDim}>—</td>
            {ALL_DTYPES.map(d => {
              const v = offense.flat_dmg_min[d] ?? 0
              const base = offense.base_dmg_min[d] ?? 0
              return <td key={d} style={v > 0 ? td : tdDim}>
                {v > 0 ? <Breakdown title={`Added Min — ${DTYPE_LABEL[d]}`} keys={flatMinKeys(d, offense, minion)} total={v} formula={addedFormula}
                  extra={base > 0 ? [{ value: fmtNum(base), stat: 'Base damage', source: 'Baseline', sourceName: offense.skill_name }] : undefined}>{fmtNum(v)}</Breakdown> : fmtNum(v)}
              </td>
            })}
          </tr>
          <tr>
            <td style={tdLbl}>Added Max</td>
            <td style={tdDim}>—</td>
            {ALL_DTYPES.map(d => {
              const v = offense.flat_dmg_max[d] ?? 0
              const base = offense.base_dmg_max[d] ?? 0
              return <td key={d} style={v > 0 ? td : tdDim}>
                {v > 0 ? <Breakdown title={`Added Max — ${DTYPE_LABEL[d]}`} keys={flatMaxKeys(d, offense, minion)} total={v} formula={addedFormula}
                  extra={base > 0 ? [{ value: fmtNum(base), stat: 'Base damage', source: 'Baseline', sourceName: offense.skill_name }] : undefined}>{fmtNum(v)}</Breakdown> : fmtNum(v)}
              </td>
            })}
          </tr>
          {/* ── Multipliers: "All Types" = the catch-all bucket (generic + skill-tag-scoped mods the
               skill qualifies for, e.g. additional attack/area/spell damage); per-type columns show
               ONLY that damage type's specific additional. Empty = the identity (0% / ×1.00), not a
               dash — a type with no specific modifier reads ×1.00. ── */}
          <tr>
            <td style={tdLbl}>Total Increased</td>
            <td style={td}><Breakdown title="Total Increased — All Types" keys={genericIncKeys(offense, minion)} total={offense.generic_inc} totalUnit="%" formula="Σ Increased %">{(offense.generic_inc * 100).toFixed(0)}%</Breakdown></td>
            {ALL_DTYPES.map(d => {
              // Specific = this type's increase beyond the generic (catch-all) bucket. Types the skill
              // doesn't deal have no entry → treated as generic-only → 0% specific.
              const specific = Math.max(0, (offense.type_inc[d] ?? offense.generic_inc) - offense.generic_inc)
              const show = specific >= 0.005
              const txt = `${(specific * 100).toFixed(0)}%`
              return <td key={d} style={show ? td : tdDim}>
                {show ? <Breakdown title={`Total Increased — ${DTYPE_LABEL[d]}`} keys={typeIncKeys(offense, d, minion)} total={specific} totalUnit="%" formula="Σ this type's Increased %">{txt}</Breakdown> : txt}
              </td>
            })}
          </tr>
          <tr>
            <td style={tdLbl}>Total Additional</td>
            <td style={td}><Breakdown title="Total Additional — All Types" keys={genericAddKeys(offense, minion)} total={totalGenericAdd} totalUnit="×" formula={aboveMaxLevelMult > 1 ? 'Π (1 + Additional) × Above-Max Skill-Level Multiplier' : 'Π (1 + Additional)'}
              extra={(() => {
                const rows: Array<{ value: string; stat: string; source: string; sourceName: string }> = []
                if (offense.main_stat_damage_bonus > 0) rows.push({ value: `×${dec(1 + offense.main_stat_damage_bonus)}`, stat: 'Additional Damage', source: 'Main Stat', sourceName: `${offense.main_stats.join(' + ')} Damage Bonus (+${dec(offense.main_stat_damage_bonus * 100)}%)` })
                // A skill's own intrinsic additional-damage mechanic (Rapid Advance per-stack, Fervor …) is a
                // real dmg_additional source now — it shows up on its own via `keys={genericAddKeys(...)}`
                // above (source_type "skill", label "Skill Intrinsic"), same as any other additional-damage
                // source. No separate extra row needed for it here (only Main Stat, which deliberately stays
                // its own standalone pool outside dmg_additional).
                return rows.length ? rows : undefined
              })()} displaySources={aboveMaxDisplaySources}>×{dec(totalGenericAdd)}</Breakdown></td>
            {ALL_DTYPES.map(d => {
              // Specific = type_add factored over the generic bucket. Types the skill doesn't deal have
              // no entry → ×1.00 (not 1/generic, which would show a phantom multiplier on empty types).
              const specificAdd = offense.type_add[d] !== undefined
                ? offense.type_add[d] / (offense.generic_add || 1)
                : 1
              const show = Math.abs(specificAdd - 1) >= 0.005
              const txt = `×${dec(specificAdd)}`
              return <td key={d} style={show ? td : tdDim}>
                {show ? <Breakdown title={`Total Additional — ${DTYPE_LABEL[d]}`} keys={typeAddKeys(offense, d, minion)} total={specificAdd} totalUnit="×" formula="Π (1 + Additional)">{txt}</Breakdown> : txt}
              </td>
            })}
          </tr>
          {/* Main-stat Damage Bonus (0.5%/point) is part of Total Additional above — shown as a source inside that
              breakdown (not its own row), since it's one cumulative additional multiplier, not a separate pool. */}

          {/* ── Enemy Multiplier: the cumulative outgoing multiplier the TARGET applies PER TYPE — armor/resist
               mitigation × enemy vulnerability (Paralysis/Numbed/Frostbite/Infiltration/curses). There is NO
               meaningful "All Types" aggregate here (unlike Increased/Additional, enemy mitigation+vulnerability
               is inherently per-type), so that cell is dashed — the real values live in the per-type columns. ── */}
          {offense.enemy_mult_by_type && Object.keys(offense.enemy_mult_by_type).length > 0 && (
            <tr>
              <td style={tdLbl}>Enemy Multiplier</td>
              <td style={tdDim}>—</td>
              {ALL_DTYPES.map(d => {
                const m = offense.enemy_mult_by_type?.[d]
                if (m === undefined) return <td key={d} style={tdDim}>—</td>
                // Both halves come straight from the engine now — no back-solve. vk is the ordered stat-key
                // list the engine actually consulted (enemy_vuln_sources_by_type); mitigation is the engine's
                // own armour/resist half (target_mitigation_by_type), not m ÷ Π(vuln).
                const vk = offense.enemy_vuln_sources_by_type?.[d] ?? []
                const mitigation = offense.target_mitigation_by_type?.[d] ?? m
                const afflictionTaken = vk.includes('affliction_dot_taken') ? (offense.affliction?.dot_taken ?? 0) : 0
                const multiplierKeys = afflictionTaken > 0 ? vk.filter(k => k !== 'affliction_dot_taken') : vk
                const multiplierSources: Collected[] | undefined = afflictionTaken > 0 ? [{
                  statKey: 'affliction_dot_taken', statName: 'Affliction DoT Damage Taken', unit: '×',
                  source_type: 'condition', label: 'Enemy', text: 'Enemy Affliction', source_name: 'Affliction',
                  amount: afflictionTaken, points: 1, slot: null, scope: null,
                  displayValue: `×${dec(1 + afflictionTaken)}`,
                }] : undefined
                return <td key={d} style={td}>
                  <Breakdown title={`Enemy Multiplier — ${DTYPE_LABEL[d]}`} keys={multiplierKeys} total={m} totalUnit="×"
                    formula="Target Mitigation × Π(1 + enemy vulnerability)"
                    extra={[{ value: `×${dec(mitigation)}`, stat: 'Target Mitigation', source: 'Target', sourceName: '(1 − armour) × (1 − resistance)' }]}
                    displaySources={multiplierSources}>
                    ×{dec(m)}
                  </Breakdown>
                </td>
              })}
            </tr>
          )}

          {/* ── Per damage row (engine-owned DamageRow — mirrors hit_forms 1:1 for kind="hit", plus any
               kind="true" true-damage add-ons like Mercury Baptism / Spell Ripple that have no hit form of
               their own). NYI rows are excluded above. ── */}
          {rows.map(row => {
            const form = formFor(row)
            const hasHitRange = row.kind === 'hit'
            const formMin = ALL_DTYPES.reduce((s, d) => s + (row.hit_min_by_type[d] ?? 0), 0)
            const formMax = ALL_DTYPES.reduce((s, d) => s + (row.hit_max_by_type[d] ?? 0), 0)
            // Blank on a single row: it's trivially 100% of itself, and under a single-form selection the
            // totals have been rescaled to that form, so the engine's whole-skill pct would be a different
            // denominator than the one on screen.
            const formPct = multiRow ? `${row.pct_of_total.toFixed(0)}%` : ''
            return (
              <React.Fragment key={`${row.kind}-${row.name}`}>
                {/* Each row is its own visually-separated area (border + faint background) so multi-form
                    skills (e.g. Icebound Beam: Cold Beam + Icy Blade) and true-damage add-ons (Mercury Baptism)
                    read as distinct damage sources. */}
                <tr>
                  {/* Row name only — no full-row banner. A neutral separator line divides rows; the name keeps
                      its own colour to mark it as a distinct damage source. */}
                  <td colSpan={7} style={{
                    paddingTop: 6, paddingBottom: 4, marginTop: 4, fontSize: 13, color: '#e0d0a0', fontWeight: 700,
                    borderTop: multiRow ? '1px solid rgba(255,255,255,0.10)' : undefined,
                  }}>
                    {row.name}
                    {ROW_KIND_TAG[row.kind] && (
                      <span style={{
                        fontSize: 9, fontWeight: 700, color: ROW_KIND_TAG[row.kind].color, marginLeft: 8,
                        border: `1px solid ${ROW_KIND_TAG[row.kind].color}66`, borderRadius: 3, padding: '1px 5px',
                        background: 'rgba(255,255,255,0.05)', verticalAlign: 'middle',
                      }}>
                        {ROW_KIND_TAG[row.kind].label}
                      </span>
                    )}
                    {form && form.proc_chance < 1.0 && (
                      <span style={{ color: '#666', fontWeight: 400, marginLeft: 6 }}>
                        {(form.proc_chance * 100).toFixed(0)}% chance
                      </span>
                    )}
                    {/* Per-form rate lives in the Hit Rate box now, not here. Shotgun details live in the
                        Shotgunning box. The damage table stays purely about damage. */}
                  </td>
                </tr>
                <tr>
                  <td style={tdLbl}>Hit Range</td>
                  <td style={td}>{hasHitRange ? `${fmtNum(formMin)}–${fmtNum(formMax)}` : '—'}</td>
                  {ALL_DTYPES.map(d => {
                    const mn = row.hit_min_by_type[d] ?? 0
                    const mx = row.hit_max_by_type[d] ?? 0
                    return <td key={d} style={mn > 0 || mx > 0 ? td : tdDim}>
                      {mn > 0 || mx > 0 ? `${fmtNum(mn)}–${fmtNum(mx)}` : '—'}
                    </td>
                  })}
                </tr>
                {/* Steep Strike's own additional-damage multiplier (e.g. Berserking Blade Rampage's skill-
                    area share) is FORM-SCOPED — it applies only to this one form, never the skill's other
                    forms, so it's excluded from the generic/per-type Total Additional panels above and
                    shown here instead, next to the one form it actually affects. */}
                {form?.proc_stat_key === 'steep_strike_chance' && Math.abs(offense.steep_strike_additional_dmg ?? 0) >= 0.005 && (
                  <tr>
                    <td style={tdLbl}>Additional Damage</td>
                    <td style={td}>
                      <Breakdown title="Additional Steep Strike Damage" keys={['steep_strike_additional_dmg']}
                        total={offense.steep_strike_additional_dmg} totalUnit="%"
                        formula="Σ Additional Steep Strike Damage — applies ONLY to this form">
                        {fmtSignedPct(offense.steep_strike_additional_dmg ?? 0)}
                      </Breakdown>
                    </td>
                    {ALL_DTYPES.map(d => <td key={d} style={tdDim}>—</td>)}
                  </tr>
                )}
                <tr>
                  <td style={tdLbl}>DPS</td>
                  <td style={{ ...td, color: '#f0c070' }}>{fmtNum(row.dps_vs_target_final)}</td>
                  {ALL_DTYPES.map(d => {
                    const dtypeDps = row.dps_by_type_vs_target[d] ?? 0
                    return <td key={d} style={dtypeDps > 0 ? td : tdDim}>
                      {dtypeDps > 0 ? fmtNum(dtypeDps) : '—'}
                    </td>
                  })}
                </tr>
                <tr>
                  <td style={tdSub}>% of Total</td>
                  {/* "All Types" is the whole, so its own % is trivially 100% — show the row's SHARE only when
                      there are multiple rows (where it's informative); blank it for a single row. */}
                  <td style={{ ...td, color: '#aaa' }}>{multiRow ? formPct : ''}</td>
                  {ALL_DTYPES.map(d => {
                    const dtypeDps = row.dps_by_type_vs_target[d] ?? 0
                    const pct = totalDps > 0 && dtypeDps > 0 ? `${(dtypeDps / totalDps * 100).toFixed(0)}%` : '—'
                    return <td key={d} style={{ ...td, color: dtypeDps > 0 ? '#888' : '#444' }}>{pct}</td>
                  })}
                </tr>
              </React.Fragment>
            )
          })}

          {/* ── Type contribution summary ── */}
          <tr><td colSpan={7} style={{ paddingTop: 6 }} /></tr>
          <tr>
            <td style={{ ...tdLbl, color: '#666', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              Type Contribution
            </td>
            {/* "All Types" contribution is always 100% (it's the sum) — meaningless, so leave it blank. */}
            <td style={td}></td>
            {ALL_DTYPES.map(d => {
              const dtypeDps = dtypeDpsTotal[d] ?? 0
              const pct = totalDps > 0 && dtypeDps > 0 ? `${(dtypeDps / totalDps * 100).toFixed(0)}%` : '—'
              return <td key={d} style={dtypeDps > 0 ? { ...td, color: DTYPE_COLOR[d] } : tdDim}>{pct}</td>
            })}
          </tr>
        </tbody>
      </table>
    </div>
  )
}

// ── Offense panels ────────────────────────────────────────────────────────────

const AMBER = '#c87820'
const SKYBLUE = '#3a86c8'
const GREY = '#555'

// Mechanic scaffolding: skills tagged with one of these get a dedicated box. The modeled mechanics (Tangle,
// Spell Burst, Channeled) render their real boxes from offense data above; these are the not-yet-modeled ones —
// each shows a small "modeling pending" stub so filling it in later is just swapping the body for real data.
// Gated on skill_tags so only relevant skills surface a stub (mirrors how the real boxes gate on their data).
const MECH_STUBS: { label: string; tag: string; note: string }[] = [
  { label: 'Combo', tag: 'combo', note: 'Combo-stage scaling, stage gain/loss, and finisher hits are not modeled yet.' },
  { label: 'Demolisher Charges', tag: 'demolisher', note: 'Demolisher charge generation, cap, and consumption are not modeled yet.' },
  { label: 'Barrage', tag: 'barrage', note: 'Barrage wave count and release cadence are not modeled yet.' },
]

// Wrapper for each box in the offense grid. Just a block — the MasonryGrid handles columns/placement.
function GridBox({ children }: { children: React.ReactNode }) {
  return <div>{children}</div>
}

function sameBuckets(a: number[][], b: number[][]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i].length !== b[i].length) return false
    for (let j = 0; j < a[i].length; j++) if (a[i][j] !== b[i][j]) return false
  }
  return true
}

// Row-major masonry: keeps source order across the top row (Hit Rate → Crit → Skill Effects fill columns
// 0..N-1), then drops each remaining box into whichever column is currently shortest (measured heights) so the
// vertical gaps fill in. Column count derives purely from container width / columnWidth (no hard cap); each
// column is capped at columnMax so boxes don't sprawl on very wide screens. Empty children are dropped.
function MasonryGrid({ children, columnWidth = 220, columnMax = 340, gap = 6 }: {
  children: React.ReactNode; columnWidth?: number; columnMax?: number; gap?: number
}) {
  const items = React.Children.toArray(children)
  const wrapRef = useRef<HTMLDivElement>(null)
  const itemRefs = useRef<Array<HTMLDivElement | null>>([])
  const [cols, setCols] = useState(1)
  const [buckets, setBuckets] = useState<number[][]>([])

  useLayoutEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const compute = () => setCols(Math.max(1, Math.floor((el.clientWidth + gap) / (columnWidth + gap))))
    compute()
    const ro = new ResizeObserver(compute)
    ro.observe(el)
    return () => ro.disconnect()
  }, [columnWidth, gap])

  // Re-measure each render; bail (same ref) when the layout is unchanged so we don't loop.
  useLayoutEffect(() => {
    const heights = new Array(cols).fill(0)
    const next: number[][] = Array.from({ length: cols }, () => [])
    items.forEach((_, i) => {
      let c: number
      if (i < cols) c = i                                   // first row: keep source order across the columns
      else { c = 0; for (let k = 1; k < cols; k++) if (heights[k] < heights[c]) c = k }  // then shortest column
      next[c].push(i)
      heights[c] += (itemRefs.current[i]?.offsetHeight ?? 0) + gap
    })
    setBuckets(prev => sameBuckets(prev, next) ? prev : next)
  })

  // Fallback distribution (round-robin) until heights are measured / when cols changes — also guarantees the
  // first row stays in source order (i < cols → column i).
  const valid = buckets.length === cols && buckets.reduce((s, c) => s + c.length, 0) === items.length
  const layout = valid ? buckets : (() => {
    const b: number[][] = Array.from({ length: cols }, () => [])
    items.forEach((_, i) => b[i % cols].push(i))
    return b
  })()

  return (
    <div ref={wrapRef} style={{ display: 'flex', gap, alignItems: 'flex-start', justifyContent: 'flex-start' }}>
      {layout.map((col, ci) => (
        <div key={ci} style={{ flex: '1 1 0', minWidth: 0, maxWidth: columnMax, display: 'flex', flexDirection: 'column' }}>
          {col.map(i => (
            <div key={i} ref={el => { itemRefs.current[i] = el }}>{items[i]}</div>
          ))}
        </div>
      ))}
    </div>
  )
}

// A grey "modeling pending" box for an unimplemented mechanic — collapsed by default to stay out of the way.
function MechanicStubPanel({ label, note }: { label: string; note: string }) {
  return (
    <StatPanel title={label} accent={GREY} defaultCollapsed>
      <div style={{ fontSize: 10, color: '#777' }}>
        {note} <span style={{ color: '#c8645a' }}>(NYI)</span>
      </div>
    </StatPanel>
  )
}

// Non-hit skills (passives / empower-style buffs) have no hit-DPS offense yet. Surface a Skill-Viewer
// foundation with the mechanics we intend to model, marked NYI so nothing reads as silently missing.
// Tailored by slot kind: passives (6-9) → reservation/aura/AoE; active buffs → empower effect/duration/cooldown.
function _curseDebuffLabel(statKey: string | null): string {
  if (!statKey) return 'Damage taken'
  if (statKey === 'hit_curse_taken') return 'Hit Damage taken'
  const t = statKey.replace('_curse_taken', '')
  return `${t.charAt(0).toUpperCase()}${t.slice(1)} Damage taken`
}

// Reservation (Sealed Mana/Life) row with the full per-source breakdown — used by the foundation panel
// AND the Origin of Spirit Magus box (a magus's 20% seal belongs with its origin display).
function SealReservationRow({ reservation }: { reservation: ReservationSummary }) {
  const baseSeal = reservation.base_fraction * reservation.pool_max
  const poolLabel = reservation.pool === 'life' ? 'Max Life' : 'Max Mana'
  const fmtPctSigned = (v: number) => `${v > 0 ? '+' : ''}${dec((v * 100))}%`
  // Increased and additional comp are SEPARATE multiplicative pools. Show each per-support source under its
  // pool, plus a "Global (talents/gear)" row per pool for the slice not coming from a support, so the
  // breakdown reconciles with the total: Base × Π(Mult) ÷ ((1+Σinc) × (1+Σadd)).
  const supInc = reservation.comp_sources.filter(c => c.kind === 'increased').reduce((a, c) => a + c.value, 0)
  const supAdd = reservation.comp_sources.filter(c => c.kind === 'additional').reduce((a, c) => a + c.value, 0)
  const globalInc = reservation.comp_increased - supInc
  const globalAdd = reservation.comp_additional - supAdd
  const extra = [
    { value: fmtNum(baseSeal), stat: 'Base seal', source: 'Skill', sourceName: `${(reservation.base_fraction * 100).toFixed(0)}% of ${poolLabel}` },
    ...reservation.support_mults.map(m => ({ value: `×${dec(m.mult)}`, stat: 'Mana Multiplier', source: 'Support', sourceName: m.name })),
    ...reservation.comp_sources.map(c => ({
      value: fmtPctSigned(c.value),
      stat: c.kind === 'additional' ? 'Additional Sealed Mana Comp.' : 'Increased Sealed Mana Comp.',
      source: 'Support', sourceName: c.label,
    })),
  ]
  // Global Sealed Mana Compensation (talents/gear, i.e. not from a support) — shown as a real per-source
  // breakdown over the comp stats instead of one lumped "Talents / Gear" row.
  const compSections = ((Math.abs(globalInc) > 1e-9 || Math.abs(globalAdd) > 1e-9)
    ? [{ label: 'Global Sealed Mana Compensation', keys: ['sealed_mana_compensation_inc', 'sealed_mana_compensation_additional'] }]
    : [])
  // Display the seal as a PERCENT of the pool by default (owner preference, 2026-08-11); the flat total
  // stays on hover — the popover's "Total" line shows the absolute amount.
  const sealPct = reservation.pool_max > 0 ? (reservation.amount / reservation.pool_max) * 100 : 0
  return (
    <Row label={`Reservation — Sealed ${reservation.pool === 'life' ? 'Life' : 'Mana'}`} breakdown={{
      title: `Sealed ${reservation.pool === 'life' ? 'Life' : 'Mana'}`, keys: [], total: reservation.amount, totalUnit: '',
      formula: 'Base × Π(Mana Multiplier) ÷ ((1 + Σ increased) × (1 + Σ additional)) Sealed Mana Compensation',
      extra: [
        ...extra,
        ...(reservation.pool_max > 0
          ? [{ value: `${dec(sealPct)}%`, stat: `Share of ${poolLabel}`, source: '', sourceName: `${fmtNum(reservation.amount)} of ${fmtNum(reservation.pool_max)}` }]
          : []),
      ],
      sections: compSections,
    }}>{reservation.pool_max > 0 ? `${dec(sealPct)}%` : fmtNum(reservation.amount)}</Row>
  )
}

// Origin grant value formatting: raw % / flat numbers straight from the engine payload.
const fmtOriginVal = (g: OriginGrant) =>
  `${g.value >= 0 ? '+' : ''}${dec(g.value)}${g.unit === 'pct' ? '%' : ''}`

// ── Origin of Spirit Magus box ── a grid box beside Spirit Magi (Minion), shown whenever the selected
// skill is a magus that grants an origin. Renders the engine's origin_summary entry verbatim: the
// Origin Effect factor, the magus's seal reservation (full source breakdown), each grant as its own
// row (base × factor popover), and the magnificent supports' added effects attributed by support.
function OriginBox({ origin, reservation }: { origin: OriginSkillSummary; reservation?: ReservationSummary | null }) {
  const secHeader: React.CSSProperties = { fontSize: 10, color: '#777', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }
  return (
    <StatPanel title="Origin of Spirit Magus" accent="#7fb0e0"
      info="Buff effects granted to YOU by this Spirit Magus summon (the magus's own damage is separate). Magnitudes shown already include your Origin of Spirit Magus Effect scaling. Values come from the skill data and aren't confirmed in-game yet (see the Verification Database).">
      <Row label="Origin Effect" breakdown={{
        title: `Origin of Spirit Magus Effect — ${origin.skill_name}`,
        keys: ['spirit_magi_origin_effect_inc', 'spirit_magi_origin_effect_additional'],
        total: origin.factor - 1, totalUnit: '%',
        formula: "(1 + Σ Increased + this skill's own support share) × (1 + Additional) — scales every grant below",
      }}>×{dec(origin.factor)}</Row>
      {reservation && <SealReservationRow reservation={reservation} />}
      <div style={secHeader}>Grants ({origin.origin_name} — Lv {origin.level})</div>
      {origin.grants.map((g, i) => (
        <Row key={i} label={g.label} breakdown={{
          title: `${g.label} — ${origin.origin_name}`, keys: [],
          total: g.unit === 'pct' ? g.value / 100 : g.value, totalUnit: g.unit === 'pct' ? '%' : '',
          formula: 'Skill-data magnitude × Origin Effect'
            + (g.clamp != null ? ` (clamped at ${dec(g.clamp)}%)` : ''),
          extra: [
            { value: `${g.base >= 0 ? '+' : ''}${dec(g.base)}${g.unit === 'pct' ? '%' : ''}`, stat: 'Base', source: 'Skill', sourceName: origin.skill_name },
            ...(Math.abs(origin.factor - 1) > 1e-9
              ? [{ value: `×${dec(origin.factor)}`, stat: 'Origin Effect', source: '', sourceName: '' }] : []),
          ],
        }}>{fmtOriginVal(g)}</Row>
      ))}
      {origin.added.length > 0 && (
        <>
          <div style={secHeader}>Added by supports</div>
          {origin.added.map((g, i) => (
            <Row key={i} label={g.label} breakdown={{
              title: `${g.label} — Origin of Spirit Magus additional effect`, keys: [],
              total: g.unit === 'pct' ? g.value / 100 : g.value, totalUnit: g.unit === 'pct' ? '%' : '',
              formula: 'Support roll-tier midpoint × Origin Effect'
                + (g.clamp != null ? ` (clamped at ${dec(g.clamp)}%)` : ''),
              extra: [
                { value: `${g.base >= 0 ? '+' : ''}${dec(g.base)}${g.unit === 'pct' ? '%' : ''}`, stat: 'Base', source: 'Support', sourceName: g.support_name ?? '' },
                ...(Math.abs(origin.factor - 1) > 1e-9
                  ? [{ value: `×${dec(origin.factor)}`, stat: 'Origin Effect', source: '', sourceName: '' }] : []),
              ],
            }}>{fmtOriginVal(g)}</Row>
          ))}
        </>
      )}
    </StatPanel>
  )
}

function SkillFoundationPanel({ slot, skill, aura, reservation, curse, curseMeta, empower, elixir }: { slot: number; skill: EquippedSkill; aura?: AuraSummary | null; reservation?: ReservationSummary | null; curse?: CurseSummary | null; curseMeta?: CurseMeta | null; empower?: EmpowerSummary | null; elixir?: ElixirSummary | null }) {
  const ctx = useContext(BreakdownCtx)
  const conditionState = useBuildStore(s => s.conditionState)
  const setConditionState = useBuildStore(s => s.setConditionState)
  const isPassive = skill.slot >= 6
  // A disabled buff skill (aura/empower/elixir/curse) is still shown — its stats render greyed with a "Disabled"
  // banner so the user sees what it WOULD grant — but the engine applies nothing (handled backend-side).
  const disabled = (aura?.enabled === false) || (empower?.enabled === false)
    || (elixir?.enabled === false) || (curse?.enabled === false)
  const rows = (isPassive
    ? ['Reservation (Sealing)', 'Aura / Magus / Focus Effect', 'Area of Effect']
    : ['Empower Effect', 'Skill Duration', 'Cooldown', 'Area of Effect']
  ).filter(r => !(reservation && r === 'Reservation (Sealing)'))   // real seal row shown below when modeled
  const statMapName = (stat: string) => ctx?.statMap?.[stat]?.display_name ?? stat
  const fmtGrant = (stat: string, amt: number) =>
    /_flat$/.test(stat) ? fmtNum(amt) : fmtPct(amt)
  // Same as fmtGrant but with the source-breakdown's up-to-2-decimal percent precision (fmtPct rounds to a
  // whole percent, which is right for the always-visible grant line but loses precision inside the hover).
  const fmtGrant2 = (stat: string, amt: number) =>
    /_flat$/.test(stat) ? fmtNum(amt) : `${dec(amt * 100)}%`
  return (
    <StatPanel title={`${slotLabel(slot)} — ${skill.name} (Level ${skill.level})`} accent={disabled ? '#777' : AMBER}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 6 }}>
        {skill.skill_tags?.map(t => <span key={t} style={{ fontSize: 9, color: '#888', background: '#1a1a2e', borderRadius: 3, padding: '1px 5px' }}>{t}</span>)}
      </div>
      {disabled && (
        <div style={{ fontSize: 11, color: '#d09a4a', background: 'rgba(208,154,74,0.12)', border: '1px solid rgba(208,154,74,0.35)', borderRadius: 4, padding: '4px 8px', marginBottom: 6 }}>
          ⊘ Disabled — stats shown for reference; not applied to your build.
        </div>
      )}
      <div style={{ fontSize: 10, color: '#777', marginBottom: 4 }}>
        {isPassive ? 'This skill contributes build-wide (no hit DPS of its own).' : 'Buff / utility skill — no hit damage is computed for this slot.'}
      </div>
      <div style={{ opacity: disabled ? 0.5 : 1 }}>
      {reservation && <SealReservationRow reservation={reservation} />}
      {curse ? (
        <>
          {/* Base stats (from the curse skill data) — always shown ("—" when absent), each with a source
              breakdown (the skill base; curse base stats aren't engine-modified yet). */}
          {(() => {
            const bs = curseMeta?.base_stats
            const baseRow = (label: string, raw: number | string | null | undefined, suffix = '') => {
              const has = raw != null && raw !== ''
              const display = has ? `${raw}${suffix}` : '—'
              const n = parseFloat(String(raw))
              return (
                <Row key={label} label={label} breakdown={has ? {
                  title: label, keys: [], total: isNaN(n) ? undefined : n,
                  extra: [{ value: display, stat: 'Base', source: 'Skill', sourceName: curse.curse_name }],
                } : undefined}>{display}</Row>
              )
            }
            return (
              <>
                {baseRow('Mana Cost', bs?.mana_cost)}
                {baseRow('Cast Speed', bs?.cast_speed)}
                {baseRow('Cooldown', bs?.cooldown)}
                {baseRow('Duration', bs?.duration, 's')}
              </>
            )
          })()}
          <Row label="Curse Effect" breakdown={{
            title: 'Curse Effect', keys: ['curse_effect_inc'], total: curse.curse_effect_inc, totalUnit: '%',
            formula: 'Σ increased Curse Effect',
          }}>{fmtPct(curse.curse_effect_inc)}</Row>
          <Row label="Additional Curse Effect" breakdown={{
            title: 'Additional Curse Effect', keys: ['curse_effect_additional'], total: curse.curse_effect_additional,
            totalUnit: '%', formula: 'Π(1 + additional) − 1',
          }}>{fmtPct(curse.curse_effect_additional)}</Row>
          <Row label="Curse Limit" breakdown={{
            title: 'Curse Limit', keys: ['max_curses_flat', 'curse_limit_cap_flat'], total: curse.limit, totalUnit: '',
            formula: '1 + Max Curses (capped by Curse Limit Cap)',
          }}>{`${curse.n_active} / ${curse.limit}`}</Row>
          <div style={{ fontSize: 10, color: '#777', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Debuff applied to enemy</div>
          {curse.modeled ? (() => {
            // Final = Base × (1 + Curse Effect) × (1 + Additional Curse Effect). Show the derivation on hover.
            const extra = [
              { value: `${dec(curse.base_amount * 100)}%`, stat: 'Base', source: 'Curse', sourceName: curse.curse_name },
              ...(curse.curse_effect_inc ? [{ value: `×${dec((1 + curse.curse_effect_inc))}`, stat: 'Curse Effect', source: '', sourceName: `+${dec(curse.curse_effect_inc * 100)}%` }] : []),
              ...(curse.curse_effect_additional ? [{ value: `×${dec((1 + curse.curse_effect_additional))}`, stat: 'Additional Curse Effect', source: '', sourceName: `+${dec(curse.curse_effect_additional * 100)}%` }] : []),
            ]
            return (
              <Row label={_curseDebuffLabel(curse.stat_key)} breakdown={{
                title: _curseDebuffLabel(curse.stat_key), keys: [], total: curse.scaled_amount, totalUnit: '%',
                formula: 'Base × (1 + Curse Effect) × (1 + Additional Curse Effect)', extra,
              }}>{fmtPct(curse.scaled_amount)}{curse.applied ? '' : ' (suppressed)'}</Row>
            )
          })() : <Row label="Debuff" labelColor="#a05a5a">— NYI</Row>}
          {!curse.applied && <div style={{ fontSize: 10, color: '#b08a4a', lineHeight: 1.4, marginTop: 2 }}>Suppressed — over the curse limit. Resolve the conflict on the Conditionals screen.</div>}
          <Row label="Skill Area" labelColor="#555">— NYI</Row>
          {(curseMeta?.nyi?.length ?? 0) > 0 && (
            <>
              <div style={{ fontSize: 10, color: '#a05a5a', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Not yet modeled</div>
              {curseMeta!.nyi.map((t, i) => <div key={i} style={{ fontSize: 10, color: '#7a5a5a', lineHeight: 1.4 }}>{t}</div>)}
            </>
          )}
        </>
      ) : aura ? (
        <>
          <Row label="Aura Effect" breakdown={{
            title: 'Aura Effect', keys: ['aura_effect_inc', 'aura_effect_additional'],
            total: aura.aura_effect_inc, totalUnit: '%',
            formula: '(1 + Σ increased) × (1 + Σ additional) − 1',
          }}>{fmtPct(aura.aura_effect_inc)}</Row>
          {aura.stack_condition && aura.max_stacks ? (() => {
            const key = aura.stack_condition!
            const cur = Number(conditionState[key] ?? 0)
            return (
              <Row label="Buff Stacks">
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="range" min={0} max={aura.max_stacks} value={cur}
                    onChange={e => setConditionState({ ...conditionState, [key]: Number(e.target.value) })}
                    style={{ width: 90 }} />
                  <span style={{ fontSize: 11, color: '#bbb', minWidth: 34, textAlign: 'right' }}>{cur}/{aura.max_stacks}</span>
                </span>
              </Row>
            )
          })() : null}
          <div style={{ fontSize: 10, color: '#777', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Grants (you &amp; allies)</div>
          {aura.granted.length === 0 && <div style={{ fontSize: 11, color: '#555' }}>No modeled buff lines.</div>}
          {aura.granted.map((g, i) => {
            // Final = Base × (1 + Aura Effect). Show that derivation on hover (the Aura Effect pool itself is
            // not scaled — its base IS its final, so only show the multiplier step for the scaled buffs).
            const scaled = !g.is_aura_effect && aura.aura_effect_inc !== 0
            const extra = scaled ? [
              { value: fmtGrant2(g.stat, g.base), stat: 'Base', source: 'Aura', sourceName: aura.name },
              { value: `×${dec((1 + aura.aura_effect_inc))}`, stat: 'Aura Effect', source: '', sourceName: `+${dec(aura.aura_effect_inc * 100)}%` },
            ] : undefined
            return (
              <Row key={i} label={statMapName(g.stat)} breakdown={extra ? {
                title: statMapName(g.stat), keys: [], total: g.amount,
                totalUnit: /_flat$/.test(g.stat) ? '' : '%',
                formula: 'Base × (1 + Aura Effect)', extra,
              } : undefined}>{fmtGrant(g.stat, g.amount)}</Row>
            )
          })}
          {aura.nyi.length > 0 && (
            <>
              <div style={{ fontSize: 10, color: '#a05a5a', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Not yet modeled</div>
              {aura.nyi.map((t, i) => <div key={i} style={{ fontSize: 10, color: '#7a5a5a', lineHeight: 1.4 }}>{t}</div>)}
            </>
          )}
          {(aura.review?.length ?? 0) > 0 && (
            <>
              <div style={{ fontSize: 10, color: '#b08a4a', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Needs manual review (scaling unverified)</div>
              {aura.review!.map((t, i) => <div key={i} style={{ fontSize: 10, color: '#8a7550', lineHeight: 1.4 }}>{t}</div>)}
            </>
          )}
        </>
      ) : empower ? (
        <>
          <Row label="Empower Effect" breakdown={{
            title: 'Empower Effect', keys: ['empower_effect_inc', 'empower_effect_additional'],
            total: empower.empower_effect_inc, totalUnit: '%',
            formula: '(1 + Σ increased) × (1 + Σ additional) − 1',
          }}>{fmtPct(empower.empower_effect_inc)}</Row>
          {empower.stack_condition && empower.max_stacks ? (() => {
            const key = empower.stack_condition!
            const cur = Number(conditionState[key] ?? 0)
            return (
              <Row label="Buff Stacks">
                <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="range" min={0} max={empower.max_stacks} value={cur}
                    onChange={e => setConditionState({ ...conditionState, [key]: Number(e.target.value) })}
                    style={{ width: 90 }} />
                  <span style={{ fontSize: 11, color: '#bbb', minWidth: 34, textAlign: 'right' }}>{cur}/{empower.max_stacks}</span>
                </span>
              </Row>
            )
          })() : null}
          <div style={{ fontSize: 10, color: '#777', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Grants (Euphoria)</div>
          {empower.granted.length === 0 && <div style={{ fontSize: 11, color: '#555' }}>No modeled buff lines.</div>}
          {empower.granted.map((g, i) => {
            // Final = Base × (1 + Empower Effect); show the derivation on hover (the Empower-Effect pool isn't scaled).
            const scaled = !g.is_empower_effect && empower.empower_effect_inc !== 0
            const extra = scaled ? [
              { value: fmtGrant2(g.stat, g.base), stat: 'Base', source: 'Empower', sourceName: empower.name },
              { value: `×${dec((1 + empower.empower_effect_inc))}`, stat: 'Empower Effect', source: '', sourceName: `+${dec(empower.empower_effect_inc * 100)}%` },
            ] : undefined
            return (
              <Row key={i} label={statMapName(g.stat)} breakdown={extra ? {
                title: statMapName(g.stat), keys: [], total: g.amount,
                totalUnit: /_flat$/.test(g.stat) ? '' : '%',
                formula: 'Base × (1 + Empower Effect)', extra,
              } : undefined}>{fmtGrant(g.stat, g.amount)}</Row>
            )
          })}
          {empower.nyi.length > 0 && (
            <>
              <div style={{ fontSize: 10, color: '#a05a5a', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Not yet modeled</div>
              {empower.nyi.map((t, i) => <div key={i} style={{ fontSize: 10, color: '#7a5a5a', lineHeight: 1.4 }}>{t}</div>)}
            </>
          )}
          {(empower.review?.length ?? 0) > 0 && (
            <>
              <div style={{ fontSize: 10, color: '#b08a4a', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Needs manual review (scaling unverified)</div>
              {empower.review!.map((t, i) => <div key={i} style={{ fontSize: 10, color: '#8a7550', lineHeight: 1.4 }}>{t}</div>)}
            </>
          )}
        </>
      ) : elixir ? (
        <>
          <Row label="Total Elixir Effect" breakdown={{
            title: 'Total Elixir Effect', keys: ['elixir_effect_inc', 'elixir_effect_additional'],
            total: elixir.elixir_effect_inc, totalUnit: '%',
            formula: '(1 + Σ increased) × (1 + Σ additional) − 1',
          }}>{floorPct(elixir.elixir_effect_inc)}</Row>
          {/* Timing — display-only (full uptime assumed while enabled). Each carries a source breakdown. */}
          {elixir.duration != null && (() => {
            const base = elixir.base_duration ?? elixir.duration!
            const extra = [{ value: `${dec(base)}s`, stat: 'Base Duration', source: 'Skill', sourceName: elixir.name }]
            return (
              <Row label="Duration" breakdown={{
                title: 'Duration',
                keys: ['skill_effect_duration_inc', 'skill_effect_duration_additional', 'elixir_duration_additional'],
                total: elixir.duration!, totalUnit: 's',
                formula: 'Base × (1 + Skill Duration) × (1 + Additional Duration) × (1 + Elixir Duration)', extra,
              }}>{dec(elixir.duration!)}s</Row>
            )
          })()}
          {elixir.cooldown != null && (
            <Row label="Cooldown" breakdown={{
              title: 'Cooldown', keys: ['cdr_speed_inc'], total: elixir.cooldown, totalUnit: 's',
              formula: 'Base ÷ (1 + Cooldown Recovery Speed)',
              extra: [{ value: `${dec(elixir.base_cooldown ?? elixir.cooldown)}s`, stat: 'Base Cooldown', source: 'Skill', sourceName: elixir.name }],
            }}>{dec(elixir.cooldown)}s</Row>
          )}
          {(elixir.charge_per_second ?? 0) > 0 && (() => {
            const supExtra = (elixir.support_sources ?? [])
              .filter(s => s.kind === 'charge_per_second' && s.value)
              .map(s => ({ value: `+${dec(s.value)}`, stat: 'Charging Progress / s', source: 'Support', sourceName: s.name }))
            return (
              <Row label="Charge / sec" breakdown={{
                title: 'Charging Progress / second', keys: ['elixir_charging_progress_flat'],
                total: elixir.charge_per_second!, totalUnit: '', formula: 'Support gems + global charging pool',
                extra: supExtra,
              }}>{dec(elixir.charge_per_second!)}</Row>
            )
          })()}
          {(elixir.max_charges ?? 0) > 0 && (() => {
            const extra = [{ value: dec(elixir.base_charges ?? elixir.max_charges!), stat: 'Base Charges', source: 'Skill', sourceName: elixir.name },
              ...(elixir.support_sources ?? [])
                .filter(s => s.kind === 'max_charge' && s.value)
                .map(s => ({ value: `+${dec(s.value)}`, stat: 'Max Charges', source: 'Support', sourceName: s.name }))]
            return (
              <Row label="Max Charges" breakdown={{
                title: 'Max Charges', keys: ['max_charge_flat'], total: elixir.max_charges!, totalUnit: '',
                formula: 'Base + global Max Charge + support gems', extra,
              }}>{dec(elixir.max_charges!)}</Row>
            )
          })()}
          {/* Restoration recast cadence (Effective uptime): how long to refill before it can be recast. Charge time
              = charging progress threshold ÷ charge/sec; ∞ when there's no charge generation. */}
          {(elixir.restoration?.length ?? 0) > 0 && (elixir.charge_threshold ?? 0) > 0 && (() => {
            const cps = elixir.charge_per_second ?? 0
            const chargeTime = elixir.charge_regen ?? null
            const sustainable = cps > 0 && chargeTime != null && chargeTime < 1e8
            const recast = elixir.recast ?? null
            return (
              <Row label="Recast (charge time)" labelColor={sustainable ? undefined : '#e0a050'} breakdown={{
                title: 'Recast Cadence', keys: [], total: recast ?? undefined, totalUnit: '',
                formula: 'max(Cooldown, charge time). Charge time = Charge Threshold ÷ Charge/sec. Effective uptime divides Restoration by this.',
                extra: [
                  { value: `${dec(elixir.charge_threshold!)}`, stat: 'Charge Threshold', source: 'Skill', sourceName: 'progress per charge' },
                  { value: cps > 0 ? `÷ ${dec(cps)}/s` : 'no charge gen', stat: 'Charge / sec', source: 'Charging', sourceName: cps > 0 ? `= ${dec(chargeTime!)}s` : 'unsustainable' },
                  { value: `${dec(elixir.cooldown ?? 0)}s`, stat: 'Cooldown', source: 'Skill', sourceName: 'floor' },
                ],
              }}>{sustainable ? `${dec(recast ?? chargeTime!)}s` : '∞ (no charge gen)'}</Row>
            )
          })()}
          {elixir.has_blur && <Row label="Blur" labelColor="#7aa0c0">Active</Row>}
          <div style={{ fontSize: 10, color: '#777', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Grants (full uptime)</div>
          {elixir.granted.length === 0 && (elixir.restoration?.length ?? 0) === 0 && <div style={{ fontSize: 11, color: '#555' }}>No modeled buff lines.</div>}
          {(elixir.restoration ?? []).map((rst, i) => {
            // Restoration tonics grant heal-over-time (modeled in the recovery stage → shown on the Life/Mana
            // panels). base_amount already × Elixir Effect; pct = fraction of Max pool, flat = absolute. Show the
            // PER-SECOND rate over the window by default (people read per-second); the full per-cast value is in
            // the breakdown.
            const poolLabel = rst.pool === 'mana' ? 'Mana' : rst.pool === 'life' ? 'Life' : rst.pool
            const win = rst.window || 1
            const perSec = rst.mode === 'pct' ? `${dec(rst.base_amount * 100 / win)}% Max/s` : `${fmtNum(rst.base_amount / win)}/s`
            const full = rst.mode === 'pct' ? `${dec(rst.base_amount * 100)}% Max` : fmtNum(rst.base_amount)
            return (
              <Row key={`rst${i}`} label={`Restores ${poolLabel}`} labelColor="#5fae79" breakdown={{
                title: `Restores ${poolLabel}`, keys: [], total: rst.base_amount, totalUnit: rst.mode === 'pct' ? '%' : '',
                formula: `${full} over ${dec(win)}s (× Elixir Effect) = ${perSec} during the heal. Sustained recovery (recast-limited in Effective) on the ${poolLabel} panel.`,
                extra: [
                  { value: full, stat: 'Per cast', source: 'Restoration', sourceName: `over ${dec(win)}s` },
                  { value: `${dec(win)}s`, stat: 'Window', source: 'Restoration', sourceName: rst.source },
                ],
              }}>{perSec}</Row>
            )
          })}
          {elixir.granted.map((g, i) => {
            // Final = Base × (1 + Elixir Effect) for scaled buffs; flag stats (Lucky, ES-uninterruptible, ES
            // bypass) carry no_scale and show their base value unchanged. Every grant gets a source breakdown:
            // its Base comes from the elixir skill, plus the Elixir Effect multiplier step when scaled.
            const scaled = !g.no_scale && !g.is_elixir_effect && elixir.elixir_effect_inc !== 0
            const flag = g.no_scale
            const extra = [
              { value: flag ? '✓' : fmtGrant2(g.stat, g.base), stat: 'Base', source: 'Elixir', sourceName: elixir.name },
              ...(scaled ? [{ value: `×${dec((1 + elixir.elixir_effect_inc))}`, stat: 'Elixir Effect', source: '', sourceName: `+${dec(elixir.elixir_effect_inc * 100)}%` }] : []),
            ]
            // Row value is floored (against the player) so it never overstates what the engine uses (e.g. 2.3
            // projectiles → 2). The breakdown Total shows the TRUE value to 2 decimals (2.3) so the user can see
            // how far they are from the next breakpoint.
            return (
              <Row key={i} label={statMapName(g.stat)} breakdown={{
                title: statMapName(g.stat), keys: [], total: flag ? undefined : g.amount,
                totalUnit: /_flat$/.test(g.stat) ? '' : '%',
                formula: flag ? 'Flag (not scaled by Elixir Effect)' : 'Base × (1 + Elixir Effect)', extra,
              }}>{flag ? '✓' : fmtGrantFloor(g.stat, g.amount)}</Row>
            )
          })}
          {elixir.nyi.length > 0 && (
            <>
              <div style={{ fontSize: 10, color: '#a05a5a', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Not yet modeled</div>
              {elixir.nyi.map((t, i) => <div key={i} style={{ fontSize: 10, color: '#7a5a5a', lineHeight: 1.4 }}>{t}</div>)}
            </>
          )}
          {(elixir.review?.length ?? 0) > 0 && (
            <>
              <div style={{ fontSize: 10, color: '#b08a4a', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Needs manual review (scaling unverified)</div>
              {elixir.review!.map((t, i) => <div key={i} style={{ fontSize: 10, color: '#8a7550', lineHeight: 1.4 }}>{t}</div>)}
            </>
          )}
        </>
      ) : (
        rows.map(label => <Row key={label} label={label} labelColor="#555">— NYI</Row>)
      )}
      </div>
    </StatPanel>
  )
}

function WarcryBox({ warcry }: { warcry: WarcrySummary }) {
  return (
    <StatPanel title="Warcry" accent={AMBER}>
      <Row label="Warcry Effect" breakdown={{
        title: 'Warcry Effect', keys: ['warcry_effect_inc', 'warcry_effect_additional'], total: warcry.warcry_effect, totalUnit: '%',
        formula: '(1 + Increased Warcry Effect) × (1 + Additional Warcry Skill Effect) − 1',
      }}>{dec(warcry.warcry_effect * 100)}%</Row>
      <Row label="Warcry Power" breakdown={{
        title: 'Warcry Power', keys: ['warcry_min_targets_flat'], total: warcry.power, totalUnit: '',
        formula: warcry.power_is_manual
          ? 'Manual Power, capped at the current Power Cap'
          : 'min(Power Cap, max(Enemy Count, Minimum Enemies))',
        extra: [
          ...(warcry.power_is_manual
            ? [{ value: dec(warcry.power_selected), stat: 'Manual Power', source: 'Config', sourceName: 'user override' }]
            : [{ value: dec(warcry.power_base), stat: 'Enemy Count', source: 'Target', sourceName: 'Enemy Rarity' }]),
          { value: dec(warcry.power_cap), stat: 'Warcry Power Cap', source: warcry.power_cap > 8 ? 'Core Talent' : 'Baseline', sourceName: warcry.power_cap > 8 ? 'Formless' : 'Base cap' },
        ],
      }}>{dec(warcry.power)}</Row>
      <Row label="Cooldown" breakdown={{
        title: 'Warcry Cooldown', keys: ['cdr_speed_inc', 'warcry_cdr_speed_inc', 'cdr_speed_additional', 'warcry_cdr_speed_additional'], total: warcry.cooldown, totalUnit: ' s',
        formula: 'Base Cooldown ÷ (1 + Increased Cooldown Recovery Speed) ÷ (1 + Additional Cooldown Recovery Speed)',
        extra: [
          { value: `${dec(warcry.base_cooldown)} s`, stat: 'Base Cooldown', source: 'Skill', sourceName: warcry.name },
        ],
      }}>{dec(warcry.cooldown)} s</Row>
      <Row label="Charges" breakdown={{
        title: 'Max Warcry Skill Charges', keys: ['max_warcry_skill_charges_flat'], total: warcry.max_charges, totalUnit: '',
        formula: 'Base Charges + Max Warcry Skill Charges',
        extra: [{ value: dec(warcry.base_charges), stat: 'Base Charges', source: 'Skill', sourceName: warcry.name }],
      }}>{dec(warcry.max_charges)}</Row>
      <Row label="Duration" breakdown={{
        title: 'Warcry Duration', keys: ['duration_inc', 'skill_effect_duration_inc', 'warcry_skill_effect_duration_inc', 'skill_effect_duration_additional', 'warcry_skill_effect_duration_additional'], total: warcry.duration, totalUnit: ' s',
        formula: 'Base Duration × (1 + Increased Duration) × (1 + Additional Skill Effect Duration)',
        extra: [
          { value: `${dec(warcry.base_duration)} s`, stat: 'Base Duration', source: 'Skill', sourceName: warcry.name },
        ],
      }}>{dec(warcry.duration)} s</Row>
      <Row label="Uptime" breakdown={{
        title: 'Warcry Uptime', keys: [], total: warcry.uptime, totalUnit: '%',
        formula: 'min(1, Duration ÷ Cooldown)',
      }}>{dec(warcry.uptime * 100)}%</Row>
      <div style={{ fontSize: 10, color: '#777', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6, marginBottom: 2 }}>Total Contributions</div>
      {warcry.contributions.map((contribution, index) => (
        <Row key={`${contribution.label}-${index}`} label={contribution.label} breakdown={{
          title: contribution.label,
          keys: [],
          total: contribution.amount, totalUnit: contribution.unit === 'pct' ? '%' : contribution.unit,
          formula: contribution.scales_warcry_effect === false
            ? 'Skill level value (not affected by Warcry Effect)'
            : contribution.minimum_amount != null
              ? 'max(Total Contribution Cap, Base Effect × Warcry Power × (1 + Warcry Effect))'
            : contribution.per_stack
              ? 'Base Effect × (1 + Warcry Effect), per Combo Finisher'
              : contribution.per_power
                ? 'Base Effect × Warcry Power × (1 + Warcry Effect)'
                : 'Base Effect × (1 + Warcry Effect)',
          extra: [
            { value: contribution.unit === 'pct'
                ? `${contribution.base >= 0 ? '+' : ''}${dec(contribution.base * 100)}%`
                : dec(contribution.base),
              stat: 'Base Effect', source: 'Skill', sourceName: warcry.name },
            ...(contribution.level_twenty !== null
              ? [{ value: `${dec(contribution.level_one * 100)}% → ${dec(contribution.level_twenty * 100)}%`, stat: 'Level Scaling', source: 'Skill', sourceName: 'Lv1 → Lv20' }]
              : []),
            ...(contribution.per_power
              ? [{ value: dec(warcry.power), stat: 'Warcry Power', source: 'Config', sourceName: warcry.power_is_manual ? 'Manual Override' : 'Derived Power' }]
              : []),
            ...(contribution.scales_warcry_effect === false
              ? []
              : [{ value: `${warcry.warcry_effect >= 0 ? '+' : ''}${dec(warcry.warcry_effect * 100)}%`, stat: 'Total Warcry Effect', source: 'Calculated', sourceName: 'Increased + Additional' }]),
            ...(contribution.per_stack && contribution.max_stacks
              ? [{ value: dec(contribution.max_stacks), stat: 'Maximum Combo Finisher Stacks', source: 'Skill', sourceName: warcry.name }]
              : []),
            ...(contribution.minimum_amount != null
              ? [{ value: `${dec(contribution.minimum_amount * 100)}%`, stat: 'Total Contribution Cap', source: 'Skill', sourceName: warcry.name }]
              : []),
          ],
        }}>{contribution.unit === 'pct'
          ? `${contribution.amount >= 0 ? '+' : ''}${dec(contribution.amount * 100)}%`
          : `${dec(contribution.amount)}${contribution.unit}`}</Row>
      ))}
    </StatPanel>
  )
}

function OffensePanels({ offense, slot, skill, aura, reservation, curse, curseMeta, empower, warcry, elixir, skillCost, origin, minion = false }: { offense: OffenseResult | null; slot: number; skill?: EquippedSkill; aura?: AuraSummary | null; reservation?: ReservationSummary | null; curse?: CurseSummary | null; curseMeta?: CurseMeta | null; empower?: EmpowerSummary | null; warcry?: WarcrySummary | null; elixir?: ElixirSummary | null; skillCost?: SkillCost | null; origin?: OriginSkillSummary | null; minion?: boolean }) {
  // Character-wide stats the Skill Effects box surfaces (projectile speed / penetration / jumps). Per-skill
  // scoping is Phase-2 engine work; for now we show the build-wide totals with their source breakdowns.
  const bdCtx = useContext(BreakdownCtx)
  // `offense.stat_map` is a per-result breakdown source, set ONLY for a computed source that DIVERGES
  // from the player's own global stats (currently: Seething Spirit — see compute.py's
  // `_source_log_stat_map(_spirit_source)`). Preferring it here — over the player's global `bdCtx.statMap`
  // every OTHER offense mode falls back to — is what keeps every breakdown panel in this component
  // (Total Additional, Attack Speed, crit, …) reading the SAME pool the engine actually computed `offense`
  // from, so the row list and the total can never disagree (the bug this fixes: Spirit's "Total Additional"
  // showed Fury's Onslaught's excluded +57% line and never showed Ritual of Offering's own Spirit-Damage
  // line, because both read the player's map instead of Spirit's).
  const statMap = offense?.stat_map ?? bdCtx?.statMap ?? {}
  const breakdownCtx = bdCtx ? { ...bdCtx, statMap } : bdCtx
  // "Show all boxes" reveals every mechanic/ailment/CC box regardless of skill-gating.
  const showAll = useUiPrefs(s => s.statsShowAllBoxes)

  if (!offense) {
    // No computed offense for this slot. If a skill IS equipped here (passive/buff/curse/empower), show its
    // foundation panel; otherwise the slot is empty.
    return skill
      ? <>{warcry && <GridBox><WarcryBox warcry={warcry} /></GridBox>}<SkillFoundationPanel slot={slot} skill={skill} aura={aura} reservation={reservation} curse={curse} curseMeta={curseMeta} empower={empower} elixir={elixir} /></>
      : <StatPanel title={slotLabel(slot)} accent={AMBER}><div style={{ fontSize: 12, color: '#555' }}>No skill selected.</div></StatPanel>
  }

  // Unmodeled minion OWNER (e.g. a magus without a bespoke damage module): the player partial-mode boxes
  // read PLAYER pools and would be wrong here. Show an honest "minion damage not modeled" headline with
  // the abilities listed, plus the Origin of Spirit Magus box (the buff it grants YOU is fully modeled).
  if (minion && !offense.supported) {
    return (
      <>
        <StatPanel title={`${slotLabel(slot)} — ${offense.skill_name}`} accent={AMBER}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '4px 0 4px' }}>
            <span style={{ fontSize: 12, color: '#999' }}>Minion DPS</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#c8645a', textTransform: 'uppercase', letterSpacing: 0.5 }}>
              Damage not modeled
            </span>
          </div>
          <div style={{ fontSize: 11, color: '#8a9', lineHeight: 1.45, paddingBottom: 4 }}>
            {/* The Origin sentence must only appear when this owner actually grants one — this branch is
                reached by EVERY unmodeled minion owner (Synthetic Troops, Modules, …), not just magi. */}
            {origin
              ? 'This minion\'s own damage isn\'t in the engine yet. The Origin buff it grants you IS modeled — see the Origin of Spirit Magus box below.'
              : 'This minion\'s own damage isn\'t in the engine yet.'}
          </div>
          {(offense.nyi ?? []).length > 0 && (
            <>
              <div style={{ fontSize: 10, color: '#a05a5a', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 4, marginBottom: 2 }}>Not yet modeled</div>
              {(offense.nyi ?? []).map((n, i) => (
                <div key={i} style={{ fontSize: 11, color: '#b8b0d0', lineHeight: 1.45 }}>{n}</div>
              ))}
            </>
          )}
        </StatPanel>
        {origin && (
          <MasonryGrid columnWidth={220} columnMax={340} gap={6}>
            <GridBox><OriginBox origin={origin} reservation={reservation} /></GridBox>
          </MasonryGrid>
        )}
      </>
    )
  }

  // Partial-support mode: the skill's DAMAGE isn't modeled (no damage-engine entry → 0 DPS, no hit
  // forms), but the engine still computes every registry-independent mechanic — rates, crit, costs,
  // tangle / spell burst / wind rhythm / shadow / multistrike. Render those panels and hide anything
  // that would state a damage number (the hit-damage table, DPS rows, delivery multipliers). Buff-type
  // skills with a modeled summary (aura / curse / empower / elixir) keep their richer foundation panel.
  const partial = !offense.supported
  if (partial && skill && (aura || curse || empower || elixir || reservation) && !warcry) {
    return <SkillFoundationPanel slot={slot} skill={skill} aura={aura} reservation={reservation} curse={curse} curseMeta={curseMeta} empower={empower} elixir={elixir} />
  }

  // A minion Empower/Ultimate NYI form selected on its own (via the Form dropdown) deals no hit — it's a buff or
  // a locked skill. Show its EFFECT (not the hit-damage / rate / crit panels, which would wrongly display the
  // Base form's shared numbers). The combined "All forms" view excludes these entirely (DamageBreakdownTable).
  const nyiFormsSel = (offense.hit_forms ?? []).filter(f => f.nyi?.length)
  const damageFormsSel = (offense.hit_forms ?? []).filter(f => !(f.nyi?.length))
  if (nyiFormsSel.length > 0 && damageFormsSel.length === 0) {
    // A modeled minion Empower (e.g. Thundercloud Surge) — show it like a player empower skill: Empower Effect,
    // base→effective cooldown/duration, an uptime box, and each Euphoria buff's base→effective magnitude. Each
    // box carries its formula + source breakdown. The buffs themselves are already folded into the attacks above.
    const emp = (minion && offense.minion_empower && nyiFormsSel.some(f => f.name === offense.minion_empower!.name))
      ? offense.minion_empower : null
    if (emp) {
      const secHeader: React.CSSProperties = { fontSize: 10, color: '#777', textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 8, marginBottom: 2 }
      const effRow: ExtraRow[] = Math.abs(emp.empower_effect - 1) > 1e-9
        ? [{ value: `×${dec(emp.empower_effect)}`, stat: 'Empower Effect', source: '', sourceName: `+${dec(emp.empower_effect_inc * 100)}%` }]
        : []
      return (
        <StatPanel title={`${offense.skill_name} — ${emp.name}`} accent={AMBER}>
          <div style={{ fontSize: 11, color: '#8a9', lineHeight: 1.45, marginBottom: 6 }}>
            Empower buff — folded into the minion's attacks at {dec(emp.uptime * 100)}% uptime (no direct hit of its own).
          </div>
          <Row label="Empower Effect" breakdown={{
            title: 'Empower Effect', keys: ['spirit_magi_empower_effect_additional'],
            total: emp.empower_effect_inc, totalUnit: '%',
            formula: '1 + Σ Spirit Magi Empower Effect',
          }}>{dec(emp.empower_effect_inc * 100)}%</Row>
          <Row label="Cooldown" breakdown={{
            title: 'Cooldown', keys: ['minion_cdr_speed_inc'], total: emp.cdr_inc, totalUnit: '%',
            formula: 'Base Cooldown ÷ (1 + Minion Cooldown Recovery Speed)',
            extra: [
              { value: `${dec(emp.base_cooldown)} s`, stat: 'Base Cooldown', source: 'Skill', sourceName: emp.name },
              ...(emp.cdr_inc ? [{ value: `÷ ${dec(1 + emp.cdr_inc)}`, stat: 'Cooldown Recovery Speed', source: '', sourceName: `+${dec(emp.cdr_inc * 100)}%` }] : []),
            ],
          }}>{dec(emp.cooldown)} s</Row>
          <Row label="Duration" breakdown={{
            title: 'Duration', keys: ['minion_skill_effect_duration_inc'], total: emp.duration_inc, totalUnit: '%',
            formula: 'Base Duration × (1 + Minion Skill Effect Duration)',
            extra: [
              { value: `${dec(emp.base_duration)} s`, stat: 'Base Duration', source: 'Skill', sourceName: emp.name },
              ...(emp.duration_inc ? [{ value: `×${dec(1 + emp.duration_inc)}`, stat: 'Skill Effect Duration', source: '', sourceName: `+${dec(emp.duration_inc * 100)}%` }] : []),
            ],
          }}>{dec(emp.duration)} s</Row>
          <Row label="Uptime" breakdown={{
            title: 'Uptime', keys: [], total: emp.uptime, totalUnit: '%',
            formula: 'min(1, Duration ÷ Cooldown)',
            extra: [
              { value: `${dec(emp.duration)} s`, stat: 'Duration', source: 'effective', sourceName: '' },
              { value: `÷ ${dec(emp.cooldown)} s`, stat: 'Cooldown', source: 'effective', sourceName: '' },
            ],
          }}>{dec(emp.uptime * 100)}%</Row>
          <div style={secHeader}>Grants (Euphoria)</div>
          {emp.buffs.map((b, i) => !b.active ? (
            <Row key={i} label={b.label} labelColor="#6a6a6a">
              <span style={{ color: '#6a6a6a', fontSize: 11 }}>{b.note ?? 'inactive'}</span>
            </Row>
          ) : (
            <Row key={i} label={b.label} breakdown={{
              title: b.label, keys: [], total: b.value, totalUnit: '%',
              formula: 'Base × Empower Effect × Uptime',
              extra: [
                { value: `${dec(b.base * 100)}%`, stat: 'Base', source: 'Euphoria', sourceName: emp.name },
                ...effRow,
                { value: `×${dec(emp.uptime * 100)}%`, stat: 'Uptime', source: '', sourceName: '' },
              ],
            }}>{dec(b.value * 100)}%</Row>
          ))}
        </StatPanel>
      )
    }
    return (
      <StatPanel title={`${offense.skill_name} — ${nyiFormsSel[0].name}`} accent={AMBER}>
        {nyiFormsSel.map(f => (
          <div key={f.name} style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#e0d0a0', marginBottom: 3 }}>
              {f.name}<span style={{ color: '#c8645a', fontWeight: 700, fontSize: 11, marginLeft: 6 }}>NYI</span>
            </div>
            {(f.nyi ?? []).map((n, i) => (
              <div key={i} style={{ fontSize: 12, color: '#b8b0d0', lineHeight: 1.45 }}>{n}</div>
            ))}
          </div>
        ))}
      </StatPanel>
    )
  }

  const isWarcry = !!warcry
  const isSpell = hasTag(offense,'spell') || isWarcry
  const rateLabel = isSpell ? 'Casts per Second' : 'Attacks per Second'
  // Minion abilities are scaled ONLY by minion-scoped speed pools — the player's attack/cast speed (incl. any
  // Origin +6% AS granted to the SUMMONER) must never appear in a minion's hit-rate breakdown.
  const rateKeys = minion
    ? (isSpell
        ? ['minion_cast_speed_inc', 'minion_cast_speed_additional']
        : ['minion_attack_speed_inc', 'minion_attack_speed_additional'])
    : isSpell
    ? ['cast_speed_inc', 'cast_speed_additional', 'combo_starter_cast_speed_additional']
    : ['weapon_attack_speed', 'attack_speed_inc', 'attack_speed_gear', 'attack_speed_mh', 'attack_speed_additional', 'combo_starter_attack_speed_additional']
  // Firing-rate wording/baseline differ for minions: a minion has no weapon/gear — its rate is an intrinsic base
  // rate (1 ÷ base attack/cast time) scaled by minion-scoped speed pools only, so the player "Weapon APS × (1 +
  // Gear)" formula and weapon source must never show. NYI forms (Empower/Ultimate) don't fire → excluded here.
  const baseRate = offense.base_cast_time > 0 ? 1 / offense.base_cast_time : 0
  const rateWhat = isSpell ? 'Cast' : 'Attack'
  const rateForms = offense.hit_forms.filter(f => !(f.nyi?.length))
  const rateFormula = minion
    ? `Base ${rateWhat} Rate × (1 + Increased) × Π(1 + Additional)`
    : (isSpell ? '1 ÷ Cast Time × (1 + Increased) × Additional' : 'Weapon APS × (1 + Gear) × (1 + Increased) × Additional')
  const rateBaseline: ExtraRow[] | undefined = minion && baseRate > 0
    ? [{ value: `${dec(baseRate)} /s`, stat: `Base ${rateWhat} Rate`, source: 'Minion', sourceName: `1 ÷ ${dec(offense.base_cast_time)}s base ${rateWhat.toLowerCase()} time` }]
    : (isSpell && offense.base_cast_time > 0
        ? [{ value: `${dec(offense.base_cast_time)}s`, stat: 'Base Cast Time', source: 'Baseline', sourceName: offense.skill_name }]
        : undefined)
  const rateInfo = minion
    ? `${rateWhat} Rate = Base Rate × (1 + Increased) × Additional — minion-scoped pools only (no weapon/gear). Multi-form minions list each ability's own firing rate.`
    : (isSpell ? 'Cast Rate = 1 ÷ Cast Time × (1 + Increased) × Additional. Multi-form skills list each form\'s own firing rate — some forms fire every cast, others on a slower cadence.'
      : 'Attack Rate = Weapon APS × (1 + Gear) × (1 + Increased) × Additional. Multi-form skills list each form\'s own firing rate.')

  // Whether this skill lands hits — a precondition for inflicting ailments / crowd control. A skill that deals
  // no hit damage (pure aura/buff/persistent with no strike) can't apply these unless it has special behavior,
  // so those boxes stay hidden for it. In partial mode there is no computed damage to inspect, so fall back to
  // the tag heuristic: attack/spell skills land hits.
  const canHit = partial
    ? hasTag(offense, 'attack') || hasTag(offense, 'spell')
    : (offense.total_dps ?? 0) > 0 || (offense.hit_forms ?? []).some(f => (f.dps_contribution ?? 0) > 0)
  const stat = (k: string) => statMap[k]?.total ?? 0
  // Per-skill value: the character-wide total PLUS this slot's skill-specific (support) contributions — same
  // slot scoping the breakdown body uses, so Skill Effects shows the value for the SELECTED skill, not build-wide.
  const statForSlot = (k: string) => {
    const e = statMap[k]
    if (!e) return 0
    const slotPart = (e.slot_sources ?? []).filter(s => s.slot === slot).reduce((sum, s) => sum + (s.amount ?? 0), 0)
    return (e.total ?? 0) + slotPart
  }

  // The damage types this skill actually deals — each ailment is gated to its element (fire→Ignite, cold→
  // Frostbite/Freeze, lightning→Numbed, physical→Trauma, erosion→Wilt), so e.g. a pure-cold skill never shows
  // an Ignite box. (Build-wide vs per-skill scoping of the chances/effects is Phase-2; Show-all overrides.)
  const dealtTypes = new Set<string>()
  for (const f of offense.hit_forms ?? []) {
    for (const d of ALL_DTYPES) {
      if ((f.hit_max_by_type?.[d] ?? 0) > 0 || (f.damage_by_type?.[d] ?? 0) > 0) dealtTypes.add(d)
    }
  }
  // Partial mode has no computed per-type damage — gate the element-scoped boxes on the skill's own
  // damage-type TAGS instead (conservative: a skill without a type tag shows no ailment box; Show-all overrides).
  if (partial) {
    for (const d of ALL_DTYPES) if (hasTag(offense, d)) dealtTypes.add(d)
  }
  const dealsType = (d: string) => dealtTypes.has(d)

  // Damaging ailments (DoT damage itself is NOT modeled yet → "Damage NYI"); each box shows the inflict chance
  // and the build's scaling mods, gated to skills that deal the matching damage type.
  const AILMENTS: { key: string; name: string; accent: string; dtype: string; chanceKey: string;
    mods: { label: string; keys: string[] }[] }[] = [
    { key: 'ignite', name: 'Ignite', accent: '#e87030', dtype: 'fire', chanceKey: 'ignite_chance', mods: [
      { label: 'Increased Damage', keys: ['ignite_dmg_inc'] },
      { label: 'Additional Damage', keys: ['ignite_dmg_additional'] },
      { label: 'Duration', keys: ['ignite_duration_inc'] } ] },
    { key: 'wilt', name: 'Wilt', accent: '#80c878', dtype: 'erosion', chanceKey: 'wilt_chance', mods: [
      { label: 'Increased Damage', keys: ['wilt_dmg_inc'] },
      { label: 'Additional Damage', keys: ['wilt_dmg_additional'] },
      { label: 'Duration', keys: ['wilt_duration_inc'] } ] },
    { key: 'trauma', name: 'Trauma', accent: '#d09060', dtype: 'physical', chanceKey: 'trauma_chance', mods: [
      { label: 'Increased Damage', keys: ['trauma_dmg_inc'] },
      { label: 'Additional Damage', keys: ['trauma_dmg_additional'] } ] },
  ]
  const generalAilmentChance = stat('damaging_ailment_chance')

  // Non-damage ailments — debuffs on the target rather than DoT. Cold → Frostbite (+ Freeze status); Lightning →
  // Numbed. Gated to skills that deal the matching type. Numbed/Frostbite surface their effect + damage-taken
  // amplification from the build's stats; Freeze is a status stub until its chance/duration is modeled.
  const NONDMG: { key: string; name: string; accent: string; dtype: string;
    rows: { label: string; keys: string[] }[]; note?: string; statusNYI?: string }[] = [
    { key: 'numbed', name: 'Numbed', accent: '#e0d040', dtype: 'lightning', rows: [
      { label: 'Effect', keys: ['numbed_effect_inc'] },
      { label: 'Lightning Damage Taken', keys: ['numbed_lightning_taken'] } ] },
    // Frostbite and Freeze share a box — Freeze is the heavy-Cold-buildup status that follows Frostbite.
    { key: 'frostbite', name: 'Frostbite / Freeze', accent: '#60b8e8', dtype: 'cold', rows: [
      { label: 'Effect', keys: ['frostbite_effect_inc'] },
      { label: 'Cold Damage Taken', keys: ['frostbite_cold_taken'] } ], statusNYI: 'Freeze',
      note: 'Frostbite amplifies the Cold damage enemies take; heavy Cold buildup also Freezes them. Freeze chance / duration / shatter aren\'t modeled yet.' },
  ]

  // Crowd control — chance-only stats (effects beyond chance aren't simulated). One box, listing whichever apply.
  const CC: { label: string; key: string }[] = [
    { label: 'Knockback', key: 'knockback_chance' },
    { label: 'Slow', key: 'slow_chance' },
    { label: 'Blind', key: 'blind_chance' },
    { label: 'Paralyze', key: 'paralyze_chance' },
    { label: 'Taunt on Hit', key: 'taunt_on_hit_chance' },
  ]
  const ccActive = CC.filter(c => stat(c.key) > 0)

  // Damage-over-Time rows (kind="dot" — Mind Control / Path of Flames): whole-skill, engine-computed, but
  // measured only to within −6%/+4% across 12 parses with an unexplained residual, so any DPS figure that
  // includes one carries a disclaimer. "Dominant" gates the headline DPS note (a build that's mostly hit damage
  // with a small DoT add-on doesn't need the caveat on its top-line number — the breakdown table below still has it).
  const dotRows = (offense.damage_rows ?? []).filter(r => r.kind === 'dot' && !(r.nyi?.length))
  const hasDot = dotRows.length > 0
  const dotDps = dotRows.reduce((s, r) => s + r.dps_vs_target_final, 0)
  const dotDominant = hasDot && offense.total_dps_vs_target > 0 && dotDps / offense.total_dps_vs_target >= 0.5
  const DOT_DISCLAIMER = 'Damage over Time is modelled and may be off by up to ~10% vs in-game (measured −6% / +4%). Residual under investigation.'

  return (
    <BreakdownCtx.Provider value={breakdownCtx}>
    <>
      <StatPanel title={<>
        {slotLabel(slot)} — {offense.skill_name} (
        {offense.level_summary ? (() => {
          const levelSources = levelSourceRows(offense.level_summary.bonus_sources ?? [])
          return <Breakdown
            title="Effective Skill Level"
            // New engine payloads carry materialized sources so scoped/slot-local bonuses stay exact.
            // Older/cached payloads can lack that optional field; fall back to the stat-map rows rather
            // than leaving a correct effective total with no explanation.  Never render both paths.
            keys={levelSources.length ? [] : offense.level_summary.bonus_stat_keys}
            total={offense.level_summary.effective_level}
            formula={`${offense.level_summary.base_level} base ${offense.level_summary.bonus_level >= 0 ? '+' : '−'} ${Math.abs(offense.level_summary.bonus_level)} bonus = ${offense.level_summary.effective_level} effective`}
            extra={[{ value: `${offense.level_summary.base_level}`, stat: 'Skill Level', source: 'Skill', sourceName: offense.skill_name }]}
            displaySources={levelSources.length ? levelSources : undefined}
          >
            <span style={{ color: '#f0c070', textTransform: 'none', letterSpacing: 0 }}>Level {offense.level_summary.effective_level}</span>
          </Breakdown>
        })() : `Level ${offense.effective_level}`}
        )
      </>} accent={AMBER} info={dotDominant ? DOT_DISCLAIMER : undefined}>
        {partial ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '4px 0 4px' }}>
              <span style={{ fontSize: 12, color: '#999' }}>DPS</span>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#c8645a', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Damage not modeled
              </span>
            </div>
            <div style={{ fontSize: 11, color: '#8a9', lineHeight: 1.45, paddingBottom: 4 }}>
              This skill's damage isn't in the engine yet, so no damage numbers are shown. The mechanics
              below — rates, crit, costs, charge speeds — are computed from your build and don't depend on
              the damage model.
            </div>
          </>
        ) : (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '4px 0 6px' }}>
          <span style={{ fontSize: 12, color: '#999' }}>DPS</span>
          <span style={{ fontSize: 17, fontWeight: 700, color: '#f0c070', fontVariantNumeric: 'tabular-nums' }}>
            {fmtNum(offense.total_dps_vs_target)}
          </span>
        </div>
        )}
        {(offense.spell_burst_count ?? 0) > 0 && (offense.non_spell_burst_dps_vs_target ?? 0) > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 1, padding: '0 0 6px', marginTop: -2 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
              <span style={{ color: '#7fb0e0' }}>Spell Burst</span>
              <span style={{ color: '#7fb0e0', fontVariantNumeric: 'tabular-nums' }}>{fmtNum(offense.spell_burst_dps_vs_target)}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
              <span style={{ color: '#999' }}>Non Spell Burst</span>
              <span style={{ color: '#aaa', fontVariantNumeric: 'tabular-nums' }}>{fmtNum(offense.non_spell_burst_dps_vs_target)}</span>
            </div>
          </div>
        )}
      </StatPanel>

      {minion && offense.minion_ultimate?.name === offense.skill_name && (
        <div style={{ fontSize: 11, color: '#8a9', margin: '2px 0 8px' }}>
          Not in default DPS unless Iris selects this skill.
        </div>
      )}

      {!partial && (
        <StatPanel title="Skill Hit Damage" accent={AMBER} info={hasDot ? DOT_DISCLAIMER : undefined}>
          <DamageBreakdownTable offense={offense} minion={minion} />
        </StatPanel>
      )}

      {/* Box grid: rate · crit · skill effects always present, then any mechanic boxes that apply (shotgun,
          tangle, spell burst, channeled, ailments, stubs). Row-major masonry keeps Hit Rate → Crit → Skill
          Effects across the top, then fills the shortest column. Column count scales with width; box width is
          capped by columnMax so boxes don't sprawl. */}
      <MasonryGrid columnWidth={220} columnMax={340} gap={6}>
        <GridBox>
          <StatPanel title="Hit Rate" accent={AMBER} info={rateInfo}>
            {/* Multi-form skills list each form's own firing rate (forms fire at different cadences — e.g. beam
                every cast, blade slower); the general cast/attack rate is dropped since the main form duplicates
                it. Single-form skills show the one general rate. Each row carries its own source breakdown.
                NYI forms (a minion's Empower/Ultimate) don't fire, so they're excluded from the Hit Rate list. */}
            {minion ? (() => {
              // Minions: split into ATTACK rate (how often the magus swings) and HIT rate (damage instances
              // landing/sec). They differ whenever a form lands >1 hit per fire — Thunderlight Arrow's 2 hits
              // (through + return), so Hit Rate > Attack Rate. Per-form detail lives in each row's breakdown.
              const totalFires = rateForms.reduce((s, f) => s + f.fires_per_sec, 0)
              const totalHits = rateForms.reduce((s, f) => s + f.fires_per_sec * (f.hits_per_fire || 1), 0)
              const encP = offense.spirit_magi_enhanced_chance ?? 0    // Enhanced (replace) chance, for labels
              const hasThunderFastInsert = /thunder magus/i.test(offense.skill_name)
              const perFormFires: ExtraRow[] = rateForms.map(f => {
                const isEnh = /enhanced/i.test(f.name)
                const sn = encP > 0
                  ? (isEnh
                      ? hasThunderFastInsert
                        ? `${dec(encP * 100)}% Enhanced chance + fast-insert (fires fast after a Base)`
                        : `${dec(encP * 100)}% Enhanced chance (replaces Base)`
                      : `Base share = 1 − ${dec(encP * 100)}% Enhanced`)
                  : 'firing rate'
                return { value: `${dec(f.fires_per_sec)}/s`, stat: f.name, source: 'Form', sourceName: sn }
              })
              const perFormHits: ExtraRow[] = rateForms.map(f => ({
                value: `${dec(f.fires_per_sec)}/s × ${f.hits_per_fire || 1} = ${dec(f.fires_per_sec * (f.hits_per_fire || 1))}/s`,
                stat: f.name, source: 'Form', sourceName: `${f.hits_per_fire || 1} hit${(f.hits_per_fire || 1) === 1 ? '' : 's'}/fire` }))
              // Spirit Magi share a cadence and Enhanced REPLACES Base on proc. Thunder Magus also gets its
              // measured fast-insert rate; other Magi use the raw chance weighting until they have measurements.
              // Both forms are further scaled by the Empower cast-slot.
              const attackFormula = rateForms.length > 1
                ? hasThunderFastInsert
                  ? `${rateFormula} = shared cadence. Enhanced REPLACES Base at its chance; it fires faster right after a Base (fast-insert) so it lands above its raw chance. Both × the Empower cast-slot. Per-form rows sum to the total.`
                  : `${rateFormula} = shared cadence. Enhanced REPLACES Base at its chance. Form rates use raw chance weighting and the Empower cast-slot. Per-form rows sum to the total.`
                : rateFormula
              return (
                <>
                  <Row label={rateLabel} breakdown={{
                    title: rateLabel, keys: rateKeys, total: totalFires, totalUnit: ' /s',
                    formula: attackFormula,
                    extra: [...(rateBaseline ?? []), ...(rateForms.length > 1 ? perFormFires : [])],
                  }}>{dec(totalFires)}/s</Row>
                  {totalHits > totalFires + 1e-6 && (
                    <Row label="Hits per Second" labelColor="#8aa" breakdown={{
                      title: 'Hit Rate — damage instances landing / second', keys: [], total: totalHits, totalUnit: ' /s',
                      formula: 'Σ (form firing rate × hits per fire). Thunderlight Arrow lands 2 hits/cast — the arrow passes through the target, then tracks back and hits again.',
                      extra: perFormHits,
                    }}>{dec(totalHits)}/s</Row>
                  )}
                </>
              )
            })() : rateForms.length > 1 ? (
              rateForms.map(f => (
                <Row key={f.name} label={f.name} labelColor="#8aa" breakdown={{
                  title: `${f.name} — firing rate`, keys: rateKeys, total: f.fires_per_sec, totalUnit: ' /s',
                  formula: `${rateFormula}, at this form's cadence`,
                  extra: rateBaseline,
                }}>{dec(f.fires_per_sec)}/s</Row>
              ))
            ) : (() => {
              const isTrig = (offense.trigger_interval ?? 0) > 0
              // A channeled attack (Split Shot: Rapid Advance) fires at the SMOOTH weapon-APS rate — no 30 Hz
              // breakpoint (that was a removed Split-Shot quirk), so it uses the normal attack-rate row.
              return (
              <Row label={isTrig ? 'Triggers per Second' : rateLabel} breakdown={{
                title: isTrig ? 'Triggers per Second' : rateLabel, keys: rateKeys,
                total: offense.skills_per_second, totalUnit: '',
                formula: isTrig
                  ? (offense.wind_rhythm_active
                      ? 'Wind Rhythm trigger rate (tick-quantized — see the Wind Rhythm panel). The skill fires at the medium\'s cadence, not your cast rate.'
                      : `Triggered by an Activation Medium every ${dec(offense.trigger_interval ?? 0)} s → ${dec(offense.skills_per_second)}/s (overrides your cast rate).`)
                  : rateFormula,
                extra: isTrig
                  ? [{ value: `${dec(offense.trigger_interval ?? 0)} s`, stat: 'Trigger interval', source: 'Medium', sourceName: 'cadence' }]
                  : rateBaseline,
              }}>{dec(offense.skills_per_second)}</Row>
              )
            })()}
          </StatPanel>
        </GridBox>

        {!isWarcry && <GridBox>
          <StatPanel title="Critical Strikes" accent={AMBER}>
            {/* Hover for the full breakdown (like the other rows) — no inline accordion. For spells the
                intrinsic base crit rating is shown as a "Spell base" baseline; for attacks the weapon's base
                crit rating shows as a real gear source via weapon_crit_rating_flat. */}
            <Row label="Crit Chance" breakdown={{
              title: 'Crit Chance',
              // Minions crit only off their own base (500 CSR, shown as a baseline below) + minion-scoped crit
              // pools — never the player's weapon/spell/generic crit rating.
              keys: minion
                ? ['minion_crit_rating_flat', 'minion_crit_rating_inc']
                : isSpell
                ? ['spell_crit_rating_flat', 'spell_crit_rating_inc', 'crit_rating_inc', 'crit_rating_additional', 'projectile_crit_rating_inc']
                : ['weapon_crit_rating_flat', 'attack_crit_rating_gear', 'attack_crit_rating_mh', 'attack_crit_rating_flat', 'attack_crit_rating_inc', 'crit_rating_inc', 'crit_rating_additional'],
              total: (offense.crit_chance_uncapped ?? offense.crit_chance), totalUnit: '%',
              formula: '(Base + Flat) × (1 + Increased) ÷ 100 — the true chance from rating (shown here). Crit is '
                + 'capped at 100% effective, so anything above is wasted except in niche scenarios.'
                + (offense.crit_luck_effect === 'lucky' ? '  →  Lucky: 1 − (1 − p)²'
                  : offense.crit_luck_effect === 'unlucky' ? '  →  Unlucky: p²' : ''),
              extra: [
                ...((isSpell || minion) && offense.base_csr > 0
                  ? [{ value: offense.base_csr.toFixed(0), stat: 'Base Crit Rating', source: 'Baseline', sourceName: minion ? 'Minion base' : 'Spell base' }] : []),
                // Show the effective (capped) chance when the true chance is over 100%, so it's clear crit is maxed.
                ...((offense.crit_chance_uncapped ?? offense.crit_chance) > 1
                  ? [{ value: `${dec(offense.crit_chance * 100)}%`, stat: 'Effective (capped)', source: '', sourceName: 'crit caps at 100%' }] : []),
                ...(offense.crit_luck_effect
                  ? [{ value: offense.crit_luck_effect === 'lucky' ? 'Lucky' : 'Unlucky',
                       stat: `Critical Strikes have the ${offense.crit_luck_effect === 'lucky' ? 'Lucky' : 'Unlucky'} effect`,
                       source: 'Kismet',
                       sourceName: offense.crit_luck_effect === 'lucky'
                         ? 'crit-chance rolled twice, higher kept → effective chance shown'
                         : 'crit-chance rolled twice, lower kept → effective chance shown' }] : []),
              ],
            }}>{dec(((offense.crit_chance_uncapped ?? offense.crit_chance) * 100))}%</Row>
            <Row label="Crit Multiplier" breakdown={{
              title: 'Crit Multiplier',
              // Minions add Crit Damage only from minion-scoped pools; their base multiplier is 150% (constants).
              keys: minion ? ['minion_crit_dmg_inc'] : critDmgKeys(offense),
              total: offense.crit_multiplier, totalUnit: '%',
              formula: '150% + Σ Crit Damage',
              extra: [{ value: '150%', stat: 'Crit Multiplier', source: 'Baseline', sourceName: minion ? 'Minion base' : 'Base' }],
            }}>{(offense.crit_multiplier * 100).toFixed(0)}%</Row>
            {(offense.double_dmg_chance ?? 0) > 0 && (
              <Row label="Double Damage Chance" breakdown={{
                title: 'Double Damage Chance', totalUnit: '%', total: offense.double_dmg_chance!,
                keys: minion ? ['minion_double_dmg_chance'] : ['double_dmg_chance', 'attack_double_dmg_chance', 'spell_double_dmg_chance', 'minion_double_dmg_chance', 'synth_double_dmg_chance'],
                formula: 'Σ Double Damage chance (tag-filtered), capped at 100%. Lifts average DPS like crit.',
              }}>{dec((offense.double_dmg_chance! * 100))}%</Row>
            )}
            {(offense.triple_dmg_chance ?? 0) > 0 && (
              <Row label="Triple Damage Chance" breakdown={{
                title: 'Triple Damage Chance', totalUnit: '%', total: offense.triple_dmg_chance, keys: ['triple_dmg_chance'],
              }}>{dec((offense.triple_dmg_chance! * 100))}%</Row>
            )}
            {(offense.quad_dmg_chance ?? 0) > 0 && (
              <Row label="Quadruple Damage Chance" breakdown={{
                title: 'Quadruple Damage Chance', totalUnit: '%', total: offense.quad_dmg_chance, keys: ['quadruple_dmg_chance'],
              }}>{dec((offense.quad_dmg_chance! * 100))}%</Row>
            )}
          </StatPanel>
        </GridBox>}

        {/* Spirit Magi — the minion's Growth-subsystem state (Growth / Stage / Enhanced chance / Physique / Skill
            Area / Max in Map). Replaces the player Skill Effects box in minion mode. Physique & Skill Area are
            surfaced but don't change single-target DPS (noted in the info + row formulas). */}
        {minion && (offense.spirit_magi_stage ?? 0) > 0 && (() => {
          const growth = offense.spirit_magi_growth ?? 0
          const stageN = offense.spirit_magi_stage ?? 0
          const physique = offense.spirit_magi_physique_inc ?? 0
          const areaInc = offense.skill_area_inc ?? 0
          const enhChance = offense.spirit_magi_enhanced_chance ?? 0
          const maxMagi = offense.spirit_magi_max ?? 0
          // Per-stage bonuses (glossary 759 / in-game tooltip), indexed 0→Stage 1 … 4→Stage 5. The Stage row's
          // hover breakdown lists all five and marks which are reached, so it's clear what each Stage unlocks.
          const stageBonuses = [
            'Spirit Magi active — Physique (per 8 Growth) & Skill Area (per stage) apply from here',
            '+30% chance to use the Enhanced Skill',
            'Enhanced Skills become stronger',
            'Empower Skills become stronger',
            '+50% additional damage, +10% additional Skill Area, increased Movement Speed & Tracking Area',
          ]
          return (
            <GridBox>
              {/* "(Minion)" distinguishes the magus's own minion stats from the Origin of Spirit Magus box
                  (the buffs it grants the PLAYER) — owner naming, 2026-08-11. */}
              <StatPanel title="Spirit Magi (Minion)" accent={AMBER}
                info="Spirit Magi grow a Stage per 100 Growth (Stage 5 at 500; Growth caps at 1000). Per 8 Growth they gain +1% Physique; per stage they gain +10% additional Skill Area plus a unique bonus. Physique & Skill Area don't change single-target DPS.">
                <Row label="Growth" breakdown={{
                  title: 'Growth', keys: ['spirit_magi_initial_growth_flat'], total: growth, totalUnit: '',
                  formula: 'Base 100 (Stage 1) + Initial Growth mods (gear / talents / Iris), clamped 100–1000',
                  extra: [{ value: '100', stat: 'Base Growth', source: 'Baseline', sourceName: 'Stage 1' }],
                }}>{dec(growth)} / 1000</Row>
                <Row label="Stage" breakdown={{
                  title: 'Growth Stages', keys: [], total: stageN, totalUnit: ' / 5',
                  formula: 'Spirit Magi grow one Stage per 100 Growth (Stage 1 at 100 → Stage 5 at 500; Growth caps at 1000). Each Stage unlocks a bonus:',
                  // The long effect text goes in the wide `sourceName` column (BD_GRID's 1fr) so it wraps cleanly;
                  // the short status sits in `stat` (an auto column). Putting long text in `stat` starves the
                  // Source Name column and wraps it per-character.
                  extra: stageBonuses.map((b, i) => {
                    const s = i + 1
                    return {
                      value: `Stage ${s}`,
                      stat: stageN === s ? '◀ current' : stageN > s ? '✓ reached' : `needs ${s * 100}`,
                      source: '',
                      sourceName: b,
                    }
                  }),
                }}>{stageN} / 5</Row>
                <Row label="Enhanced Skill Chance" breakdown={{
                  title: 'Enhanced Skill Chance', keys: ['spirit_magi_enhanced_skill_chance'], total: enhChance, totalUnit: '%',
                  formula: 'Σ Enhanced-Skill Chance (gear / talents) + 30% at Growth Stage 2, capped at 100%',
                  extra: stageN >= 2 ? [{ value: '+30%', stat: 'Growth Stage 2', source: 'Growth', sourceName: 'Enhanced Skill chance' }] : undefined,
                }}>{dec(enhChance * 100)}%</Row>
                <Row label="Physique" breakdown={{
                  title: 'Physique', keys: ['minion_physique_inc'], total: physique, totalUnit: '%',
                  formula: '+1% per 8 Growth + gear / talent Physique. Does not change single-target DPS.',
                  extra: [{ value: `+${dec(growth / 8)}%`, stat: 'Growth', source: 'Growth', sourceName: `${dec(growth)} Growth ÷ 8` }],
                }}>+{dec(physique * 100)}%</Row>
                <Row label="Skill Area" breakdown={{
                  title: 'Additional Skill Area', keys: [], total: areaInc, totalUnit: '%',
                  formula: `+10% additional Skill Area per stage → Stage ${stageN} × 10%. Does not change single-target DPS.`,
                  extra: [{ value: `+${dec(stageN * 10)}%`, stat: `Growth Stage ${stageN}`, source: 'Growth', sourceName: '+10% additional per stage' }],
                }}>+{dec(areaInc * 100)}%</Row>
                <Row label="Max Spirit Magi" breakdown={{
                  title: 'Max Spirit Magi in Map', keys: ['max_spirit_magi_flat'], total: maxMagi, totalUnit: '',
                  formula: 'The skill\'s base count + Max Spirit Magi in Map mods — how many fight at once.',
                }}>{maxMagi}</Row>
              </StatPanel>
            </GridBox>
          )
        })()}

        {/* Origin of Spirit Magus — the buffs this magus grants the PLAYER, modeled independently of the
            minion's own DPS above. Sits beside Spirit Magi (Minion) so the two scopes read side-by-side. */}
        {minion && origin && (
          <GridBox><OriginBox origin={origin} reservation={reservation} /></GridBox>
        )}

        {/* Skill Effects — one of the 3 always-present boxes. Area/count/speed show for projectile-or-area skills;
            penetrations and jumps only appear when the build actually has them. (Values are build-wide today;
            per-skill scoping is Phase-2.) */}
        {(() => {
          // Every row here reads player-scoped pools (projectile/area/penetration/jumps/mana), which never apply
          // to minions — so in minion mode the box is skipped rather than leak player sources (the Spirit Magi
          // box above carries the minion's Growth info instead).
          if (minion) return null
          const projSpeedInc = statForSlot('projectile_speed_inc')
          const penetrations = statForSlot('horizontal_projectile_penetration_flat')
          const baseJumps = offense.jumps_base ?? 0
          const extraJumps = statForSlot('extra_jumps_flat')
          const totalJumps = offense.jumps ?? (baseJumps + extraJumps)
          const manaCost = offense.mana_cost ?? 0
          return (
            <GridBox>
              <StatPanel title="Skill Effects" accent={AMBER}>
                {hasTag(offense, 'area') && (
                  <Row label="Area of Effect" breakdown={{
                    title: 'Area of Effect', keys: hasTag(offense, 'warcry')
                      ? ['skill_area_inc', 'warcry_skill_area_inc', 'skill_area_additional']
                      : ['skill_area_inc', 'skill_area_additional'],
                    total: offense.skill_area_inc, totalUnit: '%', formula: '(1 + total increased Skill Area) × each additional Skill Area factor − 1',
                  }}>{offense.skill_area_inc !== 0 ? `${offense.skill_area_inc > 0 ? '+' : ''}${dec(offense.skill_area_inc * 100)}%` : '+0%'}</Row>
                )}
                {hasTag(offense, 'projectile') && (
                  (offense.projectile_count ?? -1) >= 0
                    ? <Row label="Projectile Count" breakdown={{
                        title: 'Projectile Count', keys: ['projectile_quantity_flat'], total: offense.projectile_count, totalUnit: '',
                        formula: '1 base projectile + skill-granted projectiles + Σ +Projectile Quantity (all home onto one target and shotgun); 0 = the projectile form does not fire',
                        extra: [
                          { value: '1', stat: 'Base projectile', source: 'Baseline', sourceName: offense.skill_name },
                          ...(((offense.projectile_base_count ?? 1) - 1) > 0
                            ? [{ value: `+${(offense.projectile_base_count ?? 1) - 1}`, stat: 'Additional projectiles', source: 'Skill', sourceName: offense.skill_name }]
                            : []),
                        ],
                      }}>{offense.projectile_count}</Row>
                    : <Row label="Projectile Count" labelColor="#555">— NYI</Row>
                )}
                {/* Projectile Speed: always shown for projectile skills (even at +0%), with its source breakdown. */}
                {hasTag(offense, 'projectile') && (
                  <Row label="Projectile Speed" breakdown={{
                    title: 'Projectile Speed', keys: ['projectile_speed_inc', 'projectile_speed_additional'],
                    total: projSpeedInc, totalUnit: '%', formula: 'Σ Increased Projectile Speed × Π(1 + Additional)',
                  }}>{projSpeedInc !== 0 ? `+${dec(projSpeedInc * 100)}%` : '+0%'}</Row>
                )}
                {/* Horizontal Penetration: only when the build has it. */}
                {penetrations > 0 && (
                  <Row label="Horizontal Penetration" breakdown={{
                    title: 'Horizontal Penetration', keys: ['horizontal_projectile_penetration_flat'],
                    total: penetrations, totalUnit: '', formula: 'Σ +Horizontal Projectile Penetration',
                  }}>{penetrations}</Row>
                )}
                {/* Jumps / Chains: shown for jump skills (e.g. Chain Lightning's +2) = skill base + support extras. */}
                {totalJumps > 0 && (
                  <Row label="Jumps" breakdown={{
                    title: 'Jumps', keys: ['extra_jumps_flat'],
                    total: totalJumps, totalUnit: '',
                    formula: `skill base ${baseJumps}${extraJumps ? ` + ${extraJumps} extra (supports)` : ''}`,
                  }}>{totalJumps}</Row>
                )}
                {/* Mana Cost — the active skill's per-cast cost. When the cost model is available (this is the active
                    skill), show the COMPUTED cost: (base + flat) × support multipliers × (1 + inc − reduced), with
                    Frozen Lotus zeroing the base and Arcane paying part as Life. Otherwise the unmodified base. The
                    per-second drain (cost × cast/attack rate) feeds Net Mana Recovery on the Mana panel. */}
                {(() => {
                  const sc = skillCost?.per_skill?.find(s => s.skill_name === offense.skill_name)
                  if (sc && (sc.mana_per_cast > 0 || sc.life_per_cast > 0)) {
                    return (
                      <Row label="Mana Cost" breakdown={{
                        title: 'Skill Cost (per cast)', keys: [], total: sc.mana_per_cast, totalUnit: '',
                        formula: 'Per-cast cost = (base + flat Skill Cost) × support multipliers × (1 + increased − reduced). '
                          + '"Skills no longer cost Mana" zeroes the base; Arcane pays part as Life. The per-second drain '
                          + '(× your cast/attack rate) feeds Net Mana Recovery — it is a COST, never counted as "consumed".',
                        extra: [
                          { value: dec(sc.base_cost), stat: sc.base_is_percent ? 'Base (% Max Mana)' : 'Base', source: 'Skill', sourceName: offense.skill_name },
                          ...(sc.flat ? [{ value: `+${dec(sc.flat)}`, stat: 'Flat Skill Cost', source: 'Mods', sourceName: '' }] : []),
                          ...(sc.support_mult !== 1 ? [{ value: `×${dec(sc.support_mult)}`, stat: 'Support multipliers', source: 'Supports', sourceName: '' }] : []),
                          ...((sc.inc + sc.additional - sc.reduction) ? [{ value: `×${dec(1 + sc.inc + sc.additional - sc.reduction)}`, stat: 'Increased / Reduced', source: 'Mods', sourceName: '' }] : []),
                          ...(sc.life_per_cast > 0 ? [{ value: `${dec(sc.life_per_cast)} Life`, stat: `Arcane (${dec(sc.arcane_fraction * 100)}% paid as Life)`, source: 'Arcane', sourceName: '' }] : []),
                        ],
                      }}>{sc.life_per_cast > 0 ? `${dec(sc.mana_per_cast)} + ${dec(sc.life_per_cast)} Life` : dec(sc.mana_per_cast)}</Row>
                    )
                  }
                  return manaCost > 0 ? (
                    <Row label="Mana Cost" breakdown={{
                      title: 'Mana Cost', keys: [], total: manaCost, totalUnit: '',
                      formula: 'Skill base per-cast cost.',
                      extra: [{ value: dec(manaCost), stat: 'Base', source: 'Skill', sourceName: offense.skill_name }],
                    }}>{dec(manaCost)}</Row>
                  ) : null
                })()}
              </StatPanel>
            </GridBox>
          )
        })()}

        {/* Shotgunning: shows each form that lands multiple same-target hits (projectiles/blades) plus any
            cast-level same-target shotgun. Hidden when nothing shotguns. */}
        {(() => {
          const sgForms = (offense.hit_forms ?? []).filter(f => (f.hits_per_fire ?? 0) > 1)
          const castShotgun = (offense.shotgun_hits ?? 0) > 1
          if (sgForms.length === 0 && !castShotgun) return null
          return (
            <GridBox>
              <StatPanel title="Shotgunning" accent={AMBER}
                info="Multiple hits land on the same target each occurrence; each subsequent hit is reduced by the falloff coefficient. Same-target multiplier = 1 + (hits − 1) × (1 − falloff).">
                {sgForms.map((f, i) => (
                  <React.Fragment key={f.name}>
                    {/* One sub-block per form: name header, then the count / falloff / multiplier broken out
                        across their own rows rather than crammed into a single line. */}
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#e0d0a0', marginTop: i > 0 ? 6 : 0, marginBottom: 1 }}>{f.name}</div>
                    <Row label="Projectiles / hits">{f.hits_per_fire}</Row>
                    <Row label="Falloff coefficient">{dec(f.shotgun_falloff * 100)}%</Row>
                    <Row label="Same-target multiplier"><span style={{ color: '#f0c070' }}>×{dec(f.shotgun_mult)}</span></Row>
                  </React.Fragment>
                ))}
                {castShotgun && (
                  <>
                    <div style={{ fontSize: 11, fontWeight: 700, color: '#e0d0a0', marginTop: sgForms.length ? 6 : 0, marginBottom: 1 }}>Per cast</div>
                    <Row label="Same-target hits">{offense.shotgun_hits}</Row>
                    <Row label="Multiplier"><span style={{ color: '#f0c070' }}>×{dec(offense.cast_multiplier)}</span></Row>
                  </>
                )}
              </StatPanel>
            </GridBox>
          )
        })()}

        {/* Per-element split for Chromatic Shot's compulsory conversion is shown inline in the Skill Hit Damage table
            (each element's contribution + % of total), so no standalone box is needed here. */}

      {(offense.tangle_count ?? 0) > 0 && (
        <GridBox><StatPanel title="Tangle" accent={AMBER}
          info="Cast by attached Tangles (each a full caster) — Tangle DPS = per-cast × attached count. A Tangle is a server-scheduled proxy-player, so its cast rate hard-rounds to whole server ticks (cast-speed breakpoints): ticks = ceil(cast time × 30), casts/sec = 30 ÷ ticks — extra cast speed only helps when it crosses a tick boundary. Tangle Damage / Enhancement / Crit feed the normal damage pools above.">
          <Row label="Attached (casting)" breakdown={{
            title: 'Attached Tangles', keys: ['extra_tangle_applied_flat'], total: offense.tangle_count, totalUnit: '',
            extra: [{ value: '1', stat: 'Base', source: 'Baseline', sourceName: 'Base attach per enemy' }],
            formula: 'min(1 base + Additional Tangles Applied, Max Placeable)',
          }}>{offense.tangle_count}</Row>
          {(offense.tangle_cast_ticks ?? 0) > 0 && (
            <Row label="Cast Rate (per tangle)" breakdown={{
              title: 'Cast Rate (per tangle)', keys: ['cast_speed_inc', 'cast_speed_additional'],
              total: offense.skills_per_second, totalUnit: ' /s',
              extra: [{ value: `${dec(1 / (offense.base_cast_time || 1))} /s`, stat: 'Base', source: 'Baseline', sourceName: `1 ÷ ${dec(offense.base_cast_time)}s base cast time` }],
              formula: '(1 ÷ base cast time) × (1 + Increased) × Π(1 + Additional), snapped down to the 30 ÷ ticks breakpoint',
            }}>{dec(offense.skills_per_second)} /s</Row>
          )}
          {(offense.tangle_cast_ticks ?? 0) > 0 && (() => {
            const incNeed = offense.tangle_cast_to_next_increased ?? 0
            const addNeed = offense.tangle_cast_to_next_additional ?? 0
            const nextTicks = (offense.tangle_cast_ticks ?? 0) - 1
            const reachable = nextTicks >= 1 && (incNeed > 0 || addNeed > 0)
            const nextRate = nextTicks >= 1 ? dec(30 / nextTicks) : ''
            return (
              <Row label="Cast Ticks" labelColor="#9ab" breakdown={{
                title: 'Cast Ticks → next casts/sec breakpoint', keys: [], total: offense.tangle_cast_ticks, totalUnit: ' ticks',
                formula: 'Cast Ticks = ceil(30 × cast time) — a Tangle is server-scheduled, so its cast rounds UP to a '
                  + 'whole tick; casts/sec = 30 ÷ ticks. Extra cast speed only helps when it crosses a tick boundary. '
                  + 'Either lever below reaches the next breakpoint on its own (Increased dilutes against your existing '
                  + 'increased pool, so it needs more than Additional).',
                extra: reachable
                  ? [
                      { value: `+${dec(incNeed * 100)}%`, stat: `Increased Cast Speed → ${nextTicks} ticks`, source: '', sourceName: `reaches ${nextRate} casts/s` },
                      { value: `+${dec(addNeed * 100)}%`, stat: `Additional Cast Speed → ${nextTicks} ticks`, source: '', sourceName: `reaches ${nextRate} casts/s` },
                    ]
                  : [{ value: '—', stat: 'Cast Speed', source: '', sourceName: (offense.tangle_cast_ticks ?? 0) <= 1 ? 'already at 1 tick (30 casts/s)' : 'no reachable breakpoint' }],
              }}>{offense.tangle_cast_ticks}</Row>
            )
          })()}
          <Row label="Max Placeable" breakdown={{
            title: 'Max Tangle Quantity', keys: ['max_tangle_quantity_flat'], total: offense.tangle_placeable, totalUnit: '',
            extra: [{ value: '2', stat: 'Base', source: 'Baseline', sourceName: 'Base Max Tangle Quantity' }],
            formula: '2 base + Max Tangle Quantity',
          }}>{offense.tangle_placeable}</Row>
          <Row label="Inactivated" breakdown={{
            title: 'Inactivated Tangles', keys: [], total: offense.tangle_inactivated, totalUnit: '',
            formula: 'Max Placeable − Active (feeds Dormant Entanglement)',
          }}>{offense.tangle_inactivated}</Row>
          <Row label="Duration" breakdown={{
            title: 'Tangle Duration', keys: ['tangle_duration_inc', 'tangle_duration_additional'], total: offense.tangle_duration, totalUnit: ' s',
            extra: [{ value: '8 s', stat: 'Base', source: 'Baseline', sourceName: 'Base Duration' }],
            formula: '8 s × (1 + Increased) × (1 + Additional)',
          }}>{dec(offense.tangle_duration)} s</Row>
          <Row label="Attach Range" breakdown={{
            title: 'Tangle Attach Range', keys: ['tangle_attach_range_inc'], total: offense.tangle_attach_range, totalUnit: ' m',
            extra: [{ value: '8 m', stat: 'Base', source: 'Baseline', sourceName: 'Base Attach Range' }],
            formula: '8 m × (1 + Increased)',
          }}>{dec(offense.tangle_attach_range)} m</Row>
        </StatPanel></GridBox>
      )}

      {warcry && <GridBox><WarcryBox warcry={warcry} /></GridBox>}

      {(offense.spell_burst_count ?? 0) > 0 && (
        <GridBox><StatPanel title="Spell Burst" accent={SKYBLUE}
          info="An eligible Spell cast at full charge consumes all stacks and recasts itself (the triggering cast counts too). Charge is a server-timed whole-tick countdown (30 Hz), so charge speed only helps at integer-tick crossings. Spell Burst Hit Damage feeds the additional pool above.">
          <Row label="Max Spell Burst" breakdown={{
            title: 'Max Spell Burst', keys: ['max_spell_burst_flat'], total: offense.spell_burst_count, totalUnit: '',
            formula: 'Σ +Max Spell Burst (base 0)',
          }}>{offense.spell_burst_count}</Row>
          <Row label="Casts / Burst" breakdown={{
            title: 'Casts per Burst', keys: ['max_spell_burst_flat'], total: offense.spell_burst_casts_per_burst, totalUnit: '',
            formula: '1 (triggering cast) + Max Spell Burst',
            extra: [{ value: '1', stat: 'Base', source: 'Baseline', sourceName: 'Triggering cast' }],
          }}>{offense.spell_burst_casts_per_burst}</Row>
          <Row label="Charge Time" breakdown={{
            title: 'Spell Burst Charge Time', keys: ['spell_burst_charge_speed_inc', 'spell_burst_charge_speed_additional'],
            total: offense.spell_burst_charge_time, totalUnit: ' s',
            extra: [{ value: '2 s', stat: 'Base', source: 'Baseline', sourceName: 'Base Charge Time' }],
            formula: '2 s ÷ (1 + Increased) ÷ Π(1 + Additional)  [Play Safe feeds Cast Speed]',
          }}>{dec(offense.spell_burst_charge_time)} s</Row>
          <Row label="Charge Speed (Increased)" breakdown={{
            title: 'Spell Burst Charge Speed — Increased', keys: ['spell_burst_charge_speed_inc'],
            total: offense.spell_burst_charge_inc, totalUnit: '%',
            formula: 'Σ Spell Burst Charge Speed Increased — matches the in-game stat. Additional bonuses are NOT '
              + 'included here (they already shorten Charge Time above); Solid River’s auto-trigger checks THIS '
              + 'increased total against its threshold, before additional.',
          }}>+{dec((offense.spell_burst_charge_inc * 100))}%</Row>
          {(() => {
            const ci = offense.spell_burst_charge_to_next_inc ?? 0     // increased charge
            const ca = offense.spell_burst_charge_to_next_add ?? 0     // additional charge
            const ki = offense.spell_burst_cast_to_next_inc ?? 0       // increased cast (Play Safe / manual)
            const ka = offense.spell_burst_cast_to_next_add ?? 0       // additional cast
            const ps = !!offense.spell_burst_play_safe
            const tickTag = offense.spell_burst_next_breakpoint_ticks > 0 ? ` (${offense.spell_burst_next_breakpoint_ticks} ticks)` : ''
            const eq = (a: number, b: number) => Math.abs(a - b) < 0.005
            // One pool (Increased / Additional): with Play Safe the cast lever also reaches the breakpoint — if it
            // matches the charge amount, one combined line; if it differs, separate lines. Without Play Safe the
            // recommendation is charge speed only.
            const poolRows = (pool: string, charge: number, cast: number): ExtraRow[] => {
              const castOn = ps && cast > 0, chargeOn = charge > 0
              if (castOn && chargeOn && eq(cast, charge))
                return [{ value: `+${dec(cast * 100)}%`, stat: `${pool} Cast / Charge Speed → next breakpoint${tickTag}`, source: '', sourceName: 'raises bursts/sec' }]
              const rows: ExtraRow[] = []
              if (castOn) rows.push({ value: `+${dec(cast * 100)}%`, stat: `${pool} Cast Speed → next breakpoint${tickTag}`, source: '', sourceName: 'raises bursts/sec (feeds charge via Play Safe)' })
              if (chargeOn) rows.push({ value: `+${dec(charge * 100)}%`, stat: `${pool} Charge Speed → next breakpoint${tickTag}`, source: '', sourceName: 'raises bursts/sec' })
              return rows
            }
            const extra: ExtraRow[] = [...poolRows('Increased', ci, ki), ...poolRows('Additional', ca, ka)]
            if (extra.length === 0)
              extra.push({ value: '—', stat: 'Charge Speed', source: '', sourceName: offense.spell_burst_charge_ticks <= 1 ? 'already at 1 tick (30 bursts/s)' : 'no reachable breakpoint' })
            return (
              <Row label="Charge Ticks" labelColor="#9ab" breakdown={{
                title: 'Charge Ticks → next bursts/sec breakpoint', keys: [], total: offense.spell_burst_charge_ticks, totalUnit: ' ticks',
                formula: 'Charge Ticks = ceil(30 × Charge Time) — server-timed, rounds UP to a whole tick. '
                  + (offense.spell_burst_auto
                    ? 'Auto: bursts/sec = 30 ÷ ticks, so every whole tick is a real gain (only sub-tick rounding is wasted).'
                    : 'Manual: bursts/sec = 30 ÷ (ceil(charge ÷ cast)·cast). Increased dilutes against your existing '
                      + 'pool, so it needs more than Additional; with Play Safe cast speed reaches the same breakpoint.')
                  + ' (Surging, if it is the limiter, masks this.)',
                extra,
              }}>
                {offense.spell_burst_charge_ticks}
              </Row>
            )
          })()}
          <Row label="Bursts / sec" breakdown={{
            title: 'Bursts per Second', keys: [], total: offense.spell_burst_rate, totalUnit: ' /s',
            formula: offense.spell_burst_auto
              ? '30 ÷ Charge Ticks  (auto: fires the tick it is fully charged)'
              : '30 ÷ (cast-aligned charge period)  (manual: waits for the next cast at/after the charge tick)',
            extra: [
              { value: `${offense.spell_burst_charge_ticks} ticks`, stat: 'Charge Ticks', source: 'Tick', sourceName: 'ceil(30 × Charge Time)' },
              { value: offense.spell_burst_auto ? 'Auto' : 'Manual', stat: 'Trigger', source: '', sourceName: offense.spell_burst_auto ? 'instant at full charge' : 'gated by cast rate' },
              ...(offense.spell_burst_auto ? [] : [{ value: `${dec(offense.skills_per_second)} /s`, stat: 'Cast Rate', source: '', sourceName: 'player casts/sec (30-capped)' }]),
            ],
          }}>{dec(offense.spell_burst_rate)}</Row>
          <Row label="Effective casts / sec" breakdown={{
            title: 'Effective Casts per Second', keys: [],
            total: offense.spell_burst_casts_per_burst * offense.spell_burst_rate, totalUnit: ' /s',
            formula: 'Casts per Burst × Bursts per Second',
            extra: [
              { value: `${offense.spell_burst_casts_per_burst}`, stat: 'Casts / Burst', source: '', sourceName: 'M + 1' },
              { value: `${dec(offense.spell_burst_rate)} /s`, stat: 'Bursts / sec', source: '', sourceName: '' },
            ],
          }}>{dec((offense.spell_burst_casts_per_burst * offense.spell_burst_rate))}</Row>
          <Row label="Trigger" breakdown={{
            title: 'Spell Burst Trigger', keys: [],
            formula: offense.spell_burst_auto
              ? 'Auto-trigger: Spell Burst fires the instant it is fully charged — you do not cast manually, so only burst casts count.'
              : 'Manual: you cast the skill yourself; a cast at full charge triggers the burst, and the casts you make between bursts are also counted.',
            extra: [offense.spell_burst_auto
              ? { value: '', stat: 'Source', source: '', sourceName: offense.spell_burst_auto_source || 'Auto-trigger' }
              : { value: '', stat: 'Source', source: '', sourceName: 'Manual cast (base) — Solid River / Vorax / Burst Activation switch to Auto' }],
          }}>{offense.spell_burst_auto ? 'Auto' : 'Manual'}</Row>
          {/* DPS rows are damage-model outputs — hidden in partial mode (the charge/burst mechanics above are not). */}
          {!partial && (
          <>
          <Row label="Spell Burst DPS" labelColor="#9ad">
            <span style={{ color: '#7fb0e0' }}>{fmtNum(offense.spell_burst_dps_vs_target)}</span>
          </Row>
          {!offense.spell_burst_auto && (
            <Row label="Non Spell Burst DPS" breakdown={{
              title: 'Non Spell Burst DPS', keys: [], total: offense.non_spell_burst_dps_vs_target, totalUnit: '',
              formula: 'Casts made BETWEEN bursts (manual only) — normal casts that do NOT get the Spell Burst Hit '
                + 'Damage pool. = per-normal-cast × (cast rate − bursts/sec). Auto-trigger has none (you do not cast manually).',
              extra: [
                { value: `${dec(Math.max(0, offense.skills_per_second - offense.spell_burst_rate))} /s`, stat: 'Normal casts / sec', source: '', sourceName: 'cast rate − bursts/sec' },
              ],
            }}>{fmtNum(offense.non_spell_burst_dps_vs_target)}</Row>
          )}
          <Row label="Combined DPS" labelColor="#9ad" breakdown={{
            title: 'Combined Skill DPS', keys: [], total: offense.total_dps_vs_target, totalUnit: '',
            formula: offense.spell_burst_auto
              ? 'Auto-trigger: all output is Spell Burst (you do not cast manually).'
              : 'Manual: Spell Burst casts + the normal casts you make between bursts.',
            extra: [
              { value: fmtNum(offense.spell_burst_dps_vs_target), stat: 'Spell Burst DPS', source: '', sourceName: `${offense.spell_burst_casts_per_burst} casts/burst × ${dec(offense.spell_burst_rate)}/s` },
              ...(offense.spell_burst_auto ? [] : [{ value: fmtNum(offense.non_spell_burst_dps_vs_target), stat: 'Non Spell Burst DPS', source: '', sourceName: 'casts between bursts' }]),
            ],
          }}>
            <span style={{ color: '#f0c070' }}>{fmtNum(offense.total_dps_vs_target)}</span>
          </Row>
          </>
          )}
        </StatPanel></GridBox>
      )}

      {(offense.demolisher_mode ?? '') !== '' && (
        <GridBox><StatPanel title="Demolisher" accent={AMBER}
          info="A Demolisher skill holds at most one Demolisher Charge, regained over time (base every 3 s, sped by Demolisher Charge Speed increased). The primary fissure lands on every cast; a charged cast consumes the charge to add the secondary explosion. Restoration is smooth real-time. If restoration is slower than your cast cadence, only some casts are charged (a mismatch). Frequent Quake replaces the explosion with 5 fissure hits; Cripple penalises the spreading fissure but exempts the explosion; Collapse amps the fissure ticks.">
          <Row label="Cast Mode" breakdown={{
            title: 'Demolisher Cast Mode', keys: [],
            formula: offense.demolisher_mode === 'rhythm'
              ? 'Rhythm: an Activation Medium auto-triggers the skill at a fixed interval R (cast rate = 1/R).'
              : 'Manual: cast rate = your attack rate (APS).',
            extra: [{ value: offense.demolisher_mode === 'rhythm' ? 'Rhythm' : 'Manual', stat: 'Mode', source: '', sourceName: '' }],
          }}>{offense.demolisher_mode === 'rhythm' ? 'Rhythm' : 'Manual'}</Row>
          {(offense.demolisher_rhythm_interval ?? 0) > 0 && (
            <Row label="Rhythm Interval (R)" breakdown={{
              title: 'Rhythm Interval', keys: [], total: offense.demolisher_rhythm_interval, totalUnit: ' s',
              formula: 'The Activation Medium: Rhythm trigger interval. Override via the Config “Rhythm Interval Override”.',
            }}>{dec(offense.demolisher_rhythm_interval ?? 0)} s</Row>
          )}
          <Row label="Restoration Time" breakdown={{
            title: 'Demolisher Charge Restoration', keys: ['demolisher_charge_speed_inc'],
            total: offense.demolisher_restoration_time, totalUnit: ' s',
            extra: [{ value: `${dec(offense.demolisher_base_restore ?? 0)} s`, stat: 'Base', source: 'Baseline', sourceName: 'Base restoration' }],
            formula: 'Base ÷ (1 + Σ Demolisher Charge Speed Increased). Additional does NOT apply.',
          }}>{dec(offense.demolisher_restoration_time ?? 0)} s</Row>
          <Row label="Charge Speed (Increased)" breakdown={{
            title: 'Demolisher Charge Speed — Increased', keys: ['demolisher_charge_speed_inc'],
            total: offense.demolisher_charge_speed_inc, totalUnit: '%',
            formula: 'Σ Demolisher Charge Speed Increased — the only pool that shortens restoration.',
          }}>+{dec((offense.demolisher_charge_speed_inc ?? 0) * 100)}%</Row>
          <Row label="Cast Rate" breakdown={{
            title: 'Cast Rate (Primary Fissure)', keys: [], total: offense.demolisher_cast_rate, totalUnit: ' /s',
            formula: offense.demolisher_mode === 'rhythm' ? '1 ÷ Rhythm Interval' : 'Attack rate (APS)',
          }}>{dec(offense.demolisher_cast_rate ?? 0)} /s</Row>
          <Row label="Charged Rate" breakdown={{
            title: 'Charged Rate (Secondary Explosion)', keys: [], total: offense.demolisher_charged_rate, totalUnit: ' /s',
            formula: 'min(Cast Rate, 1 ÷ Restoration Time) — a charge must be ready to consume.',
            extra: [{ value: offense.demolisher_mismatch ? 'Mismatch' : 'Every cast', stat: 'Charged', source: '',
              sourceName: offense.demolisher_mismatch ? 'restoration slower than cadence' : 'restoration keeps up' }],
          }}>{dec(offense.demolisher_charged_rate ?? 0)} /s</Row>
          {(() => {
            const rts = offense.demolisher_restore_to_sustain ?? 0
            const drop = offense.demolisher_cdr_droppable ?? 0
            const under = !!offense.demolisher_under_breakpoint
            const hint = under
              ? `+${dec(rts * 100)}% more Increased Charge Speed → the secondary fires on EVERY cast`
              : (drop > 0 ? `You can drop up to ${dec(drop * 100)}% Increased Charge Speed and still charge every cast`
                          : 'Exactly at the breakpoint — every cast is charged')
            return (
              <Row label="Breakpoint" labelColor="#9ab" breakdown={{
                title: 'Restoration ↔ Cadence Breakpoint', keys: [],
                formula: 'Every cast is charged when Restoration Time ≤ the cast cadence, i.e. (1 + Increased) ≥ Base ÷ cadence. '
                  + 'Below it, only some casts add the explosion; above it you have headroom to drop charge speed.',
                extra: [{ value: under ? 'Under' : 'At/Over', stat: 'Status', source: '', sourceName: hint }],
              }}>{under ? `+${dec(rts * 100)}% to sustain` : (drop > 0 ? `-${dec(drop * 100)}% droppable` : 'At breakpoint')}</Row>
            )
          })()}
          {offense.demolisher_frequent_quake && (
            <Row label="Frequent Quake" breakdown={{
              title: 'Frequent Quake', keys: [],
              formula: 'The max-spread fissure lasts 1.5 s and, instead of exploding, deals 5 fissure hits (1 + 4×0.4 s).',
            }}>5 fissure hits</Row>
          )}
          {(offense.demolisher_collapse_pct ?? 0) > 0 && (
            <Row label="Collapse" labelColor="#9ab" breakdown={{
              title: 'Collapse', keys: [], total: offense.demolisher_collapse_pct, totalUnit: '%',
              formula: 'Amps overlapping fissure ticks: floor(1.6 ÷ R) × 0.5 × roll. Needs Frequent-Quake persistence + '
                + 'auto/rhythm casting. Approximate at the R = 0.8 / 0.4 floor boundaries (time-averaged).',
              extra: [{ value: `+${dec((offense.demolisher_collapse_pct ?? 0) * 100)}%`, stat: 'Fissure tick amp', source: 'Collapse', sourceName: 'floor(1.6 ÷ R) × 0.5 × roll' }],
            }}>+{dec((offense.demolisher_collapse_pct ?? 0) * 100)}%</Row>
          )}
          <Row label="Fissure Hits" breakdown={{
            title: 'Fissure Hits (Config)', keys: [],
            formula: 'The Config “Groundshaker Fissure Hits” selector — Both / Primary Fissure only / Secondary Explosion only.',
          }}>{offense.demolisher_area_mode === 'primary' ? 'Primary only'
              : offense.demolisher_area_mode === 'secondary' ? 'Secondary only' : 'Both'}</Row>
          <Row label="Primary Fissure DPS" labelColor="#9ad">
            <span style={{ color: '#f0c070' }}>{fmtNum(offense.demolisher_primary_dps ?? 0)}</span>
          </Row>
          <Row label={offense.demolisher_frequent_quake ? 'Fissure Ticks DPS' : 'Secondary Explosion DPS'} labelColor="#9ad">
            <span style={{ color: '#f0c070' }}>{fmtNum(offense.demolisher_secondary_dps ?? 0)}</span>
          </Row>
          <Row label="Combined DPS" labelColor="#9ad" breakdown={{
            title: 'Combined Skill DPS', keys: [], total: offense.total_dps_vs_target, totalUnit: '',
            formula: 'Primary fissure (every cast) + secondary explosion / fissure ticks (charged casts).',
            extra: [
              { value: fmtNum(offense.demolisher_primary_dps ?? 0), stat: 'Primary', source: '', sourceName: `${dec(offense.demolisher_cast_rate ?? 0)}/s` },
              { value: fmtNum(offense.demolisher_secondary_dps ?? 0), stat: offense.demolisher_frequent_quake ? 'Fissure Ticks' : 'Secondary', source: '', sourceName: `${dec(offense.demolisher_charged_rate ?? 0)}/s` },
            ],
          }}>
            <span style={{ color: '#f0c070' }}>{fmtNum(offense.total_dps_vs_target)}</span>
          </Row>
        </StatPanel></GridBox>
      )}

      {offense.wind_rhythm_active && (
        <GridBox><StatPanel title="Wind Rhythm" accent={SKYBLUE}
          info="Wind Rhythm auto-triggers the supported skill off a per-tier base cooldown, sped by Cooldown Recovery plus a share of your Cast Speed. It is a server-timed countdown (30 Hz), so the trigger rate only steps at whole-tick crossings (like Spell Burst / Tangle) — extra CDR/cast speed only helps when it crosses a tick.">
          <Row label="Base Cooldown" breakdown={{
            title: 'Wind Rhythm Base Cooldown', keys: [], total: offense.wind_rhythm_base_cooldown, totalUnit: ' s',
            formula: 'Per-tier base cooldown of the Wind Rhythm medium (L0 0.5 / L1 0.6 / L2 0.7 / L3 0.8 s).',
            extra: [{ value: `${dec(offense.wind_rhythm_base_cooldown ?? 0)} s`, stat: 'Base Cooldown', source: 'Medium', sourceName: 'Activation Medium: Wind Rhythm (tier)' }],
          }}>{dec(offense.wind_rhythm_base_cooldown ?? 0)} s</Row>
          <Row label="Cast Speed → CDR share" breakdown={{
            title: 'Cast Speed applied to Cooldown Recovery', keys: [], total: offense.wind_rhythm_bonus, totalUnit: '%',
            formula: 'The medium applies this % of your Cast Speed (increased × (1 + additional)) to Cooldown Recovery Speed of the trigger.',
            extra: [{ value: `${dec((offense.wind_rhythm_bonus ?? 0) * 100)}%`, stat: 'Cast Speed → CDR', source: 'Medium', sourceName: 'Wind Rhythm roll (per tier)' }],
          }}>{dec((offense.wind_rhythm_bonus ?? 0) * 100)}%</Row>
          <Row label="Trigger Rate" breakdown={{
            title: 'Wind Rhythm Trigger Rate', keys: [], total: offense.wind_rhythm_rate, totalUnit: ' /s',
            formula: 'raw = base ÷ (1 + CDR increased + share × cast-speed) ÷ (1 + CDR additional); server = ceil(raw × 30) ÷ 30 (tick-rounded).',
            extra: [
              { value: `${offense.wind_rhythm_ticks} ticks`, stat: 'Cadence', source: 'Tick', sourceName: 'ceil(raw × 30)' },
              { value: `${dec(offense.wind_rhythm_cast_time ?? 0)} s`, stat: 'Server cast time', source: '', sourceName: 'ticks ÷ 30' },
            ],
          }}>{dec(offense.wind_rhythm_rate ?? 0)} /s</Row>
          {(() => {
            const cdr = offense.wind_rhythm_cdr_to_next ?? 0
            const cast = offense.wind_rhythm_cast_to_next ?? 0
            const wind = offense.wind_rhythm_wind_to_next ?? 0
            const extra: ExtraRow[] = []
            if (cdr > 0) extra.push({ value: `+${dec(cdr * 100)}%`, stat: 'Increased CDR → next tick', source: '', sourceName: 'raises trigger rate' })
            if (cast > 0) extra.push({ value: `+${dec(cast * 100)}%`, stat: 'Increased Cast Speed → next tick', source: '', sourceName: 'via the CDR share' })
            if (wind > 0) extra.push({ value: `+${dec(wind * 100)}%`, stat: 'Wind-bonus % → next tick', source: '', sourceName: 'raises the cast-speed share' })
            if (!extra.length) extra.push({ value: '—', stat: 'Breakpoint', source: '', sourceName: (offense.wind_rhythm_ticks ?? 0) <= 1 ? 'already at 1 tick (30/s)' : 'no reachable breakpoint' })
            return (
              <Row label="Next breakpoint" labelColor="#9ab" breakdown={{
                title: 'Next faster tick', keys: [], total: offense.wind_rhythm_ticks, totalUnit: ' ticks',
                formula: 'The trigger rate is tick-quantized. Each lever below independently reaches the next faster tick.',
                extra,
              }}>{offense.wind_rhythm_ticks} ticks</Row>
            )
          })()}
        </StatPanel></GridBox>
      )}

      {(offense.channeled_max_stacks ?? 0) > 0 && (
        <GridBox><StatPanel title="Channeled" accent={SKYBLUE}
          info={'Gains 1 channeled stack per use (the first round from 0 gains 1 + Min). '
            + (offense.channeled_behavior === 'reset'
              ? 'At max stacks it dumps ALL stacks and fires its burst form, then ramps again — so the continuous form fires every use while the burst fires once per cycle.'
              : 'Holds at max while channeling.')
            + ((offense.channeled_attack_frequency ?? 0) > 0
              ? ' The damage is dealt by a persistent entity striking at its own Attack Frequency (below), not the channel rate.'
              : '')}>
          <Row label="Max Channeled Stacks" breakdown={{
            title: 'Max Channeled Stacks', keys: ['max_channeled_stacks_flat'], total: offense.channeled_max_stacks, totalUnit: '',
            formula: 'skill base + Σ +Max Channeled Stacks',
          }}>{offense.channeled_max_stacks}</Row>
          <Row label="Min Channeled Stacks" breakdown={{
            title: 'Min Channeled Stacks', keys: ['min_channeled_stacks_flat'], total: offense.channeled_min_stacks, totalUnit: '',
            formula: 'Σ +Min Channeled Stacks — the first round from 0 gains 1 + Min (shortens the ramp)',
          }}>{offense.channeled_min_stacks}</Row>
          {/* Channeled ATTACKS (Split Shot: Rapid Advance) fire at the SMOOTH attack rate — no 30 Hz breakpoint —
              so the attack rate is shown in the normal Attacks-per-Second row above, not a channel-specific one. */}
          {(offense.channeled_attack_frequency ?? 0) > 0 && (
            <>
              <Row label="Channel Rate" breakdown={{
                title: 'Channel Rate', keys: ['cast_speed_inc', 'cast_speed_additional', 'channeled_cast_speed_inc'],
                total: offense.skills_per_second, totalUnit: ' /s',
                formula: '1 ÷ Cast Time × (1 + Increased) × Additional — how fast channeled stacks build (0 → Max)',
              }}>{dec(offense.skills_per_second)} /s</Row>
              <Row label="Gale Attack Frequency" breakdown={{
                title: 'Gale Attack Frequency', keys: ['cast_speed_inc', 'cast_speed_additional', 'channeled_attack_frequency_additional'],
                total: offense.channeled_attack_frequency, totalUnit: ' /s',
                formula: 'Base Attack Frequency × cast-speed multiplier × (1 + additional Gale Attack Frequency) — the persistent entity\'s strike rate (the damage rate)',
                extra: [{ value: '1.5 /s', stat: 'Base Attack Frequency', source: 'Baseline', sourceName: offense.skill_name }],
              }}>{dec(offense.channeled_attack_frequency)} /s</Row>
            </>
          )}
          {offense.channeled_behavior === 'reset' && (
            <>
              <Row label="Uses / Cycle" breakdown={{
                title: 'Uses per Reset Cycle', keys: [], total: offense.channeled_rounds_per_cycle, totalUnit: '',
                formula: 'max(1, Max − Min) — uses to ramp 0 → Max before the dump',
                extra: [
                  { value: `${offense.channeled_max_stacks}`, stat: 'Max', source: '', sourceName: 'Max Channeled Stacks' },
                  { value: `${offense.channeled_min_stacks}`, stat: 'Min', source: '', sourceName: 'Min Channeled Stacks' },
                ],
              }}>{dec(offense.channeled_rounds_per_cycle)}</Row>
              <Row label="Burst Rate" breakdown={{
                title: 'Reset Burst Rate', keys: [], total: offense.channeled_burst_rate, totalUnit: ' /s',
                formula: 'Cast Rate ÷ Uses per Cycle — how often the dump/burst form fires',
                extra: [
                  { value: `${dec(offense.skills_per_second)} /s`, stat: 'Cast Rate', source: '', sourceName: 'uses/sec' },
                  { value: `${dec(offense.channeled_rounds_per_cycle)}`, stat: 'Uses / Cycle', source: '', sourceName: 'max(1, Max − Min)' },
                ],
              }}>{dec(offense.channeled_burst_rate)} /s</Row>
            </>
          )}
        </StatPanel></GridBox>
      )}

      {/* Damaging-ailment boxes (Ignite=fire / Wilt=erosion / Trauma=physical) — informational: inflict chance +
          scaling mods, with DoT damage flagged NYI (not modeled). Shown when this skill deals the matching type
          (or Show-all). Per-skill scoping + "cannot inflict" override chains in the breakdown are Phase-2. */}
      {/* Minions don't model ailments/CC and have no minion-scoped ailment pools, so these player-mechanic
          boxes are hidden in minion mode (only minion sources belong in a minion's view). */}
      {!minion && (hasDot || (dealsType('fire') && (offense.affliction?.true_flame_fire_taken ?? 0) > 0) || showAll) && offense.affliction && (
        <GridBox><AfflictionPanel affliction={offense.affliction} /></GridBox>
      )}

      {!minion && AILMENTS.filter(a => (canHit && dealsType(a.dtype)) || showAll).map(a => {
        const chance = stat(a.chanceKey)
        return (
          <GridBox key={a.key}>
            <StatPanel title={a.name} accent={a.accent}
              info={`Chance to inflict ${a.name} on hit (${a.dtype} damage), plus the build's ${a.name} scaling. The damage-over-time itself is not modeled yet (Damage: NYI).`}>
              <Row label="Chance" breakdown={{
                title: `${a.name} Chance`, keys: [a.chanceKey], total: chance, totalUnit: '%',
                formula: `Σ ${a.name} Chance${generalAilmentChance > 0 ? ' (+ Damaging Ailment Chance)' : ''}`,
              }}>{dec(chance * 100)}%</Row>
              {a.mods.map(m => {
                const v = stat(m.keys[0])
                return (
                  <Row key={m.label} label={m.label} breakdown={{ title: `${a.name} — ${m.label}`, keys: m.keys, total: v, totalUnit: '%', formula: `Σ ${a.name} ${m.label}` }}>
                    {v !== 0 ? `+${dec(v * 100)}%` : '+0%'}
                  </Row>
                )
              })}
              <Row label="Damage" labelColor="#c8645a">NYI</Row>
            </StatPanel>
          </GridBox>
        )
      })}

      {/* Non-damage ailment boxes (Numbed=lightning / Frostbite=cold / Freeze=cold) — debuffs on the target.
          Gated to skills that deal the matching type. */}
      {!minion && NONDMG.filter(n => (canHit && dealsType(n.dtype)) || showAll).map(n => (
        <GridBox key={n.key}>
          <StatPanel title={n.name} accent={n.accent}
            info={n.note ?? `${n.name} debuff applied to enemies hit by ${n.dtype} damage. Values are the build's ${n.name} scaling.`}>
            {n.rows.length > 0
              ? n.rows.map(r => {
                  const v = stat(r.keys[0])
                  return (
                    <Row key={r.label} label={r.label} breakdown={{ title: `${n.name} — ${r.label}`, keys: r.keys, total: v, totalUnit: '%', formula: `Σ ${n.name} ${r.label}` }}>
                      {v !== 0 ? `+${dec(v * 100)}%` : '+0%'}
                    </Row>
                  )
                })
              : <Row label="Status" labelColor="#888">applied · <span style={{ color: '#c8645a' }}>NYI</span></Row>}
            {n.statusNYI && (
              <Row label={n.statusNYI} labelColor="#888"><span style={{ color: '#c8645a' }}>NYI</span></Row>
            )}
          </StatPanel>
        </GridBox>
      ))}

      {/* Crowd Control — chance-only stats (the effects beyond chance aren't simulated). */}
      {!minion && ((canHit && ccActive.length > 0) || showAll) && (
        <GridBox>
          <StatPanel title="Crowd Control" accent={GREY}
            info="Chance to apply each crowd-control effect on hit. The effects themselves (duration, distance, etc.) aren't simulated yet.">
            {(showAll ? CC : ccActive).map(c => {
              const v = stat(c.key)
              return (
                <Row key={c.key} label={c.label} breakdown={{ title: `${c.label} Chance`, keys: [c.key], total: v, totalUnit: '%', formula: `Σ ${c.label} Chance` }}>
                  {dec(v * 100)}%
                </Row>
              )
            })}
          </StatPanel>
        </GridBox>
      )}

      {/* Multistrike (attack skills incl. minions): the auto-repeat DPS multiplier + its inputs. Shown when the
          skill has Multistrike Chance, or with Show-all (minions included — a minion CAN multistrike). All rows
          read the offense's own multistrike_* fields — no player stat-map keys — so it's safe for a minion. */}
      {((offense.multistrike_chance ?? 0) > 0 || showAll) && (
        <GridBox><StatPanel title="Multistrike" accent={AMBER}
          info="Using an attack skill has a chance to auto-repeat it: every full 100% chance = +1 guaranteed repeat, the leftover is the chance of one more. Each repeat pays its own attack time (repeats get +20% increased attack speed) and deals increasing damage (the n-th hit of a chain gets (n−1) increment stacks; Initial Count pre-stacks it). DPS multiplier = expected chain damage ÷ (rate × expected chain time).">
          {/* The multiplier is a factor on a DPS that isn't modeled in partial mode — hidden there. */}
          {!partial && (
            <Row label="DPS Multiplier" labelColor="#d8b878"><span style={{ color: '#f0c070' }}>×{dec(offense.multistrike_mult ?? 1)}</span></Row>
          )}
          <Row label="Chance">{dec((offense.multistrike_chance ?? 0) * 100)}%</Row>
          <Row label="Repeat Attack Speed" breakdown={{
            title: 'Repeat Attack Speed', keys: [], total: offense.multistrike_repeat_aps ?? 0, totalUnit: ' /s',
            formula: 'Base Attack Rate × (1 + Increased AS + 0.20) ÷ (1 + Increased AS) — repeats gain +20% INCREASED attack speed; the first hit of a chain does not.',
            extra: [{ value: `${dec(offense.skills_per_second)} /s`, stat: 'Base Attack Rate', source: 'Rate', sourceName: 'first hit / no multistrike' }],
          }}>{dec(offense.multistrike_repeat_aps ?? 0)} /s</Row>
          <Row label="Avg Count">{dec(offense.multistrike_avg_count ?? 0)}</Row>
          <Row label="Max Count">{offense.multistrike_max_count ?? 0}</Row>
          <Row label="Damage Increment / stack">+{dec((offense.multistrike_increment ?? 0) * 100)}%</Row>
          {(offense.multistrike_chain ?? []).length > 0 && (
            <>
              <div style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: '#888', margin: '6px 0 2px' }}>Chain length</div>
              {(offense.multistrike_chain ?? []).map(ch => (
                <Row key={ch.count} label={`${ch.count} attacks`}>{dec(ch.prob * 100)}%</Row>
              ))}
            </>
          )}
        </StatPanel></GridBox>
      )}

      {/* Shadow Strike (Thunder Spike): casting summons Max Shadows shadows that each repeat the player's
          attack once against the same target. Multiple Shadows landing on that target take their OWN Shotgun
          Effect falloff — first Shadow 100%, each further Shadow 30% (glossary 136 "Phantom") — so that
          falloff lives HERE, not in the Shotgunning box above (which only covers same-target projectiles/
          blades and cast-level same-target hits; it never reads shadow_* fields). Gated on the skill carrying
          the "Shadow Strike" tag (the same signal engine.compute uses to populate shadow_* at all) rather than
          shadow_count > 0, so the box still surfaces — at 0 Shadows — for a Shadow Strike skill with nothing
          granting Shadow Quantity yet, instead of silently vanishing. */}
      {(hasTag(offense, 'shadow strike') || showAll) && (
        <GridBox><StatPanel title="Shadow Strike" accent={AMBER}
          info="Casting summons Max Shadows shadows that each repeat your attack once against the same target. The first Shadow lands at 100%, each further Shadow retains 30% (Shotgun Effect falloff coefficient 70%, glossary 136 'Phantom') — independent of your own hit, which is never subject to this falloff. Σ additional Shadow Damage scales ONLY the shadow portion. Despised Shadow's chance to gain bonus Shadows folds into an expected-value mix rather than a rounded average, since the falloff formula is nonlinear in shadow count.">
          {/* The multiplier is a factor on a DPS that isn't modeled in partial mode — hidden there. */}
          {!partial && (
            <Row label="DPS Multiplier" labelColor="#d8b878"><span style={{ color: '#f0c070' }}>×{dec(offense.shadow_mult ?? 1)}</span></Row>
          )}
          <Row label="Max Shadows" breakdown={{
            title: 'Max Shadow Quantity', keys: ['max_shadow_quantity_flat'], total: offense.shadow_count ?? 0, totalUnit: '',
            formula: 'Σ Shadow Quantity — gear / support / talent lines granting +Shadow Quantity',
          }}>{offense.shadow_count ?? 0}</Row>
          <Row label="Tracking Distance" breakdown={{
            title: 'Shadow Tracking Distance', keys: ['shadow_strike_tracking_area_inc'], total: offense.shadow_tracking_distance ?? 9.5, totalUnit: 'm',
            formula: 'Base 9.5 m × (1 + total Tracking Area contribution). Not affected by Skill Area.',
            extra: [{ value: '9.5 m', stat: 'Base tracking distance', source: 'Baseline', sourceName: 'Shadow Strike' }],
          }}>{dec(offense.shadow_tracking_distance ?? 9.5)} m</Row>
          {(offense.shadow_chance_pct ?? 0) > 0 && (
            <>
              <Row label="Bonus-Shadow Chance" breakdown={{
                title: 'Chance for Bonus Shadows', keys: ['shadow_chance_pct'], total: offense.shadow_chance_pct ?? 0, totalUnit: '%',
                formula: 'Despised Shadow — chance to gain +K Shadows when using the Shadow Strike skill',
              }}>{dec((offense.shadow_chance_pct ?? 0) * 100)}%</Row>
              <Row label="Bonus Shadows (+K)" breakdown={{
                title: 'Bonus Shadow Quantity', keys: ['shadow_chance_quantity_flat'], total: offense.shadow_chance_quantity ?? 0, totalUnit: '',
                formula: 'Σ Shadow chance quantity — added to Max Shadows on the chance-hit branch',
              }}>{dec(offense.shadow_chance_quantity ?? 0)}</Row>
              <Row label="Expected-Value Mix" labelColor="#9ab">
                {dec((1 - (offense.shadow_chance_pct ?? 0)) * 100)}%·f({offense.shadow_count ?? 0}) + {dec((offense.shadow_chance_pct ?? 0) * 100)}%·f({(offense.shadow_count ?? 0) + Math.round(offense.shadow_chance_quantity ?? 0)})
              </Row>
            </>
          )}
          <Row label="Additional Shadow Damage" breakdown={{
            title: 'Σ Additional Shadow Damage', keys: ['shadow_dmg_additional'], total: offense.shadow_dmg_additional ?? 0, totalUnit: '%',
            formula: 'Σ additional Shadow Damage — scales only the shadow portion of the delivery, never the player\'s own hit',
          }}>+{dec((offense.shadow_dmg_additional ?? 0) * 100)}%</Row>
          <div style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: '#888', margin: '6px 0 2px' }}>Same-target falloff (per Shadow)</div>
          <Row label="First Shadow">100%</Row>
          <Row label="Each further Shadow">30%</Row>
          <div style={{ fontSize: 11, color: '#8a9', lineHeight: 1.45, margin: '4px 0 2px' }}>
            f(N) = 1 (your hit) + (1 + 0.30×(N−1)) × (1 + Σ additional Shadow Damage) — folded into total_dps as shadow_mult, in the same slot as the cast / tangle / spell-burst / multistrike delivery multipliers.
          </div>
        </StatPanel></GridBox>
      )}

      {/* Stub boxes for player mechanics the engine doesn't model yet (Combo / Demolisher / Barrage). These are
          PLAYER mechanics with no minion analogue, so they never show in minion mode (even with Show-all).
          The modeled mechanics above (Tangle / Spell Burst / Channeled / Multistrike) render real data instead. */}
      {!minion && MECH_STUBS.filter(m => showAll || hasTag(offense, m.tag)).map(m => (
        <GridBox key={m.tag}><MechanicStubPanel label={m.label} note={m.note} /></GridBox>
      ))}

      {/* Consume boxes — player-only, not wired yet (Show-all reveals them). Hidden in minion mode. */}
      {!minion && showAll && (
        <>
          <GridBox><MechanicStubPanel label="Mana Consume" note="Mana consumed by this skill (per cast / over time) is not wired yet." /></GridBox>
          <GridBox><MechanicStubPanel label="Life Consume" note="Life consumed by this skill (per cast / over time) is not wired yet." /></GridBox>
        </>
      )}
      </MasonryGrid>
    </>
    </BreakdownCtx.Provider>
  )
}

// ── Defense panels ────────────────────────────────────────────────────────────

function SubRow({ label, children, breakdown }: { label: string; children: React.ReactNode; breakdown?: { title: string; keys: string[]; total?: number; totalUnit?: string; extra?: ExtraRow[]; localGearSources?: LocalGearDefenseSource[]; formula?: string; sections?: BreakdownSection[]; totalSuffix?: string } }) {
  const ctx = useContext(BreakdownCtx)
  // 'right-start' top-aligns the breakdown with its row and grows DOWNWARD (flips to left-start with no room on
  // the right) — a tall breakdown near the top of the screen no longer centers on the row and overflows the top.
  const tip = useFloatingTooltip({ anchor: 'element', side: 'right-start', trigger: 'hover', pinnable: true, interactive: true, openDelay: 90 })
  const bd = !!breakdown && !!ctx
  return (
    <>
      <div {...(bd ? tip.triggerProps : {})}
        style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0', fontSize: 12, borderBottom: '1px solid rgba(255,255,255,0.03)', cursor: bd ? 'pointer' : undefined, outline: bd && tip.open ? '1px solid #fff' : undefined, outlineOffset: bd && tip.open ? 3 : undefined, background: bd && tip.open ? 'rgba(255,255,255,0.06)' : undefined }}>
        <span style={{ color: '#666' }}>{label}</span>
        <span style={{ color: '#e0e0e0', fontVariantNumeric: 'tabular-nums' }}>{children}</span>
      </div>
      {bd && tip.open && (
        <FloatingPortal>
          <div className="tooltip tooltip--breakdown" {...tip.floatingProps}>
            <BreakdownBody title={breakdown!.title} keys={breakdown!.keys} ctx={ctx!} totalOverride={breakdown!.total} totalUnit={breakdown!.totalUnit} extra={breakdown!.extra} localGearSources={breakdown!.localGearSources} formula={breakdown!.formula} sections={breakdown!.sections} totalSuffix={breakdown!.totalSuffix} />
          </div>
        </FloatingPortal>
      )}
    </>
  )
}

function fmtPct(v: number): string { return `${(v * 100).toFixed(0)}%` }
function fmtPct2(v: number): string { return `${dec((v * 100))}%` }
// Display "rounded against the player" (floored) — used in the elixir tab so a shown value never overstates what
// the engine actually uses (e.g. 1.59 projectiles → 1, 206.7% → 206%), and the row matches its breakdown total.
function floorPct(v: number): string { return `${Math.floor(v * 100)}%` }
function fmtGrantFloor(stat: string, amt: number): string {
  return /_flat$/.test(stat) ? `${Math.floor(amt)}` : floorPct(amt)
}
function fmtSignedPct(v: number): string { return `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)}%` }
function fmtMult(v: number): string { return `×${dec((1 + v))}` }

// ── Middle-column panels: Attributes / Blessings / Utility ──────────────────────

function AttributesPanel({ statMap }: { statMap: Record<string, StatEntry> }) {
  const row = (key: string, label: string, comp: string[]) => (
    <Row key={key} label={label} labelColor={ATTR_COLOR[key]} breakdown={{ title: label, keys: comp, total: statMap[key]?.total ?? 0, formula: DEF_FORMULA }}>
      {fmtNum(statMap[key]?.total ?? 0)}
    </Row>
  )
  return (
    <StatPanel title="Attributes" accent="#c0a040">
      {row('strength', 'Strength', ['strength_flat', 'all_stats_flat', 'strength_inc', 'all_stats_inc', 'strength_additional'])}
      {row('dexterity', 'Dexterity', ['dexterity_flat', 'all_stats_flat', 'dexterity_inc', 'all_stats_inc', 'dexterity_additional'])}
      {row('intelligence', 'Intelligence', ['intelligence_flat', 'all_stats_flat', 'intelligence_inc', 'all_stats_inc', 'intelligence_additional'])}
    </StatPanel>
  )
}

// Strip "+5% " and " per Focus Blessing" / trailing "(Source)" from a blessing line → just the descriptor.
function blessingDesc(text: string): string {
  return text.replace(/^[+-][\d.]+\s*%?\s*/, '').replace(/\s*per\b.*?Blessing\b/i, '').replace(/\s*\([^)]*\)\s*$/, '').trim()
}

function BlessingsPanel({ blessings }: { blessings: BlessingSummary[] | null | undefined }) {
  if (!blessings || blessings.length === 0) return null
  return (
    <StatPanel title="Blessings" accent="#9a8ac0">
      {blessings.map(b => {
        // Each effect → a breakdown row (its total + the override source if the base effect was changed).
        const extra = b.effects.map(e => {
          const m = e.text.match(/\(([^)]+)\)\s*$/)   // trailing "(Divine Grace)" etc.
          return {
            value: fmtSignedPct(e.total),
            stat: blessingDesc(e.text),
            source: b.overridden ? 'Override' : 'Base',
            sourceName: m ? m[1] : '',
          }
        })
        return (
          <Row key={b.type} label={b.label.replace(' Blessing', '')}
            breakdown={{ title: `${b.label} — ${Math.round(b.stacks)}/${Math.round(b.max)}`, keys: [], extra, formula: b.overridden ? 'base effect changed' : undefined }}>
            {`${Math.round(b.stacks)}/${Math.round(b.max)}`}
          </Row>
        )
      })}
    </StatPanel>
  )
}

function UtilityPanel({ statMap }: { statMap: Record<string, StatEntry> }) {
  // Movement speed is the NET bonus at a 0% baseline (engine already nets it; reductions go negative).
  const net = statMap['movement_speed']?.total ?? 0
  return (
    <StatPanel title="Utility" accent="#607080">
      <Row label="Movement Speed" breakdown={{ title: 'Movement Speed', keys: ['movement_speed_inc', 'movement_speed_additional'], total: net, totalUnit: '%', formula: '(1 + Increased) × (1 + Additional)' }}>
        {fmtSignedPct(net)}
      </Row>
      <Row label="Reservation (Sealing)" labelColor="#555">— NYI</Row>
    </StatPanel>
  )
}

const DEF_FORMULA = '(Base + Flat) × (1 + Increased) × Additional'
// Evasion has a character base of 2 per level gained (Help DB), folded into evasion_flat — surface it in the
// formula like Life/Mana do their 50+13/level, 40+5/level bases.
const EVASION_FORMULA = '(2/level + Flat) × (1 + Increased) × Additional'
// Life/Mana spell out the character base scaling (was buried in the base row's source name) — see
// buildCharacterContributions: 50 + 13/level life, 40 + 5/level mana.
const LIFE_FORMULA = '(50 + 13/level + Flat) × (1 + Increased) × Additional'
const MANA_FORMULA = '(40 + 5/level + Flat) × (1 + Increased) × Additional'
const RES_FORMULA = 'Σ Resist'

// "Max <type> Resistance" sub-section for a resist breakdown: a 60% baseline (the default cap, mirrors
// engine _BASE_RESIST_CAP) plus any +max-resistance sources, raisable toward the 90% absolute ceiling.
const maxResSection = (typeLabel: string, maxKey: string, maxVal: number): BreakdownSection => ({
  label: `Max ${typeLabel} Resistance`,
  keys: [maxKey],
  formula: '60% base + Σ Max (cap 90%)',
  total: maxVal / 100,   // engine reports the cap in points (e.g. 60); fmtTotalVal('%') ×100 → "60%"
  totalUnit: '%',
  extra: [{ value: '60%', stat: `Max ${typeLabel} Resistance`, source: 'Baseline', sourceName: 'Default' }],
})

// Consume-source stat keys per pool — fed as breakdown `keys` so the Consumed rows show which affixes contribute.
const _CONSUME_BASES = ['pct_current', 'pct_max', 'flat']
const LIFE_CONSUME_KEYS = [..._CONSUME_BASES.flatMap(b => [`life_consumed_${b}_per_sec`, `life_consumed_${b}_per_cast`, `life_consumed_${b}_per_attack_use`])]
const MANA_CONSUME_KEYS = [..._CONSUME_BASES.flatMap(b => [`mana_consumed_${b}_per_sec`, `mana_consumed_${b}_per_cast`, `mana_consumed_${b}_per_attack_use`])]
const ES_CONSUME_KEYS = _CONSUME_BASES.map(b => `energy_shield_consumed_${b}_per_sec`)

function DefensePanels({ defense, reservation, recovery, skillCost }: { defense: DefenseResult | null; reservation: ReservationResult | null; recovery: RecoveryResult | null; skillCost: SkillCost | null }) {
  if (!defense) {
    return <StatPanel title="Life" accent="#c03030"><div style={{ fontSize: 12, color: '#555' }}>No data.</div></StatPanel>
  }
  // Sustain rows are folded into the Life / Mana / Energy Shield panels (no separate Sustain area). Each restoration
  // row's breakdown lists its per-source contributions (per-second = total ÷ max(duration, recast)).
  const rate = (n: number) => `${fmtNum(n)}/s`
  const restoreSources = (pool: string) => (recovery?.restoration_sources ?? [])
    .filter(s => s.pool === pool)
    .map(s => {
      const div = s.divisor ?? s.duration
      // Show exactly what per-sec divides by: the window (≤ recast, or Full Uptime) vs the recast/charge cadence.
      const how = s.total <= 0 ? 'converted rate'
        : (s.recast && div >= s.recast && s.recast > s.duration)
          ? `${fmtNum(s.total)} ÷ ${dec(s.recast)}s recast`
          : `${fmtNum(s.total)} ÷ ${dec(div)}s window`
      return { value: rate(s.per_sec), stat: s.source, source: 'Restoration', sourceName: how }
    })
  // Per-pool seal breakdowns (Σ of each sealing skill's whole-number reservation), reused by the Sealed and
  // Unsealed rows so both surface the same Max − Σ-reservations math on hover/click.
  const sealRows = (pool: 'life' | 'mana') => (reservation?.per_skill ?? [])
    .filter(p => p.pool === pool)
    .map(p => ({ value: fmtNum(p.amount), stat: p.name, source: 'Reservation', sourceName: `${(p.base_fraction * 100).toFixed(0)}% seal` }))
  const sealedBreakdown = (pool: 'life' | 'mana', total: number) => ({
    title: pool === 'life' ? 'Sealed Life' : 'Sealed Mana', keys: [] as string[], total, totalUnit: '',
    formula: 'Σ per-skill reservations', extra: sealRows(pool),
  })
  const unsealedBreakdown = (pool: 'life' | 'mana', max: number, sealed: number, total: number) => ({
    title: pool === 'life' ? 'Unsealed (Available) Life' : 'Unsealed (Available) Mana', keys: [] as string[], total, totalUnit: '',
    formula: pool === 'life'
      ? 'Max Life − Sealed Life (available floored — rounds against you)'
      : 'Max Mana − Sealed Mana (available floored — rounds against you)',
    extra: [
      { value: fmtNum(max), stat: `Max ${pool === 'life' ? 'Life' : 'Mana'}`, source: 'Base', sourceName: 'Total pool' },
      { value: `−${fmtNum(sealed)}`, stat: `Sealed ${pool === 'life' ? 'Life' : 'Mana'}`, source: 'Reservation', sourceName: 'Reserved by sealing skills' },
    ],
  })
  // Match the in-game "round against the player" display: floor the available pool, then derive Sealed = Max −
  // Available so the two always sum to Max exactly (and Sealed effectively rounds up). Energy Shield is likewise
  // truncated, not rounded (Ward example: 78.81 → 78). Scoped to these pools for now; the game appears to
  // truncate every stat display (option B) — tracked in docs/BACKLOG.md.
  const availDisp = (unsealedExact: number) => Math.floor(unsealedExact)
  const sealedDisp = (max: number, unsealedExact: number) => Math.round(max) - Math.floor(unsealedExact)
  const localGearSources = (kind: string) => defense.local_gear_sources?.[kind] ?? []
  return (
    <>
      <StatPanel title="Life" accent="#c03030">
        <Row label="Max Life" breakdown={{ title: 'Max Life', keys: ['max_life_flat', 'max_life_inc', 'max_life_additional'], total: defense.max_life, formula: LIFE_FORMULA }}>{fmtNum(defense.max_life)}</Row>
        {defense.life_flat > 0 && <SubRow label="Flat Added" breakdown={{ title: 'Life — Flat Added', keys: ['max_life_flat'] }}>{fmtNum(defense.life_flat)}</SubRow>}
        {defense.life_inc !== 0 && <SubRow label="Increased" breakdown={{ title: 'Life — Increased', keys: ['max_life_inc'] }}>{fmtPct(defense.life_inc)}</SubRow>}
        {defense.life_additional !== 0 && <SubRow label="Additional" breakdown={{ title: 'Life — Additional', keys: ['max_life_additional'], total: 1 + defense.life_additional, totalUnit: '×', formula: 'Π (1 + Additional)' }}>{fmtMult(defense.life_additional)}</SubRow>}
        {/* Stable Life: the steady-state Life pool a consume build settles at (where recovery == consumption).
            Shown only when it differs from Max Life (i.e. the build self-consumes). */}
        {recovery && recovery.steady_life_pct < 99.5 && (
          <Row label="Stable Life" labelColor="#d8a050" breakdown={{
            title: 'Stable Life', keys: [], total: recovery.steady_life, totalUnit: '',
            totalSuffix: `(${dec(recovery.steady_life_pct)}% of Max Life)`,
            formula: 'Steady-state Life pool where recovery == consumption (the % your Life settles at × Max Life).',
            extra: [
              { value: fmtNum(defense.max_life), stat: 'Max Life', source: 'Base', sourceName: 'full pool' },
            ],
            // Row shows only the FLOORED pool (rounds against the player); the breakdown Total keeps the true value
            // and carries the % to its right.
          }}>{fmtNum(Math.floor(recovery.steady_life))}</Row>
        )}
        {(defense.sealed_life ?? 0) > 0 && (
          <>
            <Row label="Sealed Life" labelColor={defense.insufficient_life ? '#e05050' : '#c87820'} breakdown={sealedBreakdown('life', defense.sealed_life!)}>{fmtNum(sealedDisp(defense.max_life, defense.unsealed_life ?? defense.max_life))}</Row>
            <Row label="Unsealed Life" labelColor={defense.insufficient_life ? '#e05050' : undefined} breakdown={unsealedBreakdown('life', defense.max_life, defense.sealed_life!, defense.unsealed_life ?? defense.max_life)}>{fmtNum(availDisp(defense.unsealed_life ?? defense.max_life))}</Row>
            {defense.insufficient_life && <div style={{ fontSize: 10, color: '#e05050', marginTop: 2 }}>Insufficient Life — sealed exceeds Max Life by {fmtNum((defense.sealed_life ?? 0) - defense.max_life)} ({dec((((defense.sealed_life ?? 0) / defense.max_life - 1) * 100))}%)</div>}
          </>
        )}
        {recovery && recovery.temporary_life > 0 && (<>
          <Row label="Temporary Life" labelColor="#d08a5a" breakdown={{
            // keys pull the granting effect(s) (e.g. Elixir of Immortality) from the stat map; the row shows ONLY
            // the temporary amount, with Base / Total context in the breakdown.
            title: 'Temporary Life', keys: ['temporary_life_flat', 'temporary_life_pct'], total: recovery.temporary_life, totalUnit: '',
            formula: 'A separate pool consumed before Base Life — not counted in Max Life.',
            extra: [
              { value: fmtNum(recovery.total_max_life - recovery.temporary_life), stat: 'Base Max Life', source: 'Base', sourceName: 'Total pool' },
              { value: fmtNum(recovery.total_max_life), stat: 'Total Life', source: 'Base + Temporary', sourceName: 'consumed before Base Life' },
            ],
          }}>{fmtNum(recovery.temporary_life)}</Row>
          <Row label="Total Life" breakdown={{
            title: 'Total Life', keys: [], total: recovery.total_max_life, totalUnit: '',
            formula: 'Base Max Life + Temporary Life (consumed before Base Life).',
            extra: [
              { value: fmtNum(recovery.total_max_life - recovery.temporary_life), stat: 'Base Max Life', source: 'Base', sourceName: '' },
              { value: `+${fmtNum(recovery.temporary_life)}`, stat: 'Temporary Life', source: 'Recovery', sourceName: 'consumed before Base Life' },
            ],
          }}>{fmtNum(recovery.total_max_life)}</Row>
        </>)}
        {recovery && recovery.restoration_life_per_sec > 0 && (
          <Row label="Life Restoration" labelColor="#5fae79" breakdown={{
            title: 'Life Restoration', keys: [], total: recovery.restoration_life_per_sec, totalUnit: '',
            formula: 'Σ per-source heal rate (total/cast × Restoration Effect ÷ max(duration, recast)). Full Uptime ignores recast.',
            extra: restoreSources('life'),
          }}>{rate(recovery.restoration_life_per_sec)}</Row>
        )}
        {/* No "Excess" row: at the assumed Current Life % the overflow rate just mirrors the restoration part of
            Net Life Sustain, and what it produces (Temporary Life / ES Restoration) is already shown directly.
            excess_life_restoration is still computed backend-side to feed Immortality / Pixie Tear. */}
        {recovery && recovery.life_regain_per_sec > 0 && (
          <Row label="Life Regain" labelColor="#5fae79" breakdown={{
            title: 'Life Regain', keys: ['life_regain_inc', 'life_regain_interval_additional', 'regain_interval_additional'],
            total: recovery.life_regain_per_sec, totalUnit: '', formula: 'min(missing × Regain, 30% missing) ÷ interval (0.5s base)',
          }}>{rate(recovery.life_regain_per_sec)}</Row>
        )}
        {recovery && recovery.life_regen_per_sec > 0 && (
          <Row label="Life Regen" labelColor="#5fae79" breakdown={{
            title: 'Life Regen', keys: ['life_regen_flat', 'life_regen_inc', 'life_regen_speed_inc'],
            total: recovery.life_regen_per_sec, totalUnit: '', formula: '(Flat + % of Max Life) × (1 + Regen Speed)',
          }}>{rate(recovery.life_regen_per_sec)}</Row>
        )}
        {recovery && recovery.consumption_life_per_sec > 0 && (
          <Row label="Life Consumed" labelColor="#d06868" breakdown={{
            title: 'Life Consumed', keys: LIFE_CONSUME_KEYS, total: recovery.consumption_life_per_sec, totalUnit: '',
            formula: 'Self-consume drains per second, at the steady-state (unreserved) Life %. % current × current Life + % max × Max + flat, per-cast/use × the use rate. The skill’s own Life COST is a separate line (cost ≠ consume).',
            extra: recovery.consumed_recently_life > 0 ? [{ value: fmtNum(Math.floor(recovery.consumed_recently_life)),
              stat: 'Consumed recently (4s)', source: 'Consumption', sourceName: 'drives per-N-consumed affixes + gates' }] : undefined,
          }}>{rate(recovery.consumption_life_per_sec)}</Row>
        )}
        {recovery && recovery.skill_cost_life_per_sec > 0 && (
          <Row label="Life Cost" labelColor="#d0a060" breakdown={{
            title: 'Life Cost (skills)', keys: [], total: recovery.skill_cost_life_per_sec, totalUnit: '',
            formula: 'Every active skill’s per-cast Life cost (Arcane: Mana cost paid as Life) × its own cast/attack rate, summed. A COST, not consumption — reduces Net Life Recovery but is never counted as "consumed".',
            extra: (skillCost?.per_skill ?? []).filter(s => s.life_per_sec > 0).map(s => ({
              value: rate(s.life_per_sec), stat: s.skill_name, source: 'Skill Cost', sourceName: `${dec(s.life_per_cast)}/cast` })),
          }}>{rate(recovery.skill_cost_life_per_sec)}</Row>
        )}
        {recovery && (recovery.restoration_life_per_sec > 0 || recovery.life_regain_per_sec > 0 || recovery.life_regen_per_sec > 0 || recovery.burst_life_restore_per_sec > 0) && (
          <Row label="Net Life Recovery" labelColor={recovery.life_sustainable ? '#6ddb6d' : '#e05050'} breakdown={{
            title: 'Net Life Recovery', keys: [], total: recovery.net_life_per_sec, totalUnit: '',
            formula: 'Restoration + Regain + Regen + Spell Burst restore − Consumption − Skill Cost',
            extra: [
              ...(recovery.restoration_life_per_sec > 0 ? [{ value: `+${rate(recovery.restoration_life_per_sec)}`, stat: 'Life Restoration', source: 'Recovery', sourceName: '' }] : []),
              ...(recovery.life_regain_per_sec > 0 ? [{ value: `+${rate(recovery.life_regain_per_sec)}`, stat: 'Life Regain', source: 'Recovery', sourceName: '' }] : []),
              ...(recovery.life_regen_per_sec > 0 ? [{ value: `+${rate(recovery.life_regen_per_sec)}`, stat: 'Life Regen', source: 'Recovery', sourceName: '' }] : []),
              ...(recovery.burst_life_restore_per_sec > 0 ? [{ value: `+${rate(recovery.burst_life_restore_per_sec)}`, stat: 'Spell Burst restore', source: 'Recovery', sourceName: 'per burst trigger × burst rate' }] : []),
              ...(recovery.consumption_life_per_sec > 0 ? [{ value: `−${rate(recovery.consumption_life_per_sec)}`, stat: 'Life Consumed', source: 'Consumption', sourceName: '' }] : []),
              ...(recovery.skill_cost_life_per_sec > 0 ? [{ value: `−${rate(recovery.skill_cost_life_per_sec)}`, stat: 'Life Cost', source: 'Skill Cost', sourceName: '' }] : []),
            ],
          }}>{rate(recovery.net_life_per_sec)}</Row>
        )}
        {recovery && (recovery.consumption_life_per_sec > 0 || recovery.skill_cost_life_per_sec > 0) && !recovery.life_sustainable && (
          <div style={{ fontSize: 10, color: '#e05050', marginTop: 2 }}>
            Unsustainable{recovery.life_time_to_empty != null ? ` — empties in ${dec(recovery.life_time_to_empty)}s` : ''}
          </div>
        )}
      </StatPanel>

      <StatPanel title="Mana" accent="#3060c0">
        <Row label="Max Mana" breakdown={{ title: 'Max Mana', keys: ['max_mana_flat', 'max_mana_inc', 'max_mana_additional'], total: defense.max_mana, formula: MANA_FORMULA }}>{fmtNum(defense.max_mana)}</Row>
        {defense.mana_flat > 0 && <SubRow label="Flat Added" breakdown={{ title: 'Mana — Flat Added', keys: ['max_mana_flat'] }}>{fmtNum(defense.mana_flat)}</SubRow>}
        {defense.mana_inc !== 0 && <SubRow label="Increased" breakdown={{ title: 'Mana — Increased', keys: ['max_mana_inc'] }}>{fmtPct(defense.mana_inc)}</SubRow>}
        {defense.mana_additional !== 0 && <SubRow label="Additional" breakdown={{ title: 'Mana — Additional', keys: ['max_mana_additional'], total: 1 + defense.mana_additional, totalUnit: '×', formula: 'Π (1 + Additional)' }}>{fmtMult(defense.mana_additional)}</SubRow>}
        {/* Stable Mana: the steady-state Mana pool a mana-consume build settles at (recovery == consumption). */}
        {recovery && recovery.steady_mana_pct < 99.5 && (
          <Row label="Stable Mana" labelColor="#7090d0" breakdown={{
            title: 'Stable Mana', keys: [], total: recovery.steady_mana, totalUnit: '',
            totalSuffix: `(${dec(recovery.steady_mana_pct)}% of Max Mana)`,
            formula: 'Steady-state Mana pool where recovery == consumption (the % your Mana settles at × Max Mana).',
            extra: [{ value: fmtNum(defense.max_mana), stat: 'Max Mana', source: 'Base', sourceName: 'full pool' }],
          }}>{fmtNum(Math.floor(recovery.steady_mana))}</Row>
        )}
        {(defense.sealed_mana ?? 0) > 0 && (
          <>
            <Row label="Sealed (Reserved) Mana" labelColor={defense.insufficient_mana ? '#e05050' : '#c87820'} breakdown={sealedBreakdown('mana', defense.sealed_mana!)}>{fmtNum(sealedDisp(defense.max_mana, defense.unsealed_mana ?? defense.max_mana))}</Row>
            {(defense.sealed_mana_compensation ?? 0) > 0 && (
              <SubRow label="Sealed Mana Compensation" breakdown={{
                title: 'Sealed Mana Compensation', keys: ['sealed_mana_compensation_inc', 'sealed_mana_compensation_additional'],
                total: defense.sealed_mana_compensation, totalUnit: '%',
                formula: 'Reduces effective Sealed Mana: ÷ (1 + Σ increased)(1 + Σ additional)',
              }}>−{fmtPct2(defense.sealed_mana_compensation ?? 0)}</SubRow>
            )}
            <Row label="Unsealed (Available) Mana" labelColor={defense.insufficient_mana ? '#e05050' : undefined} breakdown={unsealedBreakdown('mana', defense.max_mana, defense.sealed_mana!, defense.unsealed_mana ?? defense.max_mana)}>{fmtNum(availDisp(defense.unsealed_mana ?? defense.max_mana))}</Row>
            {defense.insufficient_mana && <div style={{ fontSize: 10, color: '#e05050', marginTop: 2 }}>Insufficient Mana — reserved exceeds Max Mana by {fmtNum((defense.sealed_mana ?? 0) - defense.max_mana)} ({dec((((defense.sealed_mana ?? 0) / defense.max_mana - 1) * 100))}%)</div>}
          </>
        )}
        {recovery && recovery.temporary_mana > 0 && (
          <Row label="Temporary Mana" labelColor="#7090d0" breakdown={{
            title: 'Temporary Mana', keys: [], total: recovery.temporary_mana, totalUnit: '',
            formula: 'A separate pool consumed before Base Mana — not counted in Max Mana.',
          }}>{fmtNum(recovery.temporary_mana)}</Row>
        )}
        {recovery && recovery.restoration_mana_per_sec > 0 && (
          <Row label="Mana Restoration" labelColor="#5fae79" breakdown={{
            title: 'Mana Restoration', keys: [], total: recovery.restoration_mana_per_sec, totalUnit: '',
            formula: 'Σ per-source heal rate (total/cast × Restoration Effect ÷ max(duration, recast)). Full Uptime ignores recast.',
            extra: restoreSources('mana'),
          }}>{rate(recovery.restoration_mana_per_sec)}</Row>
        )}
        {recovery && recovery.mana_regen_per_sec > 0 && (
          <Row label="Mana Regen" labelColor="#5fae79" breakdown={{
            title: 'Mana Regen', keys: ['mana_regen_flat', 'mana_regen_pct', 'mana_regen_speed_inc'],
            total: recovery.mana_regen_per_sec, totalUnit: '', formula: 'Baseline (7/s + 1.75% Max Mana/s) + gear/talent Flat + % of Max Mana',
            extra: [{ value: `+${rate(recovery.base_mana_regen_per_sec)}`, stat: 'Base Mana Regen', source: 'Baseline', sourceName: '7/s + 1.75% Max Mana/s' }],
          }}>{rate(recovery.mana_regen_per_sec)}</Row>
        )}
        {recovery && recovery.consumption_mana_per_sec > 0 && (
          <Row label="Mana Consumed" labelColor="#d06868" breakdown={{
            title: 'Mana Consumed', keys: MANA_CONSUME_KEYS, total: recovery.consumption_mana_per_sec, totalUnit: '',
            formula: 'Self-consume drains per second (unreserved current Mana for % current). The skill’s own Mana COST is a separate line (cost ≠ consume).',
            extra: recovery.consumed_recently_mana > 0 ? [{ value: fmtNum(Math.floor(recovery.consumed_recently_mana)),
              stat: 'Consumed recently (4s)', source: 'Consumption', sourceName: 'drives per-N-consumed affixes (Glacier/Compensatory/Tyrant)' }] : undefined,
          }}>{rate(recovery.consumption_mana_per_sec)}</Row>
        )}
        {recovery && recovery.skill_cost_mana_per_sec > 0 && (
          <Row label="Mana Cost" labelColor="#d0a060" breakdown={{
            title: 'Mana Cost (skills)', keys: [], total: recovery.skill_cost_mana_per_sec, totalUnit: '',
            formula: 'Every active skill’s per-cast Mana cost × its own cast/attack rate, summed. A COST, not consumption — it reduces Net Mana Recovery but is never counted as "consumed". Triggered skills’ costs aren’t excluded yet (no trigger flag).',
            extra: (skillCost?.per_skill ?? []).filter(s => s.mana_per_sec > 0).map(s => ({
              value: rate(s.mana_per_sec), stat: s.skill_name, source: 'Skill Cost', sourceName: `${dec(s.mana_per_cast)}/cast` })),
          }}>{rate(recovery.skill_cost_mana_per_sec)}</Row>
        )}
        {recovery && (recovery.restoration_mana_per_sec > 0 || recovery.mana_regen_per_sec > 0) && (
          <Row label="Net Mana Recovery" labelColor={recovery.mana_sustainable ? '#6ddb6d' : '#e05050'} breakdown={{
            title: 'Net Mana Recovery', keys: [], total: recovery.net_mana_per_sec, totalUnit: '',
            formula: 'Restoration + Regen − Consumption − Skill Cost − Spell Burst cost',
            extra: [
              ...(recovery.restoration_mana_per_sec > 0 ? [{ value: `+${rate(recovery.restoration_mana_per_sec)}`, stat: 'Mana Restoration', source: 'Recovery', sourceName: '' }] : []),
              ...(recovery.mana_regen_per_sec > 0 ? [{ value: `+${rate(recovery.mana_regen_per_sec)}`, stat: 'Mana Regen', source: 'Recovery', sourceName: 'incl. baseline' }] : []),
              ...(recovery.consumption_mana_per_sec > 0 ? [{ value: `−${rate(recovery.consumption_mana_per_sec)}`, stat: 'Mana Consumed', source: 'Consumption', sourceName: '' }] : []),
              ...(recovery.skill_cost_mana_per_sec > 0 ? [{ value: `−${rate(recovery.skill_cost_mana_per_sec)}`, stat: 'Mana Cost', source: 'Skill Cost', sourceName: '' }] : []),
              ...(recovery.burst_mana_lost_per_sec > 0 ? [{ value: `−${rate(recovery.burst_mana_lost_per_sec)}`, stat: 'Spell Burst cost', source: 'Recovery', sourceName: 'per burst trigger × burst rate' }] : []),
            ],
          }}>{rate(recovery.net_mana_per_sec)}</Row>
        )}
        {recovery && (recovery.consumption_mana_per_sec > 0 || recovery.skill_cost_mana_per_sec > 0) && !recovery.mana_sustainable && (
          <div style={{ fontSize: 10, color: '#e05050', marginTop: 2 }}>
            Unsustainable{recovery.mana_time_to_empty != null ? ` — empties in ${dec(recovery.mana_time_to_empty)}s` : ''}
          </div>
        )}
      </StatPanel>

      <StatPanel title="Energy Shield" accent="#5aa0d0">
        {/* Energy Shield is truncated in-game, not rounded (Ward example: 78.81 → 78) — floor the display. */}
        <Row label="Max Energy Shield" breakdown={{ title: 'Max Energy Shield', keys: ['max_energy_shield_flat', 'max_energy_shield_inc', 'max_energy_shield_additional'], total: defense.max_energy_shield, formula: DEF_FORMULA, localGearSources: localGearSources('energy_shield') }}>{fmtNum(Math.floor(defense.max_energy_shield))}</Row>
        {defense.es_flat > 0 && <SubRow label="Flat Added" breakdown={{ title: 'Energy Shield — Flat Added', keys: ['max_energy_shield_flat'], localGearSources: localGearSources('energy_shield') }}>{fmtNum(defense.es_flat)}</SubRow>}
        {defense.es_inc !== 0 && <SubRow label="Increased" breakdown={{ title: 'Energy Shield — Increased', keys: ['max_energy_shield_inc'] }}>{fmtPct(defense.es_inc)}</SubRow>}
        {defense.es_additional !== 0 && <SubRow label="Additional" breakdown={{ title: 'Energy Shield — Additional', keys: ['max_energy_shield_additional'], total: 1 + defense.es_additional, totalUnit: '×', formula: 'Π (1 + Additional)' }}>{fmtMult(defense.es_additional)}</SubRow>}
        {/* Stable ES: the steady-state ES pool an ES-consume build settles at (recovery == consumption). */}
        {recovery && recovery.steady_es_pct < 99.5 && (
          <Row label="Stable Energy Shield" labelColor="#5aa0d0" breakdown={{
            title: 'Stable Energy Shield', keys: [], total: recovery.steady_es, totalUnit: '',
            totalSuffix: `(${dec(recovery.steady_es_pct)}% of Max ES)`,
            formula: 'Steady-state ES pool where recovery == consumption (the % your ES settles at × Max ES).',
            extra: [{ value: fmtNum(Math.floor(defense.max_energy_shield)), stat: 'Max Energy Shield', source: 'Base', sourceName: 'full pool' }],
          }}>{fmtNum(Math.floor(recovery.steady_es))}</Row>
        )}
        {recovery && recovery.restoration_es_per_sec > 0 && (
          <Row label="ES Restoration" labelColor="#5fae79" breakdown={{
            title: 'Energy Shield Restoration', keys: [], total: recovery.restoration_es_per_sec, totalUnit: '',
            formula: 'Excess Life restoration applied to ES (Pixie Tear) — cannot Charge or Regain ES.',
            extra: restoreSources('energy_shield'),
          }}>{rate(recovery.restoration_es_per_sec)}</Row>
        )}
        {recovery && recovery.shield_regain_per_sec > 0 && (
          <Row label="Shield Regain" labelColor="#5fae79" breakdown={{
            title: 'Shield Regain', keys: ['energy_shield_regain_inc', 'energy_shield_regain_interval_additional', 'regain_interval_additional'],
            total: recovery.shield_regain_per_sec, totalUnit: '', formula: 'min(missing × Regain, 30% missing) ÷ interval (0.5s base)',
          }}>{rate(recovery.shield_regain_per_sec)}</Row>
        )}
        {recovery && (recovery.es_regen_per_sec ?? 0) > 0 && (
          <Row label="ES Regen" labelColor="#5fae79" breakdown={{
            title: 'Energy Shield Regeneration', keys: ['energy_shield_regen_pct'],
            total: recovery.es_regen_per_sec ?? 0, totalUnit: '',
            formula: '% of Max ES per second × Max ES (Origin of Ice is the first source)',
          }}>{rate(recovery.es_regen_per_sec ?? 0)}</Row>
        )}
        {recovery && recovery.consumption_es_per_sec > 0 && (
          <Row label="ES Consumed" labelColor="#d06868" breakdown={{
            title: 'Energy Shield Consumed', keys: ES_CONSUME_KEYS, total: recovery.consumption_es_per_sec, totalUnit: '',
            formula: 'Self-consume drains per second (e.g. Ghost Slaughter consumes Life + ES).',
            extra: recovery.consumed_recently_energy_shield > 0 ? [{ value: fmtNum(Math.floor(recovery.consumed_recently_energy_shield)),
              stat: 'Consumed recently (4s)', source: 'Consumption', sourceName: 'drives per-N-consumed affixes' }] : undefined,
          }}>{rate(recovery.consumption_es_per_sec)}</Row>
        )}
        {recovery && (recovery.restoration_es_per_sec > 0 || recovery.shield_regain_per_sec > 0 || recovery.burst_es_restore_per_sec > 0 || (recovery.es_regen_per_sec ?? 0) > 0) && (
          <Row label="Net ES Recovery" labelColor={recovery.es_sustainable ? '#6ddb6d' : '#e05050'} breakdown={{
            title: 'Net Energy Shield Recovery', keys: [], total: recovery.net_es_per_sec, totalUnit: '',
            formula: 'ES Restoration + Shield Regain + ES Regen + Spell Burst restore − Consumption',
            extra: [
              ...(recovery.restoration_es_per_sec > 0 ? [{ value: `+${rate(recovery.restoration_es_per_sec)}`, stat: 'ES Restoration', source: 'Recovery', sourceName: '' }] : []),
              ...(recovery.shield_regain_per_sec > 0 ? [{ value: `+${rate(recovery.shield_regain_per_sec)}`, stat: 'Shield Regain', source: 'Recovery', sourceName: '' }] : []),
              ...((recovery.es_regen_per_sec ?? 0) > 0 ? [{ value: `+${rate(recovery.es_regen_per_sec ?? 0)}`, stat: 'ES Regen', source: 'Recovery', sourceName: '% Max ES/sec (Origin of Ice)' }] : []),
              ...(recovery.burst_es_restore_per_sec > 0 ? [{ value: `+${rate(recovery.burst_es_restore_per_sec)}`, stat: 'Spell Burst restore', source: 'Recovery', sourceName: 'per burst trigger × burst rate' }] : []),
              ...(recovery.consumption_es_per_sec > 0 ? [{ value: `−${rate(recovery.consumption_es_per_sec)}`, stat: 'ES Consumed', source: 'Consumption', sourceName: '' }] : []),
            ],
          }}>{rate(recovery.net_es_per_sec)}</Row>
        )}
        {recovery && recovery.consumption_es_per_sec > 0 && !recovery.es_sustainable && (
          <div style={{ fontSize: 10, color: '#e05050', marginTop: 2 }}>
            Unsustainable{recovery.es_time_to_empty != null ? ` — empties in ${dec(recovery.es_time_to_empty)}s` : ''}
          </div>
        )}
      </StatPanel>

      <StatPanel title="Resistances" accent="#7030b0">
        <Row label="Fire" labelColor={DTYPE_COLOR.fire} breakdown={{ title: 'Fire Resistance', keys: ['fire_resistance', 'elemental_resistance'], formula: RES_FORMULA, sections: [maxResSection('Fire', 'fire_resistance_max_inc', defense.fire_resist_max)] }}>{fmtResistValue(defense.fire_resist, defense.fire_resist_raw)}</Row>
        <Row label="Cold" labelColor={DTYPE_COLOR.cold} breakdown={{ title: 'Cold Resistance', keys: ['cold_resistance', 'elemental_resistance'], formula: RES_FORMULA, sections: [maxResSection('Cold', 'cold_resistance_max_inc', defense.cold_resist_max)] }}>{fmtResistValue(defense.cold_resist, defense.cold_resist_raw)}</Row>
        <Row label="Lightning" labelColor={DTYPE_COLOR.lightning} breakdown={{ title: 'Lightning Resistance', keys: ['lightning_resistance', 'elemental_resistance'], formula: RES_FORMULA, sections: [maxResSection('Lightning', 'lightning_resistance_max_inc', defense.lightning_resist_max)] }}>{fmtResistValue(defense.lightning_resist, defense.lightning_resist_raw)}</Row>
        <Row label="Erosion" labelColor={DTYPE_COLOR.erosion} breakdown={{ title: 'Erosion Resistance', keys: ['erosion_resistance'], formula: RES_FORMULA, sections: [maxResSection('Erosion', 'erosion_resistance_max_inc', defense.erosion_resist_max)] }}>{fmtResistValue(defense.erosion_resist, defense.erosion_resist_raw)}</Row>
      </StatPanel>

      <StatPanel title="Armour" accent="#8a6a3a">
        <Row label="Armour" breakdown={{ title: 'Armour', keys: ['armor_flat', 'armor_inc', 'defense_inc', 'armor_additional'], total: defense.armor, formula: DEF_FORMULA, localGearSources: localGearSources('armor') }}>{fmtNum(defense.armor)}</Row>
        {defense.armor_flat > 0 && <SubRow label="Flat Added" breakdown={{ title: 'Armour — Flat Added', keys: ['armor_flat'], localGearSources: localGearSources('armor') }}>{fmtNum(defense.armor_flat)}</SubRow>}
        {defense.armor_inc !== 0 && <SubRow label="Increased" breakdown={{ title: 'Armour — Increased', keys: ['armor_inc', 'defense_inc'] }}>{fmtPct(defense.armor_inc)}</SubRow>}
        {defense.armor_additional !== 0 && <SubRow label="Additional" breakdown={{ title: 'Armour — Additional', keys: ['armor_additional'], total: 1 + defense.armor_additional, totalUnit: '×', formula: 'Π (1 + Additional)' }}>{fmtMult(defense.armor_additional)}</SubRow>}
        <Row label="Physical Damage Mitigation" breakdown={{ title: 'Physical Damage Mitigation', keys: [], total: defense.armor_phys_mitigation, totalUnit: '%', formula: 'Armor ÷ (0.9×Armor + 3000 + 300×min(Lvl,90)), cap 80%', extra: [{ value: fmtNum(defense.armor), stat: 'Armour', source: 'Rating', sourceName: '' }] }}>{fmtPct2(defense.armor_phys_mitigation)}</Row>
        <Row label="Non-Physical Damage Mitigation" breakdown={{ title: 'Non-Physical Damage Mitigation', keys: ['armor_effective_rate_non_physical_inc'], total: defense.armor_nonphys_mitigation, totalUnit: '%', formula: 'Armor × (60% + Eff. Rate) ÷ same formula (cap 80%)', extra: [{ value: fmtNum(defense.armor), stat: 'Armour', source: 'Rating', sourceName: '' }, { value: '+60%', stat: 'Effective Rate (non-phys)', source: 'Baseline', sourceName: 'Default' }] }}>{fmtPct2(defense.armor_nonphys_mitigation)}</Row>
      </StatPanel>

      <StatPanel title="Evasion" accent="#3a8a66">
        <Row label="Evasion" breakdown={{ title: 'Evasion', keys: ['evasion_flat', 'evasion_inc', 'defense_inc', 'evasion_additional'], total: defense.evasion, formula: EVASION_FORMULA, localGearSources: localGearSources('evasion') }}>{fmtNum(defense.evasion)}</Row>
        {defense.evasion_flat > 0 && <SubRow label="Flat Added" breakdown={{ title: 'Evasion — Flat Added', keys: ['evasion_flat'], localGearSources: localGearSources('evasion') }}>{fmtNum(defense.evasion_flat)}</SubRow>}
        {defense.evasion_inc !== 0 && <SubRow label="Increased" breakdown={{ title: 'Evasion — Increased', keys: ['evasion_inc', 'defense_inc'] }}>{fmtPct(defense.evasion_inc)}</SubRow>}
        {defense.evasion_additional !== 0 && <SubRow label="Additional" breakdown={{ title: 'Evasion — Additional', keys: ['evasion_additional'], total: 1 + defense.evasion_additional, totalUnit: '×', formula: 'Π (1 + Additional)' }}>{fmtMult(defense.evasion_additional)}</SubRow>}
        <Row label="Attack Evasion Rate" breakdown={{ title: 'Attack Evasion Rate', keys: [], total: defense.attack_evade_chance, totalUnit: '%', formula: '1 − (Acc×1.15)/(Acc + 0.5×Evasion^0.75), cap 75%', extra: [{ value: fmtNum(defense.evasion), stat: 'Evasion', source: 'Rating', sourceName: '' }] }}>{fmtPct2(defense.attack_evade_chance)}</Row>
        <Row label="Spell Evasion Chance" breakdown={{ title: 'Spell Evasion Chance', keys: [], total: defense.spell_evade_chance, totalUnit: '%', formula: 'Same formula on 60% of Evasion (spell −40%)', extra: [{ value: fmtNum(defense.evasion * 0.6), stat: 'Evasion (×0.6)', source: 'Rating', sourceName: '' }] }}>{fmtPct2(defense.spell_evade_chance)}</Row>
      </StatPanel>

      <StatPanel title="Block" accent="#6080b0">
        <Row label="Attack Block Chance" breakdown={{ title: 'Attack Block Chance', keys: ['attack_block_chance_inc'], total: defense.attack_block_chance, totalUnit: '%' }}>{fmtPct2(defense.attack_block_chance)}</Row>
        <Row label="Spell Block Chance" breakdown={{ title: 'Spell Block Chance', keys: ['spell_block_chance_inc'], total: defense.spell_block_chance, totalUnit: '%' }}>{fmtPct2(defense.spell_block_chance)}</Row>
        <Row label="Block Ratio" breakdown={{ title: 'Block Ratio', keys: ['block_ratio_inc'], total: defense.block_ratio, totalUnit: '%',
          formula: '30% base + Σ Block Ratio, capped at the Upper Limit',
          extra: [{ value: '30%', stat: 'Base', source: 'Baseline', sourceName: 'every character' }] }}>{fmtPct2(defense.block_ratio)}</Row>
        {(defense.block_ratio_upper_limit ?? 0.6) !== 0.6 && (
          <Row label="Block Ratio Upper Limit" breakdown={{ title: 'Block Ratio Upper Limit', keys: ['block_ratio_upper_limit_flat'], total: defense.block_ratio_upper_limit, totalUnit: '%',
            formula: '60% base + Σ, capped at 80%',
            extra: [{ value: '60%', stat: 'Base', source: 'Baseline', sourceName: 'every character' }] }}>{fmtPct2(defense.block_ratio_upper_limit)}</Row>
        )}
      </StatPanel>

      <StatPanel title="Damage Avoidance" accent="#7060b0">
        <Row label="Chance to Avoid Damage" breakdown={{
          title: 'Chance to Avoid Damage', keys: ['dmg_avoid_chance'], total: defense.dmg_avoid_chance, totalUnit: '%',
          formula: 'Σ sources, capped at 60% — rolled independently per damage type',
          extra: (defense.dmg_avoid_blur ?? 0) > 0
            ? [{ value: `+${fmtPct2(defense.dmg_avoid_blur)}`, stat: 'Blur', source: 'Status', sourceName: '0.25% per Blur Rating × Blur Effect (max 100 rating)' }]
            : [],
        }}>{fmtPct2(defense.dmg_avoid_chance)}</Row>
      </StatPanel>

      {defense.barrier_active && (
        <StatPanel title="Barrier" accent="#50a0a0">
          <Row label="Barrier Shield" breakdown={{
            title: 'Barrier Shield', keys: ['barrier_shield_inc', 'barrier_shield_additional'], total: defense.barrier_shield,
            formula: '20% of (Max Life + Max Energy Shield) × Barrier Shield',
            extra: [{ value: fmtNum(0.2 * (defense.max_life + defense.max_energy_shield)), stat: 'Base', source: 'Baseline', sourceName: '20% of Max Life + Max ES' }],
          }}>{fmtNum(defense.barrier_shield)}</Row>
          <Row label="Absorption Rate" breakdown={{
            title: 'Barrier Absorption Rate', keys: ['barrier_absorption_rate_inc'], total: defense.barrier_absorption_rate, totalUnit: '%',
            formula: '50% base × Barrier Absorption Rate, capped at 100%',
            extra: [{ value: '50%', stat: 'Base', source: 'Baseline', sourceName: 'Barrier blessing' }],
          }}>{fmtPct2(defense.barrier_absorption_rate)}</Row>
        </StatPanel>
      )}
    </>
  )
}

// The calculation target ("dummy"): its armour and per-type resistance, shown as the base reduction and
// the effective reduction after this build's penetration. A negative effective value = over-penetration,
// i.e. the target takes amplified damage of that type.
function TargetPanel({ target }: { target: TargetStats | null | undefined }) {
  if (!target) return null
  const pct = (x: number) => `${Math.round(x * 100)}%`
  // 2-decimal counterparts used only inside the source-breakdown popovers below (pct above stays
  // whole-percent for the always-visible row value).
  const pct2 = (x: number) => `${dec(x * 100)}%`
  const spct2 = (x: number) => `${x >= 0 ? '+' : ''}${dec(x * 100)}%`
  const src = target.source ?? 'Target'
  const a = target.armor
  // Each row carries the SEPARATED steps: base (dummy constant) → reduction (enemy resist debuff) → resist
  // → pen (ignored at hit, NOT a resistance reduction) → effective.
  // Each row shows the EFFECTIVE value (after this build's penetration) as a single number; the base + the
  // penetration that produced it live in the source breakdown. Base resists are the dummy default for now —
  // they'll be set on the Conditionals/Config screen after its rework.
  // penKeys = the stat keys whose penetration produced this row's effective value — fed into the breakdown so
  // it shows the REAL source(s) of the penetration (e.g. "+50% Cold Resistance Penetration · custom config").
  const rows = [
    { label: 'Effective Armour (Physical)', baseStat: 'Armour', color: DTYPE_COLOR.physical, base: a.base_phys, reduction: 0, penKeys: ['armor_pen'], effective: a.effective_phys },
    { label: 'Effective Armour (Non-Physical)', baseStat: 'Armour', color: DTYPE_COLOR.physical, base: a.base_nonphys, reduction: 0, penKeys: ['armor_pen'], effective: a.effective_nonphys },
    ...(['fire', 'cold', 'lightning', 'erosion'] as const).map(t => {
      const r = target.resists[t] ?? { base: 0, effective: 0 }
      const T = `${t.charAt(0).toUpperCase() + t.slice(1)} Resistance`
      const penKeys = t === 'erosion' ? ['erosion_pen'] : [`${t}_pen`, 'elemental_pen']
      return { label: `Effective ${T}`, baseStat: T, color: DTYPE_COLOR[t], base: r.base, reduction: r.reduction ?? 0, penKeys, effective: r.effective }
    }),
  ]
  const details = target.debuff_details ?? []
  return (
    <StatPanel title={`Target (${src})`} accent="#b03030">
      {rows.map(r => {
        const amplified = r.effective < 0
        const extra: ExtraRow[] = [{ value: pct2(r.base), stat: r.baseStat, source: 'Base', sourceName: src }]
        if (Math.abs(r.reduction) > 1e-9) extra.push({ value: spct2(r.reduction), stat: 'Resistance Reduction', source: 'Debuff', sourceName: 'lowers enemy resistance' })
        // Penetration sources now come through the STANDARD stat_map keys lookup (main `sources` for
        // unscoped + `slot_sources`/scopedRows for skill-scoped pens, e.g. Awakening Skull's attack-only
        // Armor Pen) — the same path every other panel uses. Used to be a bespoke target.pen_sources
        // lookup because scoped contributions "never reached the global stat_map"; they do now (the
        // scoped_log merge into slot_sources), which made that whole mechanism byte-for-byte redundant
        // (verified directly before removing it) — deleted rather than kept as a second way to ask for
        // the same data.
        return (
          <Row key={r.label} label={r.label} labelColor={r.color}
            breakdown={{ title: r.label, keys: r.penKeys, total: r.effective, totalUnit: '%', extra,
              formula: 'Base − Penetration (penetration is ignored at the hit, it is not a resistance reduction)' }}>
            <span style={{ color: amplified ? '#ff8c6b' : undefined }}>{pct(r.effective)}</span>
          </Row>
        )
      })}
      {(details.length > 0 || target.debuffs.length > 0) && (
        <>
          {/* Target debuffs that do not change resistance (such as Affliction) need their exact scope and
              amplification shown here; resistance-changing debuffs remain explained by the rows above. */}
          <div style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: '#9a6a9a', margin: '6px 0 2px' }}>
            Active Debuffs
          </div>
          <div style={{ fontSize: 12, color: '#d0a0e0', lineHeight: 1.5 }}>
            {details.length > 0
              ? details.map(d => `${d.name}${d.stacks ? ` ×${Math.round(d.stacks)}` : ''}: +${dec(d.taken_inc * 100)}% ${d.scope} taken`).join(', ')
              : target.debuffs.join(', ')}
          </div>
        </>
      )}
    </StatPanel>
  )
}

// Affliction is a configurable target snapshot with both global and skill-local scaling. Keep its full formula
// in a dedicated calculation box so it is as inspectable as other modeled mechanics (e.g. Channeled), rather
// than burying the final vulnerability inside a generic target-debuff label.
function AfflictionPanel({ affliction }: { affliction: AfflictionInfo | null | undefined }) {
  if (!affliction) return null
  const pct = (value: number) => `${value >= 0 ? '+' : ''}${dec(value * 100)}%`
  const trueFlameActive = (affliction.true_flame_conversion ?? 0) > 0 && (affliction.true_flame_fire_taken ?? 0) > 0
  return (
    <StatPanel title="Affliction" accent="#d06a9a"
      info="Enemy Affliction is a configured snapshot. Increased Effect adds together; every Additional Effect source multiplies separately. The displayed values are materialized for the headline skill, so a linked Cataclysm only appears where it applies.">
      <Row label="Current Affliction" breakdown={{
        title: 'Current Affliction', keys: ['max_affliction_flat'], total: affliction.stacks, totalUnit: '',
        formula: 'Configured target snapshot, capped by Maximum Affliction',
        extra: [{ value: '100', stat: 'Maximum Affliction', source: 'Baseline', sourceName: 'Base cap' }],
      }}>{dec(affliction.stacks)} / {dec(affliction.max_stacks)}</Row>
      <Row label="Base Effect" breakdown={{
        title: 'Affliction Base Effect', keys: [], total: affliction.base_per_stack, totalUnit: '%',
        formula: '1% Damage over Time taken per Affliction',
        extra: [{ value: `${dec(affliction.base_per_stack * 100)}%`, stat: 'Base Affliction Effect', source: 'Baseline', sourceName: 'Damage over Time taken per Affliction' }],
      }}>{dec(affliction.base_per_stack * 100)}% / stack</Row>
      <Row label="Increased Effect" breakdown={{
        title: 'Increased Affliction Effect', keys: ['affliction_effect_inc'], total: affliction.effect_inc, totalUnit: '%',
        formula: 'sum of increased Affliction Effect',
      }}>{pct(affliction.effect_inc)}</Row>
      <Row label="Additional Effect" breakdown={{
        title: 'Additional Affliction Effect', keys: ['affliction_effect_additional'], total: affliction.effect_additional, totalUnit: '%',
        formula: 'product of (1 + each Additional Affliction Effect source) - 1',
      }}>{pct(affliction.effect_additional)}</Row>
      <Row label="DoT Damage Taken" breakdown={{
        title: 'Affliction DoT Damage Taken', keys: [], total: affliction.dot_taken, totalUnit: '%',
        formula: 'Affliction × 1% × (1 + Increased Effect) × product(1 + Additional Effect)',
        displaySources: [{
          statKey: 'affliction_dot_taken', statName: 'Affliction DoT Damage Taken', unit: '×',
          source_type: 'condition', label: 'Enemy', text: 'Enemy Affliction', source_name: 'Affliction',
          amount: affliction.dot_taken, points: 1, slot: null, scope: null,
          displayValue: `×${dec(1 + affliction.dot_taken)}`,
        }],
      }}>{pct(affliction.dot_taken)}</Row>
      {affliction.initial > 0 && <Row label="Inflicted Initially" breakdown={{
        title: 'Affliction Inflicted Initially', keys: ['affliction_initial_flat'], total: affliction.initial, totalUnit: '',
        formula: 'sum of initial Affliction sources when the target is first afflicted',
      }}>+{dec(affliction.initial)}</Row>}
      <Row label="Affliction per Second" breakdown={{
        title: 'Affliction per Second', keys: ['affliction_per_second_flat'], total: affliction.per_second, totalUnit: ' /s',
        formula: 'net positive Affliction rate for the headline skill; the configured snapshot does not decay by itself',
      }}>{affliction.per_second >= 0 ? '+' : ''}{dec(affliction.per_second)} /s</Row>
      {trueFlameActive && <>
        <div style={{ fontSize: 9, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: '#e87030', margin: '6px 0 2px' }}>
          True Flame
        </div>
        <Row label="Fire Hit Damage Taken" breakdown={{
          title: 'True Flame Fire Hit Damage Taken', keys: [], total: affliction.true_flame_fire_taken, totalUnit: '%',
          formula: 'final Affliction DoT bonus × True Flame Conversion',
          extra: [
            { value: `+${dec(affliction.dot_taken * 100)}%`, stat: 'Final Affliction DoT Bonus', source: 'Calculated', sourceName: 'Affliction' },
            { value: `×${dec(affliction.true_flame_conversion)}`, stat: 'True Flame Conversion', source: 'True Flame', sourceName: `${dec(affliction.true_flame_conversion * 100)}% of the final Affliction DoT bonus` },
          ],
          displaySources: [{
            statKey: 'true_flame_fire_hit_taken', statName: 'True Flame Fire Hit Damage Taken', unit: '×',
            source_type: 'condition', label: 'Enemy', text: 'True Flame', source_name: 'True Flame',
            amount: affliction.true_flame_fire_taken, points: 1, slot: null, scope: null,
            displayValue: `×${dec(1 + affliction.true_flame_fire_taken)}`,
          }],
        }}>{pct(affliction.true_flame_fire_taken)}</Row>
      </>}
    </StatPanel>
  )
}

// The interactive Numbed-stacks panel was removed from this (Calculations) screen — condition stacks are set on
// the Conditionals screen. The Numbed effect now shows read-only as a damage-type-gated box in the skill area.

// ── Incoming damage / Max Hit / EHP panel (WS3) ──────────────────────────────────
// Per-type mitigation of the selected enemy skill (Config → Enemy). Sits in the left column under the offense
// result. Max Hit = pool ÷ always-on-taken-fraction (no evade/avoid/block); EHP folds in the probabilistic layers.
function IncomingPanel({ incoming, defense }: { incoming: IncomingResult | null; defense: DefenseResult | null }) {
  if (!incoming) return null
  const th: React.CSSProperties = { textAlign: 'right', fontSize: 11, color: '#888', fontWeight: 600, paddingBottom: 3, paddingLeft: 4, paddingRight: 4, whiteSpace: 'nowrap' }
  const td: React.CSSProperties = { textAlign: 'right', fontSize: 12, fontVariantNumeric: 'tabular-nums', paddingLeft: 4, paddingRight: 4, color: '#e0e0e0', whiteSpace: 'nowrap' }
  const tdLbl: React.CSSProperties = { textAlign: 'left', fontSize: 12, color: '#888', paddingRight: 8, whiteSpace: 'nowrap' }
  const pct = (v: number) => `${(v * 100).toFixed(0)}%`
  // 2-decimal counterpart used only inside the source-breakdown popovers below (pct above stays whole-percent
  // for the always-visible table cells).
  const pct2 = (v: number) => `${dec(v * 100)}%`
  const T = (d: string) => incoming.types[d]
  const hasDot = ALL_DTYPES.some(d => (T(d)?.incoming_dot ?? 0) > 0)
  const kindLabel = incoming.kind === 'spell' ? 'Spell' : 'Attack'
  const poolSrc = incoming.barrier_active ? 'Life + ES + Barrier (one-hit model)' : 'Life + ES'
  // Damage-taken modifier keys still resolve to their real gear/talent/debuff sources via the shared
  // collectSources lookup (there are usually only one or two of these, so listing them is useful, not noise).
  const dtKeys = (d: string, dot: boolean) => [
    'dmg_taken_additional',
    ...(d === 'physical' ? ['physical_dmg_taken_additional'] : d === 'erosion' ? [] : ['elemental_dmg_taken_additional']),
    dot ? 'dot_dmg_taken_additional' : 'hit_dmg_taken_additional',
  ]
  const RESIST_TOTAL: Record<string, number> = {
    physical: 0, fire: defense?.fire_resist ?? 0, cold: defense?.cold_resist ?? 0,
    lightning: defense?.lightning_resist ?? 0, erosion: defense?.erosion_resist ?? 0,
  }
  // Armour/Resistance are already-computed, capped totals (Armour is nonlinear rating → mitigation-%; Resistance
  // sums many sources and caps) — show the ONE final number, never their underlying flat/inc/rating build-up.
  const mitigExtra = (d: string, dot: boolean): ExtraRow[] => [
    ...(dot ? [] : [{ value: pct2(d === 'physical' ? (defense?.armor_phys_mitigation ?? 0) : (defense?.armor_nonphys_mitigation ?? 0)), stat: 'Armour Mitigation', source: 'Armour', sourceName: `${fmtNum(defense?.armor ?? 0)} rating` }]),
    ...(d === 'physical' ? [] : [{ value: `${dec(RESIST_TOTAL[d])}%`, stat: `${DTYPE_LABEL[d]} Resistance`, source: 'Resistance', sourceName: 'capped total, all sources' }]),
  ]
  // Max Hit/EHP use the Barrier-aware ONE-HIT capacity (hit_capacity), not the plain Life+ES pool — a large
  // Barrier can make the survivable single hit bigger than Life+ES+Barrier would suggest if simply summed
  // (see defense.py::_barrier_capacity). DoT rows use the plain pool (Barrier excluded, needs-verification).
  const poolExtra: ExtraRow = { value: fmtNum(incoming.hit_capacity), stat: 'Effective Pool', source: poolSrc, sourceName: incoming.barrier_active ? 'unsealed Life + ES, with Barrier solved as a one-hit rate-aware absorb (not simply added)' : 'unsealed Life + Energy Shield' }
  const dotPoolExtra: ExtraRow = { value: fmtNum(incoming.pool), stat: 'Usable Pool', source: 'Life + ES', sourceName: 'Barrier excluded from DoT pools — unverified whether Barrier protects DoT' }
  const maxHitExtra = (d: string): ExtraRow[] => [poolExtra, { value: pct2(1 - T(d).hit_taken_fraction), stat: 'Mitigation', source: 'Armour + Resistance + Damage Taken', sourceName: 'always-on layers (no evade / avoid / block)' }]
  // Only surface the probabilistic layers that are actually in play — a 0% Avoid row when no affix grants it
  // is noise, not a summary. "Chance to Avoid Damage" is the real in-game stat name (see DefensePanels above) —
  // it is NOT specifically "Blur", Blur is just one of several sources that can feed it.
  const ehpExtra: ExtraRow[] = [
    poolExtra,
    ...(incoming.evade_chance > 0 ? [{ value: pct2(incoming.evade_chance), stat: 'Evade Chance', source: kindLabel, sourceName: 'take 0 (whole hit), cap 75%' }] : []),
    ...(incoming.avoid_chance > 0 ? [{ value: pct2(incoming.avoid_chance), stat: 'Chance to Avoid Damage', source: 'Affixes', sourceName: `take 0 per type, cap 60%${(defense?.dmg_avoid_blur ?? 0) > 0 ? ' (incl. Blur)' : ''}` }] : []),
    ...(incoming.block_chance > 0 ? [{ value: `${pct2(incoming.block_chance)} × ${pct2(incoming.block_ratio)}`, stat: 'Block', source: kindLabel, sourceName: 'chance × ratio = expected reduction' }] : []),
  ]
  // A per-type value cell wrapping a Breakdown hover (keys → real sources, total → the derived value, + formula).
  // `naWhenNull` renders a null total as "N/A" (0 incoming DPS / fully immune) instead of "∞" (Max Hit/EHP's
  // worst-case-survives-anything reading, which stays "∞" — the two nulls mean different things).
  const cell = (d: string, show: boolean, disp: string, color: string, keys: string[], total: number | null, unit: string, formula: string, extra?: ExtraRow[], naWhenNull?: boolean) => (
    <td key={d} style={{ ...td, color: show ? color : '#555' }}>
      {show
        ? <Breakdown title={`${disp} — ${DTYPE_LABEL[d]}`} keys={keys} total={total ?? undefined} totalUnit={unit} formula={formula} extra={extra}>{total == null ? (naWhenNull ? 'N/A' : '∞') : disp === 'Mitigation' ? pct(1 - T(d).hit_taken_fraction) : fmtNum(total)}</Breakdown>
        : '—'}
    </td>
  )
  return (
    <StatPanel title="Effective HP / Max Hit" accent="#b0503a"
      info="Per-type mitigation of the selected enemy skill (set in Config → Enemy). Hover any value for its formula and the contributing sources. Both figures are STATIC/scenario-based, not a repeated-hit or attack-frequency simulation. Max Hit = the largest single raw hit you survive, worst case (no evade / avoid / block). Static EHP = expected raw-damage capacity for one equivalent hit (folds in Evasion, Chance to Avoid Damage, expected Block) — not a survival-time prediction. Damage-taken-as conversions apply before per-type mitigation. DoT rows take resistance + DoT damage-taken only (no armour/block/evade/Barrier) and show a time-to-death without recovery — N/A when incoming/mitigated DPS is 0. Mitigation order, the Barrier-vs-DoT question, and the damage-taken-as cap rule are not yet in-game-verified.">
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead><tr>
          <th style={{ ...th, textAlign: 'left' }} />
          {ALL_DTYPES.map(d => <th key={d} style={{ ...th, color: DTYPE_COLOR[d] }}>{DTYPE_LABEL[d]}</th>)}
        </tr></thead>
        <tbody>
          <tr><td style={tdLbl}>Incoming Hit</td>{ALL_DTYPES.map(d => cell(d, !!T(d).incoming_hit, 'Incoming Hit', '#e0e0e0', [], T(d).incoming_hit, '', `Raw ${kindLabel} hit from the selected enemy skill. Edit in Config → Enemy.`))}</tr>
          <tr><td style={tdLbl}>Mitigated Hit</td>{ALL_DTYPES.map(d => cell(d, !!T(d).incoming_hit, 'Mitigated Hit', '#e0e0e0', dtKeys(d, false), T(d).mitigated_hit, '', 'Incoming × taken-as conversion × (1 − Armour) × (1 − Resistance) × (1 + Damage Taken), per landing type.', mitigExtra(d, false)))}</tr>
          <tr><td style={tdLbl}>Mitigation</td>{ALL_DTYPES.map(d => cell(d, true, 'Mitigation', '#e0e0e0', dtKeys(d, false), 1 - T(d).hit_taken_fraction, '%', '1 − Σ conversion-weighted (1 − Armour)(1 − Resistance)(1 + Damage Taken) over each landing type.', mitigExtra(d, false)))}</tr>
          <tr><td style={{ ...tdLbl, color: '#d0a090' }}>Max Hit</td>{ALL_DTYPES.map(d => cell(d, true, 'Max Hit', '#e0b0a0', [], T(d).max_hit, '', `Effective Pool (${poolSrc}) ÷ mitigated-fraction — worst case (no evade / avoid / block).`, maxHitExtra(d)))}</tr>
          <tr><td style={{ ...tdLbl, color: '#9ac89a' }}>EHP</td>{ALL_DTYPES.map(d => cell(d, true, 'EHP', '#b0e0b0', [], T(d).ehp, '', `Effective Pool (${poolSrc}) ÷ [ mitigated-fraction × (1 − Evade)(1 − Avoid)(1 − Block chance × ratio) ]. Static/expected, not a survival-time claim.`, ehpExtra))}</tr>
          {hasDot && (<>
            <tr><td style={tdLbl}>Incoming DoT</td>{ALL_DTYPES.map(d => cell(d, !!T(d).incoming_dot, 'Incoming DoT', '#e0e0e0', [], T(d).incoming_dot, '', `Raw per-type damage-over-time (DPS) from the selected enemy skill. Edit in Config → Enemy.`))}</tr>
            <tr><td style={tdLbl}>Mitigated DoT</td>{ALL_DTYPES.map(d => cell(d, !!T(d).incoming_dot, 'Mitigated DoT', '#e0e0e0', dtKeys(d, true), T(d).mitigated_dot, '', 'Incoming DoT × taken-as conversion × (1 − Resistance) × (1 + DoT Damage Taken), per landing type — no armour / block / evade / Barrier.', mitigExtra(d, true)))}</tr>
            <tr><td style={tdLbl}>DoT Effective Pool</td>{ALL_DTYPES.map(d => cell(d, !!T(d).incoming_dot, 'DoT Effective Pool', '#e0e0e0', [], T(d).dot_effective_pool, '', 'Usable Pool ÷ DoT taken fraction — how much raw DoT DPS of this type the pool could absorb in one instant.', [dotPoolExtra], true))}</tr>
            <tr><td style={tdLbl}>Time to Death</td>{ALL_DTYPES.map(d => cell(d, !!T(d).incoming_dot, 'Time to Death', '#e0e0e0', [], T(d).dot_time_to_death, 's', 'Usable Pool ÷ Mitigated DoT DPS — no recovery/regen assumed; not a boss-fight or real-encounter prediction.', [dotPoolExtra], true))}</tr>
          </>)}
        </tbody>
      </table>
    </StatPanel>
  )
}

// ── Root ──────────────────────────────────────────────────────────────────────

function WorthTable({ rows, baseline, upgrades = false }: { rows: WorthRow[]; baseline: number; upgrades?: boolean }) {
  const cell: React.CSSProperties = { textAlign: 'right', padding: '7px 10px', fontSize: 12, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }
  const num = formatWorthNumber
  if (!rows.length) return <div style={{ fontSize: 12, color: '#555' }}>No data.</div>
  return <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', borderCollapse: 'collapse', color: 'var(--fg-body)' }}>
    <thead><tr style={{ color: 'var(--fg-muted)' }}>
      <th style={{ ...cell, textAlign: 'left' }}>{upgrades ? 'Added modifier' : 'Part removed'}</th>
      <th style={cell}>{upgrades ? 'DPS with upgrade' : 'DPS without part'}</th>
      <th style={cell}>{upgrades ? 'DPS gained' : 'DPS contributed'}</th>
      <th style={cell}>% of current DPS</th><th style={cell}>Multiplier</th>
      {upgrades && <th style={{ ...cell, textAlign: 'left' }}>Engine status</th>}
    </tr></thead>
    <tbody>{rows.map(row => {
      const extra = [
        { value: num(baseline), stat: 'Current Full DPS', source: 'Engine', sourceName: 'Current build' },
        { value: num(row.dps ?? 0), stat: upgrades ? 'Upgraded Full DPS' : 'Full DPS without part', source: 'Engine', sourceName: row.label },
      ]
      const details = (formula: string, value: number | null, children: React.ReactNode, unit = '') => row.error
        ? <span title={`Calculation failed for ${row.label}: ${row.error}`}>Unavailable</span>
        : value == null
          ? <span title={`${formula}. Unavailable because the denominator is zero.`}>{children}</span>
        : <Breakdown title={row.label} keys={[]} total={value} totalUnit={unit} formula={formula} extra={extra}>{children}</Breakdown>
      return <tr key={row.id} style={{ borderTop: '1px solid var(--bg-inset)' }}>
        <td style={{ ...cell, textAlign: 'left', whiteSpace: 'normal', minWidth: 180 }}>
          <div>{row.label}</div>{!upgrades && <div style={{ color: 'var(--fg-muted)', fontSize: 11, marginTop: 2 }}>{row.category}</div>}
          {row.error && !upgrades && <div role="status" style={{ color: '#e57373', fontSize: 11, marginTop: 3 }}>Calculation failed for this part.</div>}
        </td>
        <td style={cell}>{details(upgrades ? 'Full DPS with the modifier added' : 'Full DPS with the part removed', row.dps, row.dps == null ? 'Unavailable' : num(row.dps))}</td>
        <td style={{ ...cell, color: row.delta == null ? 'var(--fg-muted)' : row.delta < 0 ? '#e57373' : row.delta > 0 ? '#81c784' : 'var(--fg-muted)' }}>
          {details(upgrades ? 'Upgraded DPS - Current DPS' : 'Current DPS - DPS without part', row.delta, row.delta == null ? 'Unavailable' : formatWorthDelta(row.delta))}
        </td>
        <td style={cell}>{details('DPS difference / Current DPS × 100', row.percent == null ? null : row.percent / 100, row.percent == null ? 'N/A' : `${row.percent.toFixed(2)}%`, '%')}</td>
        <td style={cell}>{details(upgrades ? 'Upgraded DPS / Current DPS' : 'Current DPS / DPS without part', row.multiplier, row.multiplier == null ? 'N/A' : `×${row.multiplier.toFixed(3)}`, '×')}</td>
        {upgrades && <td style={{ ...cell, textAlign: 'left', color: row.error ? '#e57373' : 'var(--fg-muted)', whiteSpace: 'normal' }}>
          {row.error ? `Calculation failed: ${row.error}` : row.status}
        </td>}
      </tr>
    })}</tbody>
  </table></div>
}

function WorthPanels() {
  const { result, loading, error, retry, catalogUnavailable } = useWorthCalculation()
  const failedRows = result ? [...result.rows.parts, ...result.rows.upgrades].filter(row => row.error).length : 0
  return <div className="dark-scroll" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px' }} aria-busy={loading}>
    {failedRows > 0 && <div role="alert" style={{ color: '#e57373', padding: 12 }}>
      {failedRows} comparison{failedRows === 1 ? '' : 's'} failed. Failed rows are marked; <button onClick={retry} style={{ marginLeft: 4 }}>Retry all comparisons</button>.
    </div>}
    <StatPanel title="Build worth" accent={AMBER} info="Each row removes one part from the current build and recalculates Full DPS against your configured target. Rows overlap and do not add up. Removing a part also removes the effects that depend on it. Multipliers with zero denominator are unavailable. These are engine estimates, with the same modeling limits as Calcs.">
      {loading && <div role="status" style={{ fontSize: 12, color: 'var(--fg-muted)' }}>Calculating build worth after Full DPS updates...</div>}
      {catalogUnavailable && <div role="alert">The skill catalog is unavailable. Reload the app to calculate Full DPS worth.</div>}
      {error && <div role="alert" style={{ fontSize: 12 }}>{error} <button onClick={retry}>Retry worth calculation</button></div>}
      {result && <Row label="Current Full DPS">{formatWorthNumber(result.baseline)}</Row>}
      <div style={{ fontSize: 11, color: 'var(--fg-muted)', marginTop: 6 }}>Follower valuation is unavailable. Followers are not included in the current engine payload.</div>
    </StatPanel>
    {result && <>
      <StatPanel title="What each part is worth" accent={AMBER} info="Ranked by DPS contributed. Non-main skills include their attached supports. Pactspirits include their installed Fates. Talent pages include their selected Core Talents, which also have individual rows. Disabled parts remain listed with their measured contribution.">
        <WorthTable rows={result.rows.parts} baseline={result.baseline} />
      </StatPanel>
      <StatPanel title="Stat weights" accent={SKYBLUE} info="Each row adds exactly the displayed modifier to your custom modifiers. Ranked by the resulting DPS gain, not normalized per point or by affix tier. Zero gain can mean a cap, an irrelevant stat, or an engine limitation. Read status comes from the engine's modifier resolution and stat-consumption report.">
        <WorthTable rows={result.rows.upgrades} baseline={result.baseline} upgrades />
      </StatPanel>
    </>}
  </div>
}

export default function PlayerStatsScreen() {
  const [tab, setTab] = useState<'calcs' | 'worth'>('calcs')
  const computedStats = useBuildStore(s => s.computedStats)
  const statsError = useBuildStore(s => s.statsError)
  const skills = useBuildStore(s => s.skills)
  const gear = useBuildStore(s => s.gear)
  const pactSpirits = useBuildStore(s => s.pactSpirits)
  const allSpirits = useBuildStore(s => s.allSpirits)
  const heroMemories = useBuildStore(s => s.heroMemories)
  // Persisted in uiPrefs so the viewed skill sticks across screen navigation (new/empty builds fall back to
  // the first populated slot via the effect below).
  const selectedSlot = useUiPrefs(s => s.statsSelectedSlot)
  const setSelectedSlot = useUiPrefs(s => s.setStatsSelectedSlot)
  // Calc mode is the global engine uptime_mode (store-backed, persists across builds): Full Uptime = 'max',
  // Effective = 'real'. Changing it bumps buildVersion → recompute.
  const uptimeMode = useBuildStore(s => s.uptimeMode)
  const setUptimeMode = useBuildStore(s => s.setUptimeMode)
  const calcMode = uptimeMode === 'real' ? 'effective' : 'full_uptime'
  const setCalcMode = (mode: string) => setUptimeMode(mode === 'effective' ? 'real' : 'max')
  const [selectedForm, setSelectedForm] = useState<string | null>(null)   // null = all forms combined
  // Reset the form filter whenever the selected skill changes.
  useEffect(() => { setSelectedForm(null) }, [selectedSlot])

  // If the selected slot has no skill (e.g. the main damage skill is parked in slot 2 and slot 1 is
  // empty), jump to the first populated slot so the viewer opens on a real skill instead of "Main · empty".
  useEffect(() => {
    if (skills.some(sk => sk.slot === selectedSlot)) return
    const first = [...skills].sort((a, b) => a.slot - b.slot)[0]
    if (first) setSelectedSlot(first.slot)
  }, [skills, selectedSlot])

  // Tree name → branch color, fetched once (static; used to color talent sources in breakdowns).
  const [treeColors, setTreeColors] = useState<Record<string, string>>({})
  useEffect(() => {
    let live = true
    api.getTrees().then(list => { if (live) setTreeColors(Object.fromEntries(list.map(t => [t.name, t.color]))) }).catch(() => { /* colors stay empty → fallback */ })
    return () => { live = false }
  }, [])

  // sourceName → effect lines, for the spirit/memory/support breakdown hovers. Built from the same data
  // the engine payload uses, so the lines match what was sent.
  const sourceLines = useMemo(() => {
    const m = new Map<string, string[]>()
    const add = (name: string | undefined, line: string) => {
      if (!name) return
      const arr = m.get(name) ?? []
      arr.push(line)
      m.set(name, arr)
    }
    for (const e of buildSpiritEffects(pactSpirits, allSpirits)) add(e.source, e.text)
    for (const e of buildMemoryEffects(heroMemories)) add(e.source, e.text)
    for (const sk of skills) for (const sup of sk.supports ?? []) {
      for (const line of sup.description_lines ?? []) add(sup.name, line)
    }
    return m
  }, [pactSpirits, allSpirits, heroMemories, skills])

  // Skill catalog (with tooltip specs) + each equipped support's level/rolls — for the structured
  // contribution hover. Contributions carry only a source NAME, so we look the SkillItem up by name.
  const skillsByName = useReferenceStore(s => s.skillsByName)
  const supportInstances = useMemo(() => {
    const m: Record<string, { level: number; specific_rolls?: Record<string, number> }> = {}
    for (const sk of skills) for (const sup of sk.supports ?? []) {
      m[sup.name] = { level: sup.level, specific_rolls: sup.specific_rolls }
    }
    return m
  }, [skills])

  // memory name → its rarity color, for coloring hero-memory sources in breakdowns.
  const memoryColors = useMemo(() => {
    const m: Record<string, string> = {}
    for (const mem of heroMemories) if (mem) m[MEMORY_NAMES[mem.memoryType]] = MEMORY_RARITY_COLORS[mem.rarity] ?? '#6fc0b0'
    return m
  }, [heroMemories])

  // hero-trait source name (node name) → the granting node's tooltip data, so hovering a "Hero Trait" source
  // shows the SAME tooltip as the Hero Trait screen. Base trait = variant_name; "Artificial Moon"; else an
  // advanced-trait name. Uses |level| so a disabled (negative-level) node still resolves its remembered level.
  const traitId = useBuildStore(s => s.traitId)
  const traitSlotLevels = useBuildStore(s => s.traitSlotLevels)
  const heroTraitsCatalog = useReferenceStore(s => s.heroTraits)
  const traitNodeTooltip = useMemo(() => {
    const trait = (heroTraitsCatalog ?? []).find((t: HeroTrait) => t.trait_id === traitId)
    // Phase B: advanced slots are DERIVED from the socketed memories (match the engine), uniformly for every
    // trait including tree-styled ones (they differ only in allocation).
    const levels = deriveTraitSlotLevels(heroMemories, traitSlotLevels ?? [1, 1, 1, 1])
    const lvl = (i: number) => Math.max(1, Math.min(5, Math.abs(levels?.[i] ?? 1)))
    return (sourceName: string) => {
      if (!trait) return null
      if (sourceName === trait.variant_name) {
        const baseLevel = lvl(0)
        return { name: trait.variant_name, level: baseLevel, effects: trait.levels?.[baseLevel - 1]?.effects ?? [],
          moonEffects: baseLevel === 5 ? trait.artificial_moon?.effects : undefined }
      }
      if (sourceName === 'Artificial Moon') {
        return { name: 'Artificial Moon', level: lvl(0), effects: trait.artificial_moon?.effects ?? [] }
      }
      const adv = trait.advanced_traits?.find(a => a.name === sourceName)
      if (adv) {
        const slotIdx = adv.unlock_level >= 75 ? 3 : adv.unlock_level >= 60 ? 2 : 1
        return { name: adv.name, level: lvl(slotIdx), effects: adv.effects ?? [] }
      }
      return null
    }
  }, [heroTraitsCatalog, traitId, traitSlotLevels, heroMemories])

  const offense = (computedStats.offense ?? null) as OffenseResult | null
  const defense = (computedStats.defense ?? null) as DefenseResult | null
  const incoming = ((computedStats as { incoming?: IncomingResult | null }).incoming) ?? null
  const recovery = ((computedStats as { recovery?: RecoveryResult | null }).recovery) ?? null
  const skillCost = ((computedStats as { skill_cost?: SkillCost | null }).skill_cost) ?? null
  const statMap = (computedStats.stats ?? {}) as Record<string, StatEntry>
  const slotOffense = ((computedStats as { slot_offense?: Record<string, OffenseResult> | null }).slot_offense) ?? null
  const minionOffense = ((computedStats as { minion_offense?: Record<string, OffenseResult> | null }).minion_offense) ?? null
  // Seething Spirit (Seething Silhouette hero trait): a second, independent OffenseResult computed
  // off the player's own main-skill stats. Not tied to a real skill slot (unlike minions), so it's
  // a standalone toggle rather than a per-slot selection — offered whenever it exists at all.
  const spiritOffense = ((computedStats as { spirit_offense?: Record<string, OffenseResult> | null }).spirit_offense) ?? null
  const spiritResult = spiritOffense ? Object.values(spiritOffense)[0] ?? null : null
  const [showSpirit, setShowSpirit] = useState(false)
  const spiritMode = showSpirit && !!spiritResult
  // Minion mode: when the selected slot's skill is a minion OWNER, the panels show its ONE minion OffenseResult
  // (its damage abilities are hit forms — like a player multi-form skill) instead of the owner's damage-less
  // offense. It flows through the SAME form-dropdown / % of Total path as a player skill.
  const selectedOwnerId = skills.find(sk => sk.slot === selectedSlot)?.item_id
  const minionResult = minionOffenseForSlot(minionOffense, selectedOwnerId, selectedSlot)
  const minionMode = !!minionResult

  // slot_offense holds EVERY active slot's offense (incl. the main slot), so index it by the selected
  // slot directly — don't assume the main skill is slot 1. Fall back to the headline offense only if the
  // per-slot map is absent (legacy response). In minion mode the minion's single OffenseResult drives the
  // panels; in spirit mode (a standalone toggle, not slot-based) Seething Spirit's does.
  const shownOffense = minionMode
    ? minionResult
    : spiritMode
    ? spiritResult
    : slotOffense
    ? (slotOffense[String(selectedSlot)] ?? null)
    : (selectedSlot === 1 ? offense : null)
  // Form filter (Phase 1 = display-only): when a single form is selected, show just its damage by filtering
  // hit_forms and scaling the headline DPS to that form's share of the combined total (so it reconciles with
  // the shown numbers). Phase 2 swaps this for a true engine recompute (forced forms, Chilling Spike split).
  const formNames = [...new Set([
    ...(shownOffense?.hit_forms?.map(f => f.name) ?? []),
    ...(!shownOffense?.vigilant_merged
      ? Object.values(shownOffense?.minion_skill_casts ?? {}).map(form => form.name)
      : []),
  ])]
  const displayOffense = useMemo(() => {
    if (!shownOffense) return shownOffense
    const selectedUltimate = shownOffense.minion_skill_casts?.ultimate
    const ultimateBreakdown = selectedUltimate?.hit_breakdown
    const selectedUltimateIsDamageForm = shownOffense.hit_forms.some(form => form.name === selectedForm)
    if (selectedForm && selectedForm === selectedUltimate?.name && ultimateBreakdown
      && !selectedUltimateIsDamageForm) {
      return {
        ...ultimateBreakdown,
        minion_ultimate: shownOffense.minion_ultimate,
      }
    }
    if (!selectedForm) return shownOffense
    const idx = shownOffense.hit_forms.findIndex(f => f.name === selectedForm)
    if (idx < 0) return shownOffense
    const form = shownOffense.hit_forms[idx]
    const sumVt = shownOffense.hit_forms.reduce((s, f) => s + f.dps_vs_target, 0) || 1
    const sumD = shownOffense.hit_forms.reduce((s, f) => s + f.dps_contribution, 0) || 1
    // Narrow damage_rows alongside hit_forms. Only the selected form's kind="hit" row survives — kind="true"
    // add-ons (Mercury Baptism, Spell Ripple) belong to the WHOLE skill, not to one form, and the totals above
    // have just been rescaled to this form's share, so showing them here would compare two different
    // denominators. Re-base form_index to 0 so it still indexes the reduced hit_forms on this same object.
    // Prefer form_index (the engine's stable join key). An older backend — the CDN/web skew that made these
    // fields optional — omits it entirely, and `undefined === idx` would filter EVERY row out, blanking the
    // table for the form the user just selected. Fall back to the name in exactly that case.
    const all = shownOffense.damage_rows ?? []
    const byIndex = all.filter(r => r.kind === 'hit' && r.form_index === idx)
    const rows = (byIndex.length
      ? byIndex
      : all.filter(r => r.kind === 'hit' && r.form_index === undefined && r.name === selectedForm)
    ).map(r => ({ ...r, form_index: 0 }))
    return {
      ...shownOffense,
      hit_forms: [form],
      damage_rows: rows,
      total_dps_vs_target: shownOffense.total_dps_vs_target * (form.dps_vs_target / sumVt),
      total_dps: shownOffense.total_dps * (form.dps_contribution / sumD),
    }
  }, [shownOffense, selectedForm])
  const blessings = ((computedStats as { blessings?: BlessingSummary[] | null }).blessings) ?? null
  const auras = ((computedStats as { auras?: AuraSummary[] | null }).auras) ?? null
  const curses = ((computedStats as { curses?: CurseSummary[] | null }).curses) ?? null
  const curseMeta = ((computedStats as { curse_meta?: Record<string, CurseMeta> | null }).curse_meta) ?? null
  const empowers = ((computedStats as { empowers?: EmpowerSummary[] | null }).empowers) ?? null
  const warcries = ((computedStats as { warcries?: WarcrySummary[] | null }).warcries) ?? null
  const elixirs = ((computedStats as { elixirs?: ElixirSummary[] | null }).elixirs) ?? null
  const reservation = ((computedStats as { reservation?: ReservationResult | null }).reservation) ?? null
  const selectedSkill = skills.find(sk => sk.slot === selectedSlot)
  const selectedAura = auras?.find(a => a.skill_id === selectedSkill?.item_id) ?? null
  const selectedCurse = curses?.find(c => c.skill_id === selectedSkill?.item_id) ?? null
  const selectedCurseMeta = (curseMeta && selectedSkill?.item_id) ? curseMeta[selectedSkill.item_id] ?? null : null
  const selectedEmpower = empowers?.find(e => e.skill_id === selectedSkill?.item_id) ?? null
  const selectedWarcry = warcries?.find(w => w.skill_id === selectedSkill?.item_id && w.slot === selectedSlot) ?? null
  const selectedElixir = elixirs?.find(e => e.skill_id === selectedSkill?.item_id) ?? null
  const selectedReservation = reservation?.per_skill?.find(
    p => p.skill_id === selectedSkill?.item_id && p.slot === selectedSlot) ?? null
  const selectedOrigin = computedStats.origin_summary?.skills?.find(
    s => s.skill_id === selectedSkill?.item_id && s.slot === selectedSlot) ?? null

  return (
    <BreakdownCtx.Provider value={{ statMap, gear, sourceLines, treeColors, memoryColors, skillsByName, supportInstances, traitNodeTooltip, selectedSlot, selectedSkillTags: new Set((selectedSkill?.skill_tags ?? []).map(tag => tag.toLowerCase())) }}>
      <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
        <nav aria-label="Calculation views" style={{ display: 'flex', gap: 8, padding: '10px 20px 0' }}>
          <button className={`sidebar-nav-btn${tab === 'calcs' ? ' active' : ''}`} onClick={() => setTab('calcs')}>Calculations</button>
          <button className={`sidebar-nav-btn${tab === 'worth' ? ' active' : ''}`} onClick={() => setTab('worth')}>Build worth</button>
        </nav>
        {tab === 'worth' ? <WorthPanels /> : <div className="dark-scroll" style={{ display: 'flex', flexWrap: 'wrap', gap: 10, flex: 1, minHeight: 0, overflowY: 'auto', padding: '16px 20px', boxSizing: 'border-box' }}>
        {statsError && <StatsErrorBanner error={statsError} />}
        {/* Left — skill offense (widest min: must fit the 6-column damage-type table) */}
        <div style={{ flex: '55', minWidth: '500px', display: 'flex', flexDirection: 'column' }}>
          <SkillSelectionBar
            skills={skills} selected={selectedSlot} onSelect={setSelectedSlot}
            forms={formNames} selectedForm={selectedForm} onSelectForm={setSelectedForm}
            calcMode={calcMode} onCalcMode={setCalcMode} />
          {spiritResult && (
            <div style={{ display: 'flex', gap: 8, margin: '4px 0 8px' }}>
              <button className={`sidebar-nav-btn${!showSpirit ? ' active' : ''}`} onClick={() => setShowSpirit(false)}>
                Player
              </button>
              <button className={`sidebar-nav-btn${showSpirit ? ' active' : ''}`} onClick={() => setShowSpirit(true)}>
                Seething Spirit
              </button>
            </div>
          )}
          {minionMode
            ? <OffensePanels offense={displayOffense} slot={selectedSlot} skill={selectedSkill} reservation={selectedReservation} origin={selectedOrigin} minion />
            : <OffensePanels offense={displayOffense} slot={selectedSlot} skill={selectedSkill} aura={selectedAura} reservation={selectedReservation} curse={selectedCurse} curseMeta={selectedCurseMeta} empower={selectedEmpower} warcry={selectedWarcry} elixir={selectedElixir} skillCost={skillCost} />}
          <IncomingPanel incoming={incoming} defense={defense} />
        </div>

        {/* Middle — calculation target, attributes, blessings, utility. (Condition-setting controls like Numbed
            stacks live on the Conditionals screen, not here — this screen only displays the calculation.) */}
        <div style={{ flex: '22', minWidth: '225px', display: 'flex', flexDirection: 'column' }}>
          <TargetPanel target={computedStats.target_stats} />
          <AttributesPanel statMap={statMap} />
          <BlessingsPanel blessings={blessings} />
          <UtilityPanel statMap={statMap} />
        </div>

        {/* Right — defensive pools (trimmed to give the offense table room) */}
        <div style={{ flex: '23', minWidth: '225px', display: 'flex', flexDirection: 'column' }}>
          <DefensePanels defense={defense} reservation={reservation} recovery={recovery} skillCost={skillCost} />
        </div>
      </div>}
      </div>
    </BreakdownCtx.Provider>
  )
}
