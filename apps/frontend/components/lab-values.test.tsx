import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { blankValues, labPanelFor, type LabValue } from '@/lib/lab-panels';
import { LabValuesForm, LabValuesTable } from './lab-values';

afterEach(cleanup);

function EditableLabValues({ initialValues }: { initialValues: LabValue[] }) {
  const [values, setValues] = useState(initialValues);
  return <LabValuesForm idPrefix="lab" values={values} onChange={setValues} />;
}

describe('lab reference editing', () => {
  it.each([['FEMALE', 45], ['MALE', 45], ['FEMALE', 10], [null, 45]] as const)('allows every CBC reference, including RBC indices, to be edited for %s age %s', (sex, age) => {
    const values = blankValues(labPanelFor('Complete blood count (CBC)')!, sex, age);
    render(<EditableLabValues initialValues={values} />);
    for (const row of values) {
      const low = screen.getByLabelText(`${row.name} lowest normal`);
      const high = screen.getByLabelText(`${row.name} highest normal`);
      expect(low).toBeEnabled();
      expect(high).toBeEnabled();
      fireEvent.change(low, { target: { value: '3.25' } });
      fireEvent.change(high, { target: { value: '5.75' } });
      expect(low).toHaveValue('3.25');
      expect(high).toHaveValue('5.75');
    }
  });

  it('preserves the decimal point while an RBC limit is being typed', () => {
    render(<EditableLabValues initialValues={[{ name: 'RBC', value: '', low: null, high: null }]} />);
    const low = screen.getByLabelText('RBC lowest normal');
    for (const value of ['3', '3.', '3.6', '3.65']) {
      fireEvent.change(low, { target: { value } });
      expect(low).toHaveValue(value);
    }
    fireEvent.blur(low);
    expect(low).toHaveValue('3.65');
  });

  it('shows a missing saved reference explicitly without calling the result normal', () => {
    render(<LabValuesTable values={[{ name: 'RBC', value: '4.8', low: null, high: null }]} />);
    expect(screen.getByText('Not recorded')).toBeVisible();
    expect(screen.getByText('Not assessed')).toBeVisible();
    expect(screen.queryByText('Normal')).toBeNull();
  });

  it('lets the lab edit and clear text references without replacing them with numeric inputs', () => {
    const panel = labPanelFor('Urinalysis')!;
    render(<EditableLabValues initialValues={blankValues(panel)} />);

    const reference = screen.getByRole('textbox', { name: 'Protein text reference' }) as HTMLInputElement;
    expect(reference.value).toBe('Negative');

    fireEvent.change(reference, { target: { value: '' } });
    expect(screen.getByRole('textbox', { name: 'Protein text reference' })).toBeTruthy();
    expect((screen.getByRole('textbox', { name: 'Protein text reference' }) as HTMLInputElement).value).toBe('');

    fireEvent.change(screen.getByRole('textbox', { name: 'Protein text reference' }), { target: { value: 'Trace' } });
    expect((screen.getByRole('textbox', { name: 'Protein text reference' }) as HTMLInputElement).value).toBe('Trace');
  });

  it('lets the lab fill an empty numeric interval when no default range is supplied', () => {
    const panel = labPanelFor('Complete blood count (CBC)')!;
    render(<EditableLabValues initialValues={blankValues(panel, 'FEMALE', 10)} />);

    const low = screen.getByRole('textbox', { name: 'WBC lowest normal' }) as HTMLInputElement;
    expect(low.value).toBe('');
    fireEvent.change(low, { target: { value: '4.25' } });
    expect((screen.getByRole('textbox', { name: 'WBC lowest normal' }) as HTMLInputElement).value).toBe('4.25');
  });
});
