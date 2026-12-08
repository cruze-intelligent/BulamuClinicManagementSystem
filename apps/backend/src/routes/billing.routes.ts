import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Payment } from '@prisma/client';
import { randomUUID } from 'crypto';
import { prisma } from '../lib/prisma';
import { authenticate, resolveClinicScope, assertClinicMatch, getAuthUser } from '../middleware/auth.middleware';
import { requireRole } from '../middleware/rbac.middleware';
import { invalidateSubscriptionCache, lapseIfDue } from '../lib/subscription';
import { applyPesapalStatus } from '../lib/subscription-payments';
import { paymentReason } from '../lib/payment-reason';
import { generateReceiptPdf } from '../lib/pdf';
import { getAccessToken, registerIpnUrl, submitOrderRequest, describePesapalError, pesapalMerchantName } from '../services/pesapal.service';
import { REAL_FACILITY } from '../lib/facility';
import { recordAudit } from '../lib/audit';
import { formatEmailDate, graceGrantedEmail, sendMail, subscriptionReceiptEmail, trialExtendedEmail } from '../lib/mailer';
import { giveGraceDays, METHOD_WORDS, pendingPesapalPayments, recordManualPayment, SubscriptionAdminError, type ManualMethod } from '../lib/subscription-admin';
import { documentFileName } from '../lib/document-name';
import { attachmentDisposition } from '../lib/document-format';
import { notifyStaff } from '../lib/notifications';
import { frontendUrl } from '../lib/operator-alerts';
import { sendRouteError } from '../lib/http-error';

/** The most days the platform operator may add to one facility's free trial, in all. */
export const MAX_TRIAL_EXTENSION_DAYS = 14;

function pesapalCredentials() {
  const consumerKey = process.env.PESAPAL_CONSUMER_KEY;
  const consumerSecret = process.env.PESAPAL_CONSUMER_SECRET;
  if (!consumerKey || !consumerSecret) return null;
  return { consumerKey, consumerSecret };
}

/** For a cash payment's receipt: who handed it over, and which Bulamu administrator received it. */
/** How a payment was made, for its receipt - when a Bulamu administrator recorded it by hand. */
async function manualDetails(payment: Pick<Payment, 'method' | 'paidBy' | 'recordedBy' | 'reference' | 'provider'>) {
  // Through Pesapal and confirmed by Pesapal itself: the receipt shows Pesapal's own details.
  if (payment.method === 'PESAPAL' && !payment.recordedBy) return null;
  const recorder = payment.recordedBy ? await prisma.user.findUnique({ where: { id: payment.recordedBy }, select: { name: true } }) : null;
  const words = METHOD_WORDS[payment.method as ManualMethod];
  const method = payment.method === 'PESAPAL' ? 'Pesapal (confirmed by Bulamu)' : payment.provider ? `${words.label} - ${payment.provider}` : words.label;
  return { paidBy: payment.paidBy ?? 'The facility', receivedBy: recorder?.name ?? 'A Bulamu administrator', reference: payment.reference, method, referenceLabel: words.reference };
}

/** "UGX 100,000 in cash", "UGX 100,000 by MTN Mobile Money" - for the facility's notice. */
function howPaid(payment: Pick<Payment, 'method' | 'provider' | 'amount' | 'currency'>) {
  const amount = `${payment.currency} ${payment.amount.toLocaleString()}`;
  if (payment.method === 'CASH') return `${amount} in cash`;
  if (payment.method === 'MOBILE_MONEY') return `${amount} by ${payment.provider ?? 'mobile money'}`;
  if (payment.method === 'BANK_TRANSFER') return `${amount} by bank transfer`;
  return `${amount} through Pesapal`;
}

