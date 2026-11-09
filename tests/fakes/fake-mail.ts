import type { EmailMessage, EmailTransport } from '../../src/email/sender.js';
export class FakeMailTransport implements EmailTransport {
  readonly messages: EmailMessage[] = [];
  failure: Error | null = null;
  beforeSend?: (message: EmailMessage) => Promise<void>;
  async sendMail(message: EmailMessage): Promise<void> {
    await this.beforeSend?.(message);
    if (this.failure) throw this.failure;
    this.messages.push(structuredClone(message));
  }
}
