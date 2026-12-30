// Three finished shows, as an agent would deliver them: what the person asked for, the graphics, the
// running order, and a second request with what it changes. All people, teams, parties, companies and
// numbers are invented. make.mjs builds the folders from NoaCG's own designs, so no graphic is kept here.
//
// A graphic is { folder, name, type, design, values }, the values by field. The running order is the
// rundown.json of the project, in the format of `noacg save --rundown`.

const lines = (rows) => rows.map((row) => (Array.isArray(row) ? row.join(' | ') : row)).join('\n');
const row = (graphic, label = graphic, more = {}) => ({ graphic, label, ...more });

const foxes = [['Elias Rantanummi', 'G 31'], ['Oskari Vuorela', 'G 1'], ['Mika Saarniketo', 'D 4'], ['Joel Hietakallio', 'D 5'], ['Rasmus Lehtolampi', 'D 6'], ['Aaro Kivikangas', 'D 22'], ['Niko Tervasuo', 'D 27'], ['Topi Halmeaho', 'D 44'], ['Leo Marjakoski', 'F 9'], ['Jonas Åkerfelt', 'F 11'], ['Viktor Lundelin', 'F 17'], ['Samu Peltovirta', 'F 18'], ['Onni Harjukoski', 'F 19'], ['Kasper Niemelä-Aho', 'F 21'], ['Eetu Louhisaari', 'F 24'], ['Max Björkholm', 'F 28'], ['Arttu Suvanto', 'F 33'], ['Veeti Kallioranta', 'F 71'], ['Luka Syrjälä', 'F 88'], ['Otso Ilmarila', 'F 91']];
const icebreakers = [['Pavel Dvorak-Lahti', 'G 30'], ['Ilari Jäämeri', 'G 35'], ['Tom Bairdson', 'D 2'], ['Henrik Moeberg', 'D 3'], ['Sauli Routala', 'D 7'], ['Kimi Hyyde', 'D 8'], ['Daniel Frostell', 'D 14'], ['Juho Pakkala', 'D 55'], ['Luc Perrinen', 'F 10'], ['Sami Ketolainen', 'F 12'], ['Adam Novela', 'F 13'], ['Roope Tuiskula', 'F 15'], ['Miro Lumiaho', 'F 16'], ['Jere Hallavuo', 'F 20'], ['Valtteri Viimala', 'F 23'], ['Erik Snöberg', 'F 26'], ['Teemu Railo', 'F 29'], ['Aleksi Nietos', 'F 40'], ['Kai Ahtojää', 'F 77'], ['Ville Kinos', 'F 96']];
const league = [['Rantasuo Icebreakers', 18, 12, 6, 36], ['Kettula Foxes', 18, 11, 7, 33], ['Suvanto Pikes', 18, 10, 8, 30], ['Louhi Miners', 18, 9, 9, 27], ['Tervala Tar', 18, 9, 9, 26], ['Myllykylä Wheels', 18, 8, 10, 24], ['Harju Hawks', 18, 7, 11, 20], ['Saarto Seals', 18, 6, 12, 18]];

