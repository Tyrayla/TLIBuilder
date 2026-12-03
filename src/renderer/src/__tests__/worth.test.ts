import { beforeEach, describe, expect, it } from 'vitest'
import { useBuildStore } from '../store/buildStore'
import { useReferenceStore } from '../store/referenceStore'
import { buildWorthVariants, deriveWorthRows, formatWorthDelta, formatWorthNumber } from '../utils/worth'
import { fullDpsContributors } from '../utils/fullDps'
import type { BuildState } from '../utils/statsPayload'
import { EMPTY_STAT_SHEET, type EquippedGearItem, type EquippedSkill, type OffenseResult, type SkillItem, type StatSheetResponse } from '../api/client'

const base = useBuildStore.getState()
const skill = (slot: number, name = 'Main'): EquippedSkill => ({ slot, item_id: name, name, level: 20, supports: [], skill_tags: [], description_lines: [] })
const gear = (slot: EquippedGearItem['slot'], name: string): EquippedGearItem => ({ slot, item_id: name, name, required_level: 1, affixes: [], customizations: [], base_type: 'Sword' })
const catalog = { Main: { dps_eligible: true }, Other: { dps_eligible: true } } as unknown as Record<string, SkillItem>
const offense = (dps: number): OffenseResult => ({ total_dps_vs_target: dps, supported: true } as OffenseResult)
const sheet = (dps: number): StatSheetResponse => ({ ...EMPTY_STAT_SHEET, slot_offense: { '2': offense(dps) } })
const state = (patch: Partial<BuildState> = {}): BuildState => ({
  ...base, skills: [skill(2)], mainSkill: { skill_id: 'Main', level: 20 }, ...patch,
})

beforeEach(() => useReferenceStore.setState({ heroTraits: [], craftBaseItems: [] }))

