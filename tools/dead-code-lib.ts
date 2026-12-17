import path from 'node:path';
import ts from 'typescript';

export type ExportKind = 'value' | 'type';

export interface AllowlistEntry {
  file: string;
  name: string;
  reason?: string;
}

export interface DeadCodeExport {
  file: string;
  line: number;
  name: string;
  kind: ExportKind;
}

export interface DeadCodeAnalysis {
  dead: DeadCodeExport[];
  allowlisted: DeadCodeExport[];
  redundantExports: DeadCodeExport[];
  typeOnlyUnused: DeadCodeExport[];
  allowlistErrors: string[];
  totalExports: number;
  externalZeroRefExports: number;
}

export interface ParsedAllowlist {
  entries: AllowlistEntry[];
  errors: string[];
}

export interface AllowlistDecision {
  dead: DeadCodeExport[];
  allowlisted: DeadCodeExport[];
  errors: string[];
}

export function formatSummaryLine(counts: {
  dead: number;
  allowlisted: number;
  redundantWarnings: number;
  typeOnlyUnused: number;
}): string {
  return `dead-code: ${counts.dead} dead, ${counts.allowlisted} allowlisted, ${counts.redundantWarnings} redundant-export warnings, ${counts.typeOnlyUnused} type-only unused (info)`;
}

export function parseAllowlist(value: unknown): ParsedAllowlist {
  if (!Array.isArray(value)) return { entries: [], errors: ['allowlist: expected an array'] };
  const entries: AllowlistEntry[] = [];
  const errors: string[] = [];
  value.forEach((item, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      errors.push(`allowlist[${index}]: expected an object with non-empty string file and name`);
      return;
    }
    const record = item as Record<string, unknown>;
    const { file, name } = record;
    if (
      typeof file !== 'string'
      || file.trim().length === 0
      || typeof name !== 'string'
      || name.trim().length === 0
    ) {
      errors.push(`allowlist[${index}]: expected an object with non-empty string file and name`);
      return;
    }
    entries.push(record.reason === undefined ? { file, name } : { file, name, reason: record.reason as string });
  });
  return { entries, errors };
}

function normalizeFile(file: string): string {
  return file.replaceAll('\\', '/').replace(/^\.\//u, '');
}

function hasValidReason(reason: unknown): reason is string {
  return typeof reason === 'string' && reason.trim().length > 0;
}

export function applyAllowlist(
  deadCandidates: readonly DeadCodeExport[],
  allowlist: readonly AllowlistEntry[],
): AllowlistDecision {
  const deadKeys = new Set(deadCandidates.map((item) => `${normalizeFile(item.file)}#${item.name}`));
  const allowedKeys = new Set<string>();
  const errors: string[] = [];
  for (const entry of allowlist) {
    const key = `${normalizeFile(entry.file)}#${entry.name}`;
    const validReason = hasValidReason(entry.reason);
    if (!validReason) errors.push(`allowlist entry ${key} has a missing or empty reason`);
    if (!deadKeys.has(key)) {
      errors.push(`allowlist entry ${key} is no longer a dead value export`);
      continue;
    }
    if (validReason) allowedKeys.add(key);
  }
  const dead: DeadCodeExport[] = [];
  const allowlisted: DeadCodeExport[] = [];
  for (const candidate of deadCandidates) {
    const key = `${normalizeFile(candidate.file)}#${candidate.name}`;
    if (allowedKeys.has(key)) allowlisted.push(candidate);
    else dead.push(candidate);
  }
  return { dead, allowlisted, errors };
}

function sortExports(items: readonly DeadCodeExport[]): DeadCodeExport[] {
  return [...items].sort((left, right) => {
    if (left.file !== right.file) return left.file < right.file ? -1 : 1;
    if (left.line !== right.line) return left.line - right.line;
    if (left.name !== right.name) return left.name < right.name ? -1 : 1;
    return 0;
  });
}

export function formatReport(analysis: DeadCodeAnalysis): string {
  const lines: string[] = [];
  for (const item of sortExports(analysis.dead)) lines.push(`DEAD ${item.file}:${item.line} ${item.name} [value]`);
  for (const item of sortExports(analysis.allowlisted)) lines.push(`ALLOWLISTED ${item.file}:${item.line} ${item.name} [value]`);
  for (const item of sortExports(analysis.redundantExports)) lines.push(`WARN ${item.file}:${item.line} ${item.name} [${item.kind}]`);
  for (const error of analysis.allowlistErrors) lines.push(`ERROR ${error}`);
  lines.push(formatSummaryLine({
    dead: analysis.dead.length,
    allowlisted: analysis.allowlisted.length,
    redundantWarnings: analysis.redundantExports.length,
    typeOnlyUnused: analysis.typeOnlyUnused.length,
  }));
  return `${lines.join('\n')}\n`;
}

interface LocalDeclaration {
  kind: ExportKind;
  node: ts.Node;
}

interface ImportBinding {
  target: string | null;
  sourceName: string | null;
  node: ts.Node;
  namespace: boolean;
  typeOnly: boolean;
}

type KindSpec =
  | { kind: 'fixed'; value: ExportKind }
  | { kind: 'local'; localName: string; explicitTypeOnly: boolean }
  | { kind: 'reexport'; target: string | null; sourceName: string; explicitTypeOnly: boolean };

interface RawExport {
  file: string;
  name: string;
  line: number;
  localName: string | null;
  localNode: ts.Node | null;
  fromExternalModule: boolean;
  internalReferenceEligible: boolean;
  spec: KindSpec;
}

interface ExportDescriptor {
  file: string;
  name: string;
  kind: ExportKind;
  line: number;
  localName: string | null;
  localNode: ts.Node | null;
  internalReferenceEligible: boolean;
}

interface ChainReexport {
  exportedName: string;
  target: string;
  sourceName: string;
}

interface NamespaceReexport {
  exportedName: string;
  target: string;
}

interface ModuleData {
  file: string;
  sourceFile: ts.SourceFile;
  declarations: Map<string, LocalDeclaration>;
  imports: Map<string, ImportBinding>;
  rawExports: RawExport[];
  rawByName: Map<string, RawExport>;
  exports: ExportDescriptor[];
  explicitNames: Set<string>;
  namedReexports: ChainReexport[];
  namespaceReexports: NamespaceReexport[];
  starTargets: string[];
}

interface InitialUsage {
  named: { file: string; name: string }[];
  allUsed: string[];
}

function lineOf(sourceFile: ts.SourceFile, position: number): number {
  return sourceFile.getLineAndCharacterOfPosition(position).line + 1;
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) ?? false;
}

