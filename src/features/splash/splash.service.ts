/**
 * Splash screen generation.
 *
 * Given a single source image (PNG, JPEG, or SVG), renders and writes the
 * native splash screen files Android and/or iOS expect, without altering
 * anything else about the project structure:
 *  - Android: writes a transparent-background foreground image to
 *    `res/drawable-*dpi/launch_image.png` at every standard density, and
 *    rewrites every `launch_background.xml` in a `res/drawable*` folder (Flutter's
 *    `drawable` and `drawable-v21`, and any `-v26` or other copy an app
 *    added) to show it centered over a solid background color, in place of
 *    the image the file showed before - `res/values{,-night}/styles.xml`
 *    already reference `launch_background` unmodified, so nothing else needs
 *    to change. The background may be a color item or a solid shape; a
 *    layout it cannot read is left alone with a clear error instead of
 *    guessing at unfamiliar structure.
 *  - iOS: writes the same foreground image (at 1x/2x/3x) into the image set
 *    the launch storyboard's image view shows (`LaunchImage` in Flutter's
 *    template, or the one it was changed to in Xcode), under the file names
 *    its `Contents.json` already lists, and rewrites the background color
 *    and image size hint in `Base.lproj/LaunchScreen.storyboard` (the image
 *    view centers its image via `contentMode="center"`, so the image is
 *    shown at its own point size, not stretched).
 *
 * Uses the same `ImageComposeOptions` (`scalePercent` + `backgroundColor`)
 * scale/background model as the App Icons feature - see
 * `core/shared/image-compose.ts` - so both share one preview and generation
 * pipeline. Unlike icons, the background here is never baked into the
 * generated image itself: it's written as a native color (Android drawable
 * color, iOS storyboard color) so a non-square screen shows a seamless solid
 * backdrop instead of a visible square tile.
 */

import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { toErrorMessage } from "../../core/shared/index.js";
import {
  clampScalePercent,
  composeWorkingImage,
  DEFAULT_WORKING_CANVAS_SIZE,
  detectImageSourceKind,
  loadForeground,
  readPngSize,
  renderSquarePng,
  type ImageComposeOptions,
  type RasterImage,
} from "../../core/shared/image-compose.js";
import type {
  CurrentSplashPreviews,
  GeneratedSplashFile,
  SplashGenerationResult,
  SplashPlatformTarget,
  SplashPreview,
} from "./types.js";

export const detectSplashSourceKind = detectImageSourceKind;
export const clampSplashScalePercent = clampScalePercent;

/** Logo box edge in dp (Android) / pt (iOS) - one value so both platforms show the logo at the same physical size. */
export const DEFAULT_SPLASH_LOGO_SIZE = 200;
const MIN_SPLASH_LOGO_SIZE = 48;
const MAX_SPLASH_LOGO_SIZE = 480;

export function clampSplashLogoSize(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) { return DEFAULT_SPLASH_LOGO_SIZE; }
  return Math.min(MAX_SPLASH_LOGO_SIZE, Math.max(MIN_SPLASH_LOGO_SIZE, Math.round(value)));
}

/** Density -> scale factor relative to mdpi */
const ANDROID_DENSITY_SCALES: Readonly<Record<string, number>> = {
  mdpi: 1,
  hdpi: 1.5,
  xhdpi: 2,
  xxhdpi: 3,
  xxxhdpi: 4,
};

const STANDARD_DENSITIES = Object.keys(ANDROID_DENSITY_SCALES);

function androidAppDirFromManifest(manifestUri: vscode.Uri): string {
  // .../android/app/src/main/AndroidManifest.xml -> .../android/app
  return path.dirname(path.dirname(path.dirname(manifestUri.fsPath)));
}

