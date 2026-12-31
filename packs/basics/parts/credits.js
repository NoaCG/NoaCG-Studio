// The list is read by NoaCG's own rules: "Camera: Kim Park, Jo Berg", "# HEADING", an empty line.
var creditsWas = null;
function creditsDraw(fresh) {
  var track = document.getElementById('credits-track');
  var part = function (name, inside) { return '<div class="credits-' + name + '">' + inside + '</div>'; };
  var html = parseCredits(document.getElementById('f0').textContent).map(function (section) {
    return part('page', section.map(function (one) {
      if (one.type !== 'group') return part(one.type === 'heading' ? 'heading' : 'entry', one.text);
      if (!one.names.length) return part('heading', one.role);
      return part('row', part('role', one.role) + part('names', '<span>' + one.names.join('</span><span>') + '</span>'));
    }).join(''));
  }).join('');
  var logo = pictureAddress(basicsText('f2'));
  var last = basicsText('f1');
  html += '<div class="credits-end' + (logo || last ? '' : ' is-empty') + '">' + (logo ? '<img src="' + escapeHtml(logo) + '" alt="" />' : '') + (last ? '<div>' + escapeHtml(last) + '</div>' : '') + '</div>';
  if (!fresh && html === creditsWas) return;
  creditsWas = html;
  track.innerHTML = html;
}
function basicsBefore() { creditsDraw(false); }
function basicsAfter() { creditsApplySpeed(); }
