import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { Jimp } from "jimp";
import {
  clampSplashLogoSize,
  clampSplashScalePercent,
  DEFAULT_SPLASH_LOGO_SIZE,
  detectSplashSourceKind,
  generateSplash,
  getCurrentSplashPreviews,
} from "../../features/splash/splash.service.js";

function mkTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function writeSourcePng(filePath: string, size = 64): Promise<void> {
  const image = new Jimp({ width: size, height: size, color: 0xff0000ff });
  await image.write(filePath as `${string}.png`);
}

/** The exact `launch_background.xml` layer-list `flutter create` scaffolds, unmodified. */
const DEFAULT_LAUNCH_BACKGROUND_LIGHT = `<?xml version="1.0" encoding="utf-8"?>
<!-- Modify this file to customize your launch splash screen -->
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@android:color/white" />

    <!-- You can insert your own image assets here -->
    <!-- <item>
        <bitmap
            android:gravity="center"
            android:src="@mipmap/launch_image" />
    </item> -->
</layer-list>
`;

const DEFAULT_LAUNCH_BACKGROUND_V21 = `<?xml version="1.0" encoding="utf-8"?>
<!-- Modify this file to customize your launch splash screen -->
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="?android:colorBackground" />

    <!-- You can insert your own image assets here -->
    <!-- <item>
        <bitmap
            android:gravity="center"
            android:src="@mipmap/launch_image" />
    </item> -->
</layer-list>
`;

/** The exact `LaunchScreen.storyboard` `flutter create` scaffolds, unmodified. */
const DEFAULT_LAUNCH_SCREEN_STORYBOARD = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<document type="com.apple.InterfaceBuilder3.CocoaTouch.Storyboard.XIB" version="3.0" toolsVersion="12121" systemVersion="16G29" targetRuntime="iOS.CocoaTouch" propertyAccessControl="none" useAutolayout="YES" launchScreen="YES" colorMatched="YES" initialViewController="01J-lp-oVM">
    <dependencies>
        <deployment identifier="iOS"/>
        <plugIn identifier="com.apple.InterfaceBuilder.IBCocoaTouchPlugin" version="12089"/>
    </dependencies>
    <scenes>
        <!--View Controller-->
        <scene sceneID="EHf-IW-A2E">
            <objects>
                <viewController id="01J-lp-oVM" sceneMemberID="viewController">
                    <layoutGuides>
                        <viewControllerLayoutGuide type="top" id="Ydg-fD-yQy"/>
                        <viewControllerLayoutGuide type="bottom" id="xbc-2k-c8Z"/>
                    </layoutGuides>
                    <view key="view" contentMode="scaleToFill" id="Ze5-6b-2t3">
                        <autoresizingMask key="autoresizingMask" widthSizable="YES" heightSizable="YES"/>
                        <subviews>
                            <imageView opaque="NO" clipsSubviews="YES" multipleTouchEnabled="YES" contentMode="center" image="LaunchImage" translatesAutoresizingMaskIntoConstraints="NO" id="YRO-k0-Ey4">
                            </imageView>
                        </subviews>
                        <color key="backgroundColor" red="1" green="1" blue="1" alpha="1" colorSpace="custom" customColorSpace="sRGB"/>
                        <constraints>
                            <constraint firstItem="YRO-k0-Ey4" firstAttribute="centerX" secondItem="Ze5-6b-2t3" secondAttribute="centerX" id="1a2-6s-vTC"/>
                            <constraint firstItem="YRO-k0-Ey4" firstAttribute="centerY" secondItem="Ze5-6b-2t3" secondAttribute="centerY" id="4X2-HB-R7a"/>
                        </constraints>
                    </view>
                </viewController>
                <placeholder placeholderIdentifier="IBFirstResponder" id="iYj-Kq-Ea1" userLabel="First Responder" sceneMemberID="firstResponder"/>
            </objects>
            <point key="canvasLocation" x="53" y="375"/>
        </scene>
    </scenes>
    <resources>
        <image name="LaunchImage" width="168" height="185"/>
    </resources>
