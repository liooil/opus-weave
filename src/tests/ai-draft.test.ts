import { expect, test } from 'bun:test'
import { DraftPreview, ScoreDraft, lineDiff, requestDraft, requestImprovTurn, selectionInstruction } from '../web/state/ai-draft.ts'
import { ModalOwtEditor } from '../web/editor/modal-editor.ts'
import { createOwtWithAi } from '../domain/ai/owt-ai.ts'
import { improvScore } from '../domain/ai/realtime-improv-score.ts'
import { inspectMidi } from '../domain/midi/midi-import.ts'

const source = 'owt 0.1 score\n# keep me\ntrack "T" channel=1\n| R:4 |\nend'
const candidate = source.replace('R:4', 'R:2 R:2')
const start = source.indexOf('R:4')
const range = { start, end: start + 3 }

function editor(listeners: Record<string, (event: KeyboardEvent) => void> = {}) {
  const field = { value: source, addEventListener(name: string, listener: (event: KeyboardEvent) => void) {
    listeners[name] = listener
  }, setSelectionRange() {} }
  return new ModalOwtEditor(field as unknown as HTMLTextAreaElement, { addEventListener() {} } as unknown as HTMLInputElement, {} as HTMLElement,
    { onChange() {}, onCommand() {}, onRender() {} })
}

test('fake Sketch transport sees selection, review has no side effects, one undo restores exact source', async () => {
  const target = editor()
  target.setEditingMode('raw')
  const draft = await ScoreDraft.generate(target.text, () => createOwtWithAi({ model: 'test', baseUrl: 'https://model.test' },
    { task: 'prompt', currentOwt: source, instruction: selectionInstruction(source, range, true) },
    { fetcher: (async (_, init) => {
      const message = JSON.parse(String(init?.body)).messages.at(-1).content
      expect(message).toContain(JSON.stringify({ start, end: start + 3 }).slice(0, -1))
      expect(message).toContain('R:4')
      return Response.json({ choices: [{ message: { content: candidate } }] })
    }) as typeof fetch }), undefined, range)
  expect(target.text).toBe(source)
  expect(lineDiff(source, draft.text)).toContain('- | R:4 |\n+ | R:2 R:2 |')
  expect(draft.apply(target)).toBe(true)
  expect(target.text).toBe(candidate)
  target.undo()
  expect(target.text).toBe(source)
})

test('reviewing a live duet keeps RAW editing and Ctrl+Z restores the original score', async () => {
  const listeners: Record<string, (event: KeyboardEvent) => void> = {}
  const target = editor(listeners)
  target.setEditingMode('raw')
  const draft = await ScoreDraft.generate(target.text, async () => improvScore(
    [{ start: 0, duration: 0.4, pitch: 60, velocity: 80 }],
    [{ start: 0.5, duration: 0.2, pitch: 48, velocity: 60 }], 0, 120))
  expect(target.text).toBe(source)
  expect(draft.apply(target)).toBe(true)
  expect(target.mode).toBe('raw')
  expect(target.text).toBe(draft.text)
  let prevented = false
  listeners.keydown!({ key: 'z', ctrlKey: true, preventDefault() { prevented = true } } as KeyboardEvent)
  expect(prevented).toBe(true)
  expect(target.text).toBe(source)
})

test('invalid, out-of-range, failed, cancelled, stale and discarded results never overwrite edits', async () => {
  const target = editor()
  const controller = new AbortController()
  for (const task of [
    async () => 'invalid',
    async () => candidate.replace('keep', 'change'),
    async () => { throw Error('offline') },
    async () => { controller.abort(); return candidate },
  ]) {
    await expect(ScoreDraft.generate(source, task, controller.signal, range)).rejects.toThrow()
    expect(target.text).toBe(source)
  }
  const draft = await ScoreDraft.generate(source, async () => candidate)
  expect(target.text).toBe(source)
  target.setText(source + '\n')
  expect(draft.apply(target)).toBe(false)
  expect(target.text).toBe(source + '\n')
})

test('preview uses disposable MIDI player and cannot start after dismissal', async () => {
  const draft = await ScoreDraft.generate(source, async () => candidate)
  const preview = new DraftPreview()
  let plays = 0
  let disposed = 0
  const player = () => ({
    playMidi: async (data: ArrayBuffer) => { expect(inspectMidi(data).durationSeconds).toBe(2); plays++ },
    dispose: () => { disposed++ },
  })
  await preview.start(draft, player(), async () => {})
  const delayed = preview.start(draft, player(), async () => {})
  preview.stop()
  await delayed
  expect(plays).toBe(1)
  expect(disposed).toBe(2)
})

test('media cancellation during sampling cannot upload or mutate the score', async () => {
  const target = editor()
  const controller = new AbortController()
  let sent = false
  const promise = requestDraft(target.text, { model: 'test', baseUrl: 'https://model.test' },
    { task: 'score-media', currentOwt: '', instruction: 'read' },
    { signal: controller.signal, fetcher: (async (_input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => { sent = true; throw Error('unexpected request') }) as typeof fetch },
    undefined, async () => [])
  controller.abort()
  await expect(promise).rejects.toMatchObject({ name: 'AbortError' })
  expect(sent).toBe(false)
  expect(target.text).toBe(source)
})

test('one-shot generation streams invalid model text for inspection without applying or retrying', async () => {
  const target = editor()
  const output: string[] = []
  const promise = requestDraft(target.text, { model: 'test', baseUrl: 'https://model.test', autoRepair: false },
    { task: 'prompt', currentOwt: target.text, instruction: 'edit' },
    { onUpdate: text => output.push(text),
      fetcher: (async (_input: RequestInfo | URL) => Response.json({ choices: [{ message: { content: 'invalid' } }] })) as typeof fetch })
  await expect(promise).rejects.toMatchObject({ name: 'DraftValidationError', text: expect.stringContaining('invalid') })
  expect(output).toEqual(['invalid'])
  expect(target.text).toBe(source)
})

test('failed automatic repair leaves the original source intact', async () => {
  const target = editor()
  let sends = 0
  const promise = requestDraft(target.text, { model: 'test', baseUrl: 'https://model.test', retryCount: 1 },
    { task: 'prompt', currentOwt: target.text, instruction: 'edit' },
    { fetcher: (async (_input: RequestInfo | URL, _init?: RequestInit) => { sends++; return Response.json({ choices: [{ message: { content: 'invalid' } }] }) }) as typeof fetch })
  await expect(promise).rejects.toThrow()
  expect(sends).toBe(2)
  expect(target.text).toBe(source)
})

test('a failed second improv turn retains the completed take and never publishes a partial turn', async () => {
  const target = editor()
  const phrase = { durationMs: 400, events: [
    { tick: 0, data: Uint8Array.of(0x90, 60, 90) },
    { tick: 384, data: Uint8Array.of(0x80, 60, 64) },
  ] }
  const config = { model: 'test', baseUrl: 'https://model.test' }
  let turns = 0
  const fetcher = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    expect(JSON.parse(String(init?.body)).messages.at(-1).content).toContain('Human Call')
    if (++turns === 2) throw Error('offline')
    return Response.json({ choices: [{ message: { content: candidate } }] })
  }) as typeof fetch
  const first = await requestImprovTurn(source, undefined, phrase, config, { fetcher })
  await expect(requestImprovTurn(source, first, phrase, config, { fetcher })).rejects.toThrow('offline')
  expect(target.text).toBe(source)
  expect(first.apply(target)).toBe(true)
  expect(target.text).toContain('Human Call')
  target.undo()
  expect(target.text).toBe(source)
})
