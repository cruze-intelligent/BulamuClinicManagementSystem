import { describe, expect, it } from 'vitest';
import { generateLabResultsPdf, type LabResultsPdfInput } from '../src/lib/pdf';
import { parseLabValues, summariseValues, type LabValue } from '../src/lib/lab-values';
import { pdfPages, pdfText } from './pdf-text';

const at = new Date('2026-12-02T12:00:00Z');
const researchNames = ['*GLR', '*PLR', '*RDWI', '*Micro%', '*Micro#', '*Macro%', '*Macro#', '*Mentzer index'];
const research: LabValue[] = researchNames.map((name) => ({ name, value: '15.2', unit: null, low: 900, high: 901, normal: null, flag: 'H' }));
const test = (values: LabValue[], id = 'cbc'): LabResultsPdfInput['tests'][number] => ({
  id, testName: 'Complete blood count (CBC)', results: 'CBC results', orderedBy: 'Sample Clinician', requestedAt: at, verifiedAt: at, values,
});
const document = (tests: LabResultsPdfInput['tests']) => generateLabResultsPdf({
  sample: true, clinicName: 'Sample Clinic', facilityCode: 'BLM-SAMPLE', patientName: 'Sample Patient', patientSex: 'FEMALE', patientAge: '45 years', tests,
});

describe('clinical report presentation', () => {
  it('saves research measurements without ranges or flags from an older client', () => {
    const parsed = parseLabValues(research);
    expect('error' in parsed).toBe(false);
    if ('error' in parsed) throw new Error(parsed.error);
    expect(parsed.values).toHaveLength(8);
    for (const value of parsed.values!) expect(value).toMatchObject({ value: '15.2', low: null, high: null, normal: null, flag: null });
    expect(summariseValues(research)).not.toMatch(/High|Low|Abnormal/);
  });

  it.each(['panel', 'single research value', 'combined results'])('keeps research flag and reference cells blank in %s PDFs', async (kind) => {
    const values = kind === 'single research value' ? research.slice(0, 1) : research;
    const tests = [test(values)];
    if (kind === 'combined results') tests.push({ ...test([{ name: 'RBC', value: '4.8', unit: '10^6/uL', low: 3.65, high: 5.15, normal: null, flag: null }], 'clinical'), testName: 'RBC' });
    const pdf = await document(tests);
    expect(pdfPages(pdf)).toHaveLength(1);
    const text = pdfText(pdf);
    expect(text).toContain('15.2');
    expect(text).not.toMatch(/Not assessed|Not recorded|No reference|High|Low|Abnormal|900|901/);
    if (kind === 'combined results') {
      expect(text).toContain('(3.65 - 5.15)');
      expect(text.match(/Normal/g)).toHaveLength(1);
    } else expect(text).not.toContain('Normal');
  });

  it('leaves absent clinical ranges blank while retaining entered ranges, flags and values', async () => {
    const pdf = await document([test([
      { name: 'RBC', value: '5.11', unit: '10^6/uL', low: null, high: null, normal: null, flag: null },
      { name: 'MCV', value: '107.3', unit: 'fL', low: 82, high: 100, normal: null, flag: 'H' },
      { name: 'Protein', value: 'Negative', unit: null, low: null, high: null, normal: 'Negative', flag: null },
    ])]);
    const text = pdfText(pdf);
    expect(text).not.toMatch(/Not assessed|Not recorded|No reference/);
    expect(text).toMatch(/RBC\n5\.11\n10\^6\/uL/);
    expect(text).toContain('(82 - 100)');
    expect(text).toContain('High');
    expect(text.match(/Normal/g)).toHaveLength(1);
  });
});
