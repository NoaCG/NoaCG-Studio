// What each graphic of Evening Talk asks for, and how its curtain moves.
const T = (from, to, a, b, ease) => [{ time: from, value: a }, { time: to, value: b, ...(ease && { ease }) }];
const clip = (from, to, a, b, ease) => ({ clipPath: T(from, to, `inset(${a})`, `inset(${b})`, ease) });
// The curtain falls over the card, is drawn aside, and is drawn again before it goes up.
const OPEN = '0% 0% -30% 0%';
const fall = (from, to) => clip(from, to, '0% 0% 130% 0%', OPEN, 'power2.out');
const lift = (from, to) => clip(from, to, OPEN, '0% 0% 130% 0%', 'power2.in');
const aside = (from, to) => ({ scaleX: T(from, to, 1, 0, 'power3.inOut') });
const drawn = (from, to) => ({ scaleX: T(from, to, 0, 1, 'power2.inOut') });
const slide = (from, to, px) => ({ x: T(from, to, px, 0, 'power3.out') });
const fade = (from, to) => ({ opacity: T(from, to, 0, 1, 'none') });
const gone = (from, to) => ({ opacity: T(from, to, 1, 0, 'none') });
// A card: the valance runs out to the side, and the card comes down from under it.
const run = (from, to) => clip(from, to, '0% 100% -60% 0%', '0% 0% -60% 0%', 'power3.inOut');
const runBack = (from, to) => clip(from, to, '0% 0% -60% 0%', '0% 100% -60% 0%', 'power2.in');
const down = (from, to) => clip(from, to, '0% 0% 100% 0%', '0% 0% 0% 0%', 'power3.out');
const up = (from, to) => clip(from, to, '0% 0% 0% 0%', '0% 0% 100% 0%', 'power2.in');

