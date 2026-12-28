/**
 * WHICH LOGO FILES THE OUTPUTS HOLD (`AirPart.logos`, #4824): what this page's own publishes carried
 * and, after another page's publish, what is read back. A read only ever adds files, so a late or older
 * read takes nothing away. Runs in Node: the page hands in the look, the read and the clock.
 */
import type { PlayoutSession } from './playoutSession';
import { publishedLogos } from './productionLook';

type Files = readonly { path: string; data?: unknown }[];

export interface PublishedLogoFilesIo {
  /** Whether this production's look has a logo now. */
  hasLogo: () => boolean;
  /** The published files as stored now; null: not published, or the read failed. */
  read: () => Promise<Files | null>;
  wait: (run: () => void, ms: number) => void;
}

const TRIES = 5;
const AGAIN_MS = 5_000;

export function createPublishedLogoFiles(session: PlayoutSession, io: PublishedLogoFilesIo) {
  /** The version now published carries these files; null: nobody here knows. */
  const carried = (files: Files | null) =>
    session.apply((parts) => ({ ...parts, air: { ...parts.air, logos: files ? publishedLogos(parts.air.logos, files) : undefined } }));
  /** Another page's publish that changed what the outputs render: its files are read only while a logo
   *  can differ. A failed read leaves those known, so PROGRAM never turns to a logo the outputs may
   *  lack, and is tried again a few times while the session lives. */
  const readAgain = async (tries = TRIES): Promise<void> => {
    if (!session.alive()) return;
    if (!io.hasLogo() && !session.air.get().logos?.size) return carried(null);
    const files = await io.read();
    if (!session.alive()) return;
    if (files) carried(files);
    else if (tries > 1) io.wait(() => void readAgain(tries - 1), AGAIN_MS);
  };
  return { carried, readAgain: () => readAgain() };
}