function localModulePath(fileName: string, root: string): string | null {
  const relative = path.relative(root, fileName).split(path.sep).join('/');
  if (relative.length === 0 || relative.startsWith('../') || path.isAbsolute(relative)) return null;
  if (!/^(?:src|tests|tools)\//u.test(relative)) return null;
  return relative;
}

function isEntryFile(file: string): boolean {
  return file === 'src/app/main.ts' || /^src\/workers\/[^/]+Worker\.ts$/u.test(file);
}

function isStringLiteralText(node: ts.Node | undefined): string | null {
  return node !== undefined && ts.isStringLiteral(node) ? node.text : null;
}

function resolveRelative(
  importer: string,
  specifier: string,
  files: ReadonlySet<string>,
): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(importer), specifier));
  const candidates = [base];
  if (base.endsWith('.js')) candidates.push(`${base.slice(0, -3)}.ts`, `${base.slice(0, -3)}.mts`);
  if (base.endsWith('.mjs')) candidates.push(`${base.slice(0, -4)}.mts`, `${base.slice(0, -4)}.ts`);
  candidates.push(`${base}.ts`, `${base}.mts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.mts`);
  for (const candidate of candidates) {
    if (files.has(candidate)) return candidate;
  }
  return null;
}

function bindingIdentifiers(name: ts.BindingName): ts.Identifier[] {
  if (ts.isIdentifier(name)) return [name];
  const identifiers: ts.Identifier[] = [];
  for (const element of name.elements) {
    if (ts.isOmittedExpression(element)) continue;
    identifiers.push(...bindingIdentifiers(element.name));
  }
  return identifiers;
}

