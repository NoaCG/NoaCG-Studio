// One half of a basketball court seen from above, drawn in its lines: 72 px to the metre, the middle
// line at the inner edge. The measures are those of the sport's rules.
export function half(side, prefix) {
  const flip = side === 'right' ? ' transform="translate(960 0) scale(-1 1)"' : '';
  return `<svg class="${prefix}-court ${prefix}-court-${side}" viewBox="0 0 960 1080" aria-hidden="true"><g${flip} fill="none" stroke="currentColor" stroke-width="5">`
    + '<path d="M-48 364H370V716H-48"/><path d="M370 410A130 130 0 0 1 370 670"/><path d="M370 410A130 130 0 0 0 370 670" stroke-dasharray="26 22"/>'
    + '<path d="M-48 65H167A486 486 0 0 1 167 1015H-48"/><path d="M65 450A90 90 0 0 1 65 630"/><circle cx="65" cy="540" r="16"/><path d="M38 475V605"/></g></svg>';
}
