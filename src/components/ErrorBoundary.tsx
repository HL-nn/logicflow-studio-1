import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): State {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  private handleResetWorkspace = () => {
    try {
      localStorage.removeItem('logicflow_active_workspace_v1');
    } catch {
      /* ignore */
    }
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          background: '#0b1120',
          color: '#e2e8f0',
          fontFamily: 'system-ui, sans-serif',
        }}
      >
        <div
          style={{
            maxWidth: 460,
            padding: 24,
            borderRadius: 12,
            background: '#131c2e',
            border: '1px solid #24324d',
          }}
        >
          <h2 style={{ margin: '0 0 8px', fontSize: 18 }}>
            Произошла ошибка интерфейса
          </h2>
          <p style={{ margin: '0 0 16px', fontSize: 13, color: '#94a3b8' }}>
            {this.state.message || 'Непредвиденная ошибка при отображении схемы.'}
          </p>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                padding: '8px 14px',
                borderRadius: 8,
                border: '1px solid #334155',
                background: '#1e293b',
                color: '#f8fafc',
                cursor: 'pointer',
              }}
            >
              Перезагрузить
            </button>
            <button
              type="button"
              onClick={this.handleResetWorkspace}
              style={{
                padding: '8px 14px',
                borderRadius: 8,
                border: 'none',
                background: '#0ea5e9',
                color: '#ffffff',
                cursor: 'pointer',
              }}
            >
              Сбросить рабочую область
            </button>
          </div>
        </div>
      </div>
    );
  }
}