function createModuleData(file: string, sourceFile: ts.SourceFile): ModuleData {
  const data: ModuleData = {
    file,
    sourceFile,
    declarations: new Map(),
    imports: new Map(),
    rawExports: [],
    rawByName: new Map(),
    exports: [],
    explicitNames: new Set(),
    namedReexports: [],
    namespaceReexports: [],
    starTargets: [],
  };
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      data.declarations.set(statement.name.text, { kind: 'value', node: statement.name });
    } else if (ts.isClassDeclaration(statement) && statement.name) {
      data.declarations.set(statement.name.text, { kind: 'value', node: statement.name });
    } else if (ts.isEnumDeclaration(statement)) {
      data.declarations.set(statement.name.text, { kind: 'value', node: statement.name });
    } else if (ts.isInterfaceDeclaration(statement)) {
      data.declarations.set(statement.name.text, { kind: 'type', node: statement.name });
    } else if (ts.isTypeAliasDeclaration(statement)) {
      data.declarations.set(statement.name.text, { kind: 'type', node: statement.name });
    } else if (ts.isModuleDeclaration(statement) && ts.isIdentifier(statement.name)) {
      data.declarations.set(statement.name.text, { kind: 'value', node: statement.name });
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        for (const identifier of bindingIdentifiers(declaration.name)) {
          data.declarations.set(identifier.text, { kind: 'value', node: identifier });
        }
      }
    }
  }
  return data;
}

function collectBindings(data: ModuleData, files: ReadonlySet<string>): void {
  for (const statement of data.sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue;
    const specifier = isStringLiteralText(statement.moduleSpecifier);
    const target = specifier === null ? null : resolveRelative(data.file, specifier, files);
    const clause = statement.importClause;
    if (clause.name) {
      data.imports.set(clause.name.text, {
        target,
        sourceName: 'default',
        node: clause.name,
        namespace: false,
        typeOnly: clause.isTypeOnly,
      });
    }
    const named = clause.namedBindings;
    if (!named) continue;
    if (ts.isNamespaceImport(named)) {
      data.imports.set(named.name.text, {
        target,
        sourceName: null,
        node: named.name,
        namespace: true,
        typeOnly: clause.isTypeOnly,
      });
    } else {
      for (const element of named.elements) {
        const localName = element.name.text;
        const sourceName = element.propertyName?.text ?? element.name.text;
        data.imports.set(localName, {
          target,
          sourceName,
          node: element.name,
          namespace: false,
          typeOnly: clause.isTypeOnly || element.isTypeOnly,
        });
      }
    }
  }
}

function pushRawExport(data: ModuleData, raw: RawExport): void {
  data.rawExports.push(raw);
  if (!data.rawByName.has(raw.name)) data.rawByName.set(raw.name, raw);
}

function collectRawExports(data: ModuleData, files: ReadonlySet<string>): void {
  const { sourceFile, file } = data;
  const addDeclarationExport = (node: ts.Node, names: ts.Identifier[], kind: ExportKind): void => {
    if (!hasModifier(node, ts.SyntaxKind.ExportKeyword)) return;
    const isDefault = hasModifier(node, ts.SyntaxKind.DefaultKeyword);
    const line = lineOf(sourceFile, node.getStart(sourceFile));
    if (isDefault) {
      pushRawExport(data, {
        file,
        name: 'default',
        line,
        localName: names[0]?.text ?? null,
        localNode: names[0] ?? null,
        fromExternalModule: false,
        internalReferenceEligible: names.length > 0,
        spec: { kind: 'fixed', value: kind },
      });
      return;
    }
    for (const identifier of names) {
      pushRawExport(data, {
        file,
        name: identifier.text,
        line,
        localName: identifier.text,
        localNode: identifier,
        fromExternalModule: false,
        internalReferenceEligible: true,
        spec: { kind: 'fixed', value: kind },
      });
    }
  };

  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement)) {
      addDeclarationExport(statement, statement.name ? [statement.name] : [], 'value');
    } else if (ts.isClassDeclaration(statement)) {
      addDeclarationExport(statement, statement.name ? [statement.name] : [], 'value');
    } else if (ts.isEnumDeclaration(statement)) {
      addDeclarationExport(statement, [statement.name], 'value');
    } else if (ts.isInterfaceDeclaration(statement)) {
      addDeclarationExport(statement, [statement.name], 'type');
    } else if (ts.isTypeAliasDeclaration(statement)) {
      addDeclarationExport(statement, [statement.name], 'type');
    } else if (ts.isModuleDeclaration(statement) && ts.isIdentifier(statement.name)) {
      addDeclarationExport(statement, [statement.name], 'value');
    } else if (ts.isVariableStatement(statement)) {
      const identifiers = statement.declarationList.declarations.flatMap((declaration) => bindingIdentifiers(declaration.name));
      addDeclarationExport(statement, identifiers, 'value');
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      pushRawExport(data, {
        file,
        name: 'default',
        line: lineOf(sourceFile, statement.getStart(sourceFile)),
        localName: null,
        localNode: null,
        fromExternalModule: false,
        internalReferenceEligible: false,
        spec: { kind: 'fixed', value: 'value' },
      });
    } else if (ts.isExportDeclaration(statement)) {
      collectExportDeclaration(data, statement, files);
    }
  }
}

