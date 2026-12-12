import * as fs from "fs";
import * as path from "path";
import { Language, Node as SyntaxNode, Parser } from "web-tree-sitter";
import { normalizePath, stringValue } from "../semantics/dart-source.js";
import type { TrailSourceRef, TriggerKind } from "./types.js";

/**
 * Phase 1 of the route-graph scan: everything that can be read from a single Dart file without knowing
 * the rest of the project (classes, enums, constants, router declarations and every call that might navigate).
 * Phase 2 (route-graph.ts) joins these facts across files.
 */

export interface ClassFact {
  name: string;
  kind: "class" | "mixin" | "extension";
  superclass?: string;
  /** Type arguments of the superclass, for example `LoginPage` in `State<LoginPage>`. */
  superArguments: string[];
  /** For extensions: the type being extended. */
  on?: string;
  /** Annotations such as `@RoutePage(name: 'X')` or `@TypedGoRoute<HomeRoute>(path: '/')`. */
  annotations: Array<{ name: string; typeArguments: string[]; named: Array<{ name: string; text: string }> }>;
  /** Widgets the class builds, for route classes whose page is inside the class (typed go_router, Beamer locations). */
  bodyWidgets?: string[];
  /** Beamer locations: the string patterns of `pathPatterns`. */
  beamPaths?: string[];
  /**
   * Parameters of the unnamed constructor (`const Tile({required this.route, this.useGo = false})`), to tell which
   * argument of a constructor call fills which field, and what a field holds when the call leaves it out.
   */
  parameters?: Array<{ name: string; named: boolean; defaultValue?: string }>;
  /**
   * Generative named constructors (`const Item.local({required this.path}) : external = false`): their parameters, and
   * the fields their initializer list sets to a value written there.
   */
  namedConstructors?: Array<{
    name: string;
    parameters: Array<{ name: string; named: boolean; defaultValue?: string }>;
    initializers: Array<{ field: string; value: string }>;
  }>;
}

export interface EnumFact {
  name: string;
  /** `path`: the first constructor argument when it is a literal path. `positional` / `named`: all constructor arguments as written. */
  members: Array<{ name: string; path?: string; line: number; positional: string[]; named: Array<{ name: string; text: string }> }>;
  /** Parameters of the enum's constructor (`const AppRoute(this.path, {this.title})`), to map a value's arguments to its fields. */
  parameters: Array<{ name: string; named: boolean }>;
}

/**
 * A function or method whose returned values look like routes (`AppRoute destinationFor(...) => ok ? AppRoute.a : AppRoute.b`),
 * with the conditions each value is returned under. A call that passes `destinationFor(...)` goes where it returns.
 */
export interface RouteFunctionFact {
  name: string;
  owner?: string;
  returns: Array<{ text: string; guards: string[] }>;
}

/**
 * A getter of an enum or of an extension, with the expression it returns: `'/$name'`, `name`, `location`,
 * `'/tabs/${this.name}'`. Phase 2 evaluates it per enum value, so a route enum needs no particular spelling.
 */
export interface GetterFact {
  /** The enum, or the type the extension is on. */
  on: string;
  name: string;
  /** The returned expression; left out when the getter returns different expressions on different paths. */
  expression?: string;
}

export interface FunctionFact {
  name: string;
  /** Parameters that can carry a route or widget into the body (BuildContext-like parameters are left out). */
  params: string[];
  /** Declared type of each parameter, aligned with `params` (undefined for function types and untyped parameters). */
  types: Array<string | undefined>;
  /** Names of the positional parameters in signature order, `BuildContext`-like ones included: argument n of a call fills the n-th. */
  positional?: string[];
  /** A `static` method: it is called on the class, never on an object, so it is not code of a widget's instance. */
  isStatic?: boolean;
}

/** An object written as a constructor call: `MenuItem(title: 'Home', path: AppRoute.home.toPath)`. */
export interface ConstructedFact {
  className: string;
  /** The named constructor (`local` in `Item.local(...)`); undefined for the unnamed one. */
  namedConstructor?: string;
  positional: string[];
  named: Array<{ name: string; text: string }>;
  /** Conditions it is in its list under (`if (isAdmin) MenuItem(...)`). */
  guards: string[];
  source: TrailSourceRef;
}

/**
 * An argument that is read from a variable instead of naming a route: `items[index].path`, `item.route.toPath`,
 * `appRoute.toPath`, `widget.route`. Says where the variable comes from, as far as one file shows it.
 */
export interface DataArgumentFact {
  /** The argument as written. */
  text: string;
  /** The named argument it is the value of; undefined for a positional one. */
  label?: string;
  /** The variable the value comes from: `items` for `items[index].path` and for `item.path` after `final item = items[index]`; `appRoute`. */
  variable: string;
  /** Everything before the members: `items[index]`, `item`, `widget.items[0]`; empty when the argument is the variable itself. */
  receiver: string;
  /** Member names read off the object: `["path"]`, `["route", "toPath"]`; `["toPath"]` or none when the variable is the route. */
  members: string[];
  /**
   * `parameter`: a parameter of the enclosing function (the caller decides; `type` when declared). `constructed`: objects written in place
   * (`constructed`). `typed`: a local or closure parameter with a declared type (`type`). `member`: not a local, so a
   * field, getter or top-level variable named `variable`. `unknown`: a local the scan cannot trace.
   */
  origin: "parameter" | "constructed" | "typed" | "member" | "unknown";
  constructed?: ConstructedFact[];
  /** The list also has entries that are not constructor calls written in place (a spread, a loop). */
  partial?: boolean;
  /** `typed`: the class of the object the members are read off (the element type where an element is taken). */
  type?: string;
  /** `member`: written as `widget.x`. */
  onWidget?: boolean;
  /** `member`: an element of it is taken (`items[index]`, `for (final item in items)`, `items.map((item) => ...)`). */
  element?: boolean;
}

export interface CallFact {
  /** The method or constructor being called (last segment), for example `pushNavigation`. */
  name: string;
  /** Receiver chain plus name as written, for example `GoRouter.of(context).push`. */
  callee: string;
  /** Capitalised leading segment, for example `Navigator` in `Navigator.push`. */
  receiverType?: string;
  /** The constructor the method is called on, for example `HomeRoute` in `HomeRoute(id: 1).go(context)`. */
  receiverConstructor?: string;
  /** What the method is called on, as written (`navigator`, `widget.shell`, `locator<AuthNavigator>()`); empty when there is no receiver. */
  receiver: string;
  /** Declared type of the receiver when it is a parameter or local variable of the enclosing function. */
  receiverLocalType?: string;
  positional: string[];
  named: Array<{ name: string; text: string }>;
  /**
   * Constructor names (public or private classes) appearing in the arguments, in source order. What a callback
   * argument builds (`onConfirm: () => showSheet(OtpPage())`) is left out: that happens later, in a call of its own.
   */
  widgetArgs: string[];
  /** Calls this one is written inside an argument of, innermost first (`showConfirmDialog(onConfirm: () => go(x))`). */
  within?: TrailSourceRef[];
  owner?: string;
  fn?: FunctionFact;
  trigger: { kind: TriggerKind; hint?: string };
  guards: string[];
  source: TrailSourceRef;
  /** Index into `FileFacts.declarations` of the innermost route declaration this call is written inside. */
  declaration?: number;
  /** Arguments read from a variable (see `DataArgumentFact`). */
  dataArgs?: DataArgumentFact[];
  /** For a call that opens a dialog or sheet: lower-case names it shows as content (`child: page`, `=> content`, `return body;`). */
  contentNames?: string[];
  /**
   * For a call that opens a dialog or sheet and shows a local variable (`final sheet = wide ? A() : B(); ... => sheet`):
   * the widget each value of the variable constructs, with the condition it is chosen under.
   */
  localContent?: Array<{ widget: string; guards: string[] }>;
}

/**
 * A route declared as a call: `GoRoute(path:, builder:)`, `GetPage(name:, page:)`, `ChildRoute('/x', child:)`,
 * `VWidget(path:, widget:)`, `AutoRoute(page: X.page)`, `router.define('/x', handler: h)`, `@TypedGoRoute<X>(path:)`...
 * Package-agnostic: a call that pairs a path-like value with a page widget counts.
 */
/** A go_router `StatefulShellRoute(...)` / `StatefulShellRoute.indexedStack(...)`: a bottom navigation and its tabs. */
export interface ShellFact {
  /** Identifies the shell inside its file: `RouteDeclFact.shell.shell` of the routes in its branches. */
  node: number;
  /** Its `StatefulShellBranch`es in source order (`RouteDeclFact.shell.branch`); `goBranch(n)` goes to the n-th. */
  branches: number[];
  /** Constructor names in its `builder` / `pageBuilder` / `navigatorContainerBuilder`: the page shown around the tabs. */
  widgets: string[];
  source: TrailSourceRef;
}

export interface RouteDeclFact {
  callee: string;
  /** Set for a top-level route of a `StatefulShellBranch`: the tabs of one bottom navigation bar share `shell`. */
  shell?: { shell: number; branch: number };
  pathExpr?: string;
  nameExpr?: string;
  /** Constructor names (public or private classes) in the page arguments, in source order. */
  widgets: string[];
  /** Fluro: the handler variable the route points at. */
  handler?: string;
  /** auto_route: `HomeRoute` in `AutoRoute(page: HomeRoute.page)`. */
  pageKey?: string;
  /** Typed go_router: `HomeRoute` in `@TypedGoRoute<HomeRoute>`. */
  typedClass?: string;
  /** flutter_modular: the module this entry mounts at its path (`ModuleRoute('/auth', module: AuthModule())`). */
  module?: string;
  initial?: boolean;
  /** Class the declaration is written in (resolves bare constants and Modular module prefixes). */
  owner?: string;
  /** Index of the enclosing declaration (nested routes, `children:`). */
  parent?: number;
  source: TrailSourceRef;
}

export interface NamedRouteFact {
  pathExpr: string;
  widgets: string[];
  /** What declared it: a `routes:` map owner, `switch`, `if`. */
  callee: string;
  owner?: string;
  source: TrailSourceRef;
}

export interface RedirectFact {
  text: string;
  /** What the redirect closure returns, with the conditions each `return` is reached under; undefined when it is not a closure written in place. */
  returns?: Array<{ text: string; guards: string[] }>;
  declaration?: number;
  source: TrailSourceRef;
}

/**
 * A field or top-level variable whose type is written down or follows from its constructor initializer, or a getter
 * with its return type (it reads like a field where it is used).
 */
export interface FieldFact {
  /** Enclosing class, mixin or extension; empty for a top-level variable. */
  owner: string;
  name: string;
  /** Empty when only `constructed` is known (`static const items = [MenuItem(...)]`). */
  type: string;
  /** `MenuItem` in `List<MenuItem> items`. */
  elementType?: string;
  /** The objects it is initialised with, or that a getter of this name returns, when they are written in place. */
  constructed?: ConstructedFact[];
  partial?: boolean;
}

/** A function or method declaration. */
export interface FunctionDeclFact {
  name: string;
  /** Enclosing class, mixin or extension; undefined for a top-level function. */
  owner?: string;
}

export interface FileFacts {
  path: string;
  /** Project-relative path of the library root when this file is `part of '<root>'`. */
  partOf?: string;
  /** Project files this file imports (relative imports and `package:` imports of the project itself). */
  imports: string[];
  /** Project files this file re-exports. */
  exports: string[];
  /** Project files imported under a prefix (`import 'b/pages.dart' as b;`): their names are seen only as `b.Name`. */
  prefixedImports?: Record<string, string[]>;
  classes: ClassFact[];
  enums: EnumFact[];
  /** Getters declared in enums and in extensions (see `GetterFact`). */
  getters: GetterFact[];
  /** Functions and methods that return a route (see `RouteFunctionFact`). */
  routeFunctions: RouteFunctionFact[];
  constants: Array<{ key: string; value: string }>;
  calls: CallFact[];
  declarations: RouteDeclFact[];
  /** `StatefulShellRoute`s: the page each one builds around its tabs, and its branches in order. */
  shells: ShellFact[];
  namedRoutes: NamedRouteFact[];
  /** Fluro `Handler(...)` variables and the widgets they build. */
  handlers: Array<{ name: string; widgets: string[] }>;
  /** Expressions the app starts on (`initialLocation`, `initialRoute`, `initialPath`, `home`). */
  entries: Array<{ kind: "location" | "home"; text: string; owner?: string }>;
  redirects: RedirectFact[];
  uses: Array<{ owner: string; type: string }>;
  /** Classes constructed outside any class (top-level functions and variables): who runs that code is not known. */
  freeUses?: string[];
  /** Typed fields and top-level variables, to tell what a call's receiver is. */
  fields: FieldFact[];
  /** Every function and method the file declares. */
  functions: FunctionDeclFact[];
  parseError: boolean;
}

