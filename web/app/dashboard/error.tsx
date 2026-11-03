'use client';

export default function DashboardError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main id="main" className="error-page">
      <div className="panel">
        <h1>We couldn&apos;t load your dashboard.</h1>
        <p>Try again to load the latest status of your refunds.</p>
        <button type="button" className="button dark" onClick={reset}>
          Try again
        </button>
      </div>
    </main>
  );
}
