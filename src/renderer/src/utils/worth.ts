import type { EngineStatsBatchFailure, EquippedSkill, SkillItem, StatSheetResponse } from '../api/client'
import { resolveBaseSlot } from '../api/client'
import { buildEngineStatsPayload, type BuildState } from './statsPayload'
import { fullDpsContributors } from './fullDps'
import { DAMAGE_TYPES } from './damageTypes'
import { peekTree } from '../api/treeCache'

// Each entry is one hypothetical custom-modifier line, in the same units as Config.
// These are comparison steps, not maximum rolls or normalized per-point weights.
export const STAT_WEIGHT_LINES = [
  ...DAMAGE_TYPES.map(type => `Adds 10 - 10 ${type[0].toUpperCase() + type.slice(1)} Damage to Attacks and Spells`),
  '+10% Damage',
  '+10% additional Damage',
  '+10% Attack Speed',
  '+10% Cast Speed',
  '+100 Attack Critical Strike Rating',
  '+100 Spell Critical Strike Rating',
  '+10% Critical Strike Rating',
  '+10% Critical Strike Damage',
  "+1 All Skills' Levels",
  '+10% Elemental Resistance Penetration',
  '+10% Fire Resistance Penetration',
  '+10% Cold Resistance Penetration',
  '+10% Lightning Resistance Penetration',
  '+10% Erosion Resistance Penetration',
] as const

export interface WorthVariant {
  id: string
  label: string
  category: string
  payload: ReturnType<typeof buildEngineStatsPayload>
  skills: EquippedSkill[]
  upgradeLine?: string
}

/** Rebuild every hypothetical from store inputs, including dependent conditions and trait levels. */
export function buildWorthVariants(s: BuildState): WorthVariant[] {
  const variants: WorthVariant[] = []
  const add = (id: string, label: string, category: string, state: BuildState, upgradeLine?: string) => {
    variants.push({ id, label, category, payload: buildEngineStatsPayload(state), skills: state.skills, upgradeLine })
  }
  s.gear.forEach((item, i) => {
    if (item.slot == null) return
    add(`gear:${i}`, item.displayName || item.name, `Gear · ${[item.slot].flat().join(' / ')}`,
      { ...s, gear: s.gear.filter((_, j) => j !== i) })
  })
  // The headline skill can occupy any active slot. Match the engine's reported slot when current.
  const mainSlot = s.computedVersion === s.buildVersion && s.computedStats.main_skill_slot != null
    ? s.computedStats.main_skill_slot
    : s.skills.find(sk => sk.item_id === s.mainSkill?.skill_id && sk.enabled !== false)?.slot
      ?? [...s.skills].filter(sk => sk.slot <= 5 && sk.enabled !== false).sort((a, b) => a.slot - b.slot)[0]?.slot
  s.skills.forEach((skill, i) => {
    if (skill.slot !== mainSlot) {
      add(`skill:${skill.slot}`, skill.name, `Skill · slot ${skill.slot}`, { ...s, skills: s.skills.filter((_, j) => j !== i) })
    } else {
      skill.supports.forEach((support, j) => {
        add(`support:${skill.slot}:${j}`, support.name, `Support · ${skill.name} · ${support.support_index}`, {
          ...s, skills: s.skills.map((sk, k) => k === i ? { ...sk, supports: sk.supports.filter((_, n) => n !== j) } : sk),
        })
      })
    }
  })
  s.pactSpirits.forEach((spirit, i) => {
    if (!spirit) return
    const pactSpirits = [...s.pactSpirits] as BuildState['pactSpirits']
    pactSpirits[i] = null
    add(`spirit:${i}`, s.allSpirits.find(p => p.item_id === spirit.itemId)?.name ?? spirit.itemId,
      `Pactspirit · slot ${i + 1}`, {
        ...s, pactSpirits,
        fates: Object.fromEntries(Object.entries(s.fates).filter(([key]) => !key.startsWith(`${i}:`))),
        undetermined: s.undetermined.map((u, j) => j === i ? null : u),
      })
  })
  s.heroMemories.forEach((memory, i) => {
    if (!memory) return
    const heroMemories = [...s.heroMemories] as BuildState['heroMemories']
    heroMemories[i] = null
    add(`memory:${i}`, memory.displayName || `Memory of ${memory.memoryType[0].toUpperCase() + memory.memoryType.slice(1)}`,
      `Hero memory · slot ${i + 1}`, { ...s, heroMemories })
  })
  const base = resolveBaseSlot(s.heroMemories, s.baseMemory)
  if (base) add('memory:base', base.memory.displayName || 'Base slot memory', 'Hero memory', { ...s, baseMemory: null })
  s.slots.forEach((slot, i) => {
    if (!slot) return
    add(`tree:${i}`, slot.treeName, `Talent page · ${i + 1}`, { ...s, slots: s.slots.map((sl, j) => i === j ? null : sl) })
    Object.entries(slot.coreTalentSelections ?? {}).forEach(([key, name]) => {
      if (!name) return
      const label = peekTree(slot.treeName)?.core_talent_slots.flatMap(core => core.options).find(option => option.id === name)?.name
        ?? name.replaceAll('_', ' ')
      add(`core:${i}:${key}`, label, `Core Talent · ${slot.treeName}`, {
        ...s, slots: s.slots.map((sl, j) => i === j ? {
          ...slot, coreTalentSelections: Object.fromEntries(Object.entries(slot.coreTalentSelections ?? {}).filter(([k]) => k !== key)),
        } : sl),
      })
    })
  })
  s.slates.forEach((slate, i) => add(`slate:${slate.id}`, slate.kind, `Slate · ${i + 1}`,
    { ...s, slates: s.slates.filter((_, j) => i !== j) }))
  s.prisms.forEach((prism, i) => add(`prism:${prism.id}`, prism.name, `Prism · ${i + 1}`,
    { ...s, prisms: s.prisms.filter((_, j) => i !== j) }))
  STAT_WEIGHT_LINES.forEach((line, i) => add(`upgrade:${i}`, line, 'Stat weight',
    { ...s, customMods: [...s.customMods, line] }, line))
  return variants
}

