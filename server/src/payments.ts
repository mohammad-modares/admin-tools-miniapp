/**
 * Telegram Stars payments via the Bot API (XTR currency).
 *
 * NO real payment is attempted unless a bot token is configured AND the
 * user opens the invoice in Telegram and confirms it. The server only
 * creates the invoice link; Telegram handles the money.
 * https://core.telegram.org/bots/api#createinvoicelink
 */

export async function createStarsInvoice(
  botToken: string,
  title: string,
  description: string,
  payload: string,
  amountStars: number,
): Promise<string> {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/createInvoiceLink`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title,
      description,
      payload,
      provider_token: '', // empty = digital goods paid with Stars
      currency: 'XTR',
      prices: [{ label: title, amount: amountStars }],
    }),
  });
  const json = (await res.json()) as { ok: boolean; result?: string; description?: string };
  if (!json.ok || typeof json.result !== 'string') {
    throw new Error(`createInvoiceLink failed: ${json.description ?? 'unknown error'}`);
  }
  return json.result;
}

/**
 * Refund a Stars payment (Bot API refundStarPayment). Returns true when
 * Telegram accepted the refund.
 */
export async function refundStarPayment(
  botToken: string,
  userId: number,
  telegramPaymentChargeId: string,
): Promise<boolean> {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/refundStarPayment`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      user_id: userId,
      telegram_payment_charge_id: telegramPaymentChargeId,
    }),
  });
  const json = (await res.json()) as { ok: boolean; result?: boolean; description?: string };
  if (!json.ok) {
    throw new Error(`refundStarPayment failed: ${json.description ?? 'unknown error'}`);
  }
  return json.result === true;
}
