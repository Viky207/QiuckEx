import AsyncStorage from "@react-native-async-storage/async-storage";
import NetInfo from "@react-native-community/netinfo";
import {
  MAX_QUEUE_ITEMS,
  backoffDelayMs,
  classifyQueueError,
} from "./offline-queue-errors";

export type QueueActionStatus =
  | "pending"
  | "retrying"
  | "failed"
  | "completed"
  | "dead_letter"
  | "quarantined"
  | "conflict";

/**
 * How the queue should behave when server state has changed underneath a
 * queued action before it can be replayed.
 *
 * - retry            Re-attempt without any conflict checks (pure network
 *                    failures, idempotent writes already guarded server-side).
 * - drop             Silently discard the action when a definitive conflict is
 *                    detected (e.g. already-applied / permanent server error).
 * - require-confirm  Pause replay and surface the conflict to the user so they
 *                    can decide whether to proceed or discard.
 */
export type ConflictPolicy = "retry" | "drop" | "require-confirm";

/**
 * Terminal or informational outcome stored once an action finishes processing.
 * Persisted on the queue entry so the inspector can show a full audit trail.
 */
export type ActionOutcome =
  | "success"
  | "dropped-expired"
  | "dropped-already-applied"
  | "dropped-permanent-failure"
  | "awaiting-user-confirmation"
  | "user-confirmed"
  | "user-discarded"
  | "failed";

export interface QueuedAction<T = any> {
  id: string;
  type: string;
  payload: T;
  timestamp: number;
  status: QueueActionStatus;
  failureReason?: string | null;
  attempts: number;
  maxAttempts?: number;
  idempotencyKey?: string;
  dependsOn?: string[];
  nextRetryAt?: number;
  /** Conflict policy declared by the action type at enqueue time (defaults to "retry"). */
  conflictPolicy?: ConflictPolicy;
  /** Terminal outcome recorded after processing. */
  outcome?: ActionOutcome | null;
  /** Human-readable summary shown in the inspector after processing. */
  outcomeMessage?: string | null;
}

export interface EnqueueOptions {
  idempotencyKey?: string;
  dependsOn?: string[];
  maxAttempts?: number;
}

export interface QueueTelemetry {
  event:
    | "enqueue"
    | "process"
    | "retry"
    | "complete"
    | "fail"
    | "dead_letter"
    | "deduplicate"
    | "blocked"
    | "cancel";
  actionId?: string;
  type?: string;
  idempotencyKey?: string;
  attempts?: number;
  error?: string;
  dependsOn?: string[];
}

export function recordQueueTelemetry(telemetry: QueueTelemetry): void {
  if (__DEV__) {
    console.log("[OfflineQueue]", JSON.stringify(telemetry));
  }
}

const OFFLINE_QUEUE_KEY = "quickex.offline-queue.v1";
const DEFAULT_MAX_ATTEMPTS = 5;

/**
 * HTTP status codes that indicate the server definitively rejected the action
 * and retrying with the same payload will never succeed.
 */
const PERMANENT_FAILURE_STATUSES = new Set([400, 404, 409, 410, 422]);

// ---------------------------------------------------------------------------
// Conflict-policy registry
// ---------------------------------------------------------------------------

/**
 * Each action type can declare a conflict policy by calling
 * `registerConflictPolicy` at module initialisation time.
 *
 * Types that do not register default to "retry".
 */
const conflictPolicies: Record<string, ConflictPolicy> = {};

export function registerConflictPolicy(
  type: string,
  policy: ConflictPolicy,
): void {
  conflictPolicies[type] = policy;
}

export function getConflictPolicy(type: string): ConflictPolicy {
  return conflictPolicies[type] ?? "retry";
}


/**
 * Retrieves all queued actions from local storage.
 */