export const graphics = [
  {
    slug: 'opening', name: 'Opening', layer: 20, description: 'The closed curtain with the name of the show. It opens onto the studio when it goes',
    fields: [['Name of the show', 'textfield', 'Past Nine'], ['Line below', 'textfield', 'with Nora Vale'], ['Logo', 'filelist', '']],
    in: [1.2, { '.opening-half1': { scaleX: T(0, 0.6, 0, 1, 'power3.out') }, '.opening-half2': { scaleX: T(0, 0.6, 0, 1, 'power3.out') }, '.opening-valance': { yPercent: T(0.2, 0.7, -125, 0, 'power3.out') }, '.opening-logo': { ...fade(0.55, 0.85), y: T(0.55, 1.1, 60, 0, 'power3.out') }, '#f0': { ...fade(0.55, 0.8), y: T(0.55, 1.1, 80, 0, 'power3.out') }, '#f1': { ...fade(0.7, 0.95), y: T(0.7, 1.2, 50, 0, 'power3.out') } }],
    out: [0.8, { '.opening-words': gone(0, 0.16), '.opening-half1': { scaleX: T(0.08, 0.75, 1, 0, 'power2.inOut') }, '.opening-half2': { scaleX: T(0.08, 0.75, 1, 0, 'power2.inOut') }, '.opening-valance': { yPercent: T(0.35, 0.8, 0, -125, 'power2.in') } }],
  },
  {
    slug: 'corner', name: 'Corner', layer: 30, description: 'Name of the show and a word, small in the corner for the whole show',
    fields: [['Name of the show', 'textfield', 'Past Nine'], ['Word', 'textfield', 'Live'], ['Logo', 'filelist', '']],
    in: [0.75, { '.corner-valance': fall(0, 0.35), '.corner-panel': clip(0.2, 0.75, '0% 0% 0% 100%', '0% 0% 0% 0%', 'power3.out') }],
    out: [0.4, { '.corner-panel': clip(0, 0.25, '0% 0% 0% 0%', '0% 0% 0% 100%', 'power2.in'), '.corner-valance': lift(0.18, 0.4) }],
  },
  {
    slug: 'name', name: 'Name', layer: 20, description: 'Name and title of one person',
    fields: [['Name', 'textfield', 'Idris Halloran'], ['Title', 'textfield', 'Lighthouse keeper turned novelist']],
    in: [1, { '.name-box': fall(0, 0.32), '.name-cover': aside(0.24, 0.85), '#f0': slide(0.4, 0.95, 46), '#f1': slide(0.45, 1, 46) }],
    out: [0.42, { '.name-cover': drawn(0, 0.24), '.name-box': lift(0.2, 0.42) }],
  },
  {
    slug: 'names', name: 'Two names', layer: 20, description: 'Two people in conversation, one on each side',
    fields: [['Name on the left', 'textfield', 'Nora Vale'], ['Title on the left', 'textfield', 'Host'], ['Name on the right', 'textfield', 'Idris Halloran'], ['Title on the right', 'textfield', 'Author of The Long Lamp']],
    in: [1.05, { '.names-left': fall(0, 0.32), '.names-right': fall(0.06, 0.38), '.names-cover1': aside(0.24, 0.85), '.names-cover2': aside(0.3, 0.92), '#f0': slide(0.4, 0.95, 40), '#f1': slide(0.45, 1, 40), '#f2': slide(0.45, 1, -40), '#f3': slide(0.5, 1.05, -40) }],
    out: [0.42, { '.names-cover1': drawn(0, 0.24), '.names-cover2': drawn(0, 0.24), '.names-left': lift(0.2, 0.42), '.names-right': lift(0.2, 0.42) }],
  },
  {
    slug: 'topic', name: 'Topic', layer: 20, description: 'What is being talked about',
    fields: [['Small line', 'textfield', 'Tonight'], ['Topic', 'textfield', 'Can you learn to be alone?']],
    in: [1.1, { '.topic-box': fall(0, 0.35), '.topic-cover': aside(0.26, 0.95), '#f0': slide(0.45, 1.02, 60), '#f1': slide(0.5, 1.1, 60) }],
    out: [0.45, { '.topic-cover': drawn(0, 0.26), '.topic-box': lift(0.22, 0.45) }],
  },
  {
    slug: 'guest', name: 'Guest card', layer: 20, description: 'Who the guest is: a photo if there is one, name, title and up to five facts',
    fields: [['Small line', 'textfield', 'Tonight\u2019s guest'], ['Photo', 'filelist', ''], ['Name', 'textfield', 'Idris Halloran'], ['Title', 'textfield', 'Lighthouse keeper turned novelist'], ['Facts, one on each line', 'textarea', 'Kept the light at Skerry Point for 19 years\nWrote his first novel on the night watch\nThe Long Lamp is out now']],
    in: [1, { '.guest-valance': run(0, 0.5), '.guest-panel': down(0.32, 0.95) }],
    out: [0.42, { '.guest-panel': up(0, 0.23), '.guest-valance': runBack(0.21, 0.42) }],
  },
  {
    slug: 'question', name: 'Question', layer: 20, description: 'A question from a viewer, with who asks',
    fields: [['Small line', 'textfield', 'From our viewers'], ['Question', 'textfield', 'What did you miss most in all those years on the rock?'], ['Who asks', 'textfield', 'Mirela, watching in Port Anselm']],
    in: [1, { '.question-valance': run(0, 0.5), '.question-panel': down(0.32, 0.95) }],
    out: [0.42, { '.question-panel': up(0, 0.23), '.question-valance': runBack(0.21, 0.42) }],
  },
  {
    slug: 'quote', name: 'Quote', layer: 20, description: 'Something that was said, in large letters, with who said it',
    fields: [['Quote', 'textfield', '\u201cThe sea never asked me how I was. People do, and I like it.\u201d'], ['Who said it', 'textfield', 'Idris Halloran'], ['Where', 'textfield', 'The Long Lamp, chapter two']],
    in: [1.1, { '.quote-box': fall(0, 0.36), '.quote-cover1': aside(0.28, 1), '.quote-cover2': aside(0.28, 1), '#f0': { scale: T(0.4, 1.1, 0.94, 1, 'power3.out') } }],
    out: [0.46, { '.quote-cover1': drawn(0, 0.26), '.quote-cover2': drawn(0, 0.26), '.quote-box': lift(0.23, 0.46) }],
  },
  {
    slug: 'coming', name: 'Coming up', layer: 20, description: 'What is still to come, up to six lines',
    fields: [['Heading', 'textfield', 'Still to come'], ['Lines: what stands first | what it is', 'textarea', '21.20 | Petra Lindholm on silence\n21.35 | Your questions\n21.50 | Music from The Low Ferries']],
    in: [1, { '.coming-valance': run(0, 0.5), '.coming-panel': down(0.32, 0.95) }],
    out: [0.42, { '.coming-panel': up(0, 0.23), '.coming-valance': runBack(0.21, 0.42) }],
  },
  {
    slug: 'break', name: 'Break', layer: 20, description: 'Full screen for the break, or for good night',
    fields: [['Text', 'textfield', 'Back in a moment'], ['Line below', 'textfield', 'Next: Petra Lindholm on silence'], ['Logo', 'filelist', '']],
    in: [1.3, { '.break-box': clip(0, 0.45, '0% 0% 100% 0%', '0% 0% 0% 0%', 'power2.out'), '.break-cover1': aside(0.4, 1.15), '.break-cover2': aside(0.4, 1.15), '.break-words': { scale: T(0.5, 1.3, 0.95, 1, 'power3.out') } }],
    out: [0.6, { '.break-cover1': drawn(0, 0.32), '.break-cover2': drawn(0, 0.32), '.break-box': clip(0.28, 0.6, '0% 0% 0% 0%', '0% 0% 100% 0%', 'power2.in') }],
  },
];