function normalizeHexColor(hex: string): string {
  const clean = hex.replace(/^#/, "").trim();
  const full = clean.length === 3 ? clean.split("").map((c) => `${c}${c}`).join("") : clean;
  return full.padEnd(6, "0").slice(0, 6).toUpperCase();
}

function hexToUnitRgb(hex: string): { r: number; g: number; b: number } {
  const normalized = normalizeHexColor(hex);
  const num = Number.parseInt(normalized, 16);
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

async function writeSplashFile(filePath: string, png: Buffer, width: number, height: number, label: string): Promise<GeneratedSplashFile> {
  const uri = vscode.Uri.file(filePath);
  await vscode.workspace.fs.createDirectory(vscode.Uri.file(path.dirname(filePath)));
  await vscode.workspace.fs.writeFile(uri, png);
  return { path: vscode.workspace.asRelativePath(uri, false), width, height, label };
}

/**
 * The matches of the global `pattern` in `xml` that do not start inside an XML comment. Regex has no notion of
 * comments, and Flutter's template keeps a commented-out `<bitmap android:src="@mipmap/launch_image">`, which is not
 * a splash image and must never be read or rewritten as one.
 */
function liveMatches(xml: string, pattern: RegExp): RegExpExecArray[] {
  const comments = [...xml.matchAll(/<!--[\s\S]*?(?:-->|$)/g)].map((match) => [match.index, match.index + match[0].length] as const);
  const inComment = (index: number) => comments.some(([start, end]) => index >= start && index < end);
  const found: RegExpExecArray[] = [];
  const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`);
  for (let match = global.exec(xml); match; match = global.exec(xml)) {
    if (!inComment(match.index)) { found.push(match); }
    if (match[0].length === 0) { global.lastIndex += 1; }
  }
  return found;
}

function spliceMatch(text: string, match: RegExpExecArray, replacement: string): string {
  return text.slice(0, match.index) + replacement + text.slice(match.index + match[0].length);
}

/** The background as `flutter create` writes it, a color item... */
const BACKGROUND_ITEM_PATTERN = /<item\s+android:drawable="[^"]*"\s*\/>/;
/** ...or as it is often edited by hand: a rectangle with a solid color. */
const SOLID_SHAPE_COLOR_PATTERN = /(<item>\s*<shape\b[^>]*>\s*<solid\s+android:color=")[^"]*("\s*\/>)/;
const LAYER_LIST_CLOSE_PATTERN = /<\/layer-list>/;
const BITMAP_ITEM_PATTERN = /<item>\s*<bitmap\b[^>]*\/>\s*<\/item>/;
const BITMAP_SOURCE_PATTERN = /<bitmap\b[^>]*\bandroid:src="@(drawable|mipmap)\/([A-Za-z0-9_.]+)"/;
const ITEM_DRAWABLE_PATTERN = /<item\b[^>]*\bandroid:drawable="@(drawable|mipmap)\/([A-Za-z0-9_.]+)"/;

/**
 * Rewrites one `launch_background.xml` layer-list: swaps the background color (a color item or a solid shape) and
 * puts a centered bitmap item pointing at `resourceName` in place of the splash image the file shows now (one from a
 * previous run, or a hand-made one), or adds it when there is none. Throws a clear error, rather than guessing, when
 * the background cannot be found or several images are layered and none is ours. Comments are left as they are.
 */
function rewriteLaunchBackgroundXml(xml: string, backgroundColorHex: string, resourceName: string): string {
  const color = `#${normalizeHexColor(backgroundColorHex)}`;
  const colorItem = liveMatches(xml, BACKGROUND_ITEM_PATTERN)[0];
  const solidShape = liveMatches(xml, SOLID_SHAPE_COLOR_PATTERN)[0];
  if ((!colorItem && !solidShape) || !LAYER_LIST_CLOSE_PATTERN.test(xml)) {
    throw new Error("launch_background.xml doesn't match the standard Flutter layer-list format - customize it manually instead.");
  }
  let next = colorItem
    ? spliceMatch(xml, colorItem, `<item android:drawable="${color}" />`)
    : spliceMatch(xml, solidShape!, `${solidShape![1]}${color}${solidShape![2]}`);

  const bitmapItem = `<item>\n        <bitmap\n            android:gravity="center"\n            android:src="@drawable/${resourceName}" />\n    </item>`;
  const bitmaps = liveMatches(next, BITMAP_ITEM_PATTERN);
  const own = bitmaps.find((match) => match[0].includes(`android:src="@drawable/${resourceName}"`));
  const replaced = own ?? (bitmaps.length === 1 ? bitmaps[0] : undefined);
  if (replaced) {
    return spliceMatch(next, replaced, bitmapItem);
  }
  if (bitmaps.length > 1) {
    throw new Error("launch_background.xml layers several images - customize it manually instead.");
  }
  next = next.replace(LAYER_LIST_CLOSE_PATTERN, `    ${bitmapItem}\n</layer-list>`);
  return next;
}

/** API level of a resource folder's `-vNN` qualifier, 0 without one. */
function apiQualifier(folder: string): number {
  return Number(/-v(\d+)(?:-|$)/.exec(folder)?.[1] ?? 0);
}

/**
 * Every `launch_background.xml` in a `drawable*` folder, the one a current day-mode device uses first: Android picks the variant
 * with the highest API qualifier it supports, so a `drawable-v26` copy wins over `drawable-v21` and `drawable`.
 */
function launchBackgroundFiles(resDir: string): string[] {
  if (!fs.existsSync(resDir)) { return []; }
  return fs.readdirSync(resDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^drawable(-|$)/.test(entry.name) && fs.existsSync(path.join(resDir, entry.name, "launch_background.xml")))
    .map((entry) => entry.name)
    .sort((a, b) => Number(a.includes("-night")) - Number(b.includes("-night")) || apiQualifier(b) - apiQualifier(a) || a.localeCompare(b))
    .map((folder) => path.join(resDir, folder, "launch_background.xml"));
}

/** The image resource a `launch_background.xml` shows (`@drawable/name` of its bitmap, or of an image item). */
function splashImageResource(xml: string): { type: string; name: string } | undefined {
  const match = liveMatches(xml, BITMAP_SOURCE_PATTERN)[0] ?? liveMatches(xml, ITEM_DRAWABLE_PATTERN)[0];
  return match ? { type: match[1], name: match[2] } : undefined;
}

/** Every PNG of resource `type`/`name` across density folders (`drawable`, `drawable-xxhdpi`, `mipmap-hdpi`...). */
function resourcePngFiles(resDir: string, type: string, name: string): string[] {
  return fs.readdirSync(resDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && (entry.name === type || entry.name.startsWith(`${type}-`)))
    .map((entry) => path.join(resDir, entry.name, `${name}.png`));
}

export interface AndroidSplashGenerationOptions {
  androidManifestUri: vscode.Uri;
  foreground: RasterImage;
  backgroundColor: string;
  logoSize: number;
}

async function generateAndroidSplash(options: AndroidSplashGenerationOptions): Promise<GeneratedSplashFile[]> {
  const { androidManifestUri, foreground, backgroundColor, logoSize } = options;
  const androidAppDir = androidAppDirFromManifest(androidManifestUri);
  const resDir = path.join(androidAppDir, "src", "main", "res");
  const resourceName = "launch_image";

  const backgrounds = launchBackgroundFiles(resDir);
  if (backgrounds.length === 0) {
    throw new Error(`No launch_background.xml found under ${path.relative(path.dirname(androidAppDir), resDir)}. Run "flutter create ." once to scaffold the standard Android splash layout first.`);
  }
  // Every variant is rewritten (a drawable-v26 copy left alone would keep showing the old splash on Android 8+),
  // and all are checked before any is written, so a file that cannot be rewritten leaves the others untouched.
  const rewritten = backgrounds.map((filePath) => ({ filePath, xml: rewriteLaunchBackgroundXml(fs.readFileSync(filePath, "utf8"), backgroundColor, resourceName) }));
  for (const { filePath, xml } of rewritten) {
    await vscode.workspace.fs.writeFile(vscode.Uri.file(filePath), Buffer.from(xml, "utf8"));
  }

  const files: GeneratedSplashFile[] = [];
  for (const density of STANDARD_DENSITIES) {
    const scale = ANDROID_DENSITY_SCALES[density] ?? 1;
    const sizePx = Math.round(logoSize * scale);
    const png = await renderSquarePng(foreground, sizePx);
    const filePath = path.join(resDir, `drawable-${density}`, `${resourceName}.png`);
    files.push(await writeSplashFile(filePath, png, sizePx, sizePx, "Android"));
  }
  return files;
}

const STORYBOARD_COLOR_PATTERN = /(<color key="backgroundColor"[^>]*\bred=")[^"]*("[^>]*\bgreen=")[^"]*("[^>]*\bblue=")[^"]*("[^>]*\balpha=")[^"]*("[^>]*\/>)/;
const STORYBOARD_IMAGE_VIEW_PATTERN = /<imageView\b[^>]*\bimage="([^"]+)"/;
const DEFAULT_LAUNCH_IMAGE_NAME = "LaunchImage";

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The image set the launch storyboard shows: Flutter's `LaunchImage`, or the one it was changed to in Xcode. */
function launchImageName(storyboardXml: string): string {
  return liveMatches(storyboardXml, STORYBOARD_IMAGE_VIEW_PATTERN)[0]?.[1] ?? DEFAULT_LAUNCH_IMAGE_NAME;
}

