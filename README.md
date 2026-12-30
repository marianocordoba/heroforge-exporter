# HeroForge Exporter

A simple tool to export models as STL files from [HeroForge](https://www.heroforge.com/).

The models exported by this tool aren't as detailed as the official HeroForge downloads, but they are good enough for basic 3D printing.

## How to use

1. Open [HeroForge](https://www.heroforge.com/) in your web browser.
2. Open the browser's developer console (usually F12 or right-click and select "Inspect").
3. Copy the following code and paste it into the console:

```javascript
(() => {
  const script = document.createElement('script');
  script.src = 'https://cdn.jsdelivr.net/gh/marianocordoba/heroforge-exporter@main/dist/hfe.js';
  document.head.appendChild(script);
})();
```

4. Press Enter to execute the code.
5. A widget will appear in the bottom-left corner of the screen. Use it to export your model.

![HeroForge Exporter Widget](./ss.png)

## STL surface detail

Fine details (engravings, leaves, fabric) only exist in HeroForge's normal maps, not in its meshes. Set **Surface detail** to High to round the meshes and sculpt those details into the STL. The export can take half a minute, during which the page does not respond, and the file is much larger.

## Run locally

To test your own changes without publishing them:

1. Install the dependencies, build the script and serve it (`npm` works too):

```bash
bun install
bun run build
bun run preview
```

2. Open [HeroForge](https://www.heroforge.com/) and paste this code into the console, using the port shown by `preview`:

```javascript
(() => {
  const script = document.createElement('script');
  script.src = 'http://localhost:4173/hfe.js?v=' + Date.now();
  document.head.appendChild(script);
})();
```

If your browser asks to let the site access your local network or device, allow it.

After a change, run the build again, reload the HeroForge page and paste the code again. Use `preview` rather than `dev`: the dev server does not produce `hfe.js`.

## Disclaimer

- This tool is not affiliated with or endorsed by HeroForge. Please respect HeroForge's terms of service and intellectual property rights.

- The exporter code was written by Claude Opus 4.5 so I don't really know how it works.

- Pasting the code into the console is done at your own risk. Review the code before executing it.