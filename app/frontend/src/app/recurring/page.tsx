"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { resolveAuthenticatedPublicKey } from "@/lib/publicKey";
import {
  recurringApi,
  recurringErrorMessage,
  type CreateRecurringInput,
  type FrequencyType,
  type RecurringExecution,
  type RecurringSchedule,
  type RecurringStatus,
} from "@/hooks/recurringApi";

const STELLAR_KEY_REGEX = /^G[A-Z2-7]{55}$/;

const FREQUENCIES: { value: FrequencyType; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

const STATUS_STYLES: Record<RecurringStatus, string> = {
  active: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  paused: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  completed: "bg-indigo-500/10 text-indigo-400 border-indigo-500/20",
  cancelled: "bg-slate-500/10 text-slate-400 border-slate-500/20",
};

const EXECUTION_STYLES: Record<RecurringExecution["status"], string> = {
  pending: "bg-slate-500/10 text-slate-400",
  processing: "bg-blue-500/10 text-blue-400",
  success: "bg-emerald-500/10 text-emerald-400",
  failed: "bg-red-500/10 text-red-400",
  skipped: "bg-amber-500/10 text-amber-400",
};

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

function cycleLabel(s: RecurringSchedule): string {
  return s.totalPeriods
    ? `${s.executedCount} / ${s.totalPeriods} cycles`
    : `${s.executedCount} cycles`;
}

function StatusBadge({ status }: { status: RecurringStatus }) {
  return (
    <span
      className={`px-2 py-1 rounded-md border text-[10px] font-black uppercase tracking-widest ${STATUS_STYLES[status]}`}
    >
      {status}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Create form
// ---------------------------------------------------------------------------

interface CreateFormProps {
  defaultDestination: string;
  onCreated: (schedule: RecurringSchedule) => void;
  onCancel: () => void;
}

function CreateScheduleForm({ defaultDestination, onCreated, onCancel }: CreateFormProps) {
  const [amount, setAmount] = useState("");
  const [asset, setAsset] = useState("XLM");
  const [assetIssuer, setAssetIssuer] = useState("");
  const [destination, setDestination] = useState(defaultDestination);
  const [frequency, setFrequency] = useState<FrequencyType>("monthly");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [totalPeriods, setTotalPeriods] = useState("");
  const [memo, setMemo] = useState("");
  const [referenceId, setReferenceId] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const validate = (): Record<string, string> => {
    const next: Record<string, string> = {};
    const amountNum = Number(amount);
    if (!amount || !Number.isFinite(amountNum) || amountNum <= 0) {
      next.amount = "Enter an amount greater than 0.";
    }
    if (!asset.trim()) next.asset = "Enter an asset code, such as XLM or USDC.";
    if (asset.trim() && asset.trim().toUpperCase() !== "XLM" && !STELLAR_KEY_REGEX.test(assetIssuer.trim())) {
      next.assetIssuer = "Non-native assets need a valid issuer public key (starts with G).";
    }
    if (!STELLAR_KEY_REGEX.test(destination.trim())) {
      next.destination = "Enter a valid Stellar public key (starts with G, 56 characters).";
    }
    if (startDate && endDate && new Date(endDate) <= new Date(startDate)) {
      next.endDate = "The end date must be after the start date.";
    }
    if (totalPeriods) {
      const n = Number(totalPeriods);
      if (!Number.isInteger(n) || n < 1) next.totalPeriods = "Enter a whole number of cycles, 1 or more.";
    }
    return next;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    const input: CreateRecurringInput = {
      amount: Number(amount),
      asset: asset.trim().toUpperCase(),
      destination: destination.trim(),
      frequency,
      ...(asset.trim().toUpperCase() !== "XLM" && assetIssuer.trim()
        ? { assetIssuer: assetIssuer.trim() }
        : {}),
      ...(startDate ? { startDate: new Date(startDate).toISOString() } : {}),
      ...(endDate ? { endDate: new Date(endDate).toISOString() } : {}),
      ...(totalPeriods ? { totalPeriods: Number(totalPeriods) } : {}),
      ...(memo.trim() ? { memo: memo.trim() } : {}),
      ...(referenceId.trim() ? { referenceId: referenceId.trim() } : {}),
    };

    setSubmitting(true);
    try {
      const created = await recurringApi.create(input);
      onCreated(created);
    } catch (err) {
      setFormError(recurringErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    "w-full bg-surface border border-border-strong rounded-xl px-4 py-3 text-sm outline-none focus:border-indigo-500 transition";
  const labelClass = "block text-xs font-bold text-subtle mb-1 uppercase tracking-wider";
  const errorClass = "text-xs text-red-400 mt-1";

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-label="Create recurring payment schedule"
      className="rounded-3xl bg-card border border-border p-6 md:p-8 space-y-6"
    >
      <div>
        <h2 className="text-xl font-bold">New recurring schedule</h2>
        <p className="text-sm text-subtle mt-2">
          Each cycle creates a payment link. The payer reviews and signs every payment with their own
          wallet. QuickEx never debits a wallet automatically.
        </p>
      </div>

      {formError && (
        <div role="alert" className="p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
          {formError}
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-5">
        <div>
          <label htmlFor="rec-amount" className={labelClass}>Amount *</label>
          <input
            id="rec-amount"
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            aria-invalid={Boolean(errors.amount)}
            aria-describedby={errors.amount ? "rec-amount-err" : undefined}
            className={inputClass}
          />
          {errors.amount && <p id="rec-amount-err" className={errorClass}>{errors.amount}</p>}
        </div>

        <div>
          <label htmlFor="rec-frequency" className={labelClass}>Interval *</label>
          <select
            id="rec-frequency"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as FrequencyType)}
            className={inputClass}
          >
            {FREQUENCIES.map((f) => (
              <option key={f.value} value={f.value}>{f.label}</option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="rec-asset" className={labelClass}>Asset *</label>
          <input
            id="rec-asset"
            type="text"
            value={asset}
            onChange={(e) => setAsset(e.target.value)}
            aria-invalid={Boolean(errors.asset)}
            className={inputClass}
          />
          {errors.asset && <p className={errorClass}>{errors.asset}</p>}
        </div>

        <div>
          <label htmlFor="rec-issuer" className={labelClass}>Asset issuer</label>
          <input
            id="rec-issuer"
            type="text"
            value={assetIssuer}
            onChange={(e) => setAssetIssuer(e.target.value)}
            placeholder="Only for non-XLM assets"
            aria-invalid={Boolean(errors.assetIssuer)}
            className={inputClass}
          />
          {errors.assetIssuer && <p className={errorClass}>{errors.assetIssuer}</p>}
        </div>

        <div className="md:col-span-2">
          <label htmlFor="rec-destination" className={labelClass}>Destination (Stellar public key) *</label>
          <input
            id="rec-destination"
            type="text"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            aria-invalid={Boolean(errors.destination)}
            className={`${inputClass} font-mono`}
          />
          {errors.destination && <p className={errorClass}>{errors.destination}</p>}
        </div>

        <div>
          <label htmlFor="rec-start" className={labelClass}>Start date</label>
          <input
            id="rec-start"
            type="datetime-local"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor="rec-end" className={labelClass}>End date</label>
          <input
            id="rec-end"
            type="datetime-local"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            aria-invalid={Boolean(errors.endDate)}
            className={inputClass}
          />
          {errors.endDate && <p className={errorClass}>{errors.endDate}</p>}
        </div>

        <div>
          <label htmlFor="rec-cycles" className={labelClass}>Max cycles</label>
          <input
            id="rec-cycles"
            type="number"
            min="1"
            step="1"
            value={totalPeriods}
            onChange={(e) => setTotalPeriods(e.target.value)}
            placeholder="Leave empty for no limit"
            aria-invalid={Boolean(errors.totalPeriods)}
            className={inputClass}
          />
          {errors.totalPeriods && <p className={errorClass}>{errors.totalPeriods}</p>}
        </div>

        <div>
          <label htmlFor="rec-memo" className={labelClass}>Memo</label>
          <input
            id="rec-memo"
            type="text"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            className={inputClass}
          />
        </div>

        <div className="md:col-span-2">
          <label htmlFor="rec-ref" className={labelClass}>Reference ID</label>
          <input
            id="rec-ref"
            type="text"
            value={referenceId}
            onChange={(e) => setReferenceId(e.target.value)}
            className={inputClass}
          />
        </div>
      </div>

      <div className="flex gap-3 justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="px-5 py-3 border border-border-strong rounded-xl text-sm font-bold hover:bg-surface transition"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="px-5 py-3 bg-indigo-500 text-white rounded-xl text-sm font-bold hover:bg-indigo-400 transition disabled:opacity-50"
        >
          {submitting ? "Creating…" : "Create schedule"}
        </button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Confirmation dialog
// ---------------------------------------------------------------------------

function ConfirmDialog({
  title,
  body,
  confirmLabel,
  onConfirm,
  onClose,
  busy,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
  busy: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-body"
        className="w-full max-w-md rounded-3xl bg-card border border-border p-6 space-y-4"
      >
        <h2 id="confirm-title" className="text-lg font-bold">{title}</h2>
        <p id="confirm-body" className="text-sm text-subtle">{body}</p>
        <div className="flex gap-3 justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-4 py-2 border border-border-strong rounded-xl text-sm font-bold hover:bg-surface transition"
          >
            Keep schedule
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="px-4 py-2 bg-red-500 text-white rounded-xl text-sm font-bold hover:bg-red-400 transition disabled:opacity-50"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function RecurringPaymentsPage() {
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [schedules, setSchedules] = useState<RecurringSchedule[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<RecurringStatus | "">("");
  const [showCreate, setShowCreate] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [historyById, setHistoryById] = useState<Record<string, RecurringExecution[]>>({});
  const [pendingIds, setPendingIds] = useState<Set<string>>(new Set());
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);

  const loadSchedules = useCallback(
    async (destination: string, cursor?: string) => {
      setLoading(true);
      setLoadError(null);
      try {
        const page = await recurringApi.list({
          destination,
          status: statusFilter || undefined,
          cursor,
        });
        setSchedules((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.hasMore ? page.nextCursor : null);
      } catch (err) {
        setLoadError(recurringErrorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [statusFilter],
  );

  useEffect(() => {
    const key = resolveAuthenticatedPublicKey();
    setPublicKey(key);
    if (key) {
      void loadSchedules(key);
    }
  }, [loadSchedules]);

  const replaceSchedule = (updated: RecurringSchedule) =>
    setSchedules((prev) => prev.map((s) => (s.id === updated.id ? { ...s, ...updated } : s)));

  const setPending = (id: string, on: boolean) =>
    setPendingIds((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  /** Pause/resume update the UI immediately and roll back if the server rejects. */
  const toggleStatus = async (schedule: RecurringSchedule) => {
    const pausing = schedule.status === "active";
    const optimistic: RecurringSchedule = {
      ...schedule,
      status: pausing ? "paused" : "active",
    };
    setActionError(null);
    setPending(schedule.id, true);
    replaceSchedule(optimistic);
    try {
      const updated = pausing
        ? await recurringApi.pause(schedule.id)
        : await recurringApi.resume(schedule.id);
      replaceSchedule(updated);
    } catch (err) {
      replaceSchedule(schedule);
      setActionError(recurringErrorMessage(err));
    } finally {
      setPending(schedule.id, false);
    }
  };

  const confirmCancel = async () => {
    if (!confirmCancelId) return;
    const id = confirmCancelId;
    setPending(id, true);
    setActionError(null);
    try {
      const updated = await recurringApi.cancel(id);
      replaceSchedule(updated);
      setConfirmCancelId(null);
    } catch (err) {
      setActionError(recurringErrorMessage(err));
      setConfirmCancelId(null);
    } finally {
      setPending(id, false);
    }
  };

  const toggleHistory = async (id: string) => {
    if (expandedId === id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(id);
    if (historyById[id]) return;
    try {
      const rows = await recurringApi.executions(id);
      setHistoryById((prev) => ({ ...prev, [id]: rows }));
    } catch (err) {
      setActionError(recurringErrorMessage(err));
    }
  };

  const confirmTarget = useMemo(
    () => schedules.find((s) => s.id === confirmCancelId) ?? null,
    [schedules, confirmCancelId],
  );

  return (
    <main className="min-h-screen px-6 py-10 md:px-12 text-foreground">
      <div className="max-w-6xl mx-auto space-y-8">
        <header className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
          <div>
            <Link href="/dashboard" className="text-xs font-bold text-subtle hover:text-foreground">
              ← Dashboard
            </Link>
            <h1 className="text-3xl font-black mt-2">Recurring payments</h1>
            <p className="text-subtle mt-2 max-w-2xl">
              Schedules create a new payment link for each cycle. Payers sign each payment themselves.
              QuickEx does not move funds from a wallet without that signature.
            </p>
          </div>
          {publicKey && !showCreate && (
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="px-5 py-3 bg-indigo-500 text-white rounded-xl text-sm font-bold hover:bg-indigo-400 transition self-start md:self-auto"
            >
              + New schedule
            </button>
          )}
        </header>

        {!publicKey && (
          <div className="rounded-3xl bg-card border border-border p-8 text-center text-subtle">
            Connect the wallet that receives payments to view and manage its recurring schedules.
          </div>
        )}

        {publicKey && showCreate && (
          <CreateScheduleForm
            defaultDestination={publicKey}
            onCancel={() => setShowCreate(false)}
            onCreated={(created) => {
              setShowCreate(false);
              setSchedules((prev) => [created, ...prev]);
            }}
          />
        )}

        {publicKey && (
          <section aria-labelledby="schedules-heading" className="rounded-3xl bg-card border border-border overflow-hidden">
            <div className="p-6 border-b border-border flex flex-wrap items-center justify-between gap-3">
              <h2 id="schedules-heading" className="text-xl font-bold">Schedules</h2>
              <div className="flex items-center gap-2">
                <label htmlFor="rec-filter" className="text-xs font-bold text-subtle uppercase tracking-wider">
                  Status
                </label>
                <select
                  id="rec-filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as RecurringStatus | "")}
                  className="bg-surface border border-border-strong rounded-lg px-3 py-2 text-sm outline-none focus:border-indigo-500"
                >
                  <option value="">All</option>
                  <option value="active">Active</option>
                  <option value="paused">Paused</option>
                  <option value="completed">Completed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
            </div>

            {actionError && (
              <div role="alert" className="m-6 p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-sm">
                {actionError}
              </div>
            )}

            {loadError && (
              <div role="alert" className="m-6 p-4 rounded-xl bg-red-500/10 border border-red-500/30 text-red-400 text-sm flex items-center justify-between gap-4">
                <span>{loadError}</span>
                <button
                  type="button"
                  onClick={() => void loadSchedules(publicKey)}
                  className="px-3 py-1.5 bg-red-500/20 hover:bg-red-500/30 text-red-300 rounded-lg text-xs font-bold"
                >
                  Retry
                </button>
              </div>
            )}

            {!loading && !loadError && schedules.length === 0 && (
              <p className="p-8 text-center text-subtle">No recurring schedules yet.</p>
            )}

            {schedules.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr className="text-subtle text-xs font-bold uppercase tracking-wider border-b border-border">
                      <th scope="col" className="px-6 py-4">Amount</th>
                      <th scope="col" className="px-6 py-4">Interval</th>
                      <th scope="col" className="px-6 py-4">Next run</th>
                      <th scope="col" className="px-6 py-4">Progress</th>
                      <th scope="col" className="px-6 py-4">Status</th>
                      <th scope="col" className="px-6 py-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {schedules.map((s) => {
                      const busy = pendingIds.has(s.id);
                      const isOpen = expandedId === s.id;
                      const terminal = s.status === "cancelled" || s.status === "completed";
                      const history = historyById[s.id];
                      return (
                        <Fragment key={s.id}>
                          <tr className="align-middle">
                            <td className="px-6 py-4 font-bold">
                              {s.amount} {s.asset}
                            </td>
                            <td className="px-6 py-4 text-sm capitalize">{s.frequency}</td>
                            <td className="px-6 py-4 text-sm">
                              {s.status === "active" ? formatDateTime(s.nextExecutionDate) : "—"}
                            </td>
                            <td className="px-6 py-4 text-sm text-subtle">{cycleLabel(s)}</td>
                            <td className="px-6 py-4"><StatusBadge status={s.status} /></td>
                            <td className="px-6 py-4">
                              <div className="flex justify-end gap-2 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => void toggleHistory(s.id)}
                                  aria-expanded={isOpen}
                                  className="px-3 py-1.5 text-xs font-bold border border-border-strong rounded-lg hover:bg-surface transition"
                                >
                                  {isOpen ? "Hide history" : "History"}
                                </button>
                                {!terminal && (
                                  <button
                                    type="button"
                                    onClick={() => void toggleStatus(s)}
                                    disabled={busy}
                                    className="px-3 py-1.5 text-xs font-bold border border-border-strong rounded-lg hover:bg-surface transition disabled:opacity-50"
                                  >
                                    {s.status === "active" ? "Pause" : "Resume"}
                                  </button>
                                )}
                                {!terminal && (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmCancelId(s.id)}
                                    disabled={busy}
                                    className="px-3 py-1.5 text-xs font-bold text-red-400 border border-red-500/30 rounded-lg hover:bg-red-500/10 transition disabled:opacity-50"
                                  >
                                    Cancel
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {isOpen && (
                            <tr className="bg-surface/40">
                              <td colSpan={6} className="px-6 pb-6 pt-2">
                                {history && history.length > 0 ? (
                                  <table className="w-full text-left text-sm">
                                    <caption className="sr-only">Cycle history for this schedule</caption>
                                    <thead>
                                      <tr className="text-subtle text-xs font-bold uppercase tracking-wider">
                                        <th scope="col" className="py-2">Cycle</th>
                                        <th scope="col" className="py-2">Scheduled</th>
                                        <th scope="col" className="py-2">Amount</th>
                                        <th scope="col" className="py-2">Status</th>
                                        <th scope="col" className="py-2">Detail</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {history.map((e) => (
                                        <tr key={e.id} className="border-t border-border">
                                          <td className="py-2">#{e.periodNumber}</td>
                                          <td className="py-2">{formatDateTime(e.scheduledAt)}</td>
                                          <td className="py-2">{e.amount} {e.asset}</td>
                                          <td className="py-2">
                                            <span className={`px-2 py-1 rounded-md text-[10px] font-black uppercase tracking-widest ${EXECUTION_STYLES[e.status]}`}>
                                              {e.status}
                                            </span>
                                          </td>
                                          <td className="py-2 text-subtle">
                                            {e.failureReason ?? (e.transactionHash ? `Tx ${e.transactionHash.slice(0, 10)}…` : "—")}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                ) : history ? (
                                  <p className="text-sm text-subtle">No cycles have run yet.</p>
                                ) : (
                                  <p className="text-sm text-subtle">Loading history…</p>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                                  </table>
                                ) : (
                                  <p className="text-sm text-subtle">No cycles have run yet.</p>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {nextCursor && (
              <div className="p-6 border-t border-border text-center">
                <button
                  type="button"
                  onClick={() => void loadSchedules(publicKey, nextCursor)}
                  disabled={loading}
                  className="px-4 py-2 text-sm font-bold border border-border-strong rounded-xl hover:bg-surface transition disabled:opacity-50"
                >
                  {loading ? "Loading…" : "Load more"}
                </button>
              </div>
            )}
          </section>
        )}
      </div>

      {confirmTarget && (
        <ConfirmDialog
          title="Cancel this recurring schedule?"
          body={`No future cycles will be created for ${confirmTarget.amount} ${confirmTarget.asset} ${confirmTarget.frequency}. Cycles already paid are not refunded. This cannot be undone.`}
          confirmLabel="Cancel schedule"
          busy={pendingIds.has(confirmTarget.id)}
          onConfirm={() => void confirmCancel()}
          onClose={() => setConfirmCancelId(null)}
        />
      )}
    </main>
  );
}