function storyboardImageSizePattern(imageName: string): RegExp {
  return new RegExp(`(<image name="${escapeRegExp(imageName)}"[^>]*\\bwidth=")[^"]*("[^>]*\\bheight=")[^"]*(")`);
}

function rewriteLaunchScreenStoryboard(xml: string, backgroundColorHex: string, pointSize: number, imageName: string): string {
  const sizePattern = storyboardImageSizePattern(imageName);
  if (!STORYBOARD_COLOR_PATTERN.test(xml) || !sizePattern.test(xml)) {
    throw new Error("LaunchScreen.storyboard doesn't match the standard Flutter layout - customize it manually instead.");
  }
  const { r, g, b } = hexToUnitRgb(backgroundColorHex);
  // The components are sRGB; a color Xcode saved in another space (Display P3) would otherwise show a different shade.
  let next = xml.replace(STORYBOARD_COLOR_PATTERN, (_match, ...groups: string[]) =>
    `${groups[0]}${r}${groups[1]}${g}${groups[2]}${b}${groups[3]}1${groups[4].replace(/\bcustomColorSpace="[^"]*"/, 'customColorSpace="sRGB"')}`);
  next = next.replace(sizePattern, `$1${pointSize}$2${pointSize}$3`);
  return next;
}

interface ImageSetEntry { filename?: string; idiom?: string; scale?: string }

