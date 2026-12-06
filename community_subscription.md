# Flujo anterior de comunidad (retirado)

La membresía ya no usa un bot, grupo, checkout ni webhook independientes. El flujo vigente usa
el checkout principal, el bot existente y los grupos Curso y VIP.

No configures `COMMUNITY_TELEGRAM_*`, `STRIPE_COMMUNITY_WEBHOOK_SECRET` ni el script
`setup:community-telegram`; ese flujo fue eliminado. La migración `0004_community_subscriptions.sql`
y sus tablas se conservan en Supabase por historial y no son utilizadas por el flujo vigente.

Consulta la guía actual en [telegram_bot.md](./telegram_bot.md).
