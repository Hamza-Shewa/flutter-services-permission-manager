import * as fs from "fs";
import * as path from "path";
import { Language, Node as SyntaxNode, Parser } from "web-tree-sitter";
import {
  collectDartFiles,
  invocationFromArguments,
  loadDartLanguage,
  normalizePath,
  reference,
  sha256,
  stringValue,
  type Invocation,
} from "./dart-source.js";
import {
  analyzeSharedWidgets,
  buildWidgetIndex,
  identifierInputs,
  interactiveWidgetState,
  sourceFacts,
  type SourceFacts,
  type WidgetCall,
  type InteractiveWidgetState,
  type WidgetDefinition,
  DEFAULT_PREFIX_ARGS,
  DEFAULT_HINT_ARGS,
  DEFAULT_IDENTIFIER_ARGS,
  DEFAULT_LABEL_ARGS,
  type ProjectWidgetIndex,
} from "./widget-index.js";
import type { ParamRequirement } from "./widget-index.js";
import type {
  AccessibilityState,
  AutomationState,
  InteractiveFinding,
  InteractiveFileGroup,
  InteractiveScannerOptions,
  InteractiveScanResult,
  InteractionKind,
  ResolvedWidget,
  SemanticsContract,
  SemanticsEvidence,
} from "./types.js";

export { DART_GRAMMAR_SHA256, DART_GRAMMAR_VERSION, sha256 } from "./dart-source.js";

const DEFAULT_CALLBACKS = new Set([
  "onPressed", "onTap", "onLongPress", "onChanged", "onSelected", "onSubmitted",
  "onFieldSubmitted", "onEditingComplete", "onDismissed", "onDismiss", "onToggle",
  "onIncrease", "onDecrease", "onDestinationSelected", "onExpansionChanged",
]);

const KNOWN_WIDGETS: Readonly<Record<string, InteractionKind>> = {
  ElevatedButton: "button", FilledButton: "button", OutlinedButton: "button",
  TextButton: "button", IconButton: "button", FloatingActionButton: "button",
  CupertinoButton: "button", BackButton: "navigation", CloseButton: "navigation",
  MenuItemButton: "button", SubmenuButton: "button", SegmentedButton: "selection",
  ToggleButtons: "toggle", TextField: "textInput", TextFormField: "textInput",
  CupertinoTextField: "textInput", EditableText: "textInput", SearchBar: "textInput",
  DropdownButton: "selection", DropdownButtonFormField: "selection",
  PopupMenuButton: "selection", MenuAnchor: "selection", Radio: "selection",
  RadioListTile: "selection", Checkbox: "toggle", CheckboxListTile: "toggle",
  Switch: "toggle", SwitchListTile: "toggle", CupertinoSwitch: "toggle",
  Slider: "slider", RangeSlider: "slider", CupertinoSlider: "slider",
  InkWell: "gesture", InkResponse: "gesture", GestureDetector: "gesture",
  Dismissible: "gesture", Draggable: "gesture", LongPressDraggable: "gesture",
  ListTile: "navigation", NavigationRail: "navigation", NavigationBar: "navigation",
  BottomNavigationBar: "navigation", TabBar: "navigation",
  ExpansionTile: "button", ActionChip: "button", InputChip: "button", FilterChip: "selection", ChoiceChip: "selection",
  DropdownMenu: "selection", CupertinoSearchTextField: "textInput", CupertinoTextFormFieldRow: "textInput",
  CupertinoCheckbox: "toggle", CupertinoRadio: "selection",
  CupertinoSlidingSegmentedControl: "selection", CupertinoSegmentedControl: "selection", CalendarDatePicker: "selection",
  AnimatedToggleSwitch: "toggle",
  // Pin and OTP fields from common packages. They report input through onCompleted, onCodeChanged or only a
  // controller, so the callback names above do not find them.
  Pinput: "textInput", PinCodeTextField: "textInput", PinFieldAutoFill: "textInput", TextFieldPinAutoFill: "textInput",
  PinInputTextField: "textInput", PinInputTextFormField: "textInput", OtpTextField: "textInput", OTPTextField: "textInput",
  MaterialPinField: "textInput", OtpPinField: "textInput",
};

/** Tap handlers that are often put around a text field only to focus it or to open a picker for it. */
const TAP_SURFACES = new Set(["GestureDetector", "InkWell", "InkResponse"]);

/**
 * Single-child widgets that add no control of their own. A tap surface and its field count as one
 * control only when nothing but these stands between them.
 */
const PASS_THROUGH_WIDGETS = new Set([
  "Semantics", "Padding", "SizedBox", "Container", "Center", "Align", "ConstrainedBox", "DecoratedBox", "ColoredBox",
  "AbsorbPointer", "IgnorePointer", "Directionality", "Material", "Opacity", "ClipRRect", "FittedBox", "Expanded",
  "Flexible", "AutofillGroup", "Theme", "MediaQuery", "RepaintBoundary", "KeyedSubtree", "Focus", "FocusScope",
]);

/** Widgets that must keep their own type where they are used, so a `Semantics` wrapper would not compile or would break layout. */
const UNWRAPPABLE_WIDGETS: Readonly<Record<string, string>> = {
  PopupMenuItem: "PopupMenuItem must stay a PopupMenuEntry in its menu's item list; put the Semantics around its child.",
  CheckedPopupMenuItem: "CheckedPopupMenuItem must stay a PopupMenuEntry in its menu's item list; put the Semantics around its child.",
  DropdownMenuItem: "DropdownMenuItem must stay a DropdownMenuItem in its items list; put the Semantics around its child.",
  DropdownMenuEntry: "DropdownMenuEntry is not a widget; identify the DropdownMenu and select entries by their label.",
  SliverAppBar: "SliverAppBar is a sliver and cannot be the child of a box widget; identify the controls inside it.",
  Step: "Step is not a widget; identify the controls inside its content.",
};

/** Static members of SDK controls. A call to one builds a style or a list of widgets, not a control. */
const SDK_STATIC_MEMBERS = new Set(["styleFrom", "divideTiles", "of", "maybeOf", "defaultStyleOf", "themeStyleOf"]);

/** SDK widgets that are controls only when they are given one of these handlers; without one they are layout. */
const HANDLER_ONLY_WIDGETS: Readonly<Record<string, string[]>> = { ListTile: ["onTap", "onLongPress"] };

/** Widgets whose child no pointer can reach, unless the named flag switches that off. */
const POINTER_BLOCKERS: Readonly<Record<string, string>> = { AbsorbPointer: "absorbing", IgnorePointer: "ignoring" };

/** Project and package text fields (`AppTextField`, `MobileOtpField`) that a tap surface can stand for. */
const TEXT_INPUT_NAME = /(?:Text(?:Form)?Field|TextInput|PinField|OtpField|OTPField)$/;

/** A handler that does nothing but close the keyboard, with whitespace removed. */
const DISMISS_KEYBOARD = new RegExp("^(?:" + [
  String.raw`FocusScope\.of\([^()]*\)\.(?:unfocus\(\)|requestFocus\((?:new)?FocusNode\(\)\))`,
  String.raw`FocusScope\.of\([^()]*\)\.focusedChild\?\.unfocus\(\)`,
  String.raw`(?:FocusManager\.instance\.)?primaryFocus\?\.unfocus\(\)`,
  String.raw`SystemChannels\.textInput\.invokeMethod(?:<[^<>]*>)?\(['"]TextInput\.hide['"]\)`,
].join("|") + ")$");
const DISMISS_KEYBOARD_TEAR_OFF = /^(?:FocusScope\.of\([^()]*\)|(?:FocusManager\.instance\.)?primaryFocus\?)\.unfocus$/;

/** The member after the widget name in `ElevatedButton.styleFrom` or `Switch.adaptive`. */
function memberOf(invocation: Invocation): string | undefined {
  const segments = invocation.callee.split(".");
  return segments[segments.indexOf(invocation.widgetType) + 1];
}

/** True when the invocation passes `name` with a value that is not literally `null` or `false`. */
function isSet(invocation: Invocation, name: string): boolean {
  const value = invocation.named.get(name)?.text;
  return value !== undefined && value !== "null" && value !== "false";
}

function onlyDismissesKeyboard(handler: string): boolean {
  const text = handler.trim();
  if (DISMISS_KEYBOARD_TEAR_OFF.test(text.replace(/\s+/g, ""))) {
    return true;
  }
  const closure = /^\(\s*\)\s*(?:=>\s*([\s\S]+)|\{([\s\S]*)\})$/.exec(text);
  if (!closure) {
    return false;
  }
  const statements = (closure[1] ?? closure[2]).split(";").map((statement) => statement.replace(/\s+/g, "")).filter(Boolean);
  return statements.length > 0 && statements.every((statement) => DISMISS_KEYBOARD.test(statement));
}

/**
 * Things that look like a control and are not one: a static call on an SDK control, a ListTile without a
 * handler, a tap surface that is kept out of the semantics tree or that only closes the keyboard.
 */
function isInert(invocation: Invocation, callbacks: Set<string>): boolean {
  if (KNOWN_WIDGETS[invocation.widgetType] && SDK_STATIC_MEMBERS.has(memberOf(invocation) ?? "")) {
    return true;
  }
  const needed = HANDLER_ONLY_WIDGETS[invocation.widgetType];
  if (needed && !needed.some((name) => isSet(invocation, name))) {
    return true;
  }
  return isBackgroundSurface(invocation, callbacks);
}

/** A tap surface behind other content that is no control: kept out of the semantics tree, or only closing the keyboard. */
function isBackgroundSurface(invocation: Invocation, callbacks: Set<string>): boolean {
  if (!TAP_SURFACES.has(invocation.widgetType)) {
    return false;
  }
  if (invocation.named.get("excludeFromSemantics")?.text === "true") {
    return true;
  }
  const handlers = [...invocation.named.entries()].filter(([name, value]) => callbacks.has(name) && value.text !== "null");
  return handlers.length > 0 && handlers.every(([, value]) => onlyDismissesKeyboard(value.text));
}

function isTextInput(invocation: Invocation): boolean {
  const kind = KNOWN_WIDGETS[invocation.widgetType];
  return kind ? kind === "textInput" : TEXT_INPUT_NAME.test(invocation.widgetType);
}

/** A condition a node is built under; `negated` when the node is what is built where the condition fails. */
interface Condition {
  text: string;
  negated: boolean;
}

/** The text between the parentheses of an `if`. */
function ifCondition(branch: SyntaxNode): { text: string; end: number } | undefined {
  const open = branch.children.find((token) => token.type === "(");
  const close = branch.children.find((token) => token.type === ")");
  return open && close ? { text: branch.text.slice(open.endIndex - branch.startIndex, close.startIndex - branch.startIndex), end: close.startIndex } : undefined;
}

/**
 * The conditions that `parent` puts on `child` (the node or an ancestor of it): the `if` or `?:` it is a branch
 * of, and for a statement of a block the `if (...) return ...;` statements before it, which it comes after
 * only when they fail.
 */
