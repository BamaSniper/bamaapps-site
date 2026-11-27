# BrickSwarm sim videos

Generates satisfying, beat-synced simulation videos for TikTok / Reels / Shorts:
1080×1920, 60fps, over a minute long, with a different arena, palette and motion for every seed.

Every bounce is planned to land **exactly on a beat, 8th or 16th note** of the track.
Rings break faster when the music gets louder, the swarm multiplies on the drop,
and the palette flips (for example soft ASMR pastel → full neon) when the drop hits.

## Formats

| Mode | What happens | On-screen |
|---|---|---|
| `swarm` | One ball breaks rings. Every ring it breaks spawns more balls, and on the drop the swarm multiplies (BrickSwarm's "one ball becomes a swarm") | `RINGS ↓` and `BALLS ↑` counters |
| `escape` | The camera follows one ball through rotating rings with gaps; it escapes one ring at a time, chaining through gaps during drops | big `RINGS LEFT` counter |

Each video ends with a "FREE / ESCAPED" finale and a 2.8s BrickSwarm end card (`--no-endcard` to drop it).

## Setup

Needs Node 18+ and ffmpeg.

```bash
cd _tools/sim-videos
npm install
```

## Making videos

```bash
# With a track: detects BPM, beats and drops, writes video + a silent copy + a cover image
node make-video.js --audio song.mp3 --start 30 --duration 66

# Pick the look
node make-video.js --audio song.mp3 --mode swarm --palette asmr --shape heart
node make-video.js --audio song.mp3 --mode escape --palette neon-synthwave --drop-palette none

# Five different variations in one go (seed, seed+1, ...)
node make-video.js --audio song.mp3 --batch 5 --seed 100

# Silent render on a BPM grid (add the sound inside TikTok afterwards)
node make-video.js --bpm 126 --offset 0.12 --duration 66 --drops "15-30,45-60"

# Fast low-res draft to check a look before the full render
node make-video.js --audio song.mp3 --preview

node make-video.js --list      # all palettes and shapes
node demo-track.js out/demo-128.wav   # royalty-free test track
```

Output goes to `out/`: `<name>.mp4` (with audio), `<name>_silent.mp4`, `<name>_cover.jpg` (frame just after the first drop).
A full 66s render takes about 4 minutes on 4 cores.

### Options

| Flag | Meaning |
|---|---|
| `--audio file` | Track to sync to (mp3/wav/m4a…) |
| `--start s` / `--duration s` | Which part of the track to use. Must be over 60s unless `--allow-short` |
| `--bpm n` / `--offset s` | Force tempo / first-beat time (if detection is off, or for silent renders) |
| `--drops "a-b,c-d"` | Drop sections in seconds, for silent renders |
| `--mode` | `swarm`, `escape`, `random` |
| `--palette` | A palette name, or a mood: `neon`, `asmr`, `luxe`, `random` |
| `--drop-palette` | Palette to flip to on drops. `auto` (default pairing), `none`, a name, or a mood |
| `--shape` | `circle triangle square diamond pentagon hexagon octagon star star6 heart flower squircle gear blob random` |
| `--rings n` | Number of rings (default varies 50–120) |
| `--max-balls n` | Swarm size at the end (default 1000–2000) |
| `--hook "text"` | Top caption (default picks one per mode); `--hook` alone hides it |
| `--watermark "@handle"` | Small text under the counter |
| `--seed n` / `--batch n` | Reproducible variations |
| `--name`, `--out dir`, `--workers n`, `--silent`, `--no-endcard`, `--preview` | |

## Color moods

- **Neon:** `neon-rainbow`, `neon-synthwave`, `neon-toxic`, `neon-sunset`, `neon-ice`, `neon-lava`, `neon-galaxy`, `neon-magenta`. Heavy bloom on black.
- **ASMR:** `asmr-pastel`, `asmr-cotton-candy`, `asmr-matcha`, `asmr-peach`, `asmr-lavender`, `asmr-ocean` (soft glow on dark), plus `asmr-cream` and `asmr-sorbet` (light backgrounds).
- **Luxe:** `mono-pearl`, `gold-luxe`, `holo`.

Each palette has a default drop pairing (ASMR palettes flip to a neon one), so a video can start calm and explode on the drop.

## Music and TikTok

- **Business accounts** can only use TikTok's Commercial Music Library. Trending DJ remixes will get muted.
- **Don't upload a copyrighted remix baked into the video.** Instead, use the song only to drive the sync:
  render with `--audio`, upload the `_silent.mp4`, then add the same sound in TikTok's editor and trim it to the
  same start point (`--start`). The beats line up because the timing came from that exact audio.
- Royalty-free / licensed tracks (or a DJ who has given permission) can be posted with the audio version directly.

Bio / pinned comment link: `bamaappsllc.com/brickswarm?s=tiktok&m=sim`. It is passed to Play Console as the referrer, so installs from these videos can be counted.
