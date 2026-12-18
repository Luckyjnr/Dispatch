import {
  PublicDemoSafetyError,
  assertPublicDemo,
} from '../demo/public-demo-options.js';
import { safeWorkerError } from '../worker/runner.js';
let close: (() => Promise<void>) | undefined;
try {
  const { config } = await import('../config/env.js');
  assertPublicDemo(config, process.argv.slice(2));
  const { enableAppDatabase } = await import('../db/target.js');
  enableAppDatabase();
  const { closeDb } = await import('../db/client.js');
  close = closeDb;
  const { preparePublicDemo, publicDemoSummary } =
    await import('../demo/prepare-public-demo.js');
  console.log(
    publicDemoSummary(await preparePublicDemo({ args: process.argv.slice(2) })),
  );
} catch (error) {
  if (error instanceof PublicDemoSafetyError) console.error(error.message);
  else
    console.error(
      { err: safeWorkerError(error) },
      'Public demo preparation failed. Check production configuration, Stripe test mode and migrations.',
    );
  process.exitCode = 1;
} finally {
  if (close) {
    try {
      await close();
    } catch (error) {
      console.error(
        { err: safeWorkerError(error) },
        'Public demo database cleanup failed.',
      );
      process.exitCode = 1;
    }
  }
}
