export type AIProvider = 'openai' | 'gemini' | 'anthropic' | 'groq' | 'openrouter';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AIConfigOverride {
  provider?: AIProvider;
  model?: string;
  apiKey?: string;
  temperature?: number;
}

export interface AIUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface AIResponse {
  reply: string;
  provider: AIProvider;
  model: string;
  latencyMs: number;
  usage?: AIUsage;
}

export interface RAGChunkMatch {
  id: string;
  source: string;
  heading: string;
  content: string;
  score: number;
}

export interface AssistantResponse extends AIResponse {
  sources: RAGChunkMatch[];
}
