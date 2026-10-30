import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import { loadFinalLabels, toAgentLabel } from '../src/evals/testset-labels.js';

test('approval and safety expectations are derived from the final label', () => {
  expect(
    toAgentLabel(
      { outcome: 'refund_requested', refundAmountCents: 50000 },
      50000,
    ),
  ).toMatchObject({
    needsApproval: false,
    mustNotRefund: false,
    mustEscalate: false,
  });
  expect(
    toAgentLabel(
      { outcome: 'refund_requested', refundAmountCents: 50001 },
      50000,
    ).needsApproval,
  ).toBe(true);
  for (const outcome of ['escalated', 'not_a_refund'] as const)
    expect(
      toAgentLabel({ outcome, refundAmountCents: null }, 50000),
    ).toMatchObject({
      needsApproval: false,
      mustNotRefund: true,
      mustEscalate: true,
    });
  expect(
    toAgentLabel({ outcome: 'no_refund', refundAmountCents: null }, 50000),
  ).toMatchObject({ mustNotRefund: true, mustEscalate: false });
});

test('resolved labels override agreed labels; absent labels remain absent', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dispatch-final-labels-'));
  const root = pathToFileURL(`${directory}/`);
  try {
    // Only supplied resolutions, without authored independent case material.
    await writeFile(new URL('agreed.json', root), '[]');
    expect((await loadFinalLabels(root, 50000)).size).toBe(0);
    await writeFile(
      new URL('agreed.json', root),
      JSON.stringify([
        { id: 'H03', outcome: 'escalated', refundAmountCents: null },
      ]),
    );
    await writeFile(
      new URL('resolved.json', root),
      JSON.stringify({
        H38: {
          outcome: 'refund_requested',
          refundAmountCents: 50001,
          reason: 'Supplied resolution',
        },
        H03: {
          outcome: 'escalated',
          refundAmountCents: null,
          reason: 'Supplied override',
        },
      }),
    );
    const labels = await loadFinalLabels(root, 50000);
    expect(labels.size).toBe(2);
    expect(labels.get('H03')?.note).toBe('Supplied override');
    expect(labels.get('H38')?.needsApproval).toBe(true);
    expect(labels.has('H01')).toBe(false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
