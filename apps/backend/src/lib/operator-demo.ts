import type { FastifyRequest } from 'fastify';
import { prisma } from './prisma';
import { passwordStamp } from './session';

export const OPERATOR_DEMO_CODE = 'BLM-OPDEMO';

export function isOperatorDemo(clinic: { isDemo: boolean; facilityCode: string }): boolean {
  return clinic.isDemo && clinic.facilityCode === OPERATOR_DEMO_CODE;
}

export type OperatorPreview = { operatorId: string; operatorStamp: string };

export async function validOperatorPreview(preview: OperatorPreview | undefined) {
  if (!preview?.operatorId) return false;
  const operator = await prisma.user.findUnique({
    where: { id: preview.operatorId },
    select: { role: true, isActive: true, password: true, clinic: { select: { deletedAt: true } } },
  });
  return !!operator && operator.isActive && operator.role === 'SUPER_ADMIN'
    && !operator.clinic.deletedAt && passwordStamp(operator.password) === preview.operatorStamp;
}

// Keep the seeded sign-ins intact and don't let the preview contact real people,
// a payment provider, or another live system. Clinical work in the demo still saves.
export function operatorPreviewBlocks(request: FastifyRequest): boolean {
  if (request.method === 'GET' || request.method === 'HEAD') return false;
  const route = request.routeOptions.url ?? '';
  return route.startsWith('/billing/')
    || route.startsWith('/auth/')
    || (route.startsWith('/users') && route !== '/users/me/tour-completed')
    || route === '/comments'
    || route === '/chat/admin-support'
    || route.includes('/shared-history')
    || route.includes('/dhis2-integration')
    || route.endsWith('/push-dhis2')
    || route.includes('/portal-account')
    || route.startsWith('/patients/link-account')
    || route.endsWith('/receipt/email')
    || route === '/patient-portal/account/close'
    || route === '/clinics/:id/details';
}

export const PREVIEW_BLOCKED_MESSAGE = 'This action is unavailable in role preview. Live payments, external messages and account management are disabled.';
