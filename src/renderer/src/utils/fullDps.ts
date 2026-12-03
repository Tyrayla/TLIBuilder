import type { EquippedSkill, SkillItem, StatSheetResponse, OffenseResult } from '../api/client'

// Shared with the sidebar so hypothetical builds use the same Full DPS selection.
export function fullDpsContributors(stats: StatSheetResponse, skills: EquippedSkill[], catalog: Record<string, SkillItem> | null) {
  // Total DPS = sum of each contributing skill's own slot offense. A skill contributes when it's
  // dps-eligible (dev flag), enabled, and toggled into Full DPS (countInDps). Listed in slot order.
  const slotOffense = (stats as { slot_offense?: Record<string, OffenseResult> | null }).slot_offense ?? null
  const contributors = [...skills]
    .filter(sk => sk.enabled !== false && sk.countInDps !== false && !!catalog?.[sk.item_id]?.dps_eligible)
    .sort((a, b) => a.slot - b.slot)
    .map(sk => ({ name: sk.name, dps: slotOffense?.[String(sk.slot)]?.total_dps_vs_target ?? 0 }))
    .filter(c => c.dps > 0)

  // Minion owners (Spirit Magi / Synthetic Troops / Modules) contribute their minion's DPS = the ONE combined
  // OffenseResult's total_dps_vs_target. A minion is only ever supported through a bespoke module, which combines
  // its damage abilities into that single result (no double-counting Enhanced-replaces-Base — those are uptime-
  // split hit forms). Unmodelled minions are NYI → supported=false → contribute 0. Gated by the owner skill's
  // enabled / countInDps toggles (the owner passive itself isn't dps_eligible, but its minions deal the damage).
  const minionOffense = (stats as { minion_offense?: Record<string, OffenseResult> | null }).minion_offense ?? null
  const minionContributors = minionOffense
    ? Object.entries(minionOffense).flatMap(([ownerId, result]) => {
        const ownerSk = skills.find(sk => sk.item_id === ownerId)
          ?? (result.owner_slot ? skills.find(sk => sk.slot === result.owner_slot) : undefined)
        if (ownerSk && (ownerSk.enabled === false || ownerSk.countInDps === false)) return []
        const dps = result.supported ? (result.total_dps_vs_target ?? 0) : 0
        if (dps <= 0) return []
        const name = ownerSk?.name ?? catalog?.[ownerId]?.name ?? ownerId
        return [{ name: `${name} (minion)`, dps }]
      })
    : []

  // Seething Spirit (Seething Silhouette hero trait): a second, independent damage source computed
  // off the player's own main-skill stats + its own modifiers (backend/engine/compute.py). Only
  // ever the single "seething_spirit" key — present only when a Spirit-granting pick is active.
  const spiritOffense = (stats as { spirit_offense?: Record<string, OffenseResult> | null }).spirit_offense ?? null
  const spiritContributors = spiritOffense
    ? Object.values(spiritOffense).flatMap(result => {
        const dps = result.supported ? (result.total_dps_vs_target ?? 0) : 0
        return dps > 0 ? [{ name: result.skill_name || 'Seething Spirit', dps }] : []
      })
    : []

  const allContributors = [...contributors, ...minionContributors, ...spiritContributors]

  return allContributors
}
