import { flattenInteractiveFindings } from "./scanner.js";
import type { InteractiveFinding, InteractiveScanResult, Remediation, SharedWidgetSummary } from "./types.js";

export interface SemanticsPromptOptions {
  /** How many shared widgets to list in the inventory table (the rest are in scan_interactives.widgets). */
  maxTableRows?: number;
}

const DEFAULT_TABLE_ROWS = 40;
const COMPOSITE_ROWS = 15;
const MANUAL_ROWS = 12;
const MISSING_ROWS = 40;
const DUPLICATE_ROWS = 30;
const DUPLICATE_MIN_ROWS = 8;

function callSiteUsage(widget: SharedWidgetSummary, findings: InteractiveFinding[]): string {
  const calls = findings.filter((finding) => finding.resolved?.path === widget.path &&
    finding.resolved.className === widget.className);
  const count = (state: InteractiveFinding["automation"]) => calls.filter((finding) => finding.automation === state).length;
  return `${widget.callSites} call sites, ${count("missing")} missing, ${count("dynamic")} dynamic, ${count("duplicate")} duplicate`;
}

/** What the table says about a widget that is a control only for some of its callers, or that tags itself. */
function widgetNotes(widget: SharedWidgetSummary): string {
  const notes = [
    widget.activatedBy?.length ? `control only with: ${widget.activatedBy.join(", ")}` : "",
    widget.identifiedInside ? "writes its own identifier" : "",
  ].filter(Boolean);
  return notes.length ? ` | ${notes.join("; ")}` : "";
}

function tableRow(widget: SharedWidgetSummary, findings: InteractiveFinding[]): string {
  const additions = widget.requiredParamsToAdd.length ? widget.requiredParamsToAdd.join("; ") : "none";
  const parameter = widget.contract.identifier ?? widget.contract.prefix;
  const contract = widget.contract.status === "complete"
    ? `complete (${parameter?.name}${parameter?.required ? ", required" : ", optional"})`
    : widget.contract.status;
  const wraps = widget.wraps.length ? widget.wraps.join(", ") : "-";
  const roots = widget.interactiveRootLines.length ? widget.interactiveRootLines.join(",") : "-";
  const rootCount = widget.kind === "composite" ? `${widget.rootCount} controls, ` : "";
  const semantics = widget.existingSemanticsLine ? `; existing Semantics at line ${widget.existingSemanticsLine}` : "";
  return `L${widget.layer} | ${widget.className} | ${widget.path}:${widget.line} | ${callSiteUsage(widget, findings)} | contract: ${contract} | ${widget.hasVisibleText ? "text detected; inspect each variant" : "no visible text detected"} | add: ${additions} | ${rootCount}root line ${roots}${semantics} | wraps: ${wraps}${widgetNotes(widget)}`;
}

/** How a finding is built once per item: the construct, and the call it stands around when that is elsewhere. */
function repeatedNote(finding: InteractiveFinding): string {
  return finding.repeatedAt ? `${finding.repeatedBy} at ${finding.repeatedAt.path}:${finding.repeatedAt.line}` : `${finding.repeatedBy}`;
}

/** Controls whose parts are tapped one by one: an identifier around the whole of it names none of them. */
const SEVERAL_TARGETS = /^(?:NavigationBar|BottomNavigationBar|NavigationRail|TabBar|SegmentedButton|ToggleButtons|Cupertino(?:Sliding)?SegmentedControl|CupertinoTabBar)$/;

/** One line per finding the reader has to look at, with what the scan knows about it. */
function findingLine(finding: InteractiveFinding): string {
  const notes = [
    finding.tapSurfaceFor ? `stands for the ${finding.tapSurfaceFor.widgetType} at line ${finding.tapSurfaceFor.line}` : "",
    finding.activatedBy?.length ? `control only with ${finding.activatedBy.join(", ")}` : "",
    finding.repeatedBy ? `one per item (${repeatedNote(finding)})` : "",
    finding.wrapBlockedReason ? "a wrapper does not fit here" : "",
    SEVERAL_TARGETS.test(finding.widgetType) ? "identify each segment or destination, not the whole control" : "",
    finding.owner ? `in ${finding.owner.className}` : "",
  ].filter(Boolean);
  return `- ${finding.source.path}:${finding.source.line} ${finding.widgetType} [${finding.remediation}]${notes.length ? ` (${notes.join("; ")})` : ""}`;
}

function missingList(findings: InteractiveFinding[]): string {
  const missing = findings.filter((finding) => finding.automation === "missing");
  if (missing.length === 0) {
    return "Controls without an identifier: none reported. Sample the screens anyway (Phase 4): the scan lists what it can see.";
  }
  return [
    `Controls reported without an identifier (${missing.length}); each is a lead to check against the code, not an order:`,
    ...missing.slice(0, MISSING_ROWS).map(findingLine),
    ...(missing.length > MISSING_ROWS ? [`(+${missing.length - MISSING_ROWS} more: scan_interactives, automation "missing")`] : []),
  ].join("\n");
}

