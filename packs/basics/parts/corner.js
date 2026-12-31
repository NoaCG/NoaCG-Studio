// A logo keeps its plate without a word beside it, and stands in the middle of it.
function basicsAfter(root) {
  var logo = root.querySelector('.corner-logo');
  var alone = logo.nextElementSibling.classList.contains('is-empty');
  logo.firstElementChild.style.marginRight = alone ? '0' : '';
  if (logo.classList.contains('has-image')) logo.parentNode.classList.remove('is-empty');
}
