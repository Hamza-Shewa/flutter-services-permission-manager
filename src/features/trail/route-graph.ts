import * as path from "path";
import { Language } from "web-tree-sitter";
import { collectDartFiles, loadDartLanguage, normalizePath, stringValue } from "../semantics/dart-source.js";
import {
  extractFileFacts,
  extractNamedCalls,
  KNOWN_DECLARATIONS,
  NAVIGATION_VERBS,
  OVERLAY_VERBS,
  BRANCH_CALL,
  POP_VERB,
  widgetNames,
  negate,
  ROUTER_LIKE,
  acceptsCallee,
  type CallFact,
  type ClassFact,
  type ConstructedFact,
  type DataArgumentFact,
  type FieldFact,
  type FileFacts,
  type RouteDeclFact,
} from "./dart-facts.js";
import { detectRouters, frameworkOf, readPackageName } from "./routers.js";
import type {
  Attribution,
  EdgeCertainty,
  NavigationKind,
  NavigationStyleUsage,
  DetectedRouter,
  TrailEdge,
  TrailFramework,
  TrailGraph,
  TrailRoute,
  TrailScannerOptions,
  TrailSourceRef,
  UnresolvedNavigation,
} from "./types.js";

/** Widget base classes that make a project class a widget. */
const FRAMEWORK_WIDGET_BASE = /^(?:Stateless|Stateful|Consumer|ConsumerStateful|Hook|HookConsumer|Inherited|ProxyWidget)Widget$|^Widget$|^(?:Consumer|Hook)\w*Widget$/;
/** Wrappers a router builder puts around the actual page. */
const WRAPPER_WIDGET = /(?:Guard|Transition|Provider|Scope|Builder|Wrapper|Listener|Shell)$|^(?:CustomTransitionPage|MaterialPage|CupertinoPage|NoTransitionPage|Scaffold|Material|MultiBlocProvider|MultiProvider)$/;
/** The same, for the builder of a `StatefulShellRoute`: what it builds is the shell page, also when that is called `…Shell`. */
const SHELL_WRAPPER_WIDGET = /(?:Guard|Transition|Provider|Scope|Builder|Wrapper|Listener)$|^(?:CustomTransitionPage|MaterialPage|CupertinoPage|NoTransitionPage|Scaffold|Material|MultiBlocProvider|MultiProvider)$/;
/** Verbs generic enough (`push`, `go`, `to`) that a call counts as navigation only on a receiver that looks like a router. */
const GENERIC_VERBS: ReadonlySet<string> = new Set(["push", "go", "replace", "replaceAll", "to", "off", "offAll", "navigate", "navigateTo", "toName", "toNamed"]);
const PATH_ACCESSORS: ReadonlySet<string> = new Set(["toPath", "path", "route", "location", "toName", "name", "toSubPath", "routeName", "value"]);
/** Named arguments that carry data to the destination rather than the destination itself. */
const DATA_ARGUMENTS: ReadonlySet<string> = new Set(["extra", "arguments", "queryParameters", "pathParameters", "params", "data", "payload", "state"]);
/** Which routing package a declaring call belongs to. Anything else that declares a route is treated as the built-in Navigator. */
const DECLARATION_FRAMEWORK: Readonly<Record<string, TrailFramework>> = {
  GoRoute: "go_router", TypedGoRoute: "go_router", TypedRelativeGoRoute: "go_router",
  GetPage: "get",
  ChildRoute: "flutter_modular", ModuleRoute: "flutter_modular", child: "flutter_modular", module: "flutter_modular",
  VWidget: "vrouter", VNester: "vrouter",
  QRoute: "qlevar_router",
  AutoRoute: "auto_route", AdaptiveRoute: "auto_route", CustomRoute: "auto_route", MaterialRoute: "auto_route", CupertinoRoute: "auto_route",
  SailorRoute: "sailor",
  define: "fluro",
};
/** Which routing package a `routes: {...}` map belongs to. */
const ROUTE_MAP_FRAMEWORK: Readonly<Record<string, TrailFramework>> = {
  RoutesLocationBuilder: "beamer", SimpleLocationBuilder: "beamer", BeamerDelegate: "beamer", RouteMap: "routemaster",
};

/** Methods the framework calls. Navigation written in one belongs to its widget; it is never a reusable helper. */
const FRAMEWORK_METHODS: ReadonlySet<string> = new Set([
  "build", "initState", "didChangeDependencies", "didUpdateWidget", "dispose", "deactivate", "activate", "reassemble",
  "createState", "didChangeAppLifecycleState", "didPopNext", "didPush", "didPop", "didPushNext", "main", "listener", "builder",
  "onGenerateRoute", "redirect", "buildPage", "buildPages",
]);

function joinPath(base: string, child: string): string {
  const left = base.replace(/\/+$/, "");
  const right = child.replace(/^\/+/, "");
  return right ? `${left}/${right}` : left || "/";
}
const MAX_CANDIDATE_SOURCES = 4;
const MAX_COMPOSITION_DEPTH = 8;
const MAX_EDGE_GUARDS = 6;
const MAX_UNRESOLVED_REPORTED = 200;
const ATTRIBUTION_RANK: Readonly<Record<Attribution, number>> = {
  class: 0, file: 1, composition: 2, folder: 3, shared: 4, unresolved: 5,
};

const STYLE_ORDER: ReadonlyArray<NavigationStyleUsage["style"]> = ["declared", "router", "helper", "imperative", "overlay", "tab", "redirect"];
const CERTAINTY_RANK: Readonly<Record<EdgeCertainty, number>> = { extracted: 0, inferred: 1, ambiguous: 2 };
/** What the source-screen attribution alone says about an edge. */
const ATTRIBUTION_CERTAINTY: Readonly<Record<Attribution, { certainty: EdgeCertainty; reason?: string }>> = {
  class: { certainty: "extracted" },
  file: { certainty: "extracted" },
  composition: { certainty: "inferred", reason: "the source screen is the one that builds the widget the call is written in" },
  folder: { certainty: "inferred", reason: "only the folder suggests the source screen" },
  shared: { certainty: "ambiguous", reason: "the call is written in a widget many screens build" },
  unresolved: { certainty: "ambiguous", reason: "the source screen is unknown" },
};
/** A parameter through which a caller says what happens after a dialog or sheet (`onConfirm`, `VoidCallback done`). */
const CALLBACK_PARAMETER = /^_?on[A-Z]|[cC]allback$|^(?:action|then|handler)$/;
const CALLBACK_TYPE = /Callback|Function|ValueChanged|ValueSetter/;
/** An argument that is a closure: `() => x`, `(value) { ... }`, `() async { ... }`. */
const CLOSURE_ARGUMENT = /^\([^()]*\)\s*(?:async\s*)?(?:=>|\{)/;
/** Receivers that are a `BuildContext` by convention. */
const CONTEXT_RECEIVER = /(?:^|\.)(?:context|ctx|cxt|buildContext|_context|currentContext)$/;

/** How an edge's destination was worked out, when it was not read directly at the call. */
interface EdgeDetail {
  certainty: EdgeCertainty;
  reason: string;
}

/** The source screens of a call, and how they were worked out. */
interface Attributed {
  sources: string[];
  attribution: Attribution;
  candidates: string[];
  /** Overrides what the attribution alone says (`ATTRIBUTION_CERTAINTY`), with `reason`. */
  certainty?: EdgeCertainty;
  reason?: string;
}

export interface RouteRef {
  id: string;
  /** The conditions of the ternary branches that lead to it, outermost first. */
  guards?: string[];
}

/** Strips parentheses that enclose the whole expression: `(vip ? '/d' : '/e')`. */
function unwrapParentheses(text: string): string {
  let current = text.trim();
  while (current.startsWith("(") && current.endsWith(")")) {
    let depth = 0;
    let closesAtEnd = true;
    for (let index = 0; index < current.length; index++) {
      depth += current[index] === "(" ? 1 : current[index] === ")" ? -1 : 0;
      if (depth === 0 && index < current.length - 1) {
        closesAtEnd = false;
        break;
      }
    }
    if (!closesAtEnd) {
      break;
    }
    current = current.slice(1, -1).trim();
  }
  return current;
}

interface EnumMember {
  key: string;
  enumName: string;
  name: string;
  /** The first constructor argument when it is a literal path (`home('/home')`). */
  path?: string;
  /** Constructor arguments by field name, as written. */
  fields: Map<string, string>;
  source: TrailSourceRef;
}

/** What a route expression stands for: an enum value, a string (a path or a name, possibly relative), or both. */
interface Described {
  enumKey?: string;
  value?: string;
}

/** Getter names that conventionally hold a route's path. */
const PATH_GETTERS = ["toPath", "path", "route", "location", "routePath", "fullPath"];
const MAX_GETTER_DEPTH = 4;

interface RouteBuild {
  route: TrailRoute;
  /** Every widget class that builds this route (a page class can serve several routes). */
  widgets: Set<string>;
}

function dirname(file: string): string {
  return path.posix.dirname(file);
}

function labelFor(id: string, routePath?: string, widget?: string): string {
  if (id.startsWith("overlay:") || id.startsWith("widget:") || id.startsWith("shell:")) {
    // `overlay:_Sheet@lib/pages/home.dart`: a private class is named together with its library.
    return id.slice(id.indexOf(":") + 1).split("@")[0];
  }
  if (/^[A-Za-z_$][\w$]*\.[A-Za-z_$][\w$]*$/.test(id)) {
    return id.slice(id.indexOf(".") + 1);
  }
  if (id.startsWith("name:")) {
    return id.slice(5);
  }
  if (routePath) {
    const last = routePath.split("/").filter(Boolean).pop();
    return last ?? "/";
  }
  return widget ?? id;
}

function splitTernary(text: string): { condition: string; whenTrue: string; whenFalse: string } | undefined {
  let depth = 0;
  let quote = "";
  let question = -1;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quote) {
      if (char === "\\") {
        index++;
      } else if (char === quote) {
        quote = "";
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
    } else if ("([{".includes(char)) {
      depth++;
    } else if (")]}".includes(char)) {
      depth--;
    } else if (depth === 0 && char === "?" && text[index + 1] !== "." && text[index + 1] !== "?" && text[index - 1] !== "?") {
      question = index;
    } else if (depth === 0 && char === ":" && question >= 0) {
      return {
        condition: text.slice(0, question).trim(),
        whenTrue: text.slice(question + 1, index).trim(),
        whenFalse: text.slice(index + 1).trim(),
      };
    }
  }
  return undefined;
}

class RouteResolver {
  readonly enumMembers = new Map<string, EnumMember>();
  /** Enums that actually name routes. `AlertType.warning` passed to a dialog helper is not a destination. */
  readonly routeEnums = new Set<string>();
  readonly constants = new Map<string, string>();
  readonly idByPath = new Map<string, string>();
  readonly idByName = new Map<string, string>();
  private pathMatchers: Array<{ id: string; pattern: RegExp }> = [];

  /** Enum (or extended type) -> getter name -> the expression it returns. */
  private readonly getters = new Map<string, Map<string, string | undefined>>();
  private readonly memberPaths = new Map<string, string | undefined>();

  constructor(facts: FileFacts[]) {
    for (const file of facts) {
      for (const enumFact of file.enums) {
        for (const member of enumFact.members) {
          const key = `${enumFact.name}.${member.name}`;
          const fields = new Map<string, string>();
          const positional = enumFact.parameters.filter((parameter) => !parameter.named);
          member.positional.forEach((text, index) => {
            if (positional[index]) {
              fields.set(positional[index].name, text);
            }
          });
          member.named.forEach((item) => fields.set(item.name, item.text));
          this.enumMembers.set(key, {
            key, enumName: enumFact.name, name: member.name, path: member.path, fields,
            source: { path: file.path, line: member.line, column: 1 },
          });
        }
      }
      for (const getter of file.getters) {
        const map = this.getters.get(getter.on) ?? new Map<string, string | undefined>();
        map.set(getter.name, getter.expression);
        this.getters.set(getter.on, map);
      }
      for (const constant of file.constants) {
        this.constants.set(constant.key, constant.value);
      }
    }
    // An enum is a route enum when its values carry paths (a literal argument, or a path getter that gives one),
    // or when a router declaration / entry point is written with it.
    const enumNames = new Set(facts.flatMap((file) => file.enums.map((item) => item.name)));
    for (const file of facts) {
      for (const enumFact of file.enums) {
        const first = enumFact.members[0];
        if (enumFact.members.some((member) => member.path) || (first && this.memberPath(`${enumFact.name}.${first.name}`))) {
          this.routeEnums.add(enumFact.name);
        }
      }
    }
    const mention = (expression: string | undefined): void => {
      const name = expression ? /^(?:const\s+)?([A-Za-z_$][\w$]*)\./.exec(expression.trim())?.[1] : undefined;
      if (name && enumNames.has(name)) {
        this.routeEnums.add(name);
      }
    };
    for (const file of facts) {
      file.declarations.forEach((declaration) => {
        mention(declaration.pathExpr);
        mention(declaration.nameExpr);
      });
      file.namedRoutes.forEach((named) => mention(named.pathExpr));
      file.entries.forEach((entry) => mention(entry.text));
    }
  }

