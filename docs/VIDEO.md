# Design language

The page, the report, the Mac app, the iPhone app and the video are one product. This file is what they share. The numbers come from the code: `src/site/style.ts`, `src/site/scenes.ts`, `src/report/lights.ts`. The video script is in [DEMO.md](DEMO.md).

**In one line:** a Mac at night, with 505 lights and a crew that keeps getting up.

**Words to keep in mind while editing:** night to morning. One light, one bug. Out of the notch. True black. Outlines mean dead. Warm, then white. Things rest, then move. One idea on screen. Dry. Nothing invented.

## The five ideas

1. **One light is one bug.** 505 of them, always in the order of the file, always the same field: 46 columns and 11 rows, upright on a phone. The lights are the picture, the chart and the logo. There are no icons and no illustrations.
2. **Everything comes out of the notch.** The app lives there: six newest lights on the left, the count on the right. The phone does the same with the Dynamic Island.
3. **The crew dies in outlines.** Lit lights become rings, the count becomes a timer, and then the same lights come back in the same places. Nothing flashes, nothing turns red, nothing shakes.
4. **Night is dark, the morning is light.** Everything until 06:00 is on the dark ground. The morning report, the recount and the ending are on the light one. The change happens once.
5. **What went wrong is said first,** in the same calm voice as the rest.

## Colour

| Name | Value | Only for |
|---|---|---|
| Black | `#000000` | the notch, the panel, device screens |
| Night | `#17181b` | the ground until 06:00 |
| Morning | `#f4f5f7` | the ground from 06:00 |
| Caught | `#ffffff` | a bug that is caught |
| Just caught | `#ffc470` | the first 0.4 s of a new light, then it cools to white |
| Needs you | `#ffab2e` | a bug that needs a person. Nothing else is amber |
| Still open | `#303034` | a bug nobody caught |
| Not judged yet | `#808087` | planted bugs before we know |
| Text | `#f3f4f6` on night, `#16181c` on morning | |
| Quiet text | `#a0a6af` on night, `#565d67` on morning | the second line |

No gradients, no glow, no glass, no shadows, no grain.

## Type

- SF Pro, the system font. SF Mono for code and commands only.
- Headline: weight 680, letter spacing -3.4 %, line height 1.04, sentence case. It ends with a full stop.
- Second line: regular weight, quiet colour, at most two lines.
- Numbers use tabular digits, so they count without shaking.
- No capitals for labels, no line above a headline, no coloured word inside one.

At 1920 × 1080: headline 84 to 96 px, second line 34 px, notch and menu bar 26 px, code 30 px or more.

## The pen

Handwriting explains what a picture cannot say by itself: that the notch on the page stands for the real one, what a dot is, what a step means.

- Colour `#ffc470`, the colour of a light that just came on. Nothing else is written in it.
- Typeface: Bradley Hand, bold. Lines are 2.6 px wide with round ends, a little uneven.
- One arrow for each note, and it points at the thing. At most two notes on a screen.
- The lights come first. The arrow draws itself in 0.55 s, then the words are there.
- Short and plain, as if somebody leaned over and said it. Never a number, never a claim.

## Layout

- The frame is a Mac screen. The menu bar runs along the top with the notch in the middle and the time of the night on the right, `00:00` to `06:00`.
- One picture and one sentence per shot. Picture in the upper half, words below it, centred.
- At least 100 px of empty ground on every side.
- Round corners like the hardware: 34 px on the panel, 11 px on the notch.
- Real recordings sit in a plain device frame: black bezel, flat grey edge, no reflection.

## Motion

| What | How |
|---|---|
| The panel opens | width: spring, response 0.52 s, damping 0.78. Height: 0.58 s, 0.80. It goes a little too far and settles |
| Lights pour out | spring 0.50 s, 0.86. The near ones leave first, spread over 0.5 s |
| Text follows | it fades in after the lights have gone past, 0.3 s |
| A light comes on | 35 % larger and warm, cool and white after 0.4 s |
| The crew dies | filled to outline in 0.09 s, held, and back. The timer counts the real 31 seconds |
| The six checks | two bars part before the light arrives. Check 4 stays shut, and the light bounces back 14 px |
| Between two ideas | the words leave, the lights move, the new words arrive. Never both at once |
| Everything else | `cubic-bezier(.23, 1, .32, 1)`, 0.2 to 0.4 s |

Between two shots the lights carry over: the last frame's field is the first frame of the next. Otherwise a hard cut. No wipes, no zooms, no fades to black, no motion blur, no camera shake.

## Voice

Short sentences, plain words, a little dry. Numbers instead of adjectives. The headline says what happened, the second line says why it matters.

- Yes: "Your tests pass. These bugs got through anyway." "Check 4 says no." "Every light is where it was." "168 bugs can't come back."
- No: exclamation marks, emoji, "powerful", "seamless", "next-gen", questions to the viewer.

## Honest on screen

- Practice crew: say "practice crew" on screen the whole time.
- Sped up: say so, with the factor.
- The phone runs in a simulator. It reads the report when it is opened and does not sync overnight.
- 168 is what the crew caught that night. 355 is what its tests catch, counted the next day. Never mix the two.
- Not in any shot: fork PR 86 and the bug on line 33.

## Sound

- The voice is close and calm, with room around it. Nobody talks over the pour: four seconds without voice.
- If there is music, one quiet piece without drums, 18 dB or more below the voice.
- One soft tick when a light comes on, at most a few per second. Silence while the crew is dead. That silence is the effect.

## The video on this language

| Script | Ground | Picture |
|---|---|---|
| Hook | night | the deleted line, large, in SF Mono. Then `1998 passing` |
| 2,023 bugs | night | the page: 2,023 dots, 1,518 leave, 505 gather into the field |
| Tirion builds | night | the Tirion recording in a plain window, "8× speed" in the menu bar |
| The crew works | night | the page: one light, six checks, back at check 4, through the second time |
| Pull the plug | night | the practice crew, full frame. The notch does the talking |
| The log | night | one command, one line of output, large |
| The morning | morning | the lid opens, the lights pour out. No voice |
| The report | morning | Mac and iPhone recordings, then the recount: 168 becomes 355 |
| Ending | morning | the finished field, "168 bugs can't come back.", the address |

The page can be recorded directly: at 1920 × 1080 it is already in this language, and every scene follows the scroll position, so a slow and even scroll is a camera move.
