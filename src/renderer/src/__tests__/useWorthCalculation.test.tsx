import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, EMPTY_STAT_SHEET, type OffenseResult, type SkillItem, type StatSheetResponse } from '../api/client'
import { useBuildStore } from '../store/buildStore'
import { useReferenceStore } from '../store/referenceStore'
import { fetchWorthResults, useWorthCalculation } from '../store/useWorthCalculation'

vi.mock('../api/client', async () => {
  const actual = await vi.importActual<typeof import('../api/client')>('../api/client')
  return { ...actual, api: { ...actual.api, engineStatsBatch: vi.fn() } }
})
const initial = useBuildStore.getState()
const reference = useReferenceStore.getState()
const realSetTimeout = globalThis.setTimeout.bind(globalThis)
let renderer: TestRenderer.ReactTestRenderer
let latest: ReturnType<typeof useWorthCalculation>
function Harness() {
  latest = useWorthCalculation()
  return <div>{latest.error ?? (latest.loading ? 'Loading worth' : `DPS ${latest.result?.baseline}`)}</div>
}
const sheet = (dps: number): StatSheetResponse => ({ ...EMPTY_STAT_SHEET, slot_offense: { '1': { supported: true, total_dps_vs_target: dps } as OffenseResult } })
beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(api.engineStatsBatch).mockReset()
  useBuildStore.setState({ ...initial, buildVersion: 1, computedVersion: 0, spiritsResolved: true,
    mainSkill: { skill_id: 'main', level: 20 },
    skills: [{ slot: 1, item_id: 'main', name: 'Main', level: 20, supports: [], skill_tags: [], description_lines: [] }],
  }, true)
  useReferenceStore.setState({ ...reference, referenceResolved: true, heroTraits: [], craftBaseItems: [], skillsById: { main: { dps_eligible: true } as SkillItem } }, true)
})
afterEach(() => {
  act(() => renderer?.unmount())
  vi.useRealTimers()
  useBuildStore.setState(initial, true)
  useReferenceStore.setState(reference, true)
})
const tick = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500)
    await new Promise(resolve => realSetTimeout(resolve, 0))
    await vi.advanceTimersByTimeAsync(500)
  })
}
const flushDigest = async () => {
  await act(async () => { await new Promise(resolve => realSetTimeout(resolve, 5)) })
}

it('waits for headline stats, batches the snapshot once, and displays the returned Full DPS', async () => {
  vi.mocked(api.engineStatsBatch).mockImplementation(async payloads => ({ results: payloads.map(() => sheet(100)) }))
  act(() => { renderer = TestRenderer.create(<Harness />) })
  await tick()
  expect(renderer.toJSON()).toMatchObject({ children: ['Loading worth'] })
  expect(api.engineStatsBatch).toHaveBeenCalledTimes(0)
  act(() => useBuildStore.setState({ computedVersion: 1 }))
  await tick()
  expect(renderer.toJSON()).toMatchObject({ children: ['DPS 100'] })
  expect(api.engineStatsBatch).toHaveBeenCalledTimes(1)
  expect(vi.mocked(api.engineStatsBatch).mock.calls[0][0][0]).toMatchObject({ main_skill: { skill_id: 'main', level: 20 }, custom_mods: [] })
})

it('reuses a result when the same build snapshot remounts the worth tab', async () => {
  vi.mocked(api.engineStatsBatch).mockImplementation(async payloads => ({ results: payloads.map(() => sheet(100)) }))
  act(() => { useBuildStore.setState({ computedVersion: 1 }); renderer = TestRenderer.create(<Harness />) })
  await tick()
  act(() => renderer.unmount())
  act(() => {
    useBuildStore.getState().setBuildName('Unrelated name change')
    useBuildStore.setState({ buildVersion: 2, computedVersion: 2 })
  })
  act(() => { renderer = TestRenderer.create(<Harness />) })
  await flushDigest()
  expect(renderer.toJSON()).toMatchObject({ children: ['DPS 100'] })
  await tick()
  expect(renderer.toJSON()).toMatchObject({ children: ['DPS 100'] })
  expect(api.engineStatsBatch).toHaveBeenCalledTimes(1)
})

it('recalculates Full DPS when a renderer-only contributor toggle changes', async () => {
  vi.mocked(api.engineStatsBatch).mockImplementationOnce(async payloads => ({ results: payloads.map(() => sheet(100)) }))
    .mockImplementation(async payloads => ({ results: payloads.map(() => sheet(200)) }))
  act(() => { useBuildStore.setState({ computedVersion: 1 }); renderer = TestRenderer.create(<Harness />) })
  await tick()
  expect(renderer.toJSON()).toMatchObject({ children: ['DPS 100'] })
  act(() => useBuildStore.setState({
    buildVersion: 2,
    computedVersion: 2,
    skills: [{ ...useBuildStore.getState().skills[0], countInDps: false }],
  }))
  await tick()
  expect(renderer.toJSON()).toMatchObject({ children: ['DPS 0'] })
  expect(api.engineStatsBatch).toHaveBeenCalledTimes(2)
  expect(vi.mocked(api.engineStatsBatch).mock.calls[0][0][0]).toEqual(vi.mocked(api.engineStatsBatch).mock.calls[1][0][0])
})

