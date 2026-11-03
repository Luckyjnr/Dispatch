'use client';

export default function LoginError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main id="main" className="error-page">
      <div className="panel">
        <h1>Sign-in is temporarily unavailable.</h1>
        <p>We couldn&apos;t check your session. Please try again.</p>
        <button type="button" className="button dark" onClick={reset}>
          Try again
        </button>
      </div>
    </main>
  );
}
