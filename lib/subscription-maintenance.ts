import { supabase } from "./supabase";
import { isTestSession } from "./stripe";
import {
  banChatMember,
  unbanChatMember,
} from "./telegram";
import {
  isGracePeriodExpired,
  hasValidSubscriptionAccess,
  remainingGraceDays,
} from "./subscription-management";
import {
  notifyMembershipRemoved,
  sendGraceReminder,
} from "./subscription-admin";

type Person = {
  id: string;
  email: string | null;
  telegram_username: string | null;
  telegram_user_id: number | null;
  access_management: "subscription";
  legacy_member: false;
};

type Purchase = {
  id: string;
  person_id: string;
  status: string;
  next_payment_at: string | null;
  last_payment_failed_at: string | null;
  last_grace_notice_at: string | null;
  access_revoked_at: string | null;
  payment_update_url: string | null;
  stripe_subscription_id: string | null;
  stripe_checkout_session_id: string | null;
  livemode: boolean;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function groupChatIds(): string[] {
  const values = [
    process.env.TELEGRAM_CURSO_CHAT_ID,
    process.env.TELEGRAM_VIP_CHAT_ID,
  ];
  if (values.some((value) => !value?.trim())) {
    throw new Error("Faltan TELEGRAM_CURSO_CHAT_ID o TELEGRAM_VIP_CHAT_ID");
  }
  const ids = [...new Set(values.map((value) => value!.trim()))];
  if (ids.length !== 2) throw new Error("Los grupos Curso y VIP deben tener chat IDs distintos");
  return ids;
}

function displayName(person: Person): string {
  return person.telegram_username
    ? `@${person.telegram_username}`
    : person.email ?? person.id.slice(0, 8);
}

export async function maintainMonthlySubscriptions(): Promise<{
  remindersSent: number;
  membersRemoved: number;
}> {
  const chatIds = groupChatIds();
  const [
    { data: people, error: peopleError },
    { data: purchases, error: purchasesError },
  ] = await Promise.all([
    supabase
      .from("people")
      .select("id, email, telegram_username, telegram_user_id, access_management, legacy_member")
      .eq("access_management", "subscription")
      .eq("legacy_member", false),
    supabase
      .from("purchases")
      .select("id, person_id, status, next_payment_at, last_payment_failed_at, last_grace_notice_at, access_revoked_at, payment_update_url, stripe_subscription_id, stripe_checkout_session_id, livemode")
      .not("stripe_subscription_id", "is", null),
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

  const now = Date.now();
  let remindersSent = 0;
  let membersRemoved = 0;
  const failures: string[] = [];

  for (const person of (people ?? []) as Person[]) {
    const rows = purchasesByPerson.get(person.id) ?? [];
    if (!rows.length) continue;

    if (rows.some((row) => hasValidSubscriptionAccess(row, now))) {
      for (const row of rows) {
        if (
          !row.last_payment_failed_at
          || !["past_due", "unpaid", "canceled"].includes(row.status)
          || isGracePeriodExpired(row.last_payment_failed_at, now)
          || (row.last_grace_notice_at
            && now - Date.parse(row.last_grace_notice_at) < DAY_MS)
        ) {
          continue;
        }
        const daysRemaining = remainingGraceDays(row.last_payment_failed_at, now);
        const sent = await sendGraceReminder(person, daysRemaining, row.payment_update_url);
        if (!sent) {
          failures.push(`${displayName(person)}: no se pudo enviar el recordatorio diario`);
          continue;
        }
        const { error } = await supabase
          .from("purchases")
          .update({ last_grace_notice_at: new Date(now).toISOString() })
          .eq("id", row.id);
        if (error) {
          failures.push(`${person.id}: no se guardó la fecha del recordatorio (${error.message})`);
        } else {
          remindersSent += 1;
        }
      }
      continue;
    }

    const expiredFailure = rows.find((row) =>
      ["past_due", "unpaid", "canceled"].includes(row.status)
      && row.last_payment_failed_at
      && isGracePeriodExpired(row.last_payment_failed_at, now),
    );
    const expiredSubscription = rows.find((row) =>
      row.status === "canceled"
      && row.next_payment_at
      && Date.parse(row.next_payment_at) <= now,
    );
    const overdue = expiredFailure ?? expiredSubscription;
    if (!overdue || overdue.access_revoked_at) continue;

    if (!person.telegram_user_id) {
      failures.push(`${displayName(person)}: no tiene Telegram vinculado`);
      continue;
    }

    try {
      for (const chatId of chatIds) {
        await banChatMember(chatId, person.telegram_user_id);
        await unbanChatMember(chatId, person.telegram_user_id);
      }
      const removedAt = new Date(now).toISOString();
      const { error } = await supabase
        .from("purchases")
        .update({ access_revoked_at: removedAt })
        .eq("person_id", person.id)
        .not("stripe_subscription_id", "is", null);
      if (error) throw error;
      const notified = await notifyMembershipRemoved(person, new Date(now));
      if (!notified) failures.push(`${displayName(person)}: se retiró el acceso, pero no se pudo enviar el aviso`);
      membersRemoved += 1;
    } catch (error) {
      failures.push(`${displayName(person)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (failures.length) {
    throw new Error(
      `Mantenimiento de suscripciones con ${failures.length} incidencia(s): ${failures.join("; ")}`,
    );
  }
  return { remindersSent, membersRemoved };
}