function collectExportDeclaration(
  data: ModuleData,
  statement: ts.ExportDeclaration,
  files: ReadonlySet<string>,
): void {
  const { sourceFile, file } = data;
  const moduleSpecifier = isStringLiteralText(statement.moduleSpecifier);
  const target = statement.moduleSpecifier === undefined || moduleSpecifier === null
    ? null
    : resolveRelative(file, moduleSpecifier, files);
  const hasModuleSpecifier = statement.moduleSpecifier !== undefined;
  const clause = statement.exportClause;

  if (!clause) {
    if (target !== null) data.starTargets.push(target);
    return;
  }

  if (ts.isNamespaceExport(clause)) {
    const line = lineOf(sourceFile, clause.name.getStart(sourceFile));
    pushRawExport(data, {
      file,
      name: clause.name.text,
      line,
      localName: null,
      localNode: null,
      fromExternalModule: hasModuleSpecifier,
      internalReferenceEligible: false,
      spec: { kind: 'fixed', value: statement.isTypeOnly ? 'type' : 'value' },
    });
    if (target !== null) data.namespaceReexports.push({ exportedName: clause.name.text, target });
    return;
  }

  for (const element of clause.elements) {
    const exportedName = element.name.text;
    const originalName = element.propertyName?.text ?? element.name.text;
    const explicitTypeOnly = statement.isTypeOnly || element.isTypeOnly;
    const line = lineOf(sourceFile, element.name.getStart(sourceFile));
    if (hasModuleSpecifier) {
      pushRawExport(data, {
        file,
        name: exportedName,
        line,
        localName: null,
        localNode: null,
        fromExternalModule: true,
        internalReferenceEligible: false,
        spec: { kind: 'reexport', target, sourceName: originalName, explicitTypeOnly },
      });
      if (target !== null) {
        data.namedReexports.push({ exportedName, target, sourceName: originalName });
      }
      continue;
    }

    const localName = originalName;
    const importBinding = data.imports.get(localName);
    const localDeclaration = data.declarations.get(localName);
    if (importBinding) {
      if (importBinding.namespace) {
        if (importBinding.target !== null) {
          data.namespaceReexports.push({ exportedName, target: importBinding.target });
        }
        pushRawExport(data, {
          file,
          name: exportedName,
          line,
          localName,
          localNode: null,
          fromExternalModule: false,
          internalReferenceEligible: false,
          spec: { kind: 'fixed', value: explicitTypeOnly ? 'type' : 'value' },
        });
      } else {
        if (importBinding.target !== null && importBinding.sourceName !== null) {
          data.namedReexports.push({ exportedName, target: importBinding.target, sourceName: importBinding.sourceName });
        }
        pushRawExport(data, {
          file,
          name: exportedName,
          line,
          localName,
          localNode: null,
          fromExternalModule: false,
          internalReferenceEligible: false,
          spec: { kind: 'local', localName, explicitTypeOnly: explicitTypeOnly || importBinding.typeOnly },
        });
      }
      continue;
    }

    pushRawExport(data, {
      file,
      name: exportedName,
      line,
      localName,
      localNode: localDeclaration?.node ?? null,
      fromExternalModule: false,
      internalReferenceEligible: localDeclaration !== undefined,
      spec: { kind: 'local', localName, explicitTypeOnly },
    });
  }
}

function resolveKindOfRaw(
  modules: ReadonlyMap<string, ModuleData>,
  raw: RawExport,
  seen: ReadonlySet<string>,
): ExportKind | null {
  const key = `${raw.file}#${raw.name}`;
  if (seen.has(key)) return null;
  const nextSeen = new Set(seen);
  nextSeen.add(key);
  if (raw.spec.kind === 'fixed') return raw.spec.value;
  if (raw.spec.kind === 'reexport') {
    if (raw.spec.explicitTypeOnly) return 'type';
    if (raw.spec.target === null) return 'value';
    return resolveKindForModule(modules, raw.spec.target, raw.spec.sourceName, nextSeen) ?? 'value';
  }
  if (raw.spec.explicitTypeOnly) return 'type';
  const data = modules.get(raw.file);
  if (!data) return 'value';
  const binding = data.imports.get(raw.spec.localName);
  if (binding) {
    if (binding.namespace) return 'value';
    if (binding.typeOnly) return 'type';
    if (binding.target !== null && binding.sourceName !== null) {
      return resolveKindForModule(modules, binding.target, binding.sourceName, nextSeen) ?? 'value';
    }
    return 'value';
  }
  return data.declarations.get(raw.spec.localName)?.kind ?? 'value';
}

