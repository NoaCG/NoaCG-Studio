// A PANEL THAT FAILS STAYS IN ITS PLACE (#2317, owner decision 2026-12-14). A render error used
// to unmount the whole studio (src/main.tsx mounts one tree), so a crash in a side panel took the
// operator's rundown, Take and Out with it while the outputs kept playing what nobody could take
// off. Each panel of the production page sits in one of these: an error in it draws a short note
// and a Try again in that panel's place, and everything outside it keeps running. The page's own
// state (the session, the verbs, the wire) lives above every inner boundary, so a fault below it
// never restarts anything on air.
//
// What a boundary does not catch, by React's design: an error in an event handler or in async
// code. Those already end as notes on the page (a failed send says so); only a render or an effect
// can blank the screen.

import { Component, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  /** The panel's name: its fault note's test id is `panel-fault-<name>`. */
  name: string;
  /** A new value clears a fault, as Try again does: the panel was given something else to show. */
  resetKey?: unknown;
  /** The note, when the panel's place needs one other than the default. */
  note?: string;
  children?: ReactNode;
}

interface State {
  failed: boolean;
  resetKey: unknown;
  /** Bumped by Try again, so the panel mounts afresh rather than reusing the state that threw. */
  attempt: number;
}

export class PanelBoundary extends Component<Props, State> {
  state: State = { failed: false, resetKey: this.props.resetKey, attempt: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return Object.is(props.resetKey, state.resetKey) ? null : { failed: false, resetKey: props.resetKey, attempt: state.attempt + 1 };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[panel ${this.props.name}] stopped:`, error, info.componentStack);
  }

  private retry = () => this.setState((s) => ({ failed: false, attempt: s.attempt + 1 }));

  render(): ReactNode {
    if (this.state.failed) {
      return (
        <div className="panel-fault" role="alert" data-testid={`panel-fault-${this.props.name}`}>
          <span>{this.props.note ?? 'This panel stopped working.'}</span>
          <button type="button" onClick={this.retry}>
            Try again
          </button>
        </div>
      );
    }
    return (
      <PanelAttempt key={this.state.attempt}>
        {TEST_SEAM && <Tripwire name={this.props.name} />}
        {this.props.children}
      </PanelAttempt>
    );
  }
}

/** One mount of the panel: a new key mounts its children afresh. */
function PanelAttempt({ children }: { children?: ReactNode }) {
  return <>{children}</>;
}

// ── THE TEST SEAM: a browser spec makes a named panel throw in render (e2e/playout-drills.spec.ts).
// Only on the dev server and the e2e build; a production build drops it with the rest of the
// e2e doors (src/app/e2eModules.ts uses the same gate). ──
const TEST_SEAM = import.meta.env.DEV || (typeof __NOACG_E2E__ === 'boolean' && __NOACG_E2E__);
let failing: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const subscribe = (run: () => void) => {
  listeners.add(run);
  return () => listeners.delete(run);
};

/** Make the named panel throw on its next render (null clears every one). A no-op in production. */
export function failPanelForTest(name: string | null): void {
  if (!TEST_SEAM) return;
  failing = name === null ? new Set() : new Set([...failing, name]);
  for (const run of [...listeners]) run();
}

function Tripwire({ name }: { name: string }) {
  const armed = useSyncExternalStore(subscribe, () => failing.has(name));
  if (armed) throw new Error(`test fault in panel ${name}`);
  return null;
}
