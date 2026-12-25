import { expect, test } from 'bun:test'
import { ConversationalImprovSession } from '../domain/ai/conversational-improv.ts'
import { extractMelodyFromRecording, compileScoreText } from '../domain/owt/integration.ts'
import { buildOwtPlaybackMap } from '../domain/owt/playback-map.ts'
import { inspectMidi, importMidi } from '../domain/midi/midi-import.ts'
import { OpusWeaveService } from '../domain/services/opusweave-service.ts'

function roundTrip(text: string, seconds: number) {
  expect(new OpusWeaveService().validateOwt(text).valid).toBe(true)
  const { score, spec, midi } = compileScoreText(text)
  const tokens = buildOwtPlaybackMap(text, score)
  expect(Math.max(...tokens.map(token => token.endSeconds))).toBeCloseTo(seconds)
  const read = importMidi(midi)
  expect(read.duration).toBeCloseTo(seconds)
  expect(read.loop).toMatchObject({ start: 0, end: spec.durationBeats! * score.ppq })
  expect(read.tracks.at(-1)!.events.at(-1)).toMatchObject({ statusByte: 47, ticks: read.loop.end })
  expect(inspectMidi(midi).durationBeats).toBe(spec.durationBeats!)
  return spec
}

test('400 ms turn → extraction → edit → strict validation → playback and MIDI', () => {
  const session = new ConversationalImprovSession(1200)
  session.start()
  session.push(Uint8Array.of(0x90, 60, 90), 1000)
  session.push(Uint8Array.of(0x80, 60, 64), 1400)
  const { text } = extractMelodyFromRecording(session.poll(2600)!)
  expect(roundTrip(text, 2).tracks[0]!.notes[0]!.durationBeats).toBe(0.75)
  roundTrip(text.replace('tempo 1:1 120', 'tempo 1:1 60'), 4)
})

test('control changes and trailing silence, silent tracks, polyphony and tempo changes', () => {
  const header = 'owt 0.1 score\nppq 96\ntempo 1:1 120\ntrack "Control" channel=1\n'
  const bar = '| <cc64=127> C4:1{v=64} <bend=9000> <program=40> R:3 |\n'
  roundTrip(header + bar + 'end', 2)
  expect(roundTrip(header + '| R:4 |\nend', 2).tracks[0]!.notes).toHaveLength(0)
  roundTrip(header.replace('track', 'tempo 2:1 60\ntrack') + bar + 'track "Other" channel=2\n| R:4 | R:4 |\nend', 6)
})
