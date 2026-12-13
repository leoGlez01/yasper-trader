import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { isTestSession, stripe } from "@/lib/stripe";
import { supabase } from "@/lib/supabase";
import { tryApproveIfEligible } from "@/lib/access";
import { releaseSubscriptionCheckout } from "@/lib/subscription-checkout";
import { shouldConvertLegacyMemberToSubscription } from "@/lib/legacy-subscription-checkout";
import {
  notifyPaymentFailure,
  notifyPaymentRecovered,
  sendRejoinInstructions,
  notifySubscriptionStarted,
} from "@/lib/subscription-admin";

const DUPLICATE_KEY = "23505";
const MONTHLY_MEMBERSHIP_FLOW = "monthly_membership_v1";

type Person = {
  id: string;
  email: string | null;
  telegram_username: string | null;
  telegram_user_id: number | null;
  access_management: "manual" | "subscription";
  legacy_member: boolean;
};

type StoredPurchase = {
  id: string;
  person_id: string;
  last_payment_failed_at: string | null;
  last_grace_notice_at: string | null;
  stripe_checkout_session_id: string | null;
  paid_at: string | null;
  access_revoked_at: string | null;
};

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get("stripe-signature");

  let event: Stripe.Event;
  try {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) throw new Error("Falta STRIPE_WEBHOOK_SECRET");
    event = stripe.webhooks.constructEvent(rawBody, signature ?? "", secret);
  } catch (error) {
    console.error("Firma de webhook de Stripe inválida", error);
    return NextResponse.json({ error: "firma inválida" }, { status: 400 });
  }

  const { error: dedupeError } = await supabase
    .from("stripe_webhook_events")
    .insert({ id: event.id, type: event.type });
  if (dedupeError) {
    if (dedupeError.code === DUPLICATE_KEY) return NextResponse.json({ ok: true });
    console.error("No se pudo registrar el evento de Stripe", dedupeError);
    return NextResponse.json({ error: "error interno" }, { status: 500 });
  }

  try {
    if (event.type === "checkout.session.completed") {
      await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session);
    } else if (event.type === "checkout.session.async_payment_succeeded") {
      await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session);
    } else if (event.type === "checkout.session.expired") {
      await handleCheckoutExpired(event.data.object as Stripe.Checkout.Session);
    } else if (event.type === "invoice.paid") {
      await handleInvoicePaid(event.data.object as Stripe.Invoice);
    } else if (event.type === "invoice.payment_failed") {
      await handleInvoicePaymentFailed(event.data.object as Stripe.Invoice);
    } else if (
      event.type === "customer.subscription.updated"
      || event.type === "customer.subscription.paused"
      || event.type === "customer.subscription.resumed"
    ) {
      await handleSubscriptionUpdated(event.data.object as Stripe.Subscription);
    } else if (event.type === "customer.subscription.deleted") {
      await handleSubscriptionDeleted(event.data.object as Stripe.Subscription);
    }
  } catch (error) {
    console.error(`Error procesando evento de Stripe ${event.type}`, error);
    const { error: releaseError } = await supabase
      .from("stripe_webhook_events")
      .delete()
      .eq("id", event.id);
    if (releaseError) console.error("No se pudo liberar el evento de Stripe para reintento", releaseError);
    return NextResponse.json({ error: "error interno" }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session): Promise<void> {
  if (session.metadata?.membership_flow !== MONTHLY_MEMBERSHIP_FLOW) return;
  if (session.mode !== "subscription") throw new Error("Checkout mensual con modo no recurrente");

  const subscriptionId = typeof session.subscription === "string"
    ? session.subscription
    : session.subscription?.id;
  if (!subscriptionId) throw new Error(`Checkout ${session.id} no tiene suscripción`);

  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  if (subscription.metadata.membership_flow !== MONTHLY_MEMBERSHIP_FLOW) {
    throw new Error(`La suscripción ${subscriptionId} no tiene metadata de membresía mensual`);
  }

  const personId = session.client_reference_id ?? session.metadata.person_id;
  if (!personId) throw new Error(`Checkout ${session.id} no tiene persona vinculada`);
  const existing = await storedPurchase(subscriptionId);
  const paymentConfirmed = session.payment_status === "paid" || Boolean(existing?.paid_at);
  const { data: currentPerson, error: currentPersonError } = await supabase
    .from("people")
    .select("legacy_member")
    .eq("id", personId)
    .single();
  if (currentPersonError || !currentPerson) {
    throw currentPersonError ?? new Error(`No existe la persona ${personId}`);
  }
  const customerId = typeof session.customer === "string"
    ? session.customer
    : session.customer?.id;
  const shouldManageSubscription = session.livemode
    && paymentConfirmed
    && !isTestSession(session.id);
  const { data: person, error: personError } = await supabase
    .from("people")
    .update({
      ...(shouldManageSubscription
        ? {
            access_management: "subscription",
            ...(shouldConvertLegacyMemberToSubscription(
              currentPerson.legacy_member,
              session.metadata?.convert_legacy_member === "true",
              session.livemode,
              paymentConfirmed,
              isTestSession(session.id),
            )
              ? { legacy_member: false }
              : {}),
          }
        : {}),
      ...(session.customer_details?.email ? { email: session.customer_details.email } : {}),
      ...(customerId ? { stripe_customer_id: customerId } : {}),
    })
    .eq("id", personId)
    .select("id, email, telegram_username, telegram_user_id, access_management, legacy_member")
    .single();
  if (personError || !person) throw personError ?? new Error(`No existe la persona ${personId}`);

  await saveSubscriptionPurchase(personId, subscription, {
    status: paymentConfirmed ? purchaseStatus(subscription) : "past_due",
    stripe_checkout_session_id: session.id,
    stripe_payment_intent_id:
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id ?? null,
    amount_total: session.amount_total,
    currency: session.currency,
    paid_at: paymentConfirmed ? new Date().toISOString() : null,
    ...(paymentConfirmed
      ? { last_payment_failed_at: null, last_grace_notice_at: null, payment_update_url: null }
      : {}),
  });
  const checkoutLockId = session.metadata?.checkout_lock_id;
  if (checkoutLockId) await releaseSubscriptionCheckout(checkoutLockId);

  if (session.livemode && paymentConfirmed && !person.legacy_member && !isTestSession(session.id)) {
    const notified = await notifySubscriptionStarted(
      person as Person,
      session.amount_total,
      session.currency,
      new Date(session.created * 1000),
    );
    if (!notified) throw new Error("No se pudo avisar al cliente sobre la nueva suscripción");
  }

  if (paymentConfirmed && person.telegram_user_id) {
    await tryApproveIfEligible(person.telegram_user_id);
  }
}

async function handleCheckoutExpired(session: Stripe.Checkout.Session): Promise<void> {
  if (session.metadata?.membership_flow !== MONTHLY_MEMBERSHIP_FLOW) return;
  const personId = session.client_reference_id ?? session.metadata.person_id;
  const lockId = session.metadata.checkout_lock_id;
  if (personId && lockId) await releaseSubscriptionCheckout(lockId);
}

function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const subscription = invoice.parent?.subscription_details?.subscription;
  return typeof subscription === "string" ? subscription : subscription?.id ?? null;
}

