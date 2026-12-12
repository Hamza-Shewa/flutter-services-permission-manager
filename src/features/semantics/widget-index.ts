import * as fs from "fs";
import * as path from "path";
import { Language, Node as SyntaxNode, Parser } from "web-tree-sitter";
import { invocationFromArguments, normalizePath, offsetPosition, stringValue, type Invocation } from "./dart-source.js";
import type {
  ContractParam,
  InteractiveFinding,
  InteractiveScannerOptions,
  Remediation,
  SemanticsContract,
  SharedWidgetSummary,
} from "./types.js";

/**
 * Project widget index: which project-owned widget classes exist, what their
 * constructors accept, and which definition every widget invocation resolves
 * to (through relative imports, `package:` imports and `export` barrels).
 *
 * It is a name + import-graph resolver, not the Dart analyzer: when a name
 * cannot be told apart it is reported as ambiguous instead of guessed.
 */

const WIDGET_BASES = new Set([
  "StatelessWidget", "StatefulWidget", "ConsumerWidget", "ConsumerStatefulWidget",
  "HookWidget", "HookConsumerWidget", "StatefulHookWidget",
]);
const STATE_BASES = new Set(["State", "ConsumerState", "HookConsumerState"]);
/** Superclasses that prove a class is not a widget, so its constructor calls are data, not controls. */
const NON_WIDGET_BASES = new Set([...STATE_BASES, "Equatable", "ChangeNotifier", "ValueNotifier", "Cubit", "Bloc", "Exception", "Error"]);

const IDENTIFIER_PARAM = /^(?:semantics?(?:Identifier|Id)|automationId|testId|identifier)$/i;
const LABEL_PARAM = /^(?:semantics?Label|tooltip)$/i;
const HINT_PARAM = /^semantics?Hint$/i;
const PREFIX_PARAM = /^(?:semantics?(?:Identifier|Id)?Prefix|identifierPrefix|automationPrefix)$/i;

/** Names a semantics parameter is matched with when the invoked widget cannot be resolved. */
export const DEFAULT_IDENTIFIER_ARGS = ["semanticsIdentifier", "semanticIdentifier", "semanticsId", "semanticId", "automationId", "testId"];
export const DEFAULT_LABEL_ARGS = ["semanticsLabel", "semanticLabel"];
export const DEFAULT_HINT_ARGS = ["semanticsHint", "semanticHint"];
export const DEFAULT_PREFIX_ARGS = ["semanticsIdentifierPrefix", "semanticIdentifierPrefix", "semanticsPrefix", "identifierPrefix"];

