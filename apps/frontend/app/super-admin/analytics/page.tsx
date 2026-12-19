'use client';

import { authStorage } from '@/lib/session-storage';
import { ChartBoard } from '@/components/chart-board';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Download, RefreshCw, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuth } from '@/lib/useAuth';
import { downloadWithAuth, reportReadyMessage } from '@/lib/download';
import { facilityTypeLabel } from '@/lib/facility-types';
import { roleLabel } from '@/lib/role-labels';
import { BarList, ShareRow, StatTile, TimeSeriesChart } from '@/components/analytics-charts';
import { FacilityDetailsModal } from '@/components/facility-details-modal';
import { SystemHealthPanel } from '@/components/system-health-panel';
import { type UnusedFacilityAction, UnusedFacilityActionForm } from '@/components/unused-facility-action';
import {
  ENGAGEMENT_LABELS, Point, compactNumber, engagementRank, formatNumber, formatPercent, humanize, timeAgo,
} from '@/lib/analytics-format';
import { formatDate } from '@/lib/time';

const API = process.env.NEXT_PUBLIC_API_URL;

type Facility = {
  id: string; facilityCode: string; name: string; facilityType: string; district: string | null;
  engagement: string; lastActivityAt: string | null; registeredAt: string; suspended: boolean;
  eligibleForUnusedCleanup: boolean;
  subscription: { status: string; plan: string } | null;
  staffAccounts: number; activeStaffInPeriod: number; patients: number; newPatientsInPeriod: number; consultationsInPeriod: number;
};
type Analytics = {
  generatedAt: string; trackingStartedAt: string | null; period: { days: number; from: string; to: string };
  headline: {
    facilities: { approved: number; active: number; pending: number; suspended: number };
    staff: { total: number; activeAccounts: number; activeToday: number; activeThisWeek: number; activeThisMonth: number; stickiness: number | null };
    patients: { total: number; new: number; newChange: number | null };
    consultations: { count: number; change: number | null };
    revenue: { currency: string; inPeriod: number; payments: number; change: number | null; monthlyRecurring: number };
    subscriptions: { active: number; trialing: number; pastDue: number; cancelled: number; trialsEndingSoon: number; customPlans: number };
  };
  series: Record<'activeStaff' | 'newPatients' | 'consultations' | 'appointments' | 'newFacilities' | 'signIns' | 'failedSignIns', Point[]>;
  staffByRole: Array<{ role: string; accounts: number; activeInPeriod: number }>;
  distributions: {
    facilityTypes: Array<{ key: string; count: number }>; districts: Array<{ key: string; count: number }>; districtsOther: number;
    subscriptionStatus: Array<{ key: string; count: number }>;
  };
  adoption: {
    facilitiesRecording: { count: number; of: number };
    prescriptions: { written: number; dispensed: number; dispensedShare: number | null };
    allergiesRecorded: { patients: number; of: number; share: number | null };
    codedDiagnoses: { consultations: number; of: number; share: number | null };
    portal: { accounts: number; activated: number; activatedShare: number | null; createdInPeriod: number };
    documents: { byStaff: number; byPatients: number };
    appointments: Array<{ key: string; count: number }>;
    labTests: number; referrals: number;
  };
  security: {
    signIns: number; wrongPassword: number; blocked: number; accountsNeverSignedIn: number; deactivatedAccounts: number;
    syncConflicts: number; auditEvents: number; notifications: number; pendingApprovals: number;
  };
  facilities: Facility[];
};
type StaffRow = {
  id: string; name: string; email: string; role: string; isActive: boolean; lastLoginAt: string | null; lastSeenAt: string | null;
  activeDaysLast30: number; clinic: { id: string; name: string; facilityCode: string };
};
const TABS = ['Overview', 'Facilities', 'Users', 'System'] as const;
type Tab = (typeof TABS)[number];

function EngagementBadge({ status }: { status: string }) {
  const good = status === 'ACTIVE' || status === 'NEW';
  const bad = status === 'DORMANT' || status === 'NEVER_USED';
  const Icon = good ? CheckCircle2 : bad ? XCircle : AlertTriangle;
  const tone = good ? 'text-emerald-700 dark:text-emerald-400' : bad ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400';
  return <span className={`inline-flex items-center gap-1 text-xs font-medium ${tone}`}><Icon className="h-3.5 w-3.5" aria-hidden />{ENGAGEMENT_LABELS[status] ?? status}</span>;
}