it('shares an in-flight calculation with a remounted worth tab', async () => {
  let resolve!: (value: { results: StatSheetResponse[] }) => void
  let count = 0
  vi.mocked(api.engineStatsBatch).mockImplementation(payloads => {
    count = payloads.length
    return new Promise(r => { resolve = r })
  })
  act(() => { useBuildStore.setState({ computedVersion: 1 }); renderer = TestRenderer.create(<Harness />) })
  await tick()
  expect(api.engineStatsBatch).toHaveBeenCalledTimes(1)
  act(() => renderer.unmount())
  act(() => { renderer = TestRenderer.create(<Harness />) })
  await tick()
  expect(api.engineStatsBatch).toHaveBeenCalledTimes(1)
  await act(async () => { resolve({ results: Array.from({ length: count }, () => sheet(100)) }) })
  expect(renderer.toJSON()).toMatchObject({ children: ['DPS 100'] })
})

it('discards an in-flight old build and serializes the new batch after its headline', async () => {
  let resolve!: (value: { results: StatSheetResponse[] }) => void
  let count = 0
  vi.mocked(api.engineStatsBatch).mockImplementationOnce(payloads => {
    count = payloads.length
    return new Promise(r => { resolve = r })
  }).mockImplementation(async payloads => ({ results: payloads.map(() => sheet(200)) }))
  act(() => { useBuildStore.setState({ computedVersion: 1 }); renderer = TestRenderer.create(<Harness />) })
  await tick()
  act(() => useBuildStore.setState({ buildVersion: 2, computedVersion: 2, customMods: ['+10% Damage'] }))
  await tick()
  expect(api.engineStatsBatch).toHaveBeenCalledTimes(1)
  expect(renderer.toJSON()).toMatchObject({ children: ['Loading worth'] })
  await act(async () => { resolve({ results: Array.from({ length: count }, () => sheet(100)) }) })
  await tick()
  expect(renderer.toJSON()).toMatchObject({ children: ['DPS 200'] })
  expect(vi.mocked(api.engineStatsBatch).mock.calls[1][0][0]).toMatchObject({ custom_mods: ['+10% Damage'] })
})

it('shows a failed request and lets the user retry the same build', async () => {
  vi.mocked(api.engineStatsBatch).mockRejectedValueOnce(new Error('Batch failed'))
    .mockImplementation(async payloads => ({ results: payloads.map(() => sheet(100)) }))
  act(() => { useBuildStore.setState({ computedVersion: 1 }); renderer = TestRenderer.create(<Harness />) })
  await tick()
  expect(renderer.toJSON()).toMatchObject({ children: ['Current build calculation failed: Batch failed'] })
  act(() => latest.retry())
  await tick()
  expect(renderer.toJSON()).toMatchObject({ children: ['DPS 100'] })
})

it('chunks worth batches at 20 and keeps per-variant and request failures in their result positions', async () => {
  const first = Array.from({ length: 20 }, (_, i) => i === 3 ? { error: 'This comparison failed.' } : sheet(100))
  vi.mocked(api.engineStatsBatch).mockResolvedValueOnce({ results: first })
    .mockRejectedValueOnce(new Error('Backend unavailable'))
  const results = await fetchWorthResults(Array.from({ length: 22 }, (_, i) => ({ id: i })))
  expect(vi.mocked(api.engineStatsBatch).mock.calls.map(([payloads, continueOnError]) => [payloads.length, continueOnError])).toEqual([[20, true], [2, true]])
  expect(results).toHaveLength(22)
  expect(results[3]).toEqual({ error: 'This comparison failed.' })
  expect(results[20]).toEqual({ error: 'Backend unavailable' })
})

it('stops scheduling chunks when the build becomes stale', async () => {
  let stale = false
  vi.mocked(api.engineStatsBatch).mockImplementation(async payloads => {
    stale = true
    return { results: payloads.map(() => sheet(100)) }
  })
  await expect(fetchWorthResults(Array.from({ length: 21 }, (_, i) => ({ id: i })), () => stale))
    .rejects.toThrow('superseded by a newer build')
  expect(api.engineStatsBatch).toHaveBeenCalledTimes(1)
  expect(vi.mocked(api.engineStatsBatch).mock.calls[0][0]).toHaveLength(20)
})

it('retries individual failed comparisons instead of reusing an error result', async () => {
  vi.mocked(api.engineStatsBatch).mockImplementationOnce(async payloads => ({
    results: payloads.map((_, index) => index === 1 ? { error: 'This comparison failed.' } : sheet(100)),
  })).mockImplementation(async payloads => ({ results: payloads.map(() => sheet(100)) }))
  act(() => { useBuildStore.setState({ computedVersion: 1 }); renderer = TestRenderer.create(<Harness />) })
  await tick()
  expect(latest.result?.rows.upgrades.some(row => row.error === 'This comparison failed.')).toBe(true)
  act(() => latest.retry())
  await tick()
  expect(latest.result && [...latest.result.rows.parts, ...latest.result.rows.upgrades].some(row => row.error)).toBe(false)
  expect(api.engineStatsBatch).toHaveBeenCalledTimes(2)
})
