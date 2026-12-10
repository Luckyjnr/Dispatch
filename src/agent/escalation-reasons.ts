// These labels, never the model's note, are safe for the activity feed and trace.
export function escalationReason(reason: unknown): string {
  const text = typeof reason === 'string' ? reason : '';
  const rules: [RegExp, string][] = [
    [/EARLIER_REFUND_FAILED|earlier.*refund.*failed/i, 'Earlier refund failed'],
    [
      /suspicious|prompt injection|tried to instruct|ignore.*rules/i,
      'Message tried to instruct the agent',
    ],
    [
      /ORDER_NOT_FOUND|no matching order|order.*not found|wrong order|different customer|belongs to another/i,
      'No matching order found',
    ],
    [
      /EXCEEDS_BALANCE|more than.*paid|exceed.*(?:balance|remaining|paid|order total)|greater than.*(?:paid|total)/i,
      'Asked for more than was paid',
    ],
    [
      /pending_approval|approval limit|approval threshold|over.*limit/i,
      'Refund over the approval limit',
    ],
    [
      /could not read|extraction failed|LLM|model.*failed/i,
      'Could not read the complaint',
    ],
    [/NO_PAYMENT|no linked payment/i, 'No linked payment found'],
    [
      /INVALID_AMOUNT|amount did not match|no valid refund amount|amount needs review/i,
      'Refund amount needs review',
    ],
    [/no order number/i, 'No order number provided'],
    [/ALREADY_REFUNDED|already.*refund/i, 'Already refunded'],
    [/delivery question|delivery date|tracking/i, 'Delivery question'],
    [/not a refund|something other than.*refund/i, 'Not a refund request'],
  ];
  return (
    rules.find(([pattern]) => pattern.test(text))?.[1] ??
    "Needs a person's review"
  );
}
export function withoutToolNames(value: unknown): unknown {
  const plain = (text: string) =>
    text
      .replace(/lookup_order/gi, 'order lookup')
      .replace(/request_refund/gi, 'refund request')
      .replace(/escalate_to_human/gi, 'human review');
  if (typeof value === 'string') return plain(value);
  if (Array.isArray(value))
    return value.map((entry: unknown) => withoutToolNames(entry));
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]: [string, unknown]) => [
        plain(key),
        withoutToolNames(entry),
      ]),
    );
  return value;
}
