function basicsText(id) { var el = document.getElementById(id); return el ? el.textContent.replace(/^\s+|\s+$/g, '') : ''; }
