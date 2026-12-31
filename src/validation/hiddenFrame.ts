/**
 * The style of a frame that plays a graphic out of sight. One pixel of it stays in the window: Safari
 * stops the animation of a frame that has none there, and a graphic then never finishes playing.
 */
export const hiddenFrameCss = (width: number, height: number): string =>
  `position:fixed;left:${1 - width}px;top:0;width:${width}px;height:${height}px;border:0;visibility:visible;opacity:0;pointer-events:none;`;
