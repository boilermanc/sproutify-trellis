import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

type Days = 7 | 30 | 90;
type ScopedReport = { branch_id: string; window_days?: Days };

export function usePeriodReport<T extends ScopedReport>(branchId: string, load: (id: string, days: Days) => Promise<T>) {
  const [days, setDays] = useState<Days>(30);
  const [refresh, setRefresh] = useState(0);
  const [report, setReport] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    setFailed(false);
    setReport(null);
    load(branchId, days)
      .then(result => {
        if (!current) return;
        if (result.branch_id !== branchId || result.window_days !== days) setFailed(true);
        else setReport(result);
      })
      .catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [branchId, days, refresh, load]);

  const data = report?.branch_id === branchId && report.window_days === days ? report : null;
  const loading = !data && !failed;
  return { data, failed, loading, controls: { days, setDays, loading, onRefresh: () => setRefresh(value => value + 1) } };
}

type Props = {
  name: string;
  days: Days;
  setDays: (value: Days) => void;
  onRefresh: () => void;
  loading: boolean;
};

export default function ReportPeriodControls({ name, days, setDays, onRefresh, loading }: Props) {
  return (
    <div className="flex items-center gap-2">
      <div role="group" aria-label={name + ' period'} className="flex rounded-xl bg-slate-100 p-1">
        {([7, 30, 90] as const).map(value =>
          <button key={value} type="button" onClick={() => setDays(value)} aria-label={`Last ${value} days`} aria-pressed={days === value}
            className={`rounded-lg px-3 py-2 text-xs font-bold ${days === value ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600'}`}>
            {value}D
          </button>
        )}
      </div>
      <button type="button" onClick={onRefresh} disabled={loading} aria-label={'Refresh ' + name}
        className="rounded-xl bg-emerald-700 p-3 text-white hover:bg-emerald-800 disabled:opacity-50">
        <RefreshCw aria-hidden="true" size={16} />
      </button>
    </div>
  );
}
