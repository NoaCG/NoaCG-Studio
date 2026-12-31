// The words stay under the logo when there is one, and in the picture when there is none.
function basicsAfter(root) {
  var logo = root.querySelector('.starting-soon-logo');
  basicsStay(root.querySelector('.starting-soon-words'), logo.offsetHeight ? 1080 - 470 - logo.offsetHeight - 36 : 530);
}
