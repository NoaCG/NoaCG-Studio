/** The whole production's output as a URL and as a template file: the same output in two forms.
 *  The panel's Browser source row and Playout settings' Whole production both draw it. */
export function OutputLinkRow({
  url,
  copied,
  onCopy,
  onTemplate,
  ids = { url: 'output-url', copy: 'copy-output-url', template: 'download-output-embed' },
}: {
  url: string | null;
  copied: boolean;
  onCopy: () => void;
  onTemplate: () => void;
  ids?: { url: string; copy: string; template: string };
}) {
  return (
    <div className="pd-pp-url-row">
      <code className="pd-pp-url" data-testid={ids.url}>{url ?? 'Available after publishing'}</code>
      <button type="button" onClick={onCopy} disabled={!url} data-testid={ids.copy}>
        {copied ? 'Link copied' : 'Copy'}
      </button>
      <button
        type="button"
        onClick={onTemplate}
        disabled={!url}
        title="The same output as an HTML template file, for a playout system that loads files instead of links"
        data-testid={ids.template}
      >
        Template file
      </button>
    </div>
  );
}