/**
 * Methods that move to another screen, across Navigator, go_router, Fluro, GetX, flutter_modular, Beamer, auto_route,
 * Routemaster, VRouter and Qlevar. A name alone proves nothing: an edge exists only when the call's argument resolves
 * to a known route, so a collision with an unrelated `push` or `to` costs nothing.
 */
export const NAVIGATION_VERBS: Readonly<Record<string, "push" | "go" | "replace">> = {
  // Navigator, go_router, Routemaster, auto_route
  push: "push",
  pushNamed: "push",
  pushRoute: "push",
  pushPath: "push",
  restorablePush: "push",
  restorablePushNamed: "push",
  go: "go",
  goNamed: "go",
  goRelative: "go",
  navigate: "go",
  navigateNamed: "go",
  navigatePath: "go",
  replaceAll: "go",
  pushAndPopUntil: "go",
  pushAndRemoveUntil: "go",
  pushNamedAndRemoveUntil: "go",
  restorablePushAndRemoveUntil: "go",
  restorablePushNamedAndRemoveUntil: "go",
  replace: "replace",
  replaceNamed: "replace",
  replacePath: "replace",
  popAndPush: "replace",
  popAndPushNamed: "replace",
  pushReplacement: "replace",
  pushReplacementNamed: "replace",
  restorablePushReplacement: "replace",
  restorablePushReplacementNamed: "replace",
  // Fluro, Qlevar (QR.to / QR.toName), VRouter (vRouter.to / toNamed)
  navigateTo: "push",
  to: "push",
  toName: "push",
  toNamed: "push",
  // GetX
  offNamed: "replace",
  off: "replace",
  offAndToNamed: "replace",
  offAllNamed: "go",
  offAll: "go",
  // Beamer
  beamTo: "go",
  beamToNamed: "go",
  beamToReplacement: "replace",
  beamToReplacementNamed: "replace",
};

export const OVERLAY_VERBS: ReadonlySet<string> = new Set([
  "showDialog",
  "showCupertinoDialog",
  "showGeneralDialog",
  "showAdaptiveDialog",
  "showModalBottomSheet",
  "showMaterialModalBottomSheet",
  "showCupertinoModalBottomSheet",
  "showBottomSheet",
  "showCupertinoModalPopup",
  "showBarModalBottomSheet",
  // GetX: Get.dialog / Get.bottomSheet / Get.defaultDialog
  "dialog",
  "bottomSheet",
  "defaultDialog",
]);

