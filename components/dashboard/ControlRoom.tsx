import React, { useMemo, useState } from 'react';
import { Database, CalendarDays, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { ViewState } from '../../types';
import {
  BranchCardData,
  BranchHealth,
  QueueItem,
  Severity,
  SystemRow,
  SystemStatus,
  TimeWindow,
  TimelineItem,
  TimelineState,
  WindowTotals,
  QueueOutcome,
} from './types';

// ── Props ──────────────────────────────────────────────────────────

interface ControlRoomProps {
  branchCards: BranchCardData[];
  timeline: TimelineItem[];
  systems: SystemRow[];
  queue: QueueItem[];
  totals: WindowTotals;
  window: TimeWindow;
  isLoading: boolean;
  healthLoading?: boolean;
  healthRequested?: boolean;
  onViewChange?: (view: ViewState) => void;
  onSelectBranch: (slug: string) => void;
  onSeeAllQueue: () => void; // switches to the Morning Standup tab
  onConnectSpoke: () => void; // empty-state CTA
  onInlineSync?: (item: QueueItem) => void; // re-tests a stale spoke in place
  syncingConnIds?: string[];
  outcomes?: Record<string, QueueOutcome>;
  onDismissOutcome?: (key: string) => void;
}

// ── Design tokens (per docs/design_handoff_dashboard_redesign) ──────

const HEALTH_DOT: Record<BranchHealth, string> = {
  healthy: '#10B981',
  aging: '#F59E0B',
  stale: '#F59E0B',
  down: '#EF4444',
  offline: '#94A3B8',
};

const SYSTEM_DOT: Record<SystemStatus, string> = {
  ok: '#10B981',
  stale: '#F59E0B',
  down: '#EF4444',
  error: '#EF4444',
  warning: '#F59E0B',
  unknown: '#64748B',
  optional: '#94A3B8',
};

const SYSTEM_STYLE: Record<SystemStatus, { label: string; className: string }> = {
  ok: { label: 'Check passed', className: 'bg-emerald-50 border-emerald-200 text-emerald-800' },
  down: { label: 'Needs repair', className: 'bg-red-50 border-red-200 text-red-800' },
  error: { label: 'Check failed', className: 'bg-red-50 border-red-200 text-red-800' },
  warning: { label: 'Needs review', className: 'bg-amber-50 border-amber-200 text-amber-800' },
  stale: { label: 'Out of date', className: 'bg-amber-50 border-amber-200 text-amber-800' },
  unknown: { label: 'Not verified', className: 'bg-slate-50 border-slate-200 text-slate-700' },
  optional: { label: 'Optional', className: 'bg-slate-50 border-slate-200 text-slate-600' },
};

const STATE_CHIP: Record<TimelineState, { dot: string; bg: string; text: string; label: string }> = {
  posted: { dot: '#10B981', bg: '#ECFDF5', text: '#047857', label: 'POSTED' },
  synced: { dot: '#10B981', bg: '#ECFDF5', text: '#047857', label: 'SYNCED' },
  queued: { dot: '#0EA5E9', bg: '#F0F9FF', text: '#0369A1', label: 'QUEUED' },
  waiting: { dot: '#F59E0B', bg: '#FFFBEB', text: '#B45309', label: 'WAITING' },
  error: { dot: '#EF4444', bg: '#FEF2F2', text: '#B91C1C', label: 'ERROR' },
  at_risk: { dot: '#EF4444', bg: '#FEF2F2', text: '#B91C1C', label: 'AT RISK' },
  empty: { dot: '#94A3B8', bg: '#F8FAFC', text: '#64748B', label: 'EMPTY' },
};

const SEVERITY_COLOR: Record<Severity, string> = {
  blocking: '#DC2626',
  overdue: '#EA580C',
  stale: '#D97706',
  waiting: '#1E698F',
  idle: '#64748B',
};

const SKELETON = 'bg-[#E5E7EB]/60 animate-pulse rounded';
const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E698F] focus-visible:ring-offset-2';

// ── Formatting helpers ───────────────────────────────────────────────

function formatCurrency(value: number): string {
  const sign = value < 0 ? '-' : '';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  return `${sign}$${abs.toFixed(0)}`;
}

