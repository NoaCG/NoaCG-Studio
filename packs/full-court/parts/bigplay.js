// Without a word only the plate with the team is left.
function build() { el('who').textContent = (rowsOf('f1', 1)[0] || [])[wearSide('f2') - 1] || ''; }
