import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { blankValues, labPanelFor, type LabValue } from '@/lib/lab-panels';
import { LabValuesForm } from './lab-values';

afterEach(cleanup);

function EditableLabValues({ initialValues }: { initialValues: LabValue[] }) {
  const [values, setValues] = useState(initialValues);
  return <LabValuesForm idPrefix="lab" values={values} onChange={setValues} />;
}

describe('lab reference editing', () => {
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
