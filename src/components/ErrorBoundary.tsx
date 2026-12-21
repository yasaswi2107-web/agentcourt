import { Component, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  /** Shown above the error message, e.g. the section that failed. */
  label: string;
  children: ReactNode;
}

interface ErrorBoundaryState {
  message: string | null;
}

/**
 * Keeps one section's render failure (e.g. a malformed recorded run) from
 * blanking the whole page: the section is replaced with an error banner.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { message: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { message: error instanceof Error ? error.message : 'Unknown rendering error.' };
  }

  render() {
    if (this.state.message === null) {
      return this.props.children;
    }
    return (
      <section className="section" aria-label={this.props.label}>
        <div className="container stack-lg">
          <p className="error-banner" role="alert">
            {this.props.label} could not be displayed: {this.state.message} Reload the page to start over.
          </p>
        </div>
      </section>
    );
  }
}