/** Verb names generic enough that the receiver must look like a router before the call counts. */
const AMBIGUOUS_VERBS: ReadonlySet<string> = new Set(["to", "off", "offAll", "navigate", "replaceAll", "toName", "toNamed", "navigateTo"]);
const GET_ONLY_VERBS: ReadonlySet<string> = new Set(["dialog", "bottomSheet"]);
export const ROUTER_LIKE = /(?:^|\.)(?:Get|Modular|QR|Beamer|Routemaster|router|_router|appRouter|fluroRouter|navigator|Navigator|context|ctx|vRouter|GoRouter|Application|routerDelegate|Sailor|currentState)\b|Router\b|\.of\(/;

/** Whether `callee` (receiver chain plus name) is a plausible navigation call for a verb called `name`. */
export function acceptsCallee(name: string, callee: string): boolean {
  if (GET_ONLY_VERBS.has(name)) {
    return /^Get\./.test(callee);
  }
  return !AMBIGUOUS_VERBS.has(name) || ROUTER_LIKE.test(callee);
}

/** Calls that declare a route although their name is not distinctive. */
/** go_router's `StatefulNavigationShell.goBranch(index)`: switches to a tab of the bottom navigation. */
export const BRANCH_CALL = "goBranch";
/**
 * Calls that go back to a route already on the stack: Navigator / Routemaster / flutter_modular `popUntil`,
 * auto_route `popUntilRouteWithName` / `popUntilRouteWithPath`, Beamer `popToNamed`, and project helpers named `popUntil…`.
 */
export const POP_VERB = /^popUntil|^popToNamed$/;
export const KNOWN_DECLARATIONS: ReadonlySet<string> = new Set([
  "GoRoute", "TypedGoRoute", "TypedRelativeGoRoute", "GetPage", "ChildRoute", "ModuleRoute", "VWidget", "VNester",
  "QRoute", "AutoRoute", "AdaptiveRoute", "CustomRoute", "MaterialRoute", "CupertinoRoute", "SailorRoute",
]);
/** Lower-case declarations: Fluro `router.define`, flutter_modular v6 `r.child` / `r.module`. */
const METHOD_DECLARATIONS: ReadonlySet<string> = new Set(["define", "child", "module", "addRoute"]);
const DECLARATION_PATH_ARGS = ["path", "route", "url", "pattern", "routeName", "location"];
/** Arguments of a declaration that hold nested routes or configuration, not the page. */
const DECLARATION_NON_PAGE_ARGS: ReadonlySet<string> = new Set([
  "routes", "children", "nestedRoutes", "branches", "redirect", "guards", "middlewares", "binding", "bindings", "transition", "module",
]);
const ENTRY_ARGS: ReadonlySet<string> = new Set(["initialLocation", "initialRoute", "initialPath", "initialUrl"]);

const ROUTER_APPS: ReadonlySet<string> = new Set(["MaterialApp", "CupertinoApp", "WidgetsApp", "GetMaterialApp", "GetCupertinoApp"]);

const CALLBACK_USER = /^on[A-Z]/;
const STATE_LABELS: ReadonlySet<string> = new Set(["listener", "listenWhen", "onStateChanged", "onData", "onSuccess", "onError", "onDone"]);
const LIFECYCLE_FUNCTIONS: ReadonlySet<string> = new Set(["initState", "didChangeDependencies", "didUpdateWidget", "dispose"]);
const LIFECYCLE_CALLS: ReadonlySet<string> = new Set(["addPostFrameCallback", "delayed", "Timer", "periodic", "scheduleMicrotask"]);
const MAX_GUARDS = 4;
const MAX_ENCLOSING_CALLS = 4;
const MAX_GUARD_LENGTH = 140;
const MAX_ARGUMENT_TEXT = 300;
const MAX_WIDGET_SCAN = 4000;

function compact(text: string, limit: number): string {
  // A method chain broken over lines (`context\n  .read<Bloc>()`) should read as one expression.
  const flat = text.replace(/\s*\n\s*\./g, ".").replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}

function refOf(node: SyntaxNode, relativePath: string): TrailSourceRef {
  return { path: relativePath, line: node.startPosition.row + 1, column: node.startPosition.column + 1 };
}

function directChild(node: SyntaxNode, type: string): SyntaxNode | undefined {
  return node.namedChildren.find((child) => child.type === type);
}

const NO_PREFIXES: ReadonlySet<string> = new Set();
/** Import prefixes of the file being parsed (`b` in `import 'x.dart' as b;`); set for each file. */
let filePrefixes: ReadonlySet<string> = NO_PREFIXES;

/**
 * Constructor names in a snippet, in source order. A private class (`_Home`) is a class like any other. A name behind
 * one of `prefixes` is kept with it (`b.ResultPage`): the prefix says which import it comes from.
 */
export function widgetNames(text: string, prefixes: ReadonlySet<string> = NO_PREFIXES): string[] {
  const names: string[] = [];
  const pattern = /(?<![\w$.])(?:([a-z_$][\w$]*)\s*\.\s*)?(_*[A-Z][A-Za-z0-9_]*)\s*(?:<[^<>()]*>)?\s*(?:\.\s*[a-z_]\w*\s*)?\(/g;
  const scan = text.length > MAX_WIDGET_SCAN ? text.slice(0, MAX_WIDGET_SCAN) : text;
  for (let match = pattern.exec(scan); match; match = pattern.exec(scan)) {
    if (!match[1]) {
      names.push(match[2]);
    } else if (prefixes.has(match[1])) {
      names.push(`${match[1]}.${match[2]}`);
    }
  }
  return names;
}

/** `widgetNames` with the import prefixes of the file being parsed. */
function constructorNames(text: string): string[] {
  return widgetNames(text, filePrefixes);
}

interface ParsedArguments {
  positional: Array<{ text: string; start: number; end: number; node?: SyntaxNode }>;
  named: Array<{ name: string; text: string; start: number; end: number; node: SyntaxNode; argument: SyntaxNode }>;
}

function parseArguments(node: SyntaxNode, source: string): ParsedArguments {
  const positional: ParsedArguments["positional"] = [];
  const named: ParsedArguments["named"] = [];
  for (const child of node.namedChildren) {
    if (child.type === "named_argument") {
      const label = directChild(child, "label");
      const name = label ? directChild(label, "identifier")?.text : undefined;
      const values = child.namedChildren.filter((candidate) => candidate !== label);
      const first = values[0];
      const last = values[values.length - 1];
      if (name && first && last) {
        named.push({ name, text: source.slice(first.startIndex, last.endIndex).trim(), start: first.startIndex, end: last.endIndex, node: first, argument: child });
      }
    } else if (child.type === "argument") {
      positional.push({ text: child.text.trim(), start: child.startIndex, end: child.endIndex, node: child.firstNamedChild ?? undefined });
    }
  }
  return { positional, named };
}

interface Callee {
  name: string;
  callee: string;
  receiverType?: string;
  receiverConstructor?: string;
  receiver: string;
  /** The receiver node when it is a single identifier, to look its declaration up. */
  receiverNode?: SyntaxNode;
  /** `HomeRoute` in `TypedGoRoute<HomeRoute>(...)`. */
  typeArguments: string[];
}

function typeArgumentNames(node: SyntaxNode | undefined): string[] {
  return node ? node.namedChildren.filter((child) => child.type === "type_identifier").map((child) => child.text) : [];
}

/** Reads the callee of an `arguments` node: `identifier selector* selector(argument_part(arguments))`. */
function calleeOf(args: SyntaxNode, source: string): Callee | undefined {
  const owner = args.parent;
  // `const Foo()`, `const Foo.named()` and `new Foo()` carry the type next to the arguments instead of in a selector chain.
  if (owner && (owner.type === "const_object_expression" || owner.type === "new_expression")) {
    const type = owner.namedChildren.find((child) => child.type === "type_identifier");
    if (!type) {
      return undefined;
    }
    const named = owner.namedChildren.find((child) => child.type === "identifier")?.text;
    // `const b.ResultPage()` reads like a named constructor; `b` is an import prefix.
    if (named && filePrefixes.has(type.text) && /^_*[A-Z]/.test(named)) {
      return { name: named, callee: `${type.text}.${named}`, receiver: type.text, typeArguments: [] };
    }
    return { name: type.text, callee: named ? `${type.text}.${named}` : type.text, receiver: "", typeArguments: [] };
  }
  // `@RoutePage(name: 'X')` and `@TypedGoRoute<HomeRoute>(path: '/')`.
  if (owner && owner.type === "annotation") {
    const name = directChild(owner, "identifier")?.text;
    return name ? { name, callee: name, receiver: "", typeArguments: typeArgumentNames(directChild(owner, "type_arguments")) } : undefined;
  }
  const argumentPart = args.parent;
  if (!argumentPart || argumentPart.type !== "argument_part") {
    return undefined;
  }
  const selector = argumentPart.parent;
  if (!selector || selector.type !== "selector") {
    return undefined;
  }
  const tail = selector.previousSibling;
  if (!tail || !selector.parent) {
    return undefined;
  }
  let name: string | undefined;
  if (tail.type === "identifier") {
    name = tail.text;
  } else if (tail.type === "selector") {
    const assignable = tail.namedChildren.find((child) => child.type === "unconditional_assignable_selector" || child.type === "conditional_assignable_selector");
    name = assignable ? directChild(assignable, "identifier")?.text : undefined;
  }
  if (!name) {
    return undefined;
  }
  // The receiver chain is the run of identifier/selector siblings leading up to the callee.
  let start: SyntaxNode = tail;
  for (let sibling = tail.previousSibling; sibling && (sibling.type === "identifier" || sibling.type === "selector"); sibling = sibling.previousSibling) {
    start = sibling;
  }
  const callee = compact(source.slice(start.startIndex, tail.endIndex), 90);
  const leading = /^([A-Za-z_$][\w$]*)/.exec(callee)?.[1];
  const receiverType = leading && /^[A-Z]/.test(leading) && leading !== name ? leading : undefined;
  // `const HomeRoute().go(context)` keeps the constructor in a sibling node; `HomeRoute(id: 1).go(context)` in the chain text.
  const before = start.previousSibling;
  const receiverConstructor = before && (before.type === "const_object_expression" || before.type === "new_expression")
    ? before.namedChildren.find((child) => child.type === "type_identifier")?.text
    : /^([A-Z][\w$]*)(?:<[^()]*>)?\(/.exec(callee)?.[1];
  // Keep the constructor visible in the callee when it sits in a sibling node: `.go` -> `DetailsRoute().go`.
  const written = receiverConstructor && callee.startsWith(".") ? `${receiverConstructor}()${callee}` : callee;
  // Everything before the method name: `navigator` in `navigator.login`, nothing in `login`.
  const receiver = tail.type === "selector"
    ? compact(source.slice(start.startIndex, tail.startIndex), 90).replace(/[!?]+$/, "")
    : "";
  const receiverNode = tail.type === "selector" && start.type === "identifier" && start.nextSibling?.id === tail.id ? start : undefined;
  return {
    name, callee: written, receiverType, receiverConstructor, receiver, receiverNode,
    typeArguments: typeArgumentNames(directChild(argumentPart, "type_arguments")),
  };
}

const CONTEXT_PARAMETER_TYPES: ReadonlySet<string> = new Set(["BuildContext", "WidgetRef", "Ref", "GoRouterState", "NavigatorState"]);
const CONTEXT_PARAMETER_NAMES: ReadonlySet<string> = new Set(["context", "ctx", "key", "ref"]);

function signatureInfo(signature: SyntaxNode): FunctionFact | undefined {
  const inner = signature.type === "method_signature"
    ? signature.namedChildren.find((child) => /signature$/.test(child.type)) ?? signature
    : signature;
  const name = directChild(inner, "identifier")?.text;
  if (!name) {
    return undefined;
  }
  const params: string[] = [];
  const types: Array<string | undefined> = [];
  const positional: string[] = [];
  for (const parameter of inner.descendantsOfType("formal_parameter")) {
    const type = directChild(parameter, "type_identifier")?.text;
    const parameterName = directChild(parameter, "identifier")?.text;
    if (parameterName && parameter.parent?.type === "formal_parameter_list" && parameter.parent.parent?.id === inner.id) {
      positional.push(parameterName);
    }
    if (parameterName && !CONTEXT_PARAMETER_NAMES.has(parameterName) && !CONTEXT_PARAMETER_TYPES.has(type ?? "")) {
      params.push(parameterName);
      types.push(type);
    }
  }
  const isStatic = signature.type === "method_signature" && signature.children.some((child) => child.type === "static");
  return { name, params, types, positional, ...(isStatic ? { isStatic } : {}) };
}

/** `!x` for a simple condition, `!(a && b)` otherwise; negating `!x` gives `x` rather than `!!x`. */
export function negate(condition: string): string {
  if (/^![\w.?]+$/.test(condition)) {
    return condition.slice(1);
  }
  return /^[\w.?]+$/.test(condition) ? `!${condition}` : `!(${condition})`;
}

function ifGuard(node: SyntaxNode, child: SyntaxNode, source: string): string | undefined {
  const consequence = node.childForFieldName("consequence");
  if (!consequence) {
    return undefined;
  }
  const head = source.slice(node.startIndex, consequence.startIndex);
  const condition = head.replace(/^\s*if\s*\(/, "").replace(/\)\s*$/, "").trim();
  if (!condition) {
    return undefined;
  }
  if (child.startIndex >= consequence.startIndex && child.endIndex <= consequence.endIndex) {
    return condition;
  }
  const alternative = node.childForFieldName("alternative");
  if (alternative && child.startIndex >= alternative.startIndex && child.endIndex <= alternative.endIndex) {
    return negate(condition);
  }
  return undefined;
}

function ternaryGuard(node: SyntaxNode, child: SyntaxNode, source: string): string | undefined {
  const question = node.children.find((candidate) => candidate.type === "?");
  const colon = node.children.find((candidate) => candidate.type === ":");
  if (!question || !colon) {
    return undefined;
  }
  // `a ?? false ? x : y` parses as `a ?? (false ? x : y)`: the condition starts where the `??` expression does.
  const outer = node.parent?.type === "if_null_expression" && node.parent.endIndex === node.endIndex ? node.parent : node;
  const condition = source.slice(outer.startIndex, question.startIndex).trim();
  if (child.startIndex >= question.endIndex && child.endIndex <= colon.startIndex) {
    return condition;
  }
  if (child.startIndex >= colon.endIndex) {
    return negate(condition);
  }
  return undefined;
}

/** `if (isAdmin) AdminButton() else GuestButton()` inside a list, set or map literal. */
function elementGuard(node: SyntaxNode, child: SyntaxNode, source: string): string | undefined {
  const open = node.children.find((candidate) => candidate.type === "(");
  const close = node.children.find((candidate) => candidate.type === ")");
  if (!open || !close || child.startIndex < close.endIndex) {
    return undefined;
  }
  const condition = source.slice(open.endIndex, close.startIndex).trim();
  const otherwise = node.children.find((candidate) => candidate.type === "else");
  return otherwise && child.startIndex > otherwise.startIndex ? negate(condition) : condition;
}

/** The `when` clause of a case (`case Status.ok when s.code > 2:`, `Kind.y when vip =>`), if it has one. */
function whenClause(node: SyntaxNode): string | undefined {
  const keyword = node.children.findIndex((child) => child.type === "when");
  const clause = keyword >= 0 ? node.children.slice(keyword + 1).find((child) => child.isNamed) : undefined;
  return clause?.text.trim() || undefined;
}

/** `switch (mode) { Mode.full => FullButton(), _ => ... }`: the case an expression is the result of. */
function switchExpressionGuard(node: SyntaxNode): string | undefined {
  const subject = node.parent?.namedChildren.find((candidate) => candidate.type === "parenthesized_expression")?.text.replace(/^\(|\)$/g, "").trim();
  const pattern = node.namedChildren[0]?.text.trim();
  if (!subject || !pattern) {
    return undefined;
  }
  const when = whenClause(node);
  const matched = pattern === "_" ? `${subject} is none of the other cases` : `${subject} == ${pattern}`;
  return when ? `${matched} && ${when}` : matched;
}

/** Statements before `child` that leave the function when their condition holds: what follows runs only when it does not. */
function earlyReturnGuards(block: SyntaxNode, child: SyntaxNode, source: string): string[] {
  const guards: string[] = [];
  for (const statement of block.namedChildren) {
    if (statement.startIndex >= child.startIndex) {
      break;
    }
    const consequence = statement.type === "if_statement" && !statement.childForFieldName("alternative") ? statement.childForFieldName("consequence") : undefined;
    if (!consequence || !/(?:^|[;{}]\s*)(?:return|throw)\b[^;{}]*;\s*\}?\s*$/.test(consequence.text)) {
      continue;
    }
    const condition = source.slice(statement.startIndex, consequence.startIndex).replace(/^\s*if\s*\(/, "").replace(/\)\s*$/, "").trim();
    if (condition) {
      guards.push(negate(condition));
    }
  }
  return guards;
}

/** A `case` of a switch statement: its pattern with its `when` clause, and whether statements follow its colon. */
function caseParts(node: SyntaxNode): { pattern?: string; when?: string; hasBody: boolean } {
  const colon = node.children.findIndex((child) => child.type === ":");
  const head = colon >= 0 ? node.children.slice(0, colon) : node.children;
  const pattern = head.find((child) => child.isNamed && child.type !== "case_builtin");
  return {
    pattern: pattern && !/_statement$|expression_statement|^block$/.test(pattern.type) ? pattern.text : undefined,
    when: whenClause(node),
    hasBody: colon >= 0 && node.children.slice(colon + 1).some((child) => child.isNamed && child.type !== "comment"),
  };
}

function switchGuard(node: SyntaxNode): string | undefined {
  const container = node.parent?.parent;
  const subject = container && container.type === "switch_statement"
    ? container.namedChildren.find((child) => child.type === "parenthesized_expression")?.text.replace(/^\(|\)$/g, "").trim()
    : undefined;
  // `case failure: case success: body` parses as an empty case followed by the one that holds the body; an empty
  // case right before `default:` falls through into it the same way.
  const fallen: string[] = [];
  for (let previous = node.previousNamedSibling; previous && previous.type === "switch_statement_case"; previous = previous.previousNamedSibling) {
    const parts = caseParts(previous);
    if (parts.hasBody || !parts.pattern) {
      break;
    }
    fallen.unshift(parts.when ? `${subject} == ${parts.pattern} && ${parts.when}` : `${subject} == ${parts.pattern}`);
  }
  if (node.type === "switch_statement_default") {
    if (!subject) {
      return "default case";
    }
    return fallen.length ? `(${[...fallen, `${subject} is none of the other cases`].join(" || ")})` : `${subject} is none of the other cases`;
  }
  const own = caseParts(node);
  if (!own.pattern) {
    return undefined;
  }
  if (!subject) {
    return `case ${[...fallen, own.when ? `${own.pattern} when ${own.when}` : own.pattern].join(" or ")}`;
  }
  const labels = [...fallen, own.when ? `${subject} == ${own.pattern} && ${own.when}` : `${subject} == ${own.pattern}`];
  return labels.length > 1 ? `(${labels.join(" || ")})` : labels[0];
}

/** Splits `'/a': (context) => A()` at the colon that follows the key, ignoring colons inside the key's string. */
function splitMapEntry(text: string): { key: string; value: string } | undefined {
  const trimmed = text.trim();
  const quote = trimmed[0];
  let colon = -1;
  if (quote === "'" || quote === '"') {
    const end = trimmed.indexOf(quote, 1);
    colon = end >= 0 ? trimmed.indexOf(":", end + 1) : -1;
  } else {
    colon = trimmed.indexOf(":");
  }
  return colon > 0 ? { key: trimmed.slice(0, colon).trim(), value: trimmed.slice(colon + 1).trim() } : undefined;
}

/** The `StatefulShellRoute` and `StatefulShellBranch` a `GoRoute` is declared in, if any. */
const SHELL_BUILDERS: ReadonlySet<string> = new Set(["builder", "pageBuilder", "navigatorContainerBuilder"]);

/** The shell and branch a route is declared in. With `self`, `args` are a `StatefulShellBranch`'s own arguments. */
function shellOf(args: SyntaxNode, source: string, self = false): RouteDeclFact["shell"] {
  let branch: number | undefined = self ? args.id : undefined;
  for (let node: SyntaxNode | null = args.parent; node; node = node.parent) {
    if (node.type !== "arguments") {
      continue;
    }
    const callee = calleeOf(node, source);
    if (!callee) {
      continue;
    }
    if (branch === undefined && callee.name === "StatefulShellBranch") {
      branch = node.id;
    } else if (callee.name === "StatefulShellRoute" || callee.callee.startsWith("StatefulShellRoute.")) {
      return branch === undefined ? undefined : { shell: node.id, branch };
    }
  }
  return undefined;
}

function labelName(argument: SyntaxNode): string | undefined {
  const label = directChild(argument, "label");
  return label ? directChild(label, "identifier")?.text : undefined;
}

function triggerFromFunction(name: string | undefined): { kind: TriggerKind; hint?: string } {
  if (!name) {
    return { kind: "unknown" };
  }
  if (LIFECYCLE_FUNCTIONS.has(name)) {
    return { kind: "lifecycle", hint: name };
  }
  // Whole words of the name: `_openStatement` is not about a state, `_parseState` is.
  const words = name.replace(/^_+/, "").split(/(?=[A-Z])|_/).map((word) => word.toLowerCase());
  if (words.some((word) => STATE_WORDS.has(word))) {
    return { kind: "state", hint: name };
  }
  if (words[0] === "on" || words[0] === "handle" || words.some((word) => USER_WORDS.has(word))) {
    return { kind: "user", hint: name };
  }
  return { kind: "unknown", hint: name };
}

const STATE_WORDS: ReadonlySet<string> = new Set(["listener", "listen", "state", "states", "parse", "react", "observe", "observer", "result", "status", "response"]);
const USER_WORDS: ReadonlySet<string> = new Set([
  "tap", "tapped", "press", "pressed", "click", "clicked", "submit", "submitted", "confirm", "confirmed", "select", "selected",
]);

/**
 * Where the methods of a file are wired: `onPressed: _openStatement`, `onTap: () => _open(context)`,
 * `listener: _parseState`. What triggers a method says more about its navigation than its name does.
 */
function collectWirings(root: SyntaxNode): Map<string, { kind: TriggerKind; hint: string }> {
  const wirings = new Map<string, { kind: TriggerKind; hint: string }>();
  const conflicting = new Set<string>();
  for (const argument of root.descendantsOfType("named_argument")) {
    const label = labelName(argument);
    const kind: TriggerKind | undefined = !label ? undefined : STATE_LABELS.has(label) ? "state" : CALLBACK_USER.test(label) ? "user" : undefined;
    if (!label || !kind) {
      continue;
    }
    const value = argument.text.slice(argument.text.indexOf(":") + 1).trim();
    const tearOff = /^(?:this\.|widget\.)?(_?[a-z]\w*)$/.exec(value)?.[1];
    const called = tearOff ? [tearOff] : [...value.slice(0, 600).matchAll(/(?<![\w.$])(_?[a-z]\w*)\s*\(/g)].map((match) => match[1]);
    for (const name of called) {
      const known = wirings.get(name);
      if (known && known.kind !== kind) {
        conflicting.add(name);
      } else if (!known) {
        wirings.set(name, { kind, hint: label });
      }
    }
  }
  conflicting.forEach((name) => wirings.delete(name));
  return wirings;
}

interface Context {
  owner?: string;
  fn?: FunctionFact;
  trigger: { kind: TriggerKind; hint?: string };
  guards: string[];
  /** The trigger was guessed from the name of the enclosing function: where that function is wired says more. */
  triggerFromName?: boolean;
  goRouteNodeId?: number;
  /** Start of the `arguments` of the calls around this one, inside the same function, innermost first. */
  within: Array<{ line: number; column: number }>;
}

/** Walks from a call up to the file, collecting the class it lives in, its trigger and the conditions guarding it. */
function contextOf(args: SyntaxNode, source: string, goRouteNodes: Map<number, number>): Context {
  const guards: string[] = [];
  const within: Context["within"] = [];
  let trigger: Context["trigger"] | undefined;
  let fn: Context["fn"];
  let owner: string | undefined;
  let goRoute: number | undefined;
  let child: SyntaxNode = args;
  for (let node: SyntaxNode | null = args.parent; node; child = node, node = node.parent) {
    switch (node.type) {
      case "named_argument": {
        const label = labelName(node);
        if (label === "redirect" && !trigger) {
          trigger = { kind: "redirect", hint: label };
        } else if (label && !trigger && !fn) {
          if (STATE_LABELS.has(label)) {
            trigger = { kind: "state", hint: label };
          } else if (CALLBACK_USER.test(label)) {
            trigger = { kind: "user", hint: label };
          }
        }
        break;
      }
      case "arguments": {
        if (node !== args && goRoute === undefined && goRouteNodes.has(node.id)) {
          goRoute = goRouteNodes.get(node.id);
        }
        if (node !== args && !fn && within.length < MAX_ENCLOSING_CALLS) {
          within.push({ line: node.startPosition.row + 1, column: node.startPosition.column + 1 });
        }
        if (!trigger && !fn) {
          const outer = calleeOf(node, source);
          if (outer && LIFECYCLE_CALLS.has(outer.name)) {
            trigger = { kind: "lifecycle", hint: outer.name };
          }
        }
        break;
      }
      case "if_statement":
        if (!fn) {
          const guard = ifGuard(node, child, source);
          if (guard) {
            guards.unshift(compact(guard, MAX_GUARD_LENGTH));
          }
        }
        break;
      case "conditional_expression":
        if (!fn) {
          const guard = ternaryGuard(node, child, source);
          if (guard) {
            guards.unshift(compact(guard, MAX_GUARD_LENGTH));
          }
        }
        break;
      case "if_element":
      case "switch_expression_case":
        if (!fn) {
          const guard = node.type === "if_element" ? elementGuard(node, child, source) : switchExpressionGuard(node);
          if (guard) {
            guards.unshift(compact(guard, MAX_GUARD_LENGTH));
          }
        }
        break;
      case "block":
        if (!fn) {
          guards.unshift(...earlyReturnGuards(node, child, source).map((guard) => compact(guard, MAX_GUARD_LENGTH)));
        }
        break;
      case "switch_statement_case":
      case "switch_statement_default":
        if (!fn) {
          // `case x: if (!mounted) return; go(...)`: the statements of a case are not in a block of their own.
          guards.unshift(...earlyReturnGuards(node, child, source).map((guard) => compact(guard, MAX_GUARD_LENGTH)));
          const guard = switchGuard(node);
          if (guard) {
            guards.unshift(compact(guard, MAX_GUARD_LENGTH));
          }
        }
        break;
      case "function_body": {
        if (!fn) {
          const previous = node.previousSibling;
          if (previous && /^(method|function|constructor|getter|setter)_signature$/.test(previous.type)) {
            fn = signatureInfo(previous);
          }
        }
        break;
      }
      case "class_definition":
      case "mixin_declaration":
      case "extension_declaration":
        if (!owner) {
          owner = directChild(node, "identifier")?.text
            ?? (node.type === "extension_declaration" ? node.namedChildren.filter((candidate) => candidate.type === "type_identifier").pop()?.text : undefined);
        }
        break;
      default:
        break;
    }
  }
  return {
    owner,
    fn,
    trigger: trigger ?? triggerFromFunction(fn?.name),
    triggerFromName: !trigger && !!fn,
    guards: guards.slice(0, MAX_GUARDS),
    goRouteNodeId: goRoute,
    within,
  };
}

/** `AuthNavigator` in `final nav = AuthNavigator(router)`: the constructor a variable is initialised with. */
function constructorInitializer(definition: SyntaxNode, nameNode: SyntaxNode): string | undefined {
  const value = nameNode.nextNamedSibling;
  const call = value?.nextNamedSibling;
  return value && value.type === "identifier" && /^_*[A-Z]/.test(value.text) && call?.type === "selector" && !!directChild(call, "argument_part")
    ? value.text
    : undefined;
}

/**
 * The declared type of `name` where it is a parameter or a local variable visible at `from`. Returns `""` when the
 * name is declared there without a type the scan can read (it still hides any field of the same name).
 */
function localTypeOf(from: SyntaxNode, name: string): string | undefined {
  let child: SyntaxNode = from;
  for (let node: SyntaxNode | null = from.parent; node; child = node, node = node.parent) {
    if (node.type === "block") {
      for (const statement of node.namedChildren) {
        if (statement.startIndex >= child.startIndex) {
          break;
        }
        const definition = statement.type === "local_variable_declaration" ? directChild(statement, "initialized_variable_definition") : undefined;
        const declared = definition ? directChild(definition, "identifier") : undefined;
        if (definition && declared?.text === name) {
          return directChild(definition, "type_identifier")?.text ?? constructorInitializer(definition, declared) ?? "";
        }
      }
    }
    const parameters = node.type === "function_expression"
      ? directChild(node, "formal_parameter_list")
      : node.type === "function_body" && node.previousSibling && /signature$/.test(node.previousSibling.type)
        ? node.previousSibling
        : undefined;
    for (const parameter of parameters ? parameters.descendantsOfType("formal_parameter") : []) {
      if (directChild(parameter, "identifier")?.text === name) {
        return directChild(parameter, "type_identifier")?.text ?? "";
      }
    }
    if (node.type === "class_definition" || node.type === "mixin_declaration" || node.type === "extension_declaration") {
      break;
    }
  }
  return undefined;
}

/** List literals already read in the file being parsed, by node id; emptied for each file. */
const constructedLists = new Map<number, { constructed: ConstructedFact[]; partial: boolean }>();

/** Nodes a constructor call can sit under and still be an entry of the list it is written in. */
const LIST_ENTRY_PATH: ReadonlySet<string> = new Set(["selector", "argument_part", "if_element", "spread_element", "list_literal", "const_object_expression", "new_expression"]);

function constructedAt(args: SyntaxNode, guards: string[], source: string, relativePath: string): ConstructedFact | undefined {
  const callee = calleeOf(args, source);
  if (!callee) {
    return undefined;
  }
  // `MenuItem(...)`, `const MenuItem(...)`, and a named constructor: `const MenuItem.local(...)` (the type is the name)
  // or `MenuItem.local(...)` (the type is the receiver). Phase 2 reads a named constructor's fields only when the class
  // declares it as a generative constructor; a factory or a static method of that spelling stays unread.
  let className: string | undefined;
  let constructor: string | undefined;
  if (/^_*[A-Z]/.test(callee.name) && callee.callee === callee.name) {
    className = callee.name;
  } else if (/^_*[A-Z]/.test(callee.name) && !callee.receiver && callee.callee.startsWith(`${callee.name}.`)) {
    className = callee.name;
    constructor = callee.callee.slice(callee.name.length + 1);
  } else if (/^[a-z_$]/.test(callee.name) && /^_*[A-Z][\w$]*$/.test(callee.receiver) && callee.callee === `${callee.receiver}.${callee.name}`) {
    className = callee.receiver;
    constructor = callee.name;
  }
  if (!className) {
    return undefined;
  }
  const parsed = parseArguments(args, source);
  return {
    className,
    ...(constructor ? { namedConstructor: constructor } : {}),
    positional: parsed.positional.map((item) => compact(item.text, MAX_ARGUMENT_TEXT)),
    named: parsed.named.map((item) => ({ name: item.name, text: compact(item.text, MAX_ARGUMENT_TEXT) })),
    guards,
    source: refOf(args, relativePath),
  };
}

/**
 * The objects an expression writes in place: the constructor calls that are entries of a list literal (with the
 * `if` each one is under), or one constructor call. `nodes` are the sibling nodes that make up the expression.
 */
function constructedIn(nodes: SyntaxNode[], source: string, relativePath: string): { constructed: ConstructedFact[]; partial: boolean } | undefined {
  const parts = nodes.filter((node) => node.isNamed && node.text !== "!");
  const list = parts.length === 1 && parts[0].type === "list_literal" ? parts[0] : undefined;
  // One list is read by many calls (`items[index].title`, `items[index].path`): they share one result.
  const known = list ? constructedLists.get(list.id) : undefined;
  if (known) {
    return known;
  }
  if (!list) {
    const single = parts.length === 1 && (parts[0].type === "const_object_expression" || parts[0].type === "new_expression")
      ? directChild(parts[0], "arguments")
      : parts.length === 2 && parts[0].type === "identifier" && parts[1].type === "selector"
        ? directChild(parts[1], "argument_part")?.namedChildren.find((child) => child.type === "arguments")
        : undefined;
    const fact = single ? constructedAt(single, [], source, relativePath) : undefined;
    return fact ? { constructed: [fact], partial: false } : undefined;
  }
  const constructed: ConstructedFact[] = [];
  const read: SyntaxNode[] = [];
  let partial = false;
  for (const node of list.descendantsOfType(["for_element", "spread_element"])) {
    // A loop or a spread of something that is not itself a literal adds entries the scan cannot list.
    partial ||= node.type === "for_element" || !directChild(node, "list_literal");
  }
  for (const args of list.descendantsOfType("arguments")) {
    const guards: string[] = [];
    let entry = true;
    let child: SyntaxNode = args;
    for (let node: SyntaxNode | null = args.parent; node && node.id !== list.id; child = node, node = node.parent) {
      if (!LIST_ENTRY_PATH.has(node.type)) {
        entry = false;
        break;
      }
      if (node.type === "if_element") {
        const guard = elementGuard(node, child, source);
        if (!guard) {
          // Written in the condition, not in what the `if` adds.
          entry = false;
          break;
        }
        guards.unshift(compact(guard, MAX_GUARD_LENGTH));
      }
    }
    // `MenuItem(...).copyWith(...)` is not the object as constructed.
    const selector = args.parent?.parent;
    if (!entry || (selector?.type === "selector" && selector.nextSibling?.type === "selector")) {
      continue;
    }
    const fact = constructedAt(args, guards, source, relativePath);
    if (fact) {
      constructed.push(fact);
      read.push(args);
    }
  }
  // An entry that is not a constructor call the scan reads (`Item.fromJson(json)`, `item.copyWith(...)`, a variable)
  // still is an entry: the list is then only partly known.
  let start = -1;
  const entries: Array<[number, number]> = [];
  for (const child of list.children) {
    if (child.type === "," || child.type === "]") {
      if (start >= 0) {
        entries.push([start, child.startIndex]);
      }
      start = -1;
    } else if (child.isNamed && child.type !== "comment" && start < 0) {
      start = child.startIndex;
    }
  }
  partial ||= entries.some(([from, to]) => !read.some((args) => args.startIndex >= from && args.endIndex <= to));
  constructedLists.set(list.id, { constructed, partial });
  return { constructed, partial };
}

type Origin = Pick<DataArgumentFact, "origin" | "constructed" | "partial" | "type" | "onWidget" | "element"> & {
  /** The name the trail ends at: for `member`, the field, getter or top-level variable. */
  name: string;
  /** `List<MenuItem>`: the class of an element. */
  elementType?: string;
};

const MAX_ORIGIN_DEPTH = 4;
const ELEMENT_CALLBACKS: ReadonlySet<string> = new Set(["map", "forEach", "expand"]);

/** The declared type among the direct children of a declaration: `MenuItem`, or `List` with its one type argument. */
function declaredType(node: SyntaxNode): { type?: string; elementType?: string } {
  const type = directChild(node, "type_identifier");
  const typeArguments = type?.nextNamedSibling?.type === "type_arguments" ? typeArgumentNames(type.nextNamedSibling) : [];
  return { type: type?.text, elementType: typeArguments.length === 1 ? typeArguments[0] : undefined };
}

/** Where the value of an expression comes from: `items`, `items[index]`, `widget.items`, a list literal, a constructor call. */
function originOfExpression(nodes: SyntaxNode[], source: string, relativePath: string, depth: number): Origin {
  const parts = nodes.filter((node) => node.isNamed && node.text !== "!");
  const written = constructedIn(parts, source, relativePath);
  if (written) {
    return { origin: "constructed", name: "", ...written };
  }
  const head = parts[0];
  if (!head || head.type !== "identifier" && head.type !== "this") {
    return { origin: "unknown", name: "" };
  }
  let rest = parts.slice(1);
  const qualifier = head.text === "widget" || head.type === "this" ? head.text : undefined;
  let name = head.text;
  if (qualifier) {
    const member = rest[0]?.type === "selector" ? /^\.([A-Za-z_$][\w$]*)$/.exec(rest[0].text.trim())?.[1] : undefined;
    if (!member) {
      return { origin: "unknown", name: "" };
    }
    name = member;
    rest = rest.slice(1);
  }
  const indexed = rest.length === 1 && rest[0].type === "selector" && /^\[[\s\S]*\]$/.test(rest[0].text.trim());
  if (rest.length && !indexed) {
    return { origin: "unknown", name: "" };
  }
  const origin: Origin = qualifier === "widget"
    ? { origin: "member", name, onWidget: true }
    : qualifier
      ? { origin: "member", name }
      : originOf(head, name, source, relativePath, depth + 1);
  if (!indexed) {
    return origin;
  }
  return origin.origin === "typed" || origin.origin === "parameter" ? { ...origin, type: origin.elementType, elementType: undefined } : { ...origin, element: true };
}

/**
 * Where `name`, used at `from`, comes from: a local variable (its declared type, or what it is initialised with), the
 * variable of a `for (... in ...)`, a closure parameter (of `.map` / `.forEach`: an element of the receiver), a
 * parameter of the enclosing function, or none of these, which leaves a field, a getter or a top-level variable.
 */
function originOf(from: SyntaxNode, name: string, source: string, relativePath: string, depth = 0): Origin {
  if (depth > MAX_ORIGIN_DEPTH) {
    return { origin: "unknown", name };
  }
  const elementOf = (origin: Origin): Origin =>
    origin.origin === "typed" || origin.origin === "parameter" ? { ...origin, type: origin.elementType, elementType: undefined } : { ...origin, element: true };
  const typed = (declared: { type?: string; elementType?: string }): Origin =>
    declared.type ? { origin: "typed", name, ...declared } : { origin: "unknown", name };
  let child: SyntaxNode = from;
  for (let node: SyntaxNode | null = from.parent; node; child = node, node = node.parent) {
    if (node.type === "block") {
      for (const statement of node.namedChildren) {
        if (statement.startIndex >= child.startIndex) {
          break;
        }
        const definition = statement.type === "local_variable_declaration" ? directChild(statement, "initialized_variable_definition") : undefined;
        const declared = definition ? directChild(definition, "identifier") : undefined;
        if (!definition || declared?.text !== name) {
          continue;
        }
        const equals = definition.children.findIndex((candidate) => candidate.type === "=");
        const value = equals >= 0 ? originOfExpression(definition.children.slice(equals + 1), source, relativePath, depth) : undefined;
        // What it is initialised with says more than its type; the type is the fallback.
        return value && value.origin !== "unknown" ? { ...value, name: value.name || name } : typed(declaredType(definition));
      }
    }
    if ((node.type === "for_element" || node.type === "for_statement") && child.type !== "for_loop_parts") {
      const parts = directChild(node, "for_loop_parts");
      const keyword = parts?.children.findIndex((candidate) => candidate.type === "in") ?? -1;
      if (parts && keyword > 0 && parts.children[keyword - 1].text === name) {
        const declared = declaredType(parts);
        return declared.type ? typed(declared) : elementOf(originOfExpression(parts.children.slice(keyword + 1).filter((candidate) => candidate.type !== ")"), source, relativePath, depth));
      }
    }
    if (node.type === "function_expression") {
      const parameters = directChild(node, "formal_parameter_list")?.namedChildren.filter((candidate) => candidate.type === "formal_parameter") ?? [];
      const index = parameters.findIndex((parameter) => directChild(parameter, "identifier")?.text === name);
      if (index >= 0) {
        const declared = declaredType(parameters[index]);
        if (declared.type) {
          return typed(declared);
        }
        // `items.map((item) => ...)`: the first parameter is an element of what `map` is called on.
        const selector = node.parent?.type === "argument" ? node.parent.parent?.parent?.parent : undefined;
        const method = selector?.type === "selector" && selector.previousSibling?.type === "selector"
          ? /^\.([A-Za-z_$][\w$]*)$/.exec(selector.previousSibling.text.trim())?.[1]
          : undefined;
        if (index !== 0 || !selector || !method || !ELEMENT_CALLBACKS.has(method)) {
          return { origin: "unknown", name };
        }
        const receiver: SyntaxNode[] = [];
        for (let sibling = selector.previousSibling!.previousSibling; sibling && (sibling.type === "identifier" || sibling.type === "selector" || sibling.type === "this"); sibling = sibling.previousSibling) {
          receiver.unshift(sibling);
        }
        return elementOf(originOfExpression(receiver, source, relativePath, depth));
      }
    }
    if (node.type === "function_body" && node.previousSibling && /signature$/.test(node.previousSibling.type)) {
      const parameter = node.previousSibling.descendantsOfType("formal_parameter").find((candidate) => directChild(candidate, "identifier")?.text === name);
      if (parameter) {
        return { origin: "parameter", name, ...declaredType(parameter) };
      }
    }
    if (node.type === "class_definition" || node.type === "mixin_declaration" || node.type === "extension_declaration") {
      break;
    }
  }
  return { origin: "member", name };
}

const NOT_A_VARIABLE: ReadonlySet<string> = new Set(["true", "false", "null", "this", "super", "widget", "state"]);
const DATA_ARGUMENT = /^(?:(this|widget)\s*\.\s*)?([a-z_$][\w$]*)(\[[^\[\]]*\])?((?:\s*[!?]?\s*\.\s*[A-Za-z_$][\w$]*)*)\s*!?$/;

/** Reads an argument such as `items[index].path` or `appRoute.toPath` (see `DataArgumentFact`). */
function dataArgument(text: string, label: string | undefined, node: SyntaxNode | undefined, source: string, relativePath: string): DataArgumentFact | undefined {
  const match = DATA_ARGUMENT.exec(text);
  if (!match || !node || CONTEXT_PARAMETER_NAMES.has(match[2]) || NOT_A_VARIABLE.has(match[2])) {
    return undefined;
  }
  const members = [...match[4].matchAll(/[A-Za-z_$][\w$]*/g)].map((item) => item[0]);
  const receiver = members.length ? text.slice(0, text.length - match[4].length - (/!$/.test(text) ? 1 : 0)).trim().replace(/[!?]+$/, "") : "";
  let origin: Origin;
  if (match[1] === "widget") {
    origin = { origin: "member", name: match[2], onWidget: true };
  } else if (match[1]) {
    origin = { origin: "member", name: match[2] };
  } else {
    origin = originOf(node, match[2], source, relativePath);
  }
  if (match[3]) {
    origin = origin.origin === "typed" || origin.origin === "parameter" ? { ...origin, type: origin.elementType } : { ...origin, element: true };
  }
  return {
    text,
    label,
    variable: origin.name || match[2],
    receiver,
    members,
    origin: origin.origin,
    constructed: origin.constructed,
    partial: origin.partial || undefined,
    type: origin.origin === "typed" || origin.origin === "parameter" ? origin.type : undefined,
    onWidget: origin.onWidget,
    element: origin.element,
  };
}

function enclosingTypeName(node: SyntaxNode): string {
  for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
    if (ancestor.type === "class_definition" || ancestor.type === "mixin_declaration" || ancestor.type === "extension_declaration") {
      return directChild(ancestor, "identifier")?.text
        ?? `<extension on ${ancestor.namedChildren.filter((candidate) => candidate.type === "type_identifier").pop()?.text ?? "?"}>`;
    }
  }
  return "";
}

function insideFunction(node: SyntaxNode): boolean {
  for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
    if (ancestor.type === "function_body" || ancestor.type === "function_expression") {
      return true;
    }
  }
  return false;
}

/** `final AuthNavigator navigator;`, `late final Cart _cart;`, `final navigator = AuthNavigator(router);` (fields and top-level variables). */
function collectFields(root: SyntaxNode, source: string, relativePath: string): FieldFact[] {
  const fields: FieldFact[] = [];
  for (const node of root.descendantsOfType(["initialized_identifier", "static_final_declaration"])) {
    const nameNode = directChild(node, "identifier");
    const list = node.parent;
    if (!nameNode || !list || insideFunction(node)) {
      continue;
    }
    // The type is written before the list of names: `final Cart a, b;`.
    let type: string | undefined;
    let elementType: string | undefined;
    for (let sibling = list.previousNamedSibling; sibling; sibling = sibling.previousNamedSibling) {
      if (sibling.type === "type_identifier") {
        type = sibling.text;
        break;
      }
      if (!/_builtin$|^inferred_type$|^type_arguments$|^nullable_type$/.test(sibling.type)) {
        break;
      }
      if (sibling.type === "type_arguments") {
        const names = typeArgumentNames(sibling);
        elementType = names.length === 1 ? names[0] : undefined;
      }
    }
    type ??= constructorInitializer(node, nameNode);
    // `static const items = [MenuItem(...), ...]`: the objects the field holds, when they are written in place.
    const equals = node.children.findIndex((candidate) => candidate.type === "=");
    const written = equals >= 0 ? constructedIn(node.children.slice(equals + 1), source, relativePath) : undefined;
    if (type || written?.constructed.length) {
      fields.push({
        owner: enclosingTypeName(node), name: nameNode.text, type: type ?? "", elementType,
        constructed: written?.constructed.length ? written.constructed : undefined, partial: written?.partial || undefined,
      });
    }
  }
  // `List<MenuItem> get items => [MenuItem(...), ...]`: a getter reads like a field where it is used.
  for (const signature of root.descendantsOfType("getter_signature")) {
    const nameNode = signature.namedChildren.filter((child) => child.type === "identifier").pop();
    const holder = signature.parent?.type === "method_signature" ? signature.parent : signature;
    const body = holder.nextSibling?.type === "function_body" ? holder.nextSibling : undefined;
    if (!nameNode || !body || insideFunction(signature)) {
      continue;
    }
    const block = directChild(body, "block");
    const returns = block ? block.namedChildren.filter((child) => child.type === "return_statement") : [];
    const value = block
      ? (block.namedChildren.length === 1 && returns.length === 1 ? returns[0].children.filter((child) => child.type !== "return" && child.type !== ";") : [])
      : body.children.filter((child) => child.type !== "=>" && child.type !== ";");
    const written = value.length ? constructedIn(value, source, relativePath) : undefined;
    const declared = declaredType(signature);
    if (declared.type || written?.constructed.length) {
      fields.push({
        owner: enclosingTypeName(signature), name: nameNode.text, type: declared.type ?? "", elementType: declared.elementType,
        constructed: written?.constructed.length ? written.constructed : undefined, partial: written?.partial || undefined,
      });
    }
  }
  return fields;
}

function collectFunctions(root: SyntaxNode): FunctionDeclFact[] {
  const functions: FunctionDeclFact[] = [];
  for (const node of root.descendantsOfType(["function_signature", "getter_signature"])) {
    const name = directChild(node, "identifier")?.text;
    // A local function inside another function is not callable from elsewhere.
    if (name && !insideFunction(node)) {
      functions.push({ name, owner: enclosingTypeName(node) || undefined });
    }
  }
  return functions;
}

const PAGE_CLASS_BASES = /^(?:GoRouteData|RelativeGoRouteData|BeamLocation)\b/;

/** The parameters of a class's unnamed constructor, with the default written for each. */
function constructorParameters(classNode: SyntaxNode, className: string, source: string): ClassFact["parameters"] {
  const list = classNode.descendantsOfType(["constant_constructor_signature", "constructor_signature"])
    .find((signature) => {
      const identifiers = signature.namedChildren.filter((child) => child.type === "identifier");
      return identifiers.length === 1 && identifiers[0].text === className;
    })
    ?.namedChildren.find((child) => child.type === "formal_parameter_list");
  return list ? parameterList(list, source) : undefined;
}

/** `const Item.local({required this.path}) : external = false`: each generative named constructor of the class. */
function namedConstructors(classNode: SyntaxNode, className: string, source: string): ClassFact["namedConstructors"] {
  const found: NonNullable<ClassFact["namedConstructors"]> = [];
  for (const signature of classNode.descendantsOfType(["constant_constructor_signature", "constructor_signature"])) {
    const identifiers = signature.namedChildren.filter((child) => child.type === "identifier");
    const list = signature.namedChildren.find((child) => child.type === "formal_parameter_list");
    if (identifiers.length !== 2 || identifiers[0].text !== className || !list) {
      continue;
    }
    const initializers: Array<{ field: string; value: string }> = [];
    const following = signature.nextNamedSibling;
    for (const entry of following?.type === "initializers" ? following.descendantsOfType("field_initializer") : []) {
      const field = directChild(entry, "identifier");
      const equals = entry.children.findIndex((child) => child.type === "=");
      if (field && equals >= 0) {
        initializers.push({ field: field.text, value: compact(source.slice(entry.children[equals].endIndex, entry.endIndex), MAX_ARGUMENT_TEXT) });
      }
    }
    found.push({ name: identifiers[1].text, parameters: parameterList(list, source), initializers });
  }
  return found.length ? found : undefined;
}

function parameterList(list: SyntaxNode, source: string): NonNullable<ClassFact["parameters"]> {
  const parameters: NonNullable<ClassFact["parameters"]> = [];
  const read = (parameter: SyntaxNode, named: boolean): void => {
    const inner = directChild(parameter, "constructor_param") ?? directChild(parameter, "super_formal_parameter") ?? parameter;
    const name = inner.namedChildren.filter((child) => child.type === "identifier").pop()?.text;
    if (!name) {
      return;
    }
    // `this.useGo = false`: the default follows the parameter, up to the next comma.
    let defaultValue: string | undefined;
    const equals = parameter.nextSibling;
    if (equals?.type === "=") {
      let last: SyntaxNode = equals;
      while (last.nextSibling && ![",", "}", "]"].includes(last.nextSibling.type)) {
        last = last.nextSibling;
      }
      defaultValue = compact(source.slice(equals.endIndex, last.endIndex), MAX_ARGUMENT_TEXT) || undefined;
    }
    parameters.push({ name, named, defaultValue });
  };
  for (const child of list.namedChildren) {
    if (child.type === "formal_parameter") {
      read(child, false);
    } else if (child.type === "optional_formal_parameters") {
      const named = child.text.startsWith("{");
      child.namedChildren.filter((candidate) => candidate.type === "formal_parameter").forEach((parameter) => read(parameter, named));
    }
  }
  return parameters;
}

function collectClasses(root: SyntaxNode, source: string): ClassFact[] {
  const classes: ClassFact[] = [];
  for (const node of root.descendantsOfType(["class_definition", "mixin_declaration", "extension_declaration"])) {
    const named = directChild(node, "identifier")?.text;
    if (node.type === "extension_declaration") {
      const on = node.namedChildren.filter((child) => child.type === "type_identifier").pop()?.text;
      classes.push({ name: named ?? `<extension on ${on ?? "?"}>`, kind: "extension", superArguments: [], on, annotations: [] });
      continue;
    }
    if (!named) {
      continue;
    }
    const superclassNode = directChild(node, "superclass");
    const superclass = superclassNode ? directChild(superclassNode, "type_identifier")?.text : undefined;
    const typeArguments = superclassNode ? directChild(superclassNode, "type_arguments") : undefined;
    const annotations = node.namedChildren.filter((child) => child.type === "annotation").map((annotation) => {
      const argumentsNode = directChild(annotation, "arguments");
      return {
        name: directChild(annotation, "identifier")?.text ?? "",
        typeArguments: typeArgumentNames(directChild(annotation, "type_arguments")),
        named: argumentsNode ? parseArguments(argumentsNode, source).named.map((item) => ({ name: item.name, text: compact(item.text, MAX_ARGUMENT_TEXT) })) : [],
      };
    }).filter((annotation) => annotation.name);
    const fact: ClassFact = {
      name: named,
      kind: node.type === "mixin_declaration" ? "mixin" : "class",
      superclass,
      superArguments: typeArguments ? typeArguments.namedChildren.filter((child) => child.type === "type_identifier").map((child) => child.text) : [],
      annotations,
      parameters: constructorParameters(node, named, source),
      namedConstructors: namedConstructors(node, named, source),
    };
    // A typed go_router route or a Beamer location holds its page inside the class, not in a router table.
    if (superclass && PAGE_CLASS_BASES.test(superclass)) {
      const body = directChild(node, "class_body");
      fact.bodyWidgets = body ? constructorNames(body.text) : [];
      if (superclass.startsWith("BeamLocation") && body) {
        const patterns = /pathPatterns[\s\S]{0,400}?\[([\s\S]*?)\]/.exec(body.text)?.[1] ?? "";
        fact.beamPaths = [...patterns.matchAll(/(['"])([^'"]*)\1/g)].map((match) => match[2]);
      }
    }
    classes.push(fact);
  }
  return classes;
}

function collectEnums(root: SyntaxNode, source: string): EnumFact[] {
  const enums: EnumFact[] = [];
  for (const node of root.descendantsOfType("enum_declaration")) {
    const name = directChild(node, "identifier")?.text;
    const body = directChild(node, "enum_body");
    if (!name || !body) {
      continue;
    }
    const members = body.namedChildren
      .filter((child) => child.type === "enum_constant")
      .map((constant) => {
        const memberName = directChild(constant, "identifier")?.text ?? "";
        const argsNode = constant.descendantsOfType("arguments")[0];
        const parsed = argsNode ? parseArguments(argsNode, source) : { positional: [], named: [] };
        const literal = stringValue(parsed.positional[0]?.text);
        return {
          name: memberName,
          path: literal && literal.startsWith("/") ? literal : undefined,
          line: constant.startPosition.row + 1,
          positional: parsed.positional.map((item) => compact(item.text, MAX_ARGUMENT_TEXT)),
          named: parsed.named.map((item) => ({ name: item.name, text: compact(item.text, MAX_ARGUMENT_TEXT) })),
        };
      })
      .filter((member) => member.name);
    // `const AppRoute(this.path, {this.title})`: which argument fills which field.
    const parameters: EnumFact["parameters"] = [];
    const constructor = body.descendantsOfType(["constant_constructor_signature", "constructor_signature"])[0];
    for (const parameter of constructor ? constructor.descendantsOfType("formal_parameter") : []) {
      const parameterName = (directChild(parameter, "constructor_param") ?? parameter).namedChildren.filter((child) => child.type === "identifier").pop()?.text;
      if (parameterName) {
        parameters.push({ name: parameterName, named: parameter.parent?.type === "optional_formal_parameters" && parameter.parent.text.startsWith("{") });
      }
    }
    enums.push({ name, members, parameters });
  }
  return enums;
}

/** Getters of enums and extensions, with the one expression they return (if it is one). */
function collectGetters(root: SyntaxNode, source: string): GetterFact[] {
  const getters: GetterFact[] = [];
  for (const signature of root.descendantsOfType("getter_signature")) {
    const name = directChild(signature, "identifier")?.text;
    let on: string | undefined;
    for (let ancestor = signature.parent; ancestor && !on; ancestor = ancestor.parent) {
      if (ancestor.type === "enum_declaration") {
        on = directChild(ancestor, "identifier")?.text;
      } else if (ancestor.type === "extension_declaration") {
        on = ancestor.namedChildren.filter((child) => child.type === "type_identifier").pop()?.text;
      } else if (ancestor.type === "class_definition" || ancestor.type === "mixin_declaration") {
        break;
      }
    }
    const holder = signature.parent?.type === "method_signature" ? signature.parent : signature;
    const body = holder.nextNamedSibling;
    if (!name || !on || !body || body.type !== "function_body") {
      continue;
    }
    const expressions = new Set<string>();
    const block = directChild(body, "block");
    if (block) {
      for (const statement of block.descendantsOfType("return_statement")) {
        expressions.add(compact(source.slice(statement.startIndex, statement.endIndex).replace(/^return\b/, "").replace(/;\s*$/, ""), MAX_ARGUMENT_TEXT));
      }
    } else {
      expressions.add(compact(body.text.replace(/^(?:async\s*)?=>/, "").replace(/;\s*$/, ""), MAX_ARGUMENT_TEXT));
    }
    getters.push({ on, name, expression: expressions.size === 1 ? [...expressions][0] : undefined });
  }
  return getters;
}

function collectConstants(root: SyntaxNode): Array<{ key: string; value: string }> {
  const constants: Array<{ key: string; value: string }> = [];
  // `static const String home = '/home'` and also `static String home = '/home'` / `String home = '/home'` (Fluro-style registries).
  for (const node of root.descendantsOfType(["static_final_declaration", "initialized_identifier"])) {
    const name = directChild(node, "identifier")?.text;
    const value = node.namedChildren.find((child) => child.type === "string_literal")?.text;
    const literal = stringValue(value);
    if (!name || literal === undefined) {
      continue;
    }
    // A mutable field only counts when it holds a path; `String title = 'Hello'` is not a route.
    if (node.type === "initialized_identifier" && !literal.startsWith("/")) {
      continue;
    }
    let ownerClass: string | undefined;
    let insideFunction = false;
    for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
      if (ancestor.type === "function_body") {
        insideFunction = true;
        break;
      }
      if (ancestor.type === "class_definition" && !ownerClass) {
        ownerClass = directChild(ancestor, "identifier")?.text;
      }
    }
    if (!insideFunction) {
      constants.push({ key: ownerClass ? `${ownerClass}.${name}` : name, value: literal });
    }
  }
  return constants;
}

/** Fluro: `var rootHandler = Handler(handlerFunc: (context, params) => HomePage());` */
function collectHandlers(root: SyntaxNode): FileFacts["handlers"] {
  const handlers: FileFacts["handlers"] = [];
  for (const node of root.descendantsOfType(["initialized_identifier", "static_final_declaration"])) {
    const identifiers = node.namedChildren.filter((child) => child.type === "identifier");
    if (identifiers.length >= 2 && identifiers[1].text === "Handler") {
      handlers.push({ name: identifiers[0].text, widgets: constructorNames(node.text) });
    }
  }
  return handlers;
}

const ROUTE_SWITCH_SUBJECT = /(?:settings|routeSettings|routeName)\b|\.(?:name|path|location|uri)\b/;
const ROUTE_COMPARISON = /(?:\b(?:settings|routeSettings)\.name|\broute(?:Name)?|\.(?:path|location|uri))\s*==\s*([^&|)]+?)\s*(?:&&|\|\||$)/;

/**
 * `onGenerateRoute` tables written as code: `switch (settings.name) { case '/x': return MaterialPageRoute(builder: ... X()) }`,
 * Dart 3 switch expressions, and `if (settings.name == '/x') return ... X();` chains.
 */
function collectRouteTables(root: SyntaxNode, source: string, relativePath: string): NamedRouteFact[] {
  const found: NamedRouteFact[] = [];
  for (const node of root.descendantsOfType(["switch_statement_case", "switch_expression_case"])) {
    const container = node.parent?.type === "switch_block" ? node.parent.parent : node.parent;
    const subject = container
      ? (container.namedChildren.find((child) => child.type === "parenthesized_expression") ?? container.namedChildren[0])?.text ?? ""
      : "";
    if (!ROUTE_SWITCH_SUBJECT.test(subject)) {
      continue;
    }
    const pattern = node.namedChildren.find((child) => child.type !== "case_builtin");
    const widgets = constructorNames(node.text.slice(0, 2000));
    if (!pattern || /_statement$|^block$/.test(pattern.type) || !widgets.length) {
      continue;
    }
    found.push({ pathExpr: pattern.text.trim(), widgets, callee: "switch", source: refOf(node, relativePath) });
  }
  for (const node of root.descendantsOfType("if_statement")) {
    const consequence = node.childForFieldName("consequence");
    if (!consequence) {
      continue;
    }
    const comparison = ROUTE_COMPARISON.exec(source.slice(node.startIndex, consequence.startIndex).replace(/^\s*if\s*\(/, "").replace(/\)\s*$/, ""));
    const widgets = constructorNames(consequence.text.slice(0, 2000));
    if (comparison && widgets.length) {
      found.push({ pathExpr: comparison[1].trim(), widgets, callee: "if", source: refOf(node, relativePath) });
    }
  }
  return found;
}

function resolvePartOf(root: SyntaxNode, filePath: string): string | undefined {
  const directive = root.descendantsOfType("part_of_directive")[0];
  const uri = directive ? stringValue(directive.descendantsOfType("string_literal")[0]?.text) : undefined;
  if (!uri) {
    return undefined;
  }
  return normalizePath(path.posix.normalize(path.posix.join(path.posix.dirname(filePath), uri)));
}

/**
 * Project-relative paths of the files named by `import` / `export` directives. `package:<own name>/x.dart` is
 * `lib/x.dart`; other packages and `dart:` libraries are outside the project and left out.
 */
interface Directives {
  imports: string[];
  exports: string[];
  prefixedImports?: Record<string, string[]>;
  /** Every import prefix of the file, also of packages outside the project. */
  prefixes: ReadonlySet<string>;
}

function collectDirectives(root: SyntaxNode, filePath: string, packageName: string | undefined): Directives {
  const imports: string[] = [];
  const exports: string[] = [];
  const prefixes = new Set<string>();
  const prefixedImports: Record<string, string[]> = {};
  for (const node of root.descendantsOfType(["library_import", "library_export"])) {
    const uri = stringValue(node.descendantsOfType("uri")[0]?.text);
    if (!uri) {
      continue;
    }
    const specification = node.type === "library_import" ? directChild(node, "import_specification") : undefined;
    const as = specification ? specification.children.findIndex((child) => child.type === "as") : -1;
    const prefix = as >= 0 ? specification!.children.slice(as + 1).find((child) => child.type === "identifier")?.text : undefined;
    if (prefix) {
      prefixes.add(prefix);
    }
    let target: string | undefined;
    if (uri.startsWith("package:")) {
      const own = packageName ? `package:${packageName}/` : undefined;
      target = own && uri.startsWith(own) ? `lib/${uri.slice(own.length)}` : undefined;
    } else if (!/^[a-z]+:/.test(uri)) {
      target = path.posix.join(path.posix.dirname(filePath), uri);
    }
    if (target) {
      const file = normalizePath(path.posix.normalize(target));
      if (prefix) {
        // `import 'b.dart' as b;` makes its names visible only as `b.Name`.
        (prefixedImports[prefix] ??= []).push(file);
      } else {
        (node.type === "library_import" ? imports : exports).push(file);
      }
    }
  }
  return { imports, exports, prefixes, ...(Object.keys(prefixedImports).length ? { prefixedImports } : {}) };
}

const MAX_FUNCTION_RETURNS = 24;

/**
 * The value a `final` or `const` local named `name` is initialised with, where it is visible at `from`: the nodes
 * after its `=`. A `var` can be assigned again later, so its initializer says nothing for sure.
 */
function localInitializer(from: SyntaxNode, name: string): SyntaxNode[] | undefined {
  let child: SyntaxNode = from;
  for (let node: SyntaxNode | null = from.parent; node; child = node, node = node.parent) {
    if (node.type === "class_definition" || node.type === "mixin_declaration" || node.type === "extension_declaration") {
      return undefined;
    }
    if (node.type !== "block") {
      continue;
    }
    for (const statement of node.namedChildren) {
      if (statement.startIndex >= child.startIndex) {
        break;
      }
      const definition = statement.type === "local_variable_declaration" ? directChild(statement, "initialized_variable_definition") : undefined;
      if (!definition || directChild(definition, "identifier")?.text !== name) {
        continue;
      }
      const fixed = definition.children.some((candidate) => candidate.type === "final_builtin" || candidate.type === "const_builtin");
      const equals = definition.children.findIndex((candidate) => candidate.type === "=");
      return fixed && equals >= 0 ? definition.children.slice(equals + 1).filter((candidate) => candidate.isNamed) : undefined;
    }
  }
  return undefined;
}

/** `return target;` where `final target = x ? '/a' : '/b';`: what is returned, read through the local. */
function returnedValue(statement: SyntaxNode, source: string): { node?: SyntaxNode; text: string } {
  const text = source.slice(statement.startIndex, statement.endIndex).replace(/^return\b/, "").replace(/;\s*$/, "").trim();
  const value = statement.namedChildren[0];
  const initializer = value?.type === "identifier" && statement.namedChildren.length === 1 ? localInitializer(statement, value.text) : undefined;
  if (initializer?.length) {
    return {
      node: initializer.length === 1 ? initializer[0] : undefined,
      text: source.slice(initializer[0].startIndex, initializer[initializer.length - 1].endIndex).trim(),
    };
  }
  return { node: value, text };
}

/**
 * What a local variable an overlay shows holds: the widget each value constructs, under the condition of the
 * ternary that picks it (`final Widget sheet = wide ? FilterSheet() : SortSheet()`).
 */
function localContent(from: SyntaxNode, names: string[], source: string): CallFact["localContent"] {
  const found: NonNullable<CallFact["localContent"]> = [];
  const read = (nodes: SyntaxNode[], guards: string[], depth: number): void => {
    let node = nodes.length === 1 ? nodes[0] : undefined;
    while (node?.type === "parenthesized_expression" && node.namedChildren.length === 1) {
      node = node.namedChildren[0];
    }
    const question = node?.type === "conditional_expression" ? node.children.findIndex((child) => child.type === "?") : -1;
    const colon = node && question >= 0 ? node.children.findIndex((child, index) => index > question && child.type === ":") : -1;
    if (node && question >= 0 && colon > question && depth < 4) {
      const condition = compact(source.slice(node.startIndex, node.children[question].startIndex), MAX_GUARD_LENGTH);
      read(node.children.slice(question + 1, colon).filter((child) => child.isNamed), [...guards, condition], depth + 1);
      read(node.children.slice(colon + 1).filter((child) => child.isNamed), [...guards, negate(condition)], depth + 1);
      return;
    }
    const text = nodes.length ? source.slice(nodes[0].startIndex, nodes[nodes.length - 1].endIndex) : "";
    const widget = constructorNames(text)[0];
    if (widget) {
      found.push({ widget, guards });
    }
  };
  for (const name of names) {
    const initializer = name.includes(".") ? undefined : localInitializer(from, name);
    if (initializer?.length) {
      read(initializer, [], 0);
    }
  }
  return found.length ? found : undefined;
}

/** Functions and methods (not getters) whose returned values look like routes, with the conditions of each return. */
function collectRouteFunctions(root: SyntaxNode, source: string): RouteFunctionFact[] {
  const found: RouteFunctionFact[] = [];
  for (const body of root.descendantsOfType("function_body")) {
    const signature = body.previousSibling;
    const info = signature && /^(?:method|function)_signature$/.test(signature.type) && !signature.descendantsOfType("getter_signature").length
      ? signatureInfo(signature)
      : undefined;
    if (!info || FRAMEWORK_RETURNING.has(info.name)) {
      continue;
    }
    const returns: RouteFunctionFact["returns"] = [];
    // `switch (x) { A => r1, _ => r2 }` returns one value per case.
    const add = (expression: SyntaxNode | undefined, text: string, guards: string[]): void => {
      const cases = expression?.type === "switch_expression" ? expression.namedChildren.filter((child) => child.type === "switch_expression_case") : [];
      if (!cases.length) {
        returns.push({ text: compact(text, MAX_ARGUMENT_TEXT), guards });
        return;
      }
      for (const item of cases) {
        const arrow = item.children.find((child) => child.type === "=>");
        const guard = switchExpressionGuard(item);
        if (arrow) {
          returns.push({ text: compact(source.slice(arrow.endIndex, item.endIndex), MAX_ARGUMENT_TEXT), guards: guard ? [...guards, guard] : guards });
        }
      }
    };
    const block = directChild(body, "block");
    if (block) {
      for (const statement of block.descendantsOfType("return_statement")) {
        let scope: SyntaxNode | null = statement.parent;
        while (scope && scope.type !== "function_expression" && scope.type !== "function_body") {
          scope = scope.parent;
        }
        const returned = returnedValue(statement, source);
        if (scope?.id === body.id && returned.text) {
          add(returned.node, returned.text, contextOf(statement, source, new Map()).guards);
        }
      }
    } else {
      add(body.namedChildren.length === 1 ? body.namedChildren[0] : undefined, body.text.replace(/^(?:async\s*)?=>/, "").replace(/;\s*$/, "").trim(), []);
    }
    if (returns.length && returns.length <= MAX_FUNCTION_RETURNS && returns.some((item) => /^(?:const\s+)?['"]\/|(?<![\w$.])_*[A-Z][\w$]*\.[a-z_]\w*/.test(item.text))) {
      let owner: string | undefined;
      for (let node: SyntaxNode | null = body.parent; node && !owner; node = node.parent) {
        if (node.type === "class_definition" || node.type === "mixin_declaration" || node.type === "extension_declaration") {
          owner = directChild(node, "identifier")?.text;
          break;
        }
      }
      found.push({ name: info.name, owner, returns });
    }
  }
  return found;
}
/** Methods that return widgets or states, never a route. */
const FRAMEWORK_RETURNING: ReadonlySet<string> = new Set(["build", "createState", "main"]);

/**
 * What a `redirect:` closure returns, each with the conditions under which that `return` is reached. Undefined when
 * the redirect is not a closure written in place (a function reference), so that the caller knows it was not read.
 */
function redirectReturns(node: SyntaxNode, source: string): RedirectFact["returns"] {
  const closure = node.type === "function_expression" ? node : undefined;
  const body = closure ? directChild(closure, "function_expression_body") : undefined;
  if (!closure || !body) {
    return undefined;
  }
  const block = directChild(body, "block");
  if (!block) {
    return [{ text: compact(body.text.replace(/^(?:async\s*)?=>/, ""), MAX_ARGUMENT_TEXT), guards: [] }];
  }
  const returns: NonNullable<RedirectFact["returns"]> = [];
  for (const statement of block.descendantsOfType("return_statement")) {
    let owner: SyntaxNode | null = statement.parent;
    while (owner && owner.type !== "function_expression" && owner.type !== "function_body") {
      owner = owner.parent;
    }
    if (owner?.id !== closure.id) {
      continue;
    }
    const { text } = returnedValue(statement, source);
    if (text) {
      returns.push({ text: compact(text, MAX_ARGUMENT_TEXT), guards: contextOf(statement, source, new Map()).guards });
    }
  }
  return returns;
}

/** A value that could be a route: a string literal, or a (possibly dotted) identifier such as `AppRoute.login` or `Routes.home`. */
function routeShaped(text: string): boolean {
  return /^(?:const\s+)?['"]/.test(text.trim()) || /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(text.trim());
}

function declarationOf(
  callee: Callee,
  parsed: ParsedArguments,
  context: Context,
  args: SyntaxNode,
  source: string,
  relativePath: string,
): { fact: RouteDeclFact; redirect?: { text: string; node: SyntaxNode } } | undefined {
  const isCapital = /^[A-Z]/.test(callee.name);
  const isMethod = METHOD_DECLARATIONS.has(callee.name);
  if (!isCapital && !isMethod) {
    return undefined;
  }
  const known = KNOWN_DECLARATIONS.has(callee.name);
  const pathNamed = parsed.named.find((item) => DECLARATION_PATH_ARGS.includes(item.name));
  const nameNamed = parsed.named.find((item) => item.name === "name");
  const firstPositional = parsed.positional[0]?.text;
  let pathExpr = pathNamed?.text ?? (firstPositional && routeShaped(firstPositional) ? firstPositional : undefined);
  let nameExpr = nameNamed?.text;
  // GetX names its routes by path: `GetPage(name: '/home', page: () => HomePage())`.
  if (!pathExpr && nameNamed && /^(?:const\s+)?['"]\/|^[A-Za-z_$][\w$]*\.[A-Za-z_$]/.test(nameNamed.text)) {
    pathExpr = nameNamed.text;
    nameExpr = undefined;
  }
  const pageArguments = parsed.named.filter((item) =>
    !DECLARATION_NON_PAGE_ARGS.has(item.name) && !DECLARATION_PATH_ARGS.includes(item.name) && item.name !== "name");
  const widgets = pageArguments.flatMap((item) => constructorNames(item.text));
  const handlerText = parsed.named.find((item) => item.name === "handler")?.text;
  const handler = handlerText && /^[A-Za-z_$][\w$]*$/.test(handlerText) ? handlerText : undefined;
  const pageKey = /^([A-Za-z_$][\w$]*)\.page$/.exec(parsed.named.find((item) => item.name === "page")?.text ?? "")?.[1];
  const moduleText = parsed.named.find((item) => item.name === "module")?.text;
  const module = moduleText ? /\b([A-Z][\w$]*)/.exec(moduleText)?.[1] : undefined;
  const typedClass = callee.name.startsWith("Typed") ? callee.typeArguments[0] : undefined;

  const eligible = known
    ? !!(pathExpr || nameExpr || pageKey || typedClass || module)
    : isMethod
      ? !!pathExpr
      : !!pathExpr && (widgets.length > 0 || !!handler || !!pageKey || !!module);
  if (!eligible) {
    return undefined;
  }
  const redirect = parsed.named.find((item) => item.name === "redirect");
  return {
    fact: {
      callee: callee.name,
      shell: context.goRouteNodeId === undefined ? shellOf(args, source) : undefined,
      pathExpr,
      nameExpr,
      widgets,
      handler,
      pageKey,
      typedClass,
      module,
      initial: parsed.named.find((item) => item.name === "initial")?.text === "true" || undefined,
      owner: context.owner,
      parent: context.goRouteNodeId,
      source: refOf(args, relativePath),
    },
    redirect: redirect ? { text: redirect.text.slice(0, 3000), node: redirect.node } : undefined,
  };
}

/**
 * The text of a call's arguments with callback arguments blanked out: `on…:` arguments at any depth, and a
 * positional closure that runs statements or calls a function (not `() => HomePage()`, which hands a page over).
 */
function argumentsWithoutCallbacks(args: SyntaxNode, source: string): string {
  const ranges: Array<[number, number]> = [];
  for (const named of args.descendantsOfType("named_argument")) {
    const label = labelName(named);
    if (label && CALLBACK_USER.test(label)) {
      ranges.push([named.startIndex, named.endIndex]);
    }
  }
  for (const argument of args.namedChildren) {
    const closure = argument.type === "argument" ? directChild(argument, "function_expression") : undefined;
    const body = closure ? directChild(closure, "function_expression_body") : undefined;
    if (body && (directChild(body, "block") || !/^(?:async\s*)?=>\s*(?:const\s+)?_*[A-Z]/.test(body.text))) {
      ranges.push([argument.startIndex, argument.endIndex]);
    }
  }
  let text = source.slice(args.startIndex, args.endIndex);
  for (const [start, end] of ranges) {
    const from = start - args.startIndex;
    const to = end - args.startIndex;
    text = text.slice(0, from) + " ".repeat(to - from) + text.slice(to);
  }
  return text;
}

/** Variables an overlay shows instead of a widget written in place: `child: page`, `builder: (_) => content`, `return body;`. */
function contentVariables(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(/(?:\b(?:child|content|body)\s*:\s*|=>\s*|\breturn\s+)((?:widget\s*\.\s*)?[a-z_$][\w$]*)\s*(?=[,;)\]}])/g)) {
    names.add(match[1].replace(/\s+/g, ""));
  }
  return [...names].filter((name) => !NOT_A_VARIABLE.has(name) && !CONTEXT_PARAMETER_NAMES.has(name));
}

function callFact(callee: Callee, parsed: ParsedArguments, context: Context, args: SyntaxNode, source: string, relativePath: string): CallFact {
  const builtText = argumentsWithoutCallbacks(args, source);
  const contentNames = OVERLAY_VERBS.has(callee.name) ? contentVariables(builtText) : [];
  const shownLocals = contentNames.length ? localContent(args, contentNames, source) : undefined;
  const dataArgs = [
    ...parsed.positional.map((item) => dataArgument(compact(item.text, MAX_ARGUMENT_TEXT), undefined, item.node, source, relativePath)),
    ...parsed.named.map((item) => dataArgument(compact(item.text, MAX_ARGUMENT_TEXT), item.name, item.node, source, relativePath)),
  ].filter((item): item is DataArgumentFact => !!item);
  return {
    name: callee.name,
    callee: callee.callee,
    receiverType: callee.receiverType,
    receiverConstructor: callee.receiverConstructor,
    receiver: callee.receiver,
    receiverLocalType: callee.receiverNode ? localTypeOf(callee.receiverNode, callee.receiverNode.text) : undefined,
    positional: parsed.positional.map((item) => compact(item.text, MAX_ARGUMENT_TEXT)),
    named: parsed.named.map((item) => ({ name: item.name, text: compact(item.text, MAX_ARGUMENT_TEXT) })),
    widgetArgs: constructorNames(builtText),
    within: context.within.length ? context.within.map((position) => ({ path: relativePath, ...position })) : undefined,
    owner: context.owner,
    fn: context.fn,
    trigger: context.trigger,
    guards: context.guards,
    source: refOf(args, relativePath),
    declaration: context.goRouteNodeId,
    dataArgs: dataArgs.length ? dataArgs : undefined,
    contentNames: contentNames.length ? contentNames : undefined,
    ...(shownLocals ? { localContent: shownLocals } : {}),
  };
}

/**
 * Every call to one of `names`, whatever its arguments. Used for destination helpers (`context.toDashboard()`),
 * which are only known after the route table is built and which have no route-shaped argument to recognise them by.
 */
export function extractNamedCalls(root: string, absolutePath: string, language: Language, names: ReadonlySet<string>): CallFact[] {
  const relativePath = normalizePath(path.relative(root, absolutePath));
  const source = fs.readFileSync(absolutePath, "utf8");
  if (![...names].some((name) => source.includes(name))) {
    return [];
  }
  const parser = new Parser();
  parser.setLanguage(language);
  const tree = parser.parse(source);
  if (!tree) {
    return [];
  }
  try {
    constructedLists.clear();
    filePrefixes = collectDirectives(tree.rootNode, relativePath, undefined).prefixes;
    const calls: CallFact[] = [];
    let wirings: ReturnType<typeof collectWirings> | undefined;
    for (const args of tree.rootNode.descendantsOfType("arguments")) {
      const callee = calleeOf(args, source);
      if (callee && names.has(callee.name)) {
        const context = contextOf(args, source, new Map());
        const fact = callFact(callee, parseArguments(args, source), context, args, source, relativePath);
        const wiring = context.triggerFromName && context.fn ? (wirings ??= collectWirings(tree.rootNode)).get(context.fn.name) : undefined;
        if (wiring && fact.trigger.kind !== "lifecycle") {
          fact.trigger = wiring;
        }
        calls.push(fact);
      }
    }
    return calls;
  } finally {
    tree.delete();
    parser.delete();
  }
}

export function extractFileFacts(
  root: string,
  absolutePath: string,
  language: Language,
  /** The project's own package name (pubspec `name:`), to follow `package:` imports of its own files. */
  packageName?: string,
): FileFacts {
  const relativePath = normalizePath(path.relative(root, absolutePath));
  const source = fs.readFileSync(absolutePath, "utf8");
  const parser = new Parser();
  parser.setLanguage(language);
  const tree = parser.parse(source);
  if (!tree) {
    throw new Error("The Dart parser returned no tree.");
  }
  try {
    constructedLists.clear();
    const top = tree.rootNode;
    const { prefixes, ...directives } = collectDirectives(top, relativePath, packageName);
    filePrefixes = prefixes;
    let wirings: ReturnType<typeof collectWirings> | undefined;
    const facts: FileFacts = {
      path: relativePath,
      partOf: resolvePartOf(top, relativePath),
      ...directives,
      classes: collectClasses(top, source),
      enums: collectEnums(top, source),
      getters: collectGetters(top, source),
      routeFunctions: collectRouteFunctions(top, source),
      constants: collectConstants(top),
      calls: [],
      shells: [],
      declarations: [],
      namedRoutes: collectRouteTables(top, source, relativePath),
      handlers: collectHandlers(top),
      entries: [],
      redirects: [],
      uses: [],
      fields: collectFields(top, source, relativePath),
      functions: collectFunctions(top),
      parseError: top.hasError,
    };

    const declarationNodes = new Map<number, number>();
    const seenUses = new Set<string>();
    const freeUses = new Set<string>();

    // Document order puts a parent declaration before the routes nested in it.
    for (const args of top.descendantsOfType("arguments")) {
      const callee = calleeOf(args, source);
      if (!callee) {
        continue;
      }
      const parsed = parseArguments(args, source);
      const context = contextOf(args, source, declarationNodes);
      const bare = /^_*[A-Z]/.test(callee.name) ? callee.name : callee.receiverType;
      // `b.ResultPage()`: the class of the import prefixed `b`.
      const constructorType = bare && bare === callee.name && filePrefixes.has(callee.receiver) ? `${callee.receiver}.${bare}` : bare;
      if (context.owner && constructorType && args.parent?.type !== "annotation") {
        const key = `${context.owner}>${constructorType}`;
        if (!seenUses.has(key)) {
          seenUses.add(key);
          facts.uses.push({ owner: context.owner, type: constructorType });
        }
      } else if (constructorType && args.parent?.type !== "annotation") {
        freeUses.add(constructorType);
      }

      // Where the app starts, and routes written as a `routes: {...}` map (MaterialApp, Beamer, Routemaster...).
      for (const item of parsed.named) {
        if (ENTRY_ARGS.has(item.name) && routeShaped(item.text)) {
          facts.entries.push({ kind: "location", text: item.text, owner: context.owner });
        } else if (item.name === "home" && ROUTER_APPS.has(callee.name)) {
          facts.entries.push({ kind: "home", text: item.text, owner: context.owner });
        } else if (item.name === "routes") {
          const map = item.argument.namedChildren.find((child) => child.type === "set_or_map_literal");
          for (const pair of map ? map.namedChildren.filter((child) => child.type === "pair") : []) {
            const split = splitMapEntry(pair.text);
            if (split && routeShaped(split.key)) {
              facts.namedRoutes.push({ pathExpr: split.key, widgets: constructorNames(split.value), callee: callee.name, owner: context.owner, source: refOf(pair, relativePath) });
            }
          }
        }
      }
      if (callee.name === "setInitialRoute" && parsed.positional[0] && routeShaped(parsed.positional[0].text)) {
        facts.entries.push({ kind: "location", text: parsed.positional[0].text, owner: context.owner });
      }
      if (callee.name === "StatefulShellRoute" || callee.callee.startsWith("StatefulShellRoute.")) {
        const branches = args.descendantsOfType("arguments")
          .filter((node) => calleeOf(node, source)?.name === "StatefulShellBranch" && shellOf(node, source, true)?.shell === args.id)
          .map((node) => node.id);
        const builders = parsed.named.filter((item) => SHELL_BUILDERS.has(item.name)).map((item) => item.text);
        facts.shells.push({ node: args.id, branches, widgets: builders.flatMap((text) => constructorNames(text)), source: refOf(args, relativePath) });
      }
      if (callee.name === "GoRouter") {
        const redirect = parsed.named.find((item) => item.name === "redirect");
        if (redirect) {
          facts.redirects.push({ text: redirect.text.slice(0, 3000), returns: redirectReturns(redirect.node, source), source: refOf(redirect.node, relativePath) });
        }
        continue;
      }

      const declaration = declarationOf(callee, parsed, context, args, source, relativePath);
      if (declaration) {
        const index = facts.declarations.length;
        facts.declarations.push(declaration.fact);
        declarationNodes.set(args.id, index);
        if (declaration.redirect) {
          facts.redirects.push({
            text: declaration.redirect.text,
            returns: redirectReturns(declaration.redirect.node, source),
            declaration: index,
            source: refOf(declaration.redirect.node, relativePath),
          });
        }
        continue;
      }

      const lowerCall = /^_*[a-z]/.test(callee.name);
      if (!lowerCall) {
        continue;
      }
      const allArguments = [...parsed.positional.map((item) => item.text), ...parsed.named.map((item) => item.text)];
      if (!allArguments.length) {
        continue;
      }
      const alwaysRecorded = callee.name in NAVIGATION_VERBS || OVERLAY_VERBS.has(callee.name) || callee.name === BRANCH_CALL || POP_VERB.test(callee.name);
      const argumentShaped = allArguments.some((text) => /^(?:const\s+)?['"]|^[A-Za-z_$][\w$]*\.[A-Za-z_$]/.test(text.trim()));
      const forwardsParameter = !!context.fn?.params.length
        && allArguments.some((text) => context.fn!.params.some((parameter) => new RegExp(`(^|[^\\w$.])${parameter.replace(/\$/g, "\\$")}($|[^\\w$])`).test(text)));
      if (!alwaysRecorded && !argumentShaped && !forwardsParameter) {
        continue;
      }
      const fact = callFact(callee, parsed, context, args, source, relativePath);
      // A method's navigation is triggered by whatever the method is wired to; its name is only a fallback.
      const wiring = context.triggerFromName && context.fn ? (wirings ??= collectWirings(top)).get(context.fn.name) : undefined;
      if (wiring && fact.trigger.kind !== "lifecycle") {
        fact.trigger = wiring;
      }
      facts.calls.push(fact);
    }
    if (freeUses.size) {
      facts.freeUses = [...freeUses];
    }
    return facts;
  } finally {
    tree.delete();
    parser.delete();
  }
}
