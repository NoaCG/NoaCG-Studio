import { useTemplateStore } from '../../../store/templateStore';
import { useRef, useState } from 'react';
import { saveAs } from 'file-saver';
import {
  createLookChecked,
  captureLookFromTemplate,
  deleteLook,
  importLook,
  type SavedLook,
} from '../../../model/packets';
import { keptWrite } from '../../../model/keptWrite';
import { setDefaultBrand } from '../../../model/brand';
import { useAccountProfile } from '../../profile/useAccountProfile';
import { slug } from '../../../model/slug';
import { IconDownload, IconPalette, IconUpload } from '../../icons';
import BrandEditor from '../../brand/BrandEditor';
import { activeEditorSession } from '../../editorFoundation/documentAdapter';

/** Shared brand library: create independently or capture the open graphic's look. */
export default function LooksSection({ looks, onChanged, onDone }: { looks: SavedLook[]; onChanged: () => void; onDone: () => void }) {

  const template = useTemplateStore(s => s.template);
  const [newLookName, setNewLookName] = useState('');
  const [editing, setEditing] = useState<SavedLook | 'new' | null>(null);
  // WHICH look new graphics start from, as a POINTER rather than a copy (model/brand.ts), kept in
  // the account profile: the row that owns it wears the star, and pressing "Use for new graphics"
  // on another row moves it. Read again on every data change, so a choice made in another
  // browser moves the star when its sync arrives.
  const { defaultBrandId: defaultId } = useAccountProfile();
  const [note, setNote] = useState<string | null>(null);
  const importInput = useRef<HTMLInputElement>(null);

  const onImportLook = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    // Confirmed before it says "imported" - the durable store reports a refusal after the call
    // returns (model/keptWrite.ts). A look is a file the user still has, so this is the
    // mildest of the four, but a note that lies is a note that lies.
    const failure = await keptWrite(() => importLook(text), ['spx-gfx-looks']).kept;
    setNote(failure ?? '✓ Look imported.');
    onChanged();
  };

  if (editing) return <BrandEditor initial={editing === 'new' ? undefined : editing}
    onCancel={() => setEditing(null)} onSaved={(look) => {
      setEditing(null);
      setNote(`✓ Saved "${look.name}".`);
      onChanged();
    }} />;

  return (
    <>
      <h2><IconPalette size={18} /> Brands</h2>
      <div className="row" style={{ marginBottom: 16 }}>
        <button className="primary" onClick={() => setEditing('new')}>New brand</button>
      </div>
      <div className="row">
        <input
          className="grow"
          placeholder="Look name, e.g. Channel A7 red"
          value={newLookName}
          onChange={(e) => setNewLookName(e.target.value)}
        />
        <button
          onClick={async () => {
            const look = captureLookFromTemplate(template);
            const failure = await keptWrite(() => createLookChecked(newLookName || 'My look', look), ['spx-gfx-looks']).kept;
            if (failure) { setNote(failure); onChanged(); return; }
            setNewLookName('');
            setNote('✓ Look saved from the graphic open in the editor.');
            onChanged();
          }}
        >
          Save current look
        </button>
        <input
          ref={importInput}
          type="file"
          accept=".json"
          style={{ display: 'none' }}
          onChange={(e) => { void onImportLook(e.target.files?.[0]); e.target.value = ''; }}
        />
        <button onClick={() => importInput.current?.click()} title="Import a shared .look.json file">
          <IconUpload /> Import…
        </button>
      </div>
      {looks.map((look) => (
        <div className="lib-row lib-row-flat" key={look.id}>
          <span className="pk-swatches lib-row-icon" aria-hidden>
            {[look.brand.palette.accent, look.brand.palette.panel, look.brand.palette.text].map((c, i) => (
              <i key={i} style={{ background: c }} />
            ))}
          </span>
          <div className="lib-info">
            <strong>
              {look.name}
              {look.id === defaultId && (
                <span title="New graphics start from this brand" aria-label="Default brand"> ★</span>
              )}
            </strong>
            <span className="muted">{look.brand.customFont?.family ?? look.brand.fontId ?? ''}</span>
          </div>
          {look.brand.logo && <img className="brand-list-logo" src={String(look.brand.logo.data)} alt={`${look.name} logo`} />}
          <div className="lib-actions">
          <button onClick={() => setEditing(look)}>Edit</button>
          <button
            onClick={() => {
              try {
                const session = activeEditorSession();
                session.cancel();
                session.execute({ documentId: session.documentId, expected: session.version(), transactionId: crypto.randomUUID(), operations: [{ kind: 'brand.apply', look }] });
                setNote(`✓ Applied "${look.name}" to the open graphic. Back in the editor now.`);
                onDone();
              } catch (error) {
                setNote(error instanceof Error ? error.message : String(error));
              }
            }}
            title="Retint the graphic open in the editor"
          >
            Apply
          </button>
          <button
            onClick={() => {
              setNote(setDefaultBrand(look.id)
                ? `✓ "${look.name}" is now the brand for new graphics.`
                : 'The default brand could not be saved in this browser. Nothing changed.');
            }}
            title="Preselect this brand where something has to choose one: a production's new graphics, and the star on Home"
            disabled={look.id === defaultId}
          >
            Use for new graphics
          </button>
          <button
            onClick={() => {
              const blob = new Blob([JSON.stringify({ name: look.name, brand: look.brand }, null, 2)], { type: 'application/json' });
              saveAs(blob, `${slug(look.name)}.look.json`);
            }}
            title="Download as a shareable .look.json"
            aria-label={`Download ${look.name}`}
          >
            <IconDownload />
          </button>
          </div>
          <button
            onClick={() => {
              deleteLook(look.id);
              // The pointer goes with the record it named. `loadBrand` already resolves a dead
              // id to null, so this is tidiness rather than correctness - but a star that is
              // still SET on nothing would come back the moment an id was reused.
              if (look.id === defaultId) setDefaultBrand(null);
              onChanged();
            }}
            title="Delete this look"
            aria-label={`Delete ${look.name}`}
          >✕</button>
        </div>
      ))}
      {note && <p className={note.startsWith('✓') ? 'status-ok' : 'status-bad'}>{note}</p>}
    </>
  );
}