</document>
`;

function scaffoldAndroidSplash(appDir: string): void {
  const resDir = path.join(appDir, "src", "main", "res");
  fs.mkdirSync(path.join(resDir, "drawable"), { recursive: true });
  fs.mkdirSync(path.join(resDir, "drawable-v21"), { recursive: true });
  fs.writeFileSync(path.join(resDir, "drawable", "launch_background.xml"), DEFAULT_LAUNCH_BACKGROUND_LIGHT);
  fs.writeFileSync(path.join(resDir, "drawable-v21", "launch_background.xml"), DEFAULT_LAUNCH_BACKGROUND_V21);
  const manifestPath = path.join(appDir, "src", "main", "AndroidManifest.xml");
  fs.writeFileSync(manifestPath, "<manifest><application></application></manifest>");
}

function scaffoldIOSSplash(runnerDir: string): void {
  fs.mkdirSync(path.join(runnerDir, "Base.lproj"), { recursive: true });
  fs.mkdirSync(path.join(runnerDir, "Assets.xcassets", "LaunchImage.imageset"), { recursive: true });
  fs.writeFileSync(path.join(runnerDir, "Base.lproj", "LaunchScreen.storyboard"), DEFAULT_LAUNCH_SCREEN_STORYBOARD);
  fs.writeFileSync(path.join(runnerDir, "Info.plist"), "<plist></plist>");
}

/** A hand-made Android splash as a real app has it: a shape background, its own image, and a v26 copy. */
const CUSTOM_LAUNCH_BACKGROUND = `<?xml version="1.0" encoding="utf-8"?>
<!-- Modify this file to customize your launch splash screen -->
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item>
        <shape android:shape="rectangle">
            <solid android:color="#227F55" />
        </shape>
    </item>
    <item>
        <bitmap android:gravity="center" android:src="@drawable/ic_launcher_playstore" />
    </item>
