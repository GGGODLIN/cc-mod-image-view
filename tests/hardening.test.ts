import { describe, expect, mock, test } from 'claude-code/testing'

import { pickLocale, stringsFor } from '../hooks/i18n'
import { buttonOffsets, cellWidth, fitBox, fitCells, fitRow, imageNumbers, pngSize } from '../hooks/layout'
import { imageBlock, messageFor, sentMessages } from '../hooks/sent'

const PLUGIN = 'cc-image-view'
const DIR = '/tmp/claude-501/-work/sess-h/images'
const TRANSCRIPT = '/home/me/.claude/projects/-work/sess-h.jsonl'

const BAND = {
  plugin: PLUGIN,
  component: 'AbovePrompt',
  requestId: 'above-prompt',
  viewport: { columns: 20, rows: 10 },
  props: {
    hasSurvey: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 20,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

function pngHead(width: number, height: number): string {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52])
  const view = new DataView(bytes.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return btoa(String.fromCharCode(...bytes))
}

describe('layout hardening', () => {
  test('pngSize handles corrupted base64, empty input, bad IHDR and whitespace without throwing', () => {
    expect(pngSize('')).toBeNull()
    expect(pngSize('!!!not-base64!!!')).toBeNull()
    expect(pngSize('abcde')).toBeNull()
    expect(pngSize(btoa('short'))).toBeNull()
    const badChunk = new Uint8Array(33)
    badChunk.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x58, 0x58, 0x58, 0x58])
    const badView = new DataView(badChunk.buffer)
    badView.setUint32(16, 100)
    badView.setUint32(20, 100)
    expect(pngSize(btoa(String.fromCharCode(...badChunk)))).toBeNull()
    expect(pngSize(pngHead(0, 100))).toBeNull()
    const valid = pngHead(320, 240)
    expect(pngSize(` \n${valid.slice(0, 16)}\n${valid.slice(16)}`)).toEqual({ width: 320, height: 240 })
  })

  test('imageNumbers rejects zero and unsafe overflow numbers', () => {
    expect(imageNumbers(`[Image #0] [Image #${'9'.repeat(400)}] [Image #4]`)).toEqual([4])
  })

  test('fitCells and fitBox never return NaN, Infinity or non-positive sizes', () => {
    for (const bad of [
      { width: 0, height: 0 },
      { width: -10, height: 20 },
      { width: Number.NaN, height: 100 },
      { width: Number.POSITIVE_INFINITY, height: 100 },
    ]) {
      const c = fitCells(bad, 0)
      expect(Number.isInteger(c.columns) && c.columns >= 1).toBe(true)
      expect(Number.isInteger(c.rows) && c.rows >= 1).toBe(true)
      const b = fitBox(bad, Number.NaN, -3)
      expect(Number.isInteger(b.columns) && b.columns >= 1).toBe(true)
      expect(Number.isInteger(b.rows) && b.rows >= 1).toBe(true)
    }
    expect(fitBox({ width: 800, height: 400 }, 0, 0)).toEqual({ columns: 1, rows: 1 })
  })

  test('fitRow fits narrow terminals without overflowing bodyColumns', () => {
    expect(fitRow([], 10, 20)).toEqual([])
    const ultraWide = fitRow([{ width: 4000, height: 100 }], 10, 20)
    expect(ultraWide).toHaveLength(1)
    expect((ultraWide[0]?.columns ?? 99) + 2).toBeLessThanOrEqual(20)
    expect(ultraWide[0]?.columns).toBeGreaterThanOrEqual(1)
    expect(ultraWide[0]?.rows).toBeGreaterThanOrEqual(1)

    const crowded = fitRow([{ width: 800, height: 400 }, { width: 800, height: 400 }, { width: 800, height: 400 }], 4, 15)
    expect(crowded).toHaveLength(3)
    for (const box of crowded) {
      expect(box.columns).toBeGreaterThanOrEqual(1)
      expect(box.rows).toBeGreaterThanOrEqual(1)
    }
    const total = crowded.reduce((sum, c) => sum + c.columns + 2, 0) + 2
    expect(total).toBeLessThanOrEqual(15)
  })

  test('cellWidth handles astral CJK, emoji, combining marks and zero-width chars', () => {
    expect(cellWidth('𠀀')).toBe(2)
    expect(cellWidth('🚀')).toBe(2)
    expect(cellWidth('e\u0301')).toBe(1)
    expect(cellWidth('\u200b\u0007abc')).toBe(3)
    expect(cellWidth('\u303f')).toBe(1)
    expect(buttonOffsets(['圖 #1', '𠀀'])).toEqual([0, 10])
  })
})

