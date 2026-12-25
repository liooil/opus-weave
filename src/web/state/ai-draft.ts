import { createOwtWithAi, type OwtAiConfig, type OwtAiRequest, type OwtAiTransportOptions } from '../../domain/ai/owt-ai.ts'
import type { RecordedTake } from '../../domain/midi/midi-recorder.ts'
import { parseOwtOrThrow } from '../../domain/owt/parser.ts'
import { serializeOwt } from '../../domain/owt/serializer.ts'
import { appendOwtScores } from '../../domain/owt/streaming.ts'
import { compileScoreText, extractMelodyFromRecording } from '../../domain/owt/integration.ts'

export interface EditRange { start: number; end: number }

export function selectionInstruction(text: string, range: EditRange, limited: boolean): string {
  const { start, end } = range
  const context = JSON.stringify({ start, end, selected: text.slice(start, end),
    before: text.slice(Math.max(0, start - 100), start), after: text.slice(end, end + 100) })
  return 'Primary selection or caret (UTF-16 offsets, end exclusive): ' + context
    + (limited ? '\nReturn the full OWT. Preserve every character outside the selection, including whitespace and comments.' : '')
}

// One contiguous hunk. Avoid quadratic memory on full-score replacements.
export function lineDiff(source: string, candidate: string): string {
  const a = source.split('\n')
  const b = candidate.split('\n')
  let first = 0
  while (first < a.length && a[first] === b[first]) first++
  let left = a.length
  let right = b.length
  while (left > first && right > first && a[left - 1] === b[right - 1]) { left--; right-- }
  if (first === left && first === right) return ''
  return [`@@ -${first + 1},${left - first} +${first + 1},${right - first} @@`,
    ...a.slice(first, left).map(line => '- ' + line), ...b.slice(first, right).map(line => '+ ' + line)].join('\n')
}

// A successful generation may still be unsuitable for the editor.
export class DraftValidationError extends Error {
  constructor(readonly text: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
    this.name = 'DraftValidationError'
  }
}

export class ScoreDraft {
  private constructor(readonly source: string, readonly text: string, readonly range?: EditRange) {}

  static async generate(source: string, task: () => Promise<string>, signal?: AbortSignal, range?: EditRange): Promise<ScoreDraft> {
    signal?.throwIfAborted()
    let text = (await task()).replace(/\r\n?/g, '\n')
    signal?.throwIfAborted()
    if (range) {
      const prefix = source.slice(0, range.start)
      const suffix = source.slice(range.end)
      // The AI extractor normalizes the final newline. Restore original EOF.
      if (suffix.trimEnd()) text = text.trimEnd() + source.slice(source.trimEnd().length)
      if (range.start < 0 || range.end > source.length || range.start >= range.end ||
          text.length < prefix.length + suffix.length || !text.startsWith(prefix) || !text.endsWith(suffix)) {
        throw new Error('AI changed text outside the selected range')
      }
    }
    try {
      compileScoreText(text)
    } catch (error) {
      throw new DraftValidationError(text, error)
    }
    return new ScoreDraft(source, text, range)
  }

  apply(editor: { readonly text: string; setText(text: string, record: boolean): void }): boolean {
    if (editor.text !== this.source || this.source === this.text) return false
    editor.setText(this.text, true)
    return true
  }
}

export function requestDraft(
  source: string, config: OwtAiConfig, request: OwtAiRequest, options: OwtAiTransportOptions,
  range?: EditRange, prepare?: () => Promise<OwtAiRequest['attachments']>,
): Promise<ScoreDraft> {
  return ScoreDraft.generate(source, async () => {
    const attachments = prepare ? await prepare() : request.attachments
    options.signal?.throwIfAborted()
    return createOwtWithAi(config, { ...request, attachments }, options)
  }, options.signal, range)
}

// Append only to the previous completed take, never to the live editor.
export function requestImprovTurn(
  source: string, previous: ScoreDraft | undefined, phrase: RecordedTake,
  config: OwtAiConfig, options: OwtAiTransportOptions,
): Promise<ScoreDraft> {
  return ScoreDraft.generate(source, async () => {
    const call = extractMelodyFromRecording(phrase, { title: 'Human Call' })
    const base = previous ? parseOwtOrThrow(previous.text) : undefined
    const turn = appendOwtScores(base, parseOwtOrThrow(call.text))
    const response = await createOwtWithAi(config, {
      task: 'improvise', instruction: '', currentOwt: serializeOwt(turn),
    }, options)
    return serializeOwt(appendOwtScores(turn, parseOwtOrThrow(response)))
  }, options.signal)
}

interface Audition {
  playMidi(data: ArrayBuffer): Promise<void>
  dispose(): void
}

/** A separate player never touches the workbench's clock, cursor or loop settings. */
export class DraftPreview {
  private player?: Audition

  async start(draft: ScoreDraft, player: Audition, prepare: () => Promise<void>): Promise<void> {
    this.stop()
    this.player = player
    try {
      const { midi } = compileScoreText(draft.text)
      await prepare()
      if (this.player === player) await player.playMidi(midi)
    } catch (error) {
      if (this.player === player) this.stop()
      throw error
    }
  }

  stop(): void {
    this.player?.dispose()
    this.player = undefined
  }
}
