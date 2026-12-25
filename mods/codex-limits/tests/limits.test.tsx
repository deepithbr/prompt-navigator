import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

// A pretend ~/.codex: one day's folder with two sessions, the newer one
// holding two readings, of which the later counts.
const NOW_S = 1_794_800_000
const reading = (used5h: number, usedWeek: number) =>
  JSON.stringify({
    type: 'event_msg',
    payload: {
      type: 'token_count',
      rate_limits: {
        limit_id: 'codex',
        primary: { used_percent: used5h, window_minutes: 300, resets_at: NOW_S + 2 * 3600 + 5 * 60 },
        secondary: { used_percent: usedWeek, window_minutes: 10080, resets_at: NOW_S + 3 * 86400 + 20 * 3600 },
      },
    },
  })

const ROOT = 'C:/Users/me/.codex/sessions'
const FILES: Record<string, string> = {
  [`${ROOT}/2026/11/16/rollout-a.jsonl`]: [reading(10, 5), '{"type":"other"}'].join('\n') + '\n',
  [`${ROOT}/2026/11/16/rollout-b.jsonl`]: [reading(30, 20), reading(36, 26), '{"type":"msg","text":"half writ'].join('\n'),
}

type Range = { offset?: number; length?: number }
function codexFolder(on: On, big?: { size: number; tail: (range: Range) => string }) {
  // The engine hands Windows paths over with backslashes.
  const norm = (p: string) => p.split('\\').join('/')
  on('fs.list', (_, e) => {
    const path = norm(e.path)
    const dirs: Record<string, string[]> = { [ROOT]: ['2026'], [`${ROOT}/2026`]: ['11'], [`${ROOT}/2026/11`]: ['16'] }
    if (dirs[path]) return { value: dirs[path]!.map(name => ({ name, kind: 'dir' as const, size: 0, mtimeMs: 0, isLink: false })) }
    if (path === `${ROOT}/2026/11/16`)
      return {
        value: [
          { name: 'rollout-a.jsonl', kind: 'file' as const, size: 100, mtimeMs: 1, isLink: false },
          { name: 'rollout-b.jsonl', kind: 'file' as const, size: big?.size ?? 200, mtimeMs: 2, isLink: false },
        ],
      }
    return { value: [] }
  })
  on('fs.read', (_, e) => ({
    value: big && e.path.endsWith('rollout-b.jsonl') ? big.tail(e) : (FILES[norm(e.path)] ?? ''),
  }))
}

const BAND = {
  plugin: 'codex-limits',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

const WORDS = 'Codex usage\n5-hour: 36% used, resets in 2h 05m\nWeekly: 26% used, resets in 3d 20h'

test('the desktop app gets a ring at the right, with the limits on hover', async ($, on) => {
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  mock.clock(on, { now: NOW_S * 1000 })
  codexFolder(on)
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const svg = await ui.find({ type: 'Svg' })
  expect(svg?.props.alt).toBe(WORDS)
  // Both rings drawn, in the green that means there is room.
  expect(String(svg?.props.source).split('#5DCAA5').length - 1).toBe(2)

  // No app tooltip: it drops line breaks and mangles block characters.
  expect(String(svg?.props.source)).not.toContain('<title>')
  // The app floats a card out of the band only when it is hidden, absolute and
  // shown by a hover with no scope, inside a Box with a key.
  const boxes = await ui.findAll({ type: 'Box' })
  const card = boxes.find(b => b.props.display === 'none')
  expect(card?.props.position).toBe('absolute')
  expect(boxes.some(b => b.props.key === 'codex-ring' || b.key === 'codex-ring')).toBe(true)
  expect(JSON.stringify(boxes)).not.toContain('scope')
  // It is text, which the app never scales down; the ring is the only picture.
  expect((await ui.findAll({ type: 'Svg' })).length).toBe(1)
  const texts = await ui.findAll({ type: 'Text' })
  expect(texts.map(t => t.text)).toEqual([
    'Codex usage', '5-hour limit', '36%', 'Resets in 2h 05m', 'Weekly limit', '26%', 'Resets in 3d 20h',
  ])
  expect(texts.filter(t => t.props.size === 'body').map(t => t.text)).toEqual(['36%', '26%'])
  expect((await ui.findAll({ type: 'Box' })).map(b => b.props.width)).toEqual(expect.arrayContaining(['36%', '26%']))
  await ui.unmount()
})

test('a session file past the 4 MiB one read may hold still gives its reading', async ($, on) => {
  const SIZE = 12 * 1024 * 1024
  let asked: Range = {}
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  mock.clock(on, { now: NOW_S * 1000 })
  codexFolder(on, {
    size: SIZE,
    tail: ({ offset, length }) => {
      asked = { offset, length }
      // The tail starts partway through a line.
      return 'cut line"}\n' + reading(43, 67) + '\n'
    },
  })
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Svg' }))?.props.alt).toContain('5-hour: 43% used')
  expect(asked).toEqual({ offset: SIZE - 1024 * 1024, length: 1024 * 1024 })
  await ui.unmount()
})

test('the terminal, which draws no pictures, gets the two figures', async ($, on) => {
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  mock.clock(on, { now: NOW_S * 1000 })
  codexFolder(on)
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('Codex 36% · week 26%')
  await ui.unmount()
})

test('it looks again every minute: a window that has passed shows as reset', async ($, on) => {
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  const clock = mock.clock(on, { now: NOW_S * 1000 })
  codexFolder(on)
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(3 * 3600 * 1000)

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await ui.find({ type: 'Svg' }))?.props.alt).toBe(
    'Codex usage\n5-hour: 0% used, just reset\nWeekly: 26% used, resets in 3d 17h',
  )
  await ui.unmount()
})

