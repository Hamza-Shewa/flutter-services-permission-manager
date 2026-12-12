/**
 * Webview initialization
 * Shared initialization logic for both Panel and View
 */

import * as vscode from "vscode";
import type {
  AndroidPermission,
  IOSPermission,
  PermissionsPayload,
  WebviewMessage,
  ServicesConfigFile,
  AppNameLocalization,
  LanguageInfo,
} from "../core/types/index.js";
import { getCategorizedIOSPermissions } from "../features/permissions/extractor.js";
import { extractServices } from "../features/index.js";
import { extractAndroidAppNameLocalizations } from "../features/localization/android.localization.service.js";
import { extractIOSAppNameLocalizations } from "../features/localization/ios.localization.service.js";
import { getWebviewContent } from "./content.js";
import { logger } from "../core/shared/index.js";
import { readJsonFile } from "../core/utils/file.js";
import { discoverProjectPlatformDetails } from "../core/workspace.service.js";
import type { ProjectFiles } from "../core/workspace.service.js";

import {
  setCategorizedIosPermissionsCache,
  setServicesConfigCache,
  setPreviousServicesCache,
  getServicesConfigCache,
} from "./state.js";
import { debounce } from "../core/utils/debounce.js";
import { handlePreviewPermissionChanges, handleRequestPermissionAdvice } from "./handlers/permissions.js";
import { MessageBus } from "./message-bus.js";
import {
  handleRefresh,
  handleRequestAllAndroid,
  handleRequestAllIOS,
  handleRequestServices,
  handleSavePermissions,
  handleSaveServices,
  handleSaveAppName,
  handleSavePlatformDetails,
  handleSavePackageNames,
  handleSaveAndroidBuildDetails,
  handleSaveIosBuildDetails,
  handleMigrateAndroid,
  handleMigrateAndroid16kb,
  handleUpgradePackages,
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
  handleRemoveAllFlaggedPackages,
  handleAnalyzeUnusedAssets,
  handleConvertImagesToWebp,
  handleDeleteUnusedAssets,
  handleRevealAssetReference,
  handleUpdateIgnoredAssetPaths,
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
  handleScanInteractives,
  handleCopySemanticsPrompt,
  handleDumpAndroidUi,
  handlePreviewSemanticsFixes,
  handleApplySemanticsFixes,
  handleRevealSourceReference,
  handleScanTrail,
  handleLoadTrails,
  handleFindTrailPaths,
  handleCopyTrailPrompt,
  handleCopyTrailMermaid,
  handleViewTrailMermaid,
  handleDeleteTrail,
  handleCheckMcpClients,
  handleInstallMcpClient,
  handleCopyMcpConfig,
  handleBrowseIconSource,
  handleRequestCurrentIconPreview,
  handleGenerateIcons,
  handleBrowseSplashSource,
  handleRequestCurrentSplashPreview,
  handleGenerateSplash,
  type WebviewRef,
} from "./handlers/index.js";

interface LanguagesConfigFile {
  languages: LanguageInfo[];
}

/** Target type for webview initialization */
export type WebviewTarget =
  | { type: "panel"; panel: vscode.WebviewPanel }
  | { type: "view"; view: vscode.WebviewView };

/**
 * Initialize a webview (Panel or View) with Flutter config manager content
 */
