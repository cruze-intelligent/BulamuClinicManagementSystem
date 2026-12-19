'use client';

import { authStorage } from '@/lib/session-storage';
import { ChartBoard } from '@/components/chart-board';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { BarList, StatTile, TimeSeriesChart } from '@/components/analytics-charts';
import { EmailDeliveryCard, type MailStatus } from '@/components/email-delivery-card';
import { SampleDocumentsCard } from '@/components/sample-documents-card';
import { formatBytes, formatNumber, formatUptime } from '@/lib/analytics-format';
import { formatDateTime, formatTime } from '@/lib/time';
import { useAuth } from '@/lib/useAuth';

type Runtime = {
  startedAt: string; uptimeSeconds: number;
  sinceStart: Summary; lastHour: Summary & { perMinute: Array<{ minute: string; requests: number; serverErrors: number }> };
  busiestRoutes: RouteRow[]; slowestRoutes: RouteRow[]; erroringRoutes: RouteRow[];
};
type Summary = { requests: number; serverErrors: number; clientErrors: number; serverErrorRate: number; p50: { ms: number; overflow: boolean } | null; p95: { ms: number; overflow: boolean } | null };
type RouteRow = { route: string; requests: number; errors: number; avgMs: number; maxMs: number };
export type SystemReport = {
  generatedAt: string;
  server: { nodeVersion: string; environment: string; release: string | null; memoryRssMb: number; heapUsedMb: number };
  database: {
    pingMs: number; sizeBytes: number; migrationsApplied: number; latestMigration: string | null;
    largestTables: Array<{ name: string; bytes: number; rows: number }>;
    totals: { facilities: number; users: number; patients: number; consultations: number; auditEntries: number };
  };
  storage: { documents: number; documentBytes: number; persistent: boolean; missing?: number };
  configuration: Array<{ key: string; label: string; ok: boolean; hint: string }>;
  runtime: Runtime;
  mail?: MailStatus;
};

const latency = (l: { ms: number; overflow: boolean } | null) => (l ? `${l.overflow ? '>' : '≤'} ${l.ms} ms` : '-');

function StatusBadge({ ok, okLabel = 'OK', badLabel = 'Needs attention' }: { ok: boolean; okLabel?: string; badLabel?: string }) {
  return ok ? (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 dark:text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden />{okLabel}</span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-400"><AlertTriangle className="h-3.5 w-3.5" aria-hidden />{badLabel}</span>
  );
}

