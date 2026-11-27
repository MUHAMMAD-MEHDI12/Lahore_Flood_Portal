# Deploying to GitHub Pages

The build is configured so that **nothing needs changing** — `base` is `./` and routing
uses `HashRouter`, so the same `dist/` works at a domain root, inside a project path like
`https://you.github.io/lahore-flood-atlas/`, or from any static server.

---

## One-time setup

### 1. Create the repository

On GitHub, create a new **public** repository. `lahore-flood-atlas` is a good name — the
URL becomes `https://<your-username>.github.io/lahore-flood-atlas/`.

Do **not** tick "Add a README" — the project already has one.

### 2. Push the project

From the project folder:

```bash
git init
git add .
git commit -m "Lahore Flood Susceptibility Atlas — Phase 1"
git branch -M main
git remote add origin https://github.com/<your-username>/lahore-flood-atlas.git
git push -u origin main
```

### 3. Turn Pages on

In the repository: **Settings → Pages → Build and deployment → Source** → choose
**GitHub Actions**.

That is the whole setup. The workflow in `.github/workflows/deploy.yml` takes over.

---

## How deployment works from then on

Every push to `main` runs the workflow, which:

1. installs dependencies,
2. runs `npm run validate` — the data check,
3. runs `npm run test` — renders every page and re-derives the published figures,
4. runs `npm run build`,
5. publishes `dist/` to Pages.

**If validation or the tests fail, nothing is published.** A page with broken data never
goes live. Watch the run under the **Actions** tab; the first one takes two to three
minutes.

Your site then lives at:

```
https://<your-username>.github.io/lahore-flood-atlas/
```

---

## Deploying by hand instead

If you would rather not use Actions:

```bash
npm run check
npx gh-pages -d dist          # npm install -D gh-pages first
```

Then set **Settings → Pages → Source** to **Deploy from a branch**, branch `gh-pages`,
folder `/ (root)`.

---

## Other hosts

The output is plain static files, so any of these work with no changes:

| Host | What to do |
|---|---|
| **Netlify** | Connect the repo. Build command `npm run build`, publish directory `dist`. |
| **Vercel** | Connect the repo. It detects Vite automatically. |
| **Cloudflare Pages** | Build command `npm run build`, output directory `dist`. |
| **University web space** | Run `npm run build` and upload the contents of `dist/`. |

---

## Checks before you publish

```bash
npm run check
```

Then open the built site locally and click through it:

```bash
npm run preview
```

Specifically confirm:

- [ ] The depth map draws over Lahore, not in the sea — a wrong CRS puts it off West Africa.
- [ ] Every page loads without a red "Could not load this data" box.
- [ ] The rose **DEMO DATA** banner appears on River & Rainfall, Risk, Impact and
      Emergency Response.
- [ ] Emergency Response still shows `DEMO-000-0000`, not a real-looking number.
- [ ] A GeoJSON download opens correctly and carries its `metadata` block.
- [ ] The navigation collapses to a single column on a phone-width window.

---

## File sizes

`dist/` is about 4.2 MB, of which roughly 2.5 MB is JavaScript (MapLibre and ECharts) and
1.6 MB is data. Well inside the 1 GB GitHub Pages limit and the 100 MB per-file limit.

If you later add a large raster, do **not** commit a GeoTIFF over 100 MB. Convert it to a
Cloud Optimized GeoTIFF and host it elsewhere, or render it to a PNG overlay as
`scripts`-style preprocessing already does for the depth layer.

---

## Adding a backend later (not needed for Phase 1)

Phase 1 is deliberately static. If the project later needs live data or editing:

| Need | Approach |
|---|---|
| Spatial queries, large vector data | **PostGIS** behind a small API, or `pg_tileserv` for vector tiles |
| Live gauge and rainfall feeds | A scheduled job that writes the same JSON files this portal already reads — the interface needs no change |
| Large rasters | Cloud Optimized GeoTIFF on object storage, served through `titiler`, added as a MapLibre raster source |
| Admin login | Keep the public portal static; put editing behind a separate authenticated app that writes the data files |

The key point: because every figure lives in a data file with its own `source`,
`data_date` and `status`, a backend can be added by changing where those files come from,
without rewriting the interface.