const DUPLICATE_MEANING: Record<NonNullable<InteractiveFinding["duplicateReason"]>, string> = {
  "same-literal": "the same literal is written on several controls",
  "built-per-item": "a control with a fixed identifier is built for every item; the place that repeats it is given in brackets",
  "side-by-side": "one identifier reaches several controls that are on screen together",
};

function duplicateList(findings: InteractiveFinding[]): string {
  const duplicates = findings.filter((finding) => finding.automation === "duplicate");
  if (duplicates.length === 0) {
    return "";
  }
  const reasons = Object.keys(DUPLICATE_MEANING) as Array<keyof typeof DUPLICATE_MEANING>;
  const groups = reasons
    .map((reason) => ({ reason, items: duplicates.filter((finding) => (finding.duplicateReason ?? "same-literal") === reason) }))
    .filter((group) => group.items.length > 0);
  const lines: string[] = [`Identifiers shared by several controls (${duplicates.length}); every one is a defect until shown otherwise:`];
  for (const group of groups) {
    lines.push(`${group.reason} (${group.items.length}): ${DUPLICATE_MEANING[group.reason]}`);
    // Each reason gets its share of the rows, and never fewer than a handful: a small group is not crowded out.
    const share = Math.max(DUPLICATE_MIN_ROWS, Math.floor(DUPLICATE_ROWS * group.items.length / duplicates.length));
    const shown = group.items.slice(0, share);
    lines.push(...shown.map((finding) => `- ${finding.source.path}:${finding.source.line} ${finding.widgetType}${finding.semantics.identifierExpression ? ` ${finding.semantics.identifierExpression}` : ""}${finding.repeatedBy ? ` (${repeatedNote(finding)})` : ""}`));
    if (shown.length < group.items.length) {
      lines.push(`(+${group.items.length - shown.length} more: scan_interactives, duplicateReason "${group.reason}")`);
    }
  }
  return lines.join("\n");
}

function inventory(result: InteractiveScanResult, maxRows: number): string {
  const totals = result.totals;
  const findings = flattenInteractiveFindings(result);
  const lines = [
    `- Dart files scanned: ${totals.filesScanned}`,
    `- Interactive candidates: ${totals.findings}`,
    `- Accessibility ready / missing / uncertain: ${totals.accessibilityReady} / ${totals.accessibilityMissing} / ${totals.accessibilityUncertain}`,
    `- Automation identifiers present / missing: ${totals.automationReady} / ${totals.automationMissing}`,
    `- Dynamic identifiers needing runtime verification: ${totals.automationDynamic}`,
    `- Identifiers shared by several controls (duplicate): ${totals.automationDuplicate}`,
    `- Opaque surfaces needing manual/runtime inspection: ${totals.opaque}`,
    `- Shared interactive widgets: ${totals.sharedWidgets} (${totals.sharedWidgetsMissingContract} without a complete semantics contract)`,
    `- Shared-widget call-site scanner flags: ${totals.callSitesMissingContract} (includes dynamic/duplicate IDs, not just absent arguments)`,
    `- Reused multi-control widgets: ${totals.composites} (${totals.compositeCallSitesMissing} call-site scanner flags; dynamic prefixes included)`,
  ];
  const lists = [missingList(findings), duplicateList(findings)].filter(Boolean);
  if (result.widgets.length === 0) {
    return [...lines, "", ...lists].join("\n");
  }
  const shown = result.widgets.slice(0, maxRows);
  const omitted = result.widgets.length - shown.length;
  return [
    ...lines,
    "",
    "Shared widgets, in the order to fix them (layer 0 = built only from SDK widgets; a higher layer wraps a lower one):",
    "layer | widget | definition | usage | contract | text | required changes | root | wraps | notes",
    ...shown.map((widget) => tableRow(widget, findings)),
    ...(omitted > 0 ? [`(+${omitted} more; the full list is scan_interactives.widgets)`] : []),
    "",
    ...lists,
  ].join("\n");
}

const DONE = `What done means
- Every control a person can operate (tap, type, toggle, pick, drag) exports exactly one identifier, on the node that carries its action.
- That identifier is the same on every run and unique among everything that can be on screen at the same time.
- Every control has a name a screen-reader user understands, from its visible text, an SDK name or a localized label.
- Nothing that is not a control was tagged, no behavior changed, and analyze and the tests are as green as before you started.
Done is not "the counters are zero". The inventory is a static scan: a list of leads with evidence, which can be wrong in both directions. A finding you can show to be wrong is reported with the evidence, never "fixed" to clear a number.`;