function subscriptionPeriodEnd(subscription: Stripe.Subscription): string | null {
  const end = subscription.items.data[0]?.current_period_end;
  return end ? new Date(end * 1000).toISOString() : null;
}

function purchaseStatus(subscription: Stripe.Subscription): string {
  if (subscription.status === "active" || subscription.status === "trialing") return "paid";
  if (subscription.status === "canceled") return "canceled";
  return "past_due";
}

async function resolvePersonId(subscription: Stripe.Subscription): Promise<string> {
  const metadataPersonId = subscription.metadata.person_id;
  if (metadataPersonId) return metadataPersonId;

  const { data: purchase, error } = await supabase
    .from("purchases")
    .select("person_id")
    .eq("stripe_subscription_id", subscription.id)
    .maybeSingle();
  if (error) throw error;
  if (!purchase) throw new Error(`No se pudo asociar la suscripción ${subscription.id} a una persona`);
  return purchase.person_id;
}

async function ensureManagedPerson(personId: string): Promise<Person> {
  const { data: existing, error: lookupError } = await supabase
    .from("people")
    .select("id, email, telegram_username, telegram_user_id, access_management, legacy_member")
    .eq("id", personId)
    .single();
  if (lookupError || !existing) {
    throw lookupError ?? new Error(`No existe la persona ${personId}`);
  }
  if (existing.legacy_member) return existing as Person;

  const { data: person, error } = await supabase
    .from("people")
    .update({ access_management: "subscription" })
    .eq("id", personId)
    .select("id, email, telegram_username, telegram_user_id, access_management, legacy_member")
    .single();
  if (error || !person) throw error ?? new Error(`No existe la persona ${personId}`);
  return person as Person;
}

