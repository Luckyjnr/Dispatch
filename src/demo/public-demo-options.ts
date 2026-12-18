export class PublicDemoSafetyError extends Error {}
export type PublicDemoEnvironment = {
  NODE_ENV: string;
  DEMO_MODE: boolean;
  STRIPE_SECRET_KEY: string;
  MAIL_REDIRECT_TO?: string;
};
export function assertPublicDemo(
  environment: PublicDemoEnvironment,
  args: string[],
): void {
  if (environment.NODE_ENV !== 'production')
    throw new PublicDemoSafetyError(
      'Public demo preparation requires NODE_ENV=production.',
    );
  if (!environment.DEMO_MODE)
    throw new PublicDemoSafetyError(
      'Public demo preparation requires DEMO_MODE=true.',
    );
  if (args.length !== 1 || args[0] !== '--confirm-public-demo')
    throw new PublicDemoSafetyError(
      'Pass --confirm-public-demo to prepare this public demo database.',
    );
  if (!environment.STRIPE_SECRET_KEY.startsWith('sk_test_'))
    throw new PublicDemoSafetyError(
      'Public demo preparation requires a Stripe sk_test_ key.',
    );
  if (!environment.MAIL_REDIRECT_TO)
    throw new PublicDemoSafetyError(
      'Public demo preparation requires MAIL_REDIRECT_TO.',
    );
}