const READING = `How to read a finding (scan_interactives returns these fields)
- automation: present (an identifier reaches the control), missing (none does), dynamic (it is built from an expression; uniqueness has to be checked at runtime), duplicate (one identifier reaches several controls; duplicateReason says how).
- remediation: where the fix belongs (Phase 3 lists the values). role: shared-definition-root (the control inside a shared widget), shared-call-site, local-call-site or sdk.
- semantics.identifiedBy: the identifier is written at the other end, "call-sites" when every call of the widget is wrapped, "definition" when the widget writes it itself. There is nothing to add at that line.
- activatedBy: the constructor parameters that make a widget a control (an optional tap handler it forwards, a flag it is built under). Calls that pass none of them build no control and are not listed.
- tapSurfaceFor: a tap surface and the text field inside it, listed as one text input.
- repeatedBy: the control is built once per item (itemBuilder, map, List.generate, for). With repeatedAt, the per-item construct is not around the finding's own line but around the call named there, which builds the row widget the control is written in, directly or through other widgets.
- duplicateReason: "same-literal" (the literal is written on several controls), "built-per-item" (a fixed identifier on a control that is built for every item), "side-by-side" (one identifier reaches several controls that are built together: a widget with a literal of its own built several times next to each other, directly or through different wrappers; two calls that give a widget the same values for the identifier it builds; one identifier parameter on two controls of a widget). Instances that are never built together (PageView pages, the two children of an AnimatedCrossFade, branches of an if) are not duplicates.
- wrapBlockedReason: a Semantics wrapper would not compile or would break the layout where the expression stands (AppBar.bottom and Scaffold.appBar need a PreferredSizeWidget; PopupMenuItem and DropdownMenuItem must keep their type). Follow the reason given; preview_semantics_fixes refuses these.
- Not listed, because they are not controls: a ListTile without onTap or onLongPress, anything under AbsorbPointer or IgnorePointer, a tap surface that only closes the keyboard or sets excludeFromSemantics: true, a childless tap surface in Positioned.fill behind later Stack children, a second control inside a MergeSemantics, a widget's call to its own constructor, a widget built only to call one of its private methods, static calls such as ElevatedButton.styleFrom, and an SDK control or package text field with a literal enabled: false that has no identifier (one that has an identifier of its own stays listed with enabled "disabled", because tests read its value by it). A widget that already writes literal identifiers on several of its controls is a container: its call sites are not listed, and a control it forgot gets a literal of its own (remediation wrap), not a prefix. So is a widget without an identifier parameter that always builds another widget holding several controls.
- Not seen by the scan at all: controls built inside dependency packages (a retry button inside a package list widget), code reached only through reflection or generated routes, pull-to-refresh and page swipes. Look for these yourself on the screens you touch.`;

const CONSTRAINTS = `Scope and constraints
- Work only in production lib/**/*.dart sources. Do not edit generated files, vendored code, SDK or package-cache sources, or the internals of opaque WebView/platform-view/map/custom-paint surfaces.
- Project widgets were resolved through imports and export barrels; if a name is listed as ambiguous, resolve it yourself before editing. A class from a dependency package can share its name with a project class: check the import before you treat a call as the project widget.
- Never modify Flutter SDK or dependency-package widgets. Use their own parameters (an identifier parameter, tooltip, decoration, semanticLabel) or a Semantics wrapper around the exact expression. A control the package builds internally cannot be tagged from the app: report it for the package owner.
- Preserve behavior: const constructors, keys, callbacks, generic types, disabled state, focus, gestures, existing semantics ownership, and tap targets. Change merging/exclusion only narrowly, with a test proving names and actions remain correct.
- Keep a valid existing identifier exactly as it is: tests and QA automation flows may already depend on it. Change one only when it is duplicated, unstable (built from an index, position or localized text), or attached to the wrong node. Before you rename or remove one, look for every consumer you can reach: the repository's tests and integration or Maestro flows, and the QA automation flows through their own tool, not a hand-kept list of protected ids. Record each change in the Rename table (see Report). Renames and removals go in their own commit or pull request, apart from the identifiers you add, so QA can update the flows that use them at the same time. An identifier whose consumers you cannot check stays as it is and is listed as a follow-up.
- Do not add comments to existing code to mark identifiers as protected or used by tests; the Rename table and the tests carry that.
- Capture baseline analyze/test results before editing. Format only changed production files, not all of lib/. Keep temporary audit/test artifacts outside the repository when the requested source scope is lib/ only.
- Work in units that compile: one shared widget with its call sites, then one feature folder at a time. Do not mix unrelated cleanup into the change, and do not spend time on code no route reaches; list it instead.
- Use small structural edits or Dart-aware parsing. Reopen edited constructors and helpers; comments, nested arguments, aliases and generic callbacks can defeat text-only replacements.`;

