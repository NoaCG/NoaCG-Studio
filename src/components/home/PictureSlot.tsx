// THE PICTURE TYPED ON, in a place of its own: code that is gone after a deploy, or a fault while it
// draws, costs the picture alone, and the boxes below it go on (docs/work-specs/type-on-graphic/spec.md).

import { Component, lazy, Suspense, type ComponentProps } from 'react';
import { pictureTrial } from '../../model/pictureTrial';

const PictureEditor = lazy(() => import('./PictureEditor'));

export class PictureSlot extends Component<ComponentProps<typeof PictureEditor>, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error): void {
    console.error('[picture editor] stopped:', error);
  }

  render() {
    if (!pictureTrial || this.state.failed || this.props.fields.length === 0) return null;
    return (
      <Suspense fallback={null}>
        <PictureEditor {...this.props} />
      </Suspense>
    );
  }
}