/** An ice hockey evening: wide, with buttons and a clock, and a light that is not tested yet. */
const hockey = {
  title: 'Kettula Foxes - Rantasuo Icebreakers',
  request: 'We stream a local ice hockey game on Saturday, Kettula Foxes against Rantasuo Icebreakers. Make me the whole set, in the order I need it, with our goal light.',
  graphics: [
    { folder: 'back-soon', name: 'Back soon', type: 'holding-screen', design: 'ss03', values: { f0: 'BACK SOON', f1: 'Kettula Foxes - Rantasuo Icebreakers' } },
    { folder: 'line-up', name: 'Line-up', type: 'roster', design: 'rs05', values: { f0: 'LINE-UP', f1: 'KETTULA FOXES', f2: lines(foxes) } },
    { folder: 'score-and-clock', name: 'Score and clock', type: 'scorebug', design: 'sb07', values: { f0: 'KET', f2: 'RAN', f4: '1st', f5: '20:00' } },
    { folder: 'goal', name: 'Goal', type: 'match-event', design: 'sb19', values: { f0: 'GOAL', f1: '12:41', f2: 'KET', f3: '11 Åkerfelt, 9 Marjakoski', f4: '17 Viktor Lundelin' } },
    { folder: 'league-table', name: 'League table', type: 'standings', design: 'st03', values: { f0: 'LEAGUE TABLE', f1: 'BEFORE THE GAME', f2: lines(league), f3: 'GP | W | L | PTS', f4: '2' } },
  ],
  rundown: {
    cues: [
      row('Back soon', 'Before the game', { values: { f0: 'STARTING SOON' } }),
      row('Line-up', 'Line-up Foxes'),
      row('Line-up', 'Line-up Icebreakers', { values: { f1: 'RANTASUO ICEBREAKERS', f2: lines(icebreakers) } }),
      row('League table'),
      row('Score and clock', 'Score and clock', { note: 'Goals and the clock are buttons.' }),
      row('Goal', 'Goal', { duration: 8, note: 'Type the scorer first. Leave the assists empty when there are none.' }),
      { label: 'Goal light', osc: { device: 'Lighting desk', address: '/cue/goal/start' }, note: 'Not tested yet.' },
      row('Back soon', 'Break'),
    ],
    folders: [{ name: 'Goal moment', mode: 'together', cues: ['Goal', 'Goal light'] }],
    pins: [{ cue: 'Score and clock' }, { folder: 'Goal moment' }],
    devices: [{ name: 'Lighting desk', host: '192.168.1.50', port: 53000 }],
    stays: { 'Score and clock': true },
  },
  second: {
    request: 'Show the league table in the first break instead of before the game, and the goal light must go off again with /cue/goal/stop.',
    rundown: (now) => {
      const table = now.cues.find((one) => one.label === 'League table');
      const cues = now.cues.filter((one) => one !== table).map((one) => (one.osc ? { ...one, osc: { ...one.osc, out: { address: '/cue/goal/stop' } } } : one));
      return { ...now, cues: [...cues, table] };
    },
    changed: { moved: ['League table'], message: ['Goal light'] },
  },
};

const credits = [['Host', 'Ilona Kivelä-Sandström'], ['Producer', 'Reetta Hämärinen'], ['Director', 'Joonatan Yökyöpeli'], ['Editor', 'Saga Lindenholm'], ['Researcher', 'Pyry Aamunkoitto'], ['Floor manager', 'Tuulikki Vahtola'], ['Camera', 'Eero Kuvala'], ['Camera', 'Minttu Tarkkanen'], ['Camera', 'Oliver Zoomberg'], ['Sound', 'Aino Hiljaniemi'], ['Lights', 'Lassi Hehkula'], ['Graphics', 'Nelli Pikselä'], ['Set', 'Urho Lavaste'], ['Make-up', 'Fanny Puuteri'], ['Coffee', 'Toivo Pannunen']];