function formatSignedInt(n: number | null): string | null {
  if (n === null) return null;
  return `${n > 0 ? '+' : ''}${n.toLocaleString()}`;
}

function formatSignedPct(n: number | null): string | null {
  if (n === null) return null;
  return `${n > 0 ? '+' : ''}${n.toFixed(1)}%`;
}

function formatSignedPts(n: number | null): string | null {
  if (n === null) return null;
  return `${n > 0 ? '+' : ''}${n.toFixed(1)} pts`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function timeAgoShort(iso: string): string {
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

// ── Branch strip ──────────────────────────────────────────────────

const BranchStripSkeleton: React.FC = () => (
  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 xl:grid-cols-5">
    {Array.from({ length: 5 }).map((_, i) => (
      <div key={i} className="bg-white border border-[#E5E7EB] rounded-sm p-[14px] flex flex-col gap-[9px]">
        <div className="flex items-center gap-2">
          <div className={`w-2 h-2 ${SKELETON}`} />
          <div className={`h-3 w-16 ${SKELETON}`} />
        </div>
        <div className={`h-6 w-20 ${SKELETON}`} />
        <div className={`h-3 w-24 ${SKELETON}`} />
      </div>
    ))}
  </div>
);

const BranchEmptyState: React.FC<{ onConnectSpoke: () => void }> = ({ onConnectSpoke }) => (
  <div className="bg-white border border-[#E5E7EB] rounded-sm p-8 flex flex-col items-center justify-center text-center gap-2">
    <Database size={28} className="text-[#CBD5E1]" />
    <p className="text-[14px] font-bold text-[#475569]">No branches connected yet</p>
    <p className="text-[12px] text-[#94A3B8]">Connect a spoke to see profiles, orders and revenue here.</p>
    <button
      type="button"
      onClick={onConnectSpoke}
      className={`mt-2 bg-[#0B4A6B] hover:bg-[#093a55] transition-colors duration-150 text-white text-[12px] font-semibold px-4 py-2 rounded-sm ${FOCUS_RING}`}
    >
      Connect your first spoke
    </button>
  </div>
);

const BranchTile: React.FC<{ branch: BranchCardData; onSelectBranch: (slug: string) => void }> = ({ branch, onSelectBranch }) => {
  const profilesDeltaText = formatSignedInt(branch.profilesDelta);
  const profilesDeltaPositive = (branch.profilesDelta ?? 0) >= 0;
  return (
    <button
      type="button"
      onClick={() => onSelectBranch(branch.slug)}
      title={branch.healthLabel}
      className={`flex min-h-[124px] w-full flex-col gap-[9px] rounded-sm border border-[#E5E7EB] bg-white p-3 text-left transition-colors duration-150 hover:border-[#CBD5E1] sm:min-h-0 sm:p-[14px] ${FOCUS_RING}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span className="w-2 h-2 rounded-[2px] flex-shrink-0" style={{ background: branch.color }} />
        <span className="line-clamp-2 min-w-0 text-[12px] font-bold leading-[1.3] text-[#111827] sm:truncate">{branch.name}</span>
        <span
          className="w-[7px] h-[7px] rounded-full flex-shrink-0 ml-auto"
          style={{ background: HEALTH_DOT[branch.health] }}
        />
      </div>
      <div className="font-mono text-[22px] font-semibold text-[#111827] tracking-[-0.03em]">
        {formatCurrency(branch.revenue)}
      </div>
      <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 text-[11px]">
        <span className="text-[#6B7280]">{branch.profiles.toLocaleString()} profiles</span>
        {profilesDeltaText && (
          <span className={`font-semibold ${profilesDeltaPositive ? 'text-[#059669]' : 'text-[#DC2626]'}`}>
            {profilesDeltaText}
          </span>
        )}
        {branch.openLeads > 0 && <span className="font-semibold text-[#0891B2]">· {branch.openLeads} open leads</span>}
      </div>
    </button>
  );
};

const BranchStrip: React.FC<{
  branchCards: BranchCardData[];
  isLoading: boolean;
  onSelectBranch: (slug: string) => void;
  onConnectSpoke: () => void;
}> = ({ branchCards, isLoading, onSelectBranch, onConnectSpoke }) => {
  if (isLoading) return <BranchStripSkeleton />;
  if (branchCards.length === 0) return <BranchEmptyState onConnectSpoke={onConnectSpoke} />;
  const sorted = [...branchCards].sort((a, b) => b.revenue - a.revenue);
  return (
    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 sm:gap-3 xl:grid-cols-5">
      {sorted.map((branch) => (
        <BranchTile key={branch.slug} branch={branch} onSelectBranch={onSelectBranch} />
      ))}
    </div>
  );
};

// ── Today timeline ────────────────────────────────────────────────

const TimelineSkeleton: React.FC = () => (
  <div className="flex-1 bg-white border border-[#E5E7EB] rounded-sm p-[22px] flex flex-col gap-4">
    <div className="flex items-center justify-between">
      <div className={`h-4 w-56 ${SKELETON}`} />
      <div className={`h-4 w-24 ${SKELETON}`} />
    </div>
    <div className="flex flex-col gap-3">
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className={`h-3 w-[52px] ${SKELETON}`} />
          <div className={`w-[9px] h-[9px] rounded-full ${SKELETON}`} />
          <div className={`h-3 flex-1 ${SKELETON}`} />
          <div className={`h-4 w-16 ${SKELETON}`} />
        </div>
      ))}
    </div>
  </div>
);

const TimelineEmptyState: React.FC<{ onViewChange?: (view: ViewState) => void }> = ({ onViewChange }) => (
  <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 py-10">
    <CalendarDays size={28} className="text-[#CBD5E1]" />
    <p className="text-[14px] font-bold text-[#475569]">Nothing scheduled or published today</p>
    <p className="text-[12px] text-[#94A3B8]">
      Quiet day. Draft something in Creative Studio or{' '}
      <button
        type="button"
        onClick={() => onViewChange?.('post-scheduler')}
        className={`text-[#1E698F] font-semibold rounded ${FOCUS_RING}`}
      >
        Post Scheduler
      </button>
      .
    </p>
  </div>
);

const TimelineRow: React.FC<{ item: TimelineItem; isFirst: boolean; isLast: boolean; onViewChange?: (view: ViewState) => void }> = ({
  item,
  isFirst,
  isLast,
  onViewChange,
}) => {
  const chip = STATE_CHIP[item.state];
  return (
    <div className="grid grid-cols-[42px_12px_minmax(0,1fr)] items-stretch sm:grid-cols-[52px_15px_minmax(0,1fr)_auto]">
      <div className="flex items-center justify-end pr-1">
        <span className="font-mono text-[11px] text-[#9CA3AF]">{formatTime(item.at)}</span>
      </div>
      <div className="relative">
        {!isFirst && <div className="absolute left-1/2 -translate-x-1/2 top-0 h-1/2 w-px bg-[#E5E7EB]" />}
        {!isLast && <div className="absolute left-1/2 -translate-x-1/2 top-1/2 h-1/2 w-px bg-[#E5E7EB]" />}
        <div
          className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[9px] h-[9px] rounded-full ring-2 ring-white"
          style={{ background: chip.dot }}
        />
      </div>
      <div className="min-w-0 py-3 pr-1 sm:flex sm:items-center sm:gap-3 sm:py-[9px] sm:pr-3">
        <div className="mb-1 flex min-w-0 items-center gap-1.5 sm:mb-0 sm:contents">
          <span className="h-[7px] w-[7px] flex-shrink-0 rounded-[2px]" style={{ background: item.branchColor }} />
          <span className="min-w-0 truncate text-[11px] font-semibold text-[#6B7280] sm:w-[100px] sm:flex-shrink-0">
            {item.branchName}
          </span>
          {item.sourceTag && (
            <span
              className={`flex-shrink-0 rounded-sm px-1.5 py-[2px] font-mono text-[9px] font-bold uppercase tracking-[0.06em] ${
                item.sourceTag === 'trellis'
                  ? 'bg-[#ECFDF5] text-[#047857]'
                  : 'bg-[#F1F5F9] text-[#64748B]'
              }`}
              title={
                item.sourceTag === 'trellis'
                  ? 'Dispatched by Trellis'
                  : 'Transactional email from a spoke (shares the Resend account)'
              }
            >
              {item.sourceTag === 'trellis' ? 'Trellis' : 'Resend'}
            </span>
          )}
        </div>
        <p className="line-clamp-2 min-w-0 text-[12px] leading-[1.45] text-[#1F2937] sm:flex-1 sm:truncate sm:text-[13px]">{item.text}</p>
        <div className="mt-1.5 flex items-center gap-2 sm:hidden">
          <span
            className="rounded-sm px-2 py-[3px] font-mono text-[9px] font-semibold uppercase tracking-[0.06em]"
            style={{ background: chip.bg, color: chip.text }}
          >
            {chip.label}
          </span>
          {item.actionLabel && (
            <button
              type="button"
              onClick={() => item.actionView && onViewChange?.(item.actionView)}
              className={`text-[11px] font-bold text-[#1E698F] ${FOCUS_RING}`}
            >
              {item.actionLabel}
            </button>
          )}
        </div>
      </div>
      <div className="hidden items-center gap-2 sm:flex">
        <span
          className="font-mono text-[10px] font-semibold tracking-[0.06em] uppercase px-2 py-[3px] rounded-sm whitespace-nowrap"
          style={{ background: chip.bg, color: chip.text }}
        >
          {chip.label}
        </span>
        <span className="w-[78px] text-right flex-shrink-0">
          {item.actionLabel && (
            <button
              type="button"
              onClick={() => item.actionView && onViewChange?.(item.actionView)}
              className={`text-[11px] font-bold text-[#1E698F] rounded ${FOCUS_RING}`}
            >
              {item.actionLabel}
            </button>
          )}
        </span>
      </div>
    </div>
  );
};

const SOURCE_FILTERS: { id: 'all' | 'trellis' | 'transactional'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'trellis', label: 'Trellis' },
  { id: 'transactional', label: 'Resend' },
];

const TodayTimeline: React.FC<{
  timeline: TimelineItem[];
  isLoading: boolean;
  onViewChange?: (view: ViewState) => void;
}> = ({ timeline, isLoading, onViewChange }) => {
  const [source, setSource] = useState<'all' | 'trellis' | 'transactional'>('all');
  const [branchSlug, setBranchSlug] = useState<string>('all');

  // Branch options are derived from the UNFILTERED timeline so the dropdown
  // doesn't shrink as filters are applied. Email rows are branchless
  // ('All branches') and contribute no option.
  const branchOptions = useMemo(() => {
    const bySlug = new Map<string, string>();
    for (const i of timeline) if (i.branchSlug) bySlug.set(i.branchSlug, i.branchName);
    return [...bySlug.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [timeline]);

  // The source filter is only meaningful once there are tagged email rows.
  const hasSourceTags = useMemo(() => timeline.some((i) => i.sourceTag), [timeline]);

  const filtered = useMemo(
    () =>
      timeline.filter((i) => {
        if (source !== 'all' && i.sourceTag !== source) return false;
        // An 'All branches' row (branchSlug === null — every email row) applies
        // to every branch, so it survives a specific-branch filter rather than
        // vanishing and taking real campaign activity with it.
        if (branchSlug !== 'all' && i.branchSlug !== null && i.branchSlug !== branchSlug) return false;
        return true;
      }),
    [timeline, source, branchSlug],
  );

  if (isLoading) return <TimelineSkeleton />;

  const now = Date.now();
  const eventsCount = filtered.length;
  const scheduledCount = filtered.filter((i) => new Date(i.at).getTime() > now).length;
  const failedCount = filtered.filter((i) => i.state === 'error' || i.state === 'at_risk').length;
  const filtersActive = source !== 'all' || branchSlug !== 'all';
  const clearFilters = () => {
    setSource('all');
    setBranchSlug('all');
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 rounded-sm border border-[#E5E7EB] bg-white p-3.5 sm:p-[22px]">
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
        <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
          <h3 className="text-[15px] font-bold text-[#111827]">Today across the ecosystem</h3>
          {timeline.length > 0 && (
            <span className="font-mono text-[10px] text-[#9CA3AF] sm:text-[11px]">
              {eventsCount}
              {filtersActive ? ` / ${timeline.length}` : ''} EVENTS · {scheduledCount} SCHEDULED · {failedCount} FAILED
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => onViewChange?.('reports')}
          className={`text-[12px] font-semibold text-[#1E698F] rounded ${FOCUS_RING}`}
        >
          Full activity log →
        </button>
      </div>

      {/* Quick filters — only rendered once there's something to slice by. */}
      {timeline.length > 0 && (hasSourceTags || branchOptions.length > 1) && (
        <div className="flex items-center gap-2 flex-wrap">
          {hasSourceTags && (
            <div className="inline-flex items-center rounded-sm bg-[#F1F5F9] p-[2px]">
              {SOURCE_FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setSource(f.id)}
                  className={`text-[11px] font-semibold px-2.5 py-[3px] rounded-sm transition-colors ${FOCUS_RING} ${
                    source === f.id ? 'bg-white text-[#0B4A6B] ' : 'text-[#64748B] hover:text-[#334155]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
          {branchOptions.length > 1 && (
            <select
              value={branchSlug}
              onChange={(e) => setBranchSlug(e.target.value)}
              aria-label="Filter timeline by branch"
              className={`text-[11px] font-semibold text-[#334155] bg-[#F1F5F9] rounded-sm px-2 py-[4px] ${FOCUS_RING}`}
            >
              <option value="all">All branches</option>
              {branchOptions.map(([slug, name]) => (
                <option key={slug} value={slug}>
                  {name}
                </option>
              ))}
            </select>
          )}
          {filtersActive && (
            <button
              type="button"
              onClick={clearFilters}
              className={`text-[11px] font-semibold text-[#1E698F] rounded ${FOCUS_RING}`}
            >
              Clear
            </button>
          )}
        </div>
      )}

      {timeline.length === 0 ? (
        <TimelineEmptyState onViewChange={onViewChange} />
      ) : filtered.length === 0 ? (
        <div className="py-8 text-center text-[13px] text-[#94A3B8]">
          No activity matches these filters.{' '}
          <button
            type="button"
            onClick={clearFilters}
            className={`text-[#1E698F] font-semibold rounded ${FOCUS_RING}`}
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="flex flex-col">
          {filtered.map((item, idx) => (
            <TimelineRow
              key={item.id}
              item={item}
              isFirst={idx === 0}
              isLast={idx === filtered.length - 1}
              onViewChange={onViewChange}
            />
          ))}
        </div>
      )}
    </div>
  );
};

// ── System health ─────────────────────────────────────────────────

const SystemHealthSkeleton: React.FC = () => (
  <div className="bg-white border border-[#E5E7EB] rounded-sm p-[18px] flex flex-col gap-3">
    <div className={`h-4 w-32 ${SKELETON}`} />
    {Array.from({ length: 3 }).map((_, i) => (
      <div key={i} className="flex flex-col gap-1">
        <div className={`h-3 w-full ${SKELETON}`} />
        <div className={`h-3 w-3/4 ${SKELETON}`} />
      </div>
    ))}
  </div>
);

const SystemHealth: React.FC<{ systems: SystemRow[]; isLoading: boolean }> = ({ systems, isLoading }) => {
  if (isLoading) return <SystemHealthSkeleton />;

  const attention = systems.filter((s) => s.status !== 'ok' && s.status !== 'optional');
  const passed = systems.filter((s) => s.status === 'ok');
  const optional = systems.filter((s) => s.status === 'optional');

  const renderRow = (s: SystemRow) => (
    <div key={s.key} className={`flex flex-col gap-1 rounded border p-3 ${SYSTEM_STYLE[s.status].className}`}>
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <span className="w-[6px] h-[6px] rounded-full flex-shrink-0" style={{ background: SYSTEM_DOT[s.status] }} />
        <span className="text-[12px] font-semibold flex-1 min-w-0 break-words">{s.name}</span>
        <span className="text-[11px] font-semibold flex-shrink-0">{SYSTEM_STYLE[s.status].label}</span>
      </div>
      <div className="text-[11px] text-slate-600 leading-[1.5] pl-[14px]">{s.detail}</div>
      {s.checked_at && <div className="text-[10px] text-slate-500 pl-[14px]">Checked {new Date(s.checked_at).toLocaleString()}</div>}
    </div>
  );

  return (
    <div id="system-health" tabIndex={-1} role="region" aria-label="System health" className="scroll-mt-20 bg-white border border-slate-200 rounded-sm p-[18px] flex flex-col gap-3">
      <div className="flex items-center gap-2 text-slate-800">
        <ShieldAlert size={16} className="flex-shrink-0" />
        <span className="text-[13px] font-bold">System health</span>
      </div>
      <p className="text-[12px] text-slate-700">
        {systems.length === 0 ? 'No checks available yet.' : `${attention.length} ${attention.length === 1 ? 'needs' : 'need'} attention · ${passed.length} passed · ${optional.length} optional`}
      </p>
      <p className="text-[11px] text-slate-600 leading-relaxed">
        Green: check passed. Red: repair needed. Amber: review needed, not necessarily an outage.
        Gray: optional or not verified. Connection checks do not prove data is current or complete.
        Email quality covers the last 7 days.
      </p>
      <div className="flex flex-col gap-2">{attention.map(renderRow)}</div>
      {passed.length > 0 && (
        <details className="rounded border border-emerald-200 bg-emerald-50 p-3">
          <summary className={`cursor-pointer text-[12px] font-semibold text-emerald-800 rounded ${FOCUS_RING}`}>
            {passed.length} checks passed — no action needed for these checks
          </summary>
          <div className="mt-3 flex flex-col gap-2">{passed.map(renderRow)}</div>
        </details>
      )}
      {optional.length > 0 && (
        <details className="rounded border border-slate-200 bg-slate-50 p-3">
          <summary className={`cursor-pointer text-[12px] font-semibold text-slate-600 rounded ${FOCUS_RING}`}>
            {optional.length} optional integrations — not counted as problems
          </summary>
          <div className="mt-3 flex flex-col gap-2">{optional.map(renderRow)}</div>
        </details>
      )}
      <div className="border-t border-slate-200 pt-3 text-[11px] text-slate-600 leading-relaxed">
        <a
          href="https://github.com/boilermanc/sproutify-trellis/issues?q=is%3Aissue+is%3Aopen+label%3Atrellis-health"
          target="_blank"
          rel="noopener noreferrer"
          className={`inline-block text-[12px] font-semibold text-[#1E698F] underline rounded ${FOCUS_RING}`}
        >
          Open GitHub repair queue ↗
        </a>
        <p className="mt-1">The daily bot creates or updates issues for checks needing attention. It does not fix code automatically.</p>
        <p className="mt-1">Ask Codex to fix an issue, review and deploy the fix, then the bot closes it after a complete recheck confirms recovery.</p>
      </div>
    </div>
  );
};

// ── Queue · needs a person ────────────────────────────────────────

const QueueSkeleton: React.FC = () => (
  <div className="bg-white border border-[#E5E7EB] rounded-sm p-[18px] flex flex-col gap-[13px]">
    <div className={`h-4 w-40 ${SKELETON}`} />
    {Array.from({ length: 4 }).map((_, i) => (
      <div key={i} className="flex items-center gap-3">
        <div className={`w-1 h-8 rounded-full ${SKELETON}`} />
        <div className="flex-1 flex flex-col gap-1">
          <div className={`h-3 w-full ${SKELETON}`} />
          <div className={`h-3 w-1/2 ${SKELETON}`} />
        </div>
      </div>
    ))}
  </div>
);

const QueuePanel: React.FC<{
  queue: QueueItem[];
  isLoading: boolean;
  onSeeAllQueue: () => void;
  onViewChange?: (view: ViewState) => void;
  onInlineSync?: (item: QueueItem) => void;
  syncingConnIds?: string[];
  outcomes?: Record<string, QueueOutcome>;
  onDismissOutcome?: (key: string) => void;
}> = ({ queue, isLoading, onSeeAllQueue, onViewChange, onInlineSync, syncingConnIds, outcomes, onDismissOutcome }) => {
  if (isLoading) return <QueueSkeleton />;

  // Mirrors Morning Standup: a resolved item keeps showing here (with its
  // real outcome) until dismissed, rather than just vanishing when it clears
  // out of the derived queue. Completed cards sort to the bottom of the top 4.
  const byKey = new Map<string, { item: QueueItem; outcome?: QueueOutcome }>();
  for (const i of queue) byKey.set(i.key, { item: i });
  if (outcomes) for (const o of Object.values<QueueOutcome>(outcomes)) byKey.set(o.item.key, { item: o.item, outcome: o });
  const cards = [...byKey.values()]
    .sort((a, b) => (a.outcome?.status === 'success' ? 1 : 0) - (b.outcome?.status === 'success' ? 1 : 0))
    .slice(0, 4);

  return (
    <div className="bg-white border border-[#E5E7EB] rounded-sm p-[18px] flex flex-col gap-[13px]">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-bold text-[#111827]">Queue · needs a person</span>
        <button
          type="button"
          onClick={onSeeAllQueue}
          className={`text-[11px] font-bold text-[#1E698F] rounded ${FOCUS_RING}`}
        >
          See all {queue.length}
        </button>
      </div>
      {cards.length === 0 ? (
        <p className="text-[12px] text-[#94A3B8]">Nothing needs a person right now.</p>
      ) : (
        cards.map(({ item, outcome }) => {
          if (outcome?.status === 'success') {
            return (
              <div key={item.key} className="flex items-stretch gap-3 queue-complete-flash rounded-sm -mx-1 px-1">
                <span className="w-1 rounded-[99px] flex-shrink-0 bg-[#10B981]" />
                <CheckCircle2 size={14} className="queue-check-pop flex-shrink-0 text-[#059669] mt-[1px]" />
                <div className="flex-1 min-w-0 flex flex-col gap-[2px]">
                  <span className="text-[12px] font-bold text-[#065F46] leading-[1.35] truncate">{item.title}</span>
                  <span className="text-[11px] text-[#059669] truncate">{outcome.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => onDismissOutcome?.(item.key)}
                  className={`text-[11px] font-bold text-[#059669] flex-shrink-0 self-start rounded ${FOCUS_RING}`}
                >
                  Dismiss
                </button>
              </div>
            );
          }
          const isSync = item.inlineAction === 'sync';
          const isSyncing = isSync && !!item.connectionId && (syncingConnIds?.includes(item.connectionId) ?? false);
          const handle = () => {
            if (isSync) onInlineSync?.(item);
            else if (item.actionView) onViewChange?.(item.actionView);
          };
          return (
            <div key={item.key} className="flex items-stretch gap-3">
              <span className="w-1 rounded-[99px] flex-shrink-0" style={{ background: SEVERITY_COLOR[item.severity] }} />
              <div className="flex-1 min-w-0 flex flex-col gap-[2px]">
                <span className="text-[12px] font-bold text-[#1F2937] leading-[1.35]">{item.title}</span>
                <span className="text-[11px] text-[#9CA3AF] truncate">
                  {outcome?.status === 'error' ? outcome.message : (
                    <>
                      {item.branchName}
                      {item.occurredAt ? ` · ${timeAgoShort(item.occurredAt)}` : ''}
                    </>
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={handle}
                disabled={isSyncing}
                className={`text-[11px] font-bold flex-shrink-0 self-start rounded disabled:opacity-60 disabled:cursor-not-allowed ${
                  outcome?.status === 'error' ? 'text-[#DC2626]' : 'text-[#1E698F]'
                } ${FOCUS_RING}`}
              >
                {isSyncing ? 'Syncing…' : outcome?.status === 'error' ? 'Retry' : item.actionLabel}
              </button>
            </div>
          );
        })
      )}
    </div>
  );
};

// ── {7|30}-day totals ─────────────────────────────────────────────

const TotalsSkeleton: React.FC = () => (
  <div className="bg-white border border-[#E5E7EB] rounded-sm p-[18px] flex flex-col gap-3">
    <div className={`h-4 w-28 ${SKELETON}`} />
    {Array.from({ length: 4 }).map((_, i) => (
      <div key={i} className="flex items-center gap-2">
        <div className={`h-4 w-[74px] ${SKELETON}`} />
        <div className={`h-3 flex-1 ${SKELETON}`} />
      </div>
    ))}
  </div>
);

interface TotalRow {
  key: string;
  label: string;
  value: string;
  deltaText: string | null;
  deltaPositive: boolean;
}

const TotalsPanel: React.FC<{ totals: WindowTotals; window: TimeWindow; isLoading: boolean }> = ({
  totals,
  window: timeWindow,
  isLoading,
}) => {
  if (isLoading) return <TotalsSkeleton />;

  const rows: TotalRow[] = [
    {
      key: 'revenue',
      label: `Revenue · ${timeWindow}`,
      value: formatCurrency(totals.revenue.value),
      deltaText: formatSignedPct(totals.revenue.deltaPct),
      deltaPositive: (totals.revenue.deltaPct ?? 0) >= 0,
    },
    {
      key: 'posts',
      label: 'Posts published',
      value: totals.postsPublished.value.toLocaleString(),
      deltaText: formatSignedInt(totals.postsPublished.delta),
      deltaPositive: (totals.postsPublished.delta ?? 0) >= 0,
    },
    {
      key: 'profiles',
      label: 'New profiles',
      value: totals.newProfiles.value.toLocaleString(),
      deltaText: formatSignedInt(totals.newProfiles.delta),
      deltaPositive: (totals.newProfiles.delta ?? 0) >= 0,
    },
    {
      key: 'opens',
      label: totals.hasEmailData ? `Email opens · ${totals.bounced} bounced` : 'Email opens',
      value: totals.hasEmailData ? `${totals.openRate.value.toFixed(1)}%` : '—',
      deltaText: totals.hasEmailData ? formatSignedPts(totals.openRate.delta) : null,
      deltaPositive: (totals.openRate.delta ?? 0) >= 0,
    },
  ];

  return (
    <div className="bg-white border border-[#E5E7EB] rounded-sm p-[18px] flex flex-col gap-3">
      <span className="text-[13px] font-bold text-[#111827]">{timeWindow === '7d' ? '7-day totals' : '30-day totals'}</span>
      {rows.map((row) => (
        <div key={row.key} className="flex items-baseline gap-2">
          <span className="font-mono text-[17px] font-semibold text-[#111827] w-[74px] flex-shrink-0">{row.value}</span>
          <span className="text-[11px] text-[#6B7280] flex-1 min-w-0 truncate">{row.label}</span>
          {row.deltaText && (
            <span
              className={`text-[11px] font-semibold flex-shrink-0 ${row.deltaPositive ? 'text-[#059669]' : 'text-[#DC2626]'}`}
            >
              {row.deltaText}
            </span>
          )}
        </div>
      ))}
    </div>
  );
};

// ── Root ──────────────────────────────────────────────────────────

const ControlRoom: React.FC<ControlRoomProps> = ({
  branchCards,
  timeline,
  systems,
  queue,
  totals,
  window: timeWindow,
  isLoading,
  healthLoading,
  healthRequested,
  onViewChange,
  onSelectBranch,
  onSeeAllQueue,
  onConnectSpoke,
  onInlineSync,
  syncingConnIds,
  outcomes,
  onDismissOutcome,
}) => {
  return (
    <div className="grid grid-cols-1 items-start gap-3 sm:gap-5 xl:grid-cols-[1fr_330px]">
      <div className="order-2 flex min-w-0 flex-col gap-3 sm:gap-[18px] xl:order-1">
        <BranchStrip
          branchCards={branchCards}
          isLoading={isLoading}
          onSelectBranch={onSelectBranch}
          onConnectSpoke={onConnectSpoke}
        />
        <TodayTimeline timeline={timeline} isLoading={isLoading} onViewChange={onViewChange} />
      </div>
      <div className="order-1 flex flex-col gap-3 sm:gap-[14px] xl:order-2">
        <div className={healthRequested ? 'block' : 'hidden sm:block'}>
          <SystemHealth systems={systems} isLoading={healthLoading ?? isLoading} />
        </div>
        <QueuePanel
          queue={queue}
          isLoading={isLoading}
          onSeeAllQueue={onSeeAllQueue}
          onViewChange={onViewChange}
          onInlineSync={onInlineSync}
          syncingConnIds={syncingConnIds}
          outcomes={outcomes}
          onDismissOutcome={onDismissOutcome}
        />
        <TotalsPanel totals={totals} window={timeWindow} isLoading={isLoading} />
      </div>
    </div>
  );
};

export default ControlRoom;
