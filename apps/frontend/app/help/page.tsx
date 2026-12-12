'use client';

import { useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronDown,
  CreditCard,
  DatabaseZap,
  FileQuestion,
  GraduationCap,
  Search,
  ShieldCheck,
  Stethoscope,
  Users,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { openOnboardingTour } from '@/components/onboarding-tour';
import { CommentsSection } from '@/components/comments-section';
import { InstallGuide } from '@/components/install-guide';

type Faq = { question: string; answer: string; steps?: string[]; note?: string };
type FaqCategory = { title: string; description: string; icon: typeof Users; items: Faq[] };

const faqCategories: FaqCategory[] = [
  {
    title: 'Getting started',
    description: 'Sign in, learn the layout, and keep your account and device ready for work.',
    icon: BookOpen,
    items: [
      {
        question: 'How do I get the latest update if a change is not showing?',
        answer:
          'When a new version is available, a brief notice appears. Save your current work, then open Notifications and choose Refresh now. If the change still does not appear, close all Bulamu tabs or the installed app and reopen it while online. Do not clear site data or uninstall the app while records or drafts are unsynced. If printing fails, follow the message in the document window; you can save the PDF and open it in a PDF reader to print.',
      },
      {
        question: 'Why are some CBC reference and flag columns blank?',
        answer:
          'Parameters marked * are research results and intentionally have no reference interval or clinical flag. For other parameters, a blank column means no interval was saved. Laboratory staff can use Edit result and references, or an authorised amendment for a verified result, then Fill empty references from template and review the intervals for the patient’s age, sex and analyser before saving. Existing custom ranges are kept. Blank columns remain blank on reports.',
      },
      {
        question: 'How do I sign in?',
        answer:
          'Use the email address and password your facility administrator created for you. If your facility is new, the administrator account is created first, and it then creates accounts for clinicians and staff.',
      },
      {
        question: 'Where should I start if I am new to Bulamu?',
        answer:
          'Use the guided tour to see the tools available for your role. The menu shows the pages you are allowed to use. Start with Patients to find or register someone, then use the relevant work area for their visit, tests, medicines or admission.',
        steps: [
          'Choose the guided tour near the top of this Help page.',
          'Open Help & FAQ whenever you need a written explanation.',
          'If a menu item is not visible, ask your facility administrator to check your role and access.',
        ],
      },
      {
        question: 'How do I find a patient?',
        answer:
          'Use patient search from the dashboard or Patients. Search by patient name, phone or patient ID, then open the matching record. Confirm the patient and facility before entering or printing clinical information.',
      },
      {
        question: 'Can I install Bulamu on my phone or tablet?',
        answer:
          'Yes - straight from the browser, no app store needed: Chrome on Android and computers, Safari on iPhone and iPad. The step-by-step guide for each device is at the top of this page (and at bulamu.site/install for staff who have not signed in yet). Installed, it keeps working without internet.',
      },
      {
        question: 'How long do I stay signed in?',
        answer:
          'For 12 hours - a full shift. Tick "Keep me signed in for 30 days" when signing in to stay signed in on that device for a month; use it only on a device that is yours. Changing or resetting your password signs you out everywhere. Offline, you are never signed out in the middle of work - it waits until the device is back online.',
      },
      {
        question: 'Can I keep personal notes or reminders?',
        answer:
          'Yes. Open Notes from the menu to jot down important points, one bullet per line, and add an optional reminder date. Notes are private to your account and are separate from patient records; use the patient record for patient details.',
      },
      {
        question: "How do I correct a patient's details, or remove a patient registered by mistake?",
        answer:
          'Open the patient and choose Edit details to correct their name, phone, address or next of kin - front desk, nurses, doctors and administrators can do this, and each change is recorded. Administrators also see Delete patient, for test or duplicate registrations: the patient leaves every list, but nothing is erased.',
      },
      {
        question: 'Does Bulamu collect money from our patients?',
        answer:
          "No - patients pay your facility as they always have, in cash, by mobile money, card, bank or insurance. Bulamu keeps the record: what each patient was charged and every payment your staff recorded. The only payment Bulamu takes is your facility's subscription, through Pesapal.",
      },
      {
        question: 'How do we keep a full bill for every patient?',
        answer:
          "A fee entered when a visit is recorded opens the patient's bill. Under Bills & Payments, open it to add the rest of their care: the lab tests and medicines from the visit and any nights on a ward are listed ready to add (medicines at their stock price; tests and ward nights at the price you last charged). Use New bill for anything outside a visit, such as medicine sold over the counter. A test or medicine can only be billed once.",
      },
      {
        question: 'How do we record a payment and give a receipt?',
        answer:
          "Open the bill, choose how the patient paid, and record the amount - all of the balance or part of it, with the mobile money transaction ID or insurance number where there is one. Each payment gets your facility's next receipt number. Print the receipt, or send it by SMS, WhatsApp or email. Front desk, clinicians and pharmacists can record payments; a payment taken by mistake is voided by an administrator, with the reason, and stays on record marked VOID.",
      },
      {
        question: 'How do we balance the cash at the end of the day?',
        answer:
          "Each member of staff sees what they received today on Bills & Payments, to hand over. Administrators open Finances: the day's takings by method and by person, every receipt, and the cash that should be in the drawer (cash received less cash paid out). The month view sets money received against expenses, shows what is still owed, and downloads as a spreadsheet for your books.",
      },
      {
        question: 'How do I put our logo on documents?',
        answer:
          'An administrator opens Facility in the menu and uploads a PNG or JPEG under 500 KB. It is printed on your invoices, prescriptions, referral letters and discharge summaries, which are also signed with the name and role of the clinician responsible and say who printed them.',
      },
      {
        question: 'How are lab results recorded and checked?',
        answer:
          "A clinician orders the test (offline too) and the lab technician - or a nurse where there is none - records the result on the Lab page. The clinician who ordered it is asked to verify it; only then is the patient told, and the result is locked. A verified result can be amended by a doctor or administrator, with a reason that is kept in the activity log. Every result shows who entered and who verified it.",
      },
      {
        question: 'How do I manage my staff accounts?',
        answer:
          'Administrators use Staff in the menu to add people, correct a name or email, change a role, reset a forgotten password, and deactivate anyone who has left (they can be reactivated). An account added by mistake can be deleted; one someone has worked under is deactivated instead, so records keep showing who made them.',
      },
      {
        question: 'I forgot my password - what do I do?',
        answer:
          'Use "Forgot password" on the sign-in page. A reset link is emailed to your account address and expires after one hour.',
      },
    ],
  },
  {
    title: 'Facility administration',
    description: 'Facility settings, staff access, subscriptions, and administrative changes.',
    icon: ShieldCheck,
    items: [
      {
        question: 'How does a new facility get approved?',
        answer:
          'A facility registers through the public sign-up form. An administrator then reviews the request, confirms the facility type, and approves or rejects it. Approval starts a two-week free trial and creates the facility\'s first admin account.',
      },
      {
        question: 'How do I add staff accounts to my facility?',
        answer:
          'From Staff in the sidebar, an admin can create accounts for doctors, nurses, pharmacists, and front desk staff, and deactivate accounts for staff who leave.',
      },
      {
        question: 'How do I manage my facility\'s subscription?',
        answer:
          'From Billing, an admin can see the current trial or subscription status and pay through Pesapal. Payment receipts are emailed automatically and stay available for download under Payment History.',
      },
      {
        question: 'What happens if a facility subscription expires?',
        answer:
          'A subscription lapse restricts facility staff from saving new facility changes until renewal or an approved grace period. Existing records remain available for viewing. Patient accounts use separate sign-in rules and remain available to patients for existing portal records and appointment requests; staff access is needed to confirm those requests or save new facility work.',
        note: 'A subscription lapse does not itself delete patient accounts or clinical records. Retention and any account closure follow their separate documented processes.',
      },
      {
        question: 'How should I handle facility changes waiting for review?',
        answer:
          'Some facility details need operator review after the facility has used its direct-change allowance. The current details stay in place while a request is pending. An administrator can view the request and its status on Facility. Approval applies the change; rejection includes a reason so the facility can correct and resubmit it.',
      },
    ],
  },
  {
    title: 'Patients & clinical care',
    description: 'Registration, appointments, consultations, referrals, and continuity of care.',
    icon: Stethoscope,
    items: [
      {
        question: 'How do I register a new patient?',
        answer:
          'From Patients, use Register Patient to capture demographics, location, next of kin, and consent. Registration works without internet and is sent automatically once a connection is available.',
      },
      {
        question: 'How do I book an appointment and record a consultation?',
        answer:
          'Book a visit from Appointments, then record the consultation once the patient is seen: presenting complaints, one or more diagnoses (search by name or ICD-10 code, and mark a diagnosis Suspected while it is still a working diagnosis), your assessment and plan, and each prescription with its strength, route, dose, frequency and duration. A printable prescription is available from the consultation history. Each consultation can generate an invoice automatically.',
      },
      {
        question: 'How does the waiting room work?',
        answer:
          'Reception checks booked patients in as they arrive and can add walk-ins from the waiting-room panel. Patients are ordered by arrival time; a stepped-out patient keeps their place. Filter by unit, search by name, patient ID or phone, and choose whether to view all arrivals, walk-ins or bookings.',
        steps: [
          'Check the patient and unit before checking them in.',
          'Use Step out if they are temporarily away and Back when they return.',
          'Use Finish visit only when a test-only patient has completed their visit and does not need a diagnosis or consultation note.',
        ],
        note:
          'Checked-in arrivals leave the active waiting list after 24 hours. This removes them only from the active queue; it does not delete the patient, appointment, lab, scan or clinical records.',
      },
      {
        question: 'A patient came only for a lab test or scan. How can I finish the visit without entering a diagnosis?',
        answer:
          'Open the patient’s waiting-room row and choose Finish visit, then confirm. Bulamu marks the appointment complete without creating a consultation or diagnosis. Use this after their test-only visit is finished. If they still need a clinician, leave them in the queue.',
      },
      {
        question: 'Why does a completed patient still show a sync status?',
        answer:
          'Completed describes the visit status; Pending Sync means this device has not yet received confirmation that the update reached Bulamu. The appointment leaves the active waiting queue immediately on this device. Keep Bulamu open and online, use Sync queue updates in the waiting room, and check the status again. If it says not saved, open Sync activity and review the reason before re-entering anything.',
        note: 'Do not clear browser or site data to fix sync; unsent work is kept on this device.',
      },
      {
        question: 'Can I request tests before a diagnosis is ready?',
        answer:
          'Yes. Record the visit symptoms, add lab tests or imaging requested, and save the visit as waiting for results where that option is available. The visit remains available to continue when results return. Finish the diagnosis and treatment plan when clinically appropriate; do not invent a diagnosis just to clear a test-only patient from the queue.',
      },
      {
        question: 'Can I track reproductive health information?',
        answer:
          'Yes. For female patients, a patient\'s record can include cycle history, family planning method, and pregnancy status, which also feeds directly into HMIS reporting.',
      },
      {
        question: 'How do I refer a patient to another facility?',
        answer:
          'From Referrals, choose the patient and the receiving facility, give the reason, the urgency (routine, urgent or emergency) and a clinical summary, and confirm that the patient agreed. Print the referral letter for the patient to carry. The receiving facility is notified at once, and you are told when they accept, decline or complete it. A patient referred to you can be registered at your facility in one step from the referral.',
      },
      {
        question: 'How do admissions and wards work?',
        answer:
          'An admin sets up the wards and their beds under Wards. Clinicians admit a patient to a bed, nurses record observations (temperature, pulse, BP, respiratory rate, SpO2, weight) and notes, and patients can be moved between wards. A doctor or clinical officer discharges the patient - home, or by referral - with a final diagnosis, a summary and follow-up instructions, and prints the discharge summary.',
      },
      {
        question: 'How do I request a lab test or scan for an admitted patient?',
        answer:
          'Open Wards, select the admitted patient, and use the Lab requests or Imaging requests section. These requests are linked to the admission so the relevant team can work them without putting the patient through the outpatient waiting queue again. When results or a report are ready, they are available with that patient’s clinical record.',
        note: 'Use the outpatient queue for people waiting to be seen at the facility. An admitted patient remains on the ward workflow.',
      },
      {
        question: 'Can a patient see records from another facility?',
        answer:
          'Only if the patient approves. If they have a Bulamu Patient Portal account linked to your facility, ask from their record: they approve with their own password or a code sent to them, or later from their portal. You then see their allergies, diagnoses, medicines, lab results and hospital stays from other facilities - never reproductive-health records, private clinical notes, documents or bills. Every view is logged, and the patient can stop sharing at any time. Facility subscription expiry does not itself disable patient sign-in.',
      },
    ],
  },
  {
    title: 'Pharmacy & laboratory',
    description: 'Medicines, stock, lab requests, results, verification, and patient treatment.',
    icon: Users,
    items: [
      {
        question: 'How do I manage medicine stock?',
        answer:
          'From Inventory, track medicine quantities, reorder levels and expiry dates. Pharmacists and admins are notified when a medicine falls to its reorder level, when it runs out, when it is within two months of expiry, and when it has expired.',
      },
      {
        question: 'How do I record a medicine given to an admitted patient?',
        answer:
          'Open Nursing, select the patient, and choose Record treatment on the prescribed medicine. Enter what was administered and save it. If the patient did not receive the dose, use the appropriate not-given option and record the reason instead of recording a dose as given.',
        note:
          'A prescription is the order; an administration is the dose actually recorded as given. Do not create an administration to change or replace the prescription.',
      },
      {
        question: 'How do I request and record lab tests?',
        answer:
          'From a consultation, add the requested tests before saving the visit; or, for a patient who came only for tests, request a test from Lab Tests. The request appears in the lab worklist and the relevant staff are notified. Results are entered on the Lab page. Verification releases the result and triggers the appropriate notification.',
      },
      {
        question: 'Can I change lab units or reference ranges?',
        answer:
          'On a result, use Amend result and references when your role allows it. Choose the correct unit and reference interval for the analyser and the patient’s age and sex; do not convert a result or reuse a range from a different unit. Facility Lab unit defaults let an administrator choose defaults for supported parameters for new results. Defaults do not silently change saved results.',
        note:
          'Parameters marked with * are research parameters and intentionally have no reference interval or clinical flag. Keep those fields blank.',
      },
      {
        question: 'Where can nurses see prescriptions and record a dose given?',
        answer:
          'Open Nursing and find the patient in the admissions list. Open the patient to see their active prescribed medicines, then select Record treatment beside the medicine that was given. Enter the administration details and save. The chart records administrations separately from the prescription, so the prescribed order remains visible.',
      },
      {
        question: 'How do I record a scan report?',
        answer:
          'Open Imaging and switch to the waiting requests. Open the patient’s request, choose Write report, and enter the findings and impression before saving. The report is linked to the patient and the request; staff can open the reported list later to review it.',
        note:
          'Standalone scan reports print with larger text to use the A4 page. Laboratory-result print layouts are separate.',
      },
    ],
  },
  {
    title: 'Reports',
    description: 'Facility reporting, exports, and national reporting workflows.',
    icon: BarChart3,
    items: [
      {
        question: 'What is the HMIS 105 report?',
        answer:
          'It\'s Uganda\'s standard outpatient reporting format, generated automatically from Bulamu\'s recorded data across attendance, epidemic surveillance, essential medicines, family planning, maternal health, and referrals.',
      },
      {
        question: 'What is the FHIR export for?',
        answer:
          'It exports your patients\' records in FHIR, the international standard format for health records, so they can be moved into other systems such as UgandaEMR, OpenMRS or Bahmni.',
      },
      {
        question: 'What does the DHIS2 push do?',
        answer:
          'For facilities with DHIS2 integration configured, this pushes the current HMIS 105 report directly into Uganda\'s national DHIS2 system instead of filing it manually.',
      },
      {
        question: 'How do I prepare my facility report?',
        answer:
          'Open Reports, choose the report type and period, then review the figures before downloading or sending them. Monthly reports use the selected month and year. The HMIS 105 report is the outpatient report; the dashboard, finance and activity reports show different measures and should not be treated as interchangeable.',
      },
      {
        question: 'Where can a super administrator get the annual system report?',
        answer:
          'A super administrator opens Analytics, chooses the year in the annual system report control, and selects Annual system report (PDF). The generated report summarizes platform performance by area. This is a platform-wide report, separate from a facility’s monthly HMIS 105 report.',
      },
    ],
  },
  {
    title: 'Working without internet',
    description: 'Understand local saves, syncing, retries, and resolving unsaved changes.',
    icon: DatabaseZap,
    items: [
      {
        question: 'Does Bulamu work without an internet connection?',
        answer:
          'Yes. Patients, appointments, visits and stock are saved on the device and sent automatically when the connection returns, so day-to-day work carries on during outages.',
      },
      {
        question: 'How do I know my work has been sent?',
        answer:
          'The sync control near the bottom of the page shows Synced, Offline, Syncing, a pending count or Connection issue. Pending means this device has not yet received a server acknowledgement. Keep Bulamu open while online and use the sync control to retry. The Sync activity page explains changes the server could not accept.',
        steps: [
          'Check that the device has working internet and is signed in.',
          'Use the sync control or the page’s retry action, then wait for Synced.',
          'If a change says Not saved, open Sync activity and review the reason before re-entering it.',
        ],
        note: 'Do not clear browser/site data or uninstall Bulamu while changes are pending. Drafts and unsynced work can be stored on this device.',
      },
      {
        question: 'What happens if the same record is edited offline in two places?',
        answer:
          'If two people change the same record while offline, the most recent change is kept, and the clash is listed on the Activity page so it can be checked.',
      },
      {
        question: 'What if a visit is already complete but still shows a sync status?',
        answer:
          'The visit can be complete on your device while its completion update is still syncing. It leaves the active waiting list immediately on that device. The appointment list shows Completion saving until Bulamu confirms the update. Retry sync while online. If the status changes to Completion not saved, open Sync activity and review the explanation before making another change.',
      },
    ],
  },
  {
    title: 'Account & data security',
    description: 'Privacy, access, notifications, patient sharing, and audit records.',
    icon: CreditCard,
    items: [
      {
        question: 'Who can see patient records?',
        answer:
          'Only signed-in staff at the same facility, scoped by role. Clinical roles see clinical data; front desk and billing roles see only what their workflow needs. Another facility sees nothing unless the patient approves sharing, and even then only clinicians can read it.',
      },
      {
        question: 'Which notifications will I get?',
        answer:
          'Each role is told about what concerns it: pharmacists about prescriptions and stock; nurses about lab orders, admissions and appointment requests; doctors about their own appointments, results of tests they ordered, referrals and admissions; front desk about appointment requests and arriving referrals; admins about stock, referrals, discharges, notes and the subscription. The Notifications page lists everything that applies to you, and lets you switch individual emails off.',
      },
      {
        question: 'How do I reply to a particular chat message?',
        answer:
          'Use the reply action on the specific message before sending your response. The reply keeps the original message in context so the other person can see what you are answering. You can also react to messages with a like.',
      },
      {
        question: 'Where are notifications and email preferences?',
        answer:
          'Open Notifications from the menu to review notices that apply to your role, open any linked work item, and mark notices as read. Where email is available, use Email preferences on that page to choose which notifications are also sent by email. Patient and clinical details are not included in notification emails.',
      },
      {
        question: 'Is patient data encrypted and audited?',
        answer:
          'Yes. Connections are encrypted in transit, and every write to patient, reproductive health, user, and invoice records is captured in an audit log with who made the change and when.',
      },
    ],
  },
];

const ALL_TOPICS = 'all';

export default function HelpPage() {
  const [search, setSearch] = useState('');
  const [topic, setTopic] = useState(ALL_TOPICS);
  const query = search.trim().toLocaleLowerCase();
  const filteredCategories = useMemo(() => faqCategories
    .map((category) => ({
      ...category,
      items: category.items.filter((faq) => !query || [
        category.title,
        faq.question,
        faq.answer,
        ...(faq.steps ?? []),
        faq.note ?? '',
      ].join(' ').toLocaleLowerCase().includes(query)),
    }))
    .filter((category) => (topic === ALL_TOPICS || category.title === topic) && category.items.length > 0),
  [query, topic]);
  const resultCount = filteredCategories.reduce((total, category) => total + category.items.length, 0);

  return (
    <main className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold uppercase text-emerald-700">
            <FileQuestion className="size-4" aria-hidden="true" />
            Help & FAQ
          </div>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950 dark:text-slate-50">
            Guidance for using Bulamu
          </h1>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-600 dark:text-slate-400">
            Step-by-step answers for everyday work, clinical workflows, accounts, and facility administration.
          </p>
        </div>
      </header>

      <Card className="space-y-4 rounded-lg p-4 sm:p-5">
        <div className="grid gap-3 sm:grid-cols-[minmax(14rem,1fr)_minmax(12rem,0.6fr)_auto] sm:items-end">
          <div>
            <Label htmlFor="help-search">Search help</Label>
            <div className="relative mt-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <Input
                id="help-search"
                type="search"
                className="pl-9"
                placeholder="Search a question or task"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
          </div>
          <div>
            <Label htmlFor="help-topic">Filter by topic</Label>
            <Select id="help-topic" className="mt-1" value={topic} onChange={(event) => setTopic(event.target.value)}>
              <option value={ALL_TOPICS}>All topics</option>
              {faqCategories.map((category) => <option key={category.title} value={category.title}>{category.title}</option>)}
            </Select>
          </div>
          {(search || topic !== ALL_TOPICS) && (
            <Button type="button" variant="outline" onClick={() => { setSearch(''); setTopic(ALL_TOPICS); }}>
              <X className="size-4" aria-hidden="true" />Clear filters
            </Button>
          )}
        </div>
        <p className="text-sm text-slate-500 dark:text-slate-400" role="status" aria-live="polite">
          {query || topic !== ALL_TOPICS
            ? `${resultCount} ${resultCount === 1 ? 'answer' : 'answers'} found`
            : `${resultCount} answers across ${faqCategories.length} topics. Choose a question to open its guidance.`}
        </p>
      </Card>

      <Card className="flex flex-col gap-4 rounded-lg border-emerald-200 bg-emerald-50/60 p-5 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900 dark:bg-emerald-950/30">
        <div className="flex items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-md bg-emerald-700 text-white">
            <GraduationCap className="size-5" aria-hidden="true" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-slate-950 dark:text-slate-50">Guided tour</h2>
            <p className="mt-1 text-sm leading-6 text-slate-600 dark:text-slate-400">
              A one-minute tour that points at each tool you use, for your role. It opened by itself the first time you signed in;
              take it again here whenever you like.
            </p>
          </div>
        </div>
        <Button type="button" onClick={openOnboardingTour} className="shrink-0">
          Take the guided tour
        </Button>
      </Card>

      <InstallGuide />

      {filteredCategories.length > 0 ? (
        <section className="space-y-4" aria-label="Help answers">
          {filteredCategories.map((category) => (
            <Card id={`help-${faqSlug(category.title)}`} key={category.title} className="scroll-mt-20 rounded-lg p-4 sm:p-5">
              <div className="flex items-start gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
                <category.icon className="mt-0.5 size-5 shrink-0 text-emerald-700" aria-hidden="true" />
                <div>
                  <h2 className="text-lg font-semibold text-slate-950 dark:text-slate-50">{category.title}</h2>
                  <p className="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">{category.description}</p>
                </div>
                <span className="ml-auto shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                  {category.items.length}
                </span>
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {category.items.map((faq) => (
                  <details key={faq.question} open={!!query} className="group py-1">
                    <summary className="flex cursor-pointer list-none items-start justify-between gap-3 py-3 font-medium text-slate-900 marker:hidden hover:text-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 dark:text-slate-100 dark:hover:text-emerald-300 [&::-webkit-details-marker]:hidden">
                      <span>{faq.question}</span>
                      <ChevronDown className="mt-0.5 size-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180" aria-hidden="true" />
                    </summary>
                    <div className="space-y-3 pb-4 pr-6 text-sm leading-6 text-slate-700 dark:text-slate-300">
                      <p>{faq.answer}</p>
                      {faq.steps && (
                        <ol className="list-decimal space-y-1 pl-5 marker:font-medium marker:text-emerald-800 dark:marker:text-emerald-300">
                          {faq.steps.map((step) => <li key={step}>{step}</li>)}
                        </ol>
                      )}
                      {faq.note && (
                        <p className="rounded-md border-l-2 border-emerald-600 bg-emerald-50 px-3 py-2 text-slate-700 dark:bg-emerald-950/30 dark:text-slate-300">
                          <strong className="font-semibold">Remember:</strong> {faq.note}
                        </p>
                      )}
                    </div>
                  </details>
                ))}
              </div>
            </Card>
          ))}
        </section>
      ) : (
        <Card className="p-8 text-center">
          <Search className="mx-auto size-6 text-slate-400" aria-hidden="true" />
          <h2 className="mt-3 font-semibold text-slate-900 dark:text-slate-100">No matching answers</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Try a shorter search or choose another topic.</p>
          <Button type="button" variant="outline" className="mt-4" onClick={() => { setSearch(''); setTopic(ALL_TOPICS); }}>
            <X className="size-4" aria-hidden="true" />Clear filters
          </Button>
        </Card>
      )}

      <CommentsSection
        entityType="FEEDBACK"
        title="Send feedback or report an issue"
        placeholder="Tell us what's working, what's confusing, or what's broken..."
      />
    </main>
  );
}

function faqSlug(title: string) {
  return title.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
