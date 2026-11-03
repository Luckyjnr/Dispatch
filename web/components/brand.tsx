import Link from 'next/link';
import Image from 'next/image';

export function Brand({
  dark = false,
  linked = true,
  markOnDark = false,
}: {
  dark?: boolean;
  linked?: boolean;
  markOnDark?: boolean;
}) {
  const content = (
    <>
      <span
        className={'brand-mark' + (markOnDark ? ' brand-mark-on-dark' : '')}
      >
        <Image
          src={
            dark || markOnDark
              ? '/brand/logo-mark.svg'
              : '/brand/logo-mark-dark.svg'
          }
          width={26}
          height={26}
          alt=""
          aria-hidden="true"
          unoptimized
        />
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