/** A late-night talk show: one graphic for four people and one for three topics, and a film that has no file yet. */
const talkShow = {
  title: 'Vielä hereillä',
  request: 'I produce a late-night talk show called "Vielä hereillä". Make the graphics for the whole show, in the order of the show, with a place for the opening film.',
  graphics: [
    { folder: 'opening-title', name: 'Opening title', type: 'title-card', design: 'card85', values: { f0: 'Vielä hereillä', f1: 'Friday 23:00', f2: 'Live from the studio' } },
    { folder: 'name', name: 'Name', type: 'lower-third', design: 'lt69', values: { f0: 'Ilona Kivelä-Sandström', f1: 'Host' } },
    { folder: 'topic', name: 'Topic', type: 'topic-card', design: 'card17', values: { f0: 'Tonight', f1: 'Why can\'t we sleep?', f2: 'With Dr. Amara Okonkwo-Lindqvist' } },
    { folder: 'viewer-message', name: 'Viewer message', type: 'viewer-question', design: 'aq04', values: { f0: 'FROM A VIEWER', f1: 'I bake at night too. The street smells of rye and nobody knows it is me.', f2: 'Tuomas', f3: 'Message' } },
    { folder: 'sponsor', name: 'Sponsor', type: 'status-chip', design: 'bug36', values: { f0: 'Presented by', f1: 'Kuutamo Coffee' } },
    { folder: 'after-the-break', name: 'After the break', type: 'now-next', design: 'card68', values: { f0: 'COMING UP', f1: 'After the break', f2: 'Hiljainen Moottori plays live', f3: 'THEN', f4: 'Bread at four in the morning' } },
    { folder: 'end-credits', name: 'End credits', type: 'roster', design: 'rs03', values: { f0: 'THANK YOU', f1: 'VIELÄ HEREILLÄ', f2: lines(credits.map(([role, name]) => [name, role])) } },
    { folder: 'transition', name: 'Transition', type: 'transition', design: 'tr04', values: { f0: 'Vielä hereillä' } },
  ],
  rundown: {
    cues: [
      { label: 'Opening film', clip: { name: 'Opening film' }, note: 'The film comes later.' },
      row('Opening title'),
      row('Sponsor', 'Sponsor', { duration: 6 }),
      row('Name', 'Host'),
      row('Topic', 'Topic 1'),
      row('Name', 'Dr. Amara Okonkwo-Lindqvist', { values: { f0: 'Dr. Amara Okonkwo-Lindqvist', f1: 'Sleep researcher' } }),
      row('Topic', 'Topic 2', { values: { f1: 'Bread at four in the morning', f2: 'With Tapio Rautavuo' } }),
      row('Name', 'Tapio Rautavuo', { values: { f0: 'Tapio Rautavuo', f1: 'Bakes bread at night' } }),
      row('Viewer message'),
      row('After the break'),
      row('Transition', 'Transition', { note: 'For OBS: between the cameras and the film.' }),
      row('Topic', 'Topic 3', { values: { f1: 'Music for empty streets', f2: 'With Hiljainen Moottori' } }),
      row('Name', 'Hiljainen Moottori', { values: { f0: 'Hiljainen Moottori', f1: 'Band' } }),
      row('End credits'),
    ],
    pins: [{ graphic: 'Viewer message' }, { cue: 'Sponsor' }],
    stays: { Sponsor: true },
  },
  second: {
    request: 'Tapio is ill. Take Tapio and the bread topic out, and add a graphic that says the band\'s next concert.',
    graphics: [{ folder: 'next-concert', name: 'Next concert', type: 'topic-card', design: 'card17', values: { f0: 'Hiljainen Moottori', f1: 'Next concert: Friday 14 January', f2: 'Kuutamo Hall, 21:00' } }],
    rundown: (now) => ({ ...now, cues: now.cues.filter(({ label }) => !['Topic 2', 'Tapio Rautavuo'].includes(label)).flatMap((one) => (one.label === 'End credits' ? [row('Next concert'), one] : [one])) }),
    changed: { removed: ['Topic 2', 'Tapio Rautavuo'], added: ['Next concert'] },
  },
};

const parties = [['Revontulipuolue', '21,4', '+1,2'], ['Saaristolaisten ja Järviseutujen Yhteisliitto', '19,8', '-0,9'], ['Kuusikkopuolue', '17,9', '+2,4'], ['Metrolinjan Liike', '13,2', '-1,7'], ['Torikahviliitto', '11,1', '+0,3'], ['Pohjantähtipuolue', '8,6', '-1,1'], ['Lauantaipuolue', '5,2', '+0,4'], ['Muut', '2,8', '-0,6']];
const seats = [['Revontulipuolue', 46], ['Saaristolaisten ja Järviseutujen Yhteisliitto', 42], ['Kuusikkopuolue', 38], ['Metrolinjan Liike', 26], ['Torikahviliitto', 22], ['Pohjantähtipuolue', 16], ['Lauantaipuolue', 8], ['Muut', 2]];
const people = [['Aatu Ilveskoski', 'REV', '5 984'], ['Maria-Kristiina Vuorenpää-Hämäläistö', 'SJY', '4 210'], ['Bo Åkerlind-Öhrnberg', 'KUU', '3 127'], ['Sirkka-Liisa Pyhäjärvenrinne', 'REV', '2 890'], ['Yrjö Ääri', 'MET', '2 611'], ['Fatima El-Haddaoui-Koskenranta', 'SJY', '2 480'], ['Onni Tuohikorpela', 'KUU', '2 217'], ['Eevi Lo', 'TOR', '1 950'], ['Per-Erik Strömfors', 'POH', '1 874'], ['Hilja Kaarnavirta-Suopelto', 'MET', '1 702']];

