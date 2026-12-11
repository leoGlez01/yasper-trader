# Pasos con el cliente

## Acuerdos

- Suscripción recurrente de Stripe: 36 USD al mes.
- Mismo bot y mismos grupos de Telegram: Curso y VIP.
- Los clientes históricos de pago puntual permanecen en los grupos y el cliente los administra
  manualmente. El código los registra en `people.access_management = 'manual'`.
- Las nuevas suscripciones quedan sujetas a la verificación de pagos y a la expulsión automática.
- Vercel Hobby no ejecuta cron jobs. Un programador HTTP gratuito externo revisará cada hora.

## Checklist de activación

### Supabase

- [ ] Revisar los miembros actuales de Curso y VIP antes de migrar. Cada cliente histórico debe
      tener una fila en `people` y estar asociado a su `telegram_user_id` o a una compra puntual
      pagada; Telegram no permite listar todos los miembros automáticamente.
- [ ] Aplicar `supabase/migrations/0005_subscription_management.sql` antes del despliegue; marca
      los históricos identificados como `legacy_member = true`. Marcar manualmente cualquier
      excepción que falte antes de abrir el checkout.
- [ ] Confirmar que las personas históricas mantienen `access_management = 'manual'`.
- [ ] Conservar las tablas de `0004_community_subscriptions.sql`; el flujo actual no las utiliza.

### Stripe

- [ ] Cargar el Price ID recurrente mensual de 36 USD como `STRIPE_PRICE_ID` en Vercel.
- [ ] Mantener la clave secreta actual en `STRIPE_SECRET_KEY`.
- [ ] Configurar el endpoint existente `https://tudominio.com/api/webhooks/stripe` con:
      `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
      `checkout.session.expired`, `invoice.paid`, `invoice.payment_failed`,
      `customer.subscription.updated`, `customer.subscription.deleted`,
      `customer.subscription.paused` y `customer.subscription.resumed`.
- [ ] Desactivar en Stripe cualquier endpoint del flujo independiente anterior que apunte a
      `/api/webhooks/stripe-community`.

### Telegram y Vercel

- [ ] Reutilizar `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, los IDs de los grupos Curso y VIP
      y los enlaces de solicitud ya existentes.
- [ ] Confirmar que el bot es administrador de ambos grupos, puede aprobar solicitudes y tiene
      permiso para expulsar miembros.
- [ ] Usar el chat privado existente en `TELEGRAM_CLIENT_CHAT_ID`; el cliente ya inició el chat
      con este bot.
- [ ] Confirmar que el webhook actual de Telegram apunta a
      `https://tudominio.com/api/webhooks/telegram`.
- [ ] No volver a ejecutar `npm run setup:telegram` si el webhook actual y los enlaces existentes
      funcionan; el script genera enlaces de solicitud nuevos.
- [ ] Configurar `CRON_SECRET` en Vercel y en el planificador HTTP externo.
- [ ] Generar `CRON_SECRET` como valor aleatorio fuerte; el proveedor externo guardará ese secreto,
      así que limitar el acceso a la tarea.
- [ ] Crear una tarea externa `POST` cada hora a
      `https://tudominio.com/api/cron/subscription-maintenance`, con la cabecera
      `Authorization: Bearer <CRON_SECRET>`. Nunca pongas el secreto en la URL.
- [ ] Activar alertas del planificador para ejecuciones fallidas.
- [ ] Desplegar la aplicación después de aplicar la migración y guardar las variables.

## Pruebas

- [ ] Iniciar una suscripción de prueba y vincular Telegram desde la página de éxito.
- [ ] Confirmar acceso automático a ambos grupos.
- [ ] Enviar `/resumen` al bot y revisar la lista de suscripciones y clientes históricos manuales.
- [ ] Probar un impago, el enlace de Stripe en el aviso y la recuperación del pago antes de anunciar
      la membresía.
- [ ] Revisar el historial de ejecuciones del planificador externo y confirmar HTTP 200.
