'use client';

import { authStorage } from '@/lib/session-storage';
import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowLeft, Printer } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/lib/useAuth';
import { openPdfWithAuth } from '@/lib/download';
import { facilityTypeLabel } from '@/lib/facility-types';
import {
  ANAESTHESIA_TYPES, DISCHARGE_OUTCOMES, KIND_LABEL, NOTE_KINDS, VITAL_FIELDS, abnormalVitals, structuredFields, structuredProblem, structuredTitle, vitalsText,
} from '@/lib/wards';
import { formatDayTime } from '@/lib/time';
import { DraftNote } from '@/components/draft-note';
import { useDraft } from '@/lib/drafts';
import { DiagnosisPicker } from '@/components/diagnosis-picker';
import { diagnosesToPayload, diagnosisProblems, diagnosisToDraft, emptyDiagnosis, type DiagnosisDraft, type DiagnosisView } from '@/lib/diagnosis';
import { ChartControls, ChartPin } from '@/components/chart-controls';
import { selectCharts, useChartView } from '@/lib/chart-view';

const EMPTY_DISCHARGE = {
  outcome: 'RECOVERED', dischargeDiagnosis: '', dischargeIcd10Code: '', dischargeSummary: '', followUpInstructions: '',
  toClinicId: '', urgency: 'URGENT', consentConfirmed: false,
};
const EMPTY_MEDICATION = { medication: '', medicineId: '', strength: '', dose: '', route: '', frequency: '', duration: '', instructions: '' };
const EMPTY_IMAGING = { modality: 'XRAY', clinicalInfo: '', urgent: false };
type StockItem = { id: string; name: string; unit: string; price: number };
type LabPriceOption = { id: string; name: string; price: number };
type ImagingPriceOption = { id: string; name: string; price: number };
type WardLabTest = { id: string; testName: string; results: string; status: string; createdAt: string; verifiedAt: string | null };
type WardImagingRequest = { id: string; modality: string; examination: string; clinicalInfo: string | null; urgent: boolean; status: string; createdAt: string; findings: string | null; impression: string | null; reportedAt: string | null; reportedBy: string | null; cancelReason: string | null };
type WardView = { id: string; name: string; beds: number; occupied: number; isActive: boolean };
type ClinicView = { id: string; name: string; facilityType: string };
type MedicationAdministrationView = {
  id: string; administeredAt: string; status: string; doseGiven: string | null; routeGiven: string | null;
  givenByName: string; note: string | null;
};
type InpatientOrderView = {
  id: string; medication: string; strength: string | null; dose: string; route: string | null;
  frequency: string; duration: string | null; instructions: string | null; createdAt: string;
  prescribedByName: string; status: string; stoppedAt: string | null; stopReason: string | null;
  administrations: MedicationAdministrationView[];
};
type AdmissionNoteView = {
  id: string; kind: string; createdAt: string; authorName: string; note: string | null;
  vitals: Record<string, number> | null; details?: Record<string, string> | null;
};
type AdmissionView = {
  status: string; reason: string; admissionIcd10Code: string | null; diagnoses: DiagnosisView[] | null;
  patient: { id: string; name: string; sexAge: string; allergies: string };
  ward: { id: string; name: string }; bed: string | null; daysAdmitted: number; admittedAt: string;
  admittedBy: { name: string }; attendingDoctor: { name: string } | null; outcomeLabel: string | null;
  dischargedAt: string | null; dischargedBy: { name: string } | null;
  referral: { id: string; toClinic: { name: string } } | null;
  dischargeDiagnosis: string | null; dischargeIcd10Code: string | null; dischargeSummary: string | null;
  followUpInstructions: string | null; labTests: WardLabTest[]; imagingRequests: WardImagingRequest[]; medicationOrders: InpatientOrderView[];
  notes: AdmissionNoteView[];
};

const API = process.env.NEXT_PUBLIC_API_URL;
const authHeaders = () => ({ Authorization: `Bearer ${authStorage().getItem('token')}` });
const when = (iso: string) => formatDayTime(iso);

export default function AdmissionPage() {
  return (
    <Suspense fallback={<div className="p-8">Loading...</div>}>
      <AdmissionChart />
    </Suspense>
  );
}