/** Emails the facility's administrator the receipt for a payment just recorded by hand, and tells its staff. */
async function sendManualReceipt(payment: Payment) {
  const [clinic, admin] = await Promise.all([
    prisma.clinic.findUnique({ where: { id: payment.clinicId } }),
    prisma.user.findFirst({ where: { clinicId: payment.clinicId, role: 'ADMIN', isActive: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  if (!clinic || !payment.periodEnd) return;
  await notifyStaff({
    type: 'PAYMENT_RECEIVED',
    clinicId: payment.clinicId,
    title: 'Subscription payment received',
    body: `${howPaid(payment)} was received. Your subscription is active through ${formatEmailDate(payment.periodEnd)}. The receipt has been emailed and is on the Billing page.`,
    link: '/billing',
    emailSummary: 'A subscription payment was received.',
  });
  if (!admin) return;
  const pdf = await generateReceiptPdf({
    paymentId: payment.id, clinicName: clinic.name, facilityCode: clinic.facilityCode, amount: payment.amount, currency: payment.currency,
    paidAt: payment.createdAt, periodStart: payment.periodStart, periodEnd: payment.periodEnd, cash: await manualDetails(payment), months: payment.months,
    pesapalReference: payment.pesapalOrderTrackingId,
  });
  await sendMail({
    to: admin.email,
    subject: `Bulamu payment receipt - ${clinic.name}`,
    html: subscriptionReceiptEmail(clinic.name, payment.amount, payment.currency, payment.periodEnd),
    attachments: [{ filename: `bulamu-receipt-${payment.id.slice(0, 8)}.pdf`, content: pdf, contentType: 'application/pdf' }],
  });
}

export async function billingRoutes(fastify: FastifyInstance) {
  // Current trial/subscription snapshot, used to render the trial banner and
  // the billing page.
  fastify.get('/billing/status', { preHandler: [authenticate] }, async (request, reply) => {
    const clinicId = resolveClinicScope(request, reply, (request.query as any)?.clinicId);
    if (!clinicId) return;
    try {
      let subscription = await prisma.subscription.findUnique({ where: { clinicId } });
      // A trial that ended overnight shows as ended straight away, not only
      // after someone's save is refused.
      if (subscription) {
        const status = await lapseIfDue(subscription);
        if (status !== subscription.status) subscription = { ...subscription, status };
      }
      return { success: true, subscription, merchantName: pesapalMerchantName() };
    } catch (error: any) {
      return sendRouteError(reply, error);
    }
  });

  // Kick off a Pesapal-hosted payment for the caller's clinic subscription.
  fastify.post('/billing/subscribe', { preHandler: [requireRole('ADMIN')] }, async (request, reply) => {
    const authUser = getAuthUser(request);
    const credentials = pesapalCredentials();
    if (!credentials) {
      return reply.status(500).send({ error: 'Payment processing is not configured yet' });
    }
    const notificationId = process.env.PESAPAL_IPN_ID;
    if (!notificationId) {
      return reply.status(500).send({ error: 'Pesapal IPN is not registered yet - run /billing/pesapal/register-ipn first' });
    }

    try {
      const [clinic, subscription, admin] = await Promise.all([
        prisma.clinic.findUnique({ where: { id: authUser.clinicId } }),
        prisma.subscription.findUnique({ where: { clinicId: authUser.clinicId } }),
        prisma.user.findUnique({ where: { id: authUser.userId } }),
      ]);
      if (!clinic || !subscription || !admin) {
        return reply.status(404).send({ error: 'Facility or subscription not found' });
      }

      const tokenResult = await getAccessToken(credentials);
      if (!tokenResult.success || !tokenResult.token) {
        fastify.log.error({ pesapal: tokenResult.error }, 'Pesapal authentication failed');
        return reply.status(502).send({
          error: `Could not authenticate with Pesapal: ${describePesapalError(tokenResult.error)}`,
          details: tokenResult.error,
        });
      }

      // Pesapal limits merchant references to 50 characters. The payment stores the clinic separately.
      const merchantReference = `bulamu-${randomUUID()}`;
      const payment = await prisma.payment.create({
        data: {
          clinicId: clinic.id,
          subscriptionId: subscription.id,
          amount: subscription.amount,
          currency: subscription.currency,
          status: 'PENDING',
          pesapalMerchantReference: merchantReference,
        },
      });

      const [firstName, ...rest] = admin.name.split(' ');
      const order = await submitOrderRequest(tokenResult.token, {
        id: merchantReference,
        amount: subscription.amount,
        currency: subscription.currency,
        // Pesapal rejects descriptions over 100 characters.
        description: `${pesapalMerchantName()} - Bulamu subscription, ${clinic.name}`.slice(0, 100),
        callbackUrl: `${process.env.FRONTEND_URL || 'http://localhost:3000'}/billing/callback`,
        notificationId,
        billing: { emailAddress: admin.email, phoneNumber: clinic.phone, firstName: firstName || admin.name, lastName: rest.join(' ') || admin.name },
      });

      if (!order.success) {
        const reason = order.missingCheckoutLink ? 'Pesapal did not return a usable payment link' : describePesapalError(order.error);
        await prisma.payment.update({
          where: { id: payment.id },
          data: { status: 'FAILED', rawCallback: { checkoutFailure: order.missingCheckoutLink ? 'no-link' : 'rejected' } },
        });
        request.log.error({ providerStatus: order.httpStatus, merchantReference, reason }, 'Pesapal checkout could not start');
        return reply.status(502).send({
          error: `Pesapal could not open checkout: ${reason}. If this keeps happening, give Bulamu support reference ${merchantReference}.`,
        });
      }

      await prisma.payment.update({ where: { id: payment.id }, data: { pesapalOrderTrackingId: order.orderTrackingId } });

      return { success: true, redirectUrl: order.redirectUrl };
    } catch (error: any) {
      return sendRouteError(reply, error, 400);
    }
  });

  // Pesapal calls this from their servers once a payment attempt resolves.
  // Never trust the callback query params for the actual outcome - the order
  // is looked up authoritatively via GetTransactionStatus.
  fastify.get('/billing/pesapal/ipn', async (request, reply) => {
    const { OrderTrackingId, OrderMerchantReference, OrderNotificationType } = request.query as any;
    try {
      if (OrderTrackingId) await applyPesapalStatus(String(OrderTrackingId), (message) => fastify.log.warn(message));
    } catch (error) {
      fastify.log.error(error, 'Pesapal IPN processing failed');
    }

    return reply.send({
      orderNotificationType: OrderNotificationType || 'IPNCHANGE',
      orderTrackingId: OrderTrackingId,
      orderMerchantReference: OrderMerchantReference,
      status: 200,
    });
  });

  // The admin is back from Pesapal (the callback page passes the order's
  // tracking id): check the order now rather than waiting for Pesapal's
  // notification, which can be late - or never arrive.
  fastify.post('/billing/confirm', { preHandler: [requireRole('ADMIN')] }, async (request, reply) => {
    const { orderTrackingId } = (request.body ?? {}) as { orderTrackingId?: unknown };
    if (typeof orderTrackingId !== 'string' || !orderTrackingId) {
      return reply.status(400).send({ error: 'orderTrackingId is required' });
    }
    const payment = await prisma.payment.findUnique({ where: { pesapalOrderTrackingId: orderTrackingId } });
    if (!payment) return reply.status(404).send({ error: 'Payment not found' });
    if (!assertClinicMatch(request, reply, payment.clinicId)) return;

    try {
      const outcome = await applyPesapalStatus(orderTrackingId, (message) => fastify.log.warn(message));
      return { success: true, outcome };
    } catch (error: any) {
      return reply.status(502).send({ error: 'Could not check the payment with Pesapal - please try again shortly' });
    }
  });

  // Payment history for the caller's facility, for the Billing page's
  // "Receipts" list.
  fastify.get('/billing/payments', { preHandler: [authenticate] }, async (request, reply) => {
    const clinicId = resolveClinicScope(request, reply, (request.query as any)?.clinicId);
    if (!clinicId) return;
    try {
      const payments = await prisma.payment.findMany({
        where: { clinicId, status: 'COMPLETED' },
        orderBy: { updatedAt: 'desc' },
      });
      // Recent payments that did not go through, and why - so the administrator knows what to do.
      const notThrough = await prisma.payment.findMany({
        where: { clinicId, status: { in: ['FAILED', 'REVERSED'] }, amount: { gt: 0 }, createdAt: { gte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) } },
        orderBy: { createdAt: 'desc' },
        take: 5,
      });
      const unsuccessful = notThrough.map((p) => ({ id: p.id, amount: p.amount, currency: p.currency, status: p.status, startedAt: p.createdAt, reason: paymentReason(p) }));
      return { success: true, payments, unsuccessful };
    } catch (error: any) {
      return sendRouteError(reply, error);
    }
  });

  // Re-download a past subscription payment's receipt (also emailed at the
  // time of payment, but not everyone keeps that email).
  fastify.get('/billing/receipts/:paymentId/pdf', { preHandler: [authenticate] }, async (request, reply) => {
    const { paymentId } = request.params as any;
    try {
      const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
      if (!payment || payment.status !== 'COMPLETED') {
        return reply.status(404).send({ error: 'Receipt not found' });
      }
      if (!assertClinicMatch(request, reply, payment.clinicId)) return;

      const [clinic, subscription] = await Promise.all([
        prisma.clinic.findUnique({ where: { id: payment.clinicId } }),
        prisma.subscription.findUnique({ where: { id: payment.subscriptionId } }),
      ]);
      if (!clinic || !subscription) return reply.status(404).send({ error: 'Receipt not found' });

      const pdf = await generateReceiptPdf({
        paymentId: payment.id,
        clinicName: clinic.name,
        facilityCode: clinic.facilityCode,
        amount: payment.amount,
        currency: payment.currency,
        paidAt: payment.updatedAt,
        // Each receipt shows the period that payment paid for. Payments from
        // before that was recorded fall back to what is known: the trial's
        // end for the free-trial receipt, the current period otherwise.
        periodStart: payment.periodStart,
        periodEnd: payment.periodEnd ?? (payment.amount === 0 ? subscription.trialEndsAt : subscription.currentPeriodEnd || payment.updatedAt),
        pesapalReference: payment.pesapalOrderTrackingId,
        cash: await manualDetails(payment),
        months: payment.months,
      });

      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', attachmentDisposition(documentFileName(payment.amount === 0 ? 'Free trial receipt' : 'Subscription receipt', clinic.name, payment.updatedAt)));
      return reply.send(pdf);
    } catch (error: any) {
      return sendRouteError(reply, error);
    }
  });

  // Set a facility onto a custom-priced/custom-feature plan (SUPER_ADMIN
  // only) - used after an off-platform conversation about needs the standard
  // plan doesn't cover. Standard facilities can also be moved back with plan:
  // 'STANDARD'.
  fastify.patch('/billing/plan/:clinicId', { preHandler: [requireRole('SUPER_ADMIN')] }, async (request, reply) => {
    const { clinicId } = request.params as any;
    const { plan, amount, notes } = request.body as any;

    if (plan !== 'STANDARD' && plan !== 'CUSTOM') {
      return reply.status(400).send({ error: 'plan must be STANDARD or CUSTOM' });
    }

    try {
      const subscription = await prisma.subscription.update({
        where: { clinicId },
        data: {
          plan,
          amount: amount != null ? Number(amount) : undefined,
          planNotes: notes ?? undefined,
        },
      });
      invalidateSubscriptionCache(clinicId);
      return { success: true, subscription };
    } catch (error: any) {
      return sendRouteError(reply, error, 400);
    }
  });

  // Gives a facility on its free trial more days (SUPER_ADMIN only) - at most
  // MAX_TRIAL_EXTENSION_DAYS in all, however many times it is asked. A trial
  // that already ran out unpaid opens again from today.
  fastify.post('/billing/trial/:clinicId/extend', { preHandler: [requireRole('SUPER_ADMIN')] }, async (request, reply) => {
    const { clinicId } = request.params as { clinicId: string };
    const days = Number((request.body as { days?: unknown } | undefined)?.days);
    if (!Number.isInteger(days) || days < 1 || days > MAX_TRIAL_EXTENSION_DAYS) {
      return reply.status(400).send({ error: `Choose between 1 and ${MAX_TRIAL_EXTENSION_DAYS} days` });
    }

    try {
      const clinic = await prisma.clinic.findFirst({
        where: { id: clinicId, ...REAL_FACILITY, registrationStatus: 'APPROVED' },
        include: { subscription: true, users: { where: { role: 'ADMIN', isActive: true }, select: { email: true } } },
      });
      const subscription = clinic?.subscription;
      if (!clinic || !subscription) return reply.status(404).send({ error: 'Facility not found' });

      const onTrial = subscription.status === 'TRIALING' || (subscription.status === 'PAST_DUE' && !subscription.lastPaymentAt);
      if (!onTrial) {
        return reply.status(409).send({ error: 'Only a free trial can be extended - this facility has a paid subscription' });
      }
      const remaining = MAX_TRIAL_EXTENSION_DAYS - subscription.trialExtendedDays;
      if (days > remaining) {
        return reply.status(409).send({
          error: remaining <= 0
            ? `This trial has already been extended by the full ${MAX_TRIAL_EXTENSION_DAYS} days`
            : `This trial can be extended by at most ${remaining} more day${remaining === 1 ? '' : 's'} (${MAX_TRIAL_EXTENSION_DAYS} in all)`,
          remaining: Math.max(0, remaining),
        });
      }

      const now = new Date();
      const from = subscription.trialEndsAt > now ? subscription.trialEndsAt : now;
      const trialEndsAt = new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
      // Conditional on nothing having changed since it was read, so two quick
      // clicks can never add up to more than the limit.
      const { count } = await prisma.subscription.updateMany({
        where: { id: subscription.id, trialExtendedDays: subscription.trialExtendedDays, status: subscription.status },
        data: { trialEndsAt, status: 'TRIALING', trialExtendedDays: { increment: days } },
      });
      if (count !== 1) return reply.status(409).send({ error: 'The trial was changed a moment ago - reload and try again' });
      invalidateSubscriptionCache(clinicId);

      const authUser = getAuthUser(request);
      await recordAudit({
        entity: 'Subscription', recordId: subscription.id, clinicId, action: 'UPDATE', actorUserId: authUser.userId, actorRole: authUser.role,
        metadata: { trialExtendedByDays: days, trialEndsAt: trialEndsAt.toISOString() },
      });

      const to = clinic.users.map((u) => u.email).join(', ');
      const mail = to
        ? await sendMail({ to, subject: `Your Bulamu free trial has been extended - ${clinic.name}`, html: trialExtendedEmail(clinic.name, days, trialEndsAt, frontendUrl('/auth/login')) })
        : null;
      return {
        success: true,
        trialEndsAt: trialEndsAt.toISOString(),
        trialExtendedDays: subscription.trialExtendedDays + days,
        remaining: remaining - days,
        emailed: !!mail?.sent,
      };
    } catch (error: any) {
      return sendRouteError(reply, error);
    }
  });

  // A subscription payment recorded by a Bulamu administrator (SUPER_ADMIN
  // only): cash handed over on a visit, mobile money or a bank transfer sent
  // straight to Bulamu, or a Pesapal payment whose confirmation is late. The
  // date and time are recorded now, for the receipt; the facility is paid
  // through the new period and its administrator emailed the receipt.
  // (/billing/cash/ is the older name, from when only cash could be recorded:
  // without a method, what it records is cash.)
  const recordByHand = async (request: FastifyRequest, reply: FastifyReply) => {
    const { clinicId } = request.params as { clinicId: string };
    const authUser = getAuthUser(request);
    try {
      const { payment, repeated } = await recordManualPayment({ clinicId, recordedBy: authUser.userId, body: request.body });
      if (!repeated) {
        await recordAudit({
          entity: 'Payment', recordId: payment.id, clinicId, action: payment.method === 'PESAPAL' ? 'UPDATE' : 'CREATE', actorUserId: authUser.userId, actorRole: authUser.role,
          metadata: { method: payment.method, provider: payment.provider, amount: payment.amount, months: payment.months, periodEnd: payment.periodEnd?.toISOString(), ...(payment.method === 'PESAPAL' ? { confirmedByHand: true } : {}) },
        });
        void sendManualReceipt(payment).catch((error) => fastify.log.error(error, 'Payment receipt email failed'));
      }
      return {
        success: true, repeated, payment,
        paidUntil: payment.periodEnd,
        receiptPath: `/billing/receipts/${payment.id}/pdf`,
      };
    } catch (error) {
      if (error instanceof SubscriptionAdminError) return reply.status(error.statusCode).send({ error: error.message });
      return sendRouteError(reply, error, 400);
    }
  };
  fastify.post('/billing/manual/:clinicId', { preHandler: [requireRole('SUPER_ADMIN')] }, recordByHand);
  fastify.post('/billing/cash/:clinicId', { preHandler: [requireRole('SUPER_ADMIN')] }, recordByHand);

  // Pesapal payments still waiting for Pesapal's confirmation (SUPER_ADMIN only).
  fastify.get('/billing/pesapal/pending', { preHandler: [requireRole('SUPER_ADMIN')] }, async (_request, reply) => {
    try {
      return { success: true, payments: await pendingPesapalPayments() };
    } catch (error) {
      return sendRouteError(reply, error);
    }
  });

  // Ask Pesapal again about a payment it has not confirmed (SUPER_ADMIN only) -
  // its notification may have been lost. Applied exactly as the notification would be.
  fastify.post('/billing/pesapal/:paymentId/check', { preHandler: [requireRole('SUPER_ADMIN')] }, async (request, reply) => {
    const { paymentId } = request.params as { paymentId: string };
    try {
      const payment = await prisma.payment.findUnique({ where: { id: paymentId }, select: { pesapalOrderTrackingId: true, status: true } });
      if (!payment) return reply.status(404).send({ error: 'Payment not found' });
      if (!payment.pesapalOrderTrackingId) return reply.status(409).send({ error: 'Pesapal never started this payment, so there is nothing to ask it about. Record the payment the way the money came.' });
      const outcome = await applyPesapalStatus(payment.pesapalOrderTrackingId, (message) => fastify.log.warn(message));
      const said: Record<string, string> = {
        activated: 'Pesapal confirmed it - the facility is paid and has been sent its receipt.',
        'already-applied': 'This payment was already confirmed - the facility is paid.',
        pending: 'Pesapal still has it as waiting. If the facility shows you it paid, confirm it here by hand.',
        failed: 'Pesapal says this payment failed. If the facility did pay another way, record that payment.',
        'amount-mismatch': 'Pesapal reports a different amount, so it was not applied - check the transaction in Pesapal.',
        reversed: 'Pesapal reports this payment was reversed.',
        unknown: 'Pesapal did not recognise this payment.',
        unavailable: 'Pesapal could not be reached just now - try again in a few minutes.',
      };
      return { success: true, outcome, message: said[outcome] ?? outcome };
    } catch (error) {
      return sendRouteError(reply, error);
    }
  });

  // A few days' grace for a paid facility whose subscription ran out
  // (SUPER_ADMIN only) - at most MAX_GRACE_DAYS before it pays again.
  fastify.post('/billing/grace/:clinicId', { preHandler: [requireRole('SUPER_ADMIN')] }, async (request, reply) => {
    const { clinicId } = request.params as { clinicId: string };
    const authUser = getAuthUser(request);
    try {
      const grace = await giveGraceDays({ clinicId, days: (request.body as { days?: unknown } | undefined)?.days });
      await recordAudit({
        entity: 'Subscription', recordId: grace.subscriptionId, clinicId, action: 'UPDATE', actorUserId: authUser.userId, actorRole: authUser.role,
        metadata: { graceDaysGiven: grace.days, graceDays: grace.graceDays, graceEndsAt: grace.graceEndsAt.toISOString() },
      });
      const admins = await prisma.user.findMany({ where: { clinicId, role: 'ADMIN', isActive: true }, select: { email: true } });
      const to = admins.map((u) => u.email).join(', ');
      const mail = to
        ? await sendMail({ to, subject: `${grace.days} day${grace.days === 1 ? '' : 's'} of grace to renew - ${grace.clinic.name}`, html: graceGrantedEmail(grace.clinic.name, grace.days, grace.graceEndsAt, frontendUrl('/billing')) })
        : null;
      return {
        success: true, graceEndsAt: grace.graceEndsAt.toISOString(), graceDays: grace.graceDays, remaining: grace.remaining, emailed: !!mail?.sent,
      };
    } catch (error) {
      if (error instanceof SubscriptionAdminError) return reply.status(error.statusCode).send({ error: error.message });
      return sendRouteError(reply, error);
    }
  });

  // One-time bootstrap: registers Bulamu's IPN URL with Pesapal. Run this
  // once per environment (sandbox and again once live), then store the
  // returned ipnId as the PESAPAL_IPN_ID env var.
  fastify.post('/billing/pesapal/register-ipn', { preHandler: [requireRole('SUPER_ADMIN')] }, async (_request, reply) => {
    const credentials = pesapalCredentials();
    if (!credentials) {
      return reply.status(500).send({ error: 'PESAPAL_CONSUMER_KEY/SECRET are not configured' });
    }
    try {
      const tokenResult = await getAccessToken(credentials);
      if (!tokenResult.success || !tokenResult.token) {
        return reply.status(502).send({ error: 'Could not reach Pesapal', details: tokenResult.error });
      }
      const ipnUrl = `${process.env.BACKEND_URL || 'http://localhost:4000'}/billing/pesapal/ipn`;
      const result = await registerIpnUrl(tokenResult.token, ipnUrl);
      if (!result.success) {
        return reply.status(502).send({ error: 'Could not register IPN', details: result.error });
      }
      return { success: true, ipnId: result.ipnId, ipnUrl };
    } catch (error: any) {
      return sendRouteError(reply, error, 400);
    }
  });
}