/** Health remains available independently of platform analytics and its reporting queries. */
export function SystemHealthPanel() {
  const { hasRole } = useAuth();
  const isOperator = hasRole('SUPER_ADMIN');
  const [system, setSystem] = useState<SystemReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!isOperator) return;
    let cancelled = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    setLoading(true);
    setError('');
    (async () => {
      try {
        const response = await fetch(process.env.NEXT_PUBLIC_API_URL + '/super-admin/system', {
          headers: { Authorization: 'Bearer ' + authStorage().getItem('token') },
          signal: controller.signal,
          cache: 'no-store',
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success || !result.system) throw new Error(result.error || 'Could not load system health. Please try again.');
        if (!cancelled) setSystem(result.system);
      } catch (cause: unknown) {
        if (!cancelled) setError(!navigator.onLine
          ? 'You are offline. Reconnect, then retry the system health check.'
          : controller.signal.aborted
            ? 'The system health check timed out. Please try again.'
            : cause instanceof Error ? cause.message : 'Could not load system health. Please try again.');
      } finally {
        clearTimeout(timeout);
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; clearTimeout(timeout); controller.abort(); };
  }, [isOperator, reloadKey]);

  if (!isOperator) return null;

  return (
    <section aria-label="System health" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground" role="status">
          {loading ? 'Checking system health...' : system ? 'Last checked ' + formatDateTime(system.generatedAt) : 'System health has not loaded.'}
        </p>
        <Button variant="outline" size="sm" onClick={() => setReloadKey((key) => key + 1)} disabled={loading}>
          <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} aria-hidden="true" />
          {error ? 'Retry system health' : 'Refresh system health'}
        </Button>
      </div>
      {error && <Card role="alert" className="border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
        <p>{error}</p>
        {system && <p>Showing the last successful check. These readings may be out of date.</p>}
      </Card>}
      <SampleDocumentsCard inbox={system?.mail?.operatorInbox ?? null} />
      {system && <div className="space-y-6" aria-busy={loading}>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <StatTile label="Database response" value={`${system.database.pingMs} ms`} hint={`${formatBytes(system.database.sizeBytes)} stored`} />
          <StatTile label="Server uptime" value={formatUptime(system.runtime.uptimeSeconds)} hint={`Node ${system.server.nodeVersion}${system.server.release ? ` · ${system.server.release}` : ''}`} />
          <StatTile label="Memory in use" value={`${system.server.memoryRssMb} MB`} hint={`${system.server.heapUsedMb} MB heap`} />
          <StatTile label="Documents stored" value={formatNumber(system.storage.documents)} hint={formatBytes(system.storage.documentBytes)} />
        </div>

        <Card className="p-4 gap-3">
          <h3 className="text-sm font-medium">Integrations and configuration</h3>
          <ul className="divide-y">
            {system.configuration.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-3 py-2 text-sm">
                <div><div>{c.label}</div><div className="text-xs text-muted-foreground">{c.hint}</div></div>
                <StatusBadge ok={c.ok} okLabel="Configured" badLabel="Not configured" />
              </li>
            ))}
          </ul>
          {!!system.storage.missing && (
            <p className="text-xs text-amber-700 dark:text-amber-400 flex items-start gap-1"><AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden />{formatNumber(system.storage.missing)} document{system.storage.missing === 1 ? ' has' : 's have'} lost {system.storage.missing === 1 ? 'its file' : 'their files'}: uploaded before files were kept permanently. Each shows &quot;upload it again&quot; to its facility and patient.</p>
          )}
        </Card>

        {system.mail && <EmailDeliveryCard initial={system.mail} />}
        <p className="text-xs text-muted-foreground">
          Demo facilities and another copy of the sample tools are under <Link href="/super-admin/demos" className="font-medium text-emerald-700 hover:underline dark:text-emerald-400">Demos</Link> in the menu.
        </p>

        <Card className="p-4 gap-3">
          <div>
            <h3 className="text-sm font-medium">API activity</h3>
            <p className="text-xs text-muted-foreground">Measured in server memory since it last started ({formatDateTime(system.runtime.startedAt)}); it resets when the server restarts or sleeps. Response times are upper bounds of the bucket they fall in.</p>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
            <div><div className="text-xs text-muted-foreground">Requests (last hour)</div><div className="font-semibold tabular-nums">{formatNumber(system.runtime.lastHour.requests)}</div></div>
            <div><div className="text-xs text-muted-foreground">Server errors (last hour)</div><div className="font-semibold tabular-nums">{formatNumber(system.runtime.lastHour.serverErrors)} <span className="text-xs font-normal text-muted-foreground">({(system.runtime.lastHour.serverErrorRate * 100).toFixed(1)}%)</span></div></div>
            <div><div className="text-xs text-muted-foreground">Typical response (p50 / p95)</div><div className="font-semibold tabular-nums">{latency(system.runtime.lastHour.p50)} / {latency(system.runtime.lastHour.p95)}</div></div>
            <div><div className="text-xs text-muted-foreground">Requests since start</div><div className="font-semibold tabular-nums">{formatNumber(system.runtime.sinceStart.requests)}</div></div>
          </div>
          <ChartBoard scope="system-performance" label="Filter system charts" items={[{
            id: 'requests', title: "Requests per minute (last hour)", category: 'API activity', score: system.runtime.lastHour.requests, content: (<TimeSeriesChart
              title="Requests per minute (last hour)"
              points={system.runtime.lastHour.perMinute.map((m) => ({ date: m.minute, value: m.requests }))}
              label={(k) => formatTime(k)}
              period="in the last hour"
            />)
          },
          { id: 'busiest', title: "Busiest endpoints", category: 'API activity', score: system.runtime.sinceStart.requests, content: (<BarList title="Busiest endpoints" rows={system.runtime.busiestRoutes.map((r) => ({ label: r.route, value: r.requests }))} empty="No requests recorded yet." />) },
          { id: 'slowest', title: "Slowest endpoints (avg)", category: 'Performance', score: system.runtime.slowestRoutes.length, content: (<BarList title="Slowest endpoints (avg)" format={(n) => `${n} ms`} rows={system.runtime.slowestRoutes.map((r) => ({ label: r.route, value: Math.round(r.avgMs) }))} empty="Not enough requests to judge yet." />) },
          { id: 'errors', title: "Endpoints with server errors", category: 'Server errors', score: system.runtime.lastHour.serverErrors, content: (<BarList title="Endpoints with server errors" rows={system.runtime.erroringRoutes.map((r) => ({ label: r.route, value: r.errors }))} empty="No server errors since start." />) }]} />
        </Card>

        <Card className="p-4 gap-3">
          <h3 className="text-sm font-medium">Database</h3>
          <p className="text-xs text-muted-foreground">{system.database.migrationsApplied} migrations applied; latest {system.database.latestMigration ?? '-'}. Totals: {formatNumber(system.database.totals.facilities)} facilities, {formatNumber(system.database.totals.users)} users, {formatNumber(system.database.totals.patients)} patients, {formatNumber(system.database.totals.consultations)} consultations, {formatNumber(system.database.totals.auditEntries)} audit entries.</p>
          <ChartBoard scope="system-database" label="Database charts" layout="list" controls={false} items={[{ id: 'tables', title: "Largest tables (size)", category: 'Database', score: system.database.largestTables.length, content: (<BarList title="Largest tables (size)" rows={system.database.largestTables.map((t) => ({ label: t.name, value: t.bytes, note: `~${formatNumber(t.rows)} rows` }))} format={formatBytes} />) }]} />
        </Card>
      </div>}
    </section>
  );
}
