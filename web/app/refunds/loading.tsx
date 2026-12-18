import { Sidebar } from '../../components/sidebar';
export default function Loading() {
  return (
    <div className="dashboard-shell">
      <Sidebar active="refunds" />
      <main
        id="main"
        className="dashboard-main"
        aria-busy="true"
        aria-label="Loading refunds"
      >
        <span className="sr-only">Loading refunds…</span>
        <div className="skeleton skeleton-heading" />
        <div className="panel skeleton skeleton-panel" />
      </main>
    </div>
  );
}
