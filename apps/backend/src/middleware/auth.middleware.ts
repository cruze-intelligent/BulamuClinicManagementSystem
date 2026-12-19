import { FastifyRequest, FastifyReply } from 'fastify';
import { getSubscriptionGate, SUBSCRIPTION_REQUIRED_MESSAGE } from '../lib/subscription';
import { prisma } from '../lib/prisma';
import { passwordStamp } from '../lib/session';
import { trackUserActivity } from '../lib/usage-tracking';
import { demoHasEnded } from '../lib/demo-facility';
import { isOperatorDemo, operatorPreviewBlocks, PREVIEW_BLOCKED_MESSAGE, type OperatorPreview, validOperatorPreview } from '../lib/operator-demo';

/**
 * Verifies the JWT and re-checks the account/facility is still active.
 * Shared by authenticate() and requireRole() so this check applies no
 * matter which one gates a given route - it used to live only in
 * authenticate(), which meant any route gated by requireRole() alone (most
 * SUPER_ADMIN-only routes, staff-creation routes, etc.) never got the
 * suspend/deactivate-takes-effect-immediately protection. Sends the error
 * response itself and returns false on failure so callers can just return.
 */
export async function verifyStaffSession(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  try {
    await request.jwtVerify();
  } catch (err) {
    reply.status(401).send({ error: 'Your session has ended. Please sign in again.', reason: 'SESSION_ENDED' });
    return false;
  }

  // A patient-portal token is signed with the same JWT_SECRET but carries no
  // userId/role a staff route can act on - reject it explicitly rather than
  // letting it fall through into a DB lookup with an undefined id.
  if ((request.user as { kind?: string }).kind === 'patient') {
    reply.status(401).send({ error: 'Unauthorized', reason: 'SESSION_ENDED' });
    return false;
  }

  // A JWT stays cryptographically valid until it naturally expires, so a
  // deactivated user or a suspended/deleted facility would otherwise keep
  // working for the rest of that token's lifetime. Re-check current status
  // on every request so suspend/deactivate/delete take effect immediately
  // rather than "eventually, once the old token expires".
  const authUser = request.user as AuthUser;
  const user = await prisma.user.findUnique({
    where: { id: authUser.userId },
    select: { clinicId: true, isActive: true, password: true, role: true, extraRoles: true, canVerifyLab: true, clinic: { select: { facilityCode: true, isActive: true, registrationStatus: true, deletedAt: true, isDemo: true, demoExpiresAt: true } } },
  });
  if (!user || !user.isActive || !user.clinic || user.clinic.deletedAt || demoHasEnded(user.clinic)) {
    reply.status(401).send({ error: 'Account no longer active', reason: 'SESSION_ENDED' });
    return false;
  }
  const preview = isOperatorDemo(user.clinic);
  if (preview !== !!authUser.operatorPreview || (preview && (user.clinicId !== authUser.clinicId || !await validOperatorPreview(authUser.operatorPreview)))) {
    reply.status(401).send({ error: 'The role preview session has ended', reason: 'SESSION_ENDED' });
    return false;
  }
  // The password was changed or reset since this session began - sign it out.
  // (Sessions from before this check carry no stamp and simply run out.)
  const stamp = (request.user as { pw?: string }).pw;
  if (stamp && stamp !== passwordStamp(user.password)) {
    reply.status(401).send({ error: 'Your password was changed. Please sign in again.', reason: 'SESSION_ENDED' });
    return false;
  }
  // An administrator changed this person's role: what they may do changes now,
  // not when this session runs out (up to 30 days later).
  if (user.role !== authUser.role) {
    reply.status(401).send({ error: 'Your role was changed. Please sign in again.', reason: 'SESSION_ENDED' });
    return false;
  }
  // Extra duties apply at once, without signing in again.
  authUser.extraRoles = user.extraRoles;
  authUser.canVerifyLab = user.canVerifyLab;
  if (authUser.role !== 'SUPER_ADMIN' && (!user.clinic.isActive || user.clinic.registrationStatus !== 'APPROVED')) {
    reply.status(401).send({ error: 'Facility account is not active', reason: 'SESSION_ENDED' });
    return false;
  }
  if (preview && operatorPreviewBlocks(request)) {
    reply.status(403).send({ error: PREVIEW_BLOCKED_MESSAGE });
    return false;
  }

  // A valid, active session: note that this person is using the app today.
  trackUserActivity({ id: authUser.userId, clinicId: authUser.clinicId });
  return true;
}

