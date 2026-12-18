import Link from 'next/link';
export function AdminFilters({
  path,
  params,
  extra,
}: {
  path: string;
  params: URLSearchParams;
  extra?: {
    name: string;
    label: string;
    options: readonly { value: string; label: string }[];
  };
}) {
  return (
    <form className="admin-filters" action={path} method="get">
      <label className="inbox-search">
        Search by order number
        <input
          name="q"
          type="search"
          maxLength={100}
          defaultValue={params.get('q') ?? ''}
          placeholder="DSP-0001"
        />
      </label>
      <label>
        From (UTC)
        <input
          name="from"
          type="date"
          defaultValue={params.get('from') ?? ''}
        />
      </label>
      <label>
        To (UTC)
        <input name="to" type="date" defaultValue={params.get('to') ?? ''} />
      </label>
      {extra && (
        <label>
          {extra.label}
          <select
            name={extra.name}
            defaultValue={params.get(extra.name) ?? 'all'}
          >
            {extra.options.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {['status', 'outcome'].map(
        (name) =>
          params.has(name) && (
            <input
              key={name}
              type="hidden"
              name={name}
              value={params.get(name) ?? 'all'}
            />
          ),
      )}
      <button className="button dark" type="submit">
        Apply filters
      </button>
      <Link href={path}>Clear filters</Link>
    </form>
  );
}
export function FilterTabs({
  path,
  params,
  name,
  items,
}: {
  path: string;
  params: URLSearchParams;
  name: string;
  items: { value: string; label: string; count?: number }[];
}) {
  return (
    <nav
      className="inbox-tabs"
      aria-label={name === 'status' ? 'Refund status' : 'Run outcome'}
    >
      {items.map((item) => {
        const next = new URLSearchParams(params);
        next.set(name, item.value);
        next.delete('page');
        return (
          <Link
            key={item.value}
            href={`${path}?${next}`}
            aria-current={
              (params.get(name) ?? 'all') === item.value ? 'page' : undefined
            }
          >
            {item.label}
            {item.count !== undefined && (
              <span className="mono">{item.count}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
