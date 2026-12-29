---
name: update-screenshot
description: Use when updating or regenerating docs/screenshot.png, capturing a preview screenshot of Portfolio Insights for README.md, or attaching before/after UI screenshots to a pull request in this repository.
---

# Update README Screenshot

Regenerate `docs/screenshot.png` from the real `AttributionPage` component (`src/pages/attribution-page.tsx`) using deterministic multi-currency sample data, without adding preview tooling or extra dependencies to the addon bundle.

## When to Use

- Updating `docs/screenshot.png` after UI/UX changes to `AttributionPage`
- Capturing before/after screenshots to attach to a pull request
- Verifying visual layout when Wealthfolio is not running locally

## Procedure

### 1. Copy the reusable preview harness to a temporary directory

Never build directly inside `.agents/skills/update-screenshot/preview/` so the repo stays clean.

```bash
REPO_ROOT="$(git rev-parse --show-toplevel)"
PREVIEW_DIR="$(mktemp -d /tmp/portfolio-insights-preview.XXXXXX)"
cp -r "$REPO_ROOT/.agents/skills/update-screenshot/preview/." "$PREVIEW_DIR/"
ln -sfn "$REPO_ROOT/node_modules" "$PREVIEW_DIR/node_modules"
```

### 2. Sync any newly added Tailwind classes

If `src/pages/attribution-page.tsx` introduced new Tailwind utility classes that are not in `preview/styles.css`, add them to `"$PREVIEW_DIR/styles.css"` (and back to `.agents/skills/update-screenshot/preview/styles.css` if reusable). Because the addon ships no CSS (Wealthfolio supplies Tailwind at runtime), the preview harness uses a lightweight static stylesheet.

### 3. Build and serve the preview

```bash
REPO_ROOT="$REPO_ROOT" "$REPO_ROOT/node_modules/.bin/vite" build --config "$PREVIEW_DIR/vite.config.ts"
python3 -m http.server 4179 --bind 127.0.0.1 --directory "$PREVIEW_DIR/dist"
```

Start the HTTP server as a background/daemon process and stop it once the screenshot is saved.

> **Why build first instead of running `vite dev`?** Building avoids ESM/CJS resolution quirks when Vite runs from a temp directory outside the repo root, and ensures Recharts renders cleanly on load.

### 4. Capture the screenshot in headless Chrome

Use the Chrome DevTools MCP tools (or Playwright if Chrome DevTools MCP is unavailable):

1. Open `http://127.0.0.1:4179` (`new_page`).
2. Resize viewport to `1440×1200` (`resize_page`).
3. Wait ~1.2s for React Query and Recharts animations to settle, then read `document.documentElement.scrollHeight` and verify there are no `[role="alert"]` errors (`evaluate_script`).
4. Resize viewport height to `scrollHeight + 5` (`resize_page`) and wait ~800ms for Recharts to repaint.
   - **Important:** Take a **viewport** screenshot (`fullPage: false`), not `fullPage: true`. Full-page screenshots in Chromium can clip or blank out animated Recharts SVGs on scrolled regions.
5. Visually inspect the captured image before saving:
   - No error/warning alerts, no `-0.00%` values, no overlapping toggle pills
   - Legend order reads `Price`, `FX`, `Income`
   - Chart X-axis fits tightly around the bars
   - `Total` row footer cell matches the rest of the footer row
6. Copy the PNG to `docs/screenshot.png` (never `assets/`, which `pnpm run bundle` zips into the addon archive).
7. Clean up the temporary server and `$PREVIEW_DIR`.

### 5. Update `README.md` dimensions

Check the exact image size and update the `<img>` tag in `README.md` to match:

```bash
file docs/screenshot.png
```

```html
<img
  width="1440"
  height="<ACTUAL_HEIGHT>"
  alt="Portfolio Insights preview showing FX attribution summary, contribution stacked bar chart, and holdings table with sample data"
  src="docs/screenshot.png"
/>
```

### 6. Verify before committing

```bash
pnpm run format:check
git status
```

## Common Mistakes

| Mistake                                            | Fix                                                                                  |
| -------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Saving screenshot to `assets/`                     | Save to `docs/screenshot.png` so `pnpm run bundle` excludes it from the release zip. |
| Using `fullPage: true` with Recharts               | Resize viewport height to `scrollHeight` and capture with `fullPage: false`.         |
| Hardcoding repo paths in `vite.config.ts`          | Always resolve via `process.env.REPO_ROOT`.                                          |
| Forgetting to update `height="..."` in `README.md` | Always check `file docs/screenshot.png` and keep `width`/`height` exact.             |
| Building inside `.agents/skills/.../preview/`      | Copy to a temp dir via `mktemp -d` and remove it after capture.                      |
