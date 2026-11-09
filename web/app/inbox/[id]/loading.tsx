import { Sidebar } from '../../../components/sidebar';
export default function Loading() {
  return (
    <div className="dashboard-shell">
      <Sidebar active="inbox" />
      <main
        id="main"
        className="dashboard-main"
        aria-busy="true"
        aria-label="Loading complaints"
      >
        <div className="skeleton skeleton-heading" />
        {[1, 2, 3, 4].map((n) => (
          <div key={n} className="panel skeleton inbox-skeleton" />
        ))}
      </main>
    </div>
  );
}