const CHECKLIST = `Five questions before you edit for any control
1. Is it operable at runtime? Read the code around the line. Passive containers, rows without a tap callback, Marker/ContextMenuButtonItem metadata, offscreen bitmap-rendering widgets, whole-screen keyboard-dismiss gestures, scrims behind a sheet and widgets that are never built do not get an identifier or a role. Report scanner false positives with evidence.
2. Does an identifier already reach it? From a Semantics around it, from the widget's own parameter, from the other end (identifiedBy), or from a package parameter. Then add nothing: two identifiers on one control is a defect too.
3. Who owns the identifier? A widget used in several places takes it as a parameter (Phases 1-2). A reused widget with several controls takes a prefix (Phase 3a). A screen, dialog, sheet or one-off widget writes literals on its own controls. A wrapper widget passes its parameter on; it never invents a value.
4. How many of it can be on screen together? Exactly one: a literal. One per row, card, chip, tab or message: the identifier contains a stable id of the item. Several instances of one widget on a form: each call passes its own. If you cannot tell, treat it as several.
5. Which node carries the action? Put the identifier there (Node rules below), then check that the node has a name.`;

const PHASE_SHARED = `Phase 1 - Give every shared widget a semantics contract (fix layer 0 first, then layer 1, and so on)
Do this once per widget in the table, in table order. Never wrap a call site of a shared widget in another Semantics.
1. If the widget already has a parameter that does the same job (semanticsIdentifier, semanticIdentifier, semanticsLabel, tooltip, semanticsHint...), reuse its name and type and make sure it is really forwarded. Do not introduce a second parallel API.
2. Otherwise add constructor parameters and final fields in the widget's local style:
   - required String semanticsIdentifier - the automation tag, required whenever every instance of the widget is a control. Applying "required" is intentional: every call site that is not updated becomes a compile error, which is how you prove nothing was missed.
   - String? semanticsIdentifier instead, when the table says "control only with: <parameter>" (a container that is tappable only when it gets onTap); the "add" column then asks for the optional form. Then add assert(<parameter> == null || semanticsIdentifier != null) in the constructor (for a bool flag: assert(!<flag> || semanticsIdentifier != null)), so a tappable instance without an identifier fails in debug, and build the Semantics only when the control is there. A label the table asks of such a widget is optional in the same way. Never make callers of the plain, non-tappable variant pass an identifier.
   - required String semanticsLabel - required only when the widget shows no text of its own (icon, image or custom-painted controls). The table is a heuristic: inspect the actual call-site variant. A Text child can supply the name without an explicit label; do not repeat that text in a label.
   - For mixed text/icon-only widgets, reuse an existing label/tooltip API and inspect every unnamed branch. If needed, add a label contract for the icon-only/custom-child variant without requiring redundant labels from visible-text callers. A required nullable String? tooltip still allows null: making it required does not prove the control has a name.
   - String? semanticsHint - optional, always.
3. A widget marked "writes its own identifier" has a literal inside. That is correct only while one instance can be on screen. If any of its call sites is reported duplicate, or it is built per item or several times on one screen, replace the literal with the parameter above and pass a value at each call site.
4. Inside build(), reuse the widget's nearest existing Semantics; otherwise attach exactly ONE Semantics around the single interactive root (the table gives its line) and forward the parameters:

   Semantics(
     identifier: semanticsIdentifier,
     label: semanticsLabel,
     hint: semanticsHint,
     child: <interactive root>,
   )

   Add a role flag (button, textField, toggled, selected, slider) only when the role is unambiguous and Flutter does not already expose it; SDK buttons, fields and switches expose theirs. For a widget that shows its own text, omit a redundant label or hint. Forward a caller-provided meaningful hint independently of whether label is null. If the visible text alone is a poor name, pass the label and wrap only the redundant Text in ExcludeSemantics so it is not read twice; do not exclude the whole subtree, which removes the tap action.
5. A widget that wraps another shared widget forwards its own parameters into the wrapped widget's contract instead of inventing values, and keeps its own copy of the parameters only when its API needs them.
6. Adding required parameters intentionally creates missing-argument errors. Update that layer's Phase 2 call sites before requiring a clean analyzer and moving to the next layer; fix unrelated/new errors immediately. Never pass an empty string, a placeholder or a default just to make a call site compile: a required parameter that is always a control stays required, and an optional one follows the assert in step 2.`;

const PHASE_CALL_SITES = `Phase 2 - Pass the contract at every call site of each shared widget
Look up the widget in the table (or in scan_interactives: finding.resolved.contract) before touching an invocation, and use exactly the parameter names it defines.
- Pass an identifier at every call site that builds a control. Pass a label only where the widget requires one or accessibility genuinely needs it.
- Answer question 4 at each call site: a call inside a per-item builder, a map or a loop passes an identifier built from the item's stable id; calls that sit next to each other each pass a different one.
- Fix the call sites of layer 0 widgets first, then layer 1. Inside a wrapper widget's own build(), pass the wrapper's parameters through; do not create new identifiers there.
- For plain leaf changes you can use preview_semantics_fixes / apply_semantics_fixes: for widgets with a complete contract they append the named argument instead of adding a Semantics wrapper, and they refuse to edit code inside a shared widget's own definition.`;

