# WASM-DAW

**A complete digital audio workstation running entirely in your browser.**

No server. No signup. No cloud. Just open and make music.

**[Try it live →](https://jloures.github.io/wasm-daw)**

![WASM-DAW Screenshot](https://img.shields.io/badge/status-live-brightgreen) ![No Dependencies](https://img.shields.io/badge/dependencies-zero-blue) ![License](https://img.shields.io/badge/license-MIT-yellow)

## Features

- **Multi-track timeline** — Add unlimited tracks with visual waveform display
- **Import audio** — Drag & drop or file picker (WAV, MP3, OGG, FLAC, AAC)
- **Record** — Capture from your microphone directly into a track
- **Effects chain** — Per-track: Reverb, Delay, EQ, Compressor, Distortion, Filter
- **Mixer** — Volume faders, pan, mute/solo, real-time level meters
- **Built-in synthesizer** — Saw/Square/Sine/Triangle with ADSR envelope
- **MIDI support** — Hardware MIDI controllers auto-detected via Web MIDI API
- **Piano keyboard** — On-screen keyboard playable with mouse or computer keys
- **WAV export** — Offline render and download your mix as a WAV file
- **Keyboard shortcuts** — Space (play), R (record), I (import), E (export), T (new track), L (loop)

## Tech

- **Zero dependencies** — Pure vanilla JavaScript, no frameworks, no build step
- **Web Audio API** — Real-time audio processing, effects, and synthesis
- **Canvas** — Waveform visualization and level meters
- **Web MIDI API** — Hardware controller support
- **OfflineAudioContext** — Offline rendering for WAV export
- **~1400 lines** of JavaScript total

## Run locally

```bash
# Any static file server works
npx serve .
# or
python3 -m http.server 8000
```

Open `http://localhost:8000` (or whatever port).

## Keyboard shortcuts

| Key | Action |
|-----|--------|
| `Space` | Play / Pause |
| `Escape` | Stop |
| `Home` | Rewind |
| `T` | New track |
| `I` | Import audio |
| `R` | Record |
| `E` | Export WAV |
| `L` | Toggle loop |
| `Del` | Delete selected track |
| `A-L` | Piano keys (white) |
| `W,E,T,Y,U` | Piano keys (black) |

## License

MIT
