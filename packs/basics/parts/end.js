// The words stay under the logo when there is one, and in the picture when there is none.
function basicsAfter(root) {
  var logo = root.querySelector('.end-logo');
  basicsStay(root.querySelector('.end-words'), logo.offsetHeight ? 1080 - 400 - logo.offsetHeight - 36 : 590);
}
