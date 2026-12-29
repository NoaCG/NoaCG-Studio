function build() {
  el('who').textContent = (rowsOf('f1', 1)[0] || [])[wearSide('f2') - 1] || '';
  one('word').classList.toggle('is-alone', !val('who'));
}
