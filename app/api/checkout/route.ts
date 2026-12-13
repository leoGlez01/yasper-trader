import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { stripe } from "@/lib/stripe";
import { supabase } from "@/lib/supabase";
import { generateLinkToken } from "@/lib/tokens";
import {
  releaseSubscriptionCheckout,
  reserveSubscriptionCheckout,
} from "@/lib/subscription-checkout";
import { isAllowedLegacyCheckoutEmail } from "@/lib/legacy-subscription-checkout";

const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MONTHLY_MEMBERSHIP_FLOW = "monthly_membership_v1";

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL_LENGTH) return null;
  if (/\s/.test(email) || !EMAIL_PATTERN.test(email)) return null;
  return email;
}

// `createdPerson` evita borrar a alguien que ya existía; `token` limita la
// limpieza al enlace de este checkout y conserva cualquier otro enlace pendiente.
async function discardPerson(
  personId: string,
  createdPerson: boolean,
  token?: string,
): Promise<void> {
  if (token) {
    const { error: tokenError } = await supabase.from("link_tokens").delete().eq("token", token);
    if (tokenError) console.error("No se pudo borrar el link_token huérfano", tokenError);
  }
  if (!createdPerson) return;
  const { error: personError } = await supabase.from("people").delete().eq("id", personId);
  if (personError) console.error("No se pudo borrar la persona huérfana", personError);
}

