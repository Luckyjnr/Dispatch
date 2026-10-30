export const replyCheckNames = [
  'no_internal_codes',
  'no_delivery_claims',
  'no_false_approval',
  'mentions_review',
] as const;
export type ReplyCheckName = (typeof replyCheckNames)[number];

export function checkReply(
  reply: string,
  refundStatus: string | null,
): ReplyCheckName[] {
  const failed: ReplyCheckName[] = [];
  if (
    /\b[A-Z]{2,}(_[A-Z]+)+\b/.test(reply) ||
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.test(
      reply,
    )
  )
    failed.push('no_internal_codes');
  if (
    /on its way|will arrive|arriving|has shipped|tracking shows|out for delivery/i.test(
      reply,
    )
  )
    failed.push('no_delivery_claims');
  if (refundStatus === 'pending_approval') {
    if (
      /has been approved|is approved|we've approved|we have approved|approved your/i.test(
        reply,
      )
    )
      failed.push('no_false_approval');
    if (!/review|approval/i.test(reply)) failed.push('mentions_review');
  }
  return failed;
}
