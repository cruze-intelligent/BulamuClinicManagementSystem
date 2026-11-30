const summary = { requests: 12, serverErrors: 0, clientErrors: 0, serverErrorRate: 0, p50: { ms: 50, overflow: false }, p95: { ms: 100, overflow: false } };

export const systemReport = {
  generatedAt: '2026-11-30T12:00:00Z',
  server: { nodeVersion: '22.19.0', environment: 'test', release: 'test-release', memoryRssMb: 90, heapUsedMb: 40 },
  database: { pingMs: 25, sizeBytes: 1024, migrationsApplied: 10, latestMigration: 'test_migration', largestTables: [], totals: { facilities: 1, users: 2, patients: 3, consultations: 4, auditEntries: 5 } },
  storage: { documents: 2, documentBytes: 512, persistent: true, missing: 0 },
  configuration: [{ key: 'documents', label: 'Durable document storage', ok: true, hint: 'Files survive restarts' }],
  runtime: { startedAt: '2026-11-30T11:00:00Z', uptimeSeconds: 3600, sinceStart: summary, lastHour: { ...summary, perMinute: [] }, busiestRoutes: [], slowestRoutes: [], erroringRoutes: [] },
  mail: { configured: true, mode: 'test', route: 'test', relayUrl: '', operatorInbox: 'operator@example.test', recent: [], recentSent: 0, recentFailed: 0 },
};
