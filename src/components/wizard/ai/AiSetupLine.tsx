import { useState } from 'react';
import ProjectFormatPicker from '../../ProjectFormatPicker';
import ViewingControls, { viewingSummary } from '../ViewingControls';
import { formatProjectSummary, resolutionForSelection, type ProjectFormatSelection } from '../../../model/projectFormat';
import type { ProjectLegibility } from '../../../model/designRules';

/**
 * FORMAT AND LEGIBILITY behind one line (#3162). The description box is the step's first control;
 * this line reads back the values a generation will use, so the common case needs no click, and
 * opens the same shared controls the step always offered.
 */
export default function AiSetupLine({
  format,
  onFormat,
  legibility,
  onLegibility,
}: {
  format: ProjectFormatSelection;
  onFormat: (format: ProjectFormatSelection) => void;
  legibility: ProjectLegibility;
  onLegibility: (legibility: ProjectLegibility) => void;
}) {
  const [open, setOpen] = useState(false);
  const summary = `${formatProjectSummary(resolutionForSelection(format), format.fps)} · ${viewingSummary(legibility)}`;
  return (
    <>
      <button
        type="button"
        className="link-btn ai-setup-line"
        data-testid="ai-setup-line"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? '▾' : '▸'} {summary}
      </button>
      {open && (
        <>
          <ProjectFormatPicker
            value={format}
            onChange={onFormat}
            idPrefix="ai-format"
            description="This resolution and frame rate are fixed before the first generation."
          />
          {/* The legibility settings ride EVERY generation's context as the design-rules prompt
              block, and persist with the created project: the same shared control the Style step
              renders on the catalog walk. */}
          <ViewingControls value={legibility} onChange={onLegibility} />
        </>
      )}
    </>
  );
}
