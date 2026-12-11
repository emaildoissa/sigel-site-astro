import type { AIConfigOverride, AIProvider, AIResponse, ChatMessage } from './types';

export const DEFAULT_MODELS: Record<AIProvider, string> = {
  openai: 'gpt-4o-mini',
  gemini: 'gemini-3.8-flash',
  anthropic: 'claude-3-5-haiku-latest',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'openai/gpt-4o-mini',
};

function getEnv(key: string): string | undefined {
  const procEnv = typeof process !== 'undefined' ? process.env?.[key] : undefined;
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.[key];
  return (procEnv ?? metaEnv)?.trim() || undefined;
}

export function resolveAIConfig(override?: AIConfigOverride) {
  const rawProvider = (override?.provider || getEnv('AI_PROVIDER') || 'gemini').toLowerCase() as AIProvider;
  const validProviders: AIProvider[] = ['openai', 'gemini', 'anthropic', 'groq', 'openrouter'];
  const provider: AIProvider = validProviders.includes(rawProvider) ? rawProvider : 'gemini';

  const model = override?.model?.trim() || getEnv('AI_MODEL') || DEFAULT_MODELS[provider];

  const envKeyMap: Record<AIProvider, string> = {
    openai: 'OPENAI_API_KEY',
    gemini: 'GEMINI_API_KEY',
    anthropic: 'ANTHROPIC_API_KEY',
    groq: 'GROQ_API_KEY',
    openrouter: 'OPENROUTER_API_KEY',
  };

  const apiKey = override?.apiKey?.trim() || getEnv(envKeyMap[provider]);
  const envTemp = Number(getEnv('AI_TEMPERATURE'));
  const temperature =
    typeof override?.temperature === 'number'
      ? override.temperature
      : Number.isFinite(envTemp)
        ? envTemp
        : 0.3;

  return { provider, model, apiKey, temperature };
}

function normalizeAlternatingMessages(messages: ChatMessage[]): ChatMessage[] {
  const normalized: ChatMessage[] = [];
  for (const msg of messages) {
    const text = msg.content?.trim();
    if (!text) continue;
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === msg.role) {
      prev.content = `${prev.content}\n\n${text}`;
    } else {
      normalized.push({ role: msg.role, content: text });
    }
  }
  // Ensure first message is always from user (required by Gemini & Anthropic)
  while (normalized.length > 0 && normalized[0].role !== 'user') {
    normalized.shift();
  }
  return normalized;
}

async function fetchWithRetry(url: string, init: RequestInit, retries = 1): Promise<Response> {
  let lastRes: Response | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(url, init);
    if (res.ok || ![429, 500, 502, 503, 504].includes(res.status) || attempt === retries) {
      return res;
    }
    lastRes = res;
    await new Promise((r) => setTimeout(r, 900 * (attempt + 1)));
  }
  return lastRes!;
}

async function callOpenAICompatible(
  endpoint: string,
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: ChatMessage[],
  temperature: number,
  extraHeaders?: Record<string, string>,
) {
  const res = await fetchWithRetry(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      temperature,
      messages: [
        { role: 'system', content: systemPrompt },
        ...messages.map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `HTTP ${res.status} ao chamar ${endpoint}`;
    throw new Error(errMsg);
  }

  const reply = data?.choices?.[0]?.message?.content?.trim();
  if (!reply) throw new Error('Resposta vazia retornada pelo provedor de IA.');

  return {
    reply,
    usage: data?.usage
      ? {
          promptTokens: data.usage.prompt_tokens,
          completionTokens: data.usage.completion_tokens,
          totalTokens: data.usage.total_tokens,
        }
      : undefined,
  };
}

async function callGemini(
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: ChatMessage[],
  temperature: number,
) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const normalized = normalizeAlternatingMessages(messages);
  const contents = normalized.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { temperature },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `HTTP ${res.status} ao chamar Google Gemini`;
    throw new Error(errMsg);
  }

  const reply = data?.candidates?.[0]?.content?.parts
    ?.map((p: { text?: string }) => p.text || '')
    .join('')
    .trim();

  if (!reply) throw new Error('Resposta vazia retornada pelo Google Gemini.');

  return {
    reply,
    usage: data?.usageMetadata
      ? {
          promptTokens: data.usageMetadata.promptTokenCount,
          completionTokens: data.usageMetadata.candidatesTokenCount,
          totalTokens: data.usageMetadata.totalTokenCount,
        }
      : undefined,
  };
}

async function callAnthropic(
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: ChatMessage[],
  temperature: number,
) {
  const normalized = normalizeAlternatingMessages(messages);
  const res = await fetchWithRetry('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 1024,
      temperature,
      system: systemPrompt,
      messages: normalized.map((m) => ({ role: m.role, content: m.content })),
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const errMsg = data?.error?.message || `HTTP ${res.status} ao chamar Anthropic`;
    throw new Error(errMsg);
  }

  const reply = data?.content
    ?.filter((c: { type?: string }) => c.type === 'text')
    ?.map((c: { text?: string }) => c.text || '')
    .join('')
    .trim();

  if (!reply) throw new Error('Resposta vazia retornada pela Anthropic.');

  return {
    reply,
    usage: data?.usage
      ? {
          promptTokens: data.usage.input_tokens,
          completionTokens: data.usage.output_tokens,
          totalTokens: (data.usage.input_tokens || 0) + (data.usage.output_tokens || 0),
        }
      : undefined,
  };
}

export async function generateAIResponse(
  messages: ChatMessage[],
  systemPrompt: string,
  override?: AIConfigOverride,
): Promise<AIResponse> {
  const { provider, model, apiKey, temperature } = resolveAIConfig(override);

  if (!apiKey) {
    throw new Error(
      `API Key não configurada para o provedor "${provider}". Defina a variável de ambiente correspondente ou informe uma chave no painel de testes.`,
    );
  }

  const start = Date.now();
  let result: { reply: string; usage?: AIResponse['usage'] };

  switch (provider) {
    case 'openai':
      result = await callOpenAICompatible(
        'https://api.openai.com/v1/chat/completions',
        apiKey,
        model,
        systemPrompt,
        messages,
        temperature,
      );
      break;
    case 'groq':
      result = await callOpenAICompatible(
        'https://api.groq.com/openai/v1/chat/completions',
        apiKey,
        model,
        systemPrompt,
        messages,
        temperature,
      );
      break;
    case 'openrouter':
      result = await callOpenAICompatible(
        'https://openrouter.ai/api/v1/chat/completions',
        apiKey,
        model,
        systemPrompt,
        messages,
        temperature,
        {
          'HTTP-Referer': 'https://sigelinformatica.com.br',
          'X-Title': 'Sigel Informatica AI Chat',
        },
      );
      break;
    case 'gemini':
      result = await callGemini(apiKey, model, systemPrompt, messages, temperature);
      break;
    case 'anthropic':
      result = await callAnthropic(apiKey, model, systemPrompt, messages, temperature);
      break;
  }

  return {
    reply: result.reply,
    provider,
    model,
    latencyMs: Date.now() - start,
    usage: result.usage,
  };
}
