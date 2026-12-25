import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { CodexView, CodexWindow } from '../types'

// Codex writes your plan's usage into its session files as it works: each
// token count carries rate_limits, the 5-hour window as `primary` and the
// weekly one as `secondary`, each with the percentage used and when it
// resets. This mod reads the newest of those files once a minute and draws a
// small ring at the right end of the row above the prompt: the outer ring is
// the 5-hour limit, the inner one the week. Hovering it shows both in words.
// It reads nothing else and sends nothing.

type Window = { used_percent?: number; window_minutes?: number; resets_at?: number }
type Limits = { primary?: Window; secondary?: Window }
type Rollout = { path: string; mtimeMs: number; size: number }

// Change the tag when CodexView changes: it declines what an older version
// stored, which outlives a reload.
const shown = atom({ plugin: 'codex-limits', key: 'view' } as const, null as CodexView, { shape: 'view-1' })
const besideCache = atom({ plugin: 'codex-limits', key: 'besideCache' } as const, false)
// cache-clock's own clock: absent until a reply has ended in this session, and
// again after the app restarts. Until then it draws no line to ride on.
const cacheTime = { plugin: 'cache-clock', key: 'clock' } as const

const EVERY_MS = 60_000
// Only this much of a file's end is read. The reading wanted is the last one,
// and whole files run past the 4 MiB one read may hold.
const TAIL_BYTES = 1024 * 1024
// How many of the newest files to look through for a reading.
const LOOK_BACK = 10
// The ring's size on screen, in CSS pixels.
const RING_PX = 24

// The numbered folders in a folder, highest first.
async function numberedDirs($: EngineInterface, path: string): Promise<string[]> {
  const entries = await $.fs.list(path).catch(() => [])
  return entries
    .filter(d => d.kind === 'dir' && /^\d+$/.test(d.name))
    .map(d => d.name)
    .sort()
    .reverse()
}

// The newest rollout files under <root>/YYYY/MM/DD, newest first.
async function newestFiles($: EngineInterface, root: string): Promise<Rollout[]> {
  const found: Rollout[] = []
  for (const year of await numberedDirs($, root)) {
    for (const month of await numberedDirs($, `${root}/${year}`)) {
      for (const day of await numberedDirs($, `${root}/${year}/${month}`)) {
        const folder = `${root}/${year}/${month}/${day}`
        const entries = await $.fs.list(folder).catch(() => [])
        for (const f of entries)
          if (f.kind === 'file' && f.name.startsWith('rollout-') && f.name.endsWith('.jsonl'))
            found.push({ path: `${folder}/${f.name}`, mtimeMs: f.mtimeMs, size: f.size })
        if (found.length >= LOOK_BACK) return found.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, LOOK_BACK)
      }
    }
  }
  return found.sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, LOOK_BACK)
}

function find(value: unknown): Limits | undefined {
  if (!value || typeof value !== 'object') return undefined
  const o = value as Record<string, unknown>
  if (o.rate_limits && typeof o.rate_limits === 'object') return o.rate_limits as Limits
  for (const v of Object.values(o)) {
    const hit = find(v)
    if (hit) return hit
  }
  return undefined
}

// The last rate_limits a file holds, or undefined.
export function lastLimits(text: string): Limits | undefined {
  let at = text.lastIndexOf('"rate_limits"')
  while (at >= 0) {
    const start = text.lastIndexOf('\n', at) + 1
    const end = text.indexOf('\n', at)
    try {
      const limits = find(JSON.parse(text.slice(start, end < 0 ? undefined : end)))
      if (limits && (limits.primary || limits.secondary)) return limits
    } catch {
      // a line cut short while Codex writes it: try the one before
    }
    at = start > 0 ? text.lastIndexOf('"rate_limits"', start - 1) : -1
  }
  return undefined
}