export async function authenticate(request: FastifyRequest, reply: FastifyReply) {
  const ok = await verifyStaffSession(request, reply);
  if (!ok) return;
  await enforceSubscriptionGate(request, reply);
}

export type AuthUser = {
  userId: string;
  clinicId: string;
  role: string;
  exp?: number;
  operatorPreview?: OperatorPreview;
  /** Read from the account on every request (see verifyStaffSession), so a change applies at once. */
  extraRoles?: string[];
  canVerifyLab?: boolean;
};

/** Whether this person works in any of these roles - their own, or one they also work in. */
export const worksAs = (user: Pick<AuthUser, 'role' | 'extraRoles'>, ...roles: string[]) =>
  roles.includes(user.role) || (user.extraRoles ?? []).some((r) => roles.includes(r));

export function getAuthUser(request: FastifyRequest): AuthUser {
  return request.user as AuthUser;
}

/**
 * Blocks writes from a clinic whose trial has lapsed or whose subscription is
 * past due - reads always pass so a lapsed subscription never locks a
 * clinician out of viewing existing patient records, only new writes.
 * SUPER_ADMIN and the billing routes themselves (an ADMIN must be able to pay
 * their way out of this state) are always exempt.
 */
export async function enforceSubscriptionGate(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const authUser = getAuthUser(request);
  if (!authUser) return;
  if (authUser.role === 'SUPER_ADMIN') return;
  if (request.method === 'GET') return;
  if (request.url.startsWith('/billing')) return;

  const { blocked } = await getSubscriptionGate(authUser.clinicId);
  if (blocked) {
    // Shown as-is by every page, so it says what happened and what to do.
    reply.status(402).send({ error: SUBSCRIPTION_REQUIRED_MESSAGE, reason: 'SUBSCRIPTION_REQUIRED' });
  }
}

/**
 * Resolves the clinicId a request is allowed to operate on.
 * SUPER_ADMIN may target any clinic (oversight). Every other role is locked
 * to their own clinicId from the JWT - a mismatched request is rejected
 * rather than silently redirected, so client bugs surface instead of leaking data.
 * Returns null (and sends the 403) when access is denied.
 */
export function resolveClinicScope(
  request: FastifyRequest,
  reply: FastifyReply,
  requestedClinicId?: string | null
): string | null {
  const authUser = getAuthUser(request);

  if (authUser.role === 'SUPER_ADMIN') {
    return requestedClinicId || authUser.clinicId;
  }

  if (requestedClinicId && requestedClinicId !== authUser.clinicId) {
    reply.status(403).send({ error: 'Access denied: you do not have access to this facility' });
    return null;
  }

  return authUser.clinicId;
}

/**
 * Validates that an already-fetched record belongs to the caller's clinic.
 * Use for update/delete routes keyed by record id rather than clinicId.
 */
export function assertClinicMatch(
  request: FastifyRequest,
  reply: FastifyReply,
  recordClinicId: string | null | undefined
): boolean {
  const authUser = getAuthUser(request);

  if (authUser.role === 'SUPER_ADMIN') return true;

  if (!recordClinicId || recordClinicId !== authUser.clinicId) {
    reply.status(403).send({ error: 'Access denied: you do not have access to this record' });
    return false;
  }

  return true;
}