function compositeRow(widget: SharedWidgetSummary, findings: InteractiveFinding[]): string {
  const additions = widget.requiredParamsToAdd.length ? widget.requiredParamsToAdd.join("; ") : "none";
  const contract = widget.contract.status === "complete" ? `complete (${(widget.contract.prefix ?? widget.contract.identifier)?.name})` : widget.contract.status;
  return `${widget.className} | ${widget.path}:${widget.line} | ${callSiteUsage(widget, findings)} | contract: ${contract} | add: ${additions} | ${widget.rootCount} controls at lines ${widget.interactiveRootLines.join(",")}`;
}

function compositeTable(result: InteractiveScanResult): string {
  const shown = result.composites.slice(0, COMPOSITE_ROWS);
  const omitted = result.composites.length - shown.length;
  const findings = flattenInteractiveFindings(result);
  return [
    "widget | definition | usage | contract | required changes | controls",
    ...shown.map((widget) => compositeRow(widget, findings)),
    ...(omitted > 0 ? [`(+${omitted} more; the full list is scan_interactives.composites)`] : []),
  ].join("\n");
}

function remediationCounts(findings: InteractiveFinding[]): Record<Remediation, number> {
  const counts: Record<Remediation, number> = {
    "shared-widget": 0, "pass-contract": 0, "composite-prefix": 0, "reuse-wrapper": 0, "builtin-label": 0, wrap: 0, manual: 0,
  };
  findings.forEach((finding) => { counts[finding.remediation] += 1; });
  return counts;
}

function manualList(findings: InteractiveFinding[]): string {
  const manual = findings.filter((finding) => finding.remediation === "manual");
  if (manual.length === 0) {
    return "";
  }
  const reason = (finding: InteractiveFinding) => finding.opaqueReason ?? finding.wrapBlockedReason
    ?? (finding.ambiguousWith ? `ambiguous between ${finding.ambiguousWith.join(", ")}` : "needs a person");
  return [
    "",
    `Needs a person (${manual.length}); resolve or report these, do not guess:`,
    ...manual.slice(0, MANUAL_ROWS).map((finding) => `- ${finding.source.path}:${finding.source.line} ${finding.widgetType}: ${reason(finding)}`),
    ...(manual.length > MANUAL_ROWS ? [`(+${manual.length - MANUAL_ROWS} more in scan_interactives)`] : []),
  ].join("\n");
}

function phaseLocal(result: InteractiveScanResult): string {
  const findings = flattenInteractiveFindings(result);
  const counts = remediationCounts(findings);
  const composites = result.composites.length > 0
    ? `3a. Reused widgets with several controls (fix each definition, then its call sites)
${compositeTable(result)}
These cannot take a single identifier, so give each a required identifier prefix and derive every inner identifier from it:
- Add required String semanticsIdentifierPrefix and its final field. A widget that already takes one identifier parameter per control has a contract as good as a prefix; keep it. A widget that already takes one identifier parameter keeps it too ("derive the other identifiers from ..." in the table): that parameter stays on the control it names and is the prefix of the others; do not add a second parameter.
- Give each inner control its own Semantics, reusing the nearest existing one, with identifier: '\${semanticsIdentifierPrefix}.<short unique suffix>', for example '\${semanticsIdentifierPrefix}.undo'. Suffixes are unique inside the widget and say what the control does.
- Inner names come from localized child text, a verified SDK tooltip, or an explicit localized label on the action node. Do not duplicate a native name just because Semantics.label is null. Add a required label parameter only for a control that has no text and whose meaning the caller decides.
- A widget that wraps another composite forwards its own prefix plus a suffix ('\${semanticsIdentifierPrefix}.appbar') instead of inventing a new one.
- flutter analyze; the errors left are the call sites. Pass a unique, stable prefix at each one (domain ids only, never an index), following the same identifier rules as Phase 2.

`
    : "";
  return `Phase 3 - Everything else (project widgets used once, screens, and SDK controls)
${composites}${composites ? "3b. " : ""}Work through the remaining findings by their remediation field (scan_interactives returns it on every finding). Counts now: pass-contract ${counts["pass-contract"]}, composite-prefix ${counts["composite-prefix"]}, reuse-wrapper ${counts["reuse-wrapper"]}, builtin-label ${counts["builtin-label"]}, wrap ${counts.wrap}, manual ${counts.manual}, shared-widget ${counts["shared-widget"]} (fixed in Phases 1-2).
- pass-contract: the widget already has its own semantics parameter; pass it. Never add an outer Semantics.
- composite-prefix: a control inside a composite; done by 3a, not by editing the control.
- reuse-wrapper: a Semantics already owns exactly this control; add the identifier (and label) to it.
- builtin-label: an icon-only SDK button (IconButton, FloatingActionButton, PopupMenuButton) with no name. Use its localized tooltip and one identifier boundary. The preview fixer can add tooltip + identifier, but a preview is not runtime proof of an accessible action name; verify the exported node as described below.
- wrap: wrap the exact widget expression in one Semantics (identifier, plus label/hint only where the control shows no text of its own). Never wrap a broad subtree containing several interactive candidates, and keep one semantics boundary per logical control.
- shared-widget on a duplicate: the widget writes one literal and is built several times; give it the parameter from Phase 1.
Then fix every duplicate in the list above by its reason: built-per-item takes an identifier built from the item's stable id; side-by-side takes a parameter on the widget (or one per control) and a different value at each call; same-literal takes a rename of all but the original, which stays. A duplicate that can be shown never to be on screen with its twin (the action pane of a list row that opens one row at a time) is reported with that evidence instead.
Screens and one-off widgets take literal identifiers that are unique across the project. A repeated private row uses one domain identifier with a stable interpolated id, not one literal per row. Input/context-menu coordinators expose separate field, suffix and actual toolbar-button nodes; never wrap button-item metadata. An already identified Semantics node with onIncrease/onDecrease is the slider control itself, not another candidate to wrap.${manualList(findings)}`;
}

