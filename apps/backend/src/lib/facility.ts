import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';

// The platform operator's own account (e.g. "Bulamu HQ") is a Clinic row only
// because every user needs one. It is not a customer facility, so it is left
// out of every facility listing and count: a facility is "real" when it hosts
// no SUPER_ADMIN accounts, has not been deleted and is not a demonstration
// facility (see demo-facility.ts).
export const REAL_FACILITY = { deletedAt: null, isDemo: false, users: { none: { role: 'SUPER_ADMIN' as const } } };

// For cleanup from Analytics, absence of recent activity alone isn't enough.
// Count retained patient records too, and don't treat a trial receipt as a payment.
export const UNUSED_FACILITY = {
  ...REAL_FACILITY,
  registrationStatus: 'APPROVED',
  users: {
    none: {
      OR: [
        { role: 'SUPER_ADMIN' },
        { lastLoginAt: { not: null } },
        { lastSeenAt: { not: null } },
        { activityDays: { some: {} } },
      ],
    },
  },
  patients: { none: {} },
  appointmentRequests: { none: {} },
  createdPatientAccounts: { none: {} },
  documents: { none: {} },
  admissions: { none: {} },
  imagingRequests: { none: {} },
  patientPayments: { none: {} },
  expenses: { none: {} },
  payments: { none: { amount: { gt: 0 }, status: { in: ['COMPLETED', 'REVERSED'] } } },
} satisfies Prisma.ClinicWhereInput;

/**
 * The facilities another facility may see and refer to. Live and demo data
 * never meet: a real facility sees real ones only, and a demo sees only its
 * own made-up partner hospital (and the demo it belongs to).
 */
export async function referralPeers(clinicId: string) {
  const clinic = await prisma.clinic.findUnique({ where: { id: clinicId }, select: { isDemo: true, parentFacilityId: true } });
  if (!clinic?.isDemo) return { ...REAL_FACILITY, isActive: true };
  return {
    deletedAt: null, isDemo: true, isActive: true,
    OR: [{ parentFacilityId: clinicId }, ...(clinic.parentFacilityId ? [{ id: clinic.parentFacilityId }] : [])],
  };
}

// Excludes ambiguous characters (0/O, 1/I/L) so codes are easy to read aloud
// or copy onto a printed document.
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// Canonicalizes a Uganda phone number so "0756123456", "+256756123456", and
// "256756123456" all resolve to the same key for duplicate-facility lookups.
export function normalizePhoneKey(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  return digits.slice(-9);
}

export async function generateFacilityCode(): Promise<string> {
  for (let attempt = 0; attempt < 20; attempt++) {
    let suffix = '';
    for (let i = 0; i < 6; i++) suffix += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    const code = `BLM-${suffix}`;
    const existing = await prisma.clinic.findUnique({ where: { facilityCode: code } });
    if (!existing) return code;
  }
  throw new Error('Could not generate a unique facility code');
}

// One free trial per real-world facility: a PENDING or APPROVED clinic
// already sharing this phone number means this facility (or someone
// claiming to be it) has already registered. A REJECTED prior attempt never
// received a trial, so a fresh registration is allowed.
export async function findDuplicateFacility(phone: string) {
  const phoneKey = normalizePhoneKey(phone);
  if (!phoneKey) return null;
  return prisma.clinic.findFirst({
    where: { phoneKey, deletedAt: null, registrationStatus: { in: ['PENDING', 'APPROVED'] } },
    select: { id: true, name: true, facilityCode: true, registrationStatus: true },
  });
}

// "HEALTH_CENTRE_III" -> "Health centre III", for emails to the operator.
export function facilityTypeLabel(type: string | null | undefined): string {
  if (!type) return '';
  return type
    .split('_')
    .map((word, i) => (/^(I|II|III|IV|V)$/.test(word) ? word : i === 0 ? word[0] + word.slice(1).toLowerCase() : word.toLowerCase()))
    .join(' ');
}

export function duplicateFacilityMessage(match: { name: string; facilityCode: string; registrationStatus: string }): string {
  const statusText = match.registrationStatus === 'PENDING' ? 'awaiting review' : 'already active';
  return `A facility with this phone number is already registered on Bulamu (Facility ID: ${match.facilityCode}, ${statusText}). Each facility may only claim one free trial. If this is your facility, sign in instead or contact support.`;
}
