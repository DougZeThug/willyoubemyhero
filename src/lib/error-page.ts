/**
 * The last resort, served by server.ts and start.ts when the app cannot render
 * at all.
 *
 * Self-contained on purpose: no Tailwind, no styles.css, no webfont. It renders
 * precisely when something upstream is already broken, so it asks the network
 * for nothing — Barlow Condensed is requested by name and quietly falls back to
 * whatever condensed face is on the device. The values are the same tokens
 * styles.css sets (--bg, --surface, --primary), inlined because there is no
 * stylesheet here to read them from.
 *
 * Copy is kept in sync with ErrorComponent in src/routes/__root.tsx — the two
 * cover the same failure from opposite sides of the render.
 */
export function renderErrorPage(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>This page didn't load</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <!-- --ink as hex, because a meta tag cannot read a custom property and
         browsers still want sRGB here. -->
    <meta name="theme-color" content="#0a0b1b" />
    <style>
      :root { color-scheme: dark; }
      body { font: 15px/1.5 system-ui, -apple-system, sans-serif; background: oklch(0.158 0.0337 279); color: oklch(0.983 0.00947 299); display: grid; place-items: center; min-height: 100vh; margin: 0; padding: 1.5rem; }
      .card { max-width: 28rem; width: 100%; text-align: center; padding: 1.5rem; background: oklch(0.225 0.0464 278); border: 1px solid oklch(0.375 0.0586 277); border-radius: 12px; }
      h1 { font-family: "Barlow Condensed", ui-sans-serif, system-ui, sans-serif; font-size: 2rem; line-height: 1; font-style: italic; font-weight: 900; text-transform: uppercase; letter-spacing: -0.015em; color: oklch(0.957 0.0531 89); margin: 0 0 0.5rem; }
      p { color: oklch(0.798 0.0324 282); margin: 0 0 1.5rem; }
      .actions { display: flex; gap: 0.5rem; justify-content: center; flex-wrap: wrap; }
      a, button { min-height: 44px; padding: 0 1.125rem; font: inherit; font-weight: 700; cursor: pointer; border-radius: 10px; text-decoration: none; display: inline-flex; align-items: center; justify-content: center; border: 1px solid transparent; }
      .primary { background: oklch(0.871 0.146 86); color: oklch(0.217 0.0475 311); box-shadow: inset 0 1.5px 0 oklch(0.962 0.0975 103), 0 3px 0 oklch(0.617 0.122 60); }
      .secondary { border-color: oklch(1 0 0 / 35%); background: oklch(0.269 0.0518 279); color: inherit; }
      :focus-visible { outline: 3px solid oklch(0.871 0.123 185); outline-offset: 2px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>This page didn't load</h1>
      <p>Something went wrong on our end. You can try refreshing or head back home.</p>
      <div class="actions">
        <button class="primary" onclick="location.reload()">Try again</button>
        <a class="secondary" href="/">Go home</a>
      </div>
    </div>
  </body>
</html>`;
}