function AdmissionChart() {
  const id = useSearchParams().get('id') || '';
  const noteCharts = useChartView(`admission-notes:${id}`);
  const medicationCharts = useChartView('nursing-medications');
  const { user, hasRole } = useAuth();
  const role = user?.role as string | undefined;
  const canDischarge = hasRole('DOCTOR', 'ADMIN');
  const canPrescribe = hasRole('DOCTOR', 'ADMIN');

  const [admission, setAdmission] = useState<AdmissionView | null>(null);
  const [wards, setWards] = useState<WardView[]>([]);
  const [clinics, setClinics] = useState<ClinicView[]>([]);
  const [stockItems, setStockItems] = useState<StockItem[]>([]);
  const [labPrices, setLabPrices] = useState<LabPriceOption[]>([]);
  const [labPriceId, setLabPriceId] = useState('');
  const [showLabRequest, setShowLabRequest] = useState(false);
  const [imagingPrices, setImagingPrices] = useState<ImagingPriceOption[]>([]);
  const [imagingPriceId, setImagingPriceId] = useState('');
  const [imaging, setImaging] = useState(EMPTY_IMAGING);
  const [showImagingRequest, setShowImagingRequest] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState<{ kind: string; note: string; vitals: Record<string, string>; details: Record<string, string> }>({ kind: 'OBSERVATION', note: '', vitals: {}, details: {} });
  const [noteProblem, setNoteProblem] = useState('');
  const [panel, setPanel] = useState<'none' | 'transfer' | 'discharge'>('none');
  const [transfer, setTransfer] = useState({ wardId: '', bed: '', note: '' });
  const [discharge, setDischarge] = useState(EMPTY_DISCHARGE);
  const [busy, setBusy] = useState(false);
  // The working diagnosis, changed on a ward round.
  const [dxOpen, setDxOpen] = useState(false);
  const [dx, setDx] = useState<DiagnosisDraft[]>([emptyDiagnosis()]);
  const [dxTried, setDxTried] = useState(false);
  const [showMedication, setShowMedication] = useState(false);
  const [medication, setMedication] = useState(EMPTY_MEDICATION);

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await fetch(`${API}/admissions/${id}`, { headers: authHeaders() });
      const data = await res.json() as { success: boolean; error?: string; admission?: AdmissionView };
      if (!data.success) return setError(data.error || 'Admission not found');
      setError('');
      setAdmission(data.admission ?? null);
    } catch {
      setError(navigator.onLine ? 'Could not load this admission - please try again.' : 'You are offline. The ward chart needs an internet connection - it will load when it returns.');
    }
  }, [id]);

  useEffect(() => {
    load();
    if (canPrescribe) fetch(`${API}/nursing/stock-items`, { headers: authHeaders() }).then((r) => r.json()).then((d) => d.success && setStockItems(d.medicines)).catch(() => {});
    if (canPrescribe && id) fetch(`${API}/admissions/${id}/lab-test-options`, { headers: authHeaders() }).then((r) => r.json()).then((d) => d.success && setLabPrices(d.tests)).catch(() => {});
    if (canPrescribe && id) fetch(`${API}/admissions/${id}/imaging-options`, { headers: authHeaders() }).then((r) => r.json()).then((d) => d.success && setImagingPrices(d.examinations)).catch(() => {});
    fetch(`${API}/wards`, { headers: authHeaders() }).then((r) => r.json()).then((d: { success: boolean; wards?: WardView[] }) => {
      if (d.success) setWards((d.wards ?? []).filter((w) => w.isActive));
    }).catch(() => {});
    fetch(`${API}/clinics`, { headers: authHeaders() }).then((r) => r.json()).then((d: { success: boolean; clinics?: ClinicView[] }) => {
      if (d.success) setClinics((d.clinics ?? []).filter((c) => c.id !== user?.clinicId));
    }).catch(() => {});
    window.addEventListener('online', load);
    return () => window.removeEventListener('online', load);
  }, [load, id, user?.clinicId, canPrescribe]);

  const send = async (url: string, body: unknown) => {
    setBusy(true);
    try {
      const res = await fetch(`${API}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify(body) });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Something went wrong');
      await load();
      return true;
    } catch (e: unknown) {
      alert(e instanceof Error ? e.message : 'Something went wrong');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const fields = structuredFields(note.kind);
    if (fields) {
      const problem = structuredProblem(note.kind, note.details);
      setNoteProblem(problem ?? '');
      if (problem) return;
      const ok = await send(`/admissions/${id}/notes`, { kind: note.kind, details: note.details });
      if (ok) { noteDraft.discard(); setNote({ kind: note.kind, note: '', vitals: {}, details: {} }); }
      return;
    }
    const vitals = Object.fromEntries(Object.entries(note.vitals).filter(([, v]) => v !== ''));
    const ok = await send(`/admissions/${id}/notes`, { kind: note.kind, note: note.note || undefined, vitals: Object.keys(vitals).length ? vitals : undefined });
    if (ok) { noteDraft.discard(); setNote({ kind: note.kind, note: '', vitals: {}, details: {} }); }
  };

  const doTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await send(`/admissions/${id}/transfer`, { ...transfer, bed: transfer.bed || undefined })) setPanel('none');
  };

  /** The diagnoses on the chart now: the working ones, or what the patient was admitted with. */
  const currentDiagnoses = (): DiagnosisView[] =>
    Array.isArray(admission?.diagnoses) && admission.diagnoses.length
      ? admission.diagnoses
      : admission ? [{ description: admission.reason, icd10Code: admission.admissionIcd10Code ?? null, type: 'PRIMARY', certainty: 'PROVISIONAL' }] : [];

  const openDiagnosis = () => {
    setDx(currentDiagnoses().map(diagnosisToDraft));
    setDxTried(false);
    setDxOpen(true);
  };

  const saveDiagnosis = async () => {
    setDxTried(true);
    if (diagnosisProblems(dx).length) return;
    setBusy(true);
    try {
      const res = await fetch(`${API}/admissions/${id}/diagnoses`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ diagnoses: diagnosesToPayload(dx) }) });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'The diagnosis could not be saved');
      setDxOpen(false);
      await load();
    } catch (e: unknown) {
      alert(navigator.onLine ? (e instanceof Error ? e.message : 'The diagnosis could not be saved') : 'You are offline - the diagnosis is saved when the connection returns. Keep this page open.');
    } finally {
      setBusy(false);
    }
  };

  const addMedicationOrder = async (event: React.FormEvent) => {
    event.preventDefault();
    if (await send(`/admissions/${id}/medication-orders`, medication)) {
      setMedication(EMPTY_MEDICATION);
      setShowMedication(false);
    }
  };

  const requestLabTest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!labPriceId) return;
    if (await send(`/admissions/${id}/lab-tests`, { servicePriceId: labPriceId })) {
      setLabPriceId('');
      setShowLabRequest(false);
    }
  };

  const requestImaging = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!imagingPriceId) return;
    if (await send(`/admissions/${id}/imaging`, { servicePriceId: imagingPriceId, ...imaging })) {
      setImagingPriceId('');
      setImaging(EMPTY_IMAGING);
      setShowImagingRequest(false);
    }
  };

  const stopMedicationOrder = async (order: InpatientOrderView) => {
    const reason = window.prompt(`Stop ${order.medication}? Optional reason for the chart:`);
    if (reason === null) return;
    await send(`/admissions/${id}/medication-orders/${order.id}/stop`, { reason: reason || undefined });
  };

  const openDischarge = () => {
    // The final diagnosis starts from the working one; the clinician confirms or changes it.
    const primary = currentDiagnoses().find((d) => d.type === 'PRIMARY');
    if (primary) setDischarge((d) => (d.dischargeDiagnosis ? d : { ...d, dischargeDiagnosis: primary.description, dischargeIcd10Code: primary.icd10Code ?? '' }));
    setPanel(panel === 'discharge' ? 'none' : 'discharge');
  };

  const doDischarge = async (e: React.FormEvent) => {
    e.preventDefault();
    const referred = discharge.outcome === 'REFERRED';
    if (referred && !discharge.consentConfirmed) return alert('Confirm that the patient agreed to the referral and to their details being shared.');
    if (!confirm('Discharge this patient? The record cannot be edited afterwards.')) return;
    const ok = await send(`/admissions/${id}/discharge`, {
      outcome: discharge.outcome,
      dischargeDiagnosis: discharge.dischargeDiagnosis,
      dischargeIcd10Code: discharge.dischargeIcd10Code || undefined,
      dischargeSummary: discharge.dischargeSummary,
      followUpInstructions: discharge.followUpInstructions || undefined,
      referral: referred ? { toClinicId: discharge.toClinicId, urgency: discharge.urgency, consentConfirmed: discharge.consentConfirmed } : undefined,
    });
    if (ok) {
      dischargeDraft.discard();
      setPanel('none');
    }
  };

  // The discharge summary and a chart entry being written are kept as drafts on this device
  // as they are typed (lib/drafts): a refresh, a closed tab or a dropped connection loses nothing.
  const canDraft = !!admission && admission.status === 'ADMITTED';
  const dischargeDraft = useDraft({
    form: 'discharge',
    id: canDraft && canDischarge ? id : null,
    value: discharge,
    isEmpty: (v) => JSON.stringify(v) === JSON.stringify(EMPTY_DISCHARGE),
    label: `Discharge - ${admission?.patient?.name ?? 'patient'}`,
    path: `/wards/admission?id=${id}`,
    onRestore: (v) => { setDischarge(v); setPanel('discharge'); },
  });
  const noteDraft = useDraft({
    form: 'ward-note',
    id: canDraft ? id : null,
    value: note,
    isEmpty: (v) => !v.note.trim() && !Object.values(v.vitals).some(Boolean) && !Object.values(v.details).some((x) => String(x ?? '').trim()),
    label: `Ward chart entry - ${admission?.patient?.name ?? 'patient'}`,
    path: `/wards/admission?id=${id}`,
    onRestore: (v) => setNote(v),
  });

  if (error) return <div className="p-8"><p className="text-rose-700">{error}</p><Link href="/wards" className="text-sm underline">Back to wards</Link></div>;
  if (!admission) return <div className="p-8">Loading...</div>;

  const admitted = admission.status === 'ADMITTED';
  const noAllergies = admission.patient.allergies === 'No known allergies';
  const shownNotes = selectCharts(admission.notes, (entry) => ({ id: entry.id, title: entry.note ?? '', category: KIND_LABEL[entry.kind] ?? entry.kind,
    at: entry.createdAt, activity: [...(entry.vitals ? ['Vitals recorded'] : []), ...(abnormalVitals(entry.vitals).length ? ['Flagged observations'] : []), ...(entry.note ? ['Note recorded'] : [])],
    score: Object.keys(entry.vitals ?? {}).length, search: `${entry.authorName} ${Object.values(entry.details ?? {}).join(' ')}`,
  }), noteCharts.filter, noteCharts.pinned);
  const shownMedications = selectCharts(admission.medicationOrders ?? [], (order) => ({ id: order.id, title: order.medication, category: order.route || 'Route not recorded',
    activity: order.status === 'ACTIVE' ? 'Active' : 'Stopped', at: (order.administrations ?? []).map((entry) => entry.administeredAt).sort().at(-1) ?? order.createdAt,
    score: (order.administrations ?? []).length, search: `${order.prescribedByName} ${order.instructions ?? ''}`,
  }), medicationCharts.filter, medicationCharts.pinned);

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-8 dark:bg-slate-950">
      <div className="mx-auto max-w-4xl space-y-4">
        <Link href="/wards" className="inline-flex items-center gap-1 text-sm text-slate-600 hover:underline dark:text-slate-400"><ArrowLeft className="size-4" aria-hidden="true" /> Wards</Link>

        <Card className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold">
                <Link href={`/patients/view?id=${admission.patient.id}`} className="hover:underline">{admission.patient.name}</Link>
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {[admission.patient.sexAge, `${admission.ward.name}${admission.bed ? `, bed ${admission.bed}` : ''}`, `Day ${admission.daysAdmitted}`].filter(Boolean).join(' · ')}
              </p>
              <p className="mt-1 text-sm">Admitted {when(admission.admittedAt)} by {admission.admittedBy.name}{admission.attendingDoctor ? ` · attending: ${admission.attendingDoctor.name}` : ''}</p>
            </div>
            <span className={`rounded px-2 py-1 text-xs font-semibold ${admitted ? 'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-300' : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>
              {admitted ? 'Admitted' : admission.outcomeLabel}
            </span>
          </div>
          <div className={`mt-3 flex items-start gap-2 rounded-md p-2 text-sm ${noAllergies ? 'bg-slate-100 dark:bg-slate-800' : 'bg-rose-50 font-medium text-rose-800 dark:bg-rose-950/40 dark:text-rose-300'}`}>
            {!noAllergies && <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
            <span>Allergies: {admission.patient.allergies}</span>
          </div>
          <p className="mt-3 text-sm"><span className="text-xs font-medium uppercase text-slate-500">Reason for admission</span><br />{admission.reason}{admission.admissionIcd10Code ? ` (${admission.admissionIcd10Code})` : ''}</p>

          <div className="mt-3 rounded-md border border-slate-200 p-3 dark:border-slate-800" data-testid="working-diagnosis">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium uppercase text-slate-500">{admitted ? 'Diagnosis' : 'Diagnosis during the stay'}</span>
              {admitted && canDischarge && !dxOpen && (
                <Button size="sm" variant="outline" onClick={openDiagnosis}>{Array.isArray(admission.diagnoses) && admission.diagnoses.length ? 'Update diagnosis' : 'Add diagnosis'}</Button>
              )}
            </div>
            {Array.isArray(admission.diagnoses) && admission.diagnoses.length ? (
              <ul className="mt-1 space-y-0.5 text-sm">
                {admission.diagnoses.map((d: DiagnosisView, i: number) => (
                  <li key={i}>
                    <span className={d.type === 'PRIMARY' ? 'font-semibold' : ''}>{d.type === 'PRIMARY' ? 'Primary: ' : 'Also: '}{d.description}</span>
                    {d.icd10Code ? <span className="ml-1 font-mono text-xs text-slate-500">{d.icd10Code}</span> : null}
                    {d.certainty === 'PROVISIONAL' ? <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900 dark:text-amber-200">Suspected</span> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">No diagnosis recorded on a ward round yet{admitted && canDischarge ? ' - add one as it is made, and update it as it changes.' : '.'}</p>
            )}
            {dxOpen && (
              <div className="mt-3 space-y-3">
                <DiagnosisPicker value={dx} onChange={setDx} problems={dxTried ? diagnosisProblems(dx) : []} />
                <p className="text-xs text-slate-500 dark:text-slate-400">Saved in the chart as a ward round entry, with your name and the time.</p>
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void saveDiagnosis()}>{busy ? 'Saving...' : 'Save diagnosis'}</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => setDxOpen(false)}>Cancel</Button>
                </div>
              </div>
            )}
          </div>

          {admitted ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setPanel(panel === 'transfer' ? 'none' : 'transfer')}>Move ward / bed</Button>
              {canDischarge && <Button size="sm" onClick={openDischarge}>Discharge</Button>}
            </div>
          ) : (
            <div className="mt-4 space-y-2 rounded-md border border-slate-200 p-3 text-sm dark:border-slate-800">
              <p><span className="font-medium">Discharged</span> {when(admission.dischargedAt ?? admission.admittedAt)} by {admission.dischargedBy?.name ?? '-'}{admission.referral ? ` · referred to ${admission.referral.toClinic.name}` : ''}</p>
              <p><span className="font-medium">Final diagnosis:</span> {admission.dischargeDiagnosis}{admission.dischargeIcd10Code ? ` (${admission.dischargeIcd10Code})` : ''}</p>
              {admission.dischargeSummary && <p className="whitespace-pre-wrap"><span className="font-medium">Summary:</span> {admission.dischargeSummary}</p>}
              {admission.followUpInstructions && <p className="whitespace-pre-wrap"><span className="font-medium">Follow-up:</span> {admission.followUpInstructions}</p>}
              <div className="flex flex-wrap gap-2 pt-1">
                <Button size="sm" variant="outline" onClick={() => openPdfWithAuth(`${API}/admissions/${id}/discharge-summary`, authStorage().getItem('token'), `discharge-summary-${id.slice(0, 8)}.pdf`).catch((e) => alert(e.message))}>
                  <Printer className="size-4" aria-hidden="true" /> Discharge summary
                </Button>
                {admission.referral && (
                  <Button size="sm" variant="outline" onClick={() => openPdfWithAuth(`${API}/referrals/${admission.referral!.id}/letter`, authStorage().getItem('token'), 'referral.pdf').catch((e) => alert(e.message))}>
                    <Printer className="size-4" aria-hidden="true" /> Referral letter
                  </Button>
                )}
              </div>
            </div>
          )}

          <div className="mt-4 rounded-md border border-slate-200 p-3 dark:border-slate-800" data-testid="inpatient-investigations">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="text-sm font-semibold">Investigations</h2><p className="text-xs text-slate-500">Requests go to the lab or imaging worklist, appear in the continuation notes and are added to the patient bill.</p></div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void load()}>Refresh investigations</Button>
                {admitted && canPrescribe && !showLabRequest && <Button size="sm" variant="outline" onClick={() => setShowLabRequest(true)}>Request lab test</Button>}
                {admitted && canPrescribe && !showImagingRequest && <Button size="sm" variant="outline" onClick={() => setShowImagingRequest(true)}>Request imaging</Button>}
              </div>
            </div>
            {showLabRequest && admitted && canPrescribe && <form onSubmit={requestLabTest} className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
              <div><Label htmlFor="ward-lab-test">Test and price</Label><Select id="ward-lab-test" required value={labPriceId} onChange={(event) => setLabPriceId(event.target.value)}><option value="">Choose from facility price list</option>{labPrices.map((test) => <option key={test.id} value={test.id}>{test.name} · UGX {test.price.toLocaleString()}</option>)}</Select>
                {labPrices.length === 0 && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">No lab tests are priced yet. Ask an administrator to add tests to Bills &amp; Payments → Price list.</p>}
                <p className="mt-1 text-xs text-slate-500">Requesting adds the test to the lab worklist and charges its listed price to the patient bill.</p>
              </div>
              <div className="flex gap-2"><Button type="submit" disabled={busy || !labPriceId || labPrices.length === 0}>{busy ? 'Sending…' : 'Request test'}</Button><Button type="button" variant="outline" disabled={busy} onClick={() => { setShowLabRequest(false); setLabPriceId(''); }}>Cancel</Button></div>
            </form>}
            {showImagingRequest && admitted && canPrescribe && <form onSubmit={requestImaging} className="mt-3 grid gap-3 rounded-md border border-slate-200 p-3 sm:grid-cols-2 dark:border-slate-800">
              <div><Label htmlFor="ward-imaging-exam">Examination and price</Label><Select id="ward-imaging-exam" required value={imagingPriceId} onChange={(event) => setImagingPriceId(event.target.value)}><option value="">Choose from facility price list</option>{imagingPrices.map((exam) => <option key={exam.id} value={exam.id}>{exam.name} · UGX {exam.price.toLocaleString()}</option>)}</Select>
                {imagingPrices.length === 0 && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">No imaging examinations are priced yet. Ask an administrator to add them to Bills &amp; Payments → Price list.</p>}
              </div>
              <div><Label htmlFor="ward-imaging-modality">Imaging type</Label><Select id="ward-imaging-modality" value={imaging.modality} onChange={(event) => setImaging((current) => ({ ...current, modality: event.target.value }))}><option value="XRAY">X-ray</option><option value="ULTRASOUND">Ultrasound</option><option value="CT">CT</option><option value="MRI">MRI</option><option value="MAMMOGRAPHY">Mammography</option><option value="FLUOROSCOPY">Fluoroscopy</option><option value="ECG">ECG</option><option value="OTHER">Other imaging</option></Select></div>
              <div className="sm:col-span-2"><Label htmlFor="ward-imaging-clinical-info">Clinical information (optional)</Label><Textarea id="ward-imaging-clinical-info" rows={2} maxLength={1000} value={imaging.clinicalInfo} onChange={(event) => setImaging((current) => ({ ...current, clinicalInfo: event.target.value }))} placeholder="Reason for imaging or the question to answer" /></div>
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={imaging.urgent} onChange={(event) => setImaging((current) => ({ ...current, urgent: event.target.checked }))} /> Mark as urgent</label>
              <div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={busy || !imagingPriceId || imagingPrices.length === 0}>{busy ? 'Sending…' : 'Request imaging'}</Button><Button type="button" variant="outline" disabled={busy} onClick={() => { setShowImagingRequest(false); setImagingPriceId(''); setImaging(EMPTY_IMAGING); }}>Cancel</Button></div>
              <p className="text-xs text-slate-500 sm:col-span-2">The request appears on the imaging worklist and the patient bill at its listed price. Results are shown here when reported.</p>
            </form>}
            {(admission.labTests ?? []).length === 0 && <p className="mt-3 text-sm text-slate-500">No lab tests requested during this admission.</p>}
            {(admission.labTests ?? []).length > 0 && <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">{admission.labTests.map((test: WardLabTest) => <li key={test.id} className="py-2 first:pt-0 last:pb-0"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">{test.testName}</span><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${test.status === 'COMPLETED' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : test.status === 'CANCELLED' ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'}`}>{test.status === 'COMPLETED' ? (test.verifiedAt ? 'Result verified' : 'Result awaiting review') : test.status === 'CANCELLED' ? 'Cancelled' : 'Pending'}</span></div><p className="text-xs text-slate-500">Requested {when(test.createdAt)}</p>{test.status === 'COMPLETED' && <p className="mt-1 whitespace-pre-wrap text-sm">{test.results}</p>}</li>)}</ul>}
            {(admission.imagingRequests ?? []).length === 0 ? <p className="mt-3 text-sm text-slate-500">No imaging requested during this admission.</p> : <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">{admission.imagingRequests.map((request) => <li key={request.id} className="py-2 first:pt-0 last:pb-0"><div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">{request.examination}{request.urgent ? ' · Urgent' : ''}</span><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${request.status === 'REPORTED' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : request.status === 'CANCELLED' ? 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'}`}>{request.status === 'REPORTED' ? 'Report ready' : request.status === 'CANCELLED' ? 'Cancelled' : 'Pending'}</span></div><p className="text-xs text-slate-500">{request.modality.replace('_', ' ')} · Requested {when(request.createdAt)}{request.reportedBy ? ` · Reported by ${request.reportedBy}` : ''}</p>{request.clinicalInfo && <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Reason: {request.clinicalInfo}</p>}{request.status === 'REPORTED' && <div className="mt-2 space-y-1 text-sm"><p className="whitespace-pre-wrap"><span className="font-medium">Findings:</span> {request.findings}</p><p className="whitespace-pre-wrap"><span className="font-medium">Impression:</span> {request.impression}</p></div>}{request.status === 'CANCELLED' && request.cancelReason && <p className="mt-1 text-sm text-slate-500">Reason cancelled: {request.cancelReason}</p>}</li>)}</ul>}
          </div>
        </Card>

        <Card className="p-5" data-testid="inpatient-medication-chart">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="font-semibold">Ward medication chart</h2><p className="text-xs text-slate-500 dark:text-slate-400">Orders are written and stopped by a doctor or facility admin. Nurses record each treatment in Nursing.</p></div>
            {admitted && canPrescribe && <Button size="sm" onClick={() => setShowMedication((open) => !open)}>{showMedication ? 'Cancel' : 'Add medication order'}</Button>}
          </div>
          {showMedication && admitted && canPrescribe && <form onSubmit={addMedicationOrder} className="mt-4 grid gap-3 rounded-lg border border-slate-200 p-4 sm:grid-cols-2 dark:border-slate-800">
            <div><Label htmlFor="med-order-name">Medicine</Label><Input id="med-order-name" required maxLength={120} value={medication.medication} onChange={(e) => setMedication((m) => ({ ...m, medication: e.target.value }))} placeholder="e.g. Ceftriaxone" /></div>
            <div><Label htmlFor="med-order-stock">Link to stock item (optional)</Label><Select id="med-order-stock" value={medication.medicineId} onChange={(e) => setMedication((m) => ({ ...m, medicineId: e.target.value }))}><option value="">No stock link</option>{stockItems.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.unit} · UGX {Math.round(item.price).toLocaleString()}</option>)}</Select><p className="mt-1 text-xs text-slate-500">For linked orders, nursing records the exact stock units used; only doses marked Given are billed and deducted.</p></div>
            <div><Label htmlFor="med-order-strength">Strength (optional)</Label><Input id="med-order-strength" value={medication.strength} onChange={(e) => setMedication((m) => ({ ...m, strength: e.target.value }))} placeholder="e.g. 1 g vial" /></div>
            <div><Label htmlFor="med-order-dose">Dose</Label><Input id="med-order-dose" required value={medication.dose} onChange={(e) => setMedication((m) => ({ ...m, dose: e.target.value }))} placeholder="e.g. 1 g" /></div>
            <div><Label htmlFor="med-order-route">Route (optional)</Label><Input id="med-order-route" value={medication.route} onChange={(e) => setMedication((m) => ({ ...m, route: e.target.value }))} placeholder="e.g. IV" /></div>
            <div><Label htmlFor="med-order-frequency">Frequency / times</Label><Input id="med-order-frequency" required value={medication.frequency} onChange={(e) => setMedication((m) => ({ ...m, frequency: e.target.value }))} placeholder="e.g. Every 8 hours" /></div>
            <div><Label htmlFor="med-order-duration">Duration (optional)</Label><Input id="med-order-duration" value={medication.duration} onChange={(e) => setMedication((m) => ({ ...m, duration: e.target.value }))} placeholder="e.g. 5 days" /></div>
            <div className="sm:col-span-2"><Label htmlFor="med-order-instructions">Instructions (optional)</Label><Textarea id="med-order-instructions" rows={2} value={medication.instructions} onChange={(e) => setMedication((m) => ({ ...m, instructions: e.target.value }))} placeholder="Additional instructions for nursing staff" /></div>
            <p className="sm:col-span-2 text-xs text-slate-500">The order records the ward-round decision and alerts nursing staff. Stock is deducted and billed only when a linked dose is recorded as Given.</p>
            <Button type="submit" disabled={busy} className="sm:w-fit">{busy ? 'Saving…' : 'Save ward-round order'}</Button>
          </form>}
          {(admission.medicationOrders ?? []).length > 0 && <div className="mt-4"><ChartControls label="Filter ward medication charts" value={medicationCharts.filter} onChange={medicationCharts.setFilter} categories={admission.medicationOrders.map((order) => order.route || 'Route not recorded')} activities={['Active', 'Stopped']} warning={medicationCharts.warning} /></div>}
          <div className="mt-4 space-y-3">
            {(admission.medicationOrders ?? []).length > 0 && shownMedications.length === 0 && <p className="text-sm text-slate-500">No medication charts match these filters. Reset the filters to see all orders.</p>}
            {(admission.medicationOrders ?? []).length === 0 ? <p className="text-sm text-slate-500">No medication orders recorded during this stay.</p> : shownMedications.map((order) => <article key={order.id} className="rounded-md border border-slate-200 p-3 dark:border-slate-800">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div><h3 className="font-medium">{order.medication}{order.strength ? ` · ${order.strength}` : ''}</h3><p className="text-sm">{order.dose}{order.route ? ` · ${order.route}` : ''} · {order.frequency}{order.duration ? ` · ${order.duration}` : ''}</p>{order.instructions && <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{order.instructions}</p>}<p className="mt-1 text-xs text-slate-500">Ordered {when(order.createdAt)} by {order.prescribedByName}</p></div>
                <span className={`rounded-full px-2 py-1 text-xs font-medium ${order.status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}`}>{order.status === 'ACTIVE' ? 'Active' : `Stopped ${order.stoppedAt ? when(order.stoppedAt) : ''}`}</span>
                <ChartPin title={`${order.medication} prescription`} pinned={medicationCharts.pinned.has(order.id)} onClick={() => medicationCharts.toggle(order.id)} disabled={!medicationCharts.canPin} />
                {order.status === 'ACTIVE' && canPrescribe && admitted && <Button size="sm" variant="outline" disabled={busy} onClick={() => void stopMedicationOrder(order)}>Stop order</Button>}
              </div>
              {order.stopReason && <p className="mt-1 text-xs text-slate-500">Reason stopped: {order.stopReason}</p>}
              {order.administrations?.length > 0 && <ul className="mt-3 space-y-1 border-t border-slate-200 pt-2 text-xs dark:border-slate-800">{order.administrations.map((entry) => <li key={entry.id}>{when(entry.administeredAt)} · {entry.status.replace('_', ' ')}{entry.doseGiven ? ` · ${entry.doseGiven}` : ''}{entry.routeGiven ? ` ${entry.routeGiven}` : ''} · {entry.givenByName}{entry.note ? ` — ${entry.note}` : ''}</li>)}</ul>}
            </article>)}
          </div>
        </Card>

        {panel === 'transfer' && admitted && (
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">Move to another ward or bed</h2>
            <form onSubmit={doTransfer} className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <Label htmlFor="t-ward">Ward</Label>
                <Select id="t-ward" required value={transfer.wardId} onChange={(e) => setTransfer((t) => ({ ...t, wardId: e.target.value }))}>
                  <option value="">Select ward</option>
                  {wards.map((w) => <option key={w.id} value={w.id} disabled={w.id !== admission.ward.id && w.occupied >= w.beds}>{w.name} ({w.beds - w.occupied} free)</option>)}
                </Select>
              </div>
              <div><Label htmlFor="t-bed">Bed</Label><Input id="t-bed" value={transfer.bed} onChange={(e) => setTransfer((t) => ({ ...t, bed: e.target.value }))} /></div>
              <div className="sm:col-span-3"><Label htmlFor="t-note">Reason (optional)</Label><Input id="t-note" value={transfer.note} onChange={(e) => setTransfer((t) => ({ ...t, note: e.target.value }))} placeholder="e.g. Needs closer monitoring" /></div>
              <Button type="submit" disabled={busy} className="sm:w-fit">Move patient</Button>
            </form>
          </Card>
        )}

        {panel === 'discharge' && admitted && canDischarge && (
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">Discharge</h2>
            <form onSubmit={doDischarge} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <Label htmlFor="d-outcome">Outcome</Label>
                  <Select id="d-outcome" value={discharge.outcome} onChange={(e) => setDischarge((d) => ({ ...d, outcome: e.target.value }))}>
                    {DISCHARGE_OUTCOMES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </Select>
                </div>
                <div className="sm:col-span-2"><Label htmlFor="d-dx">Final diagnosis</Label><Input id="d-dx" required value={discharge.dischargeDiagnosis} onChange={(e) => setDischarge((d) => ({ ...d, dischargeDiagnosis: e.target.value }))} /></div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div><Label htmlFor="d-icd">ICD-10 (optional)</Label><Input id="d-icd" value={discharge.dischargeIcd10Code} onChange={(e) => setDischarge((d) => ({ ...d, dischargeIcd10Code: e.target.value }))} /></div>
              </div>
              <div>
                <Label htmlFor="d-summary">Summary of the stay and treatment</Label>
                <Textarea id="d-summary" required={discharge.outcome !== 'ABSCONDED'} rows={4} value={discharge.dischargeSummary} onChange={(e) => setDischarge((d) => ({ ...d, dischargeSummary: e.target.value }))} placeholder="Course in hospital, treatment given, investigations and results, condition at discharge." />
              </div>
              <div>
                <Label htmlFor="d-follow">Follow-up and medicines to continue at home</Label>
                <Textarea id="d-follow" rows={3} value={discharge.followUpInstructions} onChange={(e) => setDischarge((d) => ({ ...d, followUpInstructions: e.target.value }))} placeholder="e.g. Complete Coartem (2 more days). Review at OPD in 1 week, sooner if fever returns." />
              </div>
              {discharge.outcome === 'REFERRED' && (
                <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <Label htmlFor="d-to">Refer to</Label>
                      <Select id="d-to" required value={discharge.toClinicId} onChange={(e) => setDischarge((d) => ({ ...d, toClinicId: e.target.value }))}>
                        <option value="">Select facility</option>
                        {clinics.map((c) => <option key={c.id} value={c.id}>{c.name} ({facilityTypeLabel(c.facilityType)})</option>)}
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="d-urgency">Urgency</Label>
                      <Select id="d-urgency" value={discharge.urgency} onChange={(e) => setDischarge((d) => ({ ...d, urgency: e.target.value }))}>
                        <option value="ROUTINE">Routine</option><option value="URGENT">Urgent</option><option value="EMERGENCY">Emergency</option>
                      </Select>
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">The final diagnosis is the reason for referral and the summary goes with it, with the patient&apos;s allergies.</p>
                  <label className="flex items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-1" checked={discharge.consentConfirmed} onChange={(e) => setDischarge((d) => ({ ...d, consentConfirmed: e.target.checked }))} />
                    <span>The patient (or their caregiver) agreed to the referral and to their details being shared with the receiving facility.</span>
                  </label>
                </div>
              )}
              <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Discharge patient'}</Button>
              <DraftNote savedAt={dischargeDraft.savedAt} restoredAt={dischargeDraft.restoredAt} storageIssue={dischargeDraft.storageIssue} onDiscard={() => { dischargeDraft.discard(); setDischarge(EMPTY_DISCHARGE); }} />
            </form>
          </Card>
        )}

        {admitted && (
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">Add to the chart</h2>
            <form onSubmit={addNote} className="space-y-3">
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Entry type">
                {NOTE_KINDS.filter((k) => !('roles' in k) || (role && (k.roles as readonly string[]).includes(role))).map((k) => (
                  <button key={k.value} type="button" role="radio" aria-checked={note.kind === k.value} onClick={() => { setNoteProblem(''); setNote((n) => ({ ...n, kind: k.value, details: k.value === 'OPERATION_NOTE' && !n.details.surgeon && user?.name ? { surgeon: user.name } : n.details })); }}
                    className={`rounded-md border px-3 py-1.5 text-sm ${note.kind === k.value ? 'border-emerald-700 bg-emerald-50 font-medium text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200' : 'border-slate-300 dark:border-slate-700'}`}>
                    {k.label}
                  </button>
                ))}
              </div>
              {note.kind === 'OBSERVATION' && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {VITAL_FIELDS.map((f) => (
                    <div key={f.key}>
                      <Label htmlFor={`v-${f.key}`} className="text-xs">{f.label}</Label>
                      <Input id={`v-${f.key}`} type="number" inputMode="decimal" min={f.min} max={f.max} step={f.step} value={note.vitals[f.key] ?? ''}
                        onChange={(e) => setNote((n) => ({ ...n, vitals: { ...n.vitals, [f.key]: e.target.value } }))} />
                    </div>
                  ))}
                </div>
              )}
              {structuredFields(note.kind) ? (
                <div className="grid gap-3 sm:grid-cols-2">
                  {structuredFields(note.kind)!.map((f) => (
                    <div key={f.key} className={f.long ? 'sm:col-span-2' : ''}>
                      <Label htmlFor={`d-${f.key}`} className="text-xs">{f.label}{!f.required && <span className="font-normal text-slate-500"> (optional)</span>}</Label>
                      {note.kind === 'OPERATION_NOTE' && f.key === 'anaesthesia' ? (
                        <Select id={`d-${f.key}`} value={note.details[f.key] ?? ''} onChange={(e) => setNote((n) => ({ ...n, details: { ...n.details, [f.key]: e.target.value } }))}>
                          <option value="">Choose</option>
                          {ANAESTHESIA_TYPES.map((a) => <option key={a} value={a}>{a}</option>)}
                        </Select>
                      ) : f.long ? (
                        <Textarea id={`d-${f.key}`} rows={3} value={note.details[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setNote((n) => ({ ...n, details: { ...n.details, [f.key]: e.target.value } }))} />
                      ) : (
                        <Input id={`d-${f.key}`} value={note.details[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setNote((n) => ({ ...n, details: { ...n.details, [f.key]: e.target.value } }))} />
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <Textarea rows={note.kind === 'OBSERVATION' ? 2 : 4} value={note.note} onChange={(e) => setNote((n) => ({ ...n, note: e.target.value }))}
                  placeholder={note.kind === 'WARD_ROUND' ? 'Assessment and plan' : note.kind === 'OBSERVATION' ? 'Comment (optional)' : 'Care given or intervention done, and how the patient is'} aria-label="Note" />
              )}
              {noteProblem && <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">{noteProblem}</p>}
              <Button type="submit" disabled={busy}>{busy ? 'Saving...' : 'Save to chart'}</Button>
            </form>
          </Card>
        )}

        <Card className="p-5">
          <h2 className="mb-3 font-semibold">Chart</h2>
          {admission.notes.length > 0 && <ChartControls label="Filter continuation chart" value={noteCharts.filter} onChange={noteCharts.setFilter} categories={admission.notes.map((entry) => KIND_LABEL[entry.kind] ?? entry.kind)} activities={['Vitals recorded', 'Flagged observations', 'Note recorded']} warning={noteCharts.warning} />}
          {admission.notes.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing recorded yet.</p>
          ) : (
            <ol className="space-y-3">
              {shownNotes.length === 0 && <li className="text-sm text-slate-500">No chart entries match these filters. Reset the filters to see all entries.</li>}
              {shownNotes.map((n) => {
                const flags = abnormalVitals(n.vitals);
                const details = n.details;
                return (
                  <li key={n.id} className="border-l-2 border-slate-200 pl-3 dark:border-slate-700">
                    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-slate-500">{when(n.createdAt)} · {KIND_LABEL[n.kind] ?? n.kind} · {n.authorName}</p><ChartPin title={`${KIND_LABEL[n.kind] ?? n.kind} at ${when(n.createdAt)}`} pinned={noteCharts.pinned.has(n.id)} onClick={() => noteCharts.toggle(n.id)} disabled={!noteCharts.canPin} /></div>
                    {n.vitals && <p className="text-sm font-medium">{vitalsText(n.vitals)}</p>}
                    {flags.length > 0 && <p className="text-xs font-semibold text-rose-700 dark:text-rose-400">{flags.join(' · ')}</p>}
                    {details && <p className="text-sm font-semibold">{structuredTitle(n.kind, details)}</p>}
                    {details && (
                      <dl className="mt-1 grid gap-x-3 gap-y-0.5 text-sm sm:grid-cols-[11rem_minmax(0,1fr)]">
                        {(structuredFields(n.kind) ?? []).filter((f) => details[f.key]).map((f) => (
                          <div key={f.key} className="contents">
                            <dt className="text-slate-500 dark:text-slate-400">{f.label}</dt>
                            <dd className="whitespace-pre-wrap break-words">{details[f.key]}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {n.note && <p className="whitespace-pre-wrap text-sm">{n.note}</p>}
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
      </div>
    </div>
  );
}
