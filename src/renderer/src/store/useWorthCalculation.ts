import { useEffect, useRef, useState } from 'react'
import { api } from '../api/client'
import { useBuildStore } from './buildStore'
import { useReferenceStore } from './referenceStore'
import { buildEngineStatsPayload } from '../utils/statsPayload'
import { buildWorthVariants, deriveWorthRows } from '../utils/worth'
import { fullDpsContributors } from '../utils/fullDps'

interface WorthResult {
  version: number
  baseline: number
  rows: ReturnType<typeof deriveWorthRows>
}

export function useWorthCalculation() {
  const version = useBuildStore(s => s.buildVersion)
  const computedVersion = useBuildStore(s => s.computedVersion)
  const statsError = useBuildStore(s => s.statsError)
  const spiritsResolved = useBuildStore(s => s.spiritsResolved)
  const referenceResolved = useReferenceStore(s => s.referenceResolved)
  const catalog = useReferenceStore(s => s.skillsById)
  const [result, setResult] = useState<WorthResult | null>(null)
  const [error, setError] = useState<{ version: number; message: string } | null>(null)
  const [wake, setWake] = useState(0)
  const busy = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

  useEffect(() => {
    if (!spiritsResolved || !referenceResolved || !catalog || computedVersion !== version) return
    if (result?.version === version || error?.version === version || busy.current) return
    let cancelled = false
    const timer = setTimeout(async () => {
      if (cancelled) return
      const s = useBuildStore.getState()
      if (s.buildVersion !== version || s.computedVersion !== version) return
      busy.current = true
      try {
        const variants = buildWorthVariants(s)
        // Baseline travels with variants so every number belongs to this exact snapshot.
        const { results } = await api.engineStatsBatch([buildEngineStatsPayload(s), ...variants.map(v => v.payload)])
        if (cancelled) return
        if (results.length !== variants.length + 1) throw new Error('Incomplete worth calculation. Try again.')
        const baseline = fullDpsContributors(results[0], s.skills, catalog).reduce((sum, c) => sum + c.dps, 0)
        setResult({ version, baseline, rows: deriveWorthRows(baseline, variants, results.slice(1), catalog) })
        setError(null)
      } catch (e) {
        if (!cancelled) setError({ version, message: e instanceof Error ? e.message : 'Worth calculation failed.' })
      } finally {
        busy.current = false
        // A build edited during the batch gets a fresh run after its headline calculation.
        if (mounted.current) setWake(n => n + 1)
      }
    }, 400)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [version, computedVersion, spiritsResolved, referenceResolved, catalog, wake, result?.version, error?.version])

  const currentError = error?.version === version ? error.message : null
  return {
    result: result?.version === version ? result : null,
    loading: result?.version !== version && !currentError && !statsError && !(referenceResolved && !catalog),
    error: currentError ?? (statsError ? 'The build calculation failed. Resolve that error before calculating worth.' : null),
    retry: () => { setError(null); setResult(null); setWake(n => n + 1) },
    catalogUnavailable: referenceResolved && !catalog,
  }
}
