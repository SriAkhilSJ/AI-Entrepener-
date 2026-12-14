# Design System Mapping

## Tokens

| Token | Value | Use |
|---|---|---|
| `--bg` | `#080708` | page charcoal |
| `--panel` | `#141113` | panels |
| `--line` | `#2b2024` | borders |
| `--text` | `#f3eded` | primary text |
| `--muted` | `#a89ba0` | secondary text |
| `--muted-2` | `#8a7c82` | tertiary text; ≥ 4.5:1 at 9–11px |
| `--crimson` | `#ff2e4d` | action, attention, glow |
| `--crimson-2` | `#ff7086` | hover / secondary accent |
| `--deep-red` | `#7a0f1a` | gradients, depth |
| `--blood` | `#a31424` | pressed / dark gradient |
| `--bone` | `#efe4d2` | money numerals |
| `--champagne` | `#d8b98a` | positive delta |
| `--gold` | `#c9a96a` | hairlines, eyebrows, small labels |
| `--green` | `#5fe0a0` | confirmed / positive state |
| `--radius` | 16px | panels |
| `--display` | Cormorant Garamond | **headings only** — never numerals |
| `--sans` | Inter | body |
| `--mono` | JetBrains Mono | tables, telemetry |

## Type scale

| Role | Size | Face |
|---|---|---|
| H1 | 38–46px | Cormorant, 500 |
| H2 / section | 11px uppercase, .16em | Inter, 600 |
| Body | 12–13px | Inter |
| KPI value / financial | 30–34px, tabular lining | Inter, 600 |
| Table | 12px, tabular | Mono / Inter |
| Eyebrow | 9px, .3em | Inter, gold |

**Cormorant Garamond is for editorial/display headings only.** Body text, controls, tables and every financial metric use Inter (or JetBrains Mono for tabular data). Numbers are never set in the display serif.
| Eyebrow | 9px, .3em | Inter, gold |

## Components

| Component | Notes |
|---|---|
| Button | primary (crimson gradient), ghost, icon; never wraps |
| Panel | 1px border, inset highlight, 24px shadow |
| KPI card | icon + uppercase label + **sans** value + delta |
| Project row | thumb, name, followers, tags, sparkline, revenue, toggle, More |
| Approval card | thumb, caption preview, `#ad`, price/link, Approve/Edit/Reject |
| Queue table | reach, clicks, sales, revenue, tabular |
| Switch | 38×22, crimson when on, visible focus |
| Tabs | `role=tab`, underline active |
| Brain orb | crimson radial + rings; `aria-hidden`; reduced-motion off |
| Modal | focus trap, Escape, scrim |
| Toast | bottom-right, status live |

## Content rendering mapping

| Need | Preferred | Guaranteed fallback |
|---|---|---|
| Carousel / image | Canva template + export | local renderer (SVG → PNG) |
| Reel | Canva video template MP4 | local renderer (frames + timed text + audio) |
| Generated video | Gemini Omni 1.2 Flash (budget-approved) | not required; template path stands |
| Caption | model | template text |
| Thumbnail | Canva asset | local gradient + text |

Canva is conditional on OAuth, API entitlement and export testing. **Local rendering is the guaranteed path** (AT38). A provider switch is configuration, not a code change (NFR11).

## Iconography and imagery

- Inline SVG icons only; no icon font.
- Project thumbnails are gradient tiles with initials; no external images.
- Charts are inline SVG with `role="img"` and a text label.

## Density and spacing

- 26px outer padding; 14–18px gaps; 12–16px card padding.
- 8px base unit; 4/8/12/16/24/32 scale.
- No decorative animation on data; motion only on the Brain core and hovers.
