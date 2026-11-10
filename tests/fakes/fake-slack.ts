import type { SlackPost } from '../../src/slack/sender.js';
export class FakeSlack {
  readonly messages: unknown[] = [];
  status = 200;
  retryAfter: string | null = null;
  failure: Error | null = null;
  beforePost?: () => Promise<void>;
  post: SlackPost = async (...args) => {
    const init = args[1];
    if (typeof init.body !== 'string')
      throw new Error('Expected a JSON message');
    this.messages.push(JSON.parse(init.body) as unknown);
    await this.beforePost?.();
    if (this.failure) throw this.failure;
    return new Response(this.status === 204 ? null : 'ok', {
      status: this.status,
      headers:
        this.retryAfter === null ? {} : { 'retry-after': this.retryAfter },
    });
  };
}
