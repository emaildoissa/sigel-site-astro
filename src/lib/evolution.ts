function getEnv(key: string): string | undefined {
  const procEnv = typeof process !== 'undefined' ? process.env?.[key] : undefined;
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.[key];
  return (procEnv ?? metaEnv)?.trim() || undefined;
}

export function getEvolutionConfig() {
  const baseUrl = getEnv('EVOLUTION_API_URL')?.replace(/\/+$/, '');
  const apiKey = getEnv('EVOLUTION_API_KEY');
  const instance = getEnv('EVOLUTION_INSTANCE_NAME');
  const notifyNumber = getEnv('EVOLUTION_NOTIFY_NUMBER')?.replace(/\D/g, '');
  const webhookSecret = getEnv('EVOLUTION_WEBHOOK_SECRET');

  return {
    baseUrl,
    apiKey,
    instance,
    notifyNumber,
    webhookSecret,
    isConfigured: Boolean(baseUrl && apiKey && instance),
  };
}

export function normalizeWhatsAppNumber(raw: string): string {
  // Strip @s.whatsapp.net or @lid if present, then keep digits
  const beforeAt = raw.includes('@') ? raw.split('@')[0] : raw;
  return beforeAt.replace(/\D/g, '');
}

export async function sendWhatsAppText(toNumber: string, text: string): Promise<{ ok: boolean; error?: string }> {
  const { baseUrl, apiKey, instance, isConfigured } = getEvolutionConfig();
  if (!isConfigured || !baseUrl || !apiKey || !instance) {
    return { ok: false, error: 'Evolution API não configurada.' };
  }

  const cleanNumber = normalizeWhatsAppNumber(toNumber);
  if (!cleanNumber) {
    return { ok: false, error: 'Número de destino inválido.' };
  }

  const endpoint = `${baseUrl}/message/sendText/${encodeURIComponent(instance)}`;

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: apiKey,
      },
      body: JSON.stringify({
        number: cleanNumber,
        text,
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return { ok: false, error: `Evolution HTTP ${res.status}: ${errBody.slice(0, 200)}` };
    }

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Erro desconhecido ao chamar Evolution API',
    };
  }
}

export interface MirrorSiteChatParams {
  sessionId: string;
  userMessage: string;
  aiReply: string;
  page?: string;
  origin?: string;
  leadName?: string;
  leadPhone?: string;
}

export async function mirrorSiteChatToWhatsApp(params: MirrorSiteChatParams): Promise<void> {
  const { notifyNumber, isConfigured } = getEvolutionConfig();
  if (!isConfigured || !notifyNumber) return;

  const lines = [
    `💬 *Novo atendimento no Chat do Site*`,
    `🆔 Sessão: \`${params.sessionId.slice(0, 8)}\``,
  ];

  if (params.leadName) lines.push(`👤 Nome: ${params.leadName}`);
  if (params.leadPhone) lines.push(`📱 WhatsApp: ${params.leadPhone}`);
  if (params.page) lines.push(`🌐 Página: ${params.page}`);
  if (params.origin) lines.push(`📍 Origem: ${params.origin}`);

  lines.push(
    '',
    `*Cliente:*`,
    params.userMessage,
    '',
    `*IA Sigel respondeu:*`,
    params.aiReply,
  );

  const result = await sendWhatsAppText(notifyNumber, lines.join('\n'));
  if (!result.ok) {
    console.warn('[Evolution Mirror] Falha ao espelhar chat:', result.error);
  }
}
