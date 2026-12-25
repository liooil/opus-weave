import type { OwtScore, OwtScoreTrack } from '../owt/ast.ts'
import { parseOwtOrThrow } from '../owt/parser.ts'
import { repairCommonOwtErrors } from '../owt/repair.ts'
import { TempoMap } from '../composition/tempo-map.ts'
import { MeasureIndex } from '../owt/measure-index.ts'
import { scoreEnd } from '../owt/streaming.ts'
import { addRational, rational, rationalToNumber } from '../owt/rational.ts'
import { serializeScore } from '../owt/serializer.ts'
import { defaultOwtAiPromptTemplates, type OwtAiPromptTemplates } from './owt-ai.ts'

/** An abort signal the domain layer can throw without depending on DOM globals. */
function abortedError(): Error {
  return Object.assign(new Error('Aborted'), { name: 'AbortError' })
}

export type CompositionDensity = 'sparse' | 'medium' | 'dense'

export interface CompositionSectionPlan {
  id: string
  name: string
  bars: number
  tempoStart: number
  tempoEnd?: number
  mood: string
  instrumentation: string[]
  density: CompositionDensity
  role: string
}

export interface CompositionPlan {
  title: string
  durationTargetSeconds: number
  meter: string
  key: string
  sections: CompositionSectionPlan[]
}

export interface ComposedSection {
  id: string
  owt: string
  attempts: number
}

export type FullCompositionStage =
  | { kind: 'planning' }
  | { kind: 'composing'; sectionId: string; completed: string[] }
  | { kind: 'repairing'; sectionId: string; attempt: number }
  | { kind: 'assembling'; completed: string[] }
  | { kind: 'validating' }
  | { kind: 'complete'; owt: string }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string; sectionId?: string }

export interface FullCompositionStreamUpdate {
  phase: 'plan' | 'section' | 'repair' | 'revise'
  sectionId?: string
  text: string
  kind?: 'content' | 'reasoning'
}

export interface FullCompositionAnalysis {
  durationSeconds: number
  targetDeviationSeconds: number
  bars: number
  targetBars: number
  targetDurationSeconds: number
  /** Coverage of planned bar windows, not semantic identification. */
  sections: Array<{ id: string; targetBars: number; bars: number; durationSeconds: number; notesPerBar: number | null; status: 'complete' | 'partial' | 'missing' }>
  sectionsPresent: string[]
  missingSections: string[]
  tracks: Array<{ name: string; channel: number; program: number; minPitch: number | null; maxPitch: number | null; notesPerBar: number }>
  repetitionRatio: number | null
  longestGlobalSilenceBeats: number
  channelProgramConflicts: number[]
  climaxDensityIncreased: boolean | null
  tempoMatchesPlan: boolean
}

export type FullCompositionTransport = (
  phase: 'plan' | 'section' | 'repair' | 'revise',
  prompt: string,
  signal?: AbortSignal,
  onUpdate?: (text: string) => void,
  onReasoningUpdate?: (text: string) => void,
) => Promise<string>

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`)
  return value as Record<string, unknown>
}

function finite(value: unknown, label: string, min: number, max = Infinity): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${label} must be in range ${min}–${max}`)
  return value
}

function parseTextPlan(value: string): Record<string, unknown> {
  const fields = new Map<string, string>()
  const sections: Record<string, unknown>[] = []
  for (const sourceLine of value.split(/\r?\n/)) {
    const line = sourceLine.trim()
    if (!line || /^PLAN\s+0\.1$/i.test(line)) continue
    const separator = line.indexOf(':')
    if (separator < 1) throw new Error(`invalid plan line: ${line}`)
    const key = line.slice(0, separator).trim().toLowerCase()
    const content = line.slice(separator + 1).trim()
    if (key !== 'section') {
      fields.set(key, content)
      continue
    }
    const [id, name, bars, tempo, mood, instruments, density, role, ...extra] = content.split('|').map((part) => part.trim())
    if (extra.length || !id || !name || !bars || !tempo || !mood || !instruments || !density || !role) throw new Error(`invalid section plan line: ${line}`)
    const [tempoStart, tempoEnd] = tempo.split(/\s*(?:->|→)\s*/)
    sections.push({
      id,
      name,
      bars: Number(bars),
      tempoStart: Number(tempoStart),
      tempoEnd: tempoEnd ? Number(tempoEnd) : undefined,
      mood,
      instrumentation: instruments.split(',').map((item) => item.trim()).filter(Boolean),
      density,
      role,
    })
  }
  return {
    title: fields.get('title'),
    durationTargetSeconds: Number(fields.get('duration')),
    meter: fields.get('meter'),
    key: fields.get('key'),
    sections,
  }
}

