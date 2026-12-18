import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { compareSemver, fetchReleaseManifest } from './release-manifest';

export type VersionCheckResult = {
  status: 'ok' | 'force_upgrade' | 'optional_upgrade';
  latestVersion: string;
  releaseNotes: string[];
  storeUrl: string;
};

export class VersionCheckService {
  static async checkVersion(): Promise<VersionCheckResult> {
    const currentVersion = Constants.expoConfig?.version || '1.0.0';
    const manifest = await fetchReleaseManifest(currentVersion);

    // Fail open: no manifest (offline, bad payload, no cache) never blocks the app.
    if (!manifest) {
      return { status: 'ok', latestVersion: currentVersion, releaseNotes: [], storeUrl: '' };
    }

    const isForceUpgrade = compareSemver(currentVersion, manifest.minRequiredVersion) === -1;
    const isOptionalUpgrade =
      !isForceUpgrade && compareSemver(currentVersion, manifest.latestVersion) === -1;

    return {
      status: isForceUpgrade ? 'force_upgrade' : isOptionalUpgrade ? 'optional_upgrade' : 'ok',
      latestVersion: manifest.latestVersion,
      releaseNotes: manifest.releaseNotes,
      storeUrl: manifest.storeUrl,
    };
  }
}
