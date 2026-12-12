import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  buildSemanticsImplementationPrompt,
  flattenInteractiveFindings,
  previewSemanticsFixes,
  scanInteractives,
} from "../../features/semantics/index.js";
import type { InteractiveFinding, InteractiveScanResult } from "../../features/semantics/types.js";

suite("Semantics scanner: pin fields, private widgets and typed slots", () => {
  const fixture = path.resolve(__dirname, "../../../src/test/fixtures/semantics_inputs_project");
  let scan: InteractiveScanResult;
  let findings: InteractiveFinding[];

  suiteSetup(async () => {
    scan = await scanInteractives(fixture);
    findings = flattenInteractiveFindings(scan);
  });

  const inFile = (file: string, widgetType: string) =>
    findings.filter((finding) => finding.source.path.endsWith(file) && finding.widgetType === widgetType);
  const one = (file: string, widgetType: string): InteractiveFinding => {
    const matches = inFile(file, widgetType);
    assert.strictEqual(matches.length, 1, `expected one ${widgetType} finding in ${file}, got ${matches.length}`);
    return matches[0];
  };

  test("finds pin and OTP inputs from common packages, whatever their callback is called", () => {
    for (const widgetType of ["Pinput", "PinFieldAutoFill", "PinCodeTextField"]) {
      const finding = one("login_page.dart", widgetType);
      assert.strictEqual(finding.kind, "textInput", widgetType);
      assert.strictEqual(finding.confidence, "high", widgetType);
      assert.strictEqual(finding.automation, "missing", widgetType);
    }
    assert.strictEqual(one("login_page.dart", "ExpansionTile").kind, "button");
  });

  test("private widget calls are findings and resolve inside their own library", async () => {
    // Give the call an identifier and it is a finding: resolution must not confuse the two _SubmitButton classes.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "flutter-semantics-private-"));
    fs.cpSync(fixture, root, { recursive: true });
    try {
      for (const page of ["login/login_page.dart", "register/register_page.dart"]) {
        const file = path.join(root, "lib", "pages", page);
        fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("_SubmitButton(onPressed: () {})", `Semantics(identifier: '${page.split("/")[0]}.submit', child: _SubmitButton(onPressed: () {}))`));
      }
      const local = flattenInteractiveFindings(await scanInteractives(root));
      const call = (page: string) => local.find((finding) => finding.source.path.endsWith(page) && finding.widgetType === "_SubmitButton");
      const login = call("login/login_page.dart");
      assert.strictEqual(login?.resolved?.path, "lib/pages/login/components/submit_button.dart");
      assert.strictEqual(login?.ambiguousWith, undefined, "the other library's _SubmitButton is not visible here");
      assert.strictEqual(login?.role, "local-call-site");
      assert.strictEqual(login?.automation, "present");
      assert.strictEqual(call("register/register_page.dart")?.resolved?.path, "lib/pages/register/components/submit_button.dart");
      const button = local.find((finding) => finding.source.path.endsWith("register/components/submit_button.dart") && finding.widgetType === "FilledButton");
      assert.strictEqual(button?.automation, "present");
      assert.strictEqual(button?.semantics.identifiedBy, "call-sites");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("private widget calls with no identifier anywhere are reported once, at the control", () => {
    assert.deepStrictEqual(inFile("login/login_page.dart", "_SubmitButton"), []);
    assert.strictEqual(one("login/components/submit_button.dart", "ElevatedButton").automation, "missing");
  });

  test("an unidentified call to a private one-off widget is not reported next to the control inside it", () => {
    // _LegendChip is built once and holds one InkWell: that InkWell is the finding, the call is not a second one.
    assert.deepStrictEqual(inFile("legend.dart", "_LegendChip"), []);
    assert.strictEqual(one("legend.dart", "InkWell").automation, "missing");
    // The row identifies itself with an interpolated id, so its single call site is covered.
    const row = one("rows.dart", "_Row");
    assert.strictEqual(row.automation, "present");
    assert.strictEqual(row.semantics.identifiedBy, "definition");
    assert.strictEqual(one("rows.dart", "InkWell").automation, "dynamic");
  });

  test("project classes that are not widgets are not interactive controls", () => {
    assert.deepStrictEqual(findings.filter((finding) => /Model$/.test(finding.widgetType)).map((finding) => finding.widgetType), []);
  });

  test("a tap surface around one text input is a single control", () => {
    const surface = one("search_box.dart", "GestureDetector");
    assert.strictEqual(surface.kind, "textInput");
    assert.strictEqual(surface.tapSurfaceFor?.widgetType, "TextField");
    assert.strictEqual(surface.automation, "present");
    assert.strictEqual(surface.semantics.identifierExpression, "'search.box'");
    assert.deepStrictEqual(inFile("search_box.dart", "TextField"), [], "the field inside its tap surface is not a second control");
    // A button inside the field is still its own control and still needs its own identifier.
    const clear = one("search_box.dart", "IconButton");
    assert.strictEqual(clear.automation, "missing");
    assert.strictEqual(clear.semantics.wrapper, undefined);
  });

  test("platform alternatives under one Semantics are one root of a shared control", () => {
    const box = scan.widgets.find((widget) => widget.className === "OtpBox");
    assert.ok(box, "OtpBox is a shared control");
    assert.strictEqual(box.kind, "control");
    assert.strictEqual(box.rootCount, 1);
    assert.strictEqual(box.contract.status, "complete");
    assert.deepStrictEqual(box.requiredParamsToAdd, [], "its own Semantics already supplies a label");
    assert.ok(!scan.composites.some((widget) => widget.className === "OtpBox"));
    for (const widgetType of ["CupertinoTextField", "GestureDetector"]) {
      const root = one("otp_box.dart", widgetType);
      assert.strictEqual(root.automation, "present", widgetType);
      assert.strictEqual(root.role, "shared-definition-root", widgetType);
      assert.strictEqual(root.semantics.identifierExpression, "semanticsIdentifier", widgetType);
    }
    assert.strictEqual(one("login/login_page.dart", "OtpBox").automation, "present");
    assert.strictEqual(one("register/register_page.dart", "OtpBox").role, "shared-call-site");
  });

  test("a widget's root is identified when every call site is wrapped, and the reverse for a single call site", () => {
    const call = one("login/components/otp_field.dart", "_TapToFocusOtp");
    assert.strictEqual(call.automation, "present");
    assert.strictEqual(call.semantics.identifierExpression, "'login.otp'");
    const root = one("login/components/otp_field.dart", "GestureDetector");
    assert.strictEqual(root.owner?.className, "_TapToFocusOtp");
    assert.strictEqual(root.kind, "textInput");
    assert.strictEqual(root.automation, "present");
    assert.strictEqual(root.semantics.identifiedBy, "call-sites");
    assert.deepStrictEqual(inFile("login/components/otp_field.dart", "PinCodeTextField"), []);

    const field = one("login/login_page.dart", "_OtpField");
    assert.strictEqual(field.automation, "present");
    assert.strictEqual(field.semantics.identifiedBy, "definition");

    // One wrapped call site out of two does not identify the control for the other one.
    const tile = one("half_covered.dart", "InkWell");
    assert.strictEqual(tile.automation, "missing");
    assert.strictEqual(tile.semantics.identifiedBy, undefined);
    assert.deepStrictEqual(inFile("half_covered.dart", "_Tile").map((finding) => finding.automation), ["present"]);

    // Nothing identifies this button or its call site, so both stay missing.
    assert.strictEqual(one("login/components/submit_button.dart", "ElevatedButton").automation, "missing");
    assert.strictEqual(one("login/components/submit_button.dart", "ElevatedButton").semantics.identifiedBy, undefined);
    assert.strictEqual(scan.totals.automationDuplicate, 0);
  });

  test("a private one-off widget is not a shared widget just because of its directory", () => {
    assert.deepStrictEqual(scan.widgets.filter((widget) => widget.className.startsWith("_")).map((widget) => widget.className), []);
  });

  test("controls in slots that do not accept a plain widget are left to a person", async () => {
    const tabBar = one("tabs_page.dart", "TabBar");
    assert.strictEqual(tabBar.remediation, "manual");
    assert.ok(tabBar.wrapBlockedReason?.includes("PreferredSizeWidget"), tabBar.wrapBlockedReason);
    const item = one("tabs_page.dart", "PopupMenuItem");
    assert.strictEqual(item.remediation, "manual");
    assert.ok(item.wrapBlockedReason?.includes("PopupMenuItem"), item.wrapBlockedReason);
    assert.strictEqual(one("tabs_page.dart", "TextButton").remediation, "wrap");

    const prompt = buildSemanticsImplementationPrompt(scan);
    const manualLine = prompt.split("\n").find((line) => line.includes(`tabs_page.dart:${tabBar.source.line} TabBar: `));
    assert.ok(manualLine?.includes("PreferredSizeWidget"), "the manual list names it with the reason");

    const root = fs.mkdtempSync(path.join(os.tmpdir(), "flutter-semantics-inputs-"));
    fs.cpSync(fixture, root, { recursive: true });
    try {
      const local = flattenInteractiveFindings(await scanInteractives(root));
      const find = (widgetType: string) => local.find((finding) => finding.source.path.endsWith("tabs_page.dart") && finding.widgetType === widgetType)!;
      await assert.rejects(
        () => previewSemanticsFixes(root, [{ occurrenceId: find("TabBar").occurrenceId, identifier: "tabs.bar" }]),
        /cannot be wrapped in Semantics.*PreferredSizeWidget/,
      );
      await assert.rejects(
        () => previewSemanticsFixes(root, [{ occurrenceId: find("PopupMenuItem").occurrenceId, identifier: "tabs.rename" }]),
        /cannot be wrapped in Semantics/,
      );
      // A control identified from its other end must not get a second identifier.
      const covered = local.find((finding) => finding.source.path.endsWith("login/login_page.dart") && finding.widgetType === "_OtpField")!;
      await assert.rejects(
        () => previewSemanticsFixes(root, [{ occurrenceId: covered.occurrenceId, identifier: "login.otp_again" }]),
        /already identified inside its definition/,
      );
      const preview = await previewSemanticsFixes(root, [{ occurrenceId: find("TextButton").occurrenceId, identifier: "tabs.body" }]);
      assert.ok(preview.changes[0].afterSnippet.includes("Semantics(identifier: 'tabs.body', child: TextButton("));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test("an identifier that comes from an unknown parameter does not identify the call site", () => {
    const call = one("labeled_field.dart", "LabeledField");
    assert.strictEqual(call.automation, "missing", "nothing passes fieldKey, so there is no identifier at runtime");
    assert.strictEqual(call.semantics.identifiedBy, undefined);
  });

  test("a tap surface far above a field does not hide the field", () => {
    // The detector only closes the keyboard, so it is no control, and it does not stand for the field either.
    assert.deepStrictEqual(inFile("dismiss_keyboard.dart", "GestureDetector"), []);
    const field = one("dismiss_keyboard.dart", "TextField");
    assert.strictEqual(field.automation, "missing", "the page identifier is not on the field's node");
  });

  test("an identifier on the field inside its tap surface counts for the whole control", () => {
    const surface = one("inner_identifier.dart", "GestureDetector");
    assert.strictEqual(surface.kind, "textInput");
    assert.strictEqual(surface.tapSurfaceFor?.widgetType, "TextField");
    assert.strictEqual(surface.automation, "present");
    assert.strictEqual(surface.semantics.identifierExpression, "'inner.otp_field'");
    assert.strictEqual(surface.remediation, "reuse-wrapper");
    assert.deepStrictEqual(inFile("inner_identifier.dart", "TextField"), []);
  });

  test("a static method that builds a widget is still a control at each call site", () => {
    const calls = inFile("factories.dart", "AppButtons");
    assert.deepStrictEqual(calls.map((finding) => finding.automation), ["missing", "missing"]);
    // A named constructor of a plain class is still data.
    assert.deepStrictEqual(inFile("factories.dart", "Shortcut"), []);
  });

  test("the prompt explains which node must carry an identifier", () => {
    const prompt = buildSemanticsImplementationPrompt(scan);
    for (const phrase of [
      "Node rules",
      "excludeFromSemantics: true",
      "MergeSemantics",
      "tapSurfaceFor",
      "identifiedBy",
      "wrapBlockedReason",
      "NavigationBar",
      "other_identified_nodes",
    ]) {
      assert.ok(prompt.includes(phrase), `prompt mentions ${phrase}`);
    }
  });
});
