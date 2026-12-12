/**
 * Webview message handlers
 * Handles incoming messages from the webview
 */

import * as vscode from "vscode";
import type {
  AndroidPermissionEntry,
  IOSPermissionEntry,
  ServiceEntry,
  PermissionsPayload,
  AppNameLocalization,
  PlatformDetails,
  PlatformDetailItem,
  LanguageInfo,
} from "../../core/types/index.js";
import { readJsonFile } from "../../core/utils/file.js";
import {
  getUsedAndroidPermissions,
  getUsedIOSPermissions,
  getAndroidPermissions,
  getIOSPermissions,
} from "../../features/permissions/extractor.js";
import {
  savePermissions,
  savePermissionsOnly,
  saveServicesOnly,
  saveAppNameOnly,
  savePlatformDetails,
  extractServices,
} from "../../features/index.js";
import { validateServiceEntry } from "../../features/services/validator.service.js";
import { toErrorMessage } from "../../core/shared/errors.js";
import { extractAndroidAppNameLocalizations } from "../../features/localization/android.localization.service.js";
import { extractIOSAppNameLocalizations } from "../../features/localization/ios.localization.service.js";
import type { ProjectFiles } from "../../core/workspace.service.js";
import { discoverProjectPlatformDetails } from "../../core/workspace.service.js";
import {
  getCategorizedIosPermissionsCache,
  getServicesConfigCache,
  getPreviousServicesCache,
  setPreviousServicesCache,
} from "../state.js";

/** Webview reference that works for both Panel and View */
export type WebviewRef =
  | { kind: 'panel'; panel: vscode.WebviewPanel; webview: vscode.Webview }
  | { kind: 'view'; view: vscode.WebviewView; webview: vscode.Webview };

/**
 * Handle refresh request - reload permissions and services from files
 */
export async function handleRefresh(
  ref: WebviewRef,
  files: ProjectFiles,
): Promise<void> {
  const [androidDoc, iosDoc, macosDoc] = await Promise.all([
    files.androidManifestUri
      ? vscode.workspace.openTextDocument(files.androidManifestUri)
      : Promise.resolve(null),
    files.iosPlistUri
      ? vscode.workspace.openTextDocument(files.iosPlistUri)
      : Promise.resolve(null),
    files.macosPlistUri
      ? vscode.workspace.openTextDocument(files.macosPlistUri)
      : Promise.resolve(null),
  ]);

  const [usedAndroidPermissions, usedIOSPermissions, usedMacOSPermissions] =
    await Promise.all([
      getUsedAndroidPermissions(androidDoc?.getText() ?? ""),
      getUsedIOSPermissions(iosDoc?.getText() ?? ""),
      getUsedIOSPermissions(macosDoc?.getText() ?? ""),
    ]);

  const servicesConfig = getServicesConfigCache();
  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  const platformDetails = await discoverProjectPlatformDetails(files);
  const existingServices = await extractServices(
    workspaceFolder?.uri,
    files.androidManifestUri,
    files.androidMainActivityUri,
    files.iosPlistUri,
    files.iosAppDelegateUri,
    files.iosEntitlementsUri,
    files.iosPbxprojUri,
    servicesConfig ?? [],
  );

  setPreviousServicesCache(existingServices);

  // Extract app name localizations
  let appNameData: AppNameLocalization | undefined;
  if (workspaceFolder) {
    const androidAppName = await extractAndroidAppNameLocalizations(workspaceFolder.uri);
    const iosAppName = await extractIOSAppNameLocalizations(workspaceFolder.uri);

    const defaultName = androidAppName?.defaultName || iosAppName?.defaultName || "";
    const localizations = { ...(iosAppName?.localizations || {}), ...(androidAppName?.localizations || {}) };

    if (defaultName) {
      appNameData = { defaultName, localizations };
    }
  }

  // Load languages
  const languagesConfig = await readJsonFile<{ languages: LanguageInfo[] }>("languages.json");

  const payload: PermissionsPayload = {
    type: "permissions",
    androidPermissions: usedAndroidPermissions,
    iosPermissions: usedIOSPermissions,
    macosPermissions: usedMacOSPermissions,
    hasAndroidManifest: !!files.androidManifestUri,
    hasIOSPlist: !!files.iosPlistUri,
    hasMacOSPlist: !!files.macosPlistUri,
    hasPodfile: !!files.iosPodfileUri,
    services: existingServices,
    availableServices: servicesConfig ?? [],
    platformDetails,
    appName: appNameData ?? { defaultName: '', localizations: {} },
    languages: languagesConfig?.languages ?? [],
  };

  ref.webview.postMessage(payload);
}

