'use client';
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main id="main" className="inbox-loading">
      <h1>Agent runs could not be loaded.</h1>
      <p>Please try again.</p>
      <button type="button" className="button dark" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