export async function initializePermissionWebview(
  target: WebviewTarget,
  extensionUri: vscode.Uri,
  androidPermissions: AndroidPermission[],
  iosPermissions: IOSPermission[],
  macosPermissions: IOSPermission[],
  files: ProjectFiles,
): Promise<void> {
  // Load and cache data
  const [categorizedPermissions, servicesConfigFile, languagesConfig] = await Promise.all([
    getCategorizedIOSPermissions(),
    readJsonFile<ServicesConfigFile>("services-config.json"),
    readJsonFile<LanguagesConfigFile>("languages.json"),
  ]);

  setCategorizedIosPermissionsCache(categorizedPermissions);
  setServicesConfigCache(servicesConfigFile?.services ?? null);

  // Extract existing services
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
    servicesConfigFile?.services ?? [],
  );

  setPreviousServicesCache(existingServices);

  // Extract app name localizations
  let appNameData: AppNameLocalization | undefined;
  if (workspaceFolder) {
    const androidAppName = await extractAndroidAppNameLocalizations(workspaceFolder.uri);
    const iosAppName = await extractIOSAppNameLocalizations(workspaceFolder.uri);

    // Prefer Android values, fallback to iOS
    const defaultName = androidAppName?.defaultName || iosAppName?.defaultName || "";
    const localizations = { ...(iosAppName?.localizations || {}), ...(androidAppName?.localizations || {}) };

    if (defaultName) {
      appNameData = {
        defaultName,
        localizations
      };
    }
  }

  // Build initial payload
  const payload: PermissionsPayload = {
    type: "permissions",
    androidPermissions,
    iosPermissions,
    macosPermissions,
    hasAndroidManifest: !!files.androidManifestUri,
    hasIOSPlist: !!files.iosPlistUri,
    hasMacOSPlist: !!files.macosPlistUri,
    hasPodfile: !!files.iosPodfileUri,
    services: existingServices,
    availableServices: servicesConfigFile?.services ?? [],
    platformDetails,
    appName: appNameData ?? { defaultName: '', localizations: {} },
    languages: languagesConfig?.languages ?? [],
  };

  const webview = target.type === "panel" ? target.panel.webview : target.view.webview;

  // Set up message handler
  const ref: WebviewRef = target.type === "panel"
    ? { kind: 'panel', panel: target.panel, webview }
    : { kind: 'view', view: target.view, webview };
  setupMessageHandler(ref, payload, files, extensionUri.fsPath);

  // Set up visibility change handler
  if (target.type === "panel") {
    target.panel.onDidChangeViewState(async (e) => {
      if (e.webviewPanel.visible) {
        await handleRefresh(ref, files);
      }
    });
  } else {
    target.view.onDidChangeVisibility(async () => {
      if (target.view.visible) {
        await handleRefresh(ref, files);
      }
    });
  }

  // Set up file watcher
  if (workspaceFolder) {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(
        workspaceFolder,
        '{**/AndroidManifest.xml,**/Info.plist,**/Podfile,**/pubspec.yaml}'
      )
    );
    const debouncedRefresh = debounce(() => handleRefresh(ref, files), 1500);
    watcher.onDidChange(debouncedRefresh);
    watcher.onDidCreate(debouncedRefresh);

    if (target.type === "panel") {
      target.panel.onDidDispose(() => watcher.dispose());
    } else {
      target.view.onDidDispose(() => watcher.dispose());
    }

    const dartWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(workspaceFolder, "lib/**/*.dart"),
    );
    const invalidateInteractives = debounce(() => {
      webview.postMessage({ type: "interactivesInvalidated" });
    }, 500);
    dartWatcher.onDidChange(invalidateInteractives);
    dartWatcher.onDidCreate(invalidateInteractives);
    dartWatcher.onDidDelete(invalidateInteractives);
    if (target.type === "panel") {
      target.panel.onDidDispose(() => dartWatcher.dispose());
    } else {
      target.view.onDidDispose(() => dartWatcher.dispose());
    }
  }

  // Set webview HTML content
  webview.html = await getWebviewContent(webview, extensionUri);

  // Send initial payload
  webview.postMessage(payload);
}

/**
 * Sets up the message handler for webview communication
 */
