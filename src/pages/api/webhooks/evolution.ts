import type { APIRoute } from 'astro';
import { askAssistant } from '../../../lib/ai/assistant';
import type { ChatMessage } from '../../../lib/ai/types';
import { getEvolutionConfig, sendWhatsAppText } from '../../../lib/evolution';

export const prerender = false;

// Deduplication and short-term memory for warm serverless instances
const processedMessageIds = new Set<string>();
const whatsappSessions = new Map<string, ChatMessage[]>();

function rememberMessageId(id: string) {
  processedMessageIds.add(id);
  if (processedMessageIds.size > 300) {
    const first = processedMessageIds.values().next().value;
    if (first) processedMessageIds.delete(first);
  }
}

function extractIncomingText(data: Record<string, any>): string | null {
  const msg = data?.message;
  if (!msg || typeof msg !== 'object') return null;

  const text =
    msg.conversation ||
    msg.extendedTextMessage?.text ||
    msg.imageMessage?.caption ||
    msg.videoMessage?.caption ||
    null;

  return typeof text === 'string' && text.trim().length > 0 ? text.trim() : null;
}

export const POST: APIRoute = async ({ request, url }) => {
  const { webhookSecret } = getEvolutionConfig();

  if (webhookSecret) {
    const headerSecret = request.headers.get('x-webhook-secret');
    const querySecret = url.searchParams.get('secret');
    if (headerSecret !== webhookSecret && querySecret !== webhookSecret) {
      return new Response(JSON.stringify({ error: 'Unauthorized webhook' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  }

  let payload: Record<string, any>;
  try {
    payload = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON payload' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const eventName = String(payload?.event || '').toLowerCase();
  if (eventName && eventName !== 'messages.upsert' && eventName !== 'messages_upsert') {
    return new Response(JSON.stringify({ ok: true, ignored: 'event_not_handled' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const data = payload?.data;
  const key = data?.key;
  const remoteJid = String(key?.remoteJid || '');
  const messageId = String(key?.id || '');

  // Anti-loop & safety filters
  if (!remoteJid || key?.fromMe === true) {
    return new Response(JSON.stringify({ ok: true, ignored: 'from_me_or_empty' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast') {
    return new Response(JSON.stringify({ ok: true, ignored: 'group_or_broadcast' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (messageId && processedMessageIds.has(messageId)) {
    return new Response(JSON.stringify({ ok: true, ignored: 'duplicate_message' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const incomingText = extractIncomingText(data);
  if (!incomingText) {
    return new Response(JSON.stringify({ ok: true, ignored: 'non_text_message' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  if (messageId) rememberMessageId(messageId);

  try {
    const history = whatsappSessions.get(remoteJid) || [];
    const result = await askAssistant({
      message: incomingText,
      history,
      channel: 'whatsapp',
    });

    const updatedHistory: ChatMessage[] = [
      ...history,
      { role: 'user', content: incomingText },
      { role: 'assistant', content: result.reply },
    ].slice(-8);
    whatsappSessions.set(remoteJid, updatedHistory);

    const sendRes = await sendWhatsAppText(remoteJid, result.reply);

    return new Response(
      JSON.stringify({
        ok: true,
        sent: sendRes.ok,
        provider: result.provider,
        model: result.model,
        error: sendRes.error,
      }),
      {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  } catch (err) {
    console.error('[Evolution Webhook] Erro ao processar mensagem:', err);
    return new Response(
      JSON.stringify({
        ok: false,
        error: err instanceof Error ? err.message : 'Erro interno',
      }),
      {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      },
    );
  }
};