function conditionsOver(parent: SyntaxNode, child: SyntaxNode): Condition[] {
  if (parent.type === "if_element" || parent.type === "if_statement") {
    const condition = ifCondition(parent);
    const otherwise = parent.children.find((token) => token.type === "else");
    return condition && child.startIndex > condition.end
      ? [{ text: condition.text, negated: !!otherwise && child.startIndex > otherwise.startIndex }]
      : [];
  }
  if (parent.type === "conditional_expression") {
    const branch = conditionalBranch(parent, child.startIndex + 1);
    const mark = parent.children.find((token) => token.type === "?");
    return mark && branch >= 0 ? [{ text: parent.text.slice(0, mark.startIndex - parent.startIndex), negated: branch > 0 }] : [];
  }
  if (parent.type === "switch_statement_case") {
    // `switch (index) { case 0: return First(); }`: the case holds for the one value it names; `default` says nothing.
    const subject = /^switch\s*\(([\s\S]*?)\)\s*\{/.exec(parent.parent?.parent?.text.slice(0, 300) ?? "")?.[1];
    const pattern = parent.namedChildren.find((part) => part.type.endsWith("pattern"))?.text;
    return subject && pattern ? [{ text: `${subject.trim()} == ${pattern}`, negated: false }] : [];
  }
  if (parent.type === "switch_expression_case") {
    // `switch (index) { 0 => First(), _ => Row() }`: an arm holds for the values it names; `_` is every other one.
    const subject = parent.parent?.namedChildren.find((part) => part.type === "parenthesized_expression")?.text.replace(/^\(|\)$/g, "").trim();
    const pattern = parent.text.includes("=>") ? parent.text.slice(0, parent.text.indexOf("=>")).trim() : "";
    return subject && pattern && !/^_(?:\s|$)/.test(pattern) ? [{ text: `${subject} == ${pattern}`, negated: false }] : [];
  }
  if (parent.type === "block") {
    return parent.namedChildren
      .filter((statement) => statement.type === "if_statement" && statement.endIndex <= child.startIndex &&
        !statement.children.some((token) => token.type === "else") && /\breturn\b/.test(statement.text))
      .map((statement) => ({ text: ifCondition(statement)?.text ?? "", negated: true }));
  }
  return [];
}

/** The condition a node is built under, when `child` (the node or an ancestor of it) is the "then" part of `branch`. */
function conditionOver(branch: SyntaxNode, child: SyntaxNode): string | undefined {
  return branch.type === "block" ? undefined : conditionsOver(branch, child).find((condition) => !condition.negated)?.text;
}

/**
 * Called on the result of `map`, these say that it was the `map` of an Option, an Either or a nullable wrapper:
 * none of them is a member of Iterable. (`fold` is, so `either.map(...).fold(...)` still reads as a list.)
 */
const ONE_VALUE_RESULT = /^\s*[?!]?\.\s*(?:getOrElse|getOrNull|getOrThrow|toNullable|orElse|orNull|match|valueOrNull|toOption|toEither)\b/;

/** Widgets that build their items as pages and show one of them. */
const ONE_PAGE_AT_A_TIME = /(?:^|\.)\w*(?:PageView|Carousel|Swiper|Pager)\w*(?:\.|$)/;

/**
 * True when a pager is written with a viewport fraction below 1, in its own arguments or in the
 * `PageController` it is given, so that the neighbours of the current page are on screen with it.
 * Anything that is not a literal number says nothing, and then the pager counts as showing one page.
 */
function showsSeveralPages(pagerArguments: string, source: string): boolean {
  const fraction = (text: string) => /\bviewportFraction\s*:\s*([\d.]+)\s*[,)]/.exec(text)?.[1];
  if (/\bviewportFraction\s*:/.test(pagerArguments)) {
    return Number(fraction(pagerArguments) ?? "1") < 1;
  }
  const controller = /\bcontroller\s*:\s*([A-Za-z_$][\w$]*)\s*[,)]/.exec(pagerArguments)?.[1];
  const declared = controller
    ? new RegExp(`(?<![\\w$])${controller.replace(/\$/g, "\\$")}\\s*=\\s*(?:new\\s+)?PageController\\s*\\(([^;]*)\\)\\s*;`).exec(source)?.[1]
    : undefined;
  return Number((declared && fraction(`${declared})`)) ?? "1") < 1;
}

/** What makes a closure run once per item, if anything: the argument it is, or the method it is handed to. */
function repeatKind(closure: SyntaxNode, source: string): InteractiveFinding["repeatedBy"] {
  const holder = closure.parent;
  // `itemCount: 1`, `childCount: 1`: a list that is written with one item.
  const call = holder?.type === "named_argument" || holder?.type === "argument" ? holder.parent : undefined;
  if (call?.namedChildren.some((argument) => argument.type === "named_argument" && /^(?:itemCount|childCount)\s*:\s*1$/.test(argument.text.trim()))) {
    return undefined;
  }
  if (holder?.type === "named_argument") {
    const label = holder.namedChildren.find((child) => child.type === "label")?.text.replace(/\s*:\s*$/, "") ?? "";
    // `PopupMenuButton.itemBuilder: (context) => [...]` builds the whole list once: a per-item builder also gets the item.
    const params = closure.namedChildren.find((part) => part.type === "formal_parameter_list")?.text.replace(/^\(|\)$/g, "") ?? "";
    const names = params.split(",").map((param) => param.trim()).filter((param) => param.length > 0);
    // `PageView.builder`, `CarouselSlider.builder`: one page is on screen at a time, unless the pages are narrower than the screen.
    if (holder.parent && ONE_PAGE_AT_A_TIME.test(calleeBefore(source, holder.parent.startIndex)) && !showsSeveralPages(holder.parent.text, source)) {
      return undefined;
    }
    // `CupertinoTabScaffold.tabBuilder`, `pageBuilder`: the tab or page that is asked for is the one on screen.
    if (/^(?:tab|page)Builder$/.test(label)) {
      return undefined;
    }
    if (names.length > 1 && /(?:^i|I)temBuilder$|^separatorBuilder$/.test(label)) {
      return "itemBuilder";
    }
    // `ListWheelChildBuilderDelegate(builder: (context, index) => Row())`.
    if (names.length > 1 && label === "builder" && holder.parent && /ChildBuilderDelegate$/.test(calleeBefore(source, holder.parent.startIndex))) {
      return "itemBuilder";
    }
    // `widgetBuilder: (index) => Row(...)`: a named builder that is handed the index builds one per item.
    // A plain `builder:` is not one: `BlocBuilder<TabCubit, int>(builder: (context, index) => ...)`.
    return /[a-z]Builder$/.test(label) && names.some((param) => /(?:^|\s)(?:index|idx|i)$/.test(param)) ? "itemBuilder" : undefined;
  }
  if (holder?.type === "argument" && holder.parent?.type === "arguments") {
    const callee = source.slice(Math.max(0, holder.parent.startIndex - 60), holder.parent.startIndex);
    if (/\b(?:List|Iterable)\s*(?:<[^<>]*>)?\s*\.\s*generate\s*(?:<[^<>]*>)?\s*$/.test(callee)) {
      return "List.generate";
    }
    // `SliverChildBuilderDelegate((context, index) => Row())`: the builder is its first, unnamed argument.
    if (/\bSliverChildBuilderDelegate\s*$/.test(callee)) {
      return "itemBuilder";
    }
    // `option.map((value) => Chip(value)).getOrElse(...)`: what is asked of the result is asked of one value, not of a list.
    if (/\.\s*(?:map|mapIndexed|expand)\s*(?:<[^<>]*>)?\s*$/.test(callee) &&
        !ONE_VALUE_RESULT.test(source.slice(holder.parent.endIndex, holder.parent.endIndex + 60))) {
      return "map";
    }
  }
  return undefined;
}

/**
 * True when one of the conditions tells the items apart by one of `names` (the item, its index, a parameter
 * that carries one of them) in a way that may leave one item: `==` where the condition holds, `!=` where it
 * fails, and `<` or `>` on either side, since nothing says which side is the single one.
 */
function picksOne(names: string[], conditions: Condition[]): boolean {
  if (names.length === 0) {
    return false;
  }
  // The name, something of it (`item.id`) or the name plus or minus a number, on either side of the comparison.
  // `(index - 1) % 3 == 0` is not one: it holds for many items.
  const any = names.map((name) => name.replace(/\$/g, "\\$")).join("|");
  const operator = "(==|!=|<=?|>=?)";
  const compared = [
    new RegExp(`(?<![\\w$.])(?:${any})(?:\\s*[?!]?\\.\\s*[\\w$]+)*(?:\\s*[-+]\\s*\\d+)?\\s*${operator}`, "g"),
    new RegExp(`${operator}\\s*(?:${any})(?:[?!]?\\.[\\w$]+)*(?![\\w$.(])`, "g"),
  ];
  // A bound of the whole list (`items.length`, `itemCount`, `total`): below it are the items, at or past it is what comes after them.
  const boundAfter = /^\s*[\w$.?!]*(?:\.\s*length|[cC]ount|[tT]otal)\b/;
  const boundBefore = /(?:\.\s*length|[cC]ount|[tT]otal)(?:\s*[-+]\s*\d+)?\s*$/;
  return conditions.some((condition) => {
    const text = condition.text.replace(/=>/g, " ").replace(/\b(?:widget|this)\s*\.\s*/g, "");
    return compared.some((pattern, side) => [...text.matchAll(pattern)].some((match) => {
      if (match[1] === "==" || match[1] === "!=") {
        return match[1] === "==" ? !condition.negated : condition.negated;
      }
      const bounded = side === 0
        ? boundAfter.test(text.slice(match.index + match[0].length))
        : boundBefore.test(text.slice(0, match.index));
      if (!bounded) {
        return true;
      }
      // `index < items.length` and `items.length > index` hold for the items; where they fail, one row is left.
      const belowBound = (match[1].startsWith("<")) === (side === 0);
      return belowBound === condition.negated;
    }));
  });
}

/** Widgets that are given all their pages or tabs and show one of them. */
const ONE_OF_ITS_CHILDREN = /(?:^|\.)(?:TabBarView|IndexedStack)$/;

/**
 * True when what a per-item construct builds (`items.map(...)`, `List.generate(...)`, a `for` element) is the
 * list an argument of a pager, a tab view or an indexed stack is given: one of the items is on screen.
 */
function listsOneAtATime(construct: SyntaxNode, source: string): boolean {
  for (let node = construct.parent; node; node = node.parent) {
    if (node.type === "named_argument") {
      const call = node.parent;
      const callee = call ? calleeBefore(source, call.startIndex) : "";
      return !!call && (ONE_OF_ITS_CHILDREN.test(callee) || (ONE_PAGE_AT_A_TIME.test(callee) && !showsSeveralPages(call.text, source)));
    }
    if (/^(?:arguments|function_expression|function_body|block|class_definition)$/.test(node.type)) {
      return false;
    }
  }
  return false;
}

/**
 * The nearest construct that builds its body once per item, so one source line becomes several widgets.
 * A branch that picks one item out (`if (index == 0)`) is built once, whatever surrounds it.
 */