const RULES = `Identifier rules
- Semantics.identifier is the automation contract; Flutter Key values and localized labels are not substitutes.
- Name a control after where it is and what it does, in stable lowercase dotted words: <feature>.<screen>.<element>[.<action>], for example auth.login.submit, transfers.confirm.amount_field, cards.limits.save. Follow the project's existing prefix style if it has one. The last words say what the user gets; they never name the widget class or the callback (not gesture_detector.tap, not mobile_text_field.changed, not ink_well_2).
- Literal identifiers are unique across the whole project.
- Repeated rows may interpolate a stable domain id, e.g. 'cart.item.\${item.id}.remove'. Never use a list index, localized text, current position, random value, or hashCode. An enum or type value is stable but not unique: two rows of the same kind collide, so add the entity's id. A fixed set written in code (five rating stars, the destinations of a bar, the values of an enum shown once each) has no ids: there the enum value or the fixed position is the identity.
- Build an interpolated key from the item's own stable id, in lowercase: id.toLowerCase().replaceAll(RegExp(r'[^a-z0-9_]'), '_'). Give it a non-empty fallback from another stable field, and never use an empty string, Key.toString(), hashCode or a list index: never Key.toString() in particular, which turns [<'12'>] into ____12___. Two ids go in two dotted words ('cards.purchase.\${providerId}.\${cardId}'), not joined with an underscore, so their parts cannot run together.
- Audit runtime repetition, not just duplicate literals in source. A single constructor inside a builder/map can expand to duplicate IDs, and so does a literal inside a row, card or bubble widget that a list builds once per item, however many widget layers lie between the builder and the literal. Scope cards, headers and banner carousels by their owning domain entity; scope attachments by message ID + attachment ID and paged controls by image ID. Existing model IDs are allowed; never generate random values only for semantics.
- Loading placeholders with empty/sentinel entity IDs must not export duplicate resource IDs. Suppress only placeholder automation tags at the owning leaf boundary; preserve real controls, labels and actions, and document the exception. Do not fabricate entity IDs or exclude an action subtree to hide duplicates.
- If repeated empty targets have no domain identity and invoke one logical action, ask whether one stable action ID is intended. Preserve all tap targets. Do not disguise list positions as slot names or silently bypass required IDs with null/empty values; intentional suppression needs an explicit reason or user authorization.
- Report every dynamic identifier as needing runtime uniqueness verification.

Node rules
- One logical control gets one identifier, on the node that exports its action. The Semantics goes directly around the control, or directly inside a tap surface as its child; an identifier deeper in the content lands on a text or image node that cannot be tapped.
- A Semantics wrapper around a TextField, GestureDetector, InkWell, Switch or ListTile merges into one node. Around a Material button (ElevatedButton, TextButton, IconButton, BackButton and their relatives) Flutter exports the identifier on a plain parent node and the button, with its tap action, name and enabled state, as the only child. That shape is accepted: a tap at the parent's centre lands on the button, and inspect_runtime_ui, assert_interactive_state and the Android UI export read the state from the button. Other controls can form a node of their own in the same way (chips, sliders); read the exported nodes in a widget test instead of assuming. Only when a single node is required, use MergeSemantics(child: Semantics(identifier: ..., child: button)) around exactly that one control and check name and state in a widget test. Never merge a card, input with suffix action, toolbar, row or whole composite containing independent controls.
- Composite inputs (OTP, pin and masked fields, a field with a tap-anywhere or picker surface) are one control: the identifier belongs on the editable node, and a tap at the centre of that node must focus the field. An identifier on a decorative wrapper while the editable node has none leaves automation unable to find the field at all. A helper GestureDetector or InkWell around a field the user can also tap directly (it only focuses the field) sets excludeFromSemantics: true, otherwise it exports a second tappable node inside the field. When the surface is the only way to operate the field (the field is read-only or sits under AbsorbPointer/IgnorePointer and the tap opens a picker), the surface is the control: leave it in semantics and put the identifier on it, or the field loses its only tap action. Do not add a second identifier to the inner field. Platform alternatives under one Semantics (isIOS ? A() : B()) share that identifier; keep it the same on both platforms.
- A button inside a field (clear, show password, a suffixIcon) is a separate control with its own identifier; the field's identifier does not cover it.
- A disabled or read-only control keeps its identifier: tests read its value and assert that it is disabled.
- NavigationBar, BottomNavigationBar, TabBar, SegmentedButton and the Cupertino segmented controls: an identifier around the whole bar lands on a container and no destination gets one, and the scanner does not list destinations separately. Give every destination, tab or segment its own identifier on the node that exports its tap, and confirm it in a widget test or in the Android UI export.
- CalendarDatePicker, YearPicker and the SDK picker dialogs: one identifier on the picker. The days and years inside are SDK nodes that a test addresses by their text.
- Dialogs, bottom sheets and menus are containers. Each button, field and entry inside gets its own identifier (inside the item's child where the slot is typed); the control that opens the dialog is a separate control on the screen behind it.
- In the Android UI export, other_identified_nodes lists identifiers that are not on a control. "Container" entries need identifiers on the controls inside them; an entry with no tap or text action is fine for static content and a defect for a control.

Label and hint rules
- Derive the control's meaning from, in order: resolved project path, owning component/class (the inventory's owner and resolved definition), call-site variable or field name, screen/feature, visible or localized text, callback name, actual role. Prefer the most specific domain-bearing owner over a generic implementation widget: a VisitorArea component built with MobileButton is a visitor-area control, not a "mobile button".
- Turn that into a concise human phrase: split PascalCase/camelCase/snake_case, keep acronyms, drop technical suffixes, and add the control role exactly once ("visitor area button", never "visitor area button button"; "branch selector dropdown"). Layout, styling or callback words (container, mobile, changed, pressed, gesture detector) are not part of the meaning.
- The phrase is the intent, not the copy. Search visible text and the project's localization catalogs for the equivalent expression and reuse it. Also use MaterialLocalizations for native back/close actions. If none exists, leave that label unresolved and report the file, the control, the phrase, and the localization key/value to add. Never hardcode a new English literal in a multilingual UI, invent a generic unrelated name, or use the identifier as the label. Null/empty unresolved values remain genuine name gaps; they must not be called accessibility-ready just because the argument exists.
- Semantics.label being null is valid when child Text or SDK semantics already supplies the name. An icon/image-only control still needs a meaningful exported name. Never fill every label mechanically or assume the class always renders its optional text.
- A tooltip can populate SemanticsData.tooltip while SemanticsData.label stays empty. If an icon control must export its name in label/content-desc, reuse its existing localized tooltip parameter as Semantics.label on the same action boundary; do not add a parallel label API. Keep the visual tooltip. Suppress only duplicate tooltip semantics, for example with a local TooltipTheme copying excludeFromSemantics: true when that explicit label is used; never ExcludeSemantics the IconButton or remove its tap/disabled state. Test both the spoken label and visible tooltip. Preserve working native SDK names unless runtime evidence shows a gap.
- Do not add textDirection to a Semantics node. A node with a label, hint, value or tooltip already takes its text direction from the ambient Directionality, so passing Directionality.of(context) again changes nothing, and adding it to existing nodes only grows the diff. Set textDirection only where a node must read in a different direction from its surroundings, and check RTL locales as well as LTR.
- Keep labels short and user-facing; implementation detail belongs in identifiers.`;