function resolveKindForModule(
  modules: ReadonlyMap<string, ModuleData>,
  file: string,
  name: string,
  seen: ReadonlySet<string>,
): ExportKind | null {
  const key = `${file}#${name}`;
  if (seen.has(key)) return null;
  const data = modules.get(file);
  if (!data) return null;
  const raw = data.rawByName.get(name);
  if (raw) {
    const resolved = resolveKindOfRaw(modules, raw, seen);
    if (resolved !== null) return resolved;
  }
  for (const target of data.starTargets) {
    const nextSeen = new Set(seen);
    nextSeen.add(key);
    const resolved = resolveKindForModule(modules, target, name, nextSeen);
    if (resolved !== null) return resolved;
  }
  return null;
}

function finalizeExports(modules: ReadonlyMap<string, ModuleData>): void {
  for (const data of modules.values()) {
    for (const raw of data.rawExports) {
      const kind = resolveKindOfRaw(modules, raw, new Set<string>()) ?? 'value';
      data.exports.push({
        file: raw.file,
        name: raw.name,
        kind,
        line: raw.line,
        localName: raw.localName,
        localNode: raw.localNode,
        internalReferenceEligible: raw.internalReferenceEligible,
      });
      data.explicitNames.add(raw.name);
    }
  }
}

function scanFileUsage(
  data: ModuleData,
  files: ReadonlySet<string>,
  usage: InitialUsage,
): void {
  const { sourceFile, file } = data;
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !statement.importClause) continue;
    const specifier = isStringLiteralText(statement.moduleSpecifier);
    if (specifier === null) continue;
    const target = resolveRelative(file, specifier, files);
    if (target === null) continue;
    const clause = statement.importClause;
    if (clause.name) usage.named.push({ file: target, name: 'default' });
    const named = clause.namedBindings;
    if (!named) continue;
    if (ts.isNamespaceImport(named)) {
      usage.allUsed.push(target);
    } else {
      for (const element of named.elements) {
        usage.named.push({ file: target, name: element.propertyName?.text ?? element.name.text });
      }
    }
  }

  const visit = (node: ts.Node): void => {
    if (ts.isImportTypeNode(node)) {
      if (ts.isLiteralTypeNode(node.argument)) {
        const specifier = isStringLiteralText(node.argument.literal);
        if (specifier !== null) {
          const target = resolveRelative(file, specifier, files);
          if (target !== null) usage.allUsed.push(target);
        }
      }
    } else if (
      ts.isCallExpression(node)
      && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length > 0
    ) {
      const specifier = isStringLiteralText(node.arguments[0]);
      if (specifier !== null) {
        const target = resolveRelative(file, specifier, files);
        if (target !== null) usage.allUsed.push(target);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}

function exportedNamesOf(
  modules: ReadonlyMap<string, ModuleData>,
  cache: Map<string, Set<string>>,
  file: string,
  stack: Set<string> = new Set(),
): Set<string> {
  const cached = cache.get(file);
  if (cached) return cached;
  if (stack.has(file)) return new Set();
  const data = modules.get(file);
  if (!data) return new Set();
  const nextStack = new Set(stack);
  nextStack.add(file);
  const names = new Set(data.explicitNames);
  for (const target of data.starTargets) {
    for (const name of exportedNamesOf(modules, cache, target, nextStack)) {
      if (name !== 'default') names.add(name);
    }
  }
  cache.set(file, names);
  return names;
}

function collectExportSpecifierNodes(sourceFile: ts.SourceFile): Set<ts.Node> {
  const nodes = new Set<ts.Node>();
  for (const statement of sourceFile.statements) {
    if (!ts.isExportDeclaration(statement) || !statement.exportClause) continue;
    if (ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) {
        nodes.add(element.name);
        if (element.propertyName) nodes.add(element.propertyName);
      }
    } else {
      nodes.add(statement.exportClause.name);
    }
  }
  return nodes;
}

function hasInternalReference(
  checker: ts.TypeChecker,
  sourceFile: ts.SourceFile,
  descriptor: ExportDescriptor,
  excluded: ReadonlySet<ts.Node>,
): boolean {
  if (!descriptor.internalReferenceEligible || descriptor.localName === null || descriptor.localNode === null) {
    return false;
  }
  const symbol = checker.getSymbolAtLocation(descriptor.localNode);
  const localName = descriptor.localName;
  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (ts.isIdentifier(node) && node.text === localName && node !== descriptor.localNode && !excluded.has(node)) {
      if (symbol === undefined || checker.getSymbolAtLocation(node) === symbol) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

export function analyzeExports(
  program: ts.Program,
  options: { projectRoot?: string; allowlist?: readonly AllowlistEntry[] } = {},
): DeadCodeAnalysis {
  const root = path.resolve(options.projectRoot ?? process.cwd());
  const files = new Set<string>();
  const sourceFiles = new Map<string, ts.SourceFile>();
  for (const sourceFile of program.getSourceFiles()) {
    const file = localModulePath(sourceFile.fileName, root);
    if (file === null) continue;
    files.add(file);
    sourceFiles.set(file, sourceFile);
  }

  const modules = new Map<string, ModuleData>();
  for (const [file, sourceFile] of sourceFiles) {
    modules.set(file, createModuleData(file, sourceFile));
  }
  for (const data of modules.values()) collectBindings(data, files);
  for (const data of modules.values()) collectRawExports(data, files);
  finalizeExports(modules);

  const usage: InitialUsage = { named: [], allUsed: [] };
  for (const data of modules.values()) scanFileUsage(data, files, usage);

  const used = new Map<string, Set<string>>();
  const allUsed = new Set<string>();
  const markUsed = (file: string, name: string): boolean => {
    let names = used.get(file);
    if (!names) {
      names = new Set<string>();
      used.set(file, names);
    }
    if (names.has(name)) return false;
    names.add(name);
    return true;
  };
  const markAllUsed = (file: string): boolean => {
    if (allUsed.has(file)) return false;
    allUsed.add(file);
    return true;
  };
  for (const entry of usage.named) markUsed(entry.file, entry.name);
  for (const file of usage.allUsed) markAllUsed(file);

  const namesCache = new Map<string, Set<string>>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const file of allUsed) {
      for (const name of exportedNamesOf(modules, namesCache, file)) {
        if (markUsed(file, name)) changed = true;
      }
    }
    for (const data of modules.values()) {
      const usedHere = used.get(data.file);
      for (const edge of data.namedReexports) {
        if (usedHere?.has(edge.exportedName)) {
          if (markUsed(edge.target, edge.sourceName)) changed = true;
        }
      }
      for (const edge of data.namespaceReexports) {
        if (usedHere?.has(edge.exportedName)) {
          for (const name of exportedNamesOf(modules, namesCache, edge.target)) {
            if (markUsed(edge.target, name)) changed = true;
          }
        }
      }
      if (usedHere && data.starTargets.length > 0) {
        for (const name of [...usedHere]) {
          if (data.explicitNames.has(name)) continue;
          for (const target of data.starTargets) {
            if (markUsed(target, name)) changed = true;
          }
        }
      }
    }
  }

  const checker = program.getTypeChecker();
  const typeOnlyUnused: DeadCodeExport[] = [];
  const redundantExports: DeadCodeExport[] = [];
  const deadCandidates: DeadCodeExport[] = [];
  let totalExports = 0;
  let externalZeroRefExports = 0;

  for (const data of modules.values()) {
    if (!data.file.startsWith('src/') || isEntryFile(data.file)) continue;
    const excluded = collectExportSpecifierNodes(data.sourceFile);
    for (const descriptor of data.exports) {
      totalExports += 1;
      const isUsed = used.get(data.file)?.has(descriptor.name) ?? false;
      if (isUsed) continue;
      externalZeroRefExports += 1;
      const record: DeadCodeExport = {
        file: descriptor.file,
        line: descriptor.line,
        name: descriptor.name,
        kind: descriptor.kind,
      };
      if (hasInternalReference(checker, data.sourceFile, descriptor, excluded)) {
        redundantExports.push(record);
      } else if (descriptor.kind === 'type') {
        typeOnlyUnused.push(record);
      } else {
        deadCandidates.push(record);
      }
    }
  }

  const decision = applyAllowlist(sortExports(deadCandidates), options.allowlist ?? []);
  return {
    dead: sortExports(decision.dead),
    allowlisted: sortExports(decision.allowlisted),
    redundantExports: sortExports(redundantExports),
    typeOnlyUnused: sortExports(typeOnlyUnused),
    allowlistErrors: decision.errors,
    totalExports,
    externalZeroRefExports,
  };
}