/** Directories (relative to lib/) whose controls are shared by design, even before they have many call sites. */
const DEFAULT_SHARED_DIRS = ["shared", "common", "components", "widgets", "core/widgets", "core/ui", "design_system", "ui_kit", "uikit"];
const VISIBLE_TEXT = /\b(?:Text|RichText|SelectableText|AutoSizeText)\s*(?:\.\s*\w+)?\s*\(|\b(?:labelText|hintText)\s*:/;

export interface ParamInfo {
  name: string;
  type?: string;
  required: boolean;
  nullable: boolean;
  hasDefault: boolean;
  /** Source text of the default value, when there is one. */
  defaultValue?: string;
}

export interface ConstructorInfo {
  /** Empty string for the default constructor. */
  name: string;
  params: ParamInfo[];
}

export interface WidgetDefinition {
  className: string;
  path: string;
  line: number;
  /** Class span plus the span of its State class, if any (offsets in this file). */
  spans: Array<{ start: number; end: number }>;
  constructors: ConstructorInfo[];
  contracts: Map<string, SemanticsContract>;
  contract: SemanticsContract;
  hasVisibleText: boolean;
  existingSemanticsLine?: number;
  /** The widget's own `Semantics` node sets a label, so callers do not have to supply one. */
  ownsLabel: boolean;
  /** Every constructor parameter that carries an identifier (`semanticsIdentifier`, `primarySemanticsIdentifier`). */
  identifierParams: string[];
}

interface ImportEdge {
  kind: "import" | "export";
  target?: string;
  /** A file of this project that could not be found (generated, excluded), so what it brings in is unknown. */
  unknownProjectFile: boolean;
  show?: Set<string>;
  hide?: Set<string>;
}

interface FileIndex {
  path: string;
  edges: ImportEdge[];
  definitions: WidgetDefinition[];
  /** Widget name -> number of invocations in this file. */
  invocationCounts: Map<string, number>;
  /** Every class declared in this file with the class it extends, widget or not. */
  classes: Array<{ name: string; base?: string; statics: string[] }>;
  /** The library file this one is a `part of`, when it names it by URI. */
  partOf?: string;
  /** Files this one includes with `part`. */
  parts: string[];
  /** True when names can reach this file in a way the index cannot follow, so a name may be guessed project-wide. */
  importsUnknown: boolean;
}

export interface WidgetResolution {
  definition?: WidgetDefinition;
  ambiguous: WidgetDefinition[];
  resolution?: "imports" | "unique-name";
}

export interface ProjectWidgetIndex {
  packageName?: string;
  definitions: WidgetDefinition[];
  resolve(fromPath: string, widgetType: string): WidgetResolution;
  /** True when every project class with this name is known not to be a widget (a model, a bloc, a State). */
  isNonWidgetClass(fromPath: string, name: string, callee?: string): boolean;
  ownerAt(filePath: string, offset: number): WidgetDefinition | undefined;
  callCounts: Map<WidgetDefinition, { calls: number; files: Set<string> }>;
}

function readPackageName(root: string): string | undefined {
  try {
    const pubspec = fs.readFileSync(path.join(root, "pubspec.yaml"), "utf8");
    return /^name:\s*([A-Za-z0-9_]+)/m.exec(pubspec)?.[1];
  } catch {
    return undefined;
  }
}

function unquote(value: string): string {
  return value.trim().replace(/^['"]|['"]$/g, "");
}

function combinatorNames(node: SyntaxNode, keyword: "show" | "hide"): Set<string> | undefined {
  const names = node.descendantsOfType("combinator")
    .filter((combinator) => combinator.text.trim().startsWith(keyword))
    .flatMap((combinator) => combinator.text.trim().slice(keyword.length).split(",").map((name) => name.trim()).filter(Boolean));
  return names.length ? new Set(names) : undefined;
}

function resolveImportTarget(uri: string, fromPath: string, packageName: string | undefined, known: Set<string>): string | undefined {
  if (uri.startsWith("dart:")) {
    return undefined;
  }
  let candidate: string;
  if (uri.startsWith("package:")) {
    const match = /^package:([^/]+)\/(.+)$/.exec(uri);
    if (!match || match[1] !== packageName) {
      return undefined;
    }
    candidate = `lib/${match[2]}`;
  } else {
    candidate = path.posix.normalize(path.posix.join(path.posix.dirname(fromPath), uri));
  }
  return known.has(candidate) ? candidate : undefined;
}

function baseOf(classNode: SyntaxNode): { base?: string; typeArg?: string } {
  const superclass = classNode.namedChildren.find((child) => child.type === "superclass");
  const match = superclass && /extends\s+([A-Za-z_$][\w$]*)(?:\s*<\s*([A-Za-z_$][\w$]*))?/.exec(superclass.text);
  return { base: match?.[1], typeArg: match?.[2] };
}

function paramInfo(node: SyntaxNode, source: string, fieldNullable: Map<string, boolean>, fieldType: Map<string, string>): ParamInfo | undefined {
  const bound = node.namedChildren.find((child) => child.type === "constructor_param" || child.type === "super_formal_parameter");
  const identifiers = (bound ?? node).namedChildren.filter((child) => child.type === "identifier");
  const name = identifiers[identifiers.length - 1]?.text;
  if (!name) {
    return undefined;
  }
  const text = node.text.trim();
  const before = source.slice(Math.max(0, node.startIndex - 24), node.startIndex);
  const required = /\brequired\s+(?:(?:covariant|final)\s+)?$/.test(before);
  const typed = !bound;
  // `this.flag` has the type of the field it sets.
  const type = typed ? text.slice(0, text.lastIndexOf(name)).trim() || undefined : fieldType.get(name);
  const nullable = typed ? !!type && type.endsWith("?") : fieldNullable.get(name) ?? false;
  const sibling = node.nextNamedSibling;
  const hasDefault = !!sibling && sibling.type !== "formal_parameter";
  return { name, type, required, nullable, hasDefault, defaultValue: hasDefault ? sibling.text : undefined };
}

function constructorsOf(classNode: SyntaxNode, className: string, source: string): ConstructorInfo[] {
  const body = classNode.namedChildren.find((child) => child.type === "class_body");
  if (!body) {
    return [];
  }
  const fieldNullable = new Map<string, boolean>();
  const fieldType = new Map<string, string>();
  for (const declaration of body.namedChildren.filter((child) => child.type === "declaration")) {
    const list = declaration.namedChildren.find((child) => child.type === "initialized_identifier_list");
    if (!list) {
      continue;
    }
    const header = declaration.text.slice(0, list.startIndex - declaration.startIndex);
    for (const item of list.namedChildren.filter((child) => child.type === "initialized_identifier")) {
      const fieldName = item.namedChildren.find((child) => child.type === "identifier")?.text;
      if (fieldName) {
        fieldNullable.set(fieldName, header.includes("?"));
        const declared = header.replace(/@[\w$.]+(?:\([^)]*\))?/g, " ").replace(/\b(?:final|late|static|const|covariant|var|external)\b/g, " ").trim();
        if (declared) {
          fieldType.set(fieldName, declared);
        }
      }
    }
  }
  const constructors: ConstructorInfo[] = [];
  const signatures = body.descendantsOfType(["constant_constructor_signature", "constructor_signature", "factory_constructor_signature"]);
  for (const signature of signatures) {
    const identifiers = signature.namedChildren.filter((child) => child.type === "identifier");
    if (identifiers[0]?.text !== className) {
      continue;
    }
    const list = signature.namedChildren.find((child) => child.type === "formal_parameter_list");
    const params = (list?.descendantsOfType("formal_parameter") ?? [])
      .map((node) => paramInfo(node, source, fieldNullable, fieldType))
      .filter((value): value is ParamInfo => !!value);
    constructors.push({ name: identifiers.length > 1 ? identifiers[1].text : "", params });
  }
  if (constructors.length === 0) {
    constructors.push({ name: "", params: [] });
  }
  return constructors;
}

function contractParam(param: ParamInfo): ContractParam {
  return { name: param.name, required: param.required, nullable: param.nullable };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whether `paramName` is handed to an invocation argument of the given semantic family. */
function isForwarded(paramName: string, invocations: Invocation[], family: RegExp): boolean {
  const usage = new RegExp(`\\b${escapeRegExp(paramName)}\\b`);
  return invocations.some((invocation) =>
    [...invocation.named.entries()].some(([argName, value]) => family.test(argName) && usage.test(value.text)));
}

/** Parameters that carry an identifier under a name of their own, such as `primarySemanticsIdentifier`. */
const OWN_IDENTIFIER_PARAM = /semantics?(?:Identifier|Id)$/i;

function contractFor(constructor: ConstructorInfo, invocations: Invocation[]): SemanticsContract {
  const prefix = constructor.params.find((param) => PREFIX_PARAM.test(param.name));
  const standard = constructor.params.find((param) => IDENTIFIER_PARAM.test(param.name));
  const own = standard || prefix ? [] : constructor.params.filter((param) => OWN_IDENTIFIER_PARAM.test(param.name));
  const identifier = standard ?? own[0];
  const label = constructor.params.find((param) => LABEL_PARAM.test(param.name));
  const hint = constructor.params.find((param) => HINT_PARAM.test(param.name));
  const identifierFamily = /^(?:identifier|semantics?(?:Identifier|Id)|automationId|testId)$/i;
  const prefixFamily = /^(?:identifier|semantics?(?:Identifier|Id)?Prefix|identifierPrefix|automationPrefix|semantics?(?:Identifier|Id))$/i;
  const forwardedStatus = (param: ParamInfo, family: RegExp) =>
    isForwarded(param.name, invocations, family) ? "complete" as const : "declaredNotForwarded" as const;
  const status = identifier
    ? forwardedStatus(identifier, identifierFamily)
    : prefix ? forwardedStatus(prefix, prefixFamily) : "missing" as const;
  return {
    identifier: identifier && contractParam(identifier),
    identifiers: own.length > 1 ? own.map(contractParam) : undefined,
    prefix: prefix && contractParam(prefix),
    label: label && contractParam(label),
    hint: hint && contractParam(hint),
    status,
  };
}

function parseFile(
  root: string,
  absolutePath: string,
  language: Language,
  packageName: string | undefined,
  known: Set<string>,
): FileIndex | undefined {
  const source = fs.readFileSync(absolutePath, "utf8");
  const relativePath = normalizePath(path.relative(root, absolutePath));
  const parser = new Parser();
  parser.setLanguage(language);
  const tree = parser.parse(source);
  if (!tree) {
    parser.delete();
    return undefined;
  }
  try {
    const edges: ImportEdge[] = tree.rootNode.descendantsOfType(["library_import", "library_export"]).map((node) => {
      const uri = unquote(node.descendantsOfType("uri")[0]?.text ?? "");
      const target = uri ? resolveImportTarget(uri, relativePath, packageName, known) : undefined;
      const otherPackage = /^package:([^/]+)\//.exec(uri);
      return {
        kind: node.type === "library_export" ? "export" : "import",
        target,
        unknownProjectFile: !!uri && !target && !uri.startsWith("dart:") &&
          !(otherPackage && packageName !== undefined && otherPackage[1] !== packageName),
        show: combinatorNames(node, "show"),
        hide: combinatorNames(node, "hide"),
      } satisfies ImportEdge;
    });

    const invocations = tree.rootNode.descendantsOfType("arguments")
      .map((node) => invocationFromArguments(node, source))
      .filter((value): value is Invocation => !!value);
    const invocationCounts = new Map<string, number>();
    for (const invocation of invocations) {
      invocationCounts.set(invocation.widgetType, (invocationCounts.get(invocation.widgetType) ?? 0) + 1);
    }

    const definitions: WidgetDefinition[] = [];
    const classes: FileIndex["classes"] = [];
    const states: Array<{ widget: string; start: number; end: number }> = [];
    for (const classNode of tree.rootNode.namedChildren.filter((node) => node.type === "class_definition")) {
      const className = classNode.namedChildren.find((child) => child.type === "identifier")?.text;
      if (!className) {
        continue;
      }
      const { base, typeArg } = baseOf(classNode);
      // `AppButtons.primary(...)` calls a static method, which may well build a widget; only constructors are data.
      const statics = [...classNode.text.matchAll(/\bstatic\s+[^;{}=(]*?\b([A-Za-z_$][\w$]*)\s*(?:<[^>()]*>)?\s*\(/g)].map((match) => match[1]);
      classes.push({ name: className, base, statics });
      if (base && STATE_BASES.has(base) && typeArg) {
        states.push({ widget: typeArg, start: classNode.startIndex, end: classNode.endIndex });
        continue;
      }
      if (!base || !WIDGET_BASES.has(base)) {
        continue;
      }
      const constructors = constructorsOf(classNode, className, source);
      definitions.push({
        className,
        path: relativePath,
        line: offsetPosition(source, classNode.startIndex).line,
        spans: [{ start: classNode.startIndex, end: classNode.endIndex }],
        constructors,
        contracts: new Map(),
        contract: { status: "missing" },
        hasVisibleText: false,
        ownsLabel: false,
        identifierParams: [...new Set(constructors.flatMap((constructor) => constructor.params)
          .filter((param) => IDENTIFIER_PARAM.test(param.name) || OWN_IDENTIFIER_PARAM.test(param.name)).map((param) => param.name))],
      });
    }

    for (const state of states) {
      const owner = definitions.find((definition) => definition.className === state.widget);
      if (owner) {
        owner.spans.push({ start: state.start, end: state.end });
      }
    }

    for (const definition of definitions) {
      const inside = invocations.filter((invocation) =>
        definition.spans.some((span) => invocation.startOffset >= span.start && invocation.endOffset <= span.end));
      for (const constructor of definition.constructors) {
        definition.contracts.set(constructor.name, contractFor(constructor, inside));
      }
      definition.contract = definition.contracts.get("") ?? [...definition.contracts.values()][0] ?? { status: "missing" };
      const spanSource = definition.spans.map((span) => source.slice(span.start, span.end)).join("\n");
      definition.hasVisibleText = VISIBLE_TEXT.test(spanSource);
      const semantics = inside.find((invocation) => invocation.widgetType === "Semantics");
      if (semantics) {
        definition.existingSemanticsLine = offsetPosition(source, semantics.startOffset).line;
        const label = semantics.named.get("label")?.text;
        definition.ownsLabel = !!label && label !== "null";
      }
    }

    const directiveTarget = (uri: string | undefined) => uri ? resolveImportTarget(uri, relativePath, packageName, known) : undefined;
    const partOf = directiveTarget(/^\s*part\s+of\s+(['"])([^'"]+)\1\s*;/m.exec(source)?.[2]);
    const parts = [...source.matchAll(/^\s*part\s+(['"])([^'"]+)\1\s*;/gm)]
      .map((match) => directiveTarget(match[2]))
      .filter((value): value is string => !!value);

    // `part of some.library;` names the library instead of its file, so its imports cannot be followed either.
    const importsUnknown = edges.some((edge) => edge.unknownProjectFile) || (/^\s*part\s+of\s+[\w.]+\s*;/m.test(source) && !partOf);
    return { path: relativePath, edges, definitions, invocationCounts, classes, partOf, parts, importsUnknown };
  } finally {
    tree.delete();
    parser.delete();
  }
}

export async function buildWidgetIndex(root: string, files: string[], language: Language): Promise<ProjectWidgetIndex> {
  const packageName = readPackageName(root);
  const known = new Set(files.map((file) => normalizePath(path.relative(root, file))));
  const fileIndexes = new Map<string, FileIndex>();
  for (const file of files) {
    try {
      const parsed = parseFile(root, file, language, packageName, known);
      if (parsed) {
        fileIndexes.set(parsed.path, parsed);
      }
    } catch {
      // A file that cannot be parsed simply contributes no definitions; the scanner reports the diagnostic.
    }
  }

  const definitions = [...fileIndexes.values()].flatMap((file) => file.definitions);
  const byName = new Map<string, WidgetDefinition[]>();
  for (const definition of definitions) {
    const list = byName.get(definition.className) ?? [];
    list.push(definition);
    byName.set(definition.className, list);
  }

  // A library is one file plus its `part` files: they share imports and see each other's private names.
  const libraryRoot = new Map<string, string>();
  for (const file of fileIndexes.values()) {
    if (file.partOf && fileIndexes.has(file.partOf)) {
      libraryRoot.set(file.path, file.partOf);
    }
    for (const part of file.parts) {
      if (!libraryRoot.has(part)) {
        libraryRoot.set(part, file.path);
      }
    }
  }
  const rootOf = (filePath: string) => libraryRoot.get(filePath) ?? filePath;
  const libraryMembers = new Map<string, FileIndex[]>();
  for (const file of fileIndexes.values()) {
    const members = libraryMembers.get(rootOf(file.path)) ?? [];
    members.push(file);
    libraryMembers.set(rootOf(file.path), members);
  }
  const libraryOf = (filePath: string): FileIndex[] => libraryMembers.get(rootOf(filePath)) ?? [];

  const classesByName = new Map<string, Array<{ path: string; base?: string; statics: string[] }>>();
  for (const file of fileIndexes.values()) {
    for (const declared of file.classes) {
      const list = classesByName.get(declared.name) ?? [];
      list.push({ path: file.path, base: declared.base, statics: declared.statics });
      classesByName.set(declared.name, list);
    }
  }
  const widgetLike = (name: string, seen: Set<string>): "yes" | "no" | "unknown" => {
    if (WIDGET_BASES.has(name)) {
      return "yes";
    }
    if (NON_WIDGET_BASES.has(name)) {
      return "no";
    }
    const declarations = classesByName.get(name);
    if (!declarations || seen.has(name)) {
      return "unknown";
    }
    const verdicts = declarations.map((declared) => declared.base ? widgetLike(declared.base, new Set([...seen, name])) : "no");
    return verdicts.every((verdict) => verdict === "no") ? "no" : verdicts.includes("yes") ? "yes" : "unknown";
  };
  const isNonWidgetClass = (fromPath: string, name: string, callee?: string): boolean => {
    const library = new Set(libraryOf(fromPath).map((file) => file.path));
    const declarations = (classesByName.get(name) ?? []).filter((declared) => !name.startsWith("_") || library.has(declared.path));
    const segments = (callee ?? name).split(".");
    const member = segments[segments.indexOf(name) + 1];
    if (member && declarations.some((declared) => declared.statics.includes(member))) {
      return false;
    }
    return declarations.length > 0 &&
      declarations.every((declared) => !declared.base || widgetLike(declared.base, new Set([name])) === "no");
  };

  const exportsCache = new Map<string, Map<string, WidgetDefinition[]>>();
  const exportsOf = (filePath: string, stack: Set<string> = new Set()): Map<string, WidgetDefinition[]> => {
    const cached = exportsCache.get(filePath);
    if (cached) {
      return cached;
    }
    const result = new Map<string, WidgetDefinition[]>();
    const library = libraryOf(filePath);
    if (!library.length || stack.has(filePath)) {
      return result;
    }
    stack.add(filePath);
    for (const definition of library.flatMap((file) => file.definitions).filter((item) => !item.className.startsWith("_"))) {
      result.set(definition.className, [definition]);
    }
    for (const edge of library.flatMap((file) => file.edges).filter((item) => item.kind === "export" && item.target)) {
      addFiltered(result, exportsOf(edge.target!, stack), edge);
    }
    stack.delete(filePath);
    exportsCache.set(filePath, result);
    return result;
  };

  const visibleCache = new Map<string, Map<string, WidgetDefinition[]>>();
  const visibleIn = (filePath: string): Map<string, WidgetDefinition[]> => {
    const cached = visibleCache.get(filePath);
    if (cached) {
      return cached;
    }
    const library = libraryOf(filePath);
    const result = new Map<string, WidgetDefinition[]>();
    for (const definition of library.flatMap((file) => file.definitions)) {
      result.set(definition.className, [definition]);
    }
    for (const edge of library.flatMap((file) => file.edges).filter((item) => item.kind === "import" && item.target)) {
      addFiltered(result, exportsOf(edge.target!), edge);
    }
    visibleCache.set(filePath, result);
    return result;
  };

  const resolutionCache = new Map<string, WidgetResolution>();
  const resolve = (fromPath: string, widgetType: string): WidgetResolution => {
    const key = `${fromPath}\u0000${widgetType}`;
    const cached = resolutionCache.get(key);
    if (cached) {
      return cached;
    }
    let result: WidgetResolution = { ambiguous: [] };
    const visible = visibleIn(fromPath).get(widgetType) ?? [];
    if (visible.length === 1) {
      result = { definition: visible[0], ambiguous: [], resolution: "imports" };
    } else if (visible.length > 1) {
      const local = visible.find((definition) => definition.path === fromPath);
      result = local
        ? { definition: local, ambiguous: [], resolution: "imports" }
        : { ambiguous: visible };
    } else if (!widgetType.startsWith("_") && libraryOf(fromPath).some((file) => file.importsUnknown)) {
      // A name is guessed from the whole project only where the imports cannot all be followed. Where they
      // can, a name that no import brings in belongs to a package, whatever project class shares it.
      // Only public names: a private name outside its library is another class.
      const candidates = byName.get(widgetType) ?? [];
      if (candidates.length === 1) {
        result = { definition: candidates[0], ambiguous: [], resolution: "unique-name" };
      } else if (candidates.length > 1) {
        result = { ambiguous: candidates };
      }
    }
    resolutionCache.set(key, result);
    return result;
  };

  const callCounts = new Map<WidgetDefinition, { calls: number; files: Set<string> }>();
  for (const file of fileIndexes.values()) {
    for (const [widgetType, count] of file.invocationCounts) {
      const { definition } = resolve(file.path, widgetType);
      if (!definition || definition.path === file.path) {
        continue;
      }
      const entry = callCounts.get(definition) ?? { calls: 0, files: new Set<string>() };
      entry.calls += count;
      entry.files.add(file.path);
      callCounts.set(definition, entry);
    }
  }

  return {
    packageName,
    definitions,
    resolve,
    isNonWidgetClass,
    ownerAt: (filePath, offset) => fileIndexes.get(filePath)?.definitions.find((definition) =>
      definition.spans.some((span) => offset >= span.start && offset <= span.end)),
    callCounts,
  };
}

function addFiltered(target: Map<string, WidgetDefinition[]>, source: Map<string, WidgetDefinition[]>, edge: ImportEdge): void {
  for (const [name, defs] of source) {
    if (edge.show && !edge.show.has(name)) {
      continue;
    }
    if (edge.hide?.has(name)) {
      continue;
    }
    const existing = target.get(name) ?? [];
    for (const definition of defs) {
      if (!existing.includes(definition)) {
        existing.push(definition);
      }
    }
    target.set(name, existing);
  }
}

// ---------------------------------------------------------------------------
// Post-scan analysis: shared classification, layers, summaries
// ---------------------------------------------------------------------------

const keyOf = (definition: { path: string; className: string }) => `${definition.path}#${definition.className}`;

/**
 * Findings that share one owning `Semantics` (platform alternatives such as `isIOS ? A() : B()`)
 * fill the same place in the tree, so together they are one interactive root.
 */
const slotOf = (finding: InteractiveFinding) => {
  // Several builds that hand on one and the same identifier parameter are variants of one control
  // (a `switch (variant)` over button styles): a widget would not put one identifier on two controls.
  // Not when they are built together: then one identifier is on two controls (`duplicateReason: "side-by-side"`).
  const delegated = /^(?:widget\.)?([A-Za-z_$][\w$]*)$/.exec(finding.semantics.identifierExpression?.trim() ?? "")?.[1];
  if (delegated && finding.duplicateReason !== "side-by-side") {
    return `identifier:${delegated}`;
  }
  return finding.semantics.wrapper ? `wrapper:${finding.semantics.wrapper.startOffset}` : `finding:${finding.source.startOffset}`;
};
/** True for an interpolated string that contains `param` and at least one more interpolated value. */
function extendsIdentifier(expression: string | undefined, param: string): boolean {
  if (!isStringLiteral(expression)) {
    return false;
  }
  const own = new RegExp(`\\$(?:\\{\\s*(?:widget\\.)?${escapeRegExp(param)}\\s*\\}|${escapeRegExp(param)}\\b)`, "g");
  const rest = expression!.replace(own, "");
  return rest !== expression && rest.includes("$");
}

/** A string literal, plain or interpolated, as opposed to a field or parameter that may be null. */
const isStringLiteral = (expression: string | undefined) => /^r?['"]/.test(expression?.trim() ?? "");
const slotCount = (findings: InteractiveFinding[]) => new Set(findings.map(slotOf)).size;

function inSharedDirectory(relativePath: string, dirs: string[]): boolean {
  const inLib = relativePath.replace(/^lib\//, "").toLowerCase();
  return dirs.some((dir) => {
    const prefix = dir.replace(/^\/+|\/+$/g, "").toLowerCase();
    return prefix.length > 0 && inLib.startsWith(`${prefix}/`);
  });
}

/**
 * Screens and pages are containers reached through navigation, never reusable controls.
 * `...View` only counts under a views/screens/pages directory, because `ErrorView` in a shared
 * folder is an ordinary widget.
 */
function isScreen(className: string, filePath: string): boolean {
  if (/(?:Screen|Page)$/.test(className)) {
    return true;
  }
  return /View$/.test(className) && /(?:^|\/)(?:views|screens|pages|routes)\//i.test(filePath);
}

export interface InteractiveWidgetKeys {
  /** Widgets with exactly one interactive root: fix the definition once. */
  controls: Set<string>;
  /** Reused widgets with several roots: each instance needs its own identifier prefix. */
  composites: Set<string>;
}

/**
 * Splits the project widgets that contain interactive roots:
 *  - controls have exactly one root (an SDK widget, or a single call to another control),
 *  - composites have several and are reused, so one required parameter is not enough:
 *    they take an identifier prefix and derive their inner identifiers from it,
 *  - screens and one-off widgets with several roots are neither; their controls just
 *    get literal identifiers (Phase 3, `wrap`).
 */
export function classifyInteractiveWidgets(
  findings: InteractiveFinding[],
  index: ProjectWidgetIndex,
  options: InteractiveScannerOptions,
  calls: WidgetCall[] = [],
): InteractiveWidgetKeys {
  const minCallSites = options.sharedWidgetMinCallSites ?? 2;
  const slots = new Map<string, Set<string>>();
  const rootsOf = new Map<string, InteractiveFinding[]>();
  for (const finding of findings) {
    if (finding.owner && !isScreen(finding.owner.className, finding.owner.path)) {
      const key = keyOf(finding.owner);
      slots.set(key, (slots.get(key) ?? new Set<string>()).add(slotOf(finding)));
      rootsOf.set(key, [...(rootsOf.get(key) ?? []), finding]);
    }
  }
  const controls = new Set<string>();
  const composites = new Set<string>();
  const byKey = new Map(index.definitions.map((definition) => [keyOf(definition), definition]));
  // Widgets without an identifier parameter that write the identifiers themselves: every control inside
  // has a literal, or is a call to another such widget.
  const selfIdentified = new Set<string>();
  const writes = (root: InteractiveFinding) => isStringLiteral(root.semantics.identifierExpression) ||
    (!!root.resolved && selfIdentified.has(keyOf(root.resolved)));
  const withoutContract = (key: string) => {
    const definition = byKey.get(key);
    return !!definition && !definition.contract.identifier && !definition.contract.prefix;
  };
  for (let changed = true; changed;) {
    changed = false;
    for (const [key, roots] of rootsOf) {
      if (!selfIdentified.has(key) && withoutContract(key) && roots.every(writes)) {
        selfIdentified.add(key);
        changed = true;
      }
    }
  }
  const writesIdentifiers = new Set([...rootsOf].filter(([key, roots]) => withoutContract(key) && roots.some(writes)).map(([key]) => key));
  // A widget holds several controls when it has them itself, or when it builds, as part of what it shows, a
  // widget that does and whose call is no finding (a dialog with a calendar and a private row of two buttons).
  // One with an identifier parameter is one control all the same: its author made it so.
  const reused = (key: string) => (index.callCounts.get(byKey.get(key)!)?.calls ?? 0) >= minCallSites;
  const holdsSeveral = new Set([...slots].filter(([key, owned]) => owned.size > 1 && (writesIdentifiers.has(key) || !reused(key))).map(([key]) => key));
  // Not through a call behind a flag or a comparison: whether that one is built depends on who asks.
  const builds = calls.filter((call) => call.built && !call.selective && call.requires.length === 0 &&
    !!call.from && call.from !== call.target && byKey.has(call.from));
  for (let changed = true; changed;) {
    changed = false;
    for (const call of builds) {
      if (!holdsSeveral.has(call.from!) && holdsSeveral.has(call.target) && (slots.get(call.from!)?.size ?? 0) <= 1 && withoutContract(call.from!)) {
        holdsSeveral.add(call.from!);
        changed = true;
      }
    }
  }
  for (const [key, owned] of slots) {
    const count = owned.size;
    if (count === 1 && !holdsSeveral.has(key)) {
      controls.add(key);
    } else {
      const definition = byKey.get(key);
      // A widget that already writes identifiers on its controls, without a parameter to build them from,
      // is a container: a control it forgot gets a literal too, and its call sites are not controls.
      const ownsIdentifiers = writesIdentifiers.has(key);
      if (definition && !ownsIdentifiers && (index.callCounts.get(definition)?.calls ?? 0) >= minCallSites) {
        composites.add(key);
      }
    }
  }
  return { controls, composites };
}

export interface InteractiveWidgetState {
  /** Widgets whose call sites are interactive findings: single controls and reused multi-control widgets. */
  controls: Set<string>;
  /** For a widget whose controls all depend on optional parameters: those parameters. */
  activators: Map<string, string[]>;
  /** Widgets with controls inside that are not controls themselves: pages, dialogs, one-off layouts. */
  containers: Set<string>;
}

/** The parameters that switch a widget's controls on, when every one of them depends on some. */
function activatorsOf(roots: InteractiveFinding[]): string[] | undefined {
  return roots.length > 0 && roots.every((root) => (root.activatedBy?.length ?? 0) > 0)
    ? [...new Set(roots.flatMap((root) => root.activatedBy!))].sort()
    : undefined;
}

/**
 * True when a call can leave the widget without its control: it has activators, and none of them is a
 * parameter every call must give a value (`required VoidCallback onPressed`; a required flag may still be false).
 */
function isOptionalControl(definition: WidgetDefinition, activators: string[] | undefined): boolean {
  if (!activators?.length) {
    return false;
  }
  const alwaysGiven = (name: string) => {
    const params = definition.constructors.map((constructor) => constructor.params.find((param) => param.name === name))
      .filter((param): param is ParamInfo => !!param);
    return params.length > 0 && params.every((param) => param.required && !param.nullable && !/^bool\b/.test(param.type ?? ""));
  };
  return !activators.some(alwaysGiven);
}

/** What one scan round learned about the project's widgets; the next round reads its call sites with it. */
export function interactiveWidgetState(
  findings: InteractiveFinding[],
  index: ProjectWidgetIndex,
  options: InteractiveScannerOptions,
  calls: WidgetCall[] = [],
): InteractiveWidgetState {
  const { controls, composites } = classifyInteractiveWidgets(findings, index, options, calls);
  const interactive = new Set([...controls, ...composites]);
  const rootsOf = new Map<string, InteractiveFinding[]>();
  for (const finding of findings) {
    if (finding.owner) {
      rootsOf.set(keyOf(finding.owner), [...(rootsOf.get(keyOf(finding.owner)) ?? []), finding]);
    }
  }
  const activators = new Map<string, string[]>();
  const containers = new Set<string>();
  for (const [key, roots] of rootsOf) {
    if (!interactive.has(key)) {
      containers.add(key);
      continue;
    }
    const names = activatorsOf(roots);
    if (names) {
      activators.set(key, names);
    }
  }
  return { controls: interactive, activators, containers };
}

/** Parameter names to suggest for widgets that do not have a contract yet. */
function suggestedNames(definition: WidgetDefinition): { identifier: string; label: string; hint: string } {
  return {
    identifier: definition.contract.identifier?.name ?? "semanticsIdentifier",
    label: definition.contract.label?.name ?? "semanticsLabel",
    hint: definition.contract.hint?.name ?? "semanticsHint",
  };
}

export function requiredCompositeParamsToAdd(definition: WidgetDefinition): string[] {
  const { prefix } = definition.contract;
  // One identifier parameter per control is a contract as good as a prefix.
  if (!prefix && definition.identifierParams.length > 1) {
    return [];
  }
  // The identifier it already takes names one control and is the prefix of the others: no second parameter.
  if (!prefix && definition.contract.identifier) {
    return [`derive the other identifiers from ${definition.contract.identifier.name}`];
  }
  if (!prefix) {
    return [`required String ${DEFAULT_PREFIX_ARGS[0]}`];
  }
  return prefix.required ? [] : [`make ${prefix.name} required`];
}

/**
 * `optionalControl`: the widget is a control only where a call switches it on (`activatedBy`). A call that
 * does not has nothing to name, so its identifier parameter stays optional, and a missing one is added so.
 */
export function requiredParamsToAdd(definition: WidgetDefinition, hasVisibleText: boolean, optionalControl = false): string[] {
  const names = suggestedNames(definition);
  const additions: string[] = [];
  const { identifier, label } = definition.contract;
  if (!identifier) {
    additions.push(optionalControl ? `String? ${names.identifier}` : `required String ${names.identifier}`);
  } else if (!identifier.required && !optionalControl) {
    additions.push(`make ${identifier.name} required`);
  }
  if (!hasVisibleText && !definition.ownsLabel) {
    // The plain variant of an optional control has nothing to name, so its label is optional like its identifier.
    if (!label) {
      additions.push(optionalControl ? `String? ${names.label}` : `required String ${names.label}`);
    } else if (!label.required && !optionalControl) {
      additions.push(`make ${label.name} required`);
    }
  }
  return additions;
}

/**
 * Fills in what only the whole scan can know (shared status, layers, propagated
 * visible text), fixes each finding's role, and returns the shared widget summaries.
 */
export function analyzeSharedWidgets(
  index: ProjectWidgetIndex,
  findings: InteractiveFinding[],
  options: InteractiveScannerOptions,
  calls: WidgetCall[] = [],
): { widgets: SharedWidgetSummary[]; composites: SharedWidgetSummary[] } {
  const minCallSites = options.sharedWidgetMinCallSites ?? 2;
  const dirs = options.sharedWidgetDirs?.length ? options.sharedWidgetDirs : DEFAULT_SHARED_DIRS;
  const definitionByKey = new Map(index.definitions.map((definition) => [keyOf(definition), definition]));

  const { controls, composites: compositeKeys } = classifyInteractiveWidgets(findings, index, options, calls);
  const ownedBy = new Map<string, InteractiveFinding[]>();
  for (const finding of findings) {
    if (finding.owner && controls.has(keyOf(finding.owner))) {
      const list = ownedBy.get(keyOf(finding.owner)) ?? [];
      list.push(finding);
      ownedBy.set(keyOf(finding.owner), list);
    }
  }

  const wrapsOf = (definition: WidgetDefinition): WidgetDefinition[] => {
    const wrapped = new Map<string, WidgetDefinition>();
    for (const finding of ownedBy.get(keyOf(definition)) ?? []) {
      if (finding.resolved) {
        const target = definitionByKey.get(keyOf({ path: finding.resolved.path, className: finding.resolved.className }));
        if (target && target !== definition) {
          wrapped.set(keyOf(target), target);
        }
      }
    }
    return [...wrapped.values()];
  };

  const layers = new Map<string, number>();
  const visibleText = new Map<string, boolean>();
  const visit = (definition: WidgetDefinition, stack: Set<string>): void => {
    const key = keyOf(definition);
    if (layers.has(key)) {
      return;
    }
    if (stack.has(key)) {
      layers.set(key, 0);
      visibleText.set(key, definition.hasVisibleText);
      return;
    }
    stack.add(key);
    let layer = 0;
    let text = definition.hasVisibleText;
    for (const wrapped of wrapsOf(definition)) {
      visit(wrapped, stack);
      layer = Math.max(layer, (layers.get(keyOf(wrapped)) ?? 0) + 1);
      text = text || (visibleText.get(keyOf(wrapped)) ?? false);
    }
    stack.delete(key);
    layers.set(key, layer);
    visibleText.set(key, text);
  };
  for (const definition of index.definitions) {
    if ((ownedBy.get(keyOf(definition)) ?? []).length > 0) {
      visit(definition, new Set());
    }
  }

  const sharedReason = new Map<string, "call-sites" | "directory">();
  for (const definition of index.definitions) {
    const key = keyOf(definition);
    if ((ownedBy.get(key) ?? []).length === 0) {
      continue;
    }
    const counts = index.callCounts.get(definition);
    if (counts && counts.calls >= minCallSites && counts.files.size >= 2) {
      sharedReason.set(key, "call-sites");
    } else if (inSharedDirectory(definition.path, dirs) && !definition.className.startsWith("_")) {
      // A private widget cannot be reused outside its library, so its folder alone does not make it shared.
      sharedReason.set(key, "directory");
    }
  }

  // Roles and identification first: the summaries below count what is still open after them.
  const sharedKeys = new Set(sharedReason.keys());
  for (const finding of findings) {
    if (finding.resolved) {
      const key = keyOf(finding.resolved);
      finding.resolved.shared = sharedKeys.has(key);
      finding.resolved.composite = compositeKeys.has(key);
      finding.resolved.layer = layers.get(key) ?? 0;
      finding.resolved.hasVisibleText = visibleText.get(key) ?? finding.resolved.hasVisibleText;
      finding.role = finding.resolved.shared ? "shared-call-site" : "local-call-site";
    } else if (finding.owner && sharedKeys.has(keyOf(finding.owner))) {
      finding.role = "shared-definition-root";
    } else if (finding.owner && compositeKeys.has(keyOf(finding.owner))) {
      finding.role = "composite-item";
    } else {
      finding.role = "sdk";
    }
    // A widget that shows the text it is given already names itself for assistive technology.
    if (finding.resolved && finding.accessibility === "uncertain" && finding.resolved.hasVisibleText && finding.resolved.passesText) {
      finding.accessibility = "ready";
    }
    // A shared widget's own root delegates its identifier to whoever builds it, which is the intended contract.
    if (finding.owner && finding.automation === "dynamic") {
      const owner = definitionByKey.get(keyOf(finding.owner));
      const prefix = owner?.contract.prefix?.name;
      const expression = finding.semantics.identifierExpression?.trim();
      const delegated = /^(?:widget\.)?([A-Za-z_$][\w$]*)$/.exec(expression ?? "")?.[1];
      if (delegated && owner?.identifierParams.includes(delegated)) {
        finding.automation = "present";
      } else if (prefix && expression && new RegExp(`\\$\\{?(?:widget\\.)?${escapeRegExp(prefix)}\\b`).test(expression)) {
        finding.automation = "present";
      }
    }
  }
  const rootsByOwner = new Map<string, InteractiveFinding[]>();
  for (const finding of findings) {
    if (finding.owner) {
      rootsByOwner.set(keyOf(finding.owner), [...(rootsByOwner.get(keyOf(finding.owner)) ?? []), finding]);
    }
  }
  // A control is built once per item also when the per-item construct is elsewhere: around a call of the
  // method it is written in, or around the call that builds its widget.
  const perItem = callsBuiltPerItem(calls, definitionByKey);
  for (const finding of findings) {
    const placement = sourceFacts.get(finding)?.placement;
    if (finding.repeatedBy || !placement?.built) {
      continue;
    }
    const ownerKey = finding.owner && keyOf(finding.owner);
    // An identifier the widget is given (handed on, or extended) is the business of its call sites, which are findings.
    const owner = ownerKey ? definitionByKey.get(ownerKey) : undefined;
    const given = [...(owner?.identifierParams ?? []), ...(owner?.contract.prefix ? [owner.contract.prefix.name] : [])];
    const expression = finding.semantics.identifierExpression ?? "";
    if (given.some((param) => new RegExp(`(?<![\\w.])${escapeRegExp(param)}(?![\\w$])`).test(expression))) {
      continue;
    }
    const via = placement.repeat?.line !== undefined ? { kind: placement.repeat.kind, path: finding.source.path, line: placement.repeat.line }
      : ownerKey && !placement.selective ? switchedOnPerItem(perItem.get(ownerKey), owner, placement.requires, finding.activatedBy) : undefined;
    if (!via) {
      continue;
    }
    finding.repeatedBy = via.kind;
    finding.repeatedAt = { path: via.path, line: via.line };
    if (finding.automation === "present" && stringValue(finding.semantics.identifierExpression) !== undefined) {
      finding.automation = "duplicate";
      finding.duplicateReason = "built-per-item";
    }
  }
  // A literal handed to a widget once per item is not shared when the widget adds something of the item
  // to it ('$semanticsIdentifier.${menu.title}').
  for (const finding of findings) {
    if (finding.duplicateReason !== "built-per-item" || !finding.semantics.viaWidgetContract || !finding.resolved) {
      continue;
    }
    const param = finding.resolved.contract.identifier?.name ?? finding.resolved.contract.prefix?.name;
    const roots = rootsByOwner.get(keyOf(finding.resolved)) ?? [];
    if (param && roots.length > 0 && roots.every((root) => extendsIdentifier(root.semantics.identifierExpression, param))) {
      finding.automation = "present";
      finding.duplicateReason = undefined;
    }
  }
  const identifiedInside = propagateIdentification(findings, controls, definitionByKey);

  const summaries: SharedWidgetSummary[] = [];
  for (const definition of index.definitions) {
    const key = keyOf(definition);
    const reason = sharedReason.get(key);
    if (!reason) {
      continue;
    }
    const counts = index.callCounts.get(definition);
    const roots = ownedBy.get(key) ?? [];
    const callSiteFindings = findings.filter((finding) =>
      finding.resolved && finding.resolved.path === definition.path && finding.resolved.className === definition.className &&
      finding.owner && keyOf(finding.owner) !== key);
    const text = visibleText.get(key) ?? definition.hasVisibleText;
    summaries.push({
      kind: "control",
      rootCount: slotCount(roots),
      className: definition.className,
      path: definition.path,
      line: definition.line,
      sharedReason: reason,
      layer: layers.get(key) ?? 0,
      callSites: counts?.calls ?? 0,
      callSiteFiles: counts?.files.size ?? 0,
      callSitesMissing: callSiteFindings.filter((finding) => finding.automation !== "present").length,
      contract: definition.contract,
      hasVisibleText: text,
      wraps: wrapsOf(definition).map((wrapped) => wrapped.className),
      interactiveRootLines: [...new Set(roots.map((finding) => finding.source.line))].sort((a, b) => a - b),
      existingSemanticsLine: definition.existingSemanticsLine,
      // A widget that writes its control's identifier itself needs no parameter for it, until two
      // instances end up on screen together.
      requiredParamsToAdd: identifiedInside.has(key) && !callSiteFindings.some((finding) => finding.automation === "duplicate")
        ? [] : requiredParamsToAdd(definition, text, isOptionalControl(definition, activatorsOf(roots))),
      identifiedInside: identifiedInside.has(key) || undefined,
      activatedBy: activatorsOf(roots),
    });
  }
  summaries.sort((left, right) => left.layer - right.layer || right.callSites - left.callSites || left.className.localeCompare(right.className));

  const compositeSummaries: SharedWidgetSummary[] = [];
  for (const definition of index.definitions) {
    const key = keyOf(definition);
    if (!compositeKeys.has(key)) {
      continue;
    }
    const counts = index.callCounts.get(definition);
    const roots = rootsByOwner.get(key) ?? [];
    compositeSummaries.push({
      kind: "composite",
      rootCount: slotCount(roots),
      className: definition.className,
      path: definition.path,
      line: definition.line,
      sharedReason: "call-sites",
      layer: 0,
      callSites: counts?.calls ?? 0,
      callSiteFiles: counts?.files.size ?? 0,
      callSitesMissing: findings.filter((finding) =>
        finding.resolved && finding.resolved.path === definition.path && finding.resolved.className === definition.className &&
        finding.owner && keyOf(finding.owner) !== key && finding.automation !== "present").length,
      contract: definition.contract,
      hasVisibleText: definition.hasVisibleText,
      wraps: [],
      interactiveRootLines: [...new Set(roots.map((finding) => finding.source.line))].sort((a, b) => a - b),
      existingSemanticsLine: definition.existingSemanticsLine,
      requiredParamsToAdd: requiredCompositeParamsToAdd(definition),
      activatedBy: activatorsOf(roots),
    });
  }
  compositeSummaries.sort((left, right) => right.callSites - left.callSites || left.className.localeCompare(right.className));

  for (const finding of findings) {
    finding.remediation = remediationFor(finding);
  }
  return { widgets: summaries, composites: compositeSummaries };
}

/** What the scanner reads from the source around a finding for the analysis after the scan. */
export interface SourceFacts {
  /**
   * For a call to a project widget: the other such calls that are built together with it (same list or
   * argument list, nothing conditional in between).
   */
  builtWith: InteractiveFinding[];
  /** `builtWith`, and the calls that are there whenever this one is built or the other way round (one of the two under an `if`). */
  meets: InteractiveFinding[];
  /** The named arguments of the invocation as written, whitespace collapsed. */
  named: Map<string, string>;
  /** How many positional arguments the invocation passes. */
  positional: number;
  /** Whether the finding is part of what its widget shows, and a per-item construct around a call of the method it is written in. */
  placement: { built: boolean; selective: boolean; requires: ParamRequirement[]; repeat?: { kind: NonNullable<InteractiveFinding["repeatedBy"]>; line?: number } };
  /**
   * For a control inside a project widget whose identifier is an interpolated string: the constructor
   * parameters of that widget it is built from. Undefined when it uses anything else (state, a local, a call).
   */
  identifierInputs?: string[];
}

/** A parameter of a widget that has to be on, or off, for something inside the widget to be built. */
export interface ParamRequirement {
  param: string;
  on: boolean;
}

/** One call to a project widget, whether or not it is a finding. */
export interface WidgetCall {
  /** `path#ClassName` of the widget that is built, and of the widget the call is written in. */
  target: string;
  from?: string;
  path: string;
  line: number;
  /** True when the call is part of what the widget it is written in shows (not something a handler opens). */
  built: boolean;
  /** True when the widget it is written in builds it for some instances only, by a comparison of one of its parameters. */
  selective: boolean;
  /** The per-item construct the call stands in, and the line it is at. */
  repeat?: { kind: NonNullable<InteractiveFinding["repeatedBy"]>; line: number };
  /** The named constructor that is called; empty for the default one. */
  constructorName: string;
  /** The named arguments as written. */
  named: Record<string, string>;
  /** What the widget the call is written in must be given for the call to be built (`if (showMenu) Menu()`, `if (!compact) Label()`). */
  requires: ParamRequirement[];
}

type RepeatSite = { kind: NonNullable<InteractiveFinding["repeatedBy"]>; path: string; line: number };

/** Widgets that are shown on their own, whatever builds them: never part of a list row. */
const SHOWN_ALONE = /(?:Dialog|Sheet)$/;

/**
 * The calls that build a widget once per item, by widget, each with the per-item construct behind it: calls
 * that stand in such a construct, and calls in a widget that is itself built per item, as part of what it
 * shows. A call behind a flag of its widget counts only when a per-item call of that widget sets the flag so.
 */
function callsBuiltPerItem(calls: WidgetCall[], definitionByKey: Map<string, WidgetDefinition>): Map<string, Array<{ call: WidgetCall; site: RepeatSite }>> {
  const perItem = new Map<string, Array<{ call: WidgetCall; site: RepeatSite }>>();
  const pending = new Set(calls.filter((call) => {
    const [filePath, className] = call.target.split("#");
    return call.built && call.target !== call.from && !isScreen(className, filePath) && !SHOWN_ALONE.test(className);
  }));
  for (let changed = true; changed;) {
    changed = false;
    for (const call of pending) {
      const site = call.repeat ? { kind: call.repeat.kind, path: call.path, line: call.repeat.line }
        : call.from && !call.selective ? switchedOnPerItem(perItem.get(call.from), definitionByKey.get(call.from), call.requires) : undefined;
      if (site) {
        perItem.set(call.target, [...(perItem.get(call.target) ?? []), { call, site }]);
        pending.delete(call);
        changed = true;
      }
    }
  }
  return perItem;
}

/**
 * Whether a call switches a parameter of the widget on, as far as the source tells: a literal `false` or
 * `null` is off, a comparison or a flag passed as a variable is unknown, and a parameter that is left out has
 * its default. Unknown too when the constructor does not take the parameter, or takes it by position.
 */
function parameterState(call: WidgetCall, definition: WidgetDefinition | undefined, param: string): "on" | "off" | "unknown" {
  const info = definition?.constructors.find((constructor) => constructor.name === call.constructorName)?.params.find((item) => item.name === param);
  if (!info) {
    return "unknown";
  }
  const isOff = (value: string | undefined) => /^(?:false|null)$/.test(value?.trim() ?? "");
  const flag = info.hasDefault && /^(?:true|false)$/.test(info.defaultValue?.trim() ?? "");
  const value = call.named[param];
  if (value === undefined) {
    if (info.hasDefault) {
      return isOff(info.defaultValue) ? "off" : "on";
    }
    return info.nullable && !info.required ? "off" : "unknown";
  }
  if (isOff(value)) {
    return "off";
  }
  if (value === "true") {
    return "on";
  }
  return flag || /==|!=|\?|&&|\|\|/.test(value) ? "unknown" : "on";
}

/**
 * The per-item construct behind one of the calls that build a widget per item and switch on what is asked
 * for: every parameter in `requires` as it says, and one of `anyOf` (the handlers a control forwards).
 */
function switchedOnPerItem(
  builds: Array<{ call: WidgetCall; site: RepeatSite }> | undefined,
  definition: WidgetDefinition | undefined,
  requires: ParamRequirement[],
  anyOf: string[] = [],
): RepeatSite | undefined {
  return builds?.find(({ call }) =>
    requires.every((need) => parameterState(call, definition, need.param) === (need.on ? "on" : "off")) &&
    (anyOf.length === 0 || anyOf.some((param) => parameterState(call, definition, param) === "on")))?.site;
}

/** Filled by the scanner, read after the scan; kept off the finding because it is of no use in the result. */
export const sourceFacts = new WeakMap<InteractiveFinding, SourceFacts>();

const NOT_A_NAME = new Set(["true", "false", "null", "this", "is", "as", "const", "new"]);

/**
 * The constructor parameters an interpolated identifier is built from (`'cards.${operation.name}'` -> `operation`),
 * or undefined when the expression is no interpolated string or reads anything that is not such a parameter.
 * In a State class only `widget.name` is the parameter: a bare name is a member of the state.
 */
export function identifierInputs(expression: string | undefined, params: string[], inState: boolean): string[] | undefined {
  const text = expression?.trim() ?? "";
  if (!isStringLiteral(text) || text.startsWith("r")) {
    return undefined;
  }
  const found = new Set<string>();
  const take = (name: string, viaWidget: boolean) => params.includes(name) && (viaWidget || !inState) ? !!found.add(name) : false;
  for (const match of text.matchAll(/\\\$|\$\{([^{}]*)\}|\$([A-Za-z_]\w*)|\$\{/g)) {
    if (match[0] === "\\$") {
      continue;
    }
    if (match[2] !== undefined) {
      if (!take(match[2], false)) {
        return undefined;
      }
      continue;
    }
    // Nested braces, or a string inside the interpolation: not read.
    if (match[1] === undefined || /['"]/.test(match[1])) {
      return undefined;
    }
    for (const head of match[1].matchAll(/(?<![\w$.])(widget\s*\.\s*|this\s*\.\s*)?([A-Za-z_$][\w$]*)/g)) {
      if (!head[1] && NOT_A_NAME.has(head[2])) {
        continue;
      }
      if (!take(head[2], /^widget/.test(head[1] ?? ""))) {
        return undefined;
      }
    }
  }
  return found.size > 0 ? [...found] : undefined;
}

/** An argument whose value is the same wherever it is written in one scope: a name, a member, a literal. No call. */
const PLAIN_VALUE = /^[\w$.!?'" -]+$/;

/** True when two calls of one widget pass the same plain value for each of `params`, as far as the source can tell. */
function sameInputs(left: SourceFacts | undefined, right: SourceFacts | undefined, params: string[]): boolean {
  if (!left || !right) {
    return false;
  }
  return params.every((param) => {
    const value = left.named.get(param);
    if (value === undefined) {
      // Left out by both: the default, unless the parameter is positional and the value is among those.
      return !right.named.has(param) && left.positional === 0 && right.positional === 0;
    }
    return value === right.named.get(param) && PLAIN_VALUE.test(value);
  });
}

/**
 * An identifier covers a whole single-control widget, wherever it is written:
 *  - when every call site of the widget is wrapped in an identified `Semantics`, the control inside it is identified,
 *  - when the widget writes the identifier of its control itself, every call site is identified. If that
 *    identifier is one literal, call sites that put several instances on screen together (side by side, or
 *    one per list item) share it and are duplicates.
 * Widgets with a semantics parameter are left alone: there the contract says where the identifier comes from.
 * Returns the widgets of the second kind.
 */
function propagateIdentification(
  findings: InteractiveFinding[],
  controls: Set<string>,
  definitionByKey: Map<string, WidgetDefinition>,
): Set<string> {
  const rootsOf = new Map<string, InteractiveFinding[]>();
  const callsOf = new Map<string, InteractiveFinding[]>();
  const push = (map: Map<string, InteractiveFinding[]>, key: string, finding: InteractiveFinding) => {
    map.set(key, [...(map.get(key) ?? []), finding]);
  };
  for (const finding of findings) {
    const ownerKey = finding.owner ? keyOf(finding.owner) : undefined;
    if (ownerKey && controls.has(ownerKey)) {
      push(rootsOf, ownerKey, finding);
    }
    if (finding.resolved && keyOf(finding.resolved) !== ownerKey && controls.has(keyOf(finding.resolved))) {
      push(callsOf, keyOf(finding.resolved), finding);
    }
  }
  // A wrapper whose literal is shared by several rows still identifies the control: the claim is at the call site.
  const identifiedFromOutside = (finding: InteractiveFinding) => (finding.automation === "present" || finding.automation === "duplicate") &&
    ((!!finding.semantics.wrapper && !finding.semantics.viaWidgetContract) || finding.semantics.identifiedBy === "call-sites");
  // Written inside the widget as a string literal, plain or interpolated. An identifier that is a bare
  // expression (a field, a parameter under an unknown name) may be null at this call site, so it does not count.
  const identifiedInside = (finding: InteractiveFinding) => finding.semantics.identifiedBy === "definition" ||
    (finding.automation !== "missing" && isStringLiteral(finding.semantics.identifierExpression));
  const selfIdentified = new Set<string>();
  /** Widgets whose identifier is the same literal for every instance, and that literal. */
  const oneLiteral = new Map<string, string>();
  const literalOf = (root: InteractiveFinding) => stringValue(root.semantics.identifierExpression) ??
    (root.semantics.identifiedBy === "definition" && root.resolved ? oneLiteral.get(keyOf(root.resolved)) : undefined);
  const sameForEveryInstance = (root: InteractiveFinding) => literalOf(root) !== undefined;

  for (let round = 0, changed = true; changed && round < 8; round++) {
    changed = false;
    for (const key of controls) {
      const contract = definitionByKey.get(key)?.contract;
      const roots = rootsOf.get(key) ?? [];
      const calls = callsOf.get(key) ?? [];
      if (!contract || contract.identifier || contract.prefix || roots.length === 0) {
        continue;
      }
      if (calls.length > 0 && calls.every(identifiedFromOutside)) {
        for (const root of roots.filter((item) => item.automation === "missing")) {
          root.automation = "present";
          root.semantics.identifiedBy = "call-sites";
          changed = true;
        }
      } else if (roots.every(identifiedInside)) {
        changed = changed || !selfIdentified.has(key);
        selfIdentified.add(key);
        const shared = roots.every(sameForEveryInstance);
        if (shared) {
          oneLiteral.set(key, literalOf(roots[0])!);
        }
        for (const call of calls.filter((item) => item.automation === "missing")) {
          call.semantics.identifiedBy = "definition";
          if (shared && (call.repeatedBy || call.sideBySide)) {
            call.automation = "duplicate";
            call.duplicateReason = call.repeatedBy ? "built-per-item" : "side-by-side";
          } else {
            call.automation = "present";
          }
          changed = true;
        }
      }
    }
  }
  // Two different wrappers of one self-identifying widget, built together, export its one literal twice.
  for (const calls of callsOf.values()) {
    for (const call of calls.filter((item) => item.automation === "present" && item.semantics.identifiedBy === "definition")) {
      const literal = literalOf(call);
      if (literal !== undefined && (sourceFacts.get(call)?.builtWith ?? []).some((other) => other.semantics.identifiedBy === "definition" && literalOf(other) === literal)) {
        call.automation = "duplicate";
        call.duplicateReason = "side-by-side";
      }
    }
  }
  // An identifier built from the widget's parameters ('cards.${operation.name}') is the same on two calls that
  // meet on screen and pass the same values for those parameters.
  for (const [key, calls] of callsOf) {
    const roots = rootsOf.get(key) ?? [];
    const inputs = roots.map((root) => sourceFacts.get(root)?.identifierInputs);
    if (!selfIdentified.has(key) || roots.length === 0 || inputs.some((names) => !names)) {
      continue;
    }
    const params = [...new Set(inputs.flatMap((names) => names!))];
    const identified = calls.filter((item) => item.automation === "present" && item.semantics.identifiedBy === "definition");
    const twins = identified.filter((call) => (sourceFacts.get(call)?.meets ?? []).some((other) => identified.includes(other) &&
      sameInputs(sourceFacts.get(call), sourceFacts.get(other), params)));
    for (const call of twins) {
      call.automation = "duplicate";
      call.duplicateReason = "side-by-side";
    }
  }
  return selfIdentified;
}

/** SDK widgets that carry their own accessible name in a `tooltip` argument. */
const TOOLTIP_WIDGETS = new Set(["IconButton", "FloatingActionButton", "PopupMenuButton"]);

/** The concrete way to fix one finding, decided from what is known about the control and its widget. */
export function remediationFor(finding: InteractiveFinding): Remediation {
  if (finding.opaqueReason || finding.ambiguousWith) {
    return "manual";
  }
  if (finding.semantics.identifiedBy) {
    // Instances that share the widget's one literal identifier can only be told apart by a parameter of the widget.
    return finding.automation === "duplicate" ? "shared-widget" : "reuse-wrapper";
  }
  // A new wrapper is the only fix left for these, and this expression cannot take one.
  const wrapOr = (remediation: Remediation): Remediation => finding.wrapBlockedReason ? "manual" : remediation;
  if (finding.role === "shared-definition-root") {
    return "shared-widget";
  }
  if (finding.role === "composite-item") {
    return "composite-prefix";
  }
  if (finding.resolved) {
    const { contract } = finding.resolved;
    const hasContract = contract.status === "complete" && !!(contract.identifier ?? contract.prefix);
    if (hasContract) {
      return "pass-contract";
    }
    // A shared control or composite that has no contract yet has to be fixed in its definition first.
    if (finding.role === "shared-call-site" || finding.resolved.composite) {
      return "shared-widget";
    }
    return finding.semantics.wrapper ? "reuse-wrapper" : wrapOr("wrap");
  }
  if (finding.semantics.wrapper) {
    return "reuse-wrapper";
  }
  const unnamed = !finding.semantics.labelExpression && !finding.semantics.tooltipExpression;
  if (TOOLTIP_WIDGETS.has(finding.widgetType) && unnamed && finding.accessibility !== "ready") {
    return wrapOr("builtin-label");
  }
  return wrapOr("wrap");
}