describe('sent transcript and i18n hardening', () => {
  test('sentMessages and imageBlock survive null JSON, primitives, out-of-bounds and bad pasteIds', () => {
    const messy = [
      'null',
      '42',
      '[]',
      '"hello"',
      JSON.stringify({ type: 'user', uuid: '', message: { content: 'empty-uuid' } }),
      JSON.stringify({ type: 'user', uuid: 'u-bad-id', message: { content: [{ type: 'text', text: '[Image #0]' }, { type: 'image', source: { media_type: 'image/png', data: 'AAAA' } }] }, imagePasteIds: [0] }),
      JSON.stringify({ type: 'user', uuid: 'u-neg-id', message: { content: [{ type: 'text', text: '[Image #-1]' }, { type: 'image', source: { media_type: 'image/png', data: 'AAAA' } }] }, imagePasteIds: [-1] }),
      JSON.stringify({ type: 'user', uuid: 'u-ok', message: { content: [{ type: 'text', text: '[Image #2]' }, { type: 'image', source: { media_type: 'image/png', data: 'AAAA' } }] }, imagePasteIds: [2] }),
    ].join('\n')
    const parsed = sentMessages(messy)
    expect(parsed.map(m => [m.uuid, m.ids])).toEqual([
      ['u-bad-id', []],
      ['u-neg-id', []],
      ['u-ok', [2]],
    ])
    expect(messageFor(parsed, '   ')).toBeUndefined()

    const validLine = JSON.stringify({
      type: 'user',
      uuid: 'u-ok',
      message: { content: [{ type: 'image', source: { media_type: 'image/png', data: 'AAAA' } }] },
    })
    expect(imageBlock('null', 0)).toBeNull()
    expect(imageBlock(validLine, -1)).toBeNull()
    expect(imageBlock(validLine, 0.5)).toBeNull()
    expect(imageBlock(validLine, Number.NaN)).toBeNull()
    expect(imageBlock(validLine, 5)).toBeNull()
    const blankData = JSON.stringify({
      type: 'user',
      uuid: 'u-blank',
      message: { content: [{ type: 'image', source: { media_type: 'image/png', data: '   \n ' } }] },
    })
    expect(imageBlock(blankData, 0)).toBeNull()
  })

  test('i18n falls back safely on unknown locale and non-locale zh prefix', () => {
    expect(stringsFor('fr' as never).noPreview).toBe('no preview')
    expect(pickLocale({ option: 'auto', claudeLanguage: undefined, envLang: 'zhukov' })).toBe('en')
    expect(pickLocale({ option: 'auto', claudeLanguage: undefined, envLang: '  zh_TW.UTF-8 ' })).toBe('zh-TW')
  })
})

