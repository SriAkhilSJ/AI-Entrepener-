# Accessibility Checklist (WCAG 2.1 AA)

## Per screen

| Screen | H1 | Landmarks | Key controls labelled | Focus | Notes |
|---|---|---|---|---|---|
| Portfolio | "Good evening, Sri." | aside, header, main | project rows, switch, More, New project | visible | weakest gate has a text label, not colour alone |
| Approvals | "Approvals" | aside, header, main | Approve, Edit, Reject per item | visible | caption and disclosure readable before decision |
| Project | project name | aside, header, main | tabs, Open, Reconnect, budget | visible | KPI values readable by screen reader |
| Content studio | "Content studio" | aside, header, main | Open per card | visible | previews carry a text format line |
| Business Brain | "It knows the business." | aside, header, main | ask input, send | visible | orb `aria-hidden`; signals have text values |
| Create a project | "Create a project" | dialog | mode, name, niche, model, connect | trapped | Escape closes; focus returns |
| Settings & controls | "Settings" | aside, header, main | autonomy, caps, providers, security, data | visible | utility view; every control labelled |

## WCAG checks

- **1.4.3 Contrast:** body text ≥ 4.5:1; large text ≥ 3:1; secondary text at 9–11px raised to 4.5:1 (`--muted-2` lightened).
- **1.4.4 Resize:** usable at 200% zoom; one-column layout at narrow widths.
- **1.4.11 Non-text contrast:** borders, focus rings and chart lines ≥ 3:1.
- **2.1.1 Keyboard:** every control reachable; no keyboard trap outside the modal/drawer.
- **2.1.2 No keyboard trap:** Escape closes modal and drawer.
- **2.4.3 Focus order:** logical; modal returns focus to its trigger.
- **2.4.7 Focus visible:** crimson outline on all controls; switch focus ring visible.
- **2.5.5 Target size:** touch targets ≥ 44px where practical; icon buttons 36–44px.
- **3.3.1 Error identification:** form errors named in text.
- **3.3.2 Labels:** every input has a label or `aria-label`.
- **4.1.2 Name, role, value:** tabs use `role=tab`/`aria-selected`; switch has a name; drawer has `aria-expanded`.
- **1.4.12 Text spacing:** no clipping with increased spacing.
- **2.3.3 Animation from interactions:** reduced-motion stops the orb, rings and waveform.
- **1.1.1 Non-text content:** charts have `role="img"` and a text label; decorative art is `aria-hidden`.

## Status without colour

Every status uses a dot **and** a word: Active, Paused, Working, Needs connection, Waiting. No meaning is carried by red or green alone.

## Testing

- axe-core on every screen.
- Keyboard-only pass through portfolio → Approvals → approve → project → reconnect.
- Reduced-motion pass.
- 200% zoom pass.
- Screen-reader smoke test for the approval decision and the Brain answer.
