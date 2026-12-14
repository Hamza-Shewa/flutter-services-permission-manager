import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { buildSemanticsImplementationPrompt, flattenInteractiveFindings, scanInteractives } from "../../features/semantics/index.js";
import type { InteractiveFinding, InteractiveScanResult } from "../../features/semantics/types.js";

suite("Semantics scanner: only real controls are missing an identifier", () => {
  const fixture = path.resolve(__dirname, "../../../src/test/fixtures/semantics_claims_project");
  let scan: InteractiveScanResult;
  let findings: InteractiveFinding[];

  suiteSetup(async () => {
    scan = await scanInteractives(fixture);
    findings = flattenInteractiveFindings(scan);
  });

  const inFile = (file: string, widgetType?: string) =>
    findings.filter((finding) => finding.source.path.endsWith(`/${file}`) && (!widgetType || finding.widgetType === widgetType));
  const one = (file: string, widgetType: string): InteractiveFinding => {
    const matches = inFile(file, widgetType);
    assert.strictEqual(matches.length, 1, `expected one ${widgetType} finding in ${file}, got ${matches.length}`);
    return matches[0];
  };
  const lines = (list: InteractiveFinding[]) => list.map((finding) => finding.source.line);
  const lineOf = (file: string, text: string): number => {
    const source = fs.readFileSync(path.join(fixture, "lib", "claims", file), "utf8") as string;
    const index = source.split("\n").findIndex((line) => line.includes(text));
    assert.ok(index >= 0, `${text} not found in ${file}`);
    return index + 1;
  };
  const at = (file: string, text: string): InteractiveFinding => {
    const line = lineOf(file, text);
    const matches = inFile(file).filter((finding) => finding.source.line === line);
    assert.strictEqual(matches.length, 1, `expected one finding at ${file}:${line} (${text}), got ${matches.length}`);
    return matches[0];
  };
  const noneAt = (file: string, text: string) => {
    const line = lineOf(file, text);
    assert.deepStrictEqual(inFile(file).filter((finding) => finding.source.line === line).map((finding) => finding.widgetType), [], `${file}:${line} (${text})`);
  };

  test("a static call such as ElevatedButton.styleFrom is not a button", () => {
    assert.deepStrictEqual(lines(inFile("style_calls.dart")), [
      lineOf("style_calls.dart", "child: ElevatedButton("),
      lineOf("style_calls.dart", "ElevatedButton.icon("),
    ]);
    assert.strictEqual(at("style_calls.dart", "child: ElevatedButton(").automation, "present");
    assert.strictEqual(at("style_calls.dart", "ElevatedButton.icon(").automation, "missing");
  });

  test("widgets that cannot be operated are not controls", () => {
    assert.deepStrictEqual(lines(inFile("inert.dart")), [
      lineOf("inert.dart", "Text('Open')"),
      lineOf("inert.dart", "Slider("),
      lineOf("inert.dart", "onLongPress: () => Navigator.of(context).pop(),") - 2,
      lineOf("inert.dart", "FocusScope.of(context).unfocus();") - 2,
    ]);
    noneAt("inert.dart", "Text('Balance')");
    noneAt("inert.dart", "TextField(enabled: false)");
    noneAt("inert.dart", "MobileTextField(enabled: false");
    // What `enabled` means to a project widget is its own business: this one still opens a picker.
    assert.strictEqual(at("self_identified_page.dart", "claims.checkout.date").automation, "present");
    noneAt("inert.dart", "IgnorePointer(");
    noneAt("inert.dart", "excludeFromSemantics: true");
  });

  test("a control merged into its tap surface is counted once", () => {
    assert.deepStrictEqual(inFile("merged.dart", "Checkbox"), []);
    const terms = findings.filter((finding) => finding.owner?.className === "TermsRow");
    assert.deepStrictEqual(terms.map((finding) => finding.widgetType), ["InkWell"]);
    assert.strictEqual(terms[0].automation, "present");
  });

  test("an identifier on the direct child of a tap surface identifies the surface", () => {
    const merchant = findings.filter((finding) => finding.owner?.className === "MerchantRow");
    assert.deepStrictEqual(merchant.map((finding) => finding.widgetType), ["InkWell"]);
    assert.strictEqual(merchant[0].automation, "present");
    assert.strictEqual(merchant[0].semantics.identifierExpression, "'claims.merchant.row'");
  });

  test("a field under AbsorbPointer is display only and its tap surface is the control", () => {
    const year = findings.filter((finding) => finding.owner?.className === "YearField");
    assert.deepStrictEqual(year.map((finding) => finding.widgetType), ["GestureDetector"]);
    assert.strictEqual(year[0].automation, "missing");
  });

  test("segmented controls and calendar pickers are listed", () => {
    assert.strictEqual(at("merged.dart", "CupertinoSlidingSegmentedControl<int>(").kind, "selection");
    assert.strictEqual(at("merged.dart", "CalendarDatePicker(").kind, "selection");
  });

  test("a project widget with an optional tap handler is a control only where it gets one", () => {
    const page = "optional_tap_page.dart";
    noneAt(page, "Text('passive')");
    noneAt(page, "Text('clip')");
    noneAt(page, "Text('info')");
    noneAt(page, "Text('never')");
    assert.strictEqual(at(page, "claims.boxes.open").automation, "present");
    const untagged = at(page, "Text('untagged')");
    assert.strictEqual(untagged.widgetType, "RoundedBox");
    assert.strictEqual(untagged.automation, "missing");
    assert.strictEqual(untagged.remediation, "pass-contract");
    assert.strictEqual(at(page, "Text('closable')").widgetType, "InfoCard");
    // A field is a control whether or not the tap surface around it gets a handler.
    const note = at(page, "claims.boxes.note");
    assert.strictEqual(note.widgetType, "TapField");
    assert.strictEqual(note.automation, "present");
    assert.strictEqual(at("optional_tap.dart", "return InkWell(").activatedBy, undefined);
    // The flag box with its flag on is one more; the one with `tappable: false` is not there.
    assert.strictEqual(at(page, "claims.boxes.flag").widgetType, "FlagBox");
    noneAt(page, "Text('plain')");
    assert.strictEqual(inFile(page).length, 5);

    // Inside the definitions: decoration-only calls are no controls either, and the widget says what switches it on.
    assert.deepStrictEqual(findings.filter((finding) => finding.owner?.className === "ClippedBox"), []);
    const surface = at("optional_tap.dart", "final box = GestureDetector(");
    assert.deepStrictEqual(surface.activatedBy, ["onTap"]);
    assert.deepStrictEqual(at("optional_tap.dart", "return TapBox(").activatedBy, ["onPressed"]);
    assert.deepStrictEqual(at("optional_tap.dart", "if (showClose) IconButton(").activatedBy, ["showClose"]);
  });

  test("a Semantics that wraps a local variable owns the control assigned to it", () => {
    const surface = at("optional_tap.dart", "final box = GestureDetector(");
    assert.strictEqual(surface.semantics.identifierExpression, "semanticsIdentifier");
    assert.ok(surface.semantics.wrapper, "the Semantics around `box` is the wrapper");
    assert.strictEqual(surface.automation, "present");
  });

  test("a reused widget that identifies its own control covers its call sites", () => {
    const page = "self_identified_page.dart";
    for (const label of ["'from'", "'to'"]) {
      const field = at(page, `AmountField(label: ${label})`);
      assert.strictEqual(field.automation, "present", label);
      assert.strictEqual(field.semantics.identifiedBy, "definition", label);
      assert.strictEqual(field.remediation, "reuse-wrapper", label);
    }
    // Two alternatives of one `if` never exist together, so the shared literal is fine there.
    const receipt = inFile(page, "ConfirmButton").filter((finding) => finding.owner?.className === "ReceiptPage");
    assert.deepStrictEqual(receipt.map((finding) => finding.automation), ["present", "present"]);
    assert.deepStrictEqual(receipt.map((finding) => finding.semantics.identifiedBy), ["definition", "definition"]);

    const summary = scan.widgets.find((widget) => widget.className === "AmountField");
    assert.ok(summary, "AmountField is used from several files");
    assert.strictEqual(summary.identifiedInside, true);
    assert.deepStrictEqual(summary.requiredParamsToAdd, []);
    assert.strictEqual(summary.callSitesMissing, 0);
    // The widgets of the fixture that are still asked for a parameter: the boxes of optional_tap.dart, for a label.
    const open = scan.widgets.filter((widget) => !widget.identifiedInside && (widget.requiredParamsToAdd.length > 0 || widget.contract.status !== "complete"));
    assert.deepStrictEqual(open.map((widget) => widget.className).sort(), ["FlagBox", "InfoCard", "RoundedBox", "TapBox", "TapField"]);
    assert.strictEqual(scan.totals.sharedWidgetsMissingContract, open.length);
  });

  test("one literal identifier on several controls is a duplicate", () => {
    const page = "self_identified_page.dart";
    const checkout = inFile(page, "ConfirmButton").filter((finding) => finding.owner?.className === "CheckoutPage");
    assert.deepStrictEqual(checkout.map((finding) => finding.automation), ["duplicate", "duplicate"]);
    assert.deepStrictEqual(checkout.map((finding) => finding.duplicateReason), ["side-by-side", "side-by-side"]);

    const perRow = at(page, "itemBuilder: (context, index) => ConfirmButton(");
    assert.strictEqual(perRow.automation, "duplicate");
    assert.strictEqual(perRow.duplicateReason, "built-per-item");
    assert.strictEqual(perRow.repeatedBy, "itemBuilder");

    const tab = at(page, "child: GestureDetector(onTap: () {}, child: Text('$index'))");
    assert.strictEqual(tab.automation, "duplicate");
    assert.strictEqual(tab.duplicateReason, "built-per-item");
    assert.strictEqual(tab.repeatedBy, "List.generate");

    // Telling the instances apart takes a parameter of the widget, so the fix is in its definition.
    assert.strictEqual(perRow.remediation, "shared-widget");
    const summary = scan.widgets.find((widget) => widget.className === "ConfirmButton");
    assert.strictEqual(one("receipt_footer.dart", "ConfirmButton").automation, "present");
    assert.strictEqual(summary?.identifiedInside, true);
    assert.strictEqual(summary?.callSitesMissing, 4);
    assert.deepStrictEqual(summary?.requiredParamsToAdd, ["required String semanticsIdentifier"]);

    // An identifier that includes the item is different on every control.
    const chip = at(page, "child: ChoiceChip(");
    assert.strictEqual(chip.automation, "dynamic");
    assert.strictEqual(chip.duplicateReason, undefined);
  });

  test("instances that are never on screen together do not share an identifier", () => {
    const file = "not_repeated.dart";
    const pages = inFile(file, "ConfirmButton").filter((finding) => finding.owner?.className === "PagerPage");
    assert.deepStrictEqual(pages.map((finding) => finding.automation), ["present", "present"]);
    const first = at(file, "return ConfirmButton(onPressed: () {});");
    assert.strictEqual(first.automation, "present", "only the item with index 0 builds it");
    assert.strictEqual(first.repeatedBy, undefined);
    const rest = at(file, "index == 0 ? const Text('header') : ConfirmButton(");
    assert.strictEqual(rest.automation, "duplicate", "every item but the first builds it");
    assert.strictEqual(rest.repeatedBy, "itemBuilder");
  });

  test("a widget that calls its own constructor is one control, and its named constructors count", () => {
    const file = "review_cases.dart";
    assert.strictEqual(at(file, "child: BackIcon(onTap: () {}),").automation, "present");
    assert.strictEqual(at(file, "BackIcon.pop(context),").automation, "missing", "the factory passes a handler");
    noneAt(file, "const BackIcon(),");
    assert.strictEqual(at(file, "const ExitIcon.app(),").automation, "missing", "the named constructor sets the handler");
    noneAt(file, "factory BackIcon.pop(BuildContext context) => BackIcon(");
    assert.ok(!scan.composites.some((widget) => widget.className === "BackIcon"));
  });

  test("a state field named like a parameter does not switch the widget off", () => {
    const file = "review_cases.dart";
    assert.strictEqual(at(file, "if (visible) IconButton(").activatedBy, undefined);
    assert.strictEqual(at(file, "const NoticeBanner(),").automation, "missing");
  });

  test("one identifier parameter on two controls built together is a duplicate", () => {
    const buttons = findings.filter((finding) => finding.owner?.className === "QuantityStepper");
    assert.deepStrictEqual(buttons.map((finding) => finding.automation), ["duplicate", "duplicate"]);
    assert.deepStrictEqual(buttons.map((finding) => finding.duplicateReason), ["side-by-side", "side-by-side"]);
    // Two controls, so the widget is not one control: its call site is no finding of its own.
    noneAt("review_cases.dart", "QuantityStepper(semanticsIdentifier: 'claims.review.quantity'");
  });

  test("a surface on top of a stack is a control; menu entries, cross-fade children and a picked item are built once", () => {
    const file = "review_cases.dart";
    assert.strictEqual(at(file, "Positioned.fill(child: InkWell(onTap: () => showAboutDialog").automation, "missing");
    const share = at(file, "child: ListTile(onTap: () {}, title: const Text('Share')),");
    assert.strictEqual(share.automation, "present");
    assert.strictEqual(share.repeatedBy, undefined);
    // Two in a cross-fade, two under `if (saved)` and `if (!saved)`.
    assert.deepStrictEqual(inFile(file, "SaveButton").map((finding) => finding.automation), ["present", "present", "present", "present"]);
    const tab = at(file, "child: InkWell(onTap: () {}, child: Text(tab)),");
    assert.strictEqual(tab.automation, "present");
    assert.strictEqual(tab.repeatedBy, undefined);
  });

  test("widgets that build each other settle, with a note, and stay listed", () => {
    const file = "review_cases.dart";
    assert.ok(at(file, "const TreeBranch(depth: 2),"));
    assert.ok(at(file, "InkWell(onTap: () {}, child: Text('$depth')),"));
    const notes = scan.diagnostics.filter((entry) => /build each other/.test(entry.message));
    assert.deepStrictEqual(notes.map((entry) => `${entry.severity} ${entry.message.split(" ")[0]}`).sort(), ["warning TreeBranch", "warning TreeLeaf"]);
  });

  test("one literal reaches two controls through different wrapper widgets built together", () => {
    const file = "layers.dart";
    for (const call of [at(file, "const CarSelect(),"), at(file, "const ColourSelect(),")]) {
      assert.strictEqual(call.automation, "duplicate", call.widgetType);
      assert.strictEqual(call.duplicateReason, "side-by-side");
      assert.strictEqual(call.semantics.identifiedBy, "definition");
    }
    // Each wrapper builds the picker once.
    assert.deepStrictEqual(inFile(file, "ReferencePicker").map((finding) => finding.automation), ["present", "present"]);
  });

  test("a widget built only to call a method on it is not on screen", () => {
    assert.strictEqual(at("layers.dart", "const FilterSheet()._open(context)").widgetType, "TextButton");
  });

  test("a builder that gets the index builds per item; what a row opens on tap is built once", () => {
    const file = "layers.dart";
    const row = at(file, "child: InkWell(onTap: () {}, child: Text(names[index])),");
    assert.strictEqual(row.automation, "duplicate");
    assert.strictEqual(row.duplicateReason, "built-per-item");
    const confirm = at(file, "child: TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('OK')),");
    assert.strictEqual(confirm.automation, "present");
    assert.strictEqual(confirm.repeatedBy, undefined);
    assert.strictEqual(at(file, "itemBuilder: (context, index) => InkWell(").repeatedBy, "itemBuilder");
    const selected = at(file, "child: InkWell(onTap: () {}, child: Text('$index')),");
    assert.strictEqual(selected.automation, "present", "a plain builder: is not a per-item builder");
    assert.strictEqual(selected.repeatedBy, undefined);
  });

  test("the prompt says what done means before anything else and names the scan's leads", () => {
    const prompt = buildSemanticsImplementationPrompt(scan);
    const order = ["What done means", "Current static inventory", "How to read a finding", "Five questions before you edit for any control", "Phase 3 - Everything else", "Identifier rules", "Node rules", "Phase 4 - Verify", "Check your change against the mistakes made before", "Report"]
      .map((heading) => prompt.indexOf(`\n${heading}`));
    assert.ok(order.every((position) => position >= 0), `every section is there: ${order}`);
    assert.deepStrictEqual([...order].sort((left, right) => left - right), order, "in this order");
    assert.ok(prompt.includes("Done is not \"the counters are zero\""));

    // Every control reported missing is named with its line and where the fix belongs.
    const missing = findings.filter((finding) => finding.automation === "missing");
    assert.ok(prompt.includes(`Controls reported without an identifier (${missing.length})`));
    const listed = missing.slice(0, 40);
    for (const finding of listed) {
      assert.ok(prompt.includes(`- ${finding.source.path}:${finding.source.line} ${finding.widgetType} [${finding.remediation}]`), `${finding.source.path}:${finding.source.line}`);
    }
    if (missing.length > 40) {
      assert.ok(prompt.includes(`(+${missing.length - 40} more: scan_interactives, automation "missing")`));
    }
    // A widget that is a control only with a handler says so on its line.
    const optional = missing.find((finding) => (finding.activatedBy?.length ?? 0) > 0);
    assert.ok(optional, "the fixture has a control that depends on a handler");
    const line = prompt.split("\n").find((text) => text.startsWith(`- ${optional!.source.path}:${optional!.source.line} `));
    assert.ok(line?.includes(`control only with ${optional!.activatedBy!.join(", ")}`), line);
  });

  test("the prompt lists shared identifiers by reason, with the place that repeats them", () => {
    const prompt = buildSemanticsImplementationPrompt(scan);
    const duplicates = findings.filter((finding) => finding.automation === "duplicate");
    assert.ok(duplicates.length > 0);
    assert.ok(prompt.includes(`Identifiers shared by several controls (${duplicates.length})`));
    for (const reason of ["built-per-item", "side-by-side"] as const) {
      const count = duplicates.filter((finding) => finding.duplicateReason === reason).length;
      assert.ok(count > 0, `the fixture has a ${reason} duplicate`);
      assert.ok(prompt.includes(`\n${reason} (${count}): `), reason);
    }
    // A reason nothing has is not printed.
    assert.strictEqual(duplicates.filter((finding) => finding.duplicateReason === "same-literal").length, 0);
    assert.ok(!prompt.includes("\nsame-literal ("));
    const elsewhere = duplicates.find((finding) => finding.repeatedAt);
    assert.ok(elsewhere, "the fixture has a control repeated by a call in another place");
    assert.ok(prompt.includes(`(${elsewhere!.repeatedBy} at ${elsewhere!.repeatedAt!.path}:${elsewhere!.repeatedAt!.line})`));
  });

  test("the prompt does not send the agent the wrong way", () => {
    const prompt = buildSemanticsImplementationPrompt(scan);
    // A surface that is the only way to operate a field stays in semantics.
    assert.ok(prompt.includes("When the surface is the only way to operate the field"));
    // A control whose parts each need an identifier is not offered as one thing to wrap.
    const segmented = prompt.split("\n").find((line) => line.startsWith("- ") && line.includes(" CupertinoSlidingSegmentedControl ["));
    assert.ok(segmented?.includes("identify each segment or destination, not the whole control"), segmented);
    // A flag switches a control on as well as a handler does.
    assert.ok(prompt.includes("assert(!<flag> || semanticsIdentifier != null)"));
    // A fixed set written in code has no ids to interpolate.
    assert.ok(prompt.includes("A fixed set written in code"));
    // The runtime tools need a session, and a consequential tap asks first.
    assert.ok(prompt.includes("start_android_session"));
    assert.ok(prompt.includes("sessionId"));
    assert.ok(prompt.includes("confirmation_required"));
    assert.ok(prompt.includes("end_android_session"));
    // A widget that already takes an identifier is not told to add a prefix parameter.
    assert.ok(prompt.includes("A widget that already takes one identifier parameter keeps it"));
  });

  test("the prompt does not ask for edits that change nothing or break existing tests", () => {
    const prompt = buildSemanticsImplementationPrompt(scan);
    // Flutter's Semantics already takes the ambient Directionality when it has a label or hint,
    // so the prompt must not have the agent write it on every node.
    assert.ok(!prompt.includes("textDirection: Directionality.of(context)"));
    assert.ok(prompt.includes("Do not add textDirection"));
    // A renamed or removed identifier is checked against its consumers and shipped on its own.
    assert.ok(prompt.includes("Rename table"));
    assert.ok(prompt.includes("old identifier | new identifier | file:line | consumers checked"));
    assert.ok(prompt.includes("in their own commit or pull request"));
    // Interpolated ids stay lowercase, never empty, and keep each id in its own dotted word.
    assert.ok(prompt.includes(".toLowerCase().replaceAll(RegExp(r'[^a-z0-9_]'), '_')"));
    assert.ok(prompt.includes("never Key.toString()"));
    // Protection lives in the rename table and the tests, not in comments.
    assert.ok(prompt.includes("Do not add comments to existing code"));
  });

  test("a long list of shared identifiers still shows rows of every reason", () => {
    const many = JSON.parse(JSON.stringify(scan)) as InteractiveScanResult;
    const all = flattenInteractiveFindings(many);
    all.forEach((finding, position) => {
      if (position < 60) {
        finding.automation = "duplicate";
        finding.duplicateReason = position < 54 ? "built-per-item" : "side-by-side";
      } else if (finding.automation === "duplicate") {
        finding.automation = "present";
      }
    });
    const lines = buildSemanticsImplementationPrompt(many).split("\n");
    const rowsAfter = (heading: string) => {
      const start = lines.findIndex((line) => line.startsWith(heading));
      const end = lines.findIndex((line, position) => position > start && !line.startsWith("- "));
      return lines.slice(start + 1, end);
    };
    assert.strictEqual(rowsAfter("side-by-side (6): ").length, 6, "the small group is shown whole");
    const perItem = rowsAfter("built-per-item (54): ");
    assert.ok(perItem.length >= 20 && perItem.length < 54, `the large group is cut: ${perItem.length}`);
    assert.ok(lines.includes(`(+${54 - perItem.length} more: scan_interactives, duplicateReason "built-per-item")`));
  });

  test("the prompt resolves required against optional identifiers and names by purpose", () => {
    const prompt = buildSemanticsImplementationPrompt(scan);
    assert.ok(prompt.includes("String? semanticsIdentifier instead, when the table says \"control only with: <parameter>\""));
    assert.ok(prompt.includes("assert(<parameter> == null || semanticsIdentifier != null)"));
    assert.ok(!prompt.includes("always required"), "no rule that contradicts the optional case");
    assert.ok(!prompt.includes("Keep the parameters required everywhere"));
    const table = prompt.split("\n").filter((text) => /^L\d+ \| /.test(text));
    assert.ok(table.some((text) => text.includes(" | control only with: ")), "the table marks optional-tap widgets");
    assert.ok(table.some((text) => text.includes("writes its own identifier")), "and widgets that tag themselves");
    assert.ok(prompt.includes("they never name the widget class or the callback"));
    assert.ok(prompt.includes("Keep a valid existing identifier exactly as it is"));
    assert.ok(prompt.includes("An enum or type value is stable but not unique"));
    for (const tool of ["inspect_runtime_ui", "assert_interactive_state", "tap_interactive", "enter_interactive_text"]) {
      assert.ok(prompt.includes(tool), tool);
    }
    assert.ok(prompt.includes("Never operate by coordinates"));
  });

  test("an identifier on a list does not identify its rows", () => {
    const row = at("self_identified_page.dart", "ListTile(title: Text(names[index])");
    assert.strictEqual(row.automation, "missing");
    assert.strictEqual(row.semantics.identifierExpression, undefined);
  });

  test("a widget whose controls carry literal identifiers is a container, not a control that needs a prefix", () => {
    const page = "self_identified_page.dart";
    assert.deepStrictEqual(inFile(page, "ChoiceDialog"), []);
    assert.deepStrictEqual(inFile(page, "HalfDialog"), []);
    const composites = scan.composites.map((widget) => widget.className);
    assert.ok(!composites.includes("ChoiceDialog"), composites.join(", "));
    assert.ok(!composites.includes("HalfDialog"), composites.join(", "));

    // The one control HalfDialog forgot is an ordinary missing control.
    const forgotten = at("self_identified.dart", "OutlinedButton(onPressed: () {}, child: const Text('Cancel'))");
    assert.strictEqual(forgotten.automation, "missing");
    assert.strictEqual(forgotten.role, "sdk");
    assert.strictEqual(forgotten.remediation, "wrap");

    // Nothing identifies PlainPair's controls, so that one still needs a prefix at each call site.
    assert.ok(composites.includes("PlainPair"), composites.join(", "));
    assert.deepStrictEqual(inFile(page, "PlainPair").map((finding) => finding.automation), ["missing", "missing"]);
  });

  test("identifier parameters under their own names are a contract", () => {
    const calls = inFile("self_identified_page.dart", "ActionPair");
    assert.deepStrictEqual(calls.map((finding) => finding.automation), ["present", "present"]);
    const summary = scan.composites.find((widget) => widget.className === "ActionPair");
    assert.deepStrictEqual(summary?.requiredParamsToAdd, []);
    const roots = findings.filter((finding) => finding.owner?.className === "ActionPair");
    assert.deepStrictEqual(roots.map((finding) => finding.automation), ["present", "present"]);
  });

  test("a literal handed to a widget once per item is shared only when the widget hands it on unchanged", () => {
    const derived = at("derived_page.dart", "MenuRow(title: name");
    assert.strictEqual(derived.automation, "present");
    assert.strictEqual(derived.duplicateReason, undefined);
    const plain = at("derived_page.dart", "PlainRow(title: name");
    assert.strictEqual(plain.automation, "duplicate");
    assert.strictEqual(plain.duplicateReason, "built-per-item");
    assert.strictEqual(plain.repeatedBy, "map");
  });

  test("a widget with one identifier parameter per control is identified by whichever it is given", () => {
    const calls = inFile("derived_page.dart", "SplitButtons");
    // The call that passes no handler builds no button and is not listed.
    assert.deepStrictEqual(calls.map((finding) => finding.automation), ["present", "present"]);
    assert.strictEqual(calls[0].semantics.identifierExpression, "'claims.menu.cancel'");
    assert.strictEqual(calls[1].semantics.identifierExpression, "'claims.other.ok'");
    assert.deepStrictEqual(scan.composites.find((widget) => widget.className === "SplitButtons")?.activatedBy, ["onPrimary", "onSecondary"]);
  });

  test("a barrier without a child and a strip of self-identified buttons are not controls", () => {
    noneAt("derived_page.dart", "behavior: HitTestBehavior.translucent,");
    const filter = inFile("derived_page.dart", "GestureDetector");
    assert.deepStrictEqual(filter.map((finding) => finding.semantics.identifierExpression), ["'claims.menu.filter'"]);
    assert.strictEqual(filter[0].automation, "present");
    assert.deepStrictEqual(inFile("derived_page.dart", "TabStrip"), []);
    assert.ok(!scan.composites.some((widget) => widget.className === "TabStrip"));
    const buttons = inFile("derived.dart", "TabButton");
    assert.deepStrictEqual(buttons.map((finding) => finding.automation), ["present", "present"]);
    assert.deepStrictEqual(buttons.map((finding) => finding.semantics.identifiedBy), ["definition", "definition"]);
  });

  test("two builds that hand on one identifier parameter are one control, not a widget that needs a prefix", () => {
    assert.ok(!scan.composites.some((widget) => widget.className === "VariantButton"));
    const calls = inFile("variants.dart", "VariantButton");
    assert.deepStrictEqual(calls.map((finding) => finding.automation), ["present", "present"]);
    assert.deepStrictEqual(calls.map((finding) => finding.remediation), ["pass-contract", "pass-contract"]);
    const builds = findings.filter((finding) => finding.owner?.className === "VariantButton");
    assert.deepStrictEqual(builds.map((finding) => finding.automation), ["present", "present"]);
  });

  test("a package class is not mistaken for the project class of the same name", () => {
    const call = inFile("package_list_page.dart", "AppList");
    assert.deepStrictEqual(call.filter((finding) => finding.resolved), []);
    assert.deepStrictEqual(call.filter((finding) => finding.automation === "missing"), []);
    // Where the project class is imported it still resolves, and its call sites pass the prefix.
    const own = inFile("app_list_pages.dart", "AppList");
    assert.deepStrictEqual(own.map((finding) => finding.resolved?.path), ["lib/claims/app_list.dart", "lib/claims/app_list.dart"]);
    assert.deepStrictEqual(own.map((finding) => finding.remediation), ["pass-contract", "pass-contract"]);
  });

  test("a widget that is a control only where it is given a handler is not asked for a required identifier", () => {
    const identifierAdvice = (className: string) => {
      const summary = scan.widgets.find((widget) => widget.className === className);
      assert.ok(summary, `${className} has no summary`);
      return { activatedBy: summary.activatedBy, add: summary.requiredParamsToAdd.filter((entry) => /identifier/i.test(entry)) };
    };
    // An optional parameter is right for these: a call without the handler has nothing to name.
    assert.deepStrictEqual(identifierAdvice("RoundedBox"), { activatedBy: ["onPressed"], add: [] });
    assert.deepStrictEqual(identifierAdvice("TapBox"), { activatedBy: ["onTap"], add: [] });
    // No parameter yet: an optional one.
    assert.deepStrictEqual(identifierAdvice("InfoCard"), { activatedBy: ["showClose"], add: ["String? semanticsIdentifier"] });
    // A widget that is always a control is still asked for a required one.
    assert.deepStrictEqual(identifierAdvice("ConfirmButton"), { activatedBy: undefined, add: ["required String semanticsIdentifier"] });
    // A required flag may still be false, so the identifier of what it switches on stays optional.
    assert.deepStrictEqual(identifierAdvice("FlagBox"), { activatedBy: ["tappable"], add: ["String? semanticsIdentifier"] });
    // A name is asked of an optional control as an optional parameter too: the plain variant has nothing to name.
    const labelAdvice = (className: string) =>
      scan.widgets.find((widget) => widget.className === className)!.requiredParamsToAdd.filter((entry) => /label/i.test(entry));
    assert.deepStrictEqual(labelAdvice("InfoCard"), ["String? semanticsLabel"]);
    assert.deepStrictEqual(labelAdvice("RoundedBox"), ["String? semanticsLabel"]);
  });

  test("a comment above a call is not read as part of its name", () => {
    const file = "picker_dialog.dart";
    const afterStop = at(file, "TextButton(onPressed: () => showPicker(context), child: const Text('Legacy picker')),");
    assert.deepStrictEqual([afterStop.widgetType, afterStop.source.column], ["TextButton", 9]);
    const afterConst = at(file, "IconButton(onPressed: () {}, icon: const Icon(Icons.today)),");
    assert.deepStrictEqual([afterConst.widgetType, afterConst.source.column], ["IconButton", 9]);
    noneAt(file, "kept for old.");
    noneAt(file, "// Nor is one that ends in const");
  });

  test("map of an optional value builds one widget, map of a list one per item", () => {
    const file = "not_repeated.dart";
    const optional = at(file, "child: TextButton(onPressed: () {}, child: Text('Edit $value')),");
    assert.deepStrictEqual([optional.automation, optional.repeatedBy], ["present", undefined]);
    for (const text of ["child: TextButton(onPressed: () {}, child: Text('Use $alias')),", "child: TextButton(onPressed: () {}, child: Text('Remove $alias')),"]) {
      const perItem = at(file, text);
      assert.deepStrictEqual([perItem.automation, perItem.duplicateReason, perItem.repeatedBy], ["duplicate", "built-per-item", "map"], text);
    }
  });

  test("a switched-off field that has an identifier stays listed", () => {
    const file = "switched_off.dart";
    assert.deepStrictEqual(lines(inFile(file)), [
      lineOf(file, "maxLines: 1"),
      lineOf(file, "hintText: 'IBAN'"),
      lineOf(file, "hintText: 'Branch'"),
      lineOf(file, "IconButton(onPressed: () {}, icon: const Icon(Icons.copy)),"),
    ]);
    for (const [text, identifier] of [["maxLines: 1", "'claims.read_only.account'"], ["hintText: 'IBAN'", "'claims.read_only.iban'"], ["hintText: 'Branch'", "'claims.read_only.branch'"]]) {
      const field = at(file, text);
      assert.strictEqual(field.automation, "present", text);
      assert.strictEqual(field.semantics.identifierExpression, identifier, text);
      assert.strictEqual(field.enabled, "disabled", text);
    }
    const copy = at(file, "IconButton(onPressed: () {}, icon: const Icon(Icons.copy)),");
    assert.deepStrictEqual([copy.automation, copy.semantics.identifierExpression, copy.enabled], ["present", "'claims.read_only.copy'", "enabled"]);
  });

  test("a widget with one control of its own that builds a widget with more is no single control", () => {
    const file = "picker_dialog.dart";
    noneAt(file, "final Widget dialog = PickerDialog(onPicked: (_) {});");
    assert.deepStrictEqual(inFile(file).filter((finding) => finding.automation === "missing").map((finding) => finding.source.line), [
      lineOf(file, "CalendarDatePicker("),
      lineOf(file, "TextButton(onPressed: onCancel, child: const Text('Cancel')),"),
      lineOf(file, "TextButton(onPressed: onConfirm, child: const Text('Confirm')),"),
      // The two plain buttons of the toolbar (see the test about comments).
      lineOf(file, "child: const Text('Legacy picker')),"),
      lineOf(file, "IconButton(onPressed: () {}, icon: const Icon(Icons.today)),"),
    ]);
    // What a control shows from its handler is not part of it.
    const more = at(file, "Semantics(identifier: 'claims.picker.more', child: const MoreButton()),");
    assert.deepStrictEqual([more.widgetType, more.automation], ["MoreButton", "present"]);
    // An identifier parameter makes the widget one control for its callers, whatever else it builds.
    const named = at(file, "const NamedPicker(semanticsIdentifier: 'claims.picker.named'),");
    assert.deepStrictEqual([named.widgetType, named.automation], ["NamedPicker", "present"]);
    // Buttons behind a flag that this caller leaves off do not make the card a container.
    const card = at(file, "Semantics(identifier: 'claims.picker.card', child: const CompactCard()),");
    assert.deepStrictEqual([card.widgetType, card.automation], ["CompactCard", "present"]);
  });

  test("two calls built together that give a widget the same values for its identifier are duplicates", () => {
    const file = "same_value.dart";
    const duplicate = (text: string) => {
      const call = at(file, text);
      assert.strictEqual(call.automation, "duplicate", text);
      assert.strictEqual(call.duplicateReason, "side-by-side", text);
      assert.strictEqual(call.semantics.identifiedBy, "definition", text);
    };
    const present = (text: string) => {
      const call = at(file, text);
      assert.strictEqual(call.automation, "present", text);
      assert.strictEqual(call.duplicateReason, undefined, text);
    };
    duplicate("title: 'Replace card'),");
    duplicate("title: 'Replace card again'),");
    // One of the two under an `if` with nothing else: whenever it is built, the other is there too.
    duplicate("title: 'Reset counter', locked: true),");
    duplicate("title: 'Disable card'),");
    present("title: 'Set limit'),");
    // Two branches of one `if`, and two `if`s, are never known to be on screen together.
    present("title: 'Unfreeze')");
    present("title: 'Freeze'),");
    present("title: 'Reset when frozen'),");
    present("title: 'Reset when active'),");
    // A computed value, and an identifier that also uses something of the instance, prove nothing.
    present("OperationTile(operation: next(), title: 'Next'),");
    present("OperationTile(operation: next(), title: 'Next again'),");
    assert.deepStrictEqual(inFile(file, "CounterTile").map((finding) => finding.automation), ["present", "present"]);
    // The widget itself is fine: the identifier it writes differs whenever its input does.
    assert.strictEqual(at(file, "child: InkWell(onTap: locked ? null : () {}, child: Text(title)),").automation, "dynamic");
  });

  test("a literal identifier in a widget that is built once per item is on every item", () => {
    const file = "per_row.dart";
    const builder = { path: "lib/claims/per_row_page.dart", line: lineOf("per_row_page.dart", ": PaymentRow(name: names[index]") };
    const perItem = (text: string, repeatedBy: string, repeatedAt: { path: string; line: number }) => {
      const control = at(file, text);
      assert.strictEqual(control.automation, "duplicate", text);
      assert.strictEqual(control.duplicateReason, "built-per-item", text);
      assert.strictEqual(control.repeatedBy, repeatedBy, text);
      assert.deepStrictEqual(control.repeatedAt, repeatedAt, text);
    };
    const perItem2 = (text: string, repeatedBy: string, where: string) => {
      const control = at("per_row_page.dart", text);
      assert.strictEqual(control.automation, "duplicate", text);
      assert.strictEqual(control.duplicateReason, "built-per-item", text);
      assert.strictEqual(control.repeatedBy, repeatedBy, text);
      assert.deepStrictEqual(control.repeatedAt, { path: "lib/claims/per_row_page.dart", line: lineOf("per_row_page.dart", where) }, text);
    };
    // The row has several controls, so the call in the item builder is no finding: its controls carry the claim.
    noneAt("per_row_page.dart", ": PaymentRow(name: names[index]");
    perItem("child: InkWell(onTap: onOpen, child: Text(name)),", "itemBuilder", builder);
    perItem("child: RetryBox(retry: () => AppNav.to(context, const RowHistory())),", "itemBuilder", builder);
    // The wrapper around the call still identifies the one control inside RetryBox.
    assert.strictEqual(at(file, "return InkWell(onTap: retry, child: const Icon(Icons.refresh));").automation, "present");
    // Through a helper method of the row, through a widget that identifies itself, and through a layout widget.
    perItem("child: TextButton(onPressed: () => _openDetails(context), child: const Text('More')),", "itemBuilder", builder);
    const status = at(file, "const RowStatus(),");
    assert.strictEqual(status.automation, "duplicate");
    assert.strictEqual(status.duplicateReason, "built-per-item");
    assert.strictEqual(status.semantics.identifiedBy, "definition");
    // The literal is flagged where it is written too: that line is where it can be made to differ per row.
    perItem("child: InkWell(onTap: () {}, child: const Text('paid')),", "itemBuilder", builder);
    perItem("child: TextButton(onPressed: () {}, child: const Text('Pay')),", "itemBuilder", builder);
    perItem("child: TextButton(onPressed: () {}, child: const Text('Skip')),", "itemBuilder", builder);
    // The one control of the card that no flag of the list's call switches off.
    perItem("child: InkWell(onTap: () {}, child: Text('card $name')),", "for", { path: "lib/claims/per_row_page.dart", line: lineOf("per_row_page.dart", "CardFace(name: name, compact: true, showChip: false),") });
    // The row that knows its position is built for every position; only its crown and its menu are not (next test).
    perItem("child: InkWell(onTap: () {}, child: Text(name)),", "for", { path: "lib/claims/per_row_page.dart", line: lineOf("per_row_page.dart", "RankedRow(position: place, name: names[place]),") });
    perItem("child: InkWell(onTap: () {}, child: Text('legacy $name')),", "for", { path: "lib/claims/per_row_page.dart", line: lineOf("per_row_page.dart", "legacyRow(name: name),") });
    // An identifier the widget is handed belongs to its call sites: the control inside says nothing about rows.
    const handedOn = findings.filter((finding) => finding.owner?.className === "PlainRow");
    assert.deepStrictEqual(handedOn.map((finding) => [finding.automation, finding.repeatedBy, finding.repeatedAt]), [["present", undefined, undefined]]);
    // An identifier that includes something of the row is different on every row.
    const copy = at(file, "child: IconButton(onPressed: () {}, icon: const Icon(Icons.copy)),");
    assert.strictEqual(copy.automation, "dynamic");
    assert.strictEqual(copy.repeatedBy, "itemBuilder");

    // One bubble per message, built by a helper method that the `.map` closure calls.
    const mapped = { path: "lib/claims/per_row_page.dart", line: lineOf("per_row_page.dart", "_bubble(message), _reaction(message)") };
    perItem("child: InkWell(onTap: () {}, child: const Icon(Icons.play_arrow)),", "map", mapped);
    perItem("child: Slider(value: 0, onChanged: (_) {}),", "map", mapped);
    // After `if (index == names.length) return ...;` the rest of the method is built for every other item.
    perItem2("child: InkWell(onTap: () {}, child: Text(names[index])),", "itemBuilder", "itemBuilder: (context, index) => _entry(index))),");
    // Pages that are narrower than the screen are on it together.
    for (const text of ["child: InkWell(onTap: () {}, child: Text('offer ${titles[index]}')),", "child: InkWell(onTap: () {}, child: Text('service ${titles[index]}')),"]) {
      const page = at("per_row_page.dart", text);
      assert.strictEqual(page.automation, "duplicate", text);
      assert.strictEqual(page.repeatedBy, "itemBuilder", text);
    }
    const reaction = at("per_row_page.dart", "child: InkWell(onTap: () {}, child: Text(text)),");
    assert.strictEqual(reaction.automation, "duplicate");
    assert.strictEqual(reaction.duplicateReason, "built-per-item");
    assert.deepStrictEqual(reaction.repeatedAt, mapped);
  });

  test("what a row opens, and a row that is built once, are not built per item", () => {
    const once = (file: string, text: string) => {
      const control = at(file, text);
      assert.strictEqual(control.automation, "present", text);
      assert.strictEqual(control.repeatedBy, undefined, text);
      assert.strictEqual(control.repeatedAt, undefined, text);
    };
    const file = "per_row.dart";
    // Pushed from a method of the row and from the handler the page gives it.
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Close')),");
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Share')),");
    // A sheet shown from a handler of the row.
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Edit')),");
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Remove')),");
    // Handed to a project class that is no widget, and to a function, from a handler that is not called `on...`.
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Older')),");
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Print')),");
    // Kept in a local of `build` and shown from a handler.
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Save')),");
    // The same kind of row on a page, and the header the builder makes for the first item only.
    // Handed to a plain class, and written inside the handler that shows it.
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Copy link')),");
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Yes, pay')),");
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Accept terms')),");
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Raise limit')),");
    once(file, "child: InkWell(onTap: () {}, child: const Text('Summary')),");
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Sort')),");
    // A control behind a flag that the per-item call does not pass, or passes for one item, and what stands behind it.
    once(file, "child: IconButton(onPressed: () {}, icon: const Icon(Icons.edit)),");
    once(file, "child: IconButton(onPressed: () {}, icon: const Icon(Icons.push_pin)),");
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Rename')),");
    // What a comparison of the index or of the row's position picks out: one item, or nobody can tell how many.
    once(file, "child: IconButton(onPressed: () {}, icon: const Icon(Icons.star)),");
    once("per_row_page.dart", "child: TextButton(onPressed: () {}, child: const Text('Load more')),");
    once("per_row_page.dart", "child: TextButton(onPressed: () {}, child: const Text('That is all')),");
    once("per_row_page.dart", "child: TextButton(onPressed: () {}, child: const Text('Back to top')),");
    once("per_row_page.dart", "child: TextButton(onPressed: () {}, child: const Text('End of list')),");
    // Behind `if (!compact)` where the list passes `compact: true`, and behind a flag that is on unless the list switches it off.
    once(file, "child: IconButton(onPressed: () {}, icon: const Icon(Icons.visibility)),");
    once(file, "child: IconButton(onPressed: () {}, icon: const Icon(Icons.memory)),");
    // A page is no row, also where a loop builds one per name.
    once(file, "child: TextButton(onPressed: () {}, child: Text('Restore $name')),");
    // The pages of a pager or a carousel are shown one at a time.
    once(file, "child: TextButton(onPressed: () {}, child: const Text('Next')),");
    once("per_row_page.dart", "child: InkWell(onTap: () {}, child: Text('banner ${titles[index]}')),");
    // A helper method that `build` calls once.
    once("per_row_page.dart", "child: InkWell(onTap: () {}, child: const Text('Try asking')),");
  });

  test("a widget with several controls that already takes an identifier is not asked for a second parameter", () => {
    const field = scan.composites.find((widget) => widget.className === "SearchField");
    assert.ok(field, "SearchField is a reused widget with two controls");
    assert.deepStrictEqual(field.requiredParamsToAdd, ["derive the other identifiers from semanticsIdentifier"]);
    const clear = at("field_with_clear.dart", "IconButton(onPressed: onClear");
    assert.deepStrictEqual([clear.automation, clear.remediation], ["missing", "composite-prefix"]);
    const row = buildSemanticsImplementationPrompt(scan).split("\n").find((line) => line.startsWith("SearchField | "));
    assert.ok(row?.includes("add: derive the other identifiers from semanticsIdentifier"), row);
    assert.ok(!row?.includes("semanticsIdentifierPrefix"), row);
  });

  test("what is shown one at a time is not built per item", () => {
    const file = "one_at_a_time.dart";
    // Dialogs, sheets and menus that a row opens, whatever the handler is called.
    for (const text of ["'one.dialog.yes'", "'one.sheet.edit'", "'one.popup.delete'"]) {
      assert.strictEqual(at(file, text).automation, "present", text);
      assert.strictEqual(at(file, text).repeatedBy, undefined, text);
    }
    // The children of a pager, a tab view or an indexed stack, however the list is written.
    for (const text of ["'one.tab.next'", "'one.page.next'", "'one.stack.next'", "'one.tab_body.refresh'", "'one.tab_content.open'"]) {
      assert.strictEqual(at(file, text).automation, "present", text);
    }
    // A case of a switch on the index is one row; the default is all the others.
    for (const text of ["'one.first_tile.open'", "'one.second_tile.open'", "'one.expr_first.open'"]) {
      assert.strictEqual(at(file, text).automation, "present", text);
    }
    for (const text of ["'one.other_tile.open'", "'one.expr_other.open'"]) {
      assert.strictEqual(at(file, text).automation, "duplicate", text);
      assert.strictEqual(at(file, text).duplicateReason, "built-per-item", text);
    }
  });

  test("a list of widgets is side by side only where it is shown as a whole", () => {
    const file = "one_at_a_time.dart";
    // Kept in a field or picked by index: nothing says two of them are on screen.
    for (const widget of ["StoredLink", "PickedLink"]) {
      assert.deepStrictEqual(inFile(file, widget).map((finding) => finding.automation), ["present", "present"], widget);
    }
    assert.strictEqual(at(file, "'one.stored_link.open'").automation, "present");
    assert.strictEqual(at(file, "'one.picked_link.open'").automation, "present");
    // A local list handed to a column as its children is.
    assert.deepStrictEqual(inFile(file, "LocalLink").map((finding) => [finding.automation, finding.duplicateReason]),
      [["duplicate", "side-by-side"], ["duplicate", "side-by-side"]]);
  });

  test("rows built by delegates, method tear-offs, loops that add, and behind a length check are per item", () => {
    const file = "per_item_more.dart";
    for (const [text, kind] of [
      ["'more.row.open'", "itemBuilder"], ["'more.lt_row.open'", "itemBuilder"], ["'more.gt_row.open'", "itemBuilder"], ["'more.sliver_row.open'", "itemBuilder"],
      ["'more.wheel_row.open'", "itemBuilder"], ["'more.tear_row.open'", "itemBuilder"], ["'more.map_tear_row.open'", "map"],
      ["'more.added_row.open'", "for"],
    ]) {
      const finding = at(file, text);
      assert.deepStrictEqual([finding.automation, finding.duplicateReason, finding.repeatedBy], ["duplicate", "built-per-item", kind], text);
      assert.ok(finding.repeatedAt?.path.endsWith(`/${file}`), text);
    }
    // The row after the last item is built once.
    assert.strictEqual(at(file, "'more.loader.retry'").automation, "present");
    // So is the row of a list that is written with one item.
    assert.strictEqual(at(file, "'more.single_row.retry'").automation, "present");
    assert.strictEqual(at(file, "'more.single.close'").automation, "present");
  });

  test("the fixture has no other missing controls than the ones named above", () => {
    const missing = findings.filter((finding) => finding.automation === "missing")
      .map((finding) => `${path.basename(finding.source.path)}:${finding.widgetType}`).sort();
    assert.deepStrictEqual(missing, [
      "field_with_clear.dart:IconButton",
      "inert.dart:GestureDetector",
      "inert.dart:GestureDetector",
      "inert.dart:ListTile",
      "inert.dart:Slider",
      "layers.dart:InkWell",
      "layers.dart:TextButton",
      "merged.dart:CalendarDatePicker",
      "merged.dart:CupertinoSlidingSegmentedControl",
      "merged.dart:GestureDetector",
      "optional_tap.dart:IconButton",
      "optional_tap_page.dart:InfoCard",
      "optional_tap_page.dart:RoundedBox",
      "picker_dialog.dart:CalendarDatePicker",
      "picker_dialog.dart:IconButton",
      "picker_dialog.dart:TextButton",
      "picker_dialog.dart:TextButton",
      "picker_dialog.dart:TextButton",
      "review_cases.dart:BackIcon",
      "review_cases.dart:ExitIcon",
      "review_cases.dart:IconButton",
      "review_cases.dart:InkWell",
      "review_cases.dart:InkWell",
      "review_cases.dart:InkWell",
      "review_cases.dart:InkWell",
      "review_cases.dart:NoticeBanner",
      "review_cases.dart:PopupMenuButton",
      "review_cases.dart:TreeBranch",
      "review_cases.dart:TreeBranch",
      "review_cases.dart:TreeLeaf",
      "self_identified.dart:IconButton",
      "self_identified.dart:IconButton",
      "self_identified.dart:OutlinedButton",
      "self_identified_page.dart:ListTile",
      "self_identified_page.dart:PlainPair",
      "self_identified_page.dart:PlainPair",
      "style_calls.dart:ElevatedButton",
    ]);
  });
});