async function storedPurchase(subscriptionId: string): Promise<StoredPurchase | null> {
  const { data, error } = await supabase
    .from("purchases")
    .select("id, person_id, last_payment_failed_at, last_grace_notice_at, stripe_checkout_session_id, paid_at, access_revoked_at")
    .eq("stripe_subscription_id", subscriptionId)
    .maybeSingle();
  if (error) throw error;
  return data as StoredPurchase | null;
}

async function saveSubscriptionPurchase(
  personId: string,
  subscription: Stripe.Subscription,
  extra: Record<string, unknown> = {},
): Promise<StoredPurchase> {
  const values = {
    person_id: personId,
    stripe_subscription_id: subscription.id,
    status: purchaseStatus(subscription),
    subscription_status: subscription.status,
    next_payment_at: subscriptionPeriodEnd(subscription),
    livemode: subscription.livemode,
    ...extra,
  };
  const existing = await storedPurchase(subscription.id);
  const result = existing
    ? await supabase.from("purchases").update(values).eq("id", existing.id)
      .select("id, person_id, last_payment_failed_at, last_grace_notice_at, stripe_checkout_session_id, paid_at, access_revoked_at").single()
    : await supabase.from("purchases").insert(values)
      .select("id, person_id, last_payment_failed_at, last_grace_notice_at, stripe_checkout_session_id, paid_at, access_revoked_at").single();
  if (result.error || !result.data) {
    throw result.error ?? new Error(`No se pudo guardar la suscripción ${subscription.id}`);
  }
  return result.data as StoredPurchase;
}

async function loadManagedSubscription(
  subscriptionId: string,
): Promise<{ subscription: Stripe.Subscription; personId: string } | null> {
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  if (subscription.metadata.membership_flow !== MONTHLY_MEMBERSHIP_FLOW) return null;
  return { subscription, personId: await resolvePersonId(subscription) };
}

