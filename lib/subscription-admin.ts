import { supabase } from "./supabase";
import { isTestSession } from "./stripe";
import { escapeHtml, sendMessage, type TelegramMessage } from "./telegram";
import {
  hasValidSubscriptionAccess,
  remainingGraceDays,
} from "./subscription-management";

type Person = {
  id: string;
  email: string | null;
  telegram_username: string | null;
  access_management: "manual" | "subscription";
  legacy_member: boolean;
};

type Purchase = {
  person_id: string;
  status: string;
  next_payment_at: string | null;
  last_payment_failed_at: string | null;
  stripe_subscription_id: string | null;
  stripe_checkout_session_id: string | null;
  livemode: boolean;
  created_at: string;
  access_revoked_at: string | null;
};

function adminChatId(): string | null {
  return process.env.TELEGRAM_CLIENT_CHAT_ID?.trim() || null;
}

function displayName(person: Person): string {
  return person.telegram_username
    ? `@${person.telegram_username}`
    : person.email ?? person.id.slice(0, 8);
}

function formatDay(value: string): string {
  return new Date(value).toLocaleDateString("es-ES", {
    dateStyle: "medium",
    timeZone: "UTC",
  });
}

function formatAmount(amount: number | null, currency: string | null): string {
  if (amount === null || !currency) return "36 USD";
  try {
    return new Intl.NumberFormat("es", {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(amount / 100);
  } catch {
    return `${(amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

function formatDate(value: Date): string {
  return `${value.toLocaleString("es-ES", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  })} UTC`;
}

async function sendAdminMessage(text: string): Promise<boolean> {
  const chatId = adminChatId();
  if (!chatId) {
    console.error("Falta TELEGRAM_CLIENT_CHAT_ID; no se pudo enviar el aviso de suscripción");
    return false;
  }

  try {
    await sendMessage(chatId, text);
    return true;
  } catch (error) {
    console.error("No se pudo enviar el aviso de suscripción al cliente", error);
    return false;
  }
}

export async function notifySubscriptionStarted(
  person: Person,
  amount: number | null,
  currency: string | null,
  createdAt: Date,
): Promise<boolean> {
  return sendAdminMessage(
    `✅ <b>Nueva suscripción mensual</b>\nCliente: ${escapeHtml(displayName(person))}\nImporte: ${escapeHtml(formatAmount(amount, currency))}/mes\nFecha: ${escapeHtml(formatDate(createdAt))}`,
  );
}

export async function notifyPaymentFailure(
  person: Person,
  failedAt: Date,
  paymentUrl: string | null,
  automaticRemoval: boolean,
): Promise<boolean> {
  const link = safePaymentUrl(paymentUrl);
  const graceNotice = automaticRemoval
    ? "\nQuedan <b>3 días</b> para recuperar el pago antes de retirarlo de los grupos."
    : "\nEl primer cobro no se completó; la suscripción todavía no activa acceso automático.";
  return sendAdminMessage(
    `⚠️ <b>Falló el cobro mensual</b>\nCliente: ${escapeHtml(displayName(person))}\nFecha: ${escapeHtml(formatDate(failedAt))}${graceNotice}${link ? `\n<a href="${escapeHtml(link)}">Abrir factura y actualizar el pago</a>` : ""}`,
  );
}

export async function notifyPaymentRecovered(person: Person): Promise<boolean> {
  return sendAdminMessage(
    `✅ <b>Pago mensual recuperado</b>\nCliente: ${escapeHtml(displayName(person))}\nEl acceso a los grupos está activo.`,
  );
}

export async function notifyMembershipRemoved(
  person: Person,
  removedAt: Date,
): Promise<boolean> {
  return sendAdminMessage(
    `⛔ <b>Acceso retirado</b>\nCliente: ${escapeHtml(displayName(person))}\nFecha: ${escapeHtml(formatDate(removedAt))}\nSe retiró de los grupos Curso y VIP al vencer el plazo de pago.`,
  );
}

export async function sendRejoinInstructions(telegramUserId: number): Promise<void> {
  const cursoLink = safeInviteLink(process.env.NEXT_PUBLIC_TELEGRAM_CURSO_JOIN_LINK);
  const vipLink = safeInviteLink(process.env.NEXT_PUBLIC_TELEGRAM_VIP_JOIN_LINK);
  if (!cursoLink || !vipLink) {
    console.error("Faltan los enlaces de solicitud de Telegram para recuperar el acceso");
    return;
  }
  try {
    await sendMessage(
      telegramUserId,
      `✅ Tu pago se recuperó y tu suscripción está activa.\nSolicita unirte de nuevo a los grupos:\n<a href="${escapeHtml(cursoLink)}">Grupo Curso</a>\n<a href="${escapeHtml(vipLink)}">Grupo VIP</a>`,
    );
  } catch (error) {
    console.error("No se pudieron enviar los enlaces de reingreso al miembro", error);
  }
}

export async function sendGraceReminder(
  person: Person,
  daysRemaining: number,
  paymentUrl: string | null,
): Promise<boolean> {
  const link = safePaymentUrl(paymentUrl);
  return sendAdminMessage(
    `⏳ <b>Pago mensual pendiente</b>\nCliente: ${escapeHtml(displayName(person))}\nQuedan <b>${daysRemaining} ${daysRemaining === 1 ? "día" : "días"}</b> para completar el pago antes de retirarlo de los grupos.${link ? `\n<a href="${escapeHtml(link)}">Abrir factura y actualizar el pago</a>` : ""}`,
  );
}

function safePaymentUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function safeInviteLink(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "t.me" ? url.toString() : null;
  } catch {
    return null;
  }
}

type SummaryCustomer = {
  person: Person;
  purchases: Purchase[];
};

export async function buildSubscriptionSummary(): Promise<string> {
  const [
    { data: people, error: peopleError },
    { data: purchases, error: purchasesError },
  ] = await Promise.all([
    supabase
      .from("people")
      .select("id, email, telegram_username, access_management, legacy_member")
      .order("created_at", { ascending: true }),
    supabase
      .from("purchases")
      .select("person_id, status, next_payment_at, last_payment_failed_at, stripe_subscription_id, stripe_checkout_session_id, created_at, access_revoked_at, livemode")
      .order("created_at", { ascending: false }),
  ]);
  if (peopleError) throw peopleError;
  if (purchasesError) throw purchasesError;

  const purchasesByPerson = new Map<string, Purchase[]>();
  for (const purchase of (purchases ?? []) as Purchase[]) {
    if (!purchase.livemode || isTestSession(purchase.stripe_checkout_session_id)) continue;
    const rows = purchasesByPerson.get(purchase.person_id) ?? [];
    rows.push(purchase);
    purchasesByPerson.set(purchase.person_id, rows);
  }

  const customers = ((people ?? []) as Person[])
    .map((person): SummaryCustomer => ({
      person,
      purchases: purchasesByPerson.get(person.id) ?? [],
    }))
    .filter((customer) => customer.purchases.length > 0 || customer.person.legacy_member);

  const now = Date.now();
  const legacy = customers.filter(({ person }) => person.legacy_member);
  const firstPaymentPending = customers.filter(({ person, purchases: rows }) =>
    !person.legacy_member
    && person.access_management === "manual"
    && rows.some((row) =>
      row.stripe_subscription_id
      && (row.status === "past_due" || row.status === "unpaid")
    ),
  );
  const managed = customers.filter(({ person }) =>
    !person.legacy_member && person.access_management === "subscription",
  );
  const active = managed.filter(({ purchases: rows }) =>
    rows.some((row) => row.stripe_subscription_id && hasValidSubscriptionAccess(row, now)),
  );
  const overdue = managed.filter(({ purchases: rows }) =>
    rows.some((row) =>
      row.stripe_subscription_id
      && (row.status === "past_due" || row.status === "unpaid" || row.status === "canceled")
      && row.last_payment_failed_at,
    ),
  );
  const revoked = managed.filter(({ purchases: rows }) =>
    rows.some((row) => row.stripe_subscription_id && row.access_revoked_at),
  );

  const lines = [
    "<b>📊 Resumen de membresías</b>",
    `Suscripciones gestionadas: ${managed.length}`,
    `✅ Con acceso vigente (incluye gracia): ${active.length}`,
    `⚠️ Con cobro fallido: ${overdue.length}`,
    `⛔ Acceso retirado: ${revoked.length}`,
    `👤 Históricos bajo gestión manual: ${legacy.length}`,
    `🆕 Pendiente del primer pago: ${firstPaymentPending.length}`,
    "",
    "<b>Suscriptores con acceso vigente</b>",
  ];

  if (!active.length) {
    lines.push("Ninguno.");
  } else {
    for (const customer of active) {
      const current = customer.purchases.find((row) =>
        row.stripe_subscription_id && hasValidSubscriptionAccess(row, now),
      );
      if (!current) continue;
      const detail = current.last_payment_failed_at
        && ["past_due", "unpaid", "canceled"].includes(current.status)
        ? `${remainingGraceDays(current.last_payment_failed_at, now)} día(s) de gracia`
        : current.next_payment_at
          ? `vigente hasta ${formatDay(current.next_payment_at)}`
          : "activa";
      lines.push(`• ${escapeHtml(displayName(customer.person))}: ${detail}`);
    }
  }

  lines.push(
    "",
    "<b>Suscripciones con incidencia</b>",
  );

  if (!overdue.length) {
    lines.push("No hay pagos fallidos.");
  } else {
    for (const customer of overdue) {
      const failedPurchase = customer.purchases.find((row) =>
        row.stripe_subscription_id
        && (row.status === "past_due" || row.status === "unpaid" || row.status === "canceled")
        && row.last_payment_failed_at,
      );
      if (!failedPurchase?.last_payment_failed_at) continue;
      const remaining = remainingGraceDays(failedPurchase.last_payment_failed_at, now);
      lines.push(
        `• ${escapeHtml(displayName(customer.person))}: ${remaining > 0 ? `${remaining} día(s) restantes` : "plazo vencido; pendiente de revisión/expulsión"}`,
      );
    }
  }

  lines.push("", "<b>Clientes históricos (gestión manual)</b>");
  lines.push(
    ...(legacy.length
      ? legacy.map(({ person }) => `• ${escapeHtml(displayName(person))}`)
      : ["Ninguno registrado."]),
  );
  lines.push("", "<b>Pendiente del primer pago</b>");
  lines.push(
    ...(firstPaymentPending.length
      ? firstPaymentPending.map(({ person, purchases: rows }) => {
        const row = rows.find((purchase) =>
          purchase.stripe_subscription_id
          && (purchase.status === "past_due" || purchase.status === "unpaid"),
        );
        const days = row?.last_payment_failed_at
          ? remainingGraceDays(row.last_payment_failed_at, now)
          : null;
        return `• ${escapeHtml(displayName(person))}${days === null ? "" : `: ${days} día(s) de gracia`}`;
      })
      : ["Ninguno."]),
  );
  lines.push("", "<b>Acceso retirado</b>");
  lines.push(
    ...(revoked.length
      ? revoked.map(({ person }) => `• ${escapeHtml(displayName(person))}`)
      : ["Ninguno."]),
  );

  return lines.join("\n");
}

export async function handleSubscriptionAdminCommand(message: TelegramMessage): Promise<boolean> {
  const authorizedChatId = adminChatId();
  if (!authorizedChatId || String(message.chat.id) !== authorizedChatId || !message.text) return false;

  const command = message.text.trim().split(/\s+/, 1)[0].toLowerCase().split("@")[0];
  if (command !== "/resumen") {
    await sendMessage(message.chat.id, "Comando disponible: /resumen");
    return true;
  }

  const summary = await buildSubscriptionSummary();
  for (const chunk of chunkByLine(summary)) {
    await sendMessage(message.chat.id, chunk);
  }
  return true;
}

function chunkByLine(message: string): string[] {
  const limit = 3900;
  if (message.length <= limit) return [message];
  const chunks: string[] = [];
  let current = "";
  for (const line of message.split("\n")) {
    if (current.length + line.length + 1 > limit) {
      chunks.push(current);
      current = "<b>Resumen (continuación)</b>\n";
    }
    current += `${line}\n`;
  }
  if (current) chunks.push(current);
  return chunks;
}
