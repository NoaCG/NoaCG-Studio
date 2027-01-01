// The first place of a picture on the screen, and what a hand does with it. In px of a 1920 by 1080 screen.
export const [WIDE, HIGH] = [1920, 1080];

const near = (a, b) => Math.abs(a / b - 1) < 0.005;

/** Whether a picture of this size is one of the whole screen, wide or upright. */
export const wholeFrame = (width, height) => (width >= 1280 && near(width / height, 16 / 9)) || (width >= 720 && near(width / height, 9 / 16));

const between = (least, value, most) => Math.max(least, Math.min(value, most));
const inside = ({ x, y, ...size }) => {
  const [width, height] = [size.width, size.height].map((one) => Math.max(1, Math.round(one)));
  return { x: between(0, Math.round(x), WIDE - width), y: between(0, Math.round(y), HIGH - height), width, height };
};

/** A first guess that is right for many: drawn for HD, 4K or 8K, and a strip low on the left. */
export function firstPlace(name, width, height) {
  // A strip seldom takes more than a fifth of the height. One that does was drawn for a larger screen.
  const most = width / height > 2.2 ? HIGH / 5 : HIGH;
  let scale = [1, 1 / 2, 1 / 4].find((one) => width * one <= WIDE && height * one <= most);
  scale ??= Math.min(WIDE / width, HIGH / height);
  const size = { width: width * scale, height: height * scale };
  const large = size.width > WIDE * 0.875 || size.height > HIGH * 0.6;
  const top = /score|clock|timer|logo|live|bug/i.test(name);
  return inside({ ...size, x: large ? (WIDE - size.width) / 2 : 120, y: size.height > HIGH * 0.6 ? (HIGH - size.height) / 2 : top ? 64 : HIGH - 96 - size.height });
}

export const moved = (place, dx, dy) => inside({ ...place, x: place.x + dx, y: place.y + dy });

/** Smaller than this its corners are hard to take. */
const LEAST = 160;
/** A corner moves sideways by `dx`. The corner across from it stays.
 *  @param {number} shape the picture's width by its height: whole px of a small one are no measure for it */
export function resized(place, corner, dx, shape) {
  const [left, top] = [corner.endsWith('w'), corner.startsWith('n')];
  const [right, bottom] = [place.x + place.width, place.y + place.height];
  const most = Math.min(left ? right : WIDE - place.x, (top ? bottom : HIGH - place.y) * shape);
  const width = between(Math.min(LEAST, most), place.width + (left ? -dx : dx), most);
  const height = width / shape;
  return inside({ x: left ? right - width : place.x, y: top ? bottom - height : place.y, width, height });
}
