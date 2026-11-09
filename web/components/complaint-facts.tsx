import { money } from '../lib/format';
const problems: Record<string, string> = {
  damaged: 'Damaged item',
  defective: 'Item does not work',
  wrong_item: 'Wrong item',
  missing_part: 'Missing part',
  not_delivered: 'Item not delivered',
  other: 'Another problem',
};
const languages: Record<string, string> = {
  english: 'English',
  pidgin: 'Nigerian Pidgin',
  other: 'Another language',
};
const moods: Record<string, string> = {
  calm: 'Polite or neutral',
  upset: 'Unhappy but civil',
  angry: 'Angry',
};
export function ComplaintFacts({ facts }: { facts: Record<string, unknown> }) {
  const asked =
    facts.refundScope === 'full'
      ? 'Full refund'
      : facts.refundScope === 'specific_amount' &&
          typeof facts.amountRequestedCents === 'number'
        ? money(facts.amountRequestedCents)
        : 'Nothing';
  const values = [
    [
      'Order',
      typeof facts.orderNumber === 'string' ? facts.orderNumber : 'Not stated',
    ],
    ['Problem', problems[String(facts.issue)] ?? 'Not stated'],
    ['Asked for', asked],
    ['Language', languages[String(facts.language)] ?? 'Not stated'],
    [
      'Flagged',
      facts.suspicious === true ? 'Yes, tried to instruct the agent' : 'No',
    ],
  ];
  return (
    <>
      <dl className="facts-grid">
        {values.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <details className="facts-more">
        <summary>More</summary>
        <dl>
          <dt>Mood</dt>
          <dd>{moods[String(facts.mood)] ?? 'Not stated'}</dd>
          <dt>Summary</dt>
          <dd className="plain-copy">
            {typeof facts.summary === 'string' ? facts.summary : 'Not stated'}
          </dd>
        </dl>
      </details>
    </>
  );
}
