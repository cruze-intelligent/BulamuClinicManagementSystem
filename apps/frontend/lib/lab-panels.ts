// Result templates for the lab tests that report several values (a blood count,
// kidney and liver tests, lipids, urinalysis...): each parameter with its unit
// and an adult reference range, so the result is entered value by value, the
// reference range appears by itself, and a value outside it is flagged High or
// Low - as a laboratory report sets it out.
//
// The ranges are common adult reference intervals (by sex where they differ).
// A lab whose own analyser or method gives other ranges - or a child, whose
// ranges differ - changes the range on the result before saving: what is saved
// and printed is the range the lab entered. Tests not listed here keep a single
// free-text result.

import unitOptions from '../../backend/src/lib/lab-unit-options.json';
import { labOrderKey } from './lab-tests-catalog';

export const LAB_UNIT_OPTIONS: ReadonlyMap<string, readonly string[]> = new Map(Object.entries(unitOptions));
export type LabUnitDefault = { parameter: string; unit: string; low: number | null; high: number | null };
export const TFT_NAME = 'Thyroid function tests (TFTs)';
export const TT3_NAME = 'Total T3 (TT3)';
export const TT4_NAME = 'Total T4 (TT4)';
const TOTAL_T3: LabParameter = { name: TT3_NAME, unit: 'nmol/L' };
const TOTAL_T4: LabParameter = { name: TT4_NAME, unit: 'nmol/L' };

export type LabRange = { low?: number; high?: number };
export type LabParameter = {
  name: string;
  unit?: string;
  /** Numeric range: one for everyone, or by sex. */
  range?: LabRange;
  male?: LabRange;
  female?: LabRange;
  /** For a parameter read as words (urinalysis): the normal reading, e.g. "Negative". */
  normal?: string;
};
export type LabPanel = { test: string; parameters: LabParameter[] };

/** One parameter's result as entered (and saved): its value, unit and the reference range used. */
export type LabValue = { name: string; value: string; unit?: string | null; low?: number | null; high?: number | null; normal?: string | null; flag?: LabFlag };
export type LabFlag = 'H' | 'L' | 'A' | null;

const r = (low?: number, high?: number): LabRange => ({ low, high });