export async function POST(req: Request) {
  const priceId = process.env.STRIPE_PRICE_ID;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  if (!priceId) {
    return NextResponse.json(
      { error: "Falta STRIPE_PRICE_ID en la configuración del servidor" },
      { status: 500 },
    );
  }
  if (!siteUrl) {
    return NextResponse.json(
      { error: "Falta NEXT_PUBLIC_SITE_URL en la configuración del servidor" },
      { status: 500 },
    );
  }

  // El correo se pide ANTES de redirigir a Stripe. Si solo se recogiera tras
  // `checkout.session.completed`, los intentos abandonados quedarían sin un
  // correo fiable para reconciliar cuando el cliente sí completa el pago.
  const email = normalizeEmail((await req.json().catch(() => null))?.email);
  if (!email) {
    return NextResponse.json(
      { error: "Necesitamos un correo válido para enviarte el acceso a Telegram" },
      { status: 400 },
    );
  }

  let price;
  try {
    price = await stripe.prices.retrieve(priceId);
  } catch (error) {
    console.error("No se pudo obtener el precio de Stripe", error);
    return NextResponse.json({ error: "El precio de Stripe no es válido" }, { status: 500 });
  }

  if (
    price.type !== "recurring"
    || price.recurring?.interval !== "month"
    || price.recurring.interval_count !== 1
    || price.unit_amount !== 3600
    || price.currency !== "usd"
  ) {
    return NextResponse.json(
      { error: "El precio configurado debe ser una suscripción mensual de 36 USD" },
      { status: 500 },
    );
  }

  // Reutilizar la persona permite que los clientes históricos conserven su
  // vínculo de Telegram al iniciar una suscripción nueva.
  const { data: existing, error: existingError } = await supabase
    .from("people")
    .select("id, legacy_member")
    .ilike("email", email.replace(/[\\%_]/g, "\\$&"))
    .order("created_at", { ascending: true })
    .limit(50);
  if (existingError) {
    console.error("No se pudo buscar la persona por correo", existingError);
    return NextResponse.json({ error: "No se pudo iniciar la compra" }, { status: 500 });
  }
  const matchingPeople = existing ?? [];
  const hasLegacyMember = matchingPeople.some((person) => person.legacy_member);
  const convertLegacyMember = hasLegacyMember
    && isAllowedLegacyCheckoutEmail(email, process.env.MONTHLY_LEGACY_CHECKOUT_EMAIL);
  if (hasLegacyMember && !convertLegacyMember) {
    return NextResponse.json(
      { error: "Este correo pertenece a un miembro histórico cuyo acceso se gestiona manualmente. Contacta con el administrador." },
      { status: 409 },
    );
  }

  let personId: string;
  let createdPerson = false;
  if (matchingPeople.length) {
    const legacyPerson = convertLegacyMember
      ? matchingPeople.find((person) => person.legacy_member)
      : undefined;
    personId = (legacyPerson ?? matchingPeople[0]).id;
  } else {
    const { data: person, error: personError } = await supabase
      .from("people")
      .insert({ email })
      .select("id")
      .single();
    if (personError || !person) {
      console.error("No se pudo crear el registro de persona", personError);
      return NextResponse.json({ error: "No se pudo iniciar la compra" }, { status: 500 });
    }
    personId = person.id;
    createdPerson = true;
  }

  const personIds = [...new Set([...matchingPeople.map((person) => person.id), personId])];
  const { data: currentSubscriptions, error: subscriptionsError } = await supabase
    .from("purchases")
    .select("status, next_payment_at")
    .in("person_id", personIds)
    .not("stripe_subscription_id", "is", null)
    .in("status", ["paid", "past_due", "canceled"]);
  if (subscriptionsError) {
    console.error("No se pudieron comprobar las suscripciones existentes", subscriptionsError);
    if (createdPerson) await discardPerson(personId, true);
    return NextResponse.json({ error: "No se pudo iniciar la suscripción" }, { status: 500 });
  }
  const hasCurrentSubscription = (currentSubscriptions ?? []).some((purchase) =>
    purchase.status === "past_due"
    || !purchase.next_payment_at
    || Date.parse(purchase.next_payment_at) > Date.now(),
  );
  if (hasCurrentSubscription) {
    if (createdPerson) await discardPerson(personId, true);
    return NextResponse.json(
      { error: "Este correo ya tiene una suscripción activa o con un pago pendiente." },
      { status: 409 },
    );
  }

  const lockId = randomUUID();
  const checkoutExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
  let reserved: boolean;
  try {
    reserved = await reserveSubscriptionCheckout(
      email,
      personId,
      lockId,
      checkoutExpiresAt.toISOString(),
    );
  } catch (error) {
    console.error("No se pudo reservar el checkout mensual", error);
    if (createdPerson) await discardPerson(personId, true);
    return NextResponse.json({ error: "No se pudo iniciar la suscripción" }, { status: 500 });
  }
  if (!reserved) {
    if (createdPerson) await discardPerson(personId, true);
    return NextResponse.json(
      { error: "Ya hay un checkout abierto para este correo. Espera a que termine o inténtalo en una hora." },
      { status: 409 },
    );
  }

  // Desde aquí la persona ya está en la base: cualquier fallo posterior tiene que
  // deshacer el token, o cada intento fallido deja una persona fantasma inflando
  // /pendientes para siempre.
  const token = generateLinkToken();
  const { error: tokenError } = await supabase
    .from("link_tokens")
    .insert({ token, person_id: personId });
  if (tokenError) {
    console.error("No se pudo generar el link_token", tokenError);
    await releaseSubscriptionCheckout(lockId);
    await discardPerson(personId, createdPerson, token);
    return NextResponse.json({ error: "No se pudo iniciar la compra" }, { status: 500 });
  }

  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "subscription",
      managed_payments: { enabled: false },
      line_items: [{ price: priceId, quantity: 1 }],
      client_reference_id: personId,
      customer_email: email,
      expires_at: Math.floor(checkoutExpiresAt.getTime() / 1000),
      metadata: {
        membership_flow: MONTHLY_MEMBERSHIP_FLOW,
        person_id: personId,
        checkout_lock_id: lockId,
        ...(convertLegacyMember ? { convert_legacy_member: "true" } : {}),
      },
      subscription_data: {
        metadata: {
          membership_flow: MONTHLY_MEMBERSHIP_FLOW,
          person_id: personId,
          checkout_lock_id: lockId,
          ...(convertLegacyMember ? { convert_legacy_member: "true" } : {}),
        },
      },
      success_url: `${siteUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${siteUrl}/checkout/cancel`,
    }, { idempotencyKey: lockId });
  } catch (error) {
    console.error("Stripe rechazó la creación de la sesión de checkout", error);
    // Stripe podría haber creado la sesión aunque la respuesta se perdiera.
    // Conserva la reserva hasta su vencimiento para no abrir otro checkout
    // concurrente durante ese estado ambiguo.
    return NextResponse.json({ error: "No se pudo crear el checkout. Inténtalo más tarde." }, { status: 500 });
  }

  if (!session.url) {
    await stripe.checkout.sessions.expire(session.id);
    await releaseSubscriptionCheckout(lockId);
    await discardPerson(personId, createdPerson, token);
    return NextResponse.json({ error: "No se pudo crear la sesión de pago" }, { status: 500 });
  }

  return NextResponse.json({ url: session.url });
}