const VERIFY = `Phase 4 - Verify
- dart format on every changed file, flutter analyze, and the relevant tests.
- Add focused widget tests of the exported semantics nodes: one ID, a nonempty name from the intended source, correct hint/direction, tap callback, disabled/checked/selected state, and independent nested actions. For a list, pump two items and assert two different identifiers. For an optional-tap widget, assert that the plain variant exports no identifier and the tappable one does. A node that only has an ID, or only a tooltip when a label/content-desc is needed, is insufficient. Test actual label values, not just constructor arguments or tooltip presence. Distinguish nodes merged into their parent from nodes exported to the platform; use ensureSemantics only in test code.
- Run scan_interactives again after each phase. Targets: nothing missing except what you can show is not a control or is blocked, no duplicate except those shown never to share a screen, and only documented unresolved localization, dynamic IDs, opaque surfaces or evidenced false positives remaining. Preserve raw before/after totals. A scan that still flags correct code (an identifier forwarded into a prefix, a control identified from a place the scan does not follow) is a scanner limit to report: audit the actual argument and the destination Semantics node, and do not change correct code to force a counter to zero.
- Separate raw scanner flags, confirmed missing IDs/names, dynamic runtime checks, placeholders deliberately suppressed, and false positives. Verify SDK back tooltips, nested exact-root wrappers, coordinator widgets and metadata before treating them as missing. Never fabricate Semantics wrappers or interactive roles merely to satisfy counts.
- Compare failures with baseline and reproduce suspected pre-existing failures. Keep unrelated cubit/business behavior unchanged; report exact failing tests and evidence. Respect lib-only scope by keeping temporary focused tests outside production sources.
- Runtime, on the screens you changed: a "present" in the scan is not proof that the platform sees the control. With an Android device or emulator and the MCP tools, call check_android_automation, then start_android_session; every runtime tool takes the sessionId it returns, and end_android_session closes it. Open each screen and use inspect_runtime_ui (it lists the identifiers on screen, duplicates among them and other_identified_nodes), assert_interactive_state for a control's enabled/checked/text state, and tap_interactive / enter_interactive_text to operate a control by its identifier. Never operate by coordinates. When a tap answers confirmation_required (it would submit, pay or delete), ask the user and repeat the call with the token; do not confirm it yourself. A screen passes when every control on it is found by identifier, no identifier appears twice, and typing into each field changes that field.
- On Android no forced semantics handle, SemanticsBinding.ensureSemantics call, or QA build flag should be needed. Without the MCP tools, with the target screen showing, run:

  adb shell uiautomator dump /sdcard/window.xml
  adb exec-out cat /sdcard/window.xml

  Confirm each exported action's identifier appears as resource-id and its intended name/hint is available in Android content-desc or the applicable native accessibility field. Names can come from merged child text; a tooltip-only property is not proof of content-desc. Native concatenation can combine label/value/hint. If no device is attached, report this check unverified, not passed. If the dump shows only Flutter's host FrameLayout with empty resource-id/content-desc, check accessibility activation, inherited direction on explicit label/hint nodes, and identifier/name/action boundary ownership; widget-test success alone does not prove Android export.

Check your change against the mistakes made before in projects like this
- An identifier on something that is not a control: a page-wide keyboard-dismiss GestureDetector, a scrim, a widget that is never built.
- One literal inside a row, card or chip widget that a list builds per item, or inside a shared widget used several times on one form.
- An identifier built from an enum or type value alone, repeated by two rows of the same kind.
- Identifiers named after the widget class and callback instead of the purpose.
- An OTP or pin field whose identifier sat on a wrapper, so the editable node had none and automation could not type into it.
- An identifier around a whole navigation or tab bar instead of on each destination.
- A required identifier on a widget that is tappable only sometimes, answered by callers with empty or meaningless values.
- A second identifier added to a control that was already identified from its call site or its definition.
- A valid identifier renamed for style, breaking tests that used it.
- Identifiers renamed or removed without checking the QA flows that used them, or shipped in the same change as the identifiers added.
- textDirection written on hundreds of existing Semantics nodes that already inherited it.
- "Present" in the scan or a green widget test reported as verified on a device.

Report
- Before/after totals, the shared widgets changed (with the parameters added), the number of call sites updated per widget, wrapper fallbacks used.
- Every finding left as it was, with the reason: not a control (evidence), blocked, dead code, inside a package, needs a decision.
- Rename table: every identifier renamed or removed, one row each: old identifier | new identifier | file:line | consumers checked. Leave it empty rather than omit it.
- Every unresolved localization key, every dynamic identifier and opaque surface left for manual work.
- What was verified how: analyze, tests, rescan, device (which screens), and what was not verified.`;