export const LAB_PANELS: LabPanel[] = [
  {
    // As the facility's 3-part haematology analyser prints it: its parameters,
    // units and reference ranges (by sex for RBC, HGB and HCT). Parameters
    // marked * are the analyser's research indices - printed with no range.
    test: 'Complete blood count (CBC)',
    parameters: [
      { name: 'WBC', unit: '10^3/uL', range: r(3.5, 9.5) },
      { name: 'Lym%', unit: '%', range: r(20.0, 50.0) },
      { name: 'Gran%', unit: '%', range: r(40.0, 75.0) },
      { name: 'Mid%', unit: '%', range: r(3.0, 10.0) },
      { name: 'Lym#', unit: '10^3/uL', range: r(1.1, 3.2) },
      { name: 'Gran#', unit: '10^3/uL', range: r(1.8, 6.3) },
      { name: 'Mid#', unit: '10^3/uL', range: r(0.1, 0.6) },
      { name: '*GLR' },
      { name: '*PLR' },
      { name: 'RBC', unit: '10^6/uL', male: r(4.3, 5.8), female: r(3.8, 5.1) },
      { name: 'HGB', unit: 'g/dL', male: r(13.0, 17.5), female: r(11.5, 15.0) },
      { name: 'HCT', unit: '%', male: r(40.0, 50.0), female: r(35.0, 45.0) },
      { name: 'MCV', unit: 'fL', range: r(82.0, 100.0) },
      { name: 'MCH', unit: 'pg', range: r(27.0, 34.0) },
      { name: 'MCHC', unit: 'g/dL', range: r(31.6, 35.4) },
      { name: 'RDW-CV', unit: '%', range: r(11.5, 14.5) },
      { name: 'RDW-SD', unit: 'fL', range: r(35.0, 56.0) },
      { name: '*RDWI' },
      { name: '*Micro%', unit: '%' },
      { name: '*Micro#', unit: '10^6/uL' },
      { name: '*Macro%', unit: '%' },
      { name: '*Macro#', unit: '10^6/uL' },
      { name: '*Mentzer index' },
      { name: 'PLT', unit: '10^3/uL', range: r(125, 350) },
      { name: 'MPV', unit: 'fL', range: r(6.5, 12.0) },
      { name: 'PDW', unit: 'fL', range: r(9.0, 17.0) },
      { name: 'PCT', unit: '%', range: r(0.108, 0.282) },
      { name: 'P-LCR', unit: '%', range: r(11.0, 45.0) },
      { name: 'P-LCC', unit: '10^9/L', range: r(30, 90) },
    ],
  },
  { test: 'Haemoglobin (Hb)', parameters: [{ name: 'Haemoglobin', unit: 'g/dL', male: r(13.0, 17.0), female: r(12.0, 15.5) }] },
  { test: 'Erythrocyte sedimentation rate (ESR)', parameters: [{ name: 'ESR', unit: 'mm/hr', male: r(0, 15), female: r(0, 20) }] },
  { test: 'Random blood sugar (RBS)', parameters: [{ name: 'Random blood glucose', unit: 'mmol/L', range: r(3.9, 7.8) }] },
  { test: 'Fasting blood sugar (FBS)', parameters: [{ name: 'Fasting blood glucose', unit: 'mmol/L', range: r(3.9, 5.6) }] },
  { test: 'HbA1c', parameters: [{ name: 'HbA1c', unit: '%', range: r(4.0, 5.6) }] },
  {
    test: 'Renal function tests (urea, creatinine, electrolytes)',
    parameters: [
      { name: 'Urea', unit: 'mmol/L', range: r(2.5, 7.8) },
      { name: 'Creatinine', unit: 'umol/L', male: r(62, 106), female: r(44, 80) },
      { name: 'Sodium (Na)', unit: 'mmol/L', range: r(135, 145) },
      { name: 'Potassium (K)', unit: 'mmol/L', range: r(3.5, 5.1) },
      { name: 'Chloride (Cl)', unit: 'mmol/L', range: r(98, 107) },
      { name: 'Bicarbonate (HCO3)', unit: 'mmol/L', range: r(22, 29) },
    ],
  },
  {
    test: 'Liver function tests (LFTs)',
    parameters: [
      { name: 'ALT', unit: 'U/L', male: r(7, 45), female: r(7, 35) },
      { name: 'AST', unit: 'U/L', range: r(8, 40) },
      { name: 'ALP', unit: 'U/L', range: r(40, 130) },
      { name: 'GGT', unit: 'U/L', male: r(10, 71), female: r(6, 42) },
      { name: 'Total bilirubin', unit: 'umol/L', range: r(3, 21) },
      { name: 'Direct bilirubin', unit: 'umol/L', range: r(0, 5) },
      { name: 'Total protein', unit: 'g/L', range: r(60, 80) },
      { name: 'Albumin', unit: 'g/L', range: r(35, 52) },
    ],
  },
  {
    test: 'Lipid profile',
    parameters: [
      { name: 'Total cholesterol', unit: 'mmol/L', range: r(undefined, 5.2) },
      { name: 'HDL cholesterol', unit: 'mmol/L', male: r(1.0), female: r(1.2) },
      { name: 'LDL cholesterol', unit: 'mmol/L', range: r(undefined, 3.4) },
      { name: 'Triglycerides', unit: 'mmol/L', range: r(undefined, 1.7) },
    ],
  },
  {
    test: TFT_NAME,
    parameters: [
      { name: 'TSH', unit: 'mIU/L', range: r(0.4, 4.0) },
      TOTAL_T3,
      TOTAL_T4,
      { name: 'Free T4', unit: 'pmol/L', range: r(12, 22) },
      { name: 'Free T3', unit: 'pmol/L', range: r(3.1, 6.8) },
    ],
  },
  { test: TT3_NAME, parameters: [TOTAL_T3] },
  { test: TT4_NAME, parameters: [TOTAL_T4] },
  {
    test: 'Coagulation profile (PT/INR, APTT)',
    parameters: [
      { name: 'Prothrombin time (PT)', unit: 's', range: r(11, 13.5) },
      { name: 'INR', range: r(0.8, 1.2) },
      { name: 'APTT', unit: 's', range: r(25, 35) },
    ],
  },
  { test: 'Serum uric acid', parameters: [{ name: 'Uric acid', unit: 'mmol/L', male: r(0.2, 0.42), female: r(0.14, 0.36) }] },
  { test: 'C-reactive protein (CRP)', parameters: [{ name: 'CRP', unit: 'mg/L', range: r(0, 5) }] },
  { test: 'Prostate specific antigen (PSA)', parameters: [{ name: 'Total PSA', unit: 'ng/mL', range: r(0, 4) }] },
  { test: 'Serum calcium', parameters: [{ name: 'Calcium (adjusted)', unit: 'mmol/L', range: r(2.15, 2.55) }] },
  { test: 'CD4 count', parameters: [{ name: 'CD4', unit: 'cells/uL', range: r(500, 1500) }] },

  // Hormones. A woman's estradiol, progesterone, FSH and LH depend on the day of
  // her cycle (and on pregnancy or menopause), so no one range is filled in for
  // her: the lab writes the range for the phase. `female: {}` keeps a man's
  // range from being offered for a woman.
  { test: 'Estradiol (E2)', parameters: [{ name: 'Estradiol', unit: 'pmol/L', male: r(41, 159), female: {} }] },
  { test: 'Progesterone', parameters: [{ name: 'Progesterone', unit: 'nmol/L', male: r(0.16, 0.47), female: {} }] },
  { test: 'Prolactin', parameters: [{ name: 'Prolactin', unit: 'ng/mL', male: r(4.0, 15.2), female: r(4.8, 23.3) }] },
  { test: 'Follicle stimulating hormone (FSH)', parameters: [{ name: 'FSH', unit: 'IU/L', male: r(1.5, 12.4), female: {} }] },
  { test: 'Luteinising hormone (LH)', parameters: [{ name: 'LH', unit: 'IU/L', male: r(1.7, 8.6), female: {} }] },
  // AMH falls with age: the lab writes the range for the woman's age.
  { test: 'Anti-Mullerian hormone (AMH)', parameters: [{ name: 'AMH', unit: 'ng/mL' }] },
  { test: 'Testosterone (total)', parameters: [{ name: 'Testosterone', unit: 'nmol/L', male: r(8.6, 29.0), female: r(0.29, 1.67) }] },

  // Cardiac marker ranges are set by the facility's assay.
  { test: 'Troponin I', parameters: [{ name: 'Troponin I', unit: 'ng/mL' }] },
  { test: 'Creatine kinase-MB (CK-MB)', parameters: [{ name: 'CK-MB', unit: 'ng/mL', range: r(0, 5) }] },
  { test: 'Creatine kinase (CK, total)', parameters: [{ name: 'CK (total)', unit: 'U/L', male: r(39, 308), female: r(26, 192) }] },
  { test: 'NT-proBNP', parameters: [{ name: 'NT-proBNP', unit: 'pg/mL', range: r(undefined, 125) }] },
  { test: 'D-dimer', parameters: [{ name: 'D-dimer', unit: 'mg/L FEU', range: r(undefined, 0.5) }] },

  // Tumour markers: the usual upper limits.
  { test: 'CA 19-9', parameters: [{ name: 'CA 19-9', unit: 'U/mL', range: r(undefined, 37) }] },
  { test: 'Beta hCG (quantitative)', parameters: [{ name: 'Beta hCG', unit: 'mIU/mL', range: r(undefined, 5) }] },
  { test: 'CA 125', parameters: [{ name: 'CA 125', unit: 'U/mL', range: r(undefined, 35) }] },
  { test: 'Carcinoembryonic antigen (CEA)', parameters: [{ name: 'CEA', unit: 'ng/mL', range: r(undefined, 5) }] },
  { test: 'Alpha-fetoprotein (AFP)', parameters: [{ name: 'AFP', unit: 'ng/mL', range: r(undefined, 10) }] },
  {
    test: 'Urinalysis',
    parameters: [
      { name: 'Colour', normal: 'Yellow' },
      { name: 'Appearance', normal: 'Clear' },
      { name: 'pH', range: r(4.5, 8.0) },
      { name: 'Specific gravity', range: r(1.005, 1.03) },
      { name: 'Protein', normal: 'Negative' },
      { name: 'Glucose', normal: 'Negative' },
      { name: 'Ketones', normal: 'Negative' },
      { name: 'Blood', normal: 'Negative' },
      { name: 'Bilirubin', normal: 'Negative' },
      { name: 'Urobilinogen', normal: 'Normal' },
      { name: 'Nitrite', normal: 'Negative' },
      { name: 'Leucocytes', normal: 'Negative' },
      { name: 'Microscopy', normal: 'Nil significant' },
    ],
  },
];