describe('worth payloads', () => {
  it('removes one equipped weapon and recomputes gear conditions without mutating the build', () => {
    const s = state({ gear: [gear('weapon1', 'Sword A'), gear('weapon2', 'Sword B'), gear(null, 'Inventory')] })
    const variants = buildWorthVariants(s)
    const without = variants.find(v => v.id === 'gear:0')!
    expect(without.payload.gear.map(g => g.item_name)).toEqual(['Sword B'])
    expect(without.payload.condition_state).toMatchObject({ dual_wielding: false, unique_weapon_types: 1 })
    expect(s.gear.map(g => g.name)).toEqual(['Sword A', 'Sword B', 'Inventory'])
    expect(variants.filter(v => v.category.startsWith('Gear')).map(v => v.label)).toEqual(['Sword A', 'Sword B'])
  })

  it('keeps a main skill outside slot 1 and prices supports independently, including duplicates', () => {
    const sup = { support_index: 1, item_id: 'support', name: 'Support', skill_type: 'support_skill', level: 20, skill_tags: [], description_lines: [] }
    const s = state({ skills: [{ ...skill(2), supports: [sup, { ...sup, support_index: 2, enabled: false }] }, { ...skill(6, 'Aura'), supports: [sup] }] })
    const variants = buildWorthVariants(s)
    expect(variants.filter(v => v.id.startsWith('skill:')).map(v => v.label)).toEqual(['Aura'])
    expect(variants.find(v => v.id === 'skill:6')!.payload.attached_supports.map(s => s.slot)).toEqual([2, 2])
    expect(variants.find(v => v.id === 'support:2:0')!.payload.attached_supports).toMatchObject([
      { slot: 2, support_index: 2, enabled: false }, { slot: 6, support_index: 1 },
    ])
    expect(s.skills[0].supports.map(s => s.support_index)).toEqual([1, 2])
  })

  it('uses the engine-selected main slot and falls back to an active slot before stats resolve', () => {
    const engineSelected = state({
      buildVersion: 2, computedVersion: 2,
      computedStats: { ...base.computedStats, main_skill_slot: 6 },
      skills: [{ ...skill(2, 'Other') }, { ...skill(6, 'Main'), supports: [{ support_index: 1, item_id: 'support', name: 'Support', skill_type: 'support_skill', level: 20, skill_tags: [], description_lines: [] }] }],
    })
    const unresolved = state({
      buildVersion: 2, computedVersion: 1,
      skills: [{ ...skill(1, 'Aura') }, { ...skill(3, 'Main'), supports: [{ support_index: 1, item_id: 'support', name: 'Support', skill_type: 'support_skill', level: 20, skill_tags: [], description_lines: [] }] }],
    })
    const skillRows = (s: BuildState) => buildWorthVariants(s)
      .filter(variant => variant.id.startsWith('skill:') || variant.id.startsWith('support:'))
      .map(variant => variant.id)
      .sort()
    expect(skillRows(engineSelected)).toEqual(['skill:2', 'support:6:0'])
    expect(skillRows(unresolved)).toEqual(['skill:1', 'support:3:0'])
  })

  it('removes a Pactspirit and its Fates before evaluating build-wide Dual Kismet pairs', () => {
    const spirit = { item_id: 'spirit', name: 'Spirit', slots: [{ ring: 'inner', name: 'Node', effect: [] }], upgrade_ranks: [] } as unknown as BuildState['allSpirits'][number]
    const fate = { name: 'Pair', shortName: 'Pair', kind: 'dual_kismet', nodeTier: 'micro', effectText: '+10% Damage' } as const
    const s = state({ allSpirits: [spirit], pactSpirits: [{ itemId: 'spirit', rank: 1 }, { itemId: 'spirit', rank: 1 }, null], fates: { '0:0': fate, '1:0': fate } })
    const without = buildWorthVariants(s).find(v => v.id === 'spirit:0')!
    expect(without.payload.spirit_effects).toEqual([
      { text: '+6 % Damage', source: 'Pact: Undetermined' }, { text: '+6 % Minion Damage', source: 'Pact: Undetermined' },
    ])
    expect(Object.keys(s.fates)).toEqual(['0:0', '1:0'])
  })

  it('removes memory-gated trait levels, whole talent pages, individual cores, and placed slates', () => {
    const memory = { id: 'memory', memoryType: 'origin', rarity: 'normal', level: 1, baseStat: null, fixedAffixes: [null, null], randomAffixes: [null, null] } as const
    const s = state({
      heroMemories: [{ ...memory, fixedAffixes: [null, null], randomAffixes: [null, null] }, null, null],
      traitSlotLevels: [1, 0, 0, 0], slots: [{ treeName: 'Tree', nodeStates: { node: 1 }, coreTalentSelections: { '0': 'core_a', '1': 'core_b' } }, null],
      slates: [{ id: 'slate', kind: 'regular', cells: [[0, 0]], orientationIndex: 0, shapeIndex: 0, anchor: [0, 0], slots: [] }],
    })
    const variants = buildWorthVariants(s)
    expect(variants.find(v => v.id === 'memory:0')!.payload.trait_slot_levels).toEqual([1, 0, 0, 0])
    expect(variants.find(v => v.id === 'core:0:0')!.payload.slots[0]).toEqual({ treeName: 'Tree', nodeStates: { node: 1 }, coreTalentSelections: { '1': 'core_b' } })
    expect(variants.find(v => v.id === 'tree:0')!.payload.slots).toEqual([null, null])
    expect(variants.find(v => v.id === 'slate:slate')!.payload.slates).toEqual([])
    expect(s.slates.map(v => v.id)).toEqual(['slate'])
  })

  it('appends each upgrade as one custom line while preserving the current modifiers', () => {
    const variants = buildWorthVariants(state({ customMods: ['+20% Damage'] }))
    const additional = variants.find(v => v.upgradeLine === '+10% additional Damage')!
    expect(additional.payload.custom_mods).toEqual(['+20% Damage', '+10% additional Damage'])
    expect(additional.payload.main_skill).toEqual({ skill_id: 'Main', level: 20 })
  })
})