const IOS_SCALES = [
  { scale: "1x", factor: 1, suffix: "" },
  { scale: "2x", factor: 2, suffix: "@2x" },
  { scale: "3x", factor: 3, suffix: "@3x" },
] as const;

/** The image set's `Contents.json`, or undefined when it is missing or unreadable. */
function readImageSetContents(imageSetDir: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(imageSetDir, "Contents.json"), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

function readImageSetEntries(imageSetDir: string): ImageSetEntry[] | undefined {
  const images = readImageSetContents(imageSetDir)?.images;
  return Array.isArray(images) ? images as ImageSetEntry[] : undefined;
}

/** A PNG file name of the set that is safe to write: a plain name in the folder, never a path out of it. */
function usablePngName(name: unknown): name is string {
  return typeof name === "string" && name === path.basename(name) && /\.png$/i.test(name);
}

/**
 * The file each scale of the image set is written to: the PNG its `Contents.json` already names for that scale
 * (Xcode names them after the dropped file, `logo-1024 1.png`), or `<name>@2x.png` when the slot has none.
 * `contents` is the new `Contents.json` when a slot had to be named, undefined when it already names every one.
 */
function imageSetTargets(imageSetDir: string, imageName: string): { files: { scale: string; factor: number; filename: string }[]; contents?: string } {
  const existing = readImageSetContents(imageSetDir) ?? {};
  const entries = Array.isArray(existing.images) ? existing.images as ImageSetEntry[] : undefined;
  const images: ImageSetEntry[] = entries ? entries.map((entry) => ({ ...entry })) : [];
  let changed = !entries;
  const files = IOS_SCALES.map(({ scale, factor, suffix }) => {
    const entry = images.find((image) => image.scale === scale && (image.idiom ?? "universal") === "universal");
    if (entry && usablePngName(entry.filename)) {
      return { scale, factor, filename: entry.filename };
    }
    const filename = `${imageName}${suffix}.png`;
    if (entry) { entry.filename = filename; } else { images.push({ filename, idiom: "universal", scale }); }
    changed = true;
    return { scale, factor, filename };
  });
  if (!changed) {
    return { files };
  }
  const contents = { ...existing, images, info: existing.info ?? { author: "xcode", version: 1 } };
  return { files, contents: `${JSON.stringify(contents, null, 2)}\n` };
}

export interface IOSSplashGenerationOptions {
  iosPlistUri: vscode.Uri;
  foreground: RasterImage;
  backgroundColor: string;
  logoSize: number;
}

async function generateIOSSplash(options: IOSSplashGenerationOptions): Promise<GeneratedSplashFile[]> {
  const { iosPlistUri, foreground, backgroundColor, logoSize } = options;
  const runnerDir = path.dirname(iosPlistUri.fsPath);
  const storyboardPath = path.join(runnerDir, "Base.lproj", "LaunchScreen.storyboard");
  if (!fs.existsSync(storyboardPath)) {
    throw new Error(`No LaunchScreen.storyboard found at ${path.relative(path.dirname(runnerDir), storyboardPath)}. Run "flutter create ." once to scaffold the standard iOS splash layout first.`);
  }

  const storyboardXml = fs.readFileSync(storyboardPath, "utf8");
  const imageName = launchImageName(storyboardXml);
  const updatedStoryboard = rewriteLaunchScreenStoryboard(storyboardXml, backgroundColor, logoSize, imageName);
  const imageSetDir = path.join(runnerDir, "Assets.xcassets", `${imageName}.imageset`);
  const targets = imageSetTargets(imageSetDir, imageName);
  await vscode.workspace.fs.writeFile(vscode.Uri.file(storyboardPath), Buffer.from(updatedStoryboard, "utf8"));

  const files: GeneratedSplashFile[] = [];
  for (const { factor, filename } of targets.files) {
    const sizePx = Math.round(logoSize * factor);
    const png = await renderSquarePng(foreground, sizePx);
    files.push(await writeSplashFile(path.join(imageSetDir, filename), png, sizePx, sizePx, "iOS"));
  }
  if (targets.contents) {
    await vscode.workspace.fs.writeFile(vscode.Uri.file(path.join(imageSetDir, "Contents.json")), Buffer.from(targets.contents, "utf8"));
  }
  return files;
}

export interface GenerateSplashOptions extends ImageComposeOptions {
  sourcePath: string;
  platforms: SplashPlatformTarget;
  androidManifestUri?: vscode.Uri;
  iosPlistUri?: vscode.Uri;
  /** Logo box edge in dp/pt; clamped to 48-480, default 200. */
  logoSize?: number;
}

export async function generateSplash(options: GenerateSplashOptions): Promise<SplashGenerationResult> {
  const { sourcePath, platforms } = options;
  const kind = detectSplashSourceKind(sourcePath);
  if (!kind) {
    return { success: false, message: "Unsupported file type. Choose a PNG, JPEG, or SVG image.", androidFiles: [], iosFiles: [] };
  }
  if (!fs.existsSync(sourcePath)) {
    return { success: false, message: `Source image not found: ${sourcePath}`, androidFiles: [], iosFiles: [] };
  }

  const wantsAndroid = platforms === "android" || platforms === "both";
  const wantsIOS = platforms === "ios" || platforms === "both";

  if (wantsAndroid && !options.androidManifestUri) {
    return { success: false, message: "No AndroidManifest.xml found in this workspace.", androidFiles: [], iosFiles: [] };
  }
  if (wantsIOS && !options.iosPlistUri) {
    return { success: false, message: "No ios/Runner/Info.plist found in this workspace.", androidFiles: [], iosFiles: [] };
  }

  const backgroundColor = options.backgroundColor ?? "#FFFFFF";

  try {
    const source = await loadForeground(sourcePath, kind, !!options.trimMargins);
    const scalePercent = clampSplashScalePercent(options.scalePercent);
    const logoSize = clampSplashLogoSize(options.logoSize);
    // The background is written as a native color, not baked into the image - the foreground is always composed transparent.
    const foreground = composeWorkingImage(source, scalePercent, undefined, DEFAULT_WORKING_CANVAS_SIZE, { x: options.offsetX, y: options.offsetY });

    const androidFiles = wantsAndroid
      ? await generateAndroidSplash({ androidManifestUri: options.androidManifestUri!, foreground, backgroundColor, logoSize })
      : [];
    const iosFiles = wantsIOS
      ? await generateIOSSplash({ iosPlistUri: options.iosPlistUri!, foreground, backgroundColor, logoSize })
      : [];

    const parts: string[] = [];
    if (androidFiles.length) { parts.push("Android"); }
    if (iosFiles.length) { parts.push("iOS"); }
    return {
      success: true,
      message: parts.length ? `Generated the ${parts.join(" and ")} splash screen.` : "No splash targets found to generate.",
      androidFiles,
      iosFiles,
    };
  } catch (error) {
    return { success: false, message: `Failed to generate splash screen: ${toErrorMessage(error)}`, androidFiles: [], iosFiles: [] };
  }
}

/** Reads the largest existing candidate PNG (by its real pixel size) as a preview. */
function readLargestExisting(filePaths: string[]): SplashPreview | undefined {
  let best: { bytes: Buffer; width: number; height: number } | undefined;
  for (const filePath of filePaths) {
    if (!fs.existsSync(filePath)) { continue; }
    const bytes = fs.readFileSync(filePath);
    const size = readPngSize(bytes);
    if (size && (!best || size.width > best.width)) {
      best = { bytes, ...size };
    }
  }
  return best
    ? { dataUrl: `data:image/png;base64,${best.bytes.toString("base64")}`, width: best.width, height: best.height }
    : undefined;
}

/**
 * The splash image Android shows: the one the winning `launch_background.xml` names (a hand-made splash uses its
 * own, such as `@drawable/ic_launcher_playstore`), else this feature's own `launch_image.png`.
 */
function getCurrentAndroidSplashPreview(androidManifestUri: vscode.Uri): SplashPreview | undefined {
  const resDir = path.join(androidAppDirFromManifest(androidManifestUri), "src", "main", "res");
  for (const filePath of launchBackgroundFiles(resDir)) {
    const resource = splashImageResource(fs.readFileSync(filePath, "utf8"));
    const preview = resource ? readLargestExisting(resourcePngFiles(resDir, resource.type, resource.name)) : undefined;
    if (preview) {
      return preview;
    }
  }
  return readLargestExisting(STANDARD_DENSITIES.map((density) => path.join(resDir, `drawable-${density}`, "launch_image.png")));
}

/** The image set the launch storyboard shows, read through the file names its `Contents.json` lists. */
function getCurrentIOSSplashPreview(iosPlistUri: vscode.Uri): SplashPreview | undefined {
  const runnerDir = path.dirname(iosPlistUri.fsPath);
  const storyboardPath = path.join(runnerDir, "Base.lproj", "LaunchScreen.storyboard");
  const imageName = fs.existsSync(storyboardPath) ? launchImageName(fs.readFileSync(storyboardPath, "utf8")) : DEFAULT_LAUNCH_IMAGE_NAME;
  const imageSetDir = path.join(runnerDir, "Assets.xcassets", `${imageName}.imageset`);
  const listed = (readImageSetEntries(imageSetDir) ?? []).map((entry) => entry.filename).filter(usablePngName);
  const names = new Set([...listed, ...IOS_SCALES.map(({ suffix }) => `${imageName}${suffix}.png`)]);
  return readLargestExisting([...names].map((name) => path.join(imageSetDir, name)));
}

export interface CurrentSplashPreviewOptions {
  androidManifestUri?: vscode.Uri;
  iosPlistUri?: vscode.Uri;
}

/**
 * Reads whatever splash image files already exist for this project, as-is
 * (no resizing or recomposition), so the "before" state can be shown next to
 * the live preview of a newly-picked source image.
 */
export async function getCurrentSplashPreviews(options: CurrentSplashPreviewOptions): Promise<CurrentSplashPreviews> {
  return {
    android: options.androidManifestUri ? getCurrentAndroidSplashPreview(options.androidManifestUri) : undefined,
    ios: options.iosPlistUri ? getCurrentIOSSplashPreview(options.iosPlistUri) : undefined,
  };
}