export default function SuperAdminAnalyticsPage() {
  const { user, hasRole } = useAuth();
  const router = useRouter();
  const signedIn = !!user;
  const isOperator = hasRole('SUPER_ADMIN');

  const [tab, setTab] = useState<Tab>('Overview');
  const needsAnalytics = tab === 'Overview' || tab === 'Facilities';
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [exporting, setExporting] = useState('');
  const [annualYear, setAnnualYear] = useState(String(new Date().getFullYear()));

  // Facilities table controls
  const [facilityFilter, setFacilityFilter] = useState('ALL');
  const [facilitySearch, setFacilitySearch] = useState('');
  const [facilitySort, setFacilitySort] = useState<'engagement' | 'name' | 'patients' | 'consultations'>('engagement');
  const [facilityAction, setFacilityAction] = useState<UnusedFacilityAction | null>(null);
  const [facilityActionNotice, setFacilityActionNotice] = useState('');

  // Users directory
  const [users, setUsers] = useState<{ rows: StaffRow[]; total: number }>({ rows: [], total: 0 });
  const [userSearch, setUserSearch] = useState('');
  const [userRole, setUserRole] = useState('');
  const [userStatus, setUserStatus] = useState('');
  const [userPage, setUserPage] = useState(1);
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState('');
  const pageSize = 25;

  useEffect(() => {
    if (!signedIn) return;
    if (!isOperator) router.replace('/dashboard');
  }, [signedIn, isOperator, router]);

  // One fetch per period change or explicit refresh - no polling.
  useEffect(() => {
    if (!isOperator || !needsAnalytics) return;
    let cancelled = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    (async () => {
      setLoading(true);
      setError('');
      try {
        const token = authStorage().getItem('token');
        const headers = { Authorization: `Bearer ${token}` };
        const response = await fetch(`${API}/super-admin/analytics?days=${days}`, { headers, signal: controller.signal });
        const a = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (!response.ok || !a.success || !a.analytics) throw new Error(a.error || 'Could not load analytics');
        setData(a.analytics);
      } catch (e: unknown) {
        if (!cancelled) setError(controller.signal.aborted ? 'Analytics timed out. Please refresh to try again.' : e instanceof Error ? e.message : 'Could not load analytics');
      } finally {
        clearTimeout(timeout);
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; clearTimeout(timeout); controller.abort(); };
  }, [isOperator, needsAnalytics, days, reloadKey]);

  useEffect(() => {
    if (!isOperator || tab !== 'Users') return;
    let cancelled = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    setUsersLoading(true);
    setUsersError('');
    const timer = setTimeout(async () => {
      try {
        const token = authStorage().getItem('token');
        const qs = new URLSearchParams({ page: String(userPage), pageSize: String(pageSize) });
        if (userSearch.trim()) qs.set('search', userSearch.trim());
        if (userRole) qs.set('role', userRole);
        if (userStatus) qs.set('status', userStatus);
        const response = await fetch(`${API}/super-admin/users?${qs}`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
        const res = await response.json().catch(() => ({}));
        if (!response.ok || !res.success) throw new Error(res.error || 'Could not load staff. Please refresh to try again.');
        if (!cancelled) setUsers({ rows: res.users, total: res.total });
      } catch (cause: unknown) {
        if (!cancelled) setUsersError(controller.signal.aborted ? 'The staff request timed out. Please refresh to try again.' : cause instanceof Error ? cause.message : 'Could not load staff. Please refresh to try again.');
      } finally {
        clearTimeout(timeout);
        if (!cancelled) setUsersLoading(false);
      }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); clearTimeout(timeout); controller.abort(); };
  }, [isOperator, tab, userSearch, userRole, userStatus, userPage, reloadKey]);

  const facilities = useMemo(() => {
    if (!data) return [];
    const q = facilitySearch.trim().toLowerCase();
    return data.facilities
      .filter((f) => {
        const matchesFilter = facilityFilter === 'ALL' || f.engagement === facilityFilter
          || (facilityFilter === 'UNUSED_CLEANUP' && f.eligibleForUnusedCleanup)
          || (facilityFilter === 'SUSPENDED' && f.suspended);
        return matchesFilter && (!q || `${f.name} ${f.facilityCode} ${f.district ?? ''}`.toLowerCase().includes(q));
      })
      .sort((a, b) =>
        facilitySort === 'name' ? a.name.localeCompare(b.name)
        : facilitySort === 'patients' ? b.patients - a.patients
        : facilitySort === 'consultations' ? b.consultationsInPeriod - a.consultationsInPeriod
        : engagementRank(a.engagement) - engagementRank(b.engagement) || a.name.localeCompare(b.name));
  }, [data, facilityFilter, facilitySearch, facilitySort]);

  const [reportNotice, setReportNotice] = useState('');
  const platformReport = useCallback(async () => {
    setExporting('report');
    setReportNotice('');
    try {
      const { emailedTo } = await downloadWithAuth(`${API}/super-admin/analytics/report.pdf?days=${days}`, authStorage().getItem('token'), `bulamu-platform-report-${days}d.pdf`);
      setReportNotice(reportReadyMessage('Platform report', emailedTo));
    } catch (e: unknown) {
      setReportNotice(e instanceof Error ? e.message : 'The report could not be prepared - please try again.');
    } finally {
      setExporting('');
    }
  }, [days]);

  const annualPlatformReport = useCallback(async () => {
    setExporting('annual-report');
    setReportNotice('');
    try {
      const year = Number(annualYear);
      const { emailedTo } = await downloadWithAuth(`${API}/super-admin/analytics/report.pdf?year=${year}`, authStorage().getItem('token'), `bulamu-annual-system-report-${year}.pdf`);
      setReportNotice(reportReadyMessage(`Annual system report (${year})`, emailedTo));
    } catch (e: unknown) {
      setReportNotice(e instanceof Error ? e.message : 'The annual report could not be prepared - please try again.');
    } finally {
      setExporting('');
    }
  }, [annualYear]);

  const exportCsv = useCallback(async (dataset: 'facilities' | 'daily' | 'users') => {
    setExporting(dataset);
    setReportNotice('');
    try {
      const qs = new URLSearchParams({ dataset, days: String(days) });
      if (dataset === 'users') {
        if (userSearch.trim()) qs.set('search', userSearch.trim());
        if (userRole) qs.set('role', userRole);
        if (userStatus) qs.set('status', userStatus);
      }
      const { emailedTo } = await downloadWithAuth(`${API}/super-admin/analytics/export?${qs}`, authStorage().getItem('token'), `bulamu-${dataset}-${days}d.csv`);
      setReportNotice(reportReadyMessage('Export', emailedTo));
    } catch (e: unknown) {
      setReportNotice(e instanceof Error ? e.message : 'Export failed');
    } finally {
      setExporting('');
    }
  }, [days, userSearch, userRole, userStatus]);

  if (!isOperator) return null;

  const h = data?.headline;
  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Platform analytics</h1>
          <p className="text-sm text-muted-foreground">
            How Bulamu is being used and how the system is doing. Counts only - no patient or clinical details. Days are East Africa Time.
          </p>
        </div>
        {tab !== 'System' && <div className="flex flex-wrap items-center gap-2">
          {needsAnalytics && <><label className="text-xs text-muted-foreground" htmlFor="period">Period</label>
          <Select id="period" className="w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </Select></>}
          <Button variant="outline" size="sm" onClick={() => setReloadKey((k) => k + 1)} disabled={tab === 'Users' ? usersLoading : loading}>
            <RefreshCw className={`h-4 w-4 mr-1 ${(tab === 'Users' ? usersLoading : loading) ? 'animate-spin' : ''}`} aria-hidden /> Refresh
          </Button>
        </div>}
      </header>

      <div role="tablist" aria-label="Analytics sections" className="flex flex-wrap gap-1 border-b">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm -mb-px border-b-2 ${tab === t ? 'border-foreground font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}`}
          >
            {t === 'System' ? 'System health' : t}
          </button>
        ))}
      </div>

      {needsAnalytics && error && <Card className="p-4 text-sm text-red-700 dark:text-red-400" role="alert">{error}{data && <p>Showing the last successful analytics snapshot.</p>}</Card>}
      {needsAnalytics && !data && loading && <p className="text-sm text-muted-foreground">Loading analytics...</p>}

      {needsAnalytics && data && h && (
        <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'} aria-busy={loading}>
          {data.trackingStartedAt && (
            <p className="text-xs text-muted-foreground mb-4">
              Staff activity has been recorded since {formatDate(data.trackingStartedAt)}; earlier days show no activity because it was not measured yet.
            </p>
          )}

          {tab === 'Overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <StatTile label="Active facilities (7 days)" value={formatNumber(h.facilities.active)} hint={`Of ${formatNumber(h.facilities.approved)} approved · ${formatNumber(h.facilities.suspended)} suspended`} />
                <StatTile label="Staff active this week" value={formatNumber(h.staff.activeThisWeek)} hint={`of ${formatNumber(h.staff.activeAccounts)} accounts`} />
                <StatTile label="Patients" value={formatNumber(h.patients.total)} change={h.patients.newChange} hint={`+${formatNumber(h.patients.new)} new`} />
                <StatTile label="Consultations" value={formatNumber(h.consultations.count)} change={h.consultations.change} hint={`last ${data.period.days} days`} />
                <StatTile label={`Revenue (${h.revenue.currency})`} value={compactNumber(h.revenue.inPeriod)} change={h.revenue.change} hint={`${h.revenue.payments} payments`} />
                <StatTile label="Monthly recurring" value={compactNumber(h.revenue.monthlyRecurring)} hint={`${h.subscriptions.active} active plans`} />
                <StatTile label="Active today / month" value={`${h.staff.activeToday} / ${h.staff.activeThisMonth}`} hint={h.staff.stickiness == null ? undefined : `${formatPercent(h.staff.stickiness)} daily habit`} />
                <StatTile label="Trials ending soon" value={formatNumber(h.subscriptions.trialsEndingSoon)} hint={`${h.subscriptions.trialing} on trial, ${h.subscriptions.pastDue} past due`} goodWhenUp={false} />
              </div>

              {reportNotice && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">{reportNotice}</p>}
              <div className="flex flex-wrap justify-end gap-2">
                <Button size="sm" onClick={platformReport} disabled={exporting === 'report'}>
                  <Download className="h-4 w-4 mr-1" aria-hidden />{exporting === 'report' ? 'Preparing...' : 'Platform report (PDF)'}
                </Button>
                <Input aria-label="Annual report year" type="number" min="2020" max={new Date().getFullYear()} value={annualYear} onChange={(event) => setAnnualYear(event.target.value)} className="w-28" />
                <Button variant="outline" size="sm" onClick={annualPlatformReport} disabled={exporting === 'annual-report' || !/^20\d{2}$/.test(annualYear) || Number(annualYear) < 2020 || Number(annualYear) > new Date().getFullYear()}>
                  <Download className="h-4 w-4 mr-1" aria-hidden />{exporting === 'annual-report' ? 'Preparing...' : 'Annual system report (PDF)'}
                </Button>
                <Button variant="outline" size="sm" onClick={() => exportCsv('daily')} disabled={exporting === 'daily'}>
                  <Download className="h-4 w-4 mr-1" aria-hidden />{exporting === 'daily' ? 'Preparing...' : 'Export daily activity (CSV)'}
                </Button>
              </div>
              <ChartBoard scope="platform-overview" layout="grid" items={[
                { id: "activeStaff", title: "Active staff per day", category: "Staff activity", activity: "Staff activity", score: data.series.activeStaff.reduce((sum, point) => sum + point.value, 0), content: (<TimeSeriesChart title="Active staff per day" points={data.series.activeStaff} />) },
                { id: "consultations", title: "Consultations per day", category: "Clinical activity", activity: "Clinical activity", score: data.series.consultations.reduce((sum, point) => sum + point.value, 0), content: (<TimeSeriesChart title="Consultations per day" points={data.series.consultations} />) },
                { id: "newPatients", title: "New patients per day", category: "Patient registration", activity: "Patient registration", score: data.series.newPatients.reduce((sum, point) => sum + point.value, 0), content: (<TimeSeriesChart title="New patients per day" points={data.series.newPatients} />) },
                { id: "appointments", title: "Appointments booked per day", category: "Patient attendance", activity: "Patient attendance", score: data.series.appointments.reduce((sum, point) => sum + point.value, 0), content: (<TimeSeriesChart title="Appointments booked per day" points={data.series.appointments} />) },
                { id: "signIns", title: "Successful sign-ins per day", category: "Staff access", activity: "Staff access", score: data.series.signIns.reduce((sum, point) => sum + point.value, 0), content: (<TimeSeriesChart title="Successful sign-ins per day" points={data.series.signIns} />) },
                { id: "failedSignIns", title: "Failed or blocked sign-ins per day", category: "Staff access", activity: "Staff access", score: data.series.failedSignIns.reduce((sum, point) => sum + point.value, 0), content: (<TimeSeriesChart title="Failed or blocked sign-ins per day" points={data.series.failedSignIns} />) },
                { id: "facility-types", title: "Facilities by type", category: "Facilities", activity: "Facilities", score: h.facilities.approved, content: (<BarList title="Facilities by type" rows={data.distributions.facilityTypes.map((d) => ({ label: facilityTypeLabel(d.key), value: d.count }))} />) },
                {
                  id: "districts", title: "Facilities by district", category: "Facilities", activity: "Facilities", score: h.facilities.approved, content: (<BarList
                    title="Facilities by district"
                    rows={[...data.distributions.districts.map((d) => ({ label: d.key, value: d.count })), ...(data.distributions.districtsOther ? [{ label: 'Other districts', value: data.distributions.districtsOther }] : [])]}
                    empty="No districts recorded yet."
                  />)
                },
                { id: "staff-roles", title: "Staff by role (accounts)", category: "Staff activity", activity: "Staff activity", score: h.staff.activeAccounts, content: (<BarList title="Staff by role (accounts)" rows={data.staffByRole.map((r) => ({ label: roleLabel(r.role), value: r.accounts, note: `${r.activeInPeriod} active` }))} />) },
                { id: "subscriptions", title: "Subscriptions", category: "Subscriptions", activity: "Subscriptions", score: h.subscriptions.active, content: (<BarList title="Subscriptions" rows={data.distributions.subscriptionStatus.map((d) => ({ label: humanize(d.key), value: d.count }))} />) }
              ]} />

              <Card className="p-4 gap-4">
                <h3 className="text-sm font-medium">Feature adoption (last {data.period.days} days)</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4">
                  <ShareRow label="Facilities recording care" count={data.adoption.facilitiesRecording.count} of={data.adoption.facilitiesRecording.of} />
                  <ShareRow label="Consultations with a coded (ICD-10) diagnosis" count={data.adoption.codedDiagnoses.consultations} of={data.adoption.codedDiagnoses.of} />
                  <ShareRow label="Patients with an allergy record" count={data.adoption.allergiesRecorded.patients} of={data.adoption.allergiesRecorded.of} />
                  <ShareRow label="Prescriptions dispensed" count={data.adoption.prescriptions.dispensed} of={data.adoption.prescriptions.written} detail="of prescriptions written in the period" />
                  <ShareRow label="Patient portal accounts activated" count={data.adoption.portal.activated} of={data.adoption.portal.accounts} detail={`${data.adoption.portal.createdInPeriod} created in the period`} />
                </div>
                <p className="text-xs text-muted-foreground">
                  Lab tests ordered: {formatNumber(data.adoption.labTests)} · Referrals: {formatNumber(data.adoption.referrals)} · Documents uploaded: {formatNumber(data.adoption.documents.byStaff)} by staff, {formatNumber(data.adoption.documents.byPatients)} by patients
                </p>
              </Card>

              <Card className="p-4 gap-3">
                <h3 className="text-sm font-medium">Sign-in health (last {data.period.days} days)</h3>
                <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                  {([
                    ['Successful sign-ins', data.security.signIns],
                    ['Wrong password', data.security.wrongPassword],
                    ['Blocked (pending / suspended)', data.security.blocked],
                    ['Never signed in (registered over a week ago)', data.security.accountsNeverSignedIn],
                    ['Deactivated accounts', data.security.deactivatedAccounts],
                    ['Sync conflicts', data.security.syncConflicts],
                    ['Audit events', data.security.auditEvents],
                    ['Facilities awaiting approval', data.security.pendingApprovals],
                  ] as Array<[string, number]>).map(([k, v]) => (
                    <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-semibold tabular-nums">{formatNumber(v)}</dd></div>
                  ))}
                </dl>
              </Card>
            </div>
          )}

          {tab === 'Facilities' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-end gap-2">
                <Input className="w-56" placeholder="Search facility or district" aria-label="Search facilities" value={facilitySearch} onChange={(e) => setFacilitySearch(e.target.value)} />
                <Select className="w-auto" aria-label="Filter by engagement" value={facilityFilter} onChange={(e) => setFacilityFilter(e.target.value)}>
                  <option value="ALL">All engagement</option>
                  {Object.entries(ENGAGEMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  <option value="UNUSED_CLEANUP">Unused — eligible for cleanup</option>
                  <option value="SUSPENDED">Suspended</option>
                </Select>
                <Select className="w-auto" aria-label="Sort facilities" value={facilitySort} onChange={(e) => setFacilitySort(e.target.value as typeof facilitySort)}>
                  <option value="engagement">Sort: engagement</option>
                  <option value="name">Sort: name</option>
                  <option value="patients">Sort: patients</option>
                  <option value="consultations">Sort: consultations</option>
                </Select>
                <div className="ml-auto">
                  <Button variant="outline" size="sm" onClick={() => exportCsv('facilities')} disabled={exporting === 'facilities'}>
                    <Download className="h-4 w-4 mr-1" aria-hidden />{exporting === 'facilities' ? 'Preparing...' : 'Export (CSV)'}
                  </Button>
                </div>
              </div>
              {facilityActionNotice && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">{facilityActionNotice}</p>}
              {facilityAction && (
                <UnusedFacilityActionForm action={facilityAction} onCancel={() => setFacilityAction(null)} onSaved={(message) => {
                  setFacilityActionNotice(message);
                  setFacilityAction(null);
                  setLoading(true);
                  setReloadKey((key) => key + 1);
                }} />
              )}
              <Card className="p-0 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-muted-foreground border-b">
                    <tr>
                      <th className="text-left font-normal p-3">Facility</th>
                      <th className="text-left font-normal p-3">Engagement</th>
                      <th className="text-left font-normal p-3">Last activity</th>
                      <th className="text-right font-normal p-3">Staff active / total</th>
                      <th className="text-right font-normal p-3">Patients</th>
                      <th className="text-right font-normal p-3">Consultations</th>
                      <th className="text-left font-normal p-3">Plan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {facilities.map((f) => (
                      <tr key={f.id} className="border-b last:border-0 hover:bg-muted/50 cursor-pointer" onClick={() => setDetailsId(f.id)} data-testid="facility-row">
                        <td className="p-3">
                          <button className="text-left font-medium underline-offset-2 hover:underline" onClick={(e) => { e.stopPropagation(); setDetailsId(f.id); }}>{f.name}</button>
                          <div className="text-xs text-muted-foreground">{facilityTypeLabel(f.facilityType)} · {f.district ?? 'No district'} · {f.facilityCode}</div>
                          {f.eligibleForUnusedCleanup && (
                            <div className="mt-2 flex flex-wrap gap-2" onClick={(event) => event.stopPropagation()}>
                              {!f.suspended && (
                                <Button size="sm" variant="outline" aria-label={`Suspend ${f.name}`} disabled={loading || !!error || !!facilityAction}
                                  onClick={() => { setFacilityActionNotice(''); setFacilityAction({ kind: 'suspend', facility: f }); }}>
                                  Suspend
                                </Button>
                              )}
                              <Button size="sm" variant="outline" className="text-destructive" aria-label={`Delete ${f.name}`} disabled={loading || !!error || !!facilityAction}
                                onClick={() => { setFacilityActionNotice(''); setFacilityAction({ kind: 'delete', facility: f }); }}>
                                Delete
                              </Button>
                            </div>
                          )}
                        </td>
                        <td className="p-3"><EngagementBadge status={f.engagement} />{f.suspended && <div className="text-xs text-muted-foreground">Suspended</div>}</td>
                        <td className="p-3 text-muted-foreground">{timeAgo(f.lastActivityAt)}</td>
                        <td className="p-3 text-right tabular-nums">{f.activeStaffInPeriod} / {f.staffAccounts}</td>
                        <td className="p-3 text-right tabular-nums">{formatNumber(f.patients)}{f.newPatientsInPeriod ? <span className="text-xs text-muted-foreground"> (+{f.newPatientsInPeriod})</span> : null}</td>
                        <td className="p-3 text-right tabular-nums">{formatNumber(f.consultationsInPeriod)}</td>
                        <td className="p-3 text-muted-foreground">{f.subscription ? `${humanize(f.subscription.status)}` : '-'}</td>
                      </tr>
                    ))}
                    {facilities.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">No facilities match.</td></tr>}
                  </tbody>
                </table>
              </Card>
              <p className="text-xs text-muted-foreground">Active: recorded activity in the last 7 days. Quiet: over 7 and up to 30 days. Dormant: over 30 days. New and Never used both have no recorded activity; New is within 7 days of registration. Cleanup requires no recorded staff use, patient work, or paid subscription history.</p>
            </div>
          )}

        </div>
      )}

      {tab === 'Users' && (
        <div className="space-y-3">
          {usersError && <Card role="alert" className="p-4 text-sm text-red-700 dark:text-red-400">{usersError}{users.rows.length > 0 && <p>Showing the last successful staff list; it may not match your current filters.</p>}</Card>}
          {usersLoading && <p role="status" className="text-sm text-muted-foreground">Loading staff...</p>}
          <div className="flex flex-wrap items-end gap-2">
            <Input className="w-56" placeholder="Search name, email or facility" aria-label="Search staff" value={userSearch} onChange={(e) => { setUserSearch(e.target.value); setUserPage(1); }} />
            <Select className="w-auto" aria-label="Filter by role" value={userRole} onChange={(e) => { setUserRole(e.target.value); setUserPage(1); }}>
              <option value="">All roles</option>
              {['ADMIN', 'DOCTOR', 'NURSE', 'PHARMACIST', 'STAFF', 'LAB_TECH', 'RADIOGRAPHER'].map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
            </Select>
            <Select className="w-auto" aria-label="Filter by status" value={userStatus} onChange={(e) => { setUserStatus(e.target.value); setUserPage(1); }}>
              <option value="">Any status</option>
              <option value="active">Active accounts</option>
              <option value="inactive">Deactivated</option>
            </Select>
            <div className="ml-auto">
              <Button variant="outline" size="sm" onClick={() => exportCsv('users')} disabled={exporting === 'users'}>
                <Download className="h-4 w-4 mr-1" aria-hidden />{exporting === 'users' ? 'Preparing...' : 'Export (CSV)'}
              </Button>
            </div>
          </div>
          <Card className="p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground border-b">
                <tr>
                  <th className="text-left font-normal p-3">Staff member</th>
                  <th className="text-left font-normal p-3">Facility</th>
                  <th className="text-left font-normal p-3">Last seen</th>
                  <th className="text-left font-normal p-3">Last sign-in</th>
                  <th className="text-right font-normal p-3">Active days (30)</th>
                </tr>
              </thead>
              <tbody>
                {users.rows.map((u) => (
                  <tr key={u.id} className="border-b last:border-0" data-testid="user-row">
                    <td className="p-3">
                      <div className="font-medium">{u.name}{!u.isActive && <span className="ml-2 text-xs text-muted-foreground">(deactivated)</span>}</div>
                      <div className="text-xs text-muted-foreground">{roleLabel(u.role)} · {u.email}</div>
                    </td>
                    <td className="p-3">{u.clinic.name}</td>
                    <td className="p-3 text-muted-foreground">{timeAgo(u.lastSeenAt)}</td>
                    <td className="p-3 text-muted-foreground">{timeAgo(u.lastLoginAt)}</td>
                    <td className="p-3 text-right tabular-nums">{u.activeDaysLast30}</td>
                  </tr>
                ))}
                {users.rows.length === 0 && !usersLoading && !usersError && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">No staff match.</td></tr>}
              </tbody>
            </table>
          </Card>
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>{formatNumber(users.total)} staff</span>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={userPage <= 1} onClick={() => setUserPage((p) => p - 1)}>Previous</Button>
              <span>Page {userPage} of {Math.max(1, Math.ceil(users.total / pageSize))}</span>
              <Button variant="outline" size="sm" disabled={userPage >= Math.ceil(users.total / pageSize)} onClick={() => setUserPage((p) => p + 1)}>Next</Button>
            </div>
          </div>
        </div>
      )}

      {tab === 'System' && <SystemHealthPanel />}

      {detailsId && <FacilityDetailsModal clinicId={detailsId} onClose={() => setDetailsId(null)} />}
    </div>
  );
}
