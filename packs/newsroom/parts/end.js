// A reset clears every size that was set here.
if (typeof noacgResetGraphic === 'function') {
  (function (reset) { noacgResetGraphic = function () { reset.apply(this, arguments); deskDress(); }; })(noacgResetGraphic);
}
