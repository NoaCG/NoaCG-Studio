The sources of Evening Talk. The pack build runs `assemble.mjs`, which writes the graphics from `graphics.mjs` (fields and movement), `common.css`, `common.js` and each graphic's own page, styles and, for the guest card and the list, code. The written folders are not in git.

`runtime.js` is NoaCG's own template code, as `noacg scaffold` writes it, with the places for the set's code and movement marked `SET_CODE` and `ANIMATION`. The movement is ordinary animation data, so position, way in, way out and speed can be changed under Tune.

The three colours and the typeface stand at the top of `common.css`, the same in every graphic. The show, the people and the places are invented. The letters are Playfair Display, from `public/fonts`.
