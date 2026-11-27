# Sim videos

Generates satisfying, beat-synced simulation videos for TikTok / Reels / Shorts:
1080×1920, 60fps, over a minute long, with a different arena, palette and motion for every seed.

Every bounce is planned to land **exactly on a beat, 8th or 16th note** of the track.
Rings break faster when the music gets louder, the swarm multiplies on the drop,
and the palette flips (for example soft ASMR pastel → full neon) when the drop hits.

## Formats

| Mode | What happens |
|---|---|
| `multiply` (default) | One ball bounces in a circle with a spinning obstacle (bracket, 2/3-blade fan, cross, bar, boxes). After the first catch it multiplies on the beat into tens of thousands of tiny particles that slosh like a fluid while the obstacle stirs them. A `count / target` counter with `+N` popups races past its target (turns red), RPM climbs, then the wall shatters and a big final count shows. |
| `eraser` | A ball bounces inside a glowing center circle with a big countdown (500–1000). Every bounce fires a jagged beam shaped by the song's spectrum that cuts through hundreds of thin rings, and rings are removed from the outside in, so the field visibly collapses toward the core at the end. Final shockwave, then a radial audio visualizer. |
| `escape` | "Will the ball escape 100 rings?" Tight follow-cam on one ball inside thick rainbow rings with staggered gaps; it escapes one ring at a time and chains through gaps on the drops. |
| `fill` | "Let it all go" style: cannons on rotating arms spray thousands of glowing particles into a circle; real physics piles them up until it's full, then the wall bursts. Spray pulses on the beat. With `--battle` it's two teams with a live % split, the lead swings with the music, and a winner is announced. |
| `swarm` (opt-in) | One ball breaks rings and every break spawns more balls; the swarm multiplies on the drop. |

`--mode random` mostly picks multiply, sometimes eraser, escape or fill.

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
| `--mode` | `multiply`, `eraser`, `escape`, `fill`, `swarm`, `random` |
| `--obstacle` | multiply only: `bracket fan3 fan2 cross bar boxes` |
| `--cta "FOLLOW FOR MORE"` | multiply: text on the final count card |
| `--label "@handle"` | multiply: text printed on fan blades |
| `--battle` / `--teams "PINK,BLUE"` | Fill mode team battle. Color names (PINK BLUE RED GREEN PURPLE YELLOW ORANGE CYAN GOLD MINT WHITE BLACK) set the team colors; any other names (countries, LIKE/FOLLOW) get a contrasting pair |
| `--palette` | A palette name, or a mood: `neon`, `asmr`, `luxe`, `random` |
| `--drop-palette` | Palette to flip to on drops. `auto` (default pairing), `none`, a name, or a mood |
| `--shape` | swarm only: `circle triangle square diamond pentagon hexagon octagon star star6 heart flower squircle gear blob random` |
| `--rings n` | Number of rings (eraser 500–1000, escape 50–100) |
| `--max-balls n` | Swarm size at the end (default 1000–2000) |
| `--hook "text"` | Top caption (default picks one per mode); `--hook` alone hides it |
| `--watermark "@handle"` | Small text under the counter |
| `--seed n` / `--batch n` | Reproducible variations |
| `--name`, `--out dir`, `--workers n`, `--silent`, `--preview` | |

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