export function parseCompositionPlan(value: string | unknown): CompositionPlan {
  const root = record(typeof value === 'string' ? parseTextPlan(value) : value, 'composition plan')
  if (typeof root.title !== 'string' || !root.title.trim()) throw new Error('plan title is required')
  if (typeof root.meter !== 'string' || !/^\d+\/\d+$/.test(root.meter)) throw new Error('plan meter must be numerator/denominator')
  const [beats, unit] = root.meter.split('/').map(Number)
  if (!beats || beats > 64 || !unit || !Number.isSafeInteger(unit) || !Number.isInteger(Math.log2(unit))) throw new Error('invalid plan meter')
  if (typeof root.key !== 'string' || !/^[A-G](?:#|b)? (?:major|minor)$/.test(root.key)) throw new Error('plan key is invalid')
  if (!Array.isArray(root.sections) || root.sections.length < 2) throw new Error('full composition requires at least two sections')
  const seen = new Set<string>()
  const sections = root.sections.map((raw, index): CompositionSectionPlan => {
    const item = record(raw, `sections[${index}]`)
    if (typeof item.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(item.id) || seen.has(item.id)) throw new Error(`sections[${index}].id must be unique and stable`)
    seen.add(item.id)
    if (!Number.isInteger(item.bars)) throw new Error('section bars must be an integer')
    if (typeof item.name !== 'string' || typeof item.mood !== 'string' || typeof item.role !== 'string') throw new Error(`sections[${index}] text fields are required`)
    if (!Array.isArray(item.instrumentation) || item.instrumentation.some((entry) => typeof entry !== 'string')) throw new Error(`sections[${index}].instrumentation must be strings`)
    if (item.density !== 'sparse' && item.density !== 'medium' && item.density !== 'dense') throw new Error(`sections[${index}].density is invalid`)
    return {
      id: item.id, name: item.name, bars: finite(item.bars, `sections[${index}].bars`, 1, 128),
      tempoStart: finite(item.tempoStart, `sections[${index}].tempoStart`, 20, 400),
      tempoEnd: item.tempoEnd === undefined ? undefined : finite(item.tempoEnd, `sections[${index}].tempoEnd`, 20, 400),
      mood: item.mood, instrumentation: item.instrumentation, density: item.density, role: item.role,
    }
  })
  return { title: root.title, durationTargetSeconds: finite(root.durationTargetSeconds, 'durationTargetSeconds', 30, 900), meter: root.meter, key: root.key, sections }
}

function meterParts(plan: CompositionPlan): [number, number] {
  const [numerator, denominator] = plan.meter.split('/').map(Number)
  return [numerator!, denominator!]
}

function sectionDurationBeats(plan: CompositionPlan, section: CompositionSectionPlan): number {
  const [numerator, denominator] = meterParts(plan)
  return section.bars * numerator * 4 / denominator
}

function expandTemplate(template: string, variables: Record<string, string>): string {
  return template.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (token, name: string) => variables[name] ?? token).trim()
}

function sectionSpec(plan: CompositionPlan, section: CompositionSectionPlan): string {
  return `${section.id} (${section.name}) — ${section.bars} bars, ${plan.meter}, ${plan.key}, tempo ${section.tempoStart}${section.tempoEnd ? `→${section.tempoEnd}` : ''}, ${section.mood}, ${section.role}, ${section.density}, ${section.instrumentation.join(', ')}`
}

function sectionPrompt(templates: OwtAiPromptTemplates, plan: CompositionPlan, section: CompositionSectionPlan, previous?: ComposedSection, revision?: string): string {
  const previousText = previous ? `\nPrevious section ending context:\n${previous.owt.slice(-1800)}` : ''
  const revisionText = revision ? `\nRevision request: ${revision}` : ''
  return expandTemplate(templates.fullCompositionSection, { section: sectionSpec(plan, section), previous: previousText, revision: revisionText })
}

function validateSection(plan: CompositionPlan, section: CompositionSectionPlan, owt: string, completed: readonly ComposedSection[]): string {
  // Deterministically repair the common AI-output OWT errors (typography,
  // case, bar boundaries) before validating, so a slightly-off section does
  // not consume an AI retry and does not leave the assembled score broken.
  const score = parseOwtOrThrow(repairCommonOwtErrors(owt).text)
  const expected = sectionDurationBeats(plan, section)
  const known = new Map(completed.filter(item => item.id !== section.id)
    .flatMap(item => parseOwtOrThrow(item.owt).tracks.map(track => [track.name, track] as const)))
  const names = new Set<string>()
  for (const track of score.tracks) {
    if (names.has(track.name)) throw new Error('duplicate track in section: ' + track.name)
    names.add(track.name)
    const existing = known.get(track.name)
    if (existing && (existing.channel !== track.channel || existing.program !== track.program)) {
      throw new Error(`track ${track.name} must keep channel=${existing.channel} program=${existing.program}`)
    }
    const end = track.events.reduce((maximum, event) => event.kind === 'note' || event.kind === 'rest' ? Math.max(maximum, rationalToNumber(event.at) + rationalToNumber(event.duration)) : maximum, 0)
    if (Math.abs(end - expected) > 1e-9) throw new Error(`section ${section.id} track ${track.name} spans ${end} beats; expected ${expected}`)
  }
  return serializeScore(score)
}

export function assembleFullComposition(plan: CompositionPlan, sections: readonly ComposedSection[]): string {
  const byId = new Map(sections.map((section) => [section.id, section]))
  const [numerator, denominator] = meterParts(plan)
  const tracks = new Map<string, OwtScoreTrack>()
  const tempos: OwtScore['tempos'] = []
  let beatOffset = rational(0)
  let measureOffset = 0
  for (const sectionPlan of plan.sections) {
    const section = byId.get(sectionPlan.id)
    if (!section) throw new Error(`missing section ${sectionPlan.id}`)
    const score = parseOwtOrThrow(section.owt)
    tempos.push({ position: { measure: measureOffset + 1, beat: rational(1) }, at: beatOffset, bpm: sectionPlan.tempoStart })
    if (sectionPlan.tempoEnd !== undefined && sectionPlan.bars > 1) {
      const at = addRational(beatOffset, rational(numerator * 4 * (sectionPlan.bars - 1), denominator))
      tempos.push({ position: { measure: measureOffset + sectionPlan.bars, beat: rational(1) }, at, bpm: sectionPlan.tempoEnd })
    }
    for (const source of score.tracks) {
      const key = source.name
      const target = tracks.get(key) ?? { name: source.name, channel: source.channel, program: source.program, velocity: source.velocity, events: [] }
      if (target.channel !== source.channel || target.program !== source.program) throw new Error(`track ${source.name} changes channel or program between sections`)
      target.events.push(...source.events.map((event) => ({ ...event, at: addRational(event.at, beatOffset) })))
      tracks.set(key, target)
    }
    beatOffset = addRational(beatOffset, rational(numerator * 4 * sectionPlan.bars, denominator))
    measureOffset += sectionPlan.bars
  }
  const [tonic, mode] = plan.key.split(' ') as [string, 'major' | 'minor']
  return serializeScore({ kind: 'score', version: '0.1', title: plan.title, ppq: 480,
    meters: [{ position: { measure: 1, beat: rational(1) }, at: rational(0), numerator, denominator }], tempos,
    keys: [{ position: { measure: 1, beat: rational(1) }, at: rational(0), tonic, mode }], tracks: [...tracks.values()] })
}

export function analyzeFullComposition(plan: CompositionPlan, owt: string): FullCompositionAnalysis {
  const score = parseOwtOrThrow(owt)
  const index = new MeasureIndex(score.meters)
  const end = scoreEnd(score)
  const bars = index.barsUntil(end)
  const tempos = score.tempos.map(change => ({ beat: rationalToNumber(change.at), bpm: change.bpm }))
  const clock = new TempoMap({ ppq: score.ppq, tempos, defaultTempo: tempos[0]?.bpm ?? 120 })
  const seconds = (beat: number) => clock.tickToSeconds(clock.beatToTick(beat))
  const durationSeconds = seconds(rationalToNumber(end))
  const signatures: string[] = []
  const intervals: Array<[number, number]> = []
  const trackAnalysis = score.tracks.map((track) => {
    const notes = track.events.filter((event) => event.kind === 'note')
    const pitches = notes.flatMap((event) => event.kind === 'note' ? event.pitches : [])
    for (const event of notes) if (event.kind === 'note') {
      signatures.push(`${event.pitches.join('.')}:${event.duration.numerator}/${event.duration.denominator}`)
      intervals.push([rationalToNumber(event.at), rationalToNumber(event.at) + rationalToNumber(event.duration)])
    }
    return { name: track.name, channel: track.channel, program: track.program, minPitch: pitches.length ? Math.min(...pitches) : null, maxPitch: pitches.length ? Math.max(...pitches) : null, notesPerBar: notes.length / Math.max(1, bars) }
  })
  const unique = new Set(signatures)
  const sorted = intervals.sort((a, b) => a[0] - b[0])
  let longestGlobalSilenceBeats = 0
  let soundingEnd = 0
  for (const [start, end] of sorted) { longestGlobalSilenceBeats = Math.max(longestGlobalSilenceBeats, start - soundingEnd); soundingEnd = Math.max(soundingEnd, end) }
  const programs = new Map<number, Set<number>>()
  for (const track of score.tracks) { const values = programs.get(track.channel) ?? new Set<number>(); values.add(track.program); programs.set(track.channel, values) }
  longestGlobalSilenceBeats = Math.max(longestGlobalSilenceBeats, rationalToNumber(end) - soundingEnd)
  let targetBars = 0
  const offset = (bar: number) => rationalToNumber(index.start(Math.min(bars, bar)))
  const expected = new Map<number, number>()
  const sections: FullCompositionAnalysis['sections'] = plan.sections.map(section => {
    const start = offset(targetBars)
    const count = Math.max(0, Math.min(section.bars, bars - targetBars))
    expected.set(start, section.tempoStart)
    targetBars += section.bars
    if (section.tempoEnd !== undefined && section.bars > 1) expected.set(offset(targetBars - 1), section.tempoEnd)
    const stop = offset(targetBars)
    const notes = intervals.filter(([at]) => at >= start && at < stop).length
    return { id: section.id, bars: count, targetBars: section.bars, durationSeconds: seconds(stop) - seconds(start),
      notesPerBar: count ? notes / count : null, status: count === section.bars ? 'complete' : count ? 'partial' : 'missing' }
  })
  const climax = plan.sections.findIndex(section => /climax|高潮/i.test(section.name + ' ' + section.role))
  const before = sections[climax - 1]
  const peak = sections[climax]
  const complete = sections.filter(section => section.status === 'complete')
  const tempoMatchesPlan = bars === targetBars && score.meters.every(m => m.numerator + '/' + m.denominator === plan.meter)
    && [...new Set([...expected.keys(), ...tempos.map(t => t.beat)])].every(beat => {
      const target = [...expected].reverse().find(([at]) => at <= beat)?.[1]
      return target === clock.tempoAtTick(clock.beatToTick(beat))
    })
  return { durationSeconds, targetDurationSeconds: plan.durationTargetSeconds, targetDeviationSeconds: durationSeconds - plan.durationTargetSeconds,
    bars, targetBars, sections, sectionsPresent: complete.map(s => s.id), missingSections: sections.filter(s => s.status === 'missing').map(s => s.id),
    tracks: trackAnalysis, repetitionRatio: signatures.length ? 1 - unique.size / signatures.length : null, longestGlobalSilenceBeats,
    channelProgramConflicts: [...programs].filter(([, values]) => values.size > 1).map(([channel]) => channel),
    climaxDensityIncreased: before?.status === 'complete' && peak?.status === 'complete' ? peak.notesPerBar! > before.notesPerBar! : null,
    tempoMatchesPlan }
}

export class FullCompositionWorkflow {
  private controller?: AbortController
  private sections = new Map<string, ComposedSection>()
  private failures = new Map<string, string>()
  private currentSectionId?: string
  private planValue?: CompositionPlan

  private readonly templates: OwtAiPromptTemplates

  constructor(
    private readonly transport: FullCompositionTransport,
    private readonly onStage: (stage: FullCompositionStage) => void = () => {},
    private readonly onStream: (update: FullCompositionStreamUpdate) => void = () => {},
    private readonly repairRetries = 0,
    promptTemplates?: Partial<OwtAiPromptTemplates>,
  ) {
    this.templates = { ...defaultOwtAiPromptTemplates(), ...promptTemplates }
  }
  get plan(): CompositionPlan | undefined { return this.planValue }
  get composedSections(): readonly ComposedSection[] { return [...this.sections.values()] }

  cancel(): void { this.controller?.abort(); this.onStage({ kind: 'cancelled' }) }

  async createPlan(instruction: string): Promise<CompositionPlan> {
    this.sections.clear()
    this.failures.clear()
    this.planValue = undefined
    this.currentSectionId = undefined
    this.controller = new AbortController()
    this.onStage({ kind: 'planning' })
    const prompt = expandTemplate(this.templates.fullCompositionPlan, { instruction })
    const rawPlan = await this.transport(
      'plan',
      prompt,
      this.controller.signal,
      (text) => this.onStream({ phase: 'plan', text }),
      (text) => this.onStream({ phase: 'plan', text, kind: 'reasoning' }),
    )
    this.controller.signal.throwIfAborted()
    const plan = parseCompositionPlan(rawPlan)
    this.planValue = plan
    return plan
  }

  async composeSection(id: string, revision?: string): Promise<ComposedSection> {
    if (!this.planValue) throw new Error('composition plan has not been created')
    const section = this.planValue.sections.find((item) => item.id === id)
    if (!section) throw new Error(`unknown section ${id}`)
    const completed = this.planValue.sections.filter((item) => this.sections.has(item.id)).map((item) => item.id)
    this.currentSectionId = id
    this.onStage({ kind: 'composing', sectionId: id, completed })
    const failed = this.failures.get(id)
    const phase = revision ? 'revise' : failed ? 'repair' : 'section'
    const previous = this.planValue.sections[this.planValue.sections.indexOf(section) - 1]
    const prompt = sectionPrompt(this.templates, this.planValue, section, previous && this.sections.get(previous.id), revision)
    let response = await this.transport(
      phase,
      failed && !revision ? failed : prompt,
      this.controller?.signal,
      (text) => this.onStream({ phase, sectionId: id, text }),
      (text) => this.onStream({ phase, sectionId: id, text, kind: 'reasoning' }),
    )
    for (let attempt = 1; attempt <= this.repairRetries + 1; attempt++) {
      this.controller?.signal.throwIfAborted()
      try {
        const result = { id, owt: validateSection(this.planValue, section, response, this.composedSections), attempts: attempt }
        this.failures.delete(id)
        this.sections.set(id, result)
        this.currentSectionId = undefined
        return result
      } catch (error) {
        const repair = `${prompt}\nFailed draft:\n${response}\nRepair validation error: ${error instanceof Error ? error.message : String(error)}\nReturn the corrected section OWT only.`
        this.failures.set(id, repair)
        if (attempt > this.repairRetries) {
          this.onStage({ kind: 'error', sectionId: id, message: error instanceof Error ? error.message : String(error) })
          throw error
        }
        this.onStage({ kind: 'repairing', sectionId: id, attempt })
        response = await this.transport(
          'repair',
          repair,
          this.controller?.signal,
          (text) => this.onStream({ phase: 'repair', sectionId: id, text }),
          (text) => this.onStream({ phase: 'repair', sectionId: id, text, kind: 'reasoning' }),
        )
      }
    }
    throw new Error('unreachable')
  }

  finalize(): { plan: CompositionPlan; owt: string; analysis: FullCompositionAnalysis } {
    if (!this.planValue) throw new Error('composition plan has not been created')
    const completed = this.planValue.sections.filter((section) => this.sections.has(section.id)).map((section) => section.id)
    this.onStage({ kind: 'assembling', completed })
    const owt = assembleFullComposition(this.planValue, this.composedSections)
    this.onStage({ kind: 'validating' })
    const analysis = analyzeFullComposition(this.planValue, owt)
    this.onStage({ kind: 'complete', owt })
    return { plan: this.planValue, owt, analysis }
  }

  async run(instruction: string): Promise<{ plan: CompositionPlan; owt: string; analysis: FullCompositionAnalysis }> {
    try {
      await this.createPlan(instruction)
      this.controller?.signal.throwIfAborted()
    } catch (error) {
      this.reportFailure(error)
      throw error
    }
    return this.resume()
  }

  private reportFailure(error: unknown): void {
    if (error instanceof Error && error.name === 'AbortError') this.onStage({ kind: 'cancelled' })
    else this.onStage({ kind: 'error', message: error instanceof Error ? error.message : String(error), sectionId: this.currentSectionId })
  }

  async resume(): Promise<ReturnType<FullCompositionWorkflow['finalize']>> {
    if (!this.planValue) throw new Error('composition plan has not been created')
    if (this.controller?.signal.aborted) this.controller = new AbortController()
    try {
      for (const section of this.planValue.sections) {
        if (this.controller?.signal.aborted) throw abortedError()
        if (!this.sections.has(section.id)) await this.composeSection(section.id)
      }
      this.controller?.signal.throwIfAborted()
      return this.finalize()
    } catch (error) {
      this.reportFailure(error)
      throw error
    }
  }
}