</layer-list>
`;

/** A storyboard edited in Xcode: its image view shows the \`splashIcon\` set and the color is Display P3. */
const CUSTOM_LAUNCH_SCREEN_STORYBOARD = DEFAULT_LAUNCH_SCREEN_STORYBOARD
  .replace('image="LaunchImage"', 'image="splashIcon"')
  .replace('<image name="LaunchImage" width="168" height="185"/>', '<image name="splashIcon" width="341.33334350585938" height="341.33334350585938"/>')
  .replace('red="1" green="1" blue="1" alpha="1" colorSpace="custom" customColorSpace="sRGB"', 'red="0.2513" green="0.4944" blue="0.3493" alpha="1" colorSpace="custom" customColorSpace="displayP3"');

const CUSTOM_IMAGE_SET_CONTENTS = JSON.stringify({
  images: [
    { filename: "logo-1024.png", idiom: "universal", scale: "1x" },
    { filename: "logo-1024 1.png", idiom: "universal", scale: "2x" },
    { filename: "logo-1024 2.png", idiom: "universal", scale: "3x" },
  ],
  info: { author: "xcode", version: 1 },
}, null, 2);

async function scaffoldCustomSplash(appDir: string, runnerDir: string): Promise<void> {
  const resDir = path.join(appDir, "src", "main", "res");
  for (const folder of ["drawable", "drawable-v21", "drawable-v26"]) {
    fs.mkdirSync(path.join(resDir, folder), { recursive: true });
    fs.writeFileSync(path.join(resDir, folder, "launch_background.xml"), CUSTOM_LAUNCH_BACKGROUND);
  }
  await new Jimp({ width: 512, height: 512, color: 0x227f55ff }).write(path.join(resDir, "drawable", "ic_launcher_playstore.png") as `${string}.png`);
  fs.writeFileSync(path.join(appDir, "src", "main", "AndroidManifest.xml"), "<manifest><application></application></manifest>");

  fs.mkdirSync(path.join(runnerDir, "Base.lproj"), { recursive: true });
  fs.writeFileSync(path.join(runnerDir, "Base.lproj", "LaunchScreen.storyboard"), CUSTOM_LAUNCH_SCREEN_STORYBOARD);
  fs.writeFileSync(path.join(runnerDir, "Info.plist"), "<plist></plist>");
  const imageSetDir = path.join(runnerDir, "Assets.xcassets", "splashIcon.imageset");
  fs.mkdirSync(imageSetDir, { recursive: true });
  fs.writeFileSync(path.join(imageSetDir, "Contents.json"), CUSTOM_IMAGE_SET_CONTENTS);
  for (const [name, size] of [["logo-1024.png", 100], ["logo-1024 1.png", 200], ["logo-1024 2.png", 300]] as const) {
    await new Jimp({ width: size, height: size, color: 0xffffffff }).write(path.join(imageSetDir, name) as `${string}.png`);
  }
}

suite("Splash screen generation", () => {
  test("detectSplashSourceKind and clampSplashScalePercent match the icons feature's bounds", () => {
    assert.strictEqual(detectSplashSourceKind("logo.png"), "png");
    assert.strictEqual(detectSplashSourceKind("logo.svg"), "svg");
    assert.strictEqual(clampSplashScalePercent(undefined), 100);
    assert.strictEqual(clampSplashScalePercent(500), 200);
    assert.strictEqual(clampSplashScalePercent(1), 40);
  });

  test("generateSplash writes Android launch_image.png at every density and rewrites both launch_background.xml files", async () => {
    const workDir = mkTempDir("fcm-splash-android-");
    const sourcePath = path.join(workDir, "source.png");
    await writeSourcePng(sourcePath);

    const appDir = path.join(workDir, "android", "app");
    scaffoldAndroidSplash(appDir);
    const manifestPath = path.join(appDir, "src", "main", "AndroidManifest.xml");

    const result = await generateSplash({
      sourcePath,
      platforms: "android",
      androidManifestUri: vscode.Uri.file(manifestPath),
      backgroundColor: "#3355FF",
    });

    assert.strictEqual(result.success, true, result.message);
    assert.strictEqual(result.androidFiles.length, 5);

    const resDir = path.join(appDir, "src", "main", "res");
    const mdpiFile = path.join(resDir, "drawable-mdpi", "launch_image.png");
    const xxxhdpiFile = path.join(resDir, "drawable-xxxhdpi", "launch_image.png");
    assert.ok(fs.existsSync(mdpiFile));
    assert.ok(fs.existsSync(xxxhdpiFile));
    const decodedMdpi = await Jimp.fromBuffer(fs.readFileSync(mdpiFile));
    const decodedXxxhdpi = await Jimp.fromBuffer(fs.readFileSync(xxxhdpiFile));
    assert.strictEqual(decodedMdpi.width, DEFAULT_SPLASH_LOGO_SIZE);
    assert.strictEqual(decodedXxxhdpi.width, DEFAULT_SPLASH_LOGO_SIZE * 4);
    // Foreground is composed transparent (no baked background) - it's a real PNG with alpha to spare.
    assert.strictEqual(decodedMdpi.getPixelColor(decodedMdpi.width / 2, decodedMdpi.height / 2) >>> 0, 0xff0000ff);

    const lightXml = fs.readFileSync(path.join(resDir, "drawable", "launch_background.xml"), "utf8");
    const v21Xml = fs.readFileSync(path.join(resDir, "drawable-v21", "launch_background.xml"), "utf8");
    for (const xml of [lightXml, v21Xml]) {
      assert.match(xml, /<item android:drawable="#3355FF" \/>/);
      assert.match(xml, /android:src="@drawable\/launch_image"/);
      // The default template's commented-out placeholder survives untouched, not stripped out via fragile comment matching.
      assert.match(xml, /<!-- You can insert your own image assets here -->/);
      assert.match(xml, /<!-- <item>/);
    }
  });

  test("generateSplash re-run with a new color updates in place instead of duplicating the bitmap item", async () => {
    const workDir = mkTempDir("fcm-splash-idempotent-");
    const sourcePath = path.join(workDir, "source.png");
    await writeSourcePng(sourcePath);

    const appDir = path.join(workDir, "android", "app");
    scaffoldAndroidSplash(appDir);
    const manifestPath = path.join(appDir, "src", "main", "AndroidManifest.xml");
    const androidManifestUri = vscode.Uri.file(manifestPath);

    await generateSplash({ sourcePath, platforms: "android", androidManifestUri, backgroundColor: "#111111" });
    const result = await generateSplash({ sourcePath, platforms: "android", androidManifestUri, backgroundColor: "#222222" });
    assert.strictEqual(result.success, true, result.message);

    const lightXml = fs.readFileSync(path.join(appDir, "src", "main", "res", "drawable", "launch_background.xml"), "utf8");
    assert.match(lightXml, /<item android:drawable="#222222" \/>/);
    // Exactly one live bitmap item referencing our own resource - the second
    // run replaced it in place rather than appending a duplicate. (The
    // default template's dead `<item>...<bitmap` text inside a comment is a
    // separate, harmless match on `@mipmap/launch_image`, not this pattern.)
    assert.strictEqual(lightXml.match(/android:src="@drawable\/launch_image"/g)?.length, 1);
  });

  test("generateSplash reports a clear error when launch_background.xml doesn't exist", async () => {
    const workDir = mkTempDir("fcm-splash-missing-android-");
    const sourcePath = path.join(workDir, "source.png");
    await writeSourcePng(sourcePath);
    const appDir = path.join(workDir, "android", "app");
    const manifestPath = path.join(appDir, "src", "main", "AndroidManifest.xml");
    fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
    fs.writeFileSync(manifestPath, "<manifest><application></application></manifest>");

    const result = await generateSplash({
      sourcePath,
      platforms: "android",
      androidManifestUri: vscode.Uri.file(manifestPath),
    });
    assert.strictEqual(result.success, false);
    assert.match(result.message, /No launch_background\.xml found/);
  });

  test("generateSplash writes iOS LaunchImage at 1x/2x/3x and rewrites the storyboard's background color and size", async () => {
    const workDir = mkTempDir("fcm-splash-ios-");
    const sourcePath = path.join(workDir, "source.png");
    await writeSourcePng(sourcePath);

    const runnerDir = path.join(workDir, "ios", "Runner");
    scaffoldIOSSplash(runnerDir);
    const plistPath = path.join(runnerDir, "Info.plist");

    const result = await generateSplash({
      sourcePath,
      platforms: "ios",
      iosPlistUri: vscode.Uri.file(plistPath),
      backgroundColor: "#00FF00",
    });

    assert.strictEqual(result.success, true, result.message);
    assert.strictEqual(result.iosFiles.length, 3);

    const imageSetDir = path.join(runnerDir, "Assets.xcassets", "LaunchImage.imageset");
    const at1x = path.join(imageSetDir, "LaunchImage.png");
    const at3x = path.join(imageSetDir, "LaunchImage@3x.png");
    assert.ok(fs.existsSync(at1x));
    const decoded1x = await Jimp.fromBuffer(fs.readFileSync(at1x));
    const decoded3x = await Jimp.fromBuffer(fs.readFileSync(at3x));
    assert.strictEqual(decoded1x.width, DEFAULT_SPLASH_LOGO_SIZE);
    assert.strictEqual(decoded3x.width, DEFAULT_SPLASH_LOGO_SIZE * 3);

    const storyboard = fs.readFileSync(path.join(runnerDir, "Base.lproj", "LaunchScreen.storyboard"), "utf8");
    assert.match(storyboard, /<color key="backgroundColor"[^>]*red="0"[^>]*green="1"[^>]*blue="0"[^>]*alpha="1"/);
    assert.match(storyboard, new RegExp(`<image name="LaunchImage"[^>]*width="${DEFAULT_SPLASH_LOGO_SIZE}"[^>]*height="${DEFAULT_SPLASH_LOGO_SIZE}"`));
  });

  test("generateSplash honors a custom logo size on both platforms", async () => {
    const workDir = mkTempDir("fcm-splash-logo-size-");
    const sourcePath = path.join(workDir, "source.png");
    await writeSourcePng(sourcePath);
    const appDir = path.join(workDir, "android", "app");
    scaffoldAndroidSplash(appDir);
    const runnerDir = path.join(workDir, "ios", "Runner");
    scaffoldIOSSplash(runnerDir);

    const result = await generateSplash({
      sourcePath,
      platforms: "both",
      androidManifestUri: vscode.Uri.file(path.join(appDir, "src", "main", "AndroidManifest.xml")),
      iosPlistUri: vscode.Uri.file(path.join(runnerDir, "Info.plist")),
      logoSize: 96,
    });
    assert.strictEqual(result.success, true, result.message);

    const xxhdpi = await Jimp.fromBuffer(fs.readFileSync(path.join(appDir, "src", "main", "res", "drawable-xxhdpi", "launch_image.png")));
    assert.strictEqual(xxhdpi.width, 96 * 3);
    const ios2x = await Jimp.fromBuffer(fs.readFileSync(path.join(runnerDir, "Assets.xcassets", "LaunchImage.imageset", "LaunchImage@2x.png")));
    assert.strictEqual(ios2x.width, 192);
    const storyboard = fs.readFileSync(path.join(runnerDir, "Base.lproj", "LaunchScreen.storyboard"), "utf8");
    assert.match(storyboard, /<image name="LaunchImage"[^>]*width="96"[^>]*height="96"/);
  });

  test("clampSplashLogoSize clamps to [48, 480] and defaults when missing", () => {
    assert.strictEqual(clampSplashLogoSize(undefined), DEFAULT_SPLASH_LOGO_SIZE);
    assert.strictEqual(clampSplashLogoSize(10), 48);
    assert.strictEqual(clampSplashLogoSize(1000), 480);
    assert.strictEqual(clampSplashLogoSize(150.4), 150);
  });

  test("generateSplash reports a clear error when LaunchScreen.storyboard doesn't exist", async () => {
    const workDir = mkTempDir("fcm-splash-missing-ios-");
    const sourcePath = path.join(workDir, "source.png");
    await writeSourcePng(sourcePath);
    const runnerDir = path.join(workDir, "ios", "Runner");
    fs.mkdirSync(runnerDir, { recursive: true });
    const plistPath = path.join(runnerDir, "Info.plist");
    fs.writeFileSync(plistPath, "<plist></plist>");

    const result = await generateSplash({ sourcePath, platforms: "ios", iosPlistUri: vscode.Uri.file(plistPath) });
    assert.strictEqual(result.success, false);
    assert.match(result.message, /No LaunchScreen\.storyboard found/);
  });

  test("generateSplash 'both' writes Android and iOS together", async () => {
    const workDir = mkTempDir("fcm-splash-both-");
    const sourcePath = path.join(workDir, "source.png");
    await writeSourcePng(sourcePath);

    const appDir = path.join(workDir, "android", "app");
    scaffoldAndroidSplash(appDir);
    const runnerDir = path.join(workDir, "ios", "Runner");
    scaffoldIOSSplash(runnerDir);

    const result = await generateSplash({
      sourcePath,
      platforms: "both",
      androidManifestUri: vscode.Uri.file(path.join(appDir, "src", "main", "AndroidManifest.xml")),
      iosPlistUri: vscode.Uri.file(path.join(runnerDir, "Info.plist")),
    });

    assert.strictEqual(result.success, true, result.message);
    assert.strictEqual(result.androidFiles.length, 5);
    assert.strictEqual(result.iosFiles.length, 3);
  });

  test("getCurrentSplashPreviews returns undefined when nothing exists yet, and the existing file unmodified once it does", async () => {
    const workDir = mkTempDir("fcm-splash-current-");
    const appDir = path.join(workDir, "android", "app");
    scaffoldAndroidSplash(appDir);
    const manifestUri = vscode.Uri.file(path.join(appDir, "src", "main", "AndroidManifest.xml"));

    const empty = await getCurrentSplashPreviews({ androidManifestUri: manifestUri });
    assert.strictEqual(empty.android, undefined);

    const resDir = path.join(appDir, "src", "main", "res");
    const mdpiDir = path.join(resDir, "drawable-mdpi");
    const xxxhdpiDir = path.join(resDir, "drawable-xxxhdpi");
    fs.mkdirSync(mdpiDir, { recursive: true });
    fs.mkdirSync(xxxhdpiDir, { recursive: true });
    const small = new Jimp({ width: 288, height: 288, color: 0x123456ff });
    await small.write(path.join(mdpiDir, "launch_image.png") as `${string}.png`);
    const large = new Jimp({ width: 1152, height: 1152, color: 0x654321ff });
    await large.write(path.join(xxxhdpiDir, "launch_image.png") as `${string}.png`);

    const withFile = await getCurrentSplashPreviews({ androidManifestUri: manifestUri });
    assert.ok(withFile.android);
    assert.strictEqual(withFile.android?.width, 1152);
    const decoded = await Jimp.fromBuffer(Buffer.from(withFile.android!.dataUrl.slice("data:image/png;base64,".length), "base64"));
    assert.strictEqual(decoded.getPixelColor(1, 1) >>> 0, 0x654321ff);
  });

  test("getCurrentSplashPreviews finds a splash that uses its own image names (launch_background.xml bitmap, storyboard image set)", async () => {
    const workDir = mkTempDir("fcm-splash-custom-current-");
    const appDir = path.join(workDir, "android", "app");
    const runnerDir = path.join(workDir, "ios", "Runner");
    await scaffoldCustomSplash(appDir, runnerDir);

    const previews = await getCurrentSplashPreviews({
      androidManifestUri: vscode.Uri.file(path.join(appDir, "src", "main", "AndroidManifest.xml")),
      iosPlistUri: vscode.Uri.file(path.join(runnerDir, "Info.plist")),
    });

    assert.ok(previews.android, "the Android splash image named by launch_background.xml is found");
    assert.strictEqual(previews.android?.width, 512);
    const android = await Jimp.fromBuffer(Buffer.from(previews.android!.dataUrl.slice("data:image/png;base64,".length), "base64"));
    assert.strictEqual(android.getPixelColor(1, 1) >>> 0, 0x227f55ff);
    assert.ok(previews.ios, "the iOS splash image named by the storyboard's image view is found");
    assert.strictEqual(previews.ios?.width, 300, "the largest file the image set lists");
  });

  test("getCurrentSplashPreviews ignores a bitmap that is only inside an XML comment", async () => {
    const workDir = mkTempDir("fcm-splash-commented-");
    const appDir = path.join(workDir, "android", "app");
    scaffoldAndroidSplash(appDir);
    const mipmap = path.join(appDir, "src", "main", "res", "mipmap-xxhdpi");
    fs.mkdirSync(mipmap, { recursive: true });
    await new Jimp({ width: 144, height: 144, color: 0x000000ff }).write(path.join(mipmap, "launch_image.png") as `${string}.png`);

    const previews = await getCurrentSplashPreviews({ androidManifestUri: vscode.Uri.file(path.join(appDir, "src", "main", "AndroidManifest.xml")) });
    assert.strictEqual(previews.android, undefined, "the template's commented-out @mipmap/launch_image is not a splash");
  });

  test("generateSplash replaces a custom Android splash in every launch_background.xml, v26 included, without stacking a second logo", async () => {
    const workDir = mkTempDir("fcm-splash-custom-android-");
    const sourcePath = path.join(workDir, "source.png");
    await writeSourcePng(sourcePath);
    const appDir = path.join(workDir, "android", "app");
    await scaffoldCustomSplash(appDir, path.join(workDir, "ios", "Runner"));

    const result = await generateSplash({
      sourcePath,
      platforms: "android",
      androidManifestUri: vscode.Uri.file(path.join(appDir, "src", "main", "AndroidManifest.xml")),
      backgroundColor: "#112233",
    });
    assert.strictEqual(result.success, true, result.message);

    const resDir = path.join(appDir, "src", "main", "res");
    for (const folder of ["drawable", "drawable-v21", "drawable-v26"]) {
      const xml = fs.readFileSync(path.join(resDir, folder, "launch_background.xml"), "utf8");
      assert.match(xml, /<solid android:color="#112233"\s*\/>/, `${folder}: background color`);
      assert.strictEqual((xml.match(/<bitmap/g) ?? []).length, 1, `${folder}: one logo, not two`);
      assert.match(xml, /android:src="@drawable\/launch_image"/, `${folder}: the new logo`);
      assert.doesNotMatch(xml, /ic_launcher_playstore/, `${folder}: the old logo is replaced`);
    }
    assert.ok(fs.existsSync(path.join(resDir, "drawable", "ic_launcher_playstore.png")), "the old image file is left in place");
  });

  test("generateSplash writes a custom iOS splash into the image set the storyboard shows, keeping its file names", async () => {
    const workDir = mkTempDir("fcm-splash-custom-ios-");
    const sourcePath = path.join(workDir, "source.png");
    await writeSourcePng(sourcePath);
    const runnerDir = path.join(workDir, "ios", "Runner");
    await scaffoldCustomSplash(path.join(workDir, "android", "app"), runnerDir);
    const imageSetDir = path.join(runnerDir, "Assets.xcassets", "splashIcon.imageset");
    const contentsBefore = fs.readFileSync(path.join(imageSetDir, "Contents.json"), "utf8");

    const result = await generateSplash({ sourcePath, platforms: "ios", iosPlistUri: vscode.Uri.file(path.join(runnerDir, "Info.plist")), backgroundColor: "#FF0000", logoSize: 100 });
    assert.strictEqual(result.success, true, result.message);

    assert.strictEqual((await Jimp.fromBuffer(fs.readFileSync(path.join(imageSetDir, "logo-1024.png")))).width, 100);
    assert.strictEqual((await Jimp.fromBuffer(fs.readFileSync(path.join(imageSetDir, "logo-1024 1.png")))).width, 200);
    assert.strictEqual((await Jimp.fromBuffer(fs.readFileSync(path.join(imageSetDir, "logo-1024 2.png")))).width, 300);
    assert.strictEqual(fs.readFileSync(path.join(imageSetDir, "Contents.json"), "utf8"), contentsBefore, "Contents.json already names every slot");
    assert.ok(!fs.existsSync(path.join(runnerDir, "Assets.xcassets", "LaunchImage.imageset")), "no LaunchImage set is invented");

    const storyboard = fs.readFileSync(path.join(runnerDir, "Base.lproj", "LaunchScreen.storyboard"), "utf8");
    assert.match(storyboard, /<image name="splashIcon" width="100" height="100"\/>/);
    assert.match(storyboard, /<color key="backgroundColor" red="1" green="0" blue="0" alpha="1" colorSpace="custom" customColorSpace="sRGB"\/>/);
  });

  test("generateSplash reports a clear error for an unsupported file type", async () => {
    const result = await generateSplash({ sourcePath: "photo.gif", platforms: "android" });
    assert.strictEqual(result.success, false);
    assert.match(result.message, /Unsupported file type/);
  });
});