describe('worth results', () => {
  it('uses the sidebar Full DPS selection, including minions and spirits', () => {
    const stats = { ...sheet(100), slot_offense: { '2': offense(100), '3': offense(500) }, minion_offense: { owner: { ...offense(20), owner_slot: 6 } }, spirit_offense: { spirit: { ...offense(30), skill_name: 'Spirit' } } }
    const selected = [skill(2), { ...skill(3, 'Other'), countInDps: false }, skill(6, 'owner')]
    expect(fullDpsContributors(stats, selected, catalog).map(c => c.dps)).toEqual([100, 20, 30])
  })

  it('ranks parts and upgrades by signed DPS, and handles zero denominators honestly', () => {
    const variants = buildWorthVariants(state({ gear: [gear('weapon1', 'Weapon'), gear('helmet', 'Helmet')] }))
    const selected = [variants[0], variants[1], variants.find(v => v.upgradeLine === '+10% additional Damage')!, variants.find(v => v.upgradeLine?.startsWith('Adds'))!]
    const results = [sheet(0), sheet(80), sheet(110), sheet(101)]
    results[2].custom_mod_statuses = [
      { text: '+10% additional Damage', resolved: false, stat_display: null },
      { text: '+10% additional Damage', resolved: true, stat_display: 'Damage' },
      { text: 'an unrelated later line', resolved: true, stat_display: 'Damage' },
    ]
    results[2].stats = {
      damage_inc: {
        display_name: 'Damage', category: 'Damage', unit: '%', total: 20,
        sources: [
          { source_type: 'custom', text: '+10% additional Damage', label: 'Damage', amount: 10, points: 1 },
          { source_type: 'gear', text: '+10% additional Damage', label: 'Damage', amount: 10, points: 1 },
        ],
      },
    }
    results[2].consumed_stats = ['damage_inc']
    results[3].custom_mod_statuses = [{ text: selected[3].upgradeLine!, resolved: false, stat_display: null }]
    // 100 / 80 = 1.25, contribution = 100 - 80 = 20, percent = 20 / 100 × 100.
    const rows = deriveWorthRows(100, selected, results, catalog)
    expect(rows.parts.map(r => [r.label, r.dps, r.delta, r.percent, r.multiplier])).toEqual([
      ['Weapon', 0, 100, 100, null], ['Helmet', 80, 20, 20, 1.25],
    ])
    expect(rows.upgrades.map(r => [r.dps, r.delta, r.multiplier, r.status])).toEqual([
      [110, 10, 1.1, 'Read status unavailable'], [101, 1, 1.01, 'Unrecognized by engine'],
    ])
    expect(deriveWorthRows(0, [selected[0]], [sheet(50)], catalog).parts[0]).toMatchObject({ delta: -50, percent: null, multiplier: 0 })
  })

  it('keeps failed variants visible and preserves small signed DPS changes in the display', () => {
    const variants = buildWorthVariants(state({ gear: [gear('weapon1', 'Weapon')] }))
    const weapon = variants.find(v => v.id === 'gear:0')!
    const upgrade = variants.find(v => v.upgradeLine === '+10% additional Damage')!
    const rows = deriveWorthRows(100, [weapon, upgrade], [{ error: 'This comparison failed.' }, sheet(100.9)], catalog)
    expect(rows.parts[0]).toMatchObject({ label: 'Weapon', error: 'This comparison failed.', dps: null, delta: null })
    expect(rows.upgrades[0]).toMatchObject({ label: '+10% additional Damage', delta: 0.9000000000000057 })
    expect(formatWorthDelta(-0.4)).toBe('-0.4')
    expect(formatWorthDelta(0.9)).toBe('+0.9')
    expect(formatWorthDelta(-0.5)).toBe('-0.5')
    expect(formatWorthDelta(0.5)).toBe('+0.5')
    expect(formatWorthDelta(-0.004)).toBe('-<0.01')
    expect(formatWorthDelta(0.004)).toBe('+<0.01')
    expect(formatWorthNumber(0.4)).toBe('0.4')
    expect(formatWorthNumber(10.6)).toBe('11')
  })
})
