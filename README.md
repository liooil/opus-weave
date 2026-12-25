# OpusWeave

> From idea to score to performance.

OpusWeave is an open-source executable score workstation for humans and AI.
Today you can edit OWT scores, extract a melody from MIDI, play, export and
practice pitches. Guided practice advances on the right notes or chord tones,
without grading rhythm.

The GUI exports WAV and can capture both players in a live duet. **Experimental**
features include real-time AI accompaniment, score drafts and image/MP4
transcription. **Planned** features include MusicXML, deterministic OMR and
tempo-following accompaniment. The general-purpose MIDI take recorder is a
library feature without a standalone GUI record button. See the [roadmap](docs/roadmap.md).

OpusWeave treats a score as more than a static document: it is readable
by people, executable by instruments, and editable by agents.

Application ID: `io.github.liooil.opusweave` · License: Apache-2.0

Web app: [liooil.github.io/opus-weave](https://liooil.github.io/opus-weave/). Every push to `main` publishes the pure browser build through GitHub Pages.
Install the PWA for offline editing and piano playback after caching. The full GM bank loads separately. Remote AI requires a connection.

---

## What phase 1 delivers

OpusWeave is an editor and player for `.owt` text files:

```
MIDI / AI prompt / score image / MP4 frames
       ↓  melody extraction or multimodal generation
OWT text  (primary editable source)
       ↓
MIDI playback/export  →  SoundFont synthesis
```

| # | Capability |
|---|---|
| 1 | Edit `.owt` in RAW text mode by default, with one-key Ctrl shortcuts for app buttons—or switch to advanced Helix modal motions across event, measure and track objects |
| 2 | Import MIDI through intentional lossy melody extraction with voice reduction and rhythm quantization (explicit track selection via CLI/MCP) |
| 3 | Export OWT to Standard MIDI for playback and interchange |
| 4 | Play with the FreePiano-style mda Piano default and the full FluidR3Mono GM bank, or load a custom `.sf2` / `.sf3` / `.sfogg` bank |
| 5 | Connect a physical MIDI keyboard via WebMIDI for live performance, guided practice and AI improvisation |
| 6 | Switch between OWT, a multi-track beat timeline, five-line staff and Jianpu (numbered) views, all synchronized from the current score |
| 7 | Monitor Note On/Off, CC and Pitch Bend in real time |
| 8 | Export the current score as WAV in the browser, or render MIDI + SoundFont via optional FluidSynth (`render-midi`) |
| 9 | Review a Sketch or segmented Full Composition as a diff, audition on piano, save separately, apply or discard. Resume an interrupted plan in the same session |
| 10 | Drive OWT formatting, validation, playback, import/export and section-based composition through MCP |
| 11 | Switch the live computer keyboard between OpusWeave chromatic, English-word, Pinyin-tone and FreePiano classic performance layouts |
| 12 | Load public-domain piano examples including Twinkle Twinkle Little Star, Ode to Joy, Für Elise, Canon in D, Minuet in G and Moonlight Sonata |
| 13 | Open or drop OWT directly, convert MIDI deterministically, or send score images/MP4 to OpenAI, Anthropic, OpenRouter, Ollama, llama.cpp or a compatible multimodal endpoint through one unified import path |

## Quick start

Prerequisites: [Bun](https://bun.sh) ≥ 1.4.0, a Chromium-family browser
(Chrome, Edge, Brave…) for WebMIDI, and optionally `fluidsynth` for offline
WAV rendering.

```bash
bun install
bun run dev            # desktop window (Chromium app mode on Linux/Windows)
```

Headless server (open the printed URL in Firefox or Chromium):

```bash
bun run dev --no-window
```

The server binds `127.0.0.1` only — it is never exposed to the LAN by default.

### CLI

```bash
bun run opusweave owt validate examples/twinkle.owt
bun run opusweave owt fmt examples/twinkle.owt --check
bun run opusweave owt play examples/twinkle.owt
bun run opusweave owt to-midi examples/twinkle.owt -o tmp/twinkle.mid
bun run opusweave owt from-midi tmp/twinkle.mid --grid 1/16 --voice continuous -o tmp/melody.owt
bun run opusweave create-midi --spec examples/minimal-composition.json --output tmp/example.mid
bun run opusweave inspect-midi --file tmp/example.mid
bun run opusweave render-midi --midi tmp/example.mid --soundfont /path/to/bank.sf2 --output tmp/example.wav
bun run opusweave doctor [--soundfont /path/to/bank.sf2]
bun run opusweave composition plan examples/minimal-composition.json
bun run opusweave composition analyze <plan.json> <score.owt>
bun run opusweave composition assemble <plan.json> <sections.json>
bun run opusweave composition revise <plan.json> <sections.json> <section-id> <revised.owt>
bun run opusweave mcp   # stdio MCP server
```

### MCP

Add to your MCP client config:

```json
{ "command": "bun", "args": ["<repo>/src/main.ts", "mcp"] }
```

OWT-first tools include `validate_owt`, `format_owt`, `play_owt`,
`export_owt_to_midi`, `import_midi_to_owt`, and the section-based composition
plan/compose/assemble/validate/revise tools. Lower-level MIDI and CompositionSpec
utilities remain available. See [docs/mcp.md](docs/mcp.md) and [docs/owt.md](docs/owt.md).

### Before using AI

New profiles default to the managed service with shared daily quota and
DeepSeek model discovery. AI actions send prompts, score context, media or
performance data to the selected service. Use the model catalog or configure
a local endpoint to switch providers. Settings keeps service options locally. Keys are isolated by provider and service
URL. Saving one requires explicit consent and stores plain text on this device.
Use **Forget key** for the selected service. Legacy unscoped keys are removed.
Sketch can restrict changes to the primary selection. Full Composition and media
recognition propose whole scores. Stop Improv and choose **Review duet** to review the notes actually played.
See [drafts and privacy](docs/owt.md#ai-score-editor).

## SoundFonts

OpusWeave starts with **mda Piano**, the same default sampled piano instrument
used by FreePiano 1.8. The original MIT-licensed PCM samples and key groups are
packaged as a browser-compatible SoundFont. The other melodic programs and
drums come from the complete **FluidR3Mono GM** SF3 bank. That 13.9 MB bank is
emitted as a separate build file, fetched independently, and omitted from the
PWA startup precache: a failed fetch leaves the editor and piano available and
is reported as a non-blocking sound-library status. Settings also links to
optional banks from their official sources. You can replace the default at any
time with your own `.sf2`, `.sf3`, or `.sfogg` bank; only use files you are
legally allowed to use.

The Sound Library panel can explicitly route Web Audio to an operating-system
output such as a USB-C monitor, HDMI display, speakers, or headset. Use
**Show devices** if names are hidden; Chromium may request microphone
permission only to reveal device labels, and OpusWeave immediately stops the
temporary stream without recording it.

## Format model


- **OWT (`.owt`)** is the primary persistent format: deterministic,
  human/AI-editable score text. It deliberately describes intended notation,
  not exact performance. See [docs/owt.md](docs/owt.md).
- **MIDI** preserves performance-oriented events for import, playback and
  export. MIDI/recording → OWT is intentionally lossy score transcription:
  voice selection, melody extraction and quantization discard accompaniment,
  microtiming and most controls. It organizes a performance into editable
  notation; it does not reconstruct the performance.
- **CompositionSpec** is an internal structured compilation model shared by
  OWT validation and MIDI export, not the user-facing file format.
- **Score images and MP4 video** can be sent to a configured multimodal model
  and simplified into validated OWT; MP4 recognition samples visual frames.

See [docs/midi-model.md](docs/midi-model.md) for the full `CompositionSpec`
schema and validation rules.

## Project layout

```
src/
├── main.ts                    # BunDesk desktop app, CLI dispatch, --smoke, MCP routing
├── build.ts                   # single-file binary build (bundesk)
├── build-web.ts               # static browser build (GitHub Pages)
├── domain/                    # framework-free core: OWT, melody extraction,
│   │                          #   composition IR, MIDI import/export, devices
│   │                          #   quantization, device profiles, MIDI learn, AI, service
├── audio/                     # SynthEngine interface, spessasynth engine, mock,
│   │                          #   FluidSynth renderer
├── midi/                      # WebMIDI manager, port selection
├── mcp/                       # MCP server + tool definitions
├── cli/                       # CLI argument helpers
├── shared/                    # typed errors (OpusWeaveError)
├── web/                       # GUI: HTML/CSS/TS, no framework
├── shims.d.ts                 # browser/asset module shims
└── tests/                     # deterministic Bun test suite
```

The CLI and MCP call the same `OpusWeaveService`; the browser GUI composes the
same framework-free domain modules directly. Domain logic is implemented once,
never per-layer.

## Platform notes

- Desktop windows use the **Chromium-family browser provider** on Linux and
  Windows because the product depends on WebMIDI; WebKitGTK and unpatched
  WebView2 do not expose Web MIDI.
- On macOS the provider order is **Chromium-family → Firefox → WKWebView**.
  Missing browsers are skipped automatically, so the built-in WKWebView keeps
  the app launchable without an extra installation. WKWebView mode is degraded:
  hardware MIDI, audio-output selection and file import are unavailable.
- `FluidSynth` is an optional external tool used only for offline WAV
  rendering. The GUI plays through the in-browser synth. FluidSynth is never
  auto-installed; `doctor` prints install instructions when it is missing.

## Docs

- [docs/architecture.md](docs/architecture.md) — module boundaries and key decisions
- [docs/midi-model.md](docs/midi-model.md) — CompositionSpec schema, validation, SMF mapping
- [docs/mcp.md](docs/mcp.md) — MCP server usage and tools
- [docs/roadmap.md](docs/roadmap.md) — future milestones (MusicXML, ensemble, OMR, Jianpu, FreePiano)

## License

Apache-2.0. Third-party notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

OpusWeave is an independent project. It is not affiliated with or endorsed by
FreePiano, MIDIPLUS, the MIDI Association, or any SoundFont trademark holder.