/**
 * Handle request for all Android permissions
 */
export async function handleRequestAllAndroid(ref: WebviewRef): Promise<void> {
  const permissions = await getAndroidPermissions();
  ref.webview.postMessage({
    type: "allAndroidPermissions",
    permissions,
  });
}

/**
 * Handle request for all iOS permissions
 */
export async function handleRequestAllIOS(ref: WebviewRef): Promise<void> {
  const permissions = await getIOSPermissions();
  ref.webview.postMessage({
    type: "allIOSPermissions",
    permissions,
  });
}

/**
 * Handle request for services configuration
 */
export function handleRequestServices(ref: WebviewRef): void {
  ref.webview.postMessage({
    type: "servicesConfig",
    services: getServicesConfigCache() ?? [],
  });
}

/**
 * Handle save permissions request (legacy - saves everything)
 */
export async function handleSave(
  ref: WebviewRef,
  androidPermissions: Array<AndroidPermissionEntry | string>,
  iosPermissions: IOSPermissionEntry[],
  macosPermissions: IOSPermissionEntry[],
  appName: AppNameLocalization | undefined,
  services: ServiceEntry[],
  files: ProjectFiles,
): Promise<void> {
  const configCache = getServicesConfigCache() ?? [];
  for (const entry of services) {
    const config = configCache.find(c => c.id === entry.id);
    if (config) {
      const errors = validateServiceEntry(entry, config);
      if (errors.length > 0) {
        ref.webview.postMessage({ type: "saveResult", success: false, message: errors[0].message });
        return;
      }
    }
  }

  const result = await savePermissions({
    android: {
      manifestUri: files.androidManifestUri,
      permissions: androidPermissions,
      services: services
    },
    ios: {
      plistUri: files.iosPlistUri,
      podfileUri: files.iosPodfileUri,
      appDelegateUri: files.iosAppDelegateUri,
      entitlementsUri: files.iosEntitlementsUri,
      permissions: iosPermissions,
      services: services
    },
    macos: {
      plistUri: files.macosPlistUri,
      permissions: macosPermissions
    },
    appName,
    servicesConfig: getServicesConfigCache() ?? [],
    previousServices: getPreviousServicesCache(),
    categorizedIosPermissions: getCategorizedIosPermissionsCache() ?? undefined
  });

  if (result.success) {
    setPreviousServicesCache(services);
  }

  ref.webview.postMessage({ type: "saveResult", ...result });
}

/**
 * Handle save permissions only (without services or app name)
 */
export async function handleSavePermissions(
  ref: WebviewRef,
  androidPermissions: Array<AndroidPermissionEntry | string>,
  iosPermissions: IOSPermissionEntry[],
  macosPermissions: IOSPermissionEntry[],
  files: ProjectFiles,
): Promise<void> {
  const result = await savePermissionsOnly(
    androidPermissions,
    iosPermissions,
    files.androidManifestUri,
    files.iosPlistUri,
    files.iosPodfileUri,
    getCategorizedIosPermissionsCache() ?? undefined,
    macosPermissions,
    files.macosPlistUri,
    getPreviousServicesCache() ?? [],
  );

  ref.webview.postMessage({ type: "saveResult", ...result });
}

/**
 * Handle save services only (without permissions or app name)
 */
export async function handleSaveServices(
  ref: WebviewRef,
  services: ServiceEntry[],
  files: ProjectFiles,
): Promise<void> {
  const configCache = getServicesConfigCache() ?? [];
  for (const entry of services) {
    const config = configCache.find(c => c.id === entry.id);
    if (config) {
      const errors = validateServiceEntry(entry, config);
      if (errors.length > 0) {
        ref.webview.postMessage({ type: "saveResult", success: false, message: errors[0].message });
        return;
      }
    }
  }

  const result = await saveServicesOnly(
    services,
    getServicesConfigCache() ?? [],
    getPreviousServicesCache(),
    files.androidManifestUri,
    files.iosPlistUri,
    files.iosAppDelegateUri,
    files.iosEntitlementsUri,
    files.iosPodfileUri,
  );

  if (result.success) {
    setPreviousServicesCache(services);
  }

  ref.webview.postMessage({ type: "saveResult", ...result });
}

/**
 * Handle save app name only (without permissions or services)
 */
