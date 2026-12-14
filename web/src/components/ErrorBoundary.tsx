import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  name: string;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || '组件渲染发生意外异常',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[Corda ErrorBoundary:${this.props.name}]`, error, info?.componentStack);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <div className="corda-error-boundary" role="alert">
        <div className="corda-eb-card">
          <div className="corda-eb-head">
            <AlertTriangle size={16} color="var(--prism-amber)" />
            <span>{this.props.name} 局部渲染受阻</span>
          </div>
          <p className="corda-eb-msg">{this.state.message}</p>
          <p className="corda-eb-hint">
            其余模块与 SQLite 不可变对话数据完全安全，点击下方即可局部重置恢复。
          </p>
          <button
            type="button"
            className="prism-btn is-primary"
            onClick={() => this.setState({ hasError: false, message: '' })}
          >
            <RotateCcw size={12.5} />
            局部恢复重试
          </button>
        </div>
      </div>
    );
  }
}
