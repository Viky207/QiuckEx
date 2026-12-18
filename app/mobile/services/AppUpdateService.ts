import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { compareSemver, fetchReleaseManifest } from './release-manifest';

export interface AppVersion {
  version: string;
  releaseDate: string;
  releaseNotes: string[];
  minRequiredVersion: string;
  downloadUrl: string;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  isUpdateAvailable: boolean;
  isForceUpdate: boolean;
  releaseNotes: string[];
  downloadUrl: string;
}

export interface UpdateHistory {
  version: string;
  installedDate: string;
  releaseNotes: string[];
}

const UPDATE_HISTORY_KEY = 'quickex.update_history';
const LAST_UPDATE_CHECK_KEY = 'quickex.last_update_check';
const SKIPPED_VERSION_KEY = 'quickex.skipped_version';

export class AppUpdateService {
  static getCurrentVersion(): string {
    return Constants.expoConfig?.version || '1.0.0';
  }

  static compareVersions(v1: string, v2: string): number {
    return compareSemver(v1, v2) ?? 0;
  }

  static async checkForUpdates(): Promise<UpdateCheckResult> {
    const currentVersion = this.getCurrentVersion();
    const manifest = await fetchReleaseManifest(currentVersion);

    // Fail open when no manifest is available.
    if (!manifest) {
      return {
        currentVersion,
        latestVersion: currentVersion,
        isUpdateAvailable: false,
        isForceUpdate: false,
        releaseNotes: [],
        downloadUrl: '',
      };
    }

    const isUpdateAvailable = compareSemver(manifest.latestVersion, currentVersion) === 1;
    const isForceUpdate = compareSemver(currentVersion, manifest.minRequiredVersion) === -1;

    await AsyncStorage.setItem(
      LAST_UPDATE_CHECK_KEY,
      JSON.stringify({ timestamp: Date.now(), version: manifest.latestVersion }),
    );

    return {
      currentVersion,
      latestVersion: manifest.latestVersion,
      isUpdateAvailable: isUpdateAvailable || isForceUpdate,
      isForceUpdate,
      releaseNotes: manifest.releaseNotes,
      downloadUrl: manifest.storeUrl,
    };
  }

  static async getUpdateHistory(): Promise<UpdateHistory[]> {
    try {
      const stored = await AsyncStorage.getItem(UPDATE_HISTORY_KEY);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  }

  static async addToUpdateHistory(version: string, releaseNotes: string[]) {
    try {
      const history = await this.getUpdateHistory();
      history.push({
        version,
        installedDate: new Date().toISOString(),
        releaseNotes,
      });

      if (history.length > 20) {
        history.shift();
      }

      await AsyncStorage.setItem(UPDATE_HISTORY_KEY, JSON.stringify(history));
    } catch (e) {
      console.error('Failed to add to update history:', e);
    }
  }

  static async skipVersion(version: string) {
    try {
      await AsyncStorage.setItem(SKIPPED_VERSION_KEY, version);
    } catch (e) {
      console.error('Failed to skip version:', e);
    }
  }

  static async getSkippedVersion(): Promise<string | null> {
    try {
      return await AsyncStorage.getItem(SKIPPED_VERSION_KEY);
    } catch {
      return null;
    }
  }

  static async shouldShowUpdatePrompt(): Promise<boolean> {
    try {
      const result = await this.checkForUpdates();
      if (!result.isUpdateAvailable) return false;

      const skipped = await this.getSkippedVersion();
      return skipped !== result.latestVersion;
    } catch {
      return false;
    }
  }
}