test('no Codex on this PC: nothing is drawn', async ($, on) => {
  mock.env(on, { USERPROFILE: 'C:/Users/nobody' })
  mock.clock(on, { now: NOW_S * 1000 })
  on('fs.list', () => ({ value: [] }))
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  // Stands for the app's own row, which the mod leaves alone here.
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>app</Text>
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Svg' })).toBeUndefined()
  expect((await ui.find({ type: 'Text' }))?.text).toBe('app')
  await ui.unmount()
})

// cache-clock turned on in settings, and its switches as given; a turn has
// already ended this session.
// `lastEnd` is when cache-clock saw a reply end; null, it has seen none.
function cacheClock(on: On, switches: Record<string, boolean>, lastEnd: number | null = NOW_S * 1000) {
  FILES['C:/Users/me/.claude/settings.json'] = JSON.stringify({ enabledPlugins: { 'cache-clock@benai-mods-win': true } })
  FILES['C:/Users/me/.claude/mods/switches.json'] = JSON.stringify(switches)
  on('state.get', (_, e, next) => (e.plugin === 'cache-clock' && e.key === 'clock' ? { value: { value: lastEnd === null ? undefined : { lastEnd }, version: 1 } } : next(e)))
}

// Stands for cache-clock beneath this mod: its folded line, ▾ at the end;
// and for the engine, which draws nothing for a row a mod passes on.
function cacheLine(on: On) {
  on('ui.render', ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    if (e.plugin === 'cache-clock') return <Text>Cache warm 40:57 · 758k tokens ▾</Text>
    return <Box />
  })
}

// (The kit draws rows as the mod under test's own, so the ring riding on
// cache-clock's row is checked on screen; here, this mod's side of it.)
test('cache-clock folded to one line: this mod draws no row of its own', async ($, on) => {
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  mock.clock(on, { now: NOW_S * 1000 })
  codexFolder(on)
  cacheClock(on, {})
  cacheLine(on)
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const own = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await own.find({ type: 'Svg' })).toBeUndefined()
  await own.unmount()
})

test('an old chat after a restart: no cache line yet, so the ring keeps its own row', async ($, on) => {
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  mock.clock(on, { now: NOW_S * 1000 })
  codexFolder(on)
  // The chat holds 752k tokens, but cache-clock has seen no reply end since.
  cacheClock(on, {}, null)
  on('session.usage', () => ({ value: { context: { tokens: 752_000, window: 1_000_000 } } as never }))
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const own = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await own.find({ type: 'Svg' })).toBeDefined()
  expect((await own.findAll({ type: 'Box' }))[0]?.props.alignItems).toBe('flex-end')
  await own.unmount()
})

test('cache-clock opened out: the ring keeps a row of its own', async ($, on) => {
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  mock.clock(on, { now: NOW_S * 1000 })
  codexFolder(on)
  cacheClock(on, { 'cache-clock:expanded': true })
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  const boxes = await ui.findAll({ type: 'Box' })
  expect(boxes[0]?.props.height).toBeUndefined()
  expect(boxes[0]?.props.alignItems).toBe('flex-end')
  expect(await ui.find({ type: 'Svg' })).toBeDefined()
  await ui.unmount()
})

test('while a turn runs cache-clock hides its line, so the ring keeps its own row', async ($, on) => {
  mock.env(on, { USERPROFILE: 'C:/Users/me' })
  mock.clock(on, { now: NOW_S * 1000 })
  codexFolder(on)
  cacheClock(on, {})
  on('ui.status', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const ui = await $.ui.mount({ ...BAND, surface: 'desktop', props: { ...BAND.props, isWorking: true } })
  expect((await ui.findAll({ type: 'Box' }))[0]?.props.height).toBeUndefined()
  await ui.unmount()
})