function repeatContext(node: SyntaxNode, source: string): { kind: NonNullable<InteractiveFinding["repeatedBy"]>; id: number } | undefined {
  let conditions: Condition[] = [];
  for (let child = node, current = node.parent; current && current.type !== "class_definition"; child = current, current = current.parent) {
    if (current.type === "for_element" || current.type === "for_statement") {
      const variable = /\bfor\s*\(\s*(?:[\w<>?.]+\s+)*?([A-Za-z_$][\w$]*)\s*(?:in\b|=)/.exec(current.text.slice(0, 200))?.[1];
      if (!picksOne(variable ? [variable] : [], conditions) && !listsOneAtATime(current, source)) {
        return { kind: "for", id: current.id };
      }
      conditions = [];
      continue;
    }
    // What is handed to a call that shows it somewhere else (`showDialog(builder: ...)`, `Navigator.push(...)`) is built when that runs, once.
    if (current.type === "arguments" && SHOWING_CALL.test(calleeBefore(source, current.startIndex).split(".").pop() ?? "")) {
      return undefined;
    }
    conditions.push(...conditionsOver(current, child));
    const kind = current.type === "function_expression" ? repeatKind(current, source) : undefined;
    if (!kind) {
      // What a handler builds (`onTap: () => showDialog(builder: ...)`) is built when it runs, once.
      const label = current.type === "function_expression" && current.parent?.type === "named_argument"
        ? current.parent.namedChildren.find((part) => part.type === "label")?.text ?? ""
        : "";
      if (/^on[A-Z]/.test(label)) {
        return undefined;
      }
      // `PopupMenuButton(itemBuilder: (context) => [...])`: the entries of a menu, which is open for one row at a time.
      if (/^itemBuilder\b/.test(label) && (current.namedChildren.find((part) => part.type === "formal_parameter_list")?.namedChildren.length ?? 0) < 2) {
        return undefined;
      }
      continue;
    }
    const params = current.namedChildren.find((part) => part.type === "formal_parameter_list")?.text.match(/[A-Za-z_$][\w$]*/g) ?? [];
    const construct = current.parent?.type === "argument" ? current.parent.parent : current;
    if (!picksOne(params, conditions) && !(construct && listsOneAtATime(construct, source))) {
      return { kind, id: current.id };
    }
    conditions = [];
  }
  return undefined;
}

/** Widgets that show one of their children at a time. */
const ONE_CHILD_AT_A_TIME = /\b(?:PageView|TabBarView|IndexedStack|AnimatedCrossFade)\s*$/;

/** Constructs that can leave what is below them unbuilt, or build it later. */
const isConditional = (type: string) => type.startsWith("function") || type.startsWith("if_") ||
  type.startsWith("switch_") || type === "conditional_expression";

/** How much a construct can keep what is below it out: 0 nothing, 1 a plain `if` element or `?:`, 2 anything else. */
function crossing(node: SyntaxNode): 0 | 1 | 2 {
  if (!isConditional(node.type)) {
    return 0;
  }
  // `if (value case Pattern(:final name))` also declares names, so the same text may mean something else below it.
  const plain = (node.type === "if_element" || node.type === "conditional_expression") && !/\bcase\b/.test(node.text.slice(0, 200));
  return plain ? 1 : 2;
}

/**
 * True when nothing says that a list of widgets is taken apart: it is not read by index where it stands, not kept
 * in a field or a top-level variable (the pages of a tab bar), and a local that holds it is neither read by
 * index nor handed to a widget that shows one child at a time.
 */
function shownAsAWhole(list: SyntaxNode, source: string): boolean {
  if (/^\s*(?:\[|[?!]?\.\s*elementAt\b)/.test(source.slice(list.endIndex, list.endIndex + 24))) {
    return false;
  }
  const holder = list.parent;
  if (holder?.type === "initialized_identifier" || holder?.type === "static_final_declaration") {
    return false;
  }
  if (holder?.type !== "initialized_variable_definition") {
    return true;
  }
  const name = holder.namedChildren.find((child) => child.type === "identifier")?.text;
  let scope: SyntaxNode | null = holder;
  while (scope && scope.type !== "function_body" && scope.type !== "function_expression_body") {
    scope = scope.parent;
  }
  if (!name || !scope) {
    return false;
  }
  const escaped = name.replace(/\$/g, "\\$");
  const after = source.slice(holder.endIndex, scope.endIndex);
  return !new RegExp(`(?<![\\w$.])${escaped}\\s*(?:\\[|[?!]?\\.\\s*elementAt\\b)`).test(after) &&
    !new RegExp(`\\b(?:PageView|TabBarView|IndexedStack|AnimatedCrossFade)\\s*\\((?:[^()]|\\([^()]*\\))*(?<![\\w$.])${escaped}(?![\\w$])`).test(after);
}

/**
 * How two nodes built by one list or argument list stand to each other:
 *  - `always`: nothing in between could keep one of them out (no `if`, no conditional, no closure),
 *  - `with-the-other`: one of them is under `if`s or `?:` that the other is not under, so whenever that one
 *    is built the other is there too,
 *  - undefined: both are conditional, or something else is in between. Nothing says they meet.
 */
function togetherness(left: SyntaxNode, right: SyntaxNode, source: string): "always" | "with-the-other" | undefined {
  const crossedBelow = new Map<number, number>();
  let crossed = 0;
  for (let node = left.parent; node; node = node.parent) {
    crossedBelow.set(node.id, crossed);
    crossed = Math.max(crossed, crossing(node));
  }
  crossed = 0;
  for (let node = right.parent; node; node = node.parent) {
    const other = crossedBelow.get(node.id);
    if (other !== undefined) {
      if (Math.max(crossed, other) === 2 || (crossed === 1 && other === 1) || (node.type !== "list_literal" && node.type !== "arguments")) {
        return undefined;
      }
      if (node.type === "list_literal" && !shownAsAWhole(node, source)) {
        return undefined;
      }
      // The call both belong to: its `children:` list, or two of its arguments (`firstChild:` and `secondChild:`).
      const call = node.type === "arguments" ? node : node.parent?.type === "named_argument" ? node.parent.parent : undefined;
      if (call && ONE_CHILD_AT_A_TIME.test(source.slice(Math.max(0, call.startIndex - 40), call.startIndex))) {
        return undefined;
      }
      return crossed + other === 0 ? "always" : "with-the-other";
    }
    crossed = Math.max(crossed, crossing(node));
  }
  return undefined;
}

/** True when both nodes are built by one list or argument list and nothing could keep one of them out. Two such widgets are on screen together. */
function builtTogether(left: SyntaxNode, right: SyntaxNode, source: string): boolean {
  return togetherness(left, right, source) === "always";
}

/** Methods that put what their closure returns where they stand: one widget per item, or per case of a state. */
const PLACING_CALLS = new Set(["map", "mapIndexed", "expand", "generate", "when", "maybeWhen", "whenOrNull", "maybeMap", "mapOrNull", "fold"]);

/** Static methods that show what they are given somewhere else: `Navigator.push`, `Get.to`, `AppDialogs.show`. */
const SHOWING_CALL = /^(?:show|push|pop|go|navigate|open|present|launch)(?=[A-Z_]|$)|^(?:to|off|offAll|dialog|bottomSheet)$/;

/** The dotted name in front of an argument list, without type arguments: `Navigator.of(context).push<void>(` -> `push`. */
function calleeBefore(source: string, offset: number): string {
  let end = offset;
  while (end > 0 && /\s/.test(source[end - 1])) {
    end--;
  }
  if (source[end - 1] === ">") {
    let depth = 0;
    for (let position = end - 1; position >= 0 && end - position < 200; position--) {
      depth += source[position] === ">" ? 1 : source[position] === "<" ? -1 : 0;
      if (depth === 0) {
        end = position;
        break;
      }
    }
  }
  const match = /[A-Za-z_$][\w$]*(?:\s*[?!]?\s*\.\s*[A-Za-z_$][\w$]*)*\s*$/.exec(source.slice(Math.max(0, end - 200), end));
  return match ? match[0].replace(/[\s?!]+/g, "") : "";
}

/** What calls a method once per item when its name is handed over instead of a closure, if anything. */
function tearOffKind(site: SyntaxNode, source: string): InteractiveFinding["repeatedBy"] {
  const holder = site.parent;
  if (!holder || site.nextNamedSibling?.type === "selector") {
    return undefined;
  }
  if (holder.type === "named_argument") {
    const label = holder.namedChildren.find((child) => child.type === "label")?.text.replace(/\s*:\s*$/, "") ?? "";
    return /(?:^i|I)temBuilder$|^separatorBuilder$/.test(label) ? "itemBuilder" : undefined;
  }
  if (holder.type === "argument" && holder.parent?.type === "arguments") {
    const callee = calleeBefore(source, holder.parent.startIndex);
    if (/(?:^|\.)SliverChildBuilderDelegate$/.test(callee)) {
      return "itemBuilder";
    }
    return /\.(?:map|mapIndexed|expand)$/.test(callee) && !ONE_VALUE_RESULT.test(source.slice(holder.parent.endIndex, holder.parent.endIndex + 60)) ? "map" : undefined;
  }
  return undefined;
}

/** Whether a node is part of what its widget shows, and the per-item construct it is built under, if any. */
interface Placement {
  /** True when the node is in what `build` returns, directly or through methods and getters of the class that return widgets. */
  built: boolean;
  /** The per-item construct. `line` is set when it is not around the node itself but around a call of the method the node is in. */
  repeat?: { kind: NonNullable<InteractiveFinding["repeatedBy"]>; line?: number };
  /**
   * True when a condition in the class tells instances or calls apart by a parameter of the widget or of the
   * method (`if (position == 0)`, `if (index < names.length)`): the node may be built for one item only, so a
   * per-item construct around the widget or around the method says nothing about it.
   */
  selective: boolean;
  /** Parameters of the widget that have to be on (`if (showMenu)`) or off (`if (!compact)`) for the node to be built. */
  requires: ParamRequirement[];
}

const NOT_BUILT: Placement = { built: false, selective: false, requires: [] };

/** What the conditions around a node ask of the parameters of its widget, where a condition is nothing but one parameter. */
function requirements(conditions: Condition[], owner: WidgetDefinition | undefined, inState: boolean): ParamRequirement[] {
  const params = new Set(owner?.constructors.flatMap((constructor) => constructor.params).map((param) => param.name) ?? []);
  const found: ParamRequirement[] = [];
  for (const condition of conditions) {
    const match = /^(!?)\s*(widget\s*\.\s*)?([A-Za-z_$][\w$]*)\s*(?:(==|!=)\s*null)?$/.exec(condition.text.trim());
    // In a State class a bare name is a member of the state, not the parameter.
    if (match && params.has(match[3]) && (match[2] || !inState)) {
      const flips = [match[1] === "!", match[4] === "==", condition.negated].filter(Boolean).length;
      found.push({ param: match[3], on: flips % 2 === 0 });
    }
  }
  return found;
}

/**
 * Reads where a node stands in its widget. A widget is counted as built with its class only when nothing on
 * the way up could build it later or somewhere else: no `on...:` handler, no call that is handed the widget
 * (a function, a method, a static of a project class that is no widget, anything named show/push/go/open...),
 * no route, no local function, and a local variable only when every use of it is built here too.
 */
function placementReader(source: string, relativePath: string, index: ProjectWidgetIndex): (node: SyntaxNode) => Placement {
  type Member = { returnsWidget: boolean };
  const memberCache = new Map<number, Map<string, Member>>();
  const nameOf = (body: SyntaxNode) => {
    const signature = body.previousNamedSibling?.text ?? "";
    return /\bget\s+([A-Za-z_$][\w$]*)/.exec(signature)?.[1] ?? /([A-Za-z_$][\w$]*)\s*(?:<[^()]*>)?\s*\(/.exec(signature)?.[1];
  };
  const membersOf = (classNode: SyntaxNode): Map<string, Member> => {
    let members = memberCache.get(classNode.id);
    if (!members) {
      members = new Map();
      const body = classNode.namedChildren.find((child) => child.type === "class_body");
      for (const child of body?.namedChildren ?? []) {
        const name = child.type === "function_body" ? nameOf(child) : undefined;
        if (name) {
          const signature = (child.previousNamedSibling?.text ?? "").trim();
          members.set(name, { returnsWidget: /^(?:[\w.]*Widget\??|(?:List|Iterable)<\s*[\w.]*Widget\??\s*>)\s/.test(signature) });
        }
      }
      memberCache.set(classNode.id, members);
    }
    return members;
  };
  /** The places in `scope` where a member or local of this name is read. */
  const referencesTo = (scope: SyntaxNode, name: string): SyntaxNode[] => {
    const found: SyntaxNode[] = [];
    const pattern = new RegExp(`(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
    for (const match of scope.text.matchAll(pattern)) {
      const offset = scope.startIndex + match.index;
      if (!/(?:^|[^\w$.])(?:this\s*\.\s*)?$/.test(source.slice(Math.max(0, offset - 16), offset))) {
        continue;
      }
      const node = scope.descendantForIndex(offset);
      if (node?.type !== "identifier" || node.parent?.type === "label") {
        continue;
      }
      let declaration = false;
      for (let up = node.parent; up && up.id !== scope.id; up = up.parent) {
        declaration = declaration || /signature$/.test(up.type);
      }
      if (!declaration) {
        found.push(node);
      }
    }
    return found;
  };
  /** True when the call these arguments belong to builds them where it stands. */
  const placesArguments = (args: SyntaxNode, classNode: SyntaxNode, depth: number): boolean => {
    const callee = calleeBefore(source, args.startIndex);
    const segments = callee.split(".");
    const last = segments[segments.length - 1];
    if (PLACING_CALLS.has(last)) {
      return true;
    }
    // `rows.add(Row())` on a local list: built where the list is, when every other use of the list is built here.
    if (segments.length === 2 && /^(?:add|addAll|insert|insertAll)$/.test(last) && depth < 3) {
      let body: SyntaxNode | null = args;
      while (body && !(body.type === "function_body" && body.parent?.type === "class_body")) {
        body = body.parent;
      }
      const uses = body
        ? referencesTo(body, segments[0]).filter((use) => use.parent?.type !== "initialized_variable_definition" &&
          !/^\s*[?!]?\.\s*(?:add|addAll|insert|insertAll|clear|length|isEmpty|isNotEmpty)\b/.test(source.slice(use.endIndex, use.endIndex + 16)))
        : [];
      return uses.length > 0 && uses.every((use) => !!homeOf(use, depth + 1));
    }
    const type = segments.find((segment) => /^_*[A-Z]/.test(segment));
    if (!type) {
      // A function or a method: only a method of this class that returns a widget is known to build what it gets.
      return segments.length === 1 && !!membersOf(classNode).get(last)?.returnsWidget;
    }
    if ((last !== type && SHOWING_CALL.test(last)) || /Route(?:Builder)?$/.test(type)) {
      return false;
    }
    return !index.isNonWidgetClass(relativePath, type);
  };
  /** The class member a node is written in, or undefined when something on the way up builds it later or elsewhere. */
  const homeOf = (node: SyntaxNode, depth = 0): { classNode: SyntaxNode; body: SyntaxNode } | undefined => {
    let classNode: SyntaxNode | null = node;
    while (classNode && classNode.type !== "class_definition") {
      classNode = classNode.parent;
    }
    if (!classNode) {
      return undefined;
    }
    const locals: SyntaxNode[] = [];
    for (let current = node.parent; current && current.id !== classNode.id; current = current.parent) {
      if (current.type === "function_body" && current.parent?.type === "class_body") {
        // A widget kept in a local is built here only when every use of the local is.
        for (const local of locals) {
          const name = local.namedChildren.find((child) => child.type === "identifier")?.text;
          const uses = name && depth < 3 ? referencesTo(current, name).filter((use) => use.startIndex > local.endIndex) : [];
          if (uses.length === 0 || !uses.every((use) => !!homeOf(use, depth + 1))) {
            return undefined;
          }
        }
        return { classNode, body: current };
      }
      if (current.type === "initialized_variable_definition") {
        locals.push(current);
      } else if (current.type === "assignment_expression" || current.type === "local_function_declaration" || current.type === "lambda_expression") {
        return undefined;
      } else if (current.type === "function_expression" && current.parent?.type === "named_argument" &&
        /^on[A-Z]/.test(current.parent.namedChildren.find((part) => part.type === "label")?.text ?? "")) {
        return undefined;
      } else if (current.type === "arguments" && !placesArguments(current, classNode, depth)) {
        return undefined;
      }
    }
    return undefined;
  };
  const throughMember = new Map<string, Placement>();
  const read = (node: SyntaxNode, open: Set<string>): Placement => {
    const home = homeOf(node);
    if (!home) {
      return NOT_BUILT;
    }
    const lexical = repeatContext(node, source);
    const direct = lexical ? { kind: lexical.kind } : undefined;
    const name = nameOf(home.body);
    const conditions: Condition[] = [];
    for (let child = node, current = node.parent; current && current.id !== home.classNode.id; child = current, current = current.parent) {
      conditions.push(...conditionsOver(current, child));
    }
    const owner = index.ownerAt(relativePath, node.startIndex);
    const signature = home.body.previousNamedSibling?.text ?? "";
    const names = [
      ...(owner?.constructors.flatMap((constructor) => constructor.params).map((param) => param.name) ?? []),
      ...signature.slice(signature.indexOf("(") + 1).split(",").map((param) => /([A-Za-z_$][\w$]*)\s*(?:=.*)?[)\]}\s]*$/.exec(param)?.[1] ?? "").filter(Boolean),
    ];
    const selective = picksOne(names, conditions);
    const requires = requirements(conditions, owner, inStateClass(node));
    if (name === "build") {
      return { built: true, repeat: direct, selective, requires };
    }
    // A method or getter: built where the class reads it, and once per item when one of those places is.
    const key = `${home.classNode.id}:${name}`;
    let through = throughMember.get(key);
    if (!through) {
      through = NOT_BUILT;
      if (name && membersOf(home.classNode).get(name)?.returnsWidget && !open.has(key)) {
        open.add(key);
        const sites = referencesTo(home.classNode, name).map((site) => {
          const placement = read(site, open);
          // `itemBuilder: _row`, `items.map(_row)`: the method is handed over and called once per item.
          const tearOff = placement.built && !placement.repeat ? tearOffKind(site, source) : undefined;
          return { site, placement: tearOff ? { ...placement, repeat: { kind: tearOff } } : placement };
        }).filter((entry) => entry.placement.built);
        open.delete(key);
        const repeated = sites.find((entry) => entry.placement.repeat);
        if (sites.length > 0) {
          through = {
            built: true,
            repeat: repeated && { kind: repeated.placement.repeat!.kind, line: repeated.placement.repeat!.line ?? repeated.site.startPosition.row + 1 },
            // One place that is selective makes the method so, and what any of them requires is required.
            selective: sites.some((entry) => entry.placement.selective),
            requires: sites.flatMap((entry) => entry.placement.requires),
          };
        }
      }
      if (open.size === 0) {
        throughMember.set(key, through);
      }
    }
    const narrowed = selective || through.selective;
    return through.built
      ? { built: true, repeat: direct ?? (narrowed ? undefined : through.repeat), selective: narrowed, requires: [...requires, ...through.requires] }
      : NOT_BUILT;
  };
  return (node) => read(node, new Set());
}

/** Constructor parameters a control can depend on: named ones that may be left out. */
function activationParams(owner: WidgetDefinition): Set<string> {
  const names = new Set<string>();
  for (const param of owner.constructors.flatMap((constructor) => constructor.params)) {
    const positional = !param.required && !param.hasDefault && !param.nullable;
    const alwaysOn = param.hasDefault && !["false", "null"].includes(param.defaultValue?.trim() ?? "");
    if (!positional && !alwaysOn) {
      names.add(param.name);
    }
  }
  return names;
}

/** True when the node is written in a `State<...>` class rather than in the widget class itself. */
function inStateClass(node: SyntaxNode): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === "class_definition") {
      return /\bextends\s+(?:State|[\w$.]*State)\s*</.test(current.text.slice(0, current.text.indexOf("{") + 1 || 200));
    }
  }
  return false;
}

/** Parameters of the owning widget named by the conditions this node is built under (`if (showClose) ...`). */
function guardParams(node: SyntaxNode, paramOf: (text: string | undefined) => string | undefined): string[] {
  const found: string[] = [];
  for (let child = node, current = node.parent; current && current.type !== "class_definition"; child = current, current = current.parent) {
    const condition = conditionOver(current, child);
    const name = paramOf(/^\s*([\w$.]+)\s*(?:!=\s*null)?\s*$/.exec(condition ?? "")?.[1]);
    if (name) {
      found.push(name);
    }
  }
  return found;
}

/** Reads an expression as one of the owner's optional parameters, if it is nothing but that. */
function paramReader(node: SyntaxNode, owner: WidgetDefinition): (text: string | undefined) => string | undefined {
  const params = activationParams(owner);
  // In a State class a bare name is a field of the state (`late bool visible = widget.visible`), not the parameter.
  const reference = inStateClass(node) ? /^widget\.([A-Za-z_$][\w$]*)$/ : /^(?:widget\.)?([A-Za-z_$][\w$]*)$/;
  return (text) => {
    const name = reference.exec(text?.trim() ?? "")?.[1];
    return name && params.has(name) ? name : undefined;
  };
}

/**
 * The parameters of the owning widget that this control needs to be a control at all: the flag it is built
 * under, or the optional handler a tap surface forwards. Undefined when it is always a control.
 */
function activatedBy(
  invocation: Invocation,
  owner: WidgetDefinition | undefined,
  callbacks: Set<string>,
  invokedActivators: string[] | undefined,
): string[] | undefined {
  if (!owner) {
    return undefined;
  }
  const paramOf = paramReader(invocation.node, owner);
  const guards = guardParams(invocation.node, paramOf);
  if (guards.length > 0) {
    return [...new Set(guards)];
  }
  let values: string[];
  if (invokedActivators) {
    values = invokedActivators.filter((name) => isSet(invocation, name)).map((name) => invocation.named.get(name)!.text.trim());
  } else if (TAP_SURFACES.has(invocation.widgetType) || HANDLER_ONLY_WIDGETS[invocation.widgetType]) {
    values = [...invocation.named.entries()].filter(([name, value]) => callbacks.has(name) && value.text !== "null").map(([, value]) => value.text.trim());
  } else {
    return undefined;
  }
  const names = values.map((value) => paramOf(value) ??
    paramOf(/^([\w$.]+)\s*(?:==|!=)\s*null\s*(?:\?|$)/.exec(value)?.[1]) ??
    paramOf(/^\(\s*\)\s*(?:=>|\{)\s*([\w$.]+)\?\.call\(\)\s*;?\s*\}?$/.exec(value)?.[1]));
  return values.length > 0 && names.every((name) => !!name) ? [...new Set(names as string[])] : undefined;
}

/** True when the expression these arguments belong to is an element of a list with more elements after it. */
function hasLaterSibling(node: SyntaxNode): boolean {
  for (let child = node, current = node.parent; current; child = current, current = current.parent) {
    if (current.type === "list_literal") {
      return current.namedChildren.some((other) => other.type !== "comment" && other.startIndex >= child.endIndex);
    }
    if (current.type === "arguments" || current.type === "function_body") {
      return false;
    }
  }
  return false;
}

function within(inner: { startOffset: number; endOffset: number }, outer: { startOffset: number; endOffset: number }): boolean {
  return inner.startOffset >= outer.startOffset && inner.endOffset <= outer.endOffset;
}

/** The members of `invocations` that are not nested inside another member. */
function outermost(invocations: Invocation[]): Invocation[] {
  return invocations.filter((candidate) => !invocations.some((other) => other !== candidate && within(candidate, other)));
}

/** The class a node is written in and the name of the method or getter of that class it belongs to. */
function enclosingMember(node: SyntaxNode): { classId?: number; member?: string } {
  let member: string | undefined;
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === "function_body") {
      const signature = current.previousNamedSibling?.text ?? "";
      member = /\bget\s+([A-Za-z_$][\w$]*)/.exec(signature)?.[1] ?? /([A-Za-z_$][\w$]*)\s*(?:<[^()]*>)?\s*\(/.exec(signature)?.[1];
    } else if (current.type === "class_definition") {
      return { classId: current.id, member };
    }
  }
  return { member };
}

/** Which branch of `condition ? a : b` (or a chain of them) an offset is in; -1 inside the condition. */
function conditionalBranch(conditional: SyntaxNode, offset: number): number {
  let branch = -1;
  for (const child of conditional.children) {
    if (child.startIndex >= offset) {
      break;
    }
    if (child.type === "?" && branch < 0) {
      branch = 0;
    } else if (child.type === ":" && branch >= 0) {
      branch++;
    }
  }
  return branch;
}

/** True when the two invocations are alternatives of one conditional expression, so only one of them is ever built. */
function areAlternatives(left: Invocation, right: Invocation): boolean {
  const ancestors = new Set<number>();
  for (let node: SyntaxNode | null = left.node; node; node = node.parent) {
    ancestors.add(node.id);
  }
  for (let node: SyntaxNode | null = right.node; node; node = node.parent) {
    if (ancestors.has(node.id)) {
      if (node.type !== "conditional_expression") {
        return false;
      }
      const leftBranch = conditionalBranch(node, left.startOffset);
      const rightBranch = conditionalBranch(node, right.startOffset);
      return leftBranch >= 0 && rightBranch >= 0 && leftBranch !== rightBranch;
    }
  }
  return false;
}

/** True when `invocation` is the whole of an argument value, apart from a leading `const` or `new`. */
function isWholeValue(value: { startOffset: number; endOffset: number }, invocation: Invocation, source: string): boolean {
  return value.endOffset === invocation.endOffset && value.startOffset <= invocation.startOffset &&
    /^(?:const|new)?\s*$/.test(source.slice(value.startOffset, invocation.startOffset));
}

/** The pass-through widgets whose `child:` chain leads from `target` up to the top of its expression. */
function passThroughParents(target: Invocation, invocations: Invocation[], source: string): Invocation[] {
  const chain: Invocation[] = [];
  for (let current = target, depth = 0; depth < 12; depth++) {
    const parent = invocations.find((candidate) => PASS_THROUGH_WIDGETS.has(candidate.widgetType) &&
      !!candidate.named.get("child") && isWholeValue(candidate.named.get("child")!, current, source));
    if (!parent) {
      break;
    }
    chain.push(parent);
    current = parent;
  }
  return chain;
}

/** Why `invocation` cannot be the child of a new `Semantics` wrapper where it stands, if that is the case. */
function wrapBlockedReason(invocation: Invocation, invocations: Invocation[], source: string): string | undefined {
  const byType = UNWRAPPABLE_WIDGETS[invocation.widgetType];
  if (byType) {
    return byType;
  }
  for (const parent of invocations) {
    if (parent === invocation || !within(invocation, parent)) {
      continue;
    }
    for (const [name, value] of parent.named) {
      if (!isWholeValue(value, invocation, source)) {
        continue;
      }
      if (name === "appBar" || (name === "bottom" && /AppBar$/.test(parent.widgetType))) {
        return `${invocation.widgetType} is the value of ${parent.widgetType}.${name}, which needs a PreferredSizeWidget, and a Semantics wrapper is not one. Identify the controls inside it, or wrap it in a PreferredSize whose child is the Semantics.`;
      }
    }
  }
  return undefined;
}

const OPAQUE_WIDGETS: Readonly<Record<string, string>> = {
  WebView: "WebView contents require a DOM/runtime adapter.",
  WebViewWidget: "WebView contents require a DOM/runtime adapter.",
  AndroidView: "Native Android view contents are opaque to Dart source scanning.",
  UiKitView: "Native iOS view contents are opaque to Dart source scanning.",
  PlatformViewLink: "Platform view contents require runtime inspection.",
  GoogleMap: "Map hit regions require runtime inspection or manual declarations.",
  CustomPaint: "Custom-painted hit regions cannot be inferred statically.",
};


function expressionState(expression: string | undefined): AutomationState {
  if (!expression) {
    return "missing";
  }
  return stringValue(expression) === undefined ? "dynamic" : "present";
}

function enclosingClassName(node: SyntaxNode): string | undefined {
  let current: SyntaxNode | null = node;
  while (current) {
    if (current.type === "class_definition") {
      return /\bclass\s+([A-Za-z_$][\w$]*)/.exec(current.text.slice(0, 300))?.[1];
    }
    current = current.parent;
  }
  return undefined;
}

function isInConstContext(node: SyntaxNode, startOffset: number): boolean {
  if (/^const\b/.test(node.tree.rootNode.text.slice(startOffset, Math.min(startOffset + 12, node.tree.rootNode.endIndex)))) {
    return true;
  }
  let current: SyntaxNode | null = node.parent;
  while (current) {
    if (current.type === "const_object_expression" || current.type === "const_list_literal" || current.type === "const_set_or_map_literal") {
      return true;
    }
    current = current.parent;
  }
  return false;
}

function cleanIdentifierPart(value: string): string {
  return value
    .replace(/(?<=[a-z0-9])(?:Screen|Page|View|Widget|State)$/, "")
    .replace(/_(?:screen|page|view|widget|state)$/i, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase() || "app";
}

/** Directory names that carry no feature meaning in an identifier. */
const GENERIC_PATH_SEGMENTS = new Set([
  "lib", "app", "src", "views", "view", "screens", "screen", "pages", "page", "components", "component",
  "widgets", "widget", "shared", "common", "features", "feature", "presentation", "ui", "core",
]);

/** `lib/features/auth/login_screen.dart` -> `auth.login`; falls back to the enclosing class name. */
function identifierScope(relativePath: string, className: string | undefined): string {
  const segments = relativePath.replace(/\.dart$/, "").split("/");
  const file = cleanIdentifierPart(segments[segments.length - 1] ?? "");
  const directories = segments.slice(0, -1)
    .filter((segment) => !GENERIC_PATH_SEGMENTS.has(segment.toLowerCase()))
    .map(cleanIdentifierPart)
    .slice(-2);
  const parts = [...directories];
  if (file && file !== "app" && !["main", "index"].includes(file) && file !== directories[directories.length - 1]) {
    parts.push(file);
  }
  return parts.length ? parts.join(".") : cleanIdentifierPart(className ?? "app");
}

function suggestedIdentifier(invocation: Invocation, nested: Invocation[], relativePath: string): string {
  const scope = identifierScope(relativePath, enclosingClassName(invocation.node));
  const textCall = nested.find((candidate) => candidate.widgetType === "Text" && candidate.positional.length > 0);
  const visibleText = stringValue(textCall?.positional[0]?.text);
  const expressionIntent = textCall?.positional[0]?.text
    ?.replace(/\([^)]*\)/g, "")
    .split(".").pop()
    ?.replace(/Label$/i, "");
  // Project widgets usually take their caption as an argument (text:, title:, label:) instead of a Text child.
  const captionExpression = TEXT_ARGUMENTS.map((name) => invocation.named.get(name)?.text).find((value) => !!value);
  const captionLiteral = stringValue(captionExpression);
  const captionIntent = captionExpression && /^[A-Za-z_$][\w$.!?]*$/.test(captionExpression)
    ? captionExpression.split(".").pop()?.replace(/[!?]/g, "").replace(/Label$/i, "")
    : undefined;
  let action = visibleText
    ? cleanIdentifierPart(visibleText)
    : expressionIntent ? cleanIdentifierPart(expressionIntent)
      : captionLiteral ? cleanIdentifierPart(captionLiteral)
        : captionIntent ? cleanIdentifierPart(captionIntent) : cleanIdentifierPart(invocation.widgetType);
  const callback = [...invocation.named.keys()].find((name) => DEFAULT_CALLBACKS.has(name));
  if (!visibleText && !expressionIntent && !captionLiteral && !captionIntent && callback) {
    action = cleanIdentifierPart(callback.replace(/^on/, ""));
  }
  return `${scope}.${action}`;
}

function firstExpression(invocations: Invocation[], names: string[]): string | undefined {
  for (const invocation of invocations) {
    for (const name of names) {
      const value = invocation.named.get(name)?.text;
      if (value && value !== "null") {
        return value;
      }
    }
  }
  return undefined;
}

type ValueSpanLike = { text: string; startOffset: number; endOffset: number };

function namedArgument(invocation: Invocation, names: string[]): ValueSpanLike | undefined {
  for (const name of names) {
    const value = invocation.named.get(name);
    if (value && value.text !== "null") {
      return value;
    }
  }
  return undefined;
}

/** Where a new named argument goes in an invocation, so it can be appended without touching positional arguments. */
function argumentInsertion(invocation: Invocation, source: string): NonNullable<SemanticsEvidence["argumentInsert"]> {
  const args = invocation.node.namedChildren.filter((child) => child.type === "named_argument" || child.type === "argument");
  const last = args[args.length - 1];
  if (!last) {
    return { offset: invocation.argumentsStart + 1, leadingComma: false, empty: true };
  }
  const tail = source.slice(last.endIndex, invocation.argumentsEnd - 1);
  const comma = tail.indexOf(",");
  return comma >= 0
    ? { offset: last.endIndex + comma + 1, leadingComma: false, empty: false }
    : { offset: last.endIndex, leadingComma: true, empty: false };
}

function buildSemanticsEvidence(
  findingInvocation: Invocation,
  allInvocations: Invocation[],
  semanticsOwners: Map<Invocation, Invocation | undefined>,
  relativePath: string,
  source: string,
  hash: string,
  contract: SemanticsContract | undefined,
  absorbed?: Invocation,
): SemanticsEvidence {
  const nested = allInvocations.filter((candidate) =>
    candidate.startOffset >= findingInvocation.startOffset && candidate.endOffset <= findingInvocation.endOffset,
  );
  const owner = semanticsOwners.get(findingInvocation);
  const properties = owner
    ? allInvocations.find((candidate) => candidate.widgetType === "SemanticsProperties" && candidate.startOffset > owner.startOffset && candidate.endOffset < owner.endOffset)
    : undefined;
  const argumentOwner = properties ?? owner;
  // The widget's own parameters (resolved contract, else the conventional names) count as much as a wrapper.
  const identifierNames = contract?.identifiers?.length ? contract.identifiers.map((param) => param.name)
    : contract?.identifier ? [contract.identifier.name]
    : contract?.prefix ? [contract.prefix.name]
      : [...DEFAULT_IDENTIFIER_ARGS, ...DEFAULT_PREFIX_ARGS];
  // A widget that cannot be resolved (a package widget) may name its parameter in its own way.
  const ownName = (invocation: Invocation) => contract ? undefined
    : [...invocation.named.entries()].find(([name, value]) => LOOSE_IDENTIFIER_ARG.test(name) && value.text !== "null")?.[1];
  // A field a tap surface stands for may carry the identifier of the whole control in its own argument.
  const contractIdentifier = namedArgument(findingInvocation, identifierNames) ?? ownName(findingInvocation) ??
    (absorbed ? namedArgument(absorbed, [...DEFAULT_IDENTIFIER_ARGS, ...DEFAULT_PREFIX_ARGS]) ?? ownName(absorbed) : undefined);
  const contractLabel = namedArgument(findingInvocation, contract?.label ? [contract.label.name, ...DEFAULT_LABEL_ARGS] : DEFAULT_LABEL_ARGS);
  const contractHint = namedArgument(findingInvocation, contract?.hint ? [contract.hint.name, ...DEFAULT_HINT_ARGS] : DEFAULT_HINT_ARGS);
  const wrapperIdentifier = argumentOwner?.named.get("identifier");
  const identifier = wrapperIdentifier ?? contractIdentifier;
  const label = owner?.named.get("label")?.text ?? properties?.named.get("label")?.text ??
    contractLabel?.text ?? firstExpression(nested, ["semanticLabel", "labelText"]);
  const hint = owner?.named.get("hint")?.text ?? properties?.named.get("hint")?.text ??
    contractHint?.text ?? firstExpression(nested, ["hintText"]);
  const tooltip = firstExpression(nested, ["tooltip"]);
  const localizedCandidates = [label, hint, tooltip]
    .filter((value): value is string => !!value && value !== "null" && stringValue(value) === undefined);
  return {
    identifierExpression: identifier?.text,
    labelExpression: label,
    hintExpression: hint,
    tooltipExpression: tooltip,
    keyExpression: findingInvocation.named.get("key")?.text,
    roleExpression: owner?.named.get("role")?.text ?? properties?.named.get("role")?.text,
    wrapper: owner ? reference(relativePath, source, hash, owner.startOffset, owner.endOffset) : undefined,
    identifierValue: identifier ? reference(relativePath, source, hash, identifier.startOffset, identifier.endOffset) : undefined,
    identifierInsertOffset: argumentOwner ? argumentOwner.argumentsStart + 1 : undefined,
    usesPropertiesConstructor: !!properties,
    argumentInsert: argumentInsertion(findingInvocation, source),
    viaWidgetContract: !wrapperIdentifier && !!contractIdentifier,
    localizedCandidates: [...new Set(localizedCandidates)],
  };
}

const LOOSE_IDENTIFIER_ARG = /semantics?(?:Identifier|Id)$/i;

const TEXT_ARGUMENTS = ["text", "title", "label", "caption", "name", "content", "hint", "placeholder"];

function accessibilityState(kind: InteractionKind, invocation: Invocation, nested: Invocation[], evidence: SemanticsEvidence): AccessibilityState {
  if (evidence.labelExpression || evidence.hintExpression || evidence.tooltipExpression) {
    return "ready";
  }
  if (kind === "opaque" || kind === "custom") {
    return "uncertain";
  }
  if (["button", "navigation"].includes(kind)) {
    const text = nested.find((candidate) => candidate.widgetType === "Text" && candidate.positional[0]?.text !== "");
    return text ? "ready" : "missing";
  }
  if (kind === "textInput") {
    return firstExpression(nested, ["labelText", "hintText", "semanticLabel"]) ? "ready" : "missing";
  }
  if (["gesture", "selection", "toggle", "slider"].includes(kind)) {
    return "uncertain";
  }
  return "uncertain";
}

function resolveInvocation(
  index: ProjectWidgetIndex,
  relativePath: string,
  invocation: Invocation,
  explicitKind: InteractionKind | undefined,
  opaqueReason: string | undefined,
): { resolved?: ResolvedWidget; ambiguousWith?: string[] } {
  if (opaqueReason) {
    return {};
  }
  const resolution = index.resolve(relativePath, invocation.widgetType);
  const { definition } = resolution;
  if (!definition) {
    return resolution.ambiguous.length
      ? { ambiguousWith: resolution.ambiguous.map((candidate) => candidate.path) }
      : {};
  }
  // A project class that shares a name with an SDK widget only wins when it is really imported.
  if (explicitKind && resolution.resolution !== "imports") {
    return {};
  }
  const segments = invocation.callee.split(".");
  const constructorName = segments[segments.indexOf(invocation.widgetType) + 1] ?? "";
  return {
    resolved: {
      className: definition.className,
      path: definition.path,
      line: definition.line,
      shared: false,
      composite: false,
      layer: 0,
      contract: definition.contracts.get(constructorName) ?? definition.contract,
      hasVisibleText: definition.hasVisibleText,
      passesText: TEXT_ARGUMENTS.some((name) => invocation.named.has(name)),
      resolution: resolution.resolution ?? "imports",
    },
  };
}

async function scanFile(
  root: string,
  absolutePath: string,
  language: Language,
  options: InteractiveScannerOptions,
  index: ProjectWidgetIndex,
  state: InteractiveWidgetState,
  knownCalls: Map<string, WidgetCall[]>,
): Promise<{ findings: InteractiveFinding[]; parseError: boolean; calls: WidgetCall[] }> {
  const source = fs.readFileSync(absolutePath, "utf8");
  const relativePath = normalizePath(path.relative(root, absolutePath));
  const hash = sha256(source);
  const parser = new Parser();
  parser.setLanguage(language);
  const tree = parser.parse(source);
  if (!tree) {
    parser.delete();
    return { findings: [], parseError: true, calls: [] };
  }
  const invocations = tree.rootNode.descendantsOfType("arguments")
    .map((node) => invocationFromArguments(node, source))
    .filter((value): value is Invocation => !!value)
    .sort((left, right) => left.startOffset - right.startOffset || right.endOffset - left.endOffset);
  const callbacks = new Set([...DEFAULT_CALLBACKS, ...(options.callbackNames ?? [])]);
  const placementOf = placementReader(source, relativePath, index);
  // `Stack(children: [Positioned.fill(child: GestureDetector(onTap: close)), panel])`: a barrier behind the panel, with
  // nothing on it to name. The same surface as the last child lies on top (a card that is tappable as a whole).
  const isBarrier = (invocation: Invocation) => TAP_SURFACES.has(invocation.widgetType) && !invocation.named.has("child") &&
    invocations.some((parent) => parent.callee === "Positioned.fill" && !!parent.named.get("child") &&
      isWholeValue(parent.named.get("child")!, invocation, source) && hasLaterSibling(parent.node));
  // A literal `enabled: false` makes an SDK control, or a package text field without a tap handler, display only:
  // no control, unless it is given an identifier (a test reads the value it shows by that), see `detected`.
  // A project widget decides for itself what `enabled` means (a date field may still open its picker).
  const isSwitchedOff = (invocation: Invocation) => invocation.named.get("enabled")?.text === "false" && !isSet(invocation, "onTap") &&
    (!!KNOWN_WIDGETS[invocation.widgetType] ||
      (TEXT_INPUT_NAME.test(invocation.widgetType) && !index.resolve(relativePath, invocation.widgetType).definition));
  const customWidgets = new Set(options.customWidgets ?? []);
  const ignoredWidgets = new Set(options.ignoredWidgets ?? []);
  const isControl = (invocation: Invocation): boolean => {
    if (ignoredWidgets.has(invocation.widgetType) || invocation.widgetType === "SemanticsProperties") {
      return false;
    }
    if (isInert(invocation, callbacks) || isBarrier(invocation)) {
      return false;
    }
    if (KNOWN_WIDGETS[invocation.widgetType] || OPAQUE_WIDGETS[invocation.widgetType] || customWidgets.has(invocation.widgetType)) {
      return true;
    }
    // A model or bloc that takes an onTap is data: the widget built from it is the control.
    if (index.isNonWidgetClass(relativePath, invocation.widgetType, invocation.callee)) {
      return false;
    }
    // An invocation of a project control that contains an interactive root is interactive, whatever its callbacks are called.
    const definition = index.resolve(relativePath, invocation.widgetType).definition;
    if (definition) {
      const key = `${definition.path}#${definition.className}`;
      // A widget that calls its own constructor (a factory, a redirect, a tree node building its children)
      // builds no second control there: the call from outside is the finding.
      if (definition.path === relativePath && definition.spans.some((span) => invocation.startOffset >= span.start && invocation.endOffset <= span.end)) {
        return false;
      }
      // `const FilterSheet()._open(context)`: built to call one of its own methods, never put on screen.
      if (/^\s*\.\s*_[A-Za-z$][\w$]*\s*\(/.test(source.slice(invocation.endOffset, invocation.endOffset + 80))) {
        return false;
      }
      if (state.controls.has(key)) {
        // A widget whose control depends on an optional handler or flag is a control only where it gets one.
        // A constructor that does not take the parameter sets it itself (`ExitIcon.app() : onTap = _exit`).
        const needed = state.activators.get(key);
        const name = invocation.callee.slice(invocation.callee.lastIndexOf(invocation.widgetType) + invocation.widgetType.length + 1);
        const taken = definition.constructors.find((constructor) => constructor.name === name)?.params.map((param) => param.name);
        return !needed || !taken || needed.some((param) => !taken.includes(param) || isSet(invocation, param));
      }
      // A page or a container of several controls: its controls are findings at their own lines.
      if (state.containers.has(key)) {
        return false;
      }
    }
    return [...invocation.named.entries()].some(([name, value]) => callbacks.has(name) && value.text !== "null");
  };
  const operable = new Set(invocations.filter((invocation) => !isSwitchedOff(invocation) && isControl(invocation)));
  // A switched-off control stays in the list when an identifier is written for it and for nothing else: in its
  // own argument, or on the nearest `Semantics` around it that has no operable control in its child.
  const isIdentifiedAlone = (invocation: Invocation) => {
    if ([...invocation.named.entries()].some(([name, value]) => LOOSE_IDENTIFIER_ARG.test(name) && value.text !== "null")) {
      return true;
    }
    const wrapper = invocations
      .filter((owner) => owner.widgetType === "Semantics" && !!owner.named.get("child") && within(invocation, owner.named.get("child")!))
      .sort((left, right) => (left.endOffset - left.startOffset) - (right.endOffset - right.startOffset))[0];
    return !!wrapper && isSet(wrapper, "identifier") && ![...operable].some((other) => within(other, wrapper.named.get("child")!));
  };
  const detected = invocations.filter((invocation) => operable.has(invocation) ||
    (isSwitchedOff(invocation) && isIdentifiedAlone(invocation) && isControl(invocation)));

  // A tap surface that wraps exactly one text input (tap anywhere to focus, tap to open a picker) is the
  // same logical control as that input: report the surface once and do not ask for a second identifier.
  // Only when the field is the surface's own child (through padding and the like): a GestureDetector
  // around a whole page that dismisses the keyboard is not the field, and the field keeps its own finding.
  const pointerBlockers = invocations.filter((invocation) => {
    const flag = POINTER_BLOCKERS[invocation.widgetType];
    return !!flag && !!invocation.named.get("child") && (invocation.named.get(flag)?.text ?? "true") === "true";
  });
  const isBlocked = (invocation: Invocation) => pointerBlockers.some((blocker) => within(invocation, blocker.named.get("child")!));
  /** The identified `Semantics` that is the whole of `value`, looking through padding and the like. */
  const identifiedChild = (value: ValueSpanLike): Invocation | undefined => {
    let current = invocations.find((candidate) => isWholeValue(value, candidate, source));
    for (let depth = 0; current && depth < 12; depth++) {
      if (current.widgetType === "Semantics") {
        return isSet(current, "identifier") && current.named.get("container")?.text !== "true" ? current : undefined;
      }
      const next = PASS_THROUGH_WIDGETS.has(current.widgetType) ? current.named.get("child") : undefined;
      current = next ? invocations.find((candidate) => isWholeValue(next, candidate, source)) : undefined;
    }
    return undefined;
  };
  const tapSurfaceInputs = new Map<Invocation, Invocation>();
  const tapSurfaceSemantics = new Map<Invocation, Invocation>();
  for (const surface of detected.filter((invocation) => TAP_SURFACES.has(invocation.widgetType))) {
    const child = surface.named.get("child");
    if (!child) {
      continue;
    }
    let inner = outermost(detected.filter((other) => other !== surface && within(other, surface)));
    // The field is often built by a helper of the same class: `child: _buildPinField()`.
    const helper = /^(?:this\.)?([A-Za-z_$][\w$]*)(?:\(\))?$/.exec(child.text)?.[1];
    const viaHelper = inner.length === 0 && !!helper;
    if (viaHelper) {
      const home = enclosingMember(surface.node);
      inner = outermost(detected.filter((other) => {
        const place = enclosingMember(other.node);
        return home.classId !== undefined && place.classId === home.classId && place.member === helper;
      }));
    }
    const input = inner.length === 1 && isTextInput(inner[0]) ? inner[0] : undefined;
    if (!input || [...tapSurfaceInputs.values()].includes(input)) {
      // A surface with no control of its own under it shares one node with an identified `Semantics`
      // written as its child: InkWell(child: Semantics(identifier: ..., child: ListTile(...))).
      const own = !viaHelper && inner.every(isBlocked) ? identifiedChild(child) : undefined;
      if (own) {
        tapSurfaceSemantics.set(surface, own);
      }
      continue;
    }
    const between = passThroughParents(input, invocations, source);
    const top = between[between.length - 1] ?? input;
    const isDirect = viaHelper
      ? /(?:\breturn|=>)\s*(?:const\s+|new\s+)?$/.test(source.slice(Math.max(0, top.startOffset - 40), top.startOffset))
      : isWholeValue(child, top, source);
    if (!isDirect) {
      continue;
    }
    tapSurfaceInputs.set(surface, input);
    // An identifier written on the field itself, inside the surface, identifies the whole control.
    const ownSemantics = between.find((invocation) => invocation.widgetType === "Semantics");
    if (ownSemantics) {
      tapSurfaceSemantics.set(surface, ownSemantics);
    }
  }
  const absorbedInputs = new Set(tapSurfaceInputs.values());
  const reachable = detected.filter((invocation) => !absorbedInputs.has(invocation) && !isBlocked(invocation));
  // Everything under a MergeSemantics is one node: a checkbox inside a tappable row is not a second control.
  const merged = new Set<Invocation>();
  for (const merge of invocations.filter((invocation) => invocation.widgetType === "MergeSemantics" && !!invocation.named.get("child"))) {
    const inside = reachable.filter((invocation) => within(invocation, merge.named.get("child")!));
    const roots = outermost(inside);
    for (const nested of inside.filter((invocation) => !roots.includes(invocation))) {
      merged.add(nested);
    }
  }
  const candidates = reachable.filter((invocation) => !merged.has(invocation));
  const repeats = new Map<Invocation, ReturnType<typeof repeatContext>>();
  const repeatOf = (invocation: Invocation) => {
    if (!repeats.has(invocation)) {
      repeats.set(invocation, repeatContext(invocation.node, source));
    }
    return repeats.get(invocation);
  };

  // A Semantics owns the control directly under it: the outermost candidate in its child, or each of
  // several outermost candidates when they are alternatives of one conditional (isIOS ? A() : B()).
  // Controls nested deeper (a clear button inside a field) are not owned and need their own identifier.
  const semanticsCalls = invocations.filter((invocation) => invocation.widgetType === "Semantics");
  // A background surface usually spans a page. An identifier above it names the page, not the controls on it.
  const backgrounds = invocations.filter((invocation) => !ignoredWidgets.has(invocation.widgetType) && isBackgroundSurface(invocation, callbacks));
  const semanticsOwners = new Map<Invocation, Invocation | undefined>();
  const directlyOwned = new Map<Invocation, Invocation[]>();
  for (const candidate of candidates) {
    const owners = semanticsCalls
      .filter((owner) => owner.startOffset < candidate.startOffset && owner.endOffset >= candidate.endOffset &&
        !!owner.named.get("child") && owner.named.get("child")!.startOffset <= candidate.startOffset && owner.named.get("child")!.endOffset >= candidate.endOffset)
      .sort((left, right) => (left.endOffset - left.startOffset) - (right.endOffset - right.startOffset));
    const owner = owners[0];
    if (owner) {
      let roots = directlyOwned.get(owner);
      if (!roots) {
        const child = owner.named.get("child")!;
        roots = outermost([...candidates, ...backgrounds].filter((other) => within(other, child)));
        directlyOwned.set(owner, roots);
      }
      // An identifier on a list is not on its rows: the owner has to be built once per item too.
      const owned = roots.includes(candidate) && roots.every((other) => other === candidate || areAlternatives(candidate, other)) &&
        repeatOf(owner)?.id === repeatOf(candidate)?.id;
      semanticsOwners.set(candidate, owned ? owner : undefined);
    }
  }
  // `final box = GestureDetector(...); return Semantics(identifier: id, child: box);` owns the control assigned to `box`.
  for (const owner of semanticsCalls) {
    const name = /^[A-Za-z_][\w]*$/.exec(owner.named.get("child")?.text ?? "")?.[0];
    if (!name) {
      continue;
    }
    const home = enclosingMember(owner.node);
    const assigned = new RegExp(`\\b${name}\\s*=\\s*(?:const\\s+|new\\s+)?$`);
    for (const candidate of candidates) {
      const place = enclosingMember(candidate.node);
      if (semanticsOwners.get(candidate) || place.classId !== home.classId || place.member !== home.member) {
        continue;
      }
      const chain = passThroughParents(candidate, invocations, source);
      const top = chain[chain.length - 1] ?? candidate;
      if (assigned.test(source.slice(Math.max(0, top.startOffset - 80), top.startOffset))) {
        semanticsOwners.set(candidate, owner);
      }
    }
  }
  for (const [surface, ownSemantics] of tapSurfaceSemantics) {
    if (!semanticsOwners.get(surface)?.named.has("identifier")) {
      semanticsOwners.set(surface, ownSemantics);
    }
  }

  const findings: InteractiveFinding[] = candidates.map((invocation) => {
    const explicitKind = KNOWN_WIDGETS[invocation.widgetType];
    const opaqueReason = OPAQUE_WIDGETS[invocation.widgetType];
    const focusedInput = tapSurfaceInputs.get(invocation);
    const kind: InteractionKind = opaqueReason ? "opaque" : focusedInput ? "textInput" : explicitKind ?? "custom";
    const callbackEntries = [...invocation.named.entries()].filter(([name]) => callbacks.has(name));
    const callbackNames = callbackEntries.map(([name]) => name);
    const enabled = isSwitchedOff(invocation) ? "disabled" : callbackEntries.length === 0
      ? "unknown"
      : callbackEntries.every(([, value]) => value.text === "null") ? "disabled" : "enabled";
    const nested = invocations.filter((candidate) => candidate.startOffset >= invocation.startOffset && candidate.endOffset <= invocation.endOffset);
    const { resolved, ambiguousWith } = resolveInvocation(index, relativePath, invocation, explicitKind, opaqueReason);
    const semantics = buildSemanticsEvidence(invocation, invocations, semanticsOwners, relativePath, source, hash, resolved?.contract, focusedInput);
    const owner = index.ownerAt(relativePath, invocation.startOffset);
    const invokedActivators = resolved ? state.activators.get(`${resolved.path}#${resolved.className}`) : undefined;
    const sideBySide = candidates.filter((other) => other !== invocation && other.widgetType === invocation.widgetType &&
      builtTogether(invocation.node, other.node, source)).length;
    return {
      occurrenceId: sha256(`${relativePath}:${invocation.startOffset}:${invocation.endOffset}:${invocation.widgetType}:${hash}`).slice(0, 24),
      widgetType: invocation.widgetType,
      kind,
      callbacks: callbackNames,
      confidence: explicitKind || opaqueReason || customWidgets.has(invocation.widgetType) || resolved ? "high" : "medium",
      enabled,
      source: reference(relativePath, source, hash, invocation.startOffset, invocation.endOffset),
      semantics,
      accessibility: accessibilityState(kind, invocation, nested, semantics),
      automation: expressionState(semantics.identifierExpression),
      suggestedIdentifier: suggestedIdentifier(focusedInput ?? invocation, nested, relativePath),
      opaqueReason,
      wrapBlockedReason: opaqueReason ? undefined : wrapBlockedReason(invocation, invocations, source),
      tapSurfaceFor: focusedInput
        ? { widgetType: focusedInput.widgetType, line: reference(relativePath, source, hash, focusedInput.startOffset, focusedInput.endOffset).line }
        : undefined,
      // A surface that stands for a text field is a control with or without its own handler.
      activatedBy: opaqueReason || focusedInput ? undefined : activatedBy(invocation, owner, callbacks, invokedActivators),
      repeatedBy: repeatOf(invocation)?.kind,
      sideBySide: sideBySide || undefined,
      inConstContext: isInConstContext(invocation.node, invocation.startOffset),
      role: resolved ? "local-call-site" : "sdk",
      remediation: "wrap",
      owner: owner ? { className: owner.className, path: owner.path } : undefined,
      resolved,
      ambiguousWith,
    };
  });

  const literalCounts = new Map<string, number>();
  for (const finding of findings) {
    const literal = stringValue(finding.semantics.identifierExpression);
    if (literal) {
      literalCounts.set(literal, (literalCounts.get(literal) ?? 0) + 1);
    }
  }
  for (const finding of findings) {
    const literal = stringValue(finding.semantics.identifierExpression);
    if (literal && (literalCounts.get(literal) ?? 0) > 1) {
      finding.automation = "duplicate";
      finding.duplicateReason = "same-literal";
    } else if (literal && finding.repeatedBy) {
      // One line, one literal, one control per item: every item exports the same identifier.
      finding.automation = "duplicate";
      finding.duplicateReason = "built-per-item";
    }
  }
  // What only the source can tell about a finding and is read after the scan: the calls to project widgets
  // that meet this one on screen, the arguments it passes, and what an interpolated identifier is built from.
  findings.forEach((finding, position) => {
    const invocation = candidates[position];
    const owner = finding.owner && index.ownerAt(relativePath, invocation.startOffset);
    const facts: SourceFacts = { builtWith: [], meets: [], named: new Map(), positional: invocation.positional.length, placement: placementOf(invocation.node) };
    for (const [name, value] of invocation.named) {
      facts.named.set(name, value.text.replace(/\s+/g, " "));
    }
    if (owner) {
      facts.identifierInputs = identifierInputs(finding.semantics.identifierExpression,
        owner.constructors.flatMap((constructor) => constructor.params).map((param) => param.name), inStateClass(invocation.node));
    }
    if (finding.resolved) {
      findings.forEach((other, otherPosition) => {
        const how = otherPosition !== position && other.resolved ? togetherness(invocation.node, candidates[otherPosition].node, source) : undefined;
        if (how === "always") {
          facts.builtWith.push(other);
        }
        if (how) {
          facts.meets.push(other);
        }
      });
    }
    sourceFacts.set(finding, facts);
  });
  // One identifier parameter written on several controls that are built together: both export it.
  const handedOn = (finding: InteractiveFinding) => /^(?:widget\.)?[A-Za-z_$][\w$]*$/.test(finding.semantics.identifierExpression?.trim() ?? "");
  findings.forEach((finding, position) => {
    if (finding.owner && handedOn(finding) && findings.some((other, otherPosition) => otherPosition !== position &&
      other.owner?.className === finding.owner!.className &&
      other.semantics.identifierExpression?.trim() === finding.semantics.identifierExpression!.trim() &&
      builtTogether(candidates[position].node, candidates[otherPosition].node, source))) {
      finding.automation = "duplicate";
      finding.duplicateReason = "side-by-side";
    }
  });
  // Every call to a project widget, finding or not: a row widget with several controls is no finding where it
  // is built, and still its controls are built once per item when that call is. The same in every round.
  const calls: WidgetCall[] = knownCalls.get(relativePath) ?? [];
  for (const node of knownCalls.has(relativePath) ? [] : tree.rootNode.descendantsOfType("arguments")) {
    // By the name in front of the arguments, so that a widget class with a lower-case name (`_listItem`) counts too.
    const segments = calleeBefore(source, node.startIndex).split(".");
    const name = segments.find((segment) => /^_*[A-Z]/.test(segment)) ?? (segments.length === 1 ? segments[0] : "");
    const resolution = name ? index.resolve(relativePath, name) : undefined;
    const definition = resolution?.definition;
    if (!definition || (KNOWN_WIDGETS[name] && resolution.resolution !== "imports") ||
      (definition.path === relativePath && definition.spans.some((span) => node.startIndex >= span.start && node.endIndex <= span.end))) {
      continue;
    }
    const placement = placementOf(node);
    const from = index.ownerAt(relativePath, node.startIndex);
    const line = node.startPosition.row + 1;
    const named: Record<string, string> = {};
    for (const argument of node.namedChildren.filter((child) => child.type === "named_argument")) {
      const match = /^\s*([A-Za-z_$][\w$]*)\s*:\s*([\s\S]*)$/.exec(argument.text);
      if (match) {
        named[match[1]] = match[2].trim();
      }
    }
    calls.push({
      target: `${definition.path}#${definition.className}`,
      from: from && `${from.path}#${from.className}`,
      path: relativePath,
      line,
      built: placement.built,
      selective: placement.selective,
      repeat: placement.repeat && { kind: placement.repeat.kind, line: placement.repeat.line ?? line },
      constructorName: segments[segments.indexOf(name) + 1] ?? "",
      named,
      requires: placement.requires,
    });
  }
  knownCalls.set(relativePath, calls);
  const parseError = tree.rootNode.hasError;
  tree.delete();
  parser.delete();
  return { findings, parseError, calls };
}

export async function scanInteractives(rootPath: string, options: InteractiveScannerOptions = {}): Promise<InteractiveScanResult> {
  const root = path.resolve(rootPath);
  const language = await loadDartLanguage();
  const { files, excluded } = collectDartFiles(root, options.excludedGlobs ?? []);
  const diagnostics: InteractiveScanResult["diagnostics"] = [];
  const index = await buildWidgetIndex(root, files, language);

  // Which project widgets are interactive controls depends on the findings inside them, and their call
  // sites are findings too, so scan until that set is stable (a wrapper of a wrapper needs a second pass).
  let state: InteractiveWidgetState = { controls: new Set(), activators: new Map(), containers: new Set() };
  const signature = (value: InteractiveWidgetState) => JSON.stringify([
    [...value.controls].sort(), [...value.containers].sort(),
    [...value.activators].map(([key, names]) => `${key}=${[...names].sort().join(",")}`).sort(),
  ]);
  let allFindings: InteractiveFinding[] = [];
  let allCalls: WidgetCall[] = [];
  const knownCalls = new Map<string, WidgetCall[]>();
  const seen: InteractiveWidgetState[] = [];
  let unsettled: string[] = [];
  for (let round = 0; round < 8; round++) {
    diagnostics.length = 0;
    allFindings = [];
    allCalls = [];
    for (const file of files) {
      try {
        const result = await scanFile(root, file, language, options, index, state, knownCalls);
        allFindings.push(...result.findings);
        allCalls.push(...result.calls);
        if (result.parseError) {
          diagnostics.push({
            path: normalizePath(path.relative(root, file)),
            severity: "warning",
            message: "The Dart parser reported syntax errors; findings from this file may be incomplete.",
          });
        }
      } catch (error) {
        diagnostics.push({
          path: normalizePath(path.relative(root, file)),
          severity: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (unsettled.length > 0) {
      break;
    }
    const next = interactiveWidgetState(allFindings, index, options, allCalls);
    if (signature(next) === signature(state)) {
      break;
    }
    // Widgets that build each other can flip between "control" and "container" for ever. When a state comes
    // back, read every widget of the cycle as a control (nothing is hidden) and scan once more with that.
    const first = seen.findIndex((earlier) => signature(earlier) === signature(next));
    seen.push(next);
    if (first < 0) {
      state = next;
      continue;
    }
    const cycle = seen.slice(first);
    const controls = new Set(cycle.flatMap((entry) => [...entry.controls]));
    unsettled = [...controls].filter((key) => !cycle.every((entry) => entry.controls.has(key))).sort();
    state = {
      controls,
      containers: new Set([...next.containers].filter((key) => !controls.has(key) && cycle.every((entry) => entry.containers.has(key)))),
      activators: new Map([...next.activators].filter(([key, names]) =>
        cycle.every((entry) => (entry.activators.get(key) ?? []).join() === names.join()))),
    };
  }
  for (const key of unsettled) {
    const [file, className] = key.split("#");
    diagnostics.push({
      path: file,
      severity: "warning",
      message: `${className} and the widgets it builds build each other, so the scan could not settle whether it is one control; it is listed as one.`,
    });
  }

  const { widgets, composites } = analyzeSharedWidgets(index, allFindings, options, allCalls);
  allFindings = allFindings.filter((finding) => !isRedundantPrivateCallSite(finding, allFindings));

  const globalLiteralCounts = new Map<string, number>();
  for (const finding of allFindings) {
    const literal = stringValue(finding.semantics.identifierExpression);
    if (literal) {
      globalLiteralCounts.set(literal, (globalLiteralCounts.get(literal) ?? 0) + 1);
    }
  }
  for (const finding of allFindings) {
    const literal = stringValue(finding.semantics.identifierExpression);
    if (literal && (globalLiteralCounts.get(literal) ?? 0) > 1) {
      finding.automation = "duplicate";
      finding.duplicateReason ??= "same-literal";
    }
  }

  const byFile = new Map<string, InteractiveFinding[]>();
  for (const finding of allFindings) {
    const list = byFile.get(finding.source.path) ?? [];
    list.push(finding);
    byFile.set(finding.source.path, list);
  }
  const groups: InteractiveFileGroup[] = [...byFile.entries()].map(([filePath, findings]) => ({
    path: filePath,
    primaryReference: findings[0].source,
    readyCount: findings.filter((finding) => finding.automation === "present" && finding.accessibility === "ready").length,
    issueCount: findings.filter((finding) => finding.automation !== "present" || finding.accessibility !== "ready").length,
    findings,
  }));

  return {
    schemaVersion: 1,
    projectRoot: root,
    scannedAt: new Date().toISOString(),
    totals: {
      filesScanned: files.length,
      findings: allFindings.length,
      automationReady: allFindings.filter((finding) => finding.automation === "present").length,
      automationMissing: allFindings.filter((finding) => finding.automation === "missing").length,
      automationDynamic: allFindings.filter((finding) => finding.automation === "dynamic").length,
      automationDuplicate: allFindings.filter((finding) => finding.automation === "duplicate").length,
      accessibilityReady: allFindings.filter((finding) => finding.accessibility === "ready").length,
      accessibilityMissing: allFindings.filter((finding) => finding.accessibility === "missing").length,
      accessibilityUncertain: allFindings.filter((finding) => finding.accessibility === "uncertain").length,
      opaque: allFindings.filter((finding) => finding.kind === "opaque").length,
      sharedWidgets: widgets.length,
      sharedWidgetsMissingContract: widgets.filter((widget) => !widget.identifiedInside &&
        (widget.requiredParamsToAdd.length > 0 || widget.contract.status !== "complete")).length,
      callSitesMissingContract: allFindings.filter((finding) => finding.role === "shared-call-site" && finding.automation !== "present").length,
      composites: composites.length,
      compositeCallSitesMissing: composites.reduce((total, composite) => total + composite.callSitesMissing, 0),
    },
    excludedPaths: excluded,
    diagnostics,
    groups,
    widgets,
    composites,
  };
}

/**
 * A private widget that is not reused is an implementation detail of its library: its controls are
 * reported where they are written, so an unidentified call to it is not a second control to fix.
 * The call stays a finding once something identifies it, or when nothing interactive was found inside.
 */
function isRedundantPrivateCallSite(finding: InteractiveFinding, all: InteractiveFinding[]): boolean {
  const target = finding.resolved;
  if (!target || !finding.widgetType.startsWith("_") || target.shared || target.composite || finding.automation !== "missing") {
    return false;
  }
  return all.some((other) => other.owner?.path === target.path && other.owner.className === target.className);
}

export function flattenInteractiveFindings(result: InteractiveScanResult): InteractiveFinding[] {
  return result.groups.flatMap((group) => group.findings);
}

export async function validateDartSyntax(source: string): Promise<boolean> {
  const parser = new Parser();
  parser.setLanguage(await loadDartLanguage());
  const tree = parser.parse(source);
  const valid = !!tree && !tree.rootNode.hasError;
  tree?.delete();
  parser.delete();
  return valid;
}
