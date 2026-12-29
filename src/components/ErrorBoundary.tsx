import { Component, type ErrorInfo, type ReactNode } from 'react';
import { localMode, signOut } from '../lib/auth.ts';

interface State {
  error: Error | null;
}

/** Catches render errors so a bug shows a recoverable message, not a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Tracky crashed while rendering:', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="auth-page">
        <div className="auth-card crash-card" role="alert">
          <h1 className="auth-title">Something went wrong</h1>
          <p className="muted auth-sub">Tracky hit an unexpected error. Your data is safe.</p>
          <pre className="crash-detail">{error.message}</pre>
          <div className="button-row">
            <button type="button" className="btn btn-primary btn-md" onClick={() => window.location.reload()}>Reload</button>
            {!localMode && (
              <button type="button" className="btn btn-secondary btn-md" onClick={() => void signOut().then(() => window.location.reload())}>Sign out</button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
