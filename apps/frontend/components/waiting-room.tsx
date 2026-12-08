'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Clock, LogIn, RefreshCw, Search, UserPlus } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import {
  createAppointmentOffline, flushSyncQueue, getCurrentClinicId, getCurrentUser, listLocalAppointments, listLocalPatients, subscribeToLocalChanges,
  updateAppointmentOffline, type LocalAppointment, type LocalPatient,
} from '@/lib/local-first';
import { expectedToday, steppedOut, waitingQueue, waitingText } from '@/lib/queue';
import { patientIdText } from '@/lib/patient-id';
import { useAuth } from '@/lib/useAuth';
import { formatTime, serverNow, serverNowIso } from '@/lib/time';
import { activeDepartments, defaultDepartmentId, departmentName, knownDepartments, myDepartmentIds, type Department } from '@/lib/departments';

const ALL = 'all';
const ALL_VISITS = 'all-visits';
const WALK_INS = 'walk-ins';
const BOOKINGS = 'bookings';
const UNIT_KEY = 'waitingRoomUnit';

function rememberedUnit(units: Department[], mine: string[]): string {
  try {
    const saved = localStorage.getItem(UNIT_KEY);
    if (saved === ALL || (saved && units.some((u) => u.id === saved))) return saved;
  } catch {
    // Storage blocked: fall through to the person's own unit.
  }
  return units.find((u) => mine.includes(u.id))?.id ?? ALL;
}

/**
 * Today's waiting room: patients are seen in the order they arrived. Reception
 * checks booked patients in as they arrive and adds walk-ins; clinicians take
 * the next patient from the top. A facility with units (General OPD,
 * Dentistry...) has a queue for each; staff see their own unit's first.
 * Works offline, like the rest of the visit.
 */
