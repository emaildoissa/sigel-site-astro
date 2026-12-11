import type { APIRoute } from 'astro';
import { askAssistant } from '../../lib/ai/assistant';
import type { ChatMessage } from '../../lib/ai/types';
import { mirrorSiteChatToWhatsApp } from '../../lib/evolution';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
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
    return new Response(JSON.stringify({ error: 'Mensagem vazia.' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (message.length > 2000) {
    return new Response(JSON.stringify({ error: 'Mensagem muito longa (máx. 2000 caracteres).' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const history: ChatMessage[] = Array.isArray(body?.history) ? body.history : [];
  const sessionId =
    typeof body?.sessionId === 'string' && body.sessionId.trim()
      ? body.sessionId.trim()
      : crypto.randomUUID();
  const page = typeof body?.page === 'string' ? body.page.slice(0, 200) : undefined;
  const origin = typeof body?.origin === 'string' ? body.origin.slice(0, 120) : undefined;
  const leadName = typeof body?.lead?.name === 'string' ? body.lead.name.trim().slice(0, 80) : undefined;
  const leadPhone = typeof body?.lead?.phone === 'string' ? body.lead.phone.trim().slice(0, 30) : undefined;

  try {
    const result = await askAssistant({
      message,
      history,
      channel: 'site',
      page,
    });

    // Mirror to WhatsApp via Evolution API without failing the user response
    await mirrorSiteChatToWhatsApp({
      sessionId,
      userMessage: message,
      aiReply: result.reply,
      page,
      origin,
      leadName,
      leadPhone,
    }).catch((err) => {
      console.warn('[Chat API] Erro ao espelhar no WhatsApp:', err);
    });

    return new Response(
      JSON.stringify({
        reply: result.reply,
        sessionId,
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  } catch (err) {
    console.error('[Chat API] Erro ao gerar resposta:', err);
    return new Response(
      JSON.stringify({
        error:
          'Desculpe, nosso assistente está temporariamente indisponível. Você pode falar direto com nossa equipe pelo WhatsApp (51) 99325-7923.',
      }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  }
};