export interface WorthRow {
  id: string
  label: string
  category: string
  dps: number | null
  delta: number | null
  percent: number | null
  multiplier: number | null
  status?: string
  error?: string
}

function upgradeStatus(result: StatSheetResponse, line: string): string {
  const resolved = result.custom_mod_statuses?.filter(status => status.text === line).at(-1)?.resolved
  if (resolved === false) return 'Unrecognized by engine'
  const isLastMatchingSource = (sources: StatSheetResponse['stats'][string]['sources']) =>
    sources.filter(source => source.text === line).at(-1)?.source_type === 'custom'
  const keys = Object.entries(result.stats).filter(([, entry]) =>
    isLastMatchingSource(entry.sources) || isLastMatchingSource(entry.slot_sources ?? []),
  ).map(([key]) => key)
  if (keys.some(key => result.consumed_stats?.includes(key))) return 'Read by engine'
  if (!keys.length || !result.consumable_universe?.length) return 'Read status unavailable'
  return keys.some(key => result.consumable_universe!.includes(key)) ? 'Not read for this build' : 'Engine never reads this stat'
}

export function deriveWorthRows(baseline: number, variants: WorthVariant[], results: (StatSheetResponse | EngineStatsBatchFailure)[], catalog: Record<string, SkillItem> | null) {
  if (variants.length !== results.length) throw new Error('Incomplete worth calculation. Try again.')
  const rows = variants.map((variant, i): WorthRow => {
    const result = results[i]
    if ('error' in result) return {
      id: variant.id, label: variant.label, category: variant.category, dps: null, delta: null,
      percent: null, multiplier: null, error: result.error,
    }
    const dps = fullDpsContributors(result, variant.skills, catalog).reduce((sum, c) => sum + c.dps, 0)
    const upgrade = !!variant.upgradeLine
    const delta = upgrade ? dps - baseline : baseline - dps
    const denominator = upgrade ? baseline : dps
    return {
      id: variant.id, label: variant.label, category: variant.category, dps, delta,
      percent: baseline > 0 ? delta / baseline * 100 : null,
      multiplier: denominator > 0 ? (upgrade ? dps : baseline) / denominator : null,
      status: variant.upgradeLine ? upgradeStatus(result, variant.upgradeLine) : undefined,
    }
  })
  const rank = (a: WorthRow, b: WorthRow) => {
    if (a.delta == null) return b.delta == null ? a.id.localeCompare(b.id) : 1
    if (b.delta == null) return -1
    return b.delta - a.delta || a.id.localeCompare(b.id)
  }
  return {
    parts: rows.filter((_, i) => !variants[i].upgradeLine).sort(rank),
    upgrades: rows.filter((_, i) => !!variants[i].upgradeLine).sort(rank),
  }
}

export function formatWorthNumber(value: number): string {
  if (Math.abs(value) > 0 && Math.abs(value) < 0.01) return `${value < 0 ? '-' : ''}<0.01`
  if (Math.abs(value) < 10) {
    return value.toLocaleString(undefined, { minimumFractionDigits: value === 0 ? 0 : 1, maximumFractionDigits: 2 })
  }
  return Math.round(value).toLocaleString()
}

export function formatWorthDelta(value: number): string {
  if (value === 0) return '0'
  if (Math.abs(value) < 0.01) return `${value < 0 ? '-' : '+'}<0.01`
  const magnitude = formatWorthNumber(Math.abs(value))
  return value < 0 ? `-${magnitude}` : `+${magnitude}`
}

