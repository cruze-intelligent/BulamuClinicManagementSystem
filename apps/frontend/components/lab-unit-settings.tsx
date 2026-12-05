'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { LAB_UNIT_OPTIONS, TT3_NAME, TT4_NAME, type LabUnitDefault } from '@/lib/lab-panels';

const THYROID_ANALYSER_RANGES = new Map([
  [TT3_NAME, { code: 'TT3', ranges: new Map([
    ['nmol/L', { low: '1.40', high: '3.00' }],
    ['ng/mL', { low: '0.90', high: '1.90' }],
  ]) }],
  [TT4_NAME, { code: 'TT4', ranges: new Map([
    ['nmol/L', { low: '70.00', high: '185.0' }],
    ['ug/dL', { low: '5.40', high: '14.40' }],
  ]) }],
]);

export function LabUnitSettings({ defaults, onSave }: {
  defaults: LabUnitDefault[];
  onSave: (parameter: string, value: Omit<LabUnitDefault, 'parameter'> | null) => Promise<void>;
}) {
  const [parameter, setParameter] = useState(TT3_NAME);
  const [saving, setSaving] = useState(false);
  return (
    <Card className="my-4 space-y-3 p-4">
      <h2 className="text-base font-semibold">Facility lab units</h2>
      <p className="text-sm text-slate-600 dark:text-slate-400">Defaults apply to new results at this facility. Saved results and open drafts keep their original units and ranges.</p>
      <div className="max-w-sm space-y-1">
        <Label htmlFor="lab-unit-parameter">Parameter</Label>
        <Select id="lab-unit-parameter" value={parameter} disabled={saving} onChange={(event) => setParameter(event.target.value)}>
          {[...LAB_UNIT_OPTIONS.keys()].map((item) => <option key={item} value={item}>{item}</option>)}
        </Select>
      </div>
      <UnitDefaultForm
        key={parameter}
        parameter={parameter}
        saved={defaults.find((item) => item.parameter === parameter)}
        saving={saving}
        setSaving={setSaving}
        onSave={onSave}
      />
    </Card>
  );
}

function UnitDefaultForm({ parameter, saved, saving, setSaving, onSave }: {
  parameter: string;
  saved?: LabUnitDefault;
  saving: boolean;
  setSaving: (value: boolean) => void;
  onSave: (parameter: string, value: Omit<LabUnitDefault, 'parameter'> | null) => Promise<void>;
}) {
  const options = LAB_UNIT_OPTIONS.get(parameter) ?? [];
  const [unit, setUnit] = useState(saved?.unit ?? '');
  const [range, setRange] = useState({ low: String(saved?.low ?? ''), high: String(saved?.high ?? '') });
  const [error, setError] = useState('');
  const analyser = THYROID_ANALYSER_RANGES.get(parameter);
  const preset = analyser?.ranges.get(unit);

  return (
    <form className="space-y-3" onSubmit={async (event) => {
      event.preventDefault();
      setError('');
      setSaving(true);
      try {
        await onSave(parameter, unit ? {
          unit,
          low: range.low === '' ? null : Number(range.low),
          high: range.high === '' ? null : Number(range.high),
        } : null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'The facility default could not be saved.');
      } finally {
        setSaving(false);
      }
    }}>
      <fieldset className="min-w-0 space-y-3" disabled={saving}>
        <div className="max-w-sm space-y-1">
          <Label htmlFor="lab-default-unit">Default unit</Label>
          <Select id="lab-default-unit" value={unit} onChange={(event) => {
            setUnit(event.target.value);
            setRange({ low: '', high: '' });
          }}>
            <option value="">Use Bulamu default ({options[0]})</option>
            {options.map((option) => <option key={option} value={option}>{option}</option>)}
          </Select>
        </div>
        {unit && (
          <div className="space-y-2">
            <p className="text-sm text-slate-600 dark:text-slate-400">Optional: enter your analyser’s adult reference limits in {unit}. Leave blank if they vary by sex, method or patient. Review the limits on every result.</p>
            <div className="grid max-w-sm grid-cols-2 gap-2">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="lab-default-low">Adult low</Label>
                <Input id="lab-default-low" type="number" step="any" inputMode="decimal" value={range.low} onChange={(event) => setRange({ ...range, low: event.target.value })} />
              </div>
              <div className="min-w-0 space-y-1">
                <Label htmlFor="lab-default-high">Adult high</Label>
                <Input id="lab-default-high" type="number" step="any" inputMode="decimal" value={range.high} onChange={(event) => setRange({ ...range, high: event.target.value })} />
              </div>
            </div>
            {analyser && preset && <Button type="button" variant="outline" size="sm" className="h-auto min-h-9 max-w-full whitespace-normal" onClick={() => setRange(preset)}>Use supplied {analyser.code} interval ({preset.low}–{preset.high} {unit})</Button>}
          </div>
        )}
        <Button type="submit" size="sm">{saving ? 'Saving…' : 'Save facility default'}</Button>
      </fieldset>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
    </form>
  );
}
