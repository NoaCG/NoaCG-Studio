// A stand-in for the engine that writes down speech. The words come from a file: at the end, and before it only when sound arrived.
import fs from 'node:fs';
import path from 'node:path';

export class StandInEar {
  #sounds = 0;
  constructor(root) { this.root = root; fs.appendFileSync(path.join(root, 'ears.txt'), 'started '); }
  onMessage(hear) { this.hear = hear; if (fs.readFileSync(path.join(this.root, 'say.txt'), { encoding: 'utf8', flag: 'a+' }) !== 'broken') hear({ ready: true }); }
  onEnd(then) { this.then = then; }
  end() { this.over = true; }
  post({ of, sound, end }) {
    this.#sounds += sound?.some((value) => value !== 0) ? 1 : 0;
    const file = path.join(this.root, 'say.txt');
    if (['end', 'broken'].includes(fs.readFileSync(file, { encoding: 'utf8', flag: 'a+' }))) { fs.writeFileSync(file, ''); return this.then(); }
    const there = (name) => fs.existsSync(path.join(this.root, name));
    // At the end the last words take a moment, and with `held` as long as that file is there.
    const answer = () => {
      if (this.over) return;
      if (end && there('held')) return void setTimeout(answer, 50);
      const words = end || (this.#sounds > 3 && this.#sounds % 10 === 0) ? fs.readFileSync(file, { encoding: 'utf8', flag: 'a+' }) : '';
      if (words) { fs.writeFileSync(file, ''); this.hear({ of, words }); }
      this.hear({ of, heard: true, talking: true, done: end === true });
      if (end) this.#sounds = 0;
    };
    setTimeout(answer, !end || there('fast') ? 0 : 700);
  }
}
