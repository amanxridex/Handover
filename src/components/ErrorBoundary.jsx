import React from 'react';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(err) {
    return { hasError: true, errorMessage: String(err?.message || '') };
  }

  componentDidCatch(err) {
    console.error('[Handover ErrorBoundary]', err);
    const msg = String(err?.message || '');
    if (
      typeof window !== 'undefined' &&
      /dynamically imported module|loading chunk|chunkloaderror|importing a module script failed/i.test(msg)
    ) {
      try {
        const lastReload = Number(window.sessionStorage.getItem('handover_chunk_reload_ts') || 0);
        if (Date.now() - lastReload > 10000) {
          window.sessionStorage.setItem('handover_chunk_reload_ts', String(Date.now()));
          window.location.reload();
          return;
        }
      } catch {
        // Ignore storage error
      }
    }
    this.props.onError?.(err);
  }

  render() {
    if (this.state.hasError) {
      if (this.props.silent) {
        return null;
      }
      return (
        <div
          role="alert"
          style={{
            minHeight: '100dvh',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            background: '#0b0c10',
            color: '#ffffff',
            textAlign: 'center',
            gap: '14px',
          }}
        >
          <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700 }}>Handover recovered from a temporary glitch</h2>
          <p style={{ margin: 0, fontSize: '14px', color: 'rgba(255,255,255,0.72)', maxWidth: '300px' }}>
            Tap below to continue smoothly.
          </p>
          {this.state.errorMessage ? (
            <p style={{ margin: 0, fontSize: '11px', color: 'rgba(255,255,255,0.42)', maxWidth: '320px', wordBreak: 'break-word' }}>
              {this.state.errorMessage}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, errorMessage: '' });
              this.props.onReset?.();
            }}
            style={{
              padding: '12px 24px',
              borderRadius: '999px',
              border: 'none',
              background: '#0052FF',
              color: '#ffffff',
              fontSize: '15px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Continue
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