/** A rehearsal of an election night: every graphic says HARJOITUS, and the final result waits for a press. */
const election = {
  title: 'Vaali-ilta, harjoitus',
  request: 'We make a practice broadcast for an election night. All parties, people and numbers are invented, and every picture must say HARJOITUS. Make the whole evening.',
  graphics: [
    { folder: 'puolueet', name: 'Puolueiden kannatus', type: 'standings', design: 'st03', values: { f0: 'PUOLUEIDEN KANNATUS', f1: 'HARJOITUS · LASKETTU 38,4 %', f2: lines(parties), f3: 'OSUUS % | MUUTOS', f4: '1' } },
    { folder: 'paikat', name: 'Paikat', type: 'standings', design: 'st03', values: { f0: 'PAIKAT EDUSKUNNASSA', f1: 'HARJOITUS · 200 PAIKKAA, ENEMMISTÖ 101', f2: lines(seats), f3: 'PAIKAT', f4: '1' } },
    { folder: 'ehdokkaat', name: 'Ehdokkaat', type: 'standings', design: 'st03', values: { f0: 'ENITEN ÄÄNIÄ', f1: 'HARJOITUS · LASKETTU 38,4 %', f2: lines(people), f3: 'PUOLUE | ÄÄNET', f4: '1' } },
    { folder: 'laskenta', name: 'Laskennan tilanne', type: 'status-chip', design: 'bug34', values: { f0: '20:15', f1: 'HARJOITUS · laskettu 38,4 %' } },
    { folder: 'vieras', name: 'Vieras', type: 'lower-third', design: 'lt15', values: { f0: 'Bo Åkerlind-Öhrnberg', f1: 'Kuusikkopuolue · HARJOITUS' } },
    { folder: 'tulos-varmistunut', name: 'Tulos varmistunut', type: 'title-card', design: 'card09', values: { f0: 'Tulos varmistunut', f1: 'HARJOITUS', f2: 'Kaikki äänet on laskettu' } },
  ],
  rundown: {
    cues: [
      row('Laskennan tilanne'),
      row('Puolueiden kannatus'),
      row('Paikat'),
      row('Ehdokkaat'),
      row('Vieras', 'Vieras: Bo Åkerlind-Öhrnberg'),
      row('Tulos varmistunut', 'Tulos varmistunut', { note: 'Only when the result is final.' }),
    ],
    pins: [{ graphic: 'Laskennan tilanne' }],
    stays: { 'Laskennan tilanne': true, Vieras: true },
  },
  second: {
    request: 'Show the seats before the shares, and add Eevi Lo, Torikahviliitto, as a second guest.',
    rundown: (now) => {
      const at = (label) => now.cues.find((one) => one.label === label);
      const [shares, seated] = [at('Puolueiden kannatus'), at('Paikat')];
      return { ...now, cues: now.cues.flatMap((one) => (one === shares ? [seated] : one === seated ? [shares] : one.graphic === 'Vieras' ? [one, row('Vieras', 'Vieras: Eevi Lo', { values: { f0: 'Eevi Lo', f1: 'Torikahviliitto · HARJOITUS' } })] : [one])) };
    },
    changed: { moved: ['Paikat'], added: ['Vieras: Eevi Lo'] },
  },
};

export const SHOWS = { hockey, 'talk-show': talkShow, election };
