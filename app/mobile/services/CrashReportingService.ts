import AsyncStorage from '@react-native-async-storage/async-storage';
import { redactCrashText, redactCrashValue } from '../utils/crash-redaction';

export interface CrashReport {
  id: string;
  timestamp: string;
  error: string;
  stack: string;
  breadcrumbs: BreadcrumbEntry[];
  userContext?: {
    userId: string;
    username: string;
    wallet: string;
  };
  deviceInfo?: {
    platform: string;
    osVersion: string;
    appVersion: string;
  };
}

export interface BreadcrumbEntry {
  timestamp: string;
  action: string;
  category: 'navigation' | 'user-action' | 'api-call' | 'error' | 'other';
  data?: Record<string, any>;
}

interface ConsentState {
  analyticsConsent: boolean;
  crashReportingConsent: boolean;
  consentGivenAt?: string;
}

const CRASH_REPORTS_KEY = 'quickex.crash_reports';
const BREADCRUMBS_KEY = 'quickex.breadcrumbs';
const CONSENT_KEY = 'quickex.crash_consent';
const MAX_BREADCRUMBS = 50;
const MAX_STORED_CRASHES = 25;
export const MAX_CRASH_REPORT_BYTES = 32 * 1024;
const UPLOAD_QUEUE_KEY = 'quickex.crash_upload_queue';

let uploadEndpoint: string | null = null;
let uploadFetch: typeof fetch | undefined;

function capReportSize(report: CrashReport): CrashReport {
  let r = report;
  while (JSON.stringify(r).length > MAX_CRASH_REPORT_BYTES && r.breadcrumbs.length > 0) {
    r = { ...r, breadcrumbs: r.breadcrumbs.slice(Math.ceil(r.breadcrumbs.length / 4)) };
  }
  if (JSON.stringify(r).length > MAX_CRASH_REPORT_BYTES) {
    r = { ...r, stack: r.stack.slice(0, 8 * 1024), error: r.error.slice(0, 2 * 1024) };
  }
  return r;
}

let breadcrumbs: BreadcrumbEntry[] = [];

export class CrashReportingService {
  static async initialize() {
    try {
      const stored = await AsyncStorage.getItem(BREADCRUMBS_KEY);
      if (stored) {
        breadcrumbs = JSON.parse(stored);
      }
    } catch (e) {
      breadcrumbs = [];
    }
  }

  static recordBreadcrumb(action: string, category: BreadcrumbEntry['category'], data?: Record<string, any>) {
    const breadcrumb: BreadcrumbEntry = {
      timestamp: new Date().toISOString(),
      action: redactCrashText(action),
      category,
      data: data ? redactCrashValue(data) : data,
    };

    breadcrumbs.push(breadcrumb);
    if (breadcrumbs.length > MAX_BREADCRUMBS) {
      breadcrumbs = breadcrumbs.slice(-MAX_BREADCRUMBS);
    }

    AsyncStorage.setItem(BREADCRUMBS_KEY, JSON.stringify(breadcrumbs)).catch(() => {});
  }

  static recordNavigation(screenName: string, params?: Record<string, any>) {
    this.recordBreadcrumb(`Navigate to ${screenName}`, 'navigation', params);
  }

  static recordUserAction(action: string, data?: Record<string, any>) {
    this.recordBreadcrumb(action, 'user-action', data);
  }

  static recordApiCall(endpoint: string, method: string, status?: number) {
    this.recordBreadcrumb(`${method} ${endpoint}`, 'api-call', { status });
  }

  static recordError(error: string, stack?: string) {
    this.recordBreadcrumb(error, 'error', { stack });
  }

  static async recordCrash(
    error: Error | string,
    userContext?: CrashReport['userContext'],
    deviceInfo?: CrashReport['deviceInfo'],
  ) {
    const errorMessage = error instanceof Error ? error.message : error;
    const errorStack = error instanceof Error ? error.stack : '';

    const consent = await this.getConsent();
    if (!consent.crashReportingConsent) {
      // Opted out or unset: nothing is persisted and nothing leaves the device.
      return null;
    }

    const rawReport: CrashReport = {
      id: `crash_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      timestamp: new Date().toISOString(),
      error: errorMessage,
      stack: errorStack || '',
      breadcrumbs: [...breadcrumbs],
      userContext,
      deviceInfo,
    };
    const report = capReportSize(redactCrashValue(rawReport));

    try {
      const existing = await AsyncStorage.getItem(CRASH_REPORTS_KEY);
      const reports: CrashReport[] = existing ? JSON.parse(existing) : [];
      reports.push(report);

      if (reports.length > MAX_STORED_CRASHES) {
        reports.shift();
      }

      while (reports.length > MAX_STORED_CRASHES) reports.shift();

      await AsyncStorage.setItem(CRASH_REPORTS_KEY, JSON.stringify(reports));
    } catch (e) {
      console.error('Failed to store crash report:', e);
    }

    await this.uploadReport(report);
    return report;
  }

  static async getCrashReports(): Promise<CrashReport[]> {
    try {
      const stored = await AsyncStorage.getItem(CRASH_REPORTS_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  }

  static async clearCrashReports() {
    try {
      await AsyncStorage.removeItem(CRASH_REPORTS_KEY);
    } catch (e) {
      console.error('Failed to clear crash reports:', e);
    }
  }

  static async getConsent(): Promise<ConsentState> {
    try {
      const stored = await AsyncStorage.getItem(CONSENT_KEY);
      return stored ? JSON.parse(stored) : { analyticsConsent: false, crashReportingConsent: false };
    } catch {
      return { analyticsConsent: false, crashReportingConsent: false };
    }
  }

  static async setConsent(consent: ConsentState) {
    if (!consent.crashReportingConsent) {
      // Revocation immediately purges pending local crash data and upload queue.
      await this.clearCrashReports();
      this.clearBreadcrumbs();
      try {
        await AsyncStorage.removeItem(UPLOAD_QUEUE_KEY);
      } catch {}
    }
    try {
      await AsyncStorage.setItem(CONSENT_KEY, JSON.stringify({
        ...consent,
        consentGivenAt: new Date().toISOString(),
      }));
    } catch (e) {
      console.error('Failed to save consent:', e);
    }
  }

  /** Configure the backend crash endpoint (e.g. `${apiUrl}/crash-reporting`). */
  static configureUpload(endpoint: string | null, fetchImpl?: typeof fetch) {
    uploadEndpoint = endpoint;
    uploadFetch = fetchImpl;
  }

  /**
   * Upload a redacted report. Re-checks persisted consent immediately before
   * any network call; with no consent or no endpoint, zero requests are made.
   */
  static async uploadReport(report: CrashReport): Promise<boolean> {
    if (!uploadEndpoint) return false;
    const consent = await this.getConsent();
    if (!consent.crashReportingConsent) return false;
    try {
      const res = await (uploadFetch ?? fetch)(uploadEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  static getBreadcrumbs(): BreadcrumbEntry[] {
    return [...breadcrumbs];
  }

  static clearBreadcrumbs() {
    breadcrumbs = [];
    AsyncStorage.removeItem(BREADCRUMBS_KEY).catch(() => {});
  }

  static async exportCrashReport(reportId: string): Promise<string | null> {
    try {
      const reports = await this.getCrashReports();
      const report = reports.find((r) => r.id === reportId);
      if (!report) return null;

      return JSON.stringify(report, null, 2);
    } catch {
      return null;
    }
  }

  static async exportAllCrashReports(): Promise<string | null> {
    try {
      const reports = await this.getCrashReports();
      return JSON.stringify(reports, null, 2);
    } catch {
      return null;
    }
  }
}