function setupMessageHandler(
  ref: WebviewRef,
  initialPayload: PermissionsPayload,
  files: ProjectFiles,
  extensionRoot: string,
): void {
  const bus = new MessageBus(ref.webview);

  bus
    .register("ready", () => {
      console.log("[Extension Backend] Received 'ready' from webview. Sending initial payload...");
      ref.webview.postMessage(initialPayload);
    })
    .register("webviewError", (msg) => {
      // Uncaught errors in the webview page (see webview-utils.js / core/api.js); surfaced here so they
      // reach the extension log and the webview runtime test.
      logger.error(`Webview script error: ${msg.message}`, new Error([msg.source, msg.line].filter(Boolean).join(":") || msg.message));
      if (msg.stack) {
        logger.debug("Webview script error stack", { stack: msg.stack });
      }
    })
    .register("refresh", async () => {
      console.log("[Extension Backend] Received 'refresh' from webview. Reloading data...");
      await handleRefresh(ref, files);
    })
    .register("requestAllAndroidPermissions", async () => await handleRequestAllAndroid(ref))
    .register("requestAllIOSPermissions", async () => await handleRequestAllIOS(ref))
    .register("requestServices", () => handleRequestServices(ref))
    .register("savePermissions", async (msg) =>
      await handleSavePermissions(ref, msg.androidPermissions ?? [], msg.iosPermissions ?? [], msg.macosPermissions ?? [], files)
    )
    .register("requestPermissionAdvice", async (msg) =>
      await handleRequestPermissionAdvice(ref, files, msg.androidPermissions, msg.iosPermissions)
    )
    .register("previewPermissionChanges", async (msg) =>
      await handlePreviewPermissionChanges(ref, files, msg.androidPermissions, msg.iosPermissions)
    )
    .register("saveAppName", async (msg) => await handleSaveAppName(ref, msg.appName, files))
    .register("savePlatformDetails", async (msg) => await handleSavePlatformDetails(ref, msg.platformDetails, files))
    .register("saveServices", async (msg) => await handleSaveServices(ref, msg.services ?? [], files))
    .register("savePackageNames", async (msg) =>
      await handleSavePackageNames(ref, { applicationId: msg.applicationId || "", bundleIdentifier: msg.bundleIdentifier || "" }, files)
    )
    .register("saveAndroidBuildDetails", async (msg) => await handleSaveAndroidBuildDetails(ref, msg.androidDetails ?? [], files))
    .register("saveIosBuildDetails", async (msg) => await handleSaveIosBuildDetails(ref, msg.iosDetails ?? [], files))
    .register("migrateAndroid", async () => await handleMigrateAndroid(ref))
    .register("migrateAndroid16kb", async () => await handleMigrateAndroid16kb(ref))
    .register("upgradePackages", async () => await handleUpgradePackages(ref))
    .register("requestPackagesAnalysis", async () => await handleRequestPackagesAnalysis(ref))
    .register("upgradeSinglePackage", async (msg) => { if (msg.packageName) { await handleUpgradeSinglePackage(ref, msg.packageName, msg.major === true); } })
    .register("searchPackages", async (msg) => { if (msg.query !== undefined) { await handleSearchPackages(ref, msg.query); } })
    .register("requestPackageDetails", async (msg) => { if (msg.packageName) { await handleRequestPackageDetails(ref, msg.packageName); } })
    .register("addPackage", async (msg) => { if (msg.packageName) { await handleAddPackage(ref, msg.packageName); } })
    .register("checkDependencyValidator", async () => await handleCheckDependencyValidator(ref))
    .register("installDependencyValidator", async () => await handleInstallDependencyValidator(ref))
    .register("runDependencyValidator", async () => await handleRunDependencyValidator(ref))
    .register("removePackage", async (msg) => { if (msg.packageName) { await handleRemovePackage(ref, msg.packageName); } })
    .register("downgradePackage", async (msg) => { if (msg.packageName) { await handleDowngradePackage(ref, msg.packageName); } })
    .register("removeAllFlaggedPackages", async (msg) => { if (msg.packages) { await handleRemoveAllFlaggedPackages(ref, msg.packages); } })
    .register("analyzeUnusedAssets", async () => await handleAnalyzeUnusedAssets(ref))
    .register("convertImagesToWebp", async (msg) => await handleConvertImagesToWebp(ref, { apply: msg.apply === true, quality: typeof msg.quality === "number" ? msg.quality : undefined, lossless: msg.lossless === true }))
    .register("deleteUnusedAsset", async (msg) => { if (msg.assetPath) { await handleDeleteUnusedAssets(ref, [msg.assetPath]); } })
    .register("deleteAllUnusedAssets", async (msg) => { if (msg.assetPaths) { await handleDeleteUnusedAssets(ref, msg.assetPaths); } })
    .register("revealAssetReference", async (msg) => { if (msg.file) { await handleRevealAssetReference(ref, { file: msg.file, line: msg.line, column: msg.column }); } })
    .register("updateIgnoredAssetPaths", async (msg) => { if (msg.value) { await handleUpdateIgnoredAssetPaths(ref, { action: msg.action, mode: msg.mode === "dynamic" ? "dynamic" : "full", kind: msg.kind, value: msg.value }); } })
    .register("requestTranslations", async (msg) => await handleRequestTranslations(ref, msg?.dir))
    .register("addTranslationLocale", async (msg) => { if (msg.locale) { await handleAddTranslationLocale(ref, msg.locale, msg.referenceLocale, msg.dir); } })
    .register("removeTranslationLocale", async (msg) => { if (msg.locale) { await handleRemoveTranslationLocale(ref, msg.locale, msg.dir); } })
    .register("autoAddMissingKeys", async (msg) => await handleAutoAddMissingKeys(ref, msg.referenceLocale, msg.dir))
    .register("translateAll", async (msg) => await handleTranslateAll(ref, msg.referenceLocale, msg.dir))
    .register("translateMissing", async (msg) => await handleTranslateMissing(ref, msg.referenceLocale, msg.dir))
    .register("translateLocale", async (msg) => { if (msg.locale) { await handleTranslateLocale(ref, msg.locale, msg.referenceLocale, msg.dir); } })
    .register("translateLocaleMissing", async (msg) => { if (msg.locale) { await handleTranslateLocaleMissing(ref, msg.locale, msg.referenceLocale, msg.dir); } })
    .register("saveTranslations", async (msg) => { if (msg.translations) { await handleSaveTranslations(ref, msg.translations, msg.dir); } })
    .register("browseTranslationsDir", async () => await handleBrowseTranslationsDir(ref))
    .register("scanInteractives", async () => await handleScanInteractives(ref))
    .register("copySemanticsPrompt", async () => await handleCopySemanticsPrompt(ref))
    .register("dumpAndroidUi", async (msg) => await handleDumpAndroidUi(ref, msg.mode === "clipboard" ? "clipboard" : "export"))
    .register("scanTrail", async () => await handleScanTrail(ref))
    .register("loadTrails", async () => await handleLoadTrails(ref))
    .register("findTrailPaths", async (msg) => { if (msg.to) { await handleFindTrailPaths(ref, msg.from, msg.to); } })
    .register("copyTrailPrompt", async (msg) => await handleCopyTrailPrompt(ref, msg.goal))
    .register("copyTrailMermaid", async (msg) => await handleCopyTrailMermaid(ref, msg.routes))
    .register("viewTrailMermaid", async (msg) => await handleViewTrailMermaid(ref, vscode.Uri.file(extensionRoot), msg.routes, msg.title))
    .register("deleteTrail", async (msg) => { if (msg.id) { await handleDeleteTrail(ref, msg.id); } })
    .register("checkMcpClients", async () => await handleCheckMcpClients(ref, extensionRoot))
    .register("installMcpClient", async (msg) => await handleInstallMcpClient(ref, extensionRoot, msg.client))
    .register("copyMcpConfig", async () => await handleCopyMcpConfig(ref, extensionRoot))
    .register("previewSemanticsFixes", async (msg) => await handlePreviewSemanticsFixes(ref, msg.requests ?? []))
    .register("applySemanticsFixes", async (msg) => { if (msg.previewId) { await handleApplySemanticsFixes(ref, msg.previewId); } })
    .register("revealSourceReference", async (msg) => { if (msg.path) { await handleRevealSourceReference(ref, msg); } })
    .register("browseIconSource", async () => await handleBrowseIconSource(ref))
    .register("requestCurrentIconPreview", async () => await handleRequestCurrentIconPreview(ref, files))
    .register("generateIcons", async (msg) => { if (msg.sourcePath) { await handleGenerateIcons(ref, { sourcePath: msg.sourcePath, platforms: msg.platforms, scalePercent: msg.scalePercent, backgroundColor: msg.backgroundColor, trimMargins: msg.trimMargins, offsetX: msg.offsetX, offsetY: msg.offsetY, androidFamilies: msg.androidFamilies }, files); } })
    .register("browseSplashSource", async () => await handleBrowseSplashSource(ref))
    .register("requestCurrentSplashPreview", async () => await handleRequestCurrentSplashPreview(ref, files))
    .register("generateSplash", async (msg) => { if (msg.sourcePath) { await handleGenerateSplash(ref, { sourcePath: msg.sourcePath, platforms: msg.platforms, scalePercent: msg.scalePercent, backgroundColor: msg.backgroundColor, trimMargins: msg.trimMargins, offsetX: msg.offsetX, offsetY: msg.offsetY, logoSize: msg.logoSize }, files); } })
    .register("webview_error", (msg) => { console.error("[WEBVIEW ERROR]:", JSON.stringify(msg, null, 2)); })
    .register("webview_log", (msg) => { console.log("[WEBVIEW LOG]:", msg.message); });
}
