# What `validate` says about a graphic that uses WebGL

Run on 2026-12-12 with `@noacg/cli` 0.13.0 against noacg.studio, on Windows 10 with Chrome.

1. `noacg scaffold --fields "Title:text=Shader test" --name "GL probe" --out ./gl`
2. Added to `gl/gl_probe.html`, before `</body>`: a 640 by 360 `<canvas>` and a script that
   asks for `canvas.getContext('webgl')`, compiles one vertex and one fragment shader and
   draws a full-canvas quad on every animation frame.
3. `noacg validate ./gl --json`

Result: `ok: true`, 0 errors, 0 warnings. The headline is "Renders on every supported playout
engine." and each of the eight engines has `"verdict": "fine", "missing": []`:

| Engine | Chromium |
|---|---|
| CasparCG 2.3.x | 71 |
| OBS Studio 30.x | 103 |
| vMix 27+ | 115 |
| CasparCG 2.4.x (the supported floor) | 117 |
| OBS Studio 31.x and 32.x | 127 |
| CasparCG 2.5.x | 142 |
| OBS Studio 33.x | 150 |
| A current browser | any |

4. `noacg screenshot ./gl --state onair --background light --out ./gl-onair.png` wrote a frame
   with the shader's gradient drawn in the canvas, so the CLI's own browser does run WebGL on
   this machine.

The verdict comes from a scan of CSS and JS syntax by Chromium version
(`src/validation/engineSupport.ts`). Nothing in it, or in the bench, looks for a graphics-card
context. Not run: the same graphic in a real CasparCG, OBS or vMix.