export async function handleSaveAppName(
  ref: WebviewRef,
  appName: AppNameLocalization,
  files: ProjectFiles,
): Promise<void> {
  const result = await saveAppNameOnly(
    appName,
    files.androidManifestUri,
    files.iosPlistUri,
  );

  ref.webview.postMessage({ type: "saveResult", ...result });
}

/**
 * Handle save platform build details request
 */
export async function handleSavePlatformDetails(
  ref: WebviewRef,
  platformDetails: PlatformDetails,
  files: ProjectFiles,
): Promise<void> {
  const result = await savePlatformDetails(platformDetails, files);

  ref.webview.postMessage({ type: "saveResult", ...result });
}

/**
 * Handle save Android build details request
 */
export async function handleSaveAndroidBuildDetails(
  ref: WebviewRef,
  androidDetails: PlatformDetailItem[],
  files: ProjectFiles,
): Promise<void> {
  const details: PlatformDetails = {
    android: androidDetails,
    ios: [],
  };
  const result = await savePlatformDetails(details, files);
  ref.webview.postMessage({ type: "saveResult", ...result });
}

/**
 * Handle save iOS build details request
 */
export async function handleSaveIosBuildDetails(
  ref: WebviewRef,
  iosDetails: PlatformDetailItem[],
  files: ProjectFiles,
): Promise<void> {
  const details: PlatformDetails = {
    android: [],
    ios: iosDetails,
  };
  const result = await savePlatformDetails(details, files);
  ref.webview.postMessage({ type: "saveResult", ...result });
}

/**
 * Handle save package names request
 */
export async function handleSavePackageNames(
  ref: WebviewRef,
  payload: { applicationId: string; bundleIdentifier: string },
  files: ProjectFiles,
): Promise<void> {
  try {
    const details: PlatformDetails = {
      android: [
        {
          key: "applicationId",
          label: "Application ID",
          value: payload.applicationId,
          editable: true,
          source: "build.gradle",
        },
      ],
      ios: [
        {
          key: "bundleIdentifier",
          label: "Bundle Identifier",
          value: payload.bundleIdentifier,
          editable: true,
          source: "project.pbxproj",
        },
      ],
    };

    const result = await savePlatformDetails(details, files);
    ref.webview.postMessage({ type: "saveResult", ...result });
  } catch (error) {
    ref.webview.postMessage({
      type: "saveResult",
      success: false,
      message: `Failed to save package names: ${toErrorMessage(error)}`,
    });
  }
}

export { handleMigrateAndroid, handleMigrateAndroid16kb, handleUpgradePackages } from './migrate.js';
export {
  handleRequestPackagesAnalysis,
  handleUpgradeSinglePackage,
  handleSearchPackages,
  handleRequestPackageDetails,
  handleAddPackage,
  handleCheckDependencyValidator,
  handleInstallDependencyValidator,
  handleRunDependencyValidator,
  handleRemovePackage,
  handleDowngradePackage,
  handleRemoveAllFlaggedPackages
} from './packages.js';
export {
  handleAnalyzeUnusedAssets,
  handleConvertImagesToWebp,
  handleDeleteUnusedAssets,
  handleRevealAssetReference,
  handleUpdateIgnoredAssetPaths,
} from './assets.js';
export {
  handleRequestTranslations,
  handleAddTranslationLocale,
  handleRemoveTranslationLocale,
  handleAutoAddMissingKeys,
  handleTranslateAll,
  handleTranslateMissing,
  handleTranslateLocale,
  handleTranslateLocaleMissing,
  handleSaveTranslations,
  handleBrowseTranslationsDir,
} from './translations.js';
export {
  handleScanInteractives,
  handleCopySemanticsPrompt,
  handleDumpAndroidUi,
  handlePreviewSemanticsFixes,
  handleApplySemanticsFixes,
  handleRevealSourceReference,
} from './semantics.js';
export {
  handleScanTrail,
  handleLoadTrails,
  handleFindTrailPaths,
  handleCopyTrailPrompt,
  handleCopyTrailMermaid,
  handleViewTrailMermaid,
  handleDeleteTrail,
} from './trail.js';
export {
  handleCheckMcpClients,
  handleInstallMcpClient,
  handleCopyMcpConfig,
} from './mcp.js';
export {
  handleBrowseIconSource,
  handleRequestCurrentIconPreview,
  handleGenerateIcons,
} from './icons.js';
export {
  handleBrowseSplashSource,
  handleRequestCurrentSplashPreview,
  handleGenerateSplash,
} from './splash.js';
