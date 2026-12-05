import { describe, expect, it } from 'vitest';
import { LAB_PANELS, LAB_UNIT_OPTIONS, TFT_NAME, TT3_NAME, TT4_NAME, blankValues, fillEmptyReferences, flagFor, labPanelFor, referenceText } from './lab-panels';
import { LAB_TESTS_CATALOG, findLabTest } from './lab-tests-catalog';

describe('lab results entered value by value', () => {
  it('keeps the configured TT3 unit distinct from Free T3 and only uses the adult interval for known adults', () => {
    const tft = labPanelFor('Thyroid function tests (TFTs)')!;
    const preferences = [{ parameter: TT3_NAME, unit: 'ng/mL', low: 0.90, high: 1.90 }];
    const tt3 = (age: number | null) => blankValues(tft, 'FEMALE', age, preferences).find((row) => row.name === TT3_NAME);
    expect(tt3(43)).toMatchObject({ unit: 'ng/mL', low: 0.90, high: 1.90 });
    expect(tt3(17)).toMatchObject({ unit: 'ng/mL', low: null, high: null });
    expect(tt3(null)).toMatchObject({ unit: 'ng/mL', low: null, high: null });
    expect(blankValues(tft, 'FEMALE', 43, preferences).find((row) => row.name === 'Free T3')).toMatchObject({ unit: 'pmol/L', low: 3.1, high: 6.8 });
    expect(blankValues(labPanelFor(TT3_NAME)!, 'FEMALE', 43, preferences)[0]).toEqual(tt3(43));
    expect(blankValues(labPanelFor(TT3_NAME)!, 'FEMALE', 43)[0]).toMatchObject({ unit: 'nmol/L', low: null, high: null });
    expect(labPanelFor('TFTs')).toBe(tft);
    expect(labPanelFor('TT3')?.parameters.map((row) => row.name)).toEqual([TT3_NAME]);
    expect(findLabTest('TT3')?.name).toBe(TT3_NAME);
  });

  it('offers only alternate units for known parameters with the template unit listed first', () => {
    const parameters = LAB_PANELS.flatMap((panel) => panel.parameters);
    for (const [name, options] of LAB_UNIT_OPTIONS) {
      const matches = parameters.filter((row) => row.name === name);
      expect(matches.length, name).toBeGreaterThan(0);
      expect(matches.every((row) => row.unit === options[0]), name).toBe(true);
    }
  });

  it('offers the analyser units for Total T3 and Total T4 without changing the free-hormone units', () => {
    expect(LAB_UNIT_OPTIONS.get(TT3_NAME)).toEqual(['nmol/L', 'ng/mL']);
    expect(LAB_UNIT_OPTIONS.get(TT4_NAME)).toEqual(['nmol/L', 'ug/dL']);
    expect(LAB_UNIT_OPTIONS.get('Free T3')).toEqual(['pmol/L', 'pg/mL']);
    expect(LAB_UNIT_OPTIONS.get('Free T4')).toEqual(['pmol/L', 'ng/dL']);
    const tft = labPanelFor(TFT_NAME)!;
    expect(tft.parameters.map((row) => row.name)).toEqual(['TSH', TT3_NAME, TT4_NAME, 'Free T4', 'Free T3']);
    expect(findLabTest('TT4')?.name).toBe(TT4_NAME);
    expect(labPanelFor('TT4')?.parameters).toEqual([{ name: TT4_NAME, unit: 'nmol/L' }]);
    const preferences = [{ parameter: TT4_NAME, unit: 'ug/dL', low: 5.4, high: 14.4 }];
    expect(blankValues(tft, 'FEMALE', 43, preferences).find((row) => row.name === TT4_NAME)).toMatchObject({ unit: 'ug/dL', low: 5.4, high: 14.4 });
    expect(blankValues(tft, 'FEMALE', 8, preferences).find((row) => row.name === TT4_NAME)).toMatchObject({ unit: 'ug/dL', low: null, high: null });
  });

  it('never fills a missing range from a template in another unit', () => {
    const value = { name: TT3_NAME, unit: 'ng/mL', value: '1.45' };
    expect(fillEmptyReferences([value], [{ name: TT3_NAME, unit: 'nmol/L', value: '', low: 1.4, high: 3 }])).toEqual([value]);
  });

  it('does not fill adult CBC intervals for a child or sex-specific intervals for an unknown sex', () => {
    const cbc = labPanelFor('Complete blood count (CBC)')!;
    const values = [{ name: 'RBC', value: '4.2', low: null, high: null }, { name: '*GLR', value: '0.5', low: null, high: null }];
    expect(fillEmptyReferences(values, blankValues(cbc, 'FEMALE', 10))).toEqual(values);
    expect(fillEmptyReferences(values, blankValues(cbc, null, 40))).toEqual(values);
  });
  it('has a template for the multi-value tests on the lab list, each named as the list names it', () => {
    for (const name of ['Complete blood count (CBC)', 'Renal function tests (urea, creatinine, electrolytes)', 'Liver function tests (LFTs)', 'Lipid profile', 'Urinalysis', 'Thyroid function tests (TFTs)']) {
      expect(labPanelFor(name), name).toBeTruthy();
      expect(LAB_TESTS_CATALOG.some((t) => t.name === name), `${name} on the lab list`).toBe(true);
    }
    expect(labPanelFor('Malaria RDT')).toBeUndefined();
  });

  it('names every template exactly as the lab list does, so a test ordered finds its template', () => {
    for (const panel of LAB_PANELS) expect(LAB_TESTS_CATALOG.some((t) => t.name === panel.test), panel.test).toBe(true);
  });

  it("leaves a woman's cycle-dependent hormone range for the lab to write, instead of offering a man's", () => {
    const fsh = labPanelFor('Follicle stimulating hormone (FSH)')!;
    expect(blankValues(fsh, 'FEMALE')[0]).toMatchObject({ low: null, high: null, unit: 'IU/L' });
    expect(blankValues(fsh, 'MALE')[0]).toMatchObject({ low: 1.5, high: 12.4 });
    expect(blankValues(labPanelFor('Prolactin')!, 'FEMALE')[0]).toMatchObject({ low: 4.8, high: 23.3 });
    expect(referenceText(blankValues(labPanelFor('CA 125')!, 'FEMALE')[0])).toBe('< 35');
  });

  it("fills in the patient's reference ranges, by sex where they differ", () => {
    const cbc = labPanelFor('Complete blood count (CBC)')!;
    // The facility's 3-part analyser: its units and ranges.
    const hb = (sex: string) => blankValues(cbc, sex).find((v) => v.name === 'HGB')!;
    expect([hb('MALE').low, hb('MALE').high]).toEqual([13, 17.5]);
    expect([hb('FEMALE').low, hb('FEMALE').high]).toEqual([11.5, 15]);
    expect(blankValues(cbc, 'FEMALE').find((v) => v.name === 'WBC')).toMatchObject({ low: 3.5, high: 9.5, unit: '10^3/uL', value: '' });
    expect(blankValues(cbc, 'FEMALE').find((v) => v.name === 'PLT')).toMatchObject({ low: 125, high: 350 });
    expect(cbc.parameters.map((p) => p.name).slice(0, 7)).toEqual(['WBC', 'Lym%', 'Gran%', 'Mid%', 'Lym#', 'Gran#', 'Mid#']);
  });

  it('uses the requested CK-MB reference interval and unit', () => {
    expect(blankValues(labPanelFor('Creatine kinase-MB (CK-MB)')!, 'MALE')[0]).toMatchObject({ low: 0, high: 5, unit: 'ng/mL' });
  });

  it('flags a value High or Low against its range, and a word reading that is not the normal one', () => {
    expect(flagFor('9.6', 1.71, 8.55)).toBe('H');
    expect(flagFor('0.01', 0.02, 0.1)).toBe('L');
    expect(flagFor('4.21', 3.5, 5.1)).toBeNull();
    expect(flagFor('<0.5', 1, 5)).toBe('L');
    expect(flagFor('6.1', undefined, 5.2)).toBe('H');
    expect(flagFor('Positive (++)', null, null, 'Negative')).toBe('A');
    expect(flagFor('negative', null, null, 'Negative')).toBeNull();
    expect(flagFor('', 1, 2)).toBeNull();
  });

  it('writes the reference as a report prints it', () => {
    expect(referenceText({ low: 3.5, high: 5.1, normal: null })).toBe('3.5 - 5.1');
    expect(referenceText({ low: null, high: 5.2, normal: null })).toBe('< 5.2');
    expect(referenceText({ low: 1, high: null, normal: null })).toBe('> 1');
    expect(referenceText({ low: null, high: null, normal: 'Negative' })).toBe('Negative');
  });
});
