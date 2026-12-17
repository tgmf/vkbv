# Art and audio brief

Two looks, at two times (Tagir, 2026-12-17):

- **The alpha look** (§A): a real 3D scene in the style of Untitled Goose Game, built
  from code in M8.6. It replaces the graybox for Tagir's testing and content writing
  and for the Gate A playtests. Decided; nothing to supply.
- **The public look** (§1–§6): the dressed demo of M9. Open. Tagir fills these sections
  in after Gate A; M9 does not start until every one has content.

## A. The alpha look (M8.6)

**Reference: Untitled Goose Game** (House House, 2019). Borrow its rules, not its
assets: a calm, sunny, pastel little town seen from above, where the comedy comes from
timing and deadpan, never from the art winking at the player. It fits the writing
guidelines ("play the absurd straight").

**Rules**
- **Real 3D, real light.** Low-poly geometry in flat vertex colours, no textures, no
  outlines. One sun with soft real-time shadows that every building, prop and cat casts
  and receives; a cool sky light, so shadows go blue-grey, never black; ambient
  occlusion where walls meet the ground and in corners.
- **Simple, chunky shapes.** Doors, crates, kettles, benches and the boat read at a
  glance from their silhouette; fewer, bigger details.
- **Built from code.** Buildings, roofs, paths, the boat and the props are generated
  from the map and a small scenery file (M8.6), so a place added in content appears
  already styled. No modelling tool, no artist.
- **Cats are simple 3D figures**: a rounded body, a head, two ears, a tail, in their
  `look` colours, with their accessories (glasses, scarf, hard hat, long whiskers) as
  simple shapes. Faces nearly empty: two dot eyes. They act with posture, ears and tail.
- **Comedic timing over smoothness.** A small bounce when walking, squash on stopping,
  holds: a cat stopping dead and slowly turning its head is the main joke format.
- **Glow only for magic.** Bloom picks up only the ghosts, the lure's glowing cat and
  the Gaze ring. Nothing else in the world glows.
- **The clock is visible.** The sun moves with the time of day: long cool shadows at
  dawn, short ones at noon, warm low light in the evening, dim blue light at night.
- **Rain is a second mood.** Cooler, darker, greyer colours; short streaks; puddles with
  ring ripples; surfaces darken as they get wet; the sun dims and shadows soften.
- **Diorama, optionally.** A slight tilt-shift blur at the top and bottom of the view,
  behind a knob, off by default.

**Fog, lantern and ghosts** keep the rules of `06` §2 and are dressed as follows:
- **Fog:** everything outside the lanterns is blurred and washed toward a pale paper
  colour (about 60% toward `paper`, saturation halved), like a page not yet coloured
  in. Shapes stay readable; nothing is hidden by darkness.
- **Lantern:** full colour and sharp inside; its edge is a thin, slightly wobbly pencil
  line at low opacity with a short fade outside it. It is not a light source.
- **Ghosts:** see-through copies of the cat's 3D figure in `ghost`, with no face and
  additive glow, opacity by probability. A collapse is a short settle: the ghost snaps
  to the cat's real colours with a small squash; with reduced motion, a crossfade.

**World palette** (sRGB hex; render-side data, `src/render/scene/palette.ts`). The
base value is the vertex colour; the shade value is where the lighting should land on a
face in shadow at noon. The renderer blends the sunny set toward the rain set by P(rain)
at the playhead.

| Key | Sunny | Shade | Rain | Rain shade |
| --- | --- | --- | --- | --- |
| grass | `#a9c97e` | `#8db065` | `#8aa585` | `#728d70` |
| path | `#e4dccb` | `#cbc1ab` | `#b9b8b1` | `#9e9d97` |
| plaster | `#f2e9d7` | `#ddd0b8` | `#cfcfc8` | `#b3b3ad` |
| roof | `#d98a6b` | `#bd6f53` | `#a9776a` | `#8d6155` |
| wood | `#b98f66` | `#9a7350` | `#8f7a64` | `#77644f` |
| sand | `#eedcab` | `#d8c28c` | `#c4bb9c` | `#aaa283` |
| sea | `#8cc6ca` | `#66a7b2` | `#6f9aa6` | `#557f8d` |
| backdrop | `#eef2e6` | | `#c9d0d3` | |

| Key | Value | Use |
| --- | --- | --- |
| shadow tint | `#3e4a66` | the sky light's colour in shadow |
| ghost | `#b8c6f2` | ghosts |
| glow | `#ffe7a3` | the lure's glowing cat, Gaze |
| paper | `#f8f3e8` | what the fog washes toward |
| ink | `#3a3834` | eyes, the lantern's edge line |

Rain changes only the world colours; the magic colours stay, so the glow reads even
stronger in the rain. The interface gets the same notebook-paper look (M8.7: paper,
ink, Marti's scarf red for selection and the playhead).

## Public look (M9): open

Everything below is for the dressed public demo and waits for the pipeline test and
the animator. The alpha look is a starting point, not a commitment.

## 1. Character pipeline
Chosen after the pipeline test: `Spine` | `Rive` | fallback: cut-out stills with
drive-driven ears and tails (decided 2026-11-20 as the public-look fallback), or the
alpha's 3D figures, restyled. The test runs inside M8.6's scene renderer
(three.js `WebGPURenderer`), not standalone.
Runtime package and version, if any:
Weakest target machine for the 60 fps check:

## 2. Assets
For each: key, file name, pixel size, anchor point.
- Places: Marti's flat (study, kitchen, window nook, hall, door), the town streets and
  buildings of `map.json`, the beach with the boat and the chain
- Characters: every cat in `cast.json` that stays in the final Chapter 1 cast; at
  least Marti, Rokko, the tea keeper and the road crew
- Actions each character needs: idle, walk, and every interrupt action and activity
  the content uses (list them with `npm run content:check -- --actions`)
- Drive-driven layers: ears, tail, posture states
- Ghost and lantern treatment: how possibilities and the lantern of certainty look
- Objects: the 15 in `objects.json`
- Card faces: six cards; two powers (lure, Gaze)
- Teaser and end-screen art
- Icons: activities, charge, powers, pins

## 3. Type and colour
Fonts and licences (both need full Cyrillic):
Palette (as CSS custom property values):

## 4. Audio
Rain ambience, interface sounds, strike cue, optional theme. File names and licences:

## 5. Text
Final English and Russian for every line. The slice's lines in
`src/content/data/ch1/text/` are placeholders: replace or approve each. Also every
`[[TODO writer: …]]` key (list them with `npm run content:check -- --todos`).

## 6. Load budget for the dressed build
Total download size target:
