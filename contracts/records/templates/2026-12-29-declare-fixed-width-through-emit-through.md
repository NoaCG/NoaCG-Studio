# templates/declare-fixed-width-through-emit-through

Rule: `templates/declare-fixed-width-through-emit-through`. Recorded 2026-12-29 on `noacg/project-thread-d4tj41` at d56cfba55.

Decided by Mirko 2026-12-29 (#5140): a panel is as tall as its current text needs, grows up to the room of its own example text, and only then does the text get smaller; the width stays fixed, quizzes included. It replaces the 2026-08-20 decision that a board never changes height. Reasoning and measurements: docs/FOOTPRINT_STABILITY.md.

Why a rule rather than a fix, a mechanism or a check: The runtime and its spec enforce it for existing designs; a new design still has to declare its width, and an author must know that the height is not theirs to pin.
