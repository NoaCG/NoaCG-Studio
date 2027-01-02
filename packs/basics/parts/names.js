// The two share the width of the picture by what each needs: a short name leaves its room to a long one.
function basicsBefore(root) {
  var sides = root.querySelectorAll('.names-one');
  var lines = root.querySelectorAll('[data-rows]');
  for (var i = 0; i < lines.length; i++) {
    lines[i].style.fontSize = '';
    lines[i].parentNode.style.width = '';
    lines[i].parentNode.classList.remove('is-empty');
    lines[i].parentNode.parentNode.classList.remove('is-empty');
  }
  sides[0].style.maxWidth = sides[1].style.maxWidth = '';
  root.classList.add('is-free');
  var one = sides[0].offsetWidth + 1;
  var two = sides[1].offsetWidth + 1;
  root.classList.remove('is-free');
  var room = sides[0].parentNode.clientWidth - 80;
  sides[0].style.maxWidth = Math.max(room / 2, room - two) + 'px';
  sides[1].style.maxWidth = Math.max(room / 2, room - one) + 'px';
}
