# Suscripción mensual y bot de Telegram

La membresía usa el bot actual y los grupos privados existentes Curso y VIP. No se crea otro bot
ni otro grupo. La suscripción de Stripe cuesta 36 USD al mes y da acceso a ambos grupos.

## Configuración

1. Antes de migrar, revisa quiénes son los miembros actuales de Curso y VIP. Asegúrate de que cada
   cliente histórico tenga una fila en `people` y aparezca con `telegram_user_id` o con su compra
   puntual pagada; la API de Telegram no permite listar automáticamente a todos los miembros.
   Después aplica `supabase/migrations/0005_subscription_management.sql`. La migración marca esos
   registros como históricos y bajo gestión manual. Si detectas un histórico que no quedó marcado,
   corrígelo en `people` antes de abrir el checkout:
   `UPDATE people SET legacy_member = true, access_management = 'manual' WHERE id = '<UUID>';`.
2. En Vercel y `.env.local`, configura `STRIPE_PRICE_ID` con el Price ID recurrente mensual de 36 USD.
   También se usan las variables actuales `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` y `NEXT_PUBLIC_SITE_URL`.
3. Conserva el bot, los grupos y estos valores actuales:
   - `TELEGRAM_BOT_TOKEN` y `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`
   - `TELEGRAM_CURSO_CHAT_ID` y `TELEGRAM_VIP_CHAT_ID`
   - `NEXT_PUBLIC_TELEGRAM_CURSO_JOIN_LINK` y `NEXT_PUBLIC_TELEGRAM_VIP_JOIN_LINK`
   - `TELEGRAM_WEBHOOK_SECRET`
   - `TELEGRAM_CLIENT_CHAT_ID` — chat privado del cliente; ya debe haber enviado `/start`.
4. El bot debe ser administrador de ambos grupos con permiso para aprobar solicitudes de ingreso
   (`can_invite_users`) y expulsar miembros (`can_restrict_members`). Si ya está configurado, no es
   necesario volver a crear el bot ni los enlaces.
5. El webhook de Telegram debe seguir apuntando a
   `https://tu-dominio/api/webhooks/telegram`. Si ya funciona, no hace falta volver a ejecutar
   `npm run setup:telegram`: ese script crea enlaces de solicitud nuevos. Úsalo solo si necesitas
   reconfigurar el webhook; en ese caso reemplaza también los dos `NEXT_PUBLIC_TELEGRAM_*_JOIN_LINK`
   por los nuevos valores que imprime.
6. El webhook existente de Stripe debe apuntar a
   `https://tu-dominio/api/webhooks/stripe` y escuchar:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
   `checkout.session.expired`, `invoice.paid`, `invoice.payment_failed`,
   `customer.subscription.updated`, `customer.subscription.deleted`,
   `customer.subscription.paused` y `customer.subscription.resumed`.
7. Genera un valor aleatorio fuerte para `CRON_SECRET` (por ejemplo, con
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`), y configúralo en
   Vercel y en un planificador HTTP externo gratuito. Programa una
   petición **POST cada hora** a
   `https://tu-dominio/api/cron/subscription-maintenance` con la cabecera
   `Authorization: Bearer <CRON_SECRET>`. El proyecto no declara cron jobs en Vercel.
   La expulsión se ejecuta en la siguiente revisión horaria después de vencer las 72 horas; una
   caída del planificador puede retrasarla, así que activa las alertas de fallos. El proveedor
   externo guardará el secreto: limita el acceso a esa tarea y no lo incluyas en la URL ni en logs.

   Por ejemplo, [cron-job.org](https://cron-job.org/en/) anuncia tareas gratuitas hasta una ejecución por minuto y permite
   configurar método y cabeceras HTTP. En su panel crea una tarea con método `POST`, frecuencia
   `Every hour`, la URL anterior y la cabecera de autorización. No pongas el secreto en la URL.

## Avisos y comandos

- Al completar una suscripción nueva, el bot avisa al cliente en su chat privado con el nombre,
  importe mensual y fecha.
- Si falla un cobro, avisa de inmediato e incluye el enlace de Stripe para pagar. Durante las 72
  horas de gracia envía recordatorios diarios con los días restantes.
- Al recuperarse el pago, avisa que el acceso vuelve a estar activo. No envía avisos por cada
  renovación mensual normal.
- Si el pago sigue pendiente al vencer la gracia, retira a la persona de los grupos Curso y VIP.
- `/resumen` muestra suscripciones activas, impagos y clientes históricos bajo gestión manual.
  Los comandos de seguimiento de clases ya no están disponibles.

## Clientes históricos

La migración marca a las personas con Telegram ya vinculado o compras puntuales históricas pagadas
con `legacy_member = true` y las mantiene en `access_management = 'manual'`, por lo que el cron no
las modifica. Se conservan sus filas y pagos históricos para que el cliente pueda identificarlas y
gestionarlas personalmente. El checkout rechaza esos correos y les indica contactar al
administrador. La automatización comienza con quienes se registren después de aplicar la migración.
