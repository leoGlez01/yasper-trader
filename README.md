# Yasper Trader

Sitio de membresía mensual de Yasper Trader. La suscripción de 36 USD/mes da acceso a los grupos
privados existentes Curso y VIP mediante el bot actual de Telegram.

## Puesta en marcha

### Supabase

1. Crea un proyecto de Supabase y ejecuta `supabase/migrations/0001_init.sql` y
   `supabase/migrations/0002_monthly_subscriptions.sql`.
2. Ejecuta `supabase/migrations/0005_subscription_management.sql` antes de abrir el checkout. Las
   personas con compras puntuales pagadas o Telegram vinculado quedan marcadas como
   históricas/manuales; los registros nuevos quedan bajo control automatizado al completar una
   suscripción.
3. Configura `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` en `.env.local` y Vercel.

Las migraciones `0003` y `0004` son históricas; el seguimiento de clases y las tablas del antiguo
flujo separado de comunidad no se usan en la membresía actual.

### Stripe

1. En la cuenta de Stripe correcta, usa el Price mensual recurrente de 36 USD y copia su ID en
   `STRIPE_PRICE_ID`.
2. Configura `STRIPE_SECRET_KEY` y `STRIPE_WEBHOOK_SECRET`.
3. Opcionalmente, configura `MONTHLY_LEGACY_CHECKOUT_EMAIL` con un único correo histórico
   autorizado. Solo ese correo podrá iniciar el checkout y pasará a gestión mensual después de
   completar un pago real; los demás miembros históricos seguirán bloqueados. Desde entonces, su
   acceso dependerá de la suscripción: tras un impago, el bot lo retira al vencer la gracia de 72
   horas, cuando se ejecute el mantenimiento programado.
4. El webhook de producción apunta a `https://tu-dominio/api/webhooks/stripe` y escucha
   `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`,
   `customer.subscription.updated`, `customer.subscription.deleted`,
   `customer.subscription.paused` y `customer.subscription.resumed`.

### Telegram, Vercel y mantenimiento programado

Se reutilizan el bot, los grupos y los enlaces existentes. Configura `TELEGRAM_BOT_TOKEN`,
`NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`, `TELEGRAM_CURSO_CHAT_ID`, `TELEGRAM_VIP_CHAT_ID`,
`NEXT_PUBLIC_TELEGRAM_CURSO_JOIN_LINK`, `NEXT_PUBLIC_TELEGRAM_VIP_JOIN_LINK`, `TELEGRAM_WEBHOOK_SECRET` y
`TELEGRAM_CLIENT_CHAT_ID`. El bot debe poder aprobar solicitudes y expulsar miembros en ambos
grupos; el cliente debe haber iniciado el chat con el bot.

Telegram debe apuntar a `https://tu-dominio/api/webhooks/telegram`. Configura también
`NEXT_PUBLIC_SITE_URL` y `CRON_SECRET`. No hay Vercel Cron en el plan Hobby: un servicio externo
gratuito llama cada hora a `https://tu-dominio/api/cron/subscription-maintenance` mediante POST y
la cabecera `Authorization: Bearer <CRON_SECRET>`. La ruta de mantenimiento exige este secreto.

La guía operativa está en [telegram_bot.md](telegram_bot.md) y el checklist de despliegue en
[next-steps.md](next-steps.md).

Usa [.env.example](.env.example) como lista de nombres de variables. No copies sus valores de
ejemplo a producción; configura claves reales en el entorno de Vercel.

## Desarrollo

```bash
npm install
npm run dev
npm run test:subscriptions
```