export function WaitingRoom() {
  const { hasRole } = useAuth();
  const canSee = hasRole('DOCTOR', 'NURSE', 'ADMIN');
  const canReceive = hasRole('STAFF', 'NURSE', 'DOCTOR', 'ADMIN');
  const [appointments, setAppointments] = useState<LocalAppointment[]>([]);
  const [patients, setPatients] = useState<LocalPatient[]>([]);
  const [units, setUnits] = useState<Department[]>([]);
  const [allUnits, setAllUnits] = useState<Department[]>([]);
  const [unit, setUnit] = useState(ALL);
  const [walkIn, setWalkIn] = useState('');
  const [walkInUnit, setWalkInUnit] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [visitType, setVisitType] = useState(ALL_VISITS);
  const [busy, setBusy] = useState(false);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [problem, setProblem] = useState('');
  const [syncNotice, setSyncNotice] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const [finishing, setFinishing] = useState<string | null>(null);
  const [now, setNow] = useState(() => serverNow());

  const load = async () => {
    const clinicId = getCurrentClinicId();
    if (!clinicId) return;
    const [a, p] = await Promise.all([listLocalAppointments(clinicId), listLocalPatients(clinicId)]);
    setAppointments(a);
    setPatients(p);
    setNow(serverNow());
  };

  const loadUnits = () => {
    const clinicId = getCurrentClinicId();
    const active = activeDepartments(clinicId);
    setUnits(active);
    setAllUnits(knownDepartments(clinicId));
    setUnit((current) => (current === ALL || active.some((u) => u.id === current) ? rememberedUnit(active, myDepartmentIds()) : ALL));
  };

  useEffect(() => {
    void load();
    loadUnits();
    const unsubscribe = subscribeToLocalChanges(load);
    window.addEventListener('bulamu:departments', loadUnits);
    // Waiting times move on by themselves.
    const timer = setInterval(() => setNow(serverNow()), 60_000);
    return () => { unsubscribe(); window.removeEventListener('bulamu:departments', loadUnits); clearInterval(timer); };
  }, []);

  const chooseUnit = (id: string) => {
    setUnit(id);
    try { localStorage.setItem(UNIT_KEY, id); } catch { /* remembered for this visit only */ }
  };

  const hasUnits = units.length > 0;
  const inUnit = (a: LocalAppointment) => !hasUnits || unit === ALL || a.departmentId === unit;
  const byId = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients]);
  const everyone = waitingQueue(appointments, now);
  const nameOf = (a: LocalAppointment) => a.patient?.name ?? byId.get(a.patientId)?.name ?? 'Patient';
  const idOf = (a: LocalAppointment) => patientIdText(byId.get(a.patientId)?.patientNumber);
  const unitOf = (a: LocalAppointment) => departmentName(allUnits, a.departmentId);
  const matchesFilters = (a: LocalAppointment) => {
    if (!inUnit(a)) return false;
    if (visitType === WALK_INS && !/^walk-in$/i.test(a.notes?.trim() ?? '')) return false;
    if (visitType === BOOKINGS && /^walk-in$/i.test(a.notes?.trim() ?? '')) return false;
    const query = searchTerm.trim().toLocaleLowerCase();
    if (!query) return true;
    return [nameOf(a), idOf(a), byId.get(a.patientId)?.phone, a.notes, unitOf(a)]
      .some((value) => value?.toLocaleLowerCase().includes(query));
  };
  const queue = everyone.filter(matchesFilters);
  const expected = expectedToday(appointments, now).filter(matchesFilters);
  const away = steppedOut(appointments, now).filter(matchesFilters);
  // Those stepped out are still here today: never added a second time.
  const waitingIds = new Set([...everyone, ...steppedOut(appointments, now)].map((a) => a.patientId));
  const waitingIn = (id: string) => everyone.filter((a) => a.departmentId === id).length;
  const walkInUnitId = walkInUnit || (unit !== ALL ? unit : defaultDepartmentId(units));
  const unitHere = unit === ALL ? null : units.find((u) => u.id === unit);
  const pendingQueueChanges = appointments.filter((appointment) => appointment.syncStatus === 'pending').length;

  const retryQueueSync = async () => {
    const clinicId = getCurrentClinicId();
    if (!clinicId) return;
    setSyncingQueue(true);
    setProblem('');
    setSyncNotice('');
    try {
      await flushSyncQueue();
      const refreshed = await listLocalAppointments(clinicId);
      setAppointments(refreshed);
      const remaining = refreshed.filter((appointment) => appointment.syncStatus === 'pending').length;
      setSyncNotice(remaining
        ? `${remaining} waiting-list change${remaining === 1 ? ' is' : 's are'} still pending. Keep Bulamu open while it reconnects, or open Sync activity for details.`
        : 'Waiting-list changes synced.');
    } catch (error: any) {
      setProblem(error.message || 'Waiting-list changes are still saved on this device. Try syncing again when connected.');
    } finally {
      setSyncingQueue(false);
    }
  };

  const checkIn = async (appointment: LocalAppointment) => {
    setProblem('');
    try {
      await updateAppointmentOffline(appointment, {
        checkedInAt: serverNowIso(),
        // Booked without a unit: they wait in the one on screen, or the usual one.
        ...(hasUnits && !appointment.departmentId ? { departmentId: (unit !== ALL ? unit : defaultDepartmentId(units)) || null } : {}),
      });
    } catch (error: any) {
      setProblem(error.message);
    }
  };

  const change = async (appointment: LocalAppointment, update: Partial<Pick<LocalAppointment, 'awayAt' | 'checkedInAt' | 'status'>>): Promise<boolean> => {
    setProblem('');
    setSyncNotice('');
    try {
      await updateAppointmentOffline(appointment, update);
      return true;
    } catch (error: any) {
      setProblem(error.message);
      return false;
    }
  };
  // Stepped out (to the pharmacy, to eat...): off the queue, back in their place when they return.
  const stepOut = (a: LocalAppointment) => change(a, { awayAt: serverNowIso() });
  const comeBack = (a: LocalAppointment) => change(a, { awayAt: null });
  // Left, or will not wait: off the queue. Their booking stays open, to check them in again later or another day.
  const remove = async (a: LocalAppointment) => {
    if (await change(a, { checkedInAt: null, awayAt: null })) setRemoving(null);
  };
  // A test-only arrival can be completed without inventing a diagnosis or
  // creating a consultation. The appointment and any lab/imaging records stay.
  const finishTestOnlyVisit = async (a: LocalAppointment) => {
    if (await change(a, { status: 'COMPLETED', awayAt: null })) setFinishing(null);
  };

  // Sent to the wrong queue: moved, keeping their place by arrival time.
  const moveTo = async (appointment: LocalAppointment, departmentId: string) => {
    if (!departmentId || departmentId === appointment.departmentId) return;
    setProblem('');
    try {
      await updateAppointmentOffline(appointment, { departmentId });
    } catch (error: any) {
      setProblem(error.message);
    }
  };

  const addWalkIn = async (event: React.FormEvent) => {
    event.preventDefault();
    const patient = byId.get(walkIn);
    if (!patient) return setProblem('Choose the patient who has arrived');
    if (waitingIds.has(patient.id)) return setProblem(`${patient.name} is already waiting`);
    if (hasUnits && !walkInUnitId) return setProblem('Choose the unit the patient is here for');
    setBusy(true);
    setProblem('');
    try {
      const user = getCurrentUser();
      const arrived = serverNow();
      await createAppointmentOffline({
        patientId: patient.id, doctorId: user.id || '', clinicId: patient.clinicId, date: arrived.toISOString(),
        time: formatTime(arrived), notes: 'Walk-in',
        patientName: patient.name, doctorName: user.name, checkedInAt: arrived.toISOString(),
        departmentId: hasUnits ? walkInUnitId : null,
      });
      setWalkIn('');
      setWalkInUnit('');
    } catch (error: any) {
      setProblem(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mb-6 p-5" data-testid="waiting-room">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Clock className="size-5 text-emerald-700" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Waiting room{unitHere ? ` - ${unitHere.name}` : ''} ({queue.length})
          </h2>
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400">First arrived, first seen. Waiting entries expire after 24 hours; patient and test records are kept.</p>
      </div>

      {hasUnits && (
        <div className="mt-4">
          {units.length > 4 ? (
            <div className="max-w-sm">
              <Label htmlFor="waiting-room-unit">Filter by unit</Label>
              <Select id="waiting-room-unit" className="mt-1" value={unit} onChange={(e) => chooseUnit(e.target.value)}>
                <option value={ALL}>All units ({everyone.length})</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.name} ({waitingIn(u.id)})</option>)}
              </Select>
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by unit">
              {[{ id: ALL, name: 'All units', count: everyone.length }, ...units.map((u) => ({ id: u.id, name: u.name, count: waitingIn(u.id) }))].map((u) => (
                <button
                  key={u.id}
                  type="button"
                  aria-pressed={unit === u.id}
                  onClick={() => chooseUnit(u.id)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${unit === u.id ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-300 text-slate-700 hover:border-emerald-600 dark:border-slate-700 dark:text-slate-300'}`}
                >
                  {u.name} <span className={unit === u.id ? 'text-emerald-100' : 'text-slate-500'}>{u.count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <form
        role="search"
        aria-label="Search and filter waiting list"
        className="mt-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-[minmax(12rem,1fr)_minmax(10rem,0.55fr)_auto] sm:items-end dark:border-slate-800 dark:bg-slate-900/50"
        onSubmit={(event) => { event.preventDefault(); setSearchTerm(searchInput.trim()); }}
      >
        <div>
          <Label htmlFor="waiting-room-search">Search patients</Label>
          <Input
            id="waiting-room-search"
            type="search"
            className="mt-1 bg-white dark:bg-slate-950"
            placeholder="Name, patient ID or phone"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="waiting-room-visit-filter">Filter arrivals</Label>
          <Select id="waiting-room-visit-filter" className="mt-1 bg-white dark:bg-slate-950" value={visitType} onChange={(event) => setVisitType(event.target.value)}>
            <option value={ALL_VISITS}>All arrivals</option>
            <option value={WALK_INS}>Walk-ins only</option>
            <option value={BOOKINGS}>Booked visits only</option>
          </Select>
        </div>
        <Button type="submit" className="w-full sm:w-auto">
          <Search className="size-4" aria-hidden="true" />Search
        </Button>
        {(searchInput || searchTerm || visitType !== ALL_VISITS) && (
          <button
            type="button"
            className="text-left text-sm font-medium text-emerald-800 underline sm:col-span-3 dark:text-emerald-300"
            onClick={() => { setSearchInput(''); setSearchTerm(''); setVisitType(ALL_VISITS); }}
          >
            Clear search and filters
          </button>
        )}
      </form>

      {pendingQueueChanges > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-950 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-100">
          <p>
            {pendingQueueChanges} waiting-list change{pendingQueueChanges === 1 ? '' : 's'} not yet confirmed by Bulamu. They remain saved on this device.
          </p>
          <Button type="button" size="sm" variant="outline" disabled={syncingQueue} onClick={() => void retryQueueSync()}>
            <RefreshCw className={`size-4 ${syncingQueue ? 'animate-spin' : ''}`} aria-hidden="true" />
            {syncingQueue ? 'Syncing...' : 'Sync queue updates'}
          </Button>
        </div>
      )}

      {queue.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
          {everyone.length === 0
            ? `Nobody is waiting${unitHere ? ` in ${unitHere.name}` : ''}. Check patients in as they arrive${canReceive ? ', or add a walk-in below' : ''}.`
            : 'No waiting patients match these filters. Clear the search or choose different filters.'}
        </p>
      ) : (
        <ol className="mt-3 space-y-2">
          {queue.map((a, i) => (
            <li key={a.id} className={`flex flex-wrap items-center gap-3 rounded-md border p-3 ${i === 0 ? 'border-emerald-300 bg-emerald-50 dark:border-emerald-800 dark:bg-emerald-950/30' : 'border-slate-200 dark:border-slate-800'}`}>
              <span className={`flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${i === 0 ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>{i + 1}</span>
              <div className="min-w-0 flex-1 basis-[12rem]">
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  {nameOf(a)} {idOf(a) && <span className="ml-1 font-mono text-xs font-normal text-slate-500">ID {idOf(a)}</span>}
                  {i === 0 && <span className="ml-2 rounded-full bg-emerald-700 px-2 py-0.5 text-[11px] font-semibold text-white">Next</span>}
                </p>
                {a.syncStatus === 'pending' && (
                  <p role="status" className="mt-1 text-xs font-medium text-blue-800 dark:text-blue-300">Waiting-list change pending sync</p>
                )}
                {a.syncStatus === 'failed' && (
                  <p className="mt-1 text-xs font-medium text-rose-800 dark:text-rose-300">
                    This appointment change was not saved to the facility. <Link href="/sync-activity" className="underline">Review sync details</Link>.
                  </p>
                )}
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {waitingText(a.checkedInAt!, now)}
                  {hasUnits && unit === ALL ? ` - ${unitOf(a) ?? 'No unit given'}` : ''}
                  {a.notes ? ` - ${a.notes}` : ''}
                </p>
              </div>
              {hasUnits && canReceive && (
                <div>
                  <Label htmlFor={`move-${a.id}`} className="sr-only">Send {nameOf(a)} to another unit</Label>
                  <Select id={`move-${a.id}`} className="h-8 py-0 text-xs" value="" onChange={(e) => void moveTo(a, e.target.value)}>
                    <option value="">Send to...</option>
                    {units.filter((u) => u.id !== a.departmentId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </Select>
                </div>
              )}
              {canReceive && (
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" className="h-8 px-2 text-xs" onClick={() => void stepOut(a)} aria-label={`${nameOf(a)} stepped out`}>Step out</Button>
                  <Button size="sm" variant="ghost" className="h-8 px-2 text-xs text-rose-700 hover:text-rose-800 dark:text-rose-400" onClick={() => setRemoving(a.id)} aria-label={`Remove ${nameOf(a)} from the queue`}>Remove</Button>
                  <Button size="sm" variant="outline" className="h-8 px-2 text-xs" onClick={() => setFinishing(a.id)} aria-label={`Finish test-only visit for ${nameOf(a)}`}>Finish visit</Button>
                </div>
              )}
              {canSee && (
                <Link href={`/consultations/record?appointmentId=${a.id}&patientId=${a.patientId}`}>
                  <Button size="sm" variant={i === 0 ? 'default' : 'outline'}>Start visit</Button>
                </Link>
              )}
              {removing === a.id && (
                <div role="alertdialog" aria-label={`Remove ${nameOf(a)} from the queue`} className="flex w-full flex-wrap items-center gap-2 rounded-md bg-rose-50 p-2 text-sm text-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
                  <span className="flex-1">Remove {nameOf(a)} from the queue? Their booking stays open, so they can be checked in again later or on another day.</span>
                  <Button size="sm" variant="destructive" onClick={() => void remove(a)}>Remove</Button>
                  <Button size="sm" variant="outline" onClick={() => setRemoving(null)}>Keep waiting</Button>
                </div>
              )}
              {finishing === a.id && (
                <div role="alertdialog" aria-label={`Finish test-only visit for ${nameOf(a)}`} className="flex w-full flex-wrap items-center gap-2 rounded-md bg-emerald-50 p-2 text-sm text-emerald-950 dark:bg-emerald-950/40 dark:text-emerald-100">
                  <span className="flex-1">
                    Finish {nameOf(a)}&apos;s test-only visit and remove them from the waiting list? Their patient, lab and scan records stay saved. No diagnosis or consultation note will be added.
                  </span>
                  <Button size="sm" onClick={() => void finishTestOnlyVisit(a)}>Finish visit</Button>
                  <Button size="sm" variant="outline" onClick={() => setFinishing(null)}>Keep waiting</Button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      {away.length > 0 && (
        <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800" data-testid="stepped-out">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Stepped out ({away.length})</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Not called while away. They go back to their place, by arrival time, when they return.</p>
          <ul className="mt-2 space-y-1.5">
            {away.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {nameOf(a)} <span className="text-xs text-slate-500">arrived {formatTime(a.checkedInAt!)}, stepped out {formatTime(a.awayAt!)}{hasUnits && unit === ALL && unitOf(a) ? ` - ${unitOf(a)}` : ''}</span>
                </span>
                {canReceive && (
                  <span className="flex gap-1">
                    <Button size="sm" variant="outline" onClick={() => void comeBack(a)} aria-label={`${nameOf(a)} is back`}>Back</Button>
                    <Button size="sm" variant="ghost" className="text-rose-700 dark:text-rose-400" onClick={() => void remove(a)} aria-label={`${nameOf(a)} left - remove from the queue`}>Left - remove</Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {canReceive && expected.length > 0 && (
        <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Booked for today, not arrived yet</p>
          <ul className="mt-2 space-y-1.5">
            {expected.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {nameOf(a)} <span className="text-xs text-slate-500">at {a.time}{hasUnits && unit === ALL && unitOf(a) ? ` - ${unitOf(a)}` : ''}</span>
                </span>
                <Button size="sm" variant="outline" onClick={() => checkIn(a)}><LogIn className="size-4" aria-hidden="true" /> Check in</Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {canReceive && (
        <form onSubmit={addWalkIn} className="mt-4 flex flex-wrap items-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
          <div className="min-w-[14rem] flex-1">
            <Label htmlFor="walk-in" className="text-sm">Add a walk-in to the queue</Label>
            <Select id="walk-in" className="mt-1" value={walkIn} onChange={(e) => setWalkIn(e.target.value)}>
              <option value="">Choose the patient (register new patients first)</option>
              {patients.filter((p) => !waitingIds.has(p.id)).map((p) => (
                <option key={p.id} value={p.id}>{p.name}{patientIdText(p.patientNumber) ? ` - ID ${patientIdText(p.patientNumber)}` : ''} - {p.phone}</option>
              ))}
            </Select>
          </div>
          {hasUnits && (
            <div className="min-w-[10rem]">
              <Label htmlFor="walk-in-unit" className="text-sm">Unit</Label>
              <Select id="walk-in-unit" className="mt-1" value={walkInUnitId} onChange={(e) => setWalkInUnit(e.target.value)}>
                <option value="">Choose the unit</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </Select>
            </div>
          )}
          <Button type="submit" variant="outline" disabled={busy}><UserPlus className="size-4" aria-hidden="true" /> {busy ? 'Adding...' : 'Add to queue'}</Button>
        </form>
      )}
      {problem && <p role="alert" className="mt-2 text-sm text-rose-700 dark:text-rose-400">{problem}</p>}
      {syncNotice && <p role="status" className="mt-2 text-sm text-slate-600 dark:text-slate-300">{syncNotice}</p>}
    </Card>
  );
}
