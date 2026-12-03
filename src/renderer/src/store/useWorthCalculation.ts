import { useEffect, useRef, useState } from 'react'
import { api, type EngineStatsBatchFailure, type StatSheetResponse } from '../api/client'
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

const cachedWorthResults = new WeakMap<object, WeakMap<object, WorthResult>>()

function cacheWorthResult(snapshot: object, catalog: object, result: WorthResult) {
  const byCatalog = cachedWorthResults.get(snapshot) ?? new WeakMap<object, WorthResult>()
  byCatalog.set(catalog, result)
  cachedWorthResults.set(snapshot, byCatalog)
}

const WORTH_BATCH_CHUNK = 20

function batchError(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Request failed.'
}

export async function fetchWorthResults(payloads: Record<string, unknown>[]): Promise<(StatSheetResponse | EngineStatsBatchFailure)[]> {
  const results: (StatSheetResponse | EngineStatsBatchFailure)[] = []
  for (let start = 0; start < payloads.length; start += WORTH_BATCH_CHUNK) {
    const chunk = payloads.slice(start, start + WORTH_BATCH_CHUNK)
    try {
      const response = await api.engineStatsBatch(chunk, true)
      results.push(...response.results.slice(0, chunk.length))
      if (response.results.length < chunk.length) {
        results.push(...chunk.slice(response.results.length).map(() => ({ error: 'The engine returned no result for this comparison.' })))
      }
    } catch (error) {
      results.push(...chunk.map(() => ({ error: batchError(error) })))
    }
  }
  return results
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
        const cached = cachedWorthResults.get(s)?.get(catalog)
        if (cached?.version === version) {
          setResult(cached)
          setError(null)
          return
        }
        const variants = buildWorthVariants(s)
        // Baseline travels with variants so every number belongs to this exact snapshot.
        const results = await fetchWorthResults([buildEngineStatsPayload(s), ...variants.map(v => v.payload)])
        if (cancelled) return
        if (results.length !== variants.length + 1) throw new Error('Incomplete worth calculation. Try again.')
        if ('error' in results[0]) throw new Error(`Current build calculation failed: ${results[0].error}`)
        const baseline = fullDpsContributors(results[0], s.skills, catalog).reduce((sum, c) => sum + c.dps, 0)
        const nextResult = { version, baseline, rows: deriveWorthRows(baseline, variants, results.slice(1), catalog) }
        if (![...nextResult.rows.parts, ...nextResult.rows.upgrades].some(row => row.error)) {
          cacheWorthResult(s, catalog, nextResult)
        }
        setResult(nextResult)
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
