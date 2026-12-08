// Compatibility exports for existing tools and scripted fakes.
export type {
  LlmClient,
  AssistantMessage,
  ChatMessage,
  OpenAiTool,
} from './provider.js';
export { GroqClient as OpenAiCompatibleClient } from './groq.js';