/** The template for a test, by its name as the lab list writes it. */
/** A blood count's cell lines (white cells, red cells, platelets): shown in bold, as on the analyser's printout. */
export const isCellLine = (name: string) => /^(WBC|RBC|PLT)$/i.test(name.trim());

/** The analyser marks research parameters with *. They have no clinical flag or interval. */
export const isResearchParameter = (name: string) => name.trim().startsWith('*');

export function labPanelFor(testName: string): LabPanel | undefined {
  const wanted = labOrderKey(testName);
  return LAB_PANELS.find((p) => p.test.toLowerCase() === wanted);
}

/** The range that applies to this patient: by sex where it differs, else the common one. */
export function rangeFor(parameter: LabParameter, sex?: string | null): LabRange | undefined {
  const s = (sex ?? '').toUpperCase();
  if (parameter.male || parameter.female) {
    if (s === 'MALE') return parameter.male ?? parameter.range;
    if (s === 'FEMALE') return parameter.female ?? parameter.range;
    // Never silently apply a male interval when the patient's sex is not known.
    return parameter.range;
  }
  return parameter.range ?? parameter.male ?? parameter.female;
}

/** The empty result rows for a test, with this patient's reference ranges filled in. */
export function blankValues(panel: LabPanel, sex?: string | null, ageYears?: number | null, preferences: readonly LabUnitDefault[] = []): LabValue[] {
  // The CBC template contains common adult ranges only. Do not show or flag a
  // child against adult intervals; the lab enters its analyser's age-specific
  // range on the result, which is then saved and printed with that result.
  const pediatricCbc = panel.test === 'Complete blood count (CBC)' && ageYears !== null && ageYears !== undefined && ageYears < 18;
  return panel.parameters.map((p) => {
    const preference = preferences.find((item) => item.parameter === p.name && LAB_UNIT_OPTIONS.get(p.name)?.includes(item.unit));
    if (preference) {
      // Facility limits describe the lab's adult assay, not a paediatric or unknown-age interval.
      const adult = ageYears != null && ageYears >= 18;
      return { name: p.name, value: '', unit: preference.unit, low: adult ? preference.low : null, high: adult ? preference.high : null, normal: null };
    }
    const range = pediatricCbc ? undefined : rangeFor(p, sex);
    return { name: p.name, value: '', unit: p.unit, low: range?.low ?? null, high: range?.high ?? null, normal: p.normal ?? null };
  });
}

