The sources of News Desk. The pack build runs `assemble.mjs`, which writes the ten graphics from `graphics.mjs`, `common.*`, `clock.js`, `start.js`, `end.js` and each graphic's own part. The animation code comes from `src/templates/shared/animRuntime.ts` at that moment. The written folders are not in git.

Everything grows out of the edge of the picture, and every graphic has its own place, so all but the opening can stand side by side: place and channel at the top, headline or name on the left, stories, map or quote on the right, breaking news and the ticker below. They keep out of each other's way when the size of all of them is changed together. One exception: eight very long stories make their column wider, and then it can reach a headline.

As the set comes, a Take replaces what was there: the opening, the headline, the name, the stories, the map, the quote and the breaking news share layer 20. The ticker, the place and the channel stay up on layers of their own. So breaking news takes off the headline or the map, and the next name takes off breaking news. To show two of them side by side, give one of them a higher layer in Studio.

`map-data.js` holds the coasts, lakes and borders of the world, from Natural Earth 1:50m (public domain, naturalearthdata.com). `map.py` writes it and says which downloads it needs. Borders that Natural Earth calls disputed, a line of control or not settled are drawn dotted. The map can also show a picture of your own.

The names, news and the channel are invented. The typefaces are Source Serif 4 and IBM Plex Sans from `public/fonts`.
