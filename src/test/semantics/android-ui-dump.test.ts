import * as assert from "assert";
import {
  buildAdbCandidates,
  normalizeUiAutomatorDump,
  resolveRuntimeIdentifiers,
  serializeAndroidUiDumpYaml,
} from "../../features/semantics/android-ui-dump.js";

suite("Android UI semantics dump", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hierarchy rotation="0">
  <node index="0" class="android.view.View" package="example.app" resource-id="app.page.gesture.tap" content-desc="gesture detector" clickable="true" enabled="true" focusable="true" bounds="[0,0][1000,2000]">
    <node index="0" class="android.view.View" package="example.app" resource-id="" content-desc="" clickable="true" enabled="true" bounds="[0,0][1000,2000]">
      <node index="0" class="android.widget.EditText" package="example.app" resource-id="login.phone.changed" content-desc="" hint="mobile text field&#10;Phone&#10;9X XXX XXXX" clickable="true" enabled="true" focusable="true" password="false" bounds="[50,100][950,250]" />
      <node index="1" class="android.widget.EditText" package="example.app" resource-id="login.password.changed" content-desc="" hint="mobile text field&#10;Password" clickable="true" enabled="true" focusable="true" password="true" bounds="[50,300][950,450]" />
      <node index="2" class="android.view.View" package="example.app" resource-id="" content-desc="" clickable="true" enabled="true" bounds="[60,320][140,420]" />
      <node index="3" class="android.view.View" package="example.app" resource-id="login.submit.pressed" content-desc="mobile button" clickable="false" enabled="true" bounds="[50,500][950,650]">
        <node index="0" class="android.widget.Button" package="example.app" resource-id="" content-desc="Login" clickable="true" enabled="true" focusable="true" bounds="[70,510][930,640]" />
      </node>
      <node index="4" class="android.view.View" package="example.app" resource-id="login.activate.pressed" content-desc="text button" clickable="false" enabled="true" bounds="[50,700][300,780]">
        <node index="0" class="android.widget.Button" package="example.app" resource-id="" content-desc="Activate" clickable="true" enabled="true" focusable="true" bounds="[50,700][300,780]" />
      </node>
      <node index="5" class="android.widget.ImageView" package="example.app" resource-id="" content-desc="" clickable="true" enabled="true" focusable="true" bounds="[500,1500][950,1650]" />
      <node index="6" class="android.widget.Button" package="example.app" resource-id="" content-desc="Guest" clickable="true" enabled="true" focusable="true" bounds="[50,1500][450,1650]" />
      <node index="7" class="android.view.View" package="example.app" resource-id="chat.open.pressed" content-desc="floating action button" clickable="false" enabled="true" bounds="[50,1200][170,1320]">
        <node index="0" class="android.widget.ImageView" package="example.app" resource-id="" content-desc="" clickable="true" enabled="true" focusable="true" bounds="[50,1200][170,1320]" />
      </node>
    </node>
  </node>
</hierarchy>`;

  test("normalizes wrappers and keeps missing semantics visible", () => {
    const result = normalizeUiAutomatorDump(xml, {
      deviceId: "emulator-5554",
      width: 1000,
      height: 2000,
      densityDpi: 420,
      capturedAt: "2026-09-14T00:00:00.000Z",
    });

    assert.deepStrictEqual(result.summary, {
      primary_controls: 7,
      buttons: 5,
      input_fields: 2,
      embedded_actions: 1,
      with_identifier: 5,
      without_identifier: 2,
      missing_accessibility_labels: 1,
      generic_accessibility_labels: 1,
      duplicate_identifiers: 0,
      other_identified_nodes: 1,
    });
    assert.deepStrictEqual(result.other_identified_nodes.map((node) => node.identifier), ["app.page.gesture.tap"]);
    assert.ok(result.other_identified_nodes[0].note?.startsWith("Container:"));
    assert.strictEqual(result.controls[0].label, "Phone");
    assert.strictEqual(result.controls[0].hint, "9X XXX XXXX");
    assert.strictEqual(result.controls.find((control) => control.label === "Login")?.identifier, "login.submit.pressed");
    assert.strictEqual(result.controls.filter((control) => control.identifier === "app.page.gesture.tap").length, 0);
    assert.strictEqual(result.embedded_actions[0].type, "input_accessory");
  });

  test("serializes stable YAML-shaped output", () => {
    const result = normalizeUiAutomatorDump(xml, {
      deviceId: "emulator-5554",
      width: 1000,
      height: 2000,
      capturedAt: "2026-09-14T00:00:00.000Z",
    });
    const yaml = serializeAndroidUiDumpYaml(result);
    assert.ok(yaml.includes("buttons: 5"));
    assert.ok(yaml.includes("input_fields: 2"));
    assert.ok(yaml.includes("identifier: login.password.changed"));
    assert.ok(yaml.includes('node_path: "0.0.1"'));
    assert.ok(yaml.endsWith("\n"));
  });

  test("counts duplicate identifiers shared by embedded actions, not just controls", () => {
    const duplicateXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hierarchy rotation="0">
  <node index="0" class="android.view.View" package="example.app" resource-id="" content-desc="" clickable="false" enabled="true" bounds="[0,0][1000,600]">
    <node index="0" class="android.view.View" package="example.app" resource-id="" content-desc="" clickable="false" enabled="true" bounds="[0,0][1000,300]">
      <node index="0" class="android.widget.EditText" package="example.app" resource-id="" content-desc="" hint="mobile text field&#10;Search" clickable="true" enabled="true" focusable="true" bounds="[0,0][1000,300]" />
      <node index="1" class="android.widget.ImageView" package="example.app" resource-id="search.action.icon" content-desc="Clear" clickable="true" enabled="true" focusable="true" bounds="[850,50][950,250]" />
    </node>
    <node index="1" class="android.view.View" package="example.app" resource-id="" content-desc="" clickable="false" enabled="true" bounds="[0,300][1000,600]">
      <node index="0" class="android.widget.EditText" package="example.app" resource-id="" content-desc="" hint="mobile text field&#10;Search again" clickable="true" enabled="true" focusable="true" bounds="[0,300][1000,600]" />
      <node index="1" class="android.widget.ImageView" package="example.app" resource-id="search.action.icon" content-desc="Mic" clickable="true" enabled="true" focusable="true" bounds="[850,350][950,550]" />
    </node>
  </node>
</hierarchy>`;
    const result = normalizeUiAutomatorDump(duplicateXml, {
      deviceId: "emulator-5554",
      width: 1000,
      height: 600,
      capturedAt: "2026-09-14T00:00:00.000Z",
    });
    assert.strictEqual(result.embedded_actions.length, 2);
    assert.strictEqual(result.embedded_actions[0].identifier, "search.action.icon");
    assert.strictEqual(result.embedded_actions[1].identifier, "search.action.icon");
    assert.strictEqual(result.controls.some((control) => control.identifier === "search.action.icon"), false);
    assert.strictEqual(result.summary.duplicate_identifiers, 1);
  });

  const screen = (inner: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hierarchy rotation="0">
  <node index="0" class="android.widget.FrameLayout" package="example.app" resource-id="" content-desc="" clickable="false" enabled="true" bounds="[0,0][800,600]">
${inner}
  </node>
</hierarchy>`;
  const normalize = (inner: string) => normalizeUiAutomatorDump(screen(inner), {
    deviceId: "emulator-5554",
    width: 800,
    height: 600,
    capturedAt: "2026-12-10T00:00:00.000Z",
  });

  // The shape Flutter exports for a pin field wrapped in a tap-anywhere GestureDetector:
  // the identified EditText keeps the tap, and the package's own box row becomes a clickable child.
  test("keeps an input field whose own tap surface is a clickable child", () => {
    for (const filled of ["", "1&#10;2&#10;3&#10;4&#10;5&#10;6"]) {
      const result = normalize(`<node index="0" class="android.widget.EditText" package="example.app" resource-id="login.otp" content-desc="" hint="Verification code" clickable="true" enabled="true" focusable="true" password="false" bounds="[8,8][792,74]">
  <node index="0" class="android.view.View" package="example.app" resource-id="" content-desc="${filled}" clickable="true" long-clickable="true" enabled="true" bounds="[8,16][792,66]" />
</node>`);
      assert.strictEqual(result.summary.input_fields, 1, `filled=${JSON.stringify(filled)}`);
      assert.strictEqual(result.controls.length, 1);
      assert.strictEqual(result.controls[0].type, "input_field");
      assert.strictEqual(result.controls[0].identifier, "login.otp");
      assert.strictEqual(result.controls[0].label, "Verification code");
      assert.deepStrictEqual(result.controls[0].actions, ["tap", "enter_text"]);
      assert.deepStrictEqual(result.embedded_actions, [], "the field's own hit area is not an accessory");
      assert.strictEqual(result.summary.duplicate_identifiers, 0);
    }
  });

  // InputDecoration.suffixIcon is exported as a child of the text field node, not as a sibling.
  test("keeps an input field with a suffix button and lists the button without the field's identifier", () => {
    const result = normalize(`<node index="0" class="android.widget.EditText" package="example.app" resource-id="login.password" content-desc="" hint="Password" clickable="true" enabled="true" focusable="true" password="true" bounds="[0,0][800,56]">
  <node index="0" class="android.widget.Button" package="example.app" resource-id="" content-desc="Show" clickable="true" enabled="true" focusable="true" bounds="[744,4][792,52]" />
</node>`);
    assert.strictEqual(result.summary.input_fields, 1);
    assert.strictEqual(result.controls[0].identifier, "login.password");
    assert.strictEqual(result.controls[0].state.password, true);
    assert.strictEqual(result.embedded_actions.length, 1);
    assert.strictEqual(result.embedded_actions[0].label, "Show");
    assert.strictEqual(result.embedded_actions[0].identifier, null, "the accessory must not borrow the field's identifier");
    assert.strictEqual(result.embedded_actions[0].audit.identifier, "missing");
    assert.strictEqual(result.summary.duplicate_identifiers, 0);
  });

  test("lists a disabled button, merged with its identifier wrapper, as not enabled", () => {
    const result = normalize(`<node index="0" class="android.view.View" package="example.app" resource-id="pay.submit" content-desc="" clickable="false" enabled="true" bounds="[0,200][90,248]">
  <node index="0" class="android.widget.Button" package="example.app" resource-id="" content-desc="Pay" clickable="false" enabled="false" bounds="[0,200][90,248]" />
</node>
<node index="1" class="android.view.View" package="example.app" resource-id="" content-desc="Just text" clickable="false" enabled="true" bounds="[0,300][90,348]" />`);
    assert.strictEqual(result.controls.length, 1, "plain non-clickable views are still not controls");
    const pay = result.controls[0];
    assert.strictEqual(pay.type, "button");
    assert.strictEqual(pay.identifier, "pay.submit");
    assert.strictEqual(pay.label, "Pay");
    assert.strictEqual(pay.state.enabled, false);
    assert.deepStrictEqual(pay.actions, []);
    assert.strictEqual(result.summary.buttons, 1);
  });

  test("reports identifiers that no listed control carries", () => {
    const result = normalize(`<node index="0" class="android.view.View" package="example.app" resource-id="home.balance" content-desc="Balance 120 LYD" clickable="false" enabled="true" bounds="[0,100][800,160]" />
<node index="1" class="android.widget.Button" package="example.app" resource-id="home.balance" content-desc="Refresh" clickable="true" enabled="true" bounds="[0,200][200,260]" />`);
    assert.deepStrictEqual(result.controls.map((control) => control.identifier), ["home.balance"]);
    assert.strictEqual(result.other_identified_nodes.length, 1);
    assert.strictEqual(result.other_identified_nodes[0].identifier, "home.balance");
    assert.strictEqual(result.other_identified_nodes[0].label, "Balance 120 LYD");
    assert.deepStrictEqual(result.other_identified_nodes[0].actions, []);
    assert.strictEqual(result.summary.other_identified_nodes, 1);
    assert.strictEqual(result.summary.duplicate_identifiers, 1, "duplicates are counted across every exported identifier");
  });

  test("resolves an identifier to the control it names, in a uiautomator dump", () => {
    const nodes = resolveRuntimeIdentifiers(screen(`<node index="0" class="android.view.View" package="example.app" resource-id="pay.submit" content-desc="" clickable="false" enabled="true" bounds="[0,200][90,248]">
  <node index="0" class="android.widget.Button" package="example.app" resource-id="" content-desc="Pay" clickable="false" enabled="false" bounds="[0,200][90,248]" />
</node>
<node index="1" class="android.widget.EditText" package="example.app" resource-id="login.otp" hint="Code" clickable="true" enabled="true" bounds="[8,8][792,74]">
  <node index="0" class="android.view.View" package="example.app" resource-id="" clickable="true" enabled="true" bounds="[8,16][792,66]" />
</node>
<node index="2" class="android.view.View" package="example.app" resource-id="home.tabs" clickable="false" enabled="true" bounds="[0,400][800,480]">
  <node index="0" class="android.view.View" package="example.app" resource-id="" content-desc="Home" clickable="true" enabled="true" bounds="[0,400][400,480]" />
  <node index="1" class="android.view.View" package="example.app" resource-id="" content-desc="Cards" clickable="true" enabled="true" bounds="[400,400][800,480]" />
</node>
<node index="3" class="android.view.View" package="example.app" resource-id="home.balance" content-desc="120 LYD" clickable="false" enabled="true" bounds="[0,500][200,540]" />`));
    const byId = new Map(nodes.map((node) => [node.identifier, node]));
    assert.deepStrictEqual([...byId.keys()], ["pay.submit", "login.otp", "home.tabs", "home.balance"]);

    // The wrapper node says enabled="true"; the button inside it is the one that is disabled.
    const pay = byId.get("pay.submit")!;
    assert.strictEqual(pay.role, "wrapper");
    assert.strictEqual(pay.enabled, false);
    assert.strictEqual(pay.className, "android.widget.Button");
    assert.strictEqual(pay.label, "Pay");
    assert.strictEqual(pay.type, "button");

    const otp = byId.get("login.otp")!;
    assert.strictEqual(otp.role, "control");
    assert.strictEqual(otp.type, "input_field");
    assert.strictEqual(otp.enabled, true);

    const tabs = byId.get("home.tabs")!;
    assert.strictEqual(tabs.role, "container");
    assert.strictEqual(tabs.controlsInside, 2);
    assert.strictEqual(tabs.type, null);

    const balance = byId.get("home.balance")!;
    assert.strictEqual(balance.role, "passive");
    assert.strictEqual(balance.controlsInside, 0);
    assert.strictEqual(balance.label, "120 LYD");
  });

  test("resolves identifiers in an Appium page source, where tags are class names", () => {
    const source = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy index="0" class="hierarchy" rotation="0" width="800" height="600">
  <android.widget.FrameLayout index="0" package="example.app" class="android.widget.FrameLayout" resource-id="" clickable="false" enabled="true" bounds="[0,0][800,600]">
    <android.view.View index="0" package="example.app" class="android.view.View" resource-id="login.submit" content-desc="" clickable="false" enabled="true" bounds="[0,100][200,148]">
      <android.widget.Button index="0" package="example.app" class="android.widget.Button" resource-id="" content-desc="Sign in" clickable="true" enabled="true" bounds="[0,100][200,148]" />
    </android.view.View>
    <android.view.View index="1" package="example.app" class="android.view.View" resource-id="login.cancel" content-desc="" clickable="false" enabled="true" bounds="[0,200][200,248]">
      <android.widget.Button index="0" package="example.app" class="android.widget.Button" resource-id="" content-desc="Cancel" clickable="false" enabled="false" bounds="[0,200][200,248]" />
    </android.view.View>
    <android.widget.EditText index="2" package="example.app" class="android.widget.EditText" resource-id="login.phone" text="" hint="Phone" clickable="true" enabled="true" bounds="[0,300][800,360]" />
  </android.widget.FrameLayout>
</hierarchy>`;
    const nodes = resolveRuntimeIdentifiers(source);
    assert.deepStrictEqual(
      nodes.map((node) => [node.identifier, node.role, node.enabled, node.clickable, node.label]),
      [
        ["login.submit", "wrapper", true, true, "Sign in"],
        ["login.cancel", "wrapper", false, false, "Cancel"],
        ["login.phone", "control", true, true, "Phone"],
      ],
    );
    assert.deepStrictEqual(resolveRuntimeIdentifiers("not xml"), []);
  });

  test("a tappable tile stays a control when it contains a disabled button", () => {
    const tile = (id: string) => `<node index="0" class="android.view.View" package="example.app" resource-id="${id}" content-desc="Order 12" clickable="true" enabled="true" bounds="[0,100][800,400]">
  <node index="0" class="android.widget.Button" package="example.app" resource-id="" content-desc="Cancel" clickable="false" enabled="false" bounds="[600,200][780,260]" />
</node>`;
    const identified = normalize(tile("order.tile"));
    assert.deepStrictEqual(identified.controls.map((control) => [control.identifier, control.label, control.state.enabled]), [
      ["order.tile", "Order 12", true],
      [null, "Cancel", false],
    ]);
    assert.deepStrictEqual(identified.other_identified_nodes, []);
    assert.strictEqual(identified.summary.duplicate_identifiers, 0);
    assert.strictEqual(normalize(tile("")).summary.without_identifier, 2, "an unidentified tile is still reported");

    const [resolved] = resolveRuntimeIdentifiers(screen(tile("order.tile")));
    assert.strictEqual(resolved.role, "control");
    assert.strictEqual(resolved.enabled, true);

    // The disabled button fills the tile: it still does not borrow the tile's identifier.
    const filled = normalize(tile("order.tile").replace("[600,200][780,260]", "[0,100][800,400]"));
    assert.deepStrictEqual(filled.controls.map((control) => control.identifier), ["order.tile", null]);
    assert.strictEqual(filled.summary.duplicate_identifiers, 0);
  });

  test("discovers adb in standard Windows, macOS, and Linux locations", () => {
    const windows = buildAdbCandidates(undefined, "win32", {
      LOCALAPPDATA: "C:\\Users\\tester\\AppData\\Local",
      USERPROFILE: "C:\\Users\\tester",
    }, "C:\\Users\\tester");
    const mac = buildAdbCandidates(undefined, "darwin", {}, "/Users/tester");
    const linux = buildAdbCandidates(undefined, "linux", {}, "/home/tester");

    assert.ok(windows.includes("C:\\Users\\tester\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe"));
    assert.ok(windows.includes("adb.exe"));
    assert.ok(mac.includes("/Users/tester/Library/Android/sdk/platform-tools/adb"));
    assert.ok(mac.includes("adb"));
    assert.ok(linux.includes("/home/tester/Android/Sdk/platform-tools/adb"));
    assert.ok(linux.includes("adb"));
  });
});
