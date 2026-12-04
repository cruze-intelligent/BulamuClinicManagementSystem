'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { FLAG_WORDS, LAB_UNIT_OPTIONS, flagFor, hasReference, isCellLine, isResearchParameter, referenceText, type LabValue } from '@/lib/lab-panels';

const FLAG_STYLE = 'font-semibold text-red-700 dark:text-red-400';
const DECIMAL_PATTERN = '-?(?:[0-9]+(?:[.][0-9]*)?|[.][0-9]+)';

/**
 * Entering a result value by value: each parameter with its unit and reference
 * range (filled in from the template, and changeable for this lab's own ranges
 * or a child), flagged High, Low or Abnormal as the value is typed.
 */
export function LabValuesForm({ idPrefix, values, onChange, defaults = [] }: {
  idPrefix: string;
  values: LabValue[];
  onChange: (values: LabValue[]) => void;
  defaults?: LabValue[];
}) {
  const [rangeDrafts, setRangeDrafts] = useState<Record<string, string>>({});
  const set = (i: number, patch: Partial<LabValue>) => onChange(values.map((v, n) => (n === i ? { ...v, ...patch } : v)));
  const rangeKey = (name: string, bound: 'low' | 'high') => `${name}:${bound}`;
  const changeRange = (i: number, name: string, bound: 'low' | 'high', text: string) => {
    setRangeDrafts((current) => ({ ...current, [rangeKey(name, bound)]: text }));
    if (text.trim() === '') {
      set(i, { [bound]: null });
      return;
    }
    const value = Number(text);
    if (Number.isFinite(value)) set(i, { [bound]: value });
  };
  const finishRange = (i: number, name: string, bound: 'low' | 'high') => {
    const key = rangeKey(name, bound);
    const text = rangeDrafts[key];
    if (text === undefined) return;
    if (text.trim() !== '' && !Number.isFinite(Number(text))) return;
    set(i, { [bound]: text.trim() === '' ? null : Number(text) });
    setRangeDrafts((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  };
  return (
    <div className="space-y-1.5" role="group" aria-label="Result values">
      <p className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">Type directly into the result and reference boxes, including empty boxes. Low and High accept decimal points. Reference limits are saved with each measured result.</p>
      {values.some((v) => LAB_UNIT_OPTIONS.has(v.name)) && <p className="text-xs text-slate-600 dark:text-slate-400">Choose the analyser unit before entering a result. To change it, clear the result first, then re-enter the measurement and check its reference limits. Numbers are not converted.</p>}
      <div className="hidden grid-cols-12 gap-2 px-1 text-xs font-medium text-slate-500 sm:grid dark:text-slate-400">
        <span className="col-span-4">Parameter</span><span className="col-span-3">Result</span><span className="col-span-1">Flag</span><span className="col-span-4">Reference range (editable)</span>
      </div>
      {values.map((v, i) => {
        const research = isResearchParameter(v.name);
        const flag = research ? null : flagFor(v.value, v.low, v.high, v.normal);
        const id = `${idPrefix}-${i}`;
        const unitOptions = LAB_UNIT_OPTIONS.get(v.name);
        const savedUnit = v.unit ?? '';
        const isMicroscopy = v.name.toLowerCase() === 'microscopy';
        const hasTextReference = v.normal !== null && v.normal !== undefined && v.low == null && v.high == null;
        const rangeInput = (bound: 'low' | 'high') => {
          const key = rangeKey(v.name, bound);
          const draft = rangeDrafts[key];
          const current = v[bound];
          return (
            <label className="min-w-0 flex-1 text-xs text-slate-600 dark:text-slate-300">
              {bound === 'low' ? 'Low' : 'High'}
              <Input
                aria-label={`${v.name} ${bound === 'low' ? 'lowest' : 'highest'} normal`}
                aria-invalid={draft !== undefined && draft !== '' && !Number.isFinite(Number(draft))}
                className="h-10 min-w-0 border-slate-400 bg-white px-2 text-sm sm:h-9 dark:border-slate-500 dark:bg-slate-950"
                inputMode="decimal"
                maxLength={16}
                pattern={DECIMAL_PATTERN}
                title="Enter a number; use a decimal point for fractions."
                value={draft ?? (current ?? '')}
                onChange={(event) => changeRange(i, v.name, bound, event.target.value)}
                onBlur={() => finishRange(i, v.name, bound)}
                placeholder="Not set"
              />
            </label>
          );
        };
        return (
          <div key={v.name} className={`grid grid-cols-12 gap-2 rounded-md bg-slate-50 px-2 py-1.5 dark:bg-slate-800/50 ${isMicroscopy ? 'items-start' : 'items-center'}`}>
            <div className="col-span-12 min-w-0 sm:col-span-4">
              <label htmlFor={id} className={`text-sm text-slate-800 dark:text-slate-200 ${isCellLine(v.name) ? 'font-bold' : 'font-medium'}`}>
                {v.name}{!unitOptions && v.unit && <span className="ml-1 text-xs font-normal text-slate-500 dark:text-slate-400">{v.unit}</span>}
              </label>
              {unitOptions && (
                <Select
                  aria-label={`${v.name} unit`}
                  className="mt-1 block w-auto max-w-full"
                  value={savedUnit}
                  disabled={!!v.value.trim()}
                  onChange={(event) => {
                    const unit = event.target.value;
                    const template = defaults.find((row) => row.name === v.name && row.unit === unit);
                    setRangeDrafts((current) => {
                      const next = { ...current };
                      delete next[rangeKey(v.name, 'low')];
                      delete next[rangeKey(v.name, 'high')];
                      return next;
                    });
                    set(i, { unit, low: template?.low ?? null, high: template?.high ?? null, normal: null, flag: null });
                  }}
                >
                  {!unitOptions.includes(savedUnit) && <option value={savedUnit}>{savedUnit || 'Unit not recorded'}</option>}
                  {unitOptions.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
                </Select>
              )}
            </div>
            {isMicroscopy ? (
              <Textarea id={id} className="col-span-12 min-h-24 text-sm sm:col-span-3" rows={4} maxLength={1000} value={v.value} onChange={(e) => set(i, { value: e.target.value })} placeholder="RBCs, pus cells, epithelial cells, casts, crystals, organisms…" />
            ) : (
              <Input id={id} aria-label={`${v.name} result`} className="col-span-9 h-10 border-slate-400 bg-white sm:col-span-3 sm:h-9 dark:border-slate-500 dark:bg-slate-950" value={v.value} maxLength={1000} onChange={(e) => set(i, { value: e.target.value })} inputMode={v.normal ? 'text' : 'decimal'} autoComplete="off" placeholder="Enter result" />
            )}
            <span className={`col-span-3 text-xs sm:col-span-1 ${flag ? FLAG_STYLE : 'text-slate-500 dark:text-slate-400'}`} aria-live="polite">{flag ? FLAG_WORDS[flag] : !research && v.value.trim() && hasReference(v) ? 'Normal' : ''}</span>
            {research ? <div className="col-span-12 sm:col-span-4" /> : hasTextReference ? (
              <label className="col-span-12 min-w-0 text-xs text-slate-600 sm:col-span-4 dark:text-slate-300">
                Text reference (editable)
                <Input
                  aria-label={`${v.name} text reference`}
                  className="h-10 min-w-0 border-slate-400 bg-white px-2 text-sm sm:h-9 dark:border-slate-500 dark:bg-slate-950"
                  value={v.normal ?? ''}
                  maxLength={40}
                  onChange={(event) => set(i, { normal: event.target.value })}
                  placeholder="Reference"
                />
              </label>
            ) : (
              <div className="col-span-12 min-w-0 sm:col-span-4">
                <p className="text-xs font-medium text-slate-600 sm:hidden dark:text-slate-300">Reference range (editable)</p>
                <div className="flex min-w-0 items-end gap-2">{rangeInput('low')}{rangeInput('high')}</div>
              </div>
            )}
          </div>
        );
      })}
      <p className="text-xs text-slate-500 dark:text-slate-400">Text references and numeric low/high limits are editable; use a decimal point for fractional limits. Empty low/high boxes mean no default interval is supplied, so enter the interval from your analyser, including age- or sex-specific values where they differ. Leave a result empty if it was not measured.</p>
      {values.some((v) => isResearchParameter(v.name)) && <p className="text-xs text-slate-500 dark:text-slate-400">Parameters marked * are research results. Their flag and reference columns are intentionally blank.</p>}
    </div>
  );
}

/** A result entered value by value, as it is shown and printed. */
export function LabValuesTable({ values, comment }: { values: LabValue[]; comment?: string | null }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500 dark:text-slate-400">
            <th className="py-1 pr-2 font-medium">Parameter</th><th className="py-1 pr-2 font-medium">Result</th><th className="py-1 pr-2 font-medium">Flag</th><th className="py-1 pr-2 font-medium">Reference</th>
          </tr>
        </thead>
        <tbody>
          {values.map((v) => {
            const research = isResearchParameter(v.name);
            const flag = research ? null : v.flag ?? flagFor(v.value, v.low, v.high, v.normal);
            return (
              <tr key={v.name} className={`border-t border-slate-200 dark:border-slate-700 ${isCellLine(v.name) ? 'font-bold' : ''}`}>
                <td className="py-1 pr-2">{v.name}</td>
                <td className={`whitespace-pre-wrap break-words py-1 pr-2 ${flag ? FLAG_STYLE : ''}`}>{v.value}{v.unit ? <span className="ml-1 text-xs font-normal text-slate-500">{v.unit}</span> : null}</td>
                <td className={`py-1 pr-2 text-xs ${flag ? FLAG_STYLE : 'text-slate-500'}`}>{flag ? FLAG_WORDS[flag] : !research && v.value.trim() && hasReference(v) ? 'Normal' : ''}</td>
                <td className="py-1 pr-2 text-xs text-slate-500 dark:text-slate-400">{research ? '' : referenceText(v)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {comment && <p className="mt-1.5 text-sm"><strong className="font-medium">Comment:</strong> {comment}</p>}
    </div>
  );
}
