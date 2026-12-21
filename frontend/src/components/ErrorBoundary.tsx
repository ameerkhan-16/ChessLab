import React from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  sectionName?: string;
  fullPage?: boolean;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || "Unexpected rendering error.",
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[ChessLab ErrorBoundary${this.props.sectionName ? `: ${this.props.sectionName}` : ""}]`, error, info);
  }

  private handleReset = () => {
    if (this.props.fullPage) {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, errorMessage: "" });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fullPage) {
        return (
          <div className="min-h-[100dvh] w-full flex items-center justify-center bg-slate-950 text-slate-100 p-6">
            <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 text-center space-y-4 shadow-xl">
              <div className="w-12 h-12 rounded-full bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-6 h-6 text-amber-400" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-base font-semibold text-white">Something went wrong</h1>
                <p className="text-xs text-slate-400">
                  ChessLab ran into an unexpected error. Your local games and progress are safe.
                </p>
                {this.state.errorMessage && (
                  <p className="text-[11px] font-mono text-slate-500 bg-slate-950 border border-slate-800 rounded-md px-2.5 py-1.5 break-words">
                    {this.state.errorMessage}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={this.handleReset}
                className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reload
              </button>
            </div>
          </div>
        );
      }
      return (
        <div className="rounded-lg bg-slate-900 border border-slate-800 p-6 text-center space-y-3 my-4">
          <div className="w-10 h-10 rounded-full bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-5 h-5 text-amber-400" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-white">
              {this.props.sectionName
                ? `${this.props.sectionName} ran into a display issue`
                : "Something went wrong"}
            </h3>
            <p className="text-xs text-slate-400 max-w-md mx-auto">
              {this.state.errorMessage}
            </p>
          </div>
          <button
            type="button"
            onClick={this.handleReset}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-md bg-emerald-600 hover:bg-emerald-500 text-xs font-medium text-white cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reload View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
