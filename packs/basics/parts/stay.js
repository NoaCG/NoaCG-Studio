// Far more words than were meant for it: the longest part gets smaller until the whole stays in the picture.
function basicsStay(box, most) {
  var lines = box.querySelectorAll('[data-rows]');
  for (var n = 0; n < 200 && box.offsetHeight > most; n++) {
    var line = null;
    for (var i = 0; i < lines.length; i++) {
      if (parseFloat(getComputedStyle(lines[i]).fontSize) > 14 && (!line || lines[i].offsetHeight > line.offsetHeight)) line = lines[i];
    }
    if (!line) return;
    line.style.fontSize = parseFloat(getComputedStyle(line).fontSize) - 1 + 'px';
    if (basicsOver.indexOf(line.id) < 0) basicsOver.push(line.id);
  }
}
