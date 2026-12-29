import { SVG_GROUP_TRACK_CSS } from '../../model/svgGroupTransform';

/** Original authoring bridge. Deliberately a literal script, not function.toString:
 * production minification cannot rewrite names captured by the sandbox.
 * Motion is evaluated by the template's bundled buildStepTimeline/GSAP interpreter.
 * No play/next/stop, machine events, timers or lifecycle callbacks are dispatched. */
export const foundationRuntime = String.raw`
(function () {
  'use strict';
  var config = window.__NOACG_EDITOR_CONFIG;
  var current = config.revision;
  var lastRequest = config.requestId;
  var timeline = null;
  var activeStep = -1;
  var inspected = false;
  var localTime = 0;
  var exiting = false;
  var looping = false;
  var initial = [];
  var initialMotion = {};
  var intervals = [];
  var longTasks = [];
  var lastFrame = 0;
  var waiting = 0;
  var initialized = false;
  var failed = false;
  var currentCss = null;
  var draftCopies = [];
  var groupChannels = ${JSON.stringify(SVG_GROUP_TRACK_CSS)};
  window.addEventListener('error', function (event) {
    failed = true;
    send('error', lastRequest, { message: event.message || 'Template runtime failed.' });
  });
  window.addEventListener('unhandledrejection', function (event) {
    failed = true;
    send('error', lastRequest, { message: String(event.reason) });
  });
  function send(kind, request, extra) {
    parent.postMessage(Object.assign({
      type: 'noacg-editor-foundation-v1', documentId: config.documentId,
      revision: current, generation: config.generation, requestId: request, kind: kind
    }, extra || {}), '*');
  }
  function valid(message) {
    return message && message.type === 'noacg-editor-foundation-v1' &&
      message.documentId === config.documentId && message.generation === config.generation &&
      Number.isSafeInteger(message.requestId) && message.requestId > lastRequest;
  }
  function resetPose() {
    if (timeline) timeline.kill();
    timeline = null;
    activeStep = -1;
    exiting = false;
    looping = false;
    if (typeof noacgClearLoopHolds === 'function') noacgClearLoopHolds();
    if (window.gsap) {
      gsap.globalTimeline.clear();
      initial.forEach(function (entry) {
        gsap.set(entry.element, { clearProps: 'all' });
        if (entry.style === null) entry.element.removeAttribute('style');
        else entry.element.setAttribute('style', entry.style);
        if (entry.element instanceof SVGElement) {
          if (entry.transform === null) entry.element.removeAttribute('transform');
          else entry.element.setAttribute('transform', entry.transform);
        }
      });
    }
  }
  function build(index) {
    var step = editorStep(index);
    // Cloning only this transient interpreter input leaves canonical source untouched.
    // Remove calls before building, not just during seek: no callback can fire at t=0.
    return buildStepTimeline(Object.assign({}, step, { calls: [], dynamics: [], loops: isOut(index) ? undefined : step.loops }));
  }
  function editorStep(index) {
    return NOACG_ANIM.steps[index] || (index === 1 && NOACG_ANIM.steps.length === 1 ? { duration: 0, ease: 'none', layers: {} } : null);
  }
  function isOut(index) { return index > 0 && index === NOACG_ANIM.steps.length - 1; }
  function cueSeconds(index) {
    var step = editorStep(index);
    return (typeof noacgAuthoredCueEnd === 'function' ? noacgAuthoredCueEnd(step, !isOut(index), NOACG_ANIM.speed) : step.duration) / NOACG_ANIM.speed;
  }
  function cssSvgPivotFor(adapter) {
    return !!adapter && adapter.cssSvgAnchor && !NOACG_ANIM.steps.some(function (step) {
      return Object.keys(step.layers[adapter.motionOwner] || {}).some(function (channel) {
        return /^(?:[xy]|[xy]Percent|scale(?:X|Y)?|rotation|skewX|skewY|transform)$/.test(channel);
      });
    });
  }
  function numericPose(element, adapter, style) {
    if (adapter && adapter.svgGroupPivot !== undefined) {
      var groupPose = { xPercent: 0, yPercent: 0, opacity: Number(style.opacity) };
      ['x', 'y', 'rotation', 'scaleX', 'scaleY'].forEach(function (property) {
        groupPose[property] = Number(style.getPropertyValue(groupChannels[property]));
      });
      return groupPose;
    }
    // Reading GSAP transform properties on a CSS-owned SVG pivot sets an inline origin and
    // takes over its reference box. This member has no GSAP transform channels to read.
    if (cssSvgPivotFor(adapter)) {
      return { x: 0, y: 0, xPercent: 0, yPercent: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: Number(style.opacity) };
    }
    var pose = {};
    ['x', 'y', 'xPercent', 'yPercent', 'scaleX', 'scaleY', 'rotation', 'opacity'].forEach(function (property) { pose[property] = Number(gsap.getProperty(element, property)); });
    return pose;
  }
  // The box xPercent and yPercent resolve against: the element's border box, in its own pixels, from
  // the computed size rather than offsetWidth/offsetHeight, which round to whole pixels.
  function percentBox(element, style) {
    if (element instanceof SVGElement) return undefined;
    var width = parseFloat(style.width), height = parseFloat(style.height);
    if (!(width >= 0 && height >= 0)) return [element.offsetWidth, element.offsetHeight];
    if (style.boxSizing === 'border-box') return [width, height];
    var edge = function (side) { return parseFloat(style.getPropertyValue('padding-' + side)) + parseFloat(style.getPropertyValue('border-' + side + '-width')); };
    return [width + edge('left') + edge('right'), height + edge('top') + edge('bottom')];
  }
  function seek(step, time, inspect) {
    if (!config.scrubbable) return;
    if (typeof window.buildStepTimeline !== 'function' || !window.gsap) {
      throw new Error('This source does not expose the supported animation interpreter.');
    }
    if (!editorStep(step)) throw new Error('The requested segment no longer exists.');
    var rebuilt = activeStep !== step || exiting || looping;
    if (rebuilt) {
      resetPose();
      config.selectors.forEach(function (selector) {
        var element = document.querySelector(selector);
        if (element) initialMotion[selector] = numericPose(element, config.adapters[selector], getComputedStyle(element));
      });
      gsap.set(NOACG_ANIM.root, { opacity: 1 });
      for (var i = 0; i < step; i++) {
        var previous = build(i);
        previous.pause();
        previous.time(cueSeconds(i), true);
        if (typeof noacgAdoptCueTracks === 'function') {
          noacgAdoptCueTracks(previous);
          noacgRetireLoops(previous);
          noacgReleaseCueTracks(previous);
        }
        previous.kill();
      }
      timeline = build(step);
      timeline.pause();
      activeStep = step;
    }
    inspected = !!inspect;
    localTime = time;
    var end = cueSeconds(step);
    var target = Math.max(0, Math.min(time, end));
    timeline.time(target, true);
    // Same first-frame rule as noacgPaintFirstFrame in the emitted interpreter.
    // A new paused timeline needs its opening .set. After a seek back to zero,
    // a second forced render can instead paint the start of a later tween.
    if (rebuilt && target === 0) timeline.render(0, true, true);
    if (rebuilt && typeof noacgAdoptCueTracks === 'function') noacgAdoptCueTracks(timeline);
    // Existence is explicit, independent of whether a layer owns any keys.
    NOACG_ANIM.steps.forEach(function (segment, i) {
      (segment.reveals || []).forEach(function (selector) {
        var group = typeof noacgSvgGroupDisplay === 'function' && noacgSvgGroupDisplay(selector, i > step);
        if (group) gsap.set(selector, group);
        else if (i > step) gsap.set(selector, { visibility: 'hidden' });
        else gsap.set(selector, { visibility: 'visible' });
      });
    });
    Object.keys(editorStep(step).spans || {}).forEach(function (selector) {
      var segment = editorStep(step);
      gsap.set(selector, { visibility: noacgSpanVisible(segment.spans[selector], Math.min(segment.duration, target * NOACG_ANIM.speed), segment.duration) ? 'visible' : 'hidden' });
    });
    var finalExit = !inspect && step > 0 && step === Math.max(1, NOACG_ANIM.steps.length - 1) &&
      time >= end;
    gsap.set(NOACG_ANIM.root, { opacity: finalExit ? 0 : 1 });
  }
  function previewLoop(probe) {
    var source = editorStep(probe.step);
    var tracks = source.layers[probe.owner], loops = source.loops && source.loops[probe.owner];
    var step = { duration: 0, ease: source.ease, layers: {}, loops: {} };
    step.layers[probe.owner] = {};
    step.loops[probe.owner] = {};
    var parked = editorStep(activeStep);
    var spans = source.spans && source.spans[probe.owner];
    var hidden = parked && (!parked.spans || !parked.spans[probe.owner]) &&
      (parked.hides || []).indexOf(probe.owner) >= 0 && localTime >= parked.duration / NOACG_ANIM.speed;
    probe.properties.forEach(function (prop) {
      var channel = prop === 'autoAlpha' && spans ? 'opacity' : prop;
      if (hidden && (prop === 'opacity' || prop === 'autoAlpha')) return;
      step.layers[probe.owner][channel] = tracks[prop];
      step.loops[probe.owner][channel] = loops[prop];
    });
    var overlay = buildStepTimeline(step);
    overlay.pause();
    overlay.time(probe.time, true);
    if (!probe.time) overlay.render(0, true, true);
    overlay.kill();
    looping = true;
  }
  function exit(time, start) {
    if (start) {
      if (looping) seek(activeStep, localTime, inspected);
      if (typeof noacgBuildExit !== 'function') throw new Error('Set Out first to upgrade this saved interpreter.');
      // A parked flag is read from summed cue lengths, so it can sit a float step short of its cue's
      // end: within a microsecond counts as the end. Out's first frame (Edit Out) is where the
      // authored exit starts, so Out plays from there as at the last step.
      var outCue = Math.max(1, NOACG_ANIM.steps.length - 1), near = 1e-6;
      var outStart = activeStep === outCue && localTime < near;
      var interrupted = activeStep >= 0 && !outStart && localTime < cueSeconds(activeStep) - near;
      if (!outStart && typeof noacgRunningLoop === 'function') interrupted = interrupted || noacgRunningLoop(timeline);
      if (timeline) {
        if (typeof noacgRetireLoops === 'function') {
          noacgRetireLoops(timeline);
          noacgReleaseCueTracks(timeline);
        }
        timeline.kill();
      }
      noacgStepsPlayed = Math.min(activeStep + 1, outCue);
      timeline = noacgExitTimeline(interrupted, true);
      timeline.pause();
      activeStep = outCue;
      inspected = false;
      exiting = true;
    }
    localTime = time;
    timeline.time(time, true);
    if (time === 0) timeline.render(0, true, true);
  }
  function measure() {
    var poseTime = config.scrubbable ? localTime : config.time;
    for (var i = 0; i < activeStep; i++) poseTime += cueSeconds(i);
    return config.selectors.flatMap(function (selector) {
      var element = document.querySelector(selector);
      if (!element) return [];
      var style = getComputedStyle(element);
      var adapter = config.adapters[selector];
      var target = adapter ? document.querySelector(adapter.target) : element;
      var rect = target.getBoundingClientRect();
      var parent = target instanceof SVGGraphicsElement ? target.parentElement : target.offsetParent;
      var matrix = basis(parent);
      var targetStyle = target === element ? style : getComputedStyle(target);
      var unit = adapter && adapter.scaled || adapter && adapter.mode === 'flow'
        ? parseFloat(targetStyle.getPropertyValue('--scale')) || 1 : 1;
      var cssSvgPivot = cssSvgPivotFor(adapter);
      var motion = window.gsap ? numericPose(element, adapter, style) : undefined;
      // Reuse this pose's HTML geometry for both handles and pivot. Each ancestor
      // walk was repeated three times per layer; no value survives this measure.
      var targetMatrix = target instanceof SVGGraphicsElement ? null : basis(target);
      var svg = target instanceof SVGGraphicsElement, bbox = svg && target.getBBox();
      var box = svg ? [bbox.width, bbox.height] : percentBox(target, targetStyle);
      var points = corners(target, targetMatrix, rect, box);
      var frame = adapter && adapter.groupFrame;
      if (frame) {
        var frameMatrix = svg ? target.getScreenCTM() : targetMatrix;
        var zero = svg ? {x:frameMatrix.e,y:frameMatrix.f} : points[0];
        points = [[frame.x,frame.y],[frame.x+frame.width,frame.y],[frame.x+frame.width,frame.y+frame.height],[frame.x,frame.y+frame.height]].map(function(p) { return {x:zero.x+frameMatrix.a*p[0]+frameMatrix.c*p[1],y:zero.y+frameMatrix.b*p[0]+frameMatrix.d*p[1]}; });
        box = [frame.width, frame.height];
        rect = {x:Math.min.apply(null,points.map(function(p){return p.x;})),y:Math.min.apply(null,points.map(function(p){return p.y;})),width:0,height:0};
        rect.width = Math.max.apply(null,points.map(function(p){return p.x;}))-rect.x;
        rect.height = Math.max.apply(null,points.map(function(p){return p.y;}))-rect.y;
      }
      // The pivot rotation and scale use, from the top-left of the box the corners are measured on.
      var origin = targetStyle.transformOrigin.split(' ').slice(0, 2).map(parseFloat);
      var groupOrigin = frame && [parseFloat(targetStyle.getPropertyValue('--base-anchor-x')),parseFloat(targetStyle.getPropertyValue('--base-anchor-y'))];
      if (frame) {
        if (svg && adapter.svgGroupPivot !== undefined) { groupOrigin[0] += frame.x; groupOrigin[1] += frame.y; }
        else if (svg) {
          var svgOrigin = (target.getAttribute('data-svg-origin') || '').split(' ').map(Number);
          if (svgOrigin.length === 2 && svgOrigin.every(Number.isFinite)) groupOrigin = svgOrigin;
          else { var groupBounds = target.getBBox(); groupOrigin[0] += groupBounds.x; groupOrigin[1] += groupBounds.y; }
        }
        origin = [(svg ? groupOrigin[0] : origin[0])-frame.x,(svg ? groupOrigin[1] : origin[1])-frame.y];
      }
      var groupPivot = frame && svg ? {x:frameMatrix.a*groupOrigin[0]+frameMatrix.c*groupOrigin[1]+frameMatrix.e,y:frameMatrix.b*groupOrigin[0]+frameMatrix.d*groupOrigin[1]+frameMatrix.f} : null;
      if (cssSvgPivot && targetStyle.transformBox !== 'fill-box') {
        var viewBox = target.ownerSVGElement.viewBox.baseVal;
        origin = [origin[0] + viewBox.x - bbox.x, origin[1] + viewBox.y - bbox.y];
      }
      if (cssSvgPivot) {
        var memberMatrix = target.getScreenCTM();
        if (memberMatrix) {
          var localPivot = new DOMPoint(bbox.x + origin[0], bbox.y + origin[1]).matrixTransform(memberMatrix);
          groupPivot = { x: localPivot.x, y: localPivot.y };
        }
      }
      var path = element.tagName.toLowerCase() === 'path' ? element : element.hasAttribute('data-pen-path') ? element.querySelector(':scope > svg > path') : null;
      var pathMatrix = path && path.getScreenCTM();
      // Point edits can extend past the initial transform frame. Hit testing follows the artwork;
      // the original corners and pivot still define its whole-layer transform.
      var hit = path && element.hasAttribute('data-pen-path') ? path.getBoundingClientRect() : rect;
      if (frame) {
        var members = config.selectors.map(function(selector) { var member = document.querySelector(selector); if (!member || member === element || !element.contains(member) || member.hasAttribute('data-noacg-group')) return null; var adapter = config.adapters[selector], target = adapter ? document.querySelector(adapter.target) : member; var path = member.hasAttribute('data-pen-path') && member.querySelector(':scope > svg > path'); return (path || target).getBoundingClientRect(); }).filter(Boolean);
        if (members.length) { var left = Math.min.apply(null,members.map(function(r){return r.x;})), top = Math.min.apply(null,members.map(function(r){return r.y;})); hit = {x:left,y:top,width:Math.max.apply(null,members.map(function(r){return r.right;}))-left,height:Math.max.apply(null,members.map(function(r){return r.bottom;}))-top}; }
      }
      return [{ selector: selector, x: hit.x, y: hit.y, width: hit.width,
        height: hit.height, opacity: Number(style.opacity), transform: style.transform,
        appearance: { time: poseTime, cue: inspected ? activeStep : undefined, exiting: exiting || undefined, looping: looping || undefined, revision: current, motion: motion, initialMotion: initialMotion[selector], unit: unit, size: frame ? percentBox(element, style) : target !== element ? percentBox(element, style) : svg ? undefined : box, box: box, origin: svg && !frame && !cssSvgPivot ? undefined : origin, fontFamily: style.fontFamily, fontSize: parseFloat(style.fontSize) / (element instanceof SVGElement ? 1 : unit), fontWeight: Number(style.fontWeight), lineHeight: style.lineHeight === 'normal' ? undefined : parseFloat(style.lineHeight) / parseFloat(style.fontSize), letterSpacing: style.letterSpacing === 'normal' ? 0 : parseFloat(style.letterSpacing) / (element instanceof SVGElement ? 1 : unit), color: element instanceof SVGElement ? style.fill : style.color, fill: element instanceof SVGElement ? style.fill : style.backgroundColor, opacity: Number(style.opacity) },
        parent: [matrix.a * unit, matrix.b * unit, matrix.c * unit, matrix.d * unit],
        parentSpace: adapter && adapter.groupParent ? coordinateSpace(document.querySelector(adapter.groupParent)) : undefined,
        empty: paintsNothing(element, hit) || undefined, corners: points, anchor: groupPivot || anchor(target, targetMatrix, points, origin),
        pathMatrix: pathMatrix ? [pathMatrix.a,pathMatrix.b,pathMatrix.c,pathMatrix.d,pathMatrix.e,pathMatrix.f] : undefined }];
    });
  }
  /** True only for a plain box over the whole frame with nothing drawn in it but its own layers. */
  function paintsNothing(element, box) {
    if (box.x > .5 || box.y > .5 || box.x + box.width < window.innerWidth - .5 || box.y + box.height < window.innerHeight - .5) return false;
    if (element.hasAttribute('data-noacg-group')) return false;
    function draws(node) {
      if (!(node instanceof HTMLElement) || /^(IMG|VIDEO|CANVAS|IFRAME|OBJECT|EMBED|INPUT)$/.test(node.tagName) || node.hasAttribute('data-lottie')) return true;
      if (Array.prototype.some.call(node.childNodes, function(child) { return child.nodeType === 3 && child.data.trim(); })) return true;
      return [null, '::before', '::after'].some(function(pseudo) {
        var style = getComputedStyle(node, pseudo);
        if (pseudo && (style.content === 'none' || style.content === 'normal')) return false;
        return pseudo && style.content !== '""' || !/^(transparent|rgba\(.*, 0\))$/.test(style.backgroundColor) || style.backgroundImage !== 'none' || style.boxShadow !== 'none' ||
          style.outlineStyle !== 'none' && style.outlineWidth !== '0px' || !!style.backdropFilter && style.backdropFilter !== 'none' ||
          ['Top', 'Right', 'Bottom', 'Left'].some(function(side) { return style['border' + side + 'Width'] !== '0px'; });
      });
    }
    // A child that is a layer is picked for itself. Anything else drawn inside belongs to this box.
    function drawn(node) {
      return draws(node) || Array.prototype.some.call(node.children, function(child) {
        return !config.selectors.some(function(selector) { return child.matches(selector); }) && drawn(child);
      });
    }
    return !drawn(element);
  }
  // Translation cancels for pointer deltas. SVG supplies an exact CTM; HTML composes
  // the linear transforms up its ancestors, including independent base scale.
  function basis(element) {
    if (element instanceof SVGGraphicsElement) return element.getScreenCTM() || new DOMMatrix();
    var matrix = new DOMMatrix();
    for (var node = element; node && node instanceof Element; node = node.parentElement) {
      var style = getComputedStyle(node);
      matrix = ownMatrix(style).multiply(matrix);
    }
    return matrix;
  }
  // An element's own transform: CSS applies rotate, then scale, then transform (all about transform-origin).
  // An independent rotate is GSAP's to fold once it reads the element; DOMMatrix reads its angle unit.
  function ownMatrix(style) {
    var transform = new DOMMatrix(style.transform === 'none' ? undefined : style.transform);
    var rotate = new DOMMatrix(style.rotate && style.rotate !== 'none' ? 'rotate(' + style.rotate.split(' ').pop() + ')' : undefined);
    var scales = style.scale === 'none' ? [1, 1] : style.scale.split(' ').map(Number);
    return rotate.scale(scales[0], scales[1] === undefined ? scales[0] : scales[1]).multiply(transform);
  }
  // The box's corners on screen: an SVG element's bounding box, else the unrounded border box
  // (size; offsetWidth rounds to whole pixels, transform-origin percentages do not).
  function corners(element, matrix, rect, size) {
    if (element instanceof SVGGraphicsElement) {
      var box = element.getBBox(), m = element.getScreenCTM();
      if (m) return [[box.x,box.y],[box.x+box.width,box.y],[box.x+box.width,box.y+box.height],[box.x,box.y+box.height]].map(function (p) {
        return { x:m.a*p[0]+m.c*p[1]+m.e, y:m.b*p[0]+m.d*p[1]+m.f };
      });
    }
    var m = matrix || basis(element), w = size[0], h = size[1];
    var points = [[0,0],[w,0],[w,h],[0,h]].map(function (p) { return { x:m.a*p[0]+m.c*p[1], y:m.b*p[0]+m.d*p[1] }; });
    var left = Math.min.apply(null, points.map(function (p) { return p.x; }));
    var top = Math.min.apply(null, points.map(function (p) { return p.y; }));
    return points.map(function (p) { return { x:p.x-left+rect.x, y:p.y-top+rect.y }; });
  }
  function coordinateSpace(element) {
    if (element instanceof SVGGraphicsElement) { var svgMatrix = element.getScreenCTM(); return svgMatrix && [svgMatrix.a,svgMatrix.b,svgMatrix.c,svgMatrix.d,svgMatrix.e,svgMatrix.f]; }
    if (!element) return null;
    // A zero-sized absolute probe gives the parent's padding-box origin without touching layout.
    var probe = document.createElement('i');
    probe.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;margin:0;padding:0;border:0';
    element.appendChild(probe);
    var rect = probe.getBoundingClientRect(), m = basis(probe.offsetParent);
    probe.remove();
    return [m.a,m.b,m.c,m.d,rect.x,rect.y];
  }
  function drawingSpace() { return coordinateSpace(config.creationParent && document.querySelector(config.creationParent)); }
  function anchor(element, matrix, points, origin) {
    if (element instanceof SVGGraphicsElement) {
      // CSS rotate and scale turn about the origin in the parent's user space, outside the element's
      // own transform attribute, so the origin maps through the parent.
      var parentNode = element.parentElement, m = parentNode instanceof SVGGraphicsElement && parentNode.getScreenCTM() || element.getScreenCTM();
      return { x:m.a*origin[0]+m.c*origin[1]+m.e, y:m.b*origin[0]+m.d*origin[1]+m.f };
    }
    var m = matrix, corner = points[0];
    return { x:corner.x+m.a*origin[0]+m.c*origin[1], y:corner.y+m.b*origin[0]+m.d*origin[1] };
  }
  function setCss(css) {
    var sheet = document.getElementById('spx-inline-css');
    var baseTransforms = Object.values(config.adapters).some(function (adapter) { return adapter.svgGroupPivot; })
      ? /--base-(?:anchor-[xy]|scale-[xy]|[xy]|rotation)\s*:[^;}]+/g : /--base-(?:scale-[xy]|[xy]|rotation)\s*:[^;}]+/g;
    var changed = String((currentCss === null ? sheet.textContent : currentCss).match(baseTransforms)) !== String(css.match(baseTransforms));
    var step = activeStep, time = timeline ? timeline.time() : 0;
    // GSAP folds independent CSS transforms into its cached matrix and writes inline
    // scale: none. Rebuild that transient pose when base transforms change so both
    // the first edit and an edit after scrubbing/reopening agree with exported playback.
    if (changed && step >= 0) resetPose();
    // Replacing textContent recreates even unchanged @font-face rules. A font-display: swap
    // face then briefly renders fallback text, changing SVG bounds under an active handle.
    // Parse without applying the draft and retain unchanged rules in place in the live sheet.
    var parsed = document.createElement('style');
    parsed.media = 'not all';
    parsed.textContent = css;
    document.head.appendChild(parsed);
    try {
      var rules = Array.from(parsed.sheet.cssRules).map(function (rule) { return rule.cssText; });
      var live = sheet.sheet;
      rules.forEach(function (rule, index) {
        if (live.cssRules[index] && live.cssRules[index].cssText === rule) return;
        if (live.cssRules[index]) live.deleteRule(index);
        live.insertRule(rule, index);
      });
      while (live.cssRules.length > rules.length) live.deleteRule(live.cssRules.length - 1);
      currentCss = css;
    } finally { parsed.remove(); }
    // A design that fits placed text to a slot measures from the stylesheet, so a new slot width or
    // spacing refits it, as the design's own update() does after every value (R1.2b.2).
    if (typeof fitPlacedText === 'function') fitPlacedText();
    // Measure a drawn SVG pivot from the same fitted box that a fresh export would load.
    if (changed && typeof refitSvgText === 'function' && Object.values(config.adapters).some(cssSvgPivotFor)) refitSvgText();
    if (changed && step >= 0) seek(step, time);
  }
  function presented(request, kind, interactive) {
    waiting = request;
    function report() {
        if (waiting !== request || lastRequest !== request) return;
        send(kind, request, { parts: measure(), drawingSpace: drawingSpace(), renderedAt: performance.timeOrigin + performance.now(),
          frameIntervals: intervals.splice(0), longTasks: longTasks.splice(0) });
    }
    requestAnimationFrame(function () {
      if (interactive) report(); else requestAnimationFrame(report);
    });
  }
  function frame(now) {
    if (lastFrame && waiting) intervals.push(now - lastFrame);
    if (intervals.length > 600) intervals.shift();
    lastFrame = now;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  if (typeof PerformanceObserver !== 'undefined') {
    try {
      new PerformanceObserver(function (list) {
        list.getEntries().forEach(function (entry) { longTasks.push(entry.duration); });
      }).observe({ type: 'longtask', buffered: false });
    } catch (_) { /* Unsupported browsers still report rAF and acknowledgement timing. */ }
  }
  window.addEventListener('message', function (event) {
    var m = event.data;
    if (event.source !== parent || !initialized || !valid(m)) return;
    if (m.kind === 'apply' || m.kind === 'apply-css') {
      if (!m.previous || m.previous.source !== current.source || m.previous.assets !== current.assets) return;
      lastRequest = m.requestId;
      try {
        if (m.kind === 'apply-css') setCss(m.css);
        else { resetPose(); window.NOACG_ANIM = m.animation; }
        current = m.revision;
        seek(m.step, m.time, m.inspect);
        presented(m.requestId, 'ready');
      } catch (error) { send('error', m.requestId, { message: String(error.message || error) }); }
      return;
    }
    if (m.revision.source !== current.source || m.revision.assets !== current.assets) return;
    lastRequest = m.requestId;
    try {
      if (m.kind === 'seek') {
        seek(m.step, m.time, m.inspect);
        if (m.loop) previewLoop(m.loop);
      }
      else if (m.kind === 'exit-start' || m.kind === 'exit-time') exit(m.time, m.kind === 'exit-start');
      else if (m.kind === 'preview-css') setCss(m.css);
      else if (m.kind === 'preview-template') {
        resetPose();
        draftCopies.forEach(function (copy) { copy.remove(); }); draftCopies = [];
        (m.copies || []).forEach(function (patch) {
          var original = document.querySelector(patch.source);
          if (!original) throw new Error('The original layer is no longer available.');
          var copy = original.cloneNode(true), nodes = [copy].concat(Array.from(copy.querySelectorAll('*')));
          if (nodes.length !== patch.attributes.length) throw new Error('The rendered layer structure changed.');
          patch.attributes.forEach(function (attributes, index) {
            attributes.forEach(function (attribute) { nodes[index].setAttribute(attribute[0], attribute[1]); });
          });
          original.after(copy); draftCopies.push(copy);
        });
        setCss(m.css);
        (m.geometry || []).forEach(function (patch) {
          var element = document.querySelector(patch.selector);
          if (!element) return;
          ['x', 'y', 'cx', 'cy'].forEach(function (name) {
            var value = patch.attributes[name];
            if (value === null) element.removeAttribute(name); else element.setAttribute(name, value);
          });
        });
        window.NOACG_ANIM = m.animation; seek(m.step, m.time, m.inspect);
      }
      else if (m.kind === 'reset-metrics') { intervals = []; longTasks = []; }
      else return;
      presented(m.requestId, 'pose', m.kind === 'preview-css' || m.kind === 'preview-template');
    } catch (error) { send('error', m.requestId, { message: String(error.message || error) }); }
  });
  window.addEventListener('load', async function () {
    try {
      if (failed) return;
      await document.fonts.ready;
      await Promise.all(Array.from(document.images).map(function (image) {
        return image.decode ? image.decode().catch(function () {}) : Promise.resolve();
      }));
      if (typeof window.update === 'function') window.update(JSON.stringify(config.sampleData));
      initial = Array.from(document.body.querySelectorAll('*')).filter(function (element) {
        return !['SCRIPT', 'STYLE'].includes(element.tagName);
      }).map(function (element) { return { element: element, style: element.getAttribute('style'), transform: element.getAttribute('transform') }; });
      seek(config.step, config.time, config.inspect);
      initialized = true;
      presented(config.requestId, 'ready');
    } catch (error) { send('error', config.requestId, { message: String(error.message || error) }); }
  }, { once: true });
})();
`;
