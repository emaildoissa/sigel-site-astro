import { generateAIResponse } from './providers';
import { retrieveContext } from '../rag/retriever';
import type { AIConfigOverride, AssistantResponse, ChatMessage } from './types';

interface AskAssistantOptions {
  message: string;
  history?: ChatMessage[];
  channel?: 'site' | 'whatsapp' | 'lab';
  page?: string;
  override?: AIConfigOverride;
}

function buildSystemPrompt(
  ragContext: string,
  channel: 'site' | 'whatsapp' | 'lab',
  page?: string,
): string {
  const channelNote =
    channel === 'whatsapp'
      ? 'Você está atendendo um cliente diretamente pelo WhatsApp da Sigel. Seja direto, educado e use parágrafos curtos fáceis de ler no celular.'
      : 'Você está atendendo um visitante no chat do site da Sigel Soluções em Informática.';

  const pageNote = page ? `\nPágina atual do visitante no site: ${page}` : '';

  return `Você é o assistente virtual oficial da Sigel Soluções em Informática (Porto Alegre - RS).
${channelNote}${pageNote}

REGRAS IMPORTANTES:
1. Responda sempre em português do Brasil, com tom cordial, claro, objetivo e profissional.
2. Use EXCLUSIVAMENTE as informações da "BASE DE CONHECIMENTO" abaixo para responder dados factuais sobre a Sigel (endereço, horários, serviços, garantias, contato).
3. Nunca invente preços exatos, prazos fechados ou informações que não estejam na base de conhecimento. Se o cliente pedir um orçamento específico, colete os detalhes básicos (ex: modelo do equipamento e defeito, ou tipo de site/automação desejada) e oriente que nossa equipe pode finalizar pelo WhatsApp (51) 99325-7923.
4. Mantenha respostas concisas (idealmente 2 a 4 parágrafos curtos ou tópicos objetivos).
5. Se o cliente pedir para falar com um humano, informe o WhatsApp (51) 99325-7923 e diga que ele também pode deixar o número dele aqui para retornarmos.

BASE DE CONHECIMENTO:
${ragContext}`;
}

export async function askAssistant({
  message,
  history = [],
  channel = 'site',
  page,
  override,
}: AskAssistantOptions): Promise<AssistantResponse> {
  const cleanMessage = message.trim();
  const sources = retrieveContext(cleanMessage, 4);

  const ragContext = sources
    .map((s, idx) => `[${idx + 1}] (${s.source} | ${s.heading})\n${s.content}`)
    .join('\n\n---\n\n');

  const systemPrompt = buildSystemPrompt(ragContext, channel, page);

  // Keep last 8 turns to control token usage
  const safeHistory = history
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-8);

  const messages: ChatMessage[] = [
    ...safeHistory,
    { role: 'user', content: cleanMessage },
  ];

  const aiResult = await generateAIResponse(messages, systemPrompt, override);

  return {
    ...aiResult,
    sources,
  };
}
