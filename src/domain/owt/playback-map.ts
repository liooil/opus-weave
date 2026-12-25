import { TempoMap } from '../composition/tempo-map.ts'
import type { OwtScore } from './ast.ts'
import { rationalToNumber } from './rational.ts'

export interface OwtSourceRange {
  start: number
  end: number
}

export interface OwtPlaybackToken extends OwtSourceRange {
  playbackId: string
  startSeconds: number
  endSeconds: number
}

function lineOffsets(text: string): number[] {
  const offsets = [0]
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '\n') offsets.push(index + 1)
  }
  return offsets
}

function tokenEnd(text: string, start: number): number {
  const opening = text[start]
  if (opening === '<') {
    const close = text.indexOf('>', start + 1)
    return close < 0 ? text.length : close + 1
  }
  if (opening === '[') {
    const close = text.indexOf(']', start + 1)
    if (close < 0) return text.length
    let end = close + 1
    while (end < text.length && !/\s|\|/.test(text[end]!)) end++
    return end
  }
  let end = start
  while (end < text.length && !/\s|\|/.test(text[end]!)) end++
  return end
}

export function buildOwtPlaybackMap(text: string, score: OwtScore): OwtPlaybackToken[] {
  const offsets = lineOffsets(text)
  const tempoMap = new TempoMap({
    ppq: score.ppq,
    tempos: score.tempos.map((tempo) => ({ beat: rationalToNumber(tempo.at), bpm: tempo.bpm })),
    timeSignatures: score.meters.map((meter) => ({
      beat: rationalToNumber(meter.at),
      numerator: meter.numerator,
      denominator: meter.denominator,
    })),
    defaultTempo: score.tempos[0]?.bpm ?? 120,
  })
  const tokens: OwtPlaybackToken[] = []
  for (let trackIndex = 0; trackIndex < score.tracks.length; trackIndex++) {
    const track = score.tracks[trackIndex]!
    for (let eventIndex = 0; eventIndex < track.events.length; eventIndex++) {
      const event = track.events[eventIndex]!
      if (event.kind !== 'note' && event.kind !== 'rest') continue
      const lineStart = offsets[event.line - 1]
      if (lineStart === undefined || event.column < 1) continue
      const start = lineStart + event.column - 1
      const end = tokenEnd(text, start)
      if (end <= start) continue
      const startTick = tempoMap.beatToTick(rationalToNumber(event.at))
      const endTick = tempoMap.beatToTick(rationalToNumber(event.at) + rationalToNumber(event.duration))
      tokens.push({
        playbackId: `${trackIndex}:${eventIndex}`,
        start,
        end,
        startSeconds: tempoMap.tickToSeconds(startTick),
        endSeconds: tempoMap.tickToSeconds(endTick),
      })
    }
  }
  tokens.sort((left, right) => left.startSeconds - right.startSeconds || left.start - right.start)
  tokens.forEach(Object.freeze)
  Object.freeze(tokens)
  return tokens
}

// Each parsed track is sequential. Cache only immutable maps; a new revision,
// tempo or source offset produces a separate key, collectible with its score.
const byRevision = new WeakMap<readonly OwtPlaybackToken[], OwtPlaybackToken[][]>()

function trackTokens(tokens: readonly OwtPlaybackToken[]): OwtPlaybackToken[][] {
  const cached = byRevision.get(tokens)
  if (cached) return cached
  const grouped = new Map<string, OwtPlaybackToken[]>()
  for (const token of tokens) {
    const id = token.playbackId.split(':', 1)[0]!
    const track = grouped.get(id)
    if (track) track.push(token)
    else grouped.set(id, [token])
  }
  const tracks = [...grouped.entries()].sort(([a], [b]) => Number(a) - Number(b)).map(([, track]) => track)
  for (const track of tracks) track.sort((a, b) => a.startSeconds - b.startSeconds)
  if (Object.isFrozen(tokens)) byRevision.set(tokens, tracks)
  return tracks
}

function activeTokens(tokens: readonly OwtPlaybackToken[], seconds: number): OwtPlaybackToken[] {
  return cursorOwtPlaybackTokens(tokens, seconds)
    .filter(token => seconds >= token.startSeconds && seconds < token.endSeconds)
    .sort((a, b) => a.startSeconds - b.startSeconds || a.start - b.start)
}

export function activeOwtSourceRanges(tokens: readonly OwtPlaybackToken[], seconds: number): OwtSourceRange[] {
  return activeTokens(tokens, seconds).map(({ start, end }) => ({ start, end }))
}

export function activeOwtPlaybackIds(tokens: readonly OwtPlaybackToken[], seconds: number): string[] {
  return activeTokens(tokens, seconds).map(token => token.playbackId)
}

/** First unexpired token, falling back to the last one after a track ends. */
export function cursorOwtPlaybackTokens(tokens: readonly OwtPlaybackToken[], seconds: number): OwtPlaybackToken[] {
  return trackTokens(tokens).map(track => {
    let lo = 0
    let hi = track.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (track[mid]!.endSeconds <= seconds) lo = mid + 1
      else hi = mid
    }
    return track[lo]!
  })
}

export function playbackStartForSourceRanges(tokens: readonly OwtPlaybackToken[], ranges: readonly OwtSourceRange[]): number {
  const selected = tokens.filter((token) => ranges.some((range) => token.start < range.end && token.end > range.start))
  return selected.length > 0 ? Math.min(...selected.map((token) => token.startSeconds)) : 0
}
