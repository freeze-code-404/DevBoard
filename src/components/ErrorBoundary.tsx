import React from "react";

interface State {
  error: Error | null;
}

/** Without this, an error while drawing any panel would leave the whole window blank. */
export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="empty-state" role="alert">
        <h3>L'interfaccia ha avuto un errore</h3>
        <p>I tuoi dati sono al sicuro e i processi avviati sono ancora attivi. Ricarica per continuare.</p>
        <pre className="code-output" style={{ maxWidth: 720, maxHeight: 220, textAlign: "left" }}>
          {`DevBoard ${__APP_VERSION__}\n${error.stack ?? error.message}`}
        </pre>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          Ricarica l'interfaccia
        </button>
      </div>
    );
  }
}
