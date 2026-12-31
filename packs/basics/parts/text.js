// More words than the box holds at its smallest letters: it gets wider, then fits again.
function basicsAfter(root) {
  var words = document.getElementById('f1');
  if (words.offsetHeight > 800 || parseFloat(getComputedStyle(words).fontSize) < 30) {
    root.classList.add('is-wide');
    basicsOver = [];
    basicsFit(document.getElementById('f0'));
    basicsFit(words);
  }
  basicsStay(root.querySelector('.text-box'), 920);
}
function basicsBefore(root) { root.classList.remove('is-wide'); }
