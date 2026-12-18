import AsyncStorage from '@react-native-async-storage/async-storage';
import { CrashReportingService } from '../services/CrashReportingService';
import { redactCrashText } from '../utils/crash-redaction';

const SECRET = 'S' + 'A'.repeat(55);
const PUB = 'G' + 'B'.repeat(55);

describe('CrashReportingService consent + redaction', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    CrashReportingService.clearBreadcrumbs();
  });

  it('is silent when consent is unset (no storage, no network)', async () => {
    const f = jest.fn();
    CrashReportingService.configureUpload('https://x/crash-reporting', f as any);
    expect(await CrashReportingService.recordCrash('boom')).toBeNull();
    expect(await CrashReportingService.getCrashReports()).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });

  it('purges stored reports when consent is revoked', async () => {
    await CrashReportingService.setConsent({ analyticsConsent: false, crashReportingConsent: true });
    await CrashReportingService.recordCrash('boom');
    expect((await CrashReportingService.getCrashReports()).length).toBe(1);
    await CrashReportingService.setConsent({ analyticsConsent: false, crashReportingConsent: false });
    expect(await CrashReportingService.getCrashReports()).toEqual([]);
  });

  it('redacts secrets before storage and upload', async () => {
    const f = jest.fn().mockResolvedValue({ ok: true });
    CrashReportingService.configureUpload('https://x/crash-reporting', f as any);
    await CrashReportingService.setConsent({ analyticsConsent: false, crashReportingConsent: true });
    CrashReportingService.recordNavigation('pay', { token: 'abc12345', k: SECRET });
    await CrashReportingService.recordCrash(new Error(`fail ${SECRET} Bearer abcdef123456 ${PUB}`));
    const stored = JSON.stringify(await CrashReportingService.getCrashReports());
    expect(stored).not.toContain(SECRET);
    expect(stored).not.toContain('abcdef123456');
    expect(stored).not.toContain(PUB);
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][1].body).not.toContain(SECRET);
  });

  it('bounds the ring buffer to 25 reports', async () => {
    await CrashReportingService.setConsent({ analyticsConsent: false, crashReportingConsent: true });
    for (let i = 0; i < 30; i++) await CrashReportingService.recordCrash(`e${i}`);
    expect((await CrashReportingService.getCrashReports()).length).toBe(25);
  });

  it('redacts JWTs', () => {
    expect(redactCrashText('eyJhbGciOi.eyJzdWIiOjF9.sig')).toBe('[REDACTED_JWT]');
  });
});