export async function getOfflineQueue(): Promise<QueuedAction[]> {
  try {
    const raw = await AsyncStorage.getItem(OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as QueuedAction[];
  } catch (error) {
    console.error("Failed to load offline queue", error);
    return [];
  }
}

/**
 * Saves the entire queue array to local storage.
 */
export async function saveOfflineQueue(queue: QueuedAction[]): Promise<void> {
  try {
    await AsyncStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  } catch (error) {
    console.error("Failed to save offline queue", error);
  }
}

/**
 * Enqueues a new offline action with idempotency deduplication and dependency support.
 */
export async function enqueueAction<T = any>(
  type: string,
  payload: T,
  options?: EnqueueOptions,
): Promise<QueuedAction<T>> {
  const queue = await getOfflineQueue();

  if (options?.idempotencyKey) {
    const existing = queue.find(
      (item) => item.idempotencyKey === options.idempotencyKey,
    );
    if (existing) {
      if (
        existing.status === "pending" ||
        existing.status === "retrying" ||
        existing.status === "completed"
      ) {
        recordQueueTelemetry({
          event: "deduplicate",
          actionId: existing.id,
          type: existing.type,
          idempotencyKey: options.idempotencyKey,
          attempts: existing.attempts,
        });
        return existing as QueuedAction<T>;
      }
    }
  }

  if (queue.length >= MAX_QUEUE_ITEMS) {
    // Evict completed items first to protect AsyncStorage quota.
    const kept = queue.filter((i) => i.status !== "completed");
    queue.length = 0;
    queue.push(...kept);
    if (queue.length >= MAX_QUEUE_ITEMS) {
      throw new Error(`Offline queue is full (max ${MAX_QUEUE_ITEMS} items)`);
    }
  }

  const id = `act_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const newAction: QueuedAction<T> = {
    id,
    type,
    payload,
    timestamp: Date.now(),
    status: "pending",
    attempts: 0,
    maxAttempts: options?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    failureReason: null,
    // Stable key: defaults to the action id so every replay of the same queued
    // entry reuses the identical key and benefits from server-side deduplication.
    idempotencyKey: options?.idempotencyKey ?? id,
    dependsOn: options?.dependsOn?.filter(Boolean) ?? [],
    conflictPolicy: getConflictPolicy(type),
    outcome: null,
    outcomeMessage: null,
  };

  queue.push(newAction);
  await saveOfflineQueue(queue);

  recordQueueTelemetry({
    event: "enqueue",
    actionId: newAction.id,
    type: newAction.type,
    idempotencyKey: newAction.idempotencyKey,
    dependsOn: newAction.dependsOn,
  });

  return newAction;
}

/**
 * Dequeues (removes) a specific action by ID from the queue.
 */
export async function dequeueAction(id: string): Promise<void> {
  const queue = await getOfflineQueue();
  const nextQueue = queue.filter((item) => item.id !== id);
  await saveOfflineQueue(nextQueue);
}

/**
 * Wipes the entire offline queue.
 */
export async function clearOfflineQueue(): Promise<void> {
  try {
    await AsyncStorage.removeItem(OFFLINE_QUEUE_KEY);
  } catch (error) {
    console.error("Failed to clear offline queue", error);
  }
}

/**
 * Updates a queue item's metadata and writes to storage.
 */
export async function updateQueueItem(
  id: string,
  updates: Partial<Omit<QueuedAction, "id">>,
): Promise<QueuedAction | null> {
  const queue = await getOfflineQueue();
  let updatedItem: QueuedAction | null = null;
  const nextQueue = queue.map((item) => {
    if (item.id === id) {
      updatedItem = { ...item, ...updates };
      return updatedItem;
    }
    return item;
  });
  if (updatedItem) {
    await saveOfflineQueue(nextQueue);
  }
  return updatedItem;
}

// ── Handler Registry ─────────────────────────────────────────────────────────

export type ActionHandler<T = any> = (
  payload: T,
  idempotencyKey: string,
) => Promise<void>;
const handlers: Record<string, ActionHandler> = {};

export function registerActionHandler<T = any>(
  type: string,
  handler: ActionHandler<T>,
): void {
  handlers[type] = handler;
}

/**
 * Reset both registries. Intended for use in tests only so each test starts
 * with a clean slate and does not leak policy or handler state.
 */
export function resetRegistries(): void {
  for (const key of Object.keys(conflictPolicies)) {
    delete conflictPolicies[key];
  }
  for (const key of Object.keys(handlers)) {
    delete handlers[key];
  }
}

// ---------------------------------------------------------------------------
// Conflict classification helpers
// ---------------------------------------------------------------------------

/**
 * Inspect an error thrown by an action handler and decide whether it
 * represents a known conflict condition.
 */
function classifyError(error: unknown): {
  isExpiredTarget: boolean;
  isAlreadyApplied: boolean;
  isPermanentFailure: boolean;
} {
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  const statusCode =
    error instanceof ActionError ? error.statusCode : undefined;

  const isExpiredTarget =
    message.includes("expired") ||
    message.includes("expir") ||
    statusCode === 410; // Gone

  const isAlreadyApplied =
    message.includes("already") ||
    message.includes("duplicate") ||
    message.includes("idempotency_key_reused") ||
    statusCode === 409;

  const isPermanentFailure =
    (statusCode !== undefined && PERMANENT_FAILURE_STATUSES.has(statusCode)) ||
    message.includes("permanently") ||
    message.includes("invalid payload") ||
    message.includes("validation");

  return { isExpiredTarget, isAlreadyApplied, isPermanentFailure };
}

/**
 * Resolves/executes the target action logic based on type.
 */
export async function executeAction(action: QueuedAction): Promise<void> {
  const handler = handlers[action.type];
  if (handler) {
    await handler(action.payload, action.idempotencyKey ?? action.id);
    return;
  }

  throw new Error(`No handler registered for action type: ${action.type}`);
}

// ── Dependency Resolution ───────────────────────────────────────────────────

export function checkActionDependencies(
  action: QueuedAction,
  queue: QueuedAction[],
): { canExecute: boolean; blockedReason?: string; dependencyFailed?: boolean } {
  if (!action.dependsOn || action.dependsOn.length === 0) {
    return { canExecute: true };
  }

  for (const depRef of action.dependsOn) {
    const depAction = queue.find(
      (item) => item.id === depRef || item.idempotencyKey === depRef,
    );

    if (!depAction) {
      // If dependency is not in queue, consider it satisfied (e.g. already evicted)
      continue;
    }

    if (depAction.status === "completed") {
      continue;
    }

    if (depAction.status === "failed" || depAction.status === "dead_letter") {
      return {
        canExecute: false,
        dependencyFailed: true,
        blockedReason: `Dependency '${depRef}' failed: ${depAction.failureReason ?? "failure"}`,
      };
    }

    // Still pending or retrying
    return {
      canExecute: false,
      dependencyFailed: false,
      blockedReason: `Waiting on dependency '${depRef}' (status: ${depAction.status})`,
    };
  }

  return { canExecute: true };
}

let authPaused = false;

/** True while the queue is paused awaiting re-authentication (401). */
export function isQueueAuthPaused(): boolean {
  return authPaused;
}

/** Call after the user re-authenticates to resume replay. */
export function resumeQueueAfterReauth(): void {
  authPaused = false;
}

// ── Retry & Replay ───────────────────────────────────────────────────────────

/**
 * Retries a specific queued action, checking dependencies, idempotency, and retry limits.
 */
export async function retryQueuedAction(
  id: string,
  force = false,
): Promise<QueuedAction | null> {
  const queue = await getOfflineQueue();
  const action = queue.find((item) => item.id === id);
  if (!action) return null;

  // Check dependencies
  const depCheck = checkActionDependencies(action, queue);
  if (!depCheck.canExecute) {
    if (depCheck.dependencyFailed) {
      recordQueueTelemetry({
        event: "fail",
        actionId: id,
        type: action.type,
        error: depCheck.blockedReason,
      });
      return updateQueueItem(id, {
        status: "failed",
        failureReason: depCheck.blockedReason,
      });
    }

    recordQueueTelemetry({
      event: "blocked",
      actionId: id,
      type: action.type,
      error: depCheck.blockedReason,
      dependsOn: action.dependsOn,
    });
    return action;
  }

  // Check exponential backoff timestamp unless forced
  if (!force && action.nextRetryAt && Date.now() < action.nextRetryAt) {
    return action;
  }

  const maxAttempts = action.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  if (action.attempts >= maxAttempts) {
    recordQueueTelemetry({
      event: "dead_letter",
      actionId: id,
      type: action.type,
      attempts: action.attempts,
      error: "Max attempts exceeded",
    });
    return updateQueueItem(id, {
      status: "dead_letter",
      failureReason: `Max retry attempts (${maxAttempts}) exceeded`,
    });
  }

  await updateQueueItem(id, {
    status: "retrying",
    failureReason: null,
    outcome: null,
    outcomeMessage: null,
  });

  try {
    await executeAction(action);
    const updated = await updateQueueItem(id, {
      status: "completed",
      attempts: action.attempts + 1,
      failureReason: null,
      nextRetryAt: undefined,
      outcome: "success",
      outcomeMessage: "Action completed successfully.",
    });
    recordQueueTelemetry({
      event: "complete",
      actionId: id,
      type: action.type,
      attempts: action.attempts + 1,
    });
    return updated;
  } catch (error: any) {
    const kind = classifyQueueError(error);
    const msg = error?.message || "Unknown error occurred";
    if (kind === "auth") {
      authPaused = true;
      recordQueueTelemetry({ event: "blocked", actionId: id, type: action.type, error: "auth" });
      return updateQueueItem(id, {
        status: "pending",
        failureReason: `Session expired (401): ${msg}`,
      });
    }
    // Structured errors (ActionError / well-known messages) follow the action's
    // declared conflict policy.
    const structured =
      error instanceof ActionError ||
      /expir|already|duplicate|idempotency_key_reused|permanently|invalid payload|validation/i.test(
        String(msg),
      );
    if (structured) {
      const { isExpiredTarget, isAlreadyApplied, isPermanentFailure } =
        classifyError(error);
      const policy = action.conflictPolicy ?? getConflictPolicy(action.type);
      const done = (outcome: ActionOutcome, outcomeMessage: string) =>
        updateQueueItem(id, {
          status: "completed",
          attempts: action.attempts + 1,
          failureReason: msg,
          nextRetryAt: undefined,
          outcome,
          outcomeMessage,
        });
      const awaitUser = (outcomeMessage: string) =>
        updateQueueItem(id, {
          status: "conflict",
          attempts: action.attempts + 1,
          failureReason: msg,
          nextRetryAt: undefined,
          outcome: "awaiting-user-confirmation",
          outcomeMessage,
        });
      if (isAlreadyApplied) {
        return done(
          "dropped-already-applied",
          "This action was already applied on the server. No further action needed.",
        );
      }
      if (isExpiredTarget) {
        if (policy === "require-confirm") {
          return awaitUser(
            "The target (e.g. payment link) expired while you were offline. Do you still want to proceed?",
          );
        }
        return done(
          "dropped-expired",
          "The target expired while offline. The action has been automatically discarded.",
        );
      }
      if (isPermanentFailure) {
        if (policy === "require-confirm") {
          return awaitUser(
            "This action failed with an error that cannot be retried. Review the details and decide whether to discard it.",
          );
        }
        if (policy === "drop") {
          return done(
            "dropped-permanent-failure",
            "Action permanently rejected by server and has been discarded.",
          );
        }
      }
    }
    if (kind === "conflict") {
      recordQueueTelemetry({ event: "fail", actionId: id, type: action.type, error: "conflict" });
      return updateQueueItem(id, {
        status: "conflict",
        attempts: action.attempts + 1,
        failureReason: `Conflict (409): ${msg}`,
        nextRetryAt: undefined,
      });
    }
    if (kind === "terminal") {
      recordQueueTelemetry({ event: "dead_letter", actionId: id, type: action.type, error: msg });
      return updateQueueItem(id, {
        status: "quarantined",
        attempts: action.attempts + 1,
        failureReason: `Rejected permanently: ${msg}`,
        nextRetryAt: undefined,
      });
    }
    const nextAttempts = action.attempts + 1;
    const isDeadLetter = nextAttempts >= maxAttempts;
    const reason = error?.message || "Unknown error occurred";
    const delayMs = backoffDelayMs(action.attempts);
    const failureReason = isDeadLetter
      ? `Max retry attempts (${maxAttempts}) exceeded: ${reason}`
      : reason;

    const updated = await updateQueueItem(id, {
      status: isDeadLetter ? "dead_letter" : "failed",
      attempts: nextAttempts,
      failureReason,
      nextRetryAt: isDeadLetter ? undefined : Date.now() + delayMs,
      outcome: "failed",
      outcomeMessage: `Action failed: ${reason}`,
    });

    recordQueueTelemetry({
      event: isDeadLetter ? "dead_letter" : "fail",
      actionId: id,
      type: action.type,
      attempts: nextAttempts,
      error: failureReason,
    });
    return updated;
  }
}

// ---------------------------------------------------------------------------
// Development / QA mock handlers
// ---------------------------------------------------------------------------

/**
 * Registers all mock action handlers for development and QA builds.
 * These handlers should NEVER be registered in production builds.
 * Call this function from the offline-queue-inspector or test setup.
 */
export function registerMockHandlers(): void {
  registerActionHandler("mock-success", async () => {
    await new Promise((resolve) => setTimeout(resolve, 800));
  });

  registerActionHandler("mock-failure", async () => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    throw new Error("Simulated network timeout/offline error");
  });

  registerActionHandler("mock-expired-link", async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    throw new ActionError("Payment link has expired", 410);
  });

  registerActionHandler("mock-already-applied", async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    throw new ActionError("Transaction already applied: idempotency_key_reused", 409);
  });

  registerActionHandler("mock-permanent-failure", async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    throw new ActionError("Invalid payload: validation failed", 422);
  });

  registerActionHandler("mock-payment", async () => {
    const net = await NetInfo.fetch();
    if (!net.isConnected) {
      throw new Error("Cannot send payment: Device is offline");
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  });
}

// ---------------------------------------------------------------------------
// User-confirmation helpers
// ---------------------------------------------------------------------------

/**
 * Called when the user chooses to proceed with a conflicted action.
 * Resets status to pending so `processOfflineQueue` will replay it.
 */
export async function confirmQueuedAction(
  id: string,
): Promise<QueuedAction | null> {
  return updateQueueItem(id, {
    status: "pending",
    outcome: "user-confirmed",
    outcomeMessage: "User confirmed — will retry on next sync.",
    failureReason: null,
  });
}

/**
 * Called when the user chooses to discard a conflicted action.
 * Marks it completed so it no longer blocks replay runs.
 */
export async function discardQueuedAction(
  id: string,
): Promise<QueuedAction | null> {
  return updateQueueItem(id, {
    status: "completed",
    outcome: "user-discarded",
    outcomeMessage: "Discarded by user.",
    failureReason: null,
  });
}

/**
 * Cancels a queued action and optionally cascades cancellation to dependents.
 */
export async function cancelQueuedAction(
  id: string,
  cascade = true,
): Promise<void> {
  const queue = await getOfflineQueue();
  const target = queue.find((item) => item.id === id);
  if (!target) return;

  await updateQueueItem(id, {
    status: "failed",
    failureReason: "Cancelled by user or rollback policy",
  });

  recordQueueTelemetry({
    event: "cancel",
    actionId: id,
    type: target.type,
  });

  if (cascade) {
    for (const item of queue) {
      if (item.dependsOn?.includes(id) || (target.idempotencyKey && item.dependsOn?.includes(target.idempotencyKey))) {
        await cancelQueuedAction(item.id, true);
      }
    }
  }
}

/**
 * Processes the offline queue sequentially respecting dependency ordering.
 * Runs multiple rounds so newly unblocked dependent actions execute in the same replay cycle.
 */
export async function processOfflineQueue(): Promise<void> {
  if (authPaused) return;
  let progress = true;
  let iterations = 0;
  const maxIterations = 20;

  while (progress && iterations < maxIterations) {
    iterations++;
    progress = false;

    const queue = await getOfflineQueue();
    const executableItems = queue.filter(
      (item) => item.status === "pending" || item.status === "failed",
    );

    if (executableItems.length === 0) break;

    for (const item of executableItems) {
      if (authPaused) return;
      const currentQueue = await getOfflineQueue();
      const depCheck = checkActionDependencies(item, currentQueue);
      if (depCheck.canExecute || depCheck.dependencyFailed) {
        const result = await retryQueuedAction(item.id);
        if (result && result.status !== item.status) {
          progress = true;
        }
      }
    }
  }
}
