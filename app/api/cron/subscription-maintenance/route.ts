import { NextRequest, NextResponse } from "next/server";
import { maintainMonthlySubscriptions } from "@/lib/subscription-maintenance";

function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && request.headers.get("authorization") === `Bearer ${secret}`;
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const result = await maintainMonthlySubscriptions();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error("No se pudo completar el mantenimiento diario de suscripciones", error);
    return NextResponse.json({ error: "subscription maintenance failed" }, { status: 500 });
  }
}