function span(seconds: number): string {
  const m = Math.max(0, Math.round(seconds / 60))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, '0')}m`
  return `${Math.floor(h / 24)}d ${h % 24}h`
}

// A window as shown; one whose reset time has passed is fresh again.
function windowOf(w: Window | undefined, nowS: number): CodexWindow | null {
  if (!w || typeof w.used_percent !== 'number') return null
  if (typeof w.resets_at === 'number' && w.resets_at <= nowS) return { used: 0, resets: 'just reset' }
  const resets = typeof w.resets_at === 'number' ? `resets in ${span(w.resets_at - nowS)}` : ''
  return { used: Math.max(0, Math.min(100, Math.round(w.used_percent))), resets }
}

export function viewOf(limits: Limits | undefined, nowS: number): CodexView {
  if (!limits) return null
  const view = { fiveHour: windowOf(limits.primary, nowS), week: windowOf(limits.secondary, nowS) }
  return view.fiveHour || view.week ? view : null
}

// The words on hover, one line each.
export function words(view: NonNullable<CodexView>): string {
  const line = (name: string, w: CodexWindow | null) =>
    w ? `${name}: ${w.used}% used${w.resets ? `, ${w.resets}` : ''}` : `${name}: no reading`
  return ['Codex usage', line('5-hour', view.fiveHour), line('Weekly', view.week)].join('\n')
}

// Green while there is room, amber past 70%, red past 90%.
function tone(used: number): string {
  return used >= 90 ? '#E24B4A' : used >= 70 ? '#EF9F27' : '#5DCAA5'
}

function arc(r: number, used: number, width: number): string {
  const c = 2 * Math.PI * r
  const lit = (Math.max(0, Math.min(100, used)) / 100) * c
  return (
    `<circle cx="12" cy="12" r="${r}" fill="none" stroke="#8884" stroke-width="${width}"/>` +
    `<circle cx="12" cy="12" r="${r}" fill="none" stroke="${tone(used)}" stroke-width="${width}" stroke-linecap="round" ` +
    `stroke-dasharray="${lit.toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 12 12)"/>`
  )
}

// The ring: the 5-hour limit outside, the week inside.
export function ring(view: NonNullable<CodexView>): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${RING_PX}" height="${RING_PX}">` +
    arc(9.5, view.fiveHour?.used ?? 0, 3) +
    arc(4.5, view.week?.used ?? 0, 3) +
    `</svg>`
  )
}

async function refresh($: EngineInterface): Promise<void> {
  const own = await $.env.get('CODEX_HOME')
  const profile = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  const home = own ?? `${profile}/.codex`
  let limits: Limits | undefined
  for (const f of await newestFiles($, `${home}/sessions`)) {
    const offset = Math.max(0, f.size - TAIL_BYTES)
    limits = lastLimits(await $.fs.read(f.path, { offset, length: TAIL_BYTES }).catch(() => ''))
    if (limits) break
  }
  const view = viewOf(limits, (await $.clock.now()) / 1000)
  await update($, shown, () => view)
}

