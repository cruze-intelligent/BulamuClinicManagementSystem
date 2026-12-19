'use client';

import { authStorage } from '@/lib/session-storage';
import { useState, useEffect, useRef, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { DiagnosisPicker } from '@/components/diagnosis-picker';
import { PrescriptionBuilder } from '@/components/prescription-builder';
import { AllergyPanel } from '@/components/allergy-panel';
import { findAllergyConflicts } from '@/lib/allergy';
import { useAuth } from '@/lib/useAuth';
import {
  createAppointmentOffline,
  createConsultationOffline,
  createLabTestOffline,
  createImagingRequestOffline,
  getLocalAppointment,
  listLocalAppointments,
  listLocalConsultations,
  listLocalLabTests,
  listLocalPatients,
  listLocalInventory,
  getCurrentClinicId,
  getCurrentUser,
  subscribeToLocalChanges,
  type LocalConsultation,
  type LocalLabTest,
  type LocalMedicine,
  type LocalPatient,
  type LocalPrescription,
  type LocalProcedure,
} from '@/lib/local-first';
import { ProcedurePicker } from '@/components/procedure-picker';
import { DraftNote } from '@/components/draft-note';
import { useDraft } from '@/lib/drafts';
import { usePriceList } from '@/lib/price-list';
import { Select } from '@/components/ui/select';
import { openVisitToday } from '@/lib/queue';
import { SuggestionInput } from '@/components/suggestion-input';
import { LAB_TESTS_CATALOG, findLabTest } from '@/lib/lab-tests-catalog';
import { VITAL_FIELDS, abnormalVitals } from '@/lib/wards';
import { diagnosesToPayload, diagnosisProblems, diagnosisToDraft, emptyDiagnosis, type DiagnosisDraft } from '@/lib/diagnosis';
import { draftProblems, draftToPayload, emptyDraft, isBlankDraft, payloadToDraft, type PrescriptionDraft } from '@/lib/prescription';
import { LabValuesTable } from '@/components/lab-values';
import { formatDateTime } from '@/lib/time';
import { ageText } from '@/lib/age';
import { formatTime, serverNow } from '@/lib/time';
import { patientIdText } from '@/lib/patient-id';
import { MODALITIES, emptyImagingDraft, imagingDraftProblem, modalityLabel, type ImagingDraft, type Modality } from '@/lib/imaging';
import { activeDepartments, defaultDepartmentId, departmentName, knownDepartments, type Department } from '@/lib/departments';

function StepHeading({ n, title, hint }: { n: number; title: string; hint?: string }) {
  return (
    <div className="mb-3 flex items-start gap-3">
      <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-xs font-semibold text-white">{n}</span>
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
        {hint && <p className="text-sm text-slate-500 dark:text-slate-400">{hint}</p>}
      </div>
    </div>
  );
}

function RecordConsultationForm() {
  const router = useRouter();
  const { hasRole } = useAuth();
  const searchParams = useSearchParams();
  // From the waiting room or an appointment; otherwise an appointment is made
  // for this visit when it is saved, so the visit reaches the server.
  const queryAppointmentId = searchParams.get('appointmentId') || '';
  const queryPatientId = searchParams.get('patientId') || '';
  // Going on with a visit saved to wait for results (from its notice or the Consultations page).
  const continueId = searchParams.get('consultationId') || '';
  const [continuing, setContinuing] = useState<LocalConsultation | null>(null);
  const [continueMissing, setContinueMissing] = useState(false);
  // What was asked for at the visit already, with the results as they come in.
  const [sentTests, setSentTests] = useState<LocalLabTest[]>([]);
  const [sentImaging, setSentImaging] = useState<SentImaging[]>([]);
  // Prescription items the pharmacist has already dispensed: kept as they are.
  const [dispensed, setDispensed] = useState<LocalPrescription[]>([]);
  const appointmentId = continuing?.appointmentId || queryAppointmentId;

  const [patient, setPatient] = useState<LocalPatient | null>(null);
  const [stock, setStock] = useState<LocalMedicine[]>([]);
  const [symptoms, setSymptoms] = useState('');
  const [history, setHistory] = useState('');
  const [examination, setExamination] = useState('');
  const [vitals, setVitals] = useState<Record<string, string>>({});
  const [labText, setLabText] = useState('');
  // Who is asking for the tests and imaging: the person signed in, unless entering on someone's behalf.
  const [requestedBy, setRequestedBy] = useState(() => getCurrentUser().name || '');
  const [labRequests, setLabRequests] = useState<string[]>([]);
  const [patients, setPatients] = useState<LocalPatient[]>([]);
  const [diagnoses, setDiagnoses] = useState<DiagnosisDraft[]>([emptyDiagnosis()]);
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [fee, setFee] = useState('');
  const [prescriptions, setPrescriptions] = useState<PrescriptionDraft[]>([emptyDraft()]);
  // Procedures done or planned at the visit, apart from the drugs (they are not dispensed).
  const [procedures, setProcedures] = useState<LocalProcedure[]>([]);
  const { prices } = usePriceList();
  const [attempted, setAttempted] = useState(false);
  // Saving to finish later: no diagnosis is asked for yet.
  const [finishingLater, setFinishingLater] = useState(false);
  const [laterProblem, setLaterProblem] = useState('');
  const [loading, setLoading] = useState(false);
  // The unit the visit is in (from the queue, or chosen for a walk-in), and one to send the patient on to.
  const [units, setUnits] = useState<Department[]>([]);
  const [visitUnit, setVisitUnit] = useState('');
  const [sendTo, setSendTo] = useState('');
  const [sendReason, setSendReason] = useState('');
  // Imaging requested at this visit (X-ray, scans...), and the one being written.
  const [imaging, setImaging] = useState<ImagingDraft[]>([]);
  const [imagingDraft, setImagingDraft] = useState<ImagingDraft>(emptyImagingDraft);
  const [imagingProblem, setImagingProblem] = useState('');
  // A visit being gone on with is ready for its draft once its saved notes are in the form.
  const [visitFilled, setVisitFilled] = useState(false);

  useEffect(() => {
    const clinicId = getCurrentClinicId();
    if (!clinicId) return;
    const loadPatients = () => listLocalPatients(clinicId).then((list) => {
      setPatients(list);
      const found = queryPatientId ? list.find((p) => p.id === queryPatientId) : undefined;
      // Keep allergies just recorded on this page; take the patient from the device otherwise.
      if (found) setPatient((current) => (current?.id === found.id ? current : found));
    });
    void loadPatients();
    listLocalInventory(clinicId).then(setStock).catch(() => setStock([]));
    const active = activeDepartments(clinicId);
    setUnits(active);
    if (appointmentId) {
      getLocalAppointment(appointmentId).then((a) => setVisitUnit(a?.departmentId ?? '')).catch(() => undefined);
    } else {
      setVisitUnit(defaultDepartmentId(active));
    }
    // A patient who reaches this device after the page opened (a first sync) still appears.
    return subscribeToLocalChanges(() => { void loadPatients(); });
  }, [queryPatientId, appointmentId]);

  // The visit being gone on with: its notes in the form, and what was asked for with the results so far.
  useEffect(() => {
    if (!continueId) return;
    let filled = false;
    const load = async () => {
      const visit = (await listLocalConsultations()).find((c) => c.id === continueId);
      if (!visit) return setContinueMissing(true);
      setContinueMissing(false);
      setSentTests((await listLocalLabTests()).filter((t) => t.consultationId === visit.id));
      // Imaging lives on the server only: fetched again whenever this device syncs, so a report shows as it is written.
      if (navigator.onLine) {
        fetch(`${process.env.NEXT_PUBLIC_API_URL}/patients/${visit.patientId}/imaging`, { headers: { Authorization: `Bearer ${authStorage().getItem('token')}` } })
          .then((r) => r.json())
          .then((d) => setSentImaging((d.requests ?? []).filter((r: SentImaging & { consultationId?: string }) => r.consultationId === visit.id)))
          .catch(() => undefined);
      }
      if (filled) return;
      filled = true;
      setContinuing(visit);
      setSymptoms(visit.symptoms ?? '');
      setHistory(visit.history ?? '');
      setExamination(visit.examination ?? '');
      setVitals(Object.fromEntries(Object.entries(visit.vitals ?? {}).map(([k, v]) => [k, String(v)])));
      setClinicalNotes(visit.clinicalNotes ?? '');
      if (visit.diagnoses?.length) setDiagnoses(visit.diagnoses.map(diagnosisToDraft));
      const given = visit.prescriptions.filter((rx) => rx.dispensedAt);
      const open = visit.prescriptions.filter((rx) => !rx.dispensedAt);
      setDispensed(given);
      setPrescriptions(open.length ? open.map((rx) => payloadToDraft(rx)) : [emptyDraft()]);
      setProcedures((visit.procedures ?? []).map((p) => ({ name: p.name, notes: p.notes ?? '' })));
      setVisitFilled(true);
      getLocalAppointment(visit.appointmentId).then((a) => setVisitUnit(a?.departmentId ?? '')).catch(() => undefined);
    };
    void load();
    return subscribeToLocalChanges(() => { void load(); });
  }, [continueId]);

  // Saved to finish later, a diagnosis is not needed yet - but one written must be right.
  const diagnosesWritten = diagnoses.some((d) => d.description.trim() || d.icd10Code.trim());
  const diagnosisIssues = attempted && (!finishingLater || diagnosesWritten) ? diagnosisProblems(diagnoses) : [];
  // Whole shillings; a slip of the finger adding zeros is caught before saving.
  const feeProblem = fee && Number(fee) > 100_000_000 ? 'That fee looks too large - check the amount' : '';
  const conflictCount = (d: PrescriptionDraft) => findAllergyConflicts(patient, d.medication).length;
  const prescriptionIssues = prescriptions.some((d) => draftProblems(d, conflictCount(d)).length > 0);
  const vitalReadings = Object.fromEntries(Object.entries(vitals).filter(([, v]) => v.trim() !== '').map(([k, v]) => [k, Number(v)]));
  const vitalsProblem = VITAL_FIELDS.map((f) => {
    const v = vitalReadings[f.key];
    return v === undefined || (Number.isFinite(v) && v >= f.min && v <= f.max) ? null : `${f.label} must be between ${f.min} and ${f.max}`;
  }).find(Boolean) ?? '';
  const vitalFlags = abnormalVitals(vitalReadings);
  const addImaging = () => {
    const problem = imagingDraftProblem(imagingDraft);
    if (problem) return setImagingProblem(problem);
    setImaging((list) => [...list, { ...imagingDraft, examination: imagingDraft.examination.trim(), clinicalInfo: imagingDraft.clinicalInfo.trim() }]);
    setImagingDraft((d) => ({ ...emptyImagingDraft(), modality: d.modality }));
    setImagingProblem('');
  };
  const imagingExamples = MODALITIES.find((m) => m.value === imagingDraft.modality)?.examples ?? [];

  const addLabRequest = (name: string) => {
    const test = findLabTest(name)?.name ?? name.trim();
    if (test && !labRequests.some((t) => t.toLowerCase() === test.toLowerCase())) setLabRequests((list) => [...list, test]);
    setLabText('');
  };

  const requestsSent = sentTests.length + sentImaging.length;
  const requestsToSend = labRequests.length + imaging.length;

  const handleSubmit = async (e: React.FormEvent, later = false) => {
    e.preventDefault();
    setAttempted(true);
    setFinishingLater(later);
    setLaterProblem('');

    if (later && requestsSent + requestsToSend === 0) {
      setLaterProblem('Add a lab test or an imaging request first - this sends them now and keeps the visit open until the results are in.');
      return;
    }
    // Everything is checked before anything is saved - a half-written
    // prescription must never reach a pharmacist.
    const diagnosisWrong = later ? diagnosesWritten && diagnosisProblems(diagnoses).length > 0 : diagnosisProblems(diagnoses).length > 0;
    if (!patient || diagnosisWrong || prescriptions.some((d) => draftProblems(d, conflictCount(d)).length > 0) || feeProblem || vitalsProblem) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setLoading(true);
    try {
      const clinicId = getCurrentClinicId() || patient.clinicId;
      const user = getCurrentUser();
      // Recorded without its queue entry: the patient's open visit today is the
      // one being seen (so they leave the queue); with none, a walk-in seen now.
      let visitAppointmentId = appointmentId;
      if (!visitAppointmentId) {
        const open = openVisitToday(await listLocalAppointments(clinicId), patient.id, visitUnit || null);
        if (open) visitAppointmentId = open.id;
      }
      if (!visitAppointmentId) {
        const now = serverNow();
        const made = await createAppointmentOffline({
          patientId: patient.id, doctorId: user.id || '', clinicId, date: now.toISOString(),
          time: formatTime(now), notes: 'Walk-in',
          patientName: patient.name, doctorName: user.name, checkedInAt: now.toISOString(),
          departmentId: visitUnit || null,
        });
        visitAppointmentId = made.id;
      }
      const consultation = await createConsultationOffline({
        ...(continuing ? { id: continuing.id, createdAt: continuing.createdAt } : {}),
        awaitingResults: later,
        appointmentId: visitAppointmentId,
        patientId: patient.id,
        clinicId,
        history: history.trim(),
        examination: examination.trim(),
        vitals: Object.keys(vitalReadings).length ? vitalReadings : null,
        diagnoses: diagnosesToPayload(diagnoses),
        symptoms: symptoms.trim(),
        clinicalNotes: clinicalNotes.trim(),
        // What was dispensed already is sent as it is, so it is never given out twice.
        prescriptions: [...dispensed, ...prescriptions.filter((d) => !isBlankDraft(d)).map(draftToPayload)],
        procedures: procedures.filter((p) => p.name.trim()).map((p) => ({ name: p.name.trim(), notes: p.notes?.trim() || null })),
        fee: fee && !continuing ? Number(fee) : undefined,
        patientName: patient.name,
      });
      // Tests requested at the visit go to the lab's worklist, linked to this visit.
      for (const testName of labRequests) {
        await createLabTestOffline({ patientId: patient.id, clinicId, testName, results: '', orderedBy: requestedBy.trim() || user.name || 'Clinician', patientName: patient.name, consultationId: consultation.id });
      }

      // Imaging goes to the imaging unit's worklist, linked to this visit.
      for (const r of imaging) {
        await createImagingRequestOffline({ patientId: patient.id, clinicId, consultationId: consultation.id, modality: r.modality, examination: r.examination, clinicalInfo: r.clinicalInfo, urgent: r.urgent, requestedBy: requestedBy.trim() || undefined });
      }

      // Sent on to another unit (OPD to Dentistry, say): they join its queue now.
      if (sendTo && !later) {
        const now = serverNow();
        const from = departmentName(knownDepartments(clinicId), visitUnit);
        await createAppointmentOffline({
          patientId: patient.id, doctorId: user.id || '', clinicId, date: now.toISOString(), time: formatTime(now),
          notes: `Referred from ${from ?? 'another unit'} by ${user.name || 'a clinician'}${sendReason.trim() ? `: ${sendReason.trim()}` : ''}`,
          patientName: patient.name, doctorName: user.name, checkedInAt: now.toISOString(), departmentId: sendTo,
        });
      }

      draft.discard();
      router.push(later ? '/consultations?waiting=1' : '/consultations');
    } catch (error: any) {
      alert(`Error recording consultation: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  // What has been typed, kept as a draft on this device as it is typed (lib/drafts): a refresh, a
  // closed tab or a session that ran out brings it back. Saved, the draft is dropped.
  const draftValue = {
    symptoms, history, examination, vitals, labRequests, requestedBy, diagnoses, clinicalNotes, fee,
    prescriptions, procedures, imaging, sendTo, sendReason,
  };
  type VisitDraft = typeof draftValue;
  const draftId = continueId ? `continue-${continueId}` : patient ? `${patient.id}-${queryAppointmentId || 'walk-in'}` : null;
  const draftReady = continueId ? visitFilled : !!patient;
  // The form as it opened: a draft is only what changed from it.
  const opened = useRef<{ id: string; value: string } | null>(null);
  if (draftId && draftReady && opened.current?.id !== draftId) opened.current = { id: draftId, value: JSON.stringify(draftValue) };
  const draft = useDraft<VisitDraft>({
    form: 'visit',
    id: draftId,
    ready: draftReady,
    value: draftValue,
    isEmpty: (v) => JSON.stringify(v) === opened.current?.value,
    label: patient ? `Visit - ${patient.name}` : 'Visit',
    path: continueId
      ? `/consultations/record?consultationId=${continueId}${patient ? `&patientId=${patient.id}` : ''}`
      : patient ? `/consultations/record?patientId=${patient.id}${queryAppointmentId ? `&appointmentId=${queryAppointmentId}` : ''}` : undefined,
    onRestore: (v) => {
      setSymptoms(v.symptoms); setHistory(v.history); setExamination(v.examination); setVitals(v.vitals);
      setLabRequests(v.labRequests); setRequestedBy(v.requestedBy); setDiagnoses(v.diagnoses); setClinicalNotes(v.clinicalNotes);
      setFee(v.fee); setPrescriptions(v.prescriptions); setProcedures(v.procedures); setImaging(v.imaging);
      setSendTo(v.sendTo); setSendReason(v.sendReason);
    },
  });
  const saveDraftForLater = () => {
    if (!draft.saveNow()) return alert('Choose the patient first - the draft is kept under their name.');
    router.push('/consultations?drafts=1');
  };

  const patientLine = patient
    ? [
        patient.name,
        patient.sex ? patient.sex.charAt(0) + patient.sex.slice(1).toLowerCase() : null,
        patientIdText(patient.patientNumber) ? `ID ${patientIdText(patient.patientNumber)}` : null,
        patient.dateOfBirth ? ageText(patient.dateOfBirth, patient.dateOfBirthEstimated) : null,
      ].filter(Boolean).join('  |  ')
    : null;

  const summary = [
    laterProblem ? 'a lab test or imaging request to send' : null,
    attempted && diagnosisIssues.length > 0 ? 'the diagnosis' : null,
    attempted && prescriptionIssues ? 'the prescription details marked below' : null,
    attempted && feeProblem ? 'the fee' : null,
    attempted && vitalsProblem ? 'the vital signs' : null,
    attempted && !patient ? 'the patient' : null,
  ].filter(Boolean);

  return (
    <div className="min-h-screen p-8 bg-slate-50 dark:bg-slate-950">
      <div className="max-w-3xl mx-auto">
        <h1 className="text-3xl font-bold mb-1 text-slate-800 dark:text-slate-200">{continuing ? 'Finish the visit' : 'Record a visit'}</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mb-6">
          {patientLine ? `Patient: ${patientLine}` : 'Record a visit'}
        </p>
        <DraftNote className="mb-4" savedAt={draft.savedAt} restoredAt={draft.restoredAt} storageIssue={draft.storageIssue} onDiscard={() => { draft.discard(); window.location.reload(); }} />
        {continueId && continueMissing && !continuing && (
          <p role="status" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            This visit has not reached this device yet. It appears here once Bulamu has synced - keep the page open, or come back from the Consultations page.
          </p>
        )}
        {continuing && (
          <p role="status" className="mb-4 rounded-md border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
            Started {formatDateTime(continuing.createdAt)} and sent for tests. The results are under Investigations and Imaging below: add or adjust the diagnosis and the prescription, then save.
          </p>
        )}

        <Card className="p-6">
          <form onSubmit={handleSubmit} className="space-y-8" noValidate>
            {summary.length > 0 && (
              <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
                Nothing has been saved yet. Please complete {summary.join(' and ')}.
              </div>
            )}

            {units.length > 0 && (
              <section className="flex flex-wrap items-end gap-3">
                <div className="min-w-[12rem]">
                  <Label htmlFor="visit-unit">Unit</Label>
                  <Select id="visit-unit" className="mt-2" value={visitUnit} disabled={!!appointmentId} onChange={(e) => setVisitUnit(e.target.value)}>
                    <option value="">No unit given</option>
                    {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </Select>
                </div>
                {appointmentId && <p className="pb-2 text-xs text-slate-500 dark:text-slate-400">From the {departmentName(units, visitUnit) ?? ''} queue.</p>}
              </section>
            )}

            {!queryPatientId && (
              <section>
                <Label htmlFor="visit-patient">Patient</Label>
                <Select id="visit-patient" className="mt-2" value={patient?.id ?? ''} onChange={(e) => setPatient(patients.find((p) => p.id === e.target.value) ?? null)}>
                  <option value="">Choose the patient (register new patients first)</option>
                  {patients.map((p) => <option key={p.id} value={p.id}>{p.name} - {p.phone}</option>)}
                </Select>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Patients waiting are best seen from the waiting room on the Consultations page, in the order they arrived.</p>
              </section>
            )}

            {patient && (
              <AllergyPanel
                patientId={patient.id}
                clinicId={patient.clinicId}
                record={patient}
                canEdit={hasRole('NURSE', 'DOCTOR', 'PHARMACIST', 'ADMIN')}
                onSaved={(next) => setPatient((p) => (p ? { ...p, allergyStatus: next.allergyStatus, allergies: next.allergies } : p))}
              />
            )}

            <section>
              <StepHeading n={1} title="Presenting complaints" hint="What the patient came in with, in their words and yours." />
              <Label htmlFor="symptoms" className="sr-only">Symptoms / presenting complaints</Label>
              <Textarea
                id="symptoms"
                value={symptoms}
                onChange={(e) => setSymptoms(e.target.value)}
                placeholder="e.g. Fever for 3 days, chills, headache, joint pain. No cough or diarrhoea."
                required
                aria-invalid={attempted && !symptoms.trim() ? true : undefined}
              />
              {attempted && !symptoms.trim() && <p role="alert" className="mt-1 text-sm text-rose-600">Please describe the presenting complaints.</p>}
            </section>

            <section>
              <StepHeading n={2} title="History" hint="History of the presenting illness, and the relevant past medical and surgical, drug, family and social history." />
              <Label htmlFor="history" className="sr-only">History</Label>
              <Textarea id="history" rows={4} maxLength={6000} value={history} onChange={(e) => setHistory(e.target.value)}
                placeholder="e.g. Fever on and off for 3 days, worse at night, with chills. No cough or diarrhoea. No known chronic illness. Not on any medicines. Last menstrual period 2 weeks ago." />
            </section>

            <section>
              <StepHeading n={3} title="Vital signs" hint="Optional. Readings outside the usual range are flagged." />
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {VITAL_FIELDS.map((f) => (
                  <div key={f.key}>
                    <Label htmlFor={`vital-${f.key}`} className="text-xs">{f.label}</Label>
                    <Input id={`vital-${f.key}`} type="number" inputMode="decimal" min={f.min} max={f.max} step={f.step} value={vitals[f.key] ?? ''}
                      onChange={(e) => setVitals((v) => ({ ...v, [f.key]: e.target.value }))} />
                  </div>
                ))}
              </div>
              {vitalFlags.length > 0 && !vitalsProblem && <p className="mt-2 text-sm font-medium text-rose-700 dark:text-rose-400">{vitalFlags.join(' · ')}</p>}
              {attempted && vitalsProblem && <p role="alert" className="mt-2 text-sm text-rose-700 dark:text-rose-400">{vitalsProblem}</p>}
            </section>

            <section>
              <StepHeading n={4} title="Examination" hint="General examination and the findings of each system examined." />
              <Label htmlFor="examination" className="sr-only">Examination findings</Label>
              <Textarea id="examination" rows={4} maxLength={6000} value={examination} onChange={(e) => setExamination(e.target.value)}
                placeholder="e.g. Febrile, mildly pale, not jaundiced, no oedema. Chest clear. Abdomen soft, no hepatosplenomegaly. CNS: alert, no neck stiffness." />
            </section>

            <section>
              <StepHeading n={5} title="Investigations" hint="Tests requested go to the lab's worklist, linked to this visit. To see other patients while you wait, use Send to lab and imaging below - you are told when each result is in." />
              {sentTests.length > 0 && <SentTestsList tests={sentTests} />}
              <Label htmlFor="lab-request" className="sr-only">Request a lab test</Label>
              <SuggestionInput
                id="lab-request"
                value={labText}
                placeholder="Search or type a test: malaria RDT, CBC, urinalysis..."
                onChange={setLabText}
                suggestions={labText.trim().length < 2 ? [] : [
                  ...LAB_TESTS_CATALOG.filter((t) => `${t.name} ${t.aka ?? ''}`.toLowerCase().includes(labText.trim().toLowerCase())).slice(0, 8).map((t) => ({ key: t.name, label: t.name, detail: t.sample })),
                  ...(findLabTest(labText) ? [] : [{ key: `typed:${labText.trim()}`, label: `Request "${labText.trim()}"`, detail: 'Not in the list' }]),
                ]}
                onPick={(key) => addLabRequest(key.startsWith('typed:') ? key.slice(6) : key)}
              />
              {labRequests.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-2">
                  {labRequests.map((t) => (
                    <li key={t} className="flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
                      {t}
                      <button type="button" className="text-emerald-700 hover:text-rose-700" aria-label={`Remove ${t}`} onClick={() => setLabRequests((list) => list.filter((x) => x !== t))}>×</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <StepHeading n={6} title="Imaging" hint="Optional. X-ray, ultrasound, CT, ECG and other examinations - choose the kind, then write the examination. Requests go to the imaging unit's worklist, linked to this visit." />
              {sentImaging.length > 0 && <SentImagingList requests={sentImaging} />}
              <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
                <div>
                  <Label htmlFor="imaging-modality">Kind of imaging</Label>
                  <Select id="imaging-modality" className="mt-1" value={imagingDraft.modality} onChange={(e) => setImagingDraft((d) => ({ ...d, modality: e.target.value as Modality }))}>
                    {MODALITIES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </Select>
                </div>
                <div>
                  <Label htmlFor="imaging-examination">Examination</Label>
                  <SuggestionInput
                    id="imaging-examination"
                    value={imagingDraft.examination}
                    placeholder={imagingExamples.length ? `e.g. ${imagingExamples.slice(0, 2).join(', ')}` : 'Write the examination'}
                    onChange={(value) => setImagingDraft((d) => ({ ...d, examination: value }))}
                    suggestions={imagingExamples
                      .filter((x) => !imagingDraft.examination.trim() || x.toLowerCase().includes(imagingDraft.examination.trim().toLowerCase()))
                      .slice(0, 8)
                      .map((x) => ({ key: x, label: x }))}
                    onPick={(key) => setImagingDraft((d) => ({ ...d, examination: key }))}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Label htmlFor="imaging-info">Clinical information <span className="font-normal text-slate-500">(optional)</span></Label>
                  <Input id="imaging-info" className="mt-1" maxLength={500} value={imagingDraft.clinicalInfo} placeholder="Why, and the question to answer - e.g. RUQ pain, ?gallstones" onChange={(e) => setImagingDraft((d) => ({ ...d, clinicalInfo: e.target.value }))} />
                </div>
                <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={imagingDraft.urgent} onChange={(e) => setImagingDraft((d) => ({ ...d, urgent: e.target.checked }))} /> Urgent
                  </label>
                  <Button type="button" size="sm" variant="outline" onClick={addImaging}>Add imaging request</Button>
                </div>
              </div>
              {imagingProblem && <p role="alert" className="mt-1 text-sm text-rose-700 dark:text-rose-300">{imagingProblem}</p>}
              {requestsToSend > 0 && (
                <div className="mt-4 max-w-sm">
                  <Label htmlFor="requested-by">Tests and imaging requested by</Label>
                  <Input id="requested-by" className="mt-1" maxLength={80} value={requestedBy} onChange={(e) => setRequestedBy(e.target.value)} placeholder="Name of the clinician asking" />
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Printed on the request and the results. Change it when asking on someone&apos;s behalf.</p>
                </div>
              )}
              {imaging.length > 0 && (
                <ul className="mt-3 space-y-1.5" aria-label="Imaging requested">
                  {imaging.map((r, i) => (
                    <li key={`${r.examination}-${i}`} className="flex items-start justify-between gap-2 rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-950 dark:bg-sky-950/40 dark:text-sky-100">
                      <span>
                        <span className="font-medium">{r.examination}</span> <span className="text-xs">({modalityLabel(r.modality)}){r.urgent ? ' - urgent' : ''}</span>
                        {r.clinicalInfo && <span className="block text-xs opacity-80">{r.clinicalInfo}</span>}
                      </span>
                      <button type="button" className="text-sky-700 hover:text-rose-700" aria-label={`Remove ${r.examination}`} onClick={() => setImaging((list) => list.filter((_, j) => j !== i))}>×</button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <StepHeading
                n={7}
                title="Diagnosis"
                hint="The first is the primary diagnosis. Search by name or ICD-10 code, and mark it Suspected if it is still a working diagnosis."
              />
              <DiagnosisPicker value={diagnoses} onChange={setDiagnoses} problems={diagnosisIssues} />
            </section>

            <section>
              <StepHeading n={8} title="Assessment and plan" hint="Optional: findings, reasoning, advice given and follow-up. Staff only - not shown to the patient." />
              <Label htmlFor="clinicalNotes" className="sr-only">Assessment and plan</Label>
              <Textarea
                id="clinicalNotes"
                value={clinicalNotes}
                onChange={(e) => setClinicalNotes(e.target.value)}
                maxLength={4000}
                placeholder="e.g. Uncomplicated malaria. Counselled on completing treatment. Review in 3 days if fever persists."
              />
            </section>

            <section>
              <StepHeading n={9} title="Prescription" hint="Leave empty if nothing is prescribed. The pharmacist is told when a prescription is waiting." />
              {dispensed.length > 0 && (
                <div className="mb-3 rounded-md bg-slate-100 px-3 py-2 text-sm text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                  <p className="font-medium">Already dispensed</p>
                  <ul className="mt-1 list-disc pl-5">{dispensed.map((rx, i) => <li key={rx.id ?? i}>{rx.medication} {rx.dosage} {rx.frequency} {rx.duration}</li>)}</ul>
                </div>
              )}
              <PrescriptionBuilder value={prescriptions} onChange={setPrescriptions} stock={stock} showProblems={attempted} allergies={patient} />
            </section>

            <section>
              <StepHeading n={10} title="Procedures" hint="Optional. Procedures done or to be done for the patient - incision and drainage, ear syringing, circumcision, a dressing. They print on the medical form and are offered on the patient's bill at the price-list price." />
              <label htmlFor="procedure-search" className="sr-only">Add a procedure</label>
              <ProcedurePicker value={procedures} onChange={setProcedures} prices={prices} />
            </section>

            {!continuing && <section>
              <StepHeading n={11} title="Consultation fee" hint="Optional. Opens the patient's bill under Bills & Payments, where lab tests, medicines and payments are added. Leave empty if there is no charge." />
              <Label htmlFor="fee" className="sr-only">Consultation fee in UGX</Label>
              <div className="flex max-w-xs items-center gap-2">
                <span className="text-sm text-slate-500 dark:text-slate-400">UGX</span>
                <Input
                  id="fee"
                  inputMode="numeric"
                  placeholder="e.g. 20000"
                  value={fee}
                  onChange={(e) => setFee(e.target.value.replace(/[^\d]/g, ''))}
                  aria-invalid={attempted && feeProblem ? true : undefined}
                />
              </div>
              {attempted && feeProblem && <p className="mt-1 text-sm text-rose-700 dark:text-rose-300">{feeProblem}</p>}
            </section>}

            {units.length > 1 && (
              <section>
                <StepHeading n={12} title="Refer to another unit" hint="Optional. After this visit the patient joins that unit's waiting queue - from OPD to Dentistry, say - with your reason." />
                <Label htmlFor="send-to" className="sr-only">Send the patient to another unit</Label>
                <Select id="send-to" className="max-w-xs" value={sendTo} onChange={(e) => setSendTo(e.target.value)}>
                  <option value="">Not sent on - the visit ends here</option>
                  {units.filter((u) => u.id !== visitUnit).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </Select>
                {sendTo && (
                  <div className="mt-2 max-w-xl">
                    <Label htmlFor="send-reason">Reason for referral</Label>
                    <Input id="send-reason" className="mt-1" maxLength={200} value={sendReason} placeholder="e.g. Dental caries - for extraction" onChange={(e) => setSendReason(e.target.value)} />
                  </div>
                )}
              </section>
            )}

            {laterProblem && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{laterProblem}</p>}
            <div className="space-y-2">
              <Button type="submit" disabled={loading} className="w-full">
                {loading && !finishingLater ? 'Saving record...' : continuing ? 'Finish the visit (works offline)' : 'Save consultation (works offline)'}
              </Button>
              {(requestsToSend > 0 || requestsSent > 0) && (
                <>
                  <Button type="button" variant="outline" disabled={loading} className="w-full" onClick={(e) => void handleSubmit(e, true)}>
                    {loading && finishingLater ? 'Sending...' : requestsToSend > 0 ? 'Send to lab and imaging - finish the visit when the results are in' : 'Save notes - keep waiting for the results'}
                  </Button>
                  <p className="text-center text-xs text-slate-500 dark:text-slate-400">The diagnosis and prescription can wait. See other patients meanwhile: you are told as each result comes in, and the visit waits under Consultations.</p>
                </>
              )}
              <Button type="button" variant="ghost" disabled={loading || !patient} className="w-full" onClick={saveDraftForLater}>
                Save as a draft - finish it later
              </Button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}

type SentImaging = { id: string; examination: string; modality: string; status: string; urgent?: boolean; impression?: string | null; findings?: string | null };

const RESULT_STYLE = 'rounded-md border border-slate-200 px-3 py-2 text-sm dark:border-slate-700';

/** The tests already asked for at this visit, each with its result when the lab has entered it. */
function SentTestsList({ tests }: { tests: LocalLabTest[] }) {
  return (
    <ul className="mb-3 space-y-2" aria-label="Tests requested at this visit">
      {tests.map((t) => (
        <li key={t.id} className={RESULT_STYLE}>
          <p className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">{t.testName}</span>
            <span className={`rounded px-2 py-0.5 text-xs font-medium ${t.status === 'COMPLETED' ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200' : t.status === 'CANCELLED' ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'}`}>
              {t.status === 'COMPLETED' ? (t.verifiedAt ? 'Result verified' : 'Result in - not yet verified') : t.status === 'CANCELLED' ? 'Cancelled' : 'Waiting for the result'}
            </span>
          </p>
          {t.status === 'COMPLETED' && (t.values?.length
            ? <div className="mt-1"><LabValuesTable values={t.values} comment={t.comment} /></div>
            : <p className="mt-1 whitespace-pre-wrap text-slate-700 dark:text-slate-300">{t.results}</p>)}
        </li>
      ))}
    </ul>
  );
}

/** The imaging already asked for at this visit, with the report's conclusion when it is written. */
function SentImagingList({ requests }: { requests: SentImaging[] }) {
  return (
    <ul className="mb-3 space-y-2" aria-label="Imaging requested at this visit">
      {requests.map((r) => (
        <li key={r.id} className={RESULT_STYLE}>
          <p className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">{r.examination} <span className="text-xs font-normal text-slate-500">({modalityLabel(r.modality)})</span></span>
            <span className={`rounded px-2 py-0.5 text-xs font-medium ${r.status === 'REPORTED' ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200' : r.status === 'CANCELLED' ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'}`}>
              {r.status === 'REPORTED' ? 'Reported' : r.status === 'CANCELLED' ? 'Cancelled' : 'Waiting for the report'}
            </span>
          </p>
          {r.status === 'REPORTED' && (
            <>
              {r.findings && <p className="mt-1 whitespace-pre-wrap text-slate-700 dark:text-slate-300">{r.findings}</p>}
              {r.impression && <p className="mt-1"><strong className="font-medium">Impression:</strong> {r.impression}</p>}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

export default function RecordConsultation() {
  return (
    <Suspense fallback={<div className="p-8">Loading consultation form...</div>}>
      <RecordConsultationForm />
    </Suspense>
  );
}
