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

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#FBF7EE] text-[#2A0A10] flex items-center justify-center px-6 py-16">
          <div className="max-w-lg w-full border border-[#C59B38]/40 bg-white p-8 text-center">
            <p className="font-hindi text-xl text-[#4A0E17] font-semibold">श्री प्रेम मंदिर</p>
            <h1 className="font-display text-2xl text-[#2A0A10] mt-2">
              Unable to Load Section
            </h1>
            <p className="mt-3 text-sm text-[#5C3A31] leading-relaxed">
              We encountered a temporary issue while connecting to the temple portal. Please reload
              the page to continue.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 px-6 py-2.5 bg-[#4A0E17] text-[#FBF7EE] text-sm font-medium hover:bg-[#611420] transition-colors"
            >
              Reload Portal
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
