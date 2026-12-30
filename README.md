# HeroForge Exporter

A simple tool to export models from [HeroForge](https://www.heroforge.com/) as STL files for 3D printing or GLB files for use in 3D applications.

STL is intended for 3D printing. GLB carries the current posed geometry, UV coordinates, available material colors, and readable image textures in a single file. Open GLB directly in Blender; Unity projects may need a glTF importer package. Export quality and texture availability depend on the data exposed by the current HeroForge page, so GLB may not exactly match the website preview.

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
5. A widget will appear in the bottom-left corner of the screen. Choose STL for printing or GLB for Blender/Unity, then export.

![HeroForge Exporter Widget](./ss.png)

## GLB export

The GLB file contains the posed model with:

- Painted colors
- Roughness, metalness and glow
- Normal maps and baked occlusion
- Eyes (sclera, iris and pupil)

The **Separate base** option only applies to STL. GLB files can be large because of the embedded textures: the more parts your character has, the bigger the file.

In Blender, use **File > Import > glTF 2.0**, then switch the viewport to **Material Preview** or **Rendered** to see the materials. Lighting and iris depth will not exactly match the HeroForge preview.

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
