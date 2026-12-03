import { useEffect, useState } from 'react'
import { api, type EngineStatsBatchFailure, type SkillItem, type StatSheetResponse } from '../api/client'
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

const cachedWorthResults = new WeakMap<object, Map<string, WorthResult>>()
const inFlightWorthResults = new WeakMap<object, Map<string, Promise<WorthResult>>>()
let worthQueue: Promise<void> = Promise.resolve()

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

function cacheFor<T>(cache: WeakMap<object, Map<string, T>>, catalog: object): Map<string, T> {
  let entries = cache.get(catalog)
  if (!entries) {
    entries = new Map()
    cache.set(catalog, entries)
  }
  return entries
}

function worthPayloadKey(version: number, payloads: Record<string, unknown>[]): string {
  return `${version}:${JSON.stringify(payloads)}`
}

function calculateWorth(s: ReturnType<typeof useBuildStore.getState>, version: number, catalog: Record<string, SkillItem>, variants: ReturnType<typeof buildWorthVariants>, payloads: Record<string, unknown>[]): Promise<WorthResult> {
  return (async () => {
    const results = await fetchWorthResults(payloads)
    if (results.length !== variants.length + 1) throw new Error('Incomplete worth calculation. Try again.')
    if ('error' in results[0]) throw new Error(`Current build calculation failed: ${results[0].error}`)
    const baseline = fullDpsContributors(results[0], s.skills, catalog).reduce((sum, c) => sum + c.dps, 0)
    return { version, baseline, rows: deriveWorthRows(baseline, variants, results.slice(1), catalog) }
  })()
}

function getWorthResult(s: ReturnType<typeof useBuildStore.getState>, version: number, catalog: Record<string, SkillItem>): Promise<WorthResult> {
  const variants = buildWorthVariants(s)
  const payloads = [buildEngineStatsPayload(s), ...variants.map(variant => variant.payload)] as Record<string, unknown>[]
  const key = worthPayloadKey(version, payloads)
  const cached = cacheFor(cachedWorthResults, catalog).get(key)
  if (cached) return Promise.resolve(cached)
  const inFlight = cacheFor(inFlightWorthResults, catalog)
  const existing = inFlight.get(key)
  if (existing) return existing

  const promise = worthQueue.then(() => {
    const current = useBuildStore.getState()
    if (current.buildVersion !== version || current.computedVersion !== version) {
      throw new Error('This worth comparison was superseded by a newer build.')
    }
    return calculateWorth(s, version, catalog, variants, payloads)
  })
  worthQueue = promise.then(() => undefined, () => undefined)
  inFlight.set(key, promise)
  promise.then(result => {
    inFlight.delete(key)
    if (![...result.rows.parts, ...result.rows.upgrades].some(row => row.error)) {
      const cache = cacheFor(cachedWorthResults, catalog)
      cache.set(key, result)
      if (cache.size > 8) cache.delete(cache.keys().next().value!)
    }
  }, () => inFlight.delete(key))
  return promise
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
  useEffect(() => {
    if (!spiritsResolved || !referenceResolved || !catalog || computedVersion !== version) return
    if (result?.version === version || error?.version === version) return
    let cancelled = false
    const timer = setTimeout(async () => {
      if (cancelled) return
      const s = useBuildStore.getState()
      if (s.buildVersion !== version || s.computedVersion !== version) return
      try {
        const nextResult = await getWorthResult(s, version, catalog)
        if (cancelled) return
        setResult(nextResult)
        setError(null)
      } catch (e) {
        if (!cancelled) setError({ version, message: e instanceof Error ? e.message : 'Worth calculation failed.' })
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