  static normalizePath(value: string): string {
    const withoutQuery = value.split(/[?#]/)[0];
    const trimmed = withoutQuery.length > 1 ? withoutQuery.replace(/\/+$/, "") : withoutQuery;
    return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  }

  /**
   * What `member.<accessor>` evaluates to: the built-in `name`, a constructor field, or a getter of the enum or of
   * an extension on it whose returned expression is built from those (`'/$name'`, `location`, `'/tabs/${this.name}'`).
   */
  private accessorValue(member: EnumMember, accessor: string, depth = 0): string | undefined {
    if (accessor === "name") {
      return member.name;
    }
    const field = member.fields.get(accessor);
    if (field !== undefined) {
      return stringValue(field);
    }
    const expression = this.getters.get(member.enumName)?.get(accessor);
    return expression !== undefined && depth < MAX_GETTER_DEPTH ? this.evaluate(expression, member, depth + 1) : undefined;
  }

  private evaluate(expression: string, member: EnumMember, depth: number): string | undefined {
    const atom = (text: string): string | undefined => {
      const inner = text.trim().replace(/^this\./, "");
      if (/^toString\(\)\.split\((['"])\.\1\)\.last$/.test(inner) || /^describeEnum\(this\)$/.test(inner)) {
        return member.name;
      }
      return /^[A-Za-z_$][\w$]*$/.test(inner) ? this.accessorValue(member, inner, depth) : undefined;
    };
    const quoted = /^(['"])([\s\S]*)\1$/.exec(expression.trim());
    if (!quoted) {
      return atom(expression);
    }
    let failed = false;
    const value = quoted[2].replace(/\$\{([^{}]*)\}|\$([A-Za-z_][\w]*)/g, (_, braced: string | undefined, bare: string | undefined) => {
      const part = atom(braced ?? bare ?? "");
      failed ||= part === undefined;
      return part ?? "";
    });
    return failed ? undefined : value;
  }

  /** The absolute path of an enum value: its literal argument, or what its path getter gives. */
  memberPath(key: string): string | undefined {
    if (!this.memberPaths.has(key)) {
      const member = this.enumMembers.get(key);
      const derived = member
        ? PATH_GETTERS.map((getter) => this.accessorValue(member, getter)).find((value) => value !== undefined && value.startsWith("/"))
        : undefined;
      this.memberPaths.set(key, member?.path ?? derived);
    }
    return this.memberPaths.get(key);
  }

  /** Replaces `${Routes.home}` / `$base` in a string literal by what they stand for; anything else is left as written. */
  private interpolate(content: string, owner?: string): string {
    return content.replace(/\$\{([^{}]*)\}|\$([A-Za-z_][\w]*)/g, (whole: string, braced: string | undefined, bare: string | undefined) =>
      this.describe(braced ?? bare ?? "", owner).value ?? whole);
  }

  /**
   * `AppRoute.login.toPath`, `Routes.home`, `'/login'`, `'${Routes.home}/edit'` or an identifier constant: the enum
   * value it names and the string it evaluates to. The string can be relative (`'details'`) or a route name.
   */
  describe(expression: string, owner?: string): Described {
    const text = expression.trim().replace(/^const\s+/, "");
    const quoted = /^(?:r)?(['"])([\s\S]*)\1$/.exec(text);
    if (quoted && !/(?<!\\)['"]/.test(quoted[2].replace(/\$\{[^{}]*\}/g, ""))) {
      return { value: this.interpolate(quoted[2], owner) };
    }
    if (!/^[\w$.]+$/.test(text)) {
      return {};
    }
    const segments = text.split(".");
    if (segments.length >= 2) {
      const key = `${segments[0]}.${segments[1]}`;
      const member = this.routeEnums.has(segments[0]) ? this.enumMembers.get(key) : undefined;
      if (member) {
        const accessors = segments.slice(2);
        if (!accessors.length) {
          return { enumKey: key };
        }
        const value = accessors.length === 1 ? this.accessorValue(member, accessors[0]) : undefined;
        if (value !== undefined) {
          return { enumKey: key, value };
        }
        // A getter the scan cannot evaluate still names the route when it is a conventional path accessor.
        return accessors.every((accessor) => PATH_ACCESSORS.has(accessor)) ? { enumKey: key, value: this.memberPath(key) } : {};
      }
    }
    const withoutAccessor = segments.length > 1 && PATH_ACCESSORS.has(segments[segments.length - 1]) ? segments.slice(0, -1).join(".") : text;
    // A bare name inside the class that declares it (`router.define(root, ...)` in `class Routes { static String root = '/'; }`).
    const constant = this.constants.get(withoutAccessor) ?? this.constants.get(text)
      ?? (owner && /^[\w$]+$/.test(withoutAccessor) ? this.constants.get(`${owner}.${withoutAccessor}`) : undefined);
    return constant !== undefined ? { value: constant } : {};
  }

  registerRoute(id: string, routePath: string | undefined, name: string | undefined): void {
    if (routePath) {
      const normalized = RouteResolver.normalizePath(routePath);
      if (!this.idByPath.has(normalized)) {
        this.idByPath.set(normalized, id);
        if (/[:*]/.test(normalized)) {
          const pattern = normalized.split("/").map((segment) => segment.startsWith(":") || segment.startsWith("*") ? "[^/]+" : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("/");
          this.pathMatchers.push({ id, pattern: new RegExp(`^${pattern}$`) });
        }
      }
    }
    if (name && !this.idByName.has(name)) {
      this.idByName.set(name, id);
    }
  }

  private byPath(value: string): string | undefined {
    const normalized = RouteResolver.normalizePath(value.replace(/\$\{[^}]*\}|\$\w+/g, "x"));
    return this.idByPath.get(normalized) ?? this.pathMatchers.find((matcher) => matcher.pattern.test(normalized))?.id;
  }

  /** The route a single expression points at, or undefined when it is not a recognisable route reference. */
  single(expression: string, owner?: string): string | undefined {
    const described = this.describe(expression, owner);
    if (described.enumKey) {
      return described.enumKey;
    }
    if (described.value === undefined) {
      return undefined;
    }
    // A string is a location when it starts with a slash, otherwise the name of a named route.
    return described.value.startsWith("/") ? this.byPath(described.value) : this.idByName.get(described.value);
  }

  /** Every route an argument can lead to; a ternary yields each of its branches, at any depth, with its conditions. */
  references(expression: string, owner?: string): RouteRef[] {
    return this.branches(expression, owner).refs;
  }

  /**
   * The routes of an argument, and the branches of its ternaries that are not routes the scan can read (`next` in
   * `isNew ? '/a' : next`). A `null` branch leads nowhere (a redirect that does not redirect) and is neither.
   */
  branches(expression: string, owner?: string): { refs: RouteRef[]; unread: Array<{ text: string; guards: string[] }> } {
    const result: { refs: RouteRef[]; unread: Array<{ text: string; guards: string[] }> } = { refs: [], unread: [] };
    const visit = (text: string, guards: string[], depth: number): void => {
      const inner = depth ? unwrapParentheses(text) : text.trim();
      const ternary = depth < 6 ? splitTernary(inner) : undefined;
      if (ternary) {
        visit(ternary.whenTrue, [...guards, ternary.condition], depth + 1);
        visit(ternary.whenFalse, [...guards, negate(ternary.condition)], depth + 1);
        return;
      }
      if (inner === "null") {
        return;
      }
      const id = this.single(inner, owner);
      if (id) {
        result.refs.push(guards.length ? { id, guards } : { id });
      } else if (depth) {
        result.unread.push({ text: inner, guards });
      }
    };
    visit(expression, [], 0);
    return result;
  }

  /** Every known route mentioned anywhere in a snippet (used for `redirect:` closures that return a location). */
  scan(text: string): string[] {
    const found = new Set<string>();
    for (const match of text.matchAll(/\b([A-Za-z_$][\w$]*)\.([A-Za-z_$][\w$]*)\b/g)) {
      const key = `${match[1]}.${match[2]}`;
      if (this.routeEnums.has(match[1]) && this.enumMembers.has(key)) {
        found.add(key);
      }
    }
    for (const match of text.matchAll(/(['"])(\/[^'"\s]*)\1/g)) {
      const id = this.byPath(match[2]);
      if (id) {
        found.add(id);
      }
    }
    return [...found];
  }
}

type ClassEntry = ClassFact & { file: string };

interface ClassLookup {
  /** The class the name means, when that could be decided. */
  entry?: ClassEntry;
  /** Every class it could be; more than one means the name is ambiguous where it is used. */
  candidates: ClassEntry[];
}

class ClassTable {
  private readonly all = new Map<string, ClassEntry[]>();
  private readonly keyFiles = new Map<string, string>();
  readonly definedIn = new Map<string, Set<string>>();
  readonly enumNames: ReadonlySet<string>;

  /** Library root -> the project files it imports / re-exports (directives of the root and, leniently, of its parts). */
  private readonly imports = new Map<string, Set<string>>();
  private readonly exports = new Map<string, Set<string>>();
  /** Library root -> import prefix -> the project files imported under it. */
  private readonly prefixed = new Map<string, Map<string, Set<string>>>();
  private readonly visible = new Map<string, Set<string>>();
  private readonly lookups = new Map<string, ClassLookup>();

  constructor(facts: FileFacts[], private readonly partRoot: ReadonlyMap<string, string>) {
    const enums = new Set<string>();
    for (const file of facts) {
      for (const fact of file.classes) {
        const list = this.all.get(fact.name) ?? [];
        list.push({ ...fact, file: file.path });
        this.all.set(fact.name, list);
      }
      file.enums.forEach((item) => enums.add(item.name));
      const library = this.library(file.path);
      for (const [map, targets] of [[this.imports, file.imports], [this.exports, file.exports]] as const) {
        const set = map.get(library) ?? new Set<string>();
        targets.forEach((target) => set.add(target));
        map.set(library, set);
      }
      for (const [prefix, targets] of Object.entries(file.prefixedImports ?? {})) {
        const byPrefix = this.prefixed.get(library) ?? new Map<string, Set<string>>();
        const set = byPrefix.get(prefix) ?? new Set<string>();
        targets.forEach((target) => set.add(target));
        byPrefix.set(prefix, set);
        this.prefixed.set(library, byPrefix);
      }
    }
    // Identities need the full table: a public name declared twice is qualified by its file like a private one.
    for (const file of facts) {
      const defined = new Set<string>();
      for (const fact of file.classes) {
        if (fact.kind === "class") {
          defined.add(this.qualified(fact.name, file.path));
          this.keyFiles.set(this.qualified(fact.name, file.path), file.path);
        }
      }
      this.definedIn.set(file.path, defined);
    }
    this.enumNames = enums;
  }

  /**
   * Private names (`_Body`, `_SubmitListener`) repeat across files, and so can public ones (two `ResultPage`s in
   * two folders): such a name identifies a class only together with the file that declares it.
   */
  private qualified(name: string, file: string): string {
    return name.startsWith("_") || (this.all.get(name)?.length ?? 0) > 1 ? `${file}::${name}` : name;
  }

  /** Libraries whose public names `library` can see: what it imports, and what those re-export. */
  private visibleFrom(library: string, prefix?: string): Set<string> {
    const cacheKey = prefix === undefined ? library : `${library}\u0000${prefix}`;
    let seen = this.visible.get(cacheKey);
    if (!seen) {
      seen = new Set<string>();
      const roots = prefix === undefined ? this.imports.get(library) : this.prefixed.get(library)?.get(prefix);
      const queue = [...(roots ?? [])].map((file) => this.library(file));
      for (let head = 0; head < queue.length; head++) {
        if (seen.has(queue[head])) {
          continue;
        }
        seen.add(queue[head]);
        this.exports.get(queue[head])?.forEach((file) => queue.push(this.library(file)));
      }
      this.visible.set(cacheKey, seen);
    }
    return seen;
  }

  /**
   * What `name` means in `file`: a class of the file's own library, else the one its imports make visible, else
   * the only class of that name in the project. Several remaining candidates are returned as such, never picked from.
   */
  lookup(name: string, file?: string): ClassLookup {
    // `b.ResultPage`: only the classes the file imports under the prefix `b`.
    const dot = name.indexOf(".");
    if (dot > 0) {
      const plain = name.slice(dot + 1);
      const list = file ? this.all.get(plain) : undefined;
      const visible = file ? this.visibleFrom(this.library(file), name.slice(0, dot)) : undefined;
      const imported = list && visible ? list.filter((fact) => visible.has(this.library(fact.file))) : [];
      return imported.length === 1 ? { entry: imported[0], candidates: imported } : { candidates: imported };
    }
    const list = this.all.get(name);
    if (!list) {
      return { candidates: [] };
    }
    const cacheKey = `${file ? this.library(file) : ""}::${file ?? ""}::${name}`;
    let result = this.lookups.get(cacheKey);
    if (!result) {
      result = this.resolve(name, list, file);
      this.lookups.set(cacheKey, result);
    }
    return result;
  }

  private resolve(name: string, list: ClassEntry[], file: string | undefined): ClassLookup {
    const library = file ? this.library(file) : undefined;
    const local = file ? list.find((fact) => fact.file === file) ?? list.find((fact) => this.library(fact.file) === library) : undefined;
    if (local) {
      return { entry: local, candidates: [local] };
    }
    if (name.startsWith("_")) {
      return { candidates: [] };
    }
    if (library) {
      const visible = this.visibleFrom(library);
      const imported = list.filter((fact) => visible.has(this.library(fact.file)));
      if (imported.length) {
        return imported.length === 1 ? { entry: imported[0], candidates: imported } : { candidates: imported };
      }
    }
    return list.length === 1 ? { entry: list[0], candidates: list } : { candidates: list };
  }

  /** The identity of a class: its name, or `file::_Name` for a private one. */
  keyOf(fact: ClassEntry): string {
    return this.qualified(fact.name, fact.file);
  }

  /** The file that declares the class with this identity. */
  fileOfKey(key: string): string | undefined {
    return this.keyFiles.get(key);
  }

  private library(file: string): string {
    return this.partRoot.get(file) ?? file;
  }

  /**
   * Looks a class up as seen from `file`: its own declarations, then its library (the `part of` root and its other
   * parts), then the project. A private name is never looked up outside the library that uses it.
   */
  get(name: string, file?: string): ClassEntry | undefined {
    return this.lookup(name, file).entry;
  }

  /**
   * The first page-like name among `candidates` that several project classes could be (see `lookup`), unless an
   * earlier name already resolves to a page.
   */
  ambiguousPage(candidates: string[], file: string): ClassEntry[] | undefined {
    for (const candidate of candidates) {
      if (WRAPPER_WIDGET.test(candidate)) {
        continue;
      }
      const found = this.lookup(candidate, file);
      if (found.entry) {
        if (this.isWidget(candidate, file)) {
          return undefined;
        }
      } else if (found.candidates.length > 1 && found.candidates.some((entry) => this.isWidget(entry.name, entry.file))) {
        return found.candidates;
      }
    }
    return undefined;
  }

  /** `_LoginPageState extends State<LoginPage>` and `extension on _LoginPageState` both stand for `LoginPage`. */
  canonical(name: string, file?: string, depth = 0): string {
    const fact = this.get(name, file);
    if (!fact || depth > 4) {
      // A name several classes could be stands for none of them.
      return this.lookup(name, file).candidates.length > 1 ? `?::${name}` : name;
    }
    if (fact.name !== name) {
      // Written with an import prefix.
      return this.canonical(fact.name, fact.file, depth + 1);
    }
    if (fact.kind === "extension" && fact.on) {
      return this.canonical(fact.on, fact.file, depth + 1);
    }
    if (fact.kind === "class" && fact.superclass && /State$/.test(fact.superclass) && fact.superArguments.length === 1) {
      return this.canonical(fact.superArguments[0], fact.file, depth + 1);
    }
    return this.qualified(name, fact.file);
  }

  isWidget(name: string, file?: string, depth = 0): boolean {
    const fact = this.get(name, file);
    if (!fact || fact.kind !== "class" || depth > 8) {
      return false;
    }
    if (fact.superclass && FRAMEWORK_WIDGET_BASE.test(fact.superclass)) {
      return true;
    }
    if (fact.superclass && this.all.has(fact.superclass) && this.isWidget(fact.superclass, fact.file, depth + 1)) {
      return true;
    }
    return /(?:Page|Screen|View|Sheet|Dialog)$/.test(name) && !fact.superclass?.endsWith("Bloc") && !fact.superclass?.endsWith("Cubit");
  }

  /** Whether `entry` is `target` or extends it (through project classes). */
  isSameOrSubclass(entry: ClassEntry | undefined, target: ClassEntry, depth = 0): boolean {
    if (!entry || depth > 8) {
      return false;
    }
    if (entry.file === target.file && entry.name === target.name) {
      return true;
    }
    return !!entry.superclass && this.isSameOrSubclass(this.get(entry.superclass, entry.file), target, depth + 1);
  }

  /**
   * The classes whose members code written in `owner` can use without a receiver: the class itself, the type an
   * extension is on, and (for `widget.x`) the widget of a `State`.
   */
  selves(owner: string | undefined, file: string): { self: ClassEntry[]; widget?: ClassEntry } {
    const fact = owner ? this.get(owner, file) : undefined;
    if (!fact) {
      return { self: [] };
    }
    const self = [fact];
    const target = fact.kind === "extension" && fact.on ? this.get(fact.on, fact.file) : undefined;
    if (target) {
      self.push(target);
    }
    const holder = target ?? fact;
    const widget = holder.superclass && /State$/.test(holder.superclass) && holder.superArguments.length === 1
      ? this.get(holder.superArguments[0], holder.file)
      : undefined;
    return { self, widget };
  }

  /** Whether code written in `owner` (a class, its `State`, or an extension on either) is a widget's own code. */
  ownerIsWidget(owner: string | undefined, file: string, depth = 0): boolean {
    const fact = owner ? this.get(owner, file) : undefined;
    if (!fact || depth > 4) {
      return false;
    }
    if (fact.kind === "extension") {
      return !!fact.on && this.ownerIsWidget(fact.on, fact.file, depth + 1);
    }
    if (fact.superclass && /State$/.test(fact.superclass) && fact.superArguments.length === 1) {
      return true;
    }
    return this.isWidget(fact.name, fact.file);
  }

  /** The first widget a router builder constructs that is a real project page (not a guard, provider or transition wrapper). */
  pageWidget(candidates: string[], file: string, wrapper: RegExp = WRAPPER_WIDGET): ClassEntry | undefined {
    for (const candidate of candidates) {
      if (!wrapper.test(candidate) && this.isWidget(candidate, file)) {
        return this.get(candidate, file);
      }
    }
    return undefined;
  }
}

const ROUTE_PARAMETER_TYPES: ReadonlySet<string> = new Set(["String", "Widget", "WidgetBuilder", "Route", "RouteBase", "Object", "dynamic", "Uri", "Page"]);

/**
 * The route a `popUntil` predicate names: `ModalRoute.withName(x)`, `(route) => route.settings.name == x`.
 * Undefined for anything else, such as `(route) => route.isFirst`.
 */
function poppedTo(text: string): string | undefined {
  const trimmed = text.trim();
  const named = /^ModalRoute\s*\.\s*withName\s*\(([\s\S]*)\)$/.exec(trimmed);
  if (named) {
    return named[1].trim().replace(/,$/, "").trim();
  }
  const compared = /^\([^()]*\)\s*(?:=>|\{)[\s\S]*\bsettings\s*\.\s*name\s*==\s*([^;{}&|]+?)\s*(?:;\s*\}?\s*)?$/.exec(trimmed);
  return compared ? compared[1].trim() : undefined;
}

/**
 * What a `popUntil` predicate pops back to. `ModalRoute.withName(x)` and `(route) => route.settings.name == x` name
 * `x`. A predicate that compares the name and also tests something else (`|| route.isFirst`) names each compared
 * value, but may stop elsewhere: `detail` says so. `"unread"` when it reads the name in a way that names no value
 * (`!= x`, `.contains(x)`); undefined when it is no predicate or does not look at the name (`route.isFirst`).
 */
function readPopPredicate(text: string): { targets: string[]; detail?: EdgeDetail } | "unread" | undefined {
  const simple = poppedTo(text);
  if (simple !== undefined) {
    return { targets: [simple] };
  }
  const trimmed = text.trim();
  if (!/^\([^()]*\)\s*(?:=>|\{)/.test(trimmed)) {
    return undefined;
  }
  const targets = [...trimmed.matchAll(/\bsettings\s*\.\s*name\s*==\s*((?:'[^']*'|"[^"]*"|[\w$.]+))/g)].map((match) => match[1].trim());
  if (targets.length) {
    const written = trimmed.replace(/\s+/g, " ");
    return {
      targets,
      detail: {
        certainty: "inferred",
        reason: `the predicate \`${written.length > 120 ? `${written.slice(0, 119)}…` : written}\` does more than compare the route name: the pop may stop at another route`,
      },
    };
  }
  return /\bsettings\s*\.\s*name\b/.test(trimmed) ? "unread" : undefined;
}

/** The parameters of the enclosing function that `call` hands on as its destination. */
function forwardedParameters(call: CallFact, enumNames: ReadonlySet<string>, strict = false, popped = false): string[] {
  const fn = call.fn;
  if (!fn) {
    return [];
  }
  // Only parameters that can carry a destination count; a Bloc state or a bool does not.
  const params = fn.params.filter((_, index) => {
    const type = fn.types[index];
    return type === undefined || ROUTE_PARAMETER_TYPES.has(type) || enumNames.has(type);
  });
  if (!params.length) {
    return [];
  }
  const texts = [...call.positional, ...call.named.map((item) => item.text)]
    .map((text) => (popped ? poppedTo(text) ?? text : text).trim());
  return params.filter((parameter) => texts.some((text) => {
    const escaped = parameter.replace(/\$/g, "\\$");
    return strict
      ? new RegExp(`^${escaped}(?:\\.\\w+)?$`).test(text)
      : new RegExp(`(^|[^\\w$.])${escaped}($|[^\\w$])|\\$\\{?${escaped}(?![\\w$])`).test(text);
  }));
}

function forwardsParameter(call: CallFact, enumNames: ReadonlySet<string>, strict = false, popped = false): boolean {
  return forwardedParameters(call, enumNames, strict, popped).length > 0;
}

function kindOfCall(call: CallFact, helpers: Map<string, NavigationKind>, extra: ReadonlySet<string>): NavigationKind | undefined {
  const helper = helpers.get(call.name);
  if (helper) {
    return helper;
  }
  if (POP_VERB.test(call.name)) {
    return "pop";
  }
  if (!acceptsCallee(call.name, call.callee)) {
    return extra.has(call.name) ? "push" : undefined;
  }
  const builtin = NAVIGATION_VERBS[call.name];
  if (builtin) {
    return builtin;
  }
  if (OVERLAY_VERBS.has(call.name)) {
    return "overlay";
  }
  return extra.has(call.name) ? "push" : undefined;
}

function detectHelpers(calls: CallFact[], extra: ReadonlySet<string>, enumNames: ReadonlySet<string>): Map<string, NavigationKind> {
  const helpers = new Map<string, NavigationKind>();
  for (let round = 0; round < 3; round++) {
    let changed = false;
    for (const call of calls) {
      if (!call.fn || helpers.has(call.fn.name) || FRAMEWORK_METHODS.has(call.fn.name)) {
        continue;
      }
      const kind = kindOfCall(call, helpers, extra);
      if (kind && forwardsParameter(call, enumNames, kind !== "overlay", kind === "pop")) {
        helpers.set(call.fn.name, kind);
        changed = true;
      }
    }
    if (!changed) {
      break;
    }
  }
  return helpers;
}

export function buildRouteGraph(
  projectRoot: string,
  facts: FileFacts[],
  options: TrailScannerOptions = {},
  diagnostics: TrailGraph["diagnostics"] = [],
  routers: DetectedRouter[] = [],
  loadNamedCalls?: (names: ReadonlySet<string>) => CallFact[],
): TrailGraph {
  const resolver = new RouteResolver(facts);
  const partRoot = new Map(facts.map((file) => [file.path, file.partOf ?? file.path]));
  const classes = new ClassTable(facts, partRoot);
  const builds = new Map<string, RouteBuild>();
  const routeOrder: string[] = [];
  const frameworks = new Set<TrailFramework>();

  const ensureRoute = (id: string, init: Partial<TrailRoute> & { kind: TrailRoute["kind"]; framework: TrailFramework }): RouteBuild => {
    let build = builds.get(id);
    if (!build) {
      build = {
        route: { id, label: labelFor(id, init.path, init.widget), ...init },
        widgets: new Set(),
      };
      builds.set(id, build);
      routeOrder.push(id);
      frameworks.add(init.framework);
    }
    return build;
  };

  const widgetSource = (fact: ClassEntry | undefined): TrailSourceRef | undefined =>
    fact ? { path: fact.file, line: 1, column: 1 } : undefined;
  /** Id of a route known only by the widget it shows. A private class name is unique only together with its library. */
  const widgetRouteId = (prefix: "widget" | "overlay" | "shell", fact: ClassEntry): string =>
    classes.keyOf(fact) !== fact.name ? `${prefix}:${fact.name}@${partRoot.get(fact.file) ?? fact.file}` : `${prefix}:${fact.name}`;

  // --- Routes declared by a class: auto_route pages and Beamer locations ---------------------------------
  /** Class or generated route name (`HomeRoute`, `HomeLocation`) -> route id, for navigation written as `router.push(HomeRoute())`. */
  const routeKeys = new Map<string, string>();
  for (const file of facts) {
    for (const fact of file.classes) {
      const page = fact.annotations.find((annotation) => annotation.name === "RoutePage");
      if (page && fact.kind === "class") {
        // auto_route generates `HomePage` -> `HomeRoute` unless `@RoutePage(name: ...)` says otherwise.
        const custom = stringValue(page.named.find((item) => item.name === "name")?.text);
        const key = custom ?? `${fact.name.replace(/(?:Page|Screen)$/, "")}Route`;
        const entry = classes.get(fact.name, file.path);
        ensureRoute(key, {
          kind: "screen", framework: "auto_route", widget: fact.name, widgetSource: widgetSource(entry),
          source: { path: file.path, line: 1, column: 1 },
        }).widgets.add(entry ? classes.keyOf(entry) : fact.name);
        routeKeys.set(key, key);
      }
      if (fact.beamPaths && fact.kind === "class") {
        const beamPath = fact.beamPaths[0];
        const id = beamPath ? RouteResolver.normalizePath(beamPath) : fact.name;
        const widget = classes.pageWidget(fact.bodyWidgets ?? [], file.path);
        const build = ensureRoute(id, {
          kind: "screen", framework: "beamer", path: beamPath ? RouteResolver.normalizePath(beamPath) : undefined, widget: widget?.name,
          widgetSource: widgetSource(widget), source: { path: file.path, line: 1, column: 1 },
        });
        if (widget) {
          build.widgets.add(classes.keyOf(widget));
        }
        routeKeys.set(fact.name, id);
        resolver.registerRoute(id, beamPath, undefined);
      }
    }
  }

  // --- flutter_modular: `ModuleRoute('/auth', module: AuthModule())` prefixes every route AuthModule declares --
  const mounts = new Map<string, { path?: string; owner?: string }>();
  for (const file of facts) {
    for (const declaration of file.declarations) {
      if (declaration.module) {
        const described = declaration.pathExpr ? resolver.describe(declaration.pathExpr, declaration.owner) : {};
        mounts.set(declaration.module, { path: described.value, owner: declaration.owner });
      }
    }
  }
  const prefixOf = (moduleClass: string | undefined, depth = 0): string => {
    const mount = moduleClass ? mounts.get(moduleClass) : undefined;
    if (!mount || depth > 5) {
      return "";
    }
    const base = prefixOf(mount.owner, depth + 1);
    return mount.path ? joinPath(base, mount.path) : base;
  };

  const handlerWidgets = new Map<string, { widgets: string[]; file: string }>();
  for (const file of facts) {
    for (const handler of file.handlers) {
      handlerWidgets.set(handler.name, { widgets: handler.widgets, file: file.path });
    }
  }

  // --- Routes declared as calls: go_router, GetX, Modular, VRouter, Qlevar, auto_route config, Fluro ---------
  const declarationIds = new Map<RouteDeclFact, string>();
  const declarationPaths = new Map<RouteDeclFact, string | undefined>();
  const declaredBy = new Map<string, RouteDeclFact>();
  const entryIds: string[] = [];
  for (const file of facts) {
    file.declarations.forEach((declaration) => {
      // A module mount only prefixes the routes inside the module; it is not a screen itself.
      if (declaration.module && !declaration.widgets.length && !declaration.handler && !declaration.pageKey && !declaration.typedClass) {
        return;
      }
      const own = declaration.pathExpr ? resolver.describe(declaration.pathExpr, declaration.owner) : {};
      // A call that merely pairs some value with a widget is not a route unless the value resolves to one.
      if (!KNOWN_DECLARATIONS.has(declaration.callee) && !own.value?.startsWith("/") && !own.enumKey && !declaration.handler) {
        return;
      }
      const parent = declaration.parent !== undefined ? file.declarations[declaration.parent] : undefined;
      const parentPath = parent ? declarationPaths.get(parent) : undefined;
      // An absolute value is the path; a relative one (`'details'`, `Routes.details`, `AppRoute.x.toSubPath`) is
      // a path only together with the route it is nested in.
      let fullPath: string | undefined;
      if (own.value?.startsWith("/")) {
        fullPath = RouteResolver.normalizePath(own.value);
      } else if (own.value !== undefined && parentPath && !own.value.includes("$")) {
        fullPath = joinPath(parentPath, own.value);
      }
      if (fullPath && !parent && declaration.owner) {
        const prefix = prefixOf(declaration.owner);
        fullPath = prefix ? joinPath(prefix, fullPath) : fullPath;
      }
      declarationPaths.set(declaration, fullPath);
      const named = declaration.nameExpr ? resolver.describe(declaration.nameExpr, declaration.owner) : {};
      const nameLiteral = named.value !== undefined && !named.value.includes("$") ? named.value : undefined;
      const nameEnum = named.enumKey;
      const typed = declaration.typedClass ? classes.get(declaration.typedClass, file.path) : undefined;
      const widget = classes.pageWidget(declaration.widgets, file.path)
        ?? (typed ? classes.pageWidget(typed.bodyWidgets ?? [], typed.file) : undefined)
        ?? (declaration.handler ? classes.pageWidget(handlerWidgets.get(declaration.handler)?.widgets ?? [], handlerWidgets.get(declaration.handler)?.file ?? file.path) : undefined);
      const framework = DECLARATION_FRAMEWORK[declaration.callee] ?? "navigator";
      const id = declaration.typedClass
        ?? (declaration.pageKey ? routeKeys.get(declaration.pageKey) ?? declaration.pageKey : undefined)
        ?? own.enumKey ?? nameEnum ?? fullPath ?? (nameLiteral ? `name:${nameLiteral}` : `route:${declaration.source.path}:${declaration.source.line}`);
      // The same route declared by two calls (not a page class plus its configuration entry) is kept once, and said.
      const earlier = declaredBy.get(id);
      if (earlier && !declaration.pageKey && !declaration.typedClass
        && (earlier.source.path !== declaration.source.path || earlier.source.line !== declaration.source.line)) {
        diagnostics.push({
          path: declaration.source.path,
          severity: "warning",
          message: `Route ${id} is declared twice: ${earlier.source.path}:${earlier.source.line} and ${declaration.source.path}:${declaration.source.line}. It is kept as one route, with the page and nesting of the first declaration.`,
        });
      } else if (!earlier) {
        declaredBy.set(id, declaration);
      }
      const build = ensureRoute(id, {
        kind: "screen",
        framework,
        path: fullPath,
        name: nameLiteral,
        widget: widget?.name,
        widgetSource: widgetSource(widget),
        source: declaration.source,
        parent: parent ? declarationIds.get(parent) : undefined,
      });
      // `AutoRoute(page: HomeRoute.page, path: '/home')` adds its path to the route the @RoutePage class created.
      build.route.path ??= fullPath;
      build.route.name ??= nameLiteral;
      if (widget) {
        build.widgets.add(classes.keyOf(widget));
        build.route.widget ??= widget.name;
      } else if (!build.route.widget) {
        const candidates = classes.ambiguousPage(declaration.widgets, file.path);
        if (candidates) {
          build.route.widget = candidates[0].name;
          build.route.widgetCandidates = candidates.map((entry) => entry.file).sort();
          diagnostics.push({
            path: declaration.source.path,
            severity: "warning",
            message: `Route ${id} (line ${declaration.source.line}) builds ${candidates[0].name}, which ${candidates.length} classes are called and the file's imports do not decide: ${build.route.widgetCandidates.join(", ")}. Its page was left open; navigation written in those classes is not attributed to this route.`,
          });
        }
      }
      const key = declaration.typedClass ?? declaration.pageKey;
      if (key) {
        routeKeys.set(key, id);
      }
      if (declaration.initial) {
        entryIds.push(id);
      }
      declarationIds.set(declaration, id);
      resolver.registerRoute(id, fullPath, nameLiteral);
    });
  }

  // --- Routes written as a table: `routes: {...}` maps (MaterialApp, Beamer, Routemaster) and onGenerateRoute code ---
  for (const file of facts) {
    for (const named of file.namedRoutes) {
      const described = resolver.describe(named.pathExpr, named.owner);
      const tablePath = described.value?.startsWith("/") ? RouteResolver.normalizePath(described.value) : undefined;
      if (!tablePath && !described.enumKey) {
        continue;
      }
      const widget = classes.pageWidget(named.widgets, file.path);
      // A `switch`/`if` on a name that builds no project page is just application code.
      if (!widget && (named.callee === "switch" || named.callee === "if")) {
        continue;
      }
      const id = described.enumKey ?? tablePath!;
      const build = ensureRoute(id, {
        kind: "screen",
        framework: ROUTE_MAP_FRAMEWORK[named.callee] ?? "navigator",
        path: tablePath,
        widget: widget?.name,
        widgetSource: widgetSource(widget),
        source: named.source,
      });
      if (widget) {
        build.widgets.add(classes.keyOf(widget));
        build.route.widget ??= widget.name;
      }
      resolver.registerRoute(id, tablePath, undefined);
    }
  }

  // Enum members that a router wired up with a path only we could derive still need to resolve by path.
  for (const key of resolver.enumMembers.keys()) {
    const build = builds.get(key);
    const memberPath = build ? resolver.memberPath(key) : undefined;
    if (build && memberPath) {
      build.route.path ??= memberPath;
      resolver.registerRoute(key, build.route.path, undefined);
    }
  }

  // --- Bottom navigation: the page a shell builds around its tabs is a route of its own -----------------------
  interface ShellBuild {
    /** `shell:<Widget>`; left out when the shell builds no page of the project. */
    id?: string;
    widget?: string;
    /** First route of each branch, by branch index. */
    tabs: Array<string | undefined>;
    source: TrailSourceRef;
  }
  const shellBuilds: ShellBuild[] = [];
  for (const file of facts) {
    for (const shell of file.shells) {
      const firstOfBranch = new Map<number, string>();
      file.declarations.forEach((declaration) => {
        const id = declarationIds.get(declaration);
        if (id && declaration.shell?.shell === shell.node && !firstOfBranch.has(declaration.shell.branch)) {
          firstOfBranch.set(declaration.shell.branch, id);
        }
      });
      const tabs = shell.branches.map((branch) => firstOfBranch.get(branch));
      // What the builder builds is the shell page, whatever it is called; only a project wrapper around it is skipped.
      const page = classes.pageWidget(shell.widgets, file.path, SHELL_WRAPPER_WIDGET) ?? classes.pageWidget(shell.widgets, file.path, /(?!)/);
      let id: string | undefined;
      if (page) {
        id = widgetRouteId("shell", page);
        const build = ensureRoute(id, { kind: "screen", framework: "go_router", widget: page.name, widgetSource: widgetSource(page), source: shell.source });
        build.widgets.add(classes.keyOf(page));
        build.route.tabs = tabs.filter((tab): tab is string => !!tab);
        for (const tab of build.route.tabs) {
          builds.get(tab)!.route.shell ??= id;
        }
      }
      shellBuilds.push({ id, widget: page ? classes.keyOf(page) : undefined, tabs, source: shell.source });
    }
  }

  // `MaterialApp(home: X())` is a screen even though no route table names it.
  for (const file of facts) {
    for (const item of file.entries) {
      const name = item.kind === "home" ? /(?<![\w$.])(_*[A-Z][A-Za-z0-9_]*)\s*\(/.exec(item.text)?.[1] : undefined;
      const widget = name && classes.isWidget(name, file.path) ? classes.get(name, file.path) : undefined;
      if (widget && ![...builds.values()].some((build) => build.widgets.has(classes.keyOf(widget)))) {
        ensureRoute(widgetRouteId("widget", widget), { kind: "screen", framework: "widget", widget: widget.name, widgetSource: widgetSource(widget) })
          .widgets.add(classes.keyOf(widget));
      }
    }
  }

  const routesByWidget = new Map<string, string[]>();
  const indexWidgets = (): void => {
    routesByWidget.clear();
    for (const [id, build] of builds) {
      for (const widget of build.widgets) {
        const list = routesByWidget.get(widget) ?? [];
        list.push(id);
        routesByWidget.set(widget, list);
      }
    }
  };
  indexWidgets();

  // --- Which helper can a call reach? ------------------------------------------------------------------------
  const fieldTypes = new Map<string, Map<string, string>>();
  const declarationCounts = new Map<string, number>();
  const declaredMembers = new Set<string>();
  for (const file of facts) {
    for (const field of file.fields) {
      // Top-level variables are visible in the whole library; fields belong to the class that declares them.
      const key = field.owner ? `${file.path}::${field.owner}` : `${partRoot.get(file.path) ?? file.path}::`;
      const map = fieldTypes.get(key) ?? new Map<string, string>();
      map.set(field.name, field.type);
      fieldTypes.set(key, map);
    }
    for (const declared of file.functions) {
      // A private name only competes with declarations of its own library.
      const key = declared.name.startsWith("_") ? `${partRoot.get(file.path) ?? file.path}::${declared.name}` : declared.name;
      declarationCounts.set(key, (declarationCounts.get(key) ?? 0) + 1);
      if (declared.owner) {
        declaredMembers.add(`${file.path}::${declared.owner}::${declared.name}`);
      }
    }
  }
  const declarationsNamed = (name: string, helperFile: string): number =>
    declarationCounts.get(name.startsWith("_") ? `${partRoot.get(helperFile) ?? helperFile}::${name}` : name) ?? 0;

  /** The declared type of a call's receiver when it is one name: a parameter, a local, a field or a top-level variable. */
  const receiverTypeOf = (call: CallFact): string | undefined => {
    const simple = /^(this\.|widget\.)?([A-Za-z_$][\w$]*)$/.exec(call.receiver);
    if (!simple) {
      return undefined;
    }
    if (!simple[1] && call.receiverLocalType !== undefined) {
      return call.receiverLocalType || undefined;
    }
    const { self, widget } = classes.selves(call.owner, call.source.path);
    const holders = simple[1] === "widget." ? (widget ? [widget] : []) : [...self, ...(widget ? [widget] : [])];
    for (const holder of holders) {
      for (let entry: ClassEntry | undefined = holder, depth = 0; entry && depth < 8; depth++) {
        const type = fieldTypes.get(`${entry.file}::${entry.name}`)?.get(simple[2]);
        if (type) {
          return type;
        }
        entry = entry.superclass ? classes.get(entry.superclass, entry.file) : undefined;
      }
    }
    return simple[1] ? undefined : fieldTypes.get(`${partRoot.get(call.source.path) ?? call.source.path}::`)?.get(simple[2]);
  };

  /**
   * Whether `call` can reach the helper: same class or a subclass, an extension on a type the receiver has, a
   * top-level function called without a receiver, a receiver typed as the helper's class, or a static call on it.
   * `unknown` when the receiver's type cannot be read.
   */
  const bindsToHelper = (call: CallFact, definition: { owner?: string; file: string }): "yes" | "no" | "unknown" => {
    const receiver = call.receiver.trim();
    const { self, widget } = classes.selves(call.owner, call.source.path);
    const declaresOwn = (): boolean => [...self, ...(widget ? [widget] : [])]
      .some((entry) => declaredMembers.has(`${entry.file}::${entry.name}::${call.name}`));
    const ownerFact = definition.owner ? classes.get(definition.owner, definition.file) : undefined;
    if (!definition.owner || !ownerFact) {
      // A top-level function: callable by its bare name, unless the caller's own class declares that name.
      return receiver === "" && !declaresOwn() ? "yes" : "no";
    }
    const target = ownerFact.kind === "extension" ? (ownerFact.on ? classes.get(ownerFact.on, ownerFact.file) : undefined) : ownerFact;
    const externalType = ownerFact.kind === "extension" && !target ? ownerFact.on : undefined;
    const isTarget = (typeName: string): boolean => target
      ? classes.isSameOrSubclass(classes.get(typeName, call.source.path), target)
      : typeName === externalType;
    if (receiver === "" || receiver === "this" || receiver === "super") {
      if (externalType) {
        // Inside another extension on the same type, or the helper's own extension.
        return self.some((entry) => entry.kind === "extension" && entry.on === externalType) ? "yes" : "no";
      }
      return self.some((entry) => classes.isSameOrSubclass(entry, target!)) ? "yes" : "no";
    }
    // `locator<AuthNavigator>()`, `context.read<AuthNavigator>()`, `Provider.of<AuthNavigator>(context)`.
    if ([...receiver.matchAll(/<\s*([A-Za-z_$][\w$]*)\s*[>,]/g)].some((match) => isTarget(match[1]))) {
      return "yes";
    }
    // `AppNav.toHome(context)`, `AuthNavigator.instance.login()`, `AuthNavigator(router).login()`.
    const leading = /^([A-Za-z_$][\w$]*)/.exec(receiver)?.[1];
    if (leading && /^_*[A-Z]/.test(leading)) {
      if (isTarget(leading)) {
        return "yes";
      }
      return /^[A-Za-z_$][\w$]*$/.test(receiver) ? "no" : "unknown";
    }
    if (externalType === "BuildContext" && (CONTEXT_RECEIVER.test(receiver) || call.receiverLocalType === "BuildContext")) {
      return "yes";
    }
    const type = receiverTypeOf(call);
    if (type) {
      return isTarget(type) ? "yes" : "no";
    }
    // A receiver that is a `BuildContext` by its name cannot be a project class or another type.
    return CONTEXT_RECEIVER.test(receiver) ? "no" : "unknown";
  };

  const allCalls = facts.flatMap((file) => file.calls);
  const extraCallees = new Set((options.navigationCallees ?? []).map((value) => value.trim()).filter(Boolean));
  const helpers = detectHelpers(allCalls, extraCallees, classes.enumNames);
  // `build`, `initState`, a listener or any method of a widget is that widget's own navigation, also when no screen
  // is known to build the widget: skipping its body would drop the navigation altogether. A static method of a widget
  // (`ReasonSheet.show(context)`) is not: it is called on the class, from wherever.
  const reusable = (call: CallFact): boolean =>
    !!call.fn && !FRAMEWORK_METHODS.has(call.fn.name) && (!!call.fn.isStatic || !classes.ownerIsWidget(call.owner, call.source.path));
  /** Identity of the function or method a call is written in: the same name in two classes is two helpers. */
  const definitionKey = (call: CallFact): string => `${call.source.path}::${call.owner ?? ""}::${call.fn?.name ?? ""}`;
  /** Where each helper of `helpers` is declared (a name can be declared by several classes). */
  const helperDefinitions = new Map<string, Map<string, { owner?: string; file: string }>>();
  const addHelperDefinition = (call: CallFact): void => {
    const fn = call.fn!;
    const definitions = helperDefinitions.get(fn.name) ?? new Map<string, { owner?: string; file: string }>();
    definitions.set(definitionKey(call), { owner: call.owner, file: call.source.path });
    helperDefinitions.set(fn.name, definitions);
  };
  for (const call of allCalls) {
    const kind = call.fn && helpers.has(call.fn.name) ? kindOfCall(call, helpers, extraCallees) : undefined;
    if (kind && forwardsParameter(call, classes.enumNames, kind !== "overlay", kind === "pop")) {
      addHelperDefinition(call);
    }
  }
  /**
   * The kind of a call, and whether a project helper decides it. A helper's name decides only the calls that can
   * reach the helper: `GoRouter.of(context).replace('/cart')` stays go_router's `replace` next to an extension
   * `context.replace(route)` that calls `go`.
   */
  const callKinds = new WeakMap<CallFact, { kind: NavigationKind; helper: boolean } | null>();
  const callKind = (call: CallFact): { kind: NavigationKind; helper: boolean } | undefined => {
    let result = callKinds.get(call);
    if (result === undefined) {
      const helper = helpers.get(call.name);
      const builtin = kindOfCall(call, new Map(), extraCallees);
      if (helper && builtin && call.fn?.name !== call.name
        && ![...(helperDefinitions.get(call.name)?.values() ?? [])].some((definition) => bindsToHelper(call, definition) === "yes")) {
        result = { kind: builtin, helper: false };
      } else {
        result = helper ? { kind: helper, helper: true } : builtin ? { kind: builtin, helper: false } : null;
      }
      callKinds.set(call, result);
    }
    return result ?? undefined;
  };
  const kindOf = (call: CallFact): NavigationKind | undefined => callKind(call)?.kind;

  // --- Dialogs and sheets ---------------------------------------------------------------------------------
  // A function outside any widget that opens a dialog or sheet is an overlay helper, whatever it forwards
  // (`showOtpSheet(context, onConfirm)` forwards no widget and no route).
  for (let round = 0; round < 3; round++) {
    const before = helpers.size;
    for (const call of allCalls) {
      if (call.fn && reusable(call) && kindOfCall(call, helpers, extraCallees) === "overlay"
        && (!helpers.has(call.fn.name) || helpers.get(call.fn.name) === "overlay")) {
        if (!helpers.has(call.fn.name)) {
          helpers.set(call.fn.name, "overlay");
        }
        addHelperDefinition(call);
      }
    }
    if (helpers.size === before) {
      break;
    }
  }
  // Every call that opens an overlay: the ones phase 1 recorded, and every call of an overlay helper by name
  // (`context.showSheet(const PinSheet())` has no route-shaped argument to be recorded by).
  const sourceKey = (ref: TrailSourceRef): string => `${ref.path}:${ref.line}:${ref.column}`;
  const overlayCalls: CallFact[] = [];
  /**
   * Calls of the project's navigation helpers that phase 1 did not record because no argument looked like a route
   * (`pushNavigation(isTravel ? a : b)`, `pushNavigation(target)`): they are read by name, so that each one ends
   * as an edge or in the unresolved list.
   */
  const lateCalls = new Map<string, CallFact[]>();
  {
    const seen = new Set(allCalls.map((call) => sourceKey(call.source)));
    const named = helpers.size && loadNamedCalls ? loadNamedCalls(new Set(helpers.keys())) : [];
    for (const call of named) {
      if (!seen.has(sourceKey(call.source)) && kindOf(call) !== undefined) {
        seen.add(sourceKey(call.source));
        allCalls.push(call);
        lateCalls.set(call.source.path, [...(lateCalls.get(call.source.path) ?? []), call]);
      }
    }
    overlayCalls.push(...allCalls.filter((call) => kindOf(call) === "overlay"));
  }
  // The widget an overlay shows is a node of its own, so that what is written in it leaves from the overlay.
  for (const call of overlayCalls) {
    const shown = classes.pageWidget(call.widgetArgs, call.source.path);
    if (shown && !routesByWidget.has(classes.keyOf(shown))) {
      ensureRoute(widgetRouteId("overlay", shown), { kind: "overlay", framework: "widget", widget: shown.name, widgetSource: widgetSource(shown) })
        .widgets.add(classes.keyOf(shown));
      indexWidgets();
    }
  }

  // A page handed over directly (`Navigator.push(ctx, MaterialPageRoute(builder: (_) => X()))`) is a route of its own.
  // All of them exist before any call is attributed, so that what X does leaves from X whatever order files are read in.
  for (const call of allCalls) {
    const navigation = call.name === BRANCH_CALL ? undefined : kindOf(call);
    if (!navigation || navigation === "overlay" || navigation === "pop") {
      continue;
    }
    const named = call.named.filter((item) => !DATA_ARGUMENTS.has(item.name)).map((item) => item.text);
    if ([...call.positional, ...named].some((text) => resolver.references(text, call.owner).length)
      || [call.receiverConstructor, ...call.widgetArgs].some((name) => !!name && routeKeys.has(name))) {
      continue;
    }
    const destination = classes.pageWidget(call.widgetArgs, call.source.path);
    if (destination && !routesByWidget.has(classes.keyOf(destination))) {
      ensureRoute(widgetRouteId("widget", destination), { kind: "screen", framework: "widget", widget: destination.name, widgetSource: widgetSource(destination) })
        .widgets.add(classes.keyOf(destination));
      indexWidgets();
    }
  }

  // --- Which screen does a piece of code belong to? -----------------------------------------------------
  const usedBy = new Map<string, Set<string>>();
  for (const file of facts) {
    for (const use of file.uses) {
      const user = classes.canonical(use.owner, file.path);
      const used = classes.canonical(use.type, file.path);
      // A screen "builds" widgets; calling a static method on a utility class (AppNavigator.toHome()) does not make it part of the screen.
      if (user === used || !classes.isWidget(use.type, file.path)) {
        continue;
      }
      const users = usedBy.get(used) ?? new Set<string>();
      users.add(user);
      usedBy.set(used, users);
    }
  }
  const routeDirs = new Map<string, Set<string>>();
  const registerRouteDirs = (): void => {
    routeDirs.clear();
    for (const [widget, allIds] of routesByWidget) {
      const file = classes.fileOfKey(widget);
      // A dialog or sheet is opened from a screen; the code next to it belongs to that screen, not to the overlay.
      const ids = allIds.filter((id) => builds.get(id)?.route.kind !== "overlay");
      if (!file || !ids.length) {
        continue;
      }
      const directory = dirname(file);
      const set = routeDirs.get(directory) ?? new Set<string>();
      ids.forEach((id) => set.add(id));
      routeDirs.set(directory, set);
    }
  };
  registerRouteDirs();

  /** The class name in an identity from `canonical` (`Name`, `lib/a.dart::_Name`, `?::Name`). */
  const nameOfKey = (key: string): string => (key.includes("::") ? key.slice(key.lastIndexOf("::") + 2) : key);
  /** Classes constructed in code outside any class (top-level functions and variables), by identity. */
  const builtOutsideClasses = new Set<string>();
  for (const file of facts) {
    for (const type of file.freeUses ?? []) {
      builtOutsideClasses.add(classes.canonical(type, file.path));
    }
  }
  /** Whether an identity from `canonical` is a widget class of the project. */
  const isWidgetKey = (key: string): boolean => {
    const file = classes.fileOfKey(key);
    const name = nameOfKey(key);
    return !key.startsWith("?::") && classes.isWidget(name, file ?? classes.get(name)?.file);
  };

  const attribute = (call: CallFact): Attributed => {
    // A static method (`ReasonSheet.show(context)`) runs wherever it is called: not on the widget's own screen, nor
    // on the screens that build the widget, nor on one its file or folder suggests.
    if (call.fn?.isStatic) {
      return {
        sources: [], attribution: "unresolved", candidates: [],
        reason: `${call.owner ? `${call.owner}.` : ""}${call.fn.name} is a static method: it runs where it is called, and no call of it was bound`,
      };
    }
    const owner = call.owner ? classes.canonical(call.owner, call.source.path) : undefined;
    if (owner && routesByWidget.has(owner)) {
      return { sources: routesByWidget.get(owner)!, attribution: "class", candidates: [] };
    }
    if (owner) {
      // Every screen that builds the widget, however many wrappers lie in between: the walk goes up through
      // widgets that are not screens and stops at each screen it reaches.
      let frontier = new Set([owner]);
      const visited = new Set(frontier);
      const hits = new Set<string>();
      for (let depth = 0; depth < MAX_COMPOSITION_DEPTH && frontier.size; depth++) {
        const next = new Set<string>();
        for (const widget of frontier) {
          usedBy.get(widget)?.forEach((user) => {
            if (visited.has(user)) {
              return;
            }
            visited.add(user);
            if (routesByWidget.has(user)) {
              hits.add(user);
            } else {
              next.add(user);
            }
          });
        }
        frontier = next;
      }
      if (hits.size) {
        const routes = [...new Set([...hits].flatMap((widget) => routesByWidget.get(widget)!))];
        return routes.length <= MAX_CANDIDATE_SOURCES
          ? { sources: routes, attribution: "composition", candidates: [] }
          : { sources: [], attribution: "shared", candidates: routes.slice(0, 8) };
      }
      // A widget that nobody builds, or that only widgets nobody builds build, is on no screen the scan knows of.
      // Sharing a library or a folder with a page does not change that. Only where some builder is not a widget
      // (a top-level function, a helper class) does the source stay open, and the library or folder is a guess.
      // A class whose name does not start with a capital (`_listItem`) is built by calls that read like function calls:
      // the scan cannot see who builds it, so nothing is concluded.
      const builtByWidgetsOnly = !frontier.size && !owner.startsWith("?::") && classes.ownerIsWidget(call.owner, call.source.path)
        && [...visited].every((key) => /^_*[A-Z]/.test(nameOfKey(key)) && !builtOutsideClasses.has(key) && (key === owner || isWidgetKey(key)));
      if (builtByWidgetsOnly) {
        const name = nameOfKey(owner);
        return {
          sources: [], attribution: "unresolved", candidates: [],
          reason: visited.size > 1
            ? `no screen is known to build ${name}: the widgets that build it are themselves built by no screen`
            : `no screen is known to build ${name}`,
        };
      }
    }
    const roots = [...new Set([call.source.path, partRoot.get(call.source.path) ?? call.source.path])];
    const localRoutes = [...new Set(roots.flatMap((root) => [...(classes.definedIn.get(root) ?? [])])
      .flatMap((widget) => routesByWidget.get(widget) ?? []))]
      // Sharing a file with a dialog or sheet does not make code part of that overlay.
      .filter((id) => builds.get(id)?.route.kind !== "overlay");
    if (localRoutes.length === 1) {
      return { sources: localRoutes, attribution: "file", candidates: [] };
    }
    if (localRoutes.length && localRoutes.length <= MAX_CANDIDATE_SOURCES) {
      // Code of a library that declares several screens may run on any of them: none of the edges is certain.
      return {
        sources: localRoutes, attribution: "file", candidates: [], certainty: "ambiguous",
        reason: `the call is written in a library that declares ${localRoutes.length} screens (${localRoutes.join(", ")}); nothing says which of them runs it`,
      };
    }
    for (let directory = dirname(roots[roots.length - 1]); directory && directory !== "." && directory !== "lib"; directory = dirname(directory)) {
      const nearby = routeDirs.get(directory);
      if (nearby && nearby.size <= 3) {
        return { sources: [...nearby], attribution: "folder", candidates: [] };
      }
    }
    return { sources: [], attribution: "unresolved", candidates: [] };
  };

  // --- Edges ----------------------------------------------------------------------------------------------
  const edges: TrailEdge[] = [];
  const unresolvedNavigation: UnresolvedNavigation[] = [];
  /** Every unresolved call is counted; only the first ones are listed. */
  let unresolvedTotal = 0;
  const reportUnresolved = (entry: UnresolvedNavigation): void => {
    unresolvedTotal++;
    if (unresolvedNavigation.length < MAX_UNRESOLVED_REPORTED) {
      unresolvedNavigation.push(entry);
    }
  };
  type Style = NavigationStyleUsage["style"];
  const styles = new Map<Style, NavigationStyleUsage>();
  /** One navigation call (or declaration) and what became of it. */
  const tally = (style: Style, outcome: "resolved" | "unresolved" | "notDrawn", partial = false): void => {
    const usage = styles.get(style) ?? { style, seen: 0, resolved: 0, unresolved: 0, notDrawn: 0 };
    usage.seen++;
    usage[outcome]++;
    if (partial) {
      usage.partial = (usage.partial ?? 0) + 1;
    }
    styles.set(style, usage);
  };
  const seenEdges = new Map<string, number>();
  /** Calls an edge's call is written inside an argument of, and the overlay each overlay call opens: together, `via`. */
  const enclosingCalls = new WeakMap<TrailEdge, TrailSourceRef[]>();
  const overlayAt = new Map<string, string>();
  /**
   * Navigation calls that move to another page (push, go, replace), by position, with the pages they lead to: a
   * callback written in their arguments (`extra: Model(onSuccess: ...)`, `Page(onDone: ...)`) runs on those pages.
   */
  const pushedAt = new Map<string, Set<string>>();
  const leaves = (navigation: NavigationKind): boolean => navigation === "push" || navigation === "go" || navigation === "replace";

  /** Draws the edges of one call from each of its source screens; returns how many it drew. */
  const pushEdge = (
    call: Pick<CallFact, "callee" | "owner" | "trigger" | "guards" | "source"> & Pick<Partial<CallFact>, "within">,
    to: string,
    navigation: NavigationKind,
    extraGuards: string[] | undefined,
    attributed: Attributed,
    detail?: EdgeDetail,
  ): number => {
    const guards = extraGuards?.length ? [...call.guards, ...extraGuards].slice(0, MAX_EDGE_GUARDS) : call.guards;
    const sources: Array<string | null> = attributed.sources.length ? attributed.sources : [null];
    // The edge is as certain as its weaker end: where it starts (attribution) and where it goes (detail).
    // A router-level redirect has no source because it applies from anywhere, not because its source is unknown.
    const bySource = navigation === "redirect" && !attributed.sources.length
      ? { certainty: "extracted" as const, reason: undefined }
      : attributed.certainty
        ? { certainty: attributed.certainty, reason: attributed.reason }
        : { certainty: ATTRIBUTION_CERTAINTY[attributed.attribution].certainty, reason: attributed.reason ?? ATTRIBUTION_CERTAINTY[attributed.attribution].reason };
    const certainty = detail && CERTAINTY_RANK[detail.certainty] > CERTAINTY_RANK[bySource.certainty] ? detail.certainty : bySource.certainty;
    const reason = [detail?.reason, bySource.reason].filter(Boolean).join("; ") || undefined;
    if (leaves(navigation)) {
      const pages = pushedAt.get(sourceKey(call.source)) ?? new Set<string>();
      pages.add(to);
      pushedAt.set(sourceKey(call.source), pages);
    }
    let drawn = 0;
    let selfLoops = 0;
    for (const from of sources) {
      if (from === to && attributed.attribution !== "class") {
        selfLoops++;
        continue;
      }
      drawn++;
      const key = `${from}|${to}|${call.source.path}:${call.source.line}:${call.source.column}|${extraGuards?.join(" && ") ?? ""}`;
      const edge: TrailEdge = {
        id: "",
        from,
        fromCandidates: from === null ? attributed.candidates : [],
        to,
        navigation,
        callee: call.callee,
        trigger: call.trigger,
        guards,
        owner: call.owner,
        attribution: attributed.attribution,
        source: call.source,
        certainty,
        reason,
      };
      if (call.within) {
        enclosingCalls.set(edge, call.within);
      }
      if (navigation === "overlay") {
        overlayAt.set(sourceKey(call.source), to);
      }
      // The same edge found twice keeps its most certain copy.
      const existing = seenEdges.get(key);
      if (existing === undefined) {
        seenEdges.set(key, edges.length);
        edges.push(edge);
      } else if (CERTAINTY_RANK[certainty] < CERTAINTY_RANK[edges[existing].certainty ?? "ambiguous"]) {
        edges[existing] = edge;
      }
    }
    // Code a library holds next to the screen it leads to, outside that screen's class (`showResult(context)` beside
    // `ResultPage`), does not run on that screen: its source is unknown, and the call is kept.
    if (!drawn && selfLoops && (attributed.attribution === "file" || attributed.attribution === "folder")) {
      return pushEdge(call, to, navigation, extraGuards, {
        sources: [], attribution: "unresolved", candidates: attributed.sources.filter((source) => source !== to),
        reason: `the call is written beside ${to}, the screen it leads to, outside that screen's class; which screen runs it is not known`,
      }, detail);
    }
    return drawn;
  };

  const declarationIdOf = (file: FileFacts, index: number | undefined): string | undefined =>
    index === undefined ? undefined : declarationIds.get(file.declarations[index]);

  const ensureTarget = (id: string, navigation: NavigationKind, widget: ClassEntry | undefined): void => {
    if (builds.has(id)) {
      const build = builds.get(id)!;
      if (widget && !build.route.widget) {
        build.route.widget = widget.name;
        build.route.widgetSource = widgetSource(widget);
      }
      return;
    }
    const member = resolver.enumMembers.get(id);
    ensureRoute(id, {
      kind: navigation === "overlay" ? "overlay" : "screen",
      framework: member ? "enum" : "widget",
      path: member ? resolver.memberPath(id) : undefined,
      widget: widget?.name,
      widgetSource: widgetSource(widget),
      source: member?.source,
    });
  };

  // --- Destination helpers: `void toDashboard() => context.go('/dashboard')` -------------------------------------
  // The navigation is written once, in a small method; the screen it leaves from is wherever that method is called.
  interface Destination {
    id: string;
    navigation: NavigationKind;
    guards: string[];
  }
  const attributionCache = new Map<CallFact, Attributed>();
  const attributionOf = (call: CallFact): Attributed => {
    let result = attributionCache.get(call);
    if (!result) {
      result = attribute(call);
      attributionCache.set(call, result);
    }
    return result;
  };
  const claimedByScreen = (call: CallFact): boolean => !["unresolved", "shared"].includes(attributionOf(call).attribution);
  /**
   * A function or method (not a widget's own) that navigates to a fixed route, wherever it is declared: a navigation
   * service, a `BuildContext` extension, or `showResult(context)` next to the page it opens. Its call sites are the
   * edges; the same name declared by two classes is two helpers, told apart by the receiver of each call.
   */
  interface DestinationHelper {
    key: string;
    name: string;
    owner?: string;
    file: string;
    /** Library (file or `part of` root) it is declared in; a private helper only applies inside it. */
    library: string;
    destinations: Destination[];
    /** A static method: only a call on its class reaches it. */
    isStatic?: boolean;
  }
  const destinationHelpers = new Map<string, Map<string, DestinationHelper>>();
  const forwardingDefinitions = new Set([...helperDefinitions.values()].flatMap((definitions) => [...definitions.keys()]));
  for (const call of allCalls) {
    const navigation = call.fn ? kindOf(call) : undefined;
    if (!call.fn || !navigation || navigation === "overlay" || forwardingDefinitions.has(definitionKey(call)) || !reusable(call)) {
      continue;
    }
    const references = [...call.positional, ...call.named.filter((item) => !DATA_ARGUMENTS.has(item.name)).map((item) => item.text)]
      .flatMap((text) => {
        const popped = navigation === "pop" ? readPopPredicate(text) : undefined;
        return popped && popped !== "unread" ? popped.targets.flatMap((target) => resolver.references(target, call.owner)) : resolver.references(text, call.owner);
      });
    if (!references.length) {
      continue;
    }
    const byName = destinationHelpers.get(call.fn.name) ?? new Map<string, DestinationHelper>();
    const key = definitionKey(call);
    const helper = byName.get(key) ?? {
      key, name: call.fn.name, owner: call.owner, file: call.source.path, library: partRoot.get(call.source.path) ?? call.source.path, destinations: [],
      ...(call.fn.isStatic ? { isStatic: true } : {}),
    };
    references.forEach((reference) => helper.destinations.push({ id: reference.id, navigation, guards: [...call.guards, ...(reference.guards ?? [])] }));
    byName.set(key, helper);
    destinationHelpers.set(call.fn.name, byName);
  }
  /**
   * Overlay helpers: what they show (a fixed widget, or whatever the caller hands them) and whether the caller gives
   * them something to do afterwards. Code a screen owns (its own class, its library) is that screen's own; a static
   * method of a widget (`ReasonSheet.show(context)`) is owned by no screen (see `attribute`), so it is a helper.
   */
  interface OverlayHelper {
    key: string;
    owner?: string;
    file: string;
    /** A static method: only a call on its class reaches it. */
    isStatic?: boolean;
    widget?: ClassEntry;
    /** Parameters through which a caller says what happens next, with their position in the signature. */
    callbacks: Array<{ name: string; index: number }>;
  }
  const overlayHelpers = new Map<string, Map<string, OverlayHelper>>();
  for (const call of overlayCalls) {
    const fn = call.fn;
    if (!fn || !reusable(call) || claimedByScreen(call)) {
      continue;
    }
    const byName = overlayHelpers.get(fn.name) ?? new Map<string, OverlayHelper>();
    const key = definitionKey(call);
    byName.set(key, {
      key,
      ...(fn.isStatic ? { isStatic: true } : {}),
      owner: call.owner,
      file: call.source.path,
      widget: byName.get(key)?.widget ?? classes.pageWidget(call.widgetArgs, call.source.path),
      callbacks: fn.params
        .map((name, index) => ({ name, index }))
        .filter(({ name, index }) => CALLBACK_PARAMETER.test(name) || CALLBACK_TYPE.test(fn.types[index] ?? "")),
    });
    overlayHelpers.set(fn.name, byName);
  }
  /**
   * Whether this call gives the overlay something to do afterwards. `showErrorDialog(message)` only informs;
   * `showConfirmDialog(onConfirm: ...)` is a step the user takes on the way somewhere.
   */
  const passesCallback = (call: CallFact, helper: OverlayHelper): boolean =>
    helper.callbacks.some((callback) => call.named.some((item) => item.name === callback.name) || call.positional[callback.index] !== undefined)
    || [...call.positional, ...call.named.map((item) => item.text)].some((text) => CLOSURE_ARGUMENT.test(text.trim()));
  const isOverlayBody = (call: CallFact): boolean => !!call.fn && !!overlayHelpers.get(call.fn.name)?.has(definitionKey(call));
  const isDestinationBody = (call: CallFact): boolean => !!call.fn && !!destinationHelpers.get(call.fn.name)?.has(definitionKey(call));
  /**
   * Which of the helpers named like the call it reaches. `bound` are those its receiver can be; `unknown` those
   * the receiver's type cannot rule out (a private helper outside its library never counts).
   */
  const bindings = <T extends { owner?: string; file: string; isStatic?: boolean }>(call: CallFact, definitions: Iterable<T>): { bound: T[]; unknown: T[] } => {
    const bound: T[] = [];
    const unknown: T[] = [];
    const library = partRoot.get(call.source.path) ?? call.source.path;
    for (const definition of definitions) {
      if (call.name.startsWith("_") && library !== (partRoot.get(definition.file) ?? definition.file)) {
        continue;
      }
      const binding = bindsToHelper(call, definition);
      // `Flushbar(...).show(context)` is not `ReasonSheet.show`: a static method is reached only through its class.
      if (definition.isStatic && binding !== "yes") {
        continue;
      }
      if (binding === "yes") {
        bound.push(definition);
      } else if (binding === "unknown") {
        unknown.push(definition);
      }
    }
    return { bound, unknown };
  };
  /** Bodies of destination helpers, drawn as their own edges only when no call site of the helper is found. */
  const helperBodies: Array<{ file: FileFacts; call: CallFact }> = [];
  /** Call sites found per helper definition. */
  const helperCallSites = new Map<string, number>();

  // --- Functions that return a route ---------------------------------------------------------------------------
  const routeFunctions = new Map<string, Array<{ file: string; owner?: string; returns: Array<{ text: string; guards: string[] }> }>>();
  for (const file of facts) {
    for (const fn of file.routeFunctions) {
      routeFunctions.set(fn.name, [...(routeFunctions.get(fn.name) ?? []), { file: file.path, owner: fn.owner, returns: fn.returns }]);
    }
  }
  /** The function of the project a name means where it is used: its own library's, else the one declaration of that name. */
  const routeFunctionFor = (name: string, file: string): { file: string; owner?: string; returns: Array<{ text: string; guards: string[] }> } | undefined => {
    const candidates = routeFunctions.get(name) ?? [];
    const library = partRoot.get(file) ?? file;
    const local = candidates.filter((candidate) => (partRoot.get(candidate.file) ?? candidate.file) === library);
    // A private name, or one declared several times, means the declaration of the caller's own library.
    return local.length === 1 ? local[0] : candidates.length === 1 && !name.startsWith("_") ? candidates[0] : undefined;
  };


  // --- Helpers that give each argument its own kind -------------------------------------------------------------
  // `popUntilThenPush(until, next)` pops back to its first argument and pushes its second.
  const parameterKinds = new Map<string, { positional: string[]; kinds: Map<string, NavigationKind> }>();
  for (const call of allCalls) {
    const kind = call.fn && helpers.has(call.fn.name) ? kindOfCall(call, helpers, extraCallees) : undefined;
    if (!call.fn || !kind || kind === "overlay") {
      continue;
    }
    for (const parameter of forwardedParameters(call, classes.enumNames, true, kind === "pop")) {
      const entry = parameterKinds.get(call.fn.name) ?? { positional: call.fn.positional ?? [], kinds: new Map<string, NavigationKind>() };
      if (!entry.kinds.has(parameter)) {
        entry.kinds.set(parameter, kind);
      }
      parameterKinds.set(call.fn.name, entry);
    }
  }
  /** The kind of navigation an argument of `call` takes part in: the call's own, unless its helper says otherwise for that parameter. */
  const kindOfArgument = (call: CallFact, navigation: NavigationKind, position: number | string): NavigationKind => {
    const mixed = parameterKinds.get(call.name);
    if (!mixed || new Set(mixed.kinds.values()).size < 2) {
      return navigation;
    }
    const parameter = typeof position === "number" ? mixed.positional[position] : position;
    return (parameter !== undefined ? mixed.kinds.get(parameter) : undefined) ?? navigation;
  };

  // --- Routes that reach the call as data ------------------------------------------------------------------------
  // `context.go(items[index].path)`, `context.push(appRoute.toPath)`: the route was written somewhere else, as an
  // argument of a constructor call, and travels to the navigating call in a field.
  const fieldFacts = new Map<string, Map<string, FieldFact>>();
  for (const file of facts) {
    for (const field of file.fields) {
      const key = field.owner ? `${file.path}::${field.owner}` : `${partRoot.get(file.path) ?? file.path}::`;
      const map = fieldFacts.get(key) ?? new Map<string, FieldFact>();
      if (!map.has(field.name) || field.constructed) {
        map.set(field.name, field);
      }
      fieldFacts.set(key, map);
    }
  }
  /** An object and the arguments it was constructed with. */
  interface DataValue extends ConstructedFact {
    entry?: ClassEntry;
    /** The constructor call, when it was found by searching the project for the class. */
    site?: CallFact;
  }
  const sameClass = (candidate: ClassEntry | undefined, entry: ClassEntry): boolean =>
    !!candidate && candidate.file === entry.file && candidate.name === entry.name;
  const constructorCallCache = new Map<string, Array<{ site: CallFact; namedConstructor?: string }>>();
  /** Every constructor call of a project class in the whole project: the unnamed one and its generative named ones. */
  const constructorCalls = (entry: ClassEntry): Array<{ site: CallFact; namedConstructor?: string }> => {
    const key = `${entry.file}::${entry.name}`;
    let found = constructorCallCache.get(key);
    if (!found) {
      const named = (entry.namedConstructors ?? []).map((item) => item.name);
      found = (loadNamedCalls ? loadNamedCalls(new Set([entry.name, ...named])) : [])
        .map((site) => {
          // `Tile(...)` / `const Tile(...)`; `Tile.small(...)`, written as a constructor or as a call on the class.
          if (site.callee === entry.name) {
            return { site };
          }
          const constructor = site.callee.startsWith(`${entry.name}.`) ? site.callee.slice(entry.name.length + 1) : undefined;
          return constructor && named.includes(constructor) ? { site, namedConstructor: constructor } : undefined;
        })
        .filter((item): item is { site: CallFact; namedConstructor?: string } => !!item && sameClass(classes.get(entry.name, item.site.source.path), entry));
      constructorCallCache.set(key, found);
    }
    return found;
  };
  const writtenObjects = (items: ConstructedFact[], file: string): DataValue[] =>
    items.map((item) => ({ ...item, entry: classes.get(item.className, file) }));
  /** An object built by a factory or a static method (`Item.fromJson(json)`): its fields cannot be read. */
  const unreadObject = (value: DataValue): boolean =>
    !!value.namedConstructor && !value.entry?.namedConstructors?.some((item) => item.name === value.namedConstructor);
  const listRead = (values: DataValue[], partial: boolean | undefined): { values: DataValue[]; partial: boolean } =>
    ({ values: values.filter((value) => !unreadObject(value)), partial: !!partial || values.some(unreadObject) });
  const projectObjects = (entry: ClassEntry): DataValue[] =>
    constructorCalls(entry).map(({ site, namedConstructor }) => ({
      className: entry.name, entry, positional: site.positional, named: site.named, guards: site.guards, source: site.source, site,
      ...(namedConstructor ? { namedConstructor } : {}),
    }));
  const hasField = (entry: ClassEntry, field: string): boolean =>
    !!fieldFacts.get(`${entry.file}::${entry.name}`)?.has(field) || !!entry.parameters?.some((parameter) => parameter.name === field);
  /**
   * What a constructor call gives the field: its named argument, its positional one, the value a named constructor's
   * initializer list sets, or the parameter's default. A named constructor the class does not declare as generative
   * (a factory, a static method) says nothing about the fields.
   */
  const argumentFor = (value: DataValue, field: string): string | undefined => {
    const constructor = value.namedConstructor ? value.entry?.namedConstructors?.find((item) => item.name === value.namedConstructor) : undefined;
    if (value.namedConstructor && !constructor) {
      return undefined;
    }
    const parameters = constructor ? constructor.parameters : value.entry?.parameters ?? [];
    const named = value.named.find((item) => item.name === field);
    if (named && (!constructor || parameters.some((parameter) => parameter.named && parameter.name === field))) {
      return named.text;
    }
    const index = parameters.filter((parameter) => !parameter.named).findIndex((parameter) => parameter.name === field);
    return (index >= 0 ? value.positional[index] : undefined)
      ?? constructor?.initializers.find((item) => item.field === field)?.value
      ?? parameters.find((parameter) => parameter.name === field)?.defaultValue;
  };
  /** The field, getter or top-level variable a bare name (or `widget.name`) means where the call is written. */
  const memberOf = (call: CallFact, name: string, onWidget: boolean | undefined): { holder?: ClassEntry; fact?: FieldFact; file: string } | undefined => {
    const { self, widget } = classes.selves(call.owner, call.source.path);
    for (const start of onWidget ? (widget ? [widget] : []) : self) {
      for (let entry: ClassEntry | undefined = start, depth = 0; entry && depth < 8; depth++) {
        const fact = fieldFacts.get(`${entry.file}::${entry.name}`)?.get(name);
        if (fact || entry.parameters?.some((parameter) => parameter.name === name)) {
          return { holder: entry, fact, file: entry.file };
        }
        entry = entry.superclass ? classes.get(entry.superclass, entry.file) : undefined;
      }
    }
    const library = partRoot.get(call.source.path) ?? call.source.path;
    const fact = onWidget ? undefined : fieldFacts.get(`${library}::`)?.get(name);
    return fact ? { fact, file: library } : undefined;
  };
  /** A value the scan can compare: a literal, or a constant such as `AppRoute.home` or `Kind.external`. */
  const COMPARABLE = /^(?:'[^'$]*'|"[^"$]*"|\d+(?:\.\d+)?|true|false|null|_*[A-Z][\w$]*(?:\.[\w$]+)+)$/;
  /**
   * Whether an object can be the one the call navigates with, given the conditions the call is under: a guard such
   * as `item.useGo`, `!(item.kind == Kind.web)` or `item.path != AppRoute.help` on the same object excludes the
   * objects constructed with another literal value for that field. What cannot be compared excludes nothing.
   */
  const passesGuards = (value: DataValue, receivers: string | string[], guards: string[]): boolean => {
    for (const guard of guards) {
      let text = guard.trim();
      let negated = false;
      const inner = /^!\(([\s\S]*)\)$/.exec(text)?.[1] ?? /^!([^=][\s\S]*)$/.exec(text)?.[1];
      if (inner !== undefined) {
        negated = true;
        text = inner.trim();
      }
      // `""` stands for the object's own fields read without a receiver (`if (enabled)` in the widget itself).
      const receiver = (Array.isArray(receivers) ? receivers : [receivers])
        .find((candidate) => candidate === "" ? /^[A-Za-z_$][\w$]*(?:\s*[!=]=|$)/.test(text) : !!candidate && text.startsWith(`${candidate}.`));
      if (receiver === undefined) {
        continue;
      }
      const tail = receiver ? text.slice(receiver.length + 1) : text;
      const comparison = /^([A-Za-z_$][\w$]*)\s*(==|!=)\s*(\S+)$/.exec(tail);
      const field = comparison ? comparison[1] : /^[A-Za-z_$][\w$]*$/.test(tail) ? tail : undefined;
      if (!field) {
        continue;
      }
      const expected = comparison ? comparison[3] : "true";
      const actual = argumentFor(value, field)?.replace(/^const\s+/, "").trim();
      const decidable = comparison ? actual !== undefined && COMPARABLE.test(actual) && COMPARABLE.test(expected) : actual === "true" || actual === "false";
      if (!decidable) {
        continue;
      }
      const holds = (actual === expected) !== (comparison?.[2] === "!=");
      if (holds === negated) {
        return false;
      }
    }
    return true;
  };
  /** How code written in a class reads that class's own fields: bare, through `this.`, or through `widget.` in its `State`. */
  const OWN_FIELDS = ["", "this", "widget"];

  /** What a data argument can be read from: the objects, the field that holds the route, and how to describe them. */
  interface DataRead {
    values: DataValue[];
    field: string;
    /** Members read off the route itself (`.toPath`). */
    rest: string[];
    /** `list`: objects written where the call can see them. `class`: every object of the class in the project. `site`: one edge per constructor call of the widget. */
    scope: "list" | "class" | "site";
    holder?: ClassEntry;
    partial?: boolean;
    /** The objects are the constructor calls of the class the call is written in: its own fields decide its guards. */
    own?: boolean;
  }
  const readData = (call: CallFact, argument: DataArgumentFact): DataRead | string | undefined => {
    const file = call.source.path;
    const [field, ...rest] = argument.members;
    const ofClass = (typeName: string | undefined, from: string): DataRead | undefined => {
      const entry = field && typeName ? classes.get(typeName, from) : undefined;
      return entry && hasField(entry, field) ? { values: projectObjects(entry), field, rest, scope: "class", holder: entry } : undefined;
    };
    /** The object's class is not known: say which classes of the project have such a field with routes in it. */
    const unknownClass = (): string | undefined => {
      if (!field) {
        return undefined;
      }
      const owners = [...fieldFacts].filter(([key, map]) => !key.endsWith("::") && map.has(field)).map(([key]) => key);
      const candidates = owners.length > 12 ? [] : owners.flatMap((key) => {
        const [ownerFile, ownerName] = key.split("::");
        const entry = classes.get(ownerName, ownerFile);
        const routes = entry && entry.file === ownerFile
          ? [...new Set(projectObjects(entry).flatMap((value) => resolver.references(argumentFor(value, field) ?? "", value.site?.owner).map((reference) => reference.id)))]
          : [];
        return routes.length ? [`${ownerName}.${field} (to ${routes.slice(0, 6).join(", ")}${routes.length > 6 ? ", …" : ""})`] : [];
      });
      return candidates.length
        ? `the class of \`${argument.receiver}\` is not known; it could be ${candidates.join(" or ")}`
        : undefined;
    };
    if (argument.origin === "constructed") {
      return field && argument.constructed?.length
        ? { ...listRead(writtenObjects(argument.constructed, file), argument.partial), field, rest, scope: "list" }
        : undefined;
    }
    if (argument.origin === "typed" || argument.origin === "parameter") {
      return ofClass(argument.type, file) ?? (argument.origin === "typed" ? unknownClass() : undefined);
    }
    if (argument.origin === "member") {
      const member = memberOf(call, argument.variable, argument.onWidget);
      if (!member) {
        return unknownClass();
      }
      if (field && member.fact?.constructed) {
        return { ...listRead(writtenObjects(member.fact.constructed, member.file), member.fact.partial), field, rest, scope: "list" };
      }
      const model = ofClass(argument.element ? member.fact?.elementType : member.fact?.type, member.file);
      if (model) {
        return model;
      }
      // The variable is the route itself: a constructor parameter of the class the call is written in.
      if (member.holder && !argument.element && argument.members.every((name) => PATH_ACCESSORS.has(name))) {
        // A widget that is a screen itself leaves from that screen wherever it is built; any other widget leaves
        // from the screen that builds it, which differs from one constructor call to the next.
        const perSite = classes.isWidget(member.holder.name, member.holder.file) && attributionOf(call).attribution !== "class";
        return { values: projectObjects(member.holder), field: argument.variable, rest: argument.members, scope: perSite ? "site" : "class", holder: member.holder, own: true };
      }
      return unknownClass();
    }
    return unknownClass();
  };

  /**
   * Draws the edges of a call whose destination is read from a variable. Returns `true` when it drew some, a reason
   * when it understood where the value comes from but found no route there, and `undefined` when it has nothing to say.
   */
  const drawDataArguments = (call: CallFact, kindOf: (argument: DataArgumentFact) => NavigationKind, attributed: Attributed): true | string | undefined => {
    let reason: string | undefined;
    let drawn = false;
    for (const argument of call.dataArgs ?? []) {
      if (argument.label && DATA_ARGUMENTS.has(argument.label)) {
        continue;
      }
      const read = readData(call, argument);
      if (read === undefined || typeof read === "string") {
        reason ??= read;
        continue;
      }
      const navigation = kindOf(argument);
      const names = [...new Set(read.values.map((value) => value.className))].join(" / ") || read.holder?.name || "?";
      const readable = read.rest.every((name) => PATH_ACCESSORS.has(name));
      // A guard on the object the route is read from, or (for a widget's own field) on another of its fields, rules out
      // the objects built with a value that fails it: `Tile(route: '/b', enabled: false)` under `if (enabled)`.
      const considered = read.values.filter((value) => passesGuards(value, read.own ? OWN_FIELDS : argument.receiver, call.guards));
      const resolved = considered.map((value) => ({
        value,
        references: readable ? resolver.references(argumentFor(value, read.field) ?? "", value.site?.owner ?? call.owner) : [],
      })).filter((item) => item.references.length);
      const counts = `${resolved.length} of ${considered.length}`;
      if (!resolved.length) {
        reason ??= read.scope === "list"
          ? `the ${read.field} of the ${names} objects written in \`${argument.variable}\` holds no readable route (${considered.length} of ${read.values.length} objects fit the conditions of the call)`
          : read.scope === "site"
            ? `\`${read.field}\` is a constructor parameter of ${names}; none of its ${read.values.length} constructor calls passes a readable route`
            : `the project gives ${names}.${read.field} no readable route (${read.values.length} constructor calls)`;
        continue;
      }
      drawn = true;
      if (read.scope === "site") {
        // One edge per place the widget is built: it leaves from the screen that builds it there.
        const detail: EdgeDetail = {
          certainty: "inferred",
          reason: `the destination is the ${read.field} this ${names} is built with (${counts} constructor calls pass a readable route); ${names} navigates at ${call.source.path}:${call.source.line}`,
        };
        for (const { value, references } of resolved) {
          const site = value.site!;
          for (const reference of references) {
            ensureTarget(reference.id, navigation, undefined);
            pushEdge(
              {
                callee: call.callee, owner: site.owner, trigger: call.trigger, source: site.source,
                guards: [...site.guards, ...call.guards, ...(reference.guards ?? [])].slice(0, MAX_EDGE_GUARDS),
              },
              reference.id, navigation, undefined, attribute(site), detail,
            );
          }
        }
        continue;
      }
      const detail: EdgeDetail = {
        certainty: "inferred",
        reason: read.scope === "list"
          ? `the destination is the ${read.field} of one of the ${names} objects written in \`${argument.variable}\` (${counts} hold a readable route${read.partial ? "; the list also has entries the scan cannot read" : ""}); which one is decided at runtime`
          : `the destination is one of the routes the project gives ${names}.${read.field} (${counts} constructor calls readable); which one is decided at runtime`,
      };
      // Several objects can hold the same route: one edge, under the conditions of any of them.
      const conditions = new Map<string, string[][]>();
      for (const { value, references } of resolved) {
        for (const reference of references) {
          conditions.set(reference.id, [...(conditions.get(reference.id) ?? []), [...value.guards, ...(reference.guards ?? [])]]);
        }
      }
      for (const [id, sets] of conditions) {
        const distinct = [...new Set(sets.map((set) => set.join(" && ")))];
        const extra = distinct.includes("") ? [] : distinct.length === 1 ? sets[0] : [distinct.map((item) => `(${item})`).join(" || ")];
        ensureTarget(id, navigation, undefined);
        pushEdge({ ...call, guards: [...call.guards, ...extra].slice(0, MAX_EDGE_GUARDS) }, id, navigation, undefined, attributed, detail);
      }
    }
    return drawn ? true : reason;
  };

  /** The shell a route belongs to: the shell itself, one of its tabs, or a route nested under a tab. */
  const shellOfRoute = (id: string): ShellBuild | undefined => {
    for (let current: string | undefined = id, depth = 0; current && depth < 12; depth++) {
      const route: TrailRoute | undefined = builds.get(current)?.route;
      const shellId = route?.tabs ? current : route?.shell;
      if (shellId) {
        return shellBuilds.find((shell) => shell.id === shellId);
      }
      current = route?.parent;
    }
    return undefined;
  };
  /** `shell.goBranch(2)`: a tab edge to that branch. With a variable index it is the bottom bar's own handler, read below. */
  const drawBranchCall = (call: CallFact): void => {
    const argument = (call.positional[0] ?? "").trim();
    const owner = call.owner ? classes.canonical(call.owner, call.source.path) : undefined;
    const written = shellBuilds.find((shell) => shell.widget !== undefined && shell.widget === owner);
    if (!/^\d+$/.test(argument)) {
      // In the shell's own page this is the bottom bar's handler, drawn as the tab edges between its branches.
      tally("tab", written ? "resolved" : "unresolved");
      if (!written) {
        reportUnresolved({
          callee: call.callee, expression: argument, source: call.source, owner: call.owner,
          reason: "goBranch with an index that is not a literal, outside the page of a shell route",
        });
      }
      return;
    }
    const index = Number(argument);
    const attributed = attributionOf(call);
    const own = written ? [written] : [...new Set(attributed.sources.map(shellOfRoute).filter((shell): shell is ShellBuild => !!shell))];
    const candidates = (own.length ? own : shellBuilds).filter((shell) => shell.tabs[index]);
    tally("tab", candidates.length ? "resolved" : "unresolved");
    if (!candidates.length) {
      reportUnresolved({
        callee: call.callee, expression: argument, source: call.source, owner: call.owner,
        reason: `no shell route with a branch ${index} was found`,
      });
      return;
    }
    const detail: EdgeDetail | undefined = candidates.length > 1
      ? { certainty: "ambiguous", reason: `${candidates.length} shell routes have a branch ${index} and nothing at the call says which one is meant` }
      : undefined;
    candidates.forEach((shell) => pushEdge(call, shell.tabs[index]!, "tab", undefined, attributed, detail));
  };

  const drawCall = (file: FileFacts, call: CallFact, asDefinition: boolean): void => {
    if (call.name === BRANCH_CALL) {
      drawBranchCall(call);
      return;
    }
    const navigation = kindOf(call);
    if (!navigation) {
      return;
    }
    // The body of a destination helper is a definition; its edges are drawn from the helper's call sites below.
    if (asDefinition && isDestinationBody(call)) {
      helperBodies.push({ file, call });
      return;
    }
    // Each argument with the kind of navigation it takes part in; a `popUntil` predicate stands for the routes it names.
    const routeArguments = [
      ...call.positional.map((text, index) => ({ text, written: text, navigation: kindOfArgument(call, navigation, index) })),
      ...call.named.filter((item) => !DATA_ARGUMENTS.has(item.name)).map((item) => ({ text: item.text, written: item.text, navigation: kindOfArgument(call, navigation, item.name) })),
    ].map((item) => {
      const predicate = item.navigation === "pop" ? readPopPredicate(item.text) : undefined;
      const targets = predicate && predicate !== "unread" ? predicate.targets : [item.text];
      return { ...item, text: targets.length === 1 ? targets[0] : item.text, targets, predicate };
    });
    const argumentTexts = routeArguments.map((item) => item.text);
    // Every branch of a ternary is a destination; a branch that cannot be read is listed, not dropped.
    const unreadBranches: Array<{ text: string; guards: string[] }> = [];
    const references = routeArguments.flatMap((item) => item.targets.flatMap((text) => {
      const read = resolver.branches(text, call.owner);
      unreadBranches.push(...read.unread);
      const detail = item.predicate && item.predicate !== "unread" ? item.predicate.detail : undefined;
      return read.refs.map((reference) => ({ ...reference, navigation: item.navigation, detail }));
    }));
    const enclosingRoute = declarationIdOf(file, call.declaration);
    const attributed = attributionOf(call);
    // Dialogs and sheets are drawn below, from every call that opens one.
    if (navigation === "overlay") {
      return;
    }
    const contentWidget = classes.pageWidget(call.widgetArgs, call.source.path);

    const style: Style = callKind(call)?.helper || extraCallees.has(call.name) ? "helper" : "router";
    // `push(destinationFor(order).toPath)`: the destination is whatever that function of the project returns.
    if (!references.length) {
      let drawn = false;
      for (const text of argumentTexts) {
        const name = /^(?:this\.|widget\.)?(_*[a-z][\w$]*)\s*\(/.exec(text.trim())?.[1];
        const chosen = name ? routeFunctionFor(name, call.source.path) : undefined;
        for (const returned of chosen?.returns ?? []) {
          for (const reference of resolver.references(returned.text, chosen!.owner)) {
            ensureTarget(reference.id, navigation, undefined);
            pushEdge(
              { ...call, guards: [...call.guards, ...returned.guards, ...(reference.guards ?? [])].slice(0, MAX_EDGE_GUARDS) },
              reference.id,
              navigation,
              undefined,
              attributed,
              { certainty: "inferred", reason: `the destination is what ${name}() returns (${chosen!.file})` },
            );
            drawn = true;
          }
        }
      }
      if (drawn) {
        tally(style, "resolved");
        return;
      }
    }
    if (references.length) {
      for (const reference of references) {
        if (enclosingRoute && reference.id === enclosingRoute) {
          continue;
        }
        ensureTarget(reference.id, reference.navigation, undefined);
        pushEdge(call, reference.id, reference.navigation, reference.guards, attributed, reference.detail);
      }
      tally(style, "resolved", unreadBranches.length > 0);
      for (const branch of unreadBranches) {
        reportUnresolved({
          callee: call.callee, expression: branch.text, source: call.source, owner: call.owner,
          reason: `when ${branch.guards.join(" && ")}, the destination is \`${branch.text}\`, which could not be read; the other branches are drawn`,
        });
      }
      return;
    }
    // `context.go(items[index].path)`, `context.push(appRoute.toPath)`: the route is read from a variable.
    const fromData = drawDataArguments(
      call,
      (argument) => routeArguments.find((item) => item.written === argument.text)?.navigation ?? navigation,
      attributed,
    );
    if (fromData === true) {
      tally(style, "resolved");
      return;
    }

    {
      // Typed / generated routes: `HomeRoute().go(context)`, `context.router.push(HomeRoute())`, `replaceAll([A(), B()])`, `beamTo(HomeLocation())`.
      const keyed = [...new Set([call.receiverConstructor, ...call.widgetArgs]
        .filter((name): name is string => !!name && routeKeys.has(name))
        .map((name) => routeKeys.get(name)!))];
      const reachable = keyed.filter((id) => id !== enclosingRoute);
      if (reachable.length) {
        reachable.forEach((id) => pushEdge(call, id, navigation, undefined, attributed));
        tally(style, "resolved");
        return;
      }
      // A page handed over directly: `Navigator.push(ctx, MaterialPageRoute(builder: (_) => X()))`, `Get.to(() => X())`.
      const destination = contentWidget;
      if (destination) {
        const known = routesByWidget.get(classes.keyOf(destination))?.[0];
        const id = known ?? widgetRouteId("widget", destination);
        if (!known) {
          ensureRoute(id, { kind: "screen", framework: "widget", widget: destination.name, widgetSource: widgetSource(destination) })
            .widgets.add(classes.keyOf(destination));
          indexWidgets();
          registerRouteDirs();
        }
        pushEdge(call, id, navigation, undefined, attributed);
        tally(style === "helper" ? "helper" : "imperative", "resolved");
        return;
      }
    }
    if (navigation === "pop" && !callKind(call)?.helper) {
      // A predicate or an argument that names a route it cannot read is listed. `popUntil((route) => route.isFirst)`
      // names none: it is read, and not drawn.
      const predicate = routeArguments.find((item) => item.predicate !== undefined);
      const named = predicate ?? (call.name === "popUntil" ? undefined : routeArguments.find((item) => !CONTEXT_RECEIVER.test(item.text.trim()) && !CLOSURE_ARGUMENT.test(item.text.trim())));
      if (!named && call.name === "popUntil" && routeArguments.some((item) => CLOSURE_ARGUMENT.test(item.written.trim()))) {
        tally(style, "notDrawn");
        return;
      }
      if (!named || forwardsParameter(call, classes.enumNames)) {
        return;
      }
      tally(style, "unresolved");
      reportUnresolved({
        callee: call.callee, expression: named.text, source: call.source, owner: call.owner,
        reason: fromData ?? (named.predicate === "unread"
          ? "the predicate reads the route name without naming a route it stops at"
          : "the route popped to could not be read"),
      });
      return;
    }
    if (forwardsParameter(call, classes.enumNames) || !(call.name in NAVIGATION_VERBS || helpers.has(call.name) || extraCallees.has(call.name))) {
      return;
    }
    // `push(x)` on something that is not seen to be a router is too common a name to list; `pushNamed` is not.
    if (GENERIC_VERBS.has(call.name) && !ROUTER_LIKE.test(call.callee)) {
      return;
    }
    tally(style, "unresolved");
    reportUnresolved({
      callee: call.callee,
      expression: argumentTexts[0] ?? "",
      source: call.source,
      owner: call.owner,
      ...(fromData ? { reason: fromData } : {}),
    });
  };

  for (const file of facts) {
    for (const call of [...file.calls, ...(lateCalls.get(file.path) ?? [])]) {
      drawCall(file, call, true);
    }

    // `redirect:` closures return a location instead of calling the router.
    for (const redirect of file.redirects) {
      const owningRoute = declarationIdOf(file, redirect.declaration);
      // A redirect goes where it returns. The locations it only compares against (`if (location == '/login')`)
      // are not destinations; when what it returns cannot be read, every route its text names is kept as a possibility.
      const unread: EdgeDetail = { certainty: "ambiguous", reason: "what the redirect returns could not be read; every route its text names is listed" };
      const targets: Array<{ id: string; guards: string[]; detail?: EdgeDetail }> = [];
      const unreadable: string[] = [];
      const expand = (text: string, guards: string[], detail: EdgeDetail | undefined, depth: number): void => {
        const read = resolver.branches(text);
        read.refs.forEach((reference) => targets.push({ id: reference.id, guards: [...guards, ...(reference.guards ?? [])], detail }));
        unreadable.push(...read.unread.map((branch) => branch.text));
        if (read.refs.length || read.unread.length || text.trim() === "null") {
          return;
        }
        // `redirect: _adminOnly`, `=> authGuard(context, state)`: where that function of the project returns.
        const name = /^(?:this\.)?(_*[a-z][\w$]*)\s*(?:\([\s\S]*\))?$/.exec(text.trim())?.[1];
        const chosen = name && depth < 3 ? routeFunctionFor(name, file.path) : undefined;
        if (chosen) {
          const through: EdgeDetail = { certainty: "inferred", reason: `the redirect goes where ${name}() returns (${chosen.file})` };
          chosen.returns.forEach((returned) => expand(returned.text, [...guards, ...returned.guards], through, depth + 1));
          return;
        }
        const scanned = resolver.scan(text);
        scanned.forEach((id) => targets.push({ id, guards, detail: unread }));
        if (!scanned.length) {
          unreadable.push(text);
        }
      };
      if (redirect.returns) {
        redirect.returns.forEach((returned) => expand(returned.text, returned.guards, undefined, 0));
      } else {
        expand(redirect.text, [], undefined, 0);
      }
      let drawn = 0;
      for (const target of targets) {
        if (target.id === owningRoute) {
          continue;
        }
        ensureTarget(target.id, "redirect", undefined);
        const sources = owningRoute ? [owningRoute] : [];
        drawn += pushEdge(
          { callee: "redirect", owner: undefined, trigger: { kind: "redirect", hint: "redirect" }, guards: target.guards, source: redirect.source },
          target.id,
          "redirect",
          undefined,
          { sources, attribution: owningRoute ? "class" : "unresolved", candidates: [] },
          target.detail,
        );
      }
      tally("redirect", drawn ? "resolved" : unreadable.length ? "unresolved" : "notDrawn", drawn > 0 && unreadable.length > 0);
      for (const text of unreadable) {
        reportUnresolved({
          callee: "redirect", expression: text, source: redirect.source,
          reason: "the redirect returns a location that could not be read",
        });
      }
    }
  }

  // --- Call sites of destination helpers ---------------------------------------------------------------------
  if (destinationHelpers.size && loadNamedCalls) {
    for (const call of loadNamedCalls(new Set(destinationHelpers.keys()))) {
      const definitions = destinationHelpers.get(call.name);
      if (!definitions || isDestinationBody(call)) {
        continue;
      }
      // `_parseState` exists in a hundred files; a private helper only applies inside the library that defines it.
      const { bound, unknown } = bindings(call, definitions.values());
      const nameOf = (helper: DestinationHelper): string => `${helper.owner && !helper.owner.startsWith("<") ? `${helper.owner}.` : ""}${call.name}`;
      let chosen: DestinationHelper | undefined;
      let detail: EdgeDetail | undefined;
      const sameDestinations = (helpers: DestinationHelper[]): boolean =>
        new Set(helpers.map((helper) => JSON.stringify(helper.destinations.map((item) => [item.id, item.navigation, item.guards])))).size === 1;
      if (bound.length === 1 || (bound.length > 1 && sameDestinations(bound))) {
        chosen = bound[0];
        detail = { certainty: "inferred", reason: `the destination is the one ${nameOf(chosen)} navigates to (${chosen.file})` };
      } else if (bound.length > 1) {
        // Two declarations the call can reach (the same extension in two files): the scan cannot tell which one runs.
        tally("helper", "unresolved");
        reportUnresolved({
          callee: call.callee,
          expression: call.positional[0] ?? "",
          source: call.source,
          owner: call.owner,
          reason: `could be ${bound.map((helper) => `${nameOf(helper)} (${helper.file}, to ${[...new Set(helper.destinations.map((item) => item.id))].join(", ")})`).join(" or ")}; nothing says which one the call reaches`,
        });
        continue;
      } else if (!bound.length && unknown.length) {
        const declared = declarationsNamed(call.name, unknown[0].file);
        if (unknown.length === 1 && declared === 1) {
          chosen = unknown[0];
          detail = {
            certainty: "ambiguous",
            reason: `the type of \`${call.receiver}\` is not known; bound to ${nameOf(chosen)} because it is the only declaration named ${call.name} in the project`,
          };
        } else {
          // Nothing says the receiver is the helper, and the name alone does not single it out: list the call, draw nothing.
          const candidates = unknown.map((helper) => `${nameOf(helper)} (to ${[...new Set(helper.destinations.map((item) => item.id))].join(", ")})`);
          tally("helper", "unresolved");
          reportUnresolved({
            callee: call.callee,
            expression: call.positional[0] ?? "",
            source: call.source,
            owner: call.owner,
            reason: `could be ${candidates.join(" or ")}, but the type of \`${call.receiver}\` is not known and ${declared} declarations in the project are named ${call.name}`,
          });
          continue;
        }
      }
      if (!chosen || !detail) {
        continue;
      }
      const attributed = attribute(call);
      tally("helper", "resolved");
      helperCallSites.set(chosen.key, (helperCallSites.get(chosen.key) ?? 0) + 1);
      for (const destination of chosen.destinations) {
        ensureTarget(destination.id, destination.navigation, undefined);
        pushEdge({ ...call, guards: [...call.guards, ...destination.guards] }, destination.id, destination.navigation, undefined, attributed, detail);
      }
    }
  }
  // --- Dialogs and sheets: the destination is what is shown ---------------------------------------------------
  /**
   * `showModalBottomSheet(builder: (_) => ...child: page)` in a class whose `page` is a `Widget` field: the sheet shows
   * what each constructor call of that class passes, and leaves from the screen that builds it there.
   */
  const drawShownField = (call: CallFact, attributed: Attributed): boolean => {
    let drawn = false;
    for (const written of call.contentNames ?? []) {
      const onWidget = written.startsWith("widget.");
      const name = onWidget ? written.slice("widget.".length) : written;
      const member = memberOf(call, name, onWidget);
      const holder = member?.holder;
      const type = member?.fact?.type;
      if (!holder || !type || !(type === "Widget" || classes.isWidget(type, member.file))) {
        continue;
      }
      // A call site that turns off what the call is guarded by (`SheetOpener(enabled: false)` under `if (enabled)`) opens nothing.
      const sites = projectObjects(holder).filter((value) => passesGuards(value, OWN_FIELDS, call.guards));
      const shownAt = sites
        .map((value) => ({ value, widget: classes.pageWidget(widgetNames(argumentFor(value, name) ?? ""), value.source.path) }))
        .filter((item): item is { value: DataValue; widget: ClassEntry } => !!item.widget);
      if (!shownAt.length) {
        continue;
      }
      const detail: EdgeDetail = {
        certainty: "inferred",
        reason: `the overlay shows the ${name} this ${holder.name} is built with (${shownAt.length} of ${sites.length} constructor calls pass a widget of the project); ${holder.name} opens it at ${call.source.path}:${call.source.line}`,
      };
      // A class that is a screen itself opens the sheet from that screen, wherever it is built.
      const own = attributed.attribution === "class";
      for (const { value, widget } of shownAt) {
        const site = value.site!;
        const id = routesByWidget.get(classes.keyOf(widget))?.[0] ?? widgetRouteId("overlay", widget);
        ensureTarget(id, "overlay", widget);
        pushEdge(
          own
            ? { ...call, guards: [...call.guards, ...site.guards].slice(0, MAX_EDGE_GUARDS) }
            : {
              callee: call.callee, owner: site.owner, source: site.source,
              trigger: site.trigger.kind !== "unknown" ? site.trigger : call.trigger,
              guards: [...site.guards, ...call.guards].slice(0, MAX_EDGE_GUARDS),
            },
          id, "overlay", undefined, own ? attributed : attribute(site), detail,
        );
      }
      drawn = true;
    }
    return drawn;
  };
  const overlayBodies: CallFact[] = [];
  const drawOverlay = (call: CallFact, asDefinition: boolean): void => {
    if (asDefinition && isOverlayBody(call)) {
      overlayBodies.push(call);
      return;
    }
    const definitions = overlayHelpers.get(call.name);
    let helper: OverlayHelper | undefined;
    let detail: EdgeDetail | undefined;
    if (definitions) {
      const { bound, unknown } = bindings(call, definitions.values());
      const nameOf = (item: OverlayHelper): string => `${item.owner && !item.owner.startsWith("<") ? `${item.owner}.` : ""}${call.name}`;
      const sameOverlay = (items: OverlayHelper[]): boolean =>
        new Set(items.map((item) => `${item.widget ? classes.keyOf(item.widget) : ""}|${item.callbacks.map((callback) => callback.name).join(",")}`)).size === 1;
      if (bound.length === 1 || (bound.length > 1 && sameOverlay(bound))) {
        helper = bound[0];
      } else if (bound.length > 1) {
        tally("overlay", "unresolved");
        reportUnresolved({
          callee: call.callee,
          expression: call.positional[0] ?? "",
          source: call.source,
          owner: call.owner,
          reason: `could be the overlay helper ${bound.map((item) => `${nameOf(item)} (${item.file})`).join(" or ")}; nothing says which one the call reaches`,
        });
        return;
      } else if (!bound.length && unknown.length) {
        const declared = declarationsNamed(call.name, unknown[0].file);
        if (unknown.length !== 1 || declared !== 1) {
          tally("overlay", "unresolved");
          reportUnresolved({
            callee: call.callee,
            expression: call.positional[0] ?? "",
            source: call.source,
            owner: call.owner,
            reason: `could be the overlay helper ${unknown.map(nameOf).join(" or ")}, but the type of \`${call.receiver}\` is not known and ${declared} declarations in the project are named ${call.name}`,
          });
          return;
        }
        helper = unknown[0];
        detail = {
          certainty: "ambiguous",
          reason: `the type of \`${call.receiver}\` is not known; bound to ${nameOf(helper)} because it is the only declaration named ${call.name} in the project`,
        };
      } else if (!(OVERLAY_VERBS.has(call.name) && acceptsCallee(call.name, call.callee))) {
        // Not the project's helper. Flutter's own `showDialog` of the same name is still an overlay.
        return;
      }
      if (helper) {
        helperCallSites.set(helper.key, (helperCallSites.get(helper.key) ?? 0) + 1);
      }
    }
    const helperName = `${helper?.owner && !helper.owner.startsWith("<") ? `${helper.owner}.` : ""}${call.name}`;
    const labels = [...call.positional, ...call.named.filter((item) => !DATA_ARGUMENTS.has(item.name)).map((item) => item.text)]
      .flatMap((text) => resolver.references(text, call.owner));
    const shown = helper?.widget ?? classes.pageWidget(call.widgetArgs, call.source.path);
    const attributed = attributionOf(call);
    if (!shown && !helper && drawShownField(call, attributed)) {
      tally("overlay", "resolved");
      return;
    }
    // `final sheet = wide ? FilterSheet() : SortSheet(); showModalBottomSheet(builder: (_) => sheet)`: each value of the local.
    const fromLocal = !shown && !helper
      ? (call.localContent ?? [])
        .map((item) => ({ widget: classes.pageWidget([item.widget], call.source.path), guards: item.guards }))
        .filter((item): item is { widget: ClassEntry; guards: string[] } => !!item.widget)
      : [];
    if (fromLocal.length) {
      for (const item of fromLocal) {
        const id = routesByWidget.get(classes.keyOf(item.widget))?.[0] ?? widgetRouteId("overlay", item.widget);
        ensureTarget(id, "overlay", item.widget);
        pushEdge(call, id, "overlay", item.guards, attributed, {
          certainty: "extracted",
          reason: `the overlay shows ${call.contentNames?.join(", ")}, a local initialised with ${item.widget.name}`,
        });
      }
      tally("overlay", "resolved");
      return;
    }
    const interactive = !!helper && passesCallback(call, helper);
    let id: string;
    if (shown) {
      if (helper?.widget) {
        if (!interactive) {
          tally("overlay", "notDrawn");
          return;
        }
        detail ??= { certainty: "inferred", reason: `the overlay is the one ${helperName} shows (${helper.file})` };
      }
      id = routesByWidget.get(classes.keyOf(shown))?.[0] ?? widgetRouteId("overlay", shown);
      ensureTarget(id, "overlay", shown);
    } else if (helper && interactive) {
      id = call.name.startsWith("_") ? `overlay:${call.name}@${partRoot.get(helper.file) ?? helper.file}` : `overlay:${call.name}`;
      ensureTarget(id, "overlay", undefined);
      detail ??= { certainty: "inferred", reason: `${helperName} shows no widget of the project (${helper.file}); the overlay is named after the helper` };
    } else if (labels.length) {
      // Nothing says what is shown: the route name is all there is.
      for (const label of labels) {
        ensureTarget(label.id, "overlay", undefined);
        pushEdge(call, label.id, "overlay", label.guards, attributed, detail);
      }
      tally("overlay", "resolved");
      return;
    } else {
      tally("overlay", "notDrawn");
      return;
    }
    // The route name a sheet is shown under is a label of what is shown, not a destination.
    const shownAs = labels.map((label) => label.id).filter((label) => label !== id);
    if (shownAs.length) {
      const route = builds.get(id)!.route;
      route.shownAs = [...new Set([...(route.shownAs ?? []), ...shownAs])].sort();
    }
    pushEdge(call, id, "overlay", undefined, attributed, detail);
    tally("overlay", "resolved");
  };
  overlayCalls.forEach((call) => drawOverlay(call, true));

  // A helper nobody is seen calling (a tear-off, a call the scan cannot bind) still navigates: draw it where it is written.
  for (const body of helperBodies) {
    if (!helperCallSites.get(definitionKey(body.call))) {
      drawCall(body.file, body.call, false);
    }
  }
  for (const body of overlayBodies) {
    if (!helperCallSites.get(definitionKey(body))) {
      drawOverlay(body, false);
    }
  }
  // Navigation written in a callback handed to a dialog or sheet happens through that overlay. Navigation written in
  // what a push hands to the page it opens (`extra: Model(onSuccess: ...)`, `Page(onDone: ...)`) runs on that page.
  // The innermost of these calls decides.
  {
    const moved: TrailEdge[] = [];
    const kept = new Set<string>();
    for (const edge of edges) {
      let carried = false;
      for (const position of enclosingCalls.get(edge) ?? []) {
        const via = overlayAt.get(sourceKey(position));
        if (via !== undefined) {
          if (via !== edge.to && via !== edge.from) {
            edge.via = via;
          }
          break;
        }
        const pages = pushedAt.get(sourceKey(position));
        if (pages) {
          const at = `${position.path}:${position.line}`;
          for (const page of pages) {
            if (page === edge.to) {
              continue;
            }
            const copy: TrailEdge = {
              ...edge,
              from: page,
              fromCandidates: [],
              attribution: "composition",
              certainty: edge.certainty === "ambiguous" ? "ambiguous" : "inferred",
              reason: `written in a callback handed to the push to ${page} at ${at}; it runs on ${page}`,
            };
            const key = `${copy.from}|${copy.to}|${sourceKey(copy.source)}|${copy.guards.join(" && ")}`;
            if (!kept.has(key)) {
              kept.add(key);
              moved.push(copy);
            }
          }
          carried = true;
          break;
        }
      }
      if (!carried) {
        moved.push(edge);
      }
    }
    edges.length = 0;
    edges.push(...moved);
  }

  // --- Bottom navigation: every tab of a StatefulShellRoute can be reached from every other tab ---------------
  for (const shell of shellBuilds) {
    // The bottom bar's handler is `goBranch(index)`. Where it is guarded by `index != 2`, tab 2 is not opened by
    // tapping it: something else happens first, and the edge to it is only a possibility.
    const diverted = new Map<number, string>();
    for (const call of allCalls) {
      const argument = (call.positional[0] ?? "").trim();
      if (call.name !== BRANCH_CALL || !shell.widget || !/^[A-Za-z_$][\w$]*$/.test(argument)
        || (call.owner ? classes.canonical(call.owner, call.source.path) : undefined) !== shell.widget) {
        continue;
      }
      const excludes = new RegExp(`^!\\(\\s*${argument}\\s*==\\s*(\\d+)\\s*\\)$|^${argument}\\s*!=\\s*(\\d+)$`);
      for (const guard of call.guards) {
        const match = excludes.exec(guard.trim());
        if (match) {
          diverted.set(Number(match[1] ?? match[2]), `the tab handler at ${call.source.path}:${call.source.line} calls goBranch(${argument}) only when ${guard}: tapping this tab does something else first`);
        }
      }
    }
    shell.tabs.forEach((to, index) => {
      for (const from of shell.tabs) {
        if (!to || !from || from === to) {
          continue;
        }
        const source = builds.get(to)?.route.source ?? shell.source;
        const reason = diverted.get(index);
        pushEdge(
          { callee: "StatefulShellRoute", owner: undefined, trigger: { kind: "user", hint: "bottom navigation" }, guards: [], source },
          to,
          "tab",
          undefined,
          { sources: [from], attribution: "class", candidates: [] },
          reason ? { certainty: "ambiguous", reason } : undefined,
        );
      }
    });
  }

  // --- Entry points ---------------------------------------------------------------------------------------
  const entry: string[] = [];
  for (const file of facts) {
    for (const item of file.entries) {
      if (item.kind === "location") {
        const id = resolver.single(item.text, item.owner);
        if (id && builds.has(id) && !entry.includes(id)) {
          entry.push(id);
        }
      } else {
        const name = /(?<![\w$.])(_*[A-Z][A-Za-z0-9_]*)\s*\(/.exec(item.text)?.[1];
        const widget = name ? classes.get(name, file.path) : undefined;
        const id = widget ? routesByWidget.get(classes.keyOf(widget))?.[0] : undefined;
        if (id && !entry.includes(id)) {
          entry.push(id);
        }
      }
    }
  }
  for (const id of entryIds) {
    if (builds.has(id) && !entry.includes(id)) {
      entry.push(id);
    }
  }
  for (const id of entry) {
    builds.get(id)!.route.initial = true;
  }

  // --- Assemble -------------------------------------------------------------------------------------------
  const routes = routeOrder.map((id) => builds.get(id)!.route);
  edges.sort((a, b) => a.source.path.localeCompare(b.source.path) || a.source.line - b.source.line || a.source.column - b.source.column);
  edges.forEach((edge, index) => {
    edge.id = `e${index + 1}`;
  });
  const withSource = edges.filter((edge) => edge.from !== null).length;

  // Say so when the project's router is not (fully) understood, instead of quietly reporting a thin graph.
  const foundFrameworks = new Set(routes.map((route) => route.framework));
  for (const router of routers) {
    if (router.support === "none") {
      diagnostics.push({ path: "pubspec.yaml", severity: "warning", message: `${router.package} is used but its routes are not read. ${router.note}` });
    } else if (router.package !== "get" && !foundFrameworks.has(frameworkOf(router.package) as TrailFramework)) {
      diagnostics.push({
        path: "pubspec.yaml",
        severity: "warning",
        message: `${router.package} is in pubspec.yaml but no routes declared with it were found. They may be built dynamically or live in generated code; the agent should read the router setup directly.`,
      });
    }
  }
  if (!routes.length) {
    diagnostics.push({
      path: "lib",
      severity: "warning",
      message: "No routes were found. The app may use a router the scan does not read; list its navigation methods in flutter-config-manager.trail.navigationCallees, or have the agent read the router setup.",
    });
  }
  for (const id of declaredBy.keys()) {
    const route = builds.get(id)?.route;
    tally("declared", route && (route.path || route.widget) ? "resolved" : "unresolved");
  }
  if (unresolvedTotal > unresolvedNavigation.length) {
    diagnostics.push({
      path: "lib",
      severity: "warning",
      message: `${unresolvedTotal - unresolvedNavigation.length} more navigation calls could not be resolved and are not listed (the list holds the first ${MAX_UNRESOLVED_REPORTED}); navigationStyles counts all of them.`,
    });
  }
  const screens = routes.filter((route) => route.kind === "screen").length;

  return {
    projectRoot,
    generatedAt: new Date().toISOString(),
    frameworks: [...frameworks].sort(),
    routers,
    routes,
    edges,
    entry,
    navigationHelpers: [
      ...[...helpers].map(([name, navigation]) => ({ name, navigation })),
      ...[...destinationHelpers]
        .filter(([name, definitions]) => !helpers.has(name) && [...definitions.values()].some((helper) => helper.destinations.length))
        .map(([name, definitions]) => ({ name, navigation: [...definitions.values()].find((helper) => helper.destinations.length)!.destinations[0].navigation })),
    ].sort((a, b) => a.name.localeCompare(b.name)),
    unresolvedNavigation,
    navigationStyles: STYLE_ORDER.map((style) => styles.get(style)).filter((usage): usage is NavigationStyleUsage => !!usage),
    totals: {
      routes: routes.length,
      screens,
      overlays: routes.length - screens,
      edges: edges.length,
      edgesWithSource: withSource,
      edgesWithoutSource: edges.length - withSource,
      unresolvedNavigation: unresolvedNavigation.length,
      filesScanned: facts.length,
    },
    diagnostics,
  };
}

export function weakestAttribution(values: Attribution[]): Attribution {
  return values.reduce<Attribution>((worst, value) => ATTRIBUTION_RANK[value] > ATTRIBUTION_RANK[worst] ? value : worst, "class");
}

export async function scanRouteGraph(rootPath: string, options: TrailScannerOptions = {}): Promise<TrailGraph> {
  const root = path.resolve(rootPath);
  const language: Language = await loadDartLanguage();
  const { files } = collectDartFiles(root, options.excludedGlobs ?? []);
  const diagnostics: TrailGraph["diagnostics"] = [];
  const facts: FileFacts[] = [];
  const packageName = readPackageName(root);
  for (const file of files) {
    try {
      const result = extractFileFacts(root, file, language, packageName);
      if (result.parseError) {
        diagnostics.push({
          path: normalizePath(path.relative(root, file)),
          severity: "warning",
          message: "The Dart parser reported syntax errors; routes and navigation calls from this file may be incomplete.",
        });
      }
      facts.push(result);
    } catch (error) {
      diagnostics.push({
        path: normalizePath(path.relative(root, file)),
        severity: "error",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const loadNamedCalls = (names: ReadonlySet<string>): CallFact[] =>
    files.flatMap((file) => {
      try {
        return extractNamedCalls(root, file, language, names);
      } catch {
        return [];
      }
    });
  return buildRouteGraph(root, facts, options, diagnostics, detectRouters(root), loadNamedCalls);
}