describe('register surface isolation, corrupted files and session reset', () => {
  test('corrupted base64 PNG falls back to no preview and huge unreadable PNG still renders fallback size', async ($, on) => {
    const clock = mock.clock(on)
    let draft = '[Image #1] [Image #2]'
    const entry = { size: 0, mtimeMs: 0, isLink: false }
    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
    on('env.get', (_$, e) => ({ value: e.name === 'CLAUDE_CODE_TMPDIR' ? '/tmp/claude-501' : undefined }))
    on('session.id', () => ({ value: 'sess-h' }))
    on('fs.list', (_$, e) => ({
      value:
        e.path === DIR
          ? [
              { name: '1.png', kind: 'file', ...entry },
              { name: '2.png', kind: 'file', ...entry },
            ]
          : [{ name: '-work', kind: 'dir', ...entry }],
    }))
    on('fs.exists', (_$, e) => ({ value: e.path === DIR || e.path === `${DIR}/1.png` || e.path === `${DIR}/2.png` }))
    on('fs.read', (_$, e) => {
      if (e.path.endsWith('/1.png')) return { value: { base64: '!!!corrupted-base64!!!' } }
      return { deny: 'file exceeds 4 MiB' }
    })
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine band'] }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await clock.advance(200)

    const terminal = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await terminal.find({ type: 'Text', text: 'no preview' })).toBeDefined()
    const imgs = await terminal.findAll({ type: 'Image' })
    expect(imgs).toHaveLength(1)
    expect(imgs[0]?.props.alt).toBe('[Image #2]')
    await terminal.unmount()

    for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
      const other = await $.ui.mount({ ...BAND, surface })
      expect(await other.find({ type: 'Image' })).toBeUndefined()
      expect(await other.find({ type: 'Text', text: 'no preview' })).toBeUndefined()
      await other.unmount()
    }

    draft = ''
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    const reset = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await reset.find({ type: 'Image' })).toBeUndefined()
    await reset.unmount()
  })

  test('transcript fallback rejects corrupted base64, prototype media types and unsafe session ids', async ($, on) => {
    const ran: string[][] = []
    let currentSession = '../escape'
    const badRow = JSON.stringify({
      type: 'user',
      uuid: 'u-proto',
      message: {
        content: [
          { type: 'text', text: '[Image #4]' },
          { type: 'image', source: { type: 'base64', media_type: 'toString', data: '!!!bad!!!' } },
        ],
      },
      imagePasteIds: [4],
    })
    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
    on('session.id', () => ({ value: currentSession }))
    on('session.root', () => ({ value: '/work' }))
    on('session.cwd', () => ({ value: '/work' }))
    on('env.get', (_$, e) => ({ value: { CLAUDE_CODE_TMPDIR: '/tmp/claude-501', HOME: '/home/me' }[e.name] }))
    on('fs.list', () => ({ value: [] }))
    on('fs.exists', (_$, e) => ({ value: e.path === TRANSCRIPT }))
    on('fs.stat', () => ({ value: { kind: 'file', size: badRow.length, mtimeMs: 0, isLink: false } }))
    on('process.run', (_$, e) => {
      ran.push([...e.argv])
      return { value: { exitCode: 0, stdout: badRow, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine row'] }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    const escaped = await $.ui.mount({
      plugin: PLUGIN,
      component: 'UserMessage',
      surface: 'terminal',
      props: { text: '[Image #4]', origin: { kind: 'composer' }, isExpanded: false },
    })
    expect(await escaped.find({ type: 'Button' })).toBeUndefined()
    expect(ran).toEqual([])
    await escaped.unmount()

    currentSession = 'sess-h'
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    const corrupt = await $.ui.mount({
      plugin: PLUGIN,
      component: 'UserMessage',
      surface: 'terminal',
      props: { text: '[Image #4]', origin: { kind: 'composer' }, isExpanded: false },
    })
    expect(await corrupt.find({ type: 'Button' })).toBeUndefined()
    expect(ran.some(argv => argv.some(arg => arg.includes('base64 -d')))).toBe(false)
    expect(ran.some(argv => argv.some(arg => arg.includes('function toString')))).toBe(false)
    await corrupt.unmount()
  })

  test('Pane leaves non-terminal surfaces alone and clamps tiny bodyRows safely', async ($, on) => {
    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
    on('env.get', () => ({ value: undefined }))
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine pane'] }))
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })

    const desktopPane = await $.ui.mount({
      plugin: PLUGIN,
      component: 'Pane',
      requestId: PLUGIN,
      surface: 'desktop',
      props: { bodyColumns: 40, scroll: { offset: 0, bodyRows: 10 }, view: {} },
    })
    expect(await desktopPane.find({ type: 'Text', text: 'engine pane' })).toBeDefined()
    await desktopPane.unmount()

    const emptyTerminalPane = await $.ui.mount({
      plugin: PLUGIN,
      component: 'Pane',
      requestId: PLUGIN,
      surface: 'terminal',
      props: { bodyColumns: 1, scroll: { offset: 0, bodyRows: 0 }, view: {} },
    })
    expect(await emptyTerminalPane.find({ type: 'Text', text: 'No image selected' })).toBeDefined()
    await emptyTerminalPane.unmount()
  })

  test('in-flight poll from prior session cannot write stale thumbnails after session.start', async ($, on) => {
    const clock = mock.clock(on)
    let draft = '[Image #1]'
    let reads = 0
    let releaseSlowRead: () => void = () => undefined
    const entry = { size: 100, mtimeMs: 0, isLink: false }
    on('session.start', () => ({ cwd: '/work' }))
    on('session.id', () => ({ value: 'sess-h' }))
    on('env.get', (_$, e) => ({ value: e.name === 'CLAUDE_CODE_TMPDIR' ? '/tmp/claude-501' : undefined }))
    on('prompt.read', () => {
      reads += 1
      return { value: { text: draft, cursor: draft.length } }
    })
    on('fs.list', (_$, e) => ({
      value: e.path === DIR ? [{ name: '1.png', kind: 'file', ...entry }] : [{ name: '-work', kind: 'dir', ...entry }],
    }))
    on('fs.exists', (_$, e) => ({ value: e.path === DIR || e.path === `${DIR}/1.png` }))
    on('fs.read', async (_$, e) => {
      if (e.path === `${DIR}/1.png`) {
        await new Promise<void>(resolve => {
          releaseSlowRead = resolve
        })
        return { value: { base64: pngHead(400, 400) } }
      }
      return { deny: 'ENOENT' }
    })
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine band'] }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await clock.advance(200)

    draft = ''
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    releaseSlowRead()
    await clock.settle()

    const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await band.find({ type: 'Image' })).toBeUndefined()
    await band.unmount()

    const beforeTick = reads
    await clock.advance(200)
    expect(reads - beforeTick).toBe(1)
  })

  test('stale UserMessage zoom button from prior session cannot open pane or pollute zoomed after session.start', async ($, on) => {
    mock.clock(on)
    const entry = { size: 100, mtimeMs: 0, isLink: false }
    let sessionId = 'sess-z1'
    let openedCount = 0
    let holdSecondStart = false
    let releaseSecondStart: (() => void) | null = null
    let markSecondStartPaused: (() => void) | null = null
    const secondStartPaused = new Promise<void>(resolve => {
      markSecondStartPaused = resolve
    })
    const row1 = JSON.stringify({
      type: 'user',
      uuid: 'u-z1',
      message: {
        content: [
          { type: 'text', text: '[Image #1]' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: '' } },
        ],
      },
      imagePasteIds: [1],
    })
    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
    on('session.id', () => ({ value: sessionId }))
    on('session.root', () => ({ value: '/work' }))
    on('session.cwd', () => ({ value: '/work' }))
    on('env.get', async (_$, e) => {
      if (holdSecondStart && e.name === 'LC_ALL') {
        holdSecondStart = false
        markSecondStartPaused?.()
        await new Promise<void>(resolve => {
          releaseSecondStart = resolve
        })
      }
      return { value: { CLAUDE_CODE_TMPDIR: '/tmp/claude-501', HOME: '/home/me' }[e.name] }
    })
    on('fs.list', (_$, e) => ({
      value:
        e.path === '/tmp/claude-501/-work/sess-z1/images'
          ? [{ name: '1.png', kind: 'file', ...entry }]
          : [{ name: '-work', kind: 'dir', ...entry }],
    }))
    on('fs.exists', (_$, e) => ({
      value:
        e.path === '/tmp/claude-501/-work/sess-z1/images' ||
        e.path === '/tmp/claude-501/-work/sess-z1/images/1.png' ||
        e.path === '/home/me/.claude/projects/-work/sess-z1.jsonl',
    }))
    on('fs.stat', () => ({ value: { kind: 'file', size: row1.length, mtimeMs: 0, isLink: false } }))
    on('fs.read', () => ({ value: { base64: pngHead(400, 300) } }))
    on('process.run', () => ({ value: { exitCode: 0, stdout: row1, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    on('ui.open', () => {
      openedCount += 1
      return { value: { isPlaced: true } }
    })
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine row'] }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    const oldMsg = await $.ui.mount({
      plugin: PLUGIN,
      component: 'UserMessage',
      surface: 'terminal',
      props: { text: '[Image #1]', origin: { kind: 'composer' }, isExpanded: false },
    })
    expect(await oldMsg.find({ type: 'Button', key: 'cc-image-view:open:1' })).toBeDefined()

    sessionId = 'sess-z2'
    holdSecondStart = true
    const secondStart = $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await secondStartPaused
    expect(releaseSecondStart).not.toBeNull()

    await oldMsg.press({ key: 'cc-image-view:open:1' })
    expect(openedCount).toBe(0)

    releaseSecondStart?.()
    await secondStart

    const pane = await $.ui.mount({
      plugin: PLUGIN,
      component: 'Pane',
      requestId: PLUGIN,
      surface: 'terminal',
      props: { bodyColumns: 80, scroll: { offset: 0, bodyRows: 20 }, view: {} },
    })
    expect(await pane.find({ type: 'Text', text: 'No image selected' })).toBeDefined()
    expect(await pane.find({ type: 'Image' })).toBeUndefined()
    await pane.unmount()
    await oldMsg.unmount()
  })

  test('in-flight root and sizeOf from prior session cannot poison caches after session.start', async ($, on) => {
    const clock = mock.clock(on)
    const entry = { size: 100, mtimeMs: 0, isLink: false }
    let sessionId = 'sess-c1'
    let tmpDir = '/tmp/claude-old'
    let draft = '[Image #1]'
    let holdTmpEnv = true
    let releaseTmpEnv: (() => void) | null = null
    let holdImageRead = false
    let releaseImageRead: (() => void) | null = null
    let corruptImage = false

    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
    on('session.id', () => ({ value: sessionId }))
    on('env.get', async (_$, e) => {
      if (e.name === 'CLAUDE_CODE_TMPDIR') {
        const snapshot = tmpDir
        if (holdTmpEnv) {
          holdTmpEnv = false
          await new Promise<void>(resolve => {
            releaseTmpEnv = resolve
          })
        }
        return { value: snapshot }
      }
      if (e.name === 'HOME') return { value: '/home/me' }
      return { value: undefined }
    })
    on('fs.list', (_$, e) => {
      const currentDir = `${tmpDir}/-work/${sessionId}/images`
      if (e.path === currentDir) {
        return {
          value: [
            { name: '1.png', kind: 'file', ...entry },
            { name: '2.png', kind: 'file', ...entry },
          ],
        }
      }
      if (e.path === tmpDir) return { value: [{ name: '-work', kind: 'dir', ...entry }] }
      return { value: [] }
    })
    on('fs.exists', (_$, e) => {
      const currentDir = `${tmpDir}/-work/${sessionId}/images`
      return {
        value:
          e.path === currentDir ||
          e.path === `${currentDir}/1.png` ||
          e.path === `${currentDir}/2.png`,
      }
    })
    on('fs.read', async (_$, e) => {
      if (holdImageRead && e.path.endsWith('/2.png')) {
        holdImageRead = false
        await new Promise<void>(resolve => {
          releaseImageRead = resolve
        })
        return { value: { base64: pngHead(400, 400) } }
      }
      if (corruptImage && e.path.endsWith('/2.png')) {
        return { value: { base64: '!!!corrupted!!!' } }
      }
      return { value: { base64: pngHead(400, 400) } }
    })
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine band'] }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await clock.advance(200)
    expect(releaseTmpEnv).not.toBeNull()

    sessionId = 'sess-c2'
    tmpDir = '/tmp/claude-new'
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    releaseTmpEnv?.()
    await clock.settle()

    await clock.advance(200)
    const freshBand = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const freshImg = await freshBand.find({ type: 'Image' })
    expect(freshImg?.props.source).toEqual({ file: '/tmp/claude-new/-work/sess-c2/images/1.png', format: 'png' })
    await freshBand.unmount()

    draft = '[Image #2]'
    holdImageRead = true
    await clock.advance(200)
    expect(releaseImageRead).not.toBeNull()

    corruptImage = true
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    releaseImageRead?.()
    await clock.settle()

    await clock.advance(200)
    const corruptBand = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await corruptBand.find({ type: 'Text', text: 'no preview' })).toBeDefined()
    expect(await corruptBand.find({ type: 'Image' })).toBeUndefined()
    await corruptBand.unmount()
  })

  test('in-flight reload from prior session cannot clobber new session loading promise after session.start', async ($, on) => {
    mock.clock(on)
    const entry = { size: 100, mtimeMs: 0, isLink: false }
    let sessionId = 'sess-r1'
    let taggedRuns = 0
    const taggedResolvers: Array<() => void> = []
    let onTaggedEnter: (() => void) | null = null
    const nextTaggedRun = () =>
      new Promise<void>(resolve => {
        onTaggedEnter = resolve
      })

    const rowFor = (sid: string, n: number) =>
      JSON.stringify({
        type: 'user',
        uuid: `u-${sid}`,
        message: {
          content: [
            { type: 'text', text: `[Image #${n}]` },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: '' } },
          ],
        },
        imagePasteIds: [n],
      })

    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
    on('session.id', () => ({ value: sessionId }))
    on('session.root', () => ({ value: '/work' }))
    on('session.cwd', () => ({ value: '/work' }))
    on('env.get', (_$, e) => ({ value: { CLAUDE_CODE_TMPDIR: '/tmp/claude-501', HOME: '/home/me' }[e.name] }))
    on('fs.list', (_$, e) => {
      const currentDir = `/tmp/claude-501/-work/${sessionId}/images`
      if (e.path === currentDir) {
        return {
          value: [
            { name: '1.png', kind: 'file', ...entry },
            { name: '2.png', kind: 'file', ...entry },
          ],
        }
      }
      if (e.path === '/tmp/claude-501') return { value: [{ name: '-work', kind: 'dir', ...entry }] }
      return { value: [] }
    })
    on('fs.exists', (_$, e) => {
      const currentDir = `/tmp/claude-501/-work/${sessionId}/images`
      const currentTranscript = `/home/me/.claude/projects/-work/${sessionId}.jsonl`
      return {
        value:
          e.path === currentDir ||
          e.path === `${currentDir}/1.png` ||
          e.path === `${currentDir}/2.png` ||
          e.path === currentTranscript,
      }
    })
    on('fs.stat', () => ({ value: { kind: 'file', size: 200, mtimeMs: 0, isLink: false } }))
    on('fs.read', () => ({ value: { base64: pngHead(400, 400) } }))
    on('process.run', async (_$, e) => {
      const argv = [...e.argv]
      if (argv[0] === 'sh' && String(argv[2]).includes('grep')) {
        taggedRuns += 1
        const sid = sessionId
        const num = sid === 'sess-r1' ? 1 : 2
        const wait = new Promise<void>(resolve => {
          taggedResolvers.push(resolve)
        })
        const notify = onTaggedEnter
        onTaggedEnter = null
        notify?.()
        await wait
        return { value: { exitCode: 0, stdout: rowFor(sid, num), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      }
      return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine row'] }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    const firstTagged = nextTaggedRun()
    const mount1 = $.ui.mount({
      plugin: PLUGIN,
      component: 'UserMessage',
      requestId: 'req-r1',
      surface: 'terminal',
      props: { text: '[Image #1]', origin: { kind: 'composer' }, isExpanded: false },
    })
    await firstTagged
    expect(taggedRuns).toBe(1)

    sessionId = 'sess-r2'
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    const secondTagged = nextTaggedRun()
    const mount2a = $.ui.mount({
      plugin: PLUGIN,
      component: 'UserMessage',
      requestId: 'req-r2a',
      surface: 'terminal',
      props: { text: '[Image #2]', origin: { kind: 'composer' }, isExpanded: false },
    })
    await secondTagged
    expect(taggedRuns).toBe(2)

    taggedResolvers.shift()?.()
    await new Promise(resolve => setTimeout(resolve, 25))

    const mount2b = $.ui.mount({
      plugin: PLUGIN,
      component: 'UserMessage',
      requestId: 'req-r2b',
      surface: 'terminal',
      props: { text: '[Image #2]', origin: { kind: 'composer' }, isExpanded: false },
    })
    await new Promise(resolve => setTimeout(resolve, 25))
    expect(taggedRuns).toBe(2)

    taggedResolvers.shift()?.()
    const [m1, m2a, m2b] = await Promise.all([mount1, mount2a, mount2b])
    expect(await m1.find({ type: 'Button' })).toBeUndefined()
    expect(await m2a.find({ type: 'Button', key: 'cc-image-view:open:2' })).toBeDefined()
    expect(await m2b.find({ type: 'Button', key: 'cc-image-view:open:2' })).toBeDefined()
    await m1.unmount()
    await m2a.unmount()
    await m2b.unmount()
  })

  test('in-flight sentImage from prior session cannot poison resolved cache after session.start', async ($, on) => {
    mock.clock(on)
    const entry = { size: 100, mtimeMs: 0, isLink: false }
    let sessionId = 'sess-s1'
    let hasCachedPng = false
    let releaseFullRow: (() => void) | null = null
    let markFullRowPaused: (() => void) | null = null
    const fullRowPaused = new Promise<void>(resolve => {
      markFullRowPaused = resolve
    })
    const sharedRow = JSON.stringify({
      type: 'user',
      uuid: 'u-shared',
      message: {
        content: [
          { type: 'text', text: '[Image #1]' },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: '' } },
        ],
      },
      imagePasteIds: [1],
    })

    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
    on('session.id', () => ({ value: sessionId }))
    on('session.root', () => ({ value: '/work' }))
    on('session.cwd', () => ({ value: '/work' }))
    on('env.get', (_$, e) => ({ value: { CLAUDE_CODE_TMPDIR: '/tmp/claude-501', HOME: '/home/me' }[e.name] }))
    on('fs.list', (_$, e) => {
      const currentDir = `/tmp/claude-501/-work/${sessionId}/images`
      if (e.path === currentDir) {
        return { value: hasCachedPng ? [{ name: '1.png', kind: 'file', ...entry }] : [] }
      }
      if (e.path === '/tmp/claude-501') return { value: [{ name: '-work', kind: 'dir', ...entry }] }
      return { value: [] }
    })
    on('fs.exists', (_$, e) => {
      const currentDir = `/tmp/claude-501/-work/${sessionId}/images`
      const currentTranscript = `/home/me/.claude/projects/-work/${sessionId}.jsonl`
      return {
        value:
          e.path === currentDir ||
          (hasCachedPng && e.path === `${currentDir}/1.png`) ||
          e.path === currentTranscript,
      }
    })
    on('fs.stat', () => ({ value: { kind: 'file', size: sharedRow.length, mtimeMs: 0, isLink: false } }))
    on('fs.read', () => ({ value: { base64: pngHead(400, 400) } }))
    on('process.run', async (_$, e) => {
      const argv = [...e.argv]
      if (argv[0] === 'grep') {
        const wait = new Promise<void>(resolve => {
          releaseFullRow = resolve
        })
        markFullRowPaused?.()
        await wait
        return { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      }
      if (argv[0] === 'sh' && String(argv[2]).includes('grep')) {
        return { value: { exitCode: 0, stdout: sharedRow, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      }
      return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine row'] }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    const mount1 = $.ui.mount({
      plugin: PLUGIN,
      component: 'UserMessage',
      requestId: 'req-s1',
      surface: 'terminal',
      props: { text: '[Image #1]', origin: { kind: 'composer' }, isExpanded: false },
    })
    await fullRowPaused

    sessionId = 'sess-s2'
    hasCachedPng = true
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    releaseFullRow?.()
    const m1 = await mount1
    await m1.unmount()

    const m2 = await $.ui.mount({
      plugin: PLUGIN,
      component: 'UserMessage',
      requestId: 'req-s2',
      surface: 'terminal',
      props: { text: '[Image #1]', origin: { kind: 'composer' }, isExpanded: false },
    })
    expect(await m2.find({ type: 'Button', key: 'cc-image-view:open:1' })).toBeDefined()
    await m2.unmount()
  })

  test('in-flight asPng converter aborts on session.start without spawning fallback tools or poisoning unconvertible', async ($, on) => {
    const clock = mock.clock(on)
    const entry = { size: 100, mtimeMs: 0, isLink: false }
    const jpgDir = '/tmp/claude-501/-work/sess-jpg/images'
    const outPng = '/tmp/claude-501/cc-image-view/sess-jpg/1.png'
    const partPng = `${outPng}.part.png`
    let phase = 1
    let releaseFirstSips: (() => void) | null = null
    let markSipsEntered: (() => void) | null = null
    const sipsEntered = new Promise<void>(resolve => {
      markSipsEntered = resolve
    })
    const converterCalls: string[] = []
    let partCreated = false
    let published = false

    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: '[Image #1]', cursor: 10 } }))
    on('session.id', () => ({ value: 'sess-jpg' }))
    on('env.get', (_$, e) => ({ value: e.name === 'CLAUDE_CODE_TMPDIR' ? '/tmp/claude-501' : undefined }))
    on('fs.list', (_$, e) => ({
      value: e.path === jpgDir ? [{ name: '1.jpg', kind: 'file', ...entry }] : [{ name: '-work', kind: 'dir', ...entry }],
    }))
    on('fs.exists', (_$, e) => ({
      value: e.path === jpgDir || (partCreated && e.path === partPng) || (published && e.path === outPng),
    }))
    on('fs.read', () => ({ value: { base64: pngHead(400, 400) } }))
    on('process.run', async (_$, e) => {
      const cmd = e.argv[0]
      if (cmd === 'sips' || cmd === 'ffmpeg' || cmd === 'magick' || cmd === 'convert') {
        converterCalls.push(cmd)
        if (phase === 1 && cmd === 'sips') {
          markSipsEntered?.()
          await new Promise<void>(resolve => {
            releaseFirstSips = resolve
          })
          return { value: { exitCode: 1, stdout: '', stderr: 'failed', isStdoutTruncated: false, isStderrTruncated: false } }
        }
        if (phase === 2 && cmd === 'sips') {
          partCreated = true
          return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
        }
        return { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      }
      if (cmd === 'mv') {
        published = true
        return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
      }
      return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine band'] }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await clock.advance(200)
    await sipsEntered
    expect(converterCalls).toEqual(['sips'])

    phase = 2
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    releaseFirstSips?.()
    await clock.settle()
    expect(converterCalls).toEqual(['sips'])

    await clock.advance(200)
    expect(converterCalls).toEqual(['sips', 'sips'])
    const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await band.find({ type: 'Image' })).toBeDefined()
    await band.unmount()
  })

  test('AbovePrompt awaiting next(e) across session.start drops stale thumbnails and blank LC_ALL falls back to LANG', async ($, on) => {
    const clock = mock.clock(on)
    const entry = { size: 100, mtimeMs: 0, isLink: false }
    let draft = '[Image #1]'
    let holdRender = false
    let releaseRender: (() => void) | null = null
    let markRenderPaused: (() => void) | null = null
    const renderPaused = new Promise<void>(resolve => {
      markRenderPaused = resolve
    })
    let corrupt = false

    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
    on('session.id', () => ({ value: 'sess-h' }))
    on('env.get', (_$, e) => {
      if (e.name === 'CLAUDE_CODE_TMPDIR') return { value: '/tmp/claude-501' }
      if (e.name === 'LC_ALL') return { value: '   ' }
      if (e.name === 'LANG') return { value: 'zh_TW.UTF-8' }
      return { value: undefined }
    })
    on('fs.list', (_$, e) => ({
      value: e.path === DIR ? [{ name: '1.png', kind: 'file', ...entry }] : [{ name: '-work', kind: 'dir', ...entry }],
    }))
    on('fs.exists', (_$, e) => ({ value: e.path === DIR || e.path === `${DIR}/1.png` }))
    on('fs.read', () => ({ value: { base64: corrupt ? '!!!bad!!!' : pngHead(400, 400) } }))
    on('ui.render', async () => {
      if (holdRender) {
        holdRender = false
        markRenderPaused?.()
        await new Promise<void>(resolve => {
          releaseRender = resolve
        })
      }
      return { type: 'Text', props: {}, children: ['engine band'] }
    })

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await clock.advance(200)

    holdRender = true
    const inFlightMount = $.ui.mount({ ...BAND, surface: 'terminal' })
    await renderPaused

    draft = ''
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    releaseRender?.()
    const staleBand = await inFlightMount
    expect(await staleBand.find({ type: 'Image' })).toBeUndefined()
    await staleBand.unmount()

    draft = '[Image #1]'
    corrupt = true
    await clock.advance(200)
    const zhBand = await $.ui.mount({ ...BAND, surface: 'terminal' })
    expect(await zhBand.find({ type: 'Text', text: '無法預覽' })).toBeDefined()
    await zhBand.unmount()
  })

  test('in-flight imagesDir and transcriptPath fs.exists cannot poison found or transcript caches after session.start', async ($, on) => {
    const clock = mock.clock(on)
    const entry = { size: 100, mtimeMs: 0, isLink: false }
    let activeProject = '-old'
    let holdOldDirExists = true
    let releaseOldDirExists: (() => void) | null = null
    let holdOldTranscriptExists = false
    let releaseOldTranscriptExists: (() => void) | null = null
    let markTranscriptPaused: (() => void) | null = null
    const transcriptPaused = new Promise<void>(resolve => {
      markTranscriptPaused = resolve
    })
    const rowFor = (n: number) =>
      JSON.stringify({
        type: 'user',
        uuid: `u-tr-${n}`,
        message: {
          content: [
            { type: 'text', text: `[Image #${n}]` },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: '' } },
          ],
        },
        imagePasteIds: [n],
      })

    on('session.start', () => ({ cwd: '/work' }))
    on('prompt.read', () => ({ value: { text: '[Image #1]', cursor: 10 } }))
    on('session.id', () => ({ value: 'sess-same' }))
    on('session.root', () => ({ value: '/work' }))
    on('session.cwd', () => ({ value: '/work' }))
    on('env.get', (_$, e) => ({ value: { CLAUDE_CODE_TMPDIR: '/tmp/claude-501', HOME: '/home/me' }[e.name] }))
    on('fs.list', (_$, e) => {
      if (e.path === '/tmp/claude-501') {
        return {
          value: [
            { name: '-old', kind: 'dir', ...entry },
            { name: '-new', kind: 'dir', ...entry },
          ],
        }
      }
      if (e.path === `/tmp/claude-501/${activeProject}/sess-same/images`) {
        return { value: [{ name: '1.png', kind: 'file', ...entry }] }
      }
      if (e.path === '/home/me/.claude/projects') {
        return {
          value: [
            { name: '-old', kind: 'dir', ...entry },
            { name: '-new', kind: 'dir', ...entry },
          ],
        }
      }
      return { value: [] }
    })
    on('fs.exists', async (_$, e) => {
      if (holdOldDirExists && e.path === '/tmp/claude-501/-old/sess-same/images') {
        holdOldDirExists = false
        await new Promise<void>(resolve => {
          releaseOldDirExists = resolve
        })
        return { value: true }
      }
      if (holdOldTranscriptExists && e.path === '/home/me/.claude/projects/-old/sess-same.jsonl') {
        holdOldTranscriptExists = false
        markTranscriptPaused?.()
        await new Promise<void>(resolve => {
          releaseOldTranscriptExists = resolve
        })
        return { value: true }
      }
      return {
        value:
          e.path === `/tmp/claude-501/${activeProject}/sess-same/images` ||
          e.path === `/tmp/claude-501/${activeProject}/sess-same/images/1.png` ||
          e.path === `/home/me/.claude/projects/${activeProject}/sess-same.jsonl`,
      }
    })
    on('fs.stat', () => ({ value: { kind: 'file', size: 200, mtimeMs: 0, isLink: false } }))
    on('fs.read', () => ({ value: { base64: pngHead(400, 400) } }))
    on('process.run', (_$, e) => {
      const pathArg = String(e.argv.at(-1) ?? '')
      const num = pathArg.includes('/-new/') ? 1 : 9
      return { value: { exitCode: 0, stdout: rowFor(num), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    })
    on('ui.render', () => ({ type: 'Text', props: {}, children: ['engine'] }))

    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    await clock.advance(200)
    expect(releaseOldDirExists).not.toBeNull()

    activeProject = '-new'
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    releaseOldDirExists?.()
    await clock.settle()

    await clock.advance(200)
    const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const img = await band.find({ type: 'Image' })
    expect(img?.props.source).toEqual({ file: '/tmp/claude-501/-new/sess-same/images/1.png', format: 'png' })
    await band.unmount()

    activeProject = '-old'
    holdOldTranscriptExists = true
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    const oldMsg = $.ui.mount({
      plugin: PLUGIN,
      component: 'UserMessage',
      requestId: 'req-tr-old',
      surface: 'terminal',
      props: { text: '[Image #1]', origin: { kind: 'composer' }, isExpanded: false },
    })
    await transcriptPaused

    activeProject = '-new'
    await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
    releaseOldTranscriptExists?.()
    const mOld = await oldMsg
    await mOld.unmount()

    const mNew = await $.ui.mount({
      plugin: PLUGIN,
      component: 'UserMessage',
      requestId: 'req-tr-new',
      surface: 'terminal',
      props: { text: '[Image #1]', origin: { kind: 'composer' }, isExpanded: false },
    })
    expect(await mNew.find({ type: 'Button', key: 'cc-image-view:open:1' })).toBeDefined()
    await mNew.unmount()
  })
})