async function readJson($: EngineInterface, path: string): Promise<Record<string, unknown>> {
  try {
    const text = await $.fs.read(path)
    const json = JSON.parse(typeof text === 'string' ? text.replace(/^﻿/, '') : '{}') as unknown
    return json && typeof json === 'object' && !Array.isArray(json) ? (json as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

// Whether the cache-clock mod is set to its one collapsed line: it is turned
// on in settings, not hidden, not opened out (it keeps both switches in
// ~/.claude/mods/switches.json).
async function noteCache($: EngineInterface): Promise<void> {
  const profile = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME')) ?? ''
  const settings = await readJson($, `${profile}/.claude/settings.json`)
  const enabled = (settings.enabledPlugins ?? {}) as Record<string, unknown>
  const on = Object.keys(enabled).some(k => k.startsWith('cache-clock@') && enabled[k] === true)
  const switches = await readJson($, `${profile}/.claude/mods/switches.json`)
  const collapsed = switches['cache-clock:hidden'] !== true && switches['cache-clock:expanded'] !== true
  const want = on && collapsed
  if ((await read($, besideCache)) !== want) await update($, besideCache, () => want)
}

// The element table a surface draws with; only what the ring uses.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Elements = { Svg?: any; Box: any; Text: any }

// The ring, with the card its hover opens. A hidden Box inside a keyed one,
// shown by that one's hover, is what the app lifts out of the band and floats
// above it, sized to what it holds and kept inside the window. A hover `scope`
// would turn that off and leave the card cut to the band's one thin line. The
// app gives a lifted card its own background and padding.
function dial(el: Elements, view: NonNullable<CodexView>) {
  const { Svg, Box, Text } = el
  const limit = (name: string, w: CodexWindow | null) => (
    <Box flexDirection="column" gap={0.5}>
      <Box justifyContent="space-between" alignItems="center">
        <Text size="footnote">{name}</Text>
        <Text size="body" weight="semibold" tabular>{w ? `${w.used}%` : 'no reading'}</Text>
      </Box>
      {w && (
        <Box width="100%" height={0.3} backgroundColor="promptBorder">
          <Box width={`${w.used}%`} height={0.3} backgroundColor={tone(w.used)} />
        </Box>
      )}
      {w && w.resets && <Text size="caption" dimColor>{w.resets.replace(/^./, c => c.toUpperCase())}</Text>}
    </Box>
  )
  return (
    <Box key="codex-ring" flexShrink={0}>
      <Svg source={ring(view)} alt={words(view)} width={RING_PX} height={RING_PX} />
      <Box position="absolute" bottom={1} right={0} flexDirection="column" display="none" hover={{ display: 'flex' }}>
        <Box flexDirection="column" gap={1} width={22}>
          <Text size="footnote" weight="semibold">Codex usage</Text>
          {limit('5-hour limit', view.fiveHour)}
          {limit('Weekly limit', view.week)}
        </Box>
      </Box>
    </Box>
  )
}

// cache-clock draws its line only once its clock has run, while no turn runs
// and no survey holds the band; the ring joins the line only while it is there.
// Read while drawing, so the ring moves over the moment the line appears.
async function sharesLine($: EngineInterface, band: { isWorking: boolean; hasSurvey: boolean }): Promise<boolean> {
  if (band.isWorking || band.hasSurvey || !(await read($, besideCache))) return false
  const { value } = await $.state.get(cacheTime)
  return !!value?.lastEnd
}

export const register: Register = on => {
  let timer: { cancel: () => void } | undefined

  on('session.start', async ($, e, next) => {
    const result = await next(e)
    // An earlier version pinned a status line; this one draws the ring.
    $.ui.status(undefined)
    await refresh($).catch(() => undefined)
    await noteCache($).catch(() => undefined)
    timer?.cancel()
    timer = $.clock.every(EVERY_MS, () => {
      void refresh($).catch(() => undefined)
      void noteCache($).catch(() => undefined)
    })
    return result
  })

  // A turn may have run Codex (a skill, a subagent): look again at its end.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    await refresh($).catch(() => undefined)
    await noteCache($).catch(() => undefined)
    return result
  })

  // A press on cache-clock's line opens it out or folds it: follow at once.
  on('ui.press', { plugin: 'cache-clock' }, async ($, e, next) => {
    const result = await next(e)
    await noteCache($).catch(() => undefined)
    return result
  })

  // The ring at the right end of the row above the prompt. It gives way to a
  // survey, and with no reading there is nothing. The terminal draws no
  // pictures, so there it is two figures instead.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const view = await read($, shown)
    if (e.props.hasSurvey || !view) return next(e)
    if (e.surface === 'terminal') {
      const { Box, Text } = $.ui.resolve(e)
      const short = `Codex ${view.fiveHour?.used ?? '-'}% · week ${view.week?.used ?? '-'}%`
      return (
        <Box justifyContent="flex-end" width="100%">
          <Text dimColor>{short}</Text>
        </Box>
      )
    }
    // Beside cache-clock's folded line the ring rides at that line's end
    // (the hook below), so this mod draws no row of its own. Opened out, or
    // with no such line, the ring keeps a row of its own.
    if (await sharesLine($, e.props)) return next(e)
    const el = $.ui.resolve(e)
    const { Box } = el
    return (
      <Box flexDirection="column" alignItems="flex-end" width="100%">
        {dial(el, view)}
      </Box>
    )
  })

  // cache-clock's own row: while it is folded to one line, its line keeps
  // the room it needs, its ▾ at its right end, and the ring goes after it,
  // at the far right of the band. Its tree is carried as it drew it.
  on('ui.render', { component: 'AbovePrompt', plugin: 'cache-clock' }, async ($, e, next) => {
    const theirs = await next(e)
    if (!theirs || e.surface === 'terminal' || !(await sharesLine($, e.props))) return theirs
    const view = await read($, shown)
    if (!view) return theirs
    // Their tree holds the engine's own node, and no Box above that node may
    // be given a size, so the line and the ring simply sit side by side.
    const el = $.ui.resolve(e)
    const { Box } = el
    return (
      <Box flexDirection="row" alignItems="center" gap={1}>
        {theirs}
        {dial(el, view)}
      </Box>
    )
  })

  on('session.end', async ($, e, next) => {
    timer?.cancel()
    timer = undefined
    return next(e)
  })
}