async function handleInvoicePaid(invoice: Stripe.Invoice): Promise<void> {
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) return;
  const managed = await loadManagedSubscription(subscriptionId);
  if (!managed) return;

  const { subscription, personId } = managed;
  const checkoutLockId = subscription.metadata.checkout_lock_id;
  if (checkoutLockId) await releaseSubscriptionCheckout(checkoutLockId);
  const existing = await storedPurchase(subscriptionId);
  if (invoice.livemode) await ensureManagedPerson(personId);
  const { data: currentPerson, error: currentPersonError } = await supabase
    .from("people")
    .select("id, email, telegram_username, telegram_user_id, access_management, legacy_member")
    .eq("id", personId)
    .single();
  if (currentPersonError || !currentPerson) {
    throw currentPersonError ?? new Error(`No existe la persona ${personId}`);
  }
  if (existing?.last_payment_failed_at && invoice.livemode && !currentPerson.legacy_member) {
    const { data: person, error } = await supabase
      .from("people")
      .select("id, email, telegram_username, telegram_user_id, access_management, legacy_member")
      .eq("id", personId)
      .single();
    if (error || !person) throw error ?? new Error(`No existe la persona ${personId}`);
    const notified = await notifyPaymentRecovered(person as Person);
    if (!notified) throw new Error("No se pudo avisar que se recuperó el pago");
  }

  await saveSubscriptionPurchase(personId, subscription, {
    status: subscription.status === "canceled" ? "canceled" : "paid",
    amount_total: invoice.amount_paid,
    currency: invoice.currency,
    paid_at: new Date().toISOString(),
    last_payment_failed_at: null,
    last_grace_notice_at: null,
    access_revoked_at: null,
    payment_update_url: null,
  });

  const { data: person, error } = await supabase
    .from("people")
    .select("telegram_user_id, legacy_member")
    .eq("id", personId)
    .maybeSingle();
  if (error) throw error;
  if (person?.telegram_user_id && !person.legacy_member) {
    await tryApproveIfEligible(person.telegram_user_id);
    if (existing?.access_revoked_at) {
      await sendRejoinInstructions(person.telegram_user_id);
    }
  }
}

async function handleInvoicePaymentFailed(invoice: Stripe.Invoice): Promise<void> {
  const subscriptionId = invoiceSubscriptionId(invoice);
  if (!subscriptionId) return;
  const managed = await loadManagedSubscription(subscriptionId);
  if (!managed) return;

  const { subscription, personId } = managed;
  const existing = await storedPurchase(subscriptionId);
  const now = new Date();
  const failedAt = existing?.last_payment_failed_at ?? now.toISOString();
  const { data: currentPerson, error: personError } = await supabase
    .from("people")
    .select("id, email, telegram_username, telegram_user_id, access_management, legacy_member")
    .eq("id", personId)
    .single();
  if (personError || !currentPerson) throw personError ?? new Error(`No existe la persona ${personId}`);
  const automaticRemoval = invoice.livemode
    && !currentPerson.legacy_member
    && (currentPerson.access_management === "subscription" || Boolean(existing?.paid_at));
  const shouldNotify = invoice.livemode && !currentPerson.legacy_member;
  const person = automaticRemoval
    ? await ensureManagedPerson(personId)
    : currentPerson as Person;
  const purchase = await saveSubscriptionPurchase(personId, subscription, {
    status: "past_due",
    subscription_status: subscription.status,
    last_payment_failed_at: failedAt,
    payment_update_url: invoice.hosted_invoice_url ?? null,
    amount_total: invoice.amount_due,
    currency: invoice.currency,
  });

  if (!existing?.last_grace_notice_at && shouldNotify) {
    const notified = await notifyPaymentFailure(
      person,
      new Date(failedAt),
      invoice.hosted_invoice_url ?? null,
      automaticRemoval,
    );
    if (!notified) throw new Error("No se pudo avisar sobre el fallo del cobro");
    const { error } = await supabase
      .from("purchases")
      .update({ last_grace_notice_at: now.toISOString() })
      .eq("id", purchase.id);
    if (error) throw error;
  }
}

async function handleSubscriptionUpdated(subscription: Stripe.Subscription): Promise<void> {
  if (subscription.metadata.membership_flow !== MONTHLY_MEMBERSHIP_FLOW) return;
  const personId = await resolvePersonId(subscription);
  const existing = await storedPurchase(subscription.id);
  await saveSubscriptionPurchase(personId, subscription, {
    ...(existing?.last_payment_failed_at
      ? { last_payment_failed_at: existing.last_payment_failed_at }
      : {}),
  });
}

async function handleSubscriptionDeleted(subscription: Stripe.Subscription): Promise<void> {
  if (subscription.metadata.membership_flow !== MONTHLY_MEMBERSHIP_FLOW) return;
  const personId = await resolvePersonId(subscription);
  await saveSubscriptionPurchase(personId, subscription, {
    status: "canceled",
    subscription_status: subscription.status,
  });
}
