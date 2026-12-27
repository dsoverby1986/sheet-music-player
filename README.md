# Sheet Music Player

Load MusicXML, MIDI, or a PDF of printed sheet music in the browser, play it back at an adjustable speed, and watch an on-screen piano show the keys that are down. Pause, scrub, or tap the score to inspect a moment, then step with the previous and next buttons or the left and right arrow keys. Click a key on the on-screen keyboard to hear that note and see its name above the keyboard; score highlights stay in place, and playback pauses if it is running. When the same key is written twice in a row, its highlight blinks off briefly so the second strike is visible. Highlighted keys can show their note names, and left-hand and right-hand notes can use different colors. The keyboard stays docked at the bottom and can be collapsed. Pedals under the keyboard show when the soft, sostenuto, and sustain pedals should be down. Open the menu to change hand colors, note-name display, pedal setup, and the playback-marker color in Settings. The playback bar can share one color across the score, or each stave can use its own bar color. Use the transport row to set volume, turn on a count-in, and loop a passage by marking a start and end. After a loop is marked, edit the start and end times, including fractions of a second, to dial in the passage. On a phone, the player asks you to turn the device sideways so the score and keyboard have enough width; portrait still works if you continue that way. Speed, volume, looping, and the other practice controls move into a More sheet on smaller screens. Full screen in that sheet hides the browser bar so the score can use more of the phone display.

This is a static Next.js app, so it can run locally and later be published to any static host.

## MusicXML, MIDI, and PDF

These formats solve different jobs:

- **MusicXML** describes the written score: staves, clefs, measures, and note spelling. That is what the app engraves on screen. Playback and key highlighting are derived from that notation.
- **MIDI** describes a performance: which keys go down, when, and how hard. It is enough for playback and the keyboard, but it does not contain staff notation. MIDI files therefore appear as a clickable piano roll.
- **PDF** is converted to MusicXML in the browser, then played like any other score. A PDF exported from notation software is read from its engraved glyphs and staff lines. A scan or photo is read with optical music recognition, which works best on clean printed notation. Conversion can miss notes, rhythms, or lyrics, so check the result against the original page. Handwriting, photos, and dense scans are less reliable.

If you have MusicXML, that is still the better source. MuseScore, Finale, Sibelius, Dorico, and similar editors can export MusicXML or MIDI.

Useful places to look for files:

- [MuseScore.com](https://musescore.com): MusicXML and MIDI. Public-domain scores can be downloaded with a free account.
- [OpenScore](https://fourscoreandmore.org/openscore/): public-domain MusicXML for songs and string quartets, with no account required.
- [Hymnary.org](https://hymnary.org): hymn tunes with MusicXML and MIDI.
- [Mutopia Project](https://www.mutopiaproject.org): public-domain MIDI files.
- [Classical Piano MIDI Page](http://piano-midi.de): classical piano MIDI.
- [IMSLP](https://imslp.org): public-domain scores. Most files are PDFs; some works also include MusicXML or MIDI.

The repository includes two small samples: `public/samples/ode-to-joy.musicxml` and `public/samples/c-major-scale.mid`. Piano playback uses the Salamander MP3 roots in `public/piano/`.

## Requirements

- [Node.js](https://nodejs.org/) 20.9 or later
- npm (included with Node.js)
- Git
- Network access the first time you prepare PDF conversion assets

The app runs on Windows, macOS, and Linux. A current Chrome, Edge, Firefox, or Safari browser is enough to use it.

## Clone and run

```bash
git clone <repository-url>
cd sheet-music-player
npm install
npm run prepare-omr
npm run dev
```

Replace `<repository-url>` with this repository's clone URL.

`npm install` installs the JavaScript dependencies from `package-lock.json`.

`npm run prepare-omr` copies the PDF.js and ONNX Runtime browser files into `public/`, downloads the optical music recognition models, and downloads the engraved-PDF conversion tools (Pyodide, PyMuPDF, and ungrave). The recognition models are about 190 MB and the engraved-PDF tools are about 35 MB. Those generated files stay out of git and are recreated by the prepare script.

`npm run dev` and `npm run build` run the same prepare step automatically, so after the first successful prepare you can usually start with `npm run dev`.

Open [http://localhost:3000](http://localhost:3000). Use **Open file**, or try the MusicXML and MIDI samples from the menu.

## What Git stores

Commit the application source, lockfile, piano samples, sample scores, and the small engraved-PDF worker files in `public/ungrave/` (`app.py`, `worker.js`, and `config.json`).

Do not commit:

- `node_modules/`
- `.next/` and `out/`
- downloaded recognition models in `public/models/`
- copied PDF.js and ONNX Runtime files in `public/pdfjs/`, `public/pdf.worker.min.mjs`, and `public/ort/`
- downloaded Pyodide and wheel files in `public/ungrave/pyodide/` and `public/ungrave/wheels/`

`.gitignore` already excludes those generated paths.

## Build for hosting

```bash
npm run build
```

The static site is written to `out/`. Serve that folder with any static host. The recognition models, engraved-PDF tools, and runtime files must be present in `public/` before the build so they are copied into `out/`. `npm run build` prepares them if they are missing.

To preview the production build locally:

```bash
npx serve out
```

## Useful scripts

| Command | What it does |
| --- | --- |
| `npm install` | Install dependencies |
| `npm run prepare-omr` | Download and copy PDF conversion assets into `public/` |
| `npm run dev` | Start the local dev server at http://localhost:3000 |
| `npm run build` | Create the static site in `out/` |
| `npm run lint` | Run ESLint |

## Current limits

- When a MusicXML score has a piano part plus a vocal part, playback uses the piano by default. Turn on **Vocal melody** to hear the vocal line as well, using a separate sustained tone. The full score is still displayed.
- Repeats, jumps, and most ornaments follow OpenSheetMusicDisplay's reading of the file, but playback is a first-pass piano rendering rather than a full engraved performance.
- MIDI channel 10 percussion is skipped.
- Pedal cues follow MusicXML pedal marks, una corda / tre corde text, damper, soft, and sostenuto playback marks, and MIDI sustain, sostenuto, and soft-pedal controllers. Choose a matching pedal setup in Settings: none, sustain only, two pedals, or three pedals. Scores without pedal markings leave the on-screen pedals up.
- Playback uses Salamander Grand Piano samples by Alexander Holm, licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). Nearby keys are resampled from recordings spaced in minor thirds. See `public/piano/ATTRIBUTION.md`.
- Engraved PDFs from notation software are converted with [ungrave](https://github.com/jhenin/ungrave), licensed under GPL-3.0. ungrave does not currently read chord symbols as MusicXML harmony, and some rhythms or ornaments can still be misread.
- Scanned or photographed PDFs are converted with [homr](https://github.com/liebharc/homr) through [homr-web](https://github.com/jymen/homr-web), licensed under AGPL-3.0. The homr recognition weights are [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Chord and title reading uses RapidOCR models under Apache 2.0. The first scanned PDF load downloads those models in the browser.
