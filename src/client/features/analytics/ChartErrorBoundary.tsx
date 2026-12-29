import { Component, type ReactNode } from 'react';
import { BENTO_CARD } from '../../components/bento-tokens';
import { AlertTriangleIcon } from '../../components/Icons';

interface ChartErrorBoundaryProps {
  children: ReactNode;
  title?: string;
}

interface ChartErrorBoundaryState {
  hasError: boolean;
}

/**
 * Isolates lazy-loaded Chart.js chunk or canvas rendering errors so users see a
 * calm retry UI rather than crashing the entire Analytics route.
 */
export class ChartErrorBoundary extends Component<
  ChartErrorBoundaryProps,
  ChartErrorBoundaryState
> {
  override state: ChartErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ChartErrorBoundaryState {
    return { hasError: true };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className={`${BENTO_CARD} flex flex-wrap items-center justify-between gap-3 border-[var(--status-rose-border)] bg-[var(--status-rose-bg)]`}
        >
          <div className="flex min-w-0 items-center gap-2.5 text-sm text-[var(--status-rose-fg)]">
            <AlertTriangleIcon className="h-5 w-5 shrink-0" />
            <p>
              {this.props.title ?? 'Charts could not be rendered right now.'} Try reloading the
              view.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false });
            }}
            className="h-9 rounded-lg border border-[var(--status-rose-border)] bg-[var(--surface-elevated)] px-3.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
