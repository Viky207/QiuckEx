import { getQuickexApiBase } from "@/lib/api";

export type FrequencyType = "daily" | "weekly" | "monthly" | "yearly";
export type RecurringStatus = "active" | "paused" | "completed" | "cancelled";
export type ExecutionStatus = "pending" | "processing" | "success" | "failed" | "skipped";

export interface RecurringExecution {
  id: string;
  periodNumber: number;
  scheduledAt: string;
  executedAt?: string | null;
  amount: number;
  asset: string;
  status: ExecutionStatus;
  transactionHash?: string | null;
  failureReason?: string | null;
  retryCount: number;
  notificationSent: boolean;
  createdAt: string;
}

export interface RecurringSchedule {
  id: string;
  username?: string | null;
  destination?: string | null;
  payerPublicKey?: string | null;
  amount: number;
  asset: string;
  assetIssuer?: string | null;
  frequency: FrequencyType;
  startDate: string;
  endDate?: string | null;
  totalPeriods?: number | null;
  executedCount: number;
  nextExecutionDate: string | null;
  status: RecurringStatus;
  memo?: string | null;
  memoType?: string | null;
  referenceId?: string | null;
  privacyEnabled: boolean;
  createdAt: string;
  updatedAt: string;
  executions?: RecurringExecution[];
}

export interface CreateRecurringInput {
  amount: number;
  asset: string;
  assetIssuer?: string;
  destination: string;
  frequency: FrequencyType;
  startDate?: string;
  endDate?: string;
  totalPeriods?: number;
  memo?: string;
  referenceId?: string;
}

export type UpdateRecurringInput = Partial<
  Pick<CreateRecurringInput, "amount" | "frequency" | "endDate" | "totalPeriods" | "memo" | "referenceId">
>;

export type RecurringErrorCode =
  | "invalid"
  | "not_found"
  | "conflict"
  | "unavailable"
  | "network"
  | "unknown";

const STABLE_MESSAGES: Record<RecurringErrorCode, string> = {
  invalid: "Some of the schedule details are invalid. Check the form and try again.",
  not_found: "This schedule no longer exists. Refresh the list and try again.",
  conflict: "This schedule's state changed. Refresh and try again.",
  unavailable: "Recurring schedules are unavailable right now. Please try again shortly.",
  network: "Could not reach QuickEx. Check your connection and try again.",
  unknown: "Something went wrong. Please try again.",
};

export class RecurringApiError extends Error {
  constructor(
    readonly code: RecurringErrorCode,
    readonly status: number,
    message?: string,
  ) {
    super(message ?? STABLE_MESSAGES[code]);
    this.name = "RecurringApiError";
  }
}

export function recurringErrorMessage(err: unknown): string {
  if (err instanceof RecurringApiError) return err.message;
  return STABLE_MESSAGES.unknown;
}

function codeForStatus(status: number): RecurringErrorCode {
  if (status === 400 || status === 422) return "invalid";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status >= 500 || status === 429) return "unavailable";
  return "unknown";
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${getQuickexApiBase()}/links/recurring${path}`, {
      ...init,
      headers: { Accept: "application/json", "Content-Type": "application/json", ...init.headers },
    });
  } catch {
    throw new RecurringApiError("network", 0);
  }

  if (!res.ok) {
    const code = codeForStatus(res.status);
    // Server text is only shown for validation errors, where it describes the input.
    let serverMessage: string | undefined;
    if (code === "invalid") {
      const body = (await res.json().catch(() => ({}))) as { message?: unknown };
      if (typeof body.message === "string") serverMessage = body.message;
      else if (Array.isArray(body.message) && body.message.every((m) => typeof m === "string")) {
        serverMessage = body.message.join(". ");
      }
    }
    throw new RecurringApiError(code, res.status, serverMessage);
  }

  const body = (await res.json()) as { data: T };
  return body.data;
}

export interface RecurringListPage {
  items: RecurringSchedule[];
  nextCursor: string | null;
  hasMore: boolean;
}

export const recurringApi = {
  list(params: { destination: string; status?: RecurringStatus; cursor?: string; limit?: number }): Promise<RecurringListPage> {
    const qs = new URLSearchParams({ destination: params.destination, limit: String(params.limit ?? 20) });
    if (params.status) qs.set("status", params.status);
    if (params.cursor) qs.set("cursor", params.cursor);
    return fetch(`${getQuickexApiBase()}/links/recurring?${qs.toString()}`, {
      headers: { Accept: "application/json" },
    })
      .catch(() => {
        throw new RecurringApiError("network", 0);
      })
      .then(async (res) => {
        if (!res.ok) throw new RecurringApiError(codeForStatus(res.status), res.status);
        const body = (await res.json()) as {
          data: RecurringSchedule[];
          next_cursor: string | null;
          has_more: boolean;
        };
        return { items: body.data, nextCursor: body.next_cursor, hasMore: body.has_more };
      });
  },

  get(id: string): Promise<RecurringSchedule> {
    return request<RecurringSchedule>(`/${encodeURIComponent(id)}`);
  },

  create(input: CreateRecurringInput): Promise<RecurringSchedule> {
    return request<RecurringSchedule>("", { method: "POST", body: JSON.stringify(input) });
  },

  update(id: string, input: UpdateRecurringInput): Promise<RecurringSchedule> {
    return request<RecurringSchedule>(`/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  pause(id: string): Promise<RecurringSchedule> {
    return request<RecurringSchedule>(`/${encodeURIComponent(id)}/pause`, { method: "POST" });
  },

  resume(id: string): Promise<RecurringSchedule> {
    return request<RecurringSchedule>(`/${encodeURIComponent(id)}/resume`, { method: "POST" });
  },

  cancel(id: string): Promise<RecurringSchedule> {
    return request<RecurringSchedule>(`/${encodeURIComponent(id)}/cancel`, { method: "POST" });
  },

  executions(id: string): Promise<RecurringExecution[]> {
    return request<RecurringExecution[]>(`/${encodeURIComponent(id)}/executions`);
  },
};
