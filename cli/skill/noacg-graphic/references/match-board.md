# Tournament control boards

An editable NoaCG tournament graphic can carry its own choice of matches, labels and dependencies. Put one JSON declaration in the editable JS source on its own line. The choices use ordinary editable result fields so other controllers can also set them.

```js
// @noacg-dashboard {"version":1,"title":"Finals desk","matches":[["Upper semi 1","f4","f0","f1"],["Upper semi 2","f5","f2","f3"],["Upper final","f6","W1","W2"],["Lower semi","f7","L1","L2"],["Lower final","f8","L3","W4"],["Grand final","f9","W3","W5"],["Final reset","f10","W3","W5","6B"]]}
```

Each row specifies a label, a unique editable result field, two team sources and optionally a condition. Team sources are team field IDs, or W and L followed by an earlier match number counting from 1. A condition such as 6B requires side B to win match 6. Use up to 32 matches.

Declare each result as a string that accepts empty for pending, A for the first team and B for the second. Start empty. Use the same relationships in the graphic's update logic so results restore on reload. Ignore unresolved results. Test both outcomes and correct an earlier result. Changes to a decided match must invalidate all dependent results. For an external host send those cleared fields with the correction. The board is a NoaCG feature, and OGraf hosts receive the fields.
