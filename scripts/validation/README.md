# Validation of the browser flood solver

`solver-vs-hecras.ts` runs the in-browser local-inertial solver (`src/sim/localInertial.ts`)
on real GEM-15 terrain tiles for a 9.5 × 10 km block of central Lahore (74.26–74.36 E,
31.44–31.53 N) with the S1 storm — 30 mm over 2 h on every cell, no losses, Manning's n
0.06 — and writes the depth grid. It was compared, cell for cell, with the HEC-RAS S1
water surface at 02:00 minus the 15 m ground, inside a 6.5 × 7 km inner window (a 1.5 km
border was dropped because no rain fell outside the block in the browser run).

| Measure | Browser solver | HEC-RAS S1 |
|---|---|---|
| Area deeper than 0.1 ft | 7.1 km² | 6.7 km² |
| Area deeper than 0.5 ft | 2.9 km² | 4.0 km² |
| Area deeper than 1 ft | 0.9 km² | 1.8 km² |
| Mean depth (rain was 3.00 cm) | 2.99 cm | 3.65 cm |
| Flooded cells in common (>0.1 ft, intersection / union) | 0.48 | |
| Depth correlation where either is wet | r = 0.64 | |
| Top-2% deepest cells shared | 57% | |

Reading: the two models flood the same places to a similar extent, but the browser
solver is shallower in the deepest hollows. Part of that is real: HEC-RAS also received
water running in from rain on the rest of the district (its mean depth exceeds the
rainfall), which the browser block did not. The rest is the difference between a 100 m
sub-grid mesh and a 16 m regular grid.

Mass balance on this run: 3 × 10⁻⁵ % error. Run time in Node: 147 s for 358,545 cells and
2,291 steps; a typical rain test (1.5 km area in a 4.9 km grid) takes about 4 s.

```bash
npx tsx scripts/validation/solver-vs-hecras.ts   # needs pngjs (dev dependency)
npx tsx scripts/validation/timing.ts
```
