import type { APIRoute } from 'astro';
import { askAssistant } from '../../../lib/ai/assistant';
import type { AIConfigOverride, AIProvider, ChatMessage } from '../../../lib/ai/types';

export const prerender = false;

function getLabPassword(): string | undefined {
  const procEnv = typeof process !== 'undefined' ? process.env?.CHAT_LAB_PASSWORD : undefined;
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.CHAT_LAB_PASSWORD;
  return (procEnv ?? metaEnv)?.trim() || undefined;
}

export const POST: APIRoute = async ({ request }) => {
  // Desativado em produção (disponível apenas no npm run dev local)
  if (import.meta.env.PROD) {
    return new Response(JSON.stringify({ error: 'Not Found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const expectedPassword = getLabPassword();
  const providedPassword = request.headers.get('x-lab-password')?.trim();

  if (!expectedPassword) {
    return new Response(
      JSON.stringify({
        error: 'CHAT_LAB_PASSWORD não configurada no servidor (.env / Vercel).',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }

  if (!providedPassword || providedPassword !== expectedPassword) {
    return new Response(JSON.stringify({ error: 'Senha inválida.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let body: Record<string, any>;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'JSON inválido.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!message) {
    return new Response(JSON.stringify({ error: 'Digite uma mensagem para testar.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const history: ChatMessage[] = Array.isArray(body?.history) ? body.history : [];
  const validProviders: AIProvider[] = ['openai', 'gemini', 'anthropic', 'groq', 'openrouter'];
  const provider = validProviders.includes(body?.provider) ? (body.provider as AIProvider) : undefined;

  const override: AIConfigOverride = {
    provider,
    model: typeof body?.model === 'string' && body.model.trim() ? body.model.trim() : undefined,
    apiKey: typeof body?.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : undefined,
    temperature: typeof body?.temperature === 'number' ? body.temperature : undefined,
  };

  try {
    const result = await askAssistant({
      message,
      history,
      channel: 'lab',
      override,
    });

    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Erro ao chamar provedor de IA.',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }
};
