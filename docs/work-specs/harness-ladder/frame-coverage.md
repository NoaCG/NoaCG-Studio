# Evidence for reviewed hand-ins (#3433)

A verdict can be recorded for a frame that the session never opened. The harness
already measures frame reads. Use that measurement when accepting a delivery.

For sessions that require a review, write the opened and reviewed counts and
final outcome to hand-in.md beside cell.json. Keep the original session output
for inspection. Use the same outcome in the cell and ledger.

- A complete review keeps a delivery eligible. An unchanged frame can count
  under the existing rules for earlier reads.
- A missing review or any frame without a recorded read blocks delivery.
  Report unavailable evidence explicitly when there is no review.
- Preserve earlier failures and refusals. Leave runs without a review requirement
  and historical results alone.

Opening a frame does not prove that the graphic looks right. Visual judgment,
the recording command and the graphic skill are outside this change.