/** Build the implementation prompt copied from the Semantics tab. */
export function buildSemanticsImplementationPrompt(
  result: InteractiveScanResult,
  options: SemanticsPromptOptions = {},
): string {
  const hasShared = result.widgets.length > 0;
  const sections = [
    `You are adding stable UI-automation identifiers and accessible names to this Flutter project:
${result.projectRoot}

Do the work, do not stop at a plan: inspect the repository, implement the changes, format, analyze, test, and rescan. Work in dependency order: each shared layer's contract and its call sites form one compile-clean unit; finish that unit before the next layer. Shared widgets come first because one change there covers all of their call sites.`,
    DONE,
    `Current static inventory\n${inventory(result, options.maxTableRows ?? DEFAULT_TABLE_ROWS)}`,
    `Tools: use the Flutter Config Manager MCP tools when available. scan_interactives returns this inventory with every finding; preview_semantics_fixes / apply_semantics_fixes make plain leaf edits; inspect_runtime_ui, assert_interactive_state, tap_interactive and enter_interactive_text check the running app (Phase 4).`,
    READING,
    CONSTRAINTS,
    CHECKLIST,
    hasShared
      ? `${PHASE_SHARED}\n\n${PHASE_CALL_SITES}`
      : "No shared interactive widgets were detected, so Phases 1 and 2 do not apply. Treat every project widget under Phase 3, and still reuse a widget's own semantics parameters before wrapping it.",
    phaseLocal(result),
    RULES,
    VERIFY,
  ];
  return `${sections.join("\n\n")}\n`;
}
