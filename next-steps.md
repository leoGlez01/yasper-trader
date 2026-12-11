# Siguientes pasos: suscripción mensual con Telegram

## Decisiones acordadas

- Solo se ofrecerá la suscripción recurrente de Stripe de 36 USD al mes.
- Se mantiene el bot actual y los grupos existentes Curso y VIP.
- El bot deja de gestionar clases individuales.
- Los clientes históricos de pago puntual permanecen en ambos grupos y se gestionan manualmente.
  La base de datos los identifica con `legacy_member = true`.
- Las suscripciones nuevas se controlan automáticamente; un fallo de cobro da 72 horas para pagar.
- Vercel no ejecuta cron jobs. Un planificador HTTP externo gratuito llama cada hora a la ruta de
  mantenimiento autenticada.

## Para desplegar

1. Antes de migrar, revisa los miembros actuales de Curso y VIP: cada cliente histórico debe tener
   una fila en `people` y estar asociado a un `telegram_user_id` o a su compra puntual pagada. La API
   de Telegram no permite listar todos los miembros automáticamente. Luego aplica
   `supabase/migrations/0005_subscription_management.sql`; marca las personas identificadas como
   históricas/manuales. Corrige cualquier excepción en `people` antes de abrir el checkout con
   `UPDATE people SET legacy_member = true, access_management = 'manual' WHERE id = '<UUID>';`.
   No borres las tablas de la migración `0004`; quedan sin uso para conservar el historial.
2. En Vercel, configura `STRIPE_PRICE_ID` con el Price ID recurrente de Stripe de 36 USD/mes.
   Conserva las variables existentes para Stripe, Supabase y el bot actual. No hace falta configurar
   otro bot ni variables `COMMUNITY_TELEGRAM_*`.
3. En el webhook existente de Stripe, usa `https://tu-dominio/api/webhooks/stripe` y habilita:
   - `checkout.session.completed`
   - `checkout.session.async_payment_succeeded`
   - `checkout.session.expired`
   - `invoice.paid`
   - `invoice.payment_failed`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `customer.subscription.paused`
   - `customer.subscription.resumed`
4. Verifica que el webhook actual de Telegram apunta a
   `https://tu-dominio/api/webhooks/telegram` y que `TELEGRAM_CLIENT_CHAT_ID` es el chat privado
   donde el cliente ya inició conversación con ese bot.
5. El bot debe tener permisos de aprobar solicitudes e invitar usuarios, además de expulsar
   miembros en los dos grupos. Conserva los enlaces de solicitud actuales.
6. Genera un valor aleatorio fuerte para `CRON_SECRET` (por ejemplo, con
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), guárdalo en Vercel
   y crea una tarea externa que haga `POST` cada hora a
   `https://tu-dominio/api/cron/subscription-maintenance` con la cabecera
   `Authorization: Bearer <CRON_SECRET>`. No añadas el secreto a la URL; el proveedor guardará el
   valor, así que limita el acceso a esa tarea. Activa notificaciones de fallos en el servicio
   externo. Por ejemplo, [cron-job.org](https://cron-job.org/en/) permite tareas gratuitas frecuentes
   y cabeceras HTTP personalizadas.
7. Despliega y prueba el endpoint de mantenimiento con una petición autenticada; debe devolver
   HTTP 200 y un JSON con `ok: true`. Después prueba `/resumen`, un pago fallido, los recordatorios
   y la recuperación antes de anunciar la membresía.

## Variables de entorno finales

Configura estas variables en Vercel y, para desarrollo local, en `.env.local`:

- Stripe: `STRIPE_PRICE_ID`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.
- Supabase: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
- Sitio: `NEXT_PUBLIC_SITE_URL`.
- Telegram: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_CURSO_CHAT_ID`,
  `TELEGRAM_VIP_CHAT_ID`, `TELEGRAM_CLIENT_CHAT_ID`, `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`,
  `NEXT_PUBLIC_TELEGRAM_CURSO_JOIN_LINK`, `NEXT_PUBLIC_TELEGRAM_VIP_JOIN_LINK`.
- Mantenimiento horario: `CRON_SECRET`.
- Opcional: `NEXT_PUBLIC_HERO_VIDEO_URL`.

`STRIPE_PRICE_ID` debe ser el Price recurrente mensual de 36 USD, no el ID del producto ni un precio
de pago único. No configures variables `COMMUNITY_*`; esos flujos ya no forman parte del checkout
vigente. `TELEGRAM_CLIENT_CHAT_ID` es el chat privado del cliente para `/resumen` y avisos, no se
necesita una variable `COMMUNITY_TELEGRAM_ADMIN_CHAT_ID`.

## Comportamiento del bot

- Aviso privado al cliente al registrarse una suscripción con pago confirmado: persona, 36 USD/mes
  y fecha.
- Aviso inmediato de fallo con el enlace de Stripe para pagar; recordatorios diarios con los días
  que quedan de la gracia.
- Aviso de recuperación cuando Stripe confirma el pago. No avisa por cada renovación normal.
- Tras vencer las 72 horas, expulsa al miembro de Curso y VIP y avisa al cliente.
- `/resumen` muestra suscriptores, incidencias y los clientes históricos gestionados manualmente.

El planificador debe ser externo porque Vercel Hobby no admite cron jobs de aplicación. Si el
servicio externo no ejecuta una tarea, la expulsión se retrasa hasta la siguiente ejecución.
