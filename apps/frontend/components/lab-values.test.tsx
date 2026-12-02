import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { blankValues, isResearchParameter, labPanelFor, type LabValue } from '@/lib/lab-panels';
import { LabValuesForm, LabValuesTable } from './lab-values';

afterEach(cleanup);

function EditableLabValues({ initialValues }: { initialValues: LabValue[] }) {
  const [values, setValues] = useState(initialValues);
  return <LabValuesForm idPrefix="lab" values={values} onChange={setValues} />;
}

describe('lab reference editing', () => {
  it.each([['FEMALE', 45], ['MALE', 45], ['FEMALE', 10], [null, 45]] as const)('allows every CBC reference, including RBC indices, to be edited for %s age %s', (sex, age) => {
    const values = blankValues(labPanelFor('Complete blood count (CBC)')!, sex, age);
    const { container } = render(<EditableLabValues initialValues={values} />);
    const clinicalRows = values.filter((value) => !isResearchParameter(value.name));
    const lows = [...container.querySelectorAll<HTMLInputElement>('input[aria-label$="lowest normal"]')];
    const highs = [...container.querySelectorAll<HTMLInputElement>('input[aria-label$="highest normal"]')];
    expect(lows).toHaveLength(clinicalRows.length);
    expect(highs).toHaveLength(clinicalRows.length);
    expect(lows.every((input) => !input.disabled && input.readOnly === false)).toBe(true);
    expect(highs.every((input) => !input.disabled && input.readOnly === false)).toBe(true);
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

  it('leaves a missing saved reference and flag blank without printing placeholders or calling it normal', () => {
    render(<LabValuesTable values={[{ name: 'RBC', value: '4.8', low: null, high: null }]} />);
    const cells = within(screen.getByRole('row', { name: /RBC/ })).getAllByRole('cell');
    expect(cells[1]).toHaveTextContent('4.8');
    expect(cells[2]).toBeEmptyDOMElement();
    expect(cells[3]).toBeEmptyDOMElement();
    expect(screen.queryByText(/Not recorded|Not assessed|No reference/)).toBeNull();
    expect(screen.queryByText('Normal')).toBeNull();
  });

  it('keeps all starred research values but leaves their flag and reference cells blank, even for older saved ranges', () => {
    const research = blankValues(labPanelFor('Complete blood count (CBC)')!, 'FEMALE', 45)
      .filter((row) => isResearchParameter(row.name)).map((row) => ({ ...row, value: '15.2', low: 0, high: 1, flag: 'H' as const }));
    render(<LabValuesTable values={research} />);
    expect(research).toHaveLength(8);
    for (const row of research) {
      const cells = within(screen.getByText(row.name).closest('tr')!).getAllByRole('cell');
      expect(cells[1]).toHaveTextContent('15.2');
      expect(cells[2]).toBeEmptyDOMElement();
      expect(cells[3]).toBeEmptyDOMElement();
    }
  });

  it('allows research measurements while keeping research range controls and flags absent', () => {
    render(<EditableLabValues initialValues={[{ name: '*GLR', value: '0.52', low: null, high: null }]} />);
    fireEvent.change(screen.getByLabelText('*GLR result'), { target: { value: '0.61' } });
    expect(screen.getByLabelText('*GLR result')).toHaveValue('0.61');
    expect(screen.queryByLabelText('*GLR lowest normal')).toBeNull();
    expect(screen.queryByLabelText('*GLR highest normal')).toBeNull();
    expect(screen.queryByText(/Not assessed|Not recorded|No reference|^Normal$/)).toBeNull();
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
