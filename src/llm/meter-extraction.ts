import type { LlmClient } from './provider.js';
// Compatibility wrapper: provider adapters now own all billing and budget checks.
export function meterExtractionClient(
  _complaintId: string,
  client: LlmClient,
): LlmClient {
  return client;
}
