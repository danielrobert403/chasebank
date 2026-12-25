import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('Application ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      let friendly = 'Something went wrong while loading the application.';
      if (this.state.message.includes('permission-denied') || this.state.message.includes('insufficient permissions')) {
        friendly = 'Cloud database access denied. Please sign in with the authorized Google account.';
      } else if (this.state.message.includes('Quota exceeded')) {
        friendly = 'Daily cloud database quota exceeded. Quota resets at midnight Pacific.';
      }

      return (
        <div className="min-h-screen bg-[#F4F6F9] flex items-center justify-center p-6 font-sans">
          <div className="max-w-md w-full bg-white rounded-xl border border-slate-200 shadow-sm p-6 text-center space-y-3">
            <h1 className="text-lg font-bold text-slate-900">Unable to load page</h1>
            <p className="text-sm text-slate-600">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-[#0B3968] hover:bg-[#082E55] text-white text-sm font-semibold rounded-lg cursor-pointer"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
