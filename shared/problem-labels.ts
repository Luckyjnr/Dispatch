export const problemLabels = {
  damaged: 'Damaged',
  defective: 'Defective',
  wrong_item: 'Wrong item',
  missing_part: 'Missing part',
  not_delivered: 'Not delivered',
  other: 'Other',
} as const;
export function problemLabel(value: unknown): string {
  return typeof value === 'string' && Object.hasOwn(problemLabels, value)
    ? problemLabels[value as keyof typeof problemLabels]
    : problemLabels.other;
}
export function plainRefundReason(reason: string): string {
  const trimmed = reason.replace(/\s+/g, ' ').trim();
  if (Object.hasOwn(problemLabels, trimmed.toLowerCase()))
    return problemLabel(trimmed.toLowerCase());
  return trimmed.replace(
    /\b(wrong_item|missing_part|not_delivered)\b/gi,
    (value) => problemLabel(value.toLowerCase()),
  );
}