/**
 * High or Low against the reference range, for a number ("<0.5" and ">300" read
 * as the number); Abnormal for a word reading that differs from the normal one
 * ("Positive" where "Negative" is normal). Nothing when there is no range, or no value.
 */
export function flagFor(value: string, low?: number | null, high?: number | null, normal?: string | null): LabFlag {
  const text = value.trim();
  if (!text) return null;
  const n = Number(text.replace(/^[<>]=?\s*/, '').replace(/,/g, ''));
  if (Number.isFinite(n) && /\d/.test(text)) {
    if (low !== null && low !== undefined && n < low) return 'L';
    if (high !== null && high !== undefined && n > high) return 'H';
    return null;
  }
  if (normal && text.toLowerCase() !== normal.toLowerCase() && !/^(nil|neg|normal|none|not seen)/i.test(text)) return 'A';
  return null;
}

export const FLAG_WORDS: Record<Exclude<LabFlag, null>, string> = { H: 'High', L: 'Low', A: 'Abnormal' };

/** A missing reference cannot establish that a result is within its normal range. */
export const hasReference = (v: Pick<LabValue, 'low' | 'high' | 'normal'>) => v.low != null || v.high != null || !!v.normal?.trim();

/** Explicit staff action only: keep measured values and every existing/custom interval. */
export function fillEmptyReferences(values: LabValue[], defaults: LabValue[]): LabValue[] {
  return values.map((value) => {
    if (isResearchParameter(value.name) || hasReference(value)) return value;
    const template = defaults.find((row) => row.name === value.name && (row.unit ?? null) === (value.unit ?? null));
    return template && hasReference(template)
      ? { ...value, low: template.low, high: template.high, normal: template.normal, flag: null }
      : value;
  });
}

/** "(3.5 - 5.1)", "(< 5.2)", "(> 1.0)", "Negative" - the reference as printed. */
export function referenceText(v: Pick<LabValue, 'low' | 'high' | 'normal'>): string {
  const has = (x: number | null | undefined): x is number => x !== null && x !== undefined;
  if (has(v.low) && has(v.high)) return `${v.low} - ${v.high}`;
  if (has(v.high)) return `< ${v.high}`;
  if (has(v.low)) return `> ${v.low}`;
  return v.normal ?? '';
}
