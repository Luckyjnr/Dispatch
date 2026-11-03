import Link from 'next/link';
import { Icon } from './icons';

export function Brand({
  dark = false,
  linked = true,
}: {
  dark?: boolean;
  linked?: boolean;
}) {
  const content = (
    <>
      <span className="brand-mark">
        <Icon name="arrow" size={14} />
      </span>
      Dispatch
    </>
  );
  const className = `brand${dark ? ' brand-dark' : ''}`;
  return linked ? (
    <Link href="/" className={className}>
      {content}
    </Link>
  ) : (
    <span className={className}>{content}</span>
  );
}
